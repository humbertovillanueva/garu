<script lang="ts">
  // The first minute after "Create": a one-time strip at the top of the agent's thread. Its first line is the
  // scheduler's truth, never a guess; a sign-in comes first and nothing runs by itself after it; "Run now" says
  // what it costs; then the strip follows that one run to whichever outcome it reaches. Dismissed, it is gone for good.
  import { api, errorText, live } from "../api.svelte";
  import { href } from "../router.svelte";
  import { t } from "../i18n.svelte";
  import { humanTime, clock } from "../format";
  import { displayName } from "../text";
  import { describeAsk } from "../asks";
  import { headline } from "../text";
  import { runLine } from "../runwords";
  import { clockWords, type Once } from "../newAgent";
  import { momentIn, momentWords, deviceZone, knownZone } from "../zone";
  import { dateLocale } from "../i18n.svelte";
  import { ticker } from "../clock.svelte";
  import { untrack } from "svelte";
  import type { Agent, RunSummary } from "../types";

  let { agent, runs, onRun, onSignIn, signingIn, onRoutine }: { agent: Agent; runs: RunSummary[] | null; onRun: () => Promise<void>; onSignIn: (server: string) => void; signingIn: string | null; /** Opens the page's own Routine form with these words and no date filled in: the date is the person's to pick. */ onRoutine: (message: string) => void } = $props();
  const KEY = "garu.justMade";
  type Made = { name: string; template?: string; once?: Once | null; runId?: string | null; ran?: boolean; /** When Create was pressed: "today" and "tomorrow" are that day's, not the day the page is read. */ madeAt?: string };
  let made = $state<Made | null>(null);
  // Read once per agent, not on every refresh of the agent's record: what the strip has learned since stays.
  $effect(() => { const name = agent.name; untrack(() => { try { const m = JSON.parse(sessionStorage.getItem(KEY) ?? "null") as Made | null; made = m && m.name === name ? m : null; } catch { made = null; } }); });
  const save = () => { try { if (made) sessionStorage.setItem(KEY, JSON.stringify(made)); } catch { /* fine */ } };
  function dismiss() { made = null; try { sessionStorage.removeItem(KEY); } catch { /* fine */ } }

  const Name = $derived(displayName(agent.name));
  const zone = $derived(live.tz || "");
  const needsSignIn = $derived(agent.signIn?.length ? agent.signIn[0]! : null);
  const serviceName = (s: string) => (s === "gmail" ? "Gmail" : s === "calendar" ? "Google Calendar" : s);
  const next = $derived(agent.status === "paused" ? t("Paused") : agent.nextRun ? t("Next run {when} ({zone} time)", { when: humanTime(agent.nextRun), zone }) : agent.cron && !live.up ? t("Schedules are off on this computer right now; it runs when you ask.") : t("It runs when you press Run now or send it a message."));
  const cost = $derived(agent.budget?.free ? t("on this computer, nothing billed") : agent.budget?.maxCostUsd ? t("estimated cost capped at ${cap} a run", { cap: agent.budget.maxCostUsd.toFixed(2) }) : t("estimated cost, no cap per run in its file"));
  // A sign-in asked for on this strip and then done: say so, and still run nothing by itself.
  let sawSignIn = $state(false);
  $effect(() => { if (needsSignIn) sawSignIn = true; });

  // The run this strip follows: the one Run now started, in the page's own list, or fetched when the list has moved on without it.
  let extra = $state<RunSummary | null>(null);
  $effect(() => { live.tick; const id = made?.runId; if (!id || runs?.some((r) => r.runId === id)) return; void api.runs(agent.name, { limit: 40 }).then((rs) => { const hit = rs.find((r) => r.runId === id); if (hit) extra = hit; }).catch(() => {}); });
  const followed = $derived<RunSummary | null>(made?.runId ? runs?.find((r) => r.runId === made!.runId) ?? (extra?.runId === made.runId ? extra : null) : null);
  const inFlight = $derived(Boolean(made?.ran) && (!followed || followed.status === "running" || followed.status === "parked"));
  const ask = $derived(made?.ran ? live.pending.find((p) => p.agent === agent.name && (!made?.runId || p.runId === made.runId)) ?? null : null);
  const decided = $derived(made?.runId ? live.recent.find((p) => p.agent === agent.name && p.runId === made!.runId && p.decision) ?? null : null);
  const declined = $derived(decided && !decided.decision!.approved && !/^inbox: expired/.test(decided.decision!.by) ? decided : null);
  const expired = $derived(decided && !decided.decision!.approved && /^inbox: expired/.test(decided.decision!.by) ? decided : null);
  let starting = $state(false);
  async function runNow() {
    if (!made || starting) return;
    starting = true;
    try {
      made.ran = true; save();
      await onRun();
      // the page's live stream names the run once the recorder has it
      const id = live.agents.find((a) => a.name === agent.name)?.inFlight?.runId ?? null;
      if (id) made.runId = id;
      save();
    } finally { starting = false; }
  }
  $effect(() => { if (made?.ran && !made.runId) { const id = agent.inFlight?.runId; if (id) { made.runId = id; save(); } } });
  // A one-time wish from the sentence: offer the Routine the page already knows how to keep, on the scheduler's clock,
  // and only when the sentence named a day Garu can place (today, tomorrow) at a time. A weekday, a date or a delay it
  // couldn't place is quoted back and the date is the person's to set; a time that has passed is said, and tomorrow is
  // proposed in so many words, never slipped in.
  // The scheduler's zone when the server said one Intl knows; otherwise this device's clock, and said so, never as the scheduler's.
  const zoneKnown = $derived(Boolean(live.tz) && knownZone(live.tz));
  const schedZone = $derived(zoneKnown ? live.tz : deviceZone());
  const viewerZone = deviceZone();
  // "today" and "tomorrow" are the day Create was pressed, not the day the strip is read; whether the moment has passed follows the clock.
  const madeAt = $derived(made?.madeAt ? new Date(made.madeAt) : null);
  const onceAt = $derived.by(() => { const o = made?.once; if (!o?.time || !o.day) return null; return momentIn(o.day, o.time, schedZone, madeAt ?? new Date(ticker.now)); });
  const passed = $derived(onceAt !== null && onceAt.getTime() <= ticker.now);
  const laterAt = $derived.by(() => { const o = made?.once; return passed && o?.time ? momentIn("tomorrow", o.time, schedZone, new Date(ticker.now)) : null; });
  /** The whole date and time on the scheduler's clock, and on the reader's when that differs: what a one-time Routine is confirmed on. */
  const fullWhen = (d: Date) => !zoneKnown ? t("{when}, on this device's clock", { when: momentWords(d, viewerZone, dateLocale()) })
    : viewerZone === schedZone ? t("{when} ({zone} time)", { when: momentWords(d, schedZone, dateLocale()), zone: schedZone })
    : t("{when} ({zone} time; {local} where you are)", { when: momentWords(d, schedZone, dateLocale()), zone: schedZone, local: momentWords(d, viewerZone, dateLocale()) });
  let routineState = $state<"offer" | "setting" | "set" | "error">("offer");
  let routineError = $state("");
  let routineAt = $state<Date | null>(null);
  async function setRoutine(at: Date) {
    if (!made?.once || routineState === "setting") return;
    routineState = "setting";
    try { await api.addRoutine({ agent: agent.name, message: made.once.say, at: at.toISOString() }); routineAt = at; routineState = "set"; live.tick++; } catch (e) { routineError = errorText(e); routineState = "error"; }
  }
  const outcome = $derived.by(() => {
    if (!followed || followed.status === "running" || followed.status === "parked") return null;
    if (followed.unconfirmed?.length) return "unconfirmed" as const;
    if (followed.status === "budget_exceeded") return "partial" as const;
    if (followed.status === "error" || followed.status === "interrupted" || followed.status === "max_turns" || followed.offline) return "failed" as const;
    if (followed.status === "blocked") return "blocked" as const;
    if (expired) return "expired" as const;
    if (declined) return "declined" as const;
    return "ok" as const;
  });
</script>

{#if made && !live.demo}
  <section class="strip rise rounded-xl border p-4 text-[14px]" style="border-color: color-mix(in oklab, var(--agent-color, var(--color-accent)) 45%, var(--color-line-2)); background: color-mix(in oklab, var(--agent-color, var(--color-accent)) 7%, var(--color-panel))" aria-label={t("First run")}>
    {#if !made.ran}
      {#if needsSignIn}
        <p>{t("{name} is here. Sign in to {service} once and it can start.", { name: Name, service: serviceName(needsSignIn) })}</p>
        <p class="mt-1 text-[13px] text-mute">{t("Nothing runs when you sign in; you start the first run yourself.")}</p>
        <div class="mt-3 flex flex-wrap gap-2"><button type="button" class="btn btn-primary" disabled={signingIn !== null} onclick={() => onSignIn(needsSignIn!)}>{signingIn === needsSignIn ? t("Waiting for the other tab…") : t("Sign in to {service}", { service: serviceName(needsSignIn) })}</button><button type="button" class="btn" onclick={dismiss}>{t("Not yet")}</button></div>
      {:else}
        <p>{sawSignIn ? t("Signed in. Run now when you're ready.") : t("{name} is here.", { name: Name })} <span class="text-fg-2">{next}</span></p>
        {#if made.once}
          {@const once = made.once}
          {#if routineState === "set" && routineAt}
            <p class="mt-2 text-[13px] text-fg-2">{t("Routine set for {when}.", { when: fullWhen(routineAt) })}</p>
          {:else if onceAt && !passed}
            <p class="mt-2 text-[13px]" style="color: var(--color-ask)">{t("Your sentence asked for one time, {day} at {time}. {name} runs when you ask; a Routine does the one time.", { day: once.day === "tomorrow" ? t("tomorrow") : t("today"), time: clockWords(once.time!, t), name: Name })}</p>
            <div class="mt-1 flex flex-wrap items-center gap-2 text-[13px]">
              <button type="button" class="btn !py-1.5 !text-[13px]" disabled={routineState === "setting"} onclick={() => void setRoutine(onceAt!)}>{routineState === "setting" ? t("Setting…") : t("Set a Routine for {when}", { when: fullWhen(onceAt) })}</button>
              <button type="button" class="btn !py-1.5 !text-[13px]" onclick={() => onRoutine(once.say)}>{t("Another time…")}</button>
              {#if routineState === "error"}<span style="color: var(--color-bad)">{routineError}</span>{/if}
            </div>
          {:else if onceAt && laterAt}
            <p class="mt-2 text-[13px]" style="color: var(--color-ask)">{t("Your sentence asked for {time} today, and that time has passed on this computer's clock.", { time: clockWords(once.time!, t) })}</p>
            <div class="mt-1 flex flex-wrap items-center gap-2 text-[13px]">
              <button type="button" class="btn !py-1.5 !text-[13px]" disabled={routineState === "setting"} onclick={() => void setRoutine(laterAt!)}>{routineState === "setting" ? t("Setting…") : t("Set it for tomorrow instead: {when}", { when: fullWhen(laterAt) })}</button>
              <button type="button" class="btn !py-1.5 !text-[13px]" onclick={() => onRoutine(once.say)}>{t("Another time…")}</button>
              {#if routineState === "error"}<span style="color: var(--color-bad)">{routineError}</span>{/if}
            </div>
          {:else}
            <p class="mt-2 text-[13px]" style="color: var(--color-ask)">{once.day && once.phrase ? t("Your sentence said “{phrase}” but no time. Set the time yourself, under Routines.", { phrase: once.phrase }) : once.phrase ? (once.time ? t("Your sentence said “{phrase}” at {time}. Garu doesn't guess the date: set it yourself, under Routines.", { phrase: once.phrase, time: clockWords(once.time, t) }) : t("Your sentence said “{phrase}”. Garu doesn't guess the date: set it yourself, under Routines.", { phrase: once.phrase })) : t("Your sentence named {time} but no day. Set the date yourself, under Routines.", { time: once.time ? clockWords(once.time, t) : "" })}</p>
            <div class="mt-1 flex flex-wrap items-center gap-2 text-[13px]"><button type="button" class="btn !py-1.5 !text-[13px]" onclick={() => onRoutine(once.say)}>{t("Set the Routine…")}</button></div>
          {/if}
        {/if}
        {#if agent.status !== "paused" && agent.configured}
          <div class="mt-3 flex flex-wrap items-center gap-2">
            <button type="button" class="btn btn-primary" disabled={starting || agent.status === "working" || agent.status === "waiting"} onclick={() => void runNow()}>{starting ? t("Starting…") : t("Run now · real actions; {cost}", { cost })}</button>
            <button type="button" class="btn" onclick={dismiss}>{t("Not yet")}</button>
          </div>
        {:else}
          <div class="mt-3"><button type="button" class="btn" onclick={dismiss}>{t("Got it")}</button></div>
        {/if}
      {/if}
    {:else if ask}
      <p>{t("{name} wants to {what}. This is the pause: nothing like this happens without your yes.", { name: Name, what: describeAsk({ tool: ask.tool, args: ask.args ?? {} }, t).phrase })}</p>
      <p class="mt-1 text-[13px] text-mute">{t("Answer below, in the Inbox or on your phone. Expires {when}.", { when: humanTime(ask.expiresAt) })}</p>
    {:else if inFlight}
      <p role="status">{t("Working… this usually takes under a minute.")}</p>
      {#if made.runId}<p class="mono mt-1 text-[11.5px] text-mute">{made.runId}</p>{/if}
    {:else if outcome === "ok"}
      <p>{t("Done.")} {followed?.outcome?.summary ? headline(followed.outcome.summary) : followed?.summary ? headline(followed.summary) : ""}</p>
      <p class="mt-1 text-[13px] text-fg-2">{t("Every run looks like this. {next} When it wants to do something that asks, the request lands here, in the Inbox and on your phone.", { next })}</p>
      <div class="mt-3 flex flex-wrap gap-2"><button type="button" class="btn" onclick={dismiss}>{t("Got it")}</button>{#if followed}<a class="btn" href={href("run", agent.name, followed.runId)}>{t("Open the run")}</a>{/if}</div>
    {:else if outcome === "declined"}
      <p>{t("Declined. {name} was told, and finished without it.", { name: Name })}</p>
      <div class="mt-3 flex flex-wrap gap-2"><button type="button" class="btn" onclick={dismiss}>{t("Got it")}</button>{#if followed}<a class="btn" href={href("run", agent.name, followed.runId)}>{t("Open the run")}</a>{/if}</div>
    {:else if outcome === "expired"}
      <p>{t("Nobody answered in time; the request expired without approval and the run ended.")}</p>
      <div class="mt-3 flex flex-wrap gap-2"><button type="button" class="btn" onclick={dismiss}>{t("Got it")}</button>{#if followed}<a class="btn" href={href("run", agent.name, followed.runId)}>{t("Open the run")}</a>{/if}</div>
    {:else if outcome === "partial"}
      {@const calls = followed ? followed.toolCalls.allow + followed.toolCalls.ask : 0}
      <p>{calls === 1 ? t("It stopped at the cost cap after 1 tool call; what it did so far stands.") : t("It stopped at the cost cap after {n} tool calls; what it did so far stands.", { n: calls })}</p>
      <div class="mt-3 flex flex-wrap gap-2">{#if followed}<a class="btn" href={href("run", agent.name, followed.runId)}>{t("Why it did that")} ›</a>{/if}<button type="button" class="btn" onclick={dismiss}>{t("Got it")}</button></div>
    {:else if outcome === "unconfirmed"}
      <p>{followed ? runLine(followed) : ""}</p>
      <div class="mt-3 flex flex-wrap gap-2">{#if followed}<a class="btn" href={href("run", agent.name, followed.runId)}>{t("Open the run")}</a>{/if}<button type="button" class="btn" onclick={dismiss}>{t("Got it")}</button></div>
    {:else if outcome === "failed" || outcome === "blocked"}
      <p>{t("It stopped: {reason}", { reason: followed ? runLine(followed) : "" })}</p>
      <div class="mt-3 flex flex-wrap gap-2">{#if followed}<a class="btn" href={href("run", agent.name, followed.runId)}>{t("Why it did that")} ›</a>{/if}<button type="button" class="btn" onclick={dismiss}>{t("Got it")}</button></div>
    {:else}
      <p role="status">{t("Working… this usually takes under a minute.")}</p>
    {/if}
  </section>
{/if}
