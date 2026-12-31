<script lang="ts">
  /** What this control room is running on: keys present (never their values), sign-ins, schedules, links. */
  import { api, live, loader, errorText, agentByName } from "../lib/api.svelte";
  import { href } from "../lib/router.svelte";
  import Icon from "../lib/components/Icon.svelte";
  import Pairing from "../lib/components/Pairing.svelte";
  import Skeleton from "../lib/components/Skeleton.svelte";
  import type { Settings } from "../lib/types";
  import { forget, isApp, markIntroSeen } from "../lib/server.svelte";
  import { prefs, setPref } from "../lib/prefs.svelte";
  import { humanTime } from "../lib/format";
  import { displayName } from "../lib/text";
  import { haptic } from "../lib/native";
  import { t, parts } from "../lib/i18n.svelte";
  import { ladder, statusLine, factRows, segs, type SetupFacts, type Sentence } from "../lib/setupWords";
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
  const backupsSentence = $derived<Sentence>(s?.backup ? segs(t("Everything in {folder}, packed once a day and kept {days}."), { folder: ".garu", days: t("{d} days", { d: s.backup.days }) }) : []);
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
          <div class="flex flex-wrap gap-1" role="radiogroup" aria-label={t("Theme")}>
            {#each [["auto", isApp ? t("Phone") : t("System")], ["dark", t("Dark")], ["light", t("Light")]] as const as [value, label] (value)}
              <button class="btn py-1 text-[12.5px]" class:btn-dim={prefs.theme !== value} role="radio" aria-checked={prefs.theme === value} onclick={() => setPref("theme", value)}>{label}</button>
            {/each}
          </div>
        </div>
        <!-- Language names stay in their own language, so a reader can always find theirs. -->
        <div class="flex flex-wrap items-center gap-3 px-4 py-3">
          <span class="flex-1">{t("Language")}</span>
          <div class="flex flex-wrap gap-1" role="radiogroup" aria-label={t("Language")}>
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

    <!-- Backups: on both devices, easy to find; restoring is done on the computer. -->
    {#if s && facts}
    <div>
      <h2 class="label mb-2"><Icon name="archive" size={14} />{t("Backups")}</h2>
      <div class="panel rise text-[14px]">
        <div class="flex flex-wrap items-start gap-x-4 gap-y-2 px-4 py-3">
          <div class="min-w-0 flex-1">
            <p>{#if s.backup}{@render sentence(backupsSentence)}{:else}{t("Everything in .garu, packed into one file; none is made on its own.")}{/if}</p>
            {#if !live.demo}
              <div class="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px]">
                <button class="btn py-1 text-[13px]" disabled={backingUp} onclick={makeBackup}>{backingUp ? t("Packing…") : t("Make a backup now")}</button>
                {#if backupNote}<span class="text-mute">{backupNote}</span>{/if}
              </div>
              {#if s.backups.length}
                <ul class="mt-2 space-y-0.5 text-[13px] text-mute">
                  {#each s.backups as b (b.name)}<li class="flex flex-wrap gap-x-2"><span>{humanTime(b.at)}</span><span>· {(b.bytes / 1_048_576).toFixed(1)} MB</span>{#if !isApp}<a class="underline decoration-mute underline-offset-2 hover:text-fg" href={"/api/backups/" + encodeURIComponent(b.name)} download>{t("Download")}</a>{/if}</li>{/each}
                </ul>
              {/if}
            {/if}
            {#if !isApp}{@render setupCmd("backup", "--backup 14d   (service install)\nnpm run garu -- restore <file>   (the old .garu is moved aside)", false)}{/if}
          </div>
          {#if !isApp}<div class="flex-none">{@render setupDisc("backup", "", false)}</div>{/if}
        </div>
        <div class="border-t hairline px-4 py-2.5 text-[12.5px] text-mute">{isApp ? t("Restoring one needs your computer.") : t("Restoring one is done in the terminal; the command is under Setup instructions.")}</div>
      </div>
    </div>

    <!-- Setup instructions: the control room's own facts, each with the command that sets it under a disclosure on the
         desktop; folded on the phone, where nothing here can be changed. -->
    <details class="rise" open={!isApp}>
      <summary class="cursor-pointer"><h2 class="label inline-flex"><span class="chev" aria-hidden="true">›</span><Icon name="wrench" size={14} />{t("Setup instructions")}</h2></summary>
      <p class="mt-1 mb-2 text-[13px] text-mute">{isApp ? t("These are set on your computer. Open Garu there to change them.") : t("Flags of the service or lines in .env. Change one in the terminal, then restart Garu.")}</p>
      <div class="panel divide-y divide-line text-[14px]">
        {#each facts ? factRows(facts, t, fmt) : [] as f (f.id)}
          <div class="px-4 py-3">
            <div class="flex flex-wrap items-start gap-x-4 gap-y-2">
              <div class="min-w-0 flex-1 [overflow-wrap:anywhere]">
                <p>{#if f.amber}<span class="dot mr-1.5 align-middle" style="background: var(--color-ask)"></span>{/if}{@render sentence(f.row)}{#if f.id === "version"}{" · "}<button class="tap underline decoration-mute underline-offset-2 hover:text-fg" onclick={() => { setPref("seenRelease", ""); location.hash = "#/home"; }}>{t("What's new")}</button>{/if}</p>
                {#if !isApp && f.command}{@render setupCmd(f.id, f.command, f.sans)}{/if}
              </div>
              {#if !isApp && f.command}<div class="flex-none">{@render setupDisc(f.id, f.command, f.sans)}</div>{/if}
            </div>
          </div>
        {/each}
        <!-- The weekly note is a fact with a preview, so it keeps its own row. -->
        <div class="px-4 py-3">
          <div class="flex flex-wrap items-start gap-x-4 gap-y-2">
            <div class="min-w-0 flex-1">
              <p>{#if s.weekly}{t("Weekly note: ")}<strong>{t("Sundays at 6 PM")}</strong>{t(", to your channel.")} · <button class="tap underline decoration-mute underline-offset-2 hover:text-fg" onclick={previewWeekly}>{weekly === null ? t("Read this week's") : t("Hide")}</button>{:else}{t("Weekly note: ")}<strong>{t("not set up")}</strong>.{/if}</p>
              {#if weekly !== null}<pre class="mt-2 whitespace-pre-wrap rounded-lg border hairline bg-bg/60 px-3 py-2 font-sans text-[13px] text-fg-2">{weekly}</pre>{/if}
              {#if !isApp}{@render setupCmd("weekly", "GARU_WEEKLY_WEBHOOK_URL=…   (.env)", false)}{/if}
            </div>
            {#if !isApp}<div class="flex-none">{@render setupDisc("weekly", "", false)}</div>{/if}
          </div>
        </div>
      </div>
      {#if !isApp && !live.demo}
        <!-- garu doctor, here: Node, the keys, every Garufile, each sign-in's age, the service, Tailscale, what's waiting. -->
        <button class="btn mt-3 py-1 text-[12.5px]" disabled={checking} onclick={checkComputer}>{checks === null ? (checking ? t("Checking…") : t("Check this computer")) : t("Hide the checks")}</button>
        {#if checks}
          <ul class="mt-2 space-y-1 text-[13px]">
            {#each checks as c, i (i)}<li class="flex gap-2"><span class="w-4 flex-none text-center" style="color: {c.verdict === 'ok' ? 'var(--color-ok-text)' : c.verdict === 'warn' ? 'var(--color-ask)' : 'var(--color-bad)'}" aria-hidden="true">{c.verdict === "ok" ? "✔" : c.verdict === "warn" ? "○" : "✖"}</span><span class="sr-only">{c.verdict === "ok" ? t("ok") : c.verdict === "warn" ? t("warning") : t("problem")}</span><span class="min-w-0 [overflow-wrap:anywhere]">{c.text}</span></li>{/each}
          </ul>
        {/if}
      {/if}
    </details>
    {:else if !status.length}
      <Skeleton rows={2} h={72} />
    {/if}

    <div>
      <h2 class="label mb-2"><Icon name="help" size={14} />{t("Help")}</h2>
      <div class="panel rise divide-y divide-line text-[14px]">
        <a class="card-hover flex items-center gap-3 px-4 py-3" href={href("help")}><span class="flex-1">{t("Help")}</span><span class="text-mute"><Icon name="chevron" size={16} /></span></a>
        <a class="card-hover flex items-center gap-3 px-4 py-3" href={href("about")}><span class="flex-1">{t("About Garu")}</span><span class="text-mute"><Icon name="chevron" size={16} /></span></a>
        <a class="card-hover flex items-center gap-3 px-4 py-3" href={href("report")}><span class="flex-1">{t("Report a problem")}</span><span class="text-mute"><Icon name="chevron" size={16} /></span></a>
      </div>
    </div>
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
  details > summary .chev { display: inline-block; transition: transform .18s ease; }
  details[open] > summary .chev { transform: rotate(90deg); }
</style>
