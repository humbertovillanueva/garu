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
/** What a set of runs says about money: none ran; some ran and cost nothing; every run was on a model with no price list; some were; all were priced. */
export type Pricing = "none" | "zero" | "unpriced" | "partial" | "priced";
export function pricing(runs: number, unpriced: number, costUsd: number): Pricing {
  if (runs === 0) return "none";
  if (unpriced >= runs) return "unpriced";
  if (unpriced > 0) return "partial";
  return costUsd > 0 ? "priced" : "zero";
}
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
  const mp = pricing(month.runs, month.unpricedRuns, month.spentUsd), pp = pricing(runs, unpriced, cost);
  // The month: an estimate only from priced runs; with none priced there is no estimate, and with some unpriced no pace.
  const monthMetric: Metric = mp === "unpriced" ? { value: "—", label: t("no estimate: every run this month was on a model with no price list") }
    : mp === "partial" ? { value: money(month.spentUsd), label: t("estimated from {p} priced runs this month; {u} not estimated", { p: month.runs - month.unpricedRuns, u: month.unpricedRuns }) }
    : { value: money(month.spentUsd), label: mp === "none" ? t("estimated this month") : lastDay ? t("estimated this month; the month ends today") : t("estimated this month, on pace for {usd}", { usd: money(month.projectedUsd) }) };
  const periodMetric: Metric = pp === "unpriced" ? { value: "—", label: runs === 1 ? t("last {n} days · 1 run, with no price list", { n: days }) : t("last {n} days · {runs} runs, none with a price list", { n: days, runs }) }
    : pp === "partial" ? { value: money(cost), label: t("last {n} days · {runs} runs, {u} with no price list", { n: days, runs, u: unpriced }) }
    : { value: money(cost), label: runs === 1 ? t("last {n} days · 1 run", { n: days }) : t("last {n} days · {runs} runs", { n: days, runs }) };
  const priced = runs - unpriced;
  const avg = priced ? cost / priced : 0;
  return {
    month: monthMetric,
    period: periodMetric,
    perRun: { value: !priced ? "—" : avg >= 0.01 ? money(avg) : t("{c}¢", { c: centsWord(avg) }), label: pp === "partial" ? t("per priced run, on average") : t("per run, on average") },
  };
}

/** One day's readout: the highlighted agent's row, or the day as a whole; an agent with nothing that day is said so. */
export function dayWords(rows: CostRow[], dayWord: string, agent: string | null, agentName: string | null, t: T): string {
  if (agent) {
    const r = rows.find((x) => x.agent === agent);
    return r ? segmentWords(r, dayWord, t) : t("{day} · {agent} · no activity", { day: dayWord, agent: agentName ?? agent });
  }
  const runs = sum(rows, (r) => r.runs), unpriced = sum(rows, (r) => r.unpriced), cost = sum(rows, (r) => r.costUsd);
  const n = runs === 1 ? t("1 run") : t("{n} runs", { n: runs });
  const p = pricing(runs, unpriced, cost);
  if (p === "none") return t("{day} · no activity", { day: dayWord });
  if (p === "unpriced") return t("{day} · no price list · {runs}", { day: dayWord, runs: n });
  if (p === "partial") return t("{day} · at least {usd} · {runs}, {u} with no price list", { day: dayWord, usd: money(cost), runs: n, u: unpriced });
  return t("{day} · {usd} · {runs}", { day: dayWord, usd: money(cost), runs: n });
}

/** One line of billing context under the numbers, only what is needed; empty when nothing ran. */
export function contextLine(month: CostMonth, rows: CostRow[], openaiBase: string | null, t: T, fmt: CostFmt): Sentence[] {
  const out: Sentence[] = [];
  if (month.runs === 0) return [[{ text: t("Nothing has run this month, so there is nothing to estimate yet.") }]];
  const mp = pricing(month.runs, month.unpricedRuns, month.spentUsd);
  if (mp === "unpriced") return [[{ text: t("Every run this month was on a model with no price list, so there is no estimate.") }]];
  // the providers that were priced; a model with no price list has nothing to say about the bill
  const pricedModels = month.byModel.filter((m) => m.unpriced < m.runs);
  const cloud = [...new Set(pricedModels.filter((m) => !isLocal(m.model)).map((m) => providerWord(m.model, openaiBase, t)).filter((x): x is string => Boolean(x)))];
  const local = pricedModels.filter((m) => isLocal(m.model)).map((m) => m.model.slice("ollama/".length));
  if (cloud.length === 1 && cloud[0] === "Gemini") out.push([{ text: t("Estimates at list price from real token counts; Gemini's free tier may bill $0.") }]);
  else if (cloud.length) out.push([{ text: t("Estimates at list price from real token counts, for {providers}; your invoice may differ.", { providers: list(cloud, t("and")) }) }]);
  if (local.length) out.push(segs(t("{model} runs on this computer and bills nothing."), { model: list(local, t("and")) }));
  const periodUnpriced = sum(rows, (r) => r.unpriced);
  if (periodUnpriced) out.push(segs(t("{n} runs in this period were on a model with no price list and aren't counted."), { n: String(periodUnpriced) }));
  else if (month.unpricedRuns) out.push(segs(t("{n} runs this month were on a model with no price list and aren't counted."), { n: String(month.unpricedRuns) }));
  const stopped = rows.filter((r) => r.capped || r.blocked || r.failed).sort((a, b) => a.day.localeCompare(b.day));
  if (stopped.length) {
    const n = sum(stopped, (r) => r.capped + r.blocked + r.failed);
    const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
    const dayLink = (r: CostRow) => ({ href: `#/runs?day=${r.day}&agent=${encodeURIComponent(r.agent)}`, title: t("Opens the runs of {agent} {day}", { agent: cap(r.agent), day: fmt.day(r.day) }) });
    const parts = stopped.map((r) => r.capped ? segs(t("{agent} stopped at its cap {day}"), { agent: cap(r.agent), day: fmt.day(r.day) }, { day: dayLink(r) }) : r.blocked ? segs(t("{agent}'s run was blocked by its rules {day}"), { agent: cap(r.agent), day: fmt.day(r.day) }, { day: dayLink(r) }) : segs(t("{agent}'s run ended in an error {day}"), { agent: cap(r.agent), day: fmt.day(r.day) }, { day: dayLink(r) }));
    const shown = parts.slice(0, 3), more = parts.length - shown.length;
    // One sentence per number, so the Spanish verb agrees; the count is the bold part.
    const head: Sentence = n === 1 ? segs(t("{run} stopped early: "), { run: t("1 run") }) : segs(t("{runs} stopped early: "), { runs: t("{n} runs", { n }) });
    const body: Sentence = shown.flatMap((p, i) => (i ? [{ text: ", " }, ...p] : p));
    const tail: Sentence = more ? [{ text: t(" …and {n} more", { n: more }) }, { text: "." }] : [{ text: "." }];
    out.push([...head, ...body, ...tail]);
  }
  return out;
}

/** The month's budget: where the spend stands, and what the pushes did, only as far as Garu knows. */
export function budgetWords(month: CostMonth, t: T): { pct: number | null; tone: "ok" | "ask" | "bad" | "none"; head: string; spent: string; line: string } | null {
  if (month.budgetUsd === null || month.budgetUsd <= 0) return null;
  const head = t("{month} budget · {usd}", { month: monthWord(month.month, t), usd: money(month.budgetUsd) });
  const mp = pricing(month.runs, month.unpricedRuns, month.spentUsd);
  // Every run unpriced: nothing to measure against the budget, and no claim of being within it.
  if (mp === "unpriced") return { pct: null, tone: "none", head, spent: t("no estimate yet"), line: t("Every run this month was on a model with no price list, so there is nothing to measure against the budget.") };
  const pct = Math.round((month.spentUsd / month.budgetUsd) * 100);
  const tone = pct >= 100 ? "bad" : pct >= 80 ? "ask" : "ok";
  const pings = !month.notify ? t("no push is set up for it") : pct >= 100 ? t("pushes were sent at 80% and at 100%") : pct >= 80 ? t("a push was sent at 80%; another is sent at 100%") : t("pushes are set up for 80% and 100%");
  // Some runs unpriced: the estimate is a floor, and the line says so instead of "within the budget".
  if (mp === "partial") return { pct, tone, head, spent: t("at least {usd} so far · {pct}%", { usd: money(month.spentUsd), pct }), line: t("At least {usd} of the budget, with {u} runs not estimated; {pings}.", { usd: money(month.spentUsd), u: month.unpricedRuns, pings }) };
  const line = pct >= 100 ? t("Over the budget by {usd}; {pings}.", { usd: money(month.spentUsd - month.budgetUsd), pings }) : pct >= 80 ? t("Close to the budget; {pings}.", { pings }) : t("Within the budget; {pings}.", { pings });
  return { pct, tone, head, spent: t("{usd} estimated so far · {pct}%", { usd: money(month.spentUsd), pct }), line };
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
