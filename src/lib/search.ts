// Search for the staff lists. It runs in the browser, so names and phone numbers never go into a web address.

const digits = (s: string) => s.replace(/\D/g, '');

/** True when `text` matches what was typed: by words, or by any three or more digits of a phone number. */
export function matches(text: string, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  if (text.toLowerCase().includes(q)) return true;
  // Only treat the query as a phone number when it looks like one, so "2 in a row" does not match every number.
  return /^[\d\s()+.-]+$/.test(q) && digits(q).length >= 3 && digits(text).includes(digits(q));
}
