import { describe, expect, it } from "vitest";
import { ladder, statusLine, factRows, spanWords, askFlag, signInState, plain, type SetupFacts, type SetupRemote } from "./setupWords";

const t = (k: string, v: Record<string, string | number> = {}) => k.replace(/\{(\w+)\}/g, (_, n) => (n in v ? String(v[n]) : `{${n}}`));
const NOW = Date.parse("2026-12-31T16:00:00Z");
const DAY = 86_400_000;
const iso = (daysAgo: number) => new Date(NOW - daysAgo * DAY).toISOString();
const fmt = { when: (x: string) => `@${Math.round((NOW - Date.parse(x)) / DAY)}d`, build: "7b87210" };
const remote = (agent: string, server: string, daysAgo: number | null, signedIn = true): SetupRemote => ({ agent, server, auth: "oauth", signedIn, signedInAt: daysAgo === null ? null : iso(daysAgo) });
const base: SetupFacts = {
  version: "0.1.0", user: "Humberto", up: true, reachable: "tailscale", reachLostAt: null, connected: true, tokenLogin: false, app: false,
  askTimeoutMin: 1440, askHoldMin: 2, notify: true, weekly: true, monthlyBudgetUsd: 5, pruneDays: 90, backupDays: 14, root: "~/garu", host: "localhost:4000",
  providers: { gemini: true, anthropic: false, openai: false, openaiBase: null, ollamaHost: false },
  env: [{ name: "GITHUB_TOKEN", set: true }], remotes: [remote("tomay", "calendar", 3), remote("tomay", "gmail", 3), remote("bea", "gmail", 3)], now: NOW,
};
const line = (f: SetupFacts) => statusLine(f, ladder(f, t, fmt), t, fmt).map(plain).join(" ");

describe("the status line", () => {
  it("says where Garu runs and how it can be reached, never that the phone was reached", () => {
    expect(line(base)).toBe("Garu 0.1.0 is running on this computer and is on your private network. Schedules are running; approvals are managed by Humberto.");
    expect(line({ ...base, reachable: "seen" })).toContain("another device has reached it before");
    expect(line({ ...base, reachable: "none" })).toContain("Only this computer can reach it so far.");
    expect(line({ ...base, reachLostAt: iso(1) })).toContain("left your private network: Tailscale stopped @1d");
    expect(line({ ...base, up: false })).toContain("Schedules are off: agents run only when you press Run now.");
    expect(line({ ...base, tokenLogin: true })).toContain("signed in with the access token");
  });
  it("on the phone speaks of this phone, and says when it cannot reach the computer", () => {
    expect(line({ ...base, app: true })).toBe("Garu is running on your computer and this phone is talking to it. Schedules are running.");
    expect(line({ ...base, app: true, connected: false, reachLostAt: iso(1) })).toBe("This phone can't reach your computer right now. Check that it's awake and that Tailscale is on, on both ends.");
  });
  it("adds the worst thing that needs attention, then how many more, counting only what it has not said", () => {
    const f = { ...base, up: false, env: [{ name: "REPO_WATCH_WEBHOOK_URL", set: false }], remotes: [remote("bea", "gmail", 8), remote("tomay", "gmail", 3)] };
    const l = line(f);
    expect(l).toContain("Bea's Gmail sign-in ended; renew it on Bea's page.");
    expect(l).toContain("…and 1 more thing needs attention.");
    expect(line({ ...f, remotes: [remote("bea", "gmail", 8), remote("tomay", "gmail", 6), remote("tomay", "calendar", 6)] })).toContain("…and 2 more things need attention.");
    expect(line({ ...base, env: [{ name: "X", set: false }] })).not.toContain("more thing");
  });
});

describe("the ladder", () => {
  it("is worst first and groups sign-ins that end together, each keeping its own action", () => {
    const f = { ...base, reachLostAt: iso(1), up: false, env: [{ name: "X", set: false }], remotes: [remote("bea", "gmail", 8), remote("tomay", "gmail", 6), remote("tomay", "calendar", 6), remote("rook", "github", null, false)] };
    const r = ladder(f, t, fmt);
    expect(r.map((x) => x.key)).toEqual(["reach", "up", "ended", "never:rook:github", "env:X", "ending"]);
    expect(plain(r[5]!.row)).toBe("2 Google sign-ins end tomorrow; Google ends each after seven days.");
    expect(r[5]!.items!.map((i) => i.agent)).toEqual(["tomay", "tomay"]);
    expect(plain(r[2]!.row)).toBe("Bea's Gmail sign-in ended; Bea can't run until you sign in again.");
    expect(r[2]!.signIn).toBe("bea");
    expect(plain(r[3]!.row)).toBe("Rook's GitHub isn't signed in yet; Rook can't run until you sign in.");
    expect(r[1]!.command).toBe("npm run garu -- service install");
    expect(r[0]!.sans).toBe(true);
    // the phone never gets a command
    for (const x of r) expect(x.phone.length).toBeGreaterThan(0);
  });
  it("has no rung when all is well, and no rung 1 on the phone", () => {
    expect(ladder(base, t, fmt)).toEqual([]);
    expect(ladder({ ...base, app: true, reachLostAt: iso(1) }, t, fmt)).toEqual([]);
  });
  it("reads a sign-in's state from its age", () => {
    expect(signInState(remote("a", "gmail", 3), NOW)).toBe("fine");
    expect(signInState(remote("a", "gmail", 6), NOW)).toBe("ending");
    expect(signInState(remote("a", "gmail", 7), NOW)).toBe("ended");
    expect(signInState(remote("a", "gmail", null, false), NOW)).toBe("never");
    expect(signInState({ ...remote("a", "github", null), auth: "none" }, NOW)).toBe("none");
  });
});

describe("the facts", () => {
  it("say the timeout as configured, that an expired ask was never approved, and never claim a push arrived", () => {
    const rows = factRows(base, t, fmt);
    const by = (id: string) => plain(rows.find((r) => r.id === id)!.row);
    expect(by("ask")).toBe("Unanswered asks expire after a day; an expired ask was never approved.");
    expect(plain(factRows({ ...base, askTimeoutMin: 240 }, t, fmt).find((r) => r.id === "ask")!.row)).toContain("after 4 hours");
    expect(factRows({ ...base, askTimeoutMin: 240 }, t, fmt).find((r) => r.id === "ask")!.command).toContain("--ask-timeout 4h");
    expect(by("push")).toBe("Push to your phone: set up (ntfy).");
    expect(by("budget")).toBe("Monthly budget: $5.00; pushes are set up for 80% and 100%.");
    expect(plain(factRows({ ...base, notify: false }, t, fmt).find((r) => r.id === "budget")!.row)).toContain("no push is set up");
    expect(plain(factRows({ ...base, monthlyBudgetUsd: null }, t, fmt).find((r) => r.id === "budget")!.row)).toBe("Monthly budget: none. Cost still estimates the spend.");
    expect(by("user")).toBe("Approvals managed by Humberto.");
    expect(by("keys")).toBe("Keys: Gemini set · Anthropic not set · OpenAI not set · Ollama: this computer's (no OLLAMA_HOST).");
    expect(by("signins")).toBe("Sign-ins: Tomay's Google Calendar, signed in @3d (Google ends it @-4d) · Tomay's Gmail, signed in @3d (Google ends it @-4d) · Bea's Gmail, signed in @3d (Google ends it @-4d).");
    expect(rows.find((r) => r.id === "signins")!.command).toBeUndefined();
    expect(factRows({ ...base, remotes: [remote("bea", "gmail", 8)] }, t, fmt).find((r) => r.id === "signins")!.command).toBe("npm run garu -- auth agents/bea/Garufile.yaml gmail");
    expect(factRows({ ...base, env: [{ name: "X", set: false }] }, t, fmt).find((r) => r.id === "env")!.amber).toBe(true);
  });
  it("says a span in words", () => {
    expect([30, 60, 240, 1440, 10080].map((m) => spanWords(m, t))).toEqual(["30 minutes", "an hour", "4 hours", "a day", "7 days"]);
    expect([30, 240, 1440].map(askFlag)).toEqual(["30m", "4h", "1d"]);
  });
});
