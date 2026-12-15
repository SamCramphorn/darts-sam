# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only

"""Try account sync with a throwaway home server and hosted site on this computer.

  sync_try.py seed-account --site URL --email E   sign in; two more players, one game and a set of darts on the account
  sync_try.py seed-home --home URL                players Holder, Second and Shared (a name the account has too),
                                                  flags, a set of darts, a board, games; sharing off
  sync_try.py status --home URL --site URL --email E   what each side holds: players, darts, boards, duplicates
  sync_try.py headless --dir D                         start both, seed, pair and check the lot (PASS/FAIL):
                                                  upload, live changes both ways within 10 s, host down and
                                                  back, disconnect, link again with nothing doubled

The servers are the ones already running (see docs/hosting.md), except for
`headless`, which starts its own in --dir (a throwaway folder, wiped at its start).
Only addresses on this computer are accepted, and never port 8001. The site
must be a dev one, which prints its sign-in codes: typed here when asked, or
read from a file of the host's output (--host-log)."""
import argparse
import json
import os
import re
import shutil
import socket
import sqlite3
import subprocess
import sys
import time
import uuid
from contextlib import contextmanager
from pathlib import Path
from urllib.parse import urlsplit

import httpx2 as httpx

ROOT = Path(__file__).resolve().parent.parent
TRY = None  # headless --dir
LOCAL = ("127.0.0.1", "localhost", "::1")


def check_local(url: str) -> str:
    """A real server is never seeded: not one elsewhere, not the one on 8001."""
    parts = urlsplit(url or "")
    if parts.hostname not in LOCAL or parts.port in (None, 8001):
        sys.exit(f"{url}: only a throwaway server on this computer (with its port, and not 8001).")
    return url.rstrip("/")


def client(url: str) -> httpx.Client:
    return httpx.Client(base_url=check_local(url), timeout=40, trust_env=False)


def call(c: httpx.Client, method: str, path: str, body=None):
    r = c.request(method, path, json=body)
    if r.status_code >= 300:
        sys.exit(f"{method} {c.base_url}{path}: {r.status_code} {r.text}")
    return r.json()


def until(fn, what: str, seconds: float = 30):
    end = time.monotonic() + seconds
    while not fn():
        if time.monotonic() > end:
            raise AssertionError(f"waited {seconds:g}s for {what}")
        time.sleep(0.3)


# ---------- the account ----------

def printed_code(log: Path, email: str) -> str | None:
    """The newest sign-in code the host has printed for this address."""
    found = re.findall(rf"--- email to {re.escape(email)} ---\s+Your Darts S\.A\.M sign-in code is (\d{{3}}) (\d{{3}})",
                       log.read_text(errors="replace"))
    return "".join(found[-1]) if found else None


def sign_in(c: httpx.Client, email: str, host_log: Path | None = None, session: Path | None = None):
    email = email.lower()
    if session and session.exists():
        c.cookies.update(json.loads(session.read_text()))
        if call(c, "GET", "/api/me")["account"]:
            return
        c.cookies.clear()
    before = host_log.read_text(errors="replace").count(f"email to {email}") if host_log else 0
    call(c, "POST", "/auth/email/start", {"email": email})
    if host_log:
        until(lambda: host_log.read_text(errors="replace").count(f"email to {email}") > before
              and printed_code(host_log, email), "the code in the host's output", 10)
        code = printed_code(host_log, email)
    else:
        try:
            code = input("Sign-in code (printed in the host's terminal): ")
        except EOFError:
            sys.exit("No code typed. Give --host-log, a file of the host's output.")
    call(c, "POST", "/auth/email", {"email": email, "code": code})
    if session:
        session.write_text(json.dumps(dict(c.cookies)))


def account_holder(site: httpx.Client) -> int:
    """The account's own player: the one called by its nickname, made with it."""
    name = call(site, "GET", "/api/me")["account"]["nickname"]
    players = call(site, "GET", "/api/players")
    return next((p for p in players if p["name"] == name), players[0])["id"]


# ---------- games ----------

def game(players: list, darts: list, ago_minutes: int) -> dict:
    """A finished game of 101, won by the first player in two visits."""
    visits = [(0, 1, [(17, 3), (10, 1), (20, 2)])]  # 51 + 10 + 40
    if len(players) > 1:
        visits = [(0, 1, [(17, 3)]), (1, 1, [(20, 1), (5, 1), (1, 1)]), (0, 2, [(10, 1), (20, 2)])]
    started = int(time.time() * 1000) - ago_minutes * 60_000
    throws, log = [], []
    for player, round_, hits in visits:
        for seg, mult in hits:
            throws.append({"player": player, "round": round_, "seg": seg, "mult": mult,
                           "ts": started + 5000 * len(throws)})
            log.append({"t": "dart", "seg": seg, "mult": mult})
        log.append({"t": "next"})
    return {"seq": 1, "game_id": "x01", "game_name": "X01", "opts": {"start": 101}, "log": log, "started": started,
            "players": players, "darts": darts, "winner": 0, "finished": True, "duration": 90000,
            "throws": throws}


def save_game(c: httpx.Client, body: dict, match_id: str | None = None) -> str:
    match_id = match_id or f"try-{uuid.uuid4().hex[:12]}"
    call(c, "PUT", f"/api/matches/{match_id}", body)
    return match_id


def seed_account(site: httpx.Client) -> str:
    """Two players besides the account's own ("Shared" is a name the home server has too; "Site only"),
    one game played on the site, with darts of its own. Returns the game's id."""
    me = account_holder(site)
    for name in ("Shared", "Site only"):
        call(site, "POST", "/api/players", {"name": name})
    darts = f"try-site-{uuid.uuid4().hex[:8]}"  # a set's id is its own, across accounts and homes
    call(site, "PUT", f"/api/darts/{darts}", {"player": me, "name": "Site darts", "grams": 22})
    return save_game(site, game([me], [darts], 90))


def seed_home(home: httpx.Client) -> dict:
    """Holder, Second and Shared: two games between Holder and Second and one of Second's alone, a flag, a set
    of darts and a board."""
    call(home, "PUT", "/api/share", {"on": False})
    names = [p["name"] for p in call(home, "GET", "/api/players")]
    if "Holder" in names or "Second" in names:
        sys.exit("Already seeded: there is a Holder or a Second here. Start on an empty folder.")
    holder = call(home, "POST", "/api/players", {"name": "Holder"})["id"]
    second = call(home, "POST", "/api/players", {"name": "Second"})["id"]
    call(home, "POST", "/api/players", {"name": "Shared"})
    call(home, "PUT", "/api/settings/settings", {"value": {"flags": {str(holder): "GB"}}})
    call(home, "PUT", "/api/boards/try-home-board", {"brand": "Home board", "created": 1})
    darts = f"try-home-{uuid.uuid4().hex[:8]}"
    call(home, "PUT", f"/api/darts/{darts}", {"player": holder, "name": "Home darts", "grams": 23})
    together = [save_game(home, game([holder, second], [darts, None], ago)) for ago in (60, 45)]
    alone = save_game(home, game([second], [None], 30))
    return {"holder": holder, "second": second, "darts": darts, "together": together, "alone": alone}


# ---------- what each side holds ----------

def match_ids(c: httpx.Client) -> list:
    return [m["id"] for m in call(c, "GET", "/api/matches?limit=200")]


def held(c: httpx.Client, player: int) -> dict:
    """A player's games, figures and sets of darts, as that server tells them."""
    stats = call(c, "GET", f"/api/players/{player}/stats")
    return {"games": sum(g["played"] for g in stats["games"]), "won": sum(g["won"] for g in stats["games"]),
            **{k: stats[k] for k in ("darts", "misses", "trebles", "doubles", "bulls")},
            "sets": sorted((d["name"], d["grams"]) for d in call(c, "GET", "/api/darts") if d["player"] == player)}


def home_holder(home: httpx.Client) -> int:
    holder = call(home, "GET", "/api/link")["holder"]
    if holder is None:  # not paired, or not any more
        holder = next((p["id"] for p in call(home, "GET", "/api/players") if p["name"] == "Holder"), None)
    if holder is None:
        sys.exit("No account holder on the home server, and no player called Holder.")
    return holder


def people(c: httpx.Client) -> dict:
    """What a server holds apart from games: its players, sets of darts and boards, and how many names are
    there twice (the same person made twice, if sync did its work wrongly)."""
    names = [p["name"] for p in call(c, "GET", "/api/players")]
    return {"players": len(names), "darts": len(call(c, "GET", "/api/darts")), "boards": len(call(c, "GET", "/api/boards")),
            "duplicates": len(names) - len(set(names))}


def status(home: httpx.Client, site: httpx.Client):
    ours, theirs = held(home, home_holder(home)), held(site, account_holder(site))
    at_home, at_site = match_ids(home), match_ids(site)
    here, there = people(home), people(site)
    print(f"home:    {here['players']} players, {here['darts']} dart sets, {here['boards']} boards, "
          f"{here['duplicates']} duplicate names")
    print(f"account: {there['players']} players, {there['darts']} dart sets, {there['boards']} boards, "
          f"{there['duplicates']} duplicate names")
    print(f"home:    holder's matches {ours['games']} (of {len(at_home)} here), dart sets {len(ours['sets'])}, "
          f"darts thrown {ours['darts']}")
    print(f"account: matches {theirs['games']}, dart sets {len(theirs['sets'])}, darts thrown {theirs['darts']}")
    print(f"duplicate match ids: {len(at_home) - len(set(at_home)) + len(at_site) - len(set(at_site))}")


# ---------- headless ----------

def port_free(port: int):
    with socket.socket() as s:
        if s.connect_ex(("127.0.0.1", port)) == 0:
            sys.exit(f"Port {port} is in use. Stop what is on it, or name another.")


@contextmanager
def server(module: str, args: list, log: Path, url: str, env: dict | None = None):
    """One of the two, as its own program; yields a function that stops it."""
    with log.open("a") as out:
        proc = subprocess.Popen([sys.executable, "-u", "-m", module, *args], cwd=ROOT, stdout=out,
                                stderr=subprocess.STDOUT, env={**os.environ, **(env or {})})

    def stop():
        if proc.poll() is None:
            proc.terminate()
            try:
                proc.wait(10)
            except subprocess.TimeoutExpired:
                proc.kill()
                proc.wait()

    def answering() -> bool:
        if proc.poll() is not None:
            raise AssertionError(f"{module} stopped: see {log}")
        try:
            return httpx.get(url, timeout=2, trust_env=False).status_code == 200
        except httpx.HTTPError:
            return False

    try:
        until(answering, f"{module} to answer")
        yield stop
    finally:
        stop()


def passed(what: str):
    print(f"PASS  {what}", flush=True)


def headless(host_port: int, home_port: int, folder: Path):
    global TRY
    TRY = folder.resolve()
    assert TRY != ROOT and ROOT not in TRY.parents or ".run" in TRY.parts, "use a throwaway folder"
    check_local(f"http://127.0.0.1:{host_port}"), check_local(f"http://127.0.0.1:{home_port}")
    port_free(host_port)
    port_free(home_port)
    shutil.rmtree(TRY, ignore_errors=True)
    (TRY / "home").mkdir(parents=True)
    settings, host_log, home_log = TRY / "host.json", TRY / "host.log", TRY / "home.log"
    site_url, home_url = f"http://127.0.0.1:{host_port}", f"http://127.0.0.1:{home_port}"
    settings.write_text(json.dumps({"google_client_id": "sync-try.apps.googleusercontent.com",
                                    "site": site_url, "admins": [], "dev": True}))
    host_args = ["--port", str(host_port), "--data", str(TRY / "host"), "--settings", str(settings)]
    home_args = ["--no-cameras", "--bind", "127.0.0.1", "--port", str(home_port),
                 "--db", str(TRY / "home" / "data" / "dartssam.db"), "--host", site_url]
    home_env = {"DARTSSAM_HOME": str(TRY / "home"), "DARTSSAM_UPDATES": ""}

    def start_host():
        return server("server.host", host_args, host_log, f"{site_url}/api/me")

    step = "start the two servers"
    try:
        with server("server.app", home_args, home_log, f"{home_url}/api/link", home_env) as _, \
                client(site_url) as site, client(home_url) as home:
            with start_host() as stop_host:
                assert call(home, "GET", "/api/link")["host"] == site_url, "the home server points elsewhere"
                passed(step)

                step = "seed the account (email sign-in, one game, one set of darts)"
                sign_in(site, "try@example.com", host_log)
                site_game = seed_account(site)
                passed(step)

                step = "seed the home server (Holder, Second, three games, sharing off)"
                seeded = seed_home(home)
                passed(step)

                step = "pair, claim the code, confirm the people (Shared is one person) and upload everything"
                code = call(home, "POST", "/api/link/pair")["code"]
                call(site, "POST", "/api/pair/claim", {"code": code})
                until(lambda: call(home, "GET", "/api/link")["connected"], "the pairing")
                listed = call(home, "GET", "/api/link/players")["account"]
                account_shared = next(p["id"] for p in listed if p["name"] == "Shared")
                with sqlite3.connect(f"file:{TRY / 'home' / 'data' / 'dartssam.db'}?mode=ro", uri=True) as conn:
                    home_shared = conn.execute("SELECT uid FROM players WHERE name = 'Shared'").fetchone()[0]
                call(home, "POST", "/api/link/players", {"holder": seeded["holder"], "pairs": [[home_shared, account_shared]]})
                assert not call(home, "GET", "/api/link")["needs_confirm"], "still needs confirming"
                passed(step)

                step = "each side has the other's games, stats and darts"
                holder, me = seeded["holder"], account_holder(site)
                shared = at_home = sorted([*seeded["together"], seeded["alone"], site_game])  # everyone's games go up

                def agree() -> bool:
                    return (sorted(match_ids(site)) == shared and sorted(match_ids(home)) == at_home
                            and held(site, me) == held(home, holder) and len(held(site, me)["sets"]) == 2)
                until(agree, "both sides to hold the same")
                passed(f"{step}: account {len(shared)} games, home {len(at_home)}")

                step = "everyone, the board and the flag are on both sides once"
                until(lambda: people(home) == people(site) and people(home)["players"] == 4, "the same people on both sides")
                assert people(home) == people(site), f"{people(home)} / {people(site)}"  # (each side also made its own board)
                assert people(home)["duplicates"] == 0 and people(home)["darts"] == 2, people(home)
                assert "Home board" in [b["brand"] for b in call(site, "GET", "/api/boards")], "the board didn't arrive"
                assert call(site, "GET", "/api/settings")["settings"]["flags"][str(me)] == "GB", "the flag didn't arrive"
                passed(f"{step}: {people(home)}")

                step = "live: each side's change reaches the other within 10 s"
                site_second = next(x["id"] for x in call(site, "GET", "/api/players") if x["name"] == "Second")
                site_only = next(x["id"] for x in call(site, "GET", "/api/players") if x["name"] == "Site only")
                site_darts = next(d["id"] for d in call(site, "GET", "/api/darts") if d["name"] == "Site darts")
                site_board = next(b["id"] for b in call(site, "GET", "/api/boards") if b["brand"] != "Home board")
                call(home, "PATCH", f"/api/players/{seeded['second']}", {"name": "Second renamed"})
                call(site, "PATCH", f"/api/players/{site_only}", {"name": "Site renamed"})
                call(home, "PUT", "/api/settings/settings", {"value": {"flags": {str(holder): "GB", str(seeded["second"]): "FR"}}})
                call(site, "PUT", "/api/settings/settings", {"value": {"flags": {str(me): "US", str(site_second): "FR"}}})
                call(home, "PUT", f"/api/darts/{seeded['darts']}", {"player": holder, "name": "Home darts", "grams": 24})
                call(site, "PUT", f"/api/darts/{site_darts}", {"player": me, "name": "Site darts", "grams": 25})
                call(home, "PUT", "/api/boards/try-home-board", {"brand": "Home board two", "created": 1})
                call(site, "PUT", f"/api/boards/{site_board}", {"brand": "Site board two"})
                names = lambda c: {p["name"] for p in call(c, "GET", "/api/players")}
                sets = lambda c: {(d["name"], d["grams"]) for d in call(c, "GET", "/api/darts")}
                until(lambda: {"Second renamed", "Site renamed"} <= names(site) and {"Second renamed", "Site renamed"} <= names(home),
                      "both renames on both sides", 10)
                until(lambda: call(site, "GET", "/api/settings")["settings"]["flags"].get(str(site_second)) == "FR"
                      and call(home, "GET", "/api/settings")["settings"]["flags"].get(str(holder)) == "US", "both flags", 10)
                until(lambda: {("Home darts", 24), ("Site darts", 25)} <= sets(site) and sets(site) == sets(home), "both darts edits", 10)
                until(lambda: {"Home board two", "Site board two"} <= {b["brand"] for b in call(site, "GET", "/api/boards")}
                      and {"Home board two", "Site board two"} <= {b["brand"] for b in call(home, "GET", "/api/boards")},
                      "both board edits", 10)
                passed(step)

                step = "stop the host, play a game at home"
                stop_host()
                late = game([holder, seeded["second"]], [seeded["darts"], None], 0)
                late_id = save_game(home, late)
                time.sleep(4)  # a round that finds the site gone
                assert late_id in match_ids(home), "the game isn't at home"
                passed(step)

            step = "restart the host: the game arrives, once"
            with start_host():
                until(lambda: late_id in match_ids(site), "the game at the site", 90)
                save_game(home, late, late_id)  # the same copy again: prompts one more round
                time.sleep(6)
                shared = at_home = sorted([*shared, late_id])
                assert sorted(match_ids(site)) == shared, f"at the site: {match_ids(site)}"
                assert sorted(match_ids(home)) == at_home, f"at home: {match_ids(home)}"
                assert held(site, me) == held(home, holder), f"{held(site, me)} != {held(home, holder)}"
                passed(step)
                status(home, site)

                step = "disconnect: both copies stay"
                copies = held(home, holder), held(site, me), people(home), people(site)
                call(home, "DELETE", "/api/link")
                assert not call(home, "GET", "/api/link")["paired"], "still paired"
                until(lambda: call(site, "GET", "/api/me")["helper"] is None, "the site to forget the computer")
                assert (held(home, holder), held(site, me), people(home), people(site)) == copies, "figures changed"
                assert sorted(match_ids(home)) == at_home and sorted(match_ids(site)) == shared, "games changed"
                passed(step)

                step = "link again: nothing doubled"
                code = call(home, "POST", "/api/link/pair")["code"]
                call(site, "POST", "/api/pair/claim", {"code": code})
                until(lambda: call(home, "GET", "/api/link")["connected"], "the pairing again")
                listed = call(home, "GET", "/api/link/players")["account"]
                account_shared = next(p["id"] for p in listed if p["name"] == "Shared")
                call(home, "POST", "/api/link/players", {"holder": holder, "pairs": [[home_shared, account_shared]]})
                assert not call(home, "GET", "/api/link")["needs_confirm"], "still needs confirming"
                until(lambda: people(home) == people(site) and held(site, me) == held(home, holder), "agreement after linking again")
                time.sleep(6)  # a round or two more, in case something doubles late
                assert people(home) == people(site) == copies[2], f"{people(home)} / {people(site)} (was {copies[2]})"
                assert people(home)["duplicates"] == 0, people(home)
                assert sorted(match_ids(home)) == at_home and sorted(match_ids(site)) == shared, "games changed"
                assert held(home, holder) == held(site, me), f"{held(home, holder)} != {held(site, me)}"
                passed(step)
    except (AssertionError, SystemExit, httpx.HTTPError) as e:
        print(f"FAIL  {step}: {e}", flush=True)
        sys.exit(1)
    print("All passed.")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="command", required=True)
    for name in ("seed-account", "seed-home", "status", "headless"):
        p = sub.add_parser(name)
        if name in ("seed-home", "status"):
            p.add_argument("--home", required=True, metavar="URL")
        if name in ("seed-account", "status"):
            p.add_argument("--site", required=True, metavar="URL")
            p.add_argument("--email", required=True)
            p.add_argument("--host-log", type=Path, help="a file of the host's output, to read the code from")
            p.add_argument("--session", type=Path, help="keep the sign-in in this file, and use it again")
        if name == "headless":
            p.add_argument("--host-port", type=int, default=8611)
            p.add_argument("--home-port", type=int, default=8612)
            p.add_argument("--dir", type=Path, required=True, help="throwaway folder, wiped at start")
    args = ap.parse_args()
    if args.command == "headless":
        return headless(args.host_port, args.home_port, args.dir)
    if args.command == "seed-home":
        with client(args.home) as home:
            seeded = seed_home(home)
        print(f"Seeded: Holder, Second and Shared, a flag, Home darts, a board, "
              f"{len(seeded['together'])} games between Holder and Second, 1 of Second's alone; sharing off.")
        return
    with client(args.site) as site:
        sign_in(site, args.email, args.host_log, args.session)
        if args.command == "seed-account":
            seed_account(site)
            print(f"Seeded the account of {args.email}: players Shared and Site only, 1 game and Site darts.")
        else:
            with client(args.home) as home:
                status(home, site)


if __name__ == "__main__":
    main()
