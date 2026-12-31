import { describe, expect, it } from "vitest";
import { money, gridMoney, centsWord } from "./money";

describe("money on the Settings and Cost pages", () => {
  it("has two decimals from a cent up and only the digits it needs under a cent", () => {
    expect(money(0.5)).toBe("$0.50");
    expect(money(5)).toBe("$5.00");
    expect(money(0.2223)).toBe("$0.22");
    expect(money(0.01)).toBe("$0.01");
    expect(money(0.004)).toBe("$0.004");
    expect(money(0.0017)).toBe("$0.0017");
    expect(money(0.0006)).toBe("$0.0006");
  });
  it("never shows a positive amount as zero", () => {
    expect(money(0.00001)).toBe("< $0.0001");
    expect(money(0.00005)).toBe("$0.0001");
    expect(money(0)).toBe("$0.00");
  });
  it("keeps four decimals in a detail", () => {
    expect(money(0.5, { detail: true })).toBe("$0.5000");
    expect(money(0.0017, { detail: true })).toBe("$0.0017");
    expect(money(0.00001, { detail: true })).toBe("< $0.0001");
  });
  it("labels gridlines so three never read the same, and never as $0 for a positive amount", () => {
    expect([0.025, 0.0167, 0.0083].map(gridMoney)).toEqual(["$0.025", "$0.017", "$0.0083"]);
    expect([0.00003, 0.00002, 0.00001].map(gridMoney)).toEqual(["$0.00003", "$0.00002", "$0.00001"]);
    expect([0.5, 1, 12.5].map(gridMoney)).toEqual(["$0.50", "$1.00", "$13.00"]);
    expect(gridMoney(0)).toBe("$0");
  });
  it("says an average in cents with the precision it needs, never 0.0 for a positive amount", () => {
    expect(centsWord(0.12)).toBe("12");
    expect(centsWord(0.0019)).toBe("0.2");
    expect(centsWord(0.0002)).toBe("0.02");
    expect(centsWord(0.00002)).toBe("< 0.01");
    expect(centsWord(0)).toBe("0");
  });
});
