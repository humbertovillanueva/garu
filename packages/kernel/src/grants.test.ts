import { describe, expect, it } from "vitest";
import { appendFileSync, chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GrantStore, parseDuration, scopeFor, withGrants } from "./grants.js";

const req = { server: "fs", tool: "write_file", args: { path: "/w/heartbeat.log", content: "x" } };
const decision = { action: "ask" as const, ruleIndex: 0, matched: "fs.write_file", reason: "r" };
const ctx = { agent: "heartbeat", runId: "r", callId: "c", parkable: false };

describe("GrantStore", () => {
  it("creates, finds, uses, expires and revokes grants", () => {
    let t = Date.parse("2026-10-07T12:00:00Z");
    const s = new GrantStore(join(mkdtempSync(join(tmpdir(), "gr-")), "grants.jsonl"), () => new Date(t));
    const g = s.create({ agent: "heartbeat", tool: "fs.write_file", scope: scopeFor(req.args), durationMs: parseDuration("24h"), createdBy: "humberto" });
    expect(g.scope).toEqual({ key: "path", value: "/w/heartbeat.log" });
    expect(s.find("heartbeat", req)?.id).toBe(g.id);
    expect(s.find("heartbeat", { ...req, args: { path: "/w/other.log" } })).toBeUndefined(); // scoped
    expect(s.find("other", req)).toBeUndefined(); // per agent
    s.use(g.id);
    expect(s.active()[0]!.uses).toBe(1);
    t += 25 * 3_600_000;
    expect(s.find("heartbeat", req)).toBeUndefined(); // expired
    t -= 25 * 3_600_000;
    s.revoke(g.id);
    expect(s.find("heartbeat", req)).toBeUndefined();
    expect(() => s.revoke("zzz")).toThrow(/no grant/);
  });

  it("persists across reloads, last write wins", () => {
    const path = join(mkdtempSync(join(tmpdir(), "gr-")), "grants.jsonl");
    const a = new GrantStore(path);
    const g = a.create({ agent: "x", tool: "t.u", durationMs: 1000, createdBy: "me" });
    a.use(g.id); a.use(g.id);
    const b = new GrantStore(path);
    expect(b.all()).toHaveLength(1);
    expect(b.all()[0]!.uses).toBe(2);
    b.compact();
    expect(new GrantStore(path).all()[0]!.uses).toBe(2);
  });

  it("a revoke written by another process is seen at the next answer, and survives the other's next use", () => {
    const path = join(mkdtempSync(join(tmpdir(), "grants-")), "grants.jsonl");
    const service = new GrantStore(path); // the control room, open for as long as it runs
    const g = service.create({ agent: "bea", tool: "gmail.label", durationMs: 3_600_000, createdBy: "Humberto" });
    const other = service.create({ agent: "bea", tool: "gmail.draft", durationMs: 3_600_000, createdBy: "Humberto" });
    expect(service.find("bea", { server: "gmail", tool: "label", args: {} })?.id).toBe(g.id);
    new GrantStore(path).revoke(g.id); // the terminal: garu grants revoke
    expect(service.find("bea", { server: "gmail", tool: "label", args: {} })).toBeUndefined();
    expect(service.active().map((x) => x.id)).toEqual([other.id]);
    service.use(other.id); // the service writes again: the revoke must not be written away
    const later = new GrantStore(path);
    expect(later.all().find((x) => x.id === g.id)?.revokedAt).toBeTruthy();
    expect(later.all().find((x) => x.id === other.id)?.uses).toBe(1);
  });

  it("the file is the truth: taken away or emptied by a hand, the running store answers nothing, and a line another process appended right after this store's own write is read", () => {
    const path = join(mkdtempSync(join(tmpdir(), "grants-")), "grants.jsonl");
    const service = new GrantStore(path);
    const g = service.create({ agent: "bea", tool: "gmail.label", durationMs: 3_600_000, createdBy: "Humberto" });
    expect(service.find("bea", { server: "gmail", tool: "label", args: {} })?.id).toBe(g.id);
    rmSync(path);
    expect(service.find("bea", { server: "gmail", tool: "label", args: {} })).toBeUndefined();
    expect(service.active()).toEqual([]);
    const h = service.create({ agent: "bea", tool: "gmail.draft", durationMs: 3_600_000, createdBy: "Humberto" });
    writeFileSync(path, ""); // emptied by a hand
    expect(service.find("bea", { server: "gmail", tool: "draft", args: {} })).toBeUndefined();
    // a revoke appended by the terminal in the same instant as this store's own write: seen at the next answer
    const again = service.create({ agent: "bea", tool: "gmail.draft", durationMs: 3_600_000, createdBy: "Humberto" });
    appendFileSync(path, JSON.stringify({ ...again, revokedAt: "2027-01-01T08:00:00.000Z" }) + "\n");
    expect(service.find("bea", { server: "gmail", tool: "draft", args: {} })).toBeUndefined();
    expect(h.id).not.toBe(again.id);
  });

  it("answers nothing while the file cannot be read: an ask it would have answered reaches the owner", async () => {
    if (process.getuid?.() === 0) return; // root reads anything
    const path = join(mkdtempSync(join(tmpdir(), "grants-")), "grants.jsonl");
    const store = new GrantStore(path);
    store.create({ agent: "bea", tool: "gmail.label", durationMs: 3_600_000, createdBy: "Humberto" });
    chmodSync(path, 0o000);
    writeFileSync(path + ".touch", ""); // a different file: the store must notice the grants file itself
    try {
      // A file that cannot be read answers nothing, even for the store that wrote it a moment ago: closed, not open.
      expect(store.find("bea", { server: "gmail", tool: "label", args: {} })).toBeUndefined();
      expect(store.problem).toBeTruthy();
      const fresh = new GrantStore(path); // a process that starts now cannot read it at all
      expect(fresh.problem).toBeTruthy();
      expect(fresh.find("bea", { server: "gmail", tool: "label", args: {} })).toBeUndefined();
      let asked = 0;
      const approver = withGrants(async () => { asked++; return { approved: false, by: "owner" }; }, fresh);
      await approver({ server: "gmail", tool: "label", args: {} }, decision, { ...ctx, agent: "bea" });
      expect(asked).toBe(1);
    } finally {
      chmodSync(path, 0o600);
    }
  });

  it("withGrants answers from a grant, else defers to the human", async () => {
    const s = new GrantStore(join(mkdtempSync(join(tmpdir(), "gr-")), "g.jsonl"));
    let humanCalls = 0;
    const approver = withGrants(async () => { humanCalls++; return { approved: false, by: "human" }; }, s);
    expect(await approver(req, decision, ctx)).toEqual({ approved: false, by: "human" });
    s.create({ agent: "heartbeat", tool: "fs.write_file", durationMs: 60_000, createdBy: "humberto" }); // unscoped
    const r = await approver(req, decision, ctx);
    expect(r.approved).toBe(true);
    expect(r.by).toMatch(/^grant [a-f0-9]{6} \(humberto\)$/);
    expect(r.by).not.toMatch(/\d{4}-\d{2}-\d{2}|UTC/); // the expiry is the grant's own field, not a clock in a sentence
    expect(humanCalls).toBe(1);
  });

  it("parseDuration and scopeFor", () => {
    expect(parseDuration("30m")).toBe(1_800_000);
    expect(parseDuration("24h")).toBe(86_400_000);
    expect(parseDuration("7d")).toBe(7 * 86_400_000);
    expect(() => parseDuration("soon")).toThrow(/duration/);
    expect(scopeFor({ to: ["a@b.c"], subject: "x" })).toEqual({ key: "to", value: ["a@b.c"] });
    expect(scopeFor({ nested: { a: 1 } })).toBeUndefined();
  });
});
