// What can stand between a person and their first visit: ID, insurance, a phone, a way to get there, a place to stay.
// Each is tracked per person with a status, so staff can see why people miss, not only that they did.
import { and, eq, inArray, sql } from 'drizzle-orm';
import * as s from '@/db/schema';
import type { Ctx } from './ctx';
import { audit, UserError, type Staff } from './common';

export const BARRIERS = {
  id: { label: 'State ID or birth certificate', hint: 'Needed for most intakes and for benefits.' },
  insurance: { label: 'Medicaid or other insurance active', hint: 'Coverage can lapse while someone is inside.' },
  phone: { label: 'A working phone', hint: 'To get texts and calls. A shared or borrowed phone counts as a problem.' },
  transport: { label: 'A way to get to appointments', hint: 'Bus pass, ride, or a route they can manage.' },
  housing: { label: 'A place to stay the first weeks', hint: 'Not having one is the most common reason people drop out of sight.' },
  other: { label: 'Something else', hint: 'Anything else getting in the way. Keep the note non-clinical.' },
} as const;
export type BarrierKind = keyof typeof BARRIERS;
export const BARRIER_KINDS = Object.keys(BARRIERS) as BarrierKind[];

export const BARRIER_STATUSES = { open: 'Open', in_progress: 'Being worked on', resolved: 'Done', not_needed: 'Not a problem' } as const;
export type BarrierStatus = keyof typeof BARRIER_STATUSES;
export const isActive = (status: string) => status === 'open' || status === 'in_progress';

/** A reason recorded for a missed visit, and the barrier it points to. */
export const MISSED_REASON_TO_BARRIER: Record<string, BarrierKind> = { 'no ride': 'transport', 'no ID': 'id', 'could not reach': 'phone' };

async function requirePerson(ctx: Ctx, staff: Staff, personId: number) {
  const [p] = await ctx.db.select({ id: s.people.id }).from(s.people).where(and(eq(s.people.id, personId), eq(s.people.orgId, staff.orgId)));
  if (!p) throw new UserError('Person not found.');
}

export async function listBarriers(ctx: Ctx, staff: Staff, personId: number) {
  return ctx.db.select({ barrier: s.barriers, ownerName: s.staff.name }).from(s.barriers)
    .leftJoin(s.staff, eq(s.staff.id, s.barriers.ownerId))
    .where(and(eq(s.barriers.orgId, staff.orgId), eq(s.barriers.personId, personId)));
}

/** Sets one barrier for a person, creating it if there was none. */
export async function setBarrier(ctx: Ctx, staff: Staff, personId: number, kind: string, status: string, note: string, ownerId?: number | null) {
  if (!(kind in BARRIERS)) throw new UserError('Pick a barrier from the list.');
  if (!(status in BARRIER_STATUSES)) throw new UserError('Pick a status from the list.');
  await requirePerson(ctx, staff, personId);
  if (ownerId) {
    const [o] = await ctx.db.select({ id: s.staff.id }).from(s.staff).where(and(eq(s.staff.id, ownerId), eq(s.staff.orgId, staff.orgId)));
    if (!o) throw new UserError('Pick someone from the list.');
  }
  const text = note?.trim().slice(0, 200) || null;
  const now = ctx.now();
  const done = status === 'resolved';
  await ctx.db.insert(s.barriers).values({
    orgId: staff.orgId, personId, kind, status, note: text, ownerId: ownerId ?? null, createdAt: now, updatedAt: now, resolvedAt: done ? now : null,
  }).onConflictDoUpdate({
    target: [s.barriers.personId, s.barriers.kind],
    set: { status, note: text, ownerId: ownerId ?? null, updatedAt: now, resolvedAt: done ? now : null },
  });
  await audit(ctx, staff, 'barrier.set', personId, `${kind}: ${status}`);
}

/** Opens a barrier on the system's own say-so, for example after a visit was missed for lack of a ride. Never overwrites work in progress. */
export async function ensureBarrierOpen(ctx: Ctx, orgId: number, personId: number, kind: BarrierKind, note: string) {
  const now = ctx.now();
  await ctx.db.insert(s.barriers).values({ orgId, personId, kind, status: 'open', note, createdAt: now, updatedAt: now })
    .onConflictDoUpdate({
      target: [s.barriers.personId, s.barriers.kind],
      // Only a barrier that was closed or dismissed comes back; one that is open or being worked on is left as it is.
      set: { status: 'open', note, updatedAt: now, resolvedAt: null },
      setWhere: inArray(s.barriers.status, ['resolved', 'not_needed']),
    });
}

/** How many open or in-progress barriers each person has. */
export async function openBarrierCounts(ctx: Ctx, staff: Staff): Promise<Map<number, number>> {
  const rows = await ctx.db.select({ personId: s.barriers.personId, n: sql<number>`count(*)::int` }).from(s.barriers)
    .where(and(eq(s.barriers.orgId, staff.orgId), inArray(s.barriers.status, ['open', 'in_progress']))).groupBy(s.barriers.personId);
  return new Map(rows.map((r) => [r.personId, r.n]));
}

/** Counts of each kind of barrier by status, with how long closed ones took. No one is named. */
export async function barrierStats(ctx: Ctx, staff: Staff) {
  const rows = await ctx.db.select({ kind: s.barriers.kind, status: s.barriers.status, createdAt: s.barriers.createdAt, resolvedAt: s.barriers.resolvedAt }).from(s.barriers)
    .where(eq(s.barriers.orgId, staff.orgId));
  return BARRIER_KINDS.map((kind) => {
    const mine = rows.filter((r) => r.kind === kind);
    const days = mine.filter((r) => r.resolvedAt).map((r) => (r.resolvedAt!.getTime() - r.createdAt.getTime()) / 86_400_000).sort((a, b) => a - b);
    return {
      kind,
      open: mine.filter((r) => r.status === 'open').length,
      inProgress: mine.filter((r) => r.status === 'in_progress').length,
      resolved: mine.filter((r) => r.status === 'resolved').length,
      notNeeded: mine.filter((r) => r.status === 'not_needed').length,
      medianDaysToResolve: days.length ? Math.round(days[Math.floor(days.length / 2)] * 10) / 10 : null,
    };
  });
}
