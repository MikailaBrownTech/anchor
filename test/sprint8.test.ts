import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import * as s from '@/db/schema';
import { clevelandToUtc } from '@/lib/hours';
import { resendProvider } from '@/lib/email/resend';
import { sendAutoTexts } from '@/server/auto-texts';
import { EMAIL_LINK_DAYS, EMAIL_WORDING, emailText, makeEmailToken, readEmailToken, SUBJECT } from '@/server/email';
import { EMAIL_ACTIONS, emailAction, emailPage } from '@/server/email-actions';
import { recordDeletionRequest, removePersonData } from '@/server/retention';
import * as ops from '@/server/staff';
import { sweep } from '@/server/sweep';
import { createTestDb, makeTestCtx, seedOrg, MON_1PM } from './helpers/testdb';

const ADDRESS = 'someone@example.test';
const H = 3_600_000;
const NAME = 'Jordan Quill';
const visit = { when: '2026-11-25T10:00', provider: 'Northside Recovery Center', type: 'Treatment intake', place: '9 Main St' };
// Words that would tell a stranger reading the inbox something private.
const PRIVATE = /Jordan|Quill|Northside|Recovery|intake|treatment|Main St|case manager|clinic|jail|release|probation/i;

let tdb: Awaited<ReturnType<typeof createTestDb>>;
beforeAll(async () => { tdb = await createTestDb(); });
afterAll(async () => { await tdb.close(); });
beforeEach(async () => { await tdb.reset(); });

async function setup(opts: { visit?: boolean; email?: string } = {}) {
  const t = makeTestCtx(tdb.db, MON_1PM);
  const { org } = await seedOrg(t.ctx);
  const [dana] = await t.ctx.db.insert(s.staff).values({ orgId: org.id, name: 'Dana', email: 'dana@x.test', role: 'program_manager' }).returning();
  const added = await ops.addPerson(t.ctx, dana, {
    name: NAME, phone: '', email: opts.email ?? ADDRESS, consent: true, appointment: opts.visit === false ? undefined : visit,
  });
  const who = async () => (await t.ctx.db.select().from(s.people).where(eq(s.people.id, added.id)))[0];
  /** The signed link in the latest email. */
  const token = () => /\/e\/(\S+)/.exec(t.email.sent.at(-1)!.text)![1];
  const press = (action: (typeof EMAIL_ACTIONS)[number], link = token()) => emailAction(t.ctx, link, action);
  const alerts = async () => (await t.ctx.db.select().from(s.alerts).orderBy(s.alerts.id)).map((a) => a.kind);
  const visits = async () => t.ctx.db.select().from(s.appointments).orderBy(s.appointments.id);
  return { t, org, dana, added, who, token, press, alerts, visits };
}

describe('joining by email', () => {
  it('sends only an invitation until the person presses Join', async () => {
    const x = await setup();
    expect(await x.who()).toMatchObject({ status: 'pending', phone: null, email: ADDRESS });
    expect(x.t.email.sent).toHaveLength(1);
    expect(x.t.email.sent[0].text).toMatch(/invited.*Joining is optional/s);
    expect(x.t.sms.sent).toHaveLength(0);
    expect(await x.t.ctx.db.select().from(s.consents)).toHaveLength(0);
    // Nothing else goes out before they join.
    await ops.createAppointment(x.t.ctx, x.dana, x.added.id, { ...visit, when: '2026-11-27T10:00' });
    x.t.advance(20 * H);
    await sendAutoTexts(x.t.ctx);
    expect(x.t.email.sent).toHaveLength(1);
  });

  it('opening the link changes nothing; pressing Join records consent and sends the visit', async () => {
    const x = await setup();
    const page = await emailPage(x.t.ctx, x.token());
    expect(page).toMatchObject({ status: 'pending', joined: false, next: null, planUrl: null });
    expect((await x.who()).status).toBe('pending');
    expect(await x.press('confirm')).toBe(false); // nothing but joining works yet
    expect(await x.press('join')).toBe(true);
    expect(await x.press('join')).toBe(true); // twice is harmless
    expect((await x.who()).status).toBe('active');
    const consents = await x.t.ctx.db.select().from(s.consents);
    expect(consents.map((c) => [c.kind, c.recordedBy])).toEqual([['grant', 'person by email link']]);
    expect(x.t.email.sent).toHaveLength(2);
    expect(x.t.email.sent[1].text).toMatch(/^Your next visit: Wed, Nov 25, 10:00 AM \(in [^)]+\)\./);
  });

  it('with no visit yet, staff are asked to agree a time', async () => {
    const x = await setup({ visit: false });
    await x.press('join');
    expect(await x.alerts()).toEqual(['new_enrollment']);
    expect(x.t.email.sent.at(-1)!.text).toMatch(/Our team will be in touch/);
  });

  it('"not for me" forgets the address and asks staff for the right contact', async () => {
    const x = await setup();
    const link = x.token();
    expect(await x.press('wrong', link)).toBe(true);
    expect((await x.who()).email).toBeNull();
    expect(await x.t.ctx.db.select().from(s.messages)).toHaveLength(0);
    expect(await x.alerts()).toEqual(['wrong_number']);
    expect(await emailPage(x.t.ctx, link)).toBeNull();
  });
});

describe('what emails say', () => {
  it('carries no name, provider, address, visit type or health wording, in any message', async () => {
    const x = await setup();
    await x.press('join');
    await ops.updateAppointment(x.t.ctx, x.dana, (await x.visits())[0].id, { ...visit, when: '2026-11-27T10:00' });
    await ops.cancelAppointment(x.t.ctx, x.dana, (await x.visits())[0].id);
    for (const [key, make] of Object.entries(EMAIL_WORDING)) {
      expect(emailText(make({ when: 'Fri, Nov 27, 10:00 AM' }), 'http://test.local/e/x'), key).not.toMatch(PRIVATE);
    }
    expect(x.t.email.sent).toHaveLength(4);
    for (const mail of x.t.email.sent) {
      expect(mail.subject).toBe(SUBJECT);
      expect(mail.text.replace(/http\S+/g, '')).not.toMatch(PRIVATE);
      expect(mail.text).toMatch(/not for emergencies.*911.*988.*211/s);
      expect(mail.text).toContain('stop these emails');
    }
  });
});

describe('email links', () => {
  it('stop working when forged, expired, or the address changes', async () => {
    const x = await setup();
    const link = x.token();
    expect(await readEmailToken(x.t.ctx, link)).not.toBeNull();
    const [data, mac] = link.split('.');
    const other = Buffer.from(`${x.added.id + 1}.${x.t.ctx.now().getTime() + H}`).toString('base64url');
    for (const bad of [`${other}.${mac}`, `${data}.nope`, data, '', 'a.b']) expect(await readEmailToken(x.t.ctx, bad)).toBeNull();
    await ops.updatePerson(x.t.ctx, x.dana, x.added.id, { type: 'email', email: 'New@Example.test' });
    expect(await readEmailToken(x.t.ctx, link)).toBeNull();
    expect(x.t.email.sent.at(-1)!.to).toBe('new@example.test');
    const fresh = x.token();
    x.t.advance((EMAIL_LINK_DAYS * 24 + 1) * H);
    expect(await readEmailToken(x.t.ctx, fresh)).toBeNull();
  });

  it('are not accepted as a link for a different address', async () => {
    const x = await setup();
    expect(await readEmailToken(x.t.ctx, makeEmailToken(x.t.ctx, { id: x.added.id, email: 'guess@example.test' }))).toBeNull();
  });
});

describe('buttons', () => {
  async function joined() {
    const x = await setup();
    await x.press('join');
    return x;
  }

  it('ride and help reach staff without sending another email', async () => {
    const x = await joined();
    const before = x.t.email.sent.length;
    await x.press('confirm');
    await x.press('ride');
    await x.press('help');
    expect(await x.alerts()).toEqual(['ride', 'help']);
    expect(x.t.email.sent).toHaveLength(before);
  });

  it('stop ends all email, and only the person can join again', async () => {
    const x = await joined();
    const link = x.token();
    await x.press('stop', link);
    expect((await x.who()).status).toBe('stopped');
    const before = x.t.email.sent.length;
    expect(await x.press('help', link)).toBe(false);
    await expect(ops.createAppointment(x.t.ctx, x.dana, x.added.id, visit)).rejects.toThrow(/STOP/);
    await expect(ops.addPerson(x.t.ctx, x.dana, { name: 'Again', phone: '', email: ADDRESS, consent: true })).rejects.toThrow(/stopped these emails/);
    expect(x.t.email.sent).toHaveLength(before);
    await x.press('join', link);
    expect((await x.who()).status).toBe('active');
  });

  it('someone waiting for their data to be removed cannot join again from an old email', async () => {
    const x = await joined();
    const link = x.token();
    await recordDeletionRequest(x.t.ctx, x.dana, x.added.id);
    expect((await emailPage(x.t.ctx, link))!.canJoin).toBe(false);
    expect(await x.press('join', link)).toBe(false);
    expect((await x.who()).status).toBe('stopped');
  });

  it('reminders and "did you make it?" arrive by email and are answered with a button', async () => {
    const x = await joined();
    const goTo = (when: Date) => x.t.advance(when.getTime() - x.t.ctx.now().getTime());
    goTo(clevelandToUtc(2026, 11, 24, 9, 0));
    await sendAutoTexts(x.t.ctx);
    expect(x.t.email.sent.at(-1)!.text).toMatch(/^Reminder: your next visit is tomorrow/);
    goTo(clevelandToUtc(2026, 11, 25, 12, 30));
    await sendAutoTexts(x.t.ctx);
    expect(x.t.email.sent.at(-1)!.text).toMatch(/^Did you make it to your visit/);
    expect((await emailPage(x.t.ctx, x.token()))!.asking).not.toBeNull();
    await sweep(x.t.ctx);
    expect(await x.alerts()).toEqual([]); // a day to answer, and no "no reply" for email
    expect(await x.press('yes')).toBe(true);
    expect((await x.visits())[0]).toMatchObject({ status: 'kept', selfReported: true });
    expect(await x.press('yes')).toBe(false); // already answered
  });

  it('NO alerts staff and does not try to book by text', async () => {
    const x = await joined();
    x.t.advance(clevelandToUtc(2026, 11, 25, 12, 30).getTime() - x.t.ctx.now().getTime());
    await sendAutoTexts(x.t.ctx);
    await x.press('no');
    expect(await x.alerts()).toEqual(['no_show']);
    expect((await x.who()).chatState).toBeNull();
    expect(x.t.sms.sent).toHaveLength(0);
  });
});

describe('staff and privacy', () => {
  it('refuses a bad or duplicate address, or email together with a phone', async () => {
    const x = await setup();
    const base = { name: 'X', phone: '', consent: true };
    for (const bad of ['nope', 'a@b', 'a b@c.test', 'a@b.test, c@d.test']) {
      await expect(ops.addPerson(x.t.ctx, x.dana, { ...base, email: bad })).rejects.toThrow(/real email/);
    }
    await expect(ops.addPerson(x.t.ctx, x.dana, { ...base, email: 'SOMEONE@example.test' })).rejects.toThrow(/already enrolled/);
    await expect(ops.addPerson(x.t.ctx, x.dana, { ...base, phone: '2165550333', email: 'b@c.test' })).rejects.toThrow(/no phone/);
  });

  it('adding a phone number switches to texts and drops the email', async () => {
    const x = await setup();
    await ops.updatePerson(x.t.ctx, x.dana, x.added.id, { type: 'phone', phone: '2165550333' });
    expect(await x.who()).toMatchObject({ phone: '2165550333', email: null, status: 'active' });
    expect(x.t.sms.sent).toHaveLength(1);
  });

  it('a failed email alerts staff', async () => {
    const x = await setup({ email: 'someone@fail.test' });
    expect(await x.alerts()).toEqual(['undelivered']);
  });

  it('removing data takes out the address and every email', async () => {
    const x = await setup();
    await x.press('join');
    await removePersonData(x.t.ctx, x.dana, x.added.id);
    expect((await x.who()).email).toBeNull();
    expect(JSON.stringify([await x.who(), await x.t.ctx.db.select().from(s.messages), await x.t.ctx.db.select().from(s.auditLog)])).not.toContain(ADDRESS);
  });
});

describe('the email service', () => {
  it('sends plain text with the key in the header, and reports a refusal without logging private details', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    let status = 200;
    const post = (async (url: string, init: RequestInit) => { calls.push({ url, init }); return new Response('{}', { status }); }) as unknown as typeof fetch;
    const mail = resendProvider('key-123', 'Anchor <a@b.test>', post);
    expect(await mail.send(ADDRESS, SUBJECT, 'Body')).toEqual({ status: 'sent' });
    expect(calls[0].url).toBe('https://api.resend.com/emails');
    expect(JSON.parse(String(calls[0].init.body))).toEqual({ from: 'Anchor <a@b.test>', to: [ADDRESS], subject: SUBJECT, text: 'Body' });
    expect(calls[0].init.headers).toMatchObject({ Authorization: 'Bearer key-123' });
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    status = 403;
    expect(await mail.send(ADDRESS, SUBJECT, 'Body')).toEqual({ status: 'failed' });
    expect(log.mock.calls.flat().join(' ')).not.toMatch(/key-123|example\.test|Body/);
    log.mockRestore();
  });
});
