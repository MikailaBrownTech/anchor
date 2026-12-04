// Keeps the staff session fresh. Access checks are done by requireStaff() on every page and action,
// not here, so forgetting to list a path below can never expose data.
import { createServerClient } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';
import { COOKIE_SECURITY, supabaseEnv } from '@/lib/supabase/env';
import { fetchWithTimeout, withTimeout } from '@/lib/timeout';

export async function proxy(request: NextRequest) {
  let response = NextResponse.next({ request });
  const env = supabaseEnv();
  if (!env) return response;
  const supabase = createServerClient(env.url, env.key, {
    global: { fetch: fetchWithTimeout() },
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (list) => {
        for (const { name, value } of list) request.cookies.set(name, value);
        response = NextResponse.next({ request });
        for (const { name, value, options } of list) response.cookies.set(name, value, { ...options, ...COOKIE_SECURITY });
      },
    },
  });
  try {
    await withTimeout('proxy: refresh sign-in', supabase.auth.getUser());
  } catch (e) {
    console.error('[anchor]', (e as Error).message); // carry on: the page itself checks the sign-in again
  }
  return response;
}

export const config = {
  matcher: ['/caseload/:path*', '/mine/:path*', '/release/:path*', '/referrals/:path*', '/rides/:path*', '/resources/:path*', '/at-risk/:path*', '/providers/:path*', '/enrollment/:path*', '/calendar/:path*', '/people/:path*', '/alerts/:path*', '/team/:path*', '/cards/:path*', '/outcomes/:path*', '/templates/:path*', '/privacy/:path*', '/mfa/:path*', '/login', '/no-access'],
};
