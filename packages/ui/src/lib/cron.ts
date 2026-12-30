/**
 * A five-field cron expression checked before it is previewed or saved. The scheduler (croner) refuses nonsense
 * too, but a form should say which field is wrong before the server does, and a preview must never turn
 * "99 99 * * *" into "Daily 4:39 AM" by rolling the clock over.
 */
import { Cron } from "croner";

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

/**
 * The next `count` times a cron fires after `from`, decided by the scheduler's own library (croner), so the picker's
 * preview reads a pattern exactly as the runtime does: the same six-field seconds, day-of-month and weekday rules, in
 * `tz`, the zone of the computer that runs the schedule (this device's zone when none is given). The dates are
 * instants: formatted for the viewer, they read right in any zone. A pattern that does not parse gives nothing; one
 * with fewer than `count` times ahead gives the ones it has.
 */
export function nextFires(cron: string, count: number, from: Date = new Date(), tz?: string): Date[] {
  if (!checkCron(cron).ok) return [];
  let job: Cron | null = null;
  try { job = new Cron(cron.trim(), { paused: true, ...(tz ? { timezone: tz } : {}) }); return job.nextRuns(count, from); }
  catch { return []; }
  finally { job?.stop(); }
}
