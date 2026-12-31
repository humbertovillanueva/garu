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
/** Two significant digits of a positive amount, as many decimals as that takes and never fewer than two: "0.50", "0.025", "0.00003". */
function twoSignificant(n: number): string {
  const s = Number(n.toPrecision(2));
  const decimals = Math.max(2, -Math.floor(Math.log10(s)) + 1);
  return s.toFixed(decimals).replace(/(\.\d\d\d*?[1-9])0+$/, "$1").replace(/(\.\d\d)0+$/, "$1");
}
/** A gridline's label: two significant digits, so three lines never read the same and a small amount never reads as $0. */
export function gridMoney(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return "$0";
  return `$${twoSignificant(n)}`;
}
/** An average in cents: whole cents from ten up ("12"), one decimal from a tenth ("0.4"), two under that ("0.02"), and "< 0.01" below a hundredth of a cent; never "0.0" for a positive amount. */
export function centsWord(n: number): string {
  const c = n * 100;
  if (c <= 0) return "0";
  if (c >= 10) return String(Math.round(c));
  if (c >= 0.1) return c.toFixed(1);
  if (c >= 0.01) return c.toFixed(2);
  return "< 0.01";
}
