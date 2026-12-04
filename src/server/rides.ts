// Rides: a record of each bus pass or ride arranged, so they can be counted, nothing is arranged twice, and visits
// that still need one can be found before the day. The pickup place and note are for staff only: they are never put
// in a text, an email, a plan page or anything sent to the AI.
import { and, asc, desc, eq, gte, inArray, lt, ne, notInArray } from 'drizzle-orm';
import * as s from '@/db/schema';
import { clevelandToUtc } from '@/lib/hours';
import type { Ctx } from './ctx';
import { nextAppointment } from './messaging';
import { audit, UserError, type Staff } from './common';

export const RIDE_KINDS = { bus_pass: 'Bus pass', ride: 'Ride' } as const;
export type RideKind = keyof typeof RIDE_KINDS;
export const RIDE_STATUSES = ['arranged', 'done', 'cancelled'] as const;
export type RideDetails = { pickupPlace?: string; pickupAt?: string; note?: string };

const DAY = 86_400_000;

/** A Cleveland wall-clock time from a date field (YYYY-MM-DDTHH:MM), or null if blank. */
function parseLocal(value: string | undefined): Date | null {
  const text = value?.trim();
  if (!text) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(text);
  if (!m) throw new UserError('Pick a pickup date and time, or leave it blank.');
  const [y, mo, d, h, mi] = m.slice(1).map(Number);
  const date = clevelandToUtc(y, mo, d, h, mi);
  if (Number.isNaN(date.getTime())) throw new UserError('Pick a pickup date and time, or leave it blank.');
  return date;
}

/** Records a ride or bus pass for a person, linked to their next visit. Callers have already checked the person is theirs. */
export async function logRide(ctx: Ctx, staff: Staff, args: { personId: number; kind: RideKind; alertId?: number | null; details?: RideDetails }) {
  const visit = await nextAppointment(ctx, args.personId);
  const d = args.details ?? {};
  const [row] = await ctx.db.insert(s.rides).values({
    orgId: staff.orgId, personId: args.personId, appointmentId: visit?.id ?? null, alertId: args.alertId ?? null, kind: args.kind,
    pickupPlace: d.pickupPlace?.trim().slice(0, 200) || null, pickupAt: parseLocal(d.pickupAt), note: d.note?.trim().slice(0, 200) || null,
    arrangedBy: staff.id, createdAt: ctx.now(),
  }).returning();
  await audit(ctx, staff, 'ride.arrange', args.personId, `${args.kind}, ride ${row.id}`);
  return row;
}

export async function listRides(ctx: Ctx, staff: Staff, days = 180) {
  return ctx.db.select({ ride: s.rides, personName: s.people.name, visitAt: s.appointments.startsAt, byName: s.staff.name }).from(s.rides)
    .innerJoin(s.people, eq(s.people.id, s.rides.personId))
    .leftJoin(s.appointments, eq(s.appointments.id, s.rides.appointmentId))
    .leftJoin(s.staff, eq(s.staff.id, s.rides.arrangedBy))
    .where(and(eq(s.rides.orgId, staff.orgId), gte(s.rides.createdAt, new Date(ctx.now().getTime() - days * DAY))))
    .orderBy(desc(s.rides.createdAt));
}

export async function ridesForPerson(ctx: Ctx, staff: Staff, personId: number) {
  return ctx.db.select().from(s.rides).where(and(eq(s.rides.orgId, staff.orgId), eq(s.rides.personId, personId))).orderBy(desc(s.rides.createdAt));
}

/** Counts of rides and bus passes by month, for funders and planning. Cancelled ones are left out. */
export async function rideStats(ctx: Ctx, staff: Staff) {
  const rows = await ctx.db.select({ kind: s.rides.kind, status: s.rides.status, at: s.rides.createdAt }).from(s.rides)
    .where(and(eq(s.rides.orgId, staff.orgId), gte(s.rides.createdAt, new Date(ctx.now().getTime() - 190 * DAY))));
  const live = rows.filter((r) => r.status !== 'cancelled');
  const month = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit' }).format(d);
  const byMonth = new Map<string, { bus_pass: number; ride: number }>();
  for (const r of live) {
    const k = month(r.at);
    const m = byMonth.get(k) ?? { bus_pass: 0, ride: 0 };
    if (r.kind === 'bus_pass') m.bus_pass++; else m.ride++;
    byMonth.set(k, m);
  }
  const thisMonth = byMonth.get(month(ctx.now())) ?? { bus_pass: 0, ride: 0 };
  return {
    thisMonth,
    arranged: rows.filter((r) => r.status === 'arranged').length,
    months: [...byMonth].sort(([a], [b]) => (a < b ? 1 : -1)).slice(0, 6).map(([key, v]) => ({ key, ...v })),
  };
}

export async function setRideStatus(ctx: Ctx, staff: Staff, id: number, status: string) {
  if (!(RIDE_STATUSES as readonly string[]).includes(status)) throw new UserError('Unknown status.');
  const rows = await ctx.db.update(s.rides).set({ status }).where(and(eq(s.rides.id, id), eq(s.rides.orgId, staff.orgId))).returning();
  if (!rows.length) throw new UserError('Ride not found.');
  await audit(ctx, staff, 'ride.status', rows[0].personId, `ride ${id} ${status}`);
}

/** Staff mark a visit as one that will need a ride. */
export async function setRideNeeded(ctx: Ctx, staff: Staff, visitId: number, needed: boolean) {
  const [row] = await ctx.db.select({ id: s.appointments.id, personId: s.appointments.personId }).from(s.appointments)
    .innerJoin(s.people, eq(s.people.id, s.appointments.personId))
    .where(and(eq(s.appointments.id, visitId), eq(s.people.orgId, staff.orgId)));
  if (!row) throw new UserError('Visit not found.');
  await ctx.db.update(s.appointments).set({ rideNeeded: needed }).where(eq(s.appointments.id, visitId));
  await audit(ctx, staff, 'ride.flag', row.personId, `visit ${visitId} ${needed ? 'needs' : 'does not need'} a ride`);
}

/** True if a visit is flagged for a ride, or this person has missed a visit before for lack of one. */
export async function likelyNeedsRide(ctx: Ctx, personId: number, visit?: { rideNeeded: boolean }): Promise<boolean> {
  if (visit?.rideNeeded) return true;
  const [row] = await ctx.db.select({ id: s.appointments.id }).from(s.appointments)
    .where(and(eq(s.appointments.personId, personId), eq(s.appointments.status, 'missed'), eq(s.appointments.missedReason, 'no ride'))).limit(1);
  return !!row;
}

/** Upcoming treatment visits that are flagged, or likely, to need a ride and have none arranged yet. */
export async function ridesToArrange(ctx: Ctx, staff: Staff, withinDays = 3) {
  const now = ctx.now();
  const visits = await ctx.db.select({ visit: s.appointments, personName: s.people.name }).from(s.appointments)
    .innerJoin(s.people, eq(s.people.id, s.appointments.personId))
    .where(and(eq(s.people.orgId, staff.orgId), eq(s.appointments.status, 'scheduled'), eq(s.appointments.kind, 'treatment'),
      notInArray(s.people.status, s.GONE_STATUSES), gte(s.appointments.startsAt, now), lt(s.appointments.startsAt, new Date(now.getTime() + withinDays * DAY))))
    .orderBy(asc(s.appointments.startsAt));
  if (!visits.length) return [];
  const missedForRide = new Set((await ctx.db.select({ personId: s.appointments.personId }).from(s.appointments)
    .innerJoin(s.people, eq(s.people.id, s.appointments.personId))
    .where(and(eq(s.people.orgId, staff.orgId), eq(s.appointments.status, 'missed'), eq(s.appointments.missedReason, 'no ride')))).map((r) => r.personId));
  const arranged = new Set((await ctx.db.select({ appointmentId: s.rides.appointmentId }).from(s.rides)
    .where(and(eq(s.rides.orgId, staff.orgId), inArray(s.rides.status, ['arranged', 'done'])))).map((r) => r.appointmentId));
  return visits
    .filter((v) => (v.visit.rideNeeded || missedForRide.has(v.visit.personId)) && !arranged.has(v.visit.id))
    .map((v) => ({ ...v, why: v.visit.rideNeeded ? 'Marked as needing a ride' : 'Missed a visit before for lack of a ride' }));
}

/**
 * Arranges a ride or bus pass for an upcoming visit without waiting for the person to ask: logs it, tells them with the
 * approved message, and closes any open ride alert for them.
 */
export async function arrangeForVisit(ctx: Ctx, staff: Staff, visitId: number, kind: string, details?: RideDetails) {
  if (!(kind in RIDE_KINDS)) throw new UserError('Pick a bus pass or a ride.');
  const [row] = await ctx.db.select({ visit: s.appointments, person: s.people }).from(s.appointments)
    .innerJoin(s.people, eq(s.people.id, s.appointments.personId))
    .where(and(eq(s.appointments.id, visitId), eq(s.people.orgId, staff.orgId)));
  if (!row) throw new UserError('Visit not found.');
  if (row.visit.status !== 'scheduled') throw new UserError('That visit is already over.');
  const [already] = await ctx.db.select({ id: s.rides.id }).from(s.rides)
    .where(and(eq(s.rides.appointmentId, visitId), inArray(s.rides.status, ['arranged', 'done']))).limit(1);
  if (already) throw new UserError('A ride is already arranged for that visit.');
  const d = details ?? {};
  const [ride] = await ctx.db.insert(s.rides).values({
    orgId: staff.orgId, personId: row.person.id, appointmentId: visitId, kind,
    pickupPlace: d.pickupPlace?.trim().slice(0, 200) || null, pickupAt: parseLocal(d.pickupAt), note: d.note?.trim().slice(0, 200) || null,
    arrangedBy: staff.id, createdAt: ctx.now(),
  }).returning();
  await audit(ctx, staff, 'ride.arrange', row.person.id, `${kind}, ride ${ride.id}`);
  await ctx.db.update(s.alerts).set({ status: 'closed', action: `${RIDE_KINDS[kind as RideKind]} arranged.`, closedAt: ctx.now(), ownerId: staff.id })
    .where(and(eq(s.alerts.personId, row.person.id), eq(s.alerts.kind, 'ride'), ne(s.alerts.status, 'closed')));
  const { sendText, T } = await import('./messaging');
  const sent = await sendText(ctx, row.person, 'notice', kind === 'bus_pass' ? T.ridePass() : T.rideArranged());
  return sent && sent.status !== 'failed' ? `${RIDE_KINDS[kind as RideKind]} arranged and they were told.` : `${RIDE_KINDS[kind as RideKind]} arranged. No message was sent, so tell them another way.`;
}
