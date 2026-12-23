# Google Play listing — draft

Everything the Play Console asks for, ready to paste. Keep the honest tone: the
app is a companion to software you run yourself; it is not a cloud service.

## Account and app setup

- Developer account: personal, one-time $25. Google requires new personal
  accounts to run a **closed test with at least 12 testers for 14 days** before
  the app can go to production. Line up a dozen friends with Android phones
  before creating the release; the clock starts when they opt in.
- App name: **Garu**
- Package name: `io.github.humbertovillanueva.garu` (set; cannot change later)
- Default language: English (United States)
- App or game: App · Free · Category: **Productivity** (alt: Tools)
- Contains ads: No · In-app purchases: No
- Privacy policy URL: `https://garuagents.com/privacy.html`
- Contact email: `support@garuagents.com`, a Namecheap forwarder to Humberto's Gmail (2026-10-14).
  Also in `packages/ui/src/lib/support.ts`, which puts an "Email support" link on the Help and About
  screens. Shown publicly.
- Website: `https://garuagents.com/`

## Store listing text

**Short description (80 chars max):**

> Your always-on agents, in your pocket. Approve, watch, and talk to them.

**Full description (4000 chars max):**

> Garu runs agents around the clock on your own computer, and every action they
> take goes through a policy you wrote: allow, ask, or block. This app is the
> control room for your phone.
>
> When an agent wants to do something your policy marks as "ask" — post a
> message, create an issue, write a file — it pauses and the request shows up
> here as a review card you can read and approve or decline, with a note the
> agent will see. Watch a run live, turn by turn. Chat with an agent. See what
> every run cost, to the fraction of a cent.
>
> HOW IT WORKS
>
> Garu is open source (Apache-2.0) and runs on your laptop or server with any
> model, including free and local ones. The app pairs with it by scanning a code
> and then talks to that computer directly over your private network (for
> example Tailscale). There is no Garu cloud, no account, and nothing is
> collected: the only thing the app stores is the address and key of your own
> control room.
>
> WHAT YOU NEED
>
> • Garu installed on a computer. The website has a five-minute start.
> • A private connection between that computer and your phone. Tailscale's
>   free plan works well and is what the guide uses.
> • No computer yet? Tap "Try the demo" on the first screen: a sample control
>   room with made-up agents and data, in your language. It is the one thing
>   the app reaches that isn't yours, and it stores nothing about you.
>
> WHY GARU
>
> An agent that runs all night with access to your files and accounts should be
> able to answer three questions: what exactly can it touch, who decided, and
> where is the record? Garu's policy engine sits between the model and every
> tool, so the model can't talk its way past it. Every run is written to a
> flight recorder you can replay. Every run has a cost cap. Tool servers can run
> in a sandbox with the network off. Approvals teach the policy over time, so
> "ask" gets rarer as your agents earn trust.
>
> Everyone else is building the agent. Garu is the thing you can trust to run it.
>
> Website and guides: garuagents.com · Source: github.com/humbertovillanueva/garu

## Store listing text, Spanish (es-419 / es-ES)

The app follows the phone's language (English or Spanish) and Settings can pin one.

**Short description (80 chars max):**

> Tus agentes siempre activos, en tu bolsillo. Aprueba, mira y habla con ellos.

**Full description:**

> Garu ejecuta agentes de IA las veinticuatro horas en tu propia computadora, y
> cada acción que hacen pasa por una política que tú escribiste: permitir,
> preguntar o bloquear. Esta app es la sala de control para tu teléfono.
>
> Cuando un agente quiere hacer algo que tu política marca como "preguntar"
> (publicar un mensaje, crear un borrador, escribir un archivo), se detiene y la
> solicitud aparece aquí como una tarjeta que puedes leer y aprobar o rechazar,
> con una nota que el agente verá. Mira una ejecución en vivo, turno por turno.
> Conversa con un agente. Ve cuánto costó cada ejecución, hasta la fracción de
> centavo.
>
> CÓMO FUNCIONA
>
> Garu es de código abierto (Apache-2.0) y corre en tu laptop o servidor con
> cualquier modelo, incluidos los gratuitos y los locales. La app se empareja
> con él escaneando un código y después habla directamente con esa computadora
> por tu red privada (por ejemplo, Tailscale). No hay nube de Garu, ni cuenta,
> ni se recopila nada: lo único que la app guarda es la dirección y la clave de
> tu propia sala de control.
>
> QUÉ NECESITAS
>
> • Garu instalado en una computadora. El sitio web explica cómo empezar en
>   cinco minutos.
> • Una conexión privada entre esa computadora y tu teléfono. El plan gratuito
>   de Tailscale funciona bien y es el que usa la guía.
> • ¿Todavía no tienes computadora? Toca "Probar la demo" en la primera
>   pantalla: una sala de control de muestra con agentes y datos inventados,
>   en tu idioma. Es lo único que la app toca que no es tuyo, y no guarda nada
>   sobre ti.
>
> POR QUÉ GARU
>
> Un agente que trabaja toda la noche con acceso a tus archivos y cuentas
> debería poder responder tres preguntas: qué puede tocar exactamente, quién lo
> decidió y dónde está el registro. El motor de políticas de Garu está entre el
> modelo y cada herramienta, así que el modelo no puede convencerlo de nada. Cada
> ejecución queda grabada y se puede repasar paso a paso. Cada ejecución tiene un
> tope de gasto. Las aprobaciones le enseñan a la política con el tiempo, así que
> "preguntar" se vuelve cada vez menos frecuente a medida que tus agentes se
> ganan tu confianza.
>
> Todos los demás están construyendo el agente. Garu es lo que te permite
> confiar en ejecutarlo.
>
> Sitio web y guías: garuagents.com · Código: github.com/humbertovillanueva/garu

## Sign in details (was "App access")

Declared as restricted, one entry, "No login (companion app)", username and
password "none", with these instructions (500 characters max, English), updated
2026-10-18 for the demo button:

> Garu is the companion app for open-source software the user runs on their own
> computer (github.com/humbertovillanueva/garu). It has no accounts and no
> server of ours, so there are no credentials to provide. To review every screen
> without a computer, open the app and tap "Try the demo" on the first screen:
> it connects to a public demo with made-up agents and data, in the phone's
> language (English or Spanish). With a real computer, the app pairs by scanning
> a code shown there.

## Graphics (ready in `docs/launch/play/`)

- App icon: `icon-512.png` (512×512, opaque).
- Feature graphic: `feature-graphic.png` (1024×500).
- Phone screenshots, 1080×1920 with captions, in this order: `home.png`,
  `inbox.png`, `agent.png`, `agents.png`, `cost.png`, `pair.png`. Made 2026-10-12
  from the demo data (`scripts/demo-data.mjs`) by capturing each screen at phone
  size from the demo control room and framing it with its caption; retake after
  any big UI change. Retaken 2026-12-23 in the new look, with the Spanish set and
  both App Store sets, from the public demos with `scripts/play-shots.mjs`.
- The Spanish set, same six screens and captions in Spanish, is `es/` beside
  them, made 2026-10-19 with `scripts/play-shots.mjs`: the phone build in a
  browser (`GARU_APP=1 npm run dev -w @garu/ui -- --port 5174`) paired to the
  Spanish demo, reseeded first so the inbox has a fresh ask, each screen shot at
  390×844 at 3× and framed at 1080×1920. The script takes `--lang en` too, so
  both sets come from the same place next time.

## Data safety form (answers)

- Does your app collect or share any of the required user data types? **No.**
  (The app stores a server address and token locally; neither leaves the device
  except to that server, which the user runs. Local-only storage is not
  "collection" under Play's definitions.)
- Is all of the user data collected by your app encrypted in transit? N/A (no
  collection); note that traffic to the user's own server is HTTPS over Tailscale.
- Do you provide a way for users to request that their data is deleted? N/A;
  "Forget it" in Settings removes the stored pairing.
- Camera: declared permission, used only for scanning the pairing code;
  no images are stored or transmitted. Expect a permissions declaration question
  if the console flags CAMERA — answer "core functionality: pairing by QR code".

## Content rating questionnaire

Utility/productivity app, no user-generated content shared between users, no
violence, no gambling, no personal information collected → expect **Everyone**.

## Release checklist

1. Make the upload key once and build the bundle: `docs/android.md`, "A release
   for Google Play" (keytool, `keystore.properties`, `./gradlew bundleRelease`).
   **Back the keystore up**; losing it means a support request to reset it.
2. Play Console → Testing → Closed testing → new release → upload the `.aab`.
   Add the testers' emails as a list; share the opt-in link.
3. Fill the listing, data safety, content rating, target audience (18+ or
   13+; not for children).
4. After 14 days with ≥12 testers continuously opted in (if one drops out before
   day 14, the count restarts), apply for production access on the dashboard,
   then promote the release.

## Before the first upload (status 2026-10-14)

Done in the app: a crash screen instead of a blank page, dark and light themes
(follows the phone, or pinned in Settings), an accessibility pass (screen-reader
announcements, names, focus, 44 px targets, reduced motion), release signing
wired in Gradle, no cloud backup of the pairing token, the privacy page matching
what the app stores. Done on Humberto's side: the developer account (identity
verified 2026-10-14), the app created in the console with its content
declarations (sign-in details, ads, content rating Everyone, 18+, data safety
"no data collected"), the support alias (support@garuagents.com), the upload
key and the signed bundle (`app-release.aab`, versionCode 1), and the store
listing as a draft in English and Spanish (Latin America) with the icon, the
feature graphic and the six screenshots. Still to do: the closed-testing track,
twelve testers with Android phones, then upload the bundle.

## The closed test (status 2026-10-15)

Build 4 (versionCode 4, with the Try-the-demo button) is published on the
closed-testing track "Alpha" for 178 countries; the listing, the declarations
and the earlier builds went through review the same day. The tester list is an
email list called "Garu Testers" (family and friends, 14 addresses) with
feedback to support@garuagents.com; both were submitted for review on
2026-10-15. Testers join at
https://play.google.com/apps/testing/io.github.humbertovillanueva.garu, signed in
to the Google account on the list, and install from the Play Store afterwards.
Only Google accounts count, one per person: a second address for the same
person adds nothing to the twelve. Addresses can be added anytime (Testers →
the list → Save; adding to a list needs no review). The dashboard shows the
opted-in count, never the names, and installs reach Statistics a day or two
late. The twelfth tester opted in on 2026-10-16, so the fourteen days end on
2026-10-31 (the dashboard counted 13 on the 30th) if nobody leaves; the list has 15 addresses as a margin. Then
"Apply for production" on the dashboard: Google asks about the test (how
feedback came in, what changed because of it), so keep notes of both.

## Applying for production (applied 2026-10-31)

Applied on Saturday 2026-10-31 at 8:58 PM; the dashboard says "We have your
application for production access" and that the answer comes by email to the
account owner, usually within 7 days. Google's form (Dashboard → Apply for
production) has three parts;
the questions are in the Play Console help article "App testing requirements for
new personal developer accounts". Answers below are true as of the 31st and say
what happened, which was not much: family testers installed the app and opened
it, one used it through, and that is the honest answer.

**Part 1 — About your closed test**

- *How easy was it to recruit testers?* Easy. Family and friends, asked in one
  WhatsApp message with the opt-in link and three steps; twelve were opted in
  the same morning the tester list went live (2026-10-16), fifteen on the list.
- *Did testers use all features? Did usage match production users?* No, and
  it couldn't. The app is a companion to Garu on a computer; production users
  are developers who pair it with their own Garu. The testers were family, not
  developers: those on Android installed the app and opened it, where the first
  screen offers "Try the demo", a control room with made-up agents that walks
  every screen (home, inbox with a decision to approve or decline, an agent's
  page and chat, the agents list, cost, pairing) in their language. One
  tester, the developer's brother, used the whole app; the others did not go
  past the demo. The developer exercised every screen himself, on his own
  Garu, throughout the fourteen days.
- *Feedback and how it was collected.* By phone, in calls with the developer,
  plus support@garuagents.com as the listed channel, which received nothing.
  What came back: they liked the onboarding, the logos and the idea behind the
  app. No problems were reported. The changes made during the test came from
  the developer's own use: a fully Spanish demo chosen by the
  phone's language, and Spanish screenshots for the Spanish listing on
  2026-10-19.

**Part 2 — About your app**

- *Target audience.* Developers and technical hobbyists, 18+, who run AI agents
  on their own computer with the open-source Garu runtime and want to approve
  their actions, watch their runs and see their cost from a phone. English and
  Spanish speakers; the app follows the phone's language.
- *Value.* The control room in your pocket. An agent that wants to do something
  the owner's policy marks "ask" pauses until the owner approves or declines on
  the phone; every run is replayable; every run has a price. No cloud, no
  account: the app talks only to the owner's own computer.
- *Install range, first year.* The smallest bucket offered. It's a companion to
  a developer tool with a small audience at launch.

**Part 3 — About your production readiness**

- *Changes made from the closed test.* A "Try the demo" button on the first
  screen, so a reviewer or a tester without a computer can see every screen;
  a Spanish demo beside the English one, picked by the phone's language; Spanish
  screenshots for the Spanish listing; the listing text and the reviewer
  instructions now say what the demo is and that it is the one thing the app
  reaches that isn't the user's own. Build 4, the one on the closed track, is
  the build applied with; no new upload before applying.
- *How readiness was decided.* Twelve testers opted in for the full fourteen
  days with no crash reports; the app shows a crash screen instead of a blank
  page if anything fails; it has a dark and a light theme, an accessibility
  pass (screen-reader names, 44 px targets, reduced motion), fits a 240 pt
  phone without sideways scroll; the policy declarations (data safety "no data
  collected", content rating Everyone, 18+, sign-in details) are complete; the
  demo exercises every screen and is what a reviewer will use.

**As sent.** Each box takes 300 characters, so the answers above went in
condensed; this is the text Google has, word for word.

- *Recruiting.* Family and friends, asked in one WhatsApp message with the opt-in link and three steps. Twelve opted in the same morning the tester list went live (2026-10-16); fifteen are on the list. (Ease: Easy.)
- *Engagement.* The app is a companion to Garu on a computer; its users are developers who pair it with their own Garu. Testers were family: they installed it, opened it and tried the demo, which walks every screen. One tester used the whole app; the developer used every screen daily on his own Garu.
- *Feedback.* By phone, in calls with the developer; support@garuagents.com was the listed channel and received nothing. They liked the onboarding, the logos and the idea behind the app. No problems were reported. Changes during the test came from the developer's own use: a Spanish demo and Spanish screenshots.
- *Audience.* Developers and technical hobbyists, 18+, who run AI agents on their own computer with the open-source Garu runtime and want to approve their actions, watch their runs and see their cost from a phone. English and Spanish speakers; the app follows the phone's language.
- *Value.* The control room in your pocket. An agent that wants to do something the owner's policy marks "ask" pauses until the owner approves or declines on the phone; every run is replayable; every run has a price. No cloud, no account: the app talks only to the owner's own computer. (Installs, first year: 0 - 10K.)
- *Changes from the test.* A "Try the demo" button on the first screen, so a reviewer or tester without a computer sees every screen; a Spanish demo beside the English one, picked by the phone's language; Spanish screenshots for the Spanish listing; listing text and reviewer notes that explain the demo. Applying with build 4.
- *Readiness.* Twelve testers opted in for the full 14 days with no crash reports; a crash screen instead of a blank page if anything fails; dark and light themes; an accessibility pass (screen-reader names, 44 px targets, reduced motion); fits a 240 pt phone; data safety, content rating and sign-in details done.

## Google's answer (2026-11-01) and the second application

**The verdict.** Google Play Support answered on Sunday 2026-11-01 at 12:54 PM, sixteen hours
after the application: "More testing required to access Google Play production". The reasons it
lists are the stock two: testers were not engaged with the app during the closed test, and no
cycle of gathering feedback and acting on it through updates. The dashboard crossed off the first
two steps (a closed release published, twelve testers opted in) and added one: "Run your closed
test with at least 12 testers for 14 more days starting from the review date", with a counter
("12 testers have currently been opted in for 5 days continuously" on 11-06). Nothing else was
flagged: the listing, the graphics, data safety, content rating and the sign-in details stand.

**Dates.** The clock restarted on 2026-11-01. "Apply for production" opens again on or after
**Sunday 2026-11-15**, and only if the tester count never dipped under twelve in between.

**What the first answers lacked, read back.** They said, truthfully, that family installed the app
and opened it, one used it through, support@ received nothing, and the changes during the test came
from the developer's own use. That is a test with no testers in it, and the reviewer said so. The
second application has to show testers who did something, said something, and a build that changed
because of it. Still true, just with a test that actually happened.

**The plan for the fourteen days**

1. *Keep twelve in.* Nobody leaves the test, nobody uninstalls. Check the counter on the dashboard
   once a week.
2. *One message to the WhatsApp group* (Humberto), asking each person to open the app, try the demo,
   and answer one question: what confused you, or what would you change? Save every reply here, under
   "Feedback received", with the date and the first name.
3. *Build 5 on the closed track*, with one change that came from a reply. The change goes in the
   release notes in both languages ("From tester feedback: …"), so the test shows an update that
   came from the test.
4. *Rewrite the three "closed test" answers* with the replies and the build: how many answered, what
   they said, what changed, which build. The audience, value and readiness answers stay.
5. *Declare non-trader* in the Play Console (Manage account → About you), a Nov 4 policy notice
   with a 2027-02-01 deadline; the app earns nothing.
6. On or after 11-15, apply again.

**Feedback received** (one row per reply, in the tester's words, the day it came; the note that asked for
them is `testers.md`)

| Date | Tester | What they said | What changed because of it | Build |
|---|---|---|---|---|
| | | | | |

A reply that led to no change still gets its row, with "no change: …" and why, so the count of replies
is honest and the reasoning is on record.

## Build 7 (prepared 2026-12-21, not uploaded; builds 5 and 6 never were, so this one carries all three)

versionCode 7, versionName 0.1.0, signed bundle at
`packages/app/android/app/build/outputs/bundle/release/app-release.aab`. Added since build 6 was prepared: the
runs are searchable by any word, down to what the agents read and wrote, with the line it was found in; a run's
page says what today's rules would do with its calls ("With today's rules"); on the computer, the rules editor
tries a change on the last 30 days of runs before it is saved, New agent brings one of Garu's own agents by name
or a shared Garufile by address, ⌘K searches the runs, and / focuses the search on Runs; Nudge taps the phone
too. Added 2026-12-23: the new look, "the faces run the show": a deep blue-black ground, one violet accent, the agents'
faces and colors everywhere that is theirs; Home is what needs you, then today as a feed, then the week at a glance; the
asks are one sentence with a folded draft and a green Approve. The What's new card (`build-7`) lists the phone-side ones.
Everything below from build 6 is in it as well.

## Build 6 (prepared 2026-11-25, not uploaded; build 5 never was, so this one carries both)

versionCode 6, versionName 0.1.0, signed bundle at
`packages/app/android/app/build/outputs/bundle/release/app-release.aab`. What testers get that build 4
did not: each agent's notebook ("What it remembers", with notes you can add or drop); "Done for today"
once an agent reaches its runs-a-day cap; a run's timeline shows when the computer was asleep, when a
run started late, and what an agent remembered, forgot or asked; an ask stays open for a day and the
run parks meanwhile; "model busy" instead of a red error when the model was overloaded. Added 2026-11-15,
before the upload: the run page's "Why it did that" (what went through, what asked, what was blocked,
what stopped it), the same in one line under each run in an agent's history, and a run that waited for
an answer says how long it waited apart from its own work.
Added 2026-11-17: swipe a card to decide, edit a draft before approving, the asks waiting on the app's icon,
the faces move (and an agent at work breathes, one waiting on you knocks), two openers above the message
box, the rules editable from the agent's page on the desktop, and `openai/` models.
Added 2026-11-25 (build 6): Home opens with "while you were away" after six hours; the phone hears when a run
stops on its own, at 80% and 100% of the month's budget, and when a Google sign-in is about to end (renewed with
a button on the computer); an agent's page names the rules that can never win and tries a call against the
rules; Settings makes a backup on the spot.

The app also opens on a "What's new in this version" card the first time after the update (Home, until
"Got it"; again from Settings), listing the same changes in the phone's language: the reviewer's
feedback-and-update cycle, visible in the app itself. The list lives in `packages/ui/src/lib/whatsnew.ts`;
bump its id with each release that deserves a word.

Release notes, 500 characters at most each (Play Console → the release → Release notes). The first
line stays empty until a tester's reply names the change it came from:

- en-US:
  ```
  From tester feedback: …
  Swipe a card to approve or decline, or edit the draft and approve your version. The icon shows how
  many asks wait. The faces move. Each agent keeps a notebook you can read and edit. A run's page says
  why it did that. Asks wait a day for you instead of half an hour.
  ```
- es-419:
  ```
  De los comentarios de los probadores: …
  Desliza una tarjeta para aprobar o rechazar, o edita el borrador y aprueba tu versión. El ícono
  muestra cuántas preguntas esperan. Las caras se mueven. Cada agente guarda una libreta que puedes
  leer y editar. La página de una ejecución dice por qué hizo eso. Las peticiones te esperan un día.
  ```

Upload: Play Console → Testing → Closed testing → Alpha → Create new release → upload the bundle →
release notes → review and roll out. Then one message to the WhatsApp group saying there is an update.

## Version naming

`versionName` follows the repo (`0.1.0`), `versionCode` increments by 1 per
upload; both in `packages/app/android/app/build.gradle`.
