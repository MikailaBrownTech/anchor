// Every AI helper is run against a person full of private details, with a stand-in for the AI that records exactly
// what it was sent. None of those details may be in it, and every helper must cope with what comes back.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as s from '@/db/schema';
import {
  draftCloseNote, draftNoteEntry, handoffNote, outcomePatterns, setAiForTests, spanishPreview, suggestCaseManager, suggestNextSteps, suggestProviders,
  suggestReply, suggestWording, summarizePerson, triageAlerts, weeklyBrief,
} from '@/server/ai';
import { clevelandToUtc } from '@/lib/hours';
import { LIBRARY } from '@/server/templates';
import { createTestDb, makeTestCtx, seedOrg } from '../helpers/testdb';

const SECRETS = ['Zelda', 'Quixote', '2165551234', '216-555-1234', '(216) 555-1234', '555-9999', 'zelda@home.test', 'Rosa'];
const sent: { system: string; user: string }[] = [];

let tdb: Awaited<ReturnType<typeof createTestDb>>;
let t: ReturnType<typeof makeTestCtx>;
let fixture: Awaited<ReturnType<typeof build>>;

async function build() {
  t = makeTestCtx(tdb.db, '2026-11-23T18:00:00Z');
  const { org } = await seedOrg(t.ctx);
  const mk = async (name: string, role: 'case_manager' | 'program_manager') =>
    (await t.ctx.db.insert(s.staff).values({ orgId: org.id, name, role, email: `${name}@x.test`, authUserId: `a-${name}` }).returning())[0];
  const dana = await mk('Dana', 'case_manager');
  const lee = await mk('Lee', 'case_manager');
  const priya = await mk('Priya', 'program_manager');
  const make = async (name: string, phone: string, extra: Partial<typeof s.people.$inferInsert> = {}) =>
    (await t.ctx.db.insert(s.people).values({ orgId: org.id, name, phone, status: 'active', activatedAt: t.ctx.now(), ...extra }).returning())[0];
  const zelda = await make('Zelda Quixote', '2165551234', { email: null, backupContact: 'Aunt Rosa 216-555-9999', notes: 'Zelda lives alone', caseManagerId: dana.id });
  const other = await make('Ben Other', '2165557777');
  const day = 86_400_000;
  await t.ctx.db.insert(s.appointments).values([
    { personId: zelda.id, provider: 'Stella Maris', type: 'Treatment intake', place: '1320 Washington Ave', startsAt: new Date(t.ctx.now().getTime() + 2 * day) },
    { personId: zelda.id, provider: 'Stella Maris', type: 'Treatment intake', place: '1320 Washington Ave', startsAt: new Date(t.ctx.now().getTime() - 5 * day), status: 'missed', missedReason: 'no ride' },
  ]);
  const [alert] = await t.ctx.db.insert(s.alerts).values({
    orgId: org.id, personId: zelda.id, kind: 'help', reason: 'Zelda Quixote asked for help from 216-555-1234.', status: 'open', ownerId: dana.id,
  }).returning();
  await t.ctx.db.insert(s.alerts).values({ orgId: org.id, personId: other.id, kind: 'no_reply', reason: 'Ben Other did not reply.', status: 'open' });
  await t.ctx.db.insert(s.messages).values([
    { personId: zelda.id, phone: '2165551234', direction: 'in', kind: 'reply', body: 'Hi this is Zelda Quixote, call me at 216-555-1234 or zelda@home.test', status: 'received', at: t.ctx.now() },
    { personId: zelda.id, phone: '2165551234', direction: 'out', kind: 'reminder', body: 'Reminder from our team.', status: 'delivered', at: t.ctx.now() },
  ]);
  await t.ctx.db.insert(s.providers).values([
    { orgId: org.id, name: 'Stella Maris', type: 'Treatment intake', place: '1320 Washington Ave' },
    { orgId: org.id, name: 'FrontLine Service', type: 'Mental health assessment', place: '1744 Payne Ave' },
  ]);
  // Enough finished visits for the pattern finder.
  await t.ctx.db.insert(s.appointments).values(Array.from({ length: 14 }, (_, i) => ({
    personId: other.id, provider: i % 2 ? 'Stella Maris' : 'FrontLine Service', place: 'x', kind: 'treatment',
    startsAt: clevelandToUtc(2026, 11, 2 + (i % 14), 10, 0), status: (i % 3 ? 'kept' : 'missed') as 'kept' | 'missed', missedReason: i % 3 ? null : ('no ride' as const),
  })));
  return { org, dana, lee, priya, zelda, alert };
}

/** Answers each kind of question the way a good AI would, and records what it was asked. */
function standIn(system: string, user: string): string {
  sent.push({ system, user });
  if (/Rank these open alerts/.test(system)) return 'A1: help request, urgent\nA2: no reply, later';
  if (/Pick which case manager/.test(system)) return 'Case manager 2: fewer people';
  if (/From ONLY the providers listed/.test(system)) return 'P2: closer to the bus line\nP1: familiar to them';
  if (/Choose which ONE approved reply/.test(system)) return 'help: they asked for a person';
  if (/Translate this text message/.test(system)) return 'Hola, ¿cómo va todo? Responda HELP si necesita ayuda.';
  if (/hand-off note/.test(system)) return 'Where things stand\nSteady.\nStill open\nOne alert.\nDo first\nCall.\nWatch for\nNo reply.';
  if (/practical next steps/.test(system)) return '- Try a call tomorrow || followup\n- Save this || note\n- Send help || text:help';
  if (/rewrite one text message/.test(system)) return LIBRARY.check_in.body;
  if (/patterns in these counts/.test(system)) return '- Missed visits are mostly no ride (5 of 14)\n- Too few to tell by weekday';
  return 'A short, plain answer with nothing private in it.';
}

beforeAll(async () => {
  tdb = await createTestDb();
  fixture = await build();
  setAiForTests(standIn);
}, 120_000);
afterAll(async () => { setAiForTests(null); await tdb.close(); });

describe('every AI helper works with an AI that answers properly', () => {
  it('next steps', async () => {
    const r = await suggestNextSteps(t.ctx, fixture.dana, fixture.alert.id);
    expect(r.steps.map((x) => x.action?.kind ?? null)).toEqual(['followup', 'note', 'text']);
  });
  it('close note', async () => {
    const note = await draftCloseNote(t.ctx, fixture.dana, fixture.alert.id, ['Called, no answer', 'Texted them'], 'spoke to Zelda on 216-555-1234');
    expect(note.length).toBeGreaterThan(5);
  });
  it('message wording', async () => {
    const text = await suggestWording(t.ctx, fixture.dana, 'check_in', LIBRARY.check_in.body, 'warmer, and call 216-555-1234 zelda@home.test');
    expect(text).toBe(LIBRARY.check_in.body);
  });
  it('person summary', async () => { expect((await summarizePerson(t.ctx, fixture.dana, fixture.zelda.id)).length).toBeGreaterThan(5); });
  it('hand-off note', async () => { expect(await handoffNote(t.ctx, fixture.dana, fixture.zelda.id)).toMatch(/Where things stand/); });
  it('note entry from jottings', async () => {
    expect((await draftNoteEntry(t.ctx, fixture.dana, fixture.zelda.id, 'Zelda Quixote called from 216-555-1234, wants morning visits')).length).toBeGreaterThan(5);
  });
  it('note entry from activity', async () => { expect((await draftNoteEntry(t.ctx, fixture.dana, fixture.zelda.id, '')).length).toBeGreaterThan(5); });
  it('reply choice', async () => {
    const r = await suggestReply(t.ctx, fixture.dana, fixture.alert.id);
    expect(r.key).toBe('help');
    expect(r.sample).not.toMatch(/[{}]/);
  });
  it('provider picks', async () => {
    const r = await suggestProviders(t.ctx, fixture.dana, fixture.zelda.id);
    expect(r.map((x) => x.name)).toEqual(['Stella Maris', 'FrontLine Service']); // the stand-in picked P2 then P1, and the list is in name order
  });
  it('case manager pick', async () => {
    const r = await suggestCaseManager(t.ctx, fixture.priya, fixture.zelda.id);
    expect(['Dana', 'Lee']).toContain(r.name);
  });
  it('alert ranking', async () => {
    const r = await triageAlerts(t.ctx, fixture.dana);
    expect(r.length).toBe(2);
    expect(r[0].reason).toBe('help request, urgent');
  });
  it('weekly brief', async () => { expect((await weeklyBrief(t.ctx, fixture.priya)).length).toBeGreaterThan(5); });
  it('patterns', async () => { expect((await outcomePatterns(t.ctx, fixture.priya)).length).toBe(2); });
  it('Spanish preview', async () => { expect(await spanishPreview(t.ctx, fixture.dana, 'check_in', LIBRARY.check_in.body)).toMatch(/Hola/); });
});

describe('what was sent to the AI', () => {
  it('was recorded for every helper', () => { expect(sent.length).toBeGreaterThanOrEqual(14); });
  it.each(SECRETS.map((x) => [x] as const))('never contained %s', (secret) => {
    for (const call of sent) {
      expect(call.system.toLowerCase()).not.toContain(secret.toLowerCase());
      expect(call.user.toLowerCase(), call.user).not.toContain(secret.toLowerCase());
    }
  });
  it('never contained any phone number, email address or link', () => {
    for (const call of sent) {
      expect(call.user).not.toMatch(/\d{3}[-. )]+\d{3}[-. ]\d{4}/);
      expect(call.user).not.toMatch(/\b\d{10}\b/);
      expect(call.user).not.toMatch(/[\w.+-]+@[\w-]+\.\w+/);
      expect(call.user).not.toMatch(/https?:\/\//);
    }
  });
  it('named no case manager, only numbered them', () => {
    for (const call of sent) for (const staff of ['Dana', 'Lee', 'Priya']) expect(call.user).not.toContain(staff);
  });
  it('was always accompanied by the house rules', () => {
    for (const call of sent) expect(call.system).toMatch(/Never guess facts/);
  });
});

describe('bad answers from the AI are survived', () => {
  const bad = ['', '   ', 'I cannot help with that.', '```json\n{}\n```', 'A99: nonsense', 'P0: nope', '- || ||', '\n\n\n', '🙂', 'x'.repeat(10_000)];
  it.each(bad.map((b) => [b.slice(0, 30)] as const))('answer %j', async (_label) => {
    const answer = bad.find((b) => b.slice(0, 30) === _label)!;
    setAiForTests(() => answer);
    try {
      const outcomes = await Promise.allSettled([
        suggestNextSteps(t.ctx, fixture.dana, fixture.alert.id), triageAlerts(t.ctx, fixture.dana), suggestProviders(t.ctx, fixture.dana, fixture.zelda.id),
        suggestReply(t.ctx, fixture.dana, fixture.alert.id), suggestCaseManager(t.ctx, fixture.priya, fixture.zelda.id),
        suggestWording(t.ctx, fixture.dana, 'check_in', LIBRARY.check_in.body, ''), outcomePatterns(t.ctx, fixture.priya),
      ]);
      for (const o of outcomes) {
        // Either a clear, plain message to the user, or a result that is safe to show. Never a crash with internals.
        if (o.status === 'rejected') expect(String((o.reason as Error).message)).not.toMatch(/undefined|TypeError|Cannot read/);
      }
      // A reply that is not one of the approved ones is never offered.
      const reply = outcomes[3];
      if (reply.status === 'fulfilled') expect(Object.keys(LIBRARY)).toContain((reply.value as { key: string }).key);
    } finally {
      setAiForTests(standIn);
    }
  });
});
