/**
 * A bulk decision, planned before it happens: the exact asks it would decide and the ones it would skip and why. The
 * plan is checked again at the moment of the yes, since a card can enter edit mode or an ask can go while the owner
 * reads the list; a plan that no longer matches the page is stale and must be read again. An ask that arrives after
 * the plan was made is never swept in: the plan names its ids. No arguments ever travel with a bulk decision, only ids.
 * Pure: the words and the edit state come in from the page, so this runs in plain node.
 */
import type { T } from "./asks";

export interface BulkAsk { id: string; agent: string; tool: string; args?: Record<string, unknown> }
export interface BulkPlan { approve: boolean; agent?: string; go: { id: string; words: string }[]; skip: { id: string; words: string; why: string }[] }
export interface BulkContext {
  /** The card of this ask is being edited (its text differs from what the model proposed). */
  isEditing(id: string): boolean;
  /** The server a yes would need, when it has no live sign-in; null when it is fine. */
  signinMissing(agent: string, server: string): string | null;
  /** The ask in words: "Pip: post a message to #notes". */
  words(p: BulkAsk): string;
}

export function planBulk(pending: BulkAsk[], approve: boolean, agent: string | undefined, ctx: BulkContext, t: T): BulkPlan {
  const go: BulkPlan["go"] = [], skip: BulkPlan["skip"] = [];
  for (const p of pending) {
    if (agent && p.agent !== agent) continue;
    const words = ctx.words(p);
    if (approve && ctx.isEditing(p.id)) { skip.push({ id: p.id, words, why: t("being edited; approve it from its card") }); continue; }
    const server = approve ? ctx.signinMissing(p.agent, p.tool.split(".")[0] ?? "") : null;
    if (server) { skip.push({ id: p.id, words, why: t("{server} needs a sign-in first", { server }) }); continue; }
    go.push({ id: p.id, words });
  }
  return { approve, ...(agent ? { agent } : {}), go, skip };
}

/** Why the plan can't be committed as it stands: the first included ask that is being edited now, or that is no longer waiting. */
export function stalePlan(plan: BulkPlan, pending: BulkAsk[], isEditing: (id: string) => boolean): { id: string; words: string; why: "editing" | "gone" } | null {
  const waiting = new Set(pending.map((p) => p.id));
  for (const x of plan.go) {
    if (!waiting.has(x.id)) return { ...x, why: "gone" };
    if (plan.approve && isEditing(x.id)) return { ...x, why: "editing" };
  }
  return null;
}

/** What goes to the server: ids and the answer, nothing else. */
export function batchPayload(plan: BulkPlan): { ids: string[]; approve: boolean } {
  return { ids: plan.go.map((x) => x.id), approve: plan.approve };
}

/** The other asks waiting that a 24-hour permission made from this one would answer yes to at once (the server does that the moment it is given). */
export function coveredByGrant(req: BulkAsk, pending: BulkAsk[], scopeKey?: string): string[] {
  const value = scopeKey ? JSON.stringify(req.args?.[scopeKey]) : null;
  return pending.filter((p) => p.id !== req.id && p.agent === req.agent && p.tool === req.tool && (!scopeKey || JSON.stringify(p.args?.[scopeKey]) === value)).map((p) => p.id);
}
