/**
 * Who should take a task typed in plain words. Words in the request are matched against what each agent is for: its
 * name, its description and tagline, the tool servers and tool ids it may use, its prompt (see agentKeys in jump.ts),
 * with everyday synonyms folded in ("mail" and "inbox" reach an agent whose tools say gmail). One clear winner is
 * offered; two close ones become a choice; none means a fallback. An agent that cannot run right now (a sign-in it
 * lacks or one Google ended, a key missing, a pause) is never offered as a recipient: the answer says what to fix.
 */
import { agentKeys, type Jumpable } from "./jump";

export interface Routable extends Jumpable { availability?: { canRun: boolean; reasons: { kind: string; server?: string; text: string }[] } | null }
export type Route =
  | { kind: "one"; agent: Routable }
  | { kind: "many"; agents: Routable[] }
  | { kind: "none" }
  | { kind: "blocked"; agent: Routable; reason: { kind: string; server?: string; text: string }; others: Routable[] };

/** Everyday words and the words an agent's keys would carry for the same thing. */
const SYNONYMS: [RegExp, string[]][] = [
  [/\b(e-?mails?|mail|inbox|gmail|repl(y|ies)|drafts?|newsletters?|receipts?|unread|sender)\b/i, ["gmail", "email", "inbox", "mail", "draft", "repl"]],
  [/\b(meetings?|calendar|schedule|agenda|prep|appointments?|invites?)\b/i, ["calendar", "meeting"]],
  [/\b(stocks?|tickers?|markets?|shares?|nasdaq|s&p|portfolio|invest(ments?|ing)?|watchlist|close[d]?)\b/i, ["ticker", "market", "finance", "stock", "close"]],
  [/\b(repo(sitor(y|ies))?|github|issues?|pull requests?|prs?|stars?)\b/i, ["github", "repo", "issues"]],
  [/\b(commits?|streak|contribution)\b/i, ["commit", "streak", "github"]],
  [/\b(notes?|workspace|files?|folder)\b/i, ["notes", "workspace", "summar", "summary", "file"]],
  [/\b(linear|backlog|tickets?|sprint)\b/i, ["linear", "backlog"]],
];

const words = (s: string) => s.toLowerCase().split(/[^a-z0-9áéíóúñü]+/i).filter(Boolean);
/** A key word starting with the sought word: "summar" finds "summarizes", "meeting" finds "meetings". */
const has = (keyWords: string[], w: string) => keyWords.some((k) => k.startsWith(w));

/** How well an agent fits the request: a name mentioned outright wins; then each shared meaning; then shared words. */
export function fitScore(text: string, a: Routable): number {
  const keyWords = words(agentKeys(a));
  const lower = text.toLowerCase();
  let score = 0;
  if (new RegExp(`\\b${a.name.toLowerCase()}\\b`).test(lower)) score += 10;
  for (const [re, ks] of SYNONYMS) if (re.test(text)) for (const k of ks) if (has(keyWords, k)) score += 1;
  for (const w of new Set(words(text).filter((x) => x.length > 3))) if (has(keyWords, w)) score += 1;
  return score;
}

export function routeTask(text: string, agents: Routable[]): Route {
  const t = text.trim();
  if (!t) return { kind: "none" };
  const ranked = agents.map((a) => ({ a, s: fitScore(t, a) })).filter((x) => x.s > 0).sort((x, y) => y.s - x.s || x.a.name.localeCompare(y.a.name));
  if (!ranked.length) return { kind: "none" };
  const top = ranked[0]!;
  // Two agents that fit about as well, and neither named outright: ask.
  const close = ranked.filter((x) => x.s >= top.s * 0.75 && (top.s < 10 || x.s >= 10));
  if (close.length > 1) return { kind: "many", agents: close.slice(0, 3).map((x) => x.a) };
  const reason = top.a.availability && !top.a.availability.canRun ? top.a.availability.reasons[0] : undefined;
  // Who else could take it: only a real fit (not one shared word), and only agents that can run.
  if (reason) return { kind: "blocked", agent: top.a, reason, others: ranked.slice(1).filter((x) => x.a.availability?.canRun !== false && x.s >= Math.max(2, top.s * 0.4)).slice(0, 2).map((x) => x.a) };
  return { kind: "one", agent: top.a };
}

/** The agent's job in a word or two, from the tools it may use; for the sidebar and the chooser. */
export function roleOf(a: { tools?: string[]; policy?: { list: { tool: string }[] } | null; description?: string }): string {
  const tools = new Set((a.tools ?? []).map((x) => x.toLowerCase()));
  const ids = (a.policy?.list ?? []).map((r) => r.tool.toLowerCase()).join(" ");
  const has = (w: string) => tools.has(w) || ids.includes(`${w}.`);
  if (has("gmail") && has("calendar")) return "Calendar";
  if (has("gmail")) return "Email";
  if (has("calendar")) return "Calendar";
  if (has("linear")) return "Linear";
  if (has("github")) return "GitHub";
  const d = (a.description ?? "").toLowerCase();
  if (/github|commit|repo/.test(d)) return "GitHub";
  if (/ticker|stock|market/.test(d)) return "Markets";
  if (/notes?|summar/.test(d)) return "Notes";
  if (/status|log|heartbeat/.test(d)) return "Heartbeat";
  if (has("fs")) return "Files";
  if (has("web")) return "Web";
  return "";
}
