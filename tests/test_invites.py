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
            "gameId": "x01", "opts": {"start": 301, "legs": 3, "sets": "<private>"},
            "displayName": "Hidden Name", "inputMode": "multi-cam",
        }).json()
        code = result["code"]
        url = f"/invite/{code}"
        card = crawler.get(url)
        assert card.status_code == 200 and card.headers["cache-control"] == "no-store"
        assert 'property="og:title" content="Join my 301 match' in card.text
        assert 'property="og:description" content="First to 3 legs · Manual"' in card.text
        assert 'https://darts.example/shots/share.jpg' in card.text
        assert f'location.replace("/#/online/join/{code}")' in card.text
        for secret in ("Hidden Name", "ann@example.com", "private", result["room"]["hostId"]):
            assert secret not in card.text
        assert player.post(f"/api/rooms/{result['id']}/leave").is_success
        for path in (url, "/invite/%3Cfoo%3E"):
            generic = crawler.get(path).text
            assert 'property="og:title" content="Darts S.A.M"' in generic
            assert "301" not in generic and "<foo>" not in generic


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
    test_every_game_is_named()
