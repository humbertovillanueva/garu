/**
 * A catalog: the agents one place offers, as JSON, so `garu install <name>` can find one by name. Garu's own
 * is docs/agents.json, served at garuagents.com/agents.json and written by `garu catalog`; anyone can host
 * one and point `garu install --from` at it. Each entry says what the agent is and where its Garufile is,
 * so a person can pick before anything is fetched. Pure; the commands read and write the files.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { discoverGarufiles, parseGarufile } from "@garu/kernel";
import { t } from "./i18n.js";
import { varsIn } from "./share.js";

export const CATALOG_URL = "https://garuagents.com/agents.json";
/** The same catalog in Spanish: the `Garufile.es.yaml` editions, with their lines. */
export const CATALOG_URL_ES = "https://garuagents.com/agents.es.json";
export const catalogUrlFor = (lang: string): string => (lang === "es" ? CATALOG_URL_ES : CATALOG_URL);

export interface CatalogEntry {
  name: string;
  kind?: string;
  tagline?: string;
  description: string;
  /** The cron it runs on, or null when it runs when told. */
  cron: string | null;
  /** Where its Garufile is: an https URL or github:owner/repo/path, what `garu install` takes. */
  source: string;
  readme?: string;
  /** The `${VAR}`s it reads from .env. */
  needs: string[];
  /** The tool servers it signs in for. */
  signIn: string[];
}
export interface Catalog {
  agents: CatalogEntry[];
}

export interface CatalogWhere {
  /** `owner/repo` on GitHub: sources become github:owner/repo/<path>, READMEs their page on github.com. */
  repo?: string;
  /** Or a base URL the files are served under, with the same relative paths. */
  base?: string;
  /** "es": each agent's `Garufile.es.yaml` edition, where there is one, is what the entry describes and points at. */
  lang?: string;
}

/** Every Garufile under the root (the `.es.yaml` editions are not discovered), newest field order kept stable for the diff. */
export function catalogOf(root: string, where: CatalogWhere): Catalog {
  if (!where.repo && !where.base) throw new Error(t("say where the files live: --repo owner/name or --base https://…"));
  const base = where.base ? where.base.replace(/\/+$/, "") : null;
  const at = (rel: string) => (base ? `${base}/${rel}` : `github:${where.repo}/${rel}`);
  const page = (rel: string) => (base ? `${base}/${rel}` : `https://github.com/${where.repo}/blob/main/${rel}`);
  const agents = discoverGarufiles(root).agents.map((a) => {
    let g = a.garufile;
    let rel = a.source.split("\\").join("/");
    if (where.lang === "es") {
      const esPath = a.path.replace(/\.ya?ml$/, ".es.yaml");
      if (existsSync(esPath)) {
        g = parseGarufile(readFileSync(esPath, "utf8"), esPath);
        rel = rel.replace(/\.ya?ml$/, ".es.yaml");
      }
    }
    const readme = join(dirname(a.path), "README.md");
    const entry: CatalogEntry = {
      name: g.name,
      ...(g.persona?.kind ? { kind: g.persona.kind } : {}),
      ...(g.persona?.tagline ? { tagline: g.persona.tagline } : {}),
      description: g.description,
      cron: g.triggers.find((tr) => tr.cron)?.cron ?? null,
      source: at(rel),
      ...(existsSync(readme) ? { readme: page(`${dirname(rel)}/README.md`.replace(/^\.\//, "")) } : {}),
      needs: varsIn(g),
      signIn: g.tools.filter((tl) => tl.auth === "oauth").map((tl) => tl.name),
    };
    return entry;
  });
  // The ones that run with nothing but a model key come first, then by how much setup each wants; a scheduled
  // agent before one that only runs when told; then by name. A newcomer reads the list top down.
  const setup = (e: CatalogEntry) => e.needs.length + e.signIn.length;
  agents.sort((a, b) => setup(a) - setup(b) || Number(Boolean(b.cron)) - Number(Boolean(a.cron)) || a.name.localeCompare(b.name));
  return { agents };
}

/** What an entry wants before it runs, in words: "no setup", or the keys and the sign-ins. */
export function setupWords(e: Pick<CatalogEntry, "needs" | "signIn">): string {
  const parts: string[] = [];
  if (e.needs.length) parts.push(t("{keys} in .env", { keys: e.needs.join(", ") }));
  if (e.signIn.length) parts.push(t("a sign-in to {services}", { services: e.signIn.join(", ") }));
  return parts.length ? t("needs {what}", { what: parts.join(` ${t("and")} `) }) : t("no setup");
}

/** The catalog as a file: parsed and checked, so a wrong page says so instead of breaking later. */
export function parseCatalog(text: string): Catalog {
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { throw new Error(t("that is not a catalog: not JSON")); }
  const list = raw && typeof raw === "object" ? (raw as { agents?: unknown }).agents : undefined;
  if (!Array.isArray(list)) throw new Error(t("that is not a catalog: no \"agents\" list"));
  const agents = list.map((e, i) => {
    const o = e && typeof e === "object" ? (e as Record<string, unknown>) : {};
    if (typeof o["name"] !== "string" || typeof o["source"] !== "string") throw new Error(t("that is not a catalog: entry {n} has no name or source", { n: i + 1 }));
    const strings = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
    return {
      name: o["name"],
      ...(typeof o["kind"] === "string" ? { kind: o["kind"] } : {}),
      ...(typeof o["tagline"] === "string" ? { tagline: o["tagline"] } : {}),
      description: typeof o["description"] === "string" ? o["description"] : "",
      cron: typeof o["cron"] === "string" ? o["cron"] : null,
      source: o["source"],
      ...(typeof o["readme"] === "string" ? { readme: o["readme"] } : {}),
      needs: strings(o["needs"]),
      signIn: strings(o["signIn"]),
    } satisfies CatalogEntry;
  });
  return { agents };
}

/** Fetch and parse a catalog; `fetchFn` is for tests. */
export async function fetchCatalog(url: string, fetchFn: typeof fetch = fetch): Promise<Catalog> {
  const res = await fetchFn(url);
  if (!res.ok) throw new Error(t("{url} answered HTTP {status}", { url, status: res.status }));
  return parseCatalog(await res.text());
}

/** One line per entry, for the terminal: name, its description, when it runs, and whether it is already in this folder. */
export function catalogLines(c: Catalog, here: ReadonlySet<string> = new Set()): string[] {
  const w = Math.max(4, ...c.agents.map((a) => a.name.length));
  return c.agents.map((a) => `${a.name.padEnd(w)}  ${a.description || a.tagline || ""}${a.cron ? `  (${a.cron})` : ""}  · ${setupWords(a)}${here.has(a.name) ? `  · ${t("already here")}` : ""}`);
}
