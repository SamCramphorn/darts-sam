# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only

"""Find a match (server/matchmaking.py): who is put with whom, both having to press Play, everything that can come
in between, and what is refused. Then the match itself, between two who don't know each other (server/rooms.py), and
a made-up evening that shows who gets how many matches.
Run: python -m tests.test_matchmaking
"""
import asyncio
import contextlib
import copy
import heapq
import inspect
import itertools
import json
import logging
import math
import random
import statistics
import tempfile
import time
from pathlib import Path
from types import SimpleNamespace

import httpx2 as httpx
import websockets
from fastapi.testclient import TestClient

from server import db, features, fixtures, host, hoststore, matchmaking, onlineform, onlinesafety, rooms
from server.matchmaking import (AGAIN_WAIT, GAP_A_SECOND, GAP_ANY_AFTER, HOLD_MOST, Matchmaker, Search, accepts, hold, level,
                                may_meet, pair, too_far)
from tests.test_online import Sock, free_port, recv_json, start_host
from tests.test_online_tournaments import confirm, throw, throw_legs
from tests.test_onlinesafety import lines, site

ON = "online, playerReports, playerBlock, accountSuspend, onlineRules, featureCounts, matchmaking"
NOW = 1_800_000_000_000
JPEG = b"\xff\xd8\xff\xe0" + b"\x00" * 100 + b"\xff\xd9"


def new(**more) -> dict:
    """What onlineform.Form.of says of somebody who has played nobody yet."""
    return {"average": None, "darts": 0, "stars": None, "ratings": 0, "trust": 4.0, "shown_trust": 4.0, "done": 0, "dnf": 0, **more}


def known(average, **more) -> dict:
    return new(average=average, darts=600, **more)


# ---------- who is put with whom ----------
# (How long things take is worked out from the numbers at the top of matchmaking.py, so that those can be tuned.)
def looking(name, form, waited=0, **more) -> Search:
    return Search(name, NOW - waited * 1000, form, **more)


def reach(x: dict, y: dict) -> int:
    """The seconds somebody like x waits before somebody like y is within their limits."""
    x, y = looking("x", x), looking("y", y)
    return min(GAP_ANY_AFTER, math.ceil(max(0, abs(x.level - y.level) - x.gap) / GAP_A_SECOND))


def first(x, y, most=900):
    """How many more seconds both wait before they are put together. None: never."""
    return next((s for s in range(most) if pair([x, y], NOW + s * 1000)), None)


def test_level():
    assert level(None, 0, 40.0) == 40.0  # nobody has seen them throw: in the middle
    assert level(70.0, 60, 40.0) == 55.0
    assert 67 < level(70.0, 600, 40.0) < 70


def test_hold():
    assert [hold(t) / HOLD_MOST for t in (5.0, 4.0, 3.5, 2.25, 1.0, 0.5)] == [0, 0, 0, 0.5, 1, 1]


def test_averages_have_to_be_close_and_less_so_the_longer_they_wait():
    a, far = looking("a", known(40)), reach(known(40), known(52))
    assert first(a, looking("b", known(42))) == 0
    assert 0 < far < GAP_ANY_AFTER and first(a, looking("b", known(52))) == far
    assert first(a, looking("b", known(100))) == GAP_ANY_AFTER
    # the limits are each player's own: one who has waited for ages takes anybody, but isn't forced on somebody new
    assert first(looking("a", known(40), waited=600), looking("b", known(52))) == far
    # little is known of a new player, so they take a wider gap; the other one still has to wait
    assert reach(new(), known(52)) < far and first(looking("n", new()), looking("b", known(52))) == far
    assert first(looking("n", new()), looking("m", new())) == 0


def test_play_them_now():
    a, b = looking("a", known(40), anybody=True), looking("b", known(100))
    assert accepts(a, b, NOW) and first(a, b) == GAP_ANY_AFTER  # only for their own limits, not for the other's
    assert first(a, looking("b", known(100), waited=GAP_ANY_AFTER)) == 0
    assert first(looking("a", known(40)), looking("b", known(100), waited=GAP_ANY_AFTER)) == GAP_ANY_AFTER
    assert first(looking("a", known(40), anybody=True), looking("b", known(40, trust=1.0))) == 0


def test_few_stars_are_offered_only_once_nobody_else_turned_up():
    good, bad = known(45), known(45, trust=1.0)
    assert first(looking("a", good), looking("b", bad)) == HOLD_MOST
    assert first(looking("a", good), looking("b", bad, waited=800)) == HOLD_MOST  # however long they have waited themselves
    assert first(looking("a", good, waited=HOLD_MOST - 20), looking("b", bad)) == 20
    assert first(looking("a", bad), looking("b", bad)) == 0  # others like them: at once
    middling = known(45, trust=2.25)
    assert first(looking("a", good), looking("b", middling)) == HOLD_MOST / 2
    assert first(looking("a", middling), looking("b", bad)) == HOLD_MOST / 2
    # with somebody else there, it is somebody else
    three = [looking("a", good, waited=HOLD_MOST), looking("b", bad, waited=HOLD_MOST), looking("c", good)]
    assert pair(three, NOW) == [("a", "c")]


def test_the_same_two_again():
    hour = 3600_000
    a = looking("a", known(45), met={"b": NOW - hour})
    b = looking("b", known(45), met={"a": NOW - hour})
    assert first(a, b) == AGAIN_WAIT and too_far(a, b, NOW) == "again"
    a, b = looking("a", known(45), met={"b": NOW - 4 * hour}), looking("b", known(45), met={"a": NOW - 4 * hour})
    assert first(a, b) == 0
    assert pair([a, b, looking("c", known(47))], NOW) == [("a", "c")]  # but somebody new is better, if a little further off


def test_never_again():
    a, b = known(45), known(45)
    assert first(looking("a", a, avoid={"b"}), looking("b", b)) is None
    assert first(looking("a", a), looking("b", b, avoid={"a"})) is None
    assert first(looking("a", a, avoid={"b"}, anybody=True), looking("b", b, anybody=True, waited=900)) is None
    assert first(looking("a", a, apart={"b": NOW + 10_000}), looking("b", b)) == 10  # an offer that came to nothing


def test_the_best_pairs_first():
    four = [looking(n, known(avg), waited=GAP_ANY_AFTER) for n, avg in (("a", 40), ("b", 44), ("c", 45), ("d", 48))]
    assert pair(four, NOW) == [("b", "c"), ("a", "d")]
    # as good as each other: the longest wait
    assert pair([looking("a", known(45)), looking("b", known(45), waited=3), looking("c", known(45), waited=9)], NOW) == [("b", "c")]
    assert pair([], NOW) == [] and pair(four[:1], NOW) == []


def test_any_crowd():
    """Whoever is there: only pairs that suit both, nobody twice, nobody left over who could have played, the same
    whatever order they come in, and nothing changed by looking."""
    rng = random.Random(501)
    for _ in range(300):
        names = [f"p{i}" for i in range(rng.randrange(2, 14))]
        crowd = [looking(n, rng.choice((new(), known(rng.gauss(45, 12), trust=rng.choice((4.2, 3.0, 1.3))))), rng.randrange(150),
                         anybody=rng.random() < 0.1, avoid=set(rng.sample(names, 1)) - {n},
                         met={rng.choice(names): NOW - rng.randrange(6 * 3600_000)}) for n in names]
        before = [copy.deepcopy(vars(s)) for s in crowd]
        pairs, by = pair(crowd, NOW), {s.id: s for s in crowd}
        assert [vars(s) for s in crowd] == before
        paired = [n for two in pairs for n in two]
        assert len(paired) == len(set(paired))

        def suits(x, y):
            return may_meet(x, y, NOW) and accepts(x, y, NOW) and accepts(y, x, NOW)
        assert all(suits(by[a], by[b]) for a, b in pairs)
        assert not any(suits(x, y) for x, y in itertools.combinations([s for s in crowd if s.id not in paired], 2))
        rng.shuffle(crowd)
        assert pair(crowd, NOW) == pairs


# ---------- some players, each at a screen, and a clock that only moves when it is told to ----------
class Form:
    """In place of onlineform.Form."""

    def __init__(self):
        self.people, self.apart, self.played = {}, set(), {}

    def of(self, account_id):
        return dict(self.people.get(account_id) or new())

    def typical(self):
        return 40.0

    def avoid(self, account_id):
        return {other for two in self.apart if account_id in two for other in two - {account_id}}

    def met(self, account_id, since_ms):
        return {other: at for two, at in self.played.items() if account_id in two and at >= since_ms for other in two - {account_id}}


class SlowSock(Sock):
    """A line that takes a moment, so that everything else gets a turn in between."""

    async def send_text(self, text):
        for _ in range(3):
            await asyncio.sleep(0)
        await super().send_text(text)


class Place:
    def __init__(self, folder, names, sock=Sock, every=3600):
        self.store, self.sock = hoststore.Store(Path(folder)), sock
        self.store.hold()  # (as the site does: much quicker)
        self.store.counting = True
        self.hub = rooms.RoomsHub(self.store, host.Relay(), ws_rate=9999)
        self.app = SimpleNamespace(state=SimpleNamespace(store=self.store, rooms=self.hub))  # (for throw_legs)
        self.form, self.time, self.rules, self.closed = Form(), db.now_ms(), None, set()
        self.people = {n: self.store.create_account(f"g-{n}", n, False) for n in names}
        self.screens = {n: [] for n in names}
        self.mm = self.matchmaker(every)

    def matchmaker(self, every=3600):
        return Matchmaker(self.store, self.hub, self.form, lambda who: who["id"] not in self.closed,
                          lambda who: onlinesafety.barred(who, self.rules), clock=lambda: self.time, every=every)

    def id(self, name):
        return self.people[name]["id"]

    async def screen(self, name):
        sock = self.sock()
        self.screens[name].append(sock)
        await self.hub.socket_joined(self.id(name), sock)
        return sock

    async def gone(self, name):
        for sock in self.screens[name]:
            await self.hub.socket_left(self.id(name), sock)
        self.screens[name] = []

    async def look(self, who, mode="manual", **more):
        return await self.mm.search(self.people[who], mode, **more)

    async def answer(self, who, yes=True, offer=None, **more):
        return await self.mm.answer(self.id(who), self.see(who)["offerId"] if offer is None else offer, yes, **more)

    async def wait(self, seconds):
        for _ in range(seconds):
            self.time += 1000
            await self.mm.tick()

    def see(self, name):
        return self.mm.state(self.id(name))

    def free(self, name):
        """How many others are free, whom that player may meet or not. (An app is only told from matchmaking.FEW on.)"""
        return self.mm._around(self.mm.searches[self.id(name)], self.time)[0]

    def told(self, name):
        """What the first of their screens has been told of the search."""
        return [m for m in self.screens[name][0].sent if m["type"] == "matchmaking"]

    def counts(self):
        with self.store.connect() as c:
            return {r["what"].removeprefix("search."): r["n"]
                    for r in c.execute("SELECT what, SUM(n) AS n FROM feature_counts WHERE what LIKE 'search.%' GROUP BY what")}

    async def found(self, *names):
        """These two have been found for each other."""
        for n in names:
            await self.look(n)
        assert [self.see(n)["state"] for n in names] == ["found", "found"], [self.see(n) for n in names]
        return self.see(names[0])["offerId"]

    async def match(self, *names):
        """And are in their match, both boards in it: its id."""
        await self.found(*names)
        for n in names:
            room_id = (await self.answer(n)).get("roomId")
        for n in names:
            await self.say(n, room_id, "room.sub")
        return room_id

    async def say(self, name, room_id, kind, **more):
        await self.hub.handle_message(self.id(name), self.screens[name][0], json.dumps({"type": kind, "roomId": room_id, **more}))


@contextlib.asynccontextmanager
async def place(*names, **more):
    with tempfile.TemporaryDirectory() as tmp:
        p = Place(tmp, names or ("Ann", "Bob"), **more)
        real, db.now_ms = db.now_ms, lambda: p.time  # (the rooms go by it too)
        for n in p.people:
            await p.screen(n)
        caught, ear = [], logging.Handler(logging.ERROR)
        ear.emit = caught.append
        matchmaking.log.addHandler(ear)
        try:
            yield p
        finally:
            await p.hub.close()
            p.store.release()
            db.now_ms = real
            matchmaking.log.removeHandler(ear)
        for record in caught:  # the Matchmaker logs what goes wrong and carries on: here that is a failure
            raise record.exc_info[1]


def got(sock, kind):
    return [m for m in sock.sent if m["type"] == kind]


def shown(p, name):
    """The match as that player's screen was last told all of it."""
    return got(p.screens[name][0], "room.state")[-1]["room"]


# ---------- both have to press Play ----------
async def test_both_press_play():
    async with place() as p:
        p.form.people = {p.id("Ann"): known(41.94, stars=4.3, ratings=12, trust=4.2, done=30, dnf=2), p.id("Bob"): new(done=1)}
        alone = await p.look("Ann", "phone-beta")
        assert (alone["state"], alone["others"], alone["nearest"], alone["since"]) == ("searching", None, None, p.time)
        assert alone["me"] == {"average": 41.94, "darts": 600, "stars": 4.3, "ratings": 12, "slow": False}
        await p.wait(20)
        found = await p.look("Bob")
        assert (found["state"], found["you"], found["they"], found["until"] - p.time) == ("found", False, False, 30_000)
        assert found["opponent"] == {"name": "Ann", "inputMode": "phone-beta", "average": 41.94, "darts": 600, "stars": 4.3,
                                     "ratings": 12, "done": 30, "dnf": 2}
        assert p.told("Ann")[-1]["opponent"]["name"] == "Bob" and p.told("Ann")[-1]["offerId"] == found["offerId"]
        assert "trust" not in json.dumps(p.screens["Ann"][0].sent + p.screens["Bob"][0].sent)
        await p.wait(5)
        ann = await p.answer("Ann")
        assert (ann["state"], ann["you"], ann["they"]) == ("found", True, False)
        assert (p.told("Bob")[-1]["you"], p.told("Bob")[-1]["they"]) == (False, True)
        bob = await p.answer("Bob")
        room = p.store.room(bob["roomId"])
        assert bob["state"] == "matched" and p.told("Ann")[-1]["roomId"] == room["id"]
        assert (room["status"], room["code"], room["gameId"], room["turnSeat"]) == ("playing", None, "x01", 0)
        opts = dict(room["opts"])
        assert isinstance(opts.pop("seed"), int)
        assert opts == {"start": 501, "in": "straight", "out": "double", "legs": 2, "sets": 1, "maxDarts": 0, "first": "random",
                        "fixture": {"kind": "random", "ref": found["offerId"], "slot": 0}}
        assert {s["displayName"]: s["inputMode"] for s in room["seats"]} == {"Ann": "phone-beta", "Bob": "manual"}
        assert not p.mm.searches and not p.mm.offers and p.counts() == {"started": 2, "found": 1}
        # it is the state for as long as they play, on whichever device they look
        assert p.see("Ann")["state"] == p.see("Bob")["state"] == "matched"
        await p.hub.leave_room(p.id("Ann"), room["id"])
        assert [(p.see(n)["state"], p.see(n)["why"]) for n in ("Ann", "Bob")] == [("idle", None)] * 2


async def test_who_throws_first_is_left_to_chance():
    async with place() as p:
        firsts = set()
        for i in range(40):
            two = [{"id": p.id(n), "name": n, "inputMode": "manual"} for n in ("Ann", "Bob")]
            room = p.hub.begin_random(two, f"ref{i}", matchmaking.MATCH)
            assert [s["seat"] for s in room["seats"]] == [0, 1] and room["hostId"] == room["seats"][0]["controllerAccountId"]
            firsts.add(room["seats"][0]["displayName"])
            p.store.update_room(room["id"], status="finished", winner_seat=0)
        assert firsts == {"Ann", "Bob"}


async def test_not_now():
    async with place() as p:
        await p.look("Ann")
        since = p.see("Ann")["since"]
        await p.wait(10)
        await p.found("Ann", "Bob")
        await p.answer("Ann")
        no = await p.answer("Bob", False)
        assert (no["state"], no["why"]) == ("idle", "declined")
        ann = p.told("Ann")[-1]
        assert (ann["state"], ann["since"], ann["notice"], ann["others"]) == ("searching", since, "declined", None)  # her wait counts
        # not each other again for ten minutes
        assert (await p.look("Bob"))["state"] == "searching"
        await p.wait(599)
        assert p.see("Ann")["state"] == p.see("Bob")["state"] == "searching" and p.free("Ann") == 1
        await p.wait(1)
        assert p.see("Ann")["state"] == p.see("Bob")["state"] == "found"
        assert p.counts() == {"started": 3, "found": 2, "unanswered": 1}


async def test_turned_down_and_both_begin_again():
    """Stop looking and Find a match, on both sides: the ten minutes are not forgotten by that."""
    async with place() as p:
        await p.found("Ann", "Bob")
        await p.answer("Bob", False)
        await p.mm.cancel(p.id("Ann"))
        for n in ("Ann", "Bob"):
            assert (await p.look(n, None, anybody=True))["state"] == "searching"
        await p.wait(599)
        assert p.see("Ann")["state"] == p.see("Bob")["state"] == "searching"
        await p.wait(1)
        assert p.see("Ann")["state"] == p.see("Bob")["state"] == "found"


async def test_an_offer_is_for_its_two_alone():
    async with place("Ann", "Bob", "Cat") as p:
        offer = await p.found("Ann", "Bob")
        assert await p.look("Cat") and p.free("Cat") == 0  # nobody else is free: those two are being asked
        for yes in (False, True):
            assert await p.answer("Cat", yes, offer=offer) is None
            assert p.see("Ann")["state"] == p.see("Bob")["state"] == "found" and p.see("Cat")["state"] == "searching"
            assert not p.see("Ann")["you"] and not p.see("Ann")["they"]
        await p.answer("Ann", offer=offer)
        assert await p.answer("Cat", offer=offer) is None and p.store.rooms_held() == {}
        assert (await p.answer("Bob", offer=offer))["state"] == "matched" and p.see("Cat")["state"] == "searching"


async def test_both_say_yes_and_no_match_comes_of_it_twice():
    """Once it is bad luck, and they are found for each other again at once. The second time others get their chance."""
    async def fails(p, how):
        await p.found("Ann", "Bob")
        await p.wait(0 if how == "away" else 15)
        await p.answer("Bob")
        await p.gone("Bob")
        await p.answer("Ann")
        assert p.see("Ann")["you"] and p.see("Ann")["they"] and p.store.rooms_held() == {}
        await p.wait(20 if how == "away" else 16)  # (gone for so long that he looks no more, or the time to answer is up)
        assert (p.see("Ann")["state"], p.see("Ann")["notice"]) == ("searching", "unanswered")
        assert p.see("Bob")["state"] == ("idle" if how == "away" else "searching")
        await p.screen("Bob")

    for how in ("away", "late"):
        async with place() as p:
            await fails(p, how)
            await fails(p, how)
            await p.look("Bob")
            await p.wait(598)
            assert p.see("Ann")["state"] == p.see("Bob")["state"] == "searching", how
            await p.wait(2)
            assert p.see("Ann")["state"] == p.see("Bob")["state"] == "found", how
            await p.mm.cancel(p.id("Ann")), await p.mm.cancel(p.id("Bob"))
            p.time += matchmaking.APART_MS
            await fails(p, how)  # long after the first, once more is once again
            p.time += matchmaking.AGAIN_ONCE_MS
            await p.look("Bob")
            await fails(p, how)
            await p.look("Bob")
            assert p.see("Ann")["state"] == p.see("Bob")["state"] == "found", how


async def test_the_name_is_the_accounts_own():
    """What somebody wants to be called tonight would be a way to write to a stranger, a line at a time."""
    async with place() as p:
        await p.look("Ann")
        p.people["Ann"] = {**p.people["Ann"], "nickname": "How are you?"}  # even that, while they look
        await p.look("Ann", "phone-beta")
        assert (await p.look("Bob"))["opponent"]["name"] == "Ann"
        await p.look("Ann")
        assert p.see("Bob")["opponent"]["name"] == "Ann"
        await p.answer("Ann")
        at = (await p.answer("Bob"))["roomId"]
        assert {s["displayName"] for s in p.store.room(at)["seats"]} == {"Ann", "Bob"}
        await p.hub.leave_room(p.id("Ann"), at)
        await p.found("Ann", "Bob")
        assert p.see("Bob")["opponent"]["name"] == "How are you?"  # the next search has the new one


async def test_an_old_name_that_turns_the_words_round():
    """No new one can (hoststore.UNSEEN), but it may be older than that: a stranger's app gets it without."""
    async with place() as p:
        p.people["Ann"] = {**p.people["Ann"], "nickname": "\u202eAnn"}
        p.people["Bob"] = {**p.people["Bob"], "nickname": "\u200b"}
        await p.found("Ann", "Bob")
        assert (p.see("Bob")["opponent"]["name"], p.see("Ann")["opponent"]["name"]) == ("Ann", "Player")
        await p.answer("Ann")
        at = (await p.answer("Bob"))["roomId"]
        assert {s["displayName"] for s in p.store.room(at)["seats"]} == {"Ann", "Player"}


async def test_nobody_presses_play():
    async with place() as p:
        await p.found("Ann", "Bob")
        await p.wait(30)
        assert p.see("Ann")["state"] == "found"  # (a second more, for an answer on its way)
        await p.wait(1)
        for n in ("Ann", "Bob"):
            assert (p.told(n)[-1]["state"], p.told(n)[-1]["why"]) == ("idle", "missed")
        assert not p.mm.searches and p.counts() == {"started": 2, "found": 1, "unanswered": 1}
        # the words are there for whoever comes back to the board, however late, until they have been read
        p.time += 9 * 3600_000
        assert p.see("Ann")["why"] == p.see("Bob")["why"] == "missed"
        assert (await p.mm.cancel(p.id("Ann")))["why"] is None and p.told("Ann")[-1]["why"] is None  # (on every screen)
        await p.look("Bob")
        assert (await p.mm.cancel(p.id("Bob")))["why"] == "stopped"


async def test_one_presses_play():
    async with place() as p:
        await p.look("Ann")
        since = p.see("Ann")["since"]
        await p.wait(3)
        await p.found("Ann", "Bob")
        await p.answer("Ann")
        await p.wait(31)
        assert (p.see("Bob")["state"], p.see("Bob")["why"]) == ("idle", "missed")
        ann = p.see("Ann")
        assert (ann["state"], ann["since"], ann["notice"]) == ("searching", since, "unanswered")


async def test_an_answer_that_comes_late():
    async with place() as p:
        offer = await p.found("Ann", "Bob")
        await p.answer("Ann")
        p.time += 30_900  # (it was on its way)
        assert (await p.answer("Bob", offer=offer))["state"] == "matched"
    async with place() as p:
        offer = await p.found("Ann", "Bob")
        await p.answer("Ann")
        p.time += 31_000  # (and no look has come by since)
        assert await p.answer("Bob", offer=offer) is None
        assert p.see("Bob")["why"] == "missed" and p.see("Ann")["notice"] == "unanswered"
        assert p.store.rooms_held() == {}
        for made_up in ("", "0" * 16):
            assert await p.answer("Ann", offer=made_up) is None


async def test_play_pressed_twice_and_on_two_devices():
    async with place() as p:
        offer = await p.found("Ann", "Bob")
        for _ in range(3):
            assert (await p.answer("Ann"))["state"] == "found"  # her own second press is not Bob's
        at = (await p.answer("Bob"))["roomId"]
        for n in ("Ann", "Bob"):
            assert (await p.answer(n, offer=offer))["roomId"] == at
        assert await p.answer("Ann", False, offer=offer) is None  # too late to say no: she is in it
        assert len(p.store.rooms_held()[p.id("Ann")]) == 1
        # Play and then Not now, before the other has answered: the last word counts
        await p.hub.leave_room(p.id("Ann"), at)
        await p.found("Ann", "Bob")
        await p.answer("Ann")
        assert (await p.answer("Ann", False))["why"] == "declined" and p.see("Bob")["notice"] == "declined"


async def test_the_screen_play_was_pressed_on_says_how_they_score():
    async with place() as p:
        await p.found("Ann", "Bob")
        await p.answer("Ann", mode="phone-beta")
        assert p.see("Bob")["opponent"]["inputMode"] == "phone-beta"
        at = (await p.answer("Bob", mode="multi-cam"))["roomId"]  # (no cameras: she can't claim them)
        assert {s["displayName"]: s["inputMode"] for s in p.store.room(at)["seats"]} == {"Ann": "phone-beta", "Bob": "manual"}


async def test_stopping():
    async with place("Ann", "Bob", "Cat") as p:
        await p.look("Ann")
        assert (await p.mm.cancel(p.id("Ann")))["why"] == "stopped"
        assert p.told("Ann")[-1]["why"] == "stopped" and not p.mm.searches
        quiet = len(p.told("Bob"))
        assert (await p.mm.cancel(p.id("Bob")))["why"] is None and len(p.told("Bob")) == quiet  # she wasn't looking
        # with somebody found, it says no to them
        await p.found("Bob", "Cat")
        assert (await p.mm.cancel(p.id("Cat")))["why"] == "stopped" and p.see("Bob")["notice"] == "declined"
        assert p.counts() == {"started": 3, "found": 1, "unanswered": 1, "stopped": 2}


# ---------- what can come in between ----------
async def test_two_devices_are_one_player():
    async with place() as p:
        await p.look("Ann")
        since, phone = p.see("Ann")["since"], await p.screen("Ann")
        await p.wait(4)
        both = await p.look("Ann", "phone-beta")
        assert (both["state"], both["since"], p.free("Ann")) == ("searching", since, 0)  # not found for herself
        assert p.counts() == {"started": 1}
        await p.look("Bob")
        assert p.see("Bob")["opponent"]["inputMode"] == "phone-beta" and got(phone, "matchmaking")[-1]["state"] == "found"
        await p.mm.cancel(p.id("Ann"))
        assert got(phone, "matchmaking")[-1]["why"] == p.told("Ann")[-1]["why"] == "stopped"


async def test_answers_at_the_same_moment():
    for tries in range(30):
        async with place(sock=SlowSock) as p:
            offer = await p.found("Ann", "Bob")
            jobs = [*(p.answer(n, offer=offer) for n in ("Ann", "Bob") * 2), p.mm.tick(), p.mm.tick()]
            random.Random(tries).shuffle(jobs)
            await asyncio.gather(*jobs)
            at = p.see("Ann")["roomId"]
            assert p.see("Bob")["roomId"] == at and p.store.rooms_held() == {p.id("Ann"): {at}, p.id("Bob"): {at}}
            assert p.told("Ann")[-1]["roomId"] == p.told("Bob")[-1]["roomId"] == at


async def test_yes_and_no_at_the_same_moment():
    for jobs in (("Ann", True), ("Bob", False)), (("Bob", False), ("Ann", True)):
        async with place(sock=SlowSock) as p:
            offer = await p.found("Ann", "Bob")
            await asyncio.gather(*(p.answer(n, yes, offer=offer) for n, yes in jobs))
            assert p.store.rooms_held() == {} and not p.mm.offers
            assert p.see("Ann")["state"] == "searching" and p.see("Bob")["why"] == "declined"


async def test_a_seat_taken_in_another_room_meanwhile():
    async with place() as p:
        await p.look("Ann")
        await p.hub.create_room(p.people["Ann"], "x01")
        assert await p.look("Bob") and p.free("Bob") == 0  # before anybody was found for her
        assert (p.see("Ann")["state"], p.see("Ann")["why"]) == ("idle", "busy") and p.told("Ann")[-1]["why"] == "busy"
        try:
            await p.look("Ann")
            raise AssertionError("looking from inside a room")
        except rooms.RoomConflict:
            pass
        await p.hub.leave_room(p.id("Ann"), p.store.active_room_for(p.id("Ann"))["id"])
        assert p.see("Ann")["why"] is None
        # with somebody found, whether she has pressed Play or not
        for pressed in (False, True):
            async with place() as p2:
                await p2.found("Ann", "Bob")
                if pressed:
                    await p2.answer("Ann")
                await p2.hub.create_room(p2.people["Ann"], "x01")
                await p2.answer("Bob")
                assert p2.see("Ann")["why"] == "busy" and p2.see("Bob")["notice"] == "unanswered"
                assert len(p2.store.rooms_held()[p2.id("Ann")]) == 1 and p2.id("Bob") not in p2.store.rooms_held()
    # and at the very moment both press Play: one or the other, never both
    ends = set()
    for tries in range(40):
        async with place(sock=SlowSock) as p:
            offer = await p.found("Ann", "Bob")
            jobs = [p.answer("Ann", offer=offer), p.answer("Bob", offer=offer), p.hub.create_room(p.people["Ann"], "x01")]
            random.Random(tries).shuffle(jobs)
            said = await asyncio.gather(*jobs, return_exceptions=True)
            assert all(isinstance(r, (dict, rooms.RoomConflict, type(None))) for r in said), said
            held = p.store.rooms_held()
            assert len(held[p.id("Ann")]) == 1 and len(held.get(p.id("Bob"), ())) <= 1
            ends.add(p.see("Ann")["state"])
            assert p.see("Bob")["state"] == ("matched" if p.see("Ann")["state"] == "matched" else "searching")
    assert ends == {"matched", "idle"}, ends  # (both ways round have been tried)


async def test_two_matches_in_one_look():
    """While the first is being made, a player of the second does something else: all is looked at again before it is."""
    async def seat(p):
        await p.hub.create_room(p.people["Cat"], "x01")

    async def suspend(p):
        p.store.suspend(p.id("Cat"), True)
        await p.hub.suspended(p.id("Cat"))

    async def block(p):
        p.store.block_friend(p.id("Dan"), p.id("Cat"))

    async def drop_out(p):
        await p.gone("Cat")

    for act, ends in ((seat, ("idle", "searching")), (suspend, ("idle", "searching")), (block, ("searching", "searching")),
                      (drop_out, ("found", "found"))):  # (her line may still come back in time)
        async with place("Ann", "Bob", "Cat", "Dan", sock=SlowSock) as p:
            for two in (("Ann", "Bob"), ("Cat", "Dan")):  # all have pressed Play, but one line of each pair is down
                await p.found(*two)
                await p.answer(two[0])
                await p.gone(two[0])
                await p.answer(two[1])
            assert p.store.rooms_held() == {} and len(p.mm.offers) == 2
            tell = p.hub.tell_begun

            async def first(room):
                p.hub.tell_begun = tell
                await tell(room)
                await act(p)
            p.hub.tell_begun = first
            for n in ("Ann", "Cat"):
                await p.screen(n)
            await p.mm.tick()
            held = p.store.rooms_held()
            assert p.see("Ann")["roomId"] == p.see("Bob")["roomId"], act
            assert tuple(p.see(n)["state"] for n in ("Cat", "Dan")) == ends and p.id("Dan") not in held, act
            assert all(len(ids) == 1 for ids in held.values()) and (p.id("Cat") in held) == (act is seat), act


async def test_a_lost_line():
    async with place() as p:
        await p.look("Ann")
        await p.gone("Ann")
        await p.wait(19)
        assert await p.look("Bob") and p.free("Bob") == 0 and p.id("Ann") in p.mm.searches  # not offered while she isn't there
        await p.screen("Ann")
        await p.wait(1)
        assert p.see("Ann")["state"] == "found" and p.told("Ann")[-1]["state"] == "found"
        # gone for good, with Bob found for her
        await p.gone("Ann")
        await p.wait(19)
        assert p.see("Bob")["state"] == "found"
        await p.wait(1)
        assert (p.see("Bob")["state"], p.see("Bob")["notice"]) == ("searching", "unanswered")
        assert (p.see("Ann")["state"], p.see("Ann")["why"]) == ("idle", "away")
        assert p.counts() == {"started": 2, "found": 1, "unanswered": 1, "stopped": 1}


async def test_a_line_lost_between_play_and_the_match():
    async with place() as p:
        await p.found("Ann", "Bob")
        await p.answer("Ann")
        await p.gone("Ann")
        assert (await p.answer("Bob"))["state"] == "found" and p.store.rooms_held() == {}  # not into a match without her
        await p.wait(10)
        await p.screen("Ann")
        await p.wait(1)
        assert p.told("Ann")[-1]["state"] == p.told("Bob")[-1]["state"] == "matched"
    async with place() as p:  # and with too little time left to come back
        await p.found("Ann", "Bob")
        await p.wait(20)
        await p.answer("Ann")
        await p.gone("Ann")
        await p.answer("Bob")
        await p.wait(11)
        assert (p.see("Bob")["state"], p.see("Bob")["notice"]) == ("searching", "unanswered")
        assert (p.see("Ann")["state"], p.see("Ann")["notice"]) == ("searching", None)  # she did press it
        await p.screen("Ann")
        await p.wait(1)
        assert p.see("Ann")["state"] == p.see("Bob")["state"] == "found"  # both wanted to: at once, not in ten minutes


async def test_a_block_a_star_or_a_report_meanwhile():
    async def block(p):
        assert p.store.block_friend(p.id("Ann"), p.id("Bob"))

    async def star(p):  # (or a report: Form.avoid has both)
        p.form.apart.add(frozenset((p.id("Ann"), p.id("Bob"))))

    for keep_apart in (block, star):
        async with place("Ann", "Bob", "Cat") as p:  # before either looks
            await keep_apart(p)
            await p.look("Ann")
            await p.look("Bob")
            await p.wait(200)
            # He is not to find out that there is somebody he is kept from: all his app is told is what it is with nobody there.
            assert [(m["state"], m["others"], m["nearest"]) for m in p.told("Bob")] == [("searching", None, None)] and p.free("Bob") == 1
            assert p.see("Ann")["state"] == p.see("Bob")["state"] == "searching" and p.see("Bob")["nearest"] is None
        async with place("Ann", "Bob", "Cat") as p:  # while they look, too far apart to be put together yet
            p.form.people = {p.id("Ann"): known(40), p.id("Bob"): known(60)}
            await p.look("Ann")
            await p.look("Bob")
            await keep_apart(p)
            await p.wait(GAP_ANY_AFTER)
            assert p.see("Ann")["state"] == p.see("Bob")["state"] == "searching" and p.see("Bob")["others"] is None
            p.form.people[p.id("Cat")] = known(60)
            await p.look("Cat")
            await p.wait(1)
            assert p.see("Bob")["opponent"]["name"] == "Cat" and p.see("Ann")["state"] == "searching"
        async with place() as p:  # with both having pressed Play, and one line down for a moment
            await p.found("Ann", "Bob")
            await p.answer("Ann")
            await p.gone("Ann")
            await p.answer("Bob")
            await keep_apart(p)
            await p.screen("Ann")
            await p.wait(1)
            assert p.store.rooms_held() == {} and not p.mm.offers
            assert [(p.see(n)["state"], p.see(n)["notice"], p.see(n)["others"]) for n in ("Ann", "Bob")] == [("searching", "unanswered", None)] * 2
            await p.wait(700)
            assert p.see("Ann")["state"] == p.see("Bob")["state"] == "searching"


async def test_a_block_or_a_star_taken_back():
    async with place() as p:
        ann, bob = p.id("Ann"), p.id("Bob")
        for apart, together in ((lambda: p.store.block_friend(ann, bob), lambda: p.store.remove_friend(ann, bob)),
                                (lambda: p.form.apart.add(frozenset((ann, bob))), p.form.apart.clear)):
            apart()
            await p.look("Ann")
            assert (await p.look("Bob"))["state"] == "searching"
            await p.wait(5)
            assert p.see("Ann")["state"] == p.see("Bob")["state"] == "searching"
            together()  # they need not begin again
            await p.wait(1)
            assert p.see("Ann")["state"] == p.see("Bob")["state"] == "found"
            for who in (ann, bob):
                await p.mm.cancel(who)
            p.time += matchmaking.APART_MS


async def test_suspended_deleted_or_new_rules_meanwhile():
    async def suspend(p):
        p.store.suspend(p.id("Ann"), True)
        await p.hub.suspended(p.id("Ann"))

    async def delete(p):
        await p.hub.account_leaving(p.id("Ann"))
        assert p.id("Ann") not in p.mm.searches  # (before anything is deleted)
        p.store.delete_account(p.id("Ann"))

    async def delete_unseen(p):  # whoever did it told nobody
        p.store.delete_account(p.id("Ann"))
        await p.mm.tick()

    async def rules(p):
        p.rules = onlinesafety.rules({"onlineRules", "matchmaking"})
        p.store.agree_rules(p.id("Bob"), p.rules)
        await p.mm.tick()

    for stop in (suspend, delete, delete_unseen, rules):
        async with place() as p:
            await p.look("Ann")
            await stop(p)
            assert p.id("Ann") not in p.mm.searches
            assert (p.see("Ann")["state"], p.see("Ann")["why"]) == ("idle", "barred" if stop in (suspend, rules) else None)
            assert await p.look("Bob") and p.free("Bob") == 0
        async with place() as p:
            await p.found("Ann", "Bob")
            await p.answer("Ann")
            await stop(p)
            assert (p.see("Bob")["state"], p.see("Bob")["notice"]) == ("searching", "unanswered") and not p.mm.offers
            assert p.store.rooms_held() == {}
            await p.wait(1)
            assert p.told("Bob")[-1]["notice"] == "unanswered"


async def test_the_feature_is_closed_to_somebody_who_is_looking():
    async with place() as p:
        await p.found("Ann", "Bob")
        await p.answer("Ann")
        p.closed.add(p.id("Ann"))
        await p.wait(1)
        assert p.id("Ann") not in p.mm.searches and (p.see("Bob")["state"], p.free("Bob")) == ("searching", 0)
        assert (await p.answer("Bob", offer="x")) is None and p.store.rooms_held() == {}


async def test_only_so_many_at_once():
    most, matchmaking.SEARCHES_MOST = matchmaking.SEARCHES_MOST, 2
    try:
        async with place("Ann", "Bob", "Cat") as p:
            p.form.people = {p.id("Ann"): known(30), p.id("Bob"): known(60), p.id("Cat"): known(90)}
            await p.look("Ann"), await p.look("Bob")
            try:
                await p.look("Cat")
                raise AssertionError("one too many was taken")
            except matchmaking.NotNow as e:
                assert (e.status, e.code) == (503, "busy")
            assert p.see("Cat")["state"] == "idle" and p.counts() == {"started": 2}
            assert (await p.look("Ann", "phone-beta"))["state"] == "searching"  # whoever is looking can still change it
            await p.mm.cancel(p.id("Bob"))
            assert (await p.look("Cat"))["state"] == "searching"
    finally:
        matchmaking.SEARCHES_MOST = most


async def test_the_site_restarts():
    async with place("Ann", "Bob", "Cat") as p:
        at = await p.match("Ann", "Bob")
        await p.look("Cat")
        p.mm = p.matchmaker()
        assert (p.see("Cat")["state"], p.see("Cat")["why"]) == ("idle", None)  # her app asks again
        assert p.see("Ann")["roomId"] == p.see("Bob")["roomId"] == at  # a match goes on
        assert (await p.look("Cat"))["state"] == "searching"


async def test_somebody_who_would_play_now():
    async with place() as p:
        p.form.people = {p.id("Ann"): known(40), p.id("Bob"): known(99.87, stars=4.8, ratings=9, trust=4.6)}
        await p.look("Bob", "phone-beta")
        await p.wait(GAP_ANY_AFTER)
        ann = await p.look("Ann")  # he takes anybody by now, but he is far outside her limits
        assert (ann["state"], ann["others"], ann["any"]) == ("searching", None, False)
        # (their exact average, or how many have rated them, would say who it is before either has pressed Play)
        assert ann["nearest"] == {"average": 100, "stars": 4.8, "inputMode": "phone-beta", "why": "average"}
        assert p.see("Bob")["nearest"] is None  # she is no use to him: she wouldn't play him yet
        assert (await p.look("Ann", None, anybody=True))["state"] == "found"
        # it stays that way when he says no, and changing the way she scores doesn't undo it
        await p.answer("Bob", False)
        assert p.see("Ann")["any"] is True and (await p.look("Ann", "phone-beta"))["any"] is True
    async with place() as p:  # but never somebody she is kept from
        p.form.people = {p.id("Ann"): known(40), p.id("Bob"): known(100)}
        p.form.apart.add(frozenset((p.id("Ann"), p.id("Bob"))))
        await p.look("Bob")
        await p.wait(GAP_ANY_AFTER)
        ann = await p.look("Ann")
        assert (ann["state"], ann["others"], ann["nearest"]) == ("searching", None, None)


async def test_few_stars_say_why_it_is_slow():
    async with place() as p:
        p.form.people = {p.id("Ann"): known(45, stars=1.4, ratings=8, trust=2.1, shown_trust=2.1),
                         p.id("Bob"): known(45, stars=4.4, ratings=8, trust=4.3)}
        assert (await p.look("Ann"))["me"]["slow"] is True and p.see("Bob")["me"]["slow"] is False
        # only by the stars they see themselves: not from a report, or the first bad rating, which nobody tells them of
        p.form.people[p.id("Bob")]["trust"] = 1.0
        assert p.see("Bob")["me"]["slow"] is False
        p.form.people[p.id("Bob")]["trust"] = 4.3
        await p.look("Bob")
        await p.wait(math.ceil(hold(2.1)) - 1)
        near = p.see("Bob")["nearest"]
        assert p.see("Bob")["state"] == "searching" and (near["stars"], near["average"], near["why"]) == (1.4, 45, "stars")
        await p.wait(1)
        assert p.see("Bob")["state"] == p.see("Ann")["state"] == "found"


async def test_screens_are_told_what_changes_and_no_more():
    names = ("Ann", "Bob", "Cat", "Dan", "Eve", "Fay")
    async with place(*names) as p:
        p.form.apart.update(frozenset(two) for two in itertools.combinations(map(p.id, names), 2))  # nobody is found for anybody
        await p.look("Ann")
        await p.wait(30)
        assert [m["state"] for m in p.told("Ann")] == ["searching"] and not p.told("Bob")
        for n in names[1:5]:
            await p.look(n)
        assert len(p.told("Ann")) == 1 and p.free("Ann") == 4  # how many there are is only said from five on
        await p.look("Fay")
        assert [m["others"] for m in p.told("Ann")] == [None, 5]
        times = [m["now"] for m in p.told("Ann")] + [p.see("Ann")["now"] for _ in range(5)]
        assert times == sorted(set(times))  # so that an app can tell which of two is the newer
        # what changed while a line was down goes to the screen that comes back
        await p.gone("Ann")
        await p.mm.cancel(p.id("Bob"))
        await p.screen("Ann")
        await p.wait(1)
        assert p.told("Ann")[-1]["others"] is None


async def test_the_look_every_second_runs_only_while_somebody_looks():
    async with place(every=0.01) as p:
        p.form.people = {p.id("Ann"): known(40), p.id("Bob"): known(60)}
        assert p.mm._task is None
        await p.look("Ann")
        await p.look("Bob")
        avoid, p.form.avoid = p.form.avoid, None  # one look fails: the next one is as ever
        logging.disable(logging.CRITICAL)
        p.time += GAP_ANY_AFTER * 1000
        await asyncio.sleep(0.05)
        logging.disable(logging.NOTSET)
        assert p.see("Ann")["state"] == "searching" and not p.mm._task.done()
        p.form.avoid = avoid
        await asyncio.sleep(0.05)
        assert p.told("Ann")[-1]["state"] == p.told("Bob")[-1]["state"] == "found"
        for n in ("Ann", "Bob"):
            await p.answer(n)
        await asyncio.sleep(0.05)
        assert p.mm._task.done()
        await p.hub.leave_room(p.id("Ann"), p.see("Ann")["roomId"])
        await p.look("Ann")
        assert not p.mm._task.done()
        p.store.suspend(p.id("Ann"), True)  # the last one there: her screens still hear of it
        await p.hub.suspended(p.id("Ann"))
        await asyncio.sleep(0.05)
        assert p.told("Ann")[-1]["why"] == "barred" and p.mm._task.done()
        await p.look("Bob")
        assert not p.mm._task.done()
        await p.hub.close()
        assert p.mm._task.done() and not p.mm.searches


async def test_a_player_whose_app_stops_reading_holds_up_nobody():
    """(On purpose, or because the phone sleeps: its line is up, and takes nothing more.)"""
    async def never(text):
        await asyncio.Event().wait()

    async with place("Ann", "Bob", "Cat", "Dan") as p:
        p.hub.send_seconds = 0.3
        await p.look("Cat")
        p.screens["Ann"][0].send_text = never
        started = time.perf_counter()
        await p.look("Ann")
        await p.wait(1)
        offer = p.see("Ann")["offerId"]
        assert p.told("Cat")[-1]["state"] == "found"
        # their match is made as well, and the two after them are found for each other meanwhile
        await p.answer("Ann", offer=offer)
        await p.answer("Cat", offer=offer)
        assert p.told("Cat")[-1]["state"] == "matched" and p.see("Ann")["roomId"] == p.see("Cat")["roomId"]
        await p.found("Bob", "Dan")
        assert time.perf_counter() - started < 1, time.perf_counter() - started
        await asyncio.sleep(0.4)
        assert not p.hub.screens(p.id("Ann"))  # by then she counts as gone, as anybody whose line drops


async def test_a_match_that_cannot_be_made():
    async with place() as p:
        await p.found("Ann", "Bob")
        begin, p.hub.begin_random = p.hub.begin_random, None
        logging.disable(logging.CRITICAL)
        await p.answer("Ann")
        await p.answer("Bob")
        logging.disable(logging.NOTSET)
        p.hub.begin_random = begin
        assert p.see("Ann")["state"] == p.see("Bob")["state"] == "searching"  # nobody has dropped out of it
        await p.wait(1)
        for n in ("Ann", "Bob"):
            await p.answer(n)
        assert p.see("Ann")["state"] == p.see("Bob")["state"] == "matched"


async def test_three_times_no_and_a_pause():
    """Or somebody could leaf through all who are there, and see what each of them is like."""
    async def declines(p):
        await p.answer("Ann", False)

    async def stops(p):
        await p.mm.cancel(p.id("Ann"))

    async def takes_it_back(p):
        await p.answer("Ann")
        await p.answer("Ann", False)

    async def misses_it(p):
        await p.wait(31)

    async def loses_her_line(p):
        await p.wait(12)
        await p.gone("Ann")
        await p.wait(19)
        await p.screen("Ann")

    async def goes_elsewhere(p):
        room = await p.hub.create_room(p.people["Ann"], "x01")
        await p.wait(1)
        assert p.id("Ann") not in p.mm.searches and p.see("Bob")["notice"] == "unanswered"
        await p.hub.leave_room(p.id("Ann"), room["id"])

    async def closes_the_app(p):
        await p.gone("Ann")
        await p.wait(20)
        await p.screen("Ann")

    async def says_yes_and_goes(p):
        await p.answer("Ann")
        await p.wait(20)
        await p.gone("Ann")
        await p.wait(11)
        assert p.see("Bob")["why"] == "missed"
        del p.mm.noes[p.id("Bob")]  # (or it would be his pause)
        await p.screen("Ann")
        await p.mm.cancel(p.id("Ann"))  # (her search went on, until it was once too often)

    async def is_turned_down(p):
        await p.answer("Bob", False)
        del p.mm.noes[p.id("Bob")]  # (or it would be his pause)
        await p.mm.cancel(p.id("Ann"))

    minute = 60_000
    # (the first line that is lost is bad luck)
    for no, most in ((declines, 3), (stops, 3), (misses_it, 3), (takes_it_back, 3), (goes_elsewhere, 3), (loses_her_line, 4),
                     (closes_the_app, 4), (says_yes_and_goes, 4), (is_turned_down, 9)):
        async with place() as p:
            for times in range(1, 5):
                await p.found("Ann", "Bob")
                if no not in (is_turned_down, takes_it_back, says_yes_and_goes):
                    await p.answer("Bob")
                await no(p)
                ann = p.see("Ann")
                assert ann["state"] == "idle", (no, ann)
                assert ann["pausedUntil"] == (p.time + 5 * minute if times >= most else None), (no, times, ann)
                if ann["pausedUntil"]:
                    for ms in (0, 5 * minute - 1):  # (the whole of it, whatever she asks for)
                        p.time += ms
                        try:
                            await p.look("Ann", None, anybody=True)
                            raise AssertionError("looking during the pause")
                        except matchmaking.NotNow as e:
                            assert (e.status, e.code) == (429, "pause") and p.id("Ann") not in p.mm.searches
                    p.time += 1
                    assert p.see("Ann")["pausedUntil"] is None
                p.time += matchmaking.APART_MS
    async with place() as p:  # within an hour, not ever
        for _ in range(4):
            await p.found("Ann", "Bob")
            await p.answer("Ann", False)
            assert p.see("Ann")["pausedUntil"] is None
            p.time += 31 * minute
        assert (await p.look("Ann"))["state"] == "found" and len(p.mm.noes) == 1  # nothing is kept for longer than it counts
        await p.answer("Bob", False)
        p.time += 61 * minute
        await p.mm.cancel(p.id("Ann"))
        await p.look("Ann")
        assert not p.mm.noes and not p.mm.paused
    async with place() as p:  # nor is a line lost an hour ago
        for _ in range(4):
            await p.found("Ann", "Bob")
            await closes_the_app(p)
            assert p.see("Ann")["pausedUntil"] is None and not p.mm.noes
            p.time += 61 * minute
        await p.look("Ann")
        assert not p.mm.lost


async def test_why_is_not_kept_without_end():
    most, matchmaking.WHY_MOST = matchmaking.WHY_MOST, 2
    try:
        async with place("Ann", "Bob", "Cat") as p:
            for n in ("Ann", "Bob", "Ann", "Cat"):
                await p.look(n)
                await p.mm.cancel(p.id(n))
            assert [p.see(n)["why"] for n in ("Ann", "Bob", "Cat")] == ["stopped", None, "stopped"]
    finally:
        matchmaking.WHY_MOST = most


async def storm(seed, steps=250):
    """Everything at once, in any order: nobody is ever in two rooms, stuck with somebody found, or put into a match
    with somebody they blocked. (Every other time the Matchmaker's own look comes round without a pause.) Gives back
    how many matches there were."""
    rng, names = random.Random(seed), ("Ann", "Bob", "Cat", "Dan", "Eve", "Fay")
    async with place(*names, sock=SlowSock, every=0 if seed % 2 else 3600) as p:
        begin, matches = p.hub.begin_random, []
        # (far apart, so that most have to look for a while: time for a block in between)
        p.form.people = {p.id(n): known(rng.uniform(20, 95), trust=rng.choice((4.2, 4.2, 2.5))) for n in names[:5]}

        def begin_random(players, ref, opts):
            ids = [q["id"] for q in players]
            assert not p.store.blocks_among(ids) and not p.form.avoid(ids[0]) & set(ids)
            assert all(p.hub.screens(i) and p.store.active_room_for(i) is None for i in ids)
            assert not {a["id"] for a in p.store.suspended_accounts()} & set(ids)
            matches.append(ref)
            return begin(players, ref, opts)
        p.hub.begin_random = begin_random

        async def leave(n):
            room = p.store.active_room_for(p.id(n))
            if room is not None:
                await p.hub.leave_room(p.id(n), room["id"])

        async def reply(n):
            seen = p.see(n)
            if seen["state"] == "found":
                await asyncio.sleep(0)  # (the offer may be over by the time it is answered)
                await p.answer(n, rng.random() < 0.85, offer=seen["offerId"])

        async def suspend(n):
            p.store.suspend(p.id(n), True)
            await p.hub.suspended(p.id(n))
            await asyncio.sleep(0)
            p.store.suspend(p.id(n), False)

        async def delete(n):
            await p.hub.account_leaving(p.id(n))
            p.store.delete_account(p.id(n))
            await p.gone(n)
            p.people[n] = p.store.create_account(f"g-{n}-{rng.random()}", n, False)
            await p.screen(n)

        async def back(n):
            if not p.screens[n]:
                await p.screen(n)

        async def block(n):
            """Two who are looking, if there are: that is when it matters."""
            n, m = rng.sample([n for n in names if p.id(n) in p.mm.searches], 2) if len(p.mm.searches) > 1 else rng.sample(names, 2)
            p.store.block_friend(p.id(n), p.id(m))

        async def make_up(n):
            for m in names:
                p.store.remove_friend(p.id(n), p.id(m))

        acts = {p.look: 12, reply: 40, leave: 10, back: 6, p.gone: 2, block: 3, make_up: 9, suspend: 0.5, delete: 0.7,
                (lambda n: p.look(n, None, anybody=True)): 3, (lambda n: p.mm.cancel(p.id(n))): 2,
                (lambda n: p.hub.create_room(p.people[n], "x01")): 2, (lambda n: p.mm.tick()): 6}

        async def soon(act, n):
            for _ in range(rng.randrange(5)):
                await asyncio.sleep(0)
            await act(n)

        for _ in range(steps):
            jobs = [soon(act, rng.choice(names)) for act in rng.choices(list(acts), list(acts.values()), k=rng.randrange(1, 6))]
            for r in await asyncio.gather(*jobs, return_exceptions=True):
                if r is not None and not isinstance(r, (rooms.RoomError, matchmaking.NotNow)):
                    raise r
            p.time += rng.choice((0, 100, 1000, 4000, 15_000))
            await p.mm.tick()
            held = p.store.rooms_held()
            assert all(len(ids) == 1 for ids in held.values()), held
            assert not held.keys() & p.mm.searches.keys()
            assert not any(p.mm.paused.get(me, 0) > p.time for me in p.mm.searches)
            assert {s.offer.id for s in p.mm.searches.values() if s.offer} == p.mm.offers.keys()
            for offer in p.mm.offers.values():
                assert p.time < offer.until + 1000 and all(p.mm.searches[who].offer is offer for who in offer.two)
            for n in names:
                p.see(n)
        # left alone, it comes to an end by itself: nobody waits for ever, and nobody is overlooked
        for n in names:
            await back(n)
        for _ in range(150):  # (longer than two are kept apart after an offer that came to nothing)
            p.time += 5000
            await p.mm.tick()
        assert not p.mm.offers
        assert not any(may_meet(x, y, p.time) for x, y in itertools.combinations(p.mm.searches.values(), 2))
        return len(matches)


async def test_everything_at_once():
    matches = [await storm(seed) for seed in range(4)]
    assert sum(matches) >= 15, matches  # (or it would have shown nothing)
    print(f"  everything at once: {sum(matches)} matches in {len(matches)} storms")


# ---------- the site: who may, and what is refused ----------
API = "/api/matchmaking"


def line(app, account_id):
    sock = Sock()
    asyncio.run(app.state.rooms.socket_joined(account_id, sock))
    return sock


def search_counts(app):
    with app.state.store.connect() as c:
        return c.execute("SELECT COUNT(*) FROM feature_counts WHERE what LIKE 'search.%'").fetchone()[0]


def test_off_is_off():
    with site(ON.replace(", matchmaking", "")) as (app, (ann, bob, cat), ids):
        for sock_id in ids:
            line(app, sock_id)
        for who in (ann, bob):
            assert who.get(API).status_code == 404
            assert who.post(API, json={"inputMode": "manual"}).status_code == 403
            assert who.post(f"{API}/cancel").status_code == 403
            assert who.post(f"{API}/answer", json={"offerId": "x", "accept": True}).status_code == 403
            assert "matchmaking" not in who.get("/api/me").json().get("features", [])
        assert not app.state.matchmaker.searches and app.state.matchmaker._task is None and search_counts(app) == 0
        assert cat.get(API).json()["state"] == "idle"  # (an admin can try it, as every feature)
        assert TestClient(app).get(API).status_code == 401 and TestClient(app).post(API, json={}).status_code == 401


def test_it_needs_online_play_and_the_ways_to_deal_with_a_stranger():
    needs = {"online", "playerReports", "playerBlock", "accountSuspend", "onlineRules"}
    for missing in needs:
        without = {missing, "onlineRules"}  # (which needs the others itself)
        try:
            features.parse(", ".join(sorted(needs - without) + ["matchmaking"]))
            raise AssertionError(f"taken without {missing}")
        except ValueError as e:
            assert f"matchmaking needs {', '.join(sorted(without))} too" in str(e), e
    assert "matchmaking" in features.parse(", ".join(needs) + ", matchmaking") & features.parse("all")


def test_the_gate():
    for method, path, shut in (("POST", API, True), ("POST", f"{API}/answer", True), ("POST", f"{API}/cancel", False), ("GET", API, False),
                               ("POST", "/api/rooms/x/rating", False), ("POST", "/api/matchmakings", False)):
        assert onlinesafety.gated(method, path) is shut, (method, path)


def test_through_the_site():
    with site(ON) as (app, (ann, bob, cat), (a, b, c)):
        sock, _ = line(app, a), line(app, b)
        idle = ann.get(API).json()
        assert idle.pop("now") > NOW - 10 * 365 * 24 * 3600_000 and idle == {
            "state": "idle", "why": None, "pausedUntil": None, "me": {"average": None, "darts": 0, "stars": None, "ratings": 0, "slow": False}}
        # (an app from before still sends a name of its own: it is taken, and not used)
        assert ann.post(API, json={"inputMode": "manual", "displayName": "Annie"}).json()["state"] == "searching"
        found, name = bob.post(API, json={"inputMode": "manual"}).json(), ann.get("/api/me").json()["account"]["nickname"]
        assert found["state"] == "found" and found["opponent"]["name"] == name != "Annie" and got(sock, "matchmaking")[-1]["state"] == "found"
        play = {"offerId": found["offerId"], "accept": True}
        assert ann.post(f"{API}/answer", json=play).json()["you"] is True
        at = bob.post(f"{API}/answer", json={**play, "inputMode": "phone-beta"}).json()
        assert at["state"] == "matched" and ann.get(API).json()["roomId"] == at["roomId"]
        assert ann.get(f"/api/rooms/{at['roomId']}").json()["room"]["status"] == "playing"
        assert ann.post(API, json={}).status_code == 409  # in a room
        assert ann.post(f"/api/rooms/{at['roomId']}/leave").status_code == 200
        over = ann.post(f"{API}/answer", json=play)
        assert over.status_code == 409 and (over.json()["state"], over.json()["detail"]) == ("idle", "That offer is over.")
        assert ann.post(f"{API}/cancel").json()["state"] == "idle"
        # what makes no sense
        for bad in ({"any": "yes"}, {"inputMode": 3}):
            assert ann.post(API, json=bad).status_code == 422
        for bad in ({"offerId": "x"}, {"offerId": "x", "accept": 1}, {"accept": True}):
            assert ann.post(f"{API}/answer", json=bad).status_code == 422


def test_the_pause_through_the_site():
    with site(ON) as (app, (ann, bob, cat), (a, b, c)):
        mm, now = app.state.matchmaker, [db.now_ms()]
        mm.clock = lambda: now[0]
        line(app, a), line(app, b)
        for _ in range(3):
            assert ann.post(API, json={}).status_code == bob.post(API, json={}).status_code == 200
            no = ann.post(f"{API}/answer", json={"offerId": ann.get(API).json()["offerId"], "accept": False}).json()
            now[0] += matchmaking.APART_MS if no["pausedUntil"] is None else 0
        until = now[0] + 5 * 60_000
        assert (no["state"], no["why"], no["pausedUntil"]) == ("idle", "declined", until)
        wait = ann.post(API, json={"inputMode": "manual"})
        assert wait.status_code == 429 and {k: wait.json()[k] for k in ("code", "pausedUntil", "state")} == {
            "code": "pause", "pausedUntil": until, "state": "idle"}
        assert wait.json()["now"] >= now[0] and "again" in wait.json()["detail"]  # (now: so that an app can set it by its own clock)
        now[0] = until
        assert ann.post(API, json={}).json()["state"] == "searching"


def test_the_averages_and_stars_are_the_forms():
    with site(ON) as (app, (ann, bob, cat), (a, b, c)):
        assert ann.get(API).json()["me"]["average"] is None  # nothing to ask yet: everybody is new
        app.state.form = Form()
        app.state.form.people[a] = known(61.5, stars=4.1, ratings=5, trust=4.05)
        assert ann.get(API).json()["me"] == {"average": 61.5, "darts": 600, "stars": 4.1, "ratings": 5, "slow": False}
        app.state.form.apart.add(frozenset((a, b)))
        line(app, a), line(app, b)
        ann.post(API, json={})
        apart = bob.post(API, json={}).json()
        assert (apart["state"], apart["others"], apart["nearest"]) == ("searching", None, None)


def test_with_the_real_averages_and_stars():
    """The whole way, with onlineform.py in place of the Form above: what was thrown, stars and a report decide who is met."""
    with site(ON) as (app, (ann, bob, cat), (a, b, c)):
        if not hasattr(app.state, "form"):
            return print("  (NOT TRIED: there is no onlineform.py here)")
        mm, store, now = app.state.matchmaker, app.state.store, [db.now_ms()]
        mm.clock = lambda: now[0]
        for who in (a, b, c):
            line(app, who)

        def found_after(*two, **more):
            """How many seconds these two look until they are found for each other. None: they are not."""
            assert [who.post(API, json=more).status_code for who in two] == [200, 200]
            for s in range(200):
                if mm.offers:
                    return s
                now[0] += 1000
                asyncio.run(mm.tick())

        def stop(*two):
            for who in two:
                who.post(f"{API}/cancel")
            now[0] += matchmaking.APART_MS

        def play(two, ids):
            """Their match, won by the first: its id."""
            assert found_after(*two) is not None
            offer = {"offerId": two[0].get(API).json()["offerId"], "accept": True}
            at = [who.post(f"{API}/answer", json=offer).json() for who in two][1]["roomId"]
            boards = dict(zip(ids, asyncio.run(lines(app, {"id": at}, ids))))
            asyncio.run(throw_legs(app, at, boards, ids[:1] * 2))
            asyncio.run(confirm(app, at, boards))
            return at

        at = play((ann, bob), (a, b))
        assert [who.get(API).json()["me"]["average"] for who in (ann, bob)] == [167.0, 1.0]
        # one star: never again, unless it is taken back
        assert ann.post(f"/api/rooms/{at}/rating", json={"stars": 1}).status_code == 200
        assert found_after(ann, bob, any=True) is None and bob.get(API).json()["others"] is None
        assert ann.post(f"/api/rooms/{at}/rating", json={"stars": 4}).status_code == 200
        assert found_after(ann, bob) == 0  # (still looking, and at once)
        stop(ann, bob)
        # one star from many: others look for somebody else first
        assert found_after(cat, bob) == 0
        stop(cat, bob)
        raters = [store.create_account(f"crowd-{i}", f"P{i}", False)["id"] for i in range(12)]
        with store.connect() as c_:
            c_.executemany("INSERT INTO account_profiles (account_id, matches_done, updated) VALUES (?,3,1)", [(r,) for r in raters])
            c_.executemany("INSERT INTO online_ratings (room_id, rater_id, rated_id, stars, ts) VALUES (?,?,?,1,?)",
                           [(f"room{r}", r, b, db.now_ms() - 2 * 86_400_000) for r in raters])
        app.state.form.sweep()  # (as the host does every few minutes: they show a day later)
        assert found_after(cat, bob) == math.ceil(hold(app.state.form.of(b)["trust"])) > HOLD_MOST / 2
        assert bob.get(API).json()["me"]["slow"] is True and cat.get(API).json()["opponent"]["stars"] == 1.0
        stop(cat, bob)
        # reported for cheating: never again
        at = play((ann, cat), (a, c))
        assert ann.post(f"/api/rooms/{at}/report", json={"accountId": c, "reason": "cheating"}).status_code == 200
        assert found_after(ann, cat, any=True) is None


def test_too_many_tries():
    with site(ON) as (app, (ann, bob, cat), ids):
        late = {"offerId": "x", "accept": True}
        for most, ok, ask in ((20, 200, lambda who: who.post(API, json={})), (60, 200, lambda who: who.get(API)),
                              (60, 409, lambda who: who.post(f"{API}/answer", json=late)), (60, 200, lambda who: who.post(f"{API}/cancel"))):
            assert ask(ann).status_code == ok  # (each has a limit of its own, whatever the others have used up)
            assert [ask(ann).status_code for _ in range(most)] == [ok] * (most - 1) + [429]
            assert ask(bob).status_code == ok
        most, matchmaking.SEARCHES_MOST = matchmaking.SEARCHES_MOST, 1
        try:
            app.state.matchmaker.searches.clear()
            assert bob.post(API, json={}).status_code == 200
            full = cat.post(API, json={})
            assert full.status_code == 503 and (full.json()["code"], full.json()["state"]) == ("busy", "idle") and full.json()["detail"]
        finally:
            matchmaking.SEARCHES_MOST = most


def test_only_invited_players():
    with site(ON, online_admin_only=True) as (app, (ann, bob, cat), ids):
        assert ann.get(API).status_code == 404 and ann.post(API, json={}).status_code == 403
        assert cat.post(API, json={}).json()["state"] == "searching"


def test_suspended_and_the_rules():
    with site(ON, agreed=False) as (app, (ann, bob, cat), (a, b, c)):
        no = ann.post(API, json={})
        assert (no.status_code, no.json()["code"], ann.get(API).json()["why"]) == (403, "rules", "barred")
        for who in (ann, bob, cat):
            assert who.post("/api/online-rules", json={"version": who.get("/api/me").json()["rulesDue"]}).status_code == 200
        sock, _ = line(app, a), line(app, b)
        ann.post(API, json={})
        offer = bob.post(API, json={}).json()["offerId"]
        assert cat.post(f"/admin/accounts/{b}/suspend", follow_redirects=False).status_code == 303
        assert bob.get(API).json()["why"] == "barred" and ann.get(API).json()["notice"] == "unanswered"
        asyncio.run(app.state.matchmaker.tick())  # (the site's own look, every second)
        assert got(sock, "matchmaking")[-1]["notice"] == "unanswered"
        no = bob.post(f"{API}/answer", json={"offerId": offer, "accept": True})
        assert (no.status_code, no.json()["code"]) == (403, "suspended")
        assert bob.post(f"{API}/cancel").status_code == 200


# ---------- the match: two who don't know each other ----------
async def test_whoever_does_not_open_it_loses_it():
    async with place() as p:
        await p.found("Ann", "Bob")
        for n in ("Ann", "Bob"):
            at = (await p.answer(n)).get("roomId")
        assert all(s["graceUntil"] and not s["connected"] for s in p.store.room(at)["seats"])  # their time is running
        await p.say("Ann", at, "room.sub")
        seats = {s["displayName"]: s for s in p.store.room(at)["seats"]}
        assert seats["Ann"]["connected"] and "graceUntil" not in seats["Ann"] and not seats["Bob"]["connected"]
        p.time += 120_000
        await p.hub.claim_forfeit(p.id("Ann"), at)
        room = p.store.room(at)
        assert (room["status"], room["leftBy"]) == ("abandoned", p.id("Bob")) and p.see("Ann")["state"] == "idle"


def figures(p, name):
    """What is kept of their matches: (finished, left unfinished, won, darts their average is over)."""
    with p.store.connect() as c:
        r = c.execute("SELECT matches_done, matches_dnf FROM account_profiles WHERE account_id = ?", (p.id(name),)).fetchone()
        won = c.execute("SELECT COALESCE(SUM(wins), 0) FROM online_wins WHERE winner = ?", (p.id(name),)).fetchone()[0]
        return (*(r or (0, 0)), won, onlineform.average(c, p.id(name))[1])


def match_counts(p):
    with p.store.connect() as c:
        return {r["what"].removeprefix("match."): r["n"]
                for r in c.execute("SELECT what, SUM(n) AS n FROM feature_counts WHERE what LIKE 'match.%' GROUP BY what")}


def turn(p, at):
    """(whose turn it is, who is waiting)"""
    room = p.store.room(at)
    names = [s["displayName"] for s in room["seats"]]
    return names[room["turnSeat"]], names[1 - room["turnSeat"]]


async def friends(p):
    """The same two in a room of their own."""
    room = await p.hub.create_room(p.people["Ann"], "x01")
    await p.hub.join_room(p.people["Bob"], room["code"])
    for n in ("Ann", "Bob"):
        await p.say(n, room["id"], "room.sub")
        await p.say(n, room["id"], "room.ready", ready=True)
    await p.hub.start_room(p.id("Ann"), room["id"])
    return room["id"]


async def test_leaving_once_the_other_has_gone():
    """After 20 seconds it is the other one who has left a match, and nobody wins it. Until then it is leaving."""
    for opened in (False, True):
        for waited in (19_999, 20_000):
            async with place() as p:
                p.store.online_form = True
                await p.found("Ann", "Bob")
                for n in ("Ann", "Bob"):
                    at = (await p.answer(n)).get("roomId")
                await p.say("Ann", at, "room.sub")
                if opened:  # and one leg played
                    p.time += 50_000
                    await p.say("Bob", at, "room.sub")
                    assert not any("leaveFreeAt" in s for s in shown(p, "Ann")["seats"])
                    await throw_legs(p.app, at, {p.id(n): p.screens[n][0] for n in ("Ann", "Bob")}, [p.id("Ann")])
                    await p.gone("Bob")
                free = {s["displayName"]: s.get("leaveFreeAt") for s in shown(p, "Ann")["seats"]}
                assert free == {"Ann": None, "Bob": p.time + 20_000}, (opened, free)
                p.time += waited
                left = await p.hub.leave_room(p.id("Ann"), at)
                room, winner = p.store.room(at), left["winnerSeat"] is not None and left["seats"][left["winnerSeat"]]["displayName"]
                assert left == room and room["status"] == "abandoned" and p.store.rooms_held() == {}
                assert all((figures(p, n)[3] > 0) is opened for n in ("Ann", "Bob"))  # the leg they played is a leg like any
                if waited == 20_000:
                    assert (room["leftBy"], room["leftHow"], winner) == (p.id("Bob"), "away", False)
                    assert (figures(p, "Ann")[:3], figures(p, "Bob")[:3]) == ((0, 0, 0), (0, 1, 0))
                    assert match_counts(p) == {"started": 1, "away": 1, "void": 1}
                    await p.hub.leave_room(p.id("Ann"), at)  # (pressed twice)
                    assert figures(p, "Bob")[1] == 1
                else:
                    assert (room["leftBy"], room["leftHow"], winner) == (p.id("Ann"), "left", "Bob" if opened else False)
                    assert figures(p, "Ann")[:3] == (0, 1, 0) and figures(p, "Bob")[:3] == ((1, 0, 1) if opened else (0, 0, 0))


async def test_leaving_when_both_lines_have_dropped():
    """Whoever waited is the one there was: not a player who had gone first, and comes back only to leave."""
    for leaves, by in (("Ann", "Ann"), ("Bob", "Ann")):
        async with place() as p:
            at = await p.match("Ann", "Bob")
            await p.gone("Ann")
            p.time += 60_000
            await p.gone("Bob")
            p.time += 30_000
            await p.hub.leave_room(p.id(leaves), at)
            room = p.store.room(at)
            assert (room["leftBy"], room["leftHow"]) == (p.id(by), "left" if leaves == by else "away")
    async with place() as p:  # back again, and gone again: it is counted from then
        at = await p.match("Ann", "Bob")
        await p.gone("Bob")
        p.time += 19_000
        await p.screen("Bob")
        await p.say("Bob", at, "room.sub")
        assert not any("leaveFreeAt" in s for s in shown(p, "Ann")["seats"])
        p.time += 5000
        await p.gone("Bob")
        p.time += 5000
        assert [s["leaveFreeAt"] for s in shown(p, "Ann")["seats"] if "leaveFreeAt" in s] == [p.time + 15_000]
        await p.hub.leave_room(p.id("Ann"), at)
        assert p.store.room(at)["leftBy"] == p.id("Ann")


async def test_closing_the_app_after_waiting_is_as_good_as_leave():
    """Bob goes, Ann waits her 20 seconds and closes the app: it is Bob who has left, whatever he does from then on."""
    async def back(p, at, name):
        await p.screen(name)
        await p.say(name, at, "room.sub")

    async def comes_back(p, at):
        p.time += 20_000
        await back(p, at, "Bob")
        assert shown(p, "Bob")["status"] == "abandoned"  # he is told at once

    async def stays_away(p, at):
        await p.hub._grace_timeout(at, p.id("Ann"))  # her line has only just gone: that may be all it is
        assert p.store.room(at)["status"] == "playing"
        p.time += 20_000
        await p.hub._grace_timeout(at, p.id("Ann"))

    async def comes_back_too_soon(p, at):
        await back(p, at, "Bob")
        assert not any("leaveFreeAt" in s for s in shown(p, "Bob")["seats"])
        p.time += 120_000
        await p.hub.claim_forfeit(p.id("Bob"), at)

    async def comes_back_and_leaves(p, at):
        await back(p, at, "Bob")
        p.time += 60_000
        await p.hub.leave_room(p.id("Bob"), at)

    async def she_comes_back(p, at):
        await back(p, at, "Ann")
        p.time += 60_000
        await back(p, at, "Bob")  # both there: it goes on, and nothing is left of it
        assert p.store.room(at)["status"] == "playing" and not any("waited" in s for s in p.store.room(at)["seats"])
        await p.gone("Ann")
        p.time += 20_000
        await p.hub.leave_room(p.id("Bob"), at)

    for then, who, how in ((comes_back, "Bob", "away"), (stays_away, "Bob", "away"), (comes_back_too_soon, "Bob", "away"),
                           (comes_back_and_leaves, "Bob", "left"), (she_comes_back, "Ann", "away")):
        async with place() as p:
            p.hub.grace_seconds = 0  # (its timers are run by hand here: FREE_MS counts from the moment the line goes)
            at = await p.match("Ann", "Bob")
            await throw_legs(p.app, at, {p.id(n): p.screens[n][0] for n in ("Ann", "Bob")}, [p.id("Bob")])
            await p.gone("Bob")
            p.time += 20_000
            await p.gone("Ann")
            await then(p, at)
            room = p.store.room(at)
            assert (room["status"], room["leftBy"], room["leftHow"]) == ("abandoned", p.id(who), how), then.__name__
            assert [figures(p, n)[1] for n in ("Ann", "Bob")] == [int(who == "Ann"), int(who == "Bob")], then.__name__
            assert (room["winnerSeat"] is None) is (how == "away")
    async with place() as p:  # she goes before her 20 seconds are over: that is not waiting
        at = await p.match("Ann", "Bob")
        await p.gone("Bob")
        p.time += 19_999
        await p.gone("Ann")
        p.time += 60_000
        await back(p, at, "Bob")
        assert p.store.room(at)["status"] == "playing"
        await p.hub.leave_room(p.id("Bob"), at)
        assert (p.store.room(at)["leftBy"], p.store.room(at)["leftHow"]) == (p.id("Ann"), "away")


async def test_a_turn_has_an_end():
    """With no visit completed for three minutes, whoever waits can end the match as if the other had gone."""
    three = 3 * 60_000

    async def claim(p, name, at):
        try:
            return await p.hub.claim_forfeit(p.id(name), at)
        except rooms.RoomConflict:
            return None

    for leg in (False, True):
        async with place() as p:
            p.store.online_form = True
            at, boards = await p.match("Ann", "Bob"), {p.id(n): p.screens[n][0] for n in ("Ann", "Bob")}
            assert shown(p, "Ann")["stalledAt"] == shown(p, "Bob")["stalledAt"] == p.time + three
            p.time += 100_000
            if leg:
                await throw_legs(p.app, at, boards, [p.id(turn(p, at)[1])])
            await throw(p.app, at, boards, {"t": "visit", "total": 60, "darts": 3})
            ends, (thrower, waiting) = p.time + three, turn(p, at)
            assert got(boards[p.id("Ann")], "room.ev")[-1]["stalledAt"] == got(boards[p.id("Bob")], "room.ev")[-1]["stalledAt"] == ends
            # darts thrown and taken back are no visit
            for _ in range(3):
                p.time += 50_000
                await throw(p.app, at, boards, {"t": "dart", "seg": 20, "mult": 1})
                assert got(boards[p.id(waiting)], "room.ev")[-1]["stalledAt"] == ends
                await p.say(thrower, at, "room.undo", baseSeq=p.store.room(at)["seq"])
                assert shown(p, waiting)["stalledAt"] == ends
            p.time = ends - 1
            assert await claim(p, waiting, at) is None
            p.time = ends
            assert await claim(p, thrower, at) is None  # it is their own turn
            before = figures(p, waiting)
            room = await claim(p, waiting, at)
            assert (room["status"], room["leftBy"], room["leftHow"]) == ("abandoned", p.id(thrower), "timeout")
            assert (room["winnerSeat"] is not None) is leg and (not leg or room["seats"][room["winnerSeat"]]["displayName"] == waiting)
            assert figures(p, thrower)[:3] == (0, 1, 0) and before[:3] == (0, 0, 0) and figures(p, waiting)[:3] == ((1, 0, 1) if leg else (0, 0, 0))
            assert shown(p, waiting)["status"] == "abandoned" and "stalledAt" not in shown(p, waiting)
            assert p.store.rooms_held() == {}
    async with place() as p:  # a visit that has been thrown and is being looked over is no reason to end it: the turn passes
        at, boards = await p.match("Ann", "Bob"), {p.id(n): p.screens[n][0] for n in ("Ann", "Bob")}
        thrower, waiting = turn(p, at)
        p.time += three - 1000
        await throw(p.app, at, boards, {"t": "visit", "total": 60, "darts": 3}, holdMs=15_000)
        p.time += 1000
        assert turn(p, at) == (thrower, waiting) and shown(p, waiting)["stalledAt"] == p.time
        assert await claim(p, waiting, at) is None
        assert turn(p, at) == (waiting, thrower) and p.store.room(at)["status"] == "playing"
        assert shown(p, waiting)["stalledAt"] == p.time + three and not p.hub._holds
        # nor is a correction of one's own that they have yet to answer
        await throw(p.app, at, boards, {"t": "visit", "total": 26, "darts": 3})
        p.time += three - 1000
        ask = {"index": 1, "ev": {"t": "visit", "total": 28, "darts": 3}}
        await p.say(waiting, at, "room.correct.req", reqId="r1", **ask)
        p.time += 1000
        assert await claim(p, waiting, at) is None and p.store.room(at)["status"] == "playing"
        # one that gives them the turn back, by leave of the other, gives them the time for it as well
        await p.say(thrower, at, "room.correct.res", reqId="r1", accept=True)
        assert shown(p, waiting)["stalledAt"] == p.time + 1000  # (this one didn't: only the second it took to answer it)
        await p.say(waiting, at, "room.correct.req", reqId="r2", index=1, ev=None)
        await p.say(thrower, at, "room.correct.res", reqId="r2", accept=True)
        assert turn(p, at) == (waiting, thrower) and shown(p, thrower)["stalledAt"] == p.time + three


async def test_a_correction_takes_no_time_from_the_turn():
    """While one is asked for nobody can throw, so asking for it late in the other's turn would be a way to end the match."""
    async def refuse(p, at, thrower):
        await p.say(thrower, at, "room.correct.res", reqId="r", accept=False)

    async def let_it_run_out(p, at, thrower):
        p.hub._pending_corrections[at]["task"].cancel()
        p.hub.correct_seconds = 0
        await p.hub._correct_timeout(at, "r")

    for no in (refuse, let_it_run_out):
        async with place() as p:
            at, boards = await p.match("Ann", "Bob"), {p.id(n): p.screens[n][0] for n in ("Ann", "Bob")}
            await throw(p.app, at, boards, {"t": "visit", "total": 26, "darts": 3})
            ends, (thrower, waiting) = p.time + 3 * 60_000, turn(p, at)
            p.time = ends - 10_000
            await p.say(waiting, at, "room.correct.req", reqId="r", index=0, ev={"t": "visit", "total": 28, "darts": 3})
            p.time += 14_000
            for sock in boards.values():
                sock.sent.clear()
            await no(p, at, thrower)
            for name in ("Ann", "Bob"):  # both apps are told, without having to ask
                assert got(boards[p.id(name)], "room.state")[-1]["room"]["stalledAt"] == ends + 14_000, no
            for ms, over in ((9999, False), (1, True)):
                p.time += ms
                try:
                    await p.hub.claim_forfeit(p.id(waiting), at)
                    assert over
                except rooms.RoomConflict:
                    assert not over


async def test_the_times_after_a_restart():
    async with place() as p:
        at = await p.match("Ann", "Bob")
        p.time += 170_000
        await p.hub.close()
        p.hub, p.screens = rooms.RoomsHub(p.store, host.Relay(), ws_rate=9999), {n: [] for n in p.people}
        await p.hub.resume()
        started = p.time
        p.time += 12_000
        for name, others in (("Ann", 1), ("Bob", 0)):
            await p.screen(name)
            await p.say(name, at, "room.sub")
            room = shown(p, name)
            assert room["stalledAt"] == started + 3 * 60_000
            assert [s["leaveFreeAt"] for s in room["seats"] if "leaveFreeAt" in s] == [started + 20_000] * others


async def test_other_rooms_have_no_such_end():
    async with place() as p:
        at, boards = await friends(p), {p.id(n): p.screens[n][0] for n in ("Ann", "Bob")}
        await throw(p.app, at, boards, {"t": "visit", "total": 60, "darts": 3}, turnEnd=True, nextSeat=1)
        p.time += 3_600_000
        thrower, waiting = turn(p, at)
        try:
            await p.hub.claim_forfeit(p.id(waiting), at)
            raise AssertionError("ended a friend's match")
        except rooms.RoomConflict:
            pass
        await p.gone("Bob")
        p.time += 60_000
        told = json.dumps(boards[p.id("Ann")].sent + boards[p.id("Bob")].sent)
        assert "stalledAt" not in told and "leaveFreeAt" not in told and "room.ev" in told
        await p.hub.leave_room(p.id("Ann"), at)
        assert (p.store.room(at)["leftBy"], p.store.room(at)["leftHow"]) == (p.id("Ann"), "left") and figures(p, "Ann")[1] == 1


def test_who_was_there_gives_the_stars():
    with site(ON) as (app, (ann, bob, cat), (a, b, c)):
        real, now = db.now_ms, [db.now_ms()]
        db.now_ms = app.state.matchmaker.clock = lambda: now[0]
        try:
            line(app, a), line(app, b)
            ann.post(API, json={})
            play = {"offerId": bob.post(API, json={}).json()["offerId"], "accept": True}
            at = [who.post(f"{API}/answer", json=play).json() for who in (ann, bob)][1]["roomId"]
            asyncio.run(lines(app, {"id": at}, (a,)))
            now[0] += 20_000
            room = ann.get(f"/api/rooms/{at}").json()["room"]
            assert [s["leaveFreeAt"] for s in room["seats"] if s["controllerAccountId"] == b] == [now[0]] and room["stalledAt"] == now[0] + 160_000
            left = ann.post(f"/api/rooms/{at}/leave").json()["room"]
            assert (left["leftBy"], left["leftHow"], left["winnerSeat"]) == (b, "away", None)
            assert ann.post(f"/api/rooms/{at}/rating", json={"stars": 2}).status_code == 200
            assert bob.post(f"/api/rooms/{at}/rating", json={"stars": 1}).status_code >= 400
            assert (app.state.form.of(a)["dnf"], app.state.form.of(b)["dnf"]) == (0, 1)
        finally:
            db.now_ms = real


async def test_a_correction_refused_is_not_asked_for_again():
    """While a request stands the other can't score: one after another would keep them from throwing for good."""
    async def ask(p, at, thrower, waiting):
        """Asks to put the visit before right, and gives back what the one who asks is told of it."""
        mark = len(p.screens[waiting][0].sent)
        await p.say(waiting, at, "room.correct.req", reqId="r", index=len(p.store.room(at)["log"]) - 1, ev={"t": "visit", "total": 100, "darts": 3})
        said = p.screens[waiting][0].sent[mark:]
        return (said[0].get("code") or said[0]["type"]) if said else None

    async def visit(p, at, total=26):
        await throw(p.app, at, {p.id(n): p.screens[n][0] for n in ("Ann", "Bob")}, {"t": "visit", "total": total, "darts": 3},
                    turnEnd=True, nextSeat=1 - p.store.room(at)["turnSeat"])

    async def refuse(p, at, thrower):
        await p.say(thrower, at, "room.correct.res", reqId="r", accept=False)

    async def let_it_run_out(p, at, thrower):
        while p.hub._pending_corrections:
            await asyncio.sleep(0)

    for strangers in (True, False):
        for no in (refuse, let_it_run_out):
            async with place() as p:
                at = await p.match("Ann", "Bob") if strangers else await friends(p)
                p.hub.correct_seconds = 0 if no is let_it_run_out else 1000
                await visit(p, at)
                thrower, waiting = turn(p, at)
                assert await ask(p, at, thrower, waiting) == "room.correct.req"
                await no(p, at, thrower)
                assert got(p.screens[waiting][0], "room.correct.res")[-1]["accepted"] is False
                assert await ask(p, at, thrower, waiting) == ("correction_refused" if strangers else "room.correct.req"), no
                if not strangers:
                    await no(p, at, thrower)
                assert not p.hub._pending_corrections
                before = p.store.room(at)["seq"]
                await visit(p, at)  # and so the other gets to throw
                assert p.store.room(at)["seq"] == before + 1
                # each visit of theirs can be asked about once
                assert await ask(p, at, waiting, thrower) == "room.correct.req"
                await no(p, at, waiting)
                await visit(p, at)
                assert await ask(p, at, thrower, waiting) == "room.correct.req"
    async with place() as p:  # one that was granted is no reason to refuse the next
        at = await p.match("Ann", "Bob")
        await visit(p, at)
        thrower, waiting = turn(p, at)
        for _ in range(2):
            assert await ask(p, at, thrower, waiting) == "room.correct.req"
            await p.say(thrower, at, "room.correct.res", reqId="r", accept=True)
            assert p.store.room(at)["log"][-1]["total"] == 100


async def test_who_is_blocked_does_not_hear_of_it():
    for strangers in (True, False):
        async with place() as p:
            p.hub.keeps_apart = lambda a, b: True  # (as host.create has it while "playerBlock" is on)
            at = await p.match("Ann", "Bob") if strangers else await friends(p)
            ann, bob = p.screens["Ann"][0], p.screens["Bob"][0]
            for status in ("playing", "finished"):
                p.store.update_room(at, status=status, winner_seat=0 if status == "finished" else None)
                ann.sent.clear(), bob.sent.clear()
                assert p.store.block_friend(p.id("Ann"), p.id("Bob"))
                await p.hub.blocked(p.id("Ann"), p.id("Bob"))
                assert [m["apart"] for m in got(ann, "room.rtc.state")] == [True]
                if strangers:
                    assert bob.sent == [], status
                else:  # (their call has to be closed at both ends)
                    assert [m["apart"] for m in got(bob, "room.rtc.state")] == [True]
                p.store.remove_friend(p.id("Ann"), p.id("Bob"))


async def test_no_second_match():
    """The search looks at this just before; the room it makes looks for itself."""
    async with place() as p:
        await p.hub.create_room(p.people["Ann"], "x01")
        two = [{"id": p.id(n), "name": n, "inputMode": "manual"} for n in ("Bob", "Ann")]
        try:
            p.hub.begin_random(two, "ref", matchmaking.MATCH)
            raise AssertionError("in two rooms")
        except rooms.RoomConflict:
            assert len(p.store.rooms_held()[p.id("Ann")]) == 1 and p.id("Bob") not in p.store.rooms_held()


async def test_only_the_ready_made_reactions():
    async with place("Ann", "Bob", "Cat") as p:
        at, (ann, bob) = await p.match("Ann", "Bob"), (p.screens["Ann"][0], p.screens["Bob"][0])
        for kind, more in (("room.chat", {"text": "hello"}), ("room.rtc.state", {"audio": True, "video": False, "source": "none"}),
                           ("room.rtc.state", {"audio": False, "video": True, "source": "cam"}), ("room.rtc.state", {}),
                           ("room.rtc.offer", {"toAccountId": p.id("Bob"), "sdp": "v=0"}),
                           ("room.rtc.answer", {"toAccountId": p.id("Bob"), "sdp": "v=0"}),
                           ("room.rtc.ice", {"toAccountId": p.id("Bob"), "candidate": {"candidate": "x"}})):
            ann.sent.clear(), bob.sent.clear()
            await p.say("Ann", at, kind, **more)
            assert [(m["type"], m["code"]) for m in ann.sent] == [("room.err", "not_here")] and not bob.sent, (kind, ann.sent, bob.sent)
        assert p.hub.chat_of(at) == [] and not p.hub._rtc_state.get(at)
        try:
            await p.hub.store_snap(p.id("Ann"), at, JPEG, slot=0)
            raise AssertionError("a close-up was taken")
        except rooms.RoomForbidden as e:
            assert e.code == "not_here"
        await p.say("Ann", at, "room.rtc.state", audio=False, video=False)  # off is always taken
        assert got(bob, "room.rtc.state")[-1]["video"] is False
        await p.say("Ann", at, "room.react", code="nice")
        assert got(bob, "room.react")
        await p.say("Cat", at, "room.chat", text="x")  # and somebody else is told no more than for any room
        assert got(p.screens["Cat"][0], "room.err")[-1]["code"] == "forbidden"


async def test_the_host_keeps_the_score():
    async with place() as p:
        at = await p.match("Ann", "Bob")
        boards = {p.id(n): p.screens[n][0] for n in ("Ann", "Bob")}
        await throw(p.app, at, boards, {"t": "visit", "total": 60, "darts": 3}, finished=True, winnerSeat=0, nextSeat=0)
        room = p.store.room(at)
        assert (room["status"], room["turnSeat"], room["winnerSeat"]) == ("playing", 1, None)  # an app's word counts for nothing
        await p.hub.leave_room(p.id("Ann"), at)
        assert (p.store.room(at)["status"], p.store.room(at)["winnerSeat"]) == ("abandoned", None)  # no leg was over
        at = await p.match("Ann", "Bob")
        await throw_legs(p.app, at, boards, [p.id("Bob")])
        await p.hub.leave_room(p.id("Ann"), at)
        room = p.store.room(at)
        assert room["seats"][room["winnerSeat"]]["controllerAccountId"] == p.id("Bob") and room["leftBy"] == p.id("Ann")


async def won(p, at, winner):
    """A match to its end: both boards have said so."""
    await throw_legs(p.app, at, {p.id(n): p.screens[n][0] for n in ("Ann", "Bob")}, [p.id(winner)] * 2)
    for n in ("Ann", "Bob"):
        room = p.store.room(at)
        if room["status"] == "confirming":
            await p.say(n, at, "room.confirm", seq=room["seq"], winnerSeat=room["winnerSeat"])
    assert p.store.room(at)["status"] == "finished"


async def test_a_rematch_stays_such_a_match():
    async with place() as p:
        at = await p.match("Ann", "Bob")
        await won(p, at, "Ann")
        for n in ("Ann", "Bob"):
            await p.say(n, at, "room.rematch", accept=True)
        old, again = p.store.room(at), p.store.active_room_for(p.id("Ann"))
        assert again["id"] != at and again["status"] == "playing" and fixtures.is_random(again) and again["code"] is None
        assert again["opts"]["fixture"]["ref"] != old["opts"]["fixture"]["ref"]
        assert [s["displayName"] for s in again["seats"]] == [s["displayName"] for s in old["seats"]][::-1]  # the other one first
        assert p.see("Ann")["roomId"] == p.see("Bob")["roomId"] == again["id"]
        assert got(p.screens["Bob"][0], "room.rematch")[-1]["newRoom"]["stalledAt"] == p.time + rooms.STALL_MS
        await p.say("Ann", again["id"], "room.chat", text="hello")
        assert p.screens["Ann"][0].sent[-1]["code"] == "not_here"
        with p.store.connect() as c:
            assert [r["kind"] for r in c.execute("SELECT kind FROM room_fixtures")] == ["random", "random"]
        # blocked since: no rematch, whoever asks. Each is told that the other has gone, and neither of the block
        await won(p, again["id"], "Bob")
        p.store.block_friend(p.id("Ann"), p.id("Bob"))
        for asks in ("Bob", "Ann"):
            await p.say(asks, again["id"], "room.rematch", accept=True)
            for me, other in (("Ann", "Bob"), ("Bob", "Ann")):
                lapsed = got(p.screens[me][0], "room.rematch")[-1]
                assert lapsed["gone"] and lapsed["fromAccountId"] == p.id(other), (asks, me)
                assert again["seats"][lapsed["fromSeat"]]["displayName"] == other and "block" not in json.dumps(lapsed)
            assert p.store.rooms_held() == {}


async def test_one_star_or_a_report_takes_back_a_yes_to_a_rematch():
    async with place() as p:
        at, two = await p.match("Ann", "Bob"), frozenset((p.id("Ann"), p.id("Bob")))
        await won(p, at, "Ann")
        for asked, then in (("Bob", "Ann"), ("Ann", "Bob")):
            await p.say(asked, at, "room.rematch", accept=True)
            p.form.apart.add(two)  # he thinks again, and gives her one star, or reports her
            await p.say(then, at, "room.rematch", accept=True)
            assert p.store.rooms_held() == {}
            for me, other in (("Ann", "Bob"), ("Bob", "Ann")):
                lapsed = got(p.screens[me][0], "room.rematch")[-1]
                assert lapsed["gone"] and lapsed["fromAccountId"] == p.id(other) and lapsed["votes"] == []
            p.form.apart.clear()
            await p.say(then, at, "room.rematch", accept=True)
            assert p.store.rooms_held() == {}  # with the stars put right it takes a yes from both again
            await p.say(then, at, "room.rematch", accept=False)
        # between friends nothing but a friend's own no
        at = await friends(p)
        p.store.update_room(at, status="finished", winner_seat=0)
        p.form.apart.add(two)
        for n in ("Ann", "Bob"):
            await p.say(n, at, "room.rematch", accept=True)
        assert len(p.store.rooms_held()) == 2


def test_deleting_the_account_leaves_the_match():
    with site(ON + ", boardSnaps") as (app, (ann, bob, cat), (a, b, c)):
        line(app, a), line(app, b)
        ann.post(API, json={})
        play = {"offerId": bob.post(API, json={}).json()["offerId"], "accept": True}
        ann.post(f"{API}/answer", json=play)
        at = bob.post(f"{API}/answer", json=play).json()["roomId"]
        _, sock = asyncio.run(lines(app, {"id": at}, (a, b)))
        snap = ann.post(f"/api/rooms/{at}/snap?slot=0", content=JPEG)
        assert (snap.status_code, snap.json()["detail"]) == (403, rooms.NOT_HERE)
        assert ann.delete("/api/me").status_code == 200
        told = got(sock, "room.state")[-1]["room"]  # (a room goes with the account that is its host, so not from the store)
        assert (told["status"], told["leftBy"]) == ("abandoned", a)
        assert app.state.store.active_room_for(b) is None and bob.get(API).json()["state"] == "idle"


def test_over_real_lines():
    """The site as it runs, its own look every second included."""
    with tempfile.TemporaryDirectory() as tmp:
        port = free_port()
        app, stop = start_host(Path(tmp), port)
        base, late = f"http://127.0.0.1:{port}", [0]
        app.state.matchmaker.clock = lambda: db.now_ms() + late[0]
        people = []
        for token in ("tok-ann", "tok-bob"):
            s = httpx.Client(timeout=15)
            assert s.post(f"{base}/auth/google", json={"credential": token}).status_code == 200
            people.append(s)

        async def told(ws, state):
            while True:
                m = await recv_json(ws)
                if m["type"] == "matchmaking" and m["state"] == state:
                    return m

        async def go():
            def post(who, path="", **body):
                return asyncio.to_thread(lambda: people[who].post(f"{base}{API}{path}", json=body).json())
            heads = [{"Cookie": "; ".join(f"{k}={v}" for k, v in s.cookies.items())} for s in people]
            async with websockets.connect(f"ws://127.0.0.1:{port}/ws", additional_headers=heads[0]) as ann, \
                    websockets.connect(f"ws://127.0.0.1:{port}/ws", additional_headers=heads[1]) as bob:
                await recv_json(ann), await recv_json(bob)
                await post(0)
                await post(1)
                offer = (await told(ann, "found"))["offerId"]
                await post(0, "/answer", offerId=offer, accept=True)
                late[0] += 32_000  # nobody asks for anything now: it is the site's own look that ends it
                assert (await told(bob, "idle"))["why"] == "missed" and (await told(ann, "searching"))["notice"] == "unanswered"
                late[0] += 600_000
                await post(1)
                offer = (await told(bob, "found"))["offerId"]
                both = await asyncio.gather(*(post(i, "/answer", offerId=offer, accept=True) for i in (0, 1)))
                at = [(await told(ws, "matched"))["roomId"] for ws in (ann, bob)]
                assert at[0] == at[1] and at[0] in [m.get("roomId") for m in both]
        try:
            asyncio.run(go())
        finally:
            stop()


# ---------- a made-up day ----------
# Who comes and how they behave is invented, and said here; who is put with whom is `pair` itself.
class Guest:
    """45 on average, give or take 12. Three in ten are new to online play. Of the others, one in twenty has about one
    star and the rest are rated well. Seven in ten come between six and eleven in the evening."""

    def __init__(self, rng, name):
        self.id, self.rng = name, rng
        self.skill = min(95.0, max(20.0, rng.gauss(45, 12)))  # what they really throw
        self.darts, self.average = 0, None  # what the site has seen of it
        self.stars, self.poor = [], False
        if rng.random() >= 0.3:
            self.throws(rng.randrange(60, 601))
            self.poor = rng.random() < 0.05
            given, weights = ((1, 2), (85, 15)) if self.poor else ((5, 4, 3, 2, 1), (60, 25, 10, 3, 2))
            self.stars = rng.choices(given, weights, k=rng.randint(4, 20) if self.poor else rng.randint(0, 20))
        self.wants, self.played = rng.randint(1, 4), 0  # matches
        self.comes = int(3600 * (rng.triangular(18, 23, 20.5) if rng.random() < 0.7 else rng.uniform(9, 24)))
        self.met, self.apart = {}, {}

    def throws(self, darts):
        seen = self.rng.gauss(self.skill, 25 / (darts / 3) ** 0.5)  # (a visit is 25 points either way of their average)
        self.average = ((self.average or 0) * self.darts + seen * darts) / (self.darts + darts)
        self.darts = min(600, self.darts + darts)

    def form(self):
        n = len(self.stars)
        return new(average=self.average, darts=self.darts, trust=(12 + sum(self.stars)) / (3 + n) if n >= 3 else 4.0)


def day(rng, guests, patience, presses=0.9):
    """One day of these guests looking for matches, each for `patience` seconds at a time. Asked, they press Play nine
    times in ten, after a few seconds; else they say no or don't look, and half of those are back a little later. A match
    takes ten minutes or so. Nobody presses "Play them now". Gives back every search that wasn't ended by the player's own
    no: (guest, seconds until the match, or None if there was none, how far apart the two throw, whether both were known)."""
    clock, free, ended, soon, order = 0, {}, [], [], itertools.count()

    def later(seconds, what, *about):
        heapq.heappush(soon, (clock + seconds, next(order), what, about))

    def comes(g):
        s = free[g.id] = Search(g.id, clock * 1000, g.form(), 45.0, met=dict(g.met), apart=g.apart)
        s.guest = g
        later(patience, gives_up, s)

    def gives_up(s):
        if free.get(s.id) is s:
            del free[s.id]
            ended.append((s.guest, None, None, None))

    def asked(two):
        says = [rng.uniform(2, 20) if rng.random() < presses else None for _ in two]
        if None not in says:
            return later(int(max(says)), begins, two)
        later(int(rng.uniform(2, 31)), fell_through, two, says)

    def fell_through(two, says):
        for s, other, said in zip(two, two[::-1], says):
            s.guest.apart[other.id] = clock * 1000 + matchmaking.APART_MS
            if said is not None:
                free[s.id] = s
                if clock - s.since / 1000 >= patience:
                    gives_up(s)
            elif rng.random() < 0.5:
                later(int(rng.uniform(60, 180)), comes, s.guest)

    def begins(two):
        for s, other in zip(two, two[::-1]):
            ended.append((s.guest, clock - s.since / 1000, abs(s.guest.skill - other.guest.skill),
                          None not in (s.form["average"], other.form["average"])))
        later(int(max(180, rng.gauss(600, 180))), is_over, two)

    def is_over(two):
        for s, other in zip(two, two[::-1]):
            g = s.guest
            g.played += 1
            g.throws(75)
            g.met[other.id] = clock * 1000
            if g.played < g.wants:
                later(int(rng.uniform(10, 60)), comes, g)

    for g in guests:
        heapq.heappush(soon, (g.comes, next(order), comes, (g,)))
    while soon:
        clock = clock + 1 if len(free) > 1 else soon[0][0]
        while soon and soon[0][0] <= clock:
            _, _, what, about = heapq.heappop(soon)
            what(*about)
        for two in pair(free.values(), clock * 1000):
            asked([free.pop(name) for name in two])
    return ended


def test_an_evening_with_enough_players():
    """What the owner asked for: matches between players of about the same average, and fewer of them for somebody with
    one star."""
    rng, ended, guests = random.Random(180), [], []
    for d in range(3):
        today = [Guest(rng, f"{d}-{i}") for i in range(1000)]
        ended += day(rng, today, patience=300)
        guests += today
    gaps = [gap for g, waited, gap, both in ended if gap is not None]
    known_gaps = [gap for g, waited, gap, both in ended if both]
    by_chance = statistics.median(abs(a.skill - b.skill) for a, b in zip(guests, guests[1:]))
    print(f"  {len(gaps) // 2} matches: the averages are {statistics.median(gaps):.1f} apart in the middle one"
          f" ({statistics.median(known_gaps):.1f} between two the site knows; {by_chance:.1f} if it were left to chance)")
    assert statistics.median(known_gaps) < by_chance * 0.8
    each = {poor: statistics.mean(g.played for g in guests if g.poor is poor) for poor in (False, True)}
    came = {poor: statistics.mean(waited is not None for g, waited, *_ in ended if g.poor is poor) for poor in (False, True)}
    print(f"  matches each: {each[False]:.2f}, with one star {each[True]:.2f} ({sum(g.poor for g in guests)} of them)."
          f" A search ends in a match {came[False]:.0%} of the time, with one star {came[True]:.0%}")
    assert each[True] < each[False] * 0.8


if __name__ == "__main__":
    for name, test in list(globals().items()):
        if name.startswith("test_"):
            if inspect.iscoroutinefunction(test):
                asyncio.run(test())
            else:
                test()
    print("matchmaking tests ok")
