import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { RoutineStore, RoutineTicker, checkRoutine, dueRoutines, missedRoutines, nextFire, routineInput, type RoutineEvent } from "./routines.js";

const at = (iso: string) => new Date(iso);

describe("a routine", () => {
  it("is either repeating or once, to a named agent, with words", () => {
    expect(() => checkRoutine({ agent: "Tomay", message: "x", cron: "0 17 * * 5" })).toThrow(/name/);
    expect(() => checkRoutine({ agent: "tomay", message: "  ", cron: "0 17 * * 5" })).toThrow(/say what/);
    expect(() => checkRoutine({ agent: "tomay", message: "x" })).toThrow(/either/);
    expect(() => checkRoutine({ agent: "tomay", message: "x", cron: "0 17 * * 5", at: "2026-12-22T07:00:00Z" })).toThrow(/either/);
    expect(() => checkRoutine({ agent: "tomay", message: "x", cron: "not a cron" })).toThrow(/invalid cron/);
    expect(() => checkRoutine({ agent: "tomay", message: "x", at: "tomorrow-ish" })).toThrow(/not a time/);
    expect(() => checkRoutine({ agent: "tomay", message: "x", at: "2026-12-20T07:00:00Z" }, at("2026-12-21T07:00:00Z"))).toThrow(/already passed/);
    expect(() => checkRoutine({ agent: "tomay", message: "x", at: "2026-12-22T07:00:00Z" }, at("2026-12-21T07:00:00Z"))).not.toThrow();
  });

  it("knows when it fires next", () => {
    const now = at("2026-12-21T15:00:00Z"); // a Monday
    const once = { id: "r00000001", agent: "a", message: "m", at: "2026-12-22T14:00:00.000Z", createdAt: now.toISOString() };
    expect(nextFire(once, now)?.toISOString()).toBe("2026-12-22T14:00:00.000Z");
    expect(nextFire({ ...once, lastRunAt: "x" }, now)).toBeNull();
    expect(nextFire({ ...once, paused: true }, now)).toBeNull();
    expect(nextFire({ ...once, missed: true }, now)).toBeNull();
    const hourly = { id: "r00000002", agent: "a", message: "m", cron: "30 * * * *", createdAt: now.toISOString() };
    expect(nextFire(hourly, now)?.getTime()).toBe(at("2026-12-21T15:30:00Z").getTime());
  });

  it("is due once its time comes, inside the window; a one-off missed by more is marked, not fired", () => {
    const made = "2026-12-21T06:00:00.000Z";
    const once = { id: "r00000001", agent: "a", message: "m", at: "2026-12-21T07:00:00.000Z", createdAt: made };
    expect(dueRoutines([once], at("2026-12-21T06:59:00Z"))).toEqual([]);
    expect(dueRoutines([once], at("2026-12-21T07:00:30Z")).map((d) => d.dueAt.toISOString())).toEqual(["2026-12-21T07:00:00.000Z"]);
    expect(dueRoutines([once], at("2026-12-21T12:59:00Z"))).toHaveLength(1); // asleep for hours: still goes
    expect(dueRoutines([once], at("2026-12-21T13:01:00Z"))).toEqual([]); // past the window: not fired late
    expect(missedRoutines([once], at("2026-12-21T13:01:00Z"))).toHaveLength(1);
    expect(dueRoutines([{ ...once, lastRunAt: "2026-12-21T07:00:05.000Z" }], at("2026-12-21T07:10:00Z"))).toEqual([]);
    expect(dueRoutines([{ ...once, paused: true }], at("2026-12-21T07:10:00Z"))).toEqual([]);
  });

  it("a repeating one is due at each cron time after it was made and after its last run", () => {
    // Hourly, so the test reads the same in any time zone (a cron is this computer's time).
    const hourly = { id: "r00000002", agent: "a", message: "m", cron: "0 * * * *", createdAt: "2026-12-21T08:00:30.000Z" };
    expect(dueRoutines([hourly], at("2026-12-21T08:30:00Z"))).toEqual([]); // 8:00 was before it existed
    expect(dueRoutines([hourly], at("2026-12-21T09:00:10Z")).map((d) => d.dueAt.toISOString())).toEqual(["2026-12-21T09:00:00.000Z"]);
    expect(dueRoutines([{ ...hourly, lastRunAt: "2026-12-21T09:00:12.000Z" }], at("2026-12-21T09:05:00Z"))).toEqual([]);
    // Asleep from 9 to 12:30: one catch-up, for the latest hour missed, not three.
    expect(dueRoutines([{ ...hourly, lastRunAt: "2026-12-21T09:00:12.000Z" }], at("2026-12-21T12:30:00Z")).map((d) => d.dueAt.toISOString())).toEqual(["2026-12-21T12:00:00.000Z"]);
  });

  it("is kept as a file: added, listed, changed, fired, removed", () => {
    const store = new RoutineStore(join(mkdtempSync(join(tmpdir(), "garu-routines-")), "routines"));
    expect(store.list()).toEqual([]);
    const now = at("2026-12-21T15:00:00Z");
    const r = store.add({ agent: "tomay", message: "  Write the week's summary. ", cron: "0 17 * * 5" }, now);
    expect(r.id).toMatch(/^r[0-9a-f]{8}$/);
    expect(r.message).toBe("Write the week's summary.");
    const once = store.add({ agent: "rook", message: "Check the repo.", at: "2026-12-22T07:00:00-07:00" }, at("2026-12-21T15:00:01Z"));
    expect(once.at).toBe("2026-12-22T14:00:00.000Z");
    expect(store.list().map((x) => x.id)).toEqual([r.id, once.id]);
    expect(store.get(r.id)?.agent).toBe("tomay");
    expect(store.get("nope")).toBeNull();
    expect(store.update(r.id, { paused: true }).paused).toBe(true);
    expect(store.update(r.id, { paused: false }).paused).toBeUndefined();
    expect(store.update(r.id, { message: "Shorter." }).message).toBe("Shorter.");
    expect(() => store.update(r.id, { cron: "bad" })).toThrow(/invalid cron/);
    expect(() => store.update("r00000009", { paused: true })).toThrow(/no routine/);
    store.fired(r.id, "run-1", at("2026-12-25T17:00:03Z"));
    expect(store.get(r.id)).toMatchObject({ lastRunAt: "2026-12-25T17:00:03.000Z", lastRunId: "run-1" });
    store.fired(once.id, "run-2");
    expect(store.get(once.id)).toBeNull(); // a one-off that ran is gone
    expect(store.remove(r.id)).toBe(true);
    expect(store.remove(r.id)).toBe(false);
    expect(store.list()).toEqual([]);
  });

  it("marks a one-off missed by more than the window", () => {
    const store = new RoutineStore(join(mkdtempSync(join(tmpdir(), "garu-routines-")), "routines"));
    const r = store.add({ agent: "rook", message: "m", at: "2026-12-21T07:00:00Z" }, at("2026-12-21T06:00:00Z"));
    expect(store.markMissed(at("2026-12-21T12:00:00Z"))).toEqual([]);
    expect(store.markMissed(at("2026-12-21T14:00:00Z")).map((x) => x.id)).toEqual([r.id]);
    expect(store.get(r.id)?.missed).toBe(true);
    expect(dueRoutines(store.list(), at("2026-12-21T14:00:00Z"))).toEqual([]);
  });

  it("frames the owner's words for the model", () => {
    expect(routineInput({ id: "r00000001", agent: "a", message: "Check the repo.", createdAt: "x" })).toContain("A routine of your owner's says:\n\nCheck the repo.");
  });
});

describe("the ticker", () => {
  it("fires what is due once, waits on a busy agent, skips an agent that is gone, and keeps the run id", async () => {
    const store = new RoutineStore(join(mkdtempSync(join(tmpdir(), "garu-routines-")), "routines"));
    const made = at("2026-12-21T06:00:00Z");
    // Made a second apart, so the list (and the events below) come in this order on every machine.
    const once = store.add({ agent: "rook", message: "Check the repo.", at: "2026-12-21T07:00:00Z" }, made);
    const hourly = store.add({ agent: "tomay", message: "Hourly.", cron: "0 * * * *" }, at("2026-12-21T06:00:01Z"));
    const gone = store.add({ agent: "nobody", message: "x", at: "2026-12-21T07:00:00Z" }, at("2026-12-21T06:00:02Z"));
    const events: RoutineEvent[] = [];
    const runs: { agent: string; input: string; dueAt?: Date }[] = [];
    let busy = new Set<string>();
    let clock = at("2026-12-21T07:00:20Z");
    const ticker = new RoutineTicker({
      store, everyMs: 0, now: () => clock,
      hasAgent: (n) => n !== "nobody",
      isBusy: (n) => busy.has(n),
      run: async (r, input, dueAt) => { runs.push({ agent: r.agent, input, ...(dueAt ? { dueAt } : {}) }); return { runId: `run-${r.agent}` }; },
      onEvent: (e) => events.push(e),
    });
    busy = new Set(["tomay"]);
    expect(ticker.check()).toBe(1); // rook's one-off; tomay busy; nobody gone
    expect(runs.map((r) => r.agent)).toEqual(["rook"]);
    expect(runs[0]!.input).toContain("Check the repo.");
    expect(runs[0]!.dueAt).toBeUndefined(); // 20 s after its time is on time
    expect(events.map((e) => e.type)).toEqual(["fire", "skip.busy", "skip.gone"]);
    await new Promise((r) => setTimeout(r, 25)); // the run promise settles and the store is written
    expect(store.get(once.id)).toBeNull(); // the one-off is gone
    expect(events.at(-1)).toMatchObject({ type: "done", runId: "run-rook" });
    // Same minute again: nothing fires twice.
    expect(ticker.check()).toBe(0);
    // Tomay free, an hour and a half later: the 8:00 fire goes, marked late, with when it was due.
    busy = new Set();
    clock = at("2026-12-21T08:30:00Z");
    expect(ticker.check()).toBe(1);
    expect(runs.at(-1)).toMatchObject({ agent: "tomay", dueAt: at("2026-12-21T08:00:00Z") });
    await new Promise((r) => setTimeout(r, 25)); // the run promise settles and the store is written
    expect(store.get(hourly.id)).toMatchObject({ lastRunAt: "2026-12-21T08:00:00.000Z", lastRunId: "run-tomay" });
    // The one for the agent that is gone is still there, and after the window it is marked missed.
    expect(store.get(gone.id)?.missed).toBeUndefined();
    clock = at("2026-12-21T13:30:00Z");
    ticker.check();
    expect(store.get(gone.id)?.missed).toBe(true);
    expect(events.some((e) => e.type === "missed")).toBe(true);
  });
});
