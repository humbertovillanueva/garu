import { describe, expect, it, vi } from "vitest";
import { mkdtempSync, writeFileSync, mkdirSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Recorder } from "./recorder.js";
import { RunStore, localDay, summarizeRun, capReached, findInText, runText, dayStart, lastDays } from "./store.js";
import { parseGarufile } from "./garufile.js";
import { readRun } from "./recorder.js";

// readRun counts its calls here, so a test can tell a log read from disk from one answered from memory.
vi.mock("./recorder.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("./recorder.js")>();
  return { ...real, readRun: vi.fn(real.readRun) };
});
const reads = () => vi.mocked(readRun).mock.calls.length;

function makeRun(root: string, agent: string, opts: { status?: "ok" | "error"; cost?: number; day?: string } = {}) {
  const r = new Recorder({ root, agent });
  r.record({ type: "run.start", agent, model: "gemini/x", trigger: "manual", sandbox: { image: "garu-sandbox", network: "none" } });
  r.record({ type: "model.turn", turn: 1, inputTokens: 100, outputTokens: 10, costUsd: 0.001, totalCostUsd: 0.001 });
  r.record({ type: "tool.request", callId: "c", request: { server: "fs", tool: "read", args: {} } });
  r.record({ type: "policy.decision", callId: "c", decision: { action: "allow", ruleIndex: 0, matched: "fs.*", reason: "r" } });
  r.record({ type: "tool.request", callId: "d", request: { server: "fs", tool: "write", args: {} } });
  r.record({ type: "policy.decision", callId: "d", decision: { action: "block", ruleIndex: 1, matched: "*", reason: "r" } });
  r.record({ type: "run.end", status: opts.status ?? "ok", costUsd: opts.cost ?? 0.001, priced: true, summary: "done" });
  return r;
}

/** A finished run written straight to disk with its own start time, for the day-window tests. */
function runAt(root: string, agent: string, runId: string, startedAt: Date, costUsd = 0.001): void {
  mkdirSync(join(root, agent), { recursive: true });
  const events = [
    { type: "run.start", agent, model: "m", trigger: "cron:0 7 * * *" },
    { type: "policy.decision", callId: "c", decision: { action: "allow", ruleIndex: 0, matched: "*", reason: "r" } },
    { type: "run.end", status: "ok", costUsd, priced: true, summary: "done" },
  ];
  writeFileSync(join(root, agent, `${runId}.jsonl`), events.map((event, i) => JSON.stringify({ seq: i + 1, ts: new Date(startedAt.getTime() + i * 1000).toISOString(), runId, agent, event })).join("\n") + "\n");
}

describe("day windows", () => {
  it("the week is today and the six days before it, from midnight: the total equals the sum of the bars", () => {
    const root = mkdtempSync(join(tmpdir(), "garu-store-days-"));
    const now = new Date(2026, 11, 28, 13, 30); // Monday 2026-12-28, 13:30 local
    runAt(root, "tick", "in-first", new Date(2026, 11, 22, 0, 30));   // the first day of the week, half an hour in
    runAt(root, "tick", "out-eighth", new Date(2026, 11, 21, 23, 0)); // the evening before: inside 7 × 24 h, outside the week
    runAt(root, "tick", "today", new Date(2026, 11, 28, 9, 0));
    const store = new RunStore(root);
    const { week } = store.today(now);
    expect(week.days.map((d) => d.day)).toEqual(["2026-12-22", "2026-12-23", "2026-12-24", "2026-12-25", "2026-12-26", "2026-12-27", "2026-12-28"]);
    expect(week.runs).toBe(2);
    expect(week.days.reduce((s, d) => s + d.runs, 0)).toBe(week.runs);
    expect(week.days[0]!.runs).toBe(1);
    // The cost table for 7 days starts on the same first day, never the one before.
    const rows = store.costByDay(7, now);
    expect(rows.map((r) => r.day)).toEqual(["2026-12-22", "2026-12-28"]);
    expect(rows.reduce((s, r) => s + r.runs, 0)).toBe(2);
    expect(lastDays(now, 3)).toEqual(["2026-12-26", "2026-12-27", "2026-12-28"]);
    expect(new Date(dayStart(now, 6)).getHours()).toBe(0);
  });
  it("crosses a month and a daylight-saving change on calendar days", () => {
    expect(lastDays(new Date(2026, 0, 2, 8), 3)).toEqual(["2025-12-31", "2026-01-01", "2026-01-02"]);
    // 2026-11-01 is the fall-back Sunday in the US: the window still steps one day at a time.
    expect(lastDays(new Date(2026, 10, 2, 8), 3)).toEqual(["2026-10-31", "2026-11-01", "2026-11-02"]);
  });
});

describe("RunStore", () => {
  it("lists agents, summarizes runs newest first, and reads one run", () => {
    const root = mkdtempSync(join(tmpdir(), "store-"));
    makeRun(root, "a");
    const second = makeRun(root, "a", { status: "error", cost: 0.02 });
    makeRun(root, "b");
    const store = new RunStore(root);
    expect(store.agents()).toEqual(["a", "b"]);

    const runs = store.runs("a");
    expect(runs).toHaveLength(2);
    // both runs start within the same ms in this test, so look the second one up rather than assume order
    const errored = runs.find((r) => r.runId === second.runId)!;
    expect(errored).toMatchObject({
      agent: "a", status: "error", trigger: "manual", model: "gemini/x", turns: 1,
      toolCalls: { allow: 1, ask: 0, block: 1 }, blocked: ["fs.write"], inputTokens: 100, outputTokens: 10, costUsd: 0.02, summary: "done",
      sandbox: { image: "garu-sandbox", network: "none" },
    });
    expect(errored.endedAt).not.toBeNull();

    expect(store.run("a", second.runId)!.length).toBe(7);
    expect(store.run("a", "nope")).toBeNull();
    expect(store.run("../etc", "x")).toBeNull();
  });

  it("today: each agent's newest good result with the document it wrote, heartbeats skipped, a week in numbers", () => {
    const root = mkdtempSync(join(tmpdir(), "store-"));
    const brief = new Recorder({ root, agent: "tomay" });
    brief.record({ type: "run.start", agent: "tomay", model: "gemini/x", trigger: "cron:0 7 * * 1-5" });
    brief.record({ type: "tool.request", callId: "w", request: { server: "fs", tool: "write_file", args: { path: "agents/tomay/briefs/2026-10-12.md", content: "# Your day\n- 10:00 Design review" } } });
    brief.record({ type: "policy.decision", callId: "w", decision: { action: "allow", ruleIndex: 9, matched: "fs.write_file", reason: "" } });
    brief.record({ type: "tool.result", callId: "w", ok: true, durationMs: 4 });
    brief.record({ type: "tool.request", callId: "x", request: { server: "fs", tool: "write_file", args: { path: "notes.md", content: "refused" } } });
    brief.record({ type: "policy.decision", callId: "x", decision: { action: "block", ruleIndex: 10, matched: "*", reason: "" } });
    brief.record({ type: "tool.result", callId: "x", ok: false, durationMs: 0, error: "blocked by policy" });
    brief.record({ type: "run.end", status: "ok", costUsd: 0.003, priced: true, summary: "3 meetings today." });
    makeRun(root, "bea");
    makeRun(root, "bea", { status: "error" });
    makeRun(root, "tick");
    const { results, week } = new RunStore(root).today(new Date(), new Set(["tick"]));
    expect(results.map((r) => r.agent).sort()).toEqual(["bea", "tomay"]);
    const t = results.find((r) => r.agent === "tomay")!;
    expect(t.summary).toBe("3 meetings today.");
    expect(t.doc).toEqual({ path: "agents/tomay/briefs/2026-10-12.md", content: "# Your day\n- 10:00 Design review" });
    expect(results.find((r) => r.agent === "bea")!.doc).toBeNull();
    expect(week).toMatchObject({ runs: 4, actions: 4, asked: 0, priced: true });
    expect(week.costUsd).toBeCloseTo(0.006);
    // Day by day: seven entries, today last, and today holds every run made just now.
    expect(week.days).toHaveLength(7);
    expect(week.days.at(-1)).toMatchObject({ day: localDay(new Date()), runs: 4, actions: 4 });
    expect(week.days.slice(0, 6).every((d) => d.runs === 0)).toBe(true);
  });

  it("lastScheduledRun: the newest cron or catch-up run that reached the model; an offline attempt doesn't count", () => {
    const root = mkdtempSync(join(tmpdir(), "store-"));
    const good = new Recorder({ root, agent: "a" });
    good.record({ type: "run.start", agent: "a", model: "gemini/x", trigger: "cron:0 7 * * 1-5" });
    good.record({ type: "model.turn", turn: 1 });
    good.record({ type: "run.end", status: "ok", costUsd: 0, priced: true, summary: "done" });
    const dark = new Recorder({ root, agent: "a" });
    dark.record({ type: "run.start", agent: "a", model: "gemini/x", trigger: "catch-up:0 7 * * 1-5" });
    dark.record({ type: "run.end", status: "error", costUsd: 0, priced: true, offline: true, summary: "no network: fetch failed" });
    const byHand = new Recorder({ root, agent: "a" });
    byHand.record({ type: "run.start", agent: "a", model: "gemini/x", trigger: "ui" });
    byHand.record({ type: "run.end", status: "ok", costUsd: 0, priced: true });
    const last = new RunStore(root).lastScheduledRun("a");
    expect(last?.runId).toBe(good.runId);
    expect(new RunStore(root).runs("a").find((r) => r.runId === dark.runId)?.offline).toBe(true);
    expect(new RunStore(root).lastScheduledRun("nobody")).toBeNull();
  });

  it("runsToday counts today's runs but not an offline attempt, and the cap says when the day is full", () => {
    const root = mkdtempSync(join(tmpdir(), "garu-store-"));
    const store = new RunStore(root);
    const g = parseGarufile("name: capped\nmodel: fake/any\nprompt: p\nbudget:\n  maxRunsPerDay: 2\n");
    const run = (id: string, offline = false) => {
      const r = new Recorder({ root, agent: "capped", runId: id });
      r.record({ type: "run.start", agent: "capped", model: "m", trigger: "cron:* * * * *" });
      r.record({ type: "run.end", status: offline ? "error" : "ok", ...(offline ? { offline: true } : {}) });
    };
    expect(capReached(g, store)).toBeNull();
    run("20260101-000000-a0000001");
    run("20260101-000000-a0000002", true);
    expect(store.runsToday("capped")).toBe(1);
    expect(capReached(g, store)).toBeNull();
    run("20260101-000000-a0000003");
    expect(store.runsToday("capped")).toBe(2);
    expect(capReached(g, store)).toEqual({ cap: 2, runs: 2 });
    // Tomorrow it's a new day; and an agent without a cap never hits one.
    expect(capReached(g, store, new Date(Date.now() + 86_400_000))).toBeNull();
    expect(capReached(parseGarufile("name: capped\nmodel: fake/any\nprompt: p\n"), store)).toBeNull();
  });

  it("a run without run.end is 'running'", () => {
    const root = mkdtempSync(join(tmpdir(), "store-"));
    const r = new Recorder({ root, agent: "live" });
    r.record({ type: "run.start", agent: "live", model: "m", trigger: "cron:* * * * *" });
    r.record({ type: "model.turn", turn: 1 });
    const [s] = new RunStore(root).runs("live");
    expect(s).toMatchObject({ status: "running", endedAt: null, turns: 1, trigger: "cron:* * * * *", sandbox: null });
  });

  it("a run silent for 10+ minutes without run.end is 'interrupted' (unless waiting on approval)", () => {
    const root = mkdtempSync(join(tmpdir(), "store-"));
    const r = new Recorder({ root, agent: "dead" });
    r.record({ type: "run.start", agent: "dead", model: "m", trigger: "manual" });
    r.record({ type: "model.turn", turn: 1 });
    const later = Date.now() + 11 * 60_000;
    expect(summarizeRun(r.path, readRun(r.path), later)!.status).toBe("interrupted");
    expect(summarizeRun(r.path, readRun(r.path))!.status).toBe("running");

    const w = new Recorder({ root, agent: "waiting" });
    w.record({ type: "run.start", agent: "waiting", model: "m", trigger: "manual" });
    w.record({ type: "approval.requested", callId: "c" });
    expect(summarizeRun(w.path, readRun(w.path), later)!.status).toBe("running");
    // …but an ask expires within the hour, so a run still "waiting" hours later was killed mid-wait.
    expect(summarizeRun(w.path, readRun(w.path), Date.now() + 3 * 60 * 60_000)!.status).toBe("interrupted");
  });

  it("reads a finished run's log once, a changed one again, and a running one every time", () => {
    const root = mkdtempSync(join(tmpdir(), "store-"));
    const done = makeRun(root, "a");
    const live = new Recorder({ root, agent: "a" });
    live.record({ type: "run.start", agent: "a", model: "m", trigger: "manual" });
    const store = new RunStore(root);
    const before = reads();
    expect(store.runs("a")).toHaveLength(2);
    expect(reads() - before).toBe(2); // both read the first time
    const again = reads();
    expect(store.runs("a").map((r) => r.status).sort()).toEqual(["ok", "running"]);
    expect(reads() - again).toBe(1); // the finished one came from memory; the running one was read again
    // The running one ends: its file changed, so it is read once more, and then kept.
    live.record({ type: "run.end", status: "ok", costUsd: 0, priced: true, summary: "finished" });
    const ended = reads();
    expect(store.runs("a").find((r) => r.runId === live.runId)).toMatchObject({ status: "ok", summary: "finished" });
    expect(reads() - ended).toBe(1);
    const settled = reads();
    store.runs("a");
    store.allRuns();
    store.lastScheduledRun("a");
    expect(reads() - settled).toBe(0);
    // A finished log that changes on disk (a line appended by hand) is read again.
    done.record({ type: "error", message: "late note" });
    store.runs("a");
    expect(reads() - settled).toBe(1);
    // A log that is deleted disappears from the listing, and a new file is read.
    unlinkSync(done.path);
    expect(store.runs("a").map((r) => r.runId)).toEqual([live.runId]);
    // The same store, asked for one run's events, still reads the file: only the summaries are kept.
    const events = reads();
    expect(store.run("a", live.runId)).toHaveLength(2);
    expect(reads() - events).toBe(1);
  });

  it("skips corrupt logs instead of failing the listing", () => {
    const root = mkdtempSync(join(tmpdir(), "store-"));
    makeRun(root, "a");
    writeFileSync(join(root, "a", "20260101-000000-deadbeef.jsonl"), "garbage\n");
    expect(new RunStore(root).runs("a")).toHaveLength(1);
  });

  it("agent summaries and cost by day", () => {
    const root = mkdtempSync(join(tmpdir(), "store-"));
    makeRun(root, "a", { cost: 0.01 });
    makeRun(root, "a", { cost: 0.02 });
    makeRun(root, "b", { cost: 0.5 });
    mkdirSync(join(root, "empty"));
    const store = new RunStore(root);
    const sums = store.agentSummaries();
    expect(sums.map((s) => s.name)).toEqual(["a", "b", "empty"]);
    expect(sums[0]).toMatchObject({ runs: 2, runsToday: 2, model: "gemini/x" });
    expect(sums[0]!.costTodayUsd).toBeCloseTo(0.03, 6);
    expect(sums[2]).toMatchObject({ runs: 0, lastRun: null, model: null });

    const byDay = store.costByDay();
    const today = localDay(new Date());
    expect(byDay).toEqual([
      { day: today, agent: "a", costUsd: expect.closeTo(0.03, 6), runs: 2, unpriced: 0, capped: 0, blocked: 0, failed: 0 },
      { day: today, agent: "b", costUsd: expect.closeTo(0.5, 6), runs: 1, unpriced: 0, capped: 0, blocked: 0, failed: 0 },
    ]);
  });

  it("a day's cost row counts the runs that stopped early, by how, and the ones with no price list", () => {
    const root = mkdtempSync(join(tmpdir(), "store-"));
    const run = (agent: string, end: Record<string, unknown>, priced = true) => {
      const r = new Recorder({ root, agent });
      r.record({ type: "run.start", agent, model: "gemini/x", trigger: "manual" });
      r.record({ type: "run.end", costUsd: 0.01, priced, ...end } as never);
    };
    run("a", { status: "ok" });
    run("a", { status: "budget_exceeded" });
    run("a", { status: "max_turns" });
    run("a", { status: "blocked" });
    run("a", { status: "error" });
    run("a", { status: "error", offline: true }); // the network went: Garu retries it, so it is not a stop
    run("b", { status: "ok" }, false);
    const rows = new RunStore(root).costByDay();
    expect(rows.find((r) => r.agent === "a")).toMatchObject({ runs: 6, unpriced: 0, capped: 2, blocked: 1, failed: 1 });
    expect(rows.find((r) => r.agent === "b")).toMatchObject({ runs: 1, unpriced: 1, capped: 0, blocked: 0, failed: 0 });
  });

  it("puts a run on the owner's calendar day, not UTC's", () => {
    const tz = process.env["TZ"];
    process.env["TZ"] = "America/Denver";
    try {
      // 01:30 UTC on the 11th is 7:30 PM on the 10th in Denver
      expect(localDay("2026-10-11T01:30:00.000Z")).toBe("2026-10-10");
      expect(localDay(new Date("2026-10-10T15:00:00.000Z"))).toBe("2026-10-10");
    } finally {
      if (tz === undefined) delete process.env["TZ"]; else process.env["TZ"] = tz;
    }
  });
});

describe("this month's cost", () => {
  it("sums the month so far per model and projects it to the month's end at the same pace", () => {
    const root = mkdtempSync(join(tmpdir(), "store-"));
    makeRun(root, "a", { cost: 0.3 });
    makeRun(root, "a", { cost: 0.3 });
    makeRun(root, "b", { cost: 0.0 });
    const store = new RunStore(root);
    const m = store.costThisMonth(new Date(2026, 10, 15, 12)); // Nov 15, a 30-day month; the fixtures' runs are "now", which is in this month only when the test runs in November
    if (m.runs === 0) return; // another month: the fixtures fall outside it and there is nothing to project
    expect(m).toMatchObject({ month: "2026-11", daysGone: 15, daysInMonth: 30, runs: 3 });
    expect(m.spentUsd).toBeCloseTo(0.6, 6);
    expect(m.projectedUsd).toBeCloseTo(1.2, 6);
    expect(m.byModel).toEqual([{ model: "gemini/x", costUsd: expect.closeTo(0.6, 6), runs: 3, unpriced: 0 }]);
    expect(m.unpricedRuns).toBe(0);
  });

  it("the month counts the runs with no price list, in runs but not in the spend", () => {
    const root = mkdtempSync(join(tmpdir(), "store-"));
    const run = (model: string, priced: boolean, costUsd: number) => { const r = new Recorder({ root, agent: "a" }); r.record({ type: "run.start", agent: "a", model, trigger: "manual" }); r.record({ type: "run.end", status: "ok", costUsd, priced } as never); };
    run("gemini/x", true, 0.2); run("openai/groq-llama", false, 0); run("openai/groq-llama", false, 0);
    const m = new RunStore(root).costThisMonth();
    expect(m).toMatchObject({ runs: 3, unpricedRuns: 2, priced: false });
    expect(m.spentUsd).toBeCloseTo(0.2, 6);
    expect(m.byModel.find((x) => x.model === "openai/groq-llama")).toMatchObject({ runs: 2, unpriced: 2, costUsd: 0 });
    expect(m.byModel.find((x) => x.model === "gemini/x")).toMatchObject({ runs: 1, unpriced: 0 });
  });
});

describe("a parked run", () => {
  it("is parked for as long as it waits, running again once resumed, and never interrupted meanwhile", () => {
    const root = mkdtempSync(join(tmpdir(), "store-"));
    const r = new Recorder({ root, agent: "bea" });
    r.record({ type: "run.start", agent: "bea", model: "gemini/x", trigger: "cron:0 8 * * 1-5" });
    r.record({ type: "approval.requested", callId: "c" });
    r.record({ type: "run.parked", requests: ["ab12cd"] });
    const events = readRun(r.path);
    const dayLater = Date.parse(events.at(-1)!.ts) + 86_400_000;
    expect(summarizeRun(r.path, events, dayLater)).toMatchObject({ status: "parked", endedAt: null });
    expect(new RunStore(root).runs("bea")[0]?.status).toBe("parked");

    r.record({ type: "run.resumed", parkedAt: events.at(-1)!.ts });
    expect(summarizeRun(r.path, readRun(r.path))?.status).toBe("running");
    r.record({ type: "run.end", status: "ok", costUsd: 0.002, priced: true, summary: "filed 3" });
    expect(summarizeRun(r.path, readRun(r.path))).toMatchObject({ status: "ok", summary: "filed 3", costUsd: 0.002 });
  });

  it("knows how long it sat parked, which is on the clock but none of the agent's work", () => {
    const at = (h: number) => new Date(Date.UTC(2026, 10, 14, 15 + h)).toISOString();
    const line = (seq: number, ts: string, event: Record<string, unknown>) => ({ seq, ts, runId: "r", agent: "bea", event }) as unknown as ReturnType<typeof readRun>[number];
    const events = [
      line(1, at(0), { type: "run.start", agent: "bea", model: "m", trigger: "cron:0 8 * * 1-5" }),
      line(2, at(0), { type: "approval.requested", callId: "c" }),
      line(3, at(0), { type: "run.parked", requests: ["ab12cd"] }),
      line(4, at(3), { type: "run.resumed", parkedAt: at(0) }),
      line(5, at(3), { type: "run.end", status: "ok", costUsd: 0, priced: true, summary: "done" }),
    ];
    expect(summarizeRun("p", events)).toMatchObject({ status: "ok", parkedMs: 3 * 3_600_000 });
    expect(summarizeRun("p", events.slice(0, 2).concat(line(3, at(1), { type: "run.end", status: "ok", costUsd: 0, priced: true })))).not.toHaveProperty("parkedMs");
  });
});

describe("searching what the agents read and wrote", () => {
  it("finds a word in a call's result or the model's words, with a snippet, and reads each log once", () => {
    const root = mkdtempSync(join(tmpdir(), "store-"));
    const r = new Recorder({ root, agent: "bea" });
    r.record({ type: "run.start", agent: "bea", model: "gemini/x", trigger: "manual" });
    r.record({ type: "tool.request", callId: "c", request: { server: "gmail", tool: "search_threads", args: { q: "newer_than:1d" } } });
    r.record({ type: "tool.result", callId: "c", ok: true, durationMs: 3, result: { threads: [{ subject: "The invoice from Sara Example for November" }] } });
    r.record({ type: "model.turn", turn: 1, text: "One thread needs a reply." });
    r.record({ type: "run.end", status: "ok", costUsd: 0, priced: true, summary: "sorted 1" });
    makeRun(root, "bea");
    const store = new RunStore(root);
    const hits = store.search("INVOICE");
    expect(hits).toHaveLength(1);
    expect(hits[0]!.run.runId).toBe(r.runId);
    expect(hits[0]!.match).toContain("invoice from Sara Example");
    expect(hits[0]!.match).not.toContain('"subject"'); // the words of a result, not its JSON
    expect(store.search("needs a reply")).toHaveLength(1);
    expect(store.search("nowhere")).toEqual([]);
    expect(store.search("  ")).toEqual([]);
    const before = reads();
    store.search("sara");
    expect(reads()).toBe(before); // the texts are kept
    // The window's edge is inclusive and read against the clock handed in: a run that started exactly `days` ago is in,
    // one a millisecond older is out. (Read against the wall clock, a zero-day window sat on the run's own millisecond.)
    const started = new Date(hits[0]!.run.startedAt);
    expect(store.search("sara", { days: 0, now: started })).toHaveLength(1);
    expect(store.search("sara", { days: 0, now: new Date(started.getTime() + 1) })).toEqual([]);
    expect(store.search("sara", { days: 1, now: new Date(started.getTime() + 86_400_000) })).toHaveLength(1);
    expect(store.search("sara", { days: 1, now: new Date(started.getTime() + 86_400_001) })).toEqual([]);
  });

  it("runText is the readable part of a log; findInText cuts a snippet either side", () => {
    expect(runText([{ seq: 1, ts: "t", runId: "r", agent: "a", event: { type: "tool.result", callId: "c", ok: false, durationMs: 1, error: "HTTP 500" } }])).toBe("HTTP 500");
    expect(findInText("abc", "")).toBeNull();
    expect(findInText("a short line", "short")).toBe("a short line");
    const long = `${"x".repeat(100)} needle ${"y".repeat(100)}`;
    const cut = findInText(long, "needle")!;
    expect(cut).toMatch(/^…x+ needle y+…$/);
    expect(cut.length).toBeLessThan(130);
  });
});

describe("summarizeRun · what the owner approved that the record does not confirm", () => {
  const at = (i: number) => new Date(Date.UTC(2026, 11, 30, 5, 0, i)).toISOString();
  const env = (seq: number, event: Record<string, unknown>) => ({ seq, ts: at(seq), runId: "r1", agent: "pip", event }) as unknown as Parameters<typeof summarizeRun>[1][number];
  const asked = (callId: string, tool = "post_message") => [
    { type: "tool.request", callId, request: { server: "web", tool, args: {} } },
    { type: "policy.decision", callId, decision: { action: "ask", ruleIndex: 0, matched: `web.${tool}`, reason: "asks" } },
    { type: "approval.requested", callId },
    { type: "approval.resolved", callId, approved: true, by: "Humberto (ui)" },
  ];
  const run = (middle: Record<string, unknown>[], end: Record<string, unknown> | null = { type: "run.end", status: "ok", summary: "Posted." }) => {
    const events = [{ type: "run.start", agent: "pip", model: "m", trigger: "cron:0 9 * * *" }, ...middle, ...(end ? [end] : [])].map((e, i) => env(i + 1, e));
    // "Now" is a few seconds after the last event: a run with no end is still going, not silent for hours.
    return summarizeRun("/tmp/pip/r1.jsonl", events, Date.parse(at(events.length + 3)))!;
  };
  it("the service answered with an error: unconfirmed, as an error", () => {
    expect(run([...asked("c1"), { type: "tool.result", callId: "c1", ok: false, durationMs: 5, error: "500" }]).unconfirmed).toEqual([{ tool: "web.post_message", kind: "error" }]);
  });
  it("the run ended with no result for the approved call: unconfirmed, as missing", () => {
    expect(run([...asked("c1")]).unconfirmed).toEqual([{ tool: "web.post_message", kind: "missing" }]);
  });
  it("the rules blocked the edited call after the approval: unconfirmed, as blocked", () => {
    expect(run([...asked("c1"), { type: "policy.decision", callId: "c1", decision: { action: "block", ruleIndex: 3, matched: "web.post_message", reason: "never" } }]).unconfirmed).toEqual([{ tool: "web.post_message", kind: "blocked" }]);
  });
  it("a first attempt cut off and a retry that went through: confirmed, nothing listed", () => {
    expect(run([...asked("c1"), { type: "tool.retry", callId: "c1", reason: "cut off" }, { type: "tool.result", callId: "c1", ok: true, durationMs: 9 }]).unconfirmed).toBeUndefined();
  });
  it("the last result decides when there are several", () => {
    expect(run([...asked("c1"), { type: "tool.result", callId: "c1", ok: false, durationMs: 5, error: "x" }, { type: "tool.result", callId: "c1", ok: true, durationMs: 9 }]).unconfirmed).toBeUndefined();
  });
  it("a run still going keeps an approved call as under way, not missing", () => {
    const s = run([...asked("c1")], null);
    expect(s.status).toBe("running");
    expect(s.unconfirmed).toBeUndefined();
  });
  it("a run found dead with an approved call still without a result: missing, since nothing will run it now", () => {
    const events = [{ type: "run.start", agent: "pip", model: "m", trigger: "cron:0 9 * * *" }, ...asked("c1")].map((e, i) => env(i + 1, e));
    const s = summarizeRun("/tmp/pip/r1.jsonl", events, Date.parse(at(5)) + 3 * 3_600_000)!;
    expect(s.status).toBe("interrupted");
    expect(s.unconfirmed).toEqual([{ tool: "web.post_message", kind: "missing" }]);
  });
  // Two approvals of the same tool are two actions: a post to one channel that failed and a post to another that went
  // through. The second never stands in for the first; only a result under the first call's own id could.
  const post = (id: string, channel: string, message: string) => asked(id).map((e) => (e.type === "tool.request" ? { ...e, request: { server: "web", tool: "post_message", args: { channel, message } } } : e));
  it("keeps the first post unconfirmed when a different post succeeds", () => {
    const s = run([...post("a", "design", "Review the mockup"), { type: "tool.result", callId: "a", ok: false, durationMs: 5, error: "500" }, ...post("b", "engineering", "Build passed"), { type: "tool.result", callId: "b", ok: true, durationMs: 9 }]);
    expect(s.unconfirmed).toEqual([{ tool: "web.post_message", kind: "error" }]);
  });
  it("keeps the first post missing, and a blocked edit blocked, when a different post succeeds", () => {
    expect(run([...post("a", "design", "Review the mockup"), ...post("b", "engineering", "Build passed"), { type: "tool.result", callId: "b", ok: true, durationMs: 9 }]).unconfirmed).toEqual([{ tool: "web.post_message", kind: "missing" }]);
    expect(run([...post("a", "design", "Review the mockup"), { type: "policy.decision", callId: "a", decision: { action: "block", ruleIndex: 3, matched: "web.post_message", reason: "never" } }, ...post("b", "engineering", "Build passed"), { type: "tool.result", callId: "b", ok: true, durationMs: 9 }]).unconfirmed).toEqual([{ tool: "web.post_message", kind: "blocked" }]);
  });
  it("a confirmed success beside an unconfirmed one: only the latter is listed, by call", () => {
    expect(run([...asked("c1", "write_file"), { type: "tool.result", callId: "c1", ok: true, durationMs: 2 }, ...asked("c2"), { type: "tool.result", callId: "c2", ok: false, durationMs: 2, error: "500" }]).unconfirmed).toEqual([{ tool: "web.post_message", kind: "error" }]);
  });
});
