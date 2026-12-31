import { describe, expect, it } from "vitest";
import { mkdtempSync, chmodSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseGarufile } from "./garufile.js";
import { runAgent } from "./agent.js";
import { Memory } from "./memory.js";
import { FakeProvider } from "./providers/fake.js";
import { readRun } from "./recorder.js";

/**
 * A watcher ("what changed in my repo since last time") has no memory of its last run unless its notebook keeps it.
 * This is the persistence the New Agent page promises for the two watcher templates: a run that writes a baseline
 * note sees it in the next run's prompt; a run whose note was declined, or failed, leaves nothing to compare with,
 * and the record says which.
 */
const watcher = (remember: "allow" | "ask") => parseGarufile(`
name: sage
model: fake/any
prompt: watch the repo and say what changed since your last note
maxTurns: 4
memory: true
policy:
  - tool: garu.remember
    action: ${remember}
    reason: a note in its memory
  - tool: garu.forget
    action: allow
  - tool: "*"
    action: block
`);
const note = (text: string) => ({ stopReason: "tool_use" as const, content: [{ type: "tool_use" as const, id: "n1", name: "garu__remember", input: { note: text } }] });
const done = { stopReason: "end_turn" as const, content: [{ type: "text" as const, text: "noted" }] };

describe("a watcher's baseline between two runs", () => {
  it("the first run's note is in the second run's prompt, so the second can compare", async () => {
    const logRoot = mkdtempSync(join(tmpdir(), "garu-"));
    const memory = new Memory(join(logRoot, "memory"));
    const g = watcher("allow");
    const p1 = new FakeProvider([note("baseline 2026-12-31: 12 open issues, 3 pull requests, last commit abc123"), done]);
    const r1 = await runAgent({ garufile: g, logRoot, memory, provider: p1, approver: async () => ({ approved: false, by: "t" }) });
    expect(r1.status).toBe("ok");
    expect(p1.calls[0]!.system).not.toContain("baseline 2026-12-31");
    const p2 = new FakeProvider([done]);
    await runAgent({ garufile: g, logRoot, memory, provider: p2, approver: async () => ({ approved: false, by: "t" }) });
    expect(p2.calls[0]!.system).toContain("baseline 2026-12-31: 12 open issues, 3 pull requests, last commit abc123");
  });

  it("a declined note persists nothing, and the record says it was declined", async () => {
    const logRoot = mkdtempSync(join(tmpdir(), "garu-"));
    const memory = new Memory(join(logRoot, "memory"));
    const g = watcher("ask");
    const p1 = new FakeProvider([note("baseline: 12 issues"), done]);
    const r1 = await runAgent({ garufile: g, logRoot, memory, provider: p1, approver: async () => ({ approved: false, by: "owner" }) });
    expect(r1.status).toBe("ok");
    expect(memory.read("sage")).toEqual([]);
    const events = readRun(r1.logPath).map((e) => e.event.type);
    expect(events).toContain("approval.resolved");
    const resolved = readRun(r1.logPath).find((e) => e.event.type === "approval.resolved")!.event as { approved: boolean };
    expect(resolved.approved).toBe(false);
    const p2 = new FakeProvider([done]);
    await runAgent({ garufile: g, logRoot, memory, provider: p2, approver: async () => ({ approved: false, by: "t" }) });
    expect(p2.calls[0]!.system).not.toContain("baseline");
  });

  it("a note that fails to write persists nothing, the tool result says so, and the run goes on", async () => {
    const logRoot = mkdtempSync(join(tmpdir(), "garu-"));
    const dir = join(logRoot, "memory");
    const memory = new Memory(dir);
    // the notebook's folder is a file, so the write cannot land
    writeFileSync(dir, "not a folder");
    const g = watcher("allow");
    const p1 = new FakeProvider([note("baseline: 12 issues"), done]);
    const r1 = await runAgent({ garufile: g, logRoot, memory, provider: p1, approver: async () => ({ approved: false, by: "t" }) });
    expect(r1.status).toBe("ok");
    const result = p1.calls[1]!.messages.at(-1)!.content as { type: string; isError?: boolean; content: string }[];
    expect(result[0]!.isError).toBe(true);
    expect(result[0]!.content).toMatch(/^ERROR/);
    const results = readRun(r1.logPath).filter((e) => e.event.type === "tool.result").map((e) => e.event as { ok?: boolean; error?: string });
    expect(results.some((r) => r.ok === false || r.error)).toBe(true);
    chmodSync(dir, 0o644);
  });
});
