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
from collections import OrderedDict, deque

from . import db, hoststore

GAME_ID = re.compile(r"^[a-z0-9-]{1,32}$")
MAX_SEATS = 8
# Online seats are individual players. Local doubles have their own team setup.
GAME_MAX_SEATS = {
    "zombies": 4,
    "football-soccer": 2, "english-cricket": 2, "baseball": 2,
    "curling": 2, "snooker": 2, "petanque": 2, "sumo": 2,
}
SRC_MAX = 16
OP_CACHE_SIZE = 32
OP_ID_MAX = 64
GRACE_SECONDS = 120.0
CONFIRM_SECONDS = 10.0
HOLD_MAX_MS = 15000
CORRECT_SECONDS = 15.0
REACT_COOLDOWN_SECONDS = 3.0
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


class RoomNotFound(RoomError):
    """The room or invite code does not exist."""


class RoomForbidden(RoomError):
    """The account is not allowed to perform this action on the room."""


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
    return isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v)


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
        if "ts" in ev and ev["ts"] is not None:
            ts = ev["ts"]
            if not _is_int(ts) or ts < 0:
                raise ValueError("Invalid dart timestamp.")
            out["ts"] = ts
        if "src" in ev and ev["src"] is not None:
            src = ev["src"]
            if not isinstance(src, str) or len(src) > SRC_MAX:
                raise ValueError("Invalid dart source.")
            out["src"] = src
        return out
    if kind == "next":
        out = {"t": "next"}
        if "force" in ev and ev["force"] is not None:
            if not isinstance(ev["force"], bool):
                raise ValueError("force must be a boolean.")
            out["force"] = ev["force"]
        return out
    if kind == "bust":
        return {"t": "bust"}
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
        return out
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
    text = _CHAT_WS_CTRL.sub(" ", raw)
    text = _CHAT_CTRL.sub("", text).strip()
    if not text:
        raise ValueError("invalid_chat")
    if len(text) > CHAT_MAX_CHARS:
        raise ValueError("chat_too_long")
    return text


class RoomsHub:
    """Tracks live WebSocket room subscriptions and coordinates room actions."""

    def __init__(self, store: hoststore.Store, relay, ws_rate: int = 30,
                 grace_seconds: float = GRACE_SECONDS, confirm_seconds: float = CONFIRM_SECONDS,
                 correct_seconds: float = CORRECT_SECONDS, react_cooldown: float = REACT_COOLDOWN_SECONDS,
                 chat_rate: int = CHAT_RATE_LIMIT, chat_window: float = CHAT_RATE_WINDOW,
                 rtc_rate: int = RTC_RATE_LIMIT, rtc_window: float = RTC_RATE_WINDOW,
                 snap_rate: int = SNAP_RATE_LIMIT, snap_window: float = SNAP_RATE_WINDOW):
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
        self._subs: dict[str, dict[object, str]] = {}                # room_id -> {socket: account_id}
        self._sock_rooms: dict[object, set[str]] = {}                # socket -> {room_id, ...}
        self._act_times: dict[str, list[float]] = {}                 # account_id -> recent room.act timestamps
        self._leg_seq: dict[str, dict[str, int]] = {}
        self._op_cache: dict[str, OrderedDict[str, tuple[str, dict]]] = {}  # room_id -> opId -> (account_id, response)
        self._grace_tasks: dict[tuple[str, str], asyncio.Task] = {}  # (room_id, account_id) -> grace timer task
        self._confirm_tasks: dict[str, asyncio.Task] = {}            # room_id -> confirm timer task
        self._confirms: dict[str, dict[str, int | None]] = {}        # room_id -> {account_id: winner_seat}
        self._visit_state: dict[str, dict] = {}                      # room_id -> {visit_start, prev_visit}
        self._holds: dict[str, dict] = {}                            # room_id -> {next_seat, until_ms, task}
        self._pending_corrections: dict[str, dict] = {}              # room_id -> pending correction dict
        self._react_times: dict[str, float] = {}                     # account_id -> last reaction timestamp
        self._rematch_votes: dict[str, set[str]] = {}                # room_id -> set of controller account_ids
        self._account_socks: dict[str, set[object]] = {}             # account_id -> connected /ws sockets
        self._pending_invites: set[tuple[str, str]] = set()          # (room_id, invitee account_id) sent, not yet declined
        self._presence_cache: dict[str, str] = {}                    # account_id -> last broadcast presence state
        self._chat: dict[str, deque[dict]] = {}                      # room_id -> ephemeral ring buffer of recent messages
        self._chat_times: dict[str, list[float]] = {}                # account_id -> recent room.chat timestamps
        self._rtc_state: dict[str, dict[str, dict]] = {}             # room_id -> {account_id: {audio, video, source}}
        self._rtc_times: dict[str, list[float]] = {}                 # account_id -> recent room.rtc.* timestamps
        self._snaps: dict[str, OrderedDict[str, dict]] = {}          # room_id -> snap_id -> ephemeral JPEG dict
        self._snap_times: dict[str, list[float]] = {}                # account_id -> recent snap upload timestamps

    async def close(self):
        """Cancel all pending grace, confirmation, hold, and correction timer tasks."""
        tasks = (
            list(self._grace_tasks.values())
            + list(self._confirm_tasks.values())
            + [h["task"] for h in self._holds.values() if h.get("task") is not None]
            + [c["task"] for c in self._pending_corrections.values() if c.get("task") is not None]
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
        for sock, aid in list(self._subs.get(room_id, {}).items()):
            if aid != account_id:
                continue
            try:
                await sock.send_text(payload)
            except Exception:
                self._detach_socket(room_id, sock)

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

    def _cancel_correction(self, room_id: str):
        pending = self._pending_corrections.pop(room_id, None)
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

    def _enrich_room(self, room: dict) -> dict:
        room_id = room["id"]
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
        return {
            **room,
            "holdUntil": hold_until,
            "visitStart": visit_start,
            "prevVisit": prev_visit,
            "pendingCorrection": pending_out,
            "rematch": rematch_out,
            "chat": list(self._chat.get(room_id, ())),
            "rtcPeers": {aid: dict(st) for aid, st in self._rtc_state.get(room_id, {}).items()},
            "snaps": self._visible_snaps(room, visit_start, prev_visit),
        }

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
        self._pending_corrections.pop(room_id, None)
        await self._broadcast(room_id, {
            "type": "room.correct.res",
            "roomId": room_id,
            "reqId": req_id,
            "accepted": False,
            "reason": "timeout",
        })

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
        elif room["status"] == "playing":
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

    async def _send(self, socket, message: dict) -> bool:
        try:
            await socket.send_text(json.dumps(message))
            return True
        except Exception:
            return False

    async def _broadcast(self, room_id: str, message: dict):
        payload = json.dumps(message)
        for sock in list(self._subs.get(room_id, {})):
            try:
                await sock.send_text(payload)
            except Exception:
                self._detach_socket(room_id, sock)

    async def _broadcast_state(self, room: dict):
        await self._broadcast(room["id"], {"type": "room.state", "room": self._enrich_room(room)})

    # ---------- friend presence & invites ----------
    async def _send_to_account(self, account_id: str, message: dict):
        socks = self._account_socks.get(account_id)
        if not socks:
            return
        payload = json.dumps(message)
        for sock in list(socks):
            try:
                await sock.send_text(payload)
            except Exception:
                socks.discard(sock)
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
        msg = {"type": "presence", "accountId": account_id, "state": state}
        for friend_id in self.store.accepted_friend_ids(account_id):
            await self._send_to_account(friend_id, msg)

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
        self._account_socks.setdefault(account_id, set()).add(socket)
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
        if room["status"] != "lobby":
            raise RoomConflict("Invites can only be sent from a lobby.")
        rel = self.store.friendship(account["id"], target_id)
        if rel is not None and rel["status"] == "blocked":
            return True  # silent drop: never reveal block status
        if rel is None or rel["status"] != "accepted":
            raise RoomForbidden("You can only invite accepted friends.")
        self._pending_invites.add((room["id"], target_id))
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
        if (room["id"], account["id"]) not in self._pending_invites:
            raise RoomForbidden("No pending invitation.")
        self._pending_invites.discard((room["id"], account["id"]))
        await self._send_to_account(room["hostId"], {
            "type": "invite-declined",
            "from": {"nickname": account["nickname"]},
        })
        return True

    # ---------- HTTP lifecycle ----------
    async def create_room(self, account: dict, game_id: str, opts: dict | None = None,
                          display_name: str | None = None, input_mode: str | None = None) -> dict:
        if not isinstance(game_id, str) or not GAME_ID.match(game_id):
            raise RoomInvalid("Invalid game id.")
        opts = {} if opts is None else opts
        if not isinstance(opts, dict):
            raise RoomInvalid("Room options must be an object.")
        opts = self._normalize_opts(game_id, opts)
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

    async def join_room(self, account: dict, code: str, display_name: str | None = None,
                        input_mode: str | None = None) -> dict:
        room = self.store.room_by_code(code)
        if room is None:
            raise RoomNotFound("Room not found.")
        if self._is_member(room, account["id"]):
            if room["status"] in hoststore.ACTIVE_ROOM_STATUSES:
                return room
            raise RoomConflict("This room is no longer open.")
        if room["status"] != "lobby":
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
        await self._broadcast_state(room)
        await self._sync_presence(account["id"])
        return room

    async def get_room(self, account_id: str, room_id: str) -> dict:
        room = self.store.room(room_id)
        if room is None:
            raise RoomNotFound("Room not found.")
        if not self._is_member(room, account_id):
            raise RoomForbidden("You are not in this room.")
        return self._enrich_room(room)

    async def manage_seats(self, account: dict, room_id: str, action: str,
                           display_name: str | None = None, seat_index: int | None = None) -> dict:
        room = self.store.room(room_id)
        if room is None:
            raise RoomNotFound("Room not found.")
        if not self._is_member(room, account["id"]):
            raise RoomForbidden("You are not in this room.")
        if room["status"] != "lobby":
            raise RoomConflict("Seats can only be changed in the lobby.")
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
        return self._enrich_room(room)

    async def start_room(self, account_id: str, room_id: str) -> dict:
        room = self.store.room(room_id)
        if room is None:
            raise RoomNotFound("Room not found.")
        if room["hostId"] != account_id:
            raise RoomForbidden("Only the host can start the match.")
        if room["status"] != "lobby":
            raise RoomConflict("Room is not in lobby.")
        if len(room["seats"]) < 2:
            raise RoomConflict("At least two players are needed to start.")
        if len(room["seats"]) > self._max_seats(room["gameId"]):
            raise RoomConflict("Too many players for this game.")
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
        self._visit_state[room_id] = {"visit_start": len(room["log"]), "prev_visit": None}
        room = self.store.update_room(room_id, status="playing", opts=opts, seats=seats, turn_seat=0)
        await self._broadcast_state(room)
        await self._sync_room_presence(room)
        return self._enrich_room(room)

    def _abandon(self, room: dict, quitter: str) -> dict:
        winner = None
        if len(room["seats"]) == 2 and len(self._controllers(room)) == 2 and room["gameId"] != "zombies":
            if self.store.leg_completed(room):
                winner = next(s["seat"] for s in room["seats"] if s["controllerAccountId"] != quitter)
        return self.store.update_room(room["id"], status="abandoned", code=None,
                                      winner_seat=winner, quitter=quitter)

    async def claim_forfeit(self, account_id: str, room_id: str) -> dict:
        room = self.store.room(room_id)
        if room is None:
            raise RoomNotFound("Room not found.")
        controllers = self._controllers(room)
        if account_id not in controllers:
            raise RoomForbidden("You are not in this room.")
        if (room["status"] != "playing" or len(room["seats"]) != 2 or len(controllers) != 2
                or room["gameId"] == "zombies"):
            raise RoomConflict("A playing head-to-head room is required.")
        opponent, = controllers - {account_id}
        if (not self._account_connected_in(room_id, account_id)
                or self._account_connected_in(room_id, opponent)
                or not self._account_past_grace(room, opponent, db.now_ms())):
            raise RoomConflict("Opponent has not timed out.")
        room = self._abandon(room, opponent)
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
        if room["status"] == "lobby":
            if room["hostId"] == account_id:
                room = self.store.update_room(room_id, status="abandoned", code=None)
                await self._broadcast_state(room)
                self._clear_room(room_id)
                await self._sync_room_presence(room)
                return room
            seats = [s for s in room["seats"] if s.get("controllerAccountId") != account_id]
            for i, s in enumerate(seats):
                s["seat"] = i
            self._detach_account(room_id, account_id)
            await self._clear_rtc_peer(room_id, account_id)
            room = self.store.update_room(room_id, seats=seats)
            await self._broadcast_state(room)
            await self._sync_presence(account_id)
            return room
        if room["status"] in ("playing", "confirming"):
            room = self._abandon(room, account_id)
            self._cancel_room_timers(room_id)
            self._detach_account(room_id, account_id)
            await self._clear_rtc_peer(room_id, account_id)
            await self._broadcast_state(room)
            self._clear_room(room_id)
            await self._sync_room_presence(room)
            return room
        self._detach_account(room_id, account_id)
        await self._clear_rtc_peer(room_id, account_id)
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
        await self._broadcast(room_id, {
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
            self._clear_room(room_id)
            await self._sync_room_presence(room)
        now = time.time()
        for rid, buf in list(self._snaps.items()):
            for sid in [k for k, v in buf.items() if now - v["created"] > SNAP_TTL_SECONDS]:
                buf.pop(sid, None)
            if not buf:
                self._snaps.pop(rid, None)
        return res

    # ---------- WebSocket multiplex ----------
    async def handle_message(self, account_id: str, socket, text: str):
        if text == "ping":
            await self._send(socket, {"type": "pong"})
            return
        try:
            m = json.loads(text)
        except (ValueError, TypeError):
            return
        if not isinstance(m, dict):
            return
        kind = m.get("type")
        if kind == "ping":
            await self._send(socket, {"type": "pong"})
            return
        if kind == "room.sub":
            await self._on_sub(account_id, socket, m)
        elif kind == "room.ready":
            await self._on_ready(account_id, socket, m)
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

    async def _on_sub(self, account_id: str, socket, m: dict):
        room_id = m.get("roomId")
        room = self.store.room(room_id) if isinstance(room_id, str) else None
        if room is None:
            await self._send(socket, {"type": "room.err", "roomId": room_id, "code": "not_found", "detail": "Room not found."})
            return
        if not self._is_member(room, account_id):
            await self._send(socket, {"type": "room.err", "roomId": room_id, "code": "forbidden", "detail": "You are not in this room."})
            return
        self._subs.setdefault(room_id, {})[socket] = account_id
        self._sock_rooms.setdefault(socket, set()).add(room_id)
        changed = False
        if room["status"] in hoststore.ACTIVE_ROOM_STATUSES:
            self._cancel_grace(room_id, account_id)
            seats = [dict(s) for s in room["seats"]]
            for s in seats:
                if s.get("controllerAccountId") == account_id:
                    if not s.get("connected"):
                        s["connected"] = True
                        changed = True
                    if "graceUntil" in s:
                        s.pop("graceUntil", None)
                        changed = True
            if changed:
                room = self.store.update_room(room_id, seats=seats)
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
        if changed:
            await self._broadcast_state(room)
        else:
            await self._send(socket, {"type": "room.state", "room": self._enrich_room(room)})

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
        if room["status"] != "lobby":
            await self._send(socket, {"type": "room.err", "roomId": room_id, "code": "not_in_lobby", "detail": "Room is not in lobby."})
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
        if room["status"] != "lobby":
            await self._send(socket, {"type": "room.err", "roomId": room_id, "code": "not_in_lobby", "detail": "Room is not in lobby."})
            return
        mode = clean_input_mode(m.get("inputMode"), self._has_cameras(account_id))
        seats = [dict(s) for s in room["seats"]]
        for s in seats:
            if s.get("controllerAccountId") == account_id:
                s["inputMode"] = mode
        room = self.store.update_room(room_id, seats=seats)
        await self._broadcast_state(room)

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
            await self._send(socket, {"type": "room.err", "roomId": room_id, "code": "visit_holding", "detail": "Visit is holding for review."})
            return
        base_seq = m.get("baseSeq")
        if not _is_int(base_seq) or base_seq != room["seq"]:
            await self._send(socket, {"type": "room.resync", "room": self._enrich_room(room)})
            return
        try:
            ev = validate_ev(m.get("ev"))
        except ValueError as e:
            await self._send(socket, {"type": "room.err", "roomId": room_id, "code": "invalid_event", "detail": str(e)})
            return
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
        new_turn_seat = turn_seat if start_hold else target_turn_seat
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
            await self._send(socket, {"type": "room.resync", "room": self._enrich_room(room)})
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
        new_seq = room["seq"] + 1
        self._cancel_hold(room_id)
        room = self.store.update_room(room_id, log=new_log, seq=new_seq)
        state_msg = {"type": "room.state", "room": self._enrich_room(room)}
        if op_id is not None:
            self._cache_op(room_id, op_id, account_id, state_msg)
        await self._broadcast(room_id, state_msg)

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
            await self._send(socket, {"type": "room.resync", "room": self._enrich_room(room)})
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
        next_seat = m.get("nextSeat")
        if next_seat is not None and (not _is_int(next_seat) or not (0 <= next_seat < len(seats))):
            await self._send(socket, {"type": "room.err", "roomId": room_id, "code": "invalid_event", "detail": "Invalid nextSeat."})
            return
        new_log = list(room["log"])
        new_log[index] = ev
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
        state_msg = {"type": "room.state", "room": self._enrich_room(room)}
        if op_id is not None:
            self._cache_op(room_id, op_id, account_id, state_msg)
        await self._broadcast(room_id, state_msg)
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
        if not isinstance(req_id, str) or not (1 <= len(req_id) <= OP_ID_MAX):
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
        expires_at = db.now_ms() + int(self.correct_seconds * 1000)
        task = asyncio.create_task(self._correct_timeout(room_id, req_id))
        self._pending_corrections[room_id] = {
            "req_id": req_id,
            "from_seat": prev["seat"],
            "from_account": account_id,
            "index": index,
            "ev": ev,
            "old_ev": old_ev,
            "next_seat": next_seat,
            "finished": finished,
            "winner_seat": winner_seat if finished else None,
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
            await self._broadcast(room_id, {
                "type": "room.correct.res",
                "roomId": room_id,
                "reqId": req_id,
                "accepted": False,
            })
            return
        new_log = list(room["log"])
        idx = pending["index"]
        if pending["ev"] is None:
            del new_log[idx]
        else:
            new_log[idx] = pending["ev"]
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
            if prev is not None and pending["ev"] is None:
                vs["prev_visit"] = {**prev, "end": max(prev["start"], prev["end"] - 1)}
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
        await self._broadcast(room_id, {
            "type": "room.react",
            "roomId": room_id,
            "fromSeat": from_seat,
            "code": code,
        })

    async def _on_chat(self, account_id: str, socket, m: dict):
        room_id = m.get("roomId")
        room = self.store.room(room_id) if isinstance(room_id, str) else None
        if room is None or not self._is_member(room, account_id):
            await self._send(socket, {"type": "room.err", "roomId": room_id, "code": "forbidden", "detail": "You are not in this room."})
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
        await self._broadcast(room_id, {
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
            await self._send(socket, {"type": "room.resync", "room": self._enrich_room(room)})
            return
        winner_seat = m.get("winnerSeat")
        if winner_seat is not None and (not _is_int(winner_seat) or not (0 <= winner_seat < len(room["seats"]))):
            await self._send(socket, {"type": "room.err", "roomId": room_id, "code": "invalid_event", "detail": "Invalid winnerSeat."})
            return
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
        new_room = self.store.create_room(room["hostId"], room["gameId"], new_opts, new_seats)
        new_id = new_room["id"]
        new_room = self.store.update_room(new_id, status="playing", code=None, turn_seat=0)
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
        await self._broadcast(room_id, {
            "type": "room.rtc.state",
            "roomId": room_id,
            "fromAccountId": account_id,
            "audio": audio,
            "video": video,
            "source": source,
        })

    async def _on_rtc_sdp(self, account_id: str, socket, kind: str, m: dict):
        room_id = m.get("roomId")
        room = self.store.room(room_id) if isinstance(room_id, str) else None
        if room is None or not self._is_member(room, account_id):
            await self._send(socket, {"type": "room.err", "roomId": room_id, "code": "forbidden", "detail": "You are not in this room."})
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
                room = self.store.room(room_id)
                if room is None or room["status"] not in hoststore.ACTIVE_ROOM_STATUSES:
                    continue
                changed = False
                seats = [dict(s) for s in room["seats"]]
                in_match = room["status"] in ("playing", "confirming")
                grace_until = db.now_ms() + int(self.grace_seconds * 1000) if in_match else None
                for s in seats:
                    if s.get("controllerAccountId") == account_id:
                        if s.get("connected"):
                            s["connected"] = False
                            changed = True
                        if in_match and s.get("graceUntil") is None:
                            s["graceUntil"] = grace_until
                            changed = True
                if changed:
                    room = self.store.update_room(room_id, seats=seats)
                    await self._broadcast_state(room)
                if in_match:
                    self._start_grace_timer(room_id, account_id)
        socks = self._account_socks.get(account_id)
        if socks is not None:
            socks.discard(socket)
            if not socks:
                self._account_socks.pop(account_id, None)
        await self._sync_presence(account_id)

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
