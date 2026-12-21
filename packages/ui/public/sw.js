// Garu service worker: keeps the app shell available and never caches API data.
// Everything live comes from /api (JSON + SSE); this only makes the page itself
// load instantly and open at all when the control room is briefly unreachable.
const SHELL = "garu-shell-v1";
/** The control room restarts for a couple of seconds after a deploy; a script asked for in that gap is retried instead of failed. */
const RETRIES = 5;
const RETRY_MS = 600;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function fetchPatiently(req) {
  for (let i = 0; ; i++) {
    try { return await fetch(req); }
    catch (e) { if (i >= RETRIES) throw e; await wait(RETRY_MS * (i + 1)); }
  }
}

self.addEventListener("install", (e) => { e.waitUntil(self.skipWaiting()); });
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== SHELL).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith("/api/") || url.searchParams.has("token")) return;
  // Network first; fall back to the last good copy of the shell/assets.
  e.respondWith(
    fetchPatiently(req)
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          const page = req.mode === "navigate" ? res.clone() : null;
          caches.open(SHELL).then(async (c) => {
            await c.put(req, copy);
            // A fresh page names the assets of its own build; the ones of earlier builds can go.
            if (page) {
              const html = await page.text();
              for (const k of await c.keys()) {
                const p = new URL(k.url).pathname;
                if (p.startsWith("/assets/") && !html.includes(p.slice(1))) await c.delete(k);
              }
            }
          });
        }
        return res;
      })
      .catch(async () => (await caches.match(req)) ?? (req.mode === "navigate" ? await caches.match("/") : undefined) ?? Response.error())
  );
});
