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
