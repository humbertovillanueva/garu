import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { catalogLines, catalogOf, fetchCatalog, parseCatalog } from "./catalog.js";

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, "..", "..", "..");

describe("the catalog", () => {
  it("is what docs/agents.json holds (garu catalog docs/agents.json --repo humbertovillanueva/garu rewrites it)", () => {
    const c = catalogOf(repo, { repo: "humbertovillanueva/garu" });
    // The ones that need nothing first (scheduled before when-told), then by how much setup each wants.
    expect(c.agents.map((a) => a.name)).toEqual(["bull", "tick", "nook", "pip", "vault", "atlas", "nudge", "rook", "bea", "tomay"]);
    expect(c.agents.find((a) => a.name === "rook")).toMatchObject({
      kind: "owl", cron: "0 8 * * 1", source: "github:humbertovillanueva/garu/agents/rook/Garufile.yaml",
      readme: "https://github.com/humbertovillanueva/garu/blob/main/agents/rook/README.md", needs: ["GITHUB_TOKEN", "REPO_WATCH_WEBHOOK_URL"],
    });
    expect(c.agents.find((a) => a.name === "bea")?.signIn).toEqual(["gmail"]);
    expect(JSON.parse(readFileSync(join(repo, "docs", "agents.json"), "utf8"))).toEqual(c);
  });

  it("in Spanish, is the .es.yaml editions, and is what docs/agents.es.json holds (garu catalog docs/agents.es.json --repo humbertovillanueva/garu --lang es)", () => {
    const c = catalogOf(repo, { repo: "humbertovillanueva/garu", lang: "es" });
    const rook = c.agents.find((a) => a.name === "rook")!;
    expect(rook.source).toBe("github:humbertovillanueva/garu/agents/rook/Garufile.es.yaml");
    expect(rook.readme).toBe("https://github.com/humbertovillanueva/garu/blob/main/agents/rook/README.md");
    expect(rook.description).not.toBe(catalogOf(repo, { repo: "humbertovillanueva/garu" }).agents.find((a) => a.name === "rook")!.description);
    expect(JSON.parse(readFileSync(join(repo, "docs", "agents.es.json"), "utf8"))).toEqual(c);
  });

  it("can point at a plain web server instead of GitHub, and needs one of the two", () => {
    const c = catalogOf(repo, { base: "https://example.com/garu/" });
    expect(c.agents.find((a) => a.name === "tick")?.source).toBe("https://example.com/garu/examples/tick/Garufile.yaml");
    expect(() => catalogOf(repo, {})).toThrow(/--repo/);
  });

  it("reads a catalog back, filling what is missing and refusing what is not one", () => {
    const c = parseCatalog('{"agents":[{"name":"pond","source":"https://example.com/pond.yaml","needs":["X"]}]}');
    expect(c.agents).toEqual([{ name: "pond", description: "", cron: null, source: "https://example.com/pond.yaml", needs: ["X"], signIn: [] }]);
    expect(() => parseCatalog("nope")).toThrow(/not JSON/);
    expect(() => parseCatalog('{"x":1}')).toThrow(/"agents" list/);
    expect(() => parseCatalog('{"agents":[{"name":"pond"}]}')).toThrow(/entry 1/);
    expect(catalogLines(parseCatalog('{"agents":[{"name":"pond","source":"s","description":"Watches the pond.","cron":"0 7 * * *"}]}'))).toEqual(["pond  Watches the pond.  (0 7 * * *)  · no setup"]);
    expect(catalogLines(parseCatalog('{"agents":[{"name":"pond","source":"s","description":"Watches the pond."}]}'), new Set(["pond"]))).toEqual(["pond  Watches the pond.  · no setup  · already here"]);
    expect(catalogLines(parseCatalog('{"agents":[{"name":"bea","source":"s","description":"Sorts the mail.","needs":["GOOGLE_CLIENT_ID"],"signIn":["gmail"]}]}'))).toEqual(["bea   Sorts the mail.  · needs GOOGLE_CLIENT_ID in .env and a sign-in to gmail"]);
  });

  it("fetches one, and says when the page is not there", async () => {
    const ok = (await fetchCatalog("https://example.com/agents.json", (async () => new Response('{"agents":[]}')) as typeof fetch)).agents;
    expect(ok).toEqual([]);
    await expect(fetchCatalog("https://example.com/agents.json", (async () => new Response("", { status: 404 })) as typeof fetch)).rejects.toThrow(/HTTP 404/);
  });
});
