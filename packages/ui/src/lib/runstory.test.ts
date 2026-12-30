import { describe, expect, it } from "vitest";
import { storyOf, type DecisionFact, type StoryInput } from "./runstory";

// English through: the key with its placeholders filled.
const t = (k: string, v: Record<string, string | number> = {}) => k.replace(/\{(\w+)\}/g, (_, n) => String(v[n] ?? `{${n}}`));
const when = (iso: string) => iso.slice(11, 16);
const base: StoryInput = { agent: "Bull", job: "market close summary", status: "ok", trigger: "cron:0 16 * * 1-5", calls: 4, outcome: "NVDA moved the most, up 1.0%.", blocked: { n: 0 }, decisions: [], canRun: true, scheduled: true };

describe("storyOf", () => {
  it("a run that finished with one call blocked: the result and the block are two facts", () => {
    const s = storyOf({ ...base, blocked: { n: 1, callId: "c1" } }, t, when);
    expect(s.did).toBe("Bull completed the market close summary.");
    expect(s.detail).toBe("NVDA moved the most, up 1.0%.");
    expect(s.lines).toEqual([{ tone: "warn", text: "1 request was blocked. It fell outside Bull's rules at the time.", link: { label: "View blocked request", callId: "c1" } }]);
    expect(s.next).toBeNull();
  });
  it("a quiet success ends with the result: no next action", () => {
    expect(storyOf(base, t, when).next).toBeNull();
  });
  it("an ask that expired: the decision has its own line, with both times", () => {
    const d: DecisionFact = { callId: "c2", tool: "gmail.create_draft", phrase: "draft an email to Lena Ortiz", askedAt: "2026-12-16T15:05:00Z", decidedAt: "2026-12-17T15:05:00Z", outcome: "expired", executed: null };
    const s = storyOf({ ...base, agent: "Bea", job: "inbox check and draft replies", decisions: [d] }, t, when);
    expect(s.lines[0]).toMatchObject({ tone: "bad", text: "Bea asked to draft an email to Lena Ortiz.", sub: "The request expired without a response.", when: "Asked 15:05 · expired 15:05", link: { label: "View request details", callId: "c2" } });
  });
  it("a missed job on a sign-in that ended, now reconnected: one sentence each, and Start new run", () => {
    const s = storyOf({ ...base, agent: "Bea", job: "8 AM inbox check", status: "error", signIn: { service: "Gmail", still: false } }, t, when);
    expect(s.did).toBe("Bea missed the 8 AM inbox check.");
    expect(s.detail).toBe("Gmail was disconnected then. It's connected again now.");
    expect(s.next).toEqual({ kind: "start", label: "Start new run", explain: "Starts Bea's usual job under today's rules. This run is not replayed." });
  });
  it("the sign-in still ended: the next step is to sign in, not to start a run", () => {
    const s = storyOf({ ...base, agent: "Bea", job: "inbox check", status: "error", signIn: { service: "Gmail", still: true } }, t, when);
    expect(s.detail).toBe("Gmail was disconnected then, and still is.");
    expect(s.next).toMatchObject({ kind: "signin", label: "Sign in again" });
  });
  it("approved, then the call failed: the agent's claim is set aside, the headline says what the record shows", () => {
    const d: DecisionFact = { callId: "c3", tool: "web.post_message", phrase: "post a message", askedAt: "2026-12-29T20:00:00Z", decidedAt: "2026-12-29T20:01:00Z", outcome: "approved", executed: "failed", error: "the webhook answered 500" };
    const s = storyOf({ ...base, agent: "Pip", job: "notes summary", outcome: "Posted the note.", decisions: [d] }, t, when);
    expect(s.did).toBe("Pip tried to post a message. The service returned an error. Delivery is unconfirmed.");
    expect(s.detail).toBeNull();
    expect(s.claimWithheld).toBe(true);
    expect(s.lines[0]).toMatchObject({ tone: "bad", sub: "You approved it. The service returned an error, so delivery is unconfirmed." });
  });
  it("approved without any recorded result: not confirmed either", () => {
    const d: DecisionFact = { callId: "c3b", tool: "web.post_message", phrase: "post a message", askedAt: "2026-12-29T20:00:00Z", decidedAt: "2026-12-29T20:01:00Z", outcome: "approved", executed: null };
    const s = storyOf({ ...base, agent: "Pip", job: "notes summary", outcome: "Posted the note.", decisions: [d] }, t, when);
    expect(s.did).toBe("Pip tried to post a message. No result was recorded. Delivery is unconfirmed.");
    expect(s.claimWithheld).toBe(true);
    expect(s.lines[0]).toMatchObject({ tone: "mute", sub: "You approved it. No result was recorded, so delivery is unconfirmed." });
  });
  it("a first attempt cut off, the retry went through: a success, with both facts", () => {
    const d: DecisionFact = { callId: "c3d", tool: "fs.write_file", phrase: "write digest.md", askedAt: "2026-12-29T20:00:00Z", decidedAt: "2026-12-29T20:01:00Z", outcome: "approved", executed: "ok", retried: true };
    const s = storyOf({ ...base, agent: "Pip", job: "notes summary", outcome: "Wrote digest.md.", decisions: [d] }, t, when);
    expect(s.did).toBe("Pip completed the notes summary.");
    expect(s.claimWithheld).toBe(false);
    expect(s.lines[0]).toMatchObject({ tone: "ok", sub: "You approved it. A first attempt was cut off; the retry went through." });
  });
  it("a call still under way in a running run is not a missing result", () => {
    const d: DecisionFact = { callId: "c3e", tool: "web.post_message", phrase: "post a message", askedAt: "2026-12-29T20:00:00Z", decidedAt: "2026-12-29T20:01:00Z", outcome: "approved", executed: "pending" };
    const s = storyOf({ ...base, status: "running", decisions: [d] }, t, when);
    expect(s.did).toBe("Bull is working on the market close summary.");
    expect(s.claimWithheld).toBe(false);
    expect(s.lines[0]).toMatchObject({ tone: "ask", sub: "You approved it; the call is under way." });
  });
  it("two posts, the first failed and the second went through: two actions, each with its own fact", () => {
    const first: DecisionFact = { callId: "d1", tool: "web.post_message", phrase: "post a message to design", askedAt: "2026-12-29T20:00:00Z", decidedAt: "2026-12-29T20:01:00Z", outcome: "approved", executed: "failed", error: "500" };
    const second: DecisionFact = { callId: "d2", tool: "web.post_message", phrase: "post a message to engineering", askedAt: "2026-12-29T20:02:00Z", decidedAt: "2026-12-29T20:03:00Z", outcome: "approved", executed: "ok" };
    const s = storyOf({ ...base, agent: "Pip", job: "notes summary", outcome: "Posted both.", decisions: [first, second] }, t, when);
    expect(s.did).toBe("Pip tried to post a message to design. The service returned an error. Delivery is unconfirmed.");
    expect(s.claimWithheld).toBe(true);
    expect(s.lines.map((l) => [l.tone, l.sub])).toEqual([["bad", "You approved it. The service returned an error, so delivery is unconfirmed."], ["ok", "You approved it, and it went through."]]);
  });
  it("confirmed success: approved, and the call went through", () => {
    const d: DecisionFact = { callId: "c3c", tool: "fs.write_file", phrase: "write summary.md", askedAt: "2026-12-29T20:00:00Z", decidedAt: "2026-12-29T20:01:00Z", outcome: "approved", executed: "ok" };
    const s = storyOf({ ...base, agent: "Pip", job: "notes summary", outcome: "Wrote summary.md.", decisions: [d] }, t, when);
    expect(s.did).toBe("Pip completed the notes summary.");
    expect(s.detail).toBe("Wrote summary.md.");
    expect(s.claimWithheld).toBe(false);
  });
  it("a greeting with no tool calls: it replied, it did not do its job", () => {
    const s = storyOf({ ...base, agent: "Bea", job: "inbox check and draft replies", trigger: "chat", calls: 0, outcome: "Hello! How can I help today?" }, t, when);
    expect(s.did).toBe("Bea replied to your message.");
    expect(s.detail).toBe("Hello! How can I help today?");
    const quiet = storyOf({ ...base, calls: 0, outcome: "Nothing to do." }, t, when);
    expect(quiet.did).toBe("Bull finished without taking any action.");
    expect(storyOf({ ...base, trigger: "ask:tomay", calls: 2 }, t, when).did).toBe("Bull answered Tomay.");
  });
  it("approved with edits that the rules then blocked: one fact for the call, not two", () => {
    const d: DecisionFact = { callId: "c8", tool: "web.post_message", phrase: "post a message", askedAt: "2026-12-29T20:00:00Z", decidedAt: "2026-12-29T20:01:00Z", outcome: "approved", executed: "blocked" };
    const s = storyOf({ ...base, decisions: [d] }, t, when);
    expect(s.lines).toHaveLength(1);
    expect(s.did).toBe("Bull tried to post a message. The rules stopped the edited action before it ran.");
    expect(s.lines[0]).toMatchObject({ tone: "warn", sub: "You approved it with your edits. The rules stopped the edited action before it ran." });
  });
  it("approved and it went through; declined with a note", () => {
    const ok: DecisionFact = { callId: "a", tool: "x", phrase: "write notes.md", askedAt: "2026-12-29T20:00:00Z", decidedAt: "2026-12-29T20:01:00Z", outcome: "approved", executed: "ok" };
    const no: DecisionFact = { callId: "b", tool: "y", phrase: "post a message", askedAt: "2026-12-29T20:02:00Z", decidedAt: "2026-12-29T20:03:00Z", outcome: "declined", executed: null, note: "not today" };
    const s = storyOf({ ...base, decisions: [ok, no] }, t, when);
    expect(s.lines.map((l) => [l.tone, l.sub])).toEqual([["ok", "You approved it, and it went through."], ["mute", "You declined it: “not today”."]]);
  });
  it("waiting on you: the line says so and nothing else is offered", () => {
    const d: DecisionFact = { callId: "c4", tool: "web.post_message", phrase: "post a message", askedAt: "2026-12-29T20:00:00Z", outcome: "waiting", executed: null };
    const s = storyOf({ ...base, status: "parked", decisions: [d] }, t, when);
    expect(s.did).toBe("Bull is waiting for your decision.");
    expect(s.lines[0]).toMatchObject({ tone: "ask", sub: "It's waiting for your decision.", when: "Asked 20:00" });
    expect(s.next).toBeNull();
  });
  it("a run cut off before it ended, a run still going, and the two the network and the model caused", () => {
    expect(storyOf({ ...base, status: "interrupted" }, t, when).did).toBe("Garu stopped mid-run; Bull did not finish the market close summary.");
    expect(storyOf({ ...base, status: "running" }, t, when)).toMatchObject({ did: "Bull is working on the market close summary.", next: null });
    expect(storyOf({ ...base, status: "offline" }, t, when)).toMatchObject({ did: "Bull never started the market close summary: the computer was offline.", detail: "The schedule runs it again once the network is back." });
    expect(storyOf({ ...base, status: "busy", scheduled: false }, t, when)).toMatchObject({ detail: null });
  });
  it("a run that stopped on a block: the stop above, the request named below, and a new run offered", () => {
    const s = storyOf({ ...base, status: "blocked", blocked: { n: 1, callId: "c9" } }, t, when);
    expect(s.did).toBe("Bull stopped: its rules blocked what it needed.");
    expect(s.lines[0]).toMatchObject({ tone: "warn", link: { label: "View blocked request", callId: "c9" } });
    expect(s.next).toMatchObject({ kind: "start" });
  });
  it("an agent that cannot run now gets no Start new run", () => {
    expect(storyOf({ ...base, status: "error", reason: "the network was away", canRun: false }, t, when)).toMatchObject({ did: "Bull couldn't finish the market close summary.", detail: "The network was away.", next: null });
  });
});
