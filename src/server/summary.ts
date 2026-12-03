// The program manager's last seven days, as counts. No participant is named; staff names appear only
// beside how many alerts each is holding.
import { and, asc, eq, gte, ne } from 'drizzle-orm';
import * as s from '@/db/schema';
import type { Ctx } from './ctx';
import { canManage, UserError, type Staff } from './staff';

const WEEK = 7 * 86_400_000;

export async function weeklySummary(ctx: Ctx, staff: Staff) {
  if (!canManage(staff)) throw new UserError('Only a program manager can see the weekly summary.');
  const now = ctx.now().getTime();
  const since = now - WEEK;
  const inWeek = (d: Date | null) => !!d && d.getTime() >= since && d.getTime() <= now;

  const people = await ctx.db.select({ activatedAt: s.people.activatedAt }).from(s.people).where(eq(s.people.orgId, staff.orgId));
  const alerts = await ctx.db.select().from(s.alerts).where(eq(s.alerts.orgId, staff.orgId));
  const visits = (await ctx.db.select({ visit: s.appointments }).from(s.appointments)
    .innerJoin(s.people, eq(s.people.id, s.appointments.personId))
    .where(and(eq(s.people.orgId, staff.orgId), gte(s.appointments.startsAt, new Date(since)))))
    .map((r) => r.visit).filter((v) => v.kind === 'treatment' && inWeek(v.startsAt));
  const checkIns = await ctx.db.select({ id: s.messages.id }).from(s.messages)
    .innerJoin(s.people, eq(s.people.id, s.messages.personId))
    .where(and(eq(s.people.orgId, staff.orgId), eq(s.messages.kind, 'checkin'), ne(s.messages.status, 'failed'), gte(s.messages.at, new Date(since))));
  const team = await ctx.db.select({ id: s.staff.id, name: s.staff.name }).from(s.staff)
    .where(eq(s.staff.orgId, staff.orgId)).orderBy(asc(s.staff.name));
  const open = alerts.filter((a) => a.status !== 'closed');

  return {
    joined: people.filter((p) => inWeek(p.activatedAt)).length,
    kept: visits.filter((v) => v.status === 'kept').length,
    missed: visits.filter((v) => v.status === 'missed').length,
    unchecked: visits.filter((v) => v.selfReported).length,
    raised: alerts.filter((a) => inWeek(a.createdAt)).length,
    closedByStaff: alerts.filter((a) => inWeek(a.closedAt) && !a.autoClosed).length,
    closedAutomatically: alerts.filter((a) => inWeek(a.closedAt) && a.autoClosed).length,
    checkIns: checkIns.length,
    askedForSupport: alerts.filter((a) => inWeek(a.createdAt) && a.reason.includes('(check-in')).length,
    openNow: open.length,
    overdueNow: open.filter((a) => a.dueAt && a.dueAt.getTime() < now).length,
    load: team.map((m) => ({ name: m.name, open: open.filter((a) => a.ownerId === m.id).length })).filter((m) => m.open > 0),
    unassigned: open.filter((a) => a.ownerId === null).length,
  };
}
