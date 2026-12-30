import { describe, expect, it } from "vitest";
import { reconcile } from "./reconcile";
import { jobOf, serviceName } from "./jobs";

const t = (k: string, v: Record<string, string | number> = {}) => k.replace(/\{(\w+)\}/g, (_, n) => String(v[n] ?? `{${n}}`));
const SIGNIN = 'tool server "gmail" (https://accounts.google.com) needs you to sign in first: run `garu auth <Garufile> gmail`';
const bea = { name: "bea", description: "Sorts what arrived overnight into four labels and drafts replies", tools: ["gmail"] };
const tomay = { name: "tomay", description: "Reads today's calendar and writes a prep note for each meeting", tools: ["gmail", "calendar"] };
const run = (agent: string, runId: string, startedAt: string, status: string, summary?: string) => ({ agent, runId, startedAt, status, summary, href: `#/run/${agent}/${runId}` });

describe("reconcile", () => {
  it("a later ok run whose approved delivery is unconfirmed does not make the failed run historical", () => {
    const failed = run("bea", "a", "2026-12-29T15:00:00Z", "error", SIGNIN);
    const r = reconcile({ runs: [failed, { ...run("bea", "b", "2026-12-29T21:58:00Z", "ok", "Posted."), unconfirmed: true }], agents: [{ ...bea, availability: { canRun: true, reasons: [] } }], t });
    expect(r.historical.size).toBe(0);
    const r2 = reconcile({ runs: [failed, run("bea", "b", "2026-12-29T21:58:00Z", "ok", "Posted.")], agents: [{ ...bea, availability: { canRun: true, reasons: [] } }], t });
    expect([...r2.historical]).toEqual(["a"]);
  });
  it("a failure followed by a success of the same agent is history", () => {
    const r = reconcile({ t, agents: [{ ...tomay, availability: { canRun: true, reasons: [] } }], runs: [run("tomay", "a", "2026-12-29T07:04:00", "error", SIGNIN.replace("gmail", "calendar")), run("tomay", "b", "2026-12-29T12:40:00", "ok", "Your calendar is clear.")] });
    expect([...r.historical]).toEqual(["a"]);
    expect(r.missed).toEqual([]);
    expect(r.holds).toEqual([]);
  });
  it("a sign-in restored with no later run is a missed job with Run now", () => {
    const r = reconcile({ t, agents: [{ ...bea, availability: { canRun: true, reasons: [] } }], runs: [run("bea", "a", "2026-12-29T08:00:00", "error", SIGNIN)] });
    expect(r.missed).toHaveLength(1);
    expect(r.missed[0]).toMatchObject({ agent: "bea", restored: "gmail", canRun: true, text: "Bea missed this morning's inbox check and draft replies. Gmail is connected again.", brief: "Bea missed this morning's inbox check and draft replies; it can run again now." });
    expect(r.historical.size).toBe(0);
  });
  it("a sign-in still gone is a hold that names what it cost today", () => {
    const r = reconcile({ t, agents: [{ ...bea, availability: { canRun: false, reasons: [{ kind: "signin", server: "gmail", text: "bea's gmail sign-in ended" }] } }], runs: [run("bea", "a", "2026-12-29T08:00:00", "error", SIGNIN)] });
    expect(r.missed).toEqual([]);
    expect(r.holds).toEqual([{ kind: "signin", agent: "bea", server: "gmail", text: "bea's gmail sign-in ended", missed: "this morning's inbox check and draft replies" }]);
  });
  it("a failure for another reason is still a missed job, without a service", () => {
    const r = reconcile({ t, agents: [{ ...bea, availability: { canRun: true, reasons: [] } }], runs: [run("bea", "a", "2026-12-29T14:00:00", "error", "the model was busy")] });
    expect(r.missed[0]).toMatchObject({ restored: null, text: "Bea missed this afternoon's inbox check and draft replies." });
  });
  it("a chat the owner sent that did not finish is a stopped run, not a missed job", () => {
    const r = reconcile({ t, agents: [{ ...bea, availability: { canRun: true, reasons: [] } }], runs: [run("bea", "a", "2026-12-29T07:00:00", "ok"), { ...run("bea", "b", "2026-12-29T15:00:00", "error", "the model was busy"), trigger: "chat" }] });
    expect(r.missed).toEqual([{ kind: "stopped", agent: "bea", runId: "b", href: "#/run/bea/b", restored: null, text: "Bea couldn't finish what you asked this afternoon.", brief: "Bea couldn't finish what you asked this afternoon.", canRun: false }]);
  });
  it("a run the network cut is not a failure, and a success resolves nothing it did not follow", () => {
    const r = reconcile({ t, agents: [{ ...bea, availability: { canRun: true, reasons: [] } }], runs: [run("bea", "a", "2026-12-29T08:00:00", "ok"), run("bea", "b", "2026-12-29T09:00:00", "error", SIGNIN), { ...run("bea", "c", "2026-12-29T10:00:00", "error"), offline: true }] });
    expect(r.historical.size).toBe(0);
    expect(r.missed.map((m) => m.runId)).toEqual(["b"]);
  });
});

describe("jobs", () => {
  it("names a job in the owner's words", () => {
    expect(jobOf(tomay, t).title).toBe("Meeting prep");
    expect(jobOf({ name: "bull", description: "where your tickers ended the day" }, t).title).toBe("Market close summary");
    expect(jobOf({ name: "nudge", description: "check GitHub for a commit of yours today" }, t)).toEqual({ title: "GitHub commit reminder", noun: "GitHub commit reminder" });
    expect(jobOf({ name: "tick", description: "Appends a one-line status to tick.log" }, t).title).toBe("Status check");
    expect(jobOf({ name: "pip", description: "Summarizes the notes in ./workspace" }, t).noun).toBe("notes summary");
  });
  it("gives services their capitals", () => {
    expect(serviceName("gmail")).toBe("Gmail");
    expect(serviceName("calendar")).toBe("Google Calendar");
    expect(serviceName("yahoo")).toBe("yahoo");
  });
});
