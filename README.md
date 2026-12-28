*En español: [README.es.md](README.es.md)*

<p align="center">
  <img src="docs/demo.gif" alt="Bea, an inbox agent, and her rules in plain words: reading and filing mail are allowed, she can't send email at all, and drafting a reply asks first. The draft-a-reply rule grows into an approval card for a reply to Lena; one tap approves it and it's saved in Drafts, not sent." width="900">
</p>
<p align="center"><sub>From the <a href="https://garuagents.com/video/garu-v11-16x9-web.mp4">45-second launch video</a>: Bea's real rules, a draft that waits for your tap, saved and never sent. The control room's surfaces rebuilt for video; the email is an example.</sub></p>

<p align="center"><img src="docs/brand/logo.png" alt="Garu" width="180"></p>

<p align="center"><strong>Always-on agents you can actually trust.</strong><br>
Any model. Any MCP tool. Every action through a policy you wrote, recorded, capped, and sandboxed.</p>

<p align="center">
  <a href="https://garuagents.com/">Website</a> ·
  <a href="docs/why.md">Why Garu</a> ·
  <a href="#try-it-in-five-minutes-free">Quickstart</a> ·
  <a href="#how-it-works">How it works</a> ·
  <a href="#the-garufile">Garufile</a> ·
  <a href="#approvals-that-get-smarter">Approvals</a> ·
  <a href="#where-garu-fits">Where Garu fits</a> ·
  <a href="#status-and-roadmap">Roadmap</a>
</p>

---

OpenAI shipped Dots and Meta shipped Muse: agents that run all day on a computer of their own and act for you. Both are closed, tied to one vendor, and unavailable in much of the world. Garu is the open version, built around the part they treat as an afterthought: **control**.

- **Agents that run 24/7.** A cron trigger in a small YAML file and `garu ui --up` keeps the agent alive. One run at a time, every fire logged, clean shutdown.
- **A policy kernel in front of every tool.** `allow`, `ask`, or `block`, by tool name *and* by argument. Tools that can never pass policy are never shown to the model.
- **An inbox, not a firehose.** When a rule says `ask`, the run pauses. You see the email as an email, the file as a file. Approve once, approve for 24 hours, or decline. Silence is a deny.
- **Policy that learns, with you in control.** Approve the same thing three times and Garu proposes the exact rule, scoped to what you actually approved, and writes it into your file when you say so.
- **A flight recorder.** Every model turn, tool call, decision and approval in an append-only log. Replay any run as a timeline.
- **A budget cap.** Cost is estimated from real token counts; a run stops the moment it would cross `maxCostUsd`. `maxRunsPerDay` caps how many times a day the agent runs at all, whoever rings its door.
- **A sandbox.** Each tool server in its own Docker container: no network, read-only root, only the agent's workspace mounted, destroyed after the run.
- **Any model.** Gemini (free tier), Claude, or local models through Ollama at $0. Switch by changing one line.
- **Talk to your agents.** Each agent has a thread. Ask it a question, give it work, or just read what it did while you were away.

## Try it in five minutes (free)

You need Node 22+ and a free Gemini key from [aistudio.google.com](https://aistudio.google.com) (no card).

```sh
git clone https://github.com/humbertovillanueva/garu && cd garu
npm install && npm run build
printf 'GEMINI_API_KEY=your-key\nGARU_USER=YourName\n' > .env

npm run garu -- ui --up --as YourName       # control room at http://localhost:4000
```

Open the control room, click **pip** in the sidebar, and press **Run now**. It reads `examples/pip/workspace/notes.md`, pauses to ask before writing a summary, and you approve from the browser. Then type a message to it.

Prefer the terminal?

```sh
npm run garu -- validate examples/pip/Garufile.yaml
npm run garu -- run      examples/pip/Garufile.yaml   # approve the write when asked
npm run garu -- log      pip                          # replay the flight recorder
```

**Fully local, $0:** install [Ollama](https://ollama.com), `ollama pull qwen3:8b`, then `npm run garu -- run examples/nook/Garufile.yaml`.

**Your own agent:** `npm run garu -- new` asks what it should do, when, which model, which folder and which hosts, and writes `agents/<name>/Garufile.yaml` with a policy that starts closed — only the tools you named, writes ask first, everything else blocked. Then **Run now** in the control room.

**Sandboxed:** with Docker running, `npm run garu -- sandbox build` once, then `npm run garu -- run examples/vault/Garufile.yaml`.

**Your day and your inbox:** the two agents in `agents/` work on Gmail and Google Calendar. Tomay reads your calendar every weekday at 7 and writes a prep note for each meeting; Bea files the last day's mail under four labels at 8 and drafts replies that wait for you. They need a free Google Cloud project once: [docs/google.md](docs/google.md) walks through it in about fifteen minutes.

## How it works

```
 you ──▶ control room / CLI ──▶ agent loop ──▶ model (Gemini · Claude · Ollama)
                                     │
                                     ▼
                              policy kernel  ──▶ allow ─▶ MCP tool server (optionally in Docker)
                                     │           ask   ─▶ inbox ─▶ you (browser · CLI · phone push)
                                     │           block ─▶ never executed
                                     ▼
                              flight recorder (.garu/runs/<agent>/<run>.jsonl)
```

An agent only ever touches the world through the [Model Context Protocol](https://modelcontextprotocol.io). The policy kernel sits between the model and every MCP server. The flight recorder sees everything the kernel sees. The control room is a view over those files; so is `garu log`. There is no database.

<p align="center"><img src="docs/screenshots/run.png" alt="A run replayed as a timeline: each model turn, each tool call with its policy decision and result" width="900"></p>

## The Garufile

One file describes an agent: who it is, what it may touch, when it wakes up, and how much it may spend. Every key, with its type, its default and its line, is in [docs/garufile.md](docs/garufile.md), written from the schema itself. This is a real one from this repo, a little trimmed: the agent that sorts the author's inbox every weekday morning.

```yaml
name: bea
description: Sorts what arrived overnight into four labels and drafts replies to what needs one. Never sends.
persona: { kind: bee, tagline: "Sorts the inbox so you don't have to." }
model: gemini/gemini-3.5-flash-lite

triggers:
  - cron: "0 8 * * 1-5"           # weekdays at 8:00, in your local time

budget:
  maxCostUsd: 0.05                # per run; the run stops if it would cross this
  maxRunsPerDay: 8                # a day, whatever starts it; the ninth waits for tomorrow

tools:
  - name: gmail                   # Garu's own Gmail server: no send or delete tool exists
    command: node
    args: ["packages/mcp-google/dist/index.js", "gmail"]
    auth: oauth                   # Garu signs in once (garu auth) and hands it a one-hour token
    oauth:
      issuer: https://accounts.google.com
      clientId: ${GOOGLE_CLIENT_ID}
      clientSecret: ${GOOGLE_CLIENT_SECRET}
      scopes: [https://www.googleapis.com/auth/gmail.modify]
      authorizationParams: { access_type: offline, prompt: consent }

policy:
  - tool: "gmail.search_threads"  # reading: always fine
    action: allow
  - tool: "gmail.get_thread"
    action: allow
  - tool: "gmail.label_thread"    # filing: a label comes off in one click, so it doesn't wait
    action: allow
  - tool: "gmail.create_draft"    # rules see arguments: a reply to an address no one reads
    when: { to: { matches: "no-?reply|notifications?|alerts?|newsletter", ignoreCase: true } }
    action: block
    reason: a reply to an automated sender goes nowhere
  - tool: "gmail.create_draft"    # a draft is words in your name: you see each one first
    action: ask
    reason: a draft reply in your name
  - tool: "*"
    action: block

prompt: |
  You are Bea. Sort your owner's inbox from the last day…
```

Its partner, [Tomay](agents/tomay/Garufile.yaml), only reads: calendar and mail are allowed read tools, its one write is today's brief in its own folder (`fs.write_file` with `when: { path: { matches: "briefs/\\d{4}-\\d{2}-\\d{2}\\.md$" } }`), and everything else is blocked, so it never pauses at all.

Rules are evaluated top to bottom; the first match wins; nothing matching means `ask`, never a silent allow. `when` predicates (`eq`, `matches` with `ignoreCase`, `gt`, `in`, …) let you allow a tool for one path or one host and block it everywhere else. `garu validate` lints the file and tells you which rules are unreachable.

Other fields: `sandbox:` (image, network, workspace, memory, cpus), `modelOptions:` (provider knobs, e.g. Ollama `think: false`), `maxTurns:`.

Models: `gemini/…` (a free tier at aistudio.google.com), `anthropic/…`, `ollama/…` (local, $0), and `openai/…` for OpenAI or anything that speaks its API: Groq, OpenRouter, Mistral, LM Studio, with `OPENAI_BASE_URL` in `.env` pointing at it. Garu has no price table for `openai/` models, so they run unpriced unless the Garufile's `budget.pricing` says what they cost.

### Remote tool servers

A tool server can be a URL instead of a command. Garu speaks MCP's Streamable HTTP transport, so any hosted server works: GitHub's, Linear's, Notion's, your own. API keys come from `.env`; servers that want a login use OAuth, which you do once in a browser with `garu auth`.

```yaml
tools:
  - name: github
    url: https://api.githubcopilot.com/mcp/
    headers: { Authorization: "Bearer ${GITHUB_TOKEN}" }   # a fine-grained PAT, kept in .env
  - name: linear
    url: https://mcp.linear.app/mcp
    auth: oauth                                             # garu auth agents/x/Garufile.yaml linear

policy:
  - tool: "github.get_me"
    action: allow
  - tool: "github.get_file_contents"
    action: allow
  - tool: "github.create_issue"
    action: ask
  - tool: "*"
    action: block        # GitHub's server offers 46 tools; the model only ever sees these three
```

Some servers don't hand out an OAuth client of their own; Google's Workspace MCP servers (in a developer preview for now) want yours, from a Google Cloud project. Name it under `oauth:`, with the id and secret in `.env`, the exact scopes to ask for (otherwise a server may offer, and you may grant, far more than the agent needs), and any extra sign-in parameters:

```yaml
  - name: calendar
    url: https://calendarmcp.googleapis.com/mcp/v1
    auth: oauth
    oauth:
      clientId: ${GOOGLE_CLIENT_ID}
      clientSecret: ${GOOGLE_CLIENT_SECRET}
      scopes: [https://www.googleapis.com/auth/calendar.events.readonly]
      authorizationParams: { access_type: offline, prompt: consent }   # so runs can refresh without you
```

Tokens live in `.garu/auth/` (gitignored), one file per server URL, refreshed automatically; an unattended run that would need a browser stops with the exact `garu auth` command to run instead. Remote servers run on someone else's machine, so the sandbox block doesn't apply to them — the policy is the whole boundary, which is why `block` by default matters.

### Signing in for a local server

A local server can sign in too: give it `auth: oauth` and an `oauth:` block that names who to sign in with (`issuer:`), as Bea's Gmail server does above. `garu auth` does the sign-in once; Garu keeps the tokens and starts the server with a one-hour access token in its environment, so the server never holds the client secret or the refresh token. Local sign-ins are filed by issuer and permissions, so an agent that asks for read-only Gmail never shares a token with one that can write.

<p align="center"><img src="docs/screenshots/agent.png" alt="Tomay's page: what it does, its schedule, model, tools and policy, a conversation, and its recent runs" width="900"></p>

### Triggers

A Garufile can have more than one trigger, and three kinds exist:

- `cron: "0 8 * * 1-5"` runs on a schedule, in your local time. A fire missed while the computer slept is caught up once, and one the computer slept through by minutes runs when it wakes, told how late it is. A run the network cut off, or one the model refused as busy through every retry, before it changed anything is not counted and is tried again ten minutes later.
- `manual: true` runs when you press Run now or type `garu run`. Every agent has it.
- `webhook: ask` opens a door on the control room. Anything that can make an HTTP request can start a run through it, with a message the agent reads as its input:

```bash
curl -X POST http://localhost:4000/api/agents/bea/hooks/ask \
  -H "Authorization: Bearer $(cat .garu/ui-token)" -H "Content-Type: application/json" \
  -d '{"message": "Did Lena write about the homepage this week?"}'
```

From the same computer no token is needed. The run shows as `webhook` in the control room, the message
reaches the model as the run's input, and the agent's policy applies exactly as on any other run. A busy
agent answers 409 and the caller tries later; the message is not queued. A hook name is lowercase letters,
digits and dashes.

### Agents asking agents

The door is also how one agent reaches another. An agent whose policy allows `garu.ask` can put a
question to any agent that has a webhook door, and gets that agent's reply as its tool result:

```yaml
policy:
  - tool: "garu.ask"              # Tomay may ask Bea, and nobody else
    when: { agent: { matches: "^bea$" } }
    action: allow
```

Bea's run is a normal run in her log, with the trigger `asked by tomay` and the question as its input;
she answers with her own tools under her own rules, so Tomay never borrows Bea's Gmail. The tool is
offered only when the run happens on the control room (`garu ui`), where the other agents live. An agent
can't ask itself, a chain stops after two asks in a row, and a busy agent says so instead of queueing.
With `action: ask` instead of `allow`, each question waits for your tap in the inbox first.

### Memory

An agent forgets everything between runs unless you give it a notebook:

```yaml
memory: true
policy:
  - tool: "garu.remember"
    action: allow
  - tool: "garu.forget"
    action: allow
```

The notebook is `.garu/memory/<agent>.md`: one short note per line, with the day it was written. The
model is shown it at the start of every run and keeps it with two built-in tools, `garu.remember` and
`garu.forget`, which go through the policy like any other call (with `ask`, each note waits for your
tap). Forty notes at most, so it stays a notebook, not a database. You read and edit it on the agent's
page, or in any text editor. Bea uses hers for senders to always file one way and for what your notes on
her drafts taught her; Tomay for who matters and what you told him to always do.

## Approvals that get smarter

The complaint practitioners make about always-on agents is that *their* throughput becomes the bottleneck: the agent works all night and you spend the morning clicking Approve. Garu treats approval as the product, not a dialog box.

1. **`ask` pauses the run** and the request appears in the inbox as what it is: an email with To/Subject/Body, a file with its path and content, a command. The agent is told it's waiting; nothing else happens.
2. **Approve · Edit · Approve for 24h · Decline.** **Edit** opens a draft's subject and body, a message or a note right on the card; "Approve as edited" sends your version to the agent's tool, the log says "approved by you, with your edits", and a rule that would block the edited version still does. On a desktop, `j` and `k` move between the cards, `a` approves, `d` declines; on the phone, swipe a card right to approve and left to decline, and the app's icon shows how many asks wait. "For 24h" creates a *grant*: this agent, this tool, this exact path/url/recipient, until tomorrow. Later identical asks are answered by the grant and logged as `approved by grant …`. `garu grants` lists and revokes them. **Decline can carry a note** ("wrong repo — use humbertovillanueva/garu"): the agent reads it before its next step, so a decline corrects the run instead of just stopping one call. Same from the terminal: `garu deny <id> --note "…"`.
3. **Learned rules.** Approve the same agent + tool three times with no declines and Garu proposes the narrowest rule that covers your approvals: one exact value, a common directory, or the whole tool. **Add to Garufile** inserts it above the current `ask` rule and keeps your comments. **Not now** hides it.
4. **Unanswered requests expire as a deny** (a day by default; `--ask-timeout 30m` for the old half hour). Silence never means yes. The run doesn't sit there meanwhile: after two minutes it **parks**, writing its state beside its log and letting the computer and its tool servers go, and the moment you answer it picks up at that very call, in the same log, even days later or after a restart.
5. **Phone:** `GARU_NOTIFY_URL=https://ntfy.sh/<your-topic>` in `.env` (or `--notify`) pushes each request to the free [ntfy](https://ntfy.sh) app, once more an hour before it expires, saying when it becomes a deny, and a day before a Google sign-in dies.

<p align="center"><img src="docs/screenshots/inbox.png" alt="The inbox: pending approvals, a learned-rule suggestion, and temporary grants" width="900"></p>

### Why it did that

A run that looks odd shouldn't need its log read line by line. The run's page answers first, from the log and nothing else: which calls went through on their own and under which rule, which asked you and how that went (approved, declined with your note, expired, covered by a grant), which the policy blocked, which tools the model never saw because no rule could allow them, and what stopped it early (the model busy, the network gone, a cap, a block). The same answer in the terminal: `garu why <agent> [run]`. The agent's history says under each run when it asked you and what it was refused, so the runs worth opening stand out.

The run's header keeps an honest clock: "took 1 h 10 min, 59 min of it with the computer asleep · parked 8 h for your answer", and "started 33 min late" when the computer slept through the schedule's minute, so what the agent did and what the machine did stay apart.

The agents are there, too: each face moves its own way (the bee hovers, the turtle plods, the fox breathes, the rabbit hops), an agent at work breathes with a ring circling it, and one waiting on you knocks. Each agent's page has two openers above its message box, from its own job, and on the desktop you change its schedule, its caps, its notebook and its rules right there; the Garufile keeps your comments. Settings has "Check this computer", `garu doctor` on a button.

Since then the page took over the rest. "New agent" asks what `garu new` asks (what it should do, a face, when, which model, what it may touch, the caps) and writes the Garufile with its closed policy; "Change what it does" opens the description and the prompt; "Retire" moves an agent aside with its runs kept; "Try a call" says what the rules would do with a tool and arguments and which rule decides, and a rule that can never win (one under a broader rule, or naming a server the file doesn't have) says so in the editor and in `garu doctor`. From day six a Google sign-in renews with a button, Google opening in a tab and coming back on its own. Settings makes a backup of `.garu` on the spot and lists the newest with a download; the Cost page shows the month against `GARU_MONTHLY_BUDGET_USD` and hands the month's runs out as a spreadsheet. The phone hears more than asks: a run that stopped on its own, once a day per agent with the reason and a link; 80% and 100% of the month's budget; a sign-in about to end. And after six hours away, Home opens with what happened meanwhile: the runs that stopped and the asks that expired. Routines came next: on an agent's page, on the computer or the phone, "New routine" takes something to tell it and a time, once or on a schedule, and keeps it apart from the Garufile; it shows under Home's "Coming up", runs through the agent's rules like any run, and a one-off goes away once it ran.

<p align="center"><img src="docs/screenshots/new-agent.png" alt="The New agent page: what it should do, twelve faces to pick from, a name, when it runs, which model, what it may touch, the caps and a notebook" width="900"></p>

<p align="center"><img src="docs/screenshots/why.png" alt="A run's page: the header says it took a few seconds, 40 minutes of it with the computer asleep, and parked 3 hours for your answer; below, why it did that: eight calls went through on their own, one asked and was approved, one was blocked" width="900"></p>

## Commands

| Command | What it does |
|---|---|
| `garu demo` | A control room full of made-up runs and a waiting ask, in a temporary folder, no key needed: look around before you make an agent. `--lang es` for the Spanish one. |
| `garu new [name]` | Make your own agent: a few questions, then a Garufile with a closed policy; the first question offers one of Garu's own agents instead. Flags for scripting (`--task`, `--when`, `--web`, `--fs`, `--memory`, `--runs-per-day`, `-y`). |
| `garu ui [--up] [--as Name] [--notify URL]` | Control room at localhost:4000. `--up` also runs every cron schedule found under the current folder. |
| `garu service install` · `status` · `logs` · `restart` · `uninstall` | Run `garu ui --up` for this folder as a login service (launchd on macOS, systemd on Linux), so a reboot doesn't take your agents down. A schedule missed while the machine was asleep or off is run once when it comes back. `restart` after a build or a schedule change. |
| `garu run <Garufile> [-i note]` | Run an agent once, approving in the terminal. |
| `garu up <Garufiles…>` | Run schedules without the UI; `--on-ask inbox\|deny\|allow\|terminal`. |
| `garu inbox` · `garu approve <id> [--for 24h]` · `garu deny <id>` | The inbox from the terminal. |
| `garu grants [list\|revoke <id>]` | Temporary allows. |
| `garu log [agent] [run]` | Replay a flight recorder. |
| `garu why <agent> [run]` | Why a run did what it did: what went through, what asked you, what was blocked, what stopped it. |
| `garu try <agent> <server.tool> [json]` | What the agent's rules would do with that call, which rule decides and why, without a run; and any rule in the file that can never win. |
| `garu weekly [--post]` | The week in numbers, per agent: runs, how they ended, what asked you, what it cost, notes remembered. With `GARU_WEEKLY_WEBHOOK_URL` in `.env`, the control room posts it to that channel every Sunday at six; `--post` sends it now. |
| `garu prune [--keep 90d] [--yes]` | Say which run logs, settled inbox requests and chat messages are older than the window, and delete them with `--yes`. `--prune 90d` on `garu ui` or `service install` does it once a day; a parked run is never touched. Without it, every run is kept forever. |
| `garu status` | Home for the terminal: every agent with what it's doing, when it runs next, how its last run went, and what's waiting on you. |
| `garu backup [file]` · `garu restore <file> [--yes]` | Everything under `.garu` in one file (runs, inbox, grants, notebooks, sign-ins, the token), and the way back for the day the laptop is replaced. A restore moves the old `.garu` aside, never deletes it. |
| `garu doctor` | Check the computer in one go: Node, the keys in `.env`, every Garufile, each sign-in and its age, the login service, Tailscale, what's waiting on you. A cross means something to fix, and the command says what. |
| `garu routine list \| add \| pause \| resume \| remove` | Routines: a scheduled message to an agent, once at a time (`--at`) or repeating (`--cron`), made without touching its Garufile. The page and the phone make them too ("New routine" on the agent's page); they fire while the schedules run, with a cron's catch-up, as `routine:<id>` runs. |
| `garu replay <agent> [run]` | A past run through today's rules: which of its calls would go another way now (asked you then, would go through now) and under which rule. Nothing runs. The run page shows the same under "With today's rules". |
| `garu install [source]` | Bring an agent by name from the catalog (`garu install rook`; no name lists it), from an https URL, `github:owner/repo/path/Garufile.yaml` or a file: it shows what the agent runs on your computer, what it may do in plain words, what it needs in `.env` and any rule that never wins, asks, then writes it under `agents/`. `--from` points at another catalog, `--name` renames it, `--yes` skips the question. The file remembers where it came from, and `garu install --update` brings the newer one after showing what changes. |
| `garu catalog [file]` | Every agent under this folder as JSON (`--repo owner/name` or `--base <url>` says where the files live), so `garu install <name> --from <url>` finds them; `--lang es` takes the `Garufile.es.yaml` editions. Garu's own are [docs/agents.json](docs/agents.json) and [docs/agents.es.json](docs/agents.es.json), picked by the language. |
| `garu validate <Garufile>` | Lint policy, cron, budget, sandbox. |
| `garu schema [file]` · `--markdown <file>` | The Garufile as a JSON Schema, for an editor that validates and completes YAML. The site serves it at [garuagents.com/garufile.schema.json](https://garuagents.com/garufile.schema.json); a Garufile points at it with `# yaml-language-server: $schema=…` on its first line, as the shipped ones do. `--markdown` writes the reference page instead: every key, its type, its default and its line, [docs/garufile.md](docs/garufile.md). |
| `garu auth <Garufile> <server>` | Sign in to a remote tool server once, in your browser. `--forget` removes it. |
| `garu sandbox build` | Build the default Docker image for tool servers. |

## Sharing an agent

An agent is one file, so sharing one is giving someone its address. `garu share <agent>` writes a README beside the Garufile (what it does, what it may do in plain words, what it needs, the install line); the other person runs `garu install github:you/repo/agents/<name>/Garufile.yaml`, reads what it would run on their computer and what it may do, says yes, and it lands under their `agents/`. Every agent and example in this repo has that README beside it, and `garu install rook` (or "New agent" in the control room, under "Or bring one that exists") brings one of them by name from [the catalog](docs/agents.json).

## Where Garu fits

Be clear about what this is and isn't. Dots and Muse are polished consumer products with thousands of integrations, running on their makers' clouds with their makers' models. OpenDots is a friendly open-source coworker that lives in Slack and voice calls. open-multi-agent is a serious framework for orchestrating teams of agents inside a company, with audit trails to match.

Garu is the layer underneath all of that: *systemd for your agents*. It runs on your laptop or your server, with any model including local ones, and its whole design is about one question: **can I let this thing run unattended with write access to something I care about?** Per-argument policy, rules learned from your own approvals, a cost cap on every run, a sandbox with the network off by default, and a flight recorder that misses nothing. If that's the question you're asking, this is the runtime for it.

## Status and roadmap

Garu is three weeks old and already runs the author's own agents every day. Expect sharp edges. What's next, in order:

1. **A registry:** `garu install <name>` already reads Garu's own catalog; next, one anyone can publish to and fork from.
2. **Hosted Garu:** agents that keep running when your laptop is closed, tap-to-approve from anywhere, EU-friendly by default.
3. Delegation between agents over A2A; transparent, editable memory.

Done since the first commit: Gmail and Google Calendar through Garu's own server, with sign-in for local servers; remote MCP servers (Streamable HTTP + OAuth), the phone app over Tailscale with a sign-in token ([docs/phone.md](docs/phone.md)), the control room as a native app for Android and iPhone ([docs/android.md](docs/android.md), [docs/ios.md](docs/ios.md)), `garu new`, personas, decline-with-a-note; then a notebook per agent, a cap on runs a day, asks that wait a day while the run parks, "Why it did that" on every run and in `garu why`, an honest clock (asleep, parked, started late), the Sunday note, pruning, `garu doctor` and `garu status`, and a notice when Tailscale stops serving the phone; then a new agent, its job, its retirement, a call to try and backups from the page, a Google sign-in renewed with a button, pushes for a run that stopped and for the month's budget, "while you were away" on Home, and rules that never win named in the editor and by `garu try`.

The Android app is in closed testing on Google Play since 2026-10-15 with twelve testers; the second application for production goes in after 2026-11-15, with the testers' replies and the build that came from them. The iPhone app runs in the Simulator and waits for an Apple developer account.

## Layout

```
packages/kernel     Garufile schema · policy engine · flight recorder · MCP bus · agent loop · scheduler · inbox · grants · suggestions · sandbox · providers
packages/cli        the garu command
packages/ui         the control room (Svelte 5 + Tailwind 4)
packages/app        the control room as a native Android and iPhone app (Capacitor), pairs with a running garu ui
packages/mcp-fetch  a tiny MCP server: fetch_json / fetch_text (GET, open web only) + post_message to one webhook
packages/mcp-google Gmail and Calendar MCP server: read, label, draft; no send, no delete
agents/             real agents that run from this repo (bull, tomay, bea, rook, atlas, nudge)
examples/           Garufiles to learn from
docker/sandbox      the default sandbox image
```

## What changed when

[CHANGELOG.md](CHANGELOG.md): every commit's title, by day, newest first, written by `node scripts/changelog.mjs` before a push.

## Contributing

Issues and PRs welcome; [CONTRIBUTING.md](CONTRIBUTING.md) says how a change should come, in a page; [SECURITY.md](SECURITY.md) says what the design counts on and how to report something. Run `npm run typecheck && npm test` before opening one. The flight recorder format and the Garufile schema are the two things we try not to break.

## License

Apache-2.0. Built by [Humberto Villanueva](https://humbertovillanueva.dev) in Salt Lake City.
