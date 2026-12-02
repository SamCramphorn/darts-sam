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
