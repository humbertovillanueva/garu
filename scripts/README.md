# scripts

Five tools for keeping this repo and the Garus on the author's Mac in step. None of them is part of
`garu`; each is run from the repo root after `npm run build`.

| | |
|---|---|
| `npm run deploy` | Build everything, then restart every Garu on this Mac that runs the repo's code: the login service for this folder and each public demo (a sibling `garu-demo*` folder). A Garu that is not installed as a service is skipped with a line, so it works on a fresh checkout too. |
| `npm run changelog` | Rewrite `CHANGELOG.md` from the commit history, one section per day, newest first. Written, never edited by hand; it goes in the last commit before a push. |
| `node scripts/demo-data.mjs [--lang=es]` | Seed a `.garu/` with made-up runs, a waiting ask, a grant and some chat, so a control room has something to show without a key or a model. It refuses a `.garu` that looks real; `--force` reseeds a demo copy. `garu demo` does this and serves it in one command. |
| `node scripts/readme-shots.mjs --server … --run <agent>/<runId>` | Retake the README's screenshots from a seeded control room over Chrome's DevTools: six desktop screens in the dark theme and the phone's Inbox. |
| `node scripts/play-shots.mjs --server … --token … [--lang es] [--frame play\|ios]` | The store cards: the phone screens captured from the phone build paired to a seeded Garu, framed under a caption, at Google Play's or the App Store's size. |

The two screenshot scripts drive Chrome through its DevTools protocol because the page keeps a live
stream open and a one-shot headless capture never sees it settle.
