// Closing a case: the person has moved on (finished, moved away, in custody long-term, asked to stop working with us).
// Closing needs a reason and a written note, so the next person to open the record knows why. Texts stop at once,
// the person leaves every working list, and their open alerts are closed. Nothing is deleted: the record, the note
// and the counts stay, and the case can be reopened. Removing personal data is a separate step (retention.ts).
import { and, desc, eq, isNull, ne } from 'drizzle-orm';
import * as s from '@/db/schema';
import type { Ctx } from './ctx';
import { audit, UserError, type Staff } from './common';
import { getPerson } from './staff';

export const CLOSE_REASONS = [
  'Goals met: in treatment and doing well',
  'Moved out of the area',
  'Back in custody',
  'Asked to stop working with us',
  'No contact for a long time',
  'Transferred to another program',
  'Died',
  'Other',
] as const;
export type CloseReason = (typeof CLOSE_REASONS)[number];

export const CLOSE_NOTE_MIN = 20;
export const CLOSE_NOTE_MAX = 1000;

export const isCloseReason = (r: string): r is CloseReason => (CLOSE_REASONS as readonly string[]).includes(r);

export async function closeCase(ctx: Ctx, staff: Staff, personId: number, reason: string, note: string, source: 'staff' | 'ai' = 'staff') {
  const person = await getPerson(ctx, staff, personId);
  if (!person) throw new UserError('Person not found.');
  if (person.anonymizedAt) throw new UserError('This person\'s data has been removed.');
  if (person.status === 'closed') throw new UserError('This case is already closed.');
  if (!isCloseReason(reason)) throw new UserError('Choose why the case is closing.');
  const text = (note ?? '').trim();
  if (text.length < CLOSE_NOTE_MIN) throw new UserError(`Write a closing note of at least ${CLOSE_NOTE_MIN} characters: why it is closing and anything the next person should know.`);
  if (text.length > CLOSE_NOTE_MAX) throw new UserError(`Keep the closing note under ${CLOSE_NOTE_MAX} characters.`);

  const now = ctx.now();
  // Only one caller can close it, so a double click cannot record two notes.
  const [closed] = await ctx.db.update(s.people)
    .set({ status: 'closed', chatState: null, chatData: null, closedAt: now, closedById: staff.id, closeReason: reason, closeNote: text })
    .where(and(eq(s.people.id, person.id), ne(s.people.status, 'closed'))).returning();
  if (!closed) throw new UserError('This case is already closed.');

  await ctx.db.update(s.alerts)
    .set({ status: 'closed', action: `Case closed: ${reason}`, closedAt: now, autoClosed: true }) // not counted as a response time
    .where(and(eq(s.alerts.personId, person.id), ne(s.alerts.status, 'closed')));
  // The note also goes into the person's notes, so it stays in their history after a reopen.
  await ctx.db.insert(s.personNotes).values({
    orgId: staff.orgId, personId: person.id, authorId: staff.id, body: `Case closed (${reason}). ${text}`.slice(0, CLOSE_NOTE_MAX + 120),
    source, createdAt: now,
  });
  await audit(ctx, staff, 'person.close', person.id, `${reason}${source === 'ai' ? ' (AI-assisted note)' : ''}`);
  return closed;
}

/** Back to where they were before: active if they had joined, waiting if not, stopped if they had texted STOP. Texts resume. */
export async function reopenCase(ctx: Ctx, staff: Staff, personId: number) {
  const person = await getPerson(ctx, staff, personId);
  if (!person) throw new UserError('Person not found.');
  if (person.status !== 'closed') throw new UserError('This case is not closed.');
  const [lastConsent] = await ctx.db.select({ kind: s.consents.kind }).from(s.consents)
    .where(eq(s.consents.personId, person.id)).orderBy(desc(s.consents.at), desc(s.consents.id)).limit(1);
  const status = lastConsent?.kind === 'withdraw' ? 'stopped' : person.activatedAt ? 'active' : 'pending';
  const [row] = await ctx.db.update(s.people)
    .set({ status, missedReplies: 0, closedAt: null, closedById: null, closeReason: null, closeNote: null })
    .where(and(eq(s.people.id, person.id), eq(s.people.status, 'closed'))).returning();
  if (!row) throw new UserError('This case is not closed.');
  await ctx.db.insert(s.personNotes).values({ orgId: staff.orgId, personId: person.id, authorId: staff.id, body: 'Case reopened.', source: 'staff', createdAt: ctx.now() });
  await audit(ctx, staff, 'person.reopen', person.id);
  return row;
}

/** Closed cases, most recently closed first, so staff can find and reopen one. Removed records are left out. */
export async function closedCases(ctx: Ctx, staff: Staff) {
  return ctx.db.select().from(s.people)
    .where(and(eq(s.people.orgId, staff.orgId), eq(s.people.status, 'closed'), isNull(s.people.anonymizedAt)))
    .orderBy(desc(s.people.closedAt));
}
