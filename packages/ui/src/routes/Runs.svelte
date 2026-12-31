<script lang="ts">
  /**
   * The runs, newest first, grouped by day, a page of 200 at a time with older ones a tap away. An
   * agent that ran several times in a row with the same outcome takes one row ("tick × 5 · all done ·
   * 1:00 – 6:00 PM") that opens on tap, so a heartbeat agent doesn't bury the runs that matter.
   */
  import { displayName } from "../lib/text";
  import { runLine } from "../lib/runwords";
  import { untrack } from "svelte";
  import { api, live, loader, errorText, agentByName } from "../lib/api.svelte";
  import { KIND_COLOR, NO_FACE_COLOR } from "../lib/colors";
  import LoadError from "../lib/components/LoadError.svelte";
  import { href, route, remembered, remember, noteAddress } from "../lib/router.svelte";
  import { runState, stateOf, STATE_FILTERS, type StateFilter } from "../lib/runfilter";
  import { debounced } from "../lib/debounce";
  import { onDestroy } from "svelte";
  import { usd, clock, dayLabel, duration, statusLabel, runStatus, triggerLabel, plainTimes } from "../lib/format";
  import { dayIn } from "../lib/zone";
  import Status from "../lib/components/Status.svelte";
  import Skeleton from "../lib/components/Skeleton.svelte";
  import Empty from "../lib/components/Empty.svelte";
  import type { RunSummary } from "../lib/types";
  import { t } from "../lib/i18n.svelte";
  import { blockedQualifier } from "../lib/runwords";

  const PAGE = 200;
  let runs = $state<RunSummary[] | null>(null);
  let error = $state<string | null>(null);
  // How many the page holds grows with "Show older runs"; a refresh reloads that many, so the view is kept.
  let shown = $state(remembered("runs.shown", PAGE as number));
  $effect(() => remember("runs.shown", shown));
  let older = $state(false);
  const load = loader();
  // A word from a summary, from an ask's text (a draft's subject, a recipient) or from what an agent read or wrote
  // narrows the list; the server does the looking. ⌘K lands here with the word in the address (#/runs?q=…).
  let q = $state(route.query["q"] ?? "");
  let typed = $state(route.query["q"] ?? "");
  // The search waits for the typing to stop. The wait is dropped by a removal, by Clear all, by the address changing under
  // it, and when this page goes away: a word still waiting must never write an address over another page's.
  const search$ = debounced<string>(250, (v) => { if (route.name !== "runs") return; q = v.trim(); shown = PAGE; syncAddress(); });
  onDestroy(() => search$.cancel());
  function onSearch(v: string) { typed = v; search$.call(v); }
  // The address is the truth both ways: a word added or taken away there (Back, Clear all, a shared link) lands here too.
  $effect(() => { const v = route.query["q"] ?? ""; if (v !== untrack(() => q)) { search$.cancel(); typed = v; q = v; shown = PAGE; } });
  /** Everything off at once, as a fresh visit: the word (typed or applied), the agent, the state, the day, the page size. */
  function clearAll() { search$.cancel(); typed = ""; q = ""; agentFilter = ""; statusFilter = ""; shown = PAGE; history.replaceState(null, "", "#/runs"); route.query = {}; noteAddress("#/runs", false); }
  /** The address says what the page shows (word, day, agent), so a reload or a shared link lands on the same list. No history entry per keystroke. */
  function syncAddress() {
    const p = new URLSearchParams();
    if (q) p.set("q", q);
    if (dayFilter) p.set("day", dayFilter);
    if (agentFilter) p.set("agent", agentFilter);
    if (statusFilter) p.set("status", statusFilter);
    const s = p.toString();
    const hash = `#/runs${s ? `?${s}` : ""}`;
    history.replaceState(null, "", hash);
    route.query = Object.fromEntries(p);
    // The router keeps the address it knows this page by: told here, Back from a run finds the same list, its scroll and its link.
    noteAddress(hash, false);
  }
  // "/" puts the cursor in the search, as on GitHub, unless something else is being typed into.
  let search = $state<HTMLInputElement | null>(null);
  function onKey(e: KeyboardEvent) {
    if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey) return;
    const el = e.target as HTMLElement | null;
    if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable)) return;
    e.preventDefault();
    search?.focus();
    search?.select();
  }
  // What state a run is in: done, something that needs you (stopped, blocked, an unconfirmed delivery), or waiting on
  // you now. Filtered here, over the runs the page holds; the address carries it (#/runs?status=attention).
  const STATUS_FILTERS = STATE_FILTERS;
  const statusOf = stateOf;
  let statusFilter = $state<StateFilter>(statusOf(route.query["status"]));
  $effect(() => { const v = statusOf(route.query["status"]); if (v !== untrack(() => statusFilter)) statusFilter = v; });
  const statusWords = (f: StateFilter) => (f === "ok" ? t("Done") : f === "attention" ? t("Needs attention") : f === "waiting" ? t("Waiting on you") : f === "unavailable" ? t("Couldn't run") : t("Any state"));
  /** The runs with a decision of yours outstanding right now. */
  const pendingRuns = $derived(new Set(live.pending.map((p) => p.runId)));
  const passesStatus = (r: RunSummary) => statusFilter === "" || runState(r, pendingRuns) === statusFilter;
  // One agent, or all of them: a picker beside the search; the server filters. The address can name one (#/runs?agent=tick).
  let agentFilter = $state(/^[A-Za-z0-9._-]+$/.test(route.query["agent"] ?? "") ? route.query["agent"]! : "");
  $effect(() => { const v = route.query["agent"] ?? ""; if (/^[A-Za-z0-9._-]*$/.test(v) && v !== untrack(() => agentFilter)) { agentFilter = v; shown = PAGE; } });
  /** Every filter that is on, as a chip with its own ×; the day comes from the address alone. */
  const activeFilters = $derived([
    ...(q ? [{ key: "q", label: t("“{q}”", { q }), clear: () => { search$.cancel(); typed = ""; q = ""; shown = PAGE; syncAddress(); } }] : []),
    ...(agentFilter ? [{ key: "agent", label: displayName(agentFilter), clear: () => { agentFilter = ""; shown = PAGE; syncAddress(); } }] : []),
    ...(statusFilter ? [{ key: "status", label: statusWords(statusFilter), clear: () => { statusFilter = ""; syncAddress(); } }] : []),
  ]);
  $effect(() => { live.tick; q; agentFilter; const n = untrack(() => shown); load(api.runs(agentFilter || undefined, { limit: n, ...(q ? { q } : {}) }), (r) => { runs = r; error = null; }, (m) => (error = m)); });
  const colorOf = (name: string) => { const k = agentByName(name)?.persona?.kind ?? live.agents.find((a) => a.name === name)?.persona?.kind; return k ? KIND_COLOR[k] : NO_FACE_COLOR; };
  /** The snippet with the searched word lit, as safe text pieces. */
  const lit = (match: string) => { if (!q) return [{ text: match, hit: false }]; const out: { text: string; hit: boolean }[] = []; const lower = match.toLowerCase(), needle = q.toLowerCase(); let i = 0; for (;;) { const at = lower.indexOf(needle, i); if (at < 0) { out.push({ text: match.slice(i), hit: false }); break; } if (at > i) out.push({ text: match.slice(i, at), hit: false }); out.push({ text: match.slice(at, at + needle.length), hit: true }); i = at + needle.length; } return out; };
  // Fewer than asked for means the list ends here; a full page may have more behind it.
  const maybeMore = $derived(runs !== null && runs.length >= shown);
  async function showOlder() {
    if (older || !runs) return;
    older = true;
    try {
      const more = await api.runs(agentFilter || undefined, { offset: runs.length, limit: PAGE, ...(q ? { q } : {}) });
      const seen = new Set(runs.map((r) => r.runId));
      runs = [...runs, ...more.filter((r) => !seen.has(r.runId))];
      // A short page means the list ends here, so the button goes away until new runs land.
      shown = more.length >= PAGE ? runs.length : runs.length + 1;
    } catch (e) { error = errorText(e); } finally { older = false; }
  }

  // One day only, from the address (#/runs?day=2026-12-24): Home's week bars land here.
  const dayFilter = $derived(/^\d{4}-\d{2}-\d{2}$/.test(route.query["day"] ?? "") ? route.query["day"]! : "");
  // The Cost page's days are the kernel's: a run belongs to the day it fell on in the scheduler's zone, so "View runs" from a day shows exactly that day's runs.
  const zone = $derived(live.tz || Intl.DateTimeFormat().resolvedOptions().timeZone);
  const inView = $derived((runs ?? []).filter((r) => (!dayFilter || dayIn(r.startedAt, zone) === dayFilter) && passesStatus(r)));
  type Row = { agent: string; status: string; runs: RunSummary[] };
  const days = $derived.by(() => {
    const out: { day: string; rows: Row[]; cost: number; count: number }[] = [];
    for (const r of inView) {
      const day = dayLabel(dayIn(r.startedAt, zone) + "T12:00:00");
      let d = out.at(-1);
      if (!d || d.day !== day) { d = { day, rows: [], cost: 0, count: 0 }; out.push(d); }
      d.cost += r.costUsd; d.count++;
      const last = d.rows.at(-1);
      const status = runStatus(r);
      // A run with a refused call, or an approved delivery the record does not confirm, never folds into "all done" beside clean ones.
      if (last && last.agent === r.agent && last.status === status && Boolean(last.runs[0]!.toolCalls.block) === Boolean(r.toolCalls.block) && Boolean(last.runs[0]!.unconfirmed?.length) === Boolean(r.unconfirmed?.length)) last.runs.push(r);
      else d.rows.push({ agent: r.agent, status, runs: [r] });
    }
    return out;
  });
  // The groups you opened stay open when you come back from a run.
  let open = $state<Record<string, boolean>>((() => { try { return JSON.parse(remembered("runs.open", "{}")) as Record<string, boolean>; } catch { return {}; } })());
  $effect(() => remember("runs.open", JSON.stringify(open)));
  const key = (row: Row) => row.runs[0]!.runId;
  // The header's total and the footer count what the page shows, not the whole loaded page.
  const total = $derived(inView.reduce((s, r) => s + r.costUsd, 0));
  const summary = (r: RunSummary) => plainTimes(runLine(r));
</script>

<svelte:window onkeydown={onKey} />

<section class="space-y-5">
  <div class="rise">
    <h1 class="title">{t("Runs")}</h1>
    <p class="mt-2 text-[15px] text-mute max-sm:hidden">{t("Every run, searchable down to what the agents read and wrote.")}</p>
  </div>
  <!-- One row: the search, then who and what state; on a narrow screen the two pickers share a second line. -->
  <div class="rise flex flex-wrap items-center gap-2">
    <label class="flex min-w-0 flex-1 basis-[200px] items-center gap-2 rounded-xl border bg-panel px-3 text-[13.5px] text-mute" style="border-color: var(--color-line-2); min-height: 44px">
      <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
      <input bind:this={search} class="w-full min-w-0 bg-transparent text-fg outline-none" type="search" placeholder={t("Search runs")} aria-label={t("Search runs")} value={typed} oninput={(e) => onSearch(e.currentTarget.value)} />
    </label>
    {#if live.agents.length > 1}
      <select class="field !w-auto !min-h-[44px] flex-1 basis-[120px] !py-1.5 !text-[13.5px] sm:flex-none" aria-label={t("Which agent")} value={agentFilter} onchange={(e) => { agentFilter = e.currentTarget.value; shown = PAGE; syncAddress(); }}>
        <option value="">{t("All agents")}</option>
        {#each live.agents as a (a.name)}<option value={a.name}>{displayName(a.name)}</option>{/each}
      </select>
    {/if}
    <select class="field !w-auto !min-h-[44px] flex-1 basis-[120px] !py-1.5 !text-[13.5px] sm:flex-none" aria-label={t("Which state")} value={statusFilter} onchange={(e) => { statusFilter = statusOf(e.currentTarget.value); syncAddress(); }}>
      <option value="">{t("Any state")}</option>
      {#each STATUS_FILTERS as f (f)}<option value={f}>{statusWords(f)}</option>{/each}
    </select>
  </div>

  {#if activeFilters.length || dayFilter || (runs && inView.length)}
    <div class="flex flex-wrap items-center gap-2 text-[13px]">
      {#if dayFilter}
        {@const rest = new URLSearchParams([...(q ? [["q", q]] : []), ...(agentFilter ? [["agent", agentFilter]] : []), ...(statusFilter ? [["status", statusFilter]] : [])]).toString()}
        <span class="chip chip-tap !cursor-default !pr-0">{dayLabel(dayFilter + "T12:00:00")}<a href="{href('runs')}{rest ? `?${rest}` : ''}" class="tap -my-2 grid h-11 w-11 place-items-center text-mute hover:text-fg" aria-label={t("Every day")}>×</a></span>
      {/if}
      {#each activeFilters as f (f.key)}
        <span class="chip chip-tap max-w-full !cursor-default !pr-0"><span class="min-w-0 max-w-[55vw] truncate sm:max-w-[320px]" title={f.label}>{f.label}</span><button type="button" class="tap -my-2 grid h-11 w-11 flex-none place-items-center text-mute hover:text-fg" aria-label={t("Remove the {filter} filter", { filter: f.label })} onclick={f.clear}>×</button></span>
      {/each}
      {#if activeFilters.length + (dayFilter ? 1 : 0) > 1}<button type="button" class="tap text-mute hover:text-fg" onclick={clearAll}>{t("Clear all")}</button>{/if}
      {#if inView.length && q}<span class="ml-auto min-w-0 truncate text-mute">{inView.length === 1 ? t("1 run mentions “{q}”", { q }) : t("{n} runs mention “{q}”", { n: inView.length, q })}</span>
      {:else if inView.length}<a href={href("cost")} class="tap ml-auto whitespace-nowrap text-mute hover:text-fg">{dayFilter ? t("{total} that day · View cost report", { total: usd(total) }) : inView.length === 1 ? t("{total} for the 1 run shown · View cost report", { total: usd(total) }) : t("{total} for the {n} runs shown · View cost report", { total: usd(total), n: inView.length })}</a>{/if}
    </div>
  {/if}

  {#if runs === null}
    {#if error}<LoadError message={error} />{:else}<Skeleton rows={6} h={52} />{/if}
  {:else if runs.length === 0 && q}
    <Empty title={t("No run matches “{q}”", { q })} hint={t("It looks in summaries, in what the asks said (a recipient, a subject, a file name) and in the last 30 days of what the agents read and wrote.")} />
  {:else if runs.length === 0}
    <Empty title={t("No runs yet")} hint={t("Open an agent and press Run now.")} />
  {:else}
    {#if !inView.length}
      <Empty title={statusFilter === "attention" ? t("Nothing needs attention among these runs.") : statusFilter === "waiting" ? t("Nothing is waiting on you.") : statusFilter === "unavailable" ? t("Every one of these got to run.") : statusFilter === "ok" ? t("No finished runs among these.") : t("No runs that day.")} hint={maybeMore ? t("Older runs may: Show older runs looks further back.") : undefined} />
    {/if}
    {#each days as d (d.day)}
      <div class="space-y-3">
        <div class="flex items-baseline justify-between">
          <h2 class="label">{d.day}</h2>
          <span class="text-[13px] text-mute">{d.count === 1 ? t("1 run") : t("{n} runs", { n: d.count })}{d.cost ? ` · ${usd(d.cost)}` : ""}</span>
        </div>
        <div class="panel rise divide-y divide-line overflow-hidden">
          {#each d.rows as row (key(row))}
            {@const first = row.runs[0]!}
            {@const n = row.runs.length}
            {#if n === 1}
              <a href={href("run", first.agent, first.runId)} class="row flex flex-col gap-1.5 px-4 py-3">
                <div class="flex flex-wrap items-center gap-x-3.5 gap-y-1 sm:flex-nowrap">
                  <span class="min-w-0 flex-1 truncate font-bold sm:w-[88px] sm:flex-none" style="color: {colorOf(first.agent)}">{first.agent}</span>
                  <span class="order-last min-w-0 basis-full truncate text-[14.5px] text-fg-2 sm:order-none sm:basis-0 sm:flex-1" title={summary(first)}>{summary(first) || triggerLabel(first.trigger)}</span>
                  <Status status={row.status} blocked={row.status === "running" ? 0 : first.toolCalls.block} />
                  <span class="flex-none whitespace-nowrap text-right text-[13px] tabular-nums text-mute sm:w-[72px]">{clock(first.startedAt)}</span>
                </div>
                {#if first.match}<div class="truncate border-l-2 sm:ml-[102px] pl-2.5 text-[13px] text-mute" style="border-color: var(--color-line-2)">{#each lit(first.match) as piece, i (i)}{#if piece.hit}<mark class="rounded-sm px-0.5" style="background: color-mix(in oklab, var(--color-ask) 25%, transparent); color: var(--color-fg)">{piece.text}</mark>{:else}{piece.text}{/if}{/each}</div>{/if}
              </a>
            {:else}
              {@const k = key(row)}
              {@const last = row.runs.at(-1)!}
              {@const unconfirmed = row.runs.reduce((acc, r) => acc + (r.unconfirmed?.length ?? 0), 0)}
              <div>
                <button class="row flex w-full flex-wrap items-center gap-x-3.5 gap-y-1 px-4 py-3 text-left sm:flex-nowrap" onclick={() => (open[k] = !open[k])} aria-expanded={Boolean(open[k])}>
                  <span class="min-w-0 flex-1 truncate font-bold sm:w-[88px] sm:flex-none" style="color: {colorOf(first.agent)}">{first.agent}</span>
                  <span class="order-last min-w-0 basis-full truncate text-[14.5px] text-fg-2 sm:order-none sm:basis-0 sm:flex-1">{unconfirmed ? (unconfirmed === 1 ? t("{n} runs · 1 delivery unconfirmed", { n }) : t("{n} runs · {k} deliveries unconfirmed", { n, k: unconfirmed })) : t("{n} runs, all {status}", { n, status: statusLabel(row.status) })}{first.toolCalls.block ? ` · ${blockedQualifier(first.toolCalls.block)}` : ""}{summary(first) ? ` · ${t("latest: {summary}", { summary: summary(first) })}` : ""}</span>
                  <span class="flex-none whitespace-nowrap text-[13px] tabular-nums text-mute">{clock(last.startedAt)} – {clock(first.startedAt)}</span>
                  <span class="flex-none text-mute transition-transform" style="transform: rotate({open[k] ? 90 : 0}deg)"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m9 6 6 6-6 6"/></svg></span>
                </button>
                {#if open[k]}
                  <div class="divide-y divide-line border-t hairline bg-bg/40">
                    {#each row.runs as r (r.runId)}
                      <a href={href("run", r.agent, r.runId)} class="row flex flex-wrap items-center gap-x-3 gap-y-0.5 py-2.5 pl-6 pr-4 text-[13px] sm:pl-[118px]">
                        <span class="text-fg-2">{clock(r.startedAt)}</span>
                        <span class="text-mute">{triggerLabel(r.trigger)}</span>
                        <span class="min-w-0 flex-1 truncate text-mute">{summary(r)}</span>
                        <span class="hidden flex-none text-mute sm:inline">{r.endedAt ? duration(r.startedAt, r.endedAt, r.parkedMs) : ""}</span>
                        {#if r.match}<span class="basis-full truncate text-[12.5px] text-fg-2">{#each lit(r.match) as piece, i (i)}{#if piece.hit}<mark class="rounded-sm px-0.5" style="background: color-mix(in oklab, var(--color-ask) 25%, transparent); color: var(--color-fg)">{piece.text}</mark>{:else}{piece.text}{/if}{/each}</span>{/if}
                        {#if r.toolCalls.ask || r.blocked?.length}
                          <span class="basis-full text-[12px] text-mute">{[r.toolCalls.ask ? (r.toolCalls.ask === 1 ? t("asked you once") : t("asked you {n} times", { n: r.toolCalls.ask })) : "", r.blocked?.length ? t("blocked: {list}", { list: r.blocked.join(", ") }) : ""].filter(Boolean).join(" · ")}</span>
                        {/if}
                      </a>
                    {/each}
                  </div>
                {/if}
              </div>
            {/if}
          {/each}
        </div>
      </div>
    {/each}
    <div class="flex flex-wrap items-center gap-3 text-[12.5px] text-mute">
      {#if statusFilter || dayFilter}
        {@const n = inView.length}{@const m = runs.length}
        <span>{maybeMore ? (n === 1 ? t("1 match in the newest {m} runs.", { m }) : t("{n} matches in the newest {m} runs.", { n, m })) : (n === 1 ? t("1 match among all {m} runs.", { m }) : t("{n} matches among all {m} runs.", { n, m }))}</span>
      {:else if maybeMore}
        <span>{t("Showing the newest {n} runs.", { n: runs.length })}</span>
      {:else}
        <span>{runs.length === 1 ? t("That's the only run.") : t("All {n} runs are shown.", { n: runs.length })}</span>
      {/if}
      {#if maybeMore}<button class="btn" disabled={older} onclick={showOlder}>{older ? t("Loading…") : t("Show older runs")}</button>{/if}
      {#if error}<span role="alert" style="color: var(--color-bad)">{error}</span>{/if}
    </div>
  {/if}
</section>
