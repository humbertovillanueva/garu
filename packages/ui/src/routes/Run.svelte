<script lang="ts">
  import { api, live, agentByName, loader, HttpError, errorText } from "../lib/api.svelte";
  import { announce } from "../lib/a11y.svelte";
  import { signInServerOf } from "../lib/reconcile";
  import { serviceName } from "../lib/jobs";
  import { displayName } from "../lib/text";
  import LoadError from "../lib/components/LoadError.svelte";
  import { href, route } from "../lib/router.svelte";
  import { usd, span, humanTime, clock, cronLabel, triggerLabel, plainTimes, until, statusLabel, actionWord, wouldWord } from "../lib/format";
  import { renderMarkdown } from "../lib/md";
  import Mark from "../lib/components/Mark.svelte";
  import Status from "../lib/components/Status.svelte";
  import Budget from "../lib/components/Budget.svelte";
  import Timeline from "../lib/components/Timeline.svelte";
  import Skeleton from "../lib/components/Skeleton.svelte";
  import Empty from "../lib/components/Empty.svelte";
  import type { Envelope, Replay, RunAsk } from "../lib/types";
  import { t } from "../lib/i18n.svelte";
  import { explainRun } from "@garu/kernel/why";

  let { agent, runId }: { agent: string; runId: string } = $props();
  let events = $state<Envelope[] | null>(null);
  let missing = $state(false);
  let error = $state<string | null>(null);
  const load = loader();
  // Only a 404 means the run isn't there; being offline is a different message.
  $effect(() => {
    live.tick;
    load(api.run(agent, runId), (e) => { events = e; missing = false; error = null; }, (m, e) => {
      if (e instanceof HttpError && e.status === 404) missing = true; else error = m;
    });
  });

  // The run's asks as the Inbox has them: a decision the log missed (a resume that died first) is still shown.
  let asks = $state<RunAsk[]>([]);
  $effect(() => { live.tick; void api.runAsks(agent, runId).then((r) => (asks = r)).catch(() => {}); });
  const a = $derived(agentByName(agent));
  const start = $derived(events?.find((e) => e.event.type === "run.start"));
  const end = $derived(events?.find((e) => e.event.type === "run.end"));
  // No end recorded: running only if it's the agent's current run or one waiting on you; otherwise Garu stopped mid-run.
  const live_ = $derived(a?.inFlight?.runId === runId || live.pending.some((p) => p.runId === runId));
  // A run the network cut off before it changed anything is "offline": not an error, and the schedule runs it again.
  const offline = $derived(end?.event["offline"] === true);
  // Parked: the run put itself away on an ask and will pick up in this same log once you answer.
  const parked = $derived([...(events ?? [])].reverse().find((e) => e.event.type === "run.parked" || e.event.type === "run.resumed")?.event.type === "run.parked");
  // The model stayed busy through every retry: nothing was done either, and the schedule tries again.
  const busy = $derived(end?.event["busy"] as { model: string; reason: string } | undefined);
  const status = $derived(end ? (busy ? "busy" : offline ? "offline" : (end.event["status"] as string)) : parked ? "parked" : live_ ? "running" : "interrupted");
  const reasonLabel = (r: string) => (r === "rate limited" ? t("rate limited") : r === "high demand" ? t("high demand") : r);
  const scheduled = $derived(/^(cron|catch-up):/.test(String(start?.event["trigger"] ?? "")));
  const cost = $derived.by(() => {
    if (end && end.event["costUsd"] !== undefined) return end.event["costUsd"] as number;
    const last = [...(events ?? [])].reverse().find((e) => e.event.type === "model.turn" && e.event["totalCostUsd"] !== undefined);
    return (last?.event["totalCostUsd"] as number | undefined) ?? 0;
  });
  const turns = $derived((events ?? []).filter((e) => e.event.type === "model.turn").length);
  // Why it did what it did, from the log: the question you ask when a run looks odd, answered before the steps.
  const why = $derived(events ? explainRun(events) : null);
  const times = (n: number) => (n > 1 ? ` ×${n}` : "");
  const allowedList = $derived((why?.allowed ?? []).map((a) => `${a.tool}${times(a.n)}${a.rule !== a.tool ? ` (${t("rule {rule}", { rule: a.rule })})` : ""}`).join(", "));
  const blockedList = $derived((why?.blocked ?? []).map((b) => `${b.tool}${times(b.n)}${b.reason ? ` (${b.reason})` : ""}`).join(", "));
  const outcomeWords = (a: { approved: number; declined: number; expired: number; grant: number; notes: string[] }) =>
    [a.approved ? `${t("approved by {who}", { who: t("you") })}${times(a.approved)}` : "", a.declined ? `${t("declined by {who}", { who: t("you") })}${times(a.declined)}${a.notes.length ? ` (“${a.notes.join("”, “")}”)` : ""}` : "", a.expired ? `${t("expired, no answer")}${times(a.expired)}` : "", a.grant ? `${t("allowed by your 24h approval")}${times(a.grant)}` : ""].filter(Boolean).join(", ");
  /** What came of a tool's asks: from the log; failing that, from the Inbox's decisions; "waiting" only while the run can still pick up. */
  const askedOutcome = (a: { tool: string; approved: number; declined: number; expired: number; grant: number; notes: string[] }) => {
    const fromLog = outcomeWords(a);
    if (fromLog) return fromLog;
    const mine = asks.filter((x) => x.tool === a.tool && x.decision);
    if (mine.length) {
      const c = { approved: 0, declined: 0, expired: 0, grant: 0, notes: [] as string[] };
      for (const x of mine) { const d = x.decision!; if (/expired/.test(d.by)) c.expired++; else if (d.approved) c.approved++; else { c.declined++; if (d.note) c.notes.push(d.note); } }
      return outcomeWords(c);
    }
    return end ? t("no answer was recorded before the run ended") : t("waiting for you");
  };
  const stoppedText = $derived.by(() => {
    const s = why?.stopped;
    if (!s) return "";
    if (s === "busy") return t("It stopped because the model was busy; nothing was changed, and the schedule tries again.");
    if (s === "offline") return t("It stopped because the network went away; nothing was changed, and the schedule tries again.");
    if (s === "budget") return t("It stopped at its budget cap.");
    if (s === "max_turns") return t("It stopped at its turn limit.");
    if (s === "blocked") return t("It stopped: the policy blocked what it needed.");
    // A sign-in that had ended: the cause then, the state now, and the one step; the server's sentence waits under Technical details.
    const server = signInServerOf(s);
    if (server) {
      const still = a?.availability?.reasons.some((r) => r.kind === "signin" && r.server === server);
      return still ? t("It stopped because the {service} sign-in had ended, and it still has: sign in again on {agent}'s page.", { service: serviceName(server), agent: displayName(agent) }) : t("It stopped because the {service} sign-in had ended at the time. {service} is connected again.", { service: serviceName(server) });
    }
    return t("It stopped with an error: {message}", { message: s.replace(/^error: /, "") });
  });
  /** The raw sentence the server gave, for a stop the page already said in words. */
  const stoppedRaw = $derived(why?.stopped && signInServerOf(why.stopped) ? why.stopped.replace(/^error: /, "") : "");
  // A catch-up, or a fire the computer slept through: the schedule meant it for earlier.
  const due = $derived(start?.event["dueAt"] as string | undefined);
  const lateMs = $derived(due && start ? new Date(start.ts).getTime() - new Date(due).getTime() : 0);
  /** Time the computer spent asleep mid-run: part of "took 1 h", none of it the agent's. */
  const asleep = $derived((events ?? []).filter((e) => e.event.type === "host.slept").reduce((n, e) => n + (e.event["ms"] as number), 0));
  // Time the run sat parked for your answer: on the clock, but none of it the agent's work.
  const parkedMs = $derived.by(() => {
    let total = 0;
    let since: number | null = null;
    for (const e of events ?? []) {
      if (e.event.type === "run.parked") since = new Date(e.ts).getTime();
      else if (e.event.type === "run.resumed" && since !== null) { total += new Date(e.ts).getTime() - since; since = null; }
    }
    return total;
  });
  const tookMs = $derived(end && start ? Math.max(0, new Date(end.ts).getTime() - new Date(start.ts).getTime() - parkedMs) : 0);
  /** How the run started, in words: "Scheduled, Weekdays 7:00 AM", "Catch-up for Daily 9:00 AM", "From a message". */
  const how = $derived.by(() => {
    const trigger = String(start?.event["trigger"] ?? "");
    if (trigger.startsWith("cron:")) return t("Scheduled, {schedule}", { schedule: cronLabel(trigger.slice(5)) });
    if (trigger.startsWith("catch-up:")) return t("Catch-up for {schedule}", { schedule: cronLabel(trigger.slice(9)) });
    if (trigger.startsWith("ask:")) return t("Asked by {agent}", { agent: trigger.slice(4) });
    if (trigger === "chat") return t("From a message");
    if (trigger === "manual" || trigger === "ui") return t("Started with Run now");
    const w = triggerLabel(trigger);
    return w ? w[0]!.toUpperCase() + w.slice(1) : "";
  });
  /** The header's one line: how it started, when, how long it took, and what the clock did meanwhile. */
  const headerLine = $derived(start ? [how, humanTime(start.ts), lateMs >= 60_000 && due ? t("started {span} late, due {time}", { span: span(lateMs), time: clock(due) }) : "", end ? (asleep ? t("took {duration}, {asleep} of it with the computer asleep", { duration: span(tookMs), asleep: span(asleep) }) : t("took {duration}", { duration: span(tookMs) })) : "", parkedMs >= 60_000 ? t("parked {span} for your answer", { span: span(parkedMs) }) : "", turns === 1 ? t("1 turn") : t("{n} turns", { n: turns })].filter(Boolean).join(" · ") : "");
  // The same agent once more, from here: strongest on a run that ended offline, busy or in error.
  let again = $state(false);
  async function runAgain() {
    if (again || !a) return;
    again = true;
    try { await api.startRun(agent); location.hash = href("agent", agent); }
    catch (e) { announce(errorText(e)); }
    finally { again = false; }
  }
  // The run as plain text, for a Slack thread or a tester's reply: the header, what it said, why it did that.
  let copied = $state(false);
  async function copyAsText() {
    const lines: string[] = [`${agent} · ${statusLabel(status)}`, headerLine, ""];
    if (reply) lines.push(t("What it said"), plainTimes(reply), "");
    if (why && (why.calls || why.hidden.length || why.stopped)) {
      lines.push(t("Why it did that"));
      const nA = why.allowed.reduce((n, x) => n + x.n, 0);
      const nB = why.blocked.reduce((n, x) => n + x.n, 0);
      if (nA) lines.push(`- ${nA === 1 ? t("1 call went through on its own: {list}", { list: allowedList }) : t("{n} calls went through on their own: {list}", { n: nA, list: allowedList })}`);
      for (const x of why.asked) lines.push(`- ${x.n === 1 ? t("{tool} asked you once: {outcome}", { tool: x.tool, outcome: askedOutcome(x) }) : t("{tool} asked you {n} times: {outcome}", { tool: x.tool, n: x.n, outcome: askedOutcome(x) })}`);
      if (nB) lines.push(`- ${nB === 1 ? t("1 call was blocked by the policy: {list}", { list: blockedList }) : t("{n} calls were blocked by the policy: {list}", { n: nB, list: blockedList })}`);
      if (why.hidden.length) lines.push(`- ${why.hidden.length === 1 ? t("1 tool was never offered, since no rule could allow it: {list}", { list: why.hidden.join(", ") }) : t("{n} tools were never offered, since no rule could allow them: {list}", { n: why.hidden.length, list: why.hidden.join(", ") })}`);
      if (stoppedText) lines.push(`- ${stoppedText}`);
    }
    try { await navigator.clipboard.writeText(lines.join("\n")); copied = true; setTimeout(() => (copied = false), 2000); } catch { /* no clipboard here */ }
  }
  const sandbox = $derived(start?.event["sandbox"] as { network: string } | undefined);
  // What the run produced comes first: the document it wrote (a brief), then what it said. The
  // step-by-step is for when you want to know how, so it folds away unless the run is still going.
  const doc = $derived.by(() => {
    const writes = (events ?? []).filter((e) => {
      if (e.event.type !== "tool.request") return false;
      const r = e.event["request"] as { tool?: string; args?: Record<string, unknown> } | undefined;
      return /write_file$/.test(r?.tool ?? "") && typeof r?.args?.["content"] === "string" && /\.md$/i.test(String(r?.args?.["path"] ?? ""));
    });
    const w = writes.at(-1);
    if (!w) return null;
    const ok = (events ?? []).some((e) => e.event.type === "tool.result" && e.event["callId"] === w.event["callId"] && e.event["ok"]);
    const r = w.event["request"] as { args: { path: string; content: string } };
    return ok ? { path: r.args.path, content: r.args.content } : null;
  });
  const reply = $derived.by(() => {
    const last = [...(events ?? [])].reverse().find((e) => e.event.type === "model.turn" && String(e.event["text"] ?? "").trim());
    return last ? String(last.event["text"]) : String(end?.event["summary"] ?? "");
  });
  const quota = $derived(end?.event["quota"] as { model: string; retryAt: string } | undefined);
  // With today's rules: the same calls decided again with the policy as it stands, for after an edit to the rules.
  // Asked for once the run is over, and again when the agent's file changes (the live list carries its rules).
  let replay = $state<Replay | null>(null);
  $effect(() => {
    live.tick;
    if (!end || !a?.configured) { replay = null; return; }
    void api.replay(agent, runId).then((r) => (replay = r)).catch(() => (replay = null));
  });
  const ruleFor = (c: Replay["changed"][number]) => (c.now.ruleIndex >= 0 ? t("rule {n} ({tool})", { n: c.now.ruleIndex + 1, tool: c.now.matched }) : t("no rule matches"));
  let steps = $state(false);
  // #/run/<agent>/<run>?call=<id> (from a decided ask in the inbox) opens the steps on that call.
  const focusCall = $derived(route.query["call"] ?? "");
  $effect(() => { if (status === "running" || focusCall) steps = true; });
</script>

<section class="space-y-5">
  <div class="rise flex flex-wrap items-center gap-3">
    <Mark name={agent} size={40} status={events && status === "running" ? "working" : "idle"} />
    <div class="min-w-0 flex-1">
      <div class="flex flex-wrap items-center gap-x-3 gap-y-1">
        <a href={href("agent", agent)} class="text-[20px] font-semibold tracking-tight hover:underline">{agent}</a>
        {#if events}<Status {status} blocked={status === "running" ? 0 : (why?.blocked.reduce((s, b) => s + b.n, 0) ?? 0)} />{/if}
        {#if end && !live.demo && a?.configured}<button class="btn py-0.5 text-[12px]" disabled={again} onclick={runAgain}>{again ? t("Starting…") : t("Run again")}</button>{/if}
      </div>
      {#if start}
        <div class="mt-0.5 text-[13px] text-fg-2">{headerLine}</div>
        <div class="mt-0.5 flex flex-wrap items-center gap-x-2 text-[12px] text-mute" title={t("run {id}", { id: runId })}>
          <span class="mono">{start.event["model"]}</span>
          {#if sandbox}<span>· {t("sandboxed, network {network}", { network: sandbox.network })}</span>{/if}
        </div>
      {/if}
    </div>
    <!-- On a phone the cost bar takes its own row under the header, instead of squeezing the text beside it. -->
    {#if events}<div class="basis-full sm:basis-auto"><Budget spent={cost} cap={a?.budget?.maxCostUsd ?? null} free={a?.budget?.free ?? (end?.event["priced"] === false)} /></div>{/if}
  </div>

  {#if missing}
    <Empty title={t("That run doesn't exist")} />
  {:else if events === null}
    {#if error}<LoadError message={error} />{:else}<Skeleton rows={6} h={40} />{/if}
  {:else}
    {#if status === "offline"}
      <div class="panel px-4 py-3 text-[14px] text-fg-2" role="status">{t("No network: the computer was asleep or offline, and nothing was changed.")}{#if scheduled}{" "}{t("The schedule will run it again once the network is back.")}{/if}</div>
    {:else if status === "busy" && busy}
      <div class="panel px-4 py-3 text-[14px] text-fg-2" role="status">{t("The model was busy ({model} said {reason}) through every retry, and nothing was changed.", { model: busy.model, reason: reasonLabel(busy.reason) })}{#if scheduled}{" "}{t("The schedule tries again in ten minutes.")}{/if}</div>
    {:else if status === "parked"}
      <div class="panel px-4 py-3 text-[14px] text-fg-2" role="status">{t("Waiting for your answer in the inbox. The run picks up right where it stopped once you decide; nothing is held open meanwhile.")}</div>
    {:else if status === "error"}
      <div class="panel px-4 py-3 text-[14px]" role="alert" style="border-color: color-mix(in oklab, var(--color-bad) 35%, var(--color-line))">{#if quota}{@const q = quota}{t("Gemini's daily limit for {model} is used up; it resets {when}. Add billing to the key, or switch the model.", { model: q.model, when: until(q.retryAt) })}{:else if signInServerOf(String(end?.event["summary"] ?? ""))}{stoppedText}<details class="mt-1.5 text-[12.5px] text-mute"><summary class="cursor-pointer">{t("Technical details")}</summary><code class="mono block whitespace-pre-wrap pt-1 [overflow-wrap:anywhere]">{stoppedRaw}</code></details>{:else}{plainTimes(String(end?.event["summary"] ?? ""))}{/if}</div>
    {/if}
    {#if doc}
      <article class="panel-raised rise p-5">
        <div class="mono mb-3 text-[11px] text-mute">{doc.path.split("/").pop()}</div>
        <div class="md space-y-2 text-[14.5px] leading-relaxed">{@html renderMarkdown(plainTimes(doc.content), { breaks: true })}</div>
      </article>
    {/if}
    {#if reply && status !== "error" && status !== "offline" && status !== "busy"}
      <div class="panel rise p-4">
        <div class="mb-2 flex items-baseline justify-between gap-3"><span class="text-[11px] uppercase tracking-wider text-mute">{t("What it said")}</span><button class="tap text-[11.5px] text-mute hover:text-fg" onclick={copyAsText}>{copied ? t("Copied") : t("Copy as text")}</button></div>
        <div class="md space-y-2 text-[14px] text-fg-2">{@html renderMarkdown(plainTimes(reply))}</div>
      </div>
    {/if}
    {#if why && (why.calls || why.hidden.length || why.stopped)}
      {@const nAllowed = why.allowed.reduce((s, a) => s + a.n, 0)}
      {@const nBlocked = why.blocked.reduce((s, b) => s + b.n, 0)}
      <div class="panel rise p-4">
        <h2 class="label mb-2">{t("Why it did that")}</h2>
        <ul class="list-disc space-y-1.5 pl-5 text-[13.5px] text-fg-2">
          {#if nAllowed}<li>{nAllowed === 1 ? t("1 call went through on its own: {list}", { list: allowedList }) : t("{n} calls went through on their own: {list}", { n: nAllowed, list: allowedList })}</li>{/if}
          {#each why.asked as a (a.tool)}<li>{a.n === 1 ? t("{tool} asked you once: {outcome}", { tool: a.tool, outcome: askedOutcome(a) }) : t("{tool} asked you {n} times: {outcome}", { tool: a.tool, n: a.n, outcome: askedOutcome(a) })}</li>{/each}
          {#if nBlocked}<li>{nBlocked === 1 ? t("1 call was blocked by the policy: {list}", { list: blockedList }) : t("{n} calls were blocked by the policy: {list}", { n: nBlocked, list: blockedList })}</li>{/if}
          {#if why.hidden.length}<li>{why.hidden.length === 1 ? t("1 tool was never offered, since no rule could allow it: {list}", { list: why.hidden.join(", ") }) : t("{n} tools were never offered, since no rule could allow them: {list}", { n: why.hidden.length, list: why.hidden.join(", ") })}</li>{/if}
          {#if why.stopped && !stoppedRaw}<li style="color: var(--color-bad)">{stoppedText}</li>{:else if why.stopped && a?.availability?.reasons.some((r) => r.kind === "signin")}<li style="color: var(--color-bad)">{stoppedText} <a href={href("agent", agent)} class="underline">{t("Open {name}", { name: displayName(agent) })}</a></li>{/if}
        </ul>
      </div>
    {/if}
    {#if replay && replay.calls && why && (why.calls || why.hidden.length)}
      <div class="panel rise p-4">
        <h2 class="label mb-2">{t("With today's rules")}</h2>
        {#if !replay.changed.length}
          <p class="text-[13.5px] text-fg-2">{replay.calls === 1 ? t("Today's rules would do the same with its one call.") : t("Today's rules would do the same with all {n} calls.", { n: replay.calls })}</p>
        {:else}
          <p class="mb-1.5 text-[13.5px] text-fg-2">{replay.changed.length === 1 ? t("Of {n} calls, 1 would go another way with today's rules:", { n: replay.calls }) : t("Of {n} calls, {k} would go another way with today's rules:", { n: replay.calls, k: replay.changed.length })}</p>
          <ul class="list-disc space-y-1.5 pl-5 text-[13.5px] text-fg-2">
            {#each replay.changed as c (c.callId)}
              <li><span class="mono text-[12.5px]">{c.tool}</span>: {actionWord(c.was)}, {wouldWord(c.now.action)} <span class="text-mute">({ruleFor(c)})</span></li>
            {/each}
          </ul>
        {/if}
        <p class="mt-2 text-[12px] text-mute">{t("Nothing ran: the same calls, decided again with the rules as they stand now. Useful after you change them.")}</p>
      </div>
    {/if}
    <details class="panel" bind:open={steps}>
      <summary class="cursor-pointer px-4 py-3 text-[13.5px] text-fg-2">{t("How it was made")} <span class="text-mute">· {t("{n} steps", { n: events.length })}</span></summary>
      <div class="border-t hairline p-4"><Timeline {events} {asks} running={status === "running"} focus={focusCall} /></div>
    </details>
  {/if}
</section>
