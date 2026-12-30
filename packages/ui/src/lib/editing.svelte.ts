import { SvelteSet } from "svelte/reactivity";

/**
 * The asks whose card is being edited right now, by request id. A bulk yes and a 24-hour permission read it: neither
 * may approve the model's original text out from under an edit, so a plan that includes one goes stale and the
 * permission's button waits. The card adds its id when the edit starts and drops it when the edit ends or the card goes.
 */
export const editingAsks = new SvelteSet<string>();
