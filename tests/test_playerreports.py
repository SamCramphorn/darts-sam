# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only

"""Reporting a player: who may, what is kept, the match that goes with it, the limits, the admin's list, and off by default.
Run: python -m tests.test_playerreports
"""
import json
import logging
import re
import tempfile
from pathlib import Path

from fastapi.testclient import TestClient

from server import db, host, hoststore, playerreports, x01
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


def typed(total, darts=None):
    return {"t": "visit", "total": total, **({"darts": darts} if darts else {})}


def seen(seg, mult, src="cam"):
    return {"t": "dart", "seg": seg, "mult": mult, "x": 1.5, "y": -99.0, "ts": 123, "src": src}


# Ann by camera, with one dart put right by hand; Bob types totals, and wins the leg in 11 darts. Ann has a dart in the next.
MATCH = [seen(20, 3), seen(20, 1), seen(5, 1, "tap"), typed(180), seen(19, 3), {"t": "next"}, typed(180), seen(25, 2), seen(0, 0), seen(25, 1),
         typed(100, 3), {"t": "bust"}, typed(41, 2), typed(26), seen(20, 3)]


def test_the_match_goes_with_it():
    with tempfile.TemporaryDirectory() as tmp:
        app, c, ids, room = make(tmp, None)
        store, stored = app.state.store, playerreports.Reports(app.state.store)
        with store.connect() as con:  # Bob's matches before this one, and one after it
            con.executemany("INSERT INTO online_averages VALUES (?,?,?,?,?,1)",
                            [(ids["bob"], "before", db.now_ms() - 5000, 1000, 100), (ids["bob"], "after", db.now_ms() + 10**6, 9000, 150)])
        seats = store.room(room)["seats"]
        seats[0]["inputMode"] = "multi-cam"
        store.update_room(room, status="playing", log=MATCH, seats=seats, opts={"start": 501, "legs": 2})
        assert send(c["ann"], room, ids["bob"], reason="cheating").status_code == 200
        kept = stored.all()[0]["match"]
        assert kept["game"] == {**x01.options({}), "legs": 2} and (kept["over"], kept["left_out"]) == (False, 0)
        assert kept["legs"] == [{"seat": 1, "darts": 11}] and len(kept["visits"]) == 10
        assert kept["players"] == [
            {"who": "reporter", "guest": False, "mode": "multi-cam", "camera": 7, "hand": 1, "typed": 1, "points": 277, "darts": 13, "usual": None, "usual_darts": 0},
            {"who": "reported", "guest": False, "mode": "manual", "camera": 0, "hand": 0, "typed": 5, "points": 527, "darts": 14, "usual": 30.0, "usual_darts": 100}]
        assert kept["visits"][0] == {"leg": 1, "seat": 0, "darts": "T20 20 5", "camera": 2, "hand": 1, "typed": 0, "score": 85, "left": 416, "bust": False}
        assert [v["darts"] for v in kept["visits"][2:6:2]] == ["T19 Miss Miss", "Bull Miss 25"] and kept["visits"][6]["bust"]
        assert ids["ann"] not in json.dumps(kept) and "Bad" not in json.dumps(kept)

        # the match goes on, ends and is deleted; what was reported stays as it was
        store.update_room(room, log=MATCH + [{"t": "next"}, typed(180), typed(26)], status="finished", winner_seat=1)
        assert send(c["ann"], room, ids["bob"]).status_code == 200
        store.expire_rooms(now_ms=db.now_ms() + 8 * playerreports.DAY_MS)
        assert store.room(room) is None
        after, before = stored.all()
        assert before["match"] == kept and after["match"]["over"] and len(after["match"]["visits"]) == 12
        assert after["match"]["players"][1]["usual"] == 30.0  # not with this match in it, which has been counted since

        # the list has it in short, and every visit is at an address of its own
        shown, whole = c["cat"].get("/admin/player-reports").text, c["cat"].get(f"/admin/player-reports/{before['id']}/match").text
        for r, n in ((before, 10), (after, 12)):
            assert f'<a href="/admin/player-reports/{r["id"]}/match">Every visit ({n})</a>' in shown
        for words in ("Multi-Cam<br>", "7 darts by camera, 1 by hand, 1 visit typed as a total", "0 darts by camera, 0 by hand, 5 visits typed as a total",
                      "leg 1 to Bob in 11 darts", "112.9 over 14 darts", "30.0 over 100 darts", "None yet", "as it stood then",
                      "501, straight in, double out, first to 2 legs", "a match broken off early"):
            assert words in shown and words in whole, words
        assert "Reported by 1 person" in shown and "sent by" not in shown + whole
        assert "T19 Miss Miss" in whole and "camera and by hand" in whole and "T19 Miss Miss" not in shown and "camera and by hand" not in shown
        assert "<b>Bob</b> reported by Ann, Cheating or false scores" in whole and "Every visit (10)" in whole


def test_the_match_on_the_page_is_escaped():
    with tempfile.TemporaryDirectory() as tmp:
        app, c, ids, room = make(tmp, None)
        with app.state.store.connect() as con:
            con.execute("UPDATE accounts SET nickname = '<script>B' WHERE id = ?", (ids["bob"],))
            con.execute("INSERT INTO online_averages VALUES (?,'before',1,1000,100,1)", (ids["bob"],))
        seats = [{**s, "inputMode": "<img src=x>"} for s in app.state.store.room(room)["seats"]]
        app.state.store.update_room(room, status="playing", log=[{**MATCH[0], "by": 1}, *MATCH[1:]], seats=[*seats, {**seats[1], "seat": 2, "isGuest": True}])
        assert send(c["ann"], room, ids["bob"], text="<script>quote").status_code == 200
        for path in ("", "/1/match"):
            shown = c["cat"].get(f"/admin/player-reports{path}").text
            assert "&lt;script&gt;quote" in shown
            assert "&lt;script&gt;B&#x27;s guest" in shown and "sent by &lt;script&gt;B's app" in shown and "<script" not in shown and "<img" not in shown
        assert [p["usual"] for p in playerreports.Reports(app.state.store).all()[0]["match"]["players"]] == [None, 30.0, None]  # not his guest's


def test_reports_without_a_match():
    logging.getLogger("playerreports").disabled = True  # (it does say so in the log)
    try:
        with tempfile.TemporaryDirectory() as tmp:
            app, c, ids, room = make(tmp, None)
            store = app.state.store
            assert send(c["ann"], room, ids["bob"]).status_code == 200                           # nothing thrown yet
            store.update_room(room, status="playing", log=[typed(60), {"t": "visit"}])
            assert send(c["ann"], room, ids["bob"], reason="name").status_code == 200            # a log that can't be read
            with store.connect() as con:
                con.execute("UPDATE online_matches SET game_id = 'cricket', log_json = ? WHERE id = ?", (json.dumps(MATCH), room))
            assert send(c["ann"], room, ids["bob"], reason="other").status_code == 200           # another game
            assert [r["match"] for r in playerreports.Reports(store).all()] == [None] * 3
            shown = c["cat"].get("/admin/player-reports").text
            assert shown.count("/close") == 3 and "The match" not in shown and "/match" not in shown
            assert c["cat"].get("/admin/player-reports/1/match").status_code == c["cat"].get("/admin/player-reports/9/match").status_code == 404
    finally:
        logging.getLogger("playerreports").disabled = False


def test_the_match_with_the_feature_off_and_from_before_it():
    with tempfile.TemporaryDirectory() as tmp:
        app, c, ids, room = make(tmp)
        app.state.store.update_room(room, status="playing", log=MATCH)
        assert send(c["ann"], room, ids["bob"], text="so good").status_code == 200
        shown = c["cat"].get("/admin/player-reports").text
        assert "so good" in shown and "The match" not in shown and "Reported by" not in shown
        # a database from before the column gains it, and its reports still show
        with app.state.store.connect() as con:
            con.execute("ALTER TABLE player_reports DROP COLUMN match_json")
        store = hoststore.Store(Path(tmp))
        old, = playerreports.Reports(store).all()
        assert (old["text"], old["match"]) == ("so good", None)
        assert "so good" in playerreports._table([old], form=True)
        # and two for the same reason are two reports
        assert send(c["ann"], room, ids["bob"]).status_code == 200 and len(playerreports.Reports(store).all()) == 2


def test_how_many_people_and_visits():
    with tempfile.TemporaryDirectory() as tmp:
        app, c, ids, room = make(tmp, None)
        app.state.store.update_room(room, status="playing", log=[typed(1), typed(0)] * 400)
        for reason in ("abuse", "cheating"):
            assert send(c["ann"], room, ids["bob"], reason=reason).status_code == 200
        kept = playerreports.Reports(app.state.store).all()[0]
        assert (kept["people"], kept["match"]["left_out"], len(kept["match"]["visits"])) == (1, 200, playerreports.VISITS_KEPT)
        assert kept["match"]["players"][0]["points"] == 400 and kept["match"]["visits"][-2]["left"] == 101  # counted from the first
        with app.state.store.connect() as con:
            con.execute("UPDATE player_reports SET reporter_id = ? WHERE id = ?", (ids["cat"], kept["id"]))
        shown = c["cat"].get("/admin/player-reports").text
        assert shown.count("Reported by 2 different people") == 2 and "are not kept" not in shown
        assert "The first 200 visits are not kept" in c["cat"].get(f"/admin/player-reports/{kept['id']}/match").text


def test_nobody_else_in_the_match_is_named():
    with tempfile.TemporaryDirectory() as tmp:
        app, c, ids, room = make(tmp, None)
        seats = app.state.store.room(room)["seats"]
        app.state.store.update_room(room, status="playing", seats=[*seats, {**seats[1], "seat": 2, "controllerAccountId": ids["cat"], "displayName": "Cat"}],
                                    log=[typed(60), typed(45), {**typed(26), "by": 1}, typed(100), {**typed(41), "by": 2}])
        assert send(c["ann"], room, ids["bob"]).status_code == 200
        with app.state.store.connect() as con:
            kept, = con.execute("SELECT match_json FROM player_reports").fetchone()
        assert [p["who"] for p in json.loads(kept)["players"]] == ["reporter", "reported", "other"]
        assert not [who for who in (*ids.values(), "Ann", "Bob", "Cat") if who in kept]
        for path in ("", "/1/match"):
            shown = c["cat"].get(f"/admin/player-reports{path}").text
            assert "<td>Another player</td>" in shown and ids["cat"] not in shown and "Cat" not in shown
            assert "sent by Bob's app" in shown and "sent by Another player's app" in shown


def test_whose_app_sent_it():
    """A visit entered while it was somebody else's turn (onlineform.signed), here three of Bob's by Ann's app."""
    with tempfile.TemporaryDirectory() as tmp:
        app, c, ids, room = make(tmp, None)
        hers = lambda ev: {**ev, "by": 0}  # noqa: E731
        log = [typed(26), hers(typed(180)), typed(41), hers(typed(180)), typed(26), hers(seen(20, 3)), seen(19, 3), hers(seen(12, 2)), typed(26), typed(45)]
        app.state.store.update_room(room, status="playing", log=log, opts={"start": 501, "legs": 2})
        assert send(c["ann"], room, ids["bob"], reason="cheating").status_code == 200
        kept = playerreports.Reports(app.state.store).all()[0]["match"]
        assert ["by" in p for p in kept["players"]] == [False, True] and kept["players"][1]["by"] == {"0": 3}
        assert [v.get("by") for v in kept["visits"]] == [None, 0, None, 0, None, 0, None, None]
        shown, whole = (c["cat"].get(f"/admin/player-reports{path}").text for path in ("", "/1/match"))
        for text in (shown, whole):  # in short: beside his average, that it is hers
            assert text.count("<br>3 visits <b>sent by Ann's app</b></td><td>") == 1 and "it wasn't that app's turn" in text
        assert shown.count("sent by") == 2 and "sent by Bob" not in whole
        assert whole.count("<td>typed, <b>sent by Ann's app</b></td>") == 2 and whole.count("<td>camera, <b>sent by Ann's app</b></td>") == 1


def test_each_report_is_kept():
    """A second one for the same reason has what was said and scored since, and not all of what the first had."""
    with tempfile.TemporaryDirectory() as tmp:
        app, c, ids, room = make(tmp, None)
        stored = playerreports.Reports(app.state.store)
        assert send(c["ann"], room, ids["bob"], reason="cheating", text="first").status_code == 200
        first = stored.all()[0]["id"]
        assert stored.close(first)
        app.state.store.update_room(room, status="playing", log=MATCH, opts={"start": 501, "legs": 2})
        assert send(c["ann"], room, ids["bob"], reason="cheating", text="second").status_code == 200
        two = stored.all()  # the first as it was: closed, and without a match, as there was none yet
        assert [(r["text"], r["closed"] is None, len((r["match"] or {"visits": ()})["visits"]), r["people"]) for r in two] == [
            ("second", True, 10, 1), ("first", False, 0, 1)]
        # what the match was then, and what was written, is there after the next one too
        app.state.store.update_room(room, log=[typed(60), typed(45), typed(26), typed(41)])
        chat = [{"id": "m1", "fromAccountId": ids["bob"], "fromName": "Bob", "text": "I know where you live", "ts": 1}]
        body = playerreports.PlayerReport(accountId=ids["bob"], reason="cheating", messageId="m1")
        stored.add(ids["ann"], app.state.store.room(room), chat, body)
        stored.add(ids["ann"], app.state.store.room(room), [{**chat[0], "id": f"n{n}", "text": "sorry"} for n in range(30)], body)
        assert [(len(r["match"]["visits"]) if r["match"] else 0, {m["text"] for m in r["chat"]}) for r in stored.all()][:3] == [
            (4, {"sorry"}), (4, {"I know where you live"}), (10, set())]
        # and each counts for the day's limit
        for _ in range(playerreports.DAY_MOST - 4):
            stored.add(ids["ann"], app.state.store.room(room), [], body)
        before = stored.all()
        try:
            stored.add(ids["ann"], app.state.store.room(room), [], body)
            raise AssertionError("past the day's limit")
        except playerreports.TooMany:
            assert stored.all() == before and len(before) == playerreports.DAY_MOST


def test_a_page_of_reports():
    with tempfile.TemporaryDirectory() as tmp:
        app, c, ids, room = make(tmp, None)
        store, most, path = app.state.store, playerreports.PAGE, "/admin/player-reports"
        store.update_room(room, status="playing", log=[typed(1), typed(0)] * 400)
        assert send(c["ann"], room, ids["bob"], text="report 0.").status_code == 200
        with store.connect() as con:  # many more like it, each a minute older than the last; the oldest of all still open
            for n in range(1, 2 * most + 5):
                con.execute("""INSERT INTO player_reports (ts, reporter_id, reported_id, reported_name, room_id, game_id, reason, text, chat_json, closed, match_json)
                               SELECT ts - ?, reporter_id, reported_id, reported_name, room_id, game_id, reason, ?, chat_json, ?, match_json
                               FROM player_reports WHERE id = 1""", (n * 60_000, f"report {n}.", None if n == 2 * most + 4 else 1))
        order = [0, 2 * most + 4, *range(1, 2 * most + 4)]
        pages = [c["cat"].get(f"{path}?page={n}").text for n in (1, 2, 3)]
        for n, text in enumerate(pages):
            assert [int(m) for m in re.findall(r"report ([0-9]+)\.", text)] == order[n * most:(n + 1) * most]
            assert ("Newer reports" in text, "Older reports" in text) == (n > 0, n < 2) and len(text) < 60_000  # (each of them kept 600 visits)
        assert f'<a href="{path}?page=1">Newer reports</a> · <a href="{path}?page=3">Older reports</a>' in pages[1]
        for odd in ("", "?page=", "?page=0", "?page=-1", "?page=x", "?page=1.5", "?page=%C2%B2", "?page=" + "9" * 40):
            assert c["cat"].get(path + odd).text == pages[0], odd
        assert c["cat"].get(f"{path}?page=9").status_code == 200
        # no more on a page than fit, and no more pages than there are
        with store.connect() as con:
            con.execute("DELETE FROM player_reports WHERE id > ?", (most,))
        assert "Older reports" not in c["cat"].get(path).text
        for who in (TestClient(app), c["ann"], c["bob"]):
            assert who.get(f"{path}?page=2").status_code == who.get(f"{path}/1/match").status_code == 404
        # with the feature off all are on one page, as they were, and what was kept can still be read
        with store.connect() as con:
            con.execute("""INSERT INTO player_reports (ts, reporter_id, reported_id, reported_name, room_id, game_id, reason, text, chat_json)
                           SELECT ts, reporter_id, reported_id, reported_name, room_id, game_id, reason, text, chat_json FROM player_reports""")
        store.online_form = False
        text = c["cat"].get(f"{path}?page=2").text
        assert text.count("<b>Bob</b>") >= 2 * most and "Older reports" not in text and "Every visit (600)" in c["cat"].get(f"{path}/1/match").text


if __name__ == "__main__":
    for name, test in list(globals().items()):
        if name.startswith("test_"):
            test()
    print("player report tests ok")
