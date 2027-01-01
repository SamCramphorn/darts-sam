# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only

"""Online matches that go wrong: somebody leaves, sleeps, comes back or never does.
Run: python -m tests.test_online_faults
"""
import asyncio
import contextlib
import json
import tempfile
from pathlib import Path

from server import host, hoststore, rooms

VISIT = {"t": "visit", "total": 100, "darts": 3}


class Sock:
    def __init__(self):
        self.sent = []

    async def send_text(self, text):
        self.sent.append(json.loads(text))

    def last(self, kind="room.state"):
        return next((m for m in reversed(self.sent) if m["type"] == kind), None)


class Deaf(Sock):
    """The line of an app that is still there, but has stopped reading: whatever is sent to it waits without end."""
    tries = 0

    async def send_text(self, text):
        self.tries += 1
        await asyncio.Event().wait()


class Table:
    """Players with accounts and a hub: `await t.match()` seats them all and starts."""

    def __init__(self, folder, names=("Ann", "Bob"), **timing):
        self.timing = {"grace_seconds": 0.2, "confirm_seconds": 0.1, "ws_rate": 9999, **timing}
        self.folder = Path(folder)
        self.store = hoststore.Store(self.folder)
        self.hub = rooms.RoomsHub(self.store, host.Relay(), **self.timing)
        self.people = [self.store.create_account(f"g-{i}", n, False) for i, n in enumerate(names)]
        self.ids = [p["id"] for p in self.people]
        self.socks = [Sock() for _ in names]

    async def say(self, who, kind, **more):
        await self.hub.handle_message(self.ids[who], self.socks[who], json.dumps({"type": kind, "roomId": self.rid, **more}))

    async def match(self, opts=None, away=(), game="x01"):
        room = await self.hub.create_room(self.people[0], game, opts or {"start": 501, "first": "host"})
        self.rid = room["id"]
        for p in self.people[1:]:
            await self.hub.join_room(p, room["code"])
        for i in range(len(self.people)):
            await self.say(i, "room.sub")
        for i in away:
            await self.drop(i)
        await self.hub.start_room(self.ids[0], self.rid)
        return self.rid

    async def drop(self, who):
        await self.hub.socket_left(self.ids[who], self.socks[who])
        self.socks[who] = Sock()

    async def act(self, who, ev=VISIT, **more):
        await self.say(who, "room.act", baseSeq=self.room()["seq"], ev=ev, **more)

    def room(self):
        return self.store.room(self.rid)

    def profile(self, who):
        return self.store.online_profile(self.ids[who], self.ids[who])


@contextlib.asynccontextmanager
async def table(*a, **k):
    with tempfile.TemporaryDirectory() as tmp:
        t = Table(tmp, *a, **k)
        try:
            yield t
        finally:
            await t.hub.close()


async def test_a_won_match_stays_won_when_somebody_leaves_before_it_is_confirmed():
    for leaver in (0, 1):
        async with table() as t:
            await t.match()
            await t.drop(1)
            await t.act(0, finished=True, winnerSeat=0)
            assert t.room()["status"] == "confirming"
            await t.hub.leave_room(t.ids[leaver], t.rid)
            room = t.room()
            assert (room["status"], room["winnerSeat"], room["leftBy"]) == ("finished", 0, None), room
            assert [t.profile(i)["matches_dnf"] for i in (0, 1)] == [0, 0]
            assert t.store.active_room_for(t.ids[0]) is None


async def test_an_app_that_stops_reading_holds_up_nobody():
    async with table(send_seconds=0.05, grace_seconds=30) as t:
        await t.match()
        deaf = t.socks[1] = Deaf()
        await t.hub.socket_joined(t.ids[1], deaf)
        await asyncio.wait_for(t.say(1, "room.sub"), 2)  # (what it asked for is the first it doesn't take)
        await asyncio.wait_for(t.act(0, turnEnd=True, nextSeat=1), 2)
        assert t.socks[0].last("room.ev") and t.room()["seq"] == 1 and t.hub.gave_up(deaf)
        await asyncio.sleep(0.05)
        room, tries = t.room(), deaf.tries
        assert [s["connected"] for s in room["seats"]] == [True, True] and t.hub.presence_of(t.ids[1]) == "offline"
        assert tries == 1  # never waited for again
        # its app connects anew (the host has closed that line), and all is as before
        t.socks[1] = Sock()
        await t.say(1, "room.sub")
        await t.act(1, turnEnd=True, nextSeat=0)
        assert t.room()["seq"] == 2 and [s["connected"] for s in t.room()["seats"]] == [True, True] and deaf.tries == tries


async def test_nor_does_one_with_a_whole_heap_of_lines():
    """On purpose: lines that take nothing, or everything just in time never to be given up."""
    class Slow(Sock):
        async def send_text(self, text):
            await asyncio.sleep(0.4)
            await super().send_text(text)

    for kind in (Deaf, Slow):
        async with table(send_seconds=0.6, grace_seconds=30) as t:
            await t.match()
            heap = [kind() for _ in range(rooms.LINES_MOST + 5)]
            for line in heap:
                await t.hub.socket_joined(t.ids[1], line)
            for line in heap:
                await t.hub.handle_message(t.ids[1], line, json.dumps({"type": "room.sub", "roomId": t.rid}))
            started = asyncio.get_running_loop().time()
            await t.act(0, turnEnd=True, nextSeat=1)
            assert t.socks[0].last("room.ev")  # their own app hears of it at once
            await t.hub.leave_room(t.ids[0], t.rid)
            assert asyncio.get_running_loop().time() - started < 0.4, kind
            assert t.socks[0].last()["room"]["status"] == "abandoned"
            await asyncio.sleep(0.7)
            assert t.hub.screens(t.ids[1]) == (set() if kind is Deaf else set(heap[-rooms.LINES_MOST:]))  # (of too many, the oldest go)


async def test_a_line_that_is_given_up_does_not_take_a_new_one_with_it():
    async with table(send_seconds=0.1) as t:
        old, new = Deaf(), Sock()
        await t.hub.socket_joined(t.ids[1], old)
        await t.hub.tell(t.ids[1], {"type": "one"})
        await t.hub.tell(t.ids[1], {"type": "two"})  # both wait for that line
        await t.hub.socket_joined(t.ids[1], new)  # and meanwhile its app connects anew
        await asyncio.sleep(0.3)
        assert t.hub.screens(t.ids[1]) == {new}
        await t.hub.tell(t.ids[1], {"type": "three"})
        assert new.last("three")


async def test_its_seat_counts_as_gone_like_any_other_that_drops():
    async with table(send_seconds=0.05, grace_seconds=30) as t:
        await t.match()
        line = t.socks[1]
        await t.hub.socket_joined(t.ids[1], line)
        line.send_text = Deaf().send_text  # it reads no more from here on
        await asyncio.wait_for(t.act(0), 2)
        await asyncio.sleep(0.05)
        seat = t.room()["seats"][1]
        assert not seat["connected"] and seat["graceUntil"], seat
        assert not t.socks[0].last()["room"]["seats"][1]["connected"]  # and the other is told so


async def test_leaving_at_once_does_not_dodge_the_other_boards_no():
    async with table() as t:
        await t.match()
        await t.act(0, finished=True, winnerSeat=0)
        await t.hub.leave_room(t.ids[0], t.rid)
        await t.say(1, "room.confirm", seq=1, winnerSeat=None)
        assert t.room()["status"] == "disputed"
        await t.match()
        await t.act(0, finished=True, winnerSeat=0)
        await t.hub.leave_room(t.ids[0], t.rid)
        await asyncio.sleep(0.15)
        assert (t.room()["status"], t.room()["winnerSeat"]) == ("finished", 0)



async def test_a_dart_changed_into_a_bust_takes_the_later_ones_with_it():
    dart = {"t": "dart", "seg": 10, "mult": 1}
    treble = {"t": "dart", "seg": 20, "mult": 3}
    async with table() as t:
        await t.match()
        await t.act(0, dart)
        await t.act(0, dart)
        await t.say(0, "room.edit", baseSeq=2, index=0, ev=treble, cut=True, turnEnd=True, nextSeat=1)
        assert t.room()["log"] == [treble] and t.room()["turnSeat"] == 1
        await t.hub.leave_room(t.ids[0], t.rid)
        # asked for after the visit, and agreed to
        await t.match()
        for i in range(3):
            await t.act(0, dart, turnEnd=i == 2, nextSeat=int(i == 2))
        await t.say(0, "room.correct.req", reqId="r1", index=1, ev=treble, cut=True, nextSeat=1)
        await t.say(1, "room.correct.res", reqId="r1", accept=True)
        assert t.room()["log"] == [dart, treble] and t.room()["turnSeat"] == 1
        state = t.socks[0].last()["room"]
        assert state["visitStart"] == 2 and state["prevVisit"]["end"] == 2, state




async def test_somebody_not_there_at_the_start_is_away_and_can_be_timed_out():
    for first in ("host", "random"):
        async with table() as t:
            await t.match({"start": 501, "first": first}, away=(1,))
            bob = next(s for s in t.room()["seats"] if s["controllerAccountId"] == t.ids[1])
            assert bob["connected"] is False and bob["graceUntil"], bob
            await asyncio.sleep(0.25)
            await t.hub.claim_forfeit(t.ids[0], t.rid)
            assert t.room()["status"] == "abandoned" and t.room()["leftBy"] == t.ids[1]
            assert [t.profile(i)["matches_dnf"] for i in (0, 1)] == [0, 1]



async def test_a_rematch_waits_for_nobody_who_has_gone():
    async def won(t):
        await t.match()
        await t.act(0, finished=True, winnerSeat=0)
        await t.say(1, "room.confirm", seq=1, winnerSeat=0)
        assert t.room()["status"] == "finished"

    async with table() as t:
        for how in ("leaves", "closes the app"):  # Ann asks and goes; Bob accepts
            await won(t)
            await t.say(0, "room.rematch", accept=True)
            assert t.socks[1].last("room.rematch")["votes"] == [t.ids[0]]
            if how == "leaves":
                await t.hub.leave_room(t.ids[0], t.rid)
            else:
                await t.drop(0)
            said = t.socks[1].last("room.rematch")
            assert (said["votes"], said["gone"], said["fromAccountId"]) == ([], True, t.ids[0]), said
            await t.say(1, "room.rematch", accept=True)
            assert t.store.active_room_for(t.ids[0]) is None
        await won(t)  # Bob goes; Ann asks
        await t.hub.leave_room(t.ids[1], t.rid)
        await t.say(0, "room.rematch", accept=True)
        assert t.socks[0].last("room.rematch")["gone"]
        await t.say(1, "room.rematch", accept=True)  # he is back at the end screen after all, and asks himself
        await t.say(0, "room.rematch", accept=True)
        assert t.store.active_room_for(t.ids[0])["status"] == "playing"


async def test_a_winning_dart_can_be_taken_back_until_it_is_confirmed():
    async with table() as t:
        await t.match()
        await t.act(0, {"t": "dart", "seg": 20, "mult": 1})
        await t.act(0, {"t": "dart", "seg": 20, "mult": 2}, finished=True, winnerSeat=0, turnEnd=True, nextSeat=1)
        assert (t.room()["status"], t.room()["turnSeat"]) == ("confirming", 0)
        await t.say(1, "room.undo", baseSeq=t.room()["seq"])  # not his to take back
        assert t.room()["status"] == "confirming"
        await t.say(0, "room.undo", baseSeq=t.room()["seq"])
        room = t.room()
        assert (room["status"], room["winnerSeat"], room["turnSeat"], len(room["log"])) == ("playing", None, 0, 1), room
        await t.say(1, "room.confirm", seq=2, winnerSeat=0)  # his board's yes, late
        await asyncio.sleep(0.15)
        assert t.room()["status"] == "playing"
        await t.act(0, {"t": "dart", "seg": 20, "mult": 2}, finished=True, winnerSeat=0)
        await asyncio.sleep(0.15)
        assert (t.room()["status"], t.room()["winnerSeat"]) == ("finished", 0)


async def test_a_restart_of_the_site_goes_on_from_where_the_match_was():
    dart = {"t": "dart", "seg": 20, "mult": 1}
    async with table() as t:
        async def restart():
            await t.hub.close()
            t.store = hoststore.Store(t.folder)
            t.hub = rooms.RoomsHub(t.store, host.Relay(), **t.timing)
            t.socks = [Sock() for _ in t.ids]
            await t.hub.resume()

        await t.match()
        await t.act(0, dart)
        await restart()  # in the middle of a visit
        assert [s["connected"] for s in t.room()["seats"]] == [False, False]
        await t.say(0, "room.sub")
        state = t.socks[0].last()["room"]
        assert (state["turnSeat"], state["visitStart"], len(state["log"])) == (0, 0, 1)
        await t.say(0, "room.undo", baseSeq=t.room()["seq"])
        assert t.room()["log"] == []
        await t.act(0, dart, turnEnd=True, nextSeat=1, holdMs=5000)
        assert t.room()["turnSeat"] == 0
        await restart()  # in the pause after it: the pause is over
        await t.say(1, "room.sub")
        state = t.socks[1].last()["room"]
        assert (state["turnSeat"], state["visitStart"], state["prevVisit"]) == (1, 1, {"seat": 0, "start": 0, "end": 1})
        await t.act(1, dart)
        assert len(t.room()["log"]) == 2
        await asyncio.sleep(0.3)  # Ann never comes back
        ann = t.room()["seats"][0]
        assert ann["connected"] is False and ann["graceUntil"]
        await t.hub.claim_forfeit(t.ids[1], t.rid)
        assert t.room()["status"] != "playing"


async def test_a_leg_won_while_the_other_is_away_counts():
    for how in ("ended", "ann leaves", "never seen"):
        async with table() as t:
            await t.match({"start": 101, "legs": 2, "first": "host"})
            if how == "never seen":  # Bob is there, and his board has not said the leg ended
                await t.act(0)
                await t.say(0, "room.leg", seq=t.room()["seq"])
                await t.drop(1)  # (its line may have been dead for a while: the app is told how it stands)
                assert t.socks[0].last()["room"]["legDone"] is False
                await asyncio.sleep(0.25)
                await t.hub.claim_forfeit(t.ids[0], t.rid)
                assert t.room()["winnerSeat"] is None
                continue
            await t.drop(1)
            await t.act(0)
            await t.say(0, "room.leg", seq=t.room()["seq"])
            assert t.socks[0].last()["room"]["legDone"] is True
            await asyncio.sleep(0.25)
            if how == "ended":
                await t.hub.claim_forfeit(t.ids[0], t.rid)
                assert (t.room()["winnerSeat"], t.room()["leftBy"]) == (0, t.ids[1])
            else:
                await t.hub.leave_room(t.ids[0], t.rid)
                assert (t.room()["winnerSeat"], t.room()["leftBy"]) == (1, t.ids[0])
    async with table() as t:  # nobody's board says a leg ended: no win for ending it
        await t.match()
        await t.drop(1)
        await t.act(0)
        await asyncio.sleep(0.25)
        await t.hub.claim_forfeit(t.ids[0], t.rid)
        assert t.room()["winnerSeat"] is None


async def test_an_invite_never_joins_two_people_with_a_block_between_them():
    async with table(("Ann", "Bob", "Cat")) as t:
        ann, bob, cat = t.ids
        def friends(a, b):
            t.store.request_friend(a, t.store.friend_code(b))
            t.store.accept_friend(b, a)
        for i in range(3):
            await t.hub.socket_joined(t.ids[i], t.socks[i])
        friends(ann, cat)
        friends(cat, bob)
        room = await t.hub.create_room(t.people[0], "x01", {"start": 501, "first": "host"})
        await t.hub.join_room(t.people[2], room["code"])
        assert await t.hub.invite_friend(t.people[2], room["id"], bob)  # Cat asks Bob to Ann's room
        assert t.socks[1].last("invite") and len(t.hub.pending_invites(bob)) == 1
        t.store.block_friend(ann, bob)  # an invite already waiting goes from the bell
        assert t.hub.pending_invites(bob) == []
        t.socks[1].sent.clear()
        assert await t.hub.invite_friend(t.people[2], room["id"], bob)  # and Cat is told nothing
        assert t.socks[1].last("invite") is None
        t.store.remove_friend(ann, bob)
        await t.hub.invite_friend(t.people[2], room["id"], bob)
        assert len(t.hub.pending_invites(bob)) == 1
        await t.hub.leave_room(cat, room["id"])  # she is not there to be met any more
        assert t.hub.pending_invites(bob) == [] and t.socks[1].last("invite-gone")["why"] == "closed"
        friends(ann, bob)
        await t.hub.invite_friend(t.people[0], room["id"], bob)
        t.store.block_friend(ann, bob)
        assert await t.hub.decline_invite(t.people[1], room["id"])  # said by somebody she blocked
        assert t.socks[0].last("invite-declined") is None


async def test_invites_outlive_a_restart_of_the_site():
    async with table(("Ann", "Bob", "Cat")) as t:
        ann, bob, cat = t.ids

        async def restart():
            await t.hub.close()
            t.hub = rooms.RoomsHub(t.store, host.Relay(), **t.timing)
            await t.hub.resume()
        for friend in (ann, cat):
            t.store.request_friend(friend, t.store.friend_code(bob))
            t.store.accept_friend(bob, friend)
        first = await t.hub.create_room(t.people[0], "x01", {"start": 501, "first": "host"})
        second = await t.hub.create_room(t.people[2], "x01", {"start": 301, "first": "host"})
        await t.hub.invite_friend(t.people[0], first["id"], bob)
        await t.hub.invite_friend(t.people[2], second["id"], bob)
        before = t.hub.pending_invites(bob)
        await restart()
        assert t.hub.pending_invites(bob) == before and [i["roomId"] for i in before] == [second["id"], first["id"]]
        await t.hub.invite_friend(t.people[0], first["id"], bob)  # asked again: once, and the newest
        assert [i["roomId"] for i in t.hub.pending_invites(bob)] == [first["id"], second["id"]]
        await t.hub.socket_joined(cat, t.socks[2])
        assert await t.hub.decline_invite(t.people[1], second["id"])
        assert t.socks[2].last("invite-declined")["from"] == {"nickname": "Bob"}
        await restart()
        await t.hub.socket_joined(bob, t.socks[1])
        await t.hub.leave_room(ann, first["id"])
        assert t.socks[1].last("invite-gone")["roomId"] == first["id"]
        await restart()
        assert t.hub.pending_invites(bob) == []  # answered or over: they don't come back


async def test_with_three_players_the_one_gone_longest_is_the_one_who_left():
    async with table(names=("Ann", "Bob", "Cat")) as t:
        await t.match()
        await t.drop(2)
        try:
            await t.hub.claim_forfeit(t.ids[0], t.rid)
            assert False, "Cat still has time to come back"
        except rooms.RoomConflict:
            pass
        await asyncio.sleep(0.05)
        await t.drop(1)
        await asyncio.sleep(0.3)
        await t.hub.claim_forfeit(t.ids[0], t.rid)
        room = t.room()
        assert (room["status"], room["leftBy"], room["leftHow"], room["winnerSeat"]) == ("abandoned", t.ids[2], "timeout", None)
        assert [t.profile(i)["matches_dnf"] for i in range(3)] == [0, 0, 1]


async def test_deleting_an_account_leaves_its_match_and_the_other_player_is_told():
    for gone in (0, 1):  # who made the room, and the guest
        async with table() as t:
            await t.match()
            await t.act(0)
            await t.hub.account_leaving(t.ids[gone])
            t.store.delete_account(t.ids[gone])
            await t.hub.account_deleted(t.ids[gone])
            told = t.socks[1 - gone].last()["room"]
            assert (told["status"], told["leftBy"], told["winnerSeat"]) == ("abandoned", t.ids[gone], None), told
            assert t.profile(1 - gone)["matches_dnf"] == 0
            assert [r["id"] for r in t.store.pending_rooms_for(t.ids[1 - gone])] == [t.rid]  # it can still be saved
            assert t.store.active_room_for(t.ids[1 - gone]) is None


async def test_what_is_sent_says_what_time_it_is_here():
    async with table() as t:
        await t.match()
        for _ in range(2):  # the same dart asked about again: the kept answer goes out with the time it goes out
            await t.say(0, "room.act", baseSeq=0, ev=VISIT, opId="o1", turnEnd=True, nextSeat=1, holdMs=3000)
            await asyncio.sleep(0.02)
        first, again = [m for m in t.socks[0].sent if m["type"] == "room.ev"]
        assert 2900 <= first["holdUntil"] - first["now"] <= 3000, first
        assert again["holdUntil"] == first["holdUntil"] and again["now"] > first["now"]
        assert "now" in t.socks[1].last()


async def test_leaving_in_one_tab_is_told_to_the_other():
    async with table() as t:
        await t.match()
        tab = Sock()
        await t.hub.handle_message(t.ids[0], tab, json.dumps({"type": "room.sub", "roomId": t.rid}))
        await t.hub.leave_room(t.ids[0], t.rid)
        for sock in (tab, t.socks[1]):
            assert (sock.last()["room"]["status"], sock.last()["room"]["leftBy"]) == ("abandoned", t.ids[0])


async def test_a_match_begins_when_it_starts_and_a_typed_visit_keeps_its_time():
    async with table() as t:
        await t.match()
        room = t.room()
        assert room["created"] <= room["started"] <= room["updated"]
        await t.act(0, {**VISIT, "ts": 1798636112996})
        assert t.room()["log"] == [{**VISIT, "ts": 1798636112996}]
        for ev in ({"t": "next"}, {"t": "bust"}, VISIT):
            assert rooms.validate_ev({**ev, "ts": 5}) == {**ev, "ts": 5}
            try:
                rooms.validate_ev({**ev, "ts": 1e30})
                assert False, ev
            except ValueError:
                pass


def test_a_long_match_has_room_for_all_its_darts():
    with tempfile.TemporaryDirectory() as tmp:
        t = Table(tmp)
        room = t.store.create_room(t.ids[0], "x01", {}, [])
        dart = {"t": "dart", "seg": 20, "mult": 1, "x": -100.5, "y": -100.5, "ts": 1798636112996, "src": "voice"}
        assert len(t.store.update_room(room["id"], log=[dart] * 6000)["log"]) == 6000


def main():
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            made = fn()
            if asyncio.iscoroutine(made):
                asyncio.run(made)
    print("online faults tests ok")


if __name__ == "__main__":
    main()
