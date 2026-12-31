<script lang="ts">
  /**
   * Device access, on the computer: the pairing code for a phone (its address, who it is for, the link and the token on
   * request), a word when this browser itself came in with the token, and apart from the rest, in their own footer, the
   * two actions that sign devices out: replacing the access token and signing this browser out. Both ask first.
   */
  import { api, errorText } from "../api.svelte";
  import Skeleton from "./Skeleton.svelte";
  import QRCode from "qrcode";
  import { appPairLink } from "../pairlink";
  import { t, parts } from "../i18n.svelte";
  let { tokenLogin = false }: { tokenLogin?: boolean } = $props();

  let pairOpen = $state(false);
  let pairSvg = $state<string | null>(null);
  let pairError = $state<string | null>(null);
  let pairLink = $state<string | null>(null);
  let showToken = $state(false);
  let copied = $state(false);
  let rotated = $state(false);
  let confirmRotate = $state(false);
  let pairToken = $state<string | null>(null);
  const isLocalhost = $derived(/^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname));
  // Where the code points. Tailscale's address first when it is serving us; this page's own address is always an option.
  let options = $state<{ url: string; label: string }[]>([]);
  let chosen = $state<string>("");
  // What the code is for. The sign-in link opens in any phone's browser and the Android app scans it; the iPhone app
  // can't scan, and its camera would send the https link to Safari, so the code can carry the app's own link instead.
  let forApp = $state(false);
  function setOptions(p: import("../types").Pair) {
    const here = `${location.origin}/`;
    const list = p.addresses.map((a) => ({ url: a.url, label: a.via === "tailscale" ? "Tailscale" : new URL(a.url).host }));
    if (!list.some((o) => o.url === here)) list.push({ url: here, label: isLocalhost ? t("this computer only") : t("this address") });
    options = list;
    if (!options.some((o) => o.url === chosen)) chosen = options[0]!.url;
  }
  async function render() {
    if (!pairToken) return;
    pairLink = `${chosen}?token=${pairToken}`;
    const payload = forApp ? appPairLink(chosen, pairToken) : pairLink;
    // A camera needs fixed contrast, so the code is always ink on paper whatever the theme; the two values come from the tokens.
    const css = getComputedStyle(document.documentElement);
    pairSvg = await QRCode.toString(payload, { type: "svg", margin: 1, errorCorrectionLevel: "M", color: { dark: css.getPropertyValue("--color-ink").trim(), light: css.getPropertyValue("--color-paper").trim() } });
  }
  async function chooseFor(app: boolean) { forApp = app; await render(); }
  async function openPair() {
    pairOpen = true; pairError = null;
    if (pairSvg) return;
    try { const p = await api.pair(); pairToken = p.token; setOptions(p); await render(); }
    catch (e) { pairError = t("Couldn't make a pairing code: {error}", { error: errorText(e) }); pairOpen = false; }
  }
  async function choose(url: string) { chosen = url; await render(); }
  async function rotate() {
    confirmRotate = false; showToken = false; pairError = null;
    try { const p = await api.rotateToken(); pairToken = p.token; setOptions(p); await render(); rotated = true; setTimeout(() => (rotated = false), 4000); }
    catch (e) { pairError = t("Couldn't make a new token: {error}. The old one still works.", { error: errorText(e) }); }
  }
  const chosenIsLocal = $derived(/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])/.test(chosen));
  async function copyLink() {
    if (!pairLink) return;
    try { await navigator.clipboard.writeText(pairLink); copied = true; setTimeout(() => (copied = false), 1500); } catch { showToken = true; }
  }
</script>

<div class="panel rise text-[14px]">
  <div class="px-4 py-4">
    <p class="text-fg-2">{t("Install the Garu app on your phone and scan a code here to pair it.")}</p>
    {#if !pairOpen}
      <div class="mt-3"><button class="btn btn-primary" onclick={openPair}>{t("Show pairing code")}</button></div>
      {#if pairError}<p class="mt-2 text-[12.5px]" role="alert" style="color: var(--color-bad)">{pairError}</p>{/if}
    {:else if !pairSvg}
      <div class="mt-3"><Skeleton rows={1} h={180} /></div>
    {:else}
      {#if options.length > 1}
        <div class="mt-3 mb-2 flex flex-wrap items-center gap-1.5 text-[12px]">
          <span class="text-mute">{t("Code points to")}</span>
          {#each options as o (o.url)}
            <button class="rounded-full border px-2.5 py-0.5 transition-colors" class:border-accent={chosen === o.url} class:text-fg={chosen === o.url} class:hairline={chosen !== o.url} class:text-mute={chosen !== o.url} aria-pressed={chosen === o.url} onclick={() => choose(o.url)}>{o.label}</button>
          {/each}
        </div>
      {/if}
      <div class="mt-3 mb-3 flex flex-wrap items-center gap-1.5 text-[12px]">
        <span class="text-mute">{t("Code is for")}</span>
        {#each [{ app: false, label: t("a browser or the Android app") }, { app: true, label: t("the iPhone app") }] as o (o.app)}
          <button class="rounded-full border px-2.5 py-0.5 transition-colors" class:border-accent={forApp === o.app} class:text-fg={forApp === o.app} class:hairline={forApp !== o.app} class:text-mute={forApp !== o.app} aria-pressed={forApp === o.app} onclick={() => chooseFor(o.app)}>{o.label}</button>
        {/each}
      </div>
      <div class="flex flex-col gap-4 sm:flex-row sm:items-start">
        <div class="qr w-[180px] flex-none rounded-xl p-2" style="background: var(--color-paper)" role="img" aria-label={t("Pairing code")}>{@html pairSvg}</div>
        <div class="min-w-0 flex-1 text-[13px] text-fg-2">
          {#if chosenIsLocal}
            <p style="color: var(--color-ask)">{#each parts("This code points at {host}, which a phone can't reach. Put the control room on your private network first: {command} on this computer, then come back here and the code will point there by itself.", { host: new URL(chosen).host, command: "tailscale serve --bg 4000" }) as p}{#if p.name}<span class="mono">{p.text}</span>{:else}{p.text}{/if}{/each}</p>
          {:else if forApp}
            <p>{#each parts("Point the iPhone's camera at it: the Garu app opens, paired with {host}. The Android app can scan this one too.", { host: new URL(chosen).host }) as p}{#if p.name}<span class="mono">{p.text}</span>{:else}{p.text}{/if}{/each}</p>
          {:else}
            <p>{#each parts("Scan it with the Garu app on Android, or with any phone's camera to open {host} in its browser, signed in.", { host: new URL(chosen).host }) as p}{#if p.name}<span class="mono">{p.text}</span>{:else}{p.text}{/if}{/each}</p>
          {/if}
          <p class="mt-2 text-[12px] text-mute">{t("This code is a key. Anyone who scans it can approve actions as you.")}</p>
          <div class="mt-3 flex flex-wrap gap-2">
            <button class="btn" onclick={copyLink}>{copied ? t("Copied") : t("Copy link")}</button>
            <span class="sr-only" role="status">{copied ? t("Link copied to the clipboard") : ""}</span>
            <button class="btn" onclick={() => (showToken = !showToken)}>{showToken ? t("Hide token") : t("Show token")}</button>
          </div>
          {#if showToken}<div class="mono mt-2 break-all rounded-lg border hairline bg-bg px-2.5 py-2 text-[12px] select-all">{pairToken}</div>{/if}
          {#if rotated}<p class="mt-2 text-[12px]" role="status" style="color: var(--color-ok)">{t("New token made. Every device scans again.")}</p>{/if}
        </div>
      </div>
    {/if}
  </div>
  {#if tokenLogin}<div class="border-t hairline px-4 py-3 text-fg-2">{t("This browser is signed in with the access token.")}</div>{/if}
  <!-- Apart from the rest: the actions that sign devices out, each asking first. -->
  <div class="danger flex flex-wrap items-center gap-3 border-t hairline px-4 py-3">
    <span class="min-w-[160px] flex-1 text-[12px] text-mute">{t("These sign devices out")}</span>
    <button class="btn btn-bad py-1 text-[13px]" onclick={() => (confirmRotate = true)} aria-expanded={confirmRotate}>{t("Replace access token")}</button>
    {#if tokenLogin}<button class="btn btn-bad py-1 text-[13px]" onclick={() => api.logout()}>{t("Sign out")}</button>{/if}
  </div>
  {#if confirmRotate}
    <div class="px-4 pb-4 text-[13px]">
      <p class="text-fg-2">{t("Replace the access token? Every phone or computer signed in with the current one will have to scan again.")}</p>
      <div class="mt-2 flex flex-wrap gap-2">
        <button class="btn btn-bad" onclick={rotate}>{t("Replace access token")}</button>
        <button class="btn" onclick={() => (confirmRotate = false)}>{t("Cancel")}</button>
      </div>
      {#if pairError}<p class="mt-2 text-[12.5px]" role="alert" style="color: var(--color-bad)">{pairError}</p>{/if}
    </div>
  {/if}
</div>

<style>
  .qr :global(svg) { display: block; width: 100%; height: auto; }
  .danger { background: color-mix(in oklab, var(--color-bad) 5%, transparent); border-bottom-left-radius: 18px; border-bottom-right-radius: 18px; }
</style>
