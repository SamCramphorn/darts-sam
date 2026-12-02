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
