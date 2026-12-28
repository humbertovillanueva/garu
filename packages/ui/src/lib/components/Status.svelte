<script lang="ts">
  // A status as a soft tag: green for done, amber for waiting, the accent while it runs, red when it went wrong, grey otherwise.
  import { statusLabel } from "../format";
  import { blockedQualifier } from "../runwords";
  // `blocked`: calls the policy refused in a run that still ended; said after the status, never as the status.
  let { status, blocked = 0 }: { status: string; blocked?: number } = $props();
  const kind = $derived(
    status === "ok" || status === "run.ok" ? "tag-ok"
    : status === "waiting" || status === "parked" ? "tag-ask" : status === "running" || status === "working" ? "tag-accent"
    : status === "blocked" || status === "error" || status === "budget_exceeded" || status === "interrupted" ? "tag-bad"
    : "", // sleeping, idle, offline (no network: nothing went wrong, nothing was done)
  );
</script>

<span class="tag {kind}">
  {#if status === "running" || status === "working"}<span class="dot pulse mr-1.5" style="width: 6px; height: 6px; background: currentColor"></span>{/if}{statusLabel(status)}{#if blocked}{" · "}{blockedQualifier(blocked)}{/if}
</span>
