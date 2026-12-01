import { describe, it, expect } from 'vitest';
import { NORTH_STAR_HOURS as H, isOpen, nextWindow, clevelandToUtc, staffedMsBetween } from '@/lib/hours';

// November 2026 is standard time (UTC-5). Mon Nov 23, 2026.
const est = (iso: string) => new Date(`${iso}-05:00`);

describe('North Star hours', () => {
  it('is open inside each day window and closed outside', () => {
    expect(isOpen(H, est('2026-11-23T11:59:00'))).toBe(false); // Mon opens at noon
    expect(isOpen(H, est('2026-11-23T12:00:00'))).toBe(true);
    expect(isOpen(H, est('2026-11-23T19:59:00'))).toBe(true);
    expect(isOpen(H, est('2026-11-23T20:00:00'))).toBe(false); // closing time is exclusive
    expect(isOpen(H, est('2026-11-24T08:00:00'))).toBe(true); // Tue
    expect(isOpen(H, est('2026-11-25T19:00:00'))).toBe(true); // Wed evening
    expect(isOpen(H, est('2026-11-26T12:59:00'))).toBe(true); // Thu
    expect(isOpen(H, est('2026-11-26T13:00:00'))).toBe(false);
  });

  it('is closed all weekend', () => {
    expect(isOpen(H, est('2026-11-28T10:00:00'))).toBe(false); // Sat
    expect(isOpen(H, est('2026-11-29T10:00:00'))).toBe(false); // Sun
  });

  it('after Friday 4 PM the next opening is Monday noon', () => {
    const w = nextWindow(H, est('2026-11-27T16:30:00'))!;
    expect(w.openNow).toBe(false);
    expect(w.start.toISOString()).toBe(est('2026-11-30T12:00:00').toISOString());
    expect(w.end.toISOString()).toBe(est('2026-11-30T20:00:00').toISOString());
  });

  it('while open, the window end is today\'s closing time', () => {
    const w = nextWindow(H, est('2026-11-25T10:00:00'))!;
    expect(w.openNow).toBe(true);
    expect(w.end.toISOString()).toBe(est('2026-11-25T20:00:00').toISOString());
  });

  it('handles the March clock change: Saturday to Monday noon is 16:00 UTC (EDT)', () => {
    // Clocks spring forward Sun Mar 8, 2026.
    const w = nextWindow(H, new Date('2026-03-07T15:00:00Z'))!;
    expect(w.start.toISOString()).toBe('2026-03-09T16:00:00.000Z');
    expect(clevelandToUtc(2026, 3, 6, 12, 0).toISOString()).toBe('2026-03-06T17:00:00.000Z'); // still EST on Fri
  });

  it('counts only staffed time between two moments', () => {
    const h = 3_600_000;
    // All weekend: nothing counts.
    expect(staffedMsBetween(H, est('2026-11-28T09:00:00'), est('2026-11-29T18:00:00'))).toBe(0);
    // Friday 3:30 PM to Monday 12:30 PM: 30 minutes Friday plus 30 minutes Monday.
    expect(staffedMsBetween(H, est('2026-11-27T15:30:00'), est('2026-11-30T12:30:00'))).toBe(h);
    // Inside one open window.
    expect(staffedMsBetween(H, est('2026-11-25T09:00:00'), est('2026-11-25T11:00:00'))).toBe(2 * h);
    // Starts before opening.
    expect(staffedMsBetween(H, est('2026-11-23T08:00:00'), est('2026-11-23T13:00:00'))).toBe(h);
  });

  it('returns null when an organization has no hours at all', () => {
    expect(nextWindow({}, new Date())).toBeNull();
  });
});
