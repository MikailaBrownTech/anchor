// AI help for staff. It suggests; a person decides and nothing is sent to anyone by this file.
//
// Privacy rules, kept in one place:
//  - Names, phone numbers, email addresses and web addresses are never sent. Facts go in as counts and dates
//    relative to today ("3 days ago"), and any text a person typed is scrubbed first.
//  - Texts a person sent are never sent on; only what kind of message it was, and when.
//  - Every use is written to the audit log with what it was for, not what was said.
import Anthropic from '@anthropic-ai/sdk';
import { and, eq, gte, like } from 'drizzle-orm';
import * as s from '@/db/schema';
import { localDateKey } from '@/lib/time';
import type { Ctx } from './ctx';
import { audit, getAlert, getPerson, personRecord, UserError, type Staff } from './staff';
import { checkWording, isKey, LIBRARY, MAX_LENGTH, type TemplateKey } from './templates';

export const aiEnabled = () => !!process.env.ANTHROPIC_API_KEY;
const MODEL = process.env.AI_MODEL || 'claude-opus-5-5';
const PER_HOUR = 40; // calls per staff member per hour
const DAY = 86_400_000;

let client: Anthropic | null = null;

/** One question, one answer. Throws a plain-language error if the AI cannot help. */
async function ask(system: string, user: string, maxTokens = 4000): Promise<string> {
  if (!aiEnabled()) throw new UserError('AI help is not turned on. Ask your program manager to add the Anthropic key.');
  client ??= new Anthropic({ timeout: 25_000, maxRetries: 1 });
  try {
    const base = { model: MODEL, max_tokens: maxTokens, system, messages: [{ role: 'user' as const, content: user }], output_config: { effort: 'low' as const } };
    let res: { stop_reason: string | null; content: { type: string; text?: string }[] };
    try {
      // If the request is declined for safety reasons, the API quietly retries it on a fallback model.
      res = await client.beta.messages.create({ ...base, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' } as Anthropic.Beta.MessageCreateParamsNonStreaming);
    } catch (e) {
      // If this account or model does not accept the fallback setting, ask the plain way instead.
      if (!(e instanceof Anthropic.BadRequestError) || !/fallback/i.test(e.message)) throw e;
      res = await client.messages.create(base);
    }
    if (res.stop_reason === 'refusal') throw new UserError('The AI could not help with that one. Please write it yourself.');
    const text = res.content.filter((b) => b.type === 'text').map((b) => b.text ?? '').join('\n').trim();
    if (!text) throw new UserError('The AI did not answer. Try again.');
    return text;
  } catch (e) {
    if (e instanceof UserError) throw e;
    if (e instanceof Anthropic.RateLimitError) throw new UserError('The AI is busy. Try again in a minute.');
    if (e instanceof Anthropic.AuthenticationError) throw new UserError('The AI key is not valid. Ask your program manager to check it.');
    if (e instanceof Anthropic.APIConnectionError) throw new UserError('Could not reach the AI. Try again.');
    console.error('[anchor] AI error:', (e as Error).message);
    throw new UserError('The AI had a problem. Try again, or write it yourself.');
  }
}

/** Removes anything that could identify a person from text before it leaves this system. */
export function scrub(text: string, names: string[] = [], max = 600): string {
  let out = text
    .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '[email]')
    .replace(/https?:\/\/\S+|www\.\S+/gi, '[link]')
    .replace(/\+?\d[\d\s().-]{5,}\d/g, '[number]');
  for (const part of names.flatMap((n) => n.split(/\s+/)).map((p) => p.replace(/[^\p{L}'-]/gu, '')).filter((p) => p.length >= 2)) {
    out = out.replace(new RegExp(`\\b${part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'gi'), '[name]');
  }
  return out.slice(0, max);
}

/** A cap on how often one person can use it, counted from the audit log. */
async function checkLimit(ctx: Ctx, staff: Staff) {
  const since = new Date(ctx.now().getTime() - 3_600_000);
  const rows = await ctx.db.select({ id: s.auditLog.id }).from(s.auditLog)
    .where(and(eq(s.auditLog.staffId, staff.id), like(s.auditLog.action, 'ai.%'), gte(s.auditLog.at, since)));
  if (rows.length >= PER_HOUR) throw new UserError('That is a lot of AI requests for one hour. Try again later.');
}

const ago = (ctx: Ctx, d: Date) => {
  const days = Math.round((ctx.now().getTime() - d.getTime()) / DAY);
  return days === 0 ? 'today' : days > 0 ? `${days} day${days === 1 ? '' : 's'} ago` : `in ${-days} day${days === -1 ? '' : 's'}`;
};

const HOUSE_RULES = `You help case managers at a program that helps people leaving jail reach their first treatment appointment.
Rules: use plain words. Never guess facts that are not given. Give no medical, legal or clinical advice and never diagnose.
You are given no names or phone numbers; do not invent any. If something suggests the person may be in danger, the first step is to follow the program's crisis steps (988 or 911).`;

// ---- 1. Next steps on an alert --------------------------------------------------------------------

export async function suggestNextSteps(ctx: Ctx, staff: Staff, alertId: number): Promise<string[]> {
  await checkLimit(ctx, staff);
  const row = await getAlert(ctx, staff, alertId);
  if (!row) throw new UserError('Alert not found.');
  const { alert, person } = row;
  const record = await personRecord(ctx, staff, person.id);
  const visits = record?.appointments ?? [];
  const next = visits.filter((v) => v.status === 'scheduled' && v.startsAt.getTime() > ctx.now().getTime()).sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime())[0];
  const facts = [
    `Alert type: ${alert.kind}. Reason: ${scrub(alert.reason, [person.name])}`,
    `Raised ${ago(ctx, alert.createdAt)}${alert.afterHours ? ', while staff were closed' : ''}. Status: ${alert.status}.`,
    `Can be texted: ${person.phone ? 'yes' : 'no'}. Has email: ${person.email ? 'yes' : 'no'}. Calls only: ${person.callsOnly ? 'yes' : 'no'}. Shares a phone: ${person.sharedPhone ? 'yes' : 'no'}.`,
    `Joined ${person.activatedAt ? ago(ctx, person.activatedAt) : 'not yet'}. Unanswered texts in a row: ${person.missedReplies}.`,
    `Visits kept: ${visits.filter((v) => v.status === 'kept').length}. Missed: ${visits.filter((v) => v.status === 'missed').length}. Next visit: ${next ? ago(ctx, next.startsAt) : 'none booked'}.`,
  ].join('\n');
  const text = await ask(
    `${HOUSE_RULES}\nGive 2 to 4 practical next steps for the case manager, most important first. Each is one short sentence starting with "- ". No other text.`,
    facts, 2000);
  await audit(ctx, staff, 'ai.next_steps', person.id, `alert ${alertId}`);
  const steps = text.split('\n').map((l) => l.replace(/^[-*•\d.)\s]+/, '').trim()).filter(Boolean).slice(0, 4);
  if (!steps.length) throw new UserError('The AI did not give any steps. Try again.');
  return steps;
}

// ---- 2. A note for closing an alert ---------------------------------------------------------------

export const NOTE_CHOICES = [
  'Called and reached them',
  'Called, no answer',
  'Left a voicemail',
  'Texted them',
  'Arranged a ride',
  'Gave a bus pass',
  'Booked or moved a visit',
  'Confirmed the visit with the provider',
  'Gave them the crisis numbers',
  'Referred to another service',
] as const;

export async function draftCloseNote(ctx: Ctx, staff: Staff, alertId: number, choices: string[], extra: string): Promise<string> {
  await checkLimit(ctx, staff);
  const row = await getAlert(ctx, staff, alertId);
  if (!row) throw new UserError('Alert not found.');
  const picked = choices.filter((c): c is (typeof NOTE_CHOICES)[number] => (NOTE_CHOICES as readonly string[]).includes(c));
  const more = scrub(extra ?? '', [row.person.name]).trim();
  if (!picked.length && !more) throw new UserError('Tick what you did first.');
  const text = await ask(
    `${HOUSE_RULES}\nWrite the note a case manager saves when closing an alert. One or two plain sentences, past tense, no names, no numbers, nothing clinical, under 300 characters. Say only what is listed. Output the note and nothing else.`,
    `Alert type: ${row.alert.kind}.\nWhat was done: ${picked.join('; ') || 'nothing ticked'}.${more ? `\nAlso: ${more}` : ''}`, 1500);
  await audit(ctx, staff, 'ai.close_note', row.person.id, `alert ${alertId}`);
  return scrub(text, [row.person.name]).replace(/^["']|["']$/g, '').slice(0, 480);
}

// ---- 3. Wording for a text message ----------------------------------------------------------------

/** A rewrite of one message that passes the same checks as a typed draft, or an error saying why not. */
export async function suggestWording(ctx: Ctx, staff: Staff, key: string, current: string, instruction: string): Promise<string> {
  await checkLimit(ctx, staff);
  if (!isKey(key)) throw new UserError('Unknown message.');
  const original = LIBRARY[key as TemplateKey].body;
  const wish = scrub(instruction ?? '').trim() || 'Make it clearer and kinder, in plain words.';
  const base = `${HOUSE_RULES}
You rewrite one text message that goes to a person's phone. Others may see the screen, so it must never name a service, a place, jail, treatment or care.
Keep every {placeholder} exactly as written. Keep every reply word (such as YES, HELP, STOP) and every number (such as 911, 988, 211). Do not type web addresses; {link} stands for one. Keep it under ${MAX_LENGTH} characters, on one line. Output only the new message.`;
  let problems: string[] = [];
  let attempt = '';
  for (let i = 0; i < 2; i++) {
    attempt = (await ask(base,
      `Original: ${original}\nCurrent draft: ${scrub(current)}\nWhat to change: ${wish}${problems.length ? `\nYour last try broke these rules, fix them: ${problems.join(' ')}` : ''}`, 2000))
      .replace(/\s*\r?\n\s*/g, ' ').trim();
    problems = checkWording(key as TemplateKey, attempt);
    if (!problems.length) break;
  }
  if (problems.length) throw new UserError(`The AI's try did not meet the rules (${problems.join(' ')}). Edit it by hand.`);
  await audit(ctx, staff, 'ai.wording', null, key);
  return attempt;
}

// ---- 4. A plain summary of a person -----------------------------------------------------------------

export async function summarizePerson(ctx: Ctx, staff: Staff, personId: number): Promise<string> {
  await checkLimit(ctx, staff);
  const person = await getPerson(ctx, staff, personId);
  if (!person) throw new UserError('Person not found.');
  const record = await personRecord(ctx, staff, personId);
  if (!record) throw new UserError('Person not found.');
  const today = localDateKey(ctx.now());
  const visits = record.appointments.map((v) => `${ago(ctx, v.startsAt)}: ${v.kind === 'contact' ? 'time with a case manager' : 'treatment visit'}, ${v.status}${v.missedReason ? ` (${v.missedReason})` : ''}${v.selfReported ? ', self-reported' : ''}`);
  const recent = record.messages.filter((m) => ctx.now().getTime() - m.at.getTime() <= 14 * DAY);
  const lastIn = [...record.messages].reverse().find((m) => m.direction === 'in');
  const facts = [
    `Today is ${today}. Status: ${person.status}. Joined ${person.activatedAt ? ago(ctx, person.activatedAt) : 'not yet'}.`,
    `Visits: ${visits.length ? visits.join(' | ') : 'none'}.`,
    `Open alerts: ${record.alerts.length ? record.alerts.map((a) => `${a.kind} raised ${ago(ctx, a.createdAt)}`).join('; ') : 'none'}.`,
    `Last 14 days: ${recent.filter((m) => m.direction === 'out').length} messages sent to them, ${recent.filter((m) => m.direction === 'in').length} replies. Last reply: ${lastIn ? ago(ctx, lastIn.at) : 'never'}.`,
    `Contact: ${person.phone ? 'texts' : person.email ? 'email' : 'none'}${person.callsOnly ? ', calls only' : ''}. Unanswered texts in a row: ${person.missedReplies}.`,
  ].join('\n');
  const text = await ask(
    `${HOUSE_RULES}\nSummarize where this person is in the program, in 3 to 5 short sentences for a case manager who has not seen them before. Then one sentence starting "Worth considering:" with a single next step. Refer to them as "this person".`,
    facts, 2500);
  await audit(ctx, staff, 'ai.summary', personId);
  return scrub(text, [person.name], 1500);
}
