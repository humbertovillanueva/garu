<script lang="ts">
  import { tick } from "svelte";
  import { haptic } from "../native";
  /**
   * One paused tool call, shown as the thing it is: an email looks like an email,
   * a file write shows the file, a command shows the command. Approve or Decline.
   */
  import { api, live, refreshCore, errorText, agentByName } from "../api.svelte";
  import { KIND_COLOR, NO_FACE_COLOR } from "../colors";
  import { href } from "../router.svelte";
  import { until, when } from "../format";
  import Mark from "./Mark.svelte";
  import type { ApprovalRequest, WriteDiff } from "../types";
  import { announce } from "../a11y.svelte";
  import { t } from "../i18n.svelte";
  import { describeAsk, grantWords } from "../asks";
  import { coveredByGrant } from "../bulk";
  import { editingAsks } from "../editing.svelte";
  import { displayName } from "../text";
  /** This card's element: where focus goes next is decided from its neighbours. */
  let cardEl = $state<HTMLElement | null>(null);

  let { req, compact = false, selected = false }: { req: ApprovalRequest; compact?: boolean; selected?: boolean } = $props();
  /** For the inbox's keyboard: a and d go the same way as the buttons, confirmation included (a second a confirms). */
  export function approve(): void { if (!busy && !editing) onPrimary(); }
  export function decline(): Promise<void> { return decide(false); }
  /** The card is being edited: a bulk yes must not take the original text out from under the edit. */
  export function isEditing(): boolean { return editing; }
  let busy = $state(false);
  let error = $state<string | null>(null);
  let showRaw = $state(false);
  // The draft folds to two lines; a tap unfolds it. Editing always shows the whole thing.
  let unfolded = $state(false);
  const color = $derived.by(() => { const k = agentByName(req.agent)?.persona?.kind; return k ? KIND_COLOR[k] : NO_FACE_COLOR; });
  // The first recipient's name, so the header can say who the email is to.
  const firstTo = $derived.by(() => { const x = (list("to") ?? list("recipients") ?? [])[0]; if (!x) return ""; const pp = person(x); return pp.name || pp.addr; });
  let declining = $state(false);
  let note = $state("");
  // Fix and go: the text of a draft, a message or a note can be edited in place and approved as edited.
  // The agent's tool gets your version, the log says so, and a rule that would block it still does.
  let editing = $state(false);
  // On a phone, a swipe reveals: right arms the yes (the button lights up and takes focus; one press decides), left
  // opens the decline. The card follows the finger and tints toward the answer; let go early and it settles back. A
  // swipe alone never decides anything. Mouse and trackpad never swipe (they'd fight with text selection), and nothing
  // swipes while you edit.
  const coarse = typeof window !== "undefined" && window.matchMedia("(pointer: coarse)").matches;
  let dx = $state(0);
  let swiping = $state(false);
  let startX = 0, startY = 0, pointerId = -1;
  const SWIPE = 96;
  function onPointerDown(e: PointerEvent) {
    // Not from a control, and not from a block that scrolls on its own (a diff, a long body): those keep their gesture.
    const from = e.target as HTMLElement;
    if (!coarse || busy || editing || e.pointerType === "mouse" || from.closest("button, a, input, textarea, select") || [...(function* () { for (let el: HTMLElement | null = from; el && el !== cardEl; el = el.parentElement) yield el; })()].some((el) => el.scrollWidth > el.clientWidth + 2 && /auto|scroll/.test(getComputedStyle(el).overflowX))) return;
    startX = e.clientX; startY = e.clientY; pointerId = e.pointerId; swiping = true;
    try { cardEl?.setPointerCapture(e.pointerId); } catch { /* not every target can capture */ }
  }
  function onPointerMove(e: PointerEvent) {
    if (!swiping || e.pointerId !== pointerId) return;
    const mx = e.clientX - startX, my = e.clientY - startY;
    if (Math.abs(my) > 24 && Math.abs(my) > Math.abs(mx)) { swiping = false; dx = 0; return; } // a scroll, not a swipe
    dx = Math.max(-160, Math.min(160, mx));
  }
  function onPointerUp(e: PointerEvent) {
    if (!swiping || e.pointerId !== pointerId) return;
    swiping = false;
    const d = dx; dx = 0;
    if (d > SWIPE) { armed = true; void haptic("light"); void tick().then(() => primaryEl?.focus()); }
    else if (d < -SWIPE) declining = true;
  }
  // The yes, armed by a swipe: lit until pressed or until the card is touched elsewhere.
  let armed = $state(false);
  let primaryEl = $state<HTMLButtonElement | null>(null);
  // A yes that sends, posts or runs something asks once more; a draft or a note does not (nothing leaves).
  let confirming = $state(false);
  let moreOpen = $state(false);
  let moreEl = $state<HTMLElement | null>(null);
  // The opened permission scrolls clear of the phone's tab bar, so its button is never under it.
  $effect(() => { if (!moreOpen || !moreEl) return; void tick().then(() => { const r = moreEl!.getBoundingClientRect(); const bar = document.querySelector("nav.phonebar"); const navTop = bar && getComputedStyle(bar).display !== "none" && bar.getBoundingClientRect().height > 0 ? bar.getBoundingClientRect().top : innerHeight; if (r.bottom > navTop - 8) scrollBy({ top: r.bottom - navTop + 16, behavior: "instant" }); }); });
  function onPrimary() {
    if (consequential && !confirming) { confirming = true; return; }
    confirming = false;
    void decide(true);
  }
  // A yes for a tool whose server has no live sign-in would only fail at the call: offer the reconnect instead.
  const owner = $derived(agentByName(req.agent));
  const downServer = $derived(owner?.availability?.reasons.find((r) => r.kind === "signin" && r.server === req.tool.split(".")[0]) ?? null);
  let reconnecting = $state(false);
  async function reconnect() {
    if (!downServer?.server || reconnecting) return;
    const tab = window.open("", "_blank");
    reconnecting = true; error = null;
    try { const { url } = await api.signIn(req.agent, downServer.server); if (tab) tab.location.href = url; else window.location.assign(url); }
    catch (e) { tab?.close(); error = errorText(e); }
    finally { reconnecting = false; }
  }
  let draft = $state<Record<string, string>>({});
  function startEdit() { draft = Object.fromEntries(editable.map((k) => [k, a[k] as string])); editing = true; declining = false; }
  // The page knows which asks are under edit: a bulk yes goes stale on one, a permission from another card waits for it.
  $effect(() => { if (editing) editingAsks.add(req.id); else editingAsks.delete(req.id); });
  $effect(() => () => editingAsks.delete(req.id));
  async function decide(approve: boolean, forDuration?: string) {
    if (busy) return; // a second tap, or Enter pressed twice in the note, decides nothing
    busy = true; error = null;
    try {
      await api.decide(req.id, approve, forDuration, approve ? undefined : note.trim() || undefined, approve && edited ? { ...a, ...draft } : undefined);
      void haptic(approve ? "success" : "warning");
      // The card leaves now instead of when the live stream catches up, so it can't be tapped again.
      // It stays busy until then: there is nothing left to decide on it. Say what happened, and move
      // focus to the next card (or the page), since the button that had it is about to disappear.
      announce(approve ? t("Approved: {agent}, {object}", { agent: displayName(req.agent), object }) : t("Declined: {agent}, {object}", { agent: displayName(req.agent), object }));
      const next = (cardEl?.nextElementSibling ?? cardEl?.previousElementSibling)?.querySelector<HTMLElement>("button") ?? document.querySelector<HTMLElement>("main");
      live.pending = live.pending.filter((p) => p.id !== req.id);
      live.tick++;
      void tick().then(() => next?.focus({ preventScroll: true }));
      void refreshCore().catch(() => {});
    } catch (e) { error = errorText(e); busy = false; }
  }
  function onNoteKey(e: KeyboardEvent) {
    if (e.key === "Enter") { e.preventDefault(); void decide(false); }
    if (e.key === "Escape") { declining = false; note = ""; }
  }
  const scopeKey = $derived(["path", "url", "to", "recipient", "recipients", "channel", "command", "cmd", "query", "agent"].find((k) => a[k] !== undefined && a[k] !== null && (typeof a[k] !== "object" || Array.isArray(a[k]))));
  const SCOPE_WORD: Record<string, string> = $derived({ path: t("file"), url: t("address"), to: t("recipient"), recipient: t("recipient"), recipients: t("recipient"), channel: t("channel"), command: t("command"), cmd: t("command"), query: t("search"), agent: t("agent") });
  const scope = $derived(scopeKey ? SCOPE_WORD[scopeKey] ?? scopeKey : "");

  const tool = $derived(req.tool.split(".").slice(1).join(".") || req.tool);
  const a = $derived(req.args as Record<string, unknown>);
  const str = (k: string) => (typeof a[k] === "string" ? (a[k] as string) : undefined);
  const list = (k: string) => (Array.isArray(a[k]) ? (a[k] as unknown[]).map(String) : typeof a[k] === "string" ? [a[k] as string] : undefined);
  // "Lena Ortiz <lena@example.com>" → the name as words, the address under it.
  const person = (x: string) => { const m = /^\s*"?([^"<]*?)"?\s*<([^<>\s]+)>\s*$/.exec(x); return m && m[1] ? { name: m[1], addr: m[2]! } : { name: "", addr: x }; };

  type Shape = "email" | "post" | "file" | "command" | "ask" | "note" | "generic";
  const shape = $derived.by((): Shape => {
    if (req.tool === "garu.ask" && str("agent") && str("message")) return "ask";
    if ((req.tool === "garu.remember" || req.tool === "garu.forget") && str("note")) return "note";
    if (/send|mail|message|reply|draft/i.test(tool) && (a["to"] || a["subject"] || a["body"] || a["recipients"])) return "email";
    if (/post|publish|message|notify|announce|say|chat/i.test(tool) && (str("text") || str("message") || str("content"))) return "post";
    if (/write|edit|create|append|save/i.test(tool) && (str("path") || str("file") || str("filename")) && (str("content") || str("text"))) return "file";
    if (/exec|shell|command|run|bash|terminal/i.test(tool) && (str("command") || str("cmd"))) return "command";
    return "generic";
  });
  const EDITABLE: Record<string, string[]> = { email: ["subject", "body", "text", "message"], post: ["text", "message", "content"], note: ["note"], ask: ["message"] };
  const editable = $derived((EDITABLE[shape] ?? []).filter((k) => typeof a[k] === "string"));
  const edited = $derived(editing && editable.some((k) => draft[k] !== a[k]));
  const filePath = $derived(str("path") ?? str("file") ?? str("filename") ?? "");
  const fileName = $derived(filePath.split("/").pop() ?? filePath);
  const content = $derived(str("content") ?? str("text") ?? "");
  const postText = $derived(str("text") ?? str("message") ?? str("content") ?? "");
  const postTo = $derived(str("channel") ?? str("room") ?? str("chat_id") ?? str("recipient"));
  // What the card is about, in words shared with Home's brief: the thing, the verb, what a yes does and what happens then.
  const words = $derived(describeAsk({ tool: req.tool, args: a }, t));
  // The wider permission in the same words the Inbox will show once it is given: who may do what, how narrowly, how long.
  const grantScope = $derived(scopeKey ? { key: scopeKey, value: a[scopeKey] } : null);
  const grantSentence = $derived(grantWords({ agent: req.agent, tool: req.tool, scope: grantScope, durationMs: 24 * 3_600_000 }, t));
  /** The other asks already waiting that this permission would answer yes to at once (the server does that the moment it is given). */
  const covered = $derived(coveredByGrant({ id: req.id, agent: req.agent, tool: req.tool, args: a }, live.pending, scopeKey));
  const alsoCovered = $derived(covered.length);
  // One of those under edit on its own card: the permission would approve the model's original text, so it waits.
  const coveredEditing = $derived(covered.filter((id) => editingAsks.has(id)).length);
  const askAgent = $derived(str("agent") ?? "");
  const object = $derived(words.object);
  const _objectUnused = $derived(shape === "file" ? fileName : shape === "email" ? (firstTo ? t("an email to {to}", { to: firstTo }) : t("an email")) : shape === "post" ? (postTo ? t("a message to {to}", { to: postTo }) : t("a message")) : shape === "command" ? t("a command") : shape === "ask" ? t("a question for {agent}", { agent: askAgent }) : shape === "note" ? t("a note") : req.tool);
  const verb = $derived(words.verb);
  // A yes that sends, posts or runs something asks once more; a draft or a note does not (nothing leaves).
  const consequential = $derived(words.shape === "command" || words.shape === "post" || (words.shape === "email" && !/draft/i.test(tool)));
  const _verbUnused = $derived(shape === "email" ? (/draft/i.test(tool) ? t("wants to draft") : t("wants to send")) : shape === "post" ? t("wants to post") : shape === "file" ? t("wants to write") : shape === "command" ? t("wants to run") : shape === "ask" ? t("wants to ask") : shape === "note" ? (req.tool === "garu.forget" ? t("wants to forget") : t("wants to remember")) : t("wants to call"));

  // For a file write: what would actually change. Unchanged lines collapse to a little context; tap to see everything.
  let diff = $state<WriteDiff | null>(null);
  let wholeFile = $state(false);
  $effect(() => { if (shape === "file") api.diff(req.id).then((d) => (diff = d)).catch(() => (diff = { error: "n/a" })); });
  const CONTEXT = 2;
  type Row = { t: "=" | "+" | "-" | "…"; s: string; n?: number };
  const rows = $derived.by((): Row[] => {
    const lines = diff?.lines;
    if (!lines) return [];
    if (wholeFile) return lines;
    const keep = new Set<number>();
    lines.forEach((l, i) => { if (l.t !== "=") for (let k = i - CONTEXT; k <= i + CONTEXT; k++) keep.add(k); });
    const out: Row[] = [];
    let skipping = 0;
    lines.forEach((l, i) => {
      if (keep.has(i)) { if (skipping) { out.push({ t: "…", s: "", n: skipping }); skipping = 0; } out.push(l); }
      else skipping++;
    });
    if (skipping) out.push({ t: "…", s: "", n: skipping });
    return out;
  });
  const diffReady = $derived(Boolean(diff?.lines));
  const changeLabel = $derived.by(() => {
    if (!diff?.lines) return "";
    if (diff.isNew) return t("new file · {n} lines", { n: diff.added ?? 0 });
    if (!diff.added && !diff.removed) return t("no change");
    return t("+{added} −{removed} · {before} lines before", { added: diff.added ?? 0, removed: diff.removed ?? 0, before: diff.lines.length - (diff.added ?? 0) });
  });
</script>

<div bind:this={cardEl} class="panel lift rise overflow-hidden" role="group" aria-label="{req.agent}: {object}" onpointerdown={onPointerDown} onpointermove={onPointerMove} onpointerup={onPointerUp} onpointercancel={onPointerUp}
     style="border-color: {selected ? 'var(--color-ask)' : 'var(--color-line-2)'}; {selected ? 'outline: 2px solid var(--color-ask); outline-offset: 2px;' : ''} transform: translateX({dx}px); transition: {swiping ? 'none' : 'transform .22s ease, box-shadow .22s ease'}; {dx ? `box-shadow: inset ${dx > 0 ? 4 : -4}px 0 0 color-mix(in oklab, ${dx > 0 ? 'var(--color-ok)' : 'var(--color-bad)'} ${Math.min(100, Math.round(Math.abs(dx) / SWIPE * 100))}%, transparent)` : ''}; touch-action: pan-y">
  <div class="flex items-center gap-4 px-5 pt-5">
    <Mark name={req.agent} size={compact ? 40 : 52} status="waiting" />
    <div class="min-w-0 flex-1">
      <div class="text-[18px] font-bold leading-snug tracking-tight [overflow-wrap:anywhere]">
        <a href={href("agent", req.agent)} class="hover:underline" style="color: {color}">{displayName(req.agent)}</a>
        <span> {verb} </span>
        {#if shape === "generic"}<span class="mono text-[15px]">{tool}</span>{:else}<span class:mono={shape === "file"}>{object}</span>{/if}
      </div>
      <div class="mt-0.5 flex flex-wrap items-center gap-x-2 text-[13px] text-mute">
        <span>{req.reason}</span>
        <span aria-hidden="true">·</span><span>{t("asked {when}", { when: when(req.createdAt) })}</span>
        <span aria-hidden="true">·</span><span>{t("expires {until}", { until: until(req.expiresAt) })}</span>
      </div>
    </div>
  </div>

  <div class="px-5 pt-4">
    {#if shape === "email"}
      <div class="overflow-hidden rounded-lg border hairline bg-bg/60">
        <div class="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 border-b hairline px-3 py-2 text-[13px]">
          <!-- Every address in full, one per line: who it goes to is what you're approving. -->
          {#snippet people(xs: string[])}<span class="min-w-0 space-y-1 [overflow-wrap:anywhere]">{#each xs.map(person) as p}<span class="block">{#if p.name}<span class="block">{p.name}</span>{/if}<span class="mono block {p.name ? 'text-[12px] text-mute' : ''}">{p.addr}</span></span>{/each}</span>{/snippet}
          <span class="text-mute">{t("To")}</span>{@render people(list("to") ?? list("recipients") ?? [])}
          {#if list("cc")?.length}<span class="text-mute">{t("Cc")}</span>{@render people(list("cc")!)}{/if}
          {#if str("subject")}<span class="text-mute">{t("Subject")}</span><span class="min-w-0 font-medium [overflow-wrap:anywhere]">{str("subject")}</span>{/if}
        </div>
        {#if editing}
          {#each editable as k (k)}<textarea class="field w-full resize-y rounded-none border-0 px-3 py-3 text-[13px] leading-relaxed" rows={k === "subject" ? 1 : 8} aria-label={k} bind:value={draft[k]}></textarea>{/each}
        {:else}
          <div class="px-3 py-3">
            {#if unfolded}
              <pre class="whitespace-pre-wrap text-[14px] leading-relaxed text-fg-2 [overflow-wrap:anywhere]" style="font-family: inherit">{str("body") ?? str("text") ?? str("message") ?? ""}</pre>
            {:else}
              <!-- Folded: the words run on, so two lines hold the gist instead of a greeting and a blank line. -->
              <p class="fold m-0 text-[14px] leading-relaxed text-fg-2 [overflow-wrap:anywhere]">{(str("body") ?? str("text") ?? str("message") ?? "").replace(/\s*\n\s*/g, " ")}</p>
            {/if}
            {#if ((str("body") ?? str("text") ?? str("message") ?? "").length > 160 || (str("body") ?? "").includes("\n"))}<button class="tap mt-1.5 text-[13px] hover:text-fg" style="color: var(--color-accent)" aria-expanded={unfolded} onclick={() => (unfolded = !unfolded)}>{unfolded ? t("fold the draft") : t("read the whole draft")}</button>{/if}
          </div>
        {/if}
      </div>
    {:else if shape === "file"}
      <div class="overflow-hidden rounded-lg border hairline bg-bg/60">
        <div class="flex items-center gap-2 border-b hairline px-3 py-1.5 text-[11.5px] text-mute">
          <span class="mono min-w-0 [overflow-wrap:anywhere]">{filePath}</span>
          <span class="ml-auto flex-none">{diffReady ? changeLabel : ((n) => n === 1 ? t("1 line · {chars} chars", { chars: content.length }) : t("{lines} lines · {chars} chars", { lines: n, chars: content.length }))(content.split("\n").length)}</span>
        </div>
        {#if diffReady}
          <pre class="mono max-h-64 overflow-auto px-0 py-2 text-[12.5px] leading-relaxed">{#each rows as r}<div class="diffline" data-t={r.t}>{#if r.t === "…"}<button class="tap w-full py-1.5 text-left text-mute" onclick={() => (wholeFile = true)}><span aria-hidden="true">⋯ </span>{r.n === 1 ? t("1 unchanged line") : t("{n} unchanged lines", { n: r.n ?? 0 })}</button>{:else}<span class="sign">{r.t === "=" ? " " : r.t}</span>{r.s}{/if}</div>{/each}</pre>
          {#if wholeFile && (diff?.unchanged ?? 0) > 0}<button class="tap border-t hairline px-3 py-1.5 text-[11.5px] text-mute hover:text-fg" onclick={() => (wholeFile = false)}>{t("show only the change")}</button>{/if}
        {:else}
          {#if diff?.secret}<p class="border-b hairline px-3 py-2 text-[12px] text-mute">{t("This file holds secrets, so the current one isn't shown; below is what {agent} wants to write.", { agent: req.agent })}</p>
          {:else if diff?.outside}<p class="border-b hairline px-3 py-2 text-[12px] text-mute">{t("This path is outside the project folder, so the current file isn't shown; below is what {agent} wants to write.", { agent: req.agent })}</p>{/if}
          <pre class="mono max-h-56 overflow-auto whitespace-pre-wrap px-3 py-3 text-[12.5px] leading-relaxed text-fg-2">{content}</pre>
        {/if}
      </div>
    {:else if shape === "post"}
      <div class="overflow-hidden rounded-lg border hairline bg-bg/60">
        <div class="flex flex-wrap items-center gap-x-3 border-b hairline px-3 py-1.5 text-[11.5px] text-mute">
          <span>{postTo ? t("to {to}", { to: postTo }) : t("message")}</span>
          <span class="ml-auto flex-none">{((n) => n === 1 ? t("1 line · {chars} chars", { chars: postText.length }) : t("{lines} lines · {chars} chars", { lines: n, chars: postText.length }))(postText.split("\n").length)}</span>
        </div>
        {#if editing}
          {#each editable as k (k)}<textarea class="field w-full resize-y rounded-none border-0 px-3 py-3 text-[13px] leading-relaxed" rows={8} aria-label={k} bind:value={draft[k]}></textarea>{/each}
        {:else}
          <pre class="max-h-64 overflow-auto whitespace-pre-wrap px-3 py-3 text-[13px] leading-relaxed text-fg-2" style="font-family: inherit">{postText}</pre>
        {/if}
      </div>
    {:else if shape === "ask"}
      <div class="overflow-hidden rounded-lg border hairline bg-bg/60">
        <div class="flex flex-wrap items-center gap-x-3 border-b hairline px-3 py-1.5 text-[11.5px] text-mute">
          <span>{t("to {agent}, who answers with its own tools, under its own rules", { agent: askAgent })}</span>
        </div>
        <pre class="max-h-64 overflow-auto whitespace-pre-wrap px-3 py-3 text-[13px] leading-relaxed text-fg-2" style="font-family: inherit">{str("message")}</pre>
      </div>
    {:else if shape === "note"}
      <div class="overflow-hidden rounded-lg border hairline bg-bg/60">
        <div class="flex flex-wrap items-center gap-x-3 border-b hairline px-3 py-1.5 text-[11.5px] text-mute">
          <span>{req.tool === "garu.forget" ? t("a line it would drop from its notebook") : t("a line in its notebook, shown to it at the start of every run")}</span>
        </div>
        {#if editing}
          <textarea class="field w-full resize-y rounded-none border-0 px-3 py-3 text-[13px] leading-relaxed" rows={3} aria-label="note" bind:value={draft["note"]}></textarea>
        {:else}
          <pre class="max-h-64 overflow-auto whitespace-pre-wrap px-3 py-3 text-[13px] leading-relaxed text-fg-2" style="font-family: inherit">{str("note")}</pre>
        {/if}
      </div>
    {:else if shape === "command"}
      <pre class="mono overflow-auto rounded-lg border hairline bg-bg/60 px-3 py-3 text-[12.5px] text-fg-2"><span class="text-mute">$ </span>{str("command") ?? str("cmd")}</pre>
    {:else}
      <div class="overflow-hidden rounded-lg border hairline bg-bg/60">
        <table class="w-full text-[12.5px]">
          <tbody>
            {#each Object.entries(a) as [k, v]}
              <tr class="border-b hairline last:border-0 align-top">
                <td class="mono whitespace-nowrap px-3 py-1.5 text-mute">{k}</td>
                <td class="mono w-full whitespace-pre-wrap px-3 py-1.5 text-fg-2 [overflow-wrap:anywhere]">{typeof v === "string" ? v : JSON.stringify(v)}</td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    {/if}
    {#if shape !== "generic"}
      <button class="tap mt-2 -ml-2 min-w-11 justify-center px-2 text-[12px] text-mute hover:text-fg" aria-expanded={showRaw} onclick={() => (showRaw = !showRaw)}>{showRaw ? t("Hide details") : t("Details")}</button>
      {#if showRaw}<div class="mt-1 rounded-md bg-bg/60 p-2 text-[11.5px] text-mute"><div class="mb-1">{t("tool")}: <span class="mono">{req.tool}</span></div><pre class="mono max-h-40 overflow-auto whitespace-pre-wrap break-all">{JSON.stringify(req.args, null, 2)}</pre></div>{/if}
    {/if}
    <!-- What a yes does, before the button that does it; or what stands in the way. -->
    <p class="mt-3 text-[13px] text-fg-2">{downServer ? t("{server} needs a sign-in before this can go.", { server: downServer.server ?? "" }) : words.consequence}</p>
  </div>

  <div class="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2 px-5 pb-5">
    {#if downServer}
      <button class="btn btn-primary !px-5 !py-3 !text-[15px]" disabled={busy || reconnecting} onclick={reconnect}>{reconnecting ? t("Waiting for the other tab…") : t("Reconnect {server}", { server: downServer.server ?? "" })}</button>
    {:else if confirming}
      <span class="text-[14px] font-medium">{t("Go ahead?")}</span>
      <button class="btn btn-ok !px-5 !py-3 !text-[15px]" disabled={busy} onclick={onPrimary}>{t("Yes, {action}", { action: words.primary.toLowerCase() })}</button>
      <button class="btn !py-3 !text-[15px]" disabled={busy} onclick={() => (confirming = false)}>{t("Not yet")}</button>
    {:else}
      <button bind:this={primaryEl} class="btn btn-ok !px-6 !py-3 !text-[15px]" class:armed disabled={busy} onclick={onPrimary} onblur={() => (armed = false)}>{edited ? t("{action} as edited", { action: words.primary }) : words.primary}</button>
    {/if}
    {#if !declining && !confirming}
      <button class="btn btn-bad !py-3 !text-[15px]" disabled={busy} onclick={() => (declining = true)}>{t("Decline")}</button>
    {/if}
    {#if editing}
      <button class="tap text-[13.5px] hover:text-fg" style="color: var(--color-accent)" disabled={busy} onclick={() => (editing = false)}>{t("Keep the original")}</button>
    {:else if !confirming}
      {#if editable.length}<button class="tap min-w-11 justify-center px-2 text-[13.5px] hover:text-fg" style="color: var(--color-accent)" disabled={busy} onclick={startEdit}>{shape === "email" ? t("Edit the draft") : t("Edit")}</button>{/if}
      <!-- The wider permission sits behind More, with its scope spelled out, so it is never the quick tap. -->
      {#if !downServer && !editing}
        <!-- An inline disclosure, not a floating panel: the card grows, so every word and the button stay reachable on any screen. -->
        <details class="more basis-full" bind:open={moreOpen}>
          <summary class="tap -ml-2 inline-flex min-w-11 list-none items-center justify-center px-2 text-[13.5px] text-mute hover:text-fg [&::-webkit-details-marker]:hidden">{t("More")} <span aria-hidden="true">{moreOpen ? "▴" : "▾"}</span></summary>
          <div bind:this={moreEl} class="mt-2 rounded-xl border hairline bg-bg/40 p-3 text-[13px]">
            <p class="text-fg-2 [overflow-wrap:anywhere]">{grantSentence}</p>
            <p class="mt-1 text-[12.5px] text-mute [overflow-wrap:anywhere]">{grantScope ? t("Exactly: {key} = {value}.", { key: grantScope.key, value: String(grantScope.value) }) : t("Any arguments at all: the tool is not narrowed.")}{" "}{alsoCovered === 1 ? t("1 request already waiting would be approved with it, right away.") : alsoCovered > 1 ? t("{n} requests already waiting would be approved with it, right away.", { n: alsoCovered }) : t("Nothing else waiting matches it.")}{" "}{t("A permanent rule belongs in the Garufile.")}</p>
            {#if coveredEditing}<p class="mt-1 text-[12.5px]" style="color: var(--color-ask)">{coveredEditing === 1 ? t("One of them is being edited; finish or cancel that edit first.") : t("{n} of them are being edited; finish or cancel those edits first.", { n: coveredEditing })}</p>{/if}
            <button class="btn mt-3 !py-2.5 !text-[13.5px]" disabled={busy || coveredEditing > 0} onclick={() => decide(true, "24h")}>{t("Allow for 24 hours")}</button>
          </div>
        </details>
      {/if}
    {/if}
    {#if error}<span class="text-[12.5px]" role="alert" style="color: var(--color-bad)">{error}</span>{/if}
    <a href="{href('run', req.agent, req.runId)}?call={encodeURIComponent(req.callId)}" class="tap ml-auto text-[12.5px] text-mute hover:text-fg">{t("open the run")} <span aria-hidden="true">→</span></a>
  </div>
  {#if declining}
    <!-- A decline can carry a reason. The agent reads it before its next step, so "wrong repo" fixes the run instead of just stopping one call. -->
    <div class="flex flex-wrap items-center gap-2 border-t hairline bg-bg/30 px-5 py-3">
      <!-- svelte-ignore a11y_autofocus -->
      <input class="field min-w-0 flex-1" aria-label={t("Why you're declining (optional)")} placeholder={t("Why? Optional. {agent} reads this before its next step, e.g. shorter, and don't promise a date", { agent: req.agent })} bind:value={note} onkeydown={onNoteKey} autofocus />
      <button class="btn btn-bad" disabled={busy} onclick={() => decide(false)}>{note.trim() ? t("Decline with note") : t("Decline")}</button>
      <button class="btn" disabled={busy} onclick={() => { declining = false; note = ""; }}>{t("Cancel")}</button>
    </div>
  {/if}
</div>

<style>
  /* The yes, armed by a swipe: a ring in its color until it is pressed. */
  .armed { box-shadow: 0 0 0 3px color-mix(in oklab, var(--color-ok) 45%, transparent); }
  .more summary::-webkit-details-marker { display: none; }
  /* The draft, folded: two lines and a fade; "read the whole draft" opens it. */
  .fold { display: -webkit-box; -webkit-line-clamp: 2; line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
</style>
