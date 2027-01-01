# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only

"""Online play rooms: storage, HTTP API, WS multiplex, validation and limits.
Run: python -m tests.test_online
"""
import asyncio
import json
import re
import socket
import sys
import tempfile
import threading
import time
from pathlib import Path

sys.modules["cv2"] = None    # online rooms must not need OpenCV…
sys.modules["numpy"] = None  # …or numpy: importing either now fails

import httpx2 as httpx  # noqa: E402
import uvicorn  # noqa: E402
import websockets  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from server import auth, host, hoststore, rooms, seo  # noqa: E402

PEOPLE = {
    "tok-ann": {"sub": "g-1", "email": "ann@example.com", "name": "Ann"},
    "tok-bob": {"sub": "g-2", "email": "bob@example.com", "name": "Bob"},
    "tok-cat": {"sub": "g-3", "email": "cat@example.com", "name": "Cat"},
}


def check(credential, client_id):
    assert client_id == "client-123"
    if credential not in PEOPLE:
        raise auth.Rejected("no")
    return PEOPLE[credential]


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def start_host(folder: Path, port: int, **kwargs):
    app = host.create(folder, {"google_client_id": "client-123", "dev": True}, check_google=check, **kwargs)
    server = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=port, log_level="critical"))
    thread = threading.Thread(target=server.run, daemon=True)
    thread.start()
    while not server.started and thread.is_alive():
        time.sleep(0.02)
    assert server.started, f"the host didn't start on port {port}"

    def stop():
        server.should_exit = True
        server.force_exit = True
        thread.join(10)

    return app, stop


async def recv_json(ws, timeout=5):
    return json.loads(await asyncio.wait_for(ws.recv(), timeout=timeout))


class Sock:
    def __init__(self):
        self.sent = []

    async def send_text(self, text):
        self.sent.append(json.loads(text))


class BrokenSock(Sock):
    async def send_text(self, text):
        raise RuntimeError("socket broken")


def test_validate_ev():
    # Valid dart events (unknown keys stripped)
    assert rooms.validate_ev({"t": "dart", "seg": 20, "mult": 3, "x": 1.5, "y": -99.2, "ts": 123, "src": "cam", "extra": 99}) == {
        "t": "dart", "seg": 20, "mult": 3, "x": 1.5, "y": -99.2, "ts": 123, "src": "cam"
    }
    assert rooms.validate_ev({"t": "dart", "seg": 0, "mult": 0}) == {"t": "dart", "seg": 0, "mult": 0}
    assert rooms.validate_ev({"t": "dart", "seg": 25, "mult": 1}) == {"t": "dart", "seg": 25, "mult": 1}
    assert rooms.validate_ev({"t": "dart", "seg": 25, "mult": 2}) == {"t": "dart", "seg": 25, "mult": 2}
    # Valid next, bust, visit
    assert rooms.validate_ev({"t": "next", "extra": 1}) == {"t": "next"}
    assert rooms.validate_ev({"t": "next", "force": True}) == {"t": "next", "force": True}
    assert rooms.validate_ev({"t": "bust", "extra": "x"}) == {"t": "bust"}
    assert rooms.validate_ev({"t": "visit", "total": 180, "darts": 3, "extra": 1}) == {"t": "visit", "total": 180, "darts": 3}
    assert rooms.validate_ev({"t": "visit", "total": 0}) == {"t": "visit", "total": 0}

    # Invalid events
    bad_events = [
        "not a dict",
        {},
        {"t": "unknown"},
        {"t": "dart", "seg": 21, "mult": 1},
        {"t": "dart", "seg": -1, "mult": 1},
        {"t": "dart", "seg": 20, "mult": 4},
        {"t": "dart", "seg": 20, "mult": 0},
        {"t": "dart", "seg": 0, "mult": 1},
        {"t": "dart", "seg": 25, "mult": 3},
        {"t": "dart", "seg": True, "mult": 1},   # bool masquerading as int
        {"t": "dart", "seg": 20, "mult": True},
        {"t": "dart", "seg": 20, "mult": 1, "x": 501},
        {"t": "dart", "seg": 20, "mult": 1, "y": float("nan")},
        {"t": "dart", "seg": 20, "mult": 1, "x": True},
        {"t": "dart", "seg": 20, "mult": 1, "ts": -1},
        {"t": "dart", "seg": 20, "mult": 1, "ts": True},
        {"t": "dart", "seg": 20, "mult": 1, "src": "x" * 17},
        {"t": "dart", "seg": 20, "mult": 1, "src": "<img id=x>"},
        {"t": "dart", "seg": 20, "mult": 1, "ts": 10**30},
        {"t": "dart", "seg": 20, "mult": 1, "ts": 10**17},
        {"t": "dart", "seg": 20, "mult": 1, "x": 10**400},
        {"t": "next", "force": 1},
        {"t": "visit", "total": -1},
        {"t": "visit", "total": 181},
        {"t": "visit", "total": True},
        {"t": "visit", "total": 60, "darts": 0},
        {"t": "visit", "total": 60, "darts": 4},
        {"t": "visit", "total": 60, "darts": True},
    ]
    for bad in bad_events:
        try:
            rooms.validate_ev(bad)
            raise AssertionError(f"accepted invalid ev: {bad!r}")
        except ValueError:
            pass

    # Input mode badge verification
    assert rooms.clean_input_mode("multi-cam", True) == "multi-cam"
    assert rooms.clean_input_mode("multi-cam", False) == "manual"
    assert rooms.clean_input_mode("phone-beta", False) == "phone-beta"
    assert rooms.clean_input_mode("bogus", True) == "manual"
    assert rooms.clean_input_mode(None, True) == "manual"


def test_hoststore_rooms():
    with tempfile.TemporaryDirectory() as tmp:
        store = hoststore.Store(Path(tmp))
        ann = store.create_account("g-1", "Ann", False)
        bob = store.create_account("g-2", "Bob", False)

        seat0 = {"seat": 0, "controllerAccountId": ann["id"], "displayName": "Ann",
                 "isGuest": False, "inputMode": "manual", "ready": False, "connected": False}
        r1 = store.create_room(ann["id"], "x01", {"start": 501}, [seat0])
        assert hoststore.ROOM_ID.match(r1["id"])
        assert len(r1["code"]) == 6 and all(ch in hoststore.CODE_LETTERS for ch in r1["code"])
        assert r1["status"] == "lobby" and r1["seq"] == 0 and r1["turnSeat"] == 0 and r1["winnerSeat"] is None

        # Lookup by id and formatted code
        assert store.room(r1["id"])["id"] == r1["id"]
        assert store.room("not-hex") is None
        formatted = f" {r1['code'][:3].lower()}-{r1['code'][3:].lower()} "
        assert store.room_by_code(formatted)["id"] == r1["id"]
        assert store.room_by_code("ZZZZZZ") is None

        # active_room_for checks both host_id and seats_json
        assert store.active_room_for(ann["id"])["id"] == r1["id"]
        assert store.active_room_for(bob["id"]) is None
        seat1 = {**seat0, "seat": 1, "controllerAccountId": bob["id"], "displayName": "Bob"}
        store.update_room(r1["id"], seats=[seat0, seat1])
        assert store.active_room_for(bob["id"])["id"] == r1["id"]

        # ROOM_LOG_MAX log_json cap & 8 KB opts_json cap
        big_log = [{"t": "dart", "seg": 20, "mult": 3, "src": "x" * 16} for _ in range(hoststore.ROOM_LOG_MAX // 40)]
        try:
            store.update_room(r1["id"], log=big_log)
            raise AssertionError("log_json > ROOM_LOG_MAX must fail")
        except ValueError:
            pass
        try:
            store.update_room(r1["id"], opts={"pad": "x" * (hoststore.ROOM_OPTS_MAX + 10)})
            raise AssertionError("opts_json > 8 KB must fail")
        except ValueError:
            pass

        # expire_rooms: 30m idle lobby -> abandoned + code=None; 7d retention deletion
        now = 1_000_000_000_000
        store.update_room(r1["id"], updated=now - hoststore.ROOM_IDLE_MS - 1000)
        r_play = store.create_room(bob["id"], "x01", {}, [seat1])
        store.update_room(r_play["id"], status="playing", updated=now - hoststore.ROOM_IDLE_MS - 5000)
        res = store.expire_rooms(now_ms=now)
        assert res["abandoned"] == [r1["id"]] and res["deleted"] == 0
        r1_after = store.room(r1["id"])
        assert r1_after["status"] == "abandoned" and r1_after["code"] is None
        assert store.room(r_play["id"])["status"] == "playing"  # playing rooms not abandoned by lobby sweep

        # 7d retention deletes finished/abandoned/disputed
        store.update_room(r1["id"], updated=now - hoststore.ROOM_RETENTION_MS - 1000)
        res2 = store.expire_rooms(now_ms=now)
        assert res2["deleted"] == 1
        assert store.room(r1["id"]) is None

        # delete_account cascades online_matches
        store.delete_account(bob["id"])
        assert store.room(r_play["id"]) is None
        # online_matches never created per-account darts.db
        assert not (Path(tmp) / "accounts").exists()
        # nor did room-end work open any account's darts.db
        assert not list(Path(tmp).rglob("darts.db"))


async def test_http_and_ws():
    with tempfile.TemporaryDirectory() as tmp:
        port = free_port()
        base = f"http://127.0.0.1:{port}"
        ws_url = f"ws://127.0.0.1:{port}/ws"
        app, stop = start_host(Path(tmp), port)
        ann = httpx.Client(base_url=base, timeout=15)
        bob = httpx.Client(base_url=base, timeout=15)
        cat = httpx.Client(base_url=base, timeout=15)
        nobody = httpx.Client(base_url=base, timeout=15)
        try:
            # --- Auth (401) on all 5 HTTP routes ---
            assert nobody.post("/api/rooms", json={"gameId": "x01"}).status_code == 401
            assert nobody.post("/api/rooms/join", json={"code": "ABCDEF"}).status_code == 401
            assert nobody.get("/api/rooms/0123456789abcdef").status_code == 401
            assert nobody.post("/api/rooms/0123456789abcdef/start").status_code == 401
            assert nobody.post("/api/rooms/0123456789abcdef/leave").status_code == 401

            # Sign in three accounts
            acc_ann = ann.post("/auth/google", json={"credential": "tok-ann"}).json()["account"]
            acc_bob = bob.post("/auth/google", json={"credential": "tok-bob"}).json()["account"]
            cat.post("/auth/google", json={"credential": "tok-cat"})

            # --- CSRF (403) with foreign Origin ---
            assert ann.post("/api/rooms", json={"gameId": "x01"}, headers={"Origin": "https://evil.example"}).status_code == 403

            # --- Room creation & inputMode badge check ---
            # Ann claims multi-cam with 0 cameras -> silently downgraded to manual
            res = ann.post("/api/rooms", json={"gameId": "x01", "opts": {"start": 501}, "inputMode": "multi-cam"})
            assert res.status_code == 200, res.text
            created = res.json()
            room_id, code = created["id"], created["code"]
            assert created["room"]["seats"][0]["inputMode"] == "manual"
            assert created["room"]["seats"][0]["displayName"] == "Ann"

            # Single-active-room cap (409)
            assert ann.post("/api/rooms", json={"gameId": "x01"}).status_code == 409

            # Start with <2 seats -> 409
            assert ann.post(f"/api/rooms/{room_id}/start").status_code == 409

            # Non-member -> 403 on GET / start / leave
            assert cat.get(f"/api/rooms/{room_id}").status_code == 403
            assert cat.post(f"/api/rooms/{room_id}/start").status_code == 403
            assert cat.post(f"/api/rooms/{room_id}/leave").status_code == 403

            # Give Bob verified cameras in relay -> multi-cam badge kept
            app.state.relay._cameras[acc_bob["id"]] = 2
            formatted_code = f"{code[:3].lower()}-{code[3:].lower()}"
            joined = bob.post("/api/rooms/join", json={"code": formatted_code, "displayName": "Bobby", "inputMode": "multi-cam"})
            assert joined.status_code == 200, joined.text
            r_joined = joined.json()["room"]
            assert len(r_joined["seats"]) == 2
            assert r_joined["seats"][1]["displayName"] == "Bobby"
            assert r_joined["seats"][1]["inputMode"] == "multi-cam"

            # Idempotent re-join of same lobby
            rejoin = bob.post("/api/rooms/join", json={"code": code})
            assert rejoin.status_code == 200 and len(rejoin.json()["room"]["seats"]) == 2

            # Joining a different room while already in an active room -> 409
            cat_room = cat.post("/api/rooms", json={"gameId": "cricket", "inputMode": "phone-beta"}).json()
            assert cat_room["room"]["seats"][0]["inputMode"] == "phone-beta"
            assert bob.post("/api/rooms/join", json={"code": cat_room["code"]}).status_code == 409
            # Cat leaves their own lobby -> abandons it and clears code
            left_cat = cat.post(f"/api/rooms/{cat_room['id']}/leave").json()
            assert left_cat["ok"] is True and left_cat["room"]["status"] == "abandoned" and left_cat["room"]["code"] is None

            # Non-host cannot start -> 403
            assert bob.post(f"/api/rooms/{room_id}/start").status_code == 403

            # Guest leaves lobby -> seat removed & re-indexed, then rejoins
            left_bob = bob.post(f"/api/rooms/{room_id}/leave").json()
            assert left_bob["ok"] is True and len(left_bob["room"]["seats"]) == 1
            assert bob.post("/api/rooms/join", json={"code": code, "inputMode": "multi-cam"}).status_code == 200

            # --- WebSocket multiplex: hello, ping/pong, room.sub, room.ready, start, room.act ---
            ann_hdr = {"Cookie": f"ds_session={ann.cookies.get('ds_session')}"}
            bob_hdr = {"Cookie": f"ds_session={bob.cookies.get('ds_session')}"}
            async with websockets.connect(ws_url, additional_headers=ann_hdr) as ann_ws, \
                    websockets.connect(ws_url, additional_headers=bob_hdr) as bob_ws:
                assert (await recv_json(ann_ws))["type"] == "hello"
                assert (await recv_json(bob_ws))["type"] == "hello"

                # ping/pong and malformed/unknown messages ignored without dropping /ws
                await ann_ws.send("not json at all")
                await ann_ws.send(json.dumps({"type": "unknown.msg"}))
                await ann_ws.send(json.dumps({"type": "ping"}))
                assert await recv_json(ann_ws) == {"type": "pong"}

                # Subscribe both players
                await ann_ws.send(json.dumps({"type": "room.sub", "roomId": room_id}))
                st_ann = await recv_json(ann_ws)
                assert st_ann["type"] == "room.state" and st_ann["room"]["seats"][0]["connected"] is True

                await bob_ws.send(json.dumps({"type": "room.sub", "roomId": room_id}))
                st_ann2 = await recv_json(ann_ws)
                st_bob = await recv_json(bob_ws)
                assert st_ann2["type"] == "room.state" and st_ann2["room"]["seats"][1]["connected"] is True
                assert st_bob["type"] == "room.state" and st_bob["room"]["seats"][1]["connected"] is True

                # room.ready broadcast in lobby
                await bob_ws.send(json.dumps({"type": "room.ready", "roomId": room_id, "ready": True}))
                assert (await recv_json(ann_ws))["room"]["seats"][1]["ready"] is True
                assert (await recv_json(bob_ws))["room"]["seats"][1]["ready"] is True

                # Host starts match -> opts.seed locked and room.state broadcast
                started = await asyncio.to_thread(ann.post, f"/api/rooms/{room_id}/start")
                assert started.status_code == 200
                r_started = started.json()["room"]
                assert r_started["status"] == "playing"
                assert isinstance(r_started["opts"].get("seed"), int)
                assert (await recv_json(ann_ws))["room"]["status"] == "playing"
                assert (await recv_json(bob_ws))["room"]["status"] == "playing"

                # Turn authority rejection: Bob tries to act on Ann's turn (seat 0)
                await bob_ws.send(json.dumps({"type": "room.act", "roomId": room_id, "baseSeq": 0,
                                              "ev": {"t": "dart", "seg": 20, "mult": 3}}))
                err = await recv_json(bob_ws)
                assert err["type"] == "room.err" and err["code"] == "not_your_turn"
                assert (await asyncio.to_thread(ann.get, f"/api/rooms/{room_id}")).json()["room"]["seq"] == 0

                # Invalid event rejected without mutating DB
                await ann_ws.send(json.dumps({"type": "room.act", "roomId": room_id, "baseSeq": 0,
                                              "ev": {"t": "dart", "seg": 25, "mult": 3}}))
                err2 = await recv_json(ann_ws)
                assert err2["type"] == "room.err" and err2["code"] == "invalid_event"

                # Valid dart from Ann -> broadcast to both
                await ann_ws.send(json.dumps({"type": "room.act", "roomId": room_id, "baseSeq": 0,
                                              "ev": {"t": "dart", "seg": 20, "mult": 3, "extra": "drop"}}))
                ev_ann = await recv_json(ann_ws)
                ev_bob = await recv_json(bob_ws)
                assert ev_ann == ev_bob
                assert ev_ann["type"] == "room.ev" and ev_ann["seq"] == 1
                assert ev_ann["ev"] == {"t": "dart", "seg": 20, "mult": 3}
                assert ev_ann["turnSeat"] == 0 and ev_ann["status"] == "playing"

                # Stale baseSeq -> room.resync sent only to sender
                await ann_ws.send(json.dumps({"type": "room.act", "roomId": room_id, "baseSeq": 0,
                                              "ev": {"t": "dart", "seg": 20, "mult": 1}}))
                resync = await recv_json(ann_ws)
                assert resync["type"] == "room.resync" and resync["room"]["seq"] == 1

                # Turn handoff to seat 1 (Bob)
                await ann_ws.send(json.dumps({"type": "room.act", "roomId": room_id, "baseSeq": 1,
                                              "ev": {"t": "next"}, "turnEnd": True}))
                ev2_ann = await recv_json(ann_ws)
                ev2_bob = await recv_json(bob_ws)
                assert ev2_ann["seq"] == 2 and ev2_ann["turnSeat"] == 1 and ev2_bob["turnSeat"] == 1

                # Bob finishes the match on seat 1 -> confirming -> Ann confirms -> finished
                await bob_ws.send(json.dumps({"type": "room.act", "roomId": room_id, "baseSeq": 2,
                                              "ev": {"t": "visit", "total": 141, "darts": 3},
                                              "finished": True, "winnerSeat": 1}))
                fin_ann = await recv_json(ann_ws)
                fin_bob = await recv_json(bob_ws)
                assert fin_ann == fin_bob
                assert fin_ann["status"] == "confirming" and fin_ann["winnerSeat"] == 1
                await ann_ws.send(json.dumps({"type": "room.confirm", "roomId": room_id, "seq": 3, "winnerSeat": 1}))
                st_fin_ann = await recv_json(ann_ws)
                st_fin_bob = await recv_json(bob_ws)
                assert st_fin_ann["type"] == "room.state" and st_fin_ann["room"]["status"] == "finished"
                assert st_fin_bob["type"] == "room.state" and st_fin_bob["room"]["status"] == "finished"
                r_fin = (await asyncio.to_thread(ann.get, f"/api/rooms/{room_id}")).json()["room"]
                assert r_fin["status"] == "finished" and r_fin["code"] is None and r_fin["winnerSeat"] == 1

            # --- Disconnect broadcast during active match ---
            r2 = (await asyncio.to_thread(ann.post, "/api/rooms", json={"gameId": "x01"})).json()
            await asyncio.to_thread(bob.post, "/api/rooms/join", json={"code": r2["code"]})
            async with websockets.connect(ws_url, additional_headers=ann_hdr) as ann_ws:
                assert (await recv_json(ann_ws))["type"] == "hello"
                await ann_ws.send(json.dumps({"type": "room.sub", "roomId": r2["id"]}))
                assert (await recv_json(ann_ws))["type"] == "room.state"
                async with websockets.connect(ws_url, additional_headers=bob_hdr) as bob_ws:
                    assert (await recv_json(bob_ws))["type"] == "hello"
                    await bob_ws.send(json.dumps({"type": "room.sub", "roomId": r2["id"]}))
                    assert (await recv_json(ann_ws))["room"]["seats"][1]["connected"] is True
                    assert (await recv_json(bob_ws))["room"]["seats"][1]["connected"] is True
                # Bob disconnected -> Ann receives connected=False
                disc = await recv_json(ann_ws)
                assert disc["type"] == "room.state" and disc["room"]["seats"][1]["connected"] is False

            # --- DELETE /api/me cleans up hub & cascades DB ---
            assert (await asyncio.to_thread(ann.delete, "/api/me")).status_code == 200
            assert app.state.store.room(r2["id"]) is None
            assert r2["id"] not in app.state.rooms._subs
        finally:
            for c in (ann, bob, cat, nobody):
                c.close()
            stop()


def two_people(tmp):
    """A site with Ann and Bob signed in; an error of the site is a 500, as it would be over the line."""
    app = host.create(Path(tmp), {"google_client_id": "client-123", "dev": True}, check_google=check)
    people = [TestClient(app, raise_server_exceptions=False) for _ in range(2)]
    for c, who in zip(people, ("ann", "bob")):
        c.post("/auth/google", json={"credential": f"tok-{who}"})
    return app, *people


JSON_BODY = {"content-type": "application/json"}


def test_room_options_are_plain_values():
    good = {"start": 501, "in": "straight", "loseBall": False, "batterBullOut": "both", "first": "bull", "goalDouble": None, "x": 1.5}
    assert rooms.validate_opts(good) is good
    for bad in ("<img src=x onerror=alert(1)>", "a b", "\ud800", "x" * 33, {"a": 1}, [1], float("nan"), float("inf"), 10**400, "ok\n"):
        for opts in ({"start": bad}, {"start": 501, "career": {"proCountry": bad}}):
            try:
                rooms.validate_opts(opts)
            except ValueError:
                continue
            raise AssertionError(f"taken: {opts!r:.80}")
    for key in ("", "a b", "<b>", "__proto__", "a\n"):
        try:
            rooms.validate_opts({key: 1})
        except ValueError:
            continue
        raise AssertionError(f"taken: {key!r}")
    with tempfile.TemporaryDirectory() as tmp:
        _, ann, _ = two_people(tmp)
        for body in ('{"gameId":"x01","opts":{"start":"<img src=x onerror=alert(1)>"}}', '{"gameId":"x01","opts":{"maxDarts":"<b>"}}',
                     '{"gameId":"x01","opts":{"start":NaN}}', '{"gameId":"x01","opts":{"start":"\\ud800"}}'):
            r = ann.post("/api/rooms", content=body, headers=JSON_BODY)
            assert r.status_code == 400, (body, r.status_code)
            assert ann.get("/api/rooms/active").json() == {"room": None}


def test_a_room_is_for_a_game_the_app_has():
    files = (Path(__file__).parent.parent / "web/games").glob("*.js")
    ids = {m for f in files for m in re.findall(r"^  id: '([a-z0-9-]+)'", f.read_text(encoding="utf-8"), re.M)}
    assert ids == set(seo.GAMES), ids ^ set(seo.GAMES)
    with tempfile.TemporaryDirectory() as tmp:
        _, ann, _ = two_people(tmp)
        for game in ("new-game", "x01\n", "constructor"):
            assert ann.post("/api/rooms", json={"gameId": game}).status_code == 400, game


def test_half_an_emoji_never_breaks_the_room():
    assert rooms.clean_chat_text("well \U0001f3af") == "well \U0001f3af"
    assert rooms.clean_chat_text("nice\ud83c") == "nice"
    assert hoststore.clean_nickname("Al\ud800f") == "Alf"
    with tempfile.TemporaryDirectory() as tmp:
        _, ann, bob = two_people(tmp)

        def post(c, url, body):  # (json.dumps writes the half out as an escape, as a browser does)
            return c.post(url, content=json.dumps(body), headers=JSON_BODY)

        r = post(ann, "/api/rooms", {"gameId": "x01", "displayName": "Ann\ud800"})
        assert r.status_code == 200 and r.json()["room"]["seats"][0]["displayName"] == "Ann"
        room, code = r.json()["id"], r.json()["code"]
        assert post(bob, "/api/rooms/join", {"code": code, "displayName": "\ud800"}).status_code == 400
        assert post(bob, "/api/rooms/join", {"code": code, "displayName": "Bob\ud800"}).status_code == 200
        r = post(ann, f"/api/rooms/{room}/seats", {"action": "add_local", "displayName": "Guest\udfff"})
        assert r.status_code == 200 and r.json()["room"]["seats"][2]["displayName"] == "Guest"
        post(ann, f"/api/rooms/{room}/seats", {"action": "remove_local"})
        assert post(ann, f"/api/rooms/{room}/invite", {"accountId": "\ud800"}).status_code == 403
        assert post(ann, f"/api/rooms/{room}/start", {}).status_code == 200
        with bob.websocket_connect("/ws") as line:
            line.receive_json()
            for text in ("\ud800", "gg\ud83c"):
                line.send_text(json.dumps({"type": "room.chat", "roomId": room, "text": text}))
            line.send_text("ping")
            assert line.receive_json()["code"] == "invalid_chat" and line.receive_json()["type"] == "pong"
        with ann.websocket_connect("/ws") as line:
            line.receive_json()
            line.send_text(json.dumps({"type": "room.act", "roomId": room, "baseSeq": 0,
                                       "ev": {"t": "dart", "seg": 20, "mult": 1, "src": "\ud800"}}))
            assert line.receive_json()["code"] == "invalid_event"
        for c in (ann, bob):
            got = c.get(f"/api/rooms/{room}")
            assert got.status_code == 200 and [m["text"] for m in got.json()["room"]["chat"]] == ["gg"]
            assert c.get("/api/rooms/active").status_code == 200


def test_a_line_that_goes_or_talks_nonsense_is_no_error_of_the_site():
    async def line(app, cookie, frames, sends):
        """The app's /ws as the server runs it: these frames come in, and only so many sends still get through."""
        came = iter([{"type": "websocket.connect"}, *frames, {"type": "websocket.disconnect", "code": 1006}])
        sent = []

        async def receive():
            return next(came)

        async def send(message):
            if len(sent) >= sends:
                raise OSError("gone")  # (what uvicorn's ClientDisconnected is)
            sent.append(message)

        await app({"type": "websocket", "path": "/ws", "raw_path": b"/ws", "query_string": b"", "root_path": "", "scheme": "ws",
                   "headers": [(b"host", b"testserver"), (b"cookie", cookie)], "client": ("127.0.0.1", 1),
                   "server": ("testserver", 80), "subprotocols": [], "state": {}}, receive, send)
        return [json.loads(m["text"]).get("type") for m in sent if m["type"] == "websocket.send"]

    with tempfile.TemporaryDirectory() as tmp:
        app, ann, _ = two_people(tmp)
        cookie = f"ds_session={ann.cookies.get('ds_session')}".encode()
        ping = {"type": "websocket.receive", "text": "ping"}
        for who in (cookie, b""):
            for sends in (1, 2):  # gone before the hello, and while its ping is answered
                asyncio.run(line(app, who, [ping, ping], sends))
        odd = [{"type": "websocket.receive", "bytes": b"\x00\xff"}, {"type": "websocket.receive", "text": "[" * 200_000},
               {"type": "websocket.receive", "text": '{"a":' * 200_000}, ping]
        assert asyncio.run(line(app, cookie, odd, 99)) == ["hello", "pong"]


def test_rate_limits_sweep_and_broken_socket():
    # Direct hub tests for broken socket detachment, WS rate limit, and sweep_idle notification
    async def run_hub_checks():
        with tempfile.TemporaryDirectory() as tmp:
            store = hoststore.Store(Path(tmp))
            relay = host.Relay()
            hub = rooms.RoomsHub(store, relay, ws_rate=30)
            ann = store.create_account("g-1", "Ann", False)
            bob = store.create_account("g-2", "Bob", False)

            r = await hub.create_room(ann, "x01")
            await hub.join_room(bob, r["code"])
            good, broken = Sock(), BrokenSock()
            # Subscribe good + broken sockets
            await hub.handle_message(ann["id"], good, json.dumps({"type": "room.sub", "roomId": r["id"]}))
            hub._subs[r["id"]][broken] = bob["id"]
            hub._sock_rooms[broken] = {r["id"]}

            await hub.start_room(ann["id"], r["id"])
            assert good.sent[-1]["type"] == "room.state" and good.sent[-1]["room"]["status"] == "playing"
            assert broken in hub._subs[r["id"]]  # a failed send changes nothing by itself: the line's end does,
            await hub.socket_left(bob["id"], broken)  # and so knows whose seat it was
            assert broken not in hub._subs[r["id"]]

            # WS rate limit: 30 actions allowed, 31st returns rate_limited
            for i in range(30):
                await hub.handle_message(ann["id"], good, json.dumps({
                    "type": "room.act", "roomId": r["id"], "baseSeq": i,
                    "ev": {"t": "dart", "seg": 20, "mult": 1}
                }))
            assert good.sent[-1]["type"] == "room.ev" and good.sent[-1]["seq"] == 30
            await hub.handle_message(ann["id"], good, json.dumps({
                "type": "room.act", "roomId": r["id"], "baseSeq": 30,
                "ev": {"t": "dart", "seg": 20, "mult": 1}
            }))
            assert good.sent[-1]["type"] == "room.err" and good.sent[-1]["code"] == "rate_limited"

            # sweep_idle abandons aged lobby and notifies subscriber
            cat = store.create_account("g-3", "Cat", False)
            r_idle = await hub.create_room(cat, "x01")
            cat_sock = Sock()
            await hub.handle_message(cat["id"], cat_sock, json.dumps({"type": "room.sub", "roomId": r_idle["id"]}))
            now = 2_000_000_000_000
            store.update_room(r_idle["id"], updated=now - hoststore.ROOM_IDLE_MS - 1000)
            store.update_room(r["id"], updated=now)  # (the match above is not a day old)
            swept = await hub.sweep_idle(now_ms=now)
            assert swept["abandoned"] == [r_idle["id"]]
            assert cat_sock.sent[-1]["type"] == "room.state"
            assert cat_sock.sent[-1]["room"]["status"] == "abandoned"
            assert cat_sock.sent[-1]["room"]["code"] is None
            assert r_idle["id"] not in hub._subs

    asyncio.run(run_hub_checks())

    # HTTP Tries rate limits: >10 creates/min -> 429; >20 joins/min -> 429
    with tempfile.TemporaryDirectory() as tmp:
        app = host.create(Path(tmp), {"google_client_id": "client-123", "dev": True}, check_google=check)
        ann, bob = TestClient(app), TestClient(app)
        ann.post("/auth/google", json={"credential": "tok-ann"})
        bob.post("/auth/google", json={"credential": "tok-bob"})
        for _ in range(10):
            r = ann.post("/api/rooms", json={"gameId": "x01"})
            assert r.status_code == 200
            ann.post(f"/api/rooms/{r.json()['id']}/leave")
        assert ann.post("/api/rooms", json={"gameId": "x01"}).status_code == 429

        for _ in range(20):
            assert bob.post("/api/rooms/join", json={"code": "ZZZZZZ"}).status_code == 404
        assert bob.post("/api/rooms/join", json={"code": "ZZZZZZ"}).status_code == 429


def test_opid_dedupe_and_since_seq():
    async def run():
        with tempfile.TemporaryDirectory() as tmp:
            store = hoststore.Store(Path(tmp))
            relay = host.Relay()
            hub = rooms.RoomsHub(store, relay, ws_rate=100, grace_seconds=0.5, confirm_seconds=0.5)
            try:
                ann = store.create_account("g-1", "Ann", False)
                bob = store.create_account("g-2", "Bob", False)
                r = await hub.create_room(ann, "x01")
                await hub.join_room(bob, r["code"])
                s_ann, s_bob = Sock(), Sock()
                await hub.handle_message(ann["id"], s_ann, json.dumps({"type": "room.sub", "roomId": r["id"]}))
                await hub.handle_message(bob["id"], s_bob, json.dumps({"type": "room.sub", "roomId": r["id"]}))
                await hub.start_room(ann["id"], r["id"])

                # Plain "ping" compatibility
                s_ann.sent.clear()
                await hub.handle_message(ann["id"], s_ann, "ping")
                assert s_ann.sent[-1] == {"type": "pong"}

                # Invalid opId values return invalid_event
                for bad_op in (123, "", "x" * 65, ["a"]):
                    await hub.handle_message(ann["id"], s_ann, json.dumps({
                        "type": "room.act", "roomId": r["id"], "baseSeq": 0, "opId": bad_op,
                        "ev": {"t": "dart", "seg": 20, "mult": 1},
                    }))
                    assert s_ann.sent[-1]["type"] == "room.err" and s_ann.sent[-1]["code"] == "invalid_event"

                # Valid opId + turnEnd handoff; retry same opId after turn ended returns cached room.ev (not not_your_turn)
                await hub.handle_message(ann["id"], s_ann, json.dumps({
                    "type": "room.act", "roomId": r["id"], "baseSeq": 0, "opId": "op-turn-end",
                    "ev": {"t": "next"}, "turnEnd": True,
                }))
                first_ack = s_ann.sent[-1]
                assert first_ack["type"] == "room.ev" and first_ack["seq"] == 1 and first_ack["turnSeat"] == 1
                s_ann.sent.clear()
                await hub.handle_message(ann["id"], s_ann, json.dumps({
                    "type": "room.act", "roomId": r["id"], "baseSeq": 0, "opId": "op-turn-end",
                    "ev": {"t": "next"}, "turnEnd": True,
                }))
                assert {**s_ann.sent[-1], "now": 0} == {**first_ack, "now": 0}
                assert store.room(r["id"])["seq"] == 1 and len(store.room(r["id"])["log"]) == 1

                # Fill 32 more opIds on Bob's turn to evict "op-turn-end"
                for i in range(32):
                    await hub.handle_message(bob["id"], s_bob, json.dumps({
                        "type": "room.act", "roomId": r["id"], "baseSeq": 1 + i, "opId": f"bob-{i}",
                        "ev": {"t": "dart", "seg": 20, "mult": 1},
                    }))
                assert store.room(r["id"])["seq"] == 33
                assert "op-turn-end" not in hub._op_cache[r["id"]]

                # Evicted opId from Bob with stale baseSeq falls back to room.resync
                s_bob.sent.clear()
                await hub.handle_message(bob["id"], s_bob, json.dumps({
                    "type": "room.act", "roomId": r["id"], "baseSeq": 1, "opId": "evicted-op",
                    "ev": {"t": "dart", "seg": 20, "mult": 1},
                }))
                assert s_bob.sent[-1]["type"] == "room.resync" and s_bob.sent[-1]["room"]["seq"] == 33

                # sinceSeq incremental replay + fresh room.state with updated seats
                await hub.socket_left(ann["id"], s_ann)
                assert store.room(r["id"])["seats"][0]["connected"] is False
                assert isinstance(store.room(r["id"])["seats"][0].get("graceUntil"), int)
                s_ann2 = Sock()
                await hub.handle_message(ann["id"], s_ann2, json.dumps({"type": "room.sub", "roomId": r["id"], "sinceSeq": 31}))
                assert [m["type"] for m in s_ann2.sent] == ["room.ev", "room.ev", "room.state"]
                assert [m["seq"] for m in s_ann2.sent[:2]] == [32, 33]
                assert s_ann2.sent[2]["room"]["seats"][0]["connected"] is True
                assert "graceUntil" not in s_ann2.sent[2]["room"]["seats"][0]

                # Stale/invalid sinceSeq sends only room.state
                s_ann3 = Sock()
                for bad_since in (999, "bad", 33):
                    s_ann3.sent.clear()
                    await hub.handle_message(ann["id"], s_ann3, json.dumps({"type": "room.sub", "roomId": r["id"], "sinceSeq": bad_since}))
                    assert [m["type"] for m in s_ann3.sent] == ["room.state"]

                # Retry opId after finished: True (status == confirming) still returns cached room.ev
                await hub.handle_message(bob["id"], s_bob, json.dumps({
                    "type": "room.act", "roomId": r["id"], "baseSeq": 33, "opId": "op-win",
                    "ev": {"t": "visit", "total": 40, "darts": 1}, "finished": True, "winnerSeat": 1,
                }))
                win_ack = s_bob.sent[-1]
                assert win_ack["type"] == "room.ev" and win_ack["status"] == "confirming"
                s_bob.sent.clear()
                await hub.handle_message(bob["id"], s_bob, json.dumps({
                    "type": "room.act", "roomId": r["id"], "baseSeq": 33, "opId": "op-win",
                    "ev": {"t": "visit", "total": 40, "darts": 1}, "finished": True, "winnerSeat": 1,
                }))
                assert {**s_bob.sent[-1], "now": 0} == {**win_ack, "now": 0}

                # _clear_room clears _op_cache
                hub._clear_room(r["id"])
                assert r["id"] not in hub._op_cache
            finally:
                await hub.close()

    asyncio.run(run())


def test_grace_confirm_and_dispute():
    async def run():
        with tempfile.TemporaryDirectory() as tmp:
            store = hoststore.Store(Path(tmp))
            relay = host.Relay()
            hub = rooms.RoomsHub(store, relay, grace_seconds=0.25, confirm_seconds=0.1)
            try:
                ann = store.create_account("g-1", "Ann", False)
                bob = store.create_account("g-2", "Bob", False)

                # 1. Mismatching room.confirm -> room.dispute + status=disputed + winnerSeat=None
                r1 = await hub.create_room(ann, "x01")
                await hub.join_room(bob, r1["code"])
                s_ann, s_bob = Sock(), Sock()
                await hub.handle_message(ann["id"], s_ann, json.dumps({"type": "room.sub", "roomId": r1["id"]}))
                await hub.handle_message(bob["id"], s_bob, json.dumps({"type": "room.sub", "roomId": r1["id"]}))
                await hub.start_room(ann["id"], r1["id"])
                await hub.handle_message(ann["id"], s_ann, json.dumps({
                    "type": "room.act", "roomId": r1["id"], "baseSeq": 0,
                    "ev": {"t": "visit", "total": 100, "darts": 3}, "finished": True, "winnerSeat": 0,
                }))
                assert store.room(r1["id"])["status"] == "confirming"
                s_ann.sent.clear()
                s_bob.sent.clear()
                await hub.handle_message(bob["id"], s_bob, json.dumps({
                    "type": "room.confirm", "roomId": r1["id"], "seq": 1, "winnerSeat": 1,
                }))
                assert s_ann.sent[0] == {"type": "room.dispute", "roomId": r1["id"], "seq": 1}
                assert s_bob.sent[0] == {"type": "room.dispute", "roomId": r1["id"], "seq": 1}
                r1_end = store.room(r1["id"])
                assert r1_end["status"] == "disputed" and r1_end["winnerSeat"] is None

                # 2. Confirm timeout finalizes when connected opponent stalls
                r2 = await hub.create_room(ann, "x01")
                await hub.join_room(bob, r2["code"])
                s_ann, s_bob = Sock(), Sock()
                await hub.handle_message(ann["id"], s_ann, json.dumps({"type": "room.sub", "roomId": r2["id"]}))
                await hub.handle_message(bob["id"], s_bob, json.dumps({"type": "room.sub", "roomId": r2["id"]}))
                await hub.start_room(ann["id"], r2["id"])
                await hub.handle_message(ann["id"], s_ann, json.dumps({
                    "type": "room.act", "roomId": r2["id"], "baseSeq": 0,
                    "ev": {"t": "visit", "total": 100, "darts": 3}, "finished": True, "winnerSeat": 0,
                }))
                assert store.room(r2["id"])["status"] == "confirming"
                await asyncio.sleep(0.18)
                assert store.room(r2["id"])["status"] == "finished"
                assert store.room(r2["id"])["winnerSeat"] == 0

                # 3. Opponent disconnected during confirming -> confirm timer defers to grace -> grace expiry finalizes
                r3 = await hub.create_room(ann, "x01")
                await hub.join_room(bob, r3["code"])
                s_ann, s_bob = Sock(), Sock()
                await hub.handle_message(ann["id"], s_ann, json.dumps({"type": "room.sub", "roomId": r3["id"]}))
                await hub.handle_message(bob["id"], s_bob, json.dumps({"type": "room.sub", "roomId": r3["id"]}))
                await hub.start_room(ann["id"], r3["id"])
                await hub.socket_left(bob["id"], s_bob)
                await hub.handle_message(ann["id"], s_ann, json.dumps({
                    "type": "room.act", "roomId": r3["id"], "baseSeq": 0,
                    "ev": {"t": "visit", "total": 100, "darts": 3}, "finished": True, "winnerSeat": 0,
                }))
                await asyncio.sleep(0.15)
                # Confirm timer (0.1s) fired and deferred to Bob's grace timer (0.25s)
                assert store.room(r3["id"])["status"] == "confirming"
                await asyncio.sleep(0.18)
                assert store.room(r3["id"])["status"] == "finished"

                # 4. Reconnecting into confirming after confirm timer deferred restarts confirm timer
                r4 = await hub.create_room(ann, "x01")
                await hub.join_room(bob, r4["code"])
                s_ann, s_bob = Sock(), Sock()
                await hub.handle_message(ann["id"], s_ann, json.dumps({"type": "room.sub", "roomId": r4["id"]}))
                await hub.handle_message(bob["id"], s_bob, json.dumps({"type": "room.sub", "roomId": r4["id"]}))
                await hub.start_room(ann["id"], r4["id"])
                await hub.socket_left(bob["id"], s_bob)
                await hub.handle_message(ann["id"], s_ann, json.dumps({
                    "type": "room.act", "roomId": r4["id"], "baseSeq": 0,
                    "ev": {"t": "visit", "total": 100, "darts": 3}, "finished": True, "winnerSeat": 0,
                }))
                await asyncio.sleep(0.15)
                assert store.room(r4["id"])["status"] == "confirming"
                assert r4["id"] not in hub._confirm_tasks
                # Bob reconnects before grace expires, cancels grace timer, restarts confirm timer
                s_bob2 = Sock()
                await hub.handle_message(bob["id"], s_bob2, json.dumps({"type": "room.sub", "roomId": r4["id"]}))
                assert r4["id"] in hub._confirm_tasks
                assert (r4["id"], bob["id"]) not in hub._grace_tasks
                # Bob stalls without sending room.confirm -> restarted confirm timer finalizes to finished
                await asyncio.sleep(0.18)
                assert store.room(r4["id"])["status"] == "finished"
            finally:
                await hub.close()

    asyncio.run(run())


async def test_ws_silence_timeout():
    with tempfile.TemporaryDirectory() as tmp:
        port = free_port()
        base = f"http://127.0.0.1:{port}"
        ws_url = f"ws://127.0.0.1:{port}/ws"
        app, stop = start_host(Path(tmp), port, ws_silence=0.3, room_grace=10.0)
        ann = httpx.Client(base_url=base, timeout=15)
        bob = httpx.Client(base_url=base, timeout=15)
        try:
            ann.post("/auth/google", json={"credential": "tok-ann"})
            bob.post("/auth/google", json={"credential": "tok-bob"})
            r = ann.post("/api/rooms", json={"gameId": "x01"}).json()
            bob.post("/api/rooms/join", json={"code": r["code"]})
            ann.post(f"/api/rooms/{r['id']}/start")
            ann_hdr = {"Cookie": f"ds_session={ann.cookies.get('ds_session')}"}
            bob_hdr = {"Cookie": f"ds_session={bob.cookies.get('ds_session')}"}
            async with websockets.connect(ws_url, additional_headers=ann_hdr) as ann_ws, \
                    websockets.connect(ws_url, additional_headers=bob_hdr) as bob_ws:
                assert (await recv_json(ann_ws))["type"] == "hello"
                assert (await recv_json(bob_ws))["type"] == "hello"
                await ann_ws.send(json.dumps({"type": "room.sub", "roomId": r["id"]}))
                assert (await recv_json(ann_ws))["type"] == "room.state"
                await bob_ws.send(json.dumps({"type": "room.sub", "roomId": r["id"]}))
                assert (await recv_json(ann_ws))["type"] == "room.state"
                assert (await recv_json(bob_ws))["type"] == "room.state"
                # Keep Ann alive with pings while Bob goes silent
                for _ in range(3):
                    await asyncio.sleep(0.15)
                    await ann_ws.send(json.dumps({"type": "ping"}))
                # Ann should receive room.state showing Bob disconnected with graceUntil stamped
                saw_disc = False
                for _ in range(10):
                    msg = await recv_json(ann_ws, timeout=2)
                    if msg.get("type") == "room.state" and msg["room"]["seats"][1]["connected"] is False:
                        assert isinstance(msg["room"]["seats"][1].get("graceUntil"), int)
                        saw_disc = True
                        break
                assert saw_disc, "expected Bob silence disconnect broadcast"
        finally:
            ann.close()
            bob.close()
            stop()


def test_pending_rooms_and_ack():
    with tempfile.TemporaryDirectory() as tmp:
        app = host.create(Path(tmp), {"google_client_id": "client-123", "dev": True}, check_google=check)
        ann, bob, cat, nobody = TestClient(app), TestClient(app), TestClient(app), TestClient(app)
        acc_ann = ann.post("/auth/google", json={"credential": "tok-ann"}).json()["account"]
        acc_bob = bob.post("/auth/google", json={"credential": "tok-bob"}).json()["account"]
        cat.post("/auth/google", json={"credential": "tok-cat"})

        # Auth checks
        assert nobody.get("/api/rooms/pending").status_code == 401
        assert nobody.post("/api/rooms/0123456789abcdef/ack").status_code == 401

        store = app.state.store
        seat0 = {"seat": 0, "controllerAccountId": acc_ann["id"], "displayName": "Ann",
                 "isGuest": False, "inputMode": "manual", "ready": True, "connected": True}
        seat1 = {"seat": 1, "controllerAccountId": acc_bob["id"], "displayName": "Bob",
                 "isGuest": False, "inputMode": "manual", "ready": True, "connected": True}
        ev = [{"t": "dart", "seg": 20, "mult": 3}]

        # 1. Finished room with log -> included for both Ann and Bob
        r_fin = store.create_room(acc_ann["id"], "x01", {"start": 501}, [seat0, seat1])
        r_fin = store.update_room(r_fin["id"], status="finished", code=None, log=ev, seq=1, winner_seat=0)

        # 2. Active room -> excluded; ack returns 409
        r_act = store.create_room(acc_ann["id"], "x01", {"start": 501}, [seat0, seat1])
        store.update_room(r_act["id"], status="playing", log=ev, seq=1)

        # 3. Disputed room -> excluded
        r_disp = store.create_room(acc_ann["id"], "x01", {"start": 501}, [seat0, seat1])
        store.update_room(r_disp["id"], status="disputed", code=None, log=ev, seq=1, winner_seat=None)

        # 4. Empty-log abandoned room -> excluded
        r_empty = store.create_room(acc_ann["id"], "x01", {"start": 501}, [seat0, seat1])
        store.update_room(r_empty["id"], status="abandoned", code=None, log=[], seq=0)

        # 5. Expired (>7d) finished room -> excluded
        r_old = store.create_room(acc_ann["id"], "x01", {"start": 501}, [seat0, seat1])
        store.update_room(r_old["id"], status="finished", code=None, log=ev, seq=1,
                          updated=r_fin["updated"] - hoststore.ROOM_RETENTION_MS - 10_000)

        assert [r["id"] for r in ann.get("/api/rooms/pending").json()["rooms"]] == [r_fin["id"]]
        assert [r["id"] for r in bob.get("/api/rooms/pending").json()["rooms"]] == [r_fin["id"]]
        assert cat.get("/api/rooms/pending").json()["rooms"] == []

        # Ack errors: 404 missing, 403 non-member, 403 CSRF, 409 active
        assert ann.post("/api/rooms/0123456789abcdef/ack").status_code == 404
        assert cat.post(f"/api/rooms/{r_fin['id']}/ack").status_code == 403
        assert ann.post(f"/api/rooms/{r_fin['id']}/ack", headers={"Origin": "https://evil.example"}).status_code == 403
        assert ann.post(f"/api/rooms/{r_act['id']}/ack").status_code == 409

        # Ack succeeds, preserves updated, is idempotent, and leaves Bob pending
        orig_updated = r_fin["updated"]
        ack1 = ann.post(f"/api/rooms/{r_fin['id']}/ack")
        assert ack1.status_code == 200 and ack1.json()["ok"] is True
        assert ack1.json()["room"]["updated"] == orig_updated
        assert acc_ann["id"] in ack1.json()["room"]["syncedAccounts"]
        ack2 = ann.post(f"/api/rooms/{r_fin['id']}/ack")
        assert ack2.status_code == 200 and ack2.json()["room"]["syncedAccounts"].count(acc_ann["id"]) == 1

        assert ann.get("/api/rooms/pending").json()["rooms"] == []
        assert [r["id"] for r in bob.get("/api/rooms/pending").json()["rooms"]] == [r_fin["id"]]


def test_phase1_visithold_undo_and_edit():
    async def run():
        with tempfile.TemporaryDirectory() as tmp:
            store = hoststore.Store(Path(tmp))
            relay = host.Relay()
            hub = rooms.RoomsHub(store, relay, ws_rate=100, grace_seconds=0.5, confirm_seconds=0.5)
            try:
                ann = store.create_account("g-1", "Ann", False)
                bob = store.create_account("g-2", "Bob", False)
                r = await hub.create_room(ann, "x01")
                await hub.join_room(bob, r["code"])
                s_ann, s_bob = Sock(), Sock()
                await hub.handle_message(ann["id"], s_ann, json.dumps({"type": "room.sub", "roomId": r["id"]}))
                await hub.handle_message(bob["id"], s_bob, json.dumps({"type": "room.sub", "roomId": r["id"]}))
                await hub.start_room(ann["id"], r["id"])

                # Undo before throwing any dart in this visit -> cannot_undo
                await hub.handle_message(ann["id"], s_ann, json.dumps({
                    "type": "room.undo", "roomId": r["id"], "baseSeq": 0, "opId": "u0",
                }))
                assert s_ann.sent[-1]["type"] == "room.err" and s_ann.sent[-1]["code"] == "cannot_undo"

                # Dart 1 & 2 (no turnEnd)
                await hub.handle_message(ann["id"], s_ann, json.dumps({
                    "type": "room.act", "roomId": r["id"], "baseSeq": 0, "opId": "a1",
                    "ev": {"t": "dart", "seg": 20, "mult": 3},
                }))
                assert s_ann.sent[-1]["visitStart"] == 0 and s_ann.sent[-1]["holdUntil"] is None
                await hub.handle_message(ann["id"], s_ann, json.dumps({
                    "type": "room.act", "roomId": r["id"], "baseSeq": 1, "opId": "a2",
                    "ev": {"t": "dart", "seg": 20, "mult": 1},
                }))

                # Mid-visit edit turning Dart 2 into a Bust -> enters hold
                await hub.handle_message(ann["id"], s_ann, json.dumps({
                    "type": "room.edit", "roomId": r["id"], "baseSeq": 2, "opId": "e1",
                    "index": 1, "ev": {"t": "dart", "seg": 19, "mult": 3},
                    "turnEnd": True, "nextSeat": 1, "holdMs": 400,
                }))
                st_edit = s_ann.sent[-1]
                assert st_edit["type"] == "room.state" and st_edit["room"]["seq"] == 3
                assert st_edit["room"]["turnSeat"] == 0 and isinstance(st_edit["room"]["holdUntil"], int)
                assert st_edit["room"]["log"][1] == {"t": "dart", "seg": 19, "mult": 3}

                # opId dedupe on room.edit returns cached room.state
                s_ann.sent.clear()
                await hub.handle_message(ann["id"], s_ann, json.dumps({
                    "type": "room.edit", "roomId": r["id"], "baseSeq": 2, "opId": "e1",
                    "index": 1, "ev": {"t": "dart", "seg": 19, "mult": 3},
                }))
                assert {**s_ann.sent[-1], "now": 0} == {**st_edit, "now": 0}

                # During visithold: opponent room.act -> not_your_turn; thrower room.act -> visit_holding
                await hub.handle_message(bob["id"], s_bob, json.dumps({
                    "type": "room.act", "roomId": r["id"], "baseSeq": 3,
                    "ev": {"t": "dart", "seg": 20, "mult": 1},
                }))
                assert s_bob.sent[-1]["type"] == "room.err" and s_bob.sent[-1]["code"] == "not_your_turn"
                await hub.handle_message(ann["id"], s_ann, json.dumps({
                    "type": "room.act", "roomId": r["id"], "baseSeq": 3,
                    "ev": {"t": "dart", "seg": 20, "mult": 1},
                }))
                assert s_ann.sent[-1]["type"] == "room.err" and s_ann.sent[-1]["code"] == "visit_holding"

                # Editing Bust back into non-bust (turnEnd=False) cancels hold so Ann can throw Dart 3
                await hub.handle_message(ann["id"], s_ann, json.dumps({
                    "type": "room.edit", "roomId": r["id"], "baseSeq": 3, "opId": "e2",
                    "index": 1, "ev": {"t": "dart", "seg": 20, "mult": 1},
                    "turnEnd": False,
                }))
                assert s_ann.sent[-1]["room"]["holdUntil"] is None and s_ann.sent[-1]["room"]["seq"] == 4

                # Undo Dart 1 (index=0) specifically -> removes Dart 1 (T20), leaving Dart 2 (S20) intact
                await hub.handle_message(ann["id"], s_ann, json.dumps({
                    "type": "room.undo", "roomId": r["id"], "baseSeq": 4, "opId": "u-bad", "index": 99,
                }))
                assert s_ann.sent[-1]["type"] == "room.err" and s_ann.sent[-1]["code"] == "invalid_index"
                await hub.handle_message(ann["id"], s_ann, json.dumps({
                    "type": "room.undo", "roomId": r["id"], "baseSeq": 4, "opId": "u1", "index": 0,
                }))
                st_undo = s_ann.sent[-1]
                assert st_undo["type"] == "room.state" and st_undo["room"]["seq"] == 5
                assert st_undo["room"]["log"] == [{"t": "dart", "seg": 20, "mult": 1}]

                # opId dedupe on room.undo returns cached room.state
                s_ann.sent.clear()
                await hub.handle_message(ann["id"], s_ann, json.dumps({
                    "type": "room.undo", "roomId": r["id"], "baseSeq": 4, "opId": "u1", "index": 0,
                }))
                assert {**s_ann.sent[-1], "now": 0} == {**st_undo, "now": 0}

                # Finish visit with holdMs=120 -> auto-commits handoff after timer expires
                await hub.handle_message(ann["id"], s_ann, json.dumps({
                    "type": "room.act", "roomId": r["id"], "baseSeq": 5, "opId": "a3",
                    "ev": {"t": "dart", "seg": 20, "mult": 1}, "turnEnd": True, "nextSeat": 1, "holdMs": 120,
                }))
                ev_hold = s_ann.sent[-1]
                assert ev_hold["type"] == "room.ev" and ev_hold["turnSeat"] == 0 and isinstance(ev_hold["holdUntil"], int)
                await asyncio.sleep(0.2)
                assert s_ann.sent[-1]["type"] == "room.state"
                assert s_ann.sent[-1]["room"]["turnSeat"] == 1
                assert s_ann.sent[-1]["room"]["holdUntil"] is None
                assert s_ann.sent[-1]["room"]["visitStart"] == 2
                assert s_ann.sent[-1]["room"]["prevVisit"] == {"seat": 0, "start": 0, "end": 2}

                # Bob cannot undo past visitStart
                await hub.handle_message(bob["id"], s_bob, json.dumps({
                    "type": "room.undo", "roomId": r["id"], "baseSeq": 6, "opId": "ub0",
                }))
                assert s_bob.sent[-1]["type"] == "room.err" and s_bob.sent[-1]["code"] == "cannot_undo"

                # Bob finishes visit with holdMs=5000 and commits early via room.handoff
                await hub.handle_message(bob["id"], s_bob, json.dumps({
                    "type": "room.act", "roomId": r["id"], "baseSeq": 6, "opId": "b1",
                    "ev": {"t": "visit", "total": 60, "darts": 3}, "turnEnd": True, "nextSeat": 0, "holdMs": 5000,
                }))
                assert s_bob.sent[-1]["turnSeat"] == 1 and isinstance(s_bob.sent[-1]["holdUntil"], int)
                await hub.handle_message(bob["id"], s_bob, json.dumps({"type": "room.handoff", "roomId": r["id"]}))
                assert s_bob.sent[-1]["type"] == "room.state" and s_bob.sent[-1]["room"]["turnSeat"] == 0
                assert s_bob.sent[-1]["room"]["holdUntil"] is None
                assert s_bob.sent[-1]["room"]["prevVisit"] == {"seat": 1, "start": 2, "end": 3}

                # Non-held handoff (holdMs=0) carries updated visitStart & prevVisit in room.ev
                await hub.handle_message(ann["id"], s_ann, json.dumps({
                    "type": "room.act", "roomId": r["id"], "baseSeq": 7, "opId": "a4",
                    "ev": {"t": "visit", "total": 100, "darts": 3}, "turnEnd": True, "nextSeat": 1, "holdMs": 0,
                }))
                ev_nohold = s_ann.sent[-1]
                assert ev_nohold["type"] == "room.ev" and ev_nohold["turnSeat"] == 1
                assert ev_nohold["holdUntil"] is None
                assert ev_nohold["visitStart"] == 4
                assert ev_nohold["prevVisit"] == {"seat": 0, "start": 3, "end": 4}
            finally:
                await hub.close()

    asyncio.run(run())


def test_phase2_and_phase3_correction_protocol():
    async def run():
        with tempfile.TemporaryDirectory() as tmp:
            store = hoststore.Store(Path(tmp))
            relay = host.Relay()
            hub = rooms.RoomsHub(store, relay, ws_rate=100, grace_seconds=0.5, confirm_seconds=0.5, correct_seconds=0.15)
            try:
                ann = store.create_account("g-1", "Ann", False)
                bob = store.create_account("g-2", "Bob", False)
                r = await hub.create_room(ann, "x01")
                await hub.join_room(bob, r["code"])
                s_ann, s_bob = Sock(), Sock()
                await hub.handle_message(ann["id"], s_ann, json.dumps({"type": "room.sub", "roomId": r["id"]}))
                await hub.handle_message(bob["id"], s_bob, json.dumps({"type": "room.sub", "roomId": r["id"]}))
                await hub.start_room(ann["id"], r["id"])

                # Ann throws 3 darts with holdMs=0 -> turn flips to Bob, prevVisit = {seat: 0, start: 0, end: 3}
                for i in range(3):
                    await hub.handle_message(ann["id"], s_ann, json.dumps({
                        "type": "room.act", "roomId": r["id"], "baseSeq": i,
                        "ev": {"t": "dart", "seg": 20, "mult": 1}, "turnEnd": i == 2, "nextSeat": 1 if i == 2 else 0,
                    }))

                # 1. Pre-Dart-1 correction request pauses Bob's input, rejects self-accept, rejects on accept=False
                await hub.handle_message(ann["id"], s_ann, json.dumps({
                    "type": "room.correct.req", "roomId": r["id"], "reqId": "req-1",
                    "index": 2, "ev": {"t": "dart", "seg": 20, "mult": 3},
                }))
                assert s_bob.sent[-1]["type"] == "room.correct.req" and s_bob.sent[-1]["reqId"] == "req-1"
                # (half a character in the id can't be sent on: refused, and nothing is pending because of it)
                await hub.handle_message(ann["id"], s_ann, json.dumps({
                    "type": "room.correct.req", "roomId": r["id"], "reqId": "\ud800", "index": 2, "ev": {"t": "dart", "seg": 20, "mult": 3},
                }))
                assert s_ann.sent[-1]["type"] == "room.err" and s_ann.sent[-1]["code"] == "invalid_event"
                assert s_bob.sent[-1]["oldEv"] == {"t": "dart", "seg": 20, "mult": 1}

                # Bob cannot act while correction is pending
                await hub.handle_message(bob["id"], s_bob, json.dumps({
                    "type": "room.act", "roomId": r["id"], "baseSeq": 3,
                    "ev": {"t": "dart", "seg": 19, "mult": 1},
                }))
                assert s_bob.sent[-1]["type"] == "room.err" and s_bob.sent[-1]["code"] == "correction_pending"

                # Requester Ann cannot self-accept
                await hub.handle_message(ann["id"], s_ann, json.dumps({
                    "type": "room.correct.res", "roomId": r["id"], "reqId": "req-1", "accept": True,
                }))
                assert s_ann.sent[-1]["type"] == "room.err" and s_ann.sent[-1]["code"] == "forbidden"

                # Bob rejects
                await hub.handle_message(bob["id"], s_bob, json.dumps({
                    "type": "room.correct.res", "roomId": r["id"], "reqId": "req-1", "accept": False,
                }))
                assert s_ann.sent[-1] == {"type": "room.correct.res", "roomId": r["id"], "reqId": "req-1", "accepted": False}
                assert store.room(r["id"])["log"][2] == {"t": "dart", "seg": 20, "mult": 1}

                # 2. Timeout auto-rejects
                await hub.handle_message(ann["id"], s_ann, json.dumps({
                    "type": "room.correct.req", "roomId": r["id"], "reqId": "req-timeout",
                    "index": 2, "ev": {"t": "dart", "seg": 20, "mult": 3},
                }))
                await asyncio.sleep(0.22)
                assert s_ann.sent[-1] == {
                    "type": "room.correct.res", "roomId": r["id"], "reqId": "req-timeout",
                    "accepted": False, "reason": "timeout",
                }

                # 3. Accept replacement mutates log and increments seq
                await hub.handle_message(ann["id"], s_ann, json.dumps({
                    "type": "room.correct.req", "roomId": r["id"], "reqId": "req-2",
                    "index": 2, "ev": {"t": "dart", "seg": 20, "mult": 3},
                }))
                await hub.handle_message(bob["id"], s_bob, json.dumps({
                    "type": "room.correct.res", "roomId": r["id"], "reqId": "req-2", "accept": True,
                }))
                assert s_ann.sent[-2]["type"] == "room.correct.res" and s_ann.sent[-2]["accepted"] is True
                assert s_ann.sent[-1]["type"] == "room.state" and s_ann.sent[-1]["room"]["seq"] == 4
                assert s_ann.sent[-1]["room"]["log"][2] == {"t": "dart", "seg": 20, "mult": 3}

                # 4. Accept ev=None reverts turnSeat to Ann and resets visitStart=0, prevVisit=None
                await hub.handle_message(ann["id"], s_ann, json.dumps({
                    "type": "room.correct.req", "roomId": r["id"], "reqId": "req-del",
                    "index": 2, "ev": None,
                }))
                await hub.handle_message(bob["id"], s_bob, json.dumps({
                    "type": "room.correct.res", "roomId": r["id"], "reqId": "req-del", "accept": True,
                }))
                st_rev = s_ann.sent[-1]["room"]
                assert st_rev["turnSeat"] == 0 and st_rev["visitStart"] == 0 and st_rev["prevVisit"] is None
                assert len(st_rev["log"]) == 2 and st_rev["seq"] == 5

                # Ann throws Dart 3 -> hands off to Bob -> Bob throws Dart 1 -> Phase 3 Dart-1 Lock!
                await hub.handle_message(ann["id"], s_ann, json.dumps({
                    "type": "room.act", "roomId": r["id"], "baseSeq": 5,
                    "ev": {"t": "dart", "seg": 20, "mult": 1}, "turnEnd": True, "nextSeat": 1,
                }))
                await hub.handle_message(bob["id"], s_bob, json.dumps({
                    "type": "room.act", "roomId": r["id"], "baseSeq": 6,
                    "ev": {"t": "dart", "seg": 19, "mult": 1},
                }))
                await hub.handle_message(ann["id"], s_ann, json.dumps({
                    "type": "room.correct.req", "roomId": r["id"], "reqId": "req-locked",
                    "index": 2, "ev": {"t": "dart", "seg": 20, "mult": 3},
                }))
                assert s_ann.sent[-1]["type"] == "room.err" and s_ann.sent[-1]["code"] == "locked_opponent_throwing"

                # 5. Correction with finished=True transitions to confirming
                await hub.handle_message(bob["id"], s_bob, json.dumps({
                    "type": "room.act", "roomId": r["id"], "baseSeq": 7,
                    "ev": {"t": "next"}, "turnEnd": True, "nextSeat": 0,
                }))
                await hub.handle_message(bob["id"], s_bob, json.dumps({
                    "type": "room.correct.req", "roomId": r["id"], "reqId": "req-win",
                    "index": 3, "ev": {"t": "dart", "seg": 20, "mult": 2},
                    "finished": True, "winnerSeat": 1,
                }))
                await hub.handle_message(ann["id"], s_ann, json.dumps({
                    "type": "room.correct.res", "roomId": r["id"], "reqId": "req-win", "accept": True,
                }))
                assert s_bob.sent[-1]["type"] == "room.state"
                assert s_bob.sent[-1]["room"]["status"] == "confirming"
                assert s_bob.sent[-1]["room"]["winnerSeat"] == 1
            finally:
                await hub.close()

    asyncio.run(run())


def test_input_badge_reverification_and_reactions():
    async def run():
        with tempfile.TemporaryDirectory() as tmp:
            store = hoststore.Store(Path(tmp))
            relay = host.Relay()
            hub = rooms.RoomsHub(store, relay, react_cooldown=0.25)
            try:
                ann = store.create_account("g-1", "Ann", False)
                bob = store.create_account("g-2", "Bob", False)
                relay._cameras[ann["id"]] = 2
                r = await hub.create_room(ann, "x01", input_mode="multi-cam")
                assert r["seats"][0]["inputMode"] == "multi-cam"
                await hub.join_room(bob, r["code"], input_mode="manual")
                s_ann, s_bob = Sock(), Sock()
                await hub.handle_message(ann["id"], s_ann, json.dumps({"type": "room.sub", "roomId": r["id"]}))
                await hub.handle_message(bob["id"], s_bob, json.dumps({"type": "room.sub", "roomId": r["id"]}))

                # Lobby room.input: Bob claims multi-cam without cameras -> downgraded to manual; phone-beta accepted
                await hub.handle_message(bob["id"], s_bob, json.dumps({"type": "room.input", "roomId": r["id"], "inputMode": "multi-cam"}))
                assert s_bob.sent[-1]["room"]["seats"][1]["inputMode"] == "manual"
                await hub.handle_message(bob["id"], s_bob, json.dumps({"type": "room.input", "roomId": r["id"], "inputMode": "phone-beta"}))
                assert s_bob.sent[-1]["room"]["seats"][1]["inputMode"] == "phone-beta"

                # Ann's cameras disconnect before start_room -> re-verified to manual on start_room
                relay._cameras[ann["id"]] = 0
                started = await hub.start_room(ann["id"], r["id"])
                assert started["seats"][0]["inputMode"] == "manual"
                assert started["seats"][1]["inputMode"] == "phone-beta"

                # Reactions: invalid code rejected
                await hub.handle_message(ann["id"], s_ann, json.dumps({"type": "room.react", "roomId": r["id"], "code": "boom"}))
                assert s_ann.sent[-1]["type"] == "room.err" and s_ann.sent[-1]["code"] == "invalid_reaction"

                # Valid reaction broadcast to all with fromSeat
                await hub.handle_message(ann["id"], s_ann, json.dumps({"type": "room.react", "roomId": r["id"], "code": "180"}))
                assert s_ann.sent[-1] == {"type": "room.react", "roomId": r["id"], "fromSeat": 0, "code": "180"}
                assert s_bob.sent[-1] == {"type": "room.react", "roomId": r["id"], "fromSeat": 0, "code": "180"}

                # Immediate second reaction rate-limited; succeeds after cooldown
                await hub.handle_message(ann["id"], s_ann, json.dumps({"type": "room.react", "roomId": r["id"], "code": "nice"}))
                assert s_ann.sent[-1]["type"] == "room.err" and s_ann.sent[-1]["code"] == "rate_limited"
                await asyncio.sleep(0.28)
                await hub.handle_message(ann["id"], s_ann, json.dumps({"type": "room.react", "roomId": r["id"], "code": "gg"}))
                assert s_bob.sent[-1] == {"type": "room.react", "roomId": r["id"], "fromSeat": 0, "code": "gg"}
            finally:
                await hub.close()

    asyncio.run(run())


def test_football_seats():
    with tempfile.TemporaryDirectory() as tmp:
        app = host.create(Path(tmp), {"google_client_id": "client-123", "dev": True}, check_google=check)
        ann, bob, cat = TestClient(app), TestClient(app), TestClient(app)
        for client, token in ((ann, "tok-ann"), (bob, "tok-bob"), (cat, "tok-cat")):
            assert client.post("/auth/google", json={"credential": token}).status_code == 200
        room = ann.post("/api/rooms", json={"gameId": "football-soccer"}).json()["room"]
        assert bob.post("/api/rooms/join", json={"code": room["code"]}).status_code == 200
        assert cat.post("/api/rooms/join", json={"code": room["code"]}).status_code == 409
        assert ann.post(f"/api/rooms/{room['id']}/seats",
                        json={"action": "add_local", "displayName": "Third"}).status_code == 409


def test_multi_seat_local_guests_and_authority():
    with tempfile.TemporaryDirectory() as tmp:
        app = host.create(Path(tmp), {"google_client_id": "client-123", "dev": True}, check_google=check)
        ann, bob, cat = TestClient(app), TestClient(app), TestClient(app)
        acc_ann = ann.post("/auth/google", json={"credential": "tok-ann"}).json()["account"]
        acc_bob = bob.post("/auth/google", json={"credential": "tok-bob"}).json()["account"]
        cat.post("/auth/google", json={"credential": "tok-cat"})

        # Create a Zombies room (max 4 seats) with realtime pace -> normalized to turn
        res = ann.post("/api/rooms", json={"gameId": "zombies", "opts": {"pace": "realtime", "diff": "normal"}})
        assert res.status_code == 200
        room = res.json()["room"]
        assert room["opts"]["pace"] == "turn" and room["opts"]["rules"] == 1
        rid, code = room["id"], room["code"]

        # Blank/invalid guest name rejected (400)
        assert ann.post(f"/api/rooms/{rid}/seats", json={"action": "add_local", "displayName": "   "}).status_code == 400
        assert ann.post(f"/api/rooms/{rid}/seats", json={"action": "unknown"}).status_code == 400

        # Non-member rejected (403)
        assert cat.post(f"/api/rooms/{rid}/seats", json={"action": "add_local", "displayName": "Guest"}).status_code == 403

        # Ann adds local guest -> 2 seats owned by Ann
        r1 = ann.post(f"/api/rooms/{rid}/seats", json={"action": "add_local", "displayName": "Ann Guest"})
        assert r1.status_code == 200
        assert len(r1.json()["room"]["seats"]) == 2
        assert r1.json()["room"]["seats"][1]["isGuest"] is True
        assert r1.json()["room"]["seats"][1]["controllerAccountId"] == acc_ann["id"]

        # Bob joins (seat 2) and adds local guest (seat 3) -> 4 seats (2v2)
        assert bob.post("/api/rooms/join", json={"code": code}).status_code == 200
        r2 = bob.post(f"/api/rooms/{rid}/seats", json={"action": "add_local", "displayName": "Bob Guest"})
        assert r2.status_code == 200
        assert len(r2.json()["room"]["seats"]) == 4

        # Exceeding Zombies 4-seat cap rejected via both add_local and join_room (409)
        assert ann.post(f"/api/rooms/{rid}/seats", json={"action": "add_local", "displayName": "Fifth"}).status_code == 409
        assert cat.post("/api/rooms/join", json={"code": code}).status_code == 409

        # Removing primary seat (403) and removing another controller's guest (403)
        assert ann.post(f"/api/rooms/{rid}/seats", json={"action": "remove_local", "seat": 0}).status_code == 403
        assert ann.post(f"/api/rooms/{rid}/seats", json={"action": "remove_local", "seat": 3}).status_code == 403

        # Remove by explicit index, then re-add, then remove default last guest
        rm1 = bob.post(f"/api/rooms/{rid}/seats", json={"action": "remove_local", "seat": 3})
        assert rm1.status_code == 200 and len(rm1.json()["room"]["seats"]) == 3
        assert bob.post(f"/api/rooms/{rid}/seats", json={"action": "add_local", "displayName": "Bob Guest 2"}).status_code == 200
        rm2 = bob.post(f"/api/rooms/{rid}/seats", json={"action": "remove_local"})
        assert rm2.status_code == 200 and len(rm2.json()["room"]["seats"]) == 3
        assert bob.post(f"/api/rooms/{rid}/seats", json={"action": "remove_local"}).status_code == 409
        assert bob.post(f"/api/rooms/{rid}/seats", json={"action": "add_local", "displayName": "Bob Guest"}).status_code == 200

        # Start 2v2 match; seat changes after start rejected (409)
        started = ann.post(f"/api/rooms/{rid}/start")
        assert started.status_code == 200
        assert isinstance(started.json()["room"]["opts"]["seed"], int)
        assert ann.post(f"/api/rooms/{rid}/seats", json={"action": "add_local", "displayName": "Late"}).status_code == 409

        # Verify controllerAccountId authority across all 4 seats & same-board correction guard
        async def ws_checks():
            hub = app.state.rooms
            s_ann, s_bob = Sock(), Sock()
            await hub.handle_message(acc_ann["id"], s_ann, json.dumps({"type": "room.sub", "roomId": rid}))
            await hub.handle_message(acc_bob["id"], s_bob, json.dumps({"type": "room.sub", "roomId": rid}))

            # Seat 0 (Ann) -> advances to Seat 1 (Ann Guest, same board)
            await hub.handle_message(acc_ann["id"], s_ann, json.dumps({
                "type": "room.act", "roomId": rid, "baseSeq": 0, "opId": "s0",
                "ev": {"t": "dart", "seg": 20, "mult": 1}, "turnEnd": True, "nextSeat": 1,
            }))
            assert s_ann.sent[-1]["type"] == "room.ev" and s_ann.sent[-1]["turnSeat"] == 1

            # Same-board correction guard: Ann controls both seat 0 and seat 1 -> rejected immediately (forbidden)
            await hub.handle_message(acc_ann["id"], s_ann, json.dumps({
                "type": "room.correct.req", "roomId": rid, "reqId": "same-board",
                "index": 0, "ev": {"t": "dart", "seg": 20, "mult": 3},
            }))
            assert s_ann.sent[-1]["type"] == "room.err" and s_ann.sent[-1]["code"] == "forbidden"

            # Bob cannot throw on Seat 1 (Ann Guest)
            await hub.handle_message(acc_bob["id"], s_bob, json.dumps({
                "type": "room.act", "roomId": rid, "baseSeq": 1, "opId": "b-wrong",
                "ev": {"t": "dart", "seg": 20, "mult": 1},
            }))
            assert s_bob.sent[-1]["type"] == "room.err" and s_bob.sent[-1]["code"] == "not_your_turn"

            # Ann throws on Seat 1 (Ann Guest) -> advances to Seat 2 (Bob)
            await hub.handle_message(acc_ann["id"], s_ann, json.dumps({
                "type": "room.act", "roomId": rid, "baseSeq": 1, "opId": "s1",
                "ev": {"t": "dart", "seg": 19, "mult": 1}, "turnEnd": True, "nextSeat": 2,
            }))
            assert s_bob.sent[-1]["type"] == "room.ev" and s_bob.sent[-1]["turnSeat"] == 2

            # Bob throws on Seat 2 (Bob) -> Seat 3 (Bob Guest) -> Seat 0 (Ann)
            await hub.handle_message(acc_bob["id"], s_bob, json.dumps({
                "type": "room.act", "roomId": rid, "baseSeq": 2, "opId": "s2",
                "ev": {"t": "dart", "seg": 18, "mult": 1}, "turnEnd": True, "nextSeat": 3,
            }))
            assert s_bob.sent[-1]["turnSeat"] == 3
            await hub.handle_message(acc_bob["id"], s_bob, json.dumps({
                "type": "room.act", "roomId": rid, "baseSeq": 3, "opId": "s3",
                "ev": {"t": "dart", "seg": 17, "mult": 1}, "turnEnd": True, "nextSeat": 0,
            }))
            assert s_ann.sent[-1]["turnSeat"] == 0
            await hub.close()

        asyncio.run(ws_checks())


def test_room_from_before_options_were_checked():
    """A room already in the database with markup in its options never passes it on: not on joining, starting or a rematch."""
    async def run():
        with tempfile.TemporaryDirectory() as tmp:
            store = hoststore.Store(Path(tmp))
            hub = rooms.RoomsHub(store, host.Relay(), ws_rate=100, grace_seconds=0.5, confirm_seconds=0.5)
            try:
                ann, bob = store.create_account("g-1", "Ann", False), store.create_account("g-2", "Bob", False)
                r = await hub.create_room(ann, "x01", opts={"start": 501, "out": "double"})
                bad = {"start": "<img src=x onerror=a()>", "out": "double", "<b>": 1, "career": {"proCountry": "<b>"}}
                with store.connect() as c:
                    c.execute("UPDATE online_matches SET opts_json = ? WHERE id = ?", (json.dumps(bad), r["id"]))
                await hub.join_room(bob, r["code"])
                assert store.room(r["id"])["opts"] == {"out": "double"}
                started = await hub.start_room(ann["id"], r["id"])
                assert set(started["opts"]) == {"out", "seed"}, started["opts"]
                with store.connect() as c:  # (as if it had been started before too)
                    c.execute("UPDATE online_matches SET opts_json = ?, status = 'finished' WHERE id = ?", (json.dumps(bad), r["id"]))
                s_ann, s_bob = Sock(), Sock()
                for who, s in ((ann, s_ann), (bob, s_bob)):
                    await hub.handle_message(who["id"], s, json.dumps({"type": "room.sub", "roomId": r["id"]}))
                for who, s in ((ann, s_ann), (bob, s_bob)):
                    await hub.handle_message(who["id"], s, json.dumps({"type": "room.rematch", "roomId": r["id"], "accept": True}))
                new = s_bob.sent[-1]["newRoom"]
                assert new["id"] != r["id"] and set(new["opts"]) == {"out", "seed"}, new["opts"]
                assert "<" not in json.dumps([s_ann.sent, s_bob.sent])
                # the site's own marks on a tournament's room stay, of plain values too
                mark = {"kind": "tournament", "ref": "ab12", "slot": 0, "round": 1, "rounds": 2}
                closed = {"by": "award", "winner": "Ann of the Oche"}
                assert hoststore.plain_opts({**bad, "fixture": {**mark, "x": "<b>"}, "closed": {**closed, "by2": "<b>"}}) \
                    == {"out": "double", "fixture": mark, "closed": closed}
                assert hoststore.plain_opts({"fixture": "<b>", "closed": ["<b>"]}) == {}
            finally:
                await hub.close()
    asyncio.run(run())


def test_seeded_zombies_and_rematch_handoff():
    async def run():
        with tempfile.TemporaryDirectory() as tmp:
            store = hoststore.Store(Path(tmp))
            relay = host.Relay()
            hub = rooms.RoomsHub(store, relay, ws_rate=100, grace_seconds=0.5, confirm_seconds=0.5)
            try:
                ann = store.create_account("g-1", "Ann", False)
                bob = store.create_account("g-2", "Bob", False)
                r = await hub.create_room(ann, "zombies", opts={"pace": "realtime", "diff": "casual"})
                assert r["opts"]["pace"] == "turn" and r["opts"]["rules"] == 1
                await hub.join_room(bob, r["code"])
                s_ann, s_bob = Sock(), Sock()
                await hub.handle_message(ann["id"], s_ann, json.dumps({"type": "room.sub", "roomId": r["id"]}))
                await hub.handle_message(bob["id"], s_bob, json.dumps({"type": "room.sub", "roomId": r["id"]}))
                started = await hub.start_room(ann["id"], r["id"])
                orig_seed = started["opts"]["seed"]
                assert isinstance(orig_seed, int) and started["opts"]["pace"] == "turn" and started["opts"]["rules"] == 1

                # Rematch rejected while room is still playing
                await hub.handle_message(ann["id"], s_ann, json.dumps({"type": "room.rematch", "roomId": r["id"], "accept": True}))
                assert s_ann.sent[-1]["type"] == "room.err" and s_ann.sent[-1]["code"] == "not_finished"

                # Play winning dart & confirm -> finished
                await hub.handle_message(ann["id"], s_ann, json.dumps({
                    "type": "room.act", "roomId": r["id"], "baseSeq": 0, "opId": "w1",
                    "ev": {"t": "dart", "seg": 25, "mult": 2}, "finished": True, "winnerSeat": 0,
                }))
                await hub.handle_message(bob["id"], s_bob, json.dumps({
                    "type": "room.confirm", "roomId": r["id"], "seq": 1, "winnerSeat": 0,
                }))
                assert store.room(r["id"])["status"] == "finished"

                # Ann votes rematch, Bob declines
                await hub.handle_message(ann["id"], s_ann, json.dumps({"type": "room.rematch", "roomId": r["id"], "accept": True}))
                assert s_bob.sent[-1]["type"] == "room.rematch"
                assert s_bob.sent[-1]["votes"] == [ann["id"]] and s_bob.sent[-1]["declined"] is False
                await hub.handle_message(bob["id"], s_bob, json.dumps({"type": "room.rematch", "roomId": r["id"], "accept": False}))
                assert s_ann.sent[-1]["type"] == "room.rematch"
                assert s_ann.sent[-1]["declined"] is True and s_ann.sent[-1]["votes"] == []
                assert s_ann.sent[-1]["fromAccountId"] == bob["id"]

                # Ann votes again; Bob reloads and re-subscribes to finished room -> seats not mutated, rematch preserved
                await hub.handle_message(ann["id"], s_ann, json.dumps({"type": "room.rematch", "roomId": r["id"], "accept": True}))
                before_seats = store.room(r["id"])["seats"]
                s_bob2 = Sock()
                await hub.handle_message(bob["id"], s_bob2, json.dumps({"type": "room.sub", "roomId": r["id"], "sinceSeq": 1}))
                assert store.room(r["id"])["seats"] == before_seats
                sub_state = s_bob2.sent[-1]
                assert sub_state["type"] == "room.state"
                assert sub_state["room"]["rematch"]["votes"] == [ann["id"]]
                assert sub_state["room"]["rematch"]["needed"] == 2

                # If Bob is already in another active room, rematch fails with conflict
                other = await hub.create_room(bob, "x01")
                await hub.handle_message(bob["id"], s_bob2, json.dumps({"type": "room.rematch", "roomId": r["id"], "accept": True}))
                assert s_bob2.sent[-1]["type"] == "room.err" and s_bob2.sent[-1]["code"] == "conflict"
                await hub.leave_room(bob["id"], other["id"])

                # Both vote rematch -> new room created in playing status with fresh seed and migrated sockets
                await hub.handle_message(ann["id"], s_ann, json.dumps({"type": "room.rematch", "roomId": r["id"], "accept": True}))
                await hub.handle_message(bob["id"], s_bob2, json.dumps({"type": "room.rematch", "roomId": r["id"], "accept": True}))
                handoff_ann = s_ann.sent[-1]
                handoff_bob = s_bob2.sent[-1]
                assert handoff_ann["type"] == "room.rematch" and "newRoom" in handoff_ann
                assert handoff_bob["type"] == "room.rematch" and handoff_bob["newRoom"]["id"] == handoff_ann["newRoom"]["id"]
                new_room = handoff_ann["newRoom"]
                assert new_room["id"] != r["id"]
                assert new_room["status"] == "playing"
                assert new_room["gameId"] == "zombies"
                assert new_room["opts"]["pace"] == "turn" and new_room["opts"]["rules"] == 1
                assert isinstance(new_room["opts"]["seed"], int) and new_room["opts"]["seed"] != orig_seed
                assert len(new_room["seats"]) == 2
                assert all(s["ready"] is False for s in new_room["seats"])

                # Migrated sockets can immediately act on the new room
                await hub.handle_message(ann["id"], s_ann, json.dumps({
                    "type": "room.act", "roomId": new_room["id"], "baseSeq": 0, "opId": "nr1",
                    "ev": {"t": "dart", "seg": 20, "mult": 1},
                }))
                assert s_bob2.sent[-1]["type"] == "room.ev" and s_bob2.sent[-1]["roomId"] == new_room["id"]
            finally:
                await hub.close()

    asyncio.run(run())


def _signin_client(app, token: str):
    c = TestClient(app)
    r = c.post("/auth/google", json={"credential": token})
    assert r.status_code == 200
    return c, r.json()["account"]


def test_friend_code_lazy_and_rotate():
    with tempfile.TemporaryDirectory() as tmp:
        app = host.create(Path(tmp), {"google_client_id": "client-123", "dev": True}, check_google=check)
        c_ann, _ = _signin_client(app, "tok-ann")
        c_bob, _ = _signin_client(app, "tok-bob")

        # Lazy 6-char CODE_LETTERS generation
        r1 = c_ann.get("/api/friends")
        assert r1.status_code == 200
        body = r1.json()
        code1 = body["code"]
        assert len(code1) == 6 and all(ch in hoststore.CODE_LETTERS for ch in code1)
        assert body["accepted"] == [] and body["pendingIn"] == [] and body["pendingOut"] == [] and body["blocked"] == []
        # Zero email/sub leakage
        raw = json.dumps(body)
        assert "ann@example.com" not in raw and "g-1" not in raw and '"sub"' not in raw and '"email"' not in raw

        # Calling GET again returns the same code
        assert c_ann.get("/api/friends").json()["code"] == code1

        # Rotate yields a distinct valid code and invalidates the old code immediately
        r_rot = c_ann.post("/api/friends/code/rotate")
        assert r_rot.status_code == 200
        code2 = r_rot.json()["code"]
        assert len(code2) == 6 and all(ch in hoststore.CODE_LETTERS for ch in code2)
        assert code2 != code1

        assert c_bob.post("/api/friends/request", json={"code": code1}).status_code == 404
        assert c_bob.post("/api/friends/request", json={"code": code2}).status_code == 200


def test_friend_request_accept_decline_remove():
    with tempfile.TemporaryDirectory() as tmp:
        app = host.create(Path(tmp), {"google_client_id": "client-123", "dev": True}, check_google=check)
        c_anon = TestClient(app)
        assert c_anon.get("/api/friends").status_code == 401
        assert c_anon.post("/api/friends/request", json={"code": "ABC234"}).status_code == 401

        c_ann, ann = _signin_client(app, "tok-ann")
        c_bob, bob = _signin_client(app, "tok-bob")

        ann_code = c_ann.get("/api/friends").json()["code"]
        bob_code = c_bob.get("/api/friends").json()["code"]

        # Cross-origin CSRF blocked
        assert c_ann.post(
            "/api/friends/request",
            json={"code": bob_code},
            headers={"origin": "https://evil.example"},
        ).status_code == 403

        # Self-request 400 and unknown code 404
        assert c_ann.post("/api/friends/request", json={"code": ann_code}).status_code == 400
        assert c_ann.post("/api/friends/request", json={"code": "ZZZZZZ"}).status_code == 404

        # Request -> pendingOut / pendingIn -> decline
        r = c_ann.post("/api/friends/request", json={"code": bob_code})
        assert r.status_code == 200 and r.json() == {"ok": True, "status": "pending"}
        ann_f = c_ann.get("/api/friends").json()
        bob_f = c_bob.get("/api/friends").json()
        assert [x["accountId"] for x in ann_f["pendingOut"]] == [bob["id"]]
        assert [x["accountId"] for x in bob_f["pendingIn"]] == [ann["id"]]
        # Requester cannot accept their own outgoing request
        assert c_ann.post(f"/api/friends/{bob['id']}/accept").status_code == 404

        # Decline removes pending row
        assert c_bob.post(f"/api/friends/{ann['id']}/decline").status_code == 200
        assert c_ann.get("/api/friends").json()["pendingOut"] == []
        assert c_bob.get("/api/friends").json()["pendingIn"] == []

        # Re-request -> accept -> both accepted -> remove
        assert c_ann.post("/api/friends/request", json={"code": bob_code}).status_code == 200
        assert c_bob.post(f"/api/friends/{ann['id']}/accept").status_code == 200
        ann_f = c_ann.get("/api/friends").json()
        bob_f = c_bob.get("/api/friends").json()
        assert [x["accountId"] for x in ann_f["accepted"]] == [bob["id"]]
        assert [x["accountId"] for x in bob_f["accepted"]] == [ann["id"]]
        # Zero email/sub leakage in accepted entries
        assert set(ann_f["accepted"][0].keys()) == {"accountId", "nickname", "updated", "presence"}

        assert c_ann.delete(f"/api/friends/{bob['id']}").status_code == 200
        assert c_ann.get("/api/friends").json()["accepted"] == []
        assert c_bob.get("/api/friends").json()["accepted"] == []

        # Mutual request auto-accepts
        assert c_ann.post("/api/friends/request", json={"code": bob_code}).json()["status"] == "pending"
        r_mut = c_bob.post("/api/friends/request", json={"code": ann_code})
        assert r_mut.status_code == 200 and r_mut.json() == {"ok": True, "status": "accepted"}
        assert [x["accountId"] for x in c_ann.get("/api/friends").json()["accepted"]] == [bob["id"]]


def test_friend_block_silent_drop_and_unblock():
    async def run():
        with tempfile.TemporaryDirectory() as tmp:
            app = host.create(Path(tmp), {"google_client_id": "client-123", "dev": True}, check_google=check)
            c_ann, ann = _signin_client(app, "tok-ann")
            c_bob, bob = _signin_client(app, "tok-bob")
            c_cat, cat = _signin_client(app, "tok-cat")

            ann_code = c_ann.get("/api/friends").json()["code"]
            bob_code = c_bob.get("/api/friends").json()["code"]

            # Become friends first, then Ann blocks Bob
            assert c_ann.post("/api/friends/request", json={"code": bob_code}).status_code == 200
            assert c_bob.post(f"/api/friends/{ann['id']}/accept").status_code == 200
            assert c_ann.post(f"/api/friends/{ann['id']}/block").status_code == 400
            assert c_ann.post("/api/friends/0000000000000000/block").status_code == 404
            assert c_ann.post(f"/api/friends/{bob['id']}/block").status_code == 200

            # Block hides Ann from Bob; Ann sees Bob in blocked
            ann_f = c_ann.get("/api/friends").json()
            bob_f = c_bob.get("/api/friends").json()
            assert ann_f["accepted"] == [] and [x["accountId"] for x in ann_f["blocked"]] == [bob["id"]]
            assert bob_f["accepted"] == [] and bob_f["blocked"] == []

            # Blocked user cannot DELETE the block (404)
            assert c_bob.delete(f"/api/friends/{ann['id']}").status_code == 404
            assert app.state.store.friendship(ann["id"], bob["id"])["status"] == "blocked"

            # Mutual block attempt by Bob does NOT overwrite Ann's: his is kept beside it, and is all that he can lift
            assert c_bob.post(f"/api/friends/{ann['id']}/block").status_code == 200
            assert app.state.store.friendship(ann["id"], bob["id"])["requester_id"] == ann["id"]
            assert c_bob.delete(f"/api/friends/{ann['id']}").status_code == 200
            assert c_bob.delete(f"/api/friends/{ann['id']}").status_code == 404
            still = app.state.store.friendship(ann["id"], bob["id"])
            assert (still["status"], still["requester_id"]) == ("blocked", ann["id"])

            # Ann trying to request Bob while blocking him gets 409
            assert c_ann.post("/api/friends/request", json={"code": bob_code}).status_code == 409

            # Blocked user's friend request returns 200 silently with no pending row created
            r_drop = c_bob.post("/api/friends/request", json={"code": ann_code})
            assert r_drop.status_code == 200 and r_drop.json() == {"ok": True, "status": "pending"}
            assert c_ann.get("/api/friends").json()["pendingIn"] == []
            assert app.state.store.friendship(ann["id"], bob["id"])["status"] == "blocked"

            # Blocked user's room invite returns 200 silently with zero WS frames delivered
            s_ann = Sock()
            await app.state.rooms.socket_joined(ann["id"], s_ann)
            s_ann.sent.clear()
            room_id = c_bob.post("/api/rooms", json={"gameId": "x01"}).json()["id"]
            r_inv_blocked = c_bob.post(f"/api/rooms/{room_id}/invite", json={"accountId": ann["id"]})
            assert r_inv_blocked.status_code == 200 and r_inv_blocked.json() == {"ok": True}
            assert s_ann.sent == []

            # Non-friend invite returns 403
            r_inv_stranger = c_bob.post(f"/api/rooms/{room_id}/invite", json={"accountId": cat["id"]})
            assert r_inv_stranger.status_code == 403

            # Blocker can unblock via DELETE
            assert c_ann.delete(f"/api/friends/{bob['id']}").status_code == 200
            assert c_ann.get("/api/friends").json()["blocked"] == []
            assert app.state.store.friendship(ann["id"], bob["id"]) is None
            await app.state.rooms.close()

    asyncio.run(run())


def test_blocked_player_cannot_join_by_code():
    async def run():
        with tempfile.TemporaryDirectory() as tmp:
            app = host.create(Path(tmp), {"google_client_id": "client-123", "dev": True}, check_google=check)
            c_ann, ann = _signin_client(app, "tok-ann")
            c_bob, bob = _signin_client(app, "tok-bob")
            c_cat, cat = _signin_client(app, "tok-cat")
            join = lambda c, code: c.post("/api/rooms/join", json={"code": code})  # noqa: E731
            assert c_ann.post(f"/api/friends/{bob['id']}/block").status_code == 200
            nobody_has = join(c_bob, "ZZZZZZ")
            assert nobody_has.status_code == 404

            # the host blocked him: the same answer as for a code nobody has, and no seat
            room = c_ann.post("/api/rooms", json={"gameId": "x01"}).json()
            r = join(c_bob, room["code"])
            assert (r.status_code, r.json()) == (nobody_has.status_code, nobody_has.json())
            assert len(app.state.store.room(room["id"])["seats"]) == 1
            # still so once the room is full, when anyone else hears that it is
            assert join(c_cat, room["code"]).status_code == 200
            assert join(c_bob, room["code"]).json() == nobody_has.json()
            assert c_ann.post(f"/api/rooms/{room['id']}/leave").status_code == 200
            assert c_cat.get("/api/rooms/active").json()["room"] is None

            # it was not the host who blocked him, but somebody seated
            room = c_cat.post("/api/rooms", json={"gameId": "killer"}).json()
            assert join(c_ann, room["code"]).status_code == 200
            assert join(c_bob, room["code"]).json() == nobody_has.json()
            assert join(c_ann, room["code"]).status_code == 200  # a player already seated comes back as before
            assert c_ann.post(f"/api/rooms/{room['id']}/leave").status_code == 200

            # unblocked, he gets in
            assert c_ann.delete(f"/api/friends/{bob['id']}").status_code == 200
            room = c_ann.post("/api/rooms", json={"gameId": "x01"}).json()
            assert join(c_bob, room["code"]).status_code == 200
            await app.state.rooms.close()

    asyncio.run(run())


def test_invite_decline_only_by_pending_invitee_and_host_hears():
    async def run():
        with tempfile.TemporaryDirectory() as tmp:
            app = host.create(Path(tmp), {"google_client_id": "client-123", "dev": True}, check_google=check)
            c_ann, ann = _signin_client(app, "tok-ann")
            c_bob, bob = _signin_client(app, "tok-bob")
            c_cat, cat = _signin_client(app, "tok-cat")
            assert c_ann.post("/api/friends/request", json={"code": c_bob.get("/api/friends").json()["code"]}).status_code == 200
            assert c_bob.post(f"/api/friends/{ann['id']}/accept").status_code == 200
            s_ann, s_bob = Sock(), Sock()
            await app.state.rooms.socket_joined(ann["id"], s_ann)
            await app.state.rooms.socket_joined(bob["id"], s_bob)
            room_id = c_ann.post("/api/rooms", json={"gameId": "x01"}).json()["id"]
            url = f"/api/rooms/{room_id}/invite/decline"
            # no invite yet: nothing to decline
            assert c_bob.post(url).status_code == 403
            assert c_ann.post(f"/api/rooms/{room_id}/invite", json={"accountId": bob["id"]}).status_code == 200
            invite = [m for m in s_bob.sent if m.get("type") == "invite"][-1]
            assert invite["roomId"] == room_id
            # a bystander cannot decline someone else's invite
            assert c_cat.post(url).status_code == 403
            s_ann.sent.clear()
            assert c_bob.post(url).json() == {"ok": True}
            msgs = list(s_ann.sent)
            assert [m for m in msgs if m["type"] == "invite-declined"] == [
                {"type": "invite-declined", "from": {"nickname": bob["nickname"]}}]
            # the invite is spent
            assert c_bob.post(url).status_code == 403
            await app.state.rooms.close()

    asyncio.run(run())


def test_friend_presence_privacy_and_transitions():
    async def run():
        with tempfile.TemporaryDirectory() as tmp:
            port = free_port()
            app, stop = start_host(Path(tmp), port)
            try:
                base = f"http://127.0.0.1:{port}"
                ws_url = f"ws://127.0.0.1:{port}/ws"

                def signin(tok):
                    c = httpx.Client(base_url=base)
                    r = c.post("/auth/google", json={"credential": tok})
                    assert r.status_code == 200
                    cookie = c.cookies.get(host.COOKIE)
                    return c, r.json()["account"], {"Cookie": f"{host.COOKIE}={cookie}"}

                c_ann, ann, h_ann = signin("tok-ann")
                c_bob, bob, h_bob = signin("tok-bob")
                c_cat, cat, h_cat = signin("tok-cat")

                # Ann & Bob become friends; Cat is NOT a friend
                bob_code = c_bob.get("/api/friends").json()["code"]
                assert c_ann.post("/api/friends/request", json={"code": bob_code}).status_code == 200
                assert c_bob.post(f"/api/friends/{ann['id']}/accept").status_code == 200

                async def next_presence(ws, account_id, timeout=5):
                    deadline = time.time() + timeout
                    while True:
                        msg = await recv_json(ws, timeout=max(0.1, deadline - time.time()))
                        if msg.get("type") == "presence" and msg.get("accountId") == account_id:
                            return msg["state"]

                async with websockets.connect(ws_url, additional_headers=h_bob) as ws_bob, \
                        websockets.connect(ws_url, additional_headers=h_cat) as ws_cat:
                    assert (await recv_json(ws_bob))["type"] == "hello"
                    assert (await recv_json(ws_cat))["type"] == "hello"

                    # Ann connects (tab 1) -> Bob receives 'online'
                    ws_ann1 = await websockets.connect(ws_url, additional_headers=h_ann)
                    assert (await recv_json(ws_ann1))["type"] == "hello"
                    assert await next_presence(ws_bob, ann["id"]) == "online"
                    assert c_bob.get("/api/friends").json()["accepted"][0]["presence"] == "online"

                    # Ann opens a second tab (multi-tab)
                    ws_ann2 = await websockets.connect(ws_url, additional_headers=h_ann)
                    assert (await recv_json(ws_ann2))["type"] == "hello"

                    # Ann creates a room -> Bob receives 'in_lobby'
                    r_room = c_ann.post("/api/rooms", json={"gameId": "x01", "opts": {"start": 301}})
                    assert r_room.status_code == 200
                    room = r_room.json()["room"]
                    assert await next_presence(ws_bob, ann["id"]) == "in_lobby"
                    assert c_bob.get("/api/friends").json()["accepted"][0]["presence"] == "in_lobby"

                    # Bob joins and Ann starts -> both transition to 'in_game'
                    assert c_bob.post("/api/rooms/join", json={"code": room["code"]}).status_code == 200
                    assert await next_presence(ws_ann1, bob["id"]) == "in_lobby"
                    assert c_ann.post(f"/api/rooms/{room['id']}/start").status_code == 200
                    assert await next_presence(ws_bob, ann["id"]) == "in_game"
                    assert c_bob.get("/api/friends").json()["accepted"][0]["presence"] == "in_game"

                    # Match finishes via WS -> Bob receives 'online' for Ann
                    await ws_ann1.send(json.dumps({"type": "room.sub", "roomId": room["id"]}))
                    await ws_bob.send(json.dumps({"type": "room.sub", "roomId": room["id"]}))
                    await asyncio.sleep(0.1)
                    await ws_ann1.send(json.dumps({
                        "type": "room.act", "roomId": room["id"], "baseSeq": 0, "opId": "fin1",
                        "ev": {"t": "dart", "seg": 20, "mult": 2}, "finished": True, "winnerSeat": 0,
                    }))
                    await asyncio.sleep(0.1)
                    await ws_bob.send(json.dumps({
                        "type": "room.confirm", "roomId": room["id"], "seq": 1, "winnerSeat": 0,
                    }))
                    assert await next_presence(ws_bob, ann["id"]) == "online"
                    assert c_bob.get("/api/friends").json()["accepted"][0]["presence"] == "online"

                    # Closing 1 of 2 tabs keeps Ann 'online'
                    await ws_ann1.close()
                    await asyncio.sleep(0.15)
                    assert c_bob.get("/api/friends").json()["accepted"][0]["presence"] == "online"

                    # Closing last tab transitions Ann to 'offline'
                    await ws_ann2.close()
                    assert await next_presence(ws_bob, ann["id"]) == "offline"
                    assert c_bob.get("/api/friends").json()["accepted"][0]["presence"] == "offline"

                    # Cat (non-friend) received ZERO presence messages
                    try:
                        extra = await recv_json(ws_cat, timeout=0.2)
                        assert extra.get("type") != "presence", f"non-friend leaked presence: {extra}"
                    except asyncio.TimeoutError:
                        pass

                c_ann.close()
                c_bob.close()
                c_cat.close()
            finally:
                stop()

    asyncio.run(run())


def test_friend_rate_limits_and_account_delete():
    async def run():
        with tempfile.TemporaryDirectory() as tmp:
            app = host.create(Path(tmp), {"google_client_id": "client-123", "dev": True}, check_google=check)
            c_ann, ann = _signin_client(app, "tok-ann")
            c_bob, bob = _signin_client(app, "tok-bob")
            c_cat, _ = _signin_client(app, "tok-cat")

            # 10 friend requests allowed, 11th returns 429
            for _ in range(10):
                assert c_cat.post("/api/friends/request", json={"code": "ZZZZZZ"}).status_code == 404
            assert c_cat.post("/api/friends/request", json={"code": "ZZZZZZ"}).status_code == 429

            # Ann & Bob become friends; Bob has a connected socket
            bob_code = c_bob.get("/api/friends").json()["code"]
            assert c_ann.post("/api/friends/request", json={"code": bob_code}).status_code == 200
            assert c_bob.post(f"/api/friends/{ann['id']}/accept").status_code == 200
            s_ann, s_bob = Sock(), Sock()
            await app.state.rooms.socket_joined(ann["id"], s_ann)
            await app.state.rooms.socket_joined(bob["id"], s_bob)
            s_bob.sent.clear()

            # DELETE /api/me cascades friend_codes/friendships and broadcasts 'offline' to accepted friends
            assert c_ann.delete("/api/me").status_code == 200
            assert any(m == {"type": "presence", "accountId": ann["id"], "state": "offline"} for m in s_bob.sent)
            assert c_bob.get("/api/friends").json()["accepted"] == []
            with app.state.store.connect() as c:
                assert c.execute("SELECT COUNT(*) FROM friend_codes WHERE account_id = ?", (ann["id"],)).fetchone()[0] == 0
                assert c.execute("SELECT COUNT(*) FROM friendships WHERE a_id = ? OR b_id = ?", (ann["id"], ann["id"])).fetchone()[0] == 0
            await app.state.rooms.close()

    asyncio.run(run())


def test_room_chat_ring_limits_auth_and_purge():
    async def run():
        with tempfile.TemporaryDirectory() as tmp:
            app = host.create(
                Path(tmp),
                {"google_client_id": "client-123", "dev": True},
                check_google=check,
                room_chat_rate=100,
                room_chat_window=60.0,
            )
            hub = app.state.rooms
            c_ann, ann = _signin_client(app, "tok-ann")
            c_bob, bob = _signin_client(app, "tok-bob")
            c_cat, cat = _signin_client(app, "tok-cat")

            created = c_ann.post("/api/rooms", json={"gameId": "x01", "displayName": "Ann"}).json()
            rid, code = created["id"], created["code"]
            assert c_bob.post("/api/rooms/join", json={"code": code, "displayName": "Bob"}).status_code == 200

            s_ann, s_bob, s_cat = Sock(), Sock(), Sock()
            await hub.handle_message(ann["id"], s_ann, json.dumps({"type": "room.sub", "roomId": rid}))
            await hub.handle_message(bob["id"], s_bob, json.dumps({"type": "room.sub", "roomId": rid}))
            s_ann.sent.clear()
            s_bob.sent.clear()

            # 1. Lobby broadcast with server-derived sender fields
            await hub.handle_message(ann["id"], s_ann, json.dumps({"type": "room.chat", "roomId": rid, "text": "Ready up!"}))
            assert len(s_ann.sent) == 1 and len(s_bob.sent) == 1
            chat_ev = s_bob.sent[0]
            assert chat_ev["type"] == "room.chat"
            assert chat_ev["roomId"] == rid
            msg = chat_ev["msg"]
            assert msg["fromAccountId"] == ann["id"]
            assert msg["fromSeat"] == 0
            assert msg["fromName"] == "Ann"
            assert msg["text"] == "Ready up!"
            assert isinstance(msg["id"], str) and len(msg["id"]) == 12
            assert isinstance(msg["ts"], int) and msg["ts"] > 0

            # 2. Validation: 200-char ok, 201-char chat_too_long, whitespace-only invalid_chat, control chars normalized
            s_ann.sent.clear()
            s_bob.sent.clear()
            ok_200 = "x" * 200
            await hub.handle_message(bob["id"], s_bob, json.dumps({"type": "room.chat", "roomId": rid, "text": ok_200}))
            assert s_ann.sent[-1]["type"] == "room.chat"
            assert s_ann.sent[-1]["msg"]["text"] == ok_200
            assert s_ann.sent[-1]["msg"]["fromSeat"] == 1
            assert s_ann.sent[-1]["msg"]["fromName"] == "Bob"

            s_bob.sent.clear()
            await hub.handle_message(bob["id"], s_bob, json.dumps({"type": "room.chat", "roomId": rid, "text": "x" * 201}))
            assert s_bob.sent[-1]["type"] == "room.err" and s_bob.sent[-1]["code"] == "chat_too_long"

            s_bob.sent.clear()
            await hub.handle_message(bob["id"], s_bob, json.dumps({"type": "room.chat", "roomId": rid, "text": " \n\t  "}))
            assert s_bob.sent[-1]["type"] == "room.err" and s_bob.sent[-1]["code"] == "invalid_chat"

            s_ann.sent.clear()
            await hub.handle_message(bob["id"], s_bob, json.dumps({"type": "room.chat", "roomId": rid, "text": "hi\r\n\tthere\x00!\x07"}))
            assert s_ann.sent[-1]["type"] == "room.chat"
            assert s_ann.sent[-1]["msg"]["text"] == "hi there!"

            # 3. HTML-safe plain text stored and echoed verbatim
            xss = "<script>alert(1)</script> & <b>hi</b>"
            s_ann.sent.clear()
            await hub.handle_message(bob["id"], s_bob, json.dumps({"type": "room.chat", "roomId": rid, "text": xss}))
            assert s_ann.sent[-1]["msg"]["text"] == xss

            # 4. Non-member rejection
            s_cat.sent.clear()
            s_ann.sent.clear()
            await hub.handle_message(cat["id"], s_cat, json.dumps({"type": "room.chat", "roomId": rid, "text": "sneak"}))
            assert s_cat.sent[-1]["type"] == "room.err" and s_cat.sent[-1]["code"] == "forbidden"
            assert s_ann.sent == []

            # 5. In-match broadcast + 50-message ring cap + reconnect catch-up
            assert c_ann.post(f"/api/rooms/{rid}/start").status_code == 200
            for i in range(1, 61):
                await hub.handle_message(ann["id"], s_ann, json.dumps({"type": "room.chat", "roomId": rid, "text": f"msg-{i}"}))

            http_room = c_ann.get(f"/api/rooms/{rid}").json()["room"]
            assert len(http_room["chat"]) == 50
            assert [m["text"] for m in http_room["chat"]] == [f"msg-{i}" for i in range(11, 61)]

            s_bob2 = Sock()
            await hub.handle_message(bob["id"], s_bob2, json.dumps({"type": "room.sub", "roomId": rid}))
            state_msgs = [m for m in s_bob2.sent if m["type"] == "room.state"]
            assert state_msgs
            assert [m["text"] for m in state_msgs[-1]["room"]["chat"]] == [f"msg-{i}" for i in range(11, 61)]

            # 6. Memory purge on room close (host leaves lobby) and room_closed error
            created2 = c_cat.post("/api/rooms", json={"gameId": "x01", "displayName": "Cat"}).json()
            rid2 = created2["id"]
            await hub.handle_message(cat["id"], s_cat, json.dumps({"type": "room.sub", "roomId": rid2}))
            await hub.handle_message(cat["id"], s_cat, json.dumps({"type": "room.chat", "roomId": rid2, "text": "hello"}))
            assert rid2 in hub._chat
            assert c_cat.post(f"/api/rooms/{rid2}/leave").status_code == 200
            assert rid2 not in hub._chat
            s_cat.sent.clear()
            await hub.handle_message(cat["id"], s_cat, json.dumps({"type": "room.chat", "roomId": rid2, "text": "after close"}))
            assert s_cat.sent[-1]["type"] == "room.err" and s_cat.sent[-1]["code"] == "room_closed"

            await hub.close()

        # 7. Per-account rate limit (room_chat_rate=3, room_chat_window=60)
        with tempfile.TemporaryDirectory() as tmp2:
            app2 = host.create(
                Path(tmp2),
                {"google_client_id": "client-123", "dev": True},
                check_google=check,
                room_chat_rate=3,
                room_chat_window=60.0,
            )
            hub2 = app2.state.rooms
            c_a, a = _signin_client(app2, "tok-ann")
            c_b, b = _signin_client(app2, "tok-bob")
            created = c_a.post("/api/rooms", json={"gameId": "x01", "displayName": "Ann"}).json()
            rid, code = created["id"], created["code"]
            assert c_b.post("/api/rooms/join", json={"code": code, "displayName": "Bob"}).status_code == 200
            sa, sb = Sock(), Sock()
            await hub2.handle_message(a["id"], sa, json.dumps({"type": "room.sub", "roomId": rid}))
            await hub2.handle_message(b["id"], sb, json.dumps({"type": "room.sub", "roomId": rid}))
            sa.sent.clear()
            sb.sent.clear()
            for i in range(3):
                await hub2.handle_message(a["id"], sa, json.dumps({"type": "room.chat", "roomId": rid, "text": f"a-{i}"}))
            assert len([m for m in sb.sent if m["type"] == "room.chat"]) == 3
            sa.sent.clear()
            await hub2.handle_message(a["id"], sa, json.dumps({"type": "room.chat", "roomId": rid, "text": "a-3"}))
            assert sa.sent[-1]["type"] == "room.err" and sa.sent[-1]["code"] == "rate_limited"
            # Other account can still send
            sa.sent.clear()
            await hub2.handle_message(b["id"], sb, json.dumps({"type": "room.chat", "roomId": rid, "text": "b-0"}))
            assert sa.sent[-1]["type"] == "room.chat" and sa.sent[-1]["msg"]["text"] == "b-0"
            await hub2.close()

    asyncio.run(run())


def test_room_webrtc_signaling_and_ice_config():
    async def run():
        # 1. ICE server config validation & signed-out redaction
        with tempfile.TemporaryDirectory() as tmp_bad:
            for bad_ice in [
                "not-a-list",
                [{"urls": "http://example.com"}],
                [{"urls": []}],
                [{"urls": "stun:stun.l.google.com:19302", "username": 123}],
                [{"urls": "stun:a.example"} for _ in range(9)],
            ]:
                try:
                    host.create(
                        Path(tmp_bad),
                        {"google_client_id": "client-123", "dev": True, "ice_servers": bad_ice},
                        check_google=check,
                    )
                    raise AssertionError(f"accepted bad ice_servers: {bad_ice!r}")
                except ValueError:
                    pass

        custom_ice = [
            {"urls": ["stun:stun.example.org:3478", "turn:turn.example.org:3478"], "username": "u1", "credential": "secret-pw"}
        ]
        with tempfile.TemporaryDirectory() as tmp_ice:
            app_custom = host.create(
                Path(tmp_ice),
                {"google_client_id": "client-123", "dev": True, "ice_servers": custom_ice},
                check_google=check,
            )
            anon = TestClient(app_custom)
            assert anon.get("/api/me").json()["ice_servers"] == []
            c_ann, _ = _signin_client(app_custom, "tok-ann")
            assert c_ann.get("/api/me").json()["ice_servers"] == custom_ice
            await app_custom.state.rooms.close()

        with tempfile.TemporaryDirectory() as tmp:
            app = host.create(Path(tmp), {"google_client_id": "client-123", "dev": True}, check_google=check)
            hub = app.state.rooms
            anon = TestClient(app)
            assert anon.get("/api/me").json()["ice_servers"] == []
            c_ann, ann = _signin_client(app, "tok-ann")
            c_bob, bob = _signin_client(app, "tok-bob")
            c_cat, cat = _signin_client(app, "tok-cat")
            assert c_ann.get("/api/me").json()["ice_servers"] == host.DEFAULT_ICE_SERVERS

            # 3-player room so we verify strict targeted delivery (Cat never sees Ann <-> Bob signals)
            created = c_ann.post("/api/rooms", json={"gameId": "x01", "displayName": "Ann"}).json()
            rid, code = created["id"], created["code"]
            assert c_bob.post("/api/rooms/join", json={"code": code, "displayName": "Bob"}).status_code == 200
            assert c_cat.post("/api/rooms/join", json={"code": code, "displayName": "Cat"}).status_code == 200

            s_ann, s_bob, s_cat = Sock(), Sock(), Sock()
            await hub.handle_message(ann["id"], s_ann, json.dumps({"type": "room.sub", "roomId": rid}))
            await hub.handle_message(bob["id"], s_bob, json.dumps({"type": "room.sub", "roomId": rid}))
            await hub.handle_message(cat["id"], s_cat, json.dumps({"type": "room.sub", "roomId": rid}))

            # 2. room.rtc.state broadcasts, forces source="none" when video=False, and appears in rtcPeers
            s_ann.sent.clear()
            s_bob.sent.clear()
            s_cat.sent.clear()
            await hub.handle_message(ann["id"], s_ann, json.dumps({
                "type": "room.rtc.state", "roomId": rid, "audio": True, "video": False, "source": "cam", "extra": "drop",
            }))
            expected_state = {
                "type": "room.rtc.state", "roomId": rid, "fromAccountId": ann["id"],
                "audio": True, "video": False, "source": "none",
            }
            assert s_ann.sent[-1] == expected_state
            assert s_bob.sent[-1] == expected_state
            assert s_cat.sent[-1] == expected_state

            got_room = c_bob.get(f"/api/rooms/{rid}").json()["room"]
            assert got_room["rtcPeers"] == {ann["id"]: {"audio": True, "video": False, "source": "none"}}

            # 3. Targeted offer / answer / ice relay ONLY to toAccountId and strip unknown keys
            s_ann.sent.clear()
            s_bob.sent.clear()
            s_cat.sent.clear()
            await hub.handle_message(ann["id"], s_ann, json.dumps({
                "type": "room.rtc.offer", "roomId": rid, "toAccountId": bob["id"], "sdp": "v=0\r\noffer", "evil": 1,
            }))
            assert s_bob.sent == [{"type": "room.rtc.offer", "roomId": rid, "fromAccountId": ann["id"], "sdp": "v=0\r\noffer"}]
            assert s_ann.sent == [] and s_cat.sent == []

            await hub.handle_message(bob["id"], s_bob, json.dumps({
                "type": "room.rtc.answer", "roomId": rid, "toAccountId": ann["id"], "sdp": "v=0\r\nanswer", "evil": 2,
            }))
            assert s_ann.sent == [{"type": "room.rtc.answer", "roomId": rid, "fromAccountId": bob["id"], "sdp": "v=0\r\nanswer"}]
            assert s_cat.sent == []

            s_bob.sent.clear()
            await hub.handle_message(ann["id"], s_ann, json.dumps({
                "type": "room.rtc.ice", "roomId": rid, "toAccountId": bob["id"],
                "candidate": {"candidate": "candidate:1 1 UDP", "sdpMid": "0", "sdpMLineIndex": 0, "sneaky": True},
                "extra": "nope",
            }))
            assert s_bob.sent == [{
                "type": "room.rtc.ice", "roomId": rid, "fromAccountId": ann["id"],
                "candidate": {"candidate": "candidate:1 1 UDP", "sdpMid": "0", "sdpMLineIndex": 0},
            }]
            assert s_cat.sent == []

            # 4. Validation & authorization rejections
            s_ann.sent.clear()
            # Self-target
            await hub.handle_message(ann["id"], s_ann, json.dumps({
                "type": "room.rtc.offer", "roomId": rid, "toAccountId": ann["id"], "sdp": "v=0",
            }))
            assert s_ann.sent[-1]["code"] == "invalid_target"
            # Non-member target
            await hub.handle_message(ann["id"], s_ann, json.dumps({
                "type": "room.rtc.offer", "roomId": rid, "toAccountId": "unknown-acc", "sdp": "v=0",
            }))
            assert s_ann.sent[-1]["code"] == "invalid_target"
            # Oversized SDP (> 16384)
            await hub.handle_message(ann["id"], s_ann, json.dumps({
                "type": "room.rtc.offer", "roomId": rid, "toAccountId": bob["id"], "sdp": "x" * (rooms.RTC_SDP_MAX_CHARS + 1),
            }))
            assert s_ann.sent[-1]["code"] == "invalid_rtc"
            # Oversized ICE (> 2048)
            await hub.handle_message(ann["id"], s_ann, json.dumps({
                "type": "room.rtc.ice", "roomId": rid, "toAccountId": bob["id"],
                "candidate": {"candidate": "c" * (rooms.RTC_ICE_MAX_CHARS + 1)},
            }))
            assert s_ann.sent[-1]["code"] == "invalid_rtc"
            # Invalid sdpMid and bool sdpMLineIndex
            await hub.handle_message(ann["id"], s_ann, json.dumps({
                "type": "room.rtc.ice", "roomId": rid, "toAccountId": bob["id"],
                "candidate": {"candidate": "c", "sdpMid": "m" * (rooms.RTC_SDP_MID_MAX_CHARS + 1)},
            }))
            assert s_ann.sent[-1]["code"] == "invalid_rtc"
            await hub.handle_message(ann["id"], s_ann, json.dumps({
                "type": "room.rtc.ice", "roomId": rid, "toAccountId": bob["id"],
                "candidate": {"candidate": "c", "sdpMLineIndex": True},
            }))
            assert s_ann.sent[-1]["code"] == "invalid_rtc"

            # Non-member rejected
            s_out = Sock()
            await hub.handle_message("outsider-id", s_out, json.dumps({
                "type": "room.rtc.state", "roomId": rid, "audio": True, "video": False, "source": "none",
            }))
            assert s_out.sent[-1]["code"] == "forbidden"

            # 5. Cleanup on leave_room (lobby non-host)
            await hub.handle_message(cat["id"], s_cat, json.dumps({
                "type": "room.rtc.state", "roomId": rid, "audio": True, "video": True, "source": "cam",
            }))
            s_ann.sent.clear()
            assert c_cat.post(f"/api/rooms/{rid}/leave").status_code == 200
            assert any(
                m["type"] == "room.rtc.state" and m["fromAccountId"] == cat["id"]
                and m["audio"] is False and m["video"] is False and m["source"] == "none"
                for m in s_ann.sent
            )
            assert cat["id"] not in hub._rtc_state.get(rid, {})

            # 6. Cleanup on socket_left in "finished" room AND rematch
            assert c_ann.post(f"/api/rooms/{rid}/start").status_code == 200
            hub.store.update_room(rid, status="finished", code=None, winner_seat=0)
            await hub.handle_message(bob["id"], s_bob, json.dumps({
                "type": "room.rtc.state", "roomId": rid, "audio": True, "video": True, "source": "multicam",
            }))
            assert bob["id"] in hub._rtc_state.get(rid, {})
            s_ann.sent.clear()
            await hub.socket_left(bob["id"], s_bob)
            assert any(
                m["type"] == "room.rtc.state" and m["fromAccountId"] == bob["id"]
                and m["audio"] is False and m["video"] is False and m["source"] == "none"
                for m in s_ann.sent
            )
            assert bob["id"] not in hub._rtc_state.get(rid, {})

            # Re-sub Bob and trigger rematch: old room's rtc state is cleared
            await hub.handle_message(bob["id"], s_bob, json.dumps({"type": "room.sub", "roomId": rid}))
            assert ann["id"] in hub._rtc_state.get(rid, {})
            await hub.handle_message(ann["id"], s_ann, json.dumps({"type": "room.rematch", "roomId": rid, "accept": True}))
            await hub.handle_message(bob["id"], s_bob, json.dumps({"type": "room.rematch", "roomId": rid, "accept": True}))
            assert rid not in hub._rtc_state

            # 7. account_deleted clears _rtc_state and _rtc_times and broadcasts state off
            rematch_msg = next(m for m in s_ann.sent if m["type"] == "room.rematch" and m.get("newRoom"))
            new_rid = rematch_msg["newRoom"]["id"]
            await hub.handle_message(bob["id"], s_bob, json.dumps({
                "type": "room.rtc.state", "roomId": new_rid, "audio": True, "video": False, "source": "none",
            }))
            assert bob["id"] in hub._rtc_state.get(new_rid, {})
            assert bob["id"] in hub._rtc_times
            s_ann.sent.clear()
            await hub.account_deleted(bob["id"])
            assert bob["id"] not in hub._rtc_state.get(new_rid, {})
            assert bob["id"] not in hub._rtc_times
            assert any(
                m["type"] == "room.rtc.state" and m["fromAccountId"] == bob["id"]
                and m["audio"] is False and m["video"] is False
                for m in s_ann.sent
            )

            # 8. Closed/abandoned room rejects RTC signals
            created2 = c_cat.post("/api/rooms", json={"gameId": "x01", "displayName": "Cat"}).json()
            rid2 = created2["id"]
            assert c_cat.post(f"/api/rooms/{rid2}/leave").status_code == 200
            s_cat.sent.clear()
            await hub.handle_message(cat["id"], s_cat, json.dumps({
                "type": "room.rtc.state", "roomId": rid2, "audio": True, "video": False, "source": "none",
            }))
            assert s_cat.sent[-1]["code"] == "room_closed"

            await hub.close()

        # 9. Per-account RTC rate limit (room_rtc_rate=3, room_rtc_window=60)
        with tempfile.TemporaryDirectory() as tmp2:
            app2 = host.create(
                Path(tmp2),
                {"google_client_id": "client-123", "dev": True},
                check_google=check,
                room_rtc_rate=3,
                room_rtc_window=60.0,
            )
            hub2 = app2.state.rooms
            c_a, a = _signin_client(app2, "tok-ann")
            c_b, b = _signin_client(app2, "tok-bob")
            created = c_a.post("/api/rooms", json={"gameId": "x01", "displayName": "Ann"}).json()
            rid, code = created["id"], created["code"]
            assert c_b.post("/api/rooms/join", json={"code": code, "displayName": "Bob"}).status_code == 200
            sa, sb = Sock(), Sock()
            await hub2.handle_message(a["id"], sa, json.dumps({"type": "room.sub", "roomId": rid}))
            await hub2.handle_message(b["id"], sb, json.dumps({"type": "room.sub", "roomId": rid}))
            sa.sent.clear()
            sb.sent.clear()
            for i in range(3):
                await hub2.handle_message(a["id"], sa, json.dumps({
                    "type": "room.rtc.ice", "roomId": rid, "toAccountId": b["id"], "candidate": {"candidate": f"c{i}"},
                }))
            assert len(sb.sent) == 3
            await hub2.handle_message(a["id"], sa, json.dumps({
                "type": "room.rtc.ice", "roomId": rid, "toAccountId": b["id"], "candidate": {"candidate": "c3"},
            }))
            assert sa.sent[-1]["type"] == "room.err" and sa.sent[-1]["code"] == "rate_limited"
            # Other account is not blocked
            sa.sent.clear()
            await hub2.handle_message(b["id"], sb, json.dumps({
                "type": "room.rtc.ice", "roomId": rid, "toAccountId": a["id"], "candidate": {"candidate": "b0"},
            }))
            assert sa.sent[-1]["type"] == "room.rtc.ice" and sa.sent[-1]["candidate"]["candidate"] == "b0"
            await hub2.close()

    asyncio.run(run())


def test_room_dart_closeup_snaps_and_purge():
    async def run():
        jpg = b"\xff\xd8\xff\xe0" + b"\x00\x10JFIF" + b"\xab" * 200 + b"\xff\xd9"
        with tempfile.TemporaryDirectory() as tmp:
            # 1-4 & 7: Auth, WS broadcast, fromSeat on room.ev, validation, confirming late upload, visit-scoped hydration
            app = host.create(
                Path(tmp) / "h1",
                {"google_client_id": "client-123", "dev": True},
                check_google=check,
                room_snap_rate=20,
                room_snap_window=60.0,
            )
            hub = app.state.rooms
            c_a, a = _signin_client(app, "tok-ann")
            c_b, b = _signin_client(app, "tok-bob")
            c_c, _c = _signin_client(app, "tok-cat")

            created = c_a.post("/api/rooms", json={"gameId": "x01", "displayName": "Ann"}).json()
            rid, code = created["id"], created["code"]
            assert c_b.post("/api/rooms/join", json={"code": code, "displayName": "Bob"}).status_code == 200
            assert c_a.post(f"/api/rooms/{rid}/start").status_code == 200

            sa, sb = Sock(), Sock()
            await hub.handle_message(a["id"], sa, json.dumps({"type": "room.sub", "roomId": rid}))
            await hub.handle_message(b["id"], sb, json.dumps({"type": "room.sub", "roomId": rid}))
            sa.sent.clear()
            sb.sent.clear()

            # Throw 3 darts as Ann (seat 0); verify room.ev includes fromSeat=0
            snap_ids_v1 = []
            for slot in range(3):
                await hub.handle_message(a["id"], sa, json.dumps({
                    "type": "room.act",
                    "roomId": rid,
                    "baseSeq": slot,
                    "ev": {"t": "dart", "seg": 20, "mult": 3, "x": 1.5, "y": 102.0},
                    "turnEnd": slot == 2,
                    "nextSeat": 1 if slot == 2 else 0,
                    "holdMs": 5000 if slot == 2 else 0,
                }))
                ev_msg = sa.sent[-1]
                assert ev_msg["type"] == "room.ev" and ev_msg["fromSeat"] == 0
                r = c_a.post(
                    f"/api/rooms/{rid}/snap?slot={slot}&seq={slot + 1}&seg=20&mult=3&x=1.5&y=102.0",
                    content=jpg,
                    headers={"Content-Type": "image/jpeg"},
                )
                assert r.status_code == 200, r.text
                meta = r.json()["snap"]
                assert meta["slot"] == slot and meta["fromSeat"] == 0 and meta["visitStart"] == 0
                snap_ids_v1.append(meta["snapId"])
                assert sa.sent[-1]["type"] == "room.snap" and sa.sent[-1]["snapId"] == meta["snapId"]
                assert sb.sent[-1]["type"] == "room.snap" and sb.sent[-1]["snapId"] == meta["snapId"]

            # GET returns exact JPEG bytes + image/jpeg for both members; non-member gets 403
            g_a = c_a.get(f"/api/rooms/{rid}/snap/{snap_ids_v1[0]}")
            assert g_a.headers["cache-control"] == "no-store"  # never onto a disk, a browser cache included
            assert g_a.status_code == 200 and g_a.content == jpg and g_a.headers["content-type"] == "image/jpeg"
            g_b = c_b.get(f"/api/rooms/{rid}/snap/{snap_ids_v1[2]}")
            assert g_b.status_code == 200 and g_b.content == jpg
            assert c_c.get(f"/api/rooms/{rid}/snap/{snap_ids_v1[0]}").status_code == 403
            assert c_c.post(f"/api/rooms/{rid}/snap?slot=0", content=jpg).status_code == 403

            # Non-throwing opponent (Bob) gets 403 when attempting to upload on Ann's turn
            assert c_b.post(f"/api/rooms/{rid}/snap?slot=0", content=jpg).status_code == 403

            # Validation: > 60 KB -> 413; non-JPEG or invalid slot -> 400
            too_big = b"\xff\xd8\xff" + b"\x00" * (rooms.SNAP_MAX_BYTES + 1)
            assert c_a.post(f"/api/rooms/{rid}/snap?slot=0", content=too_big).status_code == 413
            assert c_a.post(f"/api/rooms/{rid}/snap?slot=0", content=b"not-a-jpeg").status_code == 400
            assert c_a.post(f"/api/rooms/{rid}/snap?slot=-1", content=jpg).status_code == 400
            assert c_a.post(f"/api/rooms/{rid}/snap?slot=3", content=jpg).status_code == 400

            # Reconnect hydration during visit 1 hold: all 3 snaps included
            state_v1 = c_b.get(f"/api/rooms/{rid}").json()["room"]
            assert [s["snapId"] for s in state_v1["snaps"]] == snap_ids_v1

            # Handoff to Bob (seat 1) and Bob throws Dart 1 -> visit-scoped hydration excludes Ann's snaps
            await hub.handle_message(a["id"], sa, json.dumps({"type": "room.handoff", "roomId": rid}))
            await hub.handle_message(b["id"], sb, json.dumps({
                "type": "room.act",
                "roomId": rid,
                "baseSeq": 3,
                "ev": {"t": "dart", "seg": 19, "mult": 3},
                "turnEnd": False,
                "nextSeat": 1,
            }))
            r_b0 = c_b.post(f"/api/rooms/{rid}/snap?slot=0&seq=4&seg=19&mult=3", content=jpg)
            assert r_b0.status_code == 200
            b_snap0 = r_b0.json()["snap"]
            assert b_snap0["fromSeat"] == 1 and b_snap0["visitStart"] == 3
            state_v2 = c_a.get(f"/api/rooms/{rid}").json()["room"]
            assert [s["snapId"] for s in state_v2["snaps"]] == [b_snap0["snapId"]]

            # Bob throws winning dart -> confirming; late upload by Bob succeeds; confirm -> finished purges snaps
            await hub.handle_message(b["id"], sb, json.dumps({
                "type": "room.act",
                "roomId": rid,
                "baseSeq": 4,
                "ev": {"t": "dart", "seg": 20, "mult": 2},
                "turnEnd": True,
                "nextSeat": 0,
                "finished": True,
                "winnerSeat": 1,
            }))
            r_b_late = c_b.post(f"/api/rooms/{rid}/snap?slot=1&seq=5&seg=20&mult=2", content=jpg)
            assert r_b_late.status_code == 200, r_b_late.text
            late_id = r_b_late.json()["snap"]["snapId"]
            await hub.handle_message(a["id"], sa, json.dumps({
                "type": "room.confirm", "roomId": rid, "seq": 5, "winnerSeat": 1,
            }))
            assert rid not in hub._snaps
            assert c_a.get(f"/api/rooms/{rid}/snap/{late_id}").status_code == 404

            # Rematch purge: create new finished room via rematch, verify old room has no snaps
            # (Already purged on finish, also verify rematch clears any residual entry if present)
            hub._snaps[rid] = rooms.OrderedDict([("residual", {"id": "residual", "bytes": jpg, "slot": 0, "seq": 1,
                                                               "fromSeat": 0, "fromAccountId": a["id"], "visitStart": 0,
                                                               "seg": 20, "mult": 3, "x": None, "y": None, "ts": 1,
                                                               "created": time.time()})])
            await hub.handle_message(a["id"], sa, json.dumps({"type": "room.rematch", "roomId": rid, "accept": True}))
            await hub.handle_message(b["id"], sb, json.dumps({"type": "room.rematch", "roomId": rid, "accept": True}))
            assert rid not in hub._snaps
            new_rid = [m for m in sa.sent if m.get("type") == "room.rematch" and m.get("newRoom")][-1]["newRoom"]["id"]

            # 6. 12-snap ring buffer cap: 14 uploads evict oldest 2
            uploaded = []
            for i in range(14):
                resp = c_a.post(f"/api/rooms/{new_rid}/snap?slot={i % 3}", content=jpg)
                assert resp.status_code == 200, resp.text
                uploaded.append(resp.json()["snap"]["snapId"])
            assert c_a.get(f"/api/rooms/{new_rid}/snap/{uploaded[0]}").status_code == 404
            assert c_a.get(f"/api/rooms/{new_rid}/snap/{uploaded[1]}").status_code == 404
            for sid in uploaded[2:]:
                assert c_a.get(f"/api/rooms/{new_rid}/snap/{sid}").status_code == 200

            # TTL expiry in sweep_idle
            expired_id = uploaded[-1]
            hub._snaps[new_rid][expired_id]["created"] = time.time() - rooms.SNAP_TTL_SECONDS - 10.0
            await hub.sweep_idle()
            assert c_a.get(f"/api/rooms/{new_rid}/snap/{expired_id}").status_code == 404

            # Abandon (leave_room) purges remaining snaps
            assert new_rid in hub._snaps
            assert c_a.post(f"/api/rooms/{new_rid}/leave").status_code == 200
            assert new_rid not in hub._snaps
            assert c_a.get(f"/api/rooms/{new_rid}/snap/{uploaded[2]}").status_code == 404
            await hub.close()

            # 5. Sliding-window rate limit (room_snap_rate=3, room_snap_window=60.0)
            app2 = host.create(
                Path(tmp) / "h2",
                {"google_client_id": "client-123", "dev": True},
                check_google=check,
                room_snap_rate=3,
                room_snap_window=60.0,
            )
            hub2 = app2.state.rooms
            c_a2, _a2 = _signin_client(app2, "tok-ann")
            c_b2, _b2 = _signin_client(app2, "tok-bob")
            created2 = c_a2.post("/api/rooms", json={"gameId": "x01", "displayName": "Ann"}).json()
            rid2, code2 = created2["id"], created2["code"]
            assert c_b2.post("/api/rooms/join", json={"code": code2, "displayName": "Bob"}).status_code == 200
            for who in (_a2, _b2):  # both there, as the app is
                await hub2.handle_message(who["id"], Sock(), json.dumps({"type": "room.sub", "roomId": rid2}))
            assert c_a2.post(f"/api/rooms/{rid2}/start").status_code == 200
            for slot in range(3):
                assert c_a2.post(f"/api/rooms/{rid2}/snap?slot={slot}", content=jpg).status_code == 200
            assert c_a2.post(f"/api/rooms/{rid2}/snap?slot=0", content=jpg).status_code == 429
            await hub2.close()

    asyncio.run(run())


def test_profiles_and_forfeit():
    async def run():
        with tempfile.TemporaryDirectory() as tmp:
            app = host.create(Path(tmp), {"google_client_id": "client-123", "dev": True}, check_google=check)
            store, hub = app.state.store, app.state.rooms
            ca, ann = _signin_client(app, "tok-ann")
            cb, bob = _signin_client(app, "tok-bob")
            cc, _ = _signin_client(app, "tok-cat")
            a, b = ann["id"], bob["id"]
            path = f"/api/profiles/{b}"
            assert TestClient(app).get(path).status_code == 401
            assert ca.get(path).status_code == 404
            assert cb.get(path).json()["matches_done"] == 0
            for mode in ("one-sided", "edited", "confirmed", "finished"):
                r = await hub.create_room(ann, "x01")
                rid = r["id"]
                await hub.join_room(bob, r["code"])
                assert ca.get(path).status_code == 200 and cc.get(path).status_code == 404
                sa, sb = Sock(), Sock()
                for aid, sock in ((a, sa), (b, sb)):
                    await hub.handle_message(aid, sock, json.dumps({"type": "room.sub", "roomId": rid}))
                await hub.start_room(a, rid)
                ev = [{"t": "visit", "total": 100}]
                store.update_room(rid, log=ev, seq=1)
                if mode == "finished":
                    for _ in range(2):
                        store.update_room(rid, status="finished", winner_seat=1, code=None)
                    continue
                leg = json.dumps({"type": "room.leg", "roomId": rid, "seq": 1})
                await hub.handle_message(a, sa, leg)
                if mode != "one-sided":
                    await hub.handle_message(b, sb, leg)
                if mode == "edited":
                    ev = [{"t": "visit", "total": 60}]
                    store.update_room(rid, log=ev, seq=2)
                url = f"/api/rooms/{rid}/forfeit"
                assert cc.post(url).status_code == 403
                await hub.socket_left(b, sb)
                assert ca.post(url).status_code == 409
                seats = store.room(rid)["seats"]
                seats[1]["graceUntil"] = 1
                store.update_room(rid, seats=seats)
                result = ca.post(url).json()["room"]
                assert result["status"] == "abandoned" and result["log"] == ev
                assert result["winnerSeat"] == (0 if mode == "confirmed" else None)
                # Whoever loads it later is told who was missing, and why it ended.
                later = cb.get(f"/api/rooms/{rid}").json()["room"]
                assert (later["leftBy"], later["leftHow"]) == (b, "timeout")
                assert ca.post(url).status_code == 409
            assert ca.get(path).status_code == 404
            ca.post("/api/friends/request", json={"code": cb.get("/api/friends").json()["code"]})
            cb.post(f"/api/friends/{a}/accept")
            profile = ca.get(path).json()
            assert profile["matches_done"] == 1 and profile["matches_dnf"] == 3
            assert profile["h2h"] == {"won": 1, "lost": 1}
            own = ca.get(f"/api/profiles/{a}").json()
            assert own["matches_done"] == 2 and own["matches_dnf"] == 0
            cb.post(f"/api/friends/{a}/block")
            assert ca.get(path).status_code == 404
            await hub.close()
    asyncio.run(run())


def test_result_counted_once_and_forfeit_dnf():
    def seat(i, acct):
        return {"seat": i, "controllerAccountId": acct["id"], "displayName": acct["nickname"], "isGuest": False,
                "inputMode": "manual", "ready": True, "connected": True}

    def profile(store, aid):
        with store.connect() as c:
            row = c.execute("SELECT * FROM account_profiles WHERE account_id=?", (aid,)).fetchone()
            return dict(row) if row else None

    def snapshot(store):
        with store.connect() as c:
            return ([tuple(r) for r in c.execute("SELECT * FROM account_profiles ORDER BY account_id")],
                    [tuple(r) for r in c.execute("SELECT * FROM online_wins ORDER BY winner,loser")])

    with tempfile.TemporaryDirectory() as tmp:
        store = hoststore.Store(Path(tmp))
        ann = store.create_account("g-1", "Ann", False)
        bob = store.create_account("g-2", "Bob", False)
        seats = [seat(0, ann), seat(1, bob)]

        # finished twice: counted once
        r = store.create_room(ann["id"], "x01", {"start": 501}, seats)
        store.update_room(r["id"], seats=seats)
        store.update_room(r["id"], status="finished", winner_seat=0, code=None)
        first = snapshot(store)
        assert profile(store, ann["id"])["matches_done"] == 1 and first[1] == [(ann["id"], bob["id"], 1)]
        store.update_room(r["id"], status="finished", winner_seat=0, code=None)
        assert snapshot(store) == first

        # even with the status guard out of the way, the marker holds
        with store.connect() as c:
            c.execute("UPDATE online_matches SET status='playing' WHERE id=?", (r["id"],))
        store.update_room(r["id"], status="finished", winner_seat=0, code=None)
        assert snapshot(store) == first

        # a synced copy of the same match leaves the host's reputation tables alone
        from tests import test_accountsync as acs
        with acs.pair() as (home, acct):
            records = acs.changes(acct)["records"]
            acs.take(home, records)
        assert snapshot(store) == first

        # forfeit: quitter gets a dnf only, the stayer is handled as before
        r2 = store.create_room(ann["id"], "x01", {"start": 501}, seats)
        store.update_room(r2["id"], status="abandoned", winner_seat=0, code=None, quitter=bob["id"])
        store.update_room(r2["id"], status="abandoned", winner_seat=0, code=None, quitter=bob["id"])
        pb, pa = profile(store, bob["id"]), profile(store, ann["id"])
        assert pb["matches_dnf"] == 1 and pb["matches_done"] == 1  # done from the finished room only
        assert pa["matches_done"] == 2 and pa["matches_dnf"] == 0
        for p in (pa, pb):
            assert p["avg_3d"] is None and p["turn_pace_s"] is None and p["zombie_wave"] is None
        assert not list(Path(tmp).rglob("darts.db"))


def test_leaver_is_remembered():
    async def run():
        with tempfile.TemporaryDirectory() as tmp:
            app = host.create(Path(tmp), {"google_client_id": "client-123", "dev": True}, check_google=check)
            hub = app.state.rooms
            ca, ann = _signin_client(app, "tok-ann")
            cb, bob = _signin_client(app, "tok-bob")
            r = await hub.create_room(ann, "x01")
            await hub.join_room(bob, r["code"])
            assert (await hub.get_room(ann["id"], r["id"]))["leftBy"] is None
            await hub.start_room(ann["id"], r["id"])
            assert cb.post(f"/api/rooms/{r['id']}/leave").status_code == 200
            later = ca.get(f"/api/rooms/{r['id']}").json()["room"]
            assert (later["status"], later["leftBy"], later["leftHow"]) == ("abandoned", bob["id"], "left")
            assert later["winnerSeat"] is None
            # A host closing a lobby is not somebody leaving a match.
            r = await hub.create_room(ann, "x01")
            await hub.join_room(bob, r["code"])
            await hub.leave_room(ann["id"], r["id"])
            assert cb.get(f"/api/rooms/{r['id']}").json()["room"]["leftBy"] is None
            await hub.close()
    asyncio.run(run())
    # A database made before these columns existed gains them.
    with tempfile.TemporaryDirectory() as tmp:
        store = hoststore.Store(Path(tmp))
        with store.connect() as c:
            c.execute("ALTER TABLE online_matches DROP COLUMN left_by")
            c.execute("ALTER TABLE online_matches DROP COLUMN left_how")
        store = hoststore.Store(Path(tmp))
        ann = store.create_account("g-1", "Ann", False)
        room = store.create_room(ann["id"], "x01", {}, [])
        assert room["leftBy"] is None and room["leftHow"] is None


def test_first_throw_choices_and_bull_off():
    """Who throws first: host, random or closest to the bull, refereed by the server."""
    async def run():
        with tempfile.TemporaryDirectory() as tmp:
            app = host.create(Path(tmp), {"google_client_id": "client-123", "dev": True}, check_google=check)
            store, hub = app.state.store, app.state.rooms
            ca, ann = _signin_client(app, "tok-ann")
            cb, bob = _signin_client(app, "tok-bob")
            a, b = ann["id"], bob["id"]
            sa, sb = Sock(), Sock()

            async def room(first=None, game="x01"):
                opts = {"start": 501, **({"first": first} if first else {})}
                r = await hub.create_room(ann, game, opts)
                await hub.join_room(bob, r["code"])
                for aid, sock in ((a, sa), (b, sb)):
                    await hub.handle_message(aid, sock, json.dumps({"type": "room.sub", "roomId": r["id"]}))
                await hub.start_room(a, r["id"])
                return r["id"]

            async def throw(aid, sock, rid, rnd, seg, mult, x=None, y=None, **extra):
                ev = {"t": "dart", "seg": seg, "mult": mult}
                if x is not None:
                    ev.update(x=x, y=y)
                sock.sent.clear()
                await hub.handle_message(aid, sock, json.dumps(
                    {"type": "room.bull.dart", "roomId": rid, "round": rnd, "ev": ev, **extra}))
                return [m for m in sock.sent if m["type"] == "room.err"]

            async def done(rid):
                for aid in (a, b):
                    if store.active_room_for(aid):
                        await hub.leave_room(aid, rid)

            seats = lambda rid: [s["controllerAccountId"] for s in store.room(rid)["seats"]]
            unfinished = lambda aid: ca.get(f"/api/profiles/{aid}").json()["matches_dnf"] if aid == a \
                else cb.get(f"/api/profiles/{aid}").json()["matches_dnf"]

            # A room made before the setting, and "host": the first seat throws first, at once.
            for first in (None, "host"):
                rid = await room(first)
                assert store.room(rid)["status"] == "playing" and store.room(rid)["bull"] is None
                assert seats(rid) == [a, b] and store.room(rid)["turnSeat"] == 0
                await done(rid)
            # Random: the server picks, and the picked seat is moved to the front.
            picked = rooms.secrets.randbelow
            rooms.secrets.randbelow = lambda n: 1 if n == 2 else picked(n)
            try:
                rid = await room("random")
            finally:
                rooms.secrets.randbelow = picked
            assert store.room(rid)["status"] == "playing" and seats(rid) == [b, a]
            assert [s["seat"] for s in store.room(rid)["seats"]] == [0, 1]
            await done(rid)

            before = (unfinished(a), unfinished(b))
            # Closest to the bull: nobody plays yet, and the first dart stays hidden.
            rid = await room("bull")
            assert store.room(rid)["status"] == "lobby" and store.room(rid)["bull"]["round"] == 1
            assert await throw(a, sa, rid, 1, 20, 1, 0.0, 40.0) == []
            seen = [m["room"]["bull"] for m in sb.sent if m["type"] == "room.state"][-1]
            assert seen["thrown"] == [a] and seen["last"] == {} and "mine" not in seen and "held" not in seen
            assert cb.get(f"/api/rooms/{rid}").json()["room"]["bull"].get("mine") is None
            assert ca.get(f"/api/rooms/{rid}").json()["room"]["bull"]["mine"]["y"] == 40.0  # back after a reload
            assert cb.post("/api/rooms/join", json={"code": store.room(rid)["code"]}).json()["room"]["bull"].get("held") is None
            # Nobody claims a result, throws twice, or throws for a round that isn't on.
            assert (await throw(a, sa, rid, 1, 25, 2, 0.0, 0.0))[0]["code"] == "bull_dart"
            assert (await throw(b, sb, rid, 7, 25, 2, 0.0, 0.0))[0]["code"] == "bull_dart"
            sb.sent.clear()
            await hub.handle_message(b, sb, json.dumps({"type": "room.act", "roomId": rid, "baseSeq": 0,
                                                        "ev": {"t": "dart", "seg": 20, "mult": 1}}))
            assert sb.sent[-1]["code"] == "not_playing"
            for change in (hub.start_room(a, rid), hub.manage_seats(ann, rid, "add_local", "Guest")):
                try:
                    await change
                except rooms.RoomConflict:
                    pass
                else:
                    raise AssertionError("the lobby is closed while they throw")
            # Level (same distance to the millimetre): both throw again; the claim of a winner is ignored.
            assert await throw(b, sb, rid, 1, 5, 1, 40.0, 0.0, winner=b) == []
            bull = store.room(rid)["bull"]
            assert bull["round"] == 2 and bull["again"] and bull["thrown"] == [] and set(bull["last"]) == {a, b}
            # Typed darts with no position: the 25 ring beats a miss, and the winner throws first.
            assert await throw(a, sa, rid, 2, 0, 0) == []
            assert await throw(b, sb, rid, 2, 25, 1) == []
            r = store.room(rid)
            assert (r["status"], r["turnSeat"], r["bull"]["done"], r["bull"]["winner"]) == ("playing", 0, True, b)
            assert seats(rid) == [b, a] and r["log"] == []
            for sock in (sa, sb):  # both are told who won
                assert [m for m in sock.sent if m["type"] == "room.state"][-1]["room"]["bull"]["winner"] == b
            # Play again: no second throw-off, and the other one starts.
            store.update_room(rid, status="finished", code=None)
            for aid, sock in ((a, sa), (b, sb)):
                await hub.handle_message(aid, sock, json.dumps({"type": "room.rematch", "roomId": rid, "accept": True}))
            again = [m for m in sa.sent if m["type"] == "room.rematch" and "newRoom" in m][-1]["newRoom"]
            assert again["status"] == "playing" and again["bull"] is None
            assert [s["controllerAccountId"] for s in again["seats"]] == [a, b]
            await done(again["id"])

            # Leaving during the throw-off: nobody wins, and nobody has a match left unfinished.
            before = (unfinished(a), unfinished(b))
            for quitter, client in ((b, cb), (a, ca)):
                rid = await room("bull")
                assert client.post(f"/api/rooms/{rid}/leave").status_code == 200
                r = store.room(rid)
                assert (r["status"], r["leftBy"], r["winnerSeat"]) == ("abandoned", quitter, None)
            assert (unfinished(a), unfinished(b)) == before

            # A disconnect: the other's dart stands; once the grace time is up the match can be ended.
            rid = await room("bull")
            await throw(a, sa, rid, 1, 25, 2, 0.0, 0.0)
            await hub.socket_left(b, sb)
            seat = store.room(rid)["seats"][1]
            assert seat["connected"] is False and seat["graceUntil"]
            assert ca.post(f"/api/rooms/{rid}/forfeit").status_code == 409
            await hub.handle_message(b, sb, json.dumps({"type": "room.sub", "roomId": rid}))  # back in time
            assert store.room(rid)["bull"]["thrown"] == [a] and "graceUntil" not in store.room(rid)["seats"][1]
            await hub.socket_left(b, sb)
            held = store.room(rid)["seats"]
            held[1]["graceUntil"] = 1
            store.update_room(rid, seats=held)
            r = ca.post(f"/api/rooms/{rid}/forfeit").json()["room"]
            assert (r["status"], r["leftBy"], r["leftHow"], r["winnerSeat"]) == ("abandoned", b, "timeout", None)
            assert (unfinished(a), unfinished(b)) == before

            # Not two players on two boards: the match just starts.
            r = await hub.create_room(ann, "x01", {"first": "bull"})
            await hub.manage_seats(ann, r["id"], "add_local", "Guest")
            await hub.start_room(a, r["id"])
            assert store.room(r["id"])["status"] == "playing" and store.room(r["id"])["bull"] is None
            await hub.close()
    asyncio.run(run())


def test_bell_invites_wait_until_the_room_goes():
    """An invite waits for somebody away or in a match, and goes when answered, started or closed."""
    async def run():
        with tempfile.TemporaryDirectory() as tmp:
            app = host.create(Path(tmp), {"google_client_id": "client-123", "dev": True}, check_google=check)
            store, hub = app.state.store, app.state.rooms
            ca, ann = _signin_client(app, "tok-ann")
            cb, bob = _signin_client(app, "tok-bob")
            cc, cat = _signin_client(app, "tok-cat")
            a, b, c = ann["id"], bob["id"], cat["id"]
            for other, client in ((ann, ca), (cat, cc)):
                other["code"] = client.get("/api/friends").json()["code"]
                cb.post("/api/friends/request", json={"code": other["code"]})
                client.post(f"/api/friends/{b}/accept")
            waiting = lambda: cb.get("/api/invites").json()["invites"]
            assert TestClient(app).get("/api/invites").status_code == 401 and waiting() == []
            sb = Sock()

            async def invited(who=ann, **opts):
                r = await hub.create_room(who, "x01", {"start": 301, **opts})
                await hub.invite_friend(who, r["id"], b)
                return r

            # Bob is away (no socket) when it is sent; it waits for him.
            r = await invited()
            got = waiting()
            assert [(i["roomId"], i["code"], i["gameId"], i["opts"]["start"], i["from"]["nickname"]) for i in got] == [
                (r["id"], r["code"], "x01", 301, "Ann")]
            assert got[0]["sentAt"] > 0 and ca.get("/api/invites").json()["invites"] == []
            # A second friend's comes first: newest at the top.
            r2 = await invited(cat)
            assert [i["roomId"] for i in waiting()] == [r2["id"], r["id"]]
            # In a match of his own it still waits.
            await hub.socket_joined(b, sb)
            mine = await hub.create_room(bob, "x01")
            await hub.manage_seats(bob, mine["id"], "add_local", "Guest")
            await hub.start_room(b, mine["id"])
            assert len(waiting()) == 2
            await hub.leave_room(b, mine["id"])
            # Declined: gone, and the sender hears.
            assert cb.post(f"/api/rooms/{r2['id']}/invite/decline").status_code == 200
            assert [i["roomId"] for i in waiting()] == [r["id"]]
            # Accepted: gone.
            await hub.join_room(bob, r["code"])
            assert waiting() == []
            await hub.leave_room(a, r["id"])
            # The room closes, or starts without him: gone, and he is told which.
            for why, end in (("closed", lambda rid: hub.leave_room(a, rid)), ("started", lambda rid: hub.start_room(a, rid))):
                r = await invited()
                await hub.manage_seats(ann, r["id"], "add_local", "Guest")
                sb.sent.clear()
                await end(r["id"])
                assert {"type": "invite-gone", "roomId": r["id"], "why": why} in sb.sent
                assert waiting() == []
                if why == "started":
                    await hub.leave_room(a, r["id"])
            r = await invited()
            await hub.sweep_idle(idle_ms=-1000)
            assert store.room(r["id"])["status"] == "abandoned" and waiting() == []
            # Blocked, either way round, is never shown.
            r = await invited()
            assert len(waiting()) == 1
            cb.post(f"/api/friends/{a}/block")
            assert waiting() == []
            await hub.invite_friend(ann, r["id"], b)
            assert waiting() == []
            await hub.close()
    asyncio.run(run())


def test_abandoned_rooms_reach_both_players():
    """Void before Leg 1, forfeit after it: each player is handed the room once, with the log kept."""
    def seat(i, acct):
        return {"seat": i, "controllerAccountId": acct["id"], "displayName": acct["nickname"], "isGuest": False,
                "inputMode": "manual", "ready": True, "connected": True}

    def profile(store, aid):
        with store.connect() as c:
            row = c.execute("SELECT * FROM account_profiles WHERE account_id=?", (aid,)).fetchone()
            return dict(row) if row else {"matches_done": 0, "matches_dnf": 0}  # (no row: untouched)

    def wins(store):
        with store.connect() as c:
            return [tuple(r) for r in c.execute("SELECT * FROM online_wins ORDER BY winner,loser")]

    log = [{"t": "dart", "seg": 20, "mult": 1, "ts": 1000}, {"t": "dart", "seg": 5, "mult": 1, "ts": 1001}]
    with tempfile.TemporaryDirectory() as tmp:
        store = hoststore.Store(Path(tmp))
        ann = store.create_account("g-1", "Ann", False)
        bob = store.create_account("g-2", "Bob", False)
        seats = [seat(0, ann), seat(1, bob)]

        def end(winner):
            r = store.create_room(ann["id"], "x01", {"start": 501}, seats)
            store.update_room(r["id"], seats=seats, log=log, seq=1)
            store.update_room(r["id"], status="abandoned", winner_seat=winner, code=None, quitter=bob["id"])
            for who in (ann, bob):
                got = [x for x in store.pending_rooms_for(who["id"]) if x["id"] == r["id"]]
                assert len(got) == 1 and got[0]["status"] == "abandoned" and got[0]["winnerSeat"] == winner
                assert got[0]["log"] == log
                store.ack_room(r["id"], who["id"])
                assert not [x for x in store.pending_rooms_for(who["id"]) if x["id"] == r["id"]]

        end(None)  # before Leg 1 ended: void, only the quitter is marked
        assert profile(store, bob["id"])["matches_dnf"] == 1 and profile(store, bob["id"])["matches_done"] == 0
        assert profile(store, ann["id"])["matches_dnf"] == 0 and profile(store, ann["id"])["matches_done"] == 0
        assert wins(store) == []
        end(0)  # after it: the stayer wins
        assert profile(store, ann["id"])["matches_done"] == 1 and wins(store) == [(ann["id"], bob["id"], 1)]
        assert profile(store, bob["id"])["matches_dnf"] == 2


def test_profile_career_tier():
    with tempfile.TemporaryDirectory() as tmp:
        app = host.create(Path(tmp), {"google_client_id": "client-123", "dev": True}, check_google=check)
        client, ann = _signin_client(app, "tok-ann")
        path = f"/api/profiles/{ann['id']}"
        guest = str(client.post("/api/players", json={"name": "Guest"}).json()["id"])

        def sync(careers, resets=None):
            value = {"careers": careers, "careerResets": resets or {}}
            assert client.put("/api/settings/settings", json={"value": value}).status_code == 200
            return client.get(path).json()["career_tier"]

        assert sync({guest: {"tier": 4}}) is None
        mine = next(str(p["id"]) for p in client.get("/api/players").json() if p["name"] == ann["nickname"])
        assert sync({guest: {"tier": 4}, mine: {"tier": 1}}) == "County Circuit"
        assert sync({mine: {"tier": 4, "saved": 2}}, {mine: 1}) == "World Championship"
        assert sync({mine: {"tier": 4, "saved": 2}}, {mine: 2}) is None
        for tier in (-1, 5, True, "Pro Tour", {"tier": 1}):
            assert sync({mine: {"tier": tier}}) is None


def main():
    test_result_counted_once_and_forfeit_dnf()
    test_leaver_is_remembered()
    test_bell_invites_wait_until_the_room_goes()
    test_first_throw_choices_and_bull_off()
    test_abandoned_rooms_reach_both_players()
    test_profile_career_tier()
    test_profiles_and_forfeit()
    test_validate_ev()
    test_room_options_are_plain_values()
    test_a_room_is_for_a_game_the_app_has()
    test_half_an_emoji_never_breaks_the_room()
    test_a_line_that_goes_or_talks_nonsense_is_no_error_of_the_site()
    test_hoststore_rooms()
    asyncio.run(test_http_and_ws())
    test_rate_limits_sweep_and_broken_socket()
    test_opid_dedupe_and_since_seq()
    test_grace_confirm_and_dispute()
    asyncio.run(test_ws_silence_timeout())
    test_pending_rooms_and_ack()
    test_phase1_visithold_undo_and_edit()
    test_phase2_and_phase3_correction_protocol()
    test_input_badge_reverification_and_reactions()
    test_football_seats()
    test_multi_seat_local_guests_and_authority()
    test_room_from_before_options_were_checked()
    test_seeded_zombies_and_rematch_handoff()
    test_friend_code_lazy_and_rotate()
    test_friend_request_accept_decline_remove()
    test_friend_block_silent_drop_and_unblock()
    test_blocked_player_cannot_join_by_code()
    test_friend_presence_privacy_and_transitions()
    test_friend_rate_limits_and_account_delete()
    test_room_chat_ring_limits_auth_and_purge()
    test_room_webrtc_signaling_and_ice_config()
    test_room_dart_closeup_snaps_and_purge()
    print("online tests ok")


if __name__ == "__main__":
    main()
