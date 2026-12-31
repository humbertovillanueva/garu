import { describe, expect, it } from "vitest";
import { elsewhere, needsSeconds, secondsClock, zoneWords, momentIn, wallClock, momentWords, knownZone, instantIn, parseLocal, dayIn, lastDays } from "./zone";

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
  it("an hour the clock skips lands an hour later, as the clock itself does", () => {
    // Denver has no 2:30 AM on 2026-03-08: the clock jumps from 2:00 to 3:00, so 2:30 lands on 3:30 MDT (09:30Z), never 1:30 MST
    const at = momentIn("tomorrow", "02:30", "America/Denver", new Date("2026-03-08T01:00:00Z"));
    expect(at.toISOString()).toBe("2026-03-08T09:30:00.000Z");
    expect(wallClock(at, "America/Denver")).toEqual({ year: 2026, month: 3, day: 8, hour: 3, minute: 30 });
    // the same through a full wall clock, and in a zone off the hour
    expect(instantIn({ year: 2027, month: 3, day: 14, hour: 2, minute: 30 }, "America/Denver").toISOString()).toBe("2027-03-14T09:30:00.000Z");
    expect(instantIn({ year: 2026, month: 6, day: 15, hour: 9, minute: 0 }, "Asia/Kolkata").toISOString()).toBe("2026-06-15T03:30:00.000Z");
    expect(instantIn({ year: 2026, month: 6, day: 15, hour: 9, minute: 0 }, "Asia/Kathmandu").toISOString()).toBe("2026-06-15T03:15:00.000Z");
  });
  it("files an instant under the scheduler's calendar day, whichever zone the reader is in", () => {
    // 11:30 PM in Denver on Dec 24 is already Dec 25 in New York; the run belongs to Denver's Dec 24
    const late = "2026-12-25T06:30:00Z"; // 23:30 MST
    expect(dayIn(late, "America/Denver")).toBe("2026-12-24");
    expect(dayIn(late, "America/New_York")).toBe("2026-12-25");
    // 12:30 AM in Denver on Jan 1 is still Dec 31 in Los Angeles; the month boundary follows the scheduler
    expect(dayIn("2027-01-01T07:30:00Z", "America/Denver")).toBe("2027-01-01");
    expect(dayIn("2027-01-01T07:30:00Z", "America/Los_Angeles")).toBe("2026-12-31");
    // across the fall-back night the day does not change twice
    expect(dayIn("2026-11-01T07:30:00Z", "America/Denver")).toBe("2026-11-01"); // 01:30 MDT
    expect(dayIn("2026-11-01T08:30:00Z", "America/Denver")).toBe("2026-11-01"); // 01:30 MST, the second time
  });
  it("lists the window's days in the scheduler's zone, ending on its today", () => {
    const now = new Date("2027-01-01T05:30:00Z"); // 22:30 Dec 31 in Denver, 00:30 Jan 1 in New York
    expect(lastDays(3, "America/Denver", now)).toEqual(["2026-12-29", "2026-12-30", "2026-12-31"]);
    expect(lastDays(3, "America/New_York", now)).toEqual(["2026-12-30", "2026-12-31", "2027-01-01"]);
    // seven calendar days across the fall-back night, none doubled or skipped
    expect(lastDays(7, "America/Denver", new Date("2026-11-04T18:00:00Z"))).toEqual(["2026-10-29", "2026-10-30", "2026-10-31", "2026-11-01", "2026-11-02", "2026-11-03", "2026-11-04"]);
  });
  it("reads a datetime-local value as a wall clock", () => {
    expect(parseLocal("2027-01-15T17:00")).toEqual({ year: 2027, month: 1, day: 15, hour: 17, minute: 0 });
    expect(parseLocal("2027-01-15T17:00:30")).toEqual({ year: 2027, month: 1, day: 15, hour: 17, minute: 0 });
    expect(parseLocal("")).toBeNull();
    expect(parseLocal("tomorrow")).toBeNull();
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
