# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only

"""Everything an account has here, as one zip its owner can download (host.py,
GET /api/me/export): JSON files, the achievement photos, and a README.

Of other people it says only what the account's owner sees on screen: names, and
the matches, tournaments and leagues they were in together. No account ids, no
sign-ins, no codes to join or pair with, no tokens (DROPPED, and the columns chosen).

The file is written to disk a row at a time, never held in memory, and has no
name on the disk: it is gone when it has been sent, or if the server stops. It is
beside the databases, since a server's /tmp may be memory.
"""
import json
import shutil
import tempfile
import zipfile

from . import db, hoststore, onlineform, photos, playerreports, tournaments

ROOM_LEFT = 500 * 2**20  # bytes that must stay free on the disk
# Left out wherever they turn up in what the app or the host saved.
DROPPED = {"accountId", "account_id", "controllerAccountId", "hostId", "host_id", "leftBy", "syncedAccounts",
           "code", "token", "secret", "password", "credential"}
LIVE = ("room", "there", "busy", "canPlay", "canSettle")  # of a tournament's or league's match: true only this minute

README = """Your data from Darts S.A.M

profile.json      your account: name, when you joined, how you sign in, email choices, online totals
friends.json      your friends, requests and people you blocked, by the name they show
players.json      the players on your account and their stats
matches.json      every game saved, with each dart
online_rooms.json online matches of the last days (the site deletes them after a week)
{form}room_invites.json invites to an online room you have not answered yet
gear.json         darts and boards
settings.json     the app's settings, career progress included
tournaments.json  tournaments played on your devices, and online ones
leagues.json      online leagues, and invitations to them
activity.json     notes the app and the site kept on how the app was used
feedback.json     feedback you sent
reports.json      problem reports you sent: what you wrote, not the camera pictures
player_reports.json  reports you sent about another player: the reason and what you wrote
photos/           pictures of the board kept with achievements: photos/<game's id>/<visit>.jpg

Times are milliseconds since 1 January 1970, UTC.

Not in here: the pictures in your problem reports (they are deleted after 60 days),
your sign-ins, your friend code, and the number or fingerprint that stands for you
at Google, Apple, Facebook or your email. Games a device has not sent to the site
yet are not here either.
"""
FORM = """online_averages.json  what you threw in the finished legs of your online 501 matches: your online average comes from them.
                  It goes by about your last 600 darts, and older matches are deleted
stars_given.json  the stars you gave after matches against a random opponent (those you were given are in profile.json,
                  as a mean and from how many people: it is a day behind and moves three people at a time, so that it
                  doesn't show who gave what)
"""  # (in the README while averages and stars are kept, or if there are any: _has_form)


class NoRoom(Exception):
    pass


def clean(v):
    """What was saved, without the keys in DROPPED, however deep."""
    if isinstance(v, dict):
        return {k: clean(x) if isinstance(x, (dict, list)) else x for k, x in v.items() if k not in DROPPED}
    return [clean(x) if isinstance(x, (dict, list)) else x for x in v] if isinstance(v, list) else v


def _bytes(v, indent=1) -> bytes:
    return json.dumps(v, ensure_ascii=False, indent=indent).encode("utf-8", "replace")


def _list(z, name: str, items):
    """A JSON list, written as its items come, a line each."""
    with z.open(name, "w", force_zip64=True) as f:
        f.write(b"[")
        for i, item in enumerate(items):
            f.write((b",\n" if i else b"\n") + _bytes(clean(item), None))
        f.write(b"\n]\n")


def _one(z, name: str, value):
    z.writestr(name, _bytes(clean(value)))


def build(store, cups, seasons, account_id: str, invites: list[dict]):
    """The zip, as an open file at its start; the caller closes it. NoRoom if the disk is too full.
    cups, seasons: the tournaments' and leagues' services. invites: to a room, waiting for this account's answer
    (rooms.pending_invites, as the bell shows them: none that a block hides)."""
    path = store.account_db(account_id)
    pictures = sorted(photos.folder(path).glob("*/*.jpg"))
    need = path.stat().st_size + sum(p.stat().st_size for p in pictures if p.is_file())
    if shutil.disk_usage(store.folder).free < need + ROOM_LEFT:
        raise NoRoom
    out = tempfile.TemporaryFile(dir=store.folder)
    try:
        with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
            form = _has_form(store, account_id)
            z.writestr("README.txt", README.format(form=FORM if form else ""))
            _host(z, store, cups, seasons, account_id, _own_games(z, path), form)
            _one(z, "room_invites.json", [{"from": i["from"]["nickname"], "game": i["gameId"], "options": i["opts"],
                                         "sent": i["sentAt"]} for i in invites])
            for p in pictures:
                try:
                    z.write(p, f"photos/{p.parent.name}/{p.name}", zipfile.ZIP_STORED)
                except FileNotFoundError:
                    pass  # its game was deleted meanwhile
        out.seek(0)
        return out
    except BaseException:
        out.close()
        raise


# ---------- the account's own database (db.py) ----------
def _own_games(z, path) -> list[dict]:
    """Writes what is in it, and gives back the tournaments played on the account's devices."""
    with db.at(path):
        with db.connect() as c:
            c.execute("BEGIN")  # one moment's picture of it, whatever is saved meanwhile
            _list(z, "players.json", _players(c))
            _list(z, "matches.json", _matches(c))
        _one(z, "gear.json", {"darts": db.list_darts(), "boards": db.list_boards()})
        _one(z, "settings.json", db.get_settings())
        return db.list_tournaments()


def _players(c):
    for p in c.execute("SELECT * FROM players WHERE standin IS NULL ORDER BY id"):
        darts = c.execute(
            "SELECT COUNT(*) AS thrown, COALESCE(SUM(mult = 0), 0) AS misses, COALESCE(SUM(mult = 3), 0) AS trebles, "
            "COALESCE(SUM(mult = 2 AND seg <> 25), 0) AS doubles, COALESCE(SUM(seg = 25), 0) AS bulls, MIN(ts) AS first "
            "FROM throws WHERE player_id = ? AND COALESCE(src, '') <> 'visit'", (p["id"],)).fetchone()  # as db.stats
        games = c.execute(
            f"SELECT m.game_name AS game, COUNT(*) AS played, {db._WIN_COUNT}, MIN(m.duration) AS best_ms, "
            f"SUM({db.PLAYED_MS}) AS total_ms FROM match_players mp JOIN matches m ON m.id = mp.match_id "
            "WHERE mp.player_id = ? AND m.finished IS NOT NULL GROUP BY m.game_id ORDER BY played DESC, m.game_id",
            (p["id"],)).fetchall()
        yield {**db._player(p), "created": p["created"], "removed": bool(p["archived"]),
               "stats": {"darts": dict(darts), "games": [dict(g) for g in games]}}


def _matches(c):
    for m in c.execute("SELECT * FROM matches ORDER BY started, id"):
        seats = c.execute("SELECT mp.player_id, mp.darts, p.name, p.standin FROM match_players mp "
                          "JOIN players p ON p.id = mp.player_id WHERE mp.match_id = ? ORDER BY mp.position", (m["id"],)).fetchall()
        name = {s["player_id"]: db._shown_name(s["name"], s["standin"]) for s in seats}
        throws = c.execute("SELECT player_id, round, seg, mult, x, y, src, bust, ts FROM throws WHERE match_id = ? ORDER BY id", (m["id"],))
        yield {"id": m["id"], "game": m["game_name"], "options": json.loads(m["opts"]), "started": m["started"],
               "finished": m["finished"], "duration": m["duration"], "board": m["board"],
               "players": [{"name": name[s["player_id"]], "darts": s["darts"]} for s in seats],
               "winner": name.get(m["winner_id"]),
               "darts": [{"player": name.get(t["player_id"]), **{k: t[k] for k in t.keys() if k != "player_id"}} for t in throws],
               "log": json.loads(m["log"])}


# ---------- the site's records (hoststore.py) ----------
def _has_form(store, account_id: str) -> bool:
    """Whether the file has online averages and stars in it (onlineform.py): what was kept is in it even once that is off."""
    with store.connect() as c:
        return store.online_form or bool(c.execute(
            "SELECT EXISTS (SELECT 1 FROM online_averages WHERE account_id = :me) OR EXISTS "
            "(SELECT 1 FROM online_ratings WHERE :me IN (rater_id, rated_id))", {"me": account_id}).fetchone()[0])


def _host(z, store, cups, seasons, account_id: str, played_here: list[dict], form: bool):
    now = db.now_ms()
    with store.connect() as c:
        c.execute("BEGIN")
        _one(z, "profile.json", _profile(c, store, account_id, form))
        _list(z, "activity.json", ({"ts": r["ts"], "kind": r["kind"], "detail": json.loads(r["detail"])} for r in c.execute(
            "SELECT ts, kind, detail FROM events WHERE account_id = ? ORDER BY ts, id", (account_id,))))
        _list(z, "feedback.json", ({"ts": r["ts"], "text": r["text"], "detail": hoststore._json(r["detail"])} for r in c.execute(
            "SELECT ts, text, detail FROM feedback WHERE account_id = ? ORDER BY ts, id", (account_id,))))
        _list(z, "reports.json", (dict(r) for r in c.execute(
            "SELECT id, ts, bytes, expected, note, summary FROM reports WHERE account_id = ? ORDER BY ts, id", (account_id,))))
        if form:
            _list(z, "online_averages.json", ({"match": r["room_id"], "ended": r["ts"], "legs": r["legs"], "points": r["points"], "darts": r["darts"],
                                               "average": round(r["points"] / r["darts"] * 3, 2) if r["darts"] else None} for r in c.execute(
                "SELECT * FROM online_averages WHERE account_id = ? ORDER BY ts, rowid", (account_id,))))
            _list(z, "stars_given.json", ({"match": r["room_id"], "given": r["ts"], "stars": r["stars"]} for r in c.execute(
                "SELECT room_id, ts, stars FROM online_ratings WHERE rater_id = ? ORDER BY ts, rowid", (account_id,))))
        # Never one about them, nor the chat and the match kept with theirs: the site added those, and the chat others wrote.
        _list(z, "player_reports.json", ({"ts": r["ts"], "player": r["reported_name"], "game": r["game_id"],
                                          "reason": playerreports.REASONS.get(r["reason"], r["reason"]), "text": r["text"]} for r in c.execute(
            "SELECT ts, reported_name, game_id, reason, text FROM player_reports WHERE reporter_id = ? ORDER BY ts, id", (account_id,))))
        _list(z, "online_rooms.json", _rooms(c, account_id))
        cup_ids = [r["id"] for r in c.execute(
            "SELECT id FROM online_tournaments WHERE organiser_id = ? OR id IN "
            f"(SELECT tournament_id FROM tournament_entrants WHERE account_id = ? AND {tournaments.IN_IT}) ORDER BY created, id",
            (account_id, account_id))]
        # Left, or taken out of: by name, as for leagues below (its own page refuses them).
        cups_left = [dict(r) for r in c.execute(
            "SELECT t.name AS tournament, e.name AS played_as, e.gone FROM tournament_entrants e "
            "JOIN online_tournaments t ON t.id = e.tournament_id "
            f"WHERE e.account_id = ? AND NOT {tournaments.IN_IT} ORDER BY t.created, t.id, e.n", (account_id,))]
        league_ids = [r["id"] for r in c.execute(
            "SELECT id FROM leagues WHERE organiser_id = ? OR id IN "
            "(SELECT league_id FROM league_players WHERE account_id = ? AND gone IS NULL) ORDER BY created, id", (account_id, account_id))]
        # Left, or taken out of: its name and theirs, since the league itself is no longer shown to them.
        left = [dict(r) for r in c.execute(
            "SELECT l.name AS league, p.name AS played_as, p.gone, l.started FROM league_players p JOIN leagues l ON l.id = p.league_id "
            "WHERE p.account_id = ? AND p.gone IS NOT NULL ORDER BY l.created, l.id", (account_id,))]
        declined = [r["name"] for r in c.execute(
            "SELECT l.name FROM league_no_more d JOIN leagues l ON l.id = d.first WHERE d.account_id = ? ORDER BY l.created, l.id",
            (account_id,))]
    _one(z, "friends.json", _friends(store, account_id))
    _one(z, "tournaments.json", {"on_your_devices": played_here, "online": _shown(cups, account_id, cup_ids, now),
                                 "online_left": cups_left})
    _one(z, "leagues.json", {"leagues": _shown(seasons, account_id, league_ids, now), "left": left,
                             "new_seasons_declined": declined,
                             "invitations": seasons.mine(account_id, now)["invites"]})


def _profile(c, store, account_id: str, form: bool) -> dict:
    a = c.execute("SELECT * FROM accounts WHERE id = ?", (account_id,)).fetchone()
    kind = a["sub"].split(":")[0] if ":" in a["sub"] else "google"
    mail = c.execute("SELECT address, updates, practice FROM subscriptions WHERE account_id = ?", (account_id,)).fetchone()
    online = c.execute("SELECT matches_done, matches_dnf, camera_matches, avg_3d, turn_pace_s, career_tier, zombie_wave "
                       "FROM account_profiles WHERE account_id = ?", (account_id,)).fetchone()
    online = dict(online) if online else {}
    if online.get("avg_3d"):
        online["avg_3d"] = round(online["avg_3d"], 2)
    known = onlineform.of(c, account_id) if form else {}
    won, lost = (c.execute(f"SELECT COALESCE(SUM(wins), 0) FROM online_wins WHERE {side} = ?", (account_id,)).fetchone()[0]
                 for side in ("winner", "loser"))
    return {"nickname": a["nickname"], "joined": a["created"], "agreed": a["agreed"], "online_rules_agreed": a["rules_at"],
            "suspended_from_online": a["suspended"], "last_seen": a["last_seen"],
            "admin": bool(a["admin"]), "signs_in_with": kind, "optional_emails": mail and dict(mail),
            "online": {**online, "won": won, "lost": lost,
                       **({"online_darts": known["darts"], "stars": known["stars"], "ratings": known["ratings"]} if known else {})},
            "cameras_computer": store.helper(account_id)}


def _rooms(c, account_id: str):
    for r in c.execute("SELECT * FROM online_matches WHERE host_id = ? OR instr(seats_json, ?) ORDER BY created, id",
                       (account_id, json.dumps(account_id))):
        seats = [s for s in hoststore._json_list(r["seats_json"]) if isinstance(s, dict)]
        if r["host_id"] != account_id and not any(s.get("controllerAccountId") == account_id for s in seats):
            continue
        won = r["winner_seat"]
        yield {"id": r["id"], "game": r["game_id"], "status": r["status"], "created": r["created"], "updated": r["updated"],
               "options": hoststore._json(r["opts_json"]),
               "players": [{"name": s.get("displayName"), "yours": s.get("controllerAccountId") == account_id} for s in seats],
               "winner": seats[won].get("displayName") if won is not None and 0 <= won < len(seats) else None,
               "log": hoststore._json_list(r["log_json"])}


def _friends(store, account_id: str) -> dict:
    lists = store.list_friends(account_id)  # what the Friends screen is given; a block by them is not in it
    out = {k: [{"name": f["nickname"], "updated": f["updated"]} for f in lists[k]] for k in ("pendingIn", "pendingOut", "blocked")}
    friends = []
    for f in lists["accepted"]:
        seen = store.online_profile(account_id, f["accountId"]) or {}
        friends.append({"name": f["nickname"], "updated": f["updated"], "matches_between_you": seen.get("h2h")})
    return {"friends": friends, "requests_received": out["pendingIn"], "requests_sent": out["pendingOut"], "blocked": out["blocked"]}


def _shown(service, account_id: str, ids: list[str], now: int) -> list[dict]:
    """Each as its own screen shows it to this account."""
    out = []
    for i in ids:
        v = service.view(account_id, i, now)
        for k in ("now", "preview"):
            v.pop(k, None)
        for m in v["matches"]:
            for k in LIVE:
                m.pop(k, None)
        out.append(v)
    return out
