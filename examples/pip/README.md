# Pip

*Reads your notes and tells you what's in them.*

Summarizes the notes in ./workspace into SUMMARY.md.

## When it runs

When told: Run now on its page, a message, or `garu run`.

## What it touches

- `fs`: runs `npx -y @modelcontextprotocol/server-filesystem ./examples/pip/workspace` on this computer

## What it may do

- On its own: fs.read_*, fs.list_*, fs.search_files, fs.get_file_info, fs.directory_tree
- Asks you first: fs.write_file, fs.edit_file
- Never: fs.move_file, fs.create_directory
- Anything else: asks you

## Limits

at most $0.05 per run · at most 25 model turns per run

## What it needs

Model: `gemini/gemini-3.5-flash-lite`.

## Install it

```bash
npm run garu -- install github:humbertovillanueva/garu/examples/pip/Garufile.yaml
```

It shows what the agent runs and what it may do, asks, then lands under `agents/`. Read the policy before you say yes; it is what the agent may do on your computer.
