import { describe, it, expect } from 'vitest';
import { makePlanToken, readPlanToken } from '@/server/plan-token';

const at = (ms: number) => ({ now: () => new Date(ms), secret: 'secret-a' });
const T0 = Date.parse('2026-11-23T15:00:00Z');

describe('plan token', () => {
  it('round-trips the person id', () => {
    expect(readPlanToken(at(T0), makePlanToken(at(T0), 42))).toBe(42);
  });
  it('rejects a tampered token and junk', () => {
    const tok = makePlanToken(at(T0), 42);
    expect(readPlanToken(at(T0), tok.slice(0, -2) + 'xx')).toBeNull();
    expect(readPlanToken(at(T0), 'junk')).toBeNull();
    expect(readPlanToken(at(T0), '')).toBeNull();
  });
  it('rejects a token signed with a different secret', () => {
    const tok = makePlanToken({ now: () => new Date(T0), secret: 'secret-b' }, 42);
    expect(readPlanToken(at(T0), tok)).toBeNull();
  });
  it('expires after 14 days', () => {
    const tok = makePlanToken(at(T0), 42);
    expect(readPlanToken(at(T0 + 13 * 86_400_000), tok)).toBe(42);
    expect(readPlanToken(at(T0 + 15 * 86_400_000), tok)).toBeNull();
  });
});
