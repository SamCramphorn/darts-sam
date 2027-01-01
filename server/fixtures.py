# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only

"""The link between an online room and a fixture that waits for its result: a
match of a shared tournament (tournaments.py) or of a league (leagues.py). A match
between two who were found for each other (RANDOM, matchmaking.py) is one as well:
nothing waits for its result, but its players are set and the host keeps its score.

A fixture is (kind, ref, slot): which sort of thing, which one, which match of
it. Its room is opened with `open_room`; whoever owns the kind registers what to
do when a linked room ends, in HANDLERS[kind] = fn(c, ref, slot, room).
`ended` is called by hoststore inside the transaction that ends the room, so a
result is taken in once, or not at all. A handler must ignore a fixture that is
already decided. A room that ends with no result (left before Leg 1 ended,
disputed, or an idle lobby) leaves its fixture undecided, to be played again.

The host keeps the score of these matches itself, from the room's log (`score`):
whose turn it is, the legs (room["legs"], by seat, for the handler) and who won
are never an app's word. A kind in WATCHERS has a say in its rooms (see leagues.RoomWatch); rooms.py asks
`watcher(room)`, which is None for every other room."""
import json

from . import db, x01

SCHEMA = """
CREATE TABLE IF NOT EXISTS room_fixtures (
  room_id TEXT PRIMARY KEY REFERENCES online_matches(id) ON DELETE CASCADE,
  kind    TEXT NOT NULL,        -- 'tournament' | 'league' | 'random'
  ref     TEXT NOT NULL,
  slot    INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS room_fixtures_ref ON room_fixtures(kind, ref, slot);
"""
HANDLERS = {}
WATCHERS = {}
RANDOM = "random"
LIVE = "('lobby','playing','confirming')"


def open_room(store, kind: str, ref: str, slot: int, game_id: str, opts: dict, seats: list[dict],
              about: dict | None = None) -> str:
    """A lobby room for a fixture, its players already seated, the first of them
    its host. It has no join code: nobody else can take a seat in it. about: what
    else its screens are told of the fixture, beside its kind, ref and slot."""
    host_id = seats[0]["controllerAccountId"]
    opts = {**opts, "fixture": {"kind": kind, "ref": ref, "slot": slot, **(about or {})}}
    return store.create_room(host_id, game_id, opts, seats, fixture=(kind, ref, slot))["id"]


def set_host(store, room_id: str, account_id: str):
    with store.connect() as c:
        c.execute("UPDATE online_matches SET host_id = ? WHERE id = ?", (account_id, room_id))


def played_slots(c, kind: str, ref: str) -> set:
    """The slots whose match was begun in a room that has since ended. (One that
    gave a result is decided, so of those still to play these are replays.)"""
    rows = c.execute("""SELECT DISTINCT f.slot FROM room_fixtures f JOIN online_matches m ON m.id = f.room_id
                        WHERE f.kind = ? AND f.ref = ? AND m.status IN ('abandoned','disputed') AND m.log_json != '[]'""",
                     (kind, ref))
    return {r["slot"] for r in rows}


def live_rooms(c, kind: str, ref: str) -> dict:
    """{slot: (room id, status)} for the fixtures of `ref` with a room going."""
    rows = c.execute(f"""SELECT f.slot, m.id, m.status FROM room_fixtures f JOIN online_matches m ON m.id = f.room_id
                         WHERE f.kind = ? AND f.ref = ? AND m.status IN {LIVE}""", (kind, ref))
    return {r["slot"]: (r["id"], r["status"]) for r in rows}


def all_live_rooms(c, kind: str) -> dict:
    """{ref: what live_rooms gives for it}, for every ref of the kind with a room going.
    (CROSS: the few rooms going are looked through, not a week's links.)"""
    out = {}
    for r in c.execute(f"""SELECT f.ref, f.slot, m.id, m.status FROM online_matches m CROSS JOIN room_fixtures f ON f.room_id = m.id
                           WHERE m.status IN {LIVE} AND f.kind = ?""", (kind,)):
        out.setdefault(r["ref"], {})[r["slot"]] = (r["id"], r["status"])
    return out


def close(c, kind: str, ref: str, slot: int | None = None, why: dict | None = None) -> list[str]:
    """Ends the going rooms of `ref` (or of one slot of it) with no result and
    nothing counted against anyone: the fixture was settled another way. Gives
    back their ids, for the hub to tell whoever is in them (RoomsHub.close_room).
    why: kept in the room's opts as "closed", so that its screens can say so."""
    ids = [rid for s, (rid, _) in live_rooms(c, kind, ref).items() if slot is None or s == slot]
    for rid in ids:
        c.execute("DELETE FROM room_fixtures WHERE room_id = ?", (rid,))
        c.execute("UPDATE online_matches SET status = 'abandoned', code = NULL, winner_seat = NULL, updated = ? WHERE id = ?",
                  (db.now_ms(), rid))
        if why:
            opts = json.loads(c.execute("SELECT opts_json FROM online_matches WHERE id = ?", (rid,)).fetchone()[0])
            c.execute("UPDATE online_matches SET opts_json = ? WHERE id = ?",
                      (json.dumps({**opts, "closed": why}, separators=(",", ":")), rid))
    return ids


def kind_of(room: dict) -> str | None:
    """The kind of fixture a room was opened for (only the host writes that mark)."""
    mark = room["opts"].get("fixture")
    return mark.get("kind") if isinstance(mark, dict) else None


def is_random(room: dict) -> bool:
    """A match between two who don't know each other: rooms.py lets less pass between them."""
    return kind_of(room) == RANDOM


def watcher(room: dict):
    return WATCHERS.get(kind_of(room))


def score(room: dict, log: list | None = None) -> dict | None:
    """The host's own score of a fixture's match (x01.score), from the room's log or
    the one given; None for every other room, whose players' apps keep the score."""
    if kind_of(room) is None or room["gameId"] != "x01":
        return None
    return x01.score(room["opts"], room["log"] if log is None else log, len(room["seats"]))


def ended(c, row, quitter: str | None = None):
    """`row`: the room's row as it has just been ended, in the caller's transaction."""
    link = c.execute("SELECT kind, ref, slot FROM room_fixtures WHERE room_id = ?", (row["id"],)).fetchone()
    if link is None or link["kind"] not in HANDLERS:
        return
    room = {"id": row["id"], "status": row["status"], "gameId": row["game_id"],
            "opts": json.loads(row["opts_json"]), "log": json.loads(row["log_json"]), "seats": json.loads(row["seats_json"]), "winnerSeat": row["winner_seat"], "quitter": quitter}
    scored = score(room)
    room["legs"] = scored and scored["legs"]
    HANDLERS[link["kind"]](c, link["ref"], link["slot"], room)
