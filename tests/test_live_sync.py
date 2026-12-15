# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only

"""Account data signalled live, both ways, against a real running host: a write on the site tells the
helper ("changed") and the account's apps ("synced"); a round that took records in tells the home
server's apps. Without the helper's line the 60 s round (here 2 s) still catches up.
Run: python -m tests.test_live_sync"""
import asyncio
import json
import tempfile
import threading
import time
from pathlib import Path

import httpx2 as httpx
import websockets
from fastapi.testclient import TestClient

from server import accountsync, app, db, relay, report
from tests.test_accountsync_link import column, until
from tests.test_link import free_port, start_host


def site_app(port, cookie, seen):
    """An app of the account, open on the site: what it hears goes to `seen`, until it is stopped."""
    stop = threading.Event()

    async def listen():
        async with websockets.connect(f"ws://127.0.0.1:{port}/ws", additional_headers={"Cookie": f"ds_session={cookie}"}) as ws:
            while not stop.is_set():
                try:
                    seen.append(json.loads(await asyncio.wait_for(ws.recv(), 0.2)))
                except asyncio.TimeoutError:
                    pass
    thread = threading.Thread(target=lambda: asyncio.run(listen()), daemon=True)
    thread.start()
    return lambda: (stop.set(), thread.join(5))


def kinds(seen, kind):
    return [m for m in seen if m.get("type") == kind]


def main():
    with tempfile.TemporaryDirectory() as tmp:
        tmp = Path(tmp)
        port = free_port()
        base = f"http://127.0.0.1:{port}"
        app.CONFIG_PATH = tmp / "config.json"  # never this install's own, nor its reports
        report.DIR = tmp / "reports"
        app.host_override = base
        db.init(tmp / "home.db")
        host_app, stop_host = start_host(tmp / "site", port)
        nudged = []
        real_nudge = app.nudge_sync
        app.nudge_sync = lambda: (nudged.append(time.monotonic()), real_nudge())  # the link is built with this
        ann = httpx.Client(base_url=base, timeout=40)
        with TestClient(app.app, base_url="http://localhost") as home:
            try:
                run(tmp, port, ann, home, host_app, nudged)
            finally:
                app.nudge_sync = real_nudge
                app.stop_link()
                stop_host()
    print("OK")


def run(tmp, port, ann, home, host_app, nudged):
    account = ann.post("/auth/google", json={"credential": "x"}).json()["account"]["id"]
    theirs = host_app.state.store.account_db(account)
    me = home.post("/api/players", json={"name": "Annie"}).json()["id"]
    r = home.post("/api/link/pair")
    assert ann.post("/api/pair/claim", json={"code": r.json()["code"]}).json() == {"ok": True}
    until(lambda: app.the_link and app.the_link.connected)
    assert home.post("/api/link/holder", json={"holder": me, "upload_past": False}).status_code == 200
    assert home.post("/api/link/players", json={"holder": me, "pairs": []}).status_code == 200
    time.sleep(1.5)  # the first round is over

    # the site's app and the home server's app are open
    mine = []
    stop_mine = site_app(port, ann.cookies.get("ds_session"), mine)
    home_heard = []

    def listen_home():
        with home.websocket_connect("/ws") as ws:
            while not done.is_set():
                home_heard.append(ws.receive_json())
    done = threading.Event()
    reader = threading.Thread(target=listen_home, daemon=True)
    reader.start()
    until(lambda: kinds(mine, "hello") and kinds(home_heard, "hello"))
    sent_before = len(nudged)

    # a write on the site: the helper is told, the home server is nudged, the person is at home within seconds
    began = time.monotonic()
    assert ann.post("/api/players", json={"name": "Cleo"}).status_code == 200
    assert ann.post("/api/players", json={"name": "Dee"}).status_code == 200
    until(lambda: len(nudged) > sent_before, 8)
    until(lambda: "Cleo" in column(None, "SELECT name FROM players") and "Dee" in column(None, "SELECT name FROM players"), 15)
    assert time.monotonic() - began < 15
    until(lambda: kinds(mine, "synced"))  # the site's own apps hear it too
    time.sleep(1.5)
    assert len(kinds(mine, "synced")) == 1, mine  # two writes of a moment, one poke (debounced)
    # ... and the home server's app is told it took records in
    until(lambda: kinds(home_heard, "synced"), 10)

    # a write at home reaches the site, whose app hears it
    kept = len(kinds(mine, "synced"))
    assert home.post("/api/players", json={"name": "Eve"}).status_code == 200
    until(lambda: "Eve" in column(theirs, "SELECT name FROM players"), 15)
    until(lambda: len(kinds(mine, "synced")) > kept, 10)

    # no line between them: the minute's round (2 s here) still catches the site's write up
    app.the_link.stop()
    until(lambda: not app.the_link.connected)
    accountsync.EVERY = 2
    app.start_sync()
    sent_before = len(nudged)
    assert ann.post("/api/players", json={"name": "Fay"}).status_code == 200
    until(lambda: "Fay" in column(None, "SELECT name FROM players"), 15)
    assert len(nudged) == sent_before  # nothing nudged it: the round did it

    done.set()
    app._synced_here()  # one more message, to let the reading thread see it is over
    reader.join(10)
    stop_mine()
    # the relay alone: nobody ever connected, a poke is quietly nothing
    relay.Relay().poke("nobody")


if __name__ == "__main__":
    main()
