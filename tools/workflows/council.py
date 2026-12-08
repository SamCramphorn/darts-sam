"""Stage 1: Darts S.A.M Strategy & Spec Council Workflow.

Runs four distinct personas (Competitive Analyst, Systems Architect, UX/UI Designer,
Product Lead) through a two-round research, critique, and refinement council, then
writes two persistent artifacts to the repository:
  - ROADMAP.md
  - docs/superpowers/specs/2026-12-07-online-play-and-social-design.md
"""

from pathlib import Path

PERSONAS_DIR = Path("tools/workflows/personas")


def load_persona(name: str) -> str:
    return (PERSONAS_DIR / f"{name}.md").read_text(encoding="utf-8")


STRING_SCHEMA = {"type": "string"}
CRITIQUE_SCHEMA = {
    "type": "object",
    "properties": {
        "synthesis_notes": {"type": "string"},
        "questions_for_analyst": {"type": "string"},
        "questions_for_architect": {"type": "string"},
        "questions_for_ux": {"type": "string"},
    },
    "required": [
        "synthesis_notes",
        "questions_for_analyst",
        "questions_for_architect",
        "questions_for_ux",
    ],
}

# Initialize stateful personas (they keep their own context across rounds)
analyst = agent(load_persona("competitive_analyst"), role="Competitive Analyst")
architect = agent(load_persona("systems_architect"), role="Systems Architect")
ux = agent(load_persona("ux_designer"), role="UX / UI Designer")
lead = agent(load_persona("product_lead"), role="Product Lead")

phase("Round 1: Independent Research & Proposals")
log("Launching Competitive Analyst, Systems Architect, and UX/UI Designer in parallel...")

r1_tasks = [
    (
        analyst,
        (
            "Research DartCounter (Target) and AutoDarts using search_web. Also skim HOW_WE_WORK.md "
            "and docs/architecture.md. Produce a tight, evidence-backed brief covering:\n"
            "1. What DartCounter & AutoDarts do well for online play, lobbies, matchmaking, friends/social, "
            "stats, camera/scoring, and extra modes.\n"
            "2. Their top player pain points, paywalls, reliability/UX frustrations.\n"
            "3. Top 8 concrete ways Darts S.A.M can beat them using our USP (small, fast, free/AGPL, "
            "local-first scoring, great UX/UI). Keep under 900 words."
        ),
    ),
    (
        architect,
        (
            "Inspect docs/architecture.md, server/host.py, server/hoststore.py, server/relay.py, "
            "server/link.py, and web/engine.js. Produce a concrete architecture proposal for Online Play "
            "& Social covering:\n"
            "1. Local-first scoring boundary (all vision/scoring stays on client/home server; host only "
            "coordinates match state & tiny JSON events).\n"
            "2. Lobby, invite codes, friend graph, presence, and live match sync protocol (WebSocket + HTTP).\n"
            "3. Connection stability & server strain protection (heartbeats, reconnect + engine.js log replay, "
            "turn authority, undo/correction, rate limits, SQLite/hoststore layout).\n"
            "4. Suggested vertical-slice build order. Keep under 1000 words."
        ),
    ),
    (
        ux,
        (
            "Inspect web/screens/home.js, web/screens/game.js, web/screens/stats.js, and web/screens/career.js "
            "(read relevant sections, don't waste turns). Produce a concrete UX/UI proposal for Online Play "
            "& Social (plus how it harmonizes with Career and Zombie Siege) covering:\n"
            "1. Navigation & entry points (Online tab/hub, 1-tap friend invite, join-by-code, public/private lobby).\n"
            "2. In-match online UX (turn ownership, live opponent throws, connection/reconnecting states, "
            "camera-first hands-free flow, TV/Cast view, graceful undo/dispute handling).\n"
            "3. Social & stats UX (friends list, head-to-head stats, profile card, lightweight reactions).\n"
            "4. Top UX differentiators that beat DartCounter & AutoDarts. Keep under 900 words."
        ),
    ),
]

analyst_r1, architect_r1, ux_r1 = await parallel(
    r1_tasks, lambda item: item[0](item[1], STRING_SCHEMA)
)
log("Round 1 complete.")

phase("Round 2: Council Critique & Refinement")
log("Product Lead reviewing Round 1 proposals and challenging tensions...")

critique = await lead(
    (
        "Review the three Round 1 proposals below. Identify contradictions (e.g., UX features that "
        "hurt server simplicity, missing failure modes, scope creep, or missed opportunities to beat "
        "DartCounter/AutoDarts). Give each specialist 2-3 sharp, concrete refinement questions so we "
        "converge on an extraordinary, buildable v1.\n\n"
        f"## Competitive Analyst (R1)\n{analyst_r1}\n\n"
        f"## Systems Architect (R1)\n{architect_r1}\n\n"
        f"## UX / UI Designer (R1)\n{ux_r1}"
    ),
    CRITIQUE_SCHEMA,
)
log("Product Lead critique ready; sending Round 2 refinement questions in parallel...")

r2_tasks = [
    (
        analyst,
        (
            "Here is the Product Lead's synthesis and your Round 2 refinement questions. "
            "Respond crisply (under 400 words) to resolve them.\n\n"
            f"Synthesis:\n{critique['synthesis_notes']}\n\n"
            f"Questions for you:\n{critique['questions_for_analyst']}"
        ),
    ),
    (
        architect,
        (
            "Here is the Product Lead's synthesis and your Round 2 refinement questions, plus the "
            "UX Designer's R1 summary. Respond crisply (under 500 words) with final technical decisions.\n\n"
            f"Synthesis:\n{critique['synthesis_notes']}\n\n"
            f"Questions for you:\n{critique['questions_for_architect']}\n\n"
            f"UX R1 excerpt:\n{ux_r1[:2000]}"
        ),
    ),
    (
        ux,
        (
            "Here is the Product Lead's synthesis and your Round 2 refinement questions, plus the "
            "Architect's R1 summary. Respond crisply (under 500 words) with final UX decisions that "
            "respect server simplicity and local-first scoring.\n\n"
            f"Synthesis:\n{critique['synthesis_notes']}\n\n"
            f"Questions for you:\n{critique['questions_for_ux']}\n\n"
            f"Architect R1 excerpt:\n{architect_r1[:2000]}"
        ),
    ),
]

analyst_r2, architect_r2, ux_r2 = await parallel(
    r2_tasks, lambda item: item[0](item[1], STRING_SCHEMA)
)
log("Round 2 refinement complete.")

phase("Round 3: Write Converged ROADMAP.md & Online/Social Spec")
log("Product Lead synthesizing and writing repository files...")

final_summary = await lead(
    (
        "All three specialists have refined their proposals. Now inspect the existing Career Mode "
        "state (web/screens/career.js, web/screens/home.js) and the Zombie Siege proposal "
        "(docs/superpowers/specs/2026-12-04-arcade-zombie-siege-proposal.md — read headings/phases) "
        "plus phase-ends/current/INBOX.md so nothing is duplicated or contradicted.\n\n"
        "Then write TWO files to disk using write_file (Overwrite=True):\n"
        "1. `/srv/services/darts-sam/docs/superpowers/specs/2026-12-07-online-play-and-social-design.md`\n"
        "   - Complete, converged Online Play & Social design spec (Competitive edge vs DartCounter/AutoDarts, "
        "     Local-first Architecture & Protocols, Failure/Reconnect & Load Protection, UX/UI Flows, "
        "     Feature Flags & Privacy, Testing Strategy).\n"
        "2. `/srv/services/darts-sam/ROADMAP.md`\n"
        "   - Structured, prioritized master roadmap designed for autonomous overnight agent runs.\n"
        "   - Include 4 tracks: Track 1 (Online Play & Social), Track 2 (Career Mode Polish & Launch), "
        "     Track 3 (Arcade: Zombie Siege), Track 4 (Core UX & Competitive Differentiators).\n"
        "   - Break every track into small, independently shippable vertical slices (IDs like ONL-01, "
        "     SOC-01, CAR-01, ZMB-01, UX-01) with: Status `[ ]`, Goal, Scope/Key files, Acceptance criteria "
        "     (tests + local hand-try check), Dependencies, and `Autonomy: safe` or `Autonomy: needs-sam`.\n"
        "   - Include a short top section explaining how the overnight workflow picks the next `[ ]` "
        "     `Autonomy: safe` slice whose dependencies are `[x]`.\n\n"
        "Do NOT commit or push anything — just write those two files cleanly and return a concise "
        "plain-English summary of what the council decided and what Slice 1 should be.\n\n"
        f"## Competitive Analyst (R2)\n{analyst_r2}\n\n"
        f"## Systems Architect (R2)\n{architect_r2}\n\n"
        f"## UX / UI Designer (R2)\n{ux_r2}"
    ),
    STRING_SCHEMA,
)

del analyst, architect, ux, lead
log("Council complete.")
print(final_summary)
