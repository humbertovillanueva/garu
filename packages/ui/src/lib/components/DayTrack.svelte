<script lang="ts">
  /**
   * The day as a track. Every run of today sits at its hour as the agent's face; what fires later today
   * sits ahead as a hollow face; a line marks now. Hover or focus a face for the run in one sentence, press
   * it for the run itself (or the agent, for one still to come). The hours shown are the day's working
   * stretch (6 to 22 at least), widened to hold whatever ran earlier or fires later.
   */
  import type { Agent, Routine, RunSummary } from "../types";
  import Mark from "./Mark.svelte";
  import { href } from "../router.svelte";
  import { clock, statusLabel, runStatus, until, humanTime } from "../format";
  import { ticker } from "../clock.svelte";
  import { t } from "../i18n.svelte";
  import { headline } from "../text";
  import { foldRuns } from "../runs";
  import { KIND_COLOR, NO_FACE_COLOR } from "../colors";

  let { runs, agents, routines = [] }: { runs: RunSummary[]; agents: Agent[]; routines?: Routine[] } = $props();
  // On a phone the track is narrower than a hand: smaller faces, wider slots, fewer hour labels.
  let compact = $state(typeof matchMedia !== "undefined" && matchMedia("(max-width: 640px)").matches);
  $effect(() => { const mq = matchMedia("(max-width: 640px)"); const on = () => (compact = mq.matches); mq.addEventListener("change", on); return () => mq.removeEventListener("change", on); });

  type Tone = "ok" | "ask" | "bad" | "mute" | "next";
  interface Stop { key: string; at: number; agent: string; to: string; when: string; text: string; tone: Tone; live: boolean; small: boolean; lane: number; x: number }

  const HOUR = 3_600_000;
  const dayStart = $derived.by(() => { const d = new Date(ticker.now); d.setHours(0, 0, 0, 0); return d.getTime(); });
  const dayEnd = $derived(dayStart + 24 * HOUR);
  const colorOf = (name: string) => { const k = agents.find((a) => a.name === name)?.persona?.kind; return k ? KIND_COLOR[k] : NO_FACE_COLOR; };

  /** A run's tone: the one thing that happened to it. */
  const toneOf = (r: RunSummary): Tone => {
    if (r.status === "running") return "ok";
    if (r.status === "parked") return "ask";
    if (r.offline || r.busy) return "mute";
    if (r.status !== "ok" || r.blocked?.length) return "bad";
    if (r.toolCalls.ask) return "ask";
    return "ok";
  };
  const textOf = (r: RunSummary): string => {
    if (r.status === "running") return t("working now");
    if (r.status === "parked") return t("waiting for you");
    if (r.summary) return headline(r.summary, 120);
    if (r.offline) return statusLabel(runStatus(r));
    return statusLabel(r.status);
  };

  // The stops, in time order, each given a lane so two faces minutes apart never sit on each other.
  const raw = $derived.by(() => {
    const out: Omit<Stop, "lane" | "x">[] = [];
    // A heartbeat's repeats of one quiet result: the newest wears the face, the earlier ones are beads on the line.
    const repeat = new Set(foldRuns(runs).flatMap((g) => g.slice(1).map((r) => r.runId)));
    for (const r of runs) {
      const at = Date.parse(r.startedAt);
      if (at < dayStart || at >= dayEnd) continue;
      out.push({ key: `run:${r.agent}:${r.runId}`, at, agent: r.agent, to: href("run", r.agent, r.runId), when: clock(r.startedAt), text: textOf(r), tone: toneOf(r), live: r.status === "running", small: repeat.has(r.runId) });
    }
    const running = new Set(runs.filter((r) => r.status === "running").map((r) => r.agent));
    for (const a of agents) {
      if (!a.nextRun || a.status === "needs-setup" || a.paused || running.has(a.name)) continue;
      const at = Date.parse(a.nextRun);
      if (at < ticker.now || at >= dayEnd) continue;
      out.push({ key: `next:${a.name}`, at, agent: a.name, to: href("agent", a.name), when: clock(a.nextRun), text: t("runs {when}", { when: until(a.nextRun) }), tone: "next", live: false, small: false });
    }
    for (const r of routines) {
      if (!r.nextAt) continue;
      const at = Date.parse(r.nextAt);
      if (at < ticker.now || at >= dayEnd) continue;
      out.push({ key: `routine:${r.id}`, at, agent: r.agent, to: href("agent", r.agent), when: clock(r.nextAt), text: t("routine {when}: {message}", { when: until(r.nextAt), message: r.message }), tone: "next", live: false, small: false });
    }
    return out.sort((a, b) => a.at - b.at);
  });

  // The hours on the track: 6 to 22 at least, stretched to hold the earliest and the latest stop, and now.
  const from = $derived.by(() => { const first = raw[0]?.at ?? ticker.now; return Math.max(0, Math.min(6, Math.floor((Math.min(first, ticker.now) - dayStart) / HOUR))); });
  const to = $derived.by(() => { const last = raw.at(-1)?.at ?? ticker.now; return Math.min(24, Math.max(22, Math.ceil((Math.max(last, ticker.now) - dayStart) / HOUR) + 1)); });
  const span = $derived((to - from) * HOUR);
  const xOf = (at: number) => ((at - dayStart - from * HOUR) / span) * 100;

  // Lanes: a face takes about a 36 px slot; on a 700 px track that is 5% of the width, more on a phone.
  const SLOT = $derived(compact ? 9 : 5.2);
  const stops = $derived.by((): Stop[] => {
    const lastX: number[] = [];
    return raw.map((s) => {
      const x = xOf(s.at);
      const need = s.small ? SLOT / 2.5 : SLOT;
      let lane = lastX.findIndex((lx) => x - lx >= need);
      if (lane === -1) { if (lastX.length < 3) lane = lastX.length; else lane = lastX.indexOf(Math.min(...lastX)); }
      lastX[lane] = x;
      return { ...s, lane, x };
    });
  });
  const lanes = $derived(Math.max(1, ...stops.map((s) => s.lane + 1)));
  const nowX = $derived(Math.min(100, Math.max(0, xOf(ticker.now))));
  // Hour labels: every 2 h on a wide track, every 4 h on a phone; the first and last always.
  const hours = $derived.by(() => { const step = compact ? 4 : 2; const out: number[] = []; for (let h = from; h <= to; h++) if ((h - from) % step === 0 || h === to) out.push(h); return out; });
  const hourLabel = (h: number) => { const d = new Date(dayStart + h * HOUR); return d.toLocaleTimeString(undefined, { hour: "numeric" }).replace(/\s?(AM|PM|a\.\s?m\.|p\.\s?m\.)$/i, (m) => m.trim().slice(0, 1).toLowerCase()); };
  const size = $derived(compact ? 26 : 32);
  const step = $derived(size + 8);
  const past = $derived(stops.filter((s) => s.tone !== "next").length);
  const ahead = $derived(stops.filter((s) => s.tone === "next").length);
  /** The soonest run anywhere, for a quiet day: tomorrow's 8 AM, say. */
  const soonest = $derived([...agents].filter((a) => a.nextRun && a.status !== "needs-setup" && !a.paused).sort((a, b) => a.nextRun!.localeCompare(b.nextRun!))[0] ?? null);
  const ring = (tone: Tone) => tone === "bad" ? "var(--color-bad)" : tone === "ask" ? "var(--color-ask)" : tone === "mute" ? "var(--color-mute)" : "transparent";
  // One card for the face under the pointer (or the focused one), placed from the track's edges so it never leaves it.
  let shown = $state<string | null>(null);
  const tip = $derived(stops.find((s) => s.key === shown) ?? null);
</script>

<div class="track relative select-none" style="--size: {size}px; height: {lanes * step + 44}px" role="group" aria-label={t("Today, hour by hour")}>
  <!-- The hours: a hairline per label, the label under it. -->
  {#each hours as h (h)}
    <!-- An hour label too close to the now pill steps aside for it. -->
    <span class="absolute bottom-0 flex flex-col items-center transition-opacity" class:opacity-0={Math.abs(xOf(dayStart + h * HOUR) - nowX) < (compact ? 12 : 7)} style="left: {xOf(dayStart + h * HOUR)}%; transform: translateX(-50%)">
      <span class="block h-2 w-px bg-line-2"></span>
      <span class="mt-1 text-[10.5px] tabular-nums text-mute">{hourLabel(h)}</span>
    </span>
  {/each}
  <!-- The line the day runs on; what's gone is brighter than what's ahead. -->
  <span class="absolute left-0 right-0 h-px" style="bottom: 22px; background: linear-gradient(90deg, var(--color-line-2) 0%, var(--color-line-2) {nowX}%, var(--color-line) {nowX}%, var(--color-line) 100%)"></span>
  <!-- Now. -->
  <span class="now absolute top-0 flex flex-col items-center" style="left: {nowX}%; bottom: 0; transform: translateX(-50%)" aria-hidden="true">
    <span class="w-px flex-1" style="background: linear-gradient(180deg, transparent, var(--color-accent))"></span>
    <span class="dot -mt-1 h-2 w-2" style="background: var(--color-accent); box-shadow: 0 0 10px var(--color-accent)"></span>
    <span class="tag tag-accent mt-0.5 !px-2 !py-0 !text-[10.5px]">{clock(new Date(ticker.now))}</span>
  </span>

  {#each stops as s (s.key)}
    <a href={s.to} class="stop absolute grid place-items-center rounded-full" class:next={s.tone === "next"} class:lit={shown === s.key} class:bead={s.small}
       style="left: {s.x}%; bottom: {22 + 10 + s.lane * step}px; width: var(--size); height: var(--size); --ring: {ring(s.tone)}"
       aria-label="{s.agent} · {s.when} · {s.text}"
       onmouseenter={() => (shown = s.key)} onmouseleave={() => (shown = shown === s.key ? null : shown)} onfocus={() => (shown = s.key)} onblur={() => (shown = shown === s.key ? null : shown)}>
      {#if s.small}<span class="block rounded-full" style="width: 10px; height: 10px; background: {colorOf(s.agent)}; box-shadow: 0 0 0 2px color-mix(in oklab, {colorOf(s.agent)} 30%, transparent)"></span>
      {:else}<Mark name={s.agent} size={size} status={s.live ? "working" : "idle"} />{/if}
    </a>
  {/each}
  {#if tip}
    <div class="tip panel-raised" role="tooltip" style="left: clamp(0px, calc({tip.x}% - 120px), calc(100% - 240px)); bottom: {22 + 10 + (tip.lane + 1) * step + 6}px">
      <span class="flex items-baseline gap-2"><b style="color: {colorOf(tip.agent)}">{tip.agent}</b><span class="text-[12px] tabular-nums text-mute">{tip.when}</span></span>
      <span class="mt-0.5 block text-[12.5px] leading-snug text-fg-2">{tip.text}</span>
    </div>
  {/if}

  {#if !stops.length}
    <p class="absolute left-0 right-0 top-1 text-center text-[13px] text-mute">
      {#if soonest}{t("Quiet so far. {agent} runs next, {when}.", { agent: soonest.name, when: humanTime(soonest.nextRun) })}{:else}{t("Quiet so far. Nothing is on the schedule.")}{/if}
    </p>
  {/if}
</div>
{#if stops.length}
  <p class="mt-2 text-[12.5px] text-mute">
    {past === 0 ? t("Nothing has run yet") : past === 1 ? t("1 run so far") : t("{n} runs so far", { n: past })}{#if ahead}{" · "}{ahead === 1 ? t("1 more to come today") : t("{n} more to come today", { n: ahead })}{/if}
  </p>
{/if}

<style>
  .stop { transform: translateX(-50%); outline-offset: 3px; transition: transform .18s cubic-bezier(.2,.8,.2,1), opacity .18s; }
  .stop::before { content: ""; position: absolute; inset: -3px; border-radius: 9999px; border: 2px solid var(--ring); pointer-events: none; }
  /* What is still to come: a hollow face, dashed, until its time. */
  .stop.next { opacity: .55; }
  .stop.next::before { border: 1.5px dashed var(--color-mute); inset: -4px; }
  .stop.bead::before { border: none; }
  .stop.lit, .stop:focus-visible { transform: translateX(-50%) scale(1.15); z-index: 5; opacity: 1; }
  .tip { position: absolute; width: 240px; padding: 10px 12px; text-align: left; pointer-events: none; z-index: 6; animation: rise .15s ease both; }
  @media (prefers-reduced-motion: reduce) { .stop { transition: none } .tip { animation: none } }
</style>
