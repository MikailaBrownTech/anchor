import { redirect } from 'next/navigation';
import { authState } from '@/server/session';
import { VerifyForm } from '../forms';

export const dynamic = 'force-dynamic';
export const maxDuration = 30; // seconds: fail soon rather than hang for minutes

export default async function MfaPage() {
  const state = await authState();
  if (!state.signedIn) redirect('/login');
  if (!state.staff) redirect('/no-access');
  if (!state.hasFactor) redirect('/mfa/setup');
  if (state.level === 'aal2') redirect('/caseload');
  return (
    <>
      <h1>Second step</h1>
      <p className="muted">Open your authenticator app and enter the code for Anchor.</p>
      <VerifyForm />
    </>
  );
}
