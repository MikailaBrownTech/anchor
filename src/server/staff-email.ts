// Emails to staff, so urgent work is not missed while they are away from the screen. They carry counts and
// links only: no names, no reasons, nothing about a person. Details are behind the sign-in. Only the
// background scheduler calls this.
import { and, eq, gt, isNotNull, isNull, ne, or } from 'drizzle-orm';
import * as s from '@/db/schema';
import { isOpen } from '@/lib/hours';
import { priorityOf } from '@/lib/priority';
import { localDateKey, localHour } from '@/lib/time';
import type { Ctx } from './ctx';
import { canManage } from './common';
import { todoList } from './todo';

const DAY = 86_400_000;
const RECENT = 2 * DAY; // an alert older than this is not announced: it is already on the list
export const DIGEST_FROM_HOUR = 8; // Cleveland time

type Staff = typeof s.staff.$inferSelect;
const SIGNATURE = 'This email has no names or details. Sign in to see them. You can turn these emails off on your dashboard.';

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

async function send(ctx: Ctx, to: Staff, subject: string, lines: string[]) {
  await ctx.email.send(to.email, subject, [...lines, SIGNATURE].join('\n\n'));
}

/** People who can sign in and want these emails. */
async function reachable(ctx: Ctx, orgId: number) {
  return ctx.db.select().from(s.staff).where(and(eq(s.staff.orgId, orgId), isNotNull(s.staff.authUserId), eq(s.staff.notifyEmail, true)));
}

/** Newly urgent alerts go to whoever owns them, or to everyone if nobody does. */
async function announceUrgent(ctx: Ctx) {
  const now = ctx.now();
  const open = await ctx.db.select().from(s.alerts).where(and(
    ne(s.alerts.status, 'closed'), isNull(s.alerts.notifiedAt), gt(s.alerts.createdAt, new Date(now.getTime() - RECENT))));
  const urgent = open.filter((a) => priorityOf({ ...a, overdue: !!a.dueAt && a.dueAt.getTime() < now.getTime() }) === 'High');
  const teams = new Map<number, Staff[]>();
  const wanted = new Map<number, { staff: Staff; alerts: number[] }>();

  for (const alert of urgent) {
    if (!teams.has(alert.orgId)) teams.set(alert.orgId, await reachable(ctx, alert.orgId));
    const team = teams.get(alert.orgId)!;
    const owner = team.find((m) => m.id === alert.ownerId);
    const to = owner ? [owner] : alert.ownerId === null ? team : [];
    if (!to.length) continue; // nobody to tell yet: tried again on the next run
    const claimed = await ctx.db.update(s.alerts).set({ notifiedAt: now })
      .where(and(eq(s.alerts.id, alert.id), isNull(s.alerts.notifiedAt))).returning({ id: s.alerts.id });
    if (!claimed.length) continue;
    for (const m of to) {
      const entry = wanted.get(m.id) ?? { staff: m, alerts: [] };
      entry.alerts.push(alert.id);
      wanted.set(m.id, entry);
    }
  }
  for (const { staff, alerts } of wanted.values()) {
    await send(ctx, staff, 'Anchor: urgent alert', [
      alerts.length === 1 ? 'A high priority alert is waiting.' : `${count(alerts.length, 'high priority alert')} are waiting.`,
      alerts.map((id) => `${ctx.baseUrl}/alerts/${id}`).join('\n'),
    ]);
  }
}

/** Managers hear about alerts nobody started, so a person is not left waiting. */
async function announceStuck(ctx: Ctx) {
  const now = ctx.now();
  const stuck = await ctx.db.select().from(s.alerts).where(and(
    eq(s.alerts.status, 'open'), eq(s.alerts.escalated, true), isNull(s.alerts.escalationNotifiedAt),
    gt(s.alerts.createdAt, new Date(now.getTime() - RECENT))));
  const byOrg = new Map<number, typeof stuck>();
  for (const a of stuck) byOrg.set(a.orgId, [...(byOrg.get(a.orgId) ?? []), a]);

  for (const [orgId, alerts] of byOrg) {
    const managers = (await reachable(ctx, orgId)).filter(canManage);
    if (!managers.length) continue;
    const claimed = [];
    for (const a of alerts) {
      const [row] = await ctx.db.update(s.alerts).set({ escalationNotifiedAt: now })
        .where(and(eq(s.alerts.id, a.id), isNull(s.alerts.escalationNotifiedAt))).returning({ id: s.alerts.id });
      if (row) claimed.push(row.id);
    }
    if (!claimed.length) continue;
    for (const m of managers) {
      await send(ctx, m, 'Anchor: alert nobody has started', [
        `${count(claimed.length, 'alert')} ${claimed.length === 1 ? 'has' : 'have'} waited over an hour while staff were open, and nobody has started.`,
        claimed.map((id) => `${ctx.baseUrl}/alerts/${id}`).join('\n'),
      ]);
    }
  }
}

/** Once each staffed morning: how much is on the person's list. Not sent when the list is empty. */
async function morningSummary(ctx: Ctx) {
  const now = ctx.now();
  if (localHour(now) < DIGEST_FROM_HOUR) return;
  const today = localDateKey(now);
  const people = await ctx.db.select({ member: s.staff, hours: s.orgs.hours }).from(s.staff)
    .innerJoin(s.orgs, eq(s.orgs.id, s.staff.orgId))
    .where(and(isNotNull(s.staff.authUserId), eq(s.staff.notifyEmail, true)));

  for (const { member, hours } of people) {
    if (member.lastDigestOn === today || (hours && !isOpen(hours, now))) continue;
    const [claimed] = await ctx.db.update(s.staff).set({ lastDigestOn: today })
      .where(and(eq(s.staff.id, member.id), or(isNull(s.staff.lastDigestOn), ne(s.staff.lastDigestOn, today)))).returning({ id: s.staff.id });
    if (!claimed) continue;
    const list = await todoList(ctx, member);
    if (!list.length) continue;
    const urgent = list.filter((t) => t.urgent).length;
    await send(ctx, member, 'Anchor: your day', [
      `You have ${count(list.length, 'thing')} to do today${urgent ? `, ${urgent} urgent` : ''}.`,
      `${ctx.baseUrl}/caseload`,
    ]);
  }
}

/** Each person chooses for themselves. Turning it off stops the urgent emails and the morning summary. */
export async function setEmailAlerts(ctx: Ctx, staff: Staff, on: boolean) {
  await ctx.db.update(s.staff).set({ notifyEmail: on }).where(eq(s.staff.id, staff.id));
}

export async function notifyStaff(ctx: Ctx) {
  await announceUrgent(ctx);
  await announceStuck(ctx);
  await morningSummary(ctx);
}
