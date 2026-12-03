import { cache } from 'react';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { eq } from 'drizzle-orm';
import { db } from '@/db/client';
import * as s from '@/db/schema';
import { supabaseEnv } from '@/lib/supabase/env';
import { supabaseServer } from '@/lib/supabase/server';
import { withTimeout } from '@/lib/timeout';
import { decide, inView, VIEW_COOKIE, type AuthState } from './authz';

/** Reads the current sign-in. getUser() asks Supabase to verify the token, so a forged cookie fails. */
export const authState = cache(async (): Promise<AuthState> => {
  const out: AuthState = { signedIn: false, staff: null, level: null, hasFactor: false };
  if (!supabaseEnv()) return out;
  const supabase = await supabaseServer();
  const { data: { user } } = await withTimeout('auth: getUser', supabase.auth.getUser());
  if (!user) return out;
  const [staff] = await withTimeout('auth: staff lookup', db.select().from(s.staff).where(eq(s.staff.authUserId, user.id)));
  const { data: aal } = await withTimeout('auth: assurance level', supabase.auth.mfa.getAuthenticatorAssuranceLevel());
  return {
    signedIn: true,
    staff: staff ?? null,
    level: (aal?.currentLevel as AuthState['level']) ?? null,
    hasFactor: aal?.nextLevel === 'aal2',
  };
});

/**
 * Call at the top of every staff page and action. Redirects unless fully signed in with the second factor.
 * A manager who switched to staff view gets a case manager's permissions everywhere, not just fewer links.
 */
export async function requireStaff() {
  const decision = decide(await authState());
  if (!decision.ok) redirect(decision.redirect);
  return inView(decision.staff, (await cookies()).get(VIEW_COOKIE)?.value);
}
