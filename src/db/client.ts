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
export const sql = globalForDb.sql ?? postgres(url, {
  max: serverless ? 3 : 5,
  prepare: false,
  idle_timeout: serverless ? 10 : 0,
  connect_timeout: 15,
});
if (process.env.NODE_ENV !== 'production') globalForDb.sql = sql;

export const db = drizzle(sql, { schema });
