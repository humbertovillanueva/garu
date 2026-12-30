/** Hash router: "#/runs/hello/2026…?q=x" → { name: "runs", parts: ["hello", "2026…"], query: { q: "x" } }. No dependency needed. */
export const route = $state({ name: "home", parts: [] as string[], query: {} as Record<string, string> });

function parse(): void {
  const [path = "", search = ""] = location.hash.replace(/^#\/?/, "").split("?");
  const [name = "home", ...parts] = path.split("/").map(decodeURIComponent);
  route.name = name || "home";
  route.parts = parts;
  route.query = Object.fromEntries(new URLSearchParams(search));
}

/**
 * Back brings a page back as it was: the scroll position is kept per address, and a change that returns to the
 * address before this one (Back) restores it once the page has grown enough; any other change starts at the top.
 */
const visited: string[] = [location.hash];
const scrolls = new Map<string, number>();
function restore(y: number, tries = 20, then?: () => void): void {
  if (document.documentElement.scrollHeight - innerHeight >= y || tries === 0) { scrollTo(0, y); then?.(); return; }
  setTimeout(() => restore(y, tries - 1, then), 50);
}
/**
 * After Back, the keyboard lands on the link that was followed: the one on this page whose address is the page just
 * left. The page's own focus on <main> (the app moves it there on every change) does not count as the reader's; a box
 * the reader clicked into does, and keeps it. The link may render a moment after the scroll is right, so this looks
 * a few times.
 */
function refocus(left: string, tries = 20): void {
  const active = document.activeElement;
  if (active && active !== document.body && active.tagName !== "MAIN") return;
  const link = Array.from(document.querySelectorAll<HTMLAnchorElement>('main a[href^="#"]')).find((a) => a.getAttribute("href") === left);
  if (link) { link.focus({ preventScroll: true }); return; }
  if (tries > 0) setTimeout(() => refocus(left, tries - 1), 50);
}
function onChange(): void {
  const from = visited[visited.length - 1]!;
  scrolls.set(from, scrollY);
  parse();
  const to = location.hash;
  if (visited.length > 1 && visited[visited.length - 2] === to) {
    visited.pop();
    const y = scrolls.get(to) ?? 0;
    // A timer, not an animation frame: a tab that is not in front gets no frames, and Back should still land right.
    setTimeout(() => restore(y, 20, () => refocus(from)), 0);
  } else {
    visited.push(to);
    scrollTo(0, 0);
  }
}

/** A page changed the address itself (pushState/replaceState, no hashchange): tell the history keeper, so Back still reads right. */
export function noteAddress(hash: string, pushed: boolean): void {
  scrolls.set(visited[visited.length - 1]!, scrollY);
  if (pushed) visited.push(hash); else visited[visited.length - 1] = hash;
}

export function startRouter(): void {
  parse();
  addEventListener("hashchange", onChange);
}

/** A page's small state (a list unfolded, how many rows) kept for this tab, so Back finds it as it was. */
export function remembered<T extends string | number | boolean>(key: string, fallback: T): T {
  try { const v = sessionStorage.getItem(`garu.page.${key}`); if (v === null) return fallback; return (typeof fallback === "number" ? Number(v) : typeof fallback === "boolean" ? v === "1" : v) as T; } catch { return fallback; }
}
export function remember(key: string, value: string | number | boolean): void {
  try { sessionStorage.setItem(`garu.page.${key}`, typeof value === "boolean" ? (value ? "1" : "0") : String(value)); } catch { /* storage off: the page just starts fresh */ }
}

export function href(...segments: string[]): string {
  return "#/" + segments.map(encodeURIComponent).join("/");
}
