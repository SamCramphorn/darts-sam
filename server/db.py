# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only

"""Local SQLite storage: players, their darts, settings, matches and every throw.

One file, data/dartssam.db, created on first run. Back it up by copying it.

The app sends the whole match (its log plus one row per dart) every time it
changes, and the server replaces what it had. That keeps Undo simple: an
undone dart simply isn't in the next copy.

All times are milliseconds since 1970 (what JavaScript's Date.now() gives).
"""
import json
import math
import re
import secrets
import sqlite3
import time
from contextlib import contextmanager
from contextvars import ContextVar
from pathlib import Path

from . import paths

DB_PATH = paths.HOME / "data" / "dartssam.db"

SCHEMA = """
CREATE TABLE IF NOT EXISTS players (
  id       INTEGER PRIMARY KEY,
  name     TEXT NOT NULL UNIQUE COLLATE NOCASE,
  created  INTEGER NOT NULL,
  archived INTEGER NOT NULL DEFAULT 0,     -- removed players keep their throws
  bot      INTEGER                         -- a computer player: its level (NULL for a person)
);
CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL                      -- JSON
);
CREATE TABLE IF NOT EXISTS matches (
  id        TEXT PRIMARY KEY,              -- made up by the app
  seq       INTEGER NOT NULL,              -- goes up with every change; stale saves are ignored
  game_id   TEXT NOT NULL,
  game_name TEXT NOT NULL,
  opts      TEXT NOT NULL,                 -- JSON
  log       TEXT NOT NULL,                 -- JSON, the engine's replay log
  started   INTEGER NOT NULL,
  finished  INTEGER,                       -- NULL while in progress / abandoned
  duration  INTEGER,                       -- ms from start to the winning dart; NULL until won
  paused_ms INTEGER NOT NULL DEFAULT 0,    -- ms paused away from the game screen before the last throw
  winner_id INTEGER REFERENCES players(id)
);
CREATE TABLE IF NOT EXISTS dart_sets (     -- a player's darts, like a runner's shoes
  id        TEXT PRIMARY KEY,              -- made up by the app
  player_id INTEGER NOT NULL REFERENCES players(id),
  name      TEXT NOT NULL,
  grams     REAL,                          -- weight, if given
  created   INTEGER NOT NULL,
  retired   INTEGER NOT NULL DEFAULT 0,    -- put away: off the menu, kept in the stats
  details   TEXT                           -- JSON: brand, barrel and so on (see DARTS_DETAILS); NULL if none given
);
CREATE TABLE IF NOT EXISTS boards (        -- the household's boards; the one with no "down" is on the wall
  id        TEXT PRIMARY KEY,              -- made up by the app
  brand     TEXT, model TEXT,              -- as typed, if given
  bought    INTEGER,                       -- the year it was bought
  notes     TEXT,
  up        INTEGER,                       -- ms: when it went up on the wall
  down      INTEGER,                       -- ms: when it came down; NULL while it is up
  created   INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS tournaments (   -- knockout tournaments: the whole bracket is kept as JSON
  id        TEXT PRIMARY KEY,              -- made up by the app
  seq       INTEGER NOT NULL,              -- goes up with every change; stale saves are ignored
  name      TEXT NOT NULL,
  data      TEXT NOT NULL,                 -- JSON: game options, rounds, entrants, the bracket's slots
  created   INTEGER NOT NULL,
  finished  INTEGER,                       -- NULL while going
  abandoned INTEGER NOT NULL DEFAULT 0,
  winner_id INTEGER REFERENCES players(id)
);
CREATE TABLE IF NOT EXISTS match_players (
  match_id  TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  position  INTEGER NOT NULL,              -- throwing order, 0 first
  player_id INTEGER NOT NULL REFERENCES players(id),
  darts     TEXT,                          -- the dart_sets id they threw with; NULL if not said
  PRIMARY KEY (match_id, position)
);
CREATE TABLE IF NOT EXISTS throws (
  id        INTEGER PRIMARY KEY,
  match_id  TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  player_id INTEGER NOT NULL REFERENCES players(id),
  round     INTEGER NOT NULL,              -- (match, player, round) is one visit
  seg       INTEGER NOT NULL,              -- 1-20, 25 for bull, 0 for a miss
  mult      INTEGER NOT NULL,              -- 0 miss, 1 single, 2 double, 3 treble
  x         REAL,                          -- mm from the bull, NULL if unknown (Miss button)
  y         REAL,
  src       TEXT,                          -- 'cam', 'tap', 'miss', 'visit' or 'bot' (a computer player's)
  bust      INTEGER NOT NULL DEFAULT 0,    -- part of a bust visit (scores nothing)
  ts        INTEGER
);
CREATE INDEX IF NOT EXISTS throws_player ON throws(player_id);
CREATE INDEX IF NOT EXISTS throws_match ON throws(match_id);
CREATE INDEX IF NOT EXISTS match_players_player ON match_players(player_id);
CREATE INDEX IF NOT EXISTS throws_player_ts ON throws(player_id, ts DESC, id DESC);
"""


class NotFound(Exception):
    pass


class Invalid(Exception):
    pass


def now_ms() -> int:
    return int(time.time() * 1000)


# The hosted version (host.py) keeps each account's games in a file of its own
# and says which one with at(); everywhere else this stays unset and DB_PATH is used.
_file: ContextVar[Path | None] = ContextVar("db_file", default=None)


@contextmanager
def at(path: Path | None):
    """Within this block every function here works on `path` (None: the usual file)."""
    token = _file.set(path)
    try:
        yield
    finally:
        _file.reset(token)


def file() -> Path:
    """The database every function here is working on now."""
    return _file.get() or DB_PATH


@contextmanager
def connect():
    db = sqlite3.connect(_file.get() or DB_PATH, timeout=10)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA foreign_keys = ON")
    try:
        with db:  # commit on success, roll back on error
            yield db
    finally:
        db.close()


def _adopt_old_db():
    """The app used to be called OmniSam, and DartsOmni before that: carry
    the old database over once."""
    if DB_PATH.exists():
        return
    for name in ("omnisam.db", "dartsomni.db"):   # newest name first
        old = DB_PATH.with_name(name)
        if not old.exists():
            continue
        with sqlite3.connect(old) as db:  # fold any -wal file into the main file
            db.execute("PRAGMA wal_checkpoint(TRUNCATE)")
        db.close()
        old.rename(DB_PATH)
        for ext in ("-wal", "-shm"):
            old.with_name(old.name + ext).unlink(missing_ok=True)
        return


def init(path=None):
    global DB_PATH
    if path:
        DB_PATH = Path(path)
    else:
        _adopt_old_db()
    prepare(DB_PATH)


def prepare(path: Path):
    """Make `path` a database ready to use; harmless on one that already is."""
    path.parent.mkdir(parents=True, exist_ok=True)
    with at(path), connect() as db:
        db.execute("PRAGMA journal_mode = WAL")  # survives a power cut mid-write
        db.executescript(SCHEMA)
        # Databases from before games were timed: add the column, leave old games untimed.
        if "duration" not in [c["name"] for c in db.execute("PRAGMA table_info(matches)")]:
            db.execute("ALTER TABLE matches ADD COLUMN duration INTEGER")
        if "paused_ms" not in [c["name"] for c in db.execute("PRAGMA table_info(matches)")]:
            db.execute("ALTER TABLE matches ADD COLUMN paused_ms INTEGER NOT NULL DEFAULT 0")
        # From before darts were tracked: nobody's darts are known for the games already played.
        if "darts" not in [c["name"] for c in db.execute("PRAGMA table_info(match_players)")]:
            db.execute("ALTER TABLE match_players ADD COLUMN darts TEXT")
        # From before there were computer players: everyone already here is a person.
        if "bot" not in [c["name"] for c in db.execute("PRAGMA table_info(players)")]:
            db.execute("ALTER TABLE players ADD COLUMN bot INTEGER")
        # From before a set of darts could say more than its name and weight.
        if "details" not in [c["name"] for c in db.execute("PRAGMA table_info(dart_sets)")]:
            db.execute("ALTER TABLE dart_sets ADD COLUMN details TEXT")
        # From before there could be several boards: each game is on one.
        if "board" not in [c["name"] for c in db.execute("PRAGMA table_info(matches)")]:
            db.execute("ALTER TABLE matches ADD COLUMN board TEXT")
        if not db.execute("SELECT 1 FROM boards").fetchone():
            _first_board(db)
        _track_changes(db)


# ---------- change tracking ----------
# What a linked account has not seen yet (syncdata.py). Every change to a match, a set of darts or a
# player (made, renamed, removed, brought back, given a flag or a career), board or tournament takes the next number of one counter (no clocks: two
# computers' need not agree), and a match thrown away leaves a tombstone, so that an older copy of it
# does not bring it back. Every player has a uid, the id the other side knows them by; sync_ids says,
# for each link, which player here is which uid there (when a pair was confirmed, that is not their own).
def _track_changes(db):
    """Add what change tracking needs, and number whatever has no number yet."""
    db.execute("CREATE TABLE IF NOT EXISTS sync_clock (id INTEGER PRIMARY KEY CHECK(id=1), n INTEGER NOT NULL)")
    db.execute("INSERT OR IGNORE INTO sync_clock (id, n) VALUES (1, 0)")
    db.execute("CREATE TABLE IF NOT EXISTS tombstones "
               "(id TEXT PRIMARY KEY, seq INTEGER NOT NULL, chg INTEGER NOT NULL, players TEXT)")
    db.execute("CREATE TABLE IF NOT EXISTS sync_ids (link TEXT NOT NULL, uid TEXT NOT NULL, "
               "player_id INTEGER NOT NULL, chg INTEGER NOT NULL, PRIMARY KEY (link, uid))")
    for table, column, kind in (("matches", "chg", "INTEGER"), ("dart_sets", "chg", "INTEGER"),
                                ("dart_sets", "rev", "INTEGER NOT NULL DEFAULT 0"), ("players", "standin", "TEXT"),
                                ("players", "chg", "INTEGER"), ("players", "name_rev", "INTEGER NOT NULL DEFAULT 0"),
                                # the name as synced, when the one here had to differ (another player has it)
                                ("players", "synced_name", "TEXT"), ("players", "uid", "TEXT"),
                                # goes up when a player is removed or brought back
                                ("players", "rev", "INTEGER NOT NULL DEFAULT 0"),
                                # boards and tournaments are told like matches; a board's rev goes up with every change,
                                # a match's board_rev when its games are moved to another board; a tombstone says what it is
                                ("boards", "retired", "INTEGER NOT NULL DEFAULT 0"),
                                ("boards", "chg", "INTEGER"), ("boards", "rev", "INTEGER NOT NULL DEFAULT 0"),
                                ("boards", "rotations", "TEXT"), ("boards", "wear_limit", "INTEGER"),
                                ("matches", "board_rev", "INTEGER NOT NULL DEFAULT 0"), ("tournaments", "chg", "INTEGER"),
                                ("tombstones", "what", "TEXT NOT NULL DEFAULT 'match'")):
        if column not in [c["name"] for c in db.execute(f"PRAGMA table_info({table})")]:
            db.execute(f"ALTER TABLE {table} ADD COLUMN {column} {kind}")
    db.execute("UPDATE players SET uid = 'p' || lower(hex(randomblob(8))) WHERE uid IS NULL")
    db.execute("CREATE UNIQUE INDEX IF NOT EXISTS players_uid ON players(uid)")
    db.execute("CREATE TRIGGER IF NOT EXISTS players_mint_uid AFTER INSERT ON players WHEN NEW.uid IS NULL "
               "BEGIN UPDATE players SET uid = 'p' || lower(hex(randomblob(8))) WHERE id = NEW.id; END")
    db.execute("CREATE UNIQUE INDEX IF NOT EXISTS players_standin ON players(standin) WHERE standin IS NOT NULL")
    # One number each, so that a batch cut short (changes_since's limit) leaves none behind.
    for table, order in (("dart_sets", "created"), ("matches", "started"), ("players", "created"),
                         ("boards", "created"), ("tournaments", "created")):
        for r in db.execute(f"SELECT id FROM {table} WHERE chg IS NULL ORDER BY {order}, id").fetchall():
            db.execute(f"UPDATE {table} SET chg = ? WHERE id = ?", (_tick(db), r["id"]))


def _tick(db) -> int:
    """The next change number."""
    db.execute("UPDATE sync_clock SET n = n + 1 WHERE id = 1")
    return db.execute("SELECT n FROM sync_clock WHERE id = 1").fetchone()[0]


# ---------- players ----------
NAME_MAX = 16


def _clean_name(name: str) -> str:
    name = " ".join(str(name).split())
    if not 1 <= len(name) <= NAME_MAX:
        raise Invalid(f"a name needs 1 to {NAME_MAX} characters")
    return name


def _player(row) -> dict:
    # A computer player says its level; a person has no "bot" at all.
    return {"id": row["id"], "name": row["name"], **({"bot": row["bot"]} if row["bot"] else {})}


# A stand-in is whoever else was in a game that came from a linked account: a hidden (archived)
# player whose name is longer than NAME_MAX, so nobody can type it, and match it or bring it back.
STANDIN_NAME = "~sync-stand-in~"


def _shown_name(name: str, standin: str | None) -> str:
    """A player's name as a game shows it. A stand-in's standin is "link|number|bot level or 0"."""
    if not standin:
        return name
    _link, n, bot = standin.rsplit("|", 2)
    if bot != "0":
        return "Computer"
    return "Opponent" if n == "1" else f"Opponent {n}"


def list_players() -> list[dict]:
    with connect() as db:
        return [_player(r) for r in db.execute(
            "SELECT * FROM players WHERE archived = 0 ORDER BY name")]


BOT_LEVELS = 99  # the most levels a computer player could have (the app has the real list: web/bot.js)


@contextmanager
def _given(name: str):
    """Within this block a name is given that nobody had a moment ago. Another device may have given it since: that is
    refused like any name already taken, and the app then uses the player there is."""
    try:
        yield
    except sqlite3.IntegrityError:
        raise Invalid(f"there is already a player called {name}") from None


def add_player(name: str, bot: int | None = None) -> dict:
    """Create a player. Adding a removed player's name brings them back,
    history and all. bot: the level of a computer player (the app plays its
    darts and saves them like anyone's), or None for a person."""
    name = _clean_name(name)
    if bot is not None and not 1 <= bot <= BOT_LEVELS:
        raise Invalid("no such level of computer player")
    with connect() as db:
        row = db.execute("SELECT * FROM players WHERE name = ?", (name,)).fetchone()
        if row and not row["archived"]:
            raise Invalid(f"there is already a player called {row['name']}")
        if row:
            db.execute("UPDATE players SET archived = 0, bot = ?, rev = rev + 1, chg = ? WHERE id = ?",
                       (bot, _tick(db), row["id"]))
            _rename(db, row["id"], name)
            return _player({"id": row["id"], "name": name, "bot": bot})
        with _given(name):
            cur = db.execute("INSERT INTO players (name, created, bot, chg) VALUES (?, ?, ?, ?)",
                             (name, now_ms(), bot, _tick(db)))
        return _player({"id": cur.lastrowid, "name": name, "bot": bot})


def player_named(name: str) -> int:
    """The id of the player called this, made now if there is none."""
    name = _clean_name(name)
    with connect() as db:
        find = "SELECT id FROM players WHERE name = ?"
        row = db.execute(find, (name,)).fetchone()
        if not row:  # (another game of theirs, saved at the same moment, may add them first)
            db.execute("INSERT INTO players (name, created, chg) VALUES (?, ?, ?) ON CONFLICT (name) DO NOTHING",
                       (name, now_ms(), _tick(db)))
            row = db.execute(find, (name,)).fetchone()
        return row["id"]


def rename_player(player_id: int, name: str) -> dict:
    name = _clean_name(name)
    with connect() as db:
        clash = db.execute("SELECT name FROM players WHERE name = ? AND id <> ?",
                           (name, player_id)).fetchone()
        if clash:
            raise Invalid(f"there is already a player called {clash['name']}")
        if not db.execute("SELECT 1 FROM players WHERE id = ?", (player_id,)).fetchone():
            raise NotFound("no such player")
        with _given(name):
            _rename(db, player_id, name)
        return {"id": player_id, "name": name}


def _rename(db, player_id: int, name: str):
    """A name given here: if it is a new one, it outranks what a linked account has."""
    if db.execute("SELECT name FROM players WHERE id = ?", (player_id,)).fetchone()["name"] != name:
        db.execute("UPDATE players SET name = ?, synced_name = NULL, name_rev = name_rev + 1, chg = ? WHERE id = ?",
                   (name, _tick(db), player_id))


def _free_name(db, name: str, player_id: int) -> str:
    """`name`, or if another player has it (removed ones too), "name (2)" and so on, within NAME_MAX."""
    free, n = name, 1
    while db.execute("SELECT 1 FROM players WHERE name = ? AND id <> ?", (free, player_id)).fetchone():
        n += 1
        free = f"{name[:NAME_MAX - len(f' ({n})')].rstrip()} ({n})"
    return free


def remove_player(player_id: int):
    """Hide a player from the lists. Their matches and throws are kept."""
    with connect() as db:
        row = db.execute("SELECT archived FROM players WHERE id = ?", (player_id,)).fetchone()
        if not row:
            raise NotFound("no such player")
        if not row["archived"]:  # (removing one already removed changes nothing, so nothing is sent)
            db.execute("UPDATE players SET archived = 1, rev = rev + 1, chg = ? WHERE id = ?", (_tick(db), player_id))


# ---------- darts ----------
# Each player can have several sets of darts and say which they threw with in
# each game, so their stats can be seen set by set. The app makes up a set's id
# (as it does a match's), so a set added with no server needs no renumbering later.
DARTS_NAME_MAX = 24
_ID = re.compile(r"^[\w-]{1,64}$")
# What else can be said about a set, every part of it optional: each field and
# either the choices it can take or, for words typed in, how long they can be.
# The same list is in web/sync.js (DARTS_DETAILS), which checks the same way.
DARTS_DETAILS = {
    "brand": 40,
    "tungsten": [80, 85, 90, 95, 97],  # per cent
    "shape": ["straight", "torpedo", "bomb", "scalloped", "other"],
    "grip": ["smooth", "light", "medium", "heavy"],
    "shaft": ["short", "inbetween", "medium", "long"],
    "flight": ["standard", "slim", "kite", "pear", "small", "other"],
    "notes": 120,
}


def clean_details(details) -> dict | None:
    """A set's details checked and tidied: empty fields dropped, words typed in
    with their spaces tidied, None if nothing is left. Anything not in
    DARTS_DETAILS, or not one of a field's choices, is refused."""
    if details is None:
        return None
    if not isinstance(details, dict):
        raise Invalid("a set's details must be a list of fields")
    out = {}
    for key, value in details.items():
        rule = DARTS_DETAILS.get(key)
        if rule is None:
            raise Invalid(f"darts have no detail called {key}")
        if value is None or value == "":
            continue
        if isinstance(rule, int):
            value = " ".join(str(value).split())
            if len(value) > rule:
                raise Invalid(f"the {key} can be at most {rule} characters")
            if value:
                out[key] = value
        elif value in rule and not isinstance(value, bool):
            out[key] = value
        else:
            raise Invalid(f"{value!r} is not one of the choices for {key}")
    return out or None


def _dart_set(row) -> dict:
    return {"id": row["id"], "player": row["player_id"], "name": row["name"], "grams": row["grams"],
            "created": row["created"], "retired": bool(row["retired"]),
            "details": json.loads(row["details"]) if row["details"] else None}


def list_darts() -> list[dict]:
    """Every player's darts, put away ones too, oldest first."""
    with connect() as db:
        return [_dart_set(r) for r in db.execute("SELECT * FROM dart_sets ORDER BY created, id")]


def _clean_set(darts_id: str, d: dict) -> tuple[str, float | None]:
    """A set of darts' id checked, and its name and weight checked and tidied."""
    if not _ID.match(darts_id):
        raise Invalid("a set of darts needs an id of letters, numbers, - and _")
    name = " ".join(str(d.get("name", "")).split())
    if not 1 <= len(name) <= DARTS_NAME_MAX:
        raise Invalid(f"a set of darts needs a name of 1 to {DARTS_NAME_MAX} characters")
    grams = d.get("grams")
    if grams is not None and not 1 <= grams <= 100:
        raise Invalid("darts weigh between 1 and 100 grams")
    return name, grams


def save_darts(darts_id: str, d: dict) -> dict:
    """Add a set of darts, or change one: d has player, name, grams (or None),
    retired and details (or None: see clean_details). Without details, the
    set keeps any it has: an older app that has not heard of them leaves them
    alone. A set stays with the player it was made for."""
    name, grams = _clean_set(darts_id, d)
    keep = "details" not in d
    details = clean_details(d.get("details"))
    with connect() as db:
        if not db.execute("SELECT 1 FROM players WHERE id = ?", (d["player"],)).fetchone():
            raise Invalid("unknown player id")
        old = db.execute("SELECT player_id FROM dart_sets WHERE id = ?", (darts_id,)).fetchone()
        if old and old["player_id"] != d["player"]:
            raise Invalid("those darts belong to another player")
        db.execute(
            "INSERT INTO dart_sets (id, player_id, name, grams, created, retired, details, rev, chg) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?) "
            "ON CONFLICT(id) DO UPDATE SET name = excluded.name, grams = excluded.grams, retired = excluded.retired, "
            "rev = dart_sets.rev + 1, chg = excluded.chg"
            + ("" if keep else ", details = excluded.details"),
            (darts_id, d["player"], name, grams, int(d.get("created") or now_ms()), int(bool(d.get("retired"))),
             json.dumps(details) if details else None, _tick(db)))
        return _dart_set(db.execute("SELECT * FROM dart_sets WHERE id = ?", (darts_id,)).fetchone())


# ---------- boards ----------
# The household's boards (not a player's: everyone throws at the same one). One is on the
# wall at a time, and each game is on the board that was up when it started (matches.board),
# so the stats can be seen board by board. The same checks are in web/sync.js (cleanBoard).
BOARD_MAX = {"brand": 40, "model": 40, "notes": 120}
BOARD_SEGMENTS = (20, 1, 18, 4, 13, 6, 10, 15, 2, 17, 3, 19, 7, 16, 8, 11, 14, 9, 12, 5)
_SEG_INDEX = {s: i for i, s in enumerate(BOARD_SEGMENTS)}
WEAR_DEFAULT = 1500
WEAR_MIN, WEAR_MAX = 100, 50000
ROTATIONS_MAX = 500


def clean_rotations(rotations) -> list[dict] | None:
    """A board's physical rotation log: [{at: ms, steps: int}] sorted by time.
    steps is clockwise wedges turned (-19..19, non-zero)."""
    if rotations is None or rotations == []:
        return None
    if not isinstance(rotations, list):
        raise Invalid("rotations must be a list")
    if len(rotations) > ROTATIONS_MAX:
        raise Invalid(f"at most {ROTATIONS_MAX} rotations can be recorded")
    out = []
    for entry in rotations:
        if not isinstance(entry, dict):
            raise Invalid("each rotation needs a time and steps")
        at, steps = entry.get("at"), entry.get("steps")
        if not isinstance(at, (int, float)) or isinstance(at, bool) or at < 0:
            raise Invalid("a rotation needs a valid time")
        if not isinstance(steps, int) or isinstance(steps, bool) or steps == 0 or not -19 <= steps <= 19:
            raise Invalid("rotation steps must be between -19 and 19 (not 0)")
        out.append({"at": int(at), "steps": steps})
    out.sort(key=lambda r: r["at"])
    return out


def clean_wear_limit(limit) -> int | None:
    if limit is None or limit == "":
        return None
    if not isinstance(limit, int) or isinstance(limit, bool) or not WEAR_MIN <= limit <= WEAR_MAX:
        raise Invalid(f"wear threshold must be between {WEAR_MIN} and {WEAR_MAX}")
    return limit


def clean_board(b: dict | None, year: int | None = None) -> dict | None:
    """A board's details checked and tidied: empty ones dropped, None if nothing is left."""
    year = year or time.localtime().tm_year
    out = {}
    for key, value in (b or {}).items():
        if value is None or value == "":
            continue
        if key == "bought":
            if not isinstance(value, int) or isinstance(value, bool) or not 1900 <= value <= year:
                raise Invalid("the year it was bought is not one there has been")
            out[key] = value
        elif key in BOARD_MAX:
            words = " ".join(str(value).split())
            if len(words) > BOARD_MAX[key]:
                raise Invalid(f"the {key} can be at most {BOARD_MAX[key]} characters")
            if words:
                out[key] = words
        else:
            raise Invalid(f"a board has no detail called {key}")
    return out or None


def _board(row) -> dict:
    return {**{k: row[k] for k in ("id", "brand", "model", "bought", "notes", "up", "down", "created")},
            "retired": bool(row["retired"]),
            "rotations": json.loads(row["rotations"]) if row["rotations"] else [],
            "wear_limit": row["wear_limit"]}


def _first_board(db):
    """A database from before boards (or a new one): its first board, on the wall since its
    first game, made from the one board the settings used to hold. Every game is on it."""
    row = db.execute("SELECT value FROM settings WHERE key = 'settings'").fetchone()
    settings = json.loads(row["value"]) if row else None
    old = settings.pop("board", None) if isinstance(settings, dict) else None
    try:
        details = clean_board(old) or {}
    except Invalid:
        details = {}
    first = db.execute("SELECT MIN(started) FROM matches").fetchone()[0]
    board_id = "b" + secrets.token_hex(6)
    db.execute("INSERT INTO boards (id, brand, model, bought, notes, up, down, created) VALUES (?, ?, ?, ?, ?, ?, NULL, ?)",
               (board_id, details.get("brand"), details.get("model"), details.get("bought"), details.get("notes"),
                int(first) if first is not None else now_ms(), now_ms()))
    db.execute("UPDATE matches SET board = ? WHERE board IS NULL", (board_id,))
    if old is not None:
        db.execute("UPDATE settings SET value = ? WHERE key = 'settings'", (json.dumps(settings),))


def list_boards() -> list[dict]:
    """Every board, taken down ones too, oldest first; same-ms ties keep insertion order (rowid)."""
    with connect() as db:
        return [_board(r) for r in db.execute("SELECT * FROM boards ORDER BY created, rowid")]


def _int_or_none(v):
    return None if v is None else int(v)


def save_board(board_id: str, b: dict) -> dict:
    """Add a board or change one: b has brand, model, bought, notes (see clean_board), up and
    down (ms, down None while it is on the wall) and created. Saved on the wall, it takes down
    the one that was, at the time this one went up. Without up and down, a board keeps the
    ones it has (a new one is not up yet: up None, down 0)."""
    if not _ID.match(board_id):
        raise Invalid("a board needs an id of letters, numbers, - and _")
    details = clean_board({k: b.get(k) for k in ("brand", "model", "bought", "notes") if k in b}) or {}
    for key in b:
        if key not in ("brand", "model", "bought", "notes", "up", "down", "created", "id", "retired", "rotations", "wear_limit"):
            raise Invalid(f"a board has no detail called {key}")
    placed = "up" in b or "down" in b
    up, down = _int_or_none(b.get("up")), _int_or_none(b.get("down"))
    has_rot = "rotations" in b
    has_lim = "wear_limit" in b
    rotations = clean_rotations(b.get("rotations")) if has_rot else None
    wear_limit = clean_wear_limit(b.get("wear_limit")) if has_lim else None
    with connect() as db:
        before = db.execute("SELECT brand, model, bought, notes, up, down, retired, rotations, wear_limit FROM boards WHERE id = ?", (board_id,)).fetchone()
        if not placed:
            up, down = (before["up"], before["down"]) if before else (None, 0)
        if before and "retired" in b:
            for key in ("brand", "model", "bought", "notes"):
                if key not in b:
                    details[key] = before[key]
        rot_json = json.dumps(rotations) if has_rot and rotations else (None if has_rot else (before["rotations"] if before else None))
        lim_val = wear_limit if has_lim else (before["wear_limit"] if before else None)
        retired = int(bool(b.get("retired", before["retired"] if before and down is not None else False)))
        if retired and down is None:
            raise Invalid("take the board down before putting it away")
        if placed and down is None:
            for r in db.execute("SELECT id FROM boards WHERE down IS NULL AND id <> ?", (board_id,)).fetchall():
                db.execute("UPDATE boards SET down = ?, rev = rev + 1, chg = ? WHERE id = ?",
                           (up if up is not None else now_ms(), _tick(db), r["id"]))
        fields = (details.get("brand"), details.get("model"), details.get("bought"), details.get("notes"), up, down, retired, rot_json, lim_val)
        db.execute(
            "INSERT INTO boards (id, brand, model, bought, notes, up, down, retired, rotations, wear_limit, created) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) "
            "ON CONFLICT(id) DO UPDATE SET brand = excluded.brand, model = excluded.model, bought = excluded.bought, "
            "notes = excluded.notes, up = excluded.up, down = excluded.down, retired = excluded.retired, "
            "rotations = excluded.rotations, wear_limit = excluded.wear_limit",
            (board_id, *fields, int(b.get("created") or now_ms())))
        if before is None or tuple(before) != fields:  # (saved as it was: nothing new to tell)
            db.execute("UPDATE boards SET rev = rev + 1, chg = ? WHERE id = ?", (_tick(db), board_id))
        return _board(db.execute("SELECT * FROM boards WHERE id = ?", (board_id,)).fetchone())


def _board_wear_for(db, row) -> dict:
    """Physical wedge wear (0..19) for one board row, preserving lifetime wear across rotations."""
    rots = sorted(json.loads(row["rotations"]) if row["rotations"] else [], key=lambda r: r["at"])
    # Cumulative clockwise offset after each rotation event
    cum = []
    acc = 0
    for r in rots:
        acc = (acc + r["steps"]) % 20
        cum.append((r["at"], acc))
    last_rotated = cum[-1][0] if cum else None
    offset = cum[-1][1] if cum else 0
    wedges = [0] * 20
    since = [0] * 20
    total = 0
    since_total = 0
    for t in db.execute(
        "SELECT t.seg, COALESCE(t.ts, m.started) AS ts FROM throws t "
        "JOIN matches m ON m.id = t.match_id "
        "WHERE m.board = ? AND t.mult > 0 AND t.seg BETWEEN 1 AND 20 "
        "AND COALESCE(t.src, '') NOT IN ('bot', 'visit')",
        (row["id"],),
    ):
        c = _SEG_INDEX.get(t["seg"])
        if c is None:
            continue
        ts = t["ts"] or 0
        rot = 0
        for at, off in cum:
            if at <= ts:
                rot = off
            else:
                break
        p = (c - rot) % 20
        wedges[p] += 1
        total += 1
        if last_rotated is None or ts >= last_rotated:
            since[p] += 1
            since_total += 1
    return {
        "board": row["id"],
        "offset": offset,
        "wedges": wedges,
        "since": since,
        "total": total,
        "since_total": since_total,
        "last_rotated": last_rotated,
        "rotations": len(rots),
        "wear_limit": row["wear_limit"] or WEAR_DEFAULT,
    }


def board_wear(board_id: str | None = None) -> dict:
    """Physical wedge wear for one board (if board_id is given) or all boards ({id: wear})."""
    with connect() as db:
        if board_id is not None:
            row = db.execute("SELECT * FROM boards WHERE id = ?", (board_id,)).fetchone()
            if row is None:
                raise NotFound("no such board")
            return _board_wear_for(db, row)
        return {r["id"]: _board_wear_for(db, r) for r in db.execute("SELECT * FROM boards ORDER BY created, rowid")}


def delete_board(board_id: str):
    """Remove a board added by mistake. One that a game was played on, or the one on the wall,
    stays (it can be taken down instead)."""
    with connect() as db:
        b = db.execute("SELECT * FROM boards WHERE id = ?", (board_id,)).fetchone()
        if b is None:
            raise NotFound("no such board")
        if b["down"] is None:
            raise Invalid("the board on the wall can't be removed: put another one up first")
        if db.execute("SELECT 1 FROM matches WHERE board = ?", (board_id,)).fetchone():
            raise Invalid("games were played on this board: it can be taken down, not removed")
        db.execute("DELETE FROM boards WHERE id = ?", (board_id,))
        _bury_board(db, board_id, b["rev"])


def _bury_board(db, board_id: str, rev: int) -> bool:
    """Leave (or bring up to date) the tombstone of a board removed as its copy number `rev`.
    Returns False if the one there is at least as new."""
    if db.execute("SELECT 1 FROM tombstones WHERE id = ? AND seq >= ?", (board_id, rev)).fetchone():
        return False
    db.execute("INSERT INTO tombstones (id, seq, chg, players, what) VALUES (?, ?, ?, NULL, 'board') "
               "ON CONFLICT(id) DO UPDATE SET seq = excluded.seq, chg = excluded.chg, what = 'board'",
               (board_id, rev, _tick(db)))
    return True


def move_games(board_id: str, start: int | None, end: int | None, only: list | None) -> int:
    """Say that the games started from `start` (ms) up to `end` were on this board (either
    end open when None). With `only`, just the games on one of those boards (None in it: on
    no board) are moved. Returns how many were moved."""
    where, args = ["board IS NOT ?"], [board_id]
    if start is not None:
        where.append("started >= ?")
        args.append(int(start))
    if end is not None:
        where.append("started < ?")
        args.append(int(end))
    if only is not None:
        named = [o for o in only if o is not None]
        some = [f"board IN ({','.join('?' * len(named))})"] if named else []
        some += ["board IS NULL"] if None in only else []
        where.append("(" + (" OR ".join(some) or "0") + ")")
        args += named
    with connect() as db:
        if not db.execute("SELECT 1 FROM boards WHERE id = ?", (board_id,)).fetchone():
            raise NotFound("no such board")
        moved = [r["id"] for r in db.execute(f"SELECT id FROM matches WHERE {' AND '.join(where)}", args)]
        for match_id in moved:  # each is told on its own: its board and board_rev go up
            db.execute("UPDATE matches SET board = ?, board_rev = board_rev + 1, chg = ? WHERE id = ?",
                       (board_id, _tick(db), match_id))
        return len(moved)


# ---------- tournaments ----------
# A knockout tournament is one row: the app keeps the bracket in `data` and saves the whole
# thing after every change, like a match (a copy older than the one stored is ignored).

def _tournament(row) -> dict:
    return {"id": row["id"], "seq": row["seq"], "name": row["name"], "data": json.loads(row["data"]),
            "created": row["created"], "finished": row["finished"], "abandoned": bool(row["abandoned"]),
            "winner": row["winner_id"]}


def save_tournament(tid: str, t: dict) -> bool:
    """Store the current state of a tournament, replacing any earlier copy.

    t: seq, name (1-40 characters), data (the bracket, as the app keeps it), created, finished
    (ms, or None while going), abandoned, winner (a player id, or None). Returns False when
    the stored copy is the same age or newer.

    The bracket is the app's own and is kept as it comes, but not anything at all: every device
    reads a tournament's players (entrants) and matches (slots) wherever it lists one, so a record
    without them would stop its menu being drawn; and a number that is not JSON (NaN, Infinity)
    could be stored but never sent again, which would fail every later list of tournaments."""
    with connect() as db:
        return _put_tournament(db, tid, t)


def _put_tournament(db, tid: str, t: dict) -> bool:
    """save_tournament()'s checks and write, inside the caller's transaction."""
    name = (t.get("name") or "").strip()
    if not name or len(name) > 40:
        raise Invalid("a tournament needs a name of 1 to 40 characters")
    data = t.get("data")
    if not isinstance(data, dict) or not all(
            isinstance(data.get(key), list) and all(isinstance(item, dict) for item in data[key])
            for key in ("entrants", "slots")):
        raise Invalid("a tournament needs its players and its matches")
    try:
        bracket = json.dumps(data, allow_nan=False)
    except ValueError:
        raise Invalid("a tournament's numbers must be ones that can be written down")
    if t.get("winner") is not None and not db.execute(
            "SELECT 1 FROM players WHERE id = ?", (t["winner"],)).fetchone():
        raise Invalid("unknown player id")
    old = db.execute("SELECT seq FROM tournaments WHERE id = ?", (tid,)).fetchone()
    if old and old["seq"] >= t["seq"]:
        return False
    db.execute(
        "INSERT INTO tournaments (id, seq, name, data, created, finished, abandoned, winner_id, chg) "
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) "
        "ON CONFLICT(id) DO UPDATE SET seq = excluded.seq, name = excluded.name, data = excluded.data, "
        "finished = excluded.finished, abandoned = excluded.abandoned, winner_id = excluded.winner_id, chg = excluded.chg",
        (tid, t["seq"], name, bracket, int(t["created"]),
         None if t.get("finished") is None else int(t["finished"]),
         int(bool(t.get("abandoned"))), t.get("winner"), _tick(db)))
    return True


def list_tournaments() -> list[dict]:
    """Every tournament, the newest first."""
    with connect() as db:
        return [_tournament(r) for r in db.execute("SELECT * FROM tournaments ORDER BY created DESC, id")]


def get_tournament(tid: str) -> dict:
    with connect() as db:
        row = db.execute("SELECT * FROM tournaments WHERE id = ?", (tid,)).fetchone()
        if row is None:
            raise NotFound("no such tournament")
        return _tournament(row)


# ---------- settings ----------
def get_settings() -> dict:
    """Every setting by key; "settings_rev" is the revision of the "settings" blob (bumped on each save)."""
    with connect() as db:
        out = {r["key"]: json.loads(r["value"]) for r in db.execute("SELECT * FROM settings")}
        out["settings_rev"] = settings_rev(db)
        return out


class StaleSettings(Exception):
    """A save of the settings blob was made from a revision older than the stored one."""
    def __init__(self, value, rev: int):
        super().__init__("settings changed elsewhere")
        self.value, self.rev = value, rev


def settings_rev(db) -> int:
    row = db.execute("SELECT value FROM settings WHERE key = 'settings_rev'").fetchone()
    return int(json.loads(row["value"])) if row else 0


def bump_settings_rev(db) -> int:
    rev = settings_rev(db) + 1
    db.execute("INSERT INTO settings (key, value) VALUES ('settings_rev', ?) "
               "ON CONFLICT(key) DO UPDATE SET value = excluded.value", (json.dumps(rev),))
    return rev


def _player_settings_changed(db, value):
    """The settings blob is about to become `value`: the players whose flag changed go up a rev, and those
    whose career (or its reset) changed are told too (syncdata.py). Only players here; nothing for no change."""
    row = db.execute("SELECT value FROM settings WHERE key = 'settings'").fetchone()
    old = json.loads(row["value"]) if row else None
    old, new = (v if isinstance(v, dict) else {} for v in (old, value))
    changed = {}
    for part in ("flags", "careers", "careerResets"):
        a, b = (v.get(part) if isinstance(v.get(part), dict) else {} for v in (old, new))
        for k in a.keys() | b.keys():
            if a.get(k) != b.get(k):
                changed[k] = changed.get(k, False) or part == "flags"
    for k, flag in changed.items():
        if str(k).isdigit() and db.execute("SELECT 1 FROM players WHERE id = ?", (int(k),)).fetchone():
            db.execute("UPDATE players SET rev = rev + ?, chg = ? WHERE id = ?", (int(flag), _tick(db), int(k)))


def set_setting(key: str, value, base_rev: int | None = None) -> int | None:
    """Store a setting. For "settings": base_rev (the revision the sender last saw; None for an old client)
    older than the stored one raises StaleSettings; the new revision is returned."""
    with connect() as db:
        if key == "settings":
            if base_rev is not None and base_rev < settings_rev(db):
                row = db.execute("SELECT value FROM settings WHERE key = 'settings'").fetchone()
                raise StaleSettings(json.loads(row["value"]) if row else None, settings_rev(db))
            _player_settings_changed(db, value)
            rev = bump_settings_rev(db)
        db.execute("INSERT INTO settings (key, value) VALUES (?, ?) "
                   "ON CONFLICT(key) DO UPDATE SET value = excluded.value", (key, json.dumps(value)))
        return rev if key == "settings" else None


# ---------- matches ----------
def save_match(match_id: str, m: dict) -> bool:
    """Store the current state of a match, replacing any earlier copy.

    m: seq, game_id, game_name, opts, log, started, players (ids in throwing
    order), darts (optional: the dart set each player threw with, in the same
    order; None, or a set that is not that player's, is stored as not known), board (optional: the
    board it was played on; left out or unknown, the one on the wall), winner (index into players, or None), duration (ms the game took,
    kept only once it is won), throws (list of dicts with player index, round,
    seg, mult, x, y, src, bust, ts).
    Returns False if a newer copy is already stored, or the match was thrown
    away as this copy or a newer one.
    """
    with connect() as db:
        return _put_match(db, match_id, m)


def _stale(db, match_id: str, seq: int) -> bool:
    """Whether the match is already stored, or was thrown away, as this copy or a newer one."""
    return any(db.execute(f"SELECT 1 FROM {table} WHERE id = ? AND seq >= ?", (match_id, seq)).fetchone()
               for table in ("matches", "tombstones"))


def _put_match(db, match_id: str, m: dict, synced: bool = False) -> bool:
    """save_match()'s checks and write, inside the caller's transaction. synced: the copy is
    from a linked account (syncdata.py), so it says when it finished (ms, or None), and a new
    one is on no board here (one already stored keeps the board it has)."""
    ids = m["players"]
    if not ids or len(set(ids)) != len(ids):
        raise Invalid("players must be a list of different player ids")
    if m["winner"] is not None and not 0 <= m["winner"] < len(ids):
        raise Invalid("winner is not one of the players")
    if any(not 0 <= t["player"] < len(ids) for t in m["throws"]):
        raise Invalid("a throw belongs to a player who is not in the match")
    known = db.execute(f"SELECT COUNT(*) FROM players WHERE id IN ({','.join('?' * len(ids))})",
                       ids).fetchone()[0]
    if known != len(ids):
        raise Invalid("unknown player id")
    if _stale(db, match_id, m["seq"]):
        return False
    old = db.execute("SELECT finished FROM matches WHERE id = ?", (match_id,)).fetchone()
    winner_id = finished = duration = None
    paused_ms = max(0, int(m.get("paused_ms") or 0))
    if m["winner"] is not None:
        winner_id = ids[m["winner"]]
    if m["winner"] is not None or m.get("finished"):
        if m.get("duration") is not None:
            duration = max(0, int(m["duration"]))
        finished = (old and old["finished"]) or now_ms()
    if synced:
        finished = m["finished"]
    db.execute(
        "INSERT INTO matches (id, seq, game_id, game_name, opts, log, started, finished, winner_id, duration, paused_ms, board, chg) "
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) "
        "ON CONFLICT(id) DO UPDATE SET seq = excluded.seq, opts = excluded.opts, log = excluded.log, "
        "finished = excluded.finished, winner_id = excluded.winner_id, duration = excluded.duration, paused_ms = excluded.paused_ms, chg = excluded.chg, "
        "board = COALESCE(matches.board, excluded.board)",  # (kept: the games may have been moved since)
        (match_id, m["seq"], m["game_id"], m["game_name"], json.dumps(m["opts"]),
         json.dumps(m["log"]), int(m["started"]), finished, winner_id, duration, paused_ms,
         None if synced else _board_for(db, m.get("board")), _tick(db)))
    given = list(m.get("darts") or [])[:len(ids)]
    given += [None] * (len(ids) - len(given))
    theirs = {(r["id"], r["player_id"]) for r in db.execute(
        f"SELECT id, player_id FROM dart_sets WHERE id IN ({','.join('?' * len(ids))})", given)}
    darts = [d if (d, pid) in theirs else None for d, pid in zip(given, ids)]
    db.execute("DELETE FROM match_players WHERE match_id = ?", (match_id,))
    db.executemany("INSERT INTO match_players (match_id, position, player_id, darts) VALUES (?, ?, ?, ?)",
                   [(match_id, i, pid, d) for i, (pid, d) in enumerate(zip(ids, darts))])
    db.execute("DELETE FROM throws WHERE match_id = ?", (match_id,))
    db.executemany(
        "INSERT INTO throws (match_id, player_id, round, seg, mult, x, y, src, bust, ts) "
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        [(match_id, ids[t["player"]], t["round"], t["seg"], t["mult"], t.get("x"), t.get("y"),
          t.get("src"), int(bool(t.get("bust"))), t.get("ts")) for t in m["throws"]])
    return True


def _board_for(db, board_id) -> str | None:
    """The board a game is saved on: the one it says, if there is one, and otherwise (an app
    from before boards, or a board this place doesn't have) the one on the wall."""
    if board_id and db.execute("SELECT 1 FROM boards WHERE id = ?", (board_id,)).fetchone():
        return board_id
    row = db.execute("SELECT id FROM boards WHERE down IS NULL ORDER BY up DESC LIMIT 1").fetchone()
    return row["id"] if row else None


def has_match(match_id: str) -> bool:
    with connect() as db:
        return db.execute("SELECT 1 FROM matches WHERE id = ?", (match_id,)).fetchone() is not None


def match_seqs() -> dict[str, int]:
    """Every stored match's seq by its id: what has changed since some earlier look."""
    with connect() as db:
        return {r["id"]: r["seq"] for r in db.execute("SELECT id, seq FROM matches")}


def standin_matches() -> set[str]:
    """The ids of matches with a stand-in among their players (by name, as total_darts does)."""
    with connect() as db:
        return {r[0] for r in db.execute(
            "SELECT DISTINCT mp.match_id FROM match_players mp JOIN players p ON p.id = mp.player_id "
            "WHERE p.name GLOB ? OR p.standin IS NOT NULL", (STANDIN_NAME + "*~*~*",))}


def export_match(match_id: str) -> dict | None:
    """A stored match as save_match() takes one, so a copy can be saved
    somewhere else (share.py). None: no such match."""
    with connect() as db:
        m = db.execute("SELECT * FROM matches WHERE id = ?", (match_id,)).fetchone()
        if m is None:
            return None
        seats = db.execute(
            "SELECT player_id, darts FROM match_players WHERE match_id = ? ORDER BY position", (match_id,)).fetchall()
        ids = [r["player_id"] for r in seats]
        throws = db.execute("SELECT * FROM throws WHERE match_id = ? ORDER BY id", (match_id,)).fetchall()
        return {
            "seq": m["seq"], "game_id": m["game_id"], "game_name": m["game_name"], "opts": json.loads(m["opts"]),
            "log": json.loads(m["log"]), "started": m["started"], "players": ids,
            "darts": [r["darts"] for r in seats], "board": m["board"],
            "winner": ids.index(m["winner_id"]) if m["winner_id"] in ids else None,
            "finished": bool(m["finished"]), "duration": m["duration"],
            "throws": [{"player": ids.index(t["player_id"]), "round": t["round"], "seg": t["seg"], "mult": t["mult"],
                        "x": t["x"], "y": t["y"], "src": t["src"], "bust": bool(t["bust"]), "ts": t["ts"]}
                       for t in throws if t["player_id"] in ids],
        }


def match_kind(match_id: str) -> str | None:
    """"career" for a Career match, or else the game's id."""
    with connect() as db:
        row = db.execute("SELECT game_id, json_extract(opts, '$.career') IS NOT NULL AS career FROM matches WHERE id = ?",
                         (match_id,)).fetchone()
    return row and ("career" if row["career"] else row["game_id"])


def delete_match(match_id: str) -> bool:
    """Throw away a game that was quit part-way, along with all its throws.

    A finished game is left alone. Returns True if something was removed.
    """
    with connect() as db:
        old = db.execute("SELECT seq FROM matches WHERE id = ? AND finished IS NULL", (match_id,)).fetchone()
        if not old:
            return False
        ids = _seated(db, match_id)
        _drop_match(db, match_id)
        _bury(db, match_id, old["seq"], ids)
    return True


def _seated(db, match_id: str) -> list:
    """A match's player ids in throwing order (none if there is no such match)."""
    return [r["player_id"] for r in db.execute(
        "SELECT player_id FROM match_players WHERE match_id = ? ORDER BY position", (match_id,))]


def _drop_match(db, match_id: str):
    db.execute("DELETE FROM throws WHERE match_id = ?", (match_id,))
    db.execute("DELETE FROM match_players WHERE match_id = ?", (match_id,))
    db.execute("DELETE FROM matches WHERE id = ?", (match_id,))


def _bury(db, match_id: str, seq: int, players: list) -> bool:
    """Leave (or bring up to date) the tombstone of a match thrown away as copy `seq`; players
    are the ids that were in it. Returns False if the one there is at least as new."""
    if db.execute("SELECT 1 FROM tombstones WHERE id = ? AND seq >= ?", (match_id, seq)).fetchone():
        return False
    db.execute("INSERT INTO tombstones (id, seq, chg, players) VALUES (?, ?, ?, ?) "
               "ON CONFLICT(id) DO UPDATE SET seq = excluded.seq, chg = excluded.chg, players = excluded.players",
               (match_id, seq, _tick(db), json.dumps(players)))
    return True


def recent_matches(limit: int = 20) -> list[dict]:
    """Finished matches, newest first."""
    with connect() as db:
        out = []
        for r in db.execute(
                "SELECT m.*, w.name AS winner, w.standin AS winner_standin FROM matches m LEFT JOIN players w ON w.id = m.winner_id "
                "WHERE m.finished IS NOT NULL ORDER BY m.finished DESC LIMIT ?", (limit,)).fetchall():
            names = [_shown_name(p["name"], p["standin"]) for p in db.execute(
                "SELECT p.name, p.standin FROM match_players mp JOIN players p ON p.id = mp.player_id "
                "WHERE mp.match_id = ? ORDER BY mp.position", (r["id"],))]
            winner = _shown_name(r["winner"], r["winner_standin"])
            if r["winner_id"] is not None and len(names) == 4:
                opts = json.loads(r["opts"])
                teams = opts.get("teams") if isinstance(opts, dict) else None
                if isinstance(teams, list) and len(teams) == len(names) == 4:
                    seat = db.execute("SELECT position FROM match_players WHERE match_id = ? AND player_id = ?",
                                      (r["id"], r["winner_id"])).fetchone()
                    if seat and seat[0] in range(4):
                        winner = " & ".join(n for i, n in enumerate(names) if teams[i] == teams[seat[0]])
            out.append({"id": r["id"], "game": r["game_name"], "when": r["finished"],
                        "players": names, "winner": winner,
                        "duration": r["duration"]})
        return out


# A dart that was really thrown by who it is down to. By name, not the standin column: host.py's tally reads
# files not yet brought up to date.
THROWN = ("COALESCE(src, '') NOT IN ('visit', 'bot') "
          "AND player_id NOT IN (SELECT id FROM players WHERE name GLOB ?)")
# A match saved from an online room (web/sync.js, pullOnlinePending): its id is the room's.
ONLINE_COPY = "json_extract(opts, '$.onlineRoomId') = id"


def total_darts() -> int:
    """Every dart on record, everyone's. A visit typed in as one number has no
    single darts to count (the same rule as a player's own stats), a computer
    player's darts were never thrown at all, and a stand-in's are counted where
    they were thrown."""
    with connect() as db:
        return db.execute(f"SELECT COUNT(*) FROM throws WHERE {THROWN}", (STANDIN_NAME + "*~*~*",)).fetchone()[0]


def online_darts() -> dict[str, int]:
    """total_darts() for each online match here, by its id: every player's app saves the whole match under
    the room's id, so whoever adds databases up can count it once (hoststore.tally)."""
    with connect() as db:
        return dict(db.execute(f"SELECT match_id, COUNT(*) FROM throws WHERE {THROWN} "
                               f"AND match_id IN (SELECT id FROM matches WHERE {ONLINE_COPY}) GROUP BY match_id",
                               (STANDIN_NAME + "*~*~*",)).fetchall())


# ---------- stats ----------
# The numbers behind the Players & stats screen: one page for all games
# together and one per game type. Each game's own figures (averages and the
# like) are worked out by going back through its throws in the order thrown;
# X01's are worked out by the app, from the history sent along with the rest.
CRICKET = (20, 19, 18, 17, 16, 15, 25)
HEAT_DARTS = 5000  # most recent dart positions sent for the heat map
# How long a match (m) was played for, in ms: its time once won, and otherwise
# (quit part-way and kept, still going, or won before games were timed) from
# its start to the last dart thrown in it.
PLAYED_MS = "COALESCE(m.duration, MAX(0, (SELECT MAX(ts) FROM throws WHERE match_id = m.id) - m.started - COALESCE(m.paused_ms, 0)), 0)"


_CHUNK = 500


def _matches(db, player_id: int, game_id: str | None, darts: str | None = None, board: str | None = None) -> list:
    """Every match the player took part in (of one game type, or of them all;
    with darts, only those they threw that set of darts in; with board, only
    those played on that board), oldest first, as
    (match row, player ids in throwing order, throws in the order thrown).
    The row's my_darts is the set the player threw, or None if not said."""
    rows = db.execute(
        "SELECT m.*, mp.darts AS my_darts FROM matches m JOIN match_players mp ON mp.match_id = m.id "
        "WHERE mp.player_id = ?" + (" AND m.game_id = ?" if game_id else "")
        + (" AND mp.darts = ?" if darts else "") + (" AND m.board = ?" if board else "") + " ORDER BY m.started",
        (player_id, *([game_id] if game_id else []), *([darts] if darts else []), *([board] if board else []))).fetchall()
    if not rows:
        return []
    match_ids = [m["id"] for m in rows]
    seats: dict[str, list[int]] = {mid: [] for mid in match_ids}
    throws_by_match: dict[str, list] = {mid: [] for mid in match_ids}
    for i in range(0, len(match_ids), _CHUNK):
        chunk = match_ids[i:i + _CHUNK]
        placeholders = ",".join("?" * len(chunk))
        for r in db.execute(
                f"SELECT match_id, player_id FROM match_players WHERE match_id IN ({placeholders}) "
                "ORDER BY match_id, position", chunk):
            seats[r["match_id"]].append(r["player_id"])
        for t in db.execute(
                f"SELECT * FROM throws WHERE match_id IN ({placeholders}) ORDER BY match_id, id", chunk):
            throws_by_match[t["match_id"]].append(t)
    return [(m, seats[m["id"]], throws_by_match[m["id"]]) for m in rows]


def _visits(throws, *, bowling=False) -> list:
    """Split throws (in order) into visits: one player's darts in one round."""
    out = []
    for t in throws:
        # A lane dart and two rolls fill the tray. The last bonus roll starts a new visit.
        if (out and (not bowling or len(out[-1]) < 3)
                and out[-1][0]["player_id"] == t["player_id"] and out[-1][0]["round"] == t["round"]):
            out[-1].append(t)
        else:
            out.append([t])
    return out


def _history(db, player_id: int, game_id: str | None, darts: str | None = None,
             board: str | None = None, *, loaded=None) -> list[dict]:
    """The player's matches, oldest first, visit by visit and with everyone's
    darts. The app works the X01 figures out from this, and opens any figure
    up into the visits, legs and scoresheets behind it (web/stats.js).

    A visit is [player, round, ts, bust, darts]: player is an index into the
    match's players and each dart is seg * 10 + mult (T20 is 203, a miss 0).
    A visit typed in as one number has no darts to list and is
    [player, round, ts, bust, None, total, darts used].
    "darts" is the set the player threw in it and "board" the board it was
    played on, so the app can put their sets, and the boards, side by side.
    """
    names, bots, standins = _names(db), _bots(db), _standins(db)
    items = _matches(db, player_id, game_id, darts, board) if loaded is None else loaded
    return [{**_sheet(m, ids, throws, names, bots, standins), "me": ids.index(player_id), "darts": m["my_darts"], "board": m["board"]}
            for m, ids, throws in items]


def _names(db) -> dict:
    return {r["id"]: _shown_name(r["name"], r["standin"])
            for r in db.execute("SELECT id, name, standin FROM players")}


def _bots(db) -> dict:
    """Each computer player's level by its id."""
    return {r["id"]: r["bot"] for r in db.execute("SELECT id, bot FROM players WHERE bot IS NOT NULL")}


def _standins(db) -> set:
    """Ids of the stand-in players (the other seat of a linked account's game)."""
    return {r["id"] for r in db.execute("SELECT id FROM players WHERE standin IS NOT NULL")}


def _sheet(m, ids, throws, names, bots, standins=frozenset()) -> dict:
    """One match of a history: who played, how it ended and every visit."""
    visits = []
    for v in _visits(throws, bowling=m["game_id"] == "bowling"):
        head = [ids.index(v[0]["player_id"]), v[0]["round"], v[-1]["ts"], int(any(t["bust"] for t in v))]
        if v[0]["src"] == "visit":
            visits.append(head + [None, v[0]["seg"], len(v)])
        else:
            visits.append(head + [[t["seg"] * 10 + t["mult"] if t["mult"] else 0 for t in v]])
    return {
        "id": m["id"], "game": m["game_id"], "name": m["game_name"], "opts": json.loads(m["opts"]),
        "started": m["started"], "finished": m["finished"], "duration": m["duration"],
        "players": [names[i] for i in ids],
        "ids": [None if i in standins else i for i in ids],  # a stand-in's id is never sent
        "standin": [i in standins for i in ids],
        "bots": [bots.get(i) for i in ids],  # which were computer players: the level, or None for a person
        "winner": ids.index(m["winner_id"]) if m["winner_id"] in ids else None,
        "visits": visits,
    }


def match(match_id: str) -> dict:
    """One match by its id, in the shape of a history entry (see _history) but
    belonging to no player in particular, so without "me". The app shows it as
    a scoresheet when the match's own address is opened."""
    with connect() as db:
        m = db.execute("SELECT * FROM matches WHERE id = ?", (match_id,)).fetchone()
        if m is None:
            raise NotFound("no such match")
        ids = [r["player_id"] for r in db.execute(
            "SELECT player_id FROM match_players WHERE match_id = ? ORDER BY position", (match_id,))]
        throws = db.execute("SELECT * FROM throws WHERE match_id = ? ORDER BY id", (match_id,)).fetchall()
        return _sheet(m, ids, throws, _names(db), _bots(db), _standins(db))


def _cricket(db, player_id: int, dart_set: str | None = None, board: str | None = None, *, loaded=None):
    """Marks per round, the usual Cricket average. A mark counts if it went
    towards closing a number or scored points; darts at a dead number don't."""
    marks = rounds = best = big = 0
    for m, ids, throws in (_matches(db, player_id, "cricket", dart_set, board) if loaded is None else loaded):
        if json.loads(m["opts"]).get("targets") == "random":
            continue  # Random Cricket is excluded from standard Cricket career stats
        got = {p: dict.fromkeys(CRICKET, 0) for p in ids}
        for visit in _visits(throws):
            n = 0
            for t in visit:
                p, seg = t["player_id"], t["seg"]
                if seg not in CRICKET:
                    continue
                for _ in range(t["mult"]):
                    if got[p][seg] < 3:
                        got[p][seg] += 1
                        n += 1
                    elif any(got[o][seg] < 3 for o in ids if o != p):
                        n += 1
            if visit[0]["player_id"] == player_id:
                rounds += 1
                marks += n
                best = max(best, n)
                big += n >= 5
    if not rounds:
        return None
    return {"mpr": round(marks / rounds, 2), "best_round": best, "big_rounds": big, "marks": marks}


def _clock(db, player_id: int, dart_set: str | None = None, board: str | None = None, *, loaded=None):
    darts = hits = best_run = 0
    finishes = []  # darts taken in each game the player got all the way round
    for m, _ids, throws in (_matches(db, player_id, "clock", dart_set, board) if loaded is None else loaded):
        opts = json.loads(m["opts"])
        ring = {"double": 2, "treble": 3}.get(opts.get("hit"))  # Round the World; None = any part
        skip = opts.get("skip") == "yes" and ring is None
        seq = (*BOARD_SEGMENTS, 25) if opts.get("order") == "spatial" else (*range(1, 21), 25)
        idx, n, run = 0, 0, 0
        for t in throws:
            if t["player_id"] != player_id or idx is None:
                continue
            target = seq[idx]
            n += 1
            if not t["mult"] or t["seg"] != target:
                run = 0
                continue
            if ring and target != 25 and t["mult"] != ring:
                run = 0
                continue
            hits += 1
            run += 1
            best_run = max(best_run, run)
            if target == 25:
                idx = None
                finishes.append(n)
            else:
                idx = min(20, idx + (t["mult"] if skip else 1))
        darts += n
    if not darts:
        return None
    return {
        "hit_rate": round(hits / darts * 100, 1),
        "avg_finish": round(sum(finishes) / len(finishes), 1) if finishes else None,
        "best_finish": min(finishes, default=None),
        "best_run": best_run,
    }


def _countup(db, player_id: int, dart_set: str | None = None, board: str | None = None, *, loaded=None):
    scores, totals, darts = [], [], 0
    for m, _ids, throws in (_matches(db, player_id, "countup", dart_set, board) if loaded is None else loaded):
        mine = [t for t in throws if t["player_id"] == player_id]
        visits = [sum(t["seg"] * t["mult"] for t in v) for v in _visits(mine)]
        scores += visits
        darts += len(mine)
        if m["finished"]:
            totals.append(sum(visits))
    if not darts:
        return None
    return {
        "average": round(sum(scores) / darts * 3, 1),
        "highest": max(scores),
        "t100": sum(s >= 100 for s in scores),
        "avg_total": round(sum(totals) / len(totals)) if totals else None,
        "best_total": max(totals, default=None),
    }


def _gotcha(db, player_id: int, dart_set: str | None = None, board: str | None = None, *, loaded=None):
    """Gotcha: games won, and the three-dart average over the player's visits
    that did not bust (the score being sent back to zero does not matter here)."""
    won = darts = points = 0
    played = False
    for m, _ids, throws in (_matches(db, player_id, "gotcha", dart_set, board) if loaded is None else loaded):
        played = True
        won += m["winner_id"] == player_id
        for v in _visits([t for t in throws if t["player_id"] == player_id]):
            if not any(t["bust"] for t in v):
                darts += len(v)
                points += sum(t["seg"] * t["mult"] for t in v)
    if not played:
        return None
    return {"won": won, "average": round(points / darts * 3, 1) if darts else None}


def _bobs27(db, player_id: int, dart_set: str | None = None, board: str | None = None, *, loaded=None):
    """Bob's 27: every player has their own score and double, so only the
    player's own visits are replayed, with the game's own options. Score
    figures count finished games only."""
    darts = hits = 0
    scores = []
    for m, _ids, throws in (_matches(db, player_id, "bobs27", dart_set, board) if loaded is None else loaded):
        o = json.loads(m["opts"])
        last = 20 if o.get("bull") == "no" else 25
        stop = o.get("zero") != "on"
        score, target, over = 27, 1, False
        for visit in _visits(throws):
            if visit[0]["player_id"] != player_id or over:
                continue
            got = [t for t in visit if t["mult"] == 2 and t["seg"] == target]
            darts += len(visit)
            hits += len(got)
            score += sum(t["seg"] * 2 for t in got)
            if len(visit) < 3:  # fewer than 3 darts: the game was left unfinished here
                continue
            if not got:
                score -= target * 2
                over = stop and score <= 0
            over = over or target >= last
            target = 25 if target == 20 else target + 1
        if m["finished"]:
            scores.append(score)
    if not darts:
        return None
    return {
        "avg_score": round(sum(scores) / len(scores), 1) if scores else None,
        "best_score": max(scores, default=None),
        "double_rate": round(hits / darts * 100, 1),
        "above_zero": sum(s > 0 for s in scores),
    }


def _shanghai(db, player_id: int, dart_set: str | None = None, board: str | None = None, *, loaded=None):
    """Shanghai: in round N only the number N scores, so the player's own
    visits are read by round. A Shanghai is a single, a double and a treble of
    the round's number in one visit, counted whether or not it ended the game.
    Total figures count finished games only."""
    darts = hits = shanghais = 0
    totals = []
    for m, _ids, throws in (_matches(db, player_id, "shanghai", dart_set, board) if loaded is None else loaded):
        total = 0
        for visit in _visits(throws):
            if visit[0]["player_id"] != player_id:
                continue
            got = [t for t in visit if t["seg"] == visit[0]["round"]]
            darts += len(visit)
            hits += len(got)
            total += sum(t["seg"] * t["mult"] for t in got)
            shanghais += {1, 2, 3} <= {t["mult"] for t in got}
        if m["finished"]:
            totals.append(total)
    if not darts:
        return None
    return {
        "avg_total": round(sum(totals) / len(totals), 1) if totals else None,
        "best_total": max(totals, default=None),
        "shanghais": shanghais,
        "hit_rate": round(hits / darts * 100, 1),
    }


def _bermuda(db, player_id: int, dart_set: str | None = None, board: str | None = None, *, loaded=None):
    """Bermuda: round N has its own target (see ROUNDS in web/games/bermuda.js),
    so the player's visits are read by round. A visit with no hit halves the
    total. Total and halved figures count finished games only."""
    rounds = [12, 13, 14, "D", 15, 16, 17, "T", 18, 19, 20, 25, 50]

    def hit(target, t):
        if target == "D":
            return t["mult"] == 2
        if target == "T":
            return t["mult"] == 3
        if target == 50:
            return t["seg"] == 25 and t["mult"] == 2
        return t["seg"] == target

    darts = hits = 0
    totals, halves = [], []
    for m, _ids, throws in (_matches(db, player_id, "bermuda", dart_set, board) if loaded is None else loaded):
        total = halved = 0
        for visit in _visits(throws):
            if visit[0]["player_id"] != player_id:
                continue
            target = rounds[visit[0]["round"] - 1]
            got = [t for t in visit if hit(target, t)]
            darts += len(visit)
            hits += len(got)
            total += sum(t["seg"] * t["mult"] for t in got)
            if len(visit) == 3 and not got:
                total //= 2
                halved += 1
        if m["finished"]:
            totals.append(total)
            halves.append(halved)
    if not darts:
        return None
    return {
        "avg_total": round(sum(totals) / len(totals), 1) if totals else None,
        "best_total": max(totals, default=None),
        "avg_halved": round(sum(halves) / len(halves), 1) if halves else None,
        "hit_rate": round(hits / darts * 100, 1),
    }


def _segment(db, player_id: int, dart_set: str | None = None, board: str | None = None, *, loaded=None):
    """Segment Training: a dart counts if it is in the game's bed (and ring, when
    the game asks for one) and scores its multiplier. One figure over all the
    player's segment games, whichever bed they aimed at; best session counts
    finished games only."""
    ring = {"single": 1, "double": 2, "treble": 3}
    darts = hits = points = best_run = 0
    best = []
    for m, _ids, throws in (_matches(db, player_id, "segment", dart_set, board) if loaded is None else loaded):
        o = json.loads(m["opts"])
        want = ring.get(o.get("counts"))
        seg = o.get("seg", 20)
        if seg == 25 and want == 3:  # the bull has no treble: Trebles means the inner bull
            want = 2
        mine = run = 0
        for t in throws:
            if t["player_id"] != player_id:
                continue
            darts += 1
            if t["mult"] and t["seg"] == seg and want in (None, t["mult"]):
                hits += 1
                mine += t["mult"]
                run += 1
                best_run = max(best_run, run)
            else:
                run = 0
        points += mine
        if m["finished"]:
            best.append(mine)
    if not darts:
        return None
    return {
        "hit_rate": round(hits / darts * 100, 1),
        "hits": hits,
        "points": points,
        "best_run": best_run,
        "points_per_dart": round(points / darts, 2),
        "best_points": max(best, default=None),
    }


def _d99(db, player_id: int, dart_set: str | None = None, board: str | None = None, *, loaded=None):
    """99 Darts: a dart is a hit if it is anywhere in the game's number. The
    rates are of all darts thrown, over every 99 Darts game whatever the number
    or the darts. Runs span visits within one game. Best rate and points
    come from finished games only."""
    darts = hits = total_points = best_run = 0
    by = [0, 0, 0, 0]
    best, scores = [], []
    for m, _ids, throws in (_matches(db, player_id, "d99", dart_set, board) if loaded is None else loaded):
        seg = json.loads(m["opts"]).get("seg", 20)
        thrown = got = points = run = 0
        for t in throws:
            if t["player_id"] != player_id:
                continue
            thrown += 1
            if t["mult"] and t["seg"] == seg:
                by[t["mult"]] += 1
                points += t["mult"]
                got += 1
                run += 1
                best_run = max(best_run, run)
            else:
                run = 0
        darts += thrown
        hits += got
        total_points += points
        if m["finished"] and thrown:
            best.append(got / thrown * 100)
            scores.append(points)
    if not darts:
        return None
    rate = lambda n: round(n / darts * 100, 1)
    return {
        "hit_rate": rate(hits), "single_rate": rate(by[1]), "double_rate": rate(by[2]), "treble_rate": rate(by[3]),
        "hits": hits, "points": total_points,
        "best_rate": round(max(best), 1) if best else None, "darts": darts,
        "best_run": best_run, "best_points": max(scores, default=None),
    }


# Finishes that three darts cannot make (double out): everything over 170 too.
_NO_FINISH = {159, 162, 163, 165, 166, 168, 169}


def _at_double(left: int, seg: int, mult: int, k: int) -> bool:
    """Whether a dart thrown with `left` remaining (k = 0, 1, 2 in the visit)
    counts as a dart at a double to win — matches doubleAttempt() in web/games/x01.js."""
    if left == 50:
        return seg == 25 or k == 2
    return 2 <= left <= 40 and left % 2 == 0


def _whole(opts: dict, key: str, default: int) -> int:
    """A saved game's option that must be a whole number, or its default: old and online games may hold anything."""
    v = opts.get(key, default)
    return v if type(v) is int else default


def _c121(db, player_id: int, dart_set: str | None = None, board: str | None = None, *, loaded=None):
    """121 Checkout: solo players work through their own targets; with two or
    more players it is head-to-head on a shared target. Checkout rate is per
    dart thrown at a double, matching X01."""
    made = highest = co_hit = co_darts = 0
    took = []  # darts used on each target that was checked out
    played = False
    for m, ids, throws in (_matches(db, player_id, "c121", dart_set, board) if loaded is None else loaded):
        o = json.loads(m["opts"])
        start, limit = _whole(o, "start", 121), _whole(o, "darts", 9)
        inc, dec = _whole(o, "inc", 1), _whole(o, "dec", 0)
        h2h = len(ids) > 1
        target = start
        left = {p: start for p in ids}
        used = {p: 0 for p in ids}
        leg_done = {p: False for p in ids}

        def next_target(ok: bool):
            nonlocal target
            target = target + inc if ok else (max(start, target - dec) if dec else start)
            for q in ids:
                left[q], used[q], leg_done[q] = target, 0, False

        for visit in _visits(throws):
            p = visit[0]["player_id"]
            if p == player_id:
                played = True
            elif not h2h:
                continue
            begin = left[p]
            if visit[0]["src"] == "visit":  # typed in as one number (or start-of-visit bust)
                if visit[0]["bust"]:
                    used[p] += 3
                else:
                    left[p] -= visit[0]["seg"]
                    used[p] += len(visit)
            else:
                busted = False
                for k, t in enumerate(visit):
                    if p == player_id and _at_double(left[p], t["seg"], t["mult"], k):
                        co_darts += 1
                        if left[p] - t["seg"] * t["mult"] == 0 and t["mult"] == 2:
                            co_hit += 1
                    used[p] += 1
                    after = left[p] - t["seg"] * t["mult"]
                    if after < 0 or after == 1 or (after == 0 and t["mult"] != 2):
                        left[p] = begin
                        busted = True
                        break
                    left[p] = after
                    if left[p] == 0:
                        break
                if not busted and any(t["bust"] for t in visit):
                    left[p] = begin
            if left[p] == 0:
                if p == player_id:
                    made += 1
                    took.append(used[p])
                    highest = max(highest, begin)
                next_target(True)
                continue
            # The visit is over, whether it was three darts, a bust, or cut short
            # because no finish was left: the darts not thrown are gone. The
            # attempt ends when none are left, or the last three can't finish.
            used[p] = -(-used[p] // 3) * 3
            if used[p] >= limit or (limit - used[p] <= 3 and (left[p] > 170 or left[p] in _NO_FINISH)):
                if h2h:
                    leg_done[p] = True
                    if all(leg_done.values()):
                        next_target(False)
                else:
                    next_target(False)
    if not played:
        return None
    return {
        "rate": round(co_hit / co_darts * 100, 1) if co_darts else None,
        "co_hit": co_hit,
        "co_darts": co_darts,
        "made": made,
        "highest": highest or None,
        "avg_darts": round(sum(took) / len(took), 1) if took else None,
    }


def _rc_rng(seed: int):
    """board.js rng(): the same numbers from the same seed, in 32-bit integer
    maths (Math.imul and >>> done with & 0xFFFFFFFF on unsigned values)."""
    m32 = 0xFFFFFFFF
    a = seed & m32

    def nxt() -> float:
        nonlocal a
        a = (a + 0x6D2B79F5) & m32
        t = ((a ^ (a >> 15)) * (a | 1)) & m32
        t ^= (t + (((t ^ (t >> 7)) * (t | 61)) & m32)) & m32
        return ((t ^ (t >> 14)) & m32) / 4294967296
    return nxt


_RC_RANGES = {"low": (2, 40), "mid": (41, 100), "high": (101, 170), "all": (2, 170)}


def _rc_targets(seed: int, rng_range: str, count: int) -> list[int]:
    """targets() in web/games/rcheckout.js: the same list of finishes from the
    same seed. Change the two together."""
    lo, hi = _RC_RANGES.get(rng_range, _RC_RANGES["low"])
    # the scores in range that three darts can check out: every one from 2 to 170 but these
    pool = [t for t in range(lo, hi + 1) if t not in _NO_FINISH]
    nxt, out = _rc_rng(seed), []
    while len(out) < count:
        t = pool[int(nxt() * len(pool))]
        if not out or t != out[-1]:
            out.append(t)
    return out


def _rcheckout(db, player_id: int, dart_set: str | None = None, board: str | None = None, *, loaded=None):
    """Random Checkout: the targets are made again from the game's seed, and
    only the player's own visits are replayed, as in 121. Checkout rate is per
    dart thrown at a double, matching X01."""
    made = co_hit = co_darts = 0
    took = []  # darts used on each target that was checked out
    played = False
    for m, _ids, throws in (_matches(db, player_id, "rcheckout", dart_set, board) if loaded is None else loaded):
        o = json.loads(m["opts"])
        limit, count = _whole(o, "darts", 6), _whole(o, "count", 10)
        if not 1 <= count <= 1000:  # the game offers 10 and 20: a huge one would be worked out for ever
            count = 10
        rng_range = o.get("range")
        targets = _rc_targets(_whole(o, "seed", 1), rng_range if isinstance(rng_range, str) else "low", count)
        i, used = 0, 0
        left = targets[0]
        for visit in _visits(throws):
            if visit[0]["player_id"] != player_id or i >= count:
                continue
            played = True
            begin = left
            if visit[0]["src"] == "visit":  # start-of-visit bust
                if visit[0]["bust"]:
                    used = -(-(used + 3) // 3) * 3
            else:
                busted = False
                for k, t in enumerate(visit):
                    if _at_double(left, t["seg"], t["mult"], k):
                        co_darts += 1
                        if left - t["seg"] * t["mult"] == 0 and t["mult"] == 2:
                            co_hit += 1
                    used += 1
                    after = left - t["seg"] * t["mult"]
                    if after < 0 or after == 1 or (after == 0 and t["mult"] != 2):
                        left = begin
                        used = -(-used // 3) * 3  # a bust uses up the whole visit
                        busted = True
                        break
                    left = after
                    if left == 0:
                        break
                if not busted and any(t["bust"] for t in visit):
                    left = begin
                    used = -(-used // 3) * 3
            if left == 0 or used >= limit:
                if left == 0:
                    made += 1
                    took.append(used)
                i, used = i + 1, 0
                left = targets[i] if i < count else 0
    if not played:
        return None
    return {
        "rate": round(co_hit / co_darts * 100, 1) if co_darts else None,
        "co_hit": co_hit,
        "co_darts": co_darts,
        "made": made,
        "avg_darts": round(sum(took) / len(took), 1) if took else None,
    }


def _bullseye(db, player_id: int, dart_set: str | None = None, board: str | None = None, *, loaded=None):
    """Bullseye: 2 points for the bull (seg 25, mult 2), 1 for the outer bull
    (seg 25, mult 1)."""
    darts = bulls = outer = points = best_run = 0
    best = []
    for m, _ids, throws in (_matches(db, player_id, "bullseye", dart_set, board) if loaded is None else loaded):
        mine = [t for t in throws if t["player_id"] == player_id]
        darts += len(mine)
        b = o = run = 0
        for t in mine:
            if t["seg"] == 25 and t["mult"] in (1, 2):
                if t["mult"] == 2:
                    b += 1
                else:
                    o += 1
                run += 1
                best_run = max(best_run, run)
            else:
                run = 0
        pts = b * 2 + o
        bulls += b
        outer += o
        points += pts
        if m["finished"] and mine:
            best.append(pts)
    if not darts:
        return None
    return {
        "hit_rate": round((bulls + outer) / darts * 100, 1),
        "hits": bulls + outer,
        "points": points,
        "best_run": best_run,
        "bulls": bulls,
        "outer": outer,
        "points_per_dart": round(points / darts, 2),
        "best_points": max(best, default=None),
    }


_AUSSIE_QUARTERS = (
    (20, (5, 1)),
    (6, (13, 10)),
    (3, (17, 19)),
    (11, (8, 14)),
)


def _aussie_rules(db, player_id: int, dart_set: str | None = None, board: str | None = None, *, loaded=None):
    """Aussie Rules: four quarters with fixed goal (6 pts) and behind (1 pt)
    numbers (see QUARTERS in web/games/aussieRules.js). Doubles and trebles
    count multiple goals/behinds. Total figures count finished games only."""
    darts = hits = goal_darts = goals = behinds = 0
    totals = []
    for m, _ids, throws in (_matches(db, player_id, "aussie-rules", dart_set, board) if loaded is None else loaded):
        m_goals = m_behinds = 0
        for t in throws:
            if t["player_id"] != player_id:
                continue
            darts += 1
            if not t["mult"]:
                continue
            q = min(len(_AUSSIE_QUARTERS) - 1, max(0, t["round"] - 1))
            goal_seg, behind_segs = _AUSSIE_QUARTERS[q]
            if t["seg"] == goal_seg:
                m_goals += t["mult"]
                goal_darts += 1
                hits += 1
            elif t["seg"] in behind_segs:
                m_behinds += t["mult"]
                hits += 1
        goals += m_goals
        behinds += m_behinds
        if m["finished"]:
            totals.append(m_goals * 6 + m_behinds)
    if not darts:
        return None
    return {
        "avg_total": round(sum(totals) / len(totals), 1) if totals else None,
        "best_total": max(totals, default=None),
        "goals": goals,
        "behinds": behinds,
        "hit_rate": round(hits / darts * 100, 1),
        "goal_rate": round(goal_darts / darts * 100, 1),
    }


GAME_STATS = {
    "cricket": _cricket, "clock": _clock, "countup": _countup, "c121": _c121, "bobs27": _bobs27,
    "shanghai": _shanghai, "bermuda": _bermuda, "segment": _segment, "d99": _d99, "bullseye": _bullseye,
    "rcheckout": _rcheckout, "gotcha": _gotcha, "aussie-rules": _aussie_rules,
}


# The saved winner is one seat. In doubles their partner shares the win.
# Team numbers in opts follow the saved throwing order, even after a bull-off.
_WIN_COUNT = """
    COALESCE(SUM(
        (SELECT COUNT(*) FROM match_players o WHERE o.match_id = m.id) > 1 AND
        (m.winner_id = mp.player_id OR
         (json_type(m.opts, '$.teams') = 'array' AND json_array_length(m.opts, '$.teams') = 4 AND EXISTS (
             SELECT 1 FROM match_players w WHERE w.match_id = m.id AND w.player_id = m.winner_id
             AND json_extract(m.opts, '$.teams[' || w.position || ']') =
                 json_extract(m.opts, '$.teams[' || mp.position || ']')
         )))
    ), 0) AS won
"""


def _gear(db, player_id: int, game_id: str | None, board: str | None = None) -> list[dict]:
    """How much each of the player's sets of darts has been used (in one game
    type, or in all; on one board, or on all), the way a running app counts the
    miles on each pair of shoes. Every set is listed, used or not, and games
    thrown with no set named are one more line with id None (left out if there are none).
    darts counts every dart thrown, typed visits too: they wore the darts all the same."""
    game = (" AND m.game_id = ?" if game_id else "") + (" AND m.board = ?" if board else "")
    args = (player_id, *([game_id] if game_id else []), *([board] if board else []))
    used = {r["id"]: dict(r) for r in db.execute(
        "SELECT mp.darts AS id, COUNT(*) AS games, "
        f"{_WIN_COUNT}, "
        "MIN(m.started) AS first, MAX(COALESCE(m.finished, m.started)) AS last "
        "FROM match_players mp JOIN matches m ON m.id = mp.match_id "
        "WHERE mp.player_id = ?" + game + " GROUP BY mp.darts", args)}
    for r in db.execute(
            "SELECT mp.darts AS id, COUNT(*) AS n FROM throws t "
            "JOIN match_players mp ON mp.match_id = t.match_id AND mp.player_id = t.player_id "
            "JOIN matches m ON m.id = t.match_id WHERE t.player_id = ?" + game + " GROUP BY mp.darts", args):
        used[r["id"]]["darts"] = r["n"]
    out = []
    for s in db.execute("SELECT * FROM dart_sets WHERE player_id = ? ORDER BY created, id", (player_id,)):
        u = used.pop(s["id"], {})
        out.append({**_dart_set(s), "games": u.get("games", 0), "won": u.get("won", 0), "darts": u.get("darts", 0),
                    "first": u.get("first"), "last": u.get("last")})
    if None in used:
        u = used[None]
        out.append({"id": None, "name": None, "games": u["games"], "won": u["won"], "darts": u.get("darts", 0),
                    "first": u["first"], "last": u["last"]})
    return out


def _board_use(db, player_id: int, game_id: str | None, darts: str | None) -> list[dict]:
    """How much the player has thrown on each board (in one game type, or in all; with one set
    of darts, or with any), as _gear counts each set. Every board is listed, used or not."""
    where = (" AND m.game_id = ?" if game_id else "") + (" AND mp.darts = ?" if darts else "")
    args = (player_id, *([game_id] if game_id else []), *([darts] if darts else []))
    used = {r["id"]: dict(r) for r in db.execute(
        "SELECT m.board AS id, COUNT(*) AS games, "
        f"{_WIN_COUNT}, "
        "MIN(m.started) AS first, MAX(COALESCE(m.finished, m.started)) AS last "
        "FROM match_players mp JOIN matches m ON m.id = mp.match_id "
        "WHERE mp.player_id = ?" + where + " GROUP BY m.board", args)}
    for r in db.execute(
            "SELECT m.board AS id, COUNT(*) AS n FROM throws t "
            "JOIN match_players mp ON mp.match_id = t.match_id AND mp.player_id = t.player_id "
            "JOIN matches m ON m.id = t.match_id WHERE t.player_id = ?" + where + " GROUP BY m.board", args):
        used[r["id"]]["darts"] = r["n"]
    return [{**_board(b), **{k: u.get(k, 0) for k in ("games", "won", "darts")}, "first": u.get("first"), "last": u.get("last")}
            for b in db.execute("SELECT * FROM boards ORDER BY created, id") for u in [used.get(b["id"], {})]]


_SEGMENTS = (20, 1, 18, 4, 13, 6, 10, 15, 2, 17, 3, 19, 7, 16, 8, 11, 14, 9, 12, 5)
_LW_SEQ = {
    "vertical": (((20, 3), (25, 2), (3, 3)),),
    "diagonal": (((18, 3), (25, 2), (7, 3)), ((12, 3), (25, 2), (15, 3))),
    "mixed": (((20, 3), (25, 2), (3, 3)), ((18, 3), (25, 2), (7, 3)), ((12, 3), (25, 2), (15, 3))),
}


def _target_xy(seg: int, mult: int) -> tuple[float, float] | None:
    if seg == 25:
        return (0.0, 0.0)
    try:
        idx = _SEGMENTS.index(seg)
    except ValueError:
        return None
    r = 103.0 if mult == 3 else 166.0 if mult == 2 else 134.5
    rad = math.radians(idx * 18)
    return (r * math.sin(rad), r * math.cos(rad))


def _camera_aim_samples(loaded, player_id: int, limit: int = 5000) -> list[list[float]]:
    """Return [dx, dy, ts, target_code] mm offsets (newest first) for camera-scored
    throws (src='cam') at known intended targets across explicit-target training
    games and X01 double attempts. target_code is seg * 10 + mult (e.g. 203 = T20)."""
    out: list[list[float]] = []
    for m, ids, throws in reversed(loaded):
        gid = m["game_id"]
        if gid not in ("bullseye", "d99", "segment", "lineweight", "clock", "x01"):
            continue
        opts = json.loads(m["opts"]) if isinstance(m["opts"], str) else (m["opts"] or {})
        m_ts = m["started"] or 0
        if gid == "x01":
            if opts.get("out") == "straight" or opts.get("bull", "standard") != "standard":
                continue
            start = int(opts.get("start") or 501)
            left = {pid: start for pid in ids}
            for v in _visits(throws):
                pid = v[0]["player_id"]
                before = left.get(pid, start)
                if v[0]["src"] == "visit":
                    bust = any(t["bust"] for t in v)
                    if not bust:
                        left[pid] = before - v[0]["seg"]
                        if left[pid] == 0:
                            left = {p: start for p in ids}
                    continue
                r = before
                bust = any(t["bust"] for t in v)
                for t in v:
                    if pid == player_id and t["src"] == "cam" and t["x"] is not None and t["y"] is not None:
                        tgt = (25, 2) if r == 50 else (r // 2, 2) if 2 <= r <= 40 and r % 2 == 0 else None
                        if tgt:
                            pt = _target_xy(*tgt)
                            if pt is not None:
                                out.append([round(float(t["x"]) - pt[0], 1), round(float(t["y"]) - pt[1], 1), t["ts"] or m_ts, tgt[0] * 10 + tgt[1]])
                                if len(out) >= limit:
                                    return out
                    r -= (t["seg"] * t["mult"]) if t["mult"] else 0
                if not bust:
                    left[pid] = r
                    if r == 0:
                        left = {p: start for p in ids}
            continue

        if gid == "clock":
            target = 1
            for t in throws:
                if t["player_id"] != player_id:
                    continue
                if t["src"] == "cam" and t["x"] is not None and t["y"] is not None:
                    t_seg, t_mult = (25, 2) if target > 20 else (target, 1)
                    pt = _target_xy(t_seg, t_mult)
                    if pt is not None:
                        out.append([round(float(t["x"]) - pt[0], 1), round(float(t["y"]) - pt[1], 1), t["ts"] or m_ts, t_seg * 10 + t_mult])
                        if len(out) >= limit:
                            return out
                if t["mult"] and ((target <= 20 and t["seg"] == target) or (target > 20 and t["seg"] == 25)):
                    target = min(21, target + 1)
            continue

        if gid == "lineweight":
            seqs = _LW_SEQ.get(opts.get("pattern") or "vertical", _LW_SEQ["vertical"])
            for v in _visits(throws):
                if v[0]["player_id"] != player_id:
                    continue
                seq = seqs[(max(1, int(v[0]["round"] or 1)) - 1) % len(seqs)]
                for idx, t in enumerate(v):
                    if t["src"] == "cam" and t["x"] is not None and t["y"] is not None:
                        tgt = seq[min(idx, len(seq) - 1)]
                        pt = _target_xy(*tgt)
                        if pt is not None:
                            out.append([round(float(t["x"]) - pt[0], 1), round(float(t["y"]) - pt[1], 1), t["ts"] or m_ts, tgt[0] * 10 + tgt[1]])
                            if len(out) >= limit:
                                return out
            continue

        # bullseye, d99, segment
        tgt_seg = 25 if gid == "bullseye" else int(opts.get("target") or 20)
        tgt_mult = 2 if tgt_seg == 25 else 3
        pt = _target_xy(tgt_seg, tgt_mult)
        if pt is None:
            continue
        code = tgt_seg * 10 + tgt_mult
        for t in throws:
            if t["player_id"] == player_id and t["src"] == "cam" and t["x"] is not None and t["y"] is not None:
                out.append([round(float(t["x"]) - pt[0], 1), round(float(t["y"]) - pt[1], 1), t["ts"] or m_ts, code])
                if len(out) >= limit:
                    return out
    return out


def stats(player_id: int, game_id: str | None = None, darts: str | None = None, board: str | None = None) -> dict:
    """A player's stats: for every game together, or for one game type.

    With game_id, everything is limited to that game and "detail" holds the
    game's own figures (None if the player has not played it, and for X01,
    whose figures the app works out itself from "matches").
    With darts (the id of one of the player's sets), everything is limited
    to the games they threw those darts in, and with board to the games played
    on that board. "gear" is every set's use (on the board, if one is given) and
    "boards" every board's (with the darts, if a set is given).
    """
    where, args = [], [player_id]
    if game_id:
        where.append("match_id IN (SELECT id FROM matches WHERE game_id = ?)")
        args.append(game_id)
    if darts:
        where.append("match_id IN (SELECT match_id FROM match_players WHERE player_id = ? AND darts = ?)")
        args += [player_id, darts]
    if board:
        where.append("match_id IN (SELECT id FROM matches WHERE board = ?)")
        args.append(board)
    scope = "".join(" AND " + w for w in where)
    args = tuple(args)
    with connect() as db:
        p = db.execute("SELECT * FROM players WHERE id = ?", (player_id,)).fetchone()
        if p is None:
            raise NotFound("no such player")
        if darts and not db.execute("SELECT 1 FROM dart_sets WHERE id = ? AND player_id = ?",
                                    (darts, player_id)).fetchone():
            raise NotFound("no such darts")
        if board and not db.execute("SELECT 1 FROM boards WHERE id = ?", (board,)).fetchone():
            raise NotFound("no such board")
        mine = (" AND m.game_id = ?" if game_id else "") + (" AND mp.darts = ?" if darts else "") + (" AND m.board = ?" if board else "")
        mine_args = (*([game_id] if game_id else []), *([darts] if darts else []), *([board] if board else []))
        h = db.execute(
            "SELECT COUNT(*) AS darts, COALESCE(SUM(mult = 0), 0) AS misses, "
            "COALESCE(SUM(mult = 3), 0) AS trebles, COALESCE(SUM(mult = 2 AND seg <> 25), 0) AS doubles, "
            "COALESCE(SUM(seg = 25), 0) AS bulls, MIN(ts) AS first FROM throws "
            # A visit typed in as one number has no single darts to count.
            "WHERE player_id = ? AND COALESCE(src, '') <> 'visit'" + scope, args).fetchone()
        games = db.execute(
            "SELECT m.game_name AS game, COUNT(*) AS played, "
            f"{_WIN_COUNT}, "
            # Time per game type; games from before the timer have no duration and are left out.
            "CAST(AVG(m.duration) AS INTEGER) AS avg_ms, MIN(m.duration) AS best_ms, "
            f"SUM({PLAYED_MS}) AS total_ms "
            "FROM match_players mp JOIN matches m ON m.id = mp.match_id "
            "WHERE mp.player_id = ? AND m.finished IS NOT NULL" + mine + " GROUP BY m.game_id ORDER BY played DESC",
            (player_id, *mine_args)).fetchall()
        # Time at the board in every game they threw in, finished or not.
        played = db.execute(
            f"SELECT COALESCE(SUM({PLAYED_MS}), 0) FROM match_players mp JOIN matches m ON m.id = mp.match_id "
            "WHERE mp.player_id = ?" + mine, (player_id, *mine_args)).fetchone()[0]
        segs = db.execute(
            "SELECT seg, COUNT(*) AS n FROM throws WHERE player_id = ? AND mult > 0 "
            "AND COALESCE(src, '') <> 'visit'" + scope + " GROUP BY seg ORDER BY n DESC LIMIT 5", args).fetchall()
        # Where the darts landed, newest first: drawn as the heat map.
        recent = db.execute(
            "SELECT x, y FROM throws WHERE player_id = ? AND x IS NOT NULL" + scope
            + " ORDER BY ts DESC, id DESC LIMIT ?", (*args, HEAT_DARTS)).fetchall()
        loaded = _matches(db, player_id, game_id, darts, board)
        matches = _history(db, player_id, game_id, darts, board, loaded=loaded)
        detail = GAME_STATS[game_id](db, player_id, darts, board, loaded=loaded) if game_id in GAME_STATS else None
        gear = _gear(db, player_id, game_id, board)
        boards = _board_use(db, player_id, game_id, darts)
    return {
        "player": _player(p),
        "game": game_id,
        "set": darts,
        "board": board,
        "darts": h["darts"], "misses": h["misses"], "trebles": h["trebles"],
        "doubles": h["doubles"], "bulls": h["bulls"], "since": h["first"],
        "played_ms": played,
        "games": [dict(g) for g in games],
        "detail": detail,
        "matches": matches,
        "segments": [dict(s) for s in segs],
        "recent": [[r["x"], r["y"]] for r in recent],
        "camAim": _camera_aim_samples(loaded, player_id),
        "gear": gear,
        "boards": boards,
    }
