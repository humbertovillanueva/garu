# garu

The `garu` command and the control room's server, in one package.

`garu --help` lists the commands; the ones you reach for:

| | |
|---|---|
| `garu new`, `garu validate`, `garu try` | write a Garufile from a few questions, check one, ask what its rules would do with a call |
| `garu run`, `garu up`, `garu ui --up` | one run now, the schedules in a terminal, the control room with the schedules |
| `garu service install` | the control room as a login service (launchd on macOS, systemd on Linux) |
| `garu inbox`, `garu approve`, `garu deny` | the asks, from a terminal |
| `garu status`, `garu doctor`, `garu why`, `garu log` | what the agents are doing, what this computer is missing, why a run did what it did |
| `garu install`, `garu catalog`, `garu share` | bring an agent by name or address, list a folder's agents as a catalog, write the README that travels with one |
| `garu backup`, `garu restore`, `garu prune` | `.garu` in one file and back; old runs out |

`src/index.ts` holds the commands; `src/ui-server.ts` is the control room's API (one file, every route), with
`ui-auth.ts` for the sign-in token and the cookie, `ui-reach.ts` for the Tailscale address the phone uses,
`desktop.ts` for the macOS notification an ask shows. The sweeper in the server checks parked runs, sign-ins
about to end, the month's budget and the Sunday note.

Every sentence the terminal prints goes through `t()` (`src/i18n.ts`); `GARU_LANG=es` (or a Spanish `LANG`)
switches it, and `i18n.test.ts` fails on a sentence without Spanish.

`npm run garu -- <command>` runs it from the repo; `smoke.test.ts` runs the built command once per test run.
