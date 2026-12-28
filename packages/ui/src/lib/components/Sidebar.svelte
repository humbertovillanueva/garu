<script lang="ts">
  /** The palette's shortcut, as this keyboard names it. */
  const jumpKey = /Mac|iPhone|iPad/.test(typeof navigator === "undefined" ? "" : navigator.platform) ? "⌘K" : "Ctrl K";
  // The live dot beats once when something new arrives, so "live" is seen to mean it.
  let beat = $state(false);
  let beatTimer: ReturnType<typeof setTimeout> | undefined;
  $effect(() => { if (!live.tick) return; beat = true; clearTimeout(beatTimer); beatTimer = setTimeout(() => (beat = false), 600); });
  import Logo from "./Logo.svelte";
  import { route, href } from "../router.svelte";
  import { isApp } from "../server.svelte";
  import { until } from "../format";
  import { t, parts } from "../i18n.svelte";
  import Mark from "./Mark.svelte";
  import Icon from "./Icon.svelte";
  import { KIND_COLOR, NO_FACE_COLOR } from "../colors";
  import { api, errorText, live } from "../api.svelte";
  import { announce } from "../a11y.svelte";
  // "Run now" from the dock's card: the same door as the agent page's button.
  let starting = $state<string | null>(null);
  async function runNow(name: string) {
    starting = name;
    try { await api.startRun(name); announce(t("{agent} is running", { agent: name })); location.hash = href("agent", name); }
    catch (e) { announce(errorText(e)); }
    finally { starting = null; }
  }

  // The pop-out card is fixed to the window (the scrolling list would clip it), level with the face it belongs to and
  // kept inside the window's height.
  function placePop(e: Event) {
    const el = e.currentTarget as HTMLElement;
    const r = el.getBoundingClientRect();
    const top = Math.min(Math.max(r.top + r.height / 2, 110), window.innerHeight - 110);
    el.style.setProperty("--pop-top", `${top}px`);
  }
  const isActive = (name: string, part?: string) => route.name === name && (part === undefined || route.parts[0] === part);
  const shortRoot = $derived(live.root.replace(/^\/Users\/[^/]+/, "~").replace(/^\/home\/[^/]+/, "~"));
  const nav = $derived([
    { n: "home", label: t("Home"), icon: "home" as const, active: () => isActive("home") },
    { n: "inbox", label: t("Inbox"), icon: "inbox" as const, active: () => isActive("inbox") },
    { n: "agents", label: t("Agents"), icon: "agents" as const, active: () => isActive("agents") },
    { n: "runs", label: t("Runs"), icon: "runs" as const, active: () => isActive("runs") || route.name === "run" },
    { n: "cost", label: t("Cost"), icon: "cost" as const, active: () => isActive("cost") },
  ]);
  const tabs = $derived([["home", t("Home")], ["inbox", t("Inbox")], ["agents", t("Agents")], ["runs", t("Runs")]] as const);
  const short = (a: { status: string; needs: string[]; signIn: string[]; cron: string | null; nextRun: string | null; inFlight: { turn: number } | null; pending: number; lastRun: { status: string; startedAt: string } | null; configured: boolean }) =>
    a.status === "needs-setup" ? t("needs setup") : a.status === "waiting" ? t("waiting for you") : a.status === "working" ? t("working") : a.status === "scheduled" ? t("next run {when}", { when: until(a.nextRun) }) : "";
</script>

<!-- Desktop rail: the pages as icons, then the agents as faces. Hover a face and it grows, the one under it
     leans in, and its card pops out with its state and two actions. Keyboard: Tab to a face shows the same card. -->
<aside class="sticky top-0 hidden h-screen w-[92px] flex-none flex-col items-stretch gap-3.5 overflow-hidden border-r hairline bg-panel-2 px-2.5 pb-3 pt-4 lg:flex" style="z-index: 30">
  <a href={href("home")} class="flex justify-center py-1" aria-label="Garu" title={live.connected ? t("live") : live.disconnectedAt ? t("offline") : t("connecting")}>
    <span class="relative"><Logo size={32} /><span class="dot absolute -right-1 -top-0.5" class:beat style="width: 8px; height: 8px; background: {live.connected ? 'var(--color-ok)' : live.disconnectedAt ? 'var(--color-ask)' : 'var(--color-mute)'}; box-shadow: 0 0 8px {live.connected ? 'var(--color-ok)' : 'transparent'}"></span></span>
  </a>

  <nav aria-label={t("Main")} class="flex flex-col gap-0.5">
    {#each nav as item (item.n)}
      <a href={href(item.n)} class="railitem" class:active={item.active()} aria-current={item.active() ? "page" : undefined}>
        <Icon name={item.icon} size={20} />
        <span>{item.label}</span>
        {#if item.n === "inbox" && live.pending.length}<span class="absolute right-3 top-1 rounded-full px-1.5 text-[10.5px] font-bold text-bg" style="background: var(--color-ask)">{live.pending.length}<span class="sr-only"> {t("waiting")}</span></span>{/if}
      </a>
    {/each}
  </nav>

  <div class="mx-2 h-px bg-line"></div>

  <!-- The agents scroll on their own when the window is short; the pages above and Settings below stay put. -->
  <nav aria-label={t("Agents")} class="dock flex min-h-0 flex-1 flex-col items-stretch gap-0.5 overflow-y-auto overflow-x-hidden py-2.5">
    {#each live.agents as a (a.name)}
      {@const sub = short(a)}
      {@const color = a.persona?.kind ? KIND_COLOR[a.persona.kind] : NO_FACE_COLOR}
      <div class="item" class:here={isActive("agent", a.name)} onmouseenter={placePop} onfocusin={placePop} role="presentation">
        <a href={href("agent", a.name)} class="orbwrap" aria-label="{a.name}{sub ? `: ${sub}` : ''}"><Mark name={a.name} size={44} status={a.status} /></a>
        <div class="pop panel-raised">
          <div class="flex items-center gap-2"><span class="text-[16px] font-extrabold" style="color: {color}">{a.name}</span>{#if sub}<span class="truncate text-[12px]" style="color: {a.status === 'waiting' || a.status === 'needs-setup' ? 'var(--color-ask)' : 'var(--color-mute)'}">{sub}</span>{/if}</div>
          {#if a.description}<p class="m-0 line-clamp-2 text-[13px] leading-snug text-fg-2">{a.description}</p>{/if}
          <div class="mt-0.5 flex gap-2">
            {#if a.status === "waiting"}<a href={href("inbox")} class="btn btn-ok !py-1.5 !text-[12.5px]">{t("Approve")}</a>
            {:else if a.configured && !live.demo && a.status !== "working"}<button type="button" class="btn btn-primary !py-1.5 !text-[12.5px]" disabled={starting === a.name} onclick={() => void runNow(a.name)}>{starting === a.name ? t("Starting…") : t("Run now")}</button>{/if}
            <a href={href("agent", a.name)} class="btn !py-1.5 !text-[12.5px]">{t("Open")}</a>
          </div>
        </div>
      </div>
    {/each}
    {#if !isApp && !live.demo && live.loaded}
      <div class="item" class:here={isActive("new")} onmouseenter={placePop} onfocusin={placePop} role="presentation">
        <a href={href("new")} class="orbwrap grid h-11 w-11 place-items-center rounded-full border border-dashed text-mute" style="border-color: var(--color-line-2)" aria-label={t("New agent")}><span class="text-[20px] leading-none">+</span></a>
        <div class="pop panel-raised"><div class="text-[15px] font-extrabold">{t("New agent")}</div><p class="m-0 text-[13px] leading-snug text-fg-2">{live.agents.length ? t("A few questions, then a Garufile; or bring one of Garu's own by name.") : t("No Garufiles found under this folder yet.")}</p></div>
      </div>
    {/if}
  </nav>

  <div class="flex flex-none flex-col gap-0.5">
    <a href={href("settings")} class="railitem" class:active={isActive("settings")} title={`${live.up ? t("schedules running") : t("schedules off")} · ${shortRoot}`}>
      <Icon name="settings" size={20} />
      <span>{t("Settings")}</span>
      <span class="dot absolute right-3 top-2" style="width: 6px; height: 6px; background: {live.up ? 'var(--color-ok)' : 'var(--color-mute)'}"></span>
    </a>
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
  <a href={href("settings")} class="-my-2 -mr-3 grid h-11 w-11 place-items-center text-mute hover:text-fg" aria-label={t("Settings")}><Icon name="settings" size={18} /></a>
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
  /* The rail's page items: icon over a small label, the accent when it is the page you are on. */
  .railitem { position: relative; display: flex; flex-direction: column; align-items: center; gap: 3px; padding: 9px 0 7px; border-radius: 14px; font-size: 10.5px; font-weight: 600; color: var(--color-mute); transition: background .15s, color .15s; }
  .railitem:hover { background: var(--color-panel-3); color: var(--color-fg); }
  .railitem.active { background: var(--color-accent); color: var(--color-accent-fg); }
  /* The dock. */
  .dock .item { position: relative; display: flex; align-items: center; justify-content: center; padding: 6px 0; border-radius: 14px; }
  .dock .orbwrap { border-radius: 9999px; outline-offset: 3px; }
  .dock .item.here { background: var(--color-panel-3); }
  .dock .orbwrap { display: grid; place-items: center; transition: transform .22s cubic-bezier(.2,.8,.2,1); }
  .dock .item:hover .orbwrap, .dock .item:focus-within .orbwrap { transform: scale(1.3); }
  .dock .item:hover + .item .orbwrap { transform: scale(1.1); }
  .dock .pop { position: fixed; left: 100px; top: var(--pop-top, 50%); width: 260px; padding: 14px 16px; display: flex; flex-direction: column; gap: 8px; text-align: left; transform: translate(-8px, -50%); opacity: 0; pointer-events: none; transition: opacity .18s, transform .22s cubic-bezier(.2,.8,.2,1); z-index: 40; }
  .dock .item:hover .pop, .dock .item:focus-within .pop { opacity: 1; transform: translate(0, -50%); pointer-events: auto; }
  @media (prefers-reduced-motion: reduce) { .dock .orbwrap, .dock .pop { transition: none } }
  .beat { animation: beat .6s ease-out; }
  @keyframes beat { 0% { transform: scale(1) } 35% { transform: scale(1.9); opacity: .6 } 100% { transform: scale(1) } }
  @media (prefers-reduced-motion: reduce) { .beat { animation: none !important } }
</style>
