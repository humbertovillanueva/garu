# Atlas

*Keeps the backlog in all eight hands.*

Reads the Garu backlog in Linear and says what's next; files issues when asked.

## When it runs

When told: Run now on its page, a message, or `garu run`.

## What it touches

- `linear`: connects to https://mcp.linear.app/mcp · signs in with `garu auth`

## What it may do

- On its own: linear.list_teams, linear.list_issues, linear.get_issue, linear.list_issue_statuses, linear.list_issue_labels, linear.list_projects, linear.list_comments, linear.list_users, linear.save_issue
- Asks you first: linear.save_comment
- Anything else: blocked

## Limits

at most $0.05 per run · at most 10 model turns per run

## What it needs

Model: `gemini/gemini-3.5-flash-lite`.
A sign-in for `linear`: `garu auth agents/atlas/Garufile.yaml <server>`, or the button on its page.

## Install it

```bash
npm run garu -- install github:humbertovillanueva/garu/agents/atlas/Garufile.yaml
```

It shows what the agent runs and what it may do, asks, then lands under `agents/`. Read the policy before you say yes; it is what the agent may do on your computer.
