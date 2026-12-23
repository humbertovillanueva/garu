# Garu launch video

Remotion project for `docs/video/garu-v11-9x16.mp4` (1080×1920) and `garu-v11-16x9.mp4` (1920×1080). v11 (2026-12-23) is v10 in the control room's new look: the blue-black ground, the violet accent behind the mark and on links, the panels raised in the new greys, Approve solid green from the first frame; the same cut and the same score. v10 (2026-11-17) opens on a night of notifications (three agents report what they did while you slept, and every "done" turns into a "?" under the question), moves more (faces fly in, sparks on every stamp and approval, a push on every cut, the four agents on the end card) and has a new score: piano and strings, a heartbeat kick, a snare roll into the hit. v9, the same day, was v8 plus the moving faces, the edited draft ("Approve as edited") and OpenAI in the proof; v8 was the pacing and safe-zone pass of 2026-10-27; v7 the same story before it; v6 told it with the old weather-brief Tomay.

```
npm install
npm run dev                                   # Remotion Studio: scrub frame by frame
npm run render:9x16                           # → ../garu-v11-9x16.mp4 (crf 16)
npm run render:16x9                           # → ../garu-v11-16x9.mp4
npm run render:15s                            # → ../garu-v11-15s-9x16.mp4
npm run render:16x9 -- --props='{"voice":true}'   # the spoken version: bed.wav + voice-<scene>.wav, see voice-over.md
```

## Which file goes where

| File | Size | For |
|---|---|---|
| `garu-v11-9x16.mp4` | 12.2 MB, 44.8 s, 1080×1920 | YouTube Shorts, Instagram Reels, TikTok |
| `garu-v11-16x9.mp4` | 9.4 MB, 44.8 s, 1920×1080 | the site, the README, YouTube, X |
| `garu-v11-15s-9x16.mp4` | 4.8 MB, 15.0 s, 1080×1920 | Reels and X: hook, control, ask, end card, with the score spliced on bar lines (the `Garu-15s-9x16` composition, not a trim) |
| `garu-v11-9x16-web.mp4` | 2.2 MB, 720×1280 | the site's hero on a phone held upright (`<source media="(max-aspect-ratio: 3/4)">`): the same encode with `-vf scale=720:1280` |
| `garu-v11-16x9-web.mp4` | 1.8 MB, 720p | the site's hero: `ffmpeg -i garu-v11-16x9.mp4 -vf scale=1280:720 -c:v libx264 -preset slow -crf 28 -pix_fmt yuv420p -c:a aac -b:a 96k -movflags +faststart garu-v11-16x9-web.mp4` |
| `garu-v11-9x16-poster.jpg`, `garu-v11-16x9-poster.jpg` | 53 KB, 46 KB | the poster frame (`<video poster>`, thumbnails): the first held frame, `ffmpeg -ss 0.5 -i … -frames:v 1 -q:v 4` |

## Design

No footage and no phone mockups: the control room's own surfaces (panels, chips, avatars, type) are rebuilt as components in `src/ui.tsx` from `packages/ui/src/app.css` tokens and `Creature.svelte`, then shown large enough to read. One idea per scene, Inter headlines revealed word by word, colour only for status (green allow, amber ask, red block). The small Garu mark sits top-left from frame 0 and leaves as the big one lands.

## Scenes (30 fps; boundaries on the score's bar lines, 1 bar = 48 frames, `src/theme.ts`)

Written for people who aren't developers first, with the real UI and a little real config kept as proof for those who are.

| Scene | Bars | What |
|---|---|---|
| Hook | 0–3 | "AI agents can work while you sleep." and the clock are there from frame 0 (the thumbnail), the clock rolls to 7:00 AM; then "But would you trust one?" |
| Meet | 3–6 | "Garu runs AI agents on your computer. On your schedule. By your rules." Tomay, Bea, Rook and Atlas, one line each and when. |
| Brief | 6–8 | "Wake up to your day, ready." Tomay's brief: the schedule and one prep note. |
| Control | 8–12 | "It only touches what you allow." Bea's policy in plain words; she files newsletters (allowed), can't send email (not possible: Garu gives her no send tool), wants to draft (asks); the ask row grows into the approval card (no cut). |
| Ask | 12–16 | "Nothing goes out without your OK." Bea's draft to Lena; tap Approve. "One tap on your phone. Saved, not sent." |
| Learn | 16–19 | "It learns what you trust." Three approved drafts to Lena, Garu's suggestion (`gmail.create_draft` → allow, scoped to her address), Add to Garufile. |
| Proof | 19–24 | Three equal beats: free and open source (Apache-2.0) · runs on your own computer (`npm run garu -- ui --up`) · Gemini, Claude, or fully local. |
| Logo | 24–28 | Lands on the score's impact; tagline; "Free · Runs on your computer"; garuagents.com, second in size only to the wordmark. |

Garu's own facts are real: agent names, descriptions, schedules and rules from the Garufiles, tool names from `packages/mcp-google`, the suggestion card as `SuggestionCard.svelte` draws it and the rule `suggest.ts` proposes for three approved drafts to the same address (`narrowestRule` scopes it to that address; three different people would give the whole tool and the card's amber warning), the startup lines `garu ui` prints, the models from the README. The meetings, people and emails are made up, the same ones `scripts/demo-data.mjs` seeds (example.com addresses). Bea's real Garufile keeps drafts on `ask`; the Learn scene shows what Garu offers after three approvals.

`tools/score.py` synthesizes the score (150 bpm felt in half time, 28 bars) and the one-shots into `public/audio/`; no samples. Run it with a Python that has `numpy`: `python tools/score.py public/audio` (this Mac has none on its path: `python3 -m venv /tmp/garu-venv && /tmp/garu-venv/bin/pip install numpy`, then that venv's python). v10's score is the cinematic one picked from five candidates: piano broken chords from the first frame, strings from bar 3, a heartbeat kick, the build on 21 and the impact on 24, the same bar plan as v7 to v9. The mix in `src/Garu.tsx` peaks at about −1.4 dBTP and sits near −14 LUFS; check a render with `ffmpeg -i x.mp4 -af loudnorm=print_format=json -f null -`.

## Rules for the next cut

- Transitions are 0.4 s. In 9:16, keep headlines to lines of about 19 characters at 104 px (two lines, three at most).
- 9:16 safe zones (`SAFE` in `src/scenes.tsx`): nothing to read in the bottom 300 px or the right 120 px, where Shorts, Reels and TikTok put their controls. The content panel is 880 px wide between them.
- Every name, schedule, rule, command and model on screen is Garu's real data.
- Earlier cuts (tilted phone frames, composited stock clips, floating UI) were judged dated; don't go back.
- The source clips in `docs/video/` (`01-nightstand.mp4`, `02-approve.mp4`, `06-outro.mp4`, `garu-v1.mp4`)
  are untracked and unused; leave them. Only what the site serves is tracked: the web encode and the two
  posters. The full renders, the 15-second cut, the old versions and `public/audio/score.wav` stay on
  this Mac (regenerate the score with `tools/score.py` on a fresh clone).
