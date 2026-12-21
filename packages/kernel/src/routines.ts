/**
 * Routines: a scheduled message to an agent, made from the page or the phone without touching its
 * Garufile. "Every Friday at 5, tell Tomay to write the week's summary." "Tomorrow at 7, ask Rook to
 * check the repo." Each one is a small JSON file under .garu/routines/; the control room (and `garu up`)
 * checks them every half minute and starts the agent with the message as the run's input, trigger
 * `routine:<id>`. A repeating one rides a cron; a one-off has a time and deletes itself once it ran.
 * A fire missed while the computer slept still goes, once, inside the same window a cron's catch-up has.
 */
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { assertValidCron, lastDue, LATE_FIRE_MS } from "./scheduler.js";

export interface Routine {
  id: string;
  agent: string;
  /** What the agent is told, in the owner's words. */
  message: string;
  /** Repeating: a cron pattern, this computer's time zone. */
  cron?: string;
  /** Once: when, ISO. */
  at?: string;
  createdAt: string;
  paused?: boolean;
  /** The last fire, and the run it started. */
  lastRunAt?: string;
  lastRunId?: string;
  /** A one-off whose time passed by more than the catch-up window while nothing could run it: left in the list, never fired. */
  missed?: boolean;
}

export const MAX_ROUTINE_MESSAGE = 8000;
/** How far back a missed fire still counts, like a cron's catch-up. */
export const ROUTINE_WINDOW_MS = 6 * 3600_000;

export type RoutineInput = { agent: string; message: string; cron?: string; at?: string };

/** Checks the shape a routine must have; throws a readable sentence. */
export function checkRoutine(r: RoutineInput, now = new Date()): void {
  if (!/^[a-z][a-z0-9-]*$/.test(r.agent)) throw new Error("agent must be a name: lowercase letters, digits and hyphens");
  const m = r.message.trim();
  if (!m) throw new Error("say what to tell the agent");
  if (m.length > MAX_ROUTINE_MESSAGE) throw new Error(`the message is too long (${MAX_ROUTINE_MESSAGE} characters at most)`);
  if ((r.cron ? 1 : 0) + (r.at ? 1 : 0) !== 1) throw new Error("a routine is either repeating (cron) or once (at), not both and not neither");
  if (r.cron) assertValidCron(r.cron);
  if (r.at) {
    const t = Date.parse(r.at);
    if (Number.isNaN(t)) throw new Error(`"${r.at}" is not a time`);
    if (t < now.getTime() - 60_000) throw new Error("that time has already passed");
  }
}

/** When it fires next: null when paused, or a one-off that already ran or was missed. */
export function nextFire(r: Routine, now = new Date()): Date | null {
  if (r.paused || r.missed) return null;
  if (r.at) return r.lastRunAt ? null : new Date(r.at);
  if (r.cron) {
    // The next due after now, walked from now: lastDue looks back, so look forward with a far horizon.
    const far = new Date(now.getTime() + 400 * 86_400_000);
    const all = lastDueAll(r.cron, now, far);
    return all;
  }
  return null;
}

/** The first time the pattern is due after `now` (within `until`); null when never. */
function lastDueAll(cron: string, now: Date, until: Date): Date | null {
  // lastDue(pattern, until, now) walks forward from now and returns the last due before until; we want the first.
  // Step: ask for the last due within one minute after now, then two, doubling, until one appears.
  let span = 60_000;
  while (span <= until.getTime() - now.getTime()) {
    const d = lastDue(cron, new Date(now.getTime() + span), now);
    if (d) {
      // d is the last due inside (now, now+span]; walk back to the first by shrinking from now.
      let first = d;
      for (;;) {
        const earlier = lastDue(cron, new Date(first.getTime() - 1), now);
        if (!earlier) break;
        first = earlier;
      }
      return first;
    }
    span *= 2;
  }
  return null;
}

/**
 * What is due now: a repeating one whose cron came due since it last ran (inside the window), a one-off whose
 * time has come (inside the window). A one-off older than the window is marked missed instead of fired.
 */
export function dueRoutines(list: readonly Routine[], now = new Date(), windowMs = ROUTINE_WINDOW_MS): { routine: Routine; dueAt: Date }[] {
  const out: { routine: Routine; dueAt: Date }[] = [];
  const since = new Date(now.getTime() - windowMs);
  for (const r of list) {
    if (r.paused || r.missed) continue;
    if (r.at) {
      if (r.lastRunAt) continue;
      const at = new Date(r.at);
      if (at.getTime() > now.getTime()) continue;
      if (at.getTime() >= since.getTime()) out.push({ routine: r, dueAt: at });
      continue;
    }
    if (r.cron) {
      // Fires before it existed, or before its last run, don't count.
      const floor = new Date(Math.max(since.getTime(), Date.parse(r.createdAt), r.lastRunAt ? Date.parse(r.lastRunAt) : 0));
      const due = lastDue(r.cron, now, floor);
      if (due) out.push({ routine: r, dueAt: due });
    }
  }
  return out;
}

/** A one-off whose time passed by more than the window with nothing to run it. */
export function missedRoutines(list: readonly Routine[], now = new Date(), windowMs = ROUTINE_WINDOW_MS): Routine[] {
  return list.filter((r) => r.at && !r.lastRunAt && !r.missed && Date.parse(r.at) < now.getTime() - windowMs);
}

const newId = () => `r${randomBytes(4).toString("hex")}`;

export class RoutineStore {
  constructor(readonly root: string) {}

  list(): Routine[] {
    if (!existsSync(this.root)) return [];
    const out: Routine[] = [];
    for (const f of readdirSync(this.root)) {
      if (!f.endsWith(".json")) continue;
      try { out.push(JSON.parse(readFileSync(join(this.root, f), "utf8")) as Routine); } catch { /* a file that can't be read is left alone */ }
    }
    return out.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
  }

  get(id: string): Routine | null {
    const p = this.path(id);
    if (!p || !existsSync(p)) return null;
    try { return JSON.parse(readFileSync(p, "utf8")) as Routine; } catch { return null; }
  }

  add(input: RoutineInput, now = new Date()): Routine {
    checkRoutine(input, now);
    const r: Routine = { id: newId(), agent: input.agent, message: input.message.trim(), ...(input.cron ? { cron: input.cron.trim() } : {}), ...(input.at ? { at: new Date(input.at).toISOString() } : {}), createdAt: now.toISOString() };
    this.write(r);
    return r;
  }

  /** Change the words, the time or the pause; the id and the history stay. */
  update(id: string, patch: Partial<Pick<Routine, "message" | "cron" | "at" | "paused">>, now = new Date()): Routine {
    const r = this.get(id);
    if (!r) throw new Error(`no routine ${id}`);
    const next: Routine = { ...r };
    if (patch.message !== undefined) next.message = patch.message.trim();
    if (patch.paused !== undefined) { if (patch.paused) next.paused = true; else delete next.paused; }
    if (patch.cron !== undefined || patch.at !== undefined) {
      delete next.cron; delete next.at; delete next.missed;
      if (patch.cron) next.cron = patch.cron.trim();
      if (patch.at) next.at = new Date(patch.at).toISOString();
      // A new time is a new appointment: a one-off that ran may run again at the new time.
      if (patch.at) { delete next.lastRunAt; delete next.lastRunId; }
    }
    checkRoutine(next, now);
    this.write(next);
    return next;
  }

  remove(id: string): boolean {
    const p = this.path(id);
    if (!p || !existsSync(p)) return false;
    unlinkSync(p);
    return true;
  }

  /** It fired: remember when and which run; a one-off is done and goes. */
  fired(id: string, runId: string, at = new Date()): void {
    const r = this.get(id);
    if (!r) return;
    if (r.at) { this.remove(id); return; }
    this.write({ ...r, lastRunAt: at.toISOString(), lastRunId: runId });
  }

  /** Mark one-offs that were missed by more than the window, so they are shown as such and never fired late. */
  markMissed(now = new Date(), windowMs = ROUTINE_WINDOW_MS): Routine[] {
    const missed = missedRoutines(this.list(), now, windowMs);
    for (const r of missed) this.write({ ...r, missed: true });
    return missed;
  }

  private path(id: string): string | null {
    return /^r[0-9a-f]{8}$/.test(id) ? join(this.root, `${id}.json`) : null;
  }
  private write(r: Routine): void {
    mkdirSync(this.root, { recursive: true });
    writeFileSync(join(this.root, `${r.id}.json`), JSON.stringify(r, null, 2) + "\n");
  }
}

/** The run's input: the owner's words, framed so the model knows where they came from. */
export function routineInput(r: Routine): string {
  return `A routine of your owner's says:\n\n${r.message}\n\nCarry it out now, with your standing instructions in mind.`;
}

export type RoutineEvent =
  | { type: "fire"; routine: Routine; dueAt: Date; late: boolean }
  | { type: "skip.busy"; routine: Routine }
  | { type: "skip.gone"; routine: Routine }
  | { type: "missed"; routine: Routine }
  | { type: "done"; routine: Routine; runId: string }
  | { type: "failed"; routine: Routine; error: string };

export interface RoutineTickerOptions {
  store: RoutineStore;
  /** Whether this agent exists here (its Garufile is discovered). */
  hasAgent: (name: string) => boolean;
  /** A run of the agent is going already: the routine waits for the next check. */
  isBusy: (name: string) => boolean;
  /** Start the run: the agent, the routine, and when it was due if the fire is late, as a cron's catch-up says. Resolves with the run's id. */
  run: (routine: Routine, input: string, dueAt?: Date) => Promise<{ runId: string }>;
  onEvent?: (e: RoutineEvent) => void;
  now?: () => Date;
  /** How often to check; 0 means only when check() is called (tests). Default 30 s. */
  everyMs?: number;
}

/**
 * Every half minute: the routines due now go, one run each, recorded as fired first so a long run is not
 * started twice; a one-off missed by more than the window is marked instead. Nothing here throws out.
 */
export class RoutineTicker {
  private timer: NodeJS.Timeout | undefined;
  private readonly firing = new Set<string>();
  constructor(private readonly opts: RoutineTickerOptions) {}

  start(): void {
    this.check();
    const every = this.opts.everyMs ?? 30_000;
    if (every > 0) { this.timer = setInterval(() => this.check(), every); this.timer.unref?.(); }
  }
  stop(): void { if (this.timer) clearInterval(this.timer); }

  /** One pass. Returns how many fired. */
  check(): number {
    const now = (this.opts.now ?? (() => new Date()))();
    let fired = 0;
    try {
      for (const r of this.opts.store.markMissed(now)) this.emit({ type: "missed", routine: r });
      for (const { routine: r, dueAt } of dueRoutines(this.opts.store.list(), now)) {
        if (this.firing.has(r.id)) continue;
        if (!this.opts.hasAgent(r.agent)) { this.emit({ type: "skip.gone", routine: r }); continue; }
        if (this.opts.isBusy(r.agent)) { this.emit({ type: "skip.busy", routine: r }); continue; }
        const late = now.getTime() - dueAt.getTime() >= LATE_FIRE_MS;
        this.firing.add(r.id);
        this.opts.store.fired(r.id, "", dueAt);
        this.emit({ type: "fire", routine: r, dueAt, late });
        fired++;
        this.opts.run(r, routineInput(r), late ? dueAt : undefined)
          .then(({ runId }) => { this.note(r.id, runId); this.emit({ type: "done", routine: r, runId }); })
          .catch((e: unknown) => this.emit({ type: "failed", routine: r, error: (e as Error).message }))
          .finally(() => this.firing.delete(r.id));
      }
    } catch (e) {
      this.emit({ type: "failed", routine: { id: "", agent: "", message: "", createdAt: "" }, error: (e as Error).message });
    }
    return fired;
  }

  /** The run's id, once known, on a repeating routine (a one-off is already gone). */
  private note(id: string, runId: string): void {
    const r = this.opts.store.get(id);
    if (r && r.cron) this.opts.store.fired(id, runId, r.lastRunAt ? new Date(r.lastRunAt) : undefined);
  }

  private emit(e: RoutineEvent): void { try { this.opts.onEvent?.(e); } catch { /* a listener's problem */ } }
}
