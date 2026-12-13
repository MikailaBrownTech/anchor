import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import * as s from '@/db/schema';
import { DEMO_AI_PER_DAY, draftCaseCloseNote, setAiForTests } from '@/server/ai';
import { pickCaseManager } from '@/server/assign';
import { CLOSE_REASONS } from '@/server/close-case';
import { DEMO_EMAIL, noDemo, type Staff } from '@/server/common';
import { createTestDb, makeTestCtx, seedOrg } from './helpers/testdb';

let tdb: Awaited<ReturnType<typeof createTestDb>>;
beforeAll(async () => { tdb = await createTestDb(); });
afterAll(async () => { await tdb.close(); });
afterEach(() => { setAiForTests(null); });

describe('the public demo account', () => {
  it('is refused what it must not do, and nobody else is', () => {
    expect(() => noDemo({ email: DEMO_EMAIL } as Staff)).toThrow('turned off on the public demo account');
    expect(() => noDemo({ email: 'dana@demo.test' } as Staff)).not.toThrow();
  });

  it('gets a few AI requests a day and is never given new work', async () => {
    const t = makeTestCtx(tdb.db);
    const { org, person } = await seedOrg(t.ctx, { person: true });
    const [demo] = await t.ctx.db.insert(s.staff).values({ orgId: org.id, name: 'Demo', role: 'program_manager', email: DEMO_EMAIL, authUserId: 'a-demo' }).returning();
    expect(await pickCaseManager(t.ctx, org.id)).toBeNull();

    let asked = 0;
    setAiForTests(() => { asked++; return 'A note.'; });
    const draft = () => draftCaseCloseNote(t.ctx, demo, person!.id, CLOSE_REASONS[1], '');
    for (let i = 0; i < DEMO_AI_PER_DAY; i++) await draft();
    await expect(draft()).rejects.toThrow(/for today/);
    expect(asked).toBe(DEMO_AI_PER_DAY);
    t.advance(25 * 3_600_000);
    await expect(draft()).resolves.toBe('A note.');
  });
});
