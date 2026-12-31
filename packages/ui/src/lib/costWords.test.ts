import { describe, expect, it } from "vitest";
import { headline, contextLine, budgetWords, agentLine, segmentWords, providerWord, pricing, dayWords } from "./costWords";
import { plain } from "./setupWords";
import type { CostRow, CostMonth } from "./types";

const t = (k: string, v: Record<string, string | number> = {}) => k.replace(/\{(\w+)\}/g, (_, n) => (n in v ? String(v[n]) : `{${n}}`));
const fmt = { day: (d: string) => "on " + d.slice(5) };
const row = (day: string, agent: string, costUsd: number, runs = 1, extra: Partial<CostRow> = {}): CostRow => ({ day, agent, costUsd, runs, unpriced: 0, capped: 0, blocked: 0, failed: 0, ...extra });
const month = (extra: Partial<CostMonth> = {}): CostMonth => ({ month: "2026-12", spentUsd: 0.5, projectedUsd: 0.5, daysGone: 31, daysInMonth: 31, runs: 261, unpricedRuns: 0, priced: true, byModel: [{ model: "gemini/gemini-3.5-flash-lite", costUsd: 0.5, runs: 261, unpriced: 0 }], budgetUsd: 5, notify: true, ...extra });

describe("the three numbers", () => {
  it("keep the month and the period apart, and average over priced runs only", () => {
    const rows = [row("2026-12-30", "tick", 0.002, 4), row("2026-12-31", "bea", 0.02, 2), row("2026-12-31", "bull", 0, 3, { unpriced: 3 })];
    const h = headline(rows, month(), 14, t);
    expect(h.month).toEqual({ value: "$0.50", label: "estimated this month; the month ends today" });
    expect(h.period).toEqual({ value: "$0.02", label: "last 14 days · 9 runs, 3 with no price list" });
    expect(h.perRun).toEqual({ value: "0.4¢", label: "per priced run, on average" });
    expect(headline(rows, month({ daysGone: 15, projectedUsd: 0.49 }), 14, t).month.label).toBe("estimated this month, on pace for $0.49");
    expect(headline([], month({ runs: 0, spentUsd: 0 }), 7, t)).toEqual({ month: { value: "$0.00", label: "estimated this month" }, period: { value: "$0.00", label: "last 7 days · 0 runs" }, perRun: { value: "—", label: "per run, on average" } });
    expect(headline([row("2026-12-31", "bea", 0.5)], month(), 7, t).perRun.value).toBe("$0.50");
    expect(headline([row("2026-12-31", "bea", 0.0004)], month(), 7, t).perRun.value).toBe("0.04¢");
  });
});

describe("the line of context", () => {
  it("names what Garu knows and never claims the invoice", () => {
    expect(contextLine(month(), [], null, t, fmt).map(plain)).toEqual(["Estimates at list price from real token counts; Gemini's free tier may bill $0."]);
    const mixed = month({ byModel: [{ model: "gemini/x", costUsd: 0.3, runs: 10, unpriced: 0 }, { model: "anthropic/claude-haiku-5-5", costUsd: 0.2, runs: 5, unpriced: 0 }, { model: "ollama/llama3", costUsd: 0, runs: 3, unpriced: 0 }] });
    expect(contextLine(mixed, [], null, t, fmt).map(plain)).toEqual(["Estimates at list price from real token counts, for Gemini and Anthropic; your invoice may differ.", "llama3 runs on this computer and bills nothing."]);
    expect(contextLine(month({ byModel: [{ model: "openai/gpt-x", costUsd: 0.5, runs: 1, unpriced: 0 }] }), [], "api.groq.com", t, fmt).map(plain)).toEqual(["Estimates at list price from real token counts, for api.groq.com; your invoice may differ."]);
    expect(contextLine(month({ runs: 0 }), [], null, t, fmt).map(plain)).toEqual(["Nothing has run this month, so there is nothing to estimate yet."]);
    expect(providerWord("gemini/x", null, t)).toBe("Gemini");
    expect(providerWord("ollama/llama3", null, t)).toBeNull();
  });
  it("says how many runs of the period had no price list, apart from the month", () => {
    const rows = [row("2026-12-31", "bull", 0, 5, { unpriced: 5 })];
    expect(contextLine(month({ priced: false, unpricedRuns: 5 }), rows, null, t, fmt).map(plain).at(-1)).toBe("5 runs in this period were on a model with no price list and aren't counted.");
    expect(contextLine(month({ priced: false, unpricedRuns: 23 }), [], null, t, fmt).map(plain).at(-1)).toBe("23 runs this month were on a model with no price list and aren't counted.");
  });
  it("names the runs that stopped early by how, with a link to that day's runs of that agent", () => {
    const rows = [row("2026-12-29", "tick", 0.002, 4, { capped: 1 }), row("2026-12-24", "bea", 0.005, 1, { failed: 1 }), row("2026-12-22", "bull", 0.003, 1, { blocked: 1 })];
    const l = contextLine(month(), rows, null, t, fmt);
    expect(plain(l.at(-1)!)).toBe("3 runs stopped early: Bull's run was blocked by its rules on 12-22, Bea's run ended in an error on 12-24, Tick stopped at its cap on 12-29.");
    expect(l.at(-1)!.find((p) => p.href)?.href).toBe("#/runs?day=2026-12-22&agent=bull");
    expect(plain(contextLine(month(), [row("2026-12-29", "tick", 0.002, 4, { capped: 1 })], null, t, fmt).at(-1)!)).toMatch(/^1 run stopped early: Tick stopped at its cap on 12-29\.$/);
    const many = ["a", "b", "c", "d", "e"].map((n, i) => row(`2026-12-2${i}`, n, 0.001, 1, { failed: 1 }));
    expect(plain(contextLine(month(), many, null, t, fmt).at(-1)!)).toMatch(/ …and 2 more\.$/);
  });
});

describe("the four kinds of month: nothing, zero cost, no price list, partly priced", () => {
  const none = month({ runs: 0, unpricedRuns: 0, spentUsd: 0, projectedUsd: 0, byModel: [] });
  const zero = month({ runs: 12, unpricedRuns: 0, spentUsd: 0, projectedUsd: 0, byModel: [{ model: "ollama/llama3", costUsd: 0, runs: 12, unpriced: 0 }] });
  const unpriced = month({ runs: 3, unpricedRuns: 3, spentUsd: 0, projectedUsd: 0, priced: false, byModel: [{ model: "openai/groq-llama", costUsd: 0, runs: 3, unpriced: 3 }] });
  const partial = month({ runs: 10, unpricedRuns: 4, spentUsd: 0.3, projectedUsd: 0.3, priced: false, byModel: [{ model: "gemini/x", costUsd: 0.3, runs: 6, unpriced: 0 }, { model: "openai/groq-llama", costUsd: 0, runs: 4, unpriced: 4 }] });
  const rowsNone: CostRow[] = [], rowsZero = [row("2026-12-31", "nook", 0, 12)], rowsUnpriced = [row("2026-12-31", "bull", 0, 3, { unpriced: 3 })], rowsPartial = [row("2026-12-31", "bea", 0.3, 6), row("2026-12-30", "bull", 0, 4, { unpriced: 4 })];
  it("tells them apart", () => {
    expect([pricing(0, 0, 0), pricing(12, 0, 0), pricing(3, 3, 0), pricing(10, 4, 0.3), pricing(5, 0, 0.1)]).toEqual(["none", "zero", "unpriced", "partial", "priced"]);
  });
  it("in the headline", () => {
    expect(headline(rowsNone, none, 7, t)).toEqual({ month: { value: "$0.00", label: "estimated this month" }, period: { value: "$0.00", label: "last 7 days · 0 runs" }, perRun: { value: "—", label: "per run, on average" } });
    expect(headline(rowsZero, zero, 7, t).month).toEqual({ value: "$0.00", label: "estimated this month; the month ends today" });
    expect(headline(rowsZero, zero, 7, t).period).toEqual({ value: "$0.00", label: "last 7 days · 12 runs" });
    expect(headline(rowsUnpriced, unpriced, 7, t)).toEqual({ month: { value: "—", label: "no estimate: every run this month was on a model with no price list" }, period: { value: "—", label: "last 7 days · 3 runs, none with a price list" }, perRun: { value: "—", label: "per run, on average" } });
    expect(headline(rowsPartial, partial, 7, t)).toEqual({ month: { value: "$0.30", label: "estimated from 6 priced runs this month; 4 not estimated" }, period: { value: "$0.30", label: "last 7 days · 10 runs, 4 with no price list" }, perRun: { value: "$0.05", label: "per priced run, on average" } });
  });
  it("in the line of context", () => {
    expect(contextLine(none, rowsNone, null, t, fmt).map(plain)).toEqual(["Nothing has run this month, so there is nothing to estimate yet."]);
    expect(contextLine(zero, rowsZero, null, t, fmt).map(plain)).toEqual(["llama3 runs on this computer and bills nothing."]);
    expect(contextLine(unpriced, rowsUnpriced, null, t, fmt).map(plain)).toEqual(["Every run this month was on a model with no price list, so there is no estimate."]);
    expect(contextLine(partial, rowsPartial, null, t, fmt).map(plain)).toEqual(["Estimates at list price from real token counts; Gemini's free tier may bill $0.", "4 runs in this period were on a model with no price list and aren't counted."]);
  });
  it("against the budget, never as confirmation when the estimate is incomplete", () => {
    expect(budgetWords(zero, t)).toMatchObject({ pct: 0, tone: "ok", line: "Within the budget; pushes are set up for 80% and 100%." });
    expect(budgetWords(unpriced, t)).toEqual({ pct: null, tone: "none", head: "December budget · $5.00", spent: "no estimate yet", line: "Every run this month was on a model with no price list, so there is nothing to measure against the budget." });
    expect(budgetWords(partial, t)).toEqual({ pct: 6, tone: "ok", head: "December budget · $5.00", spent: "at least $0.30 so far · 6%", line: "At least $0.30 of the budget, with 4 runs not estimated; pushes are set up for 80% and 100%." });
  });
  it("in a day's readout, with and without a highlighted agent", () => {
    expect(dayWords(rowsNone, "Dec 31", null, null, t)).toBe("Dec 31 · no activity");
    expect(dayWords(rowsZero, "Dec 31", null, null, t)).toBe("Dec 31 · $0.00 · 12 runs");
    expect(dayWords(rowsUnpriced, "Dec 31", null, null, t)).toBe("Dec 31 · no price list · 3 runs");
    expect(dayWords(rowsPartial, "Dec 31", null, null, t)).toBe("Dec 31 · at least $0.30 · 10 runs, 4 with no price list");
    expect(dayWords(rowsPartial, "Dec 31", "bea", "Bea", t)).toBe("Dec 31 · Bea · $0.30 · 6 runs");
    expect(dayWords(rowsPartial, "Dec 31", "tick", "Tick", t)).toBe("Dec 31 · Tick · no activity");
  });
});

describe("the budget and the agents", () => {
  it("says where the spend stands and what the pushes did, only as far as Garu knows", () => {
    expect(budgetWords(month(), t)).toEqual({ pct: 10, tone: "ok", head: "December budget · $5.00", spent: "$0.50 estimated so far · 10%", line: "Within the budget; pushes are set up for 80% and 100%." });
    expect(budgetWords(month({ budgetUsd: 0.58 }), t)!.line).toBe("Close to the budget; a push was sent at 80%; another is sent at 100%.");
    expect(budgetWords(month({ budgetUsd: 0.4 }), t)!.line).toBe("Over the budget by $0.10; pushes were sent at 80% and at 100%.");
    expect(budgetWords(month({ notify: false }), t)!.line).toBe("Within the budget; no push is set up for it.");
    expect(budgetWords(month({ budgetUsd: null }), t)).toBeNull();
  });
  it("lines for an agent and a segment", () => {
    expect(agentLine(12, 8, 1, false, t)).toBe("12 runs · up to 8 a day · 1 stopped early");
    expect(agentLine(1, null, 0, true, t)).toBe("1 run · no cap on runs a day · no price list");
    expect(segmentWords(row("2026-12-29", "tick", 0.004, 4, { capped: 1 }), "Dec 29", t)).toBe("Dec 29 · Tick · $0.004 · 4 runs · 1 stopped early");
    expect(segmentWords(row("2026-12-29", "bull", 0, 2, { unpriced: 2 }), "Dec 29", t)).toBe("Dec 29 · Bull · no price list · 2 runs");
  });
});
