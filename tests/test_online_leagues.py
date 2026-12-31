# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only

"""Online leagues: rounds, days and the table, who may see and manage one, the
live-view words that start a match, results with legs from linked rooms,
walkouts, settling, leaving, the end of a season and account deletion
(server/leagues.py, server/fixtures.py).
Run: python -m tests.test_online_leagues
"""
import asyncio
import json
import sys
import tempfile
from datetime import date, datetime, timezone
from pathlib import Path

sys.modules["cv2"] = None
sys.modules["numpy"] = None

from fastapi.testclient import TestClient  # noqa: E402

from server import auth, db, host, hoststore, leagues  # noqa: E402
from tests.test_online_tournaments import confirm, throw, throw_legs  # noqa: E402

NAMES = ["Ann", "Bob", "Cat", "Dan", "Eve"]
API = "/api/leagues"
HOUR = 3600 * 1000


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


def view(client, lid):
    return ok(client.get(f"{API}/{lid}"))["league"]


def act(client, lid, path, **body):
    return client.post(f"{API}/{lid}/{path}", json=body or None)


def made(clients, start=True, **fields):
    """A league of the first client's, joined by the rest (and started)."""
    body = {"name": "Winter", "timeZone": "Europe/London", **fields}
    league = ok(clients[0].post(API, json=body))["league"]
    for c in clients[1:]:
        ok(c.post(f"{API}/join", json={"code": league["code"]}))
    if start:
        ok(act(clients[0], league["id"], "start"))
    return league["id"]


class Season:
    """A started league and its members by player number."""

    def __init__(self, folder, n=4, **fields):
        self.app = make_app(folder)
        self.clients, self.accounts = people(self.app, n)
        self.lid = made(self.clients, **fields)
        self.by_n, self.account = {}, {}
        for c, a in zip(self.clients, self.accounts):
            me = view(c, self.lid)["me"]
            self.by_n[me], self.account[me] = c, a["id"]
        self.n_of = {a: n for n, a in self.account.items()}

    def view(self, n=1):
        return view(self.by_n.get(n, self.clients[0]), self.lid)

    def match(self, x, y):
        return next(m for m in self.view()["matches"] if {m["a"], m["b"]} == {x, y})

    async def room(self, x, y):
        """The room of x v y, both boards in it with their cameras on."""
        slot = self.match(x, y)["slot"]
        room_id = ok(act(self.by_n[x], self.lid, f"matches/{slot}/play"))["roomId"]
        assert ok(act(self.by_n[y], self.lid, f"matches/{slot}/play"))["roomId"] == room_id
        hub, socks = self.app.state.rooms, {}
        for n in (x, y):
            socks[n] = Sock()
            await self.send(socks, n, room_id, "room.sub")
            await self.send(socks, n, room_id, "room.rtc.state", audio=False, video=True, source="cam")
        return slot, room_id, socks

    async def send(self, socks, n, room_id, kind, **more):
        await self.app.state.rooms.handle_message(self.account[n], socks[n],
                                                  json.dumps({"type": kind, "roomId": room_id, **more}))

    async def say(self, n, slot, say, now=None):
        return await self.app.state.leagues.camera(self.account[n], self.lid, slot, say,
                                                   db.now_ms() if now is None else now)

    def stored(self, room_id):
        return self.app.state.store.room(room_id)

    async def started(self, x, y, without=False):
        slot, room_id, socks = await self.room(x, y)
        if without:
            await self.say(x, slot, "ask_without")
            await self.say(y, slot, "agree_without")
        else:
            await self.say(x, slot, "i_see_their_board")
            assert self.stored(room_id)["status"] == "lobby"
            await self.say(y, slot, "i_see_their_board")
        await self.bull(socks, room_id)
        return slot, room_id, socks

    async def bull(self, socks, room_id):
        """Both have said yes, so they throw for the bull: the second seat is closer, and goes first."""
        room = self.stored(room_id)
        assert room["status"] == "lobby" and room["bull"]["round"] == 1, room
        second = room["seats"][1]["controllerAccountId"]
        for k, s in enumerate(room["seats"]):
            await self.send(socks, self.n_of[s["controllerAccountId"]], room_id, "room.bull.dart", round=1,
                            ev={"t": "dart", "seg": 25, "mult": 2 if k else 1})
        room = self.stored(room_id)
        assert room["status"] == "playing" and room["seats"][0]["controllerAccountId"] == second, room

    async def leg(self, socks, room_id, legs_by_n):
        """Thrown until these are the legs won (or one visit, if they are already)."""
        room = self.stored(room_id)
        who = [self.n_of[s["controllerAccountId"]] for s in room["seats"]]
        boards = {self.account[n]: socks[n] for n in who}
        now = leagues.fixtures.score(room)["legs"]
        more = {n: legs_by_n[n] - now[who.index(n)] for n in who}
        last = max(who, key=legs_by_n.get)  # who wins the match, if it ends here, wins the last leg
        winners = [self.account[n] for n in sorted(who, key=lambda n: n == last) for _ in range(more[n])]
        if winners:
            await throw_legs(self.app, room_id, boards, winners)
        else:
            await throw(self.app, room_id, boards, {"t": "visit", "total": 1, "darts": 3})

    async def finish(self, socks, room_id, legs_by_n, confirmed=True):
        """The match to its end, and each app's word on it."""
        await self.leg(socks, room_id, legs_by_n)
        assert self.stored(room_id)["status"] == "confirming"
        if confirmed:
            await confirm(self.app, room_id, {self.account[n]: socks[n] for n in legs_by_n})

    async def play_out(self, x, y, lose=1):
        """x beats y, 3 legs to `lose`."""
        slot, room_id, socks = await self.started(x, y)
        await self.finish(socks, room_id, {x: 3, y: lose})
        assert self.stored(room_id)["status"] == "finished"
        return slot, room_id, socks


def test_rounds():
    for n in range(3, 17):
        rounds = leagues.rounds_of(list(range(1, n + 1)))
        assert len(rounds) == leagues.round_count(n) == (n - 1 if n % 2 == 0 else n)
        pairs = [frozenset(p) for r in rounds for p in r]
        assert len(pairs) == len(set(pairs)) == n * (n - 1) // 2
        for r in rounds:
            seats = [x for p in r for x in p]
            assert len(seats) == len(set(seats)) == n - n % 2


def test_days_across_a_clock_change():
    utc = lambda *a: int(datetime(*a, tzinfo=timezone.utc).timestamp() * 1000)
    # Britain's clocks go forward on 28 March 2027: midnight is 00:00 UTC before, 23:00 UTC after
    assert leagues.day_end(date(2027, 3, 22), "Europe/London") == utc(2027, 3, 23)
    assert leagues.day_end(date(2027, 3, 29), "Europe/London") == utc(2027, 3, 29, 23)
    started = utc(2027, 3, 22, 12)
    days = [leagues.round_day(started, "Europe/London", 7, r) for r in (1, 2)]
    assert days == [date(2027, 3, 29), date(2027, 4, 5)]
    assert leagues.day_end(days[0], "Europe/London") - leagues.day_end(date(2027, 3, 22), "Europe/London") \
        == 7 * 24 * HOUR - HOUR
    # the same moment is another day further east
    assert leagues.round_day(utc(2027, 3, 22, 23), "Asia/Tokyo", 7, 1) == date(2027, 3, 30)


def test_table():
    # 1 and 2 level on points; leg difference decides
    t = leagues.table([1, 2, 3], [(1, 3, 1, 3, 0), (2, 3, 2, 3, 2)])
    assert [(x["n"], x["place"]) for x in t] == [(1, 1), (2, 2), (3, 3)]
    assert t[0]["points"] == 2 and t[0]["diff"] == 3 and t[0]["played"] == 1 and t[2]["lost"] == 2
    # level on points and difference: legs won
    t = leagues.table([1, 2, 3, 4], [(1, 3, 1, 2, 1), (2, 4, 2, 3, 2)])
    assert [x["n"] for x in t[:2]] == [2, 1] and not t[0]["shared"]
    # then the match between them
    t = leagues.table([1, 2, 3, 4], [(1, 2, 2, 1, 3), (1, 3, 1, 3, 0), (1, 4, 1, 3, 2), (2, 3, 2, 3, 1), (2, 4, 4, 1, 3)])
    row = {x["n"]: x for x in t}
    assert (row[1]["points"], row[1]["diff"], row[1]["for"]) == (4, 2, 7) == (row[2]["points"], row[2]["diff"], row[2]["for"])
    assert row[2]["place"] < row[1]["place"]
    # three who beat each other round share the place, and the next is 4th
    t = leagues.table([1, 2, 3, 4], [(1, 2, 1, 3, 1), (2, 3, 2, 3, 1), (3, 1, 3, 3, 1)])
    assert [(x["place"], x["shared"]) for x in t] == [(1, True), (1, True), (1, True), (4, False)]


def test_members_and_organiser():
    with tempfile.TemporaryDirectory() as tmp:
        app = make_app(Path(tmp))
        clients, accounts = people(app, 5)
        ann, bob, cat, dan, eve = clients
        league = ok(ann.post(API, json={"name": "  Pub   league ", "maxPlayers": 3, "timeZone": "Europe/London"}))["league"]
        lid, code = league["id"], league["code"]
        assert league["name"] == "Pub league" and league["organiser"] and league["me"] == 1 and len(code) == 6
        assert league["opts"] == {"start": 501, "out": "double", "legs": 3, "shotTimer": 0} and league["roundDays"] == 14
        for bad in ({"timeZone": "Mars/Base"}, {"timeZone": "../etc"}, {"maxPlayers": 2}, {"maxPlayers": 17},
                    {"roundDays": 3}, {"name": "  "}, {"legs": 0}):
            assert ann.post(API, json={"name": "x", "timeZone": "UTC", **bad}).status_code == 400, bad
        assert bob.get(f"{API}/{lid}").status_code == 404 and TestClient(app).get(API).status_code == 401
        assert act(bob, lid, "register").status_code == 404
        assert bob.post(f"{API}/join", json={"code": "ZZZZZZ"}).status_code == 404
        seen = ok(bob.post(f"{API}/join", json={"code": code.lower()}))["league"]
        assert seen["me"] == 2 and not seen["organiser"] and seen["code"] is None
        for path in ("start", "cancel"):
            assert act(bob, lid, path).status_code == 403
        for path, body in (("remove", {"n": 2 ** 70}), (f"matches/{2 ** 70}/play", {})):  # past what the database holds
            assert act(ann, lid, path, **body).status_code == 422
        assert act(bob, lid, "remove", n=1).status_code == 403
        assert act(ann, lid, "start").status_code == 409  # two is not enough
        ok(cat.post(f"{API}/join", json={"code": code}))
        assert dan.post(f"{API}/join", json={"code": code}).status_code == 409  # full
        assert view(ann, lid)["preview"]["rounds"] == 3

        # nothing of an account goes to other members
        everything = json.dumps(view(bob, lid))
        assert not any(a["id"] in everything for a in accounts) and "@example.com" not in everything

        # leaving before the start changes nothing; the organiser can take a player out
        assert ok(act(cat, lid, "leave"))["league"] is None
        ok(dan.post(f"{API}/join", json={"code": code}))
        assert view(dan, lid)["me"] == 4  # never the number of someone who left: a late press would mean the wrong one
        assert act(ann, lid, "remove", n=3).status_code == 409
        ok(act(ann, lid, "remove", n=4))
        assert [p["name"] for p in view(ann, lid)["players"]] == ["Ann", "Bob"]
        assert dan.post(f"{API}/join", json={"code": code}).status_code == 403  # taken out, and kept out
        ok(cat.post(f"{API}/join", json={"code": code}))  # who left may come back, as who they were
        assert view(cat, lid)["me"] == 3 and ok(act(cat, lid, "leave"))["league"] is None

        # invitations are for accepted friends, from the organiser
        store = app.state.store
        assert act(ann, lid, "invite", accountId=accounts[4]["id"]).status_code == 403
        store.request_friend(accounts[4]["id"], store.friend_code(accounts[0]["id"]))
        store.accept_friend(accounts[0]["id"], accounts[4]["id"])
        assert act(bob, lid, "invite", accountId=accounts[4]["id"]).status_code == 403
        ok(act(ann, lid, "invite", accountId=accounts[4]["id"]))
        waiting = ok(eve.get(API))["invites"]
        assert [(i["id"], i["from"], i["players"]) for i in waiting] == [(lid, "Ann", 2)]
        assert ok(act(eve, lid, "accept"))["league"]["me"] == 5
        assert ok(eve.get(API))["invites"] == [] and act(eve, lid, "accept").status_code == 404

        ok(act(ann, lid, "remove", n=5))  # an invitation takes a removal back
        assert eve.post(f"{API}/join", json={"code": code}).status_code == 403
        ok(act(ann, lid, "invite", accountId=accounts[4]["id"]))
        assert ok(act(eve, lid, "accept"))["league"]["me"] == 5

        ok(act(ann, lid, "start"))
        assert dan.post(f"{API}/join", json={"code": code}).status_code == 404  # nobody joins after
        t = view(bob, lid)
        assert t["status"] == "running" and len(t["matches"]) == 3 and t["rounds"] == 3 and t["code"] is None
        ok(act(ann, lid, "cancel"))
        assert view(bob, lid)["status"] == "cancelled"

        # joining is rate limited
        codes = [eve.post(f"{API}/join", json={"code": "ZZZZZZ"}).status_code for _ in range(25)]
        assert 429 in codes


def test_arranging():
    with tempfile.TemporaryDirectory() as tmp:
        s = Season(Path(tmp), 3)
        slot = s.match(1, 2)["slot"]
        now = db.now_ms()
        times = [now + HOUR, now + 2 * HOUR, now + 3 * HOUR]
        path = f"matches/{slot}/"
        assert act(s.by_n[3], s.lid, path + "suggest", times=times).status_code == 409  # not their match
        assert act(s.by_n[1], s.lid, path + "suggest", times=times + [now + 4 * HOUR]).status_code == 400
        assert act(s.by_n[1], s.lid, path + "suggest", times=[now - 1]).status_code == 400
        ok(act(s.by_n[1], s.lid, path + "suggest", times=times))
        assert s.match(1, 2)["offer"] == {"by": 1, "times": times}
        assert act(s.by_n[1], s.lid, path + "accept", time=times[0]).status_code == 409  # not one's own
        assert act(s.by_n[2], s.lid, path + "accept", time=times[0] + 1).status_code == 409
        ok(act(s.by_n[2], s.lid, path + "accept", time=times[1]))
        assert s.match(1, 2)["agreedAt"] == times[1] and s.match(1, 2)["offer"] is None
        # it stands until another is accepted
        ok(act(s.by_n[2], s.lid, path + "suggest", times=[now + 5 * HOUR]))
        assert s.match(1, 2)["agreedAt"] == times[1]
        # who was there is known once the time has passed
        notes = s.app.state.leagues.view(s.account[1], s.lid, times[1] + 2 * HOUR)
        match = next(m for m in notes["matches"] if m["slot"] == slot)
        assert [(x["kind"], x["there"]) for x in match["notes"]] == [("arranged", [])]
        # they are for the two players and the organiser only
        assert "notes" not in next(m for m in s.view(2)["matches"] if {m["a"], m["b"]} == {1, 3})


def test_who_was_there():
    """A player who looks in early and again near the arranged time was there."""
    with tempfile.TemporaryDirectory() as tmp:
        s = Season(Path(tmp), 3)
        slot, minute = s.match(1, 2)["slot"], 60_000
        when = db.now_ms() + 24 * HOUR
        ok(act(s.by_n[2], s.lid, f"matches/{slot}/suggest", times=[when]))
        ok(act(s.by_n[1], s.lid, f"matches/{slot}/accept", time=when))
        real, clock = db.now_ms, [0]
        db.now_ms = lambda: clock[0]
        try:
            for early in (33, 25, 24):
                clock[0] = when - early * minute
                ok(act(s.by_n[1], s.lid, f"matches/{slot}/play"))
            clock[0] = when + 2 * HOUR
            note, = [x for x in s.match(1, 2)["notes"] if x["kind"] == "arranged"]
        finally:
            db.now_ms = real
        assert note["there"] == [1]
        with s.app.state.store.connect() as c:  # and a third press a minute later is still no news
            assert c.execute("SELECT COUNT(*) FROM league_notes WHERE kind = 'there'").fetchone()[0] == 2


def test_camera_words_and_results():
    with tempfile.TemporaryDirectory() as tmp:
        s = Season(Path(tmp), 4)

        async def go():
            slot, room_id, socks = await s.room(1, 2)
            # no start without both players' word
            host_n = s.n_of[s.stored(room_id)["hostId"]]
            assert s.by_n[host_n].post(f"/api/rooms/{room_id}/start").status_code == 409
            await s.say(1, slot, "i_see_their_board")
            assert s.stored(room_id)["status"] == "lobby"
            assert socks[2].sent[-1]["room"]["league"]["saidTheySee"] == [s.account[1]]
            # a yes is taken back when either camera stops
            await s.send(socks, 2, room_id, "room.rtc.state", audio=False, video=False, source="none")
            assert socks[1].sent[-1]["room"]["league"]["saidTheySee"] == []
            for say in ("i_see_their_board", "ask_without"):  # never without both cameras on
                assert await refused(s.say(1, slot, say)) == 409
            await s.send(socks, 2, room_id, "room.rtc.state", audio=False, video=True, source="cam")
            await s.say(1, slot, "no_picture")
            assert await refused(s.say(2, slot, "agree_without")) == 409  # nobody asked
            await s.say(1, slot, "ask_without")
            assert await refused(s.say(1, slot, "agree_without")) == 409  # not alone
            await s.say(2, slot, "refuse_without")
            await s.say(1, slot, "i_see_their_board")
            await s.say(2, slot, "i_see_their_board")
            assert s.stored(room_id)["opts"]["fixture"]["round"] == s.match(1, 2)["round"]
            await s.bull(socks, room_id)
            await s.leg(socks, room_id, {1: 1, 2: 0})
            await s.finish(socks, room_id, {1: 3, 2: 1})
            m = s.match(1, 2)
            assert (m["how"], m["winner"], m["withoutView"]) == ("played", 1, False)
            assert m["legs"] == ([3, 1] if m["a"] == 1 else [1, 3])
            # the same report again, and a second room, change nothing
            await throw(s.app, room_id, {s.account[n]: socks[n] for n in (1, 2)}, {"t": "visit", "total": 1, "darts": 3})
            await s.send(socks, 2, room_id, "room.confirm", seq=s.stored(room_id)["seq"], winnerSeat=0, legs=[0, 3])
            with s.app.state.store.connect() as c:
                leagues._room_ended(c, s.lid, slot, {"id": room_id, "status": "finished", "winnerSeat": 0, "quitter": None,
                                                     "seats": s.stored(room_id)["seats"], "legs": [3, 0]})
            assert s.match(1, 2)["legs"] == m["legs"]
            assert act(s.by_n[1], s.lid, f"matches/{slot}/play").status_code == 409

            # without the live view, agreed by both, and marked for everyone
            slot, room_id, socks = await s.started(3, 4, without=True)
            await s.finish(socks, room_id, {3: 2, 4: 3})
            assert next(x for x in s.view(1)["matches"] if x["slot"] == slot)["withoutView"]

            # a result that came without a score, or disputed: held for the organiser, not guessed
            for y, status, seat, why in ((3, "finished", 0, "no_score"), (4, "disputed", None, "disputed")):
                slot = s.match(1, y)["slot"]
                with s.app.state.store.connect() as c:
                    leagues._room_ended(c, s.lid, slot, {
                        "id": "0" * 16, "status": status, "winnerSeat": seat, "quitter": None, "legs": None,
                        "seats": [{"controllerAccountId": s.account[n]} for n in (1, y)]})
                m = s.match(1, y)
                assert m["how"] is None and m["held"] == why and m["toSettle"] and not m["canPlay"]
                assert act(s.by_n[1], s.lid, f"matches/{slot}/play").status_code == 409

        async def refused(coroutine):
            try:
                await coroutine
            except leagues.tournaments.Refused as e:
                return e.status

        asyncio.run(go())

        # a restart keeps results, and the table is what they say
        app = make_app(Path(tmp))
        t = app.state.leagues.view(s.account[1], s.lid, db.now_ms())
        assert [m["how"] for m in t["matches"]].count("played") == 2
        assert {x["n"]: x["points"] for x in t["table"]} == {1: 2, 2: 0, 3: 0, 4: 2}


def test_walkouts_and_the_live_view_in_a_match():
    with tempfile.TemporaryDirectory() as tmp:
        s = Season(Path(tmp), 4)
        hub, cups = s.app.state.rooms, s.app.state.leagues
        wait = leagues.VIEW_WAIT_MS

        async def refused(coroutine):
            try:
                await coroutine
            except leagues.tournaments.Refused as e:
                return e.status

        async def go():
            # left before Leg 1 ended: nobody wins, to be played again
            slot, room_id, socks = await s.started(1, 2)
            await hub.leave_room(s.account[2], room_id)
            m = s.match(1, 2)
            assert m["how"] is None and not m["held"] and m["canPlay"] and m["notes"][-1]["kind"] == "left_early"

            # left after Leg 1: the stayer gets all the legs, the leaver keeps those won
            slot, room_id, socks = await s.started(1, 2)
            await s.leg(socks, room_id, {1: 0, 2: 1})
            await hub.leave_room(s.account[2], room_id)
            m = s.match(1, 2)
            assert (m["how"], m["winner"]) == ("forfeit", 1)
            assert dict(zip((m["a"], m["b"]), m["legs"])) == {1: 3, 2: 1}

            # nobody's app has to say that a leg was won: the host counts them
            slot, room_id, socks = await s.started(3, 4)
            await s.leg(socks, room_id, {3: 1, 4: 0})
            await hub.leave_room(s.account[4], room_id)
            m = s.match(3, 4)
            assert (m["how"], m["winner"], sorted(m["legs"])) == ("forfeit", 3, [0, 3])

            # the winner goes before the other's app has confirmed the end: the result stands
            t2 = Season(Path(tmp) / "second", 3)
            slot, room_id, socks = await t2.started(1, 2)
            await t2.finish(socks, room_id, {1: 3, 2: 1}, confirmed=False)
            await t2.app.state.rooms.leave_room(t2.account[1], room_id)
            m = t2.match(1, 2)
            assert (m["how"], m["winner"], sorted(m["legs"])) == ("played", 1, [1, 3])

            # a camera off: after two minutes the other may end it
            slot, room_id, socks = await s.started(1, 3)
            await s.leg(socks, room_id, {1: 1, 3: 0})
            await s.send(socks, 3, room_id, "room.rtc.state", audio=False, video=False, source="none")
            off = socks[1].sent[-1]["room"]["league"]["cameraOffSince"][s.account[3]]
            assert await refused(s.say(1, slot, "end_for_camera", now=off + wait - 1)) == 409
            assert await refused(s.say(3, slot, "end_for_camera", now=off + wait)) == 409  # not their choice
            assert await refused(s.say(3, slot, "play_on", now=off + wait)) == 409
            await s.say(1, slot, "end_for_camera", now=off + wait)
            m = s.match(1, 3)
            assert (m["how"], m["winner"]) == ("forfeit", 1) and m["notes"][-1]["kind"] == "camera"
            assert s.stored(room_id)["status"] == "abandoned"

            # or play on without it, marked
            slot, room_id, socks = await s.started(1, 4)
            await s.send(socks, 4, room_id, "room.rtc.state", audio=False, video=False, source="none")
            await s.say(1, slot, "play_on", now=db.now_ms() + wait)
            await s.finish(socks, room_id, {1: 0, 4: 3})
            assert s.match(1, 4)["withoutView"]

            # the picture lost between them: both asked, one says stop
            slot, room_id, socks = await s.started(2, 3)
            await s.leg(socks, room_id, {2: 0, 3: 1})
            now = db.now_ms()
            await s.say(2, slot, "picture_lost", now=now)
            assert await refused(s.say(2, slot, "stop", now=now + 1)) == 409
            await s.say(2, slot, "play_on", now=now + wait)
            await s.say(3, slot, "stop", now=now + wait)
            assert s.stored(room_id)["status"] == "abandoned"
            m = s.match(2, 3)
            assert m["how"] is None and m["stopped"]["by"] == 3 and m["toSettle"]
            assert next(x for x in s.view(2)["matches"] if x["slot"] == slot)["canPlay"]  # until it is settled
            assert dict(zip((m["a"], m["b"]), m["stopped"]["legs"])) == {2: 0, 3: 1}

            # both say play on: it goes on, marked
            slot, room_id, socks = await s.started(2, 3)
            now = db.now_ms()
            await s.say(2, slot, "picture_lost", now=now)
            await s.say(2, slot, "play_on", now=now + wait)
            await s.say(3, slot, "play_on", now=now + wait)
            assert socks[2].sent[-1]["room"]["league"]["withoutView"]
            await s.leg(socks, room_id, {2: 0, 3: 0})
            await hub.leave_room(s.account[2], room_id)

            # no answer for two minutes: stopped, naming the one who did not say
            slot, room_id, socks = await s.started(2, 4)
            now = db.now_ms()
            await s.say(2, slot, "picture_lost", now=now)
            await s.say(2, slot, "play_on", now=now + wait)
            await cups.sweep(now + 2 * wait - 1)
            assert s.stored(room_id)["status"] == "playing"
            await cups.sweep(now + 2 * wait)
            m = s.match(2, 4)
            assert s.stored(room_id)["status"] == "abandoned" and m["stopped"]["noAnswer"] and m["stopped"]["by"] == 4
            said = socks[2].sent[-1]["room"]["league"]  # the screens say who, too
            assert (said["endedBy"], said["noAnswer"], said["stoppedBy"]) == ("stopped", True, s.account[4])

        asyncio.run(go())
        with s.app.state.store.connect() as c:  # a stopped match counts as unfinished for nobody
            dnf = dict(c.execute("SELECT account_id, matches_dnf FROM account_profiles").fetchall())
        # left: 2 three times, 3 (the camera) and 4 once each; the two stops add nothing
        assert {n: dnf[a] for n, a in s.account.items()} == {1: 0, 2: 3, 3: 1, 4: 1}


def test_the_two_minutes_cannot_be_started_afresh():
    with tempfile.TemporaryDirectory() as tmp:
        s = Season(Path(tmp), 4)
        hub, wait, real, ahead = s.app.state.rooms, leagues.VIEW_WAIT_MS, db.now_ms, [0]
        db.now_ms = lambda: real() + ahead[0]

        async def camera(socks, n, room_id, on):
            await s.send(socks, n, room_id, "room.rtc.state", audio=False, video=on, source="cam" if on else "none")

        async def said(n, slot, say):
            try:
                await s.say(n, slot, say)
            except leagues.tournaments.Refused as e:
                return e.status

        async def go():
            # the other's camera, on for a moment and the line dropped: 50 s three times is over two minutes
            slot, room_id, socks = await s.started(1, 2)
            await s.leg(socks, room_id, {1: 0, 2: 1})
            await camera(socks, 2, room_id, False)
            ahead[0] += 50_000
            await camera(socks, 2, room_id, True)
            ahead[0] += 600_000  # on: this does not count
            await camera(socks, 2, room_id, False)
            ahead[0] += 50_000
            assert await said(1, slot, "end_for_camera") == 409
            await hub.socket_left(s.account[2], socks[2])
            ahead[0] += 60_000  # nor does a line that is down
            socks[2] = Sock()
            await s.send(socks, 2, room_id, "room.sub")
            await camera(socks, 2, room_id, False)
            assert await said(1, slot, "end_for_camera") == 409
            ahead[0] += 50_000

            # but not by a player whose own camera is off, in the room or out of it
            await camera(socks, 1, room_id, False)
            assert await said(1, slot, "end_for_camera") == 409 and await said(1, slot, "play_on") == 409
            await hub.socket_left(s.account[1], socks[1])
            assert await said(1, slot, "end_for_camera") == 409 and await said(1, slot, "play_on") == 409
            assert s.stored(room_id)["status"] == "playing"
            socks[1] = Sock()
            await s.send(socks, 1, room_id, "room.sub")
            await camera(socks, 1, room_id, True)
            assert await said(1, slot, "end_for_camera") is None
            assert s.match(1, 2)["winner"] == 1

            # a lost picture: back only by the word of who missed it, and not put off by the other's camera
            slot, room_id, socks = await s.started(3, 4)
            assert await said(3, slot, "picture_lost") is None
            assert await said(4, slot, "picture_back") == 409
            ahead[0] += wait - 1000
            await camera(socks, 4, room_id, False)
            await camera(socks, 4, room_id, True)
            assert await said(3, slot, "stop") == 409  # not asked about just now
            assert await said(3, slot, "picture_lost") is None
            ahead[0] += 1000
            assert await said(3, slot, "picture_back") is None  # really back: the next time starts from nought
            assert await said(3, slot, "picture_lost") is None
            ahead[0] += wait - 1000
            assert await said(3, slot, "stop") == 409
            ahead[0] += 1000
            assert await said(3, slot, "stop") is None

            # the site itself away for long: counted against nobody
            slot, room_id, socks = await s.started(3, 4)
            await camera(socks, 4, room_id, False)
            ahead[0] += 10 * wait
            room = s.stored(room_id)
            leagues.fixtures.watcher(room).gone(hub.store, room, s.account[4], restarted=True)
            await camera(socks, 4, room_id, False)
            assert await said(3, slot, "end_for_camera") == 409

        try:
            asyncio.run(go())
        finally:
            db.now_ms = real


def test_a_camera_off_during_the_throw_for_the_bull():
    with tempfile.TemporaryDirectory() as tmp:
        s = Season(Path(tmp), 3)

        async def go():
            slot, room_id, socks = await s.room(1, 2)
            for n in (1, 2):
                await s.say(n, slot, "i_see_their_board")
            assert s.stored(room_id)["bull"]["round"] == 1
            for say in ("i_see_their_board", "ask_without", "end_for_camera"):  # all said already, or too early
                try:
                    await s.say(1, slot, say)
                    assert False, say
                except leagues.tournaments.Refused as e:
                    assert e.status == 409
            await s.send(socks, 2, room_id, "room.rtc.state", audio=False, video=False, source="none")
            before = db.now_ms()
            await s.bull(socks, room_id)
            off = socks[1].sent[-1]["room"]["league"]["cameraOffSince"]
            assert set(off) == {s.account[2]} and off[s.account[2]] >= before  # the two minutes start with the match
            await s.leg(socks, room_id, {1: 1, 2: 0})
            await s.say(1, slot, "end_for_camera", now=off[s.account[2]] + leagues.VIEW_WAIT_MS)
            assert (s.match(1, 2)["how"], s.match(1, 2)["winner"]) == ("forfeit", 1)

            # both agreed to play without: nothing to count
            slot, room_id, socks = await s.room(1, 3)
            await s.say(1, slot, "ask_without")
            await s.say(3, slot, "agree_without")
            await s.send(socks, 3, room_id, "room.rtc.state", audio=False, video=False, source="none")
            await s.bull(socks, room_id)
            assert socks[1].sent[-1]["room"]["league"]["cameraOffSince"] == {}
        asyncio.run(go())


def test_settling_and_the_end():
    with tempfile.TemporaryDirectory() as tmp:
        s = Season(Path(tmp), 4)
        cups = s.app.state.leagues
        t = s.view()
        ends, last = t["endsAt"], max(m["due"] for m in t["matches"])
        assert ends == leagues.day_end(date.fromisoformat(t["lastDay"]) + leagues.timedelta(days=14), "Europe/London")
        slot = s.match(1, 2)["slot"]
        assert act(s.by_n[1], s.lid, f"matches/{slot}/settle", winner=2).status_code == 409  # not yet due
        assert act(s.by_n[2], s.lid, f"matches/{slot}/settle", winner=2).status_code == 403

        def settle(x, y, winner, now):
            asyncio.run(cups.settle(s.account[1], s.lid, s.match(x, y)["slot"], winner, now))

        def refused(*args):
            try:
                settle(*args)
            except leagues.tournaments.Refused as e:
                return e.status

        late = last + 1
        assert refused(1, 2, 1, late) == 403  # never a win for themselves
        assert refused(1, 2, 4, late) == 400
        settle(1, 2, 2, late)
        settle(1, 2, None, late)  # changed, while the season is on
        assert s.match(1, 2)["how"] == "settled" and s.match(1, 2)["winner"] is None
        settle(1, 2, 2, late)
        assert s.match(1, 2)["legs"] in ([3, 0], [0, 3])
        settle(3, 4, 3, late)
        settle(2, 3, 2, late)
        assert view(s.by_n[2], s.lid)["status"] == "running"
        asyncio.run(cups.sweep(ends - 1))
        assert s.view()["status"] == "running"
        asyncio.run(cups.sweep(ends))
        t = s.view()
        assert t["status"] == "finished" and t["winners"] == [2] and t["reason"] is None
        assert sorted(m["how"] for m in t["matches"]) == ["expired"] * 3 + ["settled"] * 3
        assert refused(3, 4, 4, late) == 409

        # a new season: the same settings, the same players asked
        new = ok(act(s.by_n[1], s.lid, "again"))["league"]
        assert new["status"] == "open" and new["opts"] == t["opts"] and new["name"] == t["name"] and new["me"] == 1
        assert all(ok(s.by_n[n].get(API))["invites"][0]["id"] == new["id"] for n in (2, 3, 4))
        assert act(s.by_n[2], s.lid, "again").status_code == 403


def test_new_season_asks_no_one_for_ever():
    with tempfile.TemporaryDirectory() as tmp:
        app = host.create(Path(tmp), {"google_client_id": "client-123", "dev": True, "online_admin_only": True,
                                      "admins": [f"{NAMES[0].lower()}@example.com"]}, check_google=check)
        (ann, bob, cat, dan), accounts = people(app, 4)
        told, hub = [], app.state.rooms

        async def tell(account_id, message):
            told.append((message["event"], account_id))
        hub.tell = tell

        def over(lid):
            with app.state.store.connect() as c:
                c.execute("UPDATE leagues SET status = 'finished' WHERE id = ?", (lid,))

        def asked():
            """Who was sent live word of an invitation since the last time."""
            out = {a for event, a in told if event == "invite"}
            told.clear()
            return out

        def waiting(client):
            return [i["id"] for i in ok(client.get(API))["invites"]]

        _, b, c_, d = [a["id"] for a in accounts]
        one = made([ann, bob, cat, dan])
        over(one)
        two = ok(act(ann, one, "again"))["league"]["id"]
        assert asked() == {b, c_, d} and waiting(cat) == [two]
        assert act(ann, one, "again").status_code == 409  # one at a time
        ok(act(cat, two, "decline"))
        ok(act(ann, two, "cancel"))
        two = ok(act(ann, one, "again"))["league"]["id"]
        assert asked() == set() and waiting(bob) == [two] and waiting(cat) == []  # there to see, without a word

        # the next season remembers it too, until they join again themselves
        for c in (bob, dan):
            ok(act(c, two, "accept"))
        over(two)
        three = ok(act(ann, two, "again"))["league"]
        assert asked() == {b, d} and waiting(cat) == []
        ok(cat.post(f"{API}/join", json={"code": three["code"]}))
        over(three["id"])
        four = ok(act(ann, three["id"], "again"))["league"]["id"]
        assert asked() == {c_} and waiting(cat) == [four]  # (Bob and Dan had not joined the third)

        # who may not create a league may not do it this way either
        with app.state.store.connect() as c:
            c.execute("UPDATE leagues SET organiser_id = ? WHERE id = ?", (b, one))
        ok(act(ann, four, "cancel"))
        assert act(bob, one, "again").status_code == 403


def test_the_list_is_brief():
    """The list says of each league what its page does, but of the matches only the caller's own and no notes."""
    with tempfile.TemporaryDirectory() as tmp:
        s = Season(Path(tmp), 4)
        asyncio.run(s.play_out(1, 2))
        for n in (1, 3):
            listed, = ok(s.by_n[n].get(API))["leagues"]
            whole = s.view(n)
            own = [{k: v for k, v in m.items() if k != "notes"} for m in whole["matches"] if m["mine"]]
            assert len(own) == 3 and listed["matches"] == own
            assert {k: v for k, v in listed.items() if k not in ("matches", "now")} \
                == {k: v for k, v in whole.items() if k not in ("matches", "now")}


def test_who_left_is_no_champion():
    with tempfile.TemporaryDirectory() as tmp:
        s = Season(Path(tmp), 3)

        async def go():
            await s.play_out(2, 3)
            await s.play_out(2, 1)
            ok(act(s.by_n[1], s.lid, "remove", n=2))
            await s.play_out(3, 1)
        asyncio.run(go())
        t = s.view()
        assert t["status"] == "finished" and t["table"][0]["n"] == 2 and t["winners"] == [3]
        # an account deleted once the season is over has still won it
        s = Season(Path(tmp) / "second", 3)

        async def all_played():
            for x, y in ((2, 3), (2, 1), (3, 1)):
                await s.play_out(x, y)
        asyncio.run(all_played())
        ok(s.by_n[2].delete("/api/me"))
        assert s.view()["winners"] == [2]


def test_times_are_for_the_two_players():
    with tempfile.TemporaryDirectory() as tmp:
        s = Season(Path(tmp), 3)
        slot, when = s.match(2, 3)["slot"], db.now_ms() + HOUR

        def seen(n):
            m = next(m for m in s.view(n)["matches"] if m["slot"] == slot)
            return m["offer"], m["agreedAt"]
        ok(act(s.by_n[2], s.lid, f"matches/{slot}/suggest", times=[when]))
        assert seen(3) == ({"by": 2, "times": [when]}, None) and seen(1) == (None, None)
        ok(act(s.by_n[3], s.lid, f"matches/{slot}/accept", time=when))
        assert seen(2) == (None, when) and seen(1) == (None, None)


def test_back_to_a_match_after_the_last_day():
    with tempfile.TemporaryDirectory() as tmp:
        s = Season(Path(tmp), 4)
        real = db.now_ms

        async def go():
            slot, room_id, _ = await s.started(1, 2)
            lobby, _, _ = await s.room(3, 4)
            ends = s.view()["endsAt"]
            db.now_ms = lambda: ends + 1
            with s.app.state.store.connect() as c:  # a dart thrown a moment ago
                c.execute("UPDATE online_matches SET updated = ? WHERE id = ?", (ends, room_id))
            await s.app.state.leagues.sweep()
            assert ok(act(s.by_n[1], s.lid, f"matches/{slot}/play"))["roomId"] == room_id
            assert act(s.by_n[3], s.lid, f"matches/{lobby}/play").status_code == 409  # not begun: too late
        try:
            asyncio.run(go())
        finally:
            db.now_ms = real


def test_half_a_character():
    """Half an emoji in what an app sends is left out, not an error of the site's."""
    with tempfile.TemporaryDirectory() as tmp:
        app = make_app(Path(tmp))
        (ann, _), _ = people(app, 2)

        def post(path, body):
            return ann.post(f"{API}{path}", content=body, headers={"content-type": "application/json"})
        league = ok(post("", '{"name":"Cup\\ud83c","timeZone":"UTC"}'))["league"]
        assert league["name"] == "Cup"
        assert post("", '{"name":"\\ud83c","timeZone":"UTC"}').status_code == 400
        assert post("", '{"name":"Cup","timeZone":"\\ud83c"}').status_code == 400
        assert post(f"/{league['id']}/invite", '{"accountId":"\\ud800"}').status_code == 403
        assert post("/join", '{"code":"\\ud800"}').status_code == 404


def test_play_it_out():
    with tempfile.TemporaryDirectory() as tmp:
        s = Season(Path(tmp), 4)

        async def go():
            for m in sorted(s.view()["matches"], key=lambda m: m["round"]):
                x, y = sorted((m["a"], m["b"]))  # the lower number wins
                await s.play_out(x, y)

        asyncio.run(go())
        t = s.view(3)
        assert t["status"] == "finished" and t["winners"] == [1]
        assert [(x["n"], x["points"], x["diff"]) for x in t["table"]] == [(1, 6, 6), (2, 4, 2), (3, 2, -2), (4, 0, -6)]


def test_leaving():
    with tempfile.TemporaryDirectory() as tmp:
        s = Season(Path(tmp), 5)

        async def go():
            await s.play_out(2, 3)  # player 2 has played 1 of 4
            await s.play_out(1, 4)
            await s.play_out(1, 5)  # player 1 has played 2 of 4
        asyncio.run(go())
        ok(act(s.by_n[2], s.lid, "leave"))
        assert s.by_n[2].get(f"{API}/{s.lid}").status_code == 404
        t = view(s.by_n[3], s.lid)
        assert all(m["how"] == "void" for m in t["matches"] if 2 in (m["a"], m["b"]))
        assert 2 not in [x["n"] for x in t["table"]] and next(p for p in t["players"] if p["id"] == 2)["struck"]
        assert next(x for x in t["table"] if x["n"] == 3)["played"] == 0

        # the organiser, halfway: the rest are 3-0 to the others, and someone takes over
        ok(act(s.by_n[1], s.lid, "leave"))
        t = view(s.by_n[3], s.lid)
        assert t["organiser"] and t["organiserN"] == 3
        mine = [m for m in t["matches"] if 1 in (m["a"], m["b"]) and m["how"] != "void"]
        assert sorted(m["how"] for m in mine) == ["left", "played", "played"]
        assert next(m for m in mine if m["how"] == "left")["winner"] == 3
        assert 1 in [x["n"] for x in t["table"]]

        # taken out by the organiser, until one is left
        ok(act(s.by_n[3], s.lid, "remove", n=4))
        assert act(s.by_n[3], s.lid, "remove", n=3).status_code == 409
        ok(act(s.by_n[3], s.lid, "remove", n=5))
        t = view(s.by_n[3], s.lid)
        assert t["status"] == "finished" and t["reason"] == "too_few" and t["winners"] == []


def test_account_deletion_and_upgrade():
    with tempfile.TemporaryDirectory() as tmp:
        folder = Path(tmp)
        s = Season(folder, 4)
        app = s.app
        waiting = made(s.clients, start=False, name="Waiting")
        asyncio.run(s.play_out(2, 3))

        async def opened():
            return await s.room(1, 2)
        _, room_id, _ = asyncio.run(opened())
        ok(s.by_n[2].delete("/api/me"))
        t = view(s.by_n[3], s.lid)
        gone = next(p for p in t["players"] if p["id"] == 2)
        assert gone["name"] == "Deleted player" and gone["deleted"] and gone["gone"] == "deleted"
        assert app.state.store.room(room_id) is None or app.state.store.room(room_id)["status"] == "abandoned"
        assert len(view(s.by_n[3], waiting)["players"]) == 3

        ok(s.by_n[1].delete("/api/me"))  # the organiser
        assert view(s.by_n[3], s.lid)["organiser"] and view(s.by_n[3], waiting)["organiser"]

        # a database from before leagues gets the tables; its accounts are kept
        store = app.state.store
        with store.connect() as c:
            c.executescript("DROP TABLE league_seasons; DROP TABLE league_no_more; DROP TABLE league_rooms; DROP TABLE league_notes; DROP TABLE league_fixtures;"
                            "DROP TABLE league_invites; DROP TABLE league_players; DROP TABLE leagues;")
            before = c.execute("SELECT COUNT(*) FROM accounts").fetchone()[0]
        upgraded = hoststore.Store(folder)
        with upgraded.connect() as c:
            assert c.execute("SELECT COUNT(*) FROM leagues").fetchone()[0] == 0
            assert c.execute("SELECT COUNT(*) FROM accounts").fetchone()[0] == before


def test_ordinary_rooms_are_not_scored():
    with tempfile.TemporaryDirectory() as tmp:
        app = make_app(Path(tmp))
        clients, _ = people(app, 2)
        room = ok(clients[0].post("/api/rooms", json={"gameId": "x01"}))["room"]
        ok(clients[1].post("/api/rooms/join", json={"code": room["code"]}))
        assert leagues.fixtures.score(app.state.store.room(room["id"])) is None
        assert "league" not in ok(clients[0].get(f"/api/rooms/{room['id']}"))["room"]


def test_a_settled_match_names_no_other_winner():
    """Settled by the organiser while its result waits to be confirmed: the room names nobody."""
    with tempfile.TemporaryDirectory() as tmp:
        s = Season(Path(tmp), 4)

        async def go():
            slot, room_id, socks = await s.started(3, 2)
            await s.finish(socks, room_id, {3: 3, 2: 0}, confirmed=False)
            assert s.stored(room_id)["winnerSeat"] is not None
            await s.app.state.leagues.settle(s.account[1], s.lid, slot, 2, s.match(3, 2)["due"] + 1)
            return room_id

        room = s.stored(asyncio.run(go()))
        assert room["status"] == "abandoned" and room["winnerSeat"] is None, room
        assert s.match(3, 2)["winner"] == 2


def test_the_organiser_gains_nothing_in_their_own_match():
    """Losing to a rival, they can't take the rival out for a 3-0, nor settle it while it is played."""
    with tempfile.TemporaryDirectory() as tmp:
        s = Season(Path(tmp), 4)

        async def go():
            await s.play_out(2, 3)
            await s.play_out(2, 4)  # the rival has played 2 of 3: what they have not played is awarded
            slot, room_id, socks = await s.started(1, 2)
            await s.leg(socks, room_id, {1: 0, 2: 2})
            for winner in (None, 2):  # (2: given away now, it could be changed to no points later)
                try:
                    await s.app.state.leagues.settle(s.account[1], s.lid, slot, winner, s.match(1, 2)["due"] + 1)
                    raise AssertionError("settled while it was played")
                except leagues.tournaments.Refused as e:
                    assert e.status == 409
            assert s.stored(room_id)["status"] == "playing"
            return room_id

        room_id = asyncio.run(go())
        ok(act(s.by_n[1], s.lid, "remove", n=2))
        assert s.stored(room_id)["status"] == "abandoned"
        m, t = s.match(1, 2), s.view()
        assert (m["how"], m["winner"], m["legs"]) == ("void", None, None)
        assert next(x for x in t["table"] if x["n"] == 1)["points"] == 0
        assert s.match(2, 3)["winner"] == 2  # what was played stands


def main():
    test_rounds()
    test_days_across_a_clock_change()
    test_table()
    test_members_and_organiser()
    test_arranging()
    test_who_was_there()
    test_camera_words_and_results()
    test_walkouts_and_the_live_view_in_a_match()
    test_the_two_minutes_cannot_be_started_afresh()
    test_a_camera_off_during_the_throw_for_the_bull()
    test_settling_and_the_end()
    test_new_season_asks_no_one_for_ever()
    test_the_list_is_brief()
    test_who_left_is_no_champion()
    test_times_are_for_the_two_players()
    test_back_to_a_match_after_the_last_day()
    test_half_a_character()
    test_play_it_out()
    test_leaving()
    test_account_deletion_and_upgrade()
    test_ordinary_rooms_are_not_scored()
    test_a_settled_match_names_no_other_winner()
    test_the_organiser_gains_nothing_in_their_own_match()
    print("online league tests ok")


if __name__ == "__main__":
    main()
