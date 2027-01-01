# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only

"""Find a match: 501 against somebody you don't know, picked by average in
online matches and by the stars players give each other ("matchmaking",
features.py). The averages and stars are onlineform.Form's.

`pair` says who plays whom. Every player has limits of their own, narrow at
first and wider the longer that player waits, and two are only put together when
it suits both. Somebody with few stars is offered to better rated players only
once those have found nobody else; others like them take them at once.

The two are then asked together (an Offer): both have to press Play within 30
seconds. With both in, they go straight into a room of the fixture kind "random"
(rooms.RoomsHub.begin_random), where the host keeps the score.

Who is looking is kept in memory only: a restart forgets it, and the apps ask
again. All of it changes on the event loop, with nothing waited for between a
look at how things stand and the change that rests on it. So nobody is found
twice, or put into a match while they take a seat in another room."""
import asyncio
import logging
import math
import secrets
from dataclasses import dataclass, field

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, StrictBool

from . import db, fixtures, hoststore, rooms

log = logging.getLogger("matchmaking")

# The match, the same for everybody: with a choice, the few who look at one time would wait for different ones.
MATCH = {"start": 501, "in": "straight", "out": "double", "legs": 2, "sets": 1, "maxDarts": 0, "first": "random"}

# Who suits whom. Gaps are in points of a three-dart average, waits in seconds. Narrow on purpose: tried on made-up
# days, wider ones (8, 12, 0.5 and 90) put players together almost as chance would, for 20 seconds less waiting.
TYPICAL = 40.0        # the average somebody new is taken to have, while there is no Form to say
KNOWN_DARTS = 60      # an average over this many darts counts for half of somebody's level, the typical one for the rest
GAP = 3               # the gap in level a player takes at first,
GAP_NEW = 9           # and this much more while nothing is known of them (half of it at KNOWN_DARTS)
GAP_A_SECOND = 0.15   # what each second of waiting adds
GAP_ANY_AFTER = 120   # having waited this long, any gap
GOOD_TRUST = 3.5      # rated this well or better, nobody has to wait for you;
POOR_TRUST = 1.0      # rated this badly,
HOLD_MOST = 180       # they have to have waited this long first
AGAIN_WAIT = 45       # the wait before somebody played in the last AGAIN_MS is offered again
AGAIN_MS = 3 * 3600_000
MET_MS = 24 * 3600_000  # played within this: somebody else is better, if there is anybody
# What makes one pair better than another, in points of average
COST_HOLD = 15        # for the worst rated of the two, at HOLD_MOST
COST_MET = 15
COST_WAIT = 15        # at most, taken off for the longer wait of the two: a point for every
COST_WAIT_EVERY = 20  # seconds

ANSWER_MS = 30_000    # to press Play
LATE_MS = 1000        # and this for an answer already on its way when the time ran out
APART_MS = 10 * 60_000  # two whose offer came to nothing aren't offered each other again for this long
AGAIN_ONCE_MS = 3600_000  # with a yes from both (a line had dropped) they are, at once: but only once in this time
AWAY_MS = 20_000      # no screen connected for this long: they have gone
NOES_MOST = 3         # so many times no to somebody found, within
NOES_MS = 3600_000    # this long, and
PAUSE_MS = 5 * 60_000  # they can't look for this long: nobody is to leaf through everybody who is there
FEW = 5               # with fewer others looking than this, nobody is told how many: one who is there and is never found
                      # for you has blocked you, reported you or given you 1 star, and you are not to find that out
SEARCHES_MOST = 300   # at one time: every look goes through every pair of them
SLOW = 20             # seconds others wait before they take you: from here on your app tells you why it is slow
WHY_MOST = 1000       # so many players, the newest, are still told why their search stopped when they come back to it
TICK = 1.0            # seconds between looks, while anybody is looking
MOMENT = 0.05         # seconds a look waits for what it sends to be taken


def level(average: float | None, darts: int, typical: float) -> float:
    """Where a player stands among the others: their average, leaning on the typical one while it rests on few darts."""
    if average is None:
        return typical
    return (average * darts + typical * KNOWN_DARTS) / (darts + KNOWN_DARTS)


def hold(trust: float) -> float:
    """How many seconds better rated players look for somebody else before they are offered this one."""
    return HOLD_MOST * min(1.0, max(0.0, (GOOD_TRUST - trust) / (GOOD_TRUST - POOR_TRUST)))


@dataclass(eq=False)
class Offer:
    """Two found for each other, until both have pressed Play or the time is up. Its id is then their match's."""
    id: str
    two: tuple[str, str]
    until: int
    yes: set = field(default_factory=set)

    def other(self, who: str) -> str:
        return self.two[1] if who == self.two[0] else self.two[0]


@dataclass(eq=False)
class Search:
    """Somebody looking for a match, with all that `pair` has to know of them."""
    id: str
    since: int                                   # when they began to look (ms)
    form: dict                                   # Form.of
    typical: float = TYPICAL
    avoid: set = field(default_factory=set)      # accounts never to be put with: blocked, reported, one star
    met: dict = field(default_factory=dict)      # {account: when} random matches of the last MET_MS
    apart: dict = field(default_factory=dict)    # {account: until when}, see APART_MS
    anybody: bool = False                        # they pressed "Play them now": no limits of their own
    name: str = ""
    mode: str = "manual"
    here: bool = False                           # a screen of theirs is connected,
    seen: int = 0                                # and when one last was
    offer: Offer | None = None
    notice: str | None = None                    # why their last offer came to nothing

    def __post_init__(self):
        darts = self.form["darts"]
        self.level = level(self.form["average"], darts, self.typical)
        self.hold = hold(self.form["trust"])
        self.gap = GAP + GAP_NEW * KNOWN_DARTS / (KNOWN_DARTS + darts)


def may_meet(x: Search, y: Search, now: int) -> bool:
    """Whether these two could be put together at all, however long they wait."""
    return (x.id != y.id and y.id not in x.avoid and x.id not in y.avoid
            and x.apart.get(y.id, 0) <= now and y.apart.get(x.id, 0) <= now)


def too_far(x: Search, y: Search, now: int) -> str | None:
    """What keeps y outside x's own limits by now: "average", "stars", or "again" (they have just played). None: nothing."""
    if x.anybody:
        return None
    waited = (now - x.since) / 1000
    if waited < GAP_ANY_AFTER and abs(x.level - y.level) > x.gap + GAP_A_SECOND * waited:
        return "average"
    if waited < y.hold - x.hold:
        return "stars"
    if waited < AGAIN_WAIT and now - x.met.get(y.id, -math.inf) < AGAIN_MS:
        return "again"
    return None


def accepts(x: Search, y: Search, now: int) -> bool:
    """Whether y is within x's own limits by now."""
    return too_far(x, y, now) is None


def cost(x: Search, y: Search, now: int) -> float:
    """What speaks against this pair: of all that suit, the cheapest are put together first."""
    met = max(x.met.get(y.id, -math.inf), y.met.get(x.id, -math.inf))
    longest = (now - min(x.since, y.since)) / 1000
    return (abs(x.level - y.level) + COST_HOLD * max(x.hold, y.hold) / HOLD_MOST + (COST_MET if now - met < MET_MS else 0)
            - min(COST_WAIT, longest / COST_WAIT_EVERY))


def pair(entries, now: int) -> list[tuple[str, str]]:
    """Who plays whom, of these Searches at this moment: every pair that suits both, the best first, each player once.
    Changes nothing, so that it can be tried out (tests/test_matchmaking.py)."""
    entries = list(entries)
    suits = []
    for i, x in enumerate(entries):
        for y in entries[i + 1:]:
            if accepts(x, y, now) and accepts(y, x, now) and may_meet(x, y, now):
                suits.append((cost(x, y, now), sorted((x.since, y.since)), sorted((x.id, y.id))))
    taken, pairs = set(), []
    for _, _, (a, b) in sorted(suits):  # (as good as each other: whoever has waited longest)
        if a not in taken and b not in taken:
            taken |= {a, b}
            pairs.append((a, b))
    return pairs


class LaterForm:
    """onlineform.Form, looked up each time it is asked for something: host.create makes it after the Matchmaker.
    Without one everybody counts as new, so anybody can be found for anybody."""

    def __init__(self, find):
        self.find = find

    def of(self, account_id: str) -> dict:
        form = self.find()
        return form.of(account_id) if form else {"average": None, "darts": 0, "stars": None, "ratings": 0, "trust": 4.0,
                                                 "shown_trust": 4.0, "done": 0, "dnf": 0}

    def typical(self) -> float:
        form = self.find()
        return form.typical() if form else TYPICAL

    def avoid(self, account_id: str) -> set:
        form = self.find()
        return form.avoid(account_id) if form else set()

    def met(self, account_id: str, since_ms: int) -> dict:
        form = self.find()
        return form.met(account_id, since_ms) if form else {}


def _card(form: dict, *keys) -> dict:
    """What is told of somebody. Never their trust: it is for matching alone."""
    return {k: form[k] for k in ("average", "stars", "ratings", *keys)}


def _me(form: dict) -> dict:
    # (slow: by the stars they can see themselves. By their trust it would tell them of a report, or of one bad rating.)
    return {**_card(form, "darts"), "slow": hold(form["shown_trust"]) >= SLOW}


class NotNow(Exception):
    """Why somebody can't start looking yet: the answer's status, a code for the app, and the words."""

    def __init__(self, status: int, code: str, detail: str):
        super().__init__(detail)
        self.status, self.code = status, code


class Matchmaker:
    """Who is looking, and who has been found for whom.

    form: the averages and stars (onlineform.Form, or anything like it). allowed(account): whether the feature is
    open to them. barred(account): why they may not play online now, or None (onlinesafety.barred)."""

    def __init__(self, store, hub, form, allowed=lambda who: True, barred=lambda who: None, clock=db.now_ms,
                 every: float = TICK):
        self.store, self.hub, self.form = store, hub, form
        self.allowed, self.barred, self.clock, self.every = allowed, barred, clock, every
        self.searches: dict[str, Search] = {}      # account -> theirs
        self.offers: dict[str, Offer] = {}         # its id -> it. Both its players are in self.searches
        self.apart: dict[frozenset, int] = {}      # two accounts -> until when (APART_MS)
        self.failed: dict[frozenset, int] = {}     # two who both said yes, and no match came of it -> when (AGAIN_ONCE_MS)
        self.noes: dict[str, list[int]] = {}       # account -> when it said no to somebody found (NOES_MS)
        self.lost: dict[str, int] = {}             # account -> when its line last went with somebody found (NOES_MS)
        self.paused: dict[str, int] = {}           # account -> until when it can't look again (PAUSE_MS)
        self.why: dict[str, str] = {}              # account -> why their last search stopped, until the next (WHY_MOST)
        self._told: dict[str, dict] = {}           # account looking -> what its screens were last told
        self._stopped: set[str] = set()            # accounts whose screens have yet to be told that it is over
        self._task: asyncio.Task | None = None
        self._sending: set[asyncio.Task] = set()   # what is being told, or begun (_meanwhile)
        self._last = 0
        hub.finder = self

    # ---------- what the players do ----------
    async def search(self, who: dict, mode: str | None = None, anybody: bool | None = None) -> dict:
        """Starts looking, or changes what was asked for: a second device, another way to score, "Play them now"."""
        me, now = who["id"], self.clock()
        if self.store.active_room_for(me) is not None:
            raise rooms.RoomConflict("You are already in an active room.")
        s = self.searches.get(me)
        if s is None:
            if self.paused.get(me, 0) > now:
                raise NotNow(429, "pause", "You said no to three players. You can look again in a few minutes.")
            if len(self.searches) >= SEARCHES_MOST:
                raise NotNow(503, "busy", "Too many players are looking right now. Try again in a minute.")
            s = self.searches[me] = self._new_search(who, now)
            self.why.pop(me, None)
            self.store.count("search.started")
        s.seen = now
        if mode is not None:
            s.mode = rooms.clean_input_mode(mode, self.hub._has_cameras(me))
        if anybody is not None:
            s.anybody = anybody
        return await self._carry_on(me)

    def _new_search(self, who: dict, now: int) -> Search:
        me = who["id"]
        self.apart = {two: until for two, until in self.apart.items() if until > now}
        self.failed = {two: at for two, at in self.failed.items() if at > now - AGAIN_ONCE_MS}
        self.paused = {who: until for who, until in self.paused.items() if until > now}
        self.noes = {who: times for who, times in self.noes.items() if times[-1] > now - NOES_MS}
        self.lost = {who: at for who, at in self.lost.items() if at > now - NOES_MS}
        apart = {other: until for two, until in self.apart.items() if me in two for other in two - {me}}
        # (Their name is the account's, and the same for as long as they look: with one of their own making, or that they
        # could change while somebody is asked to play them, they could write to a stranger.)
        return Search(me, now, self.form.of(me), self.form.typical(), self._avoid(me), self.form.met(me, now - MET_MS), apart,
                      name=hoststore.shown_nickname(who["nickname"]))

    def _avoid(self, me: str) -> set:
        """Whom they are not to be put with, of those looking now: blocked, reported or given one star by either of the two."""
        blocked = {other for two in self.store.blocks_among([me, *self.searches]) if me in two for other in two - {me}}
        return blocked | self.form.avoid(me)

    async def cancel(self, me: str) -> dict:
        """Stops looking, which also says no to somebody found. Not looking: they have read why it stopped."""
        if me in self.searches:
            self._stop(me, "stopped", "declined")
        elif self.why.pop(me, None):
            self._stopped.add(me)
        else:
            return self.state(me)
        return await self._carry_on(me)

    async def answer(self, me: str, offer_id: str, yes: bool, mode: str | None = None) -> dict | None:
        """Play, or Not now, to the player found. mode: how the screen it was pressed on scores. None: that offer is over."""
        offer = self.offers.get(offer_id)
        if offer is None or me not in offer.two or self._too_late(offer):
            state = await self._carry_on(me)
            room = self.store.active_room_for(me) if yes else None  # pressed twice, or on two devices: the match is on
            return state if room is not None and _ref(room) == offer_id else None
        if yes:
            s = self.searches[me]
            if mode is not None:
                s.mode = rooms.clean_input_mode(mode, self.hub._has_cameras(me))
            s.seen = self.clock()
            offer.yes.add(me)
        else:
            self._stop(me, "declined", "declined")
        return await self._carry_on(me)

    def drop(self, me: str):
        """Their account is suspended, or about to be deleted (rooms.py): out at once. The next look tells whoever was
        found for them. (So nothing in here can get in the way of the suspension.)"""
        if me in self.searches:
            self._stop(me)

    async def _carry_on(self, me: str) -> dict:
        """What follows from what they did, and how it stands for them then."""
        self._wake()
        await self._try()
        return self.state(me)

    # ---------- what follows from it (none of this waits for anything) ----------
    def _too_late(self, offer: Offer) -> bool:
        return self.clock() >= offer.until + LATE_MS

    def _stop(self, me: str, why: str | None = None, notice: str = "unanswered"):
        """Out of the search. notice: what is said to the player they had been found for, who goes back to looking."""
        offer = self.searches[me].offer
        if offer is not None:
            self._fell_through(offer, {me: why}, notice)
        else:
            self._out(me, why)

    def _out(self, me: str, why: str | None):
        del self.searches[me]
        if why in ("stopped", "away", "busy"):
            self.store.count("search.stopped")
        if why not in (None, "busy"):  # (in a room: true for only as long as they are, see _not_looking)
            self.why[me] = why
            if len(self.why) > WHY_MOST:
                del self.why[next(iter(self.why))]  # (the oldest: a new search takes theirs out, so each is put in anew)
        self._stopped.add(me)

    def _fell_through(self, offer: Offer, out: dict, notice: str):
        """No match came of it. out: {who stops looking: why}; the others look on, and the time they waited counts."""
        del self.offers[offer.id]
        self.store.count("search.unanswered")
        (a, b), two, now = offer.two, frozenset(offer.two), self.clock()
        if len(offer.yes) == 2 and self.failed.pop(two, 0) <= now - AGAIN_ONCE_MS:  # (they may find each other again at once)
            self.failed[two] = now
        else:
            self.apart[two] = self.searches[a].apart[b] = self.searches[b].apart[a] = now + APART_MS
        for me in offer.two:
            s = self.searches[me]
            s.offer = None
            left = me not in out and not s.here and self._too_late(offer)  # they pressed Play, and lost the line after it
            if me in out and self._is_no(me, out[me], s.here) or left and self._is_no(me, "missed", False):
                self._said_no(me)
            if me in out or self.paused.get(me, 0) > now:
                self._out(me, out.get(me, "missed"))
            elif offer.other(me) in out or s.here:  # (not to one whose line it was)
                s.notice = notice

    def _is_no(self, me: str, why: str | None, here: bool) -> bool:
        """Whether stopping for this reason, with somebody found for them, says no to that player. Going into another room
        does. A line that is lost doesn't, the first time in NOES_MS: from then on closing the app would be a way to do it."""
        if why in ("away", "missed") and not here:
            last, self.lost[me] = self.lost.get(me), self.clock()
            return last is not None and last > self.clock() - NOES_MS
        return why in ("declined", "stopped", "busy", "missed")

    def _said_no(self, me: str):
        now = self.clock()
        self.noes[me] = [t for t in self.noes.get(me, ()) if t > now - NOES_MS] + [now]
        if len(self.noes[me]) >= NOES_MOST:
            self.paused[me] = now + PAUSE_MS

    def _accounts(self, ids) -> dict[str, dict]:
        ids = list(ids)
        with self.store.connect() as c:
            return {r["id"]: hoststore._account(r)
                    for r in c.execute(f"SELECT * FROM accounts WHERE id IN ({','.join('?' * len(ids))})", ids)}

    def _check(self, ids):
        """Those of them who can't be given a match now stop looking: gone, not allowed to (any more), or in a room."""
        now = self.clock()
        ids = [me for me in ids if me in self.searches]
        if not ids:
            return
        accounts, held = self._accounts(ids), self.store.rooms_held()
        for me in ids:
            s, who = self.searches.get(me), accounts.get(me)
            if s is None:
                continue  # (stopped with the one before, whom they had been found for)
            s.here = bool(self.hub.screens(me))
            if s.here:
                s.seen = now
            if who is None or not self.allowed(who) or self.barred(who):
                self._stop(me)  # (their state says why)
            elif held.get(me):
                self._stop(me, "busy")
            elif now - s.seen >= AWAY_MS:
                self._stop(me, "away")

    def never_again(self, ids) -> bool:
        """Whether one of these accounts has blocked, reported or given one star to another of them, as of now."""
        return bool(self.store.blocks_among(ids)) or any(self.form.avoid(who) & set(ids) for who in ids)

    def _must_avoid(self, a: str, b: str) -> bool:
        """Their searches may be minutes old, so it is looked up again before they are put together."""
        if not self.never_again((a, b)):
            return False
        self.searches[a].avoid.add(b)
        self.searches[b].avoid.add(a)
        return True

    def _look(self):
        """One look at how things stand: who has gone, whose time is up, and who can be offered whom."""
        self._check(list(self.searches))
        for s in self.searches.values():
            if s.avoid & self.searches.keys():  # kept from somebody who is here: unless that has been taken back since
                s.avoid = self._avoid(s.id)
        for offer in list(self.offers.values()):
            if self._too_late(offer):
                self._fell_through(offer, {me: "missed" for me in offer.two if me not in offer.yes}, "unanswered")
        looking = True
        while looking:
            looking = False
            now = self.clock()
            for a, b in pair([s for s in self.searches.values() if s.offer is None and s.here], now):
                if self._must_avoid(a, b):
                    looking = True  # there may be somebody else for them
                    continue
                offer = Offer(secrets.token_hex(8), (a, b), now + ANSWER_MS)
                self.offers[offer.id] = offer
                for me in offer.two:
                    self.searches[me].offer, self.searches[me].notice = offer, None
                self.store.count("search.found")

    # ---------- and what has to be sent ----------
    async def tick(self):
        """Takes everything a step further, and tells the players it changes something for."""
        self._look()
        for offer in list(self.offers.values()):
            if len(offer.yes) == 2:
                await self._start(offer)
        await self._tell()

    async def _try(self):
        try:
            await self.tick()
        except Exception:  # the next look is as ever, and nobody's own request fails over what was wrong with others
            log.exception("the look for opponents failed")

    async def _start(self, offer: Offer):
        """Both have pressed Play: into their match, if it can still be. All is looked at again, because something may
        have been waited for since, and from here to the room being theirs nothing is."""
        self._check(offer.two)
        if self.offers.get(offer.id) is not offer:
            return  # begun, or over
        if self._must_avoid(*offer.two):
            return self._fell_through(offer, {}, "unanswered")
        two = [self.searches[me] for me in offer.two]
        if not all(s.here for s in two):
            return  # a line has just dropped. It has until the time is up to come back
        del self.offers[offer.id]
        for s in two:
            del self.searches[s.id]
            self._stopped.add(s.id)
        try:
            room = self.hub.begin_random([{"id": s.id, "name": s.name, "inputMode": s.mode} for s in two], offer.id, MATCH)
        except Exception:
            log.exception("a match between two found for each other did not start")
            for s in two:
                s.offer = None
                self.searches[s.id] = s  # they look on. (With a room after all, the next look takes them out.)
            return
        await self._meanwhile(self.hub.tell_begun(room))

    async def _tell(self):
        """Every screen of those for whom something is different from what they were last told."""
        news, told = [], {}
        for me in [*self.searches, *(self._stopped - self.searches.keys())]:
            if not self.hub.screens(me):
                continue  # still looking when a screen is back: that one is told then
            state = self.state(me)
            shown = {k: v for k, v in state.items() if k != "now"}
            if shown != self._told.get(me):
                news.append((me, state))
            if me in self.searches:
                told[me] = shown
        self._told, self._stopped = told, set()
        await self._meanwhile(*(self.hub.tell(me, {"type": "matchmaking", **state}) for me, state in news))

    async def _meanwhile(self, *work):
        """Does this, and waits only a moment for it to be done: whoever's app has stopped reading (RoomsHub._hand_over)
        must not keep everybody else from their match."""
        tasks = [asyncio.create_task(w) for w in work]
        self._sending.update(tasks)
        for task in tasks:
            task.add_done_callback(self._sent)
        if tasks:
            await asyncio.wait(tasks, timeout=MOMENT)

    def _sent(self, task: asyncio.Task):
        self._sending.discard(task)
        if not task.cancelled() and task.exception() is not None:
            log.error("telling the players failed", exc_info=task.exception())

    def _wake(self):
        if self.searches and (self._task is None or self._task.done()):
            self._task = asyncio.create_task(self._run())

    async def _run(self):
        while self.searches or self._stopped:  # (or somebody has yet to be told that it is over)
            await asyncio.sleep(self.every)
            await self._try()

    def close(self) -> list[asyncio.Task]:
        """The site is stopping. What is still running, for the hub to end with its own (RoomsHub.close)."""
        self.searches.clear()
        self.offers.clear()
        return [t for t in (self._task, *self._sending) if t is not None and not t.done()]

    # ---------- what their screens show ----------
    def state(self, me: str) -> dict:
        """All there is to know for this player's screens. `now` is a later one each time, so an app that gets two at
        once (an answer and a message) can tell which is the newer."""
        self._last = now = max(self.clock(), self._last + 1)
        s = self.searches.get(me)
        if s is None:
            return {**self._not_looking(me, now), "now": now, "me": _me(self.form.of(me))}
        out = {"now": now, "me": _me(s.form)}
        if s.offer is None:
            free, nearest = self._around(s, now)
            return {**out, "state": "searching", "since": s.since, "any": s.anybody, "notice": s.notice,
                    "others": free if free >= FEW else None,
                    "nearest": nearest and self._hint(nearest, too_far(s, nearest, now))}
        other = self.searches[s.offer.other(me)]
        return {**out, "state": "found", "offerId": s.offer.id, "until": s.offer.until,
                "opponent": {"name": other.name, "inputMode": other.mode, **_card(other.form, "darts", "done", "dnf")},
                "you": me in s.offer.yes, "they": other.id in s.offer.yes}

    @staticmethod
    def _hint(them: Search, why: str) -> dict:
        """Of somebody who is not offered yet: too little to tell who it is (their exact average would)."""
        average = them.form["average"]
        return {"inputMode": them.mode, "average": average if average is None else round(average),
                "stars": them.form["stars"], "why": why}

    def _not_looking(self, me: str, now: int) -> dict:
        room, until = self.store.active_room_for(me), self.paused.get(me, 0)
        if room is not None and fixtures.is_random(room):
            return {"state": "matched", "roomId": room["id"]}
        why = "barred" if self.barred(self._accounts([me]).get(me)) else "busy" if room is not None else self.why.get(me)
        return {"state": "idle", "why": why, "pausedUntil": until if until > now else None}

    def _around(self, s: Search, now: int) -> tuple[int, Search | None]:
        """How many others are looking, and the best of those who would play s now but are outside s's limits. (Those s is
        never put with are counted too: one fewer than somebody else sees would tell s that it is kept from someone.)"""
        free = [o for o in self.searches.values() if o is not s and o.offer is None and o.here]
        willing = [o for o in free if may_meet(s, o, now) and accepts(o, s, now) and not accepts(s, o, now)]
        return len(free), min(willing, key=lambda o: (cost(s, o, now), o.since, o.id), default=None)


def _ref(room: dict) -> str | None:
    return room["opts"]["fixture"]["ref"] if fixtures.is_random(room) else None


class Look(BaseModel):
    inputMode: str | None = None
    any: StrictBool | None = None


class Answer(BaseModel):
    offerId: str
    accept: StrictBool
    inputMode: str | None = None


def router(store, hub, signed_in, flags, barred, form, look_tries, answer_tries, see_tries, cancel_tries, admin_only: bool):
    """The routes, and the Matchmaker they work on. ..._tries: how often one account may, in a minute (host.Tries).
    admin_only: "online_admin_only", as for making rooms."""
    routes = APIRouter(prefix="/api/matchmaking")

    def allowed(who: dict) -> bool:
        return flags.on("matchmaking", who) and not (admin_only and not who.get("admin"))

    finder = Matchmaker(store, hub, form, allowed, barred)

    def let_in(request: Request, tries, shut: tuple[int, str] = (403, "This isn't open yet.")) -> dict:
        who = signed_in(request)
        if not allowed(who):
            raise HTTPException(*shut)
        if not tries.another(who["id"]):
            raise HTTPException(429, "Too many tries. Wait a minute.")
        return who

    @routes.get("")
    async def how_it_stands(request: Request):
        return finder.state(let_in(request, see_tries, (404, "Not Found"))["id"])  # (an app asks this to know whether to offer it)

    @routes.post("")
    async def look(request: Request, body: Look):
        who = let_in(request, look_tries)
        try:
            return await finder.search(who, body.inputMode, body.any)
        except NotNow as e:  # (with how things stand, as below)
            return JSONResponse({**finder.state(who["id"]), "detail": str(e), "code": e.code}, e.status)
        except rooms.RoomConflict as e:
            raise HTTPException(409, str(e))

    @routes.post("/cancel")
    async def cancel(request: Request):
        return await finder.cancel(let_in(request, cancel_tries)["id"])

    @routes.post("/answer")
    async def answer(request: Request, body: Answer):
        who = let_in(request, answer_tries)
        state = await finder.answer(who["id"], body.offerId, body.accept, body.inputMode)
        if state is None:  # (with how things stand instead, for the app to show)
            return JSONResponse({**finder.state(who["id"]), "detail": "That offer is over."}, 409)
        return state

    return routes, finder
