import { describe, expect, it } from "vitest";
import { foldRuns, quietRun } from "./runs";

const run = (agent: string, summary: string | null, o: Partial<{ status: string; ask: number; block: number; blocked: string[]; offline: boolean }> = {}) =>
  ({ agent, status: o.status ?? "ok", summary, toolCalls: { ask: o.ask ?? 0, block: o.block ?? 0 }, blocked: o.blocked, offline: o.offline });

describe("foldRuns", () => {
  it("folds an agent's same quiet result into one group where its newest run is, other agents between or not", () => {
    const runs = [run("tick", "Nothing new: 2 files."), run("pip", "Summarised the notes."), run("tick", "Nothing new: 2 files."), run("tomay", "3 meetings."), run("tick", "Nothing new: 2 files.")];
    const groups = foldRuns(runs);
    expect(groups.map((g) => g.map((r) => r.agent).join("+"))).toEqual(["tick+tick+tick", "pip", "tomay"]);
    expect(groups[0]![0]).toBe(runs[0]);
  });
  it("keeps apart what happened: an ask, a block, an error, no network, other words", () => {
    const runs = [run("tick", "Nothing new."), run("tick", "Nothing new.", { ask: 1 }), run("tick", "Nothing new.", { status: "error" }), run("tick", "Nothing new.", { blocked: ["fs.write_file"] }), run("tick", "Nothing new.", { offline: true }), run("tick", "Two new files."), run("tick", "Nothing new.")];
    expect(foldRuns(runs).map((g) => g.length)).toEqual([2, 1, 1, 1, 1, 1]);
  });
  it("a result with no words folds with the same", () => {
    expect(foldRuns([run("tick", null), run("tick", ""), run("tick", null)]).map((g) => g.length)).toEqual([3]);
  });
  it("quietRun", () => {
    expect(quietRun(run("a", "x"))).toBe(true);
    expect(quietRun(run("a", "x", { block: 1 }))).toBe(false);
    expect(quietRun(run("a", "x", { status: "running" }))).toBe(false);
  });
});
