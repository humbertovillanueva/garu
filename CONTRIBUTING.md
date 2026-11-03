# Contributing

Garu is one person's project, kept small on purpose. Changes are welcome when they keep it that way.

## Before you start

- Open an issue first for anything bigger than a fix, so the shape is agreed before the work.
- Two things must not break: the Garufile schema (`packages/kernel/src/garufile.ts`) and the flight-recorder
  format (`packages/kernel/src/recorder.ts`). A change to either needs a reason and a migration.
- Everything runs on Node 22. No regex inline modifiers; a rule's `matches` takes `ignoreCase: true` instead.

## The loop

```bash
npm install && npm run build
npm run typecheck && npm test        # tsc -b, then vitest; both green before a commit
npx svelte-check --workspace packages/ui
```

Every sentence a person reads goes through `t("English sentence")` with the Spanish in `lib/i18n/es.ts`
(the control room) or `cli/src/i18n/es.ts` (the terminal); the language tests fail on a sentence without
Spanish, a stale entry or a lost placeholder. Reading material ships a Spanish twin beside the English
file, with a link at the top of both.

The control room is black and white in a dark and a light theme: every color is a token in `app.css`,
never a hex in a component. Times are human, never ISO strings. No commands on phone screens.

## Commits

A short title, then a plain paragraph on what changed and why, the way `git log` reads. One commit per
layer: the kernel, the control room, the page, the docs. Run `node scripts/changelog.mjs` before a push.

## What a change should come with

- A test where the behaviour lives (the kernel, the control room's routes, the CLI).
- The docs that describe it: the README, `docs/garufile.md` if the Garufile changed (`garu schema --markdown`
  rewrites it), and the Spanish twins.
- A check the way a person would use it: the page in a browser, the command in a terminal.

## License

Apache-2.0. By contributing you agree your changes are under it too.
