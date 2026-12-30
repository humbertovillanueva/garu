<script lang="ts">
  import { displayName } from "../lib/text";
  import { api, live, refreshCore, errorText, agentByName } from "../lib/api.svelte";
  import { KIND_COLOR, NO_FACE_COLOR } from "../lib/colors";
  import { isApp } from "../lib/server.svelte";
  import { openPalette } from "../lib/palette.svelte";
  import Icon from "../lib/components/Icon.svelte";
  import { announce } from "../lib/a11y.svelte";
  import { href, remembered, remember } from "../lib/router.svelte";
  import { when, until, expired, clock } from "../lib/format";
  import { describeAsk, actWords, grantWords } from "../lib/asks";
  import { batchPayload, planBulk, stalePlan, type BulkPlan } from "../lib/bulk";
  import { editingAsks } from "../lib/editing.svelte";
  import ReviewCard from "../lib/components/ReviewCard.svelte";
  import SuggestionCard from "../lib/components/SuggestionCard.svelte";
  import Mark from "../lib/components/Mark.svelte";
  import Skeleton from "../lib/components/Skeleton.svelte";
  import Empty from "../lib/components/Empty.svelte";
  import { t } from "../lib/i18n.svelte";
  import { ticker } from "../lib/clock.svelte";

  // The decided ones come with every refresh (live.recent), so this page sends no request of its own.
  const recent = $derived(live.recent.filter((x) => x.decision));
  // The newest five decisions, the rest a tap away: the history is the list most people never scroll.
  const SHOWN = 5;
  let allRecent = $state(remembered("inbox.allRecent", false as boolean));
  $effect(() => remember("inbox.allRecent", allRecent));
  const shownRecent = $derived(allRecent ? recent : recent.slice(0, SHOWN));
  const colorOf = (name: string) => { const k = agentByName(name)?.persona?.kind; return k ? KIND_COLOR[k] : NO_FACE_COLOR; };
  // The week's decisions in three numbers: asked, approved, declined (expired counts as declined).
  // Today and the six days before it, from their first midnight: the same week Home's bars show.
  // The server counts the week over every record (the history here holds the newest fifty); an older server leaves it to this list.
  const weekAgo = $derived.by(() => { const d = new Date(ticker.now); d.setDate(d.getDate() - 6); d.setHours(0, 0, 0, 0); return d.getTime(); });
  const week = $derived.by(() => {
    if (live.week) return live.week;
    const mine = recent.filter((r) => r.decision && Date.parse(r.decision.at) >= weekAgo);
    const approved = mine.filter((r) => r.decision?.approved).length, expiredN = mine.filter((r) => !r.decision?.approved && expired(r.decision?.by)).length;
    return { decided: mine.length, approved, expired: expiredN, declined: mine.length - approved - expiredN };
  });
  let busy = $state(false);
  // What the last bulk action or revoke couldn't do, in a sentence.
  let notice = $state<string | null>(null);
  // Agents with more than one ask waiting: each gets its own "all".
  const crowded = $derived.by(() => { const n = new Map<string, number>(); for (const p of live.pending) n.set(p.agent, (n.get(p.agent) ?? 0) + 1); return [...n.entries()].filter(([, c]) => c > 1).map(([agent, count]) => ({ agent, count })); });
  /** A bulk decision is planned first: the exact asks it would decide, and the ones it would skip and why; committed only on a second press. */
  let plan = $state<BulkPlan | null>(null);
  const bulkContext = {
    isEditing: (id: string) => editingAsks.has(id),
    signinMissing: (agent: string, server: string) => agentByName(agent)?.availability?.reasons.find((r) => r.kind === "signin" && r.server === server)?.server ?? null,
    words: (p: { agent: string; tool: string; args?: Record<string, unknown> }) => `${displayName(p.agent)}: ${describeAsk({ tool: p.tool, args: p.args ?? {} }, t).phrase}`,
  };
  function planBatch(approve: boolean, agent?: string) {
    notice = null;
    plan = planBulk(live.pending, approve, agent, bulkContext, t);
  }
  // The plan goes stale while it is read: an included card enters edit mode, or an ask goes. Then it is withdrawn and said so;
  // the owner reads a fresh list before any yes. An ask that arrives meanwhile is simply not in it.
  function staleWords(s: NonNullable<ReturnType<typeof stalePlan>>) {
    return s.why === "editing" ? t("The list changed: {words} is being edited now. Press the button again to read it afresh.", { words: s.words }) : t("The list changed: {words} is no longer waiting. Press the button again to read it afresh.", { words: s.words });
  }
  $effect(() => { if (!plan) return; const s = stalePlan(plan, live.pending, (id) => editingAsks.has(id)); if (s) { plan = null; notice = staleWords(s); } });
  async function batch() {
    if (busy || !plan) return;
    const p = plan; plan = null;
    // Checked again at the moment of the yes, against the page as it stands now.
    const s = stalePlan(p, live.pending, (id) => editingAsks.has(id));
    if (s) { notice = staleWords(s); return; }
    if (!p.go.length) return;
    busy = true; notice = null;
    try {
      const { ids, approve } = batchPayload(p);
      const { results } = await api.batch(ids, approve);
      const done = new Set(results.filter((r) => r.ok).map((r) => r.id));
      const skipped = results.filter((r) => !r.ok).map((r) => `${p.go.find((x) => x.id === r.id)?.words ?? r.id} (${r.error ?? t("already decided")})`);
      if (skipped.length) notice = (p.approve ? t("Not approved: {list}.", { list: skipped.join("; ") }) : t("Not declined: {list}.", { list: skipped.join("; ") }));
      announce(p.approve ? t("{n} approved", { n: done.size }) : t("{n} declined", { n: done.size }));
      live.pending = live.pending.filter((x) => !done.has(x.id));
      live.tick++;
      void refreshCore().catch(() => {});
    } catch (e) { notice = errorText(e); } finally { busy = false; }
  }
  /** When a permission ends: the wait and the clock time while it is close ("in 25 min, at 3:42 PM"), the day and time when it is further out. */
  const endsWords = (iso: string) => { const u = until(iso); return /\d:\d\d/.test(u) ? u : t("{until}, at {time}", { until: u, time: clock(iso) }); };
  let revoking = $state<string | null>(null);
  async function revoke(id: string) {
    if (revoking) return;
    revoking = id; notice = null;
    try { await api.revokeGrant(id); live.grants = live.grants.filter((g) => g.id !== id); live.tick++; }
    catch (e) { notice = errorText(e); }
    finally { revoking = null; }
  }
  // The keyboard, on a desktop: j and k move between the waiting cards, a approves the selected one, d declines it.
  // Nothing happens while typing in a field, and the hint only shows where a keyboard is likely.
  let selectedId = $state<string | null>(null);
  const selected = $derived(selectedId ? live.pending.findIndex((p) => p.id === selectedId) : -1);
  let cards = $state<ReviewCard[]>([]);
  const hasKeyboard = typeof window !== "undefined" && window.matchMedia("(hover: hover) and (pointer: fine)").matches;
  function onKey(e: KeyboardEvent) {
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (e.metaKey || e.ctrlKey || e.altKey || e.repeat || tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || (e.target as HTMLElement | null)?.isContentEditable) return;
    const n = live.pending.length;
    if (!n) return;
    if (e.key === "j" || e.key === "k") {
      e.preventDefault();
      const i = selected < 0 ? 0 : Math.min(n - 1, Math.max(0, selected + (e.key === "j" ? 1 : -1)));
      selectedId = live.pending[i]!.id;
      document.querySelectorAll<HTMLElement>("[data-review-card]")[i]?.scrollIntoView({ block: "nearest" });
    } else if ((e.key === "a" || e.key === "d") && selected >= 0 && selected < n) {
      e.preventDefault();
      const card = cards[selected];
      if (!card) return;
      // The same path as the buttons: a consequential yes asks "Go ahead?" first, and a second a confirms it.
      if (e.key === "a") card.approve(); else void card.decline();
    }
  }
  // The empty state is what you see most of the time, so it says what happens next.
  const nextUp = $derived.by(() => {
    const soon = live.agents.filter((a) => a.nextRun && a.status === "scheduled").sort((a, b) => a.nextRun!.localeCompare(b.nextRun!))[0];
    return soon ? t("Next up: {agent}, {when}.", { agent: displayName(soon.name), when: until(soon.nextRun) }) : live.up ? t("No schedules are set.") : t("Schedules aren't running right now.");
  });
</script>

<svelte:window onkeydown={onKey} />

<section class="space-y-7">
  <div class="rise flex flex-wrap items-start justify-between gap-4">
    <div>
      <h1 class="title">{t("Inbox")}</h1>
      <p class="mt-2 text-[15px] text-mute">
        {#if live.loaded}{live.pending.length === 1 ? t("1 waiting") : t("{n} waiting", { n: live.pending.length })} · {week.decided === 1 ? t("1 decided this week") : t("{n} decided this week", { n: week.decided })}{#if hasKeyboard && live.pending.length}<span class="hidden text-[13px] lg:inline">{" · "}<span class="mono">j</span> / <span class="mono">k</span> {t("to move")} · <span class="mono">a</span> {t("to approve")} · <span class="mono">d</span> {t("to decline")}</span>{/if}{/if}
      </p>
    </div>
    {#if !isApp}
      <button type="button" class="hidden min-w-[240px] items-center gap-2 rounded-xl border hairline bg-panel px-3 py-2 text-left text-[13.5px] text-mute transition hover:border-line-2 hover:text-fg lg:flex" onclick={openPalette}><Icon name="spark" size={15} /><span>{t("Jump or search")}</span><span class="mono ml-auto text-[12px]">⌘K</span></button>
    {/if}
  </div>

  <div class="grid items-start gap-7 lg:grid-cols-[minmax(0,1fr)_300px]">
    <div class="min-w-0 space-y-7">
      <div class="space-y-3">
        <h2 class="label" class:label-ask={live.pending.length > 0}>{t("Waiting")}</h2>
        {#if !live.loaded}
          <Skeleton rows={2} h={160} />
        {:else if live.pending.length === 0}
          <div class="panel flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 text-[13.5px]" role="status"><span class="dot flex-none" style="background: var(--color-ok)"></span><span class="font-medium text-fg">{t("No approvals waiting")}</span><span class="text-mute">{nextUp}</span></div>
        {:else}
          {#if live.pending.length > 1}
            <div class="flex flex-wrap items-center gap-2 text-[13px]">
              <button class="btn btn-ok" disabled={busy || Boolean(plan)} onclick={() => planBatch(true)}>{t("Approve all")}</button>
              <button class="btn btn-bad" disabled={busy || Boolean(plan)} onclick={() => planBatch(false)}>{t("Decline all")}</button>
              <span class="text-[12px] text-mute">{t("Read them first; \"all\" means all.")}</span>
            </div>
            {#if plan}
              <div class="panel-raised space-y-2 p-4 text-[13.5px]" role="dialog" aria-label={plan.approve ? t("Approve these?") : t("Decline these?")}>
                <p class="font-medium">{plan.approve ? (plan.go.length === 1 ? t("Approve this 1?") : t("Approve these {n}?", { n: plan.go.length })) : (plan.go.length === 1 ? t("Decline this 1?") : t("Decline these {n}?", { n: plan.go.length }))}</p>
                <ul class="list-disc space-y-0.5 pl-5 text-fg-2">{#each plan.go as x (x.id)}<li class="[overflow-wrap:anywhere]">{x.words}</li>{/each}</ul>
                {#if plan.skip.length}<p class="text-mute">{t("Skipped:")}</p><ul class="list-disc space-y-0.5 pl-5 text-mute">{#each plan.skip as x (x.id)}<li class="[overflow-wrap:anywhere]">{x.words} · {x.why}</li>{/each}</ul>{/if}
                <div class="flex flex-wrap gap-2 pt-1">
                  {#if plan.go.length}<button class="btn {plan.approve ? 'btn-ok' : 'btn-bad'}" disabled={busy} onclick={batch}>{plan.approve ? t("Yes, approve {n}", { n: plan.go.length }) : t("Yes, decline {n}", { n: plan.go.length })}</button>{/if}
                  <button class="btn" disabled={busy} onclick={() => (plan = null)}>{t("Not yet")}</button>
                </div>
              </div>
            {/if}
            {#if crowded.length > 0 && crowded.length < new Set(live.pending.map((p) => p.agent)).size + 1}
              {#each crowded as c (c.agent)}
                {#if c.count < live.pending.length}
                  <div class="flex flex-wrap items-center gap-2 text-[13px]">
                    <span class="text-fg-2">{t("{n} from {agent}.", { n: c.count, agent: displayName(c.agent) })}</span>
                    <button class="btn btn-ok !py-1.5 !text-[12.5px]" disabled={busy || Boolean(plan)} onclick={() => planBatch(true, c.agent)}>{t("Approve all from {agent}", { agent: displayName(c.agent) })}</button>
                    <button class="btn btn-bad !py-1.5 !text-[12.5px]" disabled={busy || Boolean(plan)} onclick={() => planBatch(false, c.agent)}>{t("Decline all from {agent}", { agent: displayName(c.agent) })}</button>
                  </div>
                {/if}
              {/each}
            {/if}
          {/if}
          <div class="space-y-3">{#each live.pending as r, i (r.id)}<div data-review-card><ReviewCard req={r} selected={i === selected} bind:this={cards[i]} /></div>{/each}</div>
        {/if}
      </div>

      {#if notice}
        <div class="panel flex items-center gap-3 px-4 py-3 text-[13.5px] text-fg-2" role="status"><span class="dot flex-none" style="background: var(--color-ask)"></span>{notice}</div>
      {/if}

      {#if live.suggestions.length}
        <div class="space-y-3">
          <h2 class="label">{t("Garu noticed")}</h2>
          {#each live.suggestions as s (s.id)}<SuggestionCard {s} />{/each}
        </div>
      {/if}

      <!-- What is allowed right now outranks what was decided before: the 24-hour grants sit above the history. With none, one quiet line. -->
      <div class="space-y-3">
        <h2 class="label">{t("Temporary permissions")}</h2>
        {#if live.grants.length}
          <div class="panel rise p-4">
          <div class="space-y-3">
            {#each live.grants as g (g.id)}
              <div class="text-[13.5px]">
                <div class="flex items-start gap-2"><Mark name={g.agent} size={22} /><span class="min-w-0 [overflow-wrap:anywhere] leading-snug"><span class="font-bold" style="color: {colorOf(g.agent)}">{displayName(g.agent)}</span> {grantWords({ agent: g.agent, tool: g.tool, scope: g.scope ?? null, durationMs: Date.parse(g.expiresAt) - Date.parse(g.createdAt) }, t).replace(/^\S+\s/, "")} <span class="mono text-[11px] text-mute">{g.tool}</span></span></div>
                <div class="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 pl-[30px] text-[12.5px] text-mute"><span>{t("ends {when} · used {n}×", { when: endsWords(g.expiresAt), n: g.uses })}</span><button class="tap min-w-11 justify-center px-2 hover:text-fg" style="color: var(--color-accent)" disabled={revoking === g.id} onclick={() => revoke(g.id)}>{revoking === g.id ? t("Revoking…") : t("Revoke")}</button></div>
              </div>
            {/each}
          </div>
          </div>
        {:else}
          <p class="text-[13px] text-mute">{t("No temporary permissions. Open More on a request to allow it for 24 hours.")}</p>
        {/if}
      </div>

      {#if recent.length}
        <div class="space-y-3">
          <h2 class="label">{t("Decided recently")}</h2>
          <div class="panel rise divide-y divide-line overflow-hidden">
            {#each shownRecent as r (r.id)}
              <!-- The link lands on this ask's step in the run, opened and in view. -->
              {@const described = describeAsk({ tool: r.tool, args: r.args ?? {} }, t)}
              {@const phrase = described.shape === "generic" ? actWords(r.tool, t) : described.phrase}
              <a href="{href('run', r.agent, r.runId)}?call={encodeURIComponent(r.callId)}" class="row flex flex-wrap items-center gap-x-3.5 gap-y-1 px-4 py-3 text-[13.5px]">
                <span class="min-w-0 flex-1 truncate font-bold sm:w-[88px] sm:flex-none" style="color: {colorOf(r.agent)}">{displayName(r.agent)}</span>
                <span class="order-last min-w-0 basis-full text-[13px] text-fg-2 [overflow-wrap:anywhere] sm:order-none sm:basis-0 sm:flex-1 sm:text-[13.5px]">{t("asked to {phrase}", { phrase })}{#if !phrase.includes(r.tool)}{" "}<span class="mono text-[11px] text-mute">{r.tool}</span>{/if}</span>
                {#if expired(r.decision?.by)}
                  <span class="tag tag-bad">{t("expired")}</span>
                {:else}
                  <span class="tag" class:tag-ok={r.decision?.approved} class:tag-bad={!r.decision?.approved}>{r.decision?.approved ? t("approved") : t("declined")}</span>
                {/if}
                <span class="flex-none whitespace-nowrap text-right text-[13px] tabular-nums text-mute" title={expired(r.decision?.by) ? t("No one answered; the ask expired {when}.", { when: when(r.decision?.at) }) : undefined}>{when(r.decision?.at)}</span>
                {#if r.decision?.note}<span class="order-last basis-full text-[12.5px] italic text-mute sm:pl-[102px]">“{r.decision.note}”</span>{/if}
              </a>
            {/each}
          </div>
          {#if recent.length > SHOWN}<button type="button" class="tap text-[12.5px] text-mute hover:text-fg" onclick={() => (allRecent = !allRecent)}>{allRecent ? t("show fewer") : t("show all {n}", { n: recent.length })}</button>{/if}
        </div>
      {/if}
    </div>

    <aside class="min-w-0 space-y-4">
      <div class="panel lift rise p-4">
        <h2 class="label mb-2.5">{t("This week")}</h2>
        <div class="flex flex-wrap gap-5">
          <div><div class="text-[22px] font-extrabold tabular-nums">{week.decided}</div><div class="text-[12px] text-mute">{t("decided")}</div></div>
          <div><div class="text-[22px] font-extrabold tabular-nums" style="color: var(--color-ok)">{week.approved}</div><div class="text-[12px] text-mute">{t("approved")}</div></div>
          <div><div class="text-[22px] font-extrabold tabular-nums" style="color: var(--color-bad)">{week.declined}</div><div class="text-[12px] text-mute">{t("declined")}</div></div>
          <div><div class="text-[22px] font-extrabold tabular-nums text-mute">{week.expired}</div><div class="text-[12px] text-mute">{t("expired")}</div></div>
        </div>
        <p class="mt-2.5 text-[12.5px] text-mute">{t("An ask nobody answers expires after a day; that is not a decline.")}</p>
      </div>
    </aside>
  </div>
</section>
