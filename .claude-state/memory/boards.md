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
