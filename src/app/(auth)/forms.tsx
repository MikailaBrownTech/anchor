'use client';

import { LogIn } from 'lucide-react';
import { useActionState } from 'react';
import { signIn } from './actions';

const Problem = ({ text }: { text?: string }) => (text ? <p className="err" role="alert">{text}</p> : null);

export function LoginForm() {
  const [state, action, busy] = useActionState(signIn, {});
  return (
    <form action={action} className="card">
      <Problem text={state.error} />
      <label>Email<input name="email" type="email" autoComplete="username" required /></label>
      <label>Password<input name="password" type="password" autoComplete="current-password" required /></label>
      <p><button className="wide" disabled={busy}><LogIn aria-hidden size={18} /> Sign in</button></p>
    </form>
  );
}
