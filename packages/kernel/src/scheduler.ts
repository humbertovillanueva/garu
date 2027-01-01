/**
 * Scheduler — what makes an agent "always-on".
 *
 * Loads Garufiles, fires each agent on its cron triggers, and keeps the
 * basic promises: one run of an agent at a time (a slow run never piles up
 * behind itself), every fire and skip is visible, and shutdown waits for
 * in-flight runs instead of killing them mid-tool-call.
 */
import { lookup } from "node:dns/promises";
import { Cron } from "croner";
import type { Garufile } from "./garufile.js";
import type { RunResult } from "./agent.js";

export interface ScheduledAgent {
  garufile: Garufile;
  /** Where it was loaded from; shown in logs. */
  source: string;
}

export type SchedulerEvent =
  | { type: "scheduled"; agent: string; cron: string; nextRun: Date | null }
  | { type: "fire"; agent: string; cron: string; /** The fire came late (the machine slept through its time): when it was due. */ dueAt?: Date }
  | { type: "catch-up"; agent: string; cron: string; missedAt: Date }
  | { type: "skip.overlap"; agent: string; cron: string }
  | { type: "offline"; agent: string; cron: string; /** No network, or the model busy through every retry. */ reason: "network" | "busy" }
  | { type: "run.done"; agent: string; result: RunResult }
  | { type: "run.failed"; agent: string; error: string }
  /** The schedule itself hit an error outside any one run (the catch-up check, say); the service keeps going. */
  | { type: "error"; message: string }
  | { type: "stopping"; inFlight: number }
  | { type: "stopped" };

/**
 * Runs one agent once. Injected so the scheduler can be tested without models or MCP servers.
 * A catch-up also says when the run was due, so the agent knows which day it is working on.
 */
export type Runner = (agent: ScheduledAgent, trigger: string, dueAt?: Date) => Promise<RunResult>;

/** Cron engine abstraction: schedule `cb` on `pattern`; returns a handle. Injected for tests. */
export interface CronHandle {
  stop(): void;
  nextRun(): Date | null;
  /** The most recent time the pattern was due in (since, now], or null if none. Used for catch-up. */
  lastDue(now: Date, since: Date): Date | null;
}
export type CronFactory = (pattern: string, cb: () => void) => CronHandle;

/** Walk the pattern forward from `since` and return the last due time that is not after `now`. */
export function lastDue(pattern: string, now: Date, since: Date): Date | null {
  const probe = new Cron(pattern, { paused: true });
  try {
    let last: Date | null = null;
    let cursor: Date = since;
    for (let i = 0; i < 10_000; i++) {
      const next = probe.nextRun(cursor);
      if (!next || next.getTime() > now.getTime()) break;
      last = next;
      cursor = next;
    }
    return last;
  } finally {
    probe.stop();
  }
}

export const defaultCronFactory: CronFactory = (pattern, cb) => {
  const job = new Cron(pattern, { protect: true }, cb);
  return { stop: () => job.stop(), nextRun: () => job.nextRun(), lastDue: (now, since) => lastDue(pattern, now, since) };
};

/**
 * Where each model provider lives, for the "can we reach it?" check before a run. A provider not
 * listed here (Ollama, a custom one) is taken as always reachable.
 */
export const PROVIDER_HOSTS: Record<string, string> = {
  gemini: "generativelanguage.googleapis.com",
  anthropic: "api.anthropic.com",
};
/** After an offline attempt, how long before the schedule tries that agent again. */
export const OFFLINE_RETRY_MS = 10 * 60_000;

/** A 3-second DNS lookup: enough to tell a laptop waking in the dark (no network for a few seconds) from a real wake. */
async function reachable(host: string): Promise<boolean> {
  const timeout = new Promise<boolean>((r) => setTimeout(() => r(false), 3000).unref?.());
  return Promise.race([lookup(host).then(() => true, () => false), timeout]);
}

export async function defaultOnline(a: ScheduledAgent): Promise<boolean> {
  const host = PROVIDER_HOSTS[a.garufile.model.split("/")[0] ?? ""];
  return host ? reachable(host) : true;
}

/** Throws with a readable message if the cron pattern is invalid. */
export function assertValidCron(pattern: string): void {
  try {
    new Cron(pattern, { paused: true }).stop();
  } catch (e) {
    throw new Error(`invalid cron "${pattern}": ${(e as Error).message}`);
  }
}

/**
 * Catch-up: a laptop that was asleep or off at 7:00 should still get its 7:00 run.
 * On start, and then once a minute, every cron trigger that was due inside the
 * window with no run started since is fired once with a `catch-up:` trigger.
 */
export interface CatchUpOptions {
  /** When this agent's last scheduled run (cron or catch-up, not chat) started; null if never. An attempt the network cut off before it changed anything (offline) doesn't count. */
  lastRunAt: (agent: string) => Date | null;
  /** How far back a missed fire still counts. Default 6 hours. */
  windowMs?: number;
  /** Clock, injectable for tests. */
  now?: () => Date;
  /** How often to re-check after start. Default 60s; 0 disables the timer (tests call checkMissed()). */
  everyMs?: number;
}

/** A cron fire this much after its time is "late": the machine was asleep at the minute it was due. */
export const LATE_FIRE_MS = 90_000;

export interface SchedulerOptions {
  /** Clock, injectable for tests. */
  now?: () => Date;
  runner: Runner;
  onEvent?: (e: SchedulerEvent) => void;
  cronFactory?: CronFactory;
  catchUp?: CatchUpOptions;
  /** Whether the agent's model can be reached right now. Default: a DNS lookup of the provider's host. */
  online?: (agent: ScheduledAgent) => Promise<boolean>;
  /** A run of this agent started elsewhere (the control room, chat) that the scheduler can't see. */
  isBusy?: (agent: string) => boolean;
}

export class Scheduler {
  private readonly handles: CronHandle[] = [];
  /** `since`: a job added after start (a new agent, a changed schedule) catches up only for fires after that moment. */
  private readonly jobs: { agent: ScheduledAgent; cron: string; handle: CronHandle; since?: Date }[] = [];
  private readonly inFlight = new Map<string, Promise<void>>();
  /** Agents between "fire" and "running": the reachability check is async, and two fires in one tick must not both pass. */
  private readonly starting = new Set<string>();
  /** Agents found offline, and when the schedule may try them again. */
  private readonly offlineUntil = new Map<string, number>();
  private stopping = false;
  private timer: NodeJS.Timeout | undefined;
  /** Catch-up runs go one after another, not all at once: a laptop waking up should not hammer the model's rate limit. */
  private catchUpQueue: Promise<void> = Promise.resolve();
  private readonly catchUpPending = new Set<string>();

  constructor(private readonly opts: SchedulerOptions) {}

  /** Register every cron trigger of every agent. Agents without cron triggers are ignored (they're `garu run` agents). */
  start(agents: readonly ScheduledAgent[]): number {
    let count = 0;
    for (const a of agents) count += this.schedule(a);
    if (this.opts.catchUp && count > 0) {
      this.checkMissed();
      const every = this.opts.catchUp.everyMs ?? 60_000;
      if (every > 0) {
        this.timer = setInterval(() => {
          try {
            this.checkMissed();
          } catch (e) {
            this.emit({ type: "error", message: `catch-up check: ${(e as Error).message}` });
          }
        }, every);
        this.timer.unref?.();
      }
    }
    return count;
  }

  /** One agent's cron triggers, as jobs. */
  private schedule(a: ScheduledAgent): number {
    let count = 0;
    if (a.garufile.paused) return 0;
    for (const t of a.garufile.triggers) {
      if (!t.cron) continue;
      assertValidCron(t.cron);
      const cron = t.cron;
      // Nothing a tick throws (a reachability check, a listener) may escape: an unhandled rejection
      // would take the whole service down with it. It is reported as that agent's failed run instead.
      const handle = (this.opts.cronFactory ?? defaultCronFactory)(cron, () => {
        this.fire(a, cron).catch((e: unknown) => this.emit({ type: "run.failed", agent: a.garufile.name, error: (e as Error).message }));
      });
      this.handles.push(handle);
      this.jobs.push({ agent: a, cron, handle });
      this.emit({ type: "scheduled", agent: a.garufile.name, cron, nextRun: handle.nextRun() });
      count++;
    }
    return count;
  }

  /**
   * An agent's schedule changed (edited from its page): its old jobs stop and the new Garufile's
   * crons take their place, with no restart and nothing else touched. Returns how many it has now.
   */
  reschedule(a: ScheduledAgent): number {
    const name = a.garufile.name;
    for (const j of this.jobs) if (j.agent.garufile.name === name) { j.handle.stop(); const i = this.handles.indexOf(j.handle); if (i >= 0) this.handles.splice(i, 1); }
    const kept = this.jobs.filter((j) => j.agent.garufile.name !== name);
    this.jobs.length = 0;
    this.jobs.push(...kept);
    const n = this.schedule(a);
    // A schedule set at 11:08 for 7:00 has not missed today's 7:00: it did not exist then.
    const since = (this.opts.catchUp?.now ?? (() => new Date()))();
    for (const j of this.jobs) if (j.agent.garufile.name === name) j.since = since;
    return n;
  }

  /** The crons scheduled right now, per agent, for a test or a status line. */
  scheduledCrons(): { agent: string; cron: string }[] {
    return this.jobs.map((j) => ({ agent: j.agent.garufile.name, cron: j.cron }));
  }

  /** Fire every trigger that was due inside the catch-up window and has no run since. Returns how many were queued. */
  checkMissed(): number {
    const cu = this.opts.catchUp;
    if (!cu || this.stopping) return 0;
    const now = (cu.now ?? (() => new Date()))();
    const since = new Date(now.getTime() - (cu.windowMs ?? 6 * 60 * 60_000));
    let queued = 0;
    for (const j of this.jobs) {
      const name = j.agent.garufile.name;
      if (this.inFlight.has(name) || this.starting.has(name) || this.catchUpPending.has(name)) continue;
      if ((this.offlineUntil.get(name) ?? 0) > now.getTime()) continue;
      const due = j.handle.lastDue(now, since);
      if (!due || (j.since && due.getTime() <= j.since.getTime())) continue;
      const last = cu.lastRunAt(name);
      if (last && last.getTime() >= due.getTime()) continue;
      this.catchUpPending.add(name);
      this.catchUpQueue = this.catchUpQueue
        .then(() => {
          this.catchUpPending.delete(name);
          // While it waited its turn, its own cron may have fired and run: check again before firing.
          const lastNow = cu.lastRunAt(name);
          if (this.inFlight.has(name) || this.starting.has(name) || (lastNow && lastNow.getTime() >= due.getTime())) return;
          return this.fire(j.agent, j.cron, "catch-up", due);
        })
        // One agent's failure must not break the chain for the agents queued behind it.
        .catch((e: unknown) => this.emit({ type: "run.failed", agent: name, error: (e as Error).message }));
      queued++;
    }
    return queued;
  }

  /** Whether this scheduler has a run of the agent in flight or about to start. */
  isRunning(name: string): boolean {
    return this.inFlight.has(name) || this.starting.has(name);
  }

  /** Fire one agent now (also used by cron callbacks). Resolves when the run finishes or is skipped. */
  async fire(a: ScheduledAgent, cron: string, kind: "cron" | "catch-up" = "cron", missedAt?: Date): Promise<void> {
    const name = a.garufile.name;
    if (this.stopping) return;
    if (this.inFlight.has(name) || this.starting.has(name) || this.opts.isBusy?.(name)) {
      this.emit({ type: "skip.overlap", agent: name, cron });
      return;
    }
    this.starting.add(name);
    let online: boolean;
    try {
      online = await (this.opts.online ?? defaultOnline)(a);
    } finally {
      this.starting.delete(name);
    }
    if (!online) {
      // A laptop waking in the dark, or no Wi-Fi: a run now could only fail. Catch-up retries once the network is back.
      this.backOff(name, cron);
      return;
    }
    if (this.stopping) return;
    // The lookup took up to three seconds; a Run now, a chat message, a webhook or a routine may have started
    // the agent meanwhile. The same check as before the lookup, so one agent never runs twice at once.
    if (this.inFlight.has(name) || this.opts.isBusy?.(name)) {
      this.emit({ type: "skip.overlap", agent: name, cron });
      return;
    }
    // A laptop asleep at 7:00 fires its 7:00 when it wakes at 7:33. The run is told when it was due, the
    // way a catch-up is, so the model's "today" is the due day and the run page can say it started late.
    const now = (this.opts.now ?? this.opts.catchUp?.now ?? (() => new Date()))();
    const handle = kind === "cron" ? this.jobs.find((j) => j.agent.garufile.name === name && j.cron === cron)?.handle : undefined;
    const due = handle?.lastDue(now, new Date(now.getTime() - 24 * 3600_000)) ?? null;
    const late = due && now.getTime() - due.getTime() >= LATE_FIRE_MS ? due : undefined;
    const dueAt = kind === "catch-up" ? missedAt : late;
    // Said only now, once the network is there: a wake without network says "no network, will catch up" and nothing else.
    if (kind === "catch-up" && missedAt) this.emit({ type: "catch-up", agent: name, cron, missedAt });
    this.emit({ type: "fire", agent: name, cron, ...(late ? { dueAt: late } : {}) });
    const p = this.opts
      .runner(a, `${kind}:${cron}`, dueAt)
      .then((result) => {
        this.emit({ type: "run.done", agent: name, result });
        // The lookup passed but the network went away before the run changed anything (a provider down, a
        // token refresh that couldn't reach its issuer, the computer asleep after a few read-only calls):
        // the run doesn't count, so without a pause catch-up would try again every minute.
        if (result.offline) this.backOff(name, cron, result.busy ? "busy" : "network");
      })
      .catch((e: unknown) => this.emit({ type: "run.failed", agent: name, error: (e as Error).message }))
      .finally(() => this.inFlight.delete(name));
    this.inFlight.set(name, p);
    await p;
  }

  /** No network for this agent right now: leave it alone for a while, then let catch-up try again. */
  private backOff(name: string, cron: string, reason: "network" | "busy" = "network"): void {
    const now = (this.opts.catchUp?.now ?? (() => new Date()))();
    this.offlineUntil.set(name, now.getTime() + OFFLINE_RETRY_MS);
    this.emit({ type: "offline", agent: name, cron, reason });
  }

  /** Stop scheduling new runs and wait for in-flight ones: forever by default, or up to `deadlineMs`. */
  async stop(deadlineMs?: number): Promise<void> {
    this.stopping = true;
    if (this.timer) clearInterval(this.timer);
    for (const h of this.handles) h.stop();
    this.handles.length = 0;
    this.jobs.length = 0;
    this.emit({ type: "stopping", inFlight: this.inFlight.size });
    const all = Promise.allSettled([...this.inFlight.values()]);
    await (deadlineMs === undefined ? all : Promise.race([all, new Promise<void>((r) => setTimeout(r, deadlineMs).unref?.())]));
    this.emit({ type: "stopped" });
  }

  get running(): number {
    return this.inFlight.size;
  }

  private emit(e: SchedulerEvent): void {
    // A listener that throws (a log line that can't be written) is its own problem, not the schedule's.
    try {
      this.opts.onEvent?.(e);
    } catch {
      /* the run and the schedule go on */
    }
  }
}
