/**
 * Words for a run's lists, apart from lib/runs.ts so that file stays free of the i18n layer and testable in plain node.
 */
import { t } from "./i18n.svelte";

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
