import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import * as s from '@/db/schema';
import * as ops from '@/server/staff';
import { ensureCaseManager, pickAssignee } from '@/server/assign';
import { listProviders, removeProvider, saveProvider, updateProvider } from '@/server/providers';
import { draftCloseNote, handoffNote, outcomePatterns, scrub, spanishPreview, suggestNextSteps, suggestReply, suggestWording, triageAlerts, weeklyBrief } from '@/server/ai';
import { patternData } from '@/server/patterns';
import { weekOfVisits } from '@/server/calendar';
import { awaitingEnrollment } from '@/server/waiting';
import { PHONE_PLACE } from '@/server/booking';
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

describe('waiting to enroll', () => {
  it('lists people with no treatment visit, and shows what they asked for', async () => {
    const x = await setup();
    const [person] = await x.t.ctx.db.select().from(s.people);
    await x.t.ctx.db.delete(s.appointments);
    let list = await awaitingEnrollment(x.t.ctx, x.priya);
    expect(list.map((w) => w.person.id)).toContain(person.id);
    expect(list.find((w) => w.person.id === person.id)!.stage).toBe('not started');

    await x.t.ctx.db.insert(s.appointments).values({
      personId: person.id, provider: 'Case manager', type: 'Phone call', kind: 'contact', place: PHONE_PLACE,
      startsAt: new Date(x.t.ctx.now().getTime() + 86_400_000),
    });
    list = await awaitingEnrollment(x.t.ctx, x.priya);
    const row = list.find((w) => w.person.id === person.id)!;
    expect(row.stage).toBe('booked');
    expect(row.wants).toBe('phone');

    await x.t.ctx.db.insert(s.appointments).values({
      personId: person.id, provider: 'Clinic', kind: 'treatment', place: '1 Main St',
      startsAt: new Date(x.t.ctx.now().getTime() + 3 * 86_400_000),
    });
    list = await awaitingEnrollment(x.t.ctx, x.priya);
    expect(list.map((w) => w.person.id)).not.toContain(person.id);
  });
});

describe('calendar week', () => {
  it('groups visits by Cleveland day, Monday to Sunday', async () => {
    const x = await setup();
    const [person] = await x.t.ctx.db.select().from(s.people);
    await x.t.ctx.db.delete(s.appointments);
    // MON_1PM is Monday Nov 23 at 1 PM in Cleveland. Book Tuesday 10 AM and the next Monday 10 AM.
    const tue = clevelandToUtc(2026, 11, 24, 10, 0);
    const nextMon = clevelandToUtc(2026, 11, 30, 10, 0);
    for (const startsAt of [tue, nextMon]) {
      await x.t.ctx.db.insert(s.appointments).values({ personId: person.id, provider: 'Clinic', place: '1 Main St', startsAt });
    }
    const week = await weekOfVisits(x.t.ctx, x.priya, 0);
    expect(week.days.map((d) => d.key)).toEqual(['2026-11-23', '2026-11-24', '2026-11-25', '2026-11-26', '2026-11-27', '2026-11-28', '2026-11-29']);
    expect(week.days[1].visits).toHaveLength(1);
    expect(week.days.reduce((n, d) => n + d.visits.length, 0)).toBe(1);
    const next = await weekOfVisits(x.t.ctx, x.priya, 1);
    expect(next.days[0].key).toBe('2026-11-30');
    expect(next.days[0].visits).toHaveLength(1);
  });
});

describe('saved providers', () => {
  it('saves once, updates by name, and only a manager removes', async () => {
    const x = await setup();
    const a = await saveProvider(x.t.ctx, x.dana, { name: 'Community Clinic', place: '1 Main St', phone: '216-555-0100' });
    await saveProvider(x.t.ctx, x.dana, { name: 'Community Clinic', place: '2 Main St' });
    const list = await listProviders(x.t.ctx, x.dana);
    expect(list).toHaveLength(1);
    expect(list[0].place).toBe('2 Main St');
    expect(list[0].type).toBe('Treatment intake');
    await expect(saveProvider(x.t.ctx, x.dana, { name: ' ', place: 'x' })).rejects.toThrow(/name/);
    await expect(removeProvider(x.t.ctx, x.dana, a.id)).rejects.toThrow(/program manager/);
    await removeProvider(x.t.ctx, x.priya, a.id);
    expect(await listProviders(x.t.ctx, x.dana)).toHaveLength(0);
  });
});

describe('AI help (no network)', () => {
  it('scrub removes names, numbers, emails and links', () => {
    const out = scrub('Maria Lopez called 216-555-0142 or maria@x.org, see https://x.org/a. Lopez said no.', ['Maria Lopez']);
    expect(out).not.toMatch(/Maria|Lopez|216|0142|@|https/);
    expect(out).toContain('[name]');
    expect(out).toContain('[number]');
  });
  it('keeps short safety numbers', () => {
    expect(scrub('Call 988 or 911, or 211.')).toBe('Call 988 or 911, or 211.');
  });
  it('says plainly when no key is set, and never reaches out', async () => {
    const was = process.env.ANTHROPIC_API_KEY;
    delete process.env.ANTHROPIC_API_KEY;
    try {
      const x = await setup();
      await expect(suggestNextSteps(x.t.ctx, x.dana, x.alert.id)).rejects.toThrow(/not turned on/);
      await expect(suggestWording(x.t.ctx, x.dana, 'check_in', 'Hi', '')).rejects.toThrow(/not turned on/);
    } finally { if (was !== undefined) process.env.ANTHROPIC_API_KEY = was; }
  });
  it('a close note needs something ticked, and only known choices count', async () => {
    const x = await setup();
    await expect(draftCloseNote(x.t.ctx, x.dana, x.alert.id, ['Made something up'], '')).rejects.toThrow(/Tick what you did/);
  });
});

describe('case manager on each person', () => {
  it('goes to whoever has the fewest people, and takes the new alerts of that person', async () => {
    const x = await setup();
    const [first] = await x.t.ctx.db.select().from(s.people);
    await ensureCaseManager(x.t.ctx, first);
    const [one] = await x.t.ctx.db.select().from(s.people).where(eq(s.people.id, first.id));
    expect(one.caseManagerId).toBe(x.dana.id); // both have none, so the first by id
    const [second] = await x.t.ctx.db.insert(s.people).values({ orgId: first.orgId, name: 'Second', phone: '2165550999', status: 'active' }).returning();
    await ensureCaseManager(x.t.ctx, second);
    const [two] = await x.t.ctx.db.select().from(s.people).where(eq(s.people.id, second.id));
    expect(two.caseManagerId).toBe(x.lee.id); // dana already has one
    // Alerts follow the person's case manager, not the alert count.
    expect(await pickAssignee(x.t.ctx, first.orgId, second.id, 'help')).toBe(x.lee.id);
    expect(await pickAssignee(x.t.ctx, first.orgId, first.id, 'help')).toBe(x.dana.id);
  });
  it('only a program manager can change it, and open alerts move with it', async () => {
    const x = await setup();
    const [person] = await x.t.ctx.db.select().from(s.people);
    await x.t.ctx.db.update(s.people).set({ caseManagerId: x.dana.id }).where(eq(s.people.id, person.id));
    await x.t.ctx.db.update(s.alerts).set({ status: 'open', ownerId: x.dana.id }).where(eq(s.alerts.id, x.alert.id));
    await expect(ops.assignCaseManager(x.t.ctx, x.dana, person.id, x.lee.id)).rejects.toThrow(/program manager/);
    await ops.assignCaseManager(x.t.ctx, x.priya, person.id, x.lee.id);
    const [moved] = await x.t.ctx.db.select().from(s.alerts).where(eq(s.alerts.id, x.alert.id));
    expect(moved.ownerId).toBe(x.lee.id);
    await expect(ops.assignCaseManager(x.t.ctx, x.priya, person.id, 999999)).rejects.toThrow(/Pick someone/);
  });
});

describe('editing providers', () => {
  it('renames, and refuses a name another provider has', async () => {
    const x = await setup();
    const a = await saveProvider(x.t.ctx, x.dana, { name: 'Clinic A', place: '1 Main St' });
    const b = await saveProvider(x.t.ctx, x.dana, { name: 'Clinic B', place: '2 Main St' });
    const changed = await updateProvider(x.t.ctx, x.dana, a.id, { name: 'Clinic A2', place: '9 Oak St', phone: '216-555-0100', type: 'Counseling' });
    expect(changed.name).toBe('Clinic A2');
    expect(changed.type).toBe('Counseling');
    await expect(updateProvider(x.t.ctx, x.dana, b.id, { name: 'Clinic A2', place: '2 Main St' })).rejects.toThrow(/already has that name/);
    await expect(updateProvider(x.t.ctx, x.dana, 999999, { name: 'Nope', place: 'x' })).rejects.toThrow(/not found/);
  });
});

describe('more AI help (no network)', () => {
  it('every helper says plainly when no key is set', async () => {
    const was = process.env.ANTHROPIC_API_KEY;
    delete process.env.ANTHROPIC_API_KEY;
    try {
      const x = await setup();
      await expect(handoffNote(x.t.ctx, x.dana, 1)).rejects.toThrow();
      await expect(suggestReply(x.t.ctx, x.dana, x.alert.id)).rejects.toThrow(/not turned on/);
      await expect(weeklyBrief(x.t.ctx, x.priya)).rejects.toThrow(/not turned on/);
      await expect(spanishPreview(x.t.ctx, x.dana, 'check_in', 'Hi')).rejects.toThrow(/not turned on/);
      await expect(triageAlerts(x.t.ctx, x.dana)).rejects.toThrow(); // one alert is too few, or no key
      await expect(outcomePatterns(x.t.ctx, x.priya)).rejects.toThrow();
    } finally { if (was !== undefined) process.env.ANTHROPIC_API_KEY = was; }
  });
  it('pattern counts are totals only, split by weekday, time of day, provider and reason', async () => {
    const x = await setup();
    const [person] = await x.t.ctx.db.select().from(s.people);
    const base = { personId: person.id, provider: 'Clinic A', place: '1 Main St', kind: 'treatment' };
    // MON_1PM is Monday Nov 23. These are in the past relative to it: Mon Nov 16 10 AM kept, Tue Nov 17 3 PM missed (no ride).
    await x.t.ctx.db.insert(s.appointments).values([
      { ...base, startsAt: clevelandToUtc(2026, 11, 16, 10, 0), status: 'kept' },
      { ...base, startsAt: clevelandToUtc(2026, 11, 17, 15, 0), status: 'missed', missedReason: 'no ride' },
      { ...base, provider: 'Clinic B', startsAt: clevelandToUtc(2026, 11, 18, 9, 0), status: 'kept' },
    ]);
    const d = await patternData(x.t.ctx, x.priya, 30);
    expect(d.total).toBe(3);
    expect(d.kept).toBe(2);
    expect(d.missedReasons).toEqual({ 'no ride': 1 });
    expect(d.byWeekday.Monday).toEqual({ kept: 1, missed: 0 });
    expect(d.byTimeOfDay.afternoon).toEqual({ kept: 0, missed: 1 });
    expect(d.byProvider['Clinic B']).toEqual({ kept: 1, missed: 0 });
    expect(JSON.stringify(d)).not.toMatch(/Test Person|2165550111/);
    await expect(patternData(x.t.ctx, x.dana, 30)).rejects.toThrow(/program manager/);
  });
});
