## hosted-trial-go-live

---
name: hosted-trial-go-live
description: dartssam.co.uk hosted trial — live on a Google Cloud VM since 2026-11-16; how to reach the server and what is still open
metadata:
  node_type: memory
  type: project
  originSessionId: 1f3384ea-e1fa-4d15-b85c-c33a0cf1776a
  modified: 2026-11-19T12:47:18.891Z
---

**Live since 2026-11-16:** `https://dartssam.co.uk` serves the hosted site (`python -m server.host`) from Google Cloud VM `dartssam` (`e2-micro`, `us-east1-c`, Ubuntu 26.04 LTS, 30 GB standard disk) in project `dartssamgame` (Sam's personal Google account). Static IP `34.73.148.36` (`dartssam-ip`). DNS is at Cloudflare, A records for `@` and `www`, DNS only. Code at `/opt/dartssam` (cloned with a read-only GitHub deploy key in `/etc/dartssam/ssh`), settings `/etc/dartssam/host.json`, data `/var/lib/dartssam`, service `dartssam-host`, Caddy in front. `docs/hosting.md` steps 1–4 are corrected to what was actually run.

**How to apply:** Sam runs every server, DNS and cloud-console step himself from my instructions (his organisation's Claude Code policy forbids me deploying or changing infrastructure/DNS); I can check the public site with `curl`/`dig`. He works from the Google Cloud browser SSH window: tell him to run `sudo -i` first, because that window's key expires after a few minutes and `sudo` then refuses (seen 2026-11-16; cause is my inference). He is not a Linux admin: give exact commands and the expected output, one short block at a time.

**Still open on 2026-11-16:**
1. Sign-in on the live site not yet confirmed (needs `https://dartssam.co.uk` in the Google client's authorised JavaScript origins, and the OAuth audience published or test users listed); `/admin` not yet checked.
2. Nightly backup cron (hosting.md step 5) not set up; off-server backup destination line in `tools/backup.sh` (`SAM:`) unfilled.
3. ~£5 billing budget alert: unknown whether set.
4. `docs/hosting.md` edits uncommitted unless he has asked for a commit since.
5. Privacy page contact line (`web/privacy.html` says `[Sam to fill in]`); checks on a real Pi, Android tablet and iPhone; Pi installer (not designed); phone-camera scoring (not started).

6. Sign-in became compulsory on the hosted site on 2026-11-16 (welcome page, Google and Apple buttons; code written, not yet committed or put on the server when this was noted). The Apple button only appears once `"apple_client_id"` (an Apple Services ID) is in `/etc/dartssam/host.json`; Sam has to create it in his Apple Developer account (steps in `docs/hosting.md`, "Sign in with Apple"). Apple sign-in has never been tried against real Apple. The welcome page has no photos yet. Sam decided on 2026-11-16 not to pay for Apple for the website (Apple stays hidden) and ruled out Facebook; "Continue with email" (code plus link, sent through Resend) was written the same day and only appears once `"email": {"resend_key", "from"}` and `"site"` are in `host.json` — Sam has to make the Resend account, add its DNS records in Cloudflare and paste the key on the server himself (steps in `docs/hosting.md`, "Signing in by email"). Never sent through real Resend when this was noted.

For local testing use `python -m server.host` plus `python -m server.app --port 8765 --host http://localhost:8000`. His local `config.json` may hold a stale `"link"` token from an old local test site; Disconnect on the helper's page clears it.

Related: [[app-store-release-plan]].

**2026-11-16, later:** the built Mac app (downloaded from the site onto another Mac) paired with the live site and scored, after a fix so built apps carry their own certificate list (`certifi`). Mac and Windows apps are built by GitHub Actions and fetched onto the server by `tools/fetch_apps.py` (correction 2026-11-18: the every-ten-minutes cron `/etc/cron.d/dartssam-apps` had never been made; Sam was given the command to add it during the 1.2 release, not yet confirmed working; fetch_apps prints nothing when nothing is new, so check cron with `journalctl -t dartssam-apps` (the cron line pipes to `logger -t dartssam-apps`) or `journalctl -u cron | grep fetch_apps`; the download page reads `/api/downloads` live from the folder, so no site deploy is needed for new download links); to hurry it Sam runs `runuser -u dartssam -- python3 /opt/dartssam/tools/fetch_apps.py` on the server. The Windows app has not been confirmed on a real Windows PC as far as I know.

**2026-11-17: home page and app split.** `https://dartssam.co.uk` is now only the home (welcome) page; the app, sign-in and `/admin` are at `https://app.dartssam.co.uk` (commit `3d445ce`). Same VM and service answer both names; `/etc/dartssam/host.json` has `"site"` = the app address and `"home"` = the home address (old file kept as `host.json.bak`). Cloudflare has an `app` A record (DNS only); the Google client has the app address in its authorised origins. New desktop builds point at the app address (`server/link.py`). When noted, Sam had not yet confirmed a real sign-in at the app address; item 1 above ("needs `https://dartssam.co.uk` in the origins") now means the app address.

**2026-11-17: visitor counting.** Cloudflare Web Analytics is live on both addresses (`"analytics_token"` in `/etc/dartssam/host.json`, commit `a7de3d6`; the counter is added to pages by the host only). Visits before 17 Nov can only come from `journalctl -u dartssam-host` (uvicorn's request log; Caddy keeps no access log). In Cloudflare's Manage site page, plain "Enable" (automatic setup) does not work because DNS is "DNS only": it has to be "Enable with JS Snippet installation".

**2026-11-19: going open source (AGPL-3.0, NOTICE with credit/name terms).** Built-in SAM voice removed, admin stored-XSS fixed (commit `9ceaefd`, live on the server same day, confirmed via version.json). Sam chose to keep admin code public (page stays admin-only). Still to do before the repo goes public: fresh single-commit history (old history has sam.js and Co-Authored-By lines), then repoint the server's clone; medium security findings fixed 2026-11-19 (server/limits.py, server/guard.py, signed updates via tools/sign_release.py) — Sam to commit, generate the signing key himself (new-key → GitHub secret RELEASE_SIGNING_KEY, commit release-key.pub), deploy host + re-copy Caddyfile. Until the key exists, new desktop builds offer no updates.

**2026-11-19: names.** Local folder renamed `dartsomni` → `darts-sam` (memory copied to this project path; `.venv` paths fixed in place). Public repo will be `SonicSamShop/darts-sam` (links in NOTICE, README, web/app.js SOURCE, tools/fetch_apps.py REPO, docs/hosting.md). Old private `SonicSamShop/dartsomni` becomes the archive. Server folder/service names (`/opt/dartssam`, `dartssam-host`) unchanged on purpose. Local branch `public` = one orphan commit for the new repo, not yet pushed when noted.

**2026-11-19: public repo live.** `SonicSamShop/darts-sam` is public; `main` = `ab213db` ("Darts S.A.M, first public release"). Local remotes: `origin` = darts-sam, `archive` = old dartsomni (full history). Server `/opt/dartssam` now pulls from `https://github.com/SonicSamShop/darts-sam.git` (public, no deploy key needed) and was reset to `ab213db`; Sam confirmed the live site shows it. Sam made a new fine-grained token (darts-sam only, Actions read-only) in `/etc/dartssam/github-token`; its expiry date is unknown (I warned that the 30-day default would end 19 Dec). The old dartsomni token can be deleted. Not confirmed: whether `RELEASE_SIGNING_KEY` was added to the new repo's secrets (needed for desktop updates), or whether a first Actions build on darts-sam has been fetched.

**2026-11-19: account databases not upgraded.** Account files made before darts tracking lacked `dart_sets`, so saving darts/games and loading stats gave 500s and the phone showed "syncing" forever. Fixed in `6b889d5` (hoststore.account_db runs db.prepare once per file per process); Sam pushed and deployed it himself. On the server, `git pull` as root fails with "dubious ownership": pull as the folder's owner with `runuser -u "$(stat -c %U /opt/dartssam)" -- git -C /opt/dartssam pull`, then `systemctl restart dartssam-host`. Find server errors with `journalctl -u dartssam-host | grep -v "INFO:"`.

**2026-11-23: disaster recovery, part 1 (uncommitted when noted).** `tools/backup.sh` now includes `accounts/<id>/darts.photos/`, re-opens each new archive and runs `PRAGMA integrity_check` on every db (`--check FILE` mode too), and pings a healthchecks.io URL from `/etc/dartssam/backup-ping` only after everything (including after-backup) succeeded. Host has `GET/HEAD /api/health` (503 on disk < `disk_low_mb`, default 2048, or host.db unreadable) for UptimeRobot. Steps in hosting.md "Being told". Sam chose items 3 (backup fix) and 5 (alerts) only; NOT chosen yet: GCP disk snapshots, off-server bucket, restore runbook/drill, and the security fixes (disk-fill limits, Google email_verified for admins, per-address email rate limit, admin revocation, systemd sandboxing/HSTS). Server steps not yet done: deploy, new cron line with logger, UptimeRobot monitor, healthchecks check + backup-ping file.

## release-notes-upkeep

---
name: release-notes-upkeep
description: "Desktop app releases are manual (Sam says \"release 1.1\"); Claude keeps player-facing notes in release.json \"unreleased\" as work goes in"
metadata:
  node_type: memory
  type: feedback
  originSessionId: d42f8996-c823-4242-bafa-856507ffa29f
  modified: 2026-11-19T20:52:03.021Z
---

Since 2026-11-18 the desktop app tells users about a new version and shows what changed (server/release.py, release.json at the repo root). Sam decides releases himself by saying e.g. "release from 1 to 1.1"; GitHub build numbers don't matter.

**Why:** Sam wants players shown plain-English changes, not commit messages, and only prompted when he releases (pushes between releases are built but not put on the download page).

**How to apply:** Whenever a change a player would notice goes in, add one plain-English line to `"unreleased"` in release.json (skip internal changes). On "release X": set `"version"` to X, move `"unreleased"` into `"notes"[X]`, empty `"unreleased"`. `docs/releasing.md` describes it (it was the README section "Releasing a new version" until the README was split into docs/ on 2026-11-19). Related: [[app-store-release-plan]], [[hosted-trial-go-live]].

## desktop-uses-account

---
name: desktop-uses-account
description: "Decided 2026-11-19 — a paired desktop app should save games to and read stats from the site account, not its own file"
metadata:
  node_type: memory
  type: project
  originSessionId: c98b54fd-1180-4bb3-a965-1c533fbbdd4b
  modified: 2026-11-19T14:47:49.929Z
---

On 2026-11-19 Sam wanted the same stats on his phone (hosted app) and the desktop app. At the time, pairing only relayed cameras/status/reports (server/link.py PASSED), and the desktop kept its own database.

Sam chose: when paired, the desktop app saves games to the site account and reads stats from it (cameras stay local; offline games queue and go up later). Games already on the computer get moved up once, matching players by name. Rejected: opening the website in the desktop window, and a two-way copy between databases.

**Why:** one set of stats everywhere without losing local camera speed.
**How to apply:** not built yet when noted. First fix the phone's stuck "syncing" queue (games never reached the site, so they were missing from stats). Related: [[hosted-trial-go-live]].

## real-board-pictures

---
name: real-board-pictures
description: "The camera pictures in data/reports dated 2026-11-16 are of Sam's own board; one frame (2026-11-19) and one Cameras-screen screenshot (2026-11-23) approved for the public site — ask before publishing any other"
metadata:
  node_type: memory
  type: project
  originSessionId: 16a0900e-de05-444e-8698-033d804057f3
  modified: 2026-11-19T21:44:11.678Z
---

On 2026-11-19 Sam confirmed that the ten problem reports in `data/reports/` dated 2026-11-16 (Unicorn Eclipse Pro board, red surround, three cameras on a light ring) are pictures of Sam's own board, and approved putting one in the public repo: `docs/img/calibration/real.jpg` (from `2026-11-16_12-54-34/frame-01.png`, camera 0). `real-found.jpg` and `real-unrolled.jpg` are made from it by `tools/calib_figures.py`, and `tests/test_calib.py` runs on it.

**Why:** `data/` is gitignored, and reports can also come from other people's cameras (the admin pages' "Download everything" zip unpacks into the same folder), so whose pictures they are can't be told from the files.

**How to apply:** those ten reports are fine to use for local testing of the camera code. That approval covered that one picture only: ask before publishing any other frame, and never assume a newer report folder is Sam's. Related: [[hosted-trial-go-live]].

**2026-11-20:** `web/shots/camera.webp` is that same approved picture (`docs/img/calibration/real-found.jpg` re-saved as WebP). I put it on the site's welcome page ("Scoring by camera") while Sam was asleep, uncommitted, and flagged it for Sam's say-so: it shows the board's Unicorn and PDC markings, and the home page is a more public place than the README. If Sam says no, take the `<figure>` out of `renderLanding` in web/app.js and delete the file.

**2026-11-23:** Sam gave a screenshot of the app's two cameras side by side (same Unicorn Eclipse Pro board, green 20 right on both) and asked for it on the home page, in place of an earlier Cameras-screen shot whose camera 1 had its 20 turned round. Cropped of the app's header, it is `web/shots/cameras.webp` (1600x468), full width in "Scoring by camera" on `web/home.html` and the welcome page in `web/screens/landing.js`. `camera.webp` stays on `web/autoscoring.html`.

## ui-genuine-not-ai

---
name: ui-genuine-not-ai
description: "Sam wants the app and its site to look genuine, not \"AI slop\", and its lettering to have \"a nice consistency\" (both asked 2026-11-20); the conventions the UI was moved to, to keep to in any later UI work"
metadata:
  node_type: memory
  type: feedback
  originSessionId: dfbe1ad4-fbbf-403e-a883-1da694984137
  modified: 2026-11-30T21:27:33.909Z
---

On 2026-11-20 Sam asked for a UI/UX review to "make it not look obviously AI", saying "Making it look genuine without 'AI Slop' is the goal", and left the choice of changes to me while he slept. Later that day, asked what I thought of the fonts, I recommended replacing the Chalk theme's; he said "Go for it. I want there to be a nice consistency". He had seen the first round's summary but not confirmed any detail below when this was written: treat the lists as what I did under those two steers (my interpretation), not as rules he has signed off.

**Look**
- **The site's pages** (the welcome page in `renderLanding` in web/app.js; faq, download, releases, opensource and privacy .html; styles under `.site` in style.css) are plain documents in the README's voice: descriptive headings, pictures that are real screenshots with a caption, a rule above a thing to set it apart. Not used: slogan headlines, small-capitals "eyebrow" labels, card grids, glows or glass, tilted mock-ups, strips of big numbers, tables of ticks, pill buttons, icon tab bars, closing call-to-action slogans.
- **In the app**: a figure is a line of a ledger (`.tile` is a row, not a card); labels are sentence case (capitals only where they are the theme: Stage, Arcade, Scoresheet); nothing decorative that means nothing.
- **Classic** is the board's own colours, each with one job (cream chosen, green "go", red bust, gold finish).
- I did not write anything personal in Sam's name (why he built it, his setup): that is his to write.

**Lettering (the consistency steer)**
- **Chalk & Oche is one hand: Playpen Sans** (variable, 100 to 800). Patrick Hand (crossed sevens, no bold) and Cabin Sketch (smudged under about 26px) were removed. Everything in the theme is one of eight sizes (`--sz-fine` 13, `--sz-small` 14, `--sz-body` 16, `--sz-pick` 18, `--sz-head` 21, `--sz-title` 24, `--sz-name` 28, `--sz-score` 68; a phone has its own, a step down) and four weights (400 written, `--bold` 600 picked out and the scores, 700 headings and titles, 800 the name). All of it is in the theme's "lettering" rules in themes.css; a new element should take a step from there, not a pixel size.
- The alternative I showed him and did not build: keep Cabin Sketch for the name, titles and big scores. If he asks for the "sketchy scores" back, that is what he means (the font file and its licence are in git history, last present in commit `e36b7e2`).
- The other themes' fonts were left as they were. Every font has a second `-ext.woff2` file (ł, š, ğ...), fetched only when a page needs it. All font files are Google Fonts' own, byte for byte: keep it that way so they can be fetched again.
- `web/theme.js` (first thing in every page's head) sets the theme class and preloads that theme's fonts: a new theme or font needs adding there, in themes.css and in sw.js's list.
- A theme's page-heading rule can catch headings it was not meant for (the sign-in box's came out 34px in Arcade): check a new heading rule in all five themes.

**The home page, 2026-11-30** (worked out with Gemini, see [[gemini-via-antigravity]]; Sam pasted the eight-item list back to be applied, so the list is approved, but he had not yet signed off the result when this was written)
- **Sam's own decisions:** the site's body text is **Source Sans 3** ("Option: Source Sans 3 looks good", chosen after seeing both faces side by side; it replaced Atkinson Hyperlegible, which he had agreed to by name earlier the same day and which draws every zero with a slash). Self-hosted, on `.site` pages only (`--site-body` in style.css), at the sizes the site already had; headings and the wordmark keep each theme's face and the app is untouched. Each of the eleven site pages asks for the font in its head (`<link rel="preload">`): it is about 10% narrower than a stand-in face, and without that line a first visit jumped when it arrived (layout shift 0.18 on desktop, 0.001 with the line). A different body face needs the same check. The maker line is his words exactly: "Built by Sam Cramphorn, a 40 average home casual darts player who is sick of paying for subscriptions!" Do not reword it or add anything else in the first person.
- Open with him: the hero picture still says "No cameras" until he supplies a game screenshot taken with his cameras on.
- The page's shape: an h1 that says what it is and contains "darts autoscorer" (the search phrase, see [[search-engines]]); the real-board picture (`cameras.webp`) with four setup steps in the how-to's own words; no theme switcher (its names had been invented), each gallery picture in a different real theme and game moment with the theme named in the caption; captions only describe what is in the picture; `home.html` and `landing.js` are the same page twice.

**"9/10 in all areas, 1 by 1"** (Sam, 2026-11-30 evening, after Gemini and I scored the whole site 6.5 and 6: genuine 8, says what it is and what to do 6 to 7.5, readability 7, finding your way 5, proof it works 3 to 4). He wants the areas taken one at a time.
- **Step 1, links, done and uncommitted** (his words: "cut the links"): the home page went from 51 links to 22 and every page from 24 header-and-footer links to 15. Game names on the home page are plain text; the header is Home, Download, How to, Compare with no drop-down menus (the tabs under it on grouped pages stay); the footer is FAQ, Rules, How autoscoring works, OBS overlay, What's new, Open source, What is stored about you, identical on every page (a test in tests/games.test.mjs checks that, and that Rules is among them); one name per page in labels ("How to", "Rules", "How autoscoring works", "Download for Mac, Windows and Linux"). Do not add links back without a reason.
- **Next, in order of what scored lowest:** proof it works (his cameras-on screenshot for the hero, which he offered to take, and a short clip if he can; plus the autoscoring page's own honest lines about how well it works on the home page); what to do next (the main button opens a sign-in page while the headline promises webcam scoring, which needs the download; playing without an account would be a build job); readability (the slashed zero, Source Sans 3 offered). Each of those was waiting on his answer when this was written.
- **Playing without an account: approved and built on a branch** the same evening: see [[guest-play]].
- **Committed on main, not pushed: `a89c132`** (2026-11-30): the home page work, the link cut, Source Sans 3 and the new top of the page in home.html ("Open the app" with "Download for webcam scoring" beside it). It was committed from a private index with only my files, because a translation session was rewriting the app in the same folder; screens/landing.js went in with my changes only, without the new top.
- He asked to be shown the typeface difference and the proposed top of the page before deciding. What worked: scratch copies of the whole site on other ports (one with Source Sans 3, one with the new top) and one local page setting them side by side with live text in both faces. Measured: Source Sans 3 has a plain zero, every weight from 200 to 900, is about 10% narrower and looks about 4% smaller at the same size (so 18px against Atkinson's 17px); Atkinson has only 400 and 700. The proposed top: "Open the app" with "Download for webcam scoring" beside it, small print "Free, no adverts, open source. Open the app and sign in with Google, Apple or an email code to play in your browser.", and "How autoscoring works" moved to after the camera setup steps.

**Why:** the app was built with a lot of AI help and Sam does not want it to look that way to the players and contributors he is about to show it to ([[app-store-release-plan]], public repo).

**How to apply:** when adding or changing a screen or page, reach for what is already there (ledger lines, ruled lists, the theme's own sizes) before a new component, write copy the way the README does, and ask whether a decoration means anything. Related: [[release-notes-upkeep]], [[screenshots-recipe]].

## no-dart-upsell-yet

---
name: no-dart-upsell-yet
description: "Dart-brand upsell/affiliate idea parked 2026-11-22 until trial evidence; build honest \"My darts\" set details and comparison first"
metadata:
  node_type: memory
  type: project
  originSessionId: 08379fdb-a2a3-4750-a0a3-ba0580149284
  modified: 2026-11-22T20:57:45.097Z
---

On 2026-11-22 Sam suggested recording dart brand/weight/barrel so the app could later suggest darts from partner brands. Agreed: don't do any recommendations, shop links or brand partners until there is evidence that players log two or more sets with enough darts for the figures to differ. Spec: docs/superpowers/specs/2026-11-22-my-darts-design.md. Built on main 2026-11-22 (d21fd0b, not pushed by that session): set details, sets side by side on Stats › Games with "not yet" below 300 darts / 50 at a double, and the evidence counted on the admin page (insight.py "sets" and "comparing") in place of the spec's app event.

**Why:** the app is free with no ads ([[app-store-release-plan]]). Recommendations based on one set aren't sound, and anything that looks like an advert goes against [[ui-genuine-not-ai]].

**How to apply:** keep My darts free of shop links and brand catalogues. Raise partnerships again only once the trial counts are in, after the PDC World Championship (Christmas 2026).

## screenshots-recipe

---
name: screenshots-recipe
description: "How the pictures in web/shots (shown on the welcome page and in the README) were retaken on 2026-11-20, how to look at the app in a headless browser without touching Sam's real data, and two traps met doing it"
metadata:
  node_type: memory
  type: reference
  originSessionId: dfbe1ad4-fbbf-403e-a883-1da694984137
  modified: 2026-11-30T19:50:45.375Z
---

The repo has no tool for this (a browser driver would be a new dependency), so it was done from throwaway scripts in the session's scratchpad. The recipe, as it worked on 2026-11-20:

- **A server on throwaway data.** `python -m server.app --no-cameras --port N --db FILE` still reads and writes `config.json` in the code's folder, so start it from a small launcher that sets `server.paths.HOME` to a scratch folder *before* importing `server.app`. Then `PUT /api/share {"on": false}` once, or the sharing question lies over every screen. The hosted site: `server.host.create(folder, settings, check_google=fake)` with `"dev": true` (email sign-in then prints its code to the terminal), and `"home"` set to `http://127.0.0.1:PORT` with `"site"` `http://localhost:PORT` to see both the home page and the app's sign-in door.
- **Played games to fill the stats.** A Node script importing `web/engine.js`, `web/bot.js` and `matchBody` from `web/sync.js` had each player's darts thrown by `game.bot()` at a level (Sam 8, others 4 to 6), then `PUT /api/matches/<id>`. 501 only: 301 legs make "Best leg" look unreal.
- **The browser.** `playwright-core` installed in the scratchpad, pointed at the Chromium already in `~/Library/Caches/ms-playwright` (`executablePath`; in chromium-1248 it is `chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing`, and a copy of `playwright-core` can be taken from an older session's scratchpad `node_modules`), `serviceWorkers: 'block'`, requests to anything but localhost aborted. The theme and the menu's choices are saved on the server and win over localStorage: set them with `PUT /api/settings/settings` and `/api/settings/setup` before loading, with the body `{"value": {...}}` (the bare object is refused, silently unless the status is checked).
- **Before and after.** `git archive HEAD web server release.json | tar -x -C <scratch>/headrepo` and a second launcher with that folder first on `sys.path` gives the last commit's app on another port, for the same steps on both (used 2026-11-21, with Sam's uncommitted changes in the working tree).
- **Every theme.** A new control has to be looked at in all five: the themes' own `button` rules (borders, capitals, padding, shadows) reach anything that is a `<button>`, and on 2026-11-21 had boxed the link-style buttons and broken the options' "?" in League Scoresheet without anyone seeing.
- **Sizes.** game, tv, stats: 1200x750 at scale 1.5 (1800x1125); game-phone: 390x780 at scale 2. PNG to WebP with `cv2.imwrite(..., [cv2.IMWRITE_WEBP_QUALITY, 86])` from the project's venv. `camera.webp` is `docs/img/calibration/real-found.jpg` re-saved (see [[real-board-pictures]]).
- The site's pages scroll inside `.site`, so a full-page picture needs `html, body, #app, .site { height: auto; overflow: visible }` added first; a tall window instead turns on the phone layout (the nav goes by orientation).

**Two traps (both cost a wrong result on 2026-11-20 before being caught):**
- **A missing font fails silently.** Comparing against an old stylesheet after its font files had been deleted, the browser drew a stand-in face and the "before" pictures and measurements were of the wrong lettering. Serve the old files too (`git show REV:web/fonts/x.woff2`), and have the script print `document.fonts` entries with `status === 'loaded'`.
- **Quitting a test game with the box ticked saves it.** A seeded server's stats drift as scripts play on it. Untick "Save your results?" when quitting, and take the final pictures from a freshly seeded server.

A size-and-weight audit (walk every text node on every screen, group by computed font-size, weight and family) is what found the stray sizes and the cross-theme heading accident: worth running again after any lettering change. So is a fit check (the `zoom` that `fit()` in app.js put on `.page`, `.side` and `.tvbar` at phone, tablet and laptop sizes, before and after).

**Retaken 2026-11-30, one theme each** (so the home page's gallery shows the variety): `game.webp` Chalk & Oche (501, unchanged), `tv.webp` Soft-tip Arcade in TV view, `stage.webp` Stage Night on a finish, `stats.webp` League Scoresheet, `game-phone.webp` Classic with Cricket. What was learnt:
- The games were bot-played in the page with a seeded random number (`import('/engine.js')`, `/bot.js`, then `app.setMatch(m); game.renderGame()`), stopping at the start of a visit that fits a condition, so a retake gives the same picture. The theme was set first with `PUT /api/settings/settings {"value": {"theme": ...}}`.
- **Cricket has no bot** (`game.bot` is not a function): write its darts out as visits of `{t:'dart', seg, mult}` with a `{t:'next'}` after each three. Darts written this way have no place on the board, so no dot is drawn.
- `game-phone.webp` is 780x1560. The gallery's bottom row (`.site-gallery .shot.wide`, `3.2fr 1fr`) is worked out for a 16:10 picture beside a 1:2 one, and the `width`/`height` in both `home.html` and `landing.js` must say 1560: a different phone size needs all three changed.
- A picture shows whatever is wrong with the screen: the Classic one showed the sound button's icon had been invisible since 26 November. Look at each picture at full size before it goes in.

Related: [[ui-genuine-not-ai]], [[gemini-via-antigravity]].

## concurrent-sessions-share-index

---
name: concurrent-sessions-share-index
description: "Other Claude sessions often work in this same folder on main at the same time; the git index is shared, so commit from a private index"
metadata:
  node_type: memory
  type: feedback
  originSessionId: 0a4a6094-4a7c-4c42-8d1f-12764da9b7f7
  modified: 2026-11-21T23:56:02.460Z
---

Sam often runs more than one Claude session in /Users/sam/DevWork/Personal/darts-sam at once, all committing straight to main. On 2026-11-21 a training-games session and the phone-camera session each swept the other's staged or uncommitted work into their own commits (82916f5 took Bob's 27, and 572d48c took phone hooks that were later reverted).

**Why:** the git index and working tree are shared. Running `git add` on your own files still commits whatever the other session already staged.

**How to apply:**
- Build each commit from a private index: `GIT_INDEX_FILE=<tmp> git read-tree HEAD`, add only your files (for shared files like web/app.js, add a patch of only your hunks applied onto HEAD's copy), commit, then `git reset -- <your files>` in the real index.
- Check `git diff --cached --stat` before every commit.
- Expect unrelated test failures from the other session's work in progress. Name them, but don't fix them.
- Your own uncommitted edits can be committed and pushed by another session at any moment, half done. On 2026-11-21 commit 918fd1e (achievements) took a bot change part-way through: the new rule in web/games/x01.js without the re-tuned table in web/bot.js, which fails tests/bot.test.mjs on its own and reached origin/main. So make the edits of a multi-file change in an order where no half of it is broken (or all in one go), run `git log -3` and `git status` again before reporting, and tell Sam if a half landed.

Related: [[phone-camera-scoring]]

## camera-setup-screen

---
name: camera-setup-screen
description: "Multi-camera work of 2026-11-23 — Windows hub fix (1.7.1), side-by-side Cameras screen, place/size/standby, tap any number; camera numbers aren't stable identities"
metadata:
  node_type: memory
  type: project
  originSessionId: e9befb12-0dbb-4268-b1db-e2e8cd307187
  modified: 2026-11-23T14:49:20.197Z
---

2026-11-23, prompted by a Windows tester with 3 identical webcams on one USB 2 hub and a Target Tor board.

- 1.7 (DirectShow + cap.set) still gave one camera; the tester found DirectShow needs MJPG/size/fps as **open params** → 1.7.1 (06aaf6b, `cameras.open_usb`).
- "Switch off" trapped cameras off while another ran (fixed b28b075). Workaround for old builds: edit `"off"` in `%LOCALAPPDATA%\DartsSAM\config.json` (Mac: `~/Library/Application Support/DartsSAM/`).
- Cameras are named `usb:<index>`; indexes move when cameras are replugged (Sam's Mac: FaceTime moved from 0 to 2, so a board camera ended up switched off). The per-place dropdown (da1760a, config `"order"`) is the by-hand fix; USB-port names (Windows cfgmgr32 / Linux sysfs) were planned but **not built**.
- da1760a also: side-by-side grid, size/fps/standby pickers (standby default 15 min, app pings `/api/cameras/wake` in game/cameras screens), Find the board on all, tap any visible number when the 20 is hidden. Tried on Sam's Mac cameras headlessly; **not yet on Windows or the Pi**.
- Still open: on the tester's Tor board, Find the board once fitted the surround, not the board — needs their picture.

Related: [[screenshots-recipe]], [[release-notes-upkeep]].

## bruno-reports-wire-darts

---
name: bruno-reports-wire-darts
description: "Bruno's 10 problem reports (2026-11-25) — darts within ~2 mm of ring wires land in the wrong bed; replay results for a camera-tip vote fix (not built)"
metadata:
  node_type: memory
  type: project
  originSessionId: 85fade75-3df7-4805-ab7b-c8dd80fadb4f
  modified: 2026-11-25T23:31:29.446Z
---

Bruno (tester, account f13b67fc351e38bc, 3 cameras, Winmau board) sent 10 reports on 2026-11-25. Zips were downloaded to ~/Downloads/2026-11-25_*.zip (about 40 MB each). `python -m server.replay` reproduces every live decision exactly.

His "Miss T20" means "it missed my T20". He usually undoes the wrong dart before pressing Report, so the app's visit in the report lacks it.

Finding: on his setup camera 1's lines are near-vertical, and cameras 2 and 3 are near-horizontal and nearly parallel, so each coordinate is decided by one view. Combined points land 0.3–2 mm on the wrong side of a wire. Camera 1's own tip is often 15–35 mm off (the dart is end-on to it), and camera 2 often loses darts behind other darts.

Fix built and released in 1.8.4 (f656e65, 2026-11-26, detect._wire_vote): when `locate`'s point is within 2 mm of another bed, use the bed that at least 2 camera tips within 10 mm of the point agree on. On Bruno's 26 labelled darts this went from 18 to 22 right. 2 of the 4 gains are only my inference, not his word. It changed nothing in Sam's 26 looks from 16 Nov. A 15 mm limit fixes one more of Bruno's darts but flips Sam's T20 on the inner wire (10-44-17 look 2) to 20.

Not fixable by the vote: 3 of his T20s on the outer wire where 2 of 3 tips also said 20. Those need recalibration or better precision.

**How to apply:** after any detect.py change, replay both sets (Bruno's zips + data/reports) and diff against the previous code. Ask before publishing any of Bruno's pictures (same rule as [[real-board-pictures]]).

## gemini-via-antigravity

---
name: gemini-via-antigravity
description: "How to put questions to Gemini from this machine (the agy command, read-only), and that Sam runs an Antigravity session editing this repo at the same time"
metadata:
  node_type: memory
  type: reference
  originSessionId: ed9281f1-6563-4aa0-9138-ab7131355226
  modified: 2026-11-30T19:50:32.910Z
---

Sam asked on 2026-11-30 for Claude and Gemini to "talk to each other and work together" on the site and app's look.

- **The channel that works:** `agy` (Antigravity CLI, /opt/homebrew/bin/agy). `agy --mode plan --output-format json -p "..."` runs one read-only turn and returns a `conversation_id`; `--conversation <id>` continues it. It reads files in the folder it is run from, so put the brief, page files and screenshots in a scratchpad folder and run it there. Leave `--model` off: Sam's default is a Gemini model, and the model list also offers Claude models.
- **The `gemini` command does not work** on Sam's account ("no longer supported... migrate to Antigravity").
- **Sam also runs an interactive Antigravity session in this repo** that edits web/ files while I work (seen 2026-11-30: home.html, style.css, landing.js changing minute to minute). Check file times before reviewing, review a frozen copy, and do not edit the same files while it is working. This is the same hazard as [[concurrent-sessions-share-index]].
- **To have it edit the repo:** run it from the repo with `--mode accept-edits` (Sam asked for this on 2026-11-30: "Speak to AGY and paste that info, then review... otherwise iterate with him"). Headless mode refuses every shell command, and a turn that tries one ends with no output and no edits: tell it to use only its file viewing and editing tools, and run the tests and anything needing a terminal myself. Do not use `--dangerously-skip-permissions`.
- **It edits from what is in its conversation.** Given an old copy of a file in the brief folder, it put an old value back (a picture's height). Tell it to re-read each file before editing, and read its whole diff for things that are not on the list.
- The loop that worked: brief file in the scratchpad, `agy -p "$(cat brief)"` in the background, then diff, tests and measurements, then a numbered review sent back to the same `--conversation`. Two edit rounds took about ten minutes.
- Its facts need checking like anyone's: in the first exchange it found a real undefined function and a missing picture, and also invented a "click auto-calibrate" step and misread a UK date.

Related: [[ui-genuine-not-ai]], [[screenshots-recipe]].

## pi-dropped

---
name: pi-dropped
description: "Raspberry Pi is out of scope (Sam, 2026-11-25): wording removed from app, site and docs; the home machine is 'the computer'"
metadata:
  type: project
---

On 2026-11-25 Sam said the Pi is out of scope ("i dont have one and will probs not bother now") and asked to remove anything about it. He chose "words and docs": commit fe17dbd. In the app, the machine is `machine()`/`Machine()` in web/app.js: "the computer" at home, "the server" when hosted. The Linux code path (running from the code, dartssam.service, V4L2) is kept, because the hosted server and the Linux desktop app use it.

**How to apply:** don't suggest a Pi or write "the Pi" in new text or code comments. Left as they were: the old release note about the Raspberry Pi voice in release.json and web/releases.html (history), and docs/superpowers specs and plans. tools/build_trial_form.gs was edited, but the live Google Form only changes if Sam runs that script again.

## lean-process-preferred

---
name: lean-process-preferred
description: "Sam found the full subagent-per-task build with review and fix rounds far too slow (tournament mode, 2026-11-25); keep builds lean and get him a copy to try early"
metadata:
  node_type: memory
  type: feedback
  originSessionId: 86616203-d469-4d99-aa6c-3cefa58ed480
  modified: 2026-11-25T15:01:54.416Z
---

On the tournament build (2026-11-24/25) I ran the full subagent-driven process: an agent per task, a multi-lens review and fix rounds after each, then a four-reviewer final check and two more fix rounds. It took about a day on the clock, with two stops for the 5-hour usage limit. Sam asked for an ETA six times, then "why is it taking so incredibly long?" and "this is crazy, what is happening?", and when offered the choice picked "let the fixes commit, skip further checking".

**Why:** each agent starts cold and plays whole games in a headless browser, so every step costs 30 to 80 minutes, and only one can edit main at a time. Meanwhile the one critical bug was found by Sam himself within minutes of trying it by hand.

**How to apply (my reading of it, not his words):** for features in this repo, default to building directly or with few agents, one review at the end at most, and give Sam a running copy on throwaway data as soon as something works, rather than after the reviews. If a heavier process seems warranted, say up front roughly how many hours it will take and let him choose. See [[tournament-mode]] and [[screenshots-recipe]] (how to start a throwaway copy).

## phone-camera-scoring

---
name: phone-camera-scoring
description: "Phone-camera auto-scoring (Beta) in the browser — built and committed on main 2026-11-21, not yet tried on a real phone or deployed"
metadata:
  node_type: memory
  type: project
  originSessionId: 0a4a6094-4a7c-4c42-8d1f-12764da9b7f7
  modified: 2026-11-21T22:59:04.047Z
---

Sam wants auto-scoring from one phone camera with no third-party app and no computer (hosted site, https). It must be labelled **Beta** wherever it is turned on or shown (Sam asked 2026-11-21).

Built on main 2026-11-21 (commits e7b05ba … 0e522c3). Spec: docs/superpowers/specs/2026-11-21-phone-camera-scoring-design.md; plan: docs/superpowers/plans/2026-11-21-phone-camera-scoring.md. Pyodide 314.0.7 runs server/ vision in a worker (web/vision-worker.js); web/phoneui.js is the sheet; web/ask.js asks "Which bed?" under 80%; reports go to POST /api/phone/reports/{id}.

**Why:** USB webcams + desktop app are too much setup for most players; Sam accepts the phone won't be perfect ("we can try") and will report problems after trying it.

**How to apply:** Still open when this was written:
- Not tried on a real phone. The iPhone hidden-video behaviour wasn't verified.
- The server needs `python3 tools/fetch_pyodide.py` on deploy (docs/hosting.md). Without it the app doesn't offer the phone camera.
- The odds spread (6 mm / 2.5 mm) makes trebles and doubles nearly always ask. Tune it from the "asked" notes.
- Deferred minors are listed in the final summary of that session.

**2026-11-21, later:** it is deployed and Sam tried it on his real phone and board (report 2026-11-21_22-45-48: no dart counted). Cause: the phone shifts on its stand (2–10 px per dart; 18 px when the first picture was taken, my guess a finger on the screen), so the whole board read as changed. Fix written, not committed or deployed when noted: tracker `steady` mode lines each still picture up with the calibration's own picture (kept in the calibration as `anchor`) and compares only the board; old saved calibrations are dropped so the board is found again once. To look at a hosted report, Sam downloads the folder from /admin/reports (I can't sign in); feed its frames through `tracker.Tracker` by hand, as `server.replay` does not replay the tracker.

Sam thinks of "testing" as trying it in the app, so say clearly when something is only a doc. See [[concurrent-sessions-share-index]].

**2026-11-24:** a player (Riley) had poor accuracy: board in near-dark (brightness ~80 vs Sam's ~195), darts left in the board while calibrating. Added a setup check after Find the board (1ec32a7, not deployed when noted): phonevision.checks() → "dark" (<110), "small" (<0.45 px/mm), "steep" (>65°); sheet offers Find again / Use it anyway; trial note `phone-check`. Limits are from one dark screenshot and Sam's webcams, so tune them from real reports.

## achievements

---
name: achievements
description: Achievements (badges, slip, Stats tab, board picture) built on main 2026-11-22 from Sam's decisions of 2026-11-21; what has not been tried on real hardware yet
metadata:
  type: project
---

Achievements were specced, prototyped and built on main on 2026-11-21/22 (spec and plan in docs/superpowers, code in web/achievements.js, server/photos.py). Sam's decisions: called "Achievements"; typed and tapped scores count like camera ones; Bed and breakfast and Madhouse stay hidden until earned; an achievement goes when its game goes (they are worked out from the games, never stored); the board picture is on from the start at home and asked for once on the hosted site and with a phone's own camera.

**Not yet tried when this was written:** a real camera's picture (tested only with a still image standing in for the camera), a phone scoring with its own camera, the ask-once question on the hosted site, the slip in TV view, and speed with a history of thousands of games. Nothing was pushed or deployed by me.

**How to apply:** if Sam reports something odd with achievements, check those untested paths first. Related: [[phone-camera-scoring]], [[ui-genuine-not-ai]], [[concurrent-sessions-share-index]].

## app-js-split

---
name: app-js-split
description: "web/app.js split into web/screens/*.js, merged into main 2026-11-22 (ec460a1; app.js 3,370 -> 806 lines, 15 screen modules); conventions, how it was checked, and the one difference seen"
metadata:
  node_type: memory
  type: project
  originSessionId: c092d4ab-d478-415e-af8f-f2e238f6100a
  modified: 2026-11-22T09:32:55.611Z
---

Sam asked on 2026-11-22 (twice, two sessions) for web/app.js to be broken down without changing how the game behaves. Finished on branch `split-app-js-rest` (rebased onto main 07dcf25, 20 commits, one per module; a fast-forward of main at the time). It replaced the earlier half-done branch `split-app-js` (5 screens). Sam approved; main was fast-forwarded to it on 2026-11-22 (ec460a1) and the tests passed there. Sam pushed it to origin the same day. The old `split-app-js` branch and its worktree were deleted at Sam's request (it was at 1a91a30; nothing in it was missing from main).

Modules: home, start (who throws first, the bull-off, startMatch), game, earned (achievements during a game), report, stats, achievements, cameras, settings, playerspanel, accountpanel, sharing, release (update offer + About), landing, welcome. app.js keeps the shared state, sync, routing, nav, the one click handler, startup.

Conventions (also in docs/architecture.md):
- A screen imports from '../app.js' and other screens (cycles fine: nothing used while a module loads, except function declarations; icon() was made one for that reason).
- State the click handler writes is a property of an exported object: menu, statsView, settingsView, roster, numPad, gameBoard, welcomeForm, camScreen, pairing, landing, acct, sharing, achTab. History entries still use the old keys (statsFor, settingsTab...).
- app.js lets a screen writes go through setters: setScreen, setMatch, setTotals, setDarts, setCameraCount.

**Why:** smaller files, and fewer collisions between parallel sessions ([[concurrent-sessions-share-index]]).

**How to apply:** moves were made by an AST script (acorn + eslint-scope) and checked statically, then by 18 click-through scenarios run against main and the branch in headless Chromium (clock fixed, Math.random seeded, page HTML compared each step): home server, hosted site, phone viewport, fake MJPEG cameras. All the same except a race on the hosted site's first signed-out open: the number of failed 401 sync requests before the account check answers. Tools were in session scratchpads (gone after cleanup). The click handler is still one big dispatcher in app.js; splitting it per screen would be the next step.

## boards

---
name: boards
description: "Several boards per household built on main 2026-11-22 (one on the wall, each game on one, Stats by board); Sam swaps boards over time; still to try on the real Pi/hosted data"
metadata:
  node_type: memory
  type: project
  originSessionId: 62f01f6a-caff-4277-8bd7-2c53917f7127
  modified: 2026-11-22T23:18:27.525Z
---

Built and merged to main on 2026-11-22 (f517493). Spec: docs/superpowers/specs/2026-11-22-boards-design.md.

Sam's reason: he **swaps boards over time** and wants to see whether a new board changed his figures, alongside his darts. He picked "each game records its board" over working the board out from dates. He also asked for boards and darts to sit in one Settings section (now "Players, darts and boards").

Decisions worth knowing:
- Boards belong to the household, not a player. One is on the wall, and a game takes it when it starts. The server falls back to the wall board when a game has no board, or one it doesn't know, so older cached apps still label their games.
- The first start of an old database makes the first board from `settings.board` and puts every saved game on it. Every new database gets "Board 1".
- "Played on it before a date" was built because Sam said "do it all" (it covers games he played on an older board).
- Up/down are sent only when they changed on that device, so a stale device can't undo a swap.
- Built before Christmas 2026 at Sam's word ("do it all now"), despite the suggestion to wait until after the store release ([[app-store-release-plan]]).

Not yet done: tried on the real Pi or the hosted site's real accounts (the migration runs on their first start after deploy). Release line is in release.json "unreleased" ([[release-notes-upkeep]]). The review was a self-review, not a fresh reviewer.

## google-analytics

---
name: google-analytics
description: "Google Analytics on the hosted site (commit ef48f2b, 2026-11-22): consent bar first, Sam's IP skipped server-side; what Sam chose and what is unconfirmed"
metadata:
  node_type: memory
  type: project
  originSessionId: e4678845-8d26-4652-a9ec-577e58aa1ef8
  modified: 2026-11-22T23:47:28.099Z
---

On 2026-11-22 Sam asked for Google Analytics on the app and home page, excluding his own IPs. He chose: GA with a cookie banner (Allow / No thanks, Google's script only fetched after Allow), and his IPs skipped by the server (pages sent to `"analytics_skip_ips"` carry neither GA nor Cloudflare's counter). Built in ef48f2b and pushed; setup steps in docs/hosting.md ("Google Analytics").

GA stream is `darts-sam` for https://dartssam.co.uk, ID starts `G-DL7X`. Sam's home IPv4 was 94.3.241.189 on 2026-11-22 (no IPv6; the site has no AAAA records, so only IPv4 matters). The privacy page promises 2-month GA retention and says the app sends only the kind of screen.

**Live 2026-11-22:** Sam added the keys and deployed; I confirmed the site runs ef48f2b and sends no counters to 94.3.241.189. Sam said "Done" to switching off "Page changes based on browser history events". Not yet confirmed: that the bar shows and Realtime counts a visit from another address (phone on mobile data).

**Why:** He wants to see what users view most, without his own visits.

**How to apply:** new app screens are counted through `counted()` in web/app.js; never send names/ids. Related: [[hosted-trial-go-live]], [[ui-genuine-not-ai]].

## search-engines

---
name: search-engines
description: "SEO for dartssam.co.uk built 2026-11-23 (server/seo.py, home.html, compare.html, autoscoring.html, docs/search.md); Sam's goal is to rank for \"darts autoscorer\" against Autodarts and DartCounter; what is deployed/untried and the deferred minors"
metadata:
  node_type: memory
  type: project
  originSessionId: 354e562d-0545-4931-a01f-4584ffd073a8
  modified: 2026-11-23T08:25:16.094Z
---

Sam asked 2026-11-23 for SEO so Darts S.A.M "appears when someone puts in Darts AutoScorer in Google" and to "lead this and combat Dart Counter & AutoDarts". Built and pushed that day (commits f17de92, swept up by another session under a wrong title, and 6225275).

- At the home address `/` is now static `web/home.html` (a copy of renderLanding's welcome: change one, change the other). The app address gets `X-Robots-Tag: noindex`. Canonical, og: and JSON-LD come from the server (seo.py), with the address taken from settings.
- `compare.html`: facts about the rivals checked 2026-11-23 from their own sites. Autodarts has **Lens** (phone-camera autoscoring, free for 5 matches a month; Plus costs £5.99 a month). DartCounter has no camera scoring of its own (Target Omni partner). Re-check before changing any claim.
- JSON-LD won't give a "Free" rich result without ratings. Never invent ratings.
- Sam's own jobs (Search Console, Bing, store listing text, GitHub topics, r/Darts post) are in docs/search.md. None are done yet as far as I know.
- Not yet deployed or seen live as of 2026-11-23: needs the usual server pull.

**Deferred minors** (the reviewer's):
- `/index.html` at the home address still serves the app shell, with home.html's preview lines
- HEAD requests for robots.txt and sitemap.xml give 404
- old service workers on the home origin are never unregistered
- `#signin` is dropped by `/play`
- an empty description gives an empty og:description

**Why:** the app store launch before Christmas is when people will search. See [[app-store-release-plan]] and [[ui-genuine-not-ai]] (the copy keeps to that voice).

## tournament-mode

---
name: tournament-mode
description: "Knockout tournament mode (3-16 players, people + bots, draw-sheet bracket with winner animation): released in 1.8 on 2026-11-25 (TOURNAMENT_ON_MENU = true, 749df2d); what is unchecked and what is left"
metadata:
  node_type: memory
  type: project
  originSessionId: 86616203-d469-4d99-aa6c-3cefa58ed480
  modified: 2026-11-25T15:01:54.104Z
---

Designed with Sam 2026-11-24 for friends and family at home on one board and one screen, in time for the PDC World Championship on TV ([[app-store-release-plan]]). Spec: docs/superpowers/specs/2026-11-24-tournament-design.md; plan: docs/superpowers/plans/2026-11-24-tournament.md. Approved prototype of the bracket and animation: https://claude.ai/artifact/4gTvdzDhZnZtrkxMNiekUt.

**State on 2026-11-25:** the first release is built on main, commits e9625a5 to cc60625 (7 tasks, then two final fix rounds, 5334c62 and cc60625). Sam pushed main at 50dbfb9 himself and took the Tournament line off the computer menu ("comment out tournament from production"); the fix rounds then put both menu lines (computer and phone) behind one constant, `TOURNAMENT_ON_MENU = false` in web/screens/home.js. Turning the feature on is that one word; the release note line is already in release.json "unreleased". The last two commits were not pushed by me (I never push).

**Checked:** 299 JS tests and the Python tests pass on cc60625; a four-reviewer final check of 50dbfb9 (task review, a browser play-through, whole-build correctness with ordinary games compared against the code before the build, spec coverage) found nothing critical; I played one whole tournament with new bots on cc60625. **Not checked:** the two fix-round commits had no independent review (Sam chose to stop the reviews, see [[lean-process-preferred]]); Safari, Firefox, an iPhone, the real Pi and the hosted site are untried.

**Left for Sam to decide, or for later:** a 16-player bracket on a TV is about 55 px a player against the prototype's 60 (matching it means hiding the app's top line while a bracket is up); on wide screens the buttons sit above the bracket and Past tournaments is a link; a second screen that had the bracket open also gets the ending and calls the win; simulated bot matches count in the admin figures, the welcome tally and sharing; an ordinary game started in the tail of the sync that numbers a just-added player is never sent (older than this build, web/screens/start.js `startMatch`). Second release: Withdraw/walkover, and merging results when two screens change the same tournament. The full parked list is the end of .superpowers/sdd/2026-11-24-tournament/progress.md (git-ignored; with parked-so-far.json and the reviewers' findings files).

**Why:** DartCounter users ask for tournaments; a household will want "our own Worlds" over Christmas.

**How to apply:** before turning it on, look at the bracket on a real TV and a real phone, then flip the constant. A bug Sam found by hand in ten minutes (new bots losing their numbers during "Simulating…", fixed in f2c1790) had got past every test and review up to then: hand-testing early is worth more here than another review round.


**2026-11-25, later: released.** Sam asked "Release Tournament - v1.8": TOURNAMENT_ON_MENU turned on and version 1.8 pushed (749df2d), together with the phone-camera accuracy work. The menu tests now load home.js?tournament-off-menu / ?tournament-on-menu copies (tests/tourscreen/hooks.mjs). The real-TV/phone look advised above was not done before release.


**2026-11-25, later still: forfeit.** Sam asked that quitting a tournament match means giving it up (3b8943e): the quit question has a "<name> gives up" button per person (bots never give up), the other goes through with the round's full legs and the quitter keeps the legs they had won (my reading of Sam's "highest score possible"), slot how = 'forfeit', tagged on the bracket. The old "play it again" path (dropMatch) is only reached now if no one is named. Tried headless (Mum v Bot 5); a two-person quit was only checked by the tests.
Released as 1.8.1 (5adb01a, release.json + web/releases.html, the same two files as any notes-only release); `python -m tests` all passed. Bare `pytest` errors on fixtures and cv2: use `python -m tests`.

## accuracy-test

---
name: accuracy-test
description: "Admin accuracy test screen (#/accuracy), built 2026-11-25 (2a113fe): darts pushed in by hand, marked right/wrong, tallied by tag; not yet tried with real cameras"
metadata:
  type: project
---

Sam wanted an admin-only area to measure how accurate camera scoring is in situations he can't throw on purpose, such as tight groups. Built as web/screens/accuracy.js at `#/accuracy`. On the hosted site it is for admin accounts only, linked from Settings → Account. The desktop app has no accounts, so there the address is the only way in.

It listens to the same dart, takeout and removed events a game uses, so there is no separate "count" code path. I explained to Sam that the scorer compares before and after each dart, so one press to count a whole board of darts isn't possible. Tags: Normal, Tight group, On a wire, Hidden by a dart, Bull. A Wrong saves a problem report: POST /api/reports then PATCH with the true score, or phone.report() for the phone camera. Results are kept in the browser's store under 'accuracy', so they stay on that one device.

**Still open:** tried only with /api/simulate on a throwaway server. Not yet used with real USB cameras or the phone camera (Beta). Possible next steps if Sam asks: export the results, or count a dart that is "Right but the game would have asked".

## match-stats

---
name: match-stats
description: "Post-match summary (Match stats) asked for by Sam 2026-11-25; built uncommitted in the working tree, shown in the board's place once a game is won"
metadata:
  node_type: memory
  type: project
  originSessionId: e7c9f0f9-6466-40dc-b9a9-76c161c68fb9
  modified: 2026-11-25T20:33:02.294Z
---

Sam asked 2026-11-25 for a post-match summary: average per leg, trebles, etc. Built that day: `matchSummary(m)` in web/stats.js (pure, takes the history/matchSheet shape), `summaryHtml(m)` in web/screens/stats.js, which also now heads every scoresheet in place of the old per-player tiles. On the game screen the stats replace the board once the game is won; "Show the board" toggles back (`gameBoard.boardBack`). Seen headless in Classic and League Scoresheet, desk and phone; not tried on the real TV.

Choices I made that Sam may want changed: opens by itself at game end (not behind a button); best figure per line in gold only when 2+ players have one and no tie; darts thrown never marked best.

Related: [[lean-process-preferred]], [[release-notes-upkeep]].

## desktop-self-update

---
name: desktop-self-update
description: "Desktop app installs updates by itself (412c482, 2026-11-26, not pushed or released); Sam chose both \"next start\" and \"restart between games\"; untried on real Windows/Mac builds"
metadata:
  node_type: memory
  type: project
  originSessionId: 834bb5da-3ce8-4185-aa07-ac52fdcf2913
  modified: 2026-11-26T08:31:23.980Z
---

Sam asked on 2026-11-26 for desktop updates that install themselves without him restarting by hand. He picked both options: always install quietly so the new version starts next time, plus a "Restart for updates between games" switch under Settings › About (off by default). Committed on main as 412c482. Not pushed, not released (the release note is in release.json "unreleased").

How it works: server/release.py replace(). On Windows the running .exe is renamed to DartsSAM.old.exe. On Mac the .dmg is opened out of sight and the .app copied over the old one, with the old one kept as .<name>.app.old. tidy() removes the old copy at the next start.

**Why:** an app that is running can't swap its own code, so one close-and-reopen is always needed. This makes that happen automatically.

**How to apply:**
- Tested so far: unit tests, and the Mac swap on a real .dmg with a throwaway .app. Never run as a built PyInstaller app on real Windows or Mac.
- Things to watch: on Windows, renaming the running onefile .exe; on Mac, whether the camera permission gets asked again (the app is only ad-hoc signed); and the new window reopening after a restart.
- Apps on versions before this release update the old way once. See [[release-notes-upkeep]].
