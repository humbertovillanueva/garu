# Nudge

*Keeps the streak alive.*

Every evening at nine, and again at eleven, check GitHub for a commit of yours today and speak up if there is none.

## When it runs

On the schedule `0 21 * * *` (this computer's time zone), while Garu's control room is up with `--up` or as the login service.

## What it touches

- `web`: runs `node packages/mcp-fetch/dist/index.js` on this computer
- `phone`: runs `node packages/mcp-fetch/dist/index.js` on this computer

## What it may do

- On its own: web.fetch_json when url matches ^https://api\.github\.com/search/commits\?, web.post_message, phone.post_message
- Anything else: blocked

## Limits

at most $0.01 per run · at most 4 model turns per run

## What it needs

Model: `gemini/gemini-3.5-flash-lite`.
In `.env`: `BRIEF_WEBHOOK_URL`, `GARU_NOTIFY_URL`.

## Install it

```bash
npm run garu -- install github:humbertovillanueva/garu/agents/nudge/Garufile.yaml
```

It shows what the agent runs and what it may do, asks, then lands under `agents/`. Read the policy before you say yes; it is what the agent may do on your computer.
