// People who have joined (or been added) but have no treatment visit yet: they asked for a phone call or a visit
// with a case manager to get enrolled and referred. Worked out from the records, so nothing here is typed in twice.
import { and, eq, inArray, isNull, ne } from 'drizzle-orm';
import * as s from '@/db/schema';
import { PHONE_PLACE } from './booking';
import type { Ctx } from './ctx';
import type { Staff } from './staff';

export type Waiting = {
  person: typeof s.people.$inferSelect;
  /** What they asked for, if they got as far as choosing. */
  wants: 'phone' | 'visit' | null;
  /** When the case manager contact is booked, if it is. */
  contactAt: Date | null;
  stage: 'booked' | 'choosing' | 'not started' | 'has not said YES';
};

export async function awaitingEnrollment(ctx: Ctx, staff: Staff): Promise<Waiting[]> {
  const people = await ctx.db.select().from(s.people).where(and(
    eq(s.people.orgId, staff.orgId), inArray(s.people.status, ['pending', 'active']), isNull(s.people.anonymizedAt), eq(s.people.releaseHold, false),
    isNull(s.people.deletionRequestedAt)));
  if (!people.length) return [];
  // Joined on the organization rather than listing every id, so the query stays small.
  const visits = await ctx.db.select({ personId: s.appointments.personId, kind: s.appointments.kind, status: s.appointments.status, startsAt: s.appointments.startsAt, place: s.appointments.place })
    .from(s.appointments).innerJoin(s.people, eq(s.people.id, s.appointments.personId))
    .where(and(eq(s.people.orgId, staff.orgId), ne(s.appointments.status, 'cancelled')));
  const hasTreatment = new Set(visits.filter((v) => v.kind === 'treatment').map((v) => v.personId));
  const contact = new Map<number, (typeof visits)[number]>();
  for (const v of visits) {
    if (v.kind !== 'contact' || v.status !== 'scheduled') continue;
    const seen = contact.get(v.personId);
    if (!seen || v.startsAt < seen.startsAt) contact.set(v.personId, v);
  }

  const out: Waiting[] = [];
  for (const person of people) {
    if (hasTreatment.has(person.id)) continue;
    const c = contact.get(person.id);
    const choosing = person.chatState === 'awaiting_mode' || person.chatState === 'awaiting_slot';
    const wantsNow = person.chatData?.mode ?? null;
    out.push({
      person,
      wants: c ? (c.place === PHONE_PLACE ? 'phone' : 'visit') : wantsNow,
      contactAt: c?.startsAt ?? null,
      stage: person.status === 'pending' ? 'has not said YES' : c ? 'booked' : choosing ? 'choosing' : 'not started',
    });
  }
  const rank = { booked: 0, choosing: 1, 'not started': 2, 'has not said YES': 3 } as const;
  return out.sort((a, b) =>
    rank[a.stage] - rank[b.stage] || (a.contactAt?.getTime() ?? 0) - (b.contactAt?.getTime() ?? 0) || a.person.name.localeCompare(b.person.name));
}

export const stageText = (w: Waiting) =>
  w.stage === 'booked' ? `${w.wants === 'phone' ? 'Phone call' : 'Visit'} booked`
    : w.stage === 'choosing' ? 'Choosing a time'
      : w.stage === 'not started' ? 'No time chosen yet'
        : 'Has not said YES yet';
