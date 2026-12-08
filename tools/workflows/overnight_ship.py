"""Stage 2: Darts S.A.M Autonomous Overnight Ship Workflow.

Picks the next unblocked `Autonomy: safe` vertical slice from ROADMAP.md and runs
a bounded 4-role pipeline:
  1. Planner <-> Architect/UX Critic (max 2 refinement rounds)
  2. Builder (implements + tests on `overnight/YYYY-MM-DD`)
  3. Reviewer & Shipper (diff review + full test gate + up to 2 fix rounds + local commit)
  4. Morning recap written to `phase-ends/current/overnight-YYYY-MM-DD.md`

Guardrails:
  - Never runs `git push` or touches live server / DNS / credentials.
  - Refuses to start if tracked files have uncommitted changes.
  - Every shipped slice must pass `.venv/bin/python -m tests`.
  - Commits land on `overnight/YYYY-MM-DD` via `bash tools/commit_task.sh`.

Optional `args` dict:
  - max_slices (int, default 1): max roadmap slices to attempt in one run.
  - slice_id (str, optional): force a specific slice ID (e.g. "ONL-01").
  - branch (str, optional): target git branch (default "overnight/YYYY-MM-DD").
  - dry_run (bool, default False): plan & critique only, do not edit code.
"""

from datetime import datetime, timezone
from pathlib import Path
import subprocess

PERSONAS_DIR = Path("tools/workflows/personas")


def load_persona(name: str) -> str:
    return (PERSONAS_DIR / f"{name}.md").read_text(encoding="utf-8")


def git(*cmd: str) -> subprocess.CompletedProcess:
    return subprocess.run(
        ["git", *cmd], capture_output=True, text=True, check=False
    )


today = datetime.now(timezone.utc).strftime("%Y-%m-%d")
max_slices = int(args.get("max_slices", 1))
requested_slice = args.get("slice_id")
target_branch = args.get("branch") or f"overnight/{today}"
dry_run = bool(args.get("dry_run", False))

PLAN_SCHEMA = {
    "type": "object",
    "properties": {
        "has_work": {"type": "boolean"},
        "slice_id": {"type": "string"},
        "title": {"type": "string"},
        "plan": {"type": "string"},
        "skip_reason": {"type": "string"},
    },
    "required": ["has_work", "slice_id", "title", "plan", "skip_reason"],
}

CRITIC_SCHEMA = {
    "type": "object",
    "properties": {
        "approved": {"type": "boolean"},
        "feedback": {"type": "string"},
    },
    "required": ["approved", "feedback"],
}

BUILD_SCHEMA = {
    "type": "object",
    "properties": {
        "tests_passed": {"type": "boolean"},
        "changed_files": {"type": "array", "items": {"type": "string"}},
        "summary": {"type": "string"},
        "try_command": {"type": "string"},
    },
    "required": ["tests_passed", "changed_files", "summary", "try_command"],
}

REVIEW_SCHEMA = {
    "type": "object",
    "properties": {
        "approved": {"type": "boolean"},
        "committed": {"type": "boolean"},
        "commit_hash": {"type": "string"},
        "findings": {"type": "string"},
        "morning_recap": {"type": "string"},
    },
    "required": [
        "approved",
        "committed",
        "commit_hash",
        "findings",
        "morning_recap",
    ],
}

phase("Preflight Checks")
if not Path("ROADMAP.md").exists():
    raise RuntimeError("ROADMAP.md not found. Run tools/workflows/council.py first.")

if not dry_run:
    unstaged = git("diff", "--quiet").returncode != 0
    staged = git("diff", "--cached", "--quiet").returncode != 0
    if unstaged or staged:
        raise RuntimeError(
            "Tracked files have uncommitted changes. Commit or stash before running overnight_ship.py."
        )
    # Create or switch to target overnight branch
    exists = git("rev-parse", "--verify", target_branch).returncode == 0
    checkout = (
        git("checkout", target_branch)
        if exists
        else git("checkout", "-b", target_branch)
    )
    if checkout.returncode != 0:
        raise RuntimeError(f"Could not checkout {target_branch}: {checkout.stderr}")
    log(f"Working on branch: {target_branch}")
else:
    log("Dry-run mode enabled: will plan and critique only.")

recap_entries = []

for idx in range(1, max_slices + 1):
    phase(f"Slice {idx}/{max_slices}: Plan & Refine")
    planner = agent(load_persona("planner"), role=f"Planner ({idx})")
    critic = agent(
        load_persona("systems_architect") + "\n\n---\n\n" + load_persona("ux_designer"),
        role=f"Architect & UX Critic ({idx})",
    )

    slice_hint = (
        f"Specifically evaluate and plan slice `{requested_slice}`."
        if requested_slice
        else "Pick the highest-priority `[ ]` slice in `ROADMAP.md` with `Autonomy: safe` whose dependencies are all `[x]`."
    )
    plan_res = await planner(
        f"{slice_hint}\n\nReturn `has_work: false` with `skip_reason` if no eligible slice exists.",
        PLAN_SCHEMA,
    )

    if not plan_res["has_work"]:
        log(f"No eligible slice: {plan_res['skip_reason']}")
        recap_entries.append(f"- **Stopped:** {plan_res['skip_reason']}")
        del planner, critic
        break

    slice_id = plan_res["slice_id"]
    title = plan_res["title"]
    current_plan = plan_res["plan"]
    log(f"Selected {slice_id}: {title}")

    # Max 2 critic refinement rounds
    for r in range(1, 3):
        crit = await critic(
            (
                f"Review this implementation plan for `{slice_id}: {title}` against Darts S.A.M's "
                "architecture (local-first scoring, no OpenCV in host, event-sourced engine.js), "
                "UX/UI craft, and HOW_WE_WORK.md rules (L1-L5). Approve if solid and minimal, "
                "or return concrete revisions.\n\n"
                f"Plan:\n{current_plan}"
            ),
            CRITIC_SCHEMA,
        )
        if crit["approved"]:
            log(f"Critic approved {slice_id} on round {r}.")
            break
        log(f"Critic requested revisions (round {r}); Planner refining...")
        refined = await planner(
            f"Revise your plan to address the Critic's feedback:\n\n{crit['feedback']}",
            PLAN_SCHEMA,
        )
        current_plan = refined["plan"]

    del planner, critic

    if dry_run:
        recap_entries.append(
            f"### {slice_id}: {title} (DRY RUN)\n\n{current_plan}\n"
        )
        break

    phase(f"Slice {idx}/{max_slices}: Build ({slice_id})")
    builder = agent(load_persona("builder"), role=f"Builder ({slice_id})")
    build_res = await builder(
        (
            f"Implement slice `{slice_id}: {title}` strictly following the locked plan below. "
            "Add/update tests and run `.venv/bin/python -m tests` until 100% green. "
            "Do NOT commit or push.\n\n"
            f"Locked Plan:\n{current_plan}"
        ),
        BUILD_SCHEMA,
    )
    log(
        f"Builder finished {slice_id}: tests_passed={build_res['tests_passed']}, "
        f"files={len(build_res['changed_files'])}"
    )

    phase(f"Slice {idx}/{max_slices}: Review & Ship ({slice_id})")
    reviewer = agent(
        load_persona("reviewer_shipper"), role=f"Reviewer & Shipper ({slice_id})"
    )

    shipped = False
    last_review = None
    for fix_round in range(1, 4):
        rev = await reviewer(
            (
                f"Review the implementation of `{slice_id}: {title}` (round {fix_round}).\n"
                f"Builder summary: {build_res['summary']}\n"
                f"Changed files: {build_res['changed_files']}\n"
                f"Suggested try command: {build_res['try_command']}\n\n"
                "Inspect `git diff`, check rules L1-L5, and run `.venv/bin/python -m tests`. "
                "If approved, mark `{slice_id}` as `[x]` in `ROADMAP.md` and commit explicit "
                "changed paths using `bash tools/commit_task.sh` (NEVER push)."
            ),
            REVIEW_SCHEMA,
        )
        last_review = rev
        if rev["approved"] and rev["committed"]:
            shipped = True
            log(f"Shipped {slice_id} at commit {rev['commit_hash']} on {target_branch}.")
            recap_entries.append(
                f"### [x] {slice_id}: {title}\n"
                f"- **Branch:** `{target_branch}` (`{rev['commit_hash']}`)\n"
                f"- **Try it:** `{build_res['try_command']}`\n\n"
                f"{rev['morning_recap']}\n"
            )
            break
        if fix_round == 3:
            log(f"{slice_id} did not pass review after 2 fix rounds; stopping.")
            recap_entries.append(
                f"### [!] {slice_id}: {title} (Needs attention)\n"
                f"Stopped after max review rounds. Uncommitted changes remain on `{target_branch}`.\n\n"
                f"**Reviewer findings:**\n{rev['findings']}\n"
            )
            break
        log(f"Reviewer requested fixes (round {fix_round}); sending back to Builder...")
        build_res = await builder(
            (
                f"Fix every issue reported by the Reviewer below and re-run `.venv/bin/python -m tests` "
                "until green. Do NOT commit or push.\n\n"
                f"Reviewer findings:\n{rev['findings']}"
            ),
            BUILD_SCHEMA,
        )

    del builder, reviewer
    requested_slice = None  # Only applies to first iteration
    if not shipped:
        break

# Write persistent morning recap (gitignored under phase-ends/)
recap_path = Path(f"phase-ends/current/overnight-{today}.md")
recap_path.parent.mkdir(parents=True, exist_ok=True)
report_text = (
    f"# Overnight Run — {today}\n\n"
    f"Branch: `{target_branch}` · Dry run: `{dry_run}`\n\n"
    + "\n---\n\n".join(recap_entries or ["No slices processed."])
    + "\n"
)
recap_path.write_text(report_text, encoding="utf-8")
log(f"Morning recap written to {recap_path}")
print(report_text)
