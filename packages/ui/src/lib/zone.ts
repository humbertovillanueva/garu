import { checkCron } from "./cron";

/**
 * A schedule is written in the zone of the computer that runs it; the page may be read elsewhere. These say which zone
 * a wall-clock word belongs to, and whether a schedule's times need seconds to tell apart.
 */

/** "America/Denver" → "Denver", "America/Argentina/Buenos_Aires" → "Buenos Aires", "UTC" → "UTC". */
export function zoneWords(tz: string): string {
  const last = tz.split("/").pop() ?? tz;
  return last.replace(/_/g, " ");
}

/** True when the viewer's zone and the scheduler's differ, both known. */
export function elsewhere(deviceTz: string, schedulerTz: string): boolean {
  return Boolean(deviceTz) && Boolean(schedulerTz) && deviceTz !== schedulerTz;
}

/** Do these schedules fire at a second other than :00? Then two runs can share a minute, and their labels need seconds. A text that is not a schedule does not count. */
export function needsSeconds(crons: string[]): boolean {
  return crons.some((c) => {
    const parts = c.trim().split(/\s+/);
    return parts.length === 6 && parts[0] !== "0" && checkCron(c).ok;
  });
}

/** "9:30:30 PM" in the given locale: the clock of a label that needs seconds (format.ts puts the day in front of it). */
export function secondsClock(d: Date, locale?: string): string {
  return d.toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit", second: "2-digit" });
}

/*
 * A moment named on one clock, kept as an instant. "Tomorrow at 5 PM" in a sentence means 5 PM on the computer Garu
 * runs on, whichever zone the phone or browser reading the page is in. Nothing below touches the device's local time:
 * every wall-clock reading goes through Intl with the zone named.
 */

export interface Wall { year: number; month: number; day: number; hour: number; minute: number }

const fmt = new Map<string, Intl.DateTimeFormat>();
function formatter(zone: string): Intl.DateTimeFormat {
  let f = fmt.get(zone);
  if (!f) { f = new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric" }); fmt.set(zone, f); }
  return f;
}
/** True for a zone name Intl knows ("America/Denver"); false for "" or a typo. */
export function knownZone(zone: string): boolean {
  try { formatter(zone); return true; } catch { return false; }
}
/** The zone this device is in. */
export const deviceZone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone;

/** What `zone`'s wall clock reads at `at`. */
export function wallClock(at: Date, zone: string): Wall {
  const parts = Object.fromEntries(formatter(zone).formatToParts(at).filter((p) => p.type !== "literal").map((p) => [p.type, Number(p.value)]));
  return { year: parts.year!, month: parts.month!, day: parts.day!, hour: parts.hour! % 24, minute: parts.minute! };
}

/**
 * The instant at which `zone`'s wall clock reads `w`. Over a daylight-saving edge the clock is read back twice so the
 * result lands on the hour named; an hour the clock skips that day lands an hour later, as the clock itself does.
 */
export function instantIn(w: Wall, zone: string): Date {
  const want = Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute);
  let guess = want;
  for (let i = 0; i < 2; i++) {
    const g = wallClock(new Date(guess), zone);
    guess += want - Date.UTC(g.year, g.month - 1, g.day, g.hour, g.minute);
  }
  const g = wallClock(new Date(guess), zone);
  if (g.hour * 60 + g.minute !== w.hour * 60 + w.minute) guess += 3_600_000; // the skipped hour: the clock jumps forward, so does the moment
  return new Date(guess);
}
/** The instant at which `zone`'s wall clock reads `day` (today or tomorrow by that zone's calendar at `now`) at `time` ("17:00"). */
export function momentIn(day: "today" | "tomorrow", time: string, zone: string, now: Date): Date {
  const [h = 0, m = 0] = time.split(":").map(Number);
  const w = wallClock(now, zone);
  return instantIn({ year: w.year, month: w.month, day: w.day + (day === "tomorrow" ? 1 : 0), hour: h, minute: m }, zone);
}
/** The calendar day ("2026-12-24") an instant falls on in `zone`: the day the kernel files a run under, whichever zone the reader is in. */
export function dayIn(at: string | Date, zone: string): string {
  const w = wallClock(new Date(at), zone);
  return `${w.year}-${String(w.month).padStart(2, "0")}-${String(w.day).padStart(2, "0")}`;
}
/** The last `n` calendar days in `zone`, oldest first, ending on the day `now` falls on there. Calendar steps, not 24-hour ones: a step over a daylight-saving change never lands on the wrong day. */
export function lastDays(n: number, zone: string, now: Date = new Date()): string[] {
  const [y, m, d] = dayIn(now, zone).split("-").map(Number) as [number, number, number];
  const out: string[] = [];
  for (let i = n - 1; i >= 0; i--) out.push(new Date(Date.UTC(y, m - 1, d - i)).toISOString().slice(0, 10));
  return out;
}
/** A datetime-local field's value ("2027-01-15T17:00") as a wall clock, or null when it isn't one. */
export function parseLocal(value: string): Wall | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(value.trim());
  return m ? { year: +m[1]!, month: +m[2]!, day: +m[3]!, hour: +m[4]!, minute: +m[5]! } : null;
}

/** "Thu, Jan 1, 5:00 PM": the full day and time on `zone`'s clock, in the reader's language. The whole date, so a one-time Routine is confirmed on what it really says. */
export function momentWords(at: Date, zone: string, locale?: string): string {
  return at.toLocaleString(locale, { timeZone: zone, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}
