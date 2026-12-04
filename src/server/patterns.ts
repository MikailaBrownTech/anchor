// Counts of kept and missed treatment visits, split a few ways, for spotting patterns. No participant appears:
// every figure is a count, and providers are organizations, not people.
import { and, eq, gte, inArray, lt } from 'drizzle-orm';
import * as s from '@/db/schema';
import type { Ctx } from './ctx';
import { canManage, UserError, type Staff } from './staff';
import { localHour } from '@/lib/time';

const DAY = 86_400_000;
type Tally = { kept: number; missed: number };
const blank = (): Tally => ({ kept: 0, missed: 0 });
const weekday = (d: Date) => new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'long' }).format(d);
const part = (d: Date) => { const h = localHour(d); return h < 12 ? 'morning' : h < 17 ? 'afternoon' : 'evening'; };

export async function patternData(ctx: Ctx, staff: Staff, days = 90) {
  if (!canManage(staff)) throw new UserError('Only a program manager can see patterns.');
  const now = ctx.now();
  const rows = await ctx.db.select({ visit: s.appointments }).from(s.appointments)
    .innerJoin(s.people, eq(s.people.id, s.appointments.personId))
    .where(and(eq(s.people.orgId, staff.orgId), eq(s.appointments.kind, 'treatment'), inArray(s.appointments.status, ['kept', 'missed']),
      gte(s.appointments.startsAt, new Date(now.getTime() - days * DAY)), lt(s.appointments.startsAt, now)));
  const bump = (t: Tally, v: { status: string }) => { if (v.status === 'kept') t.kept++; else t.missed++; };
  const group = <K extends string>(key: (v: (typeof rows)[number]['visit']) => K) => {
    const out = new Map<K, Tally>();
    for (const { visit } of rows) {
      const t = out.get(key(visit)) ?? blank();
      bump(t, visit);
      out.set(key(visit), t);
    }
    return Object.fromEntries(out) as Record<K, Tally>;
  };
  const reasons: Record<string, number> = {};
  for (const { visit } of rows) if (visit.status === 'missed') reasons[visit.missedReason ?? 'not recorded'] = (reasons[visit.missedReason ?? 'not recorded'] ?? 0) + 1;
  return {
    days,
    total: rows.length,
    kept: rows.filter((r) => r.visit.status === 'kept').length,
    missed: rows.filter((r) => r.visit.status === 'missed').length,
    missedReasons: reasons,
    byWeekday: group((v) => weekday(v.startsAt)),
    byTimeOfDay: group((v) => part(v.startsAt)),
    byProvider: group((v) => v.provider),
  };
}
