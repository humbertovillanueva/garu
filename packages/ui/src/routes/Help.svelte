<script lang="ts">
  /** What each screen does and the three rules, in the words of the intro. Static on purpose: it works offline. */
  import { href } from "../lib/router.svelte";
  import { isApp } from "../lib/server.svelte";
  import { SUPPORT_EMAIL } from "../lib/support";
  import { t } from "../lib/i18n.svelte";
  const sections: { title: string; body: string[] }[] = $derived([
    { title: t("What Garu is"), body: [
      t("Garu runs small AI agents on your own computer, on a schedule, under rules you wrote. An agent is one file: who it is, which model it thinks with, when it runs, which tools it has, and what each tool may do."),
      isApp ? t("This app is the control room on your phone. It shows what your agents did, lets you approve what they ask, and lets you talk to them. Garu itself runs on your computer.") : t("This is the control room: what your agents did, what they ask, and a thread with each of them."),
    ] },
    { title: t("The three rules"), body: [
      t("Every tool call passes through the agent's policy. The first rule that matches wins. A call that matches no rule asks you; nothing is ever allowed by accident."),
      t("An ask pauses the run and lands in the inbox. Approve it once, approve it for 24 hours, or decline, with a note the agent reads before its next step."),
      t("Silence is a no. An ask nobody answers expires after a day and the agent is told."),
      t("A run that asks doesn't sit there holding your computer: after two minutes it parks, and picks up where it stopped the moment you answer, even days later or after a restart."),
    ] },
    { title: t("The screens"), body: [
      t("Home: what's waiting on you, what fires next, and what happened today."),
      t("Inbox: actions paused on an ask. Each shows what it is: a file with the change it would make, a message with its text."),
      t("Agents: every agent, its schedule and what it may touch. Open one to read its diary, message it, or run it now."),
      t("Runs: every run, grouped by day. Open one to replay it step by step: each model turn, each tool call, each decision."),
      t("Cost: what the agents spent, by day and by agent, against the month's budget. On a phone, the total line on Runs opens it."),
      t("Settings: this device, how it's paired, and the advanced details of the control room."),
    ] },
    { title: t("Approvals that learn"), body: [
      t("Approve for 24h creates a grant: this agent, this tool, and when the call names a file or an address, only that one, until tomorrow. The card says what it would cover. Grants are listed in the inbox and can be revoked."),
      t("Approve the same thing three times and Garu proposes the exact rule, scoped to what you approved. Add it to the agent's file in one tap, or dismiss it."),
      t("After you change the rules, open an old run: \"With today's rules\" says which of its calls would now go through, ask or be blocked, and under which rule. Nothing runs."),
    ] },
    { title: t("Routines"), body: [
      t("A routine is something to tell an agent at a time you pick: once (\"tomorrow at 7, check the repo\") or on a schedule (\"every Friday at 5, write the week's summary\"). Make one from the agent's page, here or on the computer; it is kept apart from the agent's file."),
      t("It runs through the agent's rules like any run, with the same caps, and shows under Coming up on Home. Routines fire while the schedules run on your computer; one missed while the computer slept goes once it wakes, within six hours."),
    ] },
    { title: t("Pairing and security"), body: [
      t("The phone talks to Garu over Tailscale, a private network between your own devices. Nothing is opened to the internet."),
      t("The pairing code is a key: anyone who scans it can approve as you. If it was ever shown to someone, make a new one from the control room on your computer; every phone then has to pair again."),
      t("Everything lives on your computer as plain files. There is no Garu account and no Garu server."),
    ] },
    ...(isApp ? [] : [{ title: t("Sharing an agent"), body: [
      t("An agent is one file, so sharing one is giving someone its address. New agent has \"Or bring one that exists\": Garu's own agents by name, or the address of a Garufile someone shared. You see what it would run on this computer and what it may do before it lands; it starts with the same rules it came with."),
      t("To share yours, garu share writes a README beside its file that says the same things in plain words, and the install line."),
    ] }, { title: t("The keyboard"), body: [
      t("⌘K (Ctrl K on Windows and Linux) opens a box: a few letters of an agent's name or a page, Enter lands there, Esc closes it. Any other word searches the runs for it."),
      t("On Runs, / puts the cursor in the search."),
      t("In the inbox, j and k move between the cards, a approves the one in view, d declines it."),
      t("Every button and link takes the keyboard: Tab moves, Enter presses, and a screen reader hears the same words you see."),
    ] }]),
    { title: t("When something looks wrong"), body: [
      t("\"Schedules are off\": Garu is running without its schedules. On your computer, set Garu to start at login (Settings → Advanced there shows how) and they run from then on."),
      t("\"Needs setup on your computer\": the agent references a key or a sign-in that isn't there yet. Finish it in the control room on that computer."),
      t("\"Reconnecting…\": the phone can't reach your computer. Check that it's awake and that Tailscale is on, on both ends."),
      t("A run shown as interrupted was killed before it finished, usually because the computer or Garu went down while it was working."),
    ] },
  ]);
</script>

<section class="mx-auto max-w-2xl space-y-6">
  <div class="rise"><h1 class="title">{t("Help")}</h1></div>
  {#each sections as s (s.title)}
    <div class="rise">
      <h2 class="mb-1.5 text-[15px] font-semibold">{s.title}</h2>
      <div class="space-y-2 text-[14px] leading-relaxed text-fg-2">{#each s.body as p}<p>{p}</p>{/each}</div>
    </div>
  {/each}
  <div class="rise flex flex-wrap gap-x-5 gap-y-2 text-[13.5px]">
    <a class="inline-flex min-h-11 items-center underline hover:text-fg" href={href("about")}>{t("About Garu")}</a>
    <a class="inline-flex min-h-11 items-center underline hover:text-fg" href={href("report")}>{t("Report a problem")}</a>
    {#if SUPPORT_EMAIL}<a class="inline-flex min-h-11 items-center underline hover:text-fg" href="mailto:{SUPPORT_EMAIL}">{t("Email {email}", { email: SUPPORT_EMAIL })}</a>{/if}
    <a class="inline-flex min-h-11 items-center underline hover:text-fg" href="https://github.com/humbertovillanueva/garu/blob/main/docs/why.md" target="_blank" rel="noreferrer">{t("Why Garu")} <span aria-hidden="true">↗</span><span class="sr-only">{t("(opens in a new tab)")}</span></a>
  </div>
</section>
