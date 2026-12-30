import { describe, expect, it } from "vitest";
import { shortcuts } from "./shortcuts";

const agent = (name: string, cron: string | null = null, configured = true) => ({ name, cron, configured });
const names = (xs: { name: string }[]) => xs.map((x) => x.name);

describe("shortcuts", () => {
  it("three agents: all shown, nothing behind", () => {
    const r = shortcuts([agent("atlas"), agent("bea", "0 8 * * 1-5"), agent("nook")], []);
    expect(names(r.shown)).toEqual(["bea", "atlas", "nook"]);
    expect(r.overflow).toEqual([]);
  });
  it("five agents: all shown, nothing behind", () => {
    const r = shortcuts([agent("atlas"), agent("bea", "0 8 * * *"), agent("bull", "0 16 * * *"), agent("nook"), agent("pip")], []);
    expect(names(r.shown)).toEqual(["bea", "bull", "atlas", "nook", "pip"]);
    expect(r.overflow).toEqual([]);
  });
  it("ten agents, no pins: the scheduled ones first, five shown, five behind", () => {
    const all = [agent("atlas"), agent("bea", "0 8 * * 1-5"), agent("bull", "0 16 * * 1-5"), agent("nook"), agent("nudge", "0 21 * * *"), agent("pip"), agent("rook", "0 8 * * 1"), agent("tick", "0 */6 * * *"), agent("tomay", "0 7 * * 1-5"), agent("vault")];
    const r = shortcuts(all, []);
    expect(names(r.shown)).toEqual(["bea", "bull", "nudge", "rook", "tick"]);
    expect(names(r.overflow)).toEqual(["tomay", "atlas", "nook", "pip", "vault"]);
    expect(r.shown.length + r.overflow.length).toBe(10);
  });
  it("pins lead, in the order they were pinned, then the scheduled, with no duplicates", () => {
    const all = [agent("atlas"), agent("bea", "0 8 * * 1-5"), agent("bull", "0 16 * * 1-5"), agent("nook"), agent("nudge", "0 21 * * *"), agent("pip"), agent("rook", "0 8 * * 1")];
    const r = shortcuts(all, ["vault", "pip", "bea"]); // vault is gone: skipped
    expect(names(r.shown)).toEqual(["pip", "bea", "bull", "nudge", "rook"]);
    expect(names(r.overflow)).toEqual(["atlas", "nook"]);
  });
  it("more pins than places: the extra pins lead the overflow", () => {
    const all = ["a", "b", "c", "d", "e", "f", "g", "h"].map((n) => agent(n, n === "h" ? "0 8 * * *" : null));
    const r = shortcuts(all, ["g", "f", "e", "d", "c", "b", "a"]);
    expect(names(r.shown)).toEqual(["g", "f", "e", "d", "c"]);
    expect(names(r.overflow)).toEqual(["b", "a", "h"]);
  });
  it("an unconfigured agent with a schedule in its history is not a scheduled one", () => {
    const r = shortcuts([agent("old", "0 8 * * *", false), agent("bea", "0 8 * * *"), agent("nook")], []);
    expect(names(r.shown)).toEqual(["bea", "old", "nook"]);
  });
  it("a second cron list counts as a schedule", () => {
    const r = shortcuts([agent("atlas"), { name: "nudge", cron: null, crons: ["0 21 * * *", "0 23 * * *"], configured: true }], []);
    expect(names(r.shown)).toEqual(["nudge", "atlas"]);
  });
});
