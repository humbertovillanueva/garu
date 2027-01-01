import { describe, expect, it } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { FolderHeldError, LockContendedError, LockUnreadableError, claimFolder, holderState, lockHolder, pidAlive, readLock, type LockInfo } from "./lock.js";

const fresh = () => join(mkdtempSync(join(tmpdir(), "lock-")), ".garu", "garu.lock");
const BOOT = new Date("2027-01-01T06:00:00.000Z");
/** Judges a test controls: no floor, no heartbeat, this boot, this computer, every pid alive unless said. */
const quick = { tries: 6, waitMs: 1, ageFloorMs: 0, heartbeatMs: 0, host: "mac", bootAt: BOOT, startOf: () => null, alive: () => true };
const write = (path: string, l: Partial<LockInfo>, ageMs = 0) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify({ host: "mac", bootAt: BOOT.toISOString(), ...l }) + "\n");
  if (ageMs) { const t = new Date(Date.now() - ageMs); utimesSync(path, t, t); }
};

describe("one control room per folder", () => {
  it("the first takes the folder, a second live one is refused with who has it, and a release frees it", () => {
    const path = fresh();
    const first = claimFolder(path, { pid: 1001, kind: "ui", port: 4000 }, quick);
    expect(readLock(path)).toMatchObject({ pid: 1001, kind: "ui", port: 4000, host: "mac" });
    expect(first.held()).toBe(true);
    let err: unknown;
    try { claimFolder(path, { pid: 1002, kind: "up" }, quick); } catch (e) { err = e; }
    expect(err).toBeInstanceOf(FolderHeldError);
    expect((err as FolderHeldError).holder).toMatchObject({ pid: 1001, kind: "ui", port: 4000 });
    expect((err as Error).message).toMatch(/control room on port 4000 \(pid 1001/);
    expect(lockHolder(path, quick)).toMatchObject({ holder: { pid: 1001 }, alive: true });
    first.release();
    expect(existsSync(path)).toBe(false);
    expect(first.held()).toBe(false);
    expect(lockHolder(path)).toBeNull();
    expect(readdirSync(dirname(path))).toEqual([]); // no temp file left behind
  });

  it("a lock whose process is gone is replaced without a word: a crash needs no hand", () => {
    const path = fresh();
    write(path, { pid: 1001, kind: "ui", port: 4000, startedAt: "2027-01-01T07:00:00.000Z" });
    const second = claimFolder(path, { pid: 1002, kind: "up" }, { ...quick, alive: (pid) => pid !== 1001 });
    expect(readLock(path)).toMatchObject({ pid: 1002, kind: "up" });
    expect(readdirSync(dirname(path))).toEqual(["garu.lock"]); // nothing moved aside left behind
    second.release();
  });

  it("a lock from before this boot, or from a reused pid, is over whatever the pid says", () => {
    const path = fresh();
    write(path, { pid: 1, kind: "ui", port: 4000, startedAt: "2026-12-30T07:00:00.000Z", bootAt: "2026-12-30T06:00:00.000Z" });
    expect(holderState(readLock(path)!, Date.now(), quick)).toBe("dead");
    expect(claimFolder(path, { pid: 1002, kind: "ui", port: 4000 }, quick).info.pid).toBe(1002);
    // the same pid, but the process wearing it now started after the lock was written
    write(path, { pid: 1001, kind: "ui", port: 4000, startedAt: "2027-01-01T07:00:00.000Z" });
    const reused = { ...quick, startOf: () => new Date("2027-01-01T08:00:00.000Z") };
    expect(holderState(readLock(path)!, Date.now(), reused)).toBe("dead");
    expect(claimFolder(path, { pid: 1003, kind: "ui", port: 4000 }, reused).info.pid).toBe(1003);
    // a process that started before the lock was written is the holder
    write(path, { pid: 1001, kind: "ui", port: 4000, startedAt: "2027-01-01T07:00:00.000Z" });
    expect(holderState(readLock(path)!, Date.now(), { ...quick, startOf: () => new Date("2027-01-01T06:59:00.000Z") })).toBe("alive");
  });

  it("a lock from another computer is alive while its lease is fresh, and over when the lease ran out", () => {
    const path = fresh();
    write(path, { pid: 77, kind: "ui", port: 4000, startedAt: "2027-01-01T07:00:00.000Z", host: "other" });
    let err: unknown;
    try { claimFolder(path, { pid: 1002, kind: "ui", port: 4000 }, { ...quick, alive: () => false, leaseMs: 60_000 }); } catch (e) { err = e; }
    expect(err).toBeInstanceOf(FolderHeldError);
    expect((err as Error).message).toMatch(/on other/);
    write(path, { pid: 77, kind: "ui", port: 4000, startedAt: "2027-01-01T07:00:00.000Z", host: "other" }, 120_000);
    expect(claimFolder(path, { pid: 1002, kind: "ui", port: 4000 }, { ...quick, alive: () => false, leaseMs: 60_000 }).info.pid).toBe(1002);
  });

  it("a lock that cannot be read, or is not a plain file, is never taken for a dead one: refused and named", () => {
    const path = fresh();
    mkdirSync(dirname(path), { recursive: true });
    for (const junk of ["", "not json", '{"pid":"x"}', "{\n", '{"pid":0,"kind":"ui","startedAt":"2027-01-01T07:00:00.000Z"}', '{"pid":-1,"kind":"ui","startedAt":"x"}', '{"pid":0.5,"kind":"up","startedAt":"2027-01-01T07:00:00.000Z"}', '{"pid":1e12,"kind":"ui","startedAt":"2027-01-01T07:00:00.000Z"}']) {
      writeFileSync(path, junk);
      let err: unknown;
      try { claimFolder(path, { pid: 1001, kind: "ui", port: 4000 }, quick); } catch (e) { err = e; }
      expect(err, JSON.stringify(junk)).toBeInstanceOf(LockUnreadableError);
      expect(readFileSync(path, "utf8")).toBe(junk); // left exactly as found
    }
    const dir = fresh(); mkdirSync(dir, { recursive: true });
    expect(() => claimFolder(dir, { pid: 1001, kind: "ui" }, quick)).toThrow(/it is a folder/);
    const link = fresh(); mkdirSync(dirname(link), { recursive: true }); symlinkSync("/nowhere", link);
    expect(() => claimFolder(link, { pid: 1001, kind: "ui" }, quick)).toThrow(/it is a link/);
  });

  it("a dead lock that is still fresh is not touched until it has sat a moment", () => {
    const path = fresh();
    write(path, { pid: 1001, kind: "ui", port: 4000, startedAt: "2027-01-01T07:00:00.000Z" });
    const dead = { ...quick, alive: () => false, ageFloorMs: 300 };
    expect(() => claimFolder(path, { pid: 1002, kind: "ui", port: 4000 }, { ...dead, tries: 3, waitMs: 10 })).toThrow(LockContendedError);
    expect(readLock(path)?.pid).toBe(1001); // untouched
    const t0 = Date.now();
    expect(claimFolder(path, { pid: 1002, kind: "ui", port: 4000 }, { ...dead, tries: 60, waitMs: 20 }).info.pid).toBe(1002);
    expect(Date.now() - t0).toBeGreaterThanOrEqual(250);
  });

  it("a lock swapped for a fresh one between the judgement and the move goes straight back, and the fresh holder is refused", () => {
    const path = fresh();
    write(path, { pid: 1001, kind: "ui", port: 4000, startedAt: "2027-01-01T07:00:00.000Z" });
    let swapped = false;
    const alive = (pid: number) => {
      if (pid === 1001 && !swapped) { // another start takes over right after this one judges 1001 dead
        swapped = true;
        write(path, { pid: 1005, kind: "up", startedAt: "2027-01-01T07:30:00.000Z" });
        return false;
      }
      return pid === 1005;
    };
    expect(() => claimFolder(path, { pid: 1002, kind: "ui", port: 4000 }, { ...quick, alive })).toThrow(FolderHeldError);
    expect(readLock(path)).toMatchObject({ pid: 1005, kind: "up" });
    expect(readdirSync(dirname(path))).toEqual(["garu.lock"]);
  });

  it("a release never takes another process's lock away, and a start this process already made is taken again", () => {
    const path = fresh();
    const mine = claimFolder(path, { pid: 1001, kind: "ui", port: 4000 }, quick);
    write(path, { pid: 1002, kind: "ui", port: 4000, startedAt: "2026-12-31T20:00:00.000Z" });
    mine.release();
    expect(readLock(path)?.pid).toBe(1002);
    write(path, { pid: 1001, kind: "ui", port: 4000, startedAt: "2026-12-31T20:00:00.000Z" });
    const again = claimFolder(path, { pid: 1001, kind: "ui", port: 4000, startedAt: "2026-12-31T20:00:00.000Z" }, quick);
    expect(again.info.startedAt).toBe("2026-12-31T20:00:00.000Z");
    expect(readLock(path)?.pid).toBe(1001);
  });

  it("the heartbeat renews the lease, and tells the holder once when its lock was taken", async () => {
    const path = fresh();
    let lost: LockInfo | null | undefined;
    const mine = claimFolder(path, { pid: 1001, kind: "ui", port: 4000 }, { ...quick, heartbeatMs: 15, onLost: (h) => (lost = h) });
    const old = new Date(Date.now() - 60_000); utimesSync(path, old, old);
    await new Promise((r) => setTimeout(r, 60));
    expect(Date.now() - (await import("node:fs")).statSync(path).mtimeMs).toBeLessThan(5_000); // renewed
    expect(lost).toBeUndefined();
    write(path, { pid: 1002, kind: "up", startedAt: "2027-01-01T08:00:00.000Z" });
    await new Promise((r) => setTimeout(r, 60));
    expect(lost).toMatchObject({ pid: 1002, kind: "up" });
    expect(mine.held()).toBe(false);
    mine.release();
    expect(readLock(path)?.pid).toBe(1002); // not ours to take away
  });

  it("leftovers of dead starts are swept after a minute", () => {
    const path = fresh();
    mkdirSync(dirname(path), { recursive: true });
    const old = new Date(Date.now() - 120_000);
    for (const n of ["garu.lock.123.abc.tmp", "garu.lock.stale.123.abc"]) { writeFileSync(join(dirname(path), n), "x"); utimesSync(join(dirname(path), n), old, old); }
    writeFileSync(join(dirname(path), "garu.lock.456.def.tmp"), "y"); // fresh: someone's start, left alone
    claimFolder(path, { pid: 1001, kind: "ui", port: 4000 }, quick).release();
    expect(readdirSync(dirname(path)).sort()).toEqual(["garu.lock.456.def.tmp"]);
  });

  it("asks the system about a pid: this process is alive, a pid no process has is not", () => {
    expect(pidAlive(process.pid)).toBe(true);
    expect(pidAlive(0)).toBe(false);
    expect(pidAlive(2 ** 22 - 1)).toBe(false);
  });
});
