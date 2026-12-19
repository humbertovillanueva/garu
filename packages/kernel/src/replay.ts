/**
 * A past run through today's rules. After the policy is edited, the question is "what would it have done
 * last Monday?": every call the run made is decided again with the rules as they stand, and the ones that
 * would go differently are listed with the rule that decides them now. Nothing runs; it only compares.
 */
import type { PolicyAction, PolicyRule } from "./garufile.js";
import { PolicyEngine, type Decision, type ToolCallRequest } from "./policy.js";
import type { Envelope } from "./recorder.js";

export interface ReplayCall {
  callId: string;
  tool: string;
  args: Record<string, unknown>;
  /** What the policy did then; null when the log has the call but no decision for it. */
  was: PolicyAction | null;
  /** What today's rules do with the same call. */
  now: Decision;
}

export interface Replay {
  /** Calls in the run. */
  calls: number;
  /** The calls today's rules would decide another way, in the order they were made. */
  changed: ReplayCall[];
}

export function replayRun(events: readonly Envelope[], rules: readonly PolicyRule[]): Replay {
  const engine = new PolicyEngine(rules);
  const requests = new Map<string, ToolCallRequest>();
  const then = new Map<string, PolicyAction>();
  const order: string[] = [];
  for (const { event } of events) {
    if (event.type === "tool.request") { requests.set(event.callId, event.request); order.push(event.callId); }
    else if (event.type === "policy.decision") then.set(event.callId, event.decision.action);
  }
  const changed: ReplayCall[] = [];
  for (const id of order) {
    const req = requests.get(id)!;
    const was = then.get(id) ?? null;
    const now = engine.decide(req);
    if (now.action !== was) changed.push({ callId: id, tool: `${req.server}.${req.tool}`, args: req.args, was, now });
  }
  return { calls: order.length, changed };
}
