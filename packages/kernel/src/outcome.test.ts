import { describe, expect, it } from "vitest";
import { deriveOutcome, firstSentence, parseReport } from "./outcome.js";

describe("the outcome of a run", () => {
  it("takes a report, trims it, and refuses one without a summary", () => {
    const r = parseReport({ summary: "  22 emails sorted.\nNone need a reply. ", metrics: [{ label: "Need a reply", value: 0 }, { label: " Newsletters ", value: "16" }, { nope: 1 }], attention: ["Lena is waiting on the pricing copy", "", 3] });
    expect(r).toEqual({ ok: true, summary: "22 emails sorted. None need a reply.", metrics: [["Need a reply", "0"], ["Newsletters", "16"]], attention: ["Lena is waiting on the pricing copy"] });
    expect(parseReport({})).toMatchObject({ ok: false });
    expect(parseReport({ summary: "x", metrics: "no" })).toMatchObject({ ok: false });
    const long = parseReport({ summary: "a".repeat(400) });
    expect(long.ok && long.summary.length).toBe(240);
  });
  it("makes a sentence of an agent's last words", () => {
    expect(firstSentence("- Meetings: **3** today.\n- Prep: the design review.")).toBe("Meetings: 3 today. Prep: the design review.");
    expect(firstSentence("3 meetings today. The design review needs the most prep: Lena is still waiting on the pricing copy and the call with Dana moved to 4 PM, which leaves the afternoon open for the deck review and the two follow-ups from Monday.", 80)).toBe("3 meetings today.");
  });
  it("derives an outcome for a run that never reported: its words, and what stopped it", () => {
    expect(deriveOutcome({ status: "ok", summary: "Nothing new: 2 files.", toolCalls: { block: 0 } })).toEqual({ summary: "Nothing new: 2 files.", metrics: [], attention: [], blockedCalls: 0, reported: false });
    expect(deriveOutcome({ status: "error", summary: "tool server \"gmail\" needs you to sign in first", toolCalls: { block: 1 } })).toMatchObject({ attention: ["tool server \"gmail\" needs you to sign in first"], blockedCalls: 1 });
    expect(deriveOutcome({ status: "error", summary: "no network", offline: true, toolCalls: { block: 0 } }).attention).toEqual([]);
  });
});
