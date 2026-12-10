import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import * as s from '@/db/schema';
import { handleInbound, T } from '@/server/messaging';
import { outcomes } from '@/server/outcomes';
import { dueForRemoval, exportPerson, recordDeletionRequest, removePersonData, runRetention } from '@/server/retention';
import * as ops from '@/server/staff';
import {
  approveBuiltIn, approveTemplate, checkWording, fill, LIBRARY, listTemplates, saveDraft, type TemplateKey,
} from '@/server/templates';
import { createTestDb, makeTestCtx, seedOrg, ORG_NUMBER, MON_1PM } from './helpers/testdb';

const PHONE = '2165550111';
const N = '2165550999';
const DAY = 86_400_000;
let tdb: Awaited<ReturnType<typeof createTestDb>>;
type TC = ReturnType<typeof makeTestCtx>;

beforeAll(async () => { tdb = await createTestDb(); });
afterAll(async () => { await tdb.close(); });
beforeEach(async () => { await tdb.reset(); });

async function setup() {
  const t = makeTestCtx(tdb.db, MON_1PM);
  const { org, person } = await seedOrg(t.ctx, { person: true });
  const [other] = await t.ctx.db.insert(s.orgs).values({ name: 'Other', smsNumber: '2165550200' }).returning();
  const mk = async (orgId: number, name: string, role: 'case_manager' | 'program_manager') =>
    (await t.ctx.db.insert(s.staff).values({ orgId, name, role, email: `${name}@x.test` }).returning())[0];
  return {
    t, person: person!,
    dana: await mk(org.id, 'dana', 'case_manager'),
    priya: await mk(org.id, 'priya', 'program_manager'),
    outsider: await mk(other.id, 'eve', 'program_manager'),
  };
}
const say = async (t: TC, body: string, from = PHONE) => handleInbound(t.ctx, from, ORG_NUMBER, body);
const last = (t: TC, to = PHONE) => t.sms.sent.filter((m) => m.to === to).at(-1)?.body;
const rows = (t: TC) => t.ctx.db.select().from(s.people);
const GOOD_HELP = 'We heard you. {contact_line} {call_phone}{resources_line}{crisis_full}';

describe('message wording: checks (FR-36, FR-37)', () => {
  it('every built-in message passes its own checks', () => {
    for (const key of Object.keys(LIBRARY) as TemplateKey[]) expect(checkWording(key, LIBRARY[key].body), key).toEqual([]);
  });

  it('every message the app can send has a library entry', () => {
    for (const [name, make] of Object.entries(T)) {
      const message = (make as (...a: unknown[]) => { key: string })('x', ['y'], 'z');
      expect(Object.keys(LIBRARY), name).toContain(message.key);
    }
  });

  it.each([
    ['help', 'We heard you. {contact_line} {call_phone}', /crisis_full/],
    ['help', 'We heard you. {contact_line} {call_phone}{crisis_full} {name}', /cannot be used/],
    ['help', 'We heard you. {contact_line} {call_phone}{crisis_full} {', /brackets/],
    ['appointment', 'Your visit: {when}. {emergency} Reply YES, RIDE or HELP.', /\{link\}/],
    ['appointment', 'Clinic visit: {when}. {link} Reply YES, RIDE or HELP. {emergency}', /Do not mention "Clinic"/],
    ['thanks', 'You are welcome. Reply HELP about your probation.', /probation/],
    ['thanks', 'You are welcome.', /HELP/],
    ['thanks', 'You are welcome. Reply HELP at www.example.org', /web addresses/],
    ['consent', 'Reply YES to join. {staff_status} {crisis_full} Text STOP to quit.', /optional/],
    ['thanks', `Reply HELP. ${'a'.repeat(500)}`, /under 480/],
  ] as [TemplateKey, string, RegExp][])('refuses a bad "%s" wording', (key, body, problem) => {
    expect(checkWording(key, body).join(' ')).toMatch(problem);
  });

  it('safety numbers are filled in by the system, not typed by staff', () => {
    expect(fill('{crisis_full}', { crisis_full: 'nothing' })).toMatch(/911.*988.*211/);
  });
});

describe('message wording: approval', () => {
  it('a draft is not used until a program manager approves it; history is kept', async () => {
    const { t, dana, priya } = await setup();
    const draft = await saveDraft(t.ctx, dana, 'help', GOOD_HELP);
    await say(t, 'HELP');
    expect(last(t)).toMatch(/^We got your message/);
    await expect(approveTemplate(t.ctx, dana, draft.id)).rejects.toThrow(/program manager/);
    await approveTemplate(t.ctx, priya, draft.id);
    await say(t, 'HELP');
    expect(last(t)).toMatch(/^We heard you\..*911.*988.*211/s);
    await expect(approveTemplate(t.ctx, priya, draft.id)).rejects.toThrow(/not waiting/);

    await approveBuiltIn(t.ctx, priya, 'help');
    await say(t, 'HELP');
    expect(last(t)).toMatch(/^We got your message/);
    const help = (await listTemplates(t.ctx, priya)).find((x) => x.key === 'help')!;
    expect(help.versions.map((v) => `${v.version}:${v.status}`)).toEqual(['2:approved', '1:retired']);
  });

  it('refuses unsafe drafts and changes from another organization', async () => {
    const { t, dana, priya, outsider } = await setup();
    await expect(saveDraft(t.ctx, dana, 'help', 'Come to the clinic.')).rejects.toThrow(/Keep/);
    await expect(saveDraft(t.ctx, dana, 'nope', 'x')).rejects.toThrow(/Unknown/);
    const draft = await saveDraft(t.ctx, dana, 'help', GOOD_HELP);
    await expect(approveTemplate(t.ctx, outsider, draft.id)).rejects.toThrow(/not found/);
    await approveTemplate(t.ctx, priya, draft.id);
    expect((await listTemplates(t.ctx, outsider)).find((x) => x.key === 'help')!.versions).toEqual([]);
  });

  it('a stored wording that no longer passes the checks is ignored', async () => {
    const { t, priya } = await setup();
    await t.ctx.db.insert(s.messageTemplates).values({
      orgId: priya.orgId, key: 'help', version: 1, body: 'Visit the clinic', status: 'approved', createdBy: priya.id,
    });
    await say(t, 'HELP');
    expect(last(t)).toMatch(/^We got your message/);
  });

  it('records which consent wording was in use', async () => {
    const { t, priya } = await setup();
    const draft = await saveDraft(t.ctx, priya, 'consent',
      'Reply YES to join our texts. Joining is optional. This is not a crisis service. {staff_status} {crisis_full} Text STOP to quit.');
    await approveTemplate(t.ctx, priya, draft.id);
    await say(t, 'START', N);
    expect(last(t, N)).toMatch(/^Reply YES to join our texts/);
    await say(t, 'YES', N);
    const consents = await t.ctx.db.select().from(s.consents);
    expect(consents.at(-1)!.wordingVersion).toBe('consent-v1');
  });
});

describe('removing personal data (FR-17, NFR-16)', () => {
  const NOTE = 'Prefers mornings';
  async function lived() {
    const w = await setup();
    const { t, dana, person } = w;
    await ops.updatePerson(t.ctx, dana, person.id, {
      type: 'details', name: 'Jordan Q', notes: NOTE, sharedPhone: false, callsOnly: false, backupContact: 'Sister', releasedOn: '2026-11-20',
    });
    await say(t, 'HELP');
    t.advance(3 * DAY);
    const [appt] = await t.ctx.db.select().from(s.appointments);
    await ops.recordOutcome(t.ctx, dana, appt.id, 'missed', 'no ride');
    return w;
  }

  it('a recorded request stops texts at once, alerts staff and is due in 30 days', async () => {
    const { t, dana, priya, person } = await lived();
    await recordDeletionRequest(t.ctx, dana, person.id);
    expect((await rows(t))[0].status).toBe('stopped');
    expect((await t.ctx.db.select().from(s.alerts)).map((a) => a.kind)).toContain('delete_request');
    const [due] = await dueForRemoval(t.ctx, priya.orgId);
    expect(due.why).toBe('request');
    expect(due.removeBy.getTime() - t.ctx.now().getTime()).toBe(30 * DAY);
    await expect(recordDeletionRequest(t.ctx, dana, person.id)).rejects.toThrow(/already recorded/);
  });

  it('removal takes out every personal detail but keeps the counts', async () => {
    const { t, dana, priya, person } = await lived();
    const before = await outcomes(t.ctx, priya, 0);
    await expect(removePersonData(t.ctx, dana, person.id)).rejects.toThrow(/program manager/);
    await removePersonData(t.ctx, priya, person.id);

    const [p] = await rows(t);
    expect(p).toMatchObject({ name: `Removed #${person.id}`, phone: null, notes: '', backupContact: null, releasedOn: null, status: 'stopped' });
    expect(await t.ctx.db.select().from(s.messages)).toHaveLength(0);
    const everything = JSON.stringify([
      await rows(t), await t.ctx.db.select().from(s.appointments), await t.ctx.db.select().from(s.alerts),
      await t.ctx.db.select().from(s.auditLog),
    ]);
    for (const secret of ['Jordan', NOTE, 'Sister', PHONE, 'Northside', '9 Main', 'Treatment intake', '2026-11-20']) {
      expect(everything, secret).not.toContain(secret);
    }
    const after = await outcomes(t.ctx, priya, 0);
    expect(after).toMatchObject({ enrolled: before.enrolled, missedTotal: 1 });
    expect(await dueForRemoval(t.ctx)).toEqual([]);
    expect(await ops.caseload(t.ctx, dana)).toHaveLength(0);
    await expect(removePersonData(t.ctx, priya, person.id)).rejects.toThrow(/already been removed/);
  });

  it('does not message the number afterwards, unless its owner chooses to join again', async () => {
    const { t, dana, priya, person } = await lived();
    await removePersonData(t.ctx, priya, person.id);
    const before = t.sms.sent.length;
    await say(t, 'hello');
    expect(t.sms.sent).toHaveLength(before);
    await expect(ops.addPerson(t.ctx, dana, { name: 'X', phone: PHONE, consent: true })).rejects.toThrow(/removed/);
    await say(t, 'START');
    expect(last(t)).toMatch(/Reply YES to join/);
    expect(await rows(t)).toHaveLength(2); // a fresh record, unconnected to the removed one
  });

  it('a copy of the data is for program managers of the same organization only', async () => {
    const { t, dana, priya, outsider, person } = await lived();
    await expect(exportPerson(t.ctx, dana, person.id)).rejects.toThrow(/program manager/);
    await expect(exportPerson(t.ctx, outsider, person.id)).rejects.toThrow(/not found/);
    await expect(removePersonData(t.ctx, outsider, person.id)).rejects.toThrow(/not found/);
    const data = await exportPerson(t.ctx, priya, person.id);
    expect(data.person.name).toBe('Jordan Q');
    expect(data.texts.length).toBeGreaterThan(0);
    expect(data.visits).toHaveLength(1);
  });

  it('lists people after 12 months without contact, but not before, and not with a visit ahead', async () => {
    const { t, dana, person } = await setup();
    // The record is dated by the test clock, not the real one, so the test does not depend on today's date.
    await t.ctx.db.update(s.people).set({ createdAt: t.ctx.now() });
    t.advance(300 * DAY);
    expect(await dueForRemoval(t.ctx)).toEqual([]);
    t.advance(80 * DAY);
    expect((await dueForRemoval(t.ctx)).map((d) => [d.personId, d.why])).toEqual([[person.id, 'inactive']]);
    await ops.createAppointment(t.ctx, dana, person.id, { when: '2028-03-01T10:00', provider: 'P', type: 'T', place: 'X' });
    expect(await dueForRemoval(t.ctx)).toEqual([]);
  });

  it('a recent text from the person counts as contact', async () => {
    const { t } = await setup();
    t.advance(380 * DAY);
    await say(t, 'thanks');
    expect(await dueForRemoval(t.ctx)).toEqual([]);
  });

  it('automatic removal handles old records and requests near their deadline, and clears old stray texts', async () => {
    const { t, dana, priya, person } = await setup();
    await say(t, 'STOP', N); // a number with no record
    t.advance(400 * DAY);
    const added = await ops.addPerson(t.ctx, dana, { name: 'New', phone: '2165550333', consent: true });
    await recordDeletionRequest(t.ctx, dana, added.id);
    expect(await runRetention(t.ctx)).toBe(1); // only the old one; the request still has 30 days
    expect((await t.ctx.db.select().from(s.people).where(eq(s.people.id, person.id)))[0].anonymizedAt).not.toBeNull();
    expect((await t.ctx.db.select().from(s.messages).where(eq(s.messages.phone, N)))).toHaveLength(0);
    const before = t.sms.sent.length;
    await say(t, 'hello', N);
    expect(t.sms.sent).toHaveLength(before); // the old STOP is still honored
    t.advance(29 * DAY);
    expect(await runRetention(t.ctx)).toBe(1);
    expect(await dueForRemoval(t.ctx, priya.orgId)).toEqual([]);
  });
});

describe('database security', () => {
  it('the new table is closed to the public API too', async () => {
    expect(await tdb.tablesWithoutRls()).toEqual([]);
  });
});
