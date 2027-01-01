/**
 * The fetch tools, apart from the stdio server so they can be tested with a fake fetch.
 *
 * Two read tools, GET only, size-capped, with a timeout, and one optional post tool whose
 * destination comes from this server's environment, never from the model. There is
 * deliberately no allowlist here: that belongs in the agent's Garufile policy, where
 * `when: { url: { matches: "^https://api\\.github\\.com/" } }` decides what may be fetched.
 */
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { z } from "zod";
import type { ToolAnnotations } from "@modelcontextprotocol/sdk/types.js";
import { toSlackMrkdwn } from "./format.js";

export const MAX_CHARS_DEFAULT = 20_000;
const MAX_CHARS_HARD = 200_000;
/** How much of a body is read off the wire at all: past this the download stops, so a huge file can't fill memory. */
export const MAX_BODY_BYTES = 1_000_000;
const TIMEOUT_MS = 20_000;
const MAX_REDIRECTS = 5;

/** Read a response body up to `max` bytes and stop there, saying so, instead of buffering whatever the server sends. */
async function readBody(res: Response, max: number): Promise<{ body: string; cut: boolean }> {
  if (!res.body) return { body: await res.text(), cut: false };
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  let cut = false;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    size += value.byteLength;
    if (size >= max) {
      cut = true;
      await reader.cancel().catch(() => {});
      break;
    }
  }
  return { body: new TextDecoder().decode(Buffer.concat(chunks).subarray(0, max)), cut };
}

/**
 * An IPv6 address as its eight 16-bit groups, or null when it isn't one. A trailing dotted quad
 * (`::ffff:127.0.0.1`) becomes its two groups, so every spelling of an address reads the same.
 */
function hextets(ip: string): number[] | null {
  if (isIP(ip) !== 6) return null;
  let s = ip.toLowerCase();
  const zone = s.indexOf("%"); if (zone >= 0) s = s.slice(0, zone);
  const dotted = /(?:^|:)(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/.exec(s);
  if (dotted) {
    const [a, b, c, d] = dotted[1]!.split(".").map(Number) as [number, number, number, number];
    s = s.slice(0, s.length - dotted[1]!.length) + ((a << 8) | b).toString(16) + ":" + ((c << 8) | d).toString(16);
  }
  const halves = s.split("::");
  const head = halves[0] ? halves[0].split(":") : [];
  const tail = halves.length > 1 && halves[1] ? halves[1].split(":") : [];
  const groups = [...head, ...(halves.length > 1 ? Array<string>(8 - head.length - tail.length).fill("0") : []), ...tail];
  if (groups.length !== 8) return null;
  return groups.map((g) => parseInt(g, 16));
}

/**
 * The IPv4 address an IPv6 one carries inside it, if any: IPv4-mapped (`::ffff:a.b.c.d`, also written
 * `::ffff:7f00:1`), the old IPv4-compatible form (`::a.b.c.d`) and NAT64 (`64:ff9b::a.b.c.d`). A
 * request to one of these lands on that IPv4 address, so it is judged as that address.
 */
export function embeddedV4(ip: string): string | null {
  const h = hextets(ip);
  if (!h) return null;
  const v4 = () => `${h[6]! >> 8}.${h[6]! & 255}.${h[7]! >> 8}.${h[7]! & 255}`;
  const zeros = (n: number) => h.slice(0, n).every((x) => x === 0);
  if (zeros(5) && h[5] === 0xffff) return v4();
  if (zeros(6) && (h[6] !== 0 || h[7]! > 1)) return v4(); // ::a.b.c.d, but not :: or ::1 themselves
  if (h[0] === 0x64 && h[1] === 0xff9b && (h[2] === 0 || h[2] === 1) && h[3] === 0 && h[4] === 0 && h[5] === 0) return v4(); // NAT64: 64:ff9b::/96 and 64:ff9b:1::/96
  return null;
}

/** This machine, the LAN, link-local, Tailscale's range, the benchmark block: places a model-chosen URL must never reach. */
export function isPrivateAddress(ip: string): boolean {
  const v4 = isIP(ip) === 4 ? ip : embeddedV4(ip);
  if (v4) {
    const [a, b] = v4.split(".").map(Number) as [number, number];
    return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || (a === 198 && (b === 18 || b === 19)) || a >= 224;
  }
  // The ranges from the address's first group, never from its spelling: "0fd0::1" is not unique-local.
  const h = hextets(ip);
  if (!h) return false;
  const first = h[0]!;
  if (h.every((x) => x === 0)) return true; // ::
  if (h.slice(0, 7).every((x) => x === 0) && h[7] === 1) return true; // ::1
  return (first & 0xfe00) === 0xfc00 || (first & 0xffc0) === 0xfe80 || (first & 0xff00) === 0xff00;
}
const PRIVATE_NAMES = /^(localhost|.*\.localhost|.*\.local|.*\.internal|.*\.home\.arpa)$/i;
const isHomeHost = (hostname: string) => { const h = hostname.replace(/^\[|\]$/g, ""); return PRIVATE_NAMES.test(h) || (isIP(h) !== 0 && isPrivateAddress(h)); };
const defaultLookup = async (host: string): Promise<string[]> => (await lookup(host, { all: true })).map((a) => a.address);

export interface ToolResult {
  [key: string]: unknown;
  isError?: boolean;
  content: { type: "text"; text: string }[];
}
export interface ToolDef {
  description: string;
  inputSchema: z.ZodRawShape;
  /** What the tool may do, for clients that show it: reads only, can change things, reaches the open web. */
  annotations: ToolAnnotations;
  run: (args: never) => Promise<ToolResult>;
}

function tool<S extends z.ZodRawShape>(description: string, inputSchema: S, annotations: ToolAnnotations, run: (args: z.infer<z.ZodObject<S>>) => Promise<ToolResult>): ToolDef {
  return { description, inputSchema, annotations, run: run as (args: never) => Promise<ToolResult> };
}

const text = (t: string, isError = false): ToolResult => ({ ...(isError ? { isError: true } : {}), content: [{ type: "text", text: t }] });

function clip(s: string, max: number): { text: string; truncated: boolean } {
  const n = Math.min(Math.max(1, max), MAX_CHARS_HARD);
  return s.length > n ? { text: s.slice(0, n), truncated: true } : { text: s, truncated: false };
}
const clipped = (s: string, max: number) => {
  const c = clip(s, max);
  return c.text + (c.truncated ? `\n…[truncated to ${c.text.length} chars]` : "");
};
/** Said after the clipped text when the download itself was stopped, so the model knows the page goes on. */
const cutNote = (cut: boolean) => (cut ? `\n…[the download was stopped at ${MAX_BODY_BYTES.toLocaleString("en-US")} bytes; the page is longer than that]` : "");

/** Very small HTML → text: drop scripts/styles/tags, collapse whitespace. Good enough for articles and APIs. */
export function htmlToText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<\/(p|div|br|li|h[1-6]|tr)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, " ")
    .replace(/ *\n */g, "\n") // no stray space at either end of a line
    .replace(/\n\s*\n+/g, "\n")
    .trim();
}

/** Both read tools only ever GET, and reach whatever the policy lets them: the open web. */
const READS: ToolAnnotations = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true };

export interface FetchToolsOptions {
  fetchFn?: typeof fetch;
  webhookUrl?: string | undefined;
  /** "ntfy" says the webhook is an ntfy topic (a phone push), for a self-hosted one; ntfy.sh is known by its name. */
  webhookKind?: string | undefined;
  /** For an ntfy topic: the push's title and tags (an emoji name, like "rabbit"). */
  webhookTitle?: string | undefined;
  webhookTags?: string | undefined;
  /** DNS, injectable for tests: the addresses a host name resolves to. */
  lookupFn?: (host: string) => Promise<string[]>;
}

export function fetchTools(opts: FetchToolsOptions = {}): Record<string, ToolDef> {
  const fetchFn = opts.fetchFn ?? fetch;
  const lookupFn = opts.lookupFn ?? defaultLookup;

  /**
   * Only the open web: not this machine (where the control room answers), not the LAN, whatever name a host hides behind.
   *
   * The name is resolved here and again by fetch, so a server that answers the first lookup with a public
   * address and the second with a private one (DNS rebinding) could slip past; Node's fetch has no public
   * way to pin the address it connects to without taking on undici directly. The agent's policy is the
   * real guard: `when: { url: { matches: "^https://api\\.github\\.com/" } }` names the hosts an agent may
   * reach, and an attacker's name is not among them.
   */
  async function assertPublic(u: URL): Promise<void> {
    if (u.protocol !== "https:" && u.protocol !== "http:") throw new Error(`only http(s) URLs are allowed, got ${u.protocol}`);
    const host = u.hostname.replace(/^\[|\]$/g, "");
    if (PRIVATE_NAMES.test(host)) throw new Error(`${u.hostname} is this machine or a private network; fetch reaches only the open web`);
    const addrs = isIP(host) ? [host] : await lookupFn(host);
    if (addrs.some(isPrivateAddress)) throw new Error(`${u.hostname} points at this machine or a private network; fetch reaches only the open web`);
  }

  async function get(url: string, accept: string): Promise<{ status: number; body: string; contentType: string; cut: boolean }> {
    let u = new URL(url);
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
    try {
      for (let hop = 0; ; hop++) {
        await assertPublic(u);
        const res = await fetchFn(u, {
          method: "GET",
          // Followed by hand so every hop gets the same check: a public host must not be able to bounce us inside.
          redirect: "manual",
          signal: ctrl.signal,
          headers: { accept, "user-agent": "garu-mcp-fetch/0.1 (+https://github.com/humbertovillanueva/garu)" },
        });
        const location = res.headers.get("location");
        if ([301, 302, 303, 307, 308].includes(res.status) && location) {
          if (hop >= MAX_REDIRECTS) throw new Error(`${url}: too many redirects`);
          u = new URL(location, u);
          continue;
        }
        const { body, cut } = await readBody(res, MAX_BODY_BYTES);
        return { status: res.status, body, contentType: res.headers.get("content-type") ?? "", cut };
      }
    } finally {
      clearTimeout(timer);
    }
  }

  const tools: Record<string, ToolDef> = {
    fetch_json: tool(
      "GET a URL that returns JSON. Returns the parsed JSON (clipped if large). Use for APIs. Reaches only the open web, never this machine or a private network.",
      { url: z.string().url(), maxChars: z.number().int().positive().optional() },
      { title: "Fetch JSON", ...READS },
      async ({ url, maxChars }) => {
        const r = await get(url, "application/json");
        if (r.status >= 400) return text(`HTTP ${r.status} from ${url}: ${r.body.slice(0, 300)}`, true);
        let body = r.body;
        try {
          body = JSON.stringify(JSON.parse(r.body));
        } catch {
          /* not JSON after all; return as-is */
        }
        return text(clipped(body, maxChars ?? MAX_CHARS_DEFAULT) + cutNote(r.cut));
      },
    ),

    fetch_text: tool(
      "GET a URL and return its readable text (HTML is stripped to text). Use for web pages and articles. Reaches only the open web, never this machine or a private network.",
      { url: z.string().url(), maxChars: z.number().int().positive().optional() },
      { title: "Fetch a page as text", ...READS },
      async ({ url, maxChars }) => {
        const r = await get(url, "text/html, text/plain;q=0.9, */*;q=0.5");
        if (r.status >= 400) return text(`HTTP ${r.status} from ${url}`, true);
        return text(clipped(/html/i.test(r.contentType) ? htmlToText(r.body) : r.body, maxChars ?? MAX_CHARS_DEFAULT) + cutNote(r.cut));
      },
    ),
  };

  // post_message exists only when this server was started with WEBHOOK_URL: one channel, chosen by you.
  const hook = opts.webhookUrl;
  if (hook) {
    const h = new URL(hook);
    // The webhook URL is itself a secret (whoever has it can post to your channel): it travels encrypted,
    // unless it never leaves your own network.
    if (h.protocol !== "https:" && !(h.protocol === "http:" && isHomeHost(h.hostname))) {
      throw new Error(`WEBHOOK_URL must be https://; http:// is fine only on your own network (e.g. http://192.168.1.20:8080/...)`);
    }
    // An ntfy topic is a phone push: plain text with a title, the way Garu's own pushes go.
    const ntfy = opts.webhookKind === "ntfy" || /(^|\.)ntfy\.sh$/.test(h.hostname);
    tools["post_message"] = tool(
      ntfy ? "Post a short text message to the user's phone (an ntfy push set up by the user). Plain text, no Markdown. Keep it under 1900 characters." : "Post a text message to the configured channel (a Slack or Discord webhook set up by the user). Markdown-lite is fine. Keep it under 1900 characters.",
      { text: z.string().min(1).max(1900) },
      // It adds a message and never removes anything, but each call posts again: not idempotent.
      { title: "Post to your channel", readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
      async ({ text: message }) => {
        const u = new URL(hook);
        const body = /discord\.com$|discordapp\.com$/.test(u.hostname) ? { content: message } : { text: /slack\.com$/.test(u.hostname) ? toSlackMrkdwn(message) : message };
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
        try {
          const res = ntfy
            ? await fetchFn(u, { method: "POST", signal: ctrl.signal, headers: { "content-type": "text/plain", Priority: "high", ...(opts.webhookTitle ? { Title: opts.webhookTitle } : {}), ...(opts.webhookTags ? { Tags: opts.webhookTags } : {}) }, body: message })
            : await fetchFn(u, { method: "POST", signal: ctrl.signal, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
          if (!res.ok) return text(`webhook answered HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`, true);
          return text(`posted ${message.length} chars to ${u.hostname}`);
        } finally {
          clearTimeout(timer);
        }
      },
    );
  }
  return tools;
}
