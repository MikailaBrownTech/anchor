import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import * as s from '@/db/schema';
import { handleInbound, INBOUND_PER_HOUR } from '@/server/messaging';
import { createTestDb, makeTestCtx, seedOrg, ORG_NUMBER } from './helpers/testdb';

let tdb: Awaited<ReturnType<typeof createTestDb>>;
beforeAll(async () => { tdb = await createTestDb(); });
afterAll(async () => { await tdb.close(); });
beforeEach(async () => { await tdb.reset(); });

describe('text flood limits', () => {
  it('stops storing and answering a number past the hourly limit, but still honors STOP', async () => {
    const { ctx } = makeTestCtx(tdb.db);
    await seedOrg(ctx);
    const phone = '2165550777';
    for (let i = 0; i < INBOUND_PER_HOUR + 20; i++) await handleInbound(ctx, phone, ORG_NUMBER, `hello ${i}`);
    const inbound = (await ctx.db.select().from(s.messages).where(eq(s.messages.phone, phone))).filter((m) => m.direction === 'in');
    expect(inbound.length).toBe(INBOUND_PER_HOUR);
    await handleInbound(ctx, phone, ORG_NUMBER, 'STOP');
    const after = (await ctx.db.select().from(s.messages).where(eq(s.messages.phone, phone))).filter((m) => m.direction === 'in');
    expect(after.length).toBe(INBOUND_PER_HOUR + 1);
  });
});
