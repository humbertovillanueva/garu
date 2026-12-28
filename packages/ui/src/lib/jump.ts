/**
 * How the jump box ranks what you type against an agent: its name first, then the words of its job (description,
 * tagline, the tool servers and tool ids it may use, its prompt), then the letters in order ("tm" finds tomay).
 * "gmail" and "email" find Bea by what she touches, not by what she is called.
 */
export interface Jumpable { name: string; description: string; prompt?: string; persona?: { tagline?: string } | null; tools?: string[]; policy?: { list: { tool: string }[] } | null }

/** Everything about an agent a word could match, lowercased, apart from its name. */
export function agentKeys(a: Jumpable): string {
  return [a.description, a.persona?.tagline ?? "", (a.tools ?? []).join(" "), (a.policy?.list ?? []).map((r) => r.tool).join(" "), a.prompt ?? ""].join(" ").toLowerCase();
}

/** 0: the name has it; 1: the keys have it; 2: the letters appear in order in the name; null: no match. */
export function matchRank(label: string, keys: string, needle: string): 0 | 1 | 2 | null {
  const l = label.toLowerCase();
  if (l.includes(needle)) return 0;
  if (keys.includes(needle)) return 1;
  let k = 0;
  for (const ch of l) if (ch === needle[k]) k++;
  return k === needle.length ? 2 : null;
}
