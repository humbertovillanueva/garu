<script lang="ts">
  // The first screen: describe the task first; the ready-made agents and the four things to build sit under the box.
  import { api, errorText, live, agentByName } from "../../api.svelte";
  import { href } from "../../router.svelte";
  import { t } from "../../i18n.svelte";
  import { humanTime } from "../../format";
  import { debounced } from "../../debounce";
  import Creature from "../Creature.svelte";
  import Mark from "../Mark.svelte";
  import Icon from "../Icon.svelte";
  import type { CatalogAgent, NewAgentOptions } from "../../types";
  import { match, heardWords, type Match, type Pick, type Template } from "../../newAgent";

  let { opts, sentence = $bindable(""), looking, lookError, onTemplate, onCatalog, onOwn, onScratch }: {
    opts: NewAgentOptions; sentence: string; looking: string | null; lookError: string;
    onTemplate: (template: Template, said: Match | null) => void; onCatalog: (name: string) => void; onOwn: (said: Match | null) => void; onScratch: () => void;
  } = $props();

  // Garu's own ready-made agents, three up front; the rest under "More".
  const FRONT = ["bea", "tomay", "bull"];
  const FACE: Record<string, "bee" | "fox" | "bear"> = { bea: "bee", tomay: "fox", bull: "bear" };
  const OUTCOME: Record<string, () => string> = { bea: () => t("Sorts your inbox and drafts replies."), tomay: () => t("Prepares your day from calendar and email."), bull: () => t("Says where your tickers ended the day.") };
  let catalog = $state<CatalogAgent[] | null>(null);
  let catalogError = $state("");
  let loadingCatalog = $state(false);
  async function loadCatalog() {
    loadingCatalog = true; catalogError = "";
    try { catalog = (await api.catalog()).agents; } catch (e) { catalogError = errorText(e); catalog = null; } finally { loadingCatalog = false; }
  }
  void loadCatalog();
  const entry = (name: string) => catalog?.find((c) => c.name === name) ?? null;
  /** What a ready-made agent wants before it runs, in words, never a variable name. */
  function setupWords(c: CatalogAgent): string {
    const parts: string[] = [];
    if (c.signIn?.some((s) => s === "gmail" || s === "calendar")) parts.push(t("Google sign-in required"));
    if (c.signIn?.some((s) => s === "linear")) parts.push(t("Linear sign-in required"));
    const words = new Set<string>();
    for (const k of c.needs ?? []) words.add(/^GOOGLE_CLIENT_/.test(k) ? t("your Google app's keys in .env") : k === "GITHUB_TOKEN" ? t("a GitHub key") : /WEBHOOK_URL$/.test(k) ? t("a channel address") : /API_KEY$/.test(k) ? t("a model key") : t("a key in .env"));
    parts.push(...words);
    return parts.length ? parts.join(" · ") : t("Nothing to set up");
  }
  /** An agent already here: how it stands, in one line. */
  function hereWords(name: string): { text: string; warn: boolean } | null {
    const a = agentByName(name);
    if (!a) return null;
    const down = a.availability?.reasons.find((r) => r.kind === "signin");
    if (down) return { text: t("Already here · {server} sign-in ended", { server: down.server === "gmail" ? "Gmail" : down.server === "calendar" ? "Google Calendar" : down.server ?? "" }), warn: true };
    if (a.status === "paused") return { text: t("Already here · paused"), warn: false };
    if (a.nextRun) return { text: t("Already here · next run {when}", { when: humanTime(a.nextRun) }), warn: false };
    return { text: t("Already here"), warn: false };
  }

  // What the sentence asks for, 300 ms after the last keystroke.
  let said = $state<Match | null>(null);
  const read = debounced<string>(300, (s) => (said = s.trim() ? match(s) : null));
  $effect(() => { read.call(sentence); });
  const TEMPLATE_OF: Partial<Record<Pick, Template>> = { repo: "repo", folder: "folder", page: "page", remind: "remind" };
  const CATALOG_PICKS: Pick[] = ["bea", "tomay", "bull", "nudge", "atlas"];
  const heard = $derived(said ? heardWords(said, t) : "");
  const onlyTemplate = $derived(said && said.picks.length === 1 && TEMPLATE_OF[said.picks[0]!] ? TEMPLATE_OF[said.picks[0]!]! : null);
  const onlyCatalog = $derived(said && said.picks.length === 1 && CATALOG_PICKS.includes(said.picks[0]!) ? said.picks[0]! : null);
  const several = $derived(said && said.picks.length > 1 ? said.picks : null);
  const LINE: Record<string, () => string> = { bea: () => t("Bea sorts your inbox every weekday at 8:00 into four labels and drafts replies in your name. She never sends."), tomay: () => t("Tomay reads your calendar and recent email every weekday morning and writes a note for each meeting."), bull: () => t("Bull says where your tickers ended the day, every weekday after the close."), nudge: () => t("Nudge checks at 9 and 11 PM that a commit of yours landed today, and says so if not."), atlas: () => t("Atlas looks after your Linear backlog.") };
  const PICK_WORDS: Record<Pick, () => string> = { bea: () => t("Bea (sort my email)"), tomay: () => t("Tomay (prepare my day)"), bull: () => t("Bull (watch my tickers)"), nudge: () => t("Nudge (my commit streak)"), atlas: () => t("Atlas (the Linear backlog)"), repo: () => t("Watch a public repo"), folder: () => t("Index a folder"), page: () => t("Read a page"), remind: () => t("Post a reminder in Garu") };
  function choose(p: Pick) {
    const tpl = TEMPLATE_OF[p];
    if (tpl) onTemplate(tpl, said); else onCatalog(p);
  }
  function go() {
    if (!sentence.trim()) return;
    const m = match(sentence);
    said = m;
    if (m.picks.length === 1 && TEMPLATE_OF[m.picks[0]!]) onTemplate(TEMPLATE_OF[m.picks[0]!]!, m);
    else if (m.picks.length === 0) onOwn(m);
    // one ready-made agent or several picks: the choice stays on screen
  }
  let more = $state(false);
  let address = $state("");
  const BUILD: { template: Template; kind: "penguin" | "owl" | "cat" | "rabbit"; name: () => string; out: () => string }[] = [
    { template: "folder", kind: "penguin", name: () => t("Index a folder"), out: () => t("A proposed INDEX.md in the folder you choose") },
    { template: "repo", kind: "owl", name: () => t("Watch a public repo"), out: () => t("A note on what changed, each run") },
    { template: "page", kind: "cat", name: () => t("Read a page"), out: () => t("A five-line note on what's new") },
    { template: "remind", kind: "rabbit", name: () => t("Post a reminder in Garu"), out: () => t("Your words, on Home and on its page, at the time you choose") },
  ];
</script>

<div class="rise">
  <p class="text-[13px] text-mute">{t("New agent")}</p>
  <h1 class="display mt-1 max-sm:text-[28px]">{t("What would you like to delegate?")}</h1>
</div>

<!-- Describe a task: Home's composer, reused. -->
<form class="mt-6" onsubmit={(e) => { e.preventDefault(); go(); }}>
  <label class="block text-[13.5px] font-medium text-fg-2" for="new-task">{t("Describe a task")}</label>
  <div class="composer mt-2" class:lit={sentence.trim().length > 0}>
    <div class="flex items-start gap-3 px-4 pb-2 pt-3.5">
      <span class="mt-[5px] flex-none opacity-80" aria-hidden="true"><Icon name="spark" size={20} /></span>
      <textarea id="new-task" rows="2" class="min-w-0 flex-1 resize-none bg-transparent py-1 text-[16px] leading-[1.45] text-fg outline-none placeholder:text-mute" bind:value={sentence} placeholder={t("Every Friday, summarize changes in my repo.")} onkeydown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); go(); } }}></textarea>
    </div>
    <div class="flex flex-wrap items-center gap-x-4 gap-y-2.5 border-t hairline px-4 py-3 text-[14px] text-fg-2">
      <div class="flex min-w-0 flex-1 basis-[240px] flex-wrap items-center gap-2.5">
        {#if !sentence.trim()}
          <span class="text-mute">{t("Say it in your own words. Garu reads it and offers a start.")}</span>
        {:else if several}
          <span>{t("This could be:")}</span>
          {#each several as p (p)}<button type="button" class="chip chip-tap hover:text-fg" onclick={() => choose(p)}>{PICK_WORDS[p]()}</button>{/each}
          <span class="text-mute">{t("Which one?")}</span>
        {:else if onlyCatalog}
          <span>{t("This sounds like {name}'s job.", { name: PICK_WORDS[onlyCatalog]().split(" (")[0] ?? "" })} <span class="text-mute">{LINE[onlyCatalog]?.() ?? ""}</span></span>
        {:else if onlyTemplate}
          <span>{t("Sounds like {what}. Your sentence stays as its job.", { what: heard.replace(/\.$/, "") })}</span>
        {:else if said}
          <span>{heard ? heard + " " : ""}{t("Garu will start from scratch: it can think and write to you, and you add what it may touch on the next screen.")}</span>
        {/if}
      </div>
      <div class="ml-auto flex flex-wrap items-center gap-2">
        {#if onlyCatalog}
          <button type="button" class="btn btn-primary !py-2 !text-[13.5px]" disabled={looking !== null} onclick={() => onCatalog(onlyCatalog!)}>{looking === onlyCatalog ? t("Looking…") : t("Set up {name}", { name: PICK_WORDS[onlyCatalog]().split(" (")[0] ?? "" })}</button>
          <button type="button" class="btn btn-dim !py-2 !text-[13px]" onclick={() => onOwn(said)}>{t("Build my own anyway")}</button>
        {:else if !several}
          <button type="submit" class="btn btn-primary !py-2 !text-[13.5px]" disabled={!sentence.trim()}>{t("Continue")}</button>
        {/if}
      </div>
    </div>
  </div>
  {#if onlyCatalog === null && said && said.picks.length === 0 && said.negated.length}
    <p class="mt-2 text-[13px] text-mute">{t("An agent you build here can read the web and a folder. Email, calendar, Linear and GitHub sign-ins come only with the ready-made ones today.")}</p>
  {/if}
  {#if lookError}<p class="mt-2 text-[13px]" style="color: var(--color-bad)">{lookError}</p>{/if}
  <button type="button" class="tap mt-2 -ml-2 px-2 text-[13.5px] hover:text-fg" style="color: var(--color-accent)" onclick={onScratch}>{t("Start from scratch")}</button>
</form>

<!-- Ready-made agents: three up front, their setup in words. -->
<section class="mt-8">
  <h2 class="heading">{t("Ready-made agents")}</h2>
  {#if catalogError}<p class="mt-2 text-[13px] text-mute">{t("Garu's catalog can't be reached right now.")} <button type="button" class="tap hover:text-fg" style="color: var(--color-accent)" onclick={() => void loadCatalog()}>{t("Try again")}</button></p>{/if}
  <div class="mt-3 grid gap-3 sm:grid-cols-3">
    {#each FRONT as name (name)}
      {@const c = entry(name)}
      {@const here = hereWords(name)}
      <div class="panel lift flex items-start gap-3 p-3.5" class:opacity-60={catalogError && !c}>
        <Mark {name} size={36} kind={entry(name)?.kind ?? FACE[name] ?? null} />
        <div class="min-w-0 flex-1">
          <div class="text-[15px] font-semibold">{name.charAt(0).toUpperCase() + name.slice(1)}</div>
          <div class="text-[13px] text-fg-2">{OUTCOME[name]?.() ?? c?.description ?? ""}</div>
          {#if here}
            <div class="mt-1 flex flex-wrap items-center gap-2 text-[12.5px] text-mute">{#if here.warn}<span class="dot" style="background: var(--color-ask)"></span>{/if}<span>{here.text}</span></div>
            <a href={href("agent", name)} class="btn mt-2 !py-1.5 !text-[13px]">{t("Open {name}", { name: name.charAt(0).toUpperCase() + name.slice(1) })}</a>
          {:else}
            <div class="mt-1 text-[12.5px] text-mute">{loadingCatalog ? t("Looking…") : c ? setupWords(c) : catalogError ? t("needs Garu's catalog") : ""}</div>
            <button type="button" class="btn mt-2 !py-1.5 !text-[13px]" disabled={!c || looking !== null} onclick={() => onCatalog(name)}>{looking === name ? t("Looking…") : t("Set up {name}", { name: name.charAt(0).toUpperCase() + name.slice(1) })}</button>
          {/if}
        </div>
      </div>
    {/each}
  </div>
  {#if hereWords("bea")}<button type="button" class="tap mt-2 -ml-2 px-2 text-[13px] hover:text-fg" style="color: var(--color-accent)" onclick={() => { sentence = sentence || ""; document.getElementById("new-task")?.focus(); }}>{t("Build a different email agent")}</button>{/if}
</section>

<!-- Build your own: four things, one concrete output each. -->
<section class="mt-8">
  <h2 class="heading">{t("Build your own")}</h2>
  <div class="mt-3 grid gap-3 sm:grid-cols-2">
    {#each BUILD as b (b.template)}
      <button type="button" class="panel lift tap flex items-start gap-3 p-3.5 text-left" onclick={() => onTemplate(b.template, null)}>
        <Creature kind={b.kind} size={32} />
        <span class="min-w-0"><span class="block text-[15px] font-semibold">{b.name()}</span><span class="block text-[13px] text-fg-2">{b.out()}</span></span>
      </button>
    {/each}
  </div>
</section>

<!-- The rest of the catalog, and a shared file by address. -->
<section class="mt-8 border-t hairline pt-4">
  <button type="button" class="tap -ml-2 px-2 text-[13.5px] text-mute hover:text-fg" aria-expanded={more} onclick={() => (more = !more)}>{t("More ready-made agents and shared files")} <span aria-hidden="true">{more ? "▴" : "›"}</span></button>
  {#if more}
    <div class="mt-3 space-y-3">
      {#if catalog}
        <div class="divide-y divide-line border-y hairline">
          {#each catalog.filter((c) => !FRONT.includes(c.name)) as c (c.name)}
            {@const here = hereWords(c.name)}
            <div class="row flex items-center gap-3 py-3">
              <Mark name={c.name} size={32} kind={c.kind ?? null} />
              <span class="min-w-0 flex-1"><span class="block text-[14px] font-semibold">{c.name.charAt(0).toUpperCase() + c.name.slice(1)}</span><span class="block text-[12.5px] text-fg-2">{c.tagline ?? c.description}</span><span class="block text-[12px] text-mute">{here ? here.text : setupWords(c)}</span></span>
              {#if here}<a href={href("agent", c.name)} class="btn !py-1.5 !text-[13px]">{t("Open")}</a>{:else}<button type="button" class="btn !py-1.5 !text-[13px]" disabled={looking !== null} onclick={() => onCatalog(c.name)}>{looking === c.name ? t("Looking…") : t("Set up")}</button>{/if}
            </div>
          {/each}
        </div>
      {:else if catalogError}
        <p class="text-[13px] text-mute">{t("Garu's catalog can't be reached right now.")}</p>
      {/if}
      <form class="flex flex-wrap gap-2" onsubmit={(e) => { e.preventDefault(); if (address.trim()) onCatalog(address.trim()); }}>
        <input class="field mono min-w-0 flex-1" bind:value={address} placeholder="github:owner/repo/agents/name/Garufile.yaml" spellcheck="false" aria-label={t("The address of a Garufile someone shared")} />
        <button type="submit" class="btn" disabled={!address.trim() || looking !== null}>{looking === address.trim() ? t("Looking…") : t("Look")}</button>
      </form>
    </div>
  {/if}
</section>
