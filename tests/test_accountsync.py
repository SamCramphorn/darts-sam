# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only

"""Tests for the data side of account sync (server/syncdata.py), between two throwaway databases.

  python -m tests.test_accountsync

"home" is a household (holder Sam, with Dave and a computer player); "acct" is
Sam's account on the hosted site (holder Me, with an online opponent also called
Dave, who is someone else).
"""
import json
import sqlite3
import tempfile
from contextlib import contextmanager
from pathlib import Path
from types import SimpleNamespace

from server import db, syncdata


def match(players, seq=1, winner=0, darts=None, bot_seats=(), opts=None):
    """A match as the app saves one: three darts each (the first player's are 20s, the rest 5s)."""
    throws = [{"player": p, "round": 1, "seg": 20 if p == 0 else 5, "mult": 1, "x": None, "y": None,
               "src": "bot" if p in bot_seats else "tap", "bust": False, "ts": 1000 + p}
              for p in range(len(players)) for _ in range(3)]
    return {"seq": seq, "game_id": "x01", "game_name": "X01", "opts": opts or {"start": 101},
            "log": [{"t": "dart"}], "started": 500, "players": players, "darts": darts, "winner": winner,
            "duration": None if winner is None else 9000, "throws": throws}


@contextmanager
def pair():
    """The two databases, set up as they are before they are ever linked."""
    with tempfile.TemporaryDirectory() as tmp:
        home = SimpleNamespace(path=Path(tmp) / "home.db")
        acct = SimpleNamespace(path=Path(tmp) / "acct.db")
        db.prepare(home.path)
        db.prepare(acct.path)
        with db.at(home.path):
            home.holder = db.add_player("Sam")["id"]
            home.dave = db.add_player("Dave")["id"]
            home.bot = db.add_player("Bot 3", 3)["id"]
            home.eve = db.add_player("Eve")["id"]
            db.save_darts("s-sam", {"player": home.holder, "name": "Brass", "grams": 22, "retired": False})
            db.save_darts("s-dave", {"player": home.dave, "name": "Dave's tungsten", "grams": 24, "retired": False})
            db.save_match("m-sd", match([home.holder, home.dave], darts=["s-sam", "s-dave"]))
            db.save_match("m-sb", match([home.holder, home.bot], darts=["s-sam", None], bot_seats=(1,)))
            db.save_match("m-de", match([home.dave, home.eve], darts=["s-dave", None]))
            db.save_match("m-open", match([home.holder, home.dave], winner=None, darts=["s-sam", "s-dave"]))
        with db.at(acct.path):
            acct.holder = db.add_player("Me")["id"]
            acct.dave = db.add_player("Dave")["id"]
            db.save_match("m-online", match([acct.holder, acct.dave], opts={
                "start": 101, "onlineSeats": [{"displayName": "Me"}, {"displayName": "Dave"}],
                "tournament": {"id": "t1", "slot": 0}}))
        yield home, acct


def changes(side, cursor=0, limit=None) -> dict:
    with db.at(side.path):
        return syncdata.changes_since(cursor, side.holder, limit)


def take(side, records, link="link1") -> dict:
    with db.at(side.path):
        return syncdata.apply_changes(records, side.holder, link)


def both_ways(home, acct, cursors=(0, 0), link="link1") -> tuple:
    """Each side takes what the other had before either took anything; returns the new cursors."""
    from_home, from_acct = changes(home, cursors[0]), changes(acct, cursors[1])
    take(acct, from_home["records"], link)
    take(home, from_acct["records"], link)
    return from_home["cursor"], from_acct["cursor"]


def rows(side, sql, *args) -> list:
    with db.at(side.path), db.connect() as c:
        return [tuple(r) for r in c.execute(sql, args)]


def match_ids(side) -> list:
    return [r[0] for r in rows(side, "SELECT id FROM matches ORDER BY id")]


def standins(side) -> list:
    return rows(side, "SELECT id, standin FROM players WHERE standin IS NOT NULL ORDER BY id")


def holder_totals(side) -> tuple:
    """The holder's games (all, and finished) and darts, as the stats screen counts them."""
    with db.at(side.path):
        s = db.stats(side.holder)
    return len(s["matches"]), sum(g["played"] for g in s["games"]), s["darts"]


def players_on(side) -> list:
    with db.at(side.path):
        return db.list_players()


def uid_of(side, player_id) -> str:
    return rows(side, "SELECT uid FROM players WHERE id = ?", player_id)[0][0]


def local_id(side, uid) -> int:
    return rows(side, "SELECT id FROM players WHERE uid = ?", uid)[0][0]


def shared(side) -> list:
    """Every synced player as the other side sees them: shared name, removed, level, games and darts."""
    with db.at(side.path):
        with db.connect() as c:
            hidden = syncdata._hidden(c, side.holder)
            found = [(r["id"], r["synced_name"] or r["name"], r["archived"], r["bot"])
                     for r in c.execute("SELECT * FROM players ORDER BY id") if r["id"] not in hidden]
        out = []
        for pid, name, archived, bot in found:
            s = db.stats(pid)
            out.append((name, archived, bot, len(s["matches"]), s["darts"]))
    return sorted(out)


def sets_on(side) -> list:
    return rows(side, "SELECT s.id, p.uid, s.name, s.grams, s.retired, s.rev FROM dart_sets s "
                      "JOIN players p ON p.id = s.player_id ORDER BY s.id")


def boards_on(side) -> list:
    return rows(side, "SELECT id, rev, brand, model, bought, notes, up, down, created, retired FROM boards ORDER BY id")


def named(side) -> dict:
    """Each player's id here and the shared name of every synced one, to say who is who on both sides."""
    with db.at(side.path), db.connect() as c:
        hidden = syncdata._hidden(c, side.holder)
        return {r["id"]: r["synced_name"] or r["name"] for r in c.execute("SELECT * FROM players") if r["id"] not in hidden}


def cups_on(side) -> list:
    """Every tournament with its players by shared name (an id of nobody fails here)."""
    who = named(side)
    ids = lambda v: who[v] if type(v) is int else v
    with db.at(side.path):
        return [(t["id"], t["seq"], t["name"], t["created"], t["finished"], t["abandoned"], t["winner"] and who[t["winner"]],
                 json.dumps(syncdata._map_ids(t["data"], ids), sort_keys=True)) for t in sorted(db.list_tournaments(), key=lambda t: t["id"])]


def entries_on(side) -> dict:
    """Each synced player's flag, career and career reset (kept in the settings by player id), by shared name
    (two players of one name are one entry, the entries together)."""
    with db.at(side.path):
        got = db.get_settings().get("settings") or {}
    out = {}
    for pid, name in named(side).items():
        out.setdefault(name, []).append(tuple((got.get(part) or {}).get(str(pid)) for part in ("flags", "careers", "careerResets")))
    return {name: found[0] if len(found) == 1 else sorted(found, key=repr) for name, found in out.items()}


def board_use(side) -> dict:
    """What each synced player has thrown on each board, by shared name (as entries_on)."""
    out = {}
    with db.at(side.path):
        for pid, name in named(side).items():
            out.setdefault(name, []).append([(b["id"], b["games"], b["won"], b["darts"], b["first"], b["last"])
                                             for b in db.stats(pid)["boards"]])
    return {name: found[0] if len(found) == 1 else sorted(found, key=repr) for name, found in out.items()}


def settings_edit(side, change):
    """What the app does: read the settings, change them, and save the whole."""
    with db.at(side.path):
        got = db.get_settings().get("settings") or {}
        change(got)
        db.set_setting("settings", got)


def put_entry(side, pid, part, value):
    def change(got):
        if value is None:
            got.get(part, {}).pop(str(pid), None)
        else:
            got.setdefault(part, {})[str(pid)] = value
    settings_edit(side, change)


def clocks(home, acct) -> tuple:
    out = []
    for side in (home, acct):
        with db.at(side.path):
            out.append(syncdata.clock())
    return tuple(out)


def same(home, acct):
    """One copy of everything on both sides, and the same stats: players by their shared name (and the
    games and darts of each), matches by id (each with its throws), sets of darts by id (with whose)."""
    for side in (home, acct):
        (n, uids), = rows(side, "SELECT COUNT(*), COUNT(DISTINCT uid) FROM players")
        assert n == uids and not rows(side, "SELECT 1 FROM players WHERE uid IS NULL")
    assert shared(home) == shared(acct), (shared(home), shared(acct))
    assert match_ids(home) == match_ids(acct)
    count = "SELECT match_id, COUNT(*) FROM throws GROUP BY match_id ORDER BY match_id"
    assert rows(home, count) == rows(acct, count)
    kept = "SELECT id, seq, finished, winner_id IS NULL FROM matches ORDER BY id"
    assert rows(home, kept) == rows(acct, kept)
    assert [(r[0], *r[2:]) for r in sets_on(home)] == [(r[0], *r[2:]) for r in sets_on(acct)]
    assert len(sets_on(home)) == len({r[0] for r in sets_on(home)})
    # boards, tournaments, flags and careers: one copy each, and what each player has thrown on each board
    assert boards_on(home) == boards_on(acct), (boards_on(home), boards_on(acct))
    assert cups_on(home) == cups_on(acct), (cups_on(home), cups_on(acct))
    assert entries_on(home) == entries_on(acct), (entries_on(home), entries_on(acct))
    assert board_use(home) == board_use(acct), (board_use(home), board_use(acct))
    k = "SELECT id, board, board_rev FROM matches ORDER BY id"
    assert rows(home, k) == rows(acct, k)
    # each set is one player's on both sides: that player has the same name there
    for side in (home, acct):
        for i, u, *_ in sets_on(side):
            assert rows(side, "SELECT 1 FROM players WHERE uid = ?", u)


def player_named(side, name) -> int:
    return rows(side, "SELECT id FROM players WHERE name = ? AND standin IS NULL", name)[0][0]


def first_sync():
    """Every player but the online opponent arrives once; each synced game counts once on both sides."""
    with pair() as (home, acct):
        with db.at(home.path):
            dave_before, total_before = db.stats(home.dave), db.total_darts()
            boards_before = len(dave_before["boards"])
        assert holder_totals(home) == (3, 2, 9) and holder_totals(acct) == (1, 1, 3)
        both_ways(home, acct)
        same(home, acct)
        assert holder_totals(home) == (4, 3, 12) and holder_totals(acct) == (4, 3, 12)
        assert match_ids(home) == match_ids(acct) == ["m-de", "m-online", "m-open", "m-sb", "m-sd"]
        # the household arrives (the account's Dave is someone else, so home's is "Dave (2)" there)
        assert sorted(p["name"] for p in players_on(home)) == ["Bot 3", "Dave", "Eve", "Sam"]
        assert sorted(p["name"] for p in players_on(acct)) == ["Bot 3", "Dave", "Dave (2)", "Eve", "Sam"]
        # the online opponent stays a stand-in at home, and the household's players are never one on the account
        assert [s[1] for s in standins(home)] == ["link1|1|0"] and standins(acct) == []
        with db.at(home.path):
            after = db.stats(home.dave)  # the account's Dave is not home's (the account's board came, unused)
            assert len(after["boards"]) == boards_before + 1 and {**after, "boards": 0} == {**dave_before, "boards": 0}
            assert db.total_darts() == total_before + 3  # the holder's darts of the online game only
            assert db.match("m-online")["players"] == ["Sam", "Opponent"]
            sheet = db.match("m-online")  # the stand-in seat is marked, and its id never sent
            assert sheet["standin"] == [False, True] and sheet["ids"][1] is None and sheet["ids"][0]
        with db.at(acct.path):
            assert db.match("m-sd")["players"] == ["Sam", "Dave (2)"]
            assert db.match("m-online")["players"] == ["Sam", "Dave"]
            recent = {r["id"]: r for r in db.recent_matches()}
            assert recent["m-sb"]["players"] == ["Sam", "Bot 3"] and recent["m-de"]["players"] == ["Dave (2)", "Eve"]
        # how a synced match is stored: its own finished time, the board it was on there, each player's darts
        sql = "SELECT finished FROM matches WHERE id = ?"
        assert rows(acct, sql, "m-sd") == rows(home, sql, "m-sd")
        assert rows(acct, sql, "m-open") == [(None,)]
        assert rows(acct, "SELECT board FROM matches WHERE id = 'm-sd'") == rows(home, "SELECT board FROM matches WHERE id = 'm-sd'")
        assert rows(acct, "SELECT board FROM matches WHERE id = 'm-sd'") != [(None,)]
        assert rows(acct, "SELECT darts FROM match_players WHERE match_id = 'm-sd' ORDER BY position") == [
            ("s-sam",), ("s-dave",)]
        assert [r[0] for r in sets_on(acct)] == ["s-dave", "s-sam"]


def same_batch_twice():
    with pair() as (home, acct):
        batch = changes(home)["records"]
        first = take(acct, batch)
        assert first["applied"] > 0 and first["applied"] + first["skipped"] == len(batch)
        stored = rows(acct, "SELECT * FROM throws"), standins(acct), sets_on(acct), rows(acct, "SELECT * FROM players")
        before = clocks(home, acct)
        assert take(acct, batch) == {"applied": 0, "skipped": len(batch)}
        assert (rows(acct, "SELECT * FROM throws"), standins(acct), sets_on(acct), rows(acct, "SELECT * FROM players")) == stored
        assert clocks(home, acct) == before  # nothing written, so nothing new to send
        # and both ways, again and again: the echoes change nothing
        cursors = both_ways(home, acct)
        cursors = both_ways(home, acct, cursors)
        before = clocks(home, acct)
        both_ways(home, acct)  # from 0 again
        both_ways(home, acct, cursors)
        assert clocks(home, acct) == before
        same(home, acct)


def what_is_sent():
    """Shared ids, no integer ids of ours and no online room's names; every match, not only the holder's."""
    with pair() as (home, acct):
        first_acct = changes(acct)["records"]
        sent = [changes(home)["records"], first_acct]
        text = json.dumps(first_acct)
        assert "Dave" not in text and "onlineSeats" not in text  # the online opponent is no one's to know
        m = next(r for r in first_acct if r.get("id") == "m-online")
        assert m["opts"] == {"start": 101, "tournament": {"id": "t1", "slot": 0}}
        assert m["seats"] == [{"player": uid_of(acct, acct.holder), "darts": None}, {"standin": 1}]
        assert [r["id"] for r in first_acct if r["kind"] == "player"] == [uid_of(acct, acct.holder)]
        both_ways(home, acct)
        sent += [changes(home)["records"], changes(acct)["records"]]  # and what is sent on again
        assert "m-de" in json.dumps(sent[0])  # home's game of two others goes too
        for records in sent:
            assert "onlineSeats" not in json.dumps(records)
            kinds = [r["kind"] for r in records]
            order = ("pair", "player", "darts", "board")
            assert kinds == sorted(kinds, key=lambda k: order.index(k) if k in order else 3)  # those first
            for r in records:
                if r["kind"] == "player":
                    assert set(r) - {"holder"} == {"kind", "id", "name", "name_rev", "created", "rev", "archived", "bot",
                                                   "flag", "career", "career_reset"}
                    assert isinstance(r["id"], str) and r["id"].startswith("p")
                elif r["kind"] == "pair":
                    assert set(r) == {"kind", "mine", "theirs"}
                elif r["kind"] == "darts":
                    assert set(r) == {"kind", "id", "player", "rev", "name", "grams", "created", "retired", "details"}
                    assert isinstance(r["player"], str)
                elif r["kind"] == "board":
                    assert set(r) == {"kind", "id", "rev", "brand", "model", "bought", "notes", "up", "down", "created", "retired", "rotations", "wear_limit"}
                elif r["kind"] == "name":
                    assert set(r) == {"kind", "name", "rev"}
                elif r["kind"] == "match":
                    assert all(set(s) <= {"player", "standin", "darts"} for s in r["seats"])
                    assert all(isinstance(s["player"], str) for s in r["seats"] if "player" in s)
                    assert not {"players", "player", "winner_id"} & set(r)
                    assert isinstance(r["board"], str) and isinstance(r["board_rev"], int)
                    assert all("player" not in t for t in r["throws"])
        uids = {r["id"] for r in sent[2] if r["kind"] == "player"}
        assert uids == {uid_of(home, i) for i in (home.holder, home.dave, home.bot, home.eve)}  # nobody else's


def bots_keep_their_level():
    with pair() as (home, acct):
        record = next(r for r in changes(home)["records"] if r.get("id") == "m-sb")
        assert record["seats"][1]["player"] == uid_of(home, home.bot)
        bot = next(r for r in changes(home)["records"] if r["kind"] == "player" and r["id"] == uid_of(home, home.bot))
        assert bot["bot"] == 3 and bot["name"] == "Bot 3"
        both_ways(home, acct)
        assert rows(acct, "SELECT name, bot FROM players WHERE uid = ?", uid_of(home, home.bot)) == [("Bot 3", 3)]
        with db.at(acct.path):
            history = db.stats(acct.holder)["matches"]
        assert [None, 3] in [m["bots"] for m in history]
        same(home, acct)


def relink_same_account():
    """A new link and both cursors at 0: the past is sent again and changes nothing, on either side."""
    with pair() as (home, acct):
        both_ways(home, acct)
        before = standins(home), standins(acct), match_ids(home), match_ids(acct), holder_totals(home), holder_totals(acct)
        clock = clocks(home, acct)
        from_home, from_acct = changes(home)["records"], changes(acct)["records"]
        assert {"m-sd", "m-sb", "m-open", "m-online"} <= {r.get("id") for r in from_home}
        assert take(acct, from_home, "link2")["applied"] == 0
        assert take(home, from_acct, "link2")["applied"] == 0
        assert (standins(home), standins(acct), match_ids(home), match_ids(acct),
                holder_totals(home), holder_totals(acct)) == before
        assert clocks(home, acct) == clock
        same(home, acct)


def disconnect_then_relink():
    """Unlinked for a while, both sides carry on; a new link starts from 0 and brings in only what is new."""
    with pair() as (home, acct):
        both_ways(home, acct)
        with db.at(home.path):
            db.save_match("m-h2", match([home.holder, home.dave]))
            db.rename_player(home.dave, "David")
            db.add_player("Fay")
        with db.at(acct.path):
            db.save_match("m-a2", match([acct.holder, local_id(acct, uid_of(home, home.eve))]))
        both_ways(home, acct, link="link2")
        both_ways(home, acct, link="link2")
        same(home, acct)
        assert sorted(p["name"] for p in players_on(acct)) == ["Bot 3", "Dave", "David", "Eve", "Fay", "Sam"]
        assert "m-h2" in match_ids(acct) and "m-a2" in match_ids(home)
        assert rows(acct, "SELECT COUNT(*) FROM players WHERE uid = ?", uid_of(home, home.dave)) == [(1,)]
        assert holder_totals(home) == holder_totals(acct) == (6, 5, 18)


def two_daves_apart():
    """Two players with the one name that nobody paired are two: never merged by name."""
    with pair() as (home, acct):
        with db.at(acct.path):  # the account's Dave plays at home too: no longer only an online opponent
            db.save_match("m-local", match([acct.holder, acct.dave]))
        both_ways(home, acct, both_ways(home, acct))
        same(home, acct)
        assert sorted(p["name"] for p in players_on(home)) == ["Bot 3", "Dave", "Dave (2)", "Eve", "Sam"]
        assert sorted(p["name"] for p in players_on(acct)) == ["Bot 3", "Dave", "Dave (2)", "Eve", "Sam"]
        assert [r[0] for r in shared(home) if r[0] == "Dave"] == ["Dave", "Dave"]
        # their games stay apart: each has its own
        games = sorted(r[3] for r in shared(home) if r[0] == "Dave")
        assert games == [2, 3]
        # and after the account's Dave is seated in the online game, still at his own seat
        assert rows(home, "SELECT p.synced_name FROM match_players mp JOIN players p ON p.id = mp.player_id "
                          "WHERE mp.match_id = 'm-online' ORDER BY mp.position") == [(None,), ("Dave",)]


def confirmed_pair(before_first_sync: bool):
    """Home Dave and the account's Ann are one person; every game of either counts once, and each has one."""
    with pair() as (home, acct):
        with db.at(acct.path):
            acct.ann = db.add_player("Ann")["id"]
            db.save_match("m-ann", match([acct.holder, acct.ann], darts=None))
            db.save_darts("s-ann", {"player": acct.ann, "name": "Ann's darts", "grams": 20, "retired": False})
        mine, theirs = uid_of(home, home.dave), uid_of(acct, acct.ann)
        if not before_first_sync:
            cursors = both_ways(home, acct)
            # (acct has home's Dave as a player now, and home has acct's Ann)
            assert rows(acct, "SELECT COUNT(*) FROM players WHERE uid = ?", mine) == [(1,)]
            assert rows(home, "SELECT COUNT(*) FROM players WHERE uid = ?", theirs) == [(1,)]
        else:
            cursors = (0, 0)
        # given to one side only, whichever it is; the other is told
        side = home if before_first_sync else acct
        with db.at(side.path):
            assert syncdata.join([(mine, theirs)] if side is home else [(theirs, mine)], "link1") == 1
            assert syncdata.join([(mine, theirs)] if side is home else [(theirs, mine)], "link1") == 0  # again: nothing
        for _ in range(3):
            cursors = both_ways(home, acct, cursors)
        same(home, acct)
        assert holder_totals(home) == holder_totals(acct) == (5, 4, 15)
        dave = [r for r in shared(home) if r[0] == "Dave"]
        assert dave == [("Dave", 0, None, 4, 12)], dave  # his games and Ann's, once each (one is only seated)
        # one person on both: the same set of darts, one copy, and the same player at every seat
        assert [r[0] for r in sets_on(home)] == ["s-ann", "s-dave", "s-sam"]
        with db.at(home.path):
            assert db.stats(home.dave)["matches"] and len(db.stats(home.dave)["matches"]) == 4
        # later news about either id reaches the one person
        with db.at(acct.path):
            db.save_match("m-ann2", match([acct.holder, acct.ann]))
        both_ways(home, acct, cursors)
        same(home, acct)
        assert "m-ann2" in match_ids(home) and "m-ann2" in match_ids(acct)
        assert [r for r in shared(home) if r[0] == "Dave"][0][3] == 5


def renames_travel():
    """A rename on either side reaches the other, once: the holder's through its name record, another player's."""
    with pair() as (home, acct):
        cursors = both_ways(home, acct)
        cursors = both_ways(home, acct, cursors)
        for side, name in ((home, "Sammy"), (acct, "Sam C"), (home, "sam c")):
            with db.at(side.path):
                db.rename_player(side.holder, name)
            cursors = both_ways(home, acct, cursors)
            assert names(home, acct) == ((name, name), (name, name))
        # another player: renamed at home, the account sees it; renamed there, home sees that
        copy = local_id(acct, uid_of(home, home.dave))
        with db.at(home.path):
            db.rename_player(home.dave, "David")
        cursors = both_ways(home, acct, cursors)
        assert rows(acct, "SELECT name, synced_name FROM players WHERE id = ?", copy) == [("David", None)]
        with db.at(acct.path):
            db.rename_player(copy, "Davey")
        cursors = both_ways(home, acct, cursors)
        assert rows(home, "SELECT name FROM players WHERE id = ?", home.dave) == [("Davey",)]
        same(home, acct)
        before = clocks(home, acct)
        both_ways(home, acct, cursors)
        both_ways(home, acct)
        assert clocks(home, acct) == before
        # the same name on both at the same rev: the greater wins on both
        with db.at(home.path):
            db.rename_player(home.eve, "Evie")
        with db.at(acct.path):
            db.rename_player(local_id(acct, uid_of(home, home.eve)), "Eva")
        for _ in range(2):
            cursors = both_ways(home, acct, cursors)
        assert rows(home, "SELECT name FROM players WHERE id = ?", home.eve) == [("Evie",)]
        same(home, acct)


def archive_and_back():
    """Removing a player reaches the other side; bringing them back too; each once."""
    with pair() as (home, acct):
        cursors = both_ways(home, acct)
        copy = local_id(acct, uid_of(home, home.eve))
        with db.at(home.path):
            db.remove_player(home.eve)
            before = syncdata.clock()
            db.remove_player(home.eve)  # already gone: nothing new to tell
            assert syncdata.clock() == before
        cursors = both_ways(home, acct, cursors)
        assert rows(acct, "SELECT archived, rev FROM players WHERE id = ?", copy) == [(1, 1)]
        assert "Eve" not in [p["name"] for p in players_on(acct)]
        same(home, acct)
        with db.at(home.path):
            db.add_player("Eve")
        cursors = both_ways(home, acct, cursors)
        assert rows(acct, "SELECT archived, rev FROM players WHERE id = ?", copy) == [(0, 2)]
        assert "Eve" in [p["name"] for p in players_on(acct)]
        # removed on the account, brought back at home: the later one (higher rev) is the one that counts
        with db.at(acct.path):
            db.remove_player(copy)
        cursors = both_ways(home, acct, cursors)
        assert rows(home, "SELECT archived FROM players WHERE id = ?", home.eve) == [(1,)]
        same(home, acct)
        # one that arrives already removed is made removed
        with db.at(home.path):
            gone = db.add_player("Gus")["id"]
            db.remove_player(gone)
        both_ways(home, acct, cursors)
        assert rows(acct, "SELECT archived FROM players WHERE uid = ?", uid_of(home, gone)) == [(1,)]
        same(home, acct)


def dart_sets_travel():
    """A set belongs to its player on both sides, and an edit of it (by whoever) arrives once."""
    with pair() as (home, acct):
        cursors = both_ways(home, acct)
        copy = local_id(acct, uid_of(home, home.dave))
        with db.at(acct.path):
            db.save_darts("s-dave", {"player": copy, "name": "Dave's brass", "grams": 25, "retired": False})
            try:
                db.save_darts("s-dave", {"player": acct.holder, "name": "x", "grams": 25, "retired": False})
            except db.Invalid:
                pass
            else:
                raise AssertionError("a set changed hands")
        with db.at(home.path):
            db.save_darts("s-eve", {"player": home.eve, "name": "Eve's", "grams": 21, "retired": False})
        cursors = both_ways(home, acct, cursors)
        same(home, acct)
        assert [r[0] for r in sets_on(home)] == ["s-dave", "s-eve", "s-sam"]
        assert rows(home, "SELECT name, rev, player_id FROM dart_sets WHERE id = 's-dave'") == [("Dave's brass", 2, home.dave)]
        assert rows(acct, "SELECT player_id FROM dart_sets WHERE id = 's-eve'") == [(local_id(acct, uid_of(home, home.eve)),)]
        # a set for a player nobody has told this side about is refused as a whole
        bad = [{**r, "player": "p-nobody"} for r in changes(home)["records"] if r["kind"] == "darts"][:1]
        before = clocks(home, acct)
        try:
            take(acct, bad)
        except db.Invalid:
            pass
        else:
            raise AssertionError("a set of darts of nobody was taken")
        assert clocks(home, acct) == before


def offline_spell():
    """Both sides play on and edit the same set to the same rev, then catch up."""
    with pair() as (home, acct):
        cursors = both_ways(home, acct)
        cursors = both_ways(home, acct, cursors)
        with db.at(home.path):
            db.save_match("m-home2", match([home.holder, home.dave]))
            db.save_darts("s-sam", {"player": home.holder, "name": "Home edit", "grams": 23, "retired": False})
            db.rename_player(home.eve, "Evelyn")
        with db.at(acct.path):
            db.save_match("m-acct2", match([acct.holder, local_id(acct, uid_of(home, home.dave))]))
            db.save_darts("s-sam", {"player": acct.holder, "name": "Acct edit", "grams": 21, "retired": True})
            db.add_player("Gil")
        assert sets_on(home)[1][5] == sets_on(acct)[1][5] == 2
        cursors = both_ways(home, acct, cursors)
        cursors = both_ways(home, acct, cursors)
        same(home, acct)
        assert match_ids(acct) == ["m-acct2", "m-de", "m-home2", "m-online", "m-open", "m-sb", "m-sd"] == match_ids(home)
        assert holder_totals(home) == holder_totals(acct) == (6, 5, 18)
        assert sets_on(home)[1][2] == "Home edit"  # the greater contents
        assert "Gil" in [p["name"] for p in players_on(home)] and "Evelyn" in [p["name"] for p in players_on(acct)]
        # and a higher rev wins, whatever its contents
        with db.at(acct.path):
            db.save_darts("s-sam", {"player": acct.holder, "name": "Acct again", "grams": 20, "retired": False})
        both_ways(home, acct, cursors)
        same(home, acct)
        assert sets_on(home)[1][2] == "Acct again" and sets_on(home)[1][5] == 3
        before = clocks(home, acct)
        both_ways(home, acct, cursors)
        both_ways(home, acct)
        assert clocks(home, acct) == before


def deleted_match():
    """An unfinished match thrown away travels as "gone" and stays gone."""
    with pair() as (home, acct):
        cursors = both_ways(home, acct)
        old_home, old_acct = changes(home)["records"], changes(acct)["records"]
        with db.at(home.path):
            assert db.delete_match("m-open")
            # an app still holding that copy cannot save it again
            assert not db.save_match("m-open", match([home.holder, home.dave], winner=None))
        gone = changes(home, cursors[0])["records"]
        assert {"kind": "gone", "id": "m-open", "seq": 1, "what": "match"} in gone
        take(acct, gone)
        assert "m-open" not in match_ids(acct)
        assert rows(acct, "SELECT * FROM throws WHERE match_id = 'm-open'") == []
        assert rows(acct, "SELECT * FROM match_players WHERE match_id = 'm-open'") == []
        for side in (home, acct):
            for batch in (old_home, old_acct):
                take(side, batch)
            assert "m-open" not in match_ids(side)
        same(home, acct)
        before = clocks(home, acct)
        take(acct, gone)
        assert clocks(home, acct) == before
        # every tombstone goes, whoever was in the match; a later copy than the one thrown away is a match again
        with db.at(acct.path):
            assert db.save_match("m-open", match([acct.holder], seq=2, winner=None))


def in_pieces():
    """With a limit, the batches together hold everything, each player and set before the match using them."""
    with pair() as (home, acct):
        cursor, seen, more = 0, [], True
        while more:
            batch = changes(home, cursor, limit=1)
            assert batch["cursor"] > cursor
            cursor, more = batch["cursor"], batch["more"]
            take(acct, batch["records"])
            seen += [r["id"] for r in batch["records"] if "id" in r]
            for r in batch["records"]:
                if r["kind"] == "match":
                    assert all(s["player"] in seen for s in r["seats"] if "player" in s)
                    assert all(s["darts"] in seen for s in r["seats"] if s.get("darts"))
        assert set(seen) == {r["id"] for r in changes(home)["records"] if "id" in r}
        assert changes(home, cursor) == {"cursor": cursor, "more": False, "records": []}
        take(home, changes(acct)["records"])
        same(home, acct)
        assert holder_totals(acct) == (4, 3, 12)


def standin_names_cannot_be_typed():
    with pair() as (home, acct):
        take(home, changes(acct)["records"])
        (name,) = rows(home, "SELECT name FROM players WHERE standin = 'link1|1|0'")[0]
        assert len(name) > db.NAME_MAX
        with db.at(home.path):
            for fn in (db.add_player, db.player_named):
                try:
                    fn(name)
                except db.Invalid:
                    continue
                raise AssertionError(f"{fn.__name__} took a stand-in's name")
        assert db._shown_name(name, "link1|2|0") == "Opponent 2"


def legacy_database():
    """A database from before change tracking: its players get shared ids and its past games are sent, and
    preparing it again changes nothing."""
    with tempfile.TemporaryDirectory() as tmp:
        path = Path(tmp) / "old.db"
        raw = sqlite3.connect(path)
        raw.executescript(db.SCHEMA)
        raw.execute("INSERT INTO players (id, name, created) VALUES (1, 'Sam', 1)")
        raw.execute("INSERT INTO players (id, name, created, archived) VALUES (2, 'Dee', 2, 1)")
        raw.execute("INSERT INTO dart_sets (id, player_id, name, created) VALUES ('s1', 1, 'Old', 1)")
        for i, started in (("a", 10), ("b", 20)):
            raw.execute("INSERT INTO matches (id, seq, game_id, game_name, opts, log, started) "
                        "VALUES (?, 1, 'x01', 'X01', '{}', '[]', ?)", (i, started))
            raw.execute("INSERT INTO match_players (match_id, position, player_id) VALUES (?, 0, 1)", (i,))
            raw.execute("INSERT INTO match_players (match_id, position, player_id) VALUES (?, 1, 2)", (i,))
            raw.execute("INSERT INTO throws (match_id, player_id, round, seg, mult) VALUES (?, 1, 1, 20, 1)", (i,))
        raw.commit()
        raw.close()
        with db.at(path):
            assert db.total_darts() == 2  # the hosted site's tally reads files not yet brought up to date
        db.prepare(path)

        def dump():
            c = sqlite3.connect(path)
            try:
                return list(c.iterdump())
            finally:
                c.close()

        before = dump()
        db.prepare(path)
        assert dump() == before
        with db.at(path):
            out = syncdata.changes_since(0, 1)
            kinds = [(r["kind"], r.get("id")) for r in out["records"]]
            players = [r for r in out["records"] if r["kind"] == "player"]
            boards = db.list_boards()  # (made for the games already played, and numbered with the rest)
            assert len(boards) == 1 and all(r["board"] == boards[0]["id"] for r in out["records"] if r["kind"] == "match")
            assert [(r["name"], r["archived"], bool(r.get("holder"))) for r in players] == [("Sam", False, True), ("Dee", True, False)]
            assert len({r["id"] for r in players}) == 2 and all(r["id"].startswith("p") for r in players)
            assert [k for k in kinds if k[0] != "player"] == [("darts", "s1"), ("board", boards[0]["id"]), ("name", None), ("match", "a"), ("match", "b")] or \
                [k for k in kinds if k[0] != "player"] == [("darts", "s1"), ("board", boards[0]["id"]), ("match", "a"), ("match", "b"), ("name", None)]
            assert out["records"][2]["rev"] == 0 and out["cursor"] == syncdata.clock()
            assert out["cursor"] == 3 + 1 + len(db.list_players()) + 1  # the board and the players are numbered too, last


def online_seat_keeps_local_occupant():
    """A later copy of an online game, coming back, keeps whoever is in the online seat here, and their darts."""
    with pair() as (home, acct):
        cursors = both_ways(home, acct)
        assert rows(home, "SELECT player_id FROM match_players WHERE match_id = 'm-online' ORDER BY position")[0] == (home.holder,)
        with db.at(home.path):  # the game was moved to a real opponent at home
            db.save_match("m-online", match([home.holder, home.dave], seq=2, darts=["s-sam", "s-dave"]))
        with db.at(acct.path):
            db.save_match("m-online", match([acct.holder, acct.dave], seq=3, darts=["s-sam", None], opts={
                "start": 101, "onlineSeats": [{"displayName": "Me"}, {"displayName": "Dave"}]}))
        take(home, changes(acct, cursors[1])["records"])
        assert rows(home, "SELECT seq FROM matches WHERE id = 'm-online'") == [(3,)]
        assert rows(home, "SELECT player_id, darts FROM match_players WHERE match_id = 'm-online' ORDER BY position") == [
            (home.holder, "s-sam"), (home.dave, "s-dave")]
        # while one that was a stand-in all along stays so, and a second sending changes nothing
        assert rows(home, "SELECT COUNT(*) FROM players WHERE standin IS NOT NULL") == [(1,)]
        before = clocks(home, acct)
        take(home, changes(acct, cursors[1])["records"])
        assert clocks(home, acct) == before


def abandoned_online_games():
    """An online game that ended by a quit, as pullOnlinePending saves it (forfeit: the stayer wins, finished,
    only the darts thrown; void: no winner), arrives at home with the opponent as "Opponent"."""
    with pair() as (home, acct):
        seats = [{"displayName": "Me"}, {"displayName": "Dave"}]
        darts = [{"player": 0, "round": 1, "seg": 20, "mult": 1, "x": None, "y": None, "src": "tap", "bust": False, "ts": 1000},
                 {"player": 1, "round": 1, "seg": 5, "mult": 1, "x": None, "y": None, "src": "tap", "bust": False, "ts": 1001}]
        with db.at(acct.path):
            for room, how, winner in (("m-forfeit", "forfeit", 1), ("m-void", "void", None)):
                m = match([acct.holder, acct.dave], winner=winner, opts={
                    "start": 501, "onlineSeats": seats, "onlineEnd": {"how": how}})
                m["throws"], m["duration"] = darts, None
                if winner is not None:
                    m["finished"] = True
                db.save_match(room, m)
        both_ways(home, acct)
        with db.at(home.path):
            assert db.match("m-forfeit")["players"] == db.match("m-void")["players"] == ["Sam", "Opponent"]
        for room, winner in (("m-forfeit", 1), ("m-void", None)):
            assert rows(home, "SELECT COUNT(*) FROM throws WHERE match_id = ?", room) == [(len(darts),)]
            k = "SELECT mp.position FROM matches m JOIN match_players mp ON mp.match_id = m.id AND mp.player_id = m.winner_id WHERE m.id = ?"
            assert rows(home, k, room) == ([] if winner is None else [(winner,)])


def names(home, acct) -> tuple:
    """Each side's holder: (name shown there, name as synced)."""
    out = []
    for side in (home, acct):
        with db.at(side.path):
            shown = next(p["name"] for p in db.list_players() if p["id"] == side.holder)
            out.append((shown, syncdata.holder_name(side.holder)))
    return tuple(out)


def name_clash():
    """Another player has the name: the one that arrives gets a suffixed one, which is never sent; nobody is merged."""
    with pair() as (home, acct):
        with db.at(acct.path):
            db.rename_player(acct.holder, "eve")  # home has another Eve
        cursors = (0, 0)
        for _ in range(3):
            cursors = both_ways(home, acct, cursors)
        assert names(home, acct) == (("eve (2)", "eve"), ("eve", "eve"))
        assert rows(home, "SELECT name FROM players WHERE id = ?", home.eve) == [("Eve",)]
        assert rows(acct, "SELECT name, synced_name FROM players WHERE uid = ?", uid_of(home, home.eve)) == [("Eve (2)", "Eve")]
        same(home, acct)
        assert [r for r in changes(home)["records"] if r["kind"] == "name"] == [{"kind": "name", "name": "eve", "rev": 1}]
        assert [r for r in changes(home, cursors[0])["records"] if r["kind"] == "name"] == []
        # renamed here: that is the name from now on; a long one is cut to fit its number
        with db.at(home.path):
            db.add_player("Abcdefghijklmnop")
        with db.at(acct.path):
            db.rename_player(acct.holder, "Abcdefghijklmnop")
        for _ in range(2):
            cursors = both_ways(home, acct, cursors)
        assert names(home, acct)[0] == ("Abcdefghijkl (2)", "Abcdefghijklmnop")
        assert rows(acct, "SELECT name, synced_name FROM players WHERE name LIKE 'Abcdefghijkl (2)'") == [
            ("Abcdefghijkl (2)", "Abcdefghijklmnop")]
        same(home, acct)
        with db.at(home.path):
            db.rename_player(home.holder, "Sam")
        for _ in range(2):
            cursors = both_ways(home, acct, cursors)
        assert names(home, acct) == (("Sam", "Sam"), ("Sam", "Sam"))
        same(home, acct)


def settled(home, acct, cursors=(0, 0), rounds=3):
    """Both ways until nothing is left to say; then once more, which must change nothing."""
    for _ in range(rounds):
        cursors = both_ways(home, acct, cursors)
    before = clocks(home, acct)
    cursors = both_ways(home, acct, cursors)
    assert clocks(home, acct) == before
    same(home, acct)
    return cursors


def flags_travel():
    """A flag set on either side reaches the other once; set on both while apart, the higher rev wins, and a
    flag taken away travels too."""
    with pair() as (home, acct):
        cursors = settled(home, acct)
        copy = local_id(acct, uid_of(home, home.dave))
        put_entry(home, home.dave, "flags", "GB")
        put_entry(acct, local_id(acct, uid_of(home, home.eve)), "flags", "FR")
        cursors = settled(home, acct, cursors)
        assert entries_on(home)["Dave"][0] == "GB" and entries_on(acct)["Eve"][0] == "FR"
        assert rows(acct, "SELECT rev FROM players WHERE id = ?", copy) == [(1,)]  # (a flag is a rev)
        with db.at(acct.path):
            assert db.get_settings()["settings"]["flags"][str(copy)] == "GB"  # under the id there
        # the same save again changes nothing; so does a career's
        before = clocks(home, acct)
        put_entry(home, home.dave, "flags", "GB")
        assert clocks(home, acct) == before
        # both change Sam's while apart: home twice (rev 2), the account once (rev 1): home's wins on both
        put_entry(home, home.holder, "flags", "DE")
        put_entry(home, home.holder, "flags", "NL")
        put_entry(acct, acct.holder, "flags", "IE")
        cursors = settled(home, acct, cursors)
        assert entries_on(home)["Sam"][0] == entries_on(acct)["Sam"][0] == "NL"
        # the same rev on both: the greater flag wins on both
        put_entry(home, home.dave, "flags", "AA")
        put_entry(acct, copy, "flags", "ZZ")
        cursors = settled(home, acct, cursors)
        assert entries_on(home)["Dave"][0] == entries_on(acct)["Dave"][0] == "ZZ"
        # taken away
        put_entry(acct, copy, "flags", None)
        settled(home, acct, cursors)
        assert entries_on(home)["Dave"][0] is None


def careers_travel():
    """The career saved last wins on both sides, a reset clears it there too, and one saved after the reset stays."""
    with pair() as (home, acct):
        cursors = settled(home, acct)
        copy = local_id(acct, uid_of(home, home.dave))
        put_entry(home, home.dave, "careers", {"tier": 1, "saved": 100})
        put_entry(acct, copy, "careers", {"tier": 2, "saved": 200})
        cursors = settled(home, acct, cursors)
        assert entries_on(home)["Dave"][1] == entries_on(acct)["Dave"][1] == {"tier": 2, "saved": 200}
        put_entry(home, home.dave, "careers", {"tier": 3, "saved": 300})
        put_entry(acct, acct.holder, "careers", {"tier": 9, "saved": 50})
        cursors = settled(home, acct, cursors)
        assert entries_on(acct)["Dave"][1] == {"tier": 3, "saved": 300} and entries_on(home)["Sam"][1] == {"tier": 9, "saved": 50}
        # a reset on the account (the career gone, the time noted): the home career saved before it goes too
        put_entry(acct, copy, "careers", None)
        put_entry(acct, copy, "careerResets", 400)
        cursors = settled(home, acct, cursors)
        assert entries_on(home)["Dave"][1:] == entries_on(acct)["Dave"][1:] == (None, 400)
        # a career saved after the reset is kept, and the same time on both with different contents: the greater
        put_entry(home, home.dave, "careers", {"tier": 4, "saved": 500})
        put_entry(acct, copy, "careers", {"tier": 5, "saved": 500})
        settled(home, acct, cursors)
        assert entries_on(home)["Dave"][1:] == entries_on(acct)["Dave"][1:] == ({"tier": 5, "saved": 500}, 400)


def boards_travel():
    """A board edited on either side, or on both, ends the same on both; a board removed after its games were
    moved takes them with it; one removed while the other side has a game on it comes back on both."""
    with pair() as (home, acct):
        first_home, first_acct = boards_on(home)[0][0], boards_on(acct)[0][0]  # (each household's own, before they meet)
        cursors = settled(home, acct)
        assert len(boards_on(home)) == len(boards_on(acct)) == 2
        with db.at(home.path):
            db.save_board(first_home, {"brand": "Unicorn", "notes": "garage"})
        with db.at(acct.path):
            db.save_board(first_acct, {"model": "Eclipse"})
        cursors = settled(home, acct, cursors)
        assert [b[2:4] for b in boards_on(home) if b[0] == first_home] == [("Unicorn", None)]
        assert [b[2:4] for b in boards_on(acct) if b[0] == first_acct] == [(None, "Eclipse")]
        with db.at(home.path):
            db.save_board(first_acct, {"model": "Eclipse", "down": 5000, "retired": True})
        cursors = settled(home, acct, cursors)
        with db.at(acct.path):
            assert next(b for b in db.list_boards() if b["id"] == first_acct)["retired"]
            db.save_board(first_acct, {"model": "Eclipse", "retired": False})
        cursors = settled(home, acct, cursors)
        assert not any(b[-1] for b in boards_on(home))
        # the same board edited on both: one rev up on each, the greater contents win on both
        with db.at(home.path):
            db.save_board(first_home, {"brand": "Unicorn", "notes": "shed"})
        with db.at(acct.path):
            db.save_board(first_home, {"brand": "Unicorn", "notes": "cellar"})
        before = clocks(home, acct)
        with db.at(acct.path):
            db.save_board(first_home, {"brand": "Unicorn", "notes": "cellar"})  # as it is: nothing to tell
        assert clocks(home, acct)[1] == before[1]
        cursors = settled(home, acct, cursors)
        assert [b[5] for b in boards_on(home) if b[0] == first_home] == ["shed"]
        # a new board goes on the wall at home, every game is moved to it, and the old one is removed
        with db.at(home.path):
            db.save_board("b-new", {"brand": "Winmau", "up": 5000, "down": None, "created": 5000})
            assert db.move_games("b-new", None, None, [first_home]) >= 3
            db.delete_board(first_home)
        cursors = settled(home, acct, cursors)
        assert first_home not in [b[0] for b in boards_on(acct)] and "b-new" in [b[0] for b in boards_on(acct)]
        assert rows(acct, "SELECT board FROM matches WHERE id = 'm-sd'") == [("b-new",)]
        assert rows(acct, "SELECT COUNT(*) FROM matches WHERE board = ?", first_home) == [(0,)]
        # a spare board removed on the account while home played a game on it: it comes back, with the game
        with db.at(home.path):
            db.save_board("b-spare", {"brand": "Spare", "created": 6000})
        cursors = settled(home, acct, cursors)
        with db.at(acct.path):
            db.delete_board("b-spare")
        with db.at(home.path):
            db.save_match("m-spare", {**match([home.holder, home.dave]), "board": "b-spare"})
        assert rows(home, "SELECT board FROM matches WHERE id = 'm-spare'") == [("b-spare",)]
        cursors = settled(home, acct, cursors)
        assert "b-spare" in [b[0] for b in boards_on(acct)] and "b-spare" in [b[0] for b in boards_on(home)]
        assert rows(acct, "SELECT board FROM matches WHERE id = 'm-spare'") == [("b-spare",)]
        # and the same news again changes nothing
        before = clocks(home, acct)
        both_ways(home, acct)
        assert clocks(home, acct) == before
        assert board_use(home)["Sam"] == board_use(acct)["Sam"]


def tournaments_travel():
    """A tournament arrives with its players mapped, takes a later update, and the same batch twice is nothing."""
    with pair() as (home, acct):
        cursors = settled(home, acct)

        def cup(seq, winner):
            ids = [home.holder, home.dave, home.eve]
            return {"seq": seq, "name": "Friday cup", "created": 7000, "finished": None if winner is None else 8000,
                    "abandoned": False, "winner": winner,
                    "data": {"rounds": 2, "entrants": [{"id": i, "name": n} for i, n in zip(ids, ("Sam", "Dave", "Eve"))],
                             "slots": [{"a": ids[0], "b": ids[1], "winner": ids[0] if winner else None, "match": "m-sd"},
                                       {"a": ids[2], "b": "bye", "winner": ids[2]}, {"a": None, "b": None, "winner": None}]}}
        with db.at(home.path):
            assert db.save_tournament("t-cup", cup(1, None))
            assert not db.save_tournament("t-cup", cup(1, None))  # (the same copy: not new)
        batch = changes(home, cursors[0])["records"]
        cursors = settled(home, acct, cursors)
        assert len(cups_on(acct)) == 1
        with db.at(acct.path):
            got = db.get_tournament("t-cup")
            assert [e["id"] for e in got["data"]["entrants"]] == [acct.holder, local_id(acct, uid_of(home, home.dave)),
                                                                   local_id(acct, uid_of(home, home.eve))]
            assert got["data"]["slots"][1]["b"] == "bye" and got["data"]["slots"][2]["a"] is None
        # a later copy from home, and one older than what the account has
        with db.at(home.path):
            assert db.save_tournament("t-cup", cup(2, home.holder))
        cursors = settled(home, acct, cursors)
        assert [t[1] for t in cups_on(acct)] == [2] and cups_on(acct)[0][6] == cups_on(home)[0][6]
        before = clocks(home, acct)
        assert take(acct, batch)["applied"] == 0 and clocks(home, acct) == before
        assert take(acct, batch)["applied"] == 0  # the same batch twice
        # an update on the account (a game played there) goes to home
        with db.at(acct.path):
            t = db.get_tournament("t-cup")
            db.save_tournament("t-cup", {**t, "seq": 3, "name": "Friday cup 2"})
        settled(home, acct, cursors)
        assert cups_on(home)[0][2] == "Friday cup 2"


def pair_moves_settings_and_cups():
    """Two players confirmed as one: their flag, career and tournaments are the one player's, on both sides."""
    with pair() as (home, acct):
        with db.at(acct.path):
            acct.ann = db.add_player("Ann")["id"]
        cursors = settled(home, acct)
        ann_at_home = local_id(home, uid_of(acct, acct.ann))
        dave_at_acct = local_id(acct, uid_of(home, home.dave))
        put_entry(home, home.dave, "flags", "GB")
        put_entry(home, home.dave, "careers", {"tier": 1, "saved": 50})
        put_entry(acct, acct.ann, "careers", {"tier": 2, "saved": 80})
        put_entry(acct, acct.ann, "flags", "IE")
        put_entry(acct, acct.ann, "flags", "AU")  # (rev 2: it is the greater, whoever keeps whom)
        with db.at(home.path):
            db.save_tournament("t-dave", {"seq": 1, "name": "Dave cup", "created": 1, "finished": None, "abandoned": False,
                                          "winner": home.dave, "data": {"entrants": [{"id": home.dave}, {"id": home.holder}],
                                                                        "slots": [{"a": home.dave, "b": home.holder, "winner": home.dave}]}})
        with db.at(acct.path):
            db.save_tournament("t-ann", {"seq": 1, "name": "Ann cup", "created": 2, "finished": None, "abandoned": False,
                                         "winner": None, "data": {"entrants": [{"id": acct.ann}, {"id": acct.holder}],
                                                                  "slots": [{"a": acct.ann, "b": "bye", "winner": None}]}})
        cursors = settled(home, acct, cursors)
        assert entries_on(home)["Dave"][0] == "GB" and entries_on(home)["Ann"][2] is None
        with db.at(home.path):
            assert syncdata.join([(uid_of(home, home.dave), uid_of(acct, acct.ann))], "link1") == 1
        settled(home, acct, cursors, rounds=4)
        assert len([n for n in named(home).values() if n in ("Dave", "Ann")]) == 1
        who = [n for n in named(home).values() if n in ("Dave", "Ann")][0]
        assert len([n for n in named(acct).values() if n in ("Dave", "Ann")]) == 1
        got = entries_on(home)[who]
        assert got[0] == "AU" and got[1] == {"tier": 2, "saved": 80}, got  # the greater rev's flag, the career saved last
        cups = {t[0]: t for t in cups_on(home)}
        assert set(cups) == {"t-dave", "t-ann"} and cups["t-dave"][6] == who == cups["t-dave"][6]
        assert who in cups["t-ann"][7] and who in cups["t-dave"][7]
        assert uid_of(home, home.dave) and rows(home, "SELECT COUNT(*) FROM players WHERE id = ?", ann_at_home)[0][0] <= 1


# Replaced in T12 (every player syncs: the holder-only rules are gone):
#  first_sync            rewritten: every player arrives once (the online opponent stays a stand-in); a seat now holds the
#                        player's own darts, and the stats of every player are compared on both sides (same()).
#  same_batch_twice      rewritten: its stored-state and clock checks stay; players are in the state and echoes are checked.
#  what_is_sent          rewritten: it asserted no names, no ids and nothing of games without the holder; now players are
#                        sent by shared id (never a local integer), every match goes, only an online room's names do not.
#  bots_keep_their_level rewritten: a bot is a player record with its level, not a "bot" on a stand-in seat.
#  disconnect_and_pair_again  renamed relink_same_account (+ disconnect_then_relink for changes made meanwhile).
#  offline_spell         rewritten: the sets list holds every set (s-dave was left out as not the holder's), and players move too.
#  deleted_match         kept, plus same(); the tombstone is no longer filtered to the holder's games.
#  in_pieces             rewritten: also each seat's player must come before its match.
#  standin_names_cannot_be_typed  kept; the stand-in is now at home (the online opponent), not on the account.
#  legacy_database       rewritten: players get shared ids and are sent first.
#  newer_copy_keeps_home_seat  replaced by online_seat_keeps_local_occupant: home Dave is a synced player now, so only an
#                        online seat (a stand-in) can keep a different local occupant.
#  renames_travel        rewritten: another player's rename now travels (it was asserted never sent).
#  name_clash            rewritten: the clash is with a player that arrives (Eve), and before the first sync.


def confirmed_pair_before_first_sync():
    confirmed_pair(True)


def confirmed_pair_after_first_sync():
    confirmed_pair(False)


def main():
    for case in (first_sync, same_batch_twice, what_is_sent, bots_keep_their_level, relink_same_account,
                 disconnect_then_relink, two_daves_apart, confirmed_pair_before_first_sync, confirmed_pair_after_first_sync,
                 offline_spell, deleted_match, in_pieces, standin_names_cannot_be_typed, legacy_database,
                 online_seat_keeps_local_occupant, abandoned_online_games, renames_travel, archive_and_back, dart_sets_travel, name_clash,
                 flags_travel, careers_travel, boards_travel, tournaments_travel, pair_moves_settings_and_cups):
        case()
        print(f"  {getattr(case, '__name__', 'case')}: ok")
    print("account sync tests passed")


if __name__ == "__main__":
    main()
