/**
 * What came of a run, in a shape a page can read: one sentence, a few label/value pairs, and anything the owner
 * should know or do. An agent reports it itself with the built-in garu.report (offered to every run, recorded as
 * `run.outcome`, never a tool call: it changes nothing outside Garu and no rule needs to allow it). A run that never
 * reports gets one derived from its last words, so every run has an outcome and the old agents keep working.
 */
import type { ModelTool } from "./provider.js";

export interface RunOutcome {
  /** One sentence, in the owner's language. */
  summary: string;
  /** Label and value, as the agent counted them ("Need a reply", "0"). */
  metrics: [string, string][];
  /** Things the owner should know or do, one sentence each. */
  attention: string[];
  /** Calls the policy refused in this run, counted by the kernel, never claimed by the agent. */
  blockedCalls: number;
  /** The agent reported it (true) or Garu made it from the run's last words (false). */
  reported: boolean;
}

export const REPORT_TOOL_QUALIFIED = "garu.report";
export const REPORT_MAX_SUMMARY = 240;
export const REPORT_MAX_ITEMS = 8;
export const REPORT_MAX_ITEM = 120;

/** The tool as the model sees it. */
export const REPORT_TOOL: Omit<ModelTool, "name"> & { qualified: string } = {
  qualified: REPORT_TOOL_QUALIFIED,
  description:
    "Call this once, when your work is done, right before your final reply: it is how your owner reads the outcome on their Home. " +
    "summary: one plain sentence on what came of this run, in your owner's language, the way you would tell them in the hallway (what you found or did, not how). " +
    "metrics: the numbers that matter, each a short label and a value, as you counted them. " +
    "attention: anything your owner should know or do, one sentence each; leave it empty when there is nothing. Never invent a number you did not see.",
  inputSchema: {
    type: "object",
    properties: {
      summary: { type: "string", description: `One sentence, under ${REPORT_MAX_SUMMARY} characters.` },
      metrics: { type: "array", description: `Up to ${REPORT_MAX_ITEMS} label/value pairs.`, items: { type: "object", properties: { label: { type: "string" }, value: { type: "string" } }, required: ["label", "value"] } },
      attention: { type: "array", description: `Up to ${REPORT_MAX_ITEMS} sentences for your owner.`, items: { type: "string" } },
    },
    required: ["summary"],
  },
};

/** The paragraph of the system prompt that asks for the report. */
export const REPORT_PROMPT =
  "When your work is done, call garu.report once, then give your final reply. Its summary is one sentence to your owner about their day, not about your steps: \"Your calendar is clear today\" or \"NVDA was your biggest mover, down 1.5%\", never \"Fetched the calendar and found 0 meetings\". Add the numbers that matter as label/value pairs, and anything your owner should know or do. Only facts you saw.";

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();

/** The report's arguments checked and trimmed, or the reason they are refused. */
export function parseReport(args: Record<string, unknown>): { ok: true; summary: string; metrics: [string, string][]; attention: string[] } | { ok: false; reason: string } {
  const summary = typeof args["summary"] === "string" ? oneLine(args["summary"]) : "";
  if (!summary) return { ok: false, reason: "garu.report needs a summary: one sentence on what came of this run" };
  const metrics: [string, string][] = [];
  if (args["metrics"] !== undefined) {
    if (!Array.isArray(args["metrics"])) return { ok: false, reason: "metrics must be a list of {label, value}" };
    for (const m of args["metrics"].slice(0, REPORT_MAX_ITEMS)) {
      if (!m || typeof m !== "object") continue;
      const { label, value } = m as { label?: unknown; value?: unknown };
      if (typeof label !== "string" || !label.trim()) continue;
      metrics.push([clip(oneLine(label), REPORT_MAX_ITEM), clip(oneLine(typeof value === "string" ? value : value === undefined || value === null ? "" : String(value)), REPORT_MAX_ITEM)]);
    }
  }
  const attention: string[] = [];
  if (args["attention"] !== undefined) {
    if (!Array.isArray(args["attention"])) return { ok: false, reason: "attention must be a list of sentences" };
    for (const a of args["attention"].slice(0, REPORT_MAX_ITEMS)) if (typeof a === "string" && a.trim()) attention.push(clip(oneLine(a), REPORT_MAX_ITEM * 2));
  }
  return { ok: true, summary: clip(summary, REPORT_MAX_SUMMARY), metrics, attention };
}

/**
 * The first sentence of what an agent wrote, Markdown and list markers gone, or the first `max` characters cut at a
 * word: the fallback summary for a run that never reported. A stub like "Done." takes the next sentence along.
 */
export function firstSentence(text: string, max = 200): string {
  const s = text.replace(/^\s*(?:[-*•]|\d+[.)])\s+/gm, "").replace(/[#*_`>]/g, "").replace(/\s+/g, " ").trim();
  if (s.length <= max) return s;
  let cut = -1;
  const ends = /[.!?](?=\s)/g;
  for (let m = ends.exec(s); m && m.index < max; m = ends.exec(s)) if (m.index >= 12) cut = m.index + 1;
  if (cut > 0) return s.slice(0, cut);
  const space = s.lastIndexOf(" ", max - 1);
  return `${s.slice(0, space > max / 2 ? space : max - 1).replace(/[,;:]$/, "")}…`;
}

/** The outcome of a run that never reported one: its last words as the summary, what stopped it as the attention. */
export function deriveOutcome(run: { status: string; summary: string | null; offline?: boolean; busy?: unknown; toolCalls: { block: number } }): RunOutcome {
  const words = run.summary ? firstSentence(run.summary) : "";
  const attention: string[] = [];
  if (run.status !== "ok" && run.status !== "running" && run.status !== "parked" && !run.offline && run.summary) attention.push(firstSentence(run.summary, 160));
  return { summary: words, metrics: [], attention, blockedCalls: run.toolCalls.block, reported: false };
}
