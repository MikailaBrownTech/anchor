// What happens when each kind of person sends each kind of message, including hostile and odd ones. Every case
// checks the same promises: nothing crashes, nobody is flooded, a stopped person is left alone, the person's name is
// never texted back, and what they typed is never echoed.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import * as s from '@/db/schema';
import { handleInbound } from '@/server/messaging';
import { ORG_NUMBER, createTestDb, makeTestCtx, seedOrg } from '../helpers/testdb';

let tdb: Awaited<ReturnType<typeof createTestDb>>;
let t: ReturnType<typeof makeTestCtx>;
let orgId: number;
beforeAll(async () => {
  tdb = await createTestDb();
  t = makeTestCtx(tdb.db, '2026-11-23T18:00:00Z');
  orgId = (await seedOrg(t.ctx)).org.id;
}, 120_000);
afterAll(async () => { await tdb.close(); });

const STATES = ['unenrolled', 'pending', 'active', 'paused', 'stopped'] as const;
type State = (typeof STATES)[number];

// Words the app knows. Anything else is "unknown" and must never be repeated back.
const KNOWN = new Set(['START', 'YES', 'Y', 'NO', 'N', 'HELP', 'CALL ME', 'RIDE', '1', '2', '3', 'PHONE', 'VISIT', 'OK', 'THANKS', 'STOP', 'UNSUBSCRIBE', 'QUIT']);
const WORDS = [
  'START', 'start ', 'Start', 'YES', 'yes', 'Y', 'NO', 'N', 'HELP', 'help!', 'CALL ME', 'RIDE', '1', '2', '3', 'PHONE', 'VISIT', 'OK', 'THANKS',
  'STOP', 'stop.', 'UNSUBSCRIBE', 'QUIT', 'wrong number', '👍', 'zzzxqv unknown words here', '<script>alert(1)</script>', "'; DROP TABLE people;--",
  'A'.repeat(1200), '   ', '911', '2165550123', 'ñandú', '${process.env.DATABASE_URL}', '{{7*7}}', '../../etc/passwd', '%s%s%s%n',
];

let counter = 0;
async function makePhone(state: State) {
  counter += 1;
  const phone = `21655${String(counter).padStart(5, '0')}`;
  if (state === 'unenrolled') return { phone, name: null as string | null };
  const name = `Zelda${counter} Quixote${counter}`;
  await t.ctx.db.insert(s.people).values({ orgId, name, phone, status: state, activatedAt: state === 'pending' ? null : t.ctx.now() });
  return { phone, name };
}
const sentTo = (phone: string) => t.sms.sent.filter((m) => m.to === phone).map((m) => m.body);

describe('every kind of person sending every kind of message', () => {
  it.each(STATES.flatMap((state) => WORDS.map((word) => [state, word] as const)))('%s sends %j', async (state, word) => {
    const { phone, name } = await makePhone(state);
    await expect(handleInbound(t.ctx, phone, ORG_NUMBER, word)).resolves.not.toThrow();
    const out = sentTo(phone);

    expect(out.length).toBeLessThanOrEqual(4); // never a flood
    for (const body of out) {
      expect(body.length).toBeGreaterThan(0);
      if (name) for (const part of name.split(' ')) expect(body).not.toContain(part); // never the person's name
      expect(body).not.toMatch(/[{}]/); // nothing left unfilled
    }
    const typed = word.trim();
    if (!KNOWN.has(typed.toUpperCase()) && typed.length >= 4) for (const body of out) expect(body).not.toContain(typed); // never echoed

    // A person who stopped hears nothing again unless they text START.
    if (state === 'stopped' && typed.toUpperCase() !== 'START') expect(out).toEqual([]);

    // One record per number, however many times it writes.
    const rows = await t.ctx.db.select({ id: s.people.id }).from(s.people).where(eq(s.people.phone, phone));
    expect(rows.length).toBeLessThanOrEqual(1);
  });
});

describe('after STOP, nothing more is sent', () => {
  const stops = ['STOP', 'stop', 'STOP.', 'Stop!', 'UNSUBSCRIBE', 'QUIT', 'CANCEL', 'END', 'STOPALL'];
  const later = ['HELP', 'YES', 'RIDE', 'hello', '1'];
  it.each(['pending', 'active', 'paused'].flatMap((state) => stops.map((stop) => [state, stop] as const)))('%s texts %s', async (state, stop) => {
    const { phone } = await makePhone(state as State);
    await handleInbound(t.ctx, phone, ORG_NUMBER, stop);
    const [row] = await t.ctx.db.select().from(s.people).where(eq(s.people.phone, phone));
    expect(row.status).toBe('stopped');
    const before = sentTo(phone).length;
    for (const word of later) await handleInbound(t.ctx, phone, ORG_NUMBER, word);
    expect(sentTo(phone).length).toBe(before);
  });
});
