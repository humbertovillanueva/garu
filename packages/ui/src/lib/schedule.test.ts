// The times here are local; the suite pins the zone so "between 9 PM and 11 PM" means the same on every machine.
process.env["TZ"] = "America/Denver";
import { describe, expect, it } from "vitest";
import { Cron } from "croner";
import { nextAcross, schedulePlan } from "./schedule";

// Nudge's file: every evening at nine, and again at eleven. The clock reads half past nine.
const NUDGE = ["0 21 * * *", "0 23 * * *"];
const at = new Date(2026, 11, 29, 21, 30);
const stamp = (d: Date | null | undefined) => (d ? d.toString().slice(0, 21) : null);

describe("nextAcross", () => {
  it("takes the soonest of several schedules, in order", () => {
    expect(nextAcross(NUDGE, 3, at).map(stamp)).toEqual(["Tue Dec 29 2026 23:00", "Wed Dec 30 2026 21:00", "Wed Dec 30 2026 23:00"]);
  });
  it("skips a schedule that does not parse", () => {
    expect(nextAcross(["99 99 * * *", "0 23 * * *"], 1, at).map(stamp)).toEqual(["Tue Dec 29 2026 23:00"]);
  });
});

describe("nextAcross", () => {
  it("agrees with the scheduler's library on Nudge's next run, before and after the first schedule goes", () => {
    const byScheduler = (crons: string[]) => Math.min(...crons.map((c) => new Cron(c).nextRun(at)!.getTime()));
    expect(nextAcross(NUDGE, 1, at)[0]!.getTime()).toBe(byScheduler(NUDGE));
    expect(nextAcross(["0 23 * * *"], 1, at)[0]!.getTime()).toBe(byScheduler(["0 23 * * *"]));
    expect(nextAcross(["0 8 * * *", "0 23 * * *"], 1, at)[0]!.getTime()).toBe(byScheduler(["0 8 * * *", "0 23 * * *"]));
  });
});

describe("schedulePlan", () => {
  it("an empty draft on a two-schedule file removes the first and keeps the 11 PM run tonight", () => {
    const p = schedulePlan(NUDGE, "", at);
    expect(p.kind).toBe("remove");
    if (p.kind !== "remove") return;
    expect(p.keep).toEqual(["0 23 * * *"]);
    expect(stamp(p.next)).toBe("Tue Dec 29 2026 23:00");
  });
  it("an empty draft on a one-schedule file means only when asked", () => {
    expect(schedulePlan(["0 8 * * 1-5"], "", at)).toEqual({ kind: "manual" });
    // No schedule and no draft: nothing to remove, nothing changes.
    expect(schedulePlan([], "  ", at)).toEqual({ kind: "same", next: null });
  });
  it("8 AM in place of 9 PM: the next run is still tonight's 11 PM, the new schedule's own first run tomorrow", () => {
    const p = schedulePlan(NUDGE, "0 8 * * *", at);
    expect(p.kind).toBe("replace");
    if (p.kind !== "replace") return;
    expect(p.keep).toEqual(["0 23 * * *"]);
    expect(stamp(p.next)).toBe("Tue Dec 29 2026 23:00");
    expect(stamp(p.nextOfThis)).toBe("Wed Dec 30 2026 08:00");
  });
  it("the same first schedule changes nothing; the next run is the file's soonest", () => {
    const p = schedulePlan(NUDGE, " 0 21 * * * ", at);
    expect(p.kind).toBe("same");
    if (p.kind !== "same") return;
    expect(stamp(p.next)).toBe("Tue Dec 29 2026 23:00");
  });
  it("a file without a schedule getting one: nothing kept, the next run is the draft's", () => {
    const p = schedulePlan([], "0 8 * * *", at);
    expect(p).toMatchObject({ kind: "replace", keep: [] });
    if (p.kind !== "replace") return;
    expect(stamp(p.next)).toBe("Wed Dec 30 2026 08:00");
    expect(stamp(p.nextOfThis)).toBe("Wed Dec 30 2026 08:00");
  });
  it("a draft that does not parse is invalid, never a replacement with the kept schedule's time", () => {
    expect(schedulePlan(NUDGE, "0 8", at)).toEqual({ kind: "invalid", cron: "0 8" });
    expect(schedulePlan(NUDGE, "99 99 * * *", at)).toEqual({ kind: "invalid", cron: "99 99 * * *" });
    expect(schedulePlan([], "0 8", at)).toEqual({ kind: "invalid", cron: "0 8" });
  });
  // The same instants as the New York file asserts, read on the scheduler's own clock: the control.
  it("read in Denver itself, the next run is the same instant", () => {
    const late = new Date("2026-12-30T05:30:00Z");
    expect(nextAcross(NUDGE, 1, late, "America/Denver")[0]!.toISOString()).toBe("2026-12-30T06:00:00.000Z");
    expect(nextAcross(NUDGE, 1, late)[0]!.toISOString()).toBe("2026-12-30T06:00:00.000Z");
    const p = schedulePlan(NUDGE, "0 8 * * *", late, "America/Denver");
    if (p.kind !== "replace") throw new Error(p.kind);
    expect(p.next!.toISOString()).toBe("2026-12-30T06:00:00.000Z");
    const r = schedulePlan(NUDGE, "", late, "America/Denver");
    if (r.kind !== "remove") throw new Error(r.kind);
    expect(r.next!.toISOString()).toBe("2026-12-30T06:00:00.000Z");
  });
  it("across the spring change, read at home: 9 PM stays 9 PM", () => {
    const before = new Date("2027-03-14T05:00:00Z");
    // 11 PM MST that night, then 9 PM MDT the next evening: the same two instants with and without the zone named.
    expect(nextAcross(NUDGE, 2, before).map((d) => d.toISOString())).toEqual(["2027-03-14T06:00:00.000Z", "2027-03-15T03:00:00.000Z"]);
    expect(nextAcross(NUDGE, 2, before, "America/Denver").map((d) => d.toISOString())).toEqual(["2027-03-14T06:00:00.000Z", "2027-03-15T03:00:00.000Z"]);
  });
  it("after 11 PM the kept schedule's next run is tomorrow evening", () => {
    const late = new Date(2026, 11, 29, 23, 30);
    const p = schedulePlan(NUDGE, "0 8 * * *", late);
    if (p.kind !== "replace") throw new Error(p.kind);
    expect(stamp(p.next)).toBe("Wed Dec 30 2026 08:00");
  });
});
