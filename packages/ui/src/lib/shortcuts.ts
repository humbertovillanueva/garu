/**
 * The agents the desktop sidebar shows by default, and the ones behind "Show all": the owner's pins first, in the
 * order they were pinned, then the configured agents with a schedule, then the rest, as the list came. The same
 * five whether the sidebar is folded to its rail or open, so a face keeps its place. Pins past the limit lead the
 * overflow, so what the owner chose is never buried.
 */
export interface ShortcutAgent { name: string; configured: boolean; cron: string | null; crons?: string[] }

export const SHORTCUTS = 5;

export function shortcuts<A extends ShortcutAgent>(agents: A[], pinned: string[], limit = SHORTCUTS): { shown: A[]; overflow: A[] } {
  const seen = new Set<string>();
  const ordered: A[] = [];
  const take = (a: A | undefined) => { if (a && !seen.has(a.name)) { seen.add(a.name); ordered.push(a); } };
  for (const name of pinned) take(agents.find((a) => a.name === name));
  for (const a of agents) if (a.configured && (a.cron || a.crons?.length)) take(a);
  for (const a of agents) take(a);
  return { shown: ordered.slice(0, limit), overflow: ordered.slice(limit) };
}
