# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only

"""Blocking somebody from inside a room, an admin's suspension, and the yes to the rules
(server/onlinesafety.py): off by default, what each refuses, and what stays open.
Run: python -m tests.test_onlinesafety
"""
import asyncio
import tempfile
from contextlib import contextmanager
from pathlib import Path

from fastapi.testclient import TestClient

from server import db, host, hoststore, onlinesafety, rooms
from tests.test_online import Sock, check
from tests.test_online_leagues import Season

SAFE = "online, playerReports, playerBlock, accountSuspend"


@contextmanager
def site(features=SAFE, agreed=True, **more):
    """Ann and Bob are players, Cat is an admin. In a site's own settings: not "dev" and lenient.
    agreed: all three have said yes to the rules, where there are any."""
    with tempfile.TemporaryDirectory() as tmp:
        app = host.create(Path(tmp), {"google_client_id": "client-123", "dev": True, "admins": ["cat@example.com"],
                                      "features": features, **more}, check_google=check)
        clients = [TestClient(app) for _ in range(3)]
        ids = [c.post("/auth/google", json={"credential": f"tok-{n}"}).json()["account"]["id"]
               for c, n in zip(clients, ("ann", "bob", "cat"))]
        version = onlinesafety.rules(app.state.flags.names)
        for c in clients if agreed and version else ():
            assert c.post("/api/online-rules", json={"version": version}).status_code == 200
        yield app, clients, ids


def room_of(host_, *others):
    room = host_.post("/api/rooms", json={"gameId": "x01"}).json()["room"]
    for c in others:
        assert c.post("/api/rooms/join", json={"code": room["code"]}).status_code == 200
    return room


def block(client, room, target):
    return client.post(f"/api/rooms/{room['id']}/block", json={"accountId": target})


async def lines(app, room, ids):
    """Each one's live line, in the room."""
    hub, socks = app.state.rooms, [Sock() for _ in ids]
    for sock, aid in zip(socks, ids):
        await hub.socket_joined(aid, sock)
        await hub.handle_message(aid, sock, f'{{"type": "room.sub", "roomId": "{room["id"]}"}}')
    return socks


async def say(app, room, aid, sock, kind, barred=None, **more):
    import json
    await app.state.rooms.handle_message(aid, sock, json.dumps({"type": kind, "roomId": room["id"], **more}), barred)


def got(sock, kind):
    return [m for m in sock.sent if m["type"] == kind]


def test_block_who_may():
    with site("online") as (app, (ann, bob, cat), (a, b, c)):
        room = room_of(ann, bob)
        assert block(ann, room, b).status_code == 403
        assert app.state.store.friendship(a, b) is None
    with site() as (app, (ann, bob, cat), (a, b, c)):
        room = room_of(ann, bob)
        assert block(TestClient(app), room, b).status_code == 401
        assert block(cat, room, b).status_code == 404  # not in it
        assert block(ann, {"id": "0" * 16}, b).status_code == 404
        assert block(ann, room, c).status_code == 400 and block(ann, room, a).status_code == 400
        assert block(ann, room, b).json() == {"ok": True}
        assert [f["accountId"] for f in ann.get("/api/friends").json()["blocked"]] == [b]  # to be undone there
        assert bob.get("/api/friends").json()["blocked"] == []


def test_both_block_each_other():
    """Each can lift only their own block, and the one made second is still there when the first has gone."""
    with site() as (app, (ann, bob, cat), (a, b, c)):
        store = app.state.store
        with store.connect() as db_:
            db_.execute("ALTER TABLE friendships DROP COLUMN also")  # as older versions have it
        hoststore.Store(store.folder)  # started again with this one
        room = room_of(ann, bob)
        listed = lambda who: [f["accountId"] for f in who.get("/api/friends").json()["blocked"]]  # noqa: E731
        lift = lambda who, other: who.delete(f"/api/friends/{other}").status_code  # noqa: E731
        apart = lambda: store.blocks_among((a, b)) == {frozenset((a, b))}  # noqa: E731
        for one, two, first, second in ((ann, bob, a, b), (bob, ann, b, a)):
            assert block(one, room, second).status_code == 200 and lift(two, first) == 404  # not theirs to lift
            assert block(two, room, first).status_code == 200
            assert (listed(one), listed(two)) == ([second], [first])
            code = one.get("/api/friends").json()["code"]
            assert two.post("/api/friends/request", json={"code": code}).status_code == 409  # their own block, so they are told
            assert lift(one, second) == 200 and (listed(one), listed(two)) == ([], [first]) and apart()
            assert lift(one, second) == 404
            assert block(one, room, second).status_code == 200  # and the other way round
            assert lift(two, first) == 200 and (listed(one), listed(two)) == ([second], []) and apart()
            assert lift(one, second) == 200 and (listed(one), listed(two)) == ([], []) and not apart()
        # Bob's own list tells him nothing of whether, or when, she had blocked him first: not by its order, nor by its times
        (real, db.now_ms), now = (db.now_ms, lambda: now[0]), [db.now_ms()]
        try:
            for hers in (False, True):
                for who, other in ((ann, b),) * hers + ((bob, c), (bob, a)):
                    now[0] += 1000
                    assert who.post(f"/api/friends/{other}/block").status_code == 200
                assert [(f["accountId"], f["updated"]) for f in bob.get("/api/friends").json()["blocked"]] == [(a, now[0]), (c, now[0] - 1000)]
                now[0] += 1000
                assert bob.post(f"/api/friends/{a}/block").status_code == 200  # once more
                assert bob.get("/api/friends").json()["blocked"][0]["updated"] == now[0]
                assert lift(bob, a) == lift(bob, c) == 200
            assert lift(ann, b) == 200
        finally:
            db.now_ms = real


def test_blocked_neither_joins_the_other():
    with site() as (app, (ann, bob, cat), (a, b, c)):
        room = room_of(ann, bob)
        assert block(bob, room, a).status_code == 200
        for who in (ann, bob):
            assert who.post(f"/api/rooms/{room['id']}/leave").status_code == 200
        for host_, guest in ((ann, bob), (bob, ann)):
            again = room_of(host_)
            r = guest.post("/api/rooms/join", json={"code": again["code"]})
            assert (r.status_code, r.json()["detail"]) == (404, rooms.NO_ROOM)  # as for a code nobody has
            assert host_.post(f"/api/rooms/{again['id']}/leave").status_code == 200
        shared = room_of(cat, ann)  # nor a room of somebody else's that the other is in
        assert bob.post("/api/rooms/join", json={"code": shared["code"]}).status_code == 404


def test_nothing_passes_between_them():
    with site() as (app, (ann, bob, cat), (a, b, c)):
        room = room_of(ann, bob, cat)

        async def go():
            sa, sb, sc = await lines(app, room, (a, b, c))
            await say(app, room, b, sb, "room.chat", text="before")
            await say(app, room, b, sb, "room.rtc.state", audio=True, video=True, source="cam")
            assert len(got(sa, "room.chat")) == 1 and got(sa, "room.rtc.state")[-1]["video"]
            app.state.store.block_friend(a, b)
            for s in (sa, sb, sc):
                s.sent.clear()
            await app.state.rooms.blocked(a, b)
            off = got(sa, "room.rtc.state")[-1]
            assert (off["fromAccountId"], off["audio"], off["video"]) == (b, False, False)
            assert got(sb, "room.rtc.state")[-1]["fromAccountId"] == a and not got(sc, "room.rtc.state")
            assert off["apart"] and got(sb, "room.rtc.state")[-1]["apart"]  # (a call already up is closed at both ends)
            for sock, sees in ((sa, False), (sb, True), (sc, True)):  # what was written before goes too, for the two
                state = got(sock, "room.state")[-1]["room"]
                assert (bool(state["chat"]), b in state["rtcPeers"]) == (sees, sees)
            for s in (sa, sb, sc):
                s.sent.clear()
            await say(app, room, b, sb, "room.chat", text="after")
            await say(app, room, b, sb, "room.rtc.state", audio=True, video=False, source="none")
            await say(app, room, b, sb, "room.rtc.offer", toAccountId=a, sdp="v=0")
            await say(app, room, b, sb, "room.rtc.ice", toAccountId=a, candidate={"candidate": "x"})
            await say(app, room, b, sb, "room.rtc.offer", toAccountId=c, sdp="v=0")
            assert sa.sent == []
            assert [m["type"] for m in sc.sent] == ["room.chat", "room.rtc.state", "room.rtc.offer"]
            assert not got(sb, "room.err")  # and Bob is told nothing
            # the match itself goes on for all three
            started = ann.post(f"/api/rooms/{room['id']}/start")
            assert started.status_code == 200 and started.json()["room"]["chat"] == []
            await say(app, room, b, sb, "room.react", code="nice")
        asyncio.run(go())
        read = ann.get(f"/api/rooms/{room['id']}").json()["room"]
        assert read["chat"] == [] and read["status"] == "playing"
        app.state.flags.names = frozenset({"online"})  # off again: as it was
        assert len(ann.get(f"/api/rooms/{room['id']}").json()["room"]["chat"]) == 2


def test_a_league_match_goes_on_without_the_view():
    with tempfile.TemporaryDirectory() as tmp:
        s = Season(Path(tmp), 4)  # ("dev" with no features named: nothing is off)

        async def go():
            slot, room_id, socks = await s.room(1, 2)
            assert s.by_n[1].post(f"/api/rooms/{room_id}/block", json={"accountId": s.account[2]}).status_code == 200
            await s.app.state.rooms.blocked(s.account[1], s.account[2])
            assert socks[1].sent[-1]["room"]["league"]["withoutView"]
            n = s.n_of[s.stored(room_id)["hostId"]]
            assert s.by_n[n].post(f"/api/rooms/{room_id}/start").status_code == 200
        asyncio.run(go())


def test_suspend():
    with site("online, playerReports") as (app, (ann, bob, cat), (a, b, c)):
        assert cat.post(f"/admin/accounts/{b}/suspend").status_code == 403  # off, for an admin too
        assert "Suspend" not in cat.get("/admin/player-reports").text
    with site() as (app, (ann, bob, cat), (a, b, c)):
        room = room_of(bob, ann)
        code = ann.get("/api/friends").json()["code"]
        assert ann.post(f"/api/rooms/{room['id']}/report", json={"accountId": b, "reason": "abuse"}).status_code == 200
        path = f"/admin/accounts/{b}/suspend"
        assert path in cat.get("/admin/player-reports").text
        for who in (TestClient(app), ann, bob):
            assert who.post(path).status_code == 404
        assert cat.post(f"/admin/accounts/{c}/suspend").status_code == 404  # not an admin
        assert cat.post(f"/admin/accounts/{'0' * 16}/suspend").status_code == 404
        assert bob.post("/api/friends/request", json={"code": code}).status_code == 200
        after = cat.post(path).text
        assert f"/admin/accounts/{b}/unsuspend" in after and path not in after
        assert bob.get("/api/me").json()["account"]["suspended"] is True
        assert ann.get(f"/api/rooms/{room['id']}").json()["room"]["status"] == "abandoned"  # he was put out of it
        for url, body in (("/api/rooms", {"gameId": "x01"}), ("/api/rooms/join", {"code": "ABC234"}),
                          ("/api/friends/request", {"code": code}), ("/api/friends/code/rotate", {}),
                          ("/api/online-tournaments", {"name": "Cup"}), ("/api/leagues/join", {"code": "ABC234"})):
            r = bob.post(url, json=body)
            assert (r.status_code, r.json()["detail"]) == (403, onlinesafety.SUSPENDED), url
        # still his: his own games, getting away from people, and leaving altogether
        assert bob.get("/api/players").status_code == 200 and bob.post("/api/players", json={"name": "Mate"}).status_code == 200
        assert bob.post(f"/api/friends/{a}/block").status_code == 200 and bob.get("/api/friends").status_code == 200

        async def go():
            sock = Sock()
            who = app.state.store.account_by_sub("g-2")
            for kind in ("room.sub", "room.chat"):
                await say(app, room, b, sock, kind, onlinesafety.barred(who, None), text="hello")
            assert [m["code"] for m in sock.sent] == ["suspended"] * 2
        asyncio.run(go())
        # turned off again, it holds, and can be lifted
        app.state.flags.names = frozenset({"online"})
        assert bob.post("/api/rooms", json={"gameId": "x01"}).status_code == 403
        assert "None" not in cat.post(f"/admin/accounts/{b}/unsuspend").text
        assert "suspended" not in bob.get("/api/me").json()["account"]
        assert bob.post("/api/rooms", json={"gameId": "x01"}).status_code == 200


def test_the_live_line_of_somebody_suspended():
    with site() as (app, (ann, bob, cat), (a, b, c)):
        room = room_of(bob, ann)
        with bob.websocket_connect("/ws") as line:
            assert line.receive_json()["type"] == "hello"
            app.state.store.suspend(b, True)
            line.send_json({"type": "room.sub", "roomId": room["id"]})
            assert line.receive_json()["code"] == "suspended"
            line.send_json({"type": "ping"})
            assert line.receive_json()["type"] == "pong"


def test_rules_first():
    with site() as (app, (ann, bob, cat), ids):
        assert "rulesDue" not in ann.get("/api/me").json()
        assert ann.post("/api/online-rules", json={"version": onlinesafety.RULES}).status_code == 403
        assert ann.get("/terms.html").status_code == 404 and TestClient(app).get("/terms.html").status_code == 404
        assert "Draft" in cat.get("/terms.html").text  # the owner can read it before anybody is asked
    with site(SAFE + ", onlineRules, onlineTournaments, onlineLeagues", agreed=False) as (app, (ann, bob, cat), (a, b, c)):
        assert "Draft" in TestClient(app).get("/terms.html").text
        code = bob.get("/api/friends").json()["code"]
        tries = (("/api/rooms", {"gameId": "x01"}), ("/api/friends/request", {"code": code}),
                 ("/api/online-tournaments", {"name": "Cup"}), ("/api/leagues", {"name": "L", "timeZone": "Europe/London"}))
        for who in (ann, cat):  # an admin is asked as everybody is
            assert who.get("/api/me").json()["rulesDue"] == onlinesafety.RULES
            for url, body in tries:
                r = who.post(url, json=body)
                assert (r.status_code, r.json()["code"]) == (403, "rules"), url
        assert ann.post("/api/online-rules", json={"version": "older"}).status_code == 409
        assert TestClient(app).post("/api/online-rules", json={"version": onlinesafety.RULES}).status_code == 401
        assert ann.post("/api/online-rules", json={"version": onlinesafety.RULES}).status_code == 200
        assert "rulesDue" not in ann.get("/api/me").json()
        for url, body in tries:
            assert ann.post(url, json=body).status_code == 200, url
        room = ann.get("/api/rooms/active").json()["room"]
        assert bob.post("/api/rooms/join", json={"code": room["code"]}).status_code == 403

        async def go():
            sock = Sock()
            await say(app, room, b, sock, "room.sub", onlinesafety.barred({"id": b}, onlinesafety.RULES))
            assert sock.sent[-1]["code"] == "rules"
            # already in its seat, on the line, when the rules came in: nothing it says reaches the others
            due = onlinesafety.barred({"id": b}, onlinesafety.RULES)
            assert bob.post("/api/online-rules", json={"version": onlinesafety.RULES}).status_code == 200
            assert bob.post("/api/rooms/join", json={"code": room["code"]}).status_code == 200
            sa, sb = await lines(app, room, (a, b))
            await say(app, room, b, sb, "room.rtc.state", audio=False, video=True, source="cam")
            talk = (("room.chat", {"text": "hi"}), ("room.react", {"code": "nice"}), ("room.rtc.offer", {"toAccountId": a, "sdp": "v=0"}),
                    ("room.rtc.answer", {"toAccountId": a, "sdp": "v=0"}), ("room.rtc.ice", {"toAccountId": a, "candidate": {"candidate": "x"}}),
                    ("room.rtc.state", {"audio": True, "video": True, "source": "cam"}))

            async def refused(*tries):
                sa.sent.clear()
                for kind, more in tries:
                    sb.sent.clear()
                    await say(app, room, b, sb, kind, due, **more)
                    assert [m.get("code") for m in sb.sent] == ["rules"] and sa.sent == [], kind
            await refused(*talk, ("room.ready", {"ready": True}))
            await say(app, room, b, sb, "room.rtc.state", due, audio=False, video=False)
            assert got(sa, "room.rtc.state")[-1]["video"] is False  # off, it can always switch
            assert ann.post(f"/api/rooms/{room['id']}/start").status_code == 200
            await refused(*talk)
            sb.sent.clear()
            await say(app, room, b, sb, "room.sub", due)
            assert got(sb, "room.state") and not got(sb, "room.err")  # the match itself goes on
        asyncio.run(go())
        # somebody who has agreed to more than is asked here (Find a match was on, and is off again) is left alone
        app.state.store.agree_rules(b, onlinesafety.RULES + onlinesafety.STRANGERS)
        assert "rulesDue" not in bob.get("/api/me").json() and bob.get("/api/rooms/active").status_code == 200
        # a new version asks again
        old, onlinesafety.RULES = onlinesafety.RULES, "next"
        try:
            assert ann.get("/api/me").json()["rulesDue"] == "next"
        finally:
            onlinesafety.RULES = old


def test_the_part_of_the_rules_about_strangers():
    """It is hidden until "matchmaking" is on: whoever said yes before that is asked once more."""
    with tempfile.TemporaryDirectory() as tmp:
        for features, due in ((SAFE + ", onlineRules", onlinesafety.RULES),
                              (SAFE + ", onlineRules, matchmaking", onlinesafety.RULES + "+random"),
                              (SAFE + ", onlineRules", None)):  # turned off again
            app = host.create(Path(tmp), {"google_client_id": "client-123", "features": features}, check_google=check)
            ann = TestClient(app, base_url="https://testserver")
            assert ann.post("/auth/google", json={"credential": "tok-ann"}).json().get("rulesDue") == due
            room = ann.post("/api/rooms", json={"gameId": "x01"})
            assert room.status_code == (403 if due else 200)
            if due:
                other = onlinesafety.RULES if due.endswith("+random") else onlinesafety.RULES + "+random"
                assert ann.post("/api/online-rules", json={"version": other}).status_code == 409
                assert ann.post("/api/online-rules", json={"version": due}).status_code == 200
                assert "rulesDue" not in ann.get("/api/me").json()


def test_the_gate():
    for method, path, shut in (("POST", "/api/rooms", True), ("POST", "/api/rooms/", True), ("GET", "/api/rooms/x", False),
                               ("POST", "/api/rooms/x/leave", False), ("POST", "/api/roomsy", False), ("DELETE", "/api/friends/x", False),
                               ("POST", "/api/leagues/x/matches/1/play", True), ("POST", "/api/leagues/x/leave", False),
                               ("PUT", "/api/matches/1", False), ("POST", "/api/friends/x/block", False)):
        assert onlinesafety.gated(method, path) is shut, (method, path)


if __name__ == "__main__":
    for name, test in list(globals().items()):
        if name.startswith("test_"):
            test()
    print("online safety tests ok")
