# How we work — darts-sam

<!-- The card: standing facts for every agent. Never appended to; the cap is
     card.max_chars in .claude/pa.json (default 10000) on the project's own lines (PA3's lines don't count).
     Each role prints its slice with `tools/card.py slice <role>`.
     Written at install (interview) and edited in the same task as whatever changed it (H7). -->

## Project <!-- roles: claude expert coder planner review auditor curator -->
darts-sam — Darts S.A.M: a free, open-source (AGPL-3.0) darts scoreboard that scores by itself with cameras;
desktop app (Mac/Windows/Linux), hosted web app `app.dartssam.co.uk`, Android app on Play (TWA).
Constitution `PROJECT_CONTEXT.md`; roadmap `GENERATION_PLAN.md`;
rules `rules/INDEX.md`; techniques `cookbook/INDEX.md`; ops detail `docs/ops/INDEX.md`.

## Developer <!-- roles: claude planner review auditor curator -->
Who: Sam Cramphorn. Experience: advanced. Domain: home darts player building his own autoscorer.
Preferences: recommendations, not questions. Plain-English recaps at phase end. A notification
whenever anything waits on them. Autonomy: full inside an approved plan; stop only at the two gates. Notification channel: toast.
The developer pushes; agents never do. They ratify rules at the next plan approval.
- Lean builds (2026-11-25): review rounds per task felt far too slow; few agents, one review at most, a running
  copy on throwaway data to try early. A heavier process: say the hours up front and let him choose.
- Sam runs every server, DNS and cloud-console step himself (his org policy forbids Claude deploying): exact
  commands and expected output, one short block at a time; `sudo -i` first in the GCP browser SSH. `docs/ops/`
- "Testing" to Sam means trying it in the app: say plainly when something is only a doc or only unit-tested.
- Never ask him to paste credentials or codes into the chat.

## Tools <!-- roles: expert coder planner review auditor curator -->
PY = /opt/homebrew/opt/python@3.14/bin/python3.14

| Name | Command | Purpose |
|---|---|---|
| launch | `PY tools/launch.py --state-json` | the state detector: the mod's read-only report; never typed by the developer |
| plan_edit | `PY tools/plan_edit.py` | the only writer of `PHASE_PLAN.md` (status, Changes, add/reopen) |
| status | `PY tools/status.py` | `.run/status.json` for the statusline; INBOX consume; waiting flags |
| task_log | `PY tools/task_log.py` | lint and finish a task summary |
| research_add | `PY tools/research_add.py` | allocate a report id, write the index line |
| rules_add | `PY tools/rules_add.py` | add, supersede, promote, retire a rule |
| skill_add | `PY tools/skill_add.py` | turn a `workflow:` gotcha into `.claude/skills/<name>/SKILL.md` |
| cookbook_add | `bash tools/cookbook_add.sh` | add a cookbook entry and its index line |
| phaseend_index | `PY tools/phaseend_index.py` | assemble and archive a PhaseEnd; `history` rebuilds `docs/PHASE_HISTORY.md` |
| genend_index | `PY tools/genend_index.py` | assemble a GenerationEnd |
| commit_task | `bash tools/commit_task.sh` | the only commit path; explicit paths, no trailers, never pushes |
| run | `bash tools/run.sh` | any command that may print >40 lines |
| curate | `PY tools/curate.py` | `memory --route\|--reindex`, `rules --reseed\|--demote`, `cookbook --demote`, `claude-md\|card --refresh`, `living-docs --entry`, `how-we-work --retire`; `--dry-run` first |
| agy | `agy --mode plan --output-format json -p "..."` | ask Gemini (Antigravity CLI), read-only; `gemini` is retired; C0005 |
| replay | `.venv/bin/python -m server.replay` | re-run a problem report's live decisions exactly; C0004 |

## Skills <!-- roles: expert planner -->
<!-- one line per captured workflow; the SKILL.md is the canonical text -->
- (none yet)

## Paths <!-- roles: claude expert coder planner review auditor curator -->
- Oracles (the ground truth X3 names): problem reports replayed by `server.replay`: `data/reports/` 2026-11-16
  (Sam's board, L2) and testers' report zips; the developer trying it on real cameras, phone and TV.
- Data: `data/` (gitignored; `data/reports/`), desktop `config.json`; hosted data on the server (`docs/ops/`).
- Generated (never hand-edited, H1): `docs/img/calibration/real-found.jpg`, `real-unrolled.jpg` (`tools/calib_figures.py`).
- Scratch: all of a phase's work in `.run/` goes under `.run/<phase>/` (gitignored; never the system temp), nowhere
  else in `.run/`. It is a temp folder only, never a home for long-term content: what the project needs lives in its
  proper place in the repo, and nothing tracked points into `.run/`. A tool or coder deletes the copies it made
  (tree copies, build output) when done with them; an expert, at its task's end, moves what later tasks, docs or
  tools need to its proper place and deletes leftover copies; the phase's cleanup task checks the rest and the
  close deletes it.
- Tool data: no tool reads a phase's scratch by a fixed path. A tool whose data is missing rebuilds it or stops with
  a message naming the command that rebuilds it; it never skips a check quietly.

## Build / run / test <!-- roles: claude expert coder planner review auditor curator -->
- Build: desktop apps by GitHub Actions (`.github/workflows/`, `DartsSam.spec`); no local build step.
- Run: `.venv/bin/python -m server.app` (home), `python -m server.host` (hosted); `CONTRIBUTING.md`
- Test / the gate: `.venv/bin/python -m tests` (server tests, then the app's `node --test`); green means all pass.
  Bare `pytest` errors on fixtures and cv2. One area: `python -m tests calib vision`.
Long gates go through `tools/run.sh` with a raised timeout, never a poll loop.

## Conventions & house style <!-- roles: claude expert coder planner review auditor curator -->
- A change a player would notice adds one plain-English line to `release.json` "unreleased"; Sam decides
  releases ("release X"); `docs/releasing.md`.
- No Raspberry Pi (out of scope since 2026-11-25): the home machine is "the computer"; the Linux code path stays.
- Phone camera scoring is labelled Beta wherever it is turned on or shown.
- `web/home.html` and `web/screens/landing.js` are the same page twice: change both. Rivals' facts on
  `compare.html` are re-checked on their sites first; never invent ratings.
- Analytics: new screens counted via `counted()` in `web/app.js`; never send names or ids.
<!-- project-specific only; the general house style is in the project-architect skill -->

## Environment <!-- roles: claude expert coder planner review auditor curator -->
- OS / shells: Darwin / bash, pwsh, zsh
- Python: /opt/homebrew/opt/python@3.14/bin/python3.14 (3.14.0)
- Pins: `requirements*.txt`, Node per `package.json` — detail in `docs/ops/INDEX.md`
- Harness gotchas that bite here: other Claude sessions and Sam's Antigravity session edit and commit in this
  folder at the same time (C0002, C0005): check `git status`/`git log -3` before committing.

## Docs map <!-- roles: expert coder planner review auditor curator -->
- `docs/ops/INDEX.md` — setup, env, pins, per-topic ops notes
- `cookbook/INDEX.md` — techniques, grep by tag
- `rules/INDEX.md` — full rule texts
- `phase-ends/TASK_INDEX.md`, `phase-ends/RESEARCH_INDEX.md` — what was done and what was learned
- `docs/research-archive/` — migrated legacy reports
- `docs/retired/` — everything moved out of the load order

## Living docs <!-- roles: claude expert planner curator -->
- `docs/architecture.md`: how the code is laid out (server/, web/screens, hosted vs home); update in the same change as a module move or a new screen
- `CONTRIBUTING.md`: running from the code, the tests, how code is written, adding a game; update when setup, test commands or conventions change
- `docs/releasing.md`: how a version is released and the notes in `release.json`; update when the release steps change
- `docs/hosting.md`: running the hosted site (settings keys, backups, updating, admin pages); update with any `host.json` key or server step
- `docs/setup.md`, `docs/using.md`: the player-facing setup and use guides; update when a screen, setting or setup step a player sees changes
- `docs/detection.md`, `docs/calibration.md`: how a dart is found and how cameras find the board; update with any change to detection or calibration
- `docs/android.md`: the Play app (TWA build, assetlinks, Console answers); update with any Android build or listing change
- `docs/search.md`: SEO and Sam's search-engine jobs; update when the site's SEO or those jobs change
- `docs/roadmap.csv`: candidate features (DartCounter requests) with priority and status; update a row when its feature ships or is dropped
