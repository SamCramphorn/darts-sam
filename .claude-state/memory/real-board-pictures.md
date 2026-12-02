---
name: real-board-pictures
description: "The camera pictures in data/reports dated 2026-11-16 are of Sam's own board; one frame (2026-11-19) and one Cameras-screen screenshot (2026-11-23) approved for the public site — ask before publishing any other"
metadata:
  node_type: memory
  type: project
  originSessionId: 16a0900e-de05-444e-8698-033d804057f3
  modified: 2026-11-19T21:44:11.678Z
---

On 2026-11-19 Sam confirmed that the ten problem reports in `data/reports/` dated 2026-11-16 (Unicorn Eclipse Pro board, red surround, three cameras on a light ring) are pictures of Sam's own board, and approved putting one in the public repo: `docs/img/calibration/real.jpg` (from `2026-11-16_12-54-34/frame-01.png`, camera 0). `real-found.jpg` and `real-unrolled.jpg` are made from it by `tools/calib_figures.py`, and `tests/test_calib.py` runs on it.

**Why:** `data/` is gitignored, and reports can also come from other people's cameras (the admin pages' "Download everything" zip unpacks into the same folder), so whose pictures they are can't be told from the files.

**How to apply:** those ten reports are fine to use for local testing of the camera code. That approval covered that one picture only: ask before publishing any other frame, and never assume a newer report folder is Sam's. Related: [[hosted-trial-go-live]].

**2026-11-20:** `web/shots/camera.webp` is that same approved picture (`docs/img/calibration/real-found.jpg` re-saved as WebP). I put it on the site's welcome page ("Scoring by camera") while Sam was asleep, uncommitted, and flagged it for Sam's say-so: it shows the board's Unicorn and PDC markings, and the home page is a more public place than the README. If Sam says no, take the `<figure>` out of `renderLanding` in web/app.js and delete the file.

**2026-11-23:** Sam gave a screenshot of the app's two cameras side by side (same Unicorn Eclipse Pro board, green 20 right on both) and asked for it on the home page, in place of an earlier Cameras-screen shot whose camera 1 had its 20 turned round. Cropped of the app's header, it is `web/shots/cameras.webp` (1600x468), full width in "Scoring by camera" on `web/home.html` and the welcome page in `web/screens/landing.js`. `camera.webp` stays on `web/autoscoring.html`.
