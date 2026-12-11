# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only

"""Which open app (tab) is scoring the board: one at a time (app.py, relay.py).

A tab claims the board with a random token it made for itself; the server never
logs it and no device name goes with it. Darts and take-outs go to the owner's
sockets only; with no owner they go to everyone, as before. When the owner's
last socket drops, the board stays its for GRACE seconds so a reload can claim
it again; after that it is free. Time is read lazily from `clock`, no timers.
"""
import time

GRACE = 10.0  # seconds a dropped owner keeps the board, for its token to come back


class BoardOwner:
    def __init__(self, clock=time.monotonic):
        self.clock = clock
        self.token: str | None = None
        self.sockets: set = set()  # the owner token's open sockets
        self._gone: float | None = None  # when the owner's last socket dropped

    def _expire(self):
        if self.token is not None and self._gone is not None and self.clock() - self._gone >= GRACE:
            self.token, self._gone = None, None
            self.sockets.clear()

    def claim(self, socket, token, force=False) -> list:
        """The (socket, message) pairs to send after this claim."""
        self._expire()
        if not isinstance(token, str) or not token:
            return []
        if self.token is not None and self.token != token and not force:
            return [(socket, {"type": "board", "owner": False, "busy": True})]
        told = []
        if self.token is not None and self.token != token:
            told = [(s, {"type": "board", "owner": False, "taken": True}) for s in self.sockets]
            self.sockets = set()
        self.token, self._gone = token, None
        self.sockets.add(socket)
        return told + [(socket, {"type": "board", "owner": True})]

    def release(self, token):
        if token is not None and token == self.token:
            self.token, self._gone = None, None
            self.sockets.clear()

    def left(self, socket):
        """A socket closed: if it was the owner's last, the grace starts."""
        self.sockets.discard(socket)
        if self.token is not None and not self.sockets and self._gone is None:
            self._gone = self.clock()

    def targets(self, everyone) -> list:
        """Who gets a dart or take-out out of `everyone` (the open sockets)."""
        self._expire()
        if self.token is None:
            return list(everyone)
        return [s for s in everyone if s in self.sockets]
