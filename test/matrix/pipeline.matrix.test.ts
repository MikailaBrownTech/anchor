// Generated checks for the release, barrier and referral rules that need no database.
import { describe, expect, it } from 'vitest';
import { BARRIERS, BARRIER_KINDS, BARRIER_STATUSES, MISSED_REASON_TO_BARRIER, isActive } from '@/server/barriers';
import { BEFORE_INTAKE, REFERRAL_ORDER, REFERRAL_STATUSES } from '@/server/referrals';
import { daysBetween } from '@/server/release';

const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

describe('days between two dates', () => {
  // Across both clock changes and a leap-year edge, in both directions.
  const starts = ['2026-01-01', '2026-03-07', '2026-03-08', '2026-10-31', '2026-11-01', '2026-12-31', '2028-02-28'];
  const offsets = Array.from({ length: 121 }, (_, i) => i - 60);
  it.each(starts.flatMap((from) => offsets.map((n) => [from, n] as const)))('from %s by %i', (from, n) => {
    expect(daysBetween(from, addDays(from, n))).toBe(n);
    expect(daysBetween(addDays(from, n), from) === -n).toBe(true); // === so that 0 and -0 agree
  });
  it.each(starts.map((d) => [d] as const))('%s to itself is zero', (d) => { expect(daysBetween(d, d)).toBe(0); });
});

describe('every barrier is described', () => {
  it.each(BARRIER_KINDS.map((k) => [k] as const))('%s has a label and a hint', (k) => {
    expect(BARRIERS[k].label.length).toBeGreaterThan(5);
    expect(BARRIERS[k].hint.length).toBeGreaterThan(10);
  });
  it.each(Object.keys(BARRIER_STATUSES).map((k) => [k] as const))('status %s has a label and is active only when it should be', (k) => {
    expect(BARRIER_STATUSES[k as keyof typeof BARRIER_STATUSES].length).toBeGreaterThan(2);
    expect(isActive(k)).toBe(k === 'open' || k === 'in_progress');
  });
  it.each(Object.entries(MISSED_REASON_TO_BARRIER))('a visit missed for "%s" points at the %s barrier', (_reason, kind) => {
    expect(BARRIER_KINDS).toContain(kind);
  });
  it.each(['bogus', '', 'program full', 'other', 'no ride '].map((r) => [r] as const))('"%s" opens no barrier', (reason) => {
    expect(MISSED_REASON_TO_BARRIER[reason]).toBeUndefined();
  });
});

describe('referral stages', () => {
  it.each(REFERRAL_ORDER.map((k) => [k] as const))('%s has a plain label', (k) => {
    expect(REFERRAL_STATUSES[k].length).toBeGreaterThan(5);
  });
  it('are in the order a referral travels', () => {
    expect(REFERRAL_ORDER.slice(0, 6)).toEqual(['referred', 'accepted', 'waitlisted', 'intake_scheduled', 'intake_attended', 'engaged']);
  });
  it.each(BEFORE_INTAKE.map((k) => [k] as const))('%s is before the intake', (k) => {
    expect(['referred', 'accepted', 'waitlisted']).toContain(k);
    expect(REFERRAL_ORDER.indexOf(k)).toBeLessThan(REFERRAL_ORDER.indexOf('intake_scheduled'));
  });
});
