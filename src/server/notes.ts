// Notes staff keep about a person: dated, signed, non-clinical. An entry drafted with AI help is marked as such.
import { and, desc, eq } from 'drizzle-orm';
import * as s from '@/db/schema';
import type { Ctx } from './ctx';
import { audit, canManage, UserError, type Staff } from './common';
import { getPerson } from './staff';

export const NOTE_MAX = 1000;
export type NoteSource = 'staff' | 'ai';

export async function addNote(ctx: Ctx, staff: Staff, personId: number, body: string, source: NoteSource = 'staff') {
  const person = await getPerson(ctx, staff, personId);
  if (!person) throw new UserError('Person not found.');
  if (person.anonymizedAt) throw new UserError('This person\'s data has been removed.');
  const text = body?.trim();
  if (!text) throw new UserError('Write the note first.');
  if (text.length > NOTE_MAX) throw new UserError(`Keep a note under ${NOTE_MAX} characters.`);
  const [row] = await ctx.db.insert(s.personNotes).values({
    orgId: staff.orgId, personId, authorId: staff.id, body: text, source: source === 'ai' ? 'ai' : 'staff', createdAt: ctx.now(),
  }).returning();
  await audit(ctx, staff, 'note.add', personId, `note ${row.id}${source === 'ai' ? ' (AI draft)' : ''}`);
  return row;
}

export async function listNotes(ctx: Ctx, staff: Staff, personId: number) {
  return ctx.db.select({ note: s.personNotes, authorName: s.staff.name }).from(s.personNotes)
    .leftJoin(s.staff, eq(s.staff.id, s.personNotes.authorId))
    .where(and(eq(s.personNotes.orgId, staff.orgId), eq(s.personNotes.personId, personId)))
    .orderBy(desc(s.personNotes.createdAt), desc(s.personNotes.id));
}

/** The author may remove their own note, and a program manager may remove any. */
export async function deleteNote(ctx: Ctx, staff: Staff, noteId: number) {
  const [row] = await ctx.db.select().from(s.personNotes).where(and(eq(s.personNotes.id, noteId), eq(s.personNotes.orgId, staff.orgId)));
  if (!row) throw new UserError('Note not found.');
  if (row.authorId !== staff.id && !canManage(staff)) throw new UserError('Only the person who wrote a note, or a program manager, can remove it.');
  await ctx.db.delete(s.personNotes).where(eq(s.personNotes.id, noteId));
  await audit(ctx, staff, 'note.delete', row.personId, `note ${noteId}`);
}
