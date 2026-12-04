// Timed alerts (FR-8, FR-9): no reply, visit time passed, and escalation of unclaimed alerts.
// The sweep only raises alerts. It never sends a text, so nothing goes out at night.
import { and, eq, inArray, isNull, lte, gt } from 'drizzle-orm';
import * as s from '@/db/schema';
import { staffedMsBetween } from '@/lib/hours';
import { withTimeout } from '@/lib/timeout';
import { PHONE_PLACE } from './booking';
import type { Ctx } from './ctx';
import { createAlert, isSetup } from './messaging';

export const SWEEP = {
  noReplyMs: 24 * 3_600_000, // starting values; agree the real ones with the pilot partner
  missedGraceMs: 2 * 3_600_000,
  answerMs: 24 * 3_600_000, // time to answer "did you make it?" before staff are asked
  escalateStaffedMs: 60 * 60_000, // counted only while staff are open
  maxMissedReplies: 3,
};

export async function sweep(ctx: Ctx, orgId?: number) {
  // Each check has a name and a limit, so a stuck one is reported by name instead of holding everything up.
  await withTimeout('sweep: no reply', sweepNoReply(ctx, orgId), 6000);
  await withTimeout('sweep: missed visits', sweepMissed(ctx, orgId), 6000);
  await withTimeout('sweep: escalations', sweepEscalations(ctx, orgId), 6000);
}

async function sweepNoReply(ctx: Ctx, orgId?: number) {
  const cutoff = new Date(ctx.now().getTime() - SWEEP.noReplyMs);
  // Claim the stale texts in one update, so two sweeps running together cannot count them twice.
  const due = await ctx.db.select({ id: s.messages.id }).from(s.messages)
    .innerJoin(s.people, eq(s.people.id, s.messages.personId))
    .where(and(
      eq(s.messages.direction, 'out'), eq(s.messages.status, 'delivered'), // a text that never arrived cannot be answered
      // 'reminder' repeats an unanswered question, so it counts too.
      inArray(s.messages.kind, ['appointment', 'booking', 'setup', 'reminder']),
      isNull(s.messages.sweptAt), lte(s.messages.at, cutoff), eq(s.people.status, 'active'),
      orgId ? eq(s.people.orgId, orgId) : undefined,
    ));
  if (!due.length) return;
  const claimed = await ctx.db.update(s.messages).set({ sweptAt: ctx.now() })
    .where(and(inArray(s.messages.id, due.map((d) => d.id)), isNull(s.messages.sweptAt))).returning();

  // One missed reply per person per sweep, judged against their latest stale text.
  const latest = new Map<number, (typeof claimed)[number]>();
  for (const m of claimed) {
    const seen = latest.get(m.personId!);
    if (!seen || m.id > seen.id) latest.set(m.personId!, m);
  }
  for (const [personId, message] of latest) {
    const [person] = await ctx.db.select().from(s.people).where(eq(s.people.id, personId));
    if (message.kind !== 'appointment' && !person.chatState) continue; // the question has since been answered
    const [reply] = await ctx.db.select({ id: s.messages.id }).from(s.messages)
      .where(and(eq(s.messages.personId, personId), eq(s.messages.direction, 'in'), gt(s.messages.id, message.id))).limit(1);
    if (reply) continue;
    const n = person.missedReplies + 1;
    const why = isSetup(person.chatState) ? 'Started signing up but did not finish'
      : person.chatState ? 'Started choosing a time but did not finish' : 'No reply to our text';
    await createAlert(ctx, person, 'no_reply', `${why} (${n} in a row). Try one call.`);
    await ctx.db.update(s.people)
      .set({ missedReplies: n, status: n >= SWEEP.maxMissedReplies ? 'unreachable' : person.status })
      .where(eq(s.people.id, personId));
  }
}

async function sweepMissed(ctx: Ctx, orgId?: number) {
  const now = ctx.now().getTime();
  const rows = await ctx.db.select({ visit: s.appointments, person: s.people }).from(s.appointments)
    .innerJoin(s.people, eq(s.people.id, s.appointments.personId))
    .where(and(
      eq(s.appointments.status, 'scheduled'), isNull(s.appointments.sweptAt),
      lte(s.appointments.startsAt, new Date(now - SWEEP.missedGraceMs)),
      inArray(s.people.status, ['active', 'paused', 'unreachable']),
      orgId ? eq(s.people.orgId, orgId) : undefined,
    ));
  const due = rows.filter(({ visit, person }) => {
    // Someone who can be texted about the visit gets a day to answer. Anyone else goes to staff at once.
    const askable = person.status === 'active' && (person.phone || person.email) && !person.callsOnly && visit.place !== PHONE_PLACE;
    if (!askable) return true;
    return now - Math.max(visit.startsAt.getTime(), visit.askedAttendanceAt?.getTime() ?? 0) >= SWEEP.answerMs;
  });
  if (!due.length) return;
  const claimed = await ctx.db.update(s.appointments).set({ sweptAt: ctx.now() })
    .where(and(inArray(s.appointments.id, due.map((d) => d.visit.id)), isNull(s.appointments.sweptAt))).returning();
  for (const a of claimed) {
    const [person] = await ctx.db.select().from(s.people).where(eq(s.people.id, a.personId));
    await createAlert(ctx, person, 'missed', 'Visit time passed. Record whether it was kept or missed.');
  }
}

async function sweepEscalations(ctx: Ctx, orgId?: number) {
  const rows = await ctx.db.select({ alert: s.alerts, hours: s.orgs.hours }).from(s.alerts)
    .innerJoin(s.orgs, eq(s.orgs.id, s.alerts.orgId))
    .where(and(eq(s.alerts.status, 'open'), eq(s.alerts.escalated, false), orgId ? eq(s.alerts.orgId, orgId) : undefined));
  const now = ctx.now();
  const ids = rows
    .filter(({ alert, hours }) => {
      const waited = hours ? staffedMsBetween(hours, alert.createdAt, now) : now.getTime() - alert.createdAt.getTime();
      return waited >= SWEEP.escalateStaffedMs;
    })
    .map((r) => r.alert.id);
  if (ids.length) await ctx.db.update(s.alerts).set({ escalated: true }).where(inArray(s.alerts.id, ids));
}
