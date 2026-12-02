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
