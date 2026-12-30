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

/** What a tool does, from its id alone ("post a message", "send an email", "write a file"), for a line that has no arguments at hand. */
export function actWords(toolId: string, t: T): string {
  const tool = toolId.split(".").slice(1).join(".") || toolId;
  if (toolId === "garu.ask") return t("ask another agent");
  if (toolId === "garu.remember" || toolId === "garu.forget") return t("change its notebook");
  if (/draft/i.test(tool)) return t("create a draft");
  if (/send|mail|reply/i.test(tool)) return t("send an email");
  if (/post|publish|message|notify|announce|say|chat/i.test(tool)) return t("post a message");
  if (/file|(^|_)(write|append)(_|$)/i.test(tool)) return t("write a file");
  if (/exec|shell|command|run|bash|terminal/i.test(tool)) return t("run a command");
  return t("call {tool}", { tool: toolId });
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
