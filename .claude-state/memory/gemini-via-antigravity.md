---
name: gemini-via-antigravity
description: "How to put questions to Gemini from this machine (the agy command, read-only), and that Sam runs an Antigravity session editing this repo at the same time"
metadata:
  node_type: memory
  type: reference
  originSessionId: ed9281f1-6563-4aa0-9138-ab7131355226
  modified: 2026-11-30T19:50:32.910Z
---

Sam asked on 2026-11-30 for Claude and Gemini to "talk to each other and work together" on the site and app's look.

- **The channel that works:** `agy` (Antigravity CLI, /opt/homebrew/bin/agy). `agy --mode plan --output-format json -p "..."` runs one read-only turn and returns a `conversation_id`; `--conversation <id>` continues it. It reads files in the folder it is run from, so put the brief, page files and screenshots in a scratchpad folder and run it there. Leave `--model` off: Sam's default is a Gemini model, and the model list also offers Claude models.
- **The `gemini` command does not work** on Sam's account ("no longer supported... migrate to Antigravity").
- **Sam also runs an interactive Antigravity session in this repo** that edits web/ files while I work (seen 2026-11-30: home.html, style.css, landing.js changing minute to minute). Check file times before reviewing, review a frozen copy, and do not edit the same files while it is working. This is the same hazard as [[concurrent-sessions-share-index]].
- **To have it edit the repo:** run it from the repo with `--mode accept-edits` (Sam asked for this on 2026-11-30: "Speak to AGY and paste that info, then review... otherwise iterate with him"). Headless mode refuses every shell command, and a turn that tries one ends with no output and no edits: tell it to use only its file viewing and editing tools, and run the tests and anything needing a terminal myself. Do not use `--dangerously-skip-permissions`.
- **It edits from what is in its conversation.** Given an old copy of a file in the brief folder, it put an old value back (a picture's height). Tell it to re-read each file before editing, and read its whole diff for things that are not on the list.
- The loop that worked: brief file in the scratchpad, `agy -p "$(cat brief)"` in the background, then diff, tests and measurements, then a numbered review sent back to the same `--conversation`. Two edit rounds took about ten minutes.
- Its facts need checking like anyone's: in the first exchange it found a real undefined function and a missing picture, and also invented a "click auto-calibrate" step and misread a UK date.

Related: [[ui-genuine-not-ai]], [[screenshots-recipe]].
