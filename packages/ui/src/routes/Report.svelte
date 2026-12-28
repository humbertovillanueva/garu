<script lang="ts">
  /**
   * Report a problem: what happened, in your words, plus the diagnostics that make it answerable
   * (build, device, Garu version, the tail of the service log with anything key-shaped masked).
   * Nothing is sent from here. The GitHub link carries only your words and the versions; the log, when you
   * include it, travels by the clipboard, so nothing from your computer leaves it without you reading it first.
   */
  import { api } from "../lib/api.svelte";
  import { build, isApp, server } from "../lib/server.svelte";
  import { t, locale } from "../lib/i18n.svelte";
  let what = $state("");
  let includeLog = $state(false);
  let lines = $state<string[] | null>(null);
  let version = $state<string | null | undefined>(undefined); // undefined while still asking
  let copied = $state(false);
  let error = $state<string | null>(null);
  $effect(() => {
    api.settings().then((s) => (version = s.version)).catch(() => (version = null));
    api.logs(80).then((r) => (lines = r.lines)).catch(() => (lines = []));
  });
  const ua = typeof navigator === "undefined" ? "" : navigator.userAgent;
  const device = ua.replace(/^Mozilla\/5\.0 \(/, "(").slice(0, 120);
  const where = isApp ? (/iPhone|iPad|iPod/.test(ua) ? "iPhone app" : "Android app") : "Browser";
  const summary = $derived([
    `## What happened\n\n${what.trim() || "(describe it here)"}`,
    `## Where\n\n- ${where}: ${build}\n- Garu: ${version === undefined ? "checking" : version ? `version ${version}` : "not reachable"}\n- Device: ${device}${isApp ? `\n- Paired with: ${server.base.replace(/^https?:\/\//, "").replace(/\.[^.]+\.ts\.net$/, ".….ts.net") || "—"}` : ""}`,
  ].join("\n\n"));
  const logPart = $derived(includeLog && lines?.length ? `## Last lines of the service log\n\n\`\`\`\n${lines.slice(-40).join("\n")}\n\`\`\`` : "");
  const report = $derived(logPart ? `${summary}\n\n${logPart}` : summary);
  const title = $derived(what.trim().split("\n")[0]?.slice(0, 72) || "Problem report");
  // The link never carries the log: it is a URL, and a URL is handed to GitHub the moment the tab opens. The body
  // leaves a place for it when the log is included; Copy the report puts the whole thing on the clipboard.
  const issueUrl = $derived(`https://github.com/humbertovillanueva/garu/issues/new?title=${encodeURIComponent(title)}&body=${encodeURIComponent(logPart ? `${summary}\n\n## Last lines of the service log\n\n(paste the copied report here)` : summary)}`);
  async function copy() {
    try { await navigator.clipboard.writeText(report); copied = true; setTimeout(() => (copied = false), 1500); } catch { error = t("Couldn't copy; select the text below instead."); }
  }
</script>

<section class="mx-auto max-w-2xl space-y-5">
  <div class="rise">
    <h1 class="title">{t("Report a problem")}</h1>
    <p class="mt-1 text-[13.5px] text-fg-2">{t("Say what happened. The report opens as a draft issue on GitHub for you to review before posting; nothing is sent from here.")} {t("Opening GitHub hands it your words and the versions below, nothing else; the log, if you include it, goes by Copy the report.")}</p>
  </div>
  <textarea class="field" rows="5" aria-label={t("What happened")} placeholder={t("What did you expect, and what happened instead?")} bind:value={what}></textarea>
  <label class="flex min-h-11 items-center gap-3 text-[14px]">
    <input type="checkbox" class="h-4 w-4 accent-[var(--color-accent)]" bind:checked={includeLog} />
    <span>{t("Include the last lines of Garu's log")} <span class="text-mute">{t("(addresses and keys are masked)")}</span></span>
  </label>
  <div class="flex flex-wrap gap-2">
    <a class="btn btn-primary" href={issueUrl} target="_blank" rel="noreferrer">{t("Open as a GitHub issue")} <span aria-hidden="true">↗</span><span class="sr-only">{t("(opens in a new tab)")}</span></a>
    <button class="btn" onclick={copy}>{copied ? t("Copied") : t("Copy the report")}</button>
    <span class="sr-only" role="status">{copied ? t("Copied to the clipboard") : ""}</span>
    {#if error}<span class="self-center text-[12.5px]" role="alert" style="color: var(--color-bad)">{error}</span>{/if}
  </div>
  {#if logPart}<p class="text-[12.5px] text-mute">{t("The log is on the clipboard after Copy the report; the GitHub draft leaves a place to paste it. Read it below first.")}</p>{/if}
  <details class="panel rise">
    <summary class="cursor-pointer px-4 py-3 text-[13.5px] text-fg-2">{t("What the report contains")}</summary>
    {#if locale() !== "en"}<p class="border-t hairline px-4 py-2 text-[12px] text-mute">{t("The report is written in English, because issues on GitHub are filed in English.")}</p>{/if}
    <pre class="mono max-h-80 overflow-auto whitespace-pre-wrap break-words border-t hairline px-4 py-3 text-[12px] text-fg-2 select-all">{report}</pre>
  </details>
</section>
