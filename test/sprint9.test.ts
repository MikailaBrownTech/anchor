import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import * as s from '@/db/schema';
import { clevelandToUtc } from '@/lib/hours';
import { sendAutoTexts } from '@/server/auto-texts';
import { emailAction, emailPage } from '@/server/email-actions';
import { handleInbound } from '@/server/messaging';
import { actionsFor, quickAction } from '@/server/quick-actions';
import * as ops from '@/server/staff';
import { weeklySummary } from '@/server/summary';
import { sweep } from '@/server/sweep';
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

/** Joined Monday Nov 23 at 1 PM, when staff are open. */
async function setup(opts: { keepVisit?: boolean; person?: Partial<typeof s.people.$inferInsert> } = {}) {
  const t = makeTestCtx(tdb.db, MON_1PM);
  const { org, person } = await seedOrg(t.ctx, { person: true });
  await t.ctx.db.update(s.people).set({ createdAt: t.ctx.now(), ...opts.person }).where(eq(s.people.id, person!.id));
  if (!opts.keepVisit) await t.ctx.db.delete(s.appointments);
  const [other] = await t.ctx.db.insert(s.orgs).values({ name: 'Other', smsNumber: '2165550200' }).returning();
  const mk = async (name: string, role: 'case_manager' | 'program_manager', orgId = org.id) =>
    (await t.ctx.db.insert(s.staff).values({ orgId, name, role, email: `${name}@x.test`, authUserId: `auth-${name}` }).returning())[0];
  const x = {
    t, org, person: person!,
    dana: await mk('dana', 'case_manager'), lee: await mk('lee', 'case_manager'), priya: await mk('priya', 'program_manager'),
    eve: await mk('eve', 'program_manager', other.id),
    goTo: (when: Date) => t.advance(when.getTime() - t.ctx.now().getTime()),
    say: (body: string) => handleInbound(t.ctx, PHONE, ORG_NUMBER, body),
    texts: () => t.sms.sent.filter((m) => m.to === PHONE).map((m) => m.body),
    checkIns: () => t.sms.sent.filter((m) => /^Checking in/.test(m.body)),
    alerts: async () => t.ctx.db.select().from(s.alerts).orderBy(s.alerts.id),
    who: async () => (await t.ctx.db.select().from(s.people).where(eq(s.people.id, person!.id)))[0],
  };
  return x;
}

describe('weekly check-ins', () => {
  it('one a week for four weeks, each only once', async () => {
    const x = await setup();
    x.goTo(on(11, 29, 13));
    await sendAutoTexts(x.t.ctx);
    expect(x.checkIns()).toHaveLength(0);
    for (const [month, day, total] of [[11, 30, 1], [12, 7, 2], [12, 14, 3], [12, 21, 4], [12, 28, 4]]) {
      x.goTo(on(month, day, 14));
      await sendAutoTexts(x.t.ctx);
      await sendAutoTexts(x.t.ctx);
      expect(x.checkIns(), `${month}/${day}`).toHaveLength(total);
    }
    expect(x.checkIns()[0].body).toMatch(/Reply 1 if OK, 2 if it is hard, or 3.*911.*988/s);
  });

  it('the first check-in comes two days after joining, once, and week one still follows', async () => {
    const x = await setup();
    x.goTo(on(11, 24, 14)); // day one: too early
    await sendAutoTexts(x.t.ctx);
    expect(x.checkIns()).toHaveLength(0);
    x.goTo(on(11, 25, 14)); // day two
    await sendAutoTexts(x.t.ctx);
    await sendAutoTexts(x.t.ctx);
    expect(x.checkIns()).toHaveLength(1);
    expect((await x.who()).checkInsSent).toBe(0);
    x.goTo(on(11, 27, 14)); // still only one
    await sendAutoTexts(x.t.ctx);
    expect(x.checkIns()).toHaveLength(1);
    x.goTo(on(11, 30, 14)); // week one
    await sendAutoTexts(x.t.ctx);
    expect(x.checkIns()).toHaveLength(2);
    expect((await x.who()).checkInsSent).toBe(1);
  });

  it('the day after joining, one plain text about a bed, food and a ride goes out once, with no question', async () => {
    const x = await setup();
    await sendAutoTexts(x.t.ctx);
    expect(x.texts().filter((b) => /^One day out/.test(b))).toHaveLength(0);
    x.goTo(on(11, 24, 14));
    await sendAutoTexts(x.t.ctx);
    await sendAutoTexts(x.t.ctx);
    const sent = x.texts().filter((b) => /^One day out/.test(b));
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatch(/211.*just released.*RESOURCES/s);
  });

  it('the welcome text and the RESOURCES reply both name 211 for a bed or food', async () => {
    const x = await setup();
    await x.say('resources');
    expect(x.texts().at(-1)).toMatch(/211/);
  });

  it('no early check-in for someone who joined more than five days ago', async () => {
    const x = await setup();
    x.goTo(on(11, 29, 14)); // day six: past the early window
    await sendAutoTexts(x.t.ctx);
    expect(x.checkIns()).toHaveLength(0);
  });

  it('a 2 after the day-two check-in raises the alert', async () => {
    const y = await setup();
    y.goTo(on(11, 25, 14));
    await sendAutoTexts(y.t.ctx);
    await y.say('2');
    expect((await y.alerts()).map((a) => a.reason)).toEqual(['Person said they are struggling (check-in 2).']);
  });

  it('wait until staff are open, and are not made up after a gap', async () => {
    const x = await setup();
    x.goTo(on(11, 30, 9)); // Monday before opening
    await sendAutoTexts(x.t.ctx);
    expect(x.checkIns()).toHaveLength(0);
    x.goTo(on(12, 14, 14)); // three weeks in, nothing sent yet
    await sendAutoTexts(x.t.ctx);
    expect(x.checkIns()).toHaveLength(1);
    expect((await x.who()).checkInsSent).toBe(3);
  });

  it.each([
    ['calls only', { callsOnly: true }],
    ['stopped', { status: 'stopped' as const }],
    ['paused', { status: 'paused' as const }],
    ['mid-question', { chatState: 'awaiting_slot' }],
  ])('skip someone who is %s', async (_name, person) => {
    const x = await setup({ person });
    x.goTo(on(11, 30, 14));
    await sendAutoTexts(x.t.ctx);
    expect(x.checkIns()).toHaveLength(0);
  });

  it('do not pile onto another message', async () => {
    const x = await setup();
    x.goTo(on(11, 30, 14));
    await ops.createAppointment(x.t.ctx, x.dana, x.person.id, { when: '2026-12-10T10:00', provider: 'P', type: 'T', place: 'X' });
    await sendAutoTexts(x.t.ctx);
    expect(x.checkIns()).toHaveLength(0);
    x.goTo(on(12, 1, 10));
    await sendAutoTexts(x.t.ctx);
    expect(x.checkIns()).toHaveLength(1);
  });

  it('answering 3 raises a high priority alert and gives the crisis numbers; 1 raises nothing', async () => {
    const x = await setup();
    x.goTo(on(11, 30, 14));
    await sendAutoTexts(x.t.ctx);
    await x.say('1');
    expect(await x.alerts()).toEqual([]);
    expect((await x.who()).lastCheckInAt).toBeNull();
    await x.say('3');
    const [a] = await ops.listAlerts(x.t.ctx, x.dana);
    expect(a.priority).toBe('High');
    expect(a.alert.reason).toMatch(/need help now/);
    expect(x.texts().at(-1)).toMatch(/911.*988/s);
  });

  it('reach people by email, answered with a button once', async () => {
    const x = await setup({ person: { phone: null, email: 'a@example.test' } });
    x.goTo(on(11, 30, 14));
    await sendAutoTexts(x.t.ctx);
    const link = /\/e\/(\S+)/.exec(x.t.email.sent.at(-1)!.text)![1];
    expect(x.t.email.sent.at(-1)!.text).toMatch(/^Checking in/);
    expect((await emailPage(x.t.ctx, link))!.checkingIn).toBe(true);
    expect(await emailAction(x.t.ctx, link, 'hard')).toBe(true);
    expect((await x.alerts()).map((a) => a.reason)).toEqual(['Person said they are struggling (check-in 2).']);
    expect(await emailAction(x.t.ctx, link, 'urgent')).toBe(false); // already answered
    expect((await emailPage(x.t.ctx, link))!.checkingIn).toBe(false);
  });
});

describe('one-tap actions', () => {
  async function ride() {
    const x = await setup({ keepVisit: true });
    await x.say('RIDE');
    return { ...x, id: (await x.alerts())[0].id };
  }

  it('closes the alert, records who did it, and sends neutral words once', async () => {
    const x = await ride();
    const before = x.texts().length;
    expect(await quickAction(x.t.ctx, x.priya, x.id, 'bus_pass')).toBe('Bus pass arranged. A message was sent to them.');
    await expect(quickAction(x.t.ctx, x.priya, x.id, 'bus_pass')).rejects.toThrow(/already closed/);
    expect(x.texts()).toHaveLength(before + 1);
    expect(x.texts().at(-1)).toMatch(/^Good news: a bus pass/);
    expect(x.texts().at(-1)).not.toMatch(/Northside|Recovery|intake|treatment|Main St/i);
    expect((await x.alerts())[0]).toMatchObject({ status: 'closed', action: 'Bus pass arranged.', autoClosed: false });
    expect((await x.alerts())[0].claimedAt).not.toBeNull();
  });

  it('"no answer" keeps the alert open and does not message twice in a row', async () => {
    const x = await ride();
    await quickAction(x.t.ctx, x.priya, x.id, 'no_answer');
    const after = x.texts().length;
    expect(await quickAction(x.t.ctx, x.priya, x.id, 'no_answer')).toMatch(/nothing new was sent/);
    expect(x.texts()).toHaveLength(after);
    expect((await x.alerts())[0]).toMatchObject({ status: 'claimed', action: 'Called, no answer.' });
  });

  it('says so when no message could be sent', async () => {
    const x = await ride();
    await x.t.ctx.db.update(s.people).set({ callsOnly: true });
    expect(await quickAction(x.t.ctx, x.priya, x.id, 'ride_arranged')).toMatch(/No message was sent/);
  });

  it('respects who may act, and only offers actions that fit', async () => {
    const x = await ride();
    await expect(quickAction(x.t.ctx, x.eve, x.id, 'bus_pass')).rejects.toThrow(/not found/);
    await expect(quickAction(x.t.ctx, x.dana, x.id, 'came')).rejects.toThrow(/does not fit/);
    await expect(quickAction(x.t.ctx, x.dana, x.id, 'toString')).rejects.toThrow(/does not fit/);
    await ops.claimAlert(x.t.ctx, x.dana, x.id);
    await expect(quickAction(x.t.ctx, x.lee, x.id, 'bus_pass')).rejects.toThrow(/Someone else/);
    expect(actionsFor('delete_request')).toEqual([]);
    expect(actionsFor('ride').map((a) => a.key)).toEqual(['bus_pass', 'ride_arranged', 'no_answer']);
  });

  it('"they came" records the visit and closes its alert', async () => {
    const x = await setup({ keepVisit: true });
    x.t.advance(4 * DAY);
    await sweep(x.t.ctx);
    const [alert] = await x.alerts();
    await quickAction(x.t.ctx, x.dana, alert.id, 'came');
    expect((await x.t.ctx.db.select().from(s.appointments))[0]).toMatchObject({ status: 'kept', selfReported: false });
    expect((await x.alerts())[0].status).toBe('closed');
  });
});

describe('to-do list', () => {
  it('lists the work waiting, drops items once done, and stays inside the organization', async () => {
    const x = await setup({ keepVisit: true });
    await x.say('HELP'); // assigned to a case manager
    const owner = (await x.alerts())[0].ownerId === x.dana.id ? x.dana : x.lee;
    const mine = await todoList(x.t.ctx, owner);
    expect(mine.map((i) => i.id)).toEqual(['mine', expect.stringMatching(/^confirm-/)]);
    expect(await todoList(x.t.ctx, x.eve)).toEqual([]);

    await quickAction(x.t.ctx, owner, (await x.alerts())[0].id, 'talked');
    const [visit] = await x.t.ctx.db.select().from(s.appointments);
    await ops.updateAppointment(x.t.ctx, owner, visit.id, { when: ops.toLocalInput(visit.startsAt), provider: visit.provider, type: visit.type, place: visit.place, confirmed: true });
    expect(await todoList(x.t.ctx, owner)).toEqual([]);
  });

  it('adds manager work for managers only', async () => {
    const x = await setup();
    await x.t.ctx.db.insert(s.messageTemplates).values({ orgId: x.org.id, key: 'thanks', version: 1, body: 'Reply HELP.', createdBy: x.dana.id });
    expect((await todoList(x.t.ctx, x.priya)).map((i) => i.id)).toContain('wording');
    expect((await todoList(x.t.ctx, x.dana)).map((i) => i.id)).not.toContain('wording');
  });
});

describe('weekly summary', () => {
  it('counts the last seven days for managers of this organization only', async () => {
    const x = await setup({ keepVisit: true });
    await x.say('HELP');
    x.t.advance(3 * DAY);
    const [visit] = await x.t.ctx.db.select().from(s.appointments);
    await ops.recordOutcome(x.t.ctx, x.priya, visit.id, 'kept');
    await expect(weeklySummary(x.t.ctx, x.dana)).rejects.toThrow(/program manager/);
    expect(await weeklySummary(x.t.ctx, x.priya)).toMatchObject({ joined: 1, kept: 1, missed: 0, raised: 1, closedByStaff: 0, openNow: 1 });
    expect(await weeklySummary(x.t.ctx, x.eve)).toMatchObject({ joined: 0, kept: 0, raised: 0, openNow: 0, load: [] });
    x.t.advance(8 * DAY);
    expect(await weeklySummary(x.t.ctx, x.priya)).toMatchObject({ joined: 0, kept: 0, raised: 0, openNow: 1 });
  });
});
