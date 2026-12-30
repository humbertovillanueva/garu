/**
 * A five-field cron expression checked before it is previewed or saved. The scheduler (croner) refuses nonsense
 * too, but a form should say which field is wrong before the server does, and a preview must never turn
 * "99 99 * * *" into "Daily 4:39 AM" by rolling the clock over.
 */
export type CronField = "minute" | "hour" | "day" | "month" | "weekday";
const FIELDS: { name: CronField; min: number; max: number; names?: Record<string, number> }[] = [
  { name: "minute", min: 0, max: 59 },
  { name: "hour", min: 0, max: 23 },
  { name: "day", min: 1, max: 31 },
  { name: "month", min: 1, max: 12, names: { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 } },
  // 7 is Sunday too, as croner takes it.
  { name: "weekday", min: 0, max: 7, names: { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 } },
];

export type CronCheck = { ok: true } | { ok: false; field: CronField | "count"; reason: "count" | "range" | "step" | "syntax"; value: string };

/** Why the expression is wrong, or ok. Accepts a star, a star with a step, a value, a range, a range or value with a step, lists of those, and month or weekday names. */
export function checkCron(text: string): CronCheck {
  const parts = text.trim().split(/\s+/).filter(Boolean);
  // The scheduler also takes the nicknames and a leading seconds field; a schedule it runs is never called wrong here.
  if (parts.length === 1 && /^@(yearly|annually|monthly|weekly|daily|hourly)$/i.test(parts[0]!)) return { ok: true };
  if (parts.length === 6) { const sec = parts.shift()!; if (!/^(\*|\*\/[1-9]\d*|[0-5]?\d(-[0-5]?\d)?(\/[1-9]\d*)?)$/.test(sec)) return { ok: false, field: "minute", reason: "syntax", value: sec }; }
  if (parts.length !== 5) return { ok: false, field: "count", reason: "count", value: String(parts.length) };
  for (let i = 0; i < 5; i++) {
    const f = FIELDS[i]!;
    const field = parts[i]!;
    for (const item of field.split(",")) {
      const [range, step, extra] = item.split("/");
      if (extra !== undefined || range === undefined || range === "") return { ok: false, field: f.name, reason: "syntax", value: item };
      if (step !== undefined) { if (!/^\d+$/.test(step) || Number(step) < 1) return { ok: false, field: f.name, reason: "step", value: item }; }
      if (range === "*") continue;
      const value = (s: string): number | null => { if (/^\d+$/.test(s)) return Number(s); const n = f.names?.[s.toLowerCase()]; return n === undefined ? null : n; };
      const [lo, hi, more] = range.split("-");
      if (more !== undefined || lo === undefined) return { ok: false, field: f.name, reason: "syntax", value: item };
      const a = value(lo);
      if (a === null) return { ok: false, field: f.name, reason: "syntax", value: item };
      if (a < f.min || a > f.max) return { ok: false, field: f.name, reason: "range", value: item };
      if (hi !== undefined) {
        const b = value(hi);
        if (b === null) return { ok: false, field: f.name, reason: "syntax", value: item };
        if (b < f.min || b > f.max || b < a) return { ok: false, field: f.name, reason: "range", value: item };
      }
    }
  }
  return { ok: true };
}

/** The allowed range of a field, for the sentence that names it. */
export const cronRange = (field: CronField): string => { const f = FIELDS.find((x) => x.name === field)!; return `${f.min}–${f.max}`; };

/** Does a five-field value list ("1-5", a star with a step, "8,13", "*") cover n? Names are resolved to numbers here. */
function covers(field: string, n: number, min: number, max: number, names?: Record<string, number>): boolean {
  const num = (s: string) => { const k = s.toLowerCase(); return names && k in names ? names[k]! : Number(s); };
  for (const item of field.split(",")) {
    const [range = "", stepS] = item.split("/");
    const step = stepS ? Number(stepS) : 1;
    let lo: number, hi: number;
    if (range === "*") { lo = min; hi = max; }
    else if (range.includes("-")) { const [a, b] = range.split("-"); lo = num(a!); hi = num(b!); }
    else { lo = hi = num(range); if (stepS) hi = max; }
    if (n < lo || n > hi) continue;
    if ((n - lo) % step === 0) return true;
  }
  return false;
}

/**
 * The next `count` times a five-field cron fires after `from`, on this clock, minute by minute (a week of minutes
 * at most, then it gives up: a schedule that fires less often than weekly is previewed by the server's words instead).
 * Sunday is 0 or 7. Only for a preview under a picker: the scheduler itself decides when a run happens.
 */
export function nextFires(cron: string, count: number, from: Date = new Date()): Date[] {
  if (!checkCron(cron).ok) return [];
  let parts = cron.trim().split(/\s+/);
  if (parts.length === 1) { const nick: Record<string, string> = { "@hourly": "0 * * * *", "@daily": "0 0 * * *", "@weekly": "0 0 * * 0", "@monthly": "0 0 1 * *", "@yearly": "0 0 1 1 *", "@annually": "0 0 1 1 *" }; parts = (nick[parts[0]!.toLowerCase()] ?? "").split(" "); if (parts.length !== 5) return []; }
  if (parts.length === 6) parts = parts.slice(1);
  const [mi, ho, dom, mon, dow] = parts as [string, string, string, string, string];
  const out: Date[] = [];
  const d = new Date(from); d.setSeconds(0, 0); d.setMinutes(d.getMinutes() + 1);
  for (let i = 0; i < 7 * 24 * 60 && out.length < count; i++, d.setMinutes(d.getMinutes() + 1)) {
    if (!covers(mi, d.getMinutes(), 0, 59)) continue;
    if (!covers(ho, d.getHours(), 0, 23)) continue;
    if (!covers(mon, d.getMonth() + 1, 1, 12, FIELDS[3]!.names)) continue;
    const wd = d.getDay();
    const dayOk = covers(dom, d.getDate(), 1, 31);
    const weekOk = covers(dow, wd, 0, 7, FIELDS[4]!.names) || (wd === 0 && covers(dow, 7, 0, 7, FIELDS[4]!.names));
    // Like cron: when both day fields are restricted, either one matching is enough.
    const ok = dom === "*" ? weekOk : dow === "*" ? dayOk : dayOk || weekOk;
    if (!ok) continue;
    out.push(new Date(d));
  }
  return out;
}
