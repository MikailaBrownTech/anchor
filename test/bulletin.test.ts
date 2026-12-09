import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as s from '@/db/schema';
import { handleInbound } from '@/server/messaging';
import { addBulletinItem, bulletinUrl, publicBulletin, readBulletinToken, removeBulletinItem, staffBulletin, type BulletinInput } from '@/server/bulletin';
import { createTestDb, makeTestCtx, seedOrg, ORG_NUMBER, MON_1PM } from './helpers/testdb';

const PHONE = '2165550111';
const blank: BulletinInput = { title: 'Free lunch', category: 'Food', area: '', details: 'Hot meal.', place: '1 Main St', hours: '', phone: '', url: '', expiresOn: '' };

let tdb: Awaited<ReturnType<typeof createTestDb>>;
beforeAll(async () => { tdb = await createTestDb(); });
afterAll(async () => { await tdb.close(); });
beforeEach(async () => { await tdb.reset(); });

async function setup() {
  const t = makeTestCtx(tdb.db, MON_1PM);
  const { org, person } = await seedOrg(t.ctx, { person: true });
  const [dana] = await t.ctx.db.insert(s.staff).values({ orgId: org.id, name: 'dana', role: 'case_manager', email: 'd@x.test', authUserId: 'a1' }).returning();
  const [lee] = await t.ctx.db.insert(s.staff).values({ orgId: org.id, name: 'lee', role: 'case_manager', email: 'l@x.test', authUserId: 'a2' }).returning();
  return { t, org, person: person!, dana, lee };
}

describe('resources bulletin', () => {
  it('a post shows on the public page, grouped, and expires after its last day', async () => {
    const { t, org, dana } = await setup();
    await addBulletinItem(t.ctx, dana, blank);
    await addBulletinItem(t.ctx, dana, { ...blank, title: 'Job fair', category: 'Jobs', expiresOn: '2026-11-23' });
    expect((await publicBulletin(t.ctx, org.id))!.items.map((i) => i.title).sort()).toEqual(['Free lunch', 'Job fair']);
    t.advance(2 * 24 * 3_600_000);
    expect((await publicBulletin(t.ctx, org.id))!.items.map((i) => i.title)).toEqual(['Free lunch']);
    expect((await staffBulletin(t.ctx, dana)).find((p) => p.title === 'Job fair')!.expired).toBe(true);
  });

  it('rejects a bad phone, web address and past date', async () => {
    const { t, dana } = await setup();
    await expect(addBulletinItem(t.ctx, dana, { ...blank, phone: '123' })).rejects.toThrow();
    await expect(addBulletinItem(t.ctx, dana, { ...blank, url: 'javascript:alert(1)' })).rejects.toThrow();
    await expect(addBulletinItem(t.ctx, dana, { ...blank, expiresOn: '2020-01-01' })).rejects.toThrow();
    await expect(addBulletinItem(t.ctx, dana, { ...blank, category: 'Nope' })).rejects.toThrow();
  });

  it('only the author or a manager can take a post down, and it leaves the public page', async () => {
    const { t, org, dana, lee } = await setup();
    const post = await addBulletinItem(t.ctx, dana, blank);
    await expect(removeBulletinItem(t.ctx, lee, post.id)).rejects.toThrow();
    await removeBulletinItem(t.ctx, dana, post.id);
    expect((await publicBulletin(t.ctx, org.id))!.items).toHaveLength(0);
  });

  it('links are signed, and forged ones are refused', async () => {
    const { t, org } = await setup();
    const url = bulletinUrl(t.ctx, org.id);
    const token = url.split('/r/')[1];
    expect(readBulletinToken(t.ctx, token)).toBe(org.id);
    expect(readBulletinToken(t.ctx, token.replace(/.$/, (c) => (c === 'a' ? 'b' : 'a')))).toBeNull();
    expect(readBulletinToken(t.ctx, 'garbage')).toBeNull();
  });

  it('texting RESOURCES sends the link', async () => {
    const { t, org } = await setup();
    await handleInbound(t.ctx, PHONE, ORG_NUMBER, 'Resources');
    expect(t.sms.sent.some((m) => m.to === PHONE && m.body.includes(bulletinUrl(t.ctx, org.id)))).toBe(true);
  });
});
