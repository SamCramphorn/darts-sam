---
name: bruno-reports-wire-darts
description: "Bruno's 10 problem reports (2026-11-25) — darts within ~2 mm of ring wires land in the wrong bed; replay results for a camera-tip vote fix (not built)"
metadata:
  node_type: memory
  type: project
  originSessionId: 85fade75-3df7-4805-ab7b-c8dd80fadb4f
  modified: 2026-11-25T23:31:29.446Z
---

Bruno (tester, account f13b67fc351e38bc, 3 cameras, Winmau board) sent 10 reports on 2026-11-25. Zips were downloaded to ~/Downloads/2026-11-25_*.zip (about 40 MB each). `python -m server.replay` reproduces every live decision exactly.

His "Miss T20" means "it missed my T20". He usually undoes the wrong dart before pressing Report, so the app's visit in the report lacks it.

Finding: on his setup camera 1's lines are near-vertical, and cameras 2 and 3 are near-horizontal and nearly parallel, so each coordinate is decided by one view. Combined points land 0.3–2 mm on the wrong side of a wire. Camera 1's own tip is often 15–35 mm off (the dart is end-on to it), and camera 2 often loses darts behind other darts.

Fix built and released in 1.8.4 (f656e65, 2026-11-26, detect._wire_vote): when `locate`'s point is within 2 mm of another bed, use the bed that at least 2 camera tips within 10 mm of the point agree on. On Bruno's 26 labelled darts this went from 18 to 22 right. 2 of the 4 gains are only my inference, not his word. It changed nothing in Sam's 26 looks from 16 Nov. A 15 mm limit fixes one more of Bruno's darts but flips Sam's T20 on the inner wire (10-44-17 look 2) to 20.

Not fixable by the vote: 3 of his T20s on the outer wire where 2 of 3 tips also said 20. Those need recalibration or better precision.

**How to apply:** after any detect.py change, replay both sets (Bruno's zips + data/reports) and diff against the previous code. Ask before publishing any of Bruno's pictures (same rule as [[real-board-pictures]]).
