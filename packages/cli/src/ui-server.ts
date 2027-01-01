/**
 * The control room's server. Plain Node http on localhost: static files, a
 * JSON API over the flight-recorder and inbox files, run-from-the-browser,
 * and Server-Sent Events so the page is live without polling.
 *
 * With `up: true` it also runs the scheduler for every discovered agent that
 * has a cron trigger — one process for "my agents are running" and "I can
 * see them".
 */
import { createServer, type ServerResponse } from "node:http";
import { createHash } from "node:crypto";

/** Garu's own agents, whose names a template never takes even when the catalog can't be read. */
const GARU_AGENT_NAMES = ["bea", "tomay", "bull", "rook", "nudge", "atlas", "tick", "pip", "nook", "vault"];
const MODEL_KEYS: Record<string, string> = { gemini: "GEMINI_API_KEY", anthropic: "ANTHROPIC_API_KEY", openai: "OPENAI_API_KEY" };
import { createReadStream, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, statSync, watch, writeFileSync, type FSWatcher } from "node:fs";
import { basename, dirname, extname, isAbsolute, join, normalize, relative, resolve, sep } from "node:path";
import { Cron } from "croner";
import {
  type Routine,
  nextFire,
  RoutineTicker,
  RoutineStore,
  editPolicyText,
  readRun,
  replayRun,
  ChatStore,
  GrantStore,
  Inbox,
  RunStore,
  Scheduler,
  addPolicyRule,
  describeGrant,
  discoverGarufiles,
  formatRequest,
  parseDuration,
  priceFor,
  runAgent,
  scopeFor,
  suggestRules,
  withGrants,
  type ApprovalRequest,
  type DiscoveredAgent,
  type Envelope,
  type RunResult,
  missingEnv,
  isRemoteServer,
  PolicyEngine,
  lintPolicy,
  assertValidCron,
  parseGarufile,
  expandSpec,
  signInFor,
  startSignIn,
  SignInBusyError,
  type SignInFlow,
  WORKSPACE_MOUNT,
  lineDiff,
  diffStats,
  localDay,
  localTime,
  capReached,
  listParked,
  type AskAgents,
  type ParkedRun,
  Memory,
  planPrune,
  applyPrune,
  weeklyStats,
  weeklyDue,
  formatUsd,
  type WeeklyStats,
  editGarufile,
  editPolicy,
  type GarufileEdits,
  type PolicyEdit,
  claimFolder,
  FolderHeldError,
  LockUnreadableError,
  LockContendedError,
  type LockInfo,
  claimParked,
  unclaimParked,
  listResuming,
} from "@garu/kernel";

/**
 * How long a run waits in memory for an answer before it parks. Long enough that a tap on the phone
 * as the card arrives resumes without reconnecting a thing; short enough that nobody's computer is
 * held awake, with a tool server open, for an answer that comes tomorrow.
 */
export const ASK_HOLD_MS = 2 * 60_000;
/** A second push this long before an ask expires: a last call, so silence is a choice and not a miss. */
export const LAST_CALL_MS = 60 * 60_000;
/** The sweeper's pace: a decision written by `garu approve` or a request past its time is noticed within this. */
const PARKED_CHECK_MS = 30_000;
import { t, locale } from "./i18n.js";
import { VERSION } from "./version.js";
import { authenticate, clearSessionCookie, corsHeaders, isCrossSiteWrite, isDirectLoopback, isHttps, loadOrCreateToken, rotateToken, sessionCookie, tokensMatch } from "./ui-auth.js";
import { SeenHosts, tailscaleAddresses, type Address } from "./ui-addresses.js";
import { Reach } from "./ui-reach.js";
import { backupName, listBackups, planBackup, pruneBackups, writeBackup } from "./backup.js";
import { doctor } from "./doctor.js";
import { gatherFacts } from "./doctor-facts.js";
import { desktopNotify, desktopNotifyEnabled } from "./desktop.js";
import { KINDS, SCHEDULES, cronFor, fetchServerPath, isFreeModel, renderGarufile, suggestModel, type Kind, type Schedule, type ScaffoldAnswers } from "./scaffold.js";
import { CATALOG_URL, catalogUrlFor, fetchCatalog, type Catalog } from "./catalog.js";
import { describeForInstall, fetchSource, installGarufile, lookUp, resolveSource, secretFlowLine, secretFlows } from "./install.js";
import { replayAcross } from "./replay.js";

/** How long the catalog "New agent" shows is kept before it is fetched again. */
const CATALOG_CACHE_MS = 3600_000;

export interface UiServerOptions {
  port: number;
  host: string;
  /** Project root: Garufiles are discovered under here. */
  root: string;
  logRoot: string;
  inboxRoot: string;
  chatRoot: string;
  /** The agents' notebooks, one Markdown file each. */
  memoryRoot: string;
  /** The routines, one JSON file each; defaults to .garu/routines under the root. */
  routinesRoot?: string;
  grantsPath: string;
  dismissedPath: string;
  staticDir: string;
  /** How the agents address the person. */
  userName: string;
  /** Who approvals are recorded as. */
  decider: string;
  /** Also run cron schedules for discovered agents. */
  up: boolean;
  askTimeoutMs: number;
  notify?: string;
  /** Delete run logs (and settled inbox requests) older than this, at start and once a day. Unset: keep everything. */
  pruneMs?: number;
  /** A backup of .garu once a day into backupDir, kept this long; unset means none. */
  backupMs?: number;
  backupDir?: string;
  /** A Slack or Discord incoming webhook: the week in numbers is posted there on Sunday at six in the evening. */
  weeklyUrl?: string;
  /** Where the sign-in token lives (created on first start). */
  tokenPath: string;
  /** Make even the browser on this computer sign in. */
  requireLogin?: boolean;
  /** A public demo: visitors may look around and answer the sample asks; nothing runs, nothing is edited, the key never rotates. */
  demo?: boolean;
  /** The catalog "New agent" offers (Garu's own unless said otherwise) and the fetch it uses: for tests. */
  catalogUrl?: string;
  fetchFn?: typeof fetch;
  log: (line: string) => void;
}

interface LiveRun {
  /** Known once the recorder writes run.start; the agent is busy from the moment the run is asked for. */
  runId: string | null;
  startedAt: string;
  turn: number;
  trigger: string;
}

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".webmanifest": "application/manifest+json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".json": "application/json; charset=utf-8",
  ".woff2": "font/woff2",
};

/** The sentence a second process is refused with: who holds the folder, since when, and how to take over. */
export function folderHeldSentence(holder: LockInfo): string {
  const what = holder.kind === "ui" ? t("the control room on port {port}", { port: String(holder.port ?? "?") }) : t("garu up's schedules");
  return t("Garu already runs on this folder: {what}, since {time} (pid {pid}). Use it, or stop it first: `garu service stop` for the login service, Ctrl-C in its terminal otherwise.", { what, time: localTime(holder.startedAt, { date: true, seconds: false }), pid: String(holder.pid) });
}

/** The sentence when the lock is there but says nothing readable: nobody can tell whether another Garu runs here. */
export function lockUnreadableSentence(path: string, why: string): string {
  return t("Garu cannot read {path} ({why}), so it cannot tell whether another Garu runs on this folder, and will not start until it can. If none does, delete that file and start again.", { path, why });
}

/** The sentence when the lock kept changing for as long as the start looked: another start is busy with it. */
export function lockContendedSentence(path: string): string {
  return t("{path} kept changing while Garu looked at it: another Garu is starting on this folder. Wait a moment and try again.", { path });
}

/** A run refused at the gate because the agent already has one: the one failure a parked claim may be given back after. */
export class AgentBusyError extends Error {
  constructor(name: string) {
    super(t("{name} is already running", { name }));
    this.name = "AgentBusyError";
  }
}

export function startUiServer(opts: UiServerOptions): { close: () => Promise<void>; url: string; token: string; agents: number } {
  // One control room per folder: two would run every schedule twice and resume every parked run twice.
  // The lock names the holder; a lock left by a process that died is replaced on its own; one that cannot be read stops the start.
  const lockPath = join(opts.root, ".garu", "garu.lock");
  let lock: { release: () => void; held: () => boolean };
  try {
    lock = claimFolder(lockPath, { pid: process.pid, kind: "ui", port: opts.port }, {
      // The lock changed under this control room: another holder may be running the schedules. Stop, so there are never two.
      onLost: (holder) => {
        opts.log(`✖ the folder's lock was taken by another Garu${holder ? ` (pid ${holder.pid})` : ""}; this control room stops so that one runs on ${opts.root}`);
        void close().then(() => process.exit(2));
      },
    });
  } catch (e) {
    if (e instanceof FolderHeldError) throw new Error(folderHeldSentence(e.holder));
    if (e instanceof LockUnreadableError) throw new Error(lockUnreadableSentence(e.path, e.why));
    if (e instanceof LockContendedError) throw new Error(lockContendedSentence(e.path));
    throw e;
  }
  // Whatever ends this process (a port in use, an error after this point, a signal the caller turned into an exit): the lock goes with it.
  process.once("exit", () => lock.release());
  let closing: Promise<void> | undefined;
  const close = (): Promise<void> => (closing ??= closeAll());
  let closeAll: () => Promise<void> = async () => { lock.release(); };
  const store = new RunStore(opts.logRoot);
  const memory = new Memory(opts.memoryRoot);
  const chat = new ChatStore(opts.chatRoot);
  const grants = new GrantStore(opts.grantsPath);
  const dismissed = new Set<string>(existsSync(opts.dismissedPath) ? (JSON.parse(readFileSync(opts.dismissedPath, "utf8")) as string[]) : []);
  const saveDismissed = () => writeFileSync(opts.dismissedPath, JSON.stringify([...dismissed]));
  const clients = new Set<ServerResponse>();
  const live = new Map<string, LiveRun>(); // agent → in-flight run started from this process

  // --- live updates: debounce fs events into one "changed" ping ---
  let timer: NodeJS.Timeout | undefined;
  const catalogCache = new Map<string, { at: number; c: Catalog }>();
  const ping = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      for (const res of clients) res.write(`event: changed\ndata: ${Date.now()}\n\n`);
    }, 120);
  };

  const authRoot = resolve(opts.root, ".garu", "auth");

  const inbox = new Inbox({
    root: opts.inboxRoot,
    timeoutMs: opts.askTimeoutMs,
    onRequest: async (r) => {
      opts.log(`approval needed: ${formatRequest(r)}`);
      ping();
      // The computer's own screen too, for the owner who is at it: the phone push needs ntfy, this needs nothing.
      if (!opts.demo && desktopNotifyEnabled()) desktopNotify(`Garu: ${t("{agent} wants {tool}", { agent: r.agent, tool: r.tool })}`, `${t("reason: {reason}", { reason: r.reason })}. ${t("Open the inbox to decide.")}`);
      if (opts.notify) await notify(opts.notify, r, (await addresses())[0]?.url);
    },
  });
  // The demo has nothing to resume, so its sample asks wait in memory as long as they live.
  const approver = withGrants(inbox.approver(opts.demo ? {} : { holdMs: ASK_HOLD_MS }), grants);

  const watchers: FSWatcher[] = [];
  // The routines folder is made now, so a routine added from the terminal while the control room runs shows up live.
  const routinesRoot = opts.routinesRoot ?? join(opts.root, ".garu", "routines");
  if (!opts.demo) { try { mkdirSync(routinesRoot, { recursive: true }); } catch { /* read-only folder: the page still works */ } }
  for (const dir of [opts.logRoot, opts.inboxRoot, routinesRoot]) {
    if (!existsSync(dir)) continue;
    try {
      // A decision written straight into the inbox folder (`garu approve`) is a reason to look at the parked runs.
      watchers.push(watch(dir, { recursive: true }, dir === opts.inboxRoot ? () => { ping(); scheduleParkedCheck(); } : ping));
    } catch {
      /* recursive watch unsupported here; the UI still works, just not live */
    }
  }

  // --- agents: discovered Garufiles (re-read on each request so edits show up) ---
  const discover = () => discoverGarufiles(opts.root);

  /** Agents another agent may ring: those with a webhook door. The door is the owner's say-so. */
  const hasDoor = (x: DiscoveredAgent) => x.garufile.triggers.some((tr) => tr.webhook);
  /**
   * How a run reaches the other agents. `hop` is how many asks deep this run already is: a run a person
   * or a schedule started is 0, the agent it asks runs at 1, and so on, up to MAX_ASK_HOPS.
   */
  /** A sign-in's state: present and inside Google's seven days, missing, or past them (the next call will fail). */
  const signInState = (tl: DiscoveredAgent["garufile"]["tools"][number]): "ok" | "missing" | "ended" | "n/a" => {
    if (tl.auth !== "oauth") return "n/a";
    const p = signInFor(tl, authRoot);
    if (!p.signedIn()) return "missing";
    const at = p.signedInAt();
    const google = /^https:\/\/accounts\.google\.com/.test(tl.oauth?.issuer ?? "");
    return google && at && at.getTime() + 7 * 86_400_000 <= Date.now() ? "ended" : "ok";
  };
  /**
   * Why an agent can't run right now, every reason: a key missing from .env, a sign-in it never had or that Google
   * ended, a pause. One source for every door (Run now, a message, a webhook, another agent's ask, an approval) and
   * for the page, so nothing offers a run that would stop at its first tool call.
   */
  const availabilityOf = (a: DiscoveredAgent): { kind: "env" | "signin" | "paused"; server?: string; text: string }[] => {
    const g = a.garufile;
    const out: { kind: "env" | "signin" | "paused"; server?: string; text: string }[] = [];
    if (opts.demo) return out;
    if (g.paused) out.push({ kind: "paused", text: t("{name} is paused; resume it on its page first", { name: g.name }) });
    const keys = missingEnv(g.tools, process.env);
    if (keys.length) out.push({ kind: "env", text: t("{name} needs {keys} in .env", { name: g.name, keys: keys.join(", ") }) });
    for (const tl of g.tools) {
      const st = signInState(tl);
      if (st === "missing") out.push({ kind: "signin", server: tl.name, text: t("{name} needs a sign-in to {server} first", { name: g.name, server: tl.name }) });
      else if (st === "ended") out.push({ kind: "signin", server: tl.name, text: t("{name}'s {server} sign-in ended; sign in again first", { name: g.name, server: tl.name }) });
    }
    return out;
  };
  const unavailable = (a: DiscoveredAgent): string | null => availabilityOf(a)[0]?.text ?? null;
  /** The day's cap, once reached: the sentence every door answers with, and the log line. */
  const cappedToday = (a: DiscoveredAgent): string | null => {
    const c = capReached(a.garufile, store);
    return c ? t("{name} has already run {runs} times today (its cap is {cap} a day); it can run again tomorrow", { name: a.garufile.name, runs: c.runs, cap: c.cap }) : null;
  };

  const askFrom = (asker: DiscoveredAgent, hop: number): AskAgents => ({
    agents: () => discover().agents.filter((x) => x.garufile.name !== asker.garufile.name && hasDoor(x)).map((x) => x.garufile.name),
    ask: async (target, message) => {
      const agents = discover().agents;
      const refusal = askRefusal({ asker: asker.garufile.name, target, hop, agents: agents.map((x) => ({ name: x.garufile.name, door: hasDoor(x) })), busy: live.has(target) });
      if (refusal) throw new Error(refusal);
      const to = agents.find((x) => x.garufile.name === target)!;
      const why = unavailable(to);
      if (why) throw new Error(why);
      const capped = cappedToday(to);
      if (capped) throw new Error(capped);
      opts.log(`▶ ${target} (asked by ${asker.garufile.name})`);
      const input = `Another of your owner's agents, "${asker.garufile.name}", asks you:\n\n${message}\n\nAnswer it in your reply: what you write is what ${asker.garufile.name} gets back. Use your tools as your standing instructions allow, and nothing beyond them.`;
      const r = await startRun(to, `ask:${asker.garufile.name}`, input, undefined, hop + 1);
      opts.log(r.status === "parked" ? `⏸ ${target}: parked on an ask of its own; ${asker.garufile.name} goes on without it` : `■ ${target}: ${r.status} in ${r.turns} turn(s)`);
      return { status: r.status, output: r.output };
    },
  });

  /**
   * One run, fresh or resumed. `hop` is the ask depth (kept in the parked state, so a resumed run
   * keeps it); `resume` is a parked run's saved state, with the inbox's answers looked up here.
   */
  const startRun = async (a: DiscoveredAgent, trigger: string, input?: string, dueAt?: Date, hop = 0, resume?: ParkedRun): Promise<RunResult> => {
    const name = a.garufile.name;
    // A resumed run is the same run, not another; everything else counts against the day's cap.
    if (!resume) {
      const capped = cappedToday(a);
      if (capped) throw new Error(capped);
    }
    // The one gate every door goes through (Run now, chat, webhook, ask, routine, cron, a parked resume):
    // an agent with a run in flight is refused here, whatever the route checked before its await.
    if (live.has(name)) throw new AgentBusyError(name);
    const started = new Date().toISOString();
    // Busy from this very moment, before the first await: a second start in the same instant sees it
    // and is refused, instead of two runs of the same agent racing each other.
    live.set(name, { runId: null, startedAt: started, turn: 0, trigger });
    const sink = (e: Envelope) => {
      const l = live.get(name);
      if (!l) return;
      if (e.event.type === "run.start") l.runId = e.runId;
      else if (e.event.type === "model.turn") l.turn = e.event.turn;
    };
    let result: RunResult | undefined;
    try {
      const answers: Record<string, { approved: boolean; by: string; note?: string; args?: Record<string, unknown> }> = {};
      if (resume) {
        for (const s of resume.step) {
          if (s.kind !== "waiting") continue;
          const d = inbox.get(s.call.requestId)?.decision;
          if (d) answers[s.call.requestId] = { approved: d.approved, by: d.by, ...(d.note ? { note: d.note } : {}), ...(d.args ? { args: d.args } : {}) };
        }
      }
      result = await runAgent({
        garufile: a.garufile, logRoot: opts.logRoot, approver, trigger, sink, ask: askFrom(a, hop), memory,
        park: !opts.demo, host: { hop },
        ...(input ? { input } : {}), ...(dueAt ? { dueAt } : {}), ...(opts.userName && opts.userName !== "you" ? { owner: opts.userName } : {}),
        ...(resume ? { resume: { parked: resume, answers } } : {}),
      });
      return result;
    } catch (e) {
      chat.append(name, { role: "agent", kind: "error", text: (e as Error).message });
      if (trigger !== "chat") void pushFailure(name, undefined, "error", (e as Error).message);
      throw e;
    } finally {
      // The thread is the agent's diary: a chat reply for chat runs, a short entry for everything else.
      // A parked run writes nothing yet: its entry comes when it resumes and finishes.
      if (result && result.status === "parked") opts.log(`⏸ ${name}: parked, waiting for your answer in the inbox (${result.parked?.requests.join(", ")})`);
      else if (result) {
        const text = result.output?.trim() || `run ${result.status} with nothing to say`;
        // A run the network cut off before it changed anything is a diary entry, not a red one: the schedule runs it again.
        chat.append(name, { role: "agent", kind: trigger === "chat" ? (result.status === "ok" ? "chat" : "error") : result.status === "ok" || result.offline ? "run" : "error", text, runId: result.runId, ...(result.quota ? { quota: result.quota } : {}) });
        if (trigger !== "chat" && result.status !== "ok" && !result.offline) void pushFailure(name, result.runId, result.status, text);
      }
      live.delete(name);
      ping();
    }
  };

  /**
   * Parked runs come back here: once every request a run waited on has its answer (or ran out of
   * time), and the agent is free, the run is started again from its saved state. Runs the service
   * never knew (a restart in between) are found the same way: the state is a file.
   */
  const unresumable = new Set<string>();
  // Asks already given their last call, so each gets one. A restart may repeat one; that's the whole cost.
  const lastCalled = new Set<string>();
  /** Each Google sign-in of an agent, with its age in days: Google ends one at seven while the OAuth app is in Testing. */
  const googleSignIns = (g: DiscoveredAgent["garufile"]) =>
    g.tools.flatMap((tl) => {
      if (tl.auth !== "oauth" || !/^https:\/\/accounts\.google\.com/.test(tl.oauth?.issuer ?? "")) return [];
      const at = signInFor(tl, authRoot).signedInAt();
      return at ? [{ server: tl.name, at, days: Math.floor((Date.now() - at.getTime()) / 86_400_000), endsAt: new Date(at.getTime() + 7 * 86_400_000) }] : [];
    });
  // A push on day six, once per sign-in: the sign-ins pinged are kept in a file, so a restart doesn't ring twice.
  const signInPingsPath = join(opts.root, ".garu", "signin-pings.json");
  // A run that stopped on its own (an error, the cost or turn cap, a block) is pushed to the phone once a day
  // per agent, with the reason in a sentence and a link to the run; never one Garu retries itself (offline,
  // model busy), never a chat reply the owner is reading anyway. The day each agent was pinged is kept in a file.
  const failPingsPath = join(opts.root, ".garu", "fail-pings.json");
  const pushFailure = async (name: string, runId: string | undefined, status: string, reason: string) => {
    if (!opts.notify || opts.demo) return;
    let sent: Record<string, string> = {};
    try { sent = JSON.parse(readFileSync(failPingsPath, "utf8")) as Record<string, string>; } catch { /* none yet */ }
    const today = localDay(new Date());
    if (sent[name] === today) return;
    sent[name] = today;
    writeFileSync(failPingsPath, JSON.stringify(sent));
    const short = reason.replace(/\s+/g, " ").trim().slice(0, 240);
    const why = status === "budget_exceeded" ? t("{agent}'s run stopped at its cost cap.", { agent: name })
      : status === "max_turns" ? t("{agent}'s run stopped at its turn cap.", { agent: name })
      : status === "blocked" ? t("{agent}'s run was blocked: {reason}", { agent: name, reason: short })
      : t("{agent}'s run failed: {reason}", { agent: name, reason: short });
    await pushText(opts.notify, `Garu: ${name} stopped`, `${why}\n${t("Once a day per agent; the run's page has the whole story.")}`, (await addresses())[0]?.url, "warning", runId ? `/#/run/${encodeURIComponent(name)}/${encodeURIComponent(runId)}` : `/#/agent/${encodeURIComponent(name)}`);
  };
  // The phone's way in: when Tailscale stops serving us, say so once, in the log, on Home, and on the phone (ntfy needs no Tailscale).
  const reach = new Reach(join(opts.root, ".garu", "reach.json"));
  const checkReach = async () => {
    const ev = reach.note(await tailscaleAddresses(opts.port));
    if (ev === "back") opts.log("📶 Tailscale is serving the control room again; the phone can reach it");
    if (ev !== "lost") return;
    const since = localTime(reach.lost()!.since, { seconds: false });
    opts.log(`📵 Tailscale stopped serving the control room (${since}); the phone and the demos can't reach it until it's back`);
    if (opts.notify) await pushText(opts.notify, "Garu: your phone can't reach your computer", t("Tailscale stopped serving Garu at {time}. Open Tailscale on the computer and it comes back on its own.", { time: since }), undefined, "no_mobile_phones");
  };
  const checkSignIns = () => {
    if (!opts.notify) return;
    let pinged: Record<string, string> = {};
    try { pinged = JSON.parse(readFileSync(signInPingsPath, "utf8")) as Record<string, string>; } catch { /* none yet */ }
    const due: { agent: string; server: string; days: number; key: string }[] = [];
    for (const a of discover().agents) {
      for (const s of googleSignIns(a.garufile)) {
        const key = `${a.garufile.name}/${s.server}@${s.at.toISOString()}`;
        if (s.days >= 6 && !pinged[key]) due.push({ agent: a.garufile.name, server: s.server, days: s.days, key });
      }
    }
    if (!due.length) return;
    for (const d of due) {
      pinged[d.key] = new Date().toISOString();
      opts.log(`🔑 ${d.agent}: its ${d.server} sign-in is ${d.days} days old and Google ends it at 7; push sent`);
    }
    try { writeFileSync(signInPingsPath, JSON.stringify(pinged, null, 2) + "\n"); } catch { /* best effort */ }
    void addresses().then(async (addr) => {
      for (const d of due) {
        const body = `${t("{agent}'s {server} sign-in is {days} days old; Google ends it at 7. Sign in again on your computer.", { agent: d.agent, server: d.server, days: d.days })}\n\n${addr[0]?.url ? t("Tap to review.") : ""}`;
        await pushText(opts.notify!, `Garu: sign-in expiring (${d.agent})`, body.trimEnd(), addr[0]?.url, "key");
      }
    }).catch(() => {});
  };
  // A budget for the month (GARU_MONTHLY_BUDGET_USD): the phone hears at 80% and at 100%, once each per month.
  // The month and the levels already pushed live in a file, so a restart doesn't ring twice.
  const budgetPingsPath = join(opts.root, ".garu", "budget-pings.json");
  const monthlyBudget = () => { const n = Number(process.env["GARU_MONTHLY_BUDGET_USD"] ?? ""); return Number.isFinite(n) && n > 0 ? n : null; };
  const checkBudget = () => {
    const budget = monthlyBudget();
    if (!budget || !opts.notify || opts.demo) return;
    const m = store.costThisMonth();
    let sent: { month: string; levels: number[] } = { month: m.month, levels: [] };
    try { const r = JSON.parse(readFileSync(budgetPingsPath, "utf8")) as { month: string; levels: number[] }; if (r.month === m.month) sent = r; } catch { /* none yet */ }
    const due = [80, 100].filter((level) => m.spentUsd >= (budget * level) / 100 && !sent.levels.includes(level));
    if (!due.length) return;
    sent.levels.push(...due);
    try { writeFileSync(budgetPingsPath, JSON.stringify(sent) + "\n"); } catch { /* best effort */ }
    const level = Math.max(...due);
    const body = level >= 100
      ? t("{spent} spent this month, past the {budget} budget. The agents keep running; lower their caps or pause them from their pages.", { spent: formatUsd(m.spentUsd), budget: formatUsd(budget) })
      : t("{spent} spent this month, 80% of the {budget} budget; {projected} by the end at this pace.", { spent: formatUsd(m.spentUsd), budget: formatUsd(budget), projected: formatUsd(m.projectedUsd) });
    opts.log(`💸 ${body}`);
    void addresses().then((addr) => pushText(opts.notify!, level >= 100 ? "Garu: over this month's budget" : "Garu: 80% of this month's budget", body, addr[0]?.url, "moneybag", "/#/cost")).catch(() => {});
  };
  const checkParked = () => {
    if (opts.demo) return;
    for (const r of inbox.expireOverdue()) opts.log(`✖ ${r.agent}: nobody answered about ${r.tool} in time (${r.id}); declined`);
    checkSignIns();
    checkBudget();
    void checkReach().catch(() => {});
    if (opts.notify) {
      const soon = Date.now() + LAST_CALL_MS;
      const due = inbox.pending().filter((r) => !lastCalled.has(r.id) && Date.parse(r.expiresAt) <= soon);
      if (due.length) {
        for (const r of due) {
          lastCalled.add(r.id);
          opts.log(`⏳ ${r.agent}: still waiting on ${r.tool} (${r.id}); last call sent, it expires ${localTime(r.expiresAt, { seconds: false })}`);
        }
        // One address lookup for the batch; the pushes go out one after another.
        void addresses().then(async (a) => { for (const r of due) await notify(opts.notify!, r, a[0]?.url, "last-call"); }).catch(() => {});
      }
    }
    for (const p of listParked(opts.logRoot)) {
      if (live.has(p.agent)) continue;
      if (!p.step.every((s) => s.kind === "done" || inbox.get(s.call.requestId)?.decision)) continue;
      const a = discover().agents.find((x) => x.garufile.name === p.agent);
      if (!a) {
        if (!unresumable.has(p.runId)) opts.log(`✖ ${p.agent}: a parked run has its answer but no Garufile to resume with (${p.runId})`);
        unresumable.add(p.runId);
        continue;
      }
      const hop = typeof p.host?.["hop"] === "number" ? (p.host["hop"] as number) : 0;
      // The claim renames the state file: of two processes looking at the same folder, one gets the run.
      const claimed = claimParked(opts.logRoot, p.agent, p.runId);
      if (!claimed) continue;
      opts.log(`▶ ${p.agent} (resuming ${p.runId}: your answer came)`);
      void startRun(a, claimed.trigger, claimed.input, claimed.dueAt ? new Date(claimed.dueAt) : undefined, hop, claimed)
        .then((r) => opts.log(r.status === "parked" ? `⏸ ${p.agent}: parked again` : `■ ${p.agent}: ${r.status} in ${r.turns} turn(s)`))
        // Refused at the gate (the agent got busy meanwhile): the claim goes back and the next sweep tries again. Any other
        // failure leaves the run under its claimed name, named once: a run that fails before it starts would otherwise be
        // tried every half minute for ever, and one that failed later may already have sent its approved call.
        .catch((e: unknown) => {
          if (e instanceof AgentBusyError) { unclaimParked(opts.logRoot, p.agent, p.runId); opts.log(`↷ ${p.agent}: busy, the resume of ${p.runId} waits`); return; }
          opts.log(`✖ ${p.agent}: the resume of ${p.runId} failed: ${(e as Error).message}. It is not started again on its own; garu doctor lists it.`);
        });
    }
  };
  let parkedTimer: NodeJS.Timeout | undefined;
  const scheduleParkedCheck = () => {
    clearTimeout(parkedTimer);
    parkedTimer = setTimeout(checkParked, 300);
  };
  const parkedTicker = opts.demo ? undefined : setInterval(checkParked, PARKED_CHECK_MS);
  parkedTicker?.unref();
  // A run claimed for resuming by a control room that died before starting it: never started again on its
  // own, since its approved call may already have gone out. Said once, here, so the owner reads the log.
  if (!opts.demo) for (const r of listResuming(opts.logRoot)) opts.log(`⚠ ${r.agent}: the resume of ${r.runId} was cut off before it finished; it is not started again on its own, since its approved call may already have gone out. Its log shows where it stopped.`);

  // --- optional scheduler ---
  let scheduler: Scheduler | undefined;
  let scheduled = 0;
  if (opts.up) {
    scheduler = new Scheduler({
      // Re-read the Garufile at fire time so policy edits apply without a restart.
      runner: (a, trigger, dueAt) => {
        const fresh = discover().agents.find((x) => x.garufile.name === a.garufile.name) ?? (a as DiscoveredAgent);
        return startRun(fresh, trigger, undefined, dueAt);
      },
      // A Mac that was asleep or off at fire time still gets its run, once, labelled catch-up.
      catchUp: {
        lastRunAt: (agent) => {
          const r = store.lastScheduledRun(agent);
          return r ? new Date(r.startedAt) : null;
        },
      },
      // A run started from the control room or chat is just as much "running" as a scheduled one.
      isBusy: (name) => live.has(name),
      onEvent: (e) => {
        if (e.type === "fire") opts.log(`▶ ${e.agent} (cron ${e.cron}${e.dueAt ? `, ${Math.round((Date.now() - e.dueAt.getTime()) / 60_000)} min late` : ""})`);
        else if (e.type === "offline") opts.log(e.reason === "busy" ? `⏸ ${e.agent}: the model is busy, will try again in 10 min` : `⏸ ${e.agent}: no network, will catch up`);
        else if (e.type === "catch-up") opts.log(`↺ ${e.agent}: missed ${e.missedAt.toLocaleTimeString()} (cron ${e.cron}), catching up`);
        else if (e.type === "run.done") opts.log(`■ ${e.agent}: ${e.result.status} in ${e.result.turns} turn(s)`);
        else if (e.type === "run.failed") opts.log(`✖ ${e.agent}: ${e.error}`);
        else if (e.type === "skip.overlap") opts.log(`↷ ${e.agent}: still running, skipped`);
      },
    });
    const all = discover().agents;
    const ready = all.filter((a) => {
      const needs = missingEnv(a.garufile.tools, process.env);
      const signIn = a.garufile.tools.filter((t) => t.auth === "oauth" && !signInFor(t, authRoot).signedIn()).map((t) => t.name);
      const hasCron = a.garufile.triggers.some((t) => t.cron);
      if (needs.length && hasCron) opts.log(`${a.garufile.name}: not scheduled — needs ${needs.join(", ")} in .env`);
      if (signIn.length && hasCron) opts.log(`${a.garufile.name}: not scheduled — sign in first: garu auth ${a.source} ${signIn[0]}`);
      return needs.length === 0 && signIn.length === 0;
    });
    scheduled = scheduler.start(ready);
  }
  // Routines: scheduled messages to an agent, made from the page or the phone. They run when the schedules do
  // (--up), the way a cron does; without --up they wait, and the page says so.
  const routines = new RoutineStore(routinesRoot);
  const routineTicker = opts.up && !opts.demo ? new RoutineTicker({
    store: routines,
    hasAgent: (name) => discover().agents.some((x) => x.garufile.name === name),
    isBusy: (name) => live.has(name),
    run: async (r, input, dueAt) => {
      const a = discover().agents.find((x) => x.garufile.name === r.agent)!;
      const capped = capReached(a.garufile, store);
      if (capped) throw new Error(t("{name} has already run {runs} times today (its cap is {cap} a day); it can run again tomorrow", { name: r.agent, runs: capped.runs, cap: capped.cap }));
      const result = await startRun(a, `routine:${r.id}`, input, dueAt);
      return { runId: result.runId };
    },
    onEvent: (e) => {
      if (e.type === "fire") opts.log(`▶ ${e.routine.agent} (routine ${e.routine.id}${e.late ? `, due ${e.dueAt.toLocaleTimeString()}` : ""})`);
      else if (e.type === "skip.busy") opts.log(`↷ ${e.routine.agent}: busy, routine ${e.routine.id} waits`);
      else if (e.type === "skip.gone") opts.log(`✖ routine ${e.routine.id}: no agent called ${e.routine.agent}`);
      else if (e.type === "missed") opts.log(`✖ routine ${e.routine.id} for ${e.routine.agent}: its time passed while nothing could run it`);
      else if (e.type === "failed") opts.log(`✖ routine ${e.routine.id}: ${e.error}`);
      ping();
    },
  }) : undefined;
  routineTicker?.start();
  // Parked runs whose answer came while Garu was down resume now.
  scheduleParkedCheck();

  // Old runs go at start and once a day, when a keep window is set. Never in the demo.
  const prune = () => {
    if (!opts.pruneMs || opts.demo) return;
    try {
      const plan = planPrune({ logRoot: opts.logRoot, inboxRoot: opts.inboxRoot, chatRoot: opts.chatRoot, keepMs: opts.pruneMs });
      if (!plan.runs.length && !plan.requests.length && !plan.chats.length) return;
      const n = applyPrune(plan);
      opts.log(`🧹 pruned ${n.runs} run log(s), ${n.requests} settled inbox request(s) and ${n.messages} chat message(s) older than ${Math.round(opts.pruneMs / 86_400_000)} days`);
    } catch (e) {
      opts.log(`✖ prune: ${(e as Error).message}`);
    }
  };
  prune();
  const pruneTicker = opts.pruneMs && !opts.demo ? setInterval(prune, 24 * 3600_000) : undefined;
  pruneTicker?.unref();

  // A backup a day, into a folder beside .garu (or wherever --backup-dir points: a synced folder is the point), older ones pruned; never in the demo.
  // Where backups go: the --backup-dir, or .garu-backups beside .garu for the ones made from the page.
  const backupDir = opts.backupDir ?? join(opts.root, ".garu-backups");
  const backupsList = () => listBackups(backupDir).slice(0, 5).map((b) => ({ name: basename(b.file), at: b.at.toISOString(), bytes: statSync(b.file).size }));
  const backup = async () => {
    if (!opts.backupMs || !opts.backupDir || opts.demo) return;
    try {
      const newest = listBackups(opts.backupDir)[0];
      if (newest && Date.now() - newest.at.getTime() < 20 * 3600_000) return; // today's is there
      const plan = planBackup(opts.root);
      const file = join(opts.backupDir, backupName());
      await writeBackup(plan, file);
      const gone = pruneBackups(opts.backupDir, opts.backupMs);
      opts.log(`💾 backup written: ${file} (${plan.runs} run(s), ${(plan.bytes / 1_048_576).toFixed(1)} MB before packing)${gone ? `; ${gone} older one(s) removed` : ""}`);
    } catch (e) {
      opts.log(`✖ backup: ${(e as Error).message}`);
    }
  };
  void backup();
  const backupTicker = opts.backupMs && !opts.demo ? setInterval(() => void backup(), 6 * 3600_000) : undefined;
  backupTicker?.unref();

  // The week in numbers, posted on Sunday evening to the channel named in the env. The Sundays already
  // posted are kept in a file, so a restart that evening doesn't post twice.
  const weeklyPostedPath = join(opts.root, ".garu", "weekly-posted.json");
  const postWeekly = async () => {
    // To the channel when one is set; to the phone through ntfy otherwise, so the Sunday numbers reach the owner either way.
    if ((!opts.weeklyUrl && !opts.notify) || opts.demo) return;
    let posted: string[] = [];
    try { posted = JSON.parse(readFileSync(weeklyPostedPath, "utf8")) as string[]; } catch { /* none yet */ }
    const key = weeklyDue(new Date(), new Set(posted));
    if (!key) return;
    posted.push(key);
    try { writeFileSync(weeklyPostedPath, JSON.stringify(posted) + "\n"); } catch { /* best effort */ }
    const text = weeklyText(weeklyStats(store, { memory, inbox, agents: discover().agents.map((a) => a.garufile.name) }));
    if (!opts.weeklyUrl) {
      await pushText(opts.notify!, "Garu: the week in numbers", text, (await addresses())[0]?.url, "calendar");
      opts.log("📬 the week in numbers pushed to the phone");
      return;
    }
    const r = await postToChannel(opts.weeklyUrl, text);
    opts.log(r.ok ? `📬 the week in numbers posted to ${r.host}` : `✖ weekly note: ${r.error}`);
  };
  void postWeekly();
  const weeklyTicker = opts.weeklyUrl && !opts.demo ? setInterval(() => void postWeekly(), 3600_000) : undefined;
  weeklyTicker?.unref();

  const agentView = (a: DiscoveredAgent | undefined, name: string) => {
    const g = a?.garufile;
    const runs = store.runs(name);
    const today = localDay(new Date());
    const todays = runs.filter((r) => localDay(r.startedAt) === today);
    const pending = inbox.pending().filter((p) => p.agent === name);
    const inFlight = live.get(name);
    // Every cron trigger the file has (Nudge has two: 21:00 and 23:00); `cron` stays the first for the callers that know one.
    const crons = (g?.triggers ?? []).map((t) => t.cron).filter((c): c is string => typeof c === "string" && c.length > 0);
    const cron = crons[0] ?? null;
    // The next two times it fires, across every schedule, as absolute instants on this computer's clock: the page shows
    // them in the viewer's own zone, so a phone away from home reads the right moment.
    const nextRuns: string[] = [];
    if (crons.length && (opts.up || opts.demo) && !g?.paused) {
      for (const c of crons) {
        try { nextRuns.push(...new Cron(c, { paused: true }).nextRuns(2).map((d) => d.toISOString())); }
        catch { /* invalid cron already reported by validate */ }
      }
      nextRuns.sort();
      nextRuns.splice(2);
    }
    const nextRun: string | null = nextRuns[0] ?? null;
    // The demo has no keys or sign-ins and never will; it shows its agents as ready, not as waiting for setup.
    const needs = g && !opts.demo ? missingEnv(g.tools, process.env) : [];
    const signIn = g && !opts.demo ? g.tools.filter((t) => t.auth === "oauth" && !signInFor(t, authRoot).signedIn()).map((t) => t.name) : [];
    // Google ends a sign-in after seven days while the OAuth app is in Testing (docs/google.md). From the
    // sixth day the home screen says so, so the owner signs in again before a morning run fails.
    // The page gets when it ends and whether it already has; the agent's status stays its schedule (the connection is a
    // separate fact, shown as one).
    const signInExpiring = g && !opts.demo ? googleSignIns(g).filter((s) => s.days >= 6).map(({ server, days, endsAt }) => ({ server, days, endsAt: endsAt.toISOString(), ended: endsAt.getTime() <= Date.now() })) : [];
    const status = pending.length ? "waiting" : inFlight ? "working" : g?.paused ? "paused" : needs.length || signIn.length ? "needs-setup" : cron && (opts.up || opts.demo) ? "scheduled" : "idle";
    const price = g ? (g.budget.pricing ?? priceFor(g.model)) : null;
    return {
      name,
      description: g?.description ?? "",
      prompt: g?.prompt ?? "",
      persona: g?.persona ?? null,
      model: g?.model ?? runs[0]?.model ?? null,
      source: a?.source ?? null,
      configured: Boolean(g),
      needs,
      signIn,
      signInExpiring,
      // Why it can't run right now, if it can't: the same reasons every door answers with.
      availability: g && a ? (() => { const reasons = availabilityOf(a); return { canRun: reasons.length === 0, reasons }; })() : { canRun: false, reasons: [] },
      status,
      inFlight: inFlight ?? null,
      pending: pending.length,
      cron,
      crons,
      nextRun,
      nextRuns,
      tools: g?.tools.map((t) => t.name) ?? [],
      policy: g ? { rules: g.policy.length, allow: g.policy.filter((r) => r.action === "allow").length, ask: g.policy.filter((r) => r.action === "ask").length, block: g.policy.filter((r) => r.action === "block").length, list: g.policy, lint: lintPolicy(g.policy, g.tools.map((tl) => tl.name)) } : null,
      sandbox: g?.sandbox ? { image: g.sandbox.image, network: g.sandbox.network } : null,
      budget: g ? { maxCostUsd: g.budget.maxCostUsd ?? null, free: price ? price.inputPerMTok === 0 && price.outputPerMTok === 0 : false, maxRunsPerDay: g.budget.maxRunsPerDay ?? null } : null,
      capped: Boolean(g?.budget.maxRunsPerDay && todays.filter((r) => !r.offline).length >= g.budget.maxRunsPerDay),
      maxTurns: g?.maxTurns ?? null,
      memory: g?.memory ?? false,
      paused: g?.paused ?? false,
      runs: runs.length,
      runsToday: todays.length,
      costTodayUsd: todays.reduce((s, r) => s + r.costUsd, 0),
      lastRun: runs[0] ?? null,
    };
  };

  let token = loadOrCreateToken(opts.tokenPath);
  const requireLogin = Boolean(opts.requireLogin);
  const seen = new SeenHosts();
  /** Where a phone can reach us: Tailscale's address if it serves us, plus any proxy address already used. */
  const addresses = async (): Promise<Address[]> => {
    const ts = await tailscaleAddresses(opts.port);
    const out: Address[] = ts.map((url) => ({ url, via: "tailscale" as const }));
    for (const url of seen.list()) if (!ts.includes(url)) out.push({ url, via: "seen" });
    return out;
  };

  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);
    const path = url.pathname;
    try {
      // --- the Garu app calls from its own origin ---
      for (const [k, v] of Object.entries(corsHeaders(req))) res.setHeader(k, v);
      if (req.method === "OPTIONS") { res.writeHead(204); return void res.end(); }
      // --- who is this? ---
      if (isCrossSiteWrite(req)) return json(res, { error: t("cross-site request refused") }, 403);
      const linkToken = url.searchParams.get("token");
      if (linkToken !== null && !path.startsWith("/api/")) {
        // A sign-in link (the QR code, or the one printed at start): set the cookie, then show the clean URL.
        if (!tokensMatch(linkToken, token)) {
          res.writeHead(403, { "content-type": "text/plain; charset=utf-8" });
          return void res.end("That sign-in link is not valid for this control room. Open Settings → Your phone & other devices on the computer running garu and press Show pairing code to get a fresh one.\n");
        }
        url.searchParams.delete("token");
        seen.note(req.headers);
        res.writeHead(302, { location: url.pathname + url.search, "set-cookie": sessionCookie(token, isHttps(req)), "cache-control": "no-store" });
        return void res.end();
      }
      if (path === "/api/login" && req.method === "POST") {
        const body = (await readBody(req)) as { token?: string };
        if (typeof body.token !== "string" || !tokensMatch(body.token.trim(), token)) return json(res, { error: t("that token is not right") }, 403);
        res.setHeader("set-cookie", sessionCookie(token, isHttps(req)));
        return json(res, { ok: true });
      }
      if (path === "/api/logout" && req.method === "POST") {
        res.setHeader("set-cookie", clearSessionCookie());
        return json(res, { ok: true });
      }
      if (path.startsWith("/api/")) {
        const who = authenticate(req, url, token, requireLogin);
        if (who !== "ok") return json(res, { error: who === "bad" ? t("wrong token") : t("sign in"), signIn: true }, 401);
        seen.note(req.headers); // an address that reached us with the right token is one a phone can use
      }
      // The demo is read-only apart from a plain approve or deny of a sample ask: no runs, no chat, no
      // Garufile edits, no grants (a 24h approve is refused below), no dismissals, no bulk decisions, no new key.
      if (opts.demo && req.method === "POST" && path !== "/api/new/preview" && !/^\/api\/inbox\/[a-z0-9]+\/(approve|deny)$/.test(path)) {
        return json(res, { error: t("This is the demo: it can't do that. Garu on your own computer can.") }, 403);
      }
      if (path === "/api/pair" && req.method === "POST") {
        // A new key. Whoever asked stays signed in (fresh cookie); every other device is out.
        token = rotateToken(opts.tokenPath);
        opts.log("sign-in token rotated from the control room; other devices must sign in again");
        res.setHeader("set-cookie", sessionCookie(token, isHttps(req)));
        return json(res, { token, direct: isDirectLoopback(req), addresses: await addresses() });
      }
      if (path === "/api/pair") {
        // Only for someone already in: the token, so the QR code on Settings can carry it to a phone.
        return json(res, { token, direct: isDirectLoopback(req), addresses: await addresses() });
      }

      if (path === "/api/events") return sse(res, clients, servedBuild(opts.staticDir));

      // "New agent" on the desktop: the questions `garu new` asks, as a form. GET /api/new is what the form offers;
      // POST /api/agents writes the Garufile (the same scaffold, the same closed policy) and schedules it.
      if (path === "/api/new") {
        const taken = new Set(discover().agents.map((a) => a.garufile.name));
        // A template's name never takes one of Garu's own agents' names: "Watch a repo" is never a second Rook.
        const reserved = new Set([...GARU_AGENT_NAMES, ...[...catalogCache.values()].flatMap((k) => k.c.agents.map((a) => a.name))]);
        const free = (kind: Kind) => KINDS[kind].names.filter((n) => !taken.has(n) && !reserved.has(n));
        return json(res, {
          // With every name of a face taken, the suggestion is still free: "rabbit-2", never a name that would answer 409.
          kinds: (Object.keys(KINDS) as Kind[]).map((kind) => ({ kind, label: KINDS[kind].label, suggested: free(kind)[0] ?? KINDS[kind].names.find((n) => !taken.has(n)) ?? spare(kind, taken), free: free(kind) })),
          schedules: (Object.keys(SCHEDULES) as Exclude<Schedule, { cron: string }>[]).map((key) => ({ key, cron: SCHEDULES[key].cron, label: SCHEDULES[key].label })),
          models: suggestModel(process.env).map((m) => ({ ...m, cap: isFreeModel(m.model) || !priceFor(m.model) ? null : 0.05, kind: modelKind(m.model) })),
          taken: [...taken].sort(),
          up: Boolean(opts.up || opts.demo),
          askTimeoutMin: Math.round((opts.askTimeoutMs ?? 24 * 60 * 60_000) / 60_000),
          zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        });
      }
      // The file the page would write, rendered and parsed but never written, with the facts the summary needs: the
      // first fire, the folder as it stands, the keys it would need, and a fingerprint the create must match.
      if (path === "/api/new/preview" && req.method === "POST") {
        const got = answersFrom((await readBody(req)) as Record<string, unknown>);
        if ("error" in got) return json(res, { error: got.error }, got.status);
        return json(res, previewOf(got.answers, got.text, got.cron));
      }
      if (path === "/api/agents" && req.method === "POST") {
        if (opts.demo) return json(res, { error: t("This is the demo: it can't do that. Garu on your own computer can.") }, 403);
        const body = (await readBody(req)) as Record<string, unknown>;
        const got = answersFrom(body);
        if ("error" in got) return json(res, { error: got.error }, got.status);
        const { answers, text, cron } = got;
        const name = answers.name;
        const dir = join(opts.root, "agents", name);
        const file = join(dir, "Garufile.yaml");
        // The same body sent twice (a lost answer, a second tap) finds its file already written and says so, once.
        if (existsSync(file) && readFileSync(file, "utf8") === text) return json(res, { name, file: relative(opts.root, file), cron, already: true });
        if (existsSync(file) || discover().agents.some((a) => a.garufile.name === name)) return json(res, { error: t("There is already an agent called {name}.", { name }) }, 409);
        // The page sends the fingerprint of the file it showed; a different one here means the file would not be the file read.
        const fp = fingerprintOf(text);
        if (typeof body["fingerprint"] === "string" && body["fingerprint"] !== fp) return json(res, { error: t("The file changed since you read it; look again before creating it."), fingerprint: fp }, 409);
        mkdirSync(dir, { recursive: true });
        if (answers.fs && !isAbsolute(answers.fs.path)) mkdirSync(resolve(opts.root, answers.fs.path), { recursive: true });
        writeFileSync(file, text);
        const fresh = discover().agents.find((x) => x.garufile.name === name);
        if (fresh && cron && scheduler) scheduler.reschedule(fresh);
        opts.log(`✚ ${t("{agent}: made from the page ({file})", { agent: name, file: relative(opts.root, file) })}`);
        ping();
        return json(res, { name, file: relative(opts.root, file), cron, fingerprint: fp }, 201);
      }
      // Routines: GET lists them with when each fires next; POST /api/routines makes one; POST /api/routines/<id> changes
      // the words, the time or the pause; POST /api/routines/<id>/delete removes it. All read-only in the demo (the guard above).
      if (path === "/api/routines" && req.method === "GET") {
        const now = new Date();
        return json(res, { up: Boolean(opts.up), routines: routines.list().map((r) => ({ ...r, nextAt: nextFire(r, now)?.toISOString() ?? null })) });
      }
      if (path === "/api/routines" && req.method === "POST") {
        const b = (await readBody(req)) as { agent?: unknown; message?: unknown; cron?: unknown; at?: unknown };
        const agent = typeof b.agent === "string" ? b.agent.trim() : "";
        if (!discover().agents.some((x) => x.garufile.name === agent)) return json(res, { error: t("no such agent") }, 404);
        try {
          const r = routines.add({ agent, message: typeof b.message === "string" ? b.message : "", ...(typeof b.cron === "string" && b.cron.trim() ? { cron: b.cron.trim() } : {}), ...(typeof b.at === "string" && b.at.trim() ? { at: b.at.trim() } : {}) });
          opts.log(`✚ ${agent}: routine ${r.id} (${r.cron ?? r.at})`);
          ping();
          return json(res, { ...r, nextAt: nextFire(r)?.toISOString() ?? null }, 201);
        } catch (e) { return json(res, { error: (e as Error).message }, 400); }
      }
      const routineM = /^\/api\/routines\/([a-z0-9]+)(\/delete)?$/.exec(path);
      if (routineM && req.method === "POST") {
        const id = routineM[1]!;
        if (!routines.get(id)) return json(res, { error: t("no such routine") }, 404);
        if (routineM[2]) {
          routines.remove(id);
          opts.log(`✖ routine ${id} removed from the page`);
          ping();
          return json(res, { ok: true });
        }
        const b = (await readBody(req)) as { message?: unknown; cron?: unknown; at?: unknown; paused?: unknown };
        try {
          const r = routines.update(id, {
            ...(typeof b.message === "string" ? { message: b.message } : {}),
            ...(typeof b.cron === "string" ? { cron: b.cron } : {}),
            ...(typeof b.at === "string" ? { at: b.at } : {}),
            ...(typeof b.paused === "boolean" ? { paused: b.paused } : {}),
          });
          ping();
          return json(res, { ...r, nextAt: nextFire(r)?.toISOString() ?? null });
        } catch (e) { return json(res, { error: (e as Error).message }, 400); }
      }
      // Bringing an agent someone shares, from the page: GET /api/catalog lists Garu's own (fetched once an hour);
      // POST /api/install {source} looks at it first and writes it with {confirm: true}. A name or a URL, never a
      // file on this computer: that stays with `garu install` in the terminal.
      if (path === "/api/catalog") {
        // In the page's language (?lang=es gets the Spanish editions), unless the control room was pointed at one catalog.
        const at = opts.catalogUrl ?? catalogUrlFor(url.searchParams.get("lang") ?? locale());
        let kept = catalogCache.get(at);
        if (!kept || Date.now() - kept.at > CATALOG_CACHE_MS) {
          try { kept = { at: Date.now(), c: await fetchCatalog(at, opts.fetchFn) }; catalogCache.set(at, kept); } catch (e) { return json(res, { error: t("Couldn't read {url}: {reason}", { url: at, reason: (e as Error).message }) }, 502); }
        }
        const here = new Set(discover().agents.map((a) => a.garufile.name));
        return json(res, { url: at, agents: kept.c.agents.map((a) => ({ ...a, here: here.has(a.name) })) });
      }
      if (path === "/api/install" && req.method === "POST") {
        const b = (await readBody(req)) as { source?: unknown; confirm?: unknown; name?: unknown; lang?: unknown };
        const source = typeof b.source === "string" ? b.source.trim() : "";
        if (!source) return json(res, { error: t("say which agent: a name from the catalog, or the address of a Garufile") }, 400);
        let src;
        try { src = resolveSource(source, opts.catalogUrl ?? catalogUrlFor(typeof b.lang === "string" ? b.lang : locale())); } catch (e) { return json(res, { error: (e as Error).message }, 400); }
        if (src.kind === "file") return json(res, { error: t("The page takes a name or an address; a file on this computer goes through garu install in the terminal.") }, 400);
        let text: string;
        let from: string;
        try {
          if (src.kind === "catalog") { const found = await lookUp(src, opts.fetchFn); from = found.entry.source; text = await fetchSource(found.source, opts.fetchFn); }
          else { from = source; text = await fetchSource(src, opts.fetchFn); }
        } catch (e) { return json(res, { error: (e as Error).message }, 400); }
        let g;
        try { g = parseGarufile(text, source); } catch (e) { return json(res, { error: t("that is not a Garufile Garu accepts: {reason}", { reason: (e as Error).message }) }, 400); }
        const rename = typeof b.name === "string" && b.name.trim() ? b.name.trim().toLowerCase() : undefined;
        const name = rename ?? g.name;
        const taken = existsSync(join(opts.root, "agents", name, "Garufile.yaml")) || discover().agents.some((a) => a.garufile.name === name);
        if (b.confirm !== true) {
          const cron = g.triggers.find((tr) => tr.cron)?.cron ?? null;
          return json(res, {
            name, description: g.description, lines: describeForInstall(g, process.env), taken, source,
            sends: secretFlows(g, process.env).map((f) => ({ ...f, line: secretFlowLine(f).replace(/^⚠ /, "") })),
            kind: g.persona?.kind ?? null, tagline: g.persona?.tagline ?? null, cron, model: g.model,
            budget: { maxCostUsd: g.budget?.maxCostUsd ?? null, maxRunsPerDay: g.budget?.maxRunsPerDay ?? null }, memory: Boolean(g.memory),
            needs: envNeeds(text), signIn: g.tools.filter((tl) => tl.auth === "oauth").map((tl) => tl.name), rules: g.policy, tools: g.tools.map((tl) => tl.name), text,
          });
        }
        if (taken) return json(res, { error: t("There is already an agent called {name}.", { name }) }, 409);
        let r;
        try { r = installGarufile(text, opts.root, { from, ...(rename ? { name: rename } : {}) }); } catch (e) { return json(res, { error: (e as Error).message }, 400); }
        const fresh = discover().agents.find((x) => x.garufile.name === r.garufile.name);
        const cron = r.garufile.triggers.find((tr) => tr.cron)?.cron ?? null;
        // On the clock only once it can run: a sign-in or a key it still needs keeps it off, as at start, so nothing runs by itself after a sign-in.
        const canRun = fresh ? missingEnv(fresh.garufile.tools, process.env).length === 0 && !fresh.garufile.tools.some((tl) => tl.auth === "oauth" && !signInFor(tl, authRoot).signedIn()) : false;
        if (fresh && cron && scheduler && canRun) scheduler.reschedule(fresh);
        opts.log(`✚ ${t("{agent}: installed from the page ({source})", { agent: r.garufile.name, source })}`);
        ping();
        return json(res, { name: r.garufile.name, file: relative(opts.root, r.file), cron }, 201);
      }
      if (path === "/api/agents") {
        const { agents, problems } = discover();
        // A retired agent keeps its runs but leaves the list; an agent whose Garufile merely broke stays, as "needs setup".
        const retiredDir = join(opts.root, ".garu", "retired");
        const retired = new Set(existsSync(retiredDir) ? readdirSync(retiredDir).map((d) => d.replace(/-\d{8}-\d{4}$/, "")) : []);
        const names = new Set([...agents.map((a) => a.garufile.name), ...store.agents().filter((n) => !retired.has(n))]);
        const byName = new Map(agents.map((a) => [a.garufile.name, a]));
        return json(res, {
          agents: [...names].sort().map((n) => agentView(byName.get(n), n)),
          problems,
          up: opts.up || Boolean(opts.demo),
          root: opts.root,
          demo: Boolean(opts.demo),
          // The zone the schedules are written in: this computer's. A phone elsewhere converts and says so.
          tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
          // An outage of the phone's way in, so the desktop says it (the phone can't load this while it lasts).
          reach: opts.demo ? null : reach.lost(),
          // The person's name, for the greeting; "you" is the CLI's default when no name was given.
          ...(opts.userName && opts.userName !== "you" ? { you: opts.userName } : {}),
        });
      }

      const run = /^\/api\/agents\/([^/]+)\/run$/.exec(path);
      if (run && req.method === "POST") {
        const name = decodeURIComponent(run[1]!);
        const a = discover().agents.find((x) => x.garufile.name === name);
        if (!a) return json(res, { error: t("no Garufile for agent \"{name}\"", { name }) }, 404);
        const body = (await readBody(req)) as { note?: string };
        const note = body.note?.trim();
        // Checked after the body is read, with nothing to wait on between here and startRun marking the
        // agent busy, so two "Run now" taps in the same instant start one run and the other is refused.
        if (live.has(name)) return json(res, { error: t("{name} is already running", { name }) }, 409);
        const why = unavailable(a);
        if (why) return json(res, { error: why }, 409);
        const capped = cappedToday(a);
        if (capped) return json(res, { error: capped }, 429);
        opts.log(`▶ ${name} (from the control room${note ? ", with a note" : ""})`);
        void startRun(a, "ui", note || undefined)
          .then((r) => opts.log(`■ ${name}: ${r.status} in ${r.turns} turn(s)`))
          .catch((e: unknown) => opts.log(`✖ ${name}: ${(e as Error).message}`));
        // give run.start a moment to land so the client can navigate to it
        await new Promise((r) => setTimeout(r, 250));
        return json(res, { started: true, runId: live.get(name)?.runId ?? null }, 202);
      }

      // The webhook door: an agent that declares `- webhook: <name>` in its triggers can be started by
      // POST /api/agents/<agent>/hooks/<name>, with an optional message that reaches the model as the
      // run's input. The run is recorded with trigger "webhook:<name>", like a cron fire is "cron:<pattern>".
      // Same sign-in as every other call here: loopback, or the control room's token. Busy means refused,
      // not queued, like Run now.
      const hook = /^\/api\/agents\/([^/]+)\/hooks\/([^/]+)$/.exec(path);
      if (hook && req.method === "POST") {
        const name = decodeURIComponent(hook[1]!);
        const hookName = decodeURIComponent(hook[2]!);
        const a = discover().agents.find((x) => x.garufile.name === name);
        if (!a) return json(res, { error: t("no Garufile for agent \"{name}\"", { name }) }, 404);
        if (!a.garufile.triggers.some((tr) => tr.webhook === hookName)) return json(res, { error: t("{name} has no webhook \"{hook}\"", { name, hook: hookName }) }, 404);
        const body = (await readBody(req)) as { message?: unknown };
        if (body.message !== undefined && typeof body.message !== "string") return json(res, { error: t("message must be text") }, 400);
        const message = typeof body.message === "string" ? body.message.trim() : "";
        if (message.length > 8000) return json(res, { error: t("message is too long (8000 characters at most)") }, 400);
        if (live.has(name)) return json(res, { error: t("{name} is already running", { name }) }, 409);
        const why = unavailable(a);
        if (why) return json(res, { error: why }, 409);
        const capped = cappedToday(a);
        if (capped) return json(res, { error: capped }, 429);
        opts.log(`▶ ${name} (webhook ${hookName}${message ? ", with a message" : ""})`);
        const input = message ? `A webhook named "${hookName}" brought this message:\n\n${message}\n\nCarry out your standing instructions with it in mind.` : undefined;
        void startRun(a, `webhook:${hookName}`, input)
          .then((r) => opts.log(`■ ${name}: ${r.status} in ${r.turns} turn(s)`))
          .catch((e: unknown) => opts.log(`✖ ${name}: ${(e as Error).message}`));
        await new Promise((r) => setTimeout(r, 250));
        return json(res, { started: true, runId: live.get(name)?.runId ?? null }, 202);
      }

      // The agent's notebook: read it, add a note, or drop one. The run's own writes go through the
      // bus; these are the owner's, from the agent's page.
      // The schedule, the runs a day, the cap per run and the notebook, edited from the agent's page: written into the
      // Garufile with its comments kept, the schedule picked up by the running scheduler, nothing else touched.
      // Retire: the agent's folder goes aside under .garu/retired with the date, off the schedule and the sidebar;
      // its runs stay readable. Moving the folder back brings it back. A Garufile sharing a folder with others goes alone.
      const retM = /^\/api\/agents\/([^/]+)\/retire$/.exec(path);
      if (retM && req.method === "POST") {
        if (opts.demo) return json(res, { error: t("This is the demo: it can't do that. Garu on your own computer can.") }, 403);
        const name = decodeURIComponent(retM[1]!);
        if (!/^[a-z][a-z0-9-]*$/.test(name)) return json(res, { error: t("bad agent name") }, 400);
        const all = discover().agents;
        const a = all.find((x) => x.garufile.name === name);
        if (!a) return json(res, { error: t("no such agent") }, 404);
        if (live.has(name)) return json(res, { error: t("{agent} is running right now; wait for the run to end", { agent: name }) }, 409);
        const file = resolve(opts.root, a.source);
        const folder = dirname(file);
        const ownFolder = basename(folder) === name && !all.some((x) => x !== a && resolve(opts.root, x.source).startsWith(folder + "/"));
        const now = new Date();
        const stamp = `${localDay(now).replace(/-/g, "")}-${String(now.getHours()).padStart(2, "0")}${String(now.getMinutes()).padStart(2, "0")}`;
        const dest = join(opts.root, ".garu", "retired", `${name}-${stamp}`);
        mkdirSync(dirname(dest), { recursive: true });
        if (ownFolder) renameSync(folder, dest);
        else { mkdirSync(dest, { recursive: true }); renameSync(file, join(dest, basename(file))); }
        if (scheduler) scheduler.reschedule({ ...a, garufile: { ...a.garufile, triggers: [] } });
        const movedTo = relative(opts.root, dest);
        opts.log(`🗂 ${t("{agent}: retired to {dir}; move it back under agents/ to bring it back", { agent: name, dir: movedTo })}`);
        ping();
        return json(res, { name, movedTo });
      }
      const setM = /^\/api\/agents\/([^/]+)\/settings$/.exec(path);
      if (setM && req.method === "POST") {
        if (opts.demo) return json(res, { error: t("This is the demo: it can't do that. Garu on your own computer can.") }, 403);
        const name = decodeURIComponent(setM[1]!);
        if (!/^[a-z][a-z0-9-]*$/.test(name)) return json(res, { error: t("bad agent name") }, 400);
        const a = discover().agents.find((x) => x.garufile.name === name);
        if (!a) return json(res, { error: t("no such agent") }, 404);
        const body = (await readBody(req)) as Record<string, unknown>;
        const edits: GarufileEdits = {};
        const num = (k: "maxRunsPerDay" | "maxCostUsd") => {
          if (!(k in body)) return;
          const v = body[k];
          if (v === null || v === "") { edits[k] = null; return; }
          const n = Number(v);
          if (!Number.isFinite(n) || n < 0 || (k === "maxRunsPerDay" && !Number.isInteger(n))) throw new Error(t("{field} must be a number, or empty for no cap", { field: k }));
          edits[k] = n;
        };
        try {
          if ("cron" in body) { edits.cron = body["cron"] === null || body["cron"] === "" ? null : String(body["cron"]).trim(); if (edits.cron) { try { assertValidCron(edits.cron); } catch { throw new Error(t("{cron} is not a schedule: minute hour day month weekday, each in its range", { cron: edits.cron })); } } }
          num("maxRunsPerDay"); num("maxCostUsd");
          if ("description" in body) { if (typeof body["description"] !== "string") throw new Error(t("the description must be text")); edits.description = body["description"].trim(); }
          if ("prompt" in body) { if (typeof body["prompt"] !== "string" || !body["prompt"].trim()) throw new Error(t("the prompt can't be empty")); edits.prompt = body["prompt"]; }
          if ("memory" in body) edits.memory = Boolean(body["memory"]);
          if ("paused" in body) edits.paused = Boolean(body["paused"]);
          editGarufile(a.path, edits);
        } catch (e) {
          return json(res, { error: (e as Error).message }, 400);
        }
        if (edits.prompt !== undefined || edits.description !== undefined) opts.log(`✎ ${t("{agent}: its job was changed from the page", { agent: name })}`);
        const fresh = discover().agents.find((x) => x.garufile.name === name);
        if (fresh && (edits.cron !== undefined || edits.paused !== undefined) && scheduler) {
          const needs = missingEnv(fresh.garufile.tools, process.env).length || fresh.garufile.tools.some((tl) => tl.auth === "oauth" && !signInFor(tl, authRoot).signedIn());
          scheduled += scheduler.reschedule(fresh) - (needs ? 0 : 0);
          opts.log(fresh.garufile.paused ? `⏸ ${name}: paused; its schedule is skipped until it is resumed` : `✎ ${name}: schedule is now ${fresh.garufile.triggers.find((tr) => tr.cron)?.cron ?? "when asked"}`);
        }
        ping();
        return json(res, agentView(fresh, name));
      }

      // The policy, edited from the agent's page: each change by position, written with the file's comments kept.
      // "Try a call" on the agent's page: the policy's own answer for a tool and arguments, without running
      // the agent. Read-only, so the demo answers too.
      const tryM = /^\/api\/agents\/([^/]+)\/policy\/try$/.exec(path);
      if (tryM && req.method === "POST") {
        const name = decodeURIComponent(tryM[1]!);
        if (!/^[a-z][a-z0-9-]*$/.test(name)) return json(res, { error: t("bad agent name") }, 400);
        const a = discover().agents.find((x) => x.garufile.name === name);
        if (!a) return json(res, { error: t("no such agent") }, 404);
        const body = (await readBody(req)) as { tool?: unknown; args?: unknown };
        const qualified = typeof body.tool === "string" ? body.tool.trim() : "";
        const dot = qualified.indexOf(".");
        if (dot <= 0 || dot === qualified.length - 1) return json(res, { error: t("A tool is server.tool, like gmail.create_draft.") }, 400);
        const args = body.args && typeof body.args === "object" && !Array.isArray(body.args) ? (body.args as Record<string, unknown>) : {};
        const d = new PolicyEngine(a.garufile.policy).decide({ server: qualified.slice(0, dot), tool: qualified.slice(dot + 1), args });
        return json(res, { tool: qualified, action: d.action, ruleIndex: d.ruleIndex, matched: d.matched, reason: d.reason });
      }

      // The rules editor's "Try on past runs": the draft (the file's rules plus the pending edits, never written) over the
      // agent's last 30 days of runs, with how many calls would go another way and the first few as examples. Read-only.
      const polReplayM = /^\/api\/agents\/([^/]+)\/policy\/replay$/.exec(path);
      if (polReplayM && req.method === "POST") {
        const name = decodeURIComponent(polReplayM[1]!);
        if (!/^[a-z][a-z0-9-]*$/.test(name)) return json(res, { error: t("bad agent name") }, 400);
        const a = discover().agents.find((x) => x.garufile.name === name);
        if (!a) return json(res, { error: t("no such agent") }, 404);
        const body = (await readBody(req)) as { edits?: unknown };
        const edits = Array.isArray(body.edits) ? (body.edits as PolicyEdit[]) : [];
        let rules;
        try { rules = edits.length ? editPolicyText(readFileSync(a.path, "utf8"), edits, a.path).garufile.policy : a.garufile.policy; } catch (e) { return json(res, { error: (e as Error).message }, 400); }
        const since = Date.now() - 30 * 86_400_000;
        const logs: { runId: string; startedAt: string; events: Envelope[] }[] = [];
        for (const r of store.runs(name).filter((r) => Date.parse(r.startedAt) >= since).slice(0, 200)) {
          try { logs.push({ runId: r.runId, startedAt: r.startedAt, events: readRun(r.path) }); } catch { /* a log that can't be read is left out */ }
        }
        const across = replayAcross(logs, rules);
        const examples = across.changed.flatMap((c) => c.replay.changed.map((x) => ({ runId: c.runId, startedAt: logs.find((l) => l.runId === c.runId)!.startedAt, tool: x.tool, was: x.was, now: { action: x.now.action, ruleIndex: x.now.ruleIndex, matched: x.now.matched } })));
        return json(res, { runs: across.runs, calls: across.calls, changed: examples.length, examples: examples.slice(0, 12) });
      }
      const polM = /^\/api\/agents\/([^/]+)\/policy$/.exec(path);
      if (polM && req.method === "POST") {
        if (opts.demo) return json(res, { error: t("This is the demo: it can't do that. Garu on your own computer can.") }, 403);
        const name = decodeURIComponent(polM[1]!);
        if (!/^[a-z][a-z0-9-]*$/.test(name)) return json(res, { error: t("bad agent name") }, 400);
        const a = discover().agents.find((x) => x.garufile.name === name);
        if (!a) return json(res, { error: t("no such agent") }, 404);
        const body = (await readBody(req)) as { edits?: unknown };
        if (!Array.isArray(body.edits) || !body.edits.length) return json(res, { error: t("nothing to change") }, 400);
        try {
          editPolicy(a.path, body.edits as PolicyEdit[]);
        } catch (e) {
          return json(res, { error: (e as Error).message }, 400);
        }
        opts.log(`✎ ${name}: policy edited from its page (${body.edits.length} change(s))`);
        ping();
        return json(res, agentView(discover().agents.find((x) => x.garufile.name === name), name));
      }

      const memM = /^\/api\/agents\/([^/]+)\/memory(\/forget)?$/.exec(path);
      if (memM) {
        const name = decodeURIComponent(memM[1]!);
        if (!/^[a-z][a-z0-9-]*$/.test(name)) return json(res, { error: t("bad agent name") }, 400);
        if (req.method === "GET" && !memM[2]) {
          const a = discover().agents.find((x) => x.garufile.name === name);
          // The last notes the owner wrote on this agent's asks (a decline with a note, mostly), newest first.
          // ...and the asks you approved with edits: what you changed is feedback too.
          const told = inbox.all().filter((r) => r.agent === name && (r.decision?.note || r.decision?.args)).slice(-4).reverse()
            .map((r) => {
              const d = r.decision!;
              const edited = d.args ? Object.keys(d.args).filter((k) => JSON.stringify(d.args![k]) !== JSON.stringify(r.args[k])) : [];
              return { note: d.note ?? "", tool: r.tool, approved: d.approved, at: d.at, ...(edited.length ? { edited } : {}) };
            });
          return json(res, { enabled: a?.garufile.memory ?? false, notes: memory.read(name), told, path: memory.path(name) });
        }
        if (req.method === "POST") {
          const body = (await readBody(req)) as { note?: string };
          const note = body.note?.trim();
          if (!note) return json(res, { error: t("empty note") }, 400);
          if (memM[2]) return memory.forget(name, note) ? json(res, { notes: memory.read(name) }) : json(res, { error: t("no such note") }, 404);
          const r = memory.add(name, note);
          if (!r.ok) return json(res, { error: r.reason }, 400);
          return json(res, { notes: memory.read(name) });
        }
      }

      // "Sign in again" on the agent's page: the control room runs the browser sign-in itself and hands the page
      // the address to open. The browser comes back to this computer's loopback, so the phone (and the demo)
      // only say to do it here.
      const signM = /^\/api\/agents\/([^/]+)\/signin$/.exec(path);
      if (signM && req.method === "POST") {
        if (opts.demo) return json(res, { error: t("This is the demo: it can't do that. Garu on your own computer can.") }, 403);
        const name = decodeURIComponent(signM[1]!);
        const a = discover().agents.find((x) => x.garufile.name === name);
        if (!a) return json(res, { error: t("no such agent") }, 404);
        const body = (await readBody(req)) as { server?: string };
        const raw = a.garufile.tools.find((tl) => tl.name === body.server);
        if (!raw) return json(res, { error: t("no such tool server") }, 404);
        if (raw.auth !== "oauth") return json(res, { error: t("{server} doesn't sign in", { server: raw.name }) }, 400);
        let flow: SignInFlow;
        try {
          flow = await startSignIn(expandSpec(raw, process.env), authRoot, { page: { signedIn: t("Signed in"), failed: t("Sign-in failed"), close: t("{server} can now be used by your agents. You can close this tab.", { server: raw.name }) } });
        } catch (e) {
          if (e instanceof SignInBusyError) return json(res, { error: t("A sign-in is already waiting for a browser (port {port}). Finish or close that tab first.", { port: e.port }) }, 409);
          return json(res, { error: (e as Error).message }, 502);
        }
        opts.log(`🔑 ${t("{agent}: signing in to {server} in the browser", { agent: name, server: raw.name })}`);
        flow.done.then(
          () => { opts.log(`✔ ${t("{agent}: signed in to {server} again", { agent: name, server: raw.name })}`); ping(); },
          (e: Error) => { opts.log(`✖ ${t("{agent}: the {server} sign-in didn't finish: {reason}", { agent: name, server: raw.name, reason: e.message })}`); ping(); },
        );
        return json(res, { url: flow.url.href }, 202);
      }

      const chatM = /^\/api\/agents\/([^/]+)\/chat$/.exec(path);
      if (chatM) {
        const name = decodeURIComponent(chatM[1]!);
        if (req.method === "GET") return json(res, chat.messages(name));
        if (req.method === "POST") {
          const a = discover().agents.find((x) => x.garufile.name === name);
          if (!a) return json(res, { error: t("no Garufile for agent \"{name}\"", { name }) }, 404);
          const body = (await readBody(req)) as { text?: string };
          const text = body.text?.trim();
          if (!text) return json(res, { error: t("empty message") }, 400);
          // Same as Run now: the busy check comes after the body, right before the run is started.
          if (live.has(name)) return json(res, { error: t("{name} is still working on the last message", { name }) }, 409);
          const why = unavailable(a);
          if (why) return json(res, { error: why }, 409);
          const capped = cappedToday(a);
          if (capped) return json(res, { error: capped }, 429);
          const displayName = name.charAt(0).toUpperCase() + name.slice(1);
          const view = agentView(a, name);
          const input = chat.transcript(name, opts.userName, displayName, text, 20, {
            cron: view.cron,
            schedulesOn: Boolean(opts.up),
            nextRun: view.nextRun ? new Date(view.nextRun) : null,
            runs: store.runs(name).slice(0, 6).map((r) => ({ startedAt: new Date(r.startedAt), trigger: r.trigger, status: r.status })),
          });
          chat.append(name, { role: "user", kind: "chat", text });
          opts.log(`💬 ${name}: ${text.slice(0, 60)}`);
          void startRun(a, "chat", input).catch(() => {});
          await new Promise((r) => setTimeout(r, 250));
          ping();
          return json(res, { started: true, runId: live.get(name)?.runId ?? null }, 202);
        }
      }

      if (path === "/api/runs") {
        const agent = url.searchParams.get("agent");
        if (agent !== null && !/^[A-Za-z0-9._-]+$/.test(agent)) return json(res, { error: t("bad agent name") }, 400);
        // Newest first, a page at a time: `offset` skips the newest, `limit` caps the page. Without a
        // limit, one agent's history comes whole and everyone's is capped at 200, as before.
        const offset = Math.max(0, Math.floor(Number(url.searchParams.get("offset")) || 0));
        const limitParam = url.searchParams.get("limit");
        const limit = limitParam !== null && Number(limitParam) > 0 ? Math.floor(Number(limitParam)) : agent ? Infinity : 200;
        let all = agent ? store.runs(agent) : store.allRuns();
        // `since` keeps the runs that started at that moment or after: Home asks for today's this way.
        const sinceParam = url.searchParams.get("since");
        if (sinceParam !== null) {
          const since = Date.parse(sinceParam);
          if (!Number.isFinite(since)) return json(res, { error: t("since must be a time") }, 400);
          all = all.filter((r) => Date.parse(r.startedAt) >= since);
        }
        // A search: the summaries, the asks' text (a draft's subject or body lives in the inbox, not the summary), and the
        // last 30 days of what the agents read and wrote, so "the run that mentioned the invoice" is one word away. A hit
        // in a log carries a snippet (`match`) so the row can show where.
        const q = (url.searchParams.get("q") ?? "").trim().toLowerCase();
        if (q) {
          const askedIn = new Set(inbox.all().filter((r) => `${r.tool} ${JSON.stringify(r.args)}`.toLowerCase().includes(q)).map((r) => r.runId));
          const inLogs = new Map(store.search(q).map((h) => [h.run.runId, h.match]));
          all = all
            .filter((r) => askedIn.has(r.runId) || inLogs.has(r.runId) || `${r.agent} ${r.runId} ${r.trigger} ${r.model} ${r.summary ?? ""} ${(r.blocked ?? []).join(" ")}`.toLowerCase().includes(q))
            .map((r) => (inLogs.has(r.runId) ? { ...r, match: inLogs.get(r.runId) } : r));
        }
        return json(res, all.slice(offset, offset + limit));
      }
      // A past run through today's rules (the run page's "With today's rules"): nothing runs, it only compares.
      const replayM = /^\/api\/runs\/([^/]+)\/([^/]+)\/replay$/.exec(path);
      if (replayM) {
        const agentName = decodeURIComponent(replayM[1]!);
        const g = discover().agents.find((x) => x.garufile.name === agentName)?.garufile;
        if (!g) return json(res, { error: t("no such agent") }, 404);
        const events = store.run(agentName, decodeURIComponent(replayM[2]!));
        return events ? json(res, replayRun(events, g.policy)) : json(res, { error: t("no such run") }, 404);
      }
      // The run's asks as the Inbox has them: the run page reads a decision from here when the log never got it
      // (a resume that died before writing it), matched by call id.
      const ma = /^\/api\/runs\/([^/]+)\/([^/]+)\/asks$/.exec(path);
      if (ma) {
        const agent = decodeURIComponent(ma[1]!); const runId = decodeURIComponent(ma[2]!);
        return json(res, inbox.all().filter((r) => r.agent === agent && r.runId === runId).map((r) => ({ id: r.id, callId: r.callId, tool: r.tool, createdAt: r.createdAt, expiresAt: r.expiresAt, ...(r.decision ? { decision: r.decision } : {}) })));
      }
      const m = /^\/api\/runs\/([^/]+)\/([^/]+)$/.exec(path);
      if (m) {
        const events = store.run(decodeURIComponent(m[1]!), decodeURIComponent(m[2]!));
        return events ? json(res, events) : json(res, { error: t("no such run") }, 404);
      }
      /** Why a yes cannot go for this request right now, in a sentence; null when it can. The one gate for single, bulk and 24-hour approvals. */
    /** How a model is paid for: a price list to estimate against, none, or a local one that bills nothing. */
  /** A name that is free when every name on a face's list is taken: "rabbit-2", "rabbit-3"; the face's own word only when even those are gone. */
  function spare(kind: string, taken: Set<string>): string {
    for (let i = 2; i < 100; i++) { const n = `${kind}-${i}`; if (!taken.has(n)) return n; }
    return kind;
  }
  function modelKind(model: string): "priced" | "unpriced" | "local" {
  return isFreeModel(model) ? "local" : priceFor(model) ? "priced" : "unpriced";
}
  /** The .env variables a Garufile's text references (and the model's key) that are not set here. */
  function envNeeds(text: string, model?: string): string[] {
  const vars = new Set<string>();
  for (const m of text.matchAll(/\$\{([A-Z_][A-Z0-9_]*)\}/g)) vars.add(m[1]!);
  const key = model ? MODEL_KEYS[model.split("/")[0] ?? ""] : undefined;
  if (key) vars.add(key);
  return [...vars].filter((v) => !process.env[v]).sort();
}
  function fingerprintOf(text: string): string { return createHash("sha256").update(text).digest("hex").slice(0, 12); }
  type Answered = { answers: ScaffoldAnswers; text: string; cron: string | null } | { error: string; status: number };
  /** The page's answers checked and rendered, one way for the preview and the create, so the file written is the file read. */
  function answersFrom(b: Record<string, unknown>): Answered {
  const name = typeof b["name"] === "string" ? b["name"].trim().toLowerCase() : "";
  if (!/^[a-z][a-z0-9-]*$/.test(name)) return { error: t("name must be lowercase letters, digits and hyphens, starting with a letter"), status: 400 };
  const task = typeof b["task"] === "string" ? b["task"].trim() : "";
  if (!task) return { error: t("say what it should do"), status: 400 };
  const model = typeof b["model"] === "string" ? b["model"].trim() : "";
  if (!/^[a-z0-9-]+\/.+$/.test(model)) return { error: t("model must look like provider/model-id (got \"{model}\")", { model }), status: 400 };
  const kind = typeof b["kind"] === "string" && Object.hasOwn(KINDS, b["kind"]) ? (b["kind"] as Kind) : undefined;
  let schedule: Schedule;
  const sch = b["schedule"];
  if (typeof sch === "string" && Object.hasOwn(SCHEDULES, sch)) schedule = sch as Schedule;
  else if (sch && typeof sch === "object" && typeof (sch as { cron?: unknown }).cron === "string") schedule = { cron: (sch as { cron: string }).cron.trim() };
  else return { error: t("schedule must be one of {keys}, or {cron}", { keys: Object.keys(SCHEDULES).join(", "), cron: '{"cron": "…"}' }), status: 400 };
  const cron = cronFor(schedule);
  try { if (cron) assertValidCron(cron); } catch { return { error: t("{cron} is not a schedule: minute hour day month weekday, each in its range", { cron: cron ?? "" }), status: 400 }; }
  const web = b["web"];
  const hosts = web && typeof web === "object" && Array.isArray((web as { hosts?: unknown }).hosts) ? ((web as { hosts: unknown[] }).hosts.filter((h): h is string => typeof h === "string").map((h) => h.trim()).filter(Boolean)) : null;
  const fsIn = b["fs"] && typeof b["fs"] === "object" ? (b["fs"] as { path?: unknown; write?: unknown }) : null;
  const fsPath = fsIn && typeof fsIn.path === "string" && fsIn.path.trim() ? fsIn.path.trim() : fsIn ? `./agents/${name}/workspace` : null;
  if (fsPath && !isAbsolute(fsPath)) {
    const abs = resolve(opts.root, fsPath), root = resolve(opts.root);
    if (abs !== root && !abs.startsWith(root + sep)) return { error: t("a relative folder must stay inside this Garu's folder; give the whole path for one elsewhere"), status: 400 };
  }
  const hook = b["webhook"] && typeof b["webhook"] === "object" && typeof (b["webhook"] as { envVar?: unknown }).envVar === "string" ? (b["webhook"] as { envVar: string }).envVar.trim() : null;
  if (hook !== null && !/^[A-Z_][A-Z0-9_]*$/.test(hook)) return { error: t("the webhook's .env variable is UPPER_CASE letters, digits and underscores"), status: 400 };
  const num = (v: unknown, whole: boolean): number | null | false => { if (v === null || v === undefined || v === "") return null; const n = Number(v); return Number.isFinite(n) && n >= (whole ? 1 : 0) && (!whole || Number.isInteger(n)) ? n : false; };
  const maxCostUsd = isFreeModel(model) || !priceFor(model) ? null : num(b["maxCostUsd"], false);
  if (maxCostUsd === false) return { error: t("budget must be a non-negative number"), status: 400 };
  const maxRunsPerDay = num(b["maxRunsPerDay"], true);
  if (maxRunsPerDay === false) return { error: t("runs a day must be a whole number"), status: 400 };
  const memory = Boolean(b["memory"]);
  const answers: ScaffoldAnswers = {
    name, task, model, schedule,
    web: hosts ? { hosts } : null,
    fs: fsPath ? { path: fsPath, write: fsIn?.write === "allow" ? "allow" : "ask" } : null,
    webhook: hook ? { envVar: hook } : null,
    maxCostUsd, maxRunsPerDay, memory, fetchServerPath: fetchServerPath(opts.root),
    ...(memory && b["memoryWrite"] === "allow" ? { memoryWrite: "allow" as const } : {}),
    ...(kind ? { kind } : {}), ...(typeof b["tagline"] === "string" && b["tagline"].trim() ? { tagline: b["tagline"].trim() } : {}),
  };
  const text = renderGarufile(answers);
  try { parseGarufile(text, `agents/${name}/Garufile.yaml`); } catch (e) { return { error: (e as Error).message, status: 400 }; } // never offer a file the kernel would reject
  return { answers, text, cron };
}
  /** What the summary needs about the file it has not written yet. */
  function previewOf(a: ScaffoldAnswers, text: string, cron: string | null) {
  const g = parseGarufile(text, `agents/${a.name}/Garufile.yaml`);
  // The first fire only while the scheduler is on (the demo pretends it is); otherwise the page says schedules are off.
  let nextAt: string | null = null;
  if (cron && (opts.up || opts.demo)) { try { nextAt = new Cron(cron, { paused: true }).nextRun()?.toISOString() ?? null; } catch { nextAt = null; } }
  let fs: { path: string; exists: boolean; hasIndex: boolean; madeByGaru: boolean; isFile?: boolean } | null = null;
  if (a.fs) {
    if (opts.demo) {
      // The demo says nothing about the computer it runs on: no folder is looked at.
      fs = { path: a.fs.path, exists: false, hasIndex: false, madeByGaru: !isAbsolute(a.fs.path) };
    } else {
      const abs = resolve(opts.root, a.fs.path);
      const there = existsSync(abs);
      const exists = there && statSync(abs).isDirectory();
      fs = { path: a.fs.path, exists, hasIndex: exists && existsSync(join(abs, "INDEX.md")), madeByGaru: !there && !isAbsolute(a.fs.path), ...(there && !exists ? { isFile: true } : {}) };
    }
  }
  return {
    text, fingerprint: fingerprintOf(text), name: a.name, description: g.description, cron, nextAt, zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    model: a.model, kind: modelKind(a.model), cap: a.maxCostUsd, maxRunsPerDay: a.maxRunsPerDay ?? null, memory: Boolean(a.memory),
    rules: g.policy, tools: g.tools.map((tl) => tl.name), fs, needs: opts.demo ? [] : envNeeds(text, a.model),
    askTimeoutMin: Math.round((opts.askTimeoutMs ?? 24 * 60 * 60_000) / 60_000),
  };
}
  function approvalBlocker(id: string): string | null {
        const r = inbox.get(id);
        if (!r) return t("There is no request \"{id}\".", { id });
        if (r.decision) return t("This request was already decided.");
        if (Date.parse(r.expiresAt) <= Date.now()) return t("This request expired; nothing was done.");
        const owner = discover().agents.find((x) => x.garufile.name === r.agent);
        const tl = owner?.garufile.tools.find((x) => x.name === r.tool.split(".")[0]);
        const st = tl ? signInState(tl) : "n/a";
        if (st === "missing" || st === "ended") return t("{server} needs a sign-in before this can go; sign in again on {name}'s page first", { server: tl!.name, name: owner!.garufile.name });
        return null;
      }
      if (path === "/api/inbox") {
        const all = inbox.all();
        // The week's decisions, counted over every record (the history below is capped at fifty), by the day they were decided.
        const weekAgo = (() => { const d = new Date(); d.setDate(d.getDate() - 6); d.setHours(0, 0, 0, 0); return d.getTime(); })();
        const decidedThisWeek = all.filter((r) => r.decision && Date.parse(r.decision.at) >= weekAgo);
        const week = { decided: decidedThisWeek.length, approved: decidedThisWeek.filter((r) => r.decision!.approved).length, expired: decidedThisWeek.filter((r) => !r.decision!.approved && /expired/.test(r.decision!.by)).length, declined: 0 };
        week.declined = week.decided - week.approved - week.expired;
        return json(res, {
          pending: inbox.pending(),
          week,
          // The newest fifty decisions, newest decision first: an ask answered late (or expired a day later) sits where it was decided.
          recent: all.filter((r) => r.decision).sort((a, b) => b.decision!.at.localeCompare(a.decision!.at)).slice(0, 50),
          grants: grants.active().map((g) => ({ ...g, label: describeGrant(g) })),
          suggestions: suggestRules(all, { dismissed }),
        });
      }
      // What a file write would change: the current file on disk against the content the agent wants to write.
      const diffM = /^\/api\/inbox\/([a-z0-9]+)\/diff$/.exec(path);
      if (diffM) {
        const p = inbox.pending().find((x) => x.id === diffM[1]);
        if (!p) return json(res, { error: t("not pending") }, 404);
        const args = p.args as Record<string, unknown>;
        let target = typeof args["path"] === "string" ? args["path"] : typeof args["file"] === "string" ? args["file"] : null;
        const next = typeof args["content"] === "string" ? args["content"] : typeof args["text"] === "string" ? args["text"] : null;
        if (!target || next === null) return json(res, { error: t("not a file write") }, 400);
        // A sandboxed agent names files as its container sees them, under /workspace; its Garufile says
        // which folder of the project sits there, so the card can show the file that would change.
        const workspace = discover().agents.find((x) => x.garufile.name === p.agent)?.garufile.sandbox?.workspace;
        if (workspace && (target === WORKSPACE_MOUNT || target.startsWith(WORKSPACE_MOUNT + "/"))) target = join(workspace, target.slice(WORKSPACE_MOUNT.length));
        const abs = resolve(opts.root, target);
        if (!abs.startsWith(opts.root + "/") && abs !== opts.root) return json(res, { outside: true });
        // Secrets never go on a review card, not even as "the file this would replace".
        const rel = relative(opts.root, abs);
        if (/^\.env(\.|$)/.test(rel) || rel === ".garu" || rel.startsWith(".garu/")) return json(res, { secret: true });
        // A symlink can't lead outside either. The project folder itself may sit behind one (/var on macOS),
        // so both sides are resolved, and a file that doesn't exist yet is placed by its nearest real parent.
        if (!realPathOf(abs).startsWith(realPathOf(opts.root) + "/")) return json(res, { outside: true });
        let before = "";
        let isNew = true;
        if (existsSync(abs) && !statSync(abs).isDirectory()) {
          if (statSync(abs).size > 512 * 1024) return json(res, { tooBig: true });
          before = readFileSync(abs, "utf8");
          isNew = false;
        }
        const lines = lineDiff(before, next);
        return json(res, { path: abs, isNew, lines, ...diffStats(lines) });
      }

      const d = /^\/api\/inbox\/([a-z0-9]+)\/(approve|deny)$/.exec(path);
      if (d && req.method === "POST") {
        const body = (await readBody(req)) as { for?: string; note?: string; args?: unknown };
        // An approve with a duration makes a grant, which is a write any visitor could leave behind.
        if (opts.demo && body.for) return json(res, { error: t("This is the demo: it can't do that. Garu on your own computer can.") }, 403);
        // The owner's edited arguments: an object, on an approve, never with a grant (the grant would cover the model's version, not theirs).
        const edited = d[2] === "approve" && body.args && typeof body.args === "object" && !Array.isArray(body.args) ? (body.args as Record<string, unknown>) : undefined;
        if (edited && body.for) return json(res, { error: t("An edited approval can't also be a 24h approval: the edit is yours, the grant would cover the model's version.") }, 400);
        // The same gate as the batch: the ask must still be open, and a yes needs its server signed in.
        if (d[2] === "approve") { const bad = approvalBlocker(d[1]!); if (bad) return json(res, { error: bad }, 409); }
        try {
          // The duration is checked before anything is decided: a bad one changes nothing.
          const durationMs = d[2] === "approve" && body.for ? parseDuration(body.for) : null;
          const r = inbox.decide(d[1]!, d[2] === "approve", opts.decider, typeof body.note === "string" ? body.note : undefined, edited);
          let grant;
          if (durationMs !== null) {
            const scope = scopeFor(r.args);
            grant = grants.create({ agent: r.agent, tool: r.tool, scope, durationMs, createdBy: opts.decider });
            opts.log(`grant ${grant.id}: ${describeGrant(grant)} for ${body.for}`);
            // anything else already waiting that this grant covers gets answered now
            for (const p of inbox.pending()) {
              if (p.agent === grant.agent && p.tool === grant.tool && (!scope || JSON.stringify(p.args[scope.key]) === JSON.stringify(scope.value))) {
                inbox.decide(p.id, true, `grant ${grant.id} (${opts.decider})`);
              }
            }
          }
          ping();
          scheduleParkedCheck();
          return json(res, { ...r, grant });
        } catch (e) {
          return json(res, { error: (e as Error).message }, 409);
        }
      }
      if (path === "/api/inbox/batch" && req.method === "POST") {
        const body = (await readBody(req)) as { ids?: unknown; approve?: boolean };
        const results: { id: string; ok: boolean; error?: string }[] = [];
        for (const id of Array.isArray(body.ids) ? body.ids.filter((x): x is string => typeof x === "string") : []) {
          // Each one passes the same gate as a single approval: still open, and for a yes, its server signed in. A decline
          // is always allowed, so a disconnected service can still be told no.
          const bad = body.approve ? approvalBlocker(id) : null;
          if (bad) { results.push({ id, ok: false, error: bad }); continue; }
          try { inbox.decide(id, Boolean(body.approve), opts.decider); results.push({ id, ok: true }); }
          catch (e) { results.push({ id, ok: false, error: (e as Error).message }); }
        }
        ping();
        scheduleParkedCheck();
        return json(res, { results });
      }
      const gr = /^\/api\/grants\/([a-z0-9]+)\/revoke$/.exec(path);
      if (gr && req.method === "POST") {
        try { const g = grants.revoke(gr[1]!); ping(); return json(res, g); }
        catch (e) { return json(res, { error: (e as Error).message }, 404); }
      }
      const sg = /^\/api\/suggestions\/([^/]+)\/(apply|dismiss)$/.exec(path);
      if (sg && req.method === "POST") {
        const id = decodeURIComponent(sg[1]!);
        if (sg[2] === "dismiss") { dismissed.add(id); saveDismissed(); ping(); return json(res, { dismissed: id }); }
        const sug = suggestRules(inbox.all(), { dismissed }).find((x) => x.id === id);
        if (!sug) return json(res, { error: t("suggestion no longer applies") }, 404);
        const a = discover().agents.find((x) => x.garufile.name === sug.agent);
        if (!a) return json(res, { error: t("no Garufile for {name}", { name: sug.agent }) }, 404);
        try {
          const { inserted } = addPolicyRule(a.path, sug.rule, `learned: approved ${sug.approvals}× by ${opts.decider}, ${new Date().toLocaleDateString("en-CA")}`);
          dismissed.add(id); saveDismissed();
          opts.log(`policy: added "${sug.summary}" to ${a.source}`);
          ping();
          return json(res, { applied: true, file: a.source, inserted, rule: sug.rule });
        } catch (e) {
          return json(res, { error: t("could not edit {file}: {error}", { file: a.source, error: (e as Error).message }) }, 500);
        }
      }
      if (path === "/api/feed") return json(res, feed(store, inbox, Number(url.searchParams.get("limit") ?? 80)));
      if (path === "/api/cost") return json(res, store.costByDay(Number(url.searchParams.get("days") ?? 14)));
      // The budget's pushes only go out with a push URL: the page says so from `notify`, never from the budget alone.
      if (path === "/api/cost/month") return json(res, { ...store.costThisMonth(), budgetUsd: monthlyBudget(), notify: Boolean(opts.notify) });
      // A month's runs as a spreadsheet: agent, when, trigger, status, turns, cost, model, id.
      if (path === "/api/runs.csv") {
        const month = url.searchParams.get("month") ?? localDay(new Date()).slice(0, 7);
        if (!/^\d{4}-\d{2}$/.test(month)) return json(res, { error: t("month must look like 2026-11") }, 400);
        // A cell that starts like a formula (=, +, -, @) is prefixed with a quote and quoted, so a spreadsheet shows it and never runs it.
        const cell = (v: unknown) => { let s = v === null || v === undefined ? "" : String(v); const armed = /^[=+\-@]/.test(s); if (armed) s = `'${s}`; return armed || /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
        const rows = store.allRuns().filter((r) => localDay(r.startedAt).startsWith(month)).sort((x, y) => x.startedAt.localeCompare(y.startedAt))
          .map((r) => [r.agent, `${localDay(r.startedAt)} ${localTime(r.startedAt, { seconds: false })}`, r.trigger, r.offline ? "offline" : r.status, r.turns, r.costUsd.toFixed(4), r.model, r.runId].map(cell).join(","));
        res.writeHead(200, { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="garu-runs-${month}.csv"` });
        res.end(["agent,started,trigger,status,turns,cost_usd,model,run_id", ...rows].join("\n") + "\n");
        return;
      }
      // "While you were away" on Home: what happened since the page last looked, in numbers, with the runs that
      // stopped and the asks that expired meanwhile.
      if (path === "/api/since") {
        const at = Date.parse(url.searchParams.get("at") ?? "");
        if (!Number.isFinite(at)) return json(res, { error: t("at must be a time") }, 400);
        const since = new Date(at);
        const stats = weeklyStats(store, { inbox, agents: discover().agents.map((a) => a.garufile.name), since });
        const sum = (k: "ok" | "failed" | "offline") => stats.agents.reduce((n, a) => n + a[k], 0);
        const failedRuns = store.agents()
          .flatMap((agent) => store.runs(agent).filter((r) => Date.parse(r.startedAt) >= at && !r.offline && r.status !== "ok" && r.status !== "running" && r.status !== "parked").map((r) => ({ agent, runId: r.runId, startedAt: r.startedAt, status: r.status, summary: r.summary })))
          .sort((a, b) => b.startedAt.localeCompare(a.startedAt)).slice(0, 10);
        const expiredAsks = inbox.all().filter((r) => r.decision && /expired/.test(r.decision.by) && Date.parse(r.decision.at) >= at).map((r) => ({ agent: r.agent, tool: r.tool, at: r.decision!.at }))
          .sort((a, b) => b.at.localeCompare(a.at)).slice(0, 10);
        return json(res, { since: since.toISOString(), runs: stats.runs, ok: sum("ok"), failed: sum("failed"), offline: sum("offline"), expired: stats.expired, waiting: inbox.pending().length, failedRuns, expiredAsks });
      }
      if (path === "/api/today") {
        // An agent that fires more than four times a day is a heartbeat: its results stay in the activity list.
        const often = (cron: string) => { try { const next = new Cron(cron, { paused: true }).nextRuns(5); return next.length === 5 && next[4]!.getTime() - Date.now() < 86_400_000; } catch { return false; } };
        const heartbeats = new Set(discover().agents.filter((a) => a.garufile.triggers.some((t) => t.cron && often(t.cron))).map((a) => a.garufile.name));
        return json(res, store.today(new Date(), heartbeats));
      }
      // The tail of the service log, for "Report a problem". Secrets never go in the log on purpose, but a
      // webhook URL or a token could land there inside an error message, so anything key-shaped is masked.
      if (path === "/api/logs") {
        const n = Math.min(500, Math.max(1, Number(url.searchParams.get("n") ?? 200)));
        const p = join(opts.root, ".garu", "ui.log");
        if (!existsSync(p)) return json(res, { lines: [], path: p });
        const lines = readFileSync(p, "utf8").split("\n").filter((l) => l.trim()).slice(-n).map(redactLogLine);
        return json(res, { lines, path: p });
      }
      if (path === "/api/doctor") {
        // The doctor's checks, for Settings on the desktop: the phone would only be told to open a terminal it doesn't have.
        if (opts.demo) return json(res, { checks: [] });
        return json(res, { checks: doctor(await gatherFacts(opts.root, opts.port)) });
      }
      if (path === "/api/weekly") {
        // The Sunday note as it would post this minute: the owner sees it before the channel does.
        return json(res, { text: weeklyText(weeklyStats(store, { memory, inbox, agents: discover().agents.map((a) => a.garufile.name) })), posts: Boolean(opts.weeklyUrl) && !opts.demo });
      }
      // Backups from the page: make one now (the list is in /api/settings) and download one. A browser on
      // this computer, or a signed-in one, gets the file; the demo makes none.
      if (path === "/api/backups" && req.method === "POST") {
        if (opts.demo) return json(res, { error: t("This is the demo: it can't do that. Garu on your own computer can.") }, 403);
        let plan;
        try { plan = planBackup(opts.root); } catch (e) { return json(res, { error: (e as Error).message }, 400); }
        const file = join(backupDir, backupName());
        await writeBackup(plan, file);
        opts.log(`💾 ${t("backup written from the page: {file} ({runs} run(s), {mb} MB before packing)", { file, runs: plan.runs, mb: (plan.bytes / 1_048_576).toFixed(1) })}`);
        return json(res, { name: basename(file), at: new Date().toISOString(), bytes: statSync(file).size, backups: backupsList() }, 201);
      }
      const dlM = /^\/api\/backups\/(garu-backup-\d{4}-\d{2}-\d{2}-\d{4}\.tgz)$/.exec(path);
      if (dlM && req.method === "GET") {
        const file = join(backupDir, dlM[1]!);
        if (!existsSync(file)) return json(res, { error: t("not found") }, 404);
        res.writeHead(200, { "content-type": "application/gzip", "content-length": statSync(file).size, "content-disposition": `attachment; filename="${dlM[1]}"` });
        createReadStream(file).pipe(res);
        return;
      }
      if (path === "/api/settings") {
        // Only whether a key is set — never its value.
        const isSet = (k: string) => Boolean(process.env[k]);
        const agents = discover().agents;
        const referenced = new Set<string>();
        for (const a of agents) for (const t of a.garufile.tools) {
          const scan = (v: string) => { for (const m of v.matchAll(/\$\{([A-Z_][A-Z0-9_]*)\}/g)) referenced.add(m[1]!); };
          if (isRemoteServer(t)) { scan(t.url); Object.values(t.headers).forEach(scan); } else { t.args.forEach(scan); Object.values(t.env).forEach(scan); }
        }
        // Remote servers, plus local ones that sign in (shown with who they sign in with).
        const remotes = agents.flatMap((a) => a.garufile.tools.filter((t) => isRemoteServer(t) || t.auth === "oauth").map((t) => ({ agent: a.garufile.name, source: a.source, server: t.name, url: isRemoteServer(t) ? t.url : (t.oauth?.issuer ?? ""), local: !isRemoteServer(t), auth: t.auth ?? "none", signedIn: t.auth === "oauth" ? signInFor(t, authRoot).signedIn() : null, signedInAt: t.auth === "oauth" ? (signInFor(t, authRoot).signedInAt()?.toISOString() ?? null) : null })));
        // How this Garu can be reached from elsewhere: Tailscale serving the port, an address a proxy has used, or nothing yet. The
        // same list the pairing code offers (Tailscale's answer is cached half a minute); the addresses themselves stay out of here.
        const reachAddr = opts.demo ? [] : await addresses();
        const reachable = reachAddr.some((a) => a.via === "tailscale") ? "tailscale" : reachAddr.length ? "seen" : "none";
        return json(res, {
          version: VERSION,
          root: opts.root,
          up: opts.up || Boolean(opts.demo),
          demo: Boolean(opts.demo),
          user: opts.userName,
          host: opts.host,
          port: opts.port,
          providers: { gemini: isSet("GEMINI_API_KEY"), anthropic: isSet("ANTHROPIC_API_KEY"), openai: isSet("OPENAI_API_KEY"), openaiBase: process.env["OPENAI_BASE_URL"] ? new URL(process.env["OPENAI_BASE_URL"]).host : null, ollamaHost: isSet("OLLAMA_HOST") },
          env: [...referenced].sort().map((k) => ({ name: k, set: isSet(k) })),
          remotes,
          reachable,
          notify: Boolean(opts.notify),
          askTimeoutMin: Math.round((opts.askTimeoutMs ?? 24 * 60 * 60_000) / 60_000),
          askHoldMin: Math.round(ASK_HOLD_MS / 60_000),
          pruneDays: opts.pruneMs ? Math.round(opts.pruneMs / 86_400_000) : null,
          backup: opts.backupMs && opts.backupDir ? { days: Math.round(opts.backupMs / 86_400_000), dir: opts.backupDir } : null,
          backupDir,
          backups: backupsList(),
          weekly: Boolean(opts.weeklyUrl),
          monthlyBudgetUsd: monthlyBudget(),
          monthSpentUsd: store.costThisMonth().spentUsd,
          login: { required: requireLogin, direct: isDirectLoopback(req), tokenPath: opts.tokenPath },
        });
      }
      if (path.startsWith("/api/")) return json(res, { error: t("not found") }, 404);
      return serveStatic(res, opts.staticDir, path);
    } catch (e) {
      return json(res, { error: (e as Error).message }, (e as { status?: number }).status ?? 500);
    }
  });

  server.on("error", (e: NodeJS.ErrnoException) => {
    if (e.code === "EADDRINUSE") {
      lock.release();
      opts.log(`port ${opts.port} is already in use by another program; pick a port with --port.`);
      process.exit(1);
    }
    throw e;
  });
  server.listen(opts.port, opts.host);
  const url = `http://${opts.host === "0.0.0.0" ? "localhost" : opts.host}:${opts.port}`;
  closeAll = async () => {
      for (const w of watchers) w.close();
      for (const c of clients) c.end();
      clearTimeout(parkedTimer);
      if (parkedTicker) clearInterval(parkedTicker);
    routineTicker?.stop();
      if (pruneTicker) clearInterval(pruneTicker);
      if (weeklyTicker) clearInterval(weeklyTicker);
      // A restart shouldn't wait for an answer nobody is giving right now: a run waiting on an ask
      // parks (the ask stays open and the run comes back for it), and runs get ten seconds to wrap up.
      inbox.close();
      await scheduler?.stop(10_000);
      for (const until = Date.now() + 10_000; live.size && Date.now() < until; ) await new Promise((r) => setTimeout(r, 100));
      server.close();
      lock.release();
  };
  return { url, token, agents: scheduled, close };
}

/** Notable moments across all agents, newest first: what happened while you were away. */
/** Mask anything that could be a key: long opaque tokens, and the path/query of any URL (hosts stay). */
export function redactLogLine(line: string): string {
  return line
    .replace(/https?:\/\/([^\s/?#]+)[^\s]*/g, (_m, host: string) => `https://${host}/…`)
    .replace(/\b[A-Za-z0-9_-]{24,}\b/g, (m) => (/^\d{8}-\d{6}-[0-9a-f]{8}$/.test(m) ? m : "…"));
}

export function feed(store: RunStore, inbox: Inbox, limit: number) {
  type Item = { ts: string; kind: string; agent: string; runId: string; text: string; detail?: unknown };
  const items: Item[] = [];
  for (const r of store.allRuns().slice(0, 60)) {
    items.push({ ts: r.startedAt, kind: "run.start", agent: r.agent, runId: r.runId, text: `started (${r.trigger})` });
    if (r.endedAt) {
      items.push({
        ts: r.endedAt,
        kind: r.offline ? "run.offline" : `run.${r.status}`,
        agent: r.agent,
        runId: r.runId,
        text: r.summary ?? r.status,
        detail: { turns: r.turns, costUsd: r.costUsd, toolCalls: r.toolCalls },
      });
    }
  }
  for (const a of inbox.all()) {
    items.push({ ts: a.createdAt, kind: a.decision ? "approval.decided" : "approval.pending", agent: a.agent, runId: a.runId, text: a.tool, detail: a });
  }
  return items.sort((x, y) => y.ts.localeCompare(x.ts)).slice(0, limit);
}

const MAX_BODY_BYTES = 1_048_576;

/** The JSON object a request carries, or {}: never more than 1 MB, never anything but an object. */
/** How many agents may stand in a row: a person's or a schedule's run (0) may ask one (1), which may ask one more (2). */
export const MAX_ASK_HOPS = 2;

/**
 * Why one agent may not ask another right now, in a sentence the asking model can act on; null when it may.
 * Pure, so the rules are tested without a server: the asker never rings itself, only an agent with a
 * webhook door can be rung, a chain stops at MAX_ASK_HOPS, and a busy agent is a "later", not a queue.
 */
export function askRefusal(q: { asker: string; target: string; hop: number; agents: { name: string; door: boolean }[]; busy: boolean }): string | null {
  if (q.target === q.asker) return `an agent can't ask itself`;
  const t = q.agents.find((x) => x.name === q.target);
  if (!t) return `no agent named "${q.target}"; the agents that can be asked are: ${q.agents.filter((x) => x.door && x.name !== q.asker).map((x) => x.name).join(", ") || "none"}`;
  if (!t.door) return `${q.target} has no door for other agents: its owner would add "- webhook: ask" to its triggers`;
  if (q.hop >= MAX_ASK_HOPS) return `too many agents in a row: you were asked by an agent that was itself asked, so answer with what you have instead of asking ${q.target}`;
  if (q.busy) return `${q.target} is busy with a run right now; answer with what you have, or say it should be asked later`;
  return null;
}

async function readBody(req: import("node:http").IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    size += (c as Buffer).length;
    // Stop reading and answer 413; Node closes the connection after a response to an unread body.
    if (size > MAX_BODY_BYTES) throw Object.assign(new Error("request body too large"), { status: 413 });
    chunks.push(c as Buffer);
  }
  const text = Buffer.concat(chunks).toString("utf8");
  if (!text) return {};
  try {
    const v: unknown = JSON.parse(text);
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/**
 * Push an approval request to a URL. Plain text so ntfy.sh (free push to your phone) shows it as-is;
 * with a control-room address, a tap opens the Inbox there (ntfy's Click header). It names the agent,
 * the tool and the reason, never the arguments: an email's body or a file's content stays on this computer.
 */
export async function notify(url: string, r: ApprovalRequest, link?: string, kind: "new" | "last-call" = "new"): Promise<void> {
  const first = kind === "last-call"
    ? t("{agent} still waits on {tool}; with no answer it becomes a deny at {time}", { agent: r.agent, tool: r.tool, time: localTime(r.expiresAt, { seconds: false }) })
    : t("{agent} wants {tool}", { agent: r.agent, tool: r.tool });
  const body = `${first}\n${t("reason: {reason}", { reason: r.reason })}\n\n${link ? t("Tap to review.") : `garu approve ${r.id} · garu deny ${r.id}`}`;
  await pushText(url, kind === "last-call" ? `Garu: last call (${r.agent})` : `Garu: approval needed (${r.agent})`, body, link, kind === "last-call" ? "hourglass" : "lock");
}

/** The week in numbers, as the note reads in the channel. */
export function weeklyText(w: WeeklyStats): string {
  const cost = w.priced ? formatUsd(w.costUsd) : `${formatUsd(w.costUsd)}+`;
  const day = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString(locale() === "es" ? "es" : "en-US", { month: "short", day: "numeric" });
  const head = t("Garu, {from} to {to}: {runs} run(s), {actions} action(s) without asking, {asked} that asked you, {cost}.", { from: day(w.from), to: day(w.to), runs: w.runs, actions: w.actions, asked: w.asked, cost });
  const expired = w.expired ? ` ${w.expired === 1 ? t("1 ask expired unanswered, so it became a no.") : t("{n} asks expired unanswered, so they became a no.", { n: w.expired })}` : "";
  const notes = w.notes ? ` ${w.notes === 1 ? t("1 note remembered.") : t("{n} notes remembered.", { n: w.notes })}` : "";
  const lines = w.agents.map((a) => {
    const parts = [a.ok ? t("{n} ok", { n: a.ok }) : "", a.failed ? t("{n} failed", { n: a.failed }) : "", a.offline ? t("{n} cut off", { n: a.offline }) : "", a.waiting ? t("{n} waiting on you", { n: a.waiting }) : "", a.expired ? t("{n} expired unanswered", { n: a.expired }) : ""].filter(Boolean).join(", ");
    const blocked = a.blocked.length ? `, ${t("blocked {list}", { list: a.blocked.map((b) => `${b.tool}${b.runs > 1 ? ` ×${b.runs}` : ""}`).join(", ") })}` : "";
    return `• ${a.agent}: ${a.runs === 1 ? t("1 run") : t("{n} runs", { n: a.runs })}${parts ? ` (${parts})` : ""}${a.asked ? `, ${a.asked === 1 ? t("asked you once") : t("asked you {n} times", { n: a.asked })}` : ""}${blocked}, ${formatUsd(a.costUsd)}`;
  });
  // What stopped, so the note is also the week's to-do: the runs that ended badly, each with its reason.
  const weekday = (iso: string) => new Date(iso).toLocaleDateString(locale() === "es" ? "es" : "en-US", { weekday: "short" });
  const stopped = w.agents.flatMap((a) => a.stopped.map((s) => `  · ${a.agent}, ${weekday(s.at)}: ${s.status === "budget_exceeded" ? t("stopped at its cost cap") : s.status === "max_turns" ? t("stopped at its turn cap") : s.status === "blocked" ? t("blocked") : t("failed")}${s.summary ? ` — ${s.summary.replace(/\s+/g, " ").trim().slice(0, 160)}` : ""}`));
  return [head + expired + notes, ...lines, ...(stopped.length ? [t("What stopped:"), ...stopped] : [])].join("\n");
}

/** Post a text to a Slack or Discord incoming webhook (or anything that takes JSON), the way Tomay's post_message does. */
export async function postToChannel(url: string, text: string, fetchFn: typeof fetch = fetch): Promise<{ ok: true; host: string } | { ok: false; error: string }> {
  const u = new URL(url);
  const body = /discord\.com$|discordapp\.com$/.test(u.hostname) ? { content: text } : { text };
  try {
    const res = await fetchFn(u, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    return res.ok ? { ok: true, host: u.hostname } : { ok: false, error: `${u.hostname} answered HTTP ${res.status}` };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

/** One push: plain text so ntfy shows it as-is, with a tap that opens the control room's inbox when its address is known. Best effort. */
export async function pushText(url: string, title: string, body: string, link: string | undefined, tags: string, path = "/#/inbox"): Promise<void> {
  try {
    await fetch(url, {
      method: "POST",
      headers: {
        "content-type": "text/plain",
        Title: title,
        Priority: "high",
        Tags: tags,
        ...(link ? { Click: `${link.replace(/\/$/, "")}${path}` } : {}),
      },
      body,
    });
  } catch {
    /* best effort */
  }
}

function json(res: ServerResponse, body: unknown, status = 200): void {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
}

/** The build stamp of the page on disk (vite writes it into index.html), or null before the UI is built. */
function servedBuild(staticDir: string): string | null {
  try {
    return /<meta name="garu-build" content="([^"]*)"/.exec(readFileSync(join(staticDir, "index.html"), "utf8"))?.[1] ?? null;
  } catch {
    return null;
  }
}

function sse(res: ServerResponse, clients: Set<ServerResponse>, build: string | null): void {
  res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", connection: "keep-alive" });
  // The hello names the build being served: a browser page from an earlier one reloads itself.
  res.write(`event: hello\ndata: ${JSON.stringify({ build })}\n\n`);
  clients.add(res);
  const keepalive = setInterval(() => res.write(`: ping\n\n`), 25_000);
  res.on("close", () => {
    clearInterval(keepalive);
    clients.delete(res);
  });
}

/** The real path of a file, following symlinks; for one that doesn't exist yet, its nearest existing parent's. */
function realPathOf(p: string): string {
  try { return realpathSync(p); } catch { return p === dirname(p) ? p : join(realPathOf(dirname(p)), basename(p)); }
}

function serveStatic(res: ServerResponse, dir: string, urlPath: string): void {
  const rel = normalize(decodeURIComponent(urlPath)).replace(/^(\.\.[/\\])+/, "");
  let file = join(dir, rel);
  if (!file.startsWith(dir)) return void json(res, { error: t("forbidden") }, 403);
  if (!existsSync(file) || statSync(file).isDirectory()) file = join(dir, "index.html");
  if (!existsSync(file)) {
    res.writeHead(503, { "content-type": "text/plain" });
    return void res.end("control room UI is not built. Run: npm run build\n");
  }
  const type = MIME[extname(file)] ?? "application/octet-stream";
  const immutable = /\/assets\//.test(file);
  res.writeHead(200, { "content-type": type, "cache-control": immutable ? "public, max-age=31536000, immutable" : "no-cache" });
  res.end(readFileSync(file));
}
