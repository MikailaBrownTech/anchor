// Gives each new alert to a case manager, so none sit with nobody responsible. Assigning is not the same
// as acting: the alert stays "open" until a person says they are on it, and still escalates if nobody does.
import { and, eq, isNotNull, isNull, ne, notInArray } from 'drizzle-orm';
import * as s from '@/db/schema';
import { DEMO_EMAIL } from './common';
import type { Ctx } from './ctx';

/** Case managers who can sign in. With none (a small team or a demo), program managers who can sign in take the work instead. */
async function signedInTeam(ctx: Ctx, orgId: number) {
  // Never the public demo account: nobody real is watching it.
  const pick = (role: 'case_manager' | 'program_manager') => ctx.db.select({ id: s.staff.id }).from(s.staff)
    .where(and(eq(s.staff.orgId, orgId), eq(s.staff.role, role), isNotNull(s.staff.authUserId), ne(s.staff.email, DEMO_EMAIL)));
  const cms = await pick('case_manager');
  return cms.length ? cms : pick('program_manager');
}

/** Work only a program manager can do. */
const NOT_FOR_CASE_MANAGERS = new Set(['delete_request']);

/**
 * The case manager who should take a new alert: whoever already has this person's other open alert,
 * otherwise whoever has the fewest. Only accounts that can sign in count. Null if there is none.
 */
export async function pickAssignee(ctx: Ctx, orgId: number, personId: number, kind: string): Promise<number | null> {
  if (NOT_FOR_CASE_MANAGERS.has(kind)) return null;
  const team = await signedInTeam(ctx, orgId);
  if (!team.length) return null;
  // The person's own case manager takes their alerts, if that person can still sign in.
  const [person] = await ctx.db.select({ cm: s.people.caseManagerId }).from(s.people).where(eq(s.people.id, personId));
  if (person?.cm && team.some((m) => m.id === person.cm)) return person.cm;
  const open = await ctx.db.select({ ownerId: s.alerts.ownerId, personId: s.alerts.personId }).from(s.alerts)
    .where(and(eq(s.alerts.orgId, orgId), ne(s.alerts.status, 'closed')));
  const ids = new Set(team.map((m) => m.id));
  const already = open.find((a) => a.personId === personId && a.ownerId !== null && ids.has(a.ownerId));
  if (already) return already.ownerId;
  const load = (id: number) => open.filter((a) => a.ownerId === id).length;
  return [...ids].sort((a, b) => load(a) - load(b) || a - b)[0];
}

/** The signed-in case manager with the fewest people, or null if nobody can sign in yet. */
export async function pickCaseManager(ctx: Ctx, orgId: number): Promise<number | null> {
  const team = await signedInTeam(ctx, orgId);
  if (!team.length) return null;
  const people = await ctx.db.select({ cm: s.people.caseManagerId }).from(s.people)
    .where(and(eq(s.people.orgId, orgId), notInArray(s.people.status, s.GONE_STATUSES), isNotNull(s.people.caseManagerId)));
  const load = (id: number) => people.filter((p) => p.cm === id).length;
  return team.map((m) => m.id).sort((a, b) => load(a) - load(b) || a - b)[0];
}

/** Gives a person a case manager if they have none. Does nothing if nobody can be picked yet. */
export async function ensureCaseManager(ctx: Ctx, person: { id: number; orgId: number; caseManagerId: number | null }) {
  if (person.caseManagerId) return person.caseManagerId;
  const cm = await pickCaseManager(ctx, person.orgId);
  if (cm) await ctx.db.update(s.people).set({ caseManagerId: cm }).where(and(eq(s.people.id, person.id), isNull(s.people.caseManagerId)));
  return cm;
}
