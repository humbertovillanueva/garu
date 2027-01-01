#!/usr/bin/env node
import { Command } from "commander";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { auth } from "@modelcontextprotocol/sdk/client/auth.js";
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, unlinkSync, writeFileSync, cpSync, rmSync } from "node:fs";
import { execFile, spawn } from "node:child_process";
import { realpathSync } from "node:fs";
import { promisify } from "node:util";
import { tmpdir } from "node:os";
import { createServer as createHttpServer } from "node:http";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createInterface } from "node:readline/promises";
import { stdin, stdout, stderr } from "node:process";
import { join, relative, resolve } from "node:path";
import {
  nextFire,
  RoutineTicker,
  RoutineStore,
  AUTH_CALLBACK_PORT,
  AUTH_REDIRECT_URL,
  SCHEMA_URL,
  garufileJsonSchema,
  lintPolicy,
  SignInBusyError,
  startSignIn,
  type SignInFlow,
  signInFor,
  expandSpec,
  missingEnv,
  isRemoteServer,
  remoteTransport,
  DEFAULT_SANDBOX_IMAGE,
  GarufileError,
  GrantStore,
  Inbox,
  describeGrant,
  parseDuration,
  scopeFor,
  PolicyEngine,
  RunStore,
  Scheduler,
  assertValidCron,
  formatEvent,
  formatRequest,
  formatUsd,
  knownLanguage,
  localTime,
  parseGarufile,
  priceFor,
  readRun,
  runAgent,
  Memory,
  capReached,
  weeklyStats,
  discoverGarufiles,
  planPrune,
  applyPrune,
  listParked,
  type ApprovalRequest,
  type Approver,
  type Envelope,
  type Garufile,
  type SchedulerEvent,
  withGrants,
  claimFolder,
  FolderHeldError,
  LockUnreadableError,
  LockContendedError,
  lockHolder,
} from "@garu/kernel";

import { startUiServer, weeklyText, postToChannel, pushText, folderHeldSentence, lockUnreadableSentence, lockContendedSentence } from "./ui-server.js";
import { tailscaleAddresses } from "./ui-addresses.js";
import { detectLocale, locale, setLocale, t } from "./i18n.js";
import { whyLines } from "./why.js";
import { doctor, MARK } from "./doctor.js";
import { gatherFacts, serviceRunning } from "./doctor-facts.js";
import { statusLines, type AgentFacts } from "./status.js";
import { backupName, peekBackup, planBackup, restoreBackup, writeBackup } from "./backup.js";
import { Cron } from "croner";
import { Reach } from "./ui-reach.js";
import { VERSION } from "./version.js";
import { KINDS, SCHEDULES, cronFor, fetchServerPath, isFreeModel, renderGarufile, suggestModel, type Kind, type Schedule, type ScaffoldAnswers } from "./scaffold.js";
import { policyLines } from "./words.js";
import { describeForInstall, fetchSource, installGarufile, installedAgents, lookUp, offerCatalog, planUpdate, resolveSource } from "./install.js";
import { catalogLines, catalogOf, catalogUrlFor, fetchCatalog } from "./catalog.js";
import { acrossLine, replayAcross, replayLines } from "./replay.js";
import { garufileMarkdown } from "./garufile-doc.js";
import { agentReadme } from "./share.js";
import { launchdLabel, launchdPlist, launchdPlistPath, logPath, serviceEnv, servicePath, serviceName, systemdUnit, systemdUnitPath } from "./service.js";

const DEFAULT_LOG_ROOT = resolve(process.cwd(), ".garu", "runs");
const DEFAULT_INBOX_ROOT = resolve(process.cwd(), ".garu", "inbox");
const DEFAULT_CHAT_ROOT = resolve(process.cwd(), ".garu", "chat");
const DEFAULT_MEMORY_ROOT = resolve(process.cwd(), ".garu", "memory");
const DEFAULT_TOKEN_PATH = resolve(process.cwd(), ".garu", "ui-token");
const DEFAULT_GRANTS_PATH = resolve(process.cwd(), ".garu", "grants.jsonl");
const DEFAULT_DISMISSED_PATH = resolve(process.cwd(), ".garu", "suggestions-dismissed.json");
const DEFAULT_BACKUP_DIR = resolve(process.cwd(), ".garu-backups");
/** Where `garu ui` listens unless told otherwise; `garu up` looks for a control room there when it has a push to send. */
const DEFAULT_UI_PORT = 4000;

// `garu log | head` must not crash when the reader closes the pipe.
stdout.on("error", (e: NodeJS.ErrnoException) => {
  if (e.code === "EPIPE") process.exit(0);
  throw e;
});

// The language is decided before any sentence is built: .env may set GARU_LANG, and the help text and
// option descriptions below are written at this point, not when a command runs.
loadDotEnv();
setLocale(detectLocale());

const program = new Command()
  .name("garu")
  .description(t("Garu — the open personal agent cloud. Run agents that can only act through policy you wrote."))
  .version(VERSION, "-V, --version", t("show the version"))
  .helpOption("-h, --help", t("show help for a command"))
  .helpCommand("help [command]", t("show help for a command"));

program
  .command("validate")
  .argument("[file]", t("Garufile path"), "Garufile.yaml")
  .description(t("Parse a Garufile and lint its policy"))
  .action((file: string) => {
    loadDotEnv();
    const g = loadGarufile(file);
    const engine = new PolicyEngine(g.policy);
    const dead = engine.unreachableRules();
    stdout.write(`✔ ${file}: ${t("agent \"{name}\", model {model}, {tools} tool server(s), {rules} policy rule(s)", { name: g.name, model: g.model, tools: g.tools.length, rules: g.policy.length })}\n`);
    const needs = missingEnv(g.tools, process.env);
    if (needs.length) stdout.write(`  ⚠ ${t("needs {vars} — not set in .env, so this agent cannot run here yet", { vars: needs.map((n) => `$\{${n}\}`).join(", ") })}\n`);
    if (g.language) {
      const name = knownLanguage(g.language, locale());
      if (name) stdout.write(`  ${t("language: {name} ({code})", { name, code: g.language })}\n`);
      else stdout.write(`  ⚠ ${t("language \"{code}\" is not a code this computer knows (es, pt-BR, fr…); the date and the instruction to the model would fall back to English", { code: g.language })}\n`);
    }
    for (const tool of g.tools) {
      const signIn = tool.auth === "oauth" ? (signInFor(tool, resolve(process.cwd(), ".garu", "auth")).signedIn() ? ` · ${t("signed in")}` : ` · ✖ ${t("not signed in — run: {command}", { command: `garu auth ${file} ${tool.name}` })}`) : "";
      if (isRemoteServer(tool)) stdout.write(`  ${t("remote: {server} → {url}", { server: tool.name, url: tool.url })}${signIn || (Object.keys(tool.headers).length ? ` · ${t("headers from .env")}` : "")}\n`);
      else if (signIn) stdout.write(`  ${t("local: {server} signs in with {issuer}", { server: tool.name, issuer: String(tool.oauth?.issuer) })}${signIn}\n`);
    }
    for (const i of dead) {
      stdout.write(`  ⚠ ${t("policy rule #{n} ({tool}) is unreachable: an earlier rule matches everything", { n: i + 1, tool: g.policy[i]!.tool })}\n`);
    }
    const last = g.policy.at(-1);
    if (!last || last.tool !== "*") {
      stdout.write(`  ℹ ${t("no explicit catch-all rule; unmatched tools default to ask")}\n`);
    }
    for (const tr of g.triggers) {
      if (tr.cron) {
        try {
          assertValidCron(tr.cron);
          stdout.write(`  ${t("trigger: cron \"{cron}\"", { cron: tr.cron })}\n`);
        } catch (e) {
          fail((e as Error).message);
        }
      }
      if (tr.webhook) stdout.write(`  ${t("trigger: webhook \"{hook}\" (POST /api/agents/{name}/hooks/{hook} on the control room)", { hook: tr.webhook, name: g.name })}\n`);
    }
    if (g.sandbox) {
      stdout.write(`  ${t("sandbox: image {image}, network {network}, {memory} / {cpus} cpu", { image: g.sandbox.image, network: g.sandbox.network, memory: g.sandbox.memory, cpus: g.sandbox.cpus })}${g.sandbox.workspace ? `, ${t("workspace {path}", { path: g.sandbox.workspace })}` : ""}\n`);
    } else if (g.tools.some((t) => !isRemoteServer(t))) {
      stdout.write(`  ⚠ ${t("no sandbox: local tool servers run directly on this machine. Add a `sandbox:` block to containerise them.")}\n`);
    }
    if (g.budget.maxRunsPerDay !== undefined) stdout.write(`  ${t("budget: at most {n} runs a day", { n: g.budget.maxRunsPerDay })}\n`);
    const price = g.budget.pricing ?? priceFor(g.model);
    if (g.budget.maxCostUsd !== undefined) {
      stdout.write(`  ${t("budget: cap {cap} per run", { cap: formatUsd(g.budget.maxCostUsd) })}${price ? ` ${t("at ${input}/${output} per MTok", { input: price.inputPerMTok, output: price.outputPerMTok })}` : ` — ✖ ${t("model has no known price, add budget.pricing")}`}\n`);
    } else if (price && price.inputPerMTok === 0 && price.outputPerMTok === 0) {
      stdout.write(`  ${t("budget: model is priced at $0 (local/free), no cap needed")}\n`);
    } else {
      stdout.write(`  ⚠ ${t("no budget.maxCostUsd — fine for a one-off, risky for an always-on agent")}\n`);
    }
  });

program
  .command("run")
  .argument("[file]", t("Garufile path"), "Garufile.yaml")
  .option("-i, --input <text>", t("extra input for this run"))
  .option("--yes", t("auto-approve every `ask` decision (dangerous; for demos)"))
  .option("--deny", t("auto-deny every `ask` decision"))
  .option("--log-root <dir>", t("where run logs go"), DEFAULT_LOG_ROOT)
  .option("-q, --quiet", t("don't stream events to stderr"))
  .description(t("Run an agent once, right now"))
  .action(async (file: string, opts: { input?: string; yes?: boolean; deny?: boolean; logRoot: string; quiet?: boolean }) => {
    loadDotEnv();
    const g = loadGarufile(file);
    const approver = opts.yes ? autoApprove : opts.deny ? autoDeny : terminalApprover;
    const res = await runAgent({
      garufile: g,
      logRoot: opts.logRoot,
      memory: new Memory(DEFAULT_MEMORY_ROOT),
      approver,
      trigger: "manual",
      ...(opts.input ? { input: opts.input } : {}),
      ...(process.env["GARU_USER"] ? { owner: process.env["GARU_USER"] } : {}),
      ...(opts.quiet ? {} : { sink: (e) => stderr.write(formatEvent(e) + "\n") }),
    });
    if (res.output) stdout.write(res.output.trimEnd() + "\n");
    const cost = res.costUsd === null ? t("unpriced model") : formatUsd(res.costUsd);
    stderr.write(
      `\n${t("run {id} → {status} in {turns} turn(s), {tokens} tokens, {cost}. log: {path}", { id: res.runId, status: res.status, turns: res.turns, tokens: res.inputTokens + res.outputTokens, cost, path: res.logPath })}\n`,
    );
    process.exitCode = res.status === "ok" ? 0 : 1;
  });

program
  .command("up")
  .argument("<files...>", t("Garufiles to keep running on their cron triggers"))
  .option("--on-ask <mode>", t("what to do with `ask` decisions: inbox (pause for `garu approve`) | deny | allow | terminal"), "inbox")
  .option("--ask-timeout <time>", t("inbox mode: deny a request nobody answers after this long (30m, 24h, 7d; a bare number is minutes)"), "30")
  .option("--notify <url>", t("inbox mode: POST each approval request to this URL (ntfy.sh topic URLs work; GARU_NOTIFY_URL in .env is the default)"))
  .option("--inbox-root <dir>", t("where approval requests live"), DEFAULT_INBOX_ROOT)
  .option("--log-root <dir>", t("where run logs go"), DEFAULT_LOG_ROOT)
  .option("-q, --quiet", t("only print scheduler events, not every run step"))
  .option("--once", t("fire every cron agent once right now, then exit (for testing)"))
  .description(t("Run agents on their schedules until stopped (Ctrl-C)"))
  .action(async (files: string[], opts: { onAsk: string; askTimeout: string; notify?: string; inboxRoot: string; logRoot: string; quiet?: boolean; once?: boolean }) => {
    loadDotEnv();
    const authRoot = resolve(process.cwd(), ".garu", "auth");
    const agents = files.map((f) => ({ source: f, garufile: loadGarufile(f) })).filter((a) => {
      const needs = missingEnv(a.garufile.tools, process.env);
      if (needs.length) stderr.write(`${t("{agent}: not scheduled — needs {vars} in .env", { agent: a.garufile.name, vars: needs.join(", ") })}\n`);
      // Same as the control room: a server nobody has signed in for would fail every run at its first call.
      const signIn = a.garufile.tools.filter((tl) => tl.auth === "oauth" && !signInFor(tl, authRoot).signedIn()).map((tl) => tl.name);
      if (signIn.length) stderr.write(`${t("{agent}: not scheduled — sign in first: {command}", { agent: a.garufile.name, command: `garu auth ${a.source} ${signIn[0]}` })}\n`);
      return needs.length === 0 && signIn.length === 0;
    });
    if (agents.length === 0) fail(t("nothing to run: every agent given is missing something in .env or a sign-in"));
    if (!["inbox", "deny", "allow", "terminal"].includes(opts.onAsk)) fail(t("--on-ask must be inbox, deny, allow or terminal (got \"{mode}\")", { mode: opts.onAsk }));
    const timeoutMs = askTimeoutMs(opts.askTimeout);
    // One process per folder, like the control room: a garu up beside the login service would double every run.
    let lock: { release: () => void };
    try {
      lock = claimFolder(resolve(process.cwd(), ".garu", "garu.lock"), { pid: process.pid, kind: "up" }, {
        onLost: (holder) => { stderr.write(`✖ ${t("the folder's lock was taken by another Garu{who}; garu up stops so that one runs here", { who: holder ? ` (pid ${holder.pid})` : "" })}\n`); process.exit(2); },
      });
    } catch (e) {
      if (e instanceof FolderHeldError) fail(folderHeldSentence(e.holder));
      if (e instanceof LockUnreadableError) fail(lockUnreadableSentence(e.path, e.why));
      if (e instanceof LockContendedError) fail(lockContendedSentence(e.path));
      throw e;
    }
    process.once("exit", () => lock.release());
    // Kept by name so a stop can end its paused asks instead of waiting out their half hour.
    const inbox = opts.onAsk === "inbox"
      ? new Inbox({
          root: opts.inboxRoot,
          timeoutMs,
          onRequest: async (r) => {
            stderr.write(`\n┌ ${t("APPROVAL NEEDED  (expires {time})", { time: localTime(r.expiresAt, { seconds: false }) })}\n│ ${formatRequest(r)}\n└ garu approve ${r.id}   ·   garu deny ${r.id}\n\n`);
            // A control room served by Tailscale on the usual port is where a tap on the push should land.
            const pushUrl = opts.notify ?? process.env["GARU_NOTIFY_URL"];
            if (pushUrl) await notify(pushUrl, r, (await tailscaleAddresses(DEFAULT_UI_PORT))[0]);
          },
        })
      : undefined;
    // A grant made with `garu approve --for` answers here too, the way it does in the control room; the
    // store re-reads the file, since the terminal writes it from another process.
    const approver: Approver =
      opts.onAsk === "allow" ? autoApprove
      : opts.onAsk === "deny" ? unattendedDeny
      : withGrants(opts.onAsk === "terminal" ? terminalApprover : inbox!.approver(), new GrantStore(DEFAULT_GRANTS_PATH));

    const upStore = new RunStore(opts.logRoot);
    // Agents a routine is running right now: the schedule must not start them a second time.
    const busyRoutines = new Set<string>();
    const scheduler = new Scheduler({
      onEvent: printSchedulerEvent,
      catchUp: {
        lastRunAt: (agent) => {
          const r = upStore.lastScheduledRun(agent);
          return r ? new Date(r.startedAt) : null;
        },
      },
      // A routine's run counts as busy for the schedule, the way the control room's live map does.
      isBusy: (name) => busyRoutines.has(name),
      runner: async (a, trigger, dueAt) => {
        const c = capReached(a.garufile, upStore);
        if (c) throw new Error(t("{name} has already run {runs} times today (its cap is {cap} a day); it can run again tomorrow", { name: a.garufile.name, runs: c.runs, cap: c.cap }));
        return runAgent({
          garufile: a.garufile,
          logRoot: opts.logRoot,
          memory: new Memory(DEFAULT_MEMORY_ROOT),
          approver,
          trigger,
          ...(dueAt ? { dueAt } : {}),
          ...(opts.quiet ? {} : { sink: (e) => stderr.write(`  [${a.garufile.name}] ${formatEvent(e)}\n`) }),
          ...(process.env["GARU_USER"] ? { owner: process.env["GARU_USER"] } : {}),
        });
      },
    });

    const n = scheduler.start(agents);
    if (n === 0) fail(t("none of these Garufiles has a cron trigger; use `garu run` for one-off agents"));
    // Routines made from the page run here too, for the agents given.
    const routineTicker = new RoutineTicker({
      store: new RoutineStore(resolve(process.cwd(), ".garu", "routines")),
      hasAgent: (name) => agents.some((a) => a.garufile.name === name),
      // Busy when the schedule has it or another routine does: a routine waits instead of doubling a run.
      isBusy: (name) => scheduler.isRunning(name) || busyRoutines.has(name),
      run: async (r, input, dueAt) => {
        const a = agents.find((x) => x.garufile.name === r.agent)!;
        const c = capReached(a.garufile, upStore);
        if (c) throw new Error(t("{name} has already run {runs} times today (its cap is {cap} a day); it can run again tomorrow", { name: a.garufile.name, runs: c.runs, cap: c.cap }));
        busyRoutines.add(r.agent);
        try {
          const result = await runAgent({
            garufile: a.garufile, logRoot: opts.logRoot, memory: new Memory(DEFAULT_MEMORY_ROOT), approver, trigger: `routine:${r.id}`, input,
            ...(dueAt ? { dueAt } : {}),
            ...(opts.quiet ? {} : { sink: (e) => stderr.write(`  [${a.garufile.name}] ${formatEvent(e)}\n`) }),
            ...(process.env["GARU_USER"] ? { owner: process.env["GARU_USER"] } : {}),
          });
          return { runId: result.runId };
        } finally {
          busyRoutines.delete(r.agent);
        }
      },
      onEvent: (e) => { if (e.type === "fire") stderr.write(`▶ ${e.routine.agent} (${t("routine")} ${e.routine.id})\n`); else if (e.type === "failed") stderr.write(`✖ ${t("routine")} ${e.routine.id}: ${e.error}\n`); },
    });
    if (!opts.once) routineTicker.start();
    stderr.write(`${t("garu up: {schedules} schedule(s) across {agents} agent(s); ask → {mode}. Ctrl-C to stop.", { schedules: n, agents: agents.length, mode: opts.onAsk })}\n`);

    if (opts.once) {
      for (const a of agents) for (const t of a.garufile.triggers) if (t.cron) await scheduler.fire(a, t.cron);
      await scheduler.stop();
      lock.release();
      return;
    }

    const shutdown = (sig: string) => {
      stderr.write(`\n${t("{signal}: paused asks are declined; in-flight runs get 10 s to finish…", { signal: sig })}\n`);
      // Like the control room: a Ctrl-C shouldn't wait half an hour on an ask nobody is answering.
      inbox?.close();
      void scheduler.stop(10_000).then(() => { lock.release(); process.exit(0); });
    };
    process.once("SIGINT", () => shutdown("SIGINT"));
    process.once("SIGTERM", () => shutdown("SIGTERM"));
    await new Promise<never>(() => {}); // run until a signal
  });

const sandboxCmd = program.command("sandbox").description(t("Manage the Docker image tool servers run in"));
sandboxCmd
  .command("build")
  .option("--tag <name>", t("image tag"), DEFAULT_SANDBOX_IMAGE)
  .option("--context <dir>", t("Dockerfile directory"), defaultSandboxContext())
  .description(t("Build the sandbox image (node + common MCP servers)"))
  .action(async (opts: { tag: string; context: string }) => {
    if (!existsSync(join(opts.context, "Dockerfile"))) fail(t("no Dockerfile in {dir}", { dir: opts.context }));
    stderr.write(`${t("building {tag} from {dir}…", { tag: opts.tag, dir: opts.context })}\n`);
    let stderrTail = "";
    const code = await new Promise<number>((done) => {
      const p = spawn("docker", ["build", "-t", opts.tag, opts.context], { stdio: ["ignore", "inherit", "pipe"] });
      p.stderr.on("data", (d: Buffer) => {
        const text = d.toString();
        stderrTail = (stderrTail + text).slice(-2000);
        stderr.write(text);
      });
      p.on("error", (e: NodeJS.ErrnoException) => {
        if (e.code === "ENOENT") fail(t("Docker isn't installed or not on PATH. Install Docker Desktop and try again."));
        fail(e.message);
      });
      p.on("exit", (c) => done(c ?? 1));
    });
    if (code !== 0) {
      if (/docker API|docker\.sock|daemon/i.test(stderrTail)) fail(t("Docker is installed but not running. Start Docker Desktop, wait for the whale to settle, then try again."));
      fail(t("docker build exited with {code}", { code }));
    }
    stdout.write(`✔ ${t("built {tag}. Agents with a `sandbox:` block will use it.", { tag: opts.tag })}\n`);
  });

const service = program.command("service").description(t("Run the control room and the schedules as a login service, so a reboot doesn't take your agents down."));
const run = promisify(execFile);

/** Wait (up to 30 s) until launchd no longer knows the service: `bootout` returns before the stop has finished. */
async function launchdGone(uid: string, label: string): Promise<boolean> {
  const until = Date.now() + 30_000;
  while (Date.now() < until) {
    if (!(await quiet("launchctl", ["print", `gui/${uid}/${label}`]))) return true;
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}

/** Homebrew's node lives at a versioned path that `brew upgrade` replaces; the `opt` link survives upgrades. */
function stableNodePath(): string {
  for (const candidate of ["/opt/homebrew/opt/node/bin/node", "/usr/local/opt/node/bin/node"]) {
    try {
      if (realpathSync(candidate) === realpathSync(process.execPath)) return candidate;
    } catch {
      /* not installed that way */
    }
  }
  return process.execPath;
}
const quiet = async (cmd: string, args: string[]) => { try { await run(cmd, args); return true; } catch { return false; } };

service
  .command("install")
  .option("-p, --port <n>", t("port"), "4000")
  .option("--host <host>", t("bind address"), "127.0.0.1")
  .option("--as <name>", t("your name"), process.env["GARU_USER"] ?? process.env["USER"] ?? "you")
  .option("--notify <url>", t("POST approval requests to this URL"))
  .option("--backup <time>", t("write a backup of .garu once a day and keep them this long (7d); unset means none"))
  .option("--backup-dir <dir>", t("where the backups go (a synced folder is the point)"))
  .option("--prune <time>", t("delete run logs older than this once a day (90d); unset keeps everything"))
  .option("--ask-timeout <time>", t("deny approvals nobody answers after this long (30m, 24h, 7d; a bare number is minutes)"), "24h")
  .option("--demo", t("install the public demo instead: no schedules, nothing runs, nothing is edited"))
  .description(t("Start `garu ui --up` for this folder at every login, and now."))
  .action(async (opts: { port: string; host: string; as: string; notify?: string; prune?: string; backup?: string; backupDir?: string; askTimeout: string; demo?: boolean }) => {
    loadDotEnv();
    const root = process.cwd();
    const as = process.env["GARU_USER"] && opts.as === (process.env["USER"] ?? "you") ? process.env["GARU_USER"] : opts.as;
    if (opts.prune) keepMs(opts.prune); // refused here, not at the service's first start
    if (opts.backup) keepMs(opts.backup);
    const args = [opts.demo ? "--demo" : "--up", "--as", as, "--port", opts.port, "--host", opts.host, "--ask-timeout", opts.askTimeout, ...(opts.notify ? ["--notify", opts.notify] : []), ...(opts.prune ? ["--prune", opts.prune] : []), ...(opts.backup ? ["--backup", opts.backup, ...(opts.backupDir ? ["--backup-dir", resolve(opts.backupDir)] : [])] : [])];
    const spec = { root, node: stableNodePath(), entry: fileURLToPath(import.meta.url), args, path: servicePath(process.env["PATH"]), env: serviceEnv(process.env) };
    mkdirSync(join(root, ".garu"), { recursive: true });
    if (process.platform === "darwin") {
      const plist = launchdPlistPath(root);
      mkdirSync(dirname(plist), { recursive: true });
      const label = launchdLabel(root);
      const uid = String(process.getuid?.() ?? 501);
      await quiet("launchctl", ["bootout", `gui/${uid}/${label}`]);
      // bootout returns before the old service has finished stopping (it waits for runs in flight);
      // loading the new file in that gap fails quietly and leaves nothing installed.
      await launchdGone(uid, label);
      writeFileSync(plist, launchdPlist(spec));
      const ok = (await quiet("launchctl", ["bootstrap", `gui/${uid}`, plist])) || (await quiet("launchctl", ["load", "-w", plist]));
      if (!ok) { stderr.write(`${t("wrote {file} but launchctl refused to load it. Try: {command}", { file: plist, command: `launchctl bootstrap gui/${uid} ${plist}` })}\n`); process.exit(1); }
      stdout.write(`✔ ${t("Garu will start at login and is starting now.")}\n  ${t("folder   {root}", { root })}\n  ${t("service  {service}", { service: label })}\n  ${t("log      {path}", { path: logPath(root) })}\n  ${t("control room → {url}", { url: `http://localhost:${opts.port}` })}\n\n${t("If you had `garu ui` running in a terminal, stop it (Ctrl-C): the service has the port now.")}\n`);
    } else if (process.platform === "linux") {
      const unit = systemdUnitPath(root);
      mkdirSync(dirname(unit), { recursive: true });
      writeFileSync(unit, systemdUnit(spec));
      const name = serviceName(root);
      const ok = (await quiet("systemctl", ["--user", "daemon-reload"])) && (await quiet("systemctl", ["--user", "enable", "--now", `${name}.service`]));
      if (!ok) { stderr.write(`${t("wrote {file} but systemctl --user could not enable it. Is this a desktop session? Try: {command}", { file: unit, command: `systemctl --user enable --now ${name}` })}\n`); process.exit(1); }
      stdout.write(`✔ ${t("Garu will start at login and is starting now.")}\n  ${t("folder   {root}", { root })}\n  ${t("service  {service}", { service: name })}\n  ${t("log      {path}", { path: logPath(root) })}\n  ${t("control room → {url}", { url: `http://localhost:${opts.port}` })}\n\n${t("On a server with no login session: loginctl enable-linger $USER keeps it running after you log out.")}\n`);
    } else {
      stderr.write(`${t("garu service is for macOS and Linux today. On Windows, run `garu ui --up` from Task Scheduler at log on.")}\n`);
      process.exit(1);
    }
  });

service
  .command("uninstall")
  .description(t("Stop the login service for this folder and remove it."))
  .action(async () => {
    const root = process.cwd();
    if (process.platform === "darwin") {
      const plist = launchdPlistPath(root);
      const uid = String(process.getuid?.() ?? 501);
      await quiet("launchctl", ["bootout", `gui/${uid}/${launchdLabel(root)}`]);
      if (existsSync(plist)) unlinkSync(plist);
    } else if (process.platform === "linux") {
      const name = serviceName(root);
      await quiet("systemctl", ["--user", "disable", "--now", `${name}.service`]);
      const unit = systemdUnitPath(root);
      if (existsSync(unit)) unlinkSync(unit);
      await quiet("systemctl", ["--user", "daemon-reload"]);
    }
    stdout.write(`✔ ${t("removed. Garu no longer starts at login for {root}.", { root })}\n`);
  });

service
  .command("status")
  .description(t("Is the login service for this folder installed and running?"))
  .action(async () => {
    const root = process.cwd();
    const installed = process.platform === "darwin" ? existsSync(launchdPlistPath(root)) : process.platform === "linux" ? existsSync(systemdUnitPath(root)) : false;
    if (!installed) { stdout.write(`${t("not installed for {root}. `garu service install` sets it up.", { root })}\n`); return; }
    const running = await serviceRunning(root);
    stdout.write(`${running ? `● ${t("running")}` : `○ ${t("installed but not running")}`} — ${process.platform === "darwin" ? launchdLabel(root) : serviceName(root)}\n  ${t("log: {path}", { path: logPath(root) })}\n`);
  });

service
  .command("restart")
  .description(t("Restart the login service, e.g. after `npm run build` or a schedule change in a Garufile."))
  .action(async () => {
    const root = process.cwd();
    let ok = false;
    if (process.platform === "darwin") {
      if (!existsSync(launchdPlistPath(root))) { stdout.write(`${t("not installed for {root}. `garu service install` sets it up.", { root })}\n`); return; }
      const uid = String(process.getuid?.() ?? 501);
      ok = await quiet("launchctl", ["kickstart", "-k", `gui/${uid}/${launchdLabel(root)}`]);
      // Not loaded at all (an install or uninstall that stopped halfway): loading it also starts it.
      if (!ok) ok = await quiet("launchctl", ["bootstrap", `gui/${uid}`, launchdPlistPath(root)]);
    } else if (process.platform === "linux") {
      if (!existsSync(systemdUnitPath(root))) { stdout.write(`${t("not installed for {root}. `garu service install` sets it up.", { root })}\n`); return; }
      ok = await quiet("systemctl", ["--user", "restart", `${serviceName(root)}.service`]);
    } else {
      stderr.write(`${t("garu service is for macOS and Linux today.")}\n`);
      process.exit(1);
    }
    if (!ok) { stderr.write(`${t("could not restart; try `garu service uninstall` then `garu service install`.")}\n`); process.exit(1); }
    stdout.write(`✔ ${t("restarted. Garu is coming back up on the current build; `garu service logs` shows it.")}\n`);
  });

service
  .command("logs")
  .option("-n <lines>", t("how many lines"), "60")
  .description(t("Show the end of the service log."))
  .action((opts: { n: string }) => {
    const p = logPath(process.cwd());
    if (!existsSync(p)) { stdout.write(`${t("no log yet at {path}", { path: p })}\n`); return; }
    const lines = readFileSync(p, "utf8").split("\n");
    stdout.write(lines.slice(-Number(opts.n)).join("\n") + "\n");
  });

program
  .command("ui")
  .option("-p, --port <n>", t("port"), "4000")
  .option("--host <host>", t("bind address (localhost only by default)"), "127.0.0.1")
  .option("--up", t("also run cron schedules for every Garufile found under this directory"))
  .option("--ask-timeout <time>", t("deny approvals nobody answers after this long (30m, 24h, 7d; a bare number is minutes)"), "24h")
  .option("--notify <url>", t("POST approval requests to this URL (ntfy.sh topic URLs work; GARU_NOTIFY_URL in .env is the default)"))
  .option("--prune <time>", t("delete run logs older than this once a day (90d); unset keeps everything"))
  .option("--backup <time>", t("write a backup of .garu once a day and keep them this long (7d); unset means none"))
  .option("--backup-dir <dir>", t("where the backups go (a synced folder is the point)"), DEFAULT_BACKUP_DIR)
  .option("--log-root <dir>", t("where run logs live"), DEFAULT_LOG_ROOT)
  .option("--inbox-root <dir>", t("where approval requests live"), DEFAULT_INBOX_ROOT)
  .option("--as <name>", t("your name — how approvals are recorded and how agents address you"), process.env["GARU_USER"] ?? process.env["USER"] ?? "you")
  .option("--require-login", t("ask for the token even in the browser on this computer"))
  .option("--demo", t("a public demo: visitors can look around and answer the sample asks; nothing runs and nothing is edited"))
  .description(t("Open the control room: your agents, live, in the browser. Add --up to run their schedules too."))
  .action(async (opts: { port: string; host: string; up?: boolean; askTimeout: string; notify?: string; prune?: string; backup?: string; backupDir: string; logRoot: string; inboxRoot: string; as: string; requireLogin?: boolean; demo?: boolean }) => {
    loadDotEnv();
    const pruneMs = opts.prune ? keepMs(opts.prune) : undefined;
    const backupMs = opts.backup ? keepMs(opts.backup) : undefined;
    const staticDir = uiStaticDir();
    const log = (msg: string) => stderr.write(`${localTime()} ${msg}\n`);
    let srv: ReturnType<typeof startUiServer>;
    try { srv = startUiServer({
      port: Number(opts.port),
      host: opts.host,
      root: process.cwd(),
      logRoot: opts.logRoot,
      inboxRoot: opts.inboxRoot,
      chatRoot: DEFAULT_CHAT_ROOT,
      memoryRoot: DEFAULT_MEMORY_ROOT,
      grantsPath: DEFAULT_GRANTS_PATH,
      dismissedPath: DEFAULT_DISMISSED_PATH,
      staticDir,
      userName: opts.as,
      decider: `${opts.as} (ui)`,
      up: Boolean(opts.up) && !opts.demo,
      demo: Boolean(opts.demo),
      askTimeoutMs: askTimeoutMs(opts.askTimeout),
      ...((opts.notify ?? process.env["GARU_NOTIFY_URL"]) ? { notify: opts.notify ?? process.env["GARU_NOTIFY_URL"]! } : {}),
      ...(pruneMs ? { pruneMs } : {}),
      ...(backupMs ? { backupMs, backupDir: resolve(opts.backupDir) } : {}),
      ...(process.env["GARU_WEEKLY_WEBHOOK_URL"] ? { weeklyUrl: process.env["GARU_WEEKLY_WEBHOOK_URL"] } : {}),
      // The catalog "New agent" offers: Garu's own unless a person hosts their own.
      ...(process.env["GARU_CATALOG_URL"] ? { catalogUrl: process.env["GARU_CATALOG_URL"] } : {}),
      tokenPath: DEFAULT_TOKEN_PATH,
      requireLogin: Boolean(opts.requireLogin),
      log,
    }); } catch (e) { fail((e as Error).message); }
    stderr.write(`${t("garu control room")} → ${srv.url}${opts.requireLogin ? `/?token=${srv.token}` : ""}\n`);
    stderr.write(`  ${t("from your phone or another computer: scan the code in Settings → Your phone, or sign in with the token in .garu/ui-token")}\n`);
    if (!/^(127\.0\.0\.1|localhost|::1)$/.test(opts.host)) {
      stderr.write(`  ${t("bound to {host}: anyone on this network can reach the page; approving anything needs the token.", { host: opts.host })}\n`);
      stderr.write(`  ${t("For your phone, `{command}` on the default host is simpler — HTTPS, your devices only. See docs/phone.md.", { command: `tailscale serve --bg ${opts.port}` })}\n`);
    }
    if (!existsSync(join(staticDir, "index.html"))) stderr.write(`  ${t("UI not built yet: run `npm run build` in the repo")}\n`);
    if (opts.up && !opts.demo) stderr.write(`  ${t("running {n} cron schedule(s) from Garufiles under {dir}", { n: srv.agents, dir: process.cwd() })}\n`);
    if (opts.demo) stderr.write(`  ${t("demo mode: visitors can look around and answer the sample asks; nothing runs and nothing is edited")}\n`);
    stderr.write(`${t("Ctrl-C to stop.")}\n`);
    const shutdown = () => {
      stderr.write(`\n${t("stopping…")}\n`);
      void srv.close().then(() => process.exit(0));
    };
    process.once("SIGINT", shutdown);
    process.once("SIGTERM", shutdown);
    await new Promise<never>(() => {});
  });

program
  .command("inbox")
  .option("--inbox-root <dir>", t("where approval requests live"), DEFAULT_INBOX_ROOT)
  .option("--all", t("include decided and expired requests"))
  .description(t("List approval requests waiting for you"))
  .action((opts: { inboxRoot: string; all?: boolean }) => {
    const inbox = new Inbox({ root: opts.inboxRoot });
    const rows = opts.all ? inbox.all() : inbox.pending();
    if (rows.length === 0) {
      stdout.write((opts.all ? t("inbox is empty") : t("nothing waiting for approval")) + "\n");
      return;
    }
    for (const r of rows) {
      const state = r.decision ? (r.decision.approved ? t("approved by {who}", { who: r.decision.by }) : t("denied by {who}", { who: r.decision.by })) : t("pending, expires {time}", { time: localTime(r.expiresAt, { date: true, seconds: false }) });
      stdout.write(`${formatRequest(r)}\n    ${localTime(r.createdAt, { date: true, seconds: false })}  ·  ${state}\n`);
    }
  });

for (const [cmd, approved] of [["approve", true], ["deny", false]] as const) {
  const c = program
    .command(cmd)
    .argument("<id>", t("approval request id (from `garu inbox`)"))
    .option("--inbox-root <dir>", t("where approval requests live"), DEFAULT_INBOX_ROOT)
    .option("--as <name>", t("who is deciding"), process.env["USER"] ?? "terminal")
    .description(approved ? t("Let a paused tool call through") : t("Refuse a paused tool call"));
  if (approved) c.option("--for <duration>", t("also allow this agent+tool (same path/url/recipient) without asking, e.g. 24h, 7d"));
  else c.option("--note <text>", t("tell the agent why; it reads this before its next step"));
  c.action((id: string, opts: { inboxRoot: string; as: string; for?: string; note?: string }) => {
    const inbox = new Inbox({ root: opts.inboxRoot });
    try {
      const r = inbox.decide(id, approved, opts.as, opts.note);
      stdout.write(`${approved ? `✔ ${t("approved {tool} for {agent} — the run will continue", { tool: r.tool, agent: r.agent })}` : `✖ ${t("denied {tool} for {agent} — the run will continue", { tool: r.tool, agent: r.agent })}`}\n`);
      if (approved && opts.for) {
        const g = new GrantStore(DEFAULT_GRANTS_PATH).create({ agent: r.agent, tool: r.tool, scope: scopeFor(r.args), durationMs: parseDuration(opts.for), createdBy: opts.as });
        stdout.write(`  ${t("grant {id}: {what} until {time}", { id: g.id, what: describeGrant(g), time: localTime(g.expiresAt, { date: true, seconds: false }) })}\n`);
      }
    } catch (e) {
      fail((e as Error).message);
    }
  });
}

const grantsCmd = program.command("grants").description(t("Temporary allow rules created with approve --for"));
grantsCmd
  .command("list", { isDefault: true })
  .option("--all", t("include expired and revoked"))
  .description(t("List grants"))
  .action((opts: { all?: boolean }) => {
    const store = new GrantStore(DEFAULT_GRANTS_PATH);
    if (store.problem) fail(t("the grants file cannot be read ({reason}); until it can, no grant answers and every ask reaches you", { reason: store.problem.message }));
    const rows = opts.all ? store.all() : store.active();
    if (!rows.length) return void stdout.write((opts.all ? t("no grants") : t("no active grants")) + "\n");
    for (const g of rows) {
      const state = g.revokedAt ? t("revoked") : Date.parse(g.expiresAt) < Date.now() ? t("expired") : t("until {time}", { time: localTime(g.expiresAt, { date: true, seconds: false }) });
      stdout.write(`${g.id}  ${describeGrant(g)}  · ${state} · ${t("used {n}×", { n: g.uses })}\n`);
    }
  });
grantsCmd
  .command("revoke")
  .argument("<id>", t("grant id"))
  .description(t("End a grant now"))
  .action((id: string) => {
    try { const g = new GrantStore(DEFAULT_GRANTS_PATH).revoke(id); stdout.write(`${t("revoked {id}: {what}", { id: g.id, what: describeGrant(g) })}\n  ${t("A running control room sees it at its next ask.")}\n`); }
    catch (e) { fail((e as Error).message); }
  });

program
  .command("weekly")
  .description(t("The week in numbers, as the control room posts it on Sunday evening; --post sends it now."))
  .option("--post", t("post it to GARU_WEEKLY_WEBHOOK_URL now"))
  .option("--log-root <dir>", t("where run logs live"), DEFAULT_LOG_ROOT)
  .option("--inbox-root <dir>", t("where approval requests live"), DEFAULT_INBOX_ROOT)
  .action(async (opts: { post?: boolean; logRoot: string; inboxRoot: string }) => {
    loadDotEnv();
    const agents = discoverGarufiles(process.cwd()).agents.map((a) => a.garufile.name);
    const text = weeklyText(weeklyStats(new RunStore(opts.logRoot), { memory: new Memory(DEFAULT_MEMORY_ROOT), inbox: new Inbox({ root: opts.inboxRoot }), agents }));
    stdout.write(text + "\n");
    if (!opts.post) return;
    const url = process.env["GARU_WEEKLY_WEBHOOK_URL"];
    if (!url) {
      // No channel: the phone gets it, the way the control room does on Sunday.
      const push = process.env["GARU_NOTIFY_URL"];
      if (!push) fail(t("neither GARU_WEEKLY_WEBHOOK_URL nor GARU_NOTIFY_URL is set in .env"));
      await pushText(push, "Garu: the week in numbers", text, undefined, "calendar");
      stdout.write(`✔ ${t("pushed to the phone")}\n`);
      return;
    }
    const r = await postToChannel(url, text);
    if (!r.ok) fail(t("could not post: {error}", { error: r.error }));
    stdout.write(`✔ ${t("posted to {host}", { host: r.host })}\n`);
  });

program
  .command("prune")
  .description(t("Delete run logs older than a keep window. Without --yes it only says what would go."))
  .option("--keep <time>", t("how far back to keep (90d, 12h)"), "90d")
  .option("--yes", t("delete; without it, a dry run"))
  .option("--log-root <dir>", t("where run logs live"), DEFAULT_LOG_ROOT)
  .option("--inbox-root <dir>", t("where approval requests live"), DEFAULT_INBOX_ROOT)
  .option("--chat-root <dir>", t("where chat threads live"), DEFAULT_CHAT_ROOT)
  .action((opts: { keep: string; yes?: boolean; logRoot: string; inboxRoot: string; chatRoot: string }) => {
    const ms = keepMs(opts.keep);
    const plan = planPrune({ logRoot: opts.logRoot, inboxRoot: opts.inboxRoot, chatRoot: opts.chatRoot, keepMs: ms });
    const days = Math.round(ms / 86_400_000);
    const messages = plan.chats.reduce((n, c) => n + c.drop, 0);
    if (!plan.runs.length && !plan.requests.length && !messages) {
      stdout.write(`${t("nothing older than {days} days to prune", { days })}${plan.spared ? ` (${t("{n} old run(s) kept: running or parked", { n: plan.spared })})` : ""}\n`);
      return;
    }
    const first = plan.runs[0];
    const last = plan.runs.at(-1);
    stdout.write(`${t("{runs} run log(s), {requests} settled inbox request(s) and {messages} chat message(s) older than {days} days", { runs: plan.runs.length, requests: plan.requests.length, messages, days })}${first && last ? ` (${localTime(first.startedAt, { date: true, seconds: false })} – ${localTime(last.startedAt, { date: true, seconds: false })})` : ""}${plan.spared ? `; ${t("{n} old run(s) kept: running or parked", { n: plan.spared })}` : ""}\n`);
    if (!opts.yes) {
      stdout.write(`${t("Nothing deleted. Run again with --yes to delete them.")}\n`);
      return;
    }
    const n = applyPrune(plan);
    stdout.write(`✔ ${t("deleted {runs} run log(s), {requests} inbox request(s) and {messages} chat message(s)", { runs: n.runs, requests: n.requests, messages: n.messages })}\n`);
  });

program
  .command("log")
  .argument("[agent]", t("agent name (omit to list agents)"))
  .argument("[run]", t("run id (omit for the latest)"))
  .option("--log-root <dir>", t("where run logs live"), DEFAULT_LOG_ROOT)
  .option("--json", t("raw JSONL instead of pretty lines"))
  .description(t("Show the flight recorder for a run"))
  .action((agent: string | undefined, run: string | undefined, opts: { logRoot: string; json?: boolean }) => {
    if (!existsSync(opts.logRoot)) fail(t("no runs yet under {dir}", { dir: opts.logRoot }));
    if (!agent) {
      for (const a of readdirSync(opts.logRoot)) {
        const n = readdirSync(join(opts.logRoot, a)).filter((f) => f.endsWith(".jsonl")).length;
        stdout.write(`${a}  (${n === 1 ? t("1 run") : t("{n} runs", { n })})\n`);
      }
      return;
    }
    const dir = join(opts.logRoot, agent);
    if (!existsSync(dir)) fail(t("no runs for agent \"{agent}\"", { agent }));
    const runs = readdirSync(dir).filter((f) => f.endsWith(".jsonl")).sort();
    const pick = run ? `${run}.jsonl` : runs.at(-1);
    if (!pick || !existsSync(join(dir, pick))) fail(t("no run {run} for agent \"{agent}\"", { run: run ?? "", agent }));
    const events = readRun(join(dir, pick));
    for (const e of events) stdout.write((opts.json ? JSON.stringify(e) : formatEvent(e)) + "\n");
    if (!opts.json) stdout.write(summarize(events) + "\n");
  });

// ---------------------------------------------------------------------------
// garu why — what a run did and why, from its log: the question you ask when a run looks odd
// ---------------------------------------------------------------------------

program
  .command("why")
  .argument("[agent]", t("agent name (omit for every agent's latest run)"))
  .argument("[run]", t("run id (omit for the latest)"))
  .option("--log-root <dir>", t("where run logs live"), DEFAULT_LOG_ROOT)
  .description(t("Why a run did what it did: what went through, what asked you, what was blocked, what stopped it"))
  .action((agent: string | undefined, run: string | undefined, opts: { logRoot: string }) => {
    if (!existsSync(opts.logRoot)) fail(t("no runs yet under {dir}", { dir: opts.logRoot }));
    if (!agent) {
      // Every agent's latest run, the way the agent page's history reads: enough to know which to open.
      for (const a of readdirSync(opts.logRoot).sort()) {
        const latest = readdirSync(join(opts.logRoot, a)).filter((f) => f.endsWith(".jsonl")).sort().at(-1);
        if (!latest) continue;
        stdout.write(`${a} · ${latest.replace(/\.jsonl$/, "")}\n`);
        for (const line of whyLines(readRun(join(opts.logRoot, a, latest)))) stdout.write(`  · ${line}\n`);
      }
      return;
    }
    const dir = join(opts.logRoot, agent);
    if (!existsSync(dir)) fail(t("no runs for agent \"{agent}\"", { agent }));
    const runs = readdirSync(dir).filter((f) => f.endsWith(".jsonl")).sort();
    const pick = run ? `${run}.jsonl` : runs.at(-1);
    if (!pick || !existsSync(join(dir, pick))) fail(t("no run {run} for agent \"{agent}\"", { run: run ?? "", agent }));
    stdout.write(`${agent} · ${pick.replace(/\.jsonl$/, "")}\n`);
    for (const line of whyLines(readRun(join(dir, pick)))) stdout.write(`  · ${line}\n`);
  });

const routineCmd = program
  .command("routine")
  .description(t("Scheduled messages to an agent, made without touching its Garufile: list, add, pause, resume, remove"));
const routineStore = () => new RoutineStore(resolve(process.cwd(), ".garu", "routines"));
routineCmd
  .command("list", { isDefault: true })
  .description(t("Every routine, with when it fires next"))
  .action(() => {
    const all = routineStore().list();
    if (!all.length) { stdout.write(`${t("No routines yet. garu routine add <agent> \"<words>\" --at <time> | --cron <pattern>")}\n`); return; }
    const now = new Date();
    for (const r of all) {
      const next = nextFire(r, now);
      const when = r.cron ? `cron ${r.cron}` : t("once, {time}", { time: new Date(r.at!).toLocaleString() });
      const state = r.missed ? t("missed") : r.paused ? t("paused") : next ? t("next {time}", { time: next.toLocaleString() }) : t("done");
      stdout.write(`${r.id}  ${r.agent.padEnd(8)} ${when}  · ${state}\n    ${r.message.replace(/\s+/g, " ").slice(0, 100)}\n`);
    }
  });
routineCmd
  .command("add")
  .argument("<agent>", t("agent name"))
  .argument("<message>", t("what to tell it, in your words"))
  .option("--at <time>", t("once, at this time (ISO or anything Date reads, this computer's zone)"))
  .option("--cron <pattern>", t("repeating, on this cron pattern"))
  .description(t("Make a routine: once at a time, or repeating on a cron"))
  .action((agent: string, message: string, opts: { at?: string; cron?: string }) => {
    if (!discoverGarufiles(process.cwd()).agents.some((a) => a.garufile.name === agent)) fail(t("no agent called \"{agent}\" under this folder", { agent }));
    if (opts.at && Number.isNaN(Date.parse(opts.at))) fail(t("\"{at}\" is not a time; try 2026-12-22T07:00 or \"Dec 22 2026 07:00\"", { at: opts.at }));
    let r;
    try { r = routineStore().add({ agent, message, ...(opts.at ? { at: new Date(opts.at).toISOString() } : {}), ...(opts.cron ? { cron: opts.cron } : {}) }); } catch (e) { fail((e as Error).message); }
    const next = nextFire(r);
    stdout.write(`✔ ${r.id}: ${agent}, ${r.cron ? `cron ${r.cron}` : t("once, {time}", { time: new Date(r.at!).toLocaleString() })}${next ? ` · ${t("next {time}", { time: next.toLocaleString() })}` : ""}\n`);
    stdout.write(`  ${t("It fires while the control room runs the schedules (garu ui --up, or the login service) or garu up.")}\n`);
  });
for (const [verb, paused] of [["pause", true], ["resume", false]] as const) {
  routineCmd
    .command(verb)
    .argument("<id>", t("the routine's id, from garu routine list"))
    .description(paused ? t("Keep a routine but stop it firing") : t("Let a paused routine fire again"))
    .action((id: string) => {
      try { routineStore().update(id, { paused }); } catch (e) { fail((e as Error).message); }
      stdout.write(`✔ ${id} ${paused ? t("paused") : t("resumed")}\n`);
    });
}
routineCmd
  .command("remove")
  .argument("<id>", t("the routine's id, from garu routine list"))
  .description(t("Remove a routine"))
  .action((id: string) => {
    if (!routineStore().remove(id)) fail(t("no routine {id}", { id }));
    stdout.write(`✔ ${id} ${t("removed")}\n`);
  });

program
  .command("replay")
  .argument("<agent>", t("agent name"))
  .argument("[run]", t("run id (omit for the latest)"))
  .option("--log-root <dir>", t("where run logs live"), DEFAULT_LOG_ROOT)
  .option("--all", t("every run of the agent: the ones that would change, and the totals"))
  .description(t("A past run through today's rules: which of its calls would go another way now, and under which rule"))
  .action((agent: string, run: string | undefined, opts: { logRoot: string; all?: boolean }) => {
    const a = discoverGarufiles(process.cwd()).agents.find((x) => x.garufile.name === agent);
    if (!a) fail(t("no agent called \"{agent}\" under this folder", { agent }));
    const dir = join(opts.logRoot, agent);
    if (!existsSync(dir)) fail(t("no runs for agent \"{agent}\"", { agent }));
    const runs = readdirSync(dir).filter((f) => f.endsWith(".jsonl")).sort();
    if (opts.all) {
      const logs = runs.map((f) => ({ runId: f.replace(/\.jsonl$/, ""), events: readRun(join(dir, f)) }));
      const across = replayAcross(logs, a.garufile.policy);
      for (const c of across.changed) {
        stdout.write(`${agent} · ${c.runId}\n`);
        for (const line of replayLines(logs.find((l) => l.runId === c.runId)!.events, a.garufile.policy).slice(1)) stdout.write(`  ${line}\n`);
      }
      stdout.write(`${acrossLine(across)}\n`);
      return;
    }
    const pick = run ? `${run}.jsonl` : runs.at(-1);
    if (!pick || !existsSync(join(dir, pick))) fail(t("no run {run} for agent \"{agent}\"", { run: run ?? "", agent }));
    stdout.write(`${agent} · ${pick.replace(/\.jsonl$/, "")}\n`);
    for (const line of replayLines(readRun(join(dir, pick)), a.garufile.policy)) stdout.write(`  ${line}\n`);
  });

program
  .command("install")
  .argument("[source]", t("a name from the catalog, an https URL, github:owner/repo/path/Garufile.yaml, or a file; none lists the catalog"))
  .option("--from <url>", t("the catalog a name is looked up in (Garu's own, in your language)"), catalogUrlFor(locale()))
  .option("--name <name>", t("install it under another name"))
  .option("--force", t("overwrite an existing agent of that name"))
  .option("-y, --yes", t("don't ask; install it"))
  .option("--update", t("bring the newer file for every agent installed from somewhere (or the one named), after showing what changes"))
  .description(t("Bring an agent by name, from a URL or a file: see what it runs and what it may do, then it lands under agents/"))
  .action(async (source: string | undefined, opts: { from: string; name?: string; force?: boolean; yes?: boolean; update?: boolean }) => {
    loadDotEnv();
    if (opts.update) {
      const all = installedAgents(process.cwd()).filter((a) => !source || a.name === source);
      if (!all.length) { stdout.write(`${source ? t("{name} was not installed from anywhere Garu knows; install it with a source first.", { name: source }) : t("No agent here says where it was installed from.")}\n`); return; }
      for (const a of all) {
        let remote: string;
        try { remote = await fetchSource(resolveSource(a.source, opts.from)); } catch (e) { stdout.write(`✖ ${a.name}: ${(e as Error).message}\n`); continue; }
        const local = readFileSync(a.path, "utf8");
        const plan = planUpdate(local, remote);
        if (plan.same) { stdout.write(`✔ ${t("{name} is up to date ({source})", { name: a.name, source: a.source })}\n`); continue; }
        let g;
        try { g = parseGarufile(remote, a.source); } catch (e) { stdout.write(`✖ ${a.name}: ${t("that is not a Garufile Garu accepts: {reason}", { reason: (e as Error).message })}\n`); continue; }
        stdout.write(`\n${t("{name}: {added} line(s) added, {removed} removed since {day}", { name: a.name, added: plan.added, removed: plan.removed, day: a.day ?? "?" })}\n`);
        stdout.write(`${describeForInstall(g, process.env).map((l) => `  ${l}`).join("\n")}\n`);
        if (!opts.yes) {
          if (!stdin.isTTY) fail(t("not a terminal; add --yes to install without asking"));
          const rl = createInterface({ input: stdin, output: stdout });
          const ans = (await rl.question(`${t("Replace {file} with it? Your edits to the file are lost.", { file: relative(process.cwd(), a.path) })} [y/N] `)).trim().toLowerCase();
          rl.close();
          if (!ans.startsWith("y")) { stdout.write(`${t("Left as it was.")}\n`); continue; }
        }
        installGarufile(remote, process.cwd(), { name: a.name, force: true, from: a.source });
        stdout.write(`✔ ${relative(process.cwd(), a.path)}\n`);
      }
      return;
    }
    if (!source) {
      let c;
      try { c = await fetchCatalog(opts.from); } catch (e) { fail((e as Error).message); }
      stdout.write(`${t("Agents in {url}:", { url: opts.from })}\n`);
      const here = new Set(discoverGarufiles(process.cwd()).agents.map((a) => a.garufile.name));
      for (const l of catalogLines(c, here)) stdout.write(`  ${l}\n`);
      stdout.write(`\n${t("garu install <name> brings one here, after showing what it would do.")}\n`);
      return;
    }
    let text: string;
    // The file remembers where it came from (the catalog entry's own address, not the bare name), for --update.
    let from: string | undefined;
    try {
      const src = resolveSource(source, opts.from);
      if (src.kind === "catalog") { const found = await lookUp(src); from = found.entry.source; text = await fetchSource(found.source); }
      else { if (src.kind === "url") from = source; text = await fetchSource(src); }
    } catch (e) { fail((e as Error).message); }
    let g;
    try { g = parseGarufile(text, source); } catch (e) { fail(t("that is not a Garufile Garu accepts: {reason}", { reason: (e as Error).message })); }
    stdout.write(`\n${describeForInstall(g, process.env).map((l) => `  ${l}`).join("\n")}\n\n`);
    if (!opts.yes) {
      if (!stdin.isTTY) fail(t("not a terminal; add --yes to install without asking"));
      const rl = createInterface({ input: stdin, output: stdout });
      const a = (await rl.question(`${t("Install it as agents/{name}/Garufile.yaml?", { name: opts.name ?? g.name })} [y/N] `)).trim().toLowerCase();
      rl.close();
      if (!a.startsWith("y")) { stdout.write(`${t("Nothing written.")}\n`); return; }
    }
    let r;
    try { r = installGarufile(text, process.cwd(), { ...(opts.name ? { name: opts.name } : {}), ...(opts.force ? { force: true } : {}), ...(from ? { from } : {}) }); } catch (e) { fail((e as Error).message); }
    stdout.write(`✔ ${relative(process.cwd(), r.file)}\n`);
    stdout.write(`  ${t("Edit {file} any time; {command} checks it.", { file: relative(process.cwd(), r.file), command: `npm run garu -- validate ${relative(process.cwd(), r.file)}` })}\n`);
    stdout.write(`  ${t("or open the control room (npm run garu -- ui --up), click {name}, and press Run job.", { name: r.garufile.name })}\n`);
  });

program
  .command("catalog")
  .argument("[file]", t("where to write it (prints it without one)"))
  .option("--repo <owner/name>", t("the GitHub repo the Garufiles live in: sources become github:owner/name/<path>"))
  .option("--base <url>", t("or the URL the files are served under, with the same paths"))
  .option("--lang <lang>", t("es: the Garufile.es.yaml editions, where there is one"))
  .description(t("Every agent under this folder as JSON, for garu install <name> --from"))
  .action((file: string | undefined, opts: { repo?: string; base?: string; lang?: string }) => {
    let c;
    try { c = catalogOf(process.cwd(), { ...(opts.repo ? { repo: opts.repo } : {}), ...(opts.base ? { base: opts.base } : {}), ...(opts.lang ? { lang: opts.lang } : {}) }); } catch (e) { fail((e as Error).message); }
    const text = JSON.stringify(c, null, 2) + "\n";
    if (!file) { stdout.write(text); return; }
    writeFileSync(file, text);
    stdout.write(`✔ ${t("{file}: {n} agent(s)", { file, n: c.agents.length })}\n`);
  });

program
  .command("share")
  .argument("<agent>", t("agent name"))
  .option("--source <source>", t("where the Garufile will live for others, like github:owner/repo/agents/name/Garufile.yaml"))
  .option("--print", t("print it instead of writing agents/<name>/README.md"))
  .description(t("A README beside the Garufile for whoever installs it: what it does, what it may do, what it needs, and the install line"))
  .action((agent: string, opts: { source?: string; print?: boolean }) => {
    loadDotEnv();
    const a = discoverGarufiles(process.cwd()).agents.find((x) => x.garufile.name === agent);
    if (!a) fail(t("no agent called \"{agent}\" under this folder", { agent }));
    const text = agentReadme(a.garufile, { ...(opts.source ? { source: opts.source } : {}), env: process.env });
    if (opts.print) { stdout.write(text); return; }
    const file = join(dirname(resolve(process.cwd(), a.source)), "README.md");
    writeFileSync(file, text);
    stdout.write(`✔ ${relative(process.cwd(), file)}\n`);
  });

program
  .command("schema")
  .argument("[file]", t("where to write it (prints it without one)"))
  .option("--markdown <file>", t("the Garufile reference as Markdown instead, written to this file (GARU_LANG picks the language)"))
  .description(t("The Garufile as a JSON Schema, for editors that validate and complete YAML"))
  .action((file: string | undefined, opts: { markdown?: string }) => {
    if (opts.markdown) {
      const es = locale() === "es";
      writeFileSync(opts.markdown, garufileMarkdown(es ? { label: "In English", file: "garufile.md" } : { label: "En español", file: "garufile.es.md" }));
      stdout.write(`✔ ${opts.markdown}\n`);
      return;
    }
    const text = JSON.stringify(garufileJsonSchema(), null, 2) + "\n";
    if (!file) { stdout.write(text); return; }
    writeFileSync(file, text);
    stdout.write(`✔ ${t("wrote {file}; a Garufile points at it with its first line: {line}", { file, line: `# yaml-language-server: $schema=${SCHEMA_URL}` })}\n`);
  });

program
  .command("try")
  .argument("<agent>", t("agent name"))
  .argument("<tool>", t("the call, as server.tool (gmail.create_draft)"))
  .argument("[args]", t("its arguments as JSON, like '{\"to\": \"lena@example.com\"}'"))
  .description(t("What the agent's rules would do with a call, without running it: the decision and the rule that made it"))
  .action((agent: string, tool: string, args: string | undefined) => {
    const a = discoverGarufiles(process.cwd()).agents.find((x) => x.garufile.name === agent);
    if (!a) fail(t("no agent called \"{agent}\" under this folder", { agent }));
    const dot = tool.indexOf(".");
    if (dot <= 0 || dot === tool.length - 1) fail(t("A tool is server.tool, like gmail.create_draft."));
    let parsed: Record<string, unknown> = {};
    if (args) {
      try { const v: unknown = JSON.parse(args); if (!v || typeof v !== "object" || Array.isArray(v)) throw new Error("not an object"); parsed = v as Record<string, unknown>; }
      catch { fail(t("the arguments must be a JSON object")); }
    }
    const d = new PolicyEngine(a.garufile.policy).decide({ server: tool.slice(0, dot), tool: tool.slice(dot + 1), args: parsed });
    const mark = d.action === "allow" ? "✔" : d.action === "ask" ? "?" : "✖";
    stdout.write(`${mark} ${d.action}  ${tool}\n`);
    if (d.ruleIndex < 0) stdout.write(`  ${t("no rule matches it, so it asks you")}\n`);
    else if (d.reason.startsWith("rule #")) stdout.write(`  ${t("rule {n} ({tool}) decides; it gives no reason", { n: d.ruleIndex + 1, tool: d.matched })}\n`);
    else stdout.write(`  ${t("rule {n} ({tool}) decides: {reason}", { n: d.ruleIndex + 1, tool: d.matched, reason: d.reason })}\n`);
    for (const l of lintPolicy(a.garufile.policy, a.garufile.tools.map((tl) => tl.name))) {
      if (l.by !== undefined) stdout.write(`  ○ ${t("rule {n} ({tool}) never wins; rule {m} ({other}) above it matches first", { n: l.index + 1, tool: a.garufile.policy[l.index]!.tool, m: l.by + 1, other: a.garufile.policy[l.by]!.tool })}\n`);
    }
    stdout.write(`\n${policyLines(a.garufile.policy).map((l) => `  ${l}`).join("\n")}\n`);
  });

// ---------------------------------------------------------------------------
// garu demo — a seeded control room in thirty seconds, no key, no agents of your own
// ---------------------------------------------------------------------------

program
  .command("demo")
  .description(t("A control room full of made-up runs and a waiting ask, in a temporary folder: look around before you make an agent"))
  .option("-p, --port <n>", t("port"), "4199")
  .option("--lang <code>", t("en or es: the agents and the sample mail in that language"), locale())
  .option("--as <name>", t("your name — how approvals are recorded and how agents address you"), process.env["GARU_USER"] ?? process.env["USER"] ?? "you")
  .option("--no-open", t("don't open the browser"))
  .action(async (opts: { port: string; lang: string; as: string; open: boolean }) => {
    const here = dirname(fileURLToPath(import.meta.url)); // packages/cli/dist
    const repo = resolve(here, "..", "..", "..");
    const seeder = join(repo, "scripts", "demo-data.mjs");
    if (!existsSync(seeder) || !existsSync(join(repo, "agents"))) fail(t("garu demo needs the repo (its agents/ and scripts/demo-data.mjs); run it from a checkout"));
    const lang = opts.lang === "es" ? "es" : "en";
    const folder = join(tmpdir(), `garu-demo-${lang}`);
    rmSync(folder, { recursive: true, force: true });
    mkdirSync(folder, { recursive: true });
    // The real agents and examples, so the demo's rules and schedules are the real ones; the Spanish demo runs the .es editions.
    for (const dir of ["agents", "examples"]) {
      cpSync(join(repo, dir), join(folder, dir), { recursive: true, filter: (src) => !/node_modules|\.garu/.test(src) });
      if (lang === "es") for (const a of readdirSync(join(folder, dir))) {
        const es = join(folder, dir, a, "Garufile.es.yaml");
        if (existsSync(es)) cpSync(es, join(folder, dir, a, "Garufile.yaml"));
      }
    }
    stdout.write(`${t("seeding a demo in {folder}…", { folder })}\n`);
    await run("node", [seeder, `--lang=${lang}`, "--force"], { cwd: folder });
    const url = `http://127.0.0.1:${opts.port}/`;
    stdout.write(`${t("the demo control room: {url}", { url })}\n`);
    const child = spawn(process.execPath, [join(here, "index.js"), "ui", "-p", opts.port, "--demo", "--as", opts.as, "--log-root", join(folder, ".garu", "runs"), "--inbox-root", join(folder, ".garu", "inbox")], { cwd: folder, stdio: "inherit", env: { ...process.env, GARU_LANG: lang } });
    if (opts.open) setTimeout(() => { const cmd = process.platform === "darwin" ? "open" : process.platform === "win32" ? "cmd" : "xdg-open"; execFile(cmd, process.platform === "win32" ? ["/c", "start", url] : [url], () => {}); }, 1500);
    await new Promise<void>((res) => child.on("exit", () => res()));
  });

// ---------------------------------------------------------------------------
// garu backup / restore — .garu in one file, and the way back
// ---------------------------------------------------------------------------

program
  .command("backup")
  .argument("[file]", t("where to write it (default: garu-backup-<date>.tgz in this folder)"))
  .description(t("One file with everything under .garu: runs, inbox, grants, notebooks, sign-ins, the token"))
  .action(async (file: string | undefined) => {
    const root = process.cwd();
    let plan;
    try { plan = planBackup(root); } catch (e) { fail((e as Error).message); }
    const out = file ?? backupName();
    await writeBackup(plan, out);
    const mb = (plan.bytes / 1_048_576).toFixed(1);
    stdout.write(`✔ ${t("wrote {file}: {runs} run(s), {requests} inbox request(s), {notebooks} notebook(s), {signIns} sign-in(s), {mb} MB before packing", { file: out, runs: plan.runs, requests: plan.requests, notebooks: plan.notebooks, signIns: plan.signIns, mb })}\n`);
    stdout.write(`  ${t("Keep it somewhere else than this computer. It holds the sign-in token and the Google sign-ins: anyone with it is you to Garu.")}\n`);
  });

program
  .command("restore")
  .argument("<file>", t("a backup made by garu backup"))
  .option("--yes", t("replace the .garu that is here (it is moved aside, not deleted)"))
  .description(t("Put a backup's .garu into this folder"))
  .action(async (file: string, opts: { yes?: boolean }) => {
    const root = process.cwd();
    if (!existsSync(file)) fail(t("no such file: {file}", { file }));
    let tops: string[];
    try { tops = await peekBackup(file); } catch (e) { fail((e as Error).message); }
    if (existsSync(join(root, ".garu")) && !opts.yes) fail(t("there is a .garu here already; --yes moves it aside (to .garu.before-restore-<date>) and restores over it"));
    // Never under a running Garu: it would keep the old folder's schedules and its lock would be swept aside with the folder.
    const held = lockHolder(join(root, ".garu", "garu.lock"));
    if (held?.alive) fail(`${folderHeldSentence(held.holder)} ${t("Stop it before restoring.")}`);
    const { movedAside } = await restoreBackup(file, root);
    if (movedAside) stdout.write(`  ${t("the old .garu is at {path}", { path: movedAside })}\n`);
    stdout.write(`✔ ${t("restored .garu from {file}: {list}", { file, list: tops.join(", ") })}\n`);
    stdout.write(`  ${t("If the login service runs here, restart it: garu service restart")}\n`);
  });

// ---------------------------------------------------------------------------
// garu status — Home, for the terminal
// ---------------------------------------------------------------------------

program
  .command("status")
  .description(t("Every agent in one screen: what it's doing, when it runs next, how its last run went, what's waiting on you"))
  .option("--log-root <dir>", t("where run logs live"), DEFAULT_LOG_ROOT)
  .option("--inbox-root <dir>", t("where approval requests live"), DEFAULT_INBOX_ROOT)
  .option("-w, --watch [seconds]", t("redraw every few seconds (10 by default), for a terminal left open on the side"))
  .action(async (opts: { logRoot: string; inboxRoot: string; watch?: string | boolean }) => {
    loadDotEnv();
    const root = process.cwd();
    const every = opts.watch === undefined ? 0 : Math.max(2, Number(opts.watch === true ? 10 : opts.watch) || 10);
    for (;;) {
    const { agents } = discoverGarufiles(root);
    const store = new RunStore(opts.logRoot);
    const inbox = new Inbox({ root: opts.inboxRoot });
    const authRoot = resolve(root, ".garu", "auth");
    const parked = listParked(opts.logRoot);
    const pending = inbox.pending();
    // The schedules run when the login service does (garu ui --up by hand looks the same from here only while it runs; the service is the usual way).
    const installed = process.platform === "darwin" ? existsSync(launchdPlistPath(root)) : process.platform === "linux" ? existsSync(systemdUnitPath(root)) : false;
    const up = installed && (await serviceRunning(root));
    const byName = new Map(agents.map((a) => [a.garufile.name, a.garufile]));
    const summaries = new Map(store.agentSummaries().map((s) => [s.name, s]));
    const names = [...new Set([...byName.keys(), ...summaries.keys()])].sort();
    const facts: AgentFacts[] = names.map((name) => {
      const g = byName.get(name);
      const s = summaries.get(name);
      const cron = g?.triggers.find((tr) => tr.cron)?.cron ?? null;
      let nextRun: Date | null = null;
      if (cron && up) { try { nextRun = new Cron(cron, { paused: true }).nextRun(); } catch { /* reported by validate */ } }
      const last = s?.lastRun ?? null;
      return {
        name, cron, nextRun,
        last: last ? { startedAt: last.startedAt, endedAt: last.endedAt, status: last.status, offline: last.offline ?? false, busy: Boolean(last.busy), asked: last.toolCalls.ask, blocked: last.blocked ?? [], summary: last.summary } : null,
        pending: pending.filter((p) => p.agent === name).length,
        parked: parked.filter((p) => p.agent === name).length,
        runsToday: s?.runsToday ?? 0,
        cap: g?.budget.maxRunsPerDay ?? null,
        paused: g?.paused ?? false,
        costTodayUsd: s?.costTodayUsd ?? 0,
        needs: g ? [...missingEnv(g.tools, process.env), ...g.tools.filter((tl) => tl.auth === "oauth" && !signInFor(tl, authRoot).signedIn()).map((tl) => t("sign in to {server}", { server: tl.name }))] : [],
        lint: g ? lintPolicy(g.policy, g.tools.map((tl) => tl.name)).length : 0,
      };
    });
    const budgetUsd = Number(process.env["GARU_MONTHLY_BUDGET_USD"] ?? "");
    const retiredDir = join(root, ".garu", "retired");
    const retired = existsSync(retiredDir) ? [...new Set(readdirSync(retiredDir).map((d) => d.replace(/-\d{8}-\d{4}$/, "")))].sort() : [];
    const lines = statusLines({ agents: facts, up, budget: Number.isFinite(budgetUsd) && budgetUsd > 0 ? { usd: budgetUsd, spentUsd: store.costThisMonth().spentUsd } : null, retired });
    if (!every) { for (const line of lines) stdout.write(line + "\n"); return; }
    // The screen again, with the time, every few seconds; Ctrl-C ends it.
    stdout.write(`\x1b[2J\x1b[H${lines.join("\n")}\n\n${t("{time} · every {n} s · Ctrl-C to stop", { time: localTime(new Date(), { seconds: false }), n: every })}\n`);
    await new Promise((r) => setTimeout(r, every * 1000));
    }
  });

// ---------------------------------------------------------------------------
// garu doctor — what's wrong on this computer, in one go
// ---------------------------------------------------------------------------

program
  .command("doctor")
  .description(t("Check this computer in one go: Node, .env keys, Garufiles, sign-ins, the login service, Tailscale, what's waiting on you"))
  .option("-p, --port <port>", t("the control room's port, for the Tailscale check"), String(DEFAULT_UI_PORT))
  .action(async (opts: { port: string }) => {
    loadDotEnv();
    const root = process.cwd();
    const checks = doctor(await gatherFacts(root, Number(opts.port)));
    for (const c of checks) stdout.write(`${MARK[c.verdict]} ${c.text}\n`);
    if (checks.some((c) => c.verdict === "bad")) process.exitCode = 1;
  });

// ---------------------------------------------------------------------------
// garu new — scaffold an agent from a few questions
// ---------------------------------------------------------------------------

program
  .command("new")
  .argument("[name]", t("agent name (lowercase, digits, hyphens)"))
  .description(t("Create a new agent: a few questions, then a Garufile with a closed policy"))
  .option("--task <text>", t("what the agent does, in one or two sentences"))
  .option("--kind <kind>", t("its face: owl | fox | turtle | bee | cat | octopus | rabbit | bear | frog | penguin | raccoon | whale"))
  .option("--tagline <text>", t("one line of character shown under its name"))
  .option("--when <schedule>", t("manual | weekday-morning | hourly | daily | a cron expression"))
  .option("--model <provider/model>", t("e.g. gemini/gemini-3.5-flash-lite, ollama/qwen3:8b, openai/gpt-5-mini"))
  .option("--web <hosts>", t("comma-separated hosts it may fetch from, 'ask' to review each fetch, or 'none'"))
  .option("--fs <path>", t("a folder it can use, or 'none'"))
  .option("--write <mode>", t("allow | ask — whether it may write in that folder without asking"))
  .option("--runs-per-day <n>", t("at most this many runs a day; 'none' for no cap"))
  .option("--memory", t("give it a notebook between runs"))
  .option("--webhook <ENV_VAR>", t("post to a Slack/Discord webhook kept in this .env variable"))
  .option("--budget <usd>", t("cap per run in USD"))
  .option("-y, --yes", t("accept defaults for anything not given"))
  .option("--force", t("overwrite an existing Garufile"))
  .action(async (nameArg: string | undefined, opts: { task?: string; kind?: string; tagline?: string; when?: string; model?: string; web?: string; fs?: string; write?: string; webhook?: string; budget?: string; yes?: boolean; force?: boolean; runsPerDay?: string; memory?: boolean }) => {
    loadDotEnv();
    const interactive = !opts.yes && stdin.isTTY;
    const rl = interactive ? createInterface({ input: stdin, output: stdout }) : null;
    const ask = async (label: string, def?: string): Promise<string> => {
      if (!rl) return def ?? "";
      const a = (await rl.question(def !== undefined ? `${label} [${def}] ` : `${label} `)).trim();
      return a || def || "";
    };
    const yesNo = async (label: string, def: boolean): Promise<boolean> => {
      if (!rl) return def;
      const a = (await rl.question(`${label} ${def ? "[Y/n]" : "[y/N]"} `)).trim().toLowerCase();
      return a ? a.startsWith("y") : def;
    };
    const pick = async <T extends string>(label: string, choices: { key: T; label: string }[], def: T): Promise<T> => {
      if (!rl) return def;
      stdout.write(`${label}\n`);
      choices.forEach((c, i) => stdout.write(`  ${i + 1}) ${c.label}${c.key === def ? `   ${t("(default)")}` : ""}\n`));
      const a = (await rl.question(`> `)).trim();
      const n = Number(a);
      if (a && Number.isInteger(n) && n >= 1 && n <= choices.length) return choices[n - 1]!.key;
      return (choices.find((c) => c.key === a)?.key as T | undefined) ?? def;
    };
    const section = (s: string) => { if (rl) stdout.write(s ? `\n${s}\n` : "\n"); };

    try {
      if (rl) stdout.write(`\n${t("Let's make an agent. Enter accepts the default.")}\n`);

      // Or one of Garu's own, by name: the page's "Or bring one that exists", in the terminal. Only when nothing was given on the line.
      if (rl && !opts.task && !nameArg) {
        section("");
        const picked = await offerCatalog(catalogUrlFor(locale()), pick);
        if (picked) {
          const src = resolveSource(picked, catalogUrlFor(locale()));
          if (src.kind !== "catalog") fail(t("no agent called \"{name}\" in {catalog}; `garu install` with no name lists them", { name: picked, catalog: catalogUrlFor(locale()) }));
          const found = await lookUp(src);
          const text = await fetchSource(found.source);
          const g = parseGarufile(text, picked);
          stdout.write(`\n${describeForInstall(g, process.env).map((l) => `  ${l}`).join("\n")}\n\n`);
          if (!(await yesNo(t("Install it as agents/{name}/Garufile.yaml?", { name: g.name }), true))) { stdout.write(`${t("Nothing written.")}\n`); return; }
          const r = installGarufile(text, process.cwd(), { from: found.entry.source, ...(opts.force ? { force: true } : {}) });
          stdout.write(`✔ ${relative(process.cwd(), r.file)}\n`);
          stdout.write(`  ${t("or open the control room (npm run garu -- ui --up), click {name}, and press Run job.", { name: r.garufile.name })}\n`);
          return;
        }
      }

      // Task first: it's easier to name something once you've said what it does.
      let task = opts.task?.trim() ?? "";
      if (!task) {
        section(t("What should this agent do? One or two sentences, like you'd brief a new hire."));
        task = await ask(">");
      }
      if (!task) fail(t("--task is required when not interactive"));

      // Kind: its face, and a hint for the name
      let kind: Kind | undefined;
      if (opts.kind !== undefined) {
        if (!(opts.kind in KINDS)) fail(t("--kind must be one of {kinds}", { kinds: Object.keys(KINDS).join(", ") }));
        kind = opts.kind as Kind;
      } else if (rl) {
        section("");
        kind = await pick(t("What kind of agent is it? (this picks its face)"), (Object.keys(KINDS) as Kind[]).map((k) => ({ key: k, label: `${k.padEnd(8)} ${KINDS[k].label}` })), "cat");
      }

      // Name
      let name = nameArg ?? "";
      const suggested = kind ? KINDS[kind].names.find((n) => !existsSync(join("agents", n, "Garufile.yaml"))) : undefined;
      while (!/^[a-z][a-z0-9-]*$/.test(name)) {
        if (name) stdout.write(`  ${t("name must be lowercase letters, digits and hyphens, starting with a letter")}\n`);
        if (!rl) fail(t("agent name \"{name}\" must be lowercase letters, digits and hyphens", { name: name || t("(missing)") }));
        section("");
        name = (await ask(t("Name it (lowercase; this is what you'll call it):"), suggested)).toLowerCase();
      }
      const dir = join("agents", name);
      const file = join(dir, "Garufile.yaml");
      if (existsSync(file) && !opts.force) fail(t("{file} already exists (use --force to overwrite)", { file }));

      let tagline = opts.tagline?.trim();
      if (tagline === undefined && rl && kind) tagline = (await ask(t("One line of character for {name} (optional, shown under its name):", { name }))).trim() || undefined;

      // Schedule
      let schedule: Schedule;
      if (opts.when) {
        schedule = (opts.when in SCHEDULES ? (opts.when as Schedule) : { cron: opts.when });
      } else {
        section("");
        const k = await pick(t("When should it run?"), [
          { key: "manual", label: SCHEDULES.manual.label },
          { key: "weekday-morning", label: SCHEDULES["weekday-morning"].label },
          { key: "hourly", label: SCHEDULES.hourly.label },
          { key: "daily", label: SCHEDULES.daily.label },
          { key: "cron", label: t("a cron expression I'll type") },
        ], "manual");
        schedule = k === "cron" ? { cron: await ask(t("Cron (minute hour day month weekday):"), "0 9 * * *") } : k;
      }
      const cron = cronFor(schedule);
      if (cron) assertValidCron(cron);

      // Model
      const suggestions = suggestModel(process.env);
      let model = opts.model ?? "";
      if (!model) {
        section("");
        model = await pick(t("Which model?"), suggestions.map((s) => ({ key: s.model, label: `${s.model}   — ${s.why}` })), suggestions[0]!.model);
      }
      if (!/^[a-z0-9-]+\/.+$/.test(model)) fail(t("model must look like provider/model-id (got \"{model}\")", { model }));

      // Web
      let web: ScaffoldAnswers["web"] = null;
      if (opts.web !== undefined) {
        web = opts.web === "none" ? null : opts.web === "ask" ? { hosts: [] } : { hosts: opts.web.split(",").map((h) => h.trim()).filter(Boolean) };
      } else if (rl) {
        section("");
        if (await yesNo(t("Does it need to read from the web (APIs, pages)?"), false)) {
          const hosts = await ask(t("Which hosts? Comma-separated, e.g. api.github.com, hn.algolia.com. Empty = review every fetch:"));
          web = { hosts: hosts.split(",").map((h) => h.trim()).filter(Boolean) };
        }
      }

      // Files
      let fs: ScaffoldAnswers["fs"] = null;
      const defaultWs = `./${dir}/workspace`;
      if (opts.fs !== undefined) {
        if (opts.fs !== "none") fs = { path: opts.fs, write: opts.write === "allow" ? "allow" : "ask" };
      } else if (rl) {
        section("");
        if (await yesNo(t("Give it a folder to work in?"), true)) {
          const path = await ask(t("Folder:"), defaultWs);
          const write = (await yesNo(t("May it write there without asking each time? (it still can't touch anything outside)"), false)) ? "allow" : "ask";
          fs = { path, write };
        }
      } else if (opts.yes) {
        fs = { path: defaultWs, write: opts.write === "allow" ? "allow" : "ask" };
      }

      // Webhook
      let webhook: ScaffoldAnswers["webhook"] = null;
      if (opts.webhook) webhook = { envVar: opts.webhook };
      else if (rl) {
        section("");
        if (await yesNo(t("Should it be able to post to a Slack or Discord channel (always asks first)?"), false)) {
          const envVar = await ask(t("Name of the .env variable holding the webhook URL:"), `${name.toUpperCase().replace(/-/g, "_")}_WEBHOOK_URL`);
          webhook = { envVar };
        }
      }

      // Budget
      // A model Garu can't price (an openai/ one, say) gets no cap: the cap needs a price, and the run would refuse to start without one.
      let maxCostUsd: number | null = isFreeModel(model) || !priceFor(model) ? null : 0.05;
      if (opts.budget !== undefined) {
        maxCostUsd = Number(opts.budget);
        if (!Number.isFinite(maxCostUsd) || maxCostUsd < 0) fail(t("--budget must be a non-negative number"));
      } else if (rl && maxCostUsd !== null) {
        section("");
        const b = await ask(t("Cap per run, in dollars:"), String(maxCostUsd));
        maxCostUsd = Number(b);
        if (!Number.isFinite(maxCostUsd) || maxCostUsd < 0) fail(t("budget must be a non-negative number"));
      }

      // A cap on runs a day, and a notebook
      let maxRunsPerDay: number | null = null;
      if (opts.runsPerDay !== undefined) {
        if (opts.runsPerDay !== "none") { maxRunsPerDay = Number(opts.runsPerDay); if (!Number.isInteger(maxRunsPerDay) || maxRunsPerDay < 1) fail(t("--runs-per-day must be a whole number, or 'none'")); }
      } else if (rl) {
        const r = (await ask(t("Runs a day at most (empty = no cap):"), "")).trim();
        if (r) { maxRunsPerDay = Number(r); if (!Number.isInteger(maxRunsPerDay) || maxRunsPerDay < 1) fail(t("runs a day must be a whole number")); }
      }
      let memory = Boolean(opts.memory);
      if (!opts.memory && rl) memory = await yesNo(t("Should it keep a notebook between runs (a few short notes it writes; you read and edit them on its page)?"), false);

      const answers: ScaffoldAnswers = { name, task, model, schedule, web, fs, webhook, maxCostUsd, maxRunsPerDay, memory, fetchServerPath: fetchServerPath(), ...(kind ? { kind } : {}), ...(tagline ? { tagline } : {}) };
      const text = renderGarufile(answers);
      const g = parseGarufile(text, file); // never write a file the kernel would reject

      mkdirSync(dir, { recursive: true });
      if (fs && fs.path.startsWith("./")) mkdirSync(resolve(fs.path), { recursive: true });
      writeFileSync(file, text);

      stdout.write(`\n✔ ${file}\n`);
      stdout.write(`  ${g.description}\n`);
      stdout.write(`  ${t("model {model}", { model: g.model })} · ${cron ? t("cron \"{cron}\"", { cron }) : t("runs when told")} · ${t("{n} tool server(s)", { n: g.tools.length })} · ${t("{n} policy rules", { n: g.policy.length })}${maxCostUsd !== null ? ` · ${t("cap {cap}/run", { cap: formatUsd(maxCostUsd) })}` : ""}\n`);
      if (webhook) stdout.write(`\n  ${t("Add the webhook to .env before it runs:")}\n    read -s -p "webhook url: " W && echo && echo "${webhook.envVar}=$W" >> .env\n`);
      stdout.write(`\n  ${t("Try it:")}\n`);
      stdout.write(`    npm run garu -- run ${file}\n`);
      stdout.write(`  ${t("or open the control room (npm run garu -- ui --up), click {name}, and press Run job.", { name })}\n`);
      stdout.write(`  ${t("Edit {file} any time; {command} checks it.", { file, command: `npm run garu -- validate ${file}` })}\n`);
    } finally {
      rl?.close();
    }
  });

program
  .command("auth")
  .argument("<file>", t("Garufile path"))
  .argument("<server>", t("name of a tool server with `auth: oauth`"))
  .option("--forget", t("remove the saved sign-in for this server"))
  .option("--auth-root <dir>", t("where sign-ins are kept"), resolve(process.cwd(), ".garu", "auth"))
  .description(t("Sign in for a tool server in your browser, once. Runs then use the saved tokens."))
  .action(async (file: string, serverName: string, opts: { forget?: boolean; authRoot: string }) => {
    loadDotEnv();
    const g = loadGarufile(file);
    const raw = g.tools.find((t) => t.name === serverName);
    if (!raw) fail(t("no tool server \"{server}\" in {file} (have: {have})", { server: serverName, file, have: g.tools.map((t) => t.name).join(", ") || t("none") }));
    const spec = expandSpec(raw, process.env);
    if (spec.auth !== "oauth") {
      fail(isRemoteServer(spec)
        ? t("\"{server}\" has auth: {auth}. Set `auth: oauth` on it in {file} first.", { server: serverName, auth: String(spec.auth), file })
        : t("\"{server}\" is a local server that doesn't sign in. To give it one, add auth: oauth and an oauth: block with an issuer in {file}.", { server: serverName, file }));
    }
    // A remote server is asked who to sign in with; a local one names it (oauth.issuer).
    const where = isRemoteServer(spec) ? spec.url : spec.oauth!.issuer!;

    const provider = signInFor(spec, opts.authRoot);
    if (opts.forget) {
      provider.forget();
      stdout.write(`${t("forgot the sign-in for {server} ({where})", { server: spec.name, where })}\n`);
      return;
    }

    const openBrowser = (url: URL) => {
      stdout.write(`\n${t("Opening your browser to sign in to {server}. If it doesn't open, visit:", { server: spec.name })}\n  ${url.href}\n\n`);
      const cmd = process.platform === "darwin" ? "open" : process.platform === "win32" ? "cmd" : "xdg-open";
      const args = process.platform === "win32" ? ["/c", "start", "", url.href] : [url.href];
      try { spawn(cmd, args, { stdio: "ignore", detached: true }).on("error", () => {}).unref(); } catch { /* printed above */ }
    };

    if (!isRemoteServer(spec)) {
      // A local server has nothing to connect to yet: sign in with the issuer directly. Garu keeps
      // the tokens and hands the server a current access token at the start of each run.
      // Already signed in: running this again signs in again, which is what the "sign in again soon"
      // warning asks for (Google ends a Testing-mode sign-in after seven days). The control room's
      // "Sign in again" button runs the same flow (startSignIn), with the tab opened by the page.
      if (provider.signedIn()) {
        const at = provider.signedInAt();
        const days = at ? Math.floor((Date.now() - at.getTime()) / 86_400_000) : 0;
        stdout.write(`${days === 0 ? t("signed in today; signing in again replaces it") : days === 1 ? t("signed in yesterday; signing in again replaces it") : t("signed in {days} days ago; signing in again replaces it", { days })}\n`);
      }
      let flow: SignInFlow;
      try {
        flow = await startSignIn(spec, opts.authRoot, { page: { signedIn: t("Signed in"), failed: t("Sign-in failed"), close: t("{server} can now be used by your agents. You can close this tab.", { server: spec.name }) } });
      } catch (e) {
        fail(e instanceof SignInBusyError ? t("port {port} is in use. Stop whatever holds it, or set GARU_AUTH_PORT to another port (the same one every time).", { port: e.port }) : (e as Error).message);
      }
      openBrowser(flow.url);
      stdout.write(`${t("waiting for the sign-in to finish (5 minutes)…")}\n`);
      try { await flow.done; } catch (e) { fail(t("the sign-in for {server} didn't finish: {reason}", { server: spec.name, reason: (e as Error).message })); }
      stdout.write(`✔ ${t("signed in for {server} with {host} — {n} permission(s) asked for", { server: spec.name, host: new URL(where).host, n: spec.oauth?.scopes?.length ?? 0 })}\n`);
      stdout.write(`  ${t("tokens: {dir}/ (shared by every agent asking {where} for the same permissions)", { dir: opts.authRoot, where })}\n`);
      return;
    }

    // Catch the browser's return on the fixed loopback port.
    let gotCode!: (code: string) => void;
    let gotError!: (e: Error) => void;
    const code = new Promise<string>((res, rej) => { gotCode = res; gotError = rej; });
    const listener = createHttpServer((req, res) => {
      const u = new URL(req.url ?? "/", AUTH_REDIRECT_URL);
      if (u.pathname !== "/callback") { res.writeHead(404); res.end(); return; }
      const err = u.searchParams.get("error");
      const c = u.searchParams.get("code");
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(`<!doctype html><meta charset="utf-8"><title>Garu</title><body style="font-family:system-ui;background:#0a0c0f;color:#e6eaf0;display:grid;place-items:center;height:100vh;margin:0"><div style="text-align:center"><div style="font-size:22px;font-weight:600">${err ? t("Sign-in failed") : t("Signed in")}</div><div style="color:#aeb6c2;margin-top:8px">${err ? `${err}: ${u.searchParams.get("error_description") ?? ""}` : t("{server} can now be used by your agents. You can close this tab.", { server: spec.name })}</div></div>`);
      if (err || !c) gotError(new Error(t("authorization server answered: {error} {description}", { error: err ?? t("no code"), description: u.searchParams.get("error_description") ?? "" }).trim()));
      else gotCode(c);
    });
    await new Promise<void>((res, rej) => {
      listener.once("error", (e: NodeJS.ErrnoException) => rej(new Error(e.code === "EADDRINUSE" ? t("port {port} is in use. Stop whatever holds it, or set GARU_AUTH_PORT to another port (the same one every time).", { port: AUTH_CALLBACK_PORT }) : e.message)));
      listener.listen(AUTH_CALLBACK_PORT, "127.0.0.1", () => res());
    });

    try {
      const interactive = signInFor(spec, opts.authRoot, { redirectUrl: AUTH_REDIRECT_URL, onAuthorize: openBrowser });
      const waitForCode = () => {
        stdout.write(`${t("waiting for the sign-in to finish (5 minutes)…")}\n`);
        // The timer must not keep the process alive once the code is in: unref'd, it dies with the command.
        return Promise.race([code, new Promise<string>((_, rej) => setTimeout(() => rej(new Error(t("timed out waiting for the browser"))), 5 * 60_000).unref())]);
      };

      const transport = remoteTransport(spec, opts.authRoot, { redirectUrl: AUTH_REDIRECT_URL, onAuthorize: openBrowser });
      const client = new Client({ name: "garu", version: VERSION });
      // Nothing saved yet: start the sign-in now rather than waiting for a 401. Some servers
      // (Google's) list their tools to anyone and refuse only a real call, so a clean connect
      // would look like a sign-in that never happened.
      let needsCode = !provider.signedIn() && (await auth(interactive, { serverUrl: spec.url })) === "REDIRECT";
      if (!needsCode) {
        try {
          await client.connect(transport as unknown as Parameters<Client["connect"]>[0]);
        } catch (e) {
          if ((e as Error).name === "UnauthorizedError" || /unauthori[sz]ed|401/i.test((e as Error).message)) needsCode = true;
          else throw e;
        }
      }
      if (needsCode) {
        await transport.finishAuth(await waitForCode());
        await transport.close().catch(() => {});
        // Prove it: connect again with the saved tokens and list the tools.
        const t2 = remoteTransport(spec, opts.authRoot);
        const c2 = new Client({ name: "garu", version: VERSION });
        await c2.connect(t2 as unknown as Parameters<Client["connect"]>[0]);
        const { tools } = await c2.listTools();
        await c2.close();
        stdout.write(`✔ ${t("signed in to {server} — {n} tool(s): {tools}", { server: spec.name, n: tools.length, tools: tools.slice(0, 8).map((t) => t.name).join(", ") })}${tools.length > 8 ? ", …" : ""}\n`);
      } else {
        const { tools } = await client.listTools();
        await client.close();
        stdout.write(`✔ ${t("already signed in to {server} — {n} tool(s)", { server: spec.name, n: tools.length })}\n`);
      }
      stdout.write(`  ${t("tokens: {dir}/ (shared by every agent that uses {url})", { dir: opts.authRoot, url: spec.url })}\n`);
    } finally {
      // close() alone leaves the browser's keep-alive connection open, and the command with it.
      listener.closeAllConnections();
      listener.close();
    }
  });

// ---------- helpers ----------

function loadGarufile(file: string): Garufile {
  const path = resolve(file);
  if (!existsSync(path) || !statSync(path).isFile()) fail(t("no Garufile at {path}", { path }));
  try {
    return parseGarufile(readFileSync(path, "utf8"), file);
  } catch (e) {
    if (e instanceof GarufileError) fail(e.message);
    throw e;
  }
}

/** packages/ui/dist when running from source; the published CLI ships the same folder as ./ui. */
function uiStaticDir(): string {
  const here = dirname(fileURLToPath(import.meta.url)); // packages/cli/dist
  for (const c of [resolve(here, "..", "..", "ui", "dist"), resolve(here, "ui")]) if (existsSync(c)) return c;
  return resolve(here, "..", "..", "ui", "dist");
}

/** docker/sandbox next to the repo root when running from source; falls back to cwd. */
function defaultSandboxContext(): string {
  const here = dirname(fileURLToPath(import.meta.url)); // packages/cli/dist
  const fromSource = resolve(here, "..", "..", "..", "docker", "sandbox");
  return existsSync(fromSource) ? fromSource : resolve(process.cwd(), "docker", "sandbox");
}

/** Tiny .env loader so `garu run` works without extra tooling. Never overrides real env. */
function loadDotEnv(): void {
  const p = resolve(process.cwd(), ".env");
  if (!existsSync(p)) return;
  for (const line of readFileSync(p, "utf8").split("\n")) {
    const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/.exec(line);
    if (!m || line.trim().startsWith("#")) continue;
    const key = m[1]!;
    const val = m[2]!.replace(/^["']|["']$/g, "");
    if (process.env[key] === undefined) process.env[key] = val;
  }
}

const autoApprove: Approver = async () => ({ approved: true, by: "--yes" });
/** `garu up` default: nobody is at the keyboard, so an `ask` is a no. The model is told and moves on. */
const unattendedDeny: Approver = async () => ({ approved: false, by: "unattended (garu up --on-ask deny)" });

/**
 * Push an approval request to a URL. Plain text so ntfy.sh (free push to your phone) shows it as-is;
 * with a control-room address, a tap opens the Inbox there (ntfy's Click header) and the body says
 * so instead of printing commands on a phone. The control room's own copy lives in ui-server.ts;
 * the two must send the same thing.
 */
/** The push names the agent, the tool and the reason, never the arguments: an email's body or a file's content stays on this computer. */
/** "90d" or "12h" → ms; anything else is refused in words. */
function keepMs(given: string): number {
  try {
    return parseDuration(given);
  } catch {
    return fail(t("--keep / --prune must be a time like 90d or 12h (got \"{given}\")", { given }));
  }
}

async function notify(url: string, r: ApprovalRequest, link?: string): Promise<void> {
  const body = `${t("{agent} wants {tool}", { agent: r.agent, tool: r.tool })}\n${t("reason: {reason}", { reason: r.reason })}\n\n${link ? t("Tap to review.") : `garu approve ${r.id} · garu deny ${r.id}`}`;
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: {
        "content-type": "text/plain",
        Title: `Garu: approval needed (${r.agent})`,
        Priority: "high",
        Tags: "lock",
        ...(link ? { Click: `${link.replace(/\/$/, "")}/#/inbox` } : {}),
      },
      body,
    });
    if (!res.ok) stderr.write(`${t("notify: {url} answered HTTP {status}", { url, status: res.status })}\n`);
  } catch (e) {
    stderr.write(`${t("notify: could not reach {url}: {error}", { url, error: (e as Error).message })}\n`);
  }
}

function printSchedulerEvent(e: SchedulerEvent): void {
  const now = localTime();
  switch (e.type) {
    case "scheduled":
      stderr.write(`${now} ⏰ ${t("{agent}: \"{cron}\" next at {time}", { agent: e.agent, cron: e.cron, time: e.nextRun ? localTime(e.nextRun, { date: true, seconds: false }) : "?" })}\n`);
      break;
    case "fire":
      stderr.write(`${now} ▶ ${e.dueAt ? t("{agent} (cron {cron}, {min} min late)", { agent: e.agent, cron: e.cron, min: Math.round((Date.now() - e.dueAt.getTime()) / 60_000) }) : t("{agent} (cron {cron})", { agent: e.agent, cron: e.cron })}\n`);
      break;
    case "catch-up":
      stderr.write(`${now} ↺ ${t("{agent}: was due {time} (cron {cron}) while garu was not running; catching up", { agent: e.agent, time: localTime(e.missedAt, { seconds: false }), cron: e.cron })}\n`);
      break;
    case "skip.overlap":
      stderr.write(`${now} ↷ ${t("{agent}: previous run still going, skipped this tick", { agent: e.agent })}\n`);
      break;
    case "offline":
      stderr.write(`${now} ⏸ ${e.reason === "busy" ? t("{agent}: the model is busy, will try again in 10 min", { agent: e.agent }) : t("{agent}: no network, will catch up", { agent: e.agent })}\n`);
      break;
    case "run.done": {
      const r = e.result;
      const cost = r.costUsd === null ? t("unpriced") : formatUsd(r.costUsd);
      stderr.write(`${now} ■ ${t("{agent}: {status} in {turns} turn(s), {cost} — {path}", { agent: e.agent, status: r.status, turns: r.turns, cost, path: r.logPath })}\n`);
      break;
    }
    case "run.failed":
      stderr.write(`${now} ✖ ${e.agent}: ${e.error}\n`);
      break;
    case "error":
      stderr.write(`${now} ✖ ${t("schedule: {message} (still running)", { message: e.message })}\n`);
      break;
    case "stopping":
      if (e.inFlight > 0) stderr.write(`${now} ${t("waiting for {n} run(s) to finish…", { n: e.inFlight })}\n`);
      break;
    case "stopped":
      stderr.write(`${now} ${t("garu up: stopped")}\n`);
      break;
  }
}
const autoDeny: Approver = async () => ({ approved: false, by: "--deny" });

/** "--ask-timeout 30" is thirty minutes, as it always was; "24h" and "7d" read as they look. Exits on anything else. */
function askTimeoutMs(given: string): number {
  const s = given.trim();
  if (/^\d+$/.test(s) && Number(s) > 0) return Number(s) * 60_000;
  try {
    const ms = parseDuration(s);
    if (ms > 0) return ms;
  } catch {
    /* said below */
  }
  return fail(t("--ask-timeout must be a number of minutes, or a time like 30m, 24h or 7d (got \"{given}\")", { given }));
}

const terminalApprover: Approver = async (req, decision) => {
  const rl = createInterface({ input: stdin, output: stderr });
  try {
    stderr.write(`\n┌ ${t("approval needed: {tool}", { tool: `${req.server}.${req.tool}` })}\n`);
    stderr.write(`│ ${decision.reason}\n`);
    stderr.write(`│ ${t("args:")} ${JSON.stringify(req.args, null, 2).split("\n").join("\n│       ")}\n`);
    const answer = (await rl.question(`└ ${t("allow?")} [y/N] `)).trim().toLowerCase();
    if (answer === "y" || answer === "yes") return { approved: true, by: "terminal" };
    const note = (await rl.question(`  ${t("why? (optional — the agent reads this)")} `)).trim();
    return { approved: false, by: "terminal", ...(note ? { note } : {}) };
  } finally {
    rl.close();
  }
};

/** One line of totals for a run: turns, tool calls by decision, tokens, cost. */
function summarize(events: Envelope[]): string {
  let turns = 0, inTok = 0, outTok = 0, cost = 0, priced = true;
  const decisions = { allow: 0, ask: 0, block: 0 };
  for (const { event: e } of events) {
    if (e.type === "model.turn") {
      turns++;
      inTok += e.inputTokens ?? 0;
      outTok += e.outputTokens ?? 0;
    } else if (e.type === "policy.decision") decisions[e.decision.action]++;
    else if (e.type === "run.end") {
      cost = e.costUsd ?? 0;
      priced = e.priced !== false;
    }
  }
  const calls = decisions.allow + decisions.ask + decisions.block;
  return `── ${t("{turns} turn(s) · {calls} tool call(s) ({allowed} allowed, {asked} asked, {blocked} blocked) · {tokens} tokens · {cost}", { turns, calls, allowed: decisions.allow, asked: decisions.ask, blocked: decisions.block, tokens: inTok + outTok, cost: priced ? formatUsd(cost) : t("unpriced model") })}`;
}

/** Path to the bundled fetch server, relative to where the Garufile will be run from (the cwd). */
function fail(msg: string): never {
  stderr.write(`garu: ${msg}\n`);
  process.exit(1);
}

program.parseAsync().catch((e: unknown) => {
  fail((e as Error).message);
});
