// Sprint 3: outcome counts (FR-16, US-11, US-14 and the PRD's success metrics). Counts only, never names.
import { and, eq, gte, inArray, isNotNull } from 'drizzle-orm';
import * as s from '@/db/schema';
import { clevelandToUtc, staffedMsBetween } from '@/lib/hours';
import type { Ctx } from './ctx';
import { audit, canManage, UserError, type Staff } from './staff';

export const PERIODS = [7, 30, 90, 0] as const; // 0 = all time
const DAY = 86_400_000;
// Texts that ask the person to answer.
const ASKS = ['appointment', 'booking', 'setup'];

export type Outcomes = Awaited<ReturnType<typeof outcomes>>;

/**
 * The group counted is everyone who joined (was activated) in the period.
 * "First visit kept within 7 days" counts from the release date when staff recorded one, else from the join date.
 */
export async function outcomes(ctx: Ctx, staff: Staff, days = 0) {
  if (!canManage(staff)) throw new UserError('Only a program manager can see outcomes.');
  const now = ctx.now().getTime();
  const since = new Date(days ? now - days * DAY : 0);
  const [org] = await ctx.db.select().from(s.orgs).where(eq(s.orgs.id, staff.orgId));
  const people = await ctx.db.select({ id: s.people.id, activatedAt: s.people.activatedAt, releasedOn: s.people.releasedOn }).from(s.people)
    .where(and(eq(s.people.orgId, staff.orgId), isNotNull(s.people.activatedAt), gte(s.people.activatedAt, since)));
  const ids = people.map((p) => p.id);
  const none = ids.length === 0;

  const messages = none ? [] : await ctx.db.select({ personId: s.messages.personId, id: s.messages.id, direction: s.messages.direction, kind: s.messages.kind, status: s.messages.status, at: s.messages.at })
    .from(s.messages).where(inArray(s.messages.personId, ids)).orderBy(s.messages.id);
  const visits = none ? [] : await ctx.db.select().from(s.appointments).where(inArray(s.appointments.personId, ids));
  const withdrawals = none ? [] : await ctx.db.select({ personId: s.consents.personId }).from(s.consents)
    .where(and(inArray(s.consents.personId, ids), eq(s.consents.kind, 'withdraw')));
  const alerts = await ctx.db.select().from(s.alerts)
    .where(and(eq(s.alerts.orgId, staff.orgId), gte(s.alerts.createdAt, since)));

  let replied = 0;
  let asked = 0;
  let answered = 0;
  let keptWithin7 = 0;
  let keptBySelfReport = 0;
  let stillInWindow = 0;
  let withReleaseDate = 0;
  for (const p of people) {
    const start = p.activatedAt!.getTime();
    const end = start + 7 * DAY;
    // With a release date, the window runs to the end of the seventh day after release, Cleveland time.
    let visitFrom = start - DAY;
    let visitTo = end;
    if (p.releasedOn) {
      withReleaseDate++;
      const [y, m, d] = p.releasedOn.split('-').map(Number);
      visitFrom = clevelandToUtc(y, m, d, 0, 0).getTime();
      visitTo = clevelandToUtc(y, m, d + 8, 0, 0).getTime() - 1;
    }
    if (visitTo > now) stillInWindow++;
    const mine = messages.filter((m) => m.personId === p.id);
    if (mine.some((m) => m.direction === 'in' && m.at.getTime() > start)) replied++;
    // A question counts as answered if the person texted back before we asked again.
    const asks = mine.filter((m) => m.direction === 'out' && ASKS.includes(m.kind) && m.status === 'delivered' && m.at.getTime() >= start && m.at.getTime() <= end);
    asks.forEach((q, i) => {
      asked++;
      const nextAsk = asks[i + 1]?.id ?? Infinity;
      if (mine.some((m) => m.direction === 'in' && m.id > q.id && m.id < nextAsk && m.at.getTime() <= end)) answered++;
    });
    const kept = visits.filter((v) => v.personId === p.id && v.kind === 'treatment' && v.status === 'kept' && v.startsAt.getTime() >= visitFrom && v.startsAt.getTime() <= visitTo);
    if (kept.length) keptWithin7++;
    if (kept.length && kept.every((v) => v.selfReported)) keptBySelfReport++;
  }

  const treatment = visits.filter((v) => v.kind === 'treatment');
  const missed = treatment.filter((v) => v.status === 'missed');
  const unrecorded = treatment.filter((v) => v.status === 'scheduled' && v.startsAt.getTime() < now - 2 * 3_600_000).length;
  const reasons = s.failureReason.enumValues.map((reason) => ({ reason, count: missed.filter((v) => v.missedReason === reason).length }));

  // Only alerts that are finished being timely or not: acted on, or past due.
  // Alerts the app closed by itself before anyone acted say nothing about how fast staff were.
  const byStaff = alerts.filter((a) => !a.autoClosed || a.claimedAt);
  const timed = byStaff.filter((a) => a.dueAt && (a.claimedAt || a.closedAt || a.dueAt.getTime() < now));
  const onTime = timed.filter((a) => {
    const acted = a.claimedAt ?? a.closedAt;
    return acted !== null && acted.getTime() <= a.dueAt!.getTime();
  }).length;
  const waits = byStaff.filter((a) => a.claimedAt ?? a.closedAt)
    .map((a) => {
      const acted = (a.claimedAt ?? a.closedAt)!;
      return (org.hours ? staffedMsBetween(org.hours, a.createdAt, acted) : acted.getTime() - a.createdAt.getTime()) / 60_000;
    })
    .sort((x, y) => x - y);
  const mid = Math.floor(waits.length / 2);
  const medianStaffedMinutes = waits.length ? Math.round(waits.length % 2 ? waits[mid] : (waits[mid - 1] + waits[mid]) / 2) : null;

  await audit(ctx, staff, 'view.outcomes', null, days ? `last ${days} days` : 'all time');
  return {
    days,
    enrolled: people.length,
    replied,
    asked,
    answered,
    keptWithin7,
    keptBySelfReport,
    missedNoReason: missed.filter((v) => !v.missedReason).length,
    stillInWindow,
    withReleaseDate,
    optedOut: new Set(withdrawals.map((w) => w.personId)).size,
    missedTotal: missed.length,
    reasons,
    unrecorded,
    alertsRaised: alerts.length,
    alertsTimed: timed.length,
    alertsOnTime: onTime,
    medianStaffedMinutes,
  };
}
