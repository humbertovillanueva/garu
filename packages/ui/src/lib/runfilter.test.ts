import { describe, expect, it } from "vitest";
import { runState, stateOf } from "./runfilter";

const run = (status: string, extra: Partial<{ offline: boolean; unconfirmed: unknown[]; block: number }> = {}) => ({ runId: "r", status, offline: extra.offline, unconfirmed: extra.unconfirmed, toolCalls: { block: extra.block ?? 0 } });
const none = new Set<string>();

describe("runState", () => {
  it("a clean finished run is ok", () => {
    expect(runState(run("ok"), none)).toBe("ok");
  });
  it("a stop, a refused call or an unconfirmed delivery needs attention", () => {
    expect(runState(run("error"), none)).toBe("attention");
    expect(runState(run("blocked"), none)).toBe("attention");
    expect(runState(run("budget_exceeded"), none)).toBe("attention");
    expect(runState(run("max_turns"), none)).toBe("attention");
    expect(runState(run("ok", { block: 1 }), none)).toBe("attention");
    expect(runState(run("ok", { unconfirmed: [{ tool: "web.post_message", kind: "error" }] }), none)).toBe("attention");
  });
  it("waiting on you means a decision of yours is outstanding for that run, not just that it runs", () => {
    expect(runState(run("parked"), none)).toBe("waiting");
    expect(runState(run("running"), new Set(["r"]))).toBe("waiting");
    expect(runState(run("running"), none)).toBe("running");
    expect(runState(run("running"), new Set(["other"]))).toBe("running");
  });
  it("no network, a busy model or a run cut off never got to work: unavailable, not attention", () => {
    expect(runState(run("error", { offline: true }), none)).toBe("unavailable");
    expect(runState(run("ok", { offline: true }), none)).toBe("unavailable");
    expect(runState(run("interrupted"), none)).toBe("unavailable");
  });
  it("an approved call cut off before its result is attention, not couldn't run: the summary the store gives such a run", () => {
    // What summarizeRun returns for run.start → ask → approval.resolved → nothing more, read hours later (store.test.ts).
    const interruptedAfterApproval = { runId: "r", status: "interrupted", toolCalls: { block: 0 }, unconfirmed: [{ tool: "web.post_message", kind: "missing" }] };
    expect(runState(interruptedAfterApproval, none)).toBe("attention");
    // The same with the network gone: still a delivery to account for.
    expect(runState(run("error", { offline: true, unconfirmed: [{ tool: "web.post_message", kind: "error" }] }), none)).toBe("attention");
    // A decision still open wins over both.
    expect(runState(interruptedAfterApproval, new Set(["r"]))).toBe("waiting");
  });
  it("the address names a state or nothing", () => {
    expect(stateOf("attention")).toBe("attention");
    expect(stateOf("unavailable")).toBe("unavailable");
    expect(stateOf("running")).toBe("");
    expect(stateOf(undefined)).toBe("");
    expect(stateOf("x")).toBe("");
  });
});
