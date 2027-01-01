# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only

"""The new features' daily counts: off, nothing; on, numbers with nothing of who.
Run: python -m tests.test_featurecounts
"""
import asyncio
import json
import re
import tempfile
import time
from pathlib import Path

from fastapi.testclient import TestClient

from server import db, featurecounts, host, onlinesafety
from tests.test_online_leagues import NAMES, Sock, act, check, made, ok, signin

SERVER = Path(host.__file__).parent


def play(app):
    """A bit of everything that is counted. Gives back the accounts and rooms, whose names must be nowhere."""
    async def run():
        store, hub = app.state.store, app.state.rooms
        (ca, ann), (cb, bob), (cc, cat) = (signin(app, n) for n in NAMES[:3])
        if version := onlinesafety.rules(app.state.flags.names):
            for c in (ca, cb, cc):
                ok(c.post("/api/online-rules", json={"version": version}))
        a, b = ann["id"], bob["id"]
        ids = [a, b, cat["id"]]
        code = {c: ok(c.get("/api/friends"))["code"] for c in (ca, cb)}
        ok(ca.post("/api/friends/request", json={"code": code[cb]}))
        ok(ca.post("/api/friends/request", json={"code": code[cb]}))  # (already asked: not another)
        ok(cb.post(f"/api/friends/{a}/accept"))
        ok(cc.post("/api/friends/request", json={"code": code[ca]}))
        ok(ca.post(f"/api/friends/{cat['id']}/decline"))

        async def room(start=True):
            r = await hub.create_room(ann, "x01")
            ids.append(r["id"])
            for _ in range(2):  # (asked again: one invite)
                await hub.invite_friend(ann, r["id"], b)
            if start:
                await hub.join_room(bob, r["code"])
                await hub.start_room(a, r["id"])
            return r["id"]

        rid = await room(start=False)
        await hub.decline_invite(bob, rid)
        await hub.leave_room(a, rid)  # a lobby closed
        await hub.leave_room(b, await room())  # a match left, before a leg is agreed: nobody wins
        rid = await room()
        for _ in range(2):
            store.update_room(rid, status="finished", winner_seat=1, code=None)  # (said twice: one end)
        store.update_room(await room(), status="disputed", winner_seat=None, code=None)
        rid = await room()
        sa, sb = Sock(), Sock()
        for aid, sock in ((a, sa), (b, sb)):
            await hub.handle_message(aid, sock, json.dumps({"type": "room.sub", "roomId": rid}))
        await hub.handle_message(a, sa, json.dumps({"type": "room.act", "roomId": rid, "opId": "o1", "baseSeq": 7,
                                                    "ev": {"t": "dart", "seg": 20, "mult": 1}}))
        assert sa.sent[-1]["type"] == "room.resync", sa.sent[-1]
        await hub.socket_left(b, sb)
        seats = store.room(rid)["seats"]
        seats[1]["graceUntil"] = 1
        store.update_room(rid, seats=seats)
        ok(ca.post(f"/api/rooms/{rid}/forfeit"))
        ids.append((await hub.create_room(ann, "x01"))["id"])
        store.expire_rooms(now_ms=db.now_ms() + 3600_000)  # a lobby left idle

        lid = made([ca], start=False)
        for _ in range(2):
            ok(act(ca, lid, "invite", accountId=b))
        ok(act(cb, lid, "decline"))
        ok(act(ca, lid, "invite", accountId=b))
        ok(act(cb, lid, "accept"))

        me = ok(ca.get("/api/players"))[0]["id"]
        game = {"seq": 1, "game_id": "x01", "game_name": "X01", "opts": {}, "log": [], "started": 1, "players": [me],
                "winner": None, "duration": None, "throws": []}
        for mid, more in (("q1", {"opts": {"career": {"tier": 0}}}), ("q2", {"game_id": "zombies"}), ("q3", {}),
                          ("q4", {"game_id": "zombies", "winner": 0})):
            ok(ca.put(f"/api/matches/{mid}", json={**game, **more}))
            ok(ca.delete(f"/api/matches/{mid}"))  # (q3 is not a new feature, q4 was played to its end)
        await hub.close()
        return ca, cb, ids
    return asyncio.run(run())


WANT = {
    "friend.requested": 2, "friend.accepted": 1, "friend.declined": 1,
    "invite.room.sent": 5, "invite.room.accepted": 4, "invite.room.declined": 1,
    "invite.league.sent": 2, "invite.league.accepted": 1, "invite.league.declined": 1,
    "room.opened": 6, "room.closed": 1, "room.expired": 1,
    "match.started": 4, "match.finished": 1, "match.left": 1, "match.timeout": 1, "match.void": 2, "match.disputed": 1,
    "connection.dropped": 1, "connection.resync": 1, "quit.career": 1, "quit.zombies": 1,
}


def make(folder, **settings):
    return host.create(Path(folder), {"google_client_id": "client-123", "dev": True,
                                      "admins": [f"{NAMES[0].lower()}@example.com"], **settings}, check_google=check)


def rows(app):
    with app.state.store.connect() as c:
        return [tuple(r) for r in c.execute("SELECT * FROM feature_counts ORDER BY what")]


def test_flag():
    def on(**settings):
        with tempfile.TemporaryDirectory() as tmp:
            return make(tmp, **settings).state.store.counting
    assert not any(on(**s) for s in ({}, {"features": []}, {"features": "online"}))  # ("dev" alone doesn't turn it on)
    assert all(on(features=f) for f in ("online, featureCounts", ["featureCounts"], "all"))


def test_off():
    with tempfile.TemporaryDirectory() as tmp:
        app = make(tmp)
        admin, _, _ = play(app)
        assert ok(admin.get("/api/me")).get("counting") is None
        assert admin.post("/api/count", json={"what": "error.online"}).status_code == 404
        assert rows(app) == []
        assert "New features" not in admin.get("/admin").text


def test_on():
    with tempfile.TemporaryDirectory() as tmp:
        app = make(tmp, features="all")
        today = db.now_ms() // 86_400_000
        admin, bob, ids = play(app)
        got = rows(app)
        assert {what: n for _, what, n in got} == WANT, got
        assert {day for day, _, _ in got} <= {today, today + 1}  # (midnight may pass)

        # nothing of who: three columns, a day, a name written in the code and a number
        with app.state.store.connect() as c:
            assert [r["name"] for r in c.execute("PRAGMA table_info(feature_counts)")] == ["day", "what", "n"]
        assert all(what in featurecounts.COUNTS and type(n) is int for _, what, n in got)
        assert not any(i in str(got) for i in [*ids, *NAMES])

        # from an app: only the names for what went wrong there, and nothing with them
        assert ok(bob.get("/api/me"))["counting"] is True
        for bad in ({"what": "match.finished"}, {"what": "error.made-up"}, {"what": 1}, {},
                    {"what": "error.online", "account": "x"}):
            assert bob.post("/api/count", json=bad).status_code == 422, bad
        ok(bob.post("/api/count", json={"what": "error.zombies3d"}))
        assert dict((w, n) for _, w, n in rows(app)) == {**WANT, "error.zombies3d": 1}

        # on /admin: today, the last seven days, ever
        with app.state.store.connect() as c:
            now = db.now_ms() // 86_400_000
            c.executemany("INSERT INTO feature_counts VALUES (?, 'error.other', ?)", [(now, 1), (now - 6, 10), (now - 7, 100)])
        assert app.state.store.feature_counts(int(time.time() * 1000))["error.other"] == (1, 11, 111)
        page = admin.get("/admin").text
        assert re.search(r"App errors: everywhere else</td><td class=n>1</td><td class=n>11</td><td class=n>111</td>", page)
        assert "<td>App errors: Career</td><td class=n>0</td>" in page
        assert bob.get("/admin").status_code == 404

        # everyone's together: 60 a minute
        codes = {TestClient(app).post("/api/count", json={"what": "error.other"}).status_code for _ in range(60)}
        assert codes == {200, 429}


def test_names():
    """Every name the code counts is one of the list: another would be left out without a word."""
    said = set()
    for f in SERVER.glob("*.py"):
        said |= set(re.findall(r'store\.count\("([\w.-]+)"', f.read_text(encoding="utf-8")))
        said |= set(re.findall(r'self\.count\("([\w.-]+)"', f.read_text(encoding="utf-8")))
    assert said and said <= set(featurecounts.COUNTS), said - set(featurecounts.COUNTS)


def main():
    test_flag()
    test_off()
    test_on()
    test_names()
    print("OK")


if __name__ == "__main__":
    main()
