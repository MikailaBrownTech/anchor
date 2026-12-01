// Shared by all staff-side logic.
import * as s from '@/db/schema';
import type { Ctx } from './ctx';

export type Staff = typeof s.staff.$inferSelect;

/** A problem the staff member can fix. The message is shown on screen, so never put phone numbers in it. */
export class UserError extends Error {}

export const canManage = (staff: Staff) => staff.role === 'program_manager' || staff.role === 'admin';

export async function audit(ctx: Ctx, staff: Staff, action: string, personId: number | null = null, detail: string | null = null) {
  await ctx.db.insert(s.auditLog).values({ at: ctx.now(), staffId: staff.id, orgId: staff.orgId, personId, action, detail });
}
