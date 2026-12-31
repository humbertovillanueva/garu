import { describe, expect, it } from "vitest";
import { match, heardWords, scheduleWords, whenFromSaid, cronOf, bodyOf, blocker, deriveJob, rewriteJob, hostOf, repoOk, hourlyStopsAt, mustChoose, customStart, firstRunOnce, reminderWords, CHIPS, TEMPLATES, type Config } from "./newAgent";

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
  ["en", "Remind me in 20 minutes to check the oven", "remind", null, null, ""],
  ["en", "Remind me on Friday to pay rent", "remind", null, null, ""],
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
    expect(match("Remind me tomorrow at 5 pm to call Dad")).toMatchObject({ schedule: "once", time: "17:00", day: "tomorrow", intent: "understood" });
    expect(match("Recuérdame mañana a las 5")).toMatchObject({ schedule: "once", day: "tomorrow", intent: "understood" });
    // an hour only implied by "tonight" is not a moment Garu places: the person sets it
    expect(match("Remind me tonight to call Dad")).toMatchObject({ schedule: "once", day: "today", time: null, intent: "ambiguous", phrase: "tonight" });
    expect(match("Remind me tonight at 9 to call Dad")).toMatchObject({ schedule: "once", day: "today", time: "21:00", intent: "understood" });
    expect(match("Remind me on Friday to pay rent")).toMatchObject({ schedule: null, day: null, intent: "unsupported", phrase: "on Friday" });
    expect(match("Every other Friday, summarize my repo")).toMatchObject({ picks: ["repo"], schedule: null, intent: "unsupported", phrase: "Every other Friday" });
    expect(match("Léeme las noticias por la mañana").day).toBeNull();
  });

  /* What the sentence said about when, in four kinds: nothing, understood, unsupported (quoted back), ambiguous (half of a moment). */
  const WHEN: [string, string, "none" | "understood" | "unsupported" | "ambiguous", string | null, string | null, string?][] = [
    // the reviewer's five: each was read as "once" with no day, or as nothing, and the template's daily 9 AM stood in
    ["en", "Remind me next Monday at 5 pm to call Dad", "unsupported", null, "17:00", "next Monday"],
    ["en", "Remind me every other Friday at 5 pm to call Dad", "unsupported", null, "17:00", "every other Friday"],
    ["en", "Remind me in 30 minutes to call Dad", "unsupported", null, null, "in 30 minutes"],
    ["en", "Remind me on January 15 at 5 pm to call Dad", "unsupported", null, "17:00", "on January 15"],
    ["es", "Recuérdame el lunes a las 5 de la tarde llamar a papá", "unsupported", null, "17:00", "el lunes"],
    // the rest of the list
    ["en", "Remind me next Friday to pay rent", "unsupported", null, null, "next Friday"],
    ["es", "Recuérdame el viernes que viene pagar la renta", "unsupported", null, null, "el viernes que viene"],
    ["es", "Recuérdame el próximo viernes pagar la renta", "unsupported", null, null, "el próximo viernes"],
    ["en", "Remind me this weekend to call Dad", "unsupported", null, null, "this weekend"],
    ["es", "Recuérdame este fin de semana llamar a papá", "unsupported", null, null, "este fin de semana"],
    ["en", "Remind me in two hours to take the bread out", "unsupported", null, null, "in two hours"],
    ["es", "Recuérdame en dos horas sacar el pan", "unsupported", null, null, "en dos horas"],
    ["es", "Recuérdame dentro de 30 minutos llamar a papá", "unsupported", null, null, "dentro de 30 minutos"],
    ["en", "Summarize my repo every two weeks", "unsupported", null, null, "every two weeks"],
    ["es", "Resume mi repo cada dos semanas", "unsupported", null, null, "cada dos semanas"],
    ["en", "Read this page the first Monday of each month", "unsupported", null, null, "the first Monday of each month"],
    ["es", "Lee esta página el primer lunes de cada mes", "unsupported", null, null, "el primer lunes de cada mes"],
    ["en", "Remind me on December 31 at 11 pm and on January 1 at 9 am", "unsupported", null, "23:00", "on December 31"],
    ["es", "Recuérdame el 31 de diciembre a las 11 de la noche", "unsupported", null, "23:00", "el 31 de diciembre"],
    ["es", "Recuérdame el 15 de enero a las 5 de la tarde llamar a papá", "unsupported", null, "17:00", "el 15 de enero"],
    ["en", "Remind me on 1/15 at 5 pm", "unsupported", null, "17:00", "1/15"],
    ["en", "Check my repo monthly", "unsupported", null, null, "monthly"],
    ["en", "Remind me next week to renew the passport", "unsupported", null, null, "next week"],
    // understood: a schedule Garu writes, or a moment it can place
    ["en", "Remind me every Friday at 5 pm to call Dad", "understood", "weekly:5", "17:00"],
    ["es", "Recuérdame los lunes a las 5 de la tarde llamar a papá", "understood", "weekly:1", "17:00"],
    ["en", "Remind me tomorrow at 5 pm to call Dad", "understood", "once", "17:00"],
    ["en", "Remind me tonight at 9 to call Dad", "understood", "once", "21:00"],
    ["en", "Read this page on weekends", "understood", "weekend", null],
    // ambiguous: half of a moment
    ["en", "Remind me at 5 to call Dad", "ambiguous", null, "17:00"],
    ["en", "Remind me today to call Dad", "ambiguous", "once", null, "today"],
    ["es", "Recuérdame hoy llamar a papá", "ambiguous", "once", null, "hoy"],
    ["en", "Remind me just once to call Dad", "ambiguous", "once", null, "just once"],
    // nothing said about when
    ["en", "Remind me to call Dad", "none", null, null],
    ["en", "Watch https://github.com/sveltejs/svelte", "none", null, null],
    // a URL's numbers are not a date
    ["en", "Read https://example.com/2026/12/31/post every morning", "understood", "daily", "09:00"],
    // the review's second round: phrasings that fell through to "none" and took the template's daily 9 AM
    ["en", "Remind me every 30 minutes to stand up", "unsupported", null, null, "every 30 minutes"],
    ["en", "Remind me every half hour to stand up", "unsupported", null, null, "every half hour"],
    ["en", "Remind me every year to renew the passport", "unsupported", null, null, "every year"],
    ["en", "Check my repo quarterly", "unsupported", null, null, "quarterly"],
    ["en", "Remind me twice a week to water the plants", "unsupported", null, null, "twice a week"],
    ["en", "Remind me 3 times a day to drink water", "unsupported", null, null, "3 times a day"],
    ["en", "Summarize my repo every few days", "unsupported", null, null, "every few days"],
    ["en", "Summarize my repo every ten days", "unsupported", null, null, "every ten days"],
    ["en", "Remind me the 15th of each month to pay rent", "unsupported", null, null, "the 15th of each month"],
    ["en", "Remind me on the 1st of every month to pay rent", "unsupported", null, null, "on the 1st of every month"],
    ["en", "Remind me at the end of the month to pay rent", "unsupported", null, null, "at the end of the month"],
    ["en", "Remind me on Fri to pay rent", "unsupported", null, null, "on Fri"],
    ["en", "Remind me in a month to renew the passport", "unsupported", null, null, "in a month"],
    ["en", "Remind me a week from today to call Dad", "unsupported", null, null, "a week from today"],
    ["en", "Remind me on 2027-01-15 at 5 pm to call Dad", "unsupported", null, "17:00", "2027-01-15"],
    ["en", "Remind me the day after tomorrow at 5 pm to call Dad", "unsupported", null, "17:00", "the day after tomorrow"],
    ["es", "Recuérdame pasado mañana a las 5 de la tarde llamar a papá", "unsupported", null, "17:00", "pasado mañana"],
    ["es", "Recuérdame cada quince días regar las plantas", "unsupported", null, null, "cada quince días"],
    ["es", "Recuérdame cada tercer día regar las plantas", "unsupported", null, null, "cada tercer día"],
    ["es", "Recuérdame dos veces por semana regar las plantas", "unsupported", null, null, "dos veces por semana"],
    ["es", "Recuérdame cada año renovar el pasaporte", "unsupported", null, null, "cada año"],
    ["es", "Recuérdame cada primero de mes pagar la renta", "unsupported", null, null, "cada primero de mes"],
    ["es", "Recuérdame a fin de mes pagar la renta", "unsupported", null, null, "a fin de mes"],
    ["es", "Recuérdame el día 15 pagar la renta", "unsupported", null, null, "el día 15"],
    ["es", "Recuérdame en un mes renovar el pasaporte", "unsupported", null, null, "en un mes"],
    ["es", "Recuérdame cada dos viernes a las 5 de la tarde llamar a papá", "unsupported", null, "17:00", "cada dos viernes"],
    ["es", "Recuérdame un viernes sí y uno no llamar a papá", "unsupported", null, null, "un viernes sí y uno no"],
    ["es", "Recuérdame este viernes llamar a papá", "unsupported", null, null, "este viernes"],
    ["es", "Recuérdame el último viernes del mes pagar la renta", "unsupported", null, null, "el último viernes del mes"],
    ["es", "Recuérdame el lunes y el jueves llamar a papá", "unsupported", null, null, "el lunes, el jueves"],
    ["en", "Remind me on Monday and Thursday at 9 to call Dad", "unsupported", null, "09:00", "on Monday, Thursday"],
    // an exclusion is not the schedule it excludes
    ["en", "Remind me at 5 every day except weekends", "unsupported", null, "17:00", "except weekends"],
    ["en", "Remind me every weekday except Friday", "unsupported", null, null, "except Friday"],
    // a repeat the sentence named wins over a stray moment in its job
    ["en", "Every morning tell me what's on my calendar this week", "understood", "daily", "09:00"],
    ["en", "Every Monday tell me about next week", "understood", "weekly:1", null],
    ["en", "Every Friday at 5, remind me what's due next week", "understood", "weekly:5", "17:00"],
    ["en", "Remind me every day that rent is due on January 15", "understood", "daily", null],
    ["en", "Remind me on weekdays to check in 5 minutes before the meeting", "understood", "weekday", null],
    ["en", "Every Friday at 5 pm, summarize this week's commits", "understood", "weekly:5", "17:00"],
    ["es", "Cada lunes dime qué hay esta semana", "understood", "weekly:1", null],
    ["es", "Cada mañana dime qué pasó el fin de semana", "understood", "daily", "09:00"],
    // an hour only implied is not placed
    ["en", "Remind me tomorrow morning to call Dad", "ambiguous", "once", null, "tomorrow morning"],
    ["es", "Recuérdame mañana por la mañana llamar a papá", "ambiguous", "once", null, "mañana por la mañana"],
    ["es", "Recuérdame más tarde llamar a papá", "unsupported", null, null, "más tarde"],
    ["en", "Remind me once to call Dad", "ambiguous", "once", null, "once"],
    ["es", "Léeme las noticias por la mañana", "ambiguous", null, "09:00", "por la mañana"],
    // more than one schedule: nothing chosen, both quoted, the person picks one first
    ["en", "Remind me tomorrow at 5 pm and every Friday at 9 am to call Dad", "ambiguous", null, null, "at 5 pm, at 9 am"],
    ["en", "Remind me every Friday at 9 am and tomorrow at 5 pm to call Dad", "ambiguous", null, null, "at 9 am, at 5 pm"],
    ["en", "Remind me every day at 8 am and 6 pm to take a walk", "ambiguous", null, null, "at 8 am, 6 pm"],
    ["en", "Remind me tomorrow and every Friday to call Dad", "ambiguous", null, null, "tomorrow, every Friday"],
    ["en", "Remind me every Friday and tomorrow to call Dad", "ambiguous", null, null, "every Friday, tomorrow"],
    ["en", "Remind me every hour next Monday to stretch", "ambiguous", null, null, "every hour, next Monday"],
    ["en", "Every weekday at 7 and on weekends at 9, read my page", "ambiguous", null, null, "at 7, at 9"],
    ["es", "Recuérdame mañana a las 5 y cada viernes a las 9 llamar a papá", "ambiguous", null, null, "a las 5, a las 9"],
    ["es", "Recuérdame cada viernes a las 9 y mañana a las 5 llamar a papá", "ambiguous", null, null, "a las 9, a las 5"],
    ["es", "Recuérdame cada día a las 8 y a las 6 de la tarde dar un paseo", "ambiguous", null, null, "a las 8, a las 6"],
    ["es", "Recuérdame mañana y cada viernes llamar a papá", "ambiguous", null, null, "mañana, cada viernes"],
    // one schedule with a mention of another time in the job stays one
    ["en", "Every Friday, remind me what's due tomorrow", "understood", "weekly:5", null],
    ["en", "Every Monday tell me what's on this week and what was due yesterday", "understood", "weekly:1", null],
    ["en", "Remind me every day at 5 to call Dad before dinner", "understood", "daily", "17:00"],
    ["en", "New issues and pull requests on Mondays and Thursdays at 9:15", "understood", "weekly:1,4", "09:15"],
    ["en", "Remind me at half past nine every morning", "understood", "daily", "09:30"],
    ["es", "Cada viernes recuérdame lo que vence mañana", "understood", "weekly:5", null],
    ["es", "Recuérdame todas las noches a las nueve y media tomar la pastilla", "understood", "daily", "21:30"],
    // and these still read as they did
    ["en", "Tidy my downloads on weekends", "understood", "weekend", null],
    ["en", "Watch https://github.com/sveltejs/svelte once a week", "understood", "weekly:1", null],
    ["en", "Remind me every day at 17:30 to stand up", "understood", "daily", "17:30"],
    ["en", "Check the news every hour", "understood", "hourly", null],
    ["es", "Vigila los issues de mi repositorio los lunes", "understood", "weekly:1", null],
  ];
  describe("what the sentence said about when", () => {
    for (const [lang, sentence, intent, schedule, time, phrase] of WHEN) {
      it(`${lang} · ${sentence} → ${intent}`, () => {
        const m = match(sentence);
        expect(m.intent).toBe(intent);
        expect(m.schedule).toBe(schedule);
        expect(m.time).toBe(time);
        if (phrase !== undefined) expect(m.phrase).toBe(phrase);
        if (intent === "unsupported") expect(m.phrase).toBeTruthy();
        if (intent !== "ambiguous" || schedule !== null) expect(m.multiple).toBeUndefined();
        if (intent === "unsupported" || intent === "ambiguous") expect(mustChoose(m)).toBe(true);
        if (intent === "none") expect(mustChoose(m)).toBe(false);
        if (intent === "understood") expect(mustChoose(m)).toBe(schedule === "once");
      });
    }
    it("more than one schedule is said so on the first screen", () => {
      for (const s of ["Remind me tomorrow at 5 pm and every Friday at 9 am to call Dad", "Remind me every day at 8 am and 6 pm to take a walk", "Remind me every hour next Monday to stretch", "Recuérdame mañana y cada viernes llamar a papá", "Every weekday at 7 and on weekends at 9, read my page"])
        expect(match(s).multiple, s).toBe(true);
      for (const s of ["Every Friday, remind me what's due tomorrow", "Remind me every day at 5 to call Dad before dinner", "Remind me tomorrow at 5 pm to call Dad", "Remind me at 5 to call Dad", "Remind me next Monday at 5 pm to call Dad"])
        expect(match(s).multiple, s).toBeUndefined();
      expect(heardWords(match("Remind me tomorrow at 5 pm and every Friday at 9 am to call Dad"), t)).toBe("a reminder. More than one schedule in there (at 5 pm, at 9 am); you choose which to set up first on the next screen.");
      expect(mustChoose(match("Remind me every day at 8 am and 6 pm to take a walk"))).toBe(true);
      expect(firstRunOnce(match("Remind me tomorrow and every Friday to call Dad"), "manual", "call Dad")).toEqual({ say: "call Dad", time: null, day: null, phrase: "tomorrow, every Friday" });
    });
    it("the words are quoted as typed, accents and case kept, and the heard line says they can't be set up", () => {
      const m = match("Recuérdame el PRÓXIMO lunes a las 5 de la tarde");
      expect(m.phrase).toBe("el PRÓXIMO lunes");
      expect(heardWords(match("Remind me next Monday at 5 pm to call Dad"), t)).toBe("a reminder, next Monday at 5 PM. Garu can't set up “next Monday” from here yet; you pick when on the next screen.");
      expect(scheduleWords(match("Remind me every other Friday at 5 pm"), t)).toBe("every other Friday at 5 PM");
    });
    it("a refused clause's schedule words don't count", () => {
      expect(match("Don't remind me every other day, just watch my repo").intent).toBe("none");
    });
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

describe("nothing is chosen for the person when the sentence's when can't be set up", () => {
  it("“Another time…” starts at the hour the sentence named", () => {
    expect(customStart(match("Remind me at 5:30 to call Dad"))).toEqual({ days: "daily", hour: 17, minute: 30 });
    expect(customStart(match("Remind me next Monday to call Dad"))).toEqual({ days: "daily", hour: 9 });
    expect(customStart(null)).toEqual({ days: "daily", hour: 9 });
  });
  it("the first-run strip hears of a one-time wish only when “Only when I ask” was chosen, with just what the sentence said", () => {
    const once = match("Remind me tomorrow at 5 pm to call Dad");
    expect(firstRunOnce(once, "manual", "call Dad")).toEqual({ say: "call Dad", time: "17:00", day: "tomorrow", phrase: null });
    // a repeat chosen on purpose is the answer: no second, one-time Routine is offered
    expect(firstRunOnce(once, { days: "daily", hour: 17 }, "call Dad")).toBeNull();
    expect(firstRunOnce(once, "hourly", "call Dad")).toBeNull();
    // a day Garu can't place keeps its words and no day: the strip never guesses one
    expect(firstRunOnce(match("Remind me next Monday at 5 pm to call Dad"), "manual", "call Dad")).toEqual({ say: "call Dad", time: "17:00", day: null, phrase: "next Monday" });
    expect(firstRunOnce(match("Remind me at 5 to call Dad"), "manual", "call Dad")).toEqual({ say: "call Dad", time: "17:00", day: null, phrase: null });
    // nothing said about when, or a schedule that was understood and written: nothing to offer
    expect(firstRunOnce(match("Remind me to call Dad"), "manual", "call Dad")).toBeNull();
    expect(firstRunOnce(match("Remind me every Friday to call Dad"), "manual", "call Dad")).toBeNull();
    expect(firstRunOnce(null, "manual", "x")).toBeNull();
  });
});

describe("the words of a reminder", () => {
  const say = (s: string) => reminderWords(s, match(s));
  it("keep the message and drop the when, the time and the words Garu quoted back", () => {
    for (const s of ["Remind me next Monday at 5 pm to call Dad", "Remind me on January 15 at 5 pm to call Dad", "Remind me every other Friday at 5 pm to call Dad", "Remind me in 30 minutes to call Dad",
      "Remind me tomorrow at 5 pm to call Dad", "Remind me tonight to call Dad", "Remind me every day at 17:30 to call Dad", "Remind me on Monday and Thursday at 9 to call Dad", "Remind me at 5 every day except weekends to call Dad", "Remind me the day after tomorrow at 5 pm to call Dad"])
      expect(say(s), s).toBe("call Dad");
    for (const s of ["Recuérdame el lunes a las 5 de la tarde llamar a papá", "Recuérdame el 15 de enero a las 5 de la tarde llamar a papá", "Recuérdame mañana a las 5 llamar a papá", "Recuérdame el lunes y el jueves llamar a papá", "Recuérdame pasado mañana a las 5 de la tarde llamar a papá", "Recuérdame cada dos viernes a las 5 de la tarde llamar a papá"])
      expect(say(s), s).toBe("llamar a papá");
    expect(say("Remind me every day at 17:30 to stand up")).toBe("stand up");
    // a day word inside the message of a repeat is the message
    expect(say("Every Friday at 9 am, remind me what's due tomorrow")).toBe("what's due tomorrow");
    expect(say("Cada viernes recuérdame lo que vence mañana")).toBe("lo que vence mañana");
    expect(say("Remind me tomorrow at 5 pm and every Friday at 9 am to call Dad")).toBe("call Dad");
    expect(say("Remind me every day at 8 am and 6 pm to take a walk")).toBe("take a walk");
    expect(say("Recuérdame mañana a las 5 y cada viernes a las 9 llamar a papá")).toBe("llamar a papá");
  });
  it("is empty when nothing was taken out, so the page keeps the sentence", () => {
    expect(say("call Dad")).toBe("");
    expect(reminderWords("Remind me", match("Remind me"))).toBe("");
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
