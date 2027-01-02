# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only

"""The host: sign-in, accounts, each account's own games. Run: python -m tests.test_host"""
import asyncio
import base64
import hashlib
import io
import json
import re
import sqlite3
import sys
import tempfile
import threading
import time
import zipfile
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing, contextmanager
from pathlib import Path

sys.modules["cv2"] = None    # the host must not need OpenCV…
sys.modules["numpy"] = None  # …or numpy: importing either now fails

from anyio.from_thread import start_blocking_portal  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from starlette.testclient import httpx  # noqa: E402  (whichever of its names is installed)
from starlette.websockets import WebSocketDisconnect  # noqa: E402

from server import auth, db, features, host, hoststore, mail  # noqa: E402

PEOPLE = {"tok-ann": {"sub": "g-1", "email": "ann@example.com", "name": " Ann "},
          "tok-bob": {"sub": "g-2", "email": "bob@example.com", "name": "Bob"},
          "tok-gil": {"sub": "g-3", "email": "gil@example.com", "name": "Gil"},
          # Apple's tokens never say a name; this one has Ann's Google number, and is still someone else
          "tok-cat": {"sub": "g-1", "email": "", "name": ""}}


def check(credential, client_id):
    assert client_id in ("client-123", "apple-123", "fb-123")
    if credential not in PEOPLE:
        raise auth.Rejected("no")
    return PEOPLE[credential]


def android_links():
    """The Android app's link to the site: only when set up, and only good fingerprints."""
    key = ":".join(["ab"] * 32)
    with tempfile.TemporaryDirectory() as tmp:
        base = {"google_client_id": "client-123", "dev": True}
        app = host.create(Path(tmp), {**base, "android": {"package": "uk.co.dartssam.app", "fingerprints": [key]}},
                          check_google=check)
        r = TestClient(app).get("/.well-known/assetlinks.json")
        assert r.status_code == 200 and r.headers["content-type"] == "application/json", r
        assert r.json() == [{"relation": ["delegate_permission/common.handle_all_urls"],
                             "target": {"namespace": "android_app", "package_name": "uk.co.dartssam.app",
                                        "sha256_cert_fingerprints": [key.upper()]}}], r.json()
        for bad in ({"package": "uk.co.dartssam.app", "fingerprints": ["AB:CD"]},
                    {"package": "not a package", "fingerprints": [key]}):
            try:
                host.create(Path(tmp), {**base, "android": bad}, check_google=check)
            except ValueError:
                continue
            raise AssertionError(f"took {bad}")


def account_sync():
    """A paired home server's data route (server/syncdata.py), on a host of its own."""
    with tempfile.TemporaryDirectory() as tmp:
        app = host.create(Path(tmp), {"google_client_id": "client-123", "dev": True}, check_google=check)
        store = app.state.store
        ann, nobody = TestClient(app), TestClient(app)
        acc = ann.post("/auth/google", json={"credential": "tok-ann"}).json()["account"]
        holder = ann.get("/api/players").json()[0]["id"]

        def pair():
            p = nobody.post("/api/pair/start").json()
            assert ann.post("/api/pair/claim", json={"code": p["code"]}).json() == {"ok": True}
            token = nobody.post("/api/pair/collect", json={"code": p["code"], "secret": p["secret"]}).json()["token"]
            return {"Authorization": f"Bearer {token}"}

        def sync(auth_header, client=nobody, **body):
            return client.post("/api/helper/sync", headers=auth_header, json=body)

        bearer = pair()
        with store.connect() as c:  # recorded when the token was collected
            assert c.execute("SELECT holder FROM helpers WHERE account_id = ?", (acc["id"],)).fetchone()[0] == holder
        for header in ({}, {"Authorization": "Bearer nope"}):
            assert sync(header).status_code == 401 and sync(header, ann).status_code == 401  # a cookie is no help
        assert nobody.get("/api/players", headers=bearer).status_code == 401  # nor the token anywhere else

        with db.at(store.account_db(acc["id"])), db.connect() as c:
            holder_uid = c.execute("SELECT uid FROM players WHERE id = ?", (holder,)).fetchone()[0]
        at_home = {"kind": "match", "id": "home-1", "seq": 1, "game_id": "x01", "game_name": "X01", "opts": {"start": 101},
                   "log": [], "started": 500, "finished": 9500, "duration": 9000, "winner": 0,
                   "seats": [{"player": holder_uid, "darts": None}, {"standin": 1}],
                   "throws": [{"seat": s, "round": 1, "seg": 20, "mult": 1, "x": None, "y": None, "src": "tap",
                               "bust": False, "ts": 1000 + s} for s in (0, 1)]}
        r = sync(bearer, records=[at_home])
        assert r.status_code == 200 and (r.json()["applied"], r.json()["skipped"], r.json()["more"]) == (1, 0, False), r.text
        assert [m["id"] for m in r.json()["records"] if m["kind"] == "match"] == ["home-1"]
        with db.at(store.account_db(acc["id"])):
            assert [m["id"] for m in db.stats(holder)["matches"]] == ["home-1"]
        cursor = r.json()["cursor"]

        game = {"seq": 1, "game_id": "x01", "game_name": "X01", "opts": {}, "log": [], "started": 1,
                "players": [holder], "throws": [], "winner": None, "duration": None}
        assert ann.put("/api/matches/site-1", json=game).status_code == 200
        r = sync(bearer, cursor=cursor).json()
        assert [m["id"] for m in r["records"] if m["kind"] == "match"] == ["site-1"] and r["cursor"] > cursor and r["applied"] == 0, r
        assert sync(bearer, records=[{"kind": "match"}]).status_code == 400

        def nickname_after(player_id, name, status=200):
            assert ann.patch(f"/api/players/{player_id}", json={"name": name}).status_code == status
            return ann.get("/api/me").json()["account"]["nickname"]

        other = ann.post("/api/players", json={"name": "Bea"}).json()["id"]
        assert nickname_after(holder, "Annie") == "Annie"  # the holder in the player list is the account
        assert nickname_after(other, "Bee") == "Annie"
        assert nickname_after(holder, "Bee", 400) == "Annie"  # refused: nothing changes

        # the players route: the token only, and only people (the stand-in "home-1" made is not listed)
        assert nobody.get("/api/helper/players").status_code == 401
        assert ann.get("/api/helper/players").status_code == 401  # a cookie is no help
        assert nobody.get("/api/helper/players", headers={"Authorization": "Bearer nope"}).status_code == 401
        listed = nobody.get("/api/helper/players", headers=bearer).json()
        assert [(p["name"], p["bot"], p["archived"]) for p in listed] == [("Annie", None, False), ("Bee", None, False)], listed
        assert all(isinstance(p["id"], str) and set(p) - {"own"} == {"id", "name", "bot", "archived"} for p in listed)
        assert listed[0]["id"] == holder_uid and listed[0].get("own") is True and "own" not in listed[1]  # the account's own player is marked

        # the settings blob has a revision: a save from before another's change is refused, and what the other set stays
        def put_settings(value, rev=None):
            return ann.put("/api/settings/settings", json={"value": value, **({} if rev is None else {"rev": rev})})

        seen = ann.get("/api/settings").json()["settings_rev"]
        r = put_settings({"voice": True}, seen)
        assert r.status_code == 200 and r.json()["rev"] == seen + 1, r.text
        assert put_settings({"voice": True, "flags": {"9": "GB"}}, seen + 1).status_code == 200  # another device's flag
        r = put_settings({"voice": False}, seen + 1)  # saved from before that
        assert r.status_code == 409 and r.json()["value"]["flags"] == {"9": "GB"} and r.json()["rev"] == seen + 2, r.text
        assert ann.get("/api/settings").json()["settings"] == {"voice": True, "flags": {"9": "GB"}}  # the flag is kept
        assert put_settings({"voice": True, "flags": {"9": "GB"}}).status_code == 200  # an old client sends no rev
        after_old = ann.get("/api/settings").json()["settings_rev"]

        # a career coming in from home updates the profile's tier, and refuses a browser from before it
        profile = f"/api/profiles/{acc['id']}"
        assert ann.get(profile).json()["career_tier"] is None
        mine = {"kind": "player", "id": holder_uid, "holder": True, "name": "Annie", "name_rev": 0, "created": 1,
                "rev": 50, "archived": False, "bot": None, "flag": None,
                "career": {"tier": 3, "saved": 5}, "career_reset": None}
        assert sync(bearer, records=[mine]).json()["applied"] == 1
        assert ann.get(profile).json()["career_tier"] == "Pro Tour"
        assert put_settings({"voice": False}, after_old).status_code == 409
        assert ann.delete("/api/helper").json() == {"ok": True}  # "Disconnect cameras" on the site
        assert nobody.get("/api/helper/players", headers=bearer).status_code == 401
        assert sync(bearer).status_code == 401
        bearer = pair()
        assert nobody.delete("/api/helper/sync").status_code == 401
        assert ann.delete("/api/helper/sync").status_code == 401  # nor by cookie
        assert nobody.delete("/api/helper/sync", headers=bearer).json() == {"ok": True}
        assert sync(bearer).status_code == 401 and nobody.delete("/api/helper/sync", headers=bearer).status_code == 401
        assert ann.get("/api/me").json()["helper"] is None
        assert nickname_after(holder, "Ann") == "Ann"  # not paired: known by the nickname


@contextmanager
def one_loop(*clients):
    """These clients' connections on one event loop, as on a real server. Each on a loop of its own, what
    one connection sends another can lie unseen until the other's next timer: the 45 s of silence."""
    with start_blocking_portal() as portal:
        for c in clients:
            c.portal = portal
        try:
            yield
        finally:
            for c in clients:
                c.portal = None


def main():
    account_sync()
    with tempfile.TemporaryDirectory() as tmp:
        settings = {"google_client_id": "client-123", "admins": ["bob@example.com", "eve@example.com"], "dev": True,
                    "downloads": str(Path(tmp) / "apps")}
        app = host.create(Path(tmp), settings, check_google=check)
        ann, ann2, bob, nobody = (TestClient(app) for _ in range(4))

        # The vision code a phone runs in its browser (web/vision-worker.js),
        # and none of the rest of the server's code.
        r = nobody.get("/vision/py/detect.py")
        assert r.status_code == 200 and "def find_dart" in r.text, r
        assert r.headers["content-type"].startswith("text/plain"), r.headers
        for bad in ("/vision/py/app.py", "/vision/py/host.py", "/vision/py/version.py",
                    "/vision/py/..%2Fhost.py", "/vision/py/detect.pyc"):
            assert nobody.get(bad).status_code == 404, bad
        import mimetypes
        assert mimetypes.guess_type("pyodide.asm.wasm")[0] == "application/wasm"
        assert mimetypes.guess_type("pyodide.mjs")[0] == "text/javascript"

        me = nobody.get("/api/me").json()
        assert me == {"hosted": True, "google_client_id": "client-123", "apple_client_id": None, "facebook_app_id": None, "email": True,
                      "cast_app_id": None, "ice_servers": [], "features": sorted(features.RELEASED),
                      "home": None, "app": None, "account": None, "helper": None}  # "dev": the sign-in email is printed, not sent
        assert nobody.post("/auth/apple", json={"credential": "tok-cat"}).status_code == 404  # not set up here
        assert nobody.post("/auth/facebook", json={"credential": "tok-cat"}).status_code == 404
        assert nobody.get("/api/players").status_code == 401
        assert nobody.patch("/api/me", json={"nickname": "x"}).status_code == 401
        assert nobody.delete("/api/me").status_code == 401
        assert nobody.get("/version.json").status_code == 200
        assert nobody.get("/.well-known/assetlinks.json").status_code == 404  # no Android app set up here
        # Google Cast Application ID: normalized to uppercase when set, rejected when malformed
        cast_app = host.create(Path(tmp) / "cast", {**settings, "cast_app_id": "a1b2c3d4"}, check_google=check)
        assert TestClient(cast_app).get("/api/me").json()["cast_app_id"] == "A1B2C3D4"
        try:
            host.create(Path(tmp) / "cast-bad", {**settings, "cast_app_id": "not-hex"}, check_google=check)
            assert False, "malformed cast_app_id must be rejected"
        except ValueError:
            pass
        assert "<html" in nobody.get("/").text.lower()
        # the apps to download: only what has been put in the folder, and only by the names the page knows
        assert nobody.get("/api/downloads").json() == {"downloads": []}
        assert nobody.get("/downloads/DartsSAM.exe").status_code == 404
        (Path(tmp) / "apps").mkdir()
        (Path(tmp) / "apps" / "DartsSAM.exe").write_bytes(b"MZ" * 50)
        (Path(tmp) / "apps" / "secret.txt").write_text("no")
        there = nobody.get("/api/downloads").json()["downloads"]
        assert [(d["id"], d["file"], d["size"]) for d in there] == [("windows", "DartsSAM.exe", 100)] and there[0]["updated"]
        r = nobody.get("/downloads/DartsSAM.exe")
        assert r.content == b"MZ" * 50 and "attachment" in r.headers["content-disposition"]
        assert app.state.store.downloads() == {"windows": 1}
        assert nobody.get("/downloads/secret.txt").status_code == 404
        assert nobody.get("/downloads/..%2Fhost.db").status_code == 404
        # which version each app is, for the desktop apps to offer a newer one (fetch_apps.py writes releases.json)
        assert nobody.get("/api/release?app=windows").json() == {"version": None}  # no version recorded yet
        assert nobody.get("/api/release?app=amiga").status_code == 404
        notes = {"1.0": ["First"], "1.1": ["Second"]}
        (Path(tmp) / "apps" / "releases.json").write_text(json.dumps({
            "DartsSAM.exe": {"version": "1.1", "notes": notes, "sha256": "ab" * 32, "signature": "c2ln"},
            "DartsSAM-arm64.dmg": {"version": "1.1", "notes": notes}}))  # recorded, but the file isn't there
        assert nobody.get("/api/release?app=windows").json() == {
            "version": "1.1", "notes": notes, "file": "DartsSAM.exe", "size": 100, "url": "/downloads/DartsSAM.exe",
            "sha256": "ab" * 32, "signature": "c2ln"}  # its signature, passed on for the app to check (release.py)
        assert nobody.get("/api/release?app=mac-arm64").json() == {"version": None}
        assert nobody.get("/api/downloads").json()["downloads"][0]["version"] == "1.1"
        assert nobody.get("/downloads/releases.json").status_code == 404
        assert "autoscore" in nobody.get("/download.html").text.lower()
        assert "how do i connect" in nobody.get("/faq.html").text.lower()  # the questions, for anyone to read

        with nobody.websocket_connect("/ws") as ws:  # the app's live line: nothing to say yet but hello
            hello = ws.receive_json()
            assert hello["type"] == "hello" and hello["cameras"] == 0 and hello["version"]

        # a token Google would not vouch for
        r = nobody.post("/auth/google", json={"credential": "garbage"})
        assert r.status_code == 401 and "ds_session" not in r.cookies

        # first time: the account is made there and then, called by their first name, with a player of that name
        r = ann.post("/auth/google", headers={"user-agent": "Mozilla/5.0 (iPhone) Mobile"},
                     json={"credential": "tok-ann", "name": "Not Ann"})  # Google's word, not the page's
        acc = r.json()["account"]
        assert r.json()["new"] is True and r.json()["named"] is True
        assert app.state.store.events(acc["id"], "signup")[0]["detail"] == {"device": "Phone"}
        assert acc["nickname"] == "Ann" and acc["admin"] is False and "email" not in acc
        cookie = r.headers["set-cookie"].lower()
        assert "httponly" in cookie and "samesite=lax" in cookie and "max-age=7776000" in cookie
        kept = b"".join(p.read_bytes() for p in Path(tmp).glob("host.db*"))
        assert b"ann@example.com" not in kept
        assert [p["name"] for p in ann.get("/api/players").json()] == ["Ann"]

        # the same person on a second device: the same account and games, and no second player
        r = ann2.post("/auth/google", json={"credential": "tok-ann"})
        assert r.json()["account"]["id"] == acc["id"] and r.json()["new"] is False
        assert [p["name"] for p in ann2.get("/api/players").json()] == ["Ann"]
        # someone else sees none of it; an admin by email
        r = bob.post("/auth/google", json={"credential": "tok-bob"})
        assert r.json()["account"]["admin"] is True
        assert [p["name"] for p in bob.get("/api/players").json()] == ["Bob"]

        # the welcome page's totals: everyone's darts and games together, for anyone to ask for
        assert nobody.get("/api/tally").json() == {"darts": 0, "games": 0, "users": 2}
        game = {"seq": 1, "game_id": "x01", "game_name": "X01", "opts": {}, "log": [], "started": 1,
                "players": [ann.get("/api/players").json()[0]["id"]], "winner": None, "duration": None,
                "throws": [{"player": 0, "round": 1, "seg": 20, "mult": 3, "src": "tap"},
                           {"player": 0, "round": 1, "seg": 0, "mult": 0, "src": "miss"},
                           {"player": 0, "round": 2, "seg": 60, "mult": 1, "src": "visit"}]}  # typed in: no darts to count
        assert ann.put("/api/matches/t1", json=game).json()["saved"] is True
        assert nobody.get("/api/tally").json() == {"darts": 0, "games": 0, "users": 2}  # counted at most once a minute
        app.state.tally = None
        assert nobody.get("/api/tally").json() == {"darts": 2, "games": 1, "users": 2}
        assert ann.delete("/api/matches/t1").json()["deleted"] is True
        app.state.tally = None

        # a game too big to keep, even sent in pieces with no size given up front
        padded = json.dumps({**game, "opts": {"pad": "x" * (host.MATCH_MOST + 1)}}).encode()
        pieces = (padded[i:i + 2**16] for i in range(0, len(padded), 2**16))
        assert ann.put("/api/matches/big", content=pieces, headers={"content-type": "application/json"}).status_code == 413
        # and an account whose games fill their room can't add more (but can still read and delete)
        room, host.ACCOUNT_MOST = host.ACCOUNT_MOST, 0
        assert ann.put("/api/matches/t2", json=game).status_code == 507
        assert ann.get("/api/players").status_code == 200
        host.ACCOUNT_MOST = room

        # --- pairing a helper, and reaching it ---
        assert ann.get("/api/me").json()["helper"] is None and nobody.get("/api/me").json()["helper"] is None
        assert ann.get("/api/status").status_code == 503
        assert ann.get("/api/status").json()["detail"] == "Your cameras aren't connected."
        assert nobody.get("/api/status").status_code == 401
        assert ann.post("/api/simulate", json={"x": 0, "y": 0}).status_code in (404, 405)  # never passed to a helper
        assert nobody.post("/api/pair/claim", json={"code": "ABCDEF"}).status_code == 401

        p = nobody.post("/api/pair/start").json()
        assert nobody.post("/api/pair/collect", json={"code": p["code"], "secret": p["secret"]}).json() == {"waiting": True}
        assert ann.post("/api/pair/claim", json={"code": "ZZZZZZ"}).status_code == 404
        assert ann.post("/api/pair/claim", json={"code": f" {p['code'].lower()} "}).json() == {"ok": True}
        token = nobody.post("/api/pair/collect", json={"code": p["code"], "secret": p["secret"]}).json()["token"]
        assert nobody.post("/api/pair/collect", json={"code": p["code"], "secret": p["secret"]}).status_code == 404
        assert ann.get("/api/me").json()["helper"] == {"connected": False, "cameras": None, "platform": None}

        def shown_the_door(tok):
            with nobody.websocket_connect("/helper", headers={"Authorization": f"Bearer {tok}"}) as ws:
                try:
                    ws.receive_text()
                except WebSocketDisconnect as e:
                    return e.code
            return None

        assert shown_the_door("nope") == 4401  # an unknown token

        with one_loop(nobody, ann, bob), \
                nobody.websocket_connect("/helper", headers={"Authorization": f"Bearer {token}"}) as helper, \
                ann.websocket_connect("/ws") as ann_ws, bob.websocket_connect("/ws") as bob_ws:
            assert ann_ws.receive_json()["cameras"] == 0 and bob_ws.receive_json()["cameras"] == 0
            helper.send_json({"t": "hello", "cameras": 2, "calibrated": 2, "platform": "linux", "version": "h1"})
            hello = ann_ws.receive_json()
            assert hello["cameras"] == 2 and hello["helper"] is True and hello["version"]
            # the apps are told before the hello is written down: give the write a moment
            want = {"connected": True, "cameras": 2, "platform": "linux"}
            for _ in range(50):
                if ann.get("/api/me").json()["helper"] == want:
                    break
                time.sleep(0.02)
            assert ann.get("/api/me").json()["helper"] == want
            assert bob.get("/api/me").json()["helper"] is None

            dart = {"type": "dart", "seg": 20, "mult": 3, "x": 1.0, "y": 2.0}
            helper.send_json({"t": "event", "event": dart})
            assert ann_ws.receive_json() == dart

            # (The app's questions to its cameras, and their answers, are tested against a real
            # running host in tests/test_link.py: this test client runs each connection on an
            # event loop of its own (but see one_loop), which a real server never does.)
            assert bob.get("/api/status").status_code == 503  # Bob has no helper: Ann's is not his

            # "Disconnect cameras" on the site
            assert ann.delete("/api/helper").json() == {"ok": True}
        assert ann.get("/api/me").json()["helper"] is None
        assert ann.get("/api/status").status_code == 503
        assert shown_the_door(token) == 4401  # a forgotten helper is not let back in

        # guessing codes
        for _ in range(5):
            assert bob.post("/api/pair/claim", json={"code": "QQQQQQ"}).status_code == 404
        r = bob.post("/api/pair/claim", json={"code": "QQQQQQ"})
        assert r.status_code == 429 and r.json()["detail"] == "Too many tries. Wait a minute."

        # --- what the trial records ---
        store = app.state.store
        assert store.count_events(acc["id"], "signup") == 1 and store.count_events(acc["id"], "paired") == 1
        assert store.count_events(acc["id"], "signin") == 1  # the second device; signing up was the first
        assert nobody.post("/api/events", json={"events": []}).status_code == 401
        r = ann.post("/api/events", json={"events": [{"kind": "open", "ts": 5, "detail": {"w": 800}},
                                                     {"kind": "correction", "ts": 6, "detail": {"was": {"seg": 20, "mult": 3}}},
                                                     {"kind": "signup", "ts": 7}, {"kind": "signin", "ts": 8}, {"kind": "nonsense"}]})
        assert r.json() == {"kept": 2}
        assert store.count_events(acc["id"], "signup") == 1 and store.count_events(acc["id"], "correction") == 1
        assert store.count_events(acc["id"], "signin") == 1  # an app can't add sign-ins
        assert ann.post("/api/events", json={"events": "rubbish"}).status_code in (200, 422)
        # the phone camera asked which bed, and what the player chose
        r = ann.post("/api/events", json={"events": [{"kind": "asked", "ts": 9, "detail": {
            "odds": [{"seg": 20, "mult": 3, "p": 0.6}, {"seg": 20, "mult": 1, "p": 0.4}], "chose": {"seg": 20, "mult": 1}}}]})
        assert r.json() == {"kept": 1} and store.count_events(acc["id"], "asked") == 1

        assert nobody.post("/api/feedback", json={"text": "hi"}).status_code == 401
        r = ann.post("/api/feedback", json={"text": "   "})
        assert r.status_code == 400 and r.json()["detail"]
        assert ann.post("/api/feedback", json={"text": " The 20s are <b>great</b> ", "app": {"version": "v9"}}).json() == {"ok": True}
        said = store.feedback()[0]
        assert said["text"] == "The 20s are <b>great</b>" and said["detail"]["app"] == {"version": "v9"}
        assert "helper" in said["detail"]

        # a helper sends a problem report up
        import io, zipfile
        def packed(files):
            data = io.BytesIO()
            with zipfile.ZipFile(data, "w") as z:
                for name, content in files.items():
                    z.writestr(name, content)
            return data.getvalue()
        p = nobody.post("/api/pair/start").json()
        ann.post("/api/pair/claim", json={"code": p["code"]})
        up_token = nobody.post("/api/pair/collect", json={"code": p["code"], "secret": p["secret"]}).json()["token"]
        bearer = {"Authorization": f"Bearer {up_token}"}
        report_json = json.dumps({"expected": "", "note": "", "looks": [{"summary": "2 s ago: scored T20"}], "now": {}})
        body = packed({"report.json": report_json, "frame-01.png": b"PNG" * 100, "../evil.png": b"x", "run.sh": b"x"})
        assert nobody.post("/api/helper/reports/r1", content=body).status_code == 401
        assert nobody.post("/api/helper/reports/r1", content=body, headers={"Authorization": "Bearer nope"}).status_code == 401
        assert nobody.post("/api/helper/reports/..%2Fx", content=body, headers=bearer).status_code in (400, 404, 405)
        assert not (Path(tmp) / "reports" / "x").exists() and not (Path(tmp) / "x").exists()
        assert nobody.post("/api/helper/reports/r1", content=b"not a zip", headers=bearer).status_code == 400
        assert nobody.post("/api/helper/reports/r1", content=body, headers=bearer).json() == {"ok": True}
        folder = Path(tmp) / "reports" / acc["id"] / "r1"
        assert sorted(f.name for f in folder.iterdir()) == ["frame-01.png", "report.json"]
        rep1 = store.report(acc["id"], "r1")
        assert rep1["summary"] == "2 s ago: scored T20" and rep1["bytes"] == 3 * 4096  # whole blocks: two files and their folder
        # sent again with the person's note: the picture stays, the note arrives, the size is not counted twice
        noted = json.dumps({"expected": "T19", "note": "hit the wire", "looks": [], "now": {"summary": "Now"}})
        assert nobody.post("/api/helper/reports/r1", content=packed({"report.json": noted}), headers=bearer).json() == {"ok": True}
        rep1 = store.report(acc["id"], "r1")
        assert rep1["expected"] == "T19" and rep1["note"] == "hit the wire" and rep1["bytes"] == 3 * 4096
        assert (folder / "frame-01.png").exists() and len(store.reports(acc["id"])) == 1
        # A phone scoring with its own camera sends its report itself, signed in: it has no computer paired.
        assert nobody.post("/api/phone/reports/p1", content=body).status_code == 401
        assert ann.post("/api/phone/reports/p1", content=b"not a zip").status_code == 400
        assert ann.post("/api/phone/reports/..%2Fx", content=body).status_code in (400, 404, 405)
        assert ann.post("/api/phone/reports/p1", content=body).json() == {"ok": True}
        assert store.report(acc["id"], "p1")["summary"] == "2 s ago: scored T20"
        assert ann.post("/api/phone/reports/p2", content=b"x", headers={"Content-Length": str(129 * 2**20)}).status_code == 413  # was 61 (MOST was 60 MB)
        # too much: refused, and what is there is untouched
        r = nobody.post("/api/helper/reports/r2", content=b"x", headers={**bearer, "Content-Length": str(129 * 2**20)})
        assert r.status_code == 413
        with store.connect() as c:
            c.execute("UPDATE reports SET bytes = ? WHERE id = 'r1'", (hoststore.REPORT_ROOM,))
        assert nobody.post("/api/helper/reports/r2", content=body, headers=bearer).status_code == 413  # the account's room is full
        assert not (Path(tmp) / "reports" / acc["id"] / "r2").exists()
        ann.delete("/api/helper")

        # --- the private pages: for admins (Bob), and not there at all for anyone else ---
        ann.patch("/api/me", json={"nickname": "<b>Ann</b>"})
        pages = ["/admin", "/admin/active", "/admin/retention", "/admin/reports", "/admin/feedback", f"/admin/reports/{acc['id']}/r1",
                 f"/admin/reports/{acc['id']}/r1/frame-01.png", f"/admin/reports/{acc['id']}/r1/download.zip"]
        for path in pages:
            assert ann.get(path).status_code == 404, path
            assert nobody.get(path).status_code == 404, path
            assert bob.get(path).status_code == 200, path
        act = bob.get("/admin/active")
        assert "default-src 'none'" in act.headers["content-security-policy"]
        assert "Active users (&gt; 2 days)" in act.text and "<script" not in act.text.lower()
        act_all = bob.get("/admin/active?min_days=0&admins=1").text
        assert "&lt;b&gt;Ann&lt;/b&gt;" in act_all and "<b>Ann</b>" not in act_all and "Bob" in act_all
        assert bob.get("/admin/active?min_days=bogus&recency=bogus&sort=bogus").status_code == 200
        report = bob.get("/admin/retention").text
        assert "Signup device" in report and "Phone" in report and "windows 1" in report
        got = bob.get("/admin")
        assert "default-src 'none'" in got.headers["content-security-policy"]  # no script runs there, even one let through
        home = got.text
        assert "&lt;b&gt;Ann&lt;/b&gt;" in home and "<b>Ann</b>" not in home     # typed text is shown as text
        assert "Bob" in home and "(admin)" in home and "Accuracy" in home and "<script" not in home.lower()
        assert "Sign-ins" in home
        # default sort is newest login first (last_seen descending)
        assert "Last signed in ▼" in home and "sort=last&amp;dir=asc" in home
        with app.state.store.connect() as c:
            c.execute("UPDATE accounts SET last_seen = 1000 WHERE id = ?", (acc["id"],))
            c.execute("UPDATE accounts SET last_seen = 2000 WHERE id != ?", (acc["id"],))
        by_default = bob.get("/admin").text
        assert by_default.index("<b>Bob") < by_default.index("&lt;b&gt;Ann")
        with app.state.store.connect() as c:
            c.execute("UPDATE accounts SET last_seen = 3000 WHERE id = ?", (acc["id"],))
        by_default = bob.get("/admin").text
        assert by_default.index("&lt;b&gt;Ann") < by_default.index("<b>Bob")
        # sorted and filtered from the address, still with no script
        by_name = bob.get("/admin?sort=who&dir=asc").text
        assert by_name.index("&lt;b&gt;Ann") < by_name.index("<b>Bob")
        by_name = bob.get("/admin?sort=who&dir=desc").text
        assert by_name.index("<b>Bob") < by_name.index("&lt;b&gt;Ann") and "Who ▼" in by_name
        only = bob.get("/admin?q=bob&sort=games&dir=desc").text
        assert "<b>Bob" in only and "&lt;b&gt;Ann" not in only and "Showing 1 of" in only
        assert 'name="sort" value="games"' in only and "q=bob" in only   # sorting keeps the filter, filtering keeps the sort
        assert "Nobody matches" in bob.get("/admin?q=zzz").text
        assert bob.get("/admin?sort=nonsense&setup=nonsense&reached=99&seen=x").status_code == 200
        # scoring with the phone's own camera: shown under Set-up, filtered, and given its own accuracy row
        # Ann's phone already asked "Which bed?" above: that alone shows she has used it
        assert "phone camera (0 found the board, 0 games)" in bob.get("/admin").text
        ann.post("/api/events", json={"events": [
            {"kind": "calibrated", "detail": {"ok": True, "how": "phone"}}, {"kind": "calibrated", "detail": {"ok": False, "how": "phone"}},
            {"kind": "phone-check", "detail": {"kinds": ["dark"]}}, {"kind": "phone-game", "detail": {"match": "m1"}}]})
        home = bob.get("/admin").text
        assert "phone camera (1 found the board, 1 warned, 1 game)" in home and "<td>Phone camera</td>" in home
        phones = bob.get("/admin?setup=phone").text
        assert "&lt;b&gt;Ann" in phones and "<b>Bob" not in phones
        assert "&lt;b&gt;Ann" not in bob.get("/admin?setup=none").text and "&lt;b&gt;Ann" in bob.get("/admin?setup=paired").text
        assert "<script" not in only.lower()
        said_page = bob.get("/admin/feedback").text
        assert "The 20s are &lt;b&gt;great&lt;/b&gt;" in said_page and "<b>great</b>" not in said_page
        listing = bob.get("/admin/reports").text
        assert "hit the wire" in listing and "T19" in listing and f"/admin/reports/{acc['id']}/r1" in listing
        assert "hit the wire" in bob.get(f"/admin/reports/{acc['id']}/r1").text
        assert bob.get(f"/admin/reports/{acc['id']}/r1/frame-01.png").content == b"PNG" * 100
        got = zipfile.ZipFile(io.BytesIO(bob.get(f"/admin/reports/{acc['id']}/r1/download.zip").content))
        assert sorted(got.namelist()) == ["r1/frame-01.png", "r1/report.json"]
        for missing in [f"/admin/reports/{acc['id']}/nope", f"/admin/reports/{acc['id']}/r1/host.db",
                        f"/admin/reports/{acc['id']}/r1/..%2Freport.json", "/admin/reports/zzzz/r1",
                        f"/admin/reports/{acc['id']}/r1/missing.png"]:
            assert bob.get(missing).status_code == 404, missing
        ann.patch("/api/me", json={"nickname": "Annie"})

        # an account's helper is dropped with the account (checked after the delete below)
        p = nobody.post("/api/pair/start").json()
        ann2.post("/api/pair/claim", json={"code": p["code"]})
        ann_token = nobody.post("/api/pair/collect", json={"code": p["code"], "secret": p["secret"]}).json()["token"]

        assert ann.patch("/api/me", json={"nickname": "Annie"}).json()["account"]["nickname"] == "Annie"
        assert ann2.get("/api/me").json()["account"]["nickname"] == "Annie"
        assert ann.patch("/api/me", json={"nickname": " "}).status_code == 400

        # a page on another site cannot act as the person
        evil = {"Origin": "https://evil.example"}
        assert ann.post("/api/players", json={"name": "Evil"}, headers=evil).status_code == 403
        assert ann.post("/auth/signout", headers=evil).status_code == 403
        assert ann.post("/api/players", json={"name": "Fine"}, headers={"Origin": "http://testserver"}).status_code == 200

        # sign out on one device leaves the other signed in
        assert ann.post("/auth/signout").json() == {"ok": True}
        assert ann.get("/api/players").status_code == 401 and ann2.get("/api/players").status_code == 200

        # delete: gone everywhere, and nothing of it left
        assert ann2.delete("/api/me").json() == {"ok": True}
        assert ann2.get("/api/players").status_code == 401
        assert not (Path(tmp) / "accounts" / acc["id"]).exists()
        assert shown_the_door(ann_token) == 4401
        assert not (Path(tmp) / "reports" / acc["id"]).exists() and store.feedback() == []
        assert [p["name"] for p in bob.get("/api/players").json()] == ["Bob"]  # untouched
        assert ann.post("/auth/google", json={"credential": "tok-ann"}).json()["new"] is True  # a fresh start

        # with "dev" off the cookie is only ever sent over https
        # the home page at an address of its own: the app is told both, at either address
        split = TestClient(host.create(Path(tmp) / "h", {**settings, "site": "https://app.darts.example/",
                                                         "home": "https://darts.example"}, check_google=check))
        assert (split.get("/api/me").json()["home"], split.get("/api/me").json()["app"]) == ("https://darts.example", "https://app.darts.example")
        same = TestClient(host.create(Path(tmp) / "o", {**settings, "site": "https://darts.example", "home": "https://darts.example/"}, check_google=check))
        assert same.get("/api/me").json()["home"] is None and same.get("/api/me").json()["app"] is None

        strict = TestClient(host.create(Path(tmp) / "s", {**settings, "dev": False}, check_google=check))
        r = strict.post("/auth/google", json={"credential": "tok-ann"})
        assert "secure" in r.headers["set-cookie"].lower()

        # Sign in with Apple, where it is set up. Apple gives the name to the page, the first time only.
        apple = host.create(Path(tmp) / "a", {**settings, "apple_client_id": "apple-123"}, check_google=check, check_apple=check)
        cat, dan = TestClient(apple), TestClient(apple)
        assert cat.get("/api/me").json()["apple_client_id"] == "apple-123"
        assert cat.post("/auth/apple", json={"credential": "garbage"}).status_code == 401
        r = cat.post("/auth/apple", json={"credential": "tok-cat", "name": "  Catherine-Elizabeth of  the Fens "})
        assert r.json()["new"] is True and r.json()["account"]["nickname"] == "Catherine-Elizabeth of t"
        assert [p["name"] for p in cat.get("/api/players").json()] == ["Catherine-Elizab"]  # a player's name is shorter
        r = cat.post("/auth/apple", json={"credential": "tok-cat"})  # later sign-ins come with no name
        assert r.json()["new"] is False and r.json()["account"]["nickname"] == "Catherine-Elizabeth of t"
        # the same number from Google is a different person
        r = dan.post("/auth/google", json={"credential": "tok-ann"})
        assert r.json()["new"] is True and r.json()["account"]["id"] != cat.get("/api/me").json()["account"]["id"]
        # no name from anywhere
        apple.state.store.delete_account(cat.get("/api/me").json()["account"]["id"])
        r = cat.post("/auth/apple", json={"credential": "tok-cat"})
        assert r.json()["account"]["nickname"] == "Player"
        assert [p["name"] for p in cat.get("/api/players").json()] == ["Player"]

        # Continue with Facebook: its first name, never an email, so never an admin
        fb = host.create(Path(tmp) / "f", {**settings, "facebook_app_id": "fb-123", "admins": ["ann@example.com"]},
                         check_google=check, check_facebook=check)
        eve = TestClient(fb)
        assert eve.get("/api/me").json()["facebook_app_id"] == "fb-123"
        assert eve.post("/auth/facebook", json={"credential": "garbage"}).status_code == 401
        r = eve.post("/auth/facebook", json={"credential": "tok-ann"})
        assert r.json()["new"] is True and r.json()["account"]["nickname"] == "Ann" and r.json()["account"]["admin"] is False

        # --- signing in by email: a code to type, or the link, each good once ---
        assert TestClient(host.create(Path(tmp) / "n", {**settings, "dev": False}, check_google=check)).get("/api/me").json()["email"] is False
        post = []

        def send(to, message):
            if to == "down@example.com":
                raise mail.NotSent("no")
            post.append((to, message))

        mailed = host.create(Path(tmp) / "e", {**settings, "site": "https://darts.example/"}, check_google=check, send_email=send)
        eve, eve2, mal = TestClient(mailed), TestClient(mailed), TestClient(mailed)
        assert eve.post("/auth/email/start", json={"email": "not an address"}).status_code == 400
        assert eve.post("/auth/email/start", json={"email": " Eve@Example.com "}).json() == {"sent": True}
        to, message = post[-1]
        code = message["subject"][:7].replace(" ", "")
        link = message["text"].split("https://darts.example/#/in/")[1].split()[0]
        assert to == "eve@example.com" and len(code) == 6 and code.isdigit() and code[:3] in message["html"]
        r = eve.post("/auth/email/start", json={"email": "eve@example.com"})  # not a second one straight away
        assert r.status_code == 429 and len(post) == 1
        assert mal.post("/auth/email", json={"email": "eve@example.com", "code": "x"}).status_code == 401
        assert mal.post("/auth/email", json={"email": "someone@else.example", "code": code}).status_code == 401
        assert mal.post("/auth/email/link", json={"token": "guess"}).status_code == 401
        r = eve.post("/auth/email", json={"email": "EVE@example.com", "code": f"{code[:3]} {code[3:]}"})  # typed as it is shown
        acc = r.json()["account"]
        assert r.json()["new"] is True and acc["nickname"] == "Player" and acc["admin"] is True and "ds_session" in r.cookies
        assert r.json()["named"] is False  # an email says nothing of who they are: the app asks
        assert [p["name"] for p in eve.get("/api/players").json()] == ["Player"]
        # they give their name: the account and its player both take it
        assert eve.patch("/api/me", json={"nickname": " Eve ", "player": True}).json()["account"]["nickname"] == "Eve"
        assert [p["name"] for p in eve.get("/api/players").json()] == ["Eve"]
        eve.post("/api/players", json={"name": "Zed"})
        assert eve.patch("/api/me", json={"nickname": "Zed", "player": True}).status_code == 400  # a player has it already
        assert eve.get("/api/me").json()["account"]["nickname"] == "Eve"                       # and nothing changed
        assert eve.patch("/api/me", json={"nickname": "Evie"}).json()["account"]["nickname"] == "Evie"
        assert sorted(p["name"] for p in eve.get("/api/players").json()) == ["Eve", "Zed"]  # the player only when asked
        assert eve2.post("/auth/email", json={"email": "eve@example.com", "code": code}).status_code == 401  # used up
        assert eve2.post("/auth/email/link", json={"token": link}).status_code == 401                        # and its link
        kept = b"".join(p.read_bytes() for p in (Path(tmp) / "e").glob("host.db*"))
        assert b"eve@example.com" not in kept and code.encode() not in kept and link.encode() not in kept

        # the link, opened on another device: the same account
        with mailed.state.store.connect() as c:
            c.execute("UPDATE email_codes SET sent = 0")  # a minute later
        assert eve.post("/auth/email/start", json={"email": "eve@example.com"}).json() == {"sent": True}
        link = post[-1][1]["text"].split("/#/in/")[1].split()[0]
        r = eve2.post("/auth/email/link", json={"token": link})
        assert r.json()["new"] is False and r.json()["account"]["id"] == acc["id"] and r.json()["account"]["admin"] is True
        assert eve2.post("/auth/email/link", json={"token": link}).status_code == 401

        # five wrong codes and the right one no longer works
        assert mal.post("/auth/email/start", json={"email": "fay@example.com"}).json() == {"sent": True}
        code = post[-1][1]["subject"][:7].replace(" ", "")
        wrong = f"{(int(code) + 1) % 10**6:06d}"
        for _ in range(hoststore.EMAIL_TRIES):
            assert mal.post("/auth/email", json={"email": "fay@example.com", "code": wrong}).status_code == 401
        assert mal.post("/auth/email", json={"email": "fay@example.com", "code": code}).status_code == 401

        # an email that could not be sent can be asked for again at once
        assert mal.post("/auth/email/start", json={"email": "down@example.com"}).status_code == 502
        assert mal.post("/auth/email/start", json={"email": "down@example.com"}).status_code == 502
    analytics()
    reviewers()
    print("OK")


def guests():
    """A game finished on the website by someone not signed in: three numbers, counted with
    everyone's, and nothing of who sent it."""
    import sqlite3
    with tempfile.TemporaryDirectory() as tmp:
        settings = {"google_client_id": "client-123", "admins": ["bob@example.com"], "dev": True}
        app = host.create(Path(tmp), settings, check_google=check)
        nobody, bob = TestClient(app, client=("198.51.100.9", 5000)), TestClient(app)
        assert nobody.post("/api/guest/game", json={"game": "x01", "legs": 2, "darts": 40}).json() == {"ok": True}
        for bad in ({"game": "x01", "legs": 1, "darts": 9, "name": "Ann"}, {"game": "x01", "legs": 1, "darts": 9, "device": "a1"},
                    {"game": "X 01", "legs": 1, "darts": 9}, {"game": "x" * 33, "legs": 1, "darts": 9},
                    {"game": "x01", "legs": 0, "darts": 9}, {"game": "x01", "legs": 100, "darts": 9},
                    {"game": "x01", "legs": 1, "darts": 5001}, {"game": "x01", "legs": 1}):
            assert nobody.post("/api/guest/game", json=bad).status_code == 422, bad
        with closing(sqlite3.connect(Path(tmp) / "host.db")) as c, c:
            assert [r[1] for r in c.execute("PRAGMA table_info(guest_games)")] == ["id", "ts", "game", "legs", "darts"]
            assert c.execute("SELECT game, legs, darts FROM guest_games").fetchall() == [("x01", 2, 40)]
        kept = b"".join(p.read_bytes() for p in Path(tmp).glob("host.db*"))
        assert b"198.51.100.9" not in kept and b"testclient" not in kept
        # in the welcome page's totals
        assert nobody.get("/api/tally").json() == {"darts": 40, "games": 1, "users": 0}

        # the admin's "Games played": guests' counts and the signed in's own games, today, this week and ever
        bob.post("/auth/google", json={"credential": "tok-bob"})
        now = int(time.time() * 1000)
        day = 86_400_000
        pid = bob.get("/api/players").json()[0]["id"]
        game = {"seq": 1, "game_id": "x01", "game_name": "X01", "opts": {}, "log": [], "started": 1, "players": [pid],
                "winner": 0, "duration": 5, "throws": [
                    {"player": 0, "round": 1, "seg": 20, "mult": 1, "src": "tap", "ts": now},
                    {"player": 0, "round": 1, "seg": 20, "mult": 1, "src": "tap", "ts": now - 3 * day},
                    {"player": 0, "round": 1, "seg": 20, "mult": 1, "src": "tap", "ts": now - 30 * day},
                    {"player": 0, "round": 1, "seg": 20, "mult": 1, "src": "tap"},          # no time: ever only
                    {"player": 0, "round": 2, "seg": 60, "mult": 1, "src": "visit", "ts": now}]}  # typed: not darts
        assert bob.put("/api/matches/m1", json=game).json()["saved"] is True
        assert bob.put("/api/matches/m2", json={**game, "throws": []}).json()["saved"] is True
        assert bob.put("/api/matches/m3", json={**game, "winner": None, "throws": []}).json()["saved"] is True  # not finished
        acc = bob.get("/api/me").json()["account"]["id"]
        with closing(sqlite3.connect(Path(tmp) / "accounts" / acc / "darts.db")) as c, c:
            c.execute("UPDATE matches SET finished = ? WHERE id = 'm2'", (now - 10 * day,))
        with closing(sqlite3.connect(Path(tmp) / "host.db")) as c, c:
            c.executemany("INSERT INTO guest_games (ts, game, legs, darts) VALUES (?, 'cricket', 1, ?)",
                          [(now - 2 * day, 7), (now - 20 * day, 100)])
        played = app.state.store.played(now)
        assert played["signed_in"] == {"today": (1, 1), "week": (1, 2), "all": (2, 4)}, played
        assert played["guests"] == {"today": (1, 40), "week": (2, 47), "all": (3, 147)}, played
        home = bob.get("/admin").text
        assert "Games played" in home
        signed = home.split("<td>Signed in</td>")[1].split("</tr>")[0]
        assert [int(n) for n in signed.replace("<td class=n>", " ").replace("</td>", " ").split()] == [1, 1, 1, 2, 2, 4]
        guest = home.split("<td>Guests</td>")[1].split("</tr>")[0]
        assert [int(n) for n in guest.replace("<td class=n>", " ").replace("</td>", " ").split()] == [1, 40, 2, 47, 3, 147]
        app.state.tally = None
        assert nobody.get("/api/tally").json() == {"darts": 147 + 4, "games": 3 + 3, "users": 1}  # begun games, as ever

        # no more than 60 a minute from everyone together, whoever sends them
        for i in range(59):
            assert TestClient(app, client=(f"203.0.113.{i}", 5000)).post(
                "/api/guest/game", json={"game": "x01", "legs": 1, "darts": 0}).status_code == 200, i
        assert TestClient(app, client=("192.0.2.1", 5000)).post(
            "/api/guest/game", json={"game": "x01", "legs": 1, "darts": 0}).status_code == 429


def reviewers():
    """App store reviewers: one address signs in with a fixed code, and is sent nothing."""
    post = []
    with tempfile.TemporaryDirectory() as tmp:
        base = {"google_client_id": "client-123", "dev": True}
        try:
            host.create(Path(tmp) / "x", {**base, "review": {"email": "play@example.com", "code": "12345"}})
            raise AssertionError("took a 5-digit code")
        except ValueError:
            pass
        app = host.create(Path(tmp), {**base, "review": {"email": "Play@Example.com", "code": "424242"}},
                          check_google=check, send_email=lambda to, m: post.append(to))
        rev, mal = TestClient(app), TestClient(app)
        assert rev.post("/auth/email/start", json={"email": "play@example.com"}).json() == {"sent": True}
        assert rev.post("/auth/email/start", json={"email": "play@example.com"}).json() == {"sent": True}  # no minute's wait
        assert post == []
        assert mal.post("/auth/email", json={"email": "play@example.com", "code": "000000"}).status_code == 401
        r = rev.post("/auth/email", json={"email": " PLAY@example.com", "code": "424 242"})
        assert r.status_code == 200 and r.json()["new"] is True and r.json()["account"]["admin"] is False
        r = rev.post("/auth/email", json={"email": "play@example.com", "code": "424242"})  # good again, the same account
        assert r.json()["new"] is False
        assert mal.post("/auth/email", json={"email": "bad", "code": "424242"}).status_code == 401
        # someone guessing: the code stops working
        for _ in range(host.REVIEW_WRONG):
            mal.post("/auth/email", json={"email": "play@example.com", "code": "111111"})
        assert rev.post("/auth/email", json={"email": "play@example.com", "code": "424242"}).status_code == 401


def analytics():
    """Cloudflare's visitor counter: on the hosted pages only when "analytics_token" is set."""
    with tempfile.TemporaryDirectory() as tmp:
        plain = TestClient(host.create(Path(tmp) / "a", {"google_client_id": "client-123", "dev": True}))
        assert "cloudflareinsights" not in plain.get("/").text
        counted = TestClient(host.create(Path(tmp) / "b", {"google_client_id": "client-123", "dev": True,
                                                          "analytics_token": "abc123"}))
        beacon = """data-cf-beacon='{"token": "abc123"}'"""
        for page in ("/", "/index.html", "/about.html", "/faq.html", "/download.html", "/opensource.html", "/privacy.html"):
            r = counted.get(page, headers={"Accept-Encoding": "identity"})  # the length of the page as written
            head = r.text.lower().split("</head>")[0]
            assert r.status_code == 200 and "static.cloudflareinsights.com/beacon.min.js" in head, page
            assert beacon in r.text and r.headers["content-type"].startswith("text/html"), page
            assert int(r.headers["content-length"]) == len(r.content), page
        assert "cloudflareinsights" not in counted.get("/app.js").text  # only pages, not the app's code
        # a token that would break out of the tag is refused
        try:
            host.create(Path(tmp) / "c", {"google_client_id": "client-123", "analytics_token": "x'><script>"})
            raise AssertionError("bad token accepted")
        except ValueError:
            pass

        # Google Analytics: its consent script on the pages, but not for the addresses skipped
        both = {"google_client_id": "client-123", "dev": True, "analytics_token": "abc123",
                "google_analytics_id": "G-AB12CD34EF", "analytics_skip_ips": ["203.0.113.7", "2001:db8:1:2::/64"]}
        tag = "<script defer src='consent.js' data-ga='G-AB12CD34EF'></script>"
        made = host.create(Path(tmp) / "d", both)
        for ip, counted in (("198.51.100.1", True), ("203.0.113.7", False), ("2001:db8:1:2::99", False),
                            ("2001:db8:1:3::1", True), ("::ffff:203.0.113.7", False)):
            for page in ("/", "/faq.html", "/privacy.html"):
                head = TestClient(made, client=(ip, 5000)).get(page).text.split("</head>")[0]
                assert (tag in head) == counted and ("cloudflareinsights" in head) == counted, (ip, page)
        assert tag in TestClient(made).get("/").text  # "testclient", not an address: counted
        assert tag not in TestClient(made).get("/app.js").text  # only pages, not the app's code
        for bad in ({"google_analytics_id": "G-1'><script>"}, {"google_analytics_id": "UA-123-1"},
                    {"analytics_skip_ips": ["my house"]}):
            try:
                host.create(Path(tmp) / "e", {"google_client_id": "client-123", **bad})
                raise AssertionError(f"accepted {bad}")
            except ValueError:
                pass


def abuse():
    """What someone meaning harm could do before the audit of 30 December 2026."""
    with tempfile.TemporaryDirectory() as tmp:
        mails = []
        app = host.create(Path(tmp), {"google_client_id": "client-123", "dev": True, "admins": ["bob@example.com"]},
                          check_google=check, send_email=lambda to, m: mails.append(to))
        store = app.state.store
        ann, bob, nobody = TestClient(app), TestClient(app), TestClient(app)
        for who, tok in ((ann, "tok-ann"), (bob, "tok-bob")):
            assert who.post("/auth/google", json={"credential": tok}).status_code == 200
        install = {"Authorization": "Bearer " + nobody.post("/api/install", json={}).json()["token"]}

        # an event of the wrong shape is not kept, and one kept before this does not break the admin pages
        def send(*events):
            return nobody.post("/api/install/events", headers=install, json={"events": list(events)})
        assert send({"kind": "calibrated", "detail": [1]}, {"kind": "open", "ts": 2**70}).json() == {"kept": 1}
        account = store.install_account(install["Authorization"].removeprefix("Bearer "))
        with store.connect() as c:
            c.execute("INSERT INTO events (account_id, ts, kind, detail) VALUES (?, 1, 'calibrated', '[1]')", (account,))
        assert bob.get("/admin").status_code == 200 and ann.get("/admin").status_code == 404
        # nor can they be sent without end
        most, hoststore.INSTALL_EVENTS_MOST = hoststore.INSTALL_EVENTS_MOST, 5
        try:
            assert send(*[{"kind": "open"}] * 9).json() == {"kept": 2} and send({"kind": "open"}).json() == {"kept": 0}
        finally:
            hoststore.INSTALL_EVENTS_MOST = most
        assert 429 in [send().status_code for _ in range(40)]
        assert 429 in [ann.post("/api/feedback", json={"text": "hi"}).status_code for _ in range(12)]

        # a damaged report leaves nothing behind
        assert nobody.post("/api/helper/reports/r1", headers=install, content=b"PK rubbish").status_code == 400
        assert not list(Path(tmp).glob("reports/*/*"))
        # nor does one that fails late: once unpacked, when its note is read or when it is recorded
        kept = lambda: sorted(str(p.relative_to(Path(tmp) / "reports")) for p in (Path(tmp) / "reports").rglob("*") if p.is_file())
        def report(*files):
            out = io.BytesIO()
            with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
                for name, content in (("a.png", bytes(2**20)), *files):
                    z.writestr(name, content)
            return out.getvalue()
        for late in (("b" * 300 + ".json", "{}"), ("é" * 140 + ".json", "{}"), ("report.json", '{"expected": "\\ud800"}'),
                     ("report.json", '{"looks": {"a": 1}}'), ("report.json", "[" * 200_000)):
            r = nobody.post("/api/helper/reports/late", headers=install, content=report(late))
            assert (r.status_code, kept(), store.report(account, "late")) == (400, [], None), (late[1][:30], r.status_code, kept())
        # a failure of the site's own (here: it can't be recorded) leaves nothing either, and the next one is taken
        save, store.save_report = store.save_report, lambda *a: 1 / 0
        try:
            quiet = TestClient(app, raise_server_exceptions=False)
            assert quiet.post("/api/helper/reports/late", headers=install, content=report()).status_code == 500 and kept() == []
        finally:
            store.save_report = save
        # one report sent again and again with new pictures is counted whole, and what was there stays when one is refused
        room, hoststore.INSTALL_REPORT_ROOM = hoststore.INSTALL_REPORT_ROOM, 3 * 2**20 + 4096
        try:
            got = [nobody.post("/api/helper/reports/grow", headers=install, content=report((f"p{n}.png", bytes(2**20)))).status_code
                   for n in range(4)]
            assert got == [200, 200, 413, 413] and store.report(account, "grow")["bytes"] == 3 * 2**20 + 4096, got
            assert [Path(p).name for p in kept()] == ["a.png", "p0.png", "p1.png"], kept()
        finally:
            hoststore.INSTALL_REPORT_ROOM = room
        with store.connect() as c:
            c.execute("DELETE FROM reports WHERE account_id = ?", (account,))
        # and reports sent at once are counted one by one: together they keep to the room there is
        packed = io.BytesIO()
        with zipfile.ZipFile(packed, "w", zipfile.ZIP_DEFLATED) as z:
            z.writestr("a.png", bytes(2**20))

        async def at_once():
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://testserver") as c:
                return await asyncio.gather(*[c.post(f"/api/helper/reports/p{n}", headers=install, content=packed.getvalue())
                                              for n in range(12)])
        room, hoststore.INSTALL_REPORT_ROOM = hoststore.INSTALL_REPORT_ROOM, 3 * (2**20 + 4096)
        try:
            assert [r.status_code for r in asyncio.run(at_once())].count(200) == 3
        finally:
            hoststore.INSTALL_REPORT_ROOM = room

        # tiny and empty files and reports are not free: each takes a block of the room there is, and a report's files are
        # counted over all its sendings
        def other():
            token = nobody.post("/api/install", json={}).json()["token"]
            return {"Authorization": "Bearer " + token}, store.install_account(token)
        def tiny(name, n):
            out = io.BytesIO()
            with zipfile.ZipFile(out, "w") as z:
                for i in range(n):
                    z.writestr(f"{name}{i}.png", b"")
            return out.getvalue()
        def up(rid, content, headers):
            return nobody.post(f"/api/helper/reports/{rid}", headers=headers, content=content).status_code
        second, account2 = other()
        assert [up("one", tiny("a", 600), second), up("one", tiny("a", 600), second), up("one", tiny("b", 600), second)] == [200, 200, 413]
        assert store.report(account2, "one")["bytes"] == 601 * 4096 and len(list(store.report_folder(account2, "one").iterdir())) == 600
        room, hoststore.INSTALL_REPORT_ROOM = hoststore.INSTALL_REPORT_ROOM, 606 * 4096
        try:
            assert [up(f"e{n}", tiny("", 0), second) for n in range(7)] == [200] * 5 + [413] * 2
        finally:
            hoststore.INSTALL_REPORT_ROOM = room
        # and only so many are taken a minute; an app that goes on trying to send a long backlog gets all of it through
        third, account3 = other()
        now, real = [time.time()], time.time
        host.time.time = lambda: now[0]
        try:
            backlog, rounds = [f"b{n}" for n in range(70)], 0
            while backlog and rounds < 20:  # as apps already installed do it: everything still owed, every 15 seconds
                codes = {rid: up(rid, tiny("", 1), third) for rid in backlog}
                assert set(codes.values()) <= {200, 429} and list(codes.values()).count(200) <= 30, codes
                backlog, rounds = [rid for rid in backlog if codes[rid] != 200], rounds + 1
                now[0] += 15
            assert not backlog and 9 <= rounds <= 10 and len(store.reports(account3)) == 70, (len(backlog), rounds)
        finally:
            host.time.time = real

        # an install or account deleted while a report of its is being stored: nothing of the report is left behind, nor of
        # one still waiting its turn (a site of its own: the lock they wait for belongs to one event loop)
        site2 = Path(tmp) / "site2"
        app2 = host.create(site2, {"google_client_id": "client-123", "dev": True}, check_google=check)
        store2, save = app2.state.store, app2.state.store.save_report

        async def deleted_meanwhile(path, gone, headers):
            counted = threading.Event()

            def slow_save(*a):
                save(*a)
                counted.set()
                time.sleep(0.5)  # counted, its files not yet in place
            store2.save_report = slow_save
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app2), base_url="http://testserver", headers=headers) as c:
                first = asyncio.create_task(c.post(path + "x1", content=tiny("a", 3)))
                while not counted.is_set():
                    assert not first.done(), first.result().text
                    await asyncio.sleep(0.01)
                delete = asyncio.create_task(c.delete(gone))
                await asyncio.sleep(0.1)
                second = asyncio.create_task(c.post(path + "x2", content=tiny("a", 3)))
                return [r.status_code for r in await asyncio.gather(first, delete, second)]

        async def both():
            for path, gone, headers, whose in (("/api/helper/reports/", "/api/install", {"Authorization": "Bearer " + token}, installed),
                                               ("/api/phone/reports/", "/api/me", {"Cookie": cookie}, signed)):
                codes = await deleted_meanwhile(path, gone, headers)
                assert not store2.account_exists(whose) and not (site2 / "reports" / whose).exists(), gone
                assert codes == [200, 200, 401], (gone, codes)
        gil = TestClient(app2)
        assert gil.post("/auth/google", json={"credential": "tok-gil"}).status_code == 200
        cookie, signed = "; ".join(f"{k}={v}" for k, v in gil.cookies.items()), store2.account_by_sub("g-3")["id"]
        token = gil.post("/api/install", json={}).json()["token"]
        installed = store2.install_account(token)
        asyncio.run(both())

        # nor of a game sent as its install or account is deleted, by somebody let in just before
        assert gil.post("/auth/google", json={"credential": "tok-gil"}).status_code == 200
        token = gil.post("/api/install", json={}).json()["token"]
        for path, gone, who, given in (("/api/install/matches/", "/api/install", "install_account", token),
                                       ("/api/matches/", "/api/me", "session_account", gil.cookies.get(host.COOKIE))):
            headers, known = {"Authorization": "Bearer " + token}, getattr(store2, who)
            let_in = known(given)
            whose = let_in["id"] if isinstance(let_in, dict) else let_in
            assert gil.delete(gone, headers=headers).status_code == 200
            setattr(store2, who, lambda _given: let_in)
            r = gil.put(path + "late", headers=headers, json={"seq": 1, "game_id": "x01", "game_name": "501", "opts": {}, "log": [],
                                                              "started": 1, "players": [1], "winner": None, "throws": []})
            setattr(store2, who, known)
            assert not (site2 / "accounts" / whose).exists() and r.status_code == 401, (gone, r.status_code)

        # an install deleted while its game is being written: told it is gone, not that the site broke. A real fault still is one
        quiet, save_match = TestClient(app2, raise_server_exceptions=False), db.save_match
        for goes, code in ((True, 401), (False, 500)):
            headers = {"Authorization": "Bearer " + gil.post("/api/install", json={}).json()["token"]}
            whose = store2.install_account(headers["Authorization"].removeprefix("Bearer "))

            def cut_off(match_id, m):
                if goes:
                    store2.delete_account(whose)
                    return save_match(match_id, m)  # its folder is not there any more
                raise sqlite3.OperationalError("disk I/O error")
            db.save_match = cut_off
            try:
                r = quiet.put("/api/install/matches/late", headers=headers, json={
                    "seq": 1, "game_id": "x01", "game_name": "501", "opts": {}, "log": [], "started": 1, "players": [1], "winner": None, "throws": []})
            finally:
                db.save_match = save_match
            assert r.status_code == code and (site2 / "accounts" / whose).exists() is not goes, (goes, r.status_code)

        # sign-in codes: tries sent at once are each counted, and a new email does not give fresh ones for ever
        address = hoststore.email_sub("eve@example.com")

        def wrong(real):
            return next(f"{n:06d}" for n in range(9) if f"{n:06d}" != real)
        code = store.email_code(address, False)["code"]
        with ThreadPoolExecutor(20) as pool:
            assert not any(pool.map(lambda _: store.use_email_code(address, wrong(code)), range(60)))
        assert len(store._wrong_codes[address]) == hoststore.EMAIL_TRIES, store._wrong_codes
        for _ in range(3):
            code = store.email_code(address, False)["code"]
            for _ in range(hoststore.EMAIL_TRIES):
                assert store.use_email_code(address, wrong(code)) is None
        sent = store.email_code(address, False)
        r = nobody.post("/auth/email", json={"email": "eve@example.com", "code": sent["code"]})
        assert r.status_code == 429 and "link" in r.json()["detail"], r.text  # even the right one
        assert nobody.post("/auth/email/link", json={"token": sent["token"]}).status_code == 200  # its owner still gets in

        # one sender can't use up everyone's sign-in emails
        eve, fay = TestClient(app, client=("198.51.100.1", 1)), TestClient(app, client=("198.51.100.2", 1))
        assert [eve.post("/auth/email/start", json={"email": f"e{n}@example.com"}).status_code for n in range(40)].count(200) == 10
        assert fay.post("/auth/email/start", json={"email": "fay@example.com"}).status_code == 200 and mails[-1] == "fay@example.com"

        # the live line: not for another site's page, no huge messages, and over once signed out
        with nobody.websocket_connect("/ws", headers={"origin": "http://testserver"}) as ws:
            assert ws.receive_json()["type"] == "hello"
        try:
            with nobody.websocket_connect("/ws", headers={"origin": "https://evil.example"}):
                raise AssertionError("opened for another site")
        except WebSocketDisconnect as e:
            assert e.code == 1008, e.code
        with ann.websocket_connect("/ws") as ws:  # one that had stopped reading is closed, so that its app connects anew
            assert ws.receive_json()["type"] == "hello"
            line, = app.state.rooms.screens(ann.get("/api/me").json()["account"]["id"])
            app.state.rooms._given_up.add(line)
            ws.send_text("ping")
            try:
                ws.receive_json()
                raise AssertionError("still answered on a line that was given up")
            except WebSocketDisconnect as e:
                assert e.code == 1001
        with ann.websocket_connect("/ws") as ws:
            assert ws.receive_json()["type"] == "hello"
            ws.send_text(json.dumps({"type": "room.sub", "roomId": "x" * host.WS_MOST}))  # (read, it would be answered)
            ws.send_text("ping")
            assert ws.receive_json() == {"type": "pong"}
            assert ann.post("/auth/signout").status_code == 200
            ws.send_text("ping")
            try:
                ws.receive_json()
                raise AssertionError("still answered after signing out")
            except WebSocketDisconnect as e:
                assert e.code == 1008
        assert nobody.get("/docs").status_code == nobody.get("/openapi.json").status_code == 404
        tries = host.Tries(3)
        assert [tries.another("a") for _ in range(50)].count(True) == 3 and len(tries.times["a"]) == 3


def security_headers():
    """What browsers are told to refuse (server/headers.py)."""
    with tempfile.TemporaryDirectory() as tmp:
        base = {"google_client_id": "client-123", "dev": True, "site": "https://app.darts.example", "home": "https://darts.example"}
        POLICY, REPORT = "content-security-policy", "content-security-policy-report-only"
        for strict, name in ((False, REPORT), (True, POLICY)):
            c = TestClient(host.create(Path(tmp) / str(strict), {**base, "strict_csp": strict}, check_google=check))
            for page in host.WEB.glob("*.html"):
                r = c.get("/" + page.name)
                assert r.headers["x-content-type-options"] == "nosniff" and r.headers["x-frame-options"] == "SAMEORIGIN", page
                assert "frame-ancestors 'self'" in r.headers[POLICY] and "object-src 'none'" in r.headers[POLICY], page
                if page.name == "cast.html":  # Google's receiver code runs there, on a Chromecast
                    assert REPORT not in r.headers and "script-src" not in r.headers[POLICY]
                    continue
                scripts = re.search(r"script-src ([^;]*)", r.headers[name]).group(1)
                assert "unsafe-inline" not in scripts and "'unsafe-eval'" not in scripts, scripts
                assert (REPORT in r.headers) is not strict
                for attrs, text in re.findall(r"<script([^>]*)>(.*?)</script>", r.text, re.S):  # as sent, with what is put in its head
                    if not attrs:
                        digest = base64.b64encode(hashlib.sha256(text.encode()).digest()).decode()
                        assert f"'sha256-{digest}'" in scripts, page
                    else:
                        assert "src=" in attrs or "ld+json" in attrs, (page, attrs)
            r = c.get("/")
            assert "wss://app.darts.example wss://darts.example" in r.headers[name], r.headers
            r = c.get("/api/me")
            assert r.headers[POLICY] == "default-src 'none'; frame-ancestors 'none'" and REPORT not in r.headers
            assert c.get("/app.js").headers["x-content-type-options"] == "nosniff" and POLICY not in c.get("/app.js").headers
            r = c.get("/invite/ABC123")  # a page with a policy of its own keeps it, and its one script is in it
            go = re.search(r"<script>(.*?)</script>", r.text).group(1)
            assert base64.b64encode(hashlib.sha256(go.encode()).digest()).decode() in r.headers[POLICY]
            assert REPORT not in r.headers and r.headers["referrer-policy"] == "no-referrer"
            assert "script-src 'nonce-" in c.get("/api/email-preferences/stop").headers[POLICY]
            assert c.post("/api/events", headers={"origin": "https://evil.example"}).headers["x-content-type-options"] == "nosniff"


if __name__ == "__main__":
    main()
    abuse()
    security_headers()
    android_links()
    guests()
