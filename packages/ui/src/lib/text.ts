/**
 * An agent's result as one line a row can hold. Agents write Markdown and lists ("- Meetings: 3 today.
 * - Prep: …"); a row wants the first thing said, as a sentence, with no markers in it.
 */

/** Markdown and list markers gone, whitespace folded: the words only. */
/** An agent's name as a person reads it: "bea" → "Bea". Ids in code, paths and addresses stay as they are. */
export const displayName = (name: string): string => (name ? name.charAt(0).toUpperCase() + name.slice(1) : name);

export function plainWords(text: string): string {
  return text
    .replace(/^\s*(?:[-*•]|\d+[.)])\s+/gm, "")
    .replace(/[#*_`>]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * The first sentence, or the first `max` characters cut at a word with an ellipsis. A sentence ends at a
 * period, question or exclamation mark followed by a space; "3 meetings today. The design review…" gives
 * "3 meetings today." and "Nothing new: 2 files." stays whole. A short first sentence ("Done.") takes the
 * next one along, so a line never says just that.
 */
export function headline(text: string, max = 160): string {
  const s = plainWords(text);
  if (s.length <= max) return s;
  let cut = -1;
  const ends = /[.!?](?=\s)/g;
  for (let m = ends.exec(s); m && m.index < max; m = ends.exec(s)) {
    if (m.index >= 12) cut = m.index + 1;
  }
  if (cut > 0) return s.slice(0, cut);
  const space = s.lastIndexOf(" ", max - 1);
  return s.slice(0, space > max / 2 ? space : max - 1).replace(/[,;:]$/, "") + "…";
}
