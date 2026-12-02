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
