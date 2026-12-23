<script lang="ts">
  // A status as a soft tag: green for done, amber for waiting, the accent while it runs, red when it went wrong, grey otherwise.
  import { statusLabel } from "../format";
  let { status }: { status: string } = $props();
  const kind = $derived(
    status === "ok" || status === "run.ok" ? "tag-ok"
    : status === "waiting" || status === "parked" ? "tag-ask" : status === "running" || status === "working" ? "tag-accent"
    : status === "blocked" || status === "error" || status === "budget_exceeded" || status === "interrupted" ? "tag-bad"
    : "", // sleeping, idle, offline (no network: nothing went wrong, nothing was done)
  );
</script>

<span class="tag {kind}">
  {#if status === "running" || status === "working"}<span class="dot pulse mr-1.5" style="width: 6px; height: 6px; background: currentColor"></span>{/if}{statusLabel(status)}
</span>
