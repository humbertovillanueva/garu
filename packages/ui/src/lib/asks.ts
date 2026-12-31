/**
 * What an ask is about, in words: the shape of the call (an email, a post, a file, a command, a question for another
 * agent, a note), the thing it names, the verb, the one button that says what a yes does ("Create draft"), and what
 * happens if you say yes. One source for the review card, the Home brief and the spoken announcements. The words
 * come through the `t` handed in, so this file has no i18n import and runs in plain node.
 */
export type AskShape = "email" | "post" | "file" | "command" | "ask" | "note" | "generic";
export type T = (key: string, vars?: Record<string, string | number>) => string;

export interface AskWords {
  shape: AskShape;
  /** "an email to Lena Ortiz", "brief.md", "a message to #brief", the tool id when nothing better. */
  object: string;
  /** "wants to draft", "wants to post"… */
  verb: string;
  /** The primary button: what a yes does. */
  primary: string;
  /** What happens if you say yes, and whether anything leaves the computer. */
  consequence: string;
  /** For the brief: "write Lena Ortiz a draft reply in your name". */
  phrase: string;
  /** The first recipient's name, when the ask is an email. */
  to?: string;
}

const str = (a: Record<string, unknown>, k: string) => (typeof a[k] === "string" ? (a[k] as string) : undefined);
const list = (a: Record<string, unknown>, k: string) => (Array.isArray(a[k]) ? (a[k] as unknown[]).map(String) : typeof a[k] === "string" ? [a[k] as string] : undefined);
/** "Lena Ortiz <lena@example.com>" → Lena Ortiz; a bare address stays. */
export const personName = (x: string) => { const m = /^\s*"?([^"<]*?)"?\s*<([^<>\s]+)>\s*$/.exec(x); return m && m[1] ? m[1] : x.trim(); };

export function askShape(toolId: string, a: Record<string, unknown>): AskShape {
  const tool = toolId.split(".").slice(1).join(".") || toolId;
  if (toolId === "garu.ask" && str(a, "agent") && str(a, "message")) return "ask";
  if ((toolId === "garu.remember" || toolId === "garu.forget") && str(a, "note")) return "note";
  if (/send|mail|message|reply|draft/i.test(tool) && (a["to"] || a["subject"] || a["body"] || a["recipients"])) return "email";
  if (/post|publish|message|notify|announce|say|chat/i.test(tool) && (str(a, "text") || str(a, "message") || str(a, "content"))) return "post";
  if (/write|edit|create|append|save/i.test(tool) && (str(a, "path") || str(a, "file") || str(a, "filename")) && (str(a, "content") || str(a, "text"))) return "file";
  if (/exec|shell|command|run|bash|terminal/i.test(tool) && (str(a, "command") || str(a, "cmd"))) return "command";
  return "generic";
}

/**
 * What a tool does, from its id alone ("post a message", "edit a file", "save a Linear issue"), for a line that has no
 * arguments at hand: the known tools by name, and for anything else the id itself, so a guess never names the wrong act.
 */
export function actWords(toolId: string, t: T): string {
  const [server = "", ...rest] = toolId.split(".");
  const tool = rest.join(".") || toolId;
  if (toolId === "garu.ask") return t("ask another agent");
  if (toolId === "garu.remember") return t("remember a note");
  if (toolId === "garu.forget") return t("forget a note");
  if (toolId === "garu.report") return t("report its outcome");
  // Tools whose name says what they do whatever the server: files, messages, pages, commands.
  const PLAIN: Record<string, () => string> = {
    read_file: () => t("read a file"), list_directory: () => t("list a folder"), list_allowed_directories: () => t("list its folders"),
    write_file: () => t("write a file"), edit_file: () => t("edit a file"), append_file: () => t("add to a file"), delete_file: () => t("delete a file"),
    move_file: () => t("move a file"), create_directory: () => t("create a folder"), search_files: () => t("search files"),
    post_message: () => t("post a message"), send_message: () => t("send a message"),
    fetch_json: () => t("fetch a page"), fetch_text: () => t("fetch a page"),
    exec: () => t("run a command"), shell: () => t("run a command"), run: () => t("run a command"),
  };
  // Tools whose words belong to one service: "send an email" is Gmail's send, not any server's.
  const BY_SERVER: Record<string, Record<string, () => string>> = {
    gmail: {
      send: () => t("send an email"), send_email: () => t("send an email"), create_draft: () => t("create a draft"),
      search_threads: () => t("search the inbox"), get_thread: () => t("read an email"), list_labels: () => t("list the labels"), label_thread: () => t("label an email"),
    },
    calendar: { list_events: () => t("read the calendar"), get_event: () => t("read a calendar event"), create_event: () => t("create a calendar event") },
    linear: {
      save_issue: () => t("save a Linear issue"), create_issue: () => t("create a Linear issue"), get_issue: () => t("read a Linear issue"),
      save_comment: () => t("save a Linear comment"), list_issues: () => t("list Linear issues"),
    },
    github: { create_issue: () => t("create a GitHub issue"), list_issues: () => t("list GitHub issues"), list_commits: () => t("list commits"), list_pull_requests: () => t("list pull requests") },
  };
  const known = PLAIN[tool] ?? BY_SERVER[server]?.[tool];
  return known ? known() : t("use {tool}", { tool: toolId });
}
/**
 * How long a permission lasts, from its length, exactly as it was given: days for a whole number of days from two up
 * ("for 7 days"), hours for any other whole number of hours ("for 24 hours", "for 60 hours"), minutes otherwise
 * ("for 90 minutes"). Never rounded to a bigger unit: the label must agree with the recorded expiry.
 */
export function spanWords(ms: number, t: T): string {
  const minutes = Math.max(1, Math.round(ms / 60_000));
  if (minutes % 60 !== 0) return minutes === 1 ? t("for 1 minute") : t("for {n} minutes", { n: minutes });
  const hours = minutes / 60;
  if (hours >= 48 && hours % 24 === 0) return t("for {n} days", { n: hours / 24 });
  return hours === 1 ? t("for 1 hour") : t("for {n} hours", { n: hours });
}
/**
 * A permission in one sentence: who may do what without asking, how narrowly, how long. The same words before it is
 * given (the card's More, 24 hours) and after (the Inbox row, its recorded length: a `garu approve --for 7d` says 7 days).
 */
export function grantWords(g: { agent: string; tool: string; scope?: { key: string; value: unknown } | null; durationMs: number }, t: T): string {
  const agent = g.agent.charAt(0).toUpperCase() + g.agent.slice(1);
  const act = actWords(g.tool, t), span = spanWords(g.durationMs, t);
  return g.scope ? t("{agent} may {act} without asking, only when {key} is {value}, {span}.", { agent, act, key: g.scope.key, value: String(g.scope.value), span }) : t("{agent} may {act} without asking, with any arguments, {span}.", { agent, act, span });
}

export function describeAsk(req: { tool: string; args: Record<string, unknown> }, t: T): AskWords {
  const a = req.args;
  const tool = req.tool.split(".").slice(1).join(".") || req.tool;
  const shape = askShape(req.tool, a);
  const firstTo = (list(a, "to") ?? list(a, "recipients"))?.[0];
  const to = firstTo ? personName(firstTo) : undefined;
  const filePath = str(a, "path") ?? str(a, "file") ?? str(a, "filename") ?? "";
  const fileName = filePath.split("/").pop() ?? filePath;
  const postTo = str(a, "channel") ?? str(a, "room") ?? str(a, "chat_id") ?? str(a, "recipient");
  const askAgent = str(a, "agent") ?? "";
  const draft = shape === "email" && /draft/i.test(tool);
  const object = shape === "file" ? fileName : shape === "email" ? (to ? t("an email to {to}", { to }) : t("an email")) : shape === "post" ? (postTo ? t("a message to {to}", { to: postTo }) : t("a message")) : shape === "command" ? t("a command") : shape === "ask" ? t("a question for {agent}", { agent: askAgent }) : shape === "note" ? t("a note") : req.tool;
  const verb = shape === "email" ? (draft ? t("wants to draft") : t("wants to send")) : shape === "post" ? t("wants to post") : shape === "file" ? t("wants to write") : shape === "command" ? t("wants to run") : shape === "ask" ? t("wants to ask") : shape === "note" ? (req.tool === "garu.forget" ? t("wants to forget") : t("wants to remember")) : t("wants to call");
  const primary = shape === "email" ? (draft ? t("Create draft") : t("Send email")) : shape === "post" ? t("Post message") : shape === "file" ? (/edit|append/i.test(tool) ? t("Edit file") : t("Write file")) : shape === "command" ? t("Run command") : shape === "ask" ? t("Ask {agent}", { agent: askAgent }) : shape === "note" ? (req.tool === "garu.forget" ? t("Forget it") : t("Remember it")) : t("Allow it");
  const consequence =
    shape === "email" ? (draft ? t("If you say yes, this appears in your drafts. Nothing is sent; sending stays with you.") : t("If you say yes, this email is sent to {to}.", { to: to ?? t("the recipient") }))
    : shape === "post" ? (postTo ? t("If you say yes, this is posted to {to}; people there will read it.", { to: postTo }) : t("If you say yes, this message is posted; people there will read it."))
    : shape === "file" ? t("If you say yes, {file} is written on this computer. Nothing leaves it.", { file: fileName || t("the file") })
    : shape === "command" ? t("If you say yes, this command runs on this computer.")
    : shape === "ask" ? t("If you say yes, {agent} is asked and answers in its own run.", { agent: askAgent })
    : shape === "note" ? t("If you say yes, the notebook changes. Nothing leaves this computer.")
    : t("If you say yes, the call goes out as shown below.");
  const phrase = shape === "email" ? (draft ? (to ? t("write {to} a draft reply in your name", { to }) : t("write a draft in your name")) : (to ? t("send {to} an email in your name", { to }) : t("send an email in your name")))
    : shape === "post" ? (postTo ? t("post a message to {to}", { to: postTo }) : t("post a message"))
    : shape === "file" ? t("write {file}", { file: fileName })
    : shape === "command" ? t("run a command")
    : shape === "ask" ? t("ask {agent} something", { agent: askAgent })
    : shape === "note" ? (req.tool === "garu.forget" ? t("forget a note") : t("remember a note"))
    : t("call {tool}", { tool: req.tool });
  return { shape, object, verb, primary, consequence, phrase, ...(to ? { to } : {}) };
}
