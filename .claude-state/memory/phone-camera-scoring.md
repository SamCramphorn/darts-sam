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
