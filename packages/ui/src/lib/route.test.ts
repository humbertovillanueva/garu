import { describe, expect, it } from "vitest";
import { fitScore, roleOf, routeTask, type Routable } from "./route";

const ok = { canRun: true, reasons: [] };
const agents: Routable[] = [
  { name: "bea", description: "Sorts what arrived overnight into four labels and drafts replies to what needs one. Never sends.", persona: { tagline: "Sorts the inbox so you don't have to." }, tools: ["gmail"], policy: { list: [{ tool: "gmail.create_draft" }, { tool: "gmail.label_thread" }] }, availability: ok },
  { name: "tomay", description: "Reads today's calendar and writes a prep note for each meeting, from your recent email with the people in it.", persona: { tagline: "Gathers the morning and brings it to you." }, tools: ["calendar", "gmail"], policy: { list: [{ tool: "calendar.list_events" }, { tool: "gmail.search_threads" }] }, availability: ok },
  { name: "bull", description: "Every weekday after the close, where your tickers ended the day and which one moved most.", persona: { tagline: "Watches your tickers. A bear, for balance." }, tools: ["web"], policy: { list: [{ tool: "web.fetch_json" }] }, availability: ok },
  { name: "rook", description: "Every Monday morning, check the Garu repo for new stars and issues.", tools: ["github"], policy: { list: [{ tool: "github.list_issues" }] }, availability: ok },
  { name: "nudge", description: "Every evening at nine, and again at eleven, check GitHub for a commit of yours today and speak up if there is none.", tools: ["web", "phone"], policy: { list: [{ tool: "web.fetch_json" }, { tool: "web.post_message" }] }, availability: ok },
  { name: "pip", description: "Summarizes the notes in ./workspace into SUMMARY.md.", tools: ["fs"], policy: { list: [{ tool: "fs.read_file" }, { tool: "fs.write_file" }] }, availability: ok },
  { name: "tick", description: "Appends a one-line status to tick.log on a schedule.", tools: ["fs"], policy: { list: [{ tool: "fs.write_file" }] }, availability: ok },
  { name: "nook", description: "Summarizes the notes in ./workspace into SUMMARY.md.", persona: { tagline: "Same reader, running at home on your own model." }, tools: ["fs"], policy: { list: [{ tool: "fs.read_file" }] }, availability: ok },
];
const names = (r: ReturnType<typeof routeTask>) => (r.kind === "many" ? r.agents.map((a) => a.name) : r.kind === "none" ? [] : [r.agent.name]);

describe("routeTask", () => {
  it("sends everyday requests to the agent whose tools and job match", () => {
    expect(routeTask("Summarize my inbox", agents)).toMatchObject({ kind: "one", agent: { name: "bea" } });
    expect(routeTask("Prepare me for today's meetings", agents)).toMatchObject({ kind: "one", agent: { name: "tomay" } });
    expect(routeTask("How did my tickers close?", agents)).toMatchObject({ kind: "one", agent: { name: "bull" } });
    expect(routeTask("Anything new on the repo?", agents)).toMatchObject({ kind: "one", agent: { name: "rook" } });
    expect(routeTask("Did I commit today?", agents)).toMatchObject({ kind: "one", agent: { name: "nudge" } });
  });
  it("a name said outright wins, close fits become a choice, nonsense has no one", () => {
    expect(routeTask("Bull, what did Apple do?", agents)).toMatchObject({ kind: "one", agent: { name: "bull" } });
    const r = routeTask("Summarize the notes in my workspace", agents);
    expect(r.kind).toBe("many");
    expect(names(r)).toContain("pip");
    expect(routeTask("xyzgaru987", agents)).toEqual({ kind: "none" });
    expect(routeTask("   ", agents)).toEqual({ kind: "none" });
  });
  it("never offers an agent that cannot run: it says what to fix and who else could", () => {
    const down = agents.map((a) => (a.name === "bea" ? { ...a, availability: { canRun: false, reasons: [{ kind: "signin", server: "gmail", text: "bea's gmail sign-in ended; sign in again first" }] } } : a));
    const r = routeTask("Summarize my inbox", down);
    expect(r.kind).toBe("blocked");
    if (r.kind === "blocked") { expect(r.agent.name).toBe("bea"); expect(r.reason.server).toBe("gmail"); expect(r.others.map((a) => a.name)).toEqual(["tomay"]); }
  });
  it("scores a name over a synonym over a shared word", () => {
    expect(fitScore("bea", agents[0]!)).toBeGreaterThan(fitScore("my mail", agents[0]!));
    expect(fitScore("my mail", agents[0]!)).toBeGreaterThan(fitScore("overnight", agents[0]!));
    expect(fitScore("overnight", agents[0]!)).toBeGreaterThan(0);
  });
});

describe("roleOf", () => {
  it("names the job from the tools, then from the description", () => {
    expect(agents.map(roleOf)).toEqual(["Email", "Calendar", "Markets", "GitHub", "GitHub", "Notes", "Heartbeat", "Notes"]);
    expect(roleOf({ tools: [], description: "" })).toBe("");
  });
});
