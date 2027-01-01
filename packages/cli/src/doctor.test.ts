import { describe, expect, it } from "vitest";
import { doctor, type DoctorFacts } from "./doctor.js";

const now = new Date("2026-11-15T18:00:00.000Z");
const fine: DoctorFacts = {
  node: "22.11.0", dotEnv: true, keys: [{ name: "GEMINI_API_KEY", set: true }], optional: [{ name: "GARU_NOTIFY_URL", set: true, does: "pushes asks to the phone" }],
  agents: ["bea", "tomay"], problems: [],
  signIns: [{ agent: "bea", source: "agents/bea/Garufile.yaml", server: "gmail", at: new Date("2026-11-13T18:00:00.000Z"), google: true }],
  service: { installed: true, running: true }, tailscale: ["https://mac.ts.net/"], reachLost: null, pending: [], parked: 0, now,
};

describe("garu doctor", () => {
  it("says which rules can never mean anything", () => {
    const checks = doctor({ ...fine, rules: [
      { agent: "bea", source: "agents/bea/Garufile.yaml", index: 4, tool: "gmail.send", by: { index: 3, tool: "*" } },
      { agent: "bea", source: "agents/bea/Garufile.yaml", index: 5, tool: "slack.post", server: "slack" },
    ] });
    expect(checks.filter((c) => c.verdict === "warn").map((c) => c.text)).toEqual([
      "bea: rule 5 (gmail.send) never wins; rule 4 (*) above it matches first (agents/bea/Garufile.yaml)",
      "bea: rule 6 (slack.post) names slack, a tool server not in agents/bea/Garufile.yaml, so it never matches",
    ]);
  });

  it("a healthy computer gets only ticks", () => {
    const checks = doctor(fine);
    expect(checks.every((c) => c.verdict === "ok")).toBe(true);
    expect(checks.map((c) => c.text)).toEqual([
      "Node 22.11.0",
      "2 agents: bea, tomay",
      "every key the agents reference is set in .env (GEMINI_API_KEY)",
      "GARU_NOTIFY_URL is set: pushes asks to the phone",
      "bea's gmail sign-in is 2 days old (Google ends it at 7)",
      "the login service is running",
      "Tailscale serves the control room at https://mac.ts.net/",
      "nothing is waiting on you",
    ]);
  });

  it("names what is wrong, in the order a person would fix it", () => {
    const checks = doctor({
      ...fine, node: "20.3.0", keys: [{ name: "GEMINI_API_KEY", set: false }], problems: [{ source: "agents/x/Garufile.yaml", error: "bad cron" }],
      signIns: [
        { agent: "bea", source: "agents/bea/Garufile.yaml", server: "gmail", at: new Date("2026-11-09T18:00:00.000Z"), google: true },
        { agent: "tomay", source: "agents/tomay/Garufile.yaml", server: "calendar", at: null, google: true },
      ],
      service: { installed: true, running: false }, tailscale: [], reachLost: { since: "5:32 PM" },
      pending: [{ agent: "bea", tool: "gmail.create_draft", expiresAt: "2026-11-15T17:00:00.000Z" }, { agent: "pip", tool: "fs.write_file", expiresAt: "2026-11-16T17:00:00.000Z" }], parked: 1,
    });
    expect(checks.filter((c) => c.verdict === "bad").map((c) => c.text)).toEqual([
      "Node 20.3.0 is too old; Garu needs 22 or newer",
      "agents/x/Garufile.yaml doesn't load: bad cron",
      "GEMINI_API_KEY is referenced by an agent but not set in .env",
      "tomay's calendar is not signed in; run: garu auth agents/tomay/Garufile.yaml calendar",
      "the login service is installed but not running; `garu service restart` starts it",
      "Tailscale hasn't served the control room since 5:32 PM; the phone can't reach it. Open Tailscale on this computer.",
    ]);
    expect(checks.find((c) => c.text.startsWith("bea's"))).toMatchObject({ verdict: "warn", text: "bea's gmail sign-in is 6 days old; Google ends it at 7. Sign in again on bea's page, or: garu auth agents/bea/Garufile.yaml gmail" });
    expect(checks.filter((c) => c.verdict === "warn").map((c) => c.text)).toContain("1 ask is past its time and will be declined at the next sweep: bea → gmail.create_draft");
    expect(checks.filter((c) => c.verdict === "warn").map((c) => c.text)).toContain("1 ask is waiting for you in the inbox");
    expect(checks.filter((c) => c.verdict === "warn").map((c) => c.text)).toContain("1 run is parked for your answer");
  });

  it("says who holds the folder, a lock left by a dead process, and a resume that was cut off", () => {
    const held = doctor({ ...fine, lock: { pid: 4242, kind: "ui", port: 4000, since: "Dec 31, 1:10 PM", alive: true } });
    expect(held.find((c) => /held by/.test(c.text))).toEqual({ verdict: "ok", text: "this folder is held by the control room on port 4000 (pid 4242, since Dec 31, 1:10 PM); a second control room on it is refused" });
    const dead = doctor({ ...fine, lock: { pid: 4242, kind: "up", since: "Dec 31, 1:10 PM", alive: false } });
    expect(dead.find((c) => /lock/.test(c.text))).toEqual({ verdict: "warn", text: "a lock from a process that is gone (pid 4242) sits in .garu; the next start replaces it" });
    const cut = doctor({ ...fine, resuming: [{ agent: "bea", runId: "20261231-120000-abcdef01" }] });
    expect(cut.find((c) => /cut off/.test(c.text))).toEqual({ verdict: "bad", text: "bea: the resume of run 20261231-120000-abcdef01 was cut off before it finished; it is not started again on its own, since its approved call may already have gone out. Read its log, then delete .garu/runs/bea/20261231-120000-abcdef01.resuming.json" });
    expect(doctor({ ...fine, lock: null, resuming: [] }).every((c) => c.verdict === "ok")).toBe(true);
    expect(doctor({ ...fine, lockUnreadable: true }).find((c) => /cannot be read/.test(c.text))?.verdict).toBe("bad");
  });

  it("says when the running control room is behind the build on disk", () => {
    const same = doctor({ ...fine, build: { onDisk: "0.1.0 · abc · 2026-11-17 18:00 UTC", served: "0.1.0 · abc · 2026-11-17 18:00 UTC" } });
    expect(same.find((c) => /serves the build/.test(c.text))).toMatchObject({ verdict: "ok" });
    const behind = doctor({ ...fine, build: { onDisk: "0.1.0 · def · 2026-11-17 19:00 UTC", served: "0.1.0 · abc · 2026-11-17 18:00 UTC" } });
    expect(behind.find((c) => /older build/.test(c.text))).toMatchObject({ verdict: "warn" });
    expect(doctor({ ...fine, build: { onDisk: "x", served: null } }).some((c) => /build/.test(c.text))).toBe(false);
  });

  it("a sign-in Google already ended is a fault, not a warning", () => {
    const c = doctor({ ...fine, signIns: [{ agent: "bea", source: "a.yaml", server: "gmail", at: new Date("2026-11-07T18:00:00.000Z"), google: true }] });
    expect(c.find((x) => x.text.startsWith("bea's"))).toMatchObject({ verdict: "bad" });
  });
});
