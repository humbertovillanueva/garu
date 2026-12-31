<script lang="ts">
  // The second screen: the job, editable, on the left; on the right what the agent will do, every line from the
  // configuration as the server parsed it, in the words its page will use. Nothing is written until Create.
  import { api, errorText, live, refreshCore, HttpError } from "../../api.svelte";
  import { href } from "../../router.svelte";
  import { t } from "../../i18n.svelte";
  import { cronLabel, humanTime, clock } from "../../format";
  import { debounced } from "../../debounce";
  import { displayName } from "../../text";
  import { announce } from "../../a11y.svelte";
  import { untrack } from "svelte";
  import Creature from "../Creature.svelte";
  import type { InstallPreview, NewAgentOptions, NewPreview } from "../../types";
  import { contractWords, otherwiseWords, type Line } from "../../contract";
  import { TEMPLATES, CHIPS, bodyOf, blocker, cronOf, deriveJob, rewriteJob, whenFromSaid, sameWhen, mustChoose, customStart, firstRunOnce, runsFor, hourlyStopsAt, folderName, hostOf, clockWords, scheduleWords, type Config, type Kind, type When, type Template, type Match, type Start } from "../../newAgent";

  let { start, opts, scratchName, onBack }: { start: Start; opts: NewAgentOptions; scratchName: string; onBack: () => void } = $props();

  const KIND_LABEL = $derived(Object.fromEntries(opts.kinds.map((k) => [k.kind, k.label])) as Record<string, string>);
  const look = $derived(start.kind === "catalog" ? start.look : null);
  const said: Match | null = start.kind === "catalog" ? null : start.said;
  const sentence = start.kind === "catalog" ? "" : start.sentence;

  // ---- the configuration: one value for each thing the person edits
  const template: Template = start.kind === "template" ? start.template : "blank";
  const def = TEMPLATES[template];
  const firstModel = opts.models[0];
  const modelKind = (m: string) => opts.models.find((x) => x.model === m)?.kind ?? (m.startsWith("ollama/") ? "local" : "priced");
  /** From the sentence: a repo address, a page, or the words of a reminder. */
  function fromSentence(): { repo?: string; url?: string; say?: string } {
    const gh = /github\.com\/([\w.-]+\/[\w.-]+)/.exec(sentence);
    const url = /https?:\/\/\S+/.exec(sentence)?.[0];
    // The words of a reminder: the sentence without its "remind me", without its time wherever the time sits, and without
    // the words about when that Garu quoted back ("next Monday", "in 30 minutes"): those are the schedule's, not the message.
    const phrase = said?.phrase ? new RegExp(said.phrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i") : null;
    const say = (phrase ? sentence.replace(phrase, " ") : sentence)
      .replace(/\b(remind me|recu[eé]rdame|avis[aá]me|don't let me forget|no (?:se te )?olvides?(?: de)?)\b/gi, " ")
      .replace(/\b(tomorrow|today|tonight|ma[ñn]ana|hoy|esta (?:tarde|noche|ma[ñn]ana)|this (?:morning|afternoon|evening))\b/gi, " ")
      .replace(/\b(every|each|cada|todos los|todas las|on|los)\s+\w+(?:\s+(?:at|a las?)\s+\S+(?:\s?[ap]\.?m\.?)?)?/gi, " ")
      .replace(/\b(at|a las?|around|sobre las)\s+\d{1,2}(?::\d{2})?(?:\s?[ap]\.?\s?m\.?)?/gi, " ")
      .replace(/\b(?:(?:de|por|en) la (?:tarde|ma[ñn]ana|noche)|in the (?:morning|afternoon|evening)|at night)\b/gi, " ")
      .replace(/\s+/g, " ").replace(/^\s*(,|to|that|about|que|de|a)\s+/i, "").replace(/^[\s,.]+|[\s,.]+$/g, "").trim();
    return { ...(gh ? { repo: gh[1]!.replace(/\.git$/, "") } : {}), ...(url && !gh ? { url } : {}), ...(template === "remind" && say && say !== sentence.trim() ? { say } : {}) };
  }
  const guess = fromSentence();
  const saidWhen = said ? whenFromSaid(said.schedule, said.time) : { when: null, once: false };
  /** A one-time wish in the sentence: no schedule is chosen for the person; they pick one, or set a Routine after. */
  const once = saidWhen.once;
  /** The sentence said something about when that the page can't turn into a schedule by itself (a one-time wish, words Garu can't set up, half of a moment): nothing is chosen for the person, and the template's default never stands in. */
  const choose = mustChoose(said);
  const kindOf = (k: Kind) => opts.kinds.find((x) => x.kind === k);
  let c = $state<Config>({
    template, kind: def.kind, name: look?.name ?? (template === "blank" ? scratchName : kindOf(def.kind)?.suggested ?? def.kind), tagline: def.tagline(t),
    job: "", where: { folder: "", write: false, repo: guess.repo ?? "", url: guess.url ?? "", say: guess.say ?? "" },
    when: choose ? null : saidWhen.when ?? def.when, model: firstModel?.model ?? "", priced: modelKind(firstModel?.model ?? "") === "priced",
    cap: modelKind(firstModel?.model ?? "") === "priced" ? 0.05 : null, runs: runsFor(choose ? null : saidWhen.when ?? def.when), memory: def.memory, ...(def.memoryWrite ? { memoryWrite: def.memoryWrite } : {}),
    web: false, hosts: "", fs: false, channel: "",
  });
  // The defaults the Reset links return to. The folder's default follows the name until the person types one.
  const defaults = { when: c.when, cap: c.cap, runs: c.runs, model: c.model, memory: c.memory };
  const defaultFolder = $derived(`./agents/${c.name}/workspace`);
  let folderAuto = $state(template === "folder" || template === "blank");
  $effect(() => { if (folderAuto) c.where.folder = defaultFolder; });
  // The job: derived from the destination for a template (the person may take it over), the person's own words otherwise.
  let jobPinned = $state(false);
  let jobStale = $state(false);
  const derivedJob = $derived(template === "blank" ? "" : deriveJob(template, c.where, t));
  $effect(() => { if (template !== "blank" && !jobPinned) c.job = derivedJob; });
  if (template === "blank") c.job = sentence;
  /** A destination changed: a derived job follows by itself as you type. */
  function setWhere<K extends keyof Config["where"]>(key: K, value: Config["where"][K]) {
    if (key === "folder") folderAuto = false;
    c.where[key] = value;
  }
  // A hand-edited job is rewritten once the field is left, from the value it had when the field was entered, so typing
  // character by character never garbles the text.
  let whereBefore = "";
  const enterWhere = (e: FocusEvent) => { whereBefore = (e.currentTarget as HTMLInputElement).value; };
  function leaveWhere(e: Event) {
    if (!jobPinned) return;
    const r = rewriteJob(c.job, whereBefore, (e.currentTarget as HTMLInputElement).value);
    c.job = r.job; jobStale = r.stale;
  }
  const folderShown = $derived(folderName(c.where.folder || defaultFolder));
  const noModelKey = $derived(!opts.models.some((m) => m.kind !== "local") && !opts.models.length);

  // ---- the preview: the real file, 300 ms after any change; only the newest answer lands; Create waits for it
  const body = $derived(look ? null : bodyOf(c));
  const bodyKey = $derived(JSON.stringify(body));
  let preview = $state<NewPreview | null>(null);
  let previewKey = $state("");
  let pending = $state(false);
  let previewError = $state("");
  let seq = 0;
  let dropped = $state(0);
  const ask = debounced<string>(300, (key) => {
    if (!body) { preview = null; pending = false; return; }
    const mine = ++seq;
    void api.newPreview(body).then((p) => { if (mine !== seq) { dropped++; return; } preview = p; previewKey = key; previewError = ""; pending = false; })
      .catch((e) => { if (mine !== seq) { dropped++; return; } previewError = errorText(e); preview = null; pending = false; });
  });
  $effect(() => { const key = bodyKey; if (look) return; if (!body) { preview = null; pending = false; return; } pending = true; ask.call(key); });
  const fresh = $derived(Boolean(look) || (preview !== null && previewKey === bodyKey && !pending));

  // ---- what it will do, from the preview (or the look)
  const rules = $derived(look ? look.rules ?? [] : preview?.rules ?? []);
  const cron = $derived(look ? look.cron ?? null : c.when ? cronOf(c.when) : null);
  const nextAt = $derived(look ? live.agents.find((a) => a.name === look.name)?.nextRun ?? null : preview?.nextAt ?? null);
  const zone = $derived(preview?.zone ?? opts.zone ?? live.tz ?? "");
  const contract = $derived(contractWords(rules, { folder: look ? null : c.where.folder || defaultFolder }, t));
  const mKind = $derived(look ? modelKind(look.model ?? "") : modelKind(c.model));
  const modelName = $derived.by(() => { const m = look ? look.model ?? "" : c.model; const id = m.split("/")[1] ?? m; return m.startsWith("gemini/") ? t("Gemini ({id})", { id }) : m.startsWith("anthropic/") ? t("Claude ({id})", { id }) : m.startsWith("openai/") ? t("OpenAI ({id})", { id }) : m.startsWith("ollama/") ? t("a local model ({id})", { id }) : m; });
  const askWords = $derived.by(() => { const min = preview?.askTimeoutMin ?? opts.askTimeoutMin ?? 1440; if (min % 60 !== 0) return t("Unanswered requests expire without approval after {n} minutes.", { n: min }); const h = min / 60; return h === 1 ? t("Unanswered requests expire without approval after 1 hour.") : t("Unanswered requests expire without approval after {n} hours.", { n: h }); });
  const stopsAt = $derived(hourlyStopsAt(c.when, c.runs));
  const name = $derived(look ? look.name : c.name);
  const Name = $derived(displayName(name));
  const kind = $derived<Kind>((look?.kind as Kind | null | undefined) ?? c.kind);
  const description = $derived(look ? look.description : preview?.description ?? c.job.split(/(?<=[.!?])\s/)[0] ?? "");
  /** Where the result lands: the one line a friend would want. */
  const result = $derived.by(() => {
    if (look) return look.name === "bea" ? t("Each new email under one of four labels, and proposed drafts. Review them in Inbox.") : look.name === "tomay" ? t("A note for each meeting, in its folder; it may ask Bea about the inbox.") : look.name === "bull" ? t("One line per ticker after the close, in its run.") : t("Its result, in its run.");
    switch (template) {
      case "folder": return c.where.write ? t("INDEX.md in {folder}, written as it goes.", { folder: folderShown }) : t("A proposed INDEX.md in {folder}. Review it in Inbox.", { folder: folderShown });
      case "repo": return c.memory ? t("A note on what changed, in its run. First run: a baseline of what's there now, kept in its notebook.") : t("A note on what's there, each run. Without its notebook it can't say what changed.");
      case "page": return c.memory ? t("Five lines on what's new, in its run. First run: a baseline of the page as it is, kept in its notebook.") : t("Five lines on the page, each run. Without its notebook it can't say what's new.");
      case "remind": return t("Your words, on Home and on {name}'s page; in the phone app when you open it.", { name: Name });
      default: return t("Its reply, in its run and on its page.");
    }
  });
  const scheduleLine = $derived(cron ? cronLabel(cron) : t("Runs when you ask"));
  const nextWords = $derived(nextAt ? t("Next run {when} ({zone} time)", { when: humanTime(nextAt), zone }) : cron ? (opts.up === false ? t("Schedules are off on this computer right now; it still runs when you ask.") : "") : t("It runs when you press Run now or send it a message."));
  const disagree = $derived(said?.schedule && !once && c.when && !sameWhen(c.when, saidWhen.when) ? scheduleWords(said, t) : "");
  // Why the schedule is left open: the sentence's own words, quoted, and what the person can do about it. Never a guess in their place.
  const askWhy = $derived.by(() => {
    if (!said || !choose) return "";
    const time = said.time ? clockWords(said.time, t) : "";
    if (said.intent === "unsupported") return t("Your sentence says “{phrase}”, which Garu can't set up from here yet. Pick how often it repeats, or choose “Only when I ask” and set a one-time Routine with the exact date on its page after.", { phrase: said.phrase ?? "" });
    if (once && said.day && time) return t("Your sentence asks for one time, {day} at {time}. That isn't a schedule: choose “Only when I ask” and Garu offers that one-time Routine on its page after, or pick how often it repeats.", { day: said.day === "tomorrow" ? t("tomorrow") : t("today"), time });
    if (once) return t("Your sentence says “{phrase}” but not exactly when. Pick how often it repeats, or choose “Only when I ask” and set a one-time Routine with the exact date and time on its page after.", { phrase: said.phrase ?? "" });
    return t("Your sentence names {time} but not which days. Pick below; “Another time…” starts at that hour.", { time });
  });
  const capNow = $derived<number | null>(look ? look.budget?.maxCostUsd ?? null : c.cap);
  const spendWords = $derived(mKind === "local" ? t("Runs on this computer; nothing is billed.") : mKind === "unpriced" ? t("No price list for this model, so Garu can't estimate a cost; only the runs-a-day limit applies.") : capNow === null ? t("No cap per run is set in its file; only the runs-a-day limit applies.") : t("Garu checks the estimated cost after each model response that requests tools and stops the run once it passes {cap}; a response can take you over.", { cap: `$${capNow.toFixed(2)}` }));
  const runsWords = $derived.by(() => { const n = look ? look.budget?.maxRunsPerDay ?? null : c.runs; return n === null ? t("No limit on runs a day.") : n === 1 ? t("1 run a day.") : t("{n} runs a day.", { n }); });

  // ---- create
  let creating = $state(false);
  let error = $state("");
  let taken = $state(false);
  const freeName = $derived(kindOf(kind)?.free?.find((n) => n !== c.name) ?? null);
  let renamed = $state("");
  const why = $derived(look ? (look.taken && !renamed ? "taken" : null) : blocker(c));
  const whyWords: Record<string, () => string> = { name: () => t("The name is lowercase letters, digits and hyphens, starting with a letter."), when: () => t("Pick when it should run."), repo: () => t("Write the repository as owner/name."), url: () => t("Write the whole address, starting with https://."), say: () => t("Write what it should say."), job: () => t("Say what it should do first."), cap: () => t("A dollar amount at zero or above, or empty for no cap."), runs: () => t("A whole number, or empty for no cap."), taken: () => t("There is already an agent called {name}.", { name }) };
  const canCreate = $derived(!creating && !live.demo && !why && fresh && !taken && !(preview?.fs && !preview.fs.exists && !preview.fs.madeByGaru) && !noModelKey);
  async function create() {
    if (!canCreate) return;
    creating = true; error = "";
    try {
      let made: { name: string };
      if (look) made = await api.install(look.source, renamed || undefined);
      else made = await api.createAgent({ ...body!, fingerprint: preview!.fingerprint });
      // The strip hears of a one-time wish only when "Only when I ask" was chosen: a repeat chosen on purpose is the answer.
      try { sessionStorage.setItem("garu.justMade", JSON.stringify({ name: made.name, template: look ? "catalog" : template, once: look ? null : firstRunOnce(said, c.when, (c.where.say || sentence).trim()) })); sessionStorage.removeItem("garu.newagent"); sessionStorage.removeItem("garu.draft"); } catch { /* fine */ }
      announce(t("{name} is here.", { name: displayName(made.name) }));
      await refreshCore();
      location.hash = href("agent", made.name);
    } catch (e) {
      if (e instanceof HttpError && e.status === 409) {
        // Either the name is taken or the file moved under us: the server knows which, in any language.
        const fresh = await api.newOptions().catch(() => null);
        if (fresh?.taken.includes(name)) taken = true;
        else { error = t("The file changed since you read it; look again before creating it."); previewKey = ""; pending = true; ask.call(bodyKey); }
      } else error = errorText(e);
    } finally { creating = false; }
  }
  function rename(to: string) { if (look) renamed = to; else c.name = to; taken = false; }

  // ---- the sample result, made up, on demand
  let sample = $state(false);
  const sampleText = $derived.by(() => {
    switch (look ? "catalog" : template) {
      case "folder": return `# ${folderShown}\n\n## ${t("What is here")}\n- notes/ · 12 ${t("files")}\n- receipts/ · 3 ${t("files")}\n- ${t("ideas.md, trip.md")}\n\n## ${t("Out of place")}\n- bike-repair.pdf → receipts/`;
      case "repo": return t("Since the last note: 2 new issues (#41 flaky test on CI, #42 Spanish typo), 1 pull request merged (#40), 6 commits. Nothing waiting on you.");
      case "page": return t("New since the last note: a release note dated this week, a changed heading at the top, and a new link under Downloads. The rest is as it was.");
      case "remind": return `“${c.where.say || "…"}”`;
      case "catalog": return look?.name === "bea" ? t("Sorted 6 emails: 2 need a reply (drafts proposed), 1 receipt, 3 newsletters.") : look?.name === "tomay" ? t("Two meetings today. 10:00 with Ana: the budget thread, last email yesterday. 14:00 team sync: no open items.") : t("A short note, in its run.");
      default: return t("A short reply to your words, in its run.");
    }
  });
  let details = $state(false);
  let allDetails = $state(false);
  let more = $state(false);
  const face = (k: Kind) => k;
  /** A contract line as shown: a sentence gets its capital and its period; a bare tool id is left exactly as it is. */
  const lineText = (l: Line) => (l.mono ? l.text : `${l.text.charAt(0).toUpperCase()}${l.text.slice(1)}.`);
  const chipWords = (w: When) => cronLabel(cronOf(w)).replace(/^./, (ch) => ch.toUpperCase());
  let custom = $state(Boolean(c.when) && typeof c.when === "object" && !CHIPS.some((ch) => sameWhen(ch.when, c.when)));
  const hours = Array.from({ length: 24 }, (_, i) => i);
  type Days = Exclude<When, string>["days"];
  const dayChoices: { key: string; days: Days; label: () => string }[] = [
    { key: "daily", days: "daily", label: () => t("Every day") }, { key: "weekday", days: "weekday", label: () => t("Weekdays") }, { key: "weekend", days: "weekend", label: () => t("Weekends") },
    { key: "1", days: [1], label: () => t("Mondays") }, { key: "2", days: [2], label: () => t("Tuesdays") }, { key: "3", days: [3], label: () => t("Wednesdays") }, { key: "4", days: [4], label: () => t("Thursdays") }, { key: "5", days: [5], label: () => t("Fridays") }, { key: "6", days: [6], label: () => t("Saturdays") }, { key: "0", days: [0], label: () => t("Sundays") },
  ];
  const customDays = $derived(c.when && typeof c.when === "object" ? dayChoices.find((d) => JSON.stringify(d.days) === JSON.stringify((c.when as { days: unknown }).days))?.key ?? "daily" : "daily");
  const customHour = $derived(c.when && typeof c.when === "object" ? c.when.hour : 9);
  function setWhen(w: When | null) { c.when = w; c.runs = runsFor(w); }
  /** A permission line that just changed group gets a moment of color, unless motion is reduced. */
  let flash = $state(0);
  $effect(() => { c.where.write; c.memory; untrack(() => (flash += 1)); });
</script>

<div class="rise">
  <button type="button" class="tap -ml-2 px-2 text-[13.5px] text-mute hover:text-fg" onclick={onBack}>‹ {t("Something else instead")}</button>
</div>

<div class="mt-4 grid gap-8 lg:grid-cols-[minmax(0,1fr)_400px] lg:items-start">
  <!-- Left: the job, editable -->
  <div class="min-w-0 space-y-7">
    <div class="flex items-start gap-4">
      <div class="rise flex-none"><Creature kind={face(kind)} size={64} /></div>
      <div class="min-w-0 flex-1">
        {#if look}
          <h1 class="title [overflow-wrap:anywhere]" style="color: var(--agent-color, inherit)">{Name}</h1>
          <p class="mono text-[12px] text-mute">agents/{name}</p>
          {#if look.tagline}<p class="mt-1 text-[13.5px] text-fg-2">{look.tagline}</p>{/if}
        {:else}
          <h1 class="title [overflow-wrap:anywhere]">{displayName(c.name) || "…"}</h1>
          <p class="mono text-[12px] text-mute">agents/{c.name || "…"}</p>
          <p class="mt-1 text-[13px] text-fg-2">{KIND_LABEL[kind] ?? ""}</p>
          <details class="mt-1">
            <summary class="tap -ml-2 inline-flex list-none items-center px-2 text-[13px] hover:text-fg [&::-webkit-details-marker]:hidden" style="color: var(--color-accent)">{t("Another name")}</summary>
            <input class="field mono mt-2 w-full max-w-[280px]" value={c.name} oninput={(e) => { c.name = (e.currentTarget as HTMLInputElement).value.toLowerCase(); taken = false; }} spellcheck="false" aria-label={t("Name")} />
            {#if why === "name"}<p class="mt-1 text-[12.5px]" style="color: var(--color-bad)">{whyWords["name"]?.() ?? ""}</p>{/if}
          </details>
          <details class="mt-1">
            <summary class="tap -ml-2 inline-flex list-none items-center px-2 text-[13px] hover:text-fg [&::-webkit-details-marker]:hidden" style="color: var(--color-accent)">{t("Another face")}</summary>
            <div class="mt-2 flex flex-wrap gap-1.5">
              {#each opts.kinds as k (k.kind)}<button type="button" class="grid h-11 w-11 place-items-center rounded-full ring-2 transition" class:ring-fg={c.kind === k.kind} class:ring-transparent={c.kind !== k.kind} title={k.label} aria-label={k.label} aria-pressed={c.kind === k.kind} onclick={() => { const was = kindOf(c.kind)?.suggested; c.kind = k.kind as Kind; if (c.name === was) { c.name = k.suggested; taken = false; } }}><Creature kind={k.kind} size={34} /></button>{/each}
            </div>
          </details>
        {/if}
        {#if taken || why === "taken"}
          <p class="mt-1 text-[13px]" style="color: var(--color-ask)">{t("There is already a {name} here.", { name: Name })} {#if freeName}<button type="button" class="chip chip-tap" onclick={() => rename(freeName!)}>{t("Call it {name}?", { name: displayName(freeName) })}</button>{/if}{#if look} <input class="field mono mt-1 !py-1 text-[13px]" placeholder={t("another name")} aria-label={t("Another name")} bind:value={renamed} />{/if}</p>
        {/if}
      </div>
    </div>

    <!-- Its job -->
    <section>
      <h2 class="text-[15px] font-semibold">{t("Its job")}</h2>
      {#if look}
        <p class="mt-2 whitespace-pre-wrap text-[14px] leading-relaxed text-fg-2">{look.description}</p>
        <p class="mt-1 text-[12.5px] text-mute">{t("{name}'s job is written in its file; change it on its page after.", { name: Name })}</p>
      {:else if template === "remind"}
        <p class="mt-2 text-[14px] leading-relaxed text-fg-2">{c.job}</p>
        <p class="mt-1 text-[12.5px] text-mute">{t("The words come from “What should it say?” below; the job is written from them.")}</p>
      {:else}
        <textarea class="field mt-2 min-h-[96px] w-full text-[14px] leading-relaxed" value={c.job} oninput={(e) => { c.job = (e.currentTarget as HTMLTextAreaElement).value; jobPinned = true; jobStale = false; }} aria-label={t("Its job")}></textarea>
        {#if jobPinned && template !== "blank"}<button type="button" class="tap mt-1 -ml-2 px-2 text-[12.5px] hover:text-fg" style="color: var(--color-accent)" onclick={() => { jobPinned = false; jobStale = false; }}>{t("Reset")}</button>{/if}
        {#if jobStale}<p class="mt-1 text-[12.5px]" style="color: var(--color-ask)">{t("The job text still names the old destination; update it so both agree.")}</p>{/if}
      {/if}
    </section>

    <!-- Where -->
    <section>
      <h2 class="text-[15px] font-semibold">{t("Where")}</h2>
      {#if look}
        <p class="mt-2 text-[14px] text-fg-2">{look.name === "bea" ? t("The Gmail account you sign in with. It files under four labels you create once in Gmail: Garu/Needs reply, Garu/FYI, Garu/Receipts, Garu/Newsletters.") : look.name === "tomay" ? t("The Google Calendar and Gmail you sign in with. It only reads; its one write is the day's note in its own folder.") : look.name === "bull" ? t("Your tickers. It starts with AAPL, MSFT, NVDA and the S&P 500; change the list on its page under Change what it does.") : look.description}</p>
      {:else if template === "folder" || (template === "blank" && c.fs)}
        <div class="mt-2 flex items-center justify-between"><label class="text-[13.5px]" for="where-folder">{t("Which folder?")}</label>{#if !folderAuto}<button type="button" class="tap text-[12.5px] hover:text-fg" style="color: var(--color-accent)" onclick={() => { if (jobPinned) { const r = rewriteJob(c.job, c.where.folder ?? "", defaultFolder); c.job = r.job; jobStale = r.stale; } folderAuto = true; }}>{t("Reset")}</button>{/if}</div>
        <input id="where-folder" class="field mono mt-1 w-full" value={c.where.folder} oninput={(e) => setWhere("folder", (e.currentTarget as HTMLInputElement).value)} onfocus={enterWhere} onchange={leaveWhere} spellcheck="false" />
        <p class="mt-1 text-[12.5px]" class:text-mute={!preview?.fs || preview.fs.exists || preview.fs.madeByGaru} style={preview?.fs && !preview.fs.exists && !preview.fs.madeByGaru ? "color: var(--color-ask)" : ""}>
          {#if !preview?.fs}{t("It sees this folder and nothing outside it.")}
          {:else if preview.fs.hasIndex}{t("{folder} already has an INDEX.md; {name} will propose changes to it, which you approve.", { folder: folderShown, name: Name })}
          {:else if preview.fs.exists}{t("Garu uses this folder as it is.")}
          {:else if preview.fs.madeByGaru}{t("Garu makes {path} when you press Create {name}.", { path: c.where.folder ?? "", name: Name })}
          {:else if preview.fs.isFile}{t("{path} is a file, not a folder.", { path: c.where.folder ?? "" })}
          {:else}{t("Garu can't find {path} on this computer.", { path: c.where.folder ?? "" })}{/if}
        </p>
        <label class="mt-3 flex min-h-11 items-center gap-2 text-[13.5px]"><input type="checkbox" checked={c.where.write} onchange={(e) => setWhere("write", (e.currentTarget as HTMLInputElement).checked)} /><span>{t("Let it write inside the folder. Only inside that folder; it still can't touch anything outside.")}</span></label>
        {#key flash}<p class="mt-1 text-[12.5px] motion-safe:animate-[rise_.25s_ease]" style="color: var(--color-{c.where.write ? 'ok' : 'ask'})">{c.where.write ? t("Now on its own: write or edit files and create folders in {folder}.", { folder: folderShown }) : t("Needs your approval: write or edit files and create folders in {folder}.", { folder: folderShown })}</p>{/key}
      {:else if template === "repo"}
        <label class="mt-2 block text-[13.5px]" for="where-repo">{t("Which repository?")}</label>
        <input id="where-repo" class="field mono mt-1 w-full" value={c.where.repo} oninput={(e) => setWhere("repo", (e.currentTarget as HTMLInputElement).value.trim())} onfocus={enterWhere} onchange={leaveWhere} placeholder="sveltejs/svelte" spellcheck="false" aria-invalid={Boolean(c.where.repo) && why === "repo"} />
        <p class="mt-1 text-[12.5px] text-mute">{why === "repo" && c.where.repo ? t("Write the repository as owner/name.") : t("Public repositories only. A private one needs a key; Rook, under the ready-made agents, does that.")}</p>
        <p class="mt-1 text-[12.5px] text-mute">{t("The repository is its target; what it may read is anything on api.github.com.")}</p>
      {:else if template === "page"}
        <label class="mt-2 block text-[13.5px]" for="where-url">{t("Which page?")}</label>
        <input id="where-url" class="field mono mt-1 w-full" value={c.where.url} oninput={(e) => setWhere("url", (e.currentTarget as HTMLInputElement).value.trim())} onfocus={enterWhere} onchange={leaveWhere} placeholder="https://…" spellcheck="false" aria-invalid={Boolean(c.where.url) && why === "url"} />
        <p class="mt-1 text-[12.5px] text-mute">{why === "url" && c.where.url ? t("Write the whole address, starting with https://.") : hostOf(c.where.url ?? "") ? t("The page is its target; what it may read is anything on {host}.", { host: hostOf(c.where.url ?? "") ?? "" }) : ""}</p>
      {:else if template === "remind"}
        <label class="mt-2 block text-[13.5px]" for="where-say">{t("What should it say?")}</label>
        <input id="where-say" class="field mt-1 w-full" value={c.where.say} oninput={(e) => setWhere("say", (e.currentTarget as HTMLInputElement).value)} onfocus={enterWhere} onchange={leaveWhere} />
        <p class="mt-1 text-[12.5px] text-mute">{t("Its note shows up on Home and on its page, and in the phone app when you open it.")}</p>
      {:else}
        <p class="mt-2 text-[13.5px] text-fg-2">{t("What may it touch?")}</p>
        <label class="mt-2 flex min-h-11 items-start gap-2 text-[13.5px]"><input type="checkbox" class="mt-1" bind:checked={c.web} /><span>{t("Read from the web.")}{#if c.web}<input class="field mt-1 w-full" bind:value={c.hosts} placeholder={t("Which sites? Comma-separated. Empty means every read asks you first.")} />{/if}</span></label>
        <label class="mt-1 flex min-h-11 items-start gap-2 text-[13.5px]"><input type="checkbox" class="mt-1" bind:checked={c.fs} /><span>{t("A folder.")}{#if c.fs}<input class="field mono mt-1 w-full" value={c.where.folder} oninput={(e) => setWhere("folder", (e.currentTarget as HTMLInputElement).value)} onfocus={enterWhere} onchange={leaveWhere} spellcheck="false" aria-label={t("Which folder?")} /><label class="mt-1 flex items-center gap-2"><input type="checkbox" checked={c.where.write} onchange={(e) => setWhere("write", (e.currentTarget as HTMLInputElement).checked)} />{t("Let it write inside the folder.")}</label>{/if}</span></label>
        {#if !c.web && !c.fs}<p class="mt-1 text-[12.5px] text-mute">{t("With neither, it can only think and write to you.")}</p>{/if}
      {/if}
    </section>

    <!-- When -->
    <section>
      <div class="flex items-center justify-between"><h2 class="text-[15px] font-semibold">{t("When")}</h2>{#if !look && !sameWhen(c.when, defaults.when) && !choose}<button type="button" class="tap text-[12.5px] hover:text-fg" style="color: var(--color-accent)" onclick={() => { setWhen(defaults.when); custom = false; }}>{t("Reset")}</button>{/if}</div>
      {#if look}
        <p class="mt-2 text-[14px] text-fg-2">{cronLabel(look.cron ?? null)} · {t("change it on its page after.")}</p>
      {:else}
        {#if askWhy}<p class="mt-2 text-[13.5px]" style="color: var(--color-ask)" role="status">{askWhy}</p>{/if}
        <div class="mt-2 flex flex-wrap gap-2" role="group" aria-label={t("When")}>
          {#each CHIPS as ch (ch.key)}<button type="button" class="chip chip-tap min-h-11" class:chip-on={sameWhen(c.when, ch.when) && !custom} aria-pressed={sameWhen(c.when, ch.when) && !custom} onclick={() => { setWhen(ch.when); custom = false; }}>{ch.when === "manual" ? t("Only when I ask") : chipWords(ch.when)}</button>{/each}
          <button type="button" class="chip chip-tap min-h-11" class:chip-on={custom} aria-pressed={custom} onclick={() => { custom = true; if (!c.when || typeof c.when !== "object") setWhen(customStart(said)); }}>{t("Another time…")}</button>
        </div>
        {#if custom}
          <div class="mt-2 flex flex-wrap items-center gap-2 text-[13.5px]">
            <select class="field" value={customDays} onchange={(e) => { const d = dayChoices.find((x) => x.key === (e.currentTarget as HTMLSelectElement).value)!; const minute = c.when && typeof c.when === "object" ? c.when.minute : undefined; setWhen({ days: d.days, hour: customHour, ...(minute ? { minute } : {}) }); }} aria-label={t("Which days")}>{#each dayChoices as d (d.key)}<option value={d.key}>{d.label()}</option>{/each}</select>
            <span>{t("at")}</span>
            <select class="field" value={String(customHour)} onchange={(e) => { const minute = c.when && typeof c.when === "object" ? c.when.minute : undefined; setWhen({ days: c.when && typeof c.when === "object" ? c.when.days : "daily", hour: Number((e.currentTarget as HTMLSelectElement).value), ...(minute ? { minute } : {}) }); }} aria-label={t("Which hour")}>{#each hours as h (h)}<option value={String(h)}>{clock(new Date(2000, 0, 1, h))}</option>{/each}</select>
          </div>
        {/if}
        <p class="mt-2 text-[12.5px] text-mute">{nextWords}</p>
        {#if disagree}<p class="mt-1 text-[12.5px]" style="color: var(--color-ask)">{t("Your sentence says {heard}; the schedule is set to {words}.", { heard: disagree, words: scheduleLine.toLowerCase() })}</p>{/if}
        {#if stopsAt !== null}<p class="mt-1 text-[12.5px]" style="color: var(--color-ask)">{c.runs === 1 ? t("Every hour with 1 run a day: it stops after the first run, at {hour}.", { hour: clock(new Date(2000, 0, 1, stopsAt)) }) : t("Every hour with {n} runs a day: it stops after the last run, at {hour}.", { n: c.runs ?? 0, hour: clock(new Date(2000, 0, 1, stopsAt)) })}</p>{/if}
      {/if}
    </section>

    <!-- Spending -->
    <section>
      <h2 class="text-[15px] font-semibold">{t("Spending")}</h2>
      {#if look}
        <p class="mt-2 text-[14px] text-fg-2">{runsWords} {spendWords} {t("Change it on its page after.")}</p>
      {:else}
        <div class="mt-2 flex flex-wrap items-center gap-x-2 gap-y-2 text-[13.5px]">
          <span>{t("At most")}</span>
          <input class="field mono !w-20" inputmode="numeric" value={c.runs ?? ""} oninput={(e) => { const v = (e.currentTarget as HTMLInputElement).value.trim(); c.runs = v === "" ? null : Number(v); }} aria-label={t("Runs a day at most (empty = no cap)")} aria-invalid={why === "runs"} />
          <span>{t("runs a day")}</span>
          {#if c.priced}<span>{t("and stop a run once its estimated cost passes")}</span><span class="mono">$</span><input class="field mono !w-24" inputmode="decimal" value={c.cap ?? ""} oninput={(e) => { const v = (e.currentTarget as HTMLInputElement).value.trim(); c.cap = v === "" ? null : Number(v); }} aria-label={t("Cap per run, in dollars")} aria-invalid={why === "cap"} />{/if}
          {#if c.runs !== defaults.runs || c.cap !== defaults.cap}<button type="button" class="tap text-[12.5px] hover:text-fg" style="color: var(--color-accent)" onclick={() => { c.runs = defaults.runs; c.cap = defaults.cap; }}>{t("Reset")}</button>{/if}
        </div>
        <p class="mt-1 text-[12.5px] text-mute">{spendWords}</p>
        {#if why === "cap" || why === "runs"}<p class="mt-1 text-[12.5px]" style="color: var(--color-bad)">{whyWords[why]?.() ?? ""}</p>{/if}
      {/if}
    </section>

    <!-- More options: the model, the notebook, the channel, the character line -->
    {#if !look}
      <details class="rounded-xl border hairline p-3" bind:open={more}>
        <summary class="tap list-none text-[13.5px] text-mute hover:text-fg [&::-webkit-details-marker]:hidden">{more ? "▾" : "›"} {t("More options")}</summary>
        <div class="mt-3 space-y-3 text-[13.5px]">
          <label class="block"><span class="text-[13px] font-medium text-fg-2">{t("Thinks with")}</span>
            <select class="field mt-1 w-full" value={c.model} onchange={(e) => { c.model = (e.currentTarget as HTMLSelectElement).value; c.priced = modelKind(c.model) === "priced"; c.cap = c.priced ? (c.cap ?? 0.05) : null; }}>{#each opts.models as m (m.model)}<option value={m.model}>{m.model} · {m.why}</option>{/each}</select>
          </label>
          <label class="flex min-h-11 items-start gap-2"><input type="checkbox" class="mt-1" bind:checked={c.memory} /><span>{t("Keep a notebook between runs (a few short notes it writes; you read and edit them on its page).")}{#if template === "repo" || template === "page"} {t("Without it, it can't tell what changed since the last run.")}{/if}</span></label>
          {#if template === "blank"}
            <label class="flex min-h-11 items-start gap-2"><input type="checkbox" class="mt-1" checked={Boolean(c.channel)} onchange={(e) => (c.channel = (e.currentTarget as HTMLInputElement).checked ? `${c.name.toUpperCase().replace(/-/g, "_")}_WEBHOOK_URL` : "")} /><span>{t("Post to a Slack or Discord channel (always asks first).")}{#if c.channel}<input class="field mono mt-1 w-full" bind:value={c.channel} spellcheck="false" aria-label={t("The .env variable holding the webhook URL")} /><span class="block text-[12px] text-mute">{t("The name of the .env variable that holds the webhook URL; add it there before it runs.")}</span>{/if}</span></label>
          {/if}
          <label class="block"><span class="text-[13px] font-medium text-fg-2">{t("One line of character (optional)")}</span><input class="field mt-1 w-full" bind:value={c.tagline} placeholder={t("shown under its name")} /></label>
          {#if cron}<p class="text-[12.5px] text-mute">{t("The exact schedule")}: <span class="mono">{cron}</span></p>{/if}
        </div>
      </details>
    {/if}
  </div>

  <!-- Right: what it will do -->
  <aside class="min-w-0 lg:sticky lg:top-4">
    <div class="panel-raised p-4">
      <div class="flex items-center justify-between"><h2 class="text-[15px] font-semibold">{t("What {name} will do", { name: Name })}</h2>{#if pending && !look}<span class="text-[12px] text-mute" role="status">{t("Updating…")}</span>{/if}</div>
      {#if previewError}<p class="mt-2 text-[13px]" style="color: var(--color-bad)">{previewError}</p>{/if}
      <p class="mt-2 text-[14.5px] font-semibold leading-snug [overflow-wrap:anywhere]">{description || t("Say what it should do first.")}</p>
      <p class="mt-1 text-[13px] text-fg-2">{scheduleLine}{nextWords ? ` · ${nextWords}` : ""}</p>
      {#if !look && !preview && !pending}
        <p class="mt-3 text-[13px] text-mute">{why === "when" ? t("Pick when it should run, and the file appears here.") : t("The file appears here once the job is complete.")}</p>
      {:else}
      <dl class="mt-3 space-y-2.5 text-[13.5px]">
        <div><dt class="text-[12.5px] font-semibold text-mute">{t("Result")}</dt><dd class="text-fg-2">{result}</dd></div>
        <div class:hidden={!details && false}>
          <dt class="flex items-center gap-1.5 text-[12.5px] font-semibold text-mute"><span class="dot" style="background: var(--color-ok)"></span>{t("Can do on its own")}</dt>
          <dd class="text-fg-2">{#if contract.own.length}{#each contract.own as l, i (i)}{#if i}<br />{/if}<span class:mono={l.mono}>{lineText(l)}</span>{/each}{:else}{t("Think and write to you.")}{/if}</dd>
        </div>
        <div>
          <dt class="flex items-center gap-1.5 text-[12.5px] font-semibold text-mute"><span class="dot" style="background: var(--color-ask)"></span>{t("Needs your approval")}</dt>
          <dd class="text-fg-2">{#if contract.approval.length}{#each contract.approval as l, i (i)}{#if i}<br />{/if}<span class:mono={l.mono}>{lineText(l)}</span>{/each}{:else}{t("Nothing: it has no tool that asks.")}{/if}<br /><span class="text-mute">{askWords}</span></dd>
        </div>
        <div class:max-lg:hidden={!allDetails}>
          <dt class="flex items-center gap-1.5 text-[12.5px] font-semibold text-mute"><span class="dot" style="background: var(--color-bad)"></span>{t("Blocked")}</dt>
          <dd class="text-fg-2">{#each contract.blocked as l, i (i)}<span class:mono={l.mono}>{lineText(l)}</span><br />{/each}{otherwiseWords(contract.otherwise, t)}</dd>
        </div>
        <div><dt class="text-[12.5px] font-semibold text-mute">{t("Thinks with")}</dt><dd class="text-fg-2">{(mKind === "local" ? t("{model}, on this computer. Nothing leaves it.", { model: modelName }) : t("{model}, on its maker's servers. What it reads goes there.", { model: modelName })).replace(/^./, (ch) => ch.toUpperCase())}</dd></div>
        <div class="contents" class:max-lg:hidden={!allDetails}>
          <div><dt class="text-[12.5px] font-semibold text-mute">{t("Run limits")}</dt><dd class="text-fg-2">{runsWords} {spendWords}</dd></div>
          {#if (look ? look.memory : c.memory)}<div><dt class="text-[12.5px] font-semibold text-mute">{t("Notebook")}</dt><dd class="text-fg-2">{contract.approval.some((l) => /write a note/.test(l.text)) ? t("Keeps notes between runs; writing one needs your approval, forgetting one doesn't.") : t("Keeps notes between runs and may write them on its own; you read and edit them on its page.")}</dd></div>{/if}
        </div>
      </dl>
      <button type="button" class="tap mt-2 -ml-2 px-2 text-[13px] hover:text-fg lg:hidden" style="color: var(--color-accent)" aria-expanded={allDetails} onclick={() => (allDetails = !allDetails)}>{allDetails ? t("Fewer details") : t("All the details")}</button>
      {/if}
      <button type="button" class="tap mt-3 -ml-2 px-2 text-[13px] hover:text-fg" style="color: var(--color-accent)" aria-expanded={sample} onclick={() => (sample = !sample)}>{sample ? t("Hide the sample") : t("Show a sample result")}</button>
      {#if sample}<div class="mt-2 rounded-lg border hairline p-3"><p class="text-[11.5px] text-mute">{t("Sample · made-up data, no service was contacted")}</p><pre class="mono mt-1 whitespace-pre-wrap text-[12.5px] text-fg-2">{sampleText}</pre></div>{/if}
      <details class="mt-3 border-t hairline pt-3" bind:open={details}>
        <summary class="tap list-none text-[13px] text-mute hover:text-fg [&::-webkit-details-marker]:hidden">{details ? "▾" : "›"} {t("Technical details")}</summary>
        <div class="mt-2 space-y-2 text-[12.5px] text-mute">
          {#if !look && preview}<p>{t("Reviewed")} <span class="mono">{preview.fingerprint}</span></p>{/if}
          <p>{t("The exact file")}:</p>
          <pre class="mono max-h-72 overflow-auto rounded-lg border hairline p-2 text-[11.5px] leading-snug text-fg-2">{look ? look.text ?? "" : preview?.text ?? ""}</pre>
        </div>
      </details>
    </div>

    <!-- Create -->
    <div class="mt-4 flex flex-wrap items-center gap-3">
      <button type="button" class="btn btn-primary !px-5 !py-3 !text-[15px]" disabled={!canCreate} onclick={() => void create()}>{creating ? t("Writing…") : look ? t("Bring {name} here", { name: Name }) : t("Create {name}", { name: Name })}</button>
      <button type="button" class="btn" onclick={onBack}>{t("Cancel")}</button>
    </div>
    {#if live.demo}<p class="mt-2 text-[13px] text-mute">{t("This is the demo: it can't make one. Garu on your own computer can.")}</p>
    {:else if noModelKey}<p class="mt-2 text-[13px]" style="color: var(--color-ask)">{t("Garu needs a key to a model before an agent can think. Add GEMINI_API_KEY to .env, or run a local model with Ollama.")}</p>
    {:else if why}<p class="mt-2 text-[13px] text-mute">{whyWords[why]?.() ?? ""}</p>
    {:else if preview?.fs && !preview.fs.exists && !preview.fs.madeByGaru}<p class="mt-2 text-[13px]" style="color: var(--color-ask)">{t("Garu can't find {path} on this computer.", { path: c.where.folder ?? "" })}</p>
    {:else if previewError}<p class="mt-2 text-[13px]" style="color: var(--color-bad)">{previewError}</p>
    {:else if !fresh}<p class="mt-2 text-[13px] text-mute">{t("Updating…")}</p>
    {:else}<p class="mt-2 text-[13px] text-mute">{t("It writes agents/{name}/Garufile.yaml. Nothing is written until you press it.", { name })}</p>{/if}
    {#if error}<p class="mt-2 text-[13px]" style="color: var(--color-bad)">{error}</p>{/if}
    {#if look?.needs?.length || look?.signIn?.length}
      <p class="mt-3 text-[13px]" style="color: var(--color-ask)">{look.signIn?.length ? t("Before it can run: sign in to {services} once. You do that on its page right after this.", { services: look.signIn.map((s) => (s === "gmail" ? "Gmail" : s === "calendar" ? "Google Calendar" : s)).join(` ${t("and")} `) }) : ""} {look.needs?.length ? t("It needs {keys} in .env on this computer.", { keys: look.needs.join(", ") }) : ""}</p>
    {/if}
    {#if dropped}<p class="mt-2 text-[11px] text-mute">{t("Late previews ignored: {n}", { n: dropped })}</p>{/if}
  </aside>
</div>
