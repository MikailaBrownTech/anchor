import { describe, it, expect } from 'vitest';
import { decide, inView } from '@/server/authz';
import type { Staff } from '@/server/staff';

const staff = { id: 1, orgId: 1, name: 'Dana', email: 'd@x.test', role: 'case_manager', authUserId: 'u1', createdAt: new Date() } as Staff;

describe('switching between staff and admin view', () => {
  const manager = { ...staff, role: 'program_manager' } as Staff;

  it.each(['program_manager', 'admin'] as const)('staff view gives a %s only case manager permissions', (role) => {
    expect(inView({ ...staff, role }, 'staff').role).toBe('case_manager');
  });
  it('admin view, or no choice, leaves a manager as they are', () => {
    expect(inView(manager, undefined)).toBe(manager);
    expect(inView(manager, 'admin')).toBe(manager);
  });
  it('no cookie value can give a case manager more permissions', () => {
    for (const view of ['admin', 'program_manager', 'staff', '']) expect(inView(staff, view).role).toBe('case_manager');
  });
});

describe('who may enter the staff screens', () => {
  it('sends signed-out visitors to sign in', () => {
    expect(decide({ signedIn: false, staff: null })).toEqual({ ok: false, redirect: '/login' });
  });
  it('refuses a signed-in account that is not linked to staff, ', () => {
    expect(decide({ signedIn: true, staff: null })).toEqual({ ok: false, redirect: '/no-access' });
  });
  it('lets in linked staff', () => {
    expect(decide({ signedIn: true, staff })).toEqual({ ok: true, staff });
  });
});
