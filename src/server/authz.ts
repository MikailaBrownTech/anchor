// Who may enter the staff screens. Pure logic, so it can be tested without Supabase.
import { canManage, type Staff } from './common';

export type AuthState = {
  signedIn: boolean;
  /** The staff record linked to this Supabase account, if any. Signing up alone grants nothing. */
  staff: Staff | null;
  /** 'aal2' means the second factor was verified in this session. */
  level: 'aal1' | 'aal2' | null;
  /** True once the account has a verified authenticator app. */
  hasFactor: boolean;
};

export type AuthDecision = { ok: true; staff: Staff } | { ok: false; redirect: '/login' | '/no-access' | '/mfa' | '/mfa/setup' };

/** Remembers that a manager chose to see the screens as a case manager would. */
export const VIEW_COOKIE = 'anchor_view';

/**
 * The staff member as the chosen view allows. A view can only take permissions away: the cookie is set in
 * the browser, so nothing in it is ever trusted to grant more.
 */
export function inView(staff: Staff, view: string | undefined): Staff {
  return view === 'staff' && canManage(staff) ? { ...staff, role: 'case_manager' } : staff;
}

export function decide(state: AuthState): AuthDecision {
  if (!state.signedIn) return { ok: false, redirect: '/login' };
  if (!state.staff) return { ok: false, redirect: '/no-access' };
  if (state.level !== 'aal2') return { ok: false, redirect: state.hasFactor ? '/mfa' : '/mfa/setup' };
  return { ok: true, staff: state.staff };
}
