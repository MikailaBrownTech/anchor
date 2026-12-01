import { redirect } from 'next/navigation';
import { authState } from '@/server/session';
import { EnrollForm } from '../../forms';

export const dynamic = 'force-dynamic';

export default async function MfaSetupPage() {
  const state = await authState();
  if (!state.signedIn) redirect('/login');
  if (!state.staff) redirect('/no-access');
  if (state.hasFactor) redirect('/mfa');
  return (
    <>
      <h1>Set up your second sign-in step</h1>
      <p>Staff must use an authenticator app, because this tool holds sensitive information. You do this once.</p>
      <EnrollForm />
    </>
  );
}
