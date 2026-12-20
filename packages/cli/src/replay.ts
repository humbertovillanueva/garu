/**
 * garu replay, in words: a past run's calls through today's rules, one line per call that would go another
 * way, from the kernel's replayRun. The same sentences as the run page, so the two can't drift apart.
 */
import { replayRun, type Envelope, type PolicyRule } from "@garu/kernel";
import { t } from "./i18n.js";

const mark = (action: string | null) => (action === "allow" ? "✔" : action === "ask" ? "?" : action === "block" ? "✖" : "·");
const word = (action: string | null) => (action === "allow" ? t("went through") : action === "ask" ? t("asked you") : action === "block" ? t("was blocked") : t("was never decided"));
const wouldWord = (action: string) => (action === "allow" ? t("would go through") : action === "ask" ? t("would ask you") : t("would be blocked"));

/** The lines: a first one with the count, then one per call that changes. */
export function replayLines(events: Envelope[], rules: readonly PolicyRule[]): string[] {
  const r = replayRun(events, rules);
  if (!r.calls) return [t("This run made no calls, so there is nothing to compare.")];
  if (!r.changed.length) return [r.calls === 1 ? t("Today's rules would do the same with its one call.") : t("Today's rules would do the same with all {n} calls.", { n: r.calls })];
  const out = [r.changed.length === 1 ? t("Of {n} calls, 1 would go another way with today's rules:", { n: r.calls }) : t("Of {n} calls, {k} would go another way with today's rules:", { n: r.calls, k: r.changed.length })];
  for (const c of r.changed) {
    const rule = c.now.ruleIndex >= 0 ? t("rule {n} ({tool})", { n: c.now.ruleIndex + 1, tool: c.now.matched }) : t("no rule matches");
    const args = Object.keys(c.args).length ? ` ${JSON.stringify(c.args).slice(0, 80)}` : "";
    out.push(`${mark(c.was)} → ${mark(c.now.action)}  ${c.tool}${args}: ${word(c.was)}, ${wouldWord(c.now.action)} (${rule})`);
  }
  return out;
}
