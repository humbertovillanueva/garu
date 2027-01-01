/**
 * One control room per folder.
 *
 * Two processes on the same `.garu` (the login service and a `garu ui` in a terminal, or a `garu up`)
 * would both run every schedule and both resume every parked run, and an approved call would go out
 * twice. So the first one writes `.garu/garu.lock` with its pid and what it is, and a second one is
 * refused with that. A lock whose pid is gone (a crash, a kill) is replaced without a word, so a
 * crash never needs a hand to recover from; a release takes the file away only while it is still ours.
 */
import { closeSync, mkdirSync, openSync, readFileSync, unlinkSync, writeSync } from "node:fs";
import { dirname } from "node:path";

export interface LockInfo {
  pid: number;
  /** What holds the folder: a control room, or `garu up`. */
  kind: "ui" | "up";
  /** The control room's port, when it is one. */
  port?: number;
  startedAt: string;
}

/** The folder is held by a process that is still alive. */
export class FolderHeldError extends Error {
  constructor(readonly holder: LockInfo) {
    super(`this folder is already held by ${holder.kind === "ui" ? `a control room on port ${holder.port ?? "?"}` : "garu up"} (pid ${holder.pid}, since ${holder.startedAt})`);
    this.name = "FolderHeldError";
  }
}

/** Whether a process with this pid exists: a signal of 0 is a question, not a kill. EPERM means it exists and is someone else's. */
export function pidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** The lock file's content, or null when there is none or it cannot be read as one. */
export function readLock(path: string): LockInfo | null {
  try {
    const l = JSON.parse(readFileSync(path, "utf8")) as Partial<LockInfo>;
    return typeof l.pid === "number" && (l.kind === "ui" || l.kind === "up") && typeof l.startedAt === "string" ? (l as LockInfo) : null;
  } catch {
    return null;
  }
}

/** Who holds the folder, if anyone, and whether that process is still there. */
export function lockHolder(path: string, alive: (pid: number) => boolean = pidAlive): { holder: LockInfo; alive: boolean } | null {
  const holder = readLock(path);
  return holder ? { holder, alive: alive(holder.pid) } : null;
}

/**
 * Take the folder, or throw FolderHeldError with who has it. A lock left by a process that is gone, an
 * unreadable one, or one this very process wrote before, is replaced.
 */
export function claimFolder(path: string, info: Omit<LockInfo, "startedAt"> & { startedAt?: string }, opts: { alive?: (pid: number) => boolean } = {}): { info: LockInfo; release: () => void } {
  const alive = opts.alive ?? pidAlive;
  const mine: LockInfo = { ...info, startedAt: info.startedAt ?? new Date().toISOString() };
  mkdirSync(dirname(path), { recursive: true });
  for (let attempt = 0; attempt < 3; attempt++) {
    let fd: number;
    try {
      fd = openSync(path, "wx"); // exclusive: fails when the file exists, whoever is writing it
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
      const holder = readLock(path);
      if (holder && holder.pid !== mine.pid && alive(holder.pid)) throw new FolderHeldError(holder);
      // Gone, unreadable, or ours: take the file away and try again.
      try { unlinkSync(path); } catch { /* already gone */ }
      continue;
    }
    try {
      writeSync(fd, JSON.stringify(mine) + "\n");
    } finally {
      closeSync(fd);
    }
    return {
      info: mine,
      release: () => {
        const cur = readLock(path);
        if (cur && cur.pid === mine.pid && cur.startedAt === mine.startedAt) { try { unlinkSync(path); } catch { /* already gone */ } }
      },
    };
  }
  throw new Error(`could not take ${path}: another process keeps writing it`);
}
