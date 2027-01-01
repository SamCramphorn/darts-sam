# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only

"""How somebody throws in online 501, and the stars they get from the people they meet there: what
matchmaking.py goes by, and what a profile card shows.

The average is over the legs that were finished in 501 between two accounts, whichever sort of room it was.
`record` counts them from the room's log as hoststore ends it, in the same transaction: no app has a say in
it, and no match counts twice. account_profiles.avg_3d is always this figure. `signed` looks at each entry on its
way into that log: a match in which an app entered visits that weren't its player's to throw counts for nobody.

After a match against somebody at random (a room of the fixture kind "random") each may give the other 1 to 5
stars, for a day, unless they left it. One person is one voice, however often they play: the last stars they
gave are what counts, once they have finished a few matches themselves. The matchmaker goes by all of them, from
COUNT_FROM people on. Nobody is told who gave them what: a player sees a mean and how many people it is from, and
those only move by COUNT_FROM people at a time, a day or more after they gave their stars (Form.sweep). After every
single match, the change in one's own figure would say what the last opponent gave.
One star does keep those two apart from the start, as a report of a player does (avoid).

On while "matchmaking" is (features.py; host.create sets store.online_form). Off, nothing is kept.
"""
import logging
import statistics
from typing import Any

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel

from . import db, fixtures, hoststore, x01

log = logging.getLogger("onlineform")

WINDOW = 600       # darts an average looks back over: whole matches, the newest first, until they hold this many
KNOWN = 60         # darts from which somebody's average helps to say what is typical
TYPICAL = 40.0     # what is typical until TYPICAL_FROM people have such an average
TYPICAL_FROM = 20
COUNT_FROM = 3     # people who gave somebody stars before those say anything, and how many at a time come to show
MATCHES_FROM = 3   # online matches somebody has to have finished for the stars they give to count
RATERS_MOST = 50   # of them, the newest that count
TRUST = 4.0, 3     # where everyone starts for the matchmaker, and how many people's stars that weighs
RATED = ("confirming", "finished", "disputed", "abandoned")  # what a match can be once there are stars to give for it
DAY_MS = 24 * 3600 * 1000
RATE_MS = DAY_MS         # how long after a match its stars can be given, or changed; they show no sooner than that
STARS_MS = 365 * DAY_MS  # how long stars count; then they are deleted
MATCHES_MS = 8 * DAY_MS  # what was thrown in matches this young is all kept: while its room is there (hoststore.ROOM_RETENTION_MS)
                         # a match can be reported, and its report has the average from before it

SCHEMA = """
CREATE TABLE IF NOT EXISTS online_averages (  -- what one player threw in the finished legs of one match
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  room_id    TEXT NOT NULL,          -- (the room itself is deleted a week after it ends)
  ts         INTEGER NOT NULL,       -- when the match ended
  points     INTEGER NOT NULL,
  darts      INTEGER NOT NULL,
  legs       INTEGER NOT NULL,
  PRIMARY KEY (account_id, room_id)
);
CREATE INDEX IF NOT EXISTS online_averages_ts ON online_averages(account_id, ts);
CREATE TABLE IF NOT EXISTS online_ratings (   -- the stars one player gave the other after one match
  room_id  TEXT NOT NULL,
  rater_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  rated_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  stars    INTEGER NOT NULL CHECK (stars BETWEEN 1 AND 5),
  ts       INTEGER NOT NULL,         -- when they were given, or last changed
  batch    INTEGER,                  -- the same number on those that began to show together (NULL: not yet), see Form.sweep
  PRIMARY KEY (room_id, rater_id)
);
CREATE INDEX IF NOT EXISTS online_ratings_rated ON online_ratings(rated_id, rater_id, ts);
CREATE INDEX IF NOT EXISTS online_ratings_rater ON online_ratings(rater_id, rated_id, ts);
"""


# ---------- the average ----------
def signed(room: dict, log: list[dict], start: int, seat: int) -> list[dict]:
    """An X01 log as it is to be kept, its entries from `start` on having come from the app of `seat`. They get
      by      that seat, where by the game's own rules it was another account's turn. In a room whose apps keep the
              score, one that has been changed can keep the turn and enter the other player's visits too
      darts   3, for a typed visit that doesn't finish the leg, whatever the app says it took
    An app as it is sends nothing of the kind, and its entries stay just as they are. Everything from the change on
    is looked at each time, as taking a visit out makes the ones after it somebody else's."""
    out, seats = list(log), room["seats"]
    sender = seats[seat]["controllerAccountId"]

    def look(n, ev, current, left):
        if n >= start:
            out[n] = ev = {k: v for k, v in ev.items() if k != "by"}
            if ev["t"] == "visit" and ev["total"] != left and "darts" in ev:
                ev["darts"] = 3
            if current is not None and seats[current]["controllerAccountId"] != sender:
                ev["by"] = seat
        return ev

    x01.replay(room["opts"], log, len(seats), look)
    return out


def counts(room: dict) -> bool:
    """Whether an ended match says how its players throw in 501. Not with a limit of darts for a leg: only the
    good legs would be finished, and a leg that isn't has no double to miss. Nor if one app entered visits of the
    other player's (signed)."""
    opts, seats = x01.options(room["opts"]), room["seats"]
    return (room["gameId"] == "x01" and len(seats) == 2 and len({s["controllerAccountId"] for s in seats}) == 2
            and not any(s.get("isGuest") for s in seats)
            and (opts["start"], opts["in"], opts["out"], opts["maxDarts"]) == (501, "straight", "double", 0)
            and not any("by" in ev for ev in room["log"]))


def record(c, room: dict, quitter: str | None):
    """A match has just ended (and not in a dispute), in the transaction `c` is in: count what both threw in its
    finished legs. Those of somebody who then left (quitter) too, or that would be a way to keep a bad match out.
    Whatever goes wrong in here, the match ends all the same and counts for nothing."""
    c.execute("SAVEPOINT online_form")
    try:
        # Who leaves gives no stars: nor by winning with a dart they then took back, and giving them in between.
        c.execute("DELETE FROM online_ratings WHERE room_id = ? AND rater_id = ?", (room["id"], quitter))
        _record(c, room)
    except Exception:
        log.exception("room %s: its legs were not counted", room["id"])
        # (If SQLite gave up the whole transaction, on a full disk, this fails too: then the match hasn't ended either.)
        c.execute("ROLLBACK TO online_form")
    c.execute("RELEASE online_form")


def _record(c, room: dict):
    legs = x01.whole_legs(room["opts"], room["log"]) if counts(room) else []
    for seat, theirs in zip(room["seats"], zip(*legs)):
        account_id = seat["controllerAccountId"]
        points, darts = (sum(n) for n in zip(*theirs))
        # (FROM accounts: nothing is kept of one deleted during the match)
        c.execute("""INSERT OR IGNORE INTO online_averages (account_id, room_id, ts, points, darts, legs)
                     SELECT id, ?, ?, ?, ?, ? FROM accounts WHERE id = ?""",
                  (room["id"], room["updated"], points, darts, len(legs), account_id))
        c.execute("""INSERT INTO account_profiles (account_id, avg_3d, avg_darts, updated)
                     SELECT id, ?, ?, ? FROM accounts WHERE id = ?
                     ON CONFLICT(account_id) DO UPDATE SET avg_3d = excluded.avg_3d, avg_darts = excluded.avg_darts,
                        updated = excluded.updated""", (*average(c, account_id), db.now_ms(), account_id))


def average(c, account_id: str, before: dict | None = None) -> tuple[float | None, int]:
    """(points for three darts, or None without any; the darts that is over).
    before: a room, for what it was without that match and those after it."""
    until, but = (before["updated"], before["id"]) if before else (2**62, "")
    points = darts = 0
    for r in c.execute("""SELECT points, darts FROM online_averages WHERE account_id = ? AND ts <= ? AND room_id != ?
                          ORDER BY ts DESC, rowid DESC""", (account_id, until, but)):
        points, darts = points + r["points"], darts + r["darts"]
        if darts >= WINDOW:
            break
    return points / darts * 3 if darts else None, darts


def _stars(c, account_id: str, shown: bool) -> list[int]:
    """What somebody has been given by people whose stars count: the last from each, the newest people first.
    shown: only what they and others may see. Those come and go together (Form.sweep): once one of a group is gone,
    because its giver has deleted the account or a year is over, the rest of it would give away what that one was."""
    whole = """AND r.batch IN (SELECT batch FROM online_ratings WHERE rated_id = :me AND ts > :since AND batch IS NOT NULL
                               GROUP BY batch HAVING COUNT(*) = :group)""" if shown else ""
    return [r["stars"] for r in c.execute(  # (SQLite takes the other columns from the row that has the MAX)
        f"""SELECT r.stars, MAX(r.ts) AS last FROM online_ratings r
            JOIN account_profiles p ON p.account_id = r.rater_id AND p.matches_done >= :enough
            WHERE r.rated_id = :me AND r.ts > :since {whole} GROUP BY r.rater_id ORDER BY last DESC LIMIT :most""",
        {"me": account_id, "since": db.now_ms() - STARS_MS, "enough": MATCHES_FROM, "most": RATERS_MOST, "group": COUNT_FROM})]


def _trust(stars: list[int]) -> float:
    start, weight = TRUST
    return (start * weight + sum(stars)) / (weight + len(stars))


def of(c, account_id: str) -> dict:
    """See Form.of."""
    p = c.execute("SELECT avg_3d, avg_darts, matches_done, matches_dnf FROM account_profiles WHERE account_id = ?", (account_id,)).fetchone()
    given, shown = _stars(c, account_id, False), _stars(c, account_id, True)
    total, n = sum(shown), len(shown)
    return {"average": p["avg_3d"] if p else None, "darts": p["avg_darts"] or 0 if p else 0,
            "stars": (20 * total + n) // (2 * n) / 10 if n else None,  # to one decimal, a half going up
            "ratings": n, "shown_trust": _trust(shown), "trust": _trust(given if len(given) >= COUNT_FROM else []),
            "done": p["matches_done"] if p else 0, "dnf": p["matches_dnf"] if p else 0}


# ---------- what the matchmaker asks ----------
class NotNow(Exception):
    """These stars can't be given: str() says why."""


class Form:
    def __init__(self, store):
        from . import playerreports  # (here: it needs this file)
        self.store = store  # (which has made the tables: record() does without a Form)
        playerreports.Reports(store)  # makes the one avoid() looks at

    def of(self, account_id: str) -> dict:
        """{average: in online 501, or None, darts: how many it is over, stars: as they are shown, or None until enough
        people gave some, ratings: how many people those are from (0 until then), trust: all their stars up to now, as
        the matchmaker weighs them (never shown, nor anything that would give it away), shown_trust: the same weighing
        of the shown ones, for whatever the player is told, done and dnf: online matches finished, and left}"""
        with self.store.connect() as c:
            return of(c, account_id)

    def typical(self) -> float:
        """The middle one of everybody's averages: where somebody without one starts."""
        with self.store.connect() as c:
            known = [r["avg_3d"] for r in c.execute("SELECT avg_3d FROM account_profiles WHERE avg_darts >= ?", (KNOWN,))]
        return statistics.median(known) if len(known) >= TYPICAL_FROM else TYPICAL

    def avoid(self, account_id: str) -> set[str]:
        """Who this account isn't to meet again: one star from either to the other, or a report of a player."""
        with self.store.connect() as c:
            return {r[0] for r in c.execute("""
                SELECT rated_id FROM (SELECT rated_id, stars, MAX(ts) FROM online_ratings
                                      WHERE rater_id = :me AND ts > :since GROUP BY rated_id) WHERE stars = 1
                UNION SELECT rater_id FROM (SELECT rater_id, stars, MAX(ts) FROM online_ratings
                                            WHERE rated_id = :me AND ts > :since GROUP BY rater_id) WHERE stars = 1
                UNION SELECT reported_id FROM player_reports WHERE reporter_id = :me
                UNION SELECT reporter_id FROM player_reports WHERE reported_id = :me""",
                {"me": account_id, "since": db.now_ms() - STARS_MS})}

    def met(self, account_id: str, since_ms: int) -> dict[str, int]:
        """{account: when} for those it was matched with at random and has played since then. (Rooms are kept a week.)"""
        out = {}
        with self.store.connect() as c:
            # CROSS, and every status by name: the latest rooms are looked through, by their index, not a week's links
            for r in c.execute("""SELECT m.seats_json, m.updated FROM online_matches m CROSS JOIN room_fixtures f ON f.room_id = m.id
                                  WHERE m.status IN ('lobby','playing','confirming','finished','abandoned','disputed')
                                  AND m.updated >= ? AND instr(m.seats_json, ?) AND f.kind = 'random'""", (since_ms, account_id)):
                there = {s["controllerAccountId"] for s in hoststore._json_list(r["seats_json"])}
                for other in there - {account_id} if account_id in there else ():
                    out[other] = max(out.get(other, 0), r["updated"])
        return out

    def rate(self, room_id: str, rater_id: str, stars: int):
        """The stars one player of a match at random gives the other, or changes. NotNow if they can't be given."""
        now = db.now_ms()
        with self.store.connect() as c:
            c.execute("BEGIN IMMEDIATE")  # the match can't go on, nor the player leave it, between the look at it and the stars
            room = hoststore._room(c.execute("SELECT * FROM online_matches WHERE id = ?", (room_id,)).fetchone())
            there = {s["controllerAccountId"] for s in room["seats"]} if room else set()
            if rater_id not in there or len(there) != 2 or fixtures.kind_of(room) != "random":
                raise NotNow("Only a match against a random opponent has stars.")
            if room["status"] not in RATED:
                raise NotNow("This match is not over yet.")
            if room["leftBy"] == rater_id:
                raise NotNow("You left this match, so you can't give stars for it.")
            counted = c.execute("SELECT 1 FROM online_ratings WHERE room_id = ? AND rater_id = ? AND batch IS NOT NULL", (room_id, rater_id)).fetchone()
            if now - room["updated"] > RATE_MS or counted:  # (once they show they stay: the room can have been changed since)
                raise NotNow("Stars can be given for 24 hours after a match.")
            rated_id, = there - {rater_id}
            if len(c.execute("SELECT 1 FROM accounts WHERE id IN (?, ?)", (rater_id, rated_id)).fetchall()) != 2:
                raise NotNow("That player is not here any more.")
            c.execute("""INSERT INTO online_ratings (room_id, rater_id, rated_id, stars, ts) VALUES (?,?,?,?,?)
                         ON CONFLICT(room_id, rater_id) DO UPDATE SET stars = excluded.stars, ts = excluded.ts""",
                      (room_id, rater_id, rated_id, stars, now))

    def sweep(self):
        """Every few minutes (host.create): what nobody needs any more goes, with the feature off too; and stars come to
        show, three people's at a time. Who began to show together is kept. Worked out afresh each time it would shift by
        one whenever a rating turned a year old, an account was deleted or somebody finished their third match, and
        each of those moves the figure by one person's stars."""
        now = db.now_ms()
        with self.store.connect() as c:
            c.execute("BEGIN IMMEDIATE")
            c.execute("DELETE FROM online_ratings WHERE ts <= ?", (now - STARS_MS,))
            # Of the matches from before MATCHES_MS, those the newer of them already hold WINDOW darts without.
            c.execute("""DELETE FROM online_averages WHERE rowid IN (SELECT id FROM (
                             SELECT rowid AS id, SUM(darts) OVER (PARTITION BY account_id ORDER BY ts DESC, rowid DESC
                                                                  ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING) AS newer
                             FROM online_averages WHERE ts <= ?) WHERE newer >= ?)""", (now - MATCHES_MS, WINDOW))
            if not self.store.online_form:
                return
            # The last stars from each person that can't be changed any more and don't show yet, the oldest first.
            waiting = {}
            for r in c.execute("""SELECT id, rated_id FROM (
                                      SELECT r.rowid AS id, r.rated_id, r.batch, MAX(r.ts) AS last FROM online_ratings r
                                      JOIN account_profiles p ON p.account_id = r.rater_id AND p.matches_done >= ?
                                      WHERE r.ts < ? GROUP BY r.rated_id, r.rater_id)
                                  WHERE batch IS NULL ORDER BY last, id""", (MATCHES_FROM, now - RATE_MS)):
                waiting.setdefault(r["rated_id"], []).append(r["id"])
            batch = c.execute("SELECT COALESCE(MAX(batch), 0) FROM online_ratings").fetchone()[0]
            for ids in waiting.values():
                for n in range(COUNT_FROM, len(ids) + 1, COUNT_FROM):
                    batch += 1
                    c.executemany("UPDATE online_ratings SET batch = ? WHERE rowid = ?", [(batch, i) for i in ids[n - COUNT_FROM:n]])


class Rating(BaseModel):
    stars: Any = None  # looked at below: pydantic would take true or "5" for a number


def router(form: Form, hub, signed_in, flags, tries) -> APIRouter:
    """tries: a host.Tries, for the minute's limit."""
    routes = APIRouter()

    @routes.post("/api/rooms/{room_id}/rating")
    def rate(request: Request, room_id: str, body: Rating):
        who = signed_in(request)
        if not flags.on("matchmaking", who):
            raise HTTPException(403, "This isn't open yet.")
        room = form.store.room(room_id)
        if room is None or not hub._is_member(room, who["id"]):
            raise HTTPException(404, "Room not found.")  # the same for both: not a way to look for rooms
        if not tries.another(who["id"]):
            raise HTTPException(429, "Too many tries. Wait a minute.")
        if type(body.stars) is not int or not 1 <= body.stars <= 5:
            raise HTTPException(400, "Give 1 to 5 stars.")
        try:
            form.rate(room_id, who["id"], body.stars)
        except NotNow as err:
            raise HTTPException(409, str(err))
        return {"ok": True, "stars": body.stars}

    return routes
