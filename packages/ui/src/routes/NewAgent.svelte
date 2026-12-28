<script lang="ts">
  // "New agent": the questions `garu new` asks, on a page. The control room writes the Garufile with a policy
  // that starts closed and schedules it; the phone only says to do this on the computer.
  import { api, errorText, refreshCore } from "../lib/api.svelte";
  import { href } from "../lib/router.svelte";
  import { isApp } from "../lib/server.svelte";
  import Creature from "../lib/components/Creature.svelte";
  import Skeleton from "../lib/components/Skeleton.svelte";
  import type { CatalogAgent, InstallPreview, NewAgentOptions } from "../lib/types";
  import { cronLabel, cronProblem } from "../lib/format";
  import { t } from "../lib/i18n.svelte";

  let opts = $state<NewAgentOptions | null>(null);
  let loadError = $state("");
  void api.newOptions().then((o) => (opts = o)).catch((e) => (loadError = errorText(e)));

  let task = $state("");
  let kind = $state("cat");
  let name = $state("");
  let nameTouched = $state(false);
  let tagline = $state("");
  let schedule = $state("manual");
  let cron = $state("0 9 * * *");
  let model = $state("");
  let web = $state(false);
  let hosts = $state("");
  let fs = $state(true);
  let fsPath = $state("");
  let fsWrite = $state(false);
  let webhook = $state(false);
  let webhookVar = $state("");
  let cap = $state("0.05");
  let runsPerDay = $state("");
  let memory = $state(false);
  let saving = $state(false);
  // Make it only with limits the server would take: a cap at zero or above, a whole number of runs, a schedule that parses.
  const capOk = $derived(cap.trim() === "" || (/^\d*\.?\d+$/.test(cap.trim()) && Number(cap) >= 0));
  const runsOk = $derived(runsPerDay.trim() === "" || /^\d+$/.test(runsPerDay.trim()));
  const limitsOk = $derived(capOk && runsOk && (schedule !== "cron" || !cronProblem(cron.trim())));
  let error = $state("");

  // Or an agent someone shares: Garu's own catalog, or the address of a Garufile. The look before it lands is the
  // server's (what it runs here, what it may do, what it needs), the same lines `garu install` prints.
  let catalog = $state<CatalogAgent[] | null>(null);
  /** What an entry wants before it runs: the keys for .env, the sign-ins. */
  const setupWords = (c: CatalogAgent) => { const p: string[] = []; if (c.needs.length) p.push(t("{keys} in .env", { keys: c.needs.join(", ") })); if (c.signIn.length) p.push(t("a sign-in to {services}", { services: c.signIn.join(", ") })); return t("needs {what}", { what: p.join(` ${t("and")} `) }); };
  let catalogError = $state("");
  let loadingCatalog = $state(false);
  let address = $state("");
  let looking = $state(false);
  let preview = $state<InstallPreview | null>(null);
  let installError = $state("");
  let installing = $state(false);

  async function showCatalog() {
    loadingCatalog = true;
    catalogError = "";
    try { catalog = (await api.catalog()).agents; } catch (e) { catalogError = errorText(e); } finally { loadingCatalog = false; }
  }
  async function look(source: string) {
    if (!source) return;
    looking = true;
    installError = "";
    preview = null;
    try { preview = await api.installLook(source); } catch (e) { installError = errorText(e); } finally { looking = false; }
  }
  async function install() {
    if (!preview) return;
    installing = true;
    installError = "";
    try {
      const r = await api.install(preview.source);
      await refreshCore();
      location.hash = href("agent", r.name);
    } catch (e) {
      installError = errorText(e);
    } finally {
      installing = false;
    }
  }

  // The suggested name follows the face until the person types one; the folder and the webhook name follow the name.
  $effect(() => { if (opts && !nameTouched) name = opts.kinds.find((k) => k.kind === kind)?.suggested ?? ""; });
  $effect(() => { if (opts && !model) model = opts.models[0]?.model ?? ""; });
  const dir = $derived(name ? `./agents/${name}/workspace` : "./agents/<name>/workspace");
  const free = $derived(opts?.models.find((m) => m.model === model)?.cap === null && Boolean(opts?.models.some((m) => m.model === model)));
  const nameOk = $derived(/^[a-z][a-z0-9-]*$/.test(name));
  const taken = $derived(Boolean(opts?.taken.includes(name)));

  async function make() {
    error = "";
    if (!task.trim()) { error = t("Say what it should do first."); return; }
    if (!nameOk) { error = t("The name is lowercase letters, digits and hyphens, starting with a letter."); return; }
    saving = true;
    try {
      const r = await api.createAgent({
        name, kind, task: task.trim(), ...(tagline.trim() ? { tagline: tagline.trim() } : {}),
        schedule: schedule === "cron" ? { cron: cron.trim() } : schedule,
        model: model.trim(),
        web: web ? { hosts: hosts.split(",").map((h) => h.trim()).filter(Boolean) } : null,
        fs: fs ? { path: fsPath.trim() || dir, write: fsWrite ? "allow" : "ask" } : null,
        webhook: webhook ? { envVar: webhookVar.trim() || `${name.toUpperCase().replace(/-/g, "_")}_WEBHOOK_URL` } : null,
        maxCostUsd: free || cap.trim() === "" ? null : Number(cap),
        maxRunsPerDay: runsPerDay.trim() ? Number(runsPerDay) : null,
        memory,
      });
      await refreshCore();
      location.hash = href("agent", r.name);
    } catch (e) {
      error = errorText(e);
    } finally {
      saving = false;
    }
  }
</script>

<section class="space-y-5">
  <div class="rise">
    <h1 class="title">{t("New agent")}</h1>
    <p class="mt-1 text-[14px] text-fg-2">{t("A few questions, then a Garufile with a policy that starts closed: only the tools you name, writes ask first, everything else blocked.")}</p>
  </div>

  {#if isApp}
    <div class="panel p-4 text-[13.5px] text-fg-2">{t("Agents are made on your computer. Open Garu there to make one.")}</div>
  {:else if loadError}
    <div class="panel p-4 text-[13.5px]" style="color: var(--color-bad)">{loadError}</div>
  {:else if !opts}
    <Skeleton rows={6} h={56} />
  {:else}
    <div class="panel rise space-y-3 p-4">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <span class="label">{t("Or bring one that exists")}</span>
        {#if !catalog}<button type="button" class="btn" onclick={() => void showCatalog()} disabled={loadingCatalog}>{loadingCatalog ? t("Looking…") : t("Show Garu's own agents")}</button>{/if}
      </div>
      <p class="text-[13px] text-mute">{t("An agent is one file. Pick one of ours or paste the address of a Garufile someone shared; you see what it runs and what it may do before it lands.")}</p>
      {#if catalogError}<p class="text-[13px]" style="color: var(--color-bad)">{catalogError}</p>{/if}
      {#if catalog}
        <div class="grid gap-2 sm:grid-cols-2">
          {#each catalog as c (c.name)}
            <button type="button" class="tap flex items-start gap-3 rounded-lg border hairline p-3 text-left hover:bg-panel" class:opacity-60={c.here} aria-pressed={preview?.source === c.name} onclick={() => void look(c.name)}>
              {#if c.kind}<Creature kind={c.kind} size={34} />{/if}
              <span class="min-w-0">
                <span class="flex flex-wrap items-center gap-2"><span class="mono text-[13.5px]">{c.name}</span>{#if c.here}<span class="text-[11px] text-mute">{t("already here")}</span>{/if}</span>
                <span class="block text-[12.5px] text-fg-2">{c.tagline ?? c.description}</span>
                <!-- What it wants before it runs: a green "no setup" for the ones that only need a model key. -->
                {#if !c.needs.length && !c.signIn.length}<span class="tag tag-ok mt-1.5 !text-[11px]">{t("no setup")}</span>
                {:else}<span class="mt-1 block text-[11.5px] text-mute">{setupWords(c)}</span>{/if}
              </span>
            </button>
          {/each}
        </div>
      {/if}
      <form class="flex flex-wrap gap-2" onsubmit={(e) => { e.preventDefault(); void look(address.trim()); }}>
        <input class="field mono min-w-0 flex-1" bind:value={address} placeholder="github:owner/repo/agents/name/Garufile.yaml" spellcheck="false" aria-label={t("The address of a Garufile")} />
        <button type="submit" class="btn" disabled={!address.trim() || looking}>{looking ? t("Looking…") : t("Look")}</button>
      </form>
      {#if preview}
        <div class="space-y-2 rounded-lg border hairline p-3">
          <p class="text-[13.5px]"><span class="mono">{preview.name}</span>{#if preview.description} · {preview.description}{/if}</p>
          <ul class="space-y-0.5 text-[12.5px] text-fg-2">{#each preview.lines.slice(1) as l, i (i)}<li>{l}</li>{/each}</ul>
          {#if preview.taken}<p class="text-[12px]" style="color: var(--color-ask)">{t("There is already an agent called {name}.", { name: preview.name })}</p>{/if}
          <div class="flex flex-wrap items-center gap-2">
            <button type="button" class="btn btn-primary" disabled={installing || preview.taken} onclick={() => void install()}>{installing ? t("Writing…") : t("Install it")}</button>
            <span class="text-[12px] text-mute">{t("It writes agents/{name}/Garufile.yaml; edit it any time.", { name: preview.name })}</span>
          </div>
        </div>
      {/if}
      {#if installError}<p class="text-[13px]" style="color: var(--color-bad)">{installError}</p>{/if}
    </div>

    <form class="space-y-5" onsubmit={(e) => { e.preventDefault(); void make(); }}>
      <div class="panel rise space-y-4 p-4">
        <label class="block">
          <span class="label">{t("What should it do?")}</span>
          <textarea class="field mt-1 min-h-[88px] w-full" bind:value={task} placeholder={t("One or two sentences, like you'd brief a new hire.")}></textarea>
        </label>
        <div class="grid gap-4 sm:grid-cols-[auto_1fr]">
          <div>
            <span class="label">{t("Its face")}</span>
            <div class="mt-1 flex flex-wrap gap-1.5">
              {#each opts.kinds as k (k.kind)}
                <button type="button" class="rounded-full p-0.5 ring-2 transition" class:ring-fg={kind === k.kind} class:ring-transparent={kind !== k.kind} title={k.label} aria-label={k.kind} aria-pressed={kind === k.kind} onclick={() => (kind = k.kind)}>
                  <Creature kind={k.kind} size={34} />
                </button>
              {/each}
            </div>
            <p class="mt-1 max-w-[320px] text-[12px] text-mute">{opts.kinds.find((k) => k.kind === kind)?.label}</p>
          </div>
          <div class="space-y-3">
            <label class="block">
              <span class="label">{t("Name")}</span>
              <input class="field mono mt-1 w-full" bind:value={name} oninput={() => (nameTouched = true)} spellcheck="false" />
              {#if name && !nameOk}<p class="mt-1 text-[12px]" style="color: var(--color-bad)">{t("The name is lowercase letters, digits and hyphens, starting with a letter.")}</p>
              {:else if taken}<p class="mt-1 text-[12px]" style="color: var(--color-ask)">{t("There is already an agent called {name}.", { name })}</p>{/if}
            </label>
            <label class="block">
              <span class="label">{t("One line of character (optional)")}</span>
              <input class="field mt-1 w-full" bind:value={tagline} placeholder={t("shown under its name")} />
            </label>
          </div>
        </div>
      </div>

      <div class="panel rise space-y-4 p-4">
        <div class="grid gap-4 sm:grid-cols-2">
          <label class="block">
            <span class="label">{t("When should it run?")}</span>
            <select class="field mt-1 w-full" bind:value={schedule}>
              {#each opts.schedules as s (s.key)}<option value={s.key}>{s.label}</option>{/each}
              <option value="cron">{t("a cron expression I'll type")}</option>
            </select>
            {#if schedule === "cron"}<input class="field mono mt-2 w-full" bind:value={cron} aria-label={t("Cron (minute hour day month weekday)")} spellcheck="false" aria-invalid={Boolean(cronProblem(cron.trim()))} />{#if cronProblem(cron.trim())}<span class="mt-1 block text-[12px]" style="color: var(--color-bad)">{cronProblem(cron.trim())}</span>{:else}<span class="mt-1 block text-[12px] text-mute">{cronLabel(cron.trim())}</span>{/if}{/if}
          </label>
          <label class="block">
            <span class="label">{t("Which model?")}</span>
            <select class="field mt-1 w-full" bind:value={model}>
              {#each opts.models as m (m.model)}<option value={m.model}>{m.model} · {m.why}</option>{/each}
            </select>
          </label>
        </div>
      </div>

      <div class="panel rise space-y-3 p-4">
        <span class="label">{t("What may it touch?")}</span>
        <label class="flex items-start gap-2 text-[13.5px]"><input type="checkbox" class="mt-1" bind:checked={web} /><span>{t("Read from the web (APIs, pages).")}{#if web}<input class="field mt-1 w-full" bind:value={hosts} placeholder={t("hosts, comma-separated, e.g. api.github.com; empty reviews every fetch")} />{/if}</span></label>
        <label class="flex items-start gap-2 text-[13.5px]"><input type="checkbox" class="mt-1" bind:checked={fs} /><span>{t("A folder to work in.")}{#if fs}<input class="field mono mt-1 w-full" bind:value={fsPath} placeholder={dir} spellcheck="false" /><label class="mt-1 flex items-center gap-2 text-[13px] text-fg-2"><input type="checkbox" bind:checked={fsWrite} />{t("It may write there without asking each time (it still can't touch anything outside).")}</label>{/if}</span></label>
        <label class="flex items-start gap-2 text-[13.5px]"><input type="checkbox" class="mt-1" bind:checked={webhook} /><span>{t("Post to a Slack or Discord channel (always asks first).")}{#if webhook}<input class="field mono mt-1 w-full" bind:value={webhookVar} placeholder={`${name.toUpperCase().replace(/-/g, "_") || "AGENT"}_WEBHOOK_URL`} spellcheck="false" /><span class="mt-1 block text-[12px] text-mute">{t("The name of the .env variable that holds the webhook URL; add it there before it runs.")}</span>{/if}</span></label>
      </div>

      <div class="panel rise space-y-3 p-4">
        <span class="label">{t("Limits")}</span>
        <div class="grid gap-4 sm:grid-cols-2">
          {#if !free}
            <label class="block text-[13.5px]">{t("Cap per run, in dollars")}<input class="field mono mt-1 w-full" bind:value={cap} inputmode="decimal" aria-invalid={!capOk} />{#if !capOk}<span class="mt-1 block text-[12px]" style="color: var(--color-bad)">{t("A dollar amount at zero or above, or empty for no cap.")}</span>{/if}</label>
          {:else}
            <p class="text-[13px] text-mute">{t("A local model costs nothing, so there is no cap per run.")}</p>
          {/if}
          <label class="block text-[13.5px]">{t("Runs a day at most (empty = no cap)")}<input class="field mono mt-1 w-full" bind:value={runsPerDay} inputmode="numeric" aria-invalid={!runsOk} />{#if !runsOk}<span class="mt-1 block text-[12px]" style="color: var(--color-bad)">{t("A whole number, or empty for no cap.")}</span>{/if}</label>
        </div>
        <label class="flex items-start gap-2 text-[13.5px]"><input type="checkbox" class="mt-1" bind:checked={memory} /><span>{t("Keep a notebook between runs (a few short notes it writes; you read and edit them on its page).")}</span></label>
      </div>

      {#if error}<p class="text-[13px]" style="color: var(--color-bad)">{error}</p>{/if}
      <div class="flex flex-wrap items-center gap-2">
        <button type="submit" class="btn btn-primary" disabled={saving || !task.trim() || !nameOk || taken || !limitsOk}>{saving ? t("Writing…") : t("Make it")}</button>
        <a class="btn" href={href("agents")}>{t("Cancel")}</a>
        <span class="text-[12px] text-mute">{t("It writes agents/{name}/Garufile.yaml; edit it any time.", { name: name || "<name>" })}</span>
      </div>
    </form>
  {/if}
</section>
