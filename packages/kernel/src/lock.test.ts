import { describe, expect, it } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { FolderHeldError, LockUnreadableError, claimFolder, lockHolder, pidAlive, readLock } from "./lock.js";

const fresh = () => join(mkdtempSync(join(tmpdir(), "lock-")), ".garu", "garu.lock");
const quick = { tries: 4, waitMs: 1 };

describe("one control room per folder", () => {
  it("the first takes the folder, a second live one is refused with who has it, and a release frees it", () => {
    const path = fresh();
    const first = claimFolder(path, { pid: 1001, kind: "ui", port: 4000 }, { alive: () => true, ...quick });
    expect(readLock(path)).toMatchObject({ pid: 1001, kind: "ui", port: 4000 });
    let err: unknown;
    try { claimFolder(path, { pid: 1002, kind: "up" }, { alive: () => true, ...quick }); } catch (e) { err = e; }
    expect(err).toBeInstanceOf(FolderHeldError);
    expect((err as FolderHeldError).holder).toMatchObject({ pid: 1001, kind: "ui", port: 4000 });
    expect((err as Error).message).toMatch(/control room on port 4000 \(pid 1001/);
    expect(lockHolder(path, () => true)).toMatchObject({ holder: { pid: 1001 }, alive: true });
    first.release();
    expect(existsSync(path)).toBe(false);
    expect(lockHolder(path)).toBeNull();
    expect(readdirSync(dirname(path))).toEqual([]); // no temp file left behind
  });

  it("a lock left by a process that is gone is replaced without a word: a crash needs no hand", () => {
    const path = fresh();
    claimFolder(path, { pid: 1001, kind: "ui", port: 4000 }, { alive: () => true, ...quick });
    const second = claimFolder(path, { pid: 1002, kind: "up" }, { alive: (pid) => pid !== 1001, ...quick });
    expect(readLock(path)).toMatchObject({ pid: 1002, kind: "up" });
    expect(second.info.pid).toBe(1002);
    expect(existsSync(`${path}.recover`)).toBe(false);
  });

  it("a lock that cannot be read is not taken for a dead one: the start is refused and the file named", () => {
    const path = fresh();
    mkdirSync(dirname(path), { recursive: true });
    for (const junk of ["", "not json", '{"pid":"x"}', "{\n"]) {
      writeFileSync(path, junk);
      let err: unknown;
      try { claimFolder(path, { pid: 1001, kind: "ui", port: 4000 }, { alive: () => true, ...quick }); } catch (e) { err = e; }
      expect(err, JSON.stringify(junk)).toBeInstanceOf(LockUnreadableError);
      expect((err as LockUnreadableError).path).toBe(path);
      expect(readFileSync(path, "utf8")).toBe(junk); // left exactly as found
    }
  });

  it("a release never takes another process's lock away, and a start this process already made is taken again", () => {
    const path = fresh();
    const mine = claimFolder(path, { pid: 1001, kind: "ui", port: 4000 }, { alive: () => true, ...quick });
    // Another process took over after our pid died and we come back late to release: theirs stays.
    writeFileSync(path, JSON.stringify({ pid: 1002, kind: "ui", port: 4000, startedAt: "2026-12-31T20:00:00.000Z" }) + "\n");
    mine.release();
    expect(readLock(path)?.pid).toBe(1002);
    // An interrupted start: the same process claims again and gets its own lock back.
    writeFileSync(path, JSON.stringify({ pid: 1001, kind: "ui", port: 4000, startedAt: "2026-12-31T20:00:00.000Z" }) + "\n");
    const again = claimFolder(path, { pid: 1001, kind: "ui", port: 4000, startedAt: "2026-12-31T20:00:00.000Z" }, { alive: () => true, ...quick });
    expect(again.info.startedAt).toBe("2026-12-31T20:00:00.000Z");
    expect(readLock(path)?.pid).toBe(1001);
  });

  it("a recover lock left by a process that died mid-recovery does not block the next one", () => {
    const path = fresh();
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, JSON.stringify({ pid: 1001, kind: "ui", port: 4000, startedAt: "2026-12-31T20:00:00.000Z" }) + "\n");
    writeFileSync(`${path}.recover`, JSON.stringify({ pid: 1003, kind: "up", startedAt: "2026-12-31T20:00:01.000Z" }) + "\n");
    const taken = claimFolder(path, { pid: 1002, kind: "up" }, { alive: () => false, tries: 10, waitMs: 1 });
    expect(taken.info.pid).toBe(1002);
    expect(readLock(path)?.pid).toBe(1002);
    expect(existsSync(`${path}.recover`)).toBe(false);
  });

  it("asks the system about a pid: this process is alive, a pid no process has is not", () => {
    expect(pidAlive(process.pid)).toBe(true);
    expect(pidAlive(0)).toBe(false);
    expect(pidAlive(2 ** 22 - 1)).toBe(false);
  });
});
