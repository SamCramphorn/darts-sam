---
name: pi-dropped
description: "Raspberry Pi is out of scope (Sam, 2026-11-25): wording removed from app, site and docs; the home machine is 'the computer'"
metadata:
  type: project
---

On 2026-11-25 Sam said the Pi is out of scope ("i dont have one and will probs not bother now") and asked to remove anything about it. He chose "words and docs": commit fe17dbd. In the app, the machine is `machine()`/`Machine()` in web/app.js: "the computer" at home, "the server" when hosted. The Linux code path (running from the code, dartssam.service, V4L2) is kept, because the hosted server and the Linux desktop app use it.

**How to apply:** don't suggest a Pi or write "the Pi" in new text or code comments. Left as they were: the old release note about the Raspberry Pi voice in release.json and web/releases.html (history), and docs/superpowers specs and plans. tools/build_trial_form.gs was edited, but the live Google Form only changes if Sam runs that script again.
