/**
 * The state of a run for the Runs page's picker, from the run's recorded facts, never from the agent's words:
 * - "ok": it ended well and nothing about it needs you;
 * - "attention": it stopped (an error, a refused call it needed, its cost cap or turn limit), a call was refused, or an
 *   approved delivery is unconfirmed;
 * - "waiting": a decision of yours is outstanding for it, now (parked on an ask, or an open request in the Inbox);
 * - "unavailable": it never got to work, through no fault of its own: no network, a busy model, or Garu was cut off
 *   mid-run, with nothing of yours approved and left unresolved (an approved call without a result is attention: a post
 *   repeated on the strength of "couldn't run" could go out twice);
 * - "running": under way, with nothing waiting on you.
 */
export type RunState = "ok" | "attention" | "waiting" | "unavailable" | "running";
export type StateFilter = "" | Exclude<RunState, "running">;
export const STATE_FILTERS: Exclude<RunState, "running">[] = ["ok", "attention", "waiting", "unavailable"];

export interface StateRun { runId: string; status: string; offline?: boolean; unconfirmed?: unknown[]; toolCalls: { block: number } }

export function runState(r: StateRun, pendingRunIds: ReadonlySet<string>): RunState {
  if (r.status === "parked" || pendingRunIds.has(r.runId)) return "waiting";
  if (r.status === "running") return "running";
  if ((r.unconfirmed?.length ?? 0) > 0) return "attention";
  if (r.offline || r.status === "interrupted") return "unavailable";
  if (r.status !== "ok" || (r.unconfirmed?.length ?? 0) > 0 || r.toolCalls.block > 0) return "attention";
  return "ok";
}

export const stateOf = (v: string | undefined): StateFilter => ((STATE_FILTERS as string[]).includes(v ?? "") ? (v as StateFilter) : "");
