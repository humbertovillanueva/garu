/**
 * The Settings page's words, pure: the status line at the top, the ladder of what needs attention (worst first, with
 * the one thing to press for each), and the fact rows under Setup instructions. No DOM, no i18n import: every sentence
 * comes through the `t` handed in, and dates through `fmt`, so this runs in plain node and is tested as a table.
 */
import type { T } from "./asks";

/** A piece of a sentence: plain, bold, or a link. */
export interface Seg { text: string; strong?: boolean; href?: string; title?: string }
export type Sentence = Seg[];
export interface Fmt { /** "Monday", "yesterday 10:42 PM": a moment in the reader's words, lowercase, for the middle of a sentence. */ when: (iso: string) => string; build?: string }

export interface SetupRemote { agent: string; server: string; auth: "none" | "oauth"; signedIn: boolean | null; signedInAt: string | null }
export interface SetupFacts {
  version: string; user: string; up: boolean;
  reachable: "tailscale" | "seen" | "none";
  /** Tailscale stopped serving at this moment (ISO); null when it serves or never did. */
  reachLostAt: string | null;
  /** The live stream is connected (the phone is talking to the computer). */
  connected: boolean;
  /** This browser signed in with the token (it is not on the computer itself). */
  tokenLogin: boolean;
  app: boolean;
  askTimeoutMin: number; askHoldMin: number; notify: boolean; weekly: boolean;
  monthlyBudgetUsd: number | null; pruneDays: number | null; backupDays: number | null; root: string; host: string;
  providers: { gemini: boolean; anthropic: boolean; openai: boolean; openaiBase: string | null; ollamaHost: boolean };
  env: { name: string; set: boolean }[];
  remotes: SetupRemote[];
  now: number;
}

const DAY = 86_400_000;
/** Google ends a sign-in after seven days while the OAuth app is in Testing. */
export const GOOGLE_DAYS = 7;
const s = (text: string): Seg => ({ text });
const b = (text: string): Seg => ({ text, strong: true });
/** A sentence template with {bold} marks turned into segments: "Garu {v} is running" → [Garu ][v][ is running]. */
export function segs(template: string, bold: Record<string, string>, links: Record<string, { href: string; title?: string }> = {}): Sentence {
  const out: Sentence = [];
  for (const piece of template.split(/(\{\w+\})/)) {
    if (!piece) continue;
    const m = /^\{(\w+)\}$/.exec(piece);
    if (!m) { out.push(s(piece)); continue; }
    const k = m[1]!;
    const link = links[k];
    out.push({ text: bold[k] ?? piece, strong: true, ...(link ? { href: link.href, title: link.title } : {}) });
  }
  return out;
}
export const plain = (x: Sentence): string => x.map((p) => p.text).join("");

/** A timeout in minutes, in words: "a day", "4 hours", "30 minutes", "7 days". */
export function spanWords(min: number, t: T): string {
  if (min % 1440 === 0) { const d = min / 1440; return d === 1 ? t("a day") : t("{d} days", { d }); }
  if (min % 60 === 0) { const h = min / 60; return h === 1 ? t("an hour") : t("{h} hours", { h }); }
  return t("{m} minutes", { m: min });
}
/** The flag that sets the ask timeout, from the minutes. */
export const askFlag = (min: number): string => (min % 1440 === 0 ? `${min / 1440}d` : min % 60 === 0 ? `${min / 60}h` : `${min}m`);
/** "Gmail", "Google Calendar": a server's name as a person says it. */
export function serverWord(server: string): string {
  return server === "gmail" ? "Gmail" : server === "calendar" ? "Google Calendar" : server === "github" ? "GitHub" : server === "linear" ? "Linear" : server;
}
const cap = (n: string): string => n.charAt(0).toUpperCase() + n.slice(1);

/** A sign-in's state at `now`: never made, ended (past seven days), ending (day six), or fine. */
export function signInState(r: SetupRemote, now: number): "none" | "never" | "ended" | "ending" | "fine" {
  if (r.auth !== "oauth") return "none";
  if (!r.signedInAt) return r.signedIn ? "fine" : "never";
  const age = now - Date.parse(r.signedInAt);
  if (age >= GOOGLE_DAYS * DAY || r.signedIn === false) return "ended";
  if (age >= (GOOGLE_DAYS - 1) * DAY) return "ending";
  return "fine";
}
export const endsAt = (r: SetupRemote): string | null => (r.signedInAt ? new Date(Date.parse(r.signedInAt) + GOOGLE_DAYS * DAY).toISOString() : null);

export interface Rung {
  key: string;
  /** The sentence of the row. */
  row: Sentence;
  /** Several sign-ins in one row, each with its own action. */
  items?: { agent: string; server: string; since: string | null; ended: boolean }[];
  /** The clause the status line says for this rung; null when its first sentences already say it. */
  clause: Sentence | null;
  /** The computer-only instruction under "Setup instructions ›" (desktop), when there is one; `sans` when it is prose, not a command. */
  command?: string; sans?: boolean;
  /** The agent whose page has the "Sign in again" button, for a single sign-in. */
  signIn?: string;
  /** What the phone says on the right instead of an action. */
  phone: string;
}

/** The ladder of what needs attention, worst first. */
export function ladder(f: SetupFacts, t: T, fmt: Fmt): Rung[] {
  const out: Rung[] = [];
  const needs = t("Needs setup on your computer.");
  if (f.reachLostAt && !f.app) out.push({ key: "reach", clause: null, row: segs(t("Your phone can't reach this computer; Tailscale stopped {when}."), { when: fmt.when(f.reachLostAt) }), command: t("Open Tailscale on this computer and turn it on."), sans: true, phone: t("Needs your computer.") });
  if (!f.up) out.push({ key: "up", clause: null, row: [s(t("Schedules are off: nothing runs on its own until Garu runs as a service."))], command: "npm run garu -- service install", phone: needs });
  const who = (r: SetupRemote) => t("{agent}'s {server}", { agent: cap(r.agent), server: serverWord(r.server) });
  const item = (r: SetupRemote, ended: boolean) => ({ agent: r.agent, server: serverWord(r.server), since: r.signedInAt, ended });
  const again = t("Sign in again on your computer.");
  const ended = f.remotes.filter((r) => signInState(r, f.now) === "ended");
  const never = f.remotes.filter((r) => signInState(r, f.now) === "never");
  const ending = f.remotes.filter((r) => signInState(r, f.now) === "ending");
  if (ended.length === 1) { const r = ended[0]!; out.push({ key: "ended", row: segs(t("{who} sign-in ended; {agent} can't run until you sign in again."), { who: who(r), agent: cap(r.agent) }), items: [item(r, true)], clause: segs(t("{who} sign-in ended; renew it on {agent}'s page."), { who: who(r), agent: cap(r.agent) }, { who: { href: `#/agent/${r.agent}`, title: t("Opens {agent}'s page", { agent: cap(r.agent) }) } }), signIn: r.agent, phone: again }); }
  else if (ended.length) out.push({ key: "ended", row: segs(t("{n} Google sign-ins ended; these agents can't run until you sign in again."), { n: String(ended.length) }), items: ended.map((r) => item(r, true)), clause: segs(t("{n} Google sign-ins ended."), { n: String(ended.length) }), phone: again });
  for (const r of never) out.push({ key: `never:${r.agent}:${r.server}`, row: segs(t("{who} isn't signed in yet; {agent} can't run until you sign in."), { who: who(r), agent: cap(r.agent) }), clause: segs(t("{who} isn't signed in yet."), { who: who(r) }, { who: { href: `#/agent/${r.agent}`, title: t("Opens {agent}'s page", { agent: cap(r.agent) }) } }), signIn: r.agent, phone: t("Sign in on your computer.") });
  for (const v of f.env) if (!v.set) out.push({ key: `env:${v.name}`, row: segs(t("{name} is missing, so the agents that reference it can't run."), { name: v.name }), clause: segs(t("{name} is missing, so the agents that reference it can't run."), { name: v.name }), command: t("Add {name}=… to .env in the Garu folder, then: npm run garu -- service restart", { name: v.name }), phone: needs });
  if (ending.length === 1) { const r = ending[0]!; out.push({ key: "ending", row: segs(t("{who} sign-in ends {tomorrow}."), { who: who(r), tomorrow: t("tomorrow") }), items: [item(r, false)], clause: segs(t("{who} sign-in ends {tomorrow}."), { who: who(r), tomorrow: t("tomorrow") }), signIn: r.agent, phone: again }); }
  else if (ending.length) out.push({ key: "ending", row: segs(t("{n} Google sign-ins end {tomorrow}; Google ends each after seven days."), { n: String(ending.length), tomorrow: t("tomorrow") }), items: ending.map((r) => item(r, false)), clause: segs(t("{n} Google sign-ins end {tomorrow}."), { n: String(ending.length), tomorrow: t("tomorrow") }), phone: again });
  return out;
}

/** The status line: two sentences, then the worst thing that needs attention, then how many more. */
export function statusLine(f: SetupFacts, rungs: Rung[], t: T, fmt: Fmt): Sentence[] {
  const out: Sentence[] = [];
  if (f.app && !f.connected) out.push([s(t("This phone can't reach your computer right now. Check that it's awake and that Tailscale is on, on both ends."))]);
  else if (f.app) out.push(segs(f.up ? t("Garu is running on your computer and this phone is talking to it. Schedules are {running}.") : t("Garu is running on your computer and this phone is talking to it. Schedules are {off}."), { running: t("running"), off: t("off") }));
  else {
    if (f.reachLostAt) out.push(segs(t("Garu {v} is running on this computer, but it left your private network: Tailscale stopped {when}."), { v: f.version, when: fmt.when(f.reachLostAt) }));
    else if (f.reachable === "tailscale") out.push(segs(t("Garu {v} is running on this computer and is on your private network."), { v: f.version }));
    else if (f.reachable === "seen") out.push(segs(t("Garu {v} is running on this computer; another device has reached it before."), { v: f.version }));
    else out.push(segs(t("Garu {v} is running on this computer. Only this computer can reach it so far."), { v: f.version }));
    out.push(f.up ? segs(t("Schedules are {running}; approvals are managed by {user}."), { running: t("running"), user: f.user }) : segs(t("Schedules are {off}: agents run only when you press Run now. Approvals are managed by {user}."), { off: t("off"), user: f.user }));
    if (f.tokenLogin) out.push([s(t("This browser is signed in with the access token."))]);
  }
  const said = rungs.filter((r) => r.clause);
  if (said.length) out.push(said[0]!.clause!);
  const rest = said.length - 1;
  if (rest === 1) out.push(segs(t("…and {more} attention."), { more: t("1 more thing needs") }, { more: { href: "#needs" } }));
  else if (rest > 1) out.push(segs(t("…and {more} attention."), { more: t("{n} more things need", { n: rest }) }, { more: { href: "#needs" } }));
  return out;
}

export interface Fact { id: string; row: Sentence; command?: string; sans?: boolean; /** The dot before a value that stops a run. */ amber?: boolean }

/** The fact rows under Setup instructions, in order. The component adds the ones that carry controls (weekly, backups). */
export function factRows(f: SetupFacts, t: T, fmt: Fmt): Fact[] {
  const rows: Fact[] = [];
  rows.push({ id: "version", row: segs(t("Garu {v} · this page is build {build}."), { v: f.version, build: fmt.build ?? "" }) });
  rows.push({ id: "user", row: segs(t("Approvals managed by {user}."), { user: f.user }), command: `--as ${f.user}   (garu ui, or service install)` });
  rows.push({ id: "up", row: f.up ? segs(t("Schedules {running}."), { running: t("running") }) : segs(t("Schedules {off}."), { off: t("off") }), ...(f.up ? {} : { command: "npm run garu -- service install" }) });
  rows.push({ id: "host", row: segs(t("Listening on {host}."), { host: f.host }), command: `--port ${f.host.split(":").pop() ?? ""}` });
  rows.push({ id: "ask", row: segs(t("Unanswered asks expire after {span}; an expired ask was never approved."), { span: spanWords(f.askTimeoutMin, t) }), command: `--ask-timeout ${askFlag(f.askTimeoutMin)}, then: npm run garu -- service install` });
  rows.push({ id: "hold", row: segs(t("A run waiting on you parks after {n} minutes and picks up when you answer."), { n: String(f.askHoldMin) }) });
  rows.push({ id: "push", row: f.notify ? segs(t("Push to your phone: {set} (ntfy)."), { set: t("set up") }) : segs(t("Push to your phone: {notSet}."), { notSet: t("not set up") }), command: "GARU_NOTIFY_URL=https://ntfy.sh/<your topic>   (.env)" });
  const pings = f.notify ? t("pushes are set up for 80% and 100%") : t("no push is set up");
  rows.push({ id: "budget", row: f.monthlyBudgetUsd === null ? segs(t("Monthly budget: {none}. Cost still estimates the spend."), { none: t("none") }) : segs(t("Monthly budget: {usd}; {pings}."), { usd: `$${f.monthlyBudgetUsd.toFixed(2)}`, pings }), command: "GARU_MONTHLY_BUDGET_USD=5   (.env)" });
  rows.push({ id: "prune", row: f.pruneDays ? segs(t("Old runs are {deleted}."), { deleted: t("deleted after {d} days", { d: f.pruneDays }) }) : segs(t("Old runs are {kept}."), { kept: t("kept forever") }), command: "--prune 90d" });
  rows.push({ id: "root", row: segs(t("Folder {root}."), { root: f.root }) });
  const p = f.providers;
  const key = (set: boolean, name: string) => (set ? t("{name} set", { name }) : t("{name} not set", { name }));
  rows.push({ id: "keys", row: [s(t("Keys: ")), b(key(p.gemini, "Gemini")), s(" · "), ...(p.anthropic ? [b(key(true, "Anthropic"))] : [s(key(false, "Anthropic"))]), s(" · "), ...(p.openai ? [b(p.openaiBase ? t("OpenAI set, at {host}", { host: p.openaiBase }) : key(true, "OpenAI"))] : [s(key(false, "OpenAI"))]), s(" · "), s(p.ollamaHost ? t("Ollama: at OLLAMA_HOST") : t("Ollama: this computer's (no OLLAMA_HOST)")), s(".")], command: "GEMINI_API_KEY, ANTHROPIC_API_KEY, OPENAI_API_KEY (and OPENAI_BASE_URL), OLLAMA_HOST   (.env; present or missing, never a value)" });
  if (f.env.length) rows.push({ id: "env", row: [s(t("Variables your agents reference: ")), ...f.env.flatMap((v, i) => [...(i ? [s(" · ")] : []), b(v.name), s(" "), s(v.set ? t("set") : t("missing"))]), s(".")], command: ".env", amber: f.env.some((v) => !v.set) });
  const signins = f.remotes.filter((r) => r.auth === "oauth");
  if (signins.length) {
    const parts: Sentence = [s(t("Sign-ins: "))];
    signins.forEach((r, i) => {
      if (i) parts.push(s(" · "));
      parts.push({ text: t("{agent}'s {server}", { agent: cap(r.agent), server: serverWord(r.server) }), strong: true, href: `#/agent/${r.agent}`, title: t("Opens {agent}'s page", { agent: cap(r.agent) }) });
      const st = signInState(r, f.now);
      const ends = endsAt(r);
      parts.push(s(st === "ended" ? t(", ended {when}", { when: ends ? fmt.when(ends) : "" }) : st === "never" ? t(", not signed in yet") : t(", signed in {when} (Google ends it {ends})", { when: r.signedInAt ? fmt.when(r.signedInAt) : "", ends: st === "ending" ? t("tomorrow") : ends ? fmt.when(ends) : "" })));
    });
    parts.push(s("."));
    const broken = signins.find((r) => { const st = signInState(r, f.now); return st === "ended" || st === "never"; });
    rows.push({ id: "signins", row: parts, ...(broken ? { command: `npm run garu -- auth agents/${broken.agent}/Garufile.yaml ${broken.server}` } : {}) });
  }
  return rows;
}
