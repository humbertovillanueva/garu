import { describe, expect, it } from "vitest";
import { headline, plainWords } from "./text";

describe("plainWords", () => {
  it("drops list markers and Markdown, folds whitespace", () => {
    expect(plainWords("- Meetings: **3** today.\n- Prep: the `design review`.\n\n1. first\n2) second")).toBe("Meetings: 3 today. Prep: the design review. first second");
    expect(plainWords("# Brief\n> quoted\n_soft_")).toBe("Brief quoted soft");
  });
  it("leaves a dash inside a sentence alone", () => {
    expect(plainWords("Sorted 12 new - 3 need a reply")).toBe("Sorted 12 new - 3 need a reply");
  });
});

describe("headline", () => {
  it("keeps a short result whole", () => {
    expect(headline("Nothing new: 2 files.")).toBe("Nothing new: 2 files.");
  });
  it("ends at the first sentence that fits", () => {
    const long = "3 meetings today. The design review needs the most prep: Lena asked for the pricing copy and the new homepage draft before noon, and the call with Dana moved to 4 PM. Longest free block: 8:00 to 10:30.";
    expect(headline(long, 80)).toBe("3 meetings today.");
    expect(headline(long, 170)).toBe("3 meetings today. The design review needs the most prep: Lena asked for the pricing copy and the new homepage draft before noon, and the call with Dana moved to 4 PM.");
  });
  it("skips a stub of a first sentence", () => {
    expect(headline("Done. Summarised this week's notes into SUMMARY.md with one decision and two open questions for Friday's planning session.", 90)).toBe("Done. Summarised this week's notes into SUMMARY.md with one decision and two open questions for Friday's planning session.".slice(0, 90).replace(/\s\S*$/, "") + "…");
  });
  it("cuts a sentence that never ends at a word, with an ellipsis", () => {
    const out = headline("11 new: 2 need a reply (1 draft ready), 2 receipts, 6 newsletters, 1 calendar invite that overlaps the planning session", 60);
    expect(out.endsWith("…")).toBe(true);
    expect(out.length).toBeLessThanOrEqual(61);
    expect(out).not.toMatch(/[,;:]…$/);
  });
});
