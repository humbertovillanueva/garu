import { describe, expect, it } from "vitest";
import { match, heardWords, scheduleWords, whenFromSaid, cronOf, bodyOf, blocker, deriveJob, rewriteJob, hostOf, repoOk, hourlyStopsAt, CHIPS, TEMPLATES, type Config } from "./newAgent";

const t = (k: string, v: Record<string, string | number> = {}) => k.replace(/\{(\w+)\}/g, (_, n) => String(v[n]));

/* [language, sentence, picks, schedule, time, negated, heard (only where the exact words matter)] */
const CORPUS: [string, string, string, string | null, string | null, string, string?][] = [
  // The reviewer's: the same explicit choice, whichever way round it is said.
  ["en", "Remind me to check my inbox", "bea remind", null, null, ""],
  ["en", "Check my inbox and remind me", "bea remind", null, null, ""],
  // A mention is never a permission.
  ["en", "Don't read my email, just remind me at 5", "remind", null, "17:00", "email", "a reminder at 5 PM. It won't touch your email."],
  ["en", "Don’t read my email and remind me at 5pm", "remind", null, "17:00", "email"],
  ["en", "Remind me at 5 without opening my inbox", "remind", null, "17:00", "email"],
  ["en", "Remind me about lunch every day at noon, but never touch my calendar or my files", "remind", "daily", "12:00", "calendar folder"],
  ["en", "Do not look at my email, my calendar or my files. Remind me to stretch every hour", "remind", "hourly", null, "email calendar folder"],
  ["en", "Prepare my day, not my email", "tomay", null, null, "email"],
  ["en", "I don't want you to read my email", "", null, null, "email", "It won't touch your email."],
  ["en", "My calendar is private, don't read it, just remind me to eat", "remind", null, null, "calendar"],
  ["en", "Leave my inbox alone and watch my repo", "repo", null, null, "email"],
  // A "no" that isn't a refusal.
  ["en", "Don't let me forget to call mom at 6:30 pm", "remind", null, "18:30", ""],
  ["en", "I don't have time to read my email", "bea", null, null, ""],
  ["en", "I never remember my meetings", "tomay", null, null, ""],
  ["en", "Sort my email but never delete email", "bea", null, null, ""],
  ["en", "Tell me if there are no commits in my repo", "repo", null, null, ""],
  // One job each.
  ["en", "Sort my email every weekday at 8", "bea", "weekday", "08:00", ""],
  ["en", "Draft replies to my Gmail each morning", "bea", "daily", "09:00", ""],
  ["en", "What's on my calendar today?", "tomay", "once", null, ""],
  ["en", "Every weekday at 7 am prepare my meetings", "tomay", "weekday", "07:00", ""],
  ["en", "Tell me how my stocks closed at 4 pm on weekdays", "bull", "weekday", "16:00", ""],
  ["en", "Keep my commit streak going every night", "nudge", "daily", "21:00", ""],
  ["en", "What is next in the Linear backlog?", "atlas", null, null, ""],
  ["en", "Every Friday, summarize changes in my repo.", "repo", "weekly:5", null, "", "watching a repo, every Friday."],
  ["en", "Watch https://github.com/sveltejs/svelte once a week", "repo", "weekly:1", null, ""],
  ["en", "New issues and pull requests on Mondays and Thursdays at 9:15", "repo", "weekly:1,4", "09:15", ""],
  ["en", "Tidy my downloads on weekends", "folder", "weekend", null, ""],
  ["en", "Keep an index of my notes", "folder", null, null, ""],
  ["en", "Look at the files in this folder when I ask", "folder", "manual", null, ""],
  ["en", "Read https://docs.example.com/changelog every morning", "page", "daily", "09:00", ""],
  ["en", "Once a week, read this blog", "page", "weekly:1", null, ""],
  ["en", "Check the news every hour", "page", "hourly", null, ""],
  // Reminders.
  ["en", "Remind me tomorrow at 5", "remind", "once", "17:00", "", "a reminder, once, tomorrow at 5 PM."],
  ["en", "Remind me every day at 17:30 to stand up", "remind", "daily", "17:30", ""],
  ["en", "Remind me in 20 minutes to check the oven", "remind", "once", null, ""],
  ["en", "Remind me on Friday to pay rent", "remind", "once", null, ""],
  ["en", "Send me a reminder every evening at eight", "remind", "daily", "20:00", ""],
  ["en", "Remind me at half past nine every morning", "remind", "daily", "09:30", ""],
  // Several: the person chooses.
  ["en", "Read my email and my calendar every morning", "bea tomay", "daily", "09:00", ""],
  ["en", "Remind me about my meetings", "tomay remind", null, null, ""],
  ["en", "Summarize the files in my repo", "repo folder", null, null, ""],
  // None: Garu starts blank.
  ["en", "Help me plan dinners for the week with what's in season", "", null, null, ""],
  ["en", "Write me a haiku every Sunday at 10am", "", "weekly:0", "10:00", ""],
  ["en", "", "", null, null, "", ""],
  // A word inside another word is not a mention.
  ["en", "Tell me about blackmail in old films", "", null, null, ""],

  ["es", "Cada viernes, resume los cambios en mi repo", "repo", "weekly:5", null, "", "vigilar un repo, cada viernes."],
  ["es", "Recuérdame a las 5 que revise el correo", "bea remind", null, "17:00", ""],
  ["es", "No leas mi correo, solo recuérdame a las 5", "remind", null, "17:00", "email", "un recordatorio a las 5 p. m. No tocará tu correo."],
  ["es", "no leas mi correo", "", null, null, "email", "No tocará tu correo."],
  ["es", "Ordena mi bandeja de entrada cada mañana", "bea", "daily", "09:00", ""],
  ["es", "Revisa el correo de lunes a viernes a las 8", "bea", "weekday", "08:00", ""],
  ["es", "¿Qué reunión tengo hoy?", "tomay", "once", null, ""],
  ["es", "Prepara mi día todos los días a las 7 de la mañana", "tomay", "daily", "07:00", ""],
  ["es", "Dime cómo cerraron mis acciones a las 4 de la tarde", "bull", null, "16:00", ""],
  ["es", "Vigila los issues de mi repositorio los lunes", "repo", "weekly:1", null, ""],
  ["es", "Haz un índice de mi carpeta cada semana", "folder", "weekly:1", null, ""],
  ["es", "Lee esta página cada hora", "page", "hourly", null, ""],
  ["es", "Léeme las noticias por la mañana", "page", null, "09:00", ""],
  ["es", "Recuérdame mañana a las 5", "remind", "once", "17:00", ""],
  ["es", "Recuérdame todas las noches a las nueve y media tomar la pastilla", "remind", "daily", "21:30", ""],
  ["es", "Que no se te olvide recordarme pagar la renta", "remind", null, null, ""],
  ["es", "Recuérdame comer sin mirar mi calendario ni mis archivos", "remind", null, null, "calendar folder"],
  ["es", "No tengo tiempo de leer mi correo", "bea", null, null, ""],
  ["es", "Avísame si no hay correos nuevos", "bea", null, null, ""],
  ["es", "Recuérdame a la una que tengo una cita", "tomay remind", null, "13:00", ""],
  ["es", "RECUERDAME los sabados regar las plantas", "remind", "weekly:6", null, ""],
  ["es", "Escribe un poema cuando te lo pida", "", "manual", null, ""],
  // Both languages at once.
  ["es", "every morning dime qué hay en mi calendario", "tomay", "daily", "09:00", ""],
  ["en", "Remind me del correo at 5", "bea remind", null, "17:00", ""],
  ["es", "Resume my inbox cada viernes, pero no toques mi calendar", "bea", "weekly:5", null, "calendar"],
];

describe("what a sentence asks for", () => {
  for (const [lang, sentence, picks, schedule, time, negated, heard] of CORPUS) {
    it(`${lang} · ${sentence || "(empty)"}`, () => {
      const m = match(sentence);
      expect(m.picks.join(" ")).toBe(picks);
      expect(m.schedule).toBe(schedule);
      expect(m.time).toBe(time);
      expect(m.negated.join(" ")).toBe(negated);
      if (heard !== undefined && lang === "en") expect(heardWords(m, t)).toBe(heard);
    });
  }
  it("a one-time wish keeps its day, and 'every other' is no schedule at all", () => {
    expect(match("Remind me tomorrow at 5 pm to call Dad")).toMatchObject({ schedule: "once", time: "17:00", day: "tomorrow" });
    expect(match("Recuérdame mañana a las 5")).toMatchObject({ schedule: "once", day: "tomorrow" });
    expect(match("Remind me tonight to call Dad")).toMatchObject({ schedule: "once", day: "today" });
    expect(match("Remind me on Friday to pay rent").day).toBeNull();
    expect(match("Every other Friday, summarize my repo")).toMatchObject({ picks: ["repo"], schedule: null });
    expect(match("Léeme las noticias por la mañana").day).toBeNull();
  });
  it("the schedule alone has words, so a warning can quote it", () => {
    expect(scheduleWords(match("Every Friday, summarize changes in my repo."), t)).toBe("every Friday");
    expect(scheduleWords(match("Every day at 5:30 pm, read my page"), t)).toBe("every day at 5:30 PM");
    expect(scheduleWords(match("Remind me tomorrow at 5 pm to call Dad"), t)).toBe("once, tomorrow at 5 PM");
    expect(scheduleWords(match("Watch my repo"), t)).toBe("");
    expect(heardWords({ ...match("Every Friday, summarize changes in my repo."), picks: [] }, t)).toBe("Every Friday.");
  });
  it("the two inbox sentences give the same explicit choice", () => {
    expect(match("Remind me to check my inbox").picks).toEqual(match("Check my inbox and remind me").picks);
    expect(match("Remind me to check my inbox").picks).toEqual(["bea", "remind"]);
  });
});

describe("a schedule, said and written", () => {
  it("reads a time phrase into the page's own shape, and a one-time wish into nothing chosen", () => {
    expect(whenFromSaid("daily", "17:00")).toEqual({ when: { days: "daily", hour: 17 }, once: false });
    expect(whenFromSaid("weekday", null)).toEqual({ when: { days: "weekday", hour: 7 }, once: false });
    expect(whenFromSaid("weekly:5", null)).toEqual({ when: { days: [5], hour: 8 }, once: false });
    expect(whenFromSaid("weekly:1,4", "09:15")).toEqual({ when: { days: [1, 4], hour: 9, minute: 15 }, once: false });
    expect(whenFromSaid("hourly", "09:00")).toEqual({ when: "hourly", once: false });
    expect(whenFromSaid("once", "17:00")).toEqual({ when: null, once: true });
    expect(whenFromSaid(null, null)).toEqual({ when: null, once: false });
  });
  it("writes cron the kernel takes", () => {
    expect(cronOf({ days: "weekday", hour: 7 })).toBe("0 7 * * 1-5");
    expect(cronOf({ days: [5], hour: 17 })).toBe("0 17 * * 5");
    expect(cronOf({ days: "weekend", hour: 9, minute: 30 })).toBe("30 9 * * 0,6");
    expect(cronOf("hourly")).toBe("0 * * * *");
    expect(cronOf("manual")).toBeNull();
    for (const c of CHIPS) expect(cronOf(c.when) === null || /^\d+ [\d*]+ \* \* [\d,*-]+$/.test(cronOf(c.when)!)).toBe(true);
  });
  it("an hourly schedule capped under 24 runs stops early, counting from midnight", () => {
    expect(hourlyStopsAt("hourly", 6)).toBe(5);
    expect(hourlyStopsAt("hourly", 24)).toBeNull();
    expect(hourlyStopsAt({ days: "daily", hour: 9 }, 6)).toBeNull();
  });
});

describe("one authoritative value for each thing the person edits", () => {
  const base: Config = { template: "folder", name: "pebble", kind: "penguin", tagline: "", job: "", where: { folder: "/Users/h/Notes" }, when: { days: "weekday", hour: 9 }, model: "gemini/x", priced: true, cap: 0.05, runs: 6, memory: false };
  it("a reminder's job is derived from what it should say, so changing the words leaves no trace of the old ones", () => {
    const a = deriveJob("remind", { say: "call Dad" }, t), b = deriveJob("remind", { say: "buy milk" }, t);
    expect(a).toContain("call Dad");
    expect(b).toContain("buy milk");
    expect(b).not.toContain("call Dad");
  });
  it("no template job carries a time or a comparison with a run that never happened", () => {
    for (const tpl of ["folder", "repo", "page", "remind"] as const) {
      const job = deriveJob(tpl, { folder: "Notes", repo: "o/r", url: "https://x.example/a", say: "hi" }, t);
      expect(job).not.toMatch(/\b(every (day|morning|evening|monday|friday|week|hour)|weekdays?|mondays?|fridays?|at \d)\b/i);
      expect(job).not.toMatch(/since last week/i);
    }
    expect(deriveJob("repo", { repo: "o/r" }, t)).toMatch(/first run is the baseline/);
  });
  it("a hand-edited job follows its destination where the old value appears, and says when it can't", () => {
    expect(rewriteJob("Index /Users/h/Notes and keep it tidy.", "/Users/h/Notes", "/Users/h/Docs")).toEqual({ job: "Index /Users/h/Docs and keep it tidy.", stale: false });
    expect(rewriteJob("Index my notes and keep them tidy.", "/Users/h/Notes", "/Users/h/Docs")).toEqual({ job: "Index my notes and keep them tidy.", stale: true });
    expect(rewriteJob("x", "", "y")).toEqual({ job: "x", stale: true });
    expect(rewriteJob("Watch o/r closely.", "", "o/r")).toEqual({ job: "Watch o/r closely.", stale: false });
    // a two-letter fragment is never rewritten (it would garble every word that holds it)
    expect(rewriteJob("Read https://example.com and tell me what is new.", "ht", "h")).toEqual({ job: "Read https://example.com and tell me what is new.", stale: false });
  });
  it("the body names the host, never the target, and the folder's writes ask unless allowed", () => {
    const b = bodyOf({ ...base, template: "page", kind: "cat", where: { url: "https://docs.example.com/changelog?x=1" }, memory: true, memoryWrite: "allow" })!;
    expect(b.web).toEqual({ hosts: ["docs.example.com"] });
    expect(b.fs).toBeNull();
    expect(b.memory).toBe(true);
    expect(b.memoryWrite).toBe("allow");
    expect(b.schedule).toEqual({ cron: "0 9 * * 1-5" });
    const f = bodyOf(base)!;
    expect(f.fs).toEqual({ path: "/Users/h/Notes", write: "ask" });
    expect(bodyOf({ ...base, where: { folder: "/Users/h/Notes", write: true } })!.fs!.write).toBe("allow");
    expect(bodyOf({ ...base, template: "repo", where: { repo: "o/r" } })!.web).toEqual({ hosts: ["api.github.com"] });
    expect(bodyOf({ ...base, template: "remind", where: { say: "hi" } })!.web).toBeNull();
    expect(bodyOf({ ...base, template: "remind", where: { say: "hi" } })!.fs).toBeNull();
    expect(bodyOf({ ...base, priced: false })!.maxCostUsd).toBeNull();
  });
  it("nothing is written until a schedule is chosen, and each template says what is missing", () => {
    expect(bodyOf({ ...base, when: null })).toBeNull();
    expect(blocker({ ...base, when: null })).toBe("when");
    expect(blocker({ ...base, template: "repo", where: { repo: "garu" } })).toBe("repo");
    expect(blocker({ ...base, template: "page", where: { url: "docs.example.com" } })).toBe("url");
    expect(blocker({ ...base, template: "remind", where: { say: "  " } })).toBe("say");
    expect(blocker({ ...base, template: "blank", job: "" })).toBe("job");
    expect(blocker({ ...base, name: "Pebble" })).toBe("name");
    expect(blocker(base)).toBeNull();
    expect(repoOk("humbertovillanueva/garu")).toBe(true);
    expect(hostOf("http://x.example")).toBeNull();
  });
  it("the watcher templates keep a notebook they may write; the others don't", () => {
    expect(TEMPLATES.repo.memory && TEMPLATES.repo.memoryWrite).toBe("allow");
    expect(TEMPLATES.page.memory && TEMPLATES.page.memoryWrite).toBe("allow");
    expect(TEMPLATES.folder.memory).toBe(false);
    expect(TEMPLATES.remind.memory).toBe(false);
  });
});
