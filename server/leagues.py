# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only

"""Online leagues: a private, invitation-only season of X01 singles in which
everyone meets everyone once, in rounds that each have a day to be played by.
The host owns the fixtures, the table and the winner, in host.db. Players are
numbers within the league: no account id is shown to other members.

A match is played in an online room linked to its fixture (fixtures.py). Its
result, by the host's own score, is taken in inside the transaction that ends
the room; one without a score is for the organiser to settle. The room
starts when both players have said they can see the other's board, or both have
agreed to play without that. The host cannot check a picture: it records what
each player's app said, and nothing more.

All times are UTC milliseconds. A day to be played by ends at midnight in the
league's own time zone, chosen by the organiser's app."""
import json
import logging
import random
import secrets
from datetime import date, datetime, time, timedelta
from typing import Annotated
from zoneinfo import ZoneInfo

from fastapi import APIRouter, HTTPException, Path, Request
from pydantic import BaseModel, Field, StrictBool, StrictInt

from . import db, fixtures, hoststore, tournaments

log = logging.getLogger("leagues")

SCHEMA = """
CREATE TABLE IF NOT EXISTS leagues (
  id           TEXT PRIMARY KEY,   -- 16-hex
  code         TEXT UNIQUE,        -- 6-char join code (NULL once started)
  name         TEXT NOT NULL,
  organiser_id TEXT REFERENCES accounts(id) ON DELETE SET NULL,
  status       TEXT NOT NULL,      -- 'open' | 'running' | 'finished' | 'cancelled'
  reason       TEXT,               -- 'organiser' | 'too_few'
  opts_json    TEXT NOT NULL,      -- {start, out, legs, shotTimer}
  max_players  INTEGER NOT NULL,
  round_days   INTEGER NOT NULL,   -- 7 or 14
  tz           TEXT NOT NULL,      -- IANA name: where a day ends
  started      INTEGER,
  last_day     TEXT,               -- YYYY-MM-DD, the last round's day
  ends_at      INTEGER,            -- what is left then counts for nobody
  created      INTEGER NOT NULL,
  updated      INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS leagues_status ON leagues(status, ends_at);
CREATE INDEX IF NOT EXISTS leagues_organiser ON leagues(organiser_id);
CREATE TABLE IF NOT EXISTS league_players (
  league_id  TEXT NOT NULL REFERENCES leagues(id) ON DELETE CASCADE,
  n          INTEGER NOT NULL,     -- the order they joined in
  account_id TEXT REFERENCES accounts(id) ON DELETE SET NULL,   -- NULL: the account was deleted
  name       TEXT NOT NULL,
  gone       TEXT,                 -- 'left' | 'removed' | 'deleted', once the season has started; before it
                                   -- 'out' | 'barred' (left | taken out): kept so that n is never another's
  struck     INTEGER NOT NULL DEFAULT 0,   -- 1: went before half their matches, none of which count
  PRIMARY KEY (league_id, n),
  UNIQUE (league_id, account_id)
);
CREATE INDEX IF NOT EXISTS league_players_account ON league_players(account_id);
CREATE TABLE IF NOT EXISTS league_invites (
  league_id  TEXT NOT NULL REFERENCES leagues(id) ON DELETE CASCADE,
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  created    INTEGER NOT NULL,
  PRIMARY KEY (league_id, account_id)
);
CREATE INDEX IF NOT EXISTS league_invites_account ON league_invites(account_id);
CREATE TABLE IF NOT EXISTS league_seasons (   -- a league made by "New season"
  league_id TEXT PRIMARY KEY REFERENCES leagues(id) ON DELETE CASCADE,
  after     TEXT NOT NULL,      -- the season it follows
  first     TEXT NOT NULL       -- the first of them all
);
CREATE INDEX IF NOT EXISTS league_seasons_after ON league_seasons(after);
CREATE TABLE IF NOT EXISTS league_no_more (   -- declined an invitation: "New season" doesn't ask them again
  first      TEXT NOT NULL REFERENCES leagues(id) ON DELETE CASCADE,
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  PRIMARY KEY (first, account_id)
);
CREATE INDEX IF NOT EXISTS league_no_more_account ON league_no_more(account_id);
CREATE TABLE IF NOT EXISTS league_fixtures (
  league_id    TEXT NOT NULL REFERENCES leagues(id) ON DELETE CASCADE,
  slot         INTEGER NOT NULL,
  round        INTEGER NOT NULL,   -- 1, 2, ...
  a            INTEGER NOT NULL,   -- player n
  b            INTEGER NOT NULL,
  day          TEXT NOT NULL,      -- to be played by, YYYY-MM-DD in the league's time zone
  due          INTEGER NOT NULL,   -- the midnight that ends that day
  how          TEXT,               -- NULL: open; 'played' | 'forfeit' | 'settled' | 'left' | 'void' | 'expired'
  winner       INTEGER,
  legs_a       INTEGER,
  legs_b       INTEGER,
  no_view      INTEGER NOT NULL DEFAULT 0,   -- both agreed to play without the live view
  held         TEXT,               -- the organiser must settle it: 'no_score' | 'disputed'
  stopped_json TEXT,               -- stopped part way: {legs, by, noAnswer, at}
  agreed_at    INTEGER,            -- the arranged time
  offer_by     INTEGER,            -- who suggested the times waiting for an answer
  offers_json  TEXT,
  PRIMARY KEY (league_id, slot)
);
CREATE TABLE IF NOT EXISTS league_notes (   -- what is known of a fixture, for both players and the organiser
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  league_id TEXT NOT NULL REFERENCES leagues(id) ON DELETE CASCADE,
  slot      INTEGER NOT NULL,
  at        INTEGER NOT NULL,
  kind      TEXT NOT NULL,   -- arranged, there, no_picture, not_all_in_view, stopped, left_early, camera, disputed, no_score
  n         INTEGER,         -- the player it is about
  legs_json TEXT             -- [a's, b's]
);
CREATE INDEX IF NOT EXISTS league_notes_fixture ON league_notes(league_id, slot, id);
CREATE TABLE IF NOT EXISTS league_rooms (   -- what each app has said in a fixture's room
  room_id    TEXT PRIMARY KEY REFERENCES online_matches(id) ON DELETE CASCADE,
  state_json TEXT NOT NULL
);
"""
KIND = "league"
MIN_PLAYERS, MAX_PLAYERS = 3, 16
ROUND_DAYS = (7, 14)
GRACE_DAYS = 14  # after the last day, before the season ends by itself
DAY_MS = 24 * 3600 * 1000
FURTHEST_MS = 366 * DAY_MS
VIEW_WAIT_MS = 2 * 60 * 1000  # a camera off or a picture lost, before anyone may act on it
THERE_BEFORE_MS, THERE_AFTER_MS = 30 * 60 * 1000, 60 * 60 * 1000  # "was there" at an arranged time
LIVE_MATCH_MS = 3600 * 1000  # a match this recently played on holds the season open
MOST_ORGANISED = 10  # leagues one account may have open or running at once
MOST_IN = 20  # and be in
MOST_INVITES = 40  # waiting for an answer, per league
MOST_TIMES = 3
NOTES_KEPT, NOTES_SHOWN = 30, 5
SAID_AGAIN = ("there", "no_picture", "not_all_in_view")  # noted once in SAID_AGAIN_MS
SAID_AGAIN_MS = 10 * 60 * 1000
COUNTED = ("played", "forfeit")  # matches actually played, for the half-way rule
LOBBY_SAYS = ("i_see_their_board", "take_back", "not_all_in_view", "no_picture",
              "ask_without", "agree_without", "refuse_without")
MATCH_SAYS = ("picture_lost", "picture_back", "play_on", "stop", "end_for_camera")


def _refused(status: int, why: str) -> Exception:
    return tournaments.Refused(status, why)


# ---------- the season: rounds, days, the table ----------
def rounds_of(players: list[int], rand=random) -> list[list[tuple[int, int]]]:
    """Everyone meets everyone once (the circle method). An odd number of players
    takes one more round, one player sitting out each."""
    ring = list(players)
    rand.shuffle(ring)
    if len(ring) % 2:
        ring.append(None)
    size, out = len(ring), []
    for r in range(size - 1):
        pairs = [(ring[i], ring[size - 1 - i]) for i in range(size // 2)]
        out.append([(a, b) if r % 2 == 0 else (b, a) for a, b in pairs if a is not None and b is not None])
        ring.insert(1, ring.pop())
    return out


def round_count(players: int) -> int:
    return players - 1 if players % 2 == 0 else players


def day_end(day: date, tz: str) -> int:
    """The UTC moment `day` ends: the midnight that starts the next one, there."""
    return int(datetime.combine(day + timedelta(days=1), time(0), ZoneInfo(tz)).timestamp() * 1000)


def round_day(started_ms: int, tz: str, round_days: int, r: int) -> date:
    return datetime.fromtimestamp(started_ms / 1000, ZoneInfo(tz)).date() + timedelta(days=round_days * r)


def table(players: list[int], results: list[tuple[int, int, int, int, int]]) -> list[dict]:
    """`results`: (a, b, winner, legs_a, legs_b) of the matches that count. Two
    points a win; level: leg difference, then legs won, then the matches between
    those still level; still level they share the place."""
    rows = {n: {"n": n, "played": 0, "won": 0, "lost": 0, "for": 0, "against": 0} for n in players}
    results = [x for x in results if x[0] in rows and x[1] in rows]
    for a, b, winner, legs_a, legs_b in results:
        for n, mine, theirs in ((a, legs_a, legs_b), (b, legs_b, legs_a)):
            row = rows[n]
            row["played"] += 1
            row["won" if n == winner else "lost"] += 1
            row["for"] += mine
            row["against"] += theirs

    def level(n):
        return 2 * rows[n]["won"], rows[n]["for"] - rows[n]["against"], rows[n]["for"]

    groups: dict[tuple, set] = {}
    for n in rows:
        groups.setdefault(level(n), set()).add(n)

    def key(n):
        between = groups[level(n)]
        return (*level(n), sum(1 for a, b, w, _, _ in results if w == n and a in between and b in between))

    order = sorted(rows, key=lambda n: ([-v for v in key(n)], n))
    keys, out = [key(n) for n in order], []
    for i, n in enumerate(order):
        points, diff, _ = level(n)
        out.append({**rows[n], "points": points, "diff": diff, "place": keys.index(keys[i]) + 1,
                    "shared": keys.count(keys[i]) > 1})
    return out


# ---------- storage, on a connection in the caller's transaction ----------
def _row(c, lid: str):
    return c.execute("SELECT * FROM leagues WHERE id = ?", (lid,)).fetchone()


def _first(c, lid: str) -> str:
    """The first season of the line this league is in (itself, if it follows none)."""
    row = c.execute("SELECT first FROM league_seasons WHERE league_id = ?", (lid,)).fetchone()
    return row["first"] if row else lid


def _players(c, lid: str) -> list:
    """All but those who went before the season started."""
    return c.execute("""SELECT * FROM league_players WHERE league_id = ?
                        AND (gone IS NULL OR gone NOT IN ('out','barred')) ORDER BY n""", (lid,)).fetchall()


def _fixtures(c, lid: str) -> list:
    return c.execute("SELECT * FROM league_fixtures WHERE league_id = ? ORDER BY slot", (lid,)).fetchall()


def _fixture(c, lid: str, slot: int):
    return c.execute("SELECT * FROM league_fixtures WHERE league_id = ? AND slot = ?", (lid, slot)).fetchone()


def _note(c, lid: str, slot: int, kind: str, n: int | None = None, legs=None, at: int | None = None,
          since: int | None = None):
    """since: what was said before this doesn't make it said again."""
    at = db.now_ms() if at is None else at
    if kind in SAID_AGAIN and c.execute("""SELECT 1 FROM league_notes WHERE league_id = ? AND slot = ? AND kind = ?
            AND n IS ? AND at > ?""", (lid, slot, kind, n, max(at - SAID_AGAIN_MS, since or 0))).fetchone():
        return  # said a moment ago: it must not push the rest of the list out
    c.execute("INSERT INTO league_notes (league_id, slot, at, kind, n, legs_json) VALUES (?,?,?,?,?,?)",
              (lid, slot, at, kind, n, None if legs is None else json.dumps(legs)))
    c.execute("""DELETE FROM league_notes WHERE league_id = ? AND slot = ? AND id NOT IN
                 (SELECT id FROM league_notes WHERE league_id = ? AND slot = ? ORDER BY id DESC LIMIT ?)""",
              (lid, slot, lid, slot, NOTES_KEPT))


def _decide(c, lid: str, slot: int, how: str, winner: int | None, legs=(None, None), no_view=False):
    c.execute("""UPDATE league_fixtures SET how = ?, winner = ?, legs_a = ?, legs_b = ?, no_view = ?,
                 held = NULL, stopped_json = NULL, offer_by = NULL, offers_json = NULL
                 WHERE league_id = ? AND slot = ?""", (how, winner, *legs, int(no_view), lid, slot))


def _finish(c, lid: str, reason: str | None = None) -> list[str]:
    closed = fixtures.close(c, KIND, lid)
    c.execute("""UPDATE league_fixtures SET how = 'expired', held = NULL, offer_by = NULL, offers_json = NULL
                 WHERE league_id = ? AND how IS NULL""", (lid,))
    c.execute("UPDATE leagues SET status = 'finished', reason = ?, updated = ? WHERE id = ? AND status = 'running'",
              (reason, db.now_ms(), lid))
    return closed


def _finish_if_done(c, lid: str):
    """Over once every match has a result or is settled."""
    if not c.execute("SELECT 1 FROM league_fixtures WHERE league_id = ? AND how IS NULL", (lid,)).fetchone():
        _finish(c, lid)


def _cancel(c, lid: str) -> list[str]:
    closed = fixtures.close(c, KIND, lid)
    c.execute("""UPDATE leagues SET status = 'cancelled', reason = 'organiser', code = NULL, updated = ?
                 WHERE id = ? AND status IN ('open','running')""", (db.now_ms(), lid))
    c.execute("DELETE FROM league_invites WHERE league_id = ?", (lid,))
    return closed


def _hand_over(c, row, account_id: str) -> list[str]:
    """The organiser is going: whoever joined first after them takes over."""
    heir = c.execute("""SELECT account_id FROM league_players WHERE league_id = ? AND account_id IS NOT NULL
                        AND account_id != ? AND gone IS NULL ORDER BY n LIMIT 1""",
                     (row["id"], account_id)).fetchone()
    if heir:
        c.execute("UPDATE leagues SET organiser_id = ?, updated = ? WHERE id = ?",
                  (heir["account_id"], db.now_ms(), row["id"]))
        return []
    return _cancel(c, row["id"])


def _depart(c, row, n: int, how: str) -> list[str]:
    """A player goes from a season under way. Before half their matches, none of
    theirs count; later, those not played are 3-0 (all the legs) to the other.
    But the organiser wins nothing by taking somebody out: their match is void."""
    lid = row["id"]
    mine = [f for f in _fixtures(c, lid) if n in (f["a"], f["b"]) and f["how"] != "void"]
    played = sum(1 for f in mine if f["how"] in COUNTED or f["held"])
    struck = 2 * played < len(mine)
    full = json.loads(row["opts_json"])["legs"]
    organiser = next((p["n"] for p in _players(c, lid) if p["account_id"] and p["account_id"] == row["organiser_id"]), None)
    closed = []
    for f in mine:
        if f["how"] is None:
            closed += fixtures.close(c, KIND, lid, f["slot"])
        if struck:
            _decide(c, lid, f["slot"], "void", None)
        elif f["how"] is None and not f["held"]:
            other = f["b"] if f["a"] == n else f["a"]
            if how == "removed" and other == organiser:
                _decide(c, lid, f["slot"], "void", None)
            else:
                _decide(c, lid, f["slot"], "left", other, (full, 0) if other == f["a"] else (0, full))
    c.execute("UPDATE league_players SET gone = ?, struck = ? WHERE league_id = ? AND n = ?", (how, int(struck), lid, n))
    left = c.execute("SELECT COUNT(*) FROM league_players WHERE league_id = ? AND gone IS NULL", (lid,)).fetchone()[0]
    if left < 2:
        closed += _finish(c, lid, "too_few")
    else:
        _finish_if_done(c, lid)
    return closed


def account_gone(c, account_id: str) -> list[str]:
    """An account is about to be deleted. It leaves leagues not yet started; in
    one under way it has left the league; its name goes. What it organised passes
    to another member, or is cancelled. Gives back the rooms closed."""
    closed = []
    for row in c.execute("SELECT * FROM leagues WHERE organiser_id = ? AND status IN ('open','running')",
                         (account_id,)).fetchall():
        closed += _hand_over(c, row, account_id)
    for p in c.execute("SELECT * FROM league_players WHERE account_id = ?", (account_id,)).fetchall():
        row = _row(c, p["league_id"])
        if row["status"] == "open":
            c.execute("UPDATE league_players SET gone = COALESCE(gone, 'out') WHERE league_id = ? AND n = ?", (row["id"], p["n"]))
        if row["status"] == "running" and p["gone"] is None:
            closed += _depart(c, row, p["n"], "deleted")
        c.execute("""UPDATE league_players SET account_id = NULL, name = 'Deleted player'
                     WHERE league_id = ? AND n = ?""", (row["id"], p["n"]))
    return closed


def _state(c, room_id: str) -> dict:
    row = c.execute("SELECT state_json FROM league_rooms WHERE room_id = ?", (room_id,)).fetchone()
    return {"sees": [], "asked": None, "without": False, "off": {}, "lostAt": None, "playOn": [], "endedBy": None,
            "offFor": {}, "lostBy": None, "lostFor": 0,
            "stoppedBy": None, "noAnswer": False,
            **(json.loads(row["state_json"]) if row else {})}


def _keep_state(c, room_id: str, state: dict):
    c.execute("""INSERT INTO league_rooms (room_id, state_json) VALUES (?,?)
                 ON CONFLICT(room_id) DO UPDATE SET state_json = excluded.state_json""",
              (room_id, json.dumps(state, separators=(",", ":"))))


# The two minutes are added up over the match, so that they can't be started afresh by switching the camera on
# for a second or dropping the line. A clock taken up again is set back by what it has already run: "off" and
# "lostAt" are when it would have started had it run without a break.
def _camera_off(s: dict, account_id: str, now: int):
    s["off"].setdefault(account_id, now - s["offFor"].get(account_id, 0))


def _camera_back(s: dict, account_id: str, now: int, counted=True):
    since = s["off"].pop(account_id, None)
    if since is not None and counted:
        s["offFor"][account_id] = min(max(0, now - since), VIEW_WAIT_MS)


def _lost_set_aside(s: dict, now: int, counted=True):
    """A lost picture is not asked about while a camera is off or a line down; what it had run is kept."""
    if s["lostAt"] is not None and counted:
        s["lostFor"] = min(max(0, now - s["lostAt"]), VIEW_WAIT_MS)
    s["lostAt"], s["playOn"] = None, []


def _room_ended(c, lid: str, slot: int, room: dict):
    """A linked room has ended (fixtures.ended): take in its result, once."""
    row, f = _row(c, lid), _fixture(c, lid, slot)
    if row is None or row["status"] != "running" or f is None or f["how"] is not None or f["held"]:
        return
    by_account = {p["account_id"]: p["n"] for p in _players(c, lid) if p["account_id"]}
    seated = [by_account.get(s.get("controllerAccountId")) for s in room["seats"]]
    if len(seated) != 2 or set(seated) != {f["a"], f["b"]}:
        return
    state = _state(c, room["id"])
    quitter = by_account.get(room["quitter"])
    full = json.loads(row["opts_json"])["legs"]
    legs = room["legs"]  # by seat, as the host counts them
    in_order = None if legs is None else [legs[seated.index(f["a"])], legs[seated.index(f["b"])]]

    def hold(why, winner=None):
        c.execute("UPDATE league_fixtures SET held = ?, offer_by = NULL, offers_json = NULL WHERE league_id = ? AND slot = ?",
                  (why, lid, slot))
        _note(c, lid, slot, why, winner, in_order)

    if room["status"] == "disputed":
        hold("disputed")
        return
    seat = room["winnerSeat"]
    if seat is None:  # left before Leg 1 ended: to be played again
        if room["status"] == "abandoned" and quitter is not None:
            _note(c, lid, slot, "camera" if state["endedBy"] == "camera" else "left_early", quitter, in_order)
        return
    winner = seated[seat]
    if room["status"] == "finished":
        if legs is None or legs[seat] != full or not 0 <= legs[1 - seat] < full:
            return hold("no_score", winner)
        how = "played"
    else:  # a walkout after Leg 1: all the legs to the one who stayed, the other keeps those won
        if legs is None or not 0 <= legs[1 - seat] < full:
            return hold("no_score", winner)
        how = "forfeit"
        in_order = [full if n == winner else in_order[k] for k, n in enumerate((f["a"], f["b"]))]
        if state["endedBy"] == "camera":
            _note(c, lid, slot, "camera", quitter, in_order)
    _decide(c, lid, slot, how, winner, in_order, state["without"])
    _finish_if_done(c, lid)


fixtures.HANDLERS[KIND] = _room_ended


class RoomWatch:
    """What a league's room does beyond an ordinary one (fixtures.WATCHERS). Each
    returns at once for a room that needs nothing."""

    @staticmethod
    def may_start(store, room: dict) -> str | None:
        with store.connect() as c:
            state = _state(c, room["id"])
        if state["without"] or len(state["sees"]) == 2:
            return None
        return "Each player has to say they can see the other's board first."

    @staticmethod
    def extra(store, room: dict) -> dict:
        with store.connect() as c:
            s = _state(c, room["id"])
        return {"league": {"saidTheySee": s["sees"], "askedWithout": s["asked"], "withoutView": s["without"],
                           "cameraOffSince": s["off"], "pictureLostAt": s["lostAt"], "saidPlayOn": s["playOn"],
                           "endedBy": s["endedBy"], "stoppedBy": s["stoppedBy"], "noAnswer": s["noAnswer"],
                           "waitMs": VIEW_WAIT_MS}}

    @staticmethod
    def _change(store, room: dict, fn) -> bool:
        with store.connect() as c:
            state = _state(c, room["id"])
            before = json.dumps(state, sort_keys=True)
            fn(state)
            if json.dumps(state, sort_keys=True) == before:
                return False
            _keep_state(c, room["id"], state)
            return True

    def began(self, store, room: dict, dark: set) -> bool:
        """The first visit is on. `dark`: who is there with their camera off, switched off during the
        throw for the bull: their two minutes start now, as no app reports it a second time."""
        now = db.now_ms()

        def go(s):
            if not s["without"]:
                for a in dark:
                    _camera_off(s, a, now)
        return self._change(store, room, go)

    def camera(self, store, room: dict, account_id: str, video: bool, changed: bool) -> bool:
        """An app reported its camera. `changed`: on, off or another source than before."""
        now = db.now_ms()

        def go(s):
            if room["status"] == "lobby":
                if changed:  # a yes is taken back when either camera stops or changes
                    s["sees"], s["asked"] = [], None
            elif video:
                _camera_back(s, account_id, now)
            elif room["status"] == "playing" and not s["without"]:
                _camera_off(s, account_id, now)
                _lost_set_aside(s, now)
        return self._change(store, room, go)

    def joined(self, store, room: dict, account_id: str, video: bool, returned: bool) -> bool:
        now = db.now_ms()

        def go(s):
            if returned:
                _lost_set_aside(s, now)
                if room["status"] == "playing" and not s["without"] and not video:
                    _camera_off(s, account_id, now)
        return self._change(store, room, go)

    def apart(self, store, room: dict) -> bool:
        """One of the two has blocked the other: neither is shown the other's camera, so it is played without the view."""
        def go(s):
            s["without"], s["asked"], s["off"], s["lostAt"], s["playOn"] = True, None, {}, None, []
        return self._change(store, room, go)

    def gone(self, store, room: dict, account_id: str, restarted=False) -> bool:
        """A line lost is not a camera off: the rules for a lost connection take over.
        restarted: it was the site that went, for no one knows how long, so that time counts against nobody."""
        now = db.now_ms()

        def go(s):
            _camera_back(s, account_id, now, not restarted)
            _lost_set_aside(s, now, not restarted)
            if room["status"] == "lobby":
                s["sees"], s["asked"] = [], None
        return self._change(store, room, go)


fixtures.WATCHERS[KIND] = RoomWatch()


# ---------- what the routes and the sweep do ----------
class Leagues:
    def __init__(self, store, hub, room_tries):
        self.store, self.hub, self.room_tries = store, hub, room_tries

    def _write(self, fn):
        """fn(c) with the database locked from the first read, so that two writers take turns."""
        with self.store.connect() as c:
            c.execute("BEGIN IMMEDIATE")
            return fn(c)

    async def _close(self, room_ids):
        for room_id in room_ids:
            await self.hub.close_room(room_id)

    async def tell(self, lid: str, event: str, accounts, **more):
        """A live message to members who have the app open (/ws). Nothing waits
        for it: the same facts are in the league's view."""
        for account_id in accounts:
            if account_id:
                await self.hub.tell(account_id, {"type": "league", "event": event, "leagueId": lid, **more})

    def accounts_of(self, lid: str, but: str | None = None) -> list[str]:
        with self.store.connect() as c:
            row = _row(c, lid)
            ids = [p["account_id"] for p in _players(c, lid) if p["account_id"] and p["gone"] is None]
        ids += [row["organiser_id"]] if row and row["organiser_id"] else []
        return [a for a in dict.fromkeys(ids) if a != but]

    def _member(self, c, lid: str, account_id: str):
        """The league and this account's place in it (or None), for its members only."""
        row = _row(c, lid)
        me = row and c.execute("""SELECT * FROM league_players WHERE league_id = ? AND account_id = ?
                                  AND gone IS NULL""", (lid, account_id)).fetchone()
        if row is None or (me is None and row["organiser_id"] != account_id):
            raise _refused(404, "No such league.")
        return row, me

    def _organiser(self, c, lid: str, account_id: str):
        row, _ = self._member(c, lid, account_id)
        if row["organiser_id"] != account_id:
            raise _refused(403, "Only the organiser can do that.")
        return row

    def _own_fixture(self, c, lid: str, account_id: str, slot: int):
        """The league, the fixture and my number, for a match I still have to play."""
        row, me = self._member(c, lid, account_id)
        f = _fixture(c, lid, slot)
        if row["status"] != "running" or not me or f is None or f["how"] is not None or f["held"] \
                or me["n"] not in (f["a"], f["b"]):
            raise _refused(409, "That match isn't yours to play now.")
        return row, f, me["n"]

    def _enter(self, c, row, account: dict):
        was = c.execute("SELECT * FROM league_players WHERE league_id = ? AND account_id = ?",
                        (row["id"], account["id"])).fetchone()
        if was and was["gone"] is None:
            return
        if was and was["gone"] == "barred":
            raise _refused(403, "The organiser has taken you out of this league.")
        if row["status"] != "open":
            raise _refused(409, "This league has already started.")
        players = _players(c, row["id"])
        if len(players) >= row["max_players"]:
            raise _refused(409, "This league is full.")
        going = c.execute("""SELECT COUNT(*) FROM league_players p JOIN leagues l ON l.id = p.league_id
                             WHERE p.account_id = ? AND p.gone IS NULL AND l.status IN ('open','running')""",
                          (account["id"],)).fetchone()[0]
        if going >= MOST_IN:
            raise _refused(409, "You are in too many leagues.")
        taken = {p["name"].casefold() for p in players}
        name, k = account["nickname"], 2
        while name.casefold() in taken:
            name, k = f"{account['nickname'][:hoststore.NICKNAME_MAX - 3]} {k}", k + 1
        if was:  # back again, with the number they had
            c.execute("UPDATE league_players SET gone = NULL, name = ? WHERE league_id = ? AND n = ?",
                      (name, row["id"], was["n"]))
        else:
            c.execute("""INSERT INTO league_players (league_id, n, account_id, name) VALUES
                         (?, (SELECT COALESCE(MAX(n), 0) + 1 FROM league_players WHERE league_id = ?), ?, ?)""",
                      (row["id"], row["id"], account["id"], name))
        asked = c.execute("DELETE FROM league_invites WHERE league_id = ? AND account_id = ?", (row["id"], account["id"]))
        self.store.count("invite.league.accepted", c, asked.rowcount)
        c.execute("DELETE FROM league_no_more WHERE first = ? AND account_id = ?", (_first(c, row["id"]), account["id"]))
        c.execute("UPDATE leagues SET updated = ? WHERE id = ?", (db.now_ms(), row["id"]))

    def _make(self, c, account: dict, name: str, opts: dict, max_players: int, round_days: int, tz: str,
              playing: bool, now: int) -> str:
        going = c.execute("SELECT COUNT(*) FROM leagues WHERE organiser_id = ? AND status IN ('open','running')",
                          (account["id"],)).fetchone()[0]
        if going >= MOST_ORGANISED:
            raise _refused(409, "You have too many leagues open.")
        lid = secrets.token_hex(8)
        while True:
            code = "".join(secrets.choice(hoststore.CODE_LETTERS) for _ in range(6))
            if not c.execute("SELECT 1 FROM leagues WHERE code = ?", (code,)).fetchone():
                break
        c.execute("""INSERT INTO leagues (id, code, name, organiser_id, status, opts_json, max_players, round_days,
                     tz, created, updated) VALUES (?,?,?,?,'open',?,?,?,?,?,?)""",
                  (lid, code, name, account["id"], json.dumps(opts), max_players, round_days, tz, now, now))
        if playing:
            self._enter(c, _row(c, lid), account)
        return lid

    def create(self, account: dict, name: str, opts: dict, max_players: int, round_days: int, tz: str,
               playing: bool, now: int) -> str:
        name = " ".join(hoststore.whole_characters(name).split())[:40]
        if not name:
            raise _refused(400, "Give the league a name.")
        if not MIN_PLAYERS <= max_players <= MAX_PLAYERS:
            raise _refused(400, "That number of players isn't possible.")
        if round_days not in ROUND_DAYS:
            raise _refused(400, "That length of round isn't possible.")
        try:
            if len(tz) > 64:
                raise ValueError
            ZoneInfo(tz)
        except Exception:  # unknown, or not a name at all
            raise _refused(400, "That time zone isn't known.")
        return self._write(lambda c: self._make(c, account, name, opts, max_players, round_days, tz, playing, now))

    def again(self, account: dict, lid: str, now: int) -> tuple[str, list[str]]:
        """A new season: the same settings, and an invitation to the same players,
        but for those who declined one before. They may be no friends of the
        organiser, with no way to block them: so one new season at a time, and
        live word of it only the first time. Gives back whom to tell."""
        def go(c):
            row = self._organiser(c, lid, account["id"])
            if row["status"] != "finished":
                raise _refused(409, "This season is not over yet.")
            later = [r["status"] for r in c.execute("""SELECT l.status FROM league_seasons s JOIN leagues l ON l.id = s.league_id
                                                       WHERE s.after = ?""", (lid,))]
            if "open" in later or "running" in later:
                raise _refused(409, "There is already a new season of this league.")
            playing = any(p["account_id"] == account["id"] for p in _players(c, lid))
            new = self._make(c, account, row["name"], json.loads(row["opts_json"]), row["max_players"],
                             row["round_days"], row["tz"], playing, now)
            asked = [p["account_id"] for p in _players(c, lid)
                     if p["account_id"] and p["account_id"] != account["id"] and p["gone"] is None]
            first = _first(c, lid)
            c.execute("INSERT INTO league_seasons (league_id, after, first) VALUES (?,?,?)", (new, lid, first))
            no_more = {r["account_id"] for r in c.execute("SELECT account_id FROM league_no_more WHERE first = ?", (first,))}
            asked = [a for a in asked if a not in no_more
                     and (self.store.friendship(account["id"], a) or {}).get("status") != "blocked"]
            c.executemany("INSERT INTO league_invites (league_id, account_id, created) VALUES (?,?,?)",
                          [(new, a, now) for a in asked])
            self.store.count("invite.league.sent", c, len(asked))
            return new, [] if later else asked
        return self._write(go)

    def join(self, account: dict, code: str) -> str:
        code = hoststore.clean_code(code)

        def go(c):
            row = code and c.execute("SELECT * FROM leagues WHERE code = ?", (code,)).fetchone()
            if not row:
                raise _refused(404, "No league has that code.")
            self._enter(c, row, account)
            return row["id"]
        return self._write(go)

    def register(self, account: dict, lid: str):
        """A member (the organiser, not playing) takes a place. Others come by code or invitation."""
        def go(c):
            row, _ = self._member(c, lid, account["id"])
            self._enter(c, row, account)
        self._write(go)

    def invite(self, account: dict, lid: str, target: str, now: int) -> bool:
        """The organiser invites an accepted friend. True if there is someone to tell."""
        target = hoststore.whole_characters(target)
        def go(c):
            row = self._organiser(c, lid, account["id"])
            if row["status"] != "open":
                raise _refused(409, "This league has already started.")
            relation = self.store.friendship(account["id"], target) or {}
            if relation.get("status") == "blocked":
                return False  # silent: never reveal a block
            if relation.get("status") != "accepted":
                raise _refused(403, "You can only invite accepted friends.")
            was = c.execute("SELECT gone FROM league_players WHERE league_id = ? AND account_id = ?", (lid, target)).fetchone()
            if was and was["gone"] is None:
                return False
            if c.execute("SELECT COUNT(*) FROM league_invites WHERE league_id = ?", (lid,)).fetchone()[0] >= MOST_INVITES:
                raise _refused(409, "Too many invitations are waiting.")
            if not c.execute("SELECT 1 FROM league_invites WHERE league_id = ? AND account_id = ?", (lid, target)).fetchone():
                self.store.count("invite.league.sent", c)
            c.execute("INSERT OR REPLACE INTO league_invites (league_id, account_id, created) VALUES (?,?,?)",
                      (lid, target, now))
            if was:  # asked back by the organiser, if it was they who took them out
                c.execute("UPDATE league_players SET gone = 'out' WHERE league_id = ? AND account_id = ?", (lid, target))
            return True
        return self._write(go)

    def answer_invite(self, account: dict, lid: str, accept: bool):
        def go(c):
            if not c.execute("SELECT 1 FROM league_invites WHERE league_id = ? AND account_id = ?",
                             (lid, account["id"])).fetchone():
                raise _refused(404, "No such invitation.")
            if accept:
                self._enter(c, _row(c, lid), account)
            else:
                self.store.count("invite.league.declined", c)
                c.execute("INSERT OR IGNORE INTO league_no_more (first, account_id) VALUES (?,?)",
                          (_first(c, lid), account["id"]))
            c.execute("DELETE FROM league_invites WHERE league_id = ? AND account_id = ?", (lid, account["id"]))
        self._write(go)

    async def leave(self, account_id: str, lid: str):
        def go(c):
            row, me = self._member(c, lid, account_id)
            if row["status"] not in ("open", "running"):
                raise _refused(409, "This league is over.")
            closed = _hand_over(c, row, account_id) if row["organiser_id"] == account_id else []
            row = _row(c, lid)
            if me and row["status"] == "open":
                c.execute("UPDATE league_players SET gone = 'out' WHERE league_id = ? AND n = ?", (lid, me["n"]))
            elif me and row["status"] == "running":
                closed += _depart(c, row, me["n"], "left")
            return closed
        await self._close(self._write(go))

    async def remove(self, account_id: str, lid: str, n: int):
        def go(c):
            row = self._organiser(c, lid, account_id)
            p = c.execute("SELECT * FROM league_players WHERE league_id = ? AND n = ? AND gone IS NULL",
                          (lid, n)).fetchone()
            if p is None or row["status"] not in ("open", "running"):
                raise _refused(409, "That player can't be taken out.")
            if p["account_id"] == account_id:
                raise _refused(409, "To go yourself, leave the league.")
            if row["status"] == "open":
                c.execute("UPDATE league_players SET gone = 'barred' WHERE league_id = ? AND n = ?", (lid, n))
                return []
            return _depart(c, row, n, "removed")
        await self._close(self._write(go))

    def start(self, account_id: str, lid: str, now: int, rand=random):
        def go(c):
            row = self._organiser(c, lid, account_id)
            if row["status"] != "open":
                raise _refused(409, "This league has already started.")
            players = [p["n"] for p in _players(c, lid)]
            if len(players) < MIN_PLAYERS:
                raise _refused(409, "Three or more players are needed to start.")
            slot, day = 0, None
            for r, pairs in enumerate(rounds_of(players, rand), 1):
                day = round_day(now, row["tz"], row["round_days"], r)
                for a, b in pairs:
                    c.execute("""INSERT INTO league_fixtures (league_id, slot, round, a, b, day, due)
                                 VALUES (?,?,?,?,?,?,?)""",
                              (lid, slot, r, a, b, day.isoformat(), day_end(day, row["tz"])))
                    slot += 1
            c.execute("""UPDATE leagues SET status = 'running', code = NULL, started = ?, last_day = ?, ends_at = ?,
                         updated = ? WHERE id = ?""",
                      (now, day.isoformat(), day_end(day + timedelta(days=GRACE_DAYS), row["tz"]), now, lid))
            c.execute("DELETE FROM league_invites WHERE league_id = ?", (lid,))
        self._write(go)

    async def cancel(self, account_id: str, lid: str):
        def go(c):
            self._organiser(c, lid, account_id)
            return _cancel(c, lid)
        await self._close(self._write(go))

    # ---------- arranging a time ----------
    def offer(self, account_id: str, lid: str, slot: int, times: list[int], now: int) -> str | None:
        """Up to three times for the other to pick from. An arranged time stands
        until another is accepted. Gives back the other's account, to tell."""
        times = sorted(set(times))
        if not 1 <= len(times) <= MOST_TIMES or not all(now < t <= now + FURTHEST_MS for t in times):
            raise _refused(400, "Suggest one to three times in the future.")

        def go(c):
            _, f, me = self._own_fixture(c, lid, account_id, slot)
            c.execute("UPDATE league_fixtures SET offer_by = ?, offers_json = ? WHERE league_id = ? AND slot = ?",
                      (me, json.dumps(times), lid, slot))
            return self._other(c, lid, f, me)
        return self._write(go)

    def accept(self, account_id: str, lid: str, slot: int, when: int, now: int) -> str | None:
        def go(c):
            _, f, me = self._own_fixture(c, lid, account_id, slot)
            if f["offer_by"] in (None, me) or when not in json.loads(f["offers_json"]) or when <= now:
                raise _refused(409, "That time is no longer on offer.")
            c.execute("""UPDATE league_fixtures SET agreed_at = ?, offer_by = NULL, offers_json = NULL
                         WHERE league_id = ? AND slot = ?""", (when, lid, slot))
            c.execute("DELETE FROM league_notes WHERE league_id = ? AND slot = ? AND kind = 'arranged' AND at > ?",
                      (lid, slot, now))  # the time it replaces never came
            _note(c, lid, slot, "arranged", at=when)
            return self._other(c, lid, f, me)
        return self._write(go)

    @staticmethod
    def _other(c, lid: str, f, me: int) -> str | None:
        n = f["b"] if f["a"] == me else f["a"]
        row = c.execute("SELECT account_id FROM league_players WHERE league_id = ? AND n = ?", (lid, n)).fetchone()
        return row and row["account_id"]

    # ---------- the organiser settles ----------
    async def settle(self, account_id: str, lid: str, slot: int, winner: int | None, now: int):
        def go(c):
            row = self._organiser(c, lid, account_id)
            f = _fixture(c, lid, slot)
            if row["status"] != "running" or f is None or not (f["how"] == "settled" or (
                    f["how"] is None and (f["held"] or f["stopped_json"] or now >= f["due"]))):
                raise _refused(409, "That match can't be settled.")
            if winner is not None and winner not in (f["a"], f["b"]):
                raise _refused(400, "That player isn't in this match.")
            mine = c.execute("SELECT n FROM league_players WHERE league_id = ? AND account_id = ?",
                             (lid, account_id)).fetchone()
            if winner is not None and mine and winner == mine["n"]:
                raise _refused(403, "You can't give yourself the win.")
            if mine and mine["n"] in (f["a"], f["b"]) \
                    and fixtures.live_rooms(c, KIND, lid).get(slot, (None, None))[1] in ("playing", "confirming"):
                raise _refused(409, "You are still playing this match.")  # (leaving the room ends it)
            full = json.loads(row["opts_json"])["legs"]
            legs = (None, None) if winner is None else (full, 0) if winner == f["a"] else (0, full)
            closed = fixtures.close(c, KIND, lid, slot)
            _decide(c, lid, slot, "settled", winner, legs)
            _finish_if_done(c, lid)
            return closed
        await self._close(self._write(go))

    # ---------- the room ----------
    async def play(self, account_id: str, lid: str, slot: int) -> str:
        """The room for the caller's match: the one going, or a new one. Call only
        from the event loop (nothing between the look and the opening awaits)."""
        with self.store.connect() as c:
            row, f, me = self._own_fixture(c, lid, account_id, slot)
            players = {p["n"]: p for p in _players(c, lid)}
            live = fixtures.live_rooms(c, KIND, lid).get(slot)
            if db.now_ms() >= row["ends_at"] and not (live and live[1] in ("playing", "confirming")):
                raise _refused(409, "The season is over.")  # (a match under way holds it open: see sweep)
        pair = [players[f["a"]], players[f["b"]]]
        if pair[1]["account_id"] == account_id:
            pair.reverse()
        if live:
            room_id = live[0]
            if live[1] == "lobby":
                await tournaments.Tournaments._mend_lobby(self, room_id, account_id,
                                                          {p["account_id"]: p for p in pair})
        else:
            for p in pair:
                if self.store.active_room_for(p["account_id"]) is not None:
                    raise _refused(409, "You are already in another active room." if p["account_id"] == account_id
                                   else "Your opponent is in another match.")
            if not self.room_tries.another(account_id):
                raise _refused(429, "Too many tries. Wait a minute.")
            opts = json.loads(row["opts_json"])
            room_opts = {"start": opts["start"], "out": opts["out"], "legs": opts["legs"], "sets": 1,
                         "first": "bull",  # who throws first: closest to the bull, as in a tournament match
                         **({"shotTimer": opts["shotTimer"]} if opts.get("shotTimer") else {})}
            seats = [{"seat": k, "controllerAccountId": p["account_id"], "displayName": p["name"], "isGuest": False,
                      "inputMode": "manual", "ready": False, "connected": False} for k, p in enumerate(pair)]
            room_id = fixtures.open_room(self.store, KIND, lid, slot, "x01", room_opts, seats, {"round": f["round"]})
        now = db.now_ms()
        window = f["agreed_at"] and f["agreed_at"] - THERE_BEFORE_MS  # there early is not yet there at the arranged time
        with self.store.connect() as c:
            _note(c, lid, slot, "there", me, at=now, since=window - 1 if window and window <= now else None)
        return room_id

    async def camera(self, account_id: str, lid: str, slot: int, say: str, now: int):
        """What a player's app says about the live view, in the fixture's room.
        The host cannot see the picture: it keeps what was said."""
        with self.store.connect() as c:
            _, f, me = self._own_fixture(c, lid, account_id, slot)
            live = fixtures.live_rooms(c, KIND, lid).get(slot)
        room = live and self.store.room(live[0])
        if not room or len(room["seats"]) != 2 \
                or account_id not in (s["controllerAccountId"] for s in room["seats"]):
            raise _refused(409, "That match has no room open.")
        room_id = room["id"]
        other, = {s["controllerAccountId"] for s in room["seats"]} - {account_id}
        throwing = self.hub._in_bull(room)  # both have said yes: nothing more to say until the match is on
        if throwing or say not in (LOBBY_SAYS if room["status"] == "lobby" else MATCH_SAYS if room["status"] == "playing" else ()):
            raise _refused(409, "That can't be said now.")
        mine_on = self.hub.camera_on(room_id, account_id)
        both_on = mine_on and self.hub.camera_on(room_id, other)

        def go(c):
            s = _state(c, room_id)
            start = stop = end = False
            if say in ("i_see_their_board", "ask_without", "agree_without", "picture_lost") and not both_on:
                raise _refused(409, "Both cameras have to be on.")
            if say == "i_see_their_board":
                if account_id not in s["sees"]:
                    s["sees"].append(account_id)
                start = len(s["sees"]) == 2
            elif say in ("take_back", "not_all_in_view"):
                s["sees"] = [a for a in s["sees"] if a != account_id]
                if say == "not_all_in_view":
                    _note(c, lid, slot, say, me, at=now)
            elif say == "no_picture":
                _note(c, lid, slot, say, me, at=now)
            elif say == "ask_without":
                s["asked"] = account_id
            elif say in ("agree_without", "refuse_without"):
                if s["asked"] != other:
                    raise _refused(409, "Nobody has asked to play without the live view.")
                s["asked"] = None
                if say == "agree_without":
                    s["without"] = start = True
            elif say == "picture_lost":
                if not s["without"] and s["lostAt"] is None:
                    if s["lostBy"] != account_id:
                        s["lostBy"], s["lostFor"] = account_id, 0
                    s["lostAt"], s["playOn"] = now - s["lostFor"], []
                    _note(c, lid, slot, "no_picture", me, at=now)
            elif say == "picture_back":
                if s["lostBy"] not in (None, account_id):
                    raise _refused(409, "Only the player who lost the picture can say that it is back.")
                s["lostAt"], s["lostBy"], s["lostFor"], s["playOn"] = None, None, 0, []
            else:  # play_on, stop, end_for_camera: only once the two minutes are up
                off = s["off"].get(other)
                off_long = (off is not None and now >= off + VIEW_WAIT_MS and not self.hub.camera_on(room_id, other)
                            and mine_on)
                lost_long = s["lostAt"] is not None and now >= s["lostAt"] + VIEW_WAIT_MS
                if s["without"] or not (off_long if say == "end_for_camera" else
                                        lost_long if say == "stop" else off_long or lost_long):
                    raise _refused(409, "That can't be said now.")
                if say == "end_for_camera":
                    s["endedBy"], end = "camera", True
                elif say == "stop":
                    s["endedBy"], s["stoppedBy"], stop = "stopped", account_id, True
                else:
                    s["playOn"] = list(dict.fromkeys(s["playOn"] + [account_id]))
                    if off_long or len(s["playOn"]) == 2:
                        s["without"], s["off"], s["lostAt"], s["playOn"] = True, {}, None, []
            _keep_state(c, room_id, s)
            if stop:
                self._stop(c, lid, slot, room, me, False, now)
            return start, stop, end

        start, stop, end = self._write(go)
        if stop:
            await self.hub.close_room(room_id)
        elif end:
            await self.hub.end_as_left(self.store.room(room_id), other)
        elif start and self.hub.connected(room_id, account_id) and self.hub.connected(room_id, other):
            await self.hub.start_room(room["hostId"], room_id)
        else:
            await self.hub.share_room(self.store.room(room_id))
        return room_id

    def _stop(self, c, lid: str, slot: int, room: dict, by: int | None, no_answer: bool, now: int):
        """A match stopped because one would not play on without the live view:
        no winner, nothing counted against anyone, the score and who noted."""
        f = _fixture(c, lid, slot)
        numbers = {p["account_id"]: p["n"] for p in _players(c, lid)}
        seated = [numbers.get(s["controllerAccountId"]) for s in room["seats"]]
        scored = fixtures.score(room)
        legs = scored and scored["legs"]
        legs = None if legs is None else [legs[seated.index(f["a"])], legs[seated.index(f["b"])]]
        fixtures.close(c, KIND, lid, slot)
        c.execute("UPDATE league_fixtures SET stopped_json = ? WHERE league_id = ? AND slot = ?",
                  (json.dumps({"legs": legs, "by": by, "noAnswer": no_answer, "at": now}), lid, slot))
        _note(c, lid, slot, "stopped", by, legs, at=now)

    async def sweep(self, now: int | None = None):
        """Ends seasons that are GRACE_DAYS past their last day, and stops a match
        whose players were asked about a lost picture and did not both answer.
        Safe to repeat and after a restart."""
        now = db.now_ms() if now is None else now
        with self.store.connect() as c:
            due = [r["id"] for r in c.execute("SELECT id FROM leagues WHERE status = 'running' AND ends_at <= ?", (now,))]
            asked = c.execute(f"""SELECT f.ref, f.slot, m.id FROM room_fixtures f
                                  JOIN online_matches m ON m.id = f.room_id JOIN league_rooms r ON r.room_id = m.id
                                  WHERE f.kind = ? AND m.status = 'playing'""", (KIND,)).fetchall()
        for lid in due:
            def go(c):
                busy = c.execute(f"""SELECT 1 FROM room_fixtures f JOIN online_matches m ON m.id = f.room_id
                                     WHERE f.kind = ? AND f.ref = ? AND m.status IN ('playing','confirming')
                                     AND m.updated > ?""", (KIND, lid, now - LIVE_MATCH_MS)).fetchone()
                return [] if busy else _finish(c, lid)
            try:
                await self._close(self._write(go))
            except Exception:
                log.exception("league %s did not end", lid)
        for r in asked:
            try:
                room = self.store.room(r["id"])

                def go(c):
                    s = _state(c, r["id"])
                    if s["without"] or s["lostAt"] is None or now < s["lostAt"] + 2 * VIEW_WAIT_MS:
                        return False
                    silent = [x["controllerAccountId"] for x in room["seats"] if x["controllerAccountId"] not in s["playOn"]]
                    numbers = {p["account_id"]: p["n"] for p in _players(c, r["ref"])}
                    s["endedBy"], s["noAnswer"] = "stopped", True
                    s["stoppedBy"] = silent[0] if len(silent) == 1 else None
                    _keep_state(c, r["id"], s)
                    self._stop(c, r["ref"], r["slot"], room, numbers.get(silent[0]) if len(silent) == 1 else None, True, now)
                    return True
                if self._write(go):
                    await self.hub.close_room(r["id"])
            except Exception:
                log.exception("league %s: match %d was not stopped", r["ref"], r["slot"])

    # ---------- what members see ----------
    def view(self, account_id: str, lid: str, now: int, brief=False) -> dict:
        """The league as this member may see it. brief: of the matches only their own, without notes
        (the list of up to 30 leagues, asked for every few seconds on the event loop)."""
        with self.store.connect() as c:
            row, me = self._member(c, lid, account_id)
            players = _players(c, lid)
            matches = _fixtures(c, lid)
            rooms = fixtures.live_rooms(c, KIND, lid)
            notes = {}
            for x in () if brief else c.execute("SELECT * FROM league_notes WHERE league_id = ? ORDER BY id", (lid,)):
                notes.setdefault(x["slot"], []).append(x)
        organiser = row["organiser_id"] == account_id
        running = row["status"] == "running"
        mine = me["n"] if me else None
        accounts = {p["n"]: p["account_id"] for p in players}
        out = []
        for f in matches:
            own = mine in (f["a"], f["b"])
            if brief and not own:
                continue
            room = rooms.get(f["slot"])
            open_ = running and f["how"] is None
            stopped = json.loads(f["stopped_json"]) if f["stopped_json"] else None
            to_settle = open_ and bool(f["held"] or stopped or now >= f["due"])
            offers = [t for t in json.loads(f["offers_json"] or "[]") if t > now]
            other = f["b"] if f["a"] == mine else f["a"]
            item = {
                "slot": f["slot"], "round": f["round"], "a": f["a"], "b": f["b"], "mine": own,
                "day": f["day"], "due": f["due"], "how": f["how"], "held": f["held"], "stopped": stopped,
                "winner": f["winner"], "legs": None if f["legs_a"] is None else [f["legs_a"], f["legs_b"]],
                "withoutView": bool(f["no_view"]), "overdue": open_ and now >= f["due"], "toSettle": to_settle,
                "canSettle": organiser and (to_settle or (running and f["how"] == "settled")),
                "canPlay": open_ and own and not f["held"],
                "agreedAt": f["agreed_at"] if open_ and own else None,  # when others can play is their own business
                "offer": {"by": f["offer_by"], "times": offers} if open_ and own and offers else None,
                "room": room and {"status": room[1], **({"id": room[0],
                                  "otherThere": self.hub.connected(room[0], accounts[other])} if own else {})},
            }
            if (own or organiser) and not brief:
                item["notes"] = self._notes(notes.get(f["slot"], []), f, now)
            out.append(item)
        listed = [p["n"] for p in players if not p["struck"]]
        counted = [(f["a"], f["b"], f["winner"], f["legs_a"], f["legs_b"])
                   for f in matches if f["winner"] is not None and f["how"] != "void"]
        standings = table(listed, counted) if row["status"] != "open" else []
        winners = []
        if row["status"] == "finished" and row["reason"] is None:
            gone = {p["n"] for p in players if p["gone"]}  # their matches count, but they can't win a season they left
            still = [x for x in standings if x["n"] not in gone and x["points"] > 0]
            winners = [x["n"] for x in still if x["place"] == still[0]["place"]]
        names = [{"id": p["n"], "name": p["name"], "deleted": p["account_id"] is None, "gone": p["gone"],
                  "struck": bool(p["struck"])} for p in players]
        preview = None
        if row["status"] == "open" and len(players) >= MIN_PLAYERS:
            rounds = round_count(len(players))
            first = round_day(now, row["tz"], row["round_days"], 1)
            last = round_day(now, row["tz"], row["round_days"], rounds)
            preview = {"rounds": rounds, "firstDay": first.isoformat(), "firstDue": day_end(first, row["tz"]),
                       "lastDay": last.isoformat(), "lastDue": day_end(last, row["tz"])}
        return {
            "id": row["id"], "name": row["name"], "status": row["status"], "reason": row["reason"],
            "code": row["code"] if row["status"] == "open" and organiser else None,
            "organiser": organiser,
            "organiserN": next((p["n"] for p in players if p["account_id"] == row["organiser_id"]), None),
            "me": mine, "opts": json.loads(row["opts_json"]), "maxPlayers": row["max_players"],
            "roundDays": row["round_days"], "timeZone": row["tz"], "startedAt": row["started"],
            "lastDay": row["last_day"], "endsAt": row["ends_at"], "now": now, "players": names, "preview": preview,
            "rounds": max((f["round"] for f in matches), default=0), "matches": out, "table": standings,
            "winners": winners,
        }

    @staticmethod
    def _notes(notes: list, f, now: int) -> list[dict]:
        """The last few things known of a fixture. An arranged time shows once it
        has passed, with who went to the room around it."""
        there = [(x["n"], x["at"]) for x in notes if x["kind"] == "there"]
        out = []
        for x in notes:
            if x["kind"] == "there" or (x["kind"] == "arranged" and x["at"] > now):
                continue
            note = {"at": x["at"], "kind": x["kind"], "n": x["n"],
                    "legs": json.loads(x["legs_json"]) if x["legs_json"] else None}
            if x["kind"] == "arranged":
                note["there"] = [n for n in (f["a"], f["b"]) if any(
                    who == n and x["at"] - THERE_BEFORE_MS <= at <= x["at"] + THERE_AFTER_MS for who, at in there)]
            out.append(note)
        return sorted(out, key=lambda n: n["at"])[-NOTES_SHOWN:]

    def mine(self, account_id: str, now: int) -> dict:
        """This account's leagues (those going first) and the invitations waiting for it."""
        with self.store.connect() as c:
            ids = [r["id"] for r in c.execute("""
                SELECT id FROM leagues WHERE organiser_id = ?
                    OR id IN (SELECT league_id FROM league_players WHERE account_id = ? AND gone IS NULL)
                ORDER BY status IN ('finished','cancelled'), created DESC LIMIT 30""", (account_id, account_id))]
            invites = c.execute("""SELECT l.*, a.nickname AS from_name,
                                     (SELECT COUNT(*) FROM league_players p WHERE p.league_id = l.id AND p.gone IS NULL) AS players
                                   FROM league_invites i JOIN leagues l ON l.id = i.league_id
                                   LEFT JOIN accounts a ON a.id = l.organiser_id
                                   WHERE i.account_id = ? AND l.status = 'open' ORDER BY i.created DESC LIMIT 30""",
                                (account_id,)).fetchall()
        return {"leagues": [self.view(account_id, lid, now, brief=True) for lid in ids],
                "invites": [{"id": r["id"], "name": r["name"], "from": r["from_name"], "players": r["players"],
                             "maxPlayers": r["max_players"], "opts": json.loads(r["opts_json"]),
                             "roundDays": r["round_days"]} for r in invites]}


# ---------- the HTTP API ----------
Slot = Annotated[int, Path(ge=0, le=9999)]  # a match of the league, in the address


class Create(BaseModel):
    name: str
    start: StrictInt = 501
    out: str = "double"
    legs: StrictInt = 3
    shotTimer: StrictInt = 0
    maxPlayers: StrictInt = 8
    roundDays: StrictInt = 14
    timeZone: str
    playing: StrictBool = True


class Join(BaseModel):
    code: str


class Invite(BaseModel):
    accountId: str


class Player(BaseModel):
    n: StrictInt = Field(ge=1, le=9999)


class Times(BaseModel):
    times: list[StrictInt]


class Time(BaseModel):
    time: StrictInt


class Settle(BaseModel):
    winner: StrictInt | None


class Say(BaseModel):
    say: str


def router(store, hub, signed_in, create_tries, join_tries, look_tries, act_tries, admin_only: bool,
           flags, room_tries):
    """The routes, and the Leagues they work on (for the host's sweep)."""
    routes = APIRouter(prefix="/api/leagues")
    leagues = Leagues(store, hub, room_tries)  # (room_tries: as for tournaments)

    def must_be_on(who: dict, ref: str | None = None, code: str | None = None):
        """Refused while the feature is off (features.py), except in one an admin organises."""
        if flags.on("onlineLeagues", who):
            return
        with store.connect() as c:
            row = c.execute("SELECT organiser_id FROM leagues WHERE id = ? OR code = ?",
                            (ref, hoststore.clean_code(code or "") or None)).fetchone()
        if not flags.on("onlineLeagues", owner=row and row["organiser_id"]):
            raise _refused(403, "Online leagues aren't open yet.")

    def may_create(who: dict):
        if admin_only and not who.get("admin"):
            raise _refused(403, "Only invited players can make rooms for now. You can still join one with its code.")

    async def answer(request: Request, tries, fn, code=None):
        """Runs fn(account) on the event loop (see play) and turns a refusal into its status."""
        who = signed_in(request)
        try:
            if not tries.another(who["id"]):
                raise _refused(429, "Too many tries. Wait a minute.")
            must_be_on(who, request.path_params.get("lid"), code)
            result = fn(who)
            if hasattr(result, "__await__"):
                result = await result
        except tournaments.Refused as e:
            raise HTTPException(e.status, str(e))
        return result

    def seen(who: dict, lid: str) -> dict:
        try:
            return {"league": leagues.view(who["id"], lid, db.now_ms())}
        except tournaments.Refused:  # no longer a member
            return {"league": None}

    async def acted(request: Request, lid: str, fn, tries=None):
        """Does fn(account), tells the others that the league changed, and answers
        with the league as it now is (null if the caller is no longer in it)."""
        async def go(who):
            leagues.view(who["id"], lid, db.now_ms())  # members only
            others = leagues.accounts_of(lid, who["id"])
            done = fn(who)
            if hasattr(done, "__await__"):
                await done
            await leagues.tell(lid, "changed", others)
            return seen(who, lid)
        return await answer(request, tries or act_tries, go)

    @routes.get("")
    async def listed(request: Request):
        return await answer(request, look_tries, lambda who: leagues.mine(who["id"], db.now_ms()))

    @routes.post("")
    async def create(request: Request, body: Create):
        def go(who):
            may_create(who)
            if body.start not in (301, 501, 701) or body.out not in ("straight", "double") \
                    or not 1 <= body.legs <= 11 or body.shotTimer not in (0, 20, 30, 45, 60):
                raise _refused(400, "Those game options aren't possible.")
            opts = {"start": body.start, "out": body.out, "legs": body.legs, "shotTimer": body.shotTimer}
            return seen(who, leagues.create(who, body.name, opts, body.maxPlayers, body.roundDays, body.timeZone,
                                            body.playing, db.now_ms()))
        return await answer(request, create_tries, go)

    @routes.post("/join")
    async def join(request: Request, body: Join):
        async def go(who):
            lid = leagues.join(who, body.code)
            await leagues.tell(lid, "changed", leagues.accounts_of(lid, who["id"]))
            return seen(who, lid)
        return await answer(request, join_tries, go, body.code)

    @routes.get("/{lid}")
    async def read(request: Request, lid: str):
        return await answer(request, look_tries, lambda who: {"league": leagues.view(who["id"], lid, db.now_ms())})

    @routes.post("/{lid}/register")
    async def register(request: Request, lid: str):
        return await acted(request, lid, lambda who: leagues.register(who, lid))

    @routes.post("/{lid}/invite")
    async def invite(request: Request, lid: str, body: Invite):
        async def go(who):
            if leagues.invite(who, lid, body.accountId, db.now_ms()):
                await leagues.tell(lid, "invite", [body.accountId])
            return {"ok": True}
        return await answer(request, act_tries, go)

    @routes.post("/{lid}/accept")
    async def accept_invite(request: Request, lid: str):
        async def go(who):
            leagues.answer_invite(who, lid, True)
            await leagues.tell(lid, "changed", leagues.accounts_of(lid, who["id"]))
            return seen(who, lid)
        return await answer(request, join_tries, go)

    @routes.post("/{lid}/decline")
    async def decline_invite(request: Request, lid: str):
        def go(who):
            leagues.answer_invite(who, lid, False)
            return {"ok": True}
        return await answer(request, act_tries, go)

    @routes.post("/{lid}/leave")
    async def leave(request: Request, lid: str):
        return await acted(request, lid, lambda who: leagues.leave(who["id"], lid))

    @routes.post("/{lid}/remove")
    async def remove(request: Request, lid: str, body: Player):
        return await acted(request, lid, lambda who: leagues.remove(who["id"], lid, body.n))

    @routes.post("/{lid}/start")
    async def start(request: Request, lid: str):
        return await acted(request, lid, lambda who: leagues.start(who["id"], lid, db.now_ms()))

    @routes.post("/{lid}/cancel")
    async def cancel(request: Request, lid: str):
        return await acted(request, lid, lambda who: leagues.cancel(who["id"], lid))

    @routes.post("/{lid}/again")
    async def again(request: Request, lid: str):
        async def go(who):
            may_create(who)
            new, asked = leagues.again(who, lid, db.now_ms())
            await leagues.tell(new, "invite", asked)
            return seen(who, new)
        return await answer(request, create_tries, go)

    @routes.post("/{lid}/matches/{slot}/suggest")
    async def suggest(request: Request, lid: str, slot: Slot, body: Times):
        async def go(who):
            other = leagues.offer(who["id"], lid, slot, body.times, db.now_ms())
            await leagues.tell(lid, "suggested", [other], slot=slot)
            return seen(who, lid)
        return await answer(request, act_tries, go)

    @routes.post("/{lid}/matches/{slot}/accept")
    async def accept_time(request: Request, lid: str, slot: Slot, body: Time):
        async def go(who):
            other = leagues.accept(who["id"], lid, slot, body.time, db.now_ms())
            await leagues.tell(lid, "arranged", [other], slot=slot, time=body.time)
            return seen(who, lid)
        return await answer(request, act_tries, go)

    @routes.post("/{lid}/matches/{slot}/settle")
    async def settle(request: Request, lid: str, slot: Slot, body: Settle):
        return await acted(request, lid, lambda who: leagues.settle(who["id"], lid, slot, body.winner, db.now_ms()))

    @routes.post("/{lid}/matches/{slot}/play")
    async def play(request: Request, lid: str, slot: Slot):
        async def go(who):
            room_id = await leagues.play(who["id"], lid, slot)
            room = hub.store.room(room_id)
            others = [s["controllerAccountId"] for s in room["seats"] if s["controllerAccountId"] != who["id"]]
            await leagues.tell(lid, "here", others, slot=slot, roomId=room_id)
            return {"roomId": room_id}
        return await answer(request, act_tries, go)

    @routes.post("/{lid}/matches/{slot}/camera")
    async def camera(request: Request, lid: str, slot: Slot, body: Say):
        async def go(who):
            return {"roomId": await leagues.camera(who["id"], lid, slot, body.say, db.now_ms())}
        return await answer(request, act_tries, go)

    return routes, leagues
