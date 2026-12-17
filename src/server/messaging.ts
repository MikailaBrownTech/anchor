// Sprint 1: two-way text flow (US-1..4, FR-1, 3, 4, 5, 8, 12, 34, 35, 37, 38, 39).
import { and, asc, desc, eq, gt, inArray, ne, sql } from 'drizzle-orm';
import * as s from '@/db/schema';
import { normPhone } from '@/lib/phone';
import { fmtTime, fmtWhen, whenWithin } from '@/lib/time';
import { nextWindow } from '@/lib/hours';
import { ensureCaseManager, pickAssignee } from './assign';
import { bookSlot, openSlots, type Mode } from './booking';
import { sendEmail } from './email';
import { isSuppressed, suppress, unsuppress } from './suppression';
import { consentVersion, renderFor, type Message, type TemplateKey } from './templates';
import type { Ctx } from './ctx';
import { planUrl } from './plan-token';
import { bulletinUrl, isResourcesWord } from './bulletin';

type Person = typeof s.people.$inferSelect;

const replyNumbers = (n: number) => (n <= 1 ? 'Reply 1' : n === 2 ? 'Reply 1 or 2' : `Reply ${Array.from({ length: n - 1 }, (_, i) => i + 1).join(', ')} or ${n}`);
const msg = (key: TemplateKey, vars: Record<string, string> = {}): Message => ({ key, vars });

// Which message to send, with the values to fill in. The wording lives in templates.ts, where each
// organization can change it with approval (FR-36).
export const T = {
  consent: (staff: string) => msg('consent', { staff_status: staff }),
  welcome: (staff: string, link: string, hasVisit: boolean) => msg(hasVisit ? 'welcome_visit' : 'welcome_new', { staff_status: staff, link }),
  // Privacy questions asked when someone signs up by text (FR-38).
  askName: () => msg('ask_name'),
  askNameAgain: () => msg('ask_name_again'),
  askNeed: () => msg('ask_need'),
  askNeedAgain: () => msg('ask_need_again'),
  askShared: () => msg('ask_shared'),
  askSharedAgain: () => msg('ask_shared_again'),
  askContact: () => msg('ask_contact'),
  askContactAgain: () => msg('ask_contact_again'),
  callsOnly: (contact: string) => msg('calls_only', { contact_line: contact }),
  pendingHelp: () => msg('pending_help'),
  // Booking a time with a case manager.
  askMode: () => msg('ask_mode'),
  askModeAgain: () => msg('ask_mode_again'),
  pickTime: (mode: string, times: string[], retry: boolean) => msg('pick_time', {
    retry_note: retry ? 'That time was just taken. ' : '',
    what: mode === 'phone' ? 'a phone call' : 'a visit',
    times: times.map((t, i) => `${i + 1}) ${t}`).join('  '),
    reply_instruction: replyNumbers(times.length),
  }),
  pickAgain: (n: number) => msg('pick_again', { reply_instruction: replyNumbers(n) }),
  booked: (mode: string, when: string, link: string) => msg(mode === 'phone' ? 'booked_phone' : 'booked_visit', { when, link }),
  noSlots: (contact: string) => msg('no_slots', { contact_line: contact }),
  appointment: (when: string, link: string) => msg('appointment', { when, link }),
  confirmed: () => msg('confirmed'),
  // Sent by the app on its own (see auto-texts.ts), and the answers to them.
  remindTomorrow: (when: string, link: string) => msg('remind_tomorrow', { when, link }),
  remindTomorrowRide: (when: string, link: string) => msg('remind_tomorrow_ride', { when, link }),
  remindToday: (when: string, link: string) => msg('remind_today', { when, link }),
  remindCall: (when: string) => msg('remind_call', { when }),
  askAttendance: (when: string) => msg('ask_attendance', { when }),
  attended: () => msg('attended'),
  checkIn: () => msg('check_in'),
  checkInFirst: () => msg('check_in_first'),
  checkInHelp: (contact: string, link: string) => msg('check_in_help', { contact_line: contact, link }),
  // Sent by a staff member's one-tap action (see quick-actions.ts).
  ridePass: () => msg('ride_pass'),
  rideArranged: () => msg('ride_arranged'),
  triedReaching: () => msg('tried_reaching'),
  missedFollowUp: (when: string) => msg('missed_follow_up', { when }),
  notAttended: (contact: string) => msg('not_attended', { contact_line: contact }),
  no: (contact: string, phone: string | null) => msg('no', { contact_line: contact, call_phone: phone ? `Or call ${phone}. ` : '' }),
  help: (contact: string, phone: string | null, link = '') => msg('help', { contact_line: contact, call_phone: phone ? `Call ${phone}. ` : '', resources_line: link ? `Local resources: ${link} ` : '' }),
  ride: (contact: string) => msg('ride', { contact_line: contact }),
  good: () => msg('good'),
  // Words outside the approved list. Never echo what the person typed back to them.
  unrecognized: () => msg('unrecognized'),
  unclearAgain: (contact: string) => msg('unclear_again', { contact_line: contact }),
  // Sent when staff change things (FR-32).
  changed: (when: string, link: string) => msg('changed', { when, link }),
  cancelled: (contact: string, link: string) => msg('cancelled', { contact_line: contact, link }),
  numberCheck: (staff: string) => msg('number_check', { staff_status: staff }),
  alreadyAsked: () => msg('already_asked'),
  pendingUnclear: () => msg('pending_unclear'),
  unenrolled: () => msg('unenrolled'),
  thanks: () => msg('thanks'),
  resources: (link: string) => msg('resources', { link }),
};

// ---- Data helpers -------------------------------------------------------------------------------

async function logMessage(ctx: Ctx, personId: number | null, phone: string, direction: 'in' | 'out', kind: string, body: string, status = 'sent') {
  await ctx.db.insert(s.messages).values({ personId, phone, direction, kind, body, status, at: ctx.now() });
}

type Org = typeof s.orgs.$inferSelect;

/** What the person is told about staff right now. Honest about nights, weekends and short days. */
export function staffLine(org: Org | undefined, now: Date): string {
  if (!org?.hours) return `Staff reply ${org?.staffHours ?? 'on weekdays'}.`;
  const w = nextWindow(org.hours, now);
  if (!w) return 'Staff are closed now.';
  return w.openNow ? `Staff are open until ${fmtTime(w.end)} today.` : `Staff are closed now. Next open: ${fmtWhen(w.start)}.`;
}

/** The promise made when someone asks for help. Never says a person will call when nobody is in. */
export function contactLine(org: Org | undefined, now: Date): string {
  if (!org?.hours) return 'A person will contact you.';
  const w = nextWindow(org.hours, now);
  if (!w) return 'A person will contact you when we can.';
  return w.openNow
    ? `A person will contact you soon. Staff are open until ${fmtTime(w.end)} today.`
    : `Staff are closed now. A person will contact you when we open: ${fmtWhen(w.start)}.`;
}

/**
 * One open alert per person per kind, so repeated HELP texts do not flood staff.
 * Each alert records whether it arrived after hours and when it is due: the end of the staffed window
 * that is open now, or of the next one (the same-day goal means same staffed day), unless the work has
 * its own deadline. A case manager is made responsible straight away (see assign.ts).
 */
export async function createAlert(ctx: Ctx, person: Person, kind: string, reason: string, dueAt?: Date) {
  const [existing] = await ctx.db.select().from(s.alerts)
    .where(and(eq(s.alerts.personId, person.id), eq(s.alerts.kind, kind), ne(s.alerts.status, 'closed'))).limit(1);
  if (existing) return existing;
  const org = await orgFor(ctx, person.orgId);
  const w = org?.hours ? nextWindow(org.hours, ctx.now()) : null;
  const [row] = await ctx.db.insert(s.alerts).values({
    orgId: person.orgId, personId: person.id, kind, reason, createdAt: ctx.now(),
    afterHours: w ? !w.openNow : false, dueAt: dueAt ?? w?.end ?? null,
    ownerId: await pickAssignee(ctx, person.orgId, person.id, kind),
  }).returning();
  return row;
}

export async function nextAppointment(ctx: Ctx, personId: number) {
  const cutoff = new Date(ctx.now().getTime() - 3 * 3_600_000); // still "next" for 3 hours after it starts
  const [appt] = await ctx.db.select().from(s.appointments)
    .where(and(eq(s.appointments.personId, personId), eq(s.appointments.status, 'scheduled'), gt(s.appointments.startsAt, cutoff)))
    .orderBy(asc(s.appointments.startsAt)).limit(1);
  return appt ?? null;
}

async function orgFor(ctx: Ctx, orgId: number) {
  const [org] = await ctx.db.select().from(s.orgs).where(eq(s.orgs.id, orgId));
  return org;
}

// ---- Sending ------------------------------------------------------------------------------------

/**
 * The only way Anchor sends a person anything: by text, or by email if they have no phone. It re-reads the person's current status, so no code path can message
 * someone who has stopped (FR-5), paused, or chosen calls only (FR-38). `force` is for the consent request.
 */
export async function sendText(ctx: Ctx, person: Person, kind: string, message: string | Message, opts: { force?: boolean } = {}) {
  const [fresh] = await ctx.db.select().from(s.people).where(eq(s.people.id, person.id));
  if (!fresh || fresh.status === 'stopped' || fresh.status === 'closed') return null;
  if (fresh.releaseHold) return null; // added before release: nothing is sent, not even by force, until the release date
  if (!opts.force && (fresh.status !== 'active' || fresh.callsOnly)) return null;
  if (!fresh.phone) {
    if (!fresh.email || typeof message === 'string') return null; // no way to reach them: staff use the printed plan
    const sent = await sendEmail(ctx, { ...fresh, email: fresh.email }, kind, message);
    if (sent?.status === 'failed') await createAlert(ctx, fresh, 'undelivered', 'Email was not sent. Check the address, or use the printed plan.');
    return sent;
  }
  // Until the shared-phone question is answered, hold anything that links to the plan.
  if (isSetup(fresh.chatState) && (kind === 'appointment' || kind === 'notice')) return null;
  // Daily cap per number, so a loop or a pumped number cannot run up carrier charges. Staff "force" sends skip it.
  if (!opts.force && (await countSince(ctx, fresh.phone, 'out', 86_400_000)) >= OUTBOUND_PER_DAY) {
    await createAlert(ctx, fresh, 'undelivered', 'Texts to this number are paused for today (daily limit). Call or use the printed plan.');
    return null;
  }
  const body = typeof message === 'string' ? message : await renderFor(ctx, fresh.orgId, message);
  const res = await ctx.sms.send(fresh.phone, body);
  await logMessage(ctx, fresh.id, fresh.phone, 'out', kind, body, res.status);
  if (res.status !== 'delivered') {
    await createAlert(ctx, fresh, 'undelivered', 'Text was not delivered. Call or use the printed plan.');
  }
  return res;
}

export async function sendAppointmentText(ctx: Ctx, person: Person) {
  const appt = await nextAppointment(ctx, person.id);
  if (!appt) return startBooking(ctx, person); // nothing booked yet: offer a time with a case manager
  return sendText(ctx, person, 'appointment', T.appointment(whenWithin(appt.startsAt, ctx.now()), planUrl(ctx, person.id)));
}

// ---- Sign-up privacy questions (FR-38, US-26) --------------------------------------------------

export const isSetup = (state: string | null) => state === 'awaiting_name' || state === 'awaiting_need' || state === 'awaiting_shared' || state === 'awaiting_contact_pref';

const ONLY_ME_WORDS = new Set(['1', 'ONLY ME', 'JUST ME', 'ME', 'ONLY', 'NO', 'N']);
const SHARED_WORDS = new Set(['2', 'SHARED', 'YES', 'Y']);
const TEXT_WORDS = new Set(['1', 'TEXT', 'TEXTS']);
const CALL_WORDS = new Set(['2', 'CALL', 'CALLS', 'CALL ME', 'CALLME', 'CALLS ONLY']);

async function updateSetup(ctx: Ctx, person: Person, values: Partial<typeof s.people.$inferInsert>): Promise<Person> {
  const [row] = await ctx.db.update(s.people).set(values).where(eq(s.people.id, person.id)).returning();
  return row;
}

/** Sign-up questions answered. Someone who signed up by text is asked what they need first, then welcomed. */
async function finishEnrollment(ctx: Ctx, person: Person) {
  if (person.chatData?.askNeed) {
    const asking = await updateSetup(ctx, person, { chatState: 'awaiting_need', chatData: null });
    return sendText(ctx, asking, 'setup', T.askNeed());
  }
  return completeEnrollment(ctx, person);
}

/** Welcome them, then send the visit or offer a time with a case manager. */
async function completeEnrollment(ctx: Ctx, person: Person) {
  const org = await orgFor(ctx, person.orgId);
  const appt = await nextAppointment(ctx, person.id);
  await sendText(ctx, person, 'welcome', T.welcome(staffLine(org, ctx.now()), planUrl(ctx, person.id), !!appt));
  return sendAppointmentText(ctx, person);
}

/** What a person can answer to "what do you need first?" */
const NEED_WORDS: Record<string, string> = {
  '1': 'counseling or treatment', COUNSELING: 'counseling or treatment', TREATMENT: 'counseling or treatment', 'COUNSELING OR TREATMENT': 'counseling or treatment',
  '2': 'mental health support', 'MENTAL HEALTH': 'mental health support', 'MENTAL HEALTH SUPPORT': 'mental health support', SUPPORT: 'mental health support',
  '3': 'both counseling or treatment and mental health support', BOTH: 'both counseling or treatment and mental health support',
};

/** A name made at sign-up, until the person tells us their own. */
const needsName = (person: Person) => /^Self-enrolled /.test(person.name);

/** "jordan smith" and "JORDAN SMITH" become "Jordan Smith"; a name typed with its own capitals is kept. */
function tidyName(raw: string): string {
  const clean = raw.replace(/[^\p{L}\p{M}' .-]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 60);
  return clean === clean.toLowerCase() || clean === clean.toUpperCase()
    ? clean.toLowerCase().replace(/(^|[ '-])(\p{L})/gu, (_, a: string, b: string) => a + b.toUpperCase())
    : clean;
}

async function handleSetupReply(ctx: Ctx, person: Person, word: string, body: string) {
  if (person.chatState === 'awaiting_name') {
    const name = tidyName(body);
    const tries = person.chatData?.nameTries ?? 0;
    // First and last name. After one reminder, whatever they give is kept, so nobody is stuck on this question.
    if (!name || (name.split(' ').length < 2 && tries < 1)) {
      const again = await ctx.db.update(s.people).set({ chatData: { nameTries: tries + 1 } }).where(eq(s.people.id, person.id)).returning();
      return sendText(ctx, again[0], 'setup', T.askNameAgain());
    }
    // The need question comes last, after the shared-phone question, so nothing about care is texted to a phone others read.
    const named = await updateSetup(ctx, person, { name, chatState: 'awaiting_shared', chatData: { askNeed: true } });
    return sendText(ctx, named, 'setup', T.askShared());
  }
  if (person.chatState === 'awaiting_need') {
    const need = NEED_WORDS[word];
    if (!need) return sendText(ctx, person, 'setup', T.askNeedAgain());
    // Kept on the case, so the first call can start from what they asked for.
    await ctx.db.insert(s.personNotes).values({
      orgId: person.orgId, personId: person.id, authorId: null, source: 'self', createdAt: ctx.now(),
      body: `At sign-up by text, they said what they need first: ${need}.`,
    });
    return completeEnrollment(ctx, await updateSetup(ctx, person, { chatState: null, chatData: null }));
  }
  if (person.chatState === 'awaiting_shared') {
    if (ONLY_ME_WORDS.has(word)) {
      return finishEnrollment(ctx, await updateSetup(ctx, person, { sharedPhone: false, chatState: null }));
    }
    if (SHARED_WORDS.has(word)) {
      const next = await updateSetup(ctx, person, { sharedPhone: true, chatState: 'awaiting_contact_pref' });
      return sendText(ctx, next, 'setup', T.askContact());
    }
    return sendText(ctx, person, 'setup', T.askSharedAgain());
  }
  if (TEXT_WORDS.has(word)) return finishEnrollment(ctx, await updateSetup(ctx, person, { chatState: null }));
  if (CALL_WORDS.has(word)) {
    const next = await updateSetup(ctx, person, { callsOnly: true, chatState: null });
    await createAlert(ctx, next, 'call_needed', 'Chose phone calls only. Call to set up their first visit.');
    const org = await orgFor(ctx, next.orgId);
    // One last confirmation of what they just asked for; nothing else is texted unless they ask for help.
    return sendText(ctx, next, 'other', T.callsOnly(contactLine(org, ctx.now())), { force: true });
  }
  return sendText(ctx, person, 'setup', T.askContactAgain());
}

// ---- Wrong number (FR-40) ------------------------------------------------------------------------

// Strict on purpose, because it deletes data: the whole message must be about a wrong number.
const WRONG_NUMBER = /^(SORRY )?(YOU (HAVE|HAVE GOT|GOT) (THE )?)?WRONG (NUMBER|NUM|PERSON)( SORRY)?$/;

/**
 * Stops all texts to the number. A record the number created itself is deleted. A client that staff added
 * keeps their record, but loses the number and its texts, and staff are asked to get the right one.
 */
async function reportWrongNumber(ctx: Ctx, phone: string) {
  const matches = await ctx.db.select().from(s.people).where(eq(s.people.phone, phone));
  for (const person of matches) {
    const [firstGrant] = await ctx.db.select().from(s.consents)
      .where(and(eq(s.consents.personId, person.id), eq(s.consents.kind, 'grant'))).orderBy(asc(s.consents.id)).limit(1);
    const addedByStaff = firstGrant?.recordedBy.startsWith('staff:') ?? false;
    await ctx.db.transaction(async (tx) => {
      await tx.delete(s.messages).where(eq(s.messages.personId, person.id));
      if (addedByStaff) {
        await tx.update(s.people).set({ phone: null, chatState: null, chatData: null }).where(eq(s.people.id, person.id));
      } else {
        await tx.delete(s.referrals).where(eq(s.referrals.personId, person.id));
        await tx.delete(s.barriers).where(eq(s.barriers.personId, person.id));
        await tx.delete(s.personNotes).where(eq(s.personNotes.personId, person.id));
        await tx.delete(s.rides).where(eq(s.rides.personId, person.id));
        await tx.delete(s.alerts).where(eq(s.alerts.personId, person.id));
        await tx.delete(s.consents).where(eq(s.consents.personId, person.id));
        await tx.delete(s.appointments).where(eq(s.appointments.personId, person.id));
        await tx.delete(s.people).where(eq(s.people.id, person.id));
      }
      await tx.insert(s.auditLog).values({
        at: ctx.now(), orgId: person.orgId, personId: person.id,
        action: addedByStaff ? 'person.wrong_number_removed' : 'person.wrong_number_deleted',
      });
    });
    if (addedByStaff) {
      await createAlert(ctx, { ...person, phone: null }, 'wrong_number', 'The owner of this number says it is the wrong person. Get the right number.');
    }
  }
  await ctx.db.delete(s.messages).where(eq(s.messages.phone, phone)); // texts from before there was a record
  await suppress(ctx, phone);
}

// ---- Booking a time with a case manager --------------------------------------------------------

async function setChat(ctx: Ctx, personId: number, chatState: string | null, chatData: Person['chatData']) {
  await ctx.db.update(s.people).set({ chatState, chatData }).where(eq(s.people.id, personId));
}

export async function startBooking(ctx: Ctx, person: Person) {
  // Never leave someone waiting on a question they cannot receive.
  if (!person.phone || person.callsOnly || person.status !== 'active') return null;
  await setChat(ctx, person.id, 'awaiting_mode', null);
  return sendText(ctx, person, 'booking', T.askMode());
}

async function offerTimes(ctx: Ctx, person: Person, org: Org, mode: Mode, retry = false) {
  const slots = await openSlots(ctx, org);
  if (slots.length === 0) {
    await setChat(ctx, person.id, null, null);
    await createAlert(ctx, person, 'new_enrollment', 'New person, and no open times to offer. Contact them to set a time.');
    return sendText(ctx, person, 'booking', T.noSlots(contactLine(org, ctx.now())));
  }
  await setChat(ctx, person.id, 'awaiting_slot', { mode, slots: slots.map((d) => d.toISOString()) });
  return sendText(ctx, person, 'booking', T.pickTime(mode, slots.map(fmtWhen), retry));
}

const PHONE_WORDS = new Set(['PHONE', 'CALL', 'PHONE CALL']);
const VISIT_WORDS = new Set(['VISIT', 'IN PERSON', 'INPERSON', 'COME IN', 'PERSON']);

async function handleBookingReply(ctx: Ctx, person: Person, word: string) {
  const org = (await orgFor(ctx, person.orgId))!;
  if (person.chatState === 'awaiting_mode') {
    const mode: Mode | null = PHONE_WORDS.has(word) ? 'phone' : VISIT_WORDS.has(word) ? 'visit' : null;
    if (!mode) return sendText(ctx, person, 'booking', T.askModeAgain());
    return offerTimes(ctx, person, org, mode);
  }
  const mode = person.chatData?.mode ?? 'phone';
  const slots = person.chatData?.slots ?? [];
  const pick = Number(word) - 1;
  if (!/^[0-9]$/.test(word) || pick < 0 || pick >= slots.length) return sendText(ctx, person, 'booking', T.pickAgain(slots.length));
  const booked = await bookSlot(ctx, person, org, new Date(slots[pick]), mode);
  if (!booked) return offerTimes(ctx, person, org, mode, true); // someone else took it first
  await setChat(ctx, person.id, null, null);
  // 'booked' is a confirmation, so it does not count as a text waiting for a reply.
  return sendText(ctx, person, 'booked', T.booked(mode, whenWithin(booked.startsAt, ctx.now()), planUrl(ctx, person.id)));
}

/** What staff are told when someone answers a check-in with 2 or 3. */
export const checkInReason = (answer: '2' | '3') =>
  answer === '3' ? 'Person said they need help now (check-in 3).' : 'Person said they are struggling (check-in 2).';

// ---- Closing alerts the app can see are finished -------------------------------------------------

/** Closes open alerts of one kind because what they asked for has happened. Not counted as staff response. */
export async function autoClose(ctx: Ctx, personId: number, kind: string, why: string) {
  await ctx.db.update(s.alerts)
    .set({ status: 'closed', action: `Closed automatically: ${why}`, closedAt: ctx.now(), autoClosed: true })
    .where(and(eq(s.alerts.personId, personId), eq(s.alerts.kind, kind), ne(s.alerts.status, 'closed')));
}

// ---- "Did you make it?" --------------------------------------------------------------------------

export const ATTENDANCE_WINDOW_MS = 48 * 3_600_000;

/** The visit we are waiting to hear about, or null if the question is too old to still be answered. */
export async function attendanceVisit(ctx: Ctx, person: Person) {
  const id = person.chatData?.visitId;
  if (!id) return null;
  const [visit] = await ctx.db.select().from(s.appointments).where(and(eq(s.appointments.id, id), eq(s.appointments.personId, person.id)));
  const asked = visit?.askedAttendanceAt?.getTime();
  return asked && ctx.now().getTime() - asked <= ATTENDANCE_WINDOW_MS ? visit : null;
}

/** Records the person's own answer, marked as self-reported so staff can check and correct it. */
export async function answerAttendance(ctx: Ctx, person: Person, visit: typeof s.appointments.$inferSelect, came: boolean) {
  await setChat(ctx, person.id, null, null);
  // Only a visit staff have not already recorded: their record wins.
  const [recorded] = await ctx.db.update(s.appointments)
    .set({ status: came ? 'kept' : 'missed', selfReported: true, confirmed: came ? true : visit.confirmed })
    .where(and(eq(s.appointments.id, visit.id), eq(s.appointments.status, 'scheduled'))).returning();
  if (!recorded) return sendText(ctx, person, 'other', T.thanks());

  const waiting = await ctx.db.select({ startsAt: s.appointments.startsAt }).from(s.appointments)
    .where(and(eq(s.appointments.personId, person.id), eq(s.appointments.status, 'scheduled')));
  if (!waiting.some((w) => w.startsAt.getTime() <= ctx.now().getTime())) {
    await autoClose(ctx, person.id, 'missed', came ? 'the person said they made it.' : 'the person said they did not make it.');
  }
  if (came) return sendText(ctx, person, 'other', T.attended());

  await createAlert(ctx, person, 'no_show', `Said they did not make it on ${fmtWhen(visit.startsAt)}. Ask why, record the reason and help them rebook.`);
  const sent = await sendText(ctx, person, 'other', T.notAttended(contactLine(await orgFor(ctx, person.orgId), ctx.now())));
  if (!(await nextAppointment(ctx, person.id))) await startBooking(ctx, person);
  return sent;
}

// ---- Consent ------------------------------------------------------------------------------------

async function recordConsent(ctx: Ctx, person: Person, kind: 'grant' | 'withdraw', by: string) {
  const wordingVersion = await consentVersion(ctx, person.orgId);
  await ctx.db.insert(s.consents).values({ personId: person.id, kind, wordingVersion, recordedBy: by, at: ctx.now() });
}

export async function activate(ctx: Ctx, person: Person, by: string): Promise<Person> {
  const [row] = await ctx.db.update(s.people)
    .set({ status: 'active', activatedAt: person.activatedAt ?? ctx.now(), missedReplies: 0 })
    .where(eq(s.people.id, person.id)).returning();
  await recordConsent(ctx, person, 'grant', by);
  await ensureCaseManager(ctx, row); // the person gets a case manager as soon as they join
  return row;
}

/** Withdraw by STOP or staff. Stops texts at once and keeps the record for the retention rule (FR-35). */
export async function withdraw(ctx: Ctx, person: Person, by: string) {
  // A closed case stays closed (it is still not messaged); the withdrawal is recorded, so reopening it leaves them stopped.
  const status = person.status === 'closed' ? 'closed' : 'stopped';
  await ctx.db.update(s.people).set({ status, chatState: null, chatData: null }).where(eq(s.people.id, person.id));
  await recordConsent(ctx, person, 'withdraw', by);
}

// ---- Inbound ------------------------------------------------------------------------------------

const STOP_WORDS = new Set(['STOP', 'STOPALL', 'UNSUBSCRIBE', 'CANCEL', 'END', 'QUIT']);
const BENIGN_WORDS = new Set(['OK', 'OKAY', 'K', 'THANKS', 'THANK YOU', 'THX', 'TY']);
const normWord = (b: string) => b.toUpperCase().replace(/[^A-Z0-9 ]/g, '').replace(/\s+/g, ' ').trim();

const START_WINDOW_MS = 10 * 60_000;

/** Flood limits. A real person never gets near these; a script or a pumped number does. */
export const INBOUND_PER_HOUR = 30;
export const OUTBOUND_PER_DAY = 25;

async function countSince(ctx: Ctx, phone: string, direction: 'in' | 'out', ms: number) {
  const [row] = await ctx.db.select({ n: sql<number>`count(*)::int` }).from(s.messages).where(and(
    eq(s.messages.phone, phone), eq(s.messages.direction, direction),
    gt(s.messages.at, new Date(ctx.now().getTime() - ms))));
  return row?.n ?? 0;
}

/** True if we already answered this person's enrollment or booking in the last 10 minutes. */
async function answeredStartRecently(ctx: Ctx, personId: number) {
  const [row] = await ctx.db.select({ id: s.messages.id }).from(s.messages).where(and(
    eq(s.messages.personId, personId), eq(s.messages.direction, 'out'),
    inArray(s.messages.kind, ['consent', 'reminder', 'setup', 'appointment', 'booking', 'booked']),
    gt(s.messages.at, new Date(ctx.now().getTime() - START_WINDOW_MS)))).limit(1);
  return !!row;
}

/** An enrolled person mid-conversation texted START again: repeat the current question instead of restarting. */
async function remindPrompt(ctx: Ctx, person: Person) {
  if (person.chatState === 'awaiting_name') return sendText(ctx, person, 'reminder', T.askName());
  if (person.chatState === 'awaiting_need') return sendText(ctx, person, 'reminder', T.askNeed());
  if (person.chatState === 'awaiting_shared') return sendText(ctx, person, 'reminder', T.askShared());
  if (person.chatState === 'awaiting_contact_pref') return sendText(ctx, person, 'reminder', T.askContact());
  if (person.chatState === 'awaiting_slot' && person.chatData?.slots?.length) {
    const times = person.chatData.slots.map((iso) => fmtWhen(iso));
    return sendText(ctx, person, 'reminder', T.pickTime(person.chatData.mode ?? 'phone', times, false));
  }
  if (person.chatState === 'awaiting_attendance') {
    const visit = await attendanceVisit(ctx, person);
    if (visit) return sendText(ctx, person, 'reminder', T.askAttendance(fmtWhen(visit.startsAt)));
    await setChat(ctx, person.id, null, null);
    return sendAppointmentText(ctx, person);
  }
  return sendText(ctx, person, 'reminder', T.askMode());
}

/** True if the number's most recent STOP or START was a STOP. Covers people with no record who texted STOP. */
async function previouslyStopped(ctx: Ctx, phone: string) {
  const rows = await ctx.db.select({ body: s.messages.body }).from(s.messages)
    .where(and(eq(s.messages.phone, phone), eq(s.messages.direction, 'in'))).orderBy(desc(s.messages.id)).limit(30);
  for (const r of rows) {
    const w = normWord(r.body);
    if (STOP_WORDS.has(w)) return true;
    if (w === 'START') return false;
  }
  return false;
}

/** A text from a number that is not enrolled and did not say START. At most one reply per hour, never after STOP. */
async function replyToUnenrolled(ctx: Ctx, phone: string, orgId: number, askedForHelp: boolean) {
  if ((await previouslyStopped(ctx, phone)) || (await isSuppressed(ctx, phone))) return;
  const [recent] = await ctx.db.select({ id: s.messages.id }).from(s.messages).where(and(
    eq(s.messages.phone, phone), eq(s.messages.direction, 'out'), eq(s.messages.kind, 'unrecognized'),
    gt(s.messages.at, new Date(ctx.now().getTime() - 3_600_000)))).limit(1);
  if (recent && !askedForHelp) return; // a request for help is always answered with the 24/7 numbers
  const body = await renderFor(ctx, orgId, T.unenrolled());
  const res = await ctx.sms.send(phone, body);
  await logMessage(ctx, null, phone, 'out', 'unrecognized', body, res.status);
}

/** An enrolled person sent something outside the approved list. The second one in a row alerts staff. */
async function replyUnrecognized(ctx: Ctx, person: Person, contact: string) {
  const [prior] = await ctx.db.select({ kind: s.messages.kind }).from(s.messages)
    .where(and(eq(s.messages.personId, person.id), eq(s.messages.direction, 'out'))).orderBy(desc(s.messages.id)).limit(1);
  if (prior?.kind === 'unrecognized') {
    await createAlert(ctx, person, 'unclear', 'Person keeps sending messages we cannot read. Read their texts and contact them.');
    return sendText(ctx, person, 'unrecognized', T.unclearAgain(contact));
  }
  return sendText(ctx, person, 'unrecognized', T.unrecognized());
}

/** Entry point for every inbound text. `to` is the organization's number the person texted. */
export async function handleInbound(ctx: Ctx, fromRaw: unknown, toRaw: unknown, rawBody: unknown): Promise<void> {
  const phone = normPhone(fromRaw);
  const to = normPhone(toRaw);
  if (!phone) return;
  const body = String(rawBody ?? '').trim().slice(0, 500);
  const word = normWord(body);

  // Checked before anything is logged: the point is to stop and remove, not to keep more.
  if (WRONG_NUMBER.test(word)) return reportWrongNumber(ctx, phone);

  // Flood guard: past the hourly limit a number is ignored, and nothing more is stored for it.
  // STOP is always honored, so nobody can be kept subscribed by a flood.
  if (!STOP_WORDS.has(word) && (await countSince(ctx, phone, 'in', 3_600_000)) >= INBOUND_PER_HOUR) return;

  const [org] = to ? await ctx.db.select().from(s.orgs).where(eq(s.orgs.smsNumber, to)) : [];
  let person: Person | undefined;
  if (org) [person] = await ctx.db.select().from(s.people).where(and(eq(s.people.phone, phone), eq(s.people.orgId, org.id)));
  if (!person) [person] = await ctx.db.select().from(s.people).where(eq(s.people.phone, phone)).orderBy(desc(s.people.id)).limit(1);
  const home = org ?? (person ? await orgFor(ctx, person.orgId) : undefined);
  const staff = staffLine(home, ctx.now());
  const contact = contactLine(home, ctx.now());
  const helpPhone = home?.helpPhone ?? null;

  await logMessage(ctx, person?.id ?? null, phone, 'in', 'reply', body);

  if (STOP_WORDS.has(word)) {
    if (person && person.status !== 'stopped') await withdraw(ctx, person, 'person by text');
    return; // carriers send the unsubscribe confirmation; we stay silent (FR-5)
  }

  // A closed case gets no reply from Anchor, but staff hear that they reached out, so they can reopen it.
  if (person?.status === 'closed') {
    await createAlert(ctx, person, 'closed_reply', 'Their case is closed, and they texted in. Read it, then reopen the case if they want help again.');
    return;
  }

  if (word === 'START') {
    let fresh = false; // a brand-new or re-enrolling person always gets the full consent text
    await unsuppress(ctx, phone); // the number's owner is choosing to join
    if (!person) {
      if (!org) return;
      [person] = await ctx.db.insert(s.people)
        .values({ orgId: org.id, name: `Self-enrolled ${phone.slice(-4)}`, phone, status: 'pending', createdAt: ctx.now() }).returning();
      fresh = true;
    } else if (person.status === 'stopped') {
      [person] = await ctx.db.update(s.people).set({ status: 'pending', chatState: null, chatData: null }).where(eq(s.people.id, person.id)).returning(); // re-enroll
      fresh = true;
    }
    if (fresh) return void (await sendText(ctx, person, 'consent', T.consent(staff), { force: true }));

    // A repeated START must not keep re-sending messages.
    if (await answeredStartRecently(ctx, person.id)) return;
    if (person.status === 'pending') return void (await sendText(ctx, person, 'reminder', T.alreadyAsked(), { force: true }));
    if (person.chatState) return void (await remindPrompt(ctx, person)); // show where they are; never restart
    return void (await sendAppointmentText(ctx, person));
  }

  if (person?.status === 'stopped') return; // no texts after STOP
  if (!person) {
    if (org) await replyToUnenrolled(ctx, phone, org.id, word === 'HELP'); // a known number, but not enrolled: tell them how to join
    return;
  }

  if (person.status === 'pending') {
    if (word === 'YES' || word === 'Y') {
      person = await activate(ctx, person, 'person by text');
      // Ask about a shared phone before sending any link (FR-38). Earlier choices are asked afresh.
      const askName = needsName(person);
      person = await updateSetup(ctx, person, { sharedPhone: false, callsOnly: false, chatState: askName ? 'awaiting_name' : 'awaiting_shared', chatData: null });
      return void (await sendText(ctx, person, 'setup', askName ? T.askName() : T.askShared()));
    }
    if (word === 'HELP') return void (await sendText(ctx, person, 'consent', T.pendingHelp(), { force: true }));
    return void (await sendText(ctx, person, 'consent', T.pendingUnclear(), { force: true }));
  }

  // Any reply shows the person is reachable again.
  if (person.missedReplies > 0 || person.status !== 'active') {
    [person] = await ctx.db.update(s.people)
      .set({ missedReplies: 0, status: person.status === 'unreachable' || person.status === 'paused' ? 'active' : person.status })
      .where(eq(s.people.id, person.id)).returning();
  }

  // A reply of any kind answers "no reply".
  await autoClose(ctx, person.id, 'no_reply', 'the person replied.');

  if (person.chatState === 'awaiting_attendance') {
    const visit = await attendanceVisit(ctx, person);
    if (visit && ['YES', 'Y', 'NO', 'N'].includes(word)) {
      return void (await answerAttendance(ctx, person, visit, word.startsWith('Y')));
    }
    if (!visit) {
      await setChat(ctx, person.id, null, null);
      person = { ...person, chatState: null, chatData: null };
    }
  }

  if (['1', '2', '3'].includes(word) && person.chatState === null && person.lastCheckInAt) {
    await ctx.db.update(s.people).set({ lastCheckInAt: null }).where(eq(s.people.id, person.id));
  }

  // Mid-conversation, replies answer the question asked. Some words always keep their normal meaning.
  if (isSetup(person.chatState)) {
    // Here NO answers the question, and CALL ME can answer the calls-or-texts question.
    const keeps = word === 'HELP' || word === 'RIDE' ||
      ((word === 'CALL ME' || word === 'CALLME') && person.chatState === 'awaiting_shared');
    if (!keeps) return void (await handleSetupReply(ctx, person, word, body));
  } else {
    const ALWAYS = new Set(['HELP', 'CALL ME', 'CALLME', 'RIDE', 'NO', 'N']);
    const booking = person.chatState === 'awaiting_mode' || person.chatState === 'awaiting_slot';
    if (booking && !ALWAYS.has(word)) return void (await handleBookingReply(ctx, person, word));
  }
  // Someone who chose calls only still gets the safety numbers when they ask for help (FR-4).
  const asked = { force: true };

  switch (word) {
    case 'YES': case 'Y': {
      // A YES to a reminder confirms the next visit, so staff can see it.
      const next = await nextAppointment(ctx, person.id);
      if (next && !next.confirmed) await ctx.db.update(s.appointments).set({ confirmed: true }).where(eq(s.appointments.id, next.id));
      return void (await sendText(ctx, person, 'other', T.confirmed()));
    }
    case 'NO': case 'N':
      await createAlert(ctx, person, 'no', 'Person replied NO. Find out why and offer help.');
      return void (await sendText(ctx, person, 'other', T.no(contact, helpPhone)));
    case 'HELP':
      await createAlert(ctx, person, 'help', 'Person replied HELP. Follow up today.');
      return void (await sendText(ctx, person, 'other', T.help(contact, helpPhone, bulletinUrl(ctx, person.orgId)), asked));
    case 'CALL ME': case 'CALLME':
      await createAlert(ctx, person, 'help', 'Person asked for a call.');
      return void (await sendText(ctx, person, 'other', T.help(contact, helpPhone), asked));
    case 'RIDE':
      return void (await requestRide(ctx, person));
    case '1':
      return void (await sendText(ctx, person, 'other', T.good()));
    case '2': case '3':
      await createAlert(ctx, person, 'help', checkInReason(word));
      return void (await sendText(ctx, person, 'other', T.checkInHelp(contact, bulletinUrl(ctx, person.orgId))));
    default:
      if (isResourcesWord(word)) return void (await sendText(ctx, person, 'other', T.resources(bulletinUrl(ctx, person.orgId))));
      if (BENIGN_WORDS.has(word)) return void (await sendText(ctx, person, 'other', T.thanks()));
      return void (await replyUnrecognized(ctx, person, contact));
  }
}

/** Ride request from a text or the plan page (US-4, FR-12). Staff get the visit time and place. */
export async function requestRide(ctx: Ctx, person: Person) {
  const appt = await nextAppointment(ctx, person.id);
  const detail = appt ? `${fmtWhen(appt.startsAt)} at ${appt.place}` : 'no visit scheduled';
  await createAlert(ctx, person, 'ride', `Ride requested: ${detail}.`);
  return sendText(ctx, person, 'other', T.ride(contactLine(await orgFor(ctx, person.orgId), ctx.now())));
}
