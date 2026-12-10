// Staffed hours per organization, in Cleveland time. Keys are weekday numbers (0 = Sunday ... 6 = Saturday).
// A day with no entry is closed. Ranges are [open, close) in 24-hour HH:MM.
export type Hours = Record<string, [string, string][]>;

// North Star NRRC, 1834 E. 55th St. Closed Saturday and Sunday.
export const NORTH_STAR_HOURS: Hours = {
  '1': [['12:00', '20:00']], // Mon
  '2': [['08:00', '16:00']], // Tue
  '3': [['08:00', '20:00']], // Wed
  '4': [['09:00', '13:00']], // Thu
  '5': [['08:00', '16:00']], // Fri
};

const ZONE = 'America/New_York';
const DOW: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

function localParts(d: Date) {
  const p = new Intl.DateTimeFormat('en-US', {
    timeZone: ZONE, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', weekday: 'short',
  }).formatToParts(d);
  const get = (t: string) => p.find((x) => x.type === t)!.value;
  return { y: +get('year'), m: +get('month'), d: +get('day'), dow: DOW[get('weekday')] };
}

/** The Cleveland wall-clock reading at this moment, written as if it were UTC. The gap from the moment itself is the zone's offset. */
function wallAsUtc(ms: number): number {
  const p = new Intl.DateTimeFormat('en-US', {
    timeZone: ZONE, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric',
  }).formatToParts(new Date(ms));
  const g = (t: string) => +p.find((x) => x.type === t)!.value;
  return Date.UTC(g('year'), g('month') - 1, g('day'), g('hour'), g('minute'));
}

/**
 * Converts a Cleveland wall-clock time to a UTC Date, correct across daylight saving changes. The offset is worked
 * out twice: the first guess can land on the other side of a clock change, so it is checked at the moment it found.
 * A time that does not exist (clocks going forward) moves to just after the gap; one that happens twice picks the first.
 */
export function clevelandToUtc(y: number, m: number, d: number, hh: number, mm: number): Date {
  const guess = Date.UTC(y, m - 1, d, hh, mm);
  const first = guess - (wallAsUtc(guess) - guess);
  return new Date(guess - (wallAsUtc(first) - first));
}

export type Window = { start: Date; end: Date; openNow: boolean };

/** The staffed window that is open right now, or the next one to open. Null if there is none within 8 days. */
export function nextWindow(hours: Hours, now: Date): Window | null {
  const today = localParts(now);
  for (let off = 0; off <= 7; off++) {
    const cal = new Date(Date.UTC(today.y, today.m - 1, today.d + off));
    const dow = (today.dow + off) % 7;
    const ranges = [...(hours[String(dow)] ?? [])].sort((a, b) => a[0].localeCompare(b[0]));
    for (const [open, close] of ranges) {
      const [oh, om] = open.split(':').map(Number);
      const [ch, cm] = close.split(':').map(Number);
      const start = clevelandToUtc(cal.getUTCFullYear(), cal.getUTCMonth() + 1, cal.getUTCDate(), oh, om);
      const end = clevelandToUtc(cal.getUTCFullYear(), cal.getUTCMonth() + 1, cal.getUTCDate(), ch, cm);
      if (end.getTime() > now.getTime()) return { start, end, openNow: start.getTime() <= now.getTime() };
    }
  }
  return null;
}

/** Saturday or Sunday in Cleveland. No visit or call is ever offered on one. */
export const isWeekend = (d: Date) => [0, 6].includes(localParts(d).dow);

export const isOpen = (hours: Hours, now: Date) => nextWindow(hours, now)?.openNow ?? false;

/** Milliseconds between two moments that fall inside staffed hours. */
export function staffedMsBetween(hours: Hours, from: Date, to: Date): number {
  let total = 0;
  let t = from;
  for (let guard = 0; guard < 400 && t < to; guard++) {
    const w = nextWindow(hours, t);
    if (!w || w.start >= to) break;
    total += Math.min(w.end.getTime(), to.getTime()) - Math.max(w.start.getTime(), t.getTime());
    t = w.end;
  }
  return total;
}
