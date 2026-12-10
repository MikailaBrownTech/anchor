// Booking a time to talk with a case manager, by phone or in person. Times come from the organization's
// staffed hours, in fixed-length slots, limited by how many case workers can take a slot at once.
import { and, eq, gte, lte } from 'drizzle-orm';
import * as s from '@/db/schema';
import { isWeekend, nextWindow } from '@/lib/hours';
import { localDateKey } from '@/lib/time';
import type { Ctx } from './ctx';

type Org = typeof s.orgs.$inferSelect;
type Person = typeof s.people.$inferSelect;
export type Mode = 'phone' | 'visit';

export const HORIZON_DAYS = 14;
/** Stored as the place of a phone appointment, so pages know there is nowhere to travel to. */
export const PHONE_PLACE = 'We will call you at this number';

async function bookedCounts(ctx: Ctx, orgId: number, from: Date, to: Date) {
  const rows = await ctx.db.select({ startsAt: s.appointments.startsAt }).from(s.appointments)
    .innerJoin(s.people, eq(s.people.id, s.appointments.personId))
    .where(and(eq(s.people.orgId, orgId), eq(s.appointments.kind, 'contact'), eq(s.appointments.status, 'scheduled'),
      gte(s.appointments.startsAt, from), lte(s.appointments.startsAt, to)));
  const counts = new Map<number, number>();
  for (const r of rows) counts.set(r.startsAt.getTime(), (counts.get(r.startsAt.getTime()) ?? 0) + 1);
  return counts;
}

/**
 * Up to `count` open times, earliest first, taking the first free slot on each separate day so the person gets
 * real choices (not three slots on one afternoon). Empty if the organization has no structured hours.
 */
export async function openSlots(ctx: Ctx, org: Org, count = 3): Promise<Date[]> {
  if (!org.hours) return [];
  const step = org.slotMinutes * 60_000;
  const now = ctx.now().getTime();
  const earliest = now + org.slotLeadMinutes * 60_000;
  const horizon = now + HORIZON_DAYS * 86_400_000;
  const booked = await bookedCounts(ctx, org.id, new Date(earliest), new Date(horizon));

  const out: Date[] = [];
  const days = new Set<string>();
  let t = new Date(now);
  for (let guard = 0; guard < 60 && out.length < count; guard++) {
    const w = nextWindow(org.hours, t);
    if (!w || w.start.getTime() > horizon) break;
    t = new Date(w.end.getTime()); // the next loop finds the following window
    if (isWeekend(w.start)) continue; // never offer a weekend, whatever the hours say
    const day = localDateKey(w.start);
    if (days.has(day)) continue;
    const from = Math.max(w.start.getTime(), earliest);
    const firstStep = Math.ceil((from - w.start.getTime()) / step);
    for (let slot = w.start.getTime() + firstStep * step; slot + step <= w.end.getTime(); slot += step) {
      if ((booked.get(slot) ?? 0) < org.slotCapacity) {
        out.push(new Date(slot));
        days.add(day);
        break;
      }
    }
  }
  return out;
}

/** Books the slot unless it filled up in the meantime. Returns null when it is no longer free. */
export async function bookSlot(ctx: Ctx, person: Person, org: Org, startsAt: Date, mode: Mode) {
  const counts = await bookedCounts(ctx, org.id, startsAt, startsAt);
  if ((counts.get(startsAt.getTime()) ?? 0) >= org.slotCapacity) return null;
  const [row] = await ctx.db.insert(s.appointments).values({
    personId: person.id,
    kind: 'contact',
    provider: org.name,
    type: mode === 'phone' ? 'Phone call with a case manager' : 'Visit with a case manager',
    startsAt,
    place: mode === 'phone' ? PHONE_PLACE : (org.address ?? 'Our office'),
    confirmed: true, // we are the provider, so it is confirmed by definition
  }).returning();
  return row;
}
