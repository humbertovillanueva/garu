/**
 * A policy in the three groups a person wants: what the agent does on its own, what asks first, what is blocked, each
 * as a sentence about the thing ("write or edit files and create folders in Notes"), never a tool id where a sentence
 * will do. One source for the New Agent summary and the agent page, so the file read before Create and the page after
 * say the same thing. Pure: the words come through `t`, the rules are the kernel's.
 */
import type { T } from "./asks";

export interface Rule { tool: string; action: "allow" | "ask" | "block"; when?: Record<string, { matches?: string; eq?: unknown; in?: unknown[]; ignoreCase?: boolean }> | undefined; reason?: string | undefined }
export interface Context { folder?: string | null; agent?: string }
export interface Line { text: string; mono?: boolean }
export interface Contract { own: Line[]; approval: Line[]; blocked: Line[]; otherwise: "allow" | "ask" | "block" }

/** The hosts an allow rule names, read back from the scaffold's regex `^https://(a\.b|c\.d)(/|$)`. */
export function hostsIn(when: Rule["when"]): string[] | null {
  return hostRule(when)?.hosts ?? null;
}
/** The hosts a URL rule names, and whether it stops at the host (any path) or goes on to name addresses. */
export function hostRule(when: Rule["when"]): { hosts: string[]; whole: boolean } | null {
  const m = when?.["url"]?.matches;
  if (!m) return null;
  const grouped = /^\^https:\/\/\(([^()]*)\)(.*)$/.exec(m);
  if (grouped) {
    const rest = grouped[2] ?? "";
    return { hosts: grouped[1]!.split("|").map((h) => h.replace(/\\(.)/g, "$1")).filter(Boolean), whole: rest === "" || rest === "(/|$)" || rest === "/" || rest === "$" };
  }
  const single = /^\^https:\/\/((?:[A-Za-z0-9-]+|\\\.)+)(.*)$/.exec(m);
  if (!single) return null;
  const rest = single[2] ?? "";
  return { hosts: [single[1]!.replace(/\\(.)/g, "$1")], whole: rest === "" || rest === "(/|$)" || rest === "/" || rest === "$" };
}

const glob = (pattern: string, tool: string): boolean => pattern === tool || (pattern.endsWith("*") && tool.startsWith(pattern.slice(0, -1)));
const FS_READS = ["fs.list_directory", "fs.list_allowed_directories", "fs.read_file", "fs.read_multiple_files", "fs.get_file_info", "fs.search_files", "fs.directory_tree"];
const FS_WRITES = ["fs.write_file", "fs.edit_file", "fs.create_directory"];
const FS_MOVES = ["fs.move_file"];
const action = (tool: string) => (FS_WRITES.includes(tool) ? "fs-write" : "fs-read");
/** A regex a glance can take: the plain letters of it, cut short. */
const shortPattern = (p: string) => { const plain = p.replace(/\\\./g, ".").replace(/[\^$]/g, "").replace(/^\(\|\/\)/, ""); return plain.length > 40 ? `${plain.slice(0, 37)}…` : plain; };
const list = (xs: string[], t: T) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} ${t("and")} ${xs.at(-1)}`);

/**
 * Every tool a rule could mean is sorted into its group by the first rule that matches it (first match wins, as the
 * kernel decides), then the tools of one group that belong together become one sentence.
 */
export function contractWords(rules: readonly Rule[], ctx: Context, t: T): Contract {
  const folder = ctx.folder ? ctx.folder.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || ctx.folder : "";
  const inFolder = (s: string) => (folder ? t("{what} in {folder}", { what: s, folder }) : s);
  const out: Contract = { own: [], approval: [], blocked: [], otherwise: "ask" };
  const groups: Record<"allow" | "ask" | "block", Set<string>> = { allow: new Set(), ask: new Set(), block: new Set() };
  const extra: Record<"allow" | "ask" | "block", Line[]> = { allow: [], ask: [], block: [] };
  const seen = new Set<string>();
  // The concrete tools the rules speak of: named ones, and the known members of a server's family under a glob.
  const known = (server: string): string[] => ({
    fs: [...FS_READS, ...FS_WRITES, ...FS_MOVES], web: ["web.fetch_json", "web.fetch_text", "web.post_message"],
    gmail: ["gmail.search_threads", "gmail.get_thread", "gmail.list_labels", "gmail.label_thread", "gmail.create_draft"],
    calendar: ["calendar.list_events", "calendar.get_event", "calendar.list_calendars", "calendar.create_event"],
    github: ["github.list_issues", "github.list_pull_requests", "github.list_commits", "github.create_issue"],
    linear: ["linear.list_issues", "linear.get_issue", "linear.list_comments", "linear.save_issue", "linear.save_comment"],
    garu: ["garu.remember", "garu.forget", "garu.ask"],
  })[server] ?? [];
  for (const r of rules) {
    if (r.tool === "*" && !r.when) { out.otherwise = r.action; break; }
    const server = r.tool.split(".")[0] ?? "";
    const tools = r.tool.endsWith("*") ? known(server).filter((x) => glob(r.tool, x)) : [r.tool];
    for (const tool of tools) {
      if (seen.has(tool)) continue;
      // A conditional rule covers only part of the tool: say the condition's thing, and leave the tool for later rules.
      if (r.when) {
        const hr = hostRule(r.when);
        if (tool.startsWith("web.fetch_") && hr) { if (!seen.has("web.fetch:" + r.action)) { extra[r.action].push({ text: hr.whole ? t("read anything on {hosts}", { hosts: list(hr.hosts, t) }) : t("read {hosts}, only at the addresses the rule names", { hosts: list(hr.hosts, t) }) }); seen.add("web.fetch:" + r.action); } seen.add("web.fetch_json"); seen.add("web.fetch_text"); continue; }
        if (tool === "gmail.create_draft" && r.when["to"]) { extra[r.action].push({ text: t("a reply to an automated sender") }); continue; }
        if ((FS_WRITES.includes(tool) || FS_READS.includes(tool)) && r.when["path"]?.matches) { const key = `${action(tool)}:${r.action}:${r.when["path"].matches}`; if (!seen.has(key)) { seen.add(key); extra[r.action].push({ text: FS_WRITES.includes(tool) ? t("write files whose path matches {pattern}", { pattern: shortPattern(r.when["path"].matches) }) : t("read files whose path matches {pattern}", { pattern: shortPattern(r.when["path"].matches) }) }); } continue; }
        if (tool.startsWith("github.") && (r.when["owner"] || r.when["repo"])) { const o = r.when["owner"]?.eq, rp = r.when["repo"]?.eq; const target = o !== undefined && rp !== undefined ? `${String(o)}/${String(rp)}` : String(rp ?? o ?? ""); const key = `github:${r.action}:${target}`; if (!seen.has(key)) { seen.add(key); extra[r.action].push({ text: t("read issues, pull requests and commits of {repo} on GitHub", { repo: target }) }); } seen.add(tool); continue; }
        if (tool === "garu.ask" && r.when["agent"]) { const a = r.when["agent"]!; const who = a.eq !== undefined ? String(a.eq) : Array.isArray(a.in) ? a.in.map(String).join(", ") : a.matches ? a.matches.replace(/[\^$]/g, "").replace(/\|/g, ", ") : ""; extra[r.action].push({ text: who ? t("ask {agent} for something", { agent: who.charAt(0).toUpperCase() + who.slice(1) }) : t("ask another agent") }); continue; }
        extra[r.action].push({ text: r.reason ? t("{tool} ({reason})", { tool, reason: r.reason }) : tool, mono: true });
        continue;
      }
      // "web.*" blocked after the hosts were allowed: everything else on the web, the channel included.
      if (r.tool === "web.*" && r.action === "block" && tool === "web.post_message" && (seen.has("web.fetch:allow") || seen.has("web.fetch:ask")) && !seen.has("web.post:named")) { seen.add(tool); extra.block.push({ text: t("everything else on the web") }); continue; }
      if (tool === "web.post_message") seen.add("web.post:named");
      if (r.tool === "github.*" && r.action === "block" && [...seen].some((k) => k.startsWith("github:"))) { if (!seen.has("github:rest")) { seen.add("github:rest"); extra.block.push({ text: t("anything else on GitHub") }); } seen.add(tool); continue; }
      seen.add(tool);
      groups[r.action].add(tool);
    }
  }
  const words = (action: "allow" | "ask" | "block"): Line[] => {
    const g = groups[action], lines: Line[] = [...extra[action]];
    const take = (...xs: string[]) => { const hit = xs.filter((x) => g.has(x)); hit.forEach((x) => g.delete(x)); return hit.length > 0; };
    if (take(...FS_READS)) lines.push({ text: inFolder(t("list, search and read files")) });
    if (take(...FS_WRITES)) lines.push({ text: inFolder(t("write or edit files and create folders")) });
    if (take(...FS_MOVES)) lines.push({ text: t("move or delete files") });
    if (take("web.fetch_json", "web.fetch_text")) lines.push({ text: action === "block" ? t("everything else on the web") : t("read any page on the web") });
    if (take("web.post_message")) lines.push({ text: t("post a message to your channel") });
    if (take("gmail.search_threads", "gmail.get_thread", "gmail.list_labels")) lines.push({ text: t("search and read anything in the Gmail account you sign in with") });
    if (take("gmail.label_thread")) lines.push({ text: t("put your labels on email") });
    if (take("gmail.create_draft")) lines.push({ text: t("write a draft reply in your name") });
    if (take("gmail.send", "gmail.send_email")) lines.push({ text: t("send an email in your name") });
    if (take("calendar.list_events", "calendar.get_event", "calendar.list_calendars")) lines.push({ text: t("read your calendar") });
    if (take("calendar.create_event")) lines.push({ text: t("create a calendar event") });
    if (take("github.list_issues", "github.list_pull_requests", "github.list_commits")) lines.push({ text: t("read issues, pull requests and commits on GitHub") });
    if (take("github.create_issue")) lines.push({ text: t("create a GitHub issue") });
    if (take("linear.list_issues", "linear.get_issue", "linear.list_comments")) lines.push({ text: t("read the Linear backlog") });
    if (take("linear.save_issue", "linear.save_comment")) lines.push({ text: t("save a Linear issue or comment") });
    if (take("garu.remember")) lines.push({ text: t("write a note in its notebook") });
    if (take("garu.forget")) lines.push({ text: t("drop a note from its notebook") });
    if (take("garu.ask")) lines.push({ text: t("ask another agent") });
    for (const rest of g) lines.push({ text: rest, mono: true });
    return lines;
  };
  out.own = words("allow"); out.approval = words("ask"); out.blocked = words("block");
  return out;
}

/** The closing sentence: what happens to a call no rule names. */
export function otherwiseWords(otherwise: Contract["otherwise"], t: T): string {
  return otherwise === "block" ? t("Everything else: this file ends with a rule that blocks what it doesn't name.") : otherwise === "allow" ? t("Everything else is allowed without asking.") : t("Everything else asks you first.");
}
