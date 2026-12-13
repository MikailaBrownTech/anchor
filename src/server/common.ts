// Shared by all staff-side logic.
import * as s from '@/db/schema';
import type { Ctx } from './ctx';

export type Staff = typeof s.staff.$inferSelect;

/** A problem the staff member can fix. The message is shown on screen, so never put phone numbers in it. */
export class UserError extends Error {}

export const canManage = (staff: Staff) => staff.role === 'program_manager' || staff.role === 'admin';

/** The shared sign-in handed out to the public. Its password is not secret, so what it can do is limited. */
export const DEMO_EMAIL = 'demo@anchor.test';
export const isDemo = (staff: { email: string }) => staff.email === DEMO_EMAIL;

/** Stops the public demo account from doing something that reaches the public, sends real email or destroys records. */
export function noDemo(staff: Staff) {
  if (isDemo(staff)) throw new UserError('This is turned off on the public demo account.');
}

export async function audit(ctx: Ctx, staff: Staff, action: string, personId: number | null = null, detail: string | null = null) {
  await ctx.db.insert(s.auditLog).values({ at: ctx.now(), staffId: staff.id, orgId: staff.orgId, personId, action, detail });
}
