// Runs tests against the real Postgres in a throwaway schema, so demo data is never touched.
import 'dotenv/config';
import { readdirSync, readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import * as s from '@/db/schema';
import { mockEmail } from '@/lib/email/mock';
import { mockProvider } from '@/lib/sms/mock';
import { NORTH_STAR_HOURS } from '@/lib/hours';
import type { Ctx } from '@/server/ctx';

export async function createTestDb() {
  const url = process.env.DIRECT_URL ?? process.env.DATABASE_URL;
  if (!url) throw new Error('Set DIRECT_URL in .env to run database tests.');
  const schemaName = `test_${randomBytes(6).toString('hex')}`;
  const sql = postgres(url, { max: 1, prepare: false, onnotice: () => {} }); // one connection, so search_path sticks
  await sql.unsafe(`CREATE SCHEMA "${schemaName}"`);
  await sql.unsafe(`SET search_path TO "${schemaName}"`);

  const files = readdirSync('drizzle').filter((f) => f.endsWith('.sql')).sort();
  for (const f of files) {
    const text = readFileSync(`drizzle/${f}`, 'utf8').replaceAll('"public".', `"${schemaName}".`);
    for (const stmt of text.split('--> statement-breakpoint')) if (stmt.trim()) await sql.unsafe(stmt);
  }

  const db = drizzle(sql, { schema: s });
  const tables = 'audit_log, bulletin_items, referrals, barriers, person_notes, rides, providers, alerts, messages, appointments, consents, suppressed_numbers, message_templates, people, staff, orgs';
  return {
    db,
    /** Names of any tables in this schema that have row-level security switched off. */
    tablesWithoutRls: async () => (await sql`
      select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = ${schemaName} and c.relkind = 'r' and not c.relrowsecurity`).map((r) => r.relname as string),
    reset: async () => { await sql.unsafe(`TRUNCATE ${tables} RESTART IDENTITY CASCADE`); },
    close: async () => { await sql.unsafe(`DROP SCHEMA "${schemaName}" CASCADE`); await sql.end(); },
  };
}

/** A context with a controllable clock and a mock SMS provider. */
// Default clock: Monday Nov 23, 2026 10:00 AM Cleveland. North Star opens at noon on Mondays, so staff are CLOSED.
export const MON_10AM = '2026-11-23T15:00:00Z';
export const MON_1PM = '2026-11-23T18:00:00Z'; // staff open until 8 PM
export const SAT_NOON = '2026-11-28T17:00:00Z'; // weekend, closed

export function makeTestCtx(db: Ctx['db'], start: string = MON_10AM) {
  let t = Date.parse(start);
  const sms = mockProvider();
  const email = mockEmail();
  const ctx: Ctx = { db, sms, email, now: () => new Date(t), secret: 'test-secret', baseUrl: 'http://test.local' };
  return { ctx, sms, email, advance: (ms: number) => { t += ms; } };
}

export const ORG_NUMBER = '2165550100';

/** One org, and optionally one active enrolled person with a visit in two days. */
export async function seedOrg(ctx: Ctx, opts: { person?: boolean; phone?: string } = {}) {
  const [org] = await ctx.db.insert(s.orgs)
    .values({ name: 'Test Org', smsNumber: ORG_NUMBER, helpPhone: '2165550101', hours: NORTH_STAR_HOURS, address: '1834 E. 55th St., Cleveland, OH 44103' }).returning();
  if (!opts.person) return { org };
  const [person] = await ctx.db.insert(s.people).values({
    orgId: org.id, name: 'Test Person', phone: opts.phone ?? '2165550111', status: 'active', activatedAt: ctx.now(),
  }).returning();
  await ctx.db.insert(s.appointments).values({
    personId: person.id, provider: 'Northside Recovery Center', type: 'Treatment intake',
    startsAt: new Date(ctx.now().getTime() + 2 * 86_400_000), place: '9 Main St, Cleveland',
  });
  return { org, person };
}
