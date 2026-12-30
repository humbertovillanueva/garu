import { describe, expect, it } from "vitest";
import { elsewhere, exactClock, needsSeconds, zoneWords } from "./zone";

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
  });
});

describe("exactClock", () => {
  it("tells two runs in the same minute apart", () => {
    const a = new Date("2026-12-30T04:30:30Z"), b = new Date("2026-12-30T04:31:30Z"), c = new Date("2026-12-30T04:30:00Z");
    const [la, lb, lc] = [a, b, c].map((d) => exactClock(d, "en-US"));
    expect(la).not.toBe(lb);
    expect(la).not.toBe(lc);
    expect(la).toMatch(/:30:30/);
    // Without seconds the two inside the minute would read the same.
    expect(a.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })).toBe(c.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }));
  });
});
