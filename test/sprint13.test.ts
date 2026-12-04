import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import * as s from '@/db/schema';
import { clevelandToUtc } from '@/lib/hours';
import { needsAttention } from '@/server/at-risk';
import { sendAutoTexts } from '@/server/auto-texts';
import { BARRIER_KINDS, barrierStats, ensureBarrierOpen, listBarriers, openBarrierCounts, setBarrier } from '@/server/barriers';
import { anonymizeForTest } from './helpers/anonymize';
import { sendText, T } from '@/server/messaging';
import { addReferral, linkVisitToReferral, listReferrals, referralFunnel, setOpenings, setReferralStatus, stuckReferrals } from '@/server/referrals';
import { releaseDue, releaseHeld, releaseNow, releasePipeline } from '@/server/release';
import * as ops from '@/server/staff';
import { awaitingEnrollment } from '@/server/waiting';
import { createTestDb, makeTestCtx, seedOrg } from './helpers/testdb';

const at = (m: number, d: number, h: number) => clevelandToUtc(2026, m, d, h, 0);
const DAY = 86_400_000;
let tdb: Awaited<ReturnType<typeof createTestDb>>;
beforeAll(async () => { tdb = await createTestDb(); });
afterAll(async () => { await tdb.close(); });
beforeEach(async () => { await tdb.reset(); });

// Monday Nov 23, 1 PM in Cleveland.
async function setup() {
  const t = makeTestCtx(tdb.db, '2026-11-23T18:00:00Z');
  const { org } = await seedOrg(t.ctx);
  const mk = async (name: string, role: 'case_manager' | 'program_manager') =>
    (await t.ctx.db.insert(s.staff).values({ orgId: org.id, name, role, email: `${name}@x.test`, authUserId: `a-${name}` }).returning())[0];
  const dana = await mk('dana', 'case_manager');
  const priya = await mk('priya', 'program_manager');
  const person = async (name: string, phone: string, extra: Partial<typeof s.people.$inferInsert> = {}) =>
    (await t.ctx.db.insert(s.people).values({ orgId: org.id, name, phone, status: 'active', activatedAt: t.ctx.now(), ...extra }).returning())[0];
  const texts = (phone: string) => t.sms.sent.filter((m) => m.to === phone).map((m) => m.body);
  const fresh = async (id: number) => (await t.ctx.db.select().from(s.people).where(eq(s.people.id, id)))[0];
  return { t, org, dana, priya, person, texts, fresh, goTo: (when: Date) => t.advance(when.getTime() - t.ctx.now().getTime()) };
}

const NEW = { consent: true, callsOnly: false, sharedPhone: false, backupContact: '' };

describe('added before release', () => {
  it('is not texted until the release date, and nothing else texts them either', async () => {
    const x = await setup();
    const p = await ops.addPerson(x.t.ctx, x.dana, { ...NEW, name: 'Pat Inside', phone: '2165550301', releasedOn: '2026-11-27',
      appointment: { when: '2026-11-30T10:00', provider: 'Stella Maris', type: 'Intake', place: '1 Main St', kind: 'treatment' } });
    expect(p.releaseHold).toBe(true);
    expect(x.texts('2165550301')).toEqual([]);
    // Every route to a text is closed, even a forced one.
    expect(await sendText(x.t.ctx, p, 'other', T.help('x', null), { force: true })).toBeNull();
    expect(await sendText(x.t.ctx, p, 'welcome', 'hello')).toBeNull();
    // And the scheduler leaves them alone: reminders, check-ins and releases all wait.
    x.goTo(at(11, 26, 10)); // the day before the visit's day-before reminder window, still before release
    await sendAutoTexts(x.t.ctx);
    expect(x.texts('2165550301')).toEqual([]);
    expect(await releaseDue(x.t.ctx)).toBe(0);
  });

  it('is texted once, on the release day, with their visit', async () => {
    const x = await setup();
    const p = await ops.addPerson(x.t.ctx, x.dana, { ...NEW, name: 'Pat Inside', phone: '2165550302', releasedOn: '2026-11-25',
      appointment: { when: '2026-11-30T10:00', provider: 'Stella Maris', type: 'Intake', place: '1 Main St', kind: 'treatment' } });
    x.goTo(at(11, 24, 15));
    await sendAutoTexts(x.t.ctx);
    expect(x.texts('2165550302')).toEqual([]); // the day before: still nothing
    x.goTo(at(11, 25, 9));
    await sendAutoTexts(x.t.ctx);
    const sent = x.texts('2165550302');
    expect(sent.length).toBeGreaterThanOrEqual(2); // the welcome and the visit
    expect(sent[0]).toMatch(/You are signed up/);
    expect(sent.some((b) => /Your next visit/.test(b))).toBe(true);
    const after = await x.fresh(p.id);
    expect(after.releaseHold).toBe(false);
    expect(after.activatedAt!.getTime()).toBe(at(11, 25, 9).getTime()); // their clock starts at release
    // Running it again sends nothing more.
    const count = sent.length;
    await sendAutoTexts(x.t.ctx);
    expect(x.texts('2165550302').length).toBe(count);
  });

  it('waits for the morning if release day starts at night', async () => {
    const x = await setup();
    await ops.addPerson(x.t.ctx, x.dana, { ...NEW, name: 'Pat Inside', phone: '2165550303', releasedOn: '2026-11-25' });
    x.goTo(at(11, 25, 3)); // 3 AM on the release day, outside texting hours
    await sendAutoTexts(x.t.ctx);
    expect(x.texts('2165550303')).toEqual([]);
    x.goTo(at(11, 25, 9));
    await sendAutoTexts(x.t.ctx);
    expect(x.texts('2165550303').length).toBeGreaterThan(0);
  });

  it('is started at once when the date is today or past', async () => {
    const x = await setup();
    const p = await ops.addPerson(x.t.ctx, x.dana, { ...NEW, name: 'Pat Out', phone: '2165550304', releasedOn: '2026-11-23' });
    expect(p.releaseHold).toBe(false);
    expect(x.texts('2165550304').length).toBeGreaterThan(0);
  });

  it('accepts a release date a little ahead and refuses one far away', async () => {
    const x = await setup();
    await ops.addPerson(x.t.ctx, x.dana, { ...NEW, name: 'Pat A', phone: '2165550305', releasedOn: '2027-02-01' }); // 70 days
    await expect(ops.addPerson(x.t.ctx, x.dana, { ...NEW, name: 'Pat B', phone: '2165550306', releasedOn: '2027-06-01' })).rejects.toThrow(/more than 90 days/);
  });

  it('only one release wins, and the scheduler and a person pressing the button cannot both send', async () => {
    const x = await setup();
    const p = await ops.addPerson(x.t.ctx, x.dana, { ...NEW, name: 'Pat Inside', phone: '2165550307', releasedOn: '2026-11-25' });
    const results = await Promise.all([releaseHeld(x.t.ctx, p.id), releaseHeld(x.t.ctx, p.id), releaseHeld(x.t.ctx, p.id)]);
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(x.texts('2165550307').filter((b) => /You are signed up/.test(b))).toHaveLength(1);
  });

  it('"they are out now" starts them today, and only once', async () => {
    const x = await setup();
    const p = await ops.addPerson(x.t.ctx, x.dana, { ...NEW, name: 'Pat Inside', phone: '2165550308', releasedOn: '2026-12-10' });
    expect(await releaseNow(x.t.ctx, x.dana, p.id)).toMatch(/Started/);
    const after = await x.fresh(p.id);
    expect(after.releaseHold).toBe(false);
    expect(after.releasedOn).toBe('2026-11-23');
    expect(x.texts('2165550308').length).toBeGreaterThan(0);
    await expect(releaseNow(x.t.ctx, x.dana, p.id)).rejects.toThrow(/already started/);
  });

  it('someone with only an email gets the invitation on release day', async () => {
    const x = await setup();
    const p = await ops.addPerson(x.t.ctx, x.dana, { ...NEW, name: 'Em Inside', phone: '', email: 'em@x.test', noPhone: false, releasedOn: '2026-11-25' });
    expect(p.releaseHold).toBe(true);
    expect(x.t.email.sent).toHaveLength(0);
    x.goTo(at(11, 25, 9));
    await releaseDue(x.t.ctx);
    expect(x.t.email.sent.some((m) => m.to === 'em@x.test')).toBe(true);
  });

  it('a calls-only person is released but never texted', async () => {
    const x = await setup();
    const p = await x.person('Cal Only', '2165550309', { callsOnly: true, releaseHold: true, releasedOn: '2026-11-23' });
    expect(await releaseHeld(x.t.ctx, p.id)).toBe(true);
    expect(x.texts('2165550309')).toEqual([]);
    expect((await x.fresh(p.id)).releaseHold).toBe(false);
  });

  it('is not "slipping away" or "waiting to enroll" while still inside', async () => {
    const x = await setup();
    const p = await x.person('Pat Inside', '2165550310', { releaseHold: true, releasedOn: '2026-11-30', activatedAt: at(11, 10, 9) });
    expect((await needsAttention(x.t.ctx, x.dana)).map((r) => r.person.id)).not.toContain(p.id);
    expect((await awaitingEnrollment(x.t.ctx, x.dana)).map((w) => w.person.id)).not.toContain(p.id);
  });
});

describe('the release list', () => {
  it('counts who is due out, who has a visit, and who is out with none', async () => {
    const x = await setup();
    const day = (n: number) => new Date(x.t.ctx.now().getTime() + n * DAY).toISOString().slice(0, 10);
    const a = await x.person('Due Booked', '2165550311', { releasedOn: day(3), releaseHold: true });
    await x.person('Due None', '2165550312', { releasedOn: day(2), releaseHold: true });
    await x.person('Out None', '2165550313', { releasedOn: day(-2) });
    await x.person('Far Off', '2165550314', { releasedOn: day(60), releaseHold: true });
    await x.t.ctx.db.insert(s.appointments).values({ personId: a.id, provider: 'P', place: 'x', startsAt: at(11, 30, 10) });
    await setBarrier(x.t.ctx, x.dana, a.id, 'id', 'open', '');
    const p = await releasePipeline(x.t.ctx, x.dana);
    expect(p.rows.map((r) => r.person.name)).toEqual(['Out None', 'Due None', 'Due Booked']);
    expect([p.dueOut, p.dueOutBooked, p.dueOutNoVisit, p.outNoVisit]).toEqual([2, 1, 1, 1]);
    expect(p.rows.find((r) => r.person.id === a.id)!.openBarriers).toBe(1);
  });
});

describe('barriers', () => {
  it('are set, changed, and timestamped when done', async () => {
    const x = await setup();
    const p = await x.person('Pat', '2165550320');
    await setBarrier(x.t.ctx, x.dana, p.id, 'id', 'open', '  needs a birth certificate  ', x.dana.id);
    let [row] = await listBarriers(x.t.ctx, x.dana, p.id);
    expect(row.barrier.note).toBe('needs a birth certificate');
    expect(row.ownerName).toBe('dana');
    expect(row.barrier.resolvedAt).toBeNull();
    x.t.advance(DAY);
    await setBarrier(x.t.ctx, x.dana, p.id, 'id', 'resolved', 'got it');
    [row] = await listBarriers(x.t.ctx, x.dana, p.id);
    expect(row.barrier.status).toBe('resolved');
    expect(row.barrier.resolvedAt).not.toBeNull();
    expect(await listBarriers(x.t.ctx, x.dana, p.id)).toHaveLength(1); // changed, not duplicated
  });

  it.each(['bogus', '', 'ID'])('refuses the kind %j', async (kind) => {
    const x = await setup();
    const p = await x.person('Pat', '2165550321');
    await expect(setBarrier(x.t.ctx, x.dana, p.id, kind, 'open', '')).rejects.toThrow(/list/);
  });
  it.each(['done', '', 'OPEN'])('refuses the status %j', async (status) => {
    const x = await setup();
    const p = await x.person('Pat', '2165550322');
    await expect(setBarrier(x.t.ctx, x.dana, p.id, 'id', status, '')).rejects.toThrow(/list/);
  });

  it('cannot be set on someone in another organization', async () => {
    const x = await setup();
    const other = (await x.t.ctx.db.insert(s.orgs).values({ name: 'Other', smsNumber: '2165550998' }).returning())[0];
    const stranger = (await x.t.ctx.db.insert(s.people).values({ orgId: other.id, name: 'Far', phone: '2165550323', status: 'active' }).returning())[0];
    await expect(setBarrier(x.t.ctx, x.dana, stranger.id, 'id', 'open', '')).rejects.toThrow(/not found/);
  });

  it('a visit missed for lack of a ride or ID opens the matching barrier, and only reopens one that was closed', async () => {
    const x = await setup();
    const p = await x.person('Pat', '2165550324');
    const visit = async (reason: 'no ride' | 'no ID' | 'program full') => {
      const [v] = await x.t.ctx.db.insert(s.appointments).values({ personId: p.id, provider: 'P', place: 'x', startsAt: new Date(x.t.ctx.now().getTime() - 3_600_000) }).returning();
      await ops.recordOutcome(x.t.ctx, x.dana, v.id, 'missed', reason);
    };
    await visit('no ride');
    await visit('no ID');
    await visit('program full'); // opens nothing
    let rows = await listBarriers(x.t.ctx, x.dana, p.id);
    expect(rows.map((r) => r.barrier.kind).sort()).toEqual(['id', 'transport']);
    // Work in progress is left alone by another miss.
    await setBarrier(x.t.ctx, x.dana, p.id, 'transport', 'in_progress', 'bus pass ordered');
    await visit('no ride');
    rows = await listBarriers(x.t.ctx, x.dana, p.id);
    expect(rows.find((r) => r.barrier.kind === 'transport')!.barrier.status).toBe('in_progress');
    expect(rows.find((r) => r.barrier.kind === 'transport')!.barrier.note).toBe('bus pass ordered');
    // A resolved one comes back, because the problem has come back.
    await setBarrier(x.t.ctx, x.dana, p.id, 'transport', 'resolved', '');
    await ensureBarrierOpen(x.t.ctx, x.org.id, p.id, 'transport', 'Opened after a missed visit.');
    rows = await listBarriers(x.t.ctx, x.dana, p.id);
    expect(rows.find((r) => r.barrier.kind === 'transport')!.barrier.status).toBe('open');
  });

  it('are counted per person and by kind, without names', async () => {
    const x = await setup();
    const a = await x.person('Ann', '2165550325');
    const b = await x.person('Bo', '2165550326');
    await setBarrier(x.t.ctx, x.dana, a.id, 'id', 'open', '');
    await setBarrier(x.t.ctx, x.dana, a.id, 'phone', 'in_progress', '');
    await setBarrier(x.t.ctx, x.dana, a.id, 'housing', 'resolved', '');
    await setBarrier(x.t.ctx, x.dana, b.id, 'id', 'not_needed', '');
    const counts = await openBarrierCounts(x.t.ctx, x.dana);
    expect(counts.get(a.id)).toBe(2);
    expect(counts.get(b.id)).toBeUndefined();
    const stats = await barrierStats(x.t.ctx, x.dana);
    expect(stats.map((r) => r.kind)).toEqual(BARRIER_KINDS);
    expect(stats.find((r) => r.kind === 'id')).toMatchObject({ open: 1, notNeeded: 1 });
    expect(JSON.stringify(stats)).not.toMatch(/Ann|Bo\b/);
  });
});

describe('referrals', () => {
  async function withVisit() {
    const x = await setup();
    const p = await x.person('Pat', '2165550330');
    const visit = async (provider: string, when: Date, kind = 'treatment') =>
      ops.createAppointment(x.t.ctx, x.dana, p.id, { when: when.toISOString().slice(0, 16), provider, type: 'Intake', place: '1 Main St', kind: kind as 'treatment' });
    return { ...x, p, visit };
  }
  const inLocal = (days: number) => new Date(Date.now() + days * DAY); // the field is read as Cleveland wall time; the exact hour does not matter here

  it('booking a treatment visit starts one, and recording it moves it along', async () => {
    const x = await setup();
    const p = await x.person('Pat', '2165550331');
    const appt = await ops.createAppointment(x.t.ctx, x.dana, p.id, { when: '2026-11-30T10:00', provider: 'Stella Maris', type: 'Intake', place: '1 Main St' });
    let [r] = await x.t.ctx.db.select().from(s.referrals);
    expect(r).toMatchObject({ providerName: 'Stella Maris', status: 'intake_scheduled', appointmentId: appt.id });
    x.goTo(at(11, 30, 13));
    await ops.recordOutcome(x.t.ctx, x.dana, appt.id, 'kept');
    [r] = await x.t.ctx.db.select().from(s.referrals);
    expect(r.status).toBe('intake_attended');
    // A follow-up visit to the same provider is not another referral.
    await ops.createAppointment(x.t.ctx, x.dana, p.id, { when: '2026-12-07T10:00', provider: 'stella maris', type: 'Visit', place: '1 Main St' });
    expect(await x.t.ctx.db.select().from(s.referrals)).toHaveLength(1);
    expect((await x.t.ctx.db.select().from(s.referrals))[0].status).toBe('intake_attended');
  });

  it('an existing referral is the one that moves, matching the provider without regard to capitals', async () => {
    const x = await setup();
    const p = await x.person('Pat', '2165550332');
    await addReferral(x.t.ctx, x.dana, p.id, { providerName: 'FrontLine Service' });
    await ops.createAppointment(x.t.ctx, x.dana, p.id, { when: '2026-11-30T10:00', provider: 'FRONTLINE SERVICE', type: 'Intake', place: '1 Main St' });
    const rows = await x.t.ctx.db.select().from(s.referrals);
    expect(rows).toHaveLength(1);
    expect(rows[0].status).toBe('intake_scheduled');
  });

  it('a missed intake sends it back to be rescheduled', async () => {
    const x = await setup();
    const p = await x.person('Pat', '2165550333');
    const appt = await ops.createAppointment(x.t.ctx, x.dana, p.id, { when: '2026-11-30T10:00', provider: 'Stella Maris', type: 'Intake', place: '1 Main St' });
    x.goTo(at(11, 30, 13));
    await ops.recordOutcome(x.t.ctx, x.dana, appt.id, 'missed', 'no ride');
    const [r] = await x.t.ctx.db.select().from(s.referrals);
    expect(r.status).toBe('accepted');
    expect(r.appointmentId).toBeNull();
    // Booking again picks the same referral back up.
    await ops.createAppointment(x.t.ctx, x.dana, p.id, { when: '2026-12-07T10:00', provider: 'Stella Maris', type: 'Intake', place: '1 Main St' });
    const rows = await x.t.ctx.db.select().from(s.referrals);
    expect(rows).toHaveLength(1);
    expect(rows[0].status).toBe('intake_scheduled');
  });

  it('a visit with a case manager is not a referral', async () => {
    const x = await setup();
    const p = await x.person('Pat', '2165550334');
    await linkVisitToReferral(x.t.ctx, x.org.id, x.dana.id, p.id, { id: 1, provider: 'Demo Org', kind: 'contact' });
    expect(await x.t.ctx.db.select().from(s.referrals)).toHaveLength(0);
  });

  it('refuses a second open referral to the same provider, and bad input', async () => {
    const x = await setup();
    const p = await x.person('Pat', '2165550335');
    await addReferral(x.t.ctx, x.dana, p.id, { providerName: 'Stella Maris' });
    await expect(addReferral(x.t.ctx, x.dana, p.id, { providerName: 'stella maris' })).rejects.toThrow(/already have an open referral/);
    await expect(addReferral(x.t.ctx, x.dana, p.id, {})).rejects.toThrow(/Pick a provider/);
    await expect(addReferral(x.t.ctx, x.dana, p.id, { providerId: 99999 })).rejects.toThrow(/Pick a provider/);
    const [r] = await x.t.ctx.db.select().from(s.referrals);
    await expect(setReferralStatus(x.t.ctx, x.dana, r.id, 'bogus')).rejects.toThrow(/list/);
    await expect(setReferralStatus(x.t.ctx, x.dana, 99999, 'accepted')).rejects.toThrow(/not found/);
  });

  it('is engaged after a month with another kept visit, and not before', async () => {
    const x = await setup();
    const p = await x.person('Pat', '2165550336');
    const [r] = await x.t.ctx.db.insert(s.referrals).values({
      orgId: x.org.id, personId: p.id, providerName: 'Stella Maris', status: 'intake_attended', createdAt: at(10, 1, 9), statusChangedAt: at(10, 20, 9),
    }).returning();
    await x.t.ctx.db.insert(s.appointments).values({ personId: p.id, provider: 'Stella Maris', place: 'x', startsAt: at(11, 5, 10), status: 'kept' });
    await listReferrals(x.t.ctx, x.dana); // Nov 23 is only 34 days after Oct 20, with a kept visit since
    expect((await x.t.ctx.db.select().from(s.referrals).where(eq(s.referrals.id, r.id)))[0].status).toBe('engaged');
    // Not yet a month: stays as it was.
    const [r2] = await x.t.ctx.db.insert(s.referrals).values({
      orgId: x.org.id, personId: p.id, providerName: 'FrontLine Service', status: 'intake_attended', createdAt: at(11, 10, 9), statusChangedAt: at(11, 12, 9),
    }).returning();
    await listReferrals(x.t.ctx, x.dana);
    expect((await x.t.ctx.db.select().from(s.referrals).where(eq(s.referrals.id, r2.id)))[0].status).toBe('intake_attended');
  });

  it('reports the funnel and stuck referrals without naming anyone', async () => {
    const x = await setup();
    const a = await x.person('Ann Secret', '2165550337');
    const row = (personId: number, status: string, days: number, name = 'Stella Maris') =>
      x.t.ctx.db.insert(s.referrals).values({ orgId: x.org.id, personId, providerName: name, status, createdAt: new Date(x.t.ctx.now().getTime() - days * DAY - 5 * DAY), statusChangedAt: new Date(x.t.ctx.now().getTime() - days * DAY) });
    await row(a.id, 'referred', 5);
    await row(a.id, 'accepted', 1, 'FrontLine Service');
    await row(a.id, 'intake_scheduled', 2);
    await row(a.id, 'intake_attended', 4);
    await row(a.id, 'declined', 4, 'FrontLine Service');
    const f = await referralFunnel(x.t.ctx, x.dana);
    expect(f.reached).toEqual({ referred: 5, intakeBooked: 2, intakeAttended: 1, engaged: 0 });
    expect(f.shareAttended).toBe(20);
    expect(f.byProvider.map((p) => p.name).sort()).toEqual(['FrontLine Service', 'Stella Maris']);
    expect(JSON.stringify(f)).not.toMatch(/Secret/);
    const stuck = await stuckReferrals(x.t.ctx, x.dana);
    expect(stuck).toHaveLength(1); // only the 5-day-old "referred"; the 1-day-old accepted is fine
    expect(stuck[0].referral.status).toBe('referred');
  });

  it('openings are numbers from 0 to 999, or unknown', async () => {
    const x = await setup();
    const [prov] = await x.t.ctx.db.insert(s.providers).values({ orgId: x.org.id, name: 'Stella Maris', place: 'x' }).returning();
    await setOpenings(x.t.ctx, x.dana, prov.id, 3);
    let [p] = await x.t.ctx.db.select().from(s.providers);
    expect(p.openings).toBe(3);
    expect(p.openingsCheckedAt).not.toBeNull();
    await setOpenings(x.t.ctx, x.dana, prov.id, null);
    [p] = await x.t.ctx.db.select().from(s.providers);
    expect(p.openings).toBeNull();
    expect(p.openingsCheckedAt).toBeNull();
    for (const bad of [-1, 1000, 1.5, Number.NaN]) await expect(setOpenings(x.t.ctx, x.dana, prov.id, bad)).rejects.toThrow(/0 to 999/);
    await expect(setOpenings(x.t.ctx, x.dana, 99999, 1)).rejects.toThrow(/not found/);
  });
});

describe('removing a person\'s data', () => {
  it('clears what was written on barriers and referrals but keeps the counts', async () => {
    const x = await setup();
    const p = await x.person('Pat', '2165550340');
    await setBarrier(x.t.ctx, x.dana, p.id, 'housing', 'open', 'sleeping at a cousin\'s');
    await addReferral(x.t.ctx, x.dana, p.id, { providerName: 'Stella Maris', note: 'prefers mornings' });
    await anonymizeForTest(x.t.ctx, x.priya, p.id);
    const [b] = await x.t.ctx.db.select().from(s.barriers);
    const [r] = await x.t.ctx.db.select().from(s.referrals);
    expect(b.note).toBeNull();
    expect(b.kind).toBe('housing');
    expect(r.note).toBeNull();
    expect(r.providerName).toBe('Stella Maris');
  });
});
