import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import * as s from '@/db/schema';
import { handleInbound } from '@/server/messaging';
import { outcomes } from '@/server/outcomes';
import { authorizedCron, singleFlight } from '@/server/scheduler';
import * as ops from '@/server/staff';
import { sweep } from '@/server/sweep';
import { createTestDb, makeTestCtx, seedOrg, ORG_NUMBER, MON_1PM } from './helpers/testdb';

const N = '2165550999';
const H = 3_600_000;
let tdb: Awaited<ReturnType<typeof createTestDb>>;
type TC = ReturnType<typeof makeTestCtx>;

beforeAll(async () => { tdb = await createTestDb(); });
afterAll(async () => { await tdb.close(); });
beforeEach(async () => { await tdb.reset(); });

async function setup() {
  const t = makeTestCtx(tdb.db, MON_1PM);
  const { org } = await seedOrg(t.ctx);
  const mk = async (name: string, role: 'case_manager' | 'program_manager') =>
    (await t.ctx.db.insert(s.staff).values({ orgId: org.id, name, role, email: `${name}@x.test` }).returning())[0];
  return { t, org, dana: await mk('dana', 'case_manager'), priya: await mk('priya', 'program_manager') };
}
const say = async (t: TC, words: string[], from = N) => { for (const w of words) await handleInbound(t.ctx, from, ORG_NUMBER, w); };
const sent = (t: TC, to = N) => t.sms.sent.filter((m) => m.to === to).map((m) => m.body);
const person = async (t: TC, phone = N) => (await t.ctx.db.select().from(s.people).where(eq(s.people.phone, phone)))[0];
const alertKinds = async (t: TC) => (await t.ctx.db.select().from(s.alerts)).map((a) => a.kind).sort();
const visit = { when: '2026-11-25T10:00', provider: 'Northside Recovery Center', type: 'Treatment intake', place: '9 Main St' };

describe('shared-phone question at text sign-up (FR-38, US-26)', () => {
  it('is asked right after YES, before any plan link is sent', async () => {
    const { t } = await setup();
    await say(t, ['START', 'YES', 'Jordan Smith']);
    expect(sent(t).at(-1)).toMatch(/do other people use this phone\? Reply 1 if only you, or 2 if it is shared/);
    expect(sent(t).join(' ')).not.toContain('/p/');
    expect(await person(t)).toMatchObject({ status: 'active', chatState: 'awaiting_shared' });
  });

  it.each(['1', 'only me', 'no'])('"%s" means not shared and sign-up continues', async (answer) => {
    const { t } = await setup();
    await say(t, ['START', 'YES', 'Jordan Smith', answer, '3']);
    expect(await person(t)).toMatchObject({ sharedPhone: false, callsOnly: false, chatState: 'awaiting_mode' });
    expect(sent(t).at(-2)).toMatch(/You are signed up.*\/p\//s);
    expect(await alertKinds(t)).toEqual([]);
  });

  it('shared, keeping texts: asks the preference, then continues', async () => {
    const { t } = await setup();
    await say(t, ['START', 'YES', 'Jordan Smith', '2']);
    expect(sent(t).at(-1)).toMatch(/Reply 1 to keep getting texts, or 2 for phone calls only\. Reply STOP/);
    expect(sent(t).join(' ')).not.toContain('/p/');
    await say(t, ['1', '3']);
    expect(await person(t)).toMatchObject({ sharedPhone: true, callsOnly: false, chatState: 'awaiting_mode' });
  });

  it('shared, calls only: one confirmation with the 24/7 numbers, staff alerted, no link, no more updates', async () => {
    const { t, dana } = await setup();
    await say(t, ['START', 'YES', 'Jordan Smith', 'shared', 'calls']);
    const p = await person(t);
    expect(p).toMatchObject({ sharedPhone: true, callsOnly: true, chatState: null });
    expect(sent(t).at(-1)).toMatch(/^OK\. We will not send you updates by text.*911.*988.*211/s);
    expect(sent(t).join(' ')).not.toContain('/p/');
    expect(await alertKinds(t)).toEqual(['call_needed']);
    const before = sent(t).length;
    await ops.createAppointment(t.ctx, dana, p.id, visit);
    expect(sent(t)).toHaveLength(before);
  });

  it('someone on calls only who texts HELP still gets the safety numbers', async () => {
    const { t } = await setup();
    await say(t, ['START', 'YES', 'Jordan Smith', '2', '2', 'HELP']);
    expect(sent(t).at(-1)).toMatch(/We got your message.*911.*988.*211/s);
  });

  it('re-asks on an unclear answer; HELP alerts staff without losing the question; STOP ends it', async () => {
    const { t } = await setup();
    await say(t, ['START', 'YES', 'Jordan Smith', 'maybe']);
    expect(sent(t).at(-1)).toMatch(/^We did not understand that\. Reply 1 if only you/);
    await say(t, ['HELP']);
    expect(await alertKinds(t)).toEqual(['help']);
    expect((await person(t)).chatState).toBe('awaiting_shared');
    await say(t, ['STOP']);
    expect(await person(t)).toMatchObject({ status: 'stopped', chatState: null });
  });

  it('a visit staff add before the answer is held, then sent once they answer', async () => {
    const { t, dana } = await setup();
    await say(t, ['START', 'YES', 'Jordan Smith']);
    const before = sent(t).length;
    await ops.createAppointment(t.ctx, dana, (await person(t)).id, visit);
    expect(sent(t)).toHaveLength(before);
    expect((await person(t)).chatState).toBe('awaiting_shared');
    await say(t, ['1', '3']);
    expect(sent(t).at(-2)).toMatch(/Your next visit is in the next text/);
    expect(sent(t).at(-1)).toMatch(/Your next visit: Wed, Nov 25, 10:00 AM \(in [^)]+\)/);
  });

  it('START repeats the question after the window; silence for a day alerts staff', async () => {
    const { t } = await setup();
    await say(t, ['START', 'YES', 'Jordan Smith']);
    t.advance(11 * 60_000);
    await say(t, ['START']);
    expect(sent(t).at(-1)).toMatch(/do other people use this phone/);
    t.advance(25 * H);
    await sweep(t.ctx);
    const [a] = await t.ctx.db.select().from(s.alerts);
    expect(a.reason).toMatch(/Started signing up but did not finish/);
  });

  it('asks again on re-enrollment, even for someone who chose calls only before', async () => {
    const { t } = await setup();
    await say(t, ['START', 'YES', 'Jordan Smith', '2', '2', 'STOP', 'START', 'YES']);
    expect(await person(t)).toMatchObject({ callsOnly: false, chatState: 'awaiting_shared' });
    expect(sent(t).at(-1)).toMatch(/do other people use this phone/);
  });
});

describe('safety replies before and without enrollment (FR-4)', () => {
  it('HELP while still deciding gets the 24/7 numbers', async () => {
    const { t } = await setup();
    await say(t, ['START', 'HELP']);
    expect(sent(t).at(-1)).toMatch(/Reply YES to join.*911.*988.*211/s);
  });
  it('HELP from a stranger is always answered, even within the hourly limit', async () => {
    const { t } = await setup();
    await say(t, ['hello', 'HELP']);
    expect(sent(t)).toHaveLength(2);
    expect(sent(t)[1]).toMatch(/911.*988.*211/s);
  });
});

describe('wrong number (FR-40)', () => {
  it('deletes a self-enrolled record, sends nothing, and never messages the number again', async () => {
    const { t, dana } = await setup();
    await say(t, ['START', 'YES', 'Jordan Smith', '1', 'phone', '1']);
    const before = sent(t).length;
    await say(t, ['Wrong number']);
    expect(sent(t)).toHaveLength(before);
    for (const table of [s.people, s.consents, s.appointments, s.messages, s.alerts]) {
      expect(await t.ctx.db.select().from(table)).toHaveLength(0);
    }
    await say(t, ['hello', 'HELP', 'YES']);
    expect(sent(t)).toHaveLength(before);
    await expect(ops.addPerson(t.ctx, dana, { name: 'X', phone: N, consent: true })).rejects.toThrow(/wrong number/);
    const log = await t.ctx.db.select().from(s.auditLog).where(eq(s.auditLog.action, 'person.wrong_number_deleted'));
    expect(log).toHaveLength(1);
  });

  it('keeps a staff-added client but removes the number and asks staff for the right one', async () => {
    const { t, dana } = await setup();
    const added = await ops.addPerson(t.ctx, dana, { name: 'Client', phone: N, consent: true, appointment: visit });
    const before = sent(t).length;
    await say(t, ['Sorry, wrong number']);
    const [row] = await t.ctx.db.select().from(s.people).where(eq(s.people.id, added.id));
    expect(row).toMatchObject({ name: 'Client', phone: null, chatState: null });
    expect(await t.ctx.db.select().from(s.appointments)).toHaveLength(1);
    expect(await t.ctx.db.select().from(s.messages)).toHaveLength(0);
    expect(await alertKinds(t)).toEqual(['wrong_number']);
    await ops.updateAppointment(t.ctx, dana, (await t.ctx.db.select().from(s.appointments))[0].id, { ...visit, when: '2026-11-27T09:00' });
    expect(sent(t)).toHaveLength(before);
    await expect(ops.updatePerson(t.ctx, dana, added.id, { type: 'phone', phone: N })).rejects.toThrow(/wrong number/);
  });

  it.each(['You have the wrong number.', 'WRONG PERSON'])('acts on "%s"', async (message) => {
    const { t } = await setup();
    await say(t, ['START', 'YES', 'Jordan Smith', '1', message]);
    expect(await t.ctx.db.select().from(s.people)).toHaveLength(0);
  });

  it.each(['I gave you the wrong number yesterday', 'is that the wrong number for the bus', 'wrong'])('does not delete on "%s"', async (message) => {
    const { t } = await setup();
    await say(t, ['START', 'YES', 'Jordan Smith', '1', 'phone', '1', message]);
    expect(await t.ctx.db.select().from(s.people)).toHaveLength(1);
  });

  it('the owner can still choose to join by texting START, and the fingerprint holds no phone number', async () => {
    const { t } = await setup();
    await say(t, ['wrong number']);
    const [row] = await t.ctx.db.select().from(s.suppressedNumbers);
    expect(row.phoneHash).not.toContain(N);
    expect(sent(t)).toHaveLength(0);
    await say(t, ['START']);
    expect(sent(t).at(-1)).toMatch(/Reply YES to join/);
    expect(await t.ctx.db.select().from(s.suppressedNumbers)).toHaveLength(0);
  });
});

describe('release date', () => {
  it('accepts a real past day, and refuses far-future or impossible dates', async () => {
    const { t, dana } = await setup();
    const base = { name: 'R', phone: '', noPhone: true, consent: true };
    // A date a little ahead is allowed (the person is due out; nothing is sent until then). One far away is probably a typo.
    await expect(ops.addPerson(t.ctx, dana, { ...base, releasedOn: '2027-06-01' })).rejects.toThrow(/more than 90 days/);
    await expect(ops.addPerson(t.ctx, dana, { ...base, releasedOn: '2026-02-30' })).rejects.toThrow(/real date/);
    await expect(ops.addPerson(t.ctx, dana, { ...base, releasedOn: '1926-02-03' })).rejects.toThrow(/year/);
    const p = await ops.addPerson(t.ctx, dana, { ...base, releasedOn: '2026-11-23' });
    expect(p.releasedOn).toBe('2026-11-23');
    await ops.updatePerson(t.ctx, dana, p.id, {
      type: 'details', name: 'R', notes: '', sharedPhone: false, callsOnly: false, backupContact: '', releasedOn: '',
    });
    expect((await t.ctx.db.select().from(s.people))[0].releasedOn).toBeNull();
  });

  it.each([
    ['2026-11-16', 0], // seven days after release ended Nov 23, so a Nov 24 visit is too late
    ['2026-11-17', 1], // Nov 24 is the seventh day
    ['', 1], // no release date: counted from the join date
  ])('outcomes count 7 days from release date "%s" -> %i kept', async (releasedOn, expected) => {
    const { t, dana, priya } = await setup();
    await ops.addPerson(t.ctx, dana, { name: 'R', phone: '', noPhone: true, consent: true, releasedOn, appointment: { ...visit, when: '2026-11-24T23:00' } });
    t.advance(40 * H);
    await ops.recordOutcome(t.ctx, dana, (await t.ctx.db.select().from(s.appointments))[0].id, 'kept');
    const o = await outcomes(t.ctx, priya, 30);
    expect(o.keptWithin7).toBe(expected);
    expect(o.withReleaseDate).toBe(releasedOn ? 1 : 0);
  });
});

describe('background scheduler', () => {
  const secret = 'a-long-enough-secret-value';
  it('the web trigger needs the exact secret, and stays closed without one', () => {
    expect(authorizedCron(`Bearer ${secret}`, secret)).toBe(true);
    expect(authorizedCron('Bearer wrong', secret)).toBe(false);
    expect(authorizedCron(null, secret)).toBe(false);
    expect(authorizedCron('Bearer ', '')).toBe(false);
    expect(authorizedCron('Bearer undefined', undefined)).toBe(false);
    expect(authorizedCron('Bearer short', 'short')).toBe(false);
  });
  it('never overlaps itself, and recovers after a failure', async () => {
    let release!: () => void;
    let runs = 0;
    const run = singleFlight(() => { runs++; return new Promise<void>((r) => { release = r; }); });
    const first = run();
    expect(await run()).toBe(false);
    release();
    expect(await first).toBe(true);
    const failing = singleFlight(async () => { throw new Error('x'); });
    await expect(failing()).rejects.toThrow('x');
    await expect(failing()).rejects.toThrow('x'); // ran again rather than being stuck as "running"
    expect(runs).toBe(1);
  });
});

describe('database security', () => {
  it('every table has row-level security on, so the public Supabase API can read nothing', async () => {
    expect(await tdb.tablesWithoutRls()).toEqual([]);
  });
});
