# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only

"""Online tournaments: a knockout shared by several boards, started by its
organiser or at a set time. The host owns the bracket; it is kept in host.db in
the shape of web/tournament.js's record, so the app draws it the same way. Its
entrants are numbers within the tournament: no account id leaves the host.

A match is played in an online room linked to its place in the bracket
(fixtures.py). Its result moves on inside the transaction that ends the room. A
room that ends without one leaves the match to be played again, or for the
organiser to award. (The app's own tournaments, on one device, are
web/tournament.js and the account's database, not this.)"""
import json
import logging
import random
import secrets

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field, StrictBool, StrictInt

from . import db, fixtures, hoststore

log = logging.getLogger("tournaments")

SCHEMA = """
CREATE TABLE IF NOT EXISTS online_tournaments (
  id               TEXT PRIMARY KEY,   -- 16-hex
  code             TEXT UNIQUE,        -- 6-char join code (NULL once over)
  name             TEXT NOT NULL,
  organiser_id     TEXT REFERENCES accounts(id) ON DELETE SET NULL,
  status           TEXT NOT NULL,      -- 'open' | 'running' | 'finished' | 'cancelled'
  reason           TEXT,               -- why cancelled: 'organiser' | 'too_few'
  opts_json        TEXT NOT NULL,      -- {start, out, legs, finalLegs, shotTimer}
  max_players      INTEGER NOT NULL,
  starts_at        INTEGER,            -- UTC ms; NULL: the organiser starts it
  checkin_opens_at INTEGER,
  bracket_json     TEXT,               -- {rounds, slots}, as web/tournament.js
  winner           INTEGER,            -- entrant n
  created          INTEGER NOT NULL,
  updated          INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS online_tournaments_status ON online_tournaments(status, starts_at);
CREATE INDEX IF NOT EXISTS online_tournaments_organiser ON online_tournaments(organiser_id);
CREATE TABLE IF NOT EXISTS tournament_entrants (
  tournament_id TEXT NOT NULL REFERENCES online_tournaments(id) ON DELETE CASCADE,
  n             INTEGER NOT NULL,
  account_id    TEXT REFERENCES accounts(id) ON DELETE SET NULL,   -- NULL: the account was deleted
  name          TEXT NOT NULL,
  checked_in    INTEGER,
  gone          TEXT,   -- 'left' | 'removed' before the start; the row stays, so that its number is never another's.
                        -- 'withdrawn' once it is under way: still a member, whose opponents go through
  PRIMARY KEY (tournament_id, n),
  UNIQUE (tournament_id, account_id)
);
CREATE INDEX IF NOT EXISTS tournament_entrants_account ON tournament_entrants(account_id);
"""
KIND = "tournament"
MIN_PLAYERS, MAX_PLAYERS = 2, 16
CHECKIN_MS = 15 * 60 * 1000
FURTHEST_MS = 366 * 24 * 3600 * 1000
MOST_ORGANISED = 10  # tournaments one account may have open or running at once
SWEEP_SECONDS = 5
ROOMS_A_SWEEP = 16  # opened at most, so that many starting at once don't hold everyone else up: the rest next time


class Refused(Exception):
    def __init__(self, status: int, why: str):
        super().__init__(why)
        self.status = status


# ---------- the bracket (web/tournament.js, with entrant numbers for ids) ----------
def draw(ids: list[int], legs: int, final_legs: int, rand=random) -> dict:
    """Shuffled into bracket positions, byes for the seeds past the count."""
    ids = list(ids)
    rand.shuffle(ids)
    size, order = 2, [1]
    while size < len(ids):
        size *= 2
    while len(order) < size:
        order = [x for s in order for x in (s, len(order) * 2 + 1 - s)]
    at = [ids[seed - 1] if seed <= len(ids) else "bye" for seed in order]
    slots, r, count = [], 0, size // 2
    while count >= 1:
        for j in range(count):
            slots.append({"round": r, "a": None if r else at[2 * j], "b": None if r else at[2 * j + 1],
                          "match": None, "winner": None, "legs": None, "how": None})
        r, count = r + 1, count // 2
    bracket = {"rounds": [{"legs": final_legs if k == r - 1 else legs} for k in range(r)], "slots": slots}
    for i, s in enumerate(slots):
        if "bye" in (s["a"], s["b"]):
            decide(bracket, i, s["b"] if s["a"] == "bye" else s["a"], "bye")
    return bracket


def decide(bracket: dict, i: int, winner: int, how: str):
    """Decides slot i and moves the winner into the next round."""
    slots = bracket["slots"]
    s = slots[i]
    s.update(winner=winner, how=how)
    start = next(k for k, x in enumerate(slots) if x["round"] == s["round"])
    nxt = next((k for k, x in enumerate(slots) if x["round"] == s["round"] + 1), None)
    if nxt is not None:
        j = i - start
        slots[nxt + j // 2]["b" if j % 2 else "a"] = winner


def ready_slots(bracket: dict) -> list[int]:
    return [i for i, s in enumerate(bracket["slots"])
            if s["winner"] is None and s["a"] not in (None, "bye") and s["b"] not in (None, "bye")]


# ---------- storage, on a connection in the caller's transaction ----------
IN_IT = "(gone IS NULL OR gone = 'withdrawn')"


def _row(c, tid: str):
    return c.execute("SELECT * FROM online_tournaments WHERE id = ?", (tid,)).fetchone()


def _entrants(c, tid: str) -> list:
    return c.execute(f"SELECT * FROM tournament_entrants WHERE tournament_id = ? AND {IN_IT} ORDER BY n",
                     (tid,)).fetchall()


def _entrants_running(c) -> dict:
    """{tournament id: {n: entrant}} for every tournament under way."""
    out = {}
    for e in c.execute("""SELECT e.* FROM online_tournaments t JOIN tournament_entrants e ON e.tournament_id = t.id
                          WHERE t.status = 'running'"""):
        out.setdefault(e["tournament_id"], {})[e["n"]] = e
    return out


def _save_bracket(c, tid: str, bracket: dict):
    """Saves it, first letting through whoever is drawn against someone who withdrew or a deleted account."""
    gone = {e["n"] for e in _entrants(c, tid) if e["account_id"] is None or e["gone"]}
    while True:
        for i in ready_slots(bracket):
            s = bracket["slots"][i]
            if s["a"] in gone or s["b"] in gone:
                decide(bracket, i, s["b"] if s["a"] in gone else s["a"], "forfeit")
                break
        else:
            break
    winner = bracket["slots"][-1]["winner"]
    c.execute("""UPDATE online_tournaments SET bracket_json = ?, winner = ?, updated = ?,
                 status = CASE WHEN ? IS NULL THEN status ELSE 'finished' END,
                 code = CASE WHEN ? IS NULL THEN code ELSE NULL END WHERE id = ?""",
              (json.dumps(bracket, separators=(",", ":")), winner, db.now_ms(), winner, winner, tid))


def _room_ended(c, tid: str, slot: int, room: dict):
    """A linked room has ended (fixtures.ended): take its winner into the bracket, once."""
    row = _row(c, tid)
    seat = room["winnerSeat"]
    if row is None or row["status"] != "running" or seat is None or room["status"] not in ("finished", "abandoned"):
        return  # nothing to take, or no one to give it to: the match is played again
    bracket = json.loads(row["bracket_json"])
    s = bracket["slots"][slot]
    account = {e["account_id"]: e["n"] for e in _entrants(c, tid) if e["account_id"]}
    players = {account.get(x.get("controllerAccountId")) for x in room["seats"]}
    if s["winner"] is not None or len(room["seats"]) != 2 or players != {s["a"], s["b"]}:
        return
    winner = account[room["seats"][seat]["controllerAccountId"]]
    decide(bracket, slot, winner, "played" if room["status"] == "finished" else "forfeit")
    _save_bracket(c, tid, bracket)


fixtures.HANDLERS[KIND] = _room_ended


def _close_match_of(c, tid: str, bracket: dict, n: int, by: str) -> list[str]:
    """Entrant n is going: ends the room of the match they were to play, if it has one."""
    closed = []
    for i in ready_slots(bracket):
        s = bracket["slots"][i]
        if n in (s["a"], s["b"]):
            other = s["b"] if s["a"] == n else s["a"]
            name = next(e["name"] for e in _entrants(c, tid) if e["n"] == other)
            closed += fixtures.close(c, KIND, tid, i, {"by": by, "winner": name})
    return closed


def account_gone(c, account_id: str) -> list[str]:
    """An account is about to be deleted. It leaves tournaments not yet started;
    in one under way its opponents go through; its name goes. What it organised
    passes to another entrant, or is cancelled. Gives back the rooms closed."""
    closed = []
    organised = c.execute("SELECT id, status FROM online_tournaments WHERE organiser_id = ?", (account_id,)).fetchall()
    for t in organised:
        heir = c.execute("""SELECT account_id FROM tournament_entrants WHERE tournament_id = ?
                            AND account_id IS NOT NULL AND account_id != ? AND gone IS NULL ORDER BY n LIMIT 1""",
                         (t["id"], account_id)).fetchone()
        if heir:
            c.execute("UPDATE online_tournaments SET organiser_id = ? WHERE id = ?", (heir["account_id"], t["id"]))
        elif t["status"] in ("open", "running"):
            closed += _cancel(c, t["id"], "organiser")
    mine = c.execute("""SELECT t.id, t.status, e.n, e.gone FROM tournament_entrants e
                        JOIN online_tournaments t ON t.id = e.tournament_id WHERE e.account_id = ?""",
                     (account_id,)).fetchall()
    for t in mine:
        if t["status"] == "open" or t["gone"] in ("left", "removed"):
            c.execute("""UPDATE tournament_entrants SET account_id = NULL, name = 'Deleted player',
                         gone = COALESCE(gone, 'left') WHERE tournament_id = ? AND n = ?""", (t["id"], t["n"]))
            continue
        row = _row(c, t["id"])
        if row["status"] == "running":
            bracket = json.loads(row["bracket_json"])
            closed += _close_match_of(c, t["id"], bracket, t["n"], "gone")
        c.execute("""UPDATE tournament_entrants SET account_id = NULL, name = 'Deleted player'
                     WHERE tournament_id = ? AND n = ?""", (t["id"], t["n"]))
        if row["status"] == "running":
            _save_bracket(c, t["id"], bracket)
    return closed


def _cancel(c, tid: str, reason: str) -> list[str]:
    closed = fixtures.close(c, KIND, tid, why={"by": "cancel"})
    c.execute("""UPDATE online_tournaments SET status = 'cancelled', reason = ?, code = NULL, updated = ?
                 WHERE id = ? AND status IN ('open','running')""", (reason, db.now_ms(), tid))
    return closed


def _start(c, row, now: int, rand=random) -> bool:
    """Draws an open tournament. A scheduled one draws only those checked in (a
    no-show's place is a bye or nothing). False, and cancelled, with too few."""
    ids = [e["n"] for e in _entrants(c, row["id"]) if e["account_id"] and (row["starts_at"] is None or e["checked_in"])]
    if len(ids) < MIN_PLAYERS:
        _cancel(c, row["id"], "too_few")
        return False
    opts = json.loads(row["opts_json"])
    c.execute("UPDATE online_tournaments SET status = 'running' WHERE id = ?", (row["id"],))
    _save_bracket(c, row["id"], draw(ids, opts["legs"], opts["finalLegs"], rand))
    return True


# ---------- what the routes and the sweep do ----------
class Tournaments:
    def __init__(self, store, hub, flags, room_tries):
        self.store, self.hub, self.flags, self.room_tries = store, hub, flags, room_tries
        self.told = {}  # (tid, slot, account, room) -> the screens already sent "your match is ready"

    def _write(self, fn):
        """fn(c) with the database locked from the first read, so that two writers take turns."""
        with self.store.connect() as c:
            c.execute("BEGIN IMMEDIATE")
            return fn(c)

    def _member(self, c, tid: str, account_id: str):
        """The tournament and this account's entry (or None), for its members only."""
        row = _row(c, tid)
        me = row and c.execute(f"""SELECT * FROM tournament_entrants WHERE tournament_id = ? AND account_id = ?
                                   AND {IN_IT}""", (tid, account_id)).fetchone()
        if row is None or (me is None and row["organiser_id"] != account_id):
            raise Refused(404, "No such tournament.")
        return row, me

    def _organiser(self, c, tid: str, account_id: str):
        row, _ = self._member(c, tid, account_id)
        if row["organiser_id"] != account_id:
            raise Refused(403, "Only the organiser can do that.")
        return row

    def _enter(self, c, row, account: dict, now: int):
        was = c.execute("SELECT * FROM tournament_entrants WHERE tournament_id = ? AND account_id = ?",
                        (row["id"], account["id"])).fetchone()
        if was and was["gone"] is None:
            return
        if was and was["gone"] == "removed":
            raise Refused(403, "The organiser has taken you out of this tournament.")
        if row["status"] != "open" or (row["starts_at"] is not None and now >= row["starts_at"]):
            raise Refused(409, "This tournament has already started.")
        entrants = _entrants(c, row["id"])
        if len(entrants) >= row["max_players"]:
            raise Refused(409, "This tournament is full.")
        taken = {e["name"].casefold() for e in entrants}
        name, k = account["nickname"], 2
        while name.casefold() in taken:
            name, k = f"{account['nickname'][:hoststore.NICKNAME_MAX - 3]} {k}", k + 1
        if was:  # back again, with the number they had
            c.execute("""UPDATE tournament_entrants SET gone = NULL, checked_in = NULL, name = ?
                         WHERE tournament_id = ? AND n = ?""", (name, row["id"], was["n"]))
            return
        n = c.execute("SELECT COALESCE(MAX(n), 0) + 1 FROM tournament_entrants WHERE tournament_id = ?",
                      (row["id"],)).fetchone()[0]
        c.execute("INSERT INTO tournament_entrants (tournament_id, n, account_id, name) VALUES (?,?,?,?)",
                  (row["id"], n, account["id"], name))

    def create(self, account: dict, name: str, opts: dict, max_players: int, starts_at: int | None,
               playing: bool, now: int) -> str:
        name = " ".join(name.split())[:40]
        if not name:
            raise Refused(400, "Give the tournament a name.")
        if not MIN_PLAYERS <= max_players <= MAX_PLAYERS:
            raise Refused(400, "That number of players isn't possible.")
        if starts_at is not None and not now < starts_at <= now + FURTHEST_MS:
            raise Refused(400, "The start time has to be in the future.")
        tid = secrets.token_hex(8)

        def make(c):
            going = c.execute("""SELECT COUNT(*) FROM online_tournaments
                                 WHERE organiser_id = ? AND status IN ('open','running')""", (account["id"],)).fetchone()[0]
            if going >= MOST_ORGANISED:
                raise Refused(409, "You have too many tournaments open.")
            while True:
                code = "".join(secrets.choice(hoststore.CODE_LETTERS) for _ in range(6))
                if not c.execute("SELECT 1 FROM online_tournaments WHERE code = ?", (code,)).fetchone():
                    break
            c.execute("""INSERT INTO online_tournaments (id, code, name, organiser_id, status, opts_json, max_players,
                         starts_at, checkin_opens_at, created, updated) VALUES (?,?,?,?,'open',?,?,?,?,?,?)""",
                      (tid, code, name, account["id"], json.dumps(opts), max_players, starts_at,
                       None if starts_at is None else starts_at - CHECKIN_MS, now, now))
            if playing:
                self._enter(c, _row(c, tid), account, now)
            return tid
        return self._write(make)

    def join(self, account: dict, code: str, now: int) -> str:
        code = hoststore.clean_code(code)

        def go(c):
            row = code and c.execute("SELECT * FROM online_tournaments WHERE code = ?", (code,)).fetchone()
            if not row:
                raise Refused(404, "No tournament has that code.")
            self._enter(c, row, account, now)
            return row["id"]
        return self._write(go)

    def register(self, account: dict, tid: str, now: int):
        """A member (the organiser, having left) takes a place again. Others come by the code."""
        def go(c):
            row, _ = self._member(c, tid, account["id"])
            self._enter(c, row, account, now)
        self._write(go)

    def leave(self, account_id: str, tid: str):
        def go(c):
            row, me = self._member(c, tid, account_id)
            if row["status"] != "open":
                raise Refused(409, "This tournament has already started.")
            if me:
                c.execute("UPDATE tournament_entrants SET gone = 'left' WHERE tournament_id = ? AND n = ?", (tid, me["n"]))
        self._write(go)

    async def withdraw(self, account_id: str, tid: str):
        """Out of a tournament under way: whoever they were to play, now or later, goes through."""
        def go(c):
            row, me = self._member(c, tid, account_id)
            bracket = json.loads(row["bracket_json"] or "null")
            mine = [i for i, s in enumerate(bracket["slots"]) if s["winner"] is None and me and me["n"] in (s["a"], s["b"])] \
                if row["status"] == "running" and not (me and me["gone"]) else []
            if not mine:
                raise Refused(409, "You have no match left to play in this tournament.")
            # (a match under way has its own way out, which gives it to the other one and is counted)
            if any(fixtures.live_rooms(c, KIND, tid).get(i, ("", "lobby"))[1] != "lobby" for i in mine):
                raise Refused(409, "Finish your match or leave it first.")
            closed = _close_match_of(c, tid, bracket, me["n"], "withdrew")
            c.execute("UPDATE tournament_entrants SET gone = 'withdrawn' WHERE tournament_id = ? AND n = ?", (tid, me["n"]))
            _save_bracket(c, tid, bracket)
            return closed
        await self._close(self._write(go))

    def remove(self, account_id: str, tid: str, n: int):
        def go(c):
            if self._organiser(c, tid, account_id)["status"] != "open":
                raise Refused(409, "This tournament has already started.")
            c.execute("""UPDATE tournament_entrants SET gone = CASE WHEN account_id = ? THEN 'left' ELSE 'removed' END
                         WHERE tournament_id = ? AND n = ? AND gone IS NULL""", (account_id, tid, n))
        self._write(go)

    def check_in(self, account_id: str, tid: str, now: int):
        def go(c):
            row, me = self._member(c, tid, account_id)
            if not me:
                raise Refused(409, "Register before checking in.")
            if row["status"] != "open" or row["starts_at"] is None or not row["checkin_opens_at"] <= now < row["starts_at"]:
                raise Refused(409, "Check-in isn't open.")
            c.execute("UPDATE tournament_entrants SET checked_in = ? WHERE tournament_id = ? AND n = ?",
                      (now, tid, me["n"]))
        self._write(go)

    def start(self, account_id: str, tid: str, now: int):
        def go(c):
            row = self._organiser(c, tid, account_id)
            if row["status"] != "open":
                raise Refused(409, "This tournament has already started.")
            if row["starts_at"] is not None:
                raise Refused(409, "This tournament starts at its set time.")
            if len(_entrants(c, tid)) < MIN_PLAYERS:
                raise Refused(409, "Two or more players are needed to start.")
            _start(c, row, now)
        self._write(go)

    async def cancel(self, account_id: str, tid: str):
        def go(c):
            self._organiser(c, tid, account_id)
            return _cancel(c, tid, "organiser")
        await self._close(self._write(go))

    async def award(self, account_id: str, tid: str, slot: int, n: int):
        def go(c):
            row = self._organiser(c, tid, account_id)
            bracket = json.loads(row["bracket_json"] or "null")
            if row["status"] != "running" or slot not in ready_slots(bracket) \
                    or n not in (bracket["slots"][slot]["a"], bracket["slots"][slot]["b"]):
                raise Refused(409, "That match can't be awarded.")
            winner = next(e["name"] for e in _entrants(c, tid) if e["n"] == n)
            closed = fixtures.close(c, KIND, tid, slot, {"by": "award", "winner": winner})
            decide(bracket, slot, n, "forfeit")
            _save_bracket(c, tid, bracket)
            return closed
        await self._close(self._write(go))

    async def _close(self, room_ids):
        for room_id in room_ids:
            await self.hub.close_room(room_id)

    def _open_match(self, row, slot: int, first: str | None = None) -> str:
        """A room for a ready match, hosted by `first` (or the bracket's upper
        player). Call only from the event loop: nothing here awaits, so two
        calls can't both find the match without a room."""
        with self.store.connect() as c:
            entrants = {e["n"]: e for e in _entrants(c, row["id"])}
        bracket = json.loads(row["bracket_json"])
        s = bracket["slots"][slot]
        players = [entrants[s["a"]], entrants[s["b"]]]
        if players[1]["account_id"] == first:
            players.reverse()
        for p in players:
            if self.store.active_room_for(p["account_id"]) is not None:
                raise Refused(409, "You are already in another active room." if p["account_id"] == first
                              else "Your opponent is in another match.")
        opts = json.loads(row["opts_json"])
        room_opts = {"start": opts["start"], "out": opts["out"], "legs": bracket["rounds"][s["round"]]["legs"],
                     "sets": 1, **({"shotTimer": opts["shotTimer"]} if opts.get("shotTimer") else {}),
                     # who throws first in a tournament match: closest to the bull (picked at random while that is off)
                     "first": "bull" if self.flags.on("bullOff", owner=row["organiser_id"]) else "random"}
        seats = [{"seat": k, "controllerAccountId": p["account_id"], "displayName": p["name"], "isGuest": False,
                  "inputMode": "manual", "ready": False, "connected": False} for k, p in enumerate(players)]
        return fixtures.open_room(self.store, KIND, row["id"], slot, "x01", room_opts, seats,
                                  about={"round": s["round"], "rounds": len(bracket["rounds"])})

    async def play(self, account_id: str, tid: str, slot: int) -> str:
        """The room for the caller's match: the one going, or a new one."""
        with self.store.connect() as c:
            row, me = self._member(c, tid, account_id)
            bracket = json.loads(row["bracket_json"] or "null")
            if row["status"] != "running" or not me or slot not in ready_slots(bracket) \
                    or me["n"] not in (bracket["slots"][slot]["a"], bracket["slots"][slot]["b"]):
                raise Refused(409, "That match isn't yours to play now.")
            live = fixtures.live_rooms(c, KIND, tid).get(slot)
            s = bracket["slots"][slot]
            seated = {e["account_id"]: e for e in _entrants(c, tid) if e["n"] in (s["a"], s["b"])}
        if not live and not self.room_tries.another(account_id):
            raise Refused(429, "Too many tries. Wait a minute.")
        room_id = live[0] if live else self._open_match(row, slot, account_id)
        if live and live[1] == "lobby":
            await self._mend_lobby(room_id, account_id, seated)
        return room_id

    async def _mend_lobby(self, room_id: str, caller: str, players: dict):
        """A lobby one of the two has left gets their seat back (it holds nobody
        until they open it: hoststore._held_by); one whose host isn't there is
        handed to whoever is, so that it can be started."""
        room = self.store.room(room_id)
        mine = self.store.active_room_for(caller)
        if mine is not None and mine["id"] != room_id:
            raise Refused(409, "You are already in another active room.")
        seats = [s for s in room["seats"] if s["controllerAccountId"] in players]
        for aid, e in players.items():
            if all(s["controllerAccountId"] != aid for s in seats):
                seats.append({"controllerAccountId": aid, "displayName": e["name"], "isGuest": False,
                              "inputMode": "manual", "ready": False, "connected": False})
        for k, s in enumerate(seats):
            s["seat"] = k
        host = room["hostId"]
        if host != caller and not self.hub.connected(room_id, host):
            host = caller
        if seats != room["seats"] or host != room["hostId"]:
            with self.store.connect() as c:
                c.execute("UPDATE online_matches SET host_id = ? WHERE id = ?", (host, room_id))
            await self.hub.share_room(self.store.update_room(room_id, seats=seats))

    def sweep(self, now: int | None = None):
        """Starts scheduled tournaments that are due, and opens the room of each
        of their matches once it can be played. Safe to repeat and after a
        restart: a start is taken under the write lock and only from 'open', and
        a match gets a room of its own accord only once."""
        now = db.now_ms() if now is None else now
        with self.store.connect() as c:
            due = [r["id"] for r in c.execute(
                "SELECT id FROM online_tournaments WHERE status = 'open' AND starts_at <= ?", (now,))]
        for tid in due:
            def go(c):
                row = _row(c, tid)
                if row["status"] == "open":
                    _start(c, row, now)
            try:
                self._write(go)
            except Exception:
                log.exception("tournament %s did not start", tid)
        with self.store.connect() as c:
            running = c.execute("SELECT * FROM online_tournaments WHERE status = 'running' AND starts_at IS NOT NULL").fetchall()
            had = {(r["ref"], r["slot"]) for r in c.execute("""
                SELECT f.ref, f.slot FROM online_tournaments t JOIN room_fixtures f ON f.kind = ? AND f.ref = t.id
                WHERE t.status = 'running' AND t.starts_at IS NOT NULL""", (KIND,))}
        need = []
        for row in running:
            bracket = json.loads(row["bracket_json"])
            need += [(row, slot, bracket["slots"][slot]) for slot in ready_slots(bracket) if (row["id"], slot) not in had]
        if not need:
            return
        with self.store.connect() as c:
            everyone = _entrants_running(c)
        held, opened = self.store.rooms_held(), 0
        for row, slot, s in need:
            if any(everyone[row["id"]][n]["account_id"] in held for n in (s["a"], s["b"])):
                continue  # one of them is busy: next time round
            if opened == ROOMS_A_SWEEP:
                break
            opened += 1
            try:
                self._open_match(row, slot)
            except Refused:
                pass  # busy since
            except Exception:
                log.exception("tournament %s: no room for match %d", row["id"], slot)

    async def announce(self):
        """Tells each player of a match that can be played, on whatever screen they
        are on: when it becomes ready and again when its room opens, once to each
        screen (one opened since hears it too: a sleeping phone's line takes a
        while to be noticed as gone). One who is away, or busy in another room (or
        whose opponent is), is told later."""
        with self.store.connect() as c:
            running = c.execute("SELECT * FROM online_tournaments WHERE status = 'running'").fetchall()
            live = fixtures.all_live_rooms(c, KIND)
            everyone = _entrants_running(c)
        held, waiting = self.store.rooms_held() if running else {}, set()
        for row in running:
            entrants, rooms = everyone[row["id"]], live.get(row["id"], {})
            bracket = json.loads(row["bracket_json"])
            for slot in ready_slots(bracket):
                s = bracket["slots"][slot]
                room_id, status = rooms.get(slot, (None, None))
                if status not in (None, "lobby"):
                    continue  # they are playing it
                players = [entrants[s["a"]], entrants[s["b"]]]
                busy = any(held.get(p["account_id"], set()) - {room_id} for p in players)
                for me, other in (players, players[::-1]):
                    key = (row["id"], slot, me["account_id"], room_id)
                    waiting.add(key)
                    screens = self.hub.screens(me["account_id"])
                    if busy or screens <= self.told.get(key, set()) \
                            or (room_id and self.hub.connected(room_id, me["account_id"])):
                        continue
                    self.told[key] = screens
                    await self.hub.tell(me["account_id"], {
                        "type": "cup-ready", "id": row["id"], "name": row["name"], "slot": slot,
                        "opponent": other["name"], "roomId": room_id})
        self.told = {key: screens for key, screens in self.told.items() if key in waiting}  # the rest are played or over

    def lookup(self, account_id: str, code: str, now: int) -> dict:
        """What someone holding a tournament's code is told before joining: no
        more than the decision needs, and only its state once it can't be joined."""
        code = hoststore.clean_code(code)
        with self.store.connect() as c:
            row = code and c.execute("SELECT * FROM online_tournaments WHERE code = ?", (code,)).fetchone()
            if not row:
                raise Refused(404, "No tournament has that code.")
            entrants = _entrants(c, row["id"])
            organiser = c.execute("SELECT nickname FROM accounts WHERE id = ?", (row["organiser_id"],)).fetchone()
        member = row["organiser_id"] == account_id or any(e["account_id"] == account_id for e in entrants)
        found = {"id": row["id"]} if member else {}
        if row["status"] != "open" or (row["starts_at"] is not None and now >= row["starts_at"]):
            return {**found, "status": "running" if row["status"] == "open" else row["status"]}
        return {**found, "status": "open", "name": row["name"], "startsAt": row["starts_at"],
                "opts": json.loads(row["opts_json"]), "players": len(entrants), "maxPlayers": row["max_players"],
                "organiser": organiser and organiser["nickname"], "now": now}

    def glance(self, code: str, now: int) -> dict | None:
        """What someone holding a code may be told before signing in (as rooms.py's glance): the game, how many
        are in and when it starts. No names, the tournament's own included. None: nothing to join there."""
        code = hoststore.clean_code(code)
        with self.store.connect() as c:
            row = code and c.execute("SELECT * FROM online_tournaments WHERE code = ?", (code,)).fetchone()
            if not row or row["status"] != "open" or (row["starts_at"] is not None and now >= row["starts_at"]):
                return None
            players = len(_entrants(c, row["id"]))
        opts = json.loads(row["opts_json"])
        return {"hostId": row["organiser_id"], "game": "x01", "opts": {k: opts[k] for k in ("start", "out", "legs") if k in opts},
                "players": players, "maxPlayers": row["max_players"], "startsAt": row["starts_at"]}

    # ---------- what members see ----------
    def view(self, account_id: str, tid: str, now: int) -> dict:
        with self.store.connect() as c:
            return self._view(c, account_id, tid, now, self.store.rooms_held())

    def _view(self, c, account_id: str, tid: str, now: int, held: dict) -> dict:
        """held: store.rooms_held()"""
        row, me = self._member(c, tid, account_id)
        entrants = _entrants(c, tid)
        rooms = fixtures.live_rooms(c, KIND, tid)
        played = fixtures.played_slots(c, KIND, tid)
        accounts = {e["n"]: e["account_id"] for e in entrants}
        organiser = row["organiser_id"] == account_id
        mine = me["n"] if me else None
        bracket = json.loads(row["bracket_json"] or "null")
        matches = []
        for i in ready_slots(bracket) if bracket and row["status"] == "running" else []:
            s = bracket["slots"][i]
            own = mine in (s["a"], s["b"])
            room = rooms.get(i)
            match = {"slot": i, "a": s["a"], "b": s["b"], "mine": own, "replay": i in played,
                     "room": room and {"status": room[1], **({"id": room[0]} if own else {})}}
            if own:  # whether the other one is waiting in it, or is in some other room
                other = accounts[s["b"] if s["a"] == mine else s["a"]]
                match["there"] = bool(room) and self.hub.connected(room[0], other)
                match["busy"] = bool(held.get(other, set()) - {room and room[0]})
            matches.append(match)
        names = [{"id": e["n"], "name": e["name"], "gone": e["account_id"] is None,
                  "withdrew": e["gone"] == "withdrawn",
                  "checkedIn": e["checked_in"] is not None} for e in entrants]
        return {
            "id": row["id"], "name": row["name"], "status": row["status"], "reason": row["reason"],
            "code": row["code"] if row["status"] == "open" else None, "organiser": organiser, "me": mine,
            "opts": json.loads(row["opts_json"]), "maxPlayers": row["max_players"], "startsAt": row["starts_at"],
            "checkinOpensAt": row["checkin_opens_at"], "now": now, "created": row["created"], "entrants": names, "matches": matches,
            "bracket": bracket and {"name": row["name"], "winner": row["winner"],
                                    "data": {**bracket, "entrants": [{"id": e["n"], "name": e["name"]} for e in entrants]}},
        }

    def mine(self, account_id: str, now: int) -> list[dict]:
        """This account's tournaments: those going first, then the newest over."""
        with self.store.connect() as c:
            ids = [r["id"] for r in c.execute(f"""
                SELECT id FROM online_tournaments WHERE organiser_id = ?
                    OR id IN (SELECT tournament_id FROM tournament_entrants WHERE account_id = ? AND {IN_IT})
                ORDER BY status IN ('finished','cancelled'), COALESCE(starts_at, created) DESC LIMIT 30""",
                (account_id, account_id))]
            held = self.store.rooms_held() if ids else {}
            return [self._view(c, account_id, tid, now, held) for tid in ids]


# ---------- the HTTP API ----------
class Create(BaseModel):
    name: str
    start: StrictInt = 501
    out: str = "double"
    legs: StrictInt = Field(2, ge=1, le=11)
    finalLegs: StrictInt = Field(3, ge=1, le=11)
    shotTimer: StrictInt = 0
    maxPlayers: StrictInt = MAX_PLAYERS
    startsAt: StrictInt | None = None
    playing: StrictBool = True


class Join(BaseModel):
    code: str


class Match(BaseModel):
    slot: StrictInt


class Award(Match):
    winner: StrictInt


class Entrant(BaseModel):
    n: StrictInt = Field(ge=1, le=9999)


def router(store, hub, signed_in, create_tries, join_tries, look_tries, admin_only: bool, flags, room_tries):
    """The routes, and the Tournaments they work on (for the host's sweep).
    room_tries: the limit on making rooms, shared with ordinary ones (POST /api/rooms)."""
    routes = APIRouter(prefix="/api/online-tournaments")
    cups = Tournaments(store, hub, flags, room_tries)

    def must_be_on(who: dict, ref: str | None = None, code: str | None = None):
        """Refused while the feature is off (features.py), except in one an admin organises."""
        if flags.on("onlineTournaments", who):
            return
        with store.connect() as c:
            row = c.execute("SELECT organiser_id FROM online_tournaments WHERE id = ? OR code = ?",
                            (ref, hoststore.clean_code(code or "") or None)).fetchone()
        if not flags.on("onlineTournaments", owner=row and row["organiser_id"]):
            raise Refused(403, "Online tournaments aren't open yet.")

    async def answer(request: Request, fn, code=None):
        """Runs fn(account) on the event loop (see _open_match) and turns a refusal into its status."""
        who = signed_in(request)
        try:
            must_be_on(who, request.path_params.get("tid"), code or request.path_params.get("code"))
            result = fn(who)
            if hasattr(result, "__await__"):
                result = await result
        except Refused as e:
            raise HTTPException(e.status, str(e))
        return result

    async def shown(request: Request, tid: str, fn):
        """Does fn(account), then answers with the tournament as it now is."""
        async def go(who):
            done = fn(who)
            if hasattr(done, "__await__"):
                await done
            return {"tournament": cups.view(who["id"], tid, db.now_ms())}
        return await answer(request, go)

    @routes.get("")
    async def listed(request: Request):
        return await answer(request, lambda who: {"tournaments": cups.mine(who["id"], db.now_ms())})

    @routes.post("")
    async def create(request: Request, body: Create):
        def go(who):
            if admin_only and not who.get("admin"):
                raise Refused(403, "Only invited players can make rooms for now. You can still join one with its code.")
            if not create_tries.another(who["id"]):
                raise Refused(429, "Too many tries. Wait a minute.")
            if body.start not in (301, 501, 701) or body.out not in ("straight", "double") \
                    or body.shotTimer not in (0, 20, 30, 45, 60):
                raise Refused(400, "Those game options aren't possible.")
            opts = {"start": body.start, "out": body.out, "legs": body.legs, "finalLegs": body.finalLegs,
                    "shotTimer": body.shotTimer}
            tid = cups.create(who, body.name, opts, body.maxPlayers, body.startsAt, body.playing, db.now_ms())
            return {"tournament": cups.view(who["id"], tid, db.now_ms())}
        return await answer(request, go)

    @routes.post("/join")
    async def join(request: Request, body: Join):
        def go(who):
            if not join_tries.another(who["id"]):
                raise Refused(429, "Too many tries. Wait a minute.")
            return {"tournament": cups.view(who["id"], cups.join(who, body.code, db.now_ms()), db.now_ms())}
        return await answer(request, go, body.code)

    @routes.get("/code/{code}")
    async def by_code(request: Request, code: str):
        def go(who):
            if not look_tries.another(who["id"]):
                raise Refused(429, "Too many tries. Wait a minute.")
            return {"tournament": cups.lookup(who["id"], code, db.now_ms())}
        return await answer(request, go)

    @routes.get("/{tid}")
    async def read(request: Request, tid: str):
        return await shown(request, tid, lambda who: None)

    @routes.post("/{tid}/register")
    async def register(request: Request, tid: str):
        return await shown(request, tid, lambda who: cups.register(who, tid, db.now_ms()))

    @routes.post("/{tid}/unregister")
    async def unregister(request: Request, tid: str):
        def go(who):
            cups.leave(who["id"], tid)
            try:
                return {"tournament": cups.view(who["id"], tid, db.now_ms())}
            except Refused:  # no longer a member (the organiser still is)
                return {"tournament": None}
        return await answer(request, go)

    @routes.post("/{tid}/withdraw")
    async def withdraw(request: Request, tid: str):
        return await shown(request, tid, lambda who: cups.withdraw(who["id"], tid))

    @routes.post("/{tid}/remove")
    async def remove(request: Request, tid: str, body: Entrant):
        return await shown(request, tid, lambda who: cups.remove(who["id"], tid, body.n))

    @routes.post("/{tid}/checkin")
    async def check_in(request: Request, tid: str):
        return await shown(request, tid, lambda who: cups.check_in(who["id"], tid, db.now_ms()))

    @routes.post("/{tid}/start")
    async def start(request: Request, tid: str):
        return await shown(request, tid, lambda who: cups.start(who["id"], tid, db.now_ms()))

    @routes.post("/{tid}/cancel")
    async def cancel(request: Request, tid: str):
        return await shown(request, tid, lambda who: cups.cancel(who["id"], tid))

    @routes.post("/{tid}/award")
    async def award(request: Request, tid: str, body: Award):
        return await shown(request, tid, lambda who: cups.award(who["id"], tid, body.slot, body.winner))

    @routes.post("/{tid}/play")
    async def play(request: Request, tid: str, body: Match):
        async def go(who):
            return {"roomId": await cups.play(who["id"], tid, body.slot)}
        return await answer(request, go)

    return routes, cups
