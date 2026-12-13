# Phase history

Built by `tools/phaseend_index.py history` from the PhaseEnds and rebuilt at each close; never edited by hand. Each phase's PhaseEnd holds the rest.

## Phases

- 2.1 | 2026-12-12 | Camera trust: tune the knock check, line cameras up at takeout, one game per board | Phase 2.1 (camera trust): T1 confirmed the five review fixes on main.
- 2.2 | 2026-12-13 | Shell polish: finish the review's theme, phone, help and low findings in five themes | Phase 2.2 (Shell polish), closed on Sam's yes after his try-out on server-sam:8001 ("looks v good", marked passed; no per-item answers, so H3, R166 and R169 were not confirmed one by one).

## This generation's recaps (2, newest first)

### 2.2: Shell polish: finish the review's theme, phone, help and low findings in five themes (2026-12-13)

Phase 2.2 (Shell polish), closed on Sam's yes after his try-out on server-sam:8001 ("looks v good", marked passed; no per-item answers, so H3, R166 and R169 were not confirmed one by one). Done: the shell takes each theme's colours in all five themes; phone buttons at least 44 px, View and Quit pinned, a fixed slot for the checkout hint; Cameras page scrolls on phone; Cameras button and Back to game inside a live game; Help and What's new on About; bull-off distances; one dialog style; 404 page, gzip, landmarks; install bar leaves Start clear; game-screen contrast; Sam's Facebook, Chromecast and Android copy answers. The T13 screen check found 24 of 29 review items fixed and five not (H4, M8, M9, L2, L22); T18 to T21 fixed them. Left open: some small text still under 4.5:1 (list in T18); three-player phone game buttons below the fold; number pad bottom row below the fold at 375x667; "Unlimit" at 1024x768 touch; career and earned lines at game end move buttons; arcade full-screen has no View or Quit; in-game buttons 37-40 px on iPad 768 in four themes; phone reconnect and disconnect/pair from a live game not driven in a browser; screen reader not tried; new de, it, ja and nl strings unreviewed; tests/test_boards.py:115 flaky (suspect board ordering at server/db.py:419, unproven). Nothing pushed or deployed. Release 2.4 not cut.

### 2.1: Camera trust: tune the knock check, line cameras up at takeout, one game per board (2026-12-12)

Phase 2.1 (camera trust): T1 confirmed the five review fixes on main. T2 camera chip with a status sheet. T3 start-up calibration once on the home server. T4 one board owner per account, with a take-over question. T5 replay-checked per-camera accuracy. T6 takeout line-up for a knocked camera. T7 rig session not run (Sam's knock tests never happened). T8 tuning superseded, thresholds unchanged at 1% shift or 0.5 degrees. T10 ops checklist closed with Meta Live, fetch_apps and Cast items deferred. T11 cleanup. T12 knock alert sound and red pulse. T13 knock hold: held camera darts shown greyed with Count and Remove, released when the camera reads still or is lined up; checked on synthetic frames only. Sam closed the phase on my recommendation. Carried forward and still open: no real-knock check exists (R198, R199): Sam's two knock tests on the rig, then tuning (CAM-01) and a check of the T13 hold on real frames; also the chip, start-up calibration, second-device question, takeout line-up and alert were only tried against fake cameras or unit tests. Not pushed. Release 2.4 is not cut (R221). The site redesign (stages 1 to 4 committed, stage 5 app shell running, stage 6 review pass to follow) runs alongside, and Sam reviews it once at the end.
