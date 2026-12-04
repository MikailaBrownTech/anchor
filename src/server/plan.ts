// Sprint 3: what the public plan page shows and does (FR-6, FR-7, US-2, US-4, US-5).
// Access is by signed, expiring link only. A person who texted STOP has no plan page.
import { and, asc, eq, gt, ne, notInArray } from 'drizzle-orm';
import * as s from '@/db/schema';
import { PHONE_PLACE } from './booking';
import type { Ctx } from './ctx';
import { createAlert, requestRide } from './messaging';
import { readPlanToken } from './plan-token';

export async function planData(ctx: Ctx, token: string) {
  const id = readPlanToken(ctx, token);
  if (!id) return null;
  const [person] = await ctx.db.select().from(s.people).where(and(eq(s.people.id, id), notInArray(s.people.status, s.GONE_STATUSES)));
  if (!person) return null;
  const [org] = await ctx.db.select().from(s.orgs).where(eq(s.orgs.id, person.orgId));
  const visits = await ctx.db.select().from(s.appointments)
    .where(and(eq(s.appointments.personId, id), eq(s.appointments.status, 'scheduled'),
      gt(s.appointments.startsAt, new Date(ctx.now().getTime() - 3 * 3_600_000))))
    .orderBy(asc(s.appointments.startsAt));
  const next = visits[0] ?? null;
  const byPhone = next?.place === PHONE_PLACE;
  return {
    person,
    org,
    next,
    later: visits.slice(1),
    byPhone,
    // Directions and rides only make sense when there is somewhere to go.
    directionsUrl: next && !byPhone ? `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(next.place)}` : null,
  };
}

export type PlanRequest = 'ride' | 'help';

/** A button press on the plan page. Pressing it again does not raise a second alert or send another text. */
export async function planRequest(ctx: Ctx, token: string, request: PlanRequest): Promise<boolean> {
  const data = await planData(ctx, token);
  if (!data) return false;
  const { person } = data;
  const [open] = await ctx.db.select({ id: s.alerts.id }).from(s.alerts)
    .where(and(eq(s.alerts.personId, person.id), eq(s.alerts.kind, request), ne(s.alerts.status, 'closed'))).limit(1);
  if (open) return true;
  if (request === 'ride') await requestRide(ctx, person);
  else await createAlert(ctx, person, 'help', 'Person asked for help from the plan page.');
  return true;
}
