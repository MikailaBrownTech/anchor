import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import * as s from '@/db/schema';
import { handleInbound } from '@/server/messaging';
import { createTestDb, makeTestCtx, seedOrg, ORG_NUMBER, MON_1PM, SAT_NOON } from './helpers/testdb';

const NEW = '2165550999';
let tdb: Awaited<ReturnType<typeof createTestDb>>;
type TC = ReturnType<typeof makeTestCtx>;

beforeAll(async () => { tdb = await createTestDb(); });
afterAll(async () => { await tdb.close(); });
beforeEach(async () => { await tdb.reset(); });

const text = (ctx: TC['ctx'], from: string, body: string) => handleInbound(ctx, from, ORG_NUMBER, body);
const last = (sms: TC['sms'], to = NEW) => sms.sent.filter((m) => m.to === to).at(-1)!.body;
const contactAppts = (ctx: TC['ctx']) => ctx.db.select().from(s.appointments).where(eq(s.appointments.kind, 'contact'));
async function enroll(t: TC, phone = NEW) {
  await text(t.ctx, phone, 'START');
  await text(t.ctx, phone, 'YES');
  await text(t.ctx, phone, 'Jordan Smith');
  await text(t.ctx, phone, '1'); // only me uses this phone
  await text(t.ctx, phone, '3'); // what they need first
}

describe('booking a time with a case manager (new person, no visit yet)', () => {
  it('PHONE offers the first open time on each of the next three days, earliest first', async () => {
    const t = makeTestCtx(tdb.db); // Monday 10 AM Cleveland, staff open at noon
    await seedOrg(t.ctx);
    await enroll(t);
    await text(t.ctx, NEW, 'phone');
    expect(last(t.sms)).toMatch(/Pick a time for a phone call: 1\) Mon, Nov 23, 12:00 PM {2}2\) Tue, Nov 24, 8:00 AM {2}3\) Wed, Nov 25, 8:00 AM\. Reply 1, 2 or 3\./);
  });

  it('picking a time books a confirmed phone appointment and says what will happen', async () => {
    const t = makeTestCtx(tdb.db);
    await seedOrg(t.ctx);
    await enroll(t);
    await text(t.ctx, NEW, 'PHONE');
    await text(t.ctx, NEW, '2');
    const [a] = await contactAppts(t.ctx);
    expect(a).toMatchObject({ kind: 'contact', type: 'Phone call with a case manager', confirmed: true, status: 'scheduled' });
    expect(a.startsAt.toISOString()).toBe('2026-11-24T13:00:00.000Z'); // Tue 8:00 AM EST
    expect(last(t.sms)).toMatch(/^Booked: our team will call you Tue, Nov 24, 8:00 AM \(in [^)]+\) at this number\. Your plan: http/);
    const [p] = await t.ctx.db.select().from(s.people).where(eq(s.people.phone, NEW));
    expect(p.chatState).toBeNull();
  });

  it('VISIT books an in-person time, and the address is on the plan page, not in the text', async () => {
    const t = makeTestCtx(tdb.db);
    await seedOrg(t.ctx);
    await enroll(t);
    await text(t.ctx, NEW, 'in person');
    expect(last(t.sms)).toMatch(/Pick a time for a visit/);
    await text(t.ctx, NEW, '1');
    const [a] = await contactAppts(t.ctx);
    expect(a.type).toBe('Visit with a case manager');
    expect(a.place).toBe('1834 E. 55th St., Cleveland, OH 44103');
    expect(last(t.sms)).toMatch(/^Booked: come in Mon, Nov 23, 12:00 PM \(in [^)]+\)\. Address and directions: http.*RIDE/);
    expect(last(t.sms)).not.toMatch(/55th|E\./);
  });

  it('enrolling on a weekend offers Monday, Tuesday and Wednesday', async () => {
    const t = makeTestCtx(tdb.db, SAT_NOON);
    await seedOrg(t.ctx);
    await enroll(t);
    await text(t.ctx, NEW, 'phone');
    expect(last(t.sms)).toMatch(/1\) Mon, Nov 30, 12:00 PM {2}2\) Tue, Dec 1, 8:00 AM {2}3\) Wed, Dec 2, 8:00 AM/);
  });

  it('respects the lead time: during staffed hours the first slot is an hour or more away', async () => {
    const t = makeTestCtx(tdb.db, MON_1PM); // 1:00 PM, open until 8 PM, lead 60 minutes
    await seedOrg(t.ctx);
    await enroll(t);
    await text(t.ctx, NEW, 'phone');
    expect(last(t.sms)).toMatch(/1\) Mon, Nov 23, 2:00 PM/);
  });

  it('skips a day when the rest of its window is too short (Thursday closes at 1 PM)', async () => {
    const t = makeTestCtx(tdb.db, '2026-11-26T17:45:00Z'); // Thu 12:45 PM, earliest 1:45 PM is after closing
    await seedOrg(t.ctx);
    await enroll(t);
    await text(t.ctx, NEW, 'phone');
    expect(last(t.sms)).toMatch(/1\) Fri, Nov 27, 8:00 AM {2}2\) Mon, Nov 30, 12:00 PM {2}3\) Tue, Dec 1, 8:00 AM/);
  });

  it('a slot that is already taken is not offered; the next one that day is', async () => {
    const t = makeTestCtx(tdb.db);
    const { org } = await seedOrg(t.ctx);
    const [other] = await t.ctx.db.insert(s.people).values({ orgId: org.id, name: 'Other', phone: '2165550222', status: 'active' }).returning();
    await t.ctx.db.insert(s.appointments).values({
      personId: other.id, kind: 'contact', provider: 'x', place: 'y', startsAt: new Date('2026-11-23T17:00:00Z'), // Mon 12:00 PM
    });
    await enroll(t);
    await text(t.ctx, NEW, 'phone');
    expect(last(t.sms)).toMatch(/1\) Mon, Nov 23, 12:30 PM/);
  });

  it('two case workers can share a slot', async () => {
    const t = makeTestCtx(tdb.db);
    const { org } = await seedOrg(t.ctx);
    await t.ctx.db.update(s.orgs).set({ slotCapacity: 2 }).where(eq(s.orgs.id, org.id));
    const [other] = await t.ctx.db.insert(s.people).values({ orgId: org.id, name: 'Other', phone: '2165550222', status: 'active' }).returning();
    await t.ctx.db.insert(s.appointments).values({
      personId: other.id, kind: 'contact', provider: 'x', place: 'y', startsAt: new Date('2026-11-23T17:00:00Z'),
    });
    await enroll(t);
    await text(t.ctx, NEW, 'phone');
    expect(last(t.sms)).toMatch(/1\) Mon, Nov 23, 12:00 PM/);
  });

  it('if the chosen time is taken before the person replies, they are shown new times', async () => {
    const t = makeTestCtx(tdb.db);
    const { org } = await seedOrg(t.ctx);
    await enroll(t);
    await text(t.ctx, NEW, 'phone'); // offered Mon 12:00, Tue 8:00, Wed 8:00
    const [other] = await t.ctx.db.insert(s.people).values({ orgId: org.id, name: 'Other', phone: '2165550222', status: 'active' }).returning();
    await t.ctx.db.insert(s.appointments).values({
      personId: other.id, kind: 'contact', provider: 'x', place: 'y', startsAt: new Date('2026-11-23T17:00:00Z'),
    });
    await text(t.ctx, NEW, '1');
    expect(last(t.sms)).toMatch(/^That time was just taken\. Pick a time for a phone call: 1\) Mon, Nov 23, 12:30 PM/);
    expect(await contactAppts(t.ctx)).toHaveLength(1); // only the other person's
  });

  it('unclear replies re-ask without losing the person\'s place', async () => {
    const t = makeTestCtx(tdb.db);
    await seedOrg(t.ctx);
    await enroll(t);
    await text(t.ctx, NEW, 'banana');
    expect(last(t.sms)).toMatch(/^We did not understand that. Reply PHONE for a phone call, or VISIT to come in/);
    await text(t.ctx, NEW, 'yes');
    expect(last(t.sms)).toMatch(/^We did not understand that. Reply PHONE for a phone call/);
    await text(t.ctx, NEW, 'phone');
    await text(t.ctx, NEW, '9');
    expect(last(t.sms)).toMatch(/^We did not understand that. Reply 1, 2 or 3 to pick a time/);
    await text(t.ctx, NEW, '1');
    expect(await contactAppts(t.ctx)).toHaveLength(1);
  });

  it('HELP still works mid-booking and does not lose the place', async () => {
    const t = makeTestCtx(tdb.db);
    await seedOrg(t.ctx);
    await enroll(t);
    await text(t.ctx, NEW, 'HELP');
    expect((await t.ctx.db.select().from(s.alerts)).map((a) => a.kind)).toEqual(['help']);
    const [p] = await t.ctx.db.select().from(s.people).where(eq(s.people.phone, NEW));
    expect(p.chatState).toBe('awaiting_mode');
    await text(t.ctx, NEW, 'phone');
    expect(last(t.sms)).toMatch(/Pick a time/);
  });

  it('STOP mid-booking ends everything and later texts get no reply', async () => {
    const t = makeTestCtx(tdb.db);
    await seedOrg(t.ctx);
    await enroll(t);
    await text(t.ctx, NEW, 'phone');
    await text(t.ctx, NEW, 'stop');
    const [p] = await t.ctx.db.select().from(s.people).where(eq(s.people.phone, NEW));
    expect(p).toMatchObject({ status: 'stopped', chatState: null });
    const before = t.sms.sent.length;
    await text(t.ctx, NEW, '1');
    expect(t.sms.sent).toHaveLength(before);
  });

  it('with no open times, staff get an alert and the person is told honestly', async () => {
    const t = makeTestCtx(tdb.db);
    const { org } = await seedOrg(t.ctx);
    await t.ctx.db.update(s.orgs).set({ hours: {} }).where(eq(s.orgs.id, org.id));
    await enroll(t);
    await text(t.ctx, NEW, 'phone');
    expect(last(t.sms)).toMatch(/^No times are open right now\./);
    expect((await t.ctx.db.select().from(s.alerts)).map((a) => a.kind)).toEqual(['new_enrollment']);
  });

  it('START from an enrolled person with nothing booked restarts booking', async () => {
    const t = makeTestCtx(tdb.db);
    await seedOrg(t.ctx);
    await enroll(t);
    await text(t.ctx, NEW, 'phone');
    await text(t.ctx, NEW, '1');
    await t.ctx.db.update(s.appointments).set({ status: 'cancelled' });
    t.advance(11 * 60_000); // a repeated START right away is ignored; after the window it is answered
    await text(t.ctx, NEW, 'START');
    expect(last(t.sms)).toMatch(/^Next step: talk with our team/);
  });

  it('booking texts stay neutral and never reveal treatment', async () => {
    const t = makeTestCtx(tdb.db);
    await seedOrg(t.ctx);
    await enroll(t);
    for (const w of ['phone', '1', 'START', 'visit', '2']) await text(t.ctx, NEW, w);
    const all = t.sms.sent.filter((m) => m.to === NEW).map((m) => m.body).join('\n');
    expect(all).not.toMatch(/treatment|intake|clinic|program|recovery|55th/i);
  });
});
