// Texts (or emails) the app sends on its own: visit reminders, and "did you make it?" afterward. Only the background
// scheduler calls this. Daytime only, and sendText still refuses anyone stopped, paused or calls only.
import { and, desc, eq, gt, inArray, isNotNull, isNull, lte, or } from 'drizzle-orm';
import * as s from '@/db/schema';
import { fmtWhen, localDateKey, localHour } from '@/lib/time';
import { PHONE_PLACE } from './booking';
import type { Ctx } from './ctx';
import { sendText, T } from './messaging';
import { planUrl } from './plan-token';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

export const AUTO = {
  fromHour: 8, // Cleveland time: nothing is sent before 8 AM
  toHour: 19, // or from 7 PM
  quietGapMs: 12 * HOUR, // no reminder soon after another text about a visit
  minNoticeMs: HOUR, // too late to remind about a visit this close
  askAfterMs: 2 * HOUR, // how long after a visit starts to ask about it
  askWithinMs: DAY, // never ask about an older visit
  answerFirstMs: 2 * HOUR, // hold a reminder this long after asking
};

export const inTextingHours = (now: Date) => localHour(now) >= AUTO.fromHour && localHour(now) < AUTO.toHour;

/** Visits belonging to people who can be texted a question right now. */
function visits(ctx: Ctx, ...where: Parameters<typeof and>) {
  return ctx.db.select({ visit: s.appointments, person: s.people }).from(s.appointments)
    .innerJoin(s.people, eq(s.people.id, s.appointments.personId))
    .where(and(eq(s.appointments.status, 'scheduled'), eq(s.people.status, 'active'), or(isNotNull(s.people.phone), isNotNull(s.people.email)),
      eq(s.people.callsOnly, false), ...where));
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
    const when = fmtWhen(visit.startsAt);
    const message = visit.place === PHONE_PLACE ? T.remindCall(when)
      : day === today ? T.remindToday(when, planUrl(ctx, person.id)) : T.remindTomorrow(when, planUrl(ctx, person.id));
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

export async function sendAutoTexts(ctx: Ctx) {
  if (!inTextingHours(ctx.now())) return;
  await askAboutVisits(ctx);
  await sendReminders(ctx);
}
