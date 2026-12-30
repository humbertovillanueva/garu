/**
 * Words for a run's lists, apart from lib/runs.ts so that file stays free of the i18n layer and testable in plain node.
 */
import { t } from "./i18n.svelte";
import { actWords } from "./asks";
import { serviceName } from "./jobs";

/** "1 call blocked": the qualifier beside a run's status, never the status itself. A done run with a blocked call is done. */
export const blockedQualifier = (n: number): string => (n === 1 ? t("1 call blocked") : t("{n} calls blocked", { n }));

/**
 * The verb for a memory call on the timeline, from what happened to it, not from what was asked: "Remembered" only once
 * the tool answered ok; declined, expired or blocked is a suggestion that was turned down; open is a wish.
 */
export function memoryVerb(tool: "remember" | "forget", o: { kept: boolean; refused: boolean }): string {
  if (o.kept) return tool === "remember" ? t("Remembered") : t("Forgot");
  if (o.refused) return t("Memory suggestion declined");
  return tool === "remember" ? t("Wants to remember") : t("Wants to forget");
}

/**
 * Why a run stopped, in words for Home: the recorder keeps the server's sentence ("tool server "gmail"
 * (https://accounts.google.com) needs you to sign in first: run garu auth <Garufile> gmail"); the page says what it means.
 */
export function failureWords(text: string): string {
  const signIn = /tool server "([^"]+)".*?needs you to sign in/i.exec(text);
  if (signIn) return t("the {server} sign-in had ended", { server: serviceName(signIn[1]!) });
  if (/can't reach the network|network|ENOTFOUND|ECONNREFUSED|timed out/i.test(text)) return t("the network was away");
  if (/budget|cost cap/i.test(text)) return t("it reached its cost cap");
  if (/max_turns|turn limit/i.test(text)) return t("it ran out of turns");
  if (/blocked/i.test(text) && /policy|rules/i.test(text)) return t("its rules stopped what it needed");
  const first = text.replace(/\s+/g, " ").trim().split(/(?<=[.!?])\s/)[0] ?? text;
  return first.length > 140 ? `${first.slice(0, 139)}…` : first;
}

/** The same fact everywhere: an approved call the record does not confirm, in one sentence (Home, Activity, Runs, the brief). */
export function unconfirmedLine(u: { tool: string; kind: "error" | "blocked" | "missing" }): string {
  const act = actWords(u.tool, t);
  if (u.kind === "error") return t("Tried to {act}. The service returned an error. Delivery is unconfirmed.", { act });
  if (u.kind === "missing") return t("Tried to {act}. No result was recorded. Delivery is unconfirmed.", { act });
  return t("Tried to {act}. The rules stopped the edited action before it ran.", { act });
}

/**
 * One line for a run in a list, the same on Home, Activity and Runs: the outcome the agent reported, or for a run that
 * stopped, why, in words ("Couldn't finish: the Gmail sign-in had ended."). The log keeps the server's sentence as it was.
 */
export function runLine(r: { status: string; offline?: boolean; summary?: string | null; outcome?: { summary: string }; unconfirmed?: { tool: string; kind: "error" | "blocked" | "missing" }[] }): string {
  const stopped = r.status !== "ok" && r.status !== "running" && r.status !== "parked" && !r.offline;
  if (stopped && r.summary) return t("Couldn't finish: {why}.", { why: failureWords(r.summary) });
  // The agent's own words can claim what the record does not show: what you approved and the record does not confirm is said instead.
  const u = r.unconfirmed?.[0];
  if (u) return unconfirmedLine(u);
  return r.outcome?.summary || (r.summary ?? "").replace(/\s+/g, " ").trim();
}
