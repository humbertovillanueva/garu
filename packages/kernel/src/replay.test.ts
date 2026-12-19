import { describe, expect, it } from "vitest";
import { parseGarufile } from "./garufile.js";
import type { Envelope } from "./recorder.js";
import { replayRun } from "./replay.js";

const ev = (event: Envelope["event"], seq = 0): Envelope => ({ seq, ts: "2026-12-14T15:00:00.000Z", runId: "r", agent: "bea", event });
const req = (id: string, server: string, tool: string, args: Record<string, unknown> = {}): Envelope => ev({ type: "tool.request", callId: id, request: { server, tool, args } });
const dec = (id: string, action: "allow" | "ask" | "block"): Envelope => ev({ type: "policy.decision", callId: id, decision: { action, ruleIndex: 0, matched: "x", reason: "r" } });

const rules = (policy: string) => parseGarufile(`name: bea\nmodel: fake/any\nprompt: p\ntools:\n  - name: gmail\n    command: node\n    args: ["-e", "0"]\npolicy:\n${policy}`).policy;

describe("replayRun", () => {
  const log = [
    ev({ type: "run.start", agent: "bea", model: "m", trigger: "cron" }),
    req("a", "gmail", "search_threads"), dec("a", "allow"),
    req("b", "gmail", "create_draft", { to: "lena@example.com" }), dec("b", "ask"),
    req("c", "gmail", "create_draft", { to: "no-reply@example.com" }), dec("c", "ask"),
    req("d", "gmail", "send"), dec("d", "block"),
    req("e", "gmail", "list_labels"),
    ev({ type: "run.end", status: "ok" }),
  ];

  it("says which calls today's rules would decide another way, and with which rule", () => {
    const r = replayRun(log, rules(`  - tool: "gmail.search_*"\n    action: allow\n  - tool: gmail.create_draft\n    action: block\n    when:\n      to: { matches: "no-reply" }\n  - tool: gmail.create_draft\n    action: allow\n  - tool: "*"\n    action: block\n`));
    expect(r.calls).toBe(5);
    expect(r.changed.map((c) => [c.tool, c.was, c.now.action, c.now.ruleIndex])).toEqual([
      ["gmail.create_draft", "ask", "allow", 2],
      ["gmail.create_draft", "ask", "block", 1],
      ["gmail.list_labels", null, "block", 3],
    ]);
    expect(r.changed[0]!.args).toEqual({ to: "lena@example.com" });
  });

  it("is empty when the rules would do the same with every call; a call the log never decided always counts", () => {
    const decided = log.filter((e) => !("callId" in e.event && e.event.callId === "e"));
    const r = replayRun(decided, rules(`  - tool: "gmail.search_*"\n    action: allow\n  - tool: gmail.create_draft\n    action: ask\n  - tool: gmail.list_labels\n    action: ask\n  - tool: "*"\n    action: block\n`));
    expect(r).toEqual({ calls: 4, changed: [] });
    expect(replayRun(log, rules(`  - tool: "*"\n    action: block\n`)).changed.map((c) => [c.tool, c.was])).toContainEqual(["gmail.list_labels", null]);
  });

  it("a run with no calls has nothing to compare", () => {
    expect(replayRun([ev({ type: "run.start", agent: "bea", model: "m", trigger: "manual" })], [])).toEqual({ calls: 0, changed: [] });
  });
});
