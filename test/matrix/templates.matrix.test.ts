// Every built-in message, and thousands of deliberately broken edits that the wording checks must refuse.
import { describe, expect, it } from 'vitest';
import { EMAIL_WORDING, SUBJECT, emailText } from '@/server/email';
import { T } from '@/server/messaging';
import { BANNED, EMERGENCY, HELP_24_7, LIBRARY, MAX_LENGTH, REQUIRED_WORDS, checkWording, fill, type TemplateKey } from '@/server/templates';

const KEYS = Object.keys(LIBRARY) as TemplateKey[];
const placeholdersOf = (body: string) => [...new Set(body.match(/\{\w+\}/g) ?? [])];
const KNOWN_VARS = ['when', 'link', 'contact_line', 'call_phone', 'staff_status', 'retry_note', 'what', 'times', 'reply_instruction', 'crisis_full', 'emergency'];
const ALL_VARS: Record<string, string> = {
  when: 'Tue, Dec 1, 10:00 AM', link: 'https://anchor.test/p/abc', contact_line: 'A person will contact you soon.', call_phone: 'Call 216-555-0101. ',
  staff_status: 'Staff are open until 4:00 PM today.', retry_note: '', what: 'a phone call', times: '1) Tue, 9 AM  2) Tue, 1 PM', reply_instruction: 'Reply 1 or 2',
};

describe('every built-in message', () => {
  it.each(KEYS.map((k) => [k] as const))('%s passes the same checks a typed draft must pass', (key) => {
    expect(checkWording(key, LIBRARY[key].body)).toEqual([]);
  });
  it.each(KEYS.map((k) => [k] as const))('%s uses only placeholders the app can fill', (key) => {
    for (const p of placeholdersOf(LIBRARY[key].body)) expect(KNOWN_VARS).toContain(p.slice(1, -1));
  });
  it.each(KEYS.map((k) => [k] as const))('%s has nothing left unfilled, and is not too long', (key) => {
    const out = fill(LIBRARY[key].body, ALL_VARS);
    expect(out).not.toMatch(/[{}]/);
    expect(out.length).toBeLessThan(800);
    expect(out.trim().length).toBeGreaterThan(10);
  });
  it.each(KEYS.map((k) => [k] as const))('%s names no care, program or justice system, and types no web address', (key) => {
    const bare = LIBRARY[key].body.replace(/\{\w+\}/g, '');
    expect(bare).not.toMatch(BANNED);
    expect(bare).not.toMatch(/https?:|www\./i);
  });
  it.each(KEYS.map((k) => [k] as const))('%s has no stray numbers', (key) => {
    const numbers = (LIBRARY[key].body.replace(/\{\w+\}/g, '').match(/\d+/g) ?? []);
    for (const n of numbers) expect(['1', '2', '3', '911', '988', '211']).toContain(n);
  });
  it.each(KEYS.map((k) => [k] as const))('%s is on one line with a label', (key) => {
    expect(LIBRARY[key].body).not.toMatch(/\n/);
    expect(LIBRARY[key].label.length).toBeGreaterThan(3);
  });
  it.each(KEYS.map((k) => [k] as const))('%s fits in a short text once filled (%s)', (key) => {
    // Three text segments is the most that any message should take.
    expect(fill(LIBRARY[key].body, ALL_VARS).length).toBeLessThan(3 * 153 + 160);
  });
});

describe('the safety lines', () => {
  it.each([['911'], ['988'], ['Emergency']] as const)('the emergency line has %s', (word) => { expect(EMERGENCY).toContain(word); });
  it.each([['911'], ['988'], ['211'], ['FrontLine']] as const)('the full line has %s', (word) => { expect(HELP_24_7).toContain(word); });
  const withEmergency = KEYS.filter((k) => /\{(emergency|crisis_full)\}/.test(LIBRARY[k].body));
  it.each(withEmergency.map((k) => [k] as const))('%s carries the emergency numbers once filled', (key) => {
    expect(fill(LIBRARY[key].body, ALL_VARS)).toMatch(/911/);
    expect(fill(LIBRARY[key].body, ALL_VARS)).toMatch(/988/);
  });
});

// ---- Edits that must be refused ---------------------------------------------------------------------------------
const bannedWords = ['treatment', 'clinic', 'program', 'recovery', 'rehab', 'intake', 'medication', 'methadone', 'suboxone', 'addiction', 'substance', 'opioid', 'drug', 'alcohol',
  'mental health', 'counseling', 'counselling', 'therapy', 'jail', 'prison', 'probation', 'parole', 'court', 'release', 'inmate', 'offender', 'clinics', 'programs', 'TREATMENT', 'Jail'];

describe('a banned word is refused in every message', () => {
  it.each(KEYS.flatMap((k) => bannedWords.map((w) => [k, w] as const)))('%s + "%s"', (key, word) => {
    const problems = checkWording(key, `${LIBRARY[key].body} ${word}`);
    expect(problems.some((p) => /Do not mention/.test(p)), problems.join(' ')).toBe(true);
  });
});

describe('a missing placeholder is refused', () => {
  const cases = KEYS.flatMap((k) => placeholdersOf(LIBRARY[k].body).map((p) => [k, p] as const));
  it.each(cases)('%s without %s', (key, placeholder) => {
    const without = LIBRARY[key].body.split(placeholder).join('');
    expect(checkWording(key, without)).toContain(`Keep ${placeholder}.`);
  });
});

describe('a missing reply word or safety number is refused', () => {
  const cases = KEYS.flatMap((k) => [...new Set(LIBRARY[k].body.match(REQUIRED_WORDS) ?? [])].map((w) => [k, w] as const));
  it.each(cases)('%s without "%s"', (key, word) => {
    const without = LIBRARY[key].body.replace(new RegExp(`\\b${word}\\b`, 'g'), '');
    expect(checkWording(key, without).length, `${key} / ${word}`).toBeGreaterThan(0);
  });
});

describe('other bad edits are refused', () => {
  it.each(KEYS.map((k) => [k] as const))('%s: a web address', (key) => {
    expect(checkWording(key, `${LIBRARY[key].body} See https://example.com now`).join(' ')).toMatch(/web address/);
    expect(checkWording(key, `${LIBRARY[key].body} See www.example.com`).join(' ')).toMatch(/web address/);
  });
  it.each(KEYS.map((k) => [k] as const))('%s: a placeholder the message does not have', (key) => {
    expect(checkWording(key, `${LIBRARY[key].body} {oops}`).join(' ')).toMatch(/cannot be used/);
  });
  it.each(KEYS.map((k) => [k] as const))('%s: too long', (key) => {
    expect(checkWording(key, LIBRARY[key].body + ' x'.repeat(MAX_LENGTH)).join(' ')).toMatch(/under/);
  });
  it.each(KEYS.map((k) => [k] as const))('%s: empty or only spaces', (key) => {
    expect(checkWording(key, '')).toEqual(['Write the message.']);
    expect(checkWording(key, '   \n  ')).toEqual(['Write the message.']);
  });
  it.each(KEYS.map((k) => [k] as const))('%s: broken brackets', (key) => {
    expect(checkWording(key, `${LIBRARY[key].body} {`).length).toBeGreaterThan(0);
    expect(checkWording(key, `${LIBRARY[key].body} }`).length).toBeGreaterThan(0);
  });
});

// ---- The message each part of the app asks for ----------------------------------------------------------------------
type Maker = (...args: never[]) => { key: string; vars: Record<string, string> };
const ARGS: Record<string, unknown[]> = {
  consent: ['Staff are open until 4:00 PM today.'], welcome: ['Staff are open.', 'https://x.test/p/1', true], callsOnly: ['A person will contact you.'],
  pickTime: ['phone', ['Tue 9 AM', 'Tue 1 PM'], false], pickAgain: [2], booked: ['phone', 'Tue 9 AM', 'https://x.test/p/1'], noSlots: ['A person will contact you.'],
  appointment: ['Tue 9 AM', 'https://x.test/p/1'], remindTomorrow: ['Tue 9 AM', 'https://x.test/p/1'], remindTomorrowRide: ['Tue 9 AM', 'https://x.test/p/1'],
  remindToday: ['Tue 9 AM', 'https://x.test/p/1'], remindCall: ['Tue 9 AM'], askAttendance: ['Tue 9 AM'], missedFollowUp: ['Tue 9 AM'],
  notAttended: ['A person will contact you.'], no: ['A person will contact you.', '216-555-0101'], help: ['A person will contact you.', '216-555-0101'],
  ride: ['A person will contact you.'], unclearAgain: ['A person will contact you.'], changed: ['Tue 9 AM', 'https://x.test/p/1'],
  cancelled: ['A person will contact you.', 'https://x.test/p/1'], numberCheck: ['Staff are open.'],
};
describe('every message the app asks for exists and can be filled', () => {
  const makers = Object.entries(T as unknown as Record<string, Maker>);
  it.each(makers.map(([name]) => [name] as const))('T.%s', (name) => {
    const make = (T as unknown as Record<string, Maker>)[name];
    const msg = make(...((ARGS[name] ?? []) as never[]));
    expect(Object.keys(LIBRARY)).toContain(msg.key);
    const out = fill(LIBRARY[msg.key as TemplateKey].body, msg.vars);
    expect(out).not.toMatch(/[{}]/);
    expect(out.trim().length).toBeGreaterThan(10);
  });
  it('every message in the library is asked for by something', () => {
    const used = new Set(Object.entries(T as unknown as Record<string, Maker>).map(([n, f]) => f(...((ARGS[n] ?? []) as never[])).key));
    // welcome_visit / welcome_new, booked_phone / booked_visit and similar pairs are reached through one function.
    for (const key of KEYS) expect(used.has(key) || ['welcome_visit', 'welcome_new', 'booked_phone', 'booked_visit'].includes(key), key).toBe(true);
  });
});

// ---- Email wording ------------------------------------------------------------------------------------------------
describe('email wording', () => {
  const keys = Object.keys(EMAIL_WORDING) as TemplateKey[];
  it.each(keys.map((k) => [k] as const))('%s is in the library, plain, and carries no private detail', (key) => {
    expect(KEYS).toContain(key);
    const text = EMAIL_WORDING[key]!({ when: 'Tue, Dec 1, 10:00 AM' });
    expect(text.trim().length).toBeGreaterThan(10);
    expect(text).not.toMatch(BANNED);
    expect(text).not.toMatch(/@|https?:|www\./i);
    expect(text).not.toMatch(/\d{3}[-. )]\d{3,4}/); // no phone numbers
  });
  it.each(keys.map((k) => [k] as const))('%s becomes an email that has the link and the safety lines', (key) => {
    const body = emailText(EMAIL_WORDING[key]!({ when: 'Tue' }), 'https://x.test/e/token');
    expect(body).toContain('https://x.test/e/token');
    expect(body).toContain(HELP_24_7);
    expect(body).toMatch(/not for emergencies/i);
    expect(body).not.toMatch(BANNED);
  });
  it('the subject is always the same neutral line', () => {
    expect(SUBJECT).toBe('Your next step');
    expect(SUBJECT).not.toMatch(BANNED);
  });
});
