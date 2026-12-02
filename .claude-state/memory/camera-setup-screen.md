---
name: camera-setup-screen
description: "Multi-camera work of 2026-11-23 — Windows hub fix (1.7.1), side-by-side Cameras screen, place/size/standby, tap any number; camera numbers aren't stable identities"
metadata:
  node_type: memory
  type: project
  originSessionId: e9befb12-0dbb-4268-b1db-e2e8cd307187
  modified: 2026-11-23T14:49:20.197Z
---

2026-11-23, prompted by a Windows tester with 3 identical webcams on one USB 2 hub and a Target Tor board.

- 1.7 (DirectShow + cap.set) still gave one camera; the tester found DirectShow needs MJPG/size/fps as **open params** → 1.7.1 (06aaf6b, `cameras.open_usb`).
- "Switch off" trapped cameras off while another ran (fixed b28b075). Workaround for old builds: edit `"off"` in `%LOCALAPPDATA%\DartsSAM\config.json` (Mac: `~/Library/Application Support/DartsSAM/`).
- Cameras are named `usb:<index>`; indexes move when cameras are replugged (Sam's Mac: FaceTime moved from 0 to 2, so a board camera ended up switched off). The per-place dropdown (da1760a, config `"order"`) is the by-hand fix; USB-port names (Windows cfgmgr32 / Linux sysfs) were planned but **not built**.
- da1760a also: side-by-side grid, size/fps/standby pickers (standby default 15 min, app pings `/api/cameras/wake` in game/cameras screens), Find the board on all, tap any visible number when the 20 is hidden. Tried on Sam's Mac cameras headlessly; **not yet on Windows or the Pi**.
- Still open: on the tester's Tor board, Find the board once fitted the surround, not the board — needs their picture.

Related: [[screenshots-recipe]], [[release-notes-upkeep]].
