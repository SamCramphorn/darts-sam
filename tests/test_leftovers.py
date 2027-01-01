# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only

"""A dart put right in an online X01 match, for which an earlier dart of the visit now ends it: what was entered after
that was never thrown, and must not count for the next player (server/rooms.py, _cut_short). As the app says it, and
with what both apps have in the end by their own code. Run: python -m tests.test_leftovers
"""
import asyncio
import json
import shutil
import subprocess
import tempfile
from pathlib import Path

from server import x01
from tests.test_onlineform import a_site, begun, dart, typed

NEXT, MISS, ITSELF = {"t": "next"}, dart(0, 0), "it is a bust itself now"
CASES = {  # with 40 to go: (what was entered, which of it is put right, to what, how much of it stays, whether that wins the leg)
    "the second is a bust now": ([dart(1), dart(20), dart(5)], 0, dart(20), 2, False),
    "the second wins the leg now": ([dart(1), dart(10, 2), MISS], 0, dart(20), 2, True),
    "ended early, and a bust now": ([dart(1), dart(5), NEXT], 1, dart(20, 3), 2, False),
    "ended early, and won now": ([dart(20), dart(5), NEXT], 1, dart(10, 2), 2, True),
    "it goes on as before": ([dart(1), dart(5), dart(20)], 0, dart(3), 3, False),
    ITSELF: ([dart(1), dart(5), dart(20)], 1, dart(20, 3), 2, False),
}


async def put_right(app, ids, case, seat, kind, asked, legs, older):
    """One of the CASES by the player in `seat`: at once while the visit is looked over, or (asked) with the other's yes
    after it. Then the next player throws a dart. older: from an app that doesn't know "cut" yet.
    The room in the end, and what each app was told."""
    entered, index, ev, stays, wins = case
    room_id, send = await begun(app, *ids, kind, legs=legs)
    (me, other), room = (ids[seat], ids[1 - seat]), lambda: app.state.store.room(room_id)
    before = [typed(n) for n in ([180, 60, 180, 60, 101, 60] if seat == 0 else [60, 180, 60, 180, 60, 101, 60])]
    app.state.store.update_room(room_id, log=before, seq=len(before), turn_seat=seat)
    for who in ids:
        await send("room.sub", who)
    for n, one in enumerate(entered, 1):
        await send("room.act", me, ev=one, **({} if asked or n < len(entered) else {"holdMs": 5000}))
    index += len(before)
    log = room()["log"]
    assert log == before + entered
    # as onlineGameAct in web/screens/game.js has it: it cuts only after the dart that is put right, and reckons with the rest
    visits = lambda log: len(x01.replay(room()["opts"], log)["visits"])  # noqa: E731
    cut = not older and visits([*log[:index], ev]) > visits(log[:index]) and any(e["t"] == "dart" for e in log[index + 1:])
    now = x01.replay(room()["opts"], [*log[:index], ev, *([] if cut else log[index + 1:])])
    said = {"index": index, "ev": ev, "cut": cut, "nextSeat": now["current"], "finished": now["winner"] is not None, "winnerSeat": now["winner"]}
    if asked:
        await send("room.correct.req", me, reqId="r", **said)
        await send("room.correct.res", other, reqId="r", accept=True)
    else:
        await send("room.edit", me, **said, turnEnd=True, holdMs=5000)
        await send("room.handoff", me)
    after = [*before, *entered[:index - len(before)], ev, *entered[index - len(before) + 1:stays]]
    assert room()["log"] == after, (case, seat, kind, asked, room()["log"][len(before):])
    over = wins and legs == 1
    assert room()["status"] == ("confirming" if over else "playing") and room()["winnerSeat"] == (seat if over else None)
    if not over:  # whoever is next has the visit to themselves: the other player, or after a leg whoever begins the second
        turn = 1 if wins else 1 - seat
        assert room()["turnSeat"] == turn, (case, seat, kind, asked)
        await send("room.act", ids[turn], ev=dart(7))
        assert room()["log"] == [*after, dart(7)]
        now = x01.replay(room()["opts"], room()["log"])["open"]
        assert (now["seat"], now["darts"]) == (turn, [dart(7)])
    ended, got = room(), [list(send.got(who)) for who in ids]
    app.state.store.update_room(room_id, status="finished")  # (nobody can enter the next one from a match under way)
    return {"room": ended, "got": got}


def test_what_was_never_thrown_goes():
    done = []

    async def run(app, ids, kinds):
        for name, case in CASES.items():
            for seat in (0, 1):
                for kind in kinds:
                    for asked in (False, True):
                        # (won: once more where that is the match; and cut by the app: once more by one that doesn't ask for it)
                        for legs, older in [(2, False), *([(1, False)] if case[4] else [(2, True)] if name == ITSELF else [])]:
                            done.append({"name": f"{name}: seat {seat}, {kind or 'a friend'}, {'asked' if asked else 'at once'}, {legs}, {older}",
                                         **await put_right(app, ids, case, seat, kind, asked, legs, older)})
        await app.state.rooms.close()
    # a bug fix, so it is there with the online averages off as well
    for settings, kinds in (({}, ("random", None)), ({"features": "online, playerReports"}, (None,))):
        with tempfile.TemporaryDirectory() as tmp:
            app, _, (a, b, _) = a_site(tmp, **settings)
            app.state.store.hold()  # (as the site does; it is faster)
            asyncio.run(run(app, (a, b), kinds))
            app.state.store.release()
    assert len(done) == 108 and not any("by" in ev for d in done for ev in d["room"]["log"])  # nobody entered anything of the other's

    if not shutil.which("node"):
        return print("no Node here: what the apps have in the end was not looked at")
    script = """
        import { createOnlineClient, roomToMatch } from './web/online.js';
        import { compute } from './web/engine.js';
        let text = ''; for await (const part of process.stdin) text += part;
        console.log(JSON.stringify(JSON.parse(text).map(({ got }) => got.map(messages => {
          const client = createOnlineClient({ api: async () => ({}), wsSend: () => true, getAccountId: () => 'me' });
          for (const m of messages) client.onWsMessage(m);
          const s = compute(roomToMatch(client.room));
          return { log: client.room.log, turnSeat: client.room.turnSeat, status: client.room.status, current: s.current, left: s.score, legs: s.legs, winner: s.winner };
        }))));"""
    root = Path(__file__).resolve().parent.parent
    node = subprocess.run(["node", "--input-type=module", "-e", script], input=json.dumps(done), text=True, capture_output=True, cwd=root)
    assert node.returncode == 0, node.stderr
    for d, apps in zip(done, json.loads(node.stdout), strict=True):
        room = d["room"]
        s = x01.replay(room["opts"], room["log"])
        for app in apps:  # hers and his: the site's log to the letter, and the same score and turn by it
            assert app == {**{k: room[k] for k in ("log", "turnSeat", "status")}, "current": s["current"], "left": s["left"], "legs": s["legs"], "winner": s["winner"]}, d["name"]
            assert room["status"] == "confirming" or app["current"] == app["turnSeat"], d["name"]


def test_other_games_are_left_alone():
    """They have rules of their own: here the second dart would be a bust in X01."""
    async def run():
        with tempfile.TemporaryDirectory() as tmp:
            app, _, (a, b, _) = a_site(tmp)
            room_id, send = await begun(app, a, b, None, "cricket", start=40)
            for n, ev in enumerate([dart(1), dart(20), dart(5)], 1):
                await send("room.act", a, ev=ev, turnEnd=n == 3, nextSeat=n // 3, finished=False, holdMs=5000)
            await send("room.edit", a, index=0, ev=dart(20), turnEnd=True, nextSeat=1, holdMs=5000)
            assert app.state.store.room(room_id)["log"] == [dart(20), dart(20), dart(5)]
            await app.state.rooms.close()
    asyncio.run(run())


if __name__ == "__main__":
    test_what_was_never_thrown_goes()
    test_other_games_are_left_alone()
    print("leftovers: ok")
