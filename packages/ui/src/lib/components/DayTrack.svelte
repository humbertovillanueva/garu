<script lang="ts">
  /**
   * The day as a track. Every run of today sits at its hour as a dot in the agent's color; what fires later
   * today sits ahead as a hollow dot; a line marks now. Hover or focus a dot and the line under the track names
   * the agent, with its face, and says the run in one sentence; press it for the run itself (or the agent, for
   * one still to come). The hours shown are the day's working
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
  import { blockedQualifier, runLine } from "../runwords";
  import { KIND_COLOR, NO_FACE_COLOR } from "../colors";

  let { runs, agents, routines = [] }: { runs: RunSummary[]; agents: Agent[]; routines?: Routine[] } = $props();
  // On a phone the track is narrower than a hand: smaller dots, wider slots, fewer hour labels.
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
    if (r.status !== "ok") return "bad";
    if (r.toolCalls.ask) return "ask";
    return "ok";
  };
  const textOf = (r: RunSummary): string => {
    if (r.status === "running") return t("working now");
    if (r.status === "parked") return t("waiting for you");
    if (r.unconfirmed?.length) return runLine(r);
    if (r.summary) return `${headline(r.summary, 120)}${r.toolCalls.block ? ` · ${blockedQualifier(r.toolCalls.block)}` : ""}`;
    if (r.offline) return statusLabel(runStatus(r));
    return statusLabel(r.status);
  };

  // The stops, in time order, each given a lane so two dots minutes apart never sit on each other.
  const raw = $derived.by(() => {
    const out: Omit<Stop, "lane" | "x">[] = [];
    // A heartbeat's repeats of one quiet result: the newest is the full dot, the earlier ones are small beads.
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

  // Lanes: a dot takes about a 20 px slot; on a 700 px track that is 3% of the width, more on a phone.
  const SLOT = $derived(compact ? 5 : 3);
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
  const size = $derived(compact ? 12 : 14);
  const step = $derived(size + 14);
  const past = $derived(stops.filter((s) => s.tone !== "next").length);
  const ahead = $derived(stops.filter((s) => s.tone === "next").length);
  /** The soonest run anywhere, for a quiet day: tomorrow's 8 AM, say. */
  const soonest = $derived([...agents].filter((a) => a.nextRun && a.status !== "needs-setup" && !a.paused).sort((a, b) => a.nextRun!.localeCompare(b.nextRun!))[0] ?? null);
  const ring = (tone: Tone) => tone === "bad" ? "var(--color-bad)" : tone === "ask" ? "var(--color-ask)" : tone === "mute" ? "var(--color-mute)" : "transparent";
  // The dot under the pointer (or the focused one): the line under the track says it.
  let shown = $state<string | null>(null);
  const tip = $derived(stops.find((s) => s.key === shown) ?? null);
</script>

<div class="track relative select-none" style="--size: {size}px; height: {lanes * step + 40}px" role="group" aria-label={t("Today, hour by hour")}>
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
    <a href={s.to} class="stop absolute grid place-items-center rounded-full" class:next={s.tone === "next"} class:lit={shown === s.key} class:small={s.small} class:live={s.live}
       style="left: {s.x}%; bottom: {22 + 6 + s.lane * step}px; width: calc(var(--size) + 18px); height: calc(var(--size) + 18px); --c: {colorOf(s.agent)}; --ring: {ring(s.tone)}"
       aria-label="{s.agent} · {s.when} · {s.text}"
       onmouseenter={() => (shown = s.key)} onmouseleave={() => (shown = shown === s.key ? null : shown)} onfocus={() => (shown = s.key)} onblur={() => (shown = shown === s.key ? null : shown)}>
      <span class="dotmark block rounded-full" aria-hidden="true"></span>
    </a>
  {/each}

  {#if !stops.length}
    <p class="absolute left-0 right-0 top-1 text-center text-[13px] text-mute">
      {#if soonest}{t("Quiet so far. {agent} runs next, {when}.", { agent: soonest.name, when: humanTime(soonest.nextRun) })}{:else}{t("Quiet so far. Nothing is on the schedule.")}{/if}
    </p>
  {/if}
</div>
{#if stops.length}
  <!-- The line under the track: the day in numbers, or the dot under the pointer in words. -->
  <p class="mt-2 flex min-h-[22px] items-center gap-2 text-[12.5px] text-mute">
    {#if tip}
      <Mark name={tip.agent} size={18} status={tip.live ? "working" : "idle"} /><span class="min-w-0 line-clamp-2"><b class="font-bold" style="color: {colorOf(tip.agent)}">{tip.agent}</b> · <span class="tabular-nums">{tip.when}</span> · <span class="text-fg-2">{tip.text}</span></span>
    {:else}
      <span>{past === 0 ? t("Nothing has run yet") : past === 1 ? t("1 run so far") : t("{n} runs so far", { n: past })}{#if ahead}{" · "}{ahead === 1 ? t("1 more to come today") : t("{n} more to come today", { n: ahead })}{/if}</span>
    {/if}
  </p>
{/if}

<style>
  .stop { transform: translateX(-50%); outline-offset: 2px; transition: transform .18s cubic-bezier(.2,.8,.2,1), opacity .18s; }
  /* The dot: the agent's color, a soft halo of it; an ask or a failure puts its own ring outside. */
  .dotmark { width: var(--size); height: var(--size); background: var(--c); box-shadow: 0 0 0 3px color-mix(in oklab, var(--c) 28%, transparent); transition: transform .18s cubic-bezier(.2,.8,.2,1); }
  /* The link is wider than the dot (a fingertip); the ring sits a pixel clear of the dot's halo. */
  .stop::before { content: ""; position: absolute; inset: 3px; border-radius: 9999px; border: 2px solid var(--ring); pointer-events: none; }
  /* A heartbeat's repeats: smaller, quieter. */
  .stop.small .dotmark { transform: scale(.6); box-shadow: none; opacity: .7; }
  /* What is still to come: hollow, dashed, until its time. */
  .stop.next .dotmark { background: transparent; border: 2px dashed var(--c); box-shadow: none; opacity: .75; }
  .stop.live .dotmark { animation: pulse 1.6s ease-in-out infinite; }
  .stop.lit .dotmark, .stop:focus-visible .dotmark { transform: scale(1.35); opacity: 1; }
  .stop.small.lit .dotmark, .stop.small:focus-visible .dotmark { transform: scale(.9); }
  .stop.lit, .stop:focus-visible { z-index: 5; }
  @media (prefers-reduced-motion: reduce) { .stop, .dotmark { transition: none; animation: none } }
</style>
