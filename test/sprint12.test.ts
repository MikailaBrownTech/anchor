import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import * as s from '@/db/schema';
import { clevelandToUtc } from '@/lib/hours';
import { sendAutoTexts } from '@/server/auto-texts';
import { handleInbound } from '@/server/messaging';
import { removePersonData } from '@/server/retention';
import { addNote, deleteNote, listNotes } from '@/server/notes';
import { applyNextStep, isReplyKey, sendApprovedReply } from '@/server/replies';
import * as ops from '@/server/staff';
import { arrangeForVisit, likelyNeedsRide, listRides, rideStats, ridesToArrange, setRideNeeded, setRideStatus } from '@/server/rides';
import { quickAction } from '@/server/quick-actions';
import { TOUR_PAGES, pageFor } from '../src/app/(staff)/tour-steps';
import { createTestDb, makeTestCtx, seedOrg, ORG_NUMBER } from './helpers/testdb';

const PHONE = '2165550111';
const at = (day: number, hour: number) => clevelandToUtc(2026, 11, day, hour, 0);
let tdb: Awaited<ReturnType<typeof createTestDb>>;
beforeAll(async () => { tdb = await createTestDb(); });
afterAll(async () => { await tdb.close(); });
beforeEach(async () => { await tdb.reset(); });

// Monday Nov 23, 1 PM in Cleveland. The seeded person has a visit that we move to Tuesday 10 AM.
async function setup() {
  const t = makeTestCtx(tdb.db, '2026-11-23T18:00:00Z');
  const { org, person } = await seedOrg(t.ctx, { person: true });
  await t.ctx.db.update(s.appointments).set({ startsAt: at(24, 10) });
  const dana = (await t.ctx.db.insert(s.staff).values({ orgId: org.id, name: 'dana', role: 'case_manager', email: 'd@x.test', authUserId: 'a-d' }).returning())[0];
  const priya = (await t.ctx.db.insert(s.staff).values({ orgId: org.id, name: 'priya', role: 'program_manager', email: 'p@x.test', authUserId: 'a-p' }).returning())[0];
  const visit = async () => (await t.ctx.db.select().from(s.appointments).orderBy(s.appointments.id))[0];
  const texts = () => t.sms.sent.filter((m) => m.to === PHONE).map((m) => m.body);
  return { t, org, person: person!, dana, priya, visit, texts };
}

describe('rides', () => {
  it('a one-tap bus pass is logged against the next visit, with any pickup details', async () => {
    const x = await setup();
    await handleInbound(x.t.ctx, PHONE, ORG_NUMBER, 'RIDE');
    const [alert] = await x.t.ctx.db.select().from(s.alerts).where(eq(s.alerts.kind, 'ride'));
    await quickAction(x.t.ctx, x.dana, alert.id, 'ride_arranged', { pickupPlace: 'E 55th and Euclid stop', pickupAt: '2026-11-24T08:30', note: 'Driver texts on arrival' });
    const [ride] = await x.t.ctx.db.select().from(s.rides);
    expect(ride.kind).toBe('ride');
    expect(ride.status).toBe('arranged');
    expect(ride.appointmentId).toBe((await x.visit()).id);
    expect(ride.alertId).toBe(alert.id);
    expect(ride.pickupPlace).toBe('E 55th and Euclid stop');
    expect(ride.pickupAt?.getTime()).toBe(at(24, 8).getTime() + 30 * 60_000);
    // The person is told it is arranged, and the pickup place is never in the text.
    const told = x.texts().at(-1)!;
    expect(told).toMatch(/ride is arranged/);
    expect(told).not.toMatch(/Euclid|55th/);
  });

  it('one tap with no details still counts', async () => {
    const x = await setup();
    await handleInbound(x.t.ctx, PHONE, ORG_NUMBER, 'RIDE');
    const [alert] = await x.t.ctx.db.select().from(s.alerts).where(eq(s.alerts.kind, 'ride'));
    await quickAction(x.t.ctx, x.dana, alert.id, 'bus_pass');
    const [ride] = await x.t.ctx.db.select().from(s.rides);
    expect(ride.kind).toBe('bus_pass');
    expect(ride.pickupPlace).toBeNull();
    const stats = await rideStats(x.t.ctx, x.dana);
    expect(stats.thisMonth.bus_pass).toBe(1);
  });

  it('a flagged visit shows up to arrange, until a ride is arranged for it', async () => {
    const x = await setup();
    expect(await ridesToArrange(x.t.ctx, x.dana)).toHaveLength(0);
    const v = await x.visit();
    await setRideNeeded(x.t.ctx, x.dana, v.id, true);
    const todo = await ridesToArrange(x.t.ctx, x.dana);
    expect(todo).toHaveLength(1);
    expect(todo[0].why).toMatch(/Marked/);
    const said = await arrangeForVisit(x.t.ctx, x.dana, v.id, 'bus_pass', { pickupPlace: 'Home stop' });
    expect(said).toMatch(/arranged/);
    expect(await ridesToArrange(x.t.ctx, x.dana)).toHaveLength(0);
    await expect(arrangeForVisit(x.t.ctx, x.dana, v.id, 'ride')).rejects.toThrow(/already arranged/);
    expect(x.texts().at(-1)).toMatch(/bus pass is arranged/);
  });

  it('arranging ahead closes the open ride alert', async () => {
    const x = await setup();
    await handleInbound(x.t.ctx, PHONE, ORG_NUMBER, 'RIDE');
    await arrangeForVisit(x.t.ctx, x.dana, (await x.visit()).id, 'ride');
    const [alert] = await x.t.ctx.db.select().from(s.alerts).where(eq(s.alerts.kind, 'ride'));
    expect(alert.status).toBe('closed');
  });

  it('someone who missed before for lack of a ride is offered one in the day-before reminder', async () => {
    const x = await setup();
    await x.t.ctx.db.insert(s.appointments).values({ personId: x.person.id, provider: 'Old', place: '1 St', startsAt: at(10, 10), status: 'missed', missedReason: 'no ride' });
    expect(await likelyNeedsRide(x.t.ctx, x.person.id)).toBe(true);
    await sendAutoTexts(x.t.ctx);
    expect(x.texts().at(-1)).toMatch(/Need a ride\? Reply RIDE/);
  });

  it('everyone else gets the usual reminder', async () => {
    const x = await setup();
    expect(await likelyNeedsRide(x.t.ctx, x.person.id, await x.visit())).toBe(false);
    await sendAutoTexts(x.t.ctx);
    const last = x.texts().at(-1)!;
    expect(last).toMatch(/tomorrow/);
    expect(last).not.toMatch(/Need a ride\?/);
  });

  it('a flagged visit gets the ride offer too', async () => {
    const x = await setup();
    await setRideNeeded(x.t.ctx, x.dana, (await x.visit()).id, true);
    await sendAutoTexts(x.t.ctx);
    expect(x.texts().at(-1)).toMatch(/Need a ride\?/);
  });

  it('can be marked done or cancelled, and cancelled ones are not counted', async () => {
    const x = await setup();
    await arrangeForVisit(x.t.ctx, x.dana, (await x.visit()).id, 'ride');
    const [ride] = await listRides(x.t.ctx, x.dana);
    await setRideStatus(x.t.ctx, x.dana, ride.ride.id, 'cancelled');
    expect((await rideStats(x.t.ctx, x.dana)).thisMonth.ride).toBe(0);
    await expect(setRideStatus(x.t.ctx, x.dana, ride.ride.id, 'bogus')).rejects.toThrow(/Unknown/);
  });

  it('removing a person\'s data clears pickup places and notes but keeps the count', async () => {
    const x = await setup();
    await arrangeForVisit(x.t.ctx, x.dana, (await x.visit()).id, 'ride', { pickupPlace: 'Home address', note: 'text me' });
    await removePersonData(x.t.ctx, x.priya, x.person.id);
    const [ride] = await x.t.ctx.db.select().from(s.rides);
    expect(ride.pickupPlace).toBeNull();
    expect(ride.note).toBeNull();
    expect(ride.kind).toBe('ride');
  });
});

describe('the staff tour', () => {
  const pages = ['/caseload', '/mine', '/alerts', '/alerts/12', '/enrollment', '/rides', '/calendar', '/people', '/people/new', '/people/7',
    '/providers', '/cards', '/templates', '/outcomes', '/privacy', '/team', '/release', '/referrals'];
  it('every staff page has one', () => {
    for (const path of pages) expect(pageFor(path), path).not.toBeNull();
    expect(pageFor('/login')).toBeNull();
  });
  it('each tour has its own key and a few steps, with a title and a body', () => {
    expect(new Set(TOUR_PAGES.map((p) => p.key)).size).toBe(TOUR_PAGES.length);
    for (const page of TOUR_PAGES) {
      expect(page.steps.length, page.key).toBeGreaterThanOrEqual(2);
      for (const step of page.steps) { expect(step.title.length).toBeGreaterThan(2); expect(step.body.length).toBeGreaterThan(10); }
    }
  });
  it('the person page and the add-person page are not confused', () => {
    expect(pageFor('/people/new')!.key).toBe('new-person');
    expect(pageFor('/people/7')!.key).toBe('person');
  });
});

describe('notes', () => {
  it('are dated and signed, newest first, and can be marked as AI-assisted', async () => {
    const x = await setup();
    await addNote(x.t.ctx, x.dana, x.person.id, '  Called, left a voicemail.  ');
    x.t.advance(60_000);
    await addNote(x.t.ctx, x.priya, x.person.id, 'Agreed a new time.', 'ai');
    const list = await listNotes(x.t.ctx, x.dana, x.person.id);
    expect(list.map((n) => n.note.body)).toEqual(['Agreed a new time.', 'Called, left a voicemail.']);
    expect(list[0].note.source).toBe('ai');
    expect(list[0].authorName).toBe('priya');
    expect(list[1].note.source).toBe('staff');
  });
  it('need some text and have a limit', async () => {
    const x = await setup();
    await expect(addNote(x.t.ctx, x.dana, x.person.id, '   ')).rejects.toThrow(/Write the note/);
    await expect(addNote(x.t.ctx, x.dana, x.person.id, 'x'.repeat(1001))).rejects.toThrow(/under 1000/);
  });
  it('only the author or a program manager can remove one', async () => {
    const x = await setup();
    const lee = (await x.t.ctx.db.insert(s.staff).values({ orgId: x.org.id, name: 'lee', role: 'case_manager', email: 'l@x.test', authUserId: 'a-l' }).returning())[0];
    const mine = await addNote(x.t.ctx, x.dana, x.person.id, 'Mine.');
    await expect(deleteNote(x.t.ctx, lee, mine.id)).rejects.toThrow(/wrote a note/);
    await deleteNote(x.t.ctx, x.dana, mine.id);
    const other = await addNote(x.t.ctx, x.dana, x.person.id, 'Another.');
    await deleteNote(x.t.ctx, x.priya, other.id); // a manager may
    expect(await listNotes(x.t.ctx, x.dana, x.person.id)).toHaveLength(0);
  });
  it('are removed with the rest of a person\'s data', async () => {
    const x = await setup();
    await addNote(x.t.ctx, x.dana, x.person.id, 'Something personal.');
    await removePersonData(x.t.ctx, x.priya, x.person.id);
    expect(await x.t.ctx.db.select().from(s.personNotes)).toHaveLength(0);
  });
});

describe('doing what an AI suggestion offers', () => {
  async function withAlert() {
    const x = await setup();
    await handleInbound(x.t.ctx, PHONE, ORG_NUMBER, 'HELP');
    const [alert] = await x.t.ctx.db.select().from(s.alerts).where(eq(s.alerts.kind, 'help'));
    return { ...x, alert };
  }
  it('saves a step as an AI-assisted note', async () => {
    const x = await withAlert();
    const said = await applyNextStep(x.t.ctx, x.dana, x.alert.id, 'note', '', 'Try a call tomorrow morning.');
    expect(said).toMatch(/Saved as a note/);
    const [n] = await x.t.ctx.db.select().from(s.personNotes);
    expect(n.source).toBe('ai');
    expect(n.body).toBe('Try a call tomorrow morning.');
  });
  it('moves the follow-up to the next weekday morning', async () => {
    const x = await withAlert();
    await applyNextStep(x.t.ctx, x.dana, x.alert.id, 'followup', '', '');
    const [a] = await x.t.ctx.db.select().from(s.alerts).where(eq(s.alerts.id, x.alert.id));
    expect(a.dueAt?.getTime()).toBe(at(24, 10).getTime()); // Monday 1 PM now, so Tuesday 10 AM
  });
  it('sends only an approved reply, and only from the allowed list', async () => {
    const x = await withAlert();
    const before = x.texts().length;
    expect(await sendApprovedReply(x.t.ctx, x.dana, x.alert.id, 'tried_reaching')).toMatch(/was sent/);
    expect(x.texts().length).toBe(before + 1);
    expect(x.texts().at(-1)).toMatch(/We tried to reach you/);
    await expect(sendApprovedReply(x.t.ctx, x.dana, x.alert.id, 'consent')).rejects.toThrow(/cannot be sent/);
    expect(isReplyKey('remind_today')).toBe(false);
    await expect(applyNextStep(x.t.ctx, x.dana, x.alert.id, 'delete_everything', '', '')).rejects.toThrow(/cannot be done/);
  });
  it('says so when the person cannot be texted', async () => {
    const x = await withAlert();
    await x.t.ctx.db.update(s.people).set({ callsOnly: true }).where(eq(s.people.id, x.person.id));
    expect(await sendApprovedReply(x.t.ctx, x.dana, x.alert.id, 'help')).toMatch(/No message was sent/);
  });
  it('does not touch another organization\'s alert', async () => {
    const x = await withAlert();
    const other = (await x.t.ctx.db.insert(s.orgs).values({ name: 'Other', smsNumber: '2165550999' }).returning())[0];
    const outsider = (await x.t.ctx.db.insert(s.staff).values({ orgId: other.id, name: 'out', role: 'case_manager', email: 'o@x.test', authUserId: 'a-o' }).returning())[0];
    await expect(sendApprovedReply(x.t.ctx, outsider, x.alert.id, 'help')).rejects.toThrow(/not found/);
    expect(await ops.getAlert(x.t.ctx, outsider, x.alert.id)).toBeNull();
  });
});
