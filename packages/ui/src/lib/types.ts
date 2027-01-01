/** One rule of an agent's policy, as the Garufile has it. */
export interface PolicyRule {
  tool: string;
  action: "allow" | "ask" | "block";
  when?: Record<string, Record<string, unknown>>;
  reason?: string;
}
export type PolicyEdit =
  | { op: "set"; index: number; tool?: string; action?: PolicyRule["action"]; reason?: string | null }
  | { op: "add"; index: number; rule: PolicyRule }
  | { op: "remove"; index: number };

export type RunStatus = "running" | "parked" | "interrupted" | "ok" | "error" | "blocked" | "max_turns" | "budget_exceeded";

export interface RunSummary {
  agent: string;
  runId: string;
  startedAt: string;
  endedAt: string | null;
  status: RunStatus;
  /** Ended before the model answered because the network was down. */
  offline?: boolean;
  /** The offline run's reason was a busy model, not the network. */
  busy?: { model: string; reason: string };
  /** The tools the policy blocked, each once. */
  blocked?: string[];
  /** Calls the owner approved that the record does not confirm: an error, a block of the edited call, or no result by the end. Absent when none. */
  unconfirmed?: { tool: string; kind: "error" | "blocked" | "missing" }[];
  /** Time the run sat parked for an answer: on the clock, none of it the agent's work. */
  parkedMs?: number;
  /** With a search: where the word appears in what the agent read or wrote, a few words either side. */
  match?: string;
  /** What came of the run: the agent's own report (garu.report) or its last words; blockedCalls counted by the kernel. Absent from an older control room. */
  outcome?: { summary: string; metrics: [string, string][]; attention: string[]; blockedCalls: number; reported: boolean };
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
}

/** One ask of a run as the Inbox keeps it: the decision lives here even when the run's log never got it. */
export interface RunAsk { id: string; callId: string; tool: string; createdAt: string; expiresAt: string; decision?: { approved: boolean; by: string; at: string; note?: string; args?: Record<string, unknown> } }

export type AgentStatus = "idle" | "scheduled" | "working" | "waiting" | "needs-setup" | "paused";

export interface Agent {
  name: string;
  description: string;
  /** The job as written in the Garufile; editable from the page. */
  prompt: string;
  persona: { kind: "owl" | "fox" | "turtle" | "bee" | "cat" | "octopus" | "rabbit" | "bear" | "frog" | "penguin" | "raccoon" | "whale"; tagline?: string } | null;
  model: string | null;
  source: string | null;
  configured: boolean;
  /** ${VAR}s its tool servers need that are not set in .env. */
  needs: string[];
  /** Remote servers with auth: oauth that have no saved sign-in yet. */
  signIn: string[];
  /** Google sign-ins six days old or more: Google ends them at seven while the OAuth app is in Testing. */
  signInExpiring?: { server: string; days: number; endsAt?: string; ended?: boolean }[];
  /** Why it can't run right now, if it can't: the reasons every door (Run now, a message, an approval) answers with. */
  availability: { canRun: boolean; reasons: { kind: "env" | "signin" | "paused"; server?: string; text: string }[] };
  status: AgentStatus;
  /** The run in progress; its id is known once the recorder has written run.start. */
  inFlight: { runId: string | null; startedAt: string; turn: number; trigger: string } | null;
  pending: number;
  cron: string | null;
  /** Every cron trigger in the file, first one first; `cron` is the first. Absent on an older server. */
  crons?: string[];
  nextRun: string | null;
  /** The next two times it fires across every schedule, absolute; empty while paused or with the schedules off. */
  nextRuns?: string[];
  tools: string[];
  /** lint: rules that never win (by: the earlier rule that matches first) or name a server the Garufile doesn't have. */
  policy: { rules: number; allow: number; ask: number; block: number; list: PolicyRule[]; lint: { index: number; by?: number; server?: string }[] } | null;
  sandbox: { image: string; network: string } | null;
  budget: { maxCostUsd: number | null; free: boolean; maxRunsPerDay: number | null } | null;
  /** Today's runs have reached budget.maxRunsPerDay: nothing more starts until tomorrow. */
  capped: boolean;
  maxTurns: number | null;
  /** The Garufile gave it a notebook (memory: true). */
  memory: boolean;
  /** Kept on the schedule but skipped until resumed. */
  paused: boolean;
  runs: number;
  runsToday: number;
  costTodayUsd: number;
  lastRun: RunSummary | null;
}

/** A note the owner wrote on one of the agent's asks: what they told it, when, on which tool. */
export interface ToldNote {
  note: string;
  tool: string;
  approved: boolean;
  at: string;
  /** The arguments you changed before approving, by name. */
  edited?: string[];
}

/** One line of an agent's notebook. */
export interface MemoryNote {
  text: string;
  /** The local day it was written (YYYY-MM-DD); absent when typed into the file by hand. */
  at?: string;
}

/** This month so far and where it's heading at this pace, per model. */
export interface CostMonth {
  month: string;
  spentUsd: number;
  projectedUsd: number;
  daysGone: number;
  daysInMonth: number;
  runs: number;
  /** Runs this month on a model with no price list: in `runs`, not in `spentUsd`. */
  unpricedRuns: number;
  priced: boolean;
  byModel: { model: string; costUsd: number; runs: number; unpriced: number }[];
  /** GARU_MONTHLY_BUDGET_USD, or null when none is set. */
  budgetUsd: number | null;
  /** A push URL is set, so the budget's 80% and 100% pings go out. */
  notify: boolean;
}

export interface AgentsResponse {
  agents: Agent[];
  problems: { source: string; error: string }[];
  up: boolean;
  root: string;
  /** A public demo with made-up data: look around, answer the sample asks, nothing else. */
  demo?: boolean;
  /** The person's name as the control room knows it (--as / GARU_USER), for the greeting. */
  you?: string;
  /** Tailscale stopped serving this control room: since when, and the address that went missing. */
  reach?: { since: string; url: string } | null;
  /** The IANA zone the schedules are written in: the computer's where Garu runs. */
  tz?: string;
}

export interface Envelope {
  seq: number;
  ts: string;
  runId: string;
  agent: string;
  event: Record<string, unknown> & { type: string };
}

export interface ApprovalRequest {
  id: string;
  agent: string;
  runId: string;
  callId: string;
  tool: string;
  args: Record<string, unknown>;
  reason: string;
  createdAt: string;
  expiresAt: string;
  decision?: { approved: boolean; by: string; at: string; note?: string; args?: Record<string, unknown> };
}

export interface FeedItem {
  ts: string;
  kind: string;
  agent: string;
  runId: string;
  text: string;
  detail?: unknown;
}

export interface CostRow {
  day: string;
  agent: string;
  costUsd: number;
  runs: number;
  /** Runs on a model with no price list: counted in runs, not in costUsd. */
  unpriced: number;
  /** Runs that stopped before they finished: at the cost or turn cap, by their rules, or in an error (or the machine slept through them). Offline and busy runs are not counted. */
  capped: number;
  blocked: number;
  failed: number;
}

export interface ChatMessage {
  id: string;
  ts: string;
  role: "user" | "agent";
  text: string;
  runId?: string;
  kind: "chat" | "run" | "error";
  /** The run stopped because the model's daily quota is used up. */
  quota?: { model: string; retryAt: string; limit?: number };
}

export interface Grant {
  id: string;
  agent: string;
  tool: string;
  scope?: { key: string; value: unknown };
  createdAt: string;
  expiresAt: string;
  createdBy: string;
  revokedAt?: string;
  uses: number;
  label: string;
}

export interface Suggestion {
  id: string;
  agent: string;
  tool: string;
  approvals: number;
  lastApprovedAt: string;
  rule: { tool: string; action: "allow" | "ask" | "block"; when?: Record<string, unknown>; reason?: string };
  summary: string;
}

export interface InboxResponse {
  pending: ApprovalRequest[];
  recent: ApprovalRequest[];
  /** The last seven days' decisions, counted over every record by the day they were decided; absent from an older control room. */
  week?: { decided: number; approved: number; declined: number; expired: number };
  grants: Grant[];
  suggestions: Suggestion[];
}

/** The sign-in token plus the addresses a phone could use to reach this control room. */
export interface Pair {
  token: string;
  direct: boolean;
  addresses: { url: string; via: "tailscale" | "seen" }[];
}

/** What a pending file write would change. */
export interface WriteDiff {
  path?: string;
  isNew?: boolean;
  lines?: { t: "=" | "+" | "-"; s: string }[];
  added?: number;
  removed?: number;
  unchanged?: number;
  outside?: boolean;
  tooBig?: boolean;
  /** The file holds secrets (.env, .garu): the card shows no contents. */
  secret?: boolean;
  error?: string;
}

export interface Settings {
  version: string;
  root: string;
  up: boolean;
  user: string;
  host: string;
  port: number;
  providers: { gemini: boolean; anthropic: boolean; openai: boolean; openaiBase: string | null; ollamaHost: boolean };
  env: { name: string; set: boolean }[];
  remotes: { agent: string; source: string; server: string; url: string; local?: boolean; auth: "none" | "oauth"; signedIn: boolean | null; /** When the sign-in was made (ISO), for its age; null when none or not a sign-in. */ signedInAt: string | null }[];
  /** How this Garu can be reached from another device: Tailscale serves it, a proxy address has reached it before, or only this computer so far. */
  reachable: "tailscale" | "seen" | "none";
  notify: boolean;
  askTimeoutMin: number;
  askHoldMin: number;
  /** Run logs older than this many days are deleted once a day; null keeps everything. */
  pruneDays: number | null;
  backup: { days: number; dir: string } | null;
  /** Where backups go; the newest five, for the Settings page. */
  backupDir: string;
  backups: { name: string; at: string; bytes: number }[];
  /** The week in numbers goes to a channel on Sunday evening. */
  weekly: boolean;
  /** A budget for the month, pushed at 80% and 100%; null when none is set. */
  monthlyBudgetUsd: number | null;
  monthSpentUsd: number;
  /** required: even this computer signs in. direct: this request came from a browser on the same computer. */
  login: { required: boolean; direct: boolean; tokenPath: string };
}

/** /api/today: each agent's newest good result from the last seven days, and the week in numbers. */
/** What happened since the page last looked (GET /api/since?at=…). */
export interface SinceResponse {
  since: string;
  runs: number;
  ok: number;
  failed: number;
  offline: number;
  expired: number;
  waiting: number;
  failedRuns: { agent: string; runId: string; startedAt: string; status: string; summary: string | null }[];
  expiredAsks: { agent: string; tool: string; at: string }[];
}

/** What the New agent page offers (GET /api/new). */
export interface NewAgentOptions {
  kinds: { kind: NonNullable<Agent["persona"]>["kind"]; label: string; suggested: string; free?: string[] }[];
  schedules: { key: string; cron: string | null; label: string }[];
  models: { model: string; why: string; cap: number | null; kind?: "priced" | "unpriced" | "local" }[];
  taken: string[];
  up?: boolean;
  askTimeoutMin?: number;
  zone?: string;
}
/** The file the page would write, unwritten (POST /api/new/preview). */
export interface NewPreview {
  text: string;
  fingerprint: string;
  name: string;
  description: string;
  cron: string | null;
  nextAt: string | null;
  zone: string;
  model: string;
  kind: "priced" | "unpriced" | "local";
  cap: number | null;
  maxRunsPerDay: number | null;
  memory: boolean;
  rules: { tool: string; action: "allow" | "ask" | "block"; when?: Record<string, { matches?: string; eq?: unknown; in?: unknown[]; ignoreCase?: boolean }>; reason?: string }[];
  tools: string[];
  fs: { path: string; exists: boolean; hasIndex: boolean; madeByGaru: boolean; isFile?: boolean } | null;
  needs: string[];
  askTimeoutMin: number;
}
/** A scheduled message to an agent (GET /api/routines). */
export interface Routine {
  id: string;
  agent: string;
  message: string;
  cron?: string;
  at?: string;
  createdAt: string;
  paused?: boolean;
  lastRunAt?: string;
  lastRunId?: string;
  /** A one-off whose time passed while nothing could run it. */
  missed?: boolean;
  /** When it fires next; null when paused, missed or done. */
  nextAt: string | null;
}
/** A draft of the rules over the last 30 days of runs (POST /api/agents/:agent/policy/replay). */
export interface PolicyReplay {
  runs: number;
  calls: number;
  changed: number;
  examples: { runId: string; startedAt: string; tool: string; was: "allow" | "ask" | "block" | null; now: { action: "allow" | "ask" | "block"; ruleIndex: number; matched: string } }[];
}
/** A past run through today's rules (GET /api/runs/:agent/:run/replay). */
export interface Replay {
  calls: number;
  changed: { callId: string; tool: string; args: Record<string, unknown>; was: "allow" | "ask" | "block" | null; now: { action: "allow" | "ask" | "block"; ruleIndex: number; matched: string; reason: string } }[];
}
/** One agent a catalog offers (GET /api/catalog), with whether it is already under agents/. */
export interface CatalogAgent {
  name: string;
  kind?: NonNullable<Agent["persona"]>["kind"];
  tagline?: string;
  description: string;
  cron: string | null;
  source: string;
  readme?: string;
  needs: string[];
  signIn: string[];
  here: boolean;
}
/** The look before a shared agent lands (POST /api/install without confirm). */
export interface InstallPreview {
  name: string;
  description: string;
  lines: string[];
  /** Every value from .env the file sends somewhere: the variable's name (never its value), where it goes, whether it is set here, and the sentence. */
  sends?: { name: string; where: "header" | "url" | "env" | "arg" | "oauth"; key?: string; server: string; to: string; set: boolean; line: string }[];
  taken: boolean;
  source: string;
  kind?: NonNullable<Agent["persona"]>["kind"] | null;
  tagline?: string | null;
  cron?: string | null;
  model?: string;
  budget?: { maxCostUsd: number | null; maxRunsPerDay: number | null };
  memory?: boolean;
  needs?: string[];
  signIn?: string[];
  rules?: NewPreview["rules"];
  tools?: string[];
  text?: string;
}
/** The answers that make an agent (POST /api/agents). */
export interface NewAgentBody {
  name: string;
  kind?: string;
  tagline?: string;
  task: string;
  model: string;
  schedule: string | { cron: string };
  web: { hosts: string[] } | null;
  fs: { path: string; write: "ask" | "allow" } | null;
  webhook: { envVar: string } | null;
  maxCostUsd: number | null;
  maxRunsPerDay: number | null;
  memory: boolean;
  memoryWrite?: "ask" | "allow";
  /** The fingerprint of the preview the person read; the server refuses to write a different file. */
  fingerprint?: string;
}

export interface TodayResponse {
  results: { agent: string; runId: string; endedAt: string; summary: string | null; costUsd: number; priced: boolean; asked: number; blocked: string[]; doc: { path: string; content: string } | null }[];
  week: { runs: number; actions: number; asked: number; costUsd: number; priced: boolean; days: { day: string; runs: number; actions: number; asked: number; costUsd: number }[] };
}
