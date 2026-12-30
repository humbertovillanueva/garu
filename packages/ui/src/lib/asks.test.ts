import { describe, expect, it } from "vitest";
import { askShape, describeAsk, personName, actWords, grantWords } from "./asks";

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
  const t = (k: string, v: Record<string, string | number> = {}) => k.replace(/\{(\w+)\}/g, (_, n) => String(v[n] ?? `{${n}}`));
  it("names the known tools by what they do, never by a guess", () => {
    expect(actWords("fs.read_file", t)).toBe("read a file");
    expect(actWords("fs.edit_file", t)).toBe("edit a file");
    expect(actWords("fs.write_file", t)).toBe("write a file");
    expect(actWords("gmail.create_draft", t)).toBe("create a draft");
    expect(actWords("gmail.send", t)).toBe("send an email");
    expect(actWords("chat.send_message", t)).toBe("send a message");
    expect(actWords("web.post_message", t)).toBe("post a message");
    expect(actWords("linear.save_issue", t)).toBe("save a Linear issue");
    expect(actWords("calendar.create_event", t)).toBe("create a calendar event");
    expect(actWords("garu.remember", t)).toBe("remember a note");
  });
  it("an unknown tool keeps its id, said neutrally", () => {
    expect(actWords("acme.frobnicate", t)).toBe("use acme.frobnicate");
    expect(actWords("linear.archive_project", t)).toBe("use linear.archive_project");
  });
  it("a permission reads the same before and after it is given, and says when it is unrestricted", () => {
    expect(grantWords({ agent: "pip", tool: "fs.write_file", scope: { key: "path", value: "notes.md" } }, t)).toBe("Pip may write a file without asking, only when path is notes.md, for 24 hours.");
    expect(grantWords({ agent: "bea", tool: "gmail.create_draft", scope: null }, t)).toBe("Bea may create a draft without asking, with any arguments, for 24 hours.");
  });
});
