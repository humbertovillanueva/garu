import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { parseGarufile } from "@garu/kernel";
import { contractWords, hostsIn, otherwiseWords, type Rule } from "./contract";

const t = (k: string, v: Record<string, string | number> = {}) => k.replace(/\{(\w+)\}/g, (_, n) => String(v[n]));
const rulesOf = (name: string) => parseGarufile(readFileSync(new URL(`../../../../agents/${name}/Garufile.yaml`, import.meta.url), "utf8")).policy as Rule[];
const texts = (xs: { text: string }[]) => xs.map((x) => x.text);

describe("a policy in three groups", () => {
  it("the scaffold's folder agent: reads on its own, writes ask, everything else blocked", () => {
    const rules: Rule[] = [
      { tool: "fs.list_*", action: "allow" }, { tool: "fs.read_*", action: "allow" }, { tool: "fs.get_file_info", action: "allow" }, { tool: "fs.search_files", action: "allow" },
      { tool: "fs.write_file", action: "ask", reason: "writing a file" }, { tool: "fs.edit_file", action: "ask", reason: "editing a file" }, { tool: "fs.create_directory", action: "ask", reason: "creating a folder" },
      { tool: "*", action: "block", reason: "not part of Pebble's job" },
    ];
    const c = contractWords(rules, { folder: "/Users/h/Notes" }, t);
    expect(texts(c.own)).toEqual(["list, search and read files in Notes"]);
    expect(texts(c.approval)).toEqual(["write or edit files and create folders in Notes"]);
    expect(texts(c.blocked)).toEqual([]);
    expect(c.otherwise).toBe("block");
    expect(otherwiseWords(c.otherwise, t)).toMatch(/blocks what it doesn't name/);
    // writes allowed: the three operations move together
    const open = contractWords(rules.map((r) => (r.action === "ask" ? { ...r, action: "allow" as const } : r)), { folder: "/Users/h/Notes" }, t);
    expect(texts(open.own)).toEqual(["list, search and read files in Notes", "write or edit files and create folders in Notes"]);
    expect(open.approval).toEqual([]);
  });

  it("a watcher names the host, never the target, and its notebook", () => {
    const rules: Rule[] = [
      { tool: "web.fetch_*", action: "allow", when: { url: { matches: "^https://(api\\.github\\.com)(/|$)" } } }, { tool: "web.*", action: "block" },
      { tool: "garu.remember", action: "allow" }, { tool: "garu.forget", action: "allow" }, { tool: "*", action: "block" },
    ];
    expect(hostsIn(rules[0]!.when)).toEqual(["api.github.com"]);
    const c = contractWords(rules, {}, t);
    expect(texts(c.own)).toEqual(["read anything on api.github.com", "write a note in its notebook", "drop a note from its notebook"]);
    expect(texts(c.blocked)).toEqual(["everything else on the web"]);
    const two = contractWords([{ tool: "web.fetch_*", action: "allow", when: { url: { matches: "^https://(a\\.example|b\\.example)(/|$)" } } }, { tool: "*", action: "block" }], {}, t);
    expect(texts(two.own)).toEqual(["read anything on a.example and b.example"]);
  });

  it("no hosts: every fetch asks; a channel always asks", () => {
    const c = contractWords([{ tool: "web.fetch_*", action: "ask", reason: "fetching a URL" }, { tool: "web.post_message", action: "ask", reason: "posting to your channel" }, { tool: "web.*", action: "block" }, { tool: "*", action: "block" }], {}, t);
    expect(texts(c.approval)).toEqual(["read any page on the web", "post a message to your channel"]);
    expect(c.blocked).toEqual([]);
  });

  it("Bea, from her real file: reads and labels on her own, drafts ask, automated senders blocked", () => {
    const c = contractWords(rulesOf("bea"), {}, t);
    expect(texts(c.own)).toEqual(expect.arrayContaining(["search and read anything in the Gmail account you sign in with", "put your labels on email"]));
    expect(texts(c.approval)).toEqual(expect.arrayContaining(["write a draft reply in your name", "write a note in its notebook"]));
    expect(texts(c.blocked)).toEqual(expect.arrayContaining(["a reply to an automated sender"]));
    expect(c.otherwise).toBe("block");
  });

  it("Tomay, Bull and Rook, from their files, read in sentences with no bare tool id for the servers Garu knows", () => {
    for (const name of ["tomay", "bull", "rook"]) {
      const c = contractWords(rulesOf(name), { folder: "./agents/x/workspace" }, t);
      const monos = [...c.own, ...c.approval, ...c.blocked].filter((l) => l.mono).map((l) => l.text);
      expect(monos.filter((m) => /^(fs|web|gmail|calendar|github)\./.test(m) && !/\(/.test(m)), name).toEqual([]);
      expect([...c.own, ...c.approval].length, name).toBeGreaterThan(0);
    }
    expect(texts(contractWords(rulesOf("tomay"), {}, t).own)).toEqual(expect.arrayContaining(["read your calendar", "write files whose path matches briefs/\\d{4}-\\d{2}-\\d{2}.md"]));
    expect(texts(contractWords(rulesOf("tomay"), {}, t).approval.concat(contractWords(rulesOf("tomay"), {}, t).own))).toEqual(expect.arrayContaining(["ask Bea for something"]));
  });

  it("Bull's one address is a narrowed host, not the whole of it", () => {
    expect(texts(contractWords(rulesOf("bull"), {}, t).own)).toEqual(["read query1.finance.yahoo.com, only at the addresses the rule names"]);
  });

  it("a tool Garu has no words for stays its id, once", () => {
    const c = contractWords([{ tool: "acme.frobnicate", action: "ask" }, { tool: "acme.frobnicate", action: "allow" }, { tool: "*", action: "ask" }], {}, t);
    expect(c.approval).toEqual([{ text: "acme.frobnicate", mono: true }]);
    expect(c.own).toEqual([]);
    expect(otherwiseWords(c.otherwise, t)).toBe("Everything else asks you first.");
  });
});
