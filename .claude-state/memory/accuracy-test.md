---
name: accuracy-test
description: "Admin accuracy test screen (#/accuracy), built 2026-11-25 (2a113fe): darts pushed in by hand, marked right/wrong, tallied by tag; not yet tried with real cameras"
metadata:
  type: project
---

Sam wanted an admin-only area to measure how accurate camera scoring is in situations he can't throw on purpose, such as tight groups. Built as web/screens/accuracy.js at `#/accuracy`. On the hosted site it is for admin accounts only, linked from Settings → Account. The desktop app has no accounts, so there the address is the only way in.

It listens to the same dart, takeout and removed events a game uses, so there is no separate "count" code path. I explained to Sam that the scorer compares before and after each dart, so one press to count a whole board of darts isn't possible. Tags: Normal, Tight group, On a wire, Hidden by a dart, Bull. A Wrong saves a problem report: POST /api/reports then PATCH with the true score, or phone.report() for the phone camera. Results are kept in the browser's store under 'accuracy', so they stay on that one device.

**Still open:** tried only with /api/simulate on a throwaway server. Not yet used with real USB cameras or the phone camera (Beta). Possible next steps if Sam asks: export the results, or count a dart that is "Right but the game would have asked".
