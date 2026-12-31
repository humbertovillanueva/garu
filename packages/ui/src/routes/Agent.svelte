<script lang="ts">
  import { displayName } from "../lib/text";
  import { api, live, agentByName, loader, refreshCore, errorText } from "../lib/api.svelte";
  import { announce, scrollBehavior } from "../lib/a11y.svelte";
  import LoadError from "../lib/components/LoadError.svelte";
  import { href, route, noteAddress } from "../lib/router.svelte";
  import { nextFires } from "../lib/cron";
  import { nextAcross, schedulePlan } from "../lib/schedule";
  import { zoneWords, elsewhere, needsSeconds, instantIn, parseLocal, momentWords } from "../lib/zone";
  import { roleOf } from "../lib/route";
  import { roleWords, serviceName } from "../lib/jobs";
  import { signInServerOf } from "../lib/reconcile";
  import { runLine } from "../lib/runwords";
  import { usd, humanTime, statusLine, runStatus, until, duration, cronLabel, cronProblem, triggerLabel, plainTimes, dayLabel, actionWord, wouldWord } from "../lib/format";
  import Mark from "../lib/components/Mark.svelte";
  import { KIND_COLOR } from "../lib/colors";
  import Status from "../lib/components/Status.svelte";
  import Decision from "../lib/components/Decision.svelte";
  import { contractWords, otherwiseWords } from "../lib/contract";
  import Budget from "../lib/components/Budget.svelte";
  import Timeline from "../lib/components/Timeline.svelte";
  import ReviewCard from "../lib/components/ReviewCard.svelte";
  import FirstRun from "../lib/components/FirstRun.svelte";
  import Skeleton from "../lib/components/Skeleton.svelte";
  import Empty from "../lib/components/Empty.svelte";
  import Thread from "../lib/components/Thread.svelte";
  import type { ChatMessage, Envelope, RunSummary, MemoryNote, ToldNote } from "../lib/types";
  import { tick, untrack } from "svelte";
  import { isApp } from "../lib/server.svelte";
  import Icon from "../lib/components/Icon.svelte";
  import { t, parts } from "../lib/i18n.svelte";

  let { name }: { name: string } = $props();
  const a = $derived(agentByName(name));
  // ---- the five views; Conversation is the page, the rest are where you look things up or change them.
  type View = "talk" | "activity" | "memory" | "schedule" | "settings";
  const VIEWS: View[] = ["talk", "activity", "memory", "schedule", "settings"];
  const viewOf = (q: string | undefined): View => ((VIEWS as string[]).includes(q ?? "") ? (q as View) : "talk");
  let view = $state<View>(viewOf(route.query["view"]));
  // A link or Back that changes only the address's view (the page is not remade for that) switches here too.
  $effect(() => { const v = viewOf(route.query["view"]); if (v !== untrack(() => view)) untrack(() => applyView(v)); });
  // Leaving the conversation keeps its place (the page's scroll and the pane's); coming back finds both. A view you
  // chose is a step in the history, so Back returns to it; the address carries it so a link does too.
  let talkScroll = 0;
  let paneKept: { top: number; atEnd: boolean } | null = null;
  let seg = $state<HTMLDivElement | null>(null);
  function applyView(v: View) {
    if (view === "talk" && pane) { talkScroll = scrollY; paneKept = { top: pane.scrollTop, atEnd: !farUp }; }
    view = v;
    void tick().then(() => { scrollTo(0, v === "talk" ? talkScroll : 0); revealTab(); });
  }
  /** The strip scrolls just enough to show the chosen view, on a phone where it does not all fit; on load, on a change, on a resize. */
  function revealTab() {
    const b = seg?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (!seg || !b) return;
    const s = seg.getBoundingClientRect(), r = b.getBoundingClientRect();
    if (r.right > s.right - 8) seg.scrollLeft += r.right - s.right + 8;
    else if (r.left < s.left + 8) seg.scrollLeft -= s.left - r.left + 8;
  }
  // On load the strip's widths settle with the fonts: reveal once now, once after a moment, once when the fonts are in.
  $effect(() => { seg; view; void tick().then(revealTab); const t1 = setTimeout(revealTab, 350); void document.fonts?.ready.then(revealTab); return () => clearTimeout(t1); });
  function show(v: View) {
    if (v === view) return;
    applyView(v);
    const hash = href("agent", name) + (v === "talk" ? "" : `?view=${v}`);
    history.pushState(null, "", hash);
    noteAddress(hash, true);
    route.query = v === "talk" ? Object.fromEntries(Object.entries(route.query).filter(([k]) => k !== "view")) : { ...route.query, view: v };
  }
  function onSegKey(e: KeyboardEvent) {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft" && e.key !== "Home" && e.key !== "End") return;
    e.preventDefault();
    const i = VIEWS.indexOf(view);
    const v = e.key === "Home" ? VIEWS[0]! : e.key === "End" ? VIEWS[VIEWS.length - 1]! : VIEWS[(i + (e.key === "ArrowRight" ? 1 : VIEWS.length - 1)) % VIEWS.length]!;
    show(v);
    void tick().then(() => seg?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus());
  }
  /** A shortcut that opens an editor lands on it: the heading at the top of the screen, the keyboard in its first field. */
  function landOn(id: string) {
    // After the view's own scroll-to-top has run (one tick) and the editor is laid out; timers, not frames, so it
    // works in a tab that is not in front.
    void tick().then(() => setTimeout(() => {
      const el = document.getElementById(id); if (!el) return;
      scrollTo({ top: scrollY + el.getBoundingClientRect().top - 12, behavior: "instant" });
      (el.querySelector<HTMLElement>("input, textarea, select, button") ?? el).focus({ preventScroll: true });
    }, 80));
  }
  let menuOpen = $state(false);
  let menuButton = $state<HTMLButtonElement | null>(null);
  // The menu is drawn in a layer of its own (position: fixed, above the pane and the cards), placed under its button.
  let menuAt = $state({ top: 0, right: 0 });
  function openMenu() { const r = menuButton?.getBoundingClientRect(); if (r) menuAt = { top: Math.round(r.bottom + 6), right: Math.round(innerWidth - r.right) }; menuOpen = true; }
  function closeMenu(back = true) { if (!menuOpen) return; menuOpen = false; if (back) menuButton?.focus(); }
  const role = $derived(a ? roleWords(roleOf(a), t) : "");
  // The viewer's zone, and the scheduler's (the computer's where Garu runs; the device's until the server has said).
  // Schedules are wall-clock words in the scheduler's zone; the times they produce are shown in the viewer's.
  const tz = typeof Intl !== "undefined" ? Intl.DateTimeFormat().resolvedOptions().timeZone : "";
  const schedTz = $derived(live.tz || tz);
  const away = $derived(elsewhere(tz, live.tz));
  const zone = $derived(zoneWords(schedTz));
  /** Wall-clock words of a schedule, with the zone named when the viewer is elsewhere. */
  const inZone = (words: string) => (away ? t("{words} ({zone} time)", { words, zone }) : words);
  // The message box keeps its draft for this agent while you look at a run or another view and come back.
  const noteKey = $derived(`garu.draft.${name}`);
  // The policy in plain words: what it does on its own, what it asks about, what it never does, how the file ends.
  // The same sentences the New Agent page showed before the file was written (lib/contract.ts), so nothing reads differently once it exists.
  const words = $derived.by(() => {
    if (!a?.policy) return null;
    const c = contractWords(a.policy.list as Parameters<typeof contractWords>[0], {}, t);
    const list = (xs: { text: string }[]) => xs.map((x) => x.text).join(", ");
    const parts: string[] = [];
    if (c.own.length) parts.push(t("On its own: {list}", { list: list(c.own) }));
    if (c.approval.length) parts.push(t("Asks you first: {list}", { list: list(c.approval) }));
    if (c.blocked.length) parts.push(t("Never: {list}", { list: list(c.blocked) }));
    parts.push(otherwiseWords(c.otherwise, t));
    return parts;
  });
  // "Sign in again": the tab is opened on the click (a browser only allows that), then pointed at the
  // address the control room answers with; the waiting ends when the live data shows the sign-in fresh.
  let signingIn = $state<string | null>(null);
  let signInError = $state("");
  async function signIn(server: string) {
    const tab = window.open("", "_blank");
    signInError = "";
    signingIn = server;
    try {
      const { url } = await api.signIn(name, server);
      if (tab) tab.location.href = url;
      else window.location.assign(url);
    } catch (e) {
      tab?.close();
      signInError = errorText(e);
      signingIn = null;
    }
  }
  $effect(() => {
    if (signingIn && !(a?.signIn ?? []).includes(signingIn) && !(a?.signInExpiring ?? []).some((s) => s.server === signingIn)) signingIn = null;
  });
  const pending = $derived(live.pending.filter((p) => p.agent === name));

  let runs = $state<RunSummary[] | null>(null);
  let liveEvents = $state<Envelope[] | null>(null);
  let messages = $state<ChatMessage[] | null>(null);
  let note = $state("");
  let draftRestored = $state(false);
  $effect(() => { if (draftRestored) return; try { note = sessionStorage.getItem(noteKey) ?? ""; } catch { /* no storage, no draft */ } draftRestored = true; });
  $effect(() => { if (!draftRestored) return; try { if (note.trim()) sessionStorage.setItem(noteKey, note); else sessionStorage.removeItem(noteKey); } catch { /* storage off */ } });
  // The thread opens on its newest messages; older ones come on request.
  const PAGE_MSGS = 30;
  let shownMsgs = $state(PAGE_MSGS);
  const visible = $derived((messages ?? []).slice(-shownMsgs));
  // The thread scrolls inside its own pane, so the header, the newest messages and the box share one screen; a way
  // back down appears when you have scrolled up through it.
  let pane = $state<HTMLDivElement | null>(null);
  let farUp = $state(false);
  function onPaneScroll() { const p = pane; farUp = Boolean(p) && p!.scrollHeight - p!.clientHeight - p!.scrollTop > 400; }
  // The pane takes what is left of the screen under the header and above the box, measured, since the header's height
  // depends on the words in it; never less than a few messages' worth.
  let composer = $state<HTMLDivElement | null>(null);
  function fitPane() {
    const p = pane; if (!p) return;
    // The box, its gap, and a little air under it; sideways, almost none.
    const below = (composer?.getBoundingClientRect().height ?? 0) + 12 + (sideways ? 4 : 16);
    // The phone's tab bar covers the bottom of the screen; on a desktop it is not drawn.
    const bar = document.querySelector("nav.phonebar")?.getBoundingClientRect();
    const tab = bar && bar.height > 0 ? Math.max(0, innerHeight - bar.top) : 0;
    // A short screen keeps a line or two of thread; a tall one keeps more. Sideways on a phone, the box comes first.
    p.style.maxHeight = `${Math.max(isSideways() ? (typing ? 48 : 80) : innerHeight < 700 ? 48 : 150, Math.round(innerHeight - p.getBoundingClientRect().top - below - tab))}px`;
  }
  $effect(() => { view; pending.length; messages; a?.status; if (view !== "talk") return; void tick().then(fitPane); });
  $effect(() => { const c = composer; if (!c || typeof ResizeObserver === "undefined") return; const ro = new ResizeObserver(() => fitPane()); ro.observe(c); return () => ro.disconnect(); });
  // Where "the latest" is: the end of the thread, or, while asks are waiting, the heading of the first card, so what
  // the agent wants to do is read before the button that lets it. The pin moves to the end when you press Jump to
  // latest, and back to the asks when a new one arrives.
  let pin = $state<"end" | "ask">("end");
  let askCount = 0;
  $effect(() => { const n = pending.length; if (n > askCount) pin = "ask"; else if (n === 0) pin = "end"; askCount = n; });
  /** Keeps the newest content in view as it grows; with asks waiting nothing streams, so the reader is left where they are. */
  function stick() { const p = pane; if (!p || pin === "ask") return; p.scrollTo({ top: p.scrollHeight, behavior: "instant" }); }
  /** The very end of the thread, past every card: what the button asks for. */
  function toEnd() { pin = "end"; const p = pane; if (p) p.scrollTo({ top: p.scrollHeight, behavior: scrollBehavior() }); }
  function toLatest(smooth = true) {
    const p = pane; if (!p) return;
    const card = pin === "ask" ? p.querySelector<HTMLElement>(".askcard") : null;
    const top = card && card.offsetHeight > p.clientHeight - 16 ? card.getBoundingClientRect().top - p.getBoundingClientRect().top + p.scrollTop - 8 : p.scrollHeight;
    p.scrollTo({ top, behavior: smooth ? scrollBehavior() : "instant" });
  }
  // Opening the page lands on the newest messages: once when they arrive, and once more after the pane has its size.
  let landed = false;
  $effect(() => { if (view !== "talk" || landed || !pane || messages === null) return; landed = true; void tick().then(() => { fitPane(); toLatest(false); requestAnimationFrame(() => { fitPane(); toLatest(false); }); setTimeout(() => toLatest(false), 350); }); });
  // Whatever the timing of the thread's rendering, the pane stays at its end until the reader scrolls up on purpose.
  // A pane made again after another view takes the place it had.
  $effect(() => { const p = pane; if (!p || !paneKept) return; const k = paneKept; paneKept = null; void tick().then(() => { fitPane(); if (k.atEnd) toLatest(false); else { p.scrollTop = k.top; onPaneScroll(); } }); });
  $effect(() => {
    visible; liveEvents; pending.length; // the pane's children change with these: watch the new ones too
    const p = pane; if (!p || typeof ResizeObserver === "undefined") return;
    // farUp is read, never tracked: a scroll to the end flips it, and this must not run again for that.
    if (!untrack(() => farUp)) stick();
    const ro = new ResizeObserver(() => { if (!farUp) stick(); });
    for (const c of Array.from(p.children)) ro.observe(c);
    return () => ro.disconnect();
  });
  function loadOlder() { const p = pane; const h = p?.scrollHeight ?? 0; shownMsgs += PAGE_MSGS; void tick().then(() => { if (p) p.scrollTop += p.scrollHeight - h; }); }
  // Two or three openers from the agent's own job, by its face: a tap fills the box, you send it.
  const chips = $derived.by((): string[] => {
    const k = a?.persona?.kind;
    if (k === "fox") return [t("What's on today?"), t("Who am I meeting, and what should I know?")];
    if (k === "bee") return [t("Anything that needs a reply?"), t("What came in overnight?")];
    if (k === "owl") return [t("How's the repo this week?"), t("Anything to worry about?")];
    if (k === "octopus") return [t("What's next on the backlog?"), t("What's blocked?")];
    if (k === "rabbit") return [t("Did I commit today?")];
    return [t("What did you do last time?"), t("What can you do?")];
  });
  let starting = $state(false);
  let error = $state<string | null>(null);
  // The agent's notebook, shown only for a Garufile that gave it one. Reloaded with the rest after each run.
  let memory = $state<MemoryNote[] | null>(null);
  // The last notes you wrote on its asks: what you told it, beside what it remembers.
  let told = $state<ToldNote[]>([]);
  let newNote = $state("");
  let memoryBusy = $state(false);
  /** Your words on an ask, kept: a decline note becomes a standing instruction in the notebook. */
  async function keep(text: string) {
    if (memoryBusy || !a) return;
    memoryBusy = true; memoryError = null;
    try { memory = (await api.remember(a.name, text)).notes; }
    catch (e) { memoryError = errorText(e); } finally { memoryBusy = false; }
  }
  let memoryError = $state<string | null>(null);
  $effect(() => { live.tick; if (a?.memory) void api.memory(name).then((m) => { memory = m.notes; told = m.told ?? []; }, () => {}); });
  async function remember() {
    const text = newNote.trim();
    if (!text || memoryBusy) return;
    memoryBusy = true; memoryError = null;
    try { memory = (await api.remember(name, text)).notes; newNote = ""; } catch (e) { memoryError = (e as Error).message; } finally { memoryBusy = false; }
  }
  async function forget(text: string) {
    memoryError = null;
    try { memory = (await api.forget(name, text)).notes; } catch (e) { memoryError = (e as Error).message; }
  }
  let bottom = $state<HTMLDivElement | null>(null);
  const hasKeyboard = typeof window === "undefined" || !window.matchMedia("(hover: none)").matches;
  const modKey = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.userAgent) ? "⌘" : "Ctrl";
  // What the phone says an unset-up agent is waiting on: one whole sentence per shape (a key, keys, sign-ins, or both).
  const setupLine = $derived.by(() => {
    if (!a) return "";
    const services = a.signIn.join(", ");
    if (a.needs.length && a.signIn.length) return a.needs.length === 1 ? t("It can't run until a key it needs is added and you sign in to {services}. Open Garu on that computer to finish.", { services }) : t("It can't run until keys it needs are added and you sign in to {services}. Open Garu on that computer to finish.", { services });
    if (a.needs.length) return a.needs.length === 1 ? t("It can't run until a key it needs is added. Open Garu on that computer to finish.") : t("It can't run until keys it needs are added. Open Garu on that computer to finish.");
    return t("It can't run until you sign in to {services}. Open Garu on that computer to finish.", { services });
  });
  // The message box grows with its text and shrinks back when it's cleared after a send.
  let box = $state<HTMLTextAreaElement | null>(null);
  // The box grows with its text to a cap, then scrolls inside, so Send never leaves the screen.
  let shortScreen = $state(typeof innerHeight === "number" && innerHeight < 700);
  // Sideways on a phone (450px or less): the box stays one line and the thread may close up until you type.
  const isSideways = () => innerHeight <= 450 && innerWidth > innerHeight;
  let sideways = $state(typeof innerHeight === "number" && isSideways());
  // Sideways, the conversation is the page: the phone's brand bar goes and its tab bar turns into one row (app.css,
  // under `html.chat`), so a few messages fit above the box before the keyboard is ever opened.
  $effect(() => { const on = view === "talk" && Boolean(a?.configured); document.documentElement.classList.toggle("chat", on); const t1 = setTimeout(fitPane, 0); return () => { clearTimeout(t1); document.documentElement.classList.remove("chat"); }; });
  // A phone held sideways has little height. While you type there, the two phone bars fold away (app.css, under
  // `html.typing` at 450px or less) and the thread takes the room; they come back when the box loses the keyboard.
  // Send keeps the keyboard (its mousedown does not take the focus), so the bars stay put through a send.
  let typing = $state(false);
  function leaveBox() { setTimeout(() => { if (document.activeElement !== box) typing = false; }, 150); }
  $effect(() => { document.documentElement.classList.toggle("typing", typing); const t1 = setTimeout(fitPane, 0), t2 = setTimeout(fitPane, 150); return () => { clearTimeout(t1); clearTimeout(t2); document.documentElement.classList.remove("typing"); }; });
  $effect(() => { note; shortScreen; sideways; typing; if (!box) return; box.style.height = "auto"; box.style.height = note ? `${Math.min(box.scrollHeight, sideways && !typing ? 42 : shortScreen ? 64 : 120)}px` : ""; });

  let loadError = $state<string | null>(null);
  const loadRuns = loader(), loadChat = loader();
  // The history shows five rows, so five (plus one in case the current run is among them) is all that
  // is fetched on every tick; "show all" asks for the whole history once.
  const RECENT = 5;
  // Activity shows more rows than the five the conversation needed; older ones live on the Runs page.
  const ACTIVITY = 25;
  let moreRuns = $state<RunSummary[] | null>(null);
  $effect(() => { live.tick; if (view !== "activity") return; void api.runs(name, { limit: ACTIVITY }).then((r) => (moreRuns = r)).catch(() => {}); });
  // Change it from its page: schedule, runs a day, cap per run, notebook; the Garufile keeps its comments.
  let editing = $state(false);
  let form = $state({ cron: "", runs: "", cap: "", memory: false });
  let saving = $state(false);
  // The form saves only what the server would take: a schedule that parses, a whole number of runs, a cap at zero or above.
  const wholeNumber = (s: string) => s.trim() === "" || /^\d+$/.test(s.trim());
  const money = (s: string) => s.trim() === "" || (/^\d*\.?\d+$/.test(s.trim()) && Number(s) >= 0);
  const formOk = $derived((!form.cron.trim() || !cronProblem(form.cron.trim())) && wholeNumber(form.runs) && money(form.cap));
  let saveError = $state<string | null>(null);
  // The schedule, picked in words: a preset writes the cron; "Advanced" shows it. The two next times are previewed on this clock.
  let schedOpen = $state(false);
  const PRESETS: { id: string; cron: string; words: () => string }[] = [
    { id: "weekday-8", cron: "0 8 * * 1-5", words: () => t("Weekdays at 8:00 AM") },
    { id: "daily-8", cron: "0 8 * * *", words: () => t("Every day at 8:00 AM") },
    { id: "weekday-8-13", cron: "0 8,13 * * 1-5", words: () => t("Weekdays at 8:00 AM and 1:00 PM") },
    { id: "hourly-work", cron: "0 8-18 * * 1-5", words: () => t("Every hour from 8 AM to 6 PM, weekdays") },
    { id: "evening-21", cron: "0 21 * * *", words: () => t("Every evening at 9:00 PM") },
    { id: "manual", cron: "", words: () => t("Only when I ask") },
  ];
  const presetOf = (cron: string) => PRESETS.find((p) => p.cron === cron.trim())?.id ?? "custom";
  /** Every cron trigger in the file (Nudge has two); the picker edits the first. */
  const crons = $derived(a?.crons ?? (a?.cron ? [a.cron] : []));
  const scheduleWords = $derived(crons.length ? crons.map((c) => cronLabel(c)).join(` ${t("and")} `) : "");
  let cronAdvanced = $state(false);
  function startSchedule() { startEdit(); schedOpen = true; cronAdvanced = presetOf(form.cron) === "custom" && Boolean(form.cron.trim()); }
  const previewFires = $derived(form.cron.trim() && !cronProblem(form.cron.trim()) ? nextFires(form.cron.trim(), 2, new Date(), schedTz) : []);
  // The saved schedules' next two times come from the server (absolute instants); a server from before them is read here, in its zone.
  const currentFires = $derived(a?.nextRuns ? a.nextRuns.map((x) => new Date(x)) : nextAcross(crons, 2, new Date(), schedTz));
  // A schedule that fires at a second other than :00 needs seconds in its labels, or two runs read alike; the draft
  // counts only while the picker is open.
  const secondsMatter = $derived(needsSeconds(schedOpen ? [...crons, form.cron] : crons));
  /** A time of a schedule, for the viewer: the day and the clock, with seconds when they tell runs apart. */
  const fire = (d: Date) => humanTime(d.toISOString(), undefined, secondsMatter);
  /** The next run in a sentence: marked as the viewer's time when the schedule's zone is another. */
  const fireYours = (d: Date) => (away ? t("{time} your time", { time: fire(d) }) : fire(d));
  // What saving the draft would do: the first schedule changed or removed, the others kept, the next run across all of them.
  const plan = $derived(schedulePlan(crons, form.cron, new Date(), schedTz));
  // A time is promised only where the scheduler would fire it: not while paused, not with the schedules off.
  const promiseNext = $derived(live.up && !a?.paused);
  const lc = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
  const others = $derived(inZone(crons.slice(1).map((c) => lc(cronLabel(c))).join(` ${t("and")} `)));
  // The header's one line: what it is doing, or when it runs next; the chip says the state.
  const headLine = $derived.by(() => {
    if (!a) return "";
    if (a.status === "needs-setup") return isApp ? t("Needs setup on your computer") : statusLine(a);
    if (a.status === "working" || a.status === "waiting" || a.capped) return statusLine(a);
    if (a.paused) return t("Paused");
    if (a.nextRun && live.up) return t("Next run {when}", { when: humanTime(a.nextRun) });
    if (crons.length) return live.up ? inZone(scheduleWords) : t("{schedule}; schedules are off", { schedule: inZone(scheduleWords) });
    return t("Runs when asked");
  });
  function startEdit() {
    form = { cron: a?.cron ?? "", runs: a?.budget?.maxRunsPerDay ? String(a.budget.maxRunsPerDay) : "", cap: a?.budget?.maxCostUsd ? String(a.budget.maxCostUsd) : "", memory: Boolean(a?.memory) };
    saveError = null; editing = true;
  }
  // The job itself: the one-line description and the prompt, written into the Garufile with the comments kept.
  let editingJob = $state(false);
  let job = $state({ description: "", prompt: "" });
  let jobError = $state<string | null>(null);
  let savingJob = $state(false);
  function startJob() { job = { description: a?.description ?? "", prompt: a?.prompt ?? "" }; jobError = null; editingJob = true; }
  async function saveJob() {
    if (savingJob || !a) return;
    savingJob = true; jobError = null;
    try { await api.editAgent(a.name, { description: job.description.trim(), prompt: job.prompt }); editingJob = false; live.tick++; void refreshCore().catch(() => {}); }
    catch (e) { jobError = errorText(e); } finally { savingJob = false; }
  }
  // Retire: the folder goes aside under .garu/retired; the sidebar and the schedule forget it; the runs stay.
  let retiring = $state(false);
  async function retire() {
    if (!a || retiring) return;
    if (!confirm(t("Retire {name}? Its folder moves to .garu/retired with today's date, it leaves the schedule and the sidebar, and its runs stay readable. Move the folder back under agents/ to bring it back.", { name: a.name }))) return;
    retiring = true;
    try { await api.retire(a.name); await refreshCore(); location.hash = href("agents"); }
    catch (e) { jobError = errorText(e); retiring = false; }
  }
  // The rules, edited in place: action and reason on each, a rule added or dropped; the Garufile keeps its comments.
  let editingRules = $state(false);
  // "Try a call": the policy's answer for a tool and arguments, from the rules in the file now.
  let tryOpen = $state(false);
  let tryTool = $state("");
  let tryArgs = $state("");
  let trying = $state(false);
  let tryError = $state("");
  // A verdict belongs to the exact inputs it was asked about: edit the tool or the arguments and it steps aside
  // until Try runs again; an answer that arrives for an older input is dropped.
  const tryKey = $derived(`${tryTool.trim()}\n${tryArgs.trim()}`);
  let tried = $state<{ key: string; result: { action: "allow" | "ask" | "block"; ruleIndex: number; matched: string; reason: string } } | null>(null);
  const triedNow = $derived(tried && tried.key === tryKey ? tried.result : null);
  async function tryCall() {
    if (!tryTool.trim()) return;
    const key = tryKey;
    let args: Record<string, unknown> = {};
    if (tryArgs.trim()) {
      try { const v: unknown = JSON.parse(tryArgs); if (!v || typeof v !== "object" || Array.isArray(v)) throw new Error("not an object"); args = v as Record<string, unknown>; }
      catch { tryError = t("The arguments must be a JSON object, like the example in the box."); tried = null; return; }
    }
    trying = true; tryError = "";
    try { const result = await api.tryPolicy(name, tryTool.trim(), args); if (key === tryKey) tried = { key, result }; }
    catch (e) { if (key === tryKey) { tryError = errorText(e); tried = null; } }
    finally { trying = false; }
  }
  let rules = $state<{ tool: string; action: "allow" | "ask" | "block"; reason: string; when?: Record<string, Record<string, unknown>>; index: number | null }[]>([]);
  let removed = $state<number[]>([]);
  let rulesError = $state<string | null>(null);
  let savingRules = $state(false);
  function startRules() {
    rules = (a?.policy?.list ?? []).map((r, index) => ({ tool: r.tool, action: r.action, reason: r.reason ?? "", ...(r.when ? { when: r.when } : {}), index }));
    removed = []; rulesError = null; rulesTry = null; editingRules = true;
  }
  const whenText = (w: Record<string, Record<string, unknown>>) => Object.entries(w).map(([k, p]) => `${k} ${Object.entries(p).map(([op, v]) => `${op} ${typeof v === "string" ? v : JSON.stringify(v)}`).join(", ")}`).join("; ");
  /** The edits that turn the file's rules into the list as it stands in the editor. */
  function buildEdits(): import("../lib/types").PolicyEdit[] {
    const before = a?.policy?.list ?? [];
    const edits: import("../lib/types").PolicyEdit[] = [];
    // Changes to rules that were there, by their old position; then removals from the bottom up; then additions by their new position.
    for (const r of rules) {
      if (r.index === null) continue;
      const old = before[r.index]!;
      const e: import("../lib/types").PolicyEdit = { op: "set", index: r.index };
      if (r.tool.trim() !== old.tool) e.tool = r.tool.trim();
      if (r.action !== old.action) e.action = r.action;
      if ((r.reason.trim() || null) !== (old.reason ?? null)) e.reason = r.reason.trim() || null;
      if (e.tool !== undefined || e.action !== undefined || e.reason !== undefined) edits.push(e);
    }
    for (const i of [...removed].sort((x, y) => y - x)) edits.push({ op: "remove", index: i });
    // After removals the survivors shift up; a new rule's position is where it sits in the edited list.
    rules.forEach((r, at) => { if (r.index === null) edits.push({ op: "add", index: at, rule: { tool: r.tool.trim(), action: r.action, ...(r.reason.trim() ? { reason: r.reason.trim() } : {}) } }); });
    return edits;
  }
  // "Try on past runs": the list as edited, over the last 30 days of runs, before anything is saved. The preview
  // belongs to the draft it was made for: one more edit and it steps aside until it is run again; an answer that
  // arrives for an older draft is dropped.
  const draftKey = $derived(JSON.stringify([rules.map((r) => [r.index, r.tool.trim(), r.action, r.reason.trim()]), removed]));
  let rulesTry = $state<{ key: string; result: import("../lib/types").PolicyReplay } | null>(null);
  const rulesTryNow = $derived(rulesTry && rulesTry.key === draftKey ? rulesTry.result : null);
  let tryingRules = $state(false);
  async function tryRules() {
    if (tryingRules || !a) return;
    const key = draftKey;
    tryingRules = true; rulesError = null;
    try { const result = await api.replayPolicy(a.name, buildEdits()); if (key === draftKey) rulesTry = { key, result }; }
    catch (e) { if (key === draftKey) { rulesError = errorText(e); rulesTry = null; } }
    finally { tryingRules = false; }
  }
  async function saveRules() {
    if (savingRules || !a) return;
    savingRules = true; rulesError = null;
    try {
      const edits = buildEdits();
      if (!edits.length) { editingRules = false; return; }
      await api.editPolicy(a.name, edits); tried = null;
      editingRules = false;
      live.tick++;
      void refreshCore().catch(() => {});
    } catch (e) { rulesError = errorText(e); } finally { savingRules = false; }
  }
  // Routines: scheduled messages to this agent, kept apart from its Garufile. Listed under its facts; a form makes one.
  let routines = $state<import("../lib/types").Routine[]>([]);
  let routinesUp = $state(true);
  $effect(() => { live.tick; void api.routines().then((r) => { routines = r.routines.filter((x) => x.agent === name); routinesUp = r.up; }).catch(() => {}); });
  let routineOpen = $state(false);
  let routineMessage = $state("");
  let routineWhen = $state("once");
  let routineAt = $state("");
  let routineCron = $state("0 9 * * *");
  let routineBusy = $state(false);
  let routineError = $state("");
  const ROUTINE_CRONS: Record<string, string> = { "weekday-morning": "0 7 * * 1-5", daily: "0 9 * * *", hourly: "0 * * * *", "friday-evening": "0 17 * * 5" };
  /** With `message` (from the first-run strip): the words filled in, once, and no date at all; the date is the person's to pick, so nothing stands in for the day the sentence named. */
  function openRoutine(message?: string) {
    routineOpen = true; routineError = "";
    if (message !== undefined) {
      routineMessage = message; routineWhen = "once"; routineAt = "";
      show("schedule"); landOn("routines"); // the panel lives under Schedule
      return;
    }
    // Tomorrow at this hour, as a starting point for a one-off.
    const d = new Date(Date.now() + 86_400_000); d.setMinutes(0, 0, 0);
    routineAt = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}T${String(d.getHours()).padStart(2, "0")}:00`;
  }
  /** The one-off's moment: the field's wall clock read in the scheduler's zone. */
  const routineMoment = $derived.by(() => { const w = parseLocal(routineAt); return w ? instantIn(w, schedTz) : null; });
  async function makeRoutine() {
    if (routineBusy || !routineMessage.trim()) return;
    routineBusy = true; routineError = "";
    try {
      // A one-off is typed on the scheduler's clock, whichever zone this device is in.
      const when = routineWhen === "once" ? { at: (routineMoment ?? new Date(routineAt)).toISOString() } : routineWhen === "cron" ? { cron: routineCron.trim() } : { cron: ROUTINE_CRONS[routineWhen]! };
      await api.addRoutine({ agent: name, message: routineMessage.trim(), ...when });
      routineOpen = false; routineMessage = "";
      live.tick++;
    } catch (e) { routineError = errorText(e); } finally { routineBusy = false; }
  }
  async function routineAction(r: import("../lib/types").Routine, what: "pause" | "resume" | "delete") {
    try {
      if (what === "delete") await api.deleteRoutine(r.id); else await api.updateRoutine(r.id, { paused: what === "pause" });
      live.tick++;
    } catch (e) { announce(errorText(e)); }
  }
  // Paused: kept on the schedule, skipped until resumed; written into the Garufile like the rest.
  let pausing = $state(false);
  async function togglePause() {
    if (pausing || !a) return;
    pausing = true;
    try { await api.editAgent(a.name, { paused: !a.paused }); live.tick++; void refreshCore().catch(() => {}); }
    catch (e) { saveError = errorText(e); } finally { pausing = false; }
  }
  async function save() {
    if (saving || !a) return;
    saving = true; saveError = null;
    try {
      await api.editAgent(a.name, { cron: form.cron.trim() || null, maxRunsPerDay: form.runs.trim() ? Number(form.runs) : null, maxCostUsd: form.cap.trim() ? Number(form.cap) : null, memory: form.memory });
      editing = false;
      live.tick++;
      void refreshCore().catch(() => {});
    } catch (e) { saveError = errorText(e); } finally { saving = false; }
  }
  $effect(() => { live.tick; name; loadRuns(api.runs(name, { limit: RECENT + 1 }), (r) => (runs = r), (m) => (loadError = m)); });
  $effect(() => {
    live.tick; name;
    loadChat(api.chat(name), async (m) => {
      loadError = null;
      const first = messages === null;
      const grew = (messages?.length ?? 0) !== m.length;
      messages = m;
      // A new message scrolls into view; opening the page does not, so the page lands on the agent's name.
      // A new message pulls the pane down only for a reader who was at the bottom.
      if (grew && !first) { await tick(); if (!farUp) stick(); }
    }, (m) => (loadError = m));
  });

  async function send() {
    const text = note.trim();
    if (!a || !text || starting) return;
    starting = true; error = null;
    try {
      await api.send(name, text);
      note = "";
      live.tick++;
    } catch (e) { error = (e as Error).message; } finally { starting = false; }
  }
  function onKey(e: KeyboardEvent) {
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void send(); }
  }
  // While working or waiting, stream the current run's events into the live panel.
  const currentRunId = $derived(a?.inFlight?.runId ?? pending[0]?.runId ?? null);
  const loadLive = loader(); // newest answer wins: a slow older one can't shrink the timeline after a newer one grew it
  $effect(() => {
    live.tick;
    const id = currentRunId;
    if (!id) { liveEvents = null; return; }
    loadLive(api.run(name, id), (e) => (liveEvents = e), () => (liveEvents = null));
  });
  // Follow the run as it grows, unless the reader has scrolled up to study something.
  let seenLive = 0, seenPending = 0;
  $effect(() => {
    const n = liveEvents?.length ?? 0, p = pending.length;
    if (n <= seenLive && p <= seenPending) { seenLive = n; seenPending = p; return; }
    seenLive = n; seenPending = p;
    void tick().then(() => { if (!farUp || p > 0) toLatest(); });
  });
  const liveCost = $derived.by(() => {
    const last = [...(liveEvents ?? [])].reverse().find((e) => e.event.type === "model.turn" && e.event["totalCostUsd"] !== undefined);
    return (last?.event["totalCostUsd"] as number | undefined) ?? 0;
  });

  async function run() {
    if (!a) return;
    starting = true; error = null;
    try {
      const r = await api.startRun(name, note.trim() || undefined);
      note = "";
      live.tick++;
      void r; // the live panel on this page shows the run
    } catch (e) { error = (e as Error).message; } finally { starting = false; }
  }
</script>

<svelte:window onresize={() => { shortScreen = innerHeight < 700; sideways = isSideways(); fitPane(); revealTab(); }} onkeydown={(e) => { if (e.key === "Escape" && menuOpen) { e.preventDefault(); closeMenu(); } }} />

{#if !live.loaded}
  <Skeleton rows={3} h={80} />
{:else if !a}
  <Empty title={t("No agent called “{name}”", { name })} />
{:else}
  {@const canRun = a.configured && !live.demo && a.status !== "needs-setup"}
  {@const busyNow = a.status === "working" || a.status === "waiting"}
  <section class="profile">
    <!-- Header: who this is, how it is, what it does next; the actions at the right; details folded. -->
    <header class="rise relative flex items-start gap-3 sm:gap-4">
      <a class="land-flex tap -ml-2 w-9 flex-none justify-center text-[22px] leading-none text-mute hover:text-fg" href={href("agents")} aria-label={t("Agents")}>‹</a>
      <span class="flex-none max-sm:hidden"><Mark name={a.name} size={72} status={a.status} /></span>
      <span class="flex-none sm:hidden"><Mark name={a.name} size={40} status={a.status} /></span>
      <div class="min-w-0 flex-1">
        <div class="flex flex-wrap items-center gap-x-2 gap-y-1 sm:gap-x-3">
          <h1 class="text-[24px] font-extrabold leading-none tracking-tight sm:text-[32px]" style="color: {a.persona?.kind ? KIND_COLOR[a.persona.kind] : 'var(--color-fg)'}">{displayName(a.name)}</h1>
          {#if role}<span class="text-[13px] font-medium text-mute max-sm:hidden">{role}</span>{/if}
          <Status status={a.status === "scheduled" ? "sleeping" : a.status} />
          <span class="land-only min-w-0 truncate text-[13px] text-mute">{headLine}</span>
          <div class="relative ml-auto flex items-center gap-2">
            {#if canRun}<button class="btn flex-none !py-1.5 !text-[13px] max-sm:grid max-sm:h-11 max-sm:w-11 max-sm:place-items-center max-sm:!p-0" disabled={starting || busyNow || a.capped} onclick={run} aria-label={t("Run now")} title={t("Run the agent's standing job now; a message below goes along as a note")}><span class="inline-flex items-center gap-1"><Icon name="play" size={13} /><span class="max-sm:hidden"> {t("Run now")}</span></span></button>{/if}
            {#if a.configured && !live.demo}
              <button bind:this={menuButton} class="btn grid h-9 w-9 flex-none place-items-center !p-0 text-[18px] leading-none max-lg:h-11 max-lg:w-11" aria-haspopup="menu" aria-expanded={menuOpen} aria-label={t("More actions for {name}", { name: displayName(a.name) })} onclick={() => (menuOpen ? closeMenu() : openMenu())}>…</button>
            {/if}
          </div>
        </div>
        {#if a.description}<p class="short-hide mt-1 text-[14px] leading-snug text-fg-2 max-sm:line-clamp-1">{a.description}</p>{/if}
        <p class="headline mt-1 text-[13px] text-mute">{#if role}<span class="sm:hidden">{role}{" · "}</span>{/if}<span class="whitespace-nowrap">{headLine}</span></p>
        {#each a.signInExpiring ?? [] as s (s.server)}
          <p class="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] [overflow-wrap:anywhere]" style="color: var(--color-ask)"><span>{s.ended ? t("Its {server} sign-in ended {when}; Google ends one at 7 days.", { server: serviceName(s.server), when: humanTime(s.endsAt) }) : s.endsAt ? t("Its {server} sign-in ends {when}; Google ends one at 7 days.", { server: serviceName(s.server), when: until(s.endsAt) }) : t("Its {server} sign-in is {days} days old; Google ends it at 7.", { server: serviceName(s.server), days: s.days })}{#if isApp} {t("Sign in again on your computer.")}{/if}</span>{#if !isApp}<button type="button" class="btn py-0.5 text-[12.5px]" disabled={signingIn === s.server} aria-label={signingIn === s.server ? undefined : t("Sign in again to {server}", { server: serviceName(s.server) })} onclick={() => signIn(s.server)}>{signingIn === s.server ? t("Waiting for the other tab…") : t("Sign in again")}</button>{/if}</p>
        {/each}
        {#if signInError}<p class="mt-1 text-[13px]" style="color: var(--color-bad)">{signInError}</p>{/if}
        {#if pending.length}
          <button type="button" class="tap mt-1.5 inline-flex items-center gap-2 text-[13px] font-medium" style="color: var(--color-ask)" onclick={() => { show("talk"); void tick().then(() => toLatest()); }}><span class="dot" style="width: 7px; height: 7px; background: var(--color-ask)"></span>{pending.length === 1 ? t("1 decision is waiting for you") : t("{n} decisions are waiting for you", { n: pending.length })} ›</button>
        {/if}
        {#if a.configured}
          <details class="short-hide mt-1.5 text-[12.5px] text-mute">
            <summary class="tap inline-flex cursor-pointer items-center hover:text-fg">{t("Technical details")}</summary>
            <p class="mt-1 [overflow-wrap:anywhere]"><span class="mono">{a.model ?? ""}</span>{#if a.tools.length} · {t("tools: {list}", { list: a.tools.join(", ") })}{/if} · {t("{allow} allow · {ask} ask · {block} block", { allow: a.policy?.allow ?? 0, ask: a.policy?.ask ?? 0, block: a.policy?.block ?? 0 })}{#each crons as c (c)} · <span class="mono">{c}</span>{/each}</p>
          </details>
        {/if}
      </div>
    </header>
    <!-- The actions menu lives outside the header: the header's entrance animation makes it a paint layer, and anything
         hanging below it would be covered by the panels that follow. Out here, fixed, it sits above everything. -->
      {#if menuOpen}
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <div class="fixed inset-0 z-50" onclick={() => closeMenu(false)} onkeydown={() => {}}></div>
        <div class="menu" role="menu" style="top: {menuAt.top}px; right: {menuAt.right}px; max-height: calc(100dvh - {menuAt.top + 4}px); overflow-y: auto">
          <button role="menuitem" onclick={() => { closeMenu(false); show("settings"); startJob(); landOn("job-editor"); }}>{t("Change what it does")}</button>
          <button role="menuitem" onclick={() => { closeMenu(false); show("schedule"); startSchedule(); landOn("schedule-editor"); }}>{t("Change the schedule")}</button>
          <button role="menuitem" onclick={() => { closeMenu(false); show("settings"); startRules(); landOn("rules-editor"); }}>{t("Change the rules")}</button>
          <button role="menuitem" onclick={() => { closeMenu(false); show("settings"); tryOpen = true; landOn("try-call"); }}>{t("Try a call")}</button>
          {#if a.cron}<button role="menuitem" disabled={pausing} onclick={() => { closeMenu(false); void togglePause(); }}>{a.paused ? t("Resume the schedule") : t("Pause the schedule")}</button>{/if}
        </div>
      {/if}

    <!-- The views -->
    {#if a.configured}
      <!-- The strip itself is not a stop: the keyboard lands on the chosen view's tab, and the arrows move between them. -->
      <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
      <div bind:this={seg} class="seg" role="tablist" tabindex="-1" aria-label={t("Views of {name}", { name: displayName(a.name) })} onkeydown={onSegKey}>
        <button role="tab" aria-selected={view === "talk"} tabindex={view === "talk" ? 0 : -1} onclick={() => show("talk")}>{t("Conversation")}{#if pending.length}<span class="n ask">{pending.length}</span>{/if}</button>
        <button role="tab" aria-selected={view === "activity"} tabindex={view === "activity" ? 0 : -1} onclick={() => show("activity")}>{t("Activity")}{#if a.runs}<span class="n">{a.runs}</span>{/if}</button>
        <button role="tab" aria-selected={view === "memory"} tabindex={view === "memory" ? 0 : -1} onclick={() => show("memory")}>{t("Memory")}{#if a.memory && memory?.length}<span class="n">{memory.length}</span>{/if}</button>
        <button role="tab" aria-selected={view === "schedule"} tabindex={view === "schedule" ? 0 : -1} onclick={() => show("schedule")}>{t("Schedule")}</button>
        <button role="tab" aria-selected={view === "settings"} tabindex={view === "settings" ? 0 : -1} onclick={() => show("settings")}>{t("Settings")}{#if a.policy?.lint.length}<span class="n ask">{a.policy.lint.length}</span>{/if}</button>
      </div>
    {/if}

    <!-- Conversation: the thread, the live run, the asks, the composer. -->
    {#if view === "talk" || !a.configured}
      <div class="space-y-3" role="tabpanel">
        <FirstRun agent={a} {runs} onRun={run} onSignIn={(srv) => void signIn(srv)} {signingIn} onRoutine={(message) => openRoutine(message)} />
        <div class="thread relative">
        <div bind:this={pane} class="pane space-y-6 overflow-y-auto px-1" onscroll={onPaneScroll}>
        {#if messages === null}
          {#if loadError}<LoadError message={loadError} />{:else}<Skeleton rows={2} h={56} />{/if}
        {:else if messages.length === 0 && !currentRunId}
          <div class="rise rounded-xl border border-dashed hairline px-4 py-6 text-center text-[13.5px] text-fg-2">
            {#if a.configured}{t("Say hello to {name}, or tell it to run. Anything it does goes through its policy and shows up here.", { name: displayName(a.name) })}{:else}{t("This agent has no Garufile here, so it can't be messaged — only its history is available.")}{/if}
          </div>
        {:else}
          {#if messages.length > shownMsgs}
            <div class="text-center"><button class="btn !py-1.5 !text-[12.5px]" onclick={loadOlder}>{t("Load older ({n} more)", { n: messages.length - shownMsgs })}</button></div>
          {/if}
          <Thread agent={a.name} messages={visible} />
        {/if}

        {#if currentRunId && liveEvents}
          <div class="panel-raised rise p-4" style="border-color: color-mix(in oklab, var(--color-ask) 30%, var(--color-line-2))">
            <div class="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2">
              <span class="dot pulse" style="background: var(--color-ask)"></span>
              <span class="text-[14px] font-medium" role="status">{a.status === "waiting" ? t("Paused for you") : t("Working")}</span>
              {#if a.inFlight}<span class="text-[12px] text-mute">{a.maxTurns ? t("turn {turn} of {max}", { turn: a.inFlight.turn, max: a.maxTurns }) : t("turn {turn}", { turn: a.inFlight.turn })}</span>{/if}
              <div class="ml-auto"><Budget spent={liveCost} cap={a.budget?.maxCostUsd ?? null} free={a.budget?.free ?? false} /></div>
            </div>
            <Timeline events={liveEvents} compact />
          </div>
        {/if}

        {#each pending as r (r.id)}<div class="askcard"><ReviewCard req={r} /></div>{/each}
        <div bind:this={bottom}></div>
        </div>
        {#if farUp}<button class="btn absolute bottom-3 right-3 z-10 !rounded-full !py-2 !text-[12.5px] shadow-lg" onmousedown={(e) => e.preventDefault()} onclick={toEnd}>{t("Jump to latest")} ↓</button>{/if}
        </div>

        {#if a.configured && pending.length === 0 && a.status === "needs-setup"}
          <div class="panel-raised rise space-y-2 p-4 text-[13.5px] text-fg-2" style="border-color: color-mix(in oklab, var(--color-ask) 35%, var(--color-line-2))">
            {#if isApp}
              <div class="font-medium text-fg">{t("{name} needs setup on your computer", { name: displayName(a.name) })}</div>
              <div>{setupLine}</div>
            {:else}
              <div class="font-medium text-fg">{t("{name} can't run yet", { name: displayName(a.name) })}</div>
              {#if a.needs.length}<div>{#each parts("Add {keys} to {file}, then {command}.", { keys: a.needs.join(", "), file: ".env", command: "npm run garu -- service restart" }) as p}{#if p.name === "keys"}<span class="mono text-fg">{p.text}</span>{:else if p.name}<span class="mono">{p.text}</span>{:else}{p.text}{/if}{/each}</div>{/if}
              {#each a.signIn as srv}<div class="flex flex-wrap items-center gap-2">{#each parts("Sign in to {server} once.", { server: serviceName(srv) }) as p}{#if p.name}<span class="mono text-fg">{p.text}</span>{:else}{p.text}{/if}{/each}<button type="button" class="btn py-0.5 text-[12.5px]" disabled={signingIn === srv} aria-label={signingIn === srv ? undefined : t("Sign in to {server}", { server: serviceName(srv) })} onclick={() => signIn(srv)}>{signingIn === srv ? t("Waiting for the other tab…") : t("Sign in")}</button></div>{/each}
              {#if signInError}<div style="color: var(--color-bad)">{signInError}</div>{/if}
            {/if}
          </div>
        {:else if a.configured && pending.length === 0}
          <div bind:this={composer} class="panel-raised rise p-2">
            {#if !note.trim() && !busyNow && !live.demo}
              <div class="chips mb-2 flex flex-wrap gap-1.5">{#each chips as c (c)}<button class="tap rounded-full border hairline px-3 py-1 text-[12.5px] text-fg-2 hover:text-fg" onclick={() => { note = c; box?.focus(); }}>{c}</button>{/each}</div>
            {/if}
            <div class="flex items-end gap-2">
              <textarea bind:this={box} class="field min-h-[42px] flex-1 resize-none overflow-y-auto" rows="1" placeholder={busyNow ? (a.status === "working" ? t("{name} is working…", { name: displayName(a.name) }) : t("Waiting for your decision above")) : hasKeyboard ? t("Message {name}  ({key}↵)", { name: displayName(a.name), key: modKey }) : t("Message {name}", { name: displayName(a.name) })} aria-label={t("Message {name}", { name: displayName(a.name) })} bind:value={note} onkeydown={onKey} onfocus={() => (typing = true)} onblur={leaveBox} disabled={live.demo}></textarea>
              <button class="btn btn-primary grid h-11 w-11 flex-none place-items-center rounded-full p-0" disabled={starting || !note.trim() || busyNow || a.capped} onmousedown={(e) => e.preventDefault()} onclick={send} aria-label={t("Send")}><Icon name="send" size={18} /></button>
            </div>
            {#if error}<p class="mt-1.5 px-1 text-[12.5px]" role="alert" style="color: var(--color-bad)">{error}</p>{/if}
          </div>
        {/if}
      </div>
    {/if}

    <!-- Activity: the runs, one row each; the whole history on the Runs page. -->
    {#if view === "activity" && a.configured}
      <div role="tabpanel">
        <div class="mb-2 flex items-center justify-between">
          <h2 class="label">{t("Runs")}</h2>
          {#if a.runs > ACTIVITY}<a href="{href('runs')}?agent={encodeURIComponent(a.name)}" class="tap text-[12.5px] text-mute hover:text-fg">{t("View all {n} runs", { n: a.runs })} ›</a>{/if}
        </div>
        {#if (moreRuns ?? runs) === null}
          {#if loadError}<LoadError message={loadError} />{:else}<Skeleton rows={3} h={48} />{/if}
        {:else if (moreRuns ?? runs ?? []).length === 0}
          <div class="text-[13px] text-mute">{t("No runs yet.")}</div>
        {:else}
          <div class="panel divide-y divide-line">
            {#each (moreRuns ?? runs ?? []) as r (r.runId)}
              <a href={href("run", r.agent, r.runId)} class="card-hover flex flex-wrap items-center gap-x-4 gap-y-1 px-3 py-2.5 first:rounded-t-xl last:rounded-b-xl">
                <Status status={runStatus(r)} blocked={r.status === "running" ? 0 : r.toolCalls.block} />
                <span class="text-[12.5px] text-fg-2">{humanTime(r.startedAt)}</span>
                <span class="text-[12px] text-mute">{triggerLabel(r.trigger)}</span>
                <span class="min-w-0 flex-1 truncate text-[13px] text-fg-2">{plainTimes(runLine(r))}</span>
                <span class="hidden text-[12px] text-mute sm:inline">{usd(r.costUsd, r.priced)}{r.endedAt ? ` · ${duration(r.startedAt, r.endedAt, r.parkedMs)}` : ""}</span>
                {#if r.toolCalls.ask || r.blocked?.length}
                  <span class="basis-full text-[12px] text-mute">{[r.toolCalls.ask ? (r.toolCalls.ask === 1 ? t("asked you once") : t("asked you {n} times", { n: r.toolCalls.ask })) : "", r.blocked?.length ? t("blocked: {list}", { list: r.blocked.join(", ") }) : ""].filter(Boolean).join(" · ")}</span>
                {/if}
              </a>
            {/each}
          </div>
        {/if}
      </div>
    {/if}

    <!-- Memory: the notebook, and what you told it. -->
    {#if view === "memory" && a.configured}
      <div role="tabpanel">
        {#if !a.memory}
          <div class="rise rounded-xl border border-dashed hairline px-4 py-6 text-center text-[13.5px] text-fg-2">{t("{name} keeps no notebook. Turn one on under Settings → Limits and it will remember what it learns between runs.", { name: displayName(a.name) })}</div>
        {:else}
          <div class="mb-2 flex items-center justify-between">
            <h2 class="label">{t("What it remembers")}</h2>
            {#if memory}<span class="text-[11.5px] text-mute">{memory.length === 1 ? t("1 note") : t("{n} notes", { n: memory.length })}</span>{/if}
          </div>
          {#if memory === null}
            <Skeleton rows={2} h={32} />
          {:else}
            <div class="panel divide-y divide-line">
              {#if memory.length === 0}<p class="px-3 py-2.5 text-[13px] text-mute">{t("Nothing yet. {name} writes a note here when it learns something worth keeping for later runs; you can add one too.", { name: displayName(a.name) })}</p>{/if}
              {#each memory as n (n.text)}
                <div class="group flex items-start gap-3 px-3 py-2.5 text-[13.5px]">
                  <span class="min-w-0 flex-1 [overflow-wrap:anywhere]">{n.text}</span>
                  {#if n.at}<span class="flex-none pt-px text-[12px] text-mute">{dayLabel(n.at + "T12:00:00")}</span>{/if}
                  {#if !live.demo}<button class="tap -my-1 min-w-11 flex-none justify-center px-3 text-mute hover:text-fg sm:opacity-0 sm:group-hover:opacity-100 sm:focus:opacity-100" onclick={() => forget(n.text)} aria-label={t("Forget this note: {note}", { note: n.text })} title={t("Forget this note: {note}", { note: n.text })}>×</button>{/if}
                </div>
              {/each}
              {#if !live.demo}
                <form class="flex gap-2 px-3 py-2" onsubmit={(e) => { e.preventDefault(); void remember(); }}>
                  <input class="field flex-1 !min-h-[36px] !py-1.5 !text-[13px]" placeholder={t("A note {name} should keep in mind", { name: displayName(a.name) })} aria-label={t("A note {name} should keep in mind", { name: displayName(a.name) })} bind:value={newNote} maxlength="240" />
                  <button class="btn py-1 text-[12.5px]" disabled={!newNote.trim() || memoryBusy}>{t("Remember")}</button>
                </form>
              {/if}
            </div>
            {#if memoryError}<p class="mt-1 text-[12.5px]" style="color: var(--color-bad)">{memoryError}</p>{/if}
            {#if told.length}
              <h3 class="label mb-2 mt-5">{t("What you told it")}</h3>
              <ul class="space-y-1.5">
                {#each told as n (n.at + n.note)}
                  <li class="flex items-start gap-3 text-[13px]">
                    <span class="min-w-0 flex-1 text-fg-2 [overflow-wrap:anywhere]">{#if n.edited?.length}{t("you changed the {fields} of {tool} before approving", { fields: n.edited.join(", "), tool: n.tool })}{#if n.note} <span class="italic">“{n.note}”</span>{/if}{:else}<span class="italic">“{n.note}”</span>{/if}</span>
                    <span class="flex-none text-[12px] text-mute">{n.approved ? t("approved") : t("declined")} · {humanTime(n.at)}</span>
                    {#if n.note && memory && !live.demo && !memory.some((m) => m.text === n.note)}<button class="tap flex-none text-[12px] text-mute hover:text-fg" disabled={memoryBusy} onclick={() => keep(n.note)}>{t("Keep as a note")}</button>{/if}
                  </li>
                {/each}
              </ul>
            {/if}
          {/if}
        {/if}
      </div>
    {/if}

    <!-- Schedule: in words, with the next two times; cron under Advanced; routines beside it. -->
    {#if view === "schedule" && a.configured}
      <div class="space-y-4" role="tabpanel">
        <div class="panel rise p-4" id="schedule-editor">
          <h3 class="label mb-2">{t("Schedule")}</h3>
          {#if !schedOpen}
            <p class="text-[15px] text-fg">{crons.length ? inZone(scheduleWords) : t("Only when asked")}{#if a.paused} · <span style="color: var(--color-ask)">{t("paused")}</span>{/if}</p>
            {#if crons.length && currentFires.length && live.up && !a.paused}<p class="mt-1 text-[13px] text-mute">{currentFires[1] ? t("Next: {first}, then {second} ({tz}).", { first: fire(currentFires[0]!), second: fire(currentFires[1]), tz }) : t("Next: {first} ({tz}).", { first: fire(currentFires[0]!), tz })}</p>{/if}
            {#if crons.length && !live.up}<p class="mt-1 text-[13px]" style="color: var(--color-ask)">{t("Schedules are off right now, so this one waits.")}</p>{/if}
            {#if !live.demo}
              <div class="mt-3 flex flex-wrap gap-2">
                <button class="btn !py-1.5 !text-[13px]" onclick={startSchedule}>{t("Change the schedule")}</button>
                {#if a.cron}<button class="btn !py-1.5 !text-[13px]" disabled={pausing} onclick={togglePause}>{a.paused ? t("Resume the schedule") : t("Pause the schedule")}</button>{/if}
              </div>
            {/if}
          {:else}
            <fieldset class="space-y-1.5">
              <legend class="sr-only">{t("When should {name} run?", { name: displayName(a.name) })}</legend>
              {#each PRESETS as p (p.id)}
                {@const fires = p.cron ? nextFires(p.cron, 2, new Date(), schedTz) : []}
                <label class="flex cursor-pointer items-start gap-3 rounded-lg border hairline px-3 py-2.5 text-[13.5px]" class:bg-panel-3={presetOf(form.cron) === p.id}>
                  <input type="radio" name="preset" class="mt-1" checked={presetOf(form.cron) === p.id} onchange={() => { form.cron = p.cron; cronAdvanced = false; }} />
                  <span class="min-w-0 flex-1"><span class="block font-medium text-fg">{p.id === "manual" && crons.length > 1 ? t("Remove this schedule") : inZone(p.words())}</span>{#if fires.length}<span class="block text-[12.5px] text-mute">{fires[1] ? t("{first}, then {second}", { first: fire(fires[0]!), second: fire(fires[1]) }) : fire(fires[0]!)}</span>{:else if p.id === "manual" && crons.length > 1}<span class="block text-[12.5px] text-mute">{t("{name} still runs {others}", { name: displayName(a.name), others })}</span>{/if}</span>
                </label>
              {/each}
              {#if presetOf(form.cron) === "custom"}
                <label class="flex cursor-pointer items-start gap-3 rounded-lg border hairline bg-panel-3 px-3 py-2.5 text-[13.5px]">
                  <input type="radio" name="preset" class="mt-1" checked />
                  <span class="min-w-0 flex-1"><span class="block font-medium text-fg">{t("As written: {words}", { words: inZone(cronLabel(form.cron)) })}</span>{#if previewFires.length}<span class="block text-[12.5px] text-mute">{previewFires[1] ? t("{first}, then {second}", { first: fire(previewFires[0]!), second: fire(previewFires[1]) }) : fire(previewFires[0]!)}</span>{/if}</span>
                </label>
              {/if}
            </fieldset>
            <details class="mt-3 text-[13px]" open={cronAdvanced} ontoggle={(e) => (cronAdvanced = (e.currentTarget as HTMLDetailsElement).open)}>
              <summary class="tap cursor-pointer text-mute hover:text-fg">{t("Advanced")}</summary>
              <label class="mt-2 block"><span class="text-mute">{t("Cron (minute hour day month weekday); empty = only when asked")}</span><input class="field mono mt-1 w-full" bind:value={form.cron} placeholder="0 8 * * 1-5" spellcheck="false" aria-invalid={Boolean(form.cron.trim() && cronProblem(form.cron.trim()))} />{#if form.cron.trim() && cronProblem(form.cron.trim())}<span class="mt-1 block text-[12px]" style="color: var(--color-bad)">{cronProblem(form.cron.trim())}</span>{/if}</label>
              <p class="mt-1 text-[12px] text-mute">{away ? t("The schedule is written in {zone} time, where Garu runs; the next runs are shown in your time ({tz}).", { zone, tz }) : t("Times follow this computer's clock ({tz}).", { tz })}</p>
            </details>
            {#if crons.length > 1}<p class="mt-3 text-[13px]" style="color: var(--color-ask)">{t("This changes the first of its {n} schedules, {words}. The rest stay as written: {others}.", { n: crons.length, words: inZone(lc(cronLabel(crons[0]!))), others })}</p>{/if}
            <p class="mt-3 text-[13px] text-fg-2">
              {#if plan.kind === "same"}{t("Nothing changes.")}
              {:else if plan.kind === "manual"}{t("The schedule stops; {name} runs only when you ask. Routines keep their own times.", { name: displayName(a.name) })}
              {:else if plan.kind === "remove"}{plan.next && promiseNext ? t("The {words} schedule goes; {name} still runs {others}, next {next}. Routines keep their own times.", { words: inZone(lc(cronLabel(crons[0]!))), name: displayName(a.name), others, next: fireYours(plan.next) }) : t("The {words} schedule goes; {name} still runs {others}. Routines keep their own times.", { words: inZone(lc(cronLabel(crons[0]!))), name: displayName(a.name), others })}
              {:else if plan.kind === "replace" && plan.keep.length}{plan.next && promiseNext ? t("From now on {name} runs {words} and still {others}; the next run is {next}. Routines keep their own times.", { name: displayName(a.name), words: inZone(lc(cronLabel(plan.cron))), others, next: fireYours(plan.next) }) : t("From now on {name} runs {words} and still {others}. Routines keep their own times.", { name: displayName(a.name), words: inZone(lc(cronLabel(plan.cron))), others })}
              {:else if plan.kind === "replace"}{plan.next && promiseNext ? t("From now on {name} runs {words}; the next run is {next}. Routines keep their own times.", { name: displayName(a.name), words: inZone(lc(cronLabel(plan.cron))), next: fireYours(plan.next) }) : t("From now on {name} runs {words}. Routines keep their own times.", { name: displayName(a.name), words: inZone(lc(cronLabel(plan.cron))) })}{/if}
            </p>
            {#if saveError}<p class="mt-2 text-[12.5px]" style="color: var(--color-bad)">{saveError}</p>{/if}
            <div class="mt-3 flex gap-2">
              <button class="btn btn-primary" disabled={saving || !formOk} onclick={async () => { await save(); if (!saveError) schedOpen = false; }}>{t("Save schedule")}</button>
              <button class="btn" disabled={saving} onclick={() => (schedOpen = false)}>{t("Cancel")}</button>
            </div>
          {/if}
        </div>

        {#if routines.length || routineOpen || !live.demo}
          <div class="panel rise p-4" id="routines">
            <h3 class="label mb-1">{t("Routines")}</h3>
            <p class="mb-3 text-[12.5px] text-mute">{t("Something to tell {name} at a time you pick, once or on a schedule, without touching its file.", { name: displayName(a.name) })}</p>
            {#if routines.length && !routinesUp}<p class="mb-3 text-[12.5px]" style="color: var(--color-ask)">{t("Routines run when the schedules run on your computer; right now they are off.")}</p>{/if}
            <div class="space-y-2">
              {#each routines as r (r.id)}
                <div class="rounded-lg border hairline px-3 py-2 text-[13px]" class:opacity-60={r.paused || r.missed}>
                  <p class="[overflow-wrap:anywhere]">{r.message}</p>
                  <p class="mt-1 text-[12px] text-mute">
                    {r.cron ? cronLabel(r.cron) : t("once, {time}", { time: humanTime(r.at) })}
                    {#if r.missed} · <span style="color: var(--color-bad)">{t("missed: its time passed while the schedules were off")}</span>
                    {:else if r.paused} · {t("paused")}
                    {:else if r.nextAt && routinesUp} · {t("next {until}", { until: until(r.nextAt) })}{/if}
                    {#if r.lastRunAt && r.lastRunId} · <a class="hover:text-fg" href={href("run", r.agent, r.lastRunId)}>{t("last ran {time}", { time: humanTime(r.lastRunAt) })}</a>{/if}
                  </p>
                  {#if !live.demo}
                    <div class="mt-1.5 flex flex-wrap gap-x-4 gap-y-1">
                      {#if r.cron}<button class="tap text-[12px] text-mute hover:text-fg" onclick={() => void routineAction(r, r.paused ? "resume" : "pause")}>{r.paused ? t("Resume") : t("Pause")}</button>{/if}
                      <button class="tap text-[12px] text-mute hover:text-fg" onclick={() => void routineAction(r, "delete")}>{t("Delete")}</button>
                    </div>
                  {/if}
                </div>
              {/each}
              {#if !routines.length && !routineOpen}<p class="text-[13px] text-mute">{t("None yet.")}</p>{/if}
            </div>
            {#if routineOpen}
              <form class="mt-3 space-y-3" onsubmit={(e) => { e.preventDefault(); void makeRoutine(); }}>
                <label class="block text-[13px]"><span class="text-mute">{t("What should {name} be told?", { name: displayName(a.name) })}</span><textarea class="field mt-1 min-h-[72px] w-full" bind:value={routineMessage} placeholder={t("In your words, like a message to it.")}></textarea></label>
                <div class="grid gap-3 sm:grid-cols-2">
                  <label class="block text-[13px]"><span class="text-mute">{t("When?")}</span>
                    <select class="field mt-1 w-full" bind:value={routineWhen}>
                      <option value="once">{t("once, at a time I pick")}</option>
                      <option value="weekday-morning">{t("every weekday at 7:00")}</option>
                      <option value="daily">{t("every day at 9:00")}</option>
                      <option value="hourly">{t("every hour")}</option>
                      <option value="friday-evening">{t("every Friday at 17:00")}</option>
                      <option value="cron">{t("a cron expression I'll type")}</option>
                    </select>
                  </label>
                  {#if routineWhen === "once"}
                    <label class="block text-[13px]"><span class="text-mute">{away ? t("At ({zone} time)", { zone }) : t("At")}</span><input class="field mt-1 w-full" type="datetime-local" bind:value={routineAt} />
                      {#if routineMoment}<span class="mt-1 block text-[12px] text-mute">{momentWords(routineMoment, schedTz)}{away ? ` · ${t("{local} where you are", { local: momentWords(routineMoment, tz) })}` : ""}</span>{/if}</label>
                  {:else if routineWhen === "cron"}
                    <label class="block text-[13px]"><span class="text-mute">{t("Cron (minute hour day month weekday)")}</span><input class="field mono mt-1 w-full" bind:value={routineCron} spellcheck="false" aria-invalid={Boolean(cronProblem(routineCron.trim()))} />{#if cronProblem(routineCron.trim())}<span class="mt-1 block text-[12px]" style="color: var(--color-bad)">{cronProblem(routineCron.trim())}</span>{/if}</label>
                  {/if}
                </div>
                {#if routineError}<p class="text-[12.5px]" style="color: var(--color-bad)">{routineError}</p>{/if}
                <div class="flex gap-2">
                  <button type="submit" class="btn btn-primary" disabled={routineBusy || !routineMessage.trim() || (routineWhen === "once" && !routineAt) || (routineWhen === "cron" && Boolean(cronProblem(routineCron.trim())))}>{routineBusy ? t("Making…") : t("Make the routine")}</button>
                  <button type="button" class="btn" disabled={routineBusy} onclick={() => (routineOpen = false)}>{t("Cancel")}</button>
                </div>
                <p class="text-[12px] text-mute">{t("It runs through {name}'s rules like any run, with the same caps; a one-off goes away once it ran.", { name: displayName(a.name) })}</p>
              </form>
            {:else if !live.demo}
              <button class="btn mt-3 !py-1.5 !text-[13px]" onclick={() => openRoutine()}>{t("New routine")}</button>
            {/if}
          </div>
        {/if}
      </div>
    {/if}

    <!-- Settings: the job, the limits, the rules, and a separate place for retiring. -->
    {#if view === "settings" && a.configured}
      {@const total = (a.policy?.allow ?? 0) + (a.policy?.ask ?? 0) + (a.policy?.block ?? 0) || 1}
      {@const [provider, modelName] = (a.model ?? "").includes("/") ? (a.model as string).split("/", 2) as [string, string] : ["", a.model ?? ""]}
      {@const policyText = t("{allow} allow · {ask} ask · {block} block", { allow: a.policy?.allow ?? "", ask: a.policy?.ask ?? "", block: a.policy?.block ?? "" })}
      {@const lintCount = a.policy?.lint.length ?? 0}
      <div class="space-y-4" role="tabpanel">
        <div class="facts rise">
          <div class="fact"><div class="k">{t("Model")}</div><div class="v" title={a.model ?? ""}>{modelName}{#if provider}<span class="text-mute">&nbsp;· {provider}</span>{/if}</div></div>
          <div class="fact"><div class="k">{t("Tools")}</div><div class="v" title={a.tools.join(", ")}>{a.tools.length ? a.tools.join(" · ") : t("none")}</div></div>
          <div class="fact">
            <div class="k">{t("Policy")}</div>
            <div class="v flex items-center gap-2">
              <span class="policybar w-16 flex-none" title={policyText}>
                <span style="width: {((a.policy?.allow ?? 0) / total) * 100}%; background: var(--color-ok)"></span>
                <span style="width: {((a.policy?.ask ?? 0) / total) * 100}%; background: var(--color-ask)"></span>
                <span style="width: {((a.policy?.block ?? 0) / total) * 100}%; background: var(--color-bad)"></span>
              </span>
              <span class="text-[11.5px] leading-tight text-mute">{policyText}</span>
              {#if lintCount}<span class="block text-[11.5px]" style="color: var(--color-ask)">{lintCount === 1 ? t("1 rule never wins") : t("{n} rules never win", { n: lintCount })}</span>{/if}
            </div>
          </div>
          <div class="fact"><div class="k">{t("Limits")}</div><div class="v">{a.budget?.maxCostUsd ? t("{cost} per run", { cost: usd(a.budget.maxCostUsd) }) : a.budget?.free ? t("free model") : t("no cap")}{#if a.budget?.maxRunsPerDay}<span class="text-mute">&nbsp;· {a.budget.maxRunsPerDay === 1 ? t("1 run a day") : t("{n} runs a day", { n: a.budget.maxRunsPerDay })}</span>{/if}{#if a.maxTurns}<span class="text-mute">&nbsp;· {t("{n} turns", { n: a.maxTurns })}</span>{/if}<span class="text-mute">&nbsp;· {a.sandbox ? t("sandboxed, net {network}", { network: a.sandbox.network }) : t("no sandbox")}</span></div></div>
          <div class="fact"><div class="k">{t("History")}</div><div class="v">{a.runs === 1 ? t("1 run") : t("{n} runs", { n: a.runs })}{#if a.runsToday}<span class="text-mute">&nbsp;· {t("{n} today", { n: a.runsToday })}</span>{/if}</div></div>
        </div>

        <!-- What it does -->
        <div class="panel rise p-4" id="job-editor">
          <h3 class="label mb-2">{t("What {name} does", { name: displayName(a.name) })}</h3>
          {#if editingJob}
            <label class="block text-[13px]"><span class="text-mute">{t("In one line")}</span><input class="field mt-1 w-full" bind:value={job.description} /></label>
            <label class="mt-3 block text-[13px]"><span class="text-mute">{t("The prompt, as the model reads it")}</span><textarea class="field mono mt-1 min-h-[260px] w-full !text-[12.5px] leading-relaxed" bind:value={job.prompt} spellcheck="false"></textarea></label>
            {#if jobError}<p class="mt-2 text-[12.5px]" style="color: var(--color-bad)">{jobError}</p>{/if}
            <div class="mt-3 flex gap-2">
              <button class="btn btn-primary" disabled={savingJob || !job.prompt.trim()} onclick={saveJob}>{t("Save to the Garufile")}</button>
              <button class="btn" disabled={savingJob} onclick={() => (editingJob = false)}>{t("Cancel")}</button>
            </div>
            <p class="mt-2 text-[12px] text-mute">{t("The file keeps your comments. The next run reads the new prompt.")}</p>
          {:else}
            <p class="text-[13.5px] text-fg-2">{a.description || t("No description yet.")}</p>
            {#if a.prompt}<details class="mt-2 text-[12.5px] text-mute"><summary class="tap cursor-pointer hover:text-fg">{t("The prompt, as the model reads it")}</summary><pre class="mono mt-2 whitespace-pre-wrap text-[12px] leading-relaxed text-fg-2">{a.prompt}</pre></details>{/if}
            {#if !live.demo}<button class="btn mt-3 !py-1.5 !text-[13px]" onclick={startJob}>{t("Change what it does")}</button>{/if}
            {#if jobError}<p class="mt-2 text-[12.5px]" style="color: var(--color-bad)">{jobError}</p>{/if}
          {/if}
        </div>

        <!-- Limits -->
        {#if !live.demo}
          <div class="panel rise p-4" id="limits-editor">
            <h3 class="label mb-2">{t("Limits")}</h3>
            {#if editing && !schedOpen}
              <div class="grid gap-3 sm:grid-cols-2">
                <label class="block text-[13px]"><span class="text-mute">{t("Runs a day at most (empty = no cap)")}</span><input class="field mt-1 w-full" inputmode="numeric" bind:value={form.runs} aria-invalid={!wholeNumber(form.runs)} />{#if !wholeNumber(form.runs)}<span class="mt-1 block text-[12px]" style="color: var(--color-bad)">{t("A whole number, or empty.")}</span>{/if}</label>
                <label class="block text-[13px]"><span class="text-mute">{t("Cap per run, in dollars (empty = no cap)")}</span><input class="field mt-1 w-full" inputmode="decimal" bind:value={form.cap} aria-invalid={!money(form.cap)} />{#if !money(form.cap)}<span class="mt-1 block text-[12px]" style="color: var(--color-bad)">{t("A dollar amount, like 0.05, or empty.")}</span>{/if}</label>
                <label class="flex items-center gap-3 text-[13px] sm:mt-6"><input type="checkbox" class="toggle" bind:checked={form.memory} /><span>{t("Keeps a notebook between runs")}</span></label>
              </div>
              {#if saveError}<p class="mt-2 text-[12.5px]" style="color: var(--color-bad)">{saveError}</p>{/if}
              <div class="mt-3 flex gap-2">
                <button class="btn btn-primary" disabled={saving || !formOk} onclick={save}>{t("Save limits")}</button>
                <button class="btn" disabled={saving} onclick={() => (editing = false)}>{t("Cancel")}</button>
              </div>
              <p class="mt-2 text-[12px] text-mute">{t("The file keeps your comments. A notebook needs its garu.remember and garu.forget rules in the policy to be used.")}</p>
            {:else}
              <p class="text-[13.5px] text-fg-2">{a.budget?.maxCostUsd ? t("{cost} per run", { cost: usd(a.budget.maxCostUsd) }) : t("no cap per run")} · {a.budget?.maxRunsPerDay ? (a.budget.maxRunsPerDay === 1 ? t("1 run a day") : t("{n} runs a day", { n: a.budget.maxRunsPerDay })) : t("no cap on runs a day")} · {a.memory ? t("keeps a notebook") : t("no notebook")}</p>
              <button class="btn mt-3 !py-1.5 !text-[13px]" onclick={startEdit}>{t("Change the limits")}</button>
            {/if}
          </div>
        {/if}

        <!-- Rules -->
        <div class="panel rise p-4" id="rules-editor">
          <h3 class="label mb-2">{t("{name}'s rules", { name: displayName(a.name) })}</h3>
          {#if words}<p class="text-[13px] leading-relaxed text-fg-2 [overflow-wrap:anywhere]">{#each words as w, i (i)}{#if i}<span class="text-mute"> · </span>{/if}{w}{/each}</p>{/if}
          {#if !editingRules && !live.demo}
            <div class="mt-3 flex flex-wrap gap-2">
              <button class="btn !py-1.5 !text-[13px]" onclick={startRules}>{t("Change the rules")}</button>
              <button class="btn !py-1.5 !text-[13px]" onclick={() => (tryOpen = !tryOpen)}>{t("Try a call")}</button>
            </div>
          {/if}
          {#if editingRules}
            <div class="mt-3">
              <p class="mb-3 text-[12.5px] text-mute">{t("The first rule that matches a call wins. A call no rule matches asks you.")}</p>
              <div class="space-y-2">
                {#each rules as r, i (r.index ?? `new-${i}`)}
                  <div class="flex flex-wrap items-center gap-2 rounded-lg border hairline px-3 py-2 text-[13px]">
                    <span class="w-5 text-right text-mute tabular-nums">{i + 1}</span>
                    <input class="field mono min-w-0 flex-1 !min-h-[34px] !py-1 !text-[12.5px]" bind:value={r.tool} aria-label={t("Tool of rule {n}", { n: i + 1 })} />
                    <select class="field !min-h-[34px] !w-auto !py-1 !text-[13px]" bind:value={r.action} aria-label={t("Action for rule {n}, {tool}", { n: i + 1, tool: r.tool || "*" })}>
                      <option value="allow">{t("allow")}</option><option value="ask">{t("ask")}</option><option value="block">{t("block")}</option>
                    </select>
                    <button class="tap text-mute hover:text-fg" aria-label={t("Drop rule {n}, {tool}", { n: i + 1, tool: r.tool || "*" })} title={t("Drop this rule")} onclick={() => { if (r.index !== null) removed = [...removed, r.index]; rules = rules.filter((_, k) => k !== i); }}>×</button>
                    <span class="basis-full text-[12px] text-fg-2">{r.action === "allow" ? t("{tool} goes through on its own.", { tool: r.tool || "*" }) : r.action === "ask" ? t("{tool} waits for you in the Inbox.", { tool: r.tool || "*" }) : t("{tool} is refused.", { tool: r.tool || "*" })}</span>
                    {#if r.when}<span class="basis-full text-[12px] text-mute">{t("only when {condition}", { condition: whenText(r.when) })}</span>{/if}
                    {#if r.index !== null}{@const l = a.policy?.lint.find((x) => x.index === r.index)}{#if l?.by !== undefined}<span class="basis-full text-[12px]" style="color: var(--color-ask)">{t("Never wins: rule {n} ({tool}) above it matches first.", { n: l.by + 1, tool: a.policy?.list[l.by]?.tool ?? "" })}</span>{:else if l?.server}<span class="basis-full text-[12px]" style="color: var(--color-ask)">{t("No tool server called {server} in this Garufile, so it never matches.", { server: l.server })}</span>{/if}{/if}
                    <input class="field basis-full !min-h-[34px] !py-1 !text-[12.5px]" bind:value={r.reason} placeholder={t("reason, shown on the ask (optional)")} aria-label={t("Reason for rule {n}, {tool}", { n: i + 1, tool: r.tool || "*" })} />
                  </div>
                {/each}
              </div>
              <button class="btn mt-2 py-1 text-[13px]" onclick={() => { const at = rules.length && rules[rules.length - 1]!.tool.trim() === "*" ? rules.length - 1 : rules.length; rules = [...rules.slice(0, at), { tool: "", action: "ask", reason: "", index: null }, ...rules.slice(at)]; }}>{t("Add a rule")}</button>
              {#if rulesError}<p class="mt-2 text-[12.5px]" style="color: var(--color-bad)">{rulesError}</p>{/if}
              {#if rulesTryNow}
                {@const rt = rulesTryNow}
                <div class="mt-3 rounded-lg border hairline p-3 text-[13px]">
                  {#if !rt.calls}
                    <p class="text-fg-2">{t("No calls in {runs} runs, so there is nothing to compare.", { runs: rt.runs })}</p>
                  {:else if !rt.changed}
                    <p class="text-fg-2">{t("Across {runs} runs and {calls} calls, these rules would do the same with every one.", { runs: rt.runs, calls: rt.calls })}</p>
                  {:else}
                    <p class="mb-1.5 text-fg-2">{rt.changed === 1 ? t("Across {runs} runs and {calls} calls, 1 would go another way with these rules:", { runs: rt.runs, calls: rt.calls }) : t("Across {runs} runs and {calls} calls, {k} would go another way with these rules:", { runs: rt.runs, calls: rt.calls, k: rt.changed })}</p>
                    <ul class="list-disc space-y-1 pl-5 text-fg-2">
                      {#each rt.examples as x, i (`${x.runId}-${i}`)}
                        <li><span class="mono text-[12.5px]">{x.tool}</span>: {actionWord(x.was)}, {wouldWord(x.now.action)} <span class="text-mute">({x.now.ruleIndex >= 0 ? t("rule {n} ({tool})", { n: x.now.ruleIndex + 1, tool: x.now.matched }) : t("no rule matches")})</span> · <a class="text-mute hover:text-fg" href={href("run", a.name, x.runId)}>{humanTime(x.startedAt)}</a></li>
                      {/each}
                    </ul>
                    {#if rt.changed > rt.examples.length}<p class="mt-1 text-[12px] text-mute">{t("and {n} more", { n: rt.changed - rt.examples.length })}</p>{/if}
                  {/if}
                </div>
              {:else if rulesTry && !rulesError}
                <p class="mt-3 text-[12.5px] text-mute">{t("The rules changed since the last try; press Try on past runs again.")}</p>
              {/if}
              <div class="mt-3 flex flex-wrap gap-2">
                <button class="btn btn-primary" disabled={savingRules || rules.some((r) => !r.tool.trim())} onclick={saveRules}>{t("Save to the Garufile")}</button>
                <button class="btn" disabled={tryingRules || rules.some((r) => !r.tool.trim())} onclick={tryRules}>{tryingRules ? t("Trying…") : t("Try on past runs")}</button>
                <button class="btn" disabled={savingRules} onclick={() => (editingRules = false)}>{t("Cancel")}</button>
              </div>
              <p class="mt-2 text-[12px] text-mute">{t("A rule's conditions stay as written; edit the file for those. The next run uses the new rules.")}</p>
            </div>
          {/if}
          {#if tryOpen}
            <div class="mt-4 border-t hairline pt-3" id="try-call">
              <h4 class="mb-1 text-[13px] font-semibold">{t("Try a call")}</h4>
              <p class="mb-3 text-[12.5px] text-mute">{t("What {name}'s rules would do with a call, without running it. The rules in the file now; an edit above counts once it is saved.", { name: displayName(a.name) })}</p>
              <div class="flex flex-wrap gap-2">
                <input class="field mono min-w-0 flex-1 !min-h-[34px] !py-1 !text-[12.5px]" bind:value={tryTool} placeholder="gmail.create_draft" aria-label={t("Tool to try")} onkeydown={(e) => { if (e.key === "Enter") void tryCall(); }} />
                <input class="field mono min-w-0 basis-full sm:basis-auto sm:flex-[2] !min-h-[34px] !py-1 !text-[12.5px]" bind:value={tryArgs} placeholder={'{"to": "lena@example.com"}'} aria-label={t("arguments, as JSON")} onkeydown={(e) => { if (e.key === "Enter") void tryCall(); }} />
                <button class="btn py-1 text-[13px]" disabled={trying || !tryTool.trim()} onclick={tryCall}>{t("Try")}</button>
              </div>
              {#if tryError}<p class="mt-2 text-[12.5px]" style="color: var(--color-bad)">{tryError}</p>{/if}
              {#if triedNow}
                <p class="mt-3 flex flex-wrap items-center gap-2 text-[13px]"><Decision action={triedNow.action} /><span>{triedNow.ruleIndex < 0 ? t("No rule matches it, so it asks you.") : triedNow.reason.startsWith("rule #") ? t("Rule {n} ({tool}) decides; it gives no reason.", { n: triedNow.ruleIndex + 1, tool: triedNow.matched }) : t("Rule {n} ({tool}) decides: {reason}", { n: triedNow.ruleIndex + 1, tool: triedNow.matched, reason: triedNow.reason })}</span></p>
              {:else if tried && !tryError}
                <p class="mt-3 text-[12.5px] text-mute">{t("The call changed since the last try; press Try again.")}</p>
              {/if}
            </div>
          {/if}
        </div>

        <!-- Management: apart from the rest, never a primary button. -->
        {#if !isApp && !live.demo}
          <div class="rise rounded-xl border border-dashed hairline p-4">
            <h3 class="label mb-2">{t("Management")}</h3>
            <p class="text-[13px] text-fg-2">{t("Retiring moves {name}'s folder to .garu/retired with today's date; it leaves the schedule and the sidebar, and its runs stay readable. Move the folder back under agents/ to bring it back.", { name: displayName(a.name) })}</p>
            <button class="btn btn-bad mt-3 !py-1.5 !text-[13px]" disabled={retiring} onclick={retire}>{retiring ? t("Retiring…") : t("Retire {name}", { name: displayName(a.name) })}</button>
          </div>
        {/if}
      </div>
    {/if}
  </section>
{/if}

<style>
  /* The thread's pane: what is left of the screen after the header, the tabs and the box; never shorter than a few messages. */
  .pane { max-height: max(260px, calc(100dvh - 360px - var(--tabbar))); overscroll-behavior: contain; }
  /* The page's sections, header to panel, with one gap between them. */
  .profile { display: flex; flex-direction: column; gap: var(--gap, 1.25rem); }
  .land-only, .land-flex { display: none; }
  /* A short screen (an old phone, a keyboard open) gives up the openers' row and the details, and closes the gaps, so the box stays in view. */
  @media (max-height: 640px) { .chips, .short-hide { display: none } .profile { --gap: 0.5rem } .profile :global(.seg) { padding: 0 } }
  /* Sideways on a phone: the header is one row, with its line beside the name. */
  @media (max-height: 450px) and (orientation: landscape) { .headline { display: none } .land-only { display: inline } .land-flex { display: inline-flex } .profile { --gap: 0.375rem } }
</style>
