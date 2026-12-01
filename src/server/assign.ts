// Gives each new alert to a case manager, so none sit with nobody responsible. Assigning is not the same
// as acting: the alert stays "open" until a person says they are on it, and still escalates if nobody does.
import { and, eq, isNotNull, ne } from 'drizzle-orm';
import * as s from '@/db/schema';
import type { Ctx } from './ctx';

/** Work only a program manager can do. */
const NOT_FOR_CASE_MANAGERS = new Set(['delete_request']);

/**
 * The case manager who should take a new alert: whoever already has this person's other open alert,
 * otherwise whoever has the fewest. Only accounts that can sign in count. Null if there is none.
 */
export async function pickAssignee(ctx: Ctx, orgId: number, personId: number, kind: string): Promise<number | null> {
  if (NOT_FOR_CASE_MANAGERS.has(kind)) return null;
  const team = await ctx.db.select({ id: s.staff.id }).from(s.staff)
    .where(and(eq(s.staff.orgId, orgId), eq(s.staff.role, 'case_manager'), isNotNull(s.staff.authUserId)));
  if (!team.length) return null;
  const open = await ctx.db.select({ ownerId: s.alerts.ownerId, personId: s.alerts.personId }).from(s.alerts)
    .where(and(eq(s.alerts.orgId, orgId), ne(s.alerts.status, 'closed')));
  const ids = new Set(team.map((m) => m.id));
  const already = open.find((a) => a.personId === personId && a.ownerId !== null && ids.has(a.ownerId));
  if (already) return already.ownerId;
  const load = (id: number) => open.filter((a) => a.ownerId === id).length;
  return [...ids].sort((a, b) => load(a) - load(b) || a - b)[0];
}
