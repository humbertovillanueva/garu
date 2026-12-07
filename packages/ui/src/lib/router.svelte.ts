/** Hash router: "#/runs/hello/2026…?q=x" → { name: "runs", parts: ["hello", "2026…"], query: { q: "x" } }. No dependency needed. */
export const route = $state({ name: "home", parts: [] as string[], query: {} as Record<string, string> });

function parse(): void {
  const [path = "", search = ""] = location.hash.replace(/^#\/?/, "").split("?");
  const [name = "home", ...parts] = path.split("/").map(decodeURIComponent);
  route.name = name || "home";
  route.parts = parts;
  route.query = Object.fromEntries(new URLSearchParams(search));
}

export function startRouter(): void {
  parse();
  addEventListener("hashchange", parse);
}

export function href(...segments: string[]): string {
  return "#/" + segments.map(encodeURIComponent).join("/");
}
