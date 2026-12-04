// The signed links people are texted and emailed: they must work for the right person, and for nobody else.
import { describe, expect, it } from 'vitest';
import { makeEmailToken } from '@/server/email';
import { PLAN_LINK_DAYS, makePlanToken, readPlanToken } from '@/server/plan-token';
import { rng } from './random';

const SECRET = 'a-long-test-secret-that-is-not-real';
const T0 = Date.parse('2026-11-23T18:00:00Z');
const ctxAt = (ms: number, secret = SECRET) => ({ now: () => new Date(ms), secret });
const DAY = 86_400_000;
const ids = Array.from({ length: 250 }, (_, i) => i + 1);

describe('a plan link works for the person it was made for', () => {
  it.each(ids.map((i) => [i] as const))('person %i', (id) => {
    expect(readPlanToken(ctxAt(T0), makePlanToken(ctxAt(T0), id))).toBe(id);
  });
  it.each([1, 99, 2_147_483_647].map((i) => [i] as const))('large id %i', (id) => {
    expect(readPlanToken(ctxAt(T0), makePlanToken(ctxAt(T0), id))).toBe(id);
  });
});

describe('a plan link expires after exactly 14 days', () => {
  const pick = rng(5);
  const starts = Array.from({ length: 60 }, () => T0 + Math.floor(pick() * 300 * DAY));
  it.each(starts.map((s) => [s] as const))('made at %i', (start) => {
    const token = makePlanToken(ctxAt(start), 7);
    expect(PLAN_LINK_DAYS).toBe(14);
    expect(readPlanToken(ctxAt(start + 14 * DAY - 1), token)).toBe(7);
    expect(readPlanToken(ctxAt(start + 14 * DAY + 1), token)).toBeNull();
    expect(readPlanToken(ctxAt(start + 30 * DAY), token)).toBeNull();
  });
});

describe('a plan link that has been changed is refused', () => {
  const sample = ids.filter((i) => i % 2 === 1).slice(0, 100);
  const flip = (s: string, at: number) => s.slice(0, at) + (s[at] === 'A' ? 'B' : 'A') + s.slice(at + 1);
  it.each(sample.flatMap((id) => ['first', 'middle', 'last'].map((where) => [id, where] as const)))('person %i, signature %s character', (id, where) => {
    const token = makePlanToken(ctxAt(T0), id);
    const [data, mac] = token.split('.');
    const pos = where === 'first' ? 0 : where === 'middle' ? Math.floor(mac.length / 2) : mac.length - 1;
    expect(readPlanToken(ctxAt(T0), `${data}.${flip(mac, pos)}`)).toBeNull();
  });
  it.each(sample.map((i) => [i] as const))('person %i: someone else\'s id with this signature', (id) => {
    const [, mac] = makePlanToken(ctxAt(T0), id).split('.');
    const [otherData] = makePlanToken(ctxAt(T0), id + 1).split('.');
    expect(readPlanToken(ctxAt(T0), `${otherData}.${mac}`)).toBeNull();
  });
  it.each(sample.map((i) => [i] as const))('person %i: made with a different secret', (id) => {
    expect(readPlanToken(ctxAt(T0), makePlanToken(ctxAt(T0, 'another-secret'), id))).toBeNull();
  });
  const garbage = ['', '.', '..', 'abc', 'abc.', '.abc', 'a.b.c', 'null', 'undefined', '0.0', ' ', '   .   ', 'MS4x.', '{}', '[]', '<script>', '../../etc/passwd', 'a'.repeat(5000)];
  it.each(garbage.map((g) => [g.slice(0, 40)] as const))('nonsense %j', (g) => {
    expect(readPlanToken(ctxAt(T0), g)).toBeNull();
  });
  it.each([null, undefined, 5, {}, []].map((g) => [JSON.stringify(g) ?? 'undefined', g] as const))('not text at all: %s', (_l, g) => {
    expect(readPlanToken(ctxAt(T0), g as unknown as string)).toBeNull();
  });
});

describe('an email link is tied to the address it was sent to', () => {
  const addresses = ['a@x.test', 'b@x.test', 'first.last@example.org', 'USER@X.TEST', 'user+tag@x.test'];
  it.each(ids.slice(0, 60).flatMap((i) => addresses.map((a) => [i, a] as const)))('person %i at %s', (id, email) => {
    const one = makeEmailToken(ctxAt(T0), { id, email });
    expect(makeEmailToken(ctxAt(T0), { id, email })).toBe(one); // the same every time
    const other = makeEmailToken(ctxAt(T0), { id, email: `x${email}` });
    expect(other.split('.')[1]).not.toBe(one.split('.')[1]); // a different address gives a different signature
    expect(one.split('.')).toHaveLength(2);
  });
  it.each(ids.slice(0, 60).map((i) => [i] as const))('person %i: a different secret gives a different link', (id) => {
    expect(makeEmailToken(ctxAt(T0, 'x'), { id, email: 'a@x.test' })).not.toBe(makeEmailToken(ctxAt(T0), { id, email: 'a@x.test' }));
  });
});
