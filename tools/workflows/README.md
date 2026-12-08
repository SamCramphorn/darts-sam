# Darts S.A.M Agentic Workflows

Persistent multi-agent workflows stored directly in the repo on `server-sam` so any future session or scheduled run can invoke them.

## Layout
- `personas/` — Standing role definitions (edit these to tune how each persona thinks):
  - `competitive_analyst.md` — Researches DartCounter & AutoDarts, finds gaps & USP wins
  - `systems_architect.md` — Local-first online play (`host.py`, `relay.py`, `engine.js`), resilience & load
  - `ux_designer.md` — Clean, fast, camera-first UX/UI in `web/`
  - `product_lead.md` — Synthesizes council rounds into `ROADMAP.md` & specs
  - `planner.md` — Picks next unblocked `Autonomy: safe` slice from `ROADMAP.md`
  - `builder.md` — Implements slice, writes tests, runs `.venv/bin/python -m tests`
  - `reviewer_shipper.md` — Diff review, rules L1–L5 gate, local commit via `tools/commit_task.sh`
- `council.py` — **Stage 1 (Strategy & Spec Council):** Runs the 4 product personas through 2 debate/refinement rounds and writes `ROADMAP.md` + `docs/superpowers/specs/2026-12-07-online-play-and-social-design.md`.
- `overnight_ship.py` — **Stage 2 (Overnight Ship):** Autonomous build/review/commit loop pulling unblocked slices from `ROADMAP.md`.

## How to run in any Antigravity session
- **Refresh roadmap / specs:** Ask Antigravity to run `tools/workflows/council.py` with `run_workflow`.
- **Run 1 slice (recommended first test):** Ask Antigravity to run `tools/workflows/overnight_ship.py` with `Args={"max_slices": 1}` (or `{"dry_run": true}` to preview a plan without touching code).
- **Run overnight automatically:** Use `/schedule` (e.g., nightly at `01:00`) with a prompt instructing the agent to run `tools/workflows/overnight_ship.py` with `Args={"max_slices": 2}`.

## Guardrails
- **Branch-only:** Commits land on `overnight/YYYY-MM-DD`; `main` stays untouched until Sam tries the build and merges.
- **Never pushes / never deploys:** Respects `HOW_WE_WORK.md` — Sam pushes and runs all server/DNS/cloud steps.
- **Hard caps:** Max 2 critic rounds, max 2 review-fix rounds, and mandatory `.venv/bin/python -m tests` green gate.
- **Morning recap:** Written to `phase-ends/current/overnight-YYYY-MM-DD.md` (gitignored, stays on `server-sam`) with a plain-English summary and one command to run and try it locally.
