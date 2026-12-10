import { describe, expect, it } from 'vitest';
import { untilText, whenWithin } from '@/lib/time';

const now = new Date('2026-11-23T18:00:00Z');
const at = (mins: number) => new Date(now.getTime() + mins * 60_000);

describe('time until a visit', () => {
  it.each([
    [1, 'in 1 minute'], [45, 'in 45 minutes'], [60, 'in 1 hour'], [300, 'in 5 hours'], [24 * 60, 'in 1 day'], [48 * 60, 'in 2 days'], [5 * 24 * 60, 'in 5 days'],
  ])('%i minutes ahead reads "%s"', (mins, text) => expect(untilText(at(mins), now)).toBe(text));
  it('says nothing once the time has come', () => {
    expect(untilText(at(0), now)).toBe('');
    expect(untilText(at(-30), now)).toBe('');
    expect(whenWithin(at(-30), now)).not.toContain('(');
  });
  it('puts the wait after the time', () => expect(whenWithin(at(2 * 24 * 60), now)).toMatch(/\(in 2 days\)$/));
});

describe('weekends', () => {
  it('knows Saturday and Sunday in Cleveland', async () => {
    const { isWeekend } = await import('@/lib/hours');
    expect(isWeekend(new Date('2026-11-21T17:00:00Z'))).toBe(true); // Sat
    expect(isWeekend(new Date('2026-11-22T17:00:00Z'))).toBe(true); // Sun
    expect(isWeekend(new Date('2026-11-23T17:00:00Z'))).toBe(false); // Mon
  });
});
