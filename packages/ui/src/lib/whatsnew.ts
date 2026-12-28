/**
 * What's new: what the last release brought, in plain words, shown once on the phone after an update
 * (Home, until "Got it"), and again from Settings. One entry per release, newest first; the id is
 * what the phone remembers having seen, so bump it with every release that deserves a word.
 */
import { t } from "./i18n.svelte";

export interface Release {
  /** Bump with each release: the phone shows the card when it hasn't seen this id. */
  id: string;
  /** The version as the stores show it. */
  version: string;
  /** The lines, in the reader's language. */
  lines: () => string[];
}

export const RELEASES: Release[] = [
  {
    id: "build-7",
    version: "0.1.0 (7)",
    lines: () => [
      t("A new look: the agents sit in the rail as faces, each in its own color. Home opens on what needs you, then the day drawn as a line of dots (every run at its hour, what's still to come ahead), then the week you can point at."),
      t("Tell an agent something from Home: pick it by name, write, send."),
      t("Search the runs for any word: it looks in what the agents read and wrote, and shows where the word was."),
      t("A run's page says what today's rules would do with its calls, for after you change the rules."),
      t("On your computer, the rules editor tries a change on the last 30 days of runs before you save it, and New agent brings one of Garu's own agents by name."),
      t("Nudge, the streak keeper, now taps your phone too."),
    ],
  },
  {
    id: "build-6",
    version: "0.1.0 (6)",
    lines: () => [
      t("Open Garu after a few hours away and Home starts with what happened meanwhile: the runs that stopped and the asks that expired."),
      t("The phone hears when a run stops on its own: once a day per agent, with the reason and a link to the run."),
      t("A budget for the month on your computer, and the phone hears at 80% and at 100%."),
      t("A Google sign-in about to end renews with one button on your computer; the phone says when."),
      t("An agent's page says which of its rules can never win, and tries a call against the rules without running it."),
      t("Settings makes a backup of everything on the spot."),
    ],
  },
  {
    id: "build-5",
    version: "0.1.0 (5)",
    lines: () => [
      t("Each agent keeps a notebook you can read, add to and edit on its page."),
      t("The faces move: Bea hovers, tick plods, Tomay breathes, nudge hops; an agent at work breathes and one waiting on you knocks."),
      t("Swipe a card right to approve, left to decline. Or tap Edit, fix the draft, and approve your version."),
      t("The app's icon shows how many asks wait for you."),
      t("A run's page says why it did that: what went through on its own, what asked you, what was blocked, what stopped it."),
      t("An ask waits a day for you instead of half an hour; the run parks meanwhile and picks up when you answer."),
      t("A run's timeline says when your computer was asleep, when a run started late, how long it waited for you, and what an agent remembered or asked."),
      t("Two openers above an agent's message box, from its own job; Home greets you by name."),
    ],
  },
];

export const latest = RELEASES[0]!;
