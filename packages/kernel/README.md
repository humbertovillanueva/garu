# @garu/kernel

The runtime, with nothing of the terminal or the browser in it: everything `garu` and the control room do
goes through here, and so could anything else.

- **The Garufile** (`garufile.ts`): the zod schema of one agent, every key with its one line; `schema.ts` writes it
  as JSON Schema, `discover.ts` finds the files under a folder, `edit.ts` changes one with its comments kept.
- **The policy engine** (`policy.ts`): first matching rule wins, by tool glob and by argument; nothing matching
  asks; a tool no rule can ever allow is hidden from the model. `lint.ts` names a rule that can never win,
  `words.ts` says a policy in plain words.
- **The flight recorder** (`recorder.ts`): one JSONL file per run, every event in order. `store.ts` reads them
  back (summaries, cost, a search over what was read and written), `why.ts` explains a run, `prune.ts` deletes
  old ones.
- **The agent loop** (`agent.ts`): the model, the bus to its MCP tool servers (`bus.ts`, local over stdio or
  remote over Streamable HTTP, with sign-ins from `signin.ts` and `oauth.ts`), the policy in front of every call,
  the cost cap, the sandbox (`sandbox.ts`, Docker).
- **Around a run**: the scheduler with catch-up (`scheduler.ts`), the inbox of asks and the grants an approval
  can leave (`inbox.ts`, `grants.ts`), the rule suggested after three approvals (`suggest.ts`), a run parked
  while an ask waits (`park.ts`), the Mac held awake (`awake.ts`), chat (`chat.ts`), the notebook
  (`memory.ts`), the week in numbers (`weekly.ts`).
- **Providers** (`providers/`): gemini, anthropic, ollama and openai (Chat Completions, so anything with that
  shape). A model busy through every retry ends as `ModelBusyError`.

Two things here must not break: the Garufile schema and the flight-recorder format. Everything runs on
Node 22.

`@garu/kernel` is the package; `@garu/kernel/why` and `@garu/kernel/words` are the two files the browser
bundle takes alone.
