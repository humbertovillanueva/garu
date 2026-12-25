/**
 * Runs folded for a feed. A heartbeat agent says "Nothing new: 2 files." every hour, and a day of it is
 * six rows that say the same thing. Runs of one agent that ended well, asked nothing, blocked nothing and
 * said the same words fold into one group, placed where its newest run is. Anything that happened (an
 * ask, a block, an error, a different result) stands on its own.
 */
type Foldable = { agent: string; status: string; summary: string | null; toolCalls: { ask: number; block: number }; blocked?: string[]; offline?: boolean };

/** Nothing happened in it worth a row of its own. */
export const quietRun = (r: Foldable): boolean => r.status === "ok" && !r.offline && !r.toolCalls.ask && !r.toolCalls.block && !(r.blocked?.length);

/** Newest first in, groups newest first out; each group's first run is its newest. */
export function foldRuns<T extends Foldable>(runs: T[]): T[][] {
  const out: T[][] = [];
  const open = new Map<string, T[]>();
  for (const r of runs) {
    const key = quietRun(r) ? `${r.agent}\n${(r.summary ?? "").trim()}` : null;
    const g = key ? open.get(key) : undefined;
    if (g) { g.push(r); continue; }
    const group = [r];
    out.push(group);
    if (key) open.set(key, group);
  }
  return out;
}
