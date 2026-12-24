<script lang="ts">
  import { api, live, loader, agentByName } from "../lib/api.svelte";
  import LoadError from "../lib/components/LoadError.svelte";
  import { href } from "../lib/router.svelte";
  import { usd, longDate, statusLabel, statusLine, runStatus, until, cronLabel, humanTime, plainTimes, localDay } from "../lib/format";
  import { KIND_COLOR, NO_FACE_COLOR } from "../lib/colors";
  import Mark from "../lib/components/Mark.svelte";
  import ReviewCard from "../lib/components/ReviewCard.svelte";
  import SuggestionCard from "../lib/components/SuggestionCard.svelte";
  import Skeleton from "../lib/components/Skeleton.svelte";
  import Empty from "../lib/components/Empty.svelte";
  import type { TodayResponse, Settings, RunSummary } from "../lib/types";
  import { openPalette } from "../lib/palette.svelte";
  import Icon from "../lib/components/Icon.svelte";
  import { isApp } from "../lib/server.svelte";
  import { renderMarkdown } from "../lib/md";
  import { headline } from "../lib/text";
  import { t, parts } from "../lib/i18n.svelte";
  import { ticker } from "../lib/clock.svelte";
  import { prefs, setPref } from "../lib/prefs.svelte";
  import { latest } from "../lib/whatsnew";
  import { announce } from "../lib/a11y.svelte";

  // What the agents produced today (a brief, a sorted inbox) and the week in numbers; the month's spend for the glance column.
  let today = $state<TodayResponse | null>(null);
  let settings = $state<Settings | null>(null);
  const loadToday = loader();
  $effect(() => { live.tick; loadToday(api.today(), (r) => (today = r), () => {}); });
  $effect(() => { live.tick; void api.settings().then((r) => (settings = r)).catch(() => {}); });

  // "While you were away": six hours or more since this device last looked at Home, and Home opens with what
  // happened meanwhile. The moment is kept on the device, so each phone and browser has its own.
  const AWAY_MS = 6 * 3_600_000;
  const lastLook = prefs.lastLook;
  setPref("lastLook", new Date().toISOString());
  let away = $state<import("../lib/types").SinceResponse | null>(null);
  if (lastLook && Date.now() - Date.parse(lastLook) >= AWAY_MS) void api.since(lastLook).then((r) => { if (r.runs || r.expired || r.waiting) away = r; }).catch(() => {});
  const awayLine = $derived.by(() => {
    if (!away) return "";
    const p = [away.runs === 1 ? t("1 run") : t("{n} runs", { n: away.runs })];
    if (away.failed) p.push(away.failed === 1 ? t("1 failed") : t("{n} failed", { n: away.failed }));
    if (away.offline) p.push(t("{n} cut off by the network", { n: away.offline }));
    if (away.expired) p.push(away.expired === 1 ? t("1 ask expired unanswered") : t("{n} asks expired unanswered", { n: away.expired }));
    if (away.waiting) p.push(away.waiting === 1 ? t("1 waiting on you") : t("{n} waiting on you", { n: away.waiting }));
    return p.join(" · ");
  });

  // Follows the shared clock: a page left open overnight says good morning in the morning.
  const greeting = $derived.by(() => { const hour = new Date(ticker.now).getHours(); return hour < 5 ? t("Still up") : hour < 12 ? t("Good morning") : hour < 18 ? t("Good afternoon") : t("Good evening"); });
  const runsToday = $derived(live.agents.reduce((s, a) => s + a.runsToday, 0));
  const spendToday = $derived(live.agents.reduce((s, a) => s + a.costTodayUsd, 0));
  const working = $derived(live.agents.filter((a) => a.status === "working"));
  const needsSetup = $derived(live.agents.filter((a) => a.status === "needs-setup"));
  const signInSoon = $derived(live.agents.filter((a) => a.signInExpiring?.length));
  const totalRuns = $derived(live.agents.reduce((s, a) => s + a.runs, 0));
  const scheduled = $derived(live.agents.filter((a) => a.cron && a.status !== "needs-setup").length);
  // First week: show the way in until there's real history.
  const firstRun = $derived(live.loaded && totalRuns < 3);

  // What fires next, across every scheduled agent, soonest first; one waiting on you still has its next run.
  const comingUp = $derived(live.agents.filter((a) => a.nextRun && a.status !== "needs-setup" && !a.needs.length && !a.signIn.length).sort((a, b) => a.nextRun!.localeCompare(b.nextRun!)).slice(0, 6));
  // Routines with a next time join the chips, so what the agents were told to do shows beside what they do on their own.
  let routines = $state<import("../lib/types").Routine[]>([]);
  $effect(() => { live.tick; void api.routines().then((r) => (routines = r.routines.filter((x) => x.nextAt))).catch(() => (routines = [])); });
  const routinesUp = $derived([...routines].sort((a, b) => a.nextAt!.localeCompare(b.nextAt!)).slice(0, 4));
  const week = $derived(today?.week ?? null);
  // Every run that started today, newest first, the ones that failed too: Home's feed is the day as it went, not the
  // last good result per agent. Asked again on every live change, and when midnight passes under an open page.
  const startOfDay = $derived.by(() => { const d = new Date(ticker.now); d.setHours(0, 0, 0, 0); return d.toISOString(); });
  let todayRuns = $state<RunSummary[] | null>(null);
  const loadRuns = loader();
  $effect(() => { live.tick; const since = startOfDay; loadRuns(api.runs(undefined, { since }), (r) => (todayRuns = r), () => {}); });
  // Filtered here too: a phone may be paired to a control room from before `since` was understood.
  const runsOf = $derived((todayRuns ?? []).filter((r) => r.startedAt >= startOfDay));
  // An agent at work whose run isn't in the list yet (the recorder hasn't written run.start) still gets its row.
  const workingUnlisted = $derived(working.filter((a) => !runsOf.some((r) => r.agent === a.name && r.status === "running")));
  /** The tag on a run's row: the one thing that happened to it, in the color of that thing. */
  const rowTag = (r: RunSummary): { text: string; cls: string } | null => {
    if (r.status === "running") return { text: t("working now"), cls: "tag-ok" };
    if (r.status === "parked" || live.pending.some((p) => p.runId === r.runId)) return { text: t("waiting for you"), cls: "tag-ask" };
    if (r.offline || r.busy) return { text: statusLabel(runStatus(r)), cls: "" };
    if (r.status !== "ok") return { text: statusLabel(r.status), cls: "tag-bad" };
    if (r.blocked?.length) return { text: t("blocked"), cls: "tag-bad" };
    if (r.toolCalls.ask) return { text: r.toolCalls.ask === 1 ? t("asked you once") : t("asked you {n} times", { n: r.toolCalls.ask }), cls: "tag-ask" };
    return null;
  };
  /** What the row says about the run: its result in one sentence, or what stopped it. */
  const rowText = (r: RunSummary): string => {
    if (r.status === "running") { const a = agentByName(r.agent); return a ? statusLine(a) : t("running"); }
    if (r.summary) return oneLine(r.summary);
    if (r.offline) return t("the network dropped before it could do anything; Garu will catch up");
    if (r.status === "ok") return t("done");
    return statusLabel(runStatus(r));
  };
  /** The agent's color, for its name in a row. */
  const colorOf = (name: string) => { const k = agentByName(name)?.persona?.kind; return k ? KIND_COLOR[k] : NO_FACE_COLOR; };
  /** The dot under an avatar: what the agent is up to, at a glance. */
  const dotColor = (s: string) => s === "working" ? "var(--color-ok)" : s === "waiting" || s === "needs-setup" ? "var(--color-ask)" : "var(--color-mute)";
  const ratio = (v: number, max: number) => (max > 0 ? Math.max(v / max, v > 0 ? 0.12 : 0) : 0);
  /** A result as one line: the first sentence, no Markdown, machine times said as times. */
  const oneLine = (s: string) => headline(plainTimes(s));
  // Yesterday in one folded row: its runs and spend from the week's days.
  const yesterday = $derived.by(() => { const d = new Date(ticker.now); d.setDate(d.getDate() - 1); const key = localDay(d); return week?.days.find((x) => x.day === key) ?? null; });
  // The month against the budget, and the pace.
  const budget = $derived(settings?.monthlyBudgetUsd ?? null);
  const spent = $derived(settings?.monthSpentUsd ?? 0);
  const monthEnd = $derived.by(() => { const d = new Date(ticker.now); return new Date(d.getFullYear(), d.getMonth() + 1, 0); });
  const pace = $derived.by(() => { const d = new Date(ticker.now); const gone = d.getDate(); return gone ? (spent / gone) * monthEnd.getDate() : 0; });
  // The system's own health, as lines with a dot: green when fine, amber when something wants you.
  const health = $derived.by(() => {
    const out: { ok: boolean; text: string; to?: string }[] = [];
    out.push(live.up ? { ok: true, text: t("schedules running") } : { ok: false, text: isApp ? t("schedules off; start Garu on your computer with the login service") : t("schedules off; start Garu with --up or the login service"), to: href("settings") });
    if (live.reach) out.push({ ok: false, text: t("your phone can't reach this computer; Tailscale stopped {when}", { when: humanTime(live.reach.since) }), to: href("settings") });
    else if (!isApp) out.push({ ok: true, text: t("the phone's address is served") });
    for (const a of signInSoon) for (const x of a.signInExpiring ?? []) out.push({ ok: false, text: t("{agent}'s {server} sign-in ends in {days} days", { agent: a.name, server: x.server, days: Math.max(0, 7 - x.days) }), to: href("agent", a.name) });
    for (const a of needsSetup) out.push({ ok: false, text: isApp ? t("{agent} needs setup on your computer", { agent: a.name }) : t("{agent} needs setup: {what}", { agent: a.name, what: [...a.needs.map((v) => t("add {name} to .env", { name: v })), ...a.signIn.map((s) => t("sign in to {server}", { server: s }))].join(", ") }), to: href("agent", a.name) });
    return out;
  });

  // The status line under the greeting, as plain words. A screen reader hears it when it changes, and
  // only then: every refresh recomputes it, and a live region would have read the same sentence each tick.
  const active = $derived(live.agents.filter((a) => a.runsToday).length);
  const statusText = $derived.by(() => {
    if (!live.loaded) return t("Loading your agents…");
    if (live.pending.length === 1) return t("{n} decision is waiting for you.", { n: 1 });
    if (live.pending.length) return t("{n} decisions are waiting for you.", { n: live.pending.length });
    if (working.length) return working.length === 1 ? t("{names} is working right now.", { names: working[0]!.name }) : t("{names} are working right now.", { names: working.map((a) => a.name).join(", ") });
    if (runsToday) return runsToday === 1 ? t("1 run today from {active} of your {total} agents, {cost} estimated. Nothing needs you.", { active, total: live.agents.length, cost: usd(spendToday) }) : t("{n} runs today from {active} of your {total} agents, {cost} estimated. Nothing needs you.", { n: runsToday, active, total: live.agents.length, cost: usd(spendToday) });
    if (!live.up && scheduled) return t("Nothing has run today, and nothing will: schedules are off.");
    return t("Quiet so far today. Nothing needs you.");
  });
  // The "what's new" strip, unfolded.
  let moreNew = $state(false);
  let lastStatus: string | null = null;
  $effect(() => { const s = statusText; if (lastStatus !== null && s !== lastStatus) announce(s); lastStatus = s; });
</script>

<section class="space-y-7">
  <div class="rise flex flex-wrap items-start justify-between gap-4">
    <div>
      <h1 class="display">{live.you ? t("{greeting}, {name}.", { greeting, name: live.you }) : `${greeting}.`}</h1>
      <p class="mt-2 text-[15px] text-mute">{longDate(new Date(ticker.now))} · {#if live.loaded && live.pending.length === 1}<span class="font-semibold" style="color: var(--color-ask)">{t("one thing needs you")}</span>{:else if live.loaded && live.pending.length}<span class="font-semibold" style="color: var(--color-ask)">{t("{n} things need you", { n: live.pending.length })}</span>{:else}{statusText}{/if}</p>
    </div>
    {#if !isApp}
      <button type="button" class="hidden min-w-[240px] items-center gap-2 rounded-xl border hairline bg-panel px-3 py-2 text-left text-[13.5px] text-mute transition hover:border-line-2 hover:text-fg lg:flex" onclick={openPalette}><Icon name="spark" size={15} /><span>{t("Jump or search")}</span><span class="mono ml-auto text-[12px]">⌘K</span></button>
    {/if}
  </div>

  {#if live.loaded && live.agents.length}
    <!-- Every agent in a row: a face, a name, and a dot for what it is up to. Only where the rail isn't: the phone. -->
    <div class="rise -mx-1 flex gap-1 overflow-x-auto px-1 pb-1 [scrollbar-width:none] lg:hidden">
      {#each live.agents as a (a.name)}
        <a href={href("agent", a.name)} class="tap flex w-[68px] flex-none flex-col items-center gap-1.5 rounded-xl py-2 text-center hover:bg-panel" title={statusLine(a)}>
          <span class="relative">
            <Mark name={a.name} size={44} status={a.status} />
            <span class="absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full border-2 border-bg" style="background: {dotColor(a.status)}"></span>
          </span>
          <span class="w-full truncate text-[11.5px] text-fg-2">{a.name}</span>
        </a>
      {/each}
    </div>
  {/if}

  {#if firstRun && !isApp}
    <div class="panel-raised rise p-5">
      <div class="mb-1 text-[15px] font-semibold">{t("Welcome. Three steps to your first agent.")}</div>
      <p class="mb-4 text-[13.5px] text-fg-2">{t("Garu runs agents that can only act through a policy you wrote. Nothing happens without a rule allowing it, or you approving it.")}</p>
      <ol class="grid gap-3 text-[13.5px] sm:grid-cols-3">
        {#if agentByName("pip")}
          <li class="rounded-lg border hairline bg-bg/40 p-3"><div class="mono mb-1 text-[11px] text-mute">1</div><div class="font-medium">{t("Run pip")}</div><div class="mt-0.5 text-fg-2">{#each parts("Open {agent} and press {button}.", { agent: "pip", button: t("Run now") }) as p}{#if p.name === "agent"}<a class="underline hover:text-fg" href={href("agent", "pip")}>{p.text}</a>{:else if p.name === "button"}<span class="font-medium text-fg">{p.text}</span>{:else}{p.text}{/if}{/each} {t("It reads a notes file and asks before writing a summary.")}</div></li>
        {:else}
          <!-- pip only shows up when examples/ sits under this Garu folder; say where it lives instead of linking to nothing. -->
          <li class="rounded-lg border hairline bg-bg/40 p-3"><div class="mono mb-1 text-[11px] text-mute">1</div><div class="font-medium">{t("Run an example")}</div><div class="mt-0.5 text-fg-2">{#each parts("pip, the example agent, lives in {path} in the Garu repository. Copy that folder under this one and it shows up here.", { path: "examples/pip" }) as p}{#if p.name}<span class="mono">{p.text}</span>{:else}{p.text}{/if}{/each} {t("It reads a notes file and asks before writing a summary.")}</div></li>
        {/if}
        <li class="rounded-lg border hairline bg-bg/40 p-3"><div class="mono mb-1 text-[11px] text-mute">2</div><div class="font-medium">{t("Approve it")}</div><div class="mt-0.5 text-fg-2">{t("The pause is the product. Approve once, approve for 24h, or decline with a note it reads.")}</div></li>
        <li class="rounded-lg border hairline bg-bg/40 p-3"><div class="mono mb-1 text-[11px] text-mute">3</div><div class="font-medium">{t("Make your own")}</div><div class="mt-0.5 text-fg-2">{#each parts("{command} asks what it should do and writes a Garufile with a closed policy.", { command: "npm run garu -- new" }) as p}{#if p.name}<span class="mono">{p.text}</span>{:else}{p.text}{/if}{/each}</div></li>
      </ol>
    </div>
  {/if}

  {#if away}
    <div class="panel rise p-4">
      <h2 class="label mb-1">{t("While you were away")}</h2>
      <p class="text-[13.5px]">{t("Since {when}:", { when: humanTime(away.since) })} {awayLine}</p>
      {#if away.failedRuns.length}
        <ul class="mt-2 space-y-1 text-[13px]">
          {#each away.failedRuns as r (r.runId)}<li class="[overflow-wrap:anywhere]"><a href={href("run", r.agent, r.runId)} class="underline decoration-mute underline-offset-2 hover:text-fg"><b class="font-semibold">{r.agent}</b> · {statusLabel(r.status)} · {humanTime(r.startedAt)}</a>{#if r.summary}<span class="text-fg-2">: {r.summary}</span>{/if}</li>{/each}
        </ul>
      {/if}
      {#if away.expiredAsks.length}
        <ul class="mt-2 space-y-1 text-[13px] text-fg-2">
          {#each away.expiredAsks as x, i (i)}<li class="[overflow-wrap:anywhere]">{t("{agent} asked about {tool} and nobody answered in time, so it was a no.", { agent: x.agent, tool: x.tool })}</li>{/each}
        </ul>
      {/if}
    </div>
  {/if}

  <div class="grid items-start gap-7 lg:grid-cols-[minmax(0,1fr)_300px]">
    <div class="min-w-0 space-y-7">
      {#if live.pending.length || live.suggestions.length}
        <div class="space-y-3">
          <h2 class="label label-ask">{t("Needs you")}</h2>
          {#each live.pending as r (r.id)}<ReviewCard req={r} />{/each}
          {#each live.suggestions.slice(0, 2) as s (s.id)}<SuggestionCard {s} />{/each}
        </div>
      {/if}

      <div class="space-y-3">
        <div class="flex items-baseline justify-between gap-3">
          <h2 class="label">{t("Today")}</h2>
          {#if runsToday}<span class="text-[13px] text-mute">{runsToday === 1 ? t("1 run") : t("{n} runs", { n: runsToday })} · {usd(spendToday)}</span>{/if}
        </div>
        {#if !live.loaded || (todayRuns === null && runsToday)}
          <Skeleton rows={3} h={52} />
        {:else}
          <div class="panel rise divide-y divide-line overflow-hidden">
            {#each workingUnlisted as a (a.name)}
              <a href={href("agent", a.name)} class="row flex flex-wrap items-start gap-x-3.5 gap-y-1 px-4 py-3 sm:flex-nowrap sm:items-center">
                <Mark name={a.name} size={34} status={a.status} />
                <span class="min-w-0 flex-1 truncate pt-1.5 font-bold sm:w-[72px] sm:flex-none sm:pt-0" style="color: {colorOf(a.name)}">{a.name}</span>
                <span class="order-last min-w-0 basis-full pl-[48px] text-[14px] leading-snug text-fg-2 sm:order-none sm:basis-0 sm:flex-1 sm:pl-0">{statusLine(a)}</span>
                <span class="tag tag-ok">{t("working now")}</span>
              </a>
            {/each}
            {#each runsOf as r (r.agent + r.runId)}
              {@const tag = rowTag(r)}
              <a href={href("run", r.agent, r.runId)} class="row flex flex-wrap items-start gap-x-3.5 gap-y-1 px-4 py-3 sm:flex-nowrap sm:items-center">
                <Mark name={r.agent} size={34} status={r.status === "running" ? "working" : undefined} />
                <span class="min-w-0 flex-1 truncate pt-1.5 font-bold sm:w-[72px] sm:flex-none sm:pt-0" style="color: {colorOf(r.agent)}">{r.agent}</span>
                <span class="order-last min-w-0 basis-full pl-[48px] text-[14px] leading-snug text-fg-2 line-clamp-2 sm:order-none sm:basis-0 sm:flex-1 sm:pl-0" title={r.summary ? oneLine(r.summary) : ""}>{rowText(r)}</span>
                {#if tag}<span class="tag {tag.cls} mt-1.5 sm:mt-0">{tag.text}</span>{/if}
                <span class="flex-none whitespace-nowrap pt-1.5 text-right text-[13px] tabular-nums text-mute sm:w-[72px] sm:pt-0">{humanTime(r.endedAt ?? r.startedAt)}</span>
              </a>
            {/each}
            {#if !workingUnlisted.length && !runsOf.length}
              <div class="px-4 py-4 text-[14px] text-mute">{live.up ? t("Nothing has run yet today.") : t("Nothing has run today, and nothing will: schedules are off.")}</div>
            {/if}
            {#if yesterday?.runs}
              <a href={href("runs")} class="row flex items-center gap-3.5 px-4 py-3 text-[13.5px] text-mute">
                <span class="w-8 flex-none"></span>
                <span class="min-w-0 flex-1 truncate">{t("Yesterday · {n} runs · {cost}", { n: yesterday.runs, cost: usd(yesterday.costUsd, week?.priced ?? true) })}</span>
                <span>{t("see all")} ›</span>
              </a>
            {/if}
          </div>
        {/if}
      </div>
    </div>

    <aside class="min-w-0 space-y-4">
      {#if week && week.runs}
        {@const max = Math.max(...week.days.map((d) => d.runs))}
        <div class="panel lift rise p-4">
          <h2 class="label mb-3">{t("This week")}</h2>
          <div class="flex h-16 items-end gap-1.5" aria-hidden="true">
            {#each week.days as d, i (d.day)}
              <div class="flex h-full flex-1 flex-col items-center justify-end gap-1">
                <span class="w-full rounded-t-md rounded-b-sm" style="height: {Math.round(ratio(d.runs, max) * 52)}px; min-height: 3px; background: {i === week.days.length - 1 ? 'var(--color-accent)' : 'var(--color-line-2)'}" title="{d.day}: {d.runs}"></span>
                <span class="text-[10.5px] text-mute">{new Date(d.day + "T12:00:00").toLocaleDateString(undefined, { weekday: "narrow" })}</span>
              </div>
            {/each}
          </div>
          <div class="mt-3 text-[13.5px] text-fg-2"><span class="font-bold text-fg">{week.runs === 1 ? t("1 run") : t("{n} runs", { n: week.runs })}</span> · {week.asked === 0 ? t("never asked you") : week.asked === 1 ? t("asked you once") : t("asked you {n} times", { n: week.asked })} · {t("{n} done without asking", { n: week.actions })}</div>
        </div>
      {/if}

      <div class="panel lift rise p-4">
        <h2 class="label mb-2">{t("Spent")}</h2>
        <div class="text-[22px] font-extrabold tracking-tight tabular-nums">{usd(spent)} <span class="text-[13px] font-medium text-mute">{budget ? t("of {budget} this month", { budget: usd(budget) }) : t("this month")}</span></div>
        {#if budget}<div class="mt-2 h-1.5 overflow-hidden rounded-full bg-panel-3"><div class="h-full rounded-full" style="width: {Math.min(100, Math.round((spent / budget) * 100))}%; min-width: 4px; background: {spent >= budget ? 'var(--color-bad)' : spent >= budget * 0.8 ? 'var(--color-ask)' : 'var(--color-accent)'}"></div></div>{/if}
        <div class="mt-2 text-[12.5px] text-mute">{pace > 0 ? t("on this pace, {amount} by the {day}", { amount: usd(pace), day: monthEnd.getDate() }) : t("nothing spent yet this month")}</div>
      </div>

      {#if live.up && (comingUp.length || routinesUp.length)}
        <div class="panel lift rise p-4">
          <h2 class="label mb-2.5">{t("Coming up")}</h2>
          <div class="space-y-2.5">
            {#each comingUp.slice(0, 4) as a (a.name)}
              <a href={href("agent", a.name)} class="flex items-center gap-2.5 text-[13.5px]" title={a.description || cronLabel(a.cron)}>
                <Mark name={a.name} size={24} /><span class="min-w-0 flex-1 leading-tight"><span class="font-bold" style="color: {colorOf(a.name)}">{a.name}</span><span class="block truncate text-[12.5px] text-mute">{cronLabel(a.cron)}</span></span><span class="flex-none text-fg-2">{until(a.nextRun)}</span>
              </a>
            {/each}
            {#each routinesUp.slice(0, 3) as r (r.id)}
              <a href={href("agent", r.agent)} class="flex items-center gap-2.5 text-[13.5px]" title={r.message}>
                <Mark name={r.agent} size={24} /><span class="min-w-0 flex-1 leading-tight"><span class="font-bold" style="color: {colorOf(r.agent)}">{r.agent}</span><span class="block truncate text-[12.5px] text-mute">{t("routine")} · {r.message}</span></span><span class="flex-none text-fg-2">{until(r.nextAt)}</span>
              </a>
            {/each}
          </div>
        </div>
      {/if}

      {#if live.loaded}
        <div class="panel lift rise p-4">
          <h2 class="label mb-2.5">Garu</h2>
          <div class="space-y-2">
            {#each health as h, i (i)}
              {#if h.to}
                <a href={h.to} class="flex items-start gap-2.5 text-[13.5px] text-fg-2 hover:text-fg"><span class="dot mt-[6px]" style="background: {h.ok ? 'var(--color-ok)' : 'var(--color-ask)'}"></span><span class="[overflow-wrap:anywhere]">{h.text}</span></a>
              {:else}
                <div class="flex items-start gap-2.5 text-[13.5px] text-fg-2"><span class="dot mt-[6px]" style="background: {h.ok ? 'var(--color-ok)' : 'var(--color-ask)'}"></span><span class="[overflow-wrap:anywhere]">{h.text}</span></div>
              {/if}
            {/each}
          </div>
        </div>
      {/if}
    </aside>
  </div>

  {#if prefs.seenRelease !== latest.id}
    <!-- What the update brought, once per release, after the day: one line folded, the rest a tap away. It used to open
         Home, and on a phone the first screen was release notes while an ask waited below. -->
    <div class="panel rise px-4 py-3" role="region" aria-label={t("What's new")}>
      <div class="flex flex-wrap items-center gap-x-3 gap-y-2 text-[13.5px]">
        <span class="tag tag-accent">{isApp ? t("New in this version") : t("New")}</span>
        <span class="min-w-0 flex-1 basis-full text-fg-2 sm:basis-0" class:line-clamp-2={!moreNew}>{latest.lines()[0]}</span>
        {#if latest.lines().length > 1}<button type="button" class="tap flex-none text-mute hover:text-fg" onclick={() => (moreNew = !moreNew)} aria-expanded={moreNew}>{moreNew ? t("less") : t("and {n} more", { n: latest.lines().length - 1 })}</button>{/if}
        <button type="button" class="btn flex-none !py-1 !text-[12.5px]" onclick={() => setPref("seenRelease", latest.id)}>{t("Got it")}</button>
      </div>
      {#if moreNew}
        <ul class="mt-2 list-disc space-y-1 pl-5 text-[13.5px] text-fg-2">
          {#each latest.lines().slice(1) as line}<li>{line}</li>{/each}
        </ul>
        {#if isApp}<div class="mt-2 text-[12px] text-mute">{latest.version}</div>{/if}
      {/if}
    </div>
  {/if}
</section>
