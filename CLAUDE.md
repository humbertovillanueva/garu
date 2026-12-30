# Garu

Open-source runtime for always-on AI agents: "systemd for your agents". An agent is one YAML file
(a Garufile); Garu keeps it running on a schedule, gives it MCP tools, and puts a policy kernel
(allow / ask / block, by tool and by argument) in front of every tool call. Asks land in an inbox
on the control room and the phone app. Everything is files on the user's machine; no database,
no account, no cloud. Tagline: "Always-on agents you can actually trust."

Owner: Humberto Villanueva (Salt Lake City). Personal project, Apache-2.0, unrelated to his employer.
Repo: https://github.com/humbertovillanueva/garu · Site: https://garuagents.com/

## Non-negotiables

- Commits are authored by `Humberto Villanueva <umbertocornejo8@gmail.com>` only. No Co-Authored-By,
  no AI mention in commits, code comments, docs, UI or posts (this file is the one exception). Set `TZ=America/Denver` before
  committing so timestamps fall on his day. Only touch this repo.
- Never force-push or rewrite history unless Humberto asks for it in so many words.
- Never print, log or paste secrets. They live in `.env` (gitignored): `GEMINI_API_KEY`, `GITHUB_TOKEN`,
  `GARU_USER`, `BRIEF_WEBHOOK_URL`, `REPO_WATCH_WEBHOOK_URL`, `GARU_NOTIFY_URL` (the ntfy topic; the push
  carries agent, tool and reason, never arguments), `GARU_WEEKLY_WEBHOOK_URL` (the Sunday note's channel). The control-room sign-in token is
  `.garu/ui-token`; never show it in screenshots or recordings.
- Nothing gets posted, published or purchased without Humberto saying so. Launch posts in
  `docs/launch/` are drafts. Pushing to GitHub counts: commit when asked, and before any push show
  Humberto each commit's message and the files it changes, then push only after he says so.
- `git add -A -- . ':!.github'` (never commit workflow files; the PAT has no workflow scope). Before a push,
  `npm run changelog` rewrites `CHANGELOG.md` from the history and that goes in the last commit.
  Check `git status` first: untracked files that aren't part of the change stay out of the commit.
- Edits by script with fail-loud asserts on every anchor, never `sed` for anything structural.
- Don't delete files you didn't create without asking (e.g. the source clips in `docs/video/`).

## Layout

```
packages/kernel     Garufile schema (zod) · policy engine · flight recorder · MCP bus · agent loop
                    scheduler (with catch-up) · inbox · grants · suggestions · chat · memory · store · sandbox
packages/cli        the `garu` command; ui-server.ts (control room API), ui-auth.ts, service.ts
packages/ui         control room, Svelte 5 runes + Tailwind v4 + Vite; also the phone PWA
packages/app        Capacitor 8 wrapper of the UI: android/ and ios/ (appId io.github.humbertovillanueva.garu)
packages/mcp-fetch  tiny MCP server: fetch_json / fetch_text (GET only) + post_message to a webhook
packages/mcp-google Gmail + Calendar MCP server (read, label, draft; no send); Garu signs in for it
agents/             real agents: bull (bear, your tickers after the close; no sign-in, Yahoo Finance over mcp-fetch), tomay (fox, your
                    day from calendar + email), bea (bee, sorts the inbox,
                    drafts replies), rook (owl, weekly repo check), atlas (octopus, Linear), nudge (rabbit,
                    9 PM and 11 PM checks that a commit of his landed on GitHub today; posts to the brief channel if not)
examples/           pip, nook (Ollama), tick (heartbeat every 6 h), vault (sandboxed)
docs/               why.md, google.md (Google setup), phone.md, android.md, ios.md, privacy.html, brand/, launch/, video/
docs/video/remotion the launch video's source (Remotion 4, React); see "Launch video" below
```

## Commands

```
npm install && npm run build          # all workspaces
npm run typecheck && npm test         # tsc -b, vitest (457 tests, one of them over the built CLI); run before every commit
npx svelte-check --workspace packages/ui
npm run garu -- <cmd>                 # the CLI from the repo (no global install yet)
npm run garu -- service install|status|logs|restart|uninstall   # Garu as a login service (launchd)
npm run garu -- prune [--keep 90d] [--yes]                       # old run logs: dry run, then delete
npm run garu -- why <agent> [run]                                # the run page's "Why it did that", in the terminal
npm run garu -- try <agent> <server.tool> ['{"json": 1}']        # what the rules would do with a call, and which rule decides
npm run garu -- doctor                                           # Node, .env keys, Garufiles, sign-ins, service, Tailscale, what's waiting
npm run garu -- status                                           # Home for the terminal: each agent, next run, last run, what's waiting
npm run garu -- backup [file] | restore <file> [--yes]           # .garu in one tgz, and back (the old .garu is moved aside)
npm run garu -- demo [-p 4199] [--lang es] [--no-open]            # a seeded copy in $TMPDIR/garu-demo-<lang>, served --demo (the recipe below, in one command)
npm run deploy                        # build, then restart the service here and every ~/garu-demo* (scripts/deploy.mjs)
npm run sync -w @garu/app             # the phone UI, built and copied into android/ and ios/
```

Phone app on the emulator (no more dragging APKs): boot `~/Library/Android/sdk/emulator/emulator
-avd Pixel_8` (since 2026-10-28 it holds the debug build, paired to this Mac; it has no Tailscale app and
reaches the Mac's Tailscale address through the host's network), then build and install over the old copy:

```
export ANDROID_HOME=~/Library/Android/sdk JAVA_HOME=/opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home
(cd packages/app/android && ./gradlew assembleDebug -q)
~/Library/Android/sdk/platform-tools/adb install -r packages/app/android/app/build/outputs/apk/debug/app-debug.apk
~/Library/Android/sdk/platform-tools/adb exec-out screencap -p > /tmp/shot.png   # to look at it
```

Debug builds are signed with `~/.android/debug.keystore` (made 2026-10-10). Keep it: an APK signed
with another key won't install over the old one, and replacing means uninstalling, which wipes the
pairing. To try UI changes without touching the running Garu: `npm run dev -w @garu/ui -- --port 5173`
(proxies /api to :4000); add `GARU_APP=1` and `--port 5174` for the phone build in a browser.

iPhone app in the Simulator (Xcode 27, `docs/ios.md`): `npm run open:ios -w @garu/app` and press Run,
or headless (`booted` = the simulator that's open):

```
(cd packages/app/ios/App && xcodebuild -project App.xcodeproj -scheme App -destination 'platform=iOS Simulator,name=iPhone 18 Pro Max' -derivedDataPath /tmp/garu-ios build -quiet)
xcrun simctl install booted /tmp/garu-ios/Build/Products/Debug-iphonesimulator/App.app && xcrun simctl launch booted io.github.humbertovillanueva.garu
```

To pair it without showing the token, pipe the link into the simulator's clipboard (`xcrun simctl
pbcopy booted`) and paste it in the app; empty the clipboard after.
On Android, `adb shell am start -a android.intent.action.VIEW -d 'garu://pair?base=…\&token=…'` opens the app
paired, but only with the `&` escaped: the phone's shell parses the line again, and a bare `&` ends the link
before the token, so the app ignores it without a word (`docs/android.md` has the form).

Garu on Humberto's Mac runs as the login service: after a build or a Garufile schedule change,
`npm run deploy` (builds, restarts the service and both public demos; `npm run garu -- service restart`
alone for a Garufile change). Control room: http://localhost:4000. Phone pairs
over Tailscale (the address is in `tailscale serve status`; don't write it into the repo).

Seeded screens without touching the real `.garu/`: copy `agents/ examples/ scripts/ package.json` to a
temp dir, symlink `packages` and `node_modules` into it, run `node scripts/demo-data.mjs` there (it
refuses a `.garu` that looks real; `--force` reseeds the demo copy), then
`npm run garu -- ui -p 4199 --demo --as Humberto` from it (--demo so nothing reads "needs setup"; 4100 and 4101
are the public demos). The greeting ("Still up" / "Good morning" …) follows the browser's clock and schedules
follow the server's `TZ`, so set both to the same zone for captures. `scripts/readme-shots.mjs --server … --run
<agent>/<runId>` retakes the six README screenshots from it over Chrome's DevTools (dark, the demo banner and the
temp path hidden); `scripts/play-shots.mjs` makes the Play and App Store cards from the public demos.

## Working with Humberto

- He's new to AI and agents and wants to learn the process to teach it. Narrate in plain words what
  you're doing and why (look → find the root cause → propose → change → verify like a user → report);
  don't explain code.
- Ask before changing his project. Small fixes he already approved can go ahead.
- Before any push, show each commit's message and the files it changes; push only when he says so.
- He follows along in VS Code (`code ~/garu`, Source Control panel). Name the files you touch.
- Keep this file short. When a piece of work is finished, trim its section down to the lasting
  rules and delete the play-by-play (what was done, when, in what order). Work in progress gets its
  own file under `docs/` and a two-line pointer here.

## Conventions

- The two things that must not break: the Garufile schema and the flight-recorder format.
- Providers (`kernel/src/providers/`): gemini, anthropic, ollama, and openai (`OPENAI_API_KEY`, `OPENAI_BASE_URL`: Chat Completions, so Groq,
  OpenRouter, LM Studio and Ollama's own `/v1` work too; no price table, so `garu new` sets no cap for them). A busy or rate-limited
  server ends as `ModelBusyError` on every provider that retries.
- Everything must run on Node 22 (`engines`, and CI tests on 22) although this Mac has Node 25: no
  regex inline modifiers like `(?i:…)`; a rule's `matches` takes `ignoreCase: true` instead.
- Policy semantics: first matching rule wins; nothing matching = ask; an unanswered ask expires as a
  deny after a day (`--ask-timeout`, minutes or 30m/24h/7d; the service plist bakes it in, so
  `service install` again to change it); a tool the policy can never allow is not shown to the model.
  Parked asks: a control-room run holds an ask in memory for `ASK_HOLD_MS` (2 min), then parks
  (`kernel/src/park.ts`: `<runId>.parked.json` beside the log, `run.parked` in it, status "parked",
  awake hold and tool servers released) and the control room's sweeper (`checkParked`, every 30 s,
  on each decision, at start) resumes it in the same log (`run.resumed`, the answer recorded under the
  original callId, `bus.callDecided`); the state file is deleted first thing on resume so an approved
  call never goes out twice; a stop parks waiting runs instead of declining them. With a push URL set, the
  sweeper also sends a last call (`LAST_CALL_MS`, 1 h before expiry, once per ask, in memory). `garu up` (no
  control room) still waits in memory. Approving the same
  agent → tool 3 times with no decline makes Garu suggest the rule (`kernel/src/suggest.ts`,
  `ui/.../SuggestionCard.svelte`); "Add to Garufile" inserts it above the existing ask rule.
- A Garufile may say `language: es`: the kernel then hands the model the date in that language and tells
  it to write to its owner in it; the owner's name reaches the model from `--as` / `GARU_USER`, so no
  prompt names a person. Every agent and example ships a Spanish edition as `Garufile.es.yaml` beside the
  English one (discovery ignores it; `docs/google.md` says how to switch; the Spanish demo runs on them). Spanish no-reply address words live
  in `mcp-google/src/google.ts` and in Bea's block rule, both editions.
- Scheduler catch-up: a cron fire missed in the last 6 h (machine asleep/off) runs once on start,
  trigger `catch-up:<cron>`. A cron fire more than `LATE_FIRE_MS` (90 s) after its minute (the Mac slept
  through it) also passes `dueAt`: the model's "today" is the due day and the run header says "started 33 min late". Don't double-fire; don't run catch-ups in parallel. A run the network cut
  off (the Mac slept) before any call to a tool its server doesn't mark read-only (MCP `readOnlyHint`;
  `bus.sentSoFar()`) ends `offline`: not counted as the agent's run, backed off 10 min, caught up.
  A Gemini model busy through every retry (503 high demand / 429 rate limit: `ModelBusyError`) rides the
  same rails, with `busy: {model, reason}` on `run.end` so the UI says "model busy", not "no network".
  One call to a tool without the mark and the run stands as an error: never replayed.
- Triggers: `cron`, `manual`, and `webhook: <name>` (lowercase, digits, dashes), which opens
  `POST /api/agents/<agent>/hooks/<name>` on the control room: same sign-in as the rest of the API, the body's
  `message` reaches the model as the run's input, the run is recorded as `webhook:<name>`, a busy agent answers
  409 (not queued). Agent-to-agent: `garu.ask` is a built-in tool (`BuiltinTool` on the bus, offered only when
  the run has `ask:` from the control room) that rings another agent's door and returns its reply; policed by
  `tool: garu.ask` + `when: { agent }`; the target runs with trigger `ask:<asker>`; rules in `askRefusal`
  (not itself, door required, `MAX_ASK_HOPS` = 2, busy = refused).
- `budget.maxRunsPerDay`: at most that many runs a day (this machine's day, offline attempts not counted;
  `capReached` in `kernel/src/store.ts`). Checked at every door of the control room (Run now, chat, webhook,
  ask: 429 or a refusal the asking model reads), in `startRun` and in `garu up`'s runner (a scheduled fire
  logs the sentence and skips); a parked run resuming is the same run and is never counted. The agent page
  shows "{n} runs a day" under Limits and "Done for today" once reached.
- Pruning (`kernel/src/prune.ts`): `planPrune` lists run logs older than a keep window (never running or parked
  ones), settled inbox requests and chat messages (a thread is rewritten with its newer lines, or deleted
  when none is left; a line that can't be read stays); `applyPrune` deletes. `garu prune` is a dry run without `--yes`; `--prune 90d`
  on `garu ui` / `service install` runs it at start and once a day (the plist bakes it in). Humberto's service
  keeps 90 days. Off by default: without the flag every run is kept.
- Why a run did what it did: `kernel/src/why.ts` (`explainRun` over a run's log, exported alone as `@garu/kernel/why`
  so the browser bundle takes just that file), read by the run page's panel, by `garu why`, and in one line under each
  run on the agent page (`blocked` on `RunSummary`). The dev server's page has build stamp `dev`, so the stale-page
  reload never fires against a running service.
- New agent from the page (desktop): `GET /api/new` (faces with a free suggested name, schedules, models the keys allow, taken names),
  `POST /api/agents` (the answers `garu new` asks for, the same `renderGarufile`, never in the demo), `ui/.../routes/NewAgent.svelte`.
  Rules lint (`kernel/src/lint.ts`: `lintPolicy` flags a rule shadowed by an earlier one without `when` whose glob covers it, and one
  naming a server the Garufile lacks) rides on the agent view (`policy.lint`), the rules editor, `garu doctor` and `garu try`. The
  weekly note ends with "What stopped" (`WeeklyAgent.stopped`). `GARU_MONTHLY_BUDGET_USD`: the sweeper pushes at 80% and 100% of
  the month once each (`checkBudget`, `.garu/budget-pings.json`); Settings shows the budget and the spend.
- From the agent page too: "Change what it does" (the settings route takes `description` and `prompt`; `editGarufile` writes the
  prompt as a block, comments kept) and "Retire" (`POST /api/agents/<agent>/retire` moves `agents/<name>/` to `.garu/retired/<name>-<stamp>/`,
  off the schedule; `mv` it back to bring it back; runs stay). The Cost page shows the month against `GARU_MONTHLY_BUDGET_USD` and
  downloads a month's runs as CSV (`GET /api/runs.csv?month=`).
- The Garufile for readers and editors: every key in `kernel/src/garufile.ts` carries `.describe()` (its one line; the kernel has no
  i18n, the CLI's Spanish table holds each line and its test counts them as keys); `garufileJsonSchema()` (`kernel/src/schema.ts`)
  writes JSON Schema draft 7, `garu schema` writes it to `docs/garufile.schema.json` (served at garuagents.com/garufile.schema.json;
  a test keeps the file equal), every shipped Garufile and `renderGarufile` start with the `yaml-language-server` line; `garu schema
  --markdown` writes `docs/garufile.md` (and the es twin under GARU_LANG=es; a test keeps both equal). `policyWords`
  (`kernel/src/words.ts`, also `@garu/kernel/words` for the browser) says a policy in plain words: the agent page's line above its
  links, `garu try`, `garu install`. `garu install <source>` (`cli/src/install.ts`: a bare name looked up in the catalog, https URL,
  github:owner/repo[@branch]/path, a GitHub page address, or a file) shows what the file runs here, what it may do and what it needs,
  asks, then writes agents/<name>/ (a name discovery already knows is refused). The catalog (`cli/src/catalog.ts`): `garu catalog
  docs/agents.json --repo humbertovillanueva/garu` writes Garu's own (served at garuagents.com/agents.json; a test keeps the file
  equal), `--lang es` writes `docs/agents.es.json` from the `.es.yaml` editions (the page asks
  for it with `?lang=es`, the terminal under `GARU_LANG=es`), `--from` on install picks another, `GARU_CATALOG_URL` points the
  control room at one. "New agent" offers it under
  "Or bring one that exists" (`GET /api/catalog` cached an hour; `POST /api/install {source}` looks, `{confirm: true}` writes;
  names and URLs only, never a file). An installed file carries `# installed from: <address> · <day>` under the schema line;
  `garu install --update [name]` refetches, compares without the stamp (`planUpdate`), asks, rewrites. `garu new`'s first question
  (`offerCatalog`, skipped when the catalog can't be read in 4 s) offers the catalog's agents. The site's "The agents" section
  (`docs/index.html`, `#agents`) renders `agents.json` (`agents.es.json` on the Spanish page) as cards with the install line.
- Replay (`kernel/src/replay.ts`): `replayRun(events, rules)` decides a past run's calls again with the rules as they stand and lists
  the ones that change (`was` → `now`, with the rule); `garu replay <agent> [run]` (`cli/src/replay.ts`, `replayLines`) and the run
  page's "With today's rules" panel (`GET /api/runs/<agent>/<run>/replay`, asked once the run is over) say it in the same sentences.
  The rules editor's "Try on past runs" (`POST /api/agents/<agent>/policy/replay {edits}`: `editPolicyText` for the draft, never
  written, over `replayAcross` on the last 30 days, 200 logs at most) says how many calls would go another way, twelve examples.
- mcp-fetch's `post_message` to an ntfy topic (`ntfy.sh`, or `WEBHOOK_KIND=ntfy`) sends plain text with `WEBHOOK_TITLE` / `WEBHOOK_TAGS`,
  so an agent's line lands on the phone; Nudge has a second server, `phone`, on `GARU_NOTIFY_URL` and posts to both.
- Routines (`kernel/src/routines.ts`): a scheduled message to an agent, one JSON file each under `.garu/routines/` (`RoutineStore`),
  repeating on a cron or once at a time; `dueRoutines` has a cron's 6 h catch-up, a one-off missed by more is marked `missed`, a
  one-off that ran is deleted. `RoutineTicker` (every 30 s, in the control room with `--up` and in `garu up`) starts the agent with
  `routineInput` as the run's input, trigger `routine:<id>`, late with `dueAt`, waits on a busy agent. Routes `GET/POST /api/routines`,
  `POST /api/routines/<id>` (words, time, pause), `POST …/delete`; the agent page's "Routines" panel and "New routine" form (desktop and
  phone), Home's "Coming up" chips; `garu routine list|add|pause|resume|remove`. The routines folder is watched like the inbox.
- Search: `GET /api/runs?q=` looks in summaries, the asks' text and the last 30 days of what the agents read and wrote
  (`RunStore.search` over `runText`, `kernel/src/store.ts`; at most 400 logs, texts cached by mtime); a log hit carries `match`,
  a snippet the Runs page shows. ⌘K's last item searches the runs for the word (`#/runs?q=…`; the router carries `route.query`).
- Pushes beyond asks (`cli/src/ui-server.ts`): a run that stops on its own (error, cost or turn cap, blocked) is pushed
  once a day per agent with the reason and a link to the run (`pushFailure`; days in `.garu/fail-pings.json`; never offline/busy
  runs, chat replies or the demo). `pushText` takes the path to open. "Try a call" on the agent page is
  `POST /api/agents/<agent>/policy/try {tool, args}` straight over `PolicyEngine.decide` (read-only, demo too). Backups from
  Settings: `POST /api/backups` packs .garu into the --backup-dir or `.garu-backups/`, `GET /api/backups/<name>` downloads one;
  restore stays in the terminal. Home's "While you were away": the device keeps `lastLook` in prefs and after six hours asks
  `GET /api/since?at=` (`weeklyStats` with `since`) for the runs that stopped and the asks that expired.
- Desktop notifications (`cli/src/desktop.ts`): an ask shows a macOS notification (osascript; notify-send on Linux) beside the phone
  push, never in the demo; `GARU_DESKTOP_NOTIFY=0` turns it off.
- Reach (`cli/src/ui-reach.ts`): the control room keeps the Tailscale address it was last served on in `.garu/reach.json`;
  the sweeper asks Tailscale every half minute and the first time the address is gone it logs it, pushes once through ntfy,
  and `/api/agents` carries `reach: {since, url}` until it's back (Home shows the red notice; `garu doctor` says it too).
  Never warns on a computer that never had Tailscale.
- Weekly note (`kernel/src/weekly.ts`: `weeklyStats` per agent over the last 7 days, `weeklyDue` = Sunday from
  18:00 local, once, with the asks that expired unanswered from the inbox): with `GARU_WEEKLY_WEBHOOK_URL` the control room posts `weeklyText` (`cli/src/ui-server.ts`,
  Slack `text` / Discord `content`) at start and hourly when due; posted Sundays live in `.garu/weekly-posted.json`.
  `garu weekly` prints it, `--post` sends it now.
- Memory: a Garufile with `memory: true` gets a notebook at `.garu/memory/<agent>.md` (`kernel/src/memory.ts`:
  one `- YYYY-MM-DD · note` per line, 40 notes of 240 chars at most; a hand-typed `- note` line counts too).
  Shown to the model in the system prompt; kept through the built-ins `garu.remember` / `garu.forget`
  (policed, counted as writes). The owner reads and edits it on the agent's page
  (`GET/POST /api/agents/<agent>/memory`, `POST …/memory/forget`). Bea and Tomay have one, both editions.
- On macOS a run holds the Mac out of idle sleep while it works (`kernel/src/awake.ts`, caffeinate), and a
  local server that signs in gets its access token renewed mid-run when it's about to run out (`bus.ts`).
- UI (redesigned 2026-12-23, "the faces run the show"): a deep blue-black ground, one violet accent (`--color-accent`, white text
  on it via `--color-accent-fg`) for what you press, and the agents' own colors for everything that is theirs; allow, ask and
  block keep green, amber and red. Dark and light themes: every color is a token in `app.css` (the light theme flips them under
  `[data-theme="light"]`), never a hex in a component. Agent colors come from `packages/ui/src/lib/colors.ts` (KIND_COLOR) and
  are used everywhere an agent is colored (its name in a row, its hero). The desktop sidebar is a 92px rail: pages as icons, then
  the agents as faces (hover grows one and pops its card: state, job, Approve or Run now, Open), a plus for a new agent. Home (2026-12-28) is the ask first,
  then "Tell an agent" (a row of faces and a box: `api.send`, then the agent's page), then Today: the day as a track
  (`DayTrack.svelte`: every run at its hour as the agent's face, a heartbeat's repeats as beads, what fires later today as a
  hollow face, now as a violet line; hover for one sentence, press for the run) over the feed of every run since midnight
  (`GET /api/runs?since=`, `foldRuns` in `lib/runs.ts` folds a heartbeat's same quiet result into one row, `headline` in
  `lib/text.ts` makes one sentence of a result), and a right column: the week as bars you can point at (a day's numbers
  under them, press for `#/runs?day=`), the spend against the budget, coming up, Garu's health as one green line unless
  something wants you. A Garu with no agents opens on five faces and New agent. The release strip sits last, folded. Inbox and Runs share the
  row shape (`.row`), statuses are soft tags (`.tag-ok/ask/bad/accent`), cards lift (`.lift`). The jump box opens from a
  search field too (`lib/palette.svelte.ts`). Every sentence a person reads goes through `t("English sentence", vars)` from
  `lib/i18n.svelte.ts`, with the English as the key; the Spanish is in `lib/i18n/es.ts`, and
  `i18n.test.ts` fails on a sentence without Spanish, a stale entry or a lost placeholder. Keys are
  double-quoted literals, whole sentences, one key per plural form; agent names, tool ids, paths and
  commands are never wrapped. The terminal has the same layer (`packages/cli/src/i18n.ts`, language from
  `GARU_LANG` / `LANG`, Spanish in `cli/src/i18n/es.ts`, same test), and the reading material ships a Spanish
  twin beside each English file (`README.es.md`, `docs/*.es.md`, `docs/index.es.html`) with a link at the
  top of both. Times are human (`humanTime`, `clock`,
  `until` in `lib/format.ts`): never ISO strings, never UTC, and no seconds in the UI, with one exception:
  the run timeline is the log of one run, so its exact stamps and `ok · 340ms` stay. `until()` already
  returns "in 25 min", so never write "in {until(...)}". Monospace is for code, ids and paths only.
  No CLI commands or shell flags on phone screens; say "needs setup on your computer" and keep the
  commands under Settings → Advanced on the desktop.
- Edited approvals: `inbox.decide(id, true, by, note, args)` keeps the owner's arguments on the decision; the bus (`afterAsk`)
  records `approval.resolved.edited`, runs the policy on the edited args (a block still blocks) and sends them; a parked run's
  answers carry them too. `POST …/approve {args}` takes them, never with `for`. The card's Edit covers email, post, note and ask shapes.
- Review cards name the thing ("wants to post a message", "an email", the file name) with the tool id
  as a small tag beside it, never "wants to post post_message". Long mono labels (grants, paths) must
  wrap: the Inbox has to fit a 240 pt-wide phone (large display zoom) without sideways scroll.
- Phone-side preferences live in `lib/prefs.svelte.ts` (localStorage), not on the server.
- The agent page on a phone held sideways (450px tall or less): the header is one row, the box stays one line and the thread may
  close up until the box has the keyboard; then the page sets `html.typing` and both phone bars fold away (`app.css`) so the
  thread gets the height. Never shrink Tailwind's `--spacing` to tighten a layout: every `w-11`/`h-11` is built from it.
- Builds and the page: `vite.config.ts` writes the build stamp into `index.html` (`<meta name="garu-build">`),
  the live stream's hello carries the stamp of the page the server serves, and a browser page with another
  stamp reloads itself (`api.svelte.ts`). The service worker is network-first and hands out the last good
  copy while the server restarts, which is how a page could go stale; it also drops earlier builds' assets, and retries a fetch
  a few times (`fetchPatiently`) so a script asked for during the restart does not fail.
  The app ships its own page and never reloads over it.
- Commit messages: a short title, then a plain paragraph on what changed and why. Written as
  Humberto would write them; match the style in `git log` (e.g. "review card: … ; …").

## Status (2026-12-15)

Built and running: kernel, CLI, control room (with everything an owner does from the page: a new agent, its job,
its rules and a call to try, retire, backups, the month's budget, sign in again), Android app (debug and the
signed Play build 7), iPhone app in the Simulator, login service with catch-up, the Google agents, Nudge, the
public demos, brand, Owner's Guide, launch video v10, Spanish end to end. Both audits are done (`docs/audit-2026-10-12.md`,
`docs/audit-2026-10-27.md`), including their last two decisions: the v6 videos and the WAV left the
tree, and the iPhone pairs by scanning a `garu://pair` code with its own camera (the pairing panel's
"Code is for" switch; `docs/ios.md`). No Apple developer account yet, so the iPhone app stays in the
Simulator; the launch is Android only. On 2026-10-27 Tailscale was found stopped on the Mac, which takes both demos and the phone offline:
check its menu-bar icon before the Play application and before posting.

Play: build 4 is on the closed-testing track "Alpha" since 2026-10-15 with the Spanish listing and
Spanish screenshots; the opt-in link is https://play.google.com/apps/testing/io.github.humbertovillanueva.garu;
twelve family testers have been opted in since 2026-10-16. The first production application (2026-10-31)
was answered on 2026-11-01: "more testing required", testers not engaged, no feedback-and-update cycle. The
clock restarted that day: keep at least twelve testers opted in without a gap, and "Apply for production"
opens again on **2026-11-15**. Until then: collect one piece of feedback per tester (WhatsApp), ship build 7 (versionCode 7, prepared 2026-12-21; builds 5 and 6 never went up)
to the closed track with a change that came from it, and rewrite the answers with what really happened.
The verdict, the plan and the answers as sent are in `docs/launch/play-store.md` ("Applying for
production"). Also due, by 2027-02-01: declare non-trader status in the Play Console (Manage account →
About you); the app earns nothing. The upload key is `~/garu-upload.jks` (`docs/android.md`). After
approval: promote to production, then the launch posts in `docs/launch/` (drafts; "A Policy Kernel, Not a
Prompt" is already on dev.to; the LinkedIn post can go before the app, it's in `docs/launch/linkedin.md`). Roadmap after that: push notifications
via a relay, hosted Garu, a registry anyone can publish to (`garu install <name>` reads Garu's own catalog since 2026-12-07), iPhone on a real device and TestFlight, two-way Slack.

Weekly chore: the Google OAuth app stays in Testing (`docs/google.md` says why), so the three Google
sign-ins (Tomay's calendar and Gmail, Bea's Gmail) die every seven days; the home screen warns from
day six, the phone gets one push per sign-in on day six (`checkSignIns` in the sweeper; the ones pinged are
kept in `.garu/signin-pings.json`, keyed by agent/server@signedInAt, so a renewal starts a new cycle), and
"Sign in again" on the agent's page renews one from the control room (`POST /api/agents/<agent>/signin` runs
`startSignIn` in `kernel/src/signin.ts`, the same loopback flow as `garu auth`, and hands the page the address to open
in a tab; one at a time, since the callback port is fixed); `garu auth <Garufile> <server>` does the same from a terminal;
`garu doctor` says each one's age. Last renewed Monday 2026-11-30, from the page with the button (its first real use). One after another, never two at once.

His Mac is a laptop that sleeps after a minute idle, on power too, and spends nights on battery
napping every quarter hour; runs that fire in a nap are late or cut off, and catch-up, the awake hold
and the read-only retry are the seatbelts. A nap mid-run is recorded (`host.slept`, from `watchSleep` in
`kernel/src/awake.ts`: a timer that fires late knows the machine slept) and the run timeline shows it. He declined changing the setting; don't re-ask.

## The App Store

Next after Play, started 2026-11-01: Humberto enrolls in the Apple Developer Program himself ($99); the
listing, the review notes, the screenshots (`docs/launch/app-store/`) and the steps are in `docs/launch/app-store.md`.

## The public demo

Two more Garus, `~/garu-demo` (English) and `~/garu-demo-es` (Spanish), run `garu ui --demo` as their
own login services behind Tailscale Funnel; the app's "Try the demo" button picks one via `docs/demo.json`. How it
runs and how to reset or move it: `docs/demo.md`.

## The Google agents

Tomay ("Your day") and Bea (inbox sorter) run on Gmail and Google Calendar through `packages/mcp-google`,
since 2026-10-10. What they do, the rules learned on real mail, and the setup: `docs/agents-plan.md`.

## Launch video

v11 (`docs/video/garu-v11-9x16.mp4`, `garu-v11-16x9.mp4`, 2026-12-23) is v10 in the new look (same cut, same score); v10 (2026-11-17) opens on a night of notifications
that turn into "?" under the question, moves throughout (faces fly in, sparks, a push on every cut), the
owner edits Bea's draft before approving it, the proof names OpenAI, and the score is piano and strings
(`tools/score.py`; Humberto picked it from five candidates). Beside it a 15-second cut (`garu-v11-15s-9x16.mp4`),
two posters and two web encodes (`garu-v11-16x9-web.mp4`, and `garu-v11-9x16-web.mp4` for a phone held
upright) that the site plays. Only the web encodes and the two posters are tracked; the full renders, the 15-second cut, v10 and earlier and `score.wav` stay on this
Mac, gitignored, and the README links the site's copy. Remotion's own ffmpeg (`node_modules/@remotion/compositor-darwin-arm64`)
only runs from its folder; there is no other ffmpeg on this Mac. Source, commands,
scenes and rules: `docs/video/remotion/README.md`.
Garu's own facts on screen are real; sample meetings and emails are made up (example.com).
