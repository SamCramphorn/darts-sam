# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only

"""Reporting a player: who may, what is kept, the limits, the admin's list, and off by default.
Run: python -m tests.test_playerreports
"""
import tempfile
from pathlib import Path

from fastapi.testclient import TestClient

from server import host, playerreports
from tests.test_online import check


def make(tmp, features="online, playerReports"):
    """The site, and Ann, Bob and Cat signed in: Ann and Bob in a room, Cat (an admin) outside it."""
    settings = {"google_client_id": "client-123", "dev": True, "admins": ["cat@example.com"]}
    if features is not None:
        settings["features"] = features
    app = host.create(Path(tmp), settings, check_google=check)
    clients, ids = {}, {}
    for name in ("ann", "bob", "cat"):
        clients[name] = TestClient(app)
        ids[name] = clients[name].post("/auth/google", json={"credential": f"tok-{name}"}).json()["account"]["id"]
    room = clients["ann"].post("/api/rooms", json={"gameId": "x01"}).json()["room"]
    joined = clients["bob"].post("/api/rooms/join", json={"code": room["code"], "displayName": "Bad <b>Bob"})
    assert joined.status_code == 200, joined.text
    return app, clients, ids, room["id"]


def said(app, room_id, account_id, name, text):
    """A chat message as RoomsHub._on_chat keeps it."""
    buf = app.state.rooms._chat.setdefault(room_id, [])
    buf.append({"id": f"m{len(buf)}", "fromAccountId": account_id, "fromSeat": 0, "fromName": name, "text": text, "ts": 1000 + len(buf)})
    return buf[-1]["id"]


def send(client, room_id, target, **more):
    return client.post(f"/api/rooms/{room_id}/report", json={"accountId": target, "reason": "abuse", **more})


def test_off_is_refused():
    for features in (["online"], "online"):  # (with online play off too there is no room to report from)
        with tempfile.TemporaryDirectory() as tmp:
            app, c, ids, room = make(tmp, features)
            assert send(c["ann"], room, ids["bob"]).status_code == 403, features
            assert playerreports.Reports(app.state.store).all() == []


def test_who_may_report():
    with tempfile.TemporaryDirectory() as tmp:
        app, c, ids, room = make(tmp)
        stored = playerreports.Reports(app.state.store)
        assert send(TestClient(app), room, ids["bob"]).status_code == 401
        assert send(c["cat"], room, ids["bob"]).status_code == 404         # not in the room
        assert send(c["ann"], "0" * 16, ids["bob"]).status_code == 404     # no such room
        assert send(c["ann"], room, ids["cat"]).status_code == 400         # they aren't in it
        assert send(c["ann"], room, ids["ann"]).status_code == 400         # themselves
        assert send(c["ann"], room, ids["bob"], reason="dull").status_code == 400
        assert stored.all() == []


def test_what_is_kept():
    with tempfile.TemporaryDirectory() as tmp:
        app, c, ids, room = make(tmp)
        first = said(app, room, ids["bob"], "Bob", "<i>first")
        for n in range(playerreports.CHAT_KEPT):
            said(app, room, ids["ann"], "Ann", f"line {n}")
        said(app, room, ids["cat"], "Cat", "somebody else")
        r = send(c["ann"], room, ids["bob"], text="x" * 900, messageId=first)
        assert (r.status_code, r.json()) == (200, {"ok": True})
        kept, = playerreports.Reports(app.state.store).all()
        assert (kept["reporter_id"], kept["reported_id"], kept["room_id"]) == (ids["ann"], ids["bob"], room)
        assert (kept["reported_name"], kept["game_id"], len(kept["text"])) == ("Bad <b>Bob", "x01", playerreports.TEXT_MAX)
        assert len(kept["chat"]) == playerreports.CHAT_KEPT  # and the old message it is about is among them
        assert kept["chat"][0] == {"who": "reported", "text": "<i>first", "ts": 1000, "about": True}
        assert kept["chat"][-1]["who"] == "other"  # the others in the room aren't named
        assert ids["cat"] not in kept["chat_json"] and "Cat" not in kept["chat_json"]
        # Bob, who wrote and then left the lobby, can still be reported
        assert c["bob"].post(f"/api/rooms/{room}/leave").status_code == 200
        assert send(c["ann"], room, ids["bob"]).status_code == 200


def test_the_reported_player_is_told_nothing():
    with tempfile.TemporaryDirectory() as tmp:
        app, c, ids, room = make(tmp)
        told = []

        async def note(*args, **kw):
            told.append(args)
        app.state.rooms._broadcast = app.state.rooms._send_to_account = note
        # (all but the site's clock, which a room's answer carries and which moves by itself)
        seen = lambda: [{k: v for k, v in c["bob"].get(p).json().items() if k != "now"}  # noqa: E731
                        for p in ("/api/me", f"/api/rooms/{room}", "/api/friends")]
        before = seen()
        assert send(c["ann"], room, ids["bob"]).status_code == 200
        assert told == [] and seen() == before


def test_limits():
    with tempfile.TemporaryDirectory() as tmp:
        app, c, ids, room = make(tmp)
        assert [send(c["ann"], room, ids["bob"]).status_code for _ in range(6)] == [200] * 5 + [429]
        assert send(c["bob"], room, ids["ann"]).status_code == 200  # each their own
        stored = playerreports.Reports(app.state.store)
        body = playerreports.PlayerReport(accountId=ids["bob"], reason="other")
        for _ in range(playerreports.DAY_MOST - 5):
            stored.add(ids["ann"], app.state.store.room(room), [], body)
        try:
            stored.add(ids["ann"], app.state.store.room(room), [], body)
            raise AssertionError("past the day's limit")
        except playerreports.TooMany:
            pass
        assert len(stored.all()) == playerreports.DAY_MOST + 1


def test_admin_only():
    with tempfile.TemporaryDirectory() as tmp:
        app, c, ids, room = make(tmp)
        mid = said(app, room, ids["bob"], "Bob", "<script>x</script>")
        assert send(c["ann"], room, ids["bob"], text="<img src=x>", messageId=mid).status_code == 200
        n = playerreports.Reports(app.state.store).all()[0]["id"]
        for who in (TestClient(app), c["ann"], c["bob"]):
            assert who.get("/admin/player-reports").status_code == 404
            assert who.post(f"/admin/player-reports/{n}/close").status_code == 404
        shown = c["cat"].get("/admin/player-reports").text
        assert "&lt;script&gt;" in shown and "<script>" not in shown and "<img" not in shown and "Bad &lt;b&gt;Bob" in shown
        assert f"/admin/player-reports/{n}/close" in shown
        assert c["cat"].post(f"/admin/player-reports/{n}/close", headers={"origin": "https://elsewhere.example"}).status_code == 403
        after = c["cat"].post(f"/admin/player-reports/{n}/close").text
        assert "Closed" in after and "<form" not in after
        assert c["cat"].post("/admin/player-reports/999/close").status_code == 404


def test_how_long():
    with tempfile.TemporaryDirectory() as tmp:
        app, c, ids, room = make(tmp)
        stored = playerreports.Reports(app.state.store)
        assert send(c["ann"], room, ids["bob"]).status_code == 200
        assert send(c["bob"], room, ids["ann"]).status_code == 200
        with app.state.store.connect() as db:
            db.execute("UPDATE player_reports SET ts = ts - ? WHERE reporter_id = ?", (playerreports.KEPT_MS + 1, ids["ann"]))
        assert (stored.expire(), len(stored.all())) == (1, 1)
        assert c["ann"].delete("/api/me").status_code == 200  # a report goes with either account
        assert stored.all() == []


if __name__ == "__main__":
    for name, test in list(globals().items()):
        if name.startswith("test_"):
            test()
    print("player report tests ok")
