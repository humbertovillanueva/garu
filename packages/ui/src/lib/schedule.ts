import { checkCron, nextFires } from "./cron";

/**
 * What saving the schedule picker would do to a Garufile, before it is saved. The picker edits the first cron
 * trigger; a file with more (Nudge runs at 9 and again at 11) keeps the others, so "no cron" is not "only when
 * asked" there: it removes one schedule and the agent still runs on the rest. The next run is the soonest across
 * the draft and the kept schedules, which is what the scheduler will do.
 */
export type SchedulePlan =
  /** The draft is the schedule the file already has. */
  | { kind: "same"; next: Date | null }
  /** The file's only schedule goes: the agent runs when asked. */
  | { kind: "manual" }
  /** The first of several schedules goes; the agent keeps the others. */
  | { kind: "remove"; keep: string[]; next: Date | null }
  /** The first schedule is changed, or a file without one gets one; `keep` are the others, if any. */
  | { kind: "replace"; cron: string; keep: string[]; next: Date | null; nextOfThis: Date | null }
  /** The draft does not parse: nothing can be said about it, and the save button is off. */
  | { kind: "invalid"; cron: string };

/** The soonest `count` times across several schedules, read in `tz` (the scheduler's zone); a schedule that does not parse adds none. */
export function nextAcross(crons: string[], count: number, from: Date = new Date(), tz?: string): Date[] {
  return crons.flatMap((c) => nextFires(c, count, from, tz)).sort((x, y) => x.getTime() - y.getTime()).slice(0, count);
}

export function schedulePlan(crons: string[], draft: string, from: Date = new Date(), tz?: string): SchedulePlan {
  const d = draft.trim();
  const first = crons[0] ?? "";
  const keep = crons.slice(1);
  if (d === first) return { kind: "same", next: nextAcross(crons, 1, from, tz)[0] ?? null };
  if (!d) return keep.length ? { kind: "remove", keep, next: nextAcross(keep, 1, from, tz)[0] ?? null } : { kind: "manual" };
  if (!checkCron(d).ok) return { kind: "invalid", cron: d };
  return { kind: "replace", cron: d, keep, next: nextAcross([d, ...keep], 1, from, tz)[0] ?? null, nextOfThis: nextFires(d, 1, from, tz)[0] ?? null };
}
