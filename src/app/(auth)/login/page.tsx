import { supabaseEnv } from '@/lib/supabase/env';
import { LoginForm } from '../forms';

export const dynamic = 'force-dynamic';

export default function LoginPage() {
  return (
    <>
      <h1>Staff sign in</h1>
      <p className="muted">Use your email and password. A code from your authenticator app comes next.</p>
      {supabaseEnv() ? <LoginForm /> : (
        <div className="err">
          Sign-in is not set up yet. Add <code>NEXT_PUBLIC_SUPABASE_URL</code> and{' '}
          <code>NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY</code> to <code>.env</code>, then restart. See the README.
        </div>
      )}
    </>
  );
}
