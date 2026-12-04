// The path from "we referred them" to "they are still going a month later". A referral moves forward by itself as
// visits are booked and recorded, and staff can move it by hand for the steps the app cannot see (the provider
// accepted, put them on a waitlist, declined). Providers also record how many openings they have.
import { and, asc, desc, eq, gte, inArray, lt, ne, notInArray } from 'drizzle-orm';
import * as s from '@/db/schema';
import type { Ctx } from './ctx';
import { audit, UserError, type Staff } from './common';

export const REFERRAL_STATUSES = {
  referred: 'Referred',
  accepted: 'Accepted',
  waitlisted: 'Waitlisted',
  intake_scheduled: 'Intake scheduled',
  intake_attended: 'Intake attended',
  engaged: 'Still attending at 30 days',
  declined: 'Declined',
  lost: 'Lost to follow-up',
} as const;
export type ReferralStatus = keyof typeof REFERRAL_STATUSES;
export const REFERRAL_ORDER = Object.keys(REFERRAL_STATUSES) as ReferralStatus[];
/** Not yet at the provider's door: the ones that need staff to keep moving them. */
export const BEFORE_INTAKE: ReferralStatus[] = ['referred', 'accepted', 'waitlisted'];

const DAY = 86_400_000;
export const ENGAGED_AFTER_DAYS = 30;
export const STUCK_AFTER_DAYS = 3;
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

async function providerNamed(ctx: Ctx, orgId: number, name: string) {
  const rows = await ctx.db.select().from(s.providers).where(eq(s.providers.orgId, orgId));
  return rows.find((p) => same(p.name, name)) ?? null;
}

async function requirePerson(ctx: Ctx, staff: Staff, personId: number) {
  const [p] = await ctx.db.select({ id: s.people.id }).from(s.people).where(and(eq(s.people.id, personId), eq(s.people.orgId, staff.orgId)));
  if (!p) throw new UserError('Person not found.');
}

/** Refers a person to a saved provider, or to one named by hand. */
export async function addReferral(ctx: Ctx, staff: Staff, personId: number, input: { providerId?: number | null; providerName?: string; note?: string }) {
  await requirePerson(ctx, staff, personId);
  let providerId: number | null = null;
  let name = input.providerName?.trim().slice(0, 120) ?? '';
  if (input.providerId) {
    const [p] = await ctx.db.select().from(s.providers).where(and(eq(s.providers.id, input.providerId), eq(s.providers.orgId, staff.orgId)));
    if (!p) throw new UserError('Pick a provider from the list.');
    providerId = p.id;
    name = p.name;
  } else if (name) {
    providerId = (await providerNamed(ctx, staff.orgId, name))?.id ?? null;
  }
  if (!name) throw new UserError('Pick a provider, or type its name.');
  const [dup] = await ctx.db.select({ id: s.referrals.id }).from(s.referrals).where(and(
    eq(s.referrals.personId, personId), inArray(s.referrals.status, ['referred', 'accepted', 'waitlisted', 'intake_scheduled'])));
  const clash = dup ? (await ctx.db.select().from(s.referrals).where(and(eq(s.referrals.personId, personId),
    inArray(s.referrals.status, ['referred', 'accepted', 'waitlisted', 'intake_scheduled'])))).find((r) => same(r.providerName, name)) : null;
  if (clash) throw new UserError('They already have an open referral to that provider.');
  const now = ctx.now();
  const [row] = await ctx.db.insert(s.referrals).values({
    orgId: staff.orgId, personId, providerId, providerName: name, status: 'referred', note: input.note?.trim().slice(0, 200) || null,
    createdBy: staff.id, createdAt: now, statusChangedAt: now,
  }).returning();
  await audit(ctx, staff, 'referral.add', personId, `referral ${row.id}`);
  return row;
}

/** Moves a referral by hand. The steps the app can see (a visit booked, a visit kept) happen on their own. */
export async function setReferralStatus(ctx: Ctx, staff: Staff, id: number, status: string, note?: string) {
  if (!(status in REFERRAL_STATUSES)) throw new UserError('Pick a status from the list.');
  const [row] = await ctx.db.select().from(s.referrals).where(and(eq(s.referrals.id, id), eq(s.referrals.orgId, staff.orgId)));
  if (!row) throw new UserError('Referral not found.');
  await ctx.db.update(s.referrals).set({
    status, statusChangedAt: ctx.now(), note: note?.trim() ? note.trim().slice(0, 200) : row.note,
    // A referral that goes back before intake no longer points at a visit.
    ...(BEFORE_INTAKE.includes(status as ReferralStatus) ? { appointmentId: null } : {}),
  }).where(eq(s.referrals.id, id));
  await audit(ctx, staff, 'referral.status', row.personId, `referral ${id}: ${status}`);
}

/**
 * A treatment visit was booked. If there is a referral to that provider it becomes "intake scheduled"; if there is
 * none, one is made, so the pipeline never depends on someone remembering to add it. A follow-up visit to a provider the
 * person already attended changes nothing.
 */
export async function linkVisitToReferral(ctx: Ctx, orgId: number, staffId: number | null, personId: number, visit: { id: number; provider: string; kind: string }) {
  if (visit.kind !== 'treatment') return;
  const mine = await ctx.db.select().from(s.referrals).where(and(eq(s.referrals.personId, personId), eq(s.referrals.orgId, orgId))).orderBy(desc(s.referrals.createdAt));
  const match = mine.find((r) => same(r.providerName, visit.provider));
  const now = ctx.now();
  if (!match) {
    const provider = await providerNamed(ctx, orgId, visit.provider);
    await ctx.db.insert(s.referrals).values({
      orgId, personId, providerId: provider?.id ?? null, providerName: visit.provider.trim(), status: 'intake_scheduled', appointmentId: visit.id,
      note: 'Started when the visit was booked.', createdBy: staffId, createdAt: now, statusChangedAt: now,
    });
    return;
  }
  if (match.status === 'intake_attended' || match.status === 'engaged') return; // a follow-up visit, not the intake
  await ctx.db.update(s.referrals).set({ status: 'intake_scheduled', appointmentId: visit.id, statusChangedAt: now }).where(eq(s.referrals.id, match.id));
}

/** A visit was recorded. The intake being kept moves the referral on; the intake being missed sends it back to be rescheduled. */
export async function referralVisitOutcome(ctx: Ctx, visitId: number, outcome: 'kept' | 'missed') {
  const [ref] = await ctx.db.select().from(s.referrals).where(and(eq(s.referrals.appointmentId, visitId), eq(s.referrals.status, 'intake_scheduled')));
  if (!ref) return;
  if (outcome === 'kept') await ctx.db.update(s.referrals).set({ status: 'intake_attended', statusChangedAt: ctx.now() }).where(eq(s.referrals.id, ref.id));
  else await ctx.db.update(s.referrals).set({ status: 'accepted', appointmentId: null, statusChangedAt: ctx.now(), note: 'Missed the intake. Needs a new time.' }).where(eq(s.referrals.id, ref.id));
}

/** A month after the intake, with another kept visit since, a person counts as engaged. Done when the list is read. */
export async function refreshEngaged(ctx: Ctx, orgId: number) {
  const cutoff = new Date(ctx.now().getTime() - ENGAGED_AFTER_DAYS * DAY);
  const due = await ctx.db.select().from(s.referrals).where(and(eq(s.referrals.orgId, orgId), eq(s.referrals.status, 'intake_attended'), lt(s.referrals.statusChangedAt, cutoff)));
  for (const r of due) {
    const visits = await ctx.db.select({ provider: s.appointments.provider }).from(s.appointments)
      .where(and(eq(s.appointments.personId, r.personId), eq(s.appointments.status, 'kept'), eq(s.appointments.kind, 'treatment'), gte(s.appointments.startsAt, r.statusChangedAt)));
    if (visits.some((v) => same(v.provider, r.providerName))) {
      await ctx.db.update(s.referrals).set({ status: 'engaged', statusChangedAt: ctx.now() }).where(eq(s.referrals.id, r.id));
    }
  }
}

export async function referralsForPerson(ctx: Ctx, staff: Staff, personId: number) {
  return ctx.db.select().from(s.referrals).where(and(eq(s.referrals.orgId, staff.orgId), eq(s.referrals.personId, personId))).orderBy(desc(s.referrals.createdAt));
}

export async function listReferrals(ctx: Ctx, staff: Staff) {
  await refreshEngaged(ctx, staff.orgId);
  return ctx.db.select({ referral: s.referrals, personName: s.people.name, provider: s.providers }).from(s.referrals)
    .innerJoin(s.people, eq(s.people.id, s.referrals.personId))
    .leftJoin(s.providers, eq(s.providers.id, s.referrals.providerId))
    .where(and(eq(s.referrals.orgId, staff.orgId), notInArray(s.people.status, s.GONE_STATUSES)))
    .orderBy(asc(s.referrals.statusChangedAt));
}

/** Counts at each stage, the share who got through each one, and how each provider is doing. No one is named. */
export async function referralFunnel(ctx: Ctx, staff: Staff) {
  await refreshEngaged(ctx, staff.orgId);
  const rows = await ctx.db.select().from(s.referrals).where(eq(s.referrals.orgId, staff.orgId));
  const providers = await ctx.db.select().from(s.providers).where(eq(s.providers.orgId, staff.orgId));
  const count = (...st: ReferralStatus[]) => rows.filter((r) => st.includes(r.status as ReferralStatus)).length;
  const reached = {
    referred: rows.length,
    intakeBooked: count('intake_scheduled', 'intake_attended', 'engaged'),
    intakeAttended: count('intake_attended', 'engaged'),
    engaged: count('engaged'),
  };
  const share = (a: number, b: number) => (b ? Math.round((a / b) * 100) : null);
  const waited = rows.filter((r) => r.status === 'intake_attended' || r.status === 'engaged')
    .map((r) => (r.statusChangedAt.getTime() - r.createdAt.getTime()) / DAY).sort((a, b) => a - b);
  const names = [...new Set(rows.map((r) => r.providerName))];
  const byProvider = names.map((name) => {
    const mine = rows.filter((r) => r.providerName === name);
    const p = providers.find((x) => same(x.name, name)) ?? null;
    return {
      name, provider: p, referred: mine.length,
      attended: mine.filter((r) => r.status === 'intake_attended' || r.status === 'engaged').length,
      waitlisted: mine.filter((r) => r.status === 'waitlisted').length,
      declined: mine.filter((r) => r.status === 'declined').length,
    };
  }).sort((a, b) => b.referred - a.referred);
  return {
    byStatus: REFERRAL_ORDER.map((status) => ({ status, count: count(status) })),
    reached,
    shareBooked: share(reached.intakeBooked, reached.referred),
    shareAttended: share(reached.intakeAttended, reached.referred),
    shareEngaged: share(reached.engaged, reached.intakeAttended),
    medianDaysToIntake: waited.length ? Math.round(waited[Math.floor(waited.length / 2)] * 10) / 10 : null,
    byProvider,
  };
}

/** Referrals still waiting on a step for more than a few days. For the to-do list. */
export async function stuckReferrals(ctx: Ctx, staff: Staff) {
  const cutoff = new Date(ctx.now().getTime() - STUCK_AFTER_DAYS * DAY);
  return ctx.db.select({ referral: s.referrals, personName: s.people.name }).from(s.referrals)
    .innerJoin(s.people, eq(s.people.id, s.referrals.personId))
    .where(and(eq(s.referrals.orgId, staff.orgId), inArray(s.referrals.status, BEFORE_INTAKE), lt(s.referrals.statusChangedAt, cutoff), notInArray(s.people.status, s.GONE_STATUSES)))
    .orderBy(asc(s.referrals.statusChangedAt));
}

/** A provider's number of openings, as last checked. Any staff member may update it. */
export async function setOpenings(ctx: Ctx, staff: Staff, providerId: number, openings: number | null) {
  if (openings !== null && (!Number.isInteger(openings) || openings < 0 || openings > 999)) throw new UserError('Enter a number of openings from 0 to 999, or leave it blank.');
  const rows = await ctx.db.update(s.providers).set({ openings, openingsCheckedAt: openings === null ? null : ctx.now() })
    .where(and(eq(s.providers.id, providerId), eq(s.providers.orgId, staff.orgId))).returning();
  if (!rows.length) throw new UserError('Provider not found.');
  await audit(ctx, staff, 'provider.openings', null, `provider ${providerId}: ${openings ?? 'unknown'}`);
}
