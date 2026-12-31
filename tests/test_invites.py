# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SamCramphorn/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only

import re
import tempfile
from pathlib import Path

from fastapi.testclient import TestClient

from server import host, seo
from tests.test_online import check


def test_invite_preview():
    with tempfile.TemporaryDirectory() as tmp:
        app = host.create(Path(tmp), {"google_client_id": "client-123", "dev": True,
                                      "site": "https://darts.example"}, check_google=check)
        player, crawler = TestClient(app), TestClient(app)
        player.post("/auth/google", json={"credential": "tok-ann"})
        result = player.post("/api/rooms", json={
            "gameId": "x01", "opts": {"start": 301, "legs": 3, "sets": "private"},  # one plain word: the site refuses markup in room options
            "displayName": "Hidden Name", "inputMode": "multi-cam",
        }).json()
        code = result["code"]
        url = f"/invite/{code}"
        card = crawler.get(url)
        assert 'name="twitter:card" content="summary_large_image"' in card.text  # the large picture in Discord
        assert card.status_code == 200 and card.headers["cache-control"] == "no-store"
        assert 'property="og:title" content="Join my 301 match' in card.text
        assert 'property="og:description" content="First to 3 legs · Manual"' in card.text
        assert 'https://darts.example/shots/share.jpg' in card.text
        assert f'location.replace("/#/online/join/{code}")' in card.text
        for secret in ("Hidden Name", "ann@example.com", "private", result["room"]["hostId"]):
            assert secret not in card.text
        assert player.post(f"/api/rooms/{result['id']}/leave").is_success
        for path in (url, "/invite/ZZZZZZ", "/invite/%3Cfoo%3E"):
            generic = crawler.get(path).text
            assert 'property="og:title" content="Darts S.A.M"' in generic
            assert "301" not in generic and "<foo>" not in generic


def test_invited():
    """What an invite's page is told before anyone signs in: the game and whether it is open, never a name."""
    with tempfile.TemporaryDirectory() as tmp:
        app = host.create(Path(tmp), {"google_client_id": "client-123", "dev": True}, check_google=check)
        ann, bob, anyone = TestClient(app), TestClient(app), TestClient(app)
        ann.post("/auth/google", json={"credential": "tok-ann"})
        bob.post("/auth/google", json={"credential": "tok-bob"})
        room = ann.post("/api/rooms", json={"gameId": "x01", "opts": {"start": 301, "legs": 3, "sets": "private"},
                                            "displayName": "Hidden Name"}).json()
        url = f"/api/invited/room/{room['code']}"
        assert anyone.get(url).json() == {"open": True, "game": "x01", "opts": {"start": 301, "legs": 3}}
        cup = ann.post("/api/online-tournaments", json={"name": "Hidden Cup", "maxPlayers": 4}).json()["tournament"]
        seen = anyone.get(f"/api/invited/cup/{cup['code']}")
        assert seen.json() == {"open": True, "game": "x01", "opts": {"start": 501, "out": "double", "legs": 2},
                               "players": 1, "maxPlayers": 4, "startsAt": None}, seen.text
        assert ann.post(f"/api/rooms/{room['id']}/leave").is_success
        for path in (url, "/api/invited/room/ZZZZZZ", "/api/invited/cup/ZZZZZZ", "/api/invited/room/%3Cfoo%3E"):
            assert anyone.get(path).json() == {"open": False}, path
        assert anyone.get("/api/invited/other/ZZZZZZ").status_code == 404
        assert [anyone.get(url).status_code for _ in range(30)][-1] == 429


def test_every_game_is_named():
    """An invite says which game it is for: every game in web/games has its name in seo.py."""
    games = Path(__file__).resolve().parent.parent / "web" / "games"
    ids = {m[1] for f in games.glob("*.js") for m in re.finditer(r"^  id: '([^']+)'", f.read_text("utf-8"), re.M)}
    assert {"x01", "snooker", "football-soccer", "petanque"} <= ids
    for game in sorted(ids):
        page = seo.invite_page("https://darts.example", "ABC123", {"status": "lobby", "gameId": game, "opts": {}, "seats": []})
        assert "Online darts" not in page.body.decode(), f"{game} has no name in server/seo.py"


if __name__ == "__main__":
    test_invite_preview()
    test_invited()
    test_every_game_is_named()
