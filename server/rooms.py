# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only

"""In-memory hub for online play rooms, event validation, and WebSocket routing.

Sits beside relay.py inside the hosted site (server/host.py) and must run
without OpenCV or NumPy. Persistent room state lives in hoststore.py's
online_matches table; this module tracks live WebSocket subscribers, enforces
turn ownership and event shapes, verifies input-mode badges against relay.py,
and broadcasts room updates to connected players.
"""
import asyncio
import json
import math
import re
import secrets
import time
import weakref
from collections import OrderedDict, deque

from . import bulloff, db, fixtures, hoststore, onlineform, seo, x01

GAME_ID = re.compile(r"^[a-z0-9-]{1,32}$")
MAX_SEATS = 8
# Online seats are individual players. Local doubles have their own team setup.
GAME_MAX_SEATS = {
    "zombies": 4,
    "football-soccer": 2, "english-cricket": 2, "baseball": 2,
    "curling": 2, "snooker": 2, "petanque": 2, "sumo": 2,
}
SRC_MAX = 16
TS_MAX = 8_640_000_000_000_000  # the last moment a browser's Date can hold; a match with a later dart could not be saved
OP_CACHE_SIZE = 32
OP_ID_MAX = 64
GRACE_SECONDS = 120.0
CONFIRM_SECONDS = 10.0
HOLD_MAX_MS = 15000
CORRECT_SECONDS = 15.0
REACT_COOLDOWN_SECONDS = 3.0
SEND_SECONDS = 5.0  # an app that takes nothing of what it is sent for this long has gone (RoomsHub._hand_over)
MOMENT = 0.05       # seconds anybody waits for others to take what they are sent
LINES_MOST = 20     # live lines of one account, one for each screen it has open: with one more, the oldest goes
# A match against somebody you don't know has to have an end, whatever they do:
FREE_MS = 20_000       # with them gone for this long, you can leave it for nothing,
STALL_MS = 3 * 60_000  # and with no visit completed for this long, whoever is waiting can end it as if they had gone
REACT_CODES = frozenset({"nice", "180", "gg", "unlucky"})
CHAT_MAX_MESSAGES = 50
CHAT_MAX_CHARS = 200
CHAT_RATE_LIMIT = 10
CHAT_RATE_WINDOW = 10.0
RTC_SDP_MAX_CHARS = 16384
RTC_ICE_MAX_CHARS = 2048
RTC_SDP_MID_MAX_CHARS = 64
RTC_SDP_MLINE_MAX = 64
RTC_RATE_LIMIT = 120
RTC_RATE_WINDOW = 10.0
RTC_SOURCES = frozenset({"none", "cam", "multicam"})
RTC_ACTIVE_STATUSES = ("lobby", "playing", "confirming", "finished")
SNAP_MAX_BYTES = 60 * 1024
SNAP_MAX_PER_ROOM = 12
SNAP_RATE_LIMIT = 3
SNAP_RATE_WINDOW = 3.0
SNAP_TTL_SECONDS = 1800.0
_CHAT_WS_CTRL = re.compile(r"[\r\n\t]+")
_CHAT_CTRL = re.compile(r"[\x00-\x1f\x7f]")


class RoomError(Exception):
    """Base error for online room operations."""


NO_ROOM = "No room has that code. Check it with your friend: a room closes after 30 minutes with nothing happening."


class RoomNotFound(RoomError):
    """The room or invite code does not exist."""


class RoomForbidden(RoomError):
    """The account is not allowed to perform this action on the room."""


NOT_HERE = "Against a random opponent there are only the ready-made reactions: no messages, voice, camera or close-ups."


class RoomNotHere(RoomForbidden):
    """Something two who don't know each other are kept from (RoomsHub._not_here)."""
    code = "not_here"


class RoomConflict(RoomError):
    """The room's state or the account's active room prevents this action."""


class RoomInvalid(RoomError):
    """The request payload or event is malformed."""


class RoomRateLimited(RoomError):
    """The account exceeded a rate limit for room operations."""


class RoomPayloadTooLarge(RoomError):
    """The uploaded payload exceeds the allowed size limit."""


def _is_int(v) -> bool:
    return isinstance(v, int) and not isinstance(v, bool)


def _is_num(v) -> bool:
    return _is_int(v) or (isinstance(v, float) and math.isfinite(v))  # (isfinite fails on a whole number of 400 digits)


def validate_opts(opts: dict) -> dict:
    """A room's options as they came, or ValueError: plain names with a switch, a number or one plain word each.
    Which values a game offers is the app's to know (cleanRoomOpts in web/online.js)."""
    for key, v in opts.items():
        if not hoststore.plain_opt(key, v):
            raise ValueError("Invalid room option.")
    return opts


def _when(ev: dict) -> dict:
    """The event's time, if it says one: the length of a match is the time to its last."""
    ts = ev.get("ts")
    if ts is None:
        return {}
    if not _is_int(ts) or not (0 <= ts <= TS_MAX):
        raise ValueError("Invalid dart timestamp.")
    return {"ts": ts}


def validate_ev(ev: dict) -> dict:
    """Validate and sanitise a single engine.js log event, stripping unknown keys."""
    if not isinstance(ev, dict):
        raise ValueError("Event must be an object.")
    kind = ev.get("t")
    if kind == "dart":
        seg, mult = ev.get("seg"), ev.get("mult")
        if not _is_int(seg) or not (0 <= seg <= 20 or seg == 25):
            raise ValueError("Invalid dart segment.")
        if not _is_int(mult) or not (0 <= mult <= 3):
            raise ValueError("Invalid dart multiplier.")
        if seg == 0 and mult != 0:
            raise ValueError("Miss must have multiplier 0.")
        if seg != 0 and mult == 0:
            raise ValueError("Hit segment must have multiplier 1-3.")
        if seg == 25 and mult not in (1, 2):
            raise ValueError("Bull must have multiplier 1 or 2.")
        out = {"t": "dart", "seg": seg, "mult": mult}
        for axis in ("x", "y"):
            if axis in ev and ev[axis] is not None:
                val = ev[axis]
                if not _is_num(val) or not (-500 <= val <= 500):
                    raise ValueError(f"Invalid dart coordinate {axis}.")
                out[axis] = val
        out |= _when(ev)
        if "src" in ev and ev["src"] is not None:
            src = ev["src"]
            if not isinstance(src, str) or len(src) > SRC_MAX or not hoststore.OPT_WORD.fullmatch(src):
                raise ValueError("Invalid dart source.")
            out["src"] = src
        return out
    if kind == "next":
        out = {"t": "next"}
        if "force" in ev and ev["force"] is not None:
            if not isinstance(ev["force"], bool):
                raise ValueError("force must be a boolean.")
            out["force"] = ev["force"]
        return out | _when(ev)
    if kind == "bust":
        return {"t": "bust"} | _when(ev)
    if kind == "visit":
        total = ev.get("total")
        if not _is_int(total) or not (0 <= total <= 180):
            raise ValueError("Invalid visit total.")
        out = {"t": "visit", "total": total}
        if "darts" in ev and ev["darts"] is not None:
            darts = ev["darts"]
            if not _is_int(darts) or not (1 <= darts <= 3):
                raise ValueError("Invalid visit darts count.")
            out["darts"] = darts
        return out | _when(ev)
    raise ValueError("Unknown event type.")


def clean_input_mode(mode, has_cameras: bool) -> str:
    """Verify a player's claimed input badge against server-side camera state."""
    if mode == "multi-cam":
        return "multi-cam" if has_cameras else "manual"
    if mode == "phone-beta":
        return "phone-beta"
    return "manual"


def clean_chat_text(raw) -> str:
    """Sanitise a plain-text chat message, returning cleaned text or raising ValueError with an error code."""
    if not isinstance(raw, str):
        raise ValueError("invalid_chat")
    text = _CHAT_WS_CTRL.sub(" ", hoststore.whole_characters(raw))
    text = _CHAT_CTRL.sub("", text).strip()
    if not text:
        raise ValueError("invalid_chat")
    if len(text) > CHAT_MAX_CHARS:
        raise ValueError("chat_too_long")
    return text


# the messages with a holdUntil, graceUntil or expiresAt in them
TIMED = ("room.state", "room.resync", "room.ev", "room.correct.req", "room.rematch")


class RoomsHub:
    """Tracks live WebSocket room subscriptions and coordinates room actions."""

    def __init__(self, store: hoststore.Store, relay, ws_rate: int = 30,
                 grace_seconds: float = GRACE_SECONDS, confirm_seconds: float = CONFIRM_SECONDS,
                 correct_seconds: float = CORRECT_SECONDS, react_cooldown: float = REACT_COOLDOWN_SECONDS,
                 chat_rate: int = CHAT_RATE_LIMIT, chat_window: float = CHAT_RATE_WINDOW,
                 rtc_rate: int = RTC_RATE_LIMIT, rtc_window: float = RTC_RATE_WINDOW,
                 snap_rate: int = SNAP_RATE_LIMIT, snap_window: float = SNAP_RATE_WINDOW,
                 send_seconds: float = SEND_SECONDS):
        self.store = store
        self.relay = relay
        self.ws_rate = ws_rate
        self.grace_seconds = grace_seconds
        self.confirm_seconds = confirm_seconds
        self.correct_seconds = correct_seconds
        self.react_cooldown = react_cooldown
        self.chat_rate = chat_rate
        self.chat_window = chat_window
        self.rtc_rate = rtc_rate
        self.rtc_window = rtc_window
        self.snap_rate = snap_rate
        self.snap_window = snap_window
        self.send_seconds = send_seconds
        # Whether a block between these two also keeps their chat, reactions, voice, camera and close-ups apart
        # in a room they share ("playerBlock", features.py): host.create sets it. None: never.
        self.keeps_apart = None
        self.finder = None  # who is looking for a random opponent (matchmaking.Matchmaker, which puts itself here)
        self._subs: dict[str, dict[object, str]] = {}                # room_id -> {socket: account_id}
        self._sock_rooms: dict[object, set[str]] = {}                # socket -> {room_id, ...}
        self._act_times: dict[str, list[float]] = {}                 # account_id -> recent room.act timestamps
        self._leg_seq: dict[str, dict[str, int]] = {}
        self._op_cache: dict[str, OrderedDict[str, tuple[str, dict]]] = {}  # room_id -> opId -> (account_id, response)
        self._grace_tasks: dict[tuple[str, str], asyncio.Task] = {}  # (room_id, account_id) -> grace timer task
        self._confirm_tasks: dict[str, asyncio.Task] = {}            # room_id -> confirm timer task
        self._confirms: dict[str, dict[str, int | None]] = {}        # room_id -> {account_id: winner_seat}
        self._visit_state: dict[str, dict] = {}                      # room_id -> {visit_start, prev_visit; and see _stall}
        self._kept_visits: dict[str, dict] = {}                      # room_id -> what _keep_visit last saved
        self._holds: dict[str, dict] = {}                            # room_id -> {next_seat, until_ms, task}
        self._pending_corrections: dict[str, dict] = {}              # room_id -> pending correction dict
        self._react_times: dict[str, float] = {}                     # account_id -> last reaction timestamp
        self._rematch_votes: dict[str, set[str]] = {}                # room_id -> set of controller account_ids
        self._account_socks: dict[str, dict[object, None]] = {}      # account_id -> connected /ws sockets, the oldest first
        self._given_up = weakref.WeakSet()                           # lines that took nothing for SEND_SECONDS (_hand_over)
        self._going: set[asyncio.Task] = set()                       # what is being sent, or follows from it (_apart_from_this)
        self._presence_cache: dict[str, str] = {}                    # account_id -> last broadcast presence state
        self._chat: dict[str, deque[dict]] = {}                      # room_id -> ephemeral ring buffer of recent messages
        self._chat_times: dict[str, list[float]] = {}                # account_id -> recent room.chat timestamps
        self._rtc_state: dict[str, dict[str, dict]] = {}             # room_id -> {account_id: {audio, video, source}}
        self._rtc_times: dict[str, list[float]] = {}                 # account_id -> recent room.rtc.* timestamps
        self._snaps: dict[str, OrderedDict[str, dict]] = {}          # room_id -> snap_id -> ephemeral JPEG dict
        self._snap_times: dict[str, list[float]] = {}                # account_id -> recent snap upload timestamps

    def _keep_visit(self, room_id: str):
        """Saves where the visit under way began, and whose turn follows its pause: a restart loses the rest."""
        vs, hold = self._visit_state.get(room_id), self._holds.get(room_id)
        if vs is None:
            return
        visit = {"start": vs["visit_start"], "prev": vs.get("prev_visit"), "next": hold["next_seat"] if hold else None}
        if self._kept_visits.get(room_id) != visit:
            self.store.keep_visit(room_id, visit)
            self._kept_visits[room_id] = visit

    async def resume(self):
        """As the site starts: the rooms under way go on from where they were, and everybody in them is away until
        their app is back. In a match they all get the whole grace for that, whenever the site stopped, and a result
        waiting to be confirmed gets its timer."""
        for room, visit in self.store.rooms_under_way():
            room_id, changes = room["id"], {}
            in_match = room["status"] in ("playing", "confirming")
            if in_match and visit:
                vs = {"visit_start": visit["start"], "prev_visit": visit["prev"]}
                if visit["next"] is not None and room["status"] == "playing":  # the pause after a visit is over
                    vs = {"visit_start": len(room["log"]),
                          "prev_visit": {"seat": room["turnSeat"], "start": visit["start"], "end": len(room["log"])}}
                    changes["turn_seat"] = visit["next"]
                self._visit_state[room_id] = vs
            self._stall(room, room["status"])
            if in_match or self._in_bull(room):
                changes["seats"] = self._with_absent(
                    room_id, [{k: v for k, v in s.items() if k != "graceUntil"} for s in room["seats"]])
            else:
                changes["seats"] = [{**s, "connected": False} for s in room["seats"]]
            room = self.store.update_room(room_id, updated=room["updated"], **changes)
            self._keep_visit(room_id)
            watch = fixtures.watcher(room)
            if watch:
                for account_id in self._controllers(room):
                    watch.gone(self.store, room, account_id, restarted=True)
            if room["status"] == "confirming":
                self._start_confirm_timer(room_id)

    async def close(self):
        """Cancel all pending grace, confirmation, hold, and correction timer tasks."""
        tasks = (
            list(self._grace_tasks.values())
            + list(self._confirm_tasks.values())
            + [h["task"] for h in self._holds.values() if h.get("task") is not None]
            + [c["task"] for c in self._pending_corrections.values() if c.get("task") is not None]
            + (self.finder.close() if self.finder is not None else [])
            + list(self._going)
        )
        self._grace_tasks.clear()
        self._confirm_tasks.clear()
        self._confirms.clear()
        self._holds.clear()
        self._pending_corrections.clear()
        self._visit_state.clear()
        self._react_times.clear()
        self._rematch_votes.clear()
        self._account_socks.clear()
        self._presence_cache.clear()
        self._chat.clear()
        self._chat_times.clear()
        self._rtc_state.clear()
        self._rtc_times.clear()
        self._snaps.clear()
        self._snap_times.clear()
        for t in tasks:
            t.cancel()
        if tasks:
            await asyncio.gather(*tasks, return_exceptions=True)

    # ---------- helpers ----------
    def _has_cameras(self, account_id: str) -> bool:
        return self.relay.cameras(account_id) > 0

    def _account_connected_in(self, room_id: str, account_id: str) -> bool:
        return any(aid == account_id for aid in self._subs.get(room_id, {}).values())

    @staticmethod
    def _max_seats(game_id: str) -> int:
        return GAME_MAX_SEATS.get(game_id, MAX_SEATS)

    @staticmethod
    def _normalize_opts(game_id: str, opts: dict | None) -> dict:
        out = dict(opts) if isinstance(opts, dict) else {}
        if game_id == "zombies":
            out["pace"] = "turn"
            out.setdefault("rules", 1)
        return out

    @staticmethod
    def _is_member(room: dict, account_id: str) -> bool:
        return room["hostId"] == account_id or any(
            s.get("controllerAccountId") == account_id for s in room["seats"]
        )

    @staticmethod
    def _clean_name(display_name: str | None, fallback: str) -> str:
        if display_name is None or not str(display_name).strip():
            return fallback
        try:
            return hoststore.clean_nickname(str(display_name))
        except ValueError as e:
            raise RoomInvalid(str(e))

    def _allow_act(self, account_id: str) -> bool:
        now = time.time()
        recent = [t for t in self._act_times.get(account_id, []) if now - t < 60]
        if len(recent) >= self.ws_rate:
            self._act_times[account_id] = recent
            return False
        self._act_times[account_id] = recent + [now]
        return True

    def _allow_chat(self, account_id: str) -> bool:
        now = time.time()
        recent = [t for t in self._chat_times.get(account_id, []) if now - t < self.chat_window]
        if len(recent) >= self.chat_rate:
            self._chat_times[account_id] = recent
            return False
        self._chat_times[account_id] = recent + [now]
        return True

    def _allow_rtc(self, account_id: str) -> bool:
        now = time.time()
        recent = [t for t in self._rtc_times.get(account_id, []) if now - t < self.rtc_window]
        if len(recent) >= self.rtc_rate:
            self._rtc_times[account_id] = recent
            return False
        self._rtc_times[account_id] = recent + [now]
        return True

    def _allow_snap(self, account_id: str) -> bool:
        now = time.time()
        recent = [t for t in self._snap_times.get(account_id, []) if now - t < self.snap_window]
        if len(recent) >= self.snap_rate:
            self._snap_times[account_id] = recent
            return False
        self._snap_times[account_id] = recent + [now]
        return True

    async def _send_to_room_account(self, room_id: str, account_id: str, message: dict):
        payload = json.dumps(message)
        await self._hand_over([(sock, payload) for sock, aid in self._subs.get(room_id, {}).items() if aid == account_id])

    async def _clear_rtc_peer(self, room_id: str, account_id: str, broadcast: bool = True):
        peers = self._rtc_state.get(room_id)
        if not peers or account_id not in peers:
            return
        peers.pop(account_id, None)
        if not peers:
            self._rtc_state.pop(room_id, None)
        if broadcast:
            await self._broadcast(room_id, {
                "type": "room.rtc.state",
                "roomId": room_id,
                "fromAccountId": account_id,
                "audio": False,
                "video": False,
                "source": "none",
            })

    def _detach_socket(self, room_id: str, socket):
        subs = self._subs.get(room_id)
        if subs is not None:
            subs.pop(socket, None)
            if not subs:
                self._subs.pop(room_id, None)
        rooms = self._sock_rooms.get(socket)
        if rooms is not None:
            rooms.discard(room_id)
            if not rooms:
                self._sock_rooms.pop(socket, None)

    def _detach_account(self, room_id: str, account_id: str):
        for sock, aid in list(self._subs.get(room_id, {}).items()):
            if aid == account_id:
                self._detach_socket(room_id, sock)

    def _cancel_grace(self, room_id: str, account_id: str):
        task = self._grace_tasks.pop((room_id, account_id), None)
        if task is not None and not task.done():
            task.cancel()

    def _cancel_confirm(self, room_id: str):
        task = self._confirm_tasks.pop(room_id, None)
        if task is not None and not task.done():
            task.cancel()

    def _cancel_hold(self, room_id: str):
        hold = self._holds.pop(room_id, None)
        if hold is not None:
            task = hold.get("task")
            if task is not None and not task.done():
                task.cancel()

    def _correction_over(self, room_id: str) -> dict | None:
        """The request that waited for an answer waits no more. Nobody could throw for as long as it did, so the player
        whose turn it is has that much longer for their visit (_stall)."""
        pending, vs = self._pending_corrections.pop(room_id, None), self._visit_state.get(room_id) or {}
        if pending is not None and "since" in vs:
            vs["since"] += db.now_ms() - pending["asked"]
        return pending

    def _cancel_correction(self, room_id: str):
        pending = self._correction_over(room_id)
        if pending is not None:
            task = pending.get("task")
            if task is not None and not task.done():
                task.cancel()

    def _cancel_room_timers(self, room_id: str):
        for key in [k for k in self._grace_tasks if k[0] == room_id]:
            self._cancel_grace(*key)
        self._cancel_confirm(room_id)
        self._cancel_hold(room_id)
        self._cancel_correction(room_id)
        self._confirms.pop(room_id, None)

    def _clear_room(self, room_id: str):
        for sock in list(self._subs.get(room_id, {})):
            self._detach_socket(room_id, sock)
        self._cancel_room_timers(room_id)
        self._leg_seq.pop(room_id, None)
        self._op_cache.pop(room_id, None)
        self._visit_state.pop(room_id, None)
        self._kept_visits.pop(room_id, None)
        self._rematch_votes.pop(room_id, None)
        self._chat.pop(room_id, None)
        self._rtc_state.pop(room_id, None)
        self._snaps.pop(room_id, None)

    @staticmethod
    def _snap_meta(entry: dict) -> dict:
        return {
            "snapId": entry["id"],
            "slot": entry["slot"],
            "seq": entry["seq"],
            "fromSeat": entry["fromSeat"],
            "fromAccountId": entry["fromAccountId"],
            "visitStart": entry["visitStart"],
            "seg": entry["seg"],
            "mult": entry["mult"],
            "x": entry["x"],
            "y": entry["y"],
            "ts": entry["ts"],
        }

    def _visible_snaps(self, room: dict, visit_start: int, prev_visit: dict | None) -> list[dict]:
        room_id = room["id"]
        buf = self._snaps.get(room_id)
        if not buf:
            return []
        now = time.time()
        for sid in [k for k, v in buf.items() if now - v["created"] > SNAP_TTL_SECONDS]:
            buf.pop(sid, None)
        if not buf:
            self._snaps.pop(room_id, None)
            return []
        status = room["status"]
        if status not in ("playing", "confirming"):
            return []
        log = room["log"]
        dart_count = sum(1 for e in log[visit_start:] if isinstance(e, dict) and e.get("t") == "dart")
        if status == "playing" and dart_count > 0:
            target_seat = room["turnSeat"]
            return [
                self._snap_meta(e)
                for e in buf.values()
                if e["fromSeat"] == target_seat and e["visitStart"] == visit_start and e["slot"] < dart_count
            ]
        if status == "confirming" and dart_count > 0:
            target_seat = room["winnerSeat"] if room.get("winnerSeat") is not None else room["turnSeat"]
            return [
                self._snap_meta(e)
                for e in buf.values()
                if e["fromSeat"] == target_seat and e["visitStart"] == visit_start and e["slot"] < dart_count
            ]
        if prev_visit is not None and len(log) == visit_start:
            return [
                self._snap_meta(e)
                for e in buf.values()
                if e["fromSeat"] == prev_visit["seat"] and e["visitStart"] == prev_visit["start"]
            ]
        return []

    def _enrich_room(self, room: dict, viewer: str | None = None) -> dict:
        room_id = room["id"]
        bull = room.get("bull")
        if bull and viewer is not None:
            mine = self.store.bull_held(room_id).get(viewer)
            if mine is not None:
                bull = {**bull, "mine": mine}  # their own dart, back after a reload
                room = {**room, "bull": bull}
        vs = self._visit_state.get(room_id)
        visit_start = vs["visit_start"] if vs is not None else len(room["log"])
        prev_visit = dict(vs["prev_visit"]) if (vs is not None and vs.get("prev_visit")) else None
        hold = self._holds.get(room_id)
        hold_until = hold["until_ms"] if hold is not None else None
        pending = self._pending_corrections.get(room_id)
        pending_out = None
        if pending is not None:
            pending_out = {
                "reqId": pending["req_id"],
                "fromSeat": pending["from_seat"],
                "index": pending["index"],
                "ev": pending["ev"],
                "oldEv": pending["old_ev"],
                "expiresAt": pending["expires_at"],
            }
        rematch_out = None
        if room["status"] == "finished":
            votes = self._rematch_votes.get(room_id)
            if votes:
                rematch_out = {
                    "votes": sorted(votes),
                    "needed": len(self._controllers(room)),
                    "declined": False,
                    "fromSeat": None,
                }
        unseen = {a for pair in self._apart(room) if viewer in pair for a in pair} - {viewer} if viewer else set()
        if room["status"] == "playing" and fixtures.is_random(room):
            room = {**room, "seats": [s if (free := self._free_from(s)) is None else {**s, "leaveFreeAt": free}
                                      for s in room["seats"]]}
        leg_done = None  # with a player away: whether ending the match now has a winner (_abandon)
        if room["status"] == "playing" and self._two_boards(room) and any(not s.get("connected") for s in room["seats"]):
            leg_done = self.store.leg_completed(room)
        return {
            **room,
            "legDone": leg_done,
            "holdUntil": hold_until,
            "visitStart": visit_start,
            "prevVisit": prev_visit,
            "pendingCorrection": pending_out,
            "rematch": rematch_out,
            "chat": [m for m in self._chat.get(room_id, ()) if m["fromAccountId"] not in unseen],
            "rtcPeers": {aid: dict(st) for aid, st in self._rtc_state.get(room_id, {}).items() if aid not in unseen},
            "snaps": [s for s in self._visible_snaps(room, visit_start, prev_visit) if s["fromAccountId"] not in unseen],
            **self._stall(room, room["status"]),
            **(watch.extra(self.store, room) if (watch := fixtures.watcher(room)) else {}),
        }

    # ---------- a match against somebody you don't know has an end, whatever they do ----------
    def _long_gone_at(self, seat: dict) -> int | None:
        """When the one in this seat has been gone for FREE_MS. None: they are there."""
        if seat.get("connected") or not isinstance(seat.get("graceUntil"), int):
            return None
        return seat["graceUntil"] - int(self.grace_seconds * 1000) + FREE_MS

    def _free_from(self, seat: dict) -> int | None:
        """From when on the other player can leave for nothing, as the one in this seat has gone. None: they are there,
        or had waited that long for the other one themselves (_gone_first)."""
        return None if seat.get("waited") else self._long_gone_at(seat)

    def _long_gone(self, room: dict, account_id: str) -> str | None:
        """The other player of a random match, once account_id can leave it for nothing. (Not if account_id has itself
        been gone for even longer: then it was the other one who waited.)"""
        if not fixtures.is_random(room):
            return None
        free = {s.get("controllerAccountId"): self._free_from(s) for s in room["seats"]}
        mine = free.pop(account_id, None)
        return next((aid for aid, at in free.items()
                     if at is not None and at <= db.now_ms() and (mine is None or at <= mine)), None)

    def _gone_first(self, room: dict) -> str | None:
        """Who has left a random match that nobody pressed Leave in: they were gone for FREE_MS, then the other one, who
        had waited for them, went too (`waited`, socket_left), and hasn't come back within as long. Closing the app is as good
        as Leave there. So whoever goes can't come back to a match the other has given up, and leave them with it."""
        if room["status"] != "playing" or not fixtures.is_random(room):
            return None
        for seat, other in zip(room["seats"], reversed(room["seats"])):
            at = self._long_gone_at(seat) if seat.get("waited") else None
            if at is not None and at <= db.now_ms():
                return other["controllerAccountId"]
        return None

    def _stall(self, room: dict, status: str) -> dict:
        """For the apps in a random match under way: {"stalledAt": from when on the player waiting can end it}.
        The time begins with every visit, and anew when the site starts."""
        if status != "playing" or not fixtures.is_random(room):
            return {}
        vs = self._visit_state.setdefault(room["id"], {"visit_start": len(room["log"]), "prev_visit": None})
        if vs.get("timed") != vs["visit_start"]:  # (earlier than it was: a correction both agreed to gave the turn back)
            vs["timed"], vs["since"] = vs["visit_start"], db.now_ms()
        return {"stalledAt": vs["since"] + STALL_MS}

    async def _has_stalled(self, room: dict, account_id: str) -> bool:
        """Whether the player whose turn it is has kept account_id waiting for so long that it can end the match."""
        at = self._stall(room, room["status"]).get("stalledAt")
        if at is None or db.now_ms() < at or room["seats"][room["turnSeat"]].get("controllerAccountId") == account_id:
            return False
        if room["id"] in self._pending_corrections:
            return False  # account_id's own, and they can't throw before it is answered
        if room["id"] in self._holds:  # they have thrown, and are looking it over: long enough. It is account_id's turn
            await self._commit_hold(room["id"])
            return False
        return True

    def _cache_op(self, room_id: str, op_id: str, account_id: str, msg: dict):
        cache = self._op_cache.setdefault(room_id, OrderedDict())
        cache[op_id] = (account_id, msg)
        cache.move_to_end(op_id)
        while len(cache) > OP_CACHE_SIZE:
            cache.popitem(last=False)

    def _start_hold_timer(self, room_id: str, next_seat: int, hold_ms: int):
        self._cancel_hold(room_id)
        until_ms = db.now_ms() + hold_ms
        task = asyncio.create_task(self._hold_timeout(room_id, hold_ms / 1000.0))
        self._holds[room_id] = {"next_seat": next_seat, "until_ms": until_ms, "task": task}

    async def _hold_timeout(self, room_id: str, delay_s: float):
        try:
            await asyncio.sleep(delay_s)
        except asyncio.CancelledError:
            return
        await self._commit_hold(room_id)

    async def _commit_hold(self, room_id: str):
        hold = self._holds.pop(room_id, None)
        if hold is None:
            return
        task = hold.get("task")
        if task is not None and not task.done() and task is not asyncio.current_task():
            task.cancel()
        room = self.store.room(room_id)
        if room is None or room["status"] != "playing":
            return
        vs = self._visit_state.setdefault(room_id, {"visit_start": len(room["log"]), "prev_visit": None})
        vs["prev_visit"] = {"seat": room["turnSeat"], "start": vs["visit_start"], "end": len(room["log"])}
        vs["visit_start"] = len(room["log"])
        room = self.store.update_room(room_id, turn_seat=hold["next_seat"])
        self._keep_visit(room_id)
        if room is not None:
            await self._broadcast_state(room)

    async def _correct_timeout(self, room_id: str, req_id: str):
        try:
            await asyncio.sleep(self.correct_seconds)
        except asyncio.CancelledError:
            return
        pending = self._pending_corrections.get(room_id)
        if pending is None or pending["req_id"] != req_id:
            return
        self._correction_over(room_id)
        await self._refuse_correction(room_id, req_id, reason="timeout")

    async def _refuse_correction(self, room_id: str, req_id: str, **why):
        """Said no to, or not answered. Between two who don't know each other that is that until another visit has been
        completed: while a request stands the other can't score, and one after another would keep them from it for good."""
        vs = self._visit_state.get(room_id)
        if vs is not None:
            vs["refused"] = vs["visit_start"]
        await self._broadcast(room_id, {
            "type": "room.correct.res",
            "roomId": room_id,
            "reqId": req_id,
            "accepted": False,
            **why,
        })
        room = self.store.room(room_id)
        if room is not None and fixtures.is_random(room):
            await self._broadcast_state(room)  # (from when on the turn can be ended now, see _correction_over)

    @staticmethod
    def _controllers(room: dict) -> set[str]:
        return {s["controllerAccountId"] for s in room["seats"] if isinstance(s, dict) and s.get("controllerAccountId")}

    @staticmethod
    def _account_in_grace(room: dict, account_id: str, now_ms: int) -> bool:
        seats = [s for s in room["seats"] if isinstance(s, dict) and s.get("controllerAccountId") == account_id]
        if not seats:
            return False
        if any(s.get("connected") for s in seats):
            return False
        return any(isinstance(s.get("graceUntil"), int) and s["graceUntil"] > now_ms for s in seats)

    @staticmethod
    def _account_past_grace(room: dict, account_id: str, now_ms: int) -> bool:
        seats = [s for s in room["seats"] if isinstance(s, dict) and s.get("controllerAccountId") == account_id]
        if not seats or any(s.get("connected") for s in seats):
            return False
        return any(isinstance(s.get("graceUntil"), int) and s["graceUntil"] <= now_ms for s in seats)

    def _start_grace_timer(self, room_id: str, account_id: str):
        key = (room_id, account_id)
        if key in self._grace_tasks and not self._grace_tasks[key].done():
            return
        self._grace_tasks[key] = asyncio.create_task(self._grace_timeout(room_id, account_id))

    async def _grace_timeout(self, room_id: str, account_id: str):
        try:
            await asyncio.sleep(self.grace_seconds)
        except asyncio.CancelledError:
            return
        self._grace_tasks.pop((room_id, account_id), None)
        if self._account_connected_in(room_id, account_id):
            return
        room = self.store.room(room_id)
        if room is None:
            return
        if room["status"] == "confirming":
            now_ms = db.now_ms()
            confirmed = self._confirms.get(room_id, {})
            unconfirmed = [aid for aid in self._controllers(room) if aid not in confirmed]
            still_waiting = any(
                self._account_connected_in(room_id, aid) or self._account_in_grace(room, aid, now_ms)
                for aid in unconfirmed
            )
            if not still_waiting:
                self._cancel_confirm(room_id)
                self._confirms.pop(room_id, None)
                self._snaps.pop(room_id, None)
                room = self.store.update_room(room_id, status="finished", code=None)
                if room is not None:
                    await self._broadcast_state(room)
                    await self._sync_room_presence(room)
        elif (first := self._gone_first(room)) is not None:
            await self.end_as_left(room, first, "away")
        elif room["status"] == "playing" or self._in_bull(room):
            await self._broadcast_state(room)

    def _start_confirm_timer(self, room_id: str):
        self._cancel_confirm(room_id)
        self._confirm_tasks[room_id] = asyncio.create_task(self._confirm_timeout(room_id))

    async def _confirm_timeout(self, room_id: str):
        try:
            await asyncio.sleep(self.confirm_seconds)
        except asyncio.CancelledError:
            return
        self._confirm_tasks.pop(room_id, None)
        room = self.store.room(room_id)
        if room is None or room["status"] != "confirming":
            return
        now_ms = db.now_ms()
        confirmed = self._confirms.get(room_id, {})
        unconfirmed = [aid for aid in self._controllers(room) if aid not in confirmed]
        if unconfirmed and all(
            not self._account_connected_in(room_id, aid)
            and self._account_in_grace(room, aid, now_ms)
            and (room_id, aid) in self._grace_tasks
            for aid in unconfirmed
        ):
            # Defer finalization to the disconnected opponent's grace timer (or restart if they reconnect).
            return
        self._confirms.pop(room_id, None)
        self._snaps.pop(room_id, None)
        for key in [k for k in self._grace_tasks if k[0] == room_id]:
            self._cancel_grace(*key)
        room = self.store.update_room(room_id, status="finished", code=None)
        if room is not None:
            await self._broadcast_state(room)
            await self._sync_room_presence(room)

    @staticmethod
    def _wire(message: dict) -> str:
        """As sent: with the site's own time where there are deadlines in it, so that an app whose clock is
        wrong can read them (web/online.js onOurClock)."""
        return json.dumps({**message, "now": db.now_ms()} if message["type"] in TIMED else message)

    async def _hand_over(self, letters: list[tuple[object, str]]) -> list[bool]:
        """Sends each of these lines its text, all at once. An app that reads slowly, or has stopped (on purpose, or its
        phone sleeps), must not hold up the others in its room: after a moment it is left to take it in its own time.
        False: that line is closed, or given up."""
        tasks = [self._apart_from_this(self._hand(sock, text)) for sock, text in letters]
        if tasks:
            await asyncio.wait(tasks, timeout=MOMENT)
        return [not task.done() or not task.cancelled() and task.result() for task in tasks]

    async def _hand(self, sock, text: str) -> bool:
        if sock not in self._given_up:
            try:
                async with asyncio.timeout(self.send_seconds):
                    await sock.send_text(text)
                return True
            except TimeoutError:
                self._give_up(sock)
            except Exception:
                pass  # its line is closed: socket_left, which follows, has to find it where it was to mark its seat as gone
        return False

    def _give_up(self, sock):
        """This line counts as closed from here on. The host closes it once its app says something again (host.py
        ws_endpoint), and that app then connects anew and is told all of it."""
        self._given_up.add(sock)
        for account_id in [aid for aid, socks in self._account_socks.items() if sock in socks]:
            self._apart_from_this(self.socket_left(account_id, sock))

    def gave_up(self, sock) -> bool:
        return sock in self._given_up

    def _apart_from_this(self, work) -> asyncio.Task:
        """Started, and not waited for."""
        task = asyncio.create_task(work)
        self._going.add(task)
        task.add_done_callback(self._going.discard)
        return task

    async def _send(self, socket, message: dict) -> bool:
        if message.get("type") == "room.resync":
            self.store.count("connection.resync")
        return (await self._hand_over([(socket, self._wire(message))]))[0]

    async def _broadcast(self, room_id: str, message: dict):
        payload = self._wire(message)
        await self._hand_over([(sock, payload) for sock in self._subs.get(room_id, {})])

    # ---------- a block between two players of one room (onlinesafety.py) ----------
    def _apart(self, room: dict) -> set[frozenset]:
        """The pairs in the room, or in its chat, who are to see and hear nothing of each other but the match."""
        if self.keeps_apart is None:
            return set()
        ids = self._controllers(room) | {m["fromAccountId"] for m in self._chat.get(room["id"], ())}
        return {pair for pair in self.store.blocks_among(ids) if self.keeps_apart(*pair)}

    async def _broadcast_from(self, room: dict, sender: str, message: dict):
        """As _broadcast, but not to anybody with a block between them and the sender."""
        apart = self._apart(room)
        if not apart:
            return await self._broadcast(room["id"], message)
        payload = self._wire(message)
        await self._hand_over([(sock, payload) for sock, aid in self._subs.get(room["id"], {}).items()
                               if frozenset((aid, sender)) not in apart])

    async def blocked(self, account_id: str, other_id: str):
        """A block was just made: in every room they share, each one's voice and camera go off for the other.
        A call already up runs between their two devices, not through here: "apart" has each app close it for good."""
        off = {"type": "room.rtc.state", "audio": False, "video": False, "source": "none", "apart": True}
        for room_id in list(self._subs):
            room = self.store.room(room_id)
            if room is None or frozenset((account_id, other_id)) not in self._apart(room):
                continue
            if fixtures.is_random(room):  # nothing passes between them there but the match, so nothing has to go off:
                await self._send_to_room_account(room_id, account_id, {**off, "roomId": room_id, "fromAccountId": other_id})
                continue  # and the other isn't to find out
            for to, of in ((account_id, other_id), (other_id, account_id)):
                await self._send_to_room_account(room_id, to, {**off, "roomId": room_id, "fromAccountId": of})
            watch = fixtures.watcher(room)
            if watch and room["status"] in hoststore.ACTIVE_ROOM_STATUSES:
                watch.apart(self.store, room)
            await self._broadcast_state(room)

    async def suspended(self, account_id: str):
        """Out of the room it is in, as if by the button, and out of sight in those that are over."""
        if self.finder is not None:
            self.finder.drop(account_id)
        room = self.store.active_room_for(account_id)
        if room is not None:
            await self.leave_room(account_id, room["id"])
        for room_id in [r for r, subs in self._subs.items() if account_id in subs.values()]:
            self._detach_account(room_id, account_id)
            await self._clear_rtc_peer(room_id, account_id)
            await self._lapse_rematch(room_id, account_id)
        await self._send_to_account(account_id, {"type": "account"})  # (the app asks again what it may do)

    async def _broadcast_state(self, room: dict):
        if not self._in_bull(room) and not self._apart(room):
            await self._broadcast(room["id"], {"type": "room.state", "room": self._enrich_room(room)})
            return
        # each sees only their own hidden dart, and nothing of somebody blocked
        await self._hand_over([(sock, self._wire({"type": "room.state", "room": self._enrich_room(room, aid)}))
                               for sock, aid in self._subs.get(room["id"], {}).items()])

    @staticmethod
    def _in_bull(room: dict | None) -> bool:
        """A lobby whose players are throwing for the bull: the match is set, but not under way."""
        return bool(room and room["status"] == "lobby" and room.get("bull") and not room["bull"].get("done"))

    # ---------- friend presence & invites ----------
    async def _send_to_account(self, account_id: str, message: dict):
        await self._send_to_accounts([account_id], message)

    async def _send_to_accounts(self, account_ids, message: dict):
        payload = json.dumps(message)
        lines = [(aid, sock) for aid in account_ids for sock in self._account_socks.get(aid, ())]
        for (aid, sock), taken in zip(lines, await self._hand_over([(sock, payload) for _, sock in lines])):
            if not taken:
                self._forget_line(aid, sock)

    def _forget_line(self, account_id: str, sock):
        socks = self._account_socks.get(account_id, {})
        socks.pop(sock, None)
        if not socks:
            self._account_socks.pop(account_id, None)

    def presence_of(self, account_id: str) -> str:
        """Honest live presence for an account: 'offline', 'online', 'in_lobby', or 'in_game'."""
        if not self._account_socks.get(account_id):
            return "offline"
        room = self.store.active_room_for(account_id)
        if room is None:
            return "online"
        if room["status"] in ("playing", "confirming"):
            return "in_game"
        if room["status"] == "lobby":
            return "in_lobby"
        return "online"

    async def _sync_presence(self, account_id: str):
        state = self.presence_of(account_id)
        if self._presence_cache.get(account_id) == state:
            return
        self._presence_cache[account_id] = state
        await self._send_to_accounts(self.store.accepted_friend_ids(account_id),
                                     {"type": "presence", "accountId": account_id, "state": state})

    async def _sync_room_presence(self, room: dict | None, extra_accounts=()):
        if room is None:
            return
        ids = set(self._controllers(room))
        if room.get("hostId"):
            ids.add(room["hostId"])
        ids.update(extra_accounts)
        for aid in ids:
            await self._sync_presence(aid)

    async def socket_joined(self, account_id: str, socket):
        socks = self._account_socks.setdefault(account_id, {})
        socks[socket] = None
        for oldest in list(socks)[:-LINES_MOST]:
            self._give_up(oldest)
        await self._sync_presence(account_id)

    async def notify_friends_accepted(self, id_a: str, id_b: str):
        state_a = self.presence_of(id_a)
        state_b = self.presence_of(id_b)
        self._presence_cache[id_a] = state_a
        self._presence_cache[id_b] = state_b
        await self._send_to_account(id_b, {"type": "presence", "accountId": id_a, "state": state_a})
        await self._send_to_account(id_a, {"type": "presence", "accountId": id_b, "state": state_b})

    async def notify_friend_removed(self, id_a: str, id_b: str):
        # Future presence updates query accepted_friend_ids() directly so neither receives updates.
        return None

    async def invite_friend(self, account: dict, room_id: str, target_id: str) -> bool:
        """Invite an accepted friend to a lobby room. Silently drops if blocked."""
        room = self.store.room(room_id)
        if room is None:
            raise RoomNotFound("Room not found.")
        if not self._is_member(room, account["id"]):
            raise RoomForbidden("You are not in this room.")
        if room["status"] != "lobby" or self._in_bull(room):
            raise RoomConflict("Invites can only be sent from a lobby.")
        if "fixture" in room["opts"]:
            raise RoomConflict(f"This is a {fixtures.kind_of(room) or 'tournament'} match: its players are set.")
        target_id = hoststore.whole_characters(target_id)
        rel = self.store.friendship(account["id"], target_id)
        if rel is not None and rel["status"] == "blocked":
            return True  # silent drop: never reveal block status
        if rel is None or rel["status"] != "accepted":
            raise RoomForbidden("You can only invite accepted friends.")
        if self._blocked_from(room, target_id):
            return True  # (somebody else in the room and they have a block between them: the same silence)
        if self.store.add_invite(room["id"], target_id, account["id"]):  # (not one asked again)
            self.store.count("invite.room.sent")
        await self._send_to_account(target_id, {
            "type": "invite",
            "roomId": room["id"],
            "code": room["code"],
            "from": {"accountId": account["id"], "nickname": account["nickname"]},
            "gameId": room["gameId"],
        })
        return True

    async def decline_invite(self, account: dict, room_id: str) -> bool:
        """The invitee turns an invite down: tell the room's host. Only a pending invite counts."""
        room = self.store.room(room_id)
        if room is None:
            raise RoomNotFound("Room not found.")
        sender = self.store.take_invite(room["id"], account["id"])
        if sender is None:
            raise RoomForbidden("No pending invitation.")
        self.store.count("invite.room.declined")
        if not self.store.are_friends(account["id"], sender):
            return True  # blocked or removed since: nothing of theirs reaches the one who asked
        await self._send_to_account(sender, {
            "type": "invite-declined",
            "from": {"nickname": account["nickname"]},
        })
        return True

    def pending_invites(self, account_id: str) -> list[dict]:
        """The invites this account can still answer, newest first (the bell). One from somebody who
        is no longer an accepted friend (blocked, removed), or to a room with a blocked player in it,
        is never shown."""
        out = []
        for invite in self.store.invites_to(account_id):
            room_id, sender = invite["room_id"], invite["from_id"]
            room = self.store.room(room_id)
            if room is None or room["status"] != "lobby" or self._in_bull(room):
                self.store.take_invite(room_id, account_id)
                continue
            rel = self.store.friendship(account_id, sender)
            if self._is_member(room, account_id) or rel is None or rel["status"] != "accepted" \
                    or self._blocked_from(room, account_id):
                continue
            out.append({"roomId": room_id, "code": room["code"], "gameId": room["gameId"], "opts": room["opts"],
                        "from": {"accountId": sender, "nickname": invite["nickname"]},
                        "sentAt": invite["sent"]})
        return out

    async def _end_invites(self, room_id: str, why: str, sender: str | None = None):
        """The room started or closed: tell everyone still holding an invite to it (`sender`: only
        those this player sent, who has left the room)."""
        for account_id in self.store.end_invites(room_id, sender):
            await self._send_to_account(account_id, {"type": "invite-gone", "roomId": room_id, "why": why})

    # ---------- HTTP lifecycle ----------
    async def create_room(self, account: dict, game_id: str, opts: dict | None = None,
                          display_name: str | None = None, input_mode: str | None = None) -> dict:
        if not isinstance(game_id, str) or not GAME_ID.fullmatch(game_id) or game_id not in seo.GAMES:
            raise RoomInvalid("Invalid game id.")
        opts = {} if opts is None else opts
        if not isinstance(opts, dict):
            raise RoomInvalid("Room options must be an object.")
        try:
            validate_opts(opts)
        except ValueError as e:
            raise RoomInvalid(str(e))
        opts = self._normalize_opts(game_id, opts)
        opts.pop("fixture", None)  # only the host marks a room as a fixture's (fixtures.py)
        if self.store.active_room_for(account["id"]) is not None:
            raise RoomConflict("You are already in an active room.")
        name = self._clean_name(display_name, account["nickname"])
        mode = clean_input_mode(input_mode, self._has_cameras(account["id"]))
        seats = [{
            "seat": 0,
            "controllerAccountId": account["id"],
            "displayName": name,
            "isGuest": False,
            "inputMode": mode,
            "ready": False,
            "connected": False,
        }]
        try:
            room = self.store.create_room(account["id"], game_id, opts, seats)
        except ValueError as e:
            raise RoomInvalid(str(e))
        await self._sync_presence(account["id"])
        return room

    def _blocked_from(self, room: dict, account_id: str) -> bool:
        """Whether this account and anybody seated in the room have a block between them. Either way
        round, as for invites: the store keeps only the first of two people who block each other."""
        seated = {s.get("controllerAccountId") for s in room["seats"]} | {room["hostId"]}
        return any((self.store.friendship(account_id, other) or {}).get("status") == "blocked" for other in seated)

    async def join_room(self, account: dict, code: str, display_name: str | None = None,
                        input_mode: str | None = None) -> dict:
        room = self.store.room_by_code(code)
        if room is None:
            raise RoomNotFound(NO_ROOM)
        if self._is_member(room, account["id"]):
            if room["status"] in hoststore.ACTIVE_ROOM_STATUSES:
                return room
            raise RoomConflict("This room is no longer open.")
        if self._blocked_from(room, account["id"]):
            raise RoomNotFound(NO_ROOM)  # as for a code nobody has: never reveal block status
        if room["status"] != "lobby" or self._in_bull(room):
            raise RoomConflict("This match has already started.")
        active = self.store.active_room_for(account["id"])
        if active is not None and active["id"] != room["id"]:
            raise RoomConflict("You are already in another active room.")
        if len(room["seats"]) >= self._max_seats(room["gameId"]):
            raise RoomConflict("This room is full.")
        name = self._clean_name(display_name, account["nickname"])
        mode = clean_input_mode(input_mode, self._has_cameras(account["id"]))
        seats = list(room["seats"])
        seats.append({
            "seat": len(seats),
            "controllerAccountId": account["id"],
            "displayName": name,
            "isGuest": False,
            "inputMode": mode,
            "ready": False,
            "connected": self._account_connected_in(room["id"], account["id"]),
        })
        room = self.store.update_room(room["id"], seats=seats)
        if self.store.take_invite(room["id"], account["id"]):
            self.store.count("invite.room.accepted")
        await self._broadcast_state(room)
        await self._sync_presence(account["id"])
        return room

    def glance(self, code: str) -> dict | None:
        """What someone holding a code may be told before signing in, as an invite's link preview does
        (seo.invite_page): the game and its format. No names, no ids, and nothing the host typed. None: nothing
        to join there, whether it has started, is full, has closed or never was."""
        room = self.store.room_by_code(code)
        if (room is None or room["status"] != "lobby" or self._in_bull(room) or "fixture" in room["opts"]
                or len(room["seats"]) >= self._max_seats(room["gameId"])):
            return None
        given, opts = room["opts"], {}
        if room["gameId"] == "x01" and type(given.get("start")) is int and given["start"] in (301, 501, 701):
            opts["start"] = given["start"]
        for key in ("legs", "sets"):
            if type(given.get(key)) is int and 1 <= given[key] <= 99:
                opts[key] = given[key]
        return {"hostId": room["hostId"], "game": room["gameId"] if room["gameId"] in seo.GAMES else "", "opts": opts}

    async def get_room(self, account_id: str, room_id: str) -> dict:
        room = self.store.room(room_id)
        if room is None:
            raise RoomNotFound("Room not found.")
        if not self._is_member(room, account_id):
            raise RoomForbidden("You are not in this room.")
        return self._enrich_room(room, account_id)

    async def manage_seats(self, account: dict, room_id: str, action: str,
                           display_name: str | None = None, seat_index: int | None = None) -> dict:
        room = self.store.room(room_id)
        if room is None:
            raise RoomNotFound("Room not found.")
        if not self._is_member(room, account["id"]):
            raise RoomForbidden("You are not in this room.")
        if room["status"] != "lobby":
            raise RoomConflict("Seats can only be changed in the lobby.")
        if self._in_bull(room):
            raise RoomConflict("This match has already started.")
        if "fixture" in room["opts"]:
            raise RoomConflict(f"This is a {fixtures.kind_of(room) or 'tournament'} match: its players are set.")
        seats = [dict(s) for s in room["seats"]]
        if action == "add_local":
            if len(seats) >= self._max_seats(room["gameId"]):
                raise RoomConflict("This room is full.")
            if display_name is None or not str(display_name).strip():
                raise RoomInvalid("Player name is required.")
            try:
                name = hoststore.clean_nickname(str(display_name))
            except ValueError as e:
                raise RoomInvalid(str(e))
            primary = next(
                (s for s in seats if s.get("controllerAccountId") == account["id"] and not s.get("isGuest")),
                None,
            ) or next(
                (s for s in seats if s.get("controllerAccountId") == account["id"]),
                None,
            )
            ready = bool(primary.get("ready")) if primary else False
            connected = bool(primary.get("connected")) if primary else self._account_connected_in(room_id, account["id"])
            mode = clean_input_mode(primary.get("inputMode") if primary else None, self._has_cameras(account["id"]))
            seats.append({
                "seat": len(seats),
                "controllerAccountId": account["id"],
                "displayName": name,
                "isGuest": True,
                "inputMode": mode,
                "ready": ready,
                "connected": connected,
            })
        elif action == "remove_local":
            if seat_index is not None:
                if not _is_int(seat_index) or not (0 <= seat_index < len(seats)):
                    raise RoomInvalid("Invalid seat index.")
                target = seats[seat_index]
                if target.get("controllerAccountId") != account["id"]:
                    raise RoomForbidden("You can only remove your own local players.")
                if not target.get("isGuest"):
                    raise RoomForbidden("Cannot remove your primary seat.")
                del seats[seat_index]
            else:
                idx = next(
                    (i for i in range(len(seats) - 1, -1, -1)
                     if seats[i].get("controllerAccountId") == account["id"] and seats[i].get("isGuest") is True),
                    None,
                )
                if idx is None:
                    raise RoomConflict("No local player to remove.")
                del seats[idx]
            for i, s in enumerate(seats):
                s["seat"] = i
        else:
            raise RoomInvalid("Unknown seat action.")
        room = self.store.update_room(room_id, seats=seats)
        await self._broadcast_state(room)
        return self._enrich_room(room, account["id"])

    async def start_room(self, account_id: str, room_id: str) -> dict:
        room = self.store.room(room_id)
        if room is None:
            raise RoomNotFound("Room not found.")
        if room["hostId"] != account_id:
            raise RoomForbidden("Only the host can start the match.")
        if room["status"] != "lobby" or self._in_bull(room):
            raise RoomConflict("This match has already started.")
        if len(room["seats"]) < 2:
            raise RoomConflict("At least two players are needed to start.")
        if len(room["seats"]) > self._max_seats(room["gameId"]):
            raise RoomConflict("Too many players for this game.")
        # an ordinary room's players took their seats themselves; a fixture's were put in theirs
        if "fixture" in room["opts"] and not all(self._account_connected_in(room_id, a) for a in self._controllers(room)):
            raise RoomConflict("Both players have to be in the room to start.")
        watch = fixtures.watcher(room)
        why = watch and watch.may_start(self.store, room)
        if why:
            raise RoomConflict(why)
        opts = self._normalize_opts(room["gameId"], room["opts"])
        if not _is_int(opts.get("seed")):
            opts["seed"] = secrets.randbelow(2**32)
        seats = [
            {
                **s,
                "inputMode": clean_input_mode(
                    s.get("inputMode"),
                    self._has_cameras(s["controllerAccountId"]) if s.get("controllerAccountId") else False,
                ),
            }
            for s in room["seats"]
        ]
        first = opts.get("first")  # 'bull' | 'random' | 'host' (absent, as in older rooms: the host)
        if first == "bull" and self._two_boards(room):
            seats = self._with_absent(room_id, seats)
            room = self.store.update_room(room_id, opts=opts, seats=seats,
                                          bull={"round": 1, "again": False, "last": {}, "held": {}})
            await self._end_invites(room_id, "started")
            await self._broadcast_state(room)
            return self._enrich_room(room, account_id)
        if first in ("bull", "random") and room["gameId"] != "zombies":
            seats = self._rotated(seats, secrets.randbelow(len(seats)))  # (rotated, so partners stay partners)
        return self._enrich_room(await self._begin(room_id, opts=opts, seats=seats), account_id)

    def begin_random(self, players: list[dict], ref: str, opts: dict) -> dict:
        """Two who were found for each other, and have both said yes, straight into their match (matchmaking.py): no
        lobby, and who throws first is picked at random. players: [{id, name, inputMode}]. Nothing waits between the
        look for other rooms of theirs and this one being theirs, so neither can be in two. (Then: tell_begun.)"""
        if any(self.store.active_room_for(p["id"]) is not None for p in players):
            raise RoomConflict("You are already in an active room.")
        seats = [{
            "seat": i,
            "controllerAccountId": p["id"],
            "displayName": p["name"],
            "isGuest": False,
            "inputMode": clean_input_mode(p["inputMode"], self._has_cameras(p["id"])),
            "ready": True,
            "connected": False,
        } for i, p in enumerate(players)]
        room_id = fixtures.open_room(self.store, fixtures.RANDOM, ref, 0, "x01", {**opts, "seed": secrets.randbelow(2**32)},
                                     self._rotated(seats, secrets.randbelow(len(seats))))
        return self._set_going(room_id)

    def _two_boards(self, room: dict) -> bool:
        return len(room["seats"]) == 2 and len(self._controllers(room)) == 2 and room["gameId"] != "zombies"

    @staticmethod
    def _rotated(seats: list[dict], by: int) -> list[dict]:
        """The same seats in the same circle, with seats[by] first to throw."""
        return [{**s, "seat": i} for i, s in enumerate(seats[by:] + seats[:by])]

    def _with_absent(self, room_id: str, seats: list[dict]) -> list[dict]:
        """The seats of a match about to start, with the clock running for whoever is not there."""
        until = db.now_ms() + int(self.grace_seconds * 1000)
        out = []
        for s in seats:
            aid = s.get("controllerAccountId")
            if aid and not self._account_connected_in(room_id, aid):
                s = {**s, "connected": False, "graceUntil": s.get("graceUntil") or until}
                self._start_grace_timer(room_id, aid)
            out.append(s)
        return out

    def _set_going(self, room_id: str, **changes) -> dict:
        """Makes it a match under way. Nothing is waited for: whoever looks next finds it so."""
        room = self.store.room(room_id)
        changes["seats"] = self._with_absent(room_id, changes.get("seats", room["seats"]))
        self._visit_state[room_id] = {"visit_start": len(room["log"]), "prev_visit": None}
        room = self.store.update_room(room_id, status="playing", turn_seat=0, started=db.now_ms(), **changes)
        self.store.count("match.started")
        watch = fixtures.watcher(room)
        if watch:
            watch.began(self.store, room, {a for a in self._controllers(room)
                                           if self._account_connected_in(room_id, a) and not self.camera_on(room_id, a)})
        return room

    async def tell_begun(self, room: dict):
        await self._end_invites(room["id"], "started")
        await self._broadcast_state(room)
        await self._sync_room_presence(room)

    async def _begin(self, room_id: str, **changes) -> dict:
        room = self._set_going(room_id, **changes)
        await self.tell_begun(room)
        return room

    async def _on_bull_dart(self, account_id: str, socket, m: dict):
        """One player's dart at the bull. The server holds it until the other's is in, then judges."""
        room_id = m.get("roomId")

        async def refuse(detail):
            await self._send(socket, {"type": "room.err", "roomId": room_id, "code": "bull_dart", "detail": detail})

        if not self._allow_act(account_id):
            return await refuse("Too many actions. Slow down.")
        room = self.store.room(room_id) if isinstance(room_id, str) else None
        if room is None or account_id not in self._controllers(room):
            return await refuse("You are not in this room.")
        if not self._in_bull(room):
            return await refuse("Nobody is throwing for the bull.")
        bull = room["bull"]
        if m.get("round") != bull["round"]:
            return await refuse("That round is over.")
        try:
            ev = validate_ev(m.get("ev"))
        except ValueError as e:
            return await refuse(str(e))
        if ev["t"] != "dart":
            return await refuse("Throw a dart.")
        held = self.store.bull_held(room_id)
        if account_id in held:
            return await refuse("Your dart is already in.")
        held[account_id] = {k: ev[k] for k in ("t", "seg", "mult", "x", "y") if k in ev}
        state = {"round": bull["round"], "again": bull["again"], "last": bull["last"]}
        if len(held) < 2:
            room = self.store.update_room(room_id, bull={**state, "held": held})
            return await self._broadcast_state(room)
        a, b = (s["controllerAccountId"] for s in room["seats"])
        nearer = bulloff.compare(held[a], held[b])
        if nearer == 0:
            room = self.store.update_room(
                room_id, bull={"round": bull["round"] + 1, "again": True, "last": held, "held": {}})
            return await self._broadcast_state(room)
        first = 0 if nearer < 0 else 1
        await self._begin(room_id, seats=self._rotated(room["seats"], first), bull={
            "round": bull["round"], "again": bull["again"], "last": held, "held": {},
            "done": True, "winner": a if first == 0 else b})

    def _abandon(self, room: dict, quitter: str, how: str = "left") -> dict:
        """It counts as a match `quitter` left. how: "away" where they had long gone from a random match when the other left
        it (_long_gone, _gone_first). Nobody wins that: for the win the other has to wait until it can be claimed."""
        winner = None
        if how != "away" and len(room["seats"]) == 2 and len(self._controllers(room)) == 2 and room["gameId"] != "zombies":
            scored = fixtures.score(room)
            if any(scored["legs"]) if scored else self.store.leg_completed(room):
                winner = next(s["seat"] for s in room["seats"] if s["controllerAccountId"] != quitter)
        return self.store.update_room(room["id"], status="abandoned", code=None,
                                      winner_seat=winner, quitter=quitter, left_how=how)

    def _abandon_bull(self, room: dict, quitter: str, how: str = "left") -> dict:
        """Over before a match dart was thrown: nobody wins, and neither player has one unfinished."""
        return self.store.update_room(room["id"], status="abandoned", code=None, left_by=quitter, left_how=how)

    def connected(self, room_id: str, account_id: str) -> bool:
        return self._account_connected_in(room_id, account_id)

    def screens(self, account_id: str) -> set:
        """The account's live connections, one for each screen it has open."""
        return set(self._account_socks.get(account_id, ()))

    def camera_on(self, room_id: str, account_id: str) -> bool:
        """What that player's app last reported; the host never sees the picture."""
        return bool(self._rtc_state.get(room_id, {}).get(account_id, {}).get("video"))

    async def tell(self, account_id: str, message: dict):
        await self._send_to_account(account_id, message)

    async def end_as_left(self, room: dict, quitter: str, how: str = "left"):
        """Ends a match as though `quitter` had left it (leagues: a camera left off; _gone_first)."""
        room = self._abandon(room, quitter, how)
        self._cancel_room_timers(room["id"])
        await self._broadcast_state(room)
        self._clear_room(room["id"])
        await self._sync_room_presence(room)

    async def share_room(self, room: dict):
        await self._broadcast_state(room)
        await self._sync_room_presence(room)

    async def close_room(self, room_id: str):
        """Tell and forget a room ended from outside it (a tournament's match settled another way)."""
        room = self.store.room(room_id)
        self._cancel_room_timers(room_id)
        if room is not None:
            await self._broadcast_state(room)
        self._clear_room(room_id)
        await self._sync_room_presence(room)

    async def claim_forfeit(self, account_id: str, room_id: str) -> dict:
        room = self.store.room(room_id)
        if room is None:
            raise RoomNotFound("Room not found.")
        controllers = self._controllers(room)
        if account_id not in controllers:
            raise RoomForbidden("You are not in this room.")
        if not (room["status"] == "playing" or self._in_bull(room)) or len(controllers) < 2:
            raise RoomConflict("A match under way between two boards or more is required.")
        now = db.now_ms()
        gone = [s for s in room["seats"] if s.get("controllerAccountId") not in (None, account_id)
                and not self._account_connected_in(room_id, s["controllerAccountId"])
                and self._account_past_grace(room, s["controllerAccountId"], now)]
        here = self._account_connected_in(room_id, account_id)
        if here and not gone and await self._has_stalled(room, account_id):
            gone = [room["seats"][room["turnSeat"]]]
        if not here or not gone:
            raise RoomConflict("Opponent has not timed out.")
        # with several away, the one gone longest ended it (the app names the same one: disconnectedOpponentSeat)
        opponent = min(gone, key=lambda s: s.get("graceUntil") or now)["controllerAccountId"]
        room = (self._abandon_bull(room, opponent, "timeout") if self._in_bull(room)
                else self._abandon(room, account_id, "away") if self._gone_first(room) == account_id
                else self._abandon(room, opponent, "timeout"))
        self._cancel_room_timers(room_id)
        await self._broadcast_state(room)
        self._clear_room(room_id)
        await self._sync_room_presence(room)
        return room

    async def leave_room(self, account_id: str, room_id: str) -> dict:
        room = self.store.room(room_id)
        if room is None:
            raise RoomNotFound("Room not found.")
        if not self._is_member(room, account_id):
            raise RoomForbidden("You are not in this room.")
        if self._in_bull(room):
            room = self._abandon_bull(room, account_id)
            await self._end_invites(room_id, "closed")
            self._cancel_room_timers(room_id)
            await self._broadcast_state(room)  # (to the leaver too: they may have it open in another tab)
            self._detach_account(room_id, account_id)
            await self._clear_rtc_peer(room_id, account_id)
            self._clear_room(room_id)
            await self._sync_room_presence(room)
            return room
        if room["status"] == "lobby":
            # a tournament match's lobby outlives its host, who may come back to it: it is handed on
            stays = "fixture" in room["opts"] and any(s.get("controllerAccountId") != account_id for s in room["seats"])
            if room["hostId"] == account_id and not stays:
                room = self.store.update_room(room_id, status="abandoned", code=None)
                await self._end_invites(room_id, "closed")
                await self._broadcast_state(room)
                self._clear_room(room_id)
                await self._sync_room_presence(room)
                return room
            await self._end_invites(room_id, "closed", sender=account_id)
            seats = [s for s in room["seats"] if s.get("controllerAccountId") != account_id]
            for i, s in enumerate(seats):
                s["seat"] = i
            self._detach_account(room_id, account_id)
            await self._clear_rtc_peer(room_id, account_id)
            if room["hostId"] == account_id:
                fixtures.set_host(self.store, room_id, seats[0]["controllerAccountId"])
            watch = fixtures.watcher(room)
            if watch:
                watch.gone(self.store, room, account_id)
            room = self.store.update_room(room_id, seats=seats)
            await self._broadcast_state(room)
            await self._sync_presence(account_id)
            return room
        if room["status"] == "confirming":
            # The match is over, only not yet confirmed: its result stands, and nobody has quit it.
            confirmed = self._confirms.get(room_id, {})
            others = self._controllers(room) - {account_id}
            if fixtures.score(room) is None and account_id in confirmed and room_id in self._confirm_tasks and any(
                    aid not in confirmed and self._account_connected_in(room_id, aid) for aid in others):
                # The other board is there and about to answer, and may still dispute it: the confirm timer ends it.
                # (Not where the host keeps the score: there is nothing to dispute, and nothing left to wait for.)
                self._detach_account(room_id, account_id)
                await self._clear_rtc_peer(room_id, account_id)
                return room
            self._cancel_room_timers(room_id)
            self._snaps.pop(room_id, None)
            room = self.store.update_room(room_id, status="finished", code=None)
            await self._broadcast_state(room)
            self._detach_account(room_id, account_id)
            await self._clear_rtc_peer(room_id, account_id)
            await self._sync_room_presence(room)
            return room
        if room["status"] == "playing":
            gone = self._long_gone(room, account_id)
            room = self._abandon(room, account_id) if gone is None else self._abandon(room, gone, "away")
            self._cancel_room_timers(room_id)
            await self._broadcast_state(room)  # (to the leaver too: they may have it open in another tab)
            self._detach_account(room_id, account_id)
            await self._clear_rtc_peer(room_id, account_id)
            self._clear_room(room_id)
            await self._sync_room_presence(room)
            return room
        self._detach_account(room_id, account_id)
        await self._clear_rtc_peer(room_id, account_id)
        await self._lapse_rematch(room_id, account_id)
        return room

    async def pending_rooms(self, account_id: str) -> list[dict]:
        return self.store.pending_rooms_for(account_id)

    async def ack_room(self, account_id: str, room_id: str) -> dict:
        room = self.store.room(room_id)
        if room is None:
            raise RoomNotFound("Room not found.")
        if not self._is_member(room, account_id):
            raise RoomForbidden("You are not in this room.")
        if room["status"] in hoststore.ACTIVE_ROOM_STATUSES:
            raise RoomConflict("Room is still active.")
        return self.store.ack_room(room_id, account_id)

    async def store_snap(
        self,
        account_id: str,
        room_id: str,
        data: bytes,
        *,
        slot: int,
        seq: int | None = None,
        seg: int | None = None,
        mult: int | None = None,
        x: float | None = None,
        y: float | None = None,
    ) -> dict:
        room = self.store.room(room_id)
        if room is None:
            raise RoomNotFound("Room not found.")
        if not self._is_member(room, account_id):
            raise RoomForbidden("You are not in this room.")
        if fixtures.is_random(room):
            raise RoomNotHere(NOT_HERE)
        if room["status"] not in ("playing", "confirming"):
            raise RoomConflict("Match is not in progress.")
        vs = self._visit_state.get(room_id) or {"visit_start": len(room["log"]), "prev_visit": None}
        seats = room["seats"]
        turn_seat = room["turnSeat"]
        prev_visit = vs.get("prev_visit")
        from_seat = None
        visit_start = None
        if room["status"] == "playing" and 0 <= turn_seat < len(seats) and seats[turn_seat].get("controllerAccountId") == account_id:
            from_seat = turn_seat
            visit_start = vs["visit_start"]
        elif (
            prev_visit is not None
            and len(room["log"]) == vs["visit_start"]
            and 0 <= prev_visit["seat"] < len(seats)
            and seats[prev_visit["seat"]].get("controllerAccountId") == account_id
        ):
            from_seat = prev_visit["seat"]
            visit_start = prev_visit["start"]
        elif room["status"] == "confirming" and len(room["log"]) > vs["visit_start"]:
            candidate = room["winnerSeat"] if room.get("winnerSeat") is not None else turn_seat
            if 0 <= candidate < len(seats) and seats[candidate].get("controllerAccountId") == account_id:
                from_seat = candidate
                visit_start = vs["visit_start"]
            elif 0 <= turn_seat < len(seats) and seats[turn_seat].get("controllerAccountId") == account_id:
                from_seat = turn_seat
                visit_start = vs["visit_start"]
        if from_seat is None:
            raise RoomForbidden("Only the active thrower can upload dart close-ups.")
        if not _is_int(slot) or slot not in (0, 1, 2):
            raise RoomInvalid("Invalid dart slot.")
        if seq is not None and (not _is_int(seq) or seq < 0):
            raise RoomInvalid("Invalid sequence number.")
        if not isinstance(data, (bytes, bytearray)) or len(data) == 0:
            raise RoomInvalid("Empty image payload.")
        raw = bytes(data)
        if len(raw) > SNAP_MAX_BYTES:
            raise RoomPayloadTooLarge("Snapshot exceeds 60 KB limit.")
        if not raw.startswith(b"\xff\xd8\xff"):
            raise RoomInvalid("Snapshot must be a JPEG image.")
        if seg is not None and (not _is_int(seg) or not (0 <= seg <= 20 or seg == 25)):
            raise RoomInvalid("Invalid dart segment.")
        if mult is not None and (not _is_int(mult) or not (0 <= mult <= 3)):
            raise RoomInvalid("Invalid dart multiplier.")
        if seg is not None and mult is not None:
            if seg == 0 and mult != 0:
                raise RoomInvalid("Miss must have multiplier 0.")
            if seg != 0 and mult == 0:
                raise RoomInvalid("Hit segment must have multiplier 1-3.")
            if seg == 25 and mult not in (1, 2):
                raise RoomInvalid("Bull must have multiplier 1 or 2.")
        for axis, val in (("x", x), ("y", y)):
            if val is not None and (not _is_num(val) or not (-500 <= val <= 500)):
                raise RoomInvalid(f"Invalid dart coordinate {axis}.")
        if not self._allow_snap(account_id):
            raise RoomRateLimited("Too many snapshots. Slow down.")
        snap_id = secrets.token_hex(8)
        ts = db.now_ms()
        entry = {
            "id": snap_id,
            "bytes": raw,
            "slot": slot,
            "seq": seq,
            "fromSeat": from_seat,
            "fromAccountId": account_id,
            "visitStart": visit_start,
            "seg": seg,
            "mult": mult,
            "x": x,
            "y": y,
            "ts": ts,
            "created": time.time(),
        }
        buf = self._snaps.setdefault(room_id, OrderedDict())
        buf[snap_id] = entry
        buf.move_to_end(snap_id)
        while len(buf) > SNAP_MAX_PER_ROOM:
            buf.popitem(last=False)
        meta = self._snap_meta(entry)
        await self._broadcast_from(room, account_id, {
            "type": "room.snap",
            "roomId": room_id,
            **meta,
        })
        return meta

    def get_snap(self, account_id: str, room_id: str, snap_id: str) -> bytes:
        room = self.store.room(room_id)
        if room is None:
            raise RoomNotFound("Room not found.")
        if not self._is_member(room, account_id):
            raise RoomForbidden("You are not in this room.")
        buf = self._snaps.get(room_id)
        if not buf or snap_id not in buf:
            raise RoomNotFound("Snapshot not found.")
        entry = buf[snap_id]
        if time.time() - entry["created"] > SNAP_TTL_SECONDS:
            buf.pop(snap_id, None)
            if not buf:
                self._snaps.pop(room_id, None)
            raise RoomNotFound("Snapshot expired.")
        return entry["bytes"]

    async def sweep_idle(self, now_ms: int | None = None, idle_ms: int = hoststore.ROOM_IDLE_MS,
                         retention_ms: int = hoststore.ROOM_RETENTION_MS) -> dict:
        res = self.store.expire_rooms(now_ms=now_ms, idle_ms=idle_ms, retention_ms=retention_ms)
        for room_id in res["abandoned"]:
            room = self.store.room(room_id)
            if room is not None and room_id in self._subs:
                await self._broadcast_state(room)
            await self._end_invites(room_id, "closed")
            self._clear_room(room_id)
            await self._sync_room_presence(room)
        # A room waiting for a confirmation with no timer running (the host restarted and nobody
        # came back): after the grace a player has to return, it is finished as reported.
        waited = (db.now_ms() if now_ms is None else now_ms) - int(self.grace_seconds * 1000)
        for room_id in self.store.confirming_rooms(waited):
            if room_id not in self._confirm_tasks and not any(k[0] == room_id for k in self._grace_tasks):
                self._start_confirm_timer(room_id)
        now = time.time()
        for rid, buf in list(self._snaps.items()):
            for sid in [k for k, v in buf.items() if now - v["created"] > SNAP_TTL_SECONDS]:
                buf.pop(sid, None)
            if not buf:
                self._snaps.pop(rid, None)
        return res

    # ---------- WebSocket multiplex ----------
    async def handle_message(self, account_id: str, socket, text: str, barred: tuple[str, str] | None = None):
        """barred: (code, why) of an account kept out of online play (onlinesafety.barred). Suspended, nothing it
        says is taken; with the rules not agreed to, nothing in a lobby, and no talk or call anywhere: a match
        under way goes on, for the other's sake, and it can always switch its own voice and camera off."""
        if text == "ping":
            await self._send(socket, {"type": "pong"})
            return
        try:
            m = json.loads(text)
        except (ValueError, TypeError, RecursionError):  # (the last: nested thousands deep)
            return
        if not isinstance(m, dict):
            return
        kind = m.get("type")
        if kind == "ping":
            await self._send(socket, {"type": "pong"})
            return
        going_off = kind == "room.rtc.state" and m.get("audio") is False and m.get("video") is False
        if barred and str(kind).startswith("room.") and (barred[0] == "suspended" or (not going_off and (
                kind in ("room.chat", "room.react") or kind.startswith("room.rtc.") or (
                    isinstance(m.get("roomId"), str) and (self.store.room(m["roomId"]) or {}).get("status") == "lobby")))):
            await self._send(socket, {"type": "room.err", "roomId": m.get("roomId"), "code": barred[0], "detail": barred[1]})
            return
        if kind == "room.sub":
            await self._on_sub(account_id, socket, m)
        elif kind == "room.ready":
            await self._on_ready(account_id, socket, m)
        elif kind == "room.bull.dart":
            await self._on_bull_dart(account_id, socket, m)
        elif kind == "room.input":
            await self._on_input(account_id, socket, m)
        elif kind == "room.act":
            await self._on_act(account_id, socket, m)
        elif kind == "room.handoff":
            await self._on_handoff(account_id, socket, m)
        elif kind == "room.undo":
            await self._on_undo(account_id, socket, m)
        elif kind == "room.edit":
            await self._on_edit(account_id, socket, m)
        elif kind == "room.correct.req":
            await self._on_correct_req(account_id, socket, m)
        elif kind == "room.correct.res":
            await self._on_correct_res(account_id, socket, m)
        elif kind == "room.react":
            await self._on_react(account_id, socket, m)
        elif kind == "room.chat":
            await self._on_chat(account_id, socket, m)
        elif kind == "room.leg":
            rid = m.get("roomId")
            if (isinstance(rid, str) and self._subs.get(rid, {}).get(socket) == account_id
                    and _is_int(m.get("seq")) and self._leg_seq.get(rid, {}).get(account_id) != m["seq"]):
                room = self.store.room(rid)
                if (room and room["status"] == "playing" and room["seq"] == m["seq"]
                        and room["log"] and len(room["seats"]) == 2 and len(self._controllers(room)) == 2):
                    self.store.confirm_leg(room, account_id)
                    self._leg_seq.setdefault(rid, {})[account_id] = room["seq"]
                    # A board that is away cannot say it saw the leg end: this one's word is enough,
                    # as it is for a match won while the other is away (_on_act).
                    away = [a for a in self._controllers(room) if not self._account_connected_in(rid, a)]
                    for other in away:
                        self.store.confirm_leg(room, other)
                    if away:
                        await self._broadcast_state(room)  # (legDone: what ending the match now would mean)
        elif kind == "room.confirm":
            await self._on_confirm(account_id, socket, m)
        elif kind == "room.rematch":
            await self._on_rematch(account_id, socket, m)
        elif kind == "room.rtc.state":
            await self._on_rtc_state(account_id, socket, m)
        elif kind in ("room.rtc.offer", "room.rtc.answer"):
            await self._on_rtc_sdp(account_id, socket, kind, m)
        elif kind == "room.rtc.ice":
            await self._on_rtc_ice(account_id, socket, m)
        if isinstance(m.get("roomId"), str):
            self._keep_visit(m["roomId"])

    async def _on_sub(self, account_id: str, socket, m: dict):
        room_id = m.get("roomId")
        room = self.store.room(room_id) if isinstance(room_id, str) else None
        if room is None:
            await self._send(socket, {"type": "room.err", "roomId": room_id, "code": "not_found", "detail": "Room not found."})
            return
        if not self._is_member(room, account_id):
            await self._send(socket, {"type": "room.err", "roomId": room_id, "code": "forbidden", "detail": "You are not in this room."})
            return
        # A fixture's lobby becomes this player's room as they open it (hoststore._held_by): one room at a time.
        entering = room["status"] == "lobby" and "fixture" in room["opts"] and any(
            s.get("controllerAccountId") == account_id and not s.get("entered") for s in room["seats"])
        if entering and self.store.active_room_for(account_id) is not None:
            await self._send(socket, {"type": "room.err", "roomId": room_id, "code": "conflict", "detail": "You are already in another active room."})
            return
        self._subs.setdefault(room_id, {})[socket] = account_id
        self._sock_rooms.setdefault(socket, set()).add(room_id)
        changed = False
        if room["status"] in hoststore.ACTIVE_ROOM_STATUSES:
            self._cancel_grace(room_id, account_id)
            seats = [dict(s) for s in room["seats"]]
            for s in seats:
                if s.get("controllerAccountId") == account_id:
                    if entering:
                        s["entered"] = True
                    if not s.get("connected") or entering:
                        s["connected"] = True
                        changed = True
                    if "graceUntil" in s:
                        s.pop("graceUntil", None)
                        s.pop("waited", None)
                        changed = True
            if changed:
                room = self.store.update_room(room_id, seats=seats)
            if (first := self._gone_first(room)) is not None:
                return await self.end_as_left(room, first, "away")  # (which tells this one, too)
            watch = fixtures.watcher(room)
            if watch and watch.joined(self.store, room, account_id, self.camera_on(room_id, account_id), changed):
                changed = True
        if room["status"] == "confirming":
            confirmed = self._confirms.get(room_id, {})
            if account_id in self._controllers(room) and account_id not in confirmed and room_id not in self._confirm_tasks:
                self._start_confirm_timer(room_id)
        since_seq = m.get("sinceSeq")
        if _is_int(since_seq) and 0 <= since_seq < room["seq"] and len(room["log"]) == room["seq"]:
            for seq_num in range(since_seq + 1, room["seq"] + 1):
                is_last = seq_num == room["seq"]
                await self._send(socket, {
                    "type": "room.ev",
                    "roomId": room_id,
                    "seq": seq_num,
                    "ev": room["log"][seq_num - 1],
                    "turnSeat": room["turnSeat"] if is_last else None,
                    "status": room["status"] if is_last else "playing",
                    "winnerSeat": room["winnerSeat"] if is_last else None,
                })
        if (watch := fixtures.watcher(room)) and room["status"] in hoststore.ACTIVE_ROOM_STATUSES \
                and self._apart(room) and watch.apart(self.store, room):
            changed = True
        if changed:
            await self._broadcast_state(room)
        else:
            await self._send(socket, {"type": "room.state", "room": self._enrich_room(room, account_id)})
        if entering:
            await self._sync_presence(account_id)

    async def _on_ready(self, account_id: str, socket, m: dict):
        room_id = m.get("roomId")
        ready = m.get("ready")
        if not isinstance(ready, bool):
            await self._send(socket, {"type": "room.err", "roomId": room_id, "code": "invalid", "detail": "ready must be a boolean."})
            return
        room = self.store.room(room_id) if isinstance(room_id, str) else None
        if room is None or not self._is_member(room, account_id):
            await self._send(socket, {"type": "room.err", "roomId": room_id, "code": "forbidden", "detail": "You are not in this room."})
            return
        if room["status"] != "lobby" or self._in_bull(room):
            await self._send(socket, {"type": "room.err", "roomId": room_id, "code": "not_in_lobby", "detail": "This match has already started."})
            return
        seats = list(room["seats"])
        for s in seats:
            if s.get("controllerAccountId") == account_id:
                s["ready"] = ready
        room = self.store.update_room(room_id, seats=seats)
        await self._broadcast_state(room)

    async def _on_input(self, account_id: str, socket, m: dict):
        room_id = m.get("roomId")
        room = self.store.room(room_id) if isinstance(room_id, str) else None
        if room is None or not self._is_member(room, account_id):
            await self._send(socket, {"type": "room.err", "roomId": room_id, "code": "forbidden", "detail": "You are not in this room."})
            return
        if room["status"] != "lobby" or self._in_bull(room):
            await self._send(socket, {"type": "room.err", "roomId": room_id, "code": "not_in_lobby", "detail": "This match has already started."})
            return
        mode = clean_input_mode(m.get("inputMode"), self._has_cameras(account_id))
        seats = [dict(s) for s in room["seats"]]
        for s in seats:
            if s.get("controllerAccountId") == account_id:
                s["inputMode"] = mode
        room = self.store.update_room(room_id, seats=seats)
        await self._broadcast_state(room)

    @staticmethod
    def _by_score(room: dict, log: list, m: dict, visit_start: int) -> dict:
        """What an app says a dart led to; in a tournament's or league's match, what the host's own score says.
        visit_start: where in the log the visit it belongs to begins."""
        s = fixtures.score(room, log)
        if s is None:
            return m
        won = s["winner"]
        return {**m, "finished": won is not None, "winnerSeat": won, "nextSeat": s["current"],
                # (the visit, not the thrower: whoever wins a leg may also start the next)
                "turnEnd": won is not None or s["visits"] != fixtures.score(room, room["log"][:visit_start])["visits"]}

    def _by_rules(self, room: dict, log: list, start: int, seat: int) -> list:
        """A log on its way into the room, its entries from `start` on being from the app of `seat`: while online averages are
        kept, X01's own rules say which of them were somebody else's to throw, and that a typed visit is three darts."""
        return onlineform.signed(room, log, start, seat) if self.store.online_form and room["gameId"] == "x01" else log

    @staticmethod
    def _cut_short(room: dict, log: list, index: int) -> dict | None:
        """X01, once the entry at `index` has been put right. If its visit ends sooner for that (a bust, a leg won), what was
        entered in it afterwards was never thrown, and goes from `log`: left there it would count for the next player. An app
        asks for that ("cut") only where the dart put right is itself the one that ends the visit.
        Then the score as it is without them (x01.score), since the app reckoned with them; None if nothing had to go."""
        if room["gameId"] != "x01":
            return None
        visits = x01.replay(room["opts"], log, len(room["seats"]))["visits"]
        end = next((v["end"] for v in visits if v["end"] >= index), len(log))
        if not log[end + 1:]:
            return None
        del log[end + 1:]
        return x01.score(room["opts"], log, len(room["seats"]))

    async def _on_act(self, account_id: str, socket, m: dict):
        room_id = m.get("roomId")
        if not self._allow_act(account_id):
            await self._send(socket, {"type": "room.err", "roomId": room_id, "code": "rate_limited", "detail": "Too many actions. Slow down."})
            return
        room = self.store.room(room_id) if isinstance(room_id, str) else None
        if room is None or not self._is_member(room, account_id):
            await self._send(socket, {"type": "room.err", "roomId": room_id, "code": "forbidden", "detail": "You are not in this room."})
            return
        op_id = m.get("opId")
        if op_id is not None:
            if not isinstance(op_id, str) or not (1 <= len(op_id) <= OP_ID_MAX):
                await self._send(socket, {"type": "room.err", "roomId": room_id, "code": "invalid_event", "detail": "Invalid opId."})
                return
            cached = self._op_cache.get(room_id, {}).get(op_id)
            if cached is not None and cached[0] == account_id:
                await self._send(socket, cached[1])
                return
        if room["status"] != "playing":
            await self._send(socket, {"type": "room.err", "roomId": room_id, "code": "not_playing", "detail": "Match is not in progress."})
            return
        if room_id in self._pending_corrections:
            await self._send(socket, {"type": "room.err", "roomId": room_id, "code": "correction_pending", "detail": "A correction request is pending."})
            return
        seats = room["seats"]
        turn_seat = room["turnSeat"]
        if not (0 <= turn_seat < len(seats)) or seats[turn_seat].get("controllerAccountId") != account_id:
            await self._send(socket, {"type": "room.err", "roomId": room_id, "code": "not_your_turn", "detail": "It is not your turn."})
            return
        if room_id in self._holds:
            await self._send(socket, {"type": "room.err", "roomId": room_id, "code": "visit_holding", "detail": "The last visit is still being checked. Wait a few seconds."})
            return
        base_seq = m.get("baseSeq")
        if not _is_int(base_seq) or base_seq != room["seq"]:
            await self._send(socket, {"type": "room.resync", "room": self._enrich_room(room, account_id)})
            return
        try:
            ev = validate_ev(m.get("ev"))
        except ValueError as e:
            await self._send(socket, {"type": "room.err", "roomId": room_id, "code": "invalid_event", "detail": str(e)})
            return
        ev = self._by_rules(room, room["log"] + [ev], len(room["log"]), turn_seat)[-1]
        m = self._by_score(room, room["log"] + [ev], m, len(room["log"]))
        next_seat = m.get("nextSeat")
        if next_seat is not None:
            if not _is_int(next_seat) or not (0 <= next_seat < len(seats)):
                await self._send(socket, {"type": "room.err", "roomId": room_id, "code": "invalid_event", "detail": "Invalid nextSeat."})
                return
            target_turn_seat = next_seat
        elif m.get("turnEnd") is True:
            target_turn_seat = (turn_seat + 1) % len(seats)
        else:
            target_turn_seat = turn_seat
        turn_ended = (m.get("turnEnd") is True) or (target_turn_seat != turn_seat)
        raw_hold = m.get("holdMs")
        hold_ms = max(0, min(HOLD_MAX_MS, raw_hold)) if _is_int(raw_hold) else 0
        new_status = room["status"]
        new_code = hoststore._UNSET
        new_winner = room["winnerSeat"]
        start_confirm = False
        finished = m.get("finished") is True
        if finished:
            winner_seat = m.get("winnerSeat")
            if winner_seat is not None:
                if not _is_int(winner_seat) or not (0 <= winner_seat < len(seats)):
                    await self._send(socket, {"type": "room.err", "roomId": room_id, "code": "invalid_event", "detail": "Invalid winnerSeat."})
                    return
                new_winner = winner_seat
            else:
                new_winner = None
            now_ms = db.now_ms()
            opponents = [aid for aid in self._controllers(room) if aid != account_id]
            needs_confirm = any(not self._account_past_grace(room, aid, now_ms) for aid in opponents)
            new_status = "confirming" if needs_confirm else "finished"
            new_code = None
            start_confirm = needs_confirm
        start_hold = turn_ended and not finished and hold_ms > 0
        new_turn_seat = turn_seat if start_hold or finished else target_turn_seat  # (the winner may still undo)
        new_log = list(room["log"]) + [ev]
        new_seq = room["seq"] + 1
        try:
            self.store.update_room(
                room_id,
                status=new_status,
                code=new_code,
                log=new_log,
                seq=new_seq,
                turn_seat=new_turn_seat,
                winner_seat=new_winner,
            )
        except ValueError as e:
            await self._send(socket, {"type": "room.err", "roomId": room_id, "code": "log_full", "detail": str(e)})
            return
        vs = self._visit_state.setdefault(room_id, {"visit_start": len(room["log"]), "prev_visit": None})
        if finished:
            self._cancel_hold(room_id)
        elif start_hold:
            self._start_hold_timer(room_id, target_turn_seat, hold_ms)
        elif turn_ended:
            vs["prev_visit"] = {"seat": turn_seat, "start": vs["visit_start"], "end": len(new_log)}
            vs["visit_start"] = len(new_log)
        hold = self._holds.get(room_id)
        ev_msg = {
            "type": "room.ev",
            "roomId": room_id,
            "seq": new_seq,
            "ev": ev,
            "fromSeat": turn_seat,
            "turnSeat": new_turn_seat,
            "status": new_status,
            "winnerSeat": new_winner,
            "visitStart": vs["visit_start"],
            "prevVisit": dict(vs["prev_visit"]) if vs.get("prev_visit") else None,
            "holdUntil": hold["until_ms"] if hold is not None else None,
            **self._stall(room, new_status),
        }
        if op_id is not None:
            self._cache_op(room_id, op_id, account_id, ev_msg)
        if start_confirm:
            self._confirms[room_id] = {account_id: new_winner}
            self._start_confirm_timer(room_id)
        if new_status == "finished":
            self._snaps.pop(room_id, None)
        await self._broadcast(room_id, ev_msg)
        if new_status == "finished":
            await self._sync_room_presence(room)

    async def _on_handoff(self, account_id: str, socket, m: dict):
        room_id = m.get("roomId")
        room = self.store.room(room_id) if isinstance(room_id, str) else None
        if room is None or not self._is_member(room, account_id):
            await self._send(socket, {"type": "room.err", "roomId": room_id, "code": "forbidden", "detail": "You are not in this room."})
            return
        if room["status"] != "playing":
            return
        seats = room["seats"]
        turn_seat = room["turnSeat"]
        if not (0 <= turn_seat < len(seats)) or seats[turn_seat].get("controllerAccountId") != account_id:
            await self._send(socket, {"type": "room.err", "roomId": room_id, "code": "not_your_turn", "detail": "It is not your turn."})
            return
        if room_id not in self._holds:
            return
        await self._commit_hold(room_id)

    async def _on_undo(self, account_id: str, socket, m: dict):
        room_id = m.get("roomId")
        if not self._allow_act(account_id):
            await self._send(socket, {"type": "room.err", "roomId": room_id, "code": "rate_limited", "detail": "Too many actions. Slow down."})
            return
        room = self.store.room(room_id) if isinstance(room_id, str) else None
        if room is None or not self._is_member(room, account_id):
            await self._send(socket, {"type": "room.err", "roomId": room_id, "code": "forbidden", "detail": "You are not in this room."})
            return
        op_id = m.get("opId")
        if op_id is not None:
            if not isinstance(op_id, str) or not (1 <= len(op_id) <= OP_ID_MAX):
                await self._send(socket, {"type": "room.err", "roomId": room_id, "code": "invalid_event", "detail": "Invalid opId."})
                return
            cached = self._op_cache.get(room_id, {}).get(op_id)
            if cached is not None and cached[0] == account_id:
                await self._send(socket, cached[1])
                return
        if room["status"] not in ("playing", "confirming"):  # confirming: the winning dart may be a mis-tap
            await self._send(socket, {"type": "room.err", "roomId": room_id, "code": "not_playing", "detail": "Match is not in progress."})
            return
        if room_id in self._pending_corrections:
            await self._send(socket, {"type": "room.err", "roomId": room_id, "code": "correction_pending", "detail": "A correction request is pending."})
            return
        seats = room["seats"]
        turn_seat = room["turnSeat"]
        if not (0 <= turn_seat < len(seats)) or seats[turn_seat].get("controllerAccountId") != account_id:
            await self._send(socket, {"type": "room.err", "roomId": room_id, "code": "not_your_turn", "detail": "It is not your turn."})
            return
        base_seq = m.get("baseSeq")
        if not _is_int(base_seq) or base_seq != room["seq"]:
            await self._send(socket, {"type": "room.resync", "room": self._enrich_room(room, account_id)})
            return
        vs = self._visit_state.setdefault(room_id, {"visit_start": len(room["log"]), "prev_visit": None})
        if len(room["log"]) <= vs["visit_start"]:
            await self._send(socket, {"type": "room.err", "roomId": room_id, "code": "cannot_undo", "detail": "No darts in this visit to undo."})
            return
        index = m.get("index")
        if index is None:
            rm_idx = len(room["log"]) - 1
        else:
            if not _is_int(index) or not (vs["visit_start"] <= index < len(room["log"])):
                await self._send(socket, {"type": "room.err", "roomId": room_id, "code": "invalid_index", "detail": "Invalid dart index."})
                return
            rm_idx = index
        new_log = list(room["log"])
        del new_log[rm_idx]
        new_log = self._by_rules(room, new_log, rm_idx, turn_seat)
        new_seq = room["seq"] + 1
        self._cancel_hold(room_id)
        self._cancel_confirm(room_id)
        self._confirms.pop(room_id, None)
        room = self.store.update_room(room_id, log=new_log, seq=new_seq, status="playing", winner_seat=None)
        state_msg = {"type": "room.state", "room": self._enrich_room(room, account_id)}
        if op_id is not None:
            self._cache_op(room_id, op_id, account_id, state_msg)
        await self._broadcast_state(room)

    async def _on_edit(self, account_id: str, socket, m: dict):
        room_id = m.get("roomId")
        if not self._allow_act(account_id):
            await self._send(socket, {"type": "room.err", "roomId": room_id, "code": "rate_limited", "detail": "Too many actions. Slow down."})
            return
        room = self.store.room(room_id) if isinstance(room_id, str) else None
        if room is None or not self._is_member(room, account_id):
            await self._send(socket, {"type": "room.err", "roomId": room_id, "code": "forbidden", "detail": "You are not in this room."})
            return
        op_id = m.get("opId")
        if op_id is not None:
            if not isinstance(op_id, str) or not (1 <= len(op_id) <= OP_ID_MAX):
                await self._send(socket, {"type": "room.err", "roomId": room_id, "code": "invalid_event", "detail": "Invalid opId."})
                return
            cached = self._op_cache.get(room_id, {}).get(op_id)
            if cached is not None and cached[0] == account_id:
                await self._send(socket, cached[1])
                return
        if room["status"] != "playing":
            await self._send(socket, {"type": "room.err", "roomId": room_id, "code": "not_playing", "detail": "Match is not in progress."})
            return
        if room_id in self._pending_corrections:
            await self._send(socket, {"type": "room.err", "roomId": room_id, "code": "correction_pending", "detail": "A correction request is pending."})
            return
        seats = room["seats"]
        turn_seat = room["turnSeat"]
        if not (0 <= turn_seat < len(seats)) or seats[turn_seat].get("controllerAccountId") != account_id:
            await self._send(socket, {"type": "room.err", "roomId": room_id, "code": "not_your_turn", "detail": "It is not your turn."})
            return
        base_seq = m.get("baseSeq")
        if not _is_int(base_seq) or base_seq != room["seq"]:
            await self._send(socket, {"type": "room.resync", "room": self._enrich_room(room, account_id)})
            return
        vs = self._visit_state.setdefault(room_id, {"visit_start": len(room["log"]), "prev_visit": None})
        index = m.get("index")
        if not _is_int(index) or not (vs["visit_start"] <= index < len(room["log"])):
            await self._send(socket, {"type": "room.err", "roomId": room_id, "code": "invalid_index", "detail": "Invalid dart index."})
            return
        try:
            ev = validate_ev(m.get("ev"))
        except ValueError as e:
            await self._send(socket, {"type": "room.err", "roomId": room_id, "code": "invalid_event", "detail": str(e)})
            return
        new_log = list(room["log"])
        new_log[index] = ev
        if m.get("cut") is True:  # that dart now ends the visit: the ones after it in the visit were never thrown
            del new_log[index + 1:]
        new_log = self._by_rules(room, new_log, index, turn_seat)
        if s := self._cut_short(room, new_log, index):
            m = {**m, "turnEnd": True, "nextSeat": s["current"], "finished": s["winner"] is not None, "winnerSeat": s["winner"]}
        m = self._by_score(room, new_log, m, vs["visit_start"])
        next_seat = m.get("nextSeat")
        if next_seat is not None and (not _is_int(next_seat) or not (0 <= next_seat < len(seats))):
            await self._send(socket, {"type": "room.err", "roomId": room_id, "code": "invalid_event", "detail": "Invalid nextSeat."})
            return
        new_seq = room["seq"] + 1
        new_turn_seat = turn_seat
        new_status = room["status"]
        new_code = hoststore._UNSET
        new_winner = room["winnerSeat"]
        start_confirm = False
        cancel_hold = False
        hold_to_start = None
        commit_visit_flip = False
        if m.get("finished") is True:
            winner_seat = m.get("winnerSeat")
            if winner_seat is not None:
                if not _is_int(winner_seat) or not (0 <= winner_seat < len(seats)):
                    await self._send(socket, {"type": "room.err", "roomId": room_id, "code": "invalid_event", "detail": "Invalid winnerSeat."})
                    return
                new_winner = winner_seat
            else:
                new_winner = None
            now_ms = db.now_ms()
            opponents = [aid for aid in self._controllers(room) if aid != account_id]
            needs_confirm = any(not self._account_past_grace(room, aid, now_ms) for aid in opponents)
            new_status = "confirming" if needs_confirm else "finished"
            new_code = None
            start_confirm = needs_confirm
            cancel_hold = True
        elif m.get("turnEnd") is True:
            target_seat = next_seat if next_seat is not None else (turn_seat + 1) % len(seats)
            raw_hold = m.get("holdMs")
            hold_ms = max(0, min(HOLD_MAX_MS, raw_hold)) if _is_int(raw_hold) else 0
            if hold_ms > 0:
                hold_to_start = (target_seat, hold_ms)
                new_turn_seat = turn_seat
            else:
                cancel_hold = True
                new_turn_seat = target_seat
                commit_visit_flip = True
        elif m.get("turnEnd") is False:
            cancel_hold = True
            new_turn_seat = turn_seat
        try:
            room = self.store.update_room(
                room_id,
                status=new_status,
                code=new_code,
                log=new_log,
                seq=new_seq,
                turn_seat=new_turn_seat,
                winner_seat=new_winner,
            )
        except ValueError as e:
            await self._send(socket, {"type": "room.err", "roomId": room_id, "code": "log_full", "detail": str(e)})
            return
        if cancel_hold:
            self._cancel_hold(room_id)
        if hold_to_start is not None:
            self._start_hold_timer(room_id, hold_to_start[0], hold_to_start[1])
        if commit_visit_flip:
            vs["prev_visit"] = {"seat": turn_seat, "start": vs["visit_start"], "end": len(new_log)}
            vs["visit_start"] = len(new_log)
        if start_confirm:
            self._confirms[room_id] = {account_id: new_winner}
            self._start_confirm_timer(room_id)
        state_msg = {"type": "room.state", "room": self._enrich_room(room, account_id)}
        if op_id is not None:
            self._cache_op(room_id, op_id, account_id, state_msg)
        await self._broadcast_state(room)
        if new_status == "finished":
            await self._sync_room_presence(room)

    async def _on_correct_req(self, account_id: str, socket, m: dict):
        room_id = m.get("roomId")
        if not self._allow_act(account_id):
            await self._send(socket, {"type": "room.err", "roomId": room_id, "code": "rate_limited", "detail": "Too many actions. Slow down."})
            return
        room = self.store.room(room_id) if isinstance(room_id, str) else None
        if room is None or not self._is_member(room, account_id):
            await self._send(socket, {"type": "room.err", "roomId": room_id, "code": "forbidden", "detail": "You are not in this room."})
            return
        if room["status"] != "playing":
            await self._send(socket, {"type": "room.err", "roomId": room_id, "code": "not_playing", "detail": "Match is not in progress."})
            return
        req_id = m.get("reqId")
        if not isinstance(req_id, str) or not (1 <= len(req_id) <= OP_ID_MAX) or hoststore.whole_characters(req_id) != req_id:
            await self._send(socket, {"type": "room.err", "roomId": room_id, "code": "invalid_event", "detail": "Invalid reqId."})
            return
        if room_id in self._holds:
            await self._send(socket, {"type": "room.err", "roomId": room_id, "code": "visit_holding", "detail": "Visit is still holding."})
            return
        if room_id in self._pending_corrections:
            await self._send(socket, {"type": "room.err", "roomId": room_id, "code": "correction_pending", "detail": "A correction request is already pending."})
            return
        vs = self._visit_state.get(room_id)
        prev = vs.get("prev_visit") if vs is not None else None
        seats = room["seats"]
        turn_seat = room["turnSeat"]
        if 0 <= turn_seat < len(seats) and seats[turn_seat].get("controllerAccountId") == account_id:
            await self._send(socket, {"type": "room.err", "roomId": room_id, "code": "forbidden", "detail": "Cannot request a correction while your own board is throwing."})
            return
        if prev is None or not (0 <= prev["seat"] < len(seats)) or seats[prev["seat"]].get("controllerAccountId") != account_id:
            await self._send(socket, {"type": "room.err", "roomId": room_id, "code": "forbidden", "detail": "You can only request a correction for your own last visit."})
            return
        if len(room["log"]) > vs["visit_start"]:
            await self._send(socket, {"type": "room.err", "roomId": room_id, "code": "locked_opponent_throwing", "detail": "Opponent has already thrown."})
            return
        if fixtures.is_random(room) and vs.get("refused") == vs["visit_start"]:
            await self._send(socket, {"type": "room.err", "roomId": room_id, "code": "correction_refused", "detail": "You have already asked about this visit. It stays as it is."})
            return
        index = m.get("index")
        if not _is_int(index) or not (prev["start"] <= index < prev["end"]) or index >= len(room["log"]):
            await self._send(socket, {"type": "room.err", "roomId": room_id, "code": "invalid_index", "detail": "Invalid dart index."})
            return
        raw_ev = m.get("ev")
        if raw_ev is None:
            ev = None
        else:
            try:
                ev = validate_ev(raw_ev)
            except ValueError as e:
                await self._send(socket, {"type": "room.err", "roomId": room_id, "code": "invalid_event", "detail": str(e)})
                return
        next_seat = m.get("nextSeat")
        if next_seat is not None and (not _is_int(next_seat) or not (0 <= next_seat < len(seats))):
            await self._send(socket, {"type": "room.err", "roomId": room_id, "code": "invalid_event", "detail": "Invalid nextSeat."})
            return
        finished = m.get("finished") is True
        winner_seat = m.get("winnerSeat")
        if winner_seat is not None and (not _is_int(winner_seat) or not (0 <= winner_seat < len(seats))):
            await self._send(socket, {"type": "room.err", "roomId": room_id, "code": "invalid_event", "detail": "Invalid winnerSeat."})
            return
        old_ev = room["log"][index]
        asked = db.now_ms()
        expires_at = asked + int(self.correct_seconds * 1000)
        task = asyncio.create_task(self._correct_timeout(room_id, req_id))
        self._pending_corrections[room_id] = {
            "req_id": req_id,
            "from_seat": prev["seat"],
            "from_account": account_id,
            "index": index,
            "ev": ev,
            "cut": m.get("cut") is True and ev is not None,
            "old_ev": old_ev,
            "next_seat": next_seat,
            "finished": finished,
            "winner_seat": winner_seat if finished else None,
            "asked": asked,
            "expires_at": expires_at,
            "task": task,
        }
        await self._broadcast(room_id, {
            "type": "room.correct.req",
            "roomId": room_id,
            "reqId": req_id,
            "fromSeat": prev["seat"],
            "index": index,
            "ev": ev,
            "oldEv": old_ev,
            "expiresAt": expires_at,
        })

    async def _on_correct_res(self, account_id: str, socket, m: dict):
        room_id = m.get("roomId")
        room = self.store.room(room_id) if isinstance(room_id, str) else None
        if room is None or not self._is_member(room, account_id):
            await self._send(socket, {"type": "room.err", "roomId": room_id, "code": "forbidden", "detail": "You are not in this room."})
            return
        if room["status"] != "playing":
            return
        pending = self._pending_corrections.get(room_id)
        req_id = m.get("reqId")
        if pending is None or req_id != pending["req_id"]:
            await self._send(socket, {"type": "room.err", "roomId": room_id, "code": "invalid_event", "detail": "No matching correction request."})
            return
        accept = m.get("accept")
        if not isinstance(accept, bool):
            await self._send(socket, {"type": "room.err", "roomId": room_id, "code": "invalid_event", "detail": "accept must be a boolean."})
            return
        seats = room["seats"]
        turn_seat = room["turnSeat"]
        if (
            not (0 <= turn_seat < len(seats))
            or seats[turn_seat].get("controllerAccountId") != account_id
            or account_id == pending["from_account"]
        ):
            await self._send(socket, {"type": "room.err", "roomId": room_id, "code": "forbidden", "detail": "Only the active opponent can respond to this correction."})
            return
        self._cancel_correction(room_id)
        if not accept:
            await self._refuse_correction(room_id, req_id)
            return
        old_log = room["log"]
        new_log = list(old_log)
        idx = pending["index"]
        if pending["ev"] is None:
            del new_log[idx]
        else:
            new_log[idx] = pending["ev"]
            if pending["cut"]:
                del new_log[idx + 1:]
        new_log = self._by_rules(room, new_log, idx, pending["from_seat"])
        scored = self._cut_short(room, new_log, idx) or fixtures.score(room, new_log)
        if scored:  # (as in _by_score)
            pending = {**pending, "next_seat": scored["current"], "finished": scored["winner"] is not None,
                       "winner_seat": scored["winner"]}
        if pending["next_seat"] is not None:
            new_turn_seat = pending["next_seat"]
        elif pending["ev"] is None:
            new_turn_seat = pending["from_seat"]
        else:
            new_turn_seat = room["turnSeat"]
        new_status = room["status"]
        new_code = hoststore._UNSET
        new_winner = room["winnerSeat"]
        start_confirm = False
        if pending["finished"]:
            new_winner = pending["winner_seat"]
            now_ms = db.now_ms()
            opponents = [aid for aid in self._controllers(room) if aid != pending["from_account"]]
            needs_confirm = any(not self._account_past_grace(room, aid, now_ms) for aid in opponents)
            new_status = "confirming" if needs_confirm else "finished"
            new_code = None
            start_confirm = needs_confirm
        new_seq = room["seq"] + 1
        try:
            room = self.store.update_room(
                room_id,
                status=new_status,
                code=new_code,
                log=new_log,
                seq=new_seq,
                turn_seat=new_turn_seat,
                winner_seat=new_winner,
            )
        except ValueError as e:
            await self._send(socket, {"type": "room.err", "roomId": room_id, "code": "log_full", "detail": str(e)})
            return
        vs = self._visit_state.setdefault(room_id, {"visit_start": len(new_log), "prev_visit": None})
        prev = vs.get("prev_visit")
        if prev is not None and new_turn_seat == prev["seat"]:
            vs["visit_start"] = prev["start"]
            vs["prev_visit"] = None
        else:
            vs["visit_start"] = len(new_log)
            if prev is not None and len(new_log) < len(old_log):
                vs["prev_visit"] = {**prev, "end": max(prev["start"], len(new_log))}
        if start_confirm:
            self._confirms[room_id] = {pending["from_account"]: new_winner}
            self._start_confirm_timer(room_id)
        if new_status == "finished":
            self._snaps.pop(room_id, None)
        await self._broadcast(room_id, {
            "type": "room.correct.res",
            "roomId": room_id,
            "reqId": req_id,
            "accepted": True,
        })
        await self._broadcast_state(room)
        if new_status == "finished":
            await self._sync_room_presence(room)

    async def _on_react(self, account_id: str, socket, m: dict):
        room_id = m.get("roomId")
        room = self.store.room(room_id) if isinstance(room_id, str) else None
        if room is None or not self._is_member(room, account_id):
            await self._send(socket, {"type": "room.err", "roomId": room_id, "code": "forbidden", "detail": "You are not in this room."})
            return
        if room["status"] not in ("playing", "confirming", "finished"):
            await self._send(socket, {"type": "room.err", "roomId": room_id, "code": "not_playing", "detail": "Reactions are only available during or after a match."})
            return
        code = m.get("code")
        if not isinstance(code, str) or code not in REACT_CODES:
            await self._send(socket, {"type": "room.err", "roomId": room_id, "code": "invalid_reaction", "detail": "Unknown reaction code."})
            return
        now = time.time()
        last = self._react_times.get(account_id)
        if last is not None and now - last < self.react_cooldown:
            await self._send(socket, {"type": "room.err", "roomId": room_id, "code": "rate_limited", "detail": "Wait a moment before reacting again."})
            return
        self._react_times[account_id] = now
        from_seat = next(
            (i for i, s in enumerate(room["seats"]) if s.get("controllerAccountId") == account_id),
            0,
        )
        await self._broadcast_from(room, account_id, {
            "type": "room.react",
            "roomId": room_id,
            "fromSeat": from_seat,
            "code": code,
        })

    async def _not_here(self, room: dict, socket) -> bool:
        """In a match between two who don't know each other nothing passes but the game and the ready-made reactions:
        no typed messages, voice, camera or close-ups. The app doesn't offer them there; this is for one that tries."""
        if not fixtures.is_random(room):
            return False
        await self._send(socket, {"type": "room.err", "roomId": room["id"], "code": RoomNotHere.code, "detail": NOT_HERE})
        return True

    def chat_of(self, room_id: str) -> list[dict]:
        """The room's last messages, oldest first, for a report of a player (playerreports.py)."""
        return list(self._chat.get(room_id, ()))

    async def _on_chat(self, account_id: str, socket, m: dict):
        room_id = m.get("roomId")
        room = self.store.room(room_id) if isinstance(room_id, str) else None
        if room is None or not self._is_member(room, account_id):
            await self._send(socket, {"type": "room.err", "roomId": room_id, "code": "forbidden", "detail": "You are not in this room."})
            return
        if await self._not_here(room, socket):
            return
        if room["status"] not in ("lobby", "playing", "confirming", "finished"):
            await self._send(socket, {"type": "room.err", "roomId": room_id, "code": "room_closed", "detail": "This room is closed."})
            return
        if not self._allow_chat(account_id):
            await self._send(socket, {"type": "room.err", "roomId": room_id, "code": "rate_limited", "detail": "Too many messages. Slow down."})
            return
        try:
            text = clean_chat_text(m.get("text"))
        except ValueError as e:
            code = str(e)
            detail = "Message is too long (max 200 characters)." if code == "chat_too_long" else "Enter a message."
            await self._send(socket, {"type": "room.err", "roomId": room_id, "code": code, "detail": detail})
            return
        seats = room["seats"]
        sender = next(
            ((i, s) for i, s in enumerate(seats) if s.get("controllerAccountId") == account_id and not s.get("isGuest")),
            None,
        ) or next(
            ((i, s) for i, s in enumerate(seats) if s.get("controllerAccountId") == account_id),
            None,
        )
        from_seat = sender[0] if sender is not None else 0
        from_name = (sender[1].get("displayName") if sender is not None else None) or "Player"
        msg = {
            "id": secrets.token_hex(6),
            "fromAccountId": account_id,
            "fromSeat": from_seat,
            "fromName": from_name,
            "text": text,
            "ts": db.now_ms(),
        }
        buf = self._chat.get(room_id)
        if buf is None:
            buf = deque(maxlen=CHAT_MAX_MESSAGES)
            self._chat[room_id] = buf
        buf.append(msg)
        await self._broadcast_from(room, account_id, {
            "type": "room.chat",
            "roomId": room_id,
            "msg": msg,
        })

    async def _on_confirm(self, account_id: str, socket, m: dict):
        room_id = m.get("roomId")
        room = self.store.room(room_id) if isinstance(room_id, str) else None
        if room is None or not self._is_member(room, account_id):
            await self._send(socket, {"type": "room.err", "roomId": room_id, "code": "forbidden", "detail": "You are not in this room."})
            return
        if room["status"] != "confirming":
            return
        seq = m.get("seq")
        if not _is_int(seq) or seq != room["seq"]:
            await self._send(socket, {"type": "room.resync", "room": self._enrich_room(room, account_id)})
            return
        winner_seat = m.get("winnerSeat")
        if winner_seat is not None and (not _is_int(winner_seat) or not (0 <= winner_seat < len(room["seats"]))):
            await self._send(socket, {"type": "room.err", "roomId": room_id, "code": "invalid_event", "detail": "Invalid winnerSeat."})
            return
        if fixtures.score(room) is not None:
            winner_seat = room["winnerSeat"]  # the host's own score: there is nothing to dispute
        if winner_seat != room["winnerSeat"]:
            self._cancel_room_timers(room_id)
            self._snaps.pop(room_id, None)
            room = self.store.update_room(room_id, status="disputed", winner_seat=None, code=None)
            await self._broadcast(room_id, {"type": "room.dispute", "roomId": room_id, "seq": room["seq"]})
            await self._broadcast_state(room)
            await self._sync_room_presence(room)
            return
        confirmed = self._confirms.setdefault(room_id, {})
        confirmed[account_id] = winner_seat
        if self._controllers(room).issubset(confirmed.keys()):
            self._cancel_room_timers(room_id)
            self._snaps.pop(room_id, None)
            room = self.store.update_room(room_id, status="finished", code=None)
            await self._broadcast_state(room)
            await self._sync_room_presence(room)

    async def _no_rematch(self, room_id: str, needed: int, gone: str, to: str | None = None):
        """A request lapses with whoever asked, and is not made to somebody who has left the end screen.
        to: the one account that is told. None: everybody in the room."""
        self._rematch_votes.pop(room_id, None)
        room = self.store.room(room_id)
        if room is None:
            return  # deleted with its host's account, while the other player was being told
        message = {
            "type": "room.rematch",
            "roomId": room_id,
            "votes": [],
            "needed": needed,
            "declined": True,
            "gone": True,
            "fromSeat": next((i for i, s in enumerate(room["seats"]) if s.get("controllerAccountId") == gone), 0),
            "fromAccountId": gone,
        }
        if to is None:
            return await self._broadcast(room_id, message)
        for sock in [sock for sock, aid in self._subs.get(room_id, {}).items() if aid == to]:
            await self._send(sock, message)

    async def _lapse_rematch(self, room_id: str, account_id: str):
        if account_id in self._rematch_votes.get(room_id, ()) and not self._account_connected_in(room_id, account_id):
            await self._no_rematch(room_id, 2, account_id)

    async def _on_rematch(self, account_id: str, socket, m: dict):
        room_id = m.get("roomId")
        room = self.store.room(room_id) if isinstance(room_id, str) else None
        if room is None or not self._is_member(room, account_id):
            await self._send(socket, {"type": "room.err", "roomId": room_id, "code": "forbidden", "detail": "You are not in this room."})
            return
        if room["status"] != "finished":
            await self._send(socket, {"type": "room.err", "roomId": room_id, "code": "not_finished", "detail": "Rematch is only available after a finished match."})
            return
        accept = m.get("accept")
        if not isinstance(accept, bool):
            await self._send(socket, {"type": "room.err", "roomId": room_id, "code": "invalid_event", "detail": "accept must be a boolean."})
            return
        self._subs.setdefault(room_id, {})[socket] = account_id
        self._sock_rooms.setdefault(socket, set()).add(room_id)
        controllers = self._controllers(room)
        from_seat = next(
            (i for i, s in enumerate(room["seats"]) if s.get("controllerAccountId") == account_id),
            0,
        )
        if not accept:
            self._rematch_votes.pop(room_id, None)
            await self._broadcast(room_id, {
                "type": "room.rematch",
                "roomId": room_id,
                "votes": [],
                "needed": len(controllers),
                "declined": True,
                "fromSeat": from_seat,
                "fromAccountId": account_id,
            })
            return
        gone = next((aid for aid in sorted(controllers) if not self._account_connected_in(room_id, aid)), None)
        if gone is not None:
            return await self._no_rematch(room_id, len(controllers), gone)
        if fixtures.is_random(room) and (self.finder.never_again(controllers) if self.finder else self.store.blocks_among(controllers)):
            # One has blocked, reported or given one star to the other since, so there is no rematch, whoever had already
            # said yes to one. Each hears that the other has gone, and nobody hears why.
            for aid in controllers:
                await self._no_rematch(room_id, len(controllers), *(controllers - {aid}), to=aid)
            return
        votes = self._rematch_votes.setdefault(room_id, set())
        votes.add(account_id)
        if not controllers.issubset(votes):
            await self._broadcast(room_id, {
                "type": "room.rematch",
                "roomId": room_id,
                "votes": sorted(votes),
                "needed": len(controllers),
                "declined": False,
                "fromSeat": from_seat,
                "fromAccountId": account_id,
            })
            return
        for aid in controllers:
            if self.store.active_room_for(aid) is not None:
                self._rematch_votes.pop(room_id, None)
                await self._send(socket, {"type": "room.err", "roomId": room_id, "code": "conflict", "detail": "A player is already in another active room."})
                return
        new_opts = self._normalize_opts(room["gameId"], room["opts"])
        new_opts["seed"] = secrets.randbelow(2**32)
        new_opts.pop("fixture", None)  # a rematch is a friendly: the fixture has its result
        new_seats = []
        for i, s in enumerate(room["seats"]):
            cid = s.get("controllerAccountId")
            new_seats.append({
                "seat": i,
                "controllerAccountId": cid,
                "displayName": s.get("displayName", "Player"),
                "isGuest": bool(s.get("isGuest", False)),
                "inputMode": clean_input_mode(s.get("inputMode"), self._has_cameras(cid) if cid else False),
                "ready": False,
                "connected": self._account_connected_in(room_id, cid) if cid else False,
            })
        if new_opts.get("first") in ("bull", "random"):
            new_seats = self._rotated(new_seats, 1)
        if fixtures.is_random(room):  # still two who don't know each other: it stays such a match, by the same rules
            new_id = fixtures.open_room(self.store, fixtures.RANDOM, secrets.token_hex(8), 0, room["gameId"], new_opts, new_seats)
        else:
            new_id = self.store.create_room(room["hostId"], room["gameId"], new_opts, new_seats)["id"]
        new_room = self.store.update_room(new_id, status="playing", code=None, turn_seat=0)
        self.store.count("match.started")
        self._visit_state[new_id] = {"visit_start": 0, "prev_visit": None}
        old_subs = self._subs.pop(room_id, {})
        new_subs = self._subs.setdefault(new_id, {})
        for sock, aid in old_subs.items():
            new_subs[sock] = aid
            srooms = self._sock_rooms.setdefault(sock, set())
            srooms.discard(room_id)
            srooms.add(new_id)
        self._rematch_votes.pop(room_id, None)
        self._chat.pop(room_id, None)
        self._rtc_state.pop(room_id, None)
        self._snaps.pop(room_id, None)
        await self._broadcast(new_id, {
            "type": "room.rematch",
            "roomId": room_id,
            "newRoom": self._enrich_room(new_room),
        })
        await self._sync_room_presence(new_room)

    async def _on_rtc_state(self, account_id: str, socket, m: dict):
        room_id = m.get("roomId")
        room = self.store.room(room_id) if isinstance(room_id, str) else None
        if room is None or not self._is_member(room, account_id):
            await self._send(socket, {"type": "room.err", "roomId": room_id, "code": "forbidden", "detail": "You are not in this room."})
            return
        going_off = m.get("audio") is False and m.get("video") is False  # that is always taken
        if not going_off and await self._not_here(room, socket):
            return
        if room["status"] not in RTC_ACTIVE_STATUSES:
            await self._send(socket, {"type": "room.err", "roomId": room_id, "code": "room_closed", "detail": "This room is closed."})
            return
        if not self._allow_rtc(account_id):
            await self._send(socket, {"type": "room.err", "roomId": room_id, "code": "rate_limited", "detail": "Too many media signals. Slow down."})
            return
        audio = m.get("audio")
        video = m.get("video")
        if not isinstance(audio, bool) or not isinstance(video, bool):
            await self._send(socket, {"type": "room.err", "roomId": room_id, "code": "invalid_rtc", "detail": "audio and video must be booleans."})
            return
        source = m.get("source", "none")
        if not isinstance(source, str) or source not in RTC_SOURCES:
            await self._send(socket, {"type": "room.err", "roomId": room_id, "code": "invalid_rtc", "detail": "Invalid media source."})
            return
        if not video:
            source = "none"
        was = self._rtc_state.get(room_id, {}).get(account_id, {})
        changed = (bool(was.get("video")), was.get("source", "none")) != (video, source)
        if not audio and not video:
            peers = self._rtc_state.get(room_id)
            if peers is not None:
                peers.pop(account_id, None)
                if not peers:
                    self._rtc_state.pop(room_id, None)
        else:
            self._rtc_state.setdefault(room_id, {})[account_id] = {
                "audio": audio,
                "video": video,
                "source": source,
            }
        await self._broadcast_from(room, account_id, {
            "type": "room.rtc.state",
            "roomId": room_id,
            "fromAccountId": account_id,
            "audio": audio,
            "video": video,
            "source": source,
        })
        watch = fixtures.watcher(room)
        if watch and watch.camera(self.store, room, account_id, video, changed):
            await self._broadcast_state(self.store.room(room_id))

    async def _on_rtc_sdp(self, account_id: str, socket, kind: str, m: dict):
        room_id = m.get("roomId")
        room = self.store.room(room_id) if isinstance(room_id, str) else None
        if room is None or not self._is_member(room, account_id):
            await self._send(socket, {"type": "room.err", "roomId": room_id, "code": "forbidden", "detail": "You are not in this room."})
            return
        if await self._not_here(room, socket):
            return
        if room["status"] not in RTC_ACTIVE_STATUSES:
            await self._send(socket, {"type": "room.err", "roomId": room_id, "code": "room_closed", "detail": "This room is closed."})
            return
        if not self._allow_rtc(account_id):
            await self._send(socket, {"type": "room.err", "roomId": room_id, "code": "rate_limited", "detail": "Too many media signals. Slow down."})
            return
        to_id = m.get("toAccountId")
        if not isinstance(to_id, str) or to_id == account_id or not self._is_member(room, to_id):
            await self._send(socket, {"type": "room.err", "roomId": room_id, "code": "invalid_target", "detail": "Target player is not in this room."})
            return
        if frozenset((account_id, to_id)) in self._apart(room):
            return  # nothing passes between them, and neither is told why
        sdp = m.get("sdp")
        if not isinstance(sdp, str) or not (1 <= len(sdp) <= RTC_SDP_MAX_CHARS):
            await self._send(socket, {"type": "room.err", "roomId": room_id, "code": "invalid_rtc", "detail": "Invalid SDP payload."})
            return
        await self._send_to_room_account(room_id, to_id, {
            "type": kind,
            "roomId": room_id,
            "fromAccountId": account_id,
            "sdp": sdp,
        })

    async def _on_rtc_ice(self, account_id: str, socket, m: dict):
        room_id = m.get("roomId")
        room = self.store.room(room_id) if isinstance(room_id, str) else None
        if room is None or not self._is_member(room, account_id):
            await self._send(socket, {"type": "room.err", "roomId": room_id, "code": "forbidden", "detail": "You are not in this room."})
            return
        if await self._not_here(room, socket):
            return
        if room["status"] not in RTC_ACTIVE_STATUSES:
            await self._send(socket, {"type": "room.err", "roomId": room_id, "code": "room_closed", "detail": "This room is closed."})
            return
        if not self._allow_rtc(account_id):
            await self._send(socket, {"type": "room.err", "roomId": room_id, "code": "rate_limited", "detail": "Too many media signals. Slow down."})
            return
        to_id = m.get("toAccountId")
        if not isinstance(to_id, str) or to_id == account_id or not self._is_member(room, to_id):
            await self._send(socket, {"type": "room.err", "roomId": room_id, "code": "invalid_target", "detail": "Target player is not in this room."})
            return
        if frozenset((account_id, to_id)) in self._apart(room):
            return  # nothing passes between them, and neither is told why
        cand = m.get("candidate")
        if not isinstance(cand, dict):
            await self._send(socket, {"type": "room.err", "roomId": room_id, "code": "invalid_rtc", "detail": "Invalid ICE candidate."})
            return
        raw_cand = cand.get("candidate")
        if not isinstance(raw_cand, str) or len(raw_cand) > RTC_ICE_MAX_CHARS:
            await self._send(socket, {"type": "room.err", "roomId": room_id, "code": "invalid_rtc", "detail": "Invalid ICE candidate string."})
            return
        clean_cand: dict = {"candidate": raw_cand}
        if "sdpMid" in cand:
            mid = cand["sdpMid"]
            if mid is not None and (not isinstance(mid, str) or len(mid) > RTC_SDP_MID_MAX_CHARS):
                await self._send(socket, {"type": "room.err", "roomId": room_id, "code": "invalid_rtc", "detail": "Invalid ICE sdpMid."})
                return
            clean_cand["sdpMid"] = mid
        if "sdpMLineIndex" in cand:
            mline = cand["sdpMLineIndex"]
            if mline is not None and (not _is_int(mline) or not (0 <= mline <= RTC_SDP_MLINE_MAX)):
                await self._send(socket, {"type": "room.err", "roomId": room_id, "code": "invalid_rtc", "detail": "Invalid ICE sdpMLineIndex."})
                return
            clean_cand["sdpMLineIndex"] = mline
        await self._send_to_room_account(room_id, to_id, {
            "type": "room.rtc.ice",
            "roomId": room_id,
            "fromAccountId": account_id,
            "candidate": clean_cand,
        })

    async def socket_left(self, account_id: str, socket):
        room_ids = self._sock_rooms.pop(socket, None)
        if room_ids:
            for room_id in list(room_ids):
                subs = self._subs.get(room_id)
                if subs is not None:
                    subs.pop(socket, None)
                    if not subs:
                        self._subs.pop(room_id, None)
                if self._account_connected_in(room_id, account_id):
                    continue
                await self._clear_rtc_peer(room_id, account_id)
                await self._lapse_rematch(room_id, account_id)
                room = self.store.room(room_id)
                if room is None or room["status"] not in hoststore.ACTIVE_ROOM_STATUSES:
                    continue
                changed = False
                seats = [dict(s) for s in room["seats"]]
                in_match = room["status"] in ("playing", "confirming") or self._in_bull(room)
                grace_until = db.now_ms() + int(self.grace_seconds * 1000) if in_match else None
                for s in seats:
                    if s.get("controllerAccountId") == account_id:
                        if s.get("connected"):
                            s["connected"] = False
                            changed = True
                        if in_match and s.get("graceUntil") is None:
                            s["graceUntil"] = grace_until
                            if room["status"] == "playing" and self._long_gone(room, account_id):
                                s["waited"] = True
                            changed = True
                watch = fixtures.watcher(room)
                if watch and watch.gone(self.store, room, account_id):
                    changed = True
                if changed:
                    room = self.store.update_room(room_id, seats=seats)
                    await self._broadcast_state(room)
                if in_match:
                    self.store.count("connection.dropped")
                    self._start_grace_timer(room_id, account_id)
        self._forget_line(account_id, socket)
        await self._sync_presence(account_id)

    async def account_leaving(self, account_id: str):
        """An account is about to be deleted: it leaves the match it is in, as if by the button, so the others are told.
        (A tournament's or league's own match is settled by the deletion itself: hoststore.delete_account.)"""
        if self.finder is not None:
            self.finder.drop(account_id)  # first, or a match could begin with it while the rest is done
        room = self.store.active_room_for(account_id)
        if room is not None and ("fixture" not in room["opts"] or fixtures.is_random(room)):
            await self.leave_room(account_id, room["id"])

    async def account_deleted(self, account_id: str, former_friend_ids=()):
        """Clean up in-memory room subscriptions, timers, caches and rate limits when an account is deleted."""
        self._account_socks.pop(account_id, None)
        self._presence_cache.pop(account_id, None)
        self._act_times.pop(account_id, None)
        self._react_times.pop(account_id, None)
        self._chat_times.pop(account_id, None)
        self._rtc_times.pop(account_id, None)
        self._snap_times.pop(account_id, None)
        for friend_id in former_friend_ids:
            await self._send_to_account(friend_id, {"type": "presence", "accountId": account_id, "state": "offline"})
        for key in [k for k in self._grace_tasks if k[1] == account_id]:
            self._cancel_grace(*key)
        for rid, votes in list(self._rematch_votes.items()):
            votes.discard(account_id)
            if not votes:
                self._rematch_votes.pop(rid, None)
        room_ids = (
            set(self._subs)
            | set(self._op_cache)
            | set(self._confirm_tasks)
            | set(self._holds)
            | set(self._pending_corrections)
            | set(self._visit_state)
            | set(self._rematch_votes)
            | set(self._rtc_state)
            | set(self._snaps)
            | {k[0] for k in self._grace_tasks}
        )
        for room_id in room_ids:
            self._detach_account(room_id, account_id)
            await self._clear_rtc_peer(room_id, account_id)
            if self.store.room(room_id) is None:
                self._clear_room(room_id)
