const ZONE = 'America/New_York'; // Cleveland

export function fmtWhen(d: Date | string): string {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: ZONE,
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(d));
}

/** Cleveland calendar day as YYYY-MM-DD, for grouping times by day. */
export function localDateKey(d: Date | string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: ZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(d));
}

export function fmtTime(d: Date | string): string {
  return new Intl.DateTimeFormat('en-US', { timeZone: ZONE, hour: 'numeric', minute: '2-digit' }).format(new Date(d));
}

/** A calendar date with its year, such as "Nov 12, 2026". A plain YYYY-MM-DD is kept on that day. */
export function fmtDate(d: Date | string): string {
  const plain = typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d);
  return new Intl.DateTimeFormat('en-US', { timeZone: ZONE, month: 'short', day: 'numeric', year: 'numeric' })
    .format(new Date(plain ? `${d}T12:00:00Z` : d));
}

/** "Good morning", "Good afternoon" or "Good evening" by the clock in Cleveland. */
export function greeting(d: Date): string {
  const hour = localHour(d);
  return hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
}

/** The hour of the day, 0 to 23, in Cleveland. */
export function localHour(d: Date): number {
  return Number(new Intl.DateTimeFormat('en-US', { timeZone: ZONE, hour: 'numeric', hourCycle: 'h23' }).format(d));
}

/** "in 45 minutes", "in 5 hours" or "in 2 days" for a time still ahead; empty once it has started. */
export function untilText(to: Date | string, now: Date): string {
  const mins = Math.round((new Date(to).getTime() - now.getTime()) / 60_000);
  if (mins <= 0) return '';
  if (mins < 60) return `in ${mins} minute${mins === 1 ? '' : 's'}`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `in ${hours} hour${hours === 1 ? '' : 's'}`;
  const days = Math.round(hours / 24);
  return `in ${days} day${days === 1 ? '' : 's'}`;
}

/** A visit time with how long until it, such as "Thu, Dec 10, 10:00 AM (in 2 days)". For texts about a visit still to come. */
export function whenWithin(to: Date | string, now: Date): string {
  const until = untilText(to, now);
  return until ? `${fmtWhen(to)} (${until})` : fmtWhen(to);
}
