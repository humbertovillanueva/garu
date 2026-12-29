<script lang="ts">
  /**
   * Home answers four questions in five seconds: what happened while you were away (the brief), what needs you
   * (the asks and anything on hold), what the agents are doing (the highlights, routine folded), and what you can
   * ask for next (the composer, second on the page, type first). Everything that is a report rather than a decision
   * lives on its own page: the week and the spend on Cost, the day's timeline on Runs, health in Settings.
   */
  import { api, live, loader, agentByName, errorText } from "../lib/api.svelte";
  import { href } from "../lib/router.svelte";
  import { longDate, until, humanTime, clock, localDay, cronLabel } from "../lib/format";
  import { KIND_COLOR, NO_FACE_COLOR } from "../lib/colors";
  import Mark from "../lib/components/Mark.svelte";
  import ReviewCard from "../lib/components/ReviewCard.svelte";
  import SuggestionCard from "../lib/components/SuggestionCard.svelte";
  import Skeleton from "../lib/components/Skeleton.svelte";
  import Logo from "../lib/components/Logo.svelte";
  import Icon from "../lib/components/Icon.svelte";
  import type { RunSummary, Agent } from "../lib/types";
  import { isApp } from "../lib/server.svelte";
  import { t, parts } from "../lib/i18n.svelte";
  import { ticker } from "../lib/clock.svelte";
  import { describeAsk } from "../lib/asks";
  import { briefOf, type Sentence } from "../lib/brief";
  import { routeTask, roleOf } from "../lib/route";
  import { foldRuns, quietRun } from "../lib/runs";
  import { blockedQualifier, failureWords } from "../lib/runwords";
  import { headline } from "../lib/text";

  // ---- today's runs, newest first, with the outcome on each
  const startOfDay = $derived.by(() => { const d = new Date(ticker.now); d.setHours(0, 0, 0, 0); return d.toISOString(); });
  let todayRuns = $state<RunSummary[] | null>(null);
  const loadRuns = loader();
  $effect(() => { live.tick; const since = startOfDay; loadRuns(api.runs(undefined, { since }), (r) => (todayRuns = r), () => {}); });
  const runsOf = $derived((todayRuns ?? []).filter((r) => r.startedAt >= startOfDay));
  let routines = $state<import("../lib/types").Routine[]>([]);
  $effect(() => { live.tick; void api.routines().then((r) => (routines = r.routines.filter((x) => x.nextAt))).catch(() => (routines = [])); });

  const greeting = $derived.by(() => { const hour = new Date(ticker.now).getHours(); return hour < 5 ? t("Still up") : hour < 12 ? t("Good morning") : hour < 18 ? t("Good afternoon") : t("Good evening"); });
  const colorOf = (name: string) => { const k = agentByName(name)?.persona?.kind; return k ? KIND_COLOR[k] : NO_FACE_COLOR; };
  const cap = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

  // ---- what wants the owner: agents on hold (a sign-in gone, a key missing, a pause), the phone's way in, schedules
  const held = $derived(live.agents.filter((a) => a.configured && a.availability && !a.availability.canRun));
  const signIns = $derived(held.flatMap((a) => a.availability.reasons.filter((r) => r.kind === "signin").map((r) => ({ agent: a.name, server: r.server ?? "", text: r.text }))));
  const otherHolds = $derived(held.flatMap((a) => a.availability.reasons.filter((r) => r.kind !== "signin").map((r) => ({ agent: a.name, text: r.text }))));
  const attention = $derived(signIns.length + otherHolds.length + (live.reach ? 1 : 0) + (!live.up && live.agents.some((a) => a.cron) ? 1 : 0));

  // ---- the brief
  const upcoming = $derived.by(() => {
    const agents = live.agents.filter((a) => a.nextRun && a.status !== "needs-setup" && !a.paused && a.availability?.canRun !== false).map((a) => ({ agent: a.name, at: a.nextRun!, what: roleOf(a) ? t("{agent} · {role}", { agent: cap(a.name), role: roleOf(a) }) : cap(a.name), href: href("agent", a.name) }));
    const rs = routines.map((r) => ({ agent: r.agent, at: r.nextAt!, what: r.message, href: href("agent", r.agent) }));
    return [...agents, ...rs].sort((x, y) => x.at.localeCompare(y.at)).slice(0, 3);
  });
  const brief = $derived<Sentence[]>(briefOf({
    asks: live.pending.map((p) => ({ agent: p.agent, phrase: describeAsk({ tool: p.tool, args: p.args }, t).phrase, href: href("inbox") })),
    agents: live.agents.filter((a) => a.configured),
    runs: runsOf.filter((r) => !signIns.some((s) => s.agent === r.agent && r.status !== "ok")).map((r) => ({ agent: r.agent, runId: r.runId, status: r.status, offline: r.offline, outcome: r.outcome, ...(r.status !== "ok" && r.summary ? { why: failureWords(r.summary) } : {}), href: href("run", r.agent, r.runId) })),
    next: upcoming[0] ? { agent: upcoming[0].agent, when: until(upcoming[0].at) } : null,
    t,
  }));

  // ---- the composer: type first; the words pick the agent; nothing goes out without "Send to {agent}"
  let text = $state("");
  let pick = $state<string | null>(null);
  let sending = $state(false);
  let sendError = $state<string | null>(null);
  const talkable = $derived(live.agents.filter((a) => a.configured));
  const route = $derived(routeTask(text, talkable));
  const picked = $derived(pick ? agentByName(pick) ?? null : null);
  /** The agent a send would go to: the manual pick, or the route's one clear fit. */
  const target = $derived(picked ?? (route.kind === "one" ? route.agent as Agent : null));
  const targetBlocked = $derived(target && target.availability && !target.availability.canRun ? target.availability.reasons[0]! : null);
  const SUGGESTED: [string, string][] = [["Email", "Summarize my inbox"], ["Calendar", "Prepare me for today's meetings"], ["Markets", "How did my tickers close?"], ["GitHub", "Anything new on the repo?"], ["Notes", "Summarize the notes in my workspace"]];
  const suggestions = $derived(SUGGESTED.filter(([role]) => talkable.some((a) => roleOf(a) === role && a.availability?.canRun !== false)).slice(0, 3).map(([, s]) => s));
  async function send() {
    const body = text.trim();
    if (!target || !body || sending || targetBlocked) return;
    sending = true; sendError = null;
    try {
      await api.send(target.name, body);
      text = ""; pick = null;
      live.tick++;
      location.hash = href("agent", target.name);
    } catch (e) { sendError = errorText(e); } finally { sending = false; }
  }
  // ---- sign in from here, the same loopback flow as the agent's page; the typed request stays through it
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
    } catch (e) { tab?.close(); signInError = errorText(e); signingIn = null; }
  }
  $effect(() => { if (signingIn && !signIns.some((s) => `${s.agent}/${s.server}` === signingIn)) signingIn = null; });

  // ---- highlights: outcomes, newest first, one row per run; quiet repeats and "nothing new" fold into one line
  const groups = $derived(foldRuns(runsOf.filter((r) => !signIns.some((s) => s.agent === r.agent && r.status !== "ok"))));
  const routine = $derived(groups.filter((g) => g.length > 1 || (quietRun(g[0]!) && /^(nothing new|no change|nothing to report|ok|done)\b/i.test(g[0]!.outcome?.summary ?? g[0]!.summary ?? ""))));
  const notable = $derived(groups.filter((g) => !routine.includes(g)));
  let showRoutine = $state(false);
  /** The row's sentence: the outcome, or for a run that stopped, why, in the reader's words. */
  const summaryOf = (r: RunSummary) => (r.status !== "ok" && r.status !== "running" && r.status !== "parked" && !r.offline && r.summary ? t("Couldn't finish: {why}.", { why: failureWords(r.summary) }) : r.outcome?.summary || (r.summary ? headline(r.summary) : ""));
  const needsSetup = $derived(live.agents.filter((a) => a.status === "needs-setup"));
  // The starters for a Garu with no agents: the use in the owner's words, the agent that does it.
  const starters = $derived<{ use: string; name: string; kind: "bee" | "fox" | "bear" | "owl" }[]>([
    { use: t("Organize my email"), name: "bea", kind: "bee" },
    { use: t("Prepare me for my meetings"), name: "tomay", kind: "fox" },
    { use: t("Watch my investments"), name: "bull", kind: "bear" },
    { use: t("Keep an eye on my repo"), name: "rook", kind: "owl" },
  ]);
  const totalRuns = $derived(live.agents.reduce((s, a) => s + a.runs, 0));
  const firstRun = $derived(live.loaded && live.agents.length > 0 && totalRuns < 3);
</script>

<section class="mx-auto max-w-[1180px] space-y-8">
  <!-- The brief: the greeting and the day in three or four ranked sentences. -->
  <div class="rise">
    <h1 class="display">{live.you ? t("{greeting}, {name}.", { greeting, name: live.you }) : `${greeting}.`}</h1>
    {#if !live.loaded}
      <p class="brief mt-3">{t("Loading your agents…")}</p>
    {:else if !live.agents.length}
      <p class="brief mt-3">{t("Garu runs small agents on your computer, on a schedule, and asks you before anything leaves it. Say what you'd like taken care of, or pick a starter below.")}</p>
    {:else}
      <p class="brief mt-3">{#each brief as s, i (i)}{#if i}{" "}{/if}<span class:text-fg={s.kind === "decision" || s.kind === "hold"}>{#each s.parts as p, k (k)}{#if p.href}<a href={p.href} class:strong={p.strong}>{p.text}</a>{:else if p.strong}<strong>{p.text}</strong>{:else}{p.text}{/if}{/each}</span>{/each}</p>
    {/if}
    <p class="mt-2 text-[13px] text-mute">{longDate(new Date(ticker.now))}</p>
  </div>

  <!-- The composer: the central interaction. Type what you want done; the words name who does it; you confirm. -->
  {#if live.loaded && (talkable.length || !live.agents.length) && !live.demo}
    <form class="composer rise" class:lit={text.trim().length > 0} onsubmit={(e) => { e.preventDefault(); void send(); }} aria-label={t("Ask for something")}>
      <div class="flex items-center gap-3 px-4 py-2">
        <span class="flex-none opacity-80" aria-hidden="true"><Logo size={22} /></span>
        <input class="min-w-0 flex-1 bg-transparent py-2 text-[16px] text-fg outline-none placeholder:text-mute" placeholder={t("What would you like me to take care of?")} aria-label={t("What would you like me to take care of?")} bind:value={text} disabled={sending || !talkable.length} />
        {#if target && !targetBlocked && text.trim()}
          <button type="submit" class="send btn btn-primary flex-none !px-4 !py-2 !text-[13.5px]" disabled={sending} aria-label={t("Send to {name}", { name: target.name })}>{sending ? t("Sending…") : t("Send to {name}", { name: cap(target.name) })} <span aria-hidden="true">→</span></button>
        {/if}
      </div>
      {#if text.trim()}
        <!-- Who would take it, and why, in one line; or what stands in the way; or a choice. -->
        <div class="flex flex-wrap items-center gap-x-3 gap-y-2 border-t hairline px-4 py-2.5 text-[13.5px] text-fg-2">
          {#if !talkable.length}
            <span>{t("No agent is set up yet. Pick a starter below and it takes this on.")}</span>
          {:else if targetBlocked && target}
            <span class="flex items-center gap-2"><Mark name={target.name} size={22} /><span>{targetBlocked.kind === "signin" ? t("{agent} needs {server} for this, and that sign-in isn't live. Reconnect it and your request stays right here.", { agent: cap(target.name), server: targetBlocked.server ?? "" }) : cap(targetBlocked.text)}</span></span>
            {#if targetBlocked.kind === "signin" && !isApp}<button type="button" class="btn btn-primary !py-1.5 !text-[13px]" disabled={signingIn !== null} onclick={() => void signInNow(target!.name, targetBlocked!.server ?? "")}>{signingIn === `${target.name}/${targetBlocked.server}` ? t("Waiting for the other tab…") : t("Reconnect {server}", { server: targetBlocked.server ?? "" })}</button>{/if}
            <button type="button" class="tap text-mute hover:text-fg" onclick={() => (pick = pick ? null : "")}>{t("Someone else")}</button>
          {:else if target}
            <span class="flex items-center gap-2"><Mark name={target.name} size={22} /><span><b class="font-semibold" style="color: {colorOf(target.name)}">{cap(target.name)}</b>{#if roleOf(target)} · {roleOf(target)}{/if}{#if picked} · {t("your pick")}{:else} · {t("would take this")}{/if}</span></span>
            {#if picked}<button type="button" class="tap text-mute hover:text-fg" onclick={() => (pick = null)}>{t("Let Garu pick")}</button>{:else}<button type="button" class="tap text-mute hover:text-fg" onclick={() => (pick = "")}>{t("Someone else")}</button>{/if}
          {:else if route.kind === "many"}
            <span>{t("A few could take this:")}</span>
            {#each route.agents as a (a.name)}<button type="button" class="chip hover:text-fg" onclick={() => (pick = a.name)}><Mark name={a.name} size={16} />{a.name}{#if roleOf(a)} · {roleOf(a)}{/if}</button>{/each}
          {:else}
            <span>{t("No agent of yours does this yet.")}</span>
            <button type="button" class="tap text-mute hover:text-fg" onclick={() => (pick = "")}>{t("Choose one anyway")}</button>
            {#if !isApp}<a href={href("new")} class="tap text-mute hover:text-fg">{t("Make one for it")}</a>{/if}
          {/if}
        </div>
        {#if pick === ""}
          <div class="flex flex-wrap gap-1.5 border-t hairline px-4 py-2.5">
            {#each talkable as a (a.name)}<button type="button" class="chip hover:text-fg" disabled={a.availability?.canRun === false} title={a.availability?.reasons[0]?.text} onclick={() => (pick = a.name)}><Mark name={a.name} size={16} />{a.name}{#if roleOf(a)} · {roleOf(a)}{/if}</button>{/each}
          </div>
        {/if}
      {:else if suggestions.length}
        <div class="flex gap-1.5 overflow-x-auto border-t hairline px-4 py-2.5 [scrollbar-width:none]">
          {#each suggestions as s (s)}<button type="button" class="chip flex-none hover:text-fg" onclick={() => (text = s)}>{s}</button>{/each}
        </div>
      {/if}
      {#if sendError || signInError}<p class="border-t hairline px-4 py-2 text-[12.5px]" role="alert" style="color: var(--color-bad)">{sendError ?? signInError}</p>{/if}
    </form>
  {/if}

  <!-- A brand-new Garu: the starters. -->
  {#if live.loaded && !live.agents.length}
    <div class="rise">
      <h2 class="heading">{t("What would you like help with?")}</h2>
      <div class="mt-3 divide-y divide-line border-y hairline">
        {#each starters as st (st.name)}
          <a href={href("new")} class="row flex items-center gap-4 py-3.5">
            <Mark name={st.name} kind={st.kind} size={40} />
            <span class="min-w-0 flex-1"><span class="block text-[15px] font-semibold">{st.use}</span><span class="block text-[13px] text-mute">{st.name}</span></span>
            {#if !isApp}<span class="text-[13px] text-mute">{t("Set up")} ›</span>{/if}
          </a>
        {/each}
        <a href={href("new")} class="row flex items-center gap-4 py-3.5">
          <span class="grid h-10 w-10 flex-none place-items-center rounded-full border border-dashed text-mute" style="border-color: var(--color-line-2)">+</span>
          <span class="min-w-0 flex-1"><span class="block text-[15px] font-semibold">{t("Build my own")}</span><span class="block text-[13px] text-mute">{t("A few questions; Garu writes the file.")}</span></span>
        </a>
      </div>
      {#if isApp}<p class="mt-3 text-[13px] text-mute">{t("Agents are made on your computer; they show up here the moment one exists.")}</p>{/if}
    </div>
  {/if}

  <!-- Needs attention: the asks, then what is on hold and the one action that fixes it. -->
  {#if live.loaded && (live.pending.length || live.suggestions.length || attention)}
    <div class="rise space-y-3">
      <h2 class="heading" style="color: var(--color-ask)">{t("Needs attention")}</h2>
      {#each live.pending as r (r.id)}<ReviewCard req={r} />{/each}
      {#each live.suggestions.slice(0, 2) as s (s.id)}<SuggestionCard {s} />{/each}
      {#if signIns.length}
        {@const names = [...new Set(signIns.map((s) => cap(s.agent)))]}
        <div class="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border hairline px-4 py-3" style="border-color: color-mix(in oklab, var(--color-ask) 35%, var(--color-line))">
          <p class="min-w-0 flex-1 basis-[280px] text-[14px] text-fg-2">
            <b class="font-semibold text-fg">{signIns.length === 1 ? t("A sign-in needs renewing: {what}.", { what: `${names[0]}'s ${signIns[0]!.server}` }) : t("{n} sign-ins need renewing: {what}.", { n: signIns.length, what: signIns.map((s) => `${cap(s.agent)}'s ${s.server}`).join(", ") })}</b>
            {" "}{names.length === 1 ? t("{agents} is on hold until then.", { agents: names[0]! }) : t("{agents} are on hold until then.", { agents: names.join(", ") })}
          </p>
          <div class="flex flex-wrap gap-2">
            {#each signIns as s (s.agent + s.server)}
              {#if isApp}<a href={href("agent", s.agent)} class="btn !py-1.5 !text-[13px]">{s.agent} ›</a>
              {:else}<button type="button" class="btn btn-primary !py-1.5 !text-[13px]" disabled={signingIn !== null} aria-label={t("Reconnect {server} for {agent}", { server: s.server, agent: s.agent })} onclick={() => void signInNow(s.agent, s.server)}>{signingIn === `${s.agent}/${s.server}` ? t("Waiting for the other tab…") : t("Reconnect {server}", { server: s.server })}</button>{/if}
            {/each}
          </div>
          {#if isApp}<p class="basis-full text-[12.5px] text-mute">{t("Sign in again on your computer.")}</p>{/if}
        </div>
      {/if}
      {#each otherHolds as h, i (i)}
        <a href={href("agent", h.agent)} class="flex items-start gap-2.5 text-[14px] text-fg-2 hover:text-fg"><span class="dot mt-[7px]" style="background: var(--color-ask)"></span><span>{cap(h.text)} ›</span></a>
      {/each}
      {#if live.reach}<a href={href("settings")} class="flex items-start gap-2.5 text-[14px] text-fg-2 hover:text-fg"><span class="dot mt-[7px]" style="background: var(--color-ask)"></span><span>{t("your phone can't reach this computer; Tailscale stopped {when}", { when: humanTime(live.reach.since) })} ›</span></a>{/if}
      {#if !live.up && live.agents.some((a) => a.cron)}<a href={href("settings")} class="flex items-start gap-2.5 text-[14px] text-fg-2 hover:text-fg"><span class="dot mt-[7px]" style="background: var(--color-ask)"></span><span>{isApp ? t("schedules off; start Garu on your computer with the login service") : t("schedules off; start Garu with --up or the login service")} ›</span></a>{/if}
    </div>
  {/if}

  {#if firstRun && !isApp}
    <div class="rise rounded-xl border hairline p-5">
      <div class="mb-1 text-[15px] font-semibold">{t("Welcome. Three steps to your first agent.")}</div>
      <p class="mb-4 text-[13.5px] text-fg-2">{t("Garu runs agents that can only act through a policy you wrote. Nothing happens without a rule allowing it, or you approving it.")}</p>
      <ol class="grid gap-3 text-[13.5px] sm:grid-cols-3">
        {#if agentByName("pip")}
          <li><div class="mono mb-1 text-[11px] text-mute">1</div><div class="font-medium">{t("Run pip")}</div><div class="mt-0.5 text-fg-2">{#each parts("Open {agent} and press {button}.", { agent: "pip", button: t("Run now") }) as p}{#if p.name === "agent"}<a class="underline hover:text-fg" href={href("agent", "pip")}>{p.text}</a>{:else if p.name === "button"}<span class="font-medium text-fg">{p.text}</span>{:else}{p.text}{/if}{/each} {t("It reads a notes file and asks before writing a summary.")}</div></li>
        {:else}
          <li><div class="mono mb-1 text-[11px] text-mute">1</div><div class="font-medium">{t("Run an example")}</div><div class="mt-0.5 text-fg-2">{#each parts("pip, the example agent, lives in {path} in the Garu repository. Copy that folder under this one and it shows up here.", { path: "examples/pip" }) as p}{#if p.name}<span class="mono">{p.text}</span>{:else}{p.text}{/if}{/each} {t("It reads a notes file and asks before writing a summary.")}</div></li>
        {/if}
        <li><div class="mono mb-1 text-[11px] text-mute">2</div><div class="font-medium">{t("Approve it")}</div><div class="mt-0.5 text-fg-2">{t("The pause is the product. Approve once, approve for 24h, or decline with a note it reads.")}</div></li>
        <li><div class="mono mb-1 text-[11px] text-mute">3</div><div class="font-medium">{t("Make your own")}</div><div class="mt-0.5 text-fg-2">{#each parts("{command} asks what it should do and writes a Garufile with a closed policy.", { command: "npm run garu -- new" }) as p}{#if p.name}<span class="mono">{p.text}</span>{:else}{p.text}{/if}{/each}</div></li>
      </ol>
    </div>
  {/if}

  {#if live.loaded && live.agents.length}
    <div class="grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_280px]">
      <!-- Highlights: what the agents did today, one outcome per row; routine folded into one line. -->
      <div class="min-w-0">
        <div class="flex items-baseline justify-between gap-3">
          <h2 class="heading">{t("Highlights")}</h2>
          <a href="{href('runs')}?day={localDay(new Date(ticker.now))}" class="tap text-[13px] text-mute hover:text-fg">{t("All runs")} ›</a>
        </div>
        {#if todayRuns === null}
          <div class="mt-3"><Skeleton rows={3} h={56} /></div>
        {:else if !notable.length && !routine.length}
          <p class="mt-3 text-[14px] text-mute">{live.up ? t("Nothing has run yet today.") : t("Nothing has run today, and nothing will: schedules are off.")}</p>
        {:else}
          <div class="mt-1 divide-y divide-line">
            {#each notable as g (g[0]!.agent + g[0]!.runId)}
              {@const r = g[0]!}
              <a href={href("run", r.agent, r.runId)} class="row -mx-2 block rounded-lg px-2 py-3.5">
                <div class="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
                  <span class="text-[14px] font-bold" style="color: {colorOf(r.agent)}">{cap(r.agent)}</span>
                  <span class="text-[12.5px] tabular-nums text-mute">{clock(r.startedAt)}</span>
                  {#if r.status === "running"}<span class="tag tag-ok">{t("working now")}</span>
                  {:else if r.status !== "ok" && !r.offline}<span class="tag tag-bad">{t("couldn't finish")}</span>
                  {:else if r.offline}<span class="tag">{t("no network")}</span>{/if}
                  {#if r.toolCalls.block}<span class="tag tag-bad">{blockedQualifier(r.toolCalls.block)}</span>{/if}
                </div>
                <p class="mt-1 text-[15px] leading-snug text-fg">{summaryOf(r) || (r.status === "running" ? t("running") : t("done"))}</p>
                {#if r.outcome?.metrics.length}
                  <dl class="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-[13px]">
                    {#each r.outcome.metrics.slice(0, 6) as [k, v] (k)}<div class="flex gap-1.5"><dt class="text-mute">{k}</dt><dd class="font-semibold tabular-nums">{v}</dd></div>{/each}
                  </dl>
                {/if}
                <!-- A failed run's derived attention is the error itself, already said above in words. -->
                {#each (r.outcome?.attention ?? []).filter((l) => l !== r.summary && !(r.status !== "ok" && !r.outcome?.reported)).slice(0, 2) as line, i (i)}
                  <p class="mt-1.5 border-l-2 pl-3 text-[13.5px] text-fg-2" style="border-color: var(--color-ask)">{line}</p>
                {/each}
              </a>
            {/each}
            {#if routine.length}
              {@const n = routine.reduce((s, g) => s + g.length, 0)}
              <div class="py-3">
                <button type="button" class="tap flex items-center gap-2 text-[13.5px] text-mute hover:text-fg" aria-expanded={showRoutine} onclick={() => (showRoutine = !showRoutine)}>
                  <span class="inline-block transition-transform" style="transform: rotate({showRoutine ? 90 : 0}deg)"><Icon name="chevron" size={14} /></span>
                  {n === 1 ? t("1 routine check, nothing new") : t("{n} routine checks, nothing new", { n })}
                </button>
                {#if showRoutine}
                  <ul class="mt-2 space-y-1 pl-6 text-[13px] text-mute">
                    {#each routine as g (g[0]!.agent + g[0]!.runId)}
                      <li><a href={href("run", g[0]!.agent, g[0]!.runId)} class="hover:text-fg"><span class="font-semibold" style="color: {colorOf(g[0]!.agent)}">{g[0]!.agent}</span>{#if g.length > 1} ×{g.length}{/if} · {summaryOf(g[0]!)} · {g.length > 1 ? `${clock(g.at(-1)!.startedAt)} – ${clock(g[0]!.startedAt)}` : clock(g[0]!.startedAt)}</a></li>
                    {/each}
                  </ul>
                {/if}
              </div>
            {/if}
          </div>
        {/if}
      </div>

      <!-- Up next: at most three, in words. -->
      <aside class="min-w-0">
        <div class="flex items-baseline justify-between gap-3">
          <h2 class="heading">{t("Up next")}</h2>
          <a href={href("agents")} class="tap text-[13px] text-mute hover:text-fg">{t("All schedules")} ›</a>
        </div>
        {#if !live.up && live.agents.some((a) => a.cron)}
          <p class="mt-3 text-[14px] text-mute">{t("Schedules are off, so nothing is coming up.")}</p>
        {:else if !upcoming.length}
          <p class="mt-3 text-[14px] text-mute">{t("Nothing is on the schedule.")}</p>
        {:else}
          <div class="mt-1 divide-y divide-line">
            {#each upcoming as u (u.agent + u.at)}
              <a href={u.href} class="row -mx-2 flex items-baseline gap-3 rounded-lg px-2 py-3 text-[14px]">
                <span class="w-[72px] flex-none tabular-nums text-mute">{localDay(u.at) === localDay(new Date(ticker.now)) ? clock(u.at) : humanTime(u.at)}</span>
                <span class="min-w-0 flex-1 truncate text-fg-2">{u.what}</span>
              </a>
            {/each}
          </div>
        {/if}
      </aside>
    </div>
  {/if}
</section>

<style>
  .strong { font-weight: 600; color: var(--color-fg); }
</style>
