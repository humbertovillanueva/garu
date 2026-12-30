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
