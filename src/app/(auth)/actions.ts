'use server';

import { redirect } from 'next/navigation';
import { supabaseServer } from '@/lib/supabase/server';
import { authState } from '@/server/session';

export type FormState = { error?: string };
export type EnrollState = { error?: string; factorId?: string; qr?: string; secret?: string };

export async function signIn(_prev: FormState, form: FormData): Promise<FormState> {
  const supabase = await supabaseServer();
  const { error } = await supabase.auth.signInWithPassword({
    email: String(form.get('email') ?? '').trim(),
    password: String(form.get('password') ?? ''),
  });
  // One message for every failure, so nobody can learn which emails have accounts.
  if (error) return { error: 'Email or password did not work.' };
  redirect('/caseload'); // requireStaff() sends them on to the second step
}

export async function signOut() {
  const supabase = await supabaseServer();
  await supabase.auth.signOut();
  redirect('/login');
}

export async function startEnroll(_prev: EnrollState): Promise<EnrollState> {
  const state = await authState();
  // Only a linked staff member with no authenticator yet may add one. A password alone cannot replace it.
  if (!state.signedIn || !state.staff || state.hasFactor) redirect('/login');
  const supabase = await supabaseServer();
  const { data: factors } = await supabase.auth.mfa.listFactors();
  for (const f of factors?.all ?? []) {
    if (f.status === 'unverified') await supabase.auth.mfa.unenroll({ factorId: f.id }); // clear abandoned attempts
  }
  const { data, error } = await supabase.auth.mfa.enroll({ factorType: 'totp' });
  if (error || !data) return { error: 'Could not start setup. Check that app-based sign-in codes are turned on in Supabase.' };
  return { factorId: data.id, qr: data.totp.qr_code, secret: data.totp.secret };
}

async function verify(factorId: string, code: string): Promise<FormState> {
  const supabase = await supabaseServer();
  const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId, code: code.replace(/\s/g, '') });
  if (error) return { error: 'That code did not work. Try the newest code in your app.' };
  redirect('/caseload');
}

export async function confirmEnroll(_prev: FormState, form: FormData): Promise<FormState> {
  const state = await authState();
  if (!state.signedIn || !state.staff) redirect('/login');
  return verify(String(form.get('factorId') ?? ''), String(form.get('code') ?? ''));
}

export async function verifyCode(_prev: FormState, form: FormData): Promise<FormState> {
  const state = await authState();
  if (!state.signedIn || !state.staff) redirect('/login');
  const supabase = await supabaseServer();
  const { data } = await supabase.auth.mfa.listFactors();
  const factor = data?.totp?.[0];
  if (!factor) redirect('/mfa/setup');
  return verify(factor.id, String(form.get('code') ?? ''));
}
