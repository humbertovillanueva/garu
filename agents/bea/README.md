# Bea

*Sorts the inbox so you don't have to.*

Sorts what arrived overnight into four labels and drafts replies to what needs one. Never sends.

## When it runs

On the schedule `0 8 * * 1-5` (this computer's time zone), while Garu's control room is up with `--up` or as the login service.

It also opens a webhook door: `ask`.

## What it touches

- `gmail`: runs `node packages/mcp-google/dist/index.js gmail` on this computer · signs in with https://accounts.google.com

## What it may do

- On its own: gmail.search_threads, gmail.get_thread, gmail.list_labels, gmail.label_thread, garu.forget
- Asks you first: gmail.create_draft, garu.remember
- Never: gmail.create_draft when to matches (^|[.\-_+@<])(no-?reply|do-?not-?reply|donotr… (any case), gmail.*
- Anything else: blocked

## Limits

at most $0.05 per run · at most 8 runs a day · at most 24 model turns per run

## What it needs

Model: `gemini/gemini-3.5-flash-lite`.
In `.env`: `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`.
A sign-in for `gmail`: `garu auth agents/bea/Garufile.yaml <server>`, or the button on its page.
It keeps a notebook between runs; you read and edit it on its page.

## Install it

```bash
npm run garu -- install github:humbertovillanueva/garu/agents/bea/Garufile.yaml
```

It shows what the agent runs and what it may do, asks, then lands under `agents/`. Read the policy before you say yes; it is what the agent may do on your computer.
