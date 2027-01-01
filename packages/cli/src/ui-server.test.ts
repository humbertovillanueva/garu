import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer } from "node:net";
import { createServer as httpServer } from "node:http";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AUTH_REDIRECT_URL, Inbox, Recorder, readRun, suggestRules, writeParked, readParked, parseGarufile, signInFor, readLock } from "@garu/kernel";
import { startUiServer, askRefusal, MAX_ASK_HOPS, notify, folderHeldSentence, lockUnreadableSentence } from "./ui-server.js";

/**
 * The control room, booted for real on a free port over a temporary folder with one agent,
 * and asked the questions a browser, a phone, or something less friendly would ask.
 */

async function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const s = createServer();
    s.listen(0, "127.0.0.1", () => { const { port } = s.address() as { port: number }; s.close(() => resolve(port)); });
  });
}

const GARUFILE = `
name: pip
model: fake/any
prompt: p
triggers:
  - manual: true
  - webhook: nudge
tools:
  - name: fs
    command: node
    args: ["-e", "0"]
policy:
  - tool: "fs.write_file"
    action: ask
    reason: writing
  - tool: "*"
    action: block
`;

let root = "", inboxRoot = "", base = "", token = "";
let srv: ReturnType<typeof startUiServer>;
let pingServer: ReturnType<typeof httpServer>;
let pingPort = 0;
const pings: { title: string; click: string; body: string }[] = [];
let issuer: { url: string; close: () => Promise<void> };
/** An authorization server with discovery and a code exchange, for the control room's own sign-in. */
function startIssuer(): Promise<{ url: string; close: () => Promise<void> }> {
  const http = httpServer((req, res) => {
    const base = `http://${req.headers.host}`;
    const json = (code: number, body: unknown) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };
    if (req.url?.startsWith("/.well-known/")) return json(200, { issuer: base, authorization_endpoint: `${base}/authorize`, token_endpoint: `${base}/token`, response_types_supported: ["code"], grant_types_supported: ["authorization_code", "refresh_token"], code_challenge_methods_supported: ["S256"], token_endpoint_auth_methods_supported: ["client_secret_post"] });
    if (req.url === "/token" && req.method === "POST") {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => json(200, new URLSearchParams(body).get("code") === "ok-code" ? { access_token: "fresh", refresh_token: "rt", expires_in: 3599, token_type: "Bearer" } : { error: "invalid_grant" }));
      return;
    }
    res.writeHead(404); res.end();
  });
  return new Promise((resolve) => http.listen(0, "127.0.0.1", () => resolve({ url: `http://127.0.0.1:${(http.address() as { port: number }).port}`, close: () => new Promise((r) => http.close(() => r())) })));
}
const logLines: string[] = [];
/** What "New agent" sees of the world: a catalog of two, one of them already here, and their files. */
const SHARED = new Map<string, string>([
  ["https://example.com/agents.json", JSON.stringify({ agents: [
    { name: "pond", kind: "frog", description: "Watches the pond.", cron: "0 7 * * *", source: "https://example.com/pond/Garufile.yaml", needs: [], signIn: [] },
    { name: "pip", description: "Already here.", source: "https://example.com/pip/Garufile.yaml" },
    { name: "home", description: "Points at a file.", source: "/etc/passwd" },
  ] })],
  ["https://example.com/pond/Garufile.yaml", GARUFILE.replace("name: pip", "name: pond").replace("  - webhook: nudge\n", "  - cron: \"0 7 * * *\"\n")],
  ["https://example.com/broken.yaml", "name: [\n"],
]);
const catalogFetch = (async (u: string | URL | Request) => { const text = SHARED.get(String(u)); return text === undefined ? new Response("", { status: 404 }) : new Response(text); }) as typeof fetch;
/** Looks like a proxy is in front: the server must then insist on the token. */
const viaProxy = { "x-forwarded-for": "100.64.0.9" };
const bearer = () => ({ authorization: `Bearer ${token}` });
const get = (path: string, init: RequestInit = {}) => fetch(base + path, init);
const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  fetch(base + path, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
let n = 0;
/** A paused tool call, as the kernel's inbox writes it. */
function pending(tool: string, args: Record<string, unknown>, agent = "pip"): string {
  const id = `t${String(++n).padStart(5, "0")}`;
  const now = new Date();
  writeFileSync(join(inboxRoot, `${id}.json`), JSON.stringify({ id, agent, runId: "r1", callId: id, tool, args, reason: "writing", createdAt: now.toISOString(), expiresAt: new Date(now.getTime() + 60_000).toISOString() }));
  return id;
}

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), "garu-ui-"));
  mkdirSync(join(root, "agents", "pip"), { recursive: true });
  writeFileSync(join(root, "agents", "pip", "Garufile.yaml"), GARUFILE);
  // A sandboxed agent: its tool server sees ./ws as /workspace.
  mkdirSync(join(root, "agents", "vault"), { recursive: true });
  writeFileSync(join(root, "agents", "vault", "Garufile.yaml"), GARUFILE.replace("name: pip", "name: vault\nsandbox:\n  workspace: ./ws"));
  mkdirSync(join(root, "ws"));
  writeFileSync(join(root, "ws", "SUMMARY.md"), "old summary\n");
  // An agent whose run takes a moment to fail: a known provider, and a tool server that sits silent for
  // half a second before exiting (the bus gives it one more try after three seconds, then the run fails).
  mkdirSync(join(root, "agents", "slow"), { recursive: true });
  writeFileSync(join(root, "agents", "slow", "Garufile.yaml"), GARUFILE.replace("name: pip", "name: slow").replace("model: fake/any", "model: ollama/test").replace('args: ["-e", "0"]', 'args: ["-e", "setTimeout(() => {}, 500)"]'));
  // An agent whose sign-in the control room can run to the end: a remote server on loopback whose issuer is the tiny one below.
  issuer = await startIssuer();
  mkdirSync(join(root, "agents", "loc"), { recursive: true });
  writeFileSync(join(root, "agents", "loc", "Garufile.yaml"), `name: loc\nmodel: fake/any\nprompt: p\ntools:\n  - name: cal\n    url: ${issuer.url}\n    auth: oauth\n    oauth:\n      clientId: id\n      clientSecret: secret\n      scopes: [https://www.googleapis.com/auth/calendar.readonly]\npolicy:\n  - tool: "*"\n    action: block\n`);
  // An agent with a Google sign-in six days old: Google ends it at seven, so the phone hears about it once.
  mkdirSync(join(root, "agents", "gog"), { recursive: true });
  const GOG = `name: gog\nmodel: fake/any\nprompt: p\ntools:\n  - name: calendar\n    command: node\n    args: ["-e", "0"]\n    auth: oauth\n    oauth:\n      issuer: https://accounts.google.com\n      clientId: id\n      clientSecret: secret\n      scopes: [https://www.googleapis.com/auth/calendar.readonly]\npolicy:\n  - tool: "*"\n    action: block\n`;
  writeFileSync(join(root, "agents", "gog", "Garufile.yaml"), GOG);
  const authRoot = join(root, ".garu", "auth");
  mkdirSync(authRoot, { recursive: true });
  signInFor(parseGarufile(GOG).tools[0]!, authRoot).saveTokens({ access_token: "a", refresh_token: "r", token_type: "bearer" });
  for (const f of readdirSync(authRoot)) {
    const p = join(authRoot, f);
    const st = JSON.parse(readFileSync(p, "utf8")) as { signedInAt?: string };
    st.signedInAt = new Date(Date.now() - 6 * 86_400_000 - 60_000).toISOString();
    writeFileSync(p, JSON.stringify(st));
  }
  // An agent allowed one run a day.
  mkdirSync(join(root, "agents", "once"), { recursive: true });
  writeFileSync(join(root, "agents", "once", "Garufile.yaml"), GARUFILE.replace("name: pip", "name: once\nbudget:\n  maxRunsPerDay: 1"));
  mkdirSync(join(root, "ui"));
  writeFileSync(join(root, "ui", "index.html"), '<!doctype html><meta name="garu-build" content="0.1.0 · abc1234 · 2026-11-12 23:00 UTC" /><title>Garu test</title>');
  writeFileSync(join(root, "notes.md"), "old\n");
  writeFileSync(join(root, ".env"), "SECRET=hunter2\n");
  inboxRoot = join(root, ".garu", "inbox");
  for (const d of ["runs", "inbox", "chat"]) mkdirSync(join(root, ".garu", d), { recursive: true });
  // Where the pushes land: a tiny server that keeps every body it is sent.
  pingPort = await freePort();
  await new Promise<void>((r) => { pingServer = httpServer((req, res) => { let b = ""; req.on("data", (c) => (b += c)); req.on("end", () => { pings.push({ title: String(req.headers["title"] ?? ""), click: String(req.headers["click"] ?? ""), body: b }); res.end("ok"); }); }).listen(pingPort, "127.0.0.1", r); });
  const port = await freePort();
  srv = startUiServer({
    port, host: "127.0.0.1", root, logRoot: join(root, ".garu", "runs"), inboxRoot, chatRoot: join(root, ".garu", "chat"), memoryRoot: join(root, ".garu", "memory"), notify: `http://127.0.0.1:${pingPort}/garu-test`,
    grantsPath: join(root, ".garu", "grants.jsonl"), dismissedPath: join(root, ".garu", "dismissed.json"), staticDir: join(root, "ui"),
    userName: "Test", decider: "Test (ui)", up: false, askTimeoutMs: 60_000, tokenPath: join(root, ".garu", "ui-token"), log: (l) => logLines.push(l),
    catalogUrl: "https://example.com/agents.json", fetchFn: catalogFetch,
  });
  base = `http://127.0.0.1:${port}`;
  token = srv.token;
  for (let i = 0; i < 40; i++) {
    try { if ((await get("/api/settings")).ok) break; } catch { /* not listening yet */ }
    await new Promise((r) => setTimeout(r, 50));
  }
});
afterAll(async () => { await srv.close(); pingServer.close(); await issuer.close(); });

describe("who gets in", () => {
  it("a browser on this computer is let in; a page from another local origin, or anything behind a proxy, is not", async () => {
    const mine = await get("/api/agents");
    expect(mine.status).toBe(200);
    expect(((await mine.json()) as { agents: { name: string }[] }).agents.map((a) => a.name)).toEqual(["gog", "loc", "once", "pip", "slow", "vault"]);
    const other = await get("/api/pair", { headers: { origin: "http://localhost:5173" } });
    expect(other.status).toBe(401);
    expect(await other.json()).toMatchObject({ signIn: true });
    expect((await get("/api/agents", { headers: viaProxy })).status).toBe(401);
    expect((await get("/api/agents", { headers: { ...viaProxy, ...bearer() } })).status).toBe(200);
  });

  it("login refuses a wrong token and sets the cookie for the right one; the sign-in link does the same", async () => {
    expect((await post("/api/login", { token: "nope" }, viaProxy)).status).toBe(403);
    const ok = await post("/api/login", { token }, viaProxy);
    expect(ok.status).toBe(200);
    const cookie = /garu_session=[^;]+/.exec(ok.headers.get("set-cookie") ?? "")?.[0];
    expect(cookie).toBeTruthy();
    expect((await get("/api/agents", { headers: { ...viaProxy, cookie: cookie! } })).status).toBe(200);
    const link = await get(`/?token=${token}`, { redirect: "manual", headers: viaProxy });
    expect(link.status).toBe(302);
    expect(link.headers.get("set-cookie")).toContain("garu_session=");
    expect(link.headers.get("location")).toBe("/");
  });

  it("the token in a URL works for the live stream and the sign-in link, nowhere else", async () => {
    expect((await get(`/api/agents?token=${token}`, { headers: viaProxy })).status).toBe(401);
    const ctrl = new AbortController();
    const stream = await get(`/api/events?token=${token}`, { headers: viaProxy, signal: ctrl.signal });
    expect(stream.status).toBe(200);
    expect(stream.headers.get("content-type")).toContain("text/event-stream");
    ctrl.abort();
  });

  it("a body over a megabyte is refused, and a path-shaped agent name too", async () => {
    // The server answers 413 and stops reading; a client still sending may see the connection closed instead of the answer. Both are the refusal.
    let refused = false;
    try {
      const big = await fetch(`${base}/api/login`, { method: "POST", headers: { "content-type": "application/json" }, body: `{"token":"${"a".repeat(1_100_000)}"}` });
      refused = big.status === 413;
    } catch (e) {
      refused = /reset|hang up|closed|aborted|fetch failed|EPIPE/i.test(`${(e as Error).message} ${String((e as Error & { cause?: unknown }).cause ?? "")}`);
    }
    expect(refused).toBe(true);
    expect((await get("/api/runs?agent=../../x")).status).toBe(400);
    expect(Array.isArray(await (await get("/api/runs")).json())).toBe(true);
  }, 15_000);

  it("runs come a page at a time: a limit caps the page and an offset skips the newest; nonsense means the defaults", async () => {
    for (const q of ["?limit=1", "?limit=1&offset=1", "?limit=abc&offset=-3", "?agent=pip&limit=2"]) {
      const r = await get(`/api/runs${q}`);
      expect(r.status, q).toBe(200);
      const body = (await r.json()) as unknown[];
      expect(Array.isArray(body), q).toBe(true);
      if (/limit=\d/.test(q)) expect(body.length, q).toBeLessThanOrEqual(2);
    }
  });

  it("since keeps the runs from a moment on; a since that is not a time is refused", async () => {
    const rec = new Recorder({ root: join(root, ".garu", "runs"), agent: "pip" });
    rec.record({ type: "run.start", agent: "pip", model: "fake/any", trigger: "ui" });
    rec.record({ type: "run.end", status: "ok" });
    const all = (await (await get("/api/runs")).json()) as { startedAt: string }[];
    expect(all.length).toBeGreaterThan(0);
    const fromStart = (await (await get(`/api/runs?since=${encodeURIComponent(all.at(-1)!.startedAt)}`)).json()) as unknown[];
    expect(fromStart.length).toBe(all.length);
    const later = (await (await get(`/api/runs?since=${encodeURIComponent(new Date(Date.now() + 86_400_000).toISOString())}`)).json()) as unknown[];
    expect(later).toEqual([]);
    expect((await get("/api/runs?since=yesterday")).status).toBe(400);
  });

  it("a traversal path serves the app, never a file outside it", async () => {
    const res = await get("/%2e%2e/%2e%2e/etc/passwd");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/html");
    expect(await res.text()).toContain("Garu test");
  });
});

describe("one control room per folder", () => {
  it("holds the folder with its pid and port while it runs, and says how a second one is refused", () => {
    expect(readLock(join(root, ".garu", "garu.lock"))).toMatchObject({ pid: process.pid, kind: "ui" });
    expect(folderHeldSentence({ pid: 4242, kind: "ui", port: 4000, startedAt: "2026-12-31T20:10:00.000Z" })).toMatch(/^Garu already runs on this folder: the control room on port 4000, since .* \(pid 4242\)\. Use it, or stop it first/);
    expect(folderHeldSentence({ pid: 4243, kind: "up", startedAt: "2026-12-31T20:10:00.000Z" })).toMatch(/garu up's schedules, since/);
    expect(lockUnreadableSentence("/x/.garu/garu.lock", "it is a folder")).toMatch(/^Garu cannot read \/x\/\.garu\/garu\.lock \(it is a folder\), so it cannot tell whether another Garu runs on this folder/);
  });
});

describe("availability", () => {
  it("an agent whose sign-in Google ended, or that never had one, is refused at every door, and the page says why", async () => {
    // Sign-ins are keyed by the issuer and the scopes, not by agent (two agents may share one), so each case asks for a scope of its own.
    const tool = (name: string, scope: string) => `tools:\n  - name: ${name}\n    command: node\n    args: ["-e", "0"]\n    auth: oauth\n    oauth:\n      issuer: https://accounts.google.com\n      clientId: id\n      clientSecret: secret\n      scopes: [https://www.googleapis.com/auth/${scope}]\n`;
    mkdirSync(join(root, "agents", "gone"), { recursive: true });
    const GONE = `name: gone\nmodel: fake/any\nprompt: p\n${tool("gmail", "gmail.labels")}policy:\n  - tool: "*"\n    action: ask\n`;
    writeFileSync(join(root, "agents", "gone", "Garufile.yaml"), GONE);
    const authRoot = join(root, ".garu", "auth");
    const p = signInFor(parseGarufile(GONE).tools[0]!, authRoot);
    p.saveTokens({ access_token: "a", refresh_token: "r", token_type: "bearer" });
    for (const f of readdirSync(authRoot)) {
      const path = join(authRoot, f);
      const st = JSON.parse(readFileSync(path, "utf8")) as { signedInAt?: string; access_token?: string };
      if (st.signedInAt && Date.now() - Date.parse(st.signedInAt) < 86_400_000) { st.signedInAt = new Date(Date.now() - 8 * 86_400_000).toISOString(); writeFileSync(path, JSON.stringify(st)); }
    }
    mkdirSync(join(root, "agents", "nosign"), { recursive: true });
    writeFileSync(join(root, "agents", "nosign", "Garufile.yaml"), `name: nosign\nmodel: fake/any\nprompt: p\n${tool("calendar", "tasks.readonly")}policy:\n  - tool: "*"\n    action: ask\n`);
    const agents = ((await (await get("/api/agents")).json()) as { agents: { name: string; availability: { canRun: boolean; reasons: { kind: string; server?: string; text: string }[] } }[] }).agents;
    expect(agents.find((a) => a.name === "gone")!.availability).toEqual({ canRun: false, reasons: [{ kind: "signin", server: "gmail", text: "gone's gmail sign-in ended; sign in again first" }] });
    expect(agents.find((a) => a.name === "nosign")!.availability).toEqual({ canRun: false, reasons: [{ kind: "signin", server: "calendar", text: "nosign needs a sign-in to calendar first" }] });
    expect(agents.find((a) => a.name === "pip")!.availability).toEqual({ canRun: true, reasons: [] });
    for (const name of ["gone", "nosign"]) {
      expect((await post(`/api/agents/${name}/run`, {})).status, name).toBe(409);
      expect((await post(`/api/agents/${name}/chat`, { text: "hi" })).status, name).toBe(409);
    }
    // A yes for a draft the dead sign-in would have to make is refused before anything is decided; the ask stays open.
    const ask = pending("gmail.create_draft", { to: "x@example.com" }, "gone");
    const r = await post(`/api/inbox/${ask}/approve`, {});
    expect(r.status).toBe(409);
    expect(((await r.json()) as { error: string }).error).toMatch(/gmail needs a sign-in before this can go/);
    expect(((await (await get("/api/inbox")).json()) as { pending: { id: string }[] }).pending.map((x) => x.id)).toContain(ask);
    // Declining it is always fine.
    expect((await post(`/api/inbox/${ask}/deny`, {})).status).toBe(200);
    rmSync(join(root, "agents", "gone"), { recursive: true, force: true });
    rmSync(join(root, "agents", "nosign"), { recursive: true, force: true });
  });
});

describe("schedules and caps", () => {
  it("refuses a schedule that does not parse, a negative cap and a fractional run limit", async () => {
    for (const cron of ["99 99 * * *", "0 24 * * *", "every tuesday"]) expect((await post("/api/agents/pip/settings", { cron })).status, cron).toBe(400);
    expect((await post("/api/agents/pip/settings", { maxCostUsd: -1 })).status).toBe(400);
    expect((await post("/api/agents/pip/settings", { maxRunsPerDay: 1.5 })).status).toBe(400);
  });
});

describe("approvals", () => {
  it("the decided list is in decision order, newest decision first, decided ones only", async () => {
    // A tool of its own, so the declines never touch the suggestion test's count for fs.write_file.
    const first = pending("fs.list_directory", { path: "order-a" });
    const second = pending("fs.list_directory", { path: "order-b" });
    expect((await post(`/api/inbox/${second}/deny`, {})).status).toBe(200);
    await new Promise((r) => setTimeout(r, 5));
    expect((await post(`/api/inbox/${first}/deny`, {})).status).toBe(200);
    const inbox = (await (await get("/api/inbox")).json()) as { recent: { id: string; decision?: unknown }[] };
    const ids = inbox.recent.map((r) => r.id);
    // `first` was made first but decided last, so it comes first.
    expect(ids.indexOf(first)).toBeLessThan(ids.indexOf(second));
    expect(inbox.recent.every((r) => r.decision)).toBe(true);
  });

  it("approve for 24h makes a grant and answers what it already covers; a bad duration changes nothing", async () => {
    const a = pending("fs.write_file", { path: "notes.md", content: "new\n" });
    const same = pending("fs.write_file", { path: "notes.md", content: "newer\n" });
    const other = pending("fs.write_file", { path: "other.md", content: "x" });
    expect((await post(`/api/inbox/${a}/approve`, { for: "bogus" })).status).toBe(409);
    expect(((await (await get("/api/inbox")).json()) as { pending: { id: string }[] }).pending.map((p) => p.id)).toContain(a);
    const ok = await post(`/api/inbox/${a}/approve`, { for: "24h" });
    expect(ok.status).toBe(200);
    const body = (await ok.json()) as { decision: { approved: boolean; by: string }; grant: { tool: string; scope?: { key: string; value: unknown } } };
    expect(body.decision).toMatchObject({ approved: true, by: "Test (ui)" });
    expect(body.grant).toMatchObject({ tool: "fs.write_file", scope: { key: "path", value: "notes.md" } });
    const inbox = new Inbox({ root: inboxRoot });
    expect(inbox.get(same)?.decision).toMatchObject({ approved: true });
    expect(inbox.get(same)?.decision?.by).toMatch(/^grant /);
    expect(inbox.get(other)?.decision).toBeUndefined();
    expect((await post(`/api/inbox/${a}/approve`, {})).status).toBe(409); // already decided
  });

  it("approves with the owner's edits, but never as a grant", async () => {
    const id = pending("fs.write_file", { path: "docs/edit.md", content: "the model's version" });
    expect((await post(`/api/inbox/${id}/approve`, { args: { path: "docs/edit.md", content: "my version" }, for: "24h" })).status).toBe(400);
    const r = (await (await post(`/api/inbox/${id}/approve`, { args: { path: "docs/edit.md", content: "my version" } })).json()) as { decision: { approved: boolean; args?: Record<string, unknown> } };
    expect(r.decision).toMatchObject({ approved: true, args: { path: "docs/edit.md", content: "my version" } });
  });

  it("the diff preview shows a change, but never a secret file or one outside the project", async () => {
    const notes = pending("fs.write_file", { path: "notes.md", content: "new\n" });
    const d = (await (await get(`/api/inbox/${notes}/diff`)).json()) as { isNew: boolean; lines: { t: string; s: string }[] };
    expect(d.isNew).toBe(false);
    expect(d.lines).toEqual(expect.arrayContaining([{ t: "-", s: "old" }, { t: "+", s: "new" }]));
    const env = pending("fs.write_file", { path: ".env", content: "SECRET=changed" });
    expect(await (await get(`/api/inbox/${env}/diff`)).json()).toEqual({ secret: true });
    const outside = pending("fs.write_file", { path: "../outside.txt", content: "x" });
    expect(await (await get(`/api/inbox/${outside}/diff`)).json()).toEqual({ outside: true });
    expect((await get("/api/inbox/nope99/diff")).status).toBe(404);
  });

  it("a sandboxed agent's /workspace path is shown from the folder mounted there", async () => {
    const summary = pending("fs.write_file", { path: "/workspace/SUMMARY.md", content: "new summary\n" }, "vault");
    const d = (await (await get(`/api/inbox/${summary}/diff`)).json()) as { path: string; isNew: boolean; lines: { t: string; s: string }[] };
    expect(d.path.endsWith(join("ws", "SUMMARY.md"))).toBe(true);
    expect(d.isNew).toBe(false);
    expect(d.lines.some((l) => l.t === "-" && l.s === "old summary")).toBe(true);
    // The mapping never reaches past the project folder or into a secret.
    const sneaky = pending("fs.write_file", { path: "/workspace/../.env", content: "x" }, "vault");
    expect(await (await get(`/api/inbox/${sneaky}/diff`)).json()).toEqual({ secret: true });
  });

  it("a batch decides many at once, and a malformed one decides nothing", async () => {
    const x = pending("fs.write_file", { path: "docs/x.md", content: "x" });
    const r = (await (await post("/api/inbox/batch", { ids: [x, "nope99"], approve: true })).json()) as { results: { id: string; ok: boolean }[] };
    expect(r.results).toEqual([{ id: x, ok: true }, { id: "nope99", ok: false, error: expect.stringMatching(/There is no request/) }]);
    const bad = await post("/api/inbox/batch", { ids: "x,y", approve: true });
    expect(bad.status).toBe(200);
    expect(await bad.json()).toEqual({ results: [] });
  });

  it("a batch passes each ask through the same gate as a single yes, and says why one was skipped", async () => {
    // Other tools than the suggestion test counts, and an agent of this test's own whose calendar was never signed in.
    mkdirSync(join(root, "agents", "unsigned"), { recursive: true });
    writeFileSync(join(root, "agents", "unsigned", "Garufile.yaml"), `name: unsigned\nmodel: fake/any\nprompt: p\ntools:\n  - name: calendar\n    command: node\n    args: ["-e", "0"]\n    auth: oauth\n    oauth:\n      issuer: https://accounts.google.com\n      clientId: id\n      clientSecret: secret\n      scopes: [https://www.googleapis.com/auth/tasks.readonly]\npolicy:\n  - tool: "*"\n    action: ask\n`);
    const good = pending("fs.read_file", { path: "docs/good.md" }, "vault");
    const disconnected = pending("calendar.create_event", { title: "x" }, "unsigned");
    const decided = pending("fs.read_file", { path: "docs/decided.md" }, "vault");
    await post(`/api/inbox/${decided}/deny`, {});
    const expired = pending("fs.read_file", { path: "docs/late.md" }, "vault");
    const file = join(inboxRoot, `${expired}.json`);
    writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, "utf8")), expiresAt: new Date(Date.now() - 1000).toISOString() }));
    const r = (await (await post("/api/inbox/batch", { ids: [good, disconnected, decided, expired], approve: true })).json()) as { results: { id: string; ok: boolean; error?: string }[] };
    expect(r.results.map((x) => [x.id, x.ok])).toEqual([[good, true], [disconnected, false], [decided, false], [expired, false]]);
    expect(r.results[1]!.error).toMatch(/calendar needs a sign-in/);
    expect(r.results[2]!.error).toMatch(/already decided/);
    expect(r.results[3]!.error).toMatch(/expired/);
    // Nothing was decided behind the skips: the disconnected one is still open, the expired one still without a decision.
    const inbox = (await (await get("/api/inbox")).json()) as { pending: { id: string }[] };
    expect(inbox.pending.map((x) => x.id)).toContain(disconnected);
    expect(JSON.parse(readFileSync(file, "utf8")).decision).toBeUndefined();
    // A no is always allowed, disconnected service or not.
    const no = (await (await post("/api/inbox/batch", { ids: [disconnected], approve: false })).json()) as { results: { id: string; ok: boolean }[] };
    expect(no.results).toEqual([{ id: disconnected, ok: true }]);
    rmSync(join(root, "agents", "unsigned"), { recursive: true, force: true });
  });

  it("approvals become a suggestion, and applying it writes the rule into the Garufile", async () => {
    const inbox = new Inbox({ root: inboxRoot });
    const before = suggestRules(inbox.all(), { dismissed: new Set() }).length;
    for (const path of ["docs/a.md", "docs/b.md", "docs/c.md"]) expect((await post(`/api/inbox/${pending("fs.write_file", { path, content: "x" })}/approve`, {})).status).toBe(200);
    const sug = suggestRules(inbox.all(), { dismissed: new Set() }).find((s) => s.agent === "pip" && s.rule.tool === "fs.write_file");
    expect(sug).toBeTruthy();
    expect(suggestRules(inbox.all(), { dismissed: new Set() }).length).toBeGreaterThanOrEqual(before);
    const res = await post(`/api/suggestions/${encodeURIComponent(sug!.id)}/apply`, {});
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ applied: true, inserted: 0 });
    const file = readFileSync(join(root, "agents", "pip", "Garufile.yaml"), "utf8");
    expect(file).toContain("learned: approved");
    expect(file.indexOf("action: allow")).toBeLessThan(file.indexOf("action: ask"));
    expect((await post(`/api/suggestions/${encodeURIComponent(sug!.id)}/apply`, {})).status).toBe(404); // applied once
  });
});

describe("one agent asking another", () => {
  it("the rules: not itself, only through a door, not past two hops, not while busy", () => {
    const agents = [{ name: "tomay", door: false }, { name: "bea", door: true }, { name: "rook", door: true }];
    const q = (o: Partial<Parameters<typeof askRefusal>[0]>) => askRefusal({ asker: "tomay", target: "bea", hop: 0, agents, busy: false, ...o });
    expect(q({})).toBeNull();
    expect(q({ target: "tomay" })).toMatch(/can't ask itself/);
    expect(q({ target: "nook" })).toMatch(/no agent named "nook"; the agents that can be asked are: bea, rook/);
    expect(q({ asker: "bea", target: "tomay" })).toMatch(/tomay has no door/);
    expect(q({ hop: MAX_ASK_HOPS })).toMatch(/too many agents in a row/);
    expect(q({ hop: MAX_ASK_HOPS - 1 })).toBeNull();
    expect(q({ busy: true })).toMatch(/bea is busy/);
  });
});

describe("the daily cap", () => {
  it("once today's runs reach the cap, nothing starts it until tomorrow: not Run now, not its door, not a message", async () => {
    const agent = async () => ((await (await get("/api/agents")).json()) as { agents: { name: string; capped: boolean; budget: { maxRunsPerDay: number | null } }[] }).agents.find((a) => a.name === "once")!;
    expect(await agent()).toMatchObject({ capped: false, budget: { maxRunsPerDay: 1 } });
    // One run today, as the recorder leaves it.
    const r = new Recorder({ root: join(root, ".garu", "runs"), agent: "once" });
    r.record({ type: "run.start", agent: "once", model: "fake/any", trigger: "ui" });
    r.record({ type: "run.end", status: "ok" });
    expect((await agent()).capped).toBe(true);
    const again = await post("/api/agents/once/run", {});
    expect(again.status).toBe(429);
    expect(((await again.json()) as { error: string }).error).toContain("once has already run 1 times today");
    expect((await post("/api/agents/once/hooks/nudge", { message: "hi" })).status).toBe(429);
    expect((await post("/api/agents/once/chat", { text: "hi" })).status).toBe(429);
  }, 15_000);
});

describe("the live stream", () => {
  it("says hello with the build of the page it serves, so a stale page can reload itself", async () => {
    const res = await fetch(`${base}/api/events?token=${token}`);
    expect(res.status).toBe(200);
    const reader = res.body!.getReader();
    const first = new TextDecoder().decode((await reader.read()).value);
    await reader.cancel();
    expect(first).toContain("event: hello");
    expect(first).toContain('data: {"build":"0.1.0 · abc1234 · 2026-11-12 23:00 UTC"}');
  });
});

describe("the push", () => {
  it("an ask is pushed with the agent, the tool and the reason, never the arguments", async () => {
    const now = new Date();
    await notify(`http://127.0.0.1:${pingPort}/garu-test`, { id: "t99", agent: "pip", runId: "r1", callId: "c1", tool: "fs.write_file", args: { path: "secret/notes.md", content: "hunter2 and the whole letter" }, reason: "writing", createdAt: now.toISOString(), expiresAt: new Date(now.getTime() + 60_000).toISOString() }, "https://mac.example.ts.net");
    const p = [...pings].reverse().find((x) => x.title === "Garu: approval needed (pip)")!;
    expect(p).toBeTruthy();
    expect(p.click).toBe("https://mac.example.ts.net/#/inbox");
    expect(p.body).toContain("pip wants fs.write_file");
    expect(p.body).toContain("reason: writing");
    expect(p.body).not.toContain("hunter2");
    expect(p.body).not.toContain("notes.md");
  });
});

describe("the last call", () => {
  it("an ask with under an hour left gets one more push, saying when it becomes a deny; never a second one", async () => {
    const mine = () => pings.filter((p) => p.title === "Garu: last call (pip)" && p.body.startsWith("pip still waits on fs.last_call_tool;"));
    const id = pending("fs.last_call_tool", { path: "notes.md", content: "hunter2" }, "pip"); // expires in a minute: well inside the last hour
    for (let i = 0; i < 200 && mine().length === 0; i++) await new Promise((r) => setTimeout(r, 50));
    expect(mine().length).toBe(1);
    expect(mine()[0]!.body).toMatch(/^pip still waits on fs.last_call_tool; with no answer it becomes a deny at \d/);
    expect(mine()[0]!.body).not.toContain("hunter2");
    // The sweeper runs again on every decision; the same ask is not called twice.
    await post(`/api/inbox/${id}/deny`, {});
    await new Promise((r) => setTimeout(r, 700));
    expect(mine().length).toBe(1);
  }, 15_000);
});

describe("the sign-in ping", () => {
  it("a Google sign-in six days old gets one push, and only one across sweeps", async () => {
    const mine = () => pings.filter((p) => p.title === "Garu: sign-in expiring (gog)");
    for (let i = 0; i < 200 && mine().length === 0; i++) await new Promise((r) => setTimeout(r, 50));
    expect(mine().length).toBe(1);
    expect(mine()[0]!.body).toMatch(/^gog's calendar sign-in is 6 days old; Google ends it at 7\. Sign in again on your computer\./);
    expect(Object.keys(JSON.parse(readFileSync(join(root, ".garu", "signin-pings.json"), "utf8")) as Record<string, string>).some((k) => k.startsWith("gog/calendar@"))).toBe(true);
    // Another sweep (a new ask triggers one): no second push for the same sign-in.
    pending("fs.write_file", { path: "x.md", content: "y" }, "pip");
    await new Promise((r) => setTimeout(r, 900));
    expect(mine().length).toBe(1);
  }, 15_000);
});

describe("sign in again from the page", () => {
  it("the control room starts the browser sign-in and the browser's return finishes it; the wrong door is refused", async () => {
    expect((await post("/api/agents/nobody/signin", { server: "cal" })).status).toBe(404);
    expect((await post("/api/agents/loc/signin", { server: "nope" })).status).toBe(404);
    expect((await post("/api/agents/pip/signin", { server: "fs" })).status).toBe(400);
    const loc = async () => ((await (await get("/api/agents")).json()) as { agents: { name: string; signIn: string[] }[] }).agents.find((x) => x.name === "loc")!;
    expect((await loc()).signIn).toEqual(["cal"]);
    const started = await post("/api/agents/loc/signin", { server: "cal" });
    expect(started.status).toBe(202);
    const { url } = (await started.json()) as { url: string };
    const u = new URL(url);
    expect(u.origin).toBe(issuer.url);
    expect(u.searchParams.get("redirect_uri")).toBe(AUTH_REDIRECT_URL);
    // One at a time: the loopback port is taken while it waits.
    expect((await post("/api/agents/loc/signin", { server: "cal" })).status).toBe(409);
    expect(await (await fetch(`${AUTH_REDIRECT_URL}?code=ok-code`)).text()).toContain("Signed in");
    for (let i = 0; i < 100 && !logLines.some((l) => /loc: signed in to cal again/.test(l)); i++) await new Promise((r) => setTimeout(r, 50));
    expect(logLines.some((l) => /loc: signed in to cal again/.test(l))).toBe(true);
    expect((await loc()).signIn).toEqual([]);
  });
});

describe("try a call", () => {
  it("answers with the policy's decision and the rule that made it, without a run", async () => {
    const tryIt = async (agent: string, tool: unknown, args?: unknown) => { const r = await post(`/api/agents/${agent}/policy/try`, { tool, args }); return { status: r.status, body: (await r.json()) as { action?: string; ruleIndex?: number; matched?: string; reason?: string; error?: string } }; };
    // vault keeps pip's rules untouched (other tests edit pip's).
    expect((await tryIt("vault", "fs.write_file", { path: "notes.md" })).body).toMatchObject({ action: "ask", ruleIndex: 0, matched: "fs.write_file", reason: "writing" });
    expect((await tryIt("vault", "fs.read_file")).body).toMatchObject({ action: "block", ruleIndex: 1, matched: "*" });
    expect((await tryIt("gog", "calendar.list_events")).body).toMatchObject({ action: "block", ruleIndex: 0, matched: "*" });
    expect((await tryIt("pip", "fs")).status).toBe(400);
    expect((await tryIt("pip", 7)).status).toBe(400);
    expect((await tryIt("nobody", "fs.read_file")).status).toBe(404);
  });
});

describe("backups from the page", () => {
  it("makes one now, lists it in the settings, and hands it back as a download", async () => {
    const r = await post("/api/backups", {});
    expect(r.status).toBe(201);
    const made = (await r.json()) as { name: string; bytes: number; backups: { name: string }[] };
    expect(made.name).toMatch(/^garu-backup-\d{4}-\d{2}-\d{2}-\d{4}\.tgz$/);
    expect(made.backups[0]!.name).toBe(made.name);
    const settings = (await (await get("/api/settings")).json()) as { backups: { name: string; bytes: number }[]; backupDir: string };
    expect(settings.backups.some((b) => b.name === made.name)).toBe(true);
    expect(settings.backupDir).toBe(join(root, ".garu-backups"));
    const dl = await get(`/api/backups/${made.name}`);
    expect(dl.status).toBe(200);
    expect(dl.headers.get("content-type")).toBe("application/gzip");
    expect((await dl.arrayBuffer()).byteLength).toBe(made.bytes);
    expect((await get("/api/backups/garu-backup-2000-01-01-0000.tgz")).status).toBe(404);
    expect((await get("/api/backups/notes.md")).status).toBe(404);
  });
});

describe("while you were away", () => {
  it("counts what happened since a moment, with the runs that stopped and the asks that expired", async () => {
    expect((await get("/api/since?at=nope")).status).toBe(400);
    // A run of vault's that failed just now, written straight into the store.
    const rec = new Recorder({ root: join(root, ".garu", "runs"), agent: "vault" });
    rec.record({ type: "run.start", agent: "vault", model: "fake/any", trigger: "cron" });
    rec.record({ type: "error", message: "the tool server went away" });
    rec.record({ type: "run.end", status: "error", summary: "the tool server went away" });
    const r = (await (await get(`/api/since?at=${encodeURIComponent(new Date(Date.now() - 86_400_000).toISOString())}`)).json()) as { runs: number; failed: number; failedRuns: { agent: string; runId: string; status: string; summary: string | null }[]; expiredAsks: unknown[]; waiting: number };
    expect(r.runs).toBeGreaterThan(0);
    expect(r.failed).toBeGreaterThan(0);
    expect(r.failedRuns.some((x) => x.agent === "vault" && x.status === "error" && x.summary === "the tool server went away")).toBe(true);
    expect(Array.isArray(r.expiredAsks)).toBe(true);
    expect(typeof r.waiting).toBe("number");
    const none = (await (await get(`/api/since?at=${encodeURIComponent(new Date(Date.now() + 60_000).toISOString())}`)).json()) as { runs: number; failedRuns: unknown[] };
    expect(none.runs).toBe(0);
    expect(none.failedRuns).toEqual([]);
  });
});

describe("a new agent from the page", () => {
  it("offers the choices, writes the Garufile with a closed policy, and refuses a bad or taken name", async () => {
    const o = (await (await get("/api/new")).json()) as { kinds: { kind: string; suggested: string }[]; schedules: { key: string }[]; models: { model: string; cap: number | null }[]; taken: string[] };
    expect(o.kinds.find((k) => k.kind === "cat")!.suggested).toBe("mochi"); // pip is taken
    expect(o.schedules.map((s) => s.key)).toContain("weekday-morning");
    expect(o.models.length).toBeGreaterThan(0);
    expect(o.taken).toContain("pip");
    expect((await post("/api/agents", { name: "Bad Name", task: "x", model: "fake/any", schedule: "manual" })).status).toBe(400);
    expect((await post("/api/agents", { name: "pip", task: "x", model: "fake/any", schedule: "manual" })).status).toBe(409);
    expect((await post("/api/agents", { name: "newt", task: "x", model: "fake/any", schedule: { cron: "not a cron" } })).status).toBe(400);
    expect((await post("/api/agents", { name: "newt", task: "x", model: "nope", schedule: "manual" })).status).toBe(400);
    const r = await post("/api/agents", { name: "newt", kind: "frog", tagline: "hops", task: "Watches the pond. Says when it changes.", model: "ollama/qwen3:8b", schedule: "daily", web: { hosts: ["api.example.com"] }, fs: { path: "", write: "ask" }, webhook: null, maxCostUsd: null, maxRunsPerDay: 2, memory: true });
    expect(r.status).toBe(201);
    expect((await r.json()) as unknown).toMatchObject({ name: "newt", file: join("agents", "newt", "Garufile.yaml"), cron: "0 9 * * *" });
    const text = readFileSync(join(root, "agents", "newt", "Garufile.yaml"), "utf8");
    expect(text).toContain("name: newt");
    expect(text).toContain("kind: frog");
    expect(text).toContain("maxRunsPerDay: 2");
    expect(text).toContain("memory: true");
    expect(text).toMatch(/tool: "\*"\s+action: block/);
    expect(existsSync(join(root, "agents", "newt", "workspace"))).toBe(true);
    const agents = ((await (await get("/api/agents")).json()) as { agents: { name: string; cron: string | null; memory: boolean }[] }).agents;
    expect(agents.find((a) => a.name === "newt")).toMatchObject({ cron: "0 9 * * *", memory: true });
    expect(logLines.some((l) => /newt: made from the page/.test(l))).toBe(true);
  });

  it("previews the file without writing it, creates exactly what was read, and says so once when asked twice", async () => {
    const o = (await (await get("/api/new")).json()) as { kinds: { kind: string; suggested: string; free: string[] }[]; models: { model: string; kind: string }[]; up: boolean; askTimeoutMin: number; zone: string };
    const cat = o.kinds.find((k) => k.kind === "cat")!;
    expect(cat.free).not.toContain("pip"); // taken here
    expect(cat.free).not.toContain("nook"); // one of Garu's own
    expect(o.models.every((m) => ["priced", "unpriced", "local"].includes(m.kind))).toBe(true);
    expect(o.up).toBe(false);
    expect(o.askTimeoutMin).toBe(1); // this server's --ask-timeout, not the kernel's fallback
    expect(typeof o.zone).toBe("string");
    const body = { name: "pebble", kind: "penguin", task: "Look through ./agents/pebble/workspace and keep INDEX.md up to date.", model: "ollama/qwen3:8b", schedule: { cron: "0 9 * * 1-5" }, web: null, fs: { path: "./agents/pebble/workspace", write: "ask" }, webhook: null, maxCostUsd: null, maxRunsPerDay: 6, memory: true, memoryWrite: "allow" };
    const p = await post("/api/new/preview", body);
    expect(p.status).toBe(200);
    const preview = (await p.json()) as { text: string; fingerprint: string; cron: string; nextAt: string | null; kind: string; fs: { exists: boolean; madeByGaru: boolean; hasIndex: boolean }; rules: { tool: string; action: string }[]; tools: string[]; askTimeoutMin: number; needs: string[] };
    expect(preview.text).toContain("name: pebble");
    expect(preview.fingerprint).toMatch(/^[0-9a-f]{12}$/);
    expect(preview.cron).toBe("0 9 * * 1-5");
    expect(preview.nextAt).toBeNull(); // this server runs with up: false
    expect(preview.kind).toBe("local");
    expect(preview.fs).toEqual({ path: "./agents/pebble/workspace", exists: false, hasIndex: false, madeByGaru: true });
    expect(preview.rules.find((r) => r.tool === "garu.remember")?.action).toBe("allow");
    expect(preview.tools).toEqual(["fs"]);
    expect(preview.askTimeoutMin).toBe(1);
    expect(preview.needs).toEqual([]);
    // nothing was written, scheduled or granted
    expect(existsSync(join(root, "agents", "pebble"))).toBe(false);
    expect(((await (await get("/api/agents")).json()) as { agents: { name: string }[] }).agents.some((a) => a.name === "pebble")).toBe(false);
    // a stale fingerprint is refused before anything is written
    const stale = await post("/api/agents", { ...body, fingerprint: "000000000000" });
    expect(stale.status).toBe(409);
    expect(((await stale.json()) as { fingerprint: string }).fingerprint).toBe(preview.fingerprint);
    expect(existsSync(join(root, "agents", "pebble"))).toBe(false);
    // the file written is the file read
    const made = await post("/api/agents", { ...body, fingerprint: preview.fingerprint });
    expect(made.status).toBe(201);
    expect(readFileSync(join(root, "agents", "pebble", "Garufile.yaml"), "utf8")).toBe(preview.text);
    expect(existsSync(join(root, "agents", "pebble", "workspace"))).toBe(true);
    // the same body again (a lost answer, a second tap): already here, not a second agent and not a 409
    const again = await post("/api/agents", { ...body, fingerprint: preview.fingerprint });
    expect(again.status).toBe(200);
    expect((await again.json()) as unknown).toMatchObject({ name: "pebble", already: true });
    // a different file under the same name is still refused
    expect((await post("/api/agents", { ...body, task: "Something else." })).status).toBe(409);
    // the preview now sees the folder Garu made, and an INDEX.md put there
    writeFileSync(join(root, "agents", "pebble", "workspace", "INDEX.md"), "# Notes\n");
    const again2 = (await (await post("/api/new/preview", { ...body, name: "pebble2" })).json()) as { fs: { exists: boolean; hasIndex: boolean } };
    expect(again2.fs).toMatchObject({ exists: true, hasIndex: true });
    // a bad body is refused by the preview the same way the create refuses it
    expect((await post("/api/new/preview", { ...body, schedule: { cron: "nope" } })).status).toBe(400);
    expect((await post("/api/new/preview", { ...body, name: "Bad Name" })).status).toBe(400);
    // a prototype's property name is not a face or a schedule
    expect((await post("/api/new/preview", { ...body, kind: "toString" })).status).toBe(200);
    expect(((await (await post("/api/new/preview", { ...body, kind: "toString" })).json()) as { text: string }).text).not.toContain("toString");
    expect((await post("/api/new/preview", { ...body, schedule: "constructor" })).status).toBe(400);
    // a relative folder never climbs out of this Garu's folder, in the preview or the create
    const probe = `outside-probe-${process.pid}-${Date.now()}`;
    expect((await post("/api/new/preview", { ...body, name: "climber", fs: { path: `./../${probe}`, write: "ask" } })).status).toBe(400);
    expect((await post("/api/agents", { ...body, name: "climber", fs: { path: `../${probe}`, write: "ask" } })).status).toBe(400);
    expect(existsSync(join(root, "..", probe))).toBe(false);
    expect(existsSync(join(root, "agents", "climber"))).toBe(false);
    // a relative path that is a file is not a folder Garu would make
    writeFileSync(join(root, "blockfile"), "x");
    const onFile = (await (await post("/api/new/preview", { ...body, name: "pebble3", fs: { path: "./blockfile", write: "ask" } })).json()) as { fs: { exists: boolean; madeByGaru: boolean; isFile?: boolean } };
    expect(onFile.fs).toMatchObject({ exists: false, madeByGaru: false, isFile: true });
    // with the scheduler off, the preview promises no first fire
    expect(((await (await post("/api/new/preview", body)).json()) as { nextAt: string | null }).nextAt).toBeNull();
  });
});

describe("the month's budget", () => {
  it("pushes once at 80% and once past 100%, with the amounts", async () => {
    process.env["GARU_MONTHLY_BUDGET_USD"] = "0.5";
    const spend = (id: string, usd: number) => { const rec = new Recorder({ root: join(root, ".garu", "runs"), agent: "vault" }); rec.record({ type: "run.start", agent: "vault", model: "fake/any", trigger: "cron" }); rec.record({ type: "run.end", status: "ok", costUsd: usd, priced: true }); return id; };
    const mine = () => pings.filter((p) => /this month's budget/.test(p.title));
    try {
      spend("b1", 0.42);
      pending("fs.write_file", { path: "budget-1.md", content: "x" }, "pip"); // a decision sweeps
      for (let i = 0; i < 100 && mine().length === 0; i++) await new Promise((r) => setTimeout(r, 50));
      expect(mine().length).toBe(1);
      expect(mine()[0]!.title).toBe("Garu: 80% of this month's budget");
      expect(mine()[0]!.body).toMatch(/^\$0\.42\d? spent this month, 80% of the \$0\.50\d? budget/);
      pending("fs.write_file", { path: "budget-2.md", content: "x" }, "pip");
      await new Promise((r) => setTimeout(r, 400));
      expect(mine().length).toBe(1);
      spend("b2", 0.1);
      pending("fs.write_file", { path: "budget-3.md", content: "x" }, "pip");
      for (let i = 0; i < 100 && mine().length < 2; i++) await new Promise((r) => setTimeout(r, 50));
      expect(mine().length).toBe(2);
      expect(mine()[1]!.title).toBe("Garu: over this month's budget");
      expect(JSON.parse(readFileSync(join(root, ".garu", "budget-pings.json"), "utf8"))).toMatchObject({ levels: [80, 100] });
    } finally {
      delete process.env["GARU_MONTHLY_BUDGET_USD"];
    }
  }, 15_000);
});

/** This computer's calendar month, the one the sheet files a run under: never the UTC one, which is tomorrow's after 5 PM in Denver. */
const localMonth = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
/** A run log written by hand with the start it says, so a test can put a run on either side of a month's midnight. */
const runAt = (agent: string, start: Date, runId: string) => {
  const dir = join(root, ".garu", "runs", agent); mkdirSync(dir, { recursive: true });
  const line = (seq: number, event: unknown) => JSON.stringify({ seq, ts: start.toISOString(), runId, agent, event });
  writeFileSync(join(dir, `${runId}.jsonl`), [line(1, { type: "run.start", agent, model: "ollama/test", trigger: "ui" }), line(2, { type: "run.end", status: "ok" })].join("\n") + "\n");
};

describe("the job, the sheet and the retirement", () => {
  it("changes an agent's description and prompt from the page, hands the month's runs out as CSV, and retires an agent", async () => {
    const bad = await post("/api/agents/newt/settings", { prompt: "  " });
    expect(bad.status).toBe(400);
    const r = await post("/api/agents/newt/settings", { description: "Watches the pond.", prompt: "You are newt.\n\n1. Look at the pond.\n2. Say what changed." });
    expect(r.status).toBe(200);
    expect((await r.json()) as unknown).toMatchObject({ description: "Watches the pond.", prompt: "You are newt.\n\n1. Look at the pond.\n2. Say what changed.\n" });
    const text = readFileSync(join(root, "agents", "newt", "Garufile.yaml"), "utf8");
    expect(text).toMatch(/description: "?Watches the pond\."?\n/);
    expect(text).toContain("prompt: |");
    expect(text).toContain("  2. Say what changed.");

    const csv = await get(`/api/runs.csv?month=${localMonth(new Date())}`);
    expect(csv.status).toBe(200);
    expect(csv.headers.get("content-type")).toContain("text/csv");
    const lines = (await csv.text()).trim().split("\n");
    expect(lines[0]).toBe("agent,started,trigger,status,turns,cost_usd,model,run_id");
    expect(lines.some((l) => l.startsWith("vault,"))).toBe(true);
    expect((await get("/api/runs.csv?month=nope")).status).toBe(400);
    // The month is this computer's calendar, whatever zone the test runs in: a run at 11:30 PM on December 31 belongs to
    // December, one ten minutes after midnight to January, and the turn of the year is no different from any other month's.
    runAt("edge", new Date(2026, 11, 31, 23, 30), "20261231-233000-edge0001");
    runAt("edge", new Date(2027, 0, 1, 0, 10), "20270101-001000-edge0002");
    runAt("edge", new Date(2026, 10, 30, 23, 59), "20261130-235900-edge0003");
    const dec = (await (await get("/api/runs.csv?month=2026-12")).text()).split("\n").filter((l) => l.startsWith("edge,"));
    expect(dec).toHaveLength(1);
    expect(dec[0]).toMatch(/^edge,2026-12-31 /); // the day is this computer's; the clock's format is the locale's
    expect(dec[0]).toContain("edge0001");
    const jan = (await (await get("/api/runs.csv?month=2027-01")).text()).split("\n").filter((l) => l.startsWith("edge,"));
    expect(jan.map((l) => l.split(",").at(-1))).toEqual(["20270101-001000-edge0002"]);
    const nov = (await (await get("/api/runs.csv?month=2026-11")).text()).split("\n").filter((l) => l.startsWith("edge,"));
    expect(nov.map((l) => l.split(",").at(-1))).toEqual(["20261130-235900-edge0003"]);

    expect((await post("/api/agents/nobody/retire", {})).status).toBe(404);
    // A run of newt's, so the retirement has runs to keep: they stay on disk, and newt leaves the list all the same.
    const rec = new Recorder({ root: join(root, ".garu", "runs"), agent: "newt" });
    rec.record({ type: "run.start", agent: "newt", model: "fake/any", trigger: "ui" });
    rec.record({ type: "run.end", status: "ok" });
    const gone = await post("/api/agents/newt/retire", {});
    expect(gone.status).toBe(200);
    const { movedTo } = (await gone.json()) as { movedTo: string };
    expect(movedTo).toMatch(/^\.garu\/retired\/newt-\d{8}-\d{4}$/);
    expect(existsSync(join(root, movedTo, "Garufile.yaml"))).toBe(true);
    expect(existsSync(join(root, "agents", "newt"))).toBe(false);
    const names = ((await (await get("/api/agents")).json()) as { agents: { name: string }[] }).agents.map((a) => a.name);
    expect(names).not.toContain("newt");
    expect(existsSync(join(root, ".garu", "runs", "newt"))).toBe(true);
    expect(logLines.some((l) => /newt: retired to \.garu\/retired\/newt-/.test(l))).toBe(true);
  });
});

describe("the doors hold", () => {
  it("a path-shaped name, a dotted file, a wrong month and a bad variable are refused at every new door", async () => {
    // Names that try to leave the agents folder or the retired folder.
    for (const name of ["..", "../x", "a/../b", ".hidden", "x%2F..%2Fy", "a b", "-x"]) {
      expect((await post("/api/agents", { name, task: "x", model: "fake/any", schedule: "manual" })).status, name).toBe(400);
      expect([400, 404]).toContain((await post(`/api/agents/${name}/retire`, {})).status);
      expect([400, 404]).toContain((await post(`/api/agents/${name}/signin`, { server: "x" })).status);
      expect([400, 404]).toContain((await post(`/api/agents/${name}/policy/try`, { tool: "a.b" })).status);
    }
    // The download hands out backups by their exact name only.
    for (const file of ["../.garu/ui-token", "..%2F..%2Fnotes.md", "garu-backup-2026-11-25-1048.tgz/../x", "notes.md", "garu-backup-x.tgz"]) {
      expect((await get(`/api/backups/${file}`)).status, file).toBe(404);
    }
    expect((await get("/api/runs.csv?month=2026-11%0aagent")).status).toBe(400);
    expect((await get("/api/runs.csv?month=../x")).status).toBe(400);
    // A webhook variable is a name, never a value; a folder path is text, never a command.
    expect((await post("/api/agents", { name: "zz", task: "x", model: "fake/any", schedule: "manual", webhook: { envVar: "https://evil.example" } })).status).toBe(400);
    expect((await post("/api/agents", { name: "zz", task: "x", model: "fake/any", schedule: "manual", webhook: { envVar: "x; rm -rf" } })).status).toBe(400);
    expect(existsSync(join(root, "agents", "zz"))).toBe(false);
    // A cell that starts with = or + is quoted in the sheet so a spreadsheet never runs it.
    const rec = new Recorder({ root: join(root, ".garu", "runs"), agent: "vault" });
    rec.record({ type: "run.start", agent: "vault", model: "=cmd|' /C calc'!A0", trigger: "ui" });
    rec.record({ type: "run.end", status: "ok" });
    const csv = await (await get(`/api/runs.csv?month=${localMonth(new Date())}`)).text();
    expect(csv).toContain("\"'=cmd|' /C calc'!A0\"");
  });
});

describe("the notebook", () => {
  it("the owner reads, adds and drops notes from the agent's page; a bad name or an empty note is refused", async () => {
    expect((await get("/api/agents/..%2Fx/memory")).status).toBe(400);
    const empty = await (await get("/api/agents/pip/memory")).json() as { enabled: boolean; notes: unknown[] };
    expect(empty).toMatchObject({ enabled: false, notes: [] });
    expect((await post("/api/agents/pip/memory", { note: "  " })).status).toBe(400);
    const added = await (await post("/api/agents/pip/memory", { note: "Maria is out on Fridays" })).json() as { notes: { text: string; at?: string }[] };
    expect(added.notes).toEqual([{ text: "Maria is out on Fridays", at: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) }]);
    expect((await post("/api/agents/pip/memory", { note: "Maria is out on Fridays" })).status).toBe(400);
    expect((await post("/api/agents/pip/memory/forget", { note: "nothing like it" })).status).toBe(404);
    const gone = await (await post("/api/agents/pip/memory/forget", { note: "Maria is out on Fridays" })).json() as { notes: unknown[] };
    expect(gone.notes).toEqual([]);
  });
});

describe("the rest", () => {
  it("Run now on a Garufile the loop refuses is logged, and the server lives on", async () => {
    const res = await post("/api/agents/pip/run", {});
    expect(res.status).toBe(202);
    await new Promise((r) => setTimeout(r, 300));
    expect((await get("/api/agents")).status).toBe(200);
    expect(logLines.some((l) => /✖ pip: unknown model provider "fake"/.test(l))).toBe(true);
    // The phone hears that pip stopped, with the reason and a link to the agent, once today however many times it fails.
    const stopped = () => pings.filter((p) => p.title === "Garu: pip stopped");
    for (let i = 0; i < 100 && stopped().length === 0; i++) await new Promise((r) => setTimeout(r, 50));
    expect(stopped().length).toBe(1);
    expect(stopped()[0]!.body).toMatch(/^pip's run failed: unknown model provider "fake"/);
    // No Tailscale here, so no link; with one the push opens the run.
    expect(stopped()[0]!.click).toBe("");
    await post("/api/agents/pip/run", {});
    await new Promise((r) => setTimeout(r, 400));
    expect(stopped().length).toBe(1);
    expect(JSON.parse(readFileSync(join(root, ".garu", "fail-pings.json"), "utf8"))).toHaveProperty("pip");
  });

  it("the webhook door starts a run with the message as its input, and only through a declared hook", async () => {
    expect((await post("/api/agents/pip/hooks/nope", { message: "hi" })).status).toBe(404);
    expect((await post("/api/agents/nobody/hooks/nudge", {})).status).toBe(404);
    expect((await post("/api/agents/pip/hooks/nudge", { message: 42 })).status).toBe(400);
    expect((await post("/api/agents/pip/hooks/nudge", { message: "x".repeat(8001) })).status).toBe(400);
    // slow's model passes the provider check (pip's "fake" fails before anything is recorded), so its run is on the books.
    const res = await post("/api/agents/slow/hooks/nudge", { message: "Lena asked about the homepage" });
    expect(res.status).toBe(202);
    await new Promise((r) => setTimeout(r, 300));
    expect(logLines.some((l) => /▶ slow \(webhook nudge, with a message\)/.test(l))).toBe(true);
    for (let i = 0; i < 100; i++) {
      const now = (await (await get("/api/agents")).json()) as { agents: { name: string; status: string }[] };
      if (now.agents.find((x) => x.name === "slow")?.status !== "working") break;
      await new Promise((r) => setTimeout(r, 100));
    }
    // The run is on the books with its trigger, like a cron fire would be.
    const runs = (await (await get("/api/runs?agent=slow")).json()) as { trigger: string }[];
    expect(runs.some((r) => r.trigger === "webhook:nudge")).toBe(true);
  }, 15_000);

  it("a parked run comes back on its own once its ask is answered, in the same log", async () => {
    const logRoot = join(root, ".garu", "runs");
    // A run of slow that parked on a write, as the kernel leaves it: a log ending in run.parked and the state beside it.
    const rec = new Recorder({ root: logRoot, agent: "slow" });
    rec.record({ type: "run.start", agent: "slow", model: "ollama/test", trigger: "cron:0 8 * * *" });
    rec.record({ type: "tool.request", callId: "c-park", request: { server: "fs", tool: "write_file", args: { path: "notes.md", content: "new" } } });
    rec.record({ type: "policy.decision", callId: "c-park", decision: { action: "ask", ruleIndex: 0, matched: "fs.write_file", reason: "writing" } });
    rec.record({ type: "approval.requested", callId: "c-park" });
    const id = pending("fs.write_file", { path: "notes.md", content: "new" }, "slow");
    rec.record({ type: "run.parked", requests: [id] });
    writeParked(logRoot, {
      version: 1, agent: "slow", runId: rec.runId, trigger: "cron:0 8 * * *", parkedAt: new Date().toISOString(), host: { hop: 0 },
      messages: [{ role: "user", content: [{ type: "text", text: "Carry out your standing instructions now." }] }, { role: "assistant", content: [{ type: "tool_use", id: "t1", name: "fs__write_file", input: { path: "notes.md", content: "new" } }] }],
      step: [{ kind: "waiting", call: { toolUseId: "t1", name: "fs__write_file", qualified: "fs.write_file", args: { path: "notes.md", content: "new" }, callId: "c-park", requestId: id, decision: { action: "ask", ruleIndex: 0, matched: "fs.write_file", reason: "writing" } } }],
      turn: 1, completed: 1, totalCost: 0, inputTokens: 10, outputTokens: 5, unmetered: false, sent: { calls: 0, writes: 0 },
    });
    // Nothing happens while the ask is open.
    await new Promise((r) => setTimeout(r, 500));
    expect(readParked(logRoot, "slow", rec.runId)).not.toBeNull();
    expect((await (await get("/api/runs?agent=slow")).json() as { runId: string; status: string }[]).find((r) => r.runId === rec.runId)?.status).toBe("parked");

    expect((await post(`/api/inbox/${id}/approve`, {})).status).toBe(200);
    for (let i = 0; i < 100 && readParked(logRoot, "slow", rec.runId); i++) await new Promise((r) => setTimeout(r, 100));
    expect(readParked(logRoot, "slow", rec.runId)).toBeNull();
    expect(logLines.some((l) => l.includes(`▶ slow (resuming ${rec.runId}`))).toBe(true);
    for (let i = 0; i < 100; i++) {
      const now = (await (await get("/api/agents")).json()) as { agents: { name: string; status: string }[] };
      if (now.agents.find((x) => x.name === "slow")?.status !== "working") break;
      await new Promise((r) => setTimeout(r, 100));
    }
    // Same log: the resume follows the park; slow's tool server isn't a real one, so the run then ends in error, with run.end on the books.
    const types = readRun(rec.path).map((e) => e.event.type);
    expect(types.slice(types.indexOf("run.parked"), types.indexOf("run.parked") + 2)).toEqual(["run.parked", "run.resumed"]);
    expect(types.at(-1)).toBe("run.end");
    expect(types.filter((t) => t === "run.start")).toHaveLength(1);
  }, 20_000);

  it("two Run now taps in the same instant start one run; the other is refused", async () => {
    const [a, b] = await Promise.all([post("/api/agents/slow/run", {}), post("/api/agents/slow/run", {})]);
    expect([a.status, b.status].sort()).toEqual([202, 409]);
    const agents = (await (await get("/api/agents")).json()) as { agents: { name: string; status: string }[] };
    expect(agents.agents.find((x) => x.name === "slow")?.status).toBe("working");
    // The tool server exits and the run fails; wait for it so nothing is left running at the end.
    for (let i = 0; i < 100; i++) {
      const now = (await (await get("/api/agents")).json()) as { agents: { name: string; status: string }[] };
      if (now.agents.find((x) => x.name === "slow")?.status !== "working") break;
      await new Promise((r) => setTimeout(r, 100));
    }
    expect((await get("/api/agents")).status).toBe(200);
  }, 15_000);

  it("feed, cost and settings answer, and settings never carries a value", async () => {
    expect(Array.isArray(await (await get("/api/feed")).json())).toBe(true);
    expect(Array.isArray(await (await get("/api/cost")).json())).toBe(true);
    const s = (await (await get("/api/settings")).json()) as { version: string; login: { required: boolean; direct: boolean }; env: unknown[]; reachable: string; remotes: { signedInAt: string | null }[] };
    expect(s.login).toMatchObject({ required: false, direct: true });
    // how it can be reached, as a word, never an address; each sign-in says when it was made
    expect(["tailscale", "seen", "none"]).toContain(s.reachable);
    expect(s.remotes.every((r) => "signedInAt" in r)).toBe(true);
    expect(s.version).toBe((JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version: string }).version);
    expect(JSON.stringify(s)).not.toContain("hunter2");
    expect((await get("/api/nothing-here")).status).toBe(404);
  });

  it("says when Tailscale stopped serving it, from the file the sweeper keeps", async () => {
    expect(((await (await get("/api/agents")).json()) as { reach: unknown }).reach).toBeNull();
    const file = join(root, ".garu", "reach.json");
    writeFileSync(file, JSON.stringify({ url: "https://mac.ts.net/", lastSeenAt: "2026-11-15T17:00:00.000Z", lostAt: "2026-11-15T17:05:00.000Z" }));
    try {
      // The server caches the file once read; this process read it as "none" at start, so ask a fresh reader.
      const { Reach } = await import("./ui-reach.js");
      expect(new Reach(file).lost()).toEqual({ since: "2026-11-15T17:05:00.000Z", url: "https://mac.ts.net/" });
    } finally { rmSync(file); }
  });

  it("changes an agent's caps and schedule from its page, keeping the Garufile's comments", async () => {
    const file = join(root, "agents", "pip", "Garufile.yaml");
    const before = readFileSync(file, "utf8");
    expect((await post("/api/agents/pip/settings", { cron: "every monday" })).status).toBe(400);
    expect((await post("/api/agents/pip/settings", { maxRunsPerDay: "x" })).status).toBe(400);
    expect((await post("/api/agents/nope/settings", { maxRunsPerDay: 2 })).status).toBe(404);
    const paused = (await (await post("/api/agents/pip/settings", { paused: true })).json()) as { status: string; paused: boolean; nextRun: string | null };
    expect(paused.paused).toBe(true);
    expect(paused.nextRun).toBeNull();
    expect(["paused", "waiting"]).toContain(paused.status);
    expect(readFileSync(file, "utf8")).toContain("paused: true");
    expect(((await (await post("/api/agents/pip/settings", { paused: false })).json()) as { paused: boolean }).paused).toBe(false);
    const res = await post("/api/agents/pip/settings", { maxRunsPerDay: 2, memory: true });
    const r = (await res.json()) as { budget: { maxRunsPerDay: number | null }; memory: boolean; error?: string };
    expect(r.error, JSON.stringify(r)).toBeUndefined();
    expect(r.budget.maxRunsPerDay).toBe(2);
    expect(r.memory).toBe(true);
    const after = readFileSync(file, "utf8");
    expect(after).toContain("maxRunsPerDay: 2");
    expect(after).toContain("memory: true");
    // put it back for the tests that follow
    writeFileSync(file, before);
  });

  it("edits an agent's policy from its page, by position, and refuses a bad change whole", async () => {
    const file = join(root, "agents", "pip", "Garufile.yaml");
    const before = readFileSync(file, "utf8");
    const view = (await (await get("/api/agents")).json()) as { agents: { name: string; policy: { list: { tool: string; action: string }[] } }[] };
    const n = view.agents.find((x) => x.name === "pip")!.policy.list.length;
    expect(n).toBeGreaterThan(0);
    expect((await post("/api/agents/pip/policy", { edits: [] })).status).toBe(400);
    expect((await post("/api/agents/pip/policy", { edits: [{ op: "remove", index: 99 }] })).status).toBe(400);
    const r = (await (await post("/api/agents/pip/policy", { edits: [{ op: "add", index: 0, rule: { tool: "fs.read_text_file", action: "allow" } }, { op: "set", index: 0, reason: "reading is fine" }] })).json()) as { policy: { list: { tool: string; action: string; reason?: string }[] } };
    expect(r.policy.list.length).toBe(n + 1);
    expect(r.policy.list[0]).toEqual({ tool: "fs.read_text_file", action: "allow", reason: "reading is fine" });
    writeFileSync(file, before);
  });

  it("searches runs by their summary and by the asks' text", async () => {
    const all = (await (await get("/api/runs")).json()) as { runId: string; agent: string }[];
    expect((await (await get("/api/runs?q=zzz-nothing-says-this")).json()) as unknown[]).toEqual([]);
    const byAgent = (await (await get(`/api/runs?q=${all[0]!.agent.toUpperCase()}`)).json()) as { agent: string }[];
    expect(byAgent.length).toBeGreaterThan(0);
    expect(byAgent.every((r) => r.agent === all[0]!.agent)).toBe(true);
  });

  it("shows the week's note before Sunday posts it", async () => {
    const w = (await (await get("/api/weekly")).json()) as { text: string; posts: boolean };
    expect(w.text).toMatch(/^Garu, /);
    expect(w.posts).toBe(false);
  });

  it("rotating the token keeps the caller signed in and signs everyone else out", async () => {
    const old = token;
    const res = await post("/api/pair", {}, { ...viaProxy, ...bearer() });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { token: string };
    expect(body.token).not.toBe(old);
    expect(res.headers.get("set-cookie")).toContain(`garu_session=${body.token}`);
    expect((await get("/api/agents", { headers: { ...viaProxy, authorization: `Bearer ${old}` } })).status).toBe(401);
    token = body.token;
    expect((await get("/api/agents", { headers: { ...viaProxy, ...bearer() } })).status).toBe(200);
  });
});

describe("the public demo", () => {
  it("lets people look around and answer asks, but nothing else writes: no runs, edits, grants, dismissals or new key", async () => {
    const port = await freePort();
    // Its own folder: one control room per folder holds for the demo too, and the main server of this file has this root.
    const droot = mkdtempSync(join(tmpdir(), "garu-demo-"));
    cpSync(root, droot, { recursive: true });
    rmSync(join(droot, ".garu", "garu.lock"), { force: true });
    const demo = startUiServer({
      port, host: "127.0.0.1", root: droot, logRoot: join(droot, ".garu", "runs"), inboxRoot /* shared: the sample asks the test writes land there */, chatRoot: join(droot, ".garu", "chat"), memoryRoot: join(droot, ".garu", "memory"),
      grantsPath: join(droot, ".garu", "grants.jsonl"), dismissedPath: join(droot, ".garu", "dismissed.json"), staticDir: join(droot, "ui"),
      userName: "Test", decider: "Test (ui)", up: false, demo: true, askTimeoutMs: 60_000, tokenPath: join(root, ".garu", "ui-token"), log: () => {},
    });
    const b = `http://127.0.0.1:${port}`;
    const h = { authorization: `Bearer ${demo.token}`, "content-type": "application/json" };
    try {
      for (let i = 0; i < 40; i++) { try { if ((await fetch(`${b}/api/settings`, { headers: h })).ok) break; } catch { /* not listening yet */ } await new Promise((r) => setTimeout(r, 50)); }
      const agents = (await (await fetch(`${b}/api/agents`, { headers: h })).json()) as { demo: boolean; up: boolean; agents: { status: string }[] };
      expect(agents.demo).toBe(true);
      expect(agents.up).toBe(true); // the demo looks alive, though nothing runs
      expect(agents.agents.every((a) => a.status !== "needs-setup")).toBe(true);
      for (const path of ["/api/agents/pip/run", "/api/agents/pip/chat", "/api/suggestions/x/apply", "/api/suggestions/x/dismiss", "/api/grants/x/revoke", "/api/inbox/batch", "/api/pair", "/api/agents"]) {
        const r = await fetch(`${b}${path}`, { method: "POST", headers: h, body: JSON.stringify({ text: "hi", ids: [], approve: true, name: "demo-made", task: "x", model: "ollama/x", schedule: "manual" }) });
        expect(r.status, path).toBe(403);
      }
      // the preview writes nothing, so the demo may show it; it says nothing about the computer it runs on
      const pv = await fetch(`${b}/api/new/preview`, { method: "POST", headers: h, body: JSON.stringify({ name: "demo-made", task: "Say hi.", model: "ollama/x", schedule: "daily", web: null, fs: { path: "/etc", write: "ask" }, webhook: null, maxCostUsd: null, maxRunsPerDay: null, memory: false }) });
      expect(pv.status).toBe(200);
      const facts = (await pv.json()) as { fs: { exists: boolean; hasIndex: boolean }; needs: string[]; nextAt: string | null };
      expect(facts.fs).toMatchObject({ exists: false, hasIndex: false });
      expect(facts.needs).toEqual([]);
      expect(facts.nextAt).toMatch(/T/); // the demo pretends the clock is on, as /api/agents does
      expect(existsSync(join(root, "agents", "demo-made"))).toBe(false);
      // A plain answer to a sample ask is the one write a visitor may make; a 24h approve would leave a grant, so it isn't.
      const plain = pending("fs.write_file", { path: "docs/demo.md", content: "x" });
      const timed = pending("fs.write_file", { path: "docs/demo2.md", content: "x" });
      expect((await fetch(`${b}/api/inbox/${timed}/approve`, { method: "POST", headers: h, body: JSON.stringify({ for: "24h" }) })).status).toBe(403);
      expect((await fetch(`${b}/api/inbox/${plain}/approve`, { method: "POST", headers: h, body: JSON.stringify({}) })).status).toBe(200);
      expect((await fetch(`${b}/api/inbox/${timed}/deny`, { method: "POST", headers: h, body: JSON.stringify({ note: "no" }) })).status).toBe(200);
      expect(readFileSync(join(droot, ".garu", "ui-token"), "utf8").trim()).toBe(demo.token);
    } finally { await demo.close(); }
  });
});

describe("bringing a shared agent from the page", () => {
  it("lists the catalog with what is already here, looks before it lands, then writes it once", async () => {
    const c = (await (await get("/api/catalog")).json()) as { url: string; agents: { name: string; here: boolean; kind?: string }[] };
    expect(c.url).toBe("https://example.com/agents.json");
    expect(c.agents.map((a) => [a.name, a.here])).toEqual([["pond", false], ["pip", true], ["home", false]]);
    const look = await post("/api/install", { source: "pond" });
    expect(look.status).toBe(200);
    expect(await look.json()).toMatchObject({ name: "pond", description: "", taken: false, source: "pond" });
    expect(((await (await post("/api/install", { source: "pond" })).json()) as { lines: string[] }).lines.join("\n")).toContain("0 7 * * *");
    // the look carries what the Adjust screen reads: the file itself and its facts
    const full = (await (await post("/api/install", { source: "pond" })).json()) as { cron: string | null; model: string; memory: boolean; rules: unknown[]; tools: string[]; text: string; needs: string[]; signIn: string[]; budget: { maxCostUsd: number | null } };
    expect(full.cron).toBe("0 7 * * *");
    expect(full.text).toContain("name: pond");
    expect(Array.isArray(full.rules)).toBe(true);
    expect(Array.isArray(full.tools)).toBe(true);
    expect(Array.isArray(full.needs)).toBe(true);
    expect(full.signIn).toEqual([]);
    expect(existsSync(join(root, "agents", "pond"))).toBe(false);
    const r = await post("/api/install", { source: "pond", confirm: true });
    expect(r.status).toBe(201);
    expect(await r.json()).toMatchObject({ name: "pond", file: join("agents", "pond", "Garufile.yaml"), cron: "0 7 * * *" });
    const written = readFileSync(join(root, "agents", "pond", "Garufile.yaml"), "utf8");
    expect(written).toContain("name: pond");
    expect(written).toMatch(/^# installed from: https:\/\/example\.com\/pond\/Garufile\.yaml · \d{4}-\d{2}-\d{2}$/m); // the entry's address, for --update
    expect((await post("/api/install", { source: "pond", confirm: true })).status).toBe(409);
    expect(((await (await post("/api/install", { source: "pond" })).json()) as { taken: boolean }).taken).toBe(true);
    expect(logLines.some((l) => l.includes("pond: installed from the page"))).toBe(true);
  });

  it("refuses a file on this computer, a catalog entry that points at one, a name that is not there, and a file that is not a Garufile", async () => {
    for (const source of ["./notes.md", "/etc/passwd", "home", "lake", "https://example.com/broken.yaml", "http://example.com/pond/Garufile.yaml", ""]) {
      const r = await post("/api/install", { source, confirm: true });
      expect(r.status, source).toBe(400);
    }
    expect(existsSync(join(root, "agents", "home"))).toBe(false);
  });
});

describe("searching the runs", () => {
  it("finds a word in what an agent read, with a snippet, beside the summaries and the asks", async () => {
    const r = new Recorder({ root: join(root, ".garu", "runs"), agent: "pip" });
    r.record({ type: "run.start", agent: "pip", model: "fake/any", trigger: "manual" });
    r.record({ type: "tool.result", callId: "c", ok: true, durationMs: 1, result: "The quarterly invoice from Sara Example arrived." });
    r.record({ type: "run.end", status: "ok", costUsd: 0, priced: true, summary: "read the notes" });
    const hits = (await (await get("/api/runs?q=Quarterly%20Invoice")).json()) as { runId: string; match?: string }[];
    expect(hits.map((h) => h.runId)).toEqual([r.runId]);
    expect(hits[0]!.match).toContain("quarterly invoice from Sara");
    const bySummary = (await (await get("/api/runs?q=read%20the%20notes")).json()) as { runId: string; match?: string }[];
    expect(bySummary.map((h) => h.runId)).toContain(r.runId);
    // The agent's name is in the summary, not in what it read: found, without a snippet.
    const byAgent = (await (await get("/api/runs?q=pip")).json()) as { runId: string; match?: string }[];
    expect(byAgent.some((h) => h.runId === r.runId && h.match === undefined)).toBe(true);
    expect(((await (await get("/api/runs?q=nowhere-at-all")).json()) as unknown[]).length).toBe(0);
  });
});

describe("a past run through today's rules", () => {
  it("lists the calls that would go another way now, and 404s for a run or an agent that is not there", async () => {
    // vault's rules: fs.write_file asks, everything else is blocked. A log where a read went through and a write was blocked.
    const r = new Recorder({ root: join(root, ".garu", "runs"), agent: "vault" });
    r.record({ type: "run.start", agent: "vault", model: "fake/any", trigger: "manual" });
    r.record({ type: "tool.request", callId: "a", request: { server: "fs", tool: "read_file", args: { path: "notes.md" } } });
    r.record({ type: "policy.decision", callId: "a", decision: { action: "allow", ruleIndex: 0, matched: "fs.read_*", reason: "r" } });
    r.record({ type: "tool.request", callId: "b", request: { server: "fs", tool: "write_file", args: { path: "notes.md" } } });
    r.record({ type: "policy.decision", callId: "b", decision: { action: "block", ruleIndex: 1, matched: "*", reason: "r" } });
    r.record({ type: "run.end", status: "ok" });
    const res = await get(`/api/runs/vault/${r.runId}/replay`);
    expect(res.status).toBe(200);
    const replay = (await res.json()) as { calls: number; changed: { tool: string; was: string; now: { action: string } }[] };
    expect(replay.calls).toBe(2);
    expect(replay.changed.map((c) => [c.tool, c.was, c.now.action])).toEqual([["fs.read_file", "allow", "block"], ["fs.write_file", "block", "ask"]]);
    expect((await get("/api/runs/vault/nope/replay")).status).toBe(404);
    // The editor's "Try on past runs": the file's rules, then a draft that lets the read through (never written).
    const now = (await (await post("/api/agents/vault/policy/replay", { edits: [] })).json()) as { runs: number; calls: number; changed: number; examples: { tool: string; was: string; now: { action: string } }[] };
    expect(now).toMatchObject({ calls: 2, changed: 2 });
    expect(now.runs).toBeGreaterThanOrEqual(1);
    const draft = (await (await post("/api/agents/vault/policy/replay", { edits: [{ op: "add", index: 0, rule: { tool: "fs.read_file", action: "allow" } }] })).json()) as { changed: number; examples: { tool: string }[] };
    expect(draft.changed).toBe(1);
    expect(draft.examples.map((e) => e.tool)).toEqual(["fs.write_file"]);
    expect((await (await post("/api/agents/vault/policy/replay", { edits: [] })).json() as { changed: number }).changed).toBe(2); // the draft was never written
    expect((await post("/api/agents/vault/policy/replay", { edits: [{ op: "remove", index: 99 }] })).status).toBe(400);
    expect((await post("/api/agents/nobody/policy/replay", { edits: [] })).status).toBe(404);
    expect((await get(`/api/runs/nobody/${r.runId}/replay`)).status).toBe(404);
  });
});

describe("routines", () => {
  it("are made, listed with their next time, changed, paused and removed from the page; a bad one is refused", async () => {
    expect((await post("/api/routines", { agent: "nobody", message: "x", cron: "0 7 * * *" })).status).toBe(404);
    expect((await post("/api/routines", { agent: "pip", message: "", cron: "0 7 * * *" })).status).toBe(400);
    expect((await post("/api/routines", { agent: "pip", message: "x", cron: "bad" })).status).toBe(400);
    expect((await post("/api/routines", { agent: "pip", message: "x" })).status).toBe(400);
    expect((await post("/api/routines", { agent: "pip", message: "x", at: "2020-01-01T00:00:00Z" })).status).toBe(400);
    const made = await post("/api/routines", { agent: "pip", message: "Sum up the notes.", cron: "0 17 * * 5" });
    expect(made.status).toBe(201);
    const r = (await made.json()) as { id: string; nextAt: string | null; message: string };
    expect(r.id).toMatch(/^r[0-9a-f]{8}$/);
    expect(r.nextAt).toBeTruthy();
    const once = (await (await post("/api/routines", { agent: "pip", message: "Once.", at: new Date(Date.now() + 3600_000).toISOString() })).json()) as { id: string };
    const list = (await (await get("/api/routines")).json()) as { up: boolean; routines: { id: string; nextAt: string | null }[] };
    expect(list.up).toBe(false);
    expect(list.routines.map((x) => x.id)).toEqual([r.id, once.id]);
    const paused = (await (await post(`/api/routines/${r.id}`, { paused: true })).json()) as { paused?: boolean; nextAt: string | null };
    expect(paused.paused).toBe(true);
    expect(paused.nextAt).toBeNull();
    expect(((await (await post(`/api/routines/${r.id}`, { message: "Shorter." })).json()) as { message: string }).message).toBe("Shorter.");
    expect((await post(`/api/routines/${r.id}`, { cron: "bad" })).status).toBe(400);
    expect((await post("/api/routines/r00000000", { paused: true })).status).toBe(404);
    expect((await post(`/api/routines/${once.id}/delete`, {})).status).toBe(200);
    expect((await post(`/api/routines/${r.id}/delete`, {})).status).toBe(200);
    expect(((await (await get("/api/routines")).json()) as { routines: unknown[] }).routines).toEqual([]);
    expect(existsSync(join(root, ".garu", "routines"))).toBe(true);
  });
});
