import { describe, expect, it } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { claimParked, listParked, listResuming, parkedPath, removeParked, resumingPath, unclaimParked, writeParked, type ParkedRun } from "./park.js";

const parked = (root: string, runId = "20261231-120000-abcdef01"): ParkedRun => ({
  version: 1, runId, agent: "bea", trigger: "cron:0 8 * * 1-5", parkedAt: "2026-12-31T12:00:00.000Z", turn: 2, costUsd: 0.001,
  messages: [], step: [], sent: { calls: 0, writes: 0 },
} as unknown as ParkedRun);

describe("claiming a parked run", () => {
  it("of two control rooms only one gets the run: the claim renames the file in one step", () => {
    const root = mkdtempSync(join(tmpdir(), "park-"));
    writeParked(root, parked(root));
    expect(listParked(root)).toHaveLength(1);
    const first = claimParked(root, "bea", "20261231-120000-abcdef01");
    expect(first?.runId).toBe("20261231-120000-abcdef01");
    expect(existsSync(resumingPath(root, "bea", "20261231-120000-abcdef01"))).toBe(true);
    // the other control room, a moment later: nothing to resume
    expect(claimParked(root, "bea", "20261231-120000-abcdef01")).toBeNull();
    expect(listParked(root)).toHaveLength(0);
    // the run starts: the state file goes, under its claimed name
    removeParked(root, "bea", "20261231-120000-abcdef01");
    expect(listResuming(root)).toHaveLength(0);
  });

  it("a claim that could not be used is given back, and one cut off is listed but never started again on its own", () => {
    const root = mkdtempSync(join(tmpdir(), "park-"));
    writeParked(root, parked(root));
    claimParked(root, "bea", "20261231-120000-abcdef01");
    unclaimParked(root, "bea", "20261231-120000-abcdef01");
    expect(existsSync(parkedPath(root, "bea", "20261231-120000-abcdef01"))).toBe(true);
    expect(listParked(root)).toHaveLength(1);
    // a control room that died between the claim and the start leaves the claimed file behind
    claimParked(root, "bea", "20261231-120000-abcdef01");
    expect(listParked(root)).toHaveLength(0);
    expect(listResuming(root)).toEqual([{ agent: "bea", runId: "20261231-120000-abcdef01" }]);
  });

  it("a claimed file that cannot be read is left where it is and reported", () => {
    const root = mkdtempSync(join(tmpdir(), "park-"));
    const dir = join(root, "bea"); mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, "20261231-120000-abcdef02.parked.json"), "not json");
    expect(listParked(root)).toHaveLength(0);
    expect(claimParked(root, "bea", "20261231-120000-abcdef02")).toBeNull();
    expect(listResuming(root)).toEqual([{ agent: "bea", runId: "20261231-120000-abcdef02" }]);
  });
});
