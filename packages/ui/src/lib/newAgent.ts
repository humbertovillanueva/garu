/**
 * The New Agent page's brain, pure: what a sentence asks for (by its words, English and Spanish read together), the
 * four things Garu can build without a sign-in, how a schedule is said and written, and the one body the server gets.
 * No DOM, no i18n import: words come through the `t` handed in, so this runs in plain node.
 *
 *   match("Don't read my email, just remind me at 5")
 *   → { picks: ["remind"], schedule: null, time: "17:00", negated: ["email"], intent: "ambiguous" }
 *
 * A pick is a proposal: it never grants anything. More than one pick means the person chooses. A topic the sentence
 * refused is in `negated` and never becomes a tool. What the sentence said about when is one of four things
 * (`intent`): nothing; a schedule Garu writes, or a one-time moment it can place (today or tomorrow, at a time); words
 * that name a time Garu can't set up from here ("next Monday", "every other Friday", "in 30 minutes", "January 15");
 * or a part of one (a time without days, a day without a time). Only the second fills the page in; the others leave
 * the choice to the person, with the words quoted, so a template's default never stands in for what was asked.
 */
import type { T } from "./asks";

export type Pick = "bea" | "tomay" | "bull" | "nudge" | "atlas" | "repo" | "folder" | "page" | "remind";
export type Topic = "email" | "calendar" | "tickers" | "streak" | "backlog" | "repo" | "folder" | "page";
export type Said = "daily" | "weekday" | "weekend" | `weekly:${string}` | "hourly" | "manual" | "once";
export type Intent = "none" | "understood" | "unsupported" | "ambiguous";
export interface Match {
  picks: Pick[]; schedule: Said | null; time: string | null; negated: Topic[];
  /** The day a one-time wish named, when it did. */
  day?: "today" | "tomorrow" | null;
  intent: Intent;
  /** The words that said when, as typed, when Garu has to ask about them: "next Monday", "every other Friday", "today". */
  phrase?: string | null;
  /** The sentence named more than one schedule ("tomorrow at 5 and every Friday at 9", "at 8 am and 6 pm"): this setup takes one at a time, so the choice is the person's. */
  multiple?: boolean;
}

export const ORDER: Pick[] = ["bea", "tomay", "bull", "nudge", "atlas", "repo", "folder", "page", "remind"];
/** Garu's own catalog agents: a template's suggested name never takes one of these, so "Watch a repo" is never a second Rook. */
export const CATALOG_NAMES = ["bea", "tomay", "bull", "rook", "nudge", "atlas", "tick", "pip", "nook", "vault"];

/** Lowercase, no accents, straight apostrophes: "mañana" becomes "manana", so the tables below carry no accents. */
export const normalize = (s: string): string => String(s).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[\u2018\u2019\u02bc]/g, "'").replace(/\s+/g, " ").trim();

const TOPICS: [Pick, Topic, string][] = [
  ["bea", "email", "e-?mails?|gmail|inbox|mailbox|mail|correos?|bandeja|buzon"],
  ["tomay", "calendar", "calendars?|calendarios?|meetings?|appointments?|agenda|my day|mi dia|reunion(?:es)?|juntas?|citas?"],
  ["bull", "tickers", "tickers?|stocks?|stock market|portfolio|investments?|acciones|bolsa|inversiones|cotizacion(?:es)?"],
  ["nudge", "streak", "commit streak|streak|racha"],
  ["atlas", "backlog", "linear|backlog"],
  ["repo", "repo", "repos?|repositor(?:y|ies|ios?)|github|pull requests?|commits?|issues?"],
  ["folder", "folder", "folders?|director(?:y|ies)|files?|documents|downloads|(?:my|the) notes|carpetas?|archivos?|documentos|descargas|(?:mis|las) notas"],
  ["page", "page", "https?://\\S+|web ?pages?|pages?|web ?sites?|sites?|web|blogs?|news|paginas?|sitios?|noticias"],
];
const REMIND = "remind(?:s|er|ers|ing)?|nudge me|(?:do not|don't|dont|never) (?:let me )?forget|(?:do not|don't|dont) let me miss|recuerda(?:me|melo)?|recordar(?:me|melo)?|recordatorios?|acuerdame|no (?:te |se te )?olvid(?:es|e)|no (?:me )?dejes (?:que )?(?:me )?olvid(?:ar|e)";
const re = (src: string, flags = "") => new RegExp(`(?<![\\w-])(?:${src})(?![\\w-])`, flags);
const ANY = TOPICS.map((x) => x[2]).join("|");
const DET = "(?:(?:any|all|my|the|your|of|in|at|mi|mis|el|la|los|las|tu|tus|ningun|ninguna|de|en|al)\\s+)*";

// What the sentence refuses. WIDE holds for the whole clause ("don't open or read my inbox"); NEAR only for the thing
// right after it ("not my calendar"); some "no"s ask for help or describe a state ("I never remember", "if there is no mail").
const WIDE = "don't|dont|do not|does not|doesn't|never|without|no need to|must not|mustn't|should not|shouldn't|stay out of|keep out of|leave out|no|nunca|jamas|sin|tampoco";
const NEAR = "not|except|except for|ignore|skip|avoid|excepto|salvo|menos|ignora|evita|ni|nor";
const NOT_A_REFUSAL = /(?:\bi (?:always )?|\bwhy |\bif [^,]*|\bwhen(?:ever)? [^,]*|\bwhether [^,]*|\bsi [^,]*|\bcuando [^,]*|\bthere(?:'s| is| are| was| were) |\b(?:is|are|has|have|hay) )$/;
const WANTS = /^(?:don't|dont|do not|no) (?:want|like|need|quiero|necesito)\b/;
const FIRST_PERSON = /^(?:no|nunca|jamas) (?:tengo|puedo|alcanzo|logro|recuerdo|me acuerdo|se|leo|reviso|llego)\b/;
const VERBS = "remind|tell|read|watch|check|send|summari[sz]e|sort|give|post|show|keep|look|recuerda|recuerdame|dime|avisa|avisame|lee|vigila|resume|revisa|manda|ordena|muestrame|dame";
const STOP = new RegExp(`[.!?;](?=\\s|$)|(?<![\\w-])(?:but|just|only|instead|rather|because|so|pero|solo|solamente|sino|mejor|porque|asi que)(?![\\w-])`);
/** Refusing to send or delete is not refusing to read: "sort my email but never delete email" is still about the email. */
const ACTS = /\b(?:send|delete|reply|answer|archive|move|forward|draft|write|edit|change|remove|envies|mandes|borres|elimines|respondas|contestes|archives|muevas|escribas|edites|cambies)\b/;

/** The stretches of the text a refusal covers: [start, end, only about acting?]. */
function refusals(text: string): [number, number, boolean][] {
  const out: [number, number, boolean][] = [];
  for (const m of text.matchAll(re(WIDE, "g"))) {
    const at = m.index ?? 0;
    const rest = text.slice(at), before = text.slice(0, at).split(/[,.;!?]/).pop() ?? "";
    if (re(REMIND).exec(rest)?.index === 0) continue;
    if (/^(?:no|never|nunca)[,.!]/.test(rest)) continue;
    if (/^(?:no solo|don't only|do not only)\b/.test(rest) || FIRST_PERSON.test(rest)) continue;
    if (NOT_A_REFUSAL.test(before) && !WANTS.test(rest)) continue;
    let end = rest.length;
    const stop = STOP.exec(rest.slice(m[0].length));
    if (stop) end = m[0].length + stop.index;
    for (const a of rest.slice(0, end).matchAll(new RegExp(`(?:,| and| y| then| luego)\\s+(?:(?:and|y|then|please|por favor)\\s+)*(?=(?:${VERBS})\\b)`, "g")))
      if (re(ANY).test(rest.slice(0, a.index))) { end = a.index ?? end; break; }
    for (const c of rest.slice(0, end).matchAll(/,/g)) {
      if (!new RegExp(`^,\\s*(?:(?:and|or|nor|y|o|ni)\\s+)?${DET}(?:${ANY})(?![\\w-])`).test(rest.slice(c.index))) { end = c.index ?? end; break; }
    }
    out.push([at, at + end, ACTS.test(rest.slice(0, end))]);
  }
  for (const m of text.matchAll(new RegExp(`(?<![\\w-])(?:${NEAR})\\s+${DET}(?:${ANY})(?![\\w-])`, "g"))) {
    const at = m.index ?? 0;
    if (!/\bif [^,]*$/.test(text.slice(0, at))) out.push([at, at + m[0].length, false]);
  }
  for (const m of text.matchAll(new RegExp(`(?:leave|deja)\\s+${DET}(?:${ANY})\\s+(?:alone|out|en paz|fuera)`, "g"))) { const at = m.index ?? 0; out.push([at, at + m[0].length, false]); }
  return out;
}

const DAY = [["sundays?", "domingos?"], ["mondays?", "lunes"], ["tuesdays?", "martes"], ["wednesdays?", "miercoles"], ["thursdays?", "jueves"], ["fridays?", "viernes"], ["saturdays?", "sabados?"]];
const NUM: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, una: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10, once: 11, doce: 12 };
const EVERY = "every(?: single)?|each|cada|todos los|todas las";
const NAMES = DAY.map((w) => w.join("|")).join("|");
const ABBR = "mon|tues?|wed|thur?s?|fri|sat|sun";
const MONTHS = "january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sept?|oct|nov|dec|enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre";
const COUNT = "\\d+|an?|one|two|three|four|five|six|seven|eight|nine|ten|fifteen|twenty|thirty|forty|forty-five|fifty|half an|a couple of|a few|few|several|un|una|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|quince|veinte|treinta|cuarenta|cincuenta|media|un par de|unos|unas|pocos|varios|tercer";
const UNITS = "minutes?|mins?|hours?|hrs?|days?|weeks?|months?|years?|minutos?|min|horas?|dias?|semanas?|mes(?:es)?|anos?";
/**
 * Words that conflict with every schedule Garu writes (every other, every N, N times a, monthly, yearly, "except
 * weekends"): read before the schedule tables, quoted back, and the person chooses.
 */
const CONFLICTS = [
  `every (?:other|second|third|${COUNT}) (?:${UNITS}|${NAMES})|every (?:half|quarter) (?:an )?hour|cada (?:${COUNT}) (?:${UNITS}|${NAMES})|cada (?:media hora|cuarto de hora)|bi-?weekly|fortnightly|every fortnight|quincenal(?:mente)?|cada quincena|un(?:a|o)? (?:semana|dia|${NAMES}) si y (?:una|uno|otr[oa]) no|(?:twice|thrice|\\d+ times|(?:${COUNT}) times) (?:a|per|every) (?:day|week|month|year|hour)|once (?:a|per|every) (?:fortnight|month|year|quarter)|(?:dos|tres|\\d+|varias) veces (?:al|por|a la|cada) (?:dia|semana|mes|ano|hora)|una vez (?:al|por|cada) (?:mes|ano|quincena)`,
  `(?:on )?(?:the )?(?:first|second|third|fourth|last|1st|2nd|3rd|4th|\\d{1,2}(?:st|nd|rd|th)) (?:${NAMES}|day)? ?of (?:each|every|the) month|every \\d{1,2}(?:st|nd|rd|th)(?: of the month)?|(?:el )?(?:primer|segundo|tercer|cuarto|ultimo) (?:${NAMES}|dia) de(?:l| cada) mes|(?:el )?(?:dia )?\\d{1,2} de cada mes|cada (?:dia )?(?:\\d{1,2}|primero) de(?:l)? mes|(?:at the )?end of (?:the|each|every) month|a fin(?:al(?:es)?)? de mes|monthly|every month|once a month|cada mes|mensual(?:mente)?|una vez al mes|yearly|annually|every year|quarterly|every quarter|anual(?:mente)?|cada ano|todos los anos|trimestral(?:mente)?|cada trimestre`,
  `(?:except|except for|but not|excepto|salvo|menos) (?:on |los |el |the )?(?:weekends?|weekdays?|fin(?:es)? de semana|${NAMES})`,
].map((src) => re(src));
/**
 * Words that name one moment Garu can't place from here: a coming day ("next Monday", "this weekend", "el lunes que
 * viene"), a delay ("in 30 minutes"), a calendar date. Read after the schedule tables, so a repeat the sentence named
 * wins over a stray "this week" in its job; quoted back, and the person chooses.
 */
const MOMENTS = [
  `(?:the )?(?:day|morning|afternoon|evening|night) after tomorrow|pasado manana|dentro de dos dias`,
  `(?:next|this coming|this) (?:${NAMES}|${ABBR}|week|weekend|month)|(?:el|la|este|esta) (?:proxim[oa]|siguiente) (?:${NAMES}|semana|fin de semana|mes)|(?:el |la )?(?:${NAMES}|semana|fin de semana|mes) que viene|(?:el |la )?proxim[oa] (?:${NAMES}|semana|fin de semana|mes)|(?:este|el) fin de semana|esta semana|este mes|a (?:week|month|year) from (?:today|tomorrow|now)|de hoy en (?:ocho|quince)`,
  `in (?:${COUNT}) (?:${UNITS})|(?:en|dentro de) (?:${COUNT}) (?:${UNITS})`,
  `(?:on )?(?:the )?(?:${MONTHS})\\.? \\d{1,2}(?:st|nd|rd|th)?(?:,? \\d{4})?|(?:on )?(?:the )?\\d{1,2}(?:st|nd|rd|th)? (?:of )?(?:${MONTHS})(?:,? \\d{4})?|on the \\d{1,2}(?:st|nd|rd|th)|the \\d{1,2}(?:st|nd|rd|th)(?![\\w])|(?:el )?(?:dia )?\\d{1,2} de (?:${MONTHS})(?: de \\d{4})?|el (?:dia )?\\d{1,2}(?![\\w:./-])(?! de )|\\d{4}-\\d{2}-\\d{2}|\\d{1,2}/\\d{1,2}(?:/\\d{2,4})?`,
  `(?:on|next|this) (?:${ABBR})\\.?(?![\\w])|later today|later on|later|mas tarde`,
].map((src) => re(src));
/** One day named without "every": "on Friday", "el lunes", "este viernes". All of them, for the quote. */
const SINGLE_DAY = new RegExp(`(?<![\\w-])(?:on |el |the |este |esta |next |this )?(?:${NAMES})(?![\\w-])`, "g");
const ONCE = "tomorrow (?:morning|afternoon|evening|night)|tomorrow|today(?!'s)|tonight|this (?:morning|afternoon|evening)|just once|one time|once(?! (?:a|an|per|every)(?![\\w-]))|manana (?:por|en) la (?:manana|tarde|noche)|manana|hoy|esta (?:manana|tarde|noche)|una sola vez";
const NO_URLS = (s: string) => s.replace(/https?:\/\/\S+/g, (u) => " ".repeat(u.length));

type Sched = { said: Said | null; unsupported: boolean; /** The words that said it, in the text handed in; several joined with ", ". */ phrase: string | null };
function scheduleOf(text: string): Sched {
  const plain = NO_URLS(text);
  const at = (rx: RegExp, s = plain) => rx.exec(s)?.[0] ?? null;
  const said = (said: Said | null, phrase: string | null = null): Sched => ({ said, unsupported: false, phrase });
  const cant = (phrase: string | null): Sched => ({ said: null, unsupported: true, phrase });
  if (re("hourly|(?:every|each|cada) (?:hour|hora)|once an hour|una vez (?:por|a la) hora").test(plain)) return said("hourly");
  if (re("(?:only )?when(?:ever)? i ask(?: you)?|on demand|cuando (?:yo )?(?:te )?(?:lo )?(?:pida|pregunte)").test(plain)) return said("manual");
  for (const rx of CONFLICTS) { const w = at(rx); if (w) return cant(w); }
  if (re("weekdays?|work(?:ing)? ?days?|monday (?:to|through|thru) friday|entre semana|dias? (?:laborables?|habiles)|(?:de )?lunes a viernes").test(plain)) return said("weekday");
  // "on weekends" repeats; "this weekend" and "el fin de semana" name one, and fall through to the moments
  if (re("(?:every|each|on|cada|los|todos los) (?:weekends?|fin(?:es)? de semana)|weekends|fines de semana").test(plain)) return said("weekend");
  const days = DAY.flatMap((w, i) => (re(w.join("|")).test(plain) ? [i] : []));
  const weekly = re("weekly|once a week|(?:every|each|cada) (?:week|semana)|semanal(?:mente)?|una vez (?:a la|por) semana").test(plain);
  if (days.length) {
    const plural = DAY.map((w) => w[0]!.replace("?", "")).join("|") + "|domingos|sabados";
    if (weekly || re(`(?:${EVERY}|los) (?:${NAMES})|${plural}`).test(plain)) return said(`weekly:${days.join(",")}`);
  }
  if (re(`(?:${EVERY}) (?:days?|mornings?|afternoons?|evenings?|nights?|dias?|mananas?|tardes?|noches?)|daily|nightly|mornings|evenings|once a day|a diario|diari(?:o|a|amente)|una vez al dia`).test(plain)) return said("daily");
  if (weekly) return said("weekly:1");
  for (const rx of MOMENTS) { const w = at(rx); if (w) return cant(w); }
  if (days.length) return cant([...plain.matchAll(SINGLE_DAY)].map((m) => m[0]).join(", ") || null);
  const morning = at(re("manana (?:por|en) la (?:manana|tarde|noche)"));
  if (morning) return said("once", morning);
  const rest = plain.replace(/\b(?:por|en|de) la manana\b/g, " ");
  const once = at(re(ONCE), rest);
  if (once) return said("once", once);
  return said(null);
}

/** A match's span in the text, for telling two schedules apart. */
type Span = { at: number; end: number; words: string };
const spans = (rx: RegExp, s: string): Span[] => [...s.matchAll(new RegExp(rx.source, rx.flags.includes("g") ? rx.flags : rx.flags + "g"))].map((m) => ({ at: m.index ?? 0, end: (m.index ?? 0) + m[0].length, words: m[0] }));
const overlaps = (a: Span, b: Span) => a.at < b.end && b.at < a.end;
/** Every clock time in the text ("5 pm", "17:30", "at 5", "a las nueve y media", "noon"), overlapping forms counted once. */
function clockSpans(text: string): Span[] {
  const all = [
    ...spans(/(?<![\w:$.])\d{1,2}(?:[:.]\d{2})?\s?[ap]\.?\s?m\b/g, text),
    ...spans(/(?<![\w:$.])\d{1,2}:\d{2}(?![\w:])/g, text),
    ...spans(new RegExp(`(?<![\\w-])(?:at(?: about| around)?|around|a las?|sobre las|half past) (?:\\d{1,2}|${Object.keys(NUM).join("|")})(?: y (?:media|cuarto))?(?! (?:${ANY}|things?|days?|hours?|minutes?|cosas|dias|horas|minutos)(?![\\w-]))(?![\\w%/-])`, "g"), text),
    ...spans(re("noon|midday|mediodia|midnight|medianoche", "g"), text),
  ].sort((a, b) => a.at - b.at);
  const out: Span[] = [];
  for (const s of all) { const last = out.at(-1); if (last && overlaps(last, s)) { last.end = Math.max(last.end, s.end); last.words = text.slice(last.at, last.end); } else out.push({ ...s }); }
  return out;
}
/** The schedule words of each kind Garu knows, with their spans, so a second kind in the same sentence can be seen. */
const KINDS: [string, RegExp][] = [
  ["hourly", re("hourly|(?:every|each|cada) (?:hour|hora)|once an hour|una vez (?:por|a la) hora", "g")],
  ["weekday", re("weekdays?|work(?:ing)? ?days?|monday (?:to|through|thru) friday|entre semana|dias? (?:laborables?|habiles)|(?:de )?lunes a viernes", "g")],
  ["weekend", re("(?:every|each|on|cada|los|todos los) (?:weekends?|fin(?:es)? de semana)|weekends|fines de semana", "g")],
  ["weekly", re(`(?:${EVERY}|los) (?:${NAMES})|${DAY.map((w) => w[0]!.replace("?", "")).join("|")}|domingos|sabados|weekly|once a week|(?:every|each|cada) (?:week|semana)|semanal(?:mente)?|una vez (?:a la|por) semana`, "g")],
  ["daily", re(`(?:${EVERY}) (?:days?|mornings?|afternoons?|evenings?|nights?|dias?|mananas?|tardes?|noches?)|daily|nightly|mornings|evenings|once a day|a diario|diari(?:o|a|amente)|una vez al dia`, "g")],
];
/** Between two schedule phrases, only a time, a conjunction or punctuation: they are two requests, not a schedule and a mention. */
const JOINED = (between: string) => between.replace(/(?<![\w:$.])\d{1,2}(?:[:.]\d{2})?\s?[ap]\.?\s?m\b|(?<![\w:$.])\d{1,2}:\d{2}(?![\w:])|\b(?:at(?: about| around)?|around|a las?|sobre las|half past) (?:\d{1,2}|[a-z]+)(?: y (?:media|cuarto))?|\b(?:noon|midday|mediodia|midnight|medianoche|and|y|e|or|o|then|luego|also|tambien|de la (?:tarde|manana|noche)|in the (?:morning|afternoon|evening)|at night)\b|[,;]/g, " ").trim() === "";
/**
 * More than one schedule in the sentence: two clock times ("at 8 am and 6 pm"), or a second kind of schedule joined to
 * the first by no more than a time and a conjunction ("tomorrow at 5 and every Friday", "every hour next Monday").
 * A mention inside the job ("every Friday, remind me what's due tomorrow") has words between and is not one.
 * Returns the phrases to quote, in order, or null.
 */
function manySchedules(text: string, sch: Sched): string[] | null {
  if (!sch.said || sch.said === "manual") return null;
  const plain = NO_URLS(text);
  const clocks = clockSpans(plain);
  if (clocks.length >= 2) return clocks.map((c) => c.words);
  const primaryKind = sch.said.startsWith("weekly:") ? "weekly" : sch.said;
  const rest = plain.replace(/\b(?:por|en|de) la manana\b/g, " ");
  const found: [string, Span][] = [];
  for (const [kind, rx] of KINDS) for (const s of spans(rx, plain)) found.push([kind, s]);
  for (const s of spans(re(ONCE, "g"), rest)) found.push(["once", s]);
  for (const s of spans(re("manana (?:por|en) la (?:manana|tarde|noche)", "g"), plain)) found.push(["once", s]);
  for (const rx of MOMENTS) for (const s of spans(rx, plain)) found.push(["moment", s]);
  for (const s of spans(SINGLE_DAY, plain)) found.push(["day", s]);
  const primary = found.filter(([k]) => k === primaryKind).map(([, s]) => s);
  if (!primary.length) return null;
  // a shorter match inside a primary one ("friday" inside "every friday") is the same words, not a second schedule
  const others = found.filter(([k, s]) => k !== primaryKind && !primary.some((p) => overlaps(p, s)));
  for (const [, o] of others) {
    for (const p of primary) {
      const between = o.at < p.at ? plain.slice(o.end, p.at) : plain.slice(p.end, o.at);
      if (JOINED(between)) return (o.at < p.at ? [o, p] : [p, o]).map((s) => s.words);
    }
  }
  return null;
}

/**
 * The sentence lowered and stripped of accents character for character, the same length as typed, so the words a
 * pattern found can be quoted back as the person wrote them ("el próximo lunes", not "el proximo lunes"). Null when
 * a character can't be mapped one to one.
 */
function flatten(sentence: string): string | null {
  let out = "";
  for (const ch of sentence) {
    const n = normalize(ch);
    out += n.length === ch.length ? n : /\s/.test(ch) ? " ".repeat(ch.length) : ch.toLowerCase().length === ch.length ? ch.toLowerCase() : ch;
  }
  return out.length === sentence.length ? out : null;
}
/** The words `phrase` (found in the normalized text; several joined with ", ") as typed in `sentence`, or the phrase itself where they can't be lined up. */
function asTyped(sentence: string, phrase: string): string {
  const flat = flatten(sentence);
  if (!flat) return phrase;
  const plain = NO_URLS(flat);
  return phrase.split(", ").map((one) => {
    const rx = new RegExp(`(?<![\\w-])${one.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/ /g, "\\s+")}(?![\\w-])`);
    const m = rx.exec(plain);
    return m ? sentence.slice(m.index, m.index + m[0].length) : one;
  }).join(", ");
}

/** The time a sentence named; `assumed` when it comes from a part of the day alone ("tonight", "por la mañana"), with those words. */
function timeOf(text: string): { time: string | null; assumed: boolean; words: string | null } {
  const pad = (n: number) => String(n).padStart(2, "0");
  const partWords = re("afternoons?|(?<!mas )tardes?|evenings?|nights?|nightly|tonight|noches?|mornings?|(?:por|en|de) la manana|(?:cada|esta) manana|(?:las|por las) mananas").exec(text)?.[0] ?? null;
  const part = re("afternoons?|(?<!mas )tardes?").test(text) ? "afternoon" : re("evenings?").test(text) ? "evening" : re("nights?|nightly|tonight|noches?").test(text) ? "night"
    : re("mornings?").test(text) || re("(?:por|en|de) la manana|(?:cada|esta) manana|(?:las|por las) mananas").test(text) ? "morning" : "";
  const settle = (h: number, m: number, half: string, clock24 = false): string | null => {
    if (h > 23 || m > 59) return null;
    if (half === "p" && h < 12) h += 12;
    else if (half === "a" && h === 12) h = 0;
    else if (!half && !clock24 && h > 0 && h < 12) {
      if (part === "afternoon" || part === "evening" || part === "night") h += 12;
      else if (!part && h < 7) h += 12; // "at 5" alone is the afternoon
    }
    return `${pad(h)}:${pad(m)}`;
  };
  const named = (time: string | null) => ({ time, assumed: false, words: null });
  let m = /(?<![\w:$.])(\d{1,2})(?:[:.](\d{2}))?\s?([ap])\.?\s?m\b/.exec(text);
  if (m) return named(settle(+m[1]!, +(m[2] || 0), m[3]!));
  m = /(?<![\w:$.])(\d{1,2}):(\d{2})(?![\w:])/.exec(text);
  if (m) return named(settle(+m[1]!, +m[2]!, "", m[1]!.length === 2 && (m[1]![0] === "0" || +m[1]! > 12)));
  m = new RegExp(`(?<![\\w-])(?:at(?: about| around)?|around|a las?|sobre las|(half past)) (\\d{1,2}|${Object.keys(NUM).join("|")})(?: y (media|cuarto))?(?! (?:${ANY}|things?|days?|hours?|minutes?|cosas|dias|horas|minutos)(?![\\w-]))(?![\\w%/-])`).exec(text);
  if (m) return named(settle(NUM[m[2]!] ?? +m[2]!, m[1] || m[3] === "media" ? 30 : m[3] === "cuarto" ? 15 : 0, ""));
  if (re("noon|midday|mediodia").test(text)) return named("12:00");
  if (re("midnight|medianoche").test(text)) return named("00:00");
  const time = ({ morning: "09:00", afternoon: "15:00", evening: "18:00", night: "21:00" } as Record<string, string>)[part] ?? null;
  return { time, assumed: time !== null, words: time !== null ? partWords : null };
}

export function match(sentence: string): Match {
  const text = normalize(sentence), no = refusals(text);
  const covers = (i: number) => no.find(([a, b]) => i >= a && i < b);
  const picks: Pick[] = [], negated: Topic[] = [];
  const web = text.replace(/https?:\/\/(?:www\.)?github\.com\S*/g, (u) => "github" + " ".repeat(u.length - 6)); // a GitHub address is a repo, not a page
  for (const [pick, topic, words] of TOPICS) {
    const hits = [...web.matchAll(re(words, "g"))].map((m) => covers(m.index ?? 0));
    if (!hits.length) continue;
    const yes = hits.some((h) => !h), hard = hits.some((h) => h && !h[2]), soft = hits.some((h) => h && h[2]);
    if (hard || (soft && !yes)) negated.push(topic); else picks.push(pick);
  }
  // "Here is my calendar, don't read it": the refusal is about the thing named before it.
  const it = /\b(?:don't|dont|do not|never) (?:read|open|touch|check|look at) (?:it|them)\b|\bno (?:lo|la|los|las) (?:leas|abras|toques|revises|mires)\b/.exec(text);
  if (it) {
    const last = TOPICS.flatMap((x) => [...text.slice(0, it.index).matchAll(re(x[2], "g"))].map((m) => [m.index ?? 0, x] as const)).sort((a, b) => b[0] - a[0])[0];
    if (last && picks.includes(last[1][0])) { picks.splice(picks.indexOf(last[1][0]), 1); negated.push(last[1][1]); }
  }
  // "commit streak" is one thing, not also a repo.
  if (picks.includes("nudge") && picks.includes("repo") && !re("repos?|repositor(?:y|ies|ios?)|issues?|pull requests?").test(text)) picks.splice(picks.indexOf("repo"), 1);
  if ([...text.matchAll(re(REMIND, "g"))].some((m) => !covers(m.index ?? 0))) picks.push("remind");
  picks.sort((a, b) => ORDER.indexOf(a) - ORDER.indexOf(b));
  const said = [...text].map((c, i) => (covers(i) ? " " : c)).join("");
  const sch = scheduleOf(said), schedule = sch.said;
  const tod = schedule === "hourly" || schedule === "manual" ? { time: null, assumed: false, words: null } : timeOf(said);
  let time = tod.time;
  const rest = said.replace(/\b(?:por|en|de) la manana\b/g, " ");
  const day = schedule === "once" ? (re("tomorrow|manana").test(rest) && !re("(?:cada|esta|las|por las) manana").test(rest) ? "tomorrow" as const : re("today|tonight|hoy|esta (?:tarde|noche|manana)|this (?:morning|afternoon|evening)").test(rest) ? "today" as const : null) : null;
  // A one-time wish whose hour is only implied ("tonight", "tomorrow morning") is not placed: the hour is the person's to set.
  if (schedule === "once" && tod.assumed) time = null;
  // Two schedules in one sentence: this setup takes one at a time, so nothing is chosen and both are quoted.
  const many = sch.unsupported ? null : manySchedules(said, sch);
  if (many) return { picks, schedule: null, time: null, negated, day: null, intent: "ambiguous", phrase: asTyped(sentence, many.join(", ")), multiple: true };
  // A one-time moment Garu can place is a day it knows (today, tomorrow) at a time; "today" alone or "at 5" alone is half of one.
  const intent: Intent = sch.unsupported ? "unsupported" : schedule === "once" ? (day && time ? "understood" : "ambiguous") : schedule ? "understood" : time ? "ambiguous" : "none";
  const raw = intent === "unsupported" ? sch.phrase : intent === "ambiguous" ? (schedule === "once" ? sch.phrase : tod.assumed ? tod.words : null) : null;
  const phrase = raw ? asTyped(sentence, raw) : null;
  return { picks, schedule, time, negated, day, intent, ...(phrase ? { phrase } : {}) };
}

/* ---------- the match in words ---------- */
const list = (a: string[], word: string) => (a.length < 2 ? a.join("") : `${a.slice(0, -1).join(", ")} ${word} ${a.at(-1)}`);
/** "9 AM", "5:30 PM" (the page's own clock words are for a real time; this is for a time the person named). */
export function clockWords(time: string, t: T): string {
  const [h = 0, m = 0] = time.split(":").map(Number);
  const hh = `${h % 12 || 12}${m ? ":" + String(m).padStart(2, "0") : ""}`;
  return h < 12 ? t("{time} AM", { time: hh }) : t("{time} PM", { time: hh });
}
/** The schedule a sentence named, as a phrase: "every Friday", "every day at 5 PM", "once, tomorrow at 5 PM", or the words as typed when Garu can't set them up ("next Monday at 5 PM"); "" when it named none. */
export function scheduleWords(m: { schedule: Said | null; time: string | null; day?: "today" | "tomorrow" | null; intent?: Intent; phrase?: string | null }, t: T): string {
  const DAYS = [t("Sunday"), t("Monday"), t("Tuesday"), t("Wednesday"), t("Thursday"), t("Friday"), t("Saturday")];
  const when = !m.schedule ? (m.intent === "unsupported" && m.phrase ? m.phrase : "") : m.schedule.startsWith("weekly:") ? t("every {days}", { days: list(m.schedule.slice(7).split(",").map((d) => DAYS[+d] ?? ""), t("and")) })
    : ({ daily: t("every day"), weekday: t("on weekdays"), weekend: t("on weekends"), hourly: t("every hour"), manual: t("when you ask"), once: m.day === "tomorrow" ? t("once, tomorrow") : m.day === "today" ? t("once, today") : t("once") } as Record<string, string>)[m.schedule] ?? "";
  const at = m.time ? t("at {time}", { time: clockWords(m.time, t) }) : "";
  return [when, at].filter(Boolean).join(" ");
}
export function heardWords(m: Match, t: T): string {
  const WHAT: Record<Pick, string> = { bea: t("sorting your email"), tomay: t("preparing your day"), bull: t("watching your tickers"), nudge: t("keeping your commit streak"), atlas: t("looking after the backlog"), repo: t("watching a repo"), folder: t("indexing a folder"), page: t("reading a page"), remind: t("a reminder") };
  const THING: Record<Topic, string> = { email: t("your email"), calendar: t("your calendar"), tickers: t("your tickers"), streak: t("your commit streak"), backlog: t("the backlog"), repo: t("your repo"), folder: t("your files"), page: t("the web") };
  const sched = scheduleWords(m, t);
  // "a reminder, every day at 5 PM"; with only a time, "a reminder at 5 PM".
  const tail = !sched ? "" : m.schedule || m.intent === "unsupported" ? `, ${sched}` : ` ${sched}`;
  const what = m.picks.length ? `${list(m.picks.map((p) => WHAT[p]), t("or"))}${tail}` : sched ? sched.charAt(0).toUpperCase() + sched.slice(1) : "";
  const wont = m.negated.length ? t("It won't touch {things}.", { things: list(m.negated.map((n) => THING[n]), t("or")) }) : "";
  // Said when Garu can't set it up from here: the words are quoted, and the choice is the person's on the next screen.
  const cant = m.multiple ? t("More than one schedule in there ({phrase}); you choose which to set up first on the next screen.", { phrase: m.phrase ?? "" })
    : m.intent === "unsupported" && m.phrase ? t("Garu can't set up “{phrase}” from here yet; you pick when on the next screen.", { phrase: m.phrase }) : "";
  return [what && (what.endsWith(".") ? what : `${what}.`), wont, cant].filter(Boolean).join(" ");
}

/* ---------- when ---------- */
/** How the page lets a schedule be chosen: a named chip, a custom days-and-hour, or nothing chosen yet. */
export type When = { days: "daily" | "weekday" | "weekend" | number[]; hour: number; minute?: number } | "hourly" | "manual";
export const CHIPS: { key: string; when: When }[] = [
  { key: "weekday-7", when: { days: "weekday", hour: 7 } }, { key: "daily-9", when: { days: "daily", hour: 9 } }, { key: "monday-8", when: { days: [1], hour: 8 } },
  { key: "friday-17", when: { days: [5], hour: 17 } }, { key: "evening-18", when: { days: "daily", hour: 18 } }, { key: "hourly", when: "hourly" }, { key: "manual", when: "manual" },
];
export function cronOf(when: When): string | null {
  if (when === "manual") return null;
  if (when === "hourly") return "0 * * * *";
  const dow = when.days === "daily" ? "*" : when.days === "weekday" ? "1-5" : when.days === "weekend" ? "0,6" : when.days.join(",");
  return `${when.minute ?? 0} ${when.hour} * * ${dow}`;
}
/** The schedule a sentence asked for, as the page's own shape; `once` is a one-time wish, which is no schedule here: nothing is chosen for the person. */
export function whenFromSaid(said: Said | null, time: string | null): { when: When | null; once: boolean } {
  const [h = 9, mm = 0] = (time ?? "").split(":").map(Number);
  const at = (hour: number) => ({ hour: time ? h : hour, ...(time && mm ? { minute: mm } : {}) });
  if (said === "once") return { when: null, once: true };
  if (said === "hourly" || said === "manual") return { when: said, once: false };
  if (said === "daily") return { when: { days: "daily", ...at(9) }, once: false };
  if (said === "weekday") return { when: { days: "weekday", ...at(7) }, once: false };
  if (said === "weekend") return { when: { days: "weekend", ...at(9) }, once: false };
  if (said?.startsWith("weekly:")) return { when: { days: said.slice(7).split(",").map(Number), ...at(8) }, once: false };
  return { when: null, once: false };
}
export const sameWhen = (a: When | null, b: When | null): boolean => JSON.stringify(a) === JSON.stringify(b);
/** True when the sentence said something about when that the page can't turn into a schedule by itself: the person chooses, nothing is chosen for them. */
export const mustChoose = (m: Match | null): boolean => Boolean(m) && (m!.schedule === "once" || m!.intent === "unsupported" || m!.intent === "ambiguous");
/** Where "Another time…" starts when nothing is chosen yet: the hour the sentence named, if it named one. */
export function customStart(m: Match | null): Exclude<When, string> {
  if (!m?.time) return { days: "daily", hour: 9 };
  const [h = 9, mm = 0] = m.time.split(":").map(Number);
  return { days: "daily", hour: h, ...(mm ? { minute: mm } : {}) };
}
/** What the first-run strip is told about a one-time wish: only when the person chose "Only when I ask" (a chosen repeat is their answer), and only what the sentence really said. */
export interface Once { say: string; time: string | null; day: "today" | "tomorrow" | null; phrase: string | null }
export function firstRunOnce(m: Match | null, when: When | null, say: string): Once | null {
  if (when !== "manual" || !m || m.intent === "none" || (m.intent === "understood" && m.schedule !== "once")) return null;
  return { say, time: m.time, day: m.day ?? null, phrase: m.phrase ?? null };
}
/** Runs a day that fit the schedule: as many as it fires, and a little room for Run now. */
export function runsFor(when: When | null): number | null {
  if (when === "manual") return null;
  if (when === "hourly") return 24;
  return 6;
}
/** An hourly schedule capped at fewer runs than the day has fires stops early; the hour it stops, counting from midnight. */
export function hourlyStopsAt(when: When | null, runs: number | null): number | null {
  return when === "hourly" && runs !== null && runs < 24 ? runs - 1 : null;
}

/* ---------- what Garu can build ---------- */
export type Template = "folder" | "repo" | "page" | "remind" | "blank";
export type Kind = "owl" | "fox" | "turtle" | "bee" | "cat" | "octopus" | "rabbit" | "bear" | "frog" | "penguin" | "raccoon" | "whale";
/** The destination of a job: the one authoritative value each template edits. */
export interface Where { folder?: string; write?: boolean; repo?: string; url?: string; say?: string }
export interface TemplateDef { kind: Kind; tagline: (t: T) => string; when: When; memory: boolean; memoryWrite?: "allow" }
export const TEMPLATES: Record<Template, TemplateDef> = {
  folder: { kind: "penguin", tagline: (t) => t("Keeps one folder in order."), when: { days: "daily", hour: 9 }, memory: false },
  repo: { kind: "owl", tagline: (t) => t("Watches the repo so you don't have to."), when: { days: [1], hour: 8 }, memory: true, memoryWrite: "allow" },
  page: { kind: "cat", tagline: (t) => t("Reads it so you don't have to."), when: { days: "weekday", hour: 7 }, memory: true, memoryWrite: "allow" },
  remind: { kind: "rabbit", tagline: (t) => t("Says it when it's time."), when: { days: "daily", hour: 9 }, memory: false },
  blank: { kind: "cat", tagline: () => "", when: "manual", memory: false },
};
export const repoOk = (s: string): boolean => /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(s.trim());
export function hostOf(url: string): string | null {
  try { const u = new URL(url.trim()); return u.protocol === "https:" && u.hostname ? u.hostname.toLowerCase() : null; } catch { return null; }
}
/** The last part of a folder path, for a sentence ("your Notes folder"). */
export const folderName = (path: string): string => path.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || path;

/**
 * The job text a template writes, derived from its destination every time, so an edited destination can never leave a
 * stale instruction behind. No time and no "since last week" in it: the schedule is the trigger's, and the model is
 * handed the date. The first sentence is the description the summary shows in bold.
 */
export function deriveJob(template: Template, where: Where, t: T): string {
  switch (template) {
    case "folder": return t("Look through {folder} and keep INDEX.md at its top up to date, saying what is there, grouped, and what looks out of place. Suggest moves in INDEX.md; never move anything yourself.", { folder: where.folder ?? "" });
    case "repo": return t("Look at {repo} on GitHub through api.github.com/repos/{repo}/issues, /pulls and /commits and say what changed since your last note, in a few lines. Your first run is the baseline: write a note of what is there now. Every run, update the note with what you saw.", { repo: where.repo ?? "" });
    case "page": return t("Read {url} and tell me in five lines what is new or worth knowing since your last note. Your first run is the baseline: write a note of what the page says now. Every run, update the note.", { url: where.url ?? "" });
    case "remind": return t("At this time, say to your owner: {text}. Nothing else.", { text: where.say ?? "" });
    case "blank": return "";
  }
}
/**
 * A job the person edited by hand keeps their words; when its destination changes, the old value is replaced where it
 * appears. When it appears nowhere the text is left alone and `stale` says so, for an amber line.
 */
export function rewriteJob(job: string, oldValue: string, newValue: string): { job: string; stale: boolean } {
  if (oldValue === newValue) return { job, stale: false };
  // Nothing to replace (the destination was empty when the job was edited): the job is stale unless it names the new value already.
  if (!oldValue) return { job, stale: Boolean(newValue) && !job.includes(newValue) };
  if (oldValue.length < 3) return { job, stale: false }; // a fragment this short appears everywhere; never rewrite on it, never judge by it
  if (!job.includes(oldValue)) return { job, stale: Boolean(newValue) };
  return { job: job.split(oldValue).join(newValue), stale: false };
}

/**
 * The words of a reminder: the sentence without its "remind me", without its time wherever the time sits, without the
 * time of day, and without the words about when that Garu quoted back ("next Monday", "in 30 minutes"): those are the
 * schedule's, not the message. "" when nothing was taken out or nothing is left, so the page falls back to the sentence.
 */
export function reminderWords(sentence: string, m: Match | null): string {
  const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, (c) => "\\" + c);
  const quoted = m?.phrase ? new RegExp(m.phrase.split(", ").map(esc).join("|"), "gi") : null;
  // "tomorrow" leaves the message only when it was the schedule; in "every Friday, remind me what's due tomorrow" it is the message.
  const dayWords = m?.schedule === "once" || m?.multiple ? /\b(tomorrow|today|tonight|ma[ñn]ana|hoy|esta (?:tarde|noche|ma[ñn]ana)|this (?:morning|afternoon|evening))\b/gi : null;
  const say = (quoted ? sentence.replace(quoted, " ") : sentence)
    .replace(/\b(remind me|recu[eé]rdame|avis[aá]me|don't let me forget|no (?:se te )?olvides?(?: de)?)\b/gi, " ")
    .replace(dayWords ?? /$^/, " ")
    .replace(/\b(every|each|cada|todos los|todas las|on|los)\s+\w+(?:\s+(?:at|a las?)\s+\S+(?:\s?[ap]\.?m\.?)?)?/gi, " ")
    .replace(/\b(at|a las?|around|sobre las)\s+\d{1,2}(?::\d{2})?(?:\s?[ap]\.?\s?m\.?)?/gi, " ")
    .replace(/\b(?:(?:de|por|en) la (?:tarde|ma[ñn]ana|noche)|in the (?:morning|afternoon|evening)|at night)\b/gi, " ")
    .replace(/\s+/g, " ").replace(/^\s*(?:(?:,|and|y|to|that|about|que|de|a)\s+)+/i, "").replace(/^[\s,.]+|[\s,.]+$/g, "").trim();
  return say && say !== sentence.trim() ? say : "";
}

/** Where the second screen starts from: a thing to build, a ready-made agent as the server looked at it, or the person's own words. */
export type Start = { kind: "template"; template: Template; sentence: string; said: Match | null } | { kind: "catalog"; look: import("./types").InstallPreview } | { kind: "own"; sentence: string; said: Match | null };

/** What the server gets. The same shape `POST /api/agents` and `POST /api/new/preview` take. */
export interface Body {
  name: string; kind: Kind; tagline?: string; task: string; model: string; schedule: string | { cron: string };
  web: { hosts: string[] } | null; fs: { path: string; write: "ask" | "allow" } | null; webhook: { envVar: string } | null;
  maxCostUsd: number | null; maxRunsPerDay: number | null; memory: boolean; memoryWrite?: "ask" | "allow";
}
export interface Config {
  template: Template; name: string; kind: Kind; tagline: string; job: string; where: Where; when: When | null;
  model: string; priced: boolean; cap: number | null; runs: number | null; memory: boolean; memoryWrite?: "allow";
  /** The sentence path's own tools, only there. */
  web?: boolean; hosts?: string; fs?: boolean; channel?: string;
}
export function bodyOf(c: Config): Body | null {
  if (c.when === null) return null; // no schedule chosen yet: nothing to write
  const cron = cronOf(c.when);
  const own = c.template === "blank";
  const hosts = own ? (c.web ? (c.hosts ?? "").split(",").map((h) => h.trim()).filter(Boolean) : null)
    : c.template === "repo" ? ["api.github.com"] : c.template === "page" ? [hostOf(c.where.url ?? "") ?? ""].filter(Boolean) : null;
  const fs = own ? (c.fs ? { path: (c.where.folder ?? "").trim() || `./agents/${c.name}/workspace`, write: c.where.write ? "allow" as const : "ask" as const } : null)
    : c.template === "folder" ? { path: (c.where.folder ?? "").trim() || `./agents/${c.name}/workspace`, write: c.where.write ? "allow" as const : "ask" as const } : null;
  return {
    name: c.name, kind: c.kind, ...(c.tagline.trim() ? { tagline: c.tagline.trim() } : {}), task: c.job.trim(), model: c.model,
    schedule: cron ? { cron } : "manual",
    web: hosts ? { hosts } : null, fs, webhook: own && c.channel?.trim() ? { envVar: c.channel.trim() } : null,
    maxCostUsd: c.priced ? c.cap : null, maxRunsPerDay: c.runs, memory: c.memory, ...(c.memory && c.memoryWrite ? { memoryWrite: c.memoryWrite } : {}),
  };
}
/** Why the body can't be written yet, as a key the page says; null when it can. */
export function blocker(c: Config): string | null {
  if (!/^[a-z][a-z0-9-]*$/.test(c.name)) return "name";
  if (c.when === null) return "when";
  if (c.template === "repo" && !repoOk(c.where.repo ?? "")) return "repo";
  if (c.template === "page" && !hostOf(c.where.url ?? "")) return "url";
  if (c.template === "remind" && !(c.where.say ?? "").trim()) return "say";
  if (c.template === "blank" && !c.job.trim()) return "job";
  if (c.priced && c.cap !== null && !(c.cap >= 0)) return "cap";
  if (c.runs !== null && !(Number.isInteger(c.runs) && c.runs >= 1)) return "runs";
  return null;
}
