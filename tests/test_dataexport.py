# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only

"""An account's data as one zip (server/dataexport.py): all of its own, nothing
of another's, refused while the feature is off. Run: python -m tests.test_dataexport"""
import io
import json
import sys
import tempfile
import zipfile
from pathlib import Path

sys.modules["cv2"] = None
sys.modules["numpy"] = None

from fastapi.testclient import TestClient  # noqa: E402

from server import auth, dataexport, db, host, onlinesafety  # noqa: E402

NAMES = ["Ann", "Bob", "Cat"]
JPEG = b"\xff\xd8\xff" + b"picture" * 50
URL = "/api/me/export"


def check(credential, client_id):
    if credential not in NAMES:
        raise auth.Rejected("no")
    return {"sub": f"g-number-{credential}", "email": f"{credential.lower()}@example.com", "name": credential}


def ok(r):
    assert r.status_code == 200, (r.status_code, r.text)
    return r.json()


def make(folder, features, **more):
    app = host.create(Path(folder), {"google_client_id": "client-123", "dev": True, "features": features, **more},
                      check_google=check)
    clients = [TestClient(app) for _ in NAMES]
    accounts = [ok(c.post("/auth/google", json={"credential": n}))["account"] for c, n in zip(clients, NAMES)]
    if version := onlinesafety.rules(app.state.flags.names):
        for c in clients:
            ok(c.post("/api/online-rules", json={"version": version}))
    return app, clients, accounts


def read(r) -> tuple[dict, dict]:
    """The zip's JSON files by name, and every file's bytes."""
    assert r.status_code == 200, (r.status_code, r.text)
    raw = {n: z.read(n) for z in [zipfile.ZipFile(io.BytesIO(r.content))] for n in z.namelist()}
    return {n[:-5]: json.loads(b) for n, b in raw.items() if n.endswith(".json")}, raw


def game(players, note):
    return {"seq": 1, "game_id": "x01", "game_name": "501", "opts": {"note": note, "seats": [{"controllerAccountId": "x"}]},
            "log": [{"t": "dart", "seg": 20}], "started": 1000, "players": players, "winner": 0,
            "throws": [{"player": 0, "round": 1, "seg": 20, "mult": 3, "x": 1.5, "y": 100.0, "src": "tap", "ts": 2000},
                       {"player": 1, "round": 1, "seg": 5, "mult": 1, "src": "tap", "ts": 3000}]}


def test_off():
    with tempfile.TemporaryDirectory() as tmp:
        _, (ann, *_), _ = make(tmp, ["-dataExport"])
        assert "dataExport" not in ok(ann.get("/api/me"))["features"]
        assert ann.get(URL).status_code == 403
        assert TestClient(ann.app).get(URL).status_code == 401
    with tempfile.TemporaryDirectory() as tmp:
        _, (ann, bob, _), _ = make(tmp, ["-dataExport"], admins=["bob@example.com"])
        assert (ann.get(URL).status_code, bob.get(URL).status_code) == (403, 200)


def test_all_of_its_own_and_none_of_anothers():
    with tempfile.TemporaryDirectory() as tmp:
        app, (ann, bob, cat), (a, b, c) = make(tmp, "all")
        store = app.state.store
        assert "dataExport" in ok(ann.get("/api/me"))["features"]
        assert TestClient(app).get(URL).status_code == 401

        # a match of Ann's and Bob's, kept by both as the app does, and one of Bob's own
        for who, other in ((ann, "Bob"), (bob, "Ann")):
            me = ok(who.get("/api/players"))[0]["id"]
            them = who.post("/api/players", json={"name": other}).json()["id"]
            ok(who.put("/api/matches/shared1", json=game([me, them], "shared")))
        guest = bob.post("/api/players", json={"name": "Bobs guest"}).json()["id"]
        ok(bob.put("/api/matches/bobsown", json=game([me, guest], "bob-only")))
        ann_id = next(p["id"] for p in ok(ann.get("/api/players")) if p["name"] == "Ann")
        for who, mark in ((ann, b"ann"), (bob, b"bob")):
            assert who.put("/api/matches/shared1/photos/1", content=JPEG + mark).status_code < 300
        assert ann.put("/api/darts/set1", json={"player": ann_id, "name": "Ann arrows", "grams": 23}).status_code < 300
        ok(ann.put("/api/settings/settings", json={"value": {"theme": "chalk"}}))
        ok(bob.put("/api/settings/settings", json={"value": {"theme": "bob-theme"}}))
        assert ann.put("/api/tournaments/t1", json={"seq": 1, "name": "Kitchen Cup", "created": 5, "data": {"entrants": [], "slots": []}}).status_code < 300

        # what the site keeps
        for who, name in ((ann, "ann"), (bob, "bob")):
            ok(who.post("/api/feedback", json={"text": f"{name} says hello"}))
            ok(who.post("/api/events", json={"events": [{"kind": "open", "detail": {"who": f"{name}-event"}}]}))
        for acc, name in ((a, "ann"), (b, "bob")):
            store.save_report(acc["id"], "r1", 10, {"note": f"{name}-report"})
            with store.connect() as x:
                x.execute("INSERT INTO subscriptions VALUES (?,?,1,0,'rev','secret-stop-" + name + "')",
                          (acc["id"], f"{name}@example.com"))
        codes = [store.friend_code(x["id"]) for x in (a, b, c)]
        store.request_friend(a["id"], codes[1])
        store.accept_friend(b["id"], a["id"])
        store.request_friend(c["id"], codes[1])  # Bob's business only
        pair = store.start_pairing()
        assert store.claim(pair["code"], a["id"])
        token = store.collect(pair["code"], pair["secret"])
        room = ok(ann.post("/api/rooms", json={"gameId": "x01", "displayName": "Ann"}))["room"]
        ok(bob.post("/api/rooms/join", json={"code": room["code"], "displayName": "Bob"}))
        ok(ann.post(f"/api/rooms/{room['id']}/leave"))
        room2 = ok(bob.post("/api/rooms", json={"gameId": "x01", "displayName": "Bob"}))["room"]
        ok(bob.post(f"/api/rooms/{room2['id']}/invite", json={"accountId": a["id"]}))
        with store.connect() as x:  # Ann's report about Bob, and his about her
            for by, about, name, words in ((a, b, "Bob", "ann-told-us"), (b, a, "Ann", "bob-told-us")):
                x.execute("INSERT INTO player_reports (ts, reporter_id, reported_id, reported_name, room_id, game_id, reason, text, chat_json) "
                          "VALUES (?,?,?,?,?,'x01','abuse',?,?)", (db.now_ms(), by["id"], about["id"], name, room["id"], words,
                                                                   json.dumps([{"who": "reported", "text": "chat-of-another", "ts": 1}])))
        cup = app.state.tournaments.create
        opts = {"start": 501, "out": "double", "legs": 2, "finalLegs": 3, "shotTimer": 0}
        cup(a, "Online Cup", opts, 8, None, True, db.now_ms())
        cup(b, "Bobs Cup", opts, 8, None, True, db.now_ms())
        harbour = cup(b, "Harbour Cup", opts, 8, None, True, db.now_ms())
        with store.connect() as x:  # Ann was in it and left before it began: its page is closed to her, her file is not
            x.execute("INSERT INTO tournament_entrants (tournament_id, n, account_id, name, gone) VALUES (?, 9, ?, 'Annie', 'left')", (harbour, a["id"]))
        league = ok(ann.post("/api/leagues", json={"name": "Winter", "timeZone": "Europe/London"}))["league"]
        ok(bob.post("/api/leagues/join", json={"code": league["code"]}))
        ok(bob.post("/api/leagues", json={"name": "Bobs League", "timeZone": "Europe/London"}))

        r = ann.get(URL)
        got, raw = read(r)
        assert r.headers["cache-control"] == "no-store" and "attachment" in r.headers["content-disposition"]
        assert int(r.headers["content-length"]) == len(r.content) and "content-encoding" not in r.headers

        # every file, with Ann's in it
        assert got["profile"]["nickname"] == "Ann" and got["profile"]["signs_in_with"] == "google"
        assert got["profile"]["optional_emails"] == {"address": "ann@example.com", "updates": 1, "practice": 0}
        assert got["profile"]["cameras_computer"] is not None
        assert [f["name"] for f in got["friends"]["friends"]] == ["Bob"]
        assert {p["name"] for p in got["players"]} == {"Ann", "Bob"}
        mine = next(p for p in got["players"] if p["name"] == "Ann")["stats"]
        assert mine["darts"]["trebles"] == 1 and mine["games"][0]["won"] == 1, mine
        match, = got["matches"]
        assert match["id"] == "shared1" and [p["name"] for p in match["players"]] == ["Ann", "Bob"] and match["winner"] == "Ann"
        assert match["darts"][0]["x"] == 1.5 and len(match["darts"]) == 2 and match["log"] and match["options"]["note"] == "shared"
        assert [d["name"] for d in got["gear"]["darts"]] == ["Ann arrows"] and got["gear"]["boards"]
        assert got["settings"]["settings"]["theme"] == "chalk"
        assert [x["name"] for x in got["tournaments"]["on_your_devices"]] == ["Kitchen Cup"]
        assert [x["name"] for x in got["tournaments"]["online"]] == ["Online Cup"]
        assert got["tournaments"]["online_left"] == [{"tournament": "Harbour Cup", "played_as": "Annie", "gone": "left"}]
        assert [x["name"] for x in got["leagues"]["leagues"]] == ["Winter"]
        assert [p["name"] for p in got["leagues"]["leagues"][0]["players"]] == ["Ann", "Bob"]
        assert [x["id"] for x in got["online_rooms"]] == [room["id"]]
        invite, = got["room_invites"]
        assert invite["from"] == "Bob" and invite["game"] == "x01" and invite["sent"] > 0 and set(invite) == {"from", "game", "options", "sent"}
        assert [x["text"] for x in got["feedback"]] == ["ann says hello"]
        assert [x["note"] for x in got["reports"]] == ["ann-report"]
        told, = got["player_reports"]
        assert told.pop("ts") > 0 and told == {"player": "Bob", "game": "x01", "reason": "Abuse, threats or hate", "text": "ann-told-us"}
        assert {x["kind"] for x in got["activity"]} >= {"signup", "open"}
        assert raw["photos/shared1/1.jpg"] == JPEG + b"ann"
        with zipfile.ZipFile(io.BytesIO(r.content)) as z:
            said = z.read("README.txt").decode()
            assert all(n in said for n in z.namelist() if n.endswith(".json"))

        # nothing of Bob's or Cat's, and nothing that opens a door
        everything = b"\n".join(raw.values()).decode("utf-8", "replace")
        secret = [b["id"], c["id"], *codes, token, pair["code"], pair["secret"], room["code"], room2["code"], room2["id"],
                  league["code"], "g-number-", "bob@example.com", "secret-stop", "token_hash", "controllerAccountId",
                  "bob-only", "bob-theme", "bob says", "bob-event", "bob-report", "bob-told-us", "chat-of-another", "Bobs", "Cat", "picturebob"]
        for word in secret:
            assert word not in everything, word
        with store.connect() as x:
            for h in x.execute("SELECT token_hash FROM sessions UNION SELECT token_hash FROM helpers"):
                assert h[0] not in everything

        # Bob leaves the league once it runs: it is not shown to him any more, only that he was in it
        ok(cat.post("/api/leagues/join", json={"code": league["code"]}))
        ok(ann.post(f"/api/leagues/{league['id']}/start"))
        ok(bob.post(f"/api/leagues/{league['id']}/leave"))
        his, _ = read(bob.get(URL))
        assert his["room_invites"] == []  # the one he sent is in hers
        assert [x["name"] for x in his["leagues"]["leagues"]] == ["Bobs League"]
        assert his["leagues"]["left"][0]["league"] == "Winter" and his["leagues"]["left"][0]["played_as"] == "Bob"
        assert {m["id"] for m in his["matches"]} == {"shared1", "bobsown"}

        # after a block, no name of the person who did it
        store.block_friend(b["id"], a["id"])
        got, _ = read(ann.get(URL))
        assert got["friends"] == {"friends": [], "requests_received": [], "requests_sent": [], "blocked": []}
        assert got["room_invites"] == []
        assert not [p for p in Path(tmp).iterdir() if p.is_file() and not p.name.startswith("host.db")]  # nothing left behind


def test_online_averages_and_stars():
    with tempfile.TemporaryDirectory() as tmp:
        app, (ann, bob, _), (a, b, c) = make(tmp, "all")
        store, now = app.state.store, db.now_ms()
        old = now - 2 * 86_400_000  # (the stars somebody was given are a day behind)
        store.online_form = False
        got, raw = read(ann.get(URL))
        assert not {"online_averages", "stars_given"} & set(got) and "stars" not in got["profile"]["online"]
        assert b"stars" not in raw["README.txt"] and b"{" not in raw["README.txt"]

        store.online_form = True
        with store.connect() as x:
            x.executemany("INSERT INTO online_averages VALUES (?,?,?,?,?,?)", [(a["id"], "match-2", now, 1002, 40, 2), (a["id"], "match-1", now - 9, 501, 24, 1),
                                                                              (b["id"], "match-1", now - 9, 400, 21, 1)])
            enough = "INSERT INTO account_profiles (account_id, matches_done, updated) VALUES (?,3,1) ON CONFLICT(account_id) DO UPDATE SET matches_done = 3"
            x.executemany(enough, [(b["id"],), (c["id"],)])
            stars = "INSERT INTO online_ratings (room_id, rater_id, rated_id, stars, ts) VALUES (?,?,?,?,?)"
            x.executemany(stars, [("match-1", a["id"], b["id"], 2, now), ("match-1", b["id"], a["id"], 1, old), ("match-9", c["id"], a["id"], 5, old)])
        app.state.form.sweep()
        got, raw = read(ann.get(URL))
        assert got["online_averages"] == [{"match": "match-1", "ended": now - 9, "legs": 1, "points": 501, "darts": 24, "average": 62.62},
                                          {"match": "match-2", "ended": now, "legs": 2, "points": 1002, "darts": 40, "average": 75.15}]
        assert got["stars_given"] == [{"match": "match-1", "given": now, "stars": 2}]
        assert (got["profile"]["online"]["stars"], got["profile"]["online"]["ratings"]) == (None, 0)  # from two people: not said, as in the app
        assert all(n in raw["README.txt"].decode() for n in raw if n.endswith(".json"))
        with store.connect() as x:
            x.execute("INSERT INTO accounts (id, sub, nickname, created, last_seen, agreed) VALUES ('d', 'x-d', 'Dee', 1, 1, 1)")
            x.execute(enough, ("d",))
            x.execute(stars, ("match-8", "d", a["id"], 3, old))
        app.state.form.sweep()

        # what was kept is hers also once it is turned off; and never who gave her stars, or in which match
        store.online_form = False
        got, raw = read(ann.get(URL))
        assert (got["profile"]["online"]["stars"], got["profile"]["online"]["ratings"]) == (3.0, 3) and len(got["online_averages"]) == 2
        everything = b"\n".join(raw.values()).decode()
        assert not [word for word in (b["id"], c["id"], "Bob", "Cat", "Dee", "match-9", "match-8", "trust") if word in everything]
        assert ann.delete("/api/me").status_code == 200
        with store.connect() as x:
            assert [tuple(r) for r in x.execute("SELECT account_id, room_id FROM online_averages")] == [(b["id"], "match-1")]
            assert x.execute("SELECT COUNT(*) FROM online_ratings").fetchone()[0] == 0


def test_limits():
    with tempfile.TemporaryDirectory() as tmp:
        _, (ann, bob, _), _ = make(tmp, "all")
        assert [ann.get(URL).status_code for _ in range(6)] == [200] * 5 + [429]
        assert bob.get(URL).status_code == 200  # each account has its own
        assert bob.get(URL, headers={"sec-fetch-site": "cross-site"}).status_code == 403  # another site can't set it off
    with tempfile.TemporaryDirectory() as tmp:
        _, (ann, *_), _ = make(tmp, ["dataExport"])
        was, dataexport.ROOM_LEFT = dataexport.ROOM_LEFT, 2**60
        try:
            assert ann.get(URL).status_code == 503
        finally:
            dataexport.ROOM_LEFT = was
        assert ann.get(URL).status_code == 200  # the turn was given back


if __name__ == "__main__":
    test_off()
    test_all_of_its_own_and_none_of_anothers()
    test_online_averages_and_stars()
    test_limits()
    print("ok")
