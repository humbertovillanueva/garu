/**
 * `garu new` — turn a few answers into a Garufile with a policy that starts
 * closed: only the tools you named, writes ask unless you said otherwise,
 * everything else blocked. Pure functions here; the questions live in the CLI.
 */
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { SCHEMA_URL } from "@garu/kernel";
import { t, locale } from "./i18n.js";

export type Schedule = "manual" | "weekday-morning" | "hourly" | "daily" | { cron: string };

export const KINDS = {
  owl: { label: t("a watcher — checks things on a schedule and notices change"), names: ["rook", "sage", "argus"] },
  fox: { label: t("a messenger — reads around, writes, delivers"), names: ["scout", "rusty", "ember"] },
  turtle: { label: t("a keeper — steady, tidy, keeps files and logs"), names: ["tick", "moss", "shelby"] },
  bee: { label: t("a worker — does one small job over and over"), names: ["buzz", "dot", "hum"] },
  cat: { label: t("a reader — curious, answers questions about what it finds"), names: ["pip", "mochi", "nook"] },
  octopus: { label: t("a planner — many tools, juggles tasks"), names: ["atlas", "otto", "inky"] },
  rabbit: { label: t("a runner — quick checks and small errands, often"), names: ["hop", "clover", "juno"] },
  bear: { label: t("a guardian — watches over backups and safety"), names: ["bruno", "kodi", "ursa"] },
  frog: { label: t("a connector — hops between your apps"), names: ["lily", "kero", "jumper"] },
  penguin: { label: t("an organizer — sorts and tidies things into place"), names: ["pebble", "waddle", "ice"] },
  raccoon: { label: t("a tinkerer — works in a locked box, safe to experiment"), names: ["ringo", "dash", "bandit"] },
  whale: { label: t("a deep reader — takes long documents slowly and well"), names: ["deep", "marina", "jonah"] },
} as const;
export type Kind = keyof typeof KINDS;

export interface ScaffoldAnswers {
  name: string;
  /** Its face and one-line character. */
  kind?: Kind;
  tagline?: string;
  /** What the agent does, in the user's words. First sentence becomes the description. */
  task: string;
  model: string;
  schedule: Schedule;
  /** Hosts the agent may fetch from. Empty array + web=true means "ask every time". */
  web: { hosts: string[] } | null;
  /** A folder the agent gets through the filesystem MCP server. */
  fs: { path: string; write: "ask" | "allow" } | null;
  /** Env var holding a Slack/Discord incoming webhook URL. */
  webhook: { envVar: string } | null;
  /** Per-run cap in USD; null for free/local models. */
  maxCostUsd: number | null;
  /** At most this many runs a day; null for no cap. */
  maxRunsPerDay?: number | null;
  /** A notebook between runs: garu.remember asks, garu.forget is allowed. */
  memory?: boolean;
  /** A watcher's notebook is its memory of what it last saw, so its notes may be written without asking; "ask" otherwise. */
  memoryWrite?: "ask" | "allow";
  /** Repo-relative path to the fetch server, so the generated file works from the repo root. */
  fetchServerPath?: string;
}

export const SCHEDULES: Record<Exclude<Schedule, { cron: string }>, { cron: string | null; label: string }> = {
  manual: { cron: null, label: t("when I tell it (Run job, a message, or garu run)") },
  "weekday-morning": { cron: "0 7 * * 1-5", label: t("every weekday at 7:00") },
  hourly: { cron: "0 * * * *", label: t("every hour") },
  daily: { cron: "0 9 * * *", label: t("every day at 9:00") },
};

export function cronFor(s: Schedule): string | null {
  return typeof s === "string" ? SCHEDULES[s].cron : s.cron;
}

/** Default model for whichever provider the user has a key for. */
export function suggestModel(env: NodeJS.ProcessEnv): { model: string; why: string }[] {
  const out: { model: string; why: string }[] = [];
  if (env["GEMINI_API_KEY"]) out.push({ model: "gemini/gemini-3.5-flash-lite", why: t("GEMINI_API_KEY is set · free tier") });
  if (env["ANTHROPIC_API_KEY"]) out.push({ model: "anthropic/claude-haiku-4-5", why: t("ANTHROPIC_API_KEY is set") });
  if (env["OPENAI_API_KEY"]) out.push({ model: "openai/gpt-5-mini", why: env["OPENAI_BASE_URL"] ? t("OPENAI_API_KEY is set · OPENAI_BASE_URL points at {host}", { host: new URL(env["OPENAI_BASE_URL"]).host }) : t("OPENAI_API_KEY is set") });
  out.push({ model: "ollama/qwen3:8b", why: env["OLLAMA_HOST"] ? t("OLLAMA_HOST is set · local, $0") : t("local via Ollama, $0 (needs `ollama pull qwen3:8b`)") });
  if (!env["GEMINI_API_KEY"]) out.push({ model: "gemini/gemini-3.5-flash-lite", why: t("free tier · add GEMINI_API_KEY to .env") });
  return out;
}

/** The fetch server's path as the Garufile should name it: relative to `from` when it sits inside, absolute otherwise. */
export function fetchServerPath(from = process.cwd()): string {
  const here = dirname(fileURLToPath(import.meta.url)); // packages/cli/dist
  const abs = resolve(here, "..", "..", "mcp-fetch", "dist", "index.js");
  const rel = relative(from, abs);
  return rel.startsWith("..") ? abs : rel.split("\\").join("/");
}

export function isFreeModel(model: string): boolean {
  return model.startsWith("ollama/");
}

const q = (s: string) => JSON.stringify(s); // a JSON string is a valid YAML double-quoted scalar

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Regex source that matches https URLs on exactly these hosts (any path). */
export function hostsRegex(hosts: string[]): string {
  return `^https://(${hosts.map((h) => escapeRegex(h.trim().toLowerCase())).join("|")})(/|$)`;
}

function firstSentence(s: string): string {
  const t = s.trim().replace(/\s+/g, " ");
  const m = /^(.+?[.!?])(\s|$)/.exec(t);
  return (m ? m[1]! : t).slice(0, 140);
}

function titleCase(name: string): string {
  return name.split(/[-_]/).map((p) => p.charAt(0).toUpperCase() + p.slice(1)).join(" ");
}

function block(text: string, indent = "  "): string {
  return text.trimEnd().split("\n").map((l) => (l.trim() ? indent + l : "")).join("\n");
}

export function buildPrompt(a: ScaffoldAnswers): string {
  const who = titleCase(a.name);
  const lines = [`You are ${who}.`, "", a.task.trim(), ""];
  const abilities: string[] = [];
  if (a.web) abilities.push(a.web.hosts.length ? `read from ${a.web.hosts.join(", ")} with the web tools` : "read web pages and APIs with the web tools (each fetch may be reviewed first)");
  if (a.fs) abilities.push(`read${a.fs.write === "allow" ? " and write" : ""} files in your folder with the fs tools${a.fs.write === "ask" ? " (writes are reviewed first)" : ""}`);
  if (a.webhook) abilities.push("post a message to the channel with post_message (it is reviewed first)");
  if (abilities.length) lines.push("You can " + abilities.join("; ") + ".", "");
  lines.push(
    "Work only with the tools you are given. If a call is blocked or declined, say so briefly and continue without it; never retry the same blocked call.",
    "Use the current date and time from your context. Never invent facts, URLs or file contents; if you need a URL, repo, path or name that was not given to you, stop and ask for it in your reply instead of guessing.",
    "Keep replies short and concrete: what you did, what you found, anything that needs a human.",
  );
  return lines.join("\n");
}

/** The Garufile text. Comments explain each choice so the file teaches as it runs. */
export function renderGarufile(a: ScaffoldAnswers): string {
  const cron = cronFor(a.schedule);
  const fetchServer = a.fetchServerPath ?? "packages/mcp-fetch/dist/index.js";
  const out: string[] = [];
  out.push(`# yaml-language-server: $schema=${SCHEMA_URL}`);
  out.push(`# ${titleCase(a.name)} — ${firstSentence(a.task)}`);
  out.push(`#`);
  out.push(`# ${t("Made with `garu new`. The policy starts closed: only the tools named below,")}`);
  out.push(`# ${a.fs?.write === "allow" ? t("writes allowed inside its own folder, everything else blocked. Edit freely; `garu validate` checks it.") : t("writes ask first, everything else blocked. Edit freely; `garu validate` checks it.")}`);
  out.push(``);
  out.push(`name: ${a.name}`);
  out.push(`description: ${q(firstSentence(a.task))}`);
  // A Spanish terminal gets an agent that writes in Spanish; in English the file is as it always was.
  if (locale() !== "en") out.push(`language: ${locale()}              # ${t("what it writes to you in; it gets the date in that language too")}`);
  if (a.kind) {
    out.push(`persona:`);
    out.push(`  kind: ${a.kind}                 # ${t("its face in the control room: {face}", { face: KINDS[a.kind].label.split(" — ")[0]! })}`);
    if (a.tagline) out.push(`  tagline: ${q(a.tagline)}`);
  }
  out.push(`model: ${a.model}`);
  out.push(``);
  if (cron) {
    out.push(`triggers:`);
    out.push(`  - cron: ${q(cron)}        # ${typeof a.schedule === "string" ? SCHEDULES[a.schedule].label : t("custom")} · ${t("runs while `garu ui --up` is on")}`);
  } else {
    out.push(`triggers:`);
    out.push(`  - manual: true          # ${t("runs when you press Run job, send it a message, or `garu run`")}`);
  }
  out.push(``);
  if (a.maxCostUsd !== null || a.maxRunsPerDay) {
    out.push(`budget:`);
    if (a.maxCostUsd !== null) out.push(`  maxCostUsd: ${a.maxCostUsd}        # ${t("checked after each model response that calls tools; a run stops once its estimate reaches this")}`);
    if (a.maxRunsPerDay) out.push(`  maxRunsPerDay: ${a.maxRunsPerDay}         # ${t("after that many runs in a day it says \"Done for today\"")}`);
    out.push(``);
  }
  out.push(`maxTurns: 10`);
  if (a.memory) out.push(`memory: true              # ${t("a notebook it keeps between runs; read and edit it on its page")}`);
  out.push(``);

  const tools: string[] = [];
  if (a.web || a.webhook) {
    tools.push(`  - name: web`);
    tools.push(`    command: node`);
    tools.push(`    args: [${q(fetchServer)}]`);
    if (a.webhook) {
      tools.push(`    env:`);
      tools.push(`      WEBHOOK_URL: ${q("${" + a.webhook.envVar + "}")}     # ${t("Slack or Discord incoming webhook, kept in .env")}`);
    }
  }
  if (a.fs) {
    tools.push(`  - name: fs`);
    tools.push(`    command: npx`);
    tools.push(`    args: ["-y", "@modelcontextprotocol/server-filesystem", ${q(a.fs.path)}]`);
  }
  if (tools.length) {
    out.push(`tools:`);
    out.push(...tools);
  } else {
    out.push(`tools: []                 # ${t("no tools: it can only think and reply")}`);
  }
  out.push(``);

  out.push(`policy:`);
  if (a.web) {
    if (a.web.hosts.length) {
      out.push(`  # ${t("Reading: only these hosts, by URL. Add a host here to widen it.")}`);
      out.push(`  - tool: "web.fetch_*"`);
      out.push(`    action: allow`);
      out.push(`    when:`);
      out.push(`      url: { matches: ${q(hostsRegex(a.web.hosts))} }`);
    } else {
      out.push(`  # ${t("Reading: no host list yet, so every fetch is reviewed. Approve a few and Garu")}`);
      out.push(`  # ${t("will propose the exact allow rule; or add a `when: url: matches` here.")}`);
      out.push(`  - tool: "web.fetch_*"`);
      out.push(`    action: ask`);
      out.push(`    reason: fetching a URL`);
    }
  }
  if (a.webhook) {
    out.push(`  # ${t("Posting to your channel: always ask. The model never sees or chooses the URL.")}`);
    out.push(`  - tool: "web.post_message"`);
    out.push(`    action: ask`);
    out.push(`    reason: posting to your channel`);
  }
  if (a.web || a.webhook) {
    out.push(`  - tool: "web.*"`);
    out.push(`    action: block`);
  }
  if (a.fs) {
    out.push(`  # ${a.fs.write === "allow" ? t("Files: the server only sees {path}. Reads are fine; writes too, inside that folder.", { path: a.fs.path }) : t("Files: the server only sees {path}. Reads are fine; writes are reviewed.", { path: a.fs.path })}`);
    out.push(`  - tool: "fs.list_*"`);
    out.push(`    action: allow`);
    out.push(`  - tool: "fs.read_*"`);
    out.push(`    action: allow`);
    out.push(`  - tool: "fs.get_file_info"`);
    out.push(`    action: allow`);
    out.push(`  - tool: "fs.search_files"`);
    out.push(`    action: allow`);
    out.push(`  - tool: "fs.write_file"`);
    out.push(`    action: ${a.fs.write}`);
    if (a.fs.write === "ask") out.push(`    reason: writing a file`);
    out.push(`  - tool: "fs.edit_file"`);
    out.push(`    action: ${a.fs.write}`);
    if (a.fs.write === "ask") out.push(`    reason: editing a file`);
    out.push(`  - tool: "fs.create_directory"`);
    out.push(`    action: ${a.fs.write}`);
    if (a.fs.write === "ask") out.push(`    reason: creating a folder`);
  }
  if (a.memory) {
    if (a.memoryWrite === "allow") {
      out.push(`  # ${t("Its notebook is how it knows what it saw last time, so it may write a note on its own; you read and edit them on its page.")}`);
      out.push(`  - tool: "garu.remember"`);
      out.push(`    action: allow`);
    } else {
      out.push(`  # ${t("Its notebook: a note shapes every later run, so writing one asks; dropping one is fine.")}`);
      out.push(`  - tool: "garu.remember"`);
      out.push(`    action: ask`);
      out.push(`    reason: a note in its memory`);
    }
    out.push(`  - tool: "garu.forget"`);
    out.push(`    action: allow`);
  }
  out.push(`  - tool: "*"`);
  out.push(`    action: block`);
  out.push(`    reason: not part of ${titleCase(a.name)}'s job`);
  out.push(``);
  out.push(`prompt: |`);
  out.push(block(buildPrompt(a)));
  out.push(``);
  return out.join("\n");
}
