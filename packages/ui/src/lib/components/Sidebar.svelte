<script lang="ts">
  /**
   * The shell's navigation. Desktop: a sidebar of names, 240 px wide, that folds to a 64 px rail of icons; the pages
   * first, then the agents the owner pinned, then the rest on request, each with its small face (22 px) and its role
   * in a word, then Settings. Phone: a slim top bar and the tab bar within thumb reach.
   */
  import Logo from "./Logo.svelte";
  import { route, href } from "../router.svelte";
  import { isApp } from "../server.svelte";
  import { t } from "../i18n.svelte";
  import Mark from "./Mark.svelte";
  import Icon from "./Icon.svelte";
  import { live } from "../api.svelte";
  import { prefs, setPref } from "../prefs.svelte";
  import { roleOf } from "../route";
  import { roleWords } from "../jobs";
  import { latest } from "../whatsnew";
  import { openPalette } from "../palette.svelte";
  import { tick } from "svelte";
  import { shortcuts } from "../shortcuts";

  /** The palette's shortcut, as this keyboard names it. */
  const jumpKey = /Mac|iPhone|iPad/.test(typeof navigator === "undefined" ? "" : navigator.platform) ? "⌘K" : "Ctrl K";
  // The live dot beats once when something new arrives, so "live" is seen to mean it.
  let beat = $state(false);
  let beatTimer: ReturnType<typeof setTimeout> | undefined;
  $effect(() => { if (!live.tick) return; beat = true; clearTimeout(beatTimer); beatTimer = setTimeout(() => (beat = false), 600); });

  const isActive = (name: string, part?: string) => route.name === name && (part === undefined || route.parts[0] === part);
  const pages = $derived([
    { n: "home", label: t("Home"), icon: "home" as const, active: () => isActive("home") },
    { n: "inbox", label: t("Inbox"), icon: "inbox" as const, active: () => isActive("inbox") },
    { n: "agents", label: t("Agents"), icon: "agents" as const, active: () => isActive("agents") },
    { n: "runs", label: t("Runs"), icon: "runs" as const, active: () => isActive("runs") || route.name === "run" },
    { n: "cost", label: t("Cost"), icon: "cost" as const, active: () => isActive("cost") },
  ]);
  const tabs = $derived([["home", t("Home")], ["inbox", t("Inbox")], ["agents", t("Agents")], ["runs", t("Runs")]] as const);

  // Five agents by default, the same five in the rail and the open sidebar: the owner's pins first, then the ones on a
  // schedule, then the rest. The others unfold on request; pins past the five lead them.
  const parts = $derived(shortcuts(live.agents, prefs.pinned));
  const pinned = $derived(parts.shown);
  const others = $derived(parts.overflow);
  let showAll = $state(false);
  /** The rail's "+N": opens the sidebar with every agent showing, in one press; the keyboard lands on "Show fewer", since the button it was on is gone. */
  let fewerBtn = $state<HTMLButtonElement | null>(null);
  function showEveryone() { setPref("railCollapsed", false); showAll = true; void tick().then(() => fewerBtn?.focus()); }
  const collapsed = $derived(prefs.railCollapsed);
  /** An agent that wants the owner: an ask waiting, or a run it cannot start. */
  const wants = (a: (typeof live.agents)[number]) => a.status === "waiting" || a.status === "needs-setup" || Boolean(a.availability && !a.availability.canRun);
  const whatsNew = $derived(prefs.seenRelease !== latest.id);
  const cap = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);
  const role = (a: (typeof live.agents)[number]) => roleWords(roleOf(a), t);
  /** One short line on Garu itself; the whole story on hover. */
  const health = $derived(live.up ? t("Garu is running") : t("Schedules off"));
  const healthTitle = $derived(live.up ? t("On this computer, schedules running") : t("On this computer, schedules off"));
</script>

<!-- Desktop sidebar -->
<aside class="sticky top-0 hidden h-screen flex-none flex-col overflow-hidden border-r hairline bg-panel-2 lg:flex" class:w-[240px]={!collapsed} class:w-[64px]={collapsed} style="z-index: 30; transition: width .2s cubic-bezier(.2,.8,.2,1)">
  <div class="flex items-center gap-2.5 px-3 pb-2 pt-4" class:justify-center={collapsed}>
    <a href={href("home")} class="flex items-center gap-2.5" aria-label="Garu" title={live.connected ? t("live") : live.disconnectedAt ? t("offline") : t("connecting")}>
      <span class="relative flex-none"><Logo size={28} /><span class="dot absolute -right-1 -top-0.5" class:beat style="width: 7px; height: 7px; background: {live.connected ? 'var(--color-ok)' : live.disconnectedAt ? 'var(--color-ask)' : 'var(--color-mute)'}; box-shadow: 0 0 8px {live.connected ? 'var(--color-ok)' : 'transparent'}"></span></span>
      {#if !collapsed}<span class="text-[16px] font-bold tracking-tight">Garu</span>{/if}
    </a>
    {#if !collapsed}
      <button type="button" class="ml-auto grid h-8 w-8 place-items-center rounded-lg text-mute hover:bg-panel-3 hover:text-fg" onclick={() => setPref("railCollapsed", true)} aria-label={t("Fold the sidebar")} title={t("Fold the sidebar")}><span class="inline-block rotate-180"><Icon name="chevron" size={16} /></span></button>
    {/if}
  </div>
  {#if collapsed}
    <button type="button" class="mx-auto mb-1 grid h-8 w-8 place-items-center rounded-lg text-mute hover:bg-panel-3 hover:text-fg" onclick={() => setPref("railCollapsed", false)} aria-label={t("Unfold the sidebar")} title={t("Unfold the sidebar")}><Icon name="chevron" size={16} /></button>
  {/if}

  <nav aria-label={t("Main")} class="flex flex-col gap-0.5 px-2">
    {#each pages as p (p.n)}
      <a href={href(p.n)} class="side" class:active={p.active()} class:collapsed aria-current={p.active() ? "page" : undefined} title={collapsed ? p.label : undefined}>
        <span class="icon"><Icon name={p.icon} size={18} /></span>
        {#if !collapsed}<span class="min-w-0 flex-1 truncate">{p.label}</span>{/if}
        {#if p.n === "inbox" && live.pending.length}<span class="count" class:absolute={collapsed} class:right-1.5={collapsed} class:top-1={collapsed} style="background: var(--color-ask)">{live.pending.length}<span class="sr-only"> {t("waiting")}</span></span>{/if}
      </a>
    {/each}
    {#if !isApp && !collapsed}
      <button type="button" class="side text-mute" onclick={openPalette}><span class="icon"><Icon name="spark" size={18} /></span><span class="min-w-0 flex-1 truncate text-left">{t("Jump or search")}</span><span class="mono text-[11px]">{jumpKey}</span></button>
    {/if}
  </nav>

  <!-- The agents: pinned first, with a small face each; the rest by name when asked. The list scrolls on its own. -->
  <div class="mt-3 flex min-h-0 flex-1 flex-col">
    {#if !collapsed}
      <div class="flex items-center gap-2 px-4 pb-1 text-[12px] font-semibold text-mute">
        <span class="flex-1">{t("Agents")}</span>
        {#if !isApp && !live.demo && live.loaded}<a href={href("new")} class="grid h-6 w-6 place-items-center rounded-md hover:bg-panel-3 hover:text-fg" aria-label={t("New agent")} title={t("New agent")}>+</a>{/if}
      </div>
    {/if}
    <nav aria-label={t("Agents")} class="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto overflow-x-hidden px-2 py-1">
      {#each pinned as a (a.name)}
        <a href={href("agent", a.name)} class="side agent" class:active={isActive("agent", a.name)} class:collapsed title={collapsed ? `${cap(a.name)}${role(a) ? ` · ${role(a)}` : ""}` : undefined}>
          <span class="icon"><Mark name={a.name} size={collapsed ? 26 : 22} status={a.status} /></span>
          {#if !collapsed}
            <span class="min-w-0 flex-1 truncate">{cap(a.name)}</span>
            {#if role(a)}<span class="truncate text-[12px] text-mute">{role(a)}</span>{/if}
          {/if}
          {#if wants(a)}<span class="dot flex-none" class:absolute={collapsed} class:right-2={collapsed} class:top-1.5={collapsed} style="width: 6px; height: 6px; background: var(--color-ask)"></span>{/if}
        </a>
      {/each}
      {#if collapsed && others.length}
        <button type="button" class="side agent collapsed justify-center" onclick={showEveryone} aria-label={others.length === 1 ? t("Show 1 more agent") : t("Show {n} more agents", { n: others.length })} title={others.length === 1 ? t("Show 1 more agent") : t("Show {n} more agents", { n: others.length })}>
          <span class="icon text-[12px] font-semibold text-mute">+{others.length}</span>
        </button>
      {/if}
      {#if !collapsed && others.length}
        {#if showAll}
          {#if pinned.length}<div class="mx-2 my-1.5 border-t hairline" role="separator"></div>{/if}
          {#each others as a (a.name)}
            <a href={href("agent", a.name)} class="side agent" class:active={isActive("agent", a.name)}>
              <span class="icon"><Mark name={a.name} size={22} status={a.status} /></span>
              <span class="min-w-0 flex-1 truncate">{cap(a.name)}</span>
              {#if role(a)}<span class="truncate text-[12px] text-mute">{role(a)}</span>{/if}
              {#if wants(a)}<span class="dot flex-none" style="width: 6px; height: 6px; background: var(--color-ask)"></span>{/if}
            </a>
          {/each}
        {/if}
        <button bind:this={fewerBtn} type="button" class="side text-mute" onclick={() => (showAll = !showAll)} aria-expanded={showAll}>
          <span class="icon"></span><span class="min-w-0 flex-1 truncate text-left text-[13px]">{showAll ? t("Show fewer") : t("Show all {n}", { n: live.agents.length })}</span>
        </button>
      {/if}
      {#if !collapsed && live.loaded && !live.agents.length}<p class="px-2 py-1 text-[12.5px] text-mute">{t("No agents yet.")}</p>{/if}
    </nav>
  </div>

  <div class="flex flex-none flex-col gap-0.5 px-2 pb-3">
    <a href={href("settings")} class="side" class:active={isActive("settings")} class:collapsed title={collapsed ? t("Settings") : (live.up ? t("schedules running") : t("schedules off"))}>
      <span class="icon relative"><Icon name="settings" size={18} />{#if whatsNew}<span class="dot absolute -right-1 -top-1" style="width: 7px; height: 7px; background: var(--color-accent)"></span>{/if}</span>
      {#if !collapsed}<span class="min-w-0 flex-1 truncate">{t("Settings")}</span>{#if whatsNew}<span class="text-[11px] font-semibold" style="color: var(--color-accent)">{t("New")}</span>{/if}{/if}
    </a>
    {#if !collapsed}
      <a href={href("settings")} class="flex items-center gap-2 rounded-lg px-3 py-1.5 text-[12px] text-mute hover:text-fg" title={healthTitle}><span class="dot" style="width: 6px; height: 6px; background: {live.up ? 'var(--color-ok)' : 'var(--color-mute)'}"></span><span class="truncate">{health}</span></a>
    {/if}
  </div>
</aside>

<!-- Phone: slim top bar with the brand and the live dot -->
<header class="phonebar sticky top-0 z-10 flex items-center gap-3 border-b hairline bg-bg/90 px-4 py-2.5 backdrop-blur lg:hidden" style="padding-top: calc(0.625rem + env(safe-area-inset-top))">
  <a href={href("home")} class="flex items-center gap-2">
    <Logo size={22} />
    <span class="text-[15px] font-semibold tracking-tight">Garu</span>
  </a>
  <span class="ml-auto flex items-center gap-1.5 text-[11px] text-mute" role="status">
    <!-- "connecting" until the first connection or a drop: a fresh launch isn't offline -->
    <span class="dot" class:beat style="background: {live.connected ? 'var(--color-ok)' : live.disconnectedAt ? 'var(--color-ask)' : 'var(--color-mute)'}"></span>{live.connected ? t("live") : live.disconnectedAt ? t("offline") : t("connecting")}
  </span>
  <a href={href("settings")} class="relative -my-2 -mr-3 grid h-11 w-11 place-items-center text-mute hover:text-fg" aria-label={t("Settings")}><Icon name="settings" size={18} />{#if whatsNew}<span class="dot absolute right-2 top-2" style="width: 7px; height: 7px; background: var(--color-accent)"></span>{/if}</a>
</header>

<!-- Phone: bottom tab bar, within thumb reach -->
<nav aria-label={t("Main")} class="phonebar fixed inset-x-0 bottom-0 z-10 grid grid-cols-4 border-t hairline bg-bg/95 backdrop-blur lg:hidden" style="padding-bottom: env(safe-area-inset-bottom)">
  {#each tabs as [n, l]}
    {@const active = route.name === n || (n === "agents" && route.name === "agent") || (n === "runs" && (route.name === "run" || route.name === "cost"))}
    <a href={href(n)} class="tab" class:active aria-current={active ? "page" : undefined}>
      <span class="relative">
        <Icon name={n} />
        {#if n === "inbox" && live.pending.length}<span class="absolute -right-2.5 -top-1.5 rounded-full px-1.5 text-[11px] font-semibold leading-4 text-bg" style="background: var(--color-ask)">{live.pending.length}<span class="sr-only"> {t("waiting")}</span></span>{/if}
      </span>
      <span>{l}</span>
    </a>
  {/each}
</nav>

<style>
  /* A row of the sidebar: icon, name, a word of role; the accent only on the page you are on. */
  .side { position: relative; display: flex; align-items: center; gap: 10px; padding: 7px 10px; border-radius: 10px; font-size: 14px; font-weight: 500; color: var(--color-fg-2); transition: background .15s, color .15s; }
  .side:hover { background: var(--color-panel-3); color: var(--color-fg); }
  .side.active { background: var(--color-panel-3); color: var(--color-fg); }
  .side.active::before { content: ""; position: absolute; left: -8px; top: 9px; bottom: 9px; width: 2px; border-radius: 2px; background: var(--color-accent); }
  .side.collapsed { justify-content: center; padding: 9px 0; }
  .icon { display: grid; place-items: center; width: 22px; height: 22px; flex: none; color: var(--color-mute); transition: color .15s; }
  .side:hover .icon, .side.active .icon { color: var(--color-fg); }
  .side.agent { font-weight: 600; }
  .count { display: inline-grid; place-items: center; min-width: 18px; height: 18px; padding: 0 5px; border-radius: 999px; font-size: 10.5px; font-weight: 700; color: var(--color-bg); }
  .beat { animation: beat .6s ease-out; }
  @keyframes beat { 0% { transform: scale(1) } 35% { transform: scale(1.9); opacity: .6 } 100% { transform: scale(1) } }
  @media (prefers-reduced-motion: reduce) { .beat { animation: none !important } .side, .icon { transition: none } }
</style>
