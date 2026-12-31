import { describe, expect, it } from "vitest";
import { elsewhere, needsSeconds, secondsClock, zoneWords, momentIn, wallClock, momentWords, knownZone } from "./zone";

describe("zoneWords", () => {
  it("names the city", () => {
    expect(zoneWords("America/Denver")).toBe("Denver");
    expect(zoneWords("America/Argentina/Buenos_Aires")).toBe("Buenos Aires");
    expect(zoneWords("UTC")).toBe("UTC");
  });
});

describe("elsewhere", () => {
  it("is true only when both zones are known and differ", () => {
    expect(elsewhere("America/New_York", "America/Denver")).toBe(true);
    expect(elsewhere("America/Denver", "America/Denver")).toBe(false);
    expect(elsewhere("America/Denver", "")).toBe(false);
  });
});

describe("needsSeconds", () => {
  it("only a six-field schedule firing off the minute", () => {
    expect(needsSeconds(["30 * * * * *"])).toBe(true);
    expect(needsSeconds(["0 0 8 * * *"])).toBe(false);
    expect(needsSeconds(["0 8 * * *", "0 23 * * *"])).toBe(false);
    expect(needsSeconds(["0 8 * * *", "15 */5 * * * *"])).toBe(true);
    expect(needsSeconds([""])).toBe(false);
    // Six words that are not a schedule do not count.
    expect(needsSeconds(["30 * * * * x"])).toBe(false);
  });
});

describe("secondsClock", () => {
  it("tells two runs in the same minute apart", () => {
    const a = new Date("2026-12-30T04:30:30Z"), b = new Date("2026-12-30T04:31:30Z"), c = new Date("2026-12-30T04:30:00Z");
    const [la, lb, lc] = [a, b, c].map((d) => secondsClock(d, "en-US"));
    expect(la).not.toBe(lb);
    expect(la).not.toBe(lc);
    expect(la).toMatch(/:30:30/);
    // Without seconds the two inside the minute would read the same.
    expect(a.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })).toBe(c.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }));
  });
});

describe("a moment on the scheduler's clock", () => {
  it("places tomorrow at 9 across the turn of the year, on the zone's calendar", () => {
    // 8 PM in Denver on New Year's Eve: tomorrow is January 1 of the next year, in Denver, whatever this test's own zone is
    const now = new Date("2027-01-01T03:00:00Z"); // = 2026-12-31 20:00 in Denver
    const at = momentIn("tomorrow", "09:00", "America/Denver", now);
    expect(wallClock(at, "America/Denver")).toEqual({ year: 2027, month: 1, day: 1, hour: 9, minute: 0 });
    expect(at.toISOString()).toBe("2027-01-01T16:00:00.000Z");
    // the same instant, read in Madrid, is already the evening: the viewer sees their own clock, the Routine fires on Denver's
    expect(wallClock(at, "Europe/Madrid")).toEqual({ year: 2027, month: 1, day: 1, hour: 17, minute: 0 });
  });
  it("today at 5 PM is a different instant for a scheduler in Denver and one in Madrid", () => {
    const now = new Date("2026-12-31T12:00:00Z");
    const denver = momentIn("today", "17:00", "America/Denver", now), madrid = momentIn("today", "17:00", "Europe/Madrid", now);
    expect(denver.toISOString()).toBe("2027-01-01T00:00:00.000Z");
    expect(madrid.toISOString()).toBe("2026-12-31T16:00:00.000Z");
    expect(denver.getTime() - madrid.getTime()).toBe(8 * 3_600_000);
  });
  it("'today' follows the zone's calendar, not UTC's", () => {
    // 11 PM in Denver is already tomorrow in UTC; "today at 23:30" must still be the Denver day
    const now = new Date("2026-07-02T05:00:00Z"); // 2026-07-01 23:00 MDT
    expect(wallClock(momentIn("today", "23:30", "America/Denver", now), "America/Denver")).toEqual({ year: 2026, month: 7, day: 1, hour: 23, minute: 30 });
    expect(wallClock(momentIn("tomorrow", "00:15", "America/Denver", now), "America/Denver")).toEqual({ year: 2026, month: 7, day: 2, hour: 0, minute: 15 });
  });
  it("keeps the hour named across a daylight-saving edge", () => {
    // Denver springs forward at 2 AM on 2026-03-08: 9 AM that day is MDT (UTC-6), not MST
    const now = new Date("2026-03-08T01:00:00Z"); // 2026-03-07 18:00 MST
    const at = momentIn("tomorrow", "09:00", "America/Denver", now);
    expect(wallClock(at, "America/Denver")).toEqual({ year: 2026, month: 3, day: 8, hour: 9, minute: 0 });
    expect(at.toISOString()).toBe("2026-03-08T15:00:00.000Z");
    // and falls back on 2026-11-01: 9 AM that day is MST again (UTC-7)
    const fall = momentIn("tomorrow", "09:00", "America/Denver", new Date("2026-11-01T01:00:00Z"));
    expect(fall.toISOString()).toBe("2026-11-01T16:00:00.000Z");
  });
  it("says the whole date and time on the zone's clock, and knows a zone from a typo", () => {
    const at = new Date("2027-01-01T16:00:00.000Z");
    expect(momentWords(at, "America/Denver", "en-US")).toBe("Fri, Jan 1, 9:00 AM");
    expect(momentWords(at, "Europe/Madrid", "en-US")).toBe("Fri, Jan 1, 5:00 PM");
    expect(momentWords(at, "America/Denver", "es")).toMatch(/vie/);
    expect(knownZone("America/Denver")).toBe(true);
    expect(knownZone("")).toBe(false);
    expect(knownZone("Mars/Olympus")).toBe(false);
  });
});
