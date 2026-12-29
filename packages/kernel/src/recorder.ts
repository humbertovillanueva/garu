/**
 * Flight recorder.
 *
 * An append-only JSONL log of everything an agent does. One file per run.
 * If it isn't in the log, it didn't happen — and if the log can't be
 * written, the run fails loudly rather than continuing unrecorded.
 */
import { appendFileSync, mkdirSync, openSync, closeSync, readFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { randomUUID } from "node:crypto";
import type { Decision, ToolCallRequest } from "./policy.js";
import { formatUsd } from "./pricing.js";

export type GaruEvent =
  | { type: "run.start"; agent: string; model: string; trigger: string; sandbox?: { image: string; network: string }; /** A catch-up, or a cron fire that came late (the machine slept through its minute): when the schedule meant it to run (ISO). */ dueAt?: string }
  | { type: "tools.offered"; offered: string[]; hidden: string[] }
  /** What came of the run, as the agent reported it with garu.report (see outcome.ts); at most one per run, the last one counts. */
  | { type: "run.outcome"; summary: string; metrics?: [string, string][]; attention?: string[] }
  | { type: "run.end"; status: "ok" | "error" | "blocked" | "max_turns" | "budget_exceeded"; summary?: string; costUsd?: number; priced?: boolean; offline?: boolean; /** With offline: the model, not the network, was the reason (busy through every retry). */ busy?: { model: string; reason: string }; quota?: { model: string; retryAt: string; limit?: number } }
  /** The run put itself away, waiting on these inbox requests; it resumes in this same log when they are answered. */
  | { type: "run.parked"; requests: string[] }
  | { type: "run.resumed"; parkedAt: string }
  /** The machine slept while the run was waiting on something; the run carried on when it woke. */
  | { type: "host.slept"; since: string; ms: number }
  | { type: "model.turn"; turn: number; inputTokens?: number; outputTokens?: number; text?: string; costUsd?: number; totalCostUsd?: number }
  | { type: "budget.exceeded"; costUsd: number; maxCostUsd: number; pendingToolCalls: number }
  | { type: "tool.request"; callId: string; request: ToolCallRequest }
  | { type: "policy.decision"; callId: string; decision: Decision }
  | { type: "approval.requested"; callId: string }
  | { type: "approval.resolved"; callId: string; approved: boolean; by: string; note?: string; /** The arguments the owner edited before approving: the call went out with these. */ edited?: Record<string, unknown> }
  | { type: "tool.result"; callId: string; ok: boolean; durationMs: number; result?: unknown; error?: string }
  | { type: "tool.retry"; callId: string; reason: string }
  | { type: "model.retry"; attempt: number; maxAttempts: number; waitMs: number; reason: string }
  | { type: "tools.retry"; server: string; attempt: number; maxAttempts: number; waitMs: number; reason: string }
  | { type: "tools.renew"; server: string; reason: string }
  | { type: "error"; message: string; stack?: string };

export interface Envelope {
  /** Monotonic sequence within the run. */
  seq: number;
  ts: string;
  runId: string;
  agent: string;
  event: GaruEvent;
}

export interface RecorderOptions {
  /** Root directory for logs; a run writes to <root>/<agent>/<runId>.jsonl */
  root: string;
  agent: string;
  runId?: string;
  /** Carry on an existing log (a parked run coming back): the sequence continues where the file ends. */
  resume?: boolean;
  /** Mirror events to this sink too (e.g. stderr pretty-printer). */
  sink?: (e: Envelope) => void;
}

export class Recorder {
  readonly runId: string;
  readonly path: string;
  private seq = 0;
  private readonly sink: ((e: Envelope) => void) | undefined;
  readonly agent: string;

  constructor(opts: RecorderOptions) {
    this.runId = opts.runId ?? newRunId();
    this.agent = opts.agent;
    this.sink = opts.sink;
    this.path = join(opts.root, opts.agent, `${this.runId}.jsonl`);
    mkdirSync(dirname(this.path), { recursive: true });
    // Create the file up front so a run with zero events still leaves a trace.
    closeSync(openSync(this.path, "a"));
    if (opts.resume) {
      const last = readFileSync(this.path, "utf8").trimEnd().split("\n").at(-1);
      if (last) {
        try { this.seq = (JSON.parse(last) as Envelope).seq; } catch { throw new Error(`flight recorder: ${this.path} ends in a corrupt line; the run can't resume into it`); }
      }
    }
  }

  record(event: GaruEvent): Envelope {
    const env: Envelope = {
      seq: ++this.seq,
      ts: new Date().toISOString(),
      runId: this.runId,
      agent: this.agent,
      event,
    };
    try {
      appendFileSync(this.path, JSON.stringify(env) + "\n");
    } catch (e) {
      throw new Error(`flight recorder: cannot append to ${this.path}: ${(e as Error).message}`);
    }
    this.sink?.(env);
    return env;
  }
}

/** Sortable, URL-safe run id: <yyyymmdd-hhmmss>-<8 hex>. */
export function newRunId(now = new Date()): string {
  const p = (n: number, w = 2) => String(n).padStart(w, "0");
  const stamp =
    `${now.getUTCFullYear()}${p(now.getUTCMonth() + 1)}${p(now.getUTCDate())}-` +
    `${p(now.getUTCHours())}${p(now.getUTCMinutes())}${p(now.getUTCSeconds())}`;
  return `${stamp}-${randomUUID().replace(/-/g, "").slice(0, 8)}`;
}

/** Read a run log back. Throws if the file is missing or any line is corrupt. */
export function readRun(path: string): Envelope[] {
  if (!existsSync(path)) throw new Error(`no run log at ${path}`);
  const lines = readFileSync(path, "utf8").split("\n").filter((l) => l.trim().length > 0);
  return lines.map((line, i) => {
    try {
      return JSON.parse(line) as Envelope;
    } catch {
      throw new Error(`${path}:${i + 1}: corrupt JSONL line`);
    }
  });
}

/**
 * A wall-clock stamp in this machine's time zone, for a terminal line: "15:30:27", or
 * "2026-10-18 15:30" with `date`. Run ids and the stamps inside a log stay UTC; only what a
 * person reads is local.
 */
export function localTime(at: Date | string = new Date(), opts: { date?: boolean; seconds?: boolean } = {}): string {
  const d = typeof at === "string" ? new Date(at) : at;
  const p = (n: number) => String(n).padStart(2, "0");
  const clock = `${p(d.getHours())}:${p(d.getMinutes())}` + (opts.seconds === false ? "" : `:${p(d.getSeconds())}`);
  return opts.date ? `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${clock}` : clock;
}

/** Human-readable one-liner for a log entry. */
export function formatEvent(env: Envelope): string {
  const e = env.event;
  const t = localTime(env.ts);
  switch (e.type) {
    case "run.start":
      return `${t} ▶ run ${env.runId} (${e.agent}, ${e.model}, trigger=${e.trigger}${e.sandbox ? `, sandbox=${e.sandbox.image}/${e.sandbox.network}` : ""})`;
    case "tools.offered":
      return `${t}   tools: ${e.offered.length} offered${e.hidden.length ? `, ${e.hidden.length} hidden (always blocked: ${e.hidden.join(", ")})` : ""}`;
    case "run.outcome":
      return `${t} ☰ outcome: ${truncate(e.summary, 80)}${e.metrics?.length ? ` · ${e.metrics.map(([k, v]) => `${k} ${v}`).join(", ")}` : ""}${e.attention?.length ? ` · for you: ${e.attention.join(" ")}` : ""}`;
    case "run.end": {
      const cost = e.costUsd !== undefined ? ` · ${formatUsd(e.costUsd)}${e.priced === false ? " (unpriced model)" : ""}` : "";
      return `${t} ■ run ${e.status}${cost}${e.summary ? ` — ${e.summary}` : ""}`;
    }
    case "model.turn": {
      const cost = e.totalCostUsd !== undefined ? ` · ${formatUsd(e.totalCostUsd)} so far` : "";
      return `${t} ⋯ turn ${e.turn}${cost}${e.text ? `: ${truncate(e.text, 80)}` : ""}`;
    }
    case "budget.exceeded":
      return `${t} ✖ BUDGET ${formatUsd(e.costUsd)} ≥ cap ${formatUsd(e.maxCostUsd)} — stopping, ${e.pendingToolCalls} tool call(s) not executed`;
    case "tool.request":
      return `${t} → ${e.request.server}.${e.request.tool} ${truncate(JSON.stringify(e.request.args), 80)}`;
    case "policy.decision":
      return `${t}   policy: ${e.decision.action.toUpperCase()} (${e.decision.reason})`;
    case "approval.requested":
      return `${t}   waiting for approval…`;
    case "approval.resolved":
      return `${t}   ${e.approved ? "approved" : "denied"} by ${e.by}${e.edited ? " (with your edits)" : ""}${e.note ? ` — "${e.note}"` : ""}`;
    case "run.parked":
      return `${t} ⏸ parked: waiting on ${e.requests.length === 1 ? "an answer" : `${e.requests.length} answers`} in the inbox (${e.requests.join(", ")}); the run resumes when it comes`;
    case "run.resumed":
      return `${t} ▶ resumed: the answer came (parked since ${localTime(e.parkedAt, { date: true, seconds: false })})`;
    case "host.slept": {
      const min = Math.round(e.ms / 60_000);
      return `${t} 💤 the computer slept ${min < 1 ? "under a minute" : `${min} min`} (since ${localTime(e.since, { seconds: false })}); the run waited for it`;
    }
    case "tool.result":
      return `${t} ← ${e.ok ? "ok" : "ERROR"} in ${e.durationMs}ms${e.error ? `: ${e.error}` : ""}`;
    case "model.retry":
      return `${t}   model busy (${e.reason}) — retrying in ${Math.round(e.waitMs / 1000)}s, attempt ${e.attempt}/${e.maxAttempts}`;
    case "tools.retry":
      return `${t}   tool server "${e.server}" didn't start in time — retrying in ${Math.round(e.waitMs / 1000)}s`;
    case "tools.renew":
      return `${t}   tool server "${e.server}" restarted with a renewed sign-in token (${e.reason})`;
    case "tool.retry":
      return `${t}   call cut off, trying once more (${e.reason})`;
    case "error":
      return `${t} ✖ ${e.message}`;
  }
}

function truncate(s: string, n: number): string {
  return s.length > n ? s.slice(0, n - 1) + "…" : s;
}
