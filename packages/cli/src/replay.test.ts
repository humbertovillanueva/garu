import { afterEach, describe, expect, it } from "vitest";
import { parseGarufile, type Envelope } from "@garu/kernel";
import { setLocale } from "./i18n.js";
import { replayLines } from "./replay.js";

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
  it("speaks Spanish", () => {
    setLocale("es");
    expect(replayLines(log, rules(`  - tool: "gmail.*"\n    action: allow\n`))[0]).toBe("De 2 llamadas, 1 iría de otra manera con las reglas de hoy:");
  });
});
