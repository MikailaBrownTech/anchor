import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import * as schema from './schema';

const url = process.env.DATABASE_URL;
if (!url) throw new Error('DATABASE_URL is not set. Copy .env.example to .env.');

// Reuse one connection pool across hot reloads in development.
const globalForDb = globalThis as unknown as { sql?: ReturnType<typeof postgres> };
// On a serverless host every running copy of the app opens its own connections, and the Supabase pooler has
// few to give. A few per copy, closed soon after use, keeps pages from waiting on each other until they time out.
const serverless = !!process.env.VERCEL;

/**
 * On Vercel, queries sent through Supabase's transaction pooler (port 6543) were left half-sent and never finished.
 * Session mode (port 5432 on the same pooler host, same login) does not do that, so it is used there.
 * Set DB_POOL_MODE=transaction to go back.
 */
function connectionUrl(raw: string): string {
  if (!serverless || process.env.DB_POOL_MODE === 'transaction') return raw;
  try {
    const u = new URL(raw);
    if (u.port === '6543' && u.hostname.endsWith('.pooler.supabase.com')) u.port = '5432';
    return u.toString();
  } catch {
    return raw;
  }
}

export const sql = globalForDb.sql ?? postgres(connectionUrl(url), {
  max: serverless ? 3 : 5,
  prepare: false,
  idle_timeout: serverless ? 10 : 0,
  connect_timeout: 15,
});
if (process.env.NODE_ENV !== 'production') globalForDb.sql = sql;

export const db = drizzle(sql, { schema });
