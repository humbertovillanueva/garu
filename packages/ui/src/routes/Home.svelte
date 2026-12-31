<script lang="ts">
  /**
   * Home answers four questions in five seconds: what happened while you were away (the brief), what needs you
   * (the asks, what is on hold, a job missed that can run again), what the agents did (the highlights, routine
   * folded), and what you can ask for next (the composer, second on the page, type first). What is true now comes
   * from the agents (a sign-in gone, a key missing), never from an old run's words; a failure a later run made good
   * leaves Home and stays in Runs (`lib/reconcile.ts`). Everything that is a report rather than a decision lives on
   * its own page: the week and the spend on Cost, the day's timeline on Runs, health in Settings.
   */
  import { api, live, loader, agentByName, errorText } from "../lib/api.svelte";
  import { href } from "../lib/router.svelte";
  import { longDate, until, humanTime, clock, localDay } from "../lib/format";
  import { KIND_COLOR, NO_FACE_COLOR } from "../lib/colors";
  import Mark from "../lib/components/Mark.svelte";
  import ReviewCard from "../lib/components/ReviewCard.svelte";
  import SuggestionCard from "../lib/components/SuggestionCard.svelte";
  import Skeleton from "../lib/components/Skeleton.svelte";
  import Logo from "../lib/components/Logo.svelte";
  import Icon from "../lib/components/Icon.svelte";
  import type { RunSummary, Agent, Routine } from "../lib/types";
  import { isApp } from "../lib/server.svelte";
  import { t, parts } from "../lib/i18n.svelte";
  import { ticker } from "../lib/clock.svelte";
  import { describeAsk } from "../lib/asks";
  import { briefOf, QUIET, type Sentence } from "../lib/brief";
  import { routeTask, roleOf, fitScore } from "../lib/route";
  import { reconcile } from "../lib/reconcile";
  import { jobOf, serviceName, roleWords } from "../lib/jobs";
  import { foldRuns, quietRun } from "../lib/runs";
  import { blockedQualifier, runLine, unconfirmedLine } from "../lib/runwords";
  import { headline } from "../lib/text";

  // ---- today's runs, newest first, with the outcome on each
  const startOfDay = $derived.by(() => { const d = new Date(ticker.now); d.setHours(0, 0, 0, 0); return d.toISOString(); });
  let todayRuns = $state<RunSummary[] | null>(null);
  const loadRuns = loader();
  $effect(() => { live.tick; const since = startOfDay; loadRuns(api.runs(undefined, { since }), (r) => (todayRuns = r), () => {}); });
  const runsOf = $derived((todayRuns ?? []).filter((r) => r.startedAt >= startOfDay));
  let routines = $state<Routine[]>([]);
  $effect(() => { live.tick; void api.routines().then((r) => (routines = r.routines.filter((x) => x.nextAt))).catch(() => (routines = [])); });

  // A phone: the brief leads with one sentence and folds the rest, the box asks in two words, the buttons fill the row.
  let narrow = $state(false);
  $effect(() => { const mq = window.matchMedia("(max-width: 639px)"); const f = () => (narrow = mq.matches); f(); mq.addEventListener("change", f); return () => mq.removeEventListener("change", f); });
  let moreBrief = $state(false);
  const greeting = $derived.by(() => { const hour = new Date(ticker.now).getHours(); return hour < 5 ? t("Still up") : hour < 12 ? t("Good morning") : hour < 18 ? t("Good afternoon") : t("Good evening"); });
  const colorOf = (name: string) => { const k = agentByName(name)?.persona?.kind; return k ? KIND_COLOR[k] : NO_FACE_COLOR; };
  const cap = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);
  const configured = $derived(live.agents.filter((a) => a.configured));

  // ---- what is true now: holds from the agents, failures reconciled against later runs
  const now = $derived(reconcile({ runs: runsOf.map((r) => ({ agent: r.agent, runId: r.runId, startedAt: r.startedAt, status: r.status, offline: r.offline, summary: r.summary ?? undefined, trigger: r.trigger, href: href("run", r.agent, r.runId), ...(r.unconfirmed?.length ? { unconfirmed: true } : {}) })), agents: configured, t }));
  const signIns = $derived(now.holds.filter((h) => h.kind === "signin"));
  const otherHolds = $derived(now.holds.filter((h) => h.kind !== "signin"));
  const schedulesOff = $derived(!live.up && live.agents.some((a) => a.cron));
  const attention = $derived(live.pending.length + live.suggestions.length + now.holds.length + now.missed.length + (live.reach ? 1 : 0) + (schedulesOff ? 1 : 0));

  // ---- the brief
  const upcoming = $derived.by(() => {
    const agents = configured.filter((a) => a.nextRun && a.status !== "needs-setup" && !a.paused && a.availability?.canRun !== false).map((a) => ({ agent: a.name, at: a.nextRun!, what: jobOf(a, t).title, noun: t("{agent}'s {job}", { agent: cap(a.name), job: jobOf(a, t).noun }), href: href("agent", a.name) }));
    const rs = routines.map((r) => ({ agent: r.agent, at: r.nextAt!, what: r.message, noun: t("{agent}'s routine", { agent: cap(r.agent) }), href: href("agent", r.agent) }));
    return [...agents, ...rs].sort((x, y) => x.at.localeCompare(y.at)).slice(0, 3);
  });
  const brief = $derived<Sentence[]>(briefOf({
    asks: live.pending.map((p) => ({ agent: p.agent, phrase: describeAsk({ tool: p.tool, args: p.args }, t).phrase, href: href("inbox") })),
    holds: now.holds,
    missed: now.missed,
    runs: runsOf.filter((r) => !now.historical.has(r.runId)).map((r) => ({ agent: r.agent, runId: r.runId, status: r.status, offline: r.offline, outcome: r.outcome, href: href("run", r.agent, r.runId), ...(r.unconfirmed?.[0] ? { unconfirmed: unconfirmedLine(r.unconfirmed[0]) } : {}) })),
    next: upcoming[0] && !schedulesOff ? { what: upcoming[0].noun, when: until(upcoming[0].at), href: upcoming[0].href } : null,
    t,
  }));

  // ---- the composer: type first; the words pick the agent; nothing goes out without "Send to {agent}"
  let text = $state("");
  let pick = $state<string | null>(null);
  // The draft lives in this tab while you look at a run or the Inbox and come back; never in the address, never sent on return.
  const DRAFT_KEY = "garu.draft";
  let restored = $state(false);
  $effect(() => {
    if (restored) return;
    try { const d = JSON.parse(sessionStorage.getItem(DRAFT_KEY) ?? "null") as { text?: string; pick?: string | null } | null; if (d?.text) { text = d.text; pick = d.pick ?? null; requestAnimationFrame(grow); } } catch { /* a draft that can't be read is no draft */ }
    restored = true;
  });
  $effect(() => { if (!restored) return; try { if (text.trim()) sessionStorage.setItem(DRAFT_KEY, JSON.stringify({ text, pick })); else sessionStorage.removeItem(DRAFT_KEY); } catch { /* storage full or off: the draft just does not survive */ } });
  let sending = $state(false);
  let sendError = $state<string | null>(null);
  let box = $state<HTMLTextAreaElement | null>(null);
  const route = $derived(routeTask(text, configured));
  const picked = $derived(pick ? agentByName(pick) ?? null : null);
  /** The words' choice: one clear fit, or the fit that cannot run right now (the line then says what to fix). */
  const auto = $derived(route.kind === "one" || route.kind === "blocked" ? (route.agent as Agent) : null);
  /** The best fit among the agents that can run now: the one to suggest when a pick does not fit. Never a blocked one. */
  const bestFit = $derived.by(() => {
    const open = routeTask(text, configured.filter((a) => a.availability?.canRun !== false));
    return open.kind === "one" ? (open.agent as Agent) : open.kind === "many" ? (open.agents[0] as Agent) : null;
  });
  /** A pick the words fit far worse than another agent (one shared word against a real match): say so before offering to send. */
  const mismatch = $derived.by(() => {
    if (!picked || !text.trim() || !bestFit || bestFit.name === picked.name) return null;
    const mine = fitScore(text, picked);
    const best = fitScore(text, bestFit);
    return best >= 2 && mine < best * 0.4 ? bestFit : null;
  });
  const target = $derived(picked ?? auto);
  const targetBlocked = $derived(target && target.availability && !target.availability.canRun ? target.availability.reasons[0]! : null);
  // A pick is for this request: clearing the box clears it (a pick restored with a draft comes after this runs once).
  $effect(() => { if (restored && !text.trim() && pick !== null) pick = null; });
  const SUGGESTED = $derived<[string, string][]>([["Email", t("Summarize my inbox")], ["Calendar", t("Prepare me for today's meetings")], ["Markets", t("How did my tickers close?")], ["GitHub", t("Anything new on the repo?")], ["Linear", t("What's next in the backlog?")], ["Notes", t("Summarize the notes in my workspace")]]);
  const suggestions = $derived(SUGGESTED.filter(([role]) => configured.some((a) => roleOf(a) === role && a.availability?.canRun !== false)).slice(0, 3).map(([, s]) => s));
  const role = (a: { tools?: string[]; policy?: { list: { tool: string }[] } | null; description?: string }) => roleWords(roleOf(a), t);
  function grow() { const el = box; if (!el) return; el.style.height = "auto"; el.style.height = `${Math.min(el.scrollHeight, 180)}px`; }
  function onKey(e: KeyboardEvent) { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); void send(); } }
  async function send(anyway = false) {
    const body = text.trim();
    if (!target || !body || sending || targetBlocked || (mismatch && !anyway)) return;
    sending = true; sendError = null;
    try {
      await api.send(target.name, body);
      text = ""; pick = null; grow();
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
  // ---- run a missed job again, from here; never on its own
  let starting = $state<string | null>(null);
  let startError = $state("");
  async function runNow(agent: string) {
    if (starting) return;
    starting = agent; startError = "";
    try { await api.startRun(agent); live.tick++; } catch (e) { startError = errorText(e); } finally { starting = null; }
  }

  // ---- highlights: what finished today, one outcome per run; failures live under attention or in Runs, not here
  const finished = $derived(runsOf.filter((r) => !now.historical.has(r.runId) && (r.status === "ok" || r.status === "running") && !r.offline));
  const groups = $derived(foldRuns(finished));
  const routine = $derived(groups.filter((g) => g.length > 1 || (quietRun(g[0]!) && QUIET.test((g[0]!.outcome?.summary ?? g[0]!.summary ?? "").trim()))));
  const notable = $derived(groups.filter((g) => !routine.includes(g)));
  let showRoutine = $state(false);
  const summaryOf = (r: RunSummary) => (r.status === "ok" && !r.unconfirmed?.length && !r.outcome?.summary && r.summary ? headline(r.summary) : runLine(r));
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

<section class="mx-auto max-w-[1180px] space-y-10">
  <!-- The brief: the greeting and the day in a few sentences to its owner. -->
  <div class="rise">
    <h1 class="display max-sm:text-[28px]">{live.you ? t("{greeting}, {name}.", { greeting, name: live.you }) : `${greeting}.`}</h1>
    {#if !live.loaded}
      <p class="brief mt-3">{t("Loading your agents…")}</p>
    {:else if !live.agents.length}
      <p class="brief mt-3">{t("Garu runs small agents on your computer, on a schedule, and asks you before anything leaves it. Say what you'd like taken care of, or pick a starter below.")}</p>
    {:else}
      {@const shown = narrow && !moreBrief ? brief.slice(0, 1) : brief}
      <p class="brief mt-3">{#each shown as s, i (i)}{#if i}{" "}{/if}{@const one = s.parts.every((p) => p.href === s.parts[0]!.href) ? s.parts[0]!.href : undefined}<span class:text-fg={s.kind === "decision" || s.kind === "hold" || s.kind === "missed"} class:text-mute={s.kind === "next"}>{#if one}<a href={one} class="sentence">{#each s.parts as p, k (k)}{#if p.strong}<strong>{p.text}</strong>{:else}{p.text}{/if}{/each}</a>{:else}{#each s.parts as p, k (k)}{#if p.href}<a href={p.href} class:strong={p.strong} class:name={p.name}>{p.text}</a>{:else if p.strong}<strong>{p.text}</strong>{:else}{p.text}{/if}{/each}{/if}</span>{/each}{#if narrow && brief.length > 1}{" "}<button type="button" class="tap inline text-[15px] text-mute underline decoration-dotted underline-offset-4 hover:text-fg" aria-expanded={moreBrief} onclick={() => (moreBrief = !moreBrief)}>{moreBrief ? t("Less") : t("More")}</button>{/if}</p>
    {/if}
    <p class="mt-2.5 text-[13px] text-mute">{longDate(new Date(ticker.now))}</p>
  </div>

  <!-- The composer: the central interaction. Type what you want done; the words name who does it; you confirm. -->
  {#if live.loaded && (configured.length || !live.agents.length) && !live.demo}
    <form class="composer rise" class:lit={text.trim().length > 0} onsubmit={(e) => { e.preventDefault(); void send(); }} aria-label={t("Ask for something")}>
      <div class="flex items-start gap-3 px-4 pb-2 pt-3.5">
        <span class="mt-[5px] flex-none opacity-80" aria-hidden="true"><Logo size={22} /></span>
        <textarea bind:this={box} rows="1" class="box min-w-0 flex-1 resize-none bg-transparent py-1 text-[16px] leading-[1.45] text-fg outline-none placeholder:text-mute" placeholder={narrow ? t("Ask Garu…") : t("What would you like me to take care of?")} aria-label={t("What would you like me to take care of?")} bind:value={text} oninput={grow} onkeydown={onKey} disabled={sending || !configured.length}></textarea>
      </div>
      {#if text.trim() || !configured.length}
        <!-- Who would take it, and why, in one line; or what stands in the way; or a choice. The actions sit to the right, or below on a phone. -->
        <div class="flex flex-wrap items-center gap-x-4 gap-y-2.5 border-t hairline px-4 py-3 text-[14px] text-fg-2">
          <div class="flex min-w-0 flex-1 basis-[240px] flex-wrap items-center gap-2.5">
            {#if !configured.length}
              <span>{t("No agent is set up yet. Pick a starter below and it takes this on.")}</span>
            {:else if mismatch && picked}
              <Mark name={picked.name} size={24} /><span>{t("{picked} handles {role}; this reads like {otherRole} work, which {other} can take.", { picked: cap(picked.name), role: role(picked) || t("something else"), otherRole: role(mismatch) || t("other"), other: cap(mismatch.name) })}</span>
            {:else if targetBlocked && target}
              <Mark name={target.name} size={24} /><span>{targetBlocked.kind === "signin" ? t("{agent} needs {service} for this, and that sign-in isn't live. Reconnect it and your request stays right here.", { agent: cap(target.name), service: serviceName(targetBlocked.server ?? "") }) : cap(targetBlocked.text)}</span>
            {:else if target}
              <Mark name={target.name} size={24} /><span class="truncate"><b class="font-semibold" style="color: {colorOf(target.name)}">{cap(target.name)}</b>{#if role(target)} <span class="text-mute">· {role(target)}</span>{/if} <span class="text-mute">·</span> {picked ? t("your pick") : t("would take this")}</span>
            {:else if route.kind === "many"}
              <span>{t("A few could take this:")}</span>
              {#each route.agents as a (a.name)}<button type="button" class="chip chip-tap hover:text-fg" onclick={() => (pick = a.name)}><Mark name={a.name} size={18} />{cap(a.name)}{#if role(a)} · {role(a)}{/if}</button>{/each}
            {:else}
              <span>{t("No agent of yours does this yet.")}</span>
            {/if}
          </div>
          <div class="actions ml-auto flex flex-wrap items-center gap-2">
            {#if mismatch && picked}
              <button type="button" class="btn !py-2 !text-[13px]" onclick={() => (pick = mismatch!.name)}>{t("Switch to {name}", { name: cap(mismatch.name) })}</button>
              <button type="button" class="btn btn-dim !py-2 !text-[13px]" disabled={sending} onclick={() => void send(true)}>{t("Send to {name} anyway", { name: cap(picked.name) })}</button>
            {:else if targetBlocked && target}
              {#if targetBlocked.kind === "signin" && !isApp}<button type="button" class="btn btn-primary !py-2 !text-[13px]" disabled={signingIn !== null} onclick={() => void signInNow(target!.name, targetBlocked!.server ?? "")}>{signingIn === `${target.name}/${targetBlocked.server}` ? t("Waiting for the other tab…") : t("Reconnect {service}", { service: serviceName(targetBlocked.server ?? "") })}</button>{/if}
              <button type="button" class="btn btn-dim !py-2 !text-[13px]" onclick={() => (pick = pick ? null : "")}>{t("Someone else")}</button>
            {:else if target}
              {#if picked}<button type="button" class="btn btn-dim !py-2 !text-[13px]" onclick={() => (pick = null)}>{t("Let Garu pick")}</button>{:else}<button type="button" class="btn btn-dim !py-2 !text-[13px]" onclick={() => (pick = "")}>{t("Someone else")}</button>{/if}
              <button type="submit" class="send btn btn-primary !py-2 !text-[13.5px]" disabled={sending} aria-label={t("Send to {name}", { name: target.name })}>{sending ? t("Sending…") : t("Send to {name}", { name: cap(target.name) })} <span aria-hidden="true">→</span></button>
            {:else if route.kind !== "many"}
              <button type="button" class="btn btn-dim !py-2 !text-[13px]" onclick={() => (pick = "")}>{t("Choose one anyway")}</button>
              {#if !isApp}<a href={href("new")} class="btn btn-dim !py-2 !text-[13px]">{t("Make one for it")}</a>{/if}
            {/if}
          </div>
        </div>
        {#if pick === ""}
          <div class="flex flex-wrap gap-2 border-t hairline px-4 py-3">
            {#each configured as a (a.name)}<button type="button" class="chip chip-tap hover:text-fg" disabled={a.availability?.canRun === false} title={a.availability?.reasons[0]?.text} onclick={() => (pick = a.name)}><Mark name={a.name} size={18} />{cap(a.name)}{#if role(a)} · {role(a)}{/if}</button>{/each}
          </div>
        {/if}
      {:else if suggestions.length}
        <div class="scroll-cue flex gap-2 overflow-x-auto border-t hairline px-4 py-2.5 [scrollbar-width:none]">
          {#each suggestions as s (s)}<button type="button" class="chip chip-tap flex-none hover:text-fg" onclick={() => { text = s; box?.focus(); }}>{s}</button>{/each}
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
          <a href="{href('new')}?pick={st.name}" class="row flex items-center gap-4 py-3.5">
            <Mark name={st.name} kind={st.kind} size={40} />
            <span class="min-w-0 flex-1"><span class="block text-[15px] font-semibold">{st.use}</span><span class="block text-[13px] text-mute">{cap(st.name)}</span></span>
            {#if !isApp}<span class="text-[13px] text-mute">{t("Set up")} ›</span>{/if}
          </a>
        {/each}
        <a href={href("new")} class="row flex items-center gap-4 py-3.5">
          <span class="grid h-10 w-10 flex-none place-items-center rounded-full border border-dashed text-mute" style="border-color: var(--color-line-2)">+</span>
          <span class="min-w-0 flex-1"><span class="block text-[15px] font-semibold">{t("Build my own")}</span><span class="block text-[13px] text-mute">{t("Describe it; Garu writes the file and shows you what it may do first.")}</span></span>
        </a>
      </div>
      {#if isApp}<p class="mt-3 text-[13px] text-mute">{t("Agents are made on your computer; they show up here the moment one exists.")}</p>{/if}
    </div>
  {/if}

  <!-- Needs attention: only when something is unresolved. Each item: what, who it affects, what it costs you, the one action. -->
  {#if live.loaded && attention}
    <div class="rise">
      <h2 class="heading flex items-center gap-2.5"><span class="dot" style="width: 8px; height: 8px; background: var(--color-ask)"></span>{t("Needs attention")}</h2>
      <div class="mt-3 space-y-3">
        {#each live.pending as r (r.id)}<ReviewCard req={r} />{/each}
        {#each live.suggestions.slice(0, 2) as s (s.id)}<SuggestionCard {s} />{/each}
        {#each signIns as h (h.agent + h.server)}
          <div class="item">
            <Mark name={h.agent} size={30} />
            <div class="min-w-0 flex-1">
              <p class="text-[14.5px] text-fg"><b class="font-semibold">{t("{service} sign-in ended", { service: serviceName(h.server ?? "") })}</b></p>
              <p class="mt-0.5 text-[13.5px] text-fg-2">{h.missed ? t("{agent} is on hold and missed {what}.", { agent: cap(h.agent), what: h.missed }) : t("{agent} is on hold until it's back.", { agent: cap(h.agent) })}</p>
            </div>
            {#if isApp}<a href={href("agent", h.agent)} class="btn !py-2 !text-[13px]">{t("Open {name}", { name: cap(h.agent) })}</a>
            {:else}<button type="button" class="btn btn-primary !py-2 !text-[13px]" disabled={signingIn !== null} aria-label={t("Reconnect {server} for {agent}", { server: serviceName(h.server ?? ""), agent: h.agent })} onclick={() => void signInNow(h.agent, h.server ?? "")}>{signingIn === `${h.agent}/${h.server}` ? t("Waiting for the other tab…") : t("Reconnect {service}", { service: serviceName(h.server ?? "") })}</button>{/if}
          </div>
        {/each}
        {#each now.missed as m (m.runId)}
          <div class="item">
            <Mark name={m.agent} size={30} />
            <div class="min-w-0 flex-1">
              <p class="text-[14.5px] text-fg">{m.text}</p>
              {#if m.canRun}<p class="mt-0.5 text-[12.5px] text-mute">{t("Run now starts {agent}'s usual job; anything that needs a yes still asks you.", { agent: cap(m.agent) })}</p>{/if}
              <a href={m.href} class="tap mt-0.5 inline-flex items-center text-[13px] text-mute hover:text-fg">{t("View failed run")} ›</a>
            </div>
            {#if m.canRun}<button type="button" class="btn !py-2 !text-[13px]" disabled={starting !== null || agentByName(m.agent)?.status === "working"} onclick={() => void runNow(m.agent)}>{starting === m.agent || agentByName(m.agent)?.status === "working" ? t("Running…") : t("Run now")}</button>{/if}
          </div>
        {/each}
        {#each otherHolds as h, i (i)}
          <a href={href("agent", h.agent)} class="item row"><Mark name={h.agent} size={30} /><p class="min-w-0 flex-1 text-[14.5px] text-fg">{cap(h.text)}</p><span class="text-mute">›</span></a>
        {/each}
        {#if live.reach}<a href={href("settings")} class="item row"><span class="dot mx-2.5" style="width: 10px; height: 10px; background: var(--color-ask)"></span><p class="min-w-0 flex-1 text-[14.5px] text-fg">{t("Your phone can't reach this computer; Tailscale stopped {when}.", { when: humanTime(live.reach.since) })}</p><span class="text-mute">›</span></a>{/if}
        {#if schedulesOff}<a href={href("settings")} class="item row"><span class="dot mx-2.5" style="width: 10px; height: 10px; background: var(--color-ask)"></span><p class="min-w-0 flex-1 text-[14.5px] text-fg">{isApp ? t("Schedules are off. Start Garu on your computer with the login service.") : t("Schedules are off. Start Garu with --up or the login service.")}</p><span class="text-mute">›</span></a>{/if}
        {#if startError}<p class="text-[12.5px]" role="alert" style="color: var(--color-bad)">{startError}</p>{/if}
      </div>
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
    <div class="grid items-start gap-10 lg:grid-cols-[minmax(0,1fr)_280px]">
      <!-- Highlights: what the agents did today, one outcome per row; routine folded into one line. -->
      <div class="min-w-0">
        <div class="flex items-baseline justify-between gap-3">
          <h2 class="heading">{t("Highlights")}</h2>
          <a href="{href('runs')}?day={localDay(new Date(ticker.now))}" class="tap text-[13px] text-mute hover:text-fg">{t("Today's runs")} ›</a>
        </div>
        {#if todayRuns === null}
          <div class="mt-3"><Skeleton rows={3} h={56} /></div>
        {:else if !notable.length && !routine.length}
          <p class="mt-3 text-[14px] text-mute">{schedulesOff ? t("Nothing has run today, and nothing will: schedules are off.") : t("Nothing has finished yet today.")}</p>
        {:else}
          <div class="mt-2 divide-y divide-line">
            {#each notable as g (g[0]!.agent + g[0]!.runId)}
              {@const r = g[0]!}
              <a href={href("run", r.agent, r.runId)} class="row group -mx-3 flex items-start gap-3 rounded-xl px-3 py-3.5">
                <div class="min-w-0 flex-1">
                  <div class="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
                    <span class="text-[13.5px] font-bold" style="color: {colorOf(r.agent)}">{cap(r.agent)}</span>
                    <span class="text-[12.5px] tabular-nums text-mute">{clock(r.startedAt)}</span>
                    {#if r.status === "running"}<span class="tag tag-ok">{t("working now")}</span>{/if}
                    {#if r.toolCalls.block}<span class="tag tag-bad">{blockedQualifier(r.toolCalls.block)}</span>{/if}
                  </div>
                  <p class="mt-1 text-[15px] leading-snug text-fg">{summaryOf(r) || (r.status === "running" ? t("running") : t("done"))}</p>
                  {#if r.outcome?.metrics.length}
                    <dl class="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-[13px]">
                      {#each r.outcome.metrics.slice(0, 6) as [k, v] (k)}<div class="flex gap-1.5"><dt class="text-mute">{k}</dt><dd class="font-semibold tabular-nums">{v}</dd></div>{/each}
                    </dl>
                  {/if}
                  {#each (r.outcome?.reported ? r.outcome.attention : []).slice(0, 2) as line, i (i)}
                    <p class="mt-1.5 border-l-2 pl-3 text-[13.5px] text-fg-2" style="border-color: var(--color-ask)">{line}</p>
                  {/each}
                </div>
                <span class="mt-1 text-mute opacity-0 transition-opacity group-hover:opacity-100" aria-hidden="true">›</span>
              </a>
            {/each}
            {#if routine.length}
              {@const n = routine.reduce((s, g) => s + g.length, 0)}
              <div class="py-3">
                <button type="button" class="tap flex min-h-[32px] items-center gap-2 text-[13.5px] text-mute hover:text-fg" aria-expanded={showRoutine} onclick={() => (showRoutine = !showRoutine)}>
                  <span class="inline-block transition-transform" style="transform: rotate({showRoutine ? 90 : 0}deg)"><Icon name="chevron" size={14} /></span>
                  {n === 1 ? t("1 routine check, nothing new") : t("{n} routine checks, nothing new", { n })}
                </button>
                {#if showRoutine}
                  <ul class="mt-2 space-y-1.5 pl-6 text-[13px] text-mute">
                    {#each routine as g (g[0]!.agent + g[0]!.runId)}
                      <li><a href={href("run", g[0]!.agent, g[0]!.runId)} class="hover:text-fg"><span class="font-semibold" style="color: {colorOf(g[0]!.agent)}">{cap(g[0]!.agent)}</span>{#if g.length > 1} ×{g.length}{/if} · {summaryOf(g[0]!)} · {g.length > 1 ? `${clock(g.at(-1)!.startedAt)} – ${clock(g[0]!.startedAt)}` : clock(g[0]!.startedAt)}</a></li>
                    {/each}
                  </ul>
                {/if}
              </div>
            {/if}
          </div>
        {/if}
      </div>

      <!-- Up next: at most three, as jobs in plain words; the agent as the second line. -->
      <aside class="min-w-0">
        <div class="flex items-baseline justify-between gap-3">
          <h2 class="heading">{t("Up next")}</h2>
          <a href={href("agents")} class="tap text-[13px] text-mute hover:text-fg">{t("View agents")} ›</a>
        </div>
        {#if schedulesOff}
          <p class="mt-3 text-[14px] text-mute">{t("Schedules are off, so nothing is coming up.")}</p>
        {:else if !upcoming.length}
          <p class="mt-3 text-[14px] text-mute">{t("Nothing is on the schedule.")}</p>
        {:else}
          <div class="mt-2 divide-y divide-line">
            {#each upcoming as u (u.agent + u.at)}
              <a href={u.href} class="row group -mx-3 flex items-start gap-3 rounded-xl px-3 py-3">
                <span class="w-[64px] flex-none pt-px text-[13px] tabular-nums text-mute">{localDay(u.at) === localDay(new Date(ticker.now)) ? clock(u.at) : humanTime(u.at)}</span>
                <span class="min-w-0 flex-1"><span class="block truncate text-[14.5px] text-fg">{u.what}</span><span class="block text-[12.5px] text-mute">{cap(u.agent)}</span></span>
                <span class="pt-px text-mute opacity-0 transition-opacity group-hover:opacity-100" aria-hidden="true">›</span>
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
  /* A whole sentence that opens one thing: one link, its numbers bold inside it. */
  .brief a.sentence strong { font-weight: 600; color: var(--color-fg); }
  /* The suggestions scroll sideways on a phone: the right edge fades to say so. */
  .scroll-cue { -webkit-mask-image: linear-gradient(to right, #000 calc(100% - 28px), transparent); mask-image: linear-gradient(to right, #000 calc(100% - 28px), transparent); }
  /* On a phone the composer's buttons share the row and reach a thumb's height. */
  @media (max-width: 639px) { .actions { width: 100%; } .actions > :global(.btn), .item > :global(.btn) { flex: 1 1 auto; min-height: 44px; } :global(.chip-tap) { min-height: 44px; } }
  /* The parts of the brief that open something and are short enough to mark: a name, a number. */
  .brief a.strong, .brief a.name { text-decoration: underline dotted; text-decoration-color: color-mix(in oklab, var(--color-accent) 55%, transparent); text-underline-offset: 3px; }
  /* One thing that needs you: who, what it costs, the action. */
  .item { display: flex; flex-wrap: wrap; align-items: center; gap: 12px 14px; padding: 12px 14px; border: 1px solid var(--color-line); border-radius: 14px; background: var(--color-panel); }
  .item > :global(.btn) { margin-left: auto; }
  .item > .flex-1 { flex-basis: 200px; }
  .item > :global(.orb) { flex: none; }
  .box { max-height: 180px; overflow-y: auto; field-sizing: content; }
  @media (prefers-reduced-motion: reduce) { .group span { transition: none } }
</style>
