import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import type * as schema from '@/db/schema';
import type { EmailProvider } from '@/lib/email/types';
import type { SmsProvider } from '@/lib/sms/types';

export type Db = PostgresJsDatabase<typeof schema>;

/** Everything the server logic needs. Injected so tests can control the clock, texts, email and database. */
export type Ctx = {
  db: Db;
  sms: SmsProvider;
  email: EmailProvider;
  now: () => Date;
  secret: string; // signs plan links
  baseUrl: string;
};
