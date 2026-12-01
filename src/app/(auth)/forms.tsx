'use client';

import { LogIn, QrCode, ShieldCheck } from 'lucide-react';
import { useActionState } from 'react';
import { confirmEnroll, signIn, startEnroll, verifyCode } from './actions';

const Problem = ({ text }: { text?: string }) => (text ? <p className="err" role="alert">{text}</p> : null);

function CodeInput() {
  return (
    <label>
      6-digit code from your app
      <input name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9 ]{6,7}" required />
    </label>
  );
}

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

export function VerifyForm() {
  const [state, action, busy] = useActionState(verifyCode, {});
  return (
    <form action={action} className="card">
      <Problem text={state.error} />
      <CodeInput />
      <p><button className="wide" disabled={busy}><ShieldCheck aria-hidden size={18} /> Verify</button></p>
    </form>
  );
}

export function EnrollForm() {
  const [enroll, start, starting] = useActionState(startEnroll, {});
  const [confirm, finish, finishing] = useActionState(confirmEnroll, {});
  if (!enroll.factorId) {
    return (
      <form action={start} className="card">
        <Problem text={enroll.error} />
        <p><button className="wide" disabled={starting}><QrCode aria-hidden size={18} /> Show my setup code</button></p>
      </form>
    );
  }
  return (
    <form action={finish} className="card">
      <p>Scan this with an authenticator app such as Google Authenticator, Microsoft Authenticator or 1Password.</p>
      {/* A data URL from Supabase, so the Next.js image optimizer does not apply. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={enroll.qr} alt="Setup QR code" width={200} height={200} />
      <p className="muted">Cannot scan? Enter this key by hand: <code>{enroll.secret}</code></p>
      <input type="hidden" name="factorId" value={enroll.factorId} />
      <Problem text={confirm.error} />
      <CodeInput />
      <p><button className="wide" disabled={finishing}><ShieldCheck aria-hidden size={18} /> Turn on and continue</button></p>
    </form>
  );
}
