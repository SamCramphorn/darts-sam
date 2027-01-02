# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only

"""Features with a name (server/features.py): off is refused, on works; the released ones are on. Run: python -m tests.test_features"""
import re
import sys
import tempfile
from contextlib import contextmanager
from pathlib import Path

sys.modules["cv2"] = None
sys.modules["numpy"] = None

from fastapi.testclient import TestClient  # noqa: E402

from server import auth, features, host, onlinesafety  # noqa: E402

PEOPLE = {n: {"sub": f"g-{n}", "email": f"{n}@example.com", "name": n.title()} for n in ("ann", "bob", "cat")}
CUPS, LEAGUES = "/api/online-tournaments", "/api/leagues"
LEAGUE = {"name": "Winter", "timeZone": "Europe/London"}
JPEG = b"\xff\xd8\xff" + b"0" * 20


def check(credential, client_id):
    if credential not in PEOPLE:
        raise auth.Rejected("no")
    return PEOPLE[credential]


@contextmanager
def site(**settings):
    """Bob and Cat are players, Ann is an admin."""
    with tempfile.TemporaryDirectory() as tmp:
        app = host.create(Path(tmp), {"google_client_id": "c", "dev": True, "admins": ["ann@example.com"], **settings},
                          check_google=check)
        people = {}
        for n in PEOPLE:
            people[n] = TestClient(app)
            assert people[n].post("/auth/google", json={"credential": n}).status_code == 200
            if version := onlinesafety.rules(app.state.flags.names):
                assert people[n].post("/api/online-rules", json={"version": version}).status_code == 200
        yield app, people["ann"], people["bob"], people["cat"]


def room(who, game="x01", **opts):
    return who.post("/api/rooms", json={"gameId": game, "opts": opts})


def everything_off():
    with site(features=[]) as (app, ann, bob, cat):
        assert bob.get("/api/me").json()["features"] == sorted(features.RELEASED)
        assert room(bob).status_code == 403
        assert bob.get("/api/invites").status_code == 404
        assert bob.post("/api/friends/code/rotate").status_code == 403
        cat_code = cat.get("/api/friends").json()["code"]
        assert bob.post("/api/friends/request", json={"code": cat_code}).status_code == 403
        for path, body in ((CUPS, {"name": "Cup"}), (LEAGUES, LEAGUE)):
            assert bob.get(path).status_code == 403 and bob.post(path, json=body).status_code == 403
            assert bob.post(path + "/join", json={"code": "ABC123"}).status_code == 403
            assert bob.get(path + "/nothing").status_code == 403
        # an admin has it all, and what they make is open to the people they ask in
        assert bob.post("/api/friends/request", json={"code": ann.get("/api/friends").json()["code"]}).status_code == 200
        assert ann.get("/api/invites").status_code == 200
        made = room(ann, first="bull").json()
        assert "Join my" in TestClient(app).get(f"/invite/{made['code']}").text
        assert bob.post("/api/rooms/join", json={"code": made["code"]}).status_code == 200
        assert bob.post("/api/rooms/join", json={"code": made["code"]}).status_code == 200  # back in again
        assert bob.post(f"/api/rooms/{made['id']}/snap?slot=0", content=JPEG).status_code == 403
        for path, key, body in ((CUPS, "tournament", {"name": "Cup"}), (LEAGUES, "league", LEAGUE)):
            one = ann.post(path, json=body).json()[key]
            assert bob.post(path + "/join", json={"code": one["code"]}).status_code == 200
            assert bob.get(f"{path}/{one['id']}").status_code == 200


def one_at_a_time():
    with site(features=["online"]) as (app, ann, bob, cat):
        assert bob.get("/api/me").json()["features"] == sorted({"online"} | features.RELEASED)
        assert room(bob, first="bull").status_code == 403 and room(bob, "zombies").status_code == 403
        made = room(bob, first="random")
        assert made.status_code == 200
        assert cat.post("/api/rooms/join", json={"code": made.json()["code"]}).status_code == 200
        page = TestClient(app).get(f"/invite/{made.json()['code']}").text
        assert "Join my" not in page and f"/#/online/join/{made.json()['code']}" in page  # it still leads to the room
        assert bob.get("/api/invites").status_code == 404
        assert bob.get(CUPS).status_code == 403 and bob.get(LEAGUES).status_code == 403
        # Career and Zombie Siege on the profile card
        me = bob.get("/api/me").json()["account"]["id"]
        with app.state.store.connect() as c:
            c.execute("INSERT OR REPLACE INTO account_profiles (account_id, career_tier, zombie_wave, updated) VALUES (?, 'Pro Tour', 7, 0)", (me,))
        card = bob.get(f"/api/profiles/{me}").json()
        assert card["career_tier"] is None and card["zombie_wave"] is None
    # a room made while online play was on: with it off again, only an admin's can be joined
    with site(features="all") as (app, ann, bob, cat):
        code = room(bob).json()["code"]
        app.state.flags.names = frozenset()
        assert cat.post("/api/rooms/join", json={"code": code}).status_code == 403


def everything_on():
    with site(features="all", dev=True) as (app, ann, bob, cat):
        assert bob.get("/api/me").json()["features"] == sorted(features.NAMES)
        assert room(cat, "zombies").status_code == 200
        made = room(bob, first="bull")
        assert made.status_code == 200 and "Join my" in TestClient(app).get(f"/invite/{made.json()['code']}").text
        assert bob.get("/api/invites").json() == {"invites": []}
        assert bob.post(CUPS, json={"name": "Cup"}).status_code == 200 and bob.post(LEAGUES, json=LEAGUE).status_code == 200
        assert bob.post(f"/api/rooms/{made.json()['id']}/snap?slot=0", content=JPEG).status_code == 409  # (not playing yet)


def the_released():
    # what waits for the owner's word is not among them, nor what is nothing without it
    waiting = {"online", "career", "zombies", "throwAnalyser", "tvLogin", "siegeModels", "featureCounts", "cameraIds", "reactionClips", "gameSettingsFirst", *features.NEEDS_ONLINE, *features.NEEDS, *features.NEEDS["matchmaking"][0]}
    assert features.RELEASED == features.NAMES.keys() - waiting
    # the app goes by the same list until it is told
    app = (Path(features.__file__).parent.parent / "web" / "account.js").read_text(encoding="utf-8")
    assert set(re.findall(r"'(\w+)'", re.search(r"export const RELEASED = \[([^\]]*)\]", app)[1])) == features.RELEASED


def the_settings():
    released = features.RELEASED
    assert features.parse(None) == features.parse("") == features.parse([]) == released
    assert features.parse("career, zombies") == {"career", "zombies"} | released
    assert features.parse(["inviteBell", "career"]) == {"career"} | released  # a part of online play is nothing without it
    assert "onlineRules" in features.parse("all")
    # a released one can be named, as a host.json from before may do, and any can be turned off
    assert features.parse(["pullOut"]) == released
    assert features.parse("-pullOut, career") == {"career"} | released - {"pullOut"}
    assert features.parse(["all", "-career"]) == features.NAMES.keys() - {"career"}
    for bad in ("online, onlineRules", "onlin", ["career", "x"], 1, {"online": True}, [1], "-nonsense", "-all", ["all", "-playerBlock"]):
        try:
            features.parse(bad)
        except ValueError:
            continue
        raise AssertionError(bad)
    with site() as (app, ann, bob, cat):  # "dev" and nothing said: nothing refused, and the app is told of the released ones
        assert bob.get("/api/me").json()["features"] == sorted(released) and room(bob, first="bull").status_code == 200
    with tempfile.TemporaryDirectory() as tmp:  # a real site that says nothing has them off
        flags = host.create(Path(tmp), {"google_client_id": "c"}).state.flags
        assert not flags.on("online") and flags.on("dataExport")


def main():
    the_released()
    the_settings()
    everything_off()
    one_at_a_time()
    everything_on()
    print("OK")


if __name__ == "__main__":
    main()
