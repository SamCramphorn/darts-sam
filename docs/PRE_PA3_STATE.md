# Pre-PA3 state

As of 2026-12-02, when Project Architect was installed (`7f82e9e`). Sources: git log, `release.json`, the memories
(`.claude-state/memory/`, archive `gen3.2.md`), `docs/roadmap.csv`.

## What the project is
Darts S.A.M: a free, open-source (AGPL-3.0) darts scoreboard that scores darts by itself with cameras. Public repo
`SonicSamShop/darts-sam` (remote `origin`; `archive` = the old private `dartsomni` history). Three ways to run it:
- Desktop app (Mac, Windows, Linux) with USB webcams: `server/app.py`, built by GitHub Actions
  (`.github/workflows/`), downloaded from the site, updates itself (`server/release.py`).
- Hosted web app `https://app.dartssam.co.uk` (home page `https://dartssam.co.uk`): `server/host.py` on a Google
  Cloud VM; sign-in by Google, Apple or an email code. Server facts: `docs/ops/hosted-trial-go-live.md`, `docs/hosting.md`.
- Android app on Google Play: a TWA of the hosted app, package `uk.co.dartssam.app` (`docs/android.md`).
Phone camera scoring (Beta) runs vision in the browser via Pyodide (`web/vision-worker.js`).
Code map: `docs/architecture.md`; tests: `python -m tests` (`CONTRIBUTING.md`).

## Where it stands
- Released version: 2.0.1 (`release.json`, `44daa91`, 2026-12-01); "unreleased" is empty. 2.0 added a trained
  pose detection model (Beta, ONNX, switchable under Cameras › Dart detection; `798d4c1`); 2.0.1 a larger visit
  score, TV-view remaining score, Simple and Detailed modes. Releases since 1.8 (2026-11-25): tournament mode,
  wire-dart vote, voice scoring, self-update, 99 Darts, 121 Checkout, OBS overlay, Bullseye, multi-language
  (`web/i18n.js`, `web/locales/`), flash hold. Full history: `release.json` "notes", `web/releases.html`.
- Local `main` is 2 commits ahead of `origin/main` before this intake (the PA3 install); Sam pushes.
- Other branches: `guest-play` (unmerged, below); `split-app-js-rest` (already merged 2026-11-22).

## In flight
- **Google Play release.** Closed test "Closed testing - Alpha" live since 2026-11-23; 12 testers opted in on
  2026-11-25 00:15, so the 14-day clock runs to about 2026-12-09, provided 12+ stay opted in. Then "Apply for
  production" on the Play dashboard (needs notes on tester feedback), then Google's review. Apple App Store: no
  steps recorded yet. Target: on both stores before the PDC World Championship on TV (mid-December 2026).
  Detail: `.claude-state/memory/app-store-release-plan.md`, `docs/android.md` steps 4-5.
- **Guest play** (play on the website without signing in): approved by Sam 2026-11-30, built on branch
  `guest-play` (`0340f53`, on top of `a89c132`), not merged. Needs a rebase onto main now that the translation
  work has landed (wrap and translate its new strings; give `web/screens/landing.js` the new top `home.html` has).
  The branch also holds `8280946`, a fix for the 8px name field on the first-run screen, which belongs on main
  regardless; Sam has not said whether to bring it in alone. Detail: `.claude-state/memory/guest-play.md`.
- **Website to "9/10 in all areas, one at a time"** (Sam, 2026-11-30): links cut (done, in `a89c132`). Next by
  lowest score: proof it works (Sam's cameras-on screenshot for the hero, which he offered to take), what to do next
  (guest play addresses it), readability. Detail: `rules/L3.md`.

## Open items recorded but unconfirmed (from the memories, may have moved since)
- Server: nightly backup cron, UptimeRobot and healthchecks monitors, the fetch_apps cron, `RELEASE_SIGNING_KEY`
  secret, GitHub token expiry (default would end 2026-12-19). `docs/ops/hosted-trial-go-live.md`.
- Untried on real hardware when built: tournament on a real TV/phone, achievements' board picture, boards on real
  accounts, the accuracy screen (`#/accuracy`) with real cameras, self-update as a real Windows/Mac build, phone
  setup-check limits (tune from real reports). Archived notes: `.claude-state/memory/gen3.2.md`.
- Tournament: second release (withdraw/walkover, merging results from two screens) and layout points left for Sam.
- SEO deferred minors (robots/sitemap HEAD 404, `#signin` dropped by `/play`, ...) and Sam's own search-engine
  jobs: `docs/search.md`.
- Desktop-uses-the-account (`rules/L1.md`): decided 2026-11-19, not built.

## What is next
The Play production application (~2026-12-09) and the Apple store, before Christmas; guest play into main;
the site's next "9/10" area. Feature candidates with priority and status: `docs/roadmap.csv` (some rows are out of
date: Bullseye and the scoreboard overlay shipped in 1.11). No `GENERATION_PLAN.md` exists yet.

## Decided; do not undo
- Free and open source: no paid unlock, no adverts (2026-11-19). `rules/L5.md`
- No dart shop links or brand partners until players' data supports it; revisit after the PDC Worlds. `rules/L4.md`
- The look: genuine, not AI-made; ledger lines, sentence case, Classic in board colours, Chalk in Playpen Sans on a
  fixed scale; site body text Source Sans 3; Sam's maker line kept word for word. `rules/L3.md`
- Pictures: only approved frames of Sam's board are public; ask before publishing any other, testers' included. `rules/L2.md`
- A paired desktop app keeps games and stats in the site account. `rules/L1.md`
- No Raspberry Pi (2026-11-25): the home machine is "the computer"; the Linux code path stays. `HOW_WE_WORK.md`
- Phone camera scoring is labelled Beta. Player-facing changes add a line to `release.json` "unreleased";
  Sam decides releases. `docs/releasing.md`
- Sam runs every server, DNS and cloud step himself; agents never deploy and never push. `HOW_WE_WORK.md`
- After any `server/detect.py` change, replay both report sets and diff. `cookbook/C0004.md`
