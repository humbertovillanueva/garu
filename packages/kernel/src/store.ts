/**
 * Read-side store over the flight recorder on disk.
 *
 * The control room, `garu log` and anything else that wants to look at what
 * agents did reads through here. The log files are the source of truth; a
 * finished run's summary is kept in memory until its file changes, since the
 * control room asks every two seconds while an agent works.
 */
import { existsSync, readdirSync, statSync } from "node:fs";
import { join, sep } from "node:path";
import { readRun, type Envelope } from "./recorder.js";
import { deriveOutcome, firstSentence, type RunOutcome } from "./outcome.js";
import type { Garufile } from "./garufile.js";

export interface CostDayRow { day: string; agent: string; costUsd: number; runs: number; unpriced: number; capped: number; blocked: number; failed: number }

export interface RunSummary {
  agent: string;
  runId: string;
  startedAt: string;
  endedAt: string | null;
  status: "running" | "parked" | "interrupted" | "ok" | "error" | "blocked" | "max_turns" | "budget_exceeded";
  trigger: string;
  model: string;
  sandbox: { image: string; network: string } | null;
  turns: number;
  toolCalls: { allow: number; ask: number; block: number };
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  priced: boolean;
  summary: string | null;
  /** The network went away before the run changed anything (no answer yet, or read-only calls only); the schedule doesn't count it. */
  offline?: boolean;
  /** The offline run's reason was a busy model, not the network. */
  busy?: { model: string; reason: string };
  /** The tools the policy blocked, each once, in the order they were first refused; absent when none was. */
  blocked?: string[];
  /**
   * Calls the owner approved that the record does not confirm, matched by call id, the last result deciding: the
   * service answered with an error, the rules blocked the edited call before it ran, or the run ended with no result
   * recorded. A retry that went through is confirmed, not listed. Absent when every approved call is confirmed.
   */
  unconfirmed?: { tool: string; kind: "error" | "blocked" | "missing" }[];
  /** Time the run sat parked for an answer: on the clock between start and end, none of it the agent's work. Absent when it never parked. */
  parkedMs?: number;
  /** What came of it: reported by the agent (garu.report) or made from its last words; see outcome.ts. */
  outcome: RunOutcome;
  path: string;
}

/** The words in a value, without the JSON around them: a tool's result reads like the email or the file it came from. */
function wordsOf(v: unknown, depth = 0): string {
  if (typeof v === "string") return v;
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  if (!v || typeof v !== "object" || depth > 8) return "";
  return (Array.isArray(v) ? v : Object.values(v)).map((x) => wordsOf(x, depth + 1)).filter(Boolean).join(" ");
}

/** What a person could read in a run: the model's words, each call and what came back, the owner's notes, the summary. */
export function runText(events: Envelope[]): string {
  const out: string[] = [];
  const str = (v: unknown) => wordsOf(v);
  for (const { event: ev } of events) {
    if (ev.type === "model.turn" && ev.text) out.push(ev.text);
    else if (ev.type === "tool.request") out.push(`${ev.request.server}.${ev.request.tool} ${str(ev.request.args)}`);
    else if (ev.type === "tool.result") out.push(ev.error ?? str(ev.result).slice(0, 20_000));
    else if (ev.type === "approval.resolved") out.push([ev.by, ev.note ?? "", ev.edited ? str(ev.edited) : ""].join(" "));
    else if (ev.type === "run.end" && ev.summary) out.push(ev.summary);
    else if (ev.type === "error") out.push(ev.message);
  }
  return out.join("\n");
}

/** Where a word appears in a run, as a few words either side of its first appearance; null when nowhere. Case is ignored. */
export function findInText(text: string, needle: string): string | null {
  const n = needle.trim().toLowerCase();
  if (!n) return null;
  const at = text.toLowerCase().indexOf(n);
  if (at < 0) return null;
  const from = Math.max(0, at - 60);
  const to = Math.min(text.length, at + n.length + 60);
  const piece = text.slice(from, to).replace(/\s+/g, " ").trim();
  return `${from > 0 ? "…" : ""}${piece}${to < text.length ? "…" : ""}`;
}

/** One agent's newest result, for Home: what it did, and the document it wrote if it wrote one. */
export interface TodayResult {
  agent: string;
  runId: string;
  endedAt: string;
  summary: string | null;
  costUsd: number;
  priced: boolean;
  /** How many calls asked the owner, and which tools the policy blocked: the run's why, in a breath. */
  asked: number;
  blocked: string[];
  /** The markdown file the run wrote (a brief, a summary), cut at 4,000 characters. */
  doc: { path: string; content: string } | null;
}
/** The last seven days in four numbers: runs, actions taken without asking, times it asked you, money. */
export interface WeekStats {
  runs: number;
  actions: number;
  asked: number;
  costUsd: number;
  priced: boolean;
  /** The same numbers day by day, the last seven local days, oldest first, today last. */
  days: { day: string; runs: number; actions: number; asked: number; costUsd: number }[];
}

export interface AgentSummary {
  name: string;
  runs: number;
  lastRun: RunSummary | null;
  costTodayUsd: number;
  runsToday: number;
  model: string | null;
}

/** A run with no run.end whose log hasn't been touched for this long was killed, not paused. */
export const INTERRUPTED_AFTER_MS = 10 * 60_000;
/** A run paused on an approval is quiet on purpose, but an ask expires within the hour; past this it was killed while waiting. */
export const WAITING_INTERRUPTED_AFTER_MS = 2 * 60 * 60_000;

export function summarizeRun(path: string, events: Envelope[], now = Date.now()): RunSummary | null {
  const start = events.find((e) => e.event.type === "run.start");
  if (!start || start.event.type !== "run.start") return null;
  const s: RunSummary = {
    agent: start.agent,
    runId: start.runId,
    startedAt: start.ts,
    endedAt: null,
    status: "running",
    trigger: start.event.trigger,
    model: start.event.model,
    sandbox: start.event.sandbox ?? null,
    turns: 0,
    toolCalls: { allow: 0, ask: 0, block: 0 },
    inputTokens: 0,
    outputTokens: 0,
    costUsd: 0,
    priced: true,
    summary: null,
    outcome: { summary: "", metrics: [], attention: [], blockedCalls: 0, reported: false },
    path,
  };
  const toolOf = new Map<string, string>();
  // Approved calls and what the record says of each: the last result wins, a block after the approval is final.
  const approved = new Map<string, "pending" | "ok" | "error" | "blocked">();
  let parkedAt: number | null = null;
  let reported: { summary: string; metrics: [string, string][]; attention: string[] } | null = null;
  for (const { ts, event: e } of events) {
    switch (e.type) {
      case "tool.request":
        toolOf.set(e.callId, `${e.request.server}.${e.request.tool}`);
        break;
      case "model.turn":
        s.turns++;
        s.inputTokens += e.inputTokens ?? 0;
        s.outputTokens += e.outputTokens ?? 0;
        if (e.totalCostUsd !== undefined) s.costUsd = e.totalCostUsd;
        break;
      case "policy.decision": {
        s.toolCalls[e.decision.action]++;
        const tool = toolOf.get(e.callId);
        if (e.decision.action === "block" && tool && !s.blocked?.includes(tool)) (s.blocked ??= []).push(tool);
        // A block after an approval: the owner's edited arguments hit a rule; what was approved never went out.
        if (e.decision.action === "block" && approved.has(e.callId)) approved.set(e.callId, "blocked");
        break;
      }
      case "approval.resolved":
        if (e.approved) approved.set(e.callId, "pending");
        break;
      case "tool.result":
        if (approved.has(e.callId) && approved.get(e.callId) !== "blocked") approved.set(e.callId, e.ok ? "ok" : "error");
        break;
      // Parked is quiet on purpose, for as long as the ask is open: never "interrupted".
      case "run.parked":
        s.status = "parked";
        parkedAt = Date.parse(ts);
        break;
      case "run.resumed":
        s.status = "running";
        if (parkedAt !== null) s.parkedMs = (s.parkedMs ?? 0) + Math.max(0, Date.parse(ts) - parkedAt);
        parkedAt = null;
        break;
      case "run.outcome":
        reported = { summary: e.summary, metrics: e.metrics ?? [], attention: e.attention ?? [] };
        break;
      case "run.end":
        s.endedAt = ts;
        s.status = e.status;
        s.costUsd = e.costUsd ?? s.costUsd;
        s.priced = e.priced !== false;
        if (e.offline) s.offline = true;
        if (e.busy) s.busy = e.busy;
        s.summary = e.summary ?? null;
        break;
    }
  }
  if (s.status === "running") {
    const last = events.at(-1)?.ts;
    // Waiting on an approval is legitimately quiet; anything else that's silent this long is dead.
    const waiting = events.some((e) => e.event.type === "approval.requested") && !events.some((e) => e.event.type === "approval.resolved");
    if (last && now - Date.parse(last) > (waiting ? WAITING_INTERRUPTED_AFTER_MS : INTERRUPTED_AFTER_MS)) s.status = "interrupted";
  }
  // Once the run is over (ended, or found dead), an approved call still without a result is unconfirmed too; while it
  // runs, it is under way. Each approved call stands on its own: only a result under the same call id resolves it. A
  // later call of the same tool that went through is another action (another channel, other words), never proof that
  // this one was delivered.
  const over = s.status !== "running" && s.status !== "parked";
  for (const [callId, state] of approved) {
    const kind = state === "error" ? "error" : state === "blocked" ? "blocked" : state === "pending" && over ? "missing" : null;
    if (kind) (s.unconfirmed ??= []).push({ tool: toolOf.get(callId) ?? callId, kind });
  }
  // The blocked count is the kernel's, never the agent's claim; a failed run that reported still says what stopped it.
  s.outcome = reported
    ? { ...reported, blockedCalls: s.toolCalls.block, reported: true, attention: s.status !== "ok" && s.status !== "running" && s.status !== "parked" && !s.offline && s.summary ? [...reported.attention, firstSentence(s.summary, 160)] : reported.attention }
    : deriveOutcome(s);
  return s;
}

/**
 * The calendar day of an instant on this machine, as YYYY-MM-DD. Garu runs on the owner's computer, so
 * "today" is the owner's day: a run at 7 PM in Denver is today's, not tomorrow's UTC date.
 */
export function localDay(at: Date | string): string {
  const d = typeof at === "string" ? new Date(at) : at;
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/**
 * Local midnight `back` days before `now`'s day, as a time. "The last 7 days" on every screen means today and the
 * six calendar days before it, from this midnight on: a window counted in hours (7 × 24 h) reached into an
 * eighth day that no bar or table row showed, and the week's total came out above the sum of its days.
 */
export function dayStart(now: Date, back = 0): number {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - back);
  return d.getTime();
}
/** The `n` local calendar days ending on `now`'s day, oldest first, as YYYY-MM-DD. */
export function lastDays(now: Date, n: number): string[] {
  return Array.from({ length: n }, (_, i) => localDay(new Date(dayStart(now, n - 1 - i))));
}

/** The Garufile's daily cap, once today's runs have reached it; null while there is room, or without a cap. */
export function capReached(g: Garufile, store: RunStore, now = new Date()): { cap: number; runs: number } | null {
  const cap = g.budget.maxRunsPerDay;
  if (cap === undefined) return null;
  const runs = store.runsToday(g.name, now);
  return runs >= cap ? { cap, runs } : null;
}

export class RunStore {
  constructor(readonly root: string) {}

  agents(): string[] {
    if (!existsSync(this.root)) return [];
    return readdirSync(this.root)
      .filter((d) => statSync(join(this.root, d)).isDirectory())
      .sort();
  }

  /**
   * One summary per log file, kept while the file's size and mtime stay the same. A run still going
   * is not kept: its status depends on the clock (quiet too long means interrupted), and its file is
   * about to change anyway. A corrupt log is kept as null, so it isn't parsed again until it changes.
   */
  private readonly summaries = new Map<string, { mtimeMs: number; size: number; summary: RunSummary | null }>();
  /** A finished run's readable text, kept until its file changes, so a search does not read every log again on each keystroke. */
  private readonly texts = new Map<string, { mtimeMs: number; size: number; text: string }>();

  /**
   * The runs of the last `days` where `needle` appears in what the agent read, wrote or was told, newest first, with
   * a snippet each. At most `max` logs are opened, so a search stays quick however long the history is.
   */
  search(needle: string, opts: { days?: number; max?: number; now?: Date } = {}): { run: RunSummary; match: string }[] {
    const n = needle.trim();
    if (!n) return [];
    const since = (opts.now ?? new Date()).getTime() - (opts.days ?? 30) * 86_400_000;
    const out: { run: RunSummary; match: string }[] = [];
    for (const run of this.allRuns().filter((r) => Date.parse(r.startedAt) >= since).slice(0, opts.max ?? 400)) {
      let st: { mtimeMs: number; size: number };
      try { st = statSync(run.path); } catch { continue; }
      const kept = this.texts.get(run.path);
      let text: string;
      if (kept && kept.mtimeMs === st.mtimeMs && kept.size === st.size) text = kept.text;
      else {
        try { text = runText(readRun(run.path)); } catch { continue; }
        if (run.endedAt) this.texts.set(run.path, { mtimeMs: st.mtimeMs, size: st.size, text });
      }
      const match = findInText(text, n);
      if (match) out.push({ run, match });
    }
    return out;
  }

  /** Runs for one agent, newest first. Corrupt logs are skipped, not fatal. */
  runs(agent: string): RunSummary[] {
    const dir = join(this.root, agent);
    if (!existsSync(dir)) return [];
    const out: RunSummary[] = [];
    const seen = new Set<string>();
    for (const f of readdirSync(dir)) {
      if (!f.endsWith(".jsonl")) continue;
      const path = join(dir, f);
      seen.add(path);
      let st: { mtimeMs: number; size: number };
      try {
        st = statSync(path);
      } catch {
        continue; // gone between the listing and now
      }
      const kept = this.summaries.get(path);
      let s: RunSummary | null;
      if (kept && kept.mtimeMs === st.mtimeMs && kept.size === st.size) {
        s = kept.summary;
      } else {
        try {
          s = summarizeRun(path, readRun(path));
        } catch {
          s = null; // corrupt or half-written log
        }
        if (!s || s.endedAt) this.summaries.set(path, { mtimeMs: st.mtimeMs, size: st.size, summary: s });
        else this.summaries.delete(path);
      }
      if (s) out.push(s);
    }
    // Logs that were deleted leave the memory too.
    for (const key of this.summaries.keys()) if (key.startsWith(dir + sep) && !seen.has(key)) this.summaries.delete(key);
    return out.sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  }

  run(agent: string, runId: string): Envelope[] | null {
    if (!/^[A-Za-z0-9._-]+$/.test(agent) || !/^[A-Za-z0-9-]+$/.test(runId)) return null;
    const path = join(this.root, agent, `${runId}.jsonl`);
    return existsSync(path) ? readRun(path) : null;
  }

  allRuns(): RunSummary[] {
    return this.agents()
      .flatMap((a) => this.runs(a))
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  }

  agentSummaries(now = new Date()): AgentSummary[] {
    const today = localDay(now);
    return this.agents().map((name) => {
      const runs = this.runs(name);
      const todays = runs.filter((r) => localDay(r.startedAt) === today);
      return {
        name,
        runs: runs.length,
        lastRun: runs[0] ?? null,
        costTodayUsd: todays.reduce((s, r) => s + r.costUsd, 0),
        runsToday: todays.length,
        model: runs[0]?.model ?? null,
      };
    });
  }

  /** The newest run the schedule itself started (cron or catch-up) that got somewhere; an offline attempt (nothing changed yet) doesn't count. */
  lastScheduledRun(agent: string): RunSummary | null {
    return this.runs(agent).find((r) => (r.trigger.startsWith("cron:") || r.trigger.startsWith("catch-up:")) && !r.offline) ?? null;
  }

  /** How many runs the agent started today, by this computer's day; one the network cut off doesn't count. */
  runsToday(agent: string, now = new Date()): number {
    const today = localDay(now);
    return this.runs(agent).filter((r) => localDay(r.startedAt) === today && !r.offline).length;
  }

  /**
   * What the agents did lately: each agent's newest good result from the last seven days, newest
   * first (a week, so Friday's brief is still there on Monday morning), and the week in four numbers. `skip` names agents that run so often (a heartbeat)
   * that their results belong in the activity list instead.
   */
  today(now = new Date(), skip: ReadonlySet<string> = new Set()): { results: TodayResult[]; week: WeekStats } {
    // Today and the six days before it, from their first midnight: the same days as the bars below.
    const weekAgo = dayStart(now, 6);
    const results: TodayResult[] = [];
    const days = lastDays(now, 7).map((day) => ({ day, runs: 0, actions: 0, asked: 0, costUsd: 0 }));
    const byDay = new Map(days.map((d) => [d.day, d]));
    const week: WeekStats = { runs: 0, actions: 0, asked: 0, costUsd: 0, priced: true, days };
    for (const agent of this.agents()) {
      const runs = this.runs(agent);
      for (const r of runs) {
        if (Date.parse(r.startedAt) < weekAgo) continue;
        week.runs++;
        week.actions += r.toolCalls.allow;
        week.asked += r.toolCalls.ask;
        week.costUsd += r.costUsd;
        if (!r.priced) week.priced = false;
        const d = byDay.get(localDay(r.startedAt));
        if (d) { d.runs++; d.actions += r.toolCalls.allow; d.asked += r.toolCalls.ask; d.costUsd += r.costUsd; }
      }
      if (skip.has(agent)) continue;
      const last = runs.find((r) => Date.parse(r.startedAt) >= weekAgo && r.endedAt && r.status === "ok" && r.summary);
      if (!last) continue;
      results.push({ agent, runId: last.runId, endedAt: last.endedAt!, summary: last.summary, costUsd: last.costUsd, priced: last.priced, asked: last.toolCalls.ask, blocked: last.blocked ?? [], doc: this.documentOf(agent, last.runId) });
    }
    results.sort((a, b) => b.endedAt.localeCompare(a.endedAt));
    return { results, week };
  }

  /** The markdown file a run wrote, when the write went through; the last one wins. */
  private documentOf(agent: string, runId: string): TodayResult["doc"] {
    const events = this.run(agent, runId) ?? [];
    const ok = new Set(events.flatMap((e) => (e.event.type === "tool.result" && e.event.ok ? [e.event.callId] : [])));
    let doc: TodayResult["doc"] = null;
    for (const e of events) {
      if (e.event.type !== "tool.request" || e.event.request.tool !== "write_file" || !ok.has(e.event.callId)) continue;
      const { path, content } = e.event.request.args as { path?: unknown; content?: unknown };
      if (typeof path === "string" && /\.md$/i.test(path) && typeof content === "string") doc = { path, content: content.slice(0, 4000) };
    }
    return doc;
  }

  /** Cost and run counts per local day per agent, for the last `days` days. */
  /**
   * This month so far, and where it is heading at this pace: the spend, per model, with the days gone
   * and the days in the month, so "is Gemini still free for me" has a number before the bill does.
   */
  costThisMonth(now = new Date()): { month: string; spentUsd: number; projectedUsd: number; daysGone: number; daysInMonth: number; runs: number; unpricedRuns: number; priced: boolean; byModel: { model: string; costUsd: number; runs: number; unpriced: number }[] } {
    const first = localDay(new Date(now.getFullYear(), now.getMonth(), 1));
    const byModel = new Map<string, { model: string; costUsd: number; runs: number; unpriced: number }>();
    let spentUsd = 0, runs = 0, unpricedRuns = 0, priced = true;
    for (const r of this.allRuns()) {
      if (localDay(r.startedAt) < first) continue;
      const m = byModel.get(r.model) ?? { model: r.model, costUsd: 0, runs: 0, unpriced: 0 };
      m.costUsd += r.costUsd; m.runs++; byModel.set(r.model, m);
      spentUsd += r.costUsd; runs++;
      if (!r.priced) { priced = false; unpricedRuns++; m.unpriced++; }
    }
    const daysGone = now.getDate();
    const daysInMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
    return {
      month: first.slice(0, 7), spentUsd, projectedUsd: daysGone ? (spentUsd / daysGone) * daysInMonth : 0, daysGone, daysInMonth, runs, unpricedRuns, priced,
      byModel: [...byModel.values()].sort((a, b) => b.costUsd - a.costUsd || b.runs - a.runs),
    };
  }

  /**
   * One row per agent per calendar day: its estimated cost, its runs, how many had no price list, and how many stopped
   * before they finished: capped (the cost or turn cap), blocked (its rules), failed (an error, or the machine slept
   * through it). Offline and model-busy runs are not counted as stopped: Garu retries those itself.
   */
  costByDay(days = 14, now = new Date()): CostDayRow[] {
    // `days` calendar days ending today: the chart draws exactly these, so the table and the headline agree with it.
    const since = localDay(new Date(dayStart(now, days - 1)));
    const buckets = new Map<string, CostDayRow>();
    for (const r of this.allRuns()) {
      const day = localDay(r.startedAt);
      if (day < since) continue;
      const key = `${day}|${r.agent}`;
      const b = buckets.get(key) ?? { day, agent: r.agent, costUsd: 0, runs: 0, unpriced: 0, capped: 0, blocked: 0, failed: 0 };
      b.costUsd += r.costUsd;
      b.runs++;
      if (!r.priced) b.unpriced++;
      if (!r.offline) {
        if (r.status === "budget_exceeded" || r.status === "max_turns") b.capped++;
        else if (r.status === "blocked") b.blocked++;
        else if (r.status === "error" || r.status === "interrupted") b.failed++;
      }
      buckets.set(key, b);
    }
    return [...buckets.values()].sort((a, b) => a.day.localeCompare(b.day) || a.agent.localeCompare(b.agent));
  }
}
