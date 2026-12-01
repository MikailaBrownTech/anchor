/** Supabase Auth settings, or null if they have not been added to .env yet. */
export function supabaseEnv(): { url: string; key: string } | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  return url && key ? { url, key } : null;
}

// Sign-in happens only on the server, so the browser never needs to read the session cookie.
export const COOKIE_SECURITY = { httpOnly: true, sameSite: 'lax' as const, secure: process.env.NODE_ENV === 'production' };
