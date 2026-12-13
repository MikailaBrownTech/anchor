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
import { isDemo } from './common';
import type { Ctx } from './ctx';
import { isCloseReason } from './close-case';
import { patternData } from './patterns';
import { REPLY_KEYS, type ReplyKey } from './replies';
import { listProviders } from './providers';
import { audit, canManage, getAlert, getPerson, listAlerts, personRecord, UserError, type Staff } from './staff';
import { weeklySummary } from './summary';
import { checkWording, fill, isKey, LIBRARY, MAX_LENGTH, type TemplateKey } from './templates';

export const aiEnabled = () => !!process.env.ANTHROPIC_API_KEY || !!stand;
const MODEL = process.env.AI_MODEL || 'claude-opus-5-5';
const PER_HOUR = 60; // calls per staff member per hour
const DAY = 86_400_000;

let client: Anthropic | null = null;

/** For tests only: answers every question with this function instead of calling the AI. Pass null to go back. */
type AskFn = (system: string, user: string) => Promise<string> | string;
let stand: AskFn | null = null;
export const setAiForTests = (fn: AskFn | null) => { stand = fn; };

/** One question, one answer. Throws a plain-language error if the AI cannot help. */
async function ask(system: string, user: string, maxTokens = 4000): Promise<string> {
  if (stand) return await stand(system, user);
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

export const DEMO_AI_PER_DAY = 5; // for the public demo account, shared by everyone using it

/** A cap on how often one person can use it, counted from the audit log. */
async function checkLimit(ctx: Ctx, staff: Staff) {
  if (isDemo(staff)) {
    // Recorded before the AI is asked, so failed tries and many clicks at once still count.
    await audit(ctx, staff, 'demo.ai');
    const used = await ctx.db.select({ id: s.auditLog.id }).from(s.auditLog)
      .where(and(eq(s.auditLog.staffId, staff.id), eq(s.auditLog.action, 'demo.ai'), gte(s.auditLog.at, new Date(ctx.now().getTime() - DAY))));
    if (used.length > DEMO_AI_PER_DAY) throw new UserError('The demo account has used its AI requests for today.');
    return;
  }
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

/** Reads lines like "A3: reason" (or "P2: reason"). Lines that are unreadable, out of range or repeated are dropped. */
export function parseIndexed(text: string, letter: string, count: number): { index: number; reason: string }[] {
  const seen = new Set<number>();
  const out: { index: number; reason: string }[] = [];
  const pattern = new RegExp('^' + letter + '(\\d+):\\s*(.+)$', 'i');
  for (const line of text.split('\n')) {
    const m = pattern.exec(line.trim());
    if (!m) continue;
    const n = Number(m[1]);
    if (!Number.isInteger(n) || n < 1 || n > count || seen.has(n)) continue;
    seen.add(n);
    out.push({ index: n - 1, reason: scrub(m[2], [], 160) });
  }
  return out;
}

/** Reads "- the step || action" lines. An action that is not on the list becomes no action at all. */
export function parseNextSteps(text: string, personName: string): NextStep[] {
  return text.split('\n')
    .map((l) => l.replace(/^[-*•\d.)\s]+/, '').trim())
    .filter(Boolean)
    .slice(0, 4)
    .map((l) => {
      const [step, act] = l.split('||').map((x) => x.trim());
      return { text: scrub(step ?? '', [personName], 300), action: ACTIONS[(act ?? 'none').toLowerCase()] ?? null };
    })
    .filter((s2) => s2.text);
}

// ---- 1. Next steps on an alert --------------------------------------------------------------------

/** What pressing "do it" on a step does. Only these, so the AI can suggest but never do anything else. */
export type StepAction = { kind: 'note' | 'text' | 'followup' | 'visit'; key?: ReplyKey; label: string };
export type NextStep = { text: string; action: StepAction | null };

const ACTIONS: Record<string, StepAction> = {
  note: { kind: 'note', label: 'Save as a note' },
  'text:help': { kind: 'text', key: 'help', label: 'Send the help reply (texts them)' },
  'text:ride': { kind: 'text', key: 'ride', label: 'Send the ride reply (texts them)' },
  'text:tried_reaching': { kind: 'text', key: 'tried_reaching', label: 'Send "we tried to reach you" (texts them)' },
  'text:thanks': { kind: 'text', key: 'thanks', label: 'Send a thank-you reply (texts them)' },
  followup: { kind: 'followup', label: 'Set follow-up for the next weekday, 10 AM' },
  visit: { kind: 'visit', label: 'Open the visit booking form' },
};

export async function suggestNextSteps(ctx: Ctx, staff: Staff, alertId: number): Promise<{ personId: number; steps: NextStep[] }> {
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
    `${HOUSE_RULES}\nGive 2 to 4 practical next steps for the case manager, most important first. Output one per line, exactly like "- the step || action". The action is what a button could do for that step, and must be one of: note (save the step as a note), text:help, text:ride, text:tried_reaching, text:thanks (send that approved reply to the person), followup (move the follow-up time to the next weekday morning), visit (open the form to book a visit), or none. Use none when no button fits, such as making a phone call. No other text.`,
    facts, 2500);
  await audit(ctx, staff, 'ai.next_steps', person.id, `alert ${alertId}`);
  const steps = parseNextSteps(text, person.name);
  if (!steps.length) throw new UserError('The AI did not give any steps. Try again.');
  return { personId: person.id, steps };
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

// ---- 5. Which alerts first ------------------------------------------------------------------------------

export type Ranked = { alertId: number; personName: string; kind: string; reason: string };

/** Puts the open alerts in the order a case manager should take them, with a short reason for each. */
export async function triageAlerts(ctx: Ctx, staff: Staff): Promise<Ranked[]> {
  await checkLimit(ctx, staff);
  const alerts = (await listAlerts(ctx, staff)).slice(0, 25);
  if (alerts.length < 2) throw new UserError('There are not enough open alerts to rank.');
  const people = await ctx.db.select().from(s.people).where(eq(s.people.orgId, staff.orgId));
  const visits = await ctx.db.select({ visit: s.appointments }).from(s.appointments)
    .innerJoin(s.people, eq(s.people.id, s.appointments.personId)).where(eq(s.people.orgId, staff.orgId));
  const now = ctx.now().getTime();
  const lines = alerts.map((a, i) => {
    const person = people.find((p) => p.id === a.alert.personId);
    const mine = visits.filter((v) => v.visit.personId === a.alert.personId).map((v) => v.visit);
    const next = mine.filter((v) => v.status === 'scheduled' && v.startsAt.getTime() > now).sort((x, y) => x.startsAt.getTime() - y.startsAt.getTime())[0];
    return `A${i + 1}: type ${a.alert.kind}; priority ${a.priority}; raised ${ago(ctx, a.alert.createdAt)}${a.alert.afterHours ? ' after hours' : ''}; ${a.alert.escalated ? 'escalated; ' : ''}${a.alert.dueAt && a.alert.dueAt.getTime() < now ? 'overdue; ' : ''}${a.alert.ownerId ? 'has an owner' : 'no owner'}; visits kept ${mine.filter((v) => v.status === 'kept').length}, missed ${mine.filter((v) => v.status === 'missed').length}; next visit ${next ? ago(ctx, next.startsAt) : 'none'}; unanswered texts in a row ${person?.missedReplies ?? 0}`;
  });
  const text = await ask(
    `${HOUSE_RULES}\nRank these open alerts by who most needs a case manager's attention first. A high-priority help request, an escalation, an alert past due, a visit very soon with a problem, or a person with several misses should come first. Output up to 10 lines, most urgent first, each exactly like "A3: reason" with a reason of 12 words or fewer. No other text.`,
    lines.join('\n'), 3000);
  const out: Ranked[] = parseIndexed(text, 'A', alerts.length).slice(0, 10).map((r) => {
    const a = alerts[r.index];
    return { alertId: a.alert.id, personName: a.personName, kind: a.alert.kind, reason: r.reason };
  });
  if (!out.length) throw new UserError('The AI did not give a ranking. Try again.');
  await audit(ctx, staff, 'ai.triage', null, `${alerts.length} alerts`);
  return out;
}

// ---- 6. Who should take a person ------------------------------------------------------------------------

export async function suggestCaseManager(ctx: Ctx, staff: Staff, personId: number): Promise<{ staffId: number; name: string; reason: string }> {
  if (!canManage(staff)) throw new UserError('Only a program manager can do this.');
  await checkLimit(ctx, staff);
  const person = await getPerson(ctx, staff, personId);
  if (!person) throw new UserError('Person not found.');
  const team = await ctx.db.select().from(s.staff).where(and(eq(s.staff.orgId, staff.orgId), eq(s.staff.role, 'case_manager')));
  if (team.length < 2) throw new UserError('There needs to be at least two case managers to compare.');
  const people = await ctx.db.select().from(s.people).where(eq(s.people.orgId, staff.orgId));
  const alerts = (await ctx.db.select().from(s.alerts).where(eq(s.alerts.orgId, staff.orgId))).filter((a) => a.status !== 'closed');
  const now = ctx.now().getTime();
  const record = await personRecord(ctx, staff, personId);
  const lines = team.map((m, i) => `Case manager ${i + 1}: ${people.filter((p) => p.caseManagerId === m.id && p.status !== 'stopped' && p.status !== 'closed').length} people, ${alerts.filter((a) => a.ownerId === m.id).length} open alerts, ${alerts.filter((a) => a.ownerId === m.id && a.dueAt && a.dueAt.getTime() < now).length} overdue`);
  const visits = record?.appointments ?? [];
  const facts = `This person: ${record?.alerts.length ?? 0} open alerts, visits missed ${visits.filter((v) => v.status === 'missed').length}, next visit ${visits.find((v) => v.status === 'scheduled' && v.startsAt.getTime() > now) ? 'booked' : 'none'}. Currently ${person.caseManagerId ? 'has' : 'has no'} case manager.`;
  const text = await ask(
    `${HOUSE_RULES}\nPick which case manager should take this person, favoring a balanced workload and fewer overdue alerts. Reply with one line exactly like "Case manager 2: reason" (reason 15 words or fewer).`,
    `${lines.join('\n')}\n${facts}`, 1500);
  const m = /Case manager (\d+):\s*(.+)/i.exec(text);
  const pick = m ? team[Number(m[1]) - 1] : undefined;
  if (!m || !pick) throw new UserError('The AI did not pick anyone. Try again.');
  await audit(ctx, staff, 'ai.case_manager', personId);
  return { staffId: pick.id, name: pick.name, reason: scrub(m[2], [], 200) };
}

// ---- 7. Providers that might fit --------------------------------------------------------------------------

export async function suggestProviders(ctx: Ctx, staff: Staff, personId: number): Promise<{ providerId: number; name: string; reason: string }[]> {
  await checkLimit(ctx, staff);
  const person = await getPerson(ctx, staff, personId);
  if (!person) throw new UserError('Person not found.');
  const providers = await listProviders(ctx, staff);
  if (providers.length < 2) throw new UserError('Save at least two providers first.');
  const record = await personRecord(ctx, staff, personId);
  const visits = record?.appointments ?? [];
  const reasons = new Map<string, number>();
  for (const v of visits) if (v.status === 'missed') reasons.set(v.missedReason ?? 'not recorded', (reasons.get(v.missedReason ?? 'not recorded') ?? 0) + 1);
  const used = [...new Set(visits.filter((v) => v.kind === 'treatment').map((v) => v.provider))];
  const lines = providers.map((p, i) => `P${i + 1}: ${p.name}; usual visit: ${p.type}; address: ${p.place}`);
  const facts = [
    `Visits kept ${visits.filter((v) => v.status === 'kept').length}, missed ${visits.filter((v) => v.status === 'missed').length}.`,
    `Reasons for missed visits: ${[...reasons].map(([r, n]) => `${r} x${n}`).join(', ') || 'none'}.`,
    `Already seen at: ${used.join('; ') || 'nowhere yet'}.`,
    'The person has no car unless the reasons above say otherwise; closeness and bus access matter.',
  ].join('\n');
  const text = await ask(
    `${HOUSE_RULES}\nFrom ONLY the providers listed, suggest up to 3 that may suit this person, best first. Use only what is given: the type of visit, the address area, and the person's history. Say so if it is a guess. Output lines exactly like "P2: reason" (12 words or fewer). No other text.`,
    `Providers:\n${lines.join('\n')}\n\n${facts}`, 2500);
  const out = parseIndexed(text, 'P', providers.length).map((r) => ({ providerId: providers[r.index].id, name: providers[r.index].name, reason: r.reason }));
  if (!out.length) throw new UserError('The AI did not suggest a provider. Try again.');
  await audit(ctx, staff, 'ai.providers', personId);
  return out.slice(0, 3);
}

// ---- 8. Which approved reply to use ---------------------------------------------------------------------

/** Replies staff may choose from. Each is existing approved wording; nothing is made up. */
const REPLIES: TemplateKey[] = [...REPLY_KEYS];

export async function suggestReply(ctx: Ctx, staff: Staff, alertId: number): Promise<{ key: string; label: string; sample: string; reason: string }> {
  await checkLimit(ctx, staff);
  const row = await getAlert(ctx, staff, alertId);
  if (!row) throw new UserError('Alert not found.');
  const record = await personRecord(ctx, staff, row.person.id);
  const last = [...(record?.messages ?? [])].reverse().find((m) => m.direction === 'in');
  // The person's own last message, with names, numbers, emails and links removed, is the only text of theirs that is sent.
  const said = last ? scrub(last.body, [row.person.name], 200) : '(no message)';
  const text = await ask(
    `${HOUSE_RULES}\nChoose which ONE approved reply best fits what the person last wrote and why the alert was raised. Options: ${REPLIES.map((k) => `${k} (${LIBRARY[k].label})`).join('; ')}. Output exactly one line: "key: reason" with the key from the list and a reason of 12 words or fewer.`,
    `Alert type: ${row.alert.kind}. Reason: ${scrub(row.alert.reason, [row.person.name])}\nTheir last message: ${said}`, 1500);
  const m = /^(\w+):\s*(.+)$/m.exec(text.trim());
  const key = m && (REPLIES as string[]).includes(m[1]) ? (m[1] as TemplateKey) : null;
  if (!m || !key) throw new UserError('The AI did not pick a reply. Choose one yourself.');
  await audit(ctx, staff, 'ai.reply', row.person.id, `alert ${alertId}`);
  const sample = fill(LIBRARY[key].body, { contact_line: 'A person will contact you soon.', call_phone: '', when: '[time]', link: '[link]' });
  return { key, label: LIBRARY[key].label, sample, reason: scrub(m[2], [], 160) };
}

// ---- 9. Hand-off note -------------------------------------------------------------------------------------

export async function handoffNote(ctx: Ctx, staff: Staff, personId: number): Promise<string> {
  await checkLimit(ctx, staff);
  const person = await getPerson(ctx, staff, personId);
  const record = await personRecord(ctx, staff, personId);
  if (!person || !record) throw new UserError('Person not found.');
  const visits = record.appointments.map((v) => `${ago(ctx, v.startsAt)}: ${v.kind === 'contact' ? 'time with a case manager' : 'treatment visit'}, ${v.status}${v.missedReason ? ` (${v.missedReason})` : ''}`);
  const facts = [
    `Status ${person.status}. Joined ${person.activatedAt ? ago(ctx, person.activatedAt) : 'not yet'}.`,
    `Visits: ${visits.join(' | ') || 'none'}.`,
    `Open alerts: ${record.alerts.map((a) => `${a.kind} (${a.status}, raised ${ago(ctx, a.createdAt)})`).join('; ') || 'none'}.`,
    `Contact: ${person.phone ? 'texts' : person.email ? 'email' : 'none'}${person.callsOnly ? ', calls only' : ''}${person.sharedPhone ? ', shared phone' : ''}. Unanswered texts in a row: ${person.missedReplies}.`,
  ].join('\n');
  const text = await ask(
    `${HOUSE_RULES}\nWrite a short hand-off note for the next case manager taking over. Use exactly these four short headings on their own lines: Where things stand / Still open / Do first / Watch for. One or two plain sentences under each. Refer to them as "this person".`,
    facts, 3000);
  await audit(ctx, staff, 'ai.handoff', personId);
  return scrub(text, [person.name], 1800);
}

// ---- 10. The week in words, and patterns -----------------------------------------------------------------

export async function weeklyBrief(ctx: Ctx, staff: Staff): Promise<string> {
  await checkLimit(ctx, staff);
  const w = await weeklySummary(ctx, staff); // managers only
  const text = await ask(
    `${HOUSE_RULES}\nWrite a brief for a program manager about the last 7 days, in 4 to 6 short sentences. Say what changed or stands out, then one line starting "Look at:" with the one or two things most worth attention. Only use the numbers given; do not guess causes.`,
    // Staff are numbered, not named, like everyone else in what is sent.
    JSON.stringify({ ...w, load: w.load.map((m, i) => ({ who: `Case manager ${i + 1}`, open: m.open })) }), 3000);
  await audit(ctx, staff, 'ai.weekly_brief');
  return scrub(text, [], 1500);
}

export async function outcomePatterns(ctx: Ctx, staff: Staff): Promise<string[]> {
  await checkLimit(ctx, staff);
  const data = await patternData(ctx, staff, 90);
  if (data.total < 10) throw new UserError('There are fewer than 10 completed visits in the last 90 days, which is too few to find patterns.');
  const text = await ask(
    `${HOUSE_RULES}\nLook for patterns in these counts of kept and missed treatment visits over 90 days. Give 3 to 5 observations, each one line starting with "- ". Always say how many visits each is based on, and say "too few to tell" when a group has fewer than 5 visits. Describe what the numbers show; do not claim a cause.`,
    JSON.stringify(data), 3000);
  await audit(ctx, staff, 'ai.patterns');
  const lines = text.split('\n').map((l) => l.replace(/^[-*•\s]+/, '').trim()).filter(Boolean).slice(0, 6);
  if (!lines.length) throw new UserError('The AI did not find anything to report. Try again.');
  return lines;
}

// ---- 11. A Spanish preview of a message --------------------------------------------------------------------

/** For staff to read only. The app sends one wording to everyone, so this cannot be saved as the message. */
export async function spanishPreview(ctx: Ctx, staff: Staff, key: string, current: string): Promise<string> {
  await checkLimit(ctx, staff);
  if (!isKey(key)) throw new UserError('Unknown message.');
  const text = await ask(
    `${HOUSE_RULES}\nTranslate this text message into plain, friendly Spanish. Keep every {placeholder} exactly as written. Keep the reply words YES, NO, HELP, STOP, RIDE, PHONE, VISIT, START and every number unchanged, in English. Do not name any service, place, jail or treatment. Output only the translation.`,
    scrub(current), 2000);
  await audit(ctx, staff, 'ai.spanish', null, key);
  return text.replace(/\s*\r?\n\s*/g, ' ').trim().slice(0, 700);
}

// ---- 12. A note entry for a person --------------------------------------------------------------------------

/** Turns rough jottings (or, if there are none, the recent activity) into a clean, non-clinical note. Staff read, edit and save it. */
export async function draftNoteEntry(ctx: Ctx, staff: Staff, personId: number, rough: string): Promise<string> {
  await checkLimit(ctx, staff);
  const person = await getPerson(ctx, staff, personId);
  const record = await personRecord(ctx, staff, personId);
  if (!person || !record) throw new UserError('Person not found.');
  const jot = scrub(rough ?? '', [person.name], 800).trim();
  const recentVisits = record.appointments.slice(-3).map((v) => `${ago(ctx, v.startsAt)}: ${v.status}${v.missedReason ? ` (${v.missedReason})` : ''}`);
  const facts = jot
    ? `Staff jottings: ${jot}`
    : [`Recent visits: ${recentVisits.join('; ') || 'none'}.`, `Open alerts: ${record.alerts.map((a) => a.kind).join(', ') || 'none'}.`,
      `Unanswered texts in a row: ${person.missedReplies}. Status: ${person.status}.`].join('\n');
  const text = await ask(
    `${HOUSE_RULES}\nWrite a case note a case manager can save to a person's record. Two to four plain sentences, dated facts only, nothing clinical, no names or numbers. ${jot ? 'Use only what the jottings say; do not add anything.' : 'Summarize only what the facts say.'} Output the note and nothing else.`,
    facts, 2000);
  await audit(ctx, staff, 'ai.note_entry', personId);
  return scrub(text, [person.name], 900).replace(/^["']|["']$/g, '');
}

// ---- 13. A closing note for a case --------------------------------------------------------------------------

/**
 * A draft of the note required to close a case, from the reason chosen, any jottings, and counts from the record (time
 * in the program, visits kept and missed, open barriers, last reply). Staff read, edit and save it; closing still needs their click.
 */
export async function draftCaseCloseNote(ctx: Ctx, staff: Staff, personId: number, reason: string, rough: string): Promise<string> {
  await checkLimit(ctx, staff);
  const person = await getPerson(ctx, staff, personId);
  const record = await personRecord(ctx, staff, personId);
  if (!person || !record) throw new UserError('Person not found.');
  if (!isCloseReason(reason)) throw new UserError('Choose why the case is closing first.');
  const jot = scrub(rough ?? '', [person.name], 800).trim();
  const treatment = record.appointments.filter((v) => v.kind === 'treatment');
  const n = (st: string) => treatment.filter((v) => v.status === st).length;
  const barriers = await ctx.db.select({ kind: s.barriers.kind, status: s.barriers.status }).from(s.barriers).where(eq(s.barriers.personId, personId));
  const openBarriers = barriers.filter((b) => b.status === 'open' || b.status === 'in_progress').map((b) => b.kind);
  const lastIn = record.messages.filter((m) => m.direction === 'in').map((m) => m.at).sort((a, b) => b.getTime() - a.getTime())[0];
  const facts = [
    `Reason for closing: ${reason}.`,
    `In the program since: ${person.activatedAt ? ago(ctx, person.activatedAt) : 'never joined'}.`,
    `Treatment visits: ${n('kept')} kept, ${n('missed')} missed, ${n('scheduled')} still booked.`,
    `Open barriers: ${openBarriers.join(', ') || 'none'}.`,
    `Last message from them: ${lastIn ? ago(ctx, lastIn) : 'none'}.`,
    jot ? `Staff jottings: ${jot}` : '',
  ].filter(Boolean).join('\n');
  const text = await ask(
    `${HOUSE_RULES}\nWrite the note a case manager saves when closing a person's case. Two to four plain sentences: why it is closing, where things stood, and anything the next person should know if the case is reopened. Past tense, nothing clinical, no names or numbers. Use only the facts given; do not invent anything. Output the note and nothing else.`,
    facts, 2000);
  await audit(ctx, staff, 'ai.case_close_note', personId);
  return scrub(text, [person.name], 900).replace(/^["']|["']$/g, '');
}
