# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only

"""Account sync, the home server's side: its games and the paired account's kept alike.

One round posts what has changed here since the "push" cursor to the site's
/api/helper/sync and takes in what has changed there since the "pull" cursor
(syncdata.py). Cursors move only once a page has gone both ways, and applying a
record twice changes nothing, so a round cut short is simply done again. After a holder
is chosen, the name here is held back until the account's has come down
(syncdata.first_name says which of the two is kept). Rounds
are made at the start, every EVERY seconds, and SETTLE seconds after nudge().

Runs only for a pairing that says which player here the account is (app.py).
"""
import asyncio
import hashlib
import json
import threading
import time

from . import db, share, syncdata

EVERY = 60             # seconds between rounds with nothing to prompt one
SETTLE = 3             # after a nudge, so the saves of one moment go together
PAGE = 200             # changes each way in one request
MOST = 3 * 2**20       # bytes of one request: under the site's limit on what it takes (limits.py)


class Forgotten(Exception):
    """The site no longer knows this token."""


def disconnect(host: str, token: str):
    """Tell the site to forget this server. Best effort: it may not be there."""
    try:
        share.call(host.rstrip("/") + "/api/helper/sync", token, "DELETE", timeout=5)
    except Exception:
        pass


class Sync:
    """holder: the player here who is the account. cursors: {"push", "pull"};
    save(cursors) keeps them, with "last_sync" (when the good round ended, epoch s). forgotten(): the site no longer knows us.
    db_path: the database to work on (None: the usual one). name_first: the holder was
    just chosen and the names are not settled yet; save() is told "name_first": False once they are.
    applied(): a round took records in from the site (called on a worker thread)."""

    def __init__(self, host: str, token: str, holder: int, cursors: dict, save, forgotten=lambda: None, db_path=None,
                 name_first: bool = False, applied=lambda: None):
        self.applied = applied
        self.host, self.token, self.holder = host.rstrip("/"), token, holder
        self.cursors, self.save, self.forgotten, self.db_path = dict(cursors), save, forgotten, db_path
        self.name_first = name_first
        self.link_id = hashlib.sha256(token.encode()).hexdigest()[:16]  # names this pairing's stand-ins
        self._lock = threading.Lock()  # held while taking a page in: nothing is written once stop() has returned
        self._stopped = False
        self._loop = None
        self._halt = asyncio.Event()  # stop()
        self._wake = asyncio.Event()  # nudge(), or stop()

    async def run(self):
        """Keep in step until stop(), or until the site says we are forgotten."""
        self._loop = asyncio.get_running_loop()
        wait, said = 2, False
        while not self._stopped:
            try:
                more = await asyncio.to_thread(self._page)
            except Forgotten:
                if not self._stopped:
                    self.stop()
                    self.forgotten()
                return
            except Exception as e:  # not there just now, or an answer that can't be used: the cursors stay
                if not said:
                    print(f"account sync: {e}; will keep trying", flush=True)
                    said = True
                await self._wait(self._halt, wait)
                wait = min(wait * 2, 30)
                continue
            wait, said = 2, False
            if not more and await self._wait(self._wake, EVERY):
                await self._wait(self._halt, SETTLE)
                self._wake.clear()

    def stop(self):
        with self._lock:
            self._stopped = True
        if self._loop and not self._loop.is_closed():
            self._loop.call_soon_threadsafe(self._halt.set)
            self._loop.call_soon_threadsafe(self._wake.set)

    def nudge(self):
        """Something was saved here: don't wait for the next round. Any thread may call."""
        if self._loop and not self._loop.is_closed():
            self._loop.call_soon_threadsafe(self._wake.set)

    @staticmethod
    async def _wait(event: asyncio.Event, seconds: float) -> bool:
        try:
            await asyncio.wait_for(event.wait(), seconds)
            return True
        except asyncio.TimeoutError:
            return False

    def _page(self) -> bool:
        """One request each way. True: either side has more."""
        with db.at(self.db_path):
            limit = PAGE
            while True:
                batch = syncdata.changes_since(self.cursors["push"], self.holder, limit)
                if self.name_first:
                    batch["records"] = [r for r in batch["records"] if r["kind"] != "name"]
                body = {"cursor": self.cursors["pull"], "records": batch["records"], "limit": PAGE}
                if limit == 1 or len(json.dumps(body)) <= MOST:
                    break
                limit //= 2
            status, answer = share.call(self.host + "/api/helper/sync", self.token, "POST", body, timeout=30)
            if status == 401:
                raise Forgotten
            if status != 200:
                raise OSError(f"the site answered {status} {answer.get('detail') or ''}".strip())
            records, pull, more = answer["records"], int(answer["cursor"]), answer["more"]
            with self._lock:
                if self._stopped:
                    return False
                settled = {}
                theirs = next((r for r in records if r["kind"] == "name"), None) if self.name_first else None
                if theirs:
                    syncdata.first_name(theirs, self.holder)
                    records = [r for r in records if r is not theirs]
                    self.name_first, settled = False, {"name_first": False}
                took = syncdata.apply_changes(records, self.holder, self.link_id)["applied"]
                self.cursors = {"push": batch["cursor"], "pull": pull}
                self.save({**self.cursors, **settled, "last_sync": int(time.time())})
            if took:
                self.applied()
            return batch["more"] or more or bool(settled)  # settled: the name here may have to go up
