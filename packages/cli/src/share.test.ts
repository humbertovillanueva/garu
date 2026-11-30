import { describe, expect, it } from "vitest";
import { parseGarufile } from "@garu/kernel";
import { agentReadme } from "./share.js";

const FILE = `name: pond
description: Watches the pond.
persona:
  kind: frog
  tagline: Still waters, watched.
model: gemini/gemini-2.5-flash-lite
prompt: Say what changed.
memory: true
triggers:
  - cron: "0 7 * * 1-5"
  - webhook: poke
budget:
  maxCostUsd: 0.05
  maxRunsPerDay: 2
tools:
  - name: web
    command: node
    args: ["fetch.js"]
    env:
      WEBHOOK_URL: \${POND_WEBHOOK_URL}
  - name: cal
    url: https://mcp.example.com/
    auth: oauth
    oauth:
      clientId: \${CAL_CLIENT_ID}
policy:
  - tool: "web.fetch_*"
    action: allow
  - tool: "web.post_message"
    action: ask
  - tool: "*"
    action: block
`;

describe("garu share", () => {
  it("writes the README a person installs from: the job, the schedule, what it touches, the policy, the limits, the needs, the line", () => {
    const md = agentReadme(parseGarufile(FILE), { source: "github:someone/agents/pond/Garufile.yaml", env: { CAL_CLIENT_ID: "x" } });
    expect(md).toContain("# Pond\n\n*Still waters, watched.*\n\nWatches the pond.");
    expect(md).toContain("On the schedule `0 7 * * 1-5`");
    expect(md).toContain("It also opens a webhook door: `poke`.");
    expect(md).toContain("- `web`: runs `node fetch.js` on this computer");
    expect(md).toContain("- `cal`: connects to https://mcp.example.com/ · signs in with `garu auth`");
    expect(md).toContain("- On its own: web.fetch_*\n- Asks you first: web.post_message\n- Anything else: blocked");
    expect(md).toContain("at most $0.05 per run · at most 2 runs a day · at most 25 model turns per run");
    expect(md).toContain("In `.env`: `CAL_CLIENT_ID`, `POND_WEBHOOK_URL`.");
    expect(md).toContain("A sign-in for `cal`");
    expect(md).toContain("It keeps a notebook between runs");
    expect(md).toContain("⚠ Not set here yet: `POND_WEBHOOK_URL`.");
    expect(md).toContain("npm run garu -- install github:someone/agents/pond/Garufile.yaml");
    expect(agentReadme(parseGarufile(FILE))).toContain("npm run garu -- install <a URL to this Garufile>");
  });
});
