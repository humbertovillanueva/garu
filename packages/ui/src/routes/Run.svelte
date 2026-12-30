<script lang="ts">
  import { api, live, agentByName, loader, HttpError, errorText } from "../lib/api.svelte";
  import { announce } from "../lib/a11y.svelte";
  import { signInServerOf } from "../lib/reconcile";
  import { serviceName, jobOf } from "../lib/jobs";
  import { displayName, headline } from "../lib/text";
  import { describeAsk } from "../lib/asks";
  import { storyOf, type DecisionFact, type DecisionOutcome } from "../lib/runstory";
  import { failureWords } from "../lib/runwords";
  import { KIND_COLOR } from "../lib/colors";
  import ReviewCard from "../lib/components/ReviewCard.svelte";
  import LoadError from "../lib/components/LoadError.svelte";
  import { href, route } from "../lib/router.svelte";
  import { span, humanTime, clock, cronLabel, triggerLabel, plainTimes, until, statusLabel, actionWord, wouldWord, expired } from "../lib/format";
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
    const lines: string[] = [`${displayName(agent)} · ${statusLabel(status)}`, headerLine, ""];
    if (story) { lines.push(story.did); if (story.detail) lines.push(story.detail); for (const l of story.lines) lines.push(`- ${l.text}${l.sub ? ` ${l.sub}` : ""}${l.when ? ` (${l.when})` : ""}`); lines.push(""); }
    if (reply && story?.claimWithheld) lines.push(t("The agent's own words, not confirmed by the record:"), `“${plainTimes(reply).trim()}”`, "");
    else if (reply && saysMore) lines.push(t("What it said"), plainTimes(reply), "");
    if (why && (why.allowed.length || why.hidden.length)) {
      lines.push(t("Why it did that"));
      const nA = why.allowed.reduce((n, x) => n + x.n, 0);
      if (nA) lines.push(`- ${nA === 1 ? t("1 call went through on its own: {list}", { list: allowedList }) : t("{n} calls went through on their own: {list}", { n: nA, list: allowedList })}`);
      if (why.hidden.length) lines.push(`- ${why.hidden.length === 1 ? t("1 tool was never offered, since no rule could allow it: {list}", { list: why.hidden.join(", ") }) : t("{n} tools were never offered, since no rule could allow them: {list}", { n: why.hidden.length, list: why.hidden.join(", ") })}`);
    }
    try { await navigator.clipboard.writeText(lines.join("\n")); copied = true; setTimeout(() => (copied = false), 2000); } catch { /* no clipboard here */ }
  }
  const sandbox = $derived(start?.event["sandbox"] as { network: string } | undefined);
  // The decisions in this run, each with what came of it and what the call itself then did; the run, the decision and
  // the call's result are three facts, kept apart.
  const decisions = $derived.by((): DecisionFact[] => {
    const evs = events ?? [];
    const out: DecisionFact[] = [];
    for (const env of evs) {
      if (env.event.type !== "tool.request") continue;
      const callId = env.event["callId"] as string;
      const kids = evs.filter((e) => e !== env && e.event["callId"] === callId);
      const askedEv = kids.find((e) => e.event.type === "approval.requested");
      if (!askedEv) continue;
      const req = env.event["request"] as { server?: string; tool: string; args: Record<string, unknown> };
      const toolId = req.server ? `${req.server}.${req.tool}` : req.tool;
      const words = describeAsk({ tool: toolId, args: req.args ?? {} }, t);
      const resolved = kids.find((e) => e.event.type === "approval.resolved");
      const fromInbox = asks.find((x) => x.callId === callId)?.decision;
      // The last result decides (a first attempt may have been cut off and tried again).
      const results = kids.filter((e) => e.event.type === "tool.result");
      const result = results[results.length - 1];
      const retried = kids.some((e) => e.event.type === "tool.retry") || results.slice(0, -1).some((e) => !(e.event["ok"] as boolean));
      let outcome: DecisionOutcome; let decidedAt: string | undefined; let note: string | undefined;
      if (resolved) { outcome = resolved.event["approved"] ? "approved" : expired(resolved.event["by"] as string) ? "expired" : "declined"; decidedAt = resolved.ts; note = resolved.event["note"] as string | undefined; }
      else if (fromInbox) { outcome = fromInbox.approved ? "approved" : expired(fromInbox.by) ? "expired" : "declined"; decidedAt = fromInbox.at; note = fromInbox.note; }
      else outcome = end ? "unanswered" : "waiting";
      const blockedAfter = resolved ? kids.some((e) => e.event.type === "policy.decision" && e.seq > resolved.seq && (e.event["decision"] as { action: string }).action === "block") : false;
      const executed = outcome === "approved" ? (result ? ((result.event["ok"] as boolean) ? "ok" : "failed") : blockedAfter ? "blocked" : !end && live_ ? "pending" : null) : null;
      const error = result?.event["error"] as string | undefined;
      out.push({ callId, tool: toolId, phrase: words.phrase, askedAt: askedEv.ts, ...(decidedAt ? { decidedAt } : {}), outcome, executed, ...(retried ? { retried } : {}), ...(error && executed !== "ok" ? { error } : {}), ...(note ? { note } : {}) });
    }
    // The model asked again and a later approved call of the same tool went through: the earlier miss is superseded.
    out.forEach((d, i) => { if (d.outcome === "approved" && d.executed !== "ok" && d.executed !== "pending" && out.slice(i + 1).some((x) => x.tool === d.tool && x.outcome === "approved" && x.executed === "ok")) d.superseded = true; });
    return out;
  });
  /** The calls the rules refused outright; an edited approval they refused belongs to its decision's line instead. */
  const blockedIds = $derived.by(() => { const evs = events ?? []; const approved = new Set(evs.filter((e) => e.event.type === "approval.resolved").map((e) => e.event["callId"] as string)); return [...new Set(evs.filter((e) => e.event.type === "policy.decision" && (e.event["decision"] as { action: string }).action === "block").map((e) => e.event["callId"] as string))].filter((id) => !approved.has(id)); });
  const blockedCall = $derived(blockedIds[0]);
  const nBlockedCalls = $derived(blockedIds.length);
  /** A sign-in that had ended when it ran, and whether it still has. */
  const signInFact = $derived.by(() => { const srv = why?.stopped ? signInServerOf(why.stopped) : null; return srv ? { service: serviceName(srv), still: Boolean(a?.availability?.reasons.some((r) => r.kind === "signin" && r.server === srv)) } : null; });
  /** The outcome the agent reported, or the first sentence of what it said. */
  const outcomeText = $derived.by(() => { const o = [...(events ?? [])].reverse().find((e) => e.event.type === "run.outcome")?.event["summary"] as string | undefined; if (o?.trim()) return headline(plainTimes(o.trim()), 160); const r = [...(events ?? [])].reverse().find((e) => e.event.type === "model.turn" && String(e.event["text"] ?? "").trim()); return r ? headline(plainTimes(String(r.event["text"])), 120) : null; });
  const story = $derived(events ? storyOf({
    agent: displayName(agent),
    job: a ? jobOf(a, t).noun : t("job"),
    status,
    trigger: String(start?.event["trigger"] ?? ""),
    calls: why?.calls ?? 0,
    outcome: outcomeText,
    reason: status === "error" && !signInFact ? failureWords(String(end?.event["summary"] ?? "")) : null,
    signIn: signInFact,
    blocked: { n: nBlockedCalls, ...(blockedCall ? { callId: blockedCall } : {}) },
    decisions,
    canRun: Boolean(a?.configured && !live.demo && a.availability?.canRun !== false),
    scheduled,
  }, t, (iso) => humanTime(iso)) : null);
  const toneColor = (tone: string) => (tone === "ok" ? "var(--color-ok)" : tone === "bad" ? "var(--color-bad)" : tone === "warn" || tone === "ask" ? "var(--color-ask)" : "var(--color-mute)");
  /** The asks of this run still open: the shared card, live, right under the summary. */
  const openAsks = $derived(live.pending.filter((p) => p.runId === runId));
  const color = $derived(a?.persona?.kind ? KIND_COLOR[a.persona.kind] : "var(--color-fg)");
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
  /** "What it said" adds something only when it says more than the summary already did. */
  const saysMore = $derived(Boolean(reply) && plainTimes(reply).replace(/\s+/g, " ").trim() !== (outcomeText ?? "").replace(/\s+/g, " ").trim() && (status === "ok" || status === "running" || status === "parked"));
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
  // #/run/<agent>/<run>?call=<id> (from a decided ask in the inbox) opens the steps on that call, in place: the page
  // still leads with its summary, whose "View request details" scrolls down to the step.
  /** The call the address names: the one the Inbox's row was about. Selected in the summary and the timeline; its arguments stay folded until asked. */
  const fromInbox = $derived(route.query["call"] ?? "");
  let focusCall = $state(route.query["call"] ?? "");
  $effect(() => { if (status === "running" || focusCall) steps = true; });
  function showCall(callId: string) {
    steps = true; focusCall = callId;
    // Instant, not smooth: the jump is the point, and a tab that is not in front gets no frames to animate with. The
    // keyboard lands on the step's own disclosure, so the next key reveals or moves on.
    setTimeout(() => { const el = document.getElementById(`call-${callId}`); el?.scrollIntoView({ block: "center" }); document.getElementById(`call-${callId}-toggle`)?.focus({ preventScroll: true }); }, 60);
  }
</script>

<section class="space-y-5">
  <!-- Who, how it started, when: the portrait and the name lead to the profile. -->
  <header class="rise flex items-start gap-3">
    <a href={href("agent", agent)} class="flex-none" aria-hidden="true" tabindex="-1"><Mark name={agent} size={40} status={events && status === "running" ? "working" : "idle"} /></a>
    <div class="min-w-0 flex-1">
      <div class="flex flex-wrap items-center gap-x-3 gap-y-1">
        <a href={href("agent", agent)} class="text-[20px] font-semibold tracking-tight hover:underline" style="color: {color}">{displayName(agent)}</a>
        {#if events}<Status {status} />{/if}
      </div>
      {#if start}<div class="mt-0.5 text-[13px] text-fg-2">{[how, humanTime(start.ts), lateMs >= 60_000 && due ? t("started {span} late, due {time}", { span: span(lateMs), time: clock(due) }) : "", end ? t("took {duration}", { duration: span(tookMs) }) : ""].filter(Boolean).join(" · ")}</div>{/if}
    </div>
  </header>

  {#if missing}
    <Empty title={t("That run doesn't exist")} />
  {:else if events === null}
    {#if error}<LoadError message={error} />{:else}<Skeleton rows={6} h={40} />{/if}
  {:else if story}
    <!-- The run in three facts: what it did, what failed or waited on you, what to do now. -->
    <div class="panel-raised rise p-5">
      <p class="text-[17px] font-semibold leading-snug text-fg [overflow-wrap:anywhere]">{story.did}</p>
      {#if story.detail}<p class="mt-1.5 text-[15px] leading-relaxed text-fg-2 [overflow-wrap:anywhere]">{story.detail}</p>{/if}
      {#if quota}<p class="mt-2 text-[13.5px]" style="color: var(--color-bad)">{t("Gemini's daily limit for {model} is used up; it resets {when}. Add billing to the key, or switch the model.", { model: quota.model, when: until(quota.retryAt) })}</p>{/if}
      {#if status === "budget_exceeded" || story.lines.length}
        <ul class="mt-4 space-y-3">
          {#each story.lines as l, i (i)}
            {@const selected = Boolean(l.link && fromInbox && l.link.callId === fromInbox)}
            <li class="flex gap-3 rounded-lg text-[14px]" class:-mx-2={selected} class:px-2={selected} class:py-1.5={selected} style={selected ? "background: color-mix(in oklab, var(--color-accent) 10%, transparent)" : ""} aria-current={selected ? "true" : undefined}>
              <span class="dot mt-2 flex-none" style="background: {toneColor(l.tone)}"></span>
              <div class="min-w-0 flex-1">
                <p class="text-fg [overflow-wrap:anywhere]">{#if selected}<span class="tag tag-accent mr-2 align-middle !text-[11px]">{t("From Inbox")}</span>{/if}{l.text}{#if l.sub}{" "}<span class="text-fg-2">{l.sub}</span>{/if}</p>
                {#if l.when || l.link}
                  <p class="mt-0.5 flex flex-wrap items-center gap-x-3 text-[12.5px] text-mute">
                    {#if l.when}<span>{l.when}</span>{/if}
                    {#if l.link}{@const link = l.link}<button type="button" class="tap underline underline-offset-2 hover:text-fg" aria-label={t("{label}: {what}", { label: link.label, what: l.text })} onclick={() => showCall(link.callId)}>{link.label}</button>{/if}
                  </p>
                {/if}
              </div>
            </li>
          {/each}
        </ul>
      {/if}
      <div class="mt-3 flex justify-end"><button type="button" class="tap text-[12px] text-mute hover:text-fg" onclick={copyAsText}>{copied ? t("Copied") : t("Copy as text")}</button></div>
      {#if story.next}
        <div class="mt-4 flex flex-wrap items-center gap-x-3 gap-y-2">
          {#if story.next.kind === "start"}
            <button class="btn !py-1.5 !text-[13px]" disabled={again} onclick={runAgain}>{again ? t("Starting…") : story.next.label}</button>
          {:else}
            <a class="btn !py-1.5 !text-[13px]" href={href("agent", agent)}>{story.next.label}</a>
          {/if}
          <span class="text-[12.5px] text-mute">{story.next.explain}</span>
        </div>
      {/if}
    </div>
    {#each openAsks as r (r.id)}<ReviewCard req={r} />{/each}

    {#if doc}
      <article class="panel-raised rise p-5">
        <div class="mono mb-3 text-[11px] text-mute">{doc.path.split("/").pop()}</div>
        <div class="md space-y-2 text-[14.5px] leading-relaxed">{@html renderMarkdown(plainTimes(doc.content), { breaks: true })}</div>
      </article>
    {/if}
    {#if story.claimWithheld && reply}
      <!-- The record shows an approved call that did not go through; the agent's own account is kept, unchanged, behind a fold. -->
      <details class="panel">
        <summary class="cursor-pointer px-4 py-3 text-[13.5px] text-fg-2">{t("Original agent reply")}</summary>
        <div class="md space-y-2 border-t hairline px-4 py-3 text-[14px] text-fg-2">{@html renderMarkdown(plainTimes(reply))}</div>
      </details>
    {:else if saysMore}
      <div class="panel rise p-4">
        <div class="mb-2 text-[11px] uppercase tracking-wider text-mute">{t("What it said")}</div>
        <div class="md space-y-2 text-[14px] text-fg-2">{@html renderMarkdown(plainTimes(reply))}</div>
      </div>
    {/if}
    {#if why && (why.allowed.length || why.hidden.length)}
      {@const nAllowed = why.allowed.reduce((s, x) => s + x.n, 0)}
      <!-- The routine part: what went through on its own, and what was never offered. The blocks and the asks are above. -->
      <details class="panel">
        <summary class="cursor-pointer px-4 py-3 text-[13.5px] text-fg-2">{t("Why it did that")}</summary>
        <ul class="list-disc space-y-1.5 border-t hairline px-4 py-3 pl-9 text-[13.5px] text-fg-2">
          {#if nAllowed}<li>{nAllowed === 1 ? t("1 call went through on its own: {list}", { list: allowedList }) : t("{n} calls went through on their own: {list}", { n: nAllowed, list: allowedList })}</li>{/if}
          {#if why.hidden.length}<li>{why.hidden.length === 1 ? t("1 tool was never offered, since no rule could allow it: {list}", { list: why.hidden.join(", ") }) : t("{n} tools were never offered, since no rule could allow them: {list}", { n: why.hidden.length, list: why.hidden.join(", ") })}</li>{/if}
        </ul>
      </details>
    {/if}
    {#if replay && replay.calls && why && (why.calls || why.hidden.length)}
      <details class="panel">
        <summary class="cursor-pointer px-4 py-3 text-[13.5px] text-fg-2">{t("How today's rules compare")}</summary>
        <div class="border-t hairline px-4 py-3">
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
          <p class="mt-2 text-[12px] text-mute">{t("This comparison runs no tools and changes no past outcome: what was blocked or approved then stands as recorded.")}</p>
        </div>
      </details>
    {/if}
    <details class="panel">
      <summary class="cursor-pointer px-4 py-3 text-[13.5px] text-fg-2">{t("Technical details")}</summary>
      <div class="space-y-2 border-t hairline px-4 py-3 text-[13px] text-fg-2">
        {#if start}<p class="[overflow-wrap:anywhere]"><span class="mono">{start.event["model"]}</span>{#if sandbox} · {t("sandboxed, network {network}", { network: sandbox.network })}{/if} · {turns === 1 ? t("1 turn") : t("{n} turns", { n: turns })}{#if asleep} · {t("{asleep} with the computer asleep", { asleep: span(asleep) })}{/if}{#if parkedMs >= 60_000} · {t("parked {span} for your answer", { span: span(parkedMs) })}{/if}</p>{/if}
        <div class="max-w-[360px]"><Budget spent={cost} cap={a?.budget?.maxCostUsd ?? null} free={a?.budget?.free ?? (end?.event["priced"] === false)} /></div>
        {#if stoppedRaw}<p class="text-mute">{t("The server's words:")} <code class="mono [overflow-wrap:anywhere]">{stoppedRaw}</code></p>{/if}
        {#each decisions.filter((d) => d.error) as d (d.callId)}<p class="text-mute"><span class="mono">{d.tool}</span>: <code class="mono [overflow-wrap:anywhere]">{d.error}</code></p>{/each}
        <p class="mono text-[12px] text-mute">{t("run {id}", { id: runId })}</p>
      </div>
    </details>
    <details class="panel" bind:open={steps}>
      <summary class="cursor-pointer px-4 py-3 text-[13.5px] text-fg-2">{t("How it was made")} <span class="text-mute">· {t("{n} steps", { n: events.length })}</span></summary>
      <div class="border-t hairline p-4"><Timeline {events} {asks} running={status === "running"} focus={focusCall} scroll={false} /></div>
    </details>
  {/if}
</section>
