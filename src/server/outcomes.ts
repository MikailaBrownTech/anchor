// Sprint 3: outcome counts (FR-16, US-11, US-14 and the PRD's success metrics). Counts only, never names.
import { and, eq, gte, inArray, isNotNull, lte } from 'drizzle-orm';
import * as s from '@/db/schema';
import { clevelandToUtc, staffedMsBetween } from '@/lib/hours';
import { fmtDate } from '@/lib/time';
import type { Ctx } from './ctx';
import { audit, canManage, UserError, type Staff } from './staff';

export const PERIODS = [7, 30, 90, 0] as const; // 0 = all time
const DAY = 86_400_000;
// Texts that ask the person to answer.
const ASKS = ['appointment', 'booking', 'setup'];

export type Outcomes = Awaited<ReturnType<typeof outcomes>>;

/** A custom period: whole Cleveland days from the first to the last, both included. */
export type Range = { since: Date; until: Date; from: string; to: string };

/** Reads two YYYY-MM-DD dates. Returns null unless both are real dates in order, within a year of each other. */
export function parseRange(from: unknown, to: unknown): Range | null {
  const part = (v: unknown) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(v ?? ''));
    if (!m) return null;
    const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
    const check = new Date(Date.UTC(y, mo - 1, d));
    return check.getUTCFullYear() === y && check.getUTCMonth() === mo - 1 && check.getUTCDate() === d ? { y, mo, d } : null;
  };
  const a = part(from);
  const b = part(to);
  if (!a || !b) return null;
  const since = clevelandToUtc(a.y, a.mo, a.d, 0, 0);
  const until = new Date(clevelandToUtc(b.y, b.mo, b.d + 1, 0, 0).getTime() - 1);
  if (until < since || until.getTime() - since.getTime() > 366 * DAY) return null;
  return { since, until, from: String(from), to: String(to) };
}

export const periodName = (days: number, range?: Range | null) =>
  range ? `${fmtDate(range.since)} to ${fmtDate(range.until)}` : days ? `Last ${days} days` : 'All time';

const WEEKS = 12;

/** Counts for each of the last twelve weeks (seven days each, ending now). Counts only, never names. */
export async function weeklyTrend(ctx: Ctx, staff: Staff) {
  if (!canManage(staff)) throw new UserError('Only a program manager can see outcomes.');
  const now = ctx.now().getTime();
  const first = now - WEEKS * 7 * DAY;
  const joined = await ctx.db.select({ at: s.people.activatedAt }).from(s.people)
    .where(and(eq(s.people.orgId, staff.orgId), isNotNull(s.people.activatedAt), gte(s.people.activatedAt, new Date(first))));
  const visits = await ctx.db.select({ at: s.appointments.startsAt, status: s.appointments.status }).from(s.appointments)
    .innerJoin(s.people, eq(s.people.id, s.appointments.personId))
    .where(and(eq(s.people.orgId, staff.orgId), eq(s.appointments.kind, 'treatment'), gte(s.appointments.startsAt, new Date(first)), lte(s.appointments.startsAt, new Date(now))));
  return Array.from({ length: WEEKS }, (_, i) => {
    const from = first + i * 7 * DAY;
    const inWeek = (d: Date | null) => !!d && d.getTime() >= from && d.getTime() < from + 7 * DAY;
    return {
      start: new Date(from),
      joined: joined.filter((p) => inWeek(p.at)).length,
      kept: visits.filter((v) => v.status === 'kept' && inWeek(v.at)).length,
      missed: visits.filter((v) => v.status === 'missed' && inWeek(v.at)).length,
    };
  });
}

export const cell = (v: string | number) => {
  const t = String(v);
  // A cell starting with = + - @ can run as a formula in a spreadsheet, so it is made plain text.
  const safe = /^[=+\-@]/.test(t) ? `'${t}` : t;
  return /[",\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
};

/** The outcome figures and the weekly trend as a spreadsheet file. Counts only. */
export function outcomesCsv(o: Outcomes, trend: Awaited<ReturnType<typeof weeklyTrend>>, madeAt: Date) {
  const share = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : '');
  const rows: (string | number)[][] = [
    ['Anchor outcomes'], ['Period', periodName(o.days, o.range)], ['Made', madeAt.toISOString()], [],
    ['Measure', 'Count', 'Out of', 'Share'],
    ['First treatment visit kept within 7 days', o.keptWithin7, o.enrolled, share(o.keptWithin7, o.enrolled)],
    ['Joined', o.enrolled],
    ['Replied at least once', o.replied, o.enrolled, share(o.replied, o.enrolled)],
    ['Replied within 3 days of joining', o.repliedWithin3, o.enrolled, share(o.repliedWithin3, o.enrolled)],
    ['Questions answered, first 7 days', o.answered, o.asked, share(o.answered, o.asked)],
    ['Alerts acted on by due time', o.alertsOnTime, o.alertsTimed, share(o.alertsOnTime, o.alertsTimed)],
    ['Alerts raised', o.alertsRaised],
    ['Median staffed minutes to act', o.medianStaffedMinutes ?? ''],
    ['Texted STOP or withdrew', o.optedOut, o.enrolled, share(o.optedOut, o.enrolled)],
    ['Counted as kept on the person\'s own reply only', o.keptBySelfReport],
    ['Treatment visits with no outcome recorded', o.unrecorded],
    ['Missed treatment visits', o.missedTotal],
    ...o.reasons.map((r) => [`Missed: ${r.reason}`, r.count]),
    ['Missed with no reason recorded', o.missedNoReason],
    [], ['Week starting', 'Joined', 'Treatment visits kept', 'Treatment visits missed'],
    ...trend.map((w) => [fmtDate(w.start), w.joined, w.kept, w.missed]),
  ];
  return `${rows.map((r) => r.map(cell).join(',')).join('\r\n')}\r\n`;
}

/**
 * The group counted is everyone who joined (was activated) in the period.
 * "First visit kept within 7 days" counts from the release date when staff recorded one, else from the join date.
 */
export async function outcomes(ctx: Ctx, staff: Staff, days = 0, range?: Range | null) {
  if (!canManage(staff)) throw new UserError('Only a program manager can see outcomes.');
  const now = ctx.now().getTime();
  const since = range ? range.since : new Date(days ? now - days * DAY : 0);
  const until = range?.until;
  const [org] = await ctx.db.select().from(s.orgs).where(eq(s.orgs.id, staff.orgId));
  const people = await ctx.db.select({ id: s.people.id, activatedAt: s.people.activatedAt, releasedOn: s.people.releasedOn }).from(s.people)
    .where(and(eq(s.people.orgId, staff.orgId), isNotNull(s.people.activatedAt), gte(s.people.activatedAt, since),
      until ? lte(s.people.activatedAt, until) : undefined));
  const ids = people.map((p) => p.id);
  const none = ids.length === 0;

  // Fetched for the whole organization and narrowed here, so no long list of ids goes to the database.
  const inGroup = new Set(ids);
  const messages = none ? [] : (await ctx.db.select({ personId: s.messages.personId, id: s.messages.id, direction: s.messages.direction, kind: s.messages.kind, status: s.messages.status, at: s.messages.at })
    .from(s.messages).innerJoin(s.people, eq(s.people.id, s.messages.personId)).where(eq(s.people.orgId, staff.orgId)).orderBy(s.messages.id))
    .filter((m) => m.personId !== null && inGroup.has(m.personId));
  const visits = none ? [] : (await ctx.db.select({ visit: s.appointments }).from(s.appointments)
    .innerJoin(s.people, eq(s.people.id, s.appointments.personId)).where(eq(s.people.orgId, staff.orgId)))
    .map((r) => r.visit).filter((v) => inGroup.has(v.personId));
  const withdrawals = none ? [] : (await ctx.db.select({ personId: s.consents.personId }).from(s.consents)
    .innerJoin(s.people, eq(s.people.id, s.consents.personId)).where(and(eq(s.people.orgId, staff.orgId), eq(s.consents.kind, 'withdraw'))))
    .filter((w) => inGroup.has(w.personId));
  const alerts = await ctx.db.select().from(s.alerts)
    .where(and(eq(s.alerts.orgId, staff.orgId), gte(s.alerts.createdAt, since), until ? lte(s.alerts.createdAt, until) : undefined));

  let replied = 0;
  let repliedWithin3 = 0;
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
    if (mine.some((m) => m.direction === 'in' && m.at.getTime() > start && m.at.getTime() <= start + 3 * DAY)) repliedWithin3++;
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

  await audit(ctx, staff, 'view.outcomes', null, range ? 'custom dates' : days ? `last ${days} days` : 'all time');
  return {
    days,
    range: range ?? null,
    enrolled: people.length,
    replied,
    repliedWithin3,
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
