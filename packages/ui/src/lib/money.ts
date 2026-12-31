/**
 * Money for the Settings and Cost pages. A headline amount has two decimals from a cent up and only the digits it
 * needs under a cent ("$0.004", "$0.0017"); a detail (the daily table, the model list) keeps four decimals; a positive
 * amount is never shown as zero. A run on a model with no price list is said in words by the caller, never as $0.
 * The other screens keep `usd()` until their own precision needs are reviewed.
 */
const trim = (s: string): string => s.replace(/(\.\d*?[1-9])0+$/, "$1").replace(/\.0+$/, "");

export function money(n: number, opts: { detail?: boolean } = {}): string {
  if (!Number.isFinite(n) || n <= 0) return "$0.00";
  if (n < 0.00005) return "< $0.0001";
  if (opts.detail) return `$${n.toFixed(4)}`;
  return n >= 0.01 ? `$${n.toFixed(2)}` : `$${trim(n.toFixed(4))}`;
}
/** A gridline's label: two significant digits, so three lines never read the same. */
export function gridMoney(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return "$0";
  return `$${trim(Number(n.toPrecision(2)).toFixed(4))}`;
}
/** An average under a cent, as cents with one decimal ("0.2"), whole cents from ten up ("12"). */
export function centsWord(n: number): string {
  const c = n * 100;
  return c >= 10 ? String(Math.round(c)) : c.toFixed(1);
}
