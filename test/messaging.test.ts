import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import * as s from '@/db/schema';
import { handleInbound, sendText } from '@/server/messaging';
import { createTestDb, makeTestCtx, seedOrg, ORG_NUMBER, MON_1PM, SAT_NOON } from './helpers/testdb';

const PHONE = '2165550111';
let tdb: Awaited<ReturnType<typeof createTestDb>>;

beforeAll(async () => { tdb = await createTestDb(); });
afterAll(async () => { await tdb.close(); });
beforeEach(async () => { await tdb.reset(); });

const text = (ctx: ReturnType<typeof makeTestCtx>['ctx'], from: string, body: string) => handleInbound(ctx, from, ORG_NUMBER, body);
const sentTo = (sms: ReturnType<typeof makeTestCtx>['sms'], to: string) => sms.sent.filter((m) => m.to === to).map((m) => m.body);
const alertsOf = async (ctx: ReturnType<typeof makeTestCtx>['ctx']) =>
  (await ctx.db.select().from(s.alerts)).map((a) => a.kind).sort();

describe('enrollment by text (US-1, FR-1, FR-34)', () => {
  it('START asks for consent, YES activates, consent is recorded, first message has 911 and 988', async () => {
    const { ctx, sms } = makeTestCtx(tdb.db);
    await seedOrg(ctx);
    await text(ctx, '(216) 555-0999', 'START');
    expect(sentTo(sms, '2165550999')[0]).toMatch(/Reply YES.*optional.*not a crisis service.*STOP/s);
    // First text carries the full 24/7 list, since staff are not available nights or weekends.
    expect(sentTo(sms, '2165550999')[0]).toMatch(/911.*988.*FrontLine.*211/s);

    await text(ctx, '2165550999', 'yes');
    const [p] = await ctx.db.select().from(s.people).where(eq(s.people.phone, '2165550999'));
    expect(p.status).toBe('active');
    const consents = await ctx.db.select().from(s.consents).where(eq(s.consents.personId, p.id));
    expect(consents).toHaveLength(1);
    expect(consents[0]).toMatchObject({ kind: 'grant', recordedBy: 'person by text' });
    expect(consents[0].wordingVersion).toBeTruthy();
    expect(sentTo(sms, '2165550999').some((b) => /911/.test(b) && /988/.test(b))).toBe(true);
  });

  it('after YES with no visit yet, the person is asked how they want to talk to a case manager', async () => {
    const { ctx, sms } = makeTestCtx(tdb.db);
    await seedOrg(ctx);
    await text(ctx, '2165550999', 'START');
    await text(ctx, '2165550999', 'YES');
    await text(ctx, '2165550999', 'Jordan Smith');
    await text(ctx, '2165550999', '1'); // only me
    await text(ctx, '2165550999', '3'); // what they need first
    const texts = sentTo(sms, '2165550999');
    expect(texts).toHaveLength(6); // consent request, name question, shared-phone question, need question, welcome, booking question
    expect(texts[1]).toMatch(/first and last name/);
    expect(texts[4]).toMatch(/You are signed up\./);
    expect(texts[4]).toMatch(/http:\/\/test\.local\/p\//);
    expect(texts[5]).toBe('Next step: talk with our team. Reply PHONE for a phone call, or VISIT to come in. Reply HELP to talk to a person.');
    expect(await alertsOf(ctx)).toEqual([]); // not an alert: the person is mid-booking
  });

  it('after YES the person is asked for their first and last name, which replaces the placeholder and gets a case manager', async () => {
    const { ctx, sms } = makeTestCtx(tdb.db);
    const { org } = await seedOrg(ctx);
    const [cm] = await ctx.db.insert(s.staff).values({ orgId: org.id, name: 'Darius', role: 'case_manager', email: 'darius@x.test', authUserId: 'auth-darius' }).returning();
    await text(ctx, '2165550999', 'START');
    await text(ctx, '2165550999', 'YES');
    const [before] = await ctx.db.select().from(s.people).where(eq(s.people.phone, '2165550999'));
    expect(before.name).toMatch(/^Self-enrolled/);
    expect(before.caseManagerId).toBe(cm.id);
    await text(ctx, '2165550999', 'lucas');
    expect(sentTo(sms, '2165550999').at(-1)).toMatch(/first and last name, like/); // one word: asked once more
    await text(ctx, '2165550999', 'lucas   brown');
    const [after] = await ctx.db.select().from(s.people).where(eq(s.people.phone, '2165550999'));
    expect(after.name).toBe('Lucas Brown');
    expect(after.chatState).toBe('awaiting_shared');
    expect(sentTo(sms, '2165550999').at(-1)).toMatch(/do other people use this phone/);
    await text(ctx, '2165550999', '1');
    expect(sentTo(sms, '2165550999').at(-1)).toMatch(/What do you need first/);
    await text(ctx, '2165550999', 'maybe');
    expect(sentTo(sms, '2165550999').at(-1)).toMatch(/Reply 1 for counseling, 2 for mental health support/);
    await text(ctx, '2165550999', '2');
    expect(sentTo(sms, '2165550999').at(-2)).toMatch(/You are signed up/);
    const notes = await ctx.db.select().from(s.personNotes).where(eq(s.personNotes.personId, after.id));
    expect(notes.map((n) => n.body)).toEqual(['At sign-up by text, they said what they need first: mental health support.']);
  });

  it('after YES with a visit already booked, the welcome points to the next text and no alert is made', async () => {
    const { ctx, sms } = makeTestCtx(tdb.db);
    const { org } = await seedOrg(ctx);
    const [p] = await ctx.db.insert(s.people).values({ orgId: org.id, name: 'Booked', phone: '2165550999', status: 'pending' }).returning();
    await ctx.db.insert(s.appointments).values({ personId: p.id, provider: 'X', place: 'Y', startsAt: new Date(ctx.now().getTime() + 2 * 86_400_000) });
    await text(ctx, '2165550999', 'YES');
    await text(ctx, '2165550999', '1'); // only me
    const texts = sentTo(sms, '2165550999');
    expect(texts[1]).toMatch(/Your next visit is in the next text/);
    expect(texts[2]).toMatch(/Your next visit: .*Reply YES to confirm, RIDE for a ride, or HELP/);
    expect(await alertsOf(ctx)).toEqual([]);
  });

  it('the first text leads with what joining does, before the safety details', async () => {
    const { ctx, sms } = makeTestCtx(tdb.db);
    await seedOrg(ctx);
    await text(ctx, '2165550999', 'START');
    const first = sentTo(sms, '2165550999')[0];
    expect(first).toMatch(/^Reply YES to join\. We will text you the time of your next visit and help you get there/);
    expect(first.indexOf('help you get there')).toBeLessThan(first.indexOf('911'));
  });

  it('does not activate on anything other than YES', async () => {
    const { ctx } = makeTestCtx(tdb.db);
    await seedOrg(ctx);
    await text(ctx, '2165550999', 'START');
    await text(ctx, '2165550999', 'maybe');
    const [p] = await ctx.db.select().from(s.people).where(eq(s.people.phone, '2165550999'));
    expect(p.status).toBe('pending');
  });

  it('START from an enrolled person resends their visit and makes no duplicate', async () => {
    const { ctx, sms } = makeTestCtx(tdb.db);
    await seedOrg(ctx, { person: true });
    await text(ctx, PHONE, 'START');
    expect(await ctx.db.select().from(s.people)).toHaveLength(1);
    expect(sentTo(sms, PHONE).at(-1)).toMatch(/Your next visit/);
  });

  it('ignores texts to a number that is not an organization, and creates no one', async () => {
    const { ctx, sms } = makeTestCtx(tdb.db);
    await seedOrg(ctx);
    await handleInbound(ctx, '2165550888', '2165559999', 'START');
    await handleInbound(ctx, '2165550888', '2165559999', 'hello');
    expect(sms.sent).toHaveLength(0);
    expect(await ctx.db.select().from(s.people)).toHaveLength(0);
  });
});

describe('neutral wording (FR-37, US-23)', () => {
  it('never names the clinic, treatment, program or address', async () => {
    const { ctx, sms } = makeTestCtx(tdb.db);
    await seedOrg(ctx, { person: true });
    await text(ctx, PHONE, 'START');
    await text(ctx, PHONE, 'HELP');
    await text(ctx, PHONE, 'ride');
    await text(ctx, PHONE, 'no');
    await text(ctx, PHONE, '2');
    await text(ctx, PHONE, 'banana');
    const all = sentTo(sms, PHONE).join('\n');
    expect(all.length).toBeGreaterThan(0);
    expect(all).not.toMatch(/Northside|Recovery|Center|treatment|intake|clinic|program|9 Main/i);
  });

  it('the appointment text has the time and a link', async () => {
    const { ctx, sms } = makeTestCtx(tdb.db);
    await seedOrg(ctx, { person: true });
    await text(ctx, PHONE, 'START');
    expect(sentTo(sms, PHONE).at(-1)).toMatch(/Your next visit: \w{3}, Nov 25.*http:\/\/test\.local\/p\/\S+/);
  });
});

describe('replies and alerts (US-3, US-4, FR-8, FR-12)', () => {
  it('HELP creates an alert and the reply carries 911 and 988 and staff hours', async () => {
    const { ctx, sms } = makeTestCtx(tdb.db);
    await seedOrg(ctx, { person: true });
    await text(ctx, PHONE, 'HELP');
    expect(await alertsOf(ctx)).toEqual(['help']);
    expect(sentTo(sms, PHONE).at(-1)).toMatch(/911.*988.*FrontLine.*211/s);
  });

  it('every HELP-type reply lists the 24/7 options: HELP, CALL ME, NO, check-in 2 and 3', async () => {
    const { ctx, sms } = makeTestCtx(tdb.db);
    await seedOrg(ctx, { person: true });
    for (const word of ['HELP', 'call me', 'no', '2', '3']) {
      await text(ctx, PHONE, word);
      expect(sentTo(sms, PHONE).at(-1), word).toMatch(/911.*988.*FrontLine.*211/s);
    }
  });

  it('NO, RIDE and CALL ME create alerts; RIDE includes the visit time and place', async () => {
    const { ctx } = makeTestCtx(tdb.db);
    await seedOrg(ctx, { person: true });
    await text(ctx, PHONE, 'no');
    await text(ctx, PHONE, 'Ride');
    await text(ctx, PHONE, 'call me');
    expect(await alertsOf(ctx)).toEqual(['help', 'no', 'ride']);
    const [ride] = await ctx.db.select().from(s.alerts).where(eq(s.alerts.kind, 'ride'));
    expect(ride.reason).toMatch(/Nov 25.*9 Main St/);
  });

  it('repeated HELP does not create duplicate alerts', async () => {
    const { ctx } = makeTestCtx(tdb.db);
    await seedOrg(ctx, { person: true });
    await text(ctx, PHONE, 'HELP');
    await text(ctx, PHONE, 'help!');
    expect(await alertsOf(ctx)).toEqual(['help']);
  });

  it('check-in 1 is fine; 2 and 3 alert staff', async () => {
    const { ctx } = makeTestCtx(tdb.db);
    await seedOrg(ctx, { person: true });
    await text(ctx, PHONE, '1');
    expect(await alertsOf(ctx)).toEqual([]);
    await text(ctx, PHONE, '2');
    expect(await alertsOf(ctx)).toEqual(['help']);
  });

  it('YES confirms with no alert; unknown words get a help message', async () => {
    const { ctx, sms } = makeTestCtx(tdb.db);
    await seedOrg(ctx, { person: true });
    await text(ctx, PHONE, 'YES');
    await text(ctx, PHONE, 'banana');
    expect(await alertsOf(ctx)).toEqual([]);
    expect(sentTo(sms, PHONE).at(-1)).toMatch(/We did not understand that\. Reply YES, NO, HELP, CALL ME or RIDE/);
  });

  it('logs every inbound text', async () => {
    const { ctx } = makeTestCtx(tdb.db);
    await seedOrg(ctx, { person: true });
    await text(ctx, PHONE, 'HELP');
    const inbound = await ctx.db.select().from(s.messages).where(eq(s.messages.direction, 'in'));
    expect(inbound.map((m) => m.body)).toEqual(['HELP']);
  });
});

describe('repeated START does not keep re-sending messages', () => {
  const N = '2165550999';
  const count = (sms: ReturnType<typeof makeTestCtx>['sms']) => sentTo(sms, N).length;

  it('START twice in a row sends the join request once', async () => {
    const { ctx, sms } = makeTestCtx(tdb.db);
    await seedOrg(ctx);
    await text(ctx, N, 'START');
    await text(ctx, N, 'START');
    await text(ctx, N, 'start');
    expect(count(sms)).toBe(1);
    expect(sentTo(sms, N)[0]).toMatch(/^Reply YES to join/);
    expect(await ctx.db.select().from(s.people)).toHaveLength(1);
  });

  it('after 10 minutes a still-pending person gets one short reminder, not the long text, then quiet again', async () => {
    const { ctx, sms, advance } = makeTestCtx(tdb.db);
    await seedOrg(ctx);
    await text(ctx, N, 'START');
    advance(11 * 60_000);
    await text(ctx, N, 'START');
    expect(count(sms)).toBe(2);
    expect(sentTo(sms, N)[1]).toBe('You already asked to join. Reply YES to join, or STOP to quit. Joining is optional.');
    await text(ctx, N, 'START');
    expect(count(sms)).toBe(2);
    const [p] = await ctx.db.select().from(s.people).where(eq(s.people.phone, N));
    expect(p.status).toBe('pending');
  });

  it('an enrolled person with a visit gets it once, again only after the window', async () => {
    const { ctx, sms, advance } = makeTestCtx(tdb.db);
    await seedOrg(ctx, { person: true });
    await text(ctx, PHONE, 'START');
    await text(ctx, PHONE, 'START');
    expect(sentTo(sms, PHONE)).toHaveLength(1);
    advance(11 * 60_000);
    await text(ctx, PHONE, 'START');
    expect(sentTo(sms, PHONE)).toHaveLength(2);
  });

  it('START mid-booking never restarts it: quiet at first, then it repeats the same question', async () => {
    const { ctx, sms, advance } = makeTestCtx(tdb.db);
    await seedOrg(ctx);
    await text(ctx, N, 'START');
    await text(ctx, N, 'YES');
    await text(ctx, N, 'Jordan Smith');
    await text(ctx, N, '1');
    await text(ctx, N, '3');
    // consent, shared-phone question, welcome, "Next step: talk with a case manager"
    const before = count(sms);
    await text(ctx, N, 'START');
    expect(count(sms)).toBe(before);

    advance(11 * 60_000);
    await text(ctx, N, 'START');
    expect(sentTo(sms, N).at(-1)).toMatch(/^Next step: talk with our team/);

    await text(ctx, N, 'phone'); // now awaiting a time
    const offered = sentTo(sms, N).at(-1)!;
    advance(11 * 60_000);
    await text(ctx, N, 'START');
    expect(sentTo(sms, N).at(-1)).toMatch(/Pick a time for a phone call/);
    const [p] = await ctx.db.select().from(s.people).where(eq(s.people.phone, N));
    expect(p.chatState).toBe('awaiting_slot');
    expect(await ctx.db.select().from(s.appointments)).toHaveLength(0);
    expect(offered).toMatch(/1\) .* 2\) .* 3\) /); // the offer had real times
  });

  it('START after STOP still re-enrolls with the full consent text', async () => {
    const { ctx, sms } = makeTestCtx(tdb.db);
    await seedOrg(ctx);
    await text(ctx, N, 'START');
    await text(ctx, N, 'STOP');
    await text(ctx, N, 'START');
    expect(sentTo(sms, N)).toHaveLength(2);
    expect(sentTo(sms, N)[1]).toMatch(/^Reply YES to join\. We will text you/);
  });
});

describe('words outside the approved list', () => {
  const NOT_UNDERSTOOD = /^We did not understand that\. Reply YES, NO, HELP, CALL ME or RIDE\. Text STOP to quit\./;

  it('an enrolled person gets a clear error with the choices and the 24/7 list, and the text is not echoed back', async () => {
    const { ctx, sms } = makeTestCtx(tdb.db);
    await seedOrg(ctx, { person: true });
    await text(ctx, PHONE, 'banana <script>alert(1)</script>');
    const reply = sentTo(sms, PHONE).at(-1)!;
    expect(reply).toMatch(NOT_UNDERSTOOD);
    expect(reply).toMatch(/911.*988.*FrontLine.*211/s);
    expect(reply).not.toMatch(/banana|script/i);
    expect(await alertsOf(ctx)).toEqual([]); // one unclear message is not an alert
  });

  it('a second unclear message in a row alerts staff; a valid reply in between resets the count', async () => {
    const { ctx, sms } = makeTestCtx(tdb.db);
    await seedOrg(ctx, { person: true });
    await text(ctx, PHONE, 'asdf');
    await text(ctx, PHONE, '1'); // valid
    await text(ctx, PHONE, 'qwerty');
    expect(await alertsOf(ctx)).toEqual([]);
    await text(ctx, PHONE, 'zxcv');
    expect(await alertsOf(ctx)).toEqual(['unclear']);
    expect(sentTo(sms, PHONE).at(-1)).toMatch(/^We still could not understand\. A person will read your messages\./);
    expect(sentTo(sms, PHONE).at(-1)).toMatch(/911.*988.*211/s);
  });

  it('thanks and OK get a friendly reply, no alert, and do not count as unclear', async () => {
    const { ctx, sms } = makeTestCtx(tdb.db);
    await seedOrg(ctx, { person: true });
    await text(ctx, PHONE, 'asdf');
    await text(ctx, PHONE, 'Thanks!');
    expect(sentTo(sms, PHONE).at(-1)).toMatch(/^You are welcome/);
    await text(ctx, PHONE, 'qwerty');
    expect(await alertsOf(ctx)).toEqual([]);
  });

  it('an empty or blank message is treated as not understood', async () => {
    const { ctx, sms } = makeTestCtx(tdb.db);
    await seedOrg(ctx, { person: true });
    await text(ctx, PHONE, '   ');
    expect(sentTo(sms, PHONE).at(-1)).toMatch(NOT_UNDERSTOOD);
  });

  it('a person still deciding (pending) is told to reply YES or STOP, and stays pending', async () => {
    const { ctx, sms } = makeTestCtx(tdb.db);
    await seedOrg(ctx);
    await text(ctx, '2165550999', 'START');
    await text(ctx, '2165550999', 'maybe later');
    expect(sentTo(sms, '2165550999').at(-1)).toBe('We did not understand that. Reply YES to join, or STOP to quit. Joining is optional.');
    const [p] = await ctx.db.select().from(s.people).where(eq(s.people.phone, '2165550999'));
    expect(p.status).toBe('pending');
  });

  it('someone not enrolled is told to text START, at most once an hour', async () => {
    const { ctx, sms, advance } = makeTestCtx(tdb.db);
    await seedOrg(ctx);
    await text(ctx, '2165550888', 'hello');
    expect(sentTo(sms, '2165550888')).toHaveLength(1);
    expect(sentTo(sms, '2165550888')[0]).toMatch(/^We did not understand that\. To join, text START\. Emergency: 911/);
    await text(ctx, '2165550888', 'hello?');
    expect(sentTo(sms, '2165550888')).toHaveLength(1); // rate limited
    advance(61 * 60_000);
    await text(ctx, '2165550888', 'hello again');
    expect(sentTo(sms, '2165550888')).toHaveLength(2);
    expect(await ctx.db.select().from(s.people)).toHaveLength(0); // never creates a person without START
  });

  it('a number that texted STOP is never messaged, even with no record', async () => {
    const { ctx, sms } = makeTestCtx(tdb.db);
    await seedOrg(ctx);
    await text(ctx, '2165550888', 'STOP');
    await text(ctx, '2165550888', 'hello');
    await text(ctx, '2165550888', 'help');
    expect(sms.sent).toHaveLength(0);
    await text(ctx, '2165550888', 'START'); // they can come back by choice
    expect(sentTo(sms, '2165550888')[0]).toMatch(/Reply YES to join/);
  });
});

describe('after hours (North Star is closed weekends and has short days)', () => {
  it('closed on a weekend: says closed and when staff are back, never promises a call tonight', async () => {
    const { ctx, sms } = makeTestCtx(tdb.db, SAT_NOON);
    await seedOrg(ctx, { person: true });
    await text(ctx, PHONE, 'HELP');
    const reply = sentTo(sms, PHONE).at(-1)!;
    expect(reply).toMatch(/Staff are closed now\. A person will contact you when we open: Mon, Nov 30, 12:00 PM/);
    expect(reply).not.toMatch(/will contact you soon/);
    expect(reply).toMatch(/911.*988.*FrontLine.*211/s);
  });

  it('closed before opening on a weekday names the opening time', async () => {
    const { ctx, sms } = makeTestCtx(tdb.db); // Monday 10 AM, opens at noon
    await seedOrg(ctx, { person: true });
    await text(ctx, PHONE, 'no');
    expect(sentTo(sms, PHONE).at(-1)).toMatch(/Staff are closed now\. A person will contact you when we open: Mon, Nov 23, 12:00 PM/);
  });

  it('open: says staff are in and until when', async () => {
    const { ctx, sms } = makeTestCtx(tdb.db, MON_1PM);
    await seedOrg(ctx, { person: true });
    await text(ctx, PHONE, 'HELP');
    expect(sentTo(sms, PHONE).at(-1)).toMatch(/A person will contact you soon\. Staff are open until 8:00 PM today/);
  });

  it('ride replies are honest too', async () => {
    const { ctx, sms } = makeTestCtx(tdb.db, SAT_NOON);
    await seedOrg(ctx, { person: true });
    await text(ctx, PHONE, 'ride');
    expect(sentTo(sms, PHONE).at(-1)).toMatch(/Staff are closed now\. A person will contact you when we open/);
  });

  it('the first text tells the person staff status', async () => {
    const { ctx, sms } = makeTestCtx(tdb.db, SAT_NOON);
    await seedOrg(ctx);
    await text(ctx, '2165550999', 'START');
    expect(sentTo(sms, '2165550999')[0]).toMatch(/Staff are closed now\. Next open: Mon, Nov 30, 12:00 PM/);
    expect(sentTo(sms, '2165550999')[0]).toMatch(/911.*988.*FrontLine.*211/s);
  });

  it('alerts record after-hours and the due time (end of the next staffed window)', async () => {
    const { ctx } = makeTestCtx(tdb.db, SAT_NOON);
    await seedOrg(ctx, { person: true });
    await text(ctx, PHONE, 'HELP');
    const [a] = await ctx.db.select().from(s.alerts);
    expect(a.afterHours).toBe(true);
    expect(a.dueAt!.toISOString()).toBe('2026-12-01T01:00:00.000Z'); // Mon Nov 30, 8:00 PM EST
  });

  it('alerts during staffed hours are not after-hours and are due at closing', async () => {
    const { ctx } = makeTestCtx(tdb.db, MON_1PM);
    await seedOrg(ctx, { person: true });
    await text(ctx, PHONE, 'HELP');
    const [a] = await ctx.db.select().from(s.alerts);
    expect(a.afterHours).toBe(false);
    expect(a.dueAt!.toISOString()).toBe('2026-11-24T01:00:00.000Z'); // Mon Nov 23, 8:00 PM EST
  });

  it('falls back to plain text hours when an organization has no structured hours', async () => {
    const { ctx, sms } = makeTestCtx(tdb.db);
    const { org } = await seedOrg(ctx, { person: true });
    await ctx.db.update(s.orgs).set({ hours: null, staffHours: 'weekdays 9 to 5' }).where(eq(s.orgs.id, org.id));
    await text(ctx, PHONE, 'START');
    await text(ctx, PHONE, 'HELP');
    expect(sentTo(sms, PHONE).at(-1)).toMatch(/A person will contact you\./);
    const [a] = await ctx.db.select().from(s.alerts);
    expect(a.afterHours).toBe(false);
    expect(a.dueAt).toBeNull();
  });
});

describe('STOP and sending rules (FR-5, FR-35, FR-38, NFR-9)', () => {
  it('STOP withdraws consent, sends nothing back, and blocks every later send', async () => {
    const { ctx, sms } = makeTestCtx(tdb.db);
    const { person } = await seedOrg(ctx, { person: true });
    await text(ctx, PHONE, 'stop');
    const [p] = await ctx.db.select().from(s.people).where(eq(s.people.id, person!.id));
    expect(p.status).toBe('stopped');
    const withdraws = await ctx.db.select().from(s.consents).where(and(eq(s.consents.personId, p.id), eq(s.consents.kind, 'withdraw')));
    expect(withdraws).toHaveLength(1);
    expect(sms.sent).toHaveLength(0);

    // Even a direct, forced send must not reach a stopped person.
    expect(await sendText(ctx, person!, 'welcome', 'hello', { force: true })).toBeNull();
    await text(ctx, PHONE, 'HELP');
    expect(sms.sent).toHaveLength(0);
  });

  it('START after STOP re-enrolls with a new consent step', async () => {
    const { ctx, sms } = makeTestCtx(tdb.db);
    await seedOrg(ctx, { person: true });
    await text(ctx, PHONE, 'STOP');
    await text(ctx, PHONE, 'START');
    expect(sentTo(sms, PHONE).at(-1)).toMatch(/Reply YES/);
    await text(ctx, PHONE, 'YES');
    const [p] = await ctx.db.select().from(s.people).where(eq(s.people.phone, PHONE));
    expect(p.status).toBe('active');
    const consents = await ctx.db.select().from(s.consents).where(eq(s.consents.personId, p.id));
    expect(consents.map((c) => c.kind)).toEqual(['withdraw', 'grant']);
  });

  it('calls-only and paused people get no texts', async () => {
    const { ctx, sms } = makeTestCtx(tdb.db);
    const { person } = await seedOrg(ctx, { person: true });
    await ctx.db.update(s.people).set({ callsOnly: true, sharedPhone: true }).where(eq(s.people.id, person!.id));
    await text(ctx, PHONE, 'START');
    expect(sms.sent).toHaveLength(0);
    await ctx.db.update(s.people).set({ callsOnly: false, status: 'paused' }).where(eq(s.people.id, person!.id));
    const [paused] = await ctx.db.select().from(s.people).where(eq(s.people.id, person!.id));
    expect(await sendText(ctx, paused, 'other', 'hi')).toBeNull();
  });

  it('a failed delivery creates an undelivered alert', async () => {
    const { ctx } = makeTestCtx(tdb.db);
    await seedOrg(ctx, { person: true, phone: '2165550000' });
    await text(ctx, '2165550000', 'START');
    expect(await alertsOf(ctx)).toEqual(['undelivered']);
  });
});
