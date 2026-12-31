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
  import { cronLabel } from "../lib/format";
  import { lastDays } from "../lib/zone";
  import { href } from "../lib/router.svelte";
  import { money, gridMoney } from "../lib/money";
  import { headline, contextLine, budgetWords, agentLine, segmentWords, dayWords, pricing, providerWord, isLocal } from "../lib/costWords";
  import type { Sentence } from "../lib/setupWords";
  import { KIND_COLOR, NO_FACE_COLOR } from "../lib/colors";
  import Mark from "../lib/components/Mark.svelte";
  import Skeleton from "../lib/components/Skeleton.svelte";
  import type { CostRow } from "../lib/types";
  import { isApp } from "../lib/server.svelte";
  import { t, dateLocale } from "../lib/i18n.svelte";
  import { route, noteAddress } from "../lib/router.svelte";
  import { tick, untrack } from "svelte";

  let rows = $state<CostRow[] | null>(null);
  // This month so far, and where it's heading: the number that says whether the free tier is still free for you.
  let month = $state<import("../lib/types").CostMonth | null>(null);
  $effect(() => { live.tick; void api.costMonth().then((m) => (month = m)).catch(() => (month = null)); });
  // The address says what the page shows (the period, a highlighted agent, a selected day, the table unfolded), so a
  // reload or Back from a run lands on the same view. No history entry per press, as on Runs.
  const periodOf = (v: string | undefined) => (v === "7" || v === "30" ? Number(v) : 14);
  let days = $state(periodOf(route.query["days"]));
  let focusAgent = $state<string | null>(/^[A-Za-z0-9._-]+$/.test(route.query["agent"] ?? "") ? route.query["agent"]! : null);
  let selectedDay = $state<string | null>(/^\d{4}-\d{2}-\d{2}$/.test(route.query["day"] ?? "") ? route.query["day"]! : null);
  let dailyOpen = $state(route.query["daily"] === "1");
  function syncAddress() {
    const p = new URLSearchParams();
    if (days !== 14) p.set("days", String(days));
    if (focusAgent) p.set("agent", focusAgent);
    if (selectedDay) p.set("day", selectedDay);
    if (dailyOpen) p.set("daily", "1");
    const s = p.toString();
    const hash = `#/cost${s ? `?${s}` : ""}`;
    history.replaceState(null, "", hash);
    route.query = Object.fromEntries(p);
    noteAddress(hash, false);
  }
  $effect(() => { days; focusAgent; selectedDay; dailyOpen; untrack(syncAddress); });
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
  // The kernel files a run under the day it fell on in its own zone; the chart's days are those, whichever zone the page is read from.
  const zone = $derived(live.tz || Intl.DateTimeFormat().resolvedOptions().timeZone);
  const daysList = $derived(lastDays(days, zone));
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
  // The chart's readout: what the pointer or the keyboard is on; a selected day stays, with the way into its runs.
  const selectedRows = $derived(selectedDay ? (byDay.get(selectedDay) ?? []) : []);
  const readout = $derived.by(() => {
    if (!rows?.length) return t("Nothing to read yet.");
    if (hover) return hover;
    if (selectedDay) return dayWords(selectedRows, dayShort(selectedDay), focusAgent, focusAgent ? displayName(focusAgent) : null, t);
    return isApp ? t("Tap a day to read it.") : t("Hover or use the arrow keys to read a day; press a day to select it.");
  });
  const tableRows = $derived((rows ?? []).filter((r) => !focusAgent || r.agent === focusAgent).slice().sort((a, b) => b.day.localeCompare(a.day) || agentOrder.indexOf(a.agent) - agentOrder.indexOf(b.agent)));
  // One tab stop into the chart: the selected day when it is drawn and has something, else the latest day that has.
  const tabDay = $derived(selectedDay && chartDays.includes(selectedDay) && (byDay.get(selectedDay) ?? []).length ? selectedDay : [...chartDays].reverse().find((d) => (byDay.get(d) ?? []).length) ?? null);
  const viewRunsHref = $derived(selectedDay ? `#/runs?day=${selectedDay}${focusAgent ? `&agent=${encodeURIComponent(focusAgent)}` : ""}` : null);
  // Three dashed gridlines with their values, two significant digits each, so no two read the same.
  // No gridlines when nothing in the window has a price: there is no scale to read, and a hair above zero would label itself.
  const gridLines = $derived(maxDay <= 1e-9 ? [] : [1, 2 / 3, 1 / 3].map((f) => ({ top: (1 - f) * 100, label: gridMoney(maxDay * f) })));
  // The six biggest agents keep their color; the rest fold into "other", grey.
  const topAgents = $derived(agentOrder.slice(0, 6));
  const barColor = (agent: string) => (topAgents.includes(agent) ? colorFor(agent) : NO_FACE_COLOR);
  function toggleAgent(agent: string) { focusAgent = focusAgent === agent ? null : agent; }
  function selectDay(day: string) { selectedDay = day; hover = null; }
  // Roving focus: one bar carries the tab stop (the selected day's, else today's); the arrows walk days and agents, Home and End jump, Enter opens the day's runs, Escape clears the selection.
  let chartEl = $state<HTMLElement | null>(null);
  const segmentsIn = (el: Element) => [...el.querySelectorAll<HTMLButtonElement>("button[data-day]")];
  function onChartKey(e: KeyboardEvent) {
    if (!chartEl) return;
    const all = segmentsIn(chartEl); if (!all.length) return;
    const cur = all.find((b) => b === document.activeElement) ?? all.find((b) => b.dataset.day === selectedDay) ?? all[all.length - 1]!;
    const col = cur.parentElement!; const inCol = segmentsIn(col); const j = inCol.indexOf(cur);
    const cols = [...chartEl.querySelectorAll<HTMLElement>("[data-col]")].filter((c) => segmentsIn(c).length); const ci = cols.indexOf(col);
    let next: HTMLButtonElement | null = null;
    if (e.key === "ArrowRight" && ci < cols.length - 1) next = segmentsIn(cols[ci + 1]!)[0]!;
    else if (e.key === "ArrowLeft" && ci > 0) next = segmentsIn(cols[ci - 1]!)[0]!;
    else if (e.key === "ArrowUp" && j > 0) next = inCol[j - 1]!;
    else if (e.key === "ArrowDown" && j < inCol.length - 1) next = inCol[j + 1]!;
    else if (e.key === "Home") next = segmentsIn(cols[0]!)[0]!;
    else if (e.key === "End") next = segmentsIn(cols[cols.length - 1]!)[0]!;
    else if (e.key === "Enter" && viewRunsHref) { e.preventDefault(); location.hash = viewRunsHref; return; }
    else if (e.key === "Escape") { e.preventDefault(); selectedDay = null; return; }
    if (next) { e.preventDefault(); selectDay(next.dataset.day!); next.focus(); }
  }
  // Back from a run lands here with the day in the address: the focus returns to that day's bar. The app puts the focus on
  // <main> on every change and the router on the link that was followed (the readout's "View runs"); neither is the reader's
  // own, so the bar takes it. A box or button the reader is on keeps it.
  $effect(() => {
    if (!rows || !selectedDay || !chartEl) return;
    void tick().then(() => {
      const a = document.activeElement;
      const pageMade = !a || a === document.body || a.tagName === "MAIN" || a.closest(".readout") !== null;
      if (!pageMade) return;
      segmentsIn(chartEl!).find((x) => x.dataset.day === selectedDay)?.focus({ preventScroll: true });
    });
  });
  // One row per agent: its spend and runs over the window, and a small bar per day, scaled to that agent's busiest day.
  const lc = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
  const allAgents = $derived([...agentOrder, ...live.agents.map((a) => a.name).filter((n) => !agentOrder.includes(n)).sort()]);
  const perAgent = $derived(allAgents.map((agent) => {
    const mine = (rows ?? []).filter((r) => r.agent === agent);
    const byD = new Map(mine.map((r) => [r.day, r]));
    const series = daysList.map((d) => byD.get(d) ?? { day: d, agent, costUsd: 0, runs: 0, unpriced: 0, capped: 0, blocked: 0, failed: 0 });
    const max = Math.max(1e-9, ...series.map((r) => r.costUsd));
    const a = live.agents.find((x) => x.name === agent);
    return { agent, cron: a?.cron ?? null, cost: mine.reduce((s, r) => s + r.costUsd, 0), runs: mine.reduce((s, r) => s + r.runs, 0), unpriced: mine.reduce((s, r) => s + r.unpriced, 0), stopped: mine.reduce((s, r) => s + r.capped + r.blocked + r.failed, 0), perDay: a?.budget?.maxRunsPerDay ?? null, series, max };
  }));
</script>

{#snippet sentence(x: Sentence)}{#each x as p, i (i)}{#if p.href}<a href={p.href} title={p.title} class:strong={p.strong}>{p.text}</a>{:else if p.strong}<strong>{p.text}</strong>{:else}{p.text}{/if}{/each}{/snippet}

<section class="space-y-5">
  <div class="rise flex flex-wrap items-end justify-between gap-3">
    <h1 class="title">{t("Cost")}</h1>
    <div class="seg" role="tablist" aria-label={t("Period")}>
      {#each [7, 14, 30] as d (d)}
        <button role="tab" aria-selected={days === d} onclick={() => { days = d; selectedDay = null; }}>{t("{n} days", { n: d })}</button>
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
          {#if budget.pct !== null && budget.tone !== "none"}<div class="h-full rounded-full" style="width: {Math.min(100, budget.pct)}%; background: var(--color-{budget.tone})"></div>{/if}
          <div class="absolute inset-y-0 w-px bg-mute" style="left: 80%"></div>
        </div>
        <p class="mt-2 text-[13px] text-fg-2">{budget.line}</p>
      </div>
    {/if}

    <!-- The days: the agents' faces are the legend and the filter; a pressed day stays selected and offers its runs. -->
    <h2 class="label"><Icon name="chart" size={14} />{t("The last {n} days, by day", { n: chartDays.length })}</h2>
    <div class="panel p-4">
      <div class="legend flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[13px]" role="group" aria-label={t("Agents in the chart; press one to highlight it")}>
        {#each topAgents as a (a)}
          <button type="button" class="who" aria-pressed={focusAgent === a} style="color: color-mix(in oklab, {colorFor(a)} 48%, var(--color-fg))" onclick={() => toggleAgent(a)}><Mark name={a} size={20} />{displayName(a)}</button>
        {/each}
        {#if agentOrder.length > 6}<span class="inline-flex items-center gap-1.5 px-1.5 text-mute"><span class="dot" style="background: {NO_FACE_COLOR}"></span>{t("other ({n})", { n: agentOrder.length - 6 })}</span>{/if}
      </div>
      <div class="readout mt-2 flex min-h-8 flex-wrap items-center gap-x-3 gap-y-1 text-[13.5px] text-fg-2" role="status" aria-live="polite">
        <span class:text-fg={selectedDay && !hover}>{readout}</span>
        {#if selectedDay && viewRunsHref}<a class="link-accent text-[13.5px]" href={viewRunsHref}>{t("View runs")} ›</a>{/if}
      </div>
      {#if rows.length}
        <div class="chartbox relative mt-3 pl-[52px]">
          <div class="pointer-events-none absolute inset-x-0 top-0 h-44 left-[52px]" aria-hidden="true">
            {#each gridLines as g (g.top)}<div class="absolute inset-x-0 border-t border-dashed" style="top: {g.top}%; border-color: color-mix(in oklab, var(--color-line-2) 70%, transparent)"><span class="absolute -top-2 -left-[52px] w-11 text-right text-[11px] tabular-nums text-mute">{g.label}</span></div>{/each}
          </div>
          <!-- Each bar can take focus and says its value, so the chart reads without a mouse; the group is one tab stop. -->
          <div class="bars flex h-44 items-end gap-[3px]" class:focused={Boolean(focusAgent)} role="group" aria-label={t("Daily estimated spend by agent")} bind:this={chartEl}>
            {#each chartDays as day (day)}
              {@const items = byDay.get(day) ?? []}
              {@const flag = items.some((r) => r.capped || r.blocked || r.failed)}
              <div class="col group relative flex h-full flex-1 flex-col justify-end rounded-t-md" class:selected={selectedDay === day} data-col title={dayWords(items, dayShort(day), null, null, t)}>
                {#each items.slice().sort((a, b) => agentOrder.indexOf(a.agent) - agentOrder.indexOf(b.agent)).reverse() as r, i (r.agent)}
                  {@const label = segmentWords(r, dayShort(day), t)}
                  <!-- A run with no price list or no cost still draws a sliver, so a day that had activity never looks empty. -->
                  <button type="button" class="seg-bar block w-full border-0 p-0 outline-none" class:hit={focusAgent === r.agent} class:unpriced={r.unpriced > 0 && r.costUsd === 0} tabindex={day === tabDay && i === 0 ? 0 : -1} data-day={day} data-agent={r.agent}
                       style="height: {(r.costUsd / maxDay) * 100}%; min-height: {r.runs > 0 ? 3 : 0}px; background: {barColor(r.agent)}; margin-top: 2px; border-radius: 4px 4px 0 0"
                       onmouseenter={() => (hover = label)} onmouseleave={() => (hover = null)} onclick={() => selectDay(day)} onkeydown={onChartKey}
                       aria-label={label} aria-pressed={selectedDay === day}></button>
                {/each}
                {#if flag}<span class="ring absolute left-1/2 -bottom-3.5 h-1.5 w-1.5 -translate-x-1/2 rounded-full border" style="border-color: var(--color-mute)" aria-hidden="true"></span>{/if}
              </div>
            {/each}
          </div>
        </div>
        <div class="mt-[18px] flex justify-between pl-[52px] text-[11px] text-mute">
          <span>{dayShort(chartDays[0]!)}</span>{#if selectedDay && chartDays.includes(selectedDay)}<span class="font-semibold text-fg">{dayShort(selectedDay)}</span>{/if}<span>{t("Today")}</span>
        </div>
        {#if chartDays.length < daysList.length}<p class="mt-2 text-[12px] text-mute">{t("The last {shown} of {total} days; the table below has them all.", { shown: chartDays.length, total: daysList.length })}</p>{/if}
      {:else}
        <div class="mt-3 flex h-44 items-end gap-[3px]" aria-hidden="true">{#each chartDays as day (day)}<div class="flex-1 rounded-t-md" style="height: 3px; background: var(--color-line)"></div>{/each}</div>
        <div class="mt-[18px] flex justify-between text-[11px] text-mute"><span>{dayShort(chartDays[0]!)}</span><span>{t("Today")}</span></div>
      {/if}
    </div>

    <!-- Every agent, the ones with nothing in the period too, so a missing row never reads as a missing agent. -->
    <h2 class="label"><Icon name="agents" size={14} />{t("By agent")}</h2>
    <div class="panel rise divide-y divide-line">
      {#each perAgent as p (p.agent)}
        <a class="row agent flex items-center gap-3 px-4 py-2.5 text-inherit no-underline" class:dim={focusAgent && focusAgent !== p.agent} href={href("agent", p.agent)} title={t("Opens {agent}'s page, under Limits", { agent: displayName(p.agent) })} aria-label={p.runs ? t("{agent}, {runs} runs, {usd} over {n} days", { agent: displayName(p.agent), runs: p.runs, usd: p.unpriced && p.cost === 0 ? t("no price list") : money(p.cost), n: days }) : t("{agent}, nothing in these {n} days", { agent: displayName(p.agent), n: days })}>
          <Mark name={p.agent} size={26} />
          {#if p.runs}
            <div class="w-24 min-w-0 flex-none sm:w-40">
              <div class="truncate text-[13.5px] font-medium">{displayName(p.agent)}</div>
              <div class="text-[12px] text-mute">{agentLine(p.runs, p.perDay, p.stopped, p.unpriced > 0, t)}</div>
            </div>
            <div class="spark flex h-8 min-w-0 flex-1 items-end gap-px sm:gap-[3px]" aria-hidden="true">
              {#each p.series as r (r.day)}
                <span class="min-w-0 flex-1 basis-0 rounded-sm" style="height: {Math.max(r.costUsd > 0 ? 8 : 3, Math.round((r.costUsd / p.max) * 100))}%; background: {r.costUsd > 0 ? barColor(p.agent) : r.runs > r.unpriced ? 'var(--color-line)' : 'var(--color-line-2)'}"></span>
              {/each}
            </div>
            <div class="total w-16 flex-none text-right text-[13.5px] font-medium tabular-nums">{p.runs && p.unpriced >= p.runs ? "—" : money(p.cost)}</div>
          {:else}
            <div class="min-w-0 flex-1 text-[13.5px]"><span class="font-medium">{displayName(p.agent)}</span> <span class="text-mute">· {t("nothing in these {n} days", { n: days })} · {p.cron ? t("runs {when}", { when: lc(cronLabel(p.cron)) }) : t("runs when you ask")}</span></div>
          {/if}
        </a>
      {/each}
      <div class="px-4 py-2.5 text-[12.5px] text-mute">{t("Caps are set on each agent's page, under Limits.")}</div>
    </div>

    <!-- The models, this month: the provider's word over the id, the estimate at full precision, the runs. -->
    {#if month && month.byModel.length}
      <div class="panel rise divide-y divide-line">
        <h2 class="label px-4 pt-3 pb-2"><Icon name="key" size={14} />{t("By model, this month")}</h2>
        {#each month.byModel as m (m.model)}
          {@const mp = pricing(m.runs, m.unpriced, m.costUsd)}
          <div class="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 px-4 py-2.5 text-[13px]">
            <div class="min-w-0 flex-1"><div class="text-[11.5px] text-mute">{isLocal(m.model) ? t("this computer") : providerWord(m.model, openaiBase, t)}</div><div class="mono truncate">{m.model}</div></div>
            <span class="tabular-nums font-medium">{mp === "unpriced" ? t("no price list") : mp === "partial" ? t("at least {usd}", { usd: money(m.costUsd, { detail: true }) }) : money(m.costUsd, { detail: true })}</span>
            <span class="text-mute">{m.runs === 1 ? t("1 run") : t("{n} runs", { n: m.runs })}</span>
          </div>
        {/each}
      </div>
    {/if}

    <details class="rise" bind:open={dailyOpen}>
      <summary class="cursor-pointer"><h2 class="label inline-flex"><span class="chev" aria-hidden="true">›</span><Icon name="table" size={14} />{t("Daily breakdown")}{#if focusAgent}{" · "}{displayName(focusAgent)}{/if}</h2></summary>
      <div class="panel mt-2 overflow-hidden">
        {#if tableRows.length}
          <div class="overflow-x-auto"><table class="w-full text-[13px]">
            <thead class="text-left text-[11px] uppercase tracking-wide text-mute">
              <tr class="border-b hairline"><th scope="col" class="px-4 py-2.5 font-medium">{t("Day")}</th><th scope="col" class="px-3 py-2.5 font-medium">{t("Agent")}</th><th scope="col" class="px-3 py-2.5 text-right font-medium">{t("Runs")}</th><th scope="col" class="px-3 py-2.5 text-right font-medium">{t("Estimated")}</th></tr>
            </thead>
            <tbody>
              {#each tableRows as r (r.day + r.agent)}
                <tr class="border-b hairline" class:bg-panel-3={selectedDay === r.day}>
                  <td class="px-4 py-2 text-fg-2">{dayShort(r.day)}</td>
                  <td class="px-3 py-2"><span class="flex items-center gap-2"><Mark name={r.agent} size={18} />{displayName(r.agent)}</span></td>
                  <td class="px-3 py-2 text-right tabular-nums">{r.runs}</td>
                  <td class="px-3 py-2 text-right tabular-nums">{r.runs > r.unpriced ? money(r.costUsd, { detail: true }) : t("no price list")}</td>
                </tr>
              {/each}
            </tbody>
          </table></div>
        {:else}
          <p class="px-4 py-3 text-[13px] text-mute">{t("Nothing in these days.")}</p>
        {/if}
        <div class="border-t hairline px-4 py-2.5 text-[12.5px] text-mute">{t("Four decimals here; the spreadsheet has every digit.")}{#if !isApp && month}{" · "}<a class="underline decoration-mute underline-offset-2 hover:text-fg" href={"/api/runs.csv?month=" + month.month} download>{t("Download this month's runs as a spreadsheet (CSV)")}</a>{/if}</div>
      </div>
    </details>
    <p class="text-[12.5px] text-mute">{t("Every figure is an estimate from real token counts at list price. Your provider's invoice, credits or discounts may differ.")}</p>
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
  .link-accent { color: color-mix(in oklab, var(--color-accent) 62%, var(--color-fg)); }
  .link-accent:hover { color: var(--color-fg); text-decoration: underline; text-underline-offset: 3px; }
  .legend .who { display: inline-flex; align-items: center; gap: 7px; min-height: 32px; padding: 0 10px 0 4px; border-radius: 999px; border: 1px solid transparent; font-weight: 500; }
  .legend .who:hover { border-color: var(--color-line-2); }
  .legend .who[aria-pressed="true"] { border-color: var(--color-accent); background: color-mix(in oklab, var(--color-accent) 14%, transparent); }
  .bars:focus-visible { outline: 2px solid var(--color-accent); outline-offset: 6px; border-radius: 8px; }
  .col.selected { background: color-mix(in oklab, var(--color-accent) 14%, transparent); outline: 1px solid color-mix(in oklab, var(--color-accent) 50%, transparent); }
  .seg-bar { transition: opacity .18s ease; }
  .seg-bar:focus-visible { outline: 2px solid var(--color-fg); outline-offset: 1px; }
  .seg-bar.unpriced { opacity: .45; }
  .bars.focused .seg-bar { opacity: .22; }
  .bars.focused .seg-bar.hit { opacity: 1; }
  .row.dim { opacity: .45; }
  details > summary { list-style: none; }
  details > summary::-webkit-details-marker { display: none; }
  details > summary .chev { display: inline-block; transition: transform .18s ease; }
  details[open] > summary .chev { transform: rotate(90deg); }
  @media (max-width: 320px) { .spark { display: none; } .row.agent { flex-wrap: wrap; } .row.agent .total { width: 100%; text-align: left; padding-left: 38px; } }
  @media (max-width: 640px) { .chartbox { padding-left: 40px; } .chartbox > div:first-child { left: 40px; } .chartbox span.-left-\[52px\] { left: -40px; width: 34px; font-size: 10px; } }
  @media (max-width: 320px) { .chartbox { padding-left: 0; } .chartbox > div:first-child { display: none; } }
  @media (prefers-reduced-motion: reduce) { .seg-bar { transition: none; } }
  @media (max-width: 640px) { .metrics { gap: 10px 28px; } .metrics .v { font-size: 24px; } }
</style>
