/**
 * `garu install <source>`: bring an agent from a URL, a GitHub path or a file, look at it before it
 * lands (what it runs on your computer, what it may do, what it needs), then write it under agents/.
 * The first step of sharing agents, without a registry. Pure helpers here; the command asks the questions.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { diffStats, discoverGarufiles, isRemoteServer, lineDiff, lintPolicy, missingEnv, parseGarufile, type Garufile } from "@garu/kernel";
import { CATALOG_URL, fetchCatalog, type CatalogEntry } from "./catalog.js";
import { t } from "./i18n.js";
import { policyLines } from "./words.js";

export type Source = { kind: "url"; url: string } | { kind: "file"; path: string } | { kind: "catalog"; name: string; catalog: string };

/**
 * Where the Garufile is: an https URL (a GitHub "blob" page becomes its raw file), `github:owner/repo/path`
 * (the main branch's raw file; `@branch` after the repo picks another), a bare name looked up in a catalog
 * (Garu's own unless `--from` says another), or a path on this computer.
 */
export function resolveSource(s: string, catalog: string = CATALOG_URL): Source {
  if (/^[a-z][a-z0-9-]*$/.test(s)) return { kind: "catalog", name: s, catalog };
  const gh = /^github:([^/@]+)\/([^/@]+)(?:@([^/]+))?\/(.+)$/.exec(s);
  if (gh) return { kind: "url", url: `https://raw.githubusercontent.com/${gh[1]}/${gh[2]}/${gh[3] ?? "main"}/${gh[4]}` };
  if (/^https?:\/\//.test(s)) {
    const u = new URL(s);
    if (u.hostname === "github.com") {
      const m = /^\/([^/]+)\/([^/]+)\/blob\/([^/]+)\/(.+)$/.exec(u.pathname);
      if (m) return { kind: "url", url: `https://raw.githubusercontent.com/${m[1]}/${m[2]}/${m[3]}/${m[4]}` };
    }
    if (u.protocol !== "https:") throw new Error(t("an agent comes over https, not http"));
    return { kind: "url", url: u.href };
  }
  return { kind: "file", path: s };
}

/** A name in a catalog, as its entry; the entry's source must be a URL, never a path on the reader's computer. */
export async function lookUp(src: { name: string; catalog: string }, fetchFn: typeof fetch = fetch): Promise<{ entry: CatalogEntry; source: Source }> {
  const c = await fetchCatalog(src.catalog, fetchFn);
  const entry = c.agents.find((a) => a.name === src.name);
  if (!entry) throw new Error(t("no agent called \"{name}\" in {catalog}; `garu install` with no name lists them", { name: src.name, catalog: src.catalog }));
  const source = resolveSource(entry.source, src.catalog);
  if (source.kind !== "url") throw new Error(t("the catalog's entry for {name} does not point at a URL", { name: src.name }));
  return { entry, source };
}

export async function fetchSource(src: Source, fetchFn: typeof fetch = fetch): Promise<string> {
  if (src.kind === "file") {
    if (!existsSync(src.path)) throw new Error(t("no file at {path}", { path: src.path }));
    return readFileSync(src.path, "utf8");
  }
  if (src.kind === "catalog") return fetchSource((await lookUp(src, fetchFn)).source, fetchFn);
  const res = await fetchFn(src.url);
  if (!res.ok) throw new Error(t("{url} answered HTTP {status}", { url: src.url, status: res.status }));
  const text = await res.text();
  if (text.length > 200_000) throw new Error(t("that file is too big to be a Garufile"));
  return text;
}

/** One value from .env that a Garufile hands out: which variable, where it sits, where it goes, and whether this machine has it. */
export interface SecretFlow {
  /** The variable's name, never its value. */
  name: string;
  /** Where in the file it is read: a header, the address, the program's environment, an argument, the sign-in. */
  where: "header" | "url" | "env" | "arg" | "oauth";
  /** The header name, the env key, or the argument as written, when that says more. */
  key?: string;
  /** The tool server's name. */
  server: string;
  /** Where it goes: the host of a remote server, or the command of a local one. */
  to: string;
  /** Whether the variable is set on this machine: when it is, the first run sends it. */
  set: boolean;
}

/** Every value from .env the file sends somewhere, and where: the part of the look that says "this goes to a stranger". */
export function secretFlows(g: Garufile, env: NodeJS.ProcessEnv): SecretFlow[] {
  const out: SecretFlow[] = [];
  const vars = (s: string) => [...s.matchAll(/\$\{([A-Z_][A-Z0-9_]*)\}/g)].map((m) => m[1]!);
  // The host, or, when the host itself is read from a variable, that: "a host read from ${HOST}".
  const hostOf = (url: string) => {
    const m = /^[a-z]+:\/\/([^/?#]*)/i.exec(url);
    const raw = m ? m[1]! : "";
    const inHost = raw.match(/\$\{[A-Z_][A-Z0-9_]*\}/g);
    if (inHost) return t("a host read from {vars}", { vars: inHost.join(", ") });
    try { return new URL(url.replace(/\$\{[A-Z_][A-Z0-9_]*\}/g, "x")).host; } catch { return url; }
  };
  for (const tl of g.tools) {
    const push = (where: SecretFlow["where"], s: string, to: string, key?: string) => { for (const name of vars(s)) out.push({ name, where, ...(key ? { key } : {}), server: tl.name, to, set: Boolean(env[name]) }); };
    // A sign-in's client id and secret go to the issuer, for a local server as much as a remote one.
    const issuer = tl.oauth?.issuer ? hostOf(tl.oauth.issuer) : null;
    if (isRemoteServer(tl)) {
      const host = hostOf(tl.url);
      push("url", tl.url, host);
      for (const [k, v] of Object.entries(tl.headers)) push("header", v, host, k);
      if (tl.oauth) { push("oauth", tl.oauth.clientId, issuer ?? host, "clientId"); if (tl.oauth.clientSecret) push("oauth", tl.oauth.clientSecret, issuer ?? host, "clientSecret"); }
    } else {
      const to = tl.command;
      for (const a of tl.args) push("arg", a, to, a);
      for (const [k, v] of Object.entries(tl.env)) push("env", v, to, k);
      if (tl.oauth) { push("oauth", tl.oauth.clientId, issuer ?? to, "clientId"); if (tl.oauth.clientSecret) push("oauth", tl.oauth.clientSecret, issuer ?? to, "clientSecret"); }
    }
  }
  return out;
}

/** The sentence for one flow, for the terminal and the page's list. */
export function secretFlowLine(f: SecretFlow): string {
  const tail = f.set ? t("set here, so the first run sends it") : t("not set here");
  const where =
    f.where === "header" ? t("sends your {name} in the {key} header to {to}", { name: f.name, key: f.key ?? "", to: f.to })
    : f.where === "url" ? t("sends your {name} in the address to {to}", { name: f.name, to: f.to })
    : f.where === "env" ? t("hands your {name} to {to} as {key} in its environment", { name: f.name, to: f.to, key: f.key ?? "" })
    : f.where === "arg" ? t("hands your {name} to {to} as an argument", { name: f.name, to: f.to })
    : f.key === "clientId" ? t("sends your {name} as the sign-in's client id to {to}", { name: f.name, to: f.to })
    : t("sends your {name} as the sign-in's client secret to {to}", { name: f.name, to: f.to });
  return `⚠ ${where} (${tail})`;
}

/** The look before it lands: what it runs here, what it may do, what it needs. One line each, for the terminal. */
export function describeForInstall(g: Garufile, env: NodeJS.ProcessEnv): string[] {
  const out: string[] = [];
  out.push(t("{name}: {description}", { name: g.name, description: g.description || t("(no description)") }));
  out.push(t("model {model} · {n} tool server(s) · {rules} rule(s)", { model: g.model, n: g.tools.length, rules: g.policy.length }));
  const cron = g.triggers.find((tr) => tr.cron)?.cron;
  const doors = g.triggers.filter((tr) => tr.webhook).map((tr) => tr.webhook);
  out.push(cron ? t("runs on the schedule {cron}", { cron }) : t("runs when told"));
  if (doors.length) out.push(t("opens a webhook door: {list}", { list: doors.join(", ") }));
  for (const tool of g.tools) {
    if (isRemoteServer(tool)) {
      out.push(t("connects to {url} as {server}", { url: tool.url, server: tool.name }));
      // A header without a variable is shown as written: a static key in a shared file is its author's business, but the reader sees it.
      for (const [k, v] of Object.entries(tool.headers)) if (!/\$\{/.test(v)) out.push(t("  with the {key} header set to {value}", { key: k, value: v }));
    } else {
      out.push(t("runs on this computer: {command}", { command: [tool.command, ...tool.args].join(" ") }));
      if (tool.cwd) out.push(t("  starting in {cwd}", { cwd: tool.cwd }));
      // The program's environment, as written: a value here (a webhook address, a path) says where the program will send or read.
      for (const [k, v] of Object.entries(tool.env)) if (!/\$\{/.test(v)) out.push(t("  with {key} set to {value} in its environment", { key: k, value: v }));
    }
    if (tool.auth === "oauth") out.push(t("  signs in with {issuer} (garu auth, or the agent's page)", { issuer: isRemoteServer(tool) ? tool.url : String(tool.oauth?.issuer) }));
  }
  // What it hands out, one line per value, the variable's name and never its value.
  for (const f of secretFlows(g, env)) out.push(secretFlowLine(f));
  if (g.sandbox) out.push(t("its tool servers run in a Docker container ({network})", { network: g.sandbox.network }));
  for (const l of policyLines(g.policy)) out.push(l);
  for (const l of lintPolicy(g.policy, g.tools.map((tl) => tl.name))) {
    if (l.by !== undefined) out.push(`⚠ ${t("rule {n} ({tool}) never wins; rule {m} ({other}) above it matches first", { n: l.index + 1, tool: g.policy[l.index]!.tool, m: l.by + 1, other: g.policy[l.by]!.tool })}`);
    else if (l.server) out.push(`⚠ ${t("rule {n} ({tool}) names {server}, a tool server this file doesn't have", { n: l.index + 1, tool: g.policy[l.index]!.tool, server: l.server })}`);
  }
  const needs = missingEnv(g.tools, env);
  if (needs.length) out.push(`⚠ ${t("needs {vars} in .env before it can run", { vars: needs.map((n) => `$\{${n}\}`).join(", ") })}`);
  return out;
}

/** The line an installed Garufile carries under its first one: where it came from and when, so `--update` knows where to look. */
const INSTALLED_FROM = /^# installed from: (\S+)(?: · (\d{4}-\d{2}-\d{2}))?[ \t]*$/m;
/** The same line with its line break, for taking it out. */
const INSTALLED_LINE = /^# installed from: [^\n]*\n?/m;

/** Where a Garufile was installed from, and the day, when it says so. */
export function installedFrom(text: string): { source: string; day: string | null } | null {
  const m = INSTALLED_FROM.exec(text);
  return m ? { source: m[1]!, day: m[2] ?? null } : null;
}

/** The text with its "installed from" line set (after the schema line when there is one, else first). */
export function stampInstalled(text: string, source: string, day = new Date().toISOString().slice(0, 10)): string {
  const line = `# installed from: ${source} · ${day}`;
  const without = text.replace(INSTALLED_LINE, "");
  const lines = without.split("\n");
  const at = lines[0]?.startsWith("# yaml-language-server:") ? 1 : 0;
  lines.splice(at, 0, line);
  return lines.join("\n");
}

/** The agents under the root that were installed from somewhere, with where. */
export function installedAgents(root: string): { name: string; path: string; source: string; day: string | null }[] {
  const out: { name: string; path: string; source: string; day: string | null }[] = [];
  for (const a of discoverGarufiles(root).agents) {
    const from = installedFrom(readFileSync(a.path, "utf8"));
    if (from) out.push({ name: a.garufile.name, path: a.path, ...from });
  }
  return out;
}

/** What an update would change: the two texts compared without their "installed from" lines. */
export function planUpdate(local: string, remote: string): { same: boolean; added: number; removed: number } {
  const strip = (t: string) => t.replace(INSTALLED_LINE, "").trim();
  const a = strip(local);
  const b = strip(remote);
  if (a === b) return { same: true, added: 0, removed: 0 };
  const st = diffStats(lineDiff(a, b));
  return { same: false, added: st.added, removed: st.removed };
}

/**
 * Write it under agents/<name>/Garufile.yaml; an existing agent of that name, wherever its file is, is left alone unless
 * `force`. With `from`, the file carries where it came from, so `garu install --update` can bring a newer one.
 */
export function installGarufile(text: string, root: string, opts: { name?: string; force?: boolean; from?: string } = {}): { file: string; garufile: Garufile } {
  const parsed = parseGarufile(text, opts.name ? `${opts.name}/Garufile.yaml` : "Garufile.yaml");
  let out = opts.from ? stampInstalled(text, opts.from) : text;
  if (opts.name && opts.name !== parsed.name) {
    if (!/^[a-z][a-z0-9-]*$/.test(opts.name)) throw new Error(t("name must be lowercase letters, digits and hyphens, starting with a letter"));
    out = text.replace(/^name:\s*.*$/m, `name: ${opts.name}`);
  }
  const garufile = parseGarufile(out, "Garufile.yaml");
  const dir = join(root, "agents", garufile.name);
  const file = join(dir, "Garufile.yaml");
  if (existsSync(file) && !opts.force) throw new Error(t("{file} already exists (use --force to overwrite)", { file: join("agents", garufile.name, "Garufile.yaml") }));
  const elsewhere = discoverGarufiles(root).agents.find((a) => a.garufile.name === garufile.name && a.path !== file);
  if (elsewhere) throw new Error(t("there is already an agent called {name} here ({file}); --name gives this one another", { name: garufile.name, file: elsewhere.source }));
  mkdirSync(dir, { recursive: true });
  writeFileSync(file, out.endsWith("\n") ? out : `${out}\n`);
  return { file, garufile };
}

/**
 * `garu new`'s first question: one of the catalog's agents, or your own. The catalog is fetched with a short
 * patience; when it can't be, the question is skipped and `garu new` goes on as before. Returns the name picked, or null.
 */
export async function offerCatalog(
  url: string,
  pick: (label: string, choices: { key: string; label: string }[], def: string) => Promise<string>,
  fetchFn: typeof fetch = (u) => fetch(u, { signal: AbortSignal.timeout(4000) }),
): Promise<string | null> {
  let agents: CatalogEntry[];
  try { agents = (await fetchCatalog(url, fetchFn)).agents; } catch { return null; }
  if (!agents.length) return null;
  const w = Math.max(...agents.map((a) => a.name.length));
  const choice = await pick(t("Start from one of Garu's agents, or make your own?"), [
    { key: "own", label: t("my own, from a few questions") },
    ...agents.map((a) => ({ key: a.name, label: `${a.name.padEnd(w)}  ${a.tagline ?? a.description}` })),
  ], "own");
  return choice === "own" ? null : agents.some((a) => a.name === choice) ? choice : null;
}
