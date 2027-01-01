/**
 * One control room per folder.
 *
 * Two processes on the same `.garu` (the login service and a `garu ui` in a terminal, or a `garu up`)
 * would both run every schedule and both resume every parked run, and an approved call would go out
 * twice. So the first one writes `.garu/garu.lock` with its pid and what it is, and a second one is
 * refused with that. The file is made whole in one step (written beside, then linked into place), so
 * it is never seen half-written. A lock whose process is gone is replaced, under a short second lock
 * so two late starters never both replace it; a lock that cannot be read is not taken for a dead
 * one: the start is refused and the file is named, since a permission to run alone that cannot be
 * established is not a permission.
 */
import { closeSync, linkSync, mkdirSync, openSync, readFileSync, unlinkSync, writeSync } from "node:fs";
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

/** The lock file is there but says nothing that can be read: nobody can tell whether its owner lives. */
export class LockUnreadableError extends Error {
  constructor(readonly path: string) {
    super(`the lock at ${path} cannot be read, so it cannot be told whether another process holds this folder`);
    this.name = "LockUnreadableError";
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

/** Whether the file is there at all (readable or not). */
function present(path: string): boolean {
  try { closeSync(openSync(path, "r")); return true; } catch (e) { return (e as NodeJS.ErrnoException).code !== "ENOENT"; }
}

/** Who holds the folder, if anyone, and whether that process is still there. */
export function lockHolder(path: string, alive: (pid: number) => boolean = pidAlive): { holder: LockInfo; alive: boolean } | null {
  const holder = readLock(path);
  return holder ? { holder, alive: alive(holder.pid) } : null;
}

const same = (a: LockInfo | null, b: LockInfo) => Boolean(a && a.pid === b.pid && a.startedAt === b.startedAt);

/**
 * Create `path` with `info` in one step, or return false when a file is already there. The content is
 * written to a file beside it first and linked into place: whoever sees the lock sees all of it.
 */
function createWhole(path: string, info: LockInfo): boolean {
  const tmp = `${path}.${info.pid}.${process.hrtime.bigint().toString(36)}.tmp`;
  const fd = openSync(tmp, "wx");
  try {
    writeSync(fd, JSON.stringify(info) + "\n");
  } finally {
    closeSync(fd);
  }
  try {
    linkSync(tmp, path);
    return true;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "EEXIST") return false;
    throw e;
  } finally {
    try { unlinkSync(tmp); } catch { /* gone */ }
  }
}

const sleep = (ms: number) => { const until = Date.now() + ms; while (Date.now() < until) { /* a start waits a moment */ } };

export interface ClaimOptions {
  alive?: (pid: number) => boolean;
  /** How many times to look again before giving up on a lock that stays unreadable or keeps changing (default 20, 50 ms apart). */
  tries?: number;
  waitMs?: number;
}

/**
 * Take the folder, or throw: FolderHeldError with who has it, LockUnreadableError when the lock says
 * nothing readable. A lock left by a process that is gone is replaced; the replacement happens under a
 * second lock (`<path>.recover`, made the same way) so two processes recovering at once never both
 * succeed, and a recover lock whose own process died is removed. A lock this very process wrote
 * before (a start interrupted after the claim) is taken again.
 */
export function claimFolder(path: string, info: Omit<LockInfo, "startedAt"> & { startedAt?: string }, opts: ClaimOptions = {}): { info: LockInfo; release: () => void } {
  const alive = opts.alive ?? pidAlive;
  const tries = opts.tries ?? 20, waitMs = opts.waitMs ?? 50;
  const mine: LockInfo = { ...info, startedAt: info.startedAt ?? new Date().toISOString() };
  const recover = `${path}.recover`;
  mkdirSync(dirname(path), { recursive: true });
  let unreadable = 0;
  for (let attempt = 0; attempt < tries; attempt++) {
    if (createWhole(path, mine)) {
      // Ours only if what is there is what we wrote: a recovery could have swapped the file under us.
      if (same(readLock(path), mine)) return { info: mine, release: () => release(path, mine) };
      sleep(waitMs);
      continue;
    }
    const holder = readLock(path);
    if (!holder) {
      // Not readable: a writer is not the reason, since a lock is always whole. Look a few times, then refuse.
      if (!present(path)) continue; // gone between the two looks
      if (++unreadable >= 3) throw new LockUnreadableError(path);
      sleep(waitMs);
      continue;
    }
    if (holder.pid === mine.pid) { // this process, earlier: an interrupted start. Take it again.
      if (same(holder, mine)) return { info: mine, release: () => release(path, mine) };
      try { unlinkSync(path); } catch { /* gone */ }
      continue;
    }
    if (alive(holder.pid)) throw new FolderHeldError(holder);
    // Dead: replace it, but only one process at a time, and only if it is still the same dead lock.
    if (!createWhole(recover, mine)) {
      const r = readLock(recover);
      if (r && !alive(r.pid) && r.pid !== mine.pid) { try { unlinkSync(recover); } catch { /* gone */ } }
      sleep(waitMs);
      continue;
    }
    try {
      const again = readLock(path);
      if (again && again.pid === holder.pid && again.startedAt === holder.startedAt && !alive(again.pid)) { try { unlinkSync(path); } catch { /* gone */ } }
    } finally {
      try { unlinkSync(recover); } catch { /* gone */ }
    }
  }
  throw new Error(`could not take ${path}: the lock kept changing`);
}

/** Take the file away, but only while it is still this process's. */
function release(path: string, mine: LockInfo): void {
  if (same(readLock(path), mine)) { try { unlinkSync(path); } catch { /* already gone */ } }
}
