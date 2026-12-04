// Before release. A person can be added while they are still inside, with their expected release date. Nothing is
// texted or emailed until that day. Then the first messages go out together, the clock for check-ins starts, and the
// person shows up on the release list with whether their first visit is booked and what could stand in the way.
import { and, asc, eq, gte, isNotNull, lte, ne, notInArray } from 'drizzle-orm';
import * as s from '@/db/schema';
import { localDateKey } from '@/lib/time';
import { audit, UserError, type Staff } from './common';
import type { Ctx } from './ctx';
import { sendAppointmentText, sendText, staffLine, T } from './messaging';
import { planUrl } from './plan-token';

type Person = typeof s.people.$inferSelect;
const DAY = 86_400_000;

/** The first message or messages a person gets: the join text for someone with a phone, the invitation for email. */
export async function sendFirstTexts(ctx: Ctx, person: Person, hasVisit: boolean) {
  const [org] = await ctx.db.select().from(s.orgs).where(eq(s.orgs.id, person.orgId));
  if (person.email && !person.phone) {
    await sendText(ctx, person, 'consent', T.consent(staffLine(org, ctx.now())), { force: true });
    return;
  }
  await sendText(ctx, person, 'welcome', T.welcome(staffLine(org, ctx.now()), planUrl(ctx, person.id), hasVisit));
  await sendAppointmentText(ctx, person);
}

/** Whole days from one YYYY-MM-DD date to another. */
export const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / DAY);

/**
 * Lets a held person start: clears the hold, starts their clock, and sends the first messages. Only one caller can win,
 * so two schedulers running together cannot send them twice. Returns false if there was nothing to release.
 */
export async function releaseHeld(ctx: Ctx, personId: number): Promise<boolean> {
  const [person] = await ctx.db.update(s.people).set({ releaseHold: false })
    .where(and(eq(s.people.id, personId), eq(s.people.releaseHold, true), notInArray(s.people.status, s.GONE_STATUSES))).returning();
  if (!person) return false;
  let current = person;
  // Someone with a phone is already signed up, so their clock starts now. Someone added by email starts when they press Join.
  if (person.status === 'active') [current] = await ctx.db.update(s.people).set({ activatedAt: ctx.now() }).where(eq(s.people.id, personId)).returning();
  if (current.callsOnly) return true; // calls-only people are never texted
  const visit = await ctx.db.select({ id: s.appointments.id }).from(s.appointments)
    .where(and(eq(s.appointments.personId, personId), eq(s.appointments.status, 'scheduled'))).limit(1);
  await sendFirstTexts(ctx, current, visit.length > 0);
  return true;
}

/** Run by the scheduler: everyone whose release date has come. */
export async function releaseDue(ctx: Ctx): Promise<number> {
  const today = localDateKey(ctx.now());
  const due = await ctx.db.select({ id: s.people.id }).from(s.people)
    .where(and(eq(s.people.releaseHold, true), isNotNull(s.people.releasedOn), lte(s.people.releasedOn, today)));
  let n = 0;
  for (const { id } of due) if (await releaseHeld(ctx, id)) n++;
  return n;
}

/** Staff say the person is out now, earlier than the date they entered. Sets today as the release date and starts them. */
export async function releaseNow(ctx: Ctx, staff: Staff, personId: number): Promise<string> {
  const [person] = await ctx.db.select().from(s.people).where(and(eq(s.people.id, personId), eq(s.people.orgId, staff.orgId)));
  if (!person) throw new UserError('Person not found.');
  if (!person.releaseHold) throw new UserError('They are already started.');
  await ctx.db.update(s.people).set({ releasedOn: localDateKey(ctx.now()) }).where(eq(s.people.id, personId));
  await releaseHeld(ctx, personId);
  await audit(ctx, staff, 'person.release_now', personId);
  return 'Started. Their first messages were sent.';
}

export type ReleaseRow = {
  person: Person;
  daysToRelease: number; // negative once they are out
  firstVisit: { startsAt: Date; status: string } | null;
  openBarriers: number;
  caseManager: string | null;
};

/** People due out in the next three weeks or out in the last ten days, soonest first. */
export async function releasePipeline(ctx: Ctx, staff: Staff) {
  const today = localDateKey(ctx.now());
  const back = new Date(ctx.now().getTime() - 10 * DAY).toISOString().slice(0, 10);
  const ahead = new Date(ctx.now().getTime() + 21 * DAY).toISOString().slice(0, 10);
  const people = (await ctx.db.select().from(s.people).where(and(eq(s.people.orgId, staff.orgId), isNotNull(s.people.releasedOn),
    gte(s.people.releasedOn, back), lte(s.people.releasedOn, ahead), notInArray(s.people.status, s.GONE_STATUSES)))).filter((p) => !p.anonymizedAt);
  if (!people.length) return { rows: [] as ReleaseRow[], dueOut: 0, dueOutBooked: 0, dueOutNoVisit: 0, outNoVisit: 0 };
  // Joined on the organization rather than listing ids, so the query stays small.
  const visits = await ctx.db.select({ personId: s.appointments.personId, startsAt: s.appointments.startsAt, status: s.appointments.status }).from(s.appointments)
    .innerJoin(s.people, eq(s.people.id, s.appointments.personId))
    .where(and(eq(s.people.orgId, staff.orgId), eq(s.appointments.kind, 'treatment'), ne(s.appointments.status, 'cancelled'))).orderBy(asc(s.appointments.startsAt));
  const barriers = await ctx.db.select({ personId: s.barriers.personId, status: s.barriers.status }).from(s.barriers).where(eq(s.barriers.orgId, staff.orgId));
  const names = new Map((await ctx.db.select({ id: s.staff.id, name: s.staff.name }).from(s.staff).where(eq(s.staff.orgId, staff.orgId))).map((r) => [r.id, r.name]));
  const rows: ReleaseRow[] = people.map((person) => ({
    person,
    daysToRelease: daysBetween(today, person.releasedOn!),
    firstVisit: visits.find((v) => v.personId === person.id) ?? null,
    openBarriers: barriers.filter((b) => b.personId === person.id && (b.status === 'open' || b.status === 'in_progress')).length,
    caseManager: person.caseManagerId ? names.get(person.caseManagerId) ?? null : null,
  })).sort((a, b) => a.daysToRelease - b.daysToRelease || a.person.name.localeCompare(b.person.name));
  const soon = rows.filter((r) => r.daysToRelease >= 0 && r.daysToRelease <= 7);
  return {
    rows,
    dueOut: soon.length,
    dueOutBooked: soon.filter((r) => r.firstVisit).length,
    dueOutNoVisit: soon.filter((r) => !r.firstVisit).length,
    outNoVisit: rows.filter((r) => r.daysToRelease < 0 && !r.firstVisit).length,
  };
}
