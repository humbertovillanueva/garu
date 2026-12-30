process.env["TZ"] = "America/Denver";
import { describe, expect, it } from "vitest";
import { Cron } from "croner";
import { checkCron, cronRange, nextFires } from "./cron";

describe("checkCron", () => {
  it("takes the shapes a Garufile uses", () => {
    for (const c of ["0 8 * * 1-5", "*/15 * * * *", "0 */6 * * *", "30 7 * * mon-fri", "0 21,23 * * *", "0 9 1 jan,jul *", "5 4 * * sun", "0 0 * * 7", "@daily", "0 0 8 * * 1-5"]) expect(checkCron(c), c).toEqual({ ok: true });
  });
  it("refuses a value out of its field's range, with the field named", () => {
    expect(checkCron("99 99 * * *")).toEqual({ ok: false, field: "minute", reason: "range", value: "99" });
    expect(checkCron("0 24 * * *")).toEqual({ ok: false, field: "hour", reason: "range", value: "24" });
    expect(checkCron("60 8 * * *")).toEqual({ ok: false, field: "minute", reason: "range", value: "60" });
    expect(checkCron("0 8 32 * *")).toEqual({ ok: false, field: "day", reason: "range", value: "32" });
    expect(checkCron("0 8 * 13 *")).toEqual({ ok: false, field: "month", reason: "range", value: "13" });
    expect(checkCron("0 8 * * 8")).toEqual({ ok: false, field: "weekday", reason: "range", value: "8" });
    expect(checkCron("0 8 * * 5-1")).toEqual({ ok: false, field: "weekday", reason: "range", value: "5-1" });
  });
  it("refuses the wrong number of fields, a zero step and nonsense", () => {
    expect(checkCron("0 8 * *")).toMatchObject({ ok: false, field: "count" });
    expect(checkCron("0 8 * * * * *")).toMatchObject({ ok: false, field: "count" });
    expect(checkCron("@sometimes")).toMatchObject({ ok: false, field: "count" });
    expect(checkCron("*/0 * * * *")).toMatchObject({ ok: false, field: "minute", reason: "step" });
    expect(checkCron("0 8 * * monday")).toMatchObject({ ok: false, field: "weekday", reason: "syntax" });
    expect(checkCron("0 8 * * ,")).toMatchObject({ ok: false, field: "weekday", reason: "syntax" });
    expect(checkCron("")).toMatchObject({ ok: false, field: "count" });
  });
  it("names a field's range", () => {
    expect(cronRange("hour")).toBe("0–23");
    expect(cronRange("weekday")).toBe("0–7");
  });
});

describe("nextFires", () => {
  const from = new Date(2026, 11, 29, 14, 10); // Tuesday
  const stamp = (d: Date) => d.toString().slice(0, 24);
  const byCroner = (cron: string, n: number, at: Date) => { const j = new Cron(cron, { paused: true }); try { return j.nextRuns(n, at).map(stamp); } finally { j.stop(); } };
  it("weekdays at eight: tomorrow and the day after", () => {
    expect(nextFires("0 8 * * 1-5", 2, from).map((d) => d.toString().slice(0, 21))).toEqual(["Wed Dec 30 2026 08:00", "Thu Dec 31 2026 08:00"]);
  });
  it("skips the weekend, takes lists and steps, and reads a nickname", () => {
    const fri = new Date(2027, 0, 1, 9, 0);
    expect(nextFires("0 8,13 * * 1-5", 2, fri).map((d) => d.toString().slice(0, 21))).toEqual(["Fri Jan 01 2027 13:00", "Mon Jan 04 2027 08:00"]);
    expect(nextFires("*/30 * * * *", 2, from).map((d) => d.getMinutes())).toEqual([30, 0]);
    expect(nextFires("@hourly", 1, from)[0]!.getMinutes()).toBe(0);
  });
  it("gives nothing for a broken schedule", () => {
    expect(nextFires("99 99 * * *", 2, from)).toEqual([]);
  });
  // The scheduler's answers, at half past nine on a Tuesday night: a weekly, a monthly, one with seconds, and a mix.
  const night = new Date(2026, 11, 29, 21, 30, 10);
  it("a weekly schedule: two Mondays, never the same day twice", () => {
    const got = nextFires("0 8 * * 1", 2, night).map(stamp);
    expect(got).toEqual(["Mon Jan 04 2027 08:00:00", "Mon Jan 11 2027 08:00:00"]);
    expect(got).toEqual(byCroner("0 8 * * 1", 2, night));
  });
  it("a monthly schedule: the 15th of January, then of February", () => {
    const got = nextFires("0 8 15 * *", 2, night).map(stamp);
    expect(got).toEqual(["Fri Jan 15 2027 08:00:00", "Mon Feb 15 2027 08:00:00"]);
    expect(got).toEqual(byCroner("0 8 15 * *", 2, night));
  });
  it("six fields: the seconds count, as the scheduler counts them", () => {
    const got = nextFires("30 * * * * *", 2, night).map(stamp);
    expect(got).toEqual(["Tue Dec 29 2026 21:30:30", "Tue Dec 29 2026 21:31:30"]);
    expect(got).toEqual(byCroner("30 * * * * *", 2, night));
  });
  it("a mix of frequencies agrees with the scheduler on every date", () => {
    for (const cron of ["0 8 * * 1", "0 8 15 * *", "30 * * * * *", "0 21,23 * * *", "0 0 1 1 *", "@weekly", "*/15 9-17 * * 1-5"]) expect(nextFires(cron, 3, night).map(stamp), cron).toEqual(byCroner(cron, 3, night));
  });
});
