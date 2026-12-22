# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only

"""Account sync from the home server (accountsync.py, app.py) against a real running host.
Run: python -m tests.test_accountsync_link"""
import asyncio
import json
import tempfile
import time
from pathlib import Path

import httpx2 as httpx
from fastapi.testclient import TestClient

from server import accountsync, app, db, report, share, syncdata
from tests.test_link import free_port, start_host


def until(fn, seconds=10):
    end = time.monotonic() + seconds
    while not fn():
        assert time.monotonic() < end, "waited too long"
        time.sleep(0.05)


def game(started: int, *players: int) -> dict:
    return {"seq": 1, "game_id": "x01", "game_name": "X01", "opts": {"start": 101}, "log": [], "started": started,
            "players": list(players), "winner": 0, "duration": 9000,
            "throws": [{"player": i, "round": 1, "seg": 20, "mult": 1, "ts": started + i} for i in range(len(players))]}


def column(path, sql: str) -> list:
    with db.at(path), db.connect() as c:
        return [r[0] for r in c.execute(sql)]


def matches(path=None) -> list:
    return column(path, "SELECT id FROM matches ORDER BY id")


def darts(path=None) -> list:
    return column(path, "SELECT id FROM dart_sets ORDER BY id")


def main():
    with tempfile.TemporaryDirectory() as tmp:
        tmp = Path(tmp)
        port = free_port()
        base = f"http://127.0.0.1:{port}"
        app.CONFIG_PATH = tmp / "config.json"  # never this install's own, nor its reports
        report.DIR = tmp / "reports"
        app.host_override = base
        db.init(tmp / "home.db")
        accountsync.PAGE = 2  # several pages for a handful of games
        host_app, stop = start_host(tmp / "site", port)
        site = {"app": host_app, "stop": stop}  # restarted part-way
        call = share.call

        def watched(url, token, method, body=None, **kw):
            sent.extend((body or {}).get("records") or [])
            return call(url, token, method, body, **kw)

        sent, share.call = [], watched  # everything the home server pushes
        ann = httpx.Client(base_url=base, timeout=40)
        with TestClient(app.app, base_url="http://localhost") as home:
            try:
                run(tmp, port, base, site, ann, home)
                text = json.dumps(sent)
                assert '"kind": "name"' in text and "Bea" in text  # every player goes, by name and shared id; no local ids
            finally:
                share.call = call
                app.stop_link()
                site["stop"]()
    print("OK")


def run(tmp, port, base, site, ann, home):
    account = ann.post("/auth/google", json={"credential": "x"}).json()["account"]["id"]
    theirs = site["app"].state.store.account_db(account)
    site_holder = ann.get("/api/players").json()[0]["id"]
    me = home.post("/api/players", json={"name": "Annie"}).json()["id"]  # to take the account's name, "Ann"
    bea = home.post("/api/players", json={"name": "Bea"}).json()["id"]

    def save(match_id, started):
        assert home.put(f"/api/matches/{match_id}", json=game(started, me, bea)).status_code == 200

    def nickname():
        return ann.get("/api/me").json()["account"]["nickname"]

    def player(path, pid) -> str:
        return column(path, f"SELECT name FROM players WHERE id = {pid}")[0]

    def both_called():
        return player(None, me), player(theirs, site_holder), nickname()

    def rename_home(name):
        assert home.patch(f"/api/players/{me}", json={"name": name}).status_code == 200

    def rename_site(name, account_player=True):
        r = ann.patch("/api/me", json={"nickname": name, "player": account_player})
        assert r.status_code == 200, r.text

    def pair(body=None):
        r = home.post("/api/link/pair", json=body) if body else home.post("/api/link/pair")
        assert r.status_code == 200, r.text
        assert ann.post("/api/pair/claim", json={"code": r.json()["code"]}).json() == {"ok": True}
        until(lambda: app.the_link and app.the_link.connected)

    def choice():
        said = home.get("/api/link").json()
        return said["holder"], said["holder_name"], said["chosen"], said["last_sync"]

    def confirm(pairs=()):
        """The linking screen's last step: who is the account here, and who is the same as whom."""
        r = home.post("/api/link/players", json={"holder": me, "pairs": [list(p) for p in pairs]})
        assert r.status_code == 200, r.text
        assert app.config["link"]["everyone"] is True and not r.json()["needs_confirm"]

    def names(path):
        return column(path, "SELECT name FROM players WHERE standin IS NULL AND archived = 0 ORDER BY name")

    def uid_here(path, name):
        return column(path, f"SELECT uid FROM players WHERE name = '{name}'")[0]

    def flags(path):
        with db.at(path), db.connect() as c:
            got = db.get_settings().get("settings") or {}
            names_of = {str(i): n for i, n in c.execute("SELECT id, name FROM players")}
            return {names_of[k]: v for k, v in (got.get("flags") or {}).items()}

    def count(path, table):
        return column(path, f"SELECT COUNT(*) FROM {table}")[0]

    def unpair():
        assert home.delete("/api/link").json() == {"ok": True}
        assert app.the_link is None and app.the_sync is None and app.config["link"] is None
        assert ann.get("/api/me").json()["helper"] is None  # the site was told

    assert home.post("/api/link/holder", json={"holder": me}).status_code == 409
    assert home.post("/api/link/pair", json={"holder": 999}).status_code == 400

    # paired without saying who: nothing is synced
    pair()
    save("before", 1000)
    time.sleep(1)
    assert app.the_sync is None and set(app.config["link"]) == {"token"} and matches(theirs) == []
    assert choice() == (None, None, False, None)  # paired, nobody asked yet
    assert home.post("/api/link/holder", json={"holder": 999}).status_code == 400

    # named afterwards: still not synced until the people are confirmed, and it says so
    assert home.post("/api/link/holder", json={"holder": me, "upload_past": False}).status_code == 200
    time.sleep(1.5)
    assert app.the_sync is None and matches(theirs) == [] and "everyone" not in app.config["link"]
    assert home.get("/api/link").json()["needs_confirm"] is True
    # the linking screen lists the account's people (the account's players only, ids shared)
    both = home.get("/api/link/players").json()
    listed = both["account"]
    assert [(p["name"], p["bot"], p["archived"]) for p in listed] == [("Ann", None, False)], listed
    assert [p.get("own") for p in listed] == [True], listed  # the account's own player is marked
    assert [(p["uid"], p["id"], p["bot"], p["archived"]) for p in both["home"] if p["id"] == me] == [(column(None, f"SELECT uid FROM players WHERE id = {me}")[0], me, None, False)], both["home"]
    assert both["home"] and not any("own" in p for p in both["home"])
    assert home.post("/api/link/players", json={"holder": 999, "pairs": []}).status_code == 400
    # confirmed: the past goes up too (R349); a saved match prompts a round (the next is a minute off)
    confirm()
    time.sleep(1.5)  # the first round is over
    assert home.put("/api/darts/home-set", json={"player": me, "name": "Home darts", "grams": 23}).status_code == 200
    save("home-1", 2000)
    until(lambda: matches(theirs) == ["before", "home-1"] and darts(theirs) == ["home-set"], 12)
    assert "Bea" in names(theirs)  # every player goes, not only the account's
    assert app.config["link"]["push"] > 0
    until(lambda: app.config["link"].get("last_sync"))
    assert choice()[:3] == (me, "Ann", True) and abs(choice()[3] - time.time()) < 60
    assert both_called() == ("Ann", "Ann", "Ann") and "name_first" in app.config["link"]
    assert app.config["link"]["name_first"] is False

    # made on the site: comes down
    accountsync.EVERY, accountsync.SETTLE = 0.3, 0.1
    assert ann.put("/api/darts/site-set", json={"player": site_holder, "name": "Site darts", "grams": 22}).status_code == 200
    assert ann.put("/api/matches/site-1", json=game(3000, site_holder)).status_code == 200
    app.nudge_sync()  # out of the minute's wait
    until(lambda: matches() == ["before", "home-1", "site-1"] and darts() == ["home-set", "site-set"])
    time.sleep(1)  # more rounds change nothing
    assert matches(theirs) == ["before", "home-1", "site-1"] and darts(theirs) == ["home-set", "site-set"]

    # every kind, both ways: a player, a flag, a board, a tournament made on either side
    def set_flag(client, pid, code):
        cur = dict(client.get("/api/settings").json().get("settings") or {})
        cur["flags"] = {**(cur.get("flags") or {}), str(pid): code}
        assert client.put("/api/settings/settings", json={"value": cur}).status_code == 200

    assert home.post("/api/players", json={"name": "Cyd"}).status_code == 200
    assert ann.post("/api/players", json={"name": "Dax"}).status_code == 200
    cyd_home = column(None, "SELECT id FROM players WHERE name = 'Cyd'")[0]
    assert home.put("/api/boards/home-board", json={"brand": "Hbrand", "created": 1}).status_code == 200
    cup = {"seq": 1, "name": "Home cup", "created": 7000, "finished": None, "abandoned": False, "winner": None,
           "data": {"rounds": 1, "entrants": [{"id": me, "name": "Ann"}, {"id": bea, "name": "Bea"}],
                    "slots": [{"a": me, "b": bea, "winner": None}]}}
    assert home.put("/api/tournaments/t-home", json=cup).status_code == 200
    assert ann.put("/api/boards/site-board", json={"brand": "Sbrand", "created": 2}).status_code == 200
    dax_site = column(theirs, "SELECT id FROM players WHERE name = 'Dax'")[0]
    until(lambda: {"Cyd", "Dax"} <= set(names(theirs)) and {"Cyd", "Dax"} <= set(names(None)), 15)
    # Set each side's flag after players settle so a raw settings PUT cannot race with a
    # background sync and accidentally overwrite the other side's freshly-synced flag.
    set_flag(home, cyd_home, "GB")
    until(lambda: flags(theirs).get("Cyd") == "GB", 15)
    set_flag(ann, dax_site, "FR")
    until(lambda: flags(theirs).get("Cyd") == "GB" and flags(None).get("Dax") == "FR", 15)
    until(lambda: column(theirs, "SELECT id FROM boards ORDER BY id") == column(None, "SELECT id FROM boards ORDER BY id")
          and {"home-board", "site-board"} <= set(column(None, "SELECT id FROM boards")), 15)  # (each side had a board of its own)
    until(lambda: column(theirs, "SELECT id FROM tournaments") == ["t-home"], 15)
    time.sleep(1)  # one copy each, however many rounds
    assert count(None, "boards") == count(theirs, "boards") == 4
    assert count(None, "tournaments") == count(theirs, "tournaments") == 1
    assert [n for n in names(None) if n in ("Cyd", "Dax", "Bea")] == ["Bea", "Cyd", "Dax"]  # one of each

    # renamed on either side; on the site it is the nickname that is edited
    rename_home("Annabel")
    until(lambda: both_called() == ("Annabel", "Annabel", "Annabel"))
    rename_site("Ann B", account_player=False)  # paired: the account's player is renamed all the same
    until(lambda: both_called() == ("Ann B", "Ann B", "Ann B"))
    # a name another player on the site has: the account's player is told apart, the account keeps the name
    assert ann.post("/api/players", json={"name": "Zed"}).status_code == 200
    rename_home("Zed")
    until(lambda: both_called() == ("Zed", "Zed (2)", "Zed"))
    time.sleep(1)
    assert both_called() == ("Zed", "Zed (2)", "Zed")

    # the site can't be reached for a while, and both sides go on playing
    site["stop"]()
    rename_home("Ann")
    save("home-2", 4000)
    with db.at(theirs):
        db.save_match("site-2", game(5000, site_holder))
    time.sleep(2.5)
    assert app.the_sync and "home-2" not in matches(theirs) and "site-2" not in matches()
    site["app"], site["stop"] = start_host(tmp / "site", port)
    both = ["home-1", "home-2", "site-1", "site-2"]
    until(lambda: matches(theirs) == ["before", *both] and matches() == ["before", *both], 40)
    until(lambda: both_called() == ("Ann", "Ann", "Ann"))
    revs = f"SELECT name_rev FROM players WHERE id = {me}", f"SELECT name_rev FROM players WHERE id = {site_holder}"
    once = column(None, revs[0]), column(theirs, revs[1])
    time.sleep(1)
    assert once == (column(None, revs[0]), column(theirs, revs[1])) and once[0] == once[1]

    def seats(match_id):
        return column(None, f"SELECT player_id FROM match_players WHERE match_id = '{match_id}' ORDER BY position")

    assert seats("home-1") == [me, bea]  # its echo from the site changed nothing

    # unpaired and paired again, the past too: still one of each
    unpair()
    assert matches() == ["before", *both]  # everything stays
    pair({"holder": me, "upload_past": True})
    time.sleep(1)
    assert app.the_sync is None and home.get("/api/link").json()["needs_confirm"] is True  # not marked: not synced
    confirm()
    everything = ["before", *both]
    until(lambda: matches(theirs) == everything)
    time.sleep(1)
    assert matches() == everything and matches(theirs) == everything
    assert darts() == darts(theirs) == ["home-set", "site-set"]
    assert len(names(None)) == len(names(theirs))  # exactly one copy of each person
    assert count(None, "boards") == count(theirs, "boards") == 4
    for path in (None, theirs):
        counts = column(path, "SELECT COUNT(*) FROM throws GROUP BY match_id ORDER BY match_id")
        assert counts == [2, 2, 2, 1, 1], counts
    assert seats("home-1") == [me, bea]

    # without the past, asked for as the pairing is made
    unpair()
    save("unpaired", 6000)
    rename_site("Player")  # an account whose sign-in gave no name: the name here goes up
    with db.at(theirs):
        assert syncdata.holder_name(site_holder) == "Player"
    pair({"holder": me})
    confirm()
    until(lambda: both_called() == ("Ann", "Ann", "Ann"))
    until(lambda: app.the_sync)
    save("after", 7000)
    until(lambda: "after" in matches(theirs) and "unpaired" in matches(theirs))  # the past always goes (R349)

    # a pairing saved before names were synced (no name_first, the cursor past the account's
    # name): a first sync, so the default name doesn't win for being the later one
    app.stop_sync()
    rename_site("Player")
    old = {k: v for k, v in app.config["link"].items() if k != "name_first"}
    app.config["link"] = {**old, "pull": 10**9}
    app.save_config()
    app.load_config()
    assert app.config["link"] == {**old, "name_first": True, "pull": 0}
    app.start_sync()
    until(lambda: both_called() == ("Ann", "Ann", "Ann"))

    # cameras only: the pairing stays, the sync stops, and that is remembered as a choice
    token = app.config["link"]["token"]
    r = home.post("/api/link/holder", json={"holder": None})
    assert r.status_code == 200, r.text
    assert app.the_sync is None and app.config["link"] == {"token": token, "holder": None}
    assert choice() == (None, None, True, None) and r.json()["paired"]
    save("cameras-only", 8000)
    time.sleep(1)
    assert "cameras-only" not in matches(theirs)

    # disconnected on the site: forgotten here, the games kept
    token, kept = app.config["link"]["token"], matches()
    assert ann.delete("/api/helper").json() == {"ok": True}
    until(lambda: app.config["link"] is None and app.the_sync is None and app.the_link is None)
    assert matches() == kept and not home.get("/api/link").json()["paired"]

    # the sync alone, told 401: it stops, says so once, and saves nothing
    gone, saved = [], []
    sync = accountsync.Sync(base, token, me, {"push": 0, "pull": 0}, saved.append, lambda: gone.append(1))
    asyncio.run(asyncio.wait_for(sync.run(), 5))
    assert gone == [1] and saved == []


if __name__ == "__main__":
    main()
