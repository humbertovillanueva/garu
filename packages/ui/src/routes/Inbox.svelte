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
  import { describeAsk, actWords } from "../lib/asks";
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
  const weekAgo = $derived.by(() => { const d = new Date(ticker.now); d.setDate(d.getDate() - 6); d.setHours(0, 0, 0, 0); return d.getTime(); });
  const thisWeek = $derived(recent.filter((r) => r.decision && Date.parse(r.decision.at) >= weekAgo));
  const approvedN = $derived(thisWeek.filter((r) => r.decision?.approved).length);
  let busy = $state(false);
  // What the last bulk action or revoke couldn't do, in a sentence.
  let notice = $state<string | null>(null);
  // Agents with more than one ask waiting: each gets its own "all".
  const crowded = $derived.by(() => { const n = new Map<string, number>(); for (const p of live.pending) n.set(p.agent, (n.get(p.agent) ?? 0) + 1); return [...n.entries()].filter(([, c]) => c > 1).map(([agent, count]) => ({ agent, count })); });
  async function batch(approve: boolean, agent?: string) {
    if (busy) return;
    busy = true; notice = null;
    try {
      const { results } = await api.batch(live.pending.filter((p) => !agent || p.agent === agent).map((p) => p.id), approve);
      const done = new Set(results.filter((r) => r.ok).map((r) => r.id));
      const failed = results.length - done.size;
      if (failed) notice = approve ? t("{failed} of {total} couldn't be approved. They may have expired or been decided elsewhere.", { failed, total: results.length }) : t("{failed} of {total} couldn't be declined. They may have expired or been decided elsewhere.", { failed, total: results.length });
      announce(approve ? t("{n} approved", { n: done.size }) : t("{n} declined", { n: done.size }));
      live.pending = live.pending.filter((p) => !done.has(p.id));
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
  let selected = $state(-1);
  let cards = $state<ReviewCard[]>([]);
  const hasKeyboard = typeof window !== "undefined" && window.matchMedia("(hover: hover) and (pointer: fine)").matches;
  function onKey(e: KeyboardEvent) {
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (e.metaKey || e.ctrlKey || e.altKey || tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || (e.target as HTMLElement | null)?.isContentEditable) return;
    const n = live.pending.length;
    if (!n) return;
    if (e.key === "j" || e.key === "k") {
      e.preventDefault();
      selected = selected < 0 ? 0 : Math.min(n - 1, Math.max(0, selected + (e.key === "j" ? 1 : -1)));
      document.querySelectorAll<HTMLElement>("[data-review-card]")[selected]?.scrollIntoView({ block: "nearest" });
    } else if ((e.key === "a" || e.key === "d") && selected >= 0 && selected < n) {
      e.preventDefault();
      const card = cards[selected];
      if (!card) return;
      void (e.key === "a" ? card.approve() : card.decline());
      selected = Math.min(selected, n - 2);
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
        {#if live.loaded}{live.pending.length === 1 ? t("1 waiting") : t("{n} waiting", { n: live.pending.length })} · {thisWeek.length === 1 ? t("1 decided this week") : t("{n} decided this week", { n: thisWeek.length })}{#if hasKeyboard && live.pending.length}<span class="hidden text-[13px] lg:inline">{" · "}<span class="mono">j</span> / <span class="mono">k</span> {t("to move")} · <span class="mono">a</span> {t("to approve")} · <span class="mono">d</span> {t("to decline")}</span>{/if}{/if}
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
              <button class="btn btn-ok" disabled={busy} onclick={() => batch(true)}>{t("Approve all")}</button>
              <button class="btn btn-bad" disabled={busy} onclick={() => batch(false)}>{t("Decline all")}</button>
              <span class="text-[12px] text-mute">{t("Read them first; \"all\" means all.")}</span>
            </div>
            {#if crowded.length > 0 && crowded.length < new Set(live.pending.map((p) => p.agent)).size + 1}
              {#each crowded as c (c.agent)}
                {#if c.count < live.pending.length}
                  <div class="flex flex-wrap items-center gap-2 text-[13px]">
                    <span class="text-fg-2">{t("{n} from {agent}.", { n: c.count, agent: displayName(c.agent) })}</span>
                    <button class="btn btn-ok !py-1.5 !text-[12.5px]" disabled={busy} onclick={() => batch(true, c.agent)}>{t("Approve all from {agent}", { agent: displayName(c.agent) })}</button>
                    <button class="btn btn-bad !py-1.5 !text-[12.5px]" disabled={busy} onclick={() => batch(false, c.agent)}>{t("Decline all from {agent}", { agent: displayName(c.agent) })}</button>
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
                <div class="flex items-start gap-2"><Mark name={g.agent} size={22} /><span class="min-w-0 [overflow-wrap:anywhere] leading-snug"><span class="font-bold" style="color: {colorOf(g.agent)}">{displayName(g.agent)}</span> {t("may {act} without asking", { act: actWords(g.tool, t) })}{#if g.scope}{" "}<span class="text-fg-2">{t("only when {key} is {value}", { key: g.scope.key, value: String(g.scope.value) })}</span>{/if} <span class="mono text-[11px] text-mute">{g.tool}</span></span></div>
                <div class="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 pl-[30px] text-[12.5px] text-mute"><span>{t("ends {when} · used {n}×", { when: endsWords(g.expiresAt), n: g.uses })}</span><button class="tap hover:text-fg" style="color: var(--color-accent)" disabled={revoking === g.id} onclick={() => revoke(g.id)}>{revoking === g.id ? t("Revoking…") : t("Revoke")}</button></div>
              </div>
            {/each}
          </div>
          </div>
        {:else}
          <p class="text-[13px] text-mute">{t("None. \"Approve for 24h\" on a card makes one.")}</p>
        {/if}
      </div>

      {#if recent.length}
        <div class="space-y-3">
          <h2 class="label">{t("Decided recently")}</h2>
          <div class="panel rise divide-y divide-line overflow-hidden">
            {#each shownRecent as r (r.id)}
              <!-- The link lands on this ask's step in the run, opened and in view. -->
              {@const phrase = describeAsk({ tool: r.tool, args: r.args ?? {} }, t).phrase}
              <a href="{href('run', r.agent, r.runId)}?call={encodeURIComponent(r.callId)}" class="row flex flex-wrap items-center gap-x-3.5 gap-y-1 px-4 py-3 text-[13.5px]">
                <span class="min-w-0 flex-1 truncate font-bold sm:w-[88px] sm:flex-none" style="color: {colorOf(r.agent)}">{displayName(r.agent)}</span>
                <span class="order-last min-w-0 basis-full text-[13px] text-fg-2 [overflow-wrap:anywhere] sm:order-none sm:basis-0 sm:flex-1 sm:text-[13.5px]">{t("asked to {phrase}", { phrase })} <span class="mono text-[11px] text-mute">{r.tool}</span></span>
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
        <div class="flex gap-5">
          <div><div class="text-[22px] font-extrabold tabular-nums">{thisWeek.length}</div><div class="text-[12px] text-mute">{t("asked")}</div></div>
          <div><div class="text-[22px] font-extrabold tabular-nums" style="color: var(--color-ok)">{approvedN}</div><div class="text-[12px] text-mute">{t("approved")}</div></div>
          <div><div class="text-[22px] font-extrabold tabular-nums" style="color: var(--color-bad)">{thisWeek.length - approvedN}</div><div class="text-[12px] text-mute">{t("declined")}</div></div>
        </div>
        <p class="mt-2.5 text-[12.5px] text-mute">{t("Every ask waits a day, then counts as declined.")}</p>
      </div>
    </aside>
  </div>
</section>
