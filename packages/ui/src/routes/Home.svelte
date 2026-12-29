<script lang="ts">
  import { api, live, loader, agentByName, errorText } from "../lib/api.svelte";
  import LoadError from "../lib/components/LoadError.svelte";
  import { href } from "../lib/router.svelte";
  import { usd, longDate, statusLabel, statusLine, runStatus, until, cronLabel, humanTime, clock, plainTimes, localDay } from "../lib/format";
  import { KIND_COLOR, NO_FACE_COLOR } from "../lib/colors";
  import Mark from "../lib/components/Mark.svelte";
  import DayTrack from "../lib/components/DayTrack.svelte";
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
  import { foldRuns } from "../lib/runs";
  import { blockedQualifier } from "../lib/runwords";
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
  // A heartbeat's hourly "nothing new" folds into one row where its newest run is; anything that happened stands alone.
  const groups = $derived(foldRuns(runsOf));
  // An agent at work whose run isn't in the list yet (the recorder hasn't written run.start) still gets its row.
  const workingUnlisted = $derived(working.filter((a) => !runsOf.some((r) => r.agent === a.name && r.status === "running")));
  /** The tag on a run's row: the one thing that happened to it, in the color of that thing. */
  const rowTag = (r: RunSummary): { text: string; cls: string } | null => {
    if (r.status === "running") return { text: t("working now"), cls: "tag-ok" };
    if (r.status === "parked" || live.pending.some((p) => p.runId === r.runId)) return { text: t("waiting for you"), cls: "tag-ask" };
    if (r.offline || r.busy) return { text: statusLabel(runStatus(r)), cls: "" };
    // A run that ended with a refused call is done, with the refusal said after: "done · 1 call blocked".
    if (r.status !== "ok" || r.toolCalls.block) return { text: `${statusLabel(r.status)}${r.toolCalls.block ? ` · ${blockedQualifier(r.toolCalls.block)}` : ""}`, cls: r.status === "ok" ? "tag-ok" : "tag-bad" };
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
    const out: { ok: boolean; text: string; to?: string; signIn?: { agent: string; server: string } }[] = [];
    out.push(live.up ? { ok: true, text: t("schedules running") } : { ok: false, text: isApp ? t("schedules off; start Garu on your computer with the login service") : t("schedules off; start Garu with --up or the login service"), to: href("settings") });
    if (live.reach) out.push({ ok: false, text: t("your phone can't reach this computer; Tailscale stopped {when}", { when: humanTime(live.reach.since) }), to: href("settings") });
    else if (!isApp) out.push({ ok: true, text: t("reachable from your phone") });
    for (const a of signInSoon) for (const x of a.signInExpiring ?? []) out.push({ ok: false, text: x.ended ? t("{agent}'s {server} sign-in ended {when}; sign in again", { agent: a.name, server: x.server, when: humanTime(x.endsAt) }) : x.endsAt ? t("{agent}'s {server} sign-in ends {when}", { agent: a.name, server: x.server, when: until(x.endsAt) }) : t("{agent}'s {server} sign-in ends in {days} days", { agent: a.name, server: x.server, days: Math.max(0, 7 - x.days) }), to: href("agent", a.name), signIn: { agent: a.name, server: x.server } });
    // An agent without its setup: one row per key for .env (words), one per sign-in it lacks (with the button).
    for (const a of needsSetup) {
      if (a.needs.length) out.push({ ok: false, text: isApp ? t("{agent} needs setup on your computer", { agent: a.name }) : t("{agent} needs setup: {what}", { agent: a.name, what: a.needs.map((v) => t("add {name} to .env", { name: v })).join(", ") }), to: href("agent", a.name) });
      for (const srv of a.signIn) out.push({ ok: false, text: isApp ? t("{agent} needs setup on your computer", { agent: a.name }) : t("{agent} needs setup: {what}", { agent: a.name, what: t("sign in to {server}", { server: srv }) }), to: href("agent", a.name), signIn: { agent: a.name, server: srv } });
    }
    return out;
  });

  // Sign in from here: the same loopback flow as the agent's page (POST …/signin hands back the address to open in a
  // tab). One at a time, since the callback port is fixed; the row clears itself once the live refresh shows it renewed.
  let signingIn = $state<string | null>(null);
  let signInError = $state("");
  async function signInNow(agent: string, server: string) {
    if (signingIn) return;
    const tab = window.open("", "_blank");
    signInError = "";
    signingIn = `${agent}/${server}`;
    try {
      const { url } = await api.signIn(agent, server);
      if (tab) tab.location.href = url;
      else window.location.assign(url);
    } catch (e) {
      tab?.close();
      signInError = errorText(e);
      signingIn = null;
    }
  }
  $effect(() => { if (signingIn && !health.some((h) => h.signIn && `${h.signIn.agent}/${h.signIn.server}` === signingIn)) signingIn = null; });
  // Connections to review: a Google sign-in near its end or past it, per agent and server.
  // Near its end, past it, or gone: a sign-in an agent lacks counts here too.
  const connections = $derived(live.agents.flatMap((a) => [...(a.signInExpiring ?? []).map((x) => ({ agent: a.name, server: x.server })), ...a.signIn.map((server) => ({ agent: a.name, server }))]));
  const connectionLine = $derived.by(() => {
    if (!connections.length) return "";
    const agents = [...new Set(connections.map((c) => c.agent))];
    if (agents.length === 1) return connections.length === 1 ? t("No approvals waiting · 1 connection to review on {agent}", { agent: agents[0]! }) : t("No approvals waiting · {n} connections to review on {agent}", { n: connections.length, agent: agents[0]! });
    return t("No approvals waiting · {n} connections to review across {agents} agents", { n: connections.length, agents: agents.length });
  });
  // What wants a look, as the first thing after the greeting when no ask is waiting: the rows of `health` that are not fine.
  const attention = $derived(health.filter((h) => !h.ok));
  // The status line under the greeting, as plain words. A screen reader hears it when it changes, and
  // only then: every refresh recomputes it, and a live region would have read the same sentence each tick.
  const active = $derived(live.agents.filter((a) => a.runsToday).length);
  const statusText = $derived.by(() => {
    if (!live.loaded) return t("Loading your agents…");
    if (live.pending.length === 1) return t("{n} decision is waiting for you.", { n: 1 });
    if (live.pending.length) return t("{n} decisions are waiting for you.", { n: live.pending.length });
    if (connectionLine) return connectionLine;
    if (working.length) return working.length === 1 ? t("{names} is working right now.", { names: working[0]!.name }) : t("{names} are working right now.", { names: working.map((a) => a.name).join(", ") });
    if (runsToday) return runsToday === 1 ? t("1 run today from {active} of your {total} agents, {cost} estimated. Nothing needs you.", { active, total: live.agents.length, cost: usd(spendToday) }) : t("{n} runs today from {active} of your {total} agents, {cost} estimated. Nothing needs you.", { n: runsToday, active, total: live.agents.length, cost: usd(spendToday) });
    if (!live.up && scheduled) return t("Nothing has run today, and nothing will: schedules are off.");
    return t("Quiet so far today. Nothing needs you.");
  });
  // The day under the pointer in the week's bars; the line under them says it.
  let hoverDay = $state<string | null>(null);
  const dayWords = (d: { day: string; runs: number; asked: number; costUsd: number }) => `${new Date(d.day + "T12:00:00").toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric" })}: ${d.runs === 1 ? t("1 run") : t("{n} runs", { n: d.runs })}, ${d.asked === 0 ? t("never asked you") : d.asked === 1 ? t("asked you once") : t("asked you {n} times", { n: d.asked })}, ${usd(d.costUsd, week?.priced ?? true)}`;
  // "Tell an agent": pick one by name, write, send; the agent's page opens on its thread. Agents with a Garufile and
  // their setup done can be told things; the server says if one is busy or the demo.
  const talkable = $derived(live.agents.filter((a) => a.configured && a.status !== "needs-setup"));
  let to = $state("");
  let msg = $state("");
  // An unsent draft belongs to the agent it was written for: switching agents puts it away and brings back that
  // agent's own, so words meant for Tomay never go to Bea with one change of the picker.
  const drafts = new Map<string, string>();
  let lastTo = "";
  $effect(() => { const next = to; if (next === lastTo) return; drafts.set(lastTo, msg); msg = drafts.get(next) ?? ""; lastTo = next; });
  let sending = $state(false);
  let tellError = $state<string | null>(null);
  $effect(() => { if (talkable.length === 1 && !to) to = talkable[0]!.name; if (to && !talkable.some((a) => a.name === to)) to = ""; });
  async function tell() {
    const text = msg.trim();
    if (!to || !text || sending) return;
    sending = true; tellError = null;
    try {
      await api.send(to, text);
      msg = ""; drafts.delete(to);
      live.tick++;
      location.hash = href("agent", to);
    } catch (e) { tellError = errorText(e); } finally { sending = false; }
  }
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

  {#if live.loaded && attention.length}
    <!-- The next useful thing to do, before the day: a sign-in about to end, an agent without its setup, the phone's way in
         gone, schedules off. Each line opens where it is fixed. An ask waiting still comes right under, in Needs you. -->
    <div class="panel-raised rise px-4 py-3" role="region" aria-label={t("Needs a look")}>
      <h2 class="label label-ask mb-1.5">{t("Needs a look")}</h2>
      <div class="space-y-1">
        {#each attention as h, i (i)}
          <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-[14px] text-fg-2">
            {#if h.to}<a href={h.to} class="tap flex min-w-0 items-start gap-2.5 hover:text-fg"><span class="dot mt-[7px]" style="background: var(--color-ask)"></span><span class="[overflow-wrap:anywhere]">{h.text} ›</span></a>
            {:else}<span class="flex min-w-0 items-start gap-2.5"><span class="dot mt-[7px]" style="background: var(--color-ask)"></span><span class="[overflow-wrap:anywhere]">{h.text}</span></span>{/if}
            <!-- The sign-in itself, right here: one tap opens Google in a tab; the row goes once the live refresh shows it renewed. -->
            {#if h.signIn && !isApp && !live.demo}
              {@const key = `${h.signIn.agent}/${h.signIn.server}`}
              <button type="button" class="btn btn-primary !py-1 !text-[12.5px]" disabled={signingIn !== null} aria-label={t("Sign in to {server}", { server: h.signIn.server })} onclick={() => void signInNow(h.signIn!.agent, h.signIn!.server)}>{signingIn === key ? t("Waiting for the other tab…") : t("Sign in")}</button>
            {/if}
          </div>
        {/each}
        {#if signInError}<p class="text-[12.5px]" role="alert" style="color: var(--color-bad)">{signInError}</p>{/if}
      </div>
    </div>
  {/if}

  {#if live.loaded && !live.agents.length}
    <!-- A brand-new Garu: no Garufile under this folder yet. The faces say what is coming; the buttons are the way in. -->
    <div class="panel-raised rise p-6 sm:p-8">
      <div class="flex flex-col items-start gap-5 sm:flex-row sm:items-center sm:gap-6">
        <div class="flex flex-none -space-x-3" aria-hidden="true">
          <Mark name="tomay" kind="fox" size={52} /><Mark name="bea" kind="bee" size={52} /><Mark name="rook" kind="owl" size={52} /><Mark name="atlas" kind="octopus" size={52} /><Mark name="nudge" kind="rabbit" size={52} />
        </div>
        <div class="min-w-0 flex-1">
          <div class="text-[22px] font-extrabold tracking-tight">{t("No agents yet.")}</div>
          <p class="mt-1.5 max-w-[60ch] text-[14.5px] leading-snug text-fg-2">{t("An agent is one file: what it does, when it runs, and a rule for every tool it may touch. Nothing happens without a rule allowing it, or you approving it.")}</p>
          {#if isApp}
            <p class="mt-3 text-[13.5px] text-mute">{t("Agents are made on your computer; they show up here the moment one exists.")}</p>
          {:else if !live.demo}
            <div class="mt-4 flex flex-wrap items-center gap-3"><a href={href("new")} class="btn btn-primary">{t("New agent")}</a><span class="text-[13px] text-mute">{t("A few questions, then a Garufile; or bring one of Garu's own by name.")}</span></div>
          {/if}
        </div>
      </div>
    </div>
  {/if}

  {#if firstRun && live.agents.length && !isApp}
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

  {#if !live.loaded || live.agents.length}
  <div class="grid items-start gap-7 lg:grid-cols-[minmax(0,1fr)_300px]">
    <div class="min-w-0 space-y-7">
      {#if live.pending.length || live.suggestions.length}
        <div class="space-y-3">
          <h2 class="label label-ask">{t("Needs you")}</h2>
          {#each live.pending as r (r.id)}<ReviewCard req={r} />{/each}
          {#each live.suggestions.slice(0, 2) as s (s.id)}<SuggestionCard {s} />{/each}
        </div>
      {/if}

      {#if talkable.length}
        <!-- Tell an agent: pick one by name, write, send; its page opens on the thread, where the reply lands. The name in its color, no face. -->
        <form class="panel rise flex flex-wrap items-center gap-x-2.5 gap-y-2 px-3 py-2.5 sm:flex-nowrap" onsubmit={(e) => { e.preventDefault(); void tell(); }} aria-label={t("Tell an agent")}>
          <label class="flex flex-none items-center">
            <select class="field !w-auto !min-h-[38px] !py-1.5 !text-[13.5px] font-semibold" bind:value={to} aria-label={t("Which agent")} style={to ? `color: ${colorOf(to)}` : ""}>
              <option value="">{t("Tell…")}</option>
              {#each talkable as a (a.name)}<option value={a.name}>{a.name}</option>{/each}
            </select>
          </label>
          <input class="field min-w-0 flex-1 !min-h-[38px] !py-1.5 !text-[13.5px]" placeholder={to ? t("Tell {name} something…", { name: to }) : t("Pick an agent, then tell it something…")} aria-label={to ? t("Tell {name} something…", { name: to }) : t("Pick an agent, then tell it something…")} bind:value={msg} disabled={!to || sending} />
          <button type="submit" class="btn btn-primary flex-none !py-1.5 !text-[13px]" disabled={!to || !msg.trim() || sending} aria-label={to ? t("Send to {name}", { name: to }) : t("Send")}>{sending ? t("Sending…") : t("Send")}</button>
          {#if tellError}<span role="alert" class="basis-full text-[12.5px]" style="color: var(--color-bad)">{tellError}</span>{/if}
        </form>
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
            <!-- The day as a track: the runs as dots at their hours, now as a line, what's still to come ahead. -->
            <div class="px-4 pb-3 pt-4"><DayTrack runs={runsOf} agents={live.agents} {routines} /></div>
            {#each workingUnlisted as a (a.name)}
              <a href={href("agent", a.name)} class="row flex flex-wrap items-center gap-x-3.5 gap-y-1 px-4 py-3 sm:flex-nowrap">
                <span class="min-w-0 flex-1 truncate font-bold sm:w-[88px] sm:flex-none" style="color: {colorOf(a.name)}">{a.name}</span>
                <span class="order-last min-w-0 basis-full text-[14px] leading-snug text-fg-2 sm:order-none sm:basis-0 sm:flex-1">{statusLine(a)}</span>
                <span class="tag tag-ok">{t("working now")}</span>
              </a>
            {/each}
            {#each groups as g (g[0]!.agent + g[0]!.runId)}
              {@const r = g[0]!}
              {@const tag = g.length > 1 ? null : rowTag(r)}
              <a href={g.length > 1 ? `${href("runs")}?day=${localDay(new Date(ticker.now))}&agent=${encodeURIComponent(r.agent)}` : href("run", r.agent, r.runId)} class="row flex flex-wrap items-center gap-x-3.5 gap-y-1 px-4 py-3 sm:flex-nowrap">
                <span class="min-w-0 flex-1 truncate font-bold sm:w-[88px] sm:flex-none" style="color: {colorOf(r.agent)}">{r.agent}{#if g.length > 1}<span class="ml-1.5 text-[12px] font-semibold text-mute" title={t("{n} runs, the same result each time", { n: g.length })}>×{g.length}</span>{/if}</span>
                <span class="order-last min-w-0 basis-full text-[14px] leading-snug text-fg-2 line-clamp-2 sm:order-none sm:basis-0 sm:flex-1" title={r.summary ? oneLine(r.summary) : ""}>{rowText(r)}</span>
                {#if tag}<span class="tag {tag.cls}">{tag.text}</span>{/if}
                <span class="flex-none whitespace-nowrap text-right text-[13px] tabular-nums text-mute" class:sm:w-[72px]={g.length === 1}>{#if g.length > 1}{clock(g.at(-1)!.startedAt)} – {clock(r.startedAt)}{:else}{humanTime(r.startedAt)}{/if}</span>
              </a>
            {/each}
            {#if !workingUnlisted.length && !runsOf.length}
              <div class="px-4 py-4 text-[14px] text-mute">{live.up ? t("Nothing has run yet today.") : t("Nothing has run today, and nothing will: schedules are off.")}</div>
            {/if}
            {#if yesterday?.runs}
              <a href="{href('runs')}?day={yesterday.day}" class="row flex items-center gap-3.5 px-4 py-3 text-[13.5px] text-mute">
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
        {@const lit = hoverDay ? week.days.find((d) => d.day === hoverDay) ?? null : null}
        <div class="panel lift rise p-4">
          <div class="flex items-baseline justify-between gap-3">
            <h2 class="label">{t("This week")}</h2>
            <a href={href("runs")} class="tap text-[12.5px] text-mute hover:text-fg">{t("all runs")} ›</a>
          </div>
          <!-- A bar a day; hover or focus one and the line under the bars says that day; press it for its runs. -->
          <div class="mt-3 flex h-20 items-end gap-1.5" role="group" aria-label={t("Runs per day, this week")}>
            {#each week.days as d, i (d.day)}
              <a href="{href('runs')}?day={d.day}" class="group flex h-full flex-1 flex-col items-center justify-end gap-1 rounded-md outline-offset-2" aria-label={dayWords(d)}
                 onmouseenter={() => (hoverDay = d.day)} onmouseleave={() => (hoverDay = hoverDay === d.day ? null : hoverDay)} onfocus={() => (hoverDay = d.day)} onblur={() => (hoverDay = hoverDay === d.day ? null : hoverDay)}>
                <span class="w-full rounded-t-md rounded-b-sm transition-[filter] group-hover:brightness-125" style="height: {Math.round(ratio(d.runs, max) * 60)}px; min-height: 3px; background: {i === week.days.length - 1 ? 'var(--color-accent)' : d.asked ? 'color-mix(in oklab, var(--color-ask) 45%, var(--color-line-2))' : 'var(--color-line-2)'}"></span>
                <span class="text-[10.5px] text-mute" class:text-fg={hoverDay === d.day}>{new Date(d.day + "T12:00:00").toLocaleDateString(undefined, { weekday: "narrow" })}</span>
              </a>
            {/each}
          </div>
          <div class="mt-3 min-h-[20px] text-[13.5px] text-fg-2" aria-live="polite">
            {#if lit}<span class="font-bold text-fg">{new Date(lit.day + "T12:00:00").toLocaleDateString(undefined, { weekday: "long" })}</span> · {lit.runs === 1 ? t("1 run") : t("{n} runs", { n: lit.runs })} · {lit.asked === 0 ? t("never asked you") : lit.asked === 1 ? t("asked you once") : t("asked you {n} times", { n: lit.asked })} · {usd(lit.costUsd, week.priced)}
            {:else}<span class="font-bold text-fg">{week.runs === 1 ? t("1 run") : t("{n} runs", { n: week.runs })}</span> · {week.asked === 0 ? t("never asked you") : week.asked === 1 ? t("asked you once") : t("asked you {n} times", { n: week.asked })} · {t("{n} done without asking", { n: week.actions })}{/if}
          </div>
        </div>
      {/if}

      <div class="panel lift rise p-4">
        <div class="mb-2 flex items-baseline justify-between gap-3">
          <h2 class="label">{t("Spent")}</h2>
          <a href={href("cost")} class="tap text-[12.5px] text-mute hover:text-fg">{t("the month")} ›</a>
        </div>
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
                <span class="min-w-0 flex-1 leading-tight"><span class="font-bold" style="color: {colorOf(a.name)}">{a.name}</span><span class="block truncate text-[12.5px] text-mute">{cronLabel(a.cron)}</span></span><span class="flex-none text-fg-2">{until(a.nextRun)}</span>
              </a>
            {/each}
            {#each routinesUp.slice(0, 3) as r (r.id)}
              <a href={href("agent", r.agent)} class="flex items-center gap-2.5 text-[13.5px]" title={r.message}>
                <span class="min-w-0 flex-1 leading-tight"><span class="font-bold" style="color: {colorOf(r.agent)}">{r.agent}</span><span class="block truncate text-[12.5px] text-mute">{t("routine")} · {r.message}</span></span><span class="flex-none text-fg-2">{until(r.nextAt)}</span>
              </a>
            {/each}
          </div>
        </div>
      {/if}

      {#if live.loaded && health.some((h) => h.ok)}
        <!-- What is fine, in one green line; whatever is not sits at the top of the page, under "Needs a look". -->
        <div class="panel lift rise p-4">
          <h2 class="label mb-2.5">Garu</h2>
          <div class="flex items-start gap-2.5 text-[13.5px] text-fg-2"><span class="dot mt-[6px]" style="background: var(--color-ok)"></span><span>{attention.length ? health.filter((h) => h.ok).map((h) => h.text).join(", ") : t("All good: {what}.", { what: health.filter((h) => h.ok).map((h) => h.text).join(", ") })}</span></div>
        </div>
      {/if}
    </aside>
  </div>
  {/if}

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

