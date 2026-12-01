import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import * as s from '@/db/schema';
import { handleInbound } from '@/server/messaging';
import { outcomes } from '@/server/outcomes';
import * as ops from '@/server/staff';
import { createTestDb, makeTestCtx, seedOrg, ORG_NUMBER, MON_1PM } from './helpers/testdb';

const P1 = '2165550111';
const P2 = '2165550333';
const DAY = 86_400_000;
let tdb: Awaited<ReturnType<typeof createTestDb>>;

beforeAll(async () => { tdb = await createTestDb(); });
afterAll(async () => { await tdb.close(); });
beforeEach(async () => { await tdb.reset(); });

async function setup() {
  const t = makeTestCtx(tdb.db, MON_1PM);
  const { org, person } = await seedOrg(t.ctx, { person: true });
  const mk = async (orgId: number, email: string, role: 'case_manager' | 'program_manager') =>
    (await t.ctx.db.insert(s.staff).values({ orgId, name: email, email, role }).returning())[0];
  const [other] = await t.ctx.db.insert(s.orgs).values({ name: 'Other', smsNumber: '2165550200' }).returning();
  return {
    t, person: person!,
    dana: await mk(org.id, 'dana@x.test', 'case_manager'),
    priya: await mk(org.id, 'priya@x.test', 'program_manager'),
    outsider: await mk(other.id, 'eve@x.test', 'program_manager'),
  };
}

/** Two people: one keeps their visit; one misses it for lack of a ride, then texts STOP. */
async function story() {
  const w = await setup();
  const { t, dana } = w;
  const two = await ops.addPerson(t.ctx, dana, {
    name: 'Second', phone: P2, consent: true,
    appointment: { when: '2026-11-24T10:00', provider: 'P', type: 'Treatment intake', place: '1 A St' },
  });
  t.advance(60_000);
  await handleInbound(t.ctx, P2, ORG_NUMBER, 'YES');
  await handleInbound(t.ctx, P1, ORG_NUMBER, 'HELP');
  await handleInbound(t.ctx, P1, ORG_NUMBER, 'NO');
  const [help] = (await ops.listAlerts(t.ctx, dana)).filter((a) => a.alert.kind === 'help');
  await ops.claimAlert(t.ctx, dana, help.alert.id); // acted on at once; the NO alert is left alone
  t.advance(3 * DAY);
  const visits = await t.ctx.db.select().from(s.appointments);
  await ops.recordOutcome(t.ctx, dana, visits.find((v) => v.personId === w.person.id)!.id, 'kept');
  await ops.recordOutcome(t.ctx, dana, visits.find((v) => v.personId === two.id)!.id, 'missed', 'no ride');
  await handleInbound(t.ctx, P2, ORG_NUMBER, 'STOP');
  return w;
}

describe('outcomes (FR-16 and the PRD success metrics)', () => {
  it('counts joining, replies, kept and missed visits, opt-outs and alert response', async () => {
    const { t, priya } = await story();
    const o = await outcomes(t.ctx, priya, 30);
    expect(o).toMatchObject({
      enrolled: 2, replied: 2, keptWithin7: 1, stillInWindow: 2, optedOut: 1,
      asked: 1, answered: 1, missedTotal: 1, unrecorded: 0,
      alertsRaised: 2, alertsTimed: 2, alertsOnTime: 1, medianStaffedMinutes: 0,
    });
    expect(Object.fromEntries(o.reasons.map((r) => [r.reason, r.count]))).toEqual({
      'no ride': 1, 'no ID': 0, 'program full': 0, 'could not reach': 0, other: 0,
    });
  });

  it('contains no names or phone numbers', async () => {
    const { t, priya } = await story();
    const json = JSON.stringify(await outcomes(t.ctx, priya, 0));
    expect(json).not.toMatch(/Second|Test Person|2165550/);
  });

  it('limits the group to people who joined in the period', async () => {
    const { t, priya } = await story();
    t.advance(10 * DAY);
    expect((await outcomes(t.ctx, priya, 7)).enrolled).toBe(0);
    expect((await outcomes(t.ctx, priya, 30)).enrolled).toBe(2);
  });

  it('does not count case manager time as a treatment visit', async () => {
    const { t, priya, person } = await setup();
    await t.ctx.db.update(s.appointments).set({ kind: 'contact', status: 'kept' }).where(eq(s.appointments.personId, person.id));
    expect((await outcomes(t.ctx, priya, 0)).keptWithin7).toBe(0);
  });

  it('flags past visits with no outcome recorded', async () => {
    const { t, priya } = await setup();
    t.advance(5 * DAY);
    expect((await outcomes(t.ctx, priya, 0)).unrecorded).toBe(1);
  });

  it('is for program managers only, covers only their organization, and the view is logged', async () => {
    const { t, dana, priya, outsider } = await story();
    await expect(outcomes(t.ctx, dana, 0)).rejects.toThrow(/program manager/);
    const empty = await outcomes(t.ctx, outsider, 0);
    expect(empty).toMatchObject({ enrolled: 0, missedTotal: 0, alertsRaised: 0, medianStaffedMinutes: null });
    await outcomes(t.ctx, priya, 0);
    const log = await t.ctx.db.select().from(s.auditLog).where(eq(s.auditLog.action, 'view.outcomes'));
    expect(log.length).toBe(2);
  });
});
