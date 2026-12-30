/**
 * What is true now, from today's runs and the agents as they stand. A run that failed at 7 AM because a sign-in had
 * ended is history once the sign-in is back and a later run of the same agent finished; it stays in Runs and leaves
 * Home. A failure with no later success is a missed job: if what stopped it is fixed (the sign-in is live again),
 * Home says so and offers Run now; if not, the fix is the one action and the missed job is said beside it. Current
 * availability (a sign-in gone, a key missing, a pause) always comes from the agent, never from an old run's words.
 * Words come through `t`, so this runs in plain node.
 */
import type { T } from "./asks";
import { jobOf, partOfDay, serviceName, whenWords, type JobAgent } from "./jobs";

export interface ReconRun { agent: string; runId: string; startedAt: string; status: string; offline?: boolean; summary?: string; /** cron, catch-up:…, routine:…, manual, chat, webhook:…, ask:…; missing means scheduled. */ trigger?: string; href: string
  /** An approved call the record does not confirm: this run is not a good run to recover from. */
  unconfirmed?: boolean;
}
/** A run the schedule started, as against one the owner (or another agent) asked for. */
export const scheduledRun = (r: { trigger?: string }) => !r.trigger || /^(cron|catch-up|routine)/.test(r.trigger);
export interface ReconAgent extends JobAgent { availability?: { canRun: boolean; reasons: { kind: string; server?: string; text: string }[] } | null }

/** A sign-in that stopped a run, from the recorder's sentence; the server's name or nothing. */
export function signInServerOf(text: string): string | null {
  const m = /tool server "([^"]+)".*?needs you to sign in/i.exec(text);
  return m ? m[1]! : null;
}

export interface Missed {
  /** missed: the scheduled job did not happen and can run again now. stopped: something the owner asked for did not finish; they say it again if they want it. */
  kind: "missed" | "stopped";
  agent: string;
  runId: string;
  href: string;
  /** The sign-in that stopped it, when that was the cause and it is live again. */
  restored: string | null;
  /** One sentence: "Bea missed this morning's inbox check. Gmail is connected again." */
  text: string;
  /** The brief's shorter form: "Bea's inbox check from this morning is ready to run again." */
  brief: string;
  /** Run now is offered: the agent can run. */
  canRun: boolean;
}
export interface Hold {
  kind: "signin" | "env" | "paused" | "other";
  agent: string;
  server: string | null;
  text: string;
  /** The job this hold already cost today, if a run failed for it: "and missed this morning's inbox check". */
  missed: string | null;
}

export interface Reconciled {
  /** Failed runs a later successful run of the same agent made history: off Home, still in Runs. */
  historical: Set<string>;
  /** Agents whose last run today failed and that can run now: one action, Run now. */
  missed: Missed[];
  /** Agents that cannot run now, from availability, with what that cost today. */
  holds: Hold[];
}

const cap = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);
const failed = (r: ReconRun) => r.status !== "ok" && r.status !== "running" && r.status !== "parked" && !r.offline;

export function reconcile(input: { runs: ReconRun[]; agents: ReconAgent[]; t: T }): Reconciled {
  const { runs, agents, t } = input;
  const historical = new Set<string>();
  const missed: Missed[] = [];
  const holds: Hold[] = [];
  const byAgent = new Map<string, ReconRun[]>();
  for (const r of runs) { const l = byAgent.get(r.agent) ?? []; l.push(r); byAgent.set(r.agent, l); }
  for (const a of agents) {
    const mine = (byAgent.get(a.name) ?? []).slice().sort((x, y) => x.startedAt.localeCompare(y.startedAt));
    const lastOk = mine.filter((r) => r.status === "ok" && !r.offline && !r.unconfirmed).at(-1);
    const fails = mine.filter(failed);
    for (const f of fails) if (lastOk && lastOk.startedAt > f.startedAt) historical.add(f.runId);
    const open = fails.filter((f) => !historical.has(f.runId));
    const last = open.at(-1);
    const job = jobOf(a, t);
    const missedWords = last && scheduledRun(last) ? t("{when} {job}", { when: partOfDay(last.startedAt, t), job: job.noun }) : null;
    const reasons = a.availability && !a.availability.canRun ? a.availability.reasons : [];
    if (reasons.length) {
      for (const r of reasons) holds.push({ kind: r.kind === "signin" || r.kind === "env" || r.kind === "paused" ? r.kind : "other", agent: a.name, server: r.server ?? null, text: r.text, missed: missedWords });
      continue;
    }
    if (!last) continue;
    if (!scheduledRun(last)) {
      const stopped = t("{agent} couldn't finish what you asked {when}.", { agent: cap(a.name), when: whenWords(last.startedAt, t) });
      missed.push({ kind: "stopped", agent: a.name, runId: last.runId, href: last.href, restored: null, text: stopped, brief: stopped, canRun: false });
      continue;
    }
    const server = signInServerOf(last.summary ?? "");
    const text = server
      ? t("{agent} missed {what}. {service} is connected again.", { service: serviceName(server), agent: cap(a.name), what: missedWords! })
      : t("{agent} missed {what}.", { agent: cap(a.name), what: missedWords! });
    missed.push({ kind: "missed", agent: a.name, runId: last.runId, href: last.href, restored: server, text, brief: t("{agent} missed {what}; it can run again now.", { agent: cap(a.name), what: missedWords! }), canRun: true });
  }
  return { historical, missed, holds };
}
