import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import * as s from '@/db/schema';
import { clevelandToUtc } from '@/lib/hours';
import { needsAttention, reachOut } from '@/server/at-risk';
import { sendAutoTexts } from '@/server/auto-texts';
import { handleInbound } from '@/server/messaging';
import { outcomes, outcomesCsv, parseRange, weeklyTrend } from '@/server/outcomes';
import { runScheduled } from '@/server/scheduled';
import * as ops from '@/server/staff';
import { notifyStaff, setEmailAlerts } from '@/server/staff-email';
import { todoList } from '@/server/todo';
import { createTestDb, makeTestCtx, seedOrg, ORG_NUMBER, MON_1PM } from './helpers/testdb';

const PHONE = '2165550111';
const H = 3_600_000;
const DAY = 24 * H;
const on = (month: number, day: number, hour: number) => clevelandToUtc(2026, month, day, hour, 0);

let tdb: Awaited<ReturnType<typeof createTestDb>>;
beforeAll(async () => { tdb = await createTestDb(); });
afterAll(async () => { await tdb.close(); });
beforeEach(async () => { await tdb.reset(); });

/** Monday Nov 23 at 1 PM, staff open. The person has no visit unless asked for. */
async function setup(opts: { keepVisit?: boolean; person?: Partial<typeof s.people.$inferInsert> } = {}) {
  const t = makeTestCtx(tdb.db, MON_1PM);
  const { org, person } = await seedOrg(t.ctx, { person: true });
  await t.ctx.db.update(s.people).set({ createdAt: t.ctx.now(), ...opts.person }).where(eq(s.people.id, person!.id));
  if (!opts.keepVisit) await t.ctx.db.delete(s.appointments);
  const mk = async (name: string, role: 'case_manager' | 'program_manager', extra: Partial<typeof s.staff.$inferInsert> = {}) =>
    (await t.ctx.db.insert(s.staff).values({ orgId: org.id, name, role, email: `${name}@x.test`, authUserId: `auth-${name}`, ...extra }).returning())[0];
  return {
    t, org, person: person!,
    dana: await mk('dana', 'case_manager'), priya: await mk('priya', 'program_manager'),
    mk,
    goTo: (when: Date) => t.advance(when.getTime() - t.ctx.now().getTime()),
    say: (body: string) => handleInbound(t.ctx, PHONE, ORG_NUMBER, body),
    texts: () => t.sms.sent.filter((m) => m.to === PHONE).map((m) => m.body),
    emailsTo: (to: string) => t.email.sent.filter((m) => m.to === to),
    alerts: async () => t.ctx.db.select().from(s.alerts).orderBy(s.alerts.id),
    who: async () => (await t.ctx.db.select().from(s.people).where(eq(s.people.id, person!.id)))[0],
  };
}

/** A visit the person missed, recorded by staff. */
async function missedVisit(x: Awaited<ReturnType<typeof setup>>, startsAt: Date, extra: Partial<typeof s.appointments.$inferInsert> = {}) {
  const [v] = await x.t.ctx.db.insert(s.appointments).values({
    personId: x.person.id, provider: 'P', type: 'T', place: '9 Main St', startsAt, status: 'missed', missedReason: 'no ride', ...extra,
  }).returning();
  return v;
}

describe('emails to staff', () => {
  it('a high priority alert goes to its owner once, with no names or reasons', async () => {
    const x = await setup();
    await say(x, 'HELP');
    await notifyStaff(x.t.ctx);
    await notifyStaff(x.t.ctx);
    const sent = [...x.emailsTo('dana@x.test'), ...x.emailsTo('priya@x.test')].filter((m) => m.subject === 'Anchor: urgent alert');
    expect(sent).toHaveLength(1); // the least busy case manager owns it, so only they are told
    expect(sent[0].to).toBe('dana@x.test');
    expect(sent[0].text).toMatch(/high priority alert is waiting/);
    expect(sent[0].text).toContain('http://test.local/alerts/');
    expect(sent[0].text).not.toMatch(/Test Person|HELP|2165550111/);
  });

  it('a lower priority alert is not emailed', async () => {
    const x = await setup();
    await x.say('2165550111'); // not a word we know
    await x.say('banana');
    await x.say('banana');
    await ops.listAlerts(x.t.ctx, x.dana);
    await notifyStaff(x.t.ctx);
    expect(x.t.email.sent.filter((m) => m.subject === 'Anchor: urgent alert')).toHaveLength(0);
  });

  it('with nobody signed in to own it, everyone who can sign in is told; those who turned it off are not', async () => {
    const x = await setup();
    await x.t.ctx.db.update(s.staff).set({ authUserId: null }).where(eq(s.staff.id, x.dana.id));
    await setEmailAlerts(x.t.ctx, x.priya, false);
    const lee = await x.mk('lee', 'case_manager');
    await say(x, 'HELP');
    await notifyStaff(x.t.ctx);
    const urgent = x.t.email.sent.filter((m) => m.subject === 'Anchor: urgent alert');
    expect(urgent.map((m) => m.to)).toEqual([lee.email]);
  });

  it('is tried again when nobody can be told yet', async () => {
    const x = await setup();
    await x.t.ctx.db.update(s.staff).set({ authUserId: null });
    await say(x, 'HELP');
    await notifyStaff(x.t.ctx);
    expect(x.t.email.sent).toHaveLength(0);
    await x.t.ctx.db.update(s.staff).set({ authUserId: 'a' }).where(eq(s.staff.id, x.priya.id));
    await notifyStaff(x.t.ctx);
    expect(x.t.email.sent.filter((m) => m.subject === 'Anchor: urgent alert')).toHaveLength(1);
  });

  it('managers are told once about an alert nobody started', async () => {
    const x = await setup();
    await x.say('banana'); await x.say('banana'); // raises an alert that is not urgent
    x.t.advance(2 * H);
    await runScheduled(x.t.ctx);
    await runScheduled(x.t.ctx);
    const stuck = x.t.email.sent.filter((m) => m.subject === 'Anchor: alert nobody has started');
    expect(stuck.map((m) => m.to)).toEqual(['priya@x.test']); // the program manager, not the case manager
    expect(stuck[0].text).toMatch(/waited over an hour/);
  });

  it('a morning summary once a staffed day, counts only, and nothing when the list is empty', async () => {
    const x = await setup();
    await notifyStaff(x.t.ctx);
    expect(x.t.email.sent.filter((m) => m.subject === 'Anchor: your day')).toHaveLength(0); // nothing to do

    await x.say('banana'); await x.say('banana');
    await x.t.ctx.db.update(s.staff).set({ lastDigestOn: null });
    await notifyStaff(x.t.ctx);
    await notifyStaff(x.t.ctx);
    const digests = x.t.email.sent.filter((m) => m.subject === 'Anchor: your day');
    expect(digests.length).toBeGreaterThan(0);
    expect(new Set(digests.map((d) => d.to)).size).toBe(digests.length); // one each
    for (const d of digests) expect(d.text).not.toMatch(/Test Person/);
  });

  it('no morning summary before staff open, or after someone turned it off', async () => {
    const x = await setup();
    await x.say('banana'); await x.say('banana');
    await setEmailAlerts(x.t.ctx, x.dana, false);
    await setEmailAlerts(x.t.ctx, x.priya, false);
    await notifyStaff(x.t.ctx);
    expect(x.t.email.sent.filter((m) => m.subject === 'Anchor: your day')).toHaveLength(0);
    x.goTo(on(11, 24, 7)); // Tuesday before 8 AM
    await setEmailAlerts(x.t.ctx, x.dana, true);
    await notifyStaff(x.t.ctx);
    expect(x.t.email.sent.filter((m) => m.subject === 'Anchor: your day')).toHaveLength(0);
  });
});

/** HELP from the person, which raises a high priority alert. */
const say = (x: Awaited<ReturnType<typeof setup>>, body: string) => x.say(body);

describe('follow-up after a missed visit', () => {
  it('offers a new time the next day, once, and the person can pick', async () => {
    const x = await setup();
    x.goTo(on(11, 24, 10));
    await missedVisit(x, on(11, 23, 9));
    x.goTo(on(11, 24, 11));
    await sendAutoTexts(x.t.ctx);
    await sendAutoTexts(x.t.ctx);
    expect(x.texts()).toHaveLength(1);
    expect(x.texts()[0]).toMatch(/We missed you at your visit on .*Reply PHONE.*VISIT.*RIDE.*HELP.*911/s);
    expect((await x.who()).chatState).toBe('awaiting_mode');
    await x.say('phone');
    expect(x.texts().at(-1)).toMatch(/Pick a time/);
  });

  it('not before the next morning, not at night, and not for an old visit', async () => {
    const x = await setup();
    await missedVisit(x, on(11, 23, 12));
    x.goTo(on(11, 23, 17));
    await sendAutoTexts(x.t.ctx);
    expect(x.texts()).toHaveLength(0);
    x.goTo(on(11, 24, 20)); // after 7 PM
    await sendAutoTexts(x.t.ctx);
    expect(x.texts()).toHaveLength(0);
    x.goTo(on(11, 27, 12)); // four days later: only the routine check-in, no "we missed you"
    await sendAutoTexts(x.t.ctx);
    expect(x.texts().filter((m) => !/^(Checking in|One day out)/.test(m))).toHaveLength(0);
  });

  it('not when they said they missed it themselves, or have another visit, or staff are on it', async () => {
    const x = await setup();
    await missedVisit(x, on(11, 22, 9), { selfReported: true });
    x.goTo(on(11, 24, 11));
    await sendAutoTexts(x.t.ctx);
    expect(x.texts()).toHaveLength(0);

    await tdb.reset();
    const y = await setup();
    await missedVisit(y, on(11, 22, 9));
    await ops.createAppointment(y.t.ctx, y.dana, y.person.id, { when: '2026-11-30T10:00', provider: 'P', type: 'T', place: 'X' });
    const before = y.texts().length;
    y.goTo(on(11, 24, 11));
    await sendAutoTexts(y.t.ctx);
    expect(y.texts().filter((t) => /We missed you/.test(t))).toHaveLength(0);
    expect(y.texts().length).toBeGreaterThanOrEqual(before);

    await tdb.reset();
    const z = await setup();
    await missedVisit(z, on(11, 22, 9));
    await z.t.ctx.db.insert(s.alerts).values({ orgId: z.org.id, personId: z.person.id, kind: 'help', reason: 'r', status: 'claimed', ownerId: z.dana.id });
    z.goTo(on(11, 24, 11));
    await sendAutoTexts(z.t.ctx);
    expect(z.texts()).toHaveLength(0);
  });

  it('closing the "record the outcome" alert does not count as staff being on it', async () => {
    const x = await setup();
    await x.t.ctx.db.insert(s.appointments).values({ personId: x.person.id, provider: 'P', type: 'T', place: 'X', startsAt: on(11, 23, 9) });
    x.goTo(on(11, 23, 14));
    const [visit] = await x.t.ctx.db.select().from(s.appointments);
    await x.t.ctx.db.insert(s.alerts).values({ orgId: x.org.id, personId: x.person.id, kind: 'missed', reason: 'r' });
    await ops.recordOutcome(x.t.ctx, x.dana, visit.id, 'missed', 'no ride');
    x.goTo(on(11, 24, 11));
    await sendAutoTexts(x.t.ctx);
    expect(x.texts().filter((t) => /We missed you/.test(t))).toHaveLength(1);
  });

  it('waits behind another recent message and tries again', async () => {
    const x = await setup();
    await missedVisit(x, on(11, 23, 9));
    x.goTo(on(11, 24, 8));
    await x.t.ctx.db.insert(s.messages).values({ personId: x.person.id, phone: PHONE, direction: 'out', kind: 'other', body: 'hi', at: x.t.ctx.now() });
    await sendAutoTexts(x.t.ctx);
    expect(x.texts()).toHaveLength(0);
    x.goTo(on(11, 25, 9)); // more than 12 hours on
    await sendAutoTexts(x.t.ctx);
    expect(x.texts().filter((t) => /We missed you/.test(t))).toHaveLength(1);
  });

  it('emails people without a phone, with no question to answer by text', async () => {
    const x = await setup({ person: { phone: null, email: 'a@example.test' } });
    await missedVisit(x, on(11, 23, 9));
    x.goTo(on(11, 24, 11));
    await sendAutoTexts(x.t.ctx);
    const mail = x.t.email.sent.filter((m) => m.to === 'a@example.test');
    expect(mail).toHaveLength(1);
    expect(mail[0].text).toMatch(/We missed you at your visit/);
    expect((await x.who()).chatState).toBeNull();
  });
});

describe('may be slipping away', () => {
  it('lists missed visits with nothing booked, never-booked, and unreachable people, but not anyone with an open alert', async () => {
    const x = await setup();
    x.goTo(on(11, 26, 12));
    await x.t.ctx.db.update(s.people).set({ activatedAt: on(11, 23, 12) });
    let list = await needsAttention(x.t.ctx, x.dana);
    expect(list.map((r) => r.reasons)).toEqual([['Joined, and no visit has been booked']]);

    await missedVisit(x, on(11, 25, 9));
    list = await needsAttention(x.t.ctx, x.dana);
    expect(list[0].reasons.join()).toMatch(/Missed a visit on .* and nothing is booked/);
    expect(list[0].score).toBe(3);

    await x.t.ctx.db.update(s.people).set({ status: 'unreachable' });
    expect((await needsAttention(x.t.ctx, x.dana))[0].score).toBe(6);

    await x.t.ctx.db.insert(s.alerts).values({ orgId: x.org.id, personId: x.person.id, kind: 'no_reply', reason: 'r' });
    expect(await needsAttention(x.t.ctx, x.dana)).toEqual([]);
  });

  it('a booked visit takes someone off the list, and it shows on the to-do list', async () => {
    const x = await setup();
    x.goTo(on(11, 26, 12));
    await missedVisit(x, on(11, 25, 9));
    expect((await todoList(x.t.ctx, x.dana)).map((t) => t.id)).toContain('attention');
    await ops.createAppointment(x.t.ctx, x.dana, x.person.id, { when: '2026-12-02T10:00', provider: 'P', type: 'T', place: 'X' });
    expect(await needsAttention(x.t.ctx, x.dana)).toEqual([]);
    expect((await todoList(x.t.ctx, x.dana)).map((t) => t.id)).not.toContain('attention');
  });

  it('only shows their own organization, and nobody who stopped or asked for removal', async () => {
    const x = await setup();
    const [other] = await x.t.ctx.db.insert(s.orgs).values({ name: 'Other', smsNumber: '2165550200' }).returning();
    const [far] = await x.t.ctx.db.insert(s.people).values({ orgId: other.id, name: 'Far', phone: '2165550999', status: 'unreachable' }).returning();
    expect(far).toBeTruthy();
    expect(await needsAttention(x.t.ctx, x.dana)).toEqual([]);
    await x.t.ctx.db.update(s.people).set({ status: 'unreachable', deletionRequestedAt: x.t.ctx.now() }).where(eq(s.people.id, x.person.id));
    expect(await needsAttention(x.t.ctx, x.dana)).toEqual([]);
  });

  it('reaching out texts a choice of call or visit, once, and refuses people who cannot be messaged', async () => {
    const x = await setup();
    expect(await reachOut(x.t.ctx, x.dana, x.person.id)).toMatch(/Texted them/);
    expect(x.texts().at(-1)).toMatch(/Reply PHONE for a phone call, or VISIT/);
    await x.t.ctx.db.update(s.people).set({ chatState: null });
    expect(await reachOut(x.t.ctx, x.dana, x.person.id)).toMatch(/a few hours ago/);
    expect(x.texts()).toHaveLength(1);

    await x.t.ctx.db.update(s.people).set({ callsOnly: true });
    await expect(reachOut(x.t.ctx, x.dana, x.person.id)).rejects.toThrow(/cannot be messaged/);
  });

  it('reaching out to someone with an email sends "we tried to reach you"', async () => {
    const x = await setup({ person: { phone: null, email: 'a@example.test' } });
    expect(await reachOut(x.t.ctx, x.dana, x.person.id)).toMatch(/Emailed them/);
    expect(x.t.email.sent.at(-1)!.text).toMatch(/We tried to reach you/);
  });
});

describe('outcomes: dates, trend and export', () => {
  it('reads a custom range and rejects bad ones', () => {
    expect(parseRange('2026-11-01', '2026-11-30')).toMatchObject({ from: '2026-11-01', to: '2026-11-30' });
    const r = parseRange('2026-11-10', '2026-11-10')!; // an ordinary 24-hour day
    expect(r.until.getTime() - r.since.getTime()).toBe(DAY - 1);
    for (const [a, b] of [['2026-11-30', '2026-11-01'], ['2026-02-30', '2026-03-01'], ['x', '2026-03-01'], ['2025-01-01', '2026-11-01'], [undefined, undefined]]) {
      expect(parseRange(a, b)).toBeNull();
    }
  });

  it('a custom range counts only people who joined inside it', async () => {
    const x = await setup();
    await x.t.ctx.db.update(s.people).set({ activatedAt: on(11, 10, 12) });
    await x.t.ctx.db.insert(s.people).values({ orgId: x.org.id, name: 'Later', phone: '2165550222', status: 'active', activatedAt: on(11, 20, 12) });
    expect((await outcomes(x.t.ctx, x.priya, 0)).enrolled).toBe(2);
    expect((await outcomes(x.t.ctx, x.priya, 0, parseRange('2026-11-01', '2026-11-15'))).enrolled).toBe(1);
    expect((await outcomes(x.t.ctx, x.priya, 0, parseRange('2026-11-15', '2026-11-22'))).enrolled).toBe(1);
    expect((await outcomes(x.t.ctx, x.priya, 0, parseRange('2026-11-11', '2026-11-19'))).enrolled).toBe(0);
  });

  it('twelve weekly buckets of treatment visits and joins', async () => {
    const x = await setup();
    await x.t.ctx.db.update(s.people).set({ activatedAt: new Date(x.t.ctx.now().getTime() - 2 * DAY) });
    const at = (daysAgo: number) => new Date(x.t.ctx.now().getTime() - daysAgo * DAY);
    const row = (daysAgo: number, status: 'kept' | 'missed', kind = 'treatment') =>
      ({ personId: x.person.id, provider: 'P', type: 'T', place: 'X', startsAt: at(daysAgo), status, kind });
    await x.t.ctx.db.insert(s.appointments).values([row(1, 'kept'), row(3, 'kept'), row(9, 'missed'), row(2, 'kept', 'contact'), row(200, 'kept')]);
    const trend = await weeklyTrend(x.t.ctx, x.priya);
    expect(trend).toHaveLength(12);
    expect(trend.at(-1)).toMatchObject({ joined: 1, kept: 2, missed: 0 });
    expect(trend.at(-2)).toMatchObject({ kept: 0, missed: 1 });
    expect(trend.reduce((n, w) => n + w.kept, 0)).toBe(2);
    await expect(weeklyTrend(x.t.ctx, x.dana)).rejects.toThrow(/program manager/);
  });

  it('the spreadsheet holds counts only: no names, phones or emails, and no formulas', async () => {
    const x = await setup({ person: { name: '=HYPERLINK("x")' } });
    const o = await outcomes(x.t.ctx, x.priya, 0);
    const csv = outcomesCsv(o, await weeklyTrend(x.t.ctx, x.priya), x.t.ctx.now());
    expect(csv).toMatch(/^Anchor outcomes\r\nPeriod,All time/);
    expect(csv).toMatch(/Joined,1/);
    expect(csv).toMatch(/Week starting,Joined,Treatment visits kept,Treatment visits missed/);
    expect(csv).not.toMatch(/HYPERLINK|2165550111|@x\.test|Test Person/);
    // Any text a spreadsheet could run as a formula is made plain.
    const risky = outcomesCsv({ ...o, days: 0, range: { since: new Date(), until: new Date(), from: '', to: '' } }, [], x.t.ctx.now());
    expect(risky.split('\r\n').every((line) => !/^[=+@]/.test(line))).toBe(true);
  });
});
