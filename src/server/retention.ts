// Keeping and removing personal data (NFR-12, NFR-16, FR-17, FR-35). The periods are the PRD's proposed
// starting values; counsel must confirm them before launch. "Removing" anonymizes: name, number, texts,
// notes, places and release date go, while counts (joined, kept, missed and why) remain.
import { and, eq, gt, gte, isNotNull, isNull, lt, lte, ne } from 'drizzle-orm';
import * as s from '@/db/schema';
import { audit, canManage, UserError, type Staff } from './common';
import type { Ctx } from './ctx';
import { createAlert, withdraw } from './messaging';
import { suppress } from './suppression';

export const RETENTION = { inactiveMonths: 12, requestDays: 30 };
const DAY = 86_400_000;
const REMOVED = 'removed';

type Person = typeof s.people.$inferSelect;

function inactiveCutoff(ctx: Ctx) {
  const d = new Date(ctx.now().getTime());
  d.setUTCMonth(d.getUTCMonth() - RETENTION.inactiveMonths);
  return d;
}

/** The last real contact: a text from the person, a visit that has happened, or staff finishing work on them. */
async function lastContact(ctx: Ctx, person: Person): Promise<Date> {
  const inbound = await ctx.db.select({ at: s.messages.at }).from(s.messages)
    .where(and(eq(s.messages.personId, person.id), eq(s.messages.direction, 'in')));
  const visits = await ctx.db.select({ at: s.appointments.startsAt }).from(s.appointments)
    .where(and(eq(s.appointments.personId, person.id), ne(s.appointments.status, 'cancelled'), lte(s.appointments.startsAt, ctx.now())));
  const closed = await ctx.db.select({ at: s.alerts.closedAt }).from(s.alerts).where(eq(s.alerts.personId, person.id));
  const times = [person.createdAt, person.activatedAt, ...[...inbound, ...visits, ...closed].map((r) => r.at)]
    .filter((d): d is Date => d !== null).map((d) => d.getTime());
  return new Date(Math.max(...times));
}

const upcomingVisits = (ctx: Ctx, personId: number) => and(
  eq(s.appointments.personId, personId), eq(s.appointments.status, 'scheduled'), gt(s.appointments.startsAt, ctx.now()));

export type Due = { personId: number; name: string; why: 'request' | 'inactive'; lastContact: Date; removeBy: Date };

/** Records waiting to be removed: every open request, and everyone with no contact for the retention period. */
export async function dueForRemoval(ctx: Ctx, orgId?: number): Promise<(Due & { orgId: number })[]> {
  const people = await ctx.db.select().from(s.people)
    .where(and(isNull(s.people.anonymizedAt), orgId ? eq(s.people.orgId, orgId) : undefined));
  const cutoff = inactiveCutoff(ctx);
  const out: (Due & { orgId: number })[] = [];
  for (const p of people) {
    // Nothing recent can be old enough, so skip the extra lookups.
    if (!p.deletionRequestedAt && p.createdAt >= cutoff) continue;
    const seen = await lastContact(ctx, p);
    if (p.deletionRequestedAt) {
      out.push({ personId: p.id, orgId: p.orgId, name: p.name, why: 'request', lastContact: seen,
        removeBy: new Date(p.deletionRequestedAt.getTime() + RETENTION.requestDays * DAY) });
    } else if (seen < cutoff) {
      // A visit still ahead is not past contact, but it does mean the person is still being helped.
      const [ahead] = await ctx.db.select({ id: s.appointments.id }).from(s.appointments).where(upcomingVisits(ctx, p.id)).limit(1);
      if (ahead) continue;
      out.push({ personId: p.id, orgId: p.orgId, name: p.name, why: 'inactive', lastContact: seen, removeBy: ctx.now() });
    }
  }
  return out.sort((a, b) => a.removeBy.getTime() - b.removeBy.getTime());
}

/** Irreversible. Callers check permission first. */
async function anonymize(ctx: Ctx, person: Person) {
  const { id, phone } = person;
  const shared = phone
    ? (await ctx.db.select({ id: s.people.id }).from(s.people).where(and(eq(s.people.phone, phone), ne(s.people.id, id)))).length > 0
    : false;
  await ctx.db.transaction(async (tx) => {
    await tx.delete(s.messages).where(eq(s.messages.personId, id));
    if (phone) await tx.delete(s.messages).where(and(eq(s.messages.phone, phone), isNull(s.messages.personId)));
    await tx.update(s.appointments).set({ provider: REMOVED, place: REMOVED, providerPhone: null, type: REMOVED }).where(eq(s.appointments.personId, id));
    await tx.update(s.appointments).set({ status: 'cancelled' }).where(and(eq(s.appointments.personId, id), eq(s.appointments.status, 'scheduled')));
    await tx.delete(s.personNotes).where(eq(s.personNotes.personId, id)); // notes are personal writing, so they go entirely
    // Barriers and referrals keep their kind and status for the counts; what was written about the person goes.
    await tx.update(s.barriers).set({ note: null }).where(eq(s.barriers.personId, id));
    await tx.update(s.referrals).set({ note: null }).where(eq(s.referrals.personId, id));
    // The count of rides stays, the details go, and a ride not yet taken is cancelled with the visit.
    await tx.update(s.rides).set({ pickupPlace: null, pickupAt: null, note: null }).where(eq(s.rides.personId, id));
    await tx.update(s.rides).set({ status: 'cancelled' }).where(and(eq(s.rides.personId, id), eq(s.rides.status, 'arranged')));
    await tx.update(s.alerts).set({ reason: REMOVED, action: REMOVED }).where(eq(s.alerts.personId, id));
    await tx.update(s.alerts).set({ status: 'closed', closedAt: ctx.now() }).where(and(eq(s.alerts.personId, id), ne(s.alerts.status, 'closed')));
    await tx.update(s.people).set({
      name: `Removed #${id}`, phone: null, email: null, backupContact: null, notes: '', releasedOn: null, chatState: null, chatData: null,
      sharedPhone: false, callsOnly: false, status: 'stopped', anonymizedAt: ctx.now(),
    }).where(eq(s.people.id, id));
  });
  // Remember, without keeping the number, not to message it unless its owner asks to join again.
  if (phone && !shared) await suppress(ctx, phone);
}

async function requireOwn(ctx: Ctx, staff: Staff, id: number) {
  const [p] = await ctx.db.select().from(s.people).where(and(eq(s.people.id, id), eq(s.people.orgId, staff.orgId)));
  if (!p) throw new UserError('Person not found.');
  if (p.anonymizedAt) throw new UserError('This person\'s data has already been removed.');
  return p;
}

/** How many records had their personal data removed in the last 12 months. A count only, never who. */
export async function removedCount(ctx: Ctx, orgId: number): Promise<number> {
  const rows = await ctx.db.select({ id: s.people.id }).from(s.people)
    .where(and(eq(s.people.orgId, orgId), gte(s.people.anonymizedAt, inactiveCutoff(ctx))));
  return rows.length;
}

/**
 * Any staff member can record the request. Texts and sharing stop at once, upcoming visits are cancelled
 * (without a text), and removal is due within 30 days.
 */
export async function recordDeletionRequest(ctx: Ctx, staff: Staff, id: number) {
  const person = await requireOwn(ctx, staff, id);
  if (person.deletionRequestedAt) throw new UserError('A request is already recorded.');
  if (person.status !== 'stopped') await withdraw(ctx, person, `staff:${staff.id}`);
  const requestedAt = ctx.now();
  await ctx.db.update(s.people).set({ deletionRequestedAt: requestedAt }).where(eq(s.people.id, id));
  const cancelled = await ctx.db.update(s.appointments).set({ status: 'cancelled' })
    .where(upcomingVisits(ctx, id)).returning({ id: s.appointments.id });
  const note = cancelled.length ? ' Upcoming visits were cancelled in Anchor. Tell the provider if needed.' : '';
  await createAlert(ctx, person, 'delete_request',
    `Asked for their data to be removed. A program manager must do it within ${RETENTION.requestDays} days.${note}`,
    new Date(requestedAt.getTime() + RETENTION.requestDays * DAY)); // overdue only once the legal period has passed
  await audit(ctx, staff, 'person.delete_requested', id, cancelled.length ? `visits cancelled: ${cancelled.length}` : null);
}

export async function removePersonData(ctx: Ctx, staff: Staff, id: number) {
  if (!canManage(staff)) throw new UserError('Only a program manager can remove data.');
  const person = await requireOwn(ctx, staff, id);
  await anonymize(ctx, person);
  await audit(ctx, staff, 'person.data_removed', id, person.deletionRequestedAt ? 'on request' : 'by a program manager');
}

/** A copy of everything held about one person, for a request to see it (FR-17). */
export async function exportPerson(ctx: Ctx, staff: Staff, id: number) {
  if (!canManage(staff)) throw new UserError('Only a program manager can export data.');
  const [person] = await ctx.db.select().from(s.people).where(and(eq(s.people.id, id), eq(s.people.orgId, staff.orgId)));
  if (!person) throw new UserError('Person not found.');
  const data = {
    madeAt: ctx.now().toISOString(),
    person,
    consents: await ctx.db.select().from(s.consents).where(eq(s.consents.personId, id)),
    visits: await ctx.db.select().from(s.appointments).where(eq(s.appointments.personId, id)),
    texts: await ctx.db.select().from(s.messages).where(eq(s.messages.personId, id)),
    alerts: await ctx.db.select().from(s.alerts).where(eq(s.alerts.personId, id)),
    notes: await ctx.db.select().from(s.personNotes).where(eq(s.personNotes.personId, id)),
    barriers: await ctx.db.select().from(s.barriers).where(eq(s.barriers.personId, id)),
    referrals: await ctx.db.select().from(s.referrals).where(eq(s.referrals.personId, id)),
    rides: await ctx.db.select().from(s.rides).where(eq(s.rides.personId, id)),
  };
  await audit(ctx, staff, 'person.export', id);
  return data;
}

/**
 * Automatic removal. Off unless RETENTION_AUTO=on, because it cannot be undone and the periods are not yet
 * confirmed by counsel. Requests are removed a day before their deadline. Old texts from numbers that never
 * had a record are deleted too. The audit log is kept.
 */
export async function runRetention(ctx: Ctx): Promise<number> {
  const due = (await dueForRemoval(ctx)).filter(
    (d) => d.why === 'inactive' || d.removeBy.getTime() - DAY <= ctx.now().getTime());
  for (const d of due) {
    const [person] = await ctx.db.select().from(s.people).where(eq(s.people.id, d.personId));
    await anonymize(ctx, person);
    await ctx.db.insert(s.auditLog).values({ at: ctx.now(), orgId: d.orgId, personId: d.personId, action: 'person.data_removed', detail: `automatic: ${d.why}` });
  }

  const old = and(isNull(s.messages.personId), lt(s.messages.at, inactiveCutoff(ctx)), isNotNull(s.messages.phone));
  const stray = await ctx.db.select().from(s.messages).where(old);
  // A number that said STOP must stay unmessaged after its texts are gone.
  for (const m of stray) {
    if (m.direction === 'in' && /^\W*(stop|stopall|unsubscribe|cancel|end|quit)\W*$/i.test(m.body)) await suppress(ctx, m.phone!); // only rows with a phone were selected
  }
  if (stray.length) await ctx.db.delete(s.messages).where(old);
  return due.length;
}
