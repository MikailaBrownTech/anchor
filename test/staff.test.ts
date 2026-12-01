import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import * as s from '@/db/schema';
import { handleInbound } from '@/server/messaging';
import * as ops from '@/server/staff';
import { sweep } from '@/server/sweep';
import { createTestDb, makeTestCtx, seedOrg, ORG_NUMBER, MON_1PM, SAT_NOON } from './helpers/testdb';

const PHONE = '2165550111';
let tdb: Awaited<ReturnType<typeof createTestDb>>;
type TC = ReturnType<typeof makeTestCtx>;

beforeAll(async () => { tdb = await createTestDb(); });
afterAll(async () => { await tdb.close(); });
beforeEach(async () => { await tdb.reset(); });

const H = 3_600_000;
const text = (t: TC, body: string, from = PHONE) => handleInbound(t.ctx, from, ORG_NUMBER, body);
const sentTo = (t: TC, to: string) => t.sms.sent.filter((m) => m.to === to).map((m) => m.body);
const kinds = async (t: TC) => (await t.ctx.db.select().from(s.alerts)).filter((a) => a.status !== 'closed').map((a) => a.kind).sort();
const personById = async (t: TC, id: number) => (await t.ctx.db.select().from(s.people).where(eq(s.people.id, id)))[0];

/** Org with an enrolled person, a case manager and a program manager, plus a second organization. */
async function setup(start: string = MON_1PM) {
  const t = makeTestCtx(tdb.db, start);
  const { org, person } = await seedOrg(t.ctx, { person: true });
  const mk = async (orgId: number, name: string, role: 'case_manager' | 'program_manager') =>
    (await t.ctx.db.insert(s.staff).values({ orgId, name, role, email: `${name.toLowerCase()}@x.test` }).returning())[0];
  const [other] = await t.ctx.db.insert(s.orgs).values({ name: 'Other', smsNumber: '2165550200' }).returning();
  return {
    t, org, person: person!,
    dana: await mk(org.id, 'Dana', 'case_manager'),
    lee: await mk(org.id, 'Lee', 'case_manager'),
    priya: await mk(org.id, 'Priya', 'program_manager'),
    outsider: await mk(other.id, 'Eve', 'program_manager'),
  };
}
const visit = { when: '2026-11-25T10:00', provider: 'Northside Recovery Center', type: 'Treatment intake', place: '9 Main St' };

describe('adding a person (US-6)', () => {
  it('records consent from the staff member and texts the person their visit, in neutral words', async () => {
    const { t, dana } = await setup();
    const p = await ops.addPerson(t.ctx, dana, { name: 'AB', phone: '(216) 555-0333', consent: true, appointment: visit });
    expect(p.status).toBe('active');
    const [c] = await t.ctx.db.select().from(s.consents).where(eq(s.consents.personId, p.id));
    expect(c.recordedBy).toBe(`staff:${dana.id}`);
    const texts = sentTo(t, '2165550333');
    expect(texts).toHaveLength(2);
    expect(texts[1]).toMatch(/Your next visit: Wed, Nov 25, 10:00 AM/);
    expect(texts.join(' ')).not.toMatch(/Northside|Recovery|intake|treatment|Main St/i);
  });

  it('with no visit, the person is offered a time with a case manager', async () => {
    const { t, dana } = await setup();
    await ops.addPerson(t.ctx, dana, { name: 'CD', phone: '2165550333', consent: true });
    expect(sentTo(t, '2165550333').at(-1)).toMatch(/^Next step: talk with our team/);
  });

  it('calls-only people are added but never texted', async () => {
    const { t, dana } = await setup();
    await ops.addPerson(t.ctx, dana, { name: 'EF', phone: '2165550333', consent: true, callsOnly: true, sharedPhone: true });
    expect(sentTo(t, '2165550333')).toHaveLength(0);
  });

  it('refuses missing consent, bad numbers, duplicates, past visit times and numbers that texted STOP', async () => {
    const { t, dana } = await setup();
    const base = { name: 'X', phone: '2165550333', consent: true };
    await expect(ops.addPerson(t.ctx, dana, { ...base, consent: false })).rejects.toThrow(/consent/i);
    await expect(ops.addPerson(t.ctx, dana, { ...base, phone: '123' })).rejects.toThrow(/10-digit/);
    await expect(ops.addPerson(t.ctx, dana, { ...base, phone: PHONE })).rejects.toThrow(/already enrolled/);
    await expect(ops.addPerson(t.ctx, dana, { ...base, appointment: { ...visit, when: '2020-01-01T10:00' } })).rejects.toThrow(/future/);
    expect(await t.ctx.db.select().from(s.people)).toHaveLength(1); // nothing half-created
    await text(t, 'STOP');
    await expect(ops.addPerson(t.ctx, dana, { ...base, phone: PHONE })).rejects.toThrow(/STOP/);
  });
});

describe('alerts (US-8, US-10)', () => {
  it('only one person can claim an alert', async () => {
    const { t, dana, lee } = await setup();
    await text(t, 'HELP');
    const [{ alert }] = await ops.listAlerts(t.ctx, dana);
    expect(await ops.claimAlert(t.ctx, dana, alert.id)).toBe(true);
    expect(await ops.claimAlert(t.ctx, lee, alert.id)).toBe(false);
  });

  it('closing needs an action and a listed reason; case managers must own it, program managers need not', async () => {
    const { t, dana, lee, priya } = await setup();
    await text(t, 'HELP');
    const [{ alert }] = await ops.listAlerts(t.ctx, dana);
    await expect(ops.closeAlert(t.ctx, dana, alert.id, { action: 'called' })).rejects.toThrow(/Claim/);
    await ops.claimAlert(t.ctx, dana, alert.id);
    await expect(ops.closeAlert(t.ctx, lee, alert.id, { action: 'called' })).rejects.toThrow(/Claim/);
    await expect(ops.closeAlert(t.ctx, dana, alert.id, { action: '  ' })).rejects.toThrow(/what you did/);
    await expect(ops.closeAlert(t.ctx, dana, alert.id, { action: 'called', failureReason: 'weather' })).rejects.toThrow(/list/);
    await ops.closeAlert(t.ctx, priya, alert.id, { action: 'Arranged a bus pass', failureReason: 'no ride' });
    expect(await ops.listAlerts(t.ctx, dana)).toHaveLength(0);
    await expect(ops.closeAlert(t.ctx, priya, alert.id, { action: 'again' })).rejects.toThrow(/already closed/);
  });
});

describe('visits (FR-30 to FR-32)', () => {
  it('adding, moving and cancelling a visit each texts the person; confirming alone does not', async () => {
    const { t, dana, person } = await setup();
    const a = await ops.createAppointment(t.ctx, dana, person.id, visit);
    expect(sentTo(t, PHONE).at(-1)).toMatch(/Your next visit: Wed, Nov 25, 10:00 AM/);
    await ops.updateAppointment(t.ctx, dana, a.id, { ...visit, confirmed: true });
    expect(sentTo(t, PHONE)).toHaveLength(1);
    await ops.updateAppointment(t.ctx, dana, a.id, { ...visit, when: '2026-11-27T09:00' });
    expect(sentTo(t, PHONE).at(-1)).toMatch(/Your visit changed\. New time: Fri, Nov 27, 9:00 AM/);
    await ops.cancelAppointment(t.ctx, dana, a.id);
    expect(sentTo(t, PHONE).at(-1)).toMatch(/Your visit was cancelled/);
    expect(sentTo(t, PHONE).join(' ')).not.toMatch(/Northside|intake|Main St/i);
    await expect(ops.cancelAppointment(t.ctx, dana, a.id)).rejects.toThrow(/closed out/);
  });

  it('adding a visit ends a half-finished time booking', async () => {
    const { t, dana, person } = await setup();
    await t.ctx.db.update(s.people).set({ chatState: 'awaiting_mode' }).where(eq(s.people.id, person.id));
    await ops.createAppointment(t.ctx, dana, person.id, visit);
    expect((await personById(t, person.id)).chatState).toBeNull();
  });

  it('outcomes: not before the visit; missed needs a reason; recording closes the outcome alert', async () => {
    const { t, dana, person } = await setup();
    const [appt] = await t.ctx.db.select().from(s.appointments);
    await expect(ops.recordOutcome(t.ctx, dana, appt.id, 'kept')).rejects.toThrow(/not happened/);
    t.advance(51 * H); // three hours after: the person still has the rest of the day to answer
    await sweep(t.ctx);
    expect(await kinds(t)).not.toContain('missed');
    t.advance(22 * H);
    await sweep(t.ctx);
    expect(await kinds(t)).toContain('missed');
    await expect(ops.recordOutcome(t.ctx, dana, appt.id, 'missed', 'nope')).rejects.toThrow(/list/);
    await ops.recordOutcome(t.ctx, dana, appt.id, 'missed', 'no ID');
    expect(await kinds(t)).not.toContain('missed');
    const [after] = await t.ctx.db.select().from(s.appointments);
    expect(after).toMatchObject({ status: 'missed', missedReason: 'no ID' });
    expect((await personById(t, person.id)).id).toBe(person.id);
  });
});

describe('changing a person', () => {
  it('a new number gets a test text and the old one stops receiving', async () => {
    const { t, dana, person } = await setup();
    await ops.updatePerson(t.ctx, dana, person.id, { type: 'phone', phone: '216-555-0444' });
    expect(sentTo(t, '2165550444')[0]).toMatch(/Test message to check your number/);
    await ops.createAppointment(t.ctx, dana, person.id, visit);
    expect(sentTo(t, PHONE)).toHaveLength(0);
  });

  it('pause stops texts, resume restores them, withdrawal is final for staff', async () => {
    const { t, dana, person } = await setup();
    await ops.updatePerson(t.ctx, dana, person.id, { type: 'pause' });
    await ops.createAppointment(t.ctx, dana, person.id, visit);
    expect(sentTo(t, PHONE)).toHaveLength(0);
    await ops.updatePerson(t.ctx, dana, person.id, { type: 'resume' });
    expect((await personById(t, person.id)).status).toBe('active');
    await ops.updatePerson(t.ctx, dana, person.id, { type: 'withdraw' });
    expect((await personById(t, person.id)).status).toBe('stopped');
    await expect(ops.updatePerson(t.ctx, dana, person.id, { type: 'resume' })).rejects.toThrow(/STOP/);
    await expect(ops.createAppointment(t.ctx, dana, person.id, visit)).rejects.toThrow(/STOP/);
  });
});

describe('privacy (FR-33, US-12, NFR-1)', () => {
  it('another organization cannot see or change anything', async () => {
    const { t, dana, outsider, person } = await setup();
    await text(t, 'HELP');
    const [{ alert }] = await ops.listAlerts(t.ctx, dana);
    const [appt] = await t.ctx.db.select().from(s.appointments);
    expect(await ops.listAlerts(t.ctx, outsider)).toHaveLength(0);
    expect(await ops.caseload(t.ctx, outsider)).toHaveLength(0);
    expect(await ops.getPerson(t.ctx, outsider, person.id)).toBeNull();
    expect(await ops.personRecord(t.ctx, outsider, person.id)).toBeNull();
    expect(await ops.getAlert(t.ctx, outsider, alert.id)).toBeNull();
    expect(await ops.claimAlert(t.ctx, outsider, alert.id)).toBe(false);
    await expect(ops.closeAlert(t.ctx, outsider, alert.id, { action: 'x' })).rejects.toThrow(/not found/);
    await expect(ops.createAppointment(t.ctx, outsider, person.id, visit)).rejects.toThrow(/not found/);
    await expect(ops.cancelAppointment(t.ctx, outsider, appt.id)).rejects.toThrow(/not found/);
    await expect(ops.updatePerson(t.ctx, outsider, person.id, { type: 'withdraw' })).rejects.toThrow(/not found/);
  });

  it('only program managers see the team and audit log, and views and changes are logged', async () => {
    const { t, dana, priya, person } = await setup();
    await expect(ops.teamAndAudit(t.ctx, dana)).rejects.toThrow(/program manager/);
    await ops.personRecord(t.ctx, dana, person.id);
    await ops.updatePerson(t.ctx, dana, person.id, { type: 'pause' });
    const { log } = await ops.teamAndAudit(t.ctx, priya);
    expect(log.map((l) => l.entry.action)).toEqual(expect.arrayContaining(['view.person', 'person.pause']));
    expect(log.every((l) => l.entry.orgId === priya.orgId)).toBe(true);
  });
});

describe('caseload order (FR-10)', () => {
  it('puts people with alerts first', async () => {
    const { t, dana } = await setup();
    await ops.addPerson(t.ctx, dana, { name: 'Aaron', phone: '2165550333', consent: true, appointment: { ...visit, when: '2026-11-24T09:00' } });
    await text(t, 'HELP'); // the seeded person, whose visit is later
    const rows = await ops.caseload(t.ctx, dana);
    expect(rows.map((r) => r.person.name)).toEqual(['Test Person', 'Aaron']);
  });
});

describe('timed alerts (FR-8, FR-9)', () => {
  it('no reply for 24 hours raises one alert; a reply in time raises none', async () => {
    const { t, dana, person } = await setup();
    await ops.createAppointment(t.ctx, dana, person.id, { ...visit, when: '2026-12-04T10:00' });
    t.advance(23 * H);
    await sweep(t.ctx);
    expect(await kinds(t)).toEqual([]);
    t.advance(2 * H);
    await sweep(t.ctx);
    await sweep(t.ctx); // running twice must not double count
    expect(await kinds(t)).toEqual(['no_reply']);
    expect((await personById(t, person.id)).missedReplies).toBe(1);
  });

  it('a text that was never delivered does not count as "no reply"', async () => {
    const { t, dana, person } = await setup();
    await t.ctx.db.update(s.people).set({ phone: '2165550000' }).where(eq(s.people.id, person.id)); // the mock fails these
    await ops.createAppointment(t.ctx, dana, person.id, { ...visit, when: '2026-12-04T10:00' });
    t.advance(25 * H);
    await sweep(t.ctx);
    expect(await kinds(t)).toEqual(['undelivered']);
    expect((await personById(t, person.id)).missedReplies).toBe(0);
  });

  it('a reply cancels the no-reply alert', async () => {
    const { t, dana, person } = await setup();
    await ops.createAppointment(t.ctx, dana, person.id, { ...visit, when: '2026-12-04T10:00' });
    await text(t, 'YES');
    t.advance(25 * H);
    await sweep(t.ctx);
    expect(await kinds(t)).toEqual([]);
  });

  it('an unfinished time booking is flagged; a confirmed booking is not', async () => {
    const t = makeTestCtx(tdb.db, MON_1PM);
    await seedOrg(t.ctx);
    for (const w of ['START', 'YES', '1']) await text(t, w, '2165550999');
    for (const w of ['START', 'YES', '1', 'phone', '3']) await text(t, w, '2165550888');
    t.advance(25 * H);
    await sweep(t.ctx);
    const alerts = await t.ctx.db.select().from(s.alerts);
    expect(alerts).toHaveLength(1);
    expect(alerts[0].reason).toMatch(/did not finish/);
    expect((await personById(t, alerts[0].personId)).phone).toBe('2165550999');
  });

  it('three unanswered texts in a row mark the person unreachable and stop texts', async () => {
    const { t, dana, person } = await setup();
    await t.ctx.db.update(s.people).set({ missedReplies: 2 }).where(eq(s.people.id, person.id));
    await ops.createAppointment(t.ctx, dana, person.id, { ...visit, when: '2026-12-04T10:00' });
    t.advance(25 * H);
    await sweep(t.ctx);
    expect((await personById(t, person.id)).status).toBe('unreachable');
  });

  it('the sweep never sends a text', async () => {
    const { t, dana, person } = await setup();
    await ops.createAppointment(t.ctx, dana, person.id, { ...visit, when: '2026-12-04T10:00' });
    const before = t.sms.sent.length;
    t.advance(30 * 24 * H);
    await sweep(t.ctx);
    expect(t.sms.sent).toHaveLength(before);
  });

  it('a passed visit raises the outcome alert only once, even after it is closed', async () => {
    const { t, dana, priya } = await setup();
    t.advance(73 * H);
    await sweep(t.ctx);
    const [{ alert }] = (await ops.listAlerts(t.ctx, dana)).filter((x) => x.alert.kind === 'missed');
    await ops.closeAlert(t.ctx, priya, alert.id, { action: 'Waiting on provider' });
    await sweep(t.ctx);
    expect(await kinds(t)).not.toContain('missed');
  });

  it('escalation counts staffed time only: a weekend alert escalates an hour after Monday opening', async () => {
    const { t, dana } = await setup(SAT_NOON);
    await text(t, 'HELP');
    t.advance(47 * H); // Monday 11:00 AM, still closed
    await sweep(t.ctx);
    expect((await ops.listAlerts(t.ctx, dana))[0].alert.escalated).toBe(false);
    t.advance(1.5 * H); // Monday 12:30 PM: 30 staffed minutes
    await sweep(t.ctx);
    expect((await ops.listAlerts(t.ctx, dana))[0].alert.escalated).toBe(false);
    t.advance(0.75 * H); // Monday 1:15 PM
    await sweep(t.ctx);
    expect((await ops.listAlerts(t.ctx, dana))[0].alert.escalated).toBe(true);
  });

  it('a claimed alert does not escalate', async () => {
    const { t, dana } = await setup();
    await text(t, 'HELP');
    const [{ alert }] = await ops.listAlerts(t.ctx, dana);
    await ops.claimAlert(t.ctx, dana, alert.id);
    t.advance(3 * H);
    await sweep(t.ctx);
    expect((await ops.listAlerts(t.ctx, dana))[0].alert.escalated).toBe(false);
  });
});
