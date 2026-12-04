// A week of visits and phone calls, grouped by Cleveland day. Weeks start on Monday.
import { and, asc, eq, gte, lt, ne } from 'drizzle-orm';
import * as s from '@/db/schema';
import { localDateKey } from '@/lib/time';
import type { Ctx } from './ctx';
import type { Staff } from './staff';

const DAY = 86_400_000;
/** A date key (YYYY-MM-DD) as a Date at noon UTC, which is the same calendar day everywhere. */
const noon = (key: string) => new Date(`${key}T12:00:00Z`);
const keyOf = (d: Date) => d.toISOString().slice(0, 10);

export type CalendarDay = { key: string; label: string; today: boolean; visits: { visit: typeof s.appointments.$inferSelect; personName: string }[] };

/** Monday to Sunday, `offset` weeks from this one. */
export async function weekOfVisits(ctx: Ctx, staff: Staff, offset = 0) {
  const todayKey = localDateKey(ctx.now());
  const dow = noon(todayKey).getUTCDay(); // 0 = Sunday
  const monday = new Date(noon(todayKey).getTime() - ((dow + 6) % 7) * DAY + offset * 7 * DAY);
  const keys = Array.from({ length: 7 }, (_, i) => keyOf(new Date(monday.getTime() + i * DAY)));
  // Wide on both sides, then sorted into Cleveland days below, so the time zone never drops a visit.
  const from = new Date(monday.getTime() - DAY);
  const to = new Date(monday.getTime() + 8 * DAY);
  const rows = await ctx.db.select({ visit: s.appointments, personName: s.people.name }).from(s.appointments)
    .innerJoin(s.people, eq(s.people.id, s.appointments.personId))
    .where(and(eq(s.people.orgId, staff.orgId), ne(s.appointments.status, 'cancelled'), ne(s.people.status, 'stopped'),
      gte(s.appointments.startsAt, from), lt(s.appointments.startsAt, to)))
    .orderBy(asc(s.appointments.startsAt));
  const days: CalendarDay[] = keys.map((key) => ({
    key,
    label: new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'long', month: 'short', day: 'numeric' }).format(noon(key)),
    today: key === todayKey,
    visits: rows.filter((r) => localDateKey(r.visit.startsAt) === key),
  }));
  return { days, first: keys[0], last: keys[6] };
}
