import { describe, expect, it } from "vitest";
import { briefOf, listWords, markNumbers } from "./brief";

const t = (k: string, vars: Record<string, string | number> = {}) => k.replace(/\{(\w+)\}/g, (_, n) => String(vars[n] ?? `{${n}}`));
const text = (s: { parts: { text: string }[] }) => s.parts.map((p) => p.text).join("");
const run = (agent: string, summary: string, o: Partial<{ attention: string[]; metrics: [string, string][]; reported: boolean; blockedCalls: number; status: string }> = {}) =>
  ({ agent, runId: `${agent}-1`, status: o.status ?? "ok", outcome: { summary, metrics: o.metrics ?? [], attention: o.attention ?? [], blockedCalls: o.blockedCalls ?? 0, reported: o.reported ?? true }, href: `#/run/${agent}/1` });
const hold = (agent: string, server: string, missed: string | null = null) => ({ kind: "signin" as const, agent, server, text: `${agent}'s ${server} sign-in ended`, missed });
const none = { holds: [], missed: [], asks: [], runs: [], next: null, t };

describe("the brief", () => {
  it("leads with the decision, then what is on hold and what it cost, then what is worth knowing, then what is next", () => {
    const s = briefOf({
      ...none,
      asks: [{ agent: "bea", phrase: "write Lena Ortiz a draft reply in your name", href: "#/inbox" }],
      holds: [hold("bea", "gmail", "this morning's inbox check"), hold("tomay", "calendar")],
      runs: [run("bull", "NVDA moved most, +1.0%.", { metrics: [["NVDA", "+1.0%"]] }), run("tick", "Nothing new: 2 files.", { reported: false }), run("tick", "Nothing new: 2 files.", { reported: false })],
      next: { what: "the status check", when: "at noon" },
    });
    expect(s.map(text)).toEqual(["Bea wants to write Lena Ortiz a draft reply in your name.", "Bea and Tomay are on hold until you reconnect Gmail and Google Calendar, and missed this morning's inbox check.", "NVDA moved most, +1.0%.", "Next up, the status check at noon."]);
    expect(s[0]!.parts[0]).toMatchObject({ href: "#/inbox" });
    expect(s[2]!.parts.find((p) => p.text === "+1.0%")).toMatchObject({ strong: true, href: "#/run/bull/1" });
  });
  it("a missed job is the recovery card's to say; a stopped request gets one sentence", () => {
    const runs = [run("bull", "NVDA moved most, +1.0%.")];
    const missed = { kind: "missed" as const, agent: "bea", runId: "a", href: "#/run/bea/a", restored: "gmail", text: "Bea missed this morning's inbox check. Gmail is connected again.", brief: "Bea missed this morning's inbox check; it can run again now.", canRun: true };
    expect(briefOf({ ...none, missed: [missed], runs }).map(text)).toEqual(["NVDA moved most, +1.0%."]);
    const stopped = { ...missed, kind: "stopped" as const, brief: "Bea couldn't finish what you asked this afternoon.", canRun: false };
    expect(briefOf({ ...none, missed: [stopped], runs }).map(text)).toEqual(["Bea couldn't finish what you asked this afternoon.", "NVDA moved most, +1.0%."]);
  });
  it("one sentence of news by default, the best one; more on request; a sentence gets its period", () => {
    const runs = [run("bull", "NVDA moved most, +1.0%"), run("bea", "22 emails sorted", { attention: ["Lena Ortiz asked for the deck by Friday"] })];
    expect(briefOf({ ...none, runs }).map(text)).toEqual(["22 emails sorted."]);
    expect(briefOf({ ...none, runs, news: 3 }).map(text)).toEqual(["22 emails sorted.", "Lena Ortiz asked for the deck by Friday.", "NVDA moved most, +1.0%."]);
  });
  it("a quiet result is not news", () => {
    const s = briefOf({ ...none, runs: [run("tick", "Nothing new: 2 files."), run("bull", "NVDA moved most, +1.0%.")] });
    expect(s.map(text)).toEqual(["NVDA moved most, +1.0%."]);
  });
  it("a quiet day says so and what comes next; a third ask is counted", () => {
    expect(briefOf({ ...none, next: { what: "Bull's market close summary", when: "in 2 h" } }).map(text)).toEqual(["You're all caught up.", "Next up, Bull's market close summary in 2 h."]);
    const asks = ["a", "b", "c"].map((x) => ({ agent: x, phrase: `do ${x}`, href: "#/inbox" }));
    expect(briefOf({ ...none, asks }).map(text)).toEqual(["A wants to do a.", "B wants to do b.", "1 more ask is waiting in the Inbox."]);
    expect(briefOf({ ...none, asks: [...asks, { agent: "d", phrase: "do d", href: "#/inbox" }] }).map(text).at(-1)).toBe("2 more asks are waiting in the Inbox.");
  });
  it("a refused call is one sentence", () => {
    const s = briefOf({ ...none, runs: [run("rook", "Checked the repo.", { blockedCalls: 2 })], news: 2 });
    expect(s.map(text)).toEqual(["Checked the repo.", "2 of Rook's calls were outside the rules and didn't go out."]);
  });
});

describe("the words", () => {
  it("marks numbers, signs and all", () => {
    expect(markNumbers("NVDA -1.5%, 22 emails, $4.20")).toEqual([{ text: "NVDA " }, { text: "-1.5%", strong: true }, { text: ", " }, { text: "22", strong: true }, { text: " emails, " }, { text: "$4.20", strong: true }]);
  });
  it("lists with and", () => {
    expect(listWords(["Bea"], "and")).toBe("Bea");
    expect(listWords(["Bea", "Tomay", "Bull"], "and")).toBe("Bea, Tomay and Bull");
  });
});
