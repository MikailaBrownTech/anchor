// Message library (FR-36, NFR-15). Each organization can reword a text without code changes. A new wording
// is a draft until a program manager approves it. Checks stop an edit from removing safety numbers, reply
// words or links, or from naming care or the justice system (FR-37).
import { and, desc, eq } from 'drizzle-orm';
import * as s from '@/db/schema';
import { audit, canManage, UserError, type Staff } from './common';
import type { Ctx } from './ctx';

export const WORDING_VERSION = 'v1-draft-needs-legal-review';
export const EMERGENCY = 'Emergency: 911. Crisis help: 988.';
// 988 is the national crisis line (call, chat or text); FrontLine Service is Cuyahoga County's 24/7 crisis
// provider. 211 is a 24/7 resource line, not a crisis line.
export const HELP_24_7 =
  'Emergency: 911. Crisis, any hour: call, chat or text 988 (FrontLine Service). Resources, any hour: call 211.';

const entry = (label: string, body: string) => ({ label, body });

/** Built-in wording. Words in {braces} are filled in when the text is sent. */
export const LIBRARY = {
  consent: entry('Join request (first text)', 'Reply YES to join. We will text you the time of your next visit and help you get there. Joining is optional. This is not a crisis service. {staff_status} {crisis_full} Text STOP to quit.'),
  already_asked: entry('Join reminder', 'You already asked to join. Reply YES to join, or STOP to quit. Joining is optional.'),
  pending_unclear: entry('Not understood, before joining', 'We did not understand that. Reply YES to join, or STOP to quit. Joining is optional.'),
  pending_help: entry('Help, before joining', 'Reply YES to join, or STOP to quit. {crisis_full}'),
  unenrolled: entry('Reply to someone not enrolled', 'We did not understand that. To join, text START. {crisis_full}'),
  ask_name: entry('Name question', 'Thanks, you are in. What are your first and last name? Reply HELP to talk to a person.'),
  ask_name_again: entry('Name question, repeated', 'Please reply with your first and last name, like Jordan Smith. Reply HELP to talk to a person.'),
  ask_need: entry('What they need first', 'What do you need first? Reply 1 for counseling, 2 for mental health support, or 3 for both. Reply HELP to talk to a person.'),
  ask_need_again: entry('What they need first, repeated', 'We did not understand that. Reply 1 for counseling, 2 for mental health support, or 3 for both. Reply HELP to talk to a person.'),
  ask_shared: entry('Shared phone question', 'Thanks. One question first: do other people use this phone? Reply 1 if only you, or 2 if it is shared. Reply HELP to talk to a person.'),
  ask_shared_again: entry('Shared phone question, repeated', 'We did not understand that. Reply 1 if only you use this phone, or 2 if it is shared. Reply HELP to talk to a person.'),
  ask_contact: entry('Texts or calls question', 'OK. Our texts show only times and links. Reply 1 to keep getting texts, or 2 for phone calls only. Reply STOP to end all messages.'),
  ask_contact_again: entry('Texts or calls question, repeated', 'We did not understand that. Reply 1 to keep getting texts, or 2 for phone calls only. Reply STOP to end all messages.'),
  calls_only: entry('Calls only confirmation', 'OK. We will not send you updates by text. {contact_line} {crisis_full}'),
  welcome_visit: entry('Welcome, visit already set', 'You are signed up. Your next visit is in the next text. Need a bed or food tonight? Call 211 any hour and say you were just released. Reply RESOURCES for local help. Reply HELP to talk to a person, or RIDE for a ride. {staff_status} {emergency} Your plan: {link}'),
  welcome_new: entry('Welcome, no visit yet', 'You are signed up. Need a bed or food tonight? Call 211 any hour and say you were just released. Reply RESOURCES for local help. Reply HELP to talk to a person. {staff_status} {emergency} Your plan: {link}'),
  ask_mode: entry('Phone call or visit question', 'Next step: talk with our team. Reply PHONE for a phone call, or VISIT to come in. Reply HELP to talk to a person.'),
  ask_mode_again: entry('Phone call or visit, repeated', 'We did not understand that. Reply PHONE for a phone call, or VISIT to come in. Reply HELP to talk to a person.'),
  pick_time: entry('Offer of times', '{retry_note}Pick a time for {what}: {times}. {reply_instruction}. Reply HELP to talk to a person.'),
  pick_again: entry('Time choice not understood', 'We did not understand that. {reply_instruction} to pick a time. Reply HELP to talk to a person.'),
  booked_phone: entry('Booked: phone call', 'Booked: our team will call you {when} at this number. Your plan: {link} Reply HELP to talk to a person.'),
  booked_visit: entry('Booked: visit', 'Booked: come in {when}. Address and directions: {link} Reply RIDE for a ride, or HELP to talk to a person.'),
  no_slots: entry('No open times', 'No times are open right now. {contact_line} Reply HELP to talk to a person.'),
  appointment: entry('Next visit', 'Your next visit: {when}. Details: {link} Reply YES to confirm, RIDE for a ride, or HELP to talk to a person. {emergency}'),
  changed: entry('Visit changed', 'Your visit changed. New time: {when}. Details: {link} Reply YES to confirm, or HELP to talk to a person.'),
  cancelled: entry('Visit cancelled', 'Your visit was cancelled. {contact_line} Reply HELP to talk to a person. Your plan: {link}'),
  remind_tomorrow: entry('Reminder: day before', 'Reminder: your next visit is tomorrow, {when}. Details: {link} Reply YES to confirm, RIDE for a ride, or HELP to talk to a person. {emergency}'),
  remind_tomorrow_ride: entry('Reminder: day before, ride offered', 'Reminder: your next visit is tomorrow, {when}. Need a ride? Reply RIDE and we will help. Details: {link} Reply YES to confirm, or HELP to talk to a person. {emergency}'),
  remind_today: entry('Reminder: same day', 'Reminder: your next visit is today, {when}. Details: {link} Reply RIDE for a ride, or HELP to talk to a person. {emergency}'),
  remind_call: entry('Reminder: phone call', 'Reminder: our team will call you {when} at this number. Reply HELP to talk to a person. {emergency}'),
  ask_attendance: entry('After a visit: did you make it', 'Did you make it to your visit on {when}? Reply YES or NO. Reply HELP to talk to a person. Text STOP to quit.'),
  attended: entry('Reply: made it', 'Glad you made it. Reply HELP any time to talk to a person.'),
  not_attended: entry('Reply: did not make it', 'Thanks for telling us. We can help you set a new time. {contact_line} {emergency}'),
  check_in: entry('Weekly check-in', 'Checking in. How are things going? Reply 1 if OK, 2 if it is hard, or 3 if you need help now. Reply HELP to talk to a person. {emergency} Text STOP to quit.'),
  day_after: entry('The day after joining: where to sleep and eat', 'One day out. No place to sleep, or nothing to eat? Call 211 any hour and say you were just released. Reply RESOURCES for local help, RIDE for a ride, or HELP to talk to a person. {emergency}'),
  check_in_first: entry('First check-in, two days after joining', 'Checking in. How are you doing? Reply 1 if okay, 2 if struggling, or 3 if you need help now. No place to sleep or eat? Call 211 any hour and say you were just released. Reply HELP to talk to a person. {emergency}'),
  check_in_help: entry('Reply to check-in 2 or 3', 'Thanks for telling us. A person will follow up. {contact_line} Need a bed or food right now? Call 211 any hour and say you were just released. More local help: {link} {crisis_full}'),
  ride_pass: entry('Ride: bus pass arranged', 'Good news: a bus pass is arranged for your visit. Reply HELP to talk to a person.'),
  ride_arranged: entry('Ride: ride arranged', 'Good news: a ride is arranged for your visit. Reply HELP to talk to a person.'),
  tried_reaching: entry('We tried to reach you', 'We tried to reach you. Reply HELP and a person will contact you. {emergency}'),
  missed_follow_up: entry('After a missed visit: set a new time', 'We missed you at your visit on {when}. It happens. Reply PHONE for a call to set a new time, or VISIT to come in. Reply RIDE if you need a ride, or HELP to talk to a person. {emergency}'),
  confirmed: entry('Reply to YES', 'Thanks. See you then. Reply HELP if that changes.'),
  no: entry('Reply to NO', 'OK. {contact_line} {call_phone}{crisis_full}'),
  help: entry('Reply to HELP', 'We got your message. {contact_line} {call_phone}{resources_line}{crisis_full}'),
  ride: entry('Reply to RIDE', 'Got it. {contact_line} {emergency}'),
  good: entry('Reply to check-in 1', 'Glad to hear it. Reply HELP any time.'),
  thanks: entry('Reply to thanks', 'You are welcome. Reply HELP any time to talk to a person.'),
  resources: entry('Reply to RESOURCES: the bulletin', 'Need a bed, food or a ride? Call 211 any hour and say you were just released. Local help kept up to date by our team: {link} Reply HELP to talk to a person. {emergency}'),
  unrecognized: entry('Not understood', 'We did not understand that. Reply YES, NO, HELP, CALL ME or RIDE. Text STOP to quit. {crisis_full}'),
  unclear_again: entry('Not understood twice', 'We still could not understand. A person will read your messages. {contact_line} {crisis_full}'),
  number_check: entry('Number test', 'Test message to check your number. {staff_status} Text STOP to quit. {emergency}'),
};

export type TemplateKey = keyof typeof LIBRARY;
export type Message = { key: TemplateKey; vars: Record<string, string> };
export const MAX_LENGTH = 480;

export const isKey = (k: string): k is TemplateKey => Object.hasOwn(LIBRARY, k);

export function fill(body: string, vars: Record<string, string>): string {
  const all: Record<string, string> = { ...vars, crisis_full: HELP_24_7, emergency: EMERGENCY };
  return body.replace(/\{(\w+)\}/g, (_, name: string) => all[name] ?? '');
}

const placeholders = (body: string) => [...new Set(body.match(/\{\w+\}/g) ?? [])];
// Reply words and numbers that the built-in wording relies on. An edit must keep them.
export const REQUIRED_WORDS = /\b(YES|NO|HELP|STOP|START|RIDE|CALL ME|PHONE|VISIT|911|988|211|1|2)\b/g;
const REQUIRED_PHRASES: Partial<Record<TemplateKey, string[]>> = { consent: ['optional', 'not a crisis service'] };
export const BANNED =
  /\b(treatment|clinic|program|recovery|rehab|intake|medication|methadone|suboxone|addiction|substance|opioid|drug|alcohol|mental health|counsell?ing|therapy|jail|prison|probation|parole|court|release|inmate|offender)s?\b/i;

/** Everything wrong with a proposed wording. An empty list means it may be saved. */
export function checkWording(key: TemplateKey, body: string): string[] {
  const problems: string[] = [];
  const original = LIBRARY[key].body;
  if (!body.trim()) return ['Write the message.'];
  if (body.length > MAX_LENGTH) problems.push(`Keep it under ${MAX_LENGTH} characters.`);
  const needed = placeholders(original);
  const used = placeholders(body);
  for (const p of needed) if (!used.includes(p)) problems.push(`Keep ${p}.`);
  for (const p of used) if (!needed.includes(p)) problems.push(`${p} cannot be used in this message.`);
  if (/[{}]/.test(body.replace(/\{\w+\}/g, ''))) problems.push('Check the { } brackets.');
  for (const word of new Set(original.match(REQUIRED_WORDS) ?? [])) {
    if (!new RegExp(`\\b${word}\\b`).test(body)) problems.push(`Keep the word or number ${word}.`);
  }
  for (const phrase of REQUIRED_PHRASES[key] ?? []) {
    if (!body.toLowerCase().includes(phrase)) problems.push(`Keep the words "${phrase}".`);
  }
  const banned = body.replace(/\{\w+\}/g, '').match(BANNED);
  if (banned) problems.push(`Do not mention "${banned[0]}". Others may see the phone.`);
  if (/https?:|www\./i.test(body)) problems.push('Do not type web addresses. Use {link} where the message has one.');
  return problems;
}

async function approvedRow(ctx: Ctx, orgId: number, key: TemplateKey) {
  const [row] = await ctx.db.select().from(s.messageTemplates).where(and(
    eq(s.messageTemplates.orgId, orgId), eq(s.messageTemplates.key, key), eq(s.messageTemplates.status, 'approved')));
  return row ?? null;
}

/** The text to send: the organization's approved wording if it still passes the checks, else the built-in. */
export async function renderFor(ctx: Ctx, orgId: number, message: Message): Promise<string> {
  const row = await approvedRow(ctx, orgId, message.key);
  const body = row && checkWording(message.key, row.body).length === 0 ? row.body : LIBRARY[message.key].body;
  return fill(body, message.vars);
}

/** Which consent wording an organization is using, stored with each consent (FR-34). */
export async function consentVersion(ctx: Ctx, orgId: number): Promise<string> {
  const row = await approvedRow(ctx, orgId, 'consent');
  return row ? `consent-v${row.version}` : WORDING_VERSION;
}

// ---- Staff operations ---------------------------------------------------------------------------

export async function listTemplates(ctx: Ctx, staff: Staff) {
  const found = await ctx.db.select({ template: s.messageTemplates, by: s.staff.name }).from(s.messageTemplates)
    .leftJoin(s.staff, eq(s.staff.id, s.messageTemplates.createdBy))
    .where(eq(s.messageTemplates.orgId, staff.orgId)).orderBy(desc(s.messageTemplates.version));
  const rows = found.map((r) => ({ ...r.template, by: r.by }));
  return (Object.keys(LIBRARY) as TemplateKey[]).map((key) => {
    const versions = rows.filter((r) => r.key === key);
    const approved = versions.find((r) => r.status === 'approved') ?? null;
    return { key, label: LIBRARY[key].label, builtIn: LIBRARY[key].body, approved, drafts: versions.filter((r) => r.status === 'draft'), versions };
  });
}

async function insertVersion(ctx: Ctx, staff: Staff, key: TemplateKey, body: string) {
  const [last] = await ctx.db.select({ version: s.messageTemplates.version }).from(s.messageTemplates)
    .where(and(eq(s.messageTemplates.orgId, staff.orgId), eq(s.messageTemplates.key, key)))
    .orderBy(desc(s.messageTemplates.version)).limit(1);
  const [row] = await ctx.db.insert(s.messageTemplates).values({
    orgId: staff.orgId, key, version: (last?.version ?? 0) + 1, body, status: 'draft', createdBy: staff.id, createdAt: ctx.now(),
  }).returning();
  return row;
}

export async function saveDraft(ctx: Ctx, staff: Staff, key: string, body: string) {
  if (!isKey(key)) throw new UserError('Unknown message.');
  const clean = body.replace(/\s*\r?\n\s*/g, ' ').trim();
  const problems = checkWording(key, clean);
  if (problems.length) throw new UserError(problems.join(' '));
  const row = await insertVersion(ctx, staff, key, clean);
  await audit(ctx, staff, 'template.draft', null, `${key} v${row.version}`);
  return row;
}

export async function approveTemplate(ctx: Ctx, staff: Staff, id: number) {
  if (!canManage(staff)) throw new UserError('Only a program manager can approve wording.');
  const [row] = await ctx.db.select().from(s.messageTemplates)
    .where(and(eq(s.messageTemplates.id, id), eq(s.messageTemplates.orgId, staff.orgId)));
  if (!row || !isKey(row.key)) throw new UserError('Draft not found.');
  if (row.status !== 'draft') throw new UserError('That version is not waiting for approval.');
  const problems = checkWording(row.key, row.body);
  if (problems.length) throw new UserError(problems.join(' '));
  await ctx.db.transaction(async (tx) => {
    await tx.update(s.messageTemplates).set({ status: 'retired' }).where(and(
      eq(s.messageTemplates.orgId, staff.orgId), eq(s.messageTemplates.key, row.key), eq(s.messageTemplates.status, 'approved')));
    await tx.update(s.messageTemplates).set({ status: 'approved', approvedBy: staff.id, approvedAt: ctx.now() })
      .where(eq(s.messageTemplates.id, id));
  });
  await audit(ctx, staff, 'template.approve', null, `${row.key} v${row.version}`);
}

/** Records a program manager's approval of the built-in wording as it stands. */
export async function approveBuiltIn(ctx: Ctx, staff: Staff, key: string) {
  if (!canManage(staff)) throw new UserError('Only a program manager can approve wording.');
  if (!isKey(key)) throw new UserError('Unknown message.');
  const row = await insertVersion(ctx, staff, key, LIBRARY[key].body);
  await approveTemplate(ctx, staff, row.id);
}
