# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only

"""Boards (server/db.py): several boards, one on the wall, each game on one.

  python -m tests.test_boards
"""
import json
import sqlite3
import tempfile
from pathlib import Path

from server import db


def throw(player, rnd, seg, mult, src="tap"):
    return {"player": player, "round": rnd, "seg": seg, "mult": mult, "x": None, "y": None,
            "src": src, "bust": False, "ts": 1000 * rnd}


def match(seq, players, throws, started=1, board=None, game="x01", winner=None, darts=None):
    m = {"seq": seq, "game_id": game, "game_name": game.upper(), "opts": {"start": 501}, "log": [],
         "started": started, "players": players, "winner": winner, "duration": None, "throws": throws}
    if board is not None:
        m["board"] = board
    if darts is not None:
        m["darts"] = darts
    return m


def expect(exc, fn, *args):
    try:
        fn(*args)
    except exc:
        return
    raise AssertionError(f"{fn.__name__} should have raised {exc.__name__}")


def board_of(match_id):
    with db.connect() as c:
        return c.execute("SELECT board FROM matches WHERE id = ?", (match_id,)).fetchone()[0]


def old_database(path: Path, settings: dict | None):
    """A database as it was before boards: a match or two, and maybe settings.board."""
    db.prepare(path)
    with db.at(path):
        sam = db.add_player("Sam")
        db.save_match("old1", match(1, [sam["id"]], [throw(0, 1, 20, 1)], started=5000))
        db.save_match("old2", match(1, [sam["id"]], [throw(0, 1, 20, 1)], started=9000))
        if settings is not None:
            db.set_setting("settings", settings)
    c = sqlite3.connect(path)
    with c:  # back to before boards
        c.execute("DROP TABLE boards")
        c.execute("ALTER TABLE matches DROP COLUMN board")
    c.close()  # `with` only commits; an open file can't be deleted on Windows


def test_first_board_from_settings(tmp):
    path = tmp / "a.db"
    old_database(path, {"voice": True, "board": {"brand": "Winmau", "model": "Blade 6", "bought": 2024}})
    db.prepare(path)
    with db.at(path):
        boards = db.list_boards()
        assert len(boards) == 1, boards
        b = boards[0]
        assert (b["brand"], b["model"], b["bought"], b["down"]) == ("Winmau", "Blade 6", 2024, None)
        assert b["up"] == 5000  # since the first game
        assert board_of("old1") == board_of("old2") == b["id"]
        assert db.get_settings()["settings"] == {"voice": True}
    db.prepare(path)  # again: nothing more made
    with db.at(path):
        assert len(db.list_boards()) == 1


def test_first_board_without_settings(tmp):
    path = tmp / "b.db"
    old_database(path, None)
    db.prepare(path)
    with db.at(path):
        [b] = db.list_boards()
        assert b["brand"] is None and b["down"] is None
        assert board_of("old1") == b["id"]
    fresh = tmp / "c.db"
    db.prepare(fresh)
    with db.at(fresh):
        [b] = db.list_boards()
        assert b["down"] is None


def test_one_board_on_the_wall(tmp):
    with db.at(tmp / "d.db"):
        db.prepare(db.file())
        [first] = db.list_boards()
        db.save_board("new", {"brand": "Unicorn", "up": 50_000, "down": None, "created": 40_000})
        by = {b["id"]: b for b in db.list_boards()}
        assert by["new"]["down"] is None
        assert by[first["id"]]["down"] == 50_000
        # changing a board that is down leaves the wall alone
        db.save_board(first["id"], {**by[first["id"]], "notes": "turned twice"})
        assert {b["id"] for b in db.list_boards() if b["down"] is None} == {"new"}


def test_details_saved_without_dates_keep_the_dates(tmp):
    with db.at(tmp / "k.db"):
        db.prepare(db.file())
        [first] = db.list_boards()
        db.save_board("new", {"up": 500, "down": None})
        db.save_board(first["id"], {"notes": "turned"})  # a device that hasn't heard of the swap
        by = {b["id"]: b for b in db.list_boards()}
        assert by["new"]["down"] is None and by[first["id"]]["down"] == 500
        assert by[first["id"]]["notes"] == "turned"
        assert (db.save_board("fresh", {"brand": "X"})["up"], db.list_boards()[-1]["down"]) == (None, 0)


def test_board_checked(tmp):
    with db.at(tmp / "e.db"):
        db.prepare(db.file())
        expect(db.Invalid, db.save_board, "x", {"brand": "w" * 41})
        expect(db.Invalid, db.save_board, "x", {"bought": 1800})
        expect(db.Invalid, db.save_board, "x", {"colour": "red"})
        expect(db.Invalid, db.save_board, "bad id!", {})
        assert db.save_board("x", {"brand": "  Target  ", "notes": "", "down": 1, "up": 0})["brand"] == "Target"
        assert db.clean_board({"model": "", "notes": None}) is None


def test_delete_board_refused_when_used_or_on_wall(tmp):
    with db.at(tmp / "f.db"):
        db.prepare(db.file())
        [wall] = db.list_boards()
        expect(db.Invalid, db.delete_board, wall["id"])  # on the wall
        sam = db.add_player("Sam")
        db.save_board("used", {"up": 1, "down": 2})
        db.save_match("m", match(1, [sam["id"]], [], board="used"))
        expect(db.Invalid, db.delete_board, "used")
        db.save_board("spare", {"up": 1, "down": 2})
        db.delete_board("spare")
        assert "spare" not in [b["id"] for b in db.list_boards()]
        expect(db.NotFound, db.delete_board, "spare")


def test_match_gets_wall_board_and_keeps_it(tmp):
    with db.at(tmp / "g.db"):
        db.prepare(db.file())
        [wall] = db.list_boards()
        sam = db.add_player("Sam")
        db.save_match("a", match(1, [sam["id"]], []))  # an older app: no board said
        assert board_of("a") == wall["id"]
        db.save_match("b", match(1, [sam["id"]], [], board="nonesuch"))
        assert board_of("b") == wall["id"]
        db.save_board("other", {"up": 1, "down": 2})
        db.save_match("c", match(1, [sam["id"]], [], board="other"))
        assert board_of("c") == "other"
        # moved, then saved again by a device that still has the old board: stays moved
        db.move_games(wall["id"], None, None, ["other"])
        db.save_match("c", match(2, [sam["id"]], [], board="other"))
        assert board_of("c") == wall["id"]
        assert db.export_match("c")["board"] == wall["id"]


def test_move_games_since_and_before(tmp):
    with db.at(tmp / "h.db"):
        db.prepare(db.file())
        [old] = db.list_boards()
        sam = db.add_player("Sam")
        db.save_board("third", {"up": 1, "down": 2})
        db.save_match("m1", match(1, [sam["id"]], [], started=100))
        db.save_match("m2", match(1, [sam["id"]], [], started=200))
        db.save_match("m3", match(1, [sam["id"]], [], started=300, board="third"))
        db.save_board("new", {"up": 150, "down": None})
        # since 150, only games on the old board or none
        assert db.move_games("new", 150, None, [old["id"], None]) == 1
        assert [board_of(i) for i in ("m1", "m2", "m3")] == [old["id"], "new", "third"]
        # before 250, from any board
        assert db.move_games("third", None, 250, None) == 2
        assert [board_of(i) for i in ("m1", "m2", "m3")] == ["third", "third", "third"]
        expect(db.NotFound, db.move_games, "nonesuch", None, None, None)


def _two_boards(tmp, name):
    """Sam's games: two on the old board (one with the red darts), one on the new."""
    db.prepare(tmp / name)
    [old] = db.list_boards()
    sam = db.add_player("Sam")
    db.save_darts("red", {"player": sam["id"], "name": "Red"})
    db.save_board("new", {"up": 500, "down": None})
    db.save_match("o1", match(1, [sam["id"]], [throw(0, 1, 20, 3)] * 3, started=100, board=old["id"], darts=["red"]))
    db.save_match("o2", match(1, [sam["id"]], [throw(0, 1, 20, 1)] * 3, started=200, board=old["id"]))
    db.save_match("n1", match(1, [sam["id"]], [throw(0, 1, 5, 1)] * 2, started=600, board="new", darts=["red"]))
    return sam["id"], old["id"]


def test_stats_by_board(tmp):
    with db.at(tmp / "s1.db"):
        sam, old = _two_boards(tmp, "s1.db")
        assert db.stats(sam)["darts"] == 8
        st = db.stats(sam, board=old)
        assert st["darts"] == 6 and st["board"] == old
        assert [m["id"] for m in st["matches"]] == ["o1", "o2"]
        assert db.stats(sam, game_id="x01", board="new")["darts"] == 2
        expect(db.NotFound, db.stats, sam, None, None, "nonesuch")


def test_stats_board_and_darts(tmp):
    with db.at(tmp / "s2.db"):
        sam, old = _two_boards(tmp, "s2.db")
        st = db.stats(sam, darts="red", board=old)
        assert st["darts"] == 3 and st["trebles"] == 3
        assert [m["id"] for m in st["matches"]] == ["o1"]
        # the darts table is for the board picked
        red = next(g for g in st["gear"] if g["id"] == "red")
        assert red["games"] == 1


def test_stats_boards_use(tmp):
    with db.at(tmp / "s3.db"):
        sam, old = _two_boards(tmp, "s3.db")
        use = {b["id"]: b for b in db.stats(sam)["boards"]}
        assert (use[old]["games"], use[old]["darts"]) == (2, 6)
        assert (use["new"]["games"], use["new"]["darts"]) == (1, 2)
        assert use["new"]["down"] is None and use[old]["first"] == 100
        # with a set picked, the boards' use is for that set; the board filter leaves it whole
        use = {b["id"]: b for b in db.stats(sam, darts="red", board="new")["boards"]}
        assert (use[old]["games"], use["new"]["games"]) == (1, 1)


def test_put_away_keeps_games(tmp):
    with db.at(tmp / "away.db"):
        sam, old = _two_boards(tmp, "away.db")
        expect(db.Invalid, db.save_board, "new", {"retired": True})
        before = next(b for b in db.list_boards() if b["id"] == old)
        db.save_board(old, {**before, "retired": True})
        assert db.save_board(old, {"brand": "Updated"})["retired"]
        board = next(b for b in db.stats(sam)["boards"] if b["id"] == old)
        assert board["retired"] and board["games"] == 2 and board["down"] == before["down"]
        restored = db.save_board(old, {"retired": False})
        assert not restored["retired"] and restored["brand"] == "Updated"
        assert board_of("o1") == old and board_of("o2") == old


def test_history_says_board(tmp):
    with db.at(tmp / "s4.db"):
        sam, old = _two_boards(tmp, "s4.db")
        assert {m["id"]: m["board"] for m in db.stats(sam)["matches"]} == {"o1": old, "o2": old, "n1": "new"}


def test_board_wear_and_rotations(tmp):
    with db.at(tmp / "wear.db"):
        db.prepare(db.file())
        [wall] = db.list_boards()
        sam = db.add_player("Sam")

        # Validation of rotations and wear_limit
        expect(db.Invalid, db.save_board, wall["id"], {"wear_limit": 50})
        expect(db.Invalid, db.save_board, wall["id"], {"wear_limit": 100000})
        expect(db.Invalid, db.save_board, wall["id"], {"rotations": [{"at": 1000, "steps": 0}]})
        expect(db.Invalid, db.save_board, wall["id"], {"rotations": [{"at": 1000, "steps": 25}]})

        # Throw 3 darts at 20 (ts=1000), plus bot/visit/miss/bull darts that must NOT count toward wedges
        t1 = [
            {**throw(0, 1, 20, 3, src="cam"), "ts": 1000},
            {**throw(0, 1, 20, 1, src="tap"), "ts": 1100},
            {**throw(0, 1, 20, 1, src="cam"), "ts": 1200},
            {**throw(0, 1, 20, 1, src="bot"), "ts": 1300},
            {**throw(0, 1, 20, 1, src="visit"), "ts": 1400},
            {**throw(0, 1, 0, 0, src="miss"), "ts": 1500},
            {**throw(0, 1, 25, 2, src="cam"), "ts": 1600},
        ]
        db.save_match("m1", match(1, [sam["id"]], t1, started=1000, board=wall["id"]))
        w1 = db.board_wear(wall["id"])
        assert w1["offset"] == 0 and w1["total"] == 3 and w1["since_total"] == 3
        assert w1["wedges"][0] == 3 and w1["since"][0] == 3
        assert w1["wear_limit"] == db.WEAR_DEFAULT

        # Rotate 2 wedges clockwise at ts=2000 (physical wedge 18 moves to 20; physical wedge 0 moves to 18)
        saved = db.save_board(wall["id"], {"rotations": [{"at": 2000, "steps": 2}], "wear_limit": 1000})
        assert saved["rotations"] == [{"at": 2000, "steps": 2}] and saved["wear_limit"] == 1000
        # Saving details without rotations/wear_limit keeps them intact
        kept = db.save_board(wall["id"], {"brand": "Winmau"})
        assert kept["rotations"] == [{"at": 2000, "steps": 2}] and kept["wear_limit"] == 1000

        # Throw 2 darts at 20 (hits physical wedge 18) and 1 dart at 18 (hits physical wedge 0) at ts=3000
        t2 = [
            {**throw(0, 1, 20, 3, src="cam"), "ts": 3000},
            {**throw(0, 1, 20, 1, src="cam"), "ts": 3100},
            {**throw(0, 1, 18, 1, src="cam"), "ts": 3200},
        ]
        db.save_match("m2", match(1, [sam["id"]], t2, started=3000, board=wall["id"]))
        w2 = db.board_wear(wall["id"])
        assert w2["offset"] == 2 and w2["total"] == 6 and w2["since_total"] == 3
        assert w2["wedges"][0] == 4 and w2["since"][0] == 1  # physical 0: 3 before + 1 after
        assert w2["wedges"][18] == 2 and w2["since"][18] == 2  # physical 18: 2 after rotation
        assert w2["wear_limit"] == 1000 and w2["rotations"] == 1 and w2["last_rotated"] == 2000
        assert db.board_wear()[wall["id"]] == w2
        expect(db.NotFound, db.board_wear, "nonesuch")


def main():
    with tempfile.TemporaryDirectory() as t:
        tmp = Path(t)
        for name, fn in list(globals().items()):
            if name.startswith("test_"):
                fn(tmp)
    print("OK")


if __name__ == "__main__":
    main()
