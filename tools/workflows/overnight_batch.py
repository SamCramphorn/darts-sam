"""Stage 2B: Multi-Track Fail-Fast Overnight Batch Workflow + PowerPoint Deck Builder.

Runs multiple independent tracks on separate clean git branches overnight:
  1. Online & Social (`overnight/2026-12-08`, continuing from ONL-01)
  2. Camera Health (`overnight/camera-2026-12-08`, branched from main)
  3. Career Mode (`overnight/career-2026-12-08`, branched from main)
  4. Arcade / Zombie Siege (`overnight/arcade-2026-12-08`, branched from main)

Fail-fast rules:
  - Every slice runs Planner <-> Architect/UX Critic -> Builder -> Reviewer & Shipper.
  - Every shipped slice must pass `.venv/bin/python -m tests` and commit locally via
    `bash tools/commit_task.sh` (never pushes, `main` stays untouched).
  - If a slice fails after 2 review-fix rounds (or errors), tracked dirty changes are
    safely stashed so the repo stays clean, the blocker is logged, and execution
    immediately moves on to the next independent track.
  - After EVERY slice, both `phase-ends/current/overnight-YYYY-MM-DD.md` and
    `phase-ends/current/overnight-review-YYYY-MM-DD.pptx` are updated incrementally.
"""

from datetime import datetime, timezone
import importlib.util
from pathlib import Path
import subprocess

# Load personas and make_deck into memory BEFORE any branch switches
PERSONAS_DIR = Path("tools/workflows/personas")
PERSONAS = {
    p.stem: p.read_text(encoding="utf-8")
    for p in PERSONAS_DIR.glob("*.md")
}

_spec = importlib.util.spec_from_file_location(
    "make_deck", Path("tools/workflows/make_deck.py").resolve()
)
make_deck = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(make_deck)


def git(*cmd: str) -> subprocess.CompletedProcess:
    return subprocess.run(
        ["git", *cmd], capture_output=True, text=True, check=False
    )


today = datetime.now(timezone.utc).strftime("%Y-%m-%d")

DEFAULT_TRACKS = [
    {
        "name": "Online Play & Social",
        "branch": f"overnight/{today}",
        "base": "HEAD",  # already on overnight/2026-12-08 with ONL-01 shipped
        "slices": ["ONL-02", "ONL-03", "ONL-04", "ONL-05", "SOC-01", "SOC-02", "SOC-03"],
        "try_hint": (
            f"git checkout overnight/{today} && "
            ".venv/bin/python -m server.host --port 8010 --data .run/try-online/data "
            "--settings .run/try-online/host.json  # open http://server-sam:8010/?online=1"
        ),
    },
    {
        "name": "Camera Health Diagnostics",
        "branch": f"overnight/camera-{today}",
        "base": "main",
        "slices": ["CAM-02", "CAM-03"],
        "try_hint": (
            f"git checkout overnight/camera-{today} && "
            ".venv/bin/python -m server.app --port 8011  # open http://server-sam:8011/#/cameras"
        ),
    },
    {
        "name": "Career Mode Hardening",
        "branch": f"overnight/career-{today}",
        "base": "main",
        "slices": ["CAR-01"],
        "try_hint": (
            f"git checkout overnight/career-{today} && "
            ".venv/bin/python -m server.app --port 8012  # open http://server-sam:8012/?career=1"
        ),
    },
    {
        "name": "Arcade: Zombie Siege",
        "branch": f"overnight/arcade-{today}",
        "base": "main",
        "slices": ["ZMB-01", "ZMB-02", "ZMB-03"],
        "try_hint": (
            f"git checkout overnight/arcade-{today} && "
            ".venv/bin/python -m server.app --port 8013  # open http://server-sam:8013/?arcade=1"
        ),
    },
]

tracks = args.get("tracks") or DEFAULT_TRACKS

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

# Pre-seed ONL-01 which already shipped cleanly before this batch started
results = [
    {
        "track": "Online Play & Social",
        "branch": f"overnight/{today}",
        "slice_id": "ONL-01",
        "title": "Room Storage, HTTP API & WS Multiplex Hub",
        "status": "shipped",
        "commit": "6d0b2c0",
        "summary": (
            "Added online_matches table in hoststore.py, OpenCV-free rooms.py hub, "
            "/api/rooms/* + /ws room multiplexing in host.py, and live WS tests in tests/test_online.py."
        ),
        "try_command": (
            "mkdir -p .run/try-onl01 && printf '{\"google_client_id\":\"local.apps.googleusercontent.com\",\"dev\":true}\\n' "
            "> .run/try-onl01/host.json && .venv/bin/python -m server.host --port 8010 "
            "--data .run/try-onl01/data --settings .run/try-onl01/host.json"
        ),
    }
]


def write_outputs() -> None:
    """Write incremental Markdown recap + PowerPoint (.pptx) deck to phase-ends/current/."""
    md_path = Path(f"phase-ends/current/overnight-{today}.md")
    pptx_path = Path(f"phase-ends/current/overnight-review-{today}.pptx")
    md_path.parent.mkdir(parents=True, exist_ok=True)

    shipped = [r for r in results if r["status"] == "shipped"]
    failed = [r for r in results if r["status"] != "shipped"]

    # 1. Markdown recap
    lines = [
        f"# Darts S.A.M — Overnight Build Review ({today})",
        "",
        f"**Shipped:** {len(shipped)} slices · **Stopped/Skipped:** {len(failed)} · **Main branch:** untouched",
        f"**PowerPoint deck:** `{pptx_path}`",
        "",
    ]
    by_track: dict[str, list[dict]] = {}
    for r in results:
        by_track.setdefault(r["track"], []).append(r)

    for tname, items in by_track.items():
        branch = items[0]["branch"]
        lines.append(f"## {tname} (`{branch}`)")
        for it in items:
            icon = "[x]" if it["status"] == "shipped" else "[!]"
            commit_s = f" (`{it['commit']}`)" if it.get("commit") else ""
            lines.append(f"### {icon} {it['slice_id']}: {it['title']}{commit_s}")
            lines.append(it["summary"])
            if it.get("try_command"):
                lines.append(f"- **Try it:** `{it['try_command']}`")
            lines.append("")
    md_path.write_text("\n".join(lines) + "\n", encoding="utf-8")

    # 2. PowerPoint (.pptx) deck
    slides = [
        {
            "is_cover": True,
            "title": f"Darts S.A.M — Overnight Review",
            "subtitle": f"{today} · Autonomous Multi-Track Build & Strategy Summary",
            "bullets": [
                f"Shipped overnight: {len(shipped)} vertical slices across {len(by_track)} isolated branches",
                f"Fail-fast blockers / skipped: {len(failed)}",
                "Main branch untouched — zero pushes, zero live infra changes",
                "All shipped slices passed .venv/bin/python -m tests + Reviewer gate",
            ],
        },
        {
            "title": "Key Strategy Decisions (vs. DartCounter & AutoDarts)",
            "subtitle": "Converged by the 4-Persona Council (Analyst, Architect, UX, Product Lead)",
            "bullets": [
                "Private-first Online v1: zero-paywall invite links, inline SVG QR codes & Friends first (Public lobbies deferred to v2 to avoid empty queues/toxicity).",
                "Local-first scoring boundary: cameras (app.py) & phone vision (Pyodide) stay 100% on-device; host.py stays OpenCV-free, relaying ~120B dart events.",
                "Event-sourced resilience: web/engine.js deterministic replay makes flaky-Wi-Fi reconnects and dual-client anti-spoof clean without porting rules to Python.",
                "Objective trust (no 1-star toxicity): server-verified input badges (Multi-Cam / Phone Cam Beta / Manual) + cached host.db completion %, 3DA, and fair DNF rules.",
                "Zero-drama misread fixes: unilateral undo in 5s visithold -> 2-party Correction Request before opponent Dart #1 -> locked after Dart #1.",
                "Added to roadmap: UX-03 Scheduled Online Tournaments (registration, check-in window, auto no-show byes, auto room creation).",
            ],
        },
        {
            "title": "Overnight Scoreboard (By Branch)",
            "subtitle": "Each track isolated on its own branch for easy morning review & merge",
            "bullets": [
                f"{tname} ({items[0]['branch']}): "
                f"{sum(1 for x in items if x['status'] == 'shipped')}/{len(items)} shipped — "
                + ", ".join(
                    f"{x['slice_id']} ({'OK ' + x['commit'] if x['status'] == 'shipped' else 'STOPPED'})"
                    for x in items
                )
                for tname, items in by_track.items()
            ],
        },
    ]

    # One slide per track detailing what was built + how to test it
    for tname, items in by_track.items():
        branch = items[0]["branch"]
        track_bullets = []
        for it in items:
            tag = f"[SHIPPED {it['commit']}]" if it["status"] == "shipped" else "[STOPPED]"
            short = it["summary"].replace("\n", " ").strip()
            if len(short) > 190:
                short = short[:187] + "..."
            track_bullets.append(f"{tag} {it['slice_id']} — {it['title']}: {short}")
        try_cmd = next(
            (t["try_hint"] for t in tracks if t["name"] == tname),
            f"git checkout {branch}",
        )
        slides.append(
            {
                "title": f"Track: {tname}",
                "subtitle": f"Branch: {branch}",
                "bullets": track_bullets,
                "code": try_cmd,
            }
        )

    slides.append(
        {
            "title": "Waiting on You (Needs-Sam & Morning Decisions)",
            "subtitle": "Items intentionally skipped overnight per HOW_WE_WORK.md guardrails",
            "bullets": [
                "CAM-01: Physical camera knock test on server-sam to tune MOVED_FRAC / MOVED_DEG thresholds.",
                "CAR-02 / CAR-04: Re-recorded Career opponent voices & final CAREER_ON_MENU = true flip.",
                "ZMB-04 / ZMB-05: Real-board Zombie Siege playtest & two-step ARCADE_ON_MENU rollout.",
                "ONL-07: Live host deploy & ONLINE_ON_MENU = true flip once you hand-try the overnight branch.",
                "OPS-01: Meta app Live switch, fetch_apps on VM, GA custom dimensions, Google Play prod app.",
                "Review & merge: inspect each overnight/* branch, hand-try locally, then merge what you like into main.",
            ],
            "code": "git branch --list 'overnight/*'\ngit log main..overnight/2026-12-08 --oneline",
        }
    )

    make_deck.build_pptx(slides, pptx_path)
    log(f"Updated recap ({md_path}) and deck ({pptx_path}, {len(slides)} slides).")


def ensure_clean_branch(branch: str, base: str) -> None:
    # Stash any leftover tracked changes before switching
    unstaged = git("diff", "--quiet").returncode != 0
    staged = git("diff", "--cached", "--quiet").returncode != 0
    if unstaged or staged:
        git("stash", "push", "-m", f"overnight-autosave-{today}")

    exists = git("rev-parse", "--verify", branch).returncode == 0
    if exists:
        r = git("checkout", branch)
    else:
        r = git("checkout", "-b", branch, base)
    if r.returncode != 0:
        raise RuntimeError(f"Failed to checkout {branch} from {base}: {r.stderr}")


write_outputs()

for track in tracks:
    tname = track["name"]
    branch = track["branch"]
    base = track["base"]
    phase(f"Track: {tname} ({branch})")
    log(f"Switching to branch {branch} (base={base})...")
    try:
        ensure_clean_branch(branch, base)
    except Exception as exc:
        log(f"Branch switch failed for {tname}: {exc}")
        results.append(
            {
                "track": tname,
                "branch": branch,
                "slice_id": track["slices"][0],
                "title": "Branch setup failed",
                "status": "failed",
                "commit": "",
                "summary": str(exc),
                "try_command": "",
            }
        )
        write_outputs()
        continue

    for slice_id in track["slices"]:
        phase(f"{tname} :: {slice_id}")
        try:
            planner = agent(PERSONAS["planner"], role=f"Planner ({slice_id})")
            critic = agent(
                PERSONAS["systems_architect"] + "\n\n---\n\n" + PERSONAS["ux_designer"],
                role=f"Critic ({slice_id})",
            )

            plan_res = await planner(
                f"Plan slice `{slice_id}` from `ROADMAP.md`. Verify it is `Autonomy: safe` and not already `[x]`. "
                "Return `has_work: false` with `skip_reason` if already done or blocked.",
                PLAN_SCHEMA,
            )
            if not plan_res["has_work"]:
                log(f"Skipping {slice_id}: {plan_res['skip_reason']}")
                results.append(
                    {
                        "track": tname,
                        "branch": branch,
                        "slice_id": slice_id,
                        "title": plan_res.get("title") or slice_id,
                        "status": "skipped",
                        "commit": "",
                        "summary": plan_res["skip_reason"],
                        "try_command": "",
                    }
                )
                del planner, critic
                write_outputs()
                continue

            title = plan_res["title"]
            current_plan = plan_res["plan"]
            log(f"Planning {slice_id}: {title}")

            # Up to 2 Critic rounds
            for r in range(1, 3):
                crit = await critic(
                    f"Review this plan for `{slice_id}: {title}` against architecture, UX/UI, and HOW_WE_WORK.md rules.\n\n{current_plan}",
                    CRITIC_SCHEMA,
                )
                if crit["approved"]:
                    log(f"Critic approved {slice_id} on round {r}.")
                    break
                log(f"Critic requested plan tweaks (round {r})...")
                refined = await planner(
                    f"Revise your plan for `{slice_id}` to address:\n\n{crit['feedback']}",
                    PLAN_SCHEMA,
                )
                current_plan = refined["plan"]
            del planner, critic

            builder = agent(PERSONAS["builder"], role=f"Builder ({slice_id})")
            build_res = await builder(
                f"Implement `{slice_id}: {title}` strictly following the plan below. "
                "Run `.venv/bin/python -m tests` (and `node --test tests/*.mjs` if web/ changed) until 100% green. "
                "Do NOT commit or push.\n\n"
                f"Locked Plan:\n{current_plan}",
                BUILD_SCHEMA,
            )
            log(f"Builder finished {slice_id}: tests_passed={build_res['tests_passed']}")

            reviewer = agent(PERSONAS["reviewer_shipper"], role=f"Reviewer ({slice_id})")
            shipped = False
            for fix_round in range(1, 4):
                rev = await reviewer(
                    f"Review `{slice_id}: {title}` (round {fix_round}).\n"
                    f"Builder summary: {build_res['summary']}\n"
                    f"Changed files: {build_res['changed_files']}\n"
                    f"Try command: {build_res['try_command']}\n\n"
                    "Inspect `git diff`, verify rules L1-L5, run `.venv/bin/python -m tests`. "
                    f"If green and approved, mark `{slice_id}` `[x]` in `ROADMAP.md` and commit explicit paths via "
                    "`bash tools/commit_task.sh` (NEVER push).",
                    REVIEW_SCHEMA,
                )
                if rev["approved"] and rev["committed"]:
                    shipped = True
                    log(f"Shipped {slice_id} at {rev['commit_hash']} on {branch}.")
                    results.append(
                        {
                            "track": tname,
                            "branch": branch,
                            "slice_id": slice_id,
                            "title": title,
                            "status": "shipped",
                            "commit": rev["commit_hash"],
                            "summary": rev["morning_recap"],
                            "try_command": build_res["try_command"],
                        }
                    )
                    break
                if fix_round == 3:
                    log(f"Fail-fast: {slice_id} did not pass review after 2 fix rounds.")
                    git("stash", "push", "-u", "-m", f"failed-{slice_id}-{today}")
                    results.append(
                        {
                            "track": tname,
                            "branch": branch,
                            "slice_id": slice_id,
                            "title": title,
                            "status": "failed",
                            "commit": "",
                            "summary": f"Failed after 2 review-fix rounds (stashed cleanly). Findings: {rev['findings']}",
                            "try_command": "",
                        }
                    )
                    break
                log(f"Reviewer requested fixes for {slice_id} (round {fix_round})...")
                build_res = await builder(
                    f"Fix every issue below and re-run `.venv/bin/python -m tests` until green. Do NOT commit.\n\n{rev['findings']}",
                    BUILD_SCHEMA,
                )

            del builder, reviewer
            write_outputs()
            if not shipped:
                log(f"Stopping remaining dependent slices on {tname}; moving to next track.")
                break

        except Exception as exc:
            log(f"Fail-fast exception on {slice_id}: {exc}")
            git("stash", "push", "-u", "-m", f"error-{slice_id}-{today}")
            results.append(
                {
                    "track": tname,
                    "branch": branch,
                    "slice_id": slice_id,
                    "title": slice_id,
                    "status": "failed",
                    "commit": "",
                    "summary": f"Exception (stashed cleanly): {exc}",
                    "try_command": "",
                }
            )
            write_outputs()
            break

phase("Overnight Batch Complete")
write_outputs()
print(f"Batch complete. Shipped {sum(1 for r in results if r['status'] == 'shipped')}/{len(results)} slices.")
