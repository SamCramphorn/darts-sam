# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only

"""The hosted version's switchboard between a person's cameras and their apps.

The computer the cameras are plugged into (the "helper", server/app.py with
link.py) cannot be reached from the internet, so it connects out to the host
and stays connected. Per account the relay holds that connection and the
connections of the person's open apps, and passes:

  darts and take-outs    helper -> the account's board-owning app (boardowner.py; every app while none owns it)
  the app's questions    (camera pictures, calibration, reports) app -> helper,
                         and the helper's answer back

Everything is in memory; a restart of the host just makes everyone reconnect.
A "socket" here is anything with `async send_text(str)` and `async close(code)`.

The helper's line carries JSON messages (bodies as base64, "" for none):
  helper -> host  {"t": "hello", "cameras", "calibrated", "platform", "version", "replay"}
                  {"t": "event", "event": {...}}        a dart or a take-out
                  {"t": "res", "id", "status", "type", "body"}
  host -> helper  {"t": "req", "id", "method", "path", "type", "body"}
                  {"t": "replay", "command": {...}}    only from the scoring app
                  {"t": "changed"}                      the account's data was written on the site: sync now
and to each app of the account {"type": "synced"} (poke) when its data changed.
"""
import asyncio
import base64
import json
import secrets

from .boardowner import BoardOwner

REPLACED = 4000   # close code: another helper took this account's place
FORGOTTEN = 4401  # close code: not (or no longer) paired; forget your token
POKE = 1.0        # seconds the writes of one moment are gathered into one poke


class NoHelper(Exception):
    """The account's helper is not connected, or left before answering."""


class TimedOut(Exception):
    """The helper did not answer in time."""


class Relay:
    def __init__(self):
        self._helpers: dict[str, object] = {}           # account id -> the helper's socket
        self._cameras: dict[str, int] = {}              # account id -> calibrated cameras, as the helper last said
        self._readiness: dict[str, str] = {}  # latest helper state for apps joining mid-calibration
        self._replay: set[str] = set()                  # helpers that advertise linked replay support
        self._recording: dict[str, object] = {}         # account id -> app controlling its recorder
        self._apps: dict[str, set] = {}                 # account id -> its apps' sockets
        self._owners: dict[str, BoardOwner] = {}        # account id -> which of its apps scores the board
        self._versions: dict[object, str] = {}          # app socket -> the web files stamp it is told
        self._waiting: dict[str, tuple[str, asyncio.Future]] = {}  # request id -> (account id, its answer)
        self._poking: dict[str, bool] = {}              # account id -> a poke is waiting (True: the helper is to be told too)
        self._loop = None                               # the host's loop, for poke() from other threads

    def connected(self, account_id: str) -> bool:
        return account_id in self._helpers

    def cameras(self, account_id: str) -> int:
        return self._cameras.get(account_id, 0)

    # ---------- apps ----------
    def _hello(self, account_id: str, socket) -> dict:
        hello = {"type": "hello", "cameras": self.cameras(account_id), "helper": self.connected(account_id),
                 "version": self._versions.get(socket, "")}
        if account_id in self._replay:
            hello["replay"] = True
        if account_id in self._readiness:
            hello["board_readiness"] = self._readiness[account_id]
        return hello

    async def _tell(self, account_id: str, message=None):
        """Send to every app of the account: `message`, or each its own hello."""
        for socket in list(self._apps.get(account_id, ())):
            try:
                await socket.send_text(json.dumps(message or self._hello(account_id, socket)))
            except Exception:
                self.app_left(account_id, socket)

    def poke(self, account_id: str, helper: bool = True):
        """The account's data was written: its apps are told {"type": "synced"} and, if `helper`, its helper
        {"t": "changed"}, once POKE seconds on (writes in between share it). Any thread; lost if nobody ever connected."""
        loop = self._loop
        if loop is not None and not loop.is_closed():
            loop.call_soon_threadsafe(self._poke, account_id, helper)

    def _poke(self, account_id: str, helper: bool):
        if account_id in self._poking:
            self._poking[account_id] |= helper
            return
        self._poking[account_id] = helper
        asyncio.ensure_future(self._poked(account_id))

    async def _poked(self, account_id: str):
        await asyncio.sleep(POKE)
        helper = self._poking.pop(account_id, False)
        socket = self._helpers.get(account_id) if helper else None
        if socket is not None:
            try:
                await socket.send_text(json.dumps({"t": "changed"}))
            except Exception:
                pass  # the line broke: the helper's own 60 s round catches up
        await self._tell(account_id, {"type": "synced"})

    async def _tell_board(self, account_id: str, event: dict):
        """A dart or take-out: to the app that owns the board, or to all while none does."""
        owner = self._owners.get(account_id)
        for socket in (owner.targets(self._apps.get(account_id, ())) if owner else list(self._apps.get(account_id, ()))):
            try:
                await socket.send_text(json.dumps(event))
            except Exception:
                self.app_left(account_id, socket)

    def recording(self, account_id: str) -> bool:
        return account_id in self._recording

    async def _command(self, account_id: str, command: dict):
        try:
            await self._helpers[account_id].send_text(json.dumps({"t": "replay", "command": command}))
        except Exception:
            self._recording.pop(account_id, None)  # line lost

    async def _stop(self, account_id: str, socket):
        if self._recording.get(account_id) is socket:
            del self._recording[account_id]
            await self._command(account_id, {"type": "replay", "stop": True})

    async def app_said(self, account_id: str, socket, text: str) -> bool:
        """An app's claim, release or replay command; True when that is what the message was."""
        if not text.startswith("{"):
            return False
        try:
            m = json.loads(text)
        except (ValueError, RecursionError):  # (the last: nested thousands deep)
            return False
        kind = m.get("type") if isinstance(m, dict) else None
        if kind not in ("claim", "release", "replay", "board_match"):
            return False
        owner = self._owners.setdefault(account_id, BoardOwner())
        if kind == "board_match":
            helper = self._helpers.get(account_id)
            if helper and socket in owner.sockets and len(text) <= 512:
                try:
                    await helper.send_text(json.dumps({"t": "board_match", "id": m.get("id"),
                                                       "finished": m.get("finished") is True}))
                except Exception:
                    pass  # a disconnected camera helper must not disconnect the scoring tab
            return True
        if kind == "replay":
            if account_id in self._replay and socket in owner.sockets and len(text) <= 1024:
                if m.get("stop"):
                    await self._stop(account_id, socket)
                else:
                    self._recording[account_id] = socket
                    await self._command(account_id, m)
            return True
        if kind == "release":
            owner.release(m.get("token"))
            replies = []
        else:
            replies = owner.claim(socket, m.get("token"), m.get("force") is True)
        recorder = self._recording.get(account_id)
        if recorder is not None and recorder not in owner.sockets:
            await self._stop(account_id, recorder)
        for sock, msg in replies:
            try:
                await sock.send_text(json.dumps(msg))
            except Exception:
                pass
        return True

    async def app_joined(self, account_id: str, socket, version: str):
        self._loop = asyncio.get_running_loop()
        self._apps.setdefault(account_id, set()).add(socket)
        self._versions[socket] = version
        await socket.send_text(json.dumps(self._hello(account_id, socket)))

    def app_left(self, account_id: str, socket):
        self._apps.get(account_id, set()).discard(socket)
        self._versions.pop(socket, None)
        if account_id in self._owners:
            self._owners[account_id].left(socket)
        if self._recording.get(account_id) is socket:
            asyncio.create_task(self._stop(account_id, socket))
        if not self._apps.get(account_id):
            self._apps.pop(account_id, None)

    # ---------- the helper ----------
    async def helper_joined(self, account_id: str, socket):
        self._loop = asyncio.get_running_loop()
        old = self._helpers.get(account_id)
        self._helpers[account_id] = socket
        self._cameras[account_id] = 0  # until it says hello
        self._readiness.pop(account_id, None)
        if old is not None and old is not socket:
            self._fail(account_id)
            await self._tell(account_id)  # discard clips before the replacement announces its own capabilities
            await self._close(old, REPLACED)

    async def helper_left(self, account_id: str, socket):
        if self._helpers.get(account_id) is not socket:
            return  # it was replaced; the new one stays
        del self._helpers[account_id]
        self._cameras.pop(account_id, None)
        self._readiness.pop(account_id, None)
        self._fail(account_id)
        await self._tell(account_id)

    async def drop_helper(self, account_id: str):
        """The person disconnected their cameras on the site."""
        socket = self._helpers.get(account_id)
        if socket is not None:
            await self.helper_left(account_id, socket)
            await self._close(socket, FORGOTTEN)

    @staticmethod
    async def _close(socket, code: int):
        try:
            await socket.close(code)
        except Exception:
            pass  # already gone

    def _fail(self, account_id: str):
        self._replay.discard(account_id)
        self._recording.pop(account_id, None)
        for rid, (owner, answer) in list(self._waiting.items()):
            if owner == account_id and not answer.done():
                answer.set_exception(NoHelper())

    async def helper_said(self, account_id: str, text: str, socket=None) -> dict | None:
        """One message from the account's helper. Returns a hello's fields, for the host to record."""
        if socket is not None and self._helpers.get(account_id) is not socket:
            return None  # messages in flight from a replaced or disconnected helper
        try:
            m = json.loads(text)
            kind = m["t"]
        except (ValueError, TypeError, KeyError, RecursionError):
            return None
        if kind == "hello":
            said = {k: m.get(k) for k in ("cameras", "calibrated", "platform", "version")}
            count = said["calibrated"] if isinstance(said["calibrated"], int) else 0
            self._cameras[account_id] = count
            if m.get("board_readiness") in ("ready", "waiting", "clear_board"):
                self._readiness[account_id] = m["board_readiness"]
            if m.get("replay") is True:
                self._replay.add(account_id)
            else:
                self._replay.discard(account_id)
                self._recording.pop(account_id, None)
            await self._tell(account_id)  # the apps learn a helper is there, and how many cameras score
            return said
        if kind == "event":
            event = m.get("event")
            # "hello" is the host's to say: it carries the host's own files stamp
            event_type = event.get("type") if isinstance(event, dict) else None
            if event_type == "board_readiness":
                if event.get("state") not in ("ready", "waiting", "clear_board"):
                    return None
                self._readiness[account_id] = event["state"]
            if event_type in ("dart", "takeout", "removed", "bounce") or (
                    event_type == "replay-missing" and self.recording(account_id)):
                await self._tell_board(account_id, event)
            elif event_type in ("camera_health", "camera_lineup", "camera_hold", "board_readiness"):
                await self._tell(account_id, event)
        if kind == "res":
            owner, answer = self._waiting.get(m.get("id"), (None, None))
            if owner == account_id and not answer.done():
                try:
                    answer.set_result((int(m["status"]), m.get("type"), base64.b64decode(m.get("body") or "")))
                except (ValueError, TypeError, KeyError):
                    answer.set_exception(NoHelper())
        return None

    async def request(self, account_id: str, method: str, path: str, content_type: str | None, body: bytes,
                      timeout: float = 35) -> tuple[int, str | None, bytes]:
        """Ask the account's helper; its (status, content type, body)."""
        socket = self._helpers.get(account_id)
        if socket is None:
            raise NoHelper()
        rid = secrets.token_hex(8)
        answer = asyncio.get_running_loop().create_future()
        self._waiting[rid] = (account_id, answer)
        try:
            await socket.send_text(json.dumps({"t": "req", "id": rid, "method": method, "path": path,
                                               "type": content_type, "body": base64.b64encode(body).decode()}))
            return await asyncio.wait_for(answer, timeout)
        except asyncio.TimeoutError:
            raise TimedOut()
        except NoHelper:
            raise
        except Exception:
            raise NoHelper()  # the line broke while sending
        finally:
            self._waiting.pop(rid, None)
