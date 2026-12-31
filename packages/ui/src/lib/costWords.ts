/**
 * The Cost page's words, pure: the three headline numbers, the one line of billing context, the budget's state, and
 * each agent's line. Garu knows estimated usage and list prices, never the invoice, so every figure is an estimate, a
 * paid provider is "at list price", a model with no price list is said in words and counted in runs only, and the
 * selected period is kept apart from the month. No DOM, no i18n import: `t` and the day words come in.
 */
import type { T } from "./asks";
import type { CostRow, CostMonth } from "./types";
import { money, centsWord } from "./money";
import { segs, type Sentence } from "./setupWords";

export interface Metric { value: string; label: string }
export interface CostFmt { /** A day ("2026-12-24") in words for the middle of a sentence, with its preposition: "today", "yesterday", "on Tuesday", "on Dec 24". */ day: (day: string) => string }

const PROVIDER: Record<string, string> = { gemini: "Gemini", anthropic: "Anthropic", openai: "OpenAI" };
/** The provider's word from a model id: gemini → Gemini, openai → OpenAI or the host OPENAI_BASE_URL points at, ollama → this computer (null). */
export function providerWord(model: string, openaiBase: string | null, t: T): string | null {
  const p = model.split("/")[0] ?? model;
  if (p === "ollama") return null;
  if (p === "openai" && openaiBase) return openaiBase;
  return PROVIDER[p] ?? t("other");
}
export const isLocal = (model: string): boolean => model.startsWith("ollama/");
export const pricedRows = (rows: CostRow[]): CostRow[] => rows.filter((r) => r.runs > r.unpriced);
const sum = (rows: CostRow[], f: (r: CostRow) => number): number => rows.reduce((s, r) => s + f(r), 0);
const list = (a: string[], and: string): string => (a.length < 2 ? a.join("") : `${a.slice(0, -1).join(", ")} ${and} ${a.at(-1)}`);

/** The three numbers at the top: the month, the selected period, the average over the period's priced runs. */
export function headline(rows: CostRow[], month: CostMonth, days: number, t: T): { month: Metric; period: Metric; perRun: Metric } {
  const runs = sum(rows, (r) => r.runs), unpriced = sum(rows, (r) => r.unpriced), cost = sum(rows, (r) => r.costUsd);
  const lastDay = month.daysGone >= month.daysInMonth;
  const monthLabel = month.runs === 0 ? t("estimated this month") : lastDay ? t("estimated this month; the month ends today") : t("estimated this month, on pace for {usd}", { usd: money(month.projectedUsd) });
  const periodLabel = unpriced ? t("last {n} days · {runs} runs, {u} with no price list", { n: days, runs, u: unpriced }) : runs === 1 ? t("last {n} days · 1 run", { n: days }) : t("last {n} days · {runs} runs", { n: days, runs });
  const priced = runs - unpriced;
  const avg = priced ? cost / priced : 0;
  return {
    month: { value: money(month.spentUsd), label: monthLabel },
    period: { value: money(cost), label: periodLabel },
    perRun: { value: !priced ? "—" : avg >= 0.01 ? money(avg) : t("{c}¢", { c: centsWord(avg) }), label: unpriced ? t("per priced run, on average") : t("per run, on average") },
  };
}

/** One line of billing context under the numbers, only what is needed; empty when nothing ran. */
export function contextLine(month: CostMonth, rows: CostRow[], openaiBase: string | null, t: T, fmt: CostFmt): Sentence[] {
  const out: Sentence[] = [];
  if (month.runs === 0) return [[{ text: t("Nothing has run this month, so there is nothing to estimate yet.") }]];
  const cloud = [...new Set(month.byModel.filter((m) => !isLocal(m.model)).map((m) => providerWord(m.model, openaiBase, t)).filter((x): x is string => Boolean(x)))];
  const local = month.byModel.filter((m) => isLocal(m.model)).map((m) => m.model.slice("ollama/".length));
  if (cloud.length === 1 && cloud[0] === "Gemini") out.push([{ text: t("Estimates at list price from real token counts; Gemini's free tier may bill $0.") }]);
  else if (cloud.length) out.push([{ text: t("Estimates at list price from real token counts, for {providers}; your invoice may differ.", { providers: list(cloud, t("and")) }) }]);
  if (local.length) out.push(segs(t("{model} runs on this computer and bills nothing."), { model: list(local, t("and")) }));
  const monthUnpriced = month.byModel.length && !month.priced ? sum(rows, (r) => r.unpriced) : 0;
  if (!month.priced) out.push(monthUnpriced ? segs(t("{n} runs in this period were on a model with no price list and aren't counted."), { n: String(monthUnpriced) }) : [{ text: t("Some runs this month were on a model with no price list and aren't counted.") }]);
  const stopped = rows.filter((r) => r.capped || r.blocked || r.failed).sort((a, b) => a.day.localeCompare(b.day));
  if (stopped.length) {
    const n = sum(stopped, (r) => r.capped + r.blocked + r.failed);
    const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
    const dayLink = (r: CostRow) => ({ href: `#/runs?day=${r.day}&agent=${encodeURIComponent(r.agent)}`, title: t("Opens the runs of {agent} {day}", { agent: cap(r.agent), day: fmt.day(r.day) }) });
    const parts = stopped.map((r) => r.capped ? segs(t("{agent} stopped at its cap {day}"), { agent: cap(r.agent), day: fmt.day(r.day) }, { day: dayLink(r) }) : r.blocked ? segs(t("{agent}'s run was blocked by its rules {day}"), { agent: cap(r.agent), day: fmt.day(r.day) }, { day: dayLink(r) }) : segs(t("{agent}'s run ended in an error {day}"), { agent: cap(r.agent), day: fmt.day(r.day) }, { day: dayLink(r) }));
    const shown = parts.slice(0, 3), more = parts.length - shown.length;
    const head: Sentence = [{ text: n === 1 ? t("1 run") : t("{n} runs", { n }), strong: true }, { text: n === 1 ? t(" stopped early: ") : t(" stopped early: ") }];
    const body: Sentence = shown.flatMap((p, i) => (i ? [{ text: ", " }, ...p] : p));
    const tail: Sentence = more ? [{ text: t(" …and {n} more", { n: more }) }, { text: "." }] : [{ text: "." }];
    out.push([...head, ...body, ...tail]);
  }
  return out;
}

/** The month's budget: where the spend stands, and what the pushes did, only as far as Garu knows. */
export function budgetWords(month: CostMonth, t: T): { pct: number; tone: "ok" | "ask" | "bad"; head: string; spent: string; line: string } | null {
  if (month.budgetUsd === null || month.budgetUsd <= 0) return null;
  const pct = Math.round((month.spentUsd / month.budgetUsd) * 100);
  const tone = pct >= 100 ? "bad" : pct >= 80 ? "ask" : "ok";
  const pings = !month.notify ? t("no push is set up for it") : pct >= 100 ? t("pushes were sent at 80% and at 100%") : pct >= 80 ? t("a push was sent at 80%; another is sent at 100%") : t("pushes are set up for 80% and 100%");
  const line = pct >= 100 ? t("Over the budget by {usd}; {pings}.", { usd: money(month.spentUsd - month.budgetUsd), pings }) : pct >= 80 ? t("Close to the budget; {pings}.", { pings }) : t("Within the budget; {pings}.", { pings });
  return { pct, tone, head: t("{month} budget · {usd}", { month: monthWord(month.month, t), usd: money(month.budgetUsd) }), spent: t("{usd} estimated so far · {pct}%", { usd: money(month.spentUsd), pct }), line };
}
/** "December" from "2026-12". */
export function monthWord(ym: string, t: T): string {
  const m = Number(ym.slice(5, 7));
  return [t("January"), t("February"), t("March"), t("April"), t("May"), t("June"), t("July"), t("August"), t("September"), t("October"), t("November"), t("December")][m - 1] ?? ym;
}

/** An agent's second line: its runs, its cap on runs a day, how many stopped early, whether its model has no price list. */
export function agentLine(runs: number, perDay: number | null, stopped: number, unpriced: boolean, t: T): string {
  const bits = [perDay ? t("up to {n} a day", { n: perDay }) : t("no cap on runs a day")];
  if (stopped) bits.push(stopped === 1 ? t("1 stopped early") : t("{n} stopped early", { n: stopped }));
  if (unpriced) bits.push(t("no price list"));
  return `${runs === 1 ? t("1 run") : t("{n} runs", { n: runs })} · ${bits.join(" · ")}`;
}
/** A chart segment's readout: "Dec 29 · Tick · $0.0040 · 4 runs · 1 stopped early". */
export function segmentWords(r: CostRow, dayWord: string, t: T): string {
  const cap = r.agent.charAt(0).toUpperCase() + r.agent.slice(1);
  const n = r.runs === 1 ? t("1 run") : t("{n} runs", { n: r.runs });
  const stopped = r.capped + r.blocked + r.failed;
  return `${dayWord} · ${cap} · ${r.runs > r.unpriced ? money(r.costUsd) : t("no price list")} · ${n}${stopped ? ` · ${stopped === 1 ? t("1 stopped early") : t("{n} stopped early", { n: stopped })}` : ""}`;
}
