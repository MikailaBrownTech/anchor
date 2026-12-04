// People who may be slipping away before anyone has raised an alert: a missed visit with nothing booked,
// someone who joined and never got a visit, someone who stopped answering. Worked out from the records. It
// says nothing about health: it is only about whether a next step is in place.
import { and, desc, eq, gt, inArray, ne, isNull } from 'drizzle-orm';
import * as s from '@/db/schema';
import { fmtDate } from '@/lib/time';
import type { Ctx } from './ctx';
import { sendText, startBooking, T } from './messaging';
import { audit, getPerson, UserError, type Staff } from './staff';

const DAY = 86_400_000;
export const NEEDS = { missedWithinDays: 30, noVisitAfterDays: 2, repeatGapMs: 4 * 3_600_000 };

type Person = typeof s.people.$inferSelect;
export type RiskKind = 'not_answering' | 'missed' | 'no_visit';
export type AtRisk = { person: Person; reasons: string[]; kinds: RiskKind[]; score: number; canReach: boolean };

const canMessage = (p: Person) => p.status === 'active' && !p.callsOnly && !!(p.phone || p.email);

/** People with no open alert, most worrying first. */
export async function needsAttention(ctx: Ctx, staff: Staff): Promise<AtRisk[]> {
  const now = ctx.now().getTime();
  const people = await ctx.db.select().from(s.people).where(and(
    eq(s.people.orgId, staff.orgId), inArray(s.people.status, ['active', 'paused', 'unreachable']), isNull(s.people.anonymizedAt), eq(s.people.releaseHold, false),
    isNull(s.people.deletionRequestedAt)));
  if (!people.length) return [];
  // Joined on the organization rather than listing every person's id, so the query stays small however many people there are.
  const visits = await ctx.db.select({ personId: s.appointments.personId, status: s.appointments.status, startsAt: s.appointments.startsAt })
    .from(s.appointments).innerJoin(s.people, eq(s.people.id, s.appointments.personId))
    .where(and(eq(s.people.orgId, staff.orgId), ne(s.appointments.status, 'cancelled')));
  const open = new Set((await ctx.db.select({ personId: s.alerts.personId }).from(s.alerts)
    .where(and(eq(s.alerts.orgId, staff.orgId), ne(s.alerts.status, 'closed')))).map((a) => a.personId));

  const out: AtRisk[] = [];
  for (const person of people) {
    if (open.has(person.id)) continue; // someone is already on it
    const mine = visits.filter((v) => v.personId === person.id);
    const upcoming = mine.some((v) => v.status === 'scheduled' && v.startsAt.getTime() > now - 3 * 3_600_000);
    const reasons: string[] = [];
    const kinds: RiskKind[] = [];
    let score = 0;

    if (person.status === 'unreachable') { reasons.push('Has not answered several messages'); score += 3; kinds.push('not_answering'); }
    const lastMiss = mine.filter((v) => v.status === 'missed').map((v) => v.startsAt.getTime()).sort((a, b) => b - a)[0];
    if (lastMiss && now - lastMiss <= NEEDS.missedWithinDays * DAY && !upcoming) {
      reasons.push(`Missed a visit on ${fmtDate(new Date(lastMiss))} and nothing is booked`); score += 3; kinds.push('missed');
    }
    if (!mine.length && person.activatedAt && now - person.activatedAt.getTime() >= NEEDS.noVisitAfterDays * DAY) {
      reasons.push('Joined, and no visit has been booked'); score += 2; kinds.push('no_visit');
    }
    if (reasons.length) out.push({ person, reasons, kinds, score, canReach: canMessage(person) });
  }
  return out.sort((a, b) => b.score - a.score || a.person.name.localeCompare(b.person.name));
}

/**
 * One tap from the list: offer a time by text, or send "we tried to reach you" by email. Never twice in a few
 * hours, never in the middle of another question, and never to anyone who cannot be messaged.
 */
export async function reachOut(ctx: Ctx, staff: Staff, personId: number): Promise<string> {
  const person = await getPerson(ctx, staff, personId);
  if (!person) throw new UserError('Person not found.');
  if (!canMessage(person)) throw new UserError('They cannot be messaged. Call them instead.');
  if (person.chatState) throw new UserError('They are in the middle of a conversation. Wait for their reply.');
  const [recent] = await ctx.db.select({ id: s.messages.id }).from(s.messages).where(and(
    eq(s.messages.personId, person.id), eq(s.messages.direction, 'out'), gt(s.messages.at, new Date(ctx.now().getTime() - NEEDS.repeatGapMs))))
    .orderBy(desc(s.messages.id)).limit(1);
  if (recent) return 'They were messaged a few hours ago, so nothing new was sent.';

  const sent = person.phone ? await startBooking(ctx, person) : await sendText(ctx, person, 'follow_up', T.triedReaching());
  await audit(ctx, staff, 'person.reach_out', person.id);
  return sent && sent.status !== 'failed'
    ? (person.phone ? 'Texted them to choose a phone call or a visit.' : 'Emailed them. They can ask for help from the link.')
    : 'No message was sent, so contact them another way.';
}
