import 'dotenv/config';
import { defineConfig } from 'drizzle-kit';

// Use the DIRECT or SESSION connection string (port 5432) for migrations, not the transaction pooler.
export default defineConfig({
  schema: './src/db/schema.ts',
  out: './drizzle',
  dialect: 'postgresql',
  dbCredentials: { url: process.env.DIRECT_URL ?? process.env.DATABASE_URL ?? '' },
});
