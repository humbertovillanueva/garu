// CHANGELOG.md from the commit history: one section per day, newest first, each commit's title as a
// line. Written, never edited by hand: `node scripts/changelog.mjs` rewrites it before a push.
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";

const log = execFileSync("git", ["log", "--date=format:%Y-%m-%d", "--format=%ad%x09%s", "--reverse"], { encoding: "utf8" });
const days = new Map();
for (const line of log.split("\n")) {
  if (!line.trim()) continue;
  const [day, title] = line.split("\t");
  if (!days.has(day)) days.set(day, []);
  days.get(day).push(title);
}
const out = ["# Changelog", "", "Every change to Garu, by day, newest first: each line is one commit's title, as the history has it. Written by `node scripts/changelog.mjs`.", ""];
// Sorted by the day, not by the order of the history: a commit dated on an earlier day lands where that day is.
for (const [day, titles] of [...days.entries()].sort(([a], [b]) => (a < b ? 1 : a > b ? -1 : 0))) {
  out.push(`## ${day}`, "");
  for (const t of titles) out.push(`- ${t}`);
  out.push("");
}
writeFileSync("CHANGELOG.md", out.join("\n"));
console.log(`CHANGELOG.md: ${days.size} days, ${[...days.values()].reduce((n, t) => n + t.length, 0)} commits`);
