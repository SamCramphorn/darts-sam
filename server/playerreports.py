# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only

"""Reporting another player of an online room, or something they wrote in its chat.

Sent from the app with a reason from REASONS and, if they like, a few words. The site
adds the room, the two accounts and the room's last messages itself: what somebody wrote
is never taken from the person reporting them. An admin reads and closes the reports at
/admin/player-reports. The reported player is told nothing, and nobody else in the room is.

While finding a match is on (store.online_form) an X01 match goes with its report too, for a person to judge by:
how each player's scores were entered and by whose app, their average in it beside their usual one online, and every
visit, as the site counts them from the room's log. It decides nothing by itself. The visits have an address of their
own (/admin/player-reports/<id>/match): with 600 in each, a few people could otherwise make the page too big to open.

A report goes KEPT_MS after it was made, open or closed, and with either account.
Off unless "playerReports" is on (features.py). Reports already
made can still be read and closed while it is off.
"""
import json
import logging
import re
from collections import Counter
from html import escape as e

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import RedirectResponse
from pydantic import BaseModel

from . import db, hoststore, onlineform, x01
from .admin import page, when

log = logging.getLogger("playerreports")
MODES = {"multi-cam": "Multi-Cam", "phone-beta": "Phone Cam (Beta)"}  # as the app calls them (inputBadgeLabel); the rest is "Manual"

REASONS = {  # as web/screens/reportplayer.js words them
    "abuse": "Abuse, threats or hate",
    "name": "Offensive name",
    "media": "Something offensive on camera or voice",
    "cheating": "Cheating or false scores",
    "other": "Something else",
}
TEXT_MAX = 500    # characters of their own words
CHAT_KEPT = 20    # messages of the room's chat kept with a report
VISITS_KEPT = 600  # visits of the match, the newest: about ten times a match to two legs
DAY_MS = 24 * 3600 * 1000
DAY_MOST = 10     # reports one account may make in a day
PAGE = 25         # reports on a page of the list
KEPT_MS = 60 * DAY_MS  # as problem reports; web/privacy.html says so

SCHEMA = """
CREATE TABLE IF NOT EXISTS player_reports (
  id            INTEGER PRIMARY KEY,
  ts            INTEGER NOT NULL,
  reporter_id   TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  reported_id   TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  reported_name TEXT NOT NULL,            -- what they were called in the room
  room_id       TEXT NOT NULL,            -- (the room itself is deleted a week after it ends)
  game_id       TEXT NOT NULL,
  reason        TEXT NOT NULL,            -- one of REASONS
  text          TEXT NOT NULL,
  chat_json     TEXT NOT NULL,            -- [{who: 'reporter' | 'reported' | 'other', text, ts, about?: true}]
  closed        INTEGER,                  -- when an admin closed it (NULL: open)
  match_json    TEXT                      -- the match, as _match has it (NULL: no X01, or none to be had)
);
CREATE INDEX IF NOT EXISTS player_reports_reporter ON player_reports(reporter_id, ts);
CREATE INDEX IF NOT EXISTS player_reports_reported ON player_reports(reported_id);
"""


class PlayerReport(BaseModel):
    accountId: str
    reason: str
    text: str | None = None
    messageId: str | None = None  # the chat message it is about


class TooMany(Exception):
    pass


class Reports:
    def __init__(self, store):
        self.store = store
        with store.connect() as c:
            c.executescript(SCHEMA)
            if "match_json" not in [r["name"] for r in c.execute("PRAGMA table_info(player_reports)")]:
                c.execute("ALTER TABLE player_reports ADD COLUMN match_json TEXT")

    def add(self, reporter_id: str, room: dict, chat: list[dict], body: PlayerReport):
        """ValueError for a report that can't be taken, TooMany past the day's limit.
        chat: the room's messages as the site has them now (rooms.RoomsHub.chat_of)."""
        if body.reason not in REASONS:
            raise ValueError("Choose a reason.")
        if body.accountId == reporter_id:
            raise ValueError("You cannot report yourself.")
        names = [str(s.get("displayName") or "") for s in room["seats"] if s.get("controllerAccountId") == body.accountId]
        wrote = [m for m in chat if m["fromAccountId"] == body.accountId]
        if not names and not wrote:  # (somebody who wrote and left the lobby can still be reported)
            raise ValueError("That player is not in this room.")
        name = ", ".join(dict.fromkeys(names)) or wrote[-1]["fromName"]
        text = hoststore.whole_characters(body.text or "").strip()[:TEXT_MAX]
        kept = chat[-CHAT_KEPT:]
        about = next((m for m in wrote if m["id"] == body.messageId), None)
        if about and about not in kept:
            kept = [about] + kept[1:]
        who = {reporter_id: "reporter", body.accountId: "reported"}
        lines = [{"who": who.get(m["fromAccountId"], "other"), "text": m["text"], "ts": m["ts"],
                  **({"about": True} if m is about else {})} for m in kept]
        now = db.now_ms()
        with self.store.connect() as c:
            match = _match(c, room, who) if self.store.online_form else None
            c.execute("BEGIN IMMEDIATE")  # added and counted in one go: two at once can't both be the last
            c.execute("""INSERT INTO player_reports
                         (ts, reporter_id, reported_id, reported_name, room_id, game_id, reason, text, chat_json, match_json)
                         VALUES (?,?,?,?,?,?,?,?,?,?)""",
                      (now, reporter_id, body.accountId, name, room["id"], room["gameId"], body.reason, text,
                       json.dumps(lines), match and json.dumps(match, separators=(",", ":"))))
            made = c.execute("SELECT COUNT(*) FROM player_reports WHERE reporter_id = ? AND ts > ?",
                             (reporter_id, now - DAY_MS)).fetchone()[0]
            if made > DAY_MOST:
                raise TooMany  # (which takes all of it back)

    def _read(self, which: str, *values) -> list[dict]:
        with self.store.connect() as c:
            rows = c.execute(f"""SELECT r.*, a.nickname AS reporter, b.nickname AS reported,
                                 (SELECT COUNT(DISTINCT o.reporter_id) FROM player_reports o WHERE o.reported_id = r.reported_id) AS people
                                 FROM player_reports r JOIN accounts a ON a.id = r.reporter_id
                                 JOIN accounts b ON b.id = r.reported_id {which}""", values).fetchall()
        return [{**dict(r), "chat": json.loads(r["chat_json"]), "match": json.loads(r["match_json"] or "null")} for r in rows]

    def all(self, most: int = -1, skip: int = 0) -> list[dict]:
        """The open ones first, newest first: `most` of them (-1: every one), after the first `skip`."""
        # (which ones, first: to put them in order with their matches in hand takes seconds once there are thousands)
        return self._read("""WHERE r.id IN (SELECT id FROM player_reports ORDER BY closed IS NOT NULL, ts DESC, id DESC LIMIT ? OFFSET ?)
                             ORDER BY r.closed IS NOT NULL, r.ts DESC, r.id DESC""", most, skip)

    def one(self, report_id: int) -> dict | None:
        return next(iter(self._read("WHERE r.id = ?", report_id)), None)

    def close(self, report_id: int) -> bool:
        with self.store.connect() as c:
            return c.execute("UPDATE player_reports SET closed = COALESCE(closed, ?) WHERE id = ?",
                             (db.now_ms(), report_id)).rowcount == 1

    def expire(self, older_than_ms: int = KEPT_MS) -> int:
        with self.store.connect() as c:
            return c.execute("DELETE FROM player_reports WHERE ts < ?", (db.now_ms() - older_than_ms,)).rowcount


# ---------- the match of a report ----------
def _label(d: dict) -> str:
    """A dart, as web/board.js labels it: T20, D16, 5, 25, Bull, Miss."""
    if not d["mult"]:
        return "Miss"
    return ("25", "Bull")[d["mult"] - 1] if d["seg"] == 25 else ("", "D", "T")[d["mult"] - 1] + str(d["seg"])


def _entered(v: dict) -> dict:
    """How a visit got in: darts seen by a camera, darts by hand (tapped or spoken), or typed as a total. It is what
    the player's app says, as only that can know."""
    darts = [d for d in v["darts"] or () if d is not x01.MISS]  # (nobody entered the darts left out)
    camera = sum(d.get("src") == "cam" for d in darts)
    return {"camera": camera, "hand": len(darts) - camera, "typed": int(v["darts"] is None)}


def _match(c, room: dict, who: dict) -> dict | None:
    """The match as it stands when it is reported, replayed from the room's log. who: {account id: "reporter" or
    "reported"}; nobody else is named. None for another game, before the first dart, or if it can't be read."""
    if room["gameId"] != "x01" or not room["log"]:
        return None
    try:
        now = x01.replay(room["opts"], room["log"], len(room["seats"]))
        visits = now["visits"] + ([now["open"]] if now["open"] else [])
        players = []
        for n, seat in enumerate(room["seats"]):
            mine, account_id = [v for v in visits if v["seat"] == n], seat["controllerAccountId"]
            usual, over = onlineform.average(c, account_id, before=room) if not seat.get("isGuest") else (None, 0)
            sent = Counter(v["by"] for v in mine if "by" in v)  # {seat: how many of their visits its app sent}, see onlineform.signed
            players.append({"who": who.get(account_id, "other"), "guest": bool(seat.get("isGuest")), "mode": seat.get("inputMode"),
                            **{how: sum(_entered(v)[how] for v in mine) for how in ("camera", "hand", "typed")},
                            "points": sum(v["score"] for v in mine), "darts": sum(v["thrown"] for v in mine),
                            "usual": usual, "usual_darts": over, **({"by": sent} if sent else {})})
        used = Counter()  # (leg, seat): darts
        for v in visits:
            used[v["leg"], v["seat"]] += v["thrown"]
        return {"game": x01.options(room["opts"]), "over": room["status"] not in hoststore.ACTIVE_ROOM_STATUSES,
                "players": players, "legs": [{"seat": seat, "darts": used[leg, seat]} for leg, seat in enumerate(now["taken"], 1)],
                "left_out": max(0, len(visits) - VISITS_KEPT),
                "visits": [{"leg": v["leg"], "seat": v["seat"], "darts": v["darts"] and " ".join(map(_label, v["darts"])), **_entered(v),
                            "score": v["score"], "left": v["left"], "bust": v["bust"], **({"by": v["by"]} if "by" in v else {})}
                           for v in visits[-VISITS_KEPT:]]}
    except Exception:
        log.exception("room %s: its match doesn't go with the report", room["id"])
        return None  # (a report is worth taking without it)


def router(reports: Reports, hub, signed_in, account, on, tries, may_suspend=lambda: False) -> APIRouter:
    """on(account) -> whether reporting is open to them; tries: a host.Tries, for the minute's limit.
    may_suspend() -> whether an account can be suspended from here (onlinesafety.py has the route)."""
    routes = APIRouter()

    @routes.post("/api/rooms/{room_id}/report")
    def report(request: Request, room_id: str, body: PlayerReport):
        who = signed_in(request)
        if not on(who):
            raise HTTPException(403, "This isn't open yet.")
        room = reports.store.room(room_id)
        if room is None or not hub._is_member(room, who["id"]):
            raise HTTPException(404, "Room not found.")  # the same for both: not a way to look for rooms
        if not tries.another(who["id"]):
            raise HTTPException(429, "Too many reports. Try again in a minute.")
        try:
            reports.add(who["id"], room, hub.chat_of(room_id), body)
        except ValueError as err:
            raise HTTPException(400, str(err))
        except TooMany:
            raise HTTPException(429, "You have sent a lot of reports today. Try again tomorrow.")
        return {"ok": True}

    def admin(request: Request):
        who = account(request)
        if not who or not who["admin"]:
            raise HTTPException(404, "Not Found")  # as the other admin pages

    @routes.get("/admin/player-reports")
    def listed(request: Request):
        admin(request)
        reports.expire()
        form, out, links = reports.store.online_form, reports.store.suspended_accounts(), ""
        if form:
            at = request.query_params.get("page", "")
            at = max(1, int(at)) if re.fullmatch(r"[0-9]{1,6}", at) else 1
            rows = reports.all(PAGE + 1, (at - 1) * PAGE)  # (the one too many says that there are older ones)
            links = " · ".join(f'<a href="/admin/player-reports?page={n}">{words}</a>' for n, words, there in
                               ((at - 1, "Newer reports", at > 1), (at + 1, "Older reports", len(rows) > PAGE)) if there)
            rows = rows[:PAGE]
        else:
            rows = reports.all()
        return page("Player reports", _table(rows, may_suspend(), out, form) + (links and f"<p>{links}</p>") + _suspended(out))

    @routes.get("/admin/player-reports/{report_id}/match")
    def match(request: Request, report_id: int):
        admin(request)
        r = reports.one(report_id)
        if not r or not r["match"]:
            raise HTTPException(404, "Not Found")
        return page("The match of a report", _whole(r))

    @routes.post("/admin/player-reports/{report_id}/close")
    def close(request: Request, report_id: int):
        admin(request)
        if not reports.close(report_id):
            raise HTTPException(404, "Not Found")
        return RedirectResponse("/admin/player-reports", 303)

    return routes


def _suspend(account_id: str, on: bool) -> str:
    return (f'<form method="post" action="/admin/accounts/{e(account_id)}/{"suspend" if on else "unsuspend"}">'
            f'<button>{"Suspend from online play" if on else "Lift the suspension"}</button></form>')


def _suspended(accounts: list[dict]) -> str:
    """Those suspended now: their reports go after a while, the suspension doesn't."""
    if not accounts:
        return ""
    rows = "".join(f'<tr><td><b>{e(a["nickname"])}</b><br><span class="muted">{e(a["id"])}</span></td><td>{when(a["suspended"])}</td>'
                   f'<td>{_suspend(a["id"], False)}</td></tr>' for a in accounts)
    return f"<h2>Suspended from online play</h2><table><tr><th>Account</th><th>Since</th><th></th></tr>{rows}</table>"


def _name(r: dict, who: str) -> str:
    return {"reporter": r["reporter"], "reported": r["reported"]}.get(who, "Another player")


def _many(n: int, what: str) -> str:
    return f'{n} {what}{"" if n == 1 else "s"}'


def _names(r: dict) -> list[str]:
    """What the players of a report's match are called, by seat."""
    return [e(_name(r, p["who"]) + ("'s guest" if p["guest"] else "")) for p in r["match"]["players"]]


def _sent_by(r: dict, seat: int) -> str:
    return f"<b>sent by {e(_name(r, r['match']['players'][seat]['who']))}'s app</b>"  # (a guest plays on the app of who brought them)


def _short(r: dict) -> str:
    """The match that goes with a report: how it went, and how each player scored, now and usually."""
    m, names = r["match"], _names(r)
    game = m["game"]
    rules = (f'{game["start"]}, {game["in"]} in, {game["out"]} out, first to {_many(game["legs"], "leg")}'
             + (f' and {game["sets"]} sets' if game["sets"] > 1 else "") + (f', at most {game["maxDarts"]} darts a leg' if game["maxDarts"] else ""))

    def player(name, p):
        how = f'{_many(p["camera"], "dart")} by camera, {p["hand"]} by hand, {_many(p["typed"], "visit")} typed as a total'
        others = "".join(f'<br>{_many(n, "visit")} {_sent_by(r, int(seat))}' for seat, n in p.get("by", {}).items())
        now = f'{p["points"] / p["darts"] * 3:.1f} over {_many(p["darts"], "dart")}' if p["darts"] else "–"
        usual = f'{p["usual"]:.1f} over {_many(p["usual_darts"], "dart")}' if p["usual"] is not None else "None yet"
        return (f'<tr><td>{f"<b>{name}</b> (reported)" if p["who"] == "reported" else name}</td>'
                f'<td>{MODES.get(p["mode"], "Manual")}<br><span class="muted">{e(how)}</span>{others}</td>'
                f'<td>{now}</td><td>{usual}</td></tr>')

    legs = "; ".join(f'leg {n} to {names[leg["seat"]]} in {_many(leg["darts"], "dart")}' for n, leg in enumerate(m["legs"], 1)) or "no leg finished"
    return (f'<b>The match</b>{"" if m["over"] else ", as it stood then"}: {rules}; {legs}.'
            "<table><tr><th>Player</th><th>Scored with</th><th>Average in this match</th><th>Usual online average, before it</th></tr>"
            f'{"".join(map(player, names, m["players"]))}</table>')


def _whole(r: dict) -> str:
    """The same with every visit: the page of one report's match."""
    m, names = r["match"], _names(r)

    def visit(v):
        how = " and ".join(words for how, words in (("camera", "camera"), ("hand", "by hand"), ("typed", "typed")) if v[how]) or "–"
        return (f'<tr><td class=n>{v["leg"]}</td><td>{names[v["seat"]]}</td><td>{e(v["darts"] or "–")}</td>'
                f'<td>{how}{", " + _sent_by(r, v["by"]) if "by" in v else ""}</td>'
                f'<td class=n>{"Bust" if v["bust"] else v["score"]}</td><td class=n>{v["left"]}</td></tr>')

    cut = f'<p class="muted">The first {m["left_out"]} visits are not kept.</p>' if m["left_out"] else ""
    quote = f'<p class=quote>{e(r["text"])}</p>' if r["text"] else ""
    return (f'<p><a href="/admin/player-reports">All player reports</a></p><p>{when(r["ts"])}: <b>{e(r["reported"])}</b> reported by {e(r["reporter"])}, '
            f'{e(REASONS.get(r["reason"], r["reason"]))}</p>{quote}{_short(r)}{_notes([r])}'
            f'<h2>Every visit ({len(m["visits"])})</h2>{cut}<table><tr><th class=n>Leg</th><th>Player</th><th>Darts</th>'
            f'<th>Entered</th><th class=n>Scored</th><th class=n>Left</th></tr>{"".join(map(visit, m["visits"]))}</table>')


def _notes(rows: list[dict]) -> str:
    """What to know when reading the matches of these reports."""
    matches = [r["match"] for r in rows if r["match"]]
    notes = [words for words, there in (
        ("The scores of a match are counted by the site from what the apps sent; how they were entered is what the player's app says. "
         "An average in a match has every dart in it, the usual one only legs that were finished, so a match broken off early looks "
         "better than it was.", matches),
        ("A visit sent by somebody else's app was entered when, by the rules of the game, it wasn't that app's turn. An app that has been "
         "changed can do that, and can make the other player's app do it too, so it doesn't say which of them was changed. Such a "
         "match counts for nobody's online average.",
         any(p.get("by") for m in matches for p in m["players"]))) if there]
    return "".join(f'<p class="muted">{words}</p>' for words in notes)


def _table(rows: list[dict], may_suspend: bool = False, suspended: list[dict] = (), form: bool = False) -> str:
    """form: also say how many different people have reported somebody (the matches show whenever a report has one)."""
    if not rows:
        return '<p class="muted">None yet.</p>'

    out = {a["id"] for a in suspended}

    def line(m, r):
        said = f'{e(_name(r, m["who"]))}: {e(m["text"])}'
        return f'<div class=quote>{f"<b>{said}</b> (reported)" if m.get("about") else said}</div>'

    def row(r):
        chat = "".join(line(m, r) for m in r["chat"]) or '<span class="muted">No messages</span>'
        state = (f'<span class="muted">Closed {when(r["closed"])}</span>' if r["closed"] else
                 f'<form method="post" action="/admin/player-reports/{r["id"]}/close"><button>Close</button></form>')
        if r["reported_id"] in out:
            state += '<p class="muted">Suspended</p>'
        elif may_suspend:
            state += _suspend(r["reported_id"], True)
        shown = "" if r["reported_name"] == r["reported"] else f'<br><span class="muted">in the room: {e(r["reported_name"])}</span>'
        match = r["match"] and (f'<tr><td></td><td colspan="6">{_short(r)}<a href="/admin/player-reports/{r["id"]}/match">'
                                f'Every visit ({len(r["match"]["visits"])})</a></td></tr>')
        people = f'<br>Reported by {r["people"]} {"person" if r["people"] == 1 else "different people"}' if form else ""
        return (f'<tr><td>{when(r["ts"])}</td><td><b>{e(r["reported"])}</b>{shown}<br><span class="muted">{e(r["reported_id"])}</span>{people}</td>'
                f'<td>{e(r["reporter"])}<br><span class="muted">{e(r["reporter_id"])}</span></td>'
                f'<td>{e(REASONS.get(r["reason"], r["reason"]))}<div class=quote>{e(r["text"])}</div></td>'
                f'<td>{chat}</td><td class="muted">{e(r["game_id"])}<br>{e(r["room_id"])}</td><td>{state}</td></tr>{match or ""}')

    return ("<table><tr><th>When</th><th>Reported</th><th>By</th><th>Why</th><th>Chat before it</th><th>Game and room</th>"
            f"<th></th></tr>{''.join(row(r) for r in rows)}</table>"
            + _notes(rows) + f'<p class="muted">Deleted {KEPT_MS // DAY_MS} days after they were made. Nobody is told of a report or of its closing.</p>')
