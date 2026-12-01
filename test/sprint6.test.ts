import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as s from '@/db/schema';
import { matches } from '@/lib/search';
import { fmtDate, greeting } from '@/lib/time';
import { dueForRemoval, recordDeletionRequest, removedCount, removePersonData } from '@/server/retention';
import * as ops from '@/server/staff';
import { listTemplates, saveDraft } from '@/server/templates';
import { createTestDb, makeTestCtx, seedOrg, MON_1PM } from './helpers/testdb';

const DAY = 86_400_000;
let tdb: Awaited<ReturnType<typeof createTestDb>>;

beforeAll(async () => { tdb = await createTestDb(); });
afterAll(async () => { await tdb.close(); });
beforeEach(async () => { await tdb.reset(); });

async function setup() {
  const t = makeTestCtx(tdb.db, MON_1PM);
  const { org, person } = await seedOrg(t.ctx, { person: true });
  const [other] = await t.ctx.db.insert(s.orgs).values({ name: 'Other', smsNumber: '2165550200' }).returning();
  const mk = async (orgId: number, name: string, role: 'case_manager' | 'program_manager') =>
    (await t.ctx.db.insert(s.staff).values({ orgId, name, role, email: `${name}@x.test` }).returning())[0];
  const visit = (startsAt: Date) =>
    t.ctx.db.insert(s.appointments).values({ personId: person!.id, provider: 'P', place: 'X', startsAt }).returning();
  const at = (ms: number) => new Date(t.ctx.now().getTime() + ms);
  // The helper leaves the creation time to the database, which uses the real clock rather than the test's.
  await t.ctx.db.update(s.people).set({ createdAt: t.ctx.now() });
  return {
    t, org, person: person!, visit, at,
    dana: await mk(org.id, 'dana', 'case_manager'),
    priya: await mk(org.id, 'priya', 'program_manager'),
    outsider: await mk(other.id, 'eve', 'program_manager'),
  };
}

describe('a request to remove data', () => {
  it('cancels upcoming visits without a text, and leaves past ones for their outcome', async () => {
    const { t, dana, person, visit, at } = await setup();
    await t.ctx.db.delete(s.appointments);
    const [past] = await visit(at(-DAY));
    const [ahead] = await visit(at(3 * DAY));
    const before = t.sms.sent.length;
    await recordDeletionRequest(t.ctx, dana, person.id);
    const status = new Map((await t.ctx.db.select().from(s.appointments)).map((a) => [a.id, a.status]));
    expect(status.get(past.id)).toBe('scheduled');
    expect(status.get(ahead.id)).toBe('cancelled');
    expect(t.sms.sent.slice(before).filter((m) => /cancelled/i.test(m.body))).toEqual([]);
    const [alert] = (await t.ctx.db.select().from(s.alerts)).filter((a) => a.kind === 'delete_request');
    expect(alert.reason).toMatch(/Tell the provider/);
  });

  it('is not overdue until the 30 days have passed', async () => {
    const { t, dana, person } = await setup();
    await recordDeletionRequest(t.ctx, dana, person.id);
    const [alert] = (await t.ctx.db.select().from(s.alerts)).filter((a) => a.kind === 'delete_request');
    expect(alert.dueAt!.getTime() - t.ctx.now().getTime()).toBe(30 * DAY);
  });
});

describe('last contact', () => {
  it('never counts a visit that has not happened', async () => {
    const { t, dana, priya, person, visit, at } = await setup();
    await recordDeletionRequest(t.ctx, dana, person.id);
    await visit(at(5 * DAY));
    const [due] = await dueForRemoval(t.ctx, priya.orgId);
    expect(due.lastContact.getTime()).toBeLessThanOrEqual(t.ctx.now().getTime());
  });

  it('still protects someone with a visit ahead from being listed as inactive', async () => {
    const { t, visit, at } = await setup();
    await t.ctx.db.delete(s.appointments);
    t.advance(400 * DAY);
    expect(await dueForRemoval(t.ctx)).toHaveLength(1);
    await visit(at(DAY));
    expect(await dueForRemoval(t.ctx)).toEqual([]);
  });
});

describe('what the new screens read', () => {
  it("today's visits are today's only, and only for the staff member's organization", async () => {
    const { t, dana, outsider, visit, at } = await setup();
    await t.ctx.db.delete(s.appointments);
    await visit(at(3_600_000));
    await visit(at(2 * DAY));
    expect(await ops.todaysVisits(t.ctx, dana)).toHaveLength(1);
    expect(await ops.todaysVisits(t.ctx, outsider)).toEqual([]);
  });

  it('the alert screen shows nothing about another organization', async () => {
    const { t, dana, outsider, person } = await setup();
    expect(await ops.alertContext(t.ctx, outsider, person.id)).toBeNull();
    expect(await ops.alertContext(t.ctx, dana, person.id)).not.toBeNull();
  });

  it('removed records are only counted, per organization', async () => {
    const { t, priya, outsider, person } = await setup();
    await removePersonData(t.ctx, priya, person.id);
    expect(await removedCount(t.ctx, priya.orgId)).toBe(1);
    expect(await removedCount(t.ctx, outsider.orgId)).toBe(0);
  });

  it('message history says who wrote each version', async () => {
    const { t, dana } = await setup();
    await saveDraft(t.ctx, dana, 'thanks', 'Any time. Reply HELP to talk to a person.');
    const thanks = (await listTemplates(t.ctx, dana)).find((x) => x.key === 'thanks')!;
    expect(thanks.drafts[0].by).toBe('dana');
  });
});

describe('search', () => {
  const row = 'Tasha W. 2165550132 Asked for help';
  it.each(['', 'tasha', 'HELP', '0132', '(216) 555-0132', '555 01'])('finds a match for "%s"', (q) => {
    expect(matches(row, q)).toBe(true);
  });
  it.each(['marcus', '9999', '13 zz'])('finds nothing for "%s"', (q) => {
    expect(matches(row, q)).toBe(false);
  });
});

describe('dates', () => {
  it('writes a plain date on its own day, with the year', () => {
    expect(fmtDate('2026-11-30')).toBe('Nov 30, 2026');
  });
  it('greets by the clock in Cleveland', () => {
    expect(greeting(new Date('2026-11-30T14:00:00Z'))).toBe('Good morning');
    expect(greeting(new Date('2026-11-30T19:00:00Z'))).toBe('Good afternoon');
    expect(greeting(new Date('2026-11-30T23:00:00Z'))).toBe('Good evening');
  });
});
