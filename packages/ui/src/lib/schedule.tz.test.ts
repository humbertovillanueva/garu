// A phone away from home: the viewer's clock is New York's, the scheduler's is Denver's. The preview must name the
// same instants the scheduler will fire at, whatever zone the page is read in.
process.env["TZ"] = "America/New_York";
import { describe, expect, it } from "vitest";
import { Cron } from "croner";
import { nextFires } from "./cron";
import { nextAcross, schedulePlan } from "./schedule";

const DENVER = "America/Denver";
const NUDGE = ["0 21 * * *", "0 23 * * *"];
// Dec 29, 10:30 PM in Denver; already Dec 30, 12:30 AM in New York.
const at = new Date("2026-12-30T05:30:00Z");
const iso = (d: Date | null | undefined) => d?.toISOString() ?? null;

describe("the scheduler's zone, read from New York", () => {
  it("both schedules active: the next run is tonight's 11 PM Denver, 1 AM in New York", () => {
    expect(iso(nextAcross(NUDGE, 1, at, DENVER)[0])).toBe("2026-12-30T06:00:00.000Z");
    expect(new Date(iso(nextAcross(NUDGE, 1, at, DENVER)[0])!).getHours()).toBe(1);
  });
  it("8 AM in place of 9 PM, 11 PM kept: still tonight's 11 PM Denver", () => {
    const p = schedulePlan(NUDGE, "0 8 * * *", at, DENVER);
    if (p.kind !== "replace") throw new Error(p.kind);
    expect(iso(p.next)).toBe("2026-12-30T06:00:00.000Z");
    expect(iso(p.nextOfThis)).toBe("2026-12-30T15:00:00.000Z"); // 8 AM Denver = 10 AM New York
  });
  it("the first schedule removed: the kept 11 PM Denver", () => {
    const p = schedulePlan(NUDGE, "", at, DENVER);
    if (p.kind !== "remove") throw new Error(p.kind);
    expect(iso(p.next)).toBe("2026-12-30T06:00:00.000Z");
  });
  it("without the zone the page would read the pattern on its own clock, which is the bug", () => {
    expect(iso(nextAcross(NUDGE, 1, at)[0])).not.toBe("2026-12-30T06:00:00.000Z");
  });
  it("agrees with croner in the scheduler's zone on every date, for every shape", () => {
    for (const cron of ["0 21 * * *", "0 8 * * 1", "0 8 15 * *", "30 * * * * *", "*/15 9-17 * * 1-5"]) {
      const j = new Cron(cron, { paused: true, timezone: DENVER });
      expect(nextFires(cron, 3, at, DENVER).map((d) => d.toISOString()), cron).toEqual(j.nextRuns(3, at).map((d) => d.toISOString()));
      j.stop();
    }
  });
  it("across the spring change in Denver: 9 PM stays 9 PM Denver, one hour earlier in UTC", () => {
    // Saturday March 13, 2027, 10 PM MST; Denver springs forward at 2 AM on the 14th.
    const before = new Date("2027-03-14T05:00:00Z");
    expect(iso(nextFires("0 21 * * *", 1, before, DENVER)[0])).toBe("2027-03-15T03:00:00.000Z"); // 9 PM MDT
    // 11 PM MST still fires that night (an hour before the change), then 9 PM MDT the next evening.
    const night = nextAcross(NUDGE, 2, before, DENVER).map(iso);
    expect(night).toEqual(["2027-03-14T06:00:00.000Z", "2027-03-15T03:00:00.000Z"]);
  });
});
