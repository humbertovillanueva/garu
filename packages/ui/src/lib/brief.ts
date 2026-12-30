/**
 * The daily brief: a few sentences to the owner about their day, in order of what matters, built only from facts the
 * control room already has. Decisions first (the asks), then what is on hold and why (a sign-in gone, and what it
 * cost today), then a job missed that can run again now, then what is worth knowing from today's outcomes (an
 * agent's note for the owner before a plain result), then a call the rules refused, and when none of that applies,
 * "You're all caught up" with what comes next. Routine repeats and quiet results never make the brief. Numbers in a
 * sentence are marked so the page can set them in bold. Words come through `t`, so this runs in plain node.
 */
import type { T } from "./asks";
import { serviceName } from "./jobs";
import type { Hold, Missed } from "./reconcile";

export interface BriefAsk { agent: string; phrase: string; href: string }
export interface BriefRun { agent: string; runId: string; status: string; offline?: boolean; outcome?: { summary: string; metrics: [string, string][]; attention: string[]; blockedCalls: number; reported: boolean }; href: string; /** An approved call the record does not confirm, already in words ("Tried to post a message. The service returned an error. Delivery is unconfirmed."). */ unconfirmed?: string }
/** What comes next, as a job: "the market close summary", "in 3 h 58 min". */
export interface BriefNext { what: string; when: string; href?: string }
export type Part = { text: string; strong?: boolean; /** An agent's name: the page gives it the link's look. */ name?: boolean; href?: string };
export interface Sentence { kind: "decision" | "hold" | "missed" | "info" | "blocked" | "quiet" | "next" | "unconfirmed"; parts: Part[] }

const cap = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);
/** Numbers set in bold: "22 emails sorted" → ["22" strong] ["emails sorted"]. */
export function markNumbers(text: string, href?: string): Part[] {
  const out: Part[] = [];
  const re = /([+-]?\$?\d[\d,.]*%?)/g;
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
/** A quiet result ("Nothing new: 2 files.") is routine, not news: Home folds it; the brief leaves it out. */
export const QUIET = /^(nothing (new|to report|changed)|no change|all quiet|ok\b|done\b)/i;

export function briefOf(input: { asks: BriefAsk[]; holds: Hold[]; missed: Missed[]; runs: BriefRun[]; next: BriefNext | null; t: T; max?: number; /** How many sentences of news at most; one by default, the highlights carry the rest. */ news?: number }): Sentence[] {
  const { asks, holds, missed, runs, next, t } = input;
  const max = input.max ?? 4;
  const out: Sentence[] = [];
  // 1. Decisions.
  for (const a of asks.slice(0, 2)) out.push({ kind: "decision", parts: [{ text: cap(a.agent), name: true, href: a.href }, { text: ` ${t("wants to")} ${a.phrase}.` }] });
  if (asks.length === 3) out.push({ kind: "decision", parts: [{ text: t("1 more ask is waiting in the Inbox.") }] });
  else if (asks.length > 3) out.push({ kind: "decision", parts: [{ text: t("{n} more asks are waiting in the Inbox.", { n: asks.length - 2 }) }] });
  // 2. On hold: the sign-ins gone, in one sentence, with what they cost today; then anything else.
  const signIns = holds.filter((h) => h.kind === "signin");
  if (signIns.length) {
    const names = [...new Set(signIns.map((x) => cap(x.agent)))];
    const servers = [...new Set(signIns.map((x) => serviceName(x.server ?? "")))];
    const cost = signIns.map((x) => x.missed).filter((x): x is string => Boolean(x));
    const who = listWords(names, t("and"));
    const what = listWords(servers, t("and"));
    let text = names.length === 1 ? t("{agents} is on hold until you reconnect {servers}", { agents: who, servers: what }) : t("{agents} are on hold until you reconnect {servers}", { agents: who, servers: what });
    text += cost.length ? `, ${t("and missed {what}.", { what: listWords([...new Set(cost)], t("and")) })}` : ".";
    out.push({ kind: "hold", parts: [{ text }] });
  }
  for (const h of holds) if (h.kind !== "signin") out.push({ kind: "hold", parts: [{ text: `${cap(h.text)}.` }] });
  // 3. A missed job is the recovery card's to say, once; the brief only mentions one the owner cannot act on (a stopped request).
  for (const m of missed.filter((x) => x.kind === "stopped").slice(0, 1)) out.push({ kind: "missed", parts: [{ text: m.brief, href: m.href }] });
  // 4. Worth knowing, from today's outcomes: one sentence, the best (an agent's note for the owner first, then a
  //    reported result with numbers, then the rest, newest first); the highlights carry the others.
  const seen = new Set<string>();
  // An approved call the record does not confirm comes before any news, and that run's own words are not news.
  for (const r of runs.filter((x) => x.unconfirmed).slice(0, 1)) { out.push({ kind: "unconfirmed", parts: [{ text: cap(r.agent), name: true, href: r.href }, { text: `: ${r.unconfirmed!.charAt(0).toLowerCase()}${r.unconfirmed!.slice(1)}` }] }); seen.add(r.agent); }
  const done = runs.filter((r) => r.status === "ok" && !r.offline && !r.unconfirmed && r.outcome?.summary && !QUIET.test(r.outcome.summary.trim()));
  const rank = (r: BriefRun) => (r.outcome!.attention.length ? 0 : r.outcome!.reported && r.outcome!.metrics.length ? 1 : r.outcome!.reported ? 2 : 3);
  const infos: Sentence[] = [];
  for (const r of [...done].sort((x, y) => rank(x) - rank(y))) {
    if (seen.has(r.agent)) continue;
    seen.add(r.agent);
    const o = r.outcome!;
    infos.push({ kind: "info", parts: markNumbers(cap(o.summary.replace(/\s+/g, " ").trim().replace(/[^.!?]$/, (c) => `${c}.`)), r.href) });
    for (const line of o.attention.slice(0, 1)) infos.push({ kind: "info", parts: [{ text: cap(line.replace(/[.!?]?$/, ".")), href: r.href }] });
  }
  const room = Math.min(input.news ?? 1, Math.max(1, max - out.length));
  out.push(...infos.slice(0, room));
  // 5. A call the rules refused today.
  const blocked = runs.filter((r) => (r.outcome?.blockedCalls ?? 0) > 0);
  if (blocked.length && out.length < max + 1) {
    const n = blocked.reduce((s, r) => s + (r.outcome?.blockedCalls ?? 0), 0);
    const who = [...new Set(blocked.map((r) => cap(r.agent)))];
    out.push({ kind: "blocked", parts: [{ text: n === 1 ? t("One of {agents}'s calls was outside its rules and didn't go out.", { agents: listWords(who, t("and")) }) : t("{n} of {agents}'s calls were outside the rules and didn't go out.", { n, agents: listWords(who, t("and")) }), href: blocked[0]!.href }] });
  }
  // 6. Nothing at all: say so. Then, in every case, what comes next.
  if (!out.length) out.push({ kind: "quiet", parts: [{ text: t("You're all caught up.") }] });
  if (next) out.push({ kind: "next", parts: [{ text: t("Next up, {what} {when}.", { what: next.what, when: next.when }), ...(next.href ? { href: next.href } : {}) }] });
  return out;
}
