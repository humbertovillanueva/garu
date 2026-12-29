/**
 * The daily brief: three or four sentences, in order of what matters, built only from facts the control room already
 * has. Decisions first (the asks), then what is on hold and why (a sign-in gone), then what is worth knowing from
 * today's outcomes (an agent's note for the owner before a plain result), then a call the rules refused, and when
 * none of that applies, "You're all caught up" with what comes next. Routine repeats never make the brief. Numbers in
 * a sentence are marked so the page can set them in bold. Words come through `t`, so this runs in plain node.
 */
import type { T } from "./asks";

export interface BriefAsk { agent: string; phrase: string; href: string }
export interface BriefAgent { name: string; availability?: { canRun: boolean; reasons: { kind: string; server?: string; text: string }[] } | null }
export interface BriefRun { agent: string; runId: string; status: string; offline?: boolean; outcome?: { summary: string; metrics: [string, string][]; attention: string[]; blockedCalls: number; reported: boolean }; /** Why it stopped, in the reader's words, for a run that did not finish. */ why?: string; href: string }
export interface BriefNext { agent: string; when: string }
export type Part = { text: string; strong?: boolean; href?: string };
export interface Sentence { kind: "decision" | "hold" | "failed" | "info" | "blocked" | "quiet" | "next"; parts: Part[] }

const cap = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);
/** Numbers set in bold: "22 emails sorted" → ["22" strong] ["emails sorted"]. */
export function markNumbers(text: string, href?: string): Part[] {
  const out: Part[] = [];
  const re = /(\$?\d[\d,.]*%?)/g;
  let i = 0;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    if (m.index > i) out.push({ text: text.slice(i, m.index), ...(href ? { href } : {}) });
    out.push({ text: m[1]!, strong: true, ...(href ? { href } : {}) });
    i = m.index + m[1]!.length;
  }
  if (i < text.length) out.push({ text: text.slice(i), ...(href ? { href } : {}) });
  return out;
}
/** "Bea", "Bea and Tomay", "Bea, Tomay and Bull". */
export function listWords(items: string[], and: string): string {
  if (items.length <= 1) return items[0] ?? "";
  return `${items.slice(0, -1).join(", ")} ${and} ${items[items.length - 1]}`;
}

export function briefOf(input: { asks: BriefAsk[]; agents: BriefAgent[]; runs: BriefRun[]; next: BriefNext | null; t: T; max?: number }): Sentence[] {
  const { asks, agents, runs, next, t } = input;
  const max = input.max ?? 4;
  const out: Sentence[] = [];
  // 1. Decisions.
  for (const a of asks.slice(0, 2)) out.push({ kind: "decision", parts: [{ text: cap(a.agent), href: a.href }, { text: ` ${t("wants to")} ${a.phrase}.` }] });
  if (asks.length > 2) out.push({ kind: "decision", parts: [{ text: t("{n} more asks are waiting in the Inbox.", { n: asks.length - 2 }) }] });
  // 2. On hold: agents that cannot run, grouped by what they need.
  const held = agents.filter((a) => a.availability && !a.availability.canRun);
  const signIns = held.flatMap((a) => a.availability!.reasons.filter((r) => r.kind === "signin").map((r) => ({ agent: a.name, server: r.server ?? "" })));
  if (signIns.length) {
    const names = [...new Set(signIns.map((x) => cap(x.agent)))];
    const servers = [...new Set(signIns.map((x) => x.server))];
    out.push({ kind: "hold", parts: [{ text: names.length === 1 ? t("{agents} is on hold until you reconnect {servers}.", { agents: listWords(names, t("and")), servers: listWords(servers, t("and")) }) : t("{agents} are on hold until you reconnect {servers}.", { agents: listWords(names, t("and")), servers: listWords(servers, t("and")) }) }] });
  }
  for (const a of held) for (const r of a.availability!.reasons) if (r.kind !== "signin") out.push({ kind: "hold", parts: [{ text: `${cap(r.text)}.` }] });
  // 2b. Runs that did not finish today, one sentence per agent, with why; a run the network cut is not a failure.
  const failedAgents = new Set<string>();
  for (const r of runs) {
    if (r.status === "ok" || r.status === "running" || r.status === "parked" || r.offline || failedAgents.has(r.agent)) continue;
    failedAgents.add(r.agent);
    if (failedAgents.size > 2) break;
    const why = r.why ?? r.outcome?.attention[0] ?? r.outcome?.summary ?? "";
    out.push({ kind: "failed", parts: [{ text: cap(r.agent), href: r.href }, { text: why ? ` ${t("couldn't finish: {why}.", { why })}` : ` ${t("couldn't finish.")}` }] });
  }
  // 3. Worth knowing, from today's outcomes: an agent's note for the owner first, then reported results with numbers,
  //    then the rest, newest first; one sentence per agent; a repeated quiet result counts once.
  const seen = new Set<string>();
  // A quiet result ("Nothing new: 2 files.") is routine, not news: Home folds it; the brief leaves it out.
  const quiet = /^(nothing (new|to report|changed)|no change|all quiet|ok\b|done\b)/i;
  const done = runs.filter((r) => r.status === "ok" && !r.offline && r.outcome?.summary && !quiet.test(r.outcome.summary.trim()));
  const rank = (r: BriefRun) => (r.outcome!.attention.length ? 0 : r.outcome!.reported && r.outcome!.metrics.length ? 1 : r.outcome!.reported ? 2 : 3);
  const infos: Sentence[] = [];
  for (const r of [...done].sort((x, y) => rank(x) - rank(y))) {
    if (seen.has(r.agent)) continue;
    seen.add(r.agent);
    const o = r.outcome!;
    infos.push({ kind: "info", parts: markNumbers(cap(o.summary.replace(/\s+/g, " ").trim()), r.href) });
    for (const line of o.attention.slice(0, 1)) infos.push({ kind: "info", parts: [{ text: cap(line.replace(/[.!?]?$/, ".")), href: r.href }] });
  }
  const room = Math.max(1, max - out.length);
  out.push(...infos.slice(0, room));
  // 4. A call the rules refused today.
  const blocked = runs.filter((r) => (r.outcome?.blockedCalls ?? 0) > 0);
  if (blocked.length && out.length < max + 1) {
    const n = blocked.reduce((s, r) => s + (r.outcome?.blockedCalls ?? 0), 0);
    const who = [...new Set(blocked.map((r) => cap(r.agent)))];
    out.push({ kind: "blocked", parts: [{ text: n === 1 ? t("One of {agents}'s calls was outside its rules and didn't go out.", { agents: listWords(who, t("and")) }) : t("{n} of {agents}'s calls were outside the rules and didn't go out.", { n, agents: listWords(who, t("and")) }), href: blocked[0]!.href }] });
  }
  // 5. Nothing at all: say so, and what comes next.
  if (!out.length) {
    out.push({ kind: "quiet", parts: [{ text: t("You're all caught up.") }] });
    if (next) out.push({ kind: "next", parts: [{ text: t("{agent} is next, {when}.", { agent: cap(next.agent), when: next.when }) }] });
  }
  return out;
}
