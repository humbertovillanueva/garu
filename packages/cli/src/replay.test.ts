import { afterEach, describe, expect, it } from "vitest";
import { parseGarufile, type Envelope } from "@garu/kernel";
import { setLocale } from "./i18n.js";
import { acrossLine, replayAcross, replayLines } from "./replay.js";

const ev = (event: Envelope["event"]): Envelope => ({ seq: 0, ts: "2026-12-14T15:00:00.000Z", runId: "r", agent: "bea", event });
const req = (id: string, tool: string, args: Record<string, unknown> = {}): Envelope => ev({ type: "tool.request", callId: id, request: { server: "gmail", tool, args } });
const dec = (id: string, action: "allow" | "ask" | "block"): Envelope => ev({ type: "policy.decision", callId: id, decision: { action, ruleIndex: 0, matched: "x", reason: "r" } });
const rules = (policy: string) => parseGarufile(`name: bea\nmodel: fake/any\nprompt: p\ntools:\n  - name: gmail\n    command: node\n    args: ["-e", "0"]\npolicy:\n${policy}`).policy;
const log = [req("a", "search_threads"), dec("a", "allow"), req("b", "create_draft", { to: "lena@example.com" }), dec("b", "ask")];

describe("garu replay", () => {
  afterEach(() => setLocale("en"));
  it("says what would change, with the rule, or that nothing would", () => {
    expect(replayLines(log, rules(`  - tool: "gmail.*"\n    action: allow\n`))).toEqual([
      "Of 2 calls, 1 would go another way with today's rules:",
      '? → ✔  gmail.create_draft {"to":"lena@example.com"}: asked you, would go through (rule 1 (gmail.*))',
    ]);
    expect(replayLines(log, rules(`  - tool: "gmail.search_*"\n    action: allow\n  - tool: gmail.create_draft\n    action: ask\n`))).toEqual(["Today's rules would do the same with all 2 calls."]);
    expect(replayLines(log, [])[1]).toContain("no rule matches");
    expect(replayLines([], [])).toEqual(["This run made no calls, so there is nothing to compare."]);
  });
  it("sums up every run of an agent for --all", () => {
    const open = rules(`  - tool: "gmail.*"\n    action: allow\n`);
    const a = replayAcross([{ runId: "r1", events: log }, { runId: "r2", events: log.slice(0, 2) }, { runId: "r3", events: [] }], open);
    expect(a).toMatchObject({ runs: 3, calls: 3 });
    expect(a.changed.map((c) => c.runId)).toEqual(["r1"]);
    expect(acrossLine(a)).toBe("Across 3 runs and 3 calls, 1 would go another way with today's rules.");
    expect(acrossLine(replayAcross([{ runId: "r2", events: log.slice(0, 2) }], open))).toBe("Across 1 runs and 1 calls, today's rules would do the same with every one.");
    expect(acrossLine(replayAcross([{ runId: "r3", events: [] }], open))).toBe("No calls in 1 runs, so there is nothing to compare.");
  });

  it("speaks Spanish", () => {
    setLocale("es");
    expect(replayLines(log, rules(`  - tool: "gmail.*"\n    action: allow\n`))[0]).toBe("De 2 llamadas, 1 iría de otra manera con las reglas de hoy:");
  });
});
