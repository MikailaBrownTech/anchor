// Texts (or emails) the app sends on its own: visit reminders, "did you make it?" and weekly check-ins. Only the background
// scheduler calls this. Daytime only, and sendText still refuses anyone stopped, paused or calls only.
import { and, desc, eq, gt, inArray, isNotNull, isNull, lt, lte, or } from 'drizzle-orm';
import * as s from '@/db/schema';
import { isOpen } from '@/lib/hours';
import { fmtWhen, localDateKey, localHour, whenWithin } from '@/lib/time';
import { PHONE_PLACE } from './booking';
import type { Ctx } from './ctx';
import { sendText, T } from './messaging';
import { planUrl } from './plan-token';
import { releaseDue } from './release';
import { likelyNeedsRide } from './rides';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

export const AUTO = {
  fromHour: 8, // with QUIET_HOURS=on, Cleveland time: nothing is sent before 8 AM
  toHour: 19, // or from 7 PM
  quietGapMs: 12 * HOUR, // no reminder soon after another text about a visit
  minNoticeMs: HOUR, // too late to remind about a visit this close
  askAfterMs: 2 * HOUR, // how long after a visit starts to ask about it
  askWithinMs: DAY, // never ask about an older visit
  answerFirstMs: 2 * HOUR, // hold a reminder this long after asking
  dayAfterDays: 1, // the day after joining: where to sleep and eat, with no question to answer
  earlyCheckInDays: 2, // the first check-in comes two days after joining, when the first days are the hardest
  earlyCheckInWithinDays: 5, // and is skipped for anyone who joined longer ago than this
  checkInWeeks: 4, // then one a week for the first four weeks after joining
  followUpAfterMs: 18 * HOUR, // "we missed you" goes out the morning after a recorded missed visit
  followUpWithinMs: 3 * DAY, // and never for an older one
};

/**
 * Automatic texts go out at any hour unless QUIET_HOURS=on is set, which keeps them to 8 AM to 7 PM Cleveland time.
 * Turn it on before any real use: a text at 3 AM is not a kindness.
 */
export const inTextingHours = (now: Date) =>
  process.env.QUIET_HOURS !== 'on' || (localHour(now) >= AUTO.fromHour && localHour(now) < AUTO.toHour);

/** Visits belonging to people who can be texted a question right now. */
function visits(ctx: Ctx, ...args: [...where: Parameters<typeof and>] | [status: 'missed', ...where: Parameters<typeof and>]) {
  const status = args[0] === 'missed' ? 'missed' : 'scheduled';
  const where = (args[0] === 'missed' ? args.slice(1) : args) as Parameters<typeof and>;
  return ctx.db.select({ visit: s.appointments, person: s.people }).from(s.appointments)
    .innerJoin(s.people, eq(s.people.id, s.appointments.personId))
    .where(and(eq(s.appointments.status, status), eq(s.people.status, 'active'), or(isNotNull(s.people.phone), isNotNull(s.people.email)),
      eq(s.people.callsOnly, false), eq(s.people.releaseHold, false), ...where));
}

// A person midway through signing up or booking a time is left alone until they finish.
const busy = (chatState: string | null) => chatState !== null && chatState !== 'awaiting_attendance';

async function justAsked(ctx: Ctx, personId: number) {
  const [row] = await ctx.db.select({ id: s.messages.id }).from(s.messages).where(and(
    eq(s.messages.personId, personId), eq(s.messages.kind, 'attendance'),
    gt(s.messages.at, new Date(ctx.now().getTime() - AUTO.answerFirstMs)))).limit(1);
  return !!row;
}

async function sendReminders(ctx: Ctx) {
  const now = ctx.now();
  const today = localDateKey(now);
  const tomorrow = new Date(Date.parse(`${today}T12:00:00Z`) + DAY).toISOString().slice(0, 10);
  const ahead = await visits(ctx,
    gt(s.appointments.startsAt, new Date(now.getTime() + AUTO.minNoticeMs)),
    lte(s.appointments.startsAt, new Date(now.getTime() + 2 * DAY)));

  for (const { visit, person } of ahead) {
    const day = localDateKey(visit.startsAt);
    const column = day === today ? 'remindedTodayAt' : day === tomorrow ? 'remindedDayBeforeAt' : null;
    if (!column || visit[column] || busy(person.chatState)) continue;
    // Give the person time to answer "did you make it?" before moving on. Left unclaimed, so it is tried again.
    if (person.chatState === 'awaiting_attendance' && (await justAsked(ctx, person.id))) continue;
    // Claim it first, so two schedulers running together cannot send it twice.
    const claimed = await ctx.db.update(s.appointments).set({ [column]: now })
      .where(and(eq(s.appointments.id, visit.id), isNull(s.appointments[column]))).returning({ id: s.appointments.id });
    if (!claimed.length) continue;
    const [recent] = await ctx.db.select({ id: s.messages.id }).from(s.messages).where(and(
      eq(s.messages.personId, person.id), eq(s.messages.direction, 'out'),
      inArray(s.messages.kind, ['welcome', 'appointment', 'booked', 'visit_reminder']),
      gt(s.messages.at, new Date(now.getTime() - AUTO.quietGapMs)))).orderBy(desc(s.messages.id)).limit(1);
    if (recent) continue;
    // A reminder moves the conversation on, so a later YES is not read as an answer about an old visit.
    if (person.chatState === 'awaiting_attendance') {
      await ctx.db.update(s.people).set({ chatState: null, chatData: null }).where(eq(s.people.id, person.id));
    }
    const when = whenWithin(visit.startsAt, now);
    // Someone who has missed for lack of a ride, or whose visit is flagged, is offered one up front.
    const ride = visit.place !== PHONE_PLACE && day !== today && (await likelyNeedsRide(ctx, person.id, visit));
    const message = visit.place === PHONE_PLACE ? T.remindCall(when)
      : day === today ? T.remindToday(when, planUrl(ctx, person.id))
        : ride ? T.remindTomorrowRide(when, planUrl(ctx, person.id)) : T.remindTomorrow(when, planUrl(ctx, person.id));
    await sendText(ctx, person, 'visit_reminder', message);
  }
}

async function askAboutVisits(ctx: Ctx) {
  const now = ctx.now();
  const past = await visits(ctx,
    isNull(s.appointments.askedAttendanceAt),
    lte(s.appointments.startsAt, new Date(now.getTime() - AUTO.askAfterMs)),
    gt(s.appointments.startsAt, new Date(now.getTime() - AUTO.askWithinMs)));

  const asked = new Set<number>(); // one question at a time for each person
  for (const { visit, person } of past) {
    if (visit.place === PHONE_PLACE || person.chatState !== null || asked.has(person.id)) continue;
    const claimed = await ctx.db.update(s.appointments).set({ askedAttendanceAt: now })
      .where(and(eq(s.appointments.id, visit.id), isNull(s.appointments.askedAttendanceAt))).returning({ id: s.appointments.id });
    if (!claimed.length) continue;
    asked.add(person.id);
    const res = await sendText(ctx, person, 'attendance', T.askAttendance(fmtWhen(visit.startsAt)));
    if (res && res.status !== 'failed') {
      await ctx.db.update(s.people).set({ chatState: 'awaiting_attendance', chatData: { visitId: visit.id } }).where(eq(s.people.id, person.id));
    }
  }
}

/**
 * The day after staff record a missed visit, offer a new time. Nothing is sent when the person already said
 * they missed it (they were offered one then), has another visit booked, is mid-conversation, or when staff
 * are already working with them.
 */
async function followUpMissed(ctx: Ctx) {
  const now = ctx.now();
  const missed = await visits(ctx, 'missed',
    eq(s.appointments.selfReported, false),
    isNull(s.appointments.followedUpAt),
    lte(s.appointments.startsAt, new Date(now.getTime() - AUTO.followUpAfterMs)),
    gt(s.appointments.startsAt, new Date(now.getTime() - AUTO.followUpWithinMs)));

  const done = new Set<number>(); // one message at a time for each person
  for (const { visit, person } of missed) {
    if (visit.place === PHONE_PLACE || person.chatState !== null || done.has(person.id)) continue;

    // Another visit is booked: nothing to rebook, so this one is settled.
    const [booked] = await ctx.db.select({ id: s.appointments.id }).from(s.appointments).where(and(
      eq(s.appointments.personId, person.id), eq(s.appointments.status, 'scheduled'), gt(s.appointments.startsAt, now))).limit(1);
    if (booked) {
      await ctx.db.update(s.appointments).set({ followedUpAt: now }).where(eq(s.appointments.id, visit.id));
      continue;
    }
    // Staff are already on it (or finished with them since): leave it to them. Settled for good.
    // The "record the outcome" alert does not count: closing it is how a missed visit gets recorded.
    const handled = (await ctx.db.select({ kind: s.alerts.kind, status: s.alerts.status, closedAt: s.alerts.closedAt, auto: s.alerts.autoClosed }).from(s.alerts)
      .where(eq(s.alerts.personId, person.id)))
      .some((a) => a.kind !== 'missed' && (a.status === 'claimed' || (a.status === 'closed' && !a.auto && !!a.closedAt && a.closedAt > visit.startsAt)));
    if (handled) {
      await ctx.db.update(s.appointments).set({ followedUpAt: now }).where(eq(s.appointments.id, visit.id));
      continue;
    }
    // Not on top of another message: tried again on a later run.
    const [recent] = await ctx.db.select({ id: s.messages.id }).from(s.messages).where(and(
      eq(s.messages.personId, person.id), eq(s.messages.direction, 'out'),
      gt(s.messages.at, new Date(now.getTime() - AUTO.quietGapMs)))).limit(1);
    if (recent) continue;

    const claimed = await ctx.db.update(s.appointments).set({ followedUpAt: now })
      .where(and(eq(s.appointments.id, visit.id), isNull(s.appointments.followedUpAt))).returning({ id: s.appointments.id });
    if (!claimed.length) continue;
    done.add(person.id);
    // Texts ask a question they can answer; email points to the page with the help button.
    const res = await sendText(ctx, person, person.phone ? 'booking' : 'followup', T.missedFollowUp(fmtWhen(visit.startsAt)));
    if (person.phone && res && res.status !== 'failed') {
      await ctx.db.update(s.people).set({ chatState: 'awaiting_mode', chatData: null }).where(eq(s.people.id, person.id));
    }
  }
}

/** The morning after joining: a plain text about a bed, food and a ride. Once per person (the sent text is the marker). */
async function sendDayAfter(ctx: Ctx, anyHour: boolean) {
  const now = ctx.now();
  const due = await ctx.db.select({ person: s.people, hours: s.orgs.hours }).from(s.people)
    .innerJoin(s.orgs, eq(s.orgs.id, s.people.orgId))
    .where(and(eq(s.people.status, 'active'), eq(s.people.callsOnly, false), eq(s.people.releaseHold, false),
      or(isNotNull(s.people.phone), isNotNull(s.people.email)),
      lte(s.people.activatedAt, new Date(now.getTime() - AUTO.dayAfterDays * DAY)),
      gt(s.people.activatedAt, new Date(now.getTime() - AUTO.earlyCheckInWithinDays * DAY))));
  for (const { person, hours } of due) {
    if (!anyHour && hours && !isOpen(hours, now)) continue;
    const [already] = await ctx.db.select({ id: s.messages.id }).from(s.messages)
      .where(and(eq(s.messages.personId, person.id), eq(s.messages.kind, 'dayafter'))).limit(1);
    if (already) continue;
    const [recent] = await ctx.db.select({ id: s.messages.id }).from(s.messages).where(and(
      eq(s.messages.personId, person.id), eq(s.messages.direction, 'out'),
      gt(s.messages.at, new Date(now.getTime() - AUTO.quietGapMs)))).limit(1);
    if (recent) continue;
    await sendText(ctx, person, 'dayafter', T.dayAfter());
  }
}

/**
 * The first check-in goes out two days after someone joins, then one a week. Sent only while staff are open, so someone
 * who answers that they need help can be reached.
 */
async function sendCheckIns(ctx: Ctx, anyHour: boolean, early = false) {
  const now = ctx.now();
  const window = early
    ? and(lte(s.people.activatedAt, new Date(now.getTime() - AUTO.earlyCheckInDays * DAY)),
      gt(s.people.activatedAt, new Date(now.getTime() - AUTO.earlyCheckInWithinDays * DAY)), isNull(s.people.lastCheckInAt))
    : and(lte(s.people.activatedAt, new Date(now.getTime() - 7 * DAY)),
      gt(s.people.activatedAt, new Date(now.getTime() - (AUTO.checkInWeeks + 1) * 7 * DAY)));
  const due = await ctx.db.select({ person: s.people, hours: s.orgs.hours }).from(s.people)
    .innerJoin(s.orgs, eq(s.orgs.id, s.people.orgId))
    .where(and(eq(s.people.status, 'active'), eq(s.people.callsOnly, false), eq(s.people.releaseHold, false), isNull(s.people.chatState),
      or(isNotNull(s.people.phone), isNotNull(s.people.email)), window));

  for (const { person, hours } of due) {
    if (!anyHour && hours && !isOpen(hours, now)) continue;
    // A week that was missed is not made up later: one check-in covers it.
    const week = early ? 0 : Math.min(AUTO.checkInWeeks, Math.floor((now.getTime() - person.activatedAt!.getTime()) / (7 * DAY)));
    if (!early && person.checkInsSent >= week) continue;
    const [recent] = await ctx.db.select({ id: s.messages.id }).from(s.messages).where(and(
      eq(s.messages.personId, person.id), eq(s.messages.direction, 'out'),
      gt(s.messages.at, new Date(now.getTime() - AUTO.quietGapMs)))).limit(1);
    if (recent) continue; // not on top of another message; tried again later
    // The early one leaves the weekly count alone, so week one's check-in still goes out as before.
    const claimed = early
      ? await ctx.db.update(s.people).set({ lastCheckInAt: now })
        .where(and(eq(s.people.id, person.id), isNull(s.people.lastCheckInAt))).returning({ id: s.people.id })
      : await ctx.db.update(s.people).set({ checkInsSent: week, lastCheckInAt: now })
        .where(and(eq(s.people.id, person.id), lt(s.people.checkInsSent, week))).returning({ id: s.people.id });
    if (claimed.length) await sendText(ctx, person, 'checkin', early ? T.checkInFirst() : T.checkIn());
  }
}

/** `anyHour` skips the wait for staff to be open. Only the demo simulator sets it. */
export async function sendAutoTexts(ctx: Ctx, opts: { anyHour?: boolean } = {}) {
  const anyHour = !!opts.anyHour;
  if (!inTextingHours(ctx.now())) return;
  await releaseDue(ctx); // first, so the first messages go before any reminder
  await askAboutVisits(ctx);
  await sendReminders(ctx);
  await followUpMissed(ctx);
  await sendDayAfter(ctx, anyHour);
  await sendCheckIns(ctx, anyHour, true);
  await sendCheckIns(ctx, anyHour);
}
