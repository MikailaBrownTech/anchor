// Email for people with no phone. Same privacy rule as texts: no names, addresses, provider names, visit
// types or anything about health or the justice system, in the subject or the body. Replies are not read;
// each email carries one signed link to a page with buttons (see email-actions.ts).
import { createHmac, timingSafeEqual } from 'node:crypto';
import { eq } from 'drizzle-orm';
import * as s from '@/db/schema';
import type { Ctx } from './ctx';
import { HELP_24_7, type Message, type TemplateKey } from './templates';

type Person = typeof s.people.$inferSelect;

export const EMAIL_LINK_DAYS = 14;
export const SUBJECT = 'Your next step';

// Texts not listed here are not emailed: they answer a typed reply, or the web page shows the answer itself.
export const EMAIL_WORDING: Partial<Record<TemplateKey, (vars: Record<string, string>) => string>> = {
  consent: () => 'You are invited to get updates about your next visit. Joining is optional. Open the link below to join, or to say this is not for you.',
  welcome_new: () => 'You are signed up. Our team will be in touch to set a time.',
  appointment: (v) => `Your next visit: ${v.when}.`,
  changed: (v) => `Your visit changed. New time: ${v.when}.`,
  cancelled: () => 'Your visit was cancelled. Our team can help you set a new time.',
  remind_tomorrow: (v) => `Reminder: your next visit is tomorrow, ${v.when}.`,
  remind_tomorrow_ride: (v) => `Reminder: your next visit is tomorrow, ${v.when}. Need a ride? Open the link below and ask for one.`,
  remind_today: (v) => `Reminder: your next visit is today, ${v.when}.`,
  remind_call: (v) => `Reminder: our team will call you ${v.when}.`,
  ask_attendance: (v) => `Did you make it to your visit on ${v.when}? Open the link below to answer.`,
  check_in: () => 'Checking in. How are things going? Open the link below to answer.',
  ride_pass: () => 'Good news: a bus pass is arranged for your visit.',
  ride_arranged: () => 'Good news: a ride is arranged for your visit.',
  missed_follow_up: (v) => `We missed you at your visit on ${v.when}. Open the link below to ask for help setting a new time.`,
  tried_reaching: () => 'We tried to reach you. Open the link below and ask for help, and a person will contact you.',
};

export function emailText(message: string, link: string) {
  return [
    message,
    `Open this link to answer, see your plan, ask for help or stop these emails:\n${link}`,
    `Email is not for emergencies, and this is not a crisis service. ${HELP_24_7}`,
  ].join('\n\n');
}

// ---- Links -----------------------------------------------------------------------------------------

// The signature covers the address, so links sent to an old or wrong address stop working when it changes.
const sign = (secret: string, data: string, email: string) =>
  createHmac('sha256', secret).update(`email:${data}:${email}`).digest('base64url');

export function makeEmailToken(ctx: Pick<Ctx, 'now' | 'secret'>, person: { id: number; email: string }): string {
  const exp = ctx.now().getTime() + EMAIL_LINK_DAYS * 86_400_000;
  const data = Buffer.from(`${person.id}.${exp}`).toString('base64url');
  return `${data}.${sign(ctx.secret, data, person.email)}`;
}

/** The person the link was sent to, or null if it is forged, expired or the address has since changed. */
export async function readEmailToken(ctx: Ctx, token: string): Promise<(Person & { email: string }) | null> {
  const [data, mac] = String(token ?? '').split('.');
  if (!data || !mac) return null;
  const [id, exp] = Buffer.from(data, 'base64url').toString().split('.').map(Number);
  if (!Number.isInteger(id) || id <= 0 || id > 2_147_483_647 || !exp || ctx.now().getTime() > exp) return null;
  const [person] = await ctx.db.select().from(s.people).where(eq(s.people.id, id));
  if (!person?.email) return null;
  const want = Buffer.from(sign(ctx.secret, data, person.email));
  const got = Buffer.from(mac);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  return { ...person, email: person.email };
}

// ---- Sending ---------------------------------------------------------------------------------------

/** Only sendText calls this, after it has checked that the person may be contacted. */
export async function sendEmail(ctx: Ctx, person: Person & { email: string }, kind: string, message: Message) {
  const wording = EMAIL_WORDING[message.key];
  if (!wording) return null;
  const body = emailText(wording(message.vars), `${ctx.baseUrl}/e/${makeEmailToken(ctx, person)}`);
  const res = await ctx.email.send(person.email, SUBJECT, body);
  await ctx.db.insert(s.messages).values({
    personId: person.id, channel: 'email', email: person.email, direction: 'out', kind, body, status: res.status, at: ctx.now(),
  });
  return res;
}
