import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'node',
    env: { QUIET_HOURS: 'on' }, // tests check the 8 AM to 7 PM rule, which is off by default in the app
    testTimeout: 60_000, // database tests talk to a hosted Postgres
    hookTimeout: 120_000,
  },
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
});
