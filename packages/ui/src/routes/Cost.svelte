<script lang="ts">
  /**
   * What the agents are costing, as estimates: three numbers (the month, the period, the average over priced runs), one
   * line of context, the month's budget apart from the period, then the days, the agents, the models and the daily
   * table. Every figure comes from real token counts at list price; Garu never sees the invoice, and says so.
   */
  import { displayName } from "../lib/text";
  import { api, live, loader } from "../lib/api.svelte";
  import LoadError from "../lib/components/LoadError.svelte";
  import Icon from "../lib/components/Icon.svelte";
  import { localDay } from "../lib/format";
  import { money } from "../lib/money";
  import { headline, contextLine, budgetWords, agentLine, segmentWords, providerWord, isLocal } from "../lib/costWords";
  import type { Sentence } from "../lib/setupWords";
  import { KIND_COLOR, NO_FACE_COLOR } from "../lib/colors";
  import Mark from "../lib/components/Mark.svelte";
  import Skeleton from "../lib/components/Skeleton.svelte";
  import type { CostRow } from "../lib/types";
  import { isApp } from "../lib/server.svelte";
  import { t, dateLocale } from "../lib/i18n.svelte";

  let rows = $state<CostRow[] | null>(null);
  // This month so far, and where it's heading: the number that says whether the free tier is still free for you.
  let month = $state<import("../lib/types").CostMonth | null>(null);
  $effect(() => { live.tick; void api.costMonth().then((m) => (month = m)).catch(() => (month = null)); });
  let days = $state(14);
  let error = $state<string | null>(null);
  const load = loader();
  $effect(() => {
    live.tick; days;
    load(api.cost(days), (r) => { rows = r; error = null; }, (m) => (error = m));
  });

  // The words: a day in the middle of a sentence, with its preposition: "today", "yesterday", "on Tuesday" within the week, "on Dec 24" beyond.
  const dayWord = (d: string) => {
    const at = new Date(d + "T12:00:00"), now = new Date();
    const diff = Math.round((new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime() - new Date(at.getFullYear(), at.getMonth(), at.getDate()).getTime()) / 86_400_000);
    if (diff === 0) return t("today");
    if (diff === 1) return t("yesterday");
    return t("on {day}", { day: at.toLocaleDateString(dateLocale(), diff > 1 && diff < 7 ? { weekday: "long" } : { month: "short", day: "numeric" }) });
  };
  // The host OPENAI_BASE_URL points at is a Settings fact; this page says "OpenAI" and leaves the host to Settings.
  const openaiBase = null;
  const numbers = $derived(rows && month ? headline(rows, month, days, t) : null);
  const context = $derived<Sentence[]>(rows && month ? contextLine(month, rows, openaiBase, t, { day: dayWord }) : []);
  const budget = $derived(month ? budgetWords(month, t) : null);

  // Agents ordered by total spend so the six hues go to the ones that matter; the rest are "other".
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
  const dayShort = (d: string) => new Date(d + "T12:00:00").toLocaleDateString(dateLocale(), { month: "short", day: "numeric" });
  // The same color as the agent's avatar, so the legend needs no decoding; "other" (everyone past the
  // first six) and a faceless agent are grey, never a color a creature wears.
  const colorFor = (agent: string) => { const k = agent === "other" ? undefined : live.agents.find((a) => a.name === agent)?.persona?.kind; return k ? KIND_COLOR[k] : NO_FACE_COLOR; };
  let hover = $state<string | null>(null);
  // One row per agent: its spend and runs over the window, and a small bar per day, scaled to that agent's busiest day.
  const perAgent = $derived(agentOrder.map((agent) => {
    const mine = (rows ?? []).filter((r) => r.agent === agent);
    const byD = new Map(mine.map((r) => [r.day, r]));
    const series = daysList.map((d) => byD.get(d) ?? { day: d, agent, costUsd: 0, runs: 0, unpriced: 0, capped: 0, blocked: 0, failed: 0 });
    const max = Math.max(1e-9, ...series.map((r) => r.costUsd));
    const a = live.agents.find((x) => x.name === agent);
    return { agent, cost: mine.reduce((s, r) => s + r.costUsd, 0), runs: mine.reduce((s, r) => s + r.runs, 0), unpriced: mine.some((r) => r.unpriced > 0), stopped: mine.reduce((s, r) => s + r.capped + r.blocked + r.failed, 0), perDay: a?.budget?.maxRunsPerDay ?? null, series, max };
  }));
</script>

{#snippet sentence(x: Sentence)}{#each x as p, i (i)}{#if p.href}<a href={p.href} title={p.title} class:strong={p.strong}>{p.text}</a>{:else if p.strong}<strong>{p.text}</strong>{:else}{p.text}{/if}{/each}{/snippet}

<section class="space-y-5">
  <div class="rise flex flex-wrap items-end justify-between gap-3">
    <h1 class="title">{t("Cost")}</h1>
    <div class="seg" role="tablist" aria-label={t("Period")}>
      {#each [7, 14, 30] as d (d)}
        <button role="tab" aria-selected={days === d} onclick={() => (days = d)}>{t("{n} days", { n: d })}</button>
      {/each}
    </div>
  </div>

  {#if rows === null || !numbers}
    {#if error}<LoadError message={error} />{:else}<Skeleton rows={2} h={90} />{/if}
  {:else}
    <!-- Three numbers in type and space, not cards; then one line of what Garu knows about the bill. -->
    <div class="rise">
      <div class="metrics">
        <div><div class="v">{numbers.month.value}</div><div class="k">{numbers.month.label}</div></div>
        <div><div class="v">{numbers.period.value}</div><div class="k">{numbers.period.label}</div></div>
        <div><div class="v">{numbers.perRun.value}</div><div class="k">{numbers.perRun.label}</div></div>
      </div>
      {#if context.length}<p class="context mt-3 text-[14px] text-fg-2">{#each context as x, i (i)}{#if i}{" "}{/if}{@render sentence(x)}{/each}</p>{/if}
    </div>

    <!-- The month's budget, apart from the period the chart shows. -->
    {#if budget && month && month.runs}
      <div class="rise rounded-2xl border hairline bg-panel-2 px-4 py-3.5">
        <div class="flex flex-wrap justify-between gap-x-3 gap-y-1 text-[13px] text-mute"><span>{budget.head}</span><span>{budget.spent}</span></div>
        <div class="relative mt-2.5 h-1.5 overflow-hidden rounded-full bg-line" role="meter" aria-valuemin="0" aria-valuemax={month.budgetUsd ?? 0} aria-valuenow={month.spentUsd} aria-label={t("Estimated spend against the month's budget")}>
          <div class="h-full rounded-full" style="width: {Math.min(100, budget.pct)}%; background: var(--color-{budget.tone})"></div>
          <div class="absolute inset-y-0 w-px bg-mute" style="left: 80%"></div>
        </div>
        <p class="mt-2 text-[13px] text-fg-2">{budget.line}</p>
      </div>
    {/if}

    {#if rows.length}
    <div class="panel p-4">
      <div class="mb-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px]">
        {#each legend as a (a)}
          <span class="inline-flex items-center gap-1.5"><span class="dot" style="background: {colorFor(a)}"></span><span class="text-fg-2">{a === "other" ? t("other") : displayName(a)}</span></span>
        {/each}
        {#if hover}<span class="ml-auto text-mute">{hover}</span>{/if}
      </div>
      <!-- Each bar can take focus and says its value, so the chart reads without a mouse. -->
      <div class="flex h-44 items-end gap-[3px]" role="group" aria-label={t("Daily estimated spend by agent")}>
        {#each chartDays as day (day)}
          {@const items = byDay.get(day) ?? []}
          {@const sum = items.reduce((s, r) => s + r.costUsd, 0)}
          <div class="group flex h-full flex-1 flex-col justify-end" title="{dayShort(day)} · {money(sum)}">
            {#each items.slice().sort((a, b) => agentOrder.indexOf(a.agent) - agentOrder.indexOf(b.agent)).reverse() as r (r.agent)}
              {@const label = segmentWords(r, dayShort(day), t)}
              <button type="button" class="block w-full border-0 p-0 outline-none focus-visible:ring-2 focus-visible:ring-accent"
                   style="height: {(r.costUsd / maxDay) * 100}%; min-height: {r.costUsd > 0 ? 3 : 0}px; background: {colorFor(r.agent)}; margin-top: 2px; border-radius: 4px 4px 0 0"
                   onmouseenter={() => (hover = label)} onmouseleave={() => (hover = null)} onfocus={() => (hover = label)} onblur={() => (hover = null)}
                   aria-label={label} title={label}></button>
            {/each}
          </div>
        {/each}
      </div>
      <div class="mt-2 flex justify-between text-[11px] text-mute">
        <span>{dayShort(chartDays[0]!)}</span><span>{t("Today")}</span>
      </div>
      {#if chartDays.length < daysList.length}<p class="mt-2 text-[12px] text-mute">{t("The last {shown} of {total} days; the table below has them all.", { shown: chartDays.length, total: daysList.length })}</p>{/if}
    </div>

    <div class="panel rise divide-y divide-line">
      <h2 class="label px-4 pt-3 pb-2">{t("By agent")}</h2>
      {#each perAgent as p (p.agent)}
        <div class="flex items-center gap-3 px-4 py-2.5">
          <Mark name={p.agent} size={26} />
          <div class="w-24 min-w-0 flex-none sm:w-36">
            <div class="truncate text-[13.5px] font-medium">{displayName(p.agent)}</div>
            <div class="text-[12px] text-mute">{agentLine(p.runs, p.perDay, p.stopped, p.unpriced, t)}</div>
          </div>
          <div class="flex h-8 min-w-0 flex-1 items-end gap-px sm:gap-[3px]" aria-hidden="true">
            {#each p.series as r (r.day)}
              <span class="min-w-0 flex-1 basis-0 rounded-sm" style="height: {Math.max(r.costUsd > 0 ? 8 : 3, Math.round((r.costUsd / p.max) * 100))}%; background: {r.costUsd > 0 ? colorFor(p.agent) : 'var(--color-line)'}"></span>
            {/each}
          </div>
          <div class="w-16 flex-none text-right text-[13.5px] font-medium tabular-nums">{p.unpriced && p.cost === 0 ? "—" : money(p.cost)}</div>
        </div>
      {/each}
    </div>
    {/if}

    <!-- The models, this month: the provider's word over the id, the estimate at full precision, the runs. -->
    {#if month && month.byModel.length}
      <div class="panel rise divide-y divide-line">
        <h2 class="label px-4 pt-3 pb-2"><Icon name="key" size={14} />{t("By model, this month")}</h2>
        {#each month.byModel as m (m.model)}
          <div class="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 px-4 py-2.5 text-[13px]">
            <div class="min-w-0 flex-1"><div class="text-[11.5px] text-mute">{isLocal(m.model) ? t("this computer") : providerWord(m.model, openaiBase, t)}</div><div class="mono truncate">{m.model}</div></div>
            <span class="tabular-nums font-medium">{month.priced || m.costUsd > 0 ? money(m.costUsd, { detail: true }) : t("no price list")}</span>
            <span class="text-mute">{m.runs === 1 ? t("1 run") : t("{n} runs", { n: m.runs })}</span>
          </div>
        {/each}
      </div>
    {/if}

    {#if rows.length}
    <div class="panel overflow-hidden">
      <table class="w-full text-[13px]">
        <thead class="text-left text-[11px] uppercase tracking-wide text-mute">
          <tr class="border-b hairline"><th scope="col" class="px-4 py-2.5 font-medium">{t("Day")}</th><th scope="col" class="px-3 py-2.5 font-medium">{t("Agent")}</th><th scope="col" class="px-3 py-2.5 text-right font-medium">{t("Runs")}</th><th scope="col" class="px-3 py-2.5 text-right font-medium">{t("Estimated")}</th></tr>
        </thead>
        <tbody>
          {#each rows.slice().reverse() as r (r.day + r.agent)}
            <tr class="border-b hairline last:border-0">
              <td class="px-4 py-2 text-fg-2">{dayShort(r.day)}</td>
              <td class="px-3 py-2"><span class="flex items-center gap-2"><Mark name={r.agent} size={18} />{displayName(r.agent)}</span></td>
              <td class="px-3 py-2 text-right tabular-nums">{r.runs}</td>
              <td class="px-3 py-2 text-right tabular-nums">{r.runs > r.unpriced ? money(r.costUsd, { detail: true }) : t("no price list")}</td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
    {/if}
    <p class="text-[12.5px] text-mute">{t("Every figure is an estimate from real token counts at list price. Your provider's invoice, credits or discounts may differ.")}{#if !isApp && month}{" "}<a class="underline decoration-mute underline-offset-2 hover:text-fg" href={"/api/runs.csv?month=" + month.month} download>{t("Download this month's runs as a spreadsheet (CSV)")}</a>{/if}</p>
  {/if}
</section>

<style>
  .metrics { display: flex; flex-wrap: wrap; gap: 12px 44px; }
  .metrics .v { font-size: 28px; font-weight: 600; letter-spacing: -.02em; font-variant-numeric: tabular-nums; line-height: 1.1; }
  .metrics .k { font-size: 12.5px; color: var(--color-mute); margin-top: 4px; }
  .context { max-width: 70ch; line-height: 1.5; }
  .context strong { color: var(--color-fg); font-weight: 600; }
  .context a { text-decoration: underline dotted; text-decoration-color: color-mix(in oklab, var(--color-accent) 55%, transparent); text-underline-offset: 3px; }
  .context a:hover { text-decoration-style: solid; text-decoration-color: var(--color-accent); color: var(--color-fg); }
  @media (max-width: 640px) { .metrics { gap: 10px 28px; } .metrics .v { font-size: 24px; } }
</style>
