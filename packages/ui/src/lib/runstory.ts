/**
 * A run in three facts, for the top of its page: what the agent accomplished, what failed, was blocked or asked for a
 * decision, and the one thing to do now, if there is one. The run, a decision and the call's own result are kept
 * apart, since they can differ: a run can finish with one call blocked, and an approved call can fail afterwards.
 * Words come through the `t` handed in; the times through `when`, so this file runs in plain node.
 */
import type { T } from "./asks";

export type DecisionOutcome = "approved" | "declined" | "expired" | "waiting" | "unanswered";
export interface DecisionFact {
  callId: string;
  tool: string;
  /** "draft an email to Lena Ortiz", "post a message to #brief": the ask's words without "wants to". */
  phrase: string;
  askedAt: string;
  decidedAt?: string;
  outcome: DecisionOutcome;
  /** What the call itself did after a yes: went through, failed, was blocked by the rules (an edited approval), or nothing was recorded. */
  executed: "ok" | "failed" | "blocked" | null;
  error?: string;
  note?: string;
}
export interface StoryInput {
  /** The agent's name as shown (capitalized). */
  agent: string;
  /** The job as a noun without its article: "market close summary"; the sentences add "the". */
  job: string;
  status: string;
  /** The outcome the agent reported (structured), or the first sentence of what it said. */
  outcome?: string | null;
  /** Why it stopped, already in words ("the Gmail sign-in had ended"); for a stop that is not a sign-in. */
  reason?: string | null;
  /** A sign-in that had ended when it ran, and whether it still has. */
  signIn?: { service: string; still: boolean } | null;
  blocked: { n: number; callId?: string };
  decisions: DecisionFact[];
  canRun: boolean;
  scheduled: boolean;
}
export interface StoryLine {
  tone: "ok" | "warn" | "bad" | "ask" | "mute";
  text: string;
  /** The second sentence: what came of it. */
  sub?: string;
  /** The recorded times, apart from the words. */
  when?: string;
  link?: { label: string; callId: string };
}
export interface Story {
  did: string;
  detail: string | null;
  lines: StoryLine[];
  next: { kind: "start" | "signin"; label: string; explain: string } | null;
}

const FAILED = new Set(["error", "blocked", "max_turns", "budget_exceeded", "offline", "busy", "interrupted"]);

export function storyOf(i: StoryInput, t: T, when: (iso: string) => string): Story {
  const v = { agent: i.agent, job: i.job };
  let did: string;
  let detail: string | null = null;
  switch (i.status) {
    case "ok":
      did = t("{agent} completed the {job}.", v);
      detail = i.outcome?.trim() || null;
      break;
    case "error":
      if (i.signIn) {
        did = t("{agent} missed the {job}.", v);
        detail = i.signIn.still ? t("{service} was disconnected then, and still is.", { service: i.signIn.service }) : t("{service} was disconnected then. It's connected again now.", { service: i.signIn.service });
      } else {
        did = t("{agent} couldn't finish the {job}.", v);
        detail = i.reason ? cap(i.reason) + "." : null;
      }
      break;
    case "blocked": did = t("{agent} stopped: its rules blocked what it needed.", v); break;
    case "budget_exceeded": did = t("{agent} stopped at its cost cap before finishing the {job}.", v); break;
    case "max_turns": did = t("{agent} stopped at its turn limit before finishing the {job}.", v); break;
    case "offline":
      did = t("{agent} never started the {job}: the computer was offline.", v);
      detail = i.scheduled ? t("The schedule runs it again once the network is back.") : null;
      break;
    case "busy":
      did = t("{agent} never started the {job}: the model was busy.", v);
      detail = i.scheduled ? t("The schedule tries again in ten minutes.") : null;
      break;
    case "parked": did = t("{agent} is waiting for your decision.", v); detail = t("It picks up where it stopped once you decide."); break;
    case "running": did = t("{agent} is working on the {job}.", v); detail = i.outcome?.trim() || null; break;
    default: did = t("Garu stopped mid-run; {agent} did not finish the {job}.", v);
  }

  const lines: StoryLine[] = [];
  // A block gets its own line even when the run stopped on it: the sentence above says the run stopped, this one names the request.
  if (i.blocked.n > 0) {
    lines.push({
      tone: "warn",
      text: i.blocked.n === 1 ? t("1 request was blocked. It fell outside {agent}'s rules at the time.", v) : t("{n} requests were blocked. They fell outside {agent}'s rules at the time.", { ...v, n: i.blocked.n }),
      ...(i.blocked.callId ? { link: { label: i.blocked.n === 1 ? t("View blocked request") : t("View blocked requests"), callId: i.blocked.callId } } : {}),
    });
  }
  for (const d of i.decisions) {
    const text = t("{agent} asked to {phrase}.", { agent: i.agent, phrase: d.phrase });
    let sub: string, tone: StoryLine["tone"];
    if (d.outcome === "approved") {
      if (d.executed === "ok") { sub = t("You approved it, and it went through."); tone = "ok"; }
      else if (d.executed === "failed") { sub = d.error ? t("You approved it, but it then failed: {error}", { error: d.error }) : t("You approved it, but it then failed."); tone = "bad"; }
      else if (d.executed === "blocked") { sub = t("You approved it with your edits, but the rules blocked the edited call."); tone = "warn"; }
      else { sub = t("You approved it; no result was recorded."); tone = "mute"; }
    } else if (d.outcome === "declined") { sub = d.note ? t("You declined it: “{note}”.", { note: d.note }) : t("You declined it."); tone = "mute"; }
    else if (d.outcome === "expired") { sub = t("The request expired without a response."); tone = "bad"; }
    else if (d.outcome === "waiting") { sub = t("It's waiting for your decision."); tone = "ask"; }
    else { sub = t("No answer was recorded before the run ended."); tone = "mute"; }
    const when_ = d.decidedAt ? t("Asked {asked} · decided {decided}", { asked: when(d.askedAt), decided: when(d.decidedAt) }) : t("Asked {asked}", { asked: when(d.askedAt) });
    lines.push({ tone, text, sub, when: when_, link: { label: t("View request details"), callId: d.callId } });
  }

  let next: Story["next"] = null;
  const waiting = i.decisions.some((d) => d.outcome === "waiting");
  if (!waiting) {
    if (i.signIn?.still) next = { kind: "signin", label: t("Sign in again"), explain: t("On {agent}'s page.", v) };
    else if (FAILED.has(i.status) && i.canRun) next = { kind: "start", label: t("Start new run"), explain: t("Starts {agent}'s usual job under today's rules. This run is not replayed.", v) };
  }
  return { did, detail, lines, next };
}

const cap = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);
