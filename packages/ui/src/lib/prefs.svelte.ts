/** Phone-side preferences. They live on the phone, not on the control room, so each device keeps its own. */
const KEY = "garu.prefs";
export interface Prefs {
  /** A small vibration on approve, decline and send. */
  haptics: boolean;
  /** Opening the app with a decision waiting lands on the inbox. */
  landOnInbox: boolean;
  /** Dark, light, or whatever the device is set to. */
  theme: "auto" | "dark" | "light";
  /** English, Spanish, or whatever the device speaks. */
  language: "auto" | "en" | "es";
  /** The last release whose "what's new" card was dismissed; the card shows while it isn't the latest. */
  seenRelease: string;
  /** When Home was last looked at on this device; six hours or more later it opens with what happened meanwhile. */
  lastLook: string;
  /** The agents pinned to the top of the sidebar, by name; empty means the first few on a schedule. */
  pinned: string[];
  /** The desktop sidebar folded to its icons. */
  railCollapsed: boolean;
}
const defaults: Prefs = { haptics: true, landOnInbox: true, theme: "auto", language: "auto", seenRelease: "", lastLook: "", pinned: [], railCollapsed: false };
function load(): Prefs {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? { ...defaults, ...(JSON.parse(raw) as Partial<Prefs>) } : { ...defaults };
  } catch { return { ...defaults }; }
}
export const prefs = $state<Prefs>(load());
export function setPref<K extends keyof Prefs>(k: K, v: Prefs[K]): void {
  prefs[k] = v;
  try { localStorage.setItem(KEY, JSON.stringify(prefs)); } catch { /* storage off */ }
}
