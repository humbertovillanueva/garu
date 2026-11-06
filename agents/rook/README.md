# Rook

*Watches the repo so you don't have to.*

Every Monday morning, check the Garu repo for new stars and issues.

## When it runs

On the schedule `0 8 * * 1` (this computer's time zone), while Garu's control room is up with `--up` or as the login service.

## What it touches

- `github`: connects to https://api.githubcopilot.com/mcp/
- `web`: runs `node packages/mcp-fetch/dist/index.js` on this computer
- `fs`: runs `npx -y @modelcontextprotocol/server-filesystem ./agents/rook/workspace` on this computer

## What it may do

- On its own: github.list_issues when owner is "humbertovillanueva" and repo is "garu", github.list_pull_requests when owner is "humbertovillanueva" and repo is "garu", github.list_commits when owner is "humbertovillanueva" and repo is "garu", web.fetch_* when url matches ^https://(api\.github\.com)(/|$), fs.write_file when path matches (^|/)log\.md$, fs.edit_file when path matches (^|/)log\.md$, fs.list_*, fs.read_*, fs.get_file_info, fs.search_files
- Asks you first: web.post_message, fs.write_file, fs.edit_file, fs.create_directory
- Never: github.*, web.*
- Anything else: blocked

## Limits

at most $0.05 per run · at most 10 model turns per run

## What it needs

Model: `gemini/gemini-3.5-flash-lite`.
In `.env`: `GITHUB_TOKEN`, `REPO_WATCH_WEBHOOK_URL`.

## Install it

```bash
npm run garu -- install github:humbertovillanueva/garu/agents/rook/Garufile.yaml
```

It shows what the agent runs and what it may do, asks, then lands under `agents/`. Read the policy before you say yes; it is what the agent may do on your computer.
