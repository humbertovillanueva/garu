import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { backupName, listBackups, peekBackup, planBackup, pruneBackups, restoreBackup, writeBackup } from "./backup.js";

function seed(root: string): void {
  for (const d of ["runs/bea", "inbox", "memory", "auth"]) mkdirSync(join(root, ".garu", d), { recursive: true });
  writeFileSync(join(root, ".garu", "runs", "bea", "r1.jsonl"), "{}\n");
  writeFileSync(join(root, ".garu", "runs", "bea", "r2.jsonl"), "{}\n");
  writeFileSync(join(root, ".garu", "inbox", "a1.json"), "{}");
  writeFileSync(join(root, ".garu", "memory", "bea.md"), "- 2026-11-17 · a note\n");
  writeFileSync(join(root, ".garu", "auth", "x.json"), "{}");
  writeFileSync(join(root, ".garu", "ui-token"), "tok");
  writeFileSync(join(root, ".garu", "ui.log"), "lots of log\n");
}

describe("garu backup and restore", () => {
  it("plans what goes in, leaves the log out, and the way back is exact", async () => {
    const root = mkdtempSync(join(tmpdir(), "garu-bk-"));
    seed(root);
    const plan = planBackup(root);
    expect(plan).toMatchObject({ entries: ["auth", "inbox", "memory", "runs", "ui-token"], runs: 2, requests: 1, notebooks: 1, signIns: 1 });
    expect(plan.bytes).toBeGreaterThan(0);
    const file = join(root, backupName(new Date(2026, 10, 17, 15, 30)));
    expect(file.endsWith("garu-backup-2026-11-17-1530.tgz")).toBe(true);
    await writeBackup(plan, file);
    expect(await peekBackup(file)).toEqual(["auth", "inbox", "memory", "runs", "ui-token"]);

    const other = mkdtempSync(join(tmpdir(), "garu-rs-"));
    expect(await restoreBackup(file, other)).toEqual({ movedAside: null });
    expect(readFileSync(join(other, ".garu", "memory", "bea.md"), "utf8")).toBe("- 2026-11-17 · a note\n");
    expect(readFileSync(join(other, ".garu", "ui-token"), "utf8")).toBe("tok");
    expect(existsSync(join(other, ".garu", "ui.log"))).toBe(false);

    // Restoring over a .garu moves the old one aside instead of deleting it.
    writeFileSync(join(other, ".garu", "memory", "bea.md"), "changed since\n");
    const { movedAside } = await restoreBackup(file, other, new Date(2026, 10, 18, 9, 0));
    expect(movedAside?.endsWith(".garu.before-restore-2026-11-18-0900")).toBe(true);
    expect(readFileSync(join(movedAside!, "memory", "bea.md"), "utf8")).toBe("changed since\n");
    expect(readFileSync(join(other, ".garu", "memory", "bea.md"), "utf8")).toBe("- 2026-11-17 · a note\n");
  });

  it("the folder's lock never goes into a backup, and never comes back with one", async () => {
    const root = mkdtempSync(join(tmpdir(), "garu-bk-"));
    mkdirSync(join(root, ".garu", "runs"), { recursive: true });
    writeFileSync(join(root, ".garu", "ui-token"), "t\n");
    for (const f of ["garu.lock", "garu.lock.123.abc.tmp", "garu.lock.stale.123.abc"]) writeFileSync(join(root, ".garu", f), "{}\n");
    expect(planBackup(root).entries).toEqual(["runs", "ui-token"]);
    const file = join(root, "b.tgz");
    await writeBackup(planBackup(root), file);
    expect(await peekBackup(file)).not.toContain("garu.lock");
    // an older backup that carries a lock: stripped on the way in
    const old = mkdtempSync(join(tmpdir(), "garu-old-"));
    mkdirSync(join(old, ".garu"), { recursive: true });
    writeFileSync(join(old, ".garu", "garu.lock"), JSON.stringify({ pid: 1, kind: "ui", startedAt: "2026-01-01T00:00:00.000Z" }) + "\n");
    writeFileSync(join(old, ".garu", "ui-token"), "u\n");
    execFileSync("tar", ["-czf", join(old, "old.tgz"), "-C", old, ".garu"]);
    const target = mkdtempSync(join(tmpdir(), "garu-to-"));
    await restoreBackup(join(old, "old.tgz"), target);
    expect(readdirSync(join(target, ".garu")).sort()).toEqual(["ui-token"]);
  });

  it("refuses a tarball that isn't a Garu backup, and a folder with no .garu", async () => {
    const root = mkdtempSync(join(tmpdir(), "garu-bk-"));
    expect(() => planBackup(root)).toThrow(/no \.garu/);
    mkdirSync(join(root, "other"));
    writeFileSync(join(root, "other", "a.txt"), "x");
    const { execFileSync } = await import("node:child_process");
    execFileSync("tar", ["-czf", join(root, "not-garu.tgz"), "-C", root, "other"]);
    await expect(peekBackup(join(root, "not-garu.tgz"))).rejects.toThrow(/not a Garu backup/);
  });

  it("keeps a week of scheduled backups and never the last one alone", () => {
    const dir = mkdtempSync(join(tmpdir(), "garu-bk-"));
    for (const d of [1, 3, 9, 20]) writeFileSync(join(dir, backupName(new Date(2026, 10, 17 - d, 3, 0))), "x");
    writeFileSync(join(dir, "not-a-backup.tgz"), "x");
    expect(listBackups(dir).map((b) => b.at.getDate())).toEqual([16, 14, 8, 28]);
    expect(pruneBackups(dir, 7 * 86_400_000, new Date(2026, 10, 17, 12))).toBe(2);
    expect(listBackups(dir).map((b) => b.at.getDate())).toEqual([16, 14]);
    // only an old one left: it stays
    const lone = mkdtempSync(join(tmpdir(), "garu-bk-"));
    writeFileSync(join(lone, backupName(new Date(2026, 9, 1, 3, 0))), "x");
    expect(pruneBackups(lone, 7 * 86_400_000, new Date(2026, 10, 17, 12))).toBe(0);
  });
});
