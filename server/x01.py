# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only

"""An X01 match replayed from its room's log, as the app's web/engine.js and
web/games/x01.js play it. With it the host knows whose turn it is and who has won
a match it referees, whatever an app claims (score); how everybody threw in the
legs that were finished, counted as web/stats.js counts an average (whole_legs);
and what was thrown, for whoever looks into a report of a player (replay).
tests/test_online_tournaments.py and tests/test_onlineform.py replay the same logs in both."""

MISS = {"t": "dart", "seg": 0, "mult": 0}  # what a dart that was left out counts as


def options(opts: dict) -> dict:
    """A room's options as the app takes them (cleanRoomOpts in web/online.js): one that is missing, or
    that X01 doesn't offer, is the usual one."""
    def number(key, least, most, usual):
        v = opts.get(key)
        whole = type(v) is int or isinstance(v, float) and v.is_integer()
        return int(v) if whole and least <= v <= most else usual

    return {"start": number("start", 2, 1001, 501), "legs": number("legs", 1, 99, 1), "sets": number("sets", 1, 99, 1),
            "in": "double" if opts.get("in") == "double" else "straight",
            "out": opts["out"] if opts.get("out") in ("master", "straight") else "double",
            "maxDarts": number("maxDarts", 0, 300, 0)}


def replay(opts: dict, log: list[dict], players: int = 2, look=None) -> dict:
    """The match as far as the log goes: {current: whose turn it is, left: what each has to go, legs: won by each
    (in the set being played), sets, taken: who won each leg so far, winner: a seat or None,
    visits: those that have ended, open: the one under way, or None}. A visit is
      seat, leg    whose, and in which leg of the match (1, 2, ...)
      darts        its darts as they are in the log, with a miss for each left out; None: entered as a whole
      score, left  what counted (nothing, in a bust), and what remained
      thrown       the darts it counts as: a bust uses up all three
      bust, won    won: it finished the leg
      end          the place in the log of the entry that ended it (not in `open`)
      by           only if an entry of it has that: see onlineform.signed
    look: sees every entry before it counts, as look(its place in the log, the entry, whose turn it is or None if it
    does nothing, what they have left), and gives back the one that counts."""
    opts = options(opts)
    start, out, cap = opts["start"], opts["out"], opts["maxDarts"]
    legs, sets, taken, winner = [0] * players, [0] * players, [], None
    left, used, opened = [start] * players, [0] * players, [opts["in"] == "straight"] * players  # in this leg
    current, visits, visit = 0, [], None
    moved_on = False  # the last dart ended the visit by itself, so the "next" that follows it does nothing

    for n, ev in enumerate(log):
        if winner is not None:
            break
        kind, just_moved, moved_on = ev["t"], moved_on, False
        # (a total can't be mixed with single darts)
        nothing = visit if kind == "visit" else kind == "next" and just_moved and not ev.get("force")
        if look:
            ev = look(n, ev, None if nothing else current, left[current])
        if nothing:
            continue
        if visit is None:
            began = left[current]
            visit = {"seat": current, "leg": len(taken) + 1, "darts": [] if kind in ("dart", "next") else None,
                     "score": 0, "left": began, "thrown": 0, "bust": False, "won": False}
        if "by" in ev:
            visit["by"] = ev["by"]

        for dart in [MISS] * (3 - visit["thrown"]) if kind == "next" else [ev]:
            rest, used_up, finishes = left[current], 1, True
            if kind == "visit":
                opened[current] |= dart["total"] > 0
                rest, used_up = rest - dart["total"], dart.get("darts") or 3
            elif kind != "bust":
                visit["darts"].append(dart)
                opened[current] |= dart["mult"] == 2
                rest -= dart["seg"] * dart["mult"] * opened[current]
                finishes = out == "straight" or dart["mult"] == 2 or (out == "master" and dart["mult"] == 3)
            bust = kind == "bust" or rest < 0 or (rest == 1 and out != "straight") or (rest == 0 and not finishes)
            if bust:
                rest, used_up = began, 3 - visit["thrown"]
            left[current] = rest
            used[current] += used_up
            visit["thrown"] += used_up

            # With a limit of darts for a leg, the least to go wins it once everybody has thrown theirs.
            taker = current if rest == 0 else left.index(min(left)) if cap and min(used) >= cap else None
            if taker is None and not bust and kind != "visit" and visit["thrown"] < 3:
                continue
            visit["score"], visit["left"], visit["bust"], visit["won"], visit["end"] = began - rest, rest, bust, rest == 0, n
            visits.append(visit)
            visit, moved_on = None, kind == "dart" and not bust
            if taker is None:
                current = (current + 1) % players
                break
            taken.append(taker)
            legs[taker] += 1
            if legs[taker] >= opts["legs"]:
                sets[taker] += 1
                if sets[taker] >= opts["sets"]:
                    winner = taker
                    break
                legs = [0] * players
            left, used, opened = [start] * players, [0] * players, [opts["in"] == "straight"] * players
            current = (sum(sets) + sum(legs)) % players  # the throw passes round with each leg, and with each set
            break
    if visit:
        visit["score"], visit["left"] = began - left[current], left[current]
    return {"current": current, "left": left, "legs": legs, "sets": sets, "taken": taken, "winner": winner,
            "visits": visits, "open": visit}


def score(opts: dict, log: list[dict], players: int = 2) -> dict:
    """{current: whose turn it is, legs: won by each, winner: a seat or None, visits: how many have ended}"""
    now = replay(opts, log, players)
    return {"current": now["current"], "legs": now["legs"], "winner": now["winner"], "visits": len(now["visits"])}


def whole_legs(opts: dict, log: list[dict], players: int = 2) -> list[list[tuple[int, int]]]:
    """Each seat's (points, darts) in each leg that was finished: what x01Legs in web/stats.js makes of the match."""
    by_leg, finished = {}, []
    for v in replay(opts, log, players)["visits"]:
        seats = by_leg.setdefault(v["leg"], [(0, 0)] * players)
        points, darts = seats[v["seat"]]
        seats[v["seat"]] = (points + v["score"], darts + v["thrown"])
        if v["won"]:
            finished.append(seats)
    return finished
