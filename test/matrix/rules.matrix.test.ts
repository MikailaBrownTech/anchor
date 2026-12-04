// Generated checks of the small rules: phone numbers, urgency, privacy scrubbing, date ranges, spreadsheet safety,
// who may do what, and time limits. Expected answers come from plain tables written here, not from the code.
import { describe, expect, it } from 'vitest';
import { fmtPhone, normPhone } from '@/lib/phone';
import { PRIORITIES, priorityOf } from '@/lib/priority';
import { withTimeout } from '@/lib/timeout';
import { parseIndexed, parseNextSteps, scrub } from '@/server/ai';
import { decide, inView, type AuthState } from '@/server/authz';
import { canManage, type Staff } from '@/server/common';
import { cell, parseRange } from '@/server/outcomes';
import { rng, usNumber } from './random';

const next = rng(7);
const numbers = Array.from({ length: 200 }, () => usNumber(next));

// ---- Phone numbers ------------------------------------------------------------------------------------
const styles: [string, (d: string) => string][] = [
  ['plain', (d) => d],
  ['parens', (d) => `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}`],
  ['dashes', (d) => `${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6)}`],
  ['dots', (d) => `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6)}`],
  ['plus one', (d) => `+1 ${d.slice(0, 3)} ${d.slice(3, 6)} ${d.slice(6)}`],
  ['one dash', (d) => `1-${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6)}`],
  ['one parens', (d) => `1 (${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}`],
  ['spaced', (d) => ` ${d.slice(0, 3)} ${d.slice(3, 6)} ${d.slice(6)} `],
];
describe('phone numbers are stored as ten digits, however they were typed', () => {
  it.each(numbers.flatMap((d) => styles.map(([name, f]) => [name, f(d), d] as const)))('%s: %s', (_name, typed, digits) => {
    expect(normPhone(typed)).toBe(digits);
  });
  it.each(numbers.map((d) => [d] as const))('shown and read back: %s', (d) => {
    expect(fmtPhone(d)).toMatch(/^\(\d{3}\) \d{3}-\d{4}$/);
    expect(normPhone(fmtPhone(d))).toBe(d);
  });
  const bad: unknown[] = ['', ' ', 'abc', '12345', '216555010', '21655501000', '2165550100123', null, undefined, 123, {}, [], '555-0100', '+44 20 7946 0958',
    '0000', '1', '11', '123456789012345', 'call me', '(216) 555', '216-555-01', ...Array.from({ length: 10 }, (_, n) => '7'.repeat(n))];
  it.each(bad.map((b) => [JSON.stringify(b) ?? String(b), b] as const))('not a number: %s', (_label, value) => {
    expect(normPhone(value)).toBeNull();
  });
});

// ---- Urgency ------------------------------------------------------------------------------------------
const BASE_TABLE: Record<string, number> = { help: 0, no_reply: 2, missed: 2, delete_request: 2 };
const KINDS = ['help', 'no', 'ride', 'missed', 'no_reply', 'undelivered', 'new_enrollment', 'unclear', 'call_needed', 'wrong_number', 'delete_request', 'no_show', 'something_new'];
describe('how urgent an alert is', () => {
  const cases = KINDS.flatMap((kind) => [false, true].flatMap((escalated) => [false, true].map((overdue) => [kind, escalated, overdue] as const)));
  it.each(cases)('%s, escalated %s, overdue %s', (kind, escalated, overdue) => {
    const base = BASE_TABLE[kind] ?? 1;
    expect(priorityOf({ kind, escalated, overdue })).toBe(PRIORITIES[Math.max(0, base - (escalated || overdue ? 1 : 0))]);
  });
});

// ---- Privacy scrubbing --------------------------------------------------------------------------------
const firsts = ['Maria', 'James', 'Aaliyah', 'Dmitri', 'Keisha', 'Omar', 'Rosa', 'Terrence', 'Janelle', 'Hector', 'Priscilla', 'Walter', 'Imani', 'Curtis', 'Nadia', 'Jerome', 'Camille', 'Eugene', 'Harriet', 'Victor'];
const lasts = ['Lopez', 'Brooks', "O'Brien", 'Nguyen', 'Patel', 'Okafor', 'Hall', 'Carter', 'Jimenez', 'Reed', 'Foster', 'Haddad', 'Greene', 'Whitaker', 'Mendez', 'Coleman', 'Owens', 'Rivera', 'Walsh', 'Dawson'];
const fullNames = firsts.flatMap((f, i) => [`${f} ${lasts[i]}`, `${f} ${lasts[(i + 7) % lasts.length]}`, `${f} ${lasts[(i + 13) % lasts.length]}`]);
describe('names are removed before anything is sent to the AI', () => {
  const contexts = [(n: string) => `${n} called today.`, (n: string) => `Spoke with ${n}, who agreed to a visit.`, (n: string) => `Ask for ${n.toUpperCase()} at the desk.`];
  it.each(fullNames.flatMap((name) => contexts.map((c, i) => [name, i, c(name)] as const)))('%s (%i)', (name, _i, text) => {
    const out = scrub(text, [name]);
    // Whole words only: "agreed" is not the name "Reed".
    for (const part of name.split(' ')) expect(out).not.toMatch(new RegExp(`(^|[^A-Za-z'])${part.replace(/[.*+?^${}()|[]\]/g, '\$&')}($|[^A-Za-z'])`, 'i'));
    expect(out).toContain('[name]');
  });
});
describe('phone numbers are removed whatever they look like', () => {
  it.each(numbers.slice(0, 100).flatMap((d) => styles.slice(0, 7).map(([name, f]) => [name, `Call me on ${f(d)} after lunch.`] as const)))('%s: %s', (_name, text) => {
    const out = scrub(text);
    expect(out.replace(/\D/g, '')).toBe('');
    expect(out).toContain('[number]');
  });
});
describe('emails and links are removed', () => {
  const locals = ['maria', 'j.smith', 'a_b', 'user+tag', 'first.last', 'x'];
  const domains = ['example.com', 'mail.org', 'gmail.com', 'agency.state.oh.us', 'x.io'];
  it.each(locals.flatMap((l) => domains.map((d) => [`${l}@${d}`] as const)))('%s', (email) => {
    const out = scrub(`Email ${email} please.`);
    expect(out).not.toContain('@');
    expect(out).toContain('[email]');
  });
  const links = ['https://example.com/a', 'http://x.org', 'www.example.com/path?q=1', 'https://a.b.c/d/e/f#frag', 'HTTPS://UPPER.COM'];
  it.each(links.flatMap((l) => ['See', 'Open', 'Go to'].map((w) => [`${w} ${l} now`] as const)))('%s', (text) => {
    const out = scrub(text);
    expect(out).not.toMatch(/https?:|www\./i);
    expect(out).toContain('[link]');
  });
});
describe('the safety numbers are never scrubbed away', () => {
  it.each(['911', '988', '211'].flatMap((n) => ['Call %', 'Emergency: %.', 'Text % any hour', 'Dial %, then wait'].map((c) => [n, c.replace('%', n)] as const)))('%s in "%s"', (n, text) => {
    expect(scrub(text)).toContain(n);
  });
  it.each([10, 100, 600, 1000].map((n) => [n] as const))('is cut off at %i characters', (n) => {
    expect(scrub('x'.repeat(5000), [], n).length).toBe(n);
  });
});

// ---- Reading the AI's answers ---------------------------------------------------------------------------
describe('lines like "A3: reason" are read safely', () => {
  const ok = Array.from({ length: 40 }, (_, i) => i + 1);
  it.each(ok.flatMap((n) => ['A', 'P', 'a'].map((l) => [n, l] as const)))('number %i with letter %s', (n, letter) => {
    const got = parseIndexed(`${letter}${n}: needs a call today`, letter.toUpperCase(), 40);
    expect(got).toEqual([{ index: n - 1, reason: 'needs a call today' }]);
  });
  const rejected = ['A0: zero', 'A41: too high', 'A-1: negative', 'A1.5: fraction', 'A one: word', 'B2: wrong letter', 'A2 no colon', 'A2:', 'A2:   ', ': nothing', '', '   ', 'hello', '- A2: a bullet first', '1) A2: numbered'];
  it.each(rejected.map((r) => [r] as const))('is ignored: "%s"', (line) => {
    expect(parseIndexed(line, 'A', 40)).toEqual([]);
  });
  it.each(ok.map((n) => [n] as const))('a repeat of %i is dropped', (n) => {
    expect(parseIndexed(`A${n}: first\nA${n}: second`, 'A', 40)).toEqual([{ index: n - 1, reason: 'first' }]);
  });
  it('keeps the order it was given', () => {
    expect(parseIndexed('A9: x\nA2: y\nA5: z', 'A', 10).map((r) => r.index)).toEqual([8, 1, 4]);
  });
  it('removes numbers and emails from a reason', () => {
    expect(parseIndexed('A1: call 216-555-0100 or a@b.com', 'A', 3)[0].reason).not.toMatch(/216|@/);
  });
});

describe('next steps and their buttons are read safely', () => {
  const actions: [string, string | null][] = [
    ['note', 'note'], ['text:help', 'text'], ['text:ride', 'text'], ['text:tried_reaching', 'text'], ['text:thanks', 'text'],
    ['followup', 'followup'], ['visit', 'visit'], ['none', null], ['NOTE', 'note'], ['Text:Help', 'text'],
    // Anything not on the list does nothing.
    ['text:consent', null], ['text:delete', null], ['delete', null], ['text:', null], ['', null], ['drop table', null], ['text:help;rm', null], ['sendall', null],
  ];
  const bullets = ['- ', '* ', '• ', '1. ', '2) ', ''];
  it.each(actions.flatMap(([a, kind]) => bullets.map((b) => [a, kind, b] as const)))('action "%s" (%s) after bullet "%s"', (a, kind, bullet) => {
    const got = parseNextSteps(`${bullet}Try a call tomorrow || ${a}`, 'Pat Doe');
    expect(got).toHaveLength(1);
    expect(got[0].text).toBe('Try a call tomorrow');
    expect(got[0].action?.kind ?? null).toBe(kind);
  });
  it.each(Array.from({ length: 12 }, (_, n) => [n] as const))('at most four steps from %i lines', (n) => {
    const text = Array.from({ length: n }, (_, i) => `- step ${i} || none`).join('\n');
    expect(parseNextSteps(text, 'Pat Doe').length).toBe(Math.min(n, 4));
  });
  it.each(['', '\n\n', '   ', '||', '- || note', '-\n-\n-'].map((t) => [t] as const))('nothing usable in %j', (text) => {
    expect(parseNextSteps(text, 'Pat Doe')).toEqual([]);
  });
  it('removes the person\'s name from a step', () => {
    expect(parseNextSteps('- Call Pat Doe back || none', 'Pat Doe')[0].text).not.toMatch(/Pat|Doe/);
  });
});

// ---- Date ranges ------------------------------------------------------------------------------------------
describe('outcome date ranges', () => {
  const day = (n: number) => new Date(Date.UTC(2026, 0, 1 + n)).toISOString().slice(0, 10);
  const pickDay = rng(99);
  const valid = Array.from({ length: 150 }, () => { const a = Math.floor(pickDay() * 300); return [day(a), day(a + Math.floor(pickDay() * 60))] as const; });
  it.each(valid)('%s to %s', (from, to) => {
    const r = parseRange(from, to);
    expect(r).not.toBeNull();
    expect(r!.until.getTime()).toBeGreaterThan(r!.since.getTime());
    expect(r!.from).toBe(from);
    expect(r!.to).toBe(to);
  });
  const bad: [unknown, unknown][] = [
    ['2026-13-01', '2026-12-31'], ['2026-02-30', '2026-03-05'], ['2026-00-10', '2026-01-10'], ['2026-04-31', '2026-05-01'], ['2026-1-5', '2026-1-9'],
    ['26-01-01', '2026-02-01'], ['', ''], [null, null], [undefined, '2026-01-01'], [20260101, 20260201], ['2026/01/01', '2026/02/01'], ['2026-02-01', '2026-01-01'],
    ['2026-01-01', '2027-06-01'], ['2020-01-01', '2026-01-01'], ['abc', 'def'], ['2026-01-01', ''], ['  2026-01-01', '2026-01-02'], ['2026-01-01T00:00', '2026-01-02'],
    ...Array.from({ length: 20 }, (_, i): [string, string] => [`2026-${13 + i}-01`, '2026-12-31']),
    ...Array.from({ length: 20 }, (_, i): [string, string] => [`2026-01-${32 + i}`, '2026-12-31']),
  ];
  it.each(bad.map((b) => [JSON.stringify(b[0]) ?? 'undefined', JSON.stringify(b[1]) ?? 'undefined', b[0], b[1]] as const))('rejects %s to %s', (_a, _b, from, to) => {
    expect(parseRange(from, to)).toBeNull();
  });
  it.each([0, 1, 100, 365].map((n) => [n] as const))('allows %i days apart up to a year', (n) => {
    expect(parseRange('2026-01-01', day(n))).not.toBeNull();
  });
});

// ---- Spreadsheet safety -----------------------------------------------------------------------------------
describe('spreadsheet cells cannot run as formulas', () => {
  const payloads = ['1+1', 'SUM(A1:A9)', 'HYPERLINK("http://x","go")', "cmd|' /C calc'!A0", '2+5+cmd|\' /C calc\'!A0', 'IMPORTXML("http://x","//a")', 'x', '0', 'A1', 'name'];
  it.each(['=', '+', '-', '@'].flatMap((p) => payloads.map((pay) => [p, pay] as const)))('starting with %s: %s', (prefix, payload) => {
    const out = cell(prefix + payload);
    expect(out.replace(/^"/, '').startsWith("'")).toBe(true);
  });
  it.each(['Joined', 'Kept', '12', '45%', 'No reason recorded', 'a b c', 'x=y', '1-2', 'Mon Dec 7'].map((v) => [v] as const))('plain text stays plain: %s', (v) => {
    expect(cell(v)).toBe(v);
  });
  it.each([['Mon, Dec 7', '"Mon, Dec 7"'], ['a,b', '"a,b"'], ['say "hi"', '"say ""hi"""'], ['two\nlines', '"two\nlines"'], ['3', '3']] as const)('quoting %j', (v, expected) => {
    expect(cell(v)).toBe(expected);
  });
  it.each([0, 1, 7, 100, 12345].map((n) => [n] as const))('numbers stay numbers: %i', (n) => {
    expect(cell(n)).toBe(String(n));
  });
});

// ---- Who may do what --------------------------------------------------------------------------------------
const person = (role: Staff['role']) => ({ id: 1, orgId: 1, name: 'Pat', email: 'p@x.test', role, authUserId: 'a', notifyEmail: true, lastDigestOn: null, createdAt: new Date() }) as Staff;
describe('sign-in decisions', () => {
  const states: AuthState[] = [];
  for (const signedIn of [false, true]) for (const hasStaff of [false, true]) for (const level of [null, 'aal1', 'aal2'] as const) for (const hasFactor of [false, true]) {
    states.push({ signedIn, staff: hasStaff ? person('case_manager') : null, level, hasFactor });
  }
  it.each(states.map((s) => [`signedIn ${s.signedIn}, staff ${!!s.staff}, level ${s.level}, factor ${s.hasFactor}`, s] as const))('%s', (_label, state) => {
    const d = decide(state);
    if (!state.signedIn) expect(d).toEqual({ ok: false, redirect: '/login' });
    else if (!state.staff) expect(d).toEqual({ ok: false, redirect: '/no-access' });
    else if (state.level !== 'aal2') expect(d).toEqual({ ok: false, redirect: state.hasFactor ? '/mfa' : '/mfa/setup' });
    else expect(d.ok).toBe(true);
  });
});
describe('staff view only ever takes permission away', () => {
  const roles: Staff['role'][] = ['case_manager', 'program_manager', 'admin'];
  const views = [undefined, 'staff', 'admin', '', 'STAFF', 'x', ' staff', 'staff ', '1', 'case_manager', 'program_manager'];
  it.each(roles.flatMap((r) => views.map((v) => [r, v] as const)))('%s with view %j', (role, view) => {
    const out = inView(person(role), view);
    const manager = role !== 'case_manager';
    expect(out.role).toBe(view === 'staff' && manager ? 'case_manager' : role);
    // Nothing a browser sends can ever raise anyone's access.
    expect(canManage(out)).toBe(manager && view !== 'staff');
  });
  it.each(roles.map((r) => [r] as const))('%s: manager is decided by role alone', (role) => {
    expect(canManage(person(role))).toBe(role !== 'case_manager');
  });
});

// ---- Time limits ------------------------------------------------------------------------------------------
describe('a slow step gives up and says which one', () => {
  const labels = ['auth: getUser', 'caseload: sweep', 'a', 'a very long label with spaces', 'x:y:z'];
  it.each(labels.flatMap((l) => [5, 10, 20].map((ms) => [l, ms] as const)))('%s after %i ms', async (label, ms) => {
    await expect(withTimeout(label, new Promise(() => {}), ms)).rejects.toThrow(new RegExp(`Timed out after ${ms / 1000}s: ${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));
  });
  it.each([1, 'two', { three: 3 }, null, [4]].map((v) => [v] as const))('a fast answer comes through unchanged: %j', async (v) => {
    await expect(withTimeout('fast', Promise.resolve(v), 50)).resolves.toEqual(v);
  });
  it.each([1, 2, 3].map((n) => [n] as const))('a failure passes through (%i)', async (n) => {
    await expect(withTimeout('fails', Promise.reject(new Error(`boom ${n}`)), 50)).rejects.toThrow(`boom ${n}`);
  });
});
