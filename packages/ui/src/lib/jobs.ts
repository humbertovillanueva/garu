/**
 * An agent's job in the owner's words, for the places Home names what will happen or what was missed: "Inbox check",
 * "Meeting prep", "Market close summary". From the same facts roleOf reads (the tools, the description), never from a
 * person's name. Words come through `t`, so this runs in plain node.
 */
import type { T } from "./asks";
import { roleOf } from "./route";

export interface JobAgent { name: string; description?: string; tools?: string[]; policy?: { list: { tool: string }[] } | null }

/** The service a tool server stands for, with its own capitals: gmail → Gmail, calendar → Google Calendar. */
export function serviceName(server: string): string {
  const s = server.toLowerCase();
  if (s === "gmail") return "Gmail";
  if (s === "calendar") return "Google Calendar";
  if (s === "github") return "GitHub";
  if (s === "linear") return "Linear";
  if (s === "slack") return "Slack";
  return server;
}

/** What the agent does when it runs, as a title ("Market close summary") and as the noun in a sentence ("market close summary"). */
export function jobOf(a: JobAgent, t: T): { title: string; noun: string } {
  const role = roleOf(a);
  const d = (a.description ?? "").toLowerCase();
  let title: string;
  if (role === "Email") title = /draft|repl/.test(d) ? t("Inbox check and draft replies") : t("Inbox check");
  else if (role === "Calendar") title = /prep|meeting/.test(d) ? t("Meeting prep") : t("Calendar check");
  else if (role === "Markets") title = t("Market close summary");
  else if (role === "GitHub") title = /commit|streak/.test(d) ? t("GitHub commit reminder") : /star|issue/.test(d) ? t("Repo check") : t("GitHub check");
  else if (role === "Linear") title = t("Backlog check");
  else if (role === "Notes") title = t("Notes summary");
  else if (role === "Heartbeat") title = t("Status check");
  else if (role === "Files") title = t("Files check");
  else if (role === "Web") title = t("Web check");
  else title = t("Scheduled run");
  // The noun form opens a sentence's object ("missed this morning's inbox check"): lowercase the first letter,
  // unless the first word is a name with its own capitals (GitHub).
  const first = title.split(" ")[0] ?? "";
  const proper = /^[A-Z][a-z]+[A-Z]/.test(first) || /^[A-Z]{2,}/.test(first);
  return { title, noun: proper ? title : title.charAt(0).toLowerCase() + title.slice(1) };
}

/** roleOf's word in the reader's language: the sidebar's and the chooser's "Email", "Markets". */
export function roleWords(role: string, t: T): string {
  switch (role) {
    case "Email": return t("Email");
    case "Calendar": return t("Calendar");
    case "Markets": return t("Markets");
    case "GitHub": return "GitHub";
    case "Linear": return "Linear";
    case "Notes": return t("Notes");
    case "Heartbeat": return t("Heartbeat");
    case "Files": return t("Files");
    case "Web": return t("Web");
    default: return role;
  }
}

/** "this morning", "this afternoon", "this evening", "last night": when a run started, for a sentence about it. */
export function whenWords(startedAt: string, t: T): string {
  const h = new Date(startedAt).getHours();
  if (h < 5) return t("last night");
  if (h < 12) return t("this morning");
  if (h < 18) return t("this afternoon");
  return t("this evening");
}

/** "this morning's", "this afternoon's", "this evening's", "last night's", from the hour a run started, for a sentence about it. */
export function partOfDay(startedAt: string, t: T): string {
  const h = new Date(startedAt).getHours();
  if (h < 5) return t("last night's");
  if (h < 12) return t("this morning's");
  if (h < 18) return t("this afternoon's");
  return t("this evening's");
}
