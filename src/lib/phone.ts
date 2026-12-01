/** 2165550100 -> (216) 555-0100 */
export const fmtPhone = (d: string | null | undefined) =>
  d && d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : (d ?? '');

/** Stores phone numbers as 10 digits. Returns null if the input is not a US number. */
export function normPhone(raw: unknown): string | null {
  let d = String(raw ?? '').replace(/\D/g, '');
  if (d.length === 11 && d[0] === '1') d = d.slice(1);
  return d.length === 10 ? d : null;
}
