# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only

"""How somebody throws online, and the stars they are given (server/onlineform.py), with the host's own
count of a match (server/x01.py) against the app's. Run: python -m tests.test_onlineform"""
import asyncio
import json
import logging
import random
import secrets
import shutil
import sqlite3
import subprocess
import tempfile
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from fastapi.testclient import TestClient

from server import db, fixtures, host, hoststore, onlineform, playerreports, x01
from tests.test_online import Sock, _signin_client, check

BEDS = [(n, m) for n in range(1, 21) for m in (1, 2, 3)] + [(25, 1), (25, 2), (0, 0)]
USUAL = {"start": 501, "legs": 2, "sets": 1, "in": "straight", "out": "double", "maxDarts": 0}


def dart(seg, mult=1):
    return {"t": "dart", "seg": seg, "mult": mult}


def typed(total, darts=None):
    return {"t": "visit", "total": total, **({"darts": darts} if darts else {})}


# ---------- counting a match ----------
def test_whole_legs_by_hand():
    leg = [typed(180), typed(100), typed(180), typed(60, 2), typed(141, 2)]  # (a finish says how many darts it took)
    assert x01.whole_legs(USUAL, leg) == [[(501, 8), (160, 5)]]
    # a bust scores nothing and is three darts, whichever way it came about
    for bust in ([typed(180)], [typed(140, 1)], [dart(20, 3), dart(20, 3), dart(20, 3)], [dart(20, 3), dart(20, 3), dart(20)],
                 [{"t": "bust"}], [dart(7), {"t": "bust"}]):
        log = [typed(180), typed(0), typed(180), typed(0), *bust, typed(0), typed(141)]
        assert x01.whole_legs(USUAL, log) == [[(501, 12), (0, 9)]], bust
    # darts one by one; a visit ended early counts the darts left out; a leg nobody finished is left out
    by_dart = [dart(20, 3), dart(20, 3), dart(20, 3), dart(20), {"t": "next"}]
    log = [*by_dart, *by_dart[:3], typed(26), dart(20, 3), dart(19, 3), dart(12, 2), typed(180), typed(45)]
    assert x01.whole_legs(USUAL, log) == [[(501, 9), (46, 6)]]
    now = x01.replay(USUAL, [*log, dart(5)])
    assert (now["legs"], now["taken"], now["winner"], now["current"], now["left"]) == ([1, 0], [0], None, 1, [456, 316])
    assert now["open"] == {"seat": 1, "leg": 2, "darts": [dart(5)], "score": 5, "left": 316, "thrown": 1, "bust": False, "won": False}
    assert x01.whole_legs(USUAL, []) == x01.whole_legs(USUAL, [typed(180)]) == []


def a_match(rand, opts, players=2):
    """A room's log as two players fill it: darts one by one or totals typed in, finishes and busts of every
    kind, visits ended early, and then an undo or a correction here and there (rooms.py takes an entry out,
    puts another in its place, or cuts what came after it)."""
    log = []
    for _ in range(rand.choice([4, 20, 45, 80])):
        now = x01.replay(opts, log, players)
        left, how = now["left"][now["current"]], rand.random()
        if now["winner"] is not None:
            break
        if how < 0.45:
            finish = left <= 180 and rand.random() < 0.4
            log.append(typed(left if finish else rand.choice([180, 140, 121, 100, 85, 60, 60, 45, 41, 26, 7, 1, 0]),
                             rand.choice([None, None, 1, 2, 3])))
        elif how < 0.93:
            for _ in range(3):
                at = left // 2 if left % 2 == 0 and (left <= 40 or left == 50) else 0
                seg, mult = (at, 2) if at and rand.random() < 0.5 else rand.choice(BEDS + [(20, 3)] * 20)
                log.append(dart(seg, mult))
                left -= seg * mult
                if left < 2 or rand.random() < 0.05:
                    break
        elif how < 0.96:
            log.append({"t": "bust"})
        if rand.random() < 0.1:
            log.append({"t": "next", **({"force": True} if rand.random() < 0.3 else {})})
    for _ in range(rand.choice([0, 0, 0, 1, 3])):
        if log:
            i = rand.randrange(len(log))
            log[i:i + rand.choice([1, 1, 1, len(log)])] = rand.choice([[], [dart(*rand.choice(BEDS))], [typed(rand.randint(0, 180))]])
    return log


def test_the_host_counts_as_the_app_does():
    """x01.py against web/engine.js and web/stats.js: many matches, whole and broken off, in one Node."""
    if not shutil.which("node"):
        return print("no Node here: the host's count was not compared with the app's")
    rand, cases = random.Random(501), []
    for n in range(500):
        opts = {**USUAL, "legs": rand.randint(1, 3), "sets": rand.choice([1, 1, 2])}
        if n % 2:
            opts |= {"start": rand.choice([2, 60, 170, 301, 501, 1001]), "out": rand.choice(["double", "master", "straight"]),
                     "in": rand.choice(["straight", "double"]), "maxDarts": rand.choice([0, 0, 9, 30])}
        players = rand.choice([2, 2, 2, 3, 4])
        log = a_match(rand, opts, players)
        if n % 3 == 0:  # (whose app sent it is nothing to the app: onlineform.signed)
            log = [{**ev, "by": rand.randrange(players)} if rand.random() < 0.3 else ev for ev in log]
        cases.append({"opts": opts, "log": log, "players": players, "cuts": sorted({len(log), *(rand.randint(0, len(log)) for _ in range(4))})})
    odd = [{}, {"start": 501.0, "legs": 2.0}, {"start": True, "legs": True, "maxDarts": False}, {"start": "501", "legs": "2"},
           {"start": 1, "legs": 0, "sets": -1, "maxDarts": -5}, {"start": 1002, "legs": 100, "sets": 1e9, "maxDarts": 301},
           {"start": 100, "legs": 99, "sets": 99, "maxDarts": 7}, {"in": "Double", "out": "any"}, {"in": True, "out": None},
           {"in": ["double"], "out": {"straight": 1}}, {"start": 301.5, "legs": None, "sets": [], "more": 1}]
    script = """
        import { compute } from './web/engine.js';
        import { roomToMatch } from './web/online.js';
        import { matchSheet } from './web/sync.js';
        import { x01Legs } from './web/stats.js';
        let text = ''; for await (const part of process.stdin) text += part;
        const { cases, odd } = JSON.parse(text);
        const seats = ['Ann', 'Bob', 'Cat', 'Dan'].map(displayName => ({ displayName }));
        const match = (opts, log, players = 2) => roomToMatch({ gameId: 'x01', opts, log, seats: seats.slice(0, players), started: 1 });
        console.log(JSON.stringify({
          odd: odd.map(o => { const { start, legs, sets, in: i, out, maxDarts } = match(o, []).opts; return { start, legs, sets, in: i, out, maxDarts }; }),
          cases: cases.map(({ opts, log, players, cuts }) => cuts.map(cut => {
            const m = match(opts, log.slice(0, cut), players), s = compute(m), legs = x01Legs({ ...matchSheet(m), me: 0 });
            return {
              now: { current: s.current, left: s.score, legs: s.legs, sets: s.sets, winner: s.winner },
              visits: legs.flatMap(l => l.visits.map(v => [v.p, v.leg, v.score, v.after, v.thrown, v.bust, v.checkout])),
              whole: legs.filter(l => l.finished).map(l => l.sides.map(x => [x.points, x.darts, x.avg])),
            };
          })),
        }));"""
    done = subprocess.run(["node", "--input-type=module", "-e", script], input=json.dumps({"cases": cases, "odd": odd}),
                          text=True, capture_output=True, cwd=Path(__file__).resolve().parent.parent)
    assert done.returncode == 0, done.stderr
    theirs = json.loads(done.stdout)
    assert [x01.options(o) for o in odd] == theirs["odd"]
    seen = {"legs": 0, "won": 0, "left half way": 0, "busts": 0, "finishes": set()}
    for case, answers in zip(cases, theirs["cases"]):
        for cut, app in zip(case["cuts"], answers):
            log, opts, players = case["log"][:cut], case["opts"], case["players"]
            ours = x01.replay(opts, log, players)
            assert {k: ours[k] for k in app["now"]} == app["now"], (opts, log, ours, app)
            if opts["in"] == "double" or opts["maxDarts"]:
                continue  # stats.js doesn't know these, so an online average leaves them out (onlineform.counts)
            visits = ours["visits"] + ([ours["open"]] if ours["open"] else [])
            assert [[v[k] for k in ("seat", "leg", "score", "left", "thrown", "bust", "won")] for v in visits] == app["visits"], (opts, log)
            whole = x01.whole_legs(opts, log, players)
            assert [[[points, darts, points / darts * 3 if darts else None] for points, darts in leg] for leg in whole] == app["whole"], (opts, log, whole, app)
            seen["legs"] += len(whole)
            seen["won"] += ours["winner"] is not None
            seen["left half way"] += bool(whole) and ours["winner"] is None
            seen["busts"] += sum(v["bust"] for v in visits)
            seen["finishes"] |= {(v["thrown"], v["darts"] is None) for v in visits if v["won"]}
    # (the matches did have all this in them)
    assert min(seen["legs"], seen["won"], seen["left half way"], seen["busts"]) > 50 and len(seen["finishes"]) == 6, seen


def plain(log):
    return json.dumps(log)  # (the order of the keys too)


def test_an_ordinary_log_stays_as_it_is():
    """What an app sends in its own turn is kept to the letter; in somebody else's it is marked (onlineform.signed)."""
    rand, marked = random.Random(6), 0
    for n in range(80):
        players = rand.choice([2, 2, 3])
        room = {"opts": {**USUAL, "out": rand.choice(["double", "straight"]), "maxDarts": rand.choice([0, 0, 30])},
                "seats": seats_of(*"abc"[:players])}
        log = []
        for ev in a_match(rand, room["opts"], players):
            now = x01.replay(room["opts"], log, players)
            if now["winner"] is not None:
                break
            whose, left = now["current"], now["left"][now["current"]]
            expected = {**ev, "darts": 3} if ev["t"] == "visit" and "darts" in ev and ev["total"] != left else ev
            assert plain(onlineform.signed(room, [*log, ev], len(log), whose)) == plain([*log, expected]), (log, ev)
            other = (whose + 1) % players
            sent = onlineform.signed(room, [*log, ev], len(log), other)[-1]
            before, after = x01.replay(room["opts"], log, players), x01.replay(room["opts"], [*log, sent], players)
            does_nothing = {**before, "visits": len(before["visits"])} == {**after, "visits": len(after["visits"])}
            assert sent == ({**expected, "by": other} if "by" in sent else expected) and ("by" in sent) != does_nothing, (log, ev, sent)
            marked += "by" in sent
            log.append(expected)
        # the same log looked at all over again, as after a change to its first entry; and one account in every seat
        room["seats"] = seats_of(*"a" * players)
        assert plain(onlineform.signed(room, log, 0, 0)) == plain(log)
    assert marked > 500
    # only what is new is looked at: a log from before this stays as it is, for the app and the site alike
    old = [typed(60, 1), typed(45, 1), typed(60, 1)]
    room = {"opts": USUAL, "seats": seats_of("a", "b")}
    assert onlineform.signed(room, [*old, typed(26, 1)], 3, 1) == [*old, typed(26, 3)]
    assert onlineform.signed(room, [*old, typed(26, 1)], 3, 0) == [*old, {**typed(26, 3), "by": 0}]
    # they count as they are kept: with six darts for a leg, the fifth visit begins the next one, and that is Bob's
    room["opts"] = {**USUAL, "maxDarts": 6}
    log = onlineform.signed(room, [typed(60, 1), typed(45, 1), typed(60, 1), typed(45, 1), typed(26, 1)], 0, 0)
    assert ["by" in ev for ev in log] == [False, True, False, True, True]


# ---------- what is kept of it ----------
DAY = 24 * 3600 * 1000
LEG = [typed(180), typed(100), typed(180), typed(60), typed(141, 2)]  # the first to throw: 501 in 8 darts, the other 160 in 6
FIRST, SECOND = 501 / 8 * 3, 160 / 6 * 3


def a_store(folder, people=2):
    """The site's records with the feature on, and some accounts."""
    store = hoststore.Store(Path(folder))
    store.online_form = True
    return store, onlineform.Form(store), [store.create_account(f"g-{n}", f"Player {n}", False)["id"] for n in range(people)]


def seats_of(*accounts, **more):
    return [{"seat": n, "controllerAccountId": a, "displayName": f"Name {n}", "isGuest": False, "inputMode": "manual",
             "ready": True, "connected": True, **more} for n, a in enumerate(accounts)]


def played(store, a, b, log=LEG, kind=None, opts=USUAL, game="x01", seats=None, **end):
    """A match between two accounts that has ended: its room. kind "random": as the matchmaker opens it.
    end: what update_room is told, a match won by the first of them unless it says otherwise."""
    seats = seats or seats_of(a, b)
    if kind:
        room_id = fixtures.open_room(store, kind, secrets.token_hex(8), 0, game, opts, seats)
    else:
        room_id = store.create_room(a, game, opts, seats)["id"]
    store.update_room(room_id, status="playing", code=None, log=log)
    return store.update_room(room_id, **{"status": "finished", "winner_seat": 0, **end})


def kept(store, table="online_averages"):
    with store.connect() as c:
        return [dict(r) for r in c.execute(f"SELECT * FROM {table} ORDER BY rowid")]


def test_the_average_is_kept_as_a_match_ends():
    with tempfile.TemporaryDirectory() as tmp:
        store, form, (a, b, c) = a_store(tmp, 3)
        nothing = {"average": None, "darts": 0, "stars": None, "ratings": 0, "trust": 4.0, "shown_trust": 4.0, "done": 0, "dnf": 0}
        assert form.of(a) == nothing == form.of("no such account")
        room = played(store, a, b)
        assert form.of(a) == {**nothing, "average": FIRST, "darts": 8, "done": 1} and form.of(b)["average"] == SECOND
        assert {r["account_id"]: (r["avg_3d"], r["avg_darts"]) for r in kept(store, "account_profiles")} == {a: (FIRST, 8), b: (SECOND, 6)}
        assert kept(store)[0] == {"account_id": a, "room_id": room["id"], "ts": room["updated"], "points": 501, "darts": 8, "legs": 1}
        # once for each room, even with the other guards out of the way
        with store.connect() as con:
            con.execute("UPDATE online_matches SET status = 'playing' WHERE id = ?", (room["id"],))
        store.update_room(room["id"], status="finished")
        with store.connect() as con:
            onlineform.record(con, room, None)
        assert len(kept(store)) == 2 and form.of(a)["darts"] == 8

        # any sort of room, over the darts of both matches rather than the mean of two averages; and the legs count
        # of a match somebody left, theirs too, but not the leg it was left in
        played(store, b, a, LEG + LEG[:3], kind="random", status="abandoned", winner_seat=1, quitter=b)
        assert form.of(a)["average"] == 661 / 14 * 3 == form.of(b)["average"] and form.of(b)["dnf"] == 1

        # what says nothing about 501 between two people
        before = kept(store)
        for opts in ({"start": 301}, {"out": "straight"}, {"out": "master"}, {"in": "double"}, {"maxDarts": 45}):
            log = LEG if "start" not in opts else [typed(180), typed(26), typed(121)]
            assert len(x01.whole_legs({**USUAL, **opts}, log)) == 1
            played(store, a, b, opts={**USUAL, **opts}, log=log)
        played(store, a, b, game="cricket")
        played(store, a, b, seats=seats_of(a, a))
        played(store, a, b, seats=seats_of(a, b, c))
        played(store, a, b, seats=seats_of(a, b, isGuest=True))
        played(store, a, b, log=LEG[:4])
        played(store, a, b, log=[])
        played(store, a, b, status="disputed", winner_seat=None)
        played(store, a, b, status="abandoned", winner_seat=None)  # (closed by the site)
        assert kept(store) == before
        # a room with no options has X01's usual ones, as in the app
        played(store, a, b, opts={})
        assert len(kept(store)) == len(before) + 2


def test_it_looks_back_over_600_darts():
    with tempfile.TemporaryDirectory() as tmp:
        store, form, (a, b) = a_store(tmp)
        now = db.now_ms()
        with store.connect() as c:  # (points, darts), the oldest first: a good player once, a poor one lately
            for n, (points, darts) in enumerate([(18000, 540), (5010, 300), (5010, 290)]):
                c.execute("INSERT INTO online_averages VALUES (?,?,?,?,?,1)", (a, f"old{n}", now - 10_000 + n, points, darts))
        room = played(store, a, b)
        # 8 + 290 + 300 darts are not 600 yet, so the oldest match is in it, whole
        assert (form.of(a)["average"], form.of(a)["darts"]) == ((501 + 5010 + 5010 + 18000) / 1138 * 3, 1138)
        played(store, b, a)
        assert (form.of(a)["average"], form.of(a)["darts"]) == ((160 + 501 + 5010 + 5010) / 604 * 3, 604)
        # what it was before a match, for whoever reads a report of it
        with store.connect() as c:
            assert onlineform.average(c, a, before=room) == ((5010 + 5010 + 18000) / 1130 * 3, 1130)
            assert onlineform.average(c, b, before=room) == (None, 0)
        # by when matches ended, not by when they were written down
        played(store, a, b, updated=now - 20_000)
        assert form.of(a)["darts"] == 604
        with store.connect() as c:  # 600 are enough
            c.executemany("INSERT INTO online_averages VALUES (?,?,?,?,?,1)", [(b, "x", now + DAY, 9000, 600), (b, "y", now + DAY - 1, 1, 1)])
            assert onlineform.average(c, b) == (45.0, 600)


def test_a_match_ends_whatever_happens_here():
    logging.getLogger("onlineform").disabled = True  # (it does say so in the log)
    try:
        with tempfile.TemporaryDirectory() as tmp:
            store, form, (a, b) = a_store(tmp)
            for n, log in enumerate(([{"t": "visit"}], [{}], ["dart"], [*LEG, {"t": "dart", "seg": "20", "mult": 3}], [None]), 1):
                assert played(store, a, b, log=log)["status"] == "finished"
                assert (form.of(a)["average"], form.of(a)["done"], kept(store)) == (None, n, []), log
            with store.connect() as c:
                c.execute("DROP TABLE online_averages")
            room = played(store, a, b)
            assert store.room(room["id"])["status"] == "finished" and form.of(a)["done"] == 6 and form.of(b)["average"] is None
    finally:
        logging.getLogger("onlineform").disabled = False
    # an account deleted during its last match: nothing of it is kept, and the other's counts
    with tempfile.TemporaryDirectory() as tmp:
        store, form, (a, b) = a_store(tmp)
        room = store.create_room(a, "x01", USUAL, seats_of(a, b))
        store.update_room(room["id"], status="playing", log=LEG)
        store.delete_account(b)
        store.update_room(room["id"], status="abandoned", winner_seat=0, quitter=b)
        assert [r["account_id"] for r in kept(store)] == [a] and form.of(a)["average"] == FIRST


def test_a_match_nobody_came_back_to():
    with tempfile.TemporaryDirectory() as tmp:
        store, form, (a, b) = a_store(tmp)
        ids = [store.create_room(a, "x01", USUAL, seats_of(a, b))["id"] for _ in range(3)]
        store.update_room(ids[0], status="playing", log=LEG + LEG[:2])
        store.update_room(ids[1], status="playing", log=LEG[:2])
        store.update_room(ids[2], status="playing", log=LEG, seats=seats_of(a, a))
        later = db.now_ms() + 2 * DAY
        assert set(store.expire_rooms(now_ms=later)["abandoned"]) == set(ids)
        assert [(r["account_id"], r["room_id"], r["ts"], r["legs"]) for r in kept(store)] == [(a, ids[0], later, 1), (b, ids[0], later, 1)]
        assert form.of(a)["done"] == form.of(a)["dnf"] == 0
        store.expire_rooms(now_ms=later + 8 * DAY)  # the rooms go, the average stays
        assert store.room(ids[0]) is None and form.of(a)["average"] == FIRST
        store.online_form = False
        room = store.create_room(a, "x01", USUAL, seats_of(a, b))["id"]
        store.update_room(room, status="playing", log=LEG)
        store.expire_rooms(now_ms=later)
        assert len(kept(store)) == 2


def test_off_is_as_it_was():
    usual = {"account_id", "avg_3d", "turn_pace_s", "career_tier", "zombie_wave", "matches_done", "matches_dnf", "cam_pct", "h2h"}
    with tempfile.TemporaryDirectory() as tmp:
        store, form, (a, b) = a_store(tmp)
        assert hoststore.Store(Path(tmp)).online_form is False
        played(store, a, b)
        assert set(store.online_profile(b, b)) == usual | {"stars", "ratings", "online_darts"}
        store.online_form = False  # turned off again, later
        played(store, a, b)
        assert len(kept(store)) == 2
        profile = store.online_profile(a, a)
        assert set(profile) == usual and profile["avg_3d"] is None and profile["matches_done"] == 2
    for features, on in ((None, True), ("online, playerReports", False)):
        with tempfile.TemporaryDirectory() as tmp:
            app = a_site(tmp, **({"features": features} if features else {}))[0]
            assert app.state.store.online_form is on and isinstance(app.state.form, onlineform.Form)


def test_a_database_from_before_this():
    with tempfile.TemporaryDirectory() as tmp:
        store, _, (a, b) = a_store(tmp)
        with store.connect() as c:
            c.execute("INSERT INTO account_profiles (account_id, matches_done, updated) VALUES (?, 7, 1)", (a,))
            c.execute("ALTER TABLE account_profiles DROP COLUMN avg_darts")
            for table in ("online_averages", "online_ratings", "player_reports"):
                c.execute(f"DROP TABLE {table}")
        store = hoststore.Store(Path(tmp))
        store.online_form = True
        form = onlineform.Form(store)
        assert (form.of(a)["done"], form.of(a)["average"], form.avoid(a), form.typical()) == (7, None, set(), 40.0)
        played(store, a, b)
        assert (form.of(a)["done"], form.of(a)["average"]) == (8, FIRST)
        # and one from when stars showed straight away
        give(store, b, "r1", a, 5)
        with store.connect() as c:
            c.execute("ALTER TABLE online_ratings DROP COLUMN batch")
        store = hoststore.Store(Path(tmp))
        assert [(r["stars"], r["batch"]) for r in kept(store, "online_ratings")] == [(5, None)]


# ---------- stars ----------
def give(store, rater, room_id, rated, stars, ts=None, done=3):
    """Stars as they are kept, from an account, or from the n-th of a crowd made for it.
    done: how many matches online they have finished then."""
    with store.connect() as c:
        if isinstance(rater, int):
            rater = f"{rater:016x}"
            c.execute("INSERT OR IGNORE INTO accounts (id, sub, nickname, created, last_seen, agreed) VALUES (?,?,'Crowd',1,1,1)", (rater, rater))
        c.execute("""INSERT INTO account_profiles (account_id, matches_done, updated) VALUES (?,?,1)
                     ON CONFLICT(account_id) DO UPDATE SET matches_done = excluded.matches_done""", (rater, done))
        c.execute("INSERT INTO online_ratings (room_id, rater_id, rated_id, stars, ts) VALUES (?,?,?,?,?)", (room_id, rater, rated, stars, ts or db.now_ms()))


def later(store, form, days=1):
    """As if all stars had been given that much sooner, and the host has been round since."""
    with store.connect() as c:
        c.execute("UPDATE online_ratings SET ts = ts - ?", (days * DAY + 1,))
    form.sweep()


def test_stars_for_the_matchmaker():
    """Everybody's, at once."""
    with tempfile.TemporaryDirectory() as tmp:
        store, form, (a, b, c) = a_store(tmp, 3)
        now, trust = db.now_ms(), lambda who: form.of(who)["trust"]
        # from two people they are nothing yet
        give(store, 1, "r1", a, 1)
        give(store, 2, "r2", a, 1)
        give(store, 2, "r2 again", a, 1)
        assert trust(a) == 4.0
        give(store, 3, "r3", a, 5)
        assert trust(a) == 19 / 6
        # one person is one voice: ten more matches with them, and only the last stars they gave count
        for n in range(10):
            give(store, 3, f"again{n}", a, 1 + n % 5, now + 60_000 + n)
        give(store, 3, "last", a, 2, now + 70_000)
        give(store, 3, "older", a, 5, now + 65_000)
        assert trust(a) == 16 / 6
        # nobody's who has finished fewer than three matches; once they have, theirs count
        for n in (1, 2, 3, 4):
            give(store, 10 + n, f"new{n}", b, 1, done=3 if n < 3 else n - 3)
        assert trust(b) == 4.0
        with store.connect() as con:
            con.execute("UPDATE account_profiles SET matches_done = 3 WHERE account_id = ?", (f"{14:016x}",))
        assert trust(b) == 15 / 6
        # the newest 50 people, none from more than a year ago
        for n in range(60):
            give(store, 100 + n, f"many{n}", c, 1 if n < 10 else 5, now - 60 + n)
        assert trust(c) == 262 / 53
        with store.connect() as con:
            con.execute("UPDATE online_ratings SET ts = ts - ? WHERE rated_id = ? AND ts < ?", (365 * DAY, c, now - 3))
        assert trust(c) == 27 / 6
        with store.connect() as con:
            con.execute("DELETE FROM accounts WHERE id = ?", (f"{159:016x}",))  # what they gave goes with them
        assert trust(c) == 4.0 and form.of(c)["stars"] is None


def test_stars_that_show():
    """Three people's at a time, a day after the last of them."""
    with tempfile.TemporaryDirectory() as tmp:
        store, form, (a, b) = a_store(tmp)
        shown = lambda who: tuple(form.of(who)[k] for k in ("stars", "ratings", "shown_trust"))
        for n, stars in enumerate((1, 1, 5)):
            give(store, n, f"r{n}", a, stars)
        form.sweep()
        assert shown(a) == (None, 0, 4.0) and form.of(a)["trust"] == 19 / 6
        later(store, form)
        assert shown(a) == (2.3, 3, 19 / 6)
        # two more wait for a third, and one of the first three is no third one
        for n, stars in ((3, 5), (4, 5), (4, 1), (4, 5)):
            give(store, n, f"more{n}{stars}{len(kept(store, 'online_ratings'))}", a, stars)
        later(store, form)
        assert shown(a) == (2.3, 3, 19 / 6) and form.of(a)["trust"] == 29 / 8
        give(store, 0, "third", a, 5)
        form.sweep()
        assert shown(a) == (2.3, 3, 19 / 6)
        later(store, form)
        assert shown(a) == (4.2, 5, 33 / 8)  # five people: what the first gave last has taken the place of their 1
        # nobody has finished enough matches, until they have
        for n in range(4):
            give(store, 10 + n, f"new{n}", b, 4, done=2)
        later(store, form)
        assert shown(b) == (None, 0, 4.0)
        with store.connect() as c:
            c.execute("UPDATE account_profiles SET matches_done = 3")
        assert shown(b) == (None, 0, 4.0)
        form.sweep()
        assert shown(b) == (4.0, 3, 4.0)
        # a half goes up: 4.25 is 4.3 (Python's round() has 4.2)
        with store.connect() as c:
            c.execute("DELETE FROM online_ratings")
        for n in range(14):
            give(store, n, f"half{n}", b, 4 if n < 9 else 5)
        later(store, form)
        assert shown(b)[:2] == (4.3, 12)  # (four times three people; the last two wait)
        # once one of three is a year old the other two go with it, without waiting for the host: else they would say what it was
        with store.connect() as c:
            c.execute("UPDATE online_ratings SET ts = ts - ? WHERE room_id = 'half9'", (365 * DAY,))
        assert shown(b)[:2] == (4.0, 9)


def test_nobody_can_tell_who_gave_what():
    """Two years of matches on a clock of its own. Whatever happens, what shows are whole groups of three people, whose
    stars were a day old when they came to show, so no change ever says what one of them gave."""
    rand, clock, groups, shown_before, seen = random.Random(5), [db.now_ms()], {}, set(), {"new": 0, "gone": 0, "people": 0}
    (real, db.now_ms), (most, onlineform.RATERS_MOST) = (db.now_ms, lambda: clock[0]), (onlineform.RATERS_MOST, 15)
    try:
        with tempfile.TemporaryDirectory() as tmp:
            store, form, (a, b) = a_store(tmp)
            store.hold()  # (as the site does; it is faster)
            done, rows = {}, []
            for n in range(420):
                # As long as nobody is new or leaves, and nobody gave theirs a year ago, they are the first three people, the next three...
                quiet, until = n < 120, clock[0] + rand.randrange(3 * DAY)
                if quiet:  # (the host comes round just as each of them is a day old)
                    for due in sorted(r["ts"] + DAY + 1 for r in rows if clock[0] - DAY <= r["ts"] < until - DAY):
                        clock[0] = due
                        form.sweep()
                clock[0], rater = until, rand.randrange(24)
                if quiet or rand.random() < 0.95:
                    done[rater] = 3 if quiet else done.get(rater, 0) + (rand.random() < 0.5)
                    give(store, rater, f"r{n}", a, rand.randint(1, 5), done=done[rater])
                    if n % 4 == 0:
                        give(store, rater, f"b{n}", b, 1, done=done[rater])  # (somebody else's are theirs alone)
                else:
                    done.pop(rater, None)
                    with store.connect() as c:
                        c.execute("DELETE FROM accounts WHERE id = ?", (f"{rater:016x}",))
                form.sweep()

                now, by_batch, rows = form.of(a), {}, [r for r in kept(store, "online_ratings") if r["rated_id"] == a]
                for r in rows:
                    by_batch.setdefault(r["batch"], []).append(r)
                by_batch.pop(None, None)
                for batch, group in by_batch.items():
                    if batch not in groups:
                        assert len({r["rater_id"] for r in group}) == len(group) == 3 and max(r["ts"] for r in group) < clock[0] - DAY
                        assert all(done[int(r["rater_id"], 16)] >= 3 for r in group)
                        groups[batch] = group
                    assert all(r in groups[batch] for r in group)  # nobody joins one later, or changes what they gave
                whole = {batch for batch, group in by_batch.items() if len(group) == 3}
                seen["new"], seen["gone"], shown_before = seen["new"] + len(whole - shown_before), seen["gone"] + len(shown_before - whole), whole

                def same(rows):  # what shows is the mean over the newest people of these
                    last = {r["rater_id"]: (r["ts"], r["stars"]) for r in sorted(rows, key=lambda r: r["ts"])}
                    seen["people"], last = max(seen["people"], len(last)), [stars for _, stars in sorted(last.values())[-15:]]
                    return now["ratings"] == len(last) and (abs(now["stars"] - sum(last) / len(last)) <= 0.0501 if last else now["stars"] is None)
                assert same(r for batch in whole for r in by_batch[batch]) and form.of(b)["stars"] in (None, 1.0)
                if quiet:
                    told, group = [], {}
                    for r in sorted(rows, key=lambda r: r["ts"]):
                        if r["ts"] < clock[0] - DAY:
                            group[r["rater_id"]] = r
                        if len(group) == 3:
                            told, group = [*told, *group.values()], {}
                    assert same(told)
            store.release()
    finally:
        db.now_ms, onlineform.RATERS_MOST = real, most
    assert seen["new"] > 60 and seen["gone"] > 20 and seen["people"] > 15, seen  # (all of that did happen)


def test_what_nobody_needs_goes():
    with tempfile.TemporaryDirectory() as tmp:
        store, form, (a, b, c) = a_store(tmp, 3)
        rand, now = random.Random(8), db.now_ms()
        # Ann plays most days, Bob has played ten matches in a year, Cat one long ago
        rows = [(who, f"{n:016x}", now - rand.randrange(days * DAY), darts * rand.randint(10, 25), darts, 1) for who, days, times in ((a, 40, 120), (b, 360, 10))
                for n, darts in ((n, rand.randint(9, 50)) for n in range(times))] + [(c, "once", now - 400 * DAY, 501, 15, 1)]
        with store.connect() as con:
            con.executemany("INSERT INTO online_averages VALUES (?,?,?,?,?,?)", rows)
        assert onlineform.MATCHES_MS > hoststore.ROOM_RETENTION_MS

        def averages():
            """What they are now, and what a report of any match whose room is still there says they were before it."""
            with store.connect() as con:
                return {(who, room): onlineform.average(con, who, {"id": room, "updated": ts}) for who, room, ts, *_ in rows
                        if ts > now - onlineform.MATCHES_MS} | {who: onlineform.average(con, who) for who in (a, b, c)}
        before = averages()
        assert len(before) > 20 and before[a][1] >= 600 > before[b][1]
        for on in (False, True):  # with the feature off as well
            store.online_form = on
            form.sweep()
            assert averages() == before
            left = kept(store)
            old = [r["darts"] for r in sorted(left, key=lambda r: -r["ts"]) if r["account_id"] == a and r["ts"] <= now - onlineform.MATCHES_MS]
            assert sum(old) >= 600 > sum(old[:-1]) and len(left) < len(rows) - 40
            assert {r["room_id"] for r in left if r["account_id"] == b} == {r[1] for r in rows if r[0] == b} and left[-1]["account_id"] == c
        # stars go after a year, and come to show only while the feature is on
        for n in range(4):
            give(store, n, f"r{n}", a, 4, now - (365 if n == 3 else 2) * DAY)
        store.online_form = False
        form.sweep()
        assert [(r["room_id"], r["batch"]) for r in kept(store, "online_ratings")] == [("r0", None), ("r1", None), ("r2", None)]
        store.online_form = True
        form.sweep()
        assert form.of(a)["stars"] == 4.0


def test_the_host_goes_round():
    """Every few minutes, with the feature on or off, and again after it has gone wrong."""
    logging.getLogger("onlineform").disabled = True  # (it does say so in the log)
    usual, host.ROOM_SWEEP_SECONDS = host.ROOM_SWEEP_SECONDS, 0.01
    try:
        for settings in ({}, {"features": "online, playerReports"}):
            with tempfile.TemporaryDirectory() as tmp:
                app, _, (a, b, _) = a_site(tmp, **settings)
                give(app.state.store, b, "long ago", a, 1, db.now_ms() - 366 * DAY)
                sweep, rounds = app.state.form.sweep, []

                def once_wrong():
                    rounds.append(1)
                    if len(rounds) == 1:
                        raise sqlite3.OperationalError("database is locked")
                    sweep()
                app.state.form.sweep = once_wrong
                with TestClient(app):
                    until = time.monotonic() + 10
                    while len(rounds) < 3 and time.monotonic() < until:
                        time.sleep(0.01)
                assert len(rounds) >= 3 and kept(app.state.store, "online_ratings") == []
    finally:
        host.ROOM_SWEEP_SECONDS = usual
        logging.getLogger("onlineform").disabled = False


def test_who_not_to_meet_again():
    with tempfile.TemporaryDirectory() as tmp:
        store, form, (a, b, c, d, e) = a_store(tmp, 5)
        now = db.now_ms()
        assert form.avoid(a) == set()
        give(store, a, "r1", b, 1)
        give(store, c, "r2", a, 1)
        give(store, d, "r3", a, 2)
        give(store, a, "r4", d, 5)
        assert form.avoid(a) == {b, c} and form.avoid(b) == {a} == form.avoid(c) and form.avoid(d) == set()
        # they thought better of it in a later match, or worse: the last stars count
        give(store, a, "r5", b, 4, now + 60_000)
        give(store, a, "r6", d, 1, now + 60_000)
        assert form.avoid(a) == {c, d} and form.avoid(b) == set()
        playerreports.Reports(store).add(a, store.create_room(a, "x01", USUAL, seats_of(a, e)), [],
                                         playerreports.PlayerReport(accountId=e, reason="cheating"))
        assert form.avoid(a) == {c, d, e} and form.avoid(e) == {a}
        with store.connect() as con:
            con.execute("UPDATE online_ratings SET ts = ts - ?", (366 * DAY,))
        assert form.avoid(a) == {e}


def test_who_they_met():
    with tempfile.TemporaryDirectory() as tmp:
        store, form, (a, b, c, d) = a_store(tmp, 4)
        now = db.now_ms()
        assert form.met(a, 0) == {}
        played(store, a, b)                                              # a friend's room is no match at random
        played(store, a, b, kind="random", updated=now - 5000)
        played(store, b, a, kind="random", updated=now - 3000)
        played(store, c, a, kind="random", log=[], status="abandoned", winner_seat=None, quitter=c, updated=now - 1000)
        going = fixtures.open_room(store, "random", "ref", 0, "x01", USUAL, seats_of(d, a))
        when = store.room(going)["updated"]
        fixtures.open_room(store, "league", "ref", 0, "x01", USUAL, seats_of(c, a))  # nor is a league's
        assert form.met(a, 0) == {b: now - 3000, c: now - 1000, d: when} and form.met(b, 0) == {a: now - 3000}
        assert form.met(a, now - 1000) == {c: now - 1000, d: when} and form.met(a, when + 1) == {}


def test_what_is_typical():
    with tempfile.TemporaryDirectory() as tmp:
        store, form, people = a_store(tmp, 21)

        def typical(*rows):
            with store.connect() as c:
                c.execute("DELETE FROM account_profiles")
                c.executemany("INSERT INTO account_profiles (account_id, avg_3d, avg_darts, updated) VALUES (?,?,?,1)",
                              [(who, *r) for who, r in zip(people, rows)])
            return form.typical()
        some = [(50 + n, 60) for n in range(20)]
        assert typical() == typical(*some[:19]) == 40 and typical(*some) == 59.5
        assert typical(*some[:19], (90, 59), (90, None)) == 40  # too few darts to know them by


# ---------- giving them ----------
def a_site(folder, **settings):
    app = host.create(Path(folder), {"google_client_id": "client-123", "dev": True, **settings}, check_google=check)
    people = [_signin_client(app, f"tok-{name}") for name in ("ann", "bob", "cat")]
    return app, [c for c, _ in people], [a["id"] for _, a in people]


def rate(client, room, stars):
    """The stars as they were taken, or the status they were refused with."""
    r = client.post(f"/api/rooms/{room if isinstance(room, str) else room['id']}/rating", json={"stars": stars})
    assert r.status_code != 200 or r.json() == {"ok": True, "stars": stars}, r.text
    return stars if r.status_code == 200 else r.status_code


def test_giving_stars():
    with tempfile.TemporaryDirectory() as tmp:
        app, (ann, bob, cat), (a, b, _) = a_site(tmp)
        store, form = app.state.store, app.state.form
        room = played(store, a, b, kind="random")
        assert rate(TestClient(app), room, 5) == 401
        assert rate(cat, room, 5) == rate(ann, "0" * 16, 5) == rate(ann, "nonsense", 5) == 404  # not theirs, or no room
        for odd in (None, 0, 6, -1, 10**30, 3.0, 3.5, True, "3", [3], {"stars": 3}):
            assert rate(ann, room, odd) == 400, odd
        assert ann.post(f"/api/rooms/{room['id']}/rating", json={}).status_code == 400 and kept(store, "online_ratings") == []
        assert rate(ann, room, 1) == 1 and rate(bob, room, 5) == 5 and form.avoid(a) == {b} == {b} and form.avoid(b) == {a}
        assert rate(ann, room, 2) == 2 and form.avoid(a) == form.avoid(b) == set()  # they think better of it
        assert [(r["rater_id"], r["rated_id"], r["stars"]) for r in kept(store, "online_ratings")] == [(a, b, 2), (b, a, 5)]
        # a rematch is a match of its own, and still the same one voice
        assert rate(ann, played(store, b, a, kind="random"), 4) == 4 and len(kept(store, "online_ratings")) == 3
        for n in (1, 2):
            give(store, n, f"r{n}", b, 1)
        assert form.of(b)["trust"] == 4.0  # Ann has finished two matches, and hers count from the third
        played(store, a, b)
        assert form.of(b)["trust"] == 18 / 6


def test_which_matches_have_stars():
    with tempfile.TemporaryDirectory() as tmp:
        app, (ann, bob, _), (a, b, _) = a_site(tmp)
        store, now = app.state.store, db.now_ms()
        assert rate(ann, played(store, a, b), 5) == 409                                       # a friend's room
        assert rate(ann, played(store, a, b, opts={**USUAL, "fixture": {"kind": "league"}}), 5) == 409
        going = fixtures.open_room(store, "random", "ref", 0, "x01", USUAL, seats_of(a, b))
        for status, answer in (("lobby", 409), ("playing", 409), ("confirming", 1), ("playing", 409)):
            store.update_room(going, status=status)
            assert rate(ann, going, 1) == answer, status
        assert rate(ann, played(store, a, b, kind="random", status="disputed", winner_seat=None), 5) == 5
        assert rate(ann, played(store, a, b, kind="random", status="abandoned", winner_seat=None), 5) == 5  # the site closed it
        # whoever left can't, and whoever stayed can, however early that was
        for how in ("left", "timeout"):
            left = played(store, a, b, kind="random", log=[], status="abandoned", winner_seat=None, quitter=b, left_how=how)
            assert rate(bob, left, 1) == 409 and rate(ann, left, 1) == 1
        # for a day
        assert rate(ann, played(store, a, b, kind="random", updated=now - DAY + 60_000), 4) == 4
        assert rate(ann, played(store, a, b, kind="random", updated=now - DAY - 1), 4) == 409
        # nobody to give them to any more; and theirs go with them
        room = played(store, a, b, kind="random")
        assert rate(bob, room, 5) == 5
        store.delete_account(b)
        assert rate(ann, room, 5) == 409 and kept(store, "online_ratings") == []
        assert {r["account_id"] for r in kept(store)} == {a}


def test_stars_that_show_stay():
    """A room can change after its match: a day later its stars could be given again, by when the others may know them."""
    with tempfile.TemporaryDirectory() as tmp:
        app, (ann, _, _), (a, b, _) = a_site(tmp)
        store, form = app.state.store, app.state.form
        room = fixtures.open_room(store, "random", "ref", 0, "x01", USUAL, seats_of(a, b))
        store.update_room(room, status="confirming")
        for _ in range(3):
            played(store, a, b)
        assert rate(ann, room, 5) == 5
        for n in (1, 2):
            give(store, n, f"r{n}", b, 2)
        later(store, form)
        assert form.of(b)["stars"] == 3.0
        store.update_room(room, status="disputed")
        assert rate(ann, room, 1) == 409 and form.of(b)["stars"] == 3.0 and form.avoid(a) == set()
        # those that don't show yet can still be changed for as long as the match is young
        other = played(store, a, b, kind="random")
        assert rate(ann, other, 5) == 5 and rate(ann, other, 1) == 1 and form.avoid(a) == {b}


def test_stars_twice_at_once_and_too_many():
    with tempfile.TemporaryDirectory() as tmp:
        app, (ann, _, _), (a, b, _) = a_site(tmp)
        room = played(app.state.store, a, b, kind="random")
        with ThreadPoolExecutor(8) as pool:
            assert set(pool.map(lambda n: rate(ann, room, 1 + n % 5), range(16))) == {1, 2, 3, 4, 5}
        row, = kept(app.state.store, "online_ratings")
        assert row["rater_id"] == a and row["stars"] in range(1, 6)
        assert [rate(ann, room, 3) for _ in range(5)] == [3, 3, 3, 3, 429]


def test_stars_with_the_feature_off():
    with tempfile.TemporaryDirectory() as tmp:
        app, (ann, _, _), (a, b, _) = a_site(tmp, features="online, playerReports")
        room = played(app.state.store, a, b, kind="random")
        assert rate(ann, room, 5) == 403 and kept(app.state.store, "online_ratings") == kept(app.state.store) == []
        assert "stars" not in ann.get(f"/api/profiles/{a}").json()


async def begun(app, a, b, kind="random", game="x01", **opts):
    """A match at random under way, or in a friend's room, and what an app sends from whoever's turn it is, or from
    `who`. With what it says a dart led to, unless it is told otherwise: a friend's room goes by that."""
    store, hub, opts = app.state.store, app.state.rooms, {**USUAL, **opts}
    hub.ws_rate = 10_000
    room_id = (fixtures.open_room(store, kind, secrets.token_hex(8), 0, game, opts, seats_of(a, b)) if kind
               else store.create_room(a, game, opts, seats_of(a, b))["id"])
    socks = {a: Sock(), b: Sock()}

    async def send(kind, who=None, **more):
        room = store.room(room_id)
        who = who or room["seats"][room["turnSeat"]]["controllerAccountId"]
        if kind == "room.act":
            was, now = x01.replay(opts, room["log"]), x01.replay(opts, [*room["log"], more["ev"]])
            more = {"turnEnd": len(now["visits"]) > len(was["visits"]), "nextSeat": now["current"],
                    "finished": now["winner"] is not None, "winnerSeat": now["winner"], **more}
        await hub.handle_message(who, socks[who], json.dumps({"type": kind, "roomId": room_id, "baseSeq": room["seq"], "seq": room["seq"], **more}))
        now = store.room(room_id)
        return now["status"], len(now["log"])
    for who in (a, b):
        await send("room.sub", who)
    store.update_room(room_id, status="playing", turn_seat=0)
    send.got = lambda who: socks[who].sent  # what the site told their app
    return room_id, send


def test_a_match_played_through():
    """At random, through the hub as two apps send it: the average, the stars and the profile cards after it."""
    async def run():
        with tempfile.TemporaryDirectory() as tmp:
            app, (ann, bob, _), (a, b, _) = a_site(tmp)
            store = app.state.store
            room_id, send = await begun(app, a, b)
            # Ann wins a leg, Bob the next, which he began, and Ann the third, dart by dart
            third = [dart(20, 3)] * 3 + [typed(26)] + [dart(20, 3)] * 6 + [dart(20, 3), dart(19, 3), dart(12, 2)]
            for n, ev in enumerate([*LEG, *LEG, *third], 1):
                assert await send("room.act", ev=ev) == ("confirming" if n == 23 else "playing", n), n
            assert store.room(room_id)["winnerSeat"] == 0 and kept(store) == []
            assert rate(bob, room_id, 4) == 4  # the end is on screen while the other app confirms it
            assert await send("room.confirm", b, winnerSeat=0) == ("finished", 23)
            assert [(r["account_id"], r["points"], r["darts"], r["legs"]) for r in kept(store)] == [(a, 501 + 160 + 501, 8 + 6 + 9, 3),
                                                                                                 (b, 160 + 501 + 206, 6 + 8 + 6, 3)]
            assert rate(ann, room_id, 5) == 5
            for _ in range(2):
                played(store, a, b, game="cricket")  # (three matches for each of them now)
            for n in (1, 2):
                give(store, n, f"r{n}", b, 4)
            card = lambda: bob.get(f"/api/profiles/{b}").json()
            assert (card()["avg_3d"], card()["online_darts"], card()["stars"], card()["ratings"]) == (867 / 20 * 3, 20, None, 0)
            later(store, app.state.form)
            assert (card()["stars"], card()["ratings"]) == (4.3, 3)
            assert "trust" not in json.dumps(card()) and a not in json.dumps(card())  # nobody is told who gave them what
            await app.state.rooms.close()
    asyncio.run(run())


def test_no_stars_on_the_way_out():
    """Bob types a finish he didn't throw, gives one star while it waits to be confirmed, takes it back and leaves."""
    async def run():
        with tempfile.TemporaryDirectory() as tmp:
            app, (ann, bob, _), (a, b, _) = a_site(tmp)
            store = app.state.store
            room_id, send = await begun(app, b, a)
            for ev in [*LEG, typed(26), typed(180), typed(26), typed(180), typed(26)]:
                await send("room.act", ev=ev)
            assert await send("room.act", ev=typed(141)) == ("confirming", 11)
            assert rate(bob, room_id, 1) == 1 and app.state.form.avoid(a) == {b}
            assert await send("room.undo", b) == ("playing", 10) and rate(bob, room_id, 1) == 409
            assert bob.post(f"/api/rooms/{room_id}/leave").status_code == 200
            assert (store.room(room_id)["status"], store.room(room_id)["leftBy"]) == ("abandoned", b)
            assert kept(store, "online_ratings") == [] and rate(bob, room_id, 1) == 409 and rate(ann, room_id, 2) == 2
            assert [(r["account_id"], r["legs"]) for r in kept(store)] == [(b, 1), (a, 1)]  # the leg that was finished counts
            await app.state.rooms.close()
    asyncio.run(run())


def test_an_app_that_enters_both_players_visits():
    """In a friend's room the apps say whose turn it is, so Ann's, which has been changed, keeps it."""
    async def run():
        for features, on in ((None, True), ("online, playerReports", False)):
            with tempfile.TemporaryDirectory() as tmp:
                app, _, (a, b, _) = a_site(tmp, **({"features": features} if features else {}))
                store = app.state.store
                room_id, send = await begun(app, a, b, None, legs=1)
                signed = [ev if n % 2 == 0 or not on else {**ev, "by": 0} for n, ev in enumerate(LEG)]
                for ev in LEG:
                    await send("room.act", a, ev=ev, nextSeat=0, turnEnd=False)
                assert await send("room.confirm", b, winnerSeat=0) == ("finished", 5)
                assert plain(store.room(room_id)["log"]) == plain(signed)
                # both apps are told just what is kept
                for who in (a, b):
                    assert plain([m["ev"] for m in send.got(who) if m["type"] == "room.ev"]) == plain(signed)
                assert kept(store) == [] and app.state.form.of(b)["average"] is None  # it says nothing about either
                # and one in which each enters their own is as it was, and counts
                room_id, send = await begun(app, a, b, None, legs=1)
                for ev in LEG:
                    await send("room.act", ev=ev)
                assert await send("room.confirm", b, winnerSeat=0) == ("finished", 5)
                assert plain(store.room(room_id)["log"]) == plain(LEG)
                assert {r["account_id"]: (r["points"], r["darts"]) for r in kept(store)} == ({a: (501, 8), b: (160, 6)} if on else {})
                # another game has rules of its own: here Ann throws on where X01 would have her bust
                room_id, send = await begun(app, a, b, None, "cricket")
                log = [dart(20, 3)] * 3 + [dart(0, 0)] * 3 + [dart(20, 3)] * 3 + [dart(0, 0)] * 3 + [dart(20, 3), dart(20), dart(1)] + [dart(0, 0)] * 3 + [dart(20, 3)] * 3
                for n, ev in enumerate(log, 1):
                    await send("room.act", ev=ev, turnEnd=n % 3 == 0, nextSeat=n // 3 % 2, finished=False)
                assert plain(store.room(room_id)["log"]) == plain(log)
                await app.state.rooms.close()
    asyncio.run(run())


def test_whose_it_was_after_a_change():
    """Undo, an edit and a correction: an entry is marked for whose turn it is in the log as it then stands."""
    async def run():
        with tempfile.TemporaryDirectory() as tmp:
            app, _, (a, b, _) = a_site(tmp)
            store = app.state.store

            async def after(*sent):
                """The log once Ann's app has sent these and kept the turn; and how to go on."""
                room_id, send = await begun(app, a, b, None)
                for ev in sent:
                    await send("room.act", a, ev=ev, nextSeat=0, turnEnd=False)

                async def then(*steps):
                    for who, kind, more in steps:
                        await send(kind, who, **more)
                    return store.room(room_id)["log"]
                return then

            hers, his = typed(60), {**typed(26), "by": 0}
            then = await after(typed(60), typed(26))
            assert await then() == [hers, his]
            # another score in its place is no more hers to enter; without her own before it, it is; and it can go
            assert await then((a, "room.edit", {"index": 1, "ev": typed(180)})) == [hers, {**typed(180), "by": 0}]
            assert await then((a, "room.undo", {"index": 0})) == [typed(180)]
            then = await after(typed(60), typed(26))
            assert await then((a, "room.undo", {})) == [hers]
            # one that was hers can turn into his, too
            then = await after(typed(60), typed(26), typed(45))
            assert await then() == [hers, his, typed(45)]
            assert await then((a, "room.undo", {"index": 1})) == [hers, {**typed(45), "by": 0}]
            # and so by a correction, which the other player says yes to
            for index, ev, log in ((1, typed(5, 1), [hers, {**typed(5, 3), "by": 0}]), (0, None, [typed(26)])):
                room_id, send = await begun(app, a, b, None)
                await send("room.act", a, ev=typed(60), nextSeat=0, turnEnd=False)
                await send("room.act", a, ev=typed(26), nextSeat=1, turnEnd=True)
                await send("room.correct.req", a, reqId="r", index=index, ev=ev, nextSeat=1)
                await send("room.correct.res", b, reqId="r", accept=True)
                assert store.room(room_id)["log"] == log
            await app.state.rooms.close()
    asyncio.run(run())


def test_a_typed_visit_is_three_darts():
    """Unless it finishes the leg, whatever the app says of it; here each says one dart every time."""
    async def run():
        for kind in ("random", None):
            with tempfile.TemporaryDirectory() as tmp:
                app, _, (a, b, _) = a_site(tmp)
                store = app.state.store
                room_id, send = await begun(app, a, b, kind, legs=1)
                for ev in LEG:
                    await send("room.act", ev=typed(ev["total"], 1))
                log = [typed(ev["total"], 3) for ev in LEG[:4]] + [typed(141, 1)]
                assert store.room(room_id)["log"] == log == [m["ev"] for m in send.got(b) if m["type"] == "room.ev"]
                assert await send("room.confirm", b, winnerSeat=0) == ("finished", 5)
                assert {r["account_id"]: (r["points"], r["darts"]) for r in kept(store)} == {a: (501, 7), b: (160, 6)}
                # one put right after it was sent is no different
                room_id, send = await begun(app, a, b, kind)
                await send("room.act", ev=typed(60, 1), holdMs=5000)
                await send("room.edit", index=0, ev=typed(45, 2), turnEnd=True, nextSeat=1, holdMs=5000)
                assert store.room(room_id)["log"] == [typed(45, 3)]
                await app.state.rooms.close()
    asyncio.run(run())


def main():
    test_whole_legs_by_hand()
    test_the_host_counts_as_the_app_does()
    test_an_ordinary_log_stays_as_it_is()
    test_the_average_is_kept_as_a_match_ends()
    test_it_looks_back_over_600_darts()
    test_a_match_ends_whatever_happens_here()
    test_a_match_nobody_came_back_to()
    test_off_is_as_it_was()
    test_a_database_from_before_this()
    test_stars_for_the_matchmaker()
    test_stars_that_show()
    test_nobody_can_tell_who_gave_what()
    test_what_nobody_needs_goes()
    test_the_host_goes_round()
    test_who_not_to_meet_again()
    test_who_they_met()
    test_what_is_typical()
    test_giving_stars()
    test_which_matches_have_stars()
    test_stars_that_show_stay()
    test_stars_twice_at_once_and_too_many()
    test_stars_with_the_feature_off()
    test_a_match_played_through()
    test_no_stars_on_the_way_out()
    test_an_app_that_enters_both_players_visits()
    test_whose_it_was_after_a_change()
    test_a_typed_visit_is_three_darts()
    print("online form tests ok")


if __name__ == "__main__":
    main()
