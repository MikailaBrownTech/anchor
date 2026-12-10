// A week of visits and phone calls, grouped by Cleveland day. Weeks start on Monday.
import { and, asc, eq, gte, lt, ne, notInArray } from 'drizzle-orm';
import * as s from '@/db/schema';
import { localDateKey } from '@/lib/time';
import type { Ctx } from './ctx';
import type { Staff } from './staff';

const DAY = 86_400_000;
/** A date key (YYYY-MM-DD) as a Date at noon UTC, which is the same calendar day everywhere. */
const noon = (key: string) => new Date(`${key}T12:00:00Z`);
const keyOf = (d: Date) => d.toISOString().slice(0, 10);

export type CalendarDay = { key: string; label: string; today: boolean; visits: { visit: typeof s.appointments.$inferSelect; personName: string; newEnrollee: boolean }[] };

/** Joined within the last two weeks. Their visits are marked on the calendar so the first ones are not missed. */
const NEW_FOR = 14 * DAY;

const withNew = (ctx: Ctx) => ({ visit, personName, joined }: { visit: typeof s.appointments.$inferSelect; personName: string; joined: Date }) =>
  ({ visit, personName, newEnrollee: ctx.now().getTime() - joined.getTime() <= NEW_FOR });

/** Monday to Sunday, `offset` weeks from this one. */
export async function weekOfVisits(ctx: Ctx, staff: Staff, offset = 0) {
  const todayKey = localDateKey(ctx.now());
  const dow = noon(todayKey).getUTCDay(); // 0 = Sunday
  const monday = new Date(noon(todayKey).getTime() - ((dow + 6) % 7) * DAY + offset * 7 * DAY);
  const keys = Array.from({ length: 7 }, (_, i) => keyOf(new Date(monday.getTime() + i * DAY)));
  // Wide on both sides, then sorted into Cleveland days below, so the time zone never drops a visit.
  const from = new Date(monday.getTime() - DAY);
  const to = new Date(monday.getTime() + 8 * DAY);
  const rows = await ctx.db.select({ visit: s.appointments, personName: s.people.name, joined: s.people.createdAt }).from(s.appointments)
    .innerJoin(s.people, eq(s.people.id, s.appointments.personId))
    .where(and(eq(s.people.orgId, staff.orgId), ne(s.appointments.status, 'cancelled'), notInArray(s.people.status, s.GONE_STATUSES),
      gte(s.appointments.startsAt, from), lt(s.appointments.startsAt, to)))
    .orderBy(asc(s.appointments.startsAt));
  const days: CalendarDay[] = keys.map((key) => ({
    key,
    label: new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'long', month: 'short', day: 'numeric' }).format(noon(key)),
    today: key === todayKey,
    visits: rows.filter((r) => localDateKey(r.visit.startsAt) === key).map(withNew(ctx)),
  }));
  return { days, first: keys[0], last: keys[6] };
}

export type MonthDay = CalendarDay & { inMonth: boolean };

/** A month as weeks of seven days, Monday first, including the days around it that fill the first and last week. */
export async function monthGrid(ctx: Ctx, staff: Staff, month: string | undefined) {
  const todayKey = localDateKey(ctx.now());
  const key = /^\d{4}-(0[1-9]|1[0-2])$/.test(month ?? '') ? month! : todayKey.slice(0, 7);
  const [y, m] = key.split('-').map(Number);
  const first = new Date(Date.UTC(y, m - 1, 1, 12));
  const start = new Date(first.getTime() - ((first.getUTCDay() + 6) % 7) * DAY);
  const last = new Date(Date.UTC(y, m, 0, 12)); // last day of the month
  const weeks = Math.ceil(((last.getTime() - start.getTime()) / DAY + 1) / 7);
  const from = new Date(start.getTime() - DAY);
  const to = new Date(start.getTime() + (weeks * 7 + 1) * DAY);
  const rows = await ctx.db.select({ visit: s.appointments, personName: s.people.name, joined: s.people.createdAt }).from(s.appointments)
    .innerJoin(s.people, eq(s.people.id, s.appointments.personId))
    .where(and(eq(s.people.orgId, staff.orgId), ne(s.appointments.status, 'cancelled'), notInArray(s.people.status, s.GONE_STATUSES),
      gte(s.appointments.startsAt, from), lt(s.appointments.startsAt, to)))
    .orderBy(asc(s.appointments.startsAt));
  const byDay = new Map<string, typeof rows>();
  for (const r of rows) {
    const k = localDateKey(r.visit.startsAt);
    byDay.set(k, [...(byDay.get(k) ?? []), r]);
  }
  const days: MonthDay[][] = Array.from({ length: weeks }, (_, w) => Array.from({ length: 7 }, (_, d) => {
    const date = new Date(start.getTime() + (w * 7 + d) * DAY);
    const k = keyOf(date);
    return { key: k, label: String(date.getUTCDate()), today: k === todayKey, inMonth: k.slice(0, 7) === key, visits: (byDay.get(k) ?? []).map(withNew(ctx)) };
  }));
  const shift = (n: number) => keyOf(new Date(Date.UTC(y, m - 1 + n, 1, 12))).slice(0, 7);
  const title = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'long', year: 'numeric' }).format(first);
  return { key, title, weeks: days, prev: shift(-1), next: shift(1), todayKey };
}
