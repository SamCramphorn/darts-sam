# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only

"""One board owner: routing, take-over and the grace, at home and hosted. Run: python -m tests.test_boardowner"""
import asyncio
import json

from server import app, boardowner
from server.boardowner import GRACE, BoardOwner
from server.relay import Relay


class Clock:
    t = 100.0

    def __call__(self):
        return self.t


class WS:
    def __init__(self):
        self.sent = []

    async def send_json(self, m):
        self.sent.append(m)

    async def send_text(self, text):
        self.sent.append(json.loads(text))


def kinds(ws):
    return [m.get("type") for m in ws.sent]


def test_rule():
    clock = Clock()
    o = BoardOwner(clock)
    a, b = WS(), WS()
    assert o.targets([a, b]) == [a, b]  # no owner: everyone
    assert o.claim(a, "A") == [(a, {"type": "board", "owner": True})]
    assert o.targets([a, b]) == [a]
    assert o.claim(b, "B") == [(b, {"type": "board", "owner": False, "busy": True})]
    assert o.targets([a, b]) == [a]
    a2 = WS()
    assert o.claim(a2, "A") == [(a2, {"type": "board", "owner": True})]  # same token, a second socket
    assert set(o.targets([a, a2, b])) == {a, a2}
    told = o.claim(b, "B", force=True)  # take over
    assert (a, {"type": "board", "owner": False, "taken": True}) in told and (a2, {"type": "board", "owner": False, "taken": True}) in told
    assert told[-1] == (b, {"type": "board", "owner": True})
    assert o.targets([a, a2, b]) == [b]
    o.release("A")  # not the owner's: nothing
    assert o.targets([a, b]) == [b]
    o.release("B")
    assert o.targets([a, b]) == [a, b]


def test_grace():
    clock = Clock()
    o = BoardOwner(clock)
    a, b, a_again = WS(), WS(), WS()
    o.claim(a, "A")
    o.left(a)
    clock.t += GRACE - 1
    assert o.targets([b]) == []  # still the owner's
    assert o.claim(b, "B")[0][1].get("busy")
    assert o.claim(a_again, "A")[0][1]["owner"]  # the same token comes back in time
    assert o.targets([a_again, b]) == [a_again]
    o.left(a_again)
    clock.t += GRACE
    assert o.targets([b]) == [b]  # freed
    assert o.claim(b, "B")[0][1]["owner"]
    assert boardowner.GRACE == 10.0


def test_home():
    async def go():
        a, b = WS(), WS()
        app.clients.update({a, b})
        app.board_owner = BoardOwner()
        for sock, msg in app.board_owner.claim(a, "A"):
            await sock.send_json(msg)
        await app.broadcast_local({"type": "dart", "seg": 20})
        await app.broadcast_local({"type": "takeout"})
        await app.broadcast_local({"type": "camera_health"})
        assert kinds(a) == ["board", "dart", "takeout", "camera_health"]
        assert kinds(b) == ["camera_health"]
        app.clients.clear()
        app.board_owner = BoardOwner()
    asyncio.run(go())


def test_relay():
    async def go():
        r = Relay()
        a, b, c = WS(), WS(), WS()
        for s in (a, b):
            await r.app_joined("acc", s, "v")
        await r.app_joined("other", c, "v")
        for s in (a, b, c):
            s.sent.clear()
        ev = json.dumps({"t": "event", "event": {"type": "dart", "seg": 5}})
        await r.helper_said("acc", ev)
        assert kinds(a) == ["dart"] and kinds(b) == ["dart"]  # no owner: all of the account
        a.sent.clear(); b.sent.clear()
        assert await r.app_said("acc", a, json.dumps({"type": "claim", "token": "A", "force": False}))
        assert await r.app_said("acc", b, json.dumps({"type": "claim", "token": "B", "force": False}))
        assert a.sent == [{"type": "board", "owner": True}] and b.sent == [{"type": "board", "owner": False, "busy": True}]
        a.sent.clear(); b.sent.clear()
        await r.helper_said("acc", ev)
        await r.helper_said("acc", json.dumps({"t": "event", "event": {"type": "takeout"}}))
        assert kinds(a) == ["dart", "takeout"] and b.sent == [] and c.sent == []
        a.sent.clear()
        await r.app_said("acc", b, json.dumps({"type": "claim", "token": "B", "force": True}))
        assert a.sent == [{"type": "board", "owner": False, "taken": True}]
        b.sent.clear()
        await r.helper_said("acc", ev)
        assert kinds(b) == ["dart"] and a.sent == [{"type": "board", "owner": False, "taken": True}]
        r.app_left("acc", b)
        a.sent.clear()
        await r.helper_said("acc", ev)
        assert a.sent == []  # b's grace holds the board
        r._owners["acc"].clock = lambda: 1e12  # the grace is over
        await r.helper_said("acc", ev)
        assert kinds(a) == ["dart"]
        assert not await r.app_said("acc", a, "ping") and not await r.app_said("acc", a, '{"type":"x"}')
    asyncio.run(go())


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
            print("ok", name)
