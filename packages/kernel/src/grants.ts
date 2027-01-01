/**
 * Grants — temporary, scoped "yes" decisions.
 *
 * "Allow this for 24 hours" should not mean editing a Garufile. A grant is a
 * small record: this agent, this tool, optionally this exact path/url/recipient,
 * until this time. The approver consults grants before pausing a run, and the
 * flight recorder shows "approved by grant …" so nothing is silent.
 */
import { appendFileSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { randomUUID } from "node:crypto";
import type { ApprovalContext, Approver } from "./bus.js";
import type { ToolCallRequest } from "./policy.js";

/** Argument keys that identify "the same thing" across calls, in priority order. */
export const SCOPE_KEYS = ["path", "url", "to", "recipient", "recipients", "channel", "command", "cmd", "query", "agent"] as const;

export interface Grant {
  id: string;
  agent: string;
  /** "<server>.<tool>" */
  tool: string;
  /** Exact-match on one argument, e.g. { key: "path", value: "/workspace/heartbeat.log" }. Absent = any arguments. */
  scope?: { key: string; value: unknown };
  createdAt: string;
  expiresAt: string;
  createdBy: string;
  /** Set when revoked early. */
  revokedAt?: string;
  uses: number;
}

export function scopeFor(args: Record<string, unknown>): { key: string; value: unknown } | undefined {
  for (const k of SCOPE_KEYS) {
    const v = args[k];
    if (v !== undefined && v !== null && (typeof v !== "object" || Array.isArray(v))) return { key: k, value: v };
  }
  return undefined;
}

export function describeGrant(g: Grant): string {
  const v = g.scope?.value;
  const scope = g.scope ? ` on ${g.scope.key}=${typeof v === "string" ? v : Array.isArray(v) ? v.map(String).join(", ") : JSON.stringify(v)}` : "";
  return `${g.agent} → ${g.tool}${scope}`;
}

/**
 * The file is shared: the control room holds a store for as long as it runs, and `garu approve --for`
 * and `garu grants revoke` write to the same file from another process. So the store looks at the file
 * before every answer and re-reads it when it changed, and a line is merged into what is known rather
 * than replacing it: a revoke from any line sticks, a use count only grows. When the file cannot be read
 * the store answers nothing, and the ask reaches the owner; a permission that cannot be established is
 * not a permission.
 */
export class GrantStore {
  private grants: Grant[] = [];
  /** The file as last read: its size and change time, so a write from another process is noticed. */
  private seen: { size: number; mtimeMs: number } | null = null;
  /** Set when the file is there but could not be read: no grant answers until it can. */
  private unreadable: Error | null = null;

  constructor(readonly path: string, private readonly now: () => Date = () => new Date()) {
    mkdirSync(dirname(path), { recursive: true });
    this.refresh();
  }

  /** Fold one line into the list: a revoke from any line is kept, the use count only grows, the rest is the newest line's. */
  private merge(g: Grant): void {
    const i = this.grants.findIndex((x) => x.id === g.id);
    if (i < 0) { this.grants.push(g); return; }
    const old = this.grants[i]!;
    this.grants[i] = { ...old, ...g, uses: Math.max(old.uses, g.uses), ...(old.revokedAt || g.revokedAt ? { revokedAt: old.revokedAt ?? g.revokedAt } : {}) };
  }

  /** Re-read the file when it changed since the last look: the file is the truth, and a file that is gone means no grants. */
  private refresh(): void {
    let st: { size: number; mtimeMs: number } | null;
    try {
      st = statSync(this.path);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") { st = null; } else { this.unreadable = e as Error; return; }
    }
    if (!st) { this.grants = []; this.seen = null; this.unreadable = null; return; }
    if (this.seen && this.seen.size === st.size && this.seen.mtimeMs === st.mtimeMs) return;
    let text: string;
    try {
      text = readFileSync(this.path, "utf8");
    } catch (e) {
      this.unreadable = e as Error;
      return;
    }
    this.grants = [];
    for (const line of text.split("\n")) {
      if (!line.trim()) continue;
      try {
        this.merge(JSON.parse(line) as Grant);
      } catch {
        /* torn line */
      }
    }
    this.seen = { size: st.size, mtimeMs: st.mtimeMs };
    this.unreadable = null;
  }

  /** Why no grant can answer right now, or null when the file reads fine. */
  get problem(): Error | null {
    this.refresh();
    return this.unreadable;
  }

  /** Append, and forget what was seen: the next answer re-reads, so a line another process appended meanwhile is never skipped. */
  private persist(g: Grant): void {
    appendFileSync(this.path, JSON.stringify(g) + "\n");
    this.seen = null;
  }

  /** Rewrite the file without history (used after many updates to keep it small). */
  compact(): void {
    writeFileSync(this.path, this.grants.map((g) => JSON.stringify(g)).join("\n") + (this.grants.length ? "\n" : ""));
  }

  create(input: { agent: string; tool: string; scope?: { key: string; value: unknown } | undefined; durationMs: number; createdBy: string }): Grant {
    this.refresh();
    const now = this.now();
    let id = randomUUID().replace(/-/g, "").slice(0, 6);
    while (this.grants.some((x) => x.id === id)) id = randomUUID().replace(/-/g, "").slice(0, 6);
    const g: Grant = {
      id,
      agent: input.agent,
      tool: input.tool,
      ...(input.scope ? { scope: input.scope } : {}),
      createdAt: now.toISOString(),
      expiresAt: new Date(now.getTime() + input.durationMs).toISOString(),
      createdBy: input.createdBy,
      uses: 0,
    };
    this.grants.push(g);
    this.persist(g);
    return g;
  }

  active(): Grant[] {
    this.refresh();
    const t = this.now().getTime();
    return this.grants.filter((g) => !g.revokedAt && Date.parse(g.expiresAt) > t);
  }

  all(): Grant[] {
    this.refresh();
    return [...this.grants];
  }

  /** The first active grant that covers this call, if any; none while the file cannot be read. */
  find(agent: string, req: ToolCallRequest): Grant | undefined {
    this.refresh();
    if (this.unreadable) return undefined;
    const tool = `${req.server}.${req.tool}`;
    return this.active().find((g) => {
      if (g.agent !== agent || g.tool !== tool) return false;
      if (!g.scope) return true;
      return JSON.stringify(req.args[g.scope.key]) === JSON.stringify(g.scope.value);
    });
  }

  use(id: string): void {
    this.refresh();
    const g = this.grants.find((x) => x.id === id);
    if (!g) return;
    g.uses++;
    this.persist(g);
  }

  revoke(id: string): Grant {
    this.refresh();
    const g = this.grants.find((x) => x.id === id);
    if (!g) throw new Error(`no grant "${id}"`);
    if (g.revokedAt) return g;
    g.revokedAt = this.now().toISOString();
    this.persist(g);
    return g;
  }
}

/** Wrap an approver so active grants answer first; only unmatched calls reach the human. */
export function withGrants(inner: Approver, grants: GrantStore): Approver {
  return async (req: ToolCallRequest, decision, ctx: ApprovalContext) => {
    const g = grants.find(ctx.agent, req);
    if (g) {
      grants.use(g.id);
      // No clock in here: the grant's expiry is its own field, and a UTC stamp in a recorded sentence
      // would be shown as written wherever the decision is read.
      return { approved: true, by: `grant ${g.id} (${g.createdBy})` };
    }
    return inner(req, decision, ctx);
  };
}

/** "24h", "90m", "7d" → ms. */
export function parseDuration(s: string): number {
  const m = /^(\d+)\s*(m|h|d)$/i.exec(s.trim());
  if (!m) throw new Error(`duration must look like 30m, 24h or 7d (got "${s}")`);
  const n = Number(m[1]);
  return n * { m: 60_000, h: 3_600_000, d: 86_400_000 }[m[2]!.toLowerCase() as "m" | "h" | "d"];
}
