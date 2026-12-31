# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only

"""The stamp for the app's files (server/version.py). Run: python -m tests.test_version"""
import os
import tempfile
from pathlib import Path

from fastapi.testclient import TestClient

from server import host, version
from server.version import web_stamp, web_version


def main():
    with tempfile.TemporaryDirectory() as tmp:
        web = Path(tmp)
        (web / "games").mkdir()
        (web / "app.js").write_text("one")
        (web / "games" / "x01.js").write_text("two")
        first = web_version(web)
        assert first == web_version(web)  # nothing changed: same stamp

        # a file edited (even to the same length) changes it
        (web / "app.js").write_text("eno")
        os.utime(web / "app.js", ns=(1, 1))
        second = web_version(web)
        assert second != first

        # so does one in a folder, a new file and a removed file
        (web / "games" / "x01.js").write_text("two!")
        third = web_version(web)
        assert third != second
        (web / "new.js").write_text("")
        fourth = web_version(web)
        assert fourth != third
        (web / "new.js").unlink()
        assert web_version(web) == third

        # files the computer leaves lying about don't count
        (web / ".DS_Store").write_text("x")
        assert web_version(web) == third

        # the hosted site's is kept for 5 seconds, then worked out again
        real, clock = version.time, [100.0]
        version.time = type("Clock", (), {"monotonic": staticmethod(lambda: clock[0])})
        try:
            assert web_stamp(web) == third
            (web / "new.js").write_text("")
            clock[0] += 4.9
            assert web_stamp(web) == third
            clock[0] += 0.1
            assert web_stamp(web) == web_version(web) != third
        finally:
            version.time = real

        # so a crowd of apps connecting at once has the files looked at once, not once each
        walks, walk, app = [], version.web_version, host.create(web / "site", {"google_client_id": "client-123", "dev": True})
        version.web_version = lambda folder: walks.append(folder) or walk(folder)
        version._stamps.clear()
        real, version.time = version.time, type("Still", (), {"monotonic": staticmethod(lambda: 100.0)})
        try:
            c = TestClient(app)
            said = c.get("/version.json").json()["version"]
            for _ in range(5):
                with c.websocket_connect("/ws") as ws:
                    assert ws.receive_json()["version"] == said
            assert len(walks) == 1, walks
        finally:
            version.web_version, version.time = walk, real
            version._stamps.clear()
    print("OK")


if __name__ == "__main__":
    main()
