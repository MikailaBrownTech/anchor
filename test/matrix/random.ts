/** A small repeatable random number generator, so generated test cases are the same on every run. */
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const digits = (next: () => number, n: number) => Array.from({ length: n }, () => Math.floor(next() * 10)).join('');

/** A made-up US number: area code and exchange never start with 0 or 1. */
export function usNumber(next: () => number): string {
  const d = (min: number) => min + Math.floor(next() * (10 - min));
  return `${d(2)}${digits(next, 2)}${d(2)}${digits(next, 6)}`;
}
