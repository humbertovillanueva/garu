# Tick

*Slow, steady, never misses a beat.*

Appends a one-line status to tick.log on a schedule.

## When it runs

On the schedule `0 */6 * * *` (this computer's time zone), while Garu's control room is up with `--up` or as the login service.

It also opens a webhook door: `poke`.

## What it touches

- `fs`: runs `npx -y @modelcontextprotocol/server-filesystem ./examples/tick/workspace` on this computer

## What it may do

- On its own: fs.list_*, fs.read_*, fs.write_file when path matches tick\.log$
- Anything else: blocked

## Limits

at most $0.01 per run · at most 8 model turns per run

## What it needs

Model: `gemini/gemini-3.5-flash-lite`.

## Install it

```bash
npm run garu -- install github:humbertovillanueva/garu/examples/tick/Garufile.yaml
```

It shows what the agent runs and what it may do, asks, then lands under `agents/`. Read the policy before you say yes; it is what the agent may do on your computer.
