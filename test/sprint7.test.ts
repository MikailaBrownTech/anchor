import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import * as s from '@/db/schema';
import { clevelandToUtc } from '@/lib/hours';
import { priorityOf } from '@/lib/priority';
import { PHONE_PLACE } from '@/server/booking';
import { sendAutoTexts } from '@/server/auto-texts';
import { handleInbound } from '@/server/messaging';
import { outcomes } from '@/server/outcomes';
import * as ops from '@/server/staff';
import { sweep } from '@/server/sweep';
import { createTestDb, makeTestCtx, seedOrg, ORG_NUMBER } from './helpers/testdb';

const PHONE = '2165550111';
const H = 3_600_000;
// Monday Nov 23, 2026, 1:00 PM in Cleveland. Staff are open until 8 PM.
const START = '2026-11-23T18:00:00Z';
const at = (day: number, hour: number, minute = 0) => clevelandToUtc(2026, 11, day, hour, minute);

let tdb: Awaited<ReturnType<typeof createTestDb>>;
beforeAll(async () => { tdb = await createTestDb(); });
afterAll(async () => { await tdb.close(); });
beforeEach(async () => { await tdb.reset(); });

async function setup(opts: { visit?: Date; place?: string; person?: Partial<typeof s.people.$inferInsert> } = {}) {
  const t = makeTestCtx(tdb.db, START);
  const { org, person } = await seedOrg(t.ctx, { person: true });
  if (opts.person) await t.ctx.db.update(s.people).set(opts.person).where(eq(s.people.id, person!.id));
  await t.ctx.db.update(s.appointments).set({ startsAt: opts.visit ?? at(25, 10), ...(opts.place ? { place: opts.place } : {}) });
  const mk = async (name: string, role: 'case_manager' | 'program_manager', canSignIn = true, orgId = org.id) =>
    (await t.ctx.db.insert(s.staff).values({ orgId, name, role, email: `${name}@x.test`, authUserId: canSignIn ? `auth-${name}` : null }).returning())[0];
  const goTo = (when: Date) => t.advance(when.getTime() - t.ctx.now().getTime());
  const say = (body: string, from = PHONE) => handleInbound(t.ctx, from, ORG_NUMBER, body);
  const texts = () => t.sms.sent.filter((m) => m.to === PHONE).map((m) => m.body);
  const visit = async () => (await t.ctx.db.select().from(s.appointments).orderBy(s.appointments.id))[0];
  const alerts = async () => t.ctx.db.select().from(s.alerts).orderBy(s.alerts.id);
  const who = async () => (await t.ctx.db.select().from(s.people).where(eq(s.people.id, person!.id)))[0];
  return { t, org, person: person!, mk, goTo, say, texts, visit, alerts, who };
}

describe('visit reminders', () => {
  it('one the day before and one the same day, each only once, in neutral words', async () => {
    const x = await setup();
    await sendAutoTexts(x.t.ctx); // two days ahead: nothing yet
    expect(x.texts()).toEqual([]);
    x.goTo(at(24, 9));
    await sendAutoTexts(x.t.ctx);
    await sendAutoTexts(x.t.ctx);
    expect(x.texts()).toHaveLength(1);
    expect(x.texts()[0]).toMatch(/^Reminder: your next visit is tomorrow, Wed, Nov 25, 10:00 AM/);
    x.goTo(at(25, 8));
    await sendAutoTexts(x.t.ctx);
    await sendAutoTexts(x.t.ctx);
    expect(x.texts()).toHaveLength(2);
    expect(x.texts()[1]).toMatch(/^Reminder: your next visit is today/);
    expect(x.texts().join(' ')).not.toMatch(/Northside|Recovery|intake|treatment|Main St/i);
  });

  it.each([[7, 59], [19, 0], [23, 30]])('sends nothing at %i:%i', async (hour, minute) => {
    const x = await setup();
    x.goTo(at(24, hour, minute));
    await sendAutoTexts(x.t.ctx);
    expect(x.texts()).toEqual([]);
  });

  it.each([
    ['stopped', { status: 'stopped' as const }],
    ['paused', { status: 'paused' as const }],
    ['calls only', { callsOnly: true }],
    ['still answering a question', { chatState: 'awaiting_mode' }],
  ])('never goes to someone who is %s', async (_name, person) => {
    const x = await setup({ person });
    x.goTo(at(24, 9));
    await sendAutoTexts(x.t.ctx);
    expect(x.texts()).toEqual([]);
  });

  it('is skipped when the person was just texted about the visit', async () => {
    const x = await setup();
    const dana = await x.mk('dana', 'case_manager');
    x.goTo(at(24, 9));
    await ops.createAppointment(x.t.ctx, dana, x.person.id, { when: '2026-11-24T16:00', provider: 'P', type: 'T', place: '1 A St' });
    await sendAutoTexts(x.t.ctx);
    expect(x.texts()).toHaveLength(1); // only the new-visit text
  });

  it('a phone call gets its own wording, and a moved visit is reminded again', async () => {
    const x = await setup({ place: PHONE_PLACE });
    const dana = await x.mk('dana', 'case_manager');
    x.goTo(at(24, 9));
    await sendAutoTexts(x.t.ctx);
    expect(x.texts()[0]).toMatch(/^Reminder: our team will call you Wed, Nov 25/);
    await ops.updateAppointment(x.t.ctx, dana, (await x.visit()).id, { when: '2026-11-27T10:00', provider: 'P', type: 'T', place: PHONE_PLACE });
    expect((await x.visit()).remindedDayBeforeAt).toBeNull();
  });
});

describe('"did you make it?"', () => {
  async function asked() {
    const x = await setup({ visit: at(23, 14) });
    x.goTo(at(23, 15));
    await sendAutoTexts(x.t.ctx); // one hour after: too soon
    expect(x.texts().filter((m) => /Did you make it/.test(m))).toEqual([]);
    x.goTo(at(23, 16, 30));
    await sendAutoTexts(x.t.ctx);
    await sendAutoTexts(x.t.ctx);
    expect(x.texts().filter((m) => /Did you make it/.test(m))).toHaveLength(1);
    expect((await x.who()).chatState).toBe('awaiting_attendance');
    return x;
  }

  it('YES records the visit as kept, marked self-reported, without bothering staff', async () => {
    const x = await asked();
    await x.say('yes');
    expect(await x.visit()).toMatchObject({ status: 'kept', selfReported: true });
    expect(x.texts().at(-1)).toMatch(/^Glad you made it/);
    expect(await x.alerts()).toEqual([]);
    expect((await x.who()).chatState).toBeNull();
  });

  it('NO records it as missed, alerts staff and offers a new time', async () => {
    const x = await asked();
    await x.say('NO');
    expect(await x.visit()).toMatchObject({ status: 'missed', selfReported: true, missedReason: null });
    expect((await x.alerts()).map((a) => a.kind)).toEqual(['no_show']);
    expect(x.texts().at(-2)).toMatch(/set a new time/);
    expect(x.texts().at(-1)).toMatch(/^Next step: talk with our team/);
    expect((await x.who()).chatState).toBe('awaiting_mode');
  });

  it('HELP still means help, and the question can be answered afterward', async () => {
    const x = await asked();
    await x.say('HELP');
    expect((await x.alerts()).map((a) => a.kind)).toEqual(['help']);
    await x.say('YES');
    expect((await x.visit()).status).toBe('kept');
  });

  it('a late YES, after two days, is not read as an answer about that visit', async () => {
    const x = await asked();
    x.t.advance(49 * H);
    await x.say('YES');
    expect((await x.visit()).status).toBe('scheduled');
    expect((await x.who()).chatState).toBeNull();
  });

  it('staff are asked only after a day without an answer, and their record wins', async () => {
    const x = await asked();
    await sweep(x.t.ctx);
    expect((await x.alerts()).filter((a) => a.kind === 'missed')).toEqual([]);
    x.goTo(at(24, 17));
    await sweep(x.t.ctx);
    expect((await x.alerts()).map((a) => a.kind)).toEqual(['missed']);
    const dana = await x.mk('dana', 'case_manager');
    await ops.recordOutcome(x.t.ctx, dana, (await x.visit()).id, 'missed', 'no ride');
    await x.say('YES');
    expect(await x.visit()).toMatchObject({ status: 'missed', selfReported: false, missedReason: 'no ride' });
  });

  it('staff can correct the person\'s report once, and outcomes say what is unchecked', async () => {
    const x = await asked();
    const priya = await x.mk('priya', 'program_manager');
    await x.say('YES');
    expect(await outcomes(x.t.ctx, priya, 0)).toMatchObject({ keptWithin7: 1, keptBySelfReport: 1 });
    const id = (await x.visit()).id;
    await ops.recordOutcome(x.t.ctx, priya, id, 'missed', 'no ID');
    expect(await x.visit()).toMatchObject({ status: 'missed', selfReported: false });
    expect(await outcomes(x.t.ctx, priya, 0)).toMatchObject({ keptWithin7: 0, keptBySelfReport: 0 });
    await expect(ops.recordOutcome(x.t.ctx, priya, id, 'kept')).rejects.toThrow(/closed out/);
  });

  it('a reminder for the next visit waits, so the question can be answered first', async () => {
    const x = await setup({ visit: at(23, 14) });
    await x.t.ctx.db.insert(s.appointments).values({ personId: x.person.id, provider: 'P', place: '1 A St', startsAt: at(24, 10) });
    x.goTo(at(23, 16, 30));
    await sendAutoTexts(x.t.ctx);
    expect(x.texts()).toHaveLength(1);
    expect(x.texts()[0]).toMatch(/Did you make it/);
    x.goTo(at(23, 18, 45)); // still unanswered after two hours: the reminder goes out
    await sendAutoTexts(x.t.ctx);
    expect(x.texts().at(-1)).toMatch(/tomorrow/);
    await x.say('YES'); // now an answer to the reminder, so the old visit is left for staff
    expect((await x.visit()).status).toBe('scheduled');
  });

  it('is not asked about a phone call or an old visit', async () => {
    const call = await setup({ visit: at(23, 14), place: PHONE_PLACE });
    call.goTo(at(23, 17));
    await sendAutoTexts(call.t.ctx);
    expect(call.texts()).toEqual([]);
    await tdb.reset();
    const old = await setup({ visit: at(20, 14) });
    await sendAutoTexts(old.t.ctx);
    expect(old.texts()).toEqual([]);
  });
});

describe('assigning alerts', () => {
  const second = '2165550222';
  const third = '2165550333';
  async function team() {
    const x = await setup();
    for (const phone of [second, third]) {
      await x.t.ctx.db.insert(s.people).values({ orgId: x.org.id, name: phone, phone, status: 'active', activatedAt: x.t.ctx.now() });
    }
    return {
      ...x,
      ghost: await x.mk('ghost', 'case_manager', false), // cannot sign in
      dana: await x.mk('dana', 'case_manager'),
      lee: await x.mk('lee', 'case_manager'),
      priya: await x.mk('priya', 'program_manager'),
    };
  }

  it('spreads them across case managers who can sign in, keeping one person with one manager', async () => {
    const x = await team();
    await x.say('HELP');
    await x.say('HELP', second);
    await x.say('RIDE'); // same person as the first
    await x.say('HELP', third);
    expect((await x.alerts()).map((a) => a.ownerId)).toEqual([x.dana.id, x.lee.id, x.dana.id, x.lee.id]);
    expect((await x.alerts()).every((a) => a.status === 'open' && a.claimedAt === null)).toBe(true);
  });

  it('still escalates if nobody starts, and a colleague can take it over', async () => {
    const x = await team();
    await x.say('HELP');
    x.t.advance(2 * H);
    await sweep(x.t.ctx);
    const [alert] = await x.alerts();
    expect(alert.escalated).toBe(true);
    expect(await ops.claimAlert(x.t.ctx, x.lee, alert.id)).toBe(true);
    expect(await ops.claimAlert(x.t.ctx, x.dana, alert.id)).toBe(false);
    expect((await x.alerts())[0]).toMatchObject({ ownerId: x.lee.id, status: 'claimed' });
  });

  it('only a program manager reassigns, and only to someone in the organization who can sign in', async () => {
    const x = await team();
    const [other] = await x.t.ctx.db.insert(s.orgs).values({ name: 'Other', smsNumber: '2165550200' }).returning();
    const eve = await x.mk('eve', 'case_manager', true, other.id);
    await x.say('HELP');
    const [alert] = await x.alerts();
    await expect(ops.assignAlert(x.t.ctx, x.dana, alert.id, x.lee.id)).rejects.toThrow(/program manager/);
    await expect(ops.assignAlert(x.t.ctx, x.priya, alert.id, eve.id)).rejects.toThrow(/list/);
    await expect(ops.assignAlert(x.t.ctx, x.priya, alert.id, x.ghost.id)).rejects.toThrow(/list/);
    await ops.assignAlert(x.t.ctx, x.priya, alert.id, x.lee.id);
    expect((await x.alerts())[0].ownerId).toBe(x.lee.id);
    await ops.claimAlert(x.t.ctx, x.lee, alert.id);
    await ops.assignAlert(x.t.ctx, x.priya, alert.id, null);
    expect((await x.alerts())[0]).toMatchObject({ ownerId: null, status: 'open' });
  });

  it('leaves data removal for a program manager', async () => {
    const x = await team();
    const { recordDeletionRequest } = await import('@/server/retention');
    await recordDeletionRequest(x.t.ctx, x.dana, x.person.id);
    expect((await x.alerts())[0].ownerId).toBeNull();
  });
});

describe('priority', () => {
  it.each([
    ['help', false, false, 'High'], ['ride', false, false, 'Medium'], ['ride', true, false, 'High'],
    ['no_reply', false, false, 'Low'], ['no_reply', false, true, 'Medium'], ['help', true, true, 'High'],
  ])('%s (escalated %s, overdue %s) is %s', (kind, escalated, overdue, expected) => {
    expect(priorityOf({ kind, escalated, overdue })).toBe(expected);
  });

  it('puts the most urgent alert at the top', async () => {
    const x = await setup();
    const dana = await x.mk('dana', 'case_manager');
    await x.say('RIDE');
    await x.say('HELP');
    expect((await ops.listAlerts(x.t.ctx, dana)).map((a) => [a.alert.kind, a.priority])).toEqual([['help', 'High'], ['ride', 'Medium']]);
  });
});

describe('closing alerts automatically', () => {
  it('"no reply" closes when the person replies, and does not count as a staff response', async () => {
    const x = await setup();
    const priya = await x.mk('priya', 'program_manager');
    await ops.createAppointment(x.t.ctx, priya, x.person.id, { when: '2026-12-04T10:00', provider: 'P', type: 'T', place: '1 A St' });
    x.t.advance(25 * H);
    await sweep(x.t.ctx);
    expect((await x.alerts()).map((a) => [a.kind, a.status])).toEqual([['no_reply', 'open']]);
    await x.say('thanks');
    expect((await x.alerts())[0]).toMatchObject({ status: 'closed', autoClosed: true, claimedAt: null });
    expect(await outcomes(x.t.ctx, priya, 0)).toMatchObject({ alertsRaised: 1, alertsTimed: 0, medianStaffedMinutes: null });
  });

  it('STOP does not count as a reply', async () => {
    const x = await setup();
    await x.t.ctx.db.insert(s.alerts).values({ orgId: x.org.id, personId: x.person.id, kind: 'no_reply', reason: 'x' });
    await x.say('STOP');
    expect((await x.alerts())[0].status).toBe('open');
  });
});
