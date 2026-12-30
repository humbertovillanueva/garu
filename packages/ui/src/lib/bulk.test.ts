import { describe, expect, it } from "vitest";
import { batchPayload, coveredByGrant, planBulk, stalePlan, type BulkAsk, type BulkPlan } from "./bulk";

const t = (k: string, v: Record<string, string | number> = {}) => k.replace(/\{(\w+)\}/g, (_, n) => String(v[n]));
const pip: BulkAsk = { id: "p1", agent: "pip", tool: "web.post_message", args: { channel: "#notes", text: "Weekly notes digest is ready." } };
const vault: BulkAsk = { id: "v1", agent: "vault", tool: "fs.write_file", args: { path: "late.md", content: "late\n" } };
const late: BulkAsk = { id: "n1", agent: "nook", tool: "fs.write_file", args: { path: "notes.md", content: "# Notes\n" } };
const ctx = (editing: string[] = [], down: Record<string, string> = {}) => ({
  isEditing: (id: string) => editing.includes(id),
  signinMissing: (agent: string, server: string) => down[`${agent}/${server}`] ?? null,
  words: (p: BulkAsk) => `${p.agent}: ${p.tool}`,
});
/** The page's yes: checks the plan against the page as it stands, then sends ids only; records what it sent. */
function commit(plan: BulkPlan, pending: BulkAsk[], editing: string[], sent: unknown[]) {
  const stale = stalePlan(plan, pending, (id) => editing.includes(id));
  if (stale) return stale;
  sent.push(batchPayload(plan));
  return null;
}

describe("a bulk decision and an edit", () => {
  it("an edit before the preview keeps that ask out of the plan, with the reason", () => {
    const plan = planBulk([pip, vault], true, undefined, ctx(["p1"]), t);
    expect(plan.go.map((x) => x.id)).toEqual(["v1"]);
    expect(plan.skip).toEqual([{ id: "p1", words: "pip: web.post_message", why: "being edited; approve it from its card" }]);
    const sent: unknown[] = [];
    expect(commit(plan, [pip, vault], ["p1"], sent)).toBeNull();
    expect(sent).toEqual([{ ids: ["v1"], approve: true }]);
  });

  it("an edit after the preview makes the plan stale: nothing is sent until it is read again", () => {
    const plan = planBulk([pip, vault], true, undefined, ctx(), t);
    expect(plan.go.map((x) => x.id)).toEqual(["p1", "v1"]);
    const sent: unknown[] = [];
    expect(commit(plan, [pip, vault], ["p1"], sent)).toEqual({ id: "p1", words: "pip: web.post_message", why: "editing" });
    expect(sent).toEqual([]);
    // the ask under edit keeps its text, and both are still waiting
    expect(pip.args).toEqual({ channel: "#notes", text: "Weekly notes digest is ready." });
    const again = planBulk([pip, vault], true, undefined, ctx(["p1"]), t);
    expect(commit(again, [pip, vault], ["p1"], sent)).toBeNull();
    expect(sent).toEqual([{ ids: ["v1"], approve: true }]);
    expect(JSON.stringify(sent)).not.toContain("Weekly notes");
  });

  it("an ask that arrives after the preview stays out; one that went makes the plan stale", () => {
    const plan = planBulk([pip, vault], true, undefined, ctx(), t);
    const sent: unknown[] = [];
    expect(commit(plan, [pip, vault, late], [], sent)).toBeNull();
    expect(sent).toEqual([{ ids: ["p1", "v1"], approve: true }]);
    expect(commit(plan, [vault, late], [], sent)).toEqual({ id: "p1", words: "pip: web.post_message", why: "gone" });
  });

  it("a decline is never held back by an edit, and a sign-in that is missing only holds a yes", () => {
    expect(planBulk([pip, vault], false, undefined, ctx(["p1"]), t).go.map((x) => x.id)).toEqual(["p1", "v1"]);
    expect(stalePlan(planBulk([pip], false, undefined, ctx(), t), [pip], () => true)).toBeNull();
    const down = ctx([], { "pip/web": "web" });
    expect(planBulk([pip, vault], true, undefined, down, t).skip).toEqual([{ id: "p1", words: "pip: web.post_message", why: "web needs a sign-in first" }]);
    expect(planBulk([pip, vault], false, undefined, down, t).skip).toEqual([]);
    expect(planBulk([pip, vault, late], true, "vault", ctx(), t).go.map((x) => x.id)).toEqual(["v1"]);
  });

  it("a 24-hour permission names the waiting asks it would answer, so one under edit can hold it", () => {
    const twin: BulkAsk = { id: "v2", agent: "vault", tool: "fs.write_file", args: { path: "late.md", content: "edited by hand" } };
    const other: BulkAsk = { id: "v3", agent: "vault", tool: "fs.write_file", args: { path: "other.md", content: "x" } };
    expect(coveredByGrant(vault, [vault, twin, other, late], "path")).toEqual(["v2"]);
    expect(coveredByGrant(vault, [vault, twin, other, late])).toEqual(["v2", "v3"]);
    const editing = ["v2"];
    expect(coveredByGrant(vault, [vault, twin, other], "path").filter((id) => editing.includes(id))).toEqual(["v2"]);
  });
});
