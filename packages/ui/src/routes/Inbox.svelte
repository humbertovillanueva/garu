<script lang="ts">
  import { api, live, refreshCore, errorText } from "../lib/api.svelte";
  import { announce } from "../lib/a11y.svelte";
  import { href } from "../lib/router.svelte";
  import { when, until, decidedBy, expired } from "../lib/format";
  import ReviewCard from "../lib/components/ReviewCard.svelte";
  import SuggestionCard from "../lib/components/SuggestionCard.svelte";
  import Mark from "../lib/components/Mark.svelte";
  import Skeleton from "../lib/components/Skeleton.svelte";
  import Empty from "../lib/components/Empty.svelte";
  import { t } from "../lib/i18n.svelte";

  // The decided ones come with every refresh (live.recent), so this page sends no request of its own.
  const recent = $derived(live.recent.filter((x) => x.decision));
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
    return soon ? t("Next up: {agent}, {when}.", { agent: soon.name, when: until(soon.nextRun) }) : live.up ? t("No schedules are set.") : t("Schedules aren't running right now.");
  });
</script>

<svelte:window onkeydown={onKey} />

<section class="space-y-6">
  <div class="rise">
    <h1 class="title">{t("Inbox")}</h1>
  </div>

  {#if !live.loaded}
    <Skeleton rows={2} h={160} />
  {:else if live.pending.length === 0}
    <Empty title={t("Nothing waiting for you")} hint={nextUp} />
  {:else}
    {#if live.pending.length > 1}
      <div class="flex flex-wrap items-center gap-2 text-[13px]">
        <span class="text-fg-2">{t("{n} waiting.", { n: live.pending.length })}</span>
        <button class="btn btn-ok" disabled={busy} onclick={() => batch(true)}>{t("Approve all")}</button>
        <button class="btn btn-bad" disabled={busy} onclick={() => batch(false)}>{t("Decline all")}</button>
        <span class="text-[12px] text-mute">{t("Read them first; \"all\" means all.")}</span>
      </div>
      {#if crowded.length > 0 && crowded.length < new Set(live.pending.map((p) => p.agent)).size + 1}
        {#each crowded as c (c.agent)}
          {#if c.count < live.pending.length}
            <div class="flex flex-wrap items-center gap-2 text-[13px]">
              <span class="text-fg-2">{t("{n} from {agent}.", { n: c.count, agent: c.agent })}</span>
              <button class="btn btn-ok py-1 text-[12.5px]" disabled={busy} onclick={() => batch(true, c.agent)}>{t("Approve all from {agent}", { agent: c.agent })}</button>
              <button class="btn btn-bad py-1 text-[12.5px]" disabled={busy} onclick={() => batch(false, c.agent)}>{t("Decline all from {agent}", { agent: c.agent })}</button>
            </div>
          {/if}
        {/each}
      {/if}
    {/if}
    <div class="space-y-3">{#each live.pending as r, i (r.id)}<div data-review-card><ReviewCard req={r} selected={i === selected} bind:this={cards[i]} /></div>{/each}</div>
    {#if hasKeyboard}<p class="text-[11.5px] text-mute"><span class="mono">j</span> / <span class="mono">k</span> {t("to move")} · <span class="mono">a</span> {t("to approve")} · <span class="mono">d</span> {t("to decline")}</p>{/if}
  {/if}

  {#if notice}
    <div class="panel flex items-center gap-3 px-4 py-3 text-[13.5px] text-fg-2" role="status"><span class="dot flex-none" style="background: var(--color-ask)"></span>{notice}</div>
  {/if}

  {#if live.suggestions.length}
    <div class="space-y-3">
      <h2 class="text-[11px] uppercase tracking-wider text-mute">{t("Garu noticed")}</h2>
      {#each live.suggestions as s (s.id)}<SuggestionCard {s} />{/each}
    </div>
  {/if}

  {#if live.grants.length}
    <div>
      <h2 class="mb-2 text-[11px] uppercase tracking-wider text-mute">{t("Temporary allows")}</h2>
      <div class="panel divide-y divide-line">
        {#each live.grants as g (g.id)}
          <div class="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2.5 text-[13px]">
            <Mark name={g.agent} size={22} />
            <span class="mono min-w-0 flex-1 basis-40 break-all text-fg-2">{g.label}</span>
            <span class="text-[12px] text-mute">{t("ends {until} · used {n}×", { until: until(g.expiresAt), n: g.uses })}</span>
            <button class="btn ml-auto py-1 text-[12px]" disabled={revoking === g.id} onclick={() => revoke(g.id)}>{revoking === g.id ? t("Revoking…") : t("Revoke")}</button>
          </div>
        {/each}
      </div>
    </div>
  {/if}

  {#if recent.length}
    <div>
      <h2 class="mb-2 text-[11px] uppercase tracking-wider text-mute">{t("Recently decided")}</h2>
      <div class="panel divide-y divide-line">
        {#each recent as r (r.id)}
          <a href={href("run", r.agent, r.runId)} class="card-hover flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-3 text-[13px] first:rounded-t-xl last:rounded-b-xl">
            <Mark name={r.agent} size={22} />
            <span class="font-medium">{r.agent}</span>
            <span class="mono text-fg-2">{r.tool}</span>
            {#if expired(r.decision?.by)}
              <span style="color: var(--color-bad)">{t("expired")}</span>
              <span class="text-mute">{t("nobody answered in time")}</span>
            {:else}
              <span style="color: {r.decision?.approved ? 'var(--color-ok)' : 'var(--color-bad)'}">{r.decision?.approved ? t("approved") : t("declined")}</span>
              <span class="text-mute">{t("by {who}", { who: decidedBy(r.decision?.by) })}</span>
            {/if}
            {#if r.decision?.note}<span class="italic text-fg-2">“{r.decision.note}”</span>{/if}
            <span class="ml-auto text-[11.5px] text-mute">{when(r.decision?.at)}</span>
          </a>
        {/each}
      </div>
    </div>
  {/if}
</section>
