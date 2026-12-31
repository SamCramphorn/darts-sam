# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only

"""Reporting another player of an online room, or something they wrote in its chat.

Sent from the app with a reason from REASONS and, if they like, a few words. The site
adds the room, the two accounts and the room's last messages itself: what somebody wrote
is never taken from the person reporting them. An admin reads and closes the reports at
/admin/player-reports. The reported player is told nothing, and nobody else in the room is.

A report goes KEPT_MS after it was made, open or closed, and with either account.
Off unless "playerReports" is on (features.py). Reports already
made can still be read and closed while it is off.
"""
import json
from html import escape as e

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import RedirectResponse
from pydantic import BaseModel

from . import db, hoststore
from .admin import page, when

REASONS = {  # as web/screens/reportplayer.js words them
    "abuse": "Abuse, threats or hate",
    "name": "Offensive name",
    "media": "Something offensive on camera or voice",
    "cheating": "Cheating or false scores",
    "other": "Something else",
}
TEXT_MAX = 500    # characters of their own words
CHAT_KEPT = 20    # messages of the room's chat kept with a report
DAY_MS = 24 * 3600 * 1000
DAY_MOST = 10     # reports one account may make in a day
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
  closed        INTEGER                   -- when an admin closed it (NULL: open)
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
            c.execute("BEGIN IMMEDIATE")  # counted and added in one go: two at once can't both be the last
            made = c.execute("SELECT COUNT(*) FROM player_reports WHERE reporter_id = ? AND ts > ?",
                             (reporter_id, now - DAY_MS)).fetchone()[0]
            if made >= DAY_MOST:
                raise TooMany
            c.execute("""INSERT INTO player_reports
                         (ts, reporter_id, reported_id, reported_name, room_id, game_id, reason, text, chat_json)
                         VALUES (?,?,?,?,?,?,?,?,?)""",
                      (now, reporter_id, body.accountId, name, room["id"], room["gameId"], body.reason, text,
                       json.dumps(lines)))

    def all(self) -> list[dict]:
        """The open ones first, newest first."""
        with self.store.connect() as c:
            rows = c.execute("""SELECT r.*, a.nickname AS reporter, b.nickname AS reported
                                FROM player_reports r JOIN accounts a ON a.id = r.reporter_id
                                JOIN accounts b ON b.id = r.reported_id
                                ORDER BY r.closed IS NOT NULL, r.ts DESC, r.id DESC""").fetchall()
        return [{**dict(r), "chat": json.loads(r["chat_json"])} for r in rows]

    def close(self, report_id: int) -> bool:
        with self.store.connect() as c:
            return c.execute("UPDATE player_reports SET closed = COALESCE(closed, ?) WHERE id = ?",
                             (db.now_ms(), report_id)).rowcount == 1

    def expire(self, older_than_ms: int = KEPT_MS) -> int:
        with self.store.connect() as c:
            return c.execute("DELETE FROM player_reports WHERE ts < ?", (db.now_ms() - older_than_ms,)).rowcount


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
        return page("Player reports", _table(reports.all(), may_suspend(), out := reports.store.suspended_accounts()) + _suspended(out))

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


def _table(rows: list[dict], may_suspend: bool = False, suspended: list[dict] = ()) -> str:
    if not rows:
        return '<p class="muted">None yet.</p>'

    out = {a["id"] for a in suspended}

    def line(m, r):
        name = {"reporter": r["reporter"], "reported": r["reported"]}.get(m["who"], "Another player")
        said = f'{e(name)}: {e(m["text"])}'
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
        return (f'<tr><td>{when(r["ts"])}</td><td><b>{e(r["reported"])}</b>{shown}<br><span class="muted">{e(r["reported_id"])}</span></td>'
                f'<td>{e(r["reporter"])}<br><span class="muted">{e(r["reporter_id"])}</span></td>'
                f'<td>{e(REASONS.get(r["reason"], r["reason"]))}<div class=quote>{e(r["text"])}</div></td>'
                f'<td>{chat}</td><td class="muted">{e(r["game_id"])}<br>{e(r["room_id"])}</td><td>{state}</td></tr>')

    return ("<table><tr><th>When</th><th>Reported</th><th>By</th><th>Why</th><th>Chat before it</th><th>Game and room</th>"
            f"<th></th></tr>{''.join(row(r) for r in rows)}</table>"
            f'<p class="muted">Deleted {KEPT_MS // DAY_MS} days after they were made. Nobody is told of a report or of its closing.</p>')
