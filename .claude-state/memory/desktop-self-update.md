---
name: desktop-self-update
description: "Desktop app installs updates by itself (412c482, 2026-11-26, not pushed or released); Sam chose both \"next start\" and \"restart between games\"; untried on real Windows/Mac builds"
metadata:
  node_type: memory
  type: project
  originSessionId: 834bb5da-3ce8-4185-aa07-ac52fdcf2913
  modified: 2026-11-26T08:31:23.980Z
---

Sam asked on 2026-11-26 for desktop updates that install themselves without him restarting by hand. He picked both options: always install quietly so the new version starts next time, plus a "Restart for updates between games" switch under Settings › About (off by default). Committed on main as 412c482. Not pushed, not released (the release note is in release.json "unreleased").

How it works: server/release.py replace(). On Windows the running .exe is renamed to DartsSAM.old.exe. On Mac the .dmg is opened out of sight and the .app copied over the old one, with the old one kept as .<name>.app.old. tidy() removes the old copy at the next start.

**Why:** an app that is running can't swap its own code, so one close-and-reopen is always needed. This makes that happen automatically.

**How to apply:**
- Tested so far: unit tests, and the Mac swap on a real .dmg with a throwaway .app. Never run as a built PyInstaller app on real Windows or Mac.
- Things to watch: on Windows, renaming the running onefile .exe; on Mac, whether the camera permission gets asked again (the app is only ad-hoc signed); and the new window reopening after a restart.
- Apps on versions before this release update the old way once. See [[release-notes-upkeep]].
