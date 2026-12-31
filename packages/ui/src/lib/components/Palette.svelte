<script lang="ts">
  // Jump anywhere with the keyboard: ⌘K (Ctrl K elsewhere) opens a box; a few letters of an agent's name
  // or a page's land there, and any word can be searched for in the runs. Desktop only; the phone has its tabs.
  import { displayName } from "../text";
  import { tick } from "svelte";
  import { live } from "../api.svelte";
  import { href } from "../router.svelte";
  import { t } from "../i18n.svelte";
  import Mark from "./Mark.svelte";
  import { palette, openPalette, closePalette } from "../palette.svelte";
  import { agentKeys, matchRank } from "../jump";

  type Item = { id: string; label: string; hint: string; keys: string; to: string; agent?: { name: string; status: string } };

  let q = $state("");
  let cursor = $state(0);
  let input = $state<HTMLInputElement | null>(null);

  const pages = $derived<Item[]>([
    { id: "page:home", label: t("Home"), hint: t("what needs you, what happened"), keys: "", to: href("home") },
    { id: "page:inbox", label: t("Inbox"), hint: t("the asks waiting for you"), keys: "", to: href("inbox") },
    { id: "page:agents", label: t("Agents"), hint: t("every agent at a glance"), keys: "schedule schedules", to: href("agents") },
    { id: "page:runs", label: t("Runs"), hint: t("every run, searchable"), keys: "", to: href("runs") },
    { id: "page:cost", label: t("Cost"), hint: t("what the agents cost"), keys: "", to: href("cost") },
    { id: "page:new", label: t("New agent"), hint: t("say what to delegate; Garu shows the file first"), keys: "", to: href("new") },
    { id: "page:settings", label: t("Settings"), hint: t("the control room's facts"), keys: "", to: href("settings") },
    { id: "page:help", label: t("Help"), hint: t("how Garu works, in plain words"), keys: "", to: href("help") },
  ].map((p) => ({ ...p, keys: p.hint.toLowerCase() })));
  // An agent matches by name, by the words of its job (description, tagline, tools, tool ids, prompt) or by its
  // letters in order; the better match comes first, and the agents come before the search of the runs.
  const items = $derived.by(() => {
    const agents: Item[] = live.agents.map((a) => ({ id: `agent:${a.name}`, label: displayName(a.name), hint: a.description, keys: agentKeys(a), to: href("agent", a.name), agent: { name: a.name, status: a.status } }));
    const all = [...agents, ...pages];
    const needle = q.trim().toLowerCase();
    if (!needle) return all.slice(0, 12);
    const search: Item = { id: "search", label: t("Search the runs for “{q}”", { q: q.trim() }), hint: t("what the agents read, wrote and were asked"), keys: "", to: `${href("runs")}?q=${encodeURIComponent(q.trim())}` };
    const ranked = all.map((i) => ({ i, r: matchRank(i.label, i.keys, needle) })).filter((x): x is { i: Item; r: 0 | 1 | 2 } => x.r !== null).sort((a, b) => a.r - b.r || Number(Boolean(b.i.agent)) - Number(Boolean(a.i.agent)));
    return [...ranked.map((x) => x.i).slice(0, 11), search];
  });
  const active = $derived(items[cursor]);

  function go(i: Item) {
    palette.open = false;
    q = "";
    location.hash = i.to;
  }
  $effect(() => { if (palette.open) { q = ""; cursor = 0; void tick().then(() => input?.focus()); } });
  function onWindowKey(e: KeyboardEvent) {
    if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === "k") {
      e.preventDefault();
      if (palette.open) closePalette(); else openPalette();
      if (palette.open) { q = ""; cursor = 0; void tick().then(() => input?.focus()); }
    } else if (palette.open && e.key === "Escape") {
      e.preventDefault();
      closePalette();
    }
  }
  function onInputKey(e: KeyboardEvent) {
    if (e.key === "ArrowDown") { e.preventDefault(); cursor = Math.min(items.length - 1, cursor + 1); }
    else if (e.key === "ArrowUp") { e.preventDefault(); cursor = Math.max(0, cursor - 1); }
    else if (e.key === "Enter") { e.preventDefault(); const i = items[cursor]; if (i) go(i); }
  }
</script>

<svelte:window onkeydown={onWindowKey} />

{#if palette.open}
  <div class="fixed inset-0 z-50 flex items-start justify-center p-4 pt-[12vh]" style="background: rgba(0,0,0,.45)" role="presentation" onclick={closePalette}>
    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
    <div class="panel-raised w-full max-w-[560px] overflow-hidden" role="dialog" aria-modal="true" aria-label={t("Jump to")} tabindex="-1" onclick={(e) => e.stopPropagation()}>
      <input bind:this={input} class="field !min-h-[52px] !rounded-none !border-0 !border-b hairline !text-[15px]" placeholder={t("An agent or a page; Esc closes")} aria-label={t("Jump to")} bind:value={q} oninput={() => (cursor = 0)} onkeydown={onInputKey} role="combobox" aria-expanded="true" aria-controls="jump-list" aria-activedescendant={active ? `jump-${active.id}` : undefined} aria-autocomplete="list" autocomplete="off" spellcheck="false" />
      <ul id="jump-list" role="listbox" class="max-h-[50vh] overflow-y-auto py-1">
        {#each items as i, k (i.id)}
          <li id={`jump-${i.id}`} role="option" aria-selected={k === cursor}>
            <button type="button" class="flex w-full items-center gap-3 px-4 py-2 text-left text-[14px]" class:bg-panel-3={k === cursor} tabindex="-1" onmouseenter={() => (cursor = k)} onclick={() => go(i)}>
              {#if i.agent}<Mark name={i.agent.name} size={22} status={i.agent.status} />{:else}<span class="w-[22px] text-center text-mute" aria-hidden="true">→</span>{/if}
              <span class="min-w-0 flex-1 truncate">{i.label}</span>
              <span class="min-w-0 max-w-[55%] truncate text-[12px] text-mute">{i.hint}</span>
            </button>
          </li>
        {:else}
          <li class="px-4 py-3 text-[13px] text-mute">{t("Nothing matches.")}</li>
        {/each}
      </ul>
    </div>
  </div>
{/if}
