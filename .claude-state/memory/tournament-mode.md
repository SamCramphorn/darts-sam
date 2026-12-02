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
