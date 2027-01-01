import { describe, expect, it } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FolderHeldError, claimFolder, lockHolder, pidAlive, readLock } from "./lock.js";

const fresh = () => join(mkdtempSync(join(tmpdir(), "lock-")), ".garu", "garu.lock");

describe("one control room per folder", () => {
  it("the first takes the folder, a second live one is refused with who has it, and a release frees it", () => {
    const path = fresh();
    const first = claimFolder(path, { pid: 1001, kind: "ui", port: 4000 }, { alive: () => true });
    expect(readLock(path)).toMatchObject({ pid: 1001, kind: "ui", port: 4000 });
    let err: unknown;
    try { claimFolder(path, { pid: 1002, kind: "up" }, { alive: () => true }); } catch (e) { err = e; }
    expect(err).toBeInstanceOf(FolderHeldError);
    expect((err as FolderHeldError).holder).toMatchObject({ pid: 1001, kind: "ui", port: 4000 });
    expect((err as Error).message).toMatch(/control room on port 4000 \(pid 1001/);
    expect(lockHolder(path, () => true)).toMatchObject({ holder: { pid: 1001 }, alive: true });
    first.release();
    expect(existsSync(path)).toBe(false);
    expect(lockHolder(path)).toBeNull();
  });

  it("a lock left by a process that is gone is replaced without a word: a crash needs no hand", () => {
    const path = fresh();
    claimFolder(path, { pid: 1001, kind: "ui", port: 4000 }, { alive: () => true });
    const second = claimFolder(path, { pid: 1002, kind: "up" }, { alive: (pid) => pid !== 1001 });
    expect(readLock(path)).toMatchObject({ pid: 1002, kind: "up" });
    expect(second.info.pid).toBe(1002);
  });

  it("an unreadable lock is replaced, and a release never takes another process's lock away", () => {
    const path = fresh();
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, "not json");
    const mine = claimFolder(path, { pid: 1001, kind: "ui", port: 4000 }, { alive: () => true });
    expect(readLock(path)?.pid).toBe(1001);
    // Another process took over after our pid died and we come back late to release: theirs stays.
    writeFileSync(path, JSON.stringify({ pid: 1002, kind: "ui", port: 4000, startedAt: "2026-12-31T20:00:00.000Z" }) + "\n");
    mine.release();
    expect(readLock(path)?.pid).toBe(1002);
    expect(JSON.parse(readFileSync(path, "utf8")).pid).toBe(1002);
  });

  it("asks the system about a pid: this process is alive, a pid no process has is not", () => {
    expect(pidAlive(process.pid)).toBe(true);
    expect(pidAlive(0)).toBe(false);
    expect(pidAlive(2 ** 22 - 1)).toBe(false);
  });
});
