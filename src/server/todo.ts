// What needs doing today, worked out from the records. Nothing is typed in or ticked off: an item
// disappears when the work behind it is done.
import { and, asc, eq, gt, isNotNull, lt, lte, ne, notInArray } from 'drizzle-orm';
import * as s from '@/db/schema';
import { fmtWhen } from '@/lib/time';
import { needsAttention } from './at-risk';
import type { Ctx } from './ctx';
import { dueForRemoval } from './retention';
import { stuckReferrals } from './referrals';
import { releasePipeline } from './release';
import { ridesToArrange } from './rides';
import { canManage, listAlerts, type Staff } from './staff';

export type Todo = { id: string; label: string; detail?: string; href: string; urgent?: boolean };

const DAY = 86_400_000;
const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export async function todoList(ctx: Ctx, staff: Staff): Promise<Todo[]> {
  const now = ctx.now().getTime();
  const out: Todo[] = [];
  const alerts = await listAlerts(ctx, staff);
  const manager = canManage(staff);

  const mine = alerts.filter((a) => a.alert.ownerId === staff.id);
  if (mine.length) {
    const high = mine.filter((a) => a.priority === 'High').length;
    out.push({ id: 'mine', label: `Follow up on ${count(mine.length, 'alert')} of yours`, detail: high ? `${high} high priority` : undefined, href: '/caseload?show=mine#alerts', urgent: high > 0 });
  }
  const nobody = alerts.filter((a) => a.alert.ownerId === null).length;
  if (nobody) out.push({ id: 'unassigned', label: `Pick up ${count(nobody, 'alert')} with nobody on ${nobody === 1 ? 'it' : 'them'}`, href: '/caseload?show=unassigned#alerts', urgent: true });
  if (manager) {
    const late = alerts.filter((a) => a.alert.dueAt && a.alert.dueAt.getTime() < now).length;
    if (late) out.push({ id: 'overdue', label: `Check ${count(late, 'overdue alert')}`, href: '/caseload?show=overdue#alerts', urgent: true });
  }

  const ours = and(eq(s.people.orgId, staff.orgId), notInArray(s.people.status, s.GONE_STATUSES));
  const visits = (...where: Parameters<typeof and>) => ctx.db.select({ visit: s.appointments, name: s.people.name }).from(s.appointments)
    .innerJoin(s.people, eq(s.people.id, s.appointments.personId)).where(and(ours, ...where)).orderBy(asc(s.appointments.startsAt));

  const unconfirmed = await visits(eq(s.appointments.status, 'scheduled'), eq(s.appointments.confirmed, false),
    gt(s.appointments.startsAt, ctx.now()), lte(s.appointments.startsAt, new Date(now + 3 * DAY)));
  for (const { visit, name } of unconfirmed) {
    out.push({ id: `confirm-${visit.id}`, label: `Confirm ${name}'s visit with the provider`, detail: fmtWhen(visit.startsAt), href: `/people/${visit.personId}?tab=visits` });
  }

  const reported = await visits(eq(s.appointments.selfReported, true), gt(s.appointments.startsAt, new Date(now - 14 * DAY)));
  for (const { visit, name } of reported) {
    out.push({ id: `check-${visit.id}`, label: `Check what ${name} reported`, detail: `${visit.status === 'kept' ? 'Said they came' : 'Said they did not come'}, ${fmtWhen(visit.startsAt)}`, href: `/people/${visit.personId}?tab=visits` });
  }

  const toArrange = (await ridesToArrange(ctx, staff)).length;
  if (toArrange) out.push({ id: 'rides', label: `Arrange rides for ${count(toArrange, 'upcoming visit')}`, detail: 'Within the next 3 days', href: '/rides' });

  const rel = await releasePipeline(ctx, staff);
  const noVisit = rel.dueOutNoVisit + rel.outNoVisit;
  if (noVisit) out.push({ id: 'releases', label: `Book a first visit for ${count(noVisit, 'person', 'people')} due out soon or just out`, detail: 'No visit is booked', urgent: rel.outNoVisit > 0, href: '/release' });
  const stuck = (await stuckReferrals(ctx, staff)).length;
  if (stuck) out.push({ id: 'referrals', label: `${count(stuck, 'referral')} still waiting on a next step`, detail: 'More than 3 days', href: '/referrals' });

  const slipping = (await needsAttention(ctx, staff)).length;
  if (slipping) out.push({ id: 'attention', label: `Check in with ${count(slipping, 'person', 'people')} who may be slipping away`, href: '/at-risk' });

  const waiting = await ctx.db.select({ id: s.people.id, name: s.people.name }).from(s.people).where(and(
    eq(s.people.orgId, staff.orgId), eq(s.people.status, 'pending'), isNotNull(s.people.email), lt(s.people.createdAt, new Date(now - 2 * DAY))));
  for (const p of waiting) {
    out.push({ id: `join-${p.id}`, label: `${p.name} has not joined by email yet`, detail: 'Contact them or send it again', href: `/people/${p.id}?tab=settings` });
  }

  if (manager) {
    const drafts = await ctx.db.select({ id: s.messageTemplates.id }).from(s.messageTemplates)
      .where(and(eq(s.messageTemplates.orgId, staff.orgId), eq(s.messageTemplates.status, 'draft')));
    if (drafts.length) out.push({ id: 'wording', label: `Review ${count(drafts.length, 'wording draft')}`, href: '/templates' });
    const removals = await dueForRemoval(ctx, staff.orgId);
    if (removals.length) out.push({ id: 'removal', label: `Handle ${count(removals.length, 'record')} waiting for removal`, href: '/privacy' });
  }
  return out.sort((a, b) => Number(!!b.urgent) - Number(!!a.urgent));
}
