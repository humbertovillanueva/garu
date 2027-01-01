/**
 * One control room per folder.
 *
 * Two processes on the same `.garu` (the login service and a `garu ui` in a terminal, or a `garu up`)
 * would both run every schedule and both resume every parked run, and an approved call would go out
 * twice. So the first one writes `.garu/garu.lock` with who it is, and a second one is refused with
 * that. The rules, in order of what can go wrong:
 *
 * - The file is made whole in one step (written beside, then linked into place; exclusive create where
 *   the filesystem has no hard links), so nobody sees it half-written. A file that says nothing readable,
 *   or is not a plain file, never counts as a dead owner: the start is refused and the file is named.
 * - The holder is its pid, its start, the boot it started in and the computer it runs on. It is dead when
 *   its pid is gone, when it started before this boot, when the process now wearing its pid started
 *   after the lock was written (a reused pid), or, for another computer, when its lease ran out.
 * - A dead lock is replaced by moving it aside (one mover wins), checking the moved file is the one that
 *   was judged (else it goes straight back), and only once it has sat unchanged for a few seconds, so a
 *   lock mid-flight is never touched.
 * - The holder renews its lease every few seconds and checks the lock is still its own; a holder whose
 *   lock was taken is told, and stops, so there are never two.
 */
import { closeSync, fsyncSync, linkSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, unlinkSync, utimesSync, writeSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { hostname, uptime } from "node:os";
import { spawnSync } from "node:child_process";

export interface LockInfo {
  pid: number;
  /** What holds the folder: a control room, or `garu up`. */
  kind: "ui" | "up";
  /** The control room's port, when it is one. */
  port?: number;
  startedAt: string;
  /** The computer, and the instant it booted: a lock from another boot is over whatever its pid says. */
  host?: string;
  bootAt?: string;
}

/** The folder is held by a process that is still alive. */
export class FolderHeldError extends Error {
  constructor(readonly holder: LockInfo) {
    super(`this folder is already held by ${holder.kind === "ui" ? `a control room on port ${holder.port ?? "?"}` : "garu up"} (pid ${holder.pid}, since ${holder.startedAt}${holder.host ? `, on ${holder.host}` : ""})`);
    this.name = "FolderHeldError";
  }
}

/** The lock file is there but says nothing that can be read, or is not a plain file: nobody can tell whether its owner lives. */
export class LockUnreadableError extends Error {
  constructor(readonly path: string, readonly why: string) {
    super(`the lock at ${path} cannot be read (${why}), so it cannot be told whether another process holds this folder`);
    this.name = "LockUnreadableError";
  }
}

/** The lock kept changing under the starter for as long as it looked: refused rather than guessed. */
export class LockContendedError extends Error {
  constructor(readonly path: string) {
    super(`the lock at ${path} kept changing while this start looked at it`);
    this.name = "LockContendedError";
  }
}

/** A lock younger than this is never taken over, whatever it says: it may be mid-flight. */
export const AGE_FLOOR_MS = 3_000;
/** How often a holder renews its lease and checks the lock is still its own. */
export const HEARTBEAT_MS = 15_000;
/** A lock from another computer whose lease is older than this is over. */
export const LEASE_MS = 120_000;
/** The largest pid any supported system hands out. */
const PID_MAX = 2 ** 22;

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

/** When the process with this pid started, from `ps`; null when that cannot be told (then the pid counts as the holder). */
export function processStart(pid: number): Date | null {
  if (process.platform === "win32") return null;
  try {
    const r = spawnSync("ps", ["-o", "lstart=", "-p", String(pid)], { encoding: "utf8", timeout: 2_000 });
    if (r.status !== 0) return null;
    const d = new Date(r.stdout.trim());
    return Number.isNaN(d.getTime()) ? null : d;
  } catch {
    return null;
  }
}

/** The instant this computer booted, from its uptime. */
export function bootInstant(now = Date.now()): Date {
  return new Date(now - uptime() * 1000);
}

/** The lock file's content, or null when it cannot be read as one: a pid must be a real pid. */
export function readLock(path: string): LockInfo | null {
  try {
    const l = JSON.parse(readFileSync(path, "utf8")) as Partial<LockInfo>;
    const pidOk = typeof l.pid === "number" && Number.isInteger(l.pid) && l.pid > 0 && l.pid <= PID_MAX;
    const ok = pidOk && (l.kind === "ui" || l.kind === "up") && typeof l.startedAt === "string" && !Number.isNaN(Date.parse(l.startedAt))
      && (l.host === undefined || typeof l.host === "string") && (l.bootAt === undefined || (typeof l.bootAt === "string" && !Number.isNaN(Date.parse(l.bootAt))));
    return ok ? (l as LockInfo) : null;
  } catch {
    return null;
  }
}

/** What is at the path: nothing, a plain file (with its change time), or something else. */
function at(path: string): { kind: "none" } | { kind: "file"; mtimeMs: number } | { kind: "other"; what: string } {
  try {
    const st = lstatSync(path);
    if (st.isFile()) return { kind: "file", mtimeMs: st.mtimeMs };
    return { kind: "other", what: st.isDirectory() ? "it is a folder" : st.isSymbolicLink() ? "it is a link" : st.isFIFO() ? "it is a pipe" : "it is not a plain file" };
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return { kind: "none" };
    return { kind: "other", what: (e as Error).message };
  }
}

export interface Judges {
  alive?: (pid: number) => boolean;
  startOf?: (pid: number) => Date | null;
  host?: string;
  bootAt?: Date;
  now?: () => number;
  leaseMs?: number;
}

/** Whether the holder a lock names is still there. */
export function holderState(holder: LockInfo, mtimeMs: number, j: Judges = {}): "alive" | "dead" {
  const now = j.now ?? Date.now;
  const host = j.host ?? hostname();
  if (holder.host && holder.host !== host) return now() - mtimeMs > (j.leaseMs ?? LEASE_MS) ? "dead" : "alive";
  const boot = (j.bootAt ?? bootInstant(now())).getTime();
  if (holder.bootAt && Date.parse(holder.bootAt) < boot - 60_000) return "dead";
  if (!(j.alive ?? pidAlive)(holder.pid)) return "dead";
  const started = (j.startOf ?? processStart)(holder.pid);
  if (started && started.getTime() > Date.parse(holder.startedAt) + 5_000) return "dead"; // the pid was handed out again
  return "alive";
}

/** Who holds the folder, if anyone, and whether that process is still there. */
export function lockHolder(path: string, j: Judges = {}): { holder: LockInfo; alive: boolean } | null {
  const holder = readLock(path);
  if (!holder) return null;
  const here = at(path);
  return { holder, alive: here.kind === "file" ? holderState(holder, here.mtimeMs, j) === "alive" : true };
}

const same = (a: LockInfo | null, b: LockInfo) => Boolean(a && a.pid === b.pid && a.startedAt === b.startedAt);

const sleepSync = (ms: number) => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Math.max(1, ms)); };

/**
 * Create `path` with `info` in one step, or return false when a file is already there. The content is
 * written beside and linked into place; where the filesystem has no hard links, an exclusive create.
 */
function createWhole(path: string, info: LockInfo): boolean {
  const tmp = `${path}.${info.pid}.${process.hrtime.bigint().toString(36)}.tmp`;
  const write = (fd: number) => { try { writeSync(fd, JSON.stringify(info) + "\n"); fsyncSync(fd); } finally { closeSync(fd); } };
  write(openSync(tmp, "wx"));
  try {
    linkSync(tmp, path);
    return true;
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if (code === "EEXIST") return false;
    if (code !== "ENOTSUP" && code !== "EPERM" && code !== "EXDEV" && code !== "EINVAL" && code !== "ENOSYS" && code !== "EOPNOTSUPP") throw e;
    // No hard links here (exFAT, some network mounts): an exclusive create, read back before it counts.
    try { write(openSync(path, "wx")); return true; } catch (e2) { if ((e2 as NodeJS.ErrnoException).code === "EEXIST") return false; throw e2; }
  } finally {
    try { unlinkSync(tmp); } catch { /* gone */ }
  }
}

/** Leftovers of starts that died mid-way (a temp file, a lock moved aside), older than a minute: swept. */
function sweep(path: string, now: number): void {
  const dir = dirname(path), base = basename(path);
  let names: string[];
  try { names = readdirSync(dir); } catch { return; }
  for (const n of names) {
    if (!n.startsWith(`${base}.`) || !(n.endsWith(".tmp") || n.includes(".stale."))) continue;
    const p = join(dir, n);
    try { if (now - lstatSync(p).mtimeMs > 60_000) unlinkSync(p); } catch { /* gone */ }
  }
}

export interface ClaimOptions extends Judges {
  /** How many times to look again (default 40, 100 ms apart) before giving up on a lock that stays unreadable or keeps changing. */
  tries?: number;
  waitMs?: number;
  ageFloorMs?: number;
  /** The lease renewal; 0 turns it off (tests). */
  heartbeatMs?: number;
  /** Called once when the heartbeat finds the lock is no longer this process's: stop, there is another holder. */
  onLost?: (holder: LockInfo | null) => void;
}

export interface Claim {
  info: LockInfo;
  /** Take the file away, but only while it is still this process's; stops the heartbeat. */
  release: () => void;
  /** Whether the lock on disk is still this process's. */
  held: () => boolean;
}

/**
 * Take the folder, or throw: FolderHeldError with who has it, LockUnreadableError when the lock says
 * nothing readable or is not a plain file, LockContendedError when it kept changing for as long as this
 * start looked.
 */
export function claimFolder(path: string, info: Omit<LockInfo, "startedAt" | "host" | "bootAt"> & { startedAt?: string }, opts: ClaimOptions = {}): Claim {
  const now = opts.now ?? Date.now;
  const tries = opts.tries ?? 40, waitMs = opts.waitMs ?? 100, floor = opts.ageFloorMs ?? AGE_FLOOR_MS;
  const mine: LockInfo = { ...info, startedAt: info.startedAt ?? new Date(now()).toISOString(), host: opts.host ?? hostname(), bootAt: (opts.bootAt ?? bootInstant(now())).toISOString() };
  mkdirSync(dirname(path), { recursive: true });
  sweep(path, now());
  let unreadable = 0;
  for (let attempt = 0; attempt < tries; attempt++) {
    if (createWhole(path, mine)) {
      if (same(readLock(path), mine)) return claimed(path, mine, opts);
      sleepSync(waitMs);
      continue;
    }
    const here = at(path);
    if (here.kind === "none") continue;
    if (here.kind === "other") throw new LockUnreadableError(path, here.what);
    const holder = readLock(path);
    if (!holder) {
      // Not readable: a whole write leaves no half file for long. Look a few times, then refuse.
      if (++unreadable >= 3) throw new LockUnreadableError(path, "it does not say who holds the folder");
      sleepSync(waitMs);
      continue;
    }
    if (same(holder, mine)) return claimed(path, mine, opts); // this very start, interrupted after the claim
    if (holderState(holder, here.mtimeMs, opts) === "alive") throw new FolderHeldError(holder);
    // Dead. Not while it is fresh: a lock written a moment ago may be another start's, mid-flight.
    if (now() - here.mtimeMs < floor) { sleepSync(waitMs); continue; }
    // Move it aside (one mover wins), and check the moved file is the one that was judged; else it goes back.
    const aside = `${path}.stale.${mine.pid}.${process.hrtime.bigint().toString(36)}`;
    try {
      renameSync(path, aside);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") continue;
      throw e;
    }
    const moved = readLock(aside);
    if (!same(moved, holder)) {
      try { linkSync(aside, path); } catch (e) { const c = (e as NodeJS.ErrnoException).code; if (c !== "EEXIST") { try { renameSync(aside, path); } catch { /* a newer lock is there */ } } }
      try { unlinkSync(aside); } catch { /* gone */ }
      sleepSync(waitMs);
      continue;
    }
    try { unlinkSync(aside); } catch { /* gone */ }
  }
  throw new LockContendedError(path);
}

function claimed(path: string, mine: LockInfo, opts: ClaimOptions): Claim {
  const held = () => same(readLock(path), mine);
  let timer: NodeJS.Timeout | undefined;
  const beat = opts.heartbeatMs ?? HEARTBEAT_MS;
  if (beat > 0) {
    timer = setInterval(() => {
      if (held()) { try { const t = new Date(); utimesSync(path, t, t); } catch { /* the check next time says */ } return; }
      clearInterval(timer);
      opts.onLost?.(readLock(path));
    }, beat);
    timer.unref();
  }
  return {
    info: mine,
    held,
    release: () => {
      if (timer) clearInterval(timer);
      if (held()) { try { unlinkSync(path); } catch { /* already gone */ } }
    },
  };
}
