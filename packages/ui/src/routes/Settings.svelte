<script lang="ts">
  /** What this control room is running on: keys present (never their values), sign-ins, schedules, links. */
  import { api, live, loader, errorText, agentByName } from "../lib/api.svelte";
  import { href } from "../lib/router.svelte";
  import Icon from "../lib/components/Icon.svelte";
  import Pairing from "../lib/components/Pairing.svelte";
  import Skeleton from "../lib/components/Skeleton.svelte";
  import type { Settings } from "../lib/types";
  import { build, forget, isApp, markIntroSeen, server } from "../lib/server.svelte";
  import { prefs, setPref } from "../lib/prefs.svelte";
  import { usd, buildText, humanTime } from "../lib/format";
  import { displayName } from "../lib/text";
  import { latest } from "../lib/whatsnew";
  import { haptic } from "../lib/native";
  import { t, parts } from "../lib/i18n.svelte";
  import { ladder, statusLine, type SetupFacts, type Sentence } from "../lib/setupWords";
  import { ticker } from "../lib/clock.svelte";
  import { build as buildStamp } from "../lib/server.svelte";
  // The two things that can't be undone ask inline, in the page's own style, instead of with the browser's dialog.
  let confirmForget = $state(false);
  function unpair() {
    forget(); location.reload();
  }

  let s = $state<Settings | null>(null);
  // "Make a backup now": .garu in one file, into the backups folder; the list below refreshes with it.
  let backingUp = $state(false);
  let backupNote = $state("");
  async function makeBackup() {
    backingUp = true; backupNote = "";
    try { const r = await api.makeBackup(); if (s) s = { ...s, backups: r.backups }; backupNote = t("Written: {name}", { name: r.name }); haptic("light"); }
    catch (e) { backupNote = errorText(e); }
    finally { backingUp = false; }
  }
  let error = $state<string | null>(null);
  const load = loader();
  $effect(() => { live.tick; load(api.settings(), (v) => { s = v; error = null; }, (m) => (error = m)); });
  const shortRoot = (p: string) => p.replace(/^\/Users\/[^/]+/, "~").replace(/^\/home\/[^/]+/, "~");

  // The page in sentences: the facts the words module reads, from the settings, the live stream and the agents in memory.
  const facts = $derived<SetupFacts | null>(s ? {
    version: s.version, user: s.user, up: s.up, reachable: s.reachable ?? "none", reachLostAt: live.reach?.since ?? null, connected: live.connected, tokenLogin: !s.login.direct && !isApp, app: isApp,
    askTimeoutMin: s.askTimeoutMin, askHoldMin: s.askHoldMin, notify: s.notify, weekly: s.weekly, monthlyBudgetUsd: s.monthlyBudgetUsd, pruneDays: s.pruneDays, backupDays: s.backup?.days ?? null, root: shortRoot(s.root), host: `${s.host}:${s.port}`,
    providers: s.providers, env: s.env, remotes: s.remotes.map((r) => ({ agent: r.agent, server: r.server, auth: r.auth, signedIn: r.signedIn, signedInAt: r.signedInAt })), now: ticker.now,
  } : null);
  /** A moment for the middle of a sentence: humanTime's words with a small first letter ("yesterday 10:42 PM", "Mon 2:00 AM"). */
  const whenWord = (iso: string) => { const w = humanTime(iso); return w.charAt(0).toLowerCase() + w.slice(1); };
  const fmt = $derived({ when: whenWord, build: /· ([0-9a-f]{7,})/.exec(buildStamp)?.[1] ?? buildStamp });
  const rungs = $derived(facts ? ladder(facts, t, fmt) : []);
  const status = $derived<Sentence[]>(facts ? statusLine(facts, rungs, t, fmt) : []);
  // "Setup instructions ›": the one mark for every computer-only instruction, each row's own, none closing another.
  let openCmds = $state<Record<string, boolean>>({});
  const toggleCmd = (id: string) => { openCmds = { ...openCmds, [id]: !openCmds[id] }; };

  /** The doctor's checks, on request; null while hidden. */
  let checks = $state<{ verdict: "ok" | "warn" | "bad"; text: string }[] | null>(null);
  let checking = $state(false);
  async function checkComputer() {
    if (checks !== null) { checks = null; return; }
    checking = true;
    try { checks = (await api.doctor()).checks; } catch (e) { checks = [{ verdict: "bad", text: errorText(e) }]; } finally { checking = false; }
  }
  /** The Sunday note as it stands now; null while hidden. */
  let weekly = $state<string | null>(null);
  async function previewWeekly() {
    if (weekly !== null) { weekly = null; return; }
    try { weekly = (await api.weekly()).text; } catch (e) { weekly = errorText(e); }
  }
</script>

{#snippet sentence(x: Sentence)}{#each x as p, i (i)}{#if p.href}<a href={p.href} title={p.title} class:strong={p.strong}>{p.text}</a>{:else if p.strong}<strong>{p.text}</strong>{:else}{p.text}{/if}{/each}{/snippet}
{#snippet setupDisc(id: string, command: string, sans: boolean | undefined)}
  <button type="button" class="disc tap" aria-expanded={Boolean(openCmds[id])} aria-controls={"cmd-" + id} onclick={() => toggleCmd(id)}><span>{t("Setup instructions")}</span><span class="chev" aria-hidden="true">›</span></button>
{/snippet}
{#snippet setupCmd(id: string, command: string, sans: boolean | undefined)}
  {#if openCmds[id]}<div id={"cmd-" + id} class="cmd" class:sans>{command}</div>{/if}
{/snippet}

<section class="space-y-6">
  <div class="rise">
    <h1 class="title">{t("Settings")}</h1>
    {#if status.length}
      <p class="brief mt-3">{#each status as x, i (i)}{#if i}{" "}{/if}{@render sentence(x)}{/each}</p>
    {:else if error}
      <p class="brief mt-3">{isApp ? t("The details below need your computer.") : t("The details below need the control room.")} <span class="text-mute">{error}</span></p>
    {/if}
  </div>

  {#if rungs.length}
    <div id="needs">
      <h2 class="label mb-2"><Icon name="alert" size={14} />{t("Needs attention")}</h2>
      <div class="panel rise divide-y divide-line text-[14px]">
        {#each rungs as r (r.key)}
          <div class="row-plain px-4 py-3">
            <div class="flex flex-wrap items-start gap-x-4 gap-y-2">
              <div class="min-w-0 flex-1">
                <p>{@render sentence(r.row)}</p>
                {#if r.items}
                  <ul class="mt-2 space-y-1.5">
                    {#each r.items as it (it.agent + it.server)}
                      <li class="flex flex-wrap items-center gap-x-3 gap-y-1"><span class="min-w-[140px] flex-1"><strong>{t("{agent}'s {server}", { agent: displayName(it.agent), server: it.server })}</strong> <span class="text-mute">{it.ended && it.since ? t(", ended {when}", { when: whenWord(new Date(Date.parse(it.since) + 7 * 86_400_000).toISOString()) }).replace(/^, /, "") : it.since ? t("signed in {when}", { when: whenWord(it.since) }) : ""}</span></span>{#if !isApp}<a class="link-accent text-[13.5px]" href={href("agent", it.agent)}>{t("Sign in again")}</a>{/if}</li>
                    {/each}
                  </ul>
                {/if}
                {#if isApp}<p class="mt-1 text-[13px] text-mute">{r.phone}</p>{/if}
                {#if !isApp && r.command}{@render setupCmd(r.key, r.command, r.sans)}{/if}
              </div>
              {#if !isApp}
                <div class="flex-none">
                  {#if r.signIn}<a class="link-accent text-[13.5px]" href={href("agent", r.signIn)}>{t("Sign in again")}</a>
                  {:else if r.command}{@render setupDisc(r.key, r.command, r.sans)}{/if}
                </div>
              {/if}
            </div>
          </div>
        {/each}
      </div>
    </div>
  {/if}

    <!-- Preferences and help render without the computer: a phone paired to an address that no longer answers must
         still be able to change its own, forget it, read Help or report the problem. -->
    <div>
      <h2 class="label mb-2"><Icon name="sliders" size={14} />{t("Preferences")}</h2>
      <div class="panel rise divide-y divide-line text-[14px]">
        <div class="flex flex-wrap items-center gap-3 px-4 py-3">
          <span class="flex-1">{t("Theme")}</span>
          <div class="flex gap-1" role="radiogroup" aria-label={t("Theme")}>
            {#each [["auto", isApp ? t("Phone") : t("System")], ["dark", t("Dark")], ["light", t("Light")]] as const as [value, label] (value)}
              <button class="btn py-1 text-[12.5px]" class:btn-dim={prefs.theme !== value} role="radio" aria-checked={prefs.theme === value} onclick={() => setPref("theme", value)}>{label}</button>
            {/each}
          </div>
        </div>
        <!-- Language names stay in their own language, so a reader can always find theirs. -->
        <div class="flex flex-wrap items-center gap-3 px-4 py-3">
          <span class="flex-1">{t("Language")}</span>
          <div class="flex gap-1" role="radiogroup" aria-label={t("Language")}>
            {#each [["auto", isApp ? t("Phone") : t("System")], ["en", "English"], ["es", "Español"]] as const as [value, label] (value)}
              <button class="btn py-1 text-[12.5px]" class:btn-dim={prefs.language !== value} role="radio" aria-checked={prefs.language === value} onclick={() => setPref("language", value)}>{label}</button>
            {/each}
          </div>
        </div>
        {#if isApp}
          <label class="flex items-center gap-3 px-4 py-3">
            <span class="flex-1">{t("Vibrate on approve, decline and send")}</span>
            <input type="checkbox" class="toggle" checked={prefs.haptics} onchange={(e) => { setPref("haptics", e.currentTarget.checked); void haptic("light"); }} />
          </label>
          <label class="flex items-center gap-3 px-4 py-3">
            <span class="flex-1">{t("Open on the inbox when something is waiting")}</span>
            <input type="checkbox" class="toggle" checked={prefs.landOnInbox} onchange={(e) => setPref("landOnInbox", e.currentTarget.checked)} />
          </label>
          <button class="card-hover w-full px-4 py-3 text-left" onclick={() => { markIntroSeen(false); location.hash = ""; location.reload(); }}>{t("Show the introduction again")}</button>
        {/if}
      </div>
    </div>

    <!-- Device access: on the computer, the pairing code and the actions that sign devices out; on the phone, this phone and forgetting it. -->
    <div>
      <h2 class="label mb-2"><Icon name="phone" size={14} />{t("Device access")}</h2>
      {#if isApp}
        <div class="panel rise text-[14px]">
          <div class="flex items-center gap-2 px-4 py-3"><span class="dot" style="background: {live.connected ? 'var(--color-ok)' : 'var(--color-line-2)'}"></span><span>{live.connected ? t("This phone · paired with your computer · live") : t("This phone · paired with your computer · offline")}</span></div>
          <div class="danger flex flex-wrap items-center gap-3 border-t hairline px-4 py-3">
            <span class="min-w-[160px] flex-1 text-[12px] text-mute">{t("Signs this phone out")}</span>
            <button class="btn btn-bad py-1 text-[13px]" onclick={() => (confirmForget = true)} aria-expanded={confirmForget}>{t("Forget this computer")}</button>
          </div>
          {#if confirmForget}
            <div class="px-4 pb-4 text-[13px]">
              <p class="text-fg-2">{t("Forget this control room? You'll pair again by scanning a code on your computer.")}</p>
              <div class="mt-2 flex flex-wrap gap-2">
                <button class="btn btn-bad" onclick={unpair}>{t("Forget it")}</button>
                <button class="btn" onclick={() => (confirmForget = false)}>{t("Cancel")}</button>
              </div>
            </div>
          {/if}
        </div>
      {:else}
        <Pairing tokenLogin={s ? !s.login.direct : false} />
      {/if}
    </div>

    <div>
      <div class="panel rise divide-y divide-line text-[14px]">
        <a class="card-hover flex items-center gap-3 px-4 py-3" href={href("help")}><span class="text-mute"><Icon name="help" size={18} /></span><span class="flex-1">{t("Help")}</span><span class="text-mute"><Icon name="chevron" size={16} /></span></a>
        <a class="card-hover flex items-center gap-3 px-4 py-3" href={href("about")}><span class="text-mute"><Icon name="info" size={18} /></span><span class="flex-1">{t("About Garu")}</span><span class="text-mute"><Icon name="chevron" size={16} /></span></a>
        <a class="card-hover flex items-center gap-3 px-4 py-3" href={href("report")}><span class="text-mute"><Icon name="flag" size={18} /></span><span class="flex-1">{t("Report a problem")}</span><span class="text-mute"><Icon name="chevron" size={16} /></span></a>
      </div>
    </div>

    <!-- Advanced: the control room's own facts. Open on the desktop, folded on the phone. -->
    {#if !s}
      {#if error}
        <div class="panel p-4 text-[13.5px] text-fg-2"><span style="color: var(--color-ask)">{isApp ? t("The details below need your computer.") : t("The details below need the control room.")}</span> {error}</div>
      {:else}
        <Skeleton rows={2} h={72} />
      {/if}
    {:else}
    <details class="rise" open={!isApp}>
      <summary class="cursor-pointer text-[11px] uppercase tracking-wider text-mute">{t("Advanced")}</summary>
      <div class="mt-2 grid gap-4 lg:grid-cols-2">
        <div class="panel p-5">
          <h3 class="mb-3 flex items-center gap-2 text-[11px] font-normal uppercase tracking-wider text-mute"><Icon name="spark" size={14} /> {t("The control room")}</h3>
          <dl class="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-[13.5px] [&>dd]:min-w-0 [&>dd]:[overflow-wrap:anywhere]">
            <dt class="text-mute">Garu</dt><dd>{t("version {version}", { version: s.version })}</dd>
            <dt class="text-mute">{isApp ? t("This app") : t("This page")}</dt><dd class="text-[12.5px]">{buildText(build)} · <button class="tap underline decoration-mute underline-offset-2 hover:text-fg" onclick={() => { setPref("seenRelease", ""); location.hash = "#/home"; }}>{t("What's new")}</button></dd>
            <dt class="text-mute">{t("Deciding as")}</dt><dd>{s.user}{#if !isApp}<span class="text-mute">&nbsp;· <span class="mono">--as</span> {t("to change")}</span>{/if}</dd>
            <dt class="text-mute">{t("Schedules")}</dt><dd>{s.up ? t("running") : t("off")}{#if !s.up && !isApp}<span class="text-mute">&nbsp;· <span class="mono">npm run garu -- service install</span> {t("runs them at login")}</span>{/if}</dd>
            <dt class="text-mute">{t("Listening on")}</dt><dd class="mono">{s.host}:{s.port}</dd>
            <dt class="text-mute">{t("Unanswered asks")}</dt><dd>{s.askTimeoutMin % 1440 === 0 ? (s.askTimeoutMin === 1440 ? t("denied after a day") : t("denied after {d} days", { d: s.askTimeoutMin / 1440 })) : s.askTimeoutMin % 60 === 0 ? t("denied after {h} h", { h: s.askTimeoutMin / 60 }) : t("denied after {min} min", { min: s.askTimeoutMin })}</dd>
            <dt class="text-mute">{t("While it waits")}</dt><dd>{t("the run parks after {min} min and picks up when you answer", { min: s.askHoldMin })}</dd>
            <dt class="text-mute">{t("Push")}</dt><dd>{s.notify ? t("on (ntfy)") : t("off")}{#if !isApp}<span class="text-mute">&nbsp;· <span class="mono">GARU_NOTIFY_URL</span></span>{/if}</dd>
            <dt class="text-mute">{t("Weekly note")}</dt><dd>{s.weekly ? t("Sundays at 6 PM, to your channel") : t("off")}{#if !isApp}<span class="text-mute">&nbsp;· <span class="mono">GARU_WEEKLY_WEBHOOK_URL</span></span>{/if} · <button class="tap underline decoration-mute underline-offset-2 hover:text-fg" onclick={previewWeekly}>{weekly === null ? t("preview this week's") : t("hide")}</button></dd>
            <dt class="text-mute">{t("Monthly budget")}</dt><dd>{s.monthlyBudgetUsd !== null ? t("{spent} of {budget} so far; the phone hears at 80% and at 100%", { spent: usd(s.monthSpentUsd), budget: usd(s.monthlyBudgetUsd) }) : t("none")}{#if !isApp}<span class="text-mute">&nbsp;· <span class="mono">GARU_MONTHLY_BUDGET_USD</span></span>{/if}</dd>
            <dt class="text-mute">{t("Backups")}</dt><dd>{s.backup ? t("one a day, kept {d} days", { d: s.backup.days }) : t("none")}{#if !isApp}<span class="text-mute">&nbsp;· <span class="mono">--backup</span></span>{/if}
              {#if !live.demo}
                <div class="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12.5px]">
                  <button class="btn py-0.5 text-[12.5px]" disabled={backingUp} onclick={makeBackup}>{backingUp ? t("Packing…") : t("Make a backup now")}</button>
                  {#if backupNote}<span class="text-mute">{backupNote}</span>{/if}
                </div>
                {#if s.backups.length}
                  <ul class="mt-1 space-y-0.5 text-[12.5px] text-mute">
                    {#each s.backups as b (b.name)}<li class="flex flex-wrap gap-x-2"><span>{humanTime(b.at)}</span><span>· {(b.bytes / 1_048_576).toFixed(1)} MB</span>{#if !isApp}<a class="underline decoration-mute underline-offset-2 hover:text-fg" href={"/api/backups/" + b.name} download>{t("Download")}</a>{/if}</li>{/each}
                  </ul>
                {/if}
              {/if}
            </dd>
            <dt class="text-mute">{t("Old runs")}</dt><dd>{s.pruneDays ? t("deleted after {d} days", { d: s.pruneDays }) : t("kept forever")}{#if !isApp}<span class="text-mute">&nbsp;· <span class="mono">--prune</span></span>{/if}</dd>
            <dt class="text-mute">{t("Folder")}</dt><dd class="mono break-all">{shortRoot(s.root)}</dd>
          </dl>
          {#if !isApp && !live.demo}
            <!-- garu doctor, here: Node, the keys, every Garufile, each sign-in's age, the service, Tailscale, what's waiting. -->
            <button class="btn mt-3 py-1 text-[12.5px]" disabled={checking} onclick={checkComputer}>{checks === null ? (checking ? t("Checking…") : t("Check this computer")) : t("Hide the checks")}</button>
            {#if checks}
              <ul class="mt-2 space-y-1 text-[13px]">
                {#each checks as c, i (i)}<li class="flex gap-2"><span class="w-4 flex-none text-center" style="color: {c.verdict === 'ok' ? 'var(--color-ok)' : c.verdict === 'warn' ? 'var(--color-ask)' : 'var(--color-bad)'}">{c.verdict === "ok" ? "✔" : c.verdict === "warn" ? "○" : "✖"}</span><span class="min-w-0 [overflow-wrap:anywhere]">{c.text}</span></li>{/each}
              </ul>
            {/if}
          {/if}
          {#if weekly !== null}
            <!-- The week in numbers, the way the channel will get it on Sunday at six. -->
            <pre class="mt-3 whitespace-pre-wrap rounded-lg border hairline bg-bg/60 px-3 py-2 font-sans text-[13px] text-fg-2">{weekly}</pre>
          {/if}
        </div>

        <div class="panel p-5">
          <h3 class="mb-3 flex items-center gap-2 text-[11px] font-normal uppercase tracking-wider text-mute"><Icon name="key" size={14} /> {t("Models")}</h3>
          <p class="mb-3 text-[13px] text-fg-2">{#if isApp}{t("Keys stay on your computer. Garu only reports whether each is set.")}{:else}{#each parts("Keys live in {file} on the computer. Garu only reports whether each is set.", { file: ".env" }) as p}{#if p.name}<span class="mono">{p.text}</span>{:else}{p.text}{/if}{/each}{/if}</p>
          <ul class="space-y-2 text-[13.5px]">
            <li class="flex items-center gap-2"><span class="dot" style="background: {s.providers.gemini ? 'var(--color-ok)' : 'var(--color-line-2)'}"></span><span class="mono">GEMINI_API_KEY</span><span class="text-mute">{s.providers.gemini ? t("set") : t("not set · free at aistudio.google.com")}</span></li>
            <li class="flex items-center gap-2"><span class="dot" style="background: {s.providers.anthropic ? 'var(--color-ok)' : 'var(--color-line-2)'}"></span><span class="mono">ANTHROPIC_API_KEY</span><span class="text-mute">{s.providers.anthropic ? t("set") : t("not set")}</span></li>
            <li class="flex items-center gap-2"><span class="dot" style="background: {s.providers.openai ? 'var(--color-ok)' : 'var(--color-line-2)'}"></span><span class="mono">OPENAI_API_KEY</span><span class="text-mute">{s.providers.openai ? (s.providers.openaiBase ? t("set · OPENAI_BASE_URL points at {host}", { host: s.providers.openaiBase }) : t("set")) : t("not set · OpenAI, or Groq, OpenRouter, LM Studio with OPENAI_BASE_URL")}</span></li>
            <li class="flex items-center gap-2"><span class="dot" style="background: var(--color-ok)"></span><span class="mono">ollama/*</span><span class="text-mute">{s.providers.ollamaHost ? t("custom OLLAMA_HOST") : t("localhost:11434 · $0, needs Ollama running")}</span></li>
          </ul>
        </div>

        <div class="panel p-5">
          <h3 class="mb-3 flex items-center gap-2 text-[11px] font-normal uppercase tracking-wider text-mute"><Icon name="shield" size={14} /> {t("Variables your agents reference")}</h3>
          {#if s.env.length === 0}
            <p class="text-[13px] text-mute">{#if isApp}{t("None.")}{:else}{#each parts("None. Agents reference secrets as {syntax} in their Garufile and Garu fills them from {file} at run time.", { syntax: "${VAR}", file: ".env" }) as p}{#if p.name}<span class="mono">{p.text}</span>{:else}{p.text}{/if}{/each}{/if}</p>
          {:else}
            <ul class="space-y-2 text-[13.5px]">
              {#each s.env as v (v.name)}
                <li class="flex items-center gap-2"><span class="dot" style="background: {v.set ? 'var(--color-ok)' : 'var(--color-ask)'}"></span><span class="mono">{v.name}</span><span class="text-mute">{v.set ? t("set") : isApp ? t("missing, add it on your computer") : t("missing, add it to .env")}</span></li>
              {/each}
            </ul>
          {/if}
        </div>

        <div class="panel p-5">
          <h3 class="mb-3 flex items-center gap-2 text-[11px] font-normal uppercase tracking-wider text-mute"><Icon name="globe" size={14} /> {t("Tool servers that sign in or connect")}</h3>
          {#if s.remotes.length === 0}
            <p class="text-[13px] text-mute">{#if isApp}{t("None yet.")}{:else}{#each parts("None yet. A tool server can be a {url} instead of a {command}; servers that want a login use {auth} and {cli}.", { url: "url:", command: "command:", auth: "auth: oauth", cli: "npm run garu -- auth" }) as p}{#if p.name}<span class="mono">{p.text}</span>{:else}{p.text}{/if}{/each}{/if}</p>
          {:else}
            <ul class="space-y-2.5 text-[13.5px]">
              {#each s.remotes as r (r.agent + r.server)}
                <!-- A sign-in that Google ended still has its token on disk: the agent's availability, the same fact Home reads, decides the word. -->
                {@const ended = r.auth === "oauth" && agentByName(r.agent)?.availability?.reasons.some((x) => x.kind === "signin" && x.server === r.server)}
                <li>
                  <div class="flex items-center gap-2">
                    <span class="dot" style="background: {r.signedIn === false || ended ? 'var(--color-ask)' : 'var(--color-ok)'}"></span>
                    <a href={href("agent", r.agent)} class="font-medium hover:underline">{r.agent}</a><span class="text-mute" aria-hidden="true">→</span><span class="mono">{r.server}</span>
                    <span class="ml-auto text-[12px]" class:text-mute={!ended} style={ended ? "color: var(--color-ask)" : undefined}>{r.auth === "oauth" ? (ended ? t("sign-in ended") : r.signedIn ? t("signed in") : t("not signed in")) : isApp ? t("key on your computer") : t("headers from .env")}</span>
                  </div>
                  {#if r.local}
                    <div class="ml-4 text-[12px] text-mute">{t("on this computer · signs in with {host}", { host: r.url.replace(/^https?:\/\//, "").replace(/\/$/, "") })}</div>
                  {:else}
                    <div class="mono ml-4 text-[11.5px] text-mute [overflow-wrap:anywhere]">{r.url}</div>
                  {/if}
                  {#if r.signedIn === false && !isApp}<div class="mono ml-4 mt-1 text-[12px] [overflow-wrap:anywhere]" style="color: var(--color-ask)">npm run garu -- auth {r.source} {r.server}</div>{/if}
                </li>
              {/each}
            </ul>
          {/if}
        </div>
      </div>
    </details>
    {/if}
</section>

<style>
  .brief a { text-decoration: underline dotted; text-decoration-color: color-mix(in oklab, var(--color-accent) 55%, transparent); text-underline-offset: 3px; }
  .brief a:hover { text-decoration-style: solid; text-decoration-color: var(--color-accent); color: var(--color-fg); }
  .link-accent { color: color-mix(in oklab, var(--color-accent) 62%, var(--color-fg)); }
  .link-accent:hover { color: var(--color-fg); text-decoration: underline; text-underline-offset: 3px; }
  .disc { display: inline-flex; align-items: center; gap: 4px; min-height: 32px; padding: 0 6px; border-radius: 8px; color: var(--color-mute); font-size: 13.5px; white-space: nowrap; }
  .disc:hover { color: var(--color-fg); background: var(--color-panel-3); }
  .disc .chev { display: inline-block; transition: transform .18s ease; }
  .disc[aria-expanded="true"] .chev { transform: rotate(90deg); }
  .cmd { margin-top: 8px; padding: 8px 10px; border-radius: 8px; background: var(--color-panel-2); font-family: var(--font-mono); font-size: 12.5px; color: var(--color-fg-2); line-height: 1.5; white-space: pre-wrap; overflow-wrap: anywhere; }
  .cmd.sans { font-family: inherit; font-size: 13px; }
  @media (prefers-reduced-motion: reduce) { .disc .chev { transition: none; } }
  .danger { background: color-mix(in oklab, var(--color-bad) 5%, transparent); border-bottom-left-radius: 18px; border-bottom-right-radius: 18px; }
  details > summary { list-style: none; }
  details > summary::-webkit-details-marker { display: none; }
  details > summary::before { content: "▸ " / ""; }
  details[open] > summary::before { content: "▾ "; }
</style>
