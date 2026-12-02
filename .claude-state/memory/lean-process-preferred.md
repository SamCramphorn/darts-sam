---
name: lean-process-preferred
description: "Sam found the full subagent-per-task build with review and fix rounds far too slow (tournament mode, 2026-11-25); keep builds lean and get him a copy to try early"
metadata:
  node_type: memory
  type: feedback
  originSessionId: 86616203-d469-4d99-aa6c-3cefa58ed480
  modified: 2026-11-25T15:01:54.416Z
---

On the tournament build (2026-11-24/25) I ran the full subagent-driven process: an agent per task, a multi-lens review and fix rounds after each, then a four-reviewer final check and two more fix rounds. It took about a day on the clock, with two stops for the 5-hour usage limit. Sam asked for an ETA six times, then "why is it taking so incredibly long?" and "this is crazy, what is happening?", and when offered the choice picked "let the fixes commit, skip further checking".

**Why:** each agent starts cold and plays whole games in a headless browser, so every step costs 30 to 80 minutes, and only one can edit main at a time. Meanwhile the one critical bug was found by Sam himself within minutes of trying it by hand.

**How to apply (my reading of it, not his words):** for features in this repo, default to building directly or with few agents, one review at the end at most, and give Sam a running copy on throwaway data as soon as something works, rather than after the reviews. If a heavier process seems warranted, say up front roughly how many hours it will take and let him choose. See [[tournament-mode]] and [[screenshots-recipe]] (how to start a throwaway copy).
