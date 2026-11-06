# Tomay

*Gathers the morning and brings it to you.*

Reads today's calendar and writes a prep note for each meeting, from your recent email with the people in it.

## When it runs

On the schedule `0 7 * * 1-5` (this computer's time zone), while Garu's control room is up with `--up` or as the login service.

## What it touches

- `calendar`: runs `node packages/mcp-google/dist/index.js calendar` on this computer · signs in with https://accounts.google.com
- `gmail`: runs `node packages/mcp-google/dist/index.js gmail` on this computer · signs in with https://accounts.google.com
- `fs`: runs `npx -y @modelcontextprotocol/server-filesystem ./agents/tomay/briefs` on this computer

## What it may do

- On its own: calendar.list_calendars, calendar.list_events, calendar.get_event, gmail.search_threads, gmail.get_thread, fs.list_*, fs.read_*, fs.write_file when path matches briefs/\d{4}-\d{2}-\d{2}\.md$, garu.ask when agent matches ^bea$, garu.remember, garu.forget
- Never: calendar.*, gmail.*
- Anything else: blocked

## Limits

at most $0.05 per run · at most 14 model turns per run

## What it needs

Model: `gemini/gemini-3.5-flash-lite`.
In `.env`: `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`.
A sign-in for `calendar`, `gmail`: `garu auth agents/tomay/Garufile.yaml <server>`, or the button on its page.
It keeps a notebook between runs; you read and edit it on its page.

## Install it

```bash
npm run garu -- install github:humbertovillanueva/garu/agents/tomay/Garufile.yaml
```

It shows what the agent runs and what it may do, asks, then lands under `agents/`. Read the policy before you say yes; it is what the agent may do on your computer.
