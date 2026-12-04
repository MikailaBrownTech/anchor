import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import * as s from '@/db/schema';
import * as ops from '@/server/staff';
import { inTextingHours } from '@/server/auto-texts';
import { clevelandToUtc } from '@/lib/hours';
import { createTestDb, makeTestCtx, seedOrg, MON_1PM } from './helpers/testdb';

let tdb: Awaited<ReturnType<typeof createTestDb>>;
beforeAll(async () => { tdb = await createTestDb(); });
afterAll(async () => { await tdb.close(); });
beforeEach(async () => { await tdb.reset(); });

async function setup() {
  const t = makeTestCtx(tdb.db, MON_1PM);
  const { org, person } = await seedOrg(t.ctx, { person: true });
  const mk = async (name: string, role: 'case_manager' | 'program_manager') =>
    (await t.ctx.db.insert(s.staff).values({ orgId: org.id, name, role, email: `${name}@x.test`, authUserId: `auth-${name}` }).returning())[0];
  const dana = await mk('dana', 'case_manager');
  const lee = await mk('lee', 'case_manager');
  const priya = await mk('priya', 'program_manager');
  const [alert] = await t.ctx.db.insert(s.alerts).values({
    orgId: org.id, personId: person!.id, kind: 'help', reason: 'Asked for help', status: 'claimed', ownerId: dana.id,
  }).returning();
  return { t, dana, lee, priya, alert };
}

describe('follow-up time and mark done', () => {
  it('the owner can move the follow-up time; it stays open', async () => {
    const x = await setup();
    await ops.setAlertDue(x.t.ctx, x.dana, x.alert.id, '2026-11-25T10:00');
    const [a] = await x.t.ctx.db.select().from(s.alerts).where(eq(s.alerts.id, x.alert.id));
    expect(a.dueAt).not.toBeNull();
    expect(a.status).toBe('claimed');
  });
  it('rejects a past time', async () => {
    const x = await setup();
    await expect(ops.setAlertDue(x.t.ctx, x.dana, x.alert.id, '2026-11-01T10:00')).rejects.toThrow(/future/);
  });
  it("someone else's started alert cannot be changed by another case manager, but a manager can", async () => {
    const x = await setup();
    await expect(ops.setAlertDue(x.t.ctx, x.lee, x.alert.id, '2026-11-25T10:00')).rejects.toThrow(/Only the person/);
    await ops.setAlertDue(x.t.ctx, x.priya, x.alert.id, '2026-11-25T10:00');
  });
  it('mark done closes it and follows the same permission as closing', async () => {
    const x = await setup();
    await expect(ops.markDone(x.t.ctx, x.lee, x.alert.id)).rejects.toThrow(/Claim/);
    await ops.markDone(x.t.ctx, x.dana, x.alert.id);
    const [a] = await x.t.ctx.db.select().from(s.alerts).where(eq(s.alerts.id, x.alert.id));
    expect(a.status).toBe('closed');
    await expect(ops.setAlertDue(x.t.ctx, x.dana, x.alert.id, '2026-11-26T10:00')).rejects.toThrow(/closed/);
  });
});

describe('texting hours', () => {
  const night = clevelandToUtc(2026, 11, 24, 3, 0);
  it('are enforced when QUIET_HOURS is on', () => {
    expect(inTextingHours(night)).toBe(false);
    expect(inTextingHours(clevelandToUtc(2026, 11, 24, 10, 0))).toBe(true);
  });
  it('are not enforced by default', () => {
    const was = process.env.QUIET_HOURS;
    delete process.env.QUIET_HOURS;
    try { expect(inTextingHours(night)).toBe(true); } finally { if (was !== undefined) process.env.QUIET_HOURS = was; }
  });
});
