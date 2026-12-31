<script lang="ts">
  import { displayName } from "../lib/text";
  import { api, live, loader } from "../lib/api.svelte";
  import LoadError from "../lib/components/LoadError.svelte";
  import { usd, localDay } from "../lib/format";
  import { KIND_COLOR, NO_FACE_COLOR } from "../lib/colors";
  import Mark from "../lib/components/Mark.svelte";
  import Skeleton from "../lib/components/Skeleton.svelte";
  import Empty from "../lib/components/Empty.svelte";
  import type { CostRow } from "../lib/types";
  import { isApp } from "../lib/server.svelte";
  import { t, dateLocale } from "../lib/i18n.svelte";

  let rows = $state<CostRow[] | null>(null);
  // This month so far, and where it's heading: the number that says whether the free tier is still free for you.
  let month = $state<import("../lib/types").CostMonth | null>(null);
  $effect(() => { live.tick; void api.costMonth().then((m) => (month = m)).catch(() => (month = null)); });
  let days = $state(14);
  let hover = $state<{ day: string; agent: string; cost: number; runs: number } | null>(null);
  let error = $state<string | null>(null);
  const load = loader();
  $effect(() => {
    live.tick; days;
    load(api.cost(days), (r) => { rows = r; error = null; }, (m) => (error = m));
  });

  // Agents ordered by total spend so the four hues go to the ones that matter; the rest are "other".
  const agentOrder = $derived.by(() => {
    const totals = new Map<string, number>();
    for (const r of rows ?? []) totals.set(r.agent, (totals.get(r.agent) ?? 0) + r.costUsd);
    return [...totals.entries()].sort((a, b) => b[1] - a[1]).map(([a]) => a);
  });
  const legend = $derived(agentOrder.slice(0, 6).concat(agentOrder.length > 6 ? ["other"] : []));

  // One stacked bar per day over the window, including days with nothing.
  const daysList = $derived.by(() => {
    const out: string[] = [];
    // Calendar days, not 24-hour steps: a step over a daylight-saving change would land on the wrong day.
    const today = new Date(); for (let i = days - 1; i >= 0; i--) out.push(localDay(new Date(today.getFullYear(), today.getMonth(), today.getDate() - i)));
    return out;
  });
  const byDay = $derived.by(() => {
    const m = new Map<string, CostRow[]>();
    for (const r of rows ?? []) m.set(r.day, [...(m.get(r.day) ?? []), r]);
    return m;
  });
  // On a phone thirty days are thirty 8 px columns nobody can read or tap: the chart keeps the last fourteen and says
  // so; the table under it has every day.
  let narrow = $state(typeof matchMedia !== "undefined" && matchMedia("(max-width: 640px)").matches);
  $effect(() => { const mq = matchMedia("(max-width: 640px)"); const on = () => (narrow = mq.matches); mq.addEventListener("change", on); return () => mq.removeEventListener("change", on); });
  const CHART_MAX_NARROW = 14;
  const chartDays = $derived(narrow && daysList.length > CHART_MAX_NARROW ? daysList.slice(-CHART_MAX_NARROW) : daysList);
  const maxDay = $derived(Math.max(1e-9, ...chartDays.map((d) => (byDay.get(d) ?? []).reduce((s, r) => s + r.costUsd, 0))));
  const total = $derived((rows ?? []).reduce((s, r) => s + r.costUsd, 0));
  const totalRuns = $derived((rows ?? []).reduce((s, r) => s + r.runs, 0));
  const dayWord = (d: string) => new Date(d + "T12:00:00").toLocaleDateString(dateLocale(), { month: "short", day: "numeric" });
  // The same color as the agent's avatar, so the legend needs no decoding; "other" (everyone past the
  // first six) and a faceless agent are grey, never a color a creature wears.
  const colorFor = (agent: string) => { const k = agent === "other" ? undefined : live.agents.find((a) => a.name === agent)?.persona?.kind; return k ? KIND_COLOR[k] : NO_FACE_COLOR; };
  // One bar, in words: what the legend line shows on hover, and what a keyboard or a screen reader gets from the bar itself.
  const barLabel = (r: CostRow) => `${dayWord(r.day)} · ${displayName(r.agent)} · ${usd(r.costUsd)} · ${r.runs === 1 ? t("1 run") : t("{n} runs", { n: r.runs })}`;
  // One row per agent: its spend and runs over the window, and a small bar per day, scaled to that agent's busiest day.
  const perAgent = $derived(agentOrder.map((agent) => {
    const mine = (rows ?? []).filter((r) => r.agent === agent);
    const byD = new Map(mine.map((r) => [r.day, r]));
    const series = daysList.map((d) => byD.get(d) ?? { day: d, agent, costUsd: 0, runs: 0, unpriced: 0, capped: 0, blocked: 0, failed: 0 });
    const max = Math.max(1e-9, ...series.map((r) => r.costUsd));
    return { agent, cost: mine.reduce((s, r) => s + r.costUsd, 0), runs: mine.reduce((s, r) => s + r.runs, 0), series, max };
  }));
</script>

<section class="space-y-5">
  <div class="rise flex flex-wrap items-end justify-between gap-3">
    <div>
      <h1 class="title">{t("Cost")}</h1>
    </div>
    <div class="flex items-center gap-1 text-[13px]">
      {#each [7, 14, 30] as d}
        <button class="btn" class:btn-dim={days !== d} aria-pressed={days === d} onclick={() => (days = d)}>{t("{n}d", { n: d })}</button>
      {/each}
    </div>
  </div>

  {#if rows === null}
    {#if error}<LoadError message={error} />{:else}<Skeleton rows={2} h={90} />{/if}
  {:else if rows.length === 0}
    <Empty title={t("No spend recorded in this window")} />
  {:else}
    <div class="panel rise grid grid-cols-1 divide-y divide-line sm:grid-cols-3 sm:divide-x sm:divide-y-0">
      <div class="px-4 py-3"><div class="text-[11px] uppercase tracking-wider text-mute">{t("Total")}</div><div class="mt-0.5 text-[20px] font-semibold tabular-nums">{usd(total)}</div></div>
      <div class="px-4 py-3"><div class="text-[11px] uppercase tracking-wider text-mute">{t("Runs")}</div><div class="mt-0.5 text-[20px] font-semibold tabular-nums">{totalRuns}</div></div>
      <div class="px-4 py-3"><div class="text-[11px] uppercase tracking-wider text-mute">{t("Per run")}</div><div class="mt-0.5 text-[20px] font-semibold tabular-nums">{usd(totalRuns ? total / totalRuns : 0)}</div></div>
    </div>
    {#if month && month.runs}
      <div class="panel rise p-4">
        <h2 class="label mb-2">{t("This month")}</h2>
        <p class="text-[14px]">{t("{spent} so far in {days} days; at this pace, {projected} by the end of the month.", { spent: usd(month.spentUsd), days: month.daysGone, projected: usd(month.projectedUsd) })}{#if !month.priced} <span class="text-mute">{t("Some runs were on an unpriced model and don't count.")}</span>{/if}</p>
        {#if month.budgetUsd}
          {@const pct = Math.min(100, (month.spentUsd / month.budgetUsd) * 100)}
          <div class="mt-3" role="meter" aria-valuemin="0" aria-valuemax={month.budgetUsd} aria-valuenow={month.spentUsd} aria-label={t("Spend against the month's budget")}>
            <div class="relative h-2 overflow-hidden rounded-full bg-panel-3">
              <div class="h-full rounded-full" style="width: {pct}%; background: {pct >= 100 ? 'var(--color-bad)' : pct >= 80 ? 'var(--color-ask)' : 'var(--color-ok)'}"></div>
              <div class="absolute inset-y-0 w-px bg-line-2" style="left: 80%"></div>
            </div>
            <p class="mt-1 text-[12.5px] text-fg-2">{t("{spent} of the {budget} budget ({pct}%); the phone hears at 80% and at 100%.", { spent: usd(month.spentUsd), budget: usd(month.budgetUsd), pct: Math.round((month.spentUsd / month.budgetUsd) * 100) })}</p>
          </div>
        {/if}
        <ul class="mt-2 space-y-1 text-[13px] text-fg-2">
          {#each month.byModel as m (m.model)}<li class="flex items-baseline gap-3"><span class="mono min-w-0 flex-1 truncate">{m.model}</span><span class="tabular-nums">{usd(m.costUsd)}</span><span class="text-mute tabular-nums">{m.runs === 1 ? t("1 run") : t("{n} runs", { n: m.runs })}</span></li>{/each}
        </ul>
        {#if !isApp}<a class="mt-3 inline-block text-[12.5px] underline decoration-mute underline-offset-2 hover:text-fg" href={"/api/runs.csv?month=" + month.month} download>{t("Download this month's runs as a spreadsheet (CSV)")}</a>{/if}
      </div>
    {/if}
    <p class="text-[12.5px] text-mute">{t("Estimated from real token counts at list price. Free tiers and local models bill $0; the estimate still shows what it would cost.")}</p>

    <div class="panel p-4">
      <div class="mb-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px]">
        {#each legend as a}
          <span class="inline-flex items-center gap-1.5"><span class="dot" style="background: {colorFor(a)}"></span><span class="text-fg-2">{a === "other" ? t("other") : a}</span></span>
        {/each}
        {#if hover}<span class="ml-auto text-mute">{dayWord(hover.day)} · {hover.agent} · {usd(hover.cost)} · {hover.runs === 1 ? t("1 run") : t("{n} runs", { n: hover.runs })}</span>{/if}
      </div>
      <!-- Each bar can take focus and says its value, so the chart reads without a mouse. -->
      <div class="flex h-44 items-end gap-[3px]" role="group" aria-label={t("Daily spend by agent")}>
        {#each chartDays as day}
          {@const items = byDay.get(day) ?? []}
          {@const sum = items.reduce((s, r) => s + r.costUsd, 0)}
          <div class="group flex h-full flex-1 flex-col justify-end" title="{dayWord(day)} · {usd(sum)}">
            {#each items.slice().sort((a, b) => agentOrder.indexOf(a.agent) - agentOrder.indexOf(b.agent)).reverse() as r}
              <button type="button" class="block w-full border-0 p-0 outline-none focus-visible:ring-2 focus-visible:ring-accent"
                   style="height: {(r.costUsd / maxDay) * 100}%; min-height: {r.costUsd > 0 ? 3 : 0}px; background: {colorFor(r.agent)}; margin-top: 2px; border-radius: 4px 4px 0 0"
                   onmouseenter={() => (hover = { day, agent: r.agent, cost: r.costUsd, runs: r.runs })}
                   onmouseleave={() => (hover = null)}
                   onfocus={() => (hover = { day, agent: r.agent, cost: r.costUsd, runs: r.runs })}
                   onblur={() => (hover = null)}
                   aria-label={barLabel(r)} title={barLabel(r)}></button>
            {/each}
          </div>
        {/each}
      </div>
      <div class="mt-2 flex justify-between text-[11px] text-mute">
        <span>{dayWord(chartDays[0]!)}</span><span>{t("Today")}</span>
      </div>
      {#if chartDays.length < daysList.length}<p class="mt-2 text-[12px] text-mute">{t("The last {shown} of {total} days; the table below has them all.", { shown: chartDays.length, total: daysList.length })}</p>{/if}
    </div>

    <div class="panel rise divide-y divide-line">
      <h2 class="label px-4 pt-3 pb-2">{t("By agent")}</h2>
      {#each perAgent as p (p.agent)}
        <div class="flex items-center gap-3 px-4 py-2.5">
          <Mark name={p.agent} size={26} />
          <div class="w-20 min-w-0 flex-none sm:w-28">
            <div class="truncate text-[13.5px] font-medium">{displayName(p.agent)}</div>
            <div class="text-[12px] text-mute">{p.runs === 1 ? t("1 run") : t("{n} runs", { n: p.runs })}</div>
          </div>
          <div class="flex h-8 min-w-0 flex-1 items-end gap-px sm:gap-[3px]" role="group" aria-label={t("Daily spend by agent")}>
            {#each p.series as r (r.day)}
              <span class="min-w-0 flex-1 basis-0 rounded-sm" style="height: {Math.max(r.costUsd > 0 ? 8 : 3, Math.round((r.costUsd / p.max) * 100))}%; background: {r.costUsd > 0 ? colorFor(p.agent) : 'var(--color-line)'}" title={barLabel(r)}></span>
            {/each}
          </div>
          <div class="w-16 flex-none text-right text-[13.5px] font-medium tabular-nums">{usd(p.cost)}</div>
        </div>
      {/each}
    </div>

    <div class="panel overflow-hidden">
      <table class="w-full text-[13px]">
        <thead class="text-left text-[11px] uppercase tracking-wide text-mute">
          <tr class="border-b hairline"><th scope="col" class="px-4 py-2.5 font-medium">{t("Day")}</th><th scope="col" class="px-3 py-2.5 font-medium">{t("Agent")}</th><th scope="col" class="px-3 py-2.5 text-right font-medium">{t("Runs")}</th><th scope="col" class="px-3 py-2.5 text-right font-medium">{t("Cost")}</th></tr>
        </thead>
        <tbody>
          {#each rows.slice().reverse() as r (r.day + r.agent)}
            <tr class="border-b hairline last:border-0">
              <td class="px-4 py-2 text-fg-2">{dayWord(r.day)}</td>
              <td class="px-3 py-2"><span class="flex items-center gap-2"><Mark name={r.agent} size={18} />{displayName(r.agent)}</span></td>
              <td class="px-3 py-2 text-right tabular-nums">{r.runs}</td>
              <td class="px-3 py-2 text-right tabular-nums">{usd(r.costUsd)}</td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
  {/if}
</section>
