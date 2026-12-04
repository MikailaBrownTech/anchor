import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import * as s from '@/db/schema';
import { draftCaseCloseNote, setAiForTests } from '@/server/ai';
import { needsAttention } from '@/server/at-risk';
import { CLOSE_REASONS, closeCase, closedCases, reopenCase } from '@/server/close-case';
import { emailAction } from '@/server/email-actions';
import { handleInbound, sendText, withdraw } from '@/server/messaging';
import * as ops from '@/server/staff';
import { todoList } from '@/server/todo';
import { createTestDb, makeTestCtx, ORG_NUMBER, seedOrg } from './helpers/testdb';

const DAY = 86_400_000;
const NOTE = 'Moved to Columbus to live with family. Gave them the ReLink guide for Franklin County.';
let tdb: Awaited<ReturnType<typeof createTestDb>>;
beforeAll(async () => { tdb = await createTestDb(); });
afterAll(async () => { await tdb.close(); });
beforeEach(async () => { await tdb.reset(); });
afterEach(() => { setAiForTests(null); });

async function setup() {
  const t = makeTestCtx(tdb.db, '2026-11-23T18:00:00Z'); // Monday 1 PM Cleveland, staff open
  const { org, person } = await seedOrg(t.ctx, { person: true });
  const [dana] = await t.ctx.db.insert(s.staff).values({ orgId: org.id, name: 'dana', role: 'case_manager', email: 'dana@x.test', authUserId: 'a-dana' }).returning();
  const fresh = async (id = person!.id) => (await t.ctx.db.select().from(s.people).where(eq(s.people.id, id)))[0];
  const texts = () => t.sms.sent.filter((m) => m.to === person!.phone).map((m) => m.body);
  return { t, org, person: person!, dana, fresh, texts };
}

describe('closing a case', () => {
  it('needs a known reason and a real note', async () => {
    const { t, person, dana } = await setup();
    await expect(closeCase(t.ctx, dana, person.id, 'Because', NOTE)).rejects.toThrow(/Choose why/);
    await expect(closeCase(t.ctx, dana, person.id, CLOSE_REASONS[1], '')).rejects.toThrow(/closing note/);
    await expect(closeCase(t.ctx, dana, person.id, CLOSE_REASONS[1], 'too short')).rejects.toThrow(/at least 20/);
    await expect(closeCase(t.ctx, dana, person.id, CLOSE_REASONS[1], 'x'.repeat(1001))).rejects.toThrow(/under 1000/);
  });

  it('records who, when and why, closes open alerts, keeps the note in history, and cannot be done twice', async () => {
    const { t, person, dana, fresh } = await setup();
    await t.ctx.db.insert(s.alerts).values({ orgId: person.orgId, personId: person.id, kind: 'help', reason: 'Asked for help', createdAt: t.ctx.now() });
    await closeCase(t.ctx, dana, person.id, CLOSE_REASONS[1], NOTE);
    const p = await fresh();
    expect(p.status).toBe('closed');
    expect(p.closedById).toBe(dana.id);
    expect(p.closeReason).toBe(CLOSE_REASONS[1]);
    expect(p.closeNote).toBe(NOTE);
    expect(p.closedAt?.getTime()).toBe(t.ctx.now().getTime());
    const alerts = await t.ctx.db.select().from(s.alerts).where(eq(s.alerts.personId, person.id));
    expect(alerts.every((a) => a.status === 'closed' && a.autoClosed)).toBe(true);
    const notes = await t.ctx.db.select().from(s.personNotes).where(eq(s.personNotes.personId, person.id));
    expect(notes.map((n) => n.body)).toEqual([`Case closed (${CLOSE_REASONS[1]}). ${NOTE}`]);
    await expect(closeCase(t.ctx, dana, person.id, CLOSE_REASONS[1], NOTE)).rejects.toThrow(/already closed/);
  });

  it('marks an AI-drafted note as AI-assisted', async () => {
    const { t, person, dana } = await setup();
    await closeCase(t.ctx, dana, person.id, CLOSE_REASONS[0], NOTE, 'ai');
    const [note] = await t.ctx.db.select().from(s.personNotes).where(eq(s.personNotes.personId, person.id));
    expect(note.source).toBe('ai');
  });

  it('stops every message, even a forced one, and blocks new visits and edits', async () => {
    const { t, person, dana, texts } = await setup();
    await closeCase(t.ctx, dana, person.id, CLOSE_REASONS[1], NOTE);
    expect(await sendText(t.ctx, person, 'other', 'hello')).toBeNull();
    expect(await sendText(t.ctx, person, 'consent', 'hello', { force: true })).toBeNull();
    expect(texts()).toEqual([]);
    await expect(ops.createAppointment(t.ctx, dana, person.id, { when: '2026-11-30T10:00', provider: 'X', type: 'Y', place: 'Z', providerPhone: '', confirmed: false, kind: 'treatment', rideNeeded: false }))
      .rejects.toThrow(/closed/);
    await expect(ops.updatePerson(t.ctx, dana, person.id, { type: 'pause' })).rejects.toThrow(/closed/);
  });

  it('takes them off the working lists and onto the closed list', async () => {
    const { t, person, dana } = await setup();
    t.advance(10 * DAY); // their visit has passed with nothing new booked
    await t.ctx.db.update(s.appointments).set({ status: 'missed' }).where(eq(s.appointments.personId, person.id));
    expect((await needsAttention(t.ctx, dana)).map((r) => r.person.id)).toContain(person.id);
    await closeCase(t.ctx, dana, person.id, CLOSE_REASONS[4], NOTE);
    expect((await needsAttention(t.ctx, dana)).map((r) => r.person.id)).not.toContain(person.id);
    expect((await ops.caseload(t.ctx, dana)).map((r) => r.person.id)).not.toContain(person.id);
    expect((await todoList(t.ctx, dana)).some((i) => i.id === 'attention')).toBe(false);
    expect((await closedCases(t.ctx, dana)).map((p) => p.id)).toEqual([person.id]);
  });

  it('only staff in the same organization can close it', async () => {
    const { t, person } = await setup();
    const [other] = await t.ctx.db.insert(s.orgs).values({ name: 'Other', smsNumber: '2165550999' }).returning();
    const [stranger] = await t.ctx.db.insert(s.staff).values({ orgId: other.id, name: 'x', role: 'program_manager', email: 'x@x.test', authUserId: 'a-x' }).returning();
    await expect(closeCase(t.ctx, stranger, person.id, CLOSE_REASONS[1], NOTE)).rejects.toThrow(/not found/);
  });
});

describe('a closed case that gets in touch', () => {
  it('a text raises one alert for staff and gets no automatic reply', async () => {
    const { t, person, dana, texts } = await setup();
    await closeCase(t.ctx, dana, person.id, CLOSE_REASONS[1], NOTE);
    await handleInbound(t.ctx, person.phone, ORG_NUMBER, 'I need help');
    await handleInbound(t.ctx, person.phone, ORG_NUMBER, 'START');
    expect(texts()).toEqual([]);
    const alerts = await t.ctx.db.select().from(s.alerts).where(eq(s.alerts.personId, person.id));
    expect(alerts.filter((a) => a.status !== 'closed').map((a) => a.kind)).toEqual(['closed_reply']);
  });

  it('STOP keeps it closed, and reopening then leaves them stopped', async () => {
    const { t, person, dana, fresh } = await setup();
    await closeCase(t.ctx, dana, person.id, CLOSE_REASONS[1], NOTE);
    await handleInbound(t.ctx, person.phone, ORG_NUMBER, 'STOP');
    expect((await fresh()).status).toBe('closed');
    await reopenCase(t.ctx, dana, person.id);
    expect((await fresh()).status).toBe('stopped');
  });

  it('email links do nothing but STOP', async () => {
    const { t, dana, org } = await setup();
    const [p] = await t.ctx.db.insert(s.people).values({ orgId: org.id, name: 'E', email: 'e@x.test', status: 'active', activatedAt: t.ctx.now() }).returning();
    await closeCase(t.ctx, dana, p.id, CLOSE_REASONS[1], NOTE);
    const { makeEmailToken } = await import('@/server/email');
    const token = makeEmailToken(t.ctx, { ...p, email: 'e@x.test' });
    expect(await emailAction(t.ctx, token, 'join')).toBe(false);
    expect(await emailAction(t.ctx, token, 'stop')).toBe(true);
  });
});

describe('reopening a case', () => {
  it('goes back to active for someone who had joined, and texts work again', async () => {
    const { t, person, dana, fresh } = await setup();
    await closeCase(t.ctx, dana, person.id, CLOSE_REASONS[1], NOTE);
    await reopenCase(t.ctx, dana, person.id);
    const p = await fresh();
    expect(p.status).toBe('active');
    expect([p.closedAt, p.closedById, p.closeReason, p.closeNote]).toEqual([null, null, null, null]);
    expect(await sendText(t.ctx, p, 'other', 'hello')).not.toBeNull();
    const notes = await t.ctx.db.select().from(s.personNotes).where(eq(s.personNotes.personId, person.id));
    expect(notes.map((n) => n.body)).toContain('Case reopened.');
    await expect(reopenCase(t.ctx, dana, person.id)).rejects.toThrow(/not closed/);
  });

  it('goes back to pending for someone who never joined', async () => {
    const { t, dana, org, fresh } = await setup();
    const [p] = await t.ctx.db.insert(s.people).values({ orgId: org.id, name: 'New', phone: '2165550123', status: 'pending' }).returning();
    await closeCase(t.ctx, dana, p.id, CLOSE_REASONS[4], NOTE);
    await reopenCase(t.ctx, dana, p.id);
    expect((await fresh(p.id)).status).toBe('pending');
  });

  it('someone who withdrew before closing stays stopped after reopening', async () => {
    const { t, person, dana, fresh } = await setup();
    await withdraw(t.ctx, person, 'person by text');
    await closeCase(t.ctx, dana, person.id, CLOSE_REASONS[3], NOTE);
    await reopenCase(t.ctx, dana, person.id);
    expect((await fresh()).status).toBe('stopped');
  });
});

describe('AI help with the closing note', () => {
  it('sends the reason and counts, never the name or phone, and needs a reason', async () => {
    const { t, person, dana } = await setup();
    const seen: string[] = [];
    setAiForTests(async (system, user) => { seen.push(system, user); return '"They moved away and the case was closed."'; });
    await expect(draftCaseCloseNote(t.ctx, dana, person.id, '', '')).rejects.toThrow(/Choose why/);
    const text = await draftCaseCloseNote(t.ctx, dana, person.id, CLOSE_REASONS[1], `${person.name} called from ${person.phone}, moving Friday`);
    expect(text).toBe('They moved away and the case was closed.');
    const sent = seen.join('\n');
    expect(sent).toContain(CLOSE_REASONS[1]);
    expect(sent).toContain('Treatment visits:');
    expect(sent).not.toContain(person.name);
    expect(sent).not.toContain(person.phone!);
  });
});

describe('who may be slipping away', () => {
  it('labels each person with the kinds of reasons they are listed for', async () => {
    const { t, dana, org } = await setup();
    const [p] = await t.ctx.db.insert(s.people).values({ orgId: org.id, name: 'Q', phone: '2165550124', status: 'unreachable', activatedAt: new Date(t.ctx.now().getTime() - 5 * DAY) }).returning();
    const row = (await needsAttention(t.ctx, dana)).find((r) => r.person.id === p.id);
    expect(row?.kinds.sort()).toEqual(['no_visit', 'not_answering']);
  });
});
