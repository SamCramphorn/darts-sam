# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only

"""Online tournaments: the bracket, who may see and manage one, results from
linked rooms, scheduled starts and account deletion (server/tournaments.py,
server/fixtures.py).
Run: python -m tests.test_online_tournaments
"""
import asyncio
import json
import random
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import threading
import time
from pathlib import Path

sys.modules["cv2"] = None
sys.modules["numpy"] = None

from fastapi.testclient import TestClient  # noqa: E402

from server import auth, db, fixtures, host, hoststore, rooms, tournaments, x01  # noqa: E402

NAMES = ["Ann", "Bob", "Cat", "Dan", "Eve"]
API = "/api/online-tournaments"


def check(credential, client_id):
    if credential not in NAMES:
        raise auth.Rejected("no")
    return {"sub": f"g-{credential}", "email": f"{credential.lower()}@example.com", "name": credential}


class Sock:
    def __init__(self):
        self.sent = []

    async def send_text(self, text):
        self.sent.append(json.loads(text))


def make_app(folder):
    return host.create(folder, {"google_client_id": "client-123", "dev": True}, check_google=check)


def signin(app, name):
    c = TestClient(app)
    r = c.post("/auth/google", json={"credential": name})
    assert r.status_code == 200, r.text
    return c, r.json()["account"]


def people(app, n=4):
    out = [signin(app, name) for name in NAMES[:n]]
    return [c for c, _ in out], [a for _, a in out]


def ok(response):
    assert response.status_code == 200, (response.status_code, response.text)
    return response.json()


def view(client, tid):
    return ok(client.get(f"{API}/{tid}"))["tournament"]


def made(clients, **fields):
    """A tournament of the first client's, joined by the rest."""
    t = ok(clients[0].post(API, json={"name": "Friday", **fields}))["tournament"]
    for c in clients[1:]:
        ok(c.post(f"{API}/join", json={"code": t["code"]}))
    return t["id"]


async def throwing(app, room_id):
    """Both boards in the lobby, and the host has started: they throw for the bull."""
    hub, store = app.state.rooms, app.state.store
    room = store.room(room_id)
    ids = [s["controllerAccountId"] for s in room["seats"]]
    socks = [Sock(), Sock()]
    for aid, sock in zip(ids, socks):
        await hub.handle_message(aid, sock, json.dumps({"type": "room.sub", "roomId": room_id}))
    await hub.start_room(room["hostId"], room_id)
    assert store.room(room_id)["bull"]["round"] == 1 and store.room(room_id)["status"] == "lobby"
    return ids, socks


async def playing(app, room_id):
    """The match under way: the second seat was closest to the bull, so it is now the first.
    Gives back the accounts and their boards in the new order."""
    ids, socks = await throwing(app, room_id)
    for aid, sock, y in zip(ids, socks, (50.0, 1.0)):
        await app.state.rooms.handle_message(aid, sock, json.dumps({
            "type": "room.bull.dart", "roomId": room_id, "round": 1,
            "ev": {"t": "dart", "seg": 20 if y > 20 else 25, "mult": 1 if y > 20 else 2, "x": 0.0, "y": y}}))
    room = app.state.store.room(room_id)
    ids, socks = ids[::-1], socks[::-1]
    assert room["status"] == "playing" and [s["controllerAccountId"] for s in room["seats"]] == ids
    return ids, socks


async def throw(app, room_id, boards, ev, **claims):
    """One event from whoever's turn it is. boards: {account id: its board}. claims: what that app says of it."""
    room = app.state.store.room(room_id)
    who = room["seats"][room["turnSeat"]]["controllerAccountId"]
    await app.state.rooms.handle_message(who, boards[who], json.dumps(
        {"type": "room.act", "roomId": room_id, "baseSeq": room["seq"], "ev": ev, **claims}))
    return who


async def throw_legs(app, room_id, boards, winners):
    """Whole legs, in typed totals, each won by the account named for it."""
    app.state.rooms.ws_rate = 10_000
    for winner in winners:
        left = app.state.store.room(room_id)["opts"]["start"]
        while left:
            room = app.state.store.room(room_id)
            if room["seats"][room["turnSeat"]]["controllerAccountId"] == winner:
                total = 180 if left > 180 + 1 else left
                left -= total
            else:
                total = 1
            await throw(app, room_id, boards, {"t": "visit", "total": total, "darts": 3})


async def confirm(app, room_id, boards):
    """Each app's word on the end, as they send it by themselves."""
    for aid, sock in boards.items():
        room = app.state.store.room(room_id)
        await app.state.rooms.handle_message(aid, sock, json.dumps(
            {"type": "room.confirm", "roomId": room_id, "seq": room["seq"], "winnerSeat": room["winnerSeat"]}))


def legs_of(app, room_id):
    return app.state.store.room(room_id)["opts"]["legs"]


def my_slot(room):
    return room["opts"]["fixture"]["slot"]


async def win(app, room_id, account_id):
    """The room played to its end, won by account_id, and confirmed by both boards."""
    boards = dict(zip(*await playing(app, room_id)))
    await throw_legs(app, room_id, boards, [account_id] * legs_of(app, room_id))
    assert app.state.store.room(room_id)["status"] == "confirming"
    await confirm(app, room_id, boards)
    assert app.state.store.room(room_id)["status"] == "finished"


def my_match(client, tid):
    t = view(client, tid)
    return next((m for m in t["matches"] if m["mine"]), None)


def open_match(client, tid):
    m = my_match(client, tid)
    return ok(client.post(f"{API}/{tid}/play", json={"slot": m["slot"]}))["roomId"]


def sides(clients, tid):
    """{entrant n: (client, account id)}"""
    return {view(c, tid)["me"]: c for c in clients}


def test_draw():
    for n in range(2, 17):
        b = tournaments.draw(list(range(1, n + 1)), 2, 3)
        size = len(b["slots"]) + 1
        assert size >= n and size < 2 * n or size == 2
        first = [s for s in b["slots"] if s["round"] == 0]
        assert sorted(x for s in first for x in (s["a"], s["b"]) if x != "bye") == list(range(1, n + 1))
        assert all((s["a"], s["b"]) != ("bye", "bye") for s in first)
        assert b["rounds"][-1]["legs"] == 3
        for s in first:  # a bye is decided at once
            assert (s["winner"] is not None) == ("bye" in (s["a"], s["b"]))


def test_members_and_organiser():
    with tempfile.TemporaryDirectory() as tmp:
        app = make_app(Path(tmp))
        clients, accounts = people(app, 5)
        ann, bob, cat, dan, eve = clients
        t = ok(ann.post(API, json={"name": "  Pub   night ", "maxPlayers": 4}))["tournament"]
        tid, code = t["id"], t["code"]
        assert t["name"] == "Pub night" and t["organiser"] and t["me"] == 1 and len(code) == 6
        assert bob.get(f"{API}/{tid}").status_code == 404
        assert TestClient(app).get(API).status_code == 401
        assert bob.post(f"{API}/{tid}/register").status_code == 404  # the id alone lets nobody in
        assert bob.post(f"{API}/join", json={"code": "ZZZZZZ"}).status_code == 404
        for c in (bob, cat, dan):
            joined = ok(c.post(f"{API}/join", json={"code": code.lower()}))["tournament"]
            assert not joined["organiser"]
        ok(bob.post(f"{API}/join", json={"code": code}))  # again: no second place
        assert len(view(ann, tid)["entrants"]) == 4
        assert eve.post(f"{API}/join", json={"code": code}).status_code == 409  # full
        for path, body in (("start", None), ("cancel", None), ("remove", {"n": 1}), ("award", {"slot": 0, "winner": 1})):
            assert bob.post(f"{API}/{tid}/{path}", json=body).status_code == 403, path
        shown = json.dumps(view(bob, tid))
        for a in accounts:
            assert a["id"] not in shown and "@example.com" not in shown
        ok(dan.post(f"{API}/{tid}/unregister"))
        assert dan.get(f"{API}/{tid}").status_code == 404
        assert len(ok(bob.get(API))["tournaments"]) == 1 and not ok(eve.get(API))["tournaments"]
        ok(ann.post(f"{API}/{tid}/remove", json={"n": 2}))
        assert [e["name"] for e in view(ann, tid)["entrants"]] == ["Ann", "Cat"]
        ok(ann.post(f"{API}/{tid}/cancel"))
        assert view(cat, tid)["status"] == "cancelled" and view(cat, tid)["code"] is None
        assert eve.post(f"{API}/join", json={"code": code}).status_code == 404


def test_four_play_it_out():
    with tempfile.TemporaryDirectory() as tmp:
        folder = Path(tmp)
        app = make_app(folder)
        clients, accounts = people(app)
        tid = made(clients, legs=1, finalLegs=2, start=301)
        assert clients[0].post(API, json={"name": "x", "legs": 99}).status_code == 422
        ok(clients[0].post(f"{API}/{tid}/start"))
        assert clients[0].post(f"{API}/{tid}/start").status_code == 409
        by_n = sides(clients, tid)
        store = app.state.store
        t = view(clients[0], tid)
        semis = [(m["slot"], m["a"], m["b"]) for m in t["matches"]]
        assert [s for s, _, _ in semis] == [0, 1]
        # someone else's match is not mine to play
        other = next(s for s, a, b in semis if t["me"] not in (a, b))
        assert clients[0].post(f"{API}/{tid}/play", json={"slot": other}).status_code == 409
        rooms = {s: open_match(by_n[a], tid) for s, a, _ in semis}
        for s, a, b in semis:
            assert open_match(by_n[b], tid) == rooms[s]  # one room for both
            room = store.room(rooms[s])
            assert room["code"] is None and len(room["seats"]) == 2
            assert room["opts"]["legs"] == 1 and room["opts"]["start"] == 301
            assert room["opts"]["fixture"] == {"kind": "tournament", "ref": tid, "slot": s, "round": 0, "rounds": 2}
            assert room["opts"]["first"] == "bull"
            assert by_n[b].post(f"/api/rooms/{rooms[s]}/seats",
                                json={"action": "add_local", "displayName": "Guest"}).status_code == 409

        # both semi-finals end at the same moment, from two threads: both advance
        for s in rooms:
            asyncio.run(playing(app, rooms[s]))
        winners = [a for _, a, _ in semis]
        account_of = {view(c, tid)["me"]: acc["id"] for c, acc in zip(clients, accounts)}

        def end(slot, n):
            seats = store.room(rooms[slot])["seats"]
            seat = next(x["seat"] for x in seats if x["controllerAccountId"] == account_of[n])
            store.update_room(rooms[slot], status="finished", code=None, winner_seat=seat)

        threads = [threading.Thread(target=end, args=(s, n)) for (s, _, _), n in zip(semis, winners)]
        for th in threads:
            th.start()
        for th in threads:
            th.join()
        final = view(clients[0], tid)["bracket"]["data"]["slots"][2]
        assert [final["a"], final["b"]] == winners

        # the same report again, even with another winner, changes nothing
        end(semis[0][0], semis[0][2])
        assert view(clients[0], tid)["bracket"]["data"]["slots"][2]["a"] == winners[0]

        # the host restarts: the bracket is as it was
        app = make_app(folder)
        clients, accounts = people(app)
        by_n = sides(clients, tid)
        a, b = winners
        room_id = open_match(by_n[a], tid)
        # void: left before Leg 1 ended. Nobody goes through, and it is played again
        store = app.state.store
        async def one_visit():
            ids, socks = await playing(app, room_id)
            await app.state.rooms.handle_message(ids[0], socks[0], json.dumps({
                "type": "room.act", "roomId": room_id, "baseSeq": 0, "ev": {"t": "visit", "total": 60, "darts": 3}}))

        asyncio.run(one_visit())
        ok(by_n[b].post(f"/api/rooms/{room_id}/leave"))
        m = my_match(by_n[a], tid)
        assert m["replay"] and not m["busy"] and not m["there"]
        assert m["slot"] == 2 and m["room"] is None and view(by_n[a], tid)["status"] == "running"
        again = open_match(by_n[a], tid)
        assert again != room_id
        asyncio.run(win(app, again, account_of[b]))
        t = view(by_n[a], tid)
        assert t["status"] == "finished" and t["bracket"]["winner"] == b and t["matches"] == []
        assert t["bracket"]["data"]["slots"][2]["how"] == "played"


def test_lobby_mended_forfeit_and_award():
    with tempfile.TemporaryDirectory() as tmp:
        app = make_app(Path(tmp))
        clients, _ = people(app)
        tid = made(clients)
        ok(clients[0].post(f"{API}/{tid}/start"))
        by_n = sides(clients, tid)
        store = app.state.store
        first, second = view(clients[0], tid)["matches"]
        a, b = by_n[first["a"]], by_n[first["b"]]
        room_id = open_match(a, tid)
        ok(b.post(f"/api/rooms/{room_id}/leave"))  # out of the lobby, then back by Play
        assert len(store.room(room_id)["seats"]) == 1
        assert open_match(b, tid) == room_id and len(store.room(room_id)["seats"]) == 2
        # the host is not there: whoever is can start it
        assert store.room(room_id)["hostId"] == store.room(room_id)["seats"][1]["controllerAccountId"]
        ok(b.post(f"/api/rooms/{room_id}/leave"))  # the host leaves it: handed to the other, and kept
        room = store.room(room_id)
        assert room["status"] == "lobby" and [s["controllerAccountId"] for s in room["seats"]] == [room["hostId"]]
        assert not my_match(a, tid)["replay"] and open_match(a, tid) == room_id
        # left while they throw for the bull: no match was played, so it is still to play, not a replay
        assert open_match(b, tid) == room_id
        asyncio.run(throwing(app, room_id))
        ok(a.post(f"/api/rooms/{room_id}/leave"))
        assert store.room(room_id)["status"] == "abandoned" and store.room(room_id)["winnerSeat"] is None
        m = my_match(b, tid)
        assert m["slot"] == first["slot"] and m["room"] is None and not m["replay"]
        room_id = open_match(a, tid)
        for c in (a, b):  # both leave: the room goes, and Play makes another
            ok(c.post(f"/api/rooms/{room_id}/leave"))
        assert store.room(room_id)["status"] == "abandoned"
        assert open_match(a, tid) != room_id

        # leaving after Leg 1 gives it to the one who stayed
        room_id = open_match(a, tid)

        async def forfeit():
            boards = dict(zip(*await playing(app, room_id)))
            await throw_legs(app, room_id, boards, [next(iter(boards))])
            room = store.room(room_id)
            leaver = next(s["controllerAccountId"] for s in room["seats"] if s["displayName"] ==
                          view(b, tid)["entrants"][first["b"] - 1]["name"])
            await app.state.rooms.leave_room(leaver, room_id)

        asyncio.run(forfeit())
        slot = view(a, tid)["bracket"]["data"]["slots"][first["slot"]]
        assert slot["winner"] == first["a"] and slot["how"] == "forfeit"

        # the organiser awards the other one, and its room is closed with nothing counted against anyone
        room_id = open_match(by_n[second["a"]], tid)
        asyncio.run(playing(app, room_id))
        assert clients[0].post(f"{API}/{tid}/award", json={"slot": second["slot"], "winner": 99}).status_code == 409
        t = ok(clients[0].post(f"{API}/{tid}/award", json={"slot": second["slot"], "winner": second["b"]}))["tournament"]
        assert store.room(room_id)["status"] == "abandoned"
        winner_name = next(e["name"] for e in t["entrants"] if e["id"] == second["b"])
        assert store.room(room_id)["opts"]["closed"] == {"by": "award", "winner": winner_name}
        assert t["bracket"]["data"]["slots"][second["slot"]]["winner"] == second["b"]
        with store.connect() as c:
            assert c.execute("SELECT SUM(matches_dnf) FROM account_profiles").fetchone()[0] == 1  # the leaver's only
        assert clients[0].post(f"{API}/{tid}/award",
                               json={"slot": second["slot"], "winner": second["a"]}).status_code == 409


def test_scheduled():
    with tempfile.TemporaryDirectory() as tmp:
        folder = Path(tmp)
        app = make_app(folder)
        clients, accounts = people(app, 5)
        cups, store = app.state.tournaments, app.state.store
        now = db.now_ms()
        start = now + 3600_000
        assert clients[0].post(API, json={"name": "x", "startsAt": now - 1}).status_code == 400
        tid = made(clients[:4], startsAt=start, maxPlayers=4, name="Sunday")
        t = view(clients[0], tid)
        assert t["startsAt"] == start and t["checkinOpensAt"] == start - 15 * 60_000
        assert clients[4].post(f"{API}/join", json={"code": t["code"]}).status_code == 409  # cap
        assert clients[0].post(f"{API}/{tid}/start").status_code == 409
        assert clients[0].post(f"{API}/{tid}/checkin").status_code == 409  # too early
        opens = t["checkinOpensAt"]
        for when in (opens - 1, start):
            try:
                cups.check_in(accounts[0]["id"], tid, when)
                raise AssertionError("checked in outside the window")
            except tournaments.Refused:
                pass
        for a in accounts[:3]:  # Dan doesn't turn up
            cups.check_in(a["id"], tid, opens)
        cups.sweep(start - 1)
        assert view(clients[0], tid)["status"] == "open"

        # the host was down at the start time: the first sweep after it starts the tournament
        app = make_app(folder)
        cups, store = app.state.tournaments, app.state.store
        clients, accounts = people(app, 5)
        cups.sweep(start + 5)
        t = view(clients[0], tid)
        assert t["status"] == "running" and t["code"] is None
        first = [s for s in t["bracket"]["data"]["slots"] if s["round"] == 0]
        dan = next(e["id"] for e in t["entrants"] if e["name"] == "Dan")
        assert dan not in [x for s in first for x in (s["a"], s["b"])]
        assert sum("bye" in (s["a"], s["b"]) for s in first) == 1
        live = [m for m in view(clients[0], tid)["matches"] if m["room"]]
        assert len(live) == 1 and len(t["matches"]) == 1  # the round's room is made, with no one asking
        with store.connect() as c:
            rooms = c.execute("SELECT COUNT(*) FROM online_matches").fetchone()[0]
        bracket = t["bracket"]["data"]["slots"]
        cups.sweep(start + 10)
        cups.sweep(start + 20)
        assert view(clients[0], tid)["bracket"]["data"]["slots"] == bracket
        with store.connect() as c:
            assert c.execute("SELECT COUNT(*) FROM online_matches").fetchone()[0] == rooms == 1
        by_name = dict(zip(NAMES, clients))
        ids = dict(zip(NAMES, (a["id"] for a in accounts)))
        room_id = next(m for c in clients[:3] for m in view(c, tid)["matches"] if m["mine"])["room"]["id"]
        winner = store.room(room_id)["seats"][0]["controllerAccountId"]
        asyncio.run(win(app, room_id, winner))
        cups.sweep(start + 30)  # the final's room, once both are known
        t = view(by_name["Ann"], tid)
        assert [m["slot"] for m in t["matches"]] == [2] and t["matches"][0]["room"]
        assert ids  # (kept for reading a failure)

        # too few check in
        later = db.now_ms() + 3600_000
        lonely = made(clients[4:], startsAt=later, name="Quiet")
        cups.check_in(accounts[4]["id"], lonely, later - 1)
        cups.sweep(later)
        t = view(clients[4], lonely)
        assert t["status"] == "cancelled" and t["reason"] == "too_few"


def test_lookup_and_ready_messages():
    with tempfile.TemporaryDirectory() as tmp:
        app = make_app(Path(tmp))
        clients, accounts = people(app, 4)
        ann, bob, cat, dan = clients
        cups, hub = app.state.tournaments, app.state.rooms
        t = ok(ann.post(API, json={"name": "Friday", "maxPlayers": 2}))["tournament"]
        url = f"{API}/code/{t['code'].lower()}"
        assert TestClient(app).get(url).status_code == 401
        assert bob.get(f"{API}/code/ZZZZZZ").status_code == 404
        seen = ok(bob.get(url))["tournament"]
        assert seen["name"] == "Friday" and seen["organiser"] == "Ann" and (seen["players"], seen["maxPlayers"]) == (1, 2)
        assert "id" not in seen and "entrants" not in seen and accounts[0]["id"] not in json.dumps(seen)
        ok(bob.post(f"{API}/join", json={"code": t["code"]}))
        assert ok(bob.get(url))["tournament"]["id"] == t["id"]
        ok(ann.post(f"{API}/{t['id']}/start"))
        assert ok(cat.get(url))["tournament"] == {"status": "running"}

        socks = {a["id"]: Sock() for a in accounts[:2]}
        told = lambda aid: [m for m in socks[aid].sent if m["type"] == "cup-ready"]
        ann_id, bob_id = accounts[0]["id"], accounts[1]["id"]

        async def go():
            await cups.announce()  # nobody has a screen open: told later
            await hub.socket_joined(ann_id, socks[ann_id])
            await cups.announce()
            await cups.announce()
            assert len(told(ann_id)) == 1 and not told(bob_id)
            assert told(ann_id)[0]["opponent"] == "Bob" and told(ann_id)[0]["roomId"] is None
            await hub.socket_joined(bob_id, socks[bob_id])
            room_id = await cups.play(ann_id, t["id"], 0)
            await hub.handle_message(ann_id, socks[ann_id], json.dumps({"type": "room.sub", "roomId": room_id}))
            await cups.announce()  # the room has opened: Bob hears again, Ann is in it
            assert len(told(ann_id)) == 1 and told(bob_id)[-1]["roomId"] == room_id
            await cups.announce()
            assert len(told(bob_id)) == 1
            second = Sock()  # a screen opened since (or a line that had died unnoticed) hears it too
            await hub.socket_joined(bob_id, second)
            await cups.announce()
            await cups.announce()
            assert [m["type"] for m in second.sent].count("cup-ready") == 1

        asyncio.run(go())
        assert my_match(bob, t["id"])["there"] is True and my_match(ann, t["id"])["there"] is False  # Ann is in the room
        for _ in range(25):
            dan.get(url)
        assert dan.get(url).status_code == 429


def started(folder, people_n=2, **fields):
    """A tournament under way, and the room of the first player's match."""
    app = make_app(folder)
    clients, accounts = people(app, people_n)
    tid = made(clients, **fields)
    ok(clients[0].post(f"{API}/{tid}/start"))
    return app, clients, accounts, tid, open_match(clients[0], tid)


def test_host_scores_as_the_app_does():
    """x01.py against web/engine.js: the same random logs, after every event of them."""
    if not shutil.which("node"):
        return print("no Node here: the host's score was not compared with the app's")
    rand = random.Random(7)
    beds = [(n, m) for n in range(1, 21) for m in (1, 2, 3)] + [(25, 1), (25, 2), (0, 0)]
    cases = []
    for _ in range(300):
        opts = {"start": rand.choice([301, 501, 701]), "out": rand.choice(["double", "straight"]),
                "legs": rand.randint(1, 2), "sets": 1}
        log = []
        for _ in range(rand.randint(1, 150)):
            kind = rand.choices(["dart", "visit", "next", "bust"], [60, 40, 12, 3])[0]
            if kind == "dart":
                seg, mult = rand.choice(beds)
                log.append({"t": "dart", "seg": seg, "mult": mult})
            elif kind == "visit":
                log.append({"t": "visit", "total": rand.choice([180, 140, 100, 121, 141, 161, 60, 41, 40, 20, 1, 0]),
                            "darts": rand.randint(1, 3)})
            elif kind == "next":
                log.append({"t": "next", **({"force": True} if rand.random() < 0.3 else {})})
            else:
                log.append({"t": "bust"})
        cases.append({"opts": opts, "log": log})
    script = """
        import { compute } from './web/engine.js';
        let text = ''; for await (const part of process.stdin) text += part;
        console.log(JSON.stringify(JSON.parse(text).map(({ opts, log }) => log.map((_, i) => {
          const s = compute({ gameId: 'x01', players: ['a', 'b'], opts, log: log.slice(0, i + 1) });
          return { current: s.current, legs: s.legs, winner: s.winner };
        }))));"""
    done = subprocess.run(["node", "--input-type=module", "-e", script], input=json.dumps(cases), text=True,
                          capture_output=True, cwd=Path(__file__).resolve().parent.parent)
    assert done.returncode == 0, done.stderr
    ended = 0
    for case, theirs in zip(cases, json.loads(done.stdout)):
        for i, theirs_now in enumerate(theirs):
            ours = x01.score(case["opts"], case["log"][:i + 1])
            assert {k: ours[k] for k in theirs_now} == theirs_now, (case["opts"], case["log"][:i + 1], ours, theirs_now)
        ended += theirs[-1]["winner"] is not None
    assert 30 < ended < 300, ended


def test_a_claim_wins_nothing():
    """The host starts a match only with both there, and goes by its own score."""
    with tempfile.TemporaryDirectory() as tmp:
        app, clients, accounts, tid, room_id = started(Path(tmp))
        hub, store = app.state.rooms, app.state.store
        host_id = store.room(room_id)["hostId"]
        other_id = next(a["id"] for a in accounts if a["id"] != host_id)

        async def go():
            boards = {host_id: Sock(), other_id: Sock()}
            await hub.handle_message(host_id, boards[host_id], json.dumps({"type": "room.sub", "roomId": room_id}))
            try:
                await hub.start_room(host_id, room_id)
                raise AssertionError("started with nobody opposite")
            except rooms.RoomConflict:
                pass
            assert store.room(room_id)["status"] == "lobby" and store.room(room_id)["bull"] is None
            boards = dict(zip(*await playing(app, room_id)))
            liar = await throw(app, room_id, boards, {"t": "visit", "total": 1, "darts": 3},
                               finished=True, winnerSeat=0, nextSeat=0, turnEnd=False)
            room = store.room(room_id)
            assert (room["status"], room["winnerSeat"], room["turnSeat"]) == ("playing", None, 1)
            # nor with the other's line down for longer than the grace: the turn is theirs
            other = next(a for a in boards if a != liar)
            await throw(app, room_id, boards, {"t": "visit", "total": 1, "darts": 3})
            await hub.socket_left(other, boards[other])
            seats = store.room(room_id)["seats"]
            for s in seats:
                if s["controllerAccountId"] == other:
                    s["graceUntil"] = db.now_ms() - 1
            store.update_room(room_id, seats=seats)
            await throw(app, room_id, boards, {"t": "visit", "total": 1, "darts": 3},
                        finished=True, winnerSeat=0, nextSeat=0)
            room = store.room(room_id)
            assert (room["status"], room["winnerSeat"], room["turnSeat"]) == ("playing", None, 1)
            await hub.close()

        asyncio.run(go())
        assert view(clients[0], tid)["status"] == "running"


async def dart(app, room_id, boards, seg, mult, **claims):
    return await throw(app, room_id, boards, {"t": "dart", "seg": seg, "mult": mult}, **claims)


async def say(app, room_id, boards, who, kind, **fields):
    await app.state.rooms.handle_message(who, boards[who], json.dumps(
        {"type": kind, "roomId": room_id, "baseSeq": app.state.store.room(room_id)["seq"], **fields}))


def test_a_won_leg_stays_won_when_its_winner_starts_the_next():
    """Winning a leg ends the visit there too, with the pause and without it: Undo stops at the new leg."""
    for hold in (0, 60_000):
        with tempfile.TemporaryDirectory() as tmp:
            app, clients, accounts, tid, room_id = started(Path(tmp), finalLegs=3)
            hub, store = app.state.rooms, app.state.store

            async def go():
                boards = dict(zip(*await playing(app, room_id)))
                first, second = boards
                await throw_legs(app, room_id, boards, [first])
                # Leg 2 is the second player's to start; the first wins it, and starts Leg 3
                start = store.room(room_id)["opts"]["start"]
                left = start
                while left > 40:
                    if await throw(app, room_id, boards, {"t": "visit", "total": 1, "darts": 3}) == first:
                        raise AssertionError("the second player starts Leg 2")
                    total = min(180, left - 40)
                    left -= total
                    await throw(app, room_id, boards, {"t": "visit", "total": total, "darts": 3})
                await throw(app, room_id, boards, {"t": "visit", "total": 1, "darts": 3})
                assert await dart(app, room_id, boards, 20, 2, turnEnd=False, holdMs=hold) == first
                if hold:
                    assert room_id in hub._holds
                    await say(app, room_id, boards, first, "room.handoff")
                room = store.room(room_id)
                assert (room["status"], room["turnSeat"], fixtures.score(room)["legs"]) == ("playing", 0, [2, 0])
                assert hub._visit_state[room_id]["visit_start"] == len(room["log"])
                assert await dart(app, room_id, boards, 20, 3, turnEnd=True) == first  # one dart ends no visit
                assert store.room(room_id)["turnSeat"] == 0
                await say(app, room_id, boards, first, "room.undo")
                await say(app, room_id, boards, first, "room.undo")  # nothing more of this visit
                await say(app, room_id, boards, first, "room.edit", index=len(room["log"]) - 1,
                          ev={"t": "dart", "seg": 1, "mult": 1})
                after = store.room(room_id)
                assert after["log"] == room["log"] and fixtures.score(after)["legs"] == [2, 0]
                await hub.close()

            asyncio.run(go())


def test_a_dart_changed_into_a_bust_takes_the_later_ones_with_it():
    """In a tournament's match as in any other: they never count for the next player."""
    with tempfile.TemporaryDirectory() as tmp:
        app, clients, accounts, tid, room_id = started(Path(tmp))
        hub, store = app.state.rooms, app.state.store
        treble = {"t": "dart", "seg": 20, "mult": 3}

        async def go():
            boards = dict(zip(*await playing(app, room_id)))
            hub.ws_rate = 10_000
            first, second = boards
            left = store.room(room_id)["opts"]["start"]
            while left > 50:
                total = min(180, left - 50)
                left -= total
                await throw(app, room_id, boards, {"t": "visit", "total": total, "darts": 3})
                await throw(app, room_id, boards, {"t": "visit", "total": 1, "darts": 3})
            before = store.room(room_id)["log"]
            # during the visit
            await dart(app, room_id, boards, 10, 1)
            await dart(app, room_id, boards, 10, 1)
            await say(app, room_id, boards, first, "room.edit", index=len(before), ev=treble, cut=True, turnEnd=False)
            room = store.room(room_id)
            assert room["log"] == before + [treble] and room["turnSeat"] == 1
            assert fixtures.score(room)["current"] == 1
            # after it, and agreed to
            await throw(app, room_id, boards, {"t": "visit", "total": 1, "darts": 3})
            before = store.room(room_id)["log"]
            for _ in range(3):
                await dart(app, room_id, boards, 10, 1)
            assert store.room(room_id)["turnSeat"] == 1
            await say(app, room_id, boards, first, "room.correct.req", reqId="r1", index=len(before), ev=treble,
                      cut=True, nextSeat=0)
            await say(app, room_id, boards, second, "room.correct.res", reqId="r1", accept=True)
            room = store.room(room_id)
            assert room["log"] == before + [treble] and room["turnSeat"] == 1
            await hub.close()

        asyncio.run(go())


def test_a_loser_gets_no_replay():
    """A leg is a leg without the loser's app saying so, and the end is no matter for a dispute."""
    with tempfile.TemporaryDirectory() as tmp:
        app, clients, accounts, tid, room_id = started(Path(tmp), 4)
        hub, store = app.state.rooms, app.state.store

        async def leaves():
            boards = dict(zip(*await playing(app, room_id)))
            winner, loser = boards
            await throw_legs(app, room_id, boards, [winner])  # and nobody sends a room.leg
            await hub.leave_room(loser, room_id)
            return winner

        winner = asyncio.run(leaves())
        room = store.room(room_id)
        assert room["seats"][room["winnerSeat"]]["controllerAccountId"] == winner
        assert view(clients[0], tid)["bracket"]["data"]["slots"][my_slot(room)]["how"] == "forfeit"

        m = view(clients[0], tid)["matches"][0]
        second = open_match(sides(clients, tid)[m["a"]], tid)

        async def disputes():
            boards = dict(zip(*await playing(app, second)))
            winner, loser = boards
            await throw_legs(app, second, boards, [winner] * legs_of(app, second))
            room = store.room(second)
            for aid, says in ((winner, room["winnerSeat"]), (loser, 1 - room["winnerSeat"])):
                await hub.handle_message(aid, boards[aid], json.dumps(
                    {"type": "room.confirm", "roomId": second, "seq": room["seq"], "winnerSeat": says}))
            return winner

        winner = asyncio.run(disputes())
        room = store.room(second)
        assert room["status"] == "finished" and room["seats"][room["winnerSeat"]]["controllerAccountId"] == winner
        assert view(clients[0], tid)["bracket"]["data"]["slots"][my_slot(room)]["how"] == "played"


def test_leaving_once_it_is_won():
    """The winner (or the loser) goes before the other's app has confirmed the end: it stands."""
    for goes in (0, 1):
        with tempfile.TemporaryDirectory() as tmp:
            app, clients, accounts, tid, room_id = started(Path(tmp))
            store = app.state.store

            async def go():
                boards = dict(zip(*await playing(app, room_id)))
                await throw_legs(app, room_id, boards, [next(iter(boards))] * legs_of(app, room_id))
                assert store.room(room_id)["status"] == "confirming"
                await app.state.rooms.leave_room(list(boards)[goes], room_id)
                assert list(boards.values())[1 - goes].sent[-1]["room"]["status"] == "finished"
                return next(iter(boards))

            winner = asyncio.run(go())
            t = view(clients[0], tid)
            assert t["status"] == "finished" and t["bracket"]["data"]["slots"][0]["how"] == "played"
            account_of = {view(c, tid)["me"]: a["id"] for c, a in zip(clients, accounts)}
            assert account_of[t["bracket"]["winner"]] == winner
            with store.connect() as c:
                assert c.execute("SELECT SUM(matches_dnf) FROM account_profiles").fetchone()[0] == 0


def test_restart_while_confirming():
    """A result reported but not yet confirmed when the host restarts, and nobody comes back:
    the room still ends, and the winner goes through."""
    with tempfile.TemporaryDirectory() as tmp:
        folder = Path(tmp)
        app = make_app(folder)
        clients, _ = people(app, 2)
        tid = made(clients)
        ok(clients[0].post(f"{API}/{tid}/start"))
        room_id = open_match(clients[0], tid)

        async def report():
            boards = dict(zip(*await playing(app, room_id)))
            await throw_legs(app, room_id, boards, [next(iter(boards))] * legs_of(app, room_id))
            await app.state.rooms.close()

        asyncio.run(report())
        assert app.state.store.room(room_id)["status"] == "confirming"

        app = host.create(folder, {"google_client_id": "client-123", "dev": True}, check_google=check,
                          room_confirm=0.05)
        clients, _ = people(app, 2)

        async def later():
            await app.state.rooms.sweep_idle()  # as the host starts: there is still time to come back
            await asyncio.sleep(0.2)
            assert app.state.store.room(room_id)["status"] == "confirming"
            await app.state.rooms.sweep_idle(now_ms=db.now_ms() + int(rooms.GRACE_SECONDS * 1000) + 1000)
            await asyncio.sleep(0.2)

        asyncio.run(later())
        assert app.state.store.room(room_id)["status"] == "finished"
        assert view(clients[0], tid)["status"] == "finished"


def test_removed_and_left():
    with tempfile.TemporaryDirectory() as tmp:
        app = make_app(Path(tmp))
        clients, _ = people(app, 5)
        ann, bob, cat, dan, eve = clients
        tid = made([ann, bob, cat])
        code = view(ann, tid)["code"]
        ok(ann.post(f"{API}/{tid}/remove", json={"n": 2}))
        assert bob.get(f"{API}/{tid}").status_code == 404 and not ok(bob.get(API))["tournaments"]
        assert bob.post(f"{API}/join", json={"code": code}).status_code == 403  # out is out
        ok(cat.post(f"{API}/{tid}/unregister"))
        ok(dan.post(f"{API}/join", json={"code": code}))
        ok(ann.post(f"{API}/{tid}/remove", json={"n": 3}))  # the x beside Cat, on a screen from before she left
        assert [(e["id"], e["name"]) for e in view(ann, tid)["entrants"]] == [(1, "Ann"), (4, "Dan")]
        ok(cat.post(f"{API}/join", json={"code": code}))  # she may come back, as who she was
        assert view(cat, tid)["me"] == 3
        ok(dan.delete("/api/me"))
        ok(eve.post(f"{API}/join", json={"code": code}))
        assert [e["id"] for e in view(eve, tid)["entrants"]] == [1, 3, 5]
        ok(ann.post(f"{API}/{tid}/remove", json={"n": 1}))  # the organiser themselves: they only left
        ok(ann.post(f"{API}/{tid}/register"))
        assert ann.post(f"{API}/{tid}/remove", json={"n": 2 ** 70}).status_code == 422
        ok(ann.post(f"{API}/{tid}/start"))
        t = view(ann, tid)
        assert sorted(x for s in t["bracket"]["data"]["slots"] if s["round"] == 0 for x in (s["a"], s["b"])
                      if x != "bye") == [1, 3, 5] and len(t["entrants"]) == 3


def test_play_counts_as_making_a_room():
    """Play and both leaving, over and over: as limited as making rooms is. Going back to one is not counted."""
    with tempfile.TemporaryDirectory() as tmp:
        app, clients, _, tid, _ = started(Path(tmp))  # (the first of the ten)
        for i in range(10):
            for c in clients * 3:
                room_id = open_match(c, tid)
            for c in clients:
                ok(c.post(f"/api/rooms/{room_id}/leave"))
            if i < 9:
                open_match(clients[0], tid)
        assert clients[0].post(f"{API}/{tid}/play", json={"slot": 0}).status_code == 429
        assert clients[0].post("/api/rooms", json={"gameId": "x01"}).status_code == 429


def test_room_and_link_are_made_together():
    """If the link can't be written there is no room either: nobody is left in one the bracket doesn't know."""
    with tempfile.TemporaryDirectory() as tmp:
        app = make_app(Path(tmp))
        clients, accounts = people(app, 2)
        tid = made(clients)
        ok(clients[0].post(f"{API}/{tid}/start"))
        store = app.state.store
        with store.connect() as c:
            c.execute("""CREATE TRIGGER stop BEFORE INSERT ON room_fixtures
                         BEGIN SELECT RAISE(ABORT, 'the disk is full'); END""")
        try:
            asyncio.run(app.state.tournaments.play(accounts[0]["id"], tid, 0))
            raise AssertionError("it was made")
        except sqlite3.DatabaseError:
            pass
        with store.connect() as c:
            assert c.execute("SELECT COUNT(*) FROM online_matches").fetchone()[0] == 0
            c.execute("DROP TRIGGER stop")
        assert store.room(open_match(clients[0], tid))["code"] is None


class DeadSock(Sock):
    """A line that closes under the host's feet, as both do when it stops."""
    closed = False

    async def send_text(self, text):
        if self.closed:
            raise RuntimeError("closed")
        await super().send_text(text)


def test_restart_in_a_match():
    """The host stops in the middle of a match and only one player comes back: they are the one who goes through."""
    for clean in (True, False):
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            app, clients, accounts, tid, room_id = started(folder)
            store = app.state.store

            async def stops():
                hub = app.state.rooms
                ids, _ = await playing(app, room_id)
                boards = {aid: DeadSock() for aid in ids}
                for aid, sock in boards.items():
                    await hub.handle_message(aid, sock, json.dumps({"type": "room.sub", "roomId": room_id}))
                await throw_legs(app, room_id, boards, ids[:1])
                hub._subs[room_id] = {s: a for s, a in hub._subs[room_id].items() if s in boards.values()}
                if clean:  # both lines close at once: tidying the first away can't write to the second
                    for sock in boards.values():
                        sock.closed = True
                    for aid, sock in boards.items():
                        await hub.socket_left(aid, sock)
                    assert not any(s["connected"] for s in store.room(room_id)["seats"])
                await hub.close()
                return ids

            ids = asyncio.run(stops())
            app = host.create(folder, {"google_client_id": "client-123", "dev": True}, check_google=check, room_grace=0.2)
            with TestClient(app):  # the app's own start
                room = app.state.store.room(room_id)
                assert not any(s["connected"] for s in room["seats"]) and all(s["graceUntil"] for s in room["seats"])

                async def one_returns():
                    hub = app.state.rooms
                    await hub.handle_message(ids[1], Sock(), json.dumps({"type": "room.sub", "roomId": room_id}))
                    try:
                        await hub.claim_forfeit(ids[1], room_id)
                        raise AssertionError("no time to come back")
                    except rooms.RoomConflict:
                        pass
                    await asyncio.sleep(0.25)
                    await hub.claim_forfeit(ids[1], room_id)

                asyncio.run(one_returns())
            room = app.state.store.room(room_id)
            assert room["status"] == "abandoned" and room["seats"][room["winnerSeat"]]["controllerAccountId"] == ids[1]


def test_restart_confirms_by_itself():
    """A reported result moves the bracket on after a restart, though neither player opens the app again."""
    with tempfile.TemporaryDirectory() as tmp:
        folder = Path(tmp)
        app, _, accounts, tid, room_id = started(folder)

        async def report():
            boards = dict(zip(*await playing(app, room_id)))
            await throw_legs(app, room_id, boards, [next(iter(boards))] * legs_of(app, room_id))
            await app.state.rooms.close()

        asyncio.run(report())
        app = host.create(folder, {"google_client_id": "client-123", "dev": True}, check_google=check,
                          room_grace=0.1, room_confirm=0.05)
        with TestClient(app):
            end = time.time() + 5
            while app.state.store.room(room_id)["status"] == "confirming" and time.time() < end:
                time.sleep(0.02)
        assert app.state.store.room(room_id)["status"] == "finished"
        assert app.state.tournaments.view(accounts[0]["id"], tid, db.now_ms())["status"] == "finished"


def test_account_deletion_and_upgrade():
    with tempfile.TemporaryDirectory() as tmp:
        folder = Path(tmp)
        app = make_app(folder)
        clients, accounts = people(app)
        waiting = made(clients, name="Waiting")
        tid = made(clients, name="Going")
        ok(clients[0].post(f"{API}/{tid}/start"))
        by_n = sides(clients, tid)
        first = view(clients[0], tid)["matches"][0]
        a_n, b_n = first["a"], first["b"]
        room_id = open_match(by_n[a_n], tid)
        gone = by_n[b_n]
        other_clients = [c for c in clients if c is not gone]
        ok(gone.delete("/api/me"))
        t = view(other_clients[0], tid)
        assert t["bracket"]["data"]["slots"][first["slot"]]["winner"] == a_n
        assert next(e for e in t["entrants"] if e["id"] == b_n)["gone"]
        assert app.state.store.room(room_id) is None or app.state.store.room(room_id)["status"] == "abandoned"
        assert len(view(other_clients[0], waiting)["entrants"]) == 3

        # the organiser goes: another entrant takes it over
        if clients[0] is not gone:
            ok(clients[0].delete("/api/me"))
        rest = [c for c in other_clients if c is not clients[0]]
        assert sum(view(c, waiting)["organiser"] for c in rest) == 1

        # a database from before tournaments gets the tables; its accounts and rooms are kept
        store = app.state.store
        with store.connect() as c:
            c.executescript("DROP TABLE tournament_entrants; DROP TABLE online_tournaments; DROP TABLE room_fixtures;")
            before = c.execute("SELECT COUNT(*) FROM accounts").fetchone()[0]
        upgraded = hoststore.Store(folder)
        with upgraded.connect() as c:
            assert c.execute("SELECT COUNT(*) FROM online_tournaments").fetchone()[0] == 0
            assert c.execute("SELECT COUNT(*) FROM accounts").fetchone()[0] == before


def test_a_closed_room_names_no_winner():
    """Awarded or cancelled while the result waits to be confirmed: the apps must not save the claimed win."""
    for how in ("award", "cancel"):
        with tempfile.TemporaryDirectory() as tmp:
            app, clients, accounts, tid, room_id = started(Path(tmp), legs=1, finalLegs=1, start=301)
            store = app.state.store

            async def won():
                boards = dict(zip(*await playing(app, room_id)))
                await throw_legs(app, room_id, boards, [accounts[0]["id"]])

            asyncio.run(won())
            assert store.room(room_id)["status"] == "confirming" and store.room(room_id)["winnerSeat"] is not None
            ok(clients[0].post(f"{API}/{tid}/{how}", json={"slot": 0, "winner": 2} if how == "award" else None))
            room = store.room(room_id)
            assert room["status"] == "abandoned" and room["winnerSeat"] is None, (how, room)
            assert view(clients[0], tid)["bracket"]["winner"] == (2 if how == "award" else None)


def test_a_lobby_holds_only_who_opened_it():
    """An opponent's Play seats a player in a room; until they open it they are as free as before."""
    with tempfile.TemporaryDirectory() as tmp:
        app, clients, accounts, tid, room_id = started(Path(tmp))
        ann, bob = clients
        (ann_id, bob_id), store, hub = [a["id"] for a in accounts], app.state.store, app.state.rooms
        sub = json.dumps({"type": "room.sub", "roomId": room_id})
        ann_sock, bob_sock = Sock(), Sock()
        assert store.active_room_for(bob_id) is None and store.active_room_for(ann_id) is None
        friendly = ok(bob.post("/api/rooms", json={"gameId": "x01"}))["room"]["id"]  # Bob plays something else

        async def go():
            await hub.handle_message(ann_id, ann_sock, sub)
            await hub.handle_message(bob_id, bob_sock, sub)  # not from two rooms at once
        asyncio.run(go())
        assert store.active_room_for(ann_id)["id"] == room_id
        assert ann.post("/api/rooms", json={"gameId": "x01"}).status_code == 409  # she is in hers
        assert bob_sock.sent[-1]["type"] == "room.err" and bob_sock.sent[-1]["code"] == "conflict"
        assert not hub.connected(room_id, bob_id) and store.active_room_for(bob_id)["id"] == friendly
        assert my_match(ann, tid)["busy"] and not my_match(bob, tid)["busy"]

        # it is Bob who is told of his other room, and Ann can still open hers
        refused = bob.post(f"{API}/{tid}/play", json={"slot": 0})
        assert refused.status_code == 409 and refused.json()["detail"] == "You are already in another active room."
        ok(bob.post(f"/api/rooms/{room_id}/leave"))
        assert len(store.room(room_id)["seats"]) == 1
        assert open_match(ann, tid) == room_id and len(store.room(room_id)["seats"]) == 2
        assert store.active_room_for(bob_id)["id"] == friendly  # seated again, and still not held

        ok(bob.post(f"/api/rooms/{friendly}/leave"))
        assert open_match(bob, tid) == room_id
        asyncio.run(hub.handle_message(bob_id, bob_sock, sub))
        assert store.active_room_for(bob_id)["id"] == room_id
        assert bob.post("/api/rooms", json={"gameId": "x01"}).status_code == 409


def test_an_idle_match_ends():
    """Closed by both a day ago: nobody wins, nobody is marked, and both can play again."""
    with tempfile.TemporaryDirectory() as tmp:
        app, clients, accounts, tid, room_id = started(Path(tmp))
        store, hub = app.state.store, app.state.rooms

        async def go():
            boards = dict(zip(*await playing(app, room_id)))
            await throw_legs(app, room_id, boards, [accounts[0]["id"]])
            for aid, sock in boards.items():
                await hub.socket_left(aid, sock)
            now = store.room(room_id)["updated"]
            await hub.sweep_idle(now_ms=now + hoststore.ROOM_STALE_MS - 1000)
            assert store.room(room_id)["status"] == "playing"
            await hub.sweep_idle(now_ms=now + hoststore.ROOM_STALE_MS + 1000)
            await hub.close()

        asyncio.run(go())
        room = store.room(room_id)
        assert room["status"] == "abandoned" and room["winnerSeat"] is None and room["leftBy"] is None
        with store.connect() as c:
            assert not c.execute("SELECT SUM(matches_dnf) FROM account_profiles").fetchone()[0]
        assert my_match(clients[0], tid)["replay"] and open_match(clients[1], tid) != room_id


def test_withdrawing():
    with tempfile.TemporaryDirectory() as tmp:
        app = make_app(Path(tmp))
        clients, accounts = people(app, 5)
        tid = made(clients[:4], legs=1, finalLegs=1, start=301)
        store, hub = app.state.store, app.state.rooms
        withdraw = lambda c: c.post(f"{API}/{tid}/withdraw")
        assert withdraw(clients[0]).status_code == 409  # not started: that is leaving it
        ok(clients[0].post(f"{API}/{tid}/start"))
        assert withdraw(clients[4]).status_code == 404
        by_n = sides(clients[:4], tid)
        account = {n: accounts[clients.index(c)]["id"] for n, c in by_n.items()}
        first, second = view(clients[0], tid)["matches"]
        a, b = by_n[first["a"]], by_n[first["b"]]

        # with their opponent waiting in the lobby: it closes, and says why, with nothing counted
        room_id, sock = open_match(a, tid), Sock()
        asyncio.run(hub.handle_message(account[first["a"]], sock, json.dumps({"type": "room.sub", "roomId": room_id})))
        t = ok(withdraw(b))["tournament"]
        slot = t["bracket"]["data"]["slots"][first["slot"]]
        assert slot["winner"] == first["a"] and slot["how"] == "forfeit"
        gone = next(e for e in t["entrants"] if e["id"] == first["b"])
        assert gone["withdrew"] and not gone["gone"] and gone["name"] != "Deleted player"
        assert sock.sent[-1]["room"]["status"] == "abandoned" and sock.sent[-1]["room"]["opts"]["closed"]["by"] == "withdrew"
        assert [x["id"] for x in ok(b.get(API))["tournaments"]] == [tid]  # still theirs to follow
        assert withdraw(b).status_code == 409 and b.post(f"{API}/{tid}/register").status_code == 409

        # not out of a match being played
        room_id = open_match(by_n[second["a"]], tid)
        boards = {}

        async def play():
            boards.update(zip(*await playing(app, room_id)))
        asyncio.run(play())
        refused = withdraw(by_n[second["a"]])
        assert refused.status_code == 409 and "leave it first" in refused.json()["detail"]
        assert store.room(room_id)["status"] == "playing"

        # waiting for the final: whoever comes through the other match has won
        ok(withdraw(a))
        assert view(a, tid)["status"] == "running"

        async def end():
            await throw_legs(app, room_id, boards, [account[second["b"]]])
            await confirm(app, room_id, boards)
        asyncio.run(end())
        t = view(a, tid)
        assert t["status"] == "finished" and t["bracket"]["winner"] == second["b"]
        with store.connect() as c:
            assert c.execute("SELECT SUM(matches_dnf) FROM account_profiles").fetchone()[0] == 0
        assert withdraw(by_n[second["b"]]).status_code == 409  # over


def test_a_sweep_costs_the_same_however_many_wait():
    """Matches nobody can play yet are found with a few looks at the database, not a few for each."""
    with tempfile.TemporaryDirectory() as tmp:
        app = make_app(Path(tmp))
        clients, accounts = people(app)
        cups, store, now = app.state.tournaments, app.state.store, db.now_ms()
        for c in clients[1:]:  # all but Ann are busy, so no match can have its room
            ok(c.post("/api/rooms", json={"gameId": "x01"}))
        connect, looks = store.connect, []

        def counted():
            looks.append(1)
            return connect()

        def cost(fn):
            looks.clear()
            fn()
            return len(looks)

        costs = []
        for n in (1, 6):
            for _ in range(n):
                tid = made(clients, startsAt=now + 60_000)
                for a in accounts:
                    cups.check_in(a["id"], tid, now)
            cups.sweep(now + 60_001)
            store.connect = counted
            costs.append((cost(lambda: cups.sweep(now + 65_000)), cost(lambda: asyncio.run(cups.announce()))))
            store.connect = connect
            assert view(clients[0], tid)["status"] == "running" and not any(m["room"] for m in view(clients[0], tid)["matches"])
        assert costs[0] == costs[1], costs

        # free again: every match gets its room, a limited number at a time, and what was told is forgotten in the end
        for c, a in zip(clients[1:], accounts[1:]):
            ok(c.post(f"/api/rooms/{store.active_room_for(a['id'])['id']}/leave"))
        rooms_going = lambda: sum(r["status"] == "lobby" for r, _ in store.rooms_under_way())
        most, tournaments.ROOMS_A_SWEEP = tournaments.ROOMS_A_SWEEP, 9
        try:
            cups.sweep(now + 70_000)
            assert rooms_going() == 9
            cups.sweep(now + 75_000)
            cups.sweep(now + 80_000)
            assert rooms_going() == 14
        finally:
            tournaments.ROOMS_A_SWEEP = most
        asyncio.run(app.state.rooms.socket_joined(accounts[0]["id"], Sock()))
        asyncio.run(cups.announce())
        assert cups.told
        for t in ok(clients[0].get(API))["tournaments"]:
            ok(clients[0].post(f"{API}/{t['id']}/cancel"))
        asyncio.run(cups.announce())
        assert not cups.told


def test_the_apps_own_loop_starts_it():
    """No test's call to sweep(): the running app starts a scheduled tournament, opens its rooms and says so."""
    with tempfile.TemporaryDirectory() as tmp:
        app = make_app(Path(tmp))
        clients, accounts = people(app, 2)
        tid = made(clients, startsAt=db.now_ms() + 60_000)
        for a in accounts:
            app.state.tournaments.check_in(a["id"], tid, db.now_ms())
        sock, wait = Sock(), tournaments.SWEEP_SECONDS
        asyncio.run(app.state.rooms.socket_joined(accounts[0]["id"], sock))
        tournaments.SWEEP_SECONDS = 0.05
        try:
            with TestClient(app):
                time.sleep(0.2)
                assert view(clients[0], tid)["status"] == "open"
                with app.state.store.connect() as c:
                    c.execute("UPDATE online_tournaments SET starts_at = ? WHERE id = ?", (db.now_ms(), tid))
                end = time.time() + 10
                while not any(m["type"] == "cup-ready" for m in sock.sent) and time.time() < end:
                    time.sleep(0.02)
        finally:
            tournaments.SWEEP_SECONDS = wait
        t = view(clients[0], tid)
        assert t["status"] == "running" and t["matches"][0]["room"]
        assert [m for m in sock.sent if m["type"] == "cup-ready"][-1]["roomId"] == t["matches"][0]["room"]["id"]


def test_cancelling_closes_its_rooms():
    with tempfile.TemporaryDirectory() as tmp:
        app, clients, _, tid, room_id = started(Path(tmp))
        ids, socks = asyncio.run(playing(app, room_id))
        ok(clients[0].post(f"{API}/{tid}/cancel"))
        room = app.state.store.room(room_id)
        assert room["status"] == "abandoned" and room["opts"]["closed"] == {"by": "cancel"}
        for sock in socks:  # both are told
            assert sock.sent[-1]["type"] == "room.state" and sock.sent[-1]["room"]["status"] == "abandoned"
        assert all(app.state.store.active_room_for(aid) is None for aid in ids)
        assert clients[0].post(f"{API}/{tid}/play", json={"slot": 0}).status_code == 409
        assert clients[0].post(f"{API}/{tid}/award", json={"slot": 0, "winner": 1}).status_code == 409


def test_nobody_comes_or_goes_once_started():
    with tempfile.TemporaryDirectory() as tmp:
        app = make_app(Path(tmp))
        clients, _ = people(app, 5)
        tid = made(clients[:4])
        code = view(clients[0], tid)["code"]
        ok(clients[0].post(f"{API}/{tid}/start"))
        drawn = view(clients[0], tid)
        assert clients[4].post(f"{API}/join", json={"code": code}).status_code == 409
        assert clients[1].post(f"{API}/{tid}/unregister").status_code == 409
        assert clients[0].post(f"{API}/{tid}/remove", json={"n": 2}).status_code == 409
        after = view(clients[0], tid)
        assert after["entrants"] == drawn["entrants"] and after["bracket"] == drawn["bracket"]


def test_limits():
    with tempfile.TemporaryDirectory() as tmp:
        app = make_app(Path(tmp))
        clients, accounts = people(app, 2)
        make = lambda c: c.post(API, json={"name": "x"})
        made_ = [ok(make(clients[0]))["tournament"]["id"] for _ in range(10)]
        assert make(clients[0]).status_code == 429  # ten a minute
        opts = {"start": 501, "out": "double", "legs": 2, "finalLegs": 3, "shotTimer": 0}
        again = lambda: app.state.tournaments.create(accounts[0], "x", opts, 4, None, True, db.now_ms())
        try:
            again()
            raise AssertionError("an eleventh going at once")
        except tournaments.Refused as e:
            assert e.status == 409
        ok(clients[0].post(f"{API}/{made_[0]}/cancel"))
        assert again()  # one over makes room for another
        guess = lambda: clients[1].post(f"{API}/join", json={"code": "ZZZZZZ"}).status_code
        assert [guess() for _ in range(20)] == [404] * 20 and guess() == 429

    with tempfile.TemporaryDirectory() as tmp:
        app = host.create(Path(tmp), {"google_client_id": "client-123", "dev": True, "online_admin_only": True}, check_google=check)
        clients, accounts = people(app, 1)
        assert make(clients[0]).status_code == 403
        with app.state.store.connect() as c:
            c.execute("UPDATE accounts SET admin = 1 WHERE id = ?", (accounts[0]["id"],))
        ok(make(clients[0]))


def test_a_matchs_room_is_its_players_own():
    with tempfile.TemporaryDirectory() as tmp:
        app = make_app(Path(tmp))
        clients, accounts = people(app)
        tid = made(clients, legs=1, start=301)
        ok(clients[0].post(f"{API}/{tid}/start"))
        by_n = sides(clients, tid)
        store, hub = app.state.store, app.state.rooms
        match, other = view(clients[0], tid)["matches"]
        a, b, outsider = by_n[match["a"]], by_n[match["b"]], by_n[other["a"]]
        a_id, b_id, outsider_id = (accounts[clients.index(c)]["id"] for c in (a, b, outsider))
        room_id = open_match(a, tid)

        # nobody else is given its id, or let in with it
        assert room_id in json.dumps(view(b, tid)) and room_id not in json.dumps(view(outsider, tid))
        assert outsider.get(f"/api/rooms/{room_id}").status_code == 403
        assert store.room(room_id)["code"] is None
        assert a.post(f"/api/rooms/{room_id}/invite", json={"accountId": outsider_id}).status_code == 409

        # a room that only says it is a match's is an ordinary one, and settles nothing
        fake = ok(outsider.post("/api/rooms", json={"gameId": "x01", "opts": {"fixture": "tournament"}}))["room"]
        assert "fixture" not in fake["opts"]
        with store.connect() as c:
            assert c.execute("SELECT COUNT(*) FROM room_fixtures").fetchone()[0] == 1

        # the rematch of a match is a friendly: the bracket keeps its result
        asyncio.run(win(app, room_id, a_id))
        before = view(a, tid)["bracket"]

        async def rematch():
            socks = {a_id: Sock(), b_id: Sock()}
            for aid, sock in socks.items():
                await hub.handle_message(aid, sock, json.dumps({"type": "room.rematch", "roomId": room_id, "accept": True}))
            new = next(m["newRoom"] for m in socks[a_id].sent if m.get("newRoom"))
            assert "fixture" not in new["opts"] and "fixture" not in store.room(new["id"])["opts"]
            store.update_room(new["id"], status="finished", winner_seat=0, code=None)
            store.update_room(new["id"], status="finished", winner_seat=1, code=None)
        asyncio.run(rematch())
        assert view(a, tid)["bracket"] == before


def test_a_player_has_one_room_at_a_time():
    """Drawn in two tournaments: whichever match they are in, the other waits."""
    with tempfile.TemporaryDirectory() as tmp:
        app, clients, accounts, tid, room_id = started(Path(tmp))
        second = made(clients)
        ok(clients[0].post(f"{API}/{second}/start"))
        asyncio.run(playing(app, room_id))
        for c in clients:
            assert c.post(f"{API}/{second}/play", json={"slot": 0}).status_code == 409
        assert my_match(clients[0], second)["room"] is None and my_match(clients[0], second)["busy"]


def test_a_result_counts_once():
    """The same room ended twice at the same moment, for either player: the first word stands, in the bracket too."""
    with tempfile.TemporaryDirectory() as tmp:
        app = make_app(Path(tmp))
        clients, accounts = people(app, 2)
        store, cups = app.state.store, app.state.tournaments
        opts = {"start": 501, "out": "double", "legs": 1, "finalLegs": 1, "shotTimer": 0}
        for k in range(12):
            now = db.now_ms()
            tid = cups.create(accounts[0], "T", opts, 2, None, True, now)
            cups.join(accounts[1], cups.view(accounts[0]["id"], tid, now)["code"], now)
            cups.start(accounts[0]["id"], tid, now)
            with store.connect() as c:
                row = tournaments._row(c, tid)
            room_id = cups._open_match(row, 0)  # (Play itself allows ten a minute)
            store.update_room(room_id, status="playing")
            gate, failed = threading.Barrier(6), []

            def end(seat):
                gate.wait()
                try:
                    store.update_room(room_id, status="finished", code=None, winner_seat=seat)
                except Exception as e:
                    failed.append(e)

            threads = [threading.Thread(target=end, args=(seat % 2,)) for seat in range(6)]
            for x in threads:
                x.start()
            for x in threads:
                x.join()
            assert not failed, failed
            room, t = store.room(room_id), cups.view(accounts[0]["id"], tid, now)
            n = {accounts[0]["id"]: 1, accounts[1]["id"]: 2}[room["seats"][room["winnerSeat"]]["controllerAccountId"]]
            assert t["status"] == "finished" and t["bracket"]["winner"] == n
            with store.connect() as c:
                assert c.execute("SELECT SUM(wins) FROM online_wins").fetchone()[0] == k + 1


def main():
    test_draw()
    test_members_and_organiser()
    test_four_play_it_out()
    test_lobby_mended_forfeit_and_award()
    test_scheduled()
    test_lookup_and_ready_messages()
    test_host_scores_as_the_app_does()
    test_a_claim_wins_nothing()
    test_a_won_leg_stays_won_when_its_winner_starts_the_next()
    test_a_dart_changed_into_a_bust_takes_the_later_ones_with_it()
    test_a_loser_gets_no_replay()
    test_leaving_once_it_is_won()
    test_restart_while_confirming()
    test_removed_and_left()
    test_play_counts_as_making_a_room()
    test_room_and_link_are_made_together()
    test_restart_in_a_match()
    test_restart_confirms_by_itself()
    test_account_deletion_and_upgrade()
    test_a_closed_room_names_no_winner()
    test_a_lobby_holds_only_who_opened_it()
    test_an_idle_match_ends()
    test_withdrawing()
    test_a_sweep_costs_the_same_however_many_wait()
    test_the_apps_own_loop_starts_it()
    test_cancelling_closes_its_rooms()
    test_nobody_comes_or_goes_once_started()
    test_limits()
    test_a_matchs_room_is_its_players_own()
    test_a_player_has_one_room_at_a_time()
    test_a_result_counts_once()
    print("online tournament tests ok")


if __name__ == "__main__":
    main()
