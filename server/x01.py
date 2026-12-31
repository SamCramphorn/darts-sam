# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only

"""The score of an X01 match, replayed from its room's log: what the app's
web/engine.js and web/games/x01.js make of it, for the options a tournament's or
league's match can have (straight in, legs but no sets, no dart limit). With it
the host knows whose turn it is and who has won, whatever an app claims.
tests/test_online_tournaments.py replays the same logs in both."""


def score(opts: dict, log: list[dict], players: int = 2) -> dict:
    """{current: whose turn it is, legs: won by each, winner: a seat or None,
    visits: how many have ended}"""
    start, to_win = opts["start"], opts["legs"]
    left, legs = [start] * players, [0] * players
    current, thrown, began = 0, 0, start  # the visit: its darts so far, and the score it began on
    visits = 0
    moved_on = False  # the last dart ended the visit by itself, so the "next" that follows it does nothing

    for ev in log:
        kind, just_moved, moved_on = ev["t"], moved_on, False
        if kind == "next" and just_moved and not ev.get("force"):
            continue
        if kind == "visit" and thrown:
            continue  # a total can't be mixed with single darts
        over = True  # the visit ends with this event
        if kind == "bust":
            left[current] = began
        elif kind in ("dart", "visit"):
            rest = left[current] - (ev["total"] if kind == "visit" else ev["seg"] * ev["mult"])
            short = opts["out"] == "double" and (rest == 1 or (rest == 0 and kind == "dart" and ev["mult"] != 2))
            if rest < 0 or short:
                left[current] = began
            else:
                left[current] = rest
                if kind == "dart":
                    thrown += 1
                    over = moved_on = rest == 0 or thrown == 3
        visits += over
        if left[current] == 0:
            legs[current] += 1
            if legs[current] >= to_win:
                return {"current": current, "legs": legs, "winner": current, "visits": visits}
            left = [start] * players
            current = sum(legs) % players  # the throw passes round with each leg
        elif over:
            current = (current + 1) % players
        if over:
            thrown, began = 0, left[current]
    return {"current": current, "legs": legs, "winner": None, "visits": visits}
