# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only

"""What the trial wants to know about one account, worked out from its games.

How accurate were the cameras? Every saved dart says how it was entered
(throws.src: 'cam', 'tap' or 'miss'), but a dart that was undone is not in the
saved game at all, so the app also records a "correction" each time a
camera-scored dart is undone and replaced by hand. From those:

  kept       camera darts still in the saved games: the cameras had them right
  corrected  camera darts the person replaced by hand: the cameras had them wrong
  missed     darts entered by hand in a game the cameras were scoring, other
             than corrections: the cameras did not see them
  accuracy   kept / (kept + corrected + missed)

Games with no camera dart at all (scored wholly by hand) say nothing about the
cameras and are left out of "missed".

Do players compare sets of darts? (The evidence asked for before any thought of
suggesting darts to people: see docs/superpowers/specs/2026-11-22-my-darts-design.md.)

  sets       sets of darts the account's players have added
  comparing  players with two or more sets that each have ENOUGH_DARTS single
             darts thrown: enough for the Stats page to put them side by side

And boards, the same way (every account starts with one):

  boards            boards the account has added
  comparing_boards  players who have ENOUGH_DARTS single darts on each of two or more boards
"""
from pathlib import Path
import threading

from . import db

ENOUGH_DARTS = 300  # the Stats page's ENOUGH.trebles (web/stats.js)
STEPS = ["Signed up", "Paired", "Calibrated", "First camera dart", "Played 2+ days"]

_CACHE_LOCK = threading.Lock()
_CACHE: dict[Path, tuple[tuple, dict]] = {}


def db_sig(db_file: Path):
    """Cheap file signature for an account SQLite database (main file + WAL), or None if absent."""
    try:
        st = db_file.stat()
    except OSError:
        return None
    try:
        wst = Path(f"{db_file}-wal").stat()
        wsig = (wst.st_mtime_ns, wst.st_size, wst.st_ino)
    except OSError:
        wsig = None
    return ((st.st_mtime_ns, st.st_size, st.st_ino), wsig)


def empty_numbers(corrected: int = 0) -> dict:
    """Numbers for an account that has no database yet (zero games, one default board)."""
    return {
        "games": 0, "finished": 0, "darts": 0, "kept": 0, "corrected": corrected, "missed": 0,
        "accuracy": (0.0 if corrected else None), "days_played": 0, "last_played": None,
        "played_ms": 0, "by_game": {}, "sets": 0, "comparing": 0, "boards": 1, "comparing_boards": 0,
    }


def _scan_numbers(db_file: Path) -> dict:
    with db.at(db_file), db.connect() as c:
        games, finished, days_played, last_played, played_ms = c.execute(
            f"SELECT COUNT(*), COUNT(finished), COUNT(DISTINCT started / 86400000), MAX(started), "
            f"COALESCE(SUM({db.PLAYED_MS}), 0) FROM matches m"
        ).fetchone()
        sets, boards = c.execute(
            "SELECT (SELECT COUNT(*) FROM dart_sets), (SELECT COUNT(*) FROM boards)"
        ).fetchone()
        if not games:
            return {
                "games": 0, "finished": 0, "darts": 0, "kept": 0, "by_hand": 0,
                "days_played": 0, "last_played": None, "played_ms": 0, "by_game": {},
                "sets": sets, "comparing": 0, "boards": boards, "comparing_boards": 0,
            }
        by_game = {r["game_id"]: r["n"] for r in
                   c.execute("SELECT game_id, COUNT(*) AS n FROM matches GROUP BY game_id ORDER BY n DESC")}
        # a stand-in's throws were thrown elsewhere (the same rule as db.total_darts)
        own = "player_id NOT IN (SELECT id FROM players WHERE name GLOB ?)"
        standin = db.STANDIN_NAME + "*~*~*"
        darts, kept = c.execute(
            f"SELECT COUNT(*), COALESCE(SUM(src = 'cam'), 0) FROM throws WHERE {own}", (standin,)
        ).fetchone()
        by_hand = c.execute(
            f"""SELECT COUNT(*) FROM throws WHERE src IN ('tap', 'miss') AND {own}
               AND match_id IN (SELECT DISTINCT match_id FROM throws WHERE src = 'cam')""", (standin,)
        ).fetchone()[0] if kept else 0
        comparing = c.execute("""
            SELECT COUNT(*) FROM (SELECT player_id FROM (
              SELECT mp.player_id FROM throws t
              JOIN match_players mp ON mp.match_id = t.match_id AND mp.player_id = t.player_id
              WHERE mp.darts IS NOT NULL AND COALESCE(t.src, '') <> 'visit'
              GROUP BY mp.player_id, mp.darts HAVING COUNT(*) >= ?)
            GROUP BY player_id HAVING COUNT(*) >= 2)""", (ENOUGH_DARTS,)).fetchone()[0] if sets >= 2 else 0
        comparing_boards = c.execute("""
            SELECT COUNT(*) FROM (SELECT player_id FROM (
              SELECT t.player_id FROM throws t JOIN matches m ON m.id = t.match_id
              WHERE m.board IS NOT NULL AND COALESCE(t.src, '') NOT IN ('visit', 'bot')
              GROUP BY t.player_id, m.board HAVING COUNT(*) >= ?)
            GROUP BY player_id HAVING COUNT(*) >= 2)""", (ENOUGH_DARTS,)).fetchone()[0] if boards >= 2 else 0
        return {
            "games": games, "finished": finished, "darts": darts, "kept": kept, "by_hand": by_hand,
            "days_played": days_played, "last_played": last_played, "played_ms": played_ms,
            "by_game": by_game, "sets": sets, "comparing": comparing,
            "boards": boards, "comparing_boards": comparing_boards,
        }


def numbers(db_file: Path, corrected: int) -> dict:
    sig = db_sig(db_file)
    if sig is None:
        return empty_numbers(corrected)
    with _CACHE_LOCK:
        hit = _CACHE.get(db_file)
    if hit is not None and hit[0] == sig:
        raw = hit[1]
    else:
        raw = _scan_numbers(db_file)
        with _CACHE_LOCK:
            _CACHE[db_file] = (sig, raw)
    kept = raw["kept"]
    missed = max(0, raw["by_hand"] - corrected)
    judged = kept + corrected + missed
    return {
        "games": raw["games"], "finished": raw["finished"], "darts": raw["darts"],
        "kept": kept, "corrected": corrected, "missed": missed,
        "accuracy": kept / judged if judged else None,
        "days_played": raw["days_played"], "last_played": raw["last_played"],
        "played_ms": raw["played_ms"], "by_game": dict(raw["by_game"]),
        "sets": raw["sets"], "comparing": raw["comparing"],
        "boards": raw["boards"], "comparing_boards": raw["comparing_boards"],
    }


def steps(account: dict, helper: dict | None, n: dict, calibrated_events: int, phone_found: int = 0) -> list[bool]:
    """How far along the trial's path the account is, one True/False per STEPS entry.
    A phone that found the board counts as paired and calibrated: it is the camera."""
    paired = helper is not None or phone_found > 0
    calibrated = phone_found > 0 or (helper is not None and (bool(helper.get("calibrated")) or calibrated_events > 0))
    return [True, paired, calibrated, n["kept"] > 0, n["days_played"] >= 2]
