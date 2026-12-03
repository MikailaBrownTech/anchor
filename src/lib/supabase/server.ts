import { createServerClient } from '@supabase/ssr';
import { cookies } from 'next/headers';
import { fetchWithTimeout } from '../timeout';
import { COOKIE_SECURITY, supabaseEnv } from './env';

/** Supabase client used only for staff sign-in. Data goes through Drizzle, not through this client. */
export async function supabaseServer() {
  const env = supabaseEnv();
  if (!env) throw new Error('Supabase Auth is not configured. Add the URL and publishable key to .env.');
  const store = await cookies();
  return createServerClient(env.url, env.key, {
    global: { fetch: fetchWithTimeout() },
    cookies: {
      getAll: () => store.getAll(),
      setAll: (list) => {
        try {
          for (const { name, value, options } of list) store.set(name, value, { ...options, ...COOKIE_SECURITY });
        } catch {
          // Server Components cannot set cookies. src/proxy.ts refreshes the session instead.
        }
      },
    },
  });
}
