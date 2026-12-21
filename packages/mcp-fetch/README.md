# garu-mcp-fetch

The smallest useful web tool: an MCP server with two read tools and one optional post tool,
written so the policy in the Garufile can be the only guard.

- `fetch_json` GETs a URL and returns the parsed JSON.
- `fetch_text` GETs a page and returns its readable text (HTML stripped).
- `post_message` posts text to one webhook (Slack, Discord, or anything that takes JSON). It
  exists only when the server was started with `WEBHOOK_URL`, so the model never chooses where a
  message goes. An ntfy topic (`ntfy.sh`, or `WEBHOOK_KIND=ntfy` for your own server) gets plain
  text with `WEBHOOK_TITLE` and `WEBHOOK_TAGS` on it, so the message lands on your phone the way
  Garu's own pushes do.

## What it refuses on its own

Both read tools only ever GET, follow at most five redirects, give up after 20 seconds, stop
reading a body at one megabyte and clip what they return (20,000 characters unless the call asks
for more, 200,000 at most). They reach only the open web: `localhost`, `.local`, the LAN,
link-local and Tailscale's range are refused by name and by address, on every redirect hop.

`WEBHOOK_URL` must be `https://`; `http://` is accepted only for a host on your own network, since
the URL is itself the secret that lets anyone post to your channel.

There is deliberately no allowlist of hosts here. That belongs in the agent's Garufile, where a
rule names what this server may be asked to fetch:

```yaml
tools:
  - name: web
    command: node
    args: ["packages/mcp-fetch/dist/index.js"]
    env:
      WEBHOOK_URL: "${REPO_WATCH_WEBHOOK_URL}"   # kept in .env

policy:
  - tool: "web.fetch_*"
    action: allow
    when:
      url: { matches: "^https://(api\\.github\\.com)(/|$)" }
  - tool: "web.post_message"
    action: ask
    reason: posting to your channel
  - tool: "web.*"
    action: block
```

The tool stays dumb; the policy is smart. [Rook](../../agents/rook/Garufile.yaml) runs on exactly this.

## Running it

`npm run build` puts the server at `dist/index.js`; a Garufile starts it over stdio as above. The
tools are in `src/tools.ts`, apart from the server, so the tests run them against a fake `fetch`:

```bash
npx vitest run packages/mcp-fetch
```
