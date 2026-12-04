// Table-driven checks of the time rules. Each generated case is its own test, so a failure names the exact moment.
// The expected answers are worked out a different way from the code under test (plain Intl, and a simple table).
import { describe, expect, it } from 'vitest';
import { clevelandToUtc, isOpen, NORTH_STAR_HOURS, nextWindow, staffedMsBetween, type Hours } from '@/lib/hours';
import { localDateKey, localHour } from '@/lib/time';
import { rng } from './random';

const ZONE = 'America/New_York';
const parts = (d: Date) => {
  const p = new Intl.DateTimeFormat('en-US', { timeZone: ZONE, hourCycle: 'h23', weekday: 'short', hour: 'numeric', minute: 'numeric' }).formatToParts(d);
  const get = (t: string) => p.find((x) => x.type === t)!.value;
  return { dow: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(get('weekday')), minutes: +get('hour') * 60 + +get('minute') };
};
const toMin = (hhmm: string) => { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m; };
const openByTable = (hours: Hours, d: Date) => {
  const { dow, minutes } = parts(d);
  return (hours[String(dow)] ?? []).some(([a, b]) => minutes >= toMin(a) && minutes < toMin(b));
};

// Three weeks: ordinary winter time, the week clocks go forward (Mar 8 2026), and the week they go back (Nov 1 2026).
const WEEKS = ['2026-11-16', '2026-03-08', '2026-11-01'];
const quarterHours = WEEKS.flatMap((start) => {
  const t0 = Date.parse(`${start}T00:00:00Z`);
  return Array.from({ length: 8 * 96 }, (_, i) => t0 + i * 15 * 60_000);
});

describe('open or closed, every quarter hour of three weeks', () => {
  it.each(quarterHours)('at %i', (ms) => {
    const d = new Date(ms);
    expect(isOpen(NORTH_STAR_HOURS, d)).toBe(openByTable(NORTH_STAR_HOURS, d));
  });
});

// Every hour of every day of 2026, skipping the one hour that does not exist when clocks go forward.
const wallClock: [number, number, number, number][] = [];
for (let day = 0; day < 365; day++) {
  const base = new Date(Date.UTC(2026, 0, 1 + day));
  for (let h = 0; h < 24; h++) {
    if (base.toISOString().startsWith('2026-03-08') && h === 2) continue; // 2 AM does not exist when clocks go forward
    wallClock.push([base.getUTCFullYear(), base.getUTCMonth() + 1, base.getUTCDate(), h]);
  }
}
describe('Cleveland clock time to a real moment, and back', () => {
  it.each(wallClock)('%i-%i-%i at hour %i', (y, m, d, h) => {
    const at = clevelandToUtc(y, m, d, h, 0);
    expect(localHour(at)).toBe(h);
    expect(localDateKey(at)).toBe(`${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`);
  });
});

describe('a day is 23, 24 or 25 hours long, never anything else', () => {
  const days = Array.from({ length: 365 }, (_, i) => new Date(Date.UTC(2026, 0, 1 + i)));
  it.each(days.map((d) => [d.toISOString().slice(0, 10), d] as const))('%s', (_label, d) => {
    const next = new Date(d.getTime() + 86_400_000);
    const length = clevelandToUtc(next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate(), 0, 0).getTime()
      - clevelandToUtc(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), 0, 0).getTime();
    expect([23, 24, 25]).toContain(length / 3_600_000);
  });
});

const pick = rng(20261204);
const randomTimes = Array.from({ length: 500 }, () => Date.UTC(2026, 9, 1) + Math.floor(pick() * 120 * 86_400_000));

describe('the next window of staffed time', () => {
  it.each(randomTimes)('from %i', (ms) => {
    const now = new Date(ms);
    const w = nextWindow(NORTH_STAR_HOURS, now);
    expect(w).not.toBeNull();
    expect(w!.end.getTime()).toBeGreaterThan(now.getTime());
    expect(w!.start.getTime()).toBeLessThan(w!.end.getTime());
    expect(w!.openNow).toBe(w!.start.getTime() <= now.getTime());
    expect(isOpen(NORTH_STAR_HOURS, now)).toBe(w!.openNow);
    // Open and close are on the table.
    expect(openByTable(NORTH_STAR_HOURS, new Date(w!.start.getTime()))).toBe(true);
    expect(openByTable(NORTH_STAR_HOURS, new Date(w!.end.getTime()))).toBe(false);
  });
});

const spans = Array.from({ length: 300 }, () => {
  const a = Date.UTC(2026, 9, 1) + Math.floor(pick() * 90 * 86_400_000);
  const b = a + Math.floor(pick() * 5 * 86_400_000);
  const c = b + Math.floor(pick() * 5 * 86_400_000);
  return [a, b, c] as const;
});

describe('staffed time between two moments', () => {
  it.each(spans)('a=%i b=%i c=%i', (a, b, c) => {
    const [A, B, C] = [new Date(a), new Date(b), new Date(c)];
    const whole = staffedMsBetween(NORTH_STAR_HOURS, A, C);
    expect(whole).toBeGreaterThanOrEqual(0);
    expect(whole).toBeLessThanOrEqual(c - a);
    expect(staffedMsBetween(NORTH_STAR_HOURS, A, B) + staffedMsBetween(NORTH_STAR_HOURS, B, C)).toBe(whole);
    expect(staffedMsBetween(NORTH_STAR_HOURS, A, A)).toBe(0);
  });
  it.each(spans)('with no hours at all, nothing counts (%i)', (a, b) => {
    expect(staffedMsBetween({}, new Date(a), new Date(b))).toBe(0);
    expect(isOpen({}, new Date(a))).toBe(false);
  });
  it.each([0, 1, 2, 3, 4, 5, 6].map((n) => [n] as const))('an always-open day %i is counted in full', (n) => {
    const hours: Hours = { [String(n)]: [['00:00', '23:59']] };
    const t0 = Date.parse('2026-11-16T12:00:00Z');
    const day = new Date(t0 + ((n - new Date(t0).getUTCDay() + 7) % 7) * 86_400_000);
    const start = clevelandToUtc(day.getUTCFullYear(), day.getUTCMonth() + 1, day.getUTCDate(), 0, 0);
    const end = new Date(start.getTime() + 24 * 3_600_000);
    expect(staffedMsBetween(hours, start, end)).toBeGreaterThan(23 * 3_600_000);
  });
});
