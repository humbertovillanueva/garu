<script lang="ts">
  // "New agent": describe the task, or pick a ready-made agent or one of four things to build; then one screen that
  // says, before anything is written, what the agent will do next, what it may touch without you, and where the
  // result lands. The phone only says to do this on the computer.
  import { api, errorText } from "../lib/api.svelte";
  import { href, route } from "../lib/router.svelte";
  import { isApp } from "../lib/server.svelte";
  import Skeleton from "../lib/components/Skeleton.svelte";
  import Pick from "../lib/components/newagent/Pick.svelte";
  import Adjust from "../lib/components/newagent/Adjust.svelte";
  import type { NewAgentOptions } from "../lib/types";
  import type { Start } from "../lib/newAgent";
  import { t } from "../lib/i18n.svelte";
  import { untrack } from "svelte";

  let opts = $state<NewAgentOptions | null>(null);
  let loadError = $state("");
  void api.newOptions().then((o) => (opts = o)).catch((e) => (loadError = errorText(e)));

  const START_KEY = "garu.newagent";
  let start = $state<Start | null>(null);
  // The sentence lives here, above both screens, so Back, a change of path or a failed look never loses it. Home's
  // composer leaves its draft under garu.draft; a sentence typed here is kept the same way while the page is open.
  let sentence = $state("");
  let restored = $state(false);
  $effect(() => {
    if (restored) return;
    restored = true;
    try {
      const d = JSON.parse(sessionStorage.getItem("garu.draft") ?? "null") as { text?: string } | null;
      if (d?.text) sentence = d.text;
      const s = JSON.parse(sessionStorage.getItem(START_KEY) ?? "null") as (Start & { sentence?: string }) | null;
      if (s && route.query["step"] === "adjust") { start = s; if ("sentence" in s && s.sentence) sentence = s.sentence; }
    } catch { /* nothing to restore */ }
  });
  // The second screen has its own address, so the browser's Back returns to the first with the sentence intact.
  function begin(s: Start) {
    try { sessionStorage.setItem(START_KEY, JSON.stringify(s)); } catch { /* fine */ }
    start = s;
    if (route.query["step"] !== "adjust") location.hash = `${href("new")}?step=adjust`;
  }
  // Only the address decides: Back (or a typed address) without the step closes the second screen.
  $effect(() => { const step = route.query["step"]; untrack(() => { if (step !== "adjust" && start) start = null; }); });

  // Home's starters open straight on the ready-made agent they name: once per address, so a failed look is not retried
  // in a loop and Back from that agent's screen lands on the first screen instead of reopening it.
  let looking = $state<string | null>(null);
  let lookError = $state("");
  let openedPick = "";
  $effect(() => { const pick = route.query["pick"]; const ready = Boolean(opts); untrack(() => { if (pick && ready && pick !== openedPick) { openedPick = pick; void openCatalog(pick); } }); });
  async function openCatalog(source: string) {
    looking = source; lookError = "";
    try { const look = await api.installLook(source); begin({ kind: "catalog", look }); } catch (e) { lookError = errorText(e); } finally { looking = null; }
  }
  const scratchName = $derived(opts?.kinds.find((k) => k.kind === "cat")?.suggested ?? "pip");
</script>

<section class="mx-auto max-w-[1180px]">
  {#if isApp}
    <div class="rise"><p class="text-[13px] text-mute">{t("New agent")}</p><h1 class="display mt-1 max-sm:text-[28px]">{t("What would you like to delegate?")}</h1></div>
    <div class="panel mt-5 p-4 text-[13.5px] text-fg-2">{t("Agents are made on your computer. Open Garu there to make one.")}</div>
  {:else if loadError}
    <div class="panel p-4 text-[13.5px]" style="color: var(--color-bad)">{loadError}</div>
  {:else if !opts}
    <Skeleton rows={6} h={56} />
  {:else if start}
    {#key start}<Adjust {start} {opts} {scratchName} onBack={() => history.back()} />{/key}
  {:else}
    <Pick {opts} bind:sentence {looking} {lookError}
      onTemplate={(template, said) => begin({ kind: "template", template, sentence, said })}
      onCatalog={(name) => void openCatalog(name)}
      onOwn={(said) => begin({ kind: "own", sentence, said })}
      onScratch={() => begin({ kind: "own", sentence: "", said: null })} />
  {/if}
</section>
