# @garu/ui

The control room: Svelte 5 (runes), Tailwind v4, Vite. Also the phone app's page, built with `GARU_APP=1`
and wrapped by `packages/app`.

`src/routes/` is one file per page (Home, Inbox, Agents, Agent, Runs, Run, Cost, NewAgent, Settings, Help,
and the pairing and sign-in pages the phone needs); `src/lib/api.svelte.ts` is every call to the server and the
live stream; `router.svelte.ts` is a hash router (`#/runs?q=…`); `prefs.svelte.ts` keeps the phone-side
preferences in localStorage.

Rules the files follow:

- Black and white, in a dark and a light theme: every color is a token in `app.css`, never a hex in a
  component. Agent colors come from `lib/colors.ts`.
- Every sentence a person reads goes through `t("English sentence", vars)` from `lib/i18n.svelte.ts`; the
  Spanish is in `lib/i18n/es.ts`, and `i18n.test.ts` fails on a sentence without it.
- Times are human (`lib/format.ts`): never ISO strings, no seconds, except on a run's timeline.
- No commands on phone screens; "needs setup on your computer" and the commands stay under Settings → Advanced
  on the desktop.

`npm run dev -w @garu/ui -- --port 5173` serves the page with `/api` proxied to a control room on :4000;
`npx svelte-check --workspace packages/ui` checks the types. The build writes its stamp into `index.html`, and
a page served by a newer control room reloads itself.
