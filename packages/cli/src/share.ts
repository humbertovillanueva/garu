/**
 * `garu share <agent>`: a README beside the Garufile for the person who will install it. What it does,
 * when it runs, what it touches, the policy in plain words, what it needs in .env, which sign-ins, and the
 * one line that installs it. Pure; the command writes the file.
 */
import { isRemoteServer, missingEnv, type Garufile } from "@garu/kernel";
import { t } from "./i18n.js";
import { policyLines } from "./words.js";

/** The `${VAR}`s a Garufile reads, wherever they sit. */
export function varsIn(g: Garufile): string[] {
  const out = new Set<string>();
  const scan = (v: string) => { for (const m of v.matchAll(/\$\{([A-Z_][A-Z0-9_]*)\}/g)) out.add(m[1]!); };
  for (const tl of g.tools) {
    if (isRemoteServer(tl)) { scan(tl.url); Object.values(tl.headers).forEach(scan); }
    else { tl.args.forEach(scan); Object.values(tl.env).forEach(scan); }
    if (tl.oauth) { scan(tl.oauth.clientId); if (tl.oauth.clientSecret) scan(tl.oauth.clientSecret); }
  }
  return [...out].sort();
}

/** `github:owner/repo/path` when the repo is known, so the README ends with the line that installs it. */
export function agentReadme(g: Garufile, opts: { source?: string; env?: NodeJS.ProcessEnv } = {}): string {
  const out: string[] = [];
  const title = g.name.charAt(0).toUpperCase() + g.name.slice(1);
  out.push(`# ${title}`, "");
  if (g.persona?.tagline) out.push(`*${g.persona.tagline}*`, "");
  out.push(g.description || t("(no description)"), "");
  const cron = g.triggers.find((tr) => tr.cron)?.cron;
  const doors = g.triggers.filter((tr) => tr.webhook).map((tr) => `\`${tr.webhook}\``);
  out.push(`## ${t("When it runs")}`, "");
  out.push(cron ? t("On the schedule `{cron}` (this computer's time zone), while Garu's control room is up with `--up` or as the login service.", { cron }) : t("When told: Run now on its page, a message, or `garu run`."));
  if (doors.length) out.push("", t("It also opens a webhook door: {list}.", { list: doors.join(", ") }));
  out.push("");
  out.push(`## ${t("What it touches")}`, "");
  if (!g.tools.length) out.push(t("Nothing: it can only think and reply."));
  for (const tl of g.tools) {
    if (isRemoteServer(tl)) out.push(`- \`${tl.name}\`: ${t("connects to {url}", { url: tl.url })}${tl.auth === "oauth" ? ` · ${t("signs in with `garu auth`")}` : ""}`);
    else out.push(`- \`${tl.name}\`: ${t("runs `{command}` on this computer", { command: [tl.command, ...tl.args].join(" ") })}${tl.auth === "oauth" ? ` · ${t("signs in with {issuer}", { issuer: String(tl.oauth?.issuer) })}` : ""}`);
  }
  if (g.sandbox) out.push("", t("Its tool servers run inside a Docker container ({network}).", { network: g.sandbox.network }));
  out.push("");
  out.push(`## ${t("What it may do")}`, "");
  for (const l of policyLines(g.policy)) out.push(`- ${l}`);
  out.push("");
  const caps: string[] = [];
  if (g.budget.maxCostUsd !== undefined) caps.push(t("at most ${usd} per run", { usd: String(g.budget.maxCostUsd) }));
  if (g.budget.maxRunsPerDay !== undefined) caps.push(t("at most {n} runs a day", { n: String(g.budget.maxRunsPerDay) }));
  caps.push(t("at most {n} model turns per run", { n: String(g.maxTurns) }));
  out.push(`## ${t("Limits")}`, "", caps.join(" · "), "");
  const vars = varsIn(g);
  const signIns = g.tools.filter((tl) => tl.auth === "oauth").map((tl) => tl.name);
  out.push(`## ${t("What it needs")}`, "");
  out.push(t("Model: `{model}`.", { model: g.model }));
  if (vars.length) out.push(t("In `.env`: {list}.", { list: vars.map((v) => `\`${v}\``).join(", ") }));
  if (signIns.length) out.push(t("A sign-in for {list}: `garu auth agents/{name}/Garufile.yaml <server>`, or the button on its page.", { list: signIns.map((s) => `\`${s}\``).join(", "), name: g.name }));
  if (g.memory) out.push(t("It keeps a notebook between runs; you read and edit it on its page."));
  if (opts.env) {
    const needs = missingEnv(g.tools, opts.env);
    if (needs.length) out.push("", `⚠ ${t("Not set here yet: {list}.", { list: needs.map((v) => `\`${v}\``).join(", ") })}`);
  }
  out.push("");
  out.push(`## ${t("Install it")}`, "");
  out.push("```bash", `npm run garu -- install ${opts.source ?? `<${t("a URL to this Garufile")}>`}`, "```", "");
  out.push(t("It shows what the agent runs and what it may do, asks, then lands under `agents/`. Read the policy before you say yes; it is what the agent may do on your computer."), "");
  return out.join("\n");
}
