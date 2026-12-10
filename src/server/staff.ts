// Sprint 2: everything staff can do (US-6, 7, 8, 10, 12; FR-2, 9..11, 30..33). No web code here.
// Every function takes the signed-in staff member and only touches their organization's data (FR-33),
// and every view and change is written to the audit log (NFR-1).
import { and, asc, desc, eq, gte, isNotNull, isNull, ne, sql, notInArray } from 'drizzle-orm';
import * as s from '@/db/schema';
import { clevelandToUtc } from '@/lib/hours';
import { PRIORITIES, priorityOf } from '@/lib/priority';
import { normPhone } from '@/lib/phone';
import { fmtWhen, whenWithin } from '@/lib/time';
import { ensureBarrierOpen, MISSED_REASON_TO_BARRIER } from './barriers';
import { audit, canManage, UserError, type Staff } from './common';
import { linkVisitToReferral, referralVisitOutcome } from './referrals';
import type { Ctx } from './ctx';
import { planUrl } from './plan-token';
import { sendFirstTexts } from './release';
import { activate, autoClose, contactLine, isSetup, sendAppointmentText, sendText, staffLine, T, withdraw } from './messaging';
import { isSuppressed } from './suppression';
import { localDateKey } from '@/lib/time';

export { audit, canManage, UserError, type Staff };
type Person = typeof s.people.$inferSelect;
type Appointment = typeof s.appointments.$inferSelect;
export const FAILURE_REASONS = s.failureReason.enumValues;
export type FailureReason = (typeof FAILURE_REASONS)[number];

async function orgOf(ctx: Ctx, staff: Staff) {
  const [org] = await ctx.db.select().from(s.orgs).where(eq(s.orgs.id, staff.orgId));
  return org;
}

// ---- Reading ------------------------------------------------------------------------------------

export async function getPerson(ctx: Ctx, staff: Staff, id: number): Promise<Person | null> {
  const [p] = await ctx.db.select().from(s.people).where(and(eq(s.people.id, id), eq(s.people.orgId, staff.orgId)));
  return p ?? null;
}

async function requirePerson(ctx: Ctx, staff: Staff, id: number) {
  const p = await getPerson(ctx, staff, id);
  if (!p) throw new UserError('Person not found.');
  return p;
}

/** Open alerts, most urgent first. */
export async function listAlerts(ctx: Ctx, staff: Staff) {
  const rows = await ctx.db
    .select({ alert: s.alerts, personName: s.people.name, personPhone: s.people.phone, ownerName: s.staff.name })
    .from(s.alerts)
    .innerJoin(s.people, eq(s.people.id, s.alerts.personId))
    .leftJoin(s.staff, eq(s.staff.id, s.alerts.ownerId))
    .where(and(eq(s.alerts.orgId, staff.orgId), ne(s.alerts.status, 'closed')))
    .orderBy(desc(s.alerts.escalated), sql`${s.alerts.dueAt} asc nulls last`, asc(s.alerts.createdAt));
  const now = ctx.now().getTime();
  return rows
    .map((r) => ({ ...r, priority: priorityOf({ ...r.alert, overdue: !!r.alert.dueAt && r.alert.dueAt.getTime() < now }) }))
    .sort((a, b) => PRIORITIES.indexOf(a.priority) - PRIORITIES.indexOf(b.priority));
}

export async function getAlert(ctx: Ctx, staff: Staff, id: number) {
  const [row] = await ctx.db
    .select({ alert: s.alerts, person: s.people, ownerName: s.staff.name })
    .from(s.alerts)
    .innerJoin(s.people, eq(s.people.id, s.alerts.personId))
    .leftJoin(s.staff, eq(s.staff.id, s.alerts.ownerId))
    .where(and(eq(s.alerts.id, id), eq(s.alerts.orgId, staff.orgId)));
  return row ?? null;
}

/** Everyone not stopped, with people needing action first, then by next visit (FR-10). */
export async function caseload(ctx: Ctx, staff: Staff) {
  const people = await ctx.db.select().from(s.people)
    .where(and(eq(s.people.orgId, staff.orgId), notInArray(s.people.status, s.GONE_STATUSES)));
  const open = await ctx.db.select({ personId: s.alerts.personId, escalated: s.alerts.escalated }).from(s.alerts)
    .where(and(eq(s.alerts.orgId, staff.orgId), ne(s.alerts.status, 'closed')));
  const upcoming = await ctx.db.select({ personId: s.appointments.personId, startsAt: s.appointments.startsAt })
    .from(s.appointments).innerJoin(s.people, eq(s.people.id, s.appointments.personId))
    .where(and(eq(s.people.orgId, staff.orgId), eq(s.appointments.status, 'scheduled'),
      gte(s.appointments.startsAt, new Date(ctx.now().getTime() - 3 * 3_600_000))))
    .orderBy(asc(s.appointments.startsAt));

  const rows = people.map((person) => {
    const mine = open.filter((a) => a.personId === person.id);
    return {
      person,
      openAlerts: mine.length,
      escalated: mine.some((a) => a.escalated),
      nextAt: upcoming.find((a) => a.personId === person.id)?.startsAt ?? null,
    };
  });
  const rank = (r: (typeof rows)[number]) => (r.escalated ? 0 : r.openAlerts ? 1 : 2);
  return rows.sort((a, b) => rank(a) - rank(b)
    || (a.nextAt?.getTime() ?? Infinity) - (b.nextAt?.getTime() ?? Infinity)
    || a.person.name.localeCompare(b.person.name));
}

/** Visits on today's Cleveland date, except cancelled ones. */
export async function todaysVisits(ctx: Ctx, staff: Staff) {
  const now = ctx.now().getTime();
  const rows = await ctx.db.select({ visit: s.appointments, personName: s.people.name }).from(s.appointments)
    .innerJoin(s.people, eq(s.people.id, s.appointments.personId))
    .where(and(eq(s.people.orgId, staff.orgId), notInArray(s.people.status, s.GONE_STATUSES), ne(s.appointments.status, 'cancelled'),
      gte(s.appointments.startsAt, new Date(now - 36 * 3_600_000))))
    .orderBy(asc(s.appointments.startsAt));
  const today = localDateKey(ctx.now());
  return rows.filter((r) => localDateKey(r.visit.startsAt) === today);
}

/** What the alert screen shows beside an alert: the next visit and the latest texts. */
export async function alertContext(ctx: Ctx, staff: Staff, personId: number) {
  if (!(await getPerson(ctx, staff, personId))) return null;
  const [next] = await ctx.db.select().from(s.appointments)
    .where(and(eq(s.appointments.personId, personId), eq(s.appointments.status, 'scheduled'),
      gte(s.appointments.startsAt, new Date(ctx.now().getTime() - 3 * 3_600_000))))
    .orderBy(asc(s.appointments.startsAt)).limit(1);
  const latest = await ctx.db.select().from(s.messages).where(eq(s.messages.personId, personId)).orderBy(desc(s.messages.id)).limit(6);
  return { next: next ?? null, messages: latest.reverse() };
}

export async function personRecord(ctx: Ctx, staff: Staff, id: number) {
  const person = await getPerson(ctx, staff, id);
  if (!person) return null;
  const appointments = await ctx.db.select().from(s.appointments).where(eq(s.appointments.personId, id)).orderBy(asc(s.appointments.startsAt));
  const messages = await ctx.db.select().from(s.messages).where(eq(s.messages.personId, id)).orderBy(asc(s.messages.id));
  const alerts = await ctx.db.select().from(s.alerts).where(and(eq(s.alerts.personId, id), ne(s.alerts.status, 'closed')));
  const consents = await ctx.db.select().from(s.consents).where(eq(s.consents.personId, id)).orderBy(asc(s.consents.id));
  await audit(ctx, staff, 'view.person', id);
  return { person, appointments, messages, alerts, consents };
}

export async function teamAndAudit(ctx: Ctx, staff: Staff) {
  if (!canManage(staff)) throw new UserError('Only a program manager can see this.');
  const team = await ctx.db.select().from(s.staff).where(eq(s.staff.orgId, staff.orgId)).orderBy(asc(s.staff.name));
  const log = await ctx.db.select({ entry: s.auditLog, staffName: s.staff.name }).from(s.auditLog)
    .leftJoin(s.staff, eq(s.staff.id, s.auditLog.staffId))
    .where(eq(s.auditLog.orgId, staff.orgId)).orderBy(desc(s.auditLog.id)).limit(100);
  await audit(ctx, staff, 'view.team');
  return { team, log };
}

// ---- Alerts (US-8, US-10) ------------------------------------------------------------------------

/**
 * "I am on it." Atomic: only an open alert can be claimed, so two people cannot both take it. An alert
 * assigned to someone else can still be taken over until they start, in case they are away.
 */
export async function claimAlert(ctx: Ctx, staff: Staff, id: number): Promise<boolean> {
  const rows = await ctx.db.update(s.alerts)
    .set({ ownerId: staff.id, status: 'claimed', claimedAt: ctx.now() })
    .where(and(eq(s.alerts.id, id), eq(s.alerts.orgId, staff.orgId), eq(s.alerts.status, 'open')))
    .returning();
  if (!rows.length) return false;
  await audit(ctx, staff, 'alert.claim', rows[0].personId, `alert ${id}`);
  return true;
}

export async function closeAlert(ctx: Ctx, staff: Staff, id: number, input: { action: string; failureReason?: string | null }) {
  const row = await getAlert(ctx, staff, id);
  if (!row) throw new UserError('Alert not found.');
  if (row.alert.status === 'closed') throw new UserError('This alert is already closed.');
  if (row.alert.ownerId !== staff.id && !canManage(staff)) throw new UserError('Claim the alert first.');
  const action = input.action.trim().slice(0, 500);
  if (!action) throw new UserError('Write what you did.');
  const reason = input.failureReason || null;
  if (reason && !FAILURE_REASONS.includes(reason as FailureReason)) throw new UserError('Pick a reason from the list.');
  await ctx.db.update(s.alerts)
    .set({ status: 'closed', action, failureReason: reason as FailureReason | null, closedAt: ctx.now(), ownerId: row.alert.ownerId ?? staff.id })
    .where(eq(s.alerts.id, id));
  await audit(ctx, staff, 'alert.close', row.person.id, `alert ${id}`);
}

/** Moves an alert's follow-up time. Its owner or a program manager can do it; the time must be in the future. */
export async function setAlertDue(ctx: Ctx, staff: Staff, id: number, when: string) {
  const row = await getAlert(ctx, staff, id);
  if (!row) throw new UserError('Alert not found.');
  if (row.alert.status === 'closed') throw new UserError('This alert is already closed.');
  if (row.alert.ownerId !== staff.id && !canManage(staff) && row.alert.status !== 'open') throw new UserError('Only the person on it or a program manager can change this.');
  const dueAt = parseWhen(ctx, when);
  await ctx.db.update(s.alerts).set({ dueAt }).where(eq(s.alerts.id, id));
  await audit(ctx, staff, 'alert.due', row.person.id, `alert ${id}`);
}

/** One-tap close for an alert that needs no note. Same permission as closing with a note. */
export async function markDone(ctx: Ctx, staff: Staff, id: number) {
  return closeAlert(ctx, staff, id, { action: 'Marked done.' });
}

/** The people an alert can be given to: this organization's staff who can sign in. */
export async function assignableStaff(ctx: Ctx, staff: Staff) {
  return ctx.db.select({ id: s.staff.id, name: s.staff.name }).from(s.staff)
    .where(and(eq(s.staff.orgId, staff.orgId), isNotNull(s.staff.authUserId))).orderBy(asc(s.staff.name));
}

/** Names of everyone on staff, by id, for showing who a person or an alert belongs to. */
export async function staffNames(ctx: Ctx, staff: Staff): Promise<Map<number, string>> {
  const rows = await ctx.db.select({ id: s.staff.id, name: s.staff.name }).from(s.staff).where(eq(s.staff.orgId, staff.orgId));
  return new Map(rows.map((r) => [r.id, r.name]));
}

/** A program manager chooses which case manager is responsible for a person. Open alerts that were with the old one move too. */
export async function assignCaseManager(ctx: Ctx, staff: Staff, personId: number, caseManagerId: number | null) {
  if (!canManage(staff)) throw new UserError('Only a program manager can change who a person is assigned to.');
  const person = await getPerson(ctx, staff, personId);
  if (!person) throw new UserError('Person not found.');
  if (caseManagerId !== null && !(await staffNames(ctx, staff)).has(caseManagerId)) throw new UserError('Pick someone from the list.');
  await ctx.db.update(s.people).set({ caseManagerId }).where(eq(s.people.id, personId));
  if (caseManagerId !== null && person.caseManagerId) {
    await ctx.db.update(s.alerts).set({ ownerId: caseManagerId })
      .where(and(eq(s.alerts.personId, personId), eq(s.alerts.ownerId, person.caseManagerId), eq(s.alerts.status, 'open')));
  }
  await audit(ctx, staff, 'person.assign', personId, `to ${caseManagerId ?? 'nobody'}`);
}

/** A program manager moves an alert to someone else, or to nobody. */
export async function assignAlert(ctx: Ctx, staff: Staff, id: number, ownerId: number | null) {
  if (!canManage(staff)) throw new UserError('Only a program manager can reassign alerts.');
  const row = await getAlert(ctx, staff, id);
  if (!row) throw new UserError('Alert not found.');
  if (row.alert.status === 'closed') throw new UserError('This alert is already closed.');
  if (ownerId !== null && !(await assignableStaff(ctx, staff)).some((m) => m.id === ownerId)) throw new UserError('Pick someone from the list.');
  // With nobody on it, it goes back to waiting.
  await ctx.db.update(s.alerts).set(ownerId === null ? { ownerId, status: 'open' } : { ownerId }).where(eq(s.alerts.id, id));
  await audit(ctx, staff, 'alert.assign', row.person.id, `alert ${id} to ${ownerId ?? 'nobody'}`);
}

// ---- Appointments (FR-30..32) --------------------------------------------------------------------

export type AppointmentInput = {
  when: string; // Cleveland local time, YYYY-MM-DDTHH:MM
  provider: string;
  type: string;
  place: string;
  providerPhone?: string;
  confirmed?: boolean;
  kind?: 'treatment' | 'contact';
  rideNeeded?: boolean;
};

function parseWhen(ctx: Ctx, when: string): Date {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(when ?? '');
  if (!m) throw new UserError('Pick a date and time.');
  const [y, mo, d, h, mi] = m.slice(1).map(Number);
  const date = clevelandToUtc(y, mo, d, h, mi);
  if (Number.isNaN(date.getTime())) throw new UserError('Pick a date and time.');
  if (date.getTime() <= ctx.now().getTime()) throw new UserError('Pick a time in the future.');
  return date;
}

function cleanFields(input: Omit<AppointmentInput, 'when'>) {
  const provider = input.provider?.trim().slice(0, 120);
  const place = input.place?.trim().slice(0, 200);
  if (!provider) throw new UserError('Enter the provider.');
  if (!place) throw new UserError('Enter the place.');
  return {
    provider,
    place,
    type: input.type?.trim().slice(0, 80) || 'Treatment intake',
    providerPhone: input.providerPhone?.trim().slice(0, 30) || null,
    confirmed: !!input.confirmed,
    rideNeeded: !!input.rideNeeded,
    kind: input.kind === 'contact' ? 'contact' : 'treatment',
  };
}

const requireScheduled = (ctx: Ctx, staff: Staff, id: number) => requireVisit(ctx, staff, id, (a) => a.status === 'scheduled');

async function requireVisit(ctx: Ctx, staff: Staff, id: number, open: (a: Appointment) => boolean): Promise<{ appt: Appointment; person: Person }> {
  const [row] = await ctx.db.select({ appt: s.appointments, person: s.people }).from(s.appointments)
    .innerJoin(s.people, eq(s.people.id, s.appointments.personId))
    .where(and(eq(s.appointments.id, id), eq(s.people.orgId, staff.orgId)));
  if (!row) throw new UserError('Visit not found.');
  if (!open(row.appt)) throw new UserError('This visit is already closed out.');
  return row;
}

export async function createAppointment(ctx: Ctx, staff: Staff, personId: number, input: AppointmentInput) {
  const person = await requirePerson(ctx, staff, personId);
  if (person.status === 'stopped') throw new UserError('This person texted STOP. They must text START to rejoin.');
  if (person.status === 'closed') throw new UserError('This case is closed. Reopen it first.');
  const startsAt = parseWhen(ctx, input.when);
  const [appt] = await ctx.db.insert(s.appointments).values({ personId, startsAt, ...cleanFields(input) }).returning();
  // Staff have set a visit, so any half-finished time booking by text is over. Sign-up privacy questions stay open.
  if (!isSetup(person.chatState)) await ctx.db.update(s.people).set({ chatState: null, chatData: null }).where(eq(s.people.id, personId));
  await audit(ctx, staff, 'appointment.create', personId, `visit ${appt.id}`);
  await linkVisitToReferral(ctx, staff.orgId, staff.id, personId, appt); // the referral moves to "intake scheduled", or one is started
  await sendText(ctx, person, 'appointment', T.appointment(whenWithin(startsAt, ctx.now()), planUrl(ctx, personId)));
  return appt;
}

export async function updateAppointment(ctx: Ctx, staff: Staff, id: number, input: AppointmentInput) {
  const { appt, person } = await requireScheduled(ctx, staff, id);
  const fields = cleanFields({ ...input, kind: appt.kind as 'treatment' | 'contact' });
  // An unchanged time is allowed even if it has passed, so details can still be corrected.
  const unchanged = input.when === toLocalInput(appt.startsAt);
  const startsAt = unchanged ? appt.startsAt : parseWhen(ctx, input.when);
  await ctx.db.update(s.appointments)
    // A new time starts the reminders and the follow-up question over.
    .set({ ...fields, startsAt, ...(unchanged ? {} : { sweptAt: null, remindedDayBeforeAt: null, remindedTodayAt: null, askedAttendanceAt: null }) })
    .where(eq(s.appointments.id, id));
  await audit(ctx, staff, 'appointment.update', person.id, `visit ${id}`);
  const moved = !unchanged || fields.place !== appt.place || fields.provider !== appt.provider;
  if (moved) await sendText(ctx, person, 'appointment', T.changed(whenWithin(startsAt, ctx.now()), planUrl(ctx, person.id)));
}

export async function cancelAppointment(ctx: Ctx, staff: Staff, id: number) {
  const { person } = await requireScheduled(ctx, staff, id);
  await ctx.db.update(s.appointments).set({ status: 'cancelled' }).where(eq(s.appointments.id, id));
  await audit(ctx, staff, 'appointment.cancel', person.id, `visit ${id}`);
  const org = await orgOf(ctx, staff);
  await sendText(ctx, person, 'notice', T.cancelled(contactLine(org, ctx.now()), planUrl(ctx, person.id)));
}

export async function recordOutcome(ctx: Ctx, staff: Staff, id: number, outcome: 'kept' | 'missed', reason?: string | null) {
  // Staff may record a scheduled visit, or check and correct what the person reported.
  const { appt, person } = await requireVisit(ctx, staff, id, (a) => a.status === 'scheduled' || a.selfReported);
  if (appt.startsAt.getTime() > ctx.now().getTime()) throw new UserError('This visit has not happened yet.');
  if (outcome === 'missed' && !FAILURE_REASONS.includes(reason as FailureReason)) throw new UserError('Pick a reason from the list.');
  const missedReason = outcome === 'missed' ? (reason as FailureReason) : null;
  await ctx.db.update(s.appointments)
    .set({ status: outcome, missedReason, selfReported: false, confirmed: outcome === 'kept' ? true : appt.confirmed })
    .where(eq(s.appointments.id, id));
  await audit(ctx, staff, `appointment.${outcome}`, person.id, `visit ${id}`);
  if (appt.kind === 'treatment') await referralVisitOutcome(ctx, id, outcome);
  // A visit missed for a reason that points at something fixable opens that barrier, so it is worked on rather than only counted.
  const barrier = missedReason ? MISSED_REASON_TO_BARRIER[missedReason] : undefined;
  if (barrier) await ensureBarrierOpen(ctx, staff.orgId, person.id, barrier, 'Opened after a missed visit.');
  // Nothing left to ask the person about this visit.
  if (person.chatState === 'awaiting_attendance' && person.chatData?.visitId === id) {
    await ctx.db.update(s.people).set({ chatState: null, chatData: null }).where(eq(s.people.id, person.id));
  }
  if (outcome === 'kept') await autoClose(ctx, person.id, 'no_show', 'staff recorded that the visit was kept.');

  // Close the "record the outcome" alert once nothing else is waiting for one.
  const waiting = await ctx.db.select({ startsAt: s.appointments.startsAt }).from(s.appointments)
    .where(and(eq(s.appointments.personId, person.id), eq(s.appointments.status, 'scheduled')));
  if (!waiting.some((w) => w.startsAt.getTime() <= ctx.now().getTime())) {
    await ctx.db.update(s.alerts)
      .set({ status: 'closed', action: `Outcome recorded: ${outcome}`, failureReason: missedReason, closedAt: ctx.now(), ownerId: staff.id })
      .where(and(eq(s.alerts.personId, person.id), eq(s.alerts.kind, 'missed'), ne(s.alerts.status, 'closed')));
  }
}

/** The value a datetime-local input needs, in Cleveland time. */
export function toLocalInput(d: Date): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/New_York', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  }).formatToParts(d);
  const g = (t: string) => parts.find((p) => p.type === t)!.value;
  return `${g('year')}-${g('month')}-${g('day')}T${g('hour')}:${g('minute')}`;
}

// ---- People (US-6) -------------------------------------------------------------------------------

export type NewPerson = {
  name: string;
  phone: string;
  noPhone?: boolean; // US-5: follow up in person, with the printed plan or a helper link
  email?: string; // only for someone with no phone
  consent: boolean;
  sharedPhone?: boolean;
  callsOnly?: boolean;
  backupContact?: string;
  releasedOn?: string; // YYYY-MM-DD
  appointment?: AppointmentInput;
};

function cleanName(name: string) {
  const n = name?.trim().slice(0, 80);
  if (!n) throw new UserError('Enter a name or initials.');
  return n;
}

/** A release date is optional, but must be a real day that is not in the future. */
function parseReleaseDate(ctx: Ctx, value: string | undefined): string | null {
  const v = value?.trim();
  if (!v) return null;
  const day = new Date(`${v}T00:00:00Z`);
  // Round-tripping rejects dates that do not exist, such as February 30.
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(day.getTime()) || !day.toISOString().startsWith(v)) {
    throw new UserError('Enter the release date as a real date.');
  }
  const today = localDateKey(ctx.now());
  const limit = new Date(Date.parse(`${today}T12:00:00Z`) + 90 * 86_400_000).toISOString().slice(0, 10);
  if (v > limit) throw new UserError('That release date is more than 90 days away. Check it.');
  if (v < '2000-01-01') throw new UserError('Check the year of the release date.');
  return v;
}

export function cleanEmail(value: string): string {
  const email = value.trim().toLowerCase();
  if (email.length > 254 || !/^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/.test(email)) throw new UserError('Enter a real email address.');
  return email;
}

async function assertEmailFree(ctx: Ctx, staff: Staff, email: string, exceptId?: number) {
  const [dup] = await ctx.db.select().from(s.people).where(and(eq(s.people.email, email), eq(s.people.orgId, staff.orgId)));
  if (!dup || dup.id === exceptId) return;
  if (dup.status === 'stopped') throw new UserError('That person stopped these emails. Only they can join again, from their email link.');
  throw new UserError(`That email is already enrolled (person #${dup.id}).`);
}

async function assertNumberFree(ctx: Ctx, staff: Staff, phone: string, exceptId?: number) {
  if (await isSuppressed(ctx, phone)) throw new UserError('That number was reported as a wrong number, or its data was removed. Its owner must text START first.');
  const [dup] = await ctx.db.select().from(s.people).where(and(eq(s.people.phone, phone), eq(s.people.orgId, staff.orgId)));
  if (!dup || dup.id === exceptId) return;
  if (dup.status === 'stopped') throw new UserError('That number texted STOP. The person must text START to rejoin.');
  throw new UserError(`That number is already enrolled (person #${dup.id}).`);
}

export async function addPerson(ctx: Ctx, staff: Staff, input: NewPerson): Promise<Person> {
  const name = cleanName(input.name);
  const hasEmail = !!input.email?.trim();
  if (hasEmail && input.phone?.trim()) throw new UserError('Use email only for someone with no phone. Remove one of them.');
  const email = hasEmail ? cleanEmail(input.email!) : null;
  const phone = input.noPhone || email ? null : normPhone(input.phone);
  if (input.noPhone && input.phone?.trim()) throw new UserError('Remove the number, or untick "no phone".');
  if (!input.noPhone && !email && !phone) throw new UserError('Enter a 10-digit phone number or an email, or tick "no phone".');
  if (!input.consent) throw new UserError('Record the person\'s consent first. Joining is optional.');
  if (phone) await assertNumberFree(ctx, staff, phone);
  if (email) await assertEmailFree(ctx, staff, email);
  const releasedOn = parseReleaseDate(ctx, input.releasedOn);
  // Check the visit details before creating anyone, so a typo does not leave half a record.
  const visit = input.appointment ? { startsAt: parseWhen(ctx, input.appointment.when), ...cleanFields(input.appointment) } : null;

  const [created] = await ctx.db.insert(s.people).values({
    orgId: staff.orgId, name, phone, email, status: 'pending', sharedPhone: !!input.sharedPhone, callsOnly: !email && !!input.callsOnly,
    backupContact: input.backupContact?.trim().slice(0, 120) || null, releasedOn, createdAt: ctx.now(),
  }).returning();
  // Someone added by email joins only when they press Join, which also proves the address is theirs.
  const person = email ? created : await activate(ctx, created, `staff:${staff.id}`);
  if (visit) await ctx.db.insert(s.appointments).values({ personId: person.id, ...visit });
  await audit(ctx, staff, 'person.add', person.id);

  // Still inside: nothing is sent until the release date. The scheduler (or "They are out now") starts them.
  if (releasedOn && releasedOn > localDateKey(ctx.now())) {
    await ctx.db.update(s.people).set({ releaseHold: true }).where(eq(s.people.id, person.id));
    await audit(ctx, staff, 'person.hold_until_release', person.id, releasedOn);
    return { ...person, releaseHold: true };
  }

  // The first text doubles as the number check (FR-2). Calls-only people get nothing.
  await sendFirstTexts(ctx, person, !!visit);
  return person;
}

export type PersonChange =
  | { type: 'details'; name: string; notes: string; sharedPhone: boolean; callsOnly: boolean; backupContact: string; releasedOn?: string }
  | { type: 'phone'; phone: string }
  | { type: 'email'; email: string }
  | { type: 'invite' } // send the join email again
  | { type: 'pause' | 'resume' | 'withdraw' };

export async function updatePerson(ctx: Ctx, staff: Staff, id: number, change: PersonChange) {
  const person = await requirePerson(ctx, staff, id);
  if (person.status === 'stopped') throw new UserError('This person texted STOP. Their record cannot be changed.');
  if (person.status === 'closed') throw new UserError('This case is closed. Reopen it to make changes.');
  const set = (values: Partial<typeof s.people.$inferInsert>) => ctx.db.update(s.people).set(values).where(eq(s.people.id, id)).returning();

  switch (change.type) {
    case 'details':
      await set({
        name: cleanName(change.name), notes: change.notes.slice(0, 1000), sharedPhone: change.sharedPhone,
        callsOnly: change.callsOnly, backupContact: change.backupContact.trim().slice(0, 120) || null,
        ...(change.releasedOn === undefined ? {} : { releasedOn: parseReleaseDate(ctx, change.releasedOn) }),
      });
      break;
    case 'phone': {
      const phone = normPhone(change.phone);
      if (!phone) throw new UserError('Enter a 10-digit phone number.');
      await assertNumberFree(ctx, staff, phone, id);
      // The old number stops receiving texts from now on, and an email is no longer needed.
      let [moved] = await set({ phone, email: null });
      // Someone invited by email who has not pressed Join: staff recorded their consent when adding the number.
      if (person.email && moved.status === 'pending') moved = await activate(ctx, moved, `staff:${staff.id}`);
      const org = await orgOf(ctx, staff);
      await sendText(ctx, moved, 'other', T.numberCheck(staffLine(org, ctx.now())));
      break;
    }
    case 'email': {
      if (person.phone) throw new UserError('Email is only for someone with no phone.');
      const email = cleanEmail(change.email);
      await assertEmailFree(ctx, staff, email, id);
      // A new address has to be confirmed again, and links sent to the old one stop working.
      const [moved] = await set({ email, status: 'pending', callsOnly: false, chatState: null, chatData: null });
      await sendText(ctx, moved, 'consent', T.consent(''), { force: true });
      break;
    }
    case 'invite':
      if (!person.email || person.status !== 'pending') throw new UserError('Only someone who has not joined by email can be invited again.');
      await sendText(ctx, person, 'consent', T.consent(''), { force: true });
      break;
    case 'pause':
      if (person.status !== 'active' && person.status !== 'unreachable') throw new UserError('Only an active person can be paused.');
      await set({ status: 'paused', chatState: null, chatData: null });
      break;
    case 'resume':
      if (person.status !== 'paused' && person.status !== 'unreachable') throw new UserError('This person is not paused.');
      await set({ status: 'active', missedReplies: 0 });
      break;
    case 'withdraw':
      await withdraw(ctx, person, `staff:${staff.id}`);
      break;
  }
  await audit(ctx, staff, `person.${change.type}`, id);
}
