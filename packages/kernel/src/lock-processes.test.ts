/**
 * The lock across real processes: every case below starts separate node processes on one folder, so the
 * pids are real and the races are real. The children run the built lock (packages/kernel/dist/lock.js),
 * built here when it is missing or older than the source.
 */
import { describe, expect, it, beforeAll } from "vitest";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { readLock } from "./lock.js";

const here = dirname(fileURLToPath(import.meta.url));
const dist = resolve(here, "..", "dist", "lock.js");
const src = resolve(here, "lock.ts");

/** A child that claims, reports, then does as told: exits at once, waits to be told to release, or dies. */
const CHILD = `
import { claimFolder, FolderHeldError, LockUnreadableError, LockContendedError } from ${JSON.stringify(dist)};
const [path, kind, mode] = process.argv.slice(2);
try {
  const lock = claimFolder(path, { pid: process.pid, kind, ...(kind === "ui" ? { port: 4000 } : {}) }, { heartbeatMs: 100, onLost: (h) => { process.stdout.write("lost " + (h ? h.pid : "none") + "\\n"); process.exit(4); } });
  process.stdout.write("took " + process.pid + "\\n");
  if (mode === "exit") process.exit(0);          // an interrupted start: the lock stays behind with a dead pid
  if (mode === "die") process.kill(process.pid, "SIGKILL");
  if (mode === "release") { lock.release(); process.stdout.write("released\\n"); process.exit(0); }
  process.stdin.on("data", () => { lock.release(); process.stdout.write("released\\n"); process.exit(0); });
} catch (e) {
  process.stdout.write((e instanceof FolderHeldError ? "held " + e.holder.pid : e instanceof LockUnreadableError ? "unreadable" : e instanceof LockContendedError ? "contended" : "error " + e.message) + "\\n");
  process.exit(3);
}
`;

let script: string;
beforeAll(() => {
  if (!existsSync(dist) || statSync(dist).mtimeMs < statSync(src).mtimeMs) execFileSync("npx", ["tsc", "-b", resolve(here, "..")], { stdio: "ignore" });
  script = join(mkdtempSync(join(tmpdir(), "lockchild-")), "child.mjs");
  writeFileSync(script, CHILD);
});

type Child = { pid: number; out: Promise<string>; stop: () => void };
function start(path: string, kind: "ui" | "up", mode: "exit" | "die" | "release" | "wait"): Child {
  const p = spawn(process.execPath, [script, path, kind, mode], { stdio: ["pipe", "pipe", "inherit"] });
  let buf = "";
  p.stdout.on("data", (d) => (buf += d));
  const out = new Promise<string>((r) => p.on("exit", () => r(buf.trim())));
  return { pid: p.pid!, out, stop: () => { p.stdin.write("go\n"); } };
}
const fresh = () => join(mkdtempSync(join(tmpdir(), "lockp-")), ".garu", "garu.lock");

describe("the lock across processes", () => {
  it("two control rooms starting at once: one takes the folder, the other is refused with its pid", async () => {
    const path = fresh();
    const a = start(path, "ui", "wait"), b = start(path, "ui", "wait");
    await new Promise((r) => setTimeout(r, 700));
    const holder = readLock(path);
    expect([a.pid, b.pid]).toContain(holder?.pid);
    a.stop(); b.stop();
    const outs = [await a.out, await b.out];
    expect(outs.filter((o) => o.startsWith("took")).length).toBe(1);
    expect(outs.filter((o) => o.startsWith("held")).length).toBe(1);
    expect(outs.find((o) => o.startsWith("held"))).toBe(`held ${holder?.pid}`);
  }, 15_000);

  it("a control room and garu up starting at once: one wins, whichever it is", async () => {
    const path = fresh();
    const a = start(path, "ui", "wait"), b = start(path, "up", "wait");
    await new Promise((r) => setTimeout(r, 700));
    a.stop(); b.stop();
    const outs = [await a.out, await b.out];
    expect(outs.map((o) => o.split(" ")[0]).sort()).toEqual(["held", "took"]);
  }, 15_000);

  it("an interrupted start and a kill leave a lock with a dead pid, which the next start replaces once it has sat a moment", async () => {
    const path = fresh();
    expect(await start(path, "ui", "exit").out).toMatch(/^took/);
    const dead = readLock(path)!;
    const t0 = Date.now();
    const next = start(path, "up", "release");
    expect(await next.out).toBe(`took ${next.pid}\nreleased`);
    expect(existsSync(path)).toBe(false);
    expect(dead.pid).not.toBe(next.pid);
    expect(Date.now() - t0).toBeGreaterThanOrEqual(2_500); // the floor: a fresh lock is never taken at once
    // killed, not exited: the same
    const k = start(path, "ui", "die");
    await k.out;
    expect(readLock(path)?.pid).toBe(k.pid);
    const after = start(path, "ui", "release");
    expect(await after.out).toBe(`took ${after.pid}\nreleased`);
  }, 15_000);

  it("an unreadable lock refuses every starter, and is left as it was", async () => {
    const path = fresh();
    execFileSync("mkdir", ["-p", dirname(path)]);
    writeFileSync(path, "{ half a lock");
    const a = start(path, "ui", "wait"), b = start(path, "up", "wait");
    expect(await a.out).toBe("unreadable");
    expect(await b.out).toBe("unreadable");
    expect(readFileSync(path, "utf8")).toBe("{ half a lock");
  }, 15_000);

  it("two late starters recovering one dead lock at once: exactly one takes the folder", async () => {
    const path = fresh();
    expect(await start(path, "ui", "exit").out).toMatch(/^took/);
    const a = start(path, "ui", "wait"), b = start(path, "up", "wait");
    await new Promise((r) => setTimeout(r, 5_000)); // past the floor
    const holder = readLock(path);
    expect([a.pid, b.pid]).toContain(holder?.pid);
    a.stop(); b.stop();
    const outs = [await a.out, await b.out];
    expect(outs.map((o) => o.split(" ")[0]).sort()).toEqual(["held", "took"]);
    expect(readdirSync(dirname(path)).filter((n) => n !== "garu.lock")).toEqual([]); // nothing left behind
  }, 15_000);

  it("a holder whose lock was taken is told and stops: never two", async () => {
    const path = fresh();
    const a = start(path, "ui", "wait");
    await new Promise((r) => setTimeout(r, 400));
    expect(readLock(path)?.pid).toBe(a.pid);
    // the only way the lock can change under a live holder: a hand, or a bug elsewhere; the holder must notice
    writeFileSync(path, JSON.stringify({ pid: 1, kind: "up", startedAt: "2027-01-01T08:00:00.000Z" }) + "\n");
    expect(await a.out).toBe(`took ${a.pid}\nlost 1`);
  }, 15_000);

  it("a clean shutdown frees the folder and the next start takes it", async () => {
    const path = fresh();
    const a = start(path, "ui", "wait");
    await new Promise((r) => setTimeout(r, 400));
    expect(readLock(path)?.pid).toBe(a.pid);
    a.stop();
    expect(await a.out).toBe(`took ${a.pid}\nreleased`);
    expect(existsSync(path)).toBe(false);
    const b = start(path, "ui", "release");
    expect(await b.out).toBe(`took ${b.pid}\nreleased`);
  }, 15_000);
});
