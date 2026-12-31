import { describe, expect, it } from "vitest";
import { askShape, describeAsk, personName, actWords, grantWords, spanWords, type T } from "./asks";
import { es } from "./i18n/es";

const t = (k: string, vars: Record<string, string | number> = {}) => k.replace(/\{(\w+)\}/g, (_, n) => String(vars[n] ?? `{${n}}`));

describe("describeAsk", () => {
  it("a draft: creates, never sends", () => {
    const d = describeAsk({ tool: "gmail.create_draft", args: { to: ["Lena Ortiz <lena@example.com>"], subject: "Re: Homepage draft", body: "Hi" } }, t);
    expect(d).toMatchObject({ shape: "email", object: "an email to Lena Ortiz", verb: "wants to draft", primary: "Create draft", phrase: "write Lena Ortiz a draft reply in your name", to: "Lena Ortiz" });
    expect(d.consequence).toMatch(/Nothing is sent/);
  });
  it("a send says who receives it; a post, a file, a command, a question, a note each have their verb", () => {
    expect(describeAsk({ tool: "gmail.send_message", args: { to: "x@example.com", body: "b" } }, t)).toMatchObject({ primary: "Send email", consequence: "If you say yes, this email is sent to x@example.com." });
    expect(describeAsk({ tool: "web.post_message", args: { text: "hi" } }, t)).toMatchObject({ shape: "post", primary: "Post message", phrase: "post a message" });
    expect(describeAsk({ tool: "fs.write_file", args: { path: "notes/brief.md", content: "x" } }, t)).toMatchObject({ shape: "file", object: "brief.md", primary: "Write file", phrase: "write brief.md" });
    expect(describeAsk({ tool: "fs.edit_file", args: { path: "a.md", content: "x" } }, t).primary).toBe("Edit file");
    expect(describeAsk({ tool: "shell.exec", args: { command: "ls" } }, t)).toMatchObject({ shape: "command", primary: "Run command" });
    expect(describeAsk({ tool: "garu.ask", args: { agent: "bea", message: "m" } }, t)).toMatchObject({ shape: "ask", primary: "Ask bea", object: "a question for bea" });
    expect(describeAsk({ tool: "garu.remember", args: { note: "n" } }, t)).toMatchObject({ shape: "note", primary: "Remember it" });
    expect(describeAsk({ tool: "linear.create_issue", args: { title: "x" } }, t)).toMatchObject({ shape: "generic", object: "linear.create_issue", primary: "Allow it", phrase: "call linear.create_issue" });
  });
  it("knows a shape from the tool and its arguments, and a person from an address", () => {
    expect(askShape("gmail.create_draft", { subject: "s" })).toBe("email");
    expect(askShape("gmail.create_draft", {})).toBe("generic");
    expect(personName("Lena Ortiz <lena@example.com>")).toBe("Lena Ortiz");
    expect(personName("lena@example.com")).toBe("lena@example.com");
  });
});

describe("actWords and grantWords", () => {
  it("names a known tool by what it does, qualified by its service, and an unknown one by its id", () => {
    expect(actWords("fs.read_file", t)).toBe("read a file");
    expect(actWords("fs.edit_file", t)).toBe("edit a file");
    expect(actWords("any.write_file", t)).toBe("write a file");
    expect(actWords("gmail.create_draft", t)).toBe("create a draft");
    expect(actWords("gmail.send", t)).toBe("send an email");
    expect(actWords("calendar.create_event", t)).toBe("create a calendar event");
    expect(actWords("linear.save_issue", t)).toBe("save a Linear issue");
    expect(actWords("linear.create_issue", t)).toBe("create a Linear issue");
    expect(actWords("github.create_issue", t)).toBe("create a GitHub issue");
    expect(actWords("github.list_commits", t)).toBe("list commits");
    expect(actWords("web.post_message", t)).toBe("post a message");
    expect(actWords("phone.post_message", t)).toBe("post a message");
    expect(actWords("web.fetch_json", t)).toBe("fetch a page");
    expect(actWords("garu.ask", t)).toBe("ask another agent");
    // a service's words never leak to another server, and a name alone is not a guess
    expect(actWords("chat.send", t)).toBe("use chat.send");
    expect(actWords("acme.create_issue", t)).toBe("use acme.create_issue");
    expect(actWords("slack.send_email", t)).toBe("use slack.send_email");
    expect(actWords("acme.frobnicate", t)).toBe("use acme.frobnicate");
  });

  it("says a permission the same way before it is given and after, with its recorded length", () => {
    const H = 3_600_000;
    expect(grantWords({ agent: "vault", tool: "fs.write_file", scope: { key: "path", value: "notes.md" }, durationMs: 24 * H }, t)).toBe("Vault may write a file without asking, only when path is notes.md, for 24 hours.");
    expect(grantWords({ agent: "pip", tool: "web.post_message", scope: null, durationMs: 24 * H }, t)).toBe("Pip may post a message without asking, with any arguments, for 24 hours.");
    expect(grantWords({ agent: "pip", tool: "web.post_message", durationMs: 1 * H }, t)).toBe("Pip may post a message without asking, with any arguments, for 1 hour.");
    expect(grantWords({ agent: "vault", tool: "fs.write_file", scope: { key: "path", value: "a.md" }, durationMs: 7 * 24 * H }, t)).toBe("Vault may write a file without asking, only when path is a.md, for 7 days.");
  });

  it("says the length exactly as it was given, in English and in Spanish", () => {
    const M = 60_000, H = 60 * M, D = 24 * H;
    const tEs: T = (k, v = {}) => (es[k] ?? k).replace(/\{(\w+)\}/g, (_, n) => String(v[n]));
    const cases: [number, string, string][] = [
      [1 * M, "for 1 minute", "por 1 minuto"], [15 * M, "for 15 minutes", "por 15 minutos"], [30 * M, "for 30 minutes", "por 30 minutos"],
      [90 * M, "for 90 minutes", "por 90 minutos"], [1 * H, "for 1 hour", "por 1 hora"], [24 * H, "for 24 hours", "por 24 horas"],
      [36 * H, "for 36 hours", "por 36 horas"], [48 * H, "for 2 days", "por 2 días"], [60 * H, "for 60 hours", "por 60 horas"], [7 * D, "for 7 days", "por 7 días"],
    ];
    for (const [ms, en, esWords] of cases) {
      expect(spanWords(ms, t), `${ms} ms`).toBe(en);
      expect(spanWords(ms, tEs), `${ms} ms`).toBe(esWords);
    }
    // a record's length comes back whole even when the clock added a few milliseconds
    expect(spanWords(7 * D + 12, t)).toBe("for 7 days");
    expect(spanWords(15 * M + 400, t)).toBe("for 15 minutes");
  });
});
