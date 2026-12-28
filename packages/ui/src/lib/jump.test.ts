import { describe, expect, it } from "vitest";
import { agentKeys, matchRank } from "./jump";

const bea = { name: "bea", description: "Sorts what arrived overnight into four labels and drafts replies to what needs one. Never sends.", persona: { tagline: "Sorts the inbox so you don't have to." }, tools: ["gmail"], policy: { list: [{ tool: "gmail.create_draft" }, { tool: "gmail.label_thread" }] }, prompt: "You are Bea. Read the email that arrived…" };

describe("the jump box", () => {
  it("finds an agent by its tools and its job, not only its name", () => {
    const keys = agentKeys(bea);
    expect(matchRank("bea", keys, "gmail")).toBe(1);
    expect(matchRank("bea", keys, "email")).toBe(1);
    expect(matchRank("bea", keys, "inbox")).toBe(1);
    expect(matchRank("bea", keys, "bea")).toBe(0);
    expect(matchRank("bea", keys, "ba")).toBe(2);
    expect(matchRank("bea", keys, "calendar")).toBeNull();
  });
  it("ranks a name hit above a word in the job", () => {
    expect(matchRank("tomay", agentKeys({ name: "tomay", description: "Reads today's calendar." }), "cal")).toBe(1);
    expect(matchRank("calendar-bot", "", "cal")).toBe(0);
  });
});
