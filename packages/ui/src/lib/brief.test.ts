import { describe, expect, it } from "vitest";
import { briefOf, listWords, markNumbers } from "./brief";

const t = (k: string, vars: Record<string, string | number> = {}) => k.replace(/\{(\w+)\}/g, (_, n) => String(vars[n] ?? `{${n}}`));
const text = (s: { parts: { text: string }[] }) => s.parts.map((p) => p.text).join("");
const ok = { canRun: true, reasons: [] };
const run = (agent: string, summary: string, o: Partial<{ attention: string[]; metrics: [string, string][]; reported: boolean; blockedCalls: number; status: string }> = {}) =>
  ({ agent, runId: `${agent}-1`, status: o.status ?? "ok", outcome: { summary, metrics: o.metrics ?? [], attention: o.attention ?? [], blockedCalls: o.blockedCalls ?? 0, reported: o.reported ?? true }, href: `#/run/${agent}/1` });

describe("the brief", () => {
  it("leads with the decision, then what is on hold, then what is worth knowing", () => {
    const s = briefOf({
      asks: [{ agent: "bea", phrase: "write Lena Ortiz a draft reply in your name", href: "#/inbox" }],
      agents: [{ name: "bea", availability: { canRun: false, reasons: [{ kind: "signin", server: "gmail", text: "x" }] } }, { name: "tomay", availability: { canRun: false, reasons: [{ kind: "signin", server: "calendar", text: "y" }] } }, { name: "bull", availability: ok }],
      runs: [run("bull", "NVDA moved most, +1.0%.", { metrics: [["NVDA", "+1.0%"]] }), run("tick", "Nothing new: 2 files.", { reported: false }), run("tick", "Nothing new: 2 files.", { reported: false })],
      next: { agent: "tick", when: "at noon" }, t,
    });
    expect(s.map(text)).toEqual(["Bea wants to write Lena Ortiz a draft reply in your name.", "Bea and Tomay are on hold until you reconnect gmail and calendar.", "NVDA moved most, +1.0%.", "Nothing new: 2 files."]);
    expect(s[0]!.parts[0]).toMatchObject({ href: "#/inbox" });
    expect(s[2]!.parts.find((p) => p.strong)?.text).toBe("1.0%");
  });
  it("an agent's note for the owner comes before a plain result, and one agent gets one sentence", () => {
    const s = briefOf({ asks: [], agents: [], runs: [run("bea", "22 emails sorted. None need a reply.", { metrics: [["Need a reply", "0"]] }), run("tomay", "3 meetings today.", { attention: ["Lena is still waiting on the pricing copy before the design review"] }), run("bull", "MSFT moved most, -0.5%.", { blockedCalls: 1 })], next: null, t });
    expect(s.map(text)).toEqual(["3 meetings today.", "Lena is still waiting on the pricing copy before the design review.", "22 emails sorted. None need a reply.", "MSFT moved most, -0.5%.", "One of Bull's calls was outside its rules and didn't go out."]);
    expect(s.at(-1)!.kind).toBe("blocked");
  });
  it("a quiet result is not news", () => {
    const s = briefOf({ asks: [], agents: [], runs: [run("tick", "Nothing new: 2 files."), run("bull", "NVDA moved most, +1.0%.")], next: null, t });
    expect(s.map(text)).toEqual(["NVDA moved most, +1.0%."]);
  });
  it("a run that did not finish is said, with why, before what is worth knowing", () => {
    const s = briefOf({ asks: [], agents: [], runs: [{ agent: "bea", runId: "b", status: "error", why: "the gmail sign-in had ended", href: "#/run/bea/b" }, run("bull", "NVDA moved most, +1.0%.")], next: null, t });
    expect(s.map(text)).toEqual(["Bea couldn't finish: the gmail sign-in had ended.", "NVDA moved most, +1.0%."]);
    expect(s[0]!.kind).toBe("failed");
  });
  it("a quiet day says so and what comes next; a third ask is counted", () => {
    expect(briefOf({ asks: [], agents: [], runs: [], next: { agent: "tick", when: "at 12:00 PM" }, t }).map(text)).toEqual(["You're all caught up.", "Tick is next, at 12:00 PM."]);
    const many = briefOf({ asks: [{ agent: "a", phrase: "p", href: "" }, { agent: "b", phrase: "q", href: "" }, { agent: "c", phrase: "r", href: "" }], agents: [], runs: [], next: null, t });
    expect(text(many[2]!)).toBe("1 more asks are waiting in the Inbox.");
  });
  it("marks numbers and lists names", () => {
    expect(markNumbers("22 emails, $0.43 and 5%.").filter((p) => p.strong).map((p) => p.text)).toEqual(["22", "$0.43", "5%"]);
    expect(listWords(["Bea", "Tomay", "Bull"], "and")).toBe("Bea, Tomay and Bull");
    expect(listWords(["Bea"], "and")).toBe("Bea");
  });
});
