import { describe, expect, it } from "vitest";
import { checkCron, cronRange } from "./cron";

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
