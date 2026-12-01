import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import * as s from '@/db/schema';
import { enrollPayload, qrDataUrl } from '@/lib/qr';
import { PHONE_PLACE } from '@/server/booking';
import { handleInbound } from '@/server/messaging';
import { planData, planRequest } from '@/server/plan';
import { makePlanToken } from '@/server/plan-token';
import * as ops from '@/server/staff';
import { sweep } from '@/server/sweep';
import { createTestDb, makeTestCtx, seedOrg, ORG_NUMBER, MON_1PM } from './helpers/testdb';

const PHONE = '2165550111';
const H = 3_600_000;
let tdb: Awaited<ReturnType<typeof createTestDb>>;

beforeAll(async () => { tdb = await createTestDb(); });
afterAll(async () => { await tdb.close(); });
beforeEach(async () => { await tdb.reset(); });

async function setup() {
  const t = makeTestCtx(tdb.db, MON_1PM);
  const { org, person } = await seedOrg(t.ctx, { person: true });
  const [dana] = await t.ctx.db.insert(s.staff).values({ orgId: org.id, name: 'Dana', email: 'dana@x.test', role: 'case_manager' }).returning();
  return { t, org, person: person!, dana, token: makePlanToken(t.ctx, person!.id) };
}
const alerts = (t: ReturnType<typeof makeTestCtx>) => t.ctx.db.select().from(s.alerts);

describe('plan page data (FR-6)', () => {
  it('shows the next visit with directions', async () => {
    const { t, token } = await setup();
    const d = (await planData(t.ctx, token))!;
    expect(d.next!.provider).toBe('Northside Recovery Center');
    expect(d.byPhone).toBe(false);
    expect(d.directionsUrl).toBe(`https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent('9 Main St, Cleveland')}`);
  });

  it('offers no directions for a phone call', async () => {
    const { t, token, person } = await setup();
    await t.ctx.db.update(s.appointments).set({ place: PHONE_PLACE }).where(eq(s.appointments.personId, person.id));
    const d = (await planData(t.ctx, token))!;
    expect(d.byPhone).toBe(true);
    expect(d.directionsUrl).toBeNull();
  });

  it('refuses a bad link, an expired link and a person who texted STOP', async () => {
    const { t, token } = await setup();
    expect(await planData(t.ctx, 'junk')).toBeNull();
    t.advance(15 * 24 * H);
    expect(await planData(t.ctx, token)).toBeNull();
    t.advance(-15 * 24 * H);
    await handleInbound(t.ctx, PHONE, ORG_NUMBER, 'STOP');
    expect(await planData(t.ctx, token)).toBeNull();
    expect(await planRequest(t.ctx, token, 'help')).toBe(false);
  });
});

describe('plan page buttons (US-4)', () => {
  it('a ride request raises one alert with time and place, and pressing again adds nothing', async () => {
    const { t, token } = await setup();
    expect(await planRequest(t.ctx, token, 'ride')).toBe(true);
    expect(await planRequest(t.ctx, token, 'ride')).toBe(true);
    const all = await alerts(t);
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ kind: 'ride' });
    expect(all[0].reason).toMatch(/Nov 25.*9 Main St/);
    expect(t.sms.sent).toHaveLength(1);
  });

  it('a help request raises one help alert', async () => {
    const { t, token } = await setup();
    await planRequest(t.ctx, token, 'help');
    await planRequest(t.ctx, token, 'help');
    expect((await alerts(t)).map((a) => a.kind)).toEqual(['help']);
  });
});

describe('people with no phone (US-5)', () => {
  const visit = { when: '2026-11-25T10:00', provider: 'P', type: 'Treatment intake', place: '1 A St' };

  it('can be added, get a plan, and are never texted or left waiting on a text', async () => {
    const { t, dana } = await setup();
    const a = await ops.addPerson(t.ctx, dana, { name: 'No Phone One', phone: '', noPhone: true, consent: true });
    await ops.addPerson(t.ctx, dana, { name: 'No Phone Two', phone: '', noPhone: true, consent: true, appointment: visit });
    expect(a.phone).toBeNull();
    const [row] = await t.ctx.db.select().from(s.people).where(eq(s.people.id, a.id));
    expect(row.chatState).toBeNull();
    await ops.createAppointment(t.ctx, dana, a.id, visit);
    expect(t.sms.sent).toHaveLength(0);
    expect((await planData(t.ctx, makePlanToken(t.ctx, a.id)))!.next!.place).toBe('1 A St');
    t.advance(30 * 24 * H);
    await sweep(t.ctx);
    const mine = (await alerts(t)).filter((x) => x.personId === a.id);
    expect(mine.map((x) => x.kind)).toEqual(['missed']); // staff still record what happened; no "no reply"
  });

  it('needs the box ticked, and refuses a number together with "no phone"', async () => {
    const { t, dana } = await setup();
    await expect(ops.addPerson(t.ctx, dana, { name: 'X', phone: '', consent: true })).rejects.toThrow(/no phone/);
    await expect(ops.addPerson(t.ctx, dana, { name: 'X', phone: '2165550333', noPhone: true, consent: true })).rejects.toThrow(/Remove the number/);
  });

  it('gets a test text once a number is added', async () => {
    const { t, dana } = await setup();
    const a = await ops.addPerson(t.ctx, dana, { name: 'Later', phone: '', noPhone: true, consent: true });
    await ops.updatePerson(t.ctx, dana, a.id, { type: 'phone', phone: '2165550333' });
    expect(t.sms.sent).toHaveLength(1);
    expect(t.sms.sent[0].to).toBe('2165550333');
  });
});

describe('release card code', () => {
  it('starts a text with START to the organization number, as an image made locally', async () => {
    expect(enrollPayload('2165550100')).toBe('SMSTO:+12165550100:START');
    const url = await qrDataUrl(enrollPayload('2165550100'));
    expect(url.startsWith('data:image/svg+xml;utf8,')).toBe(true);
    expect(decodeURIComponent(url)).toContain('<svg');
  });
});
