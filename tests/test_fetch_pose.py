# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only

"""Test tools/fetch_pose.py: what the throw analyser loads is pinned, kept apart
on the device, and has nothing in it that reports to anybody. (The fetching
itself is fetch_pyodide's, tested there.)

  python -m tests.test_fetch_pose
"""
import re

from starlette.applications import Starlette
from starlette.routing import Mount
from starlette.testclient import TestClient

from server import version
from tools import fetch_pose


def main():
    pinned = {name for hashes in fetch_pose.SOURCES.values() for name in hashes}
    assert all(re.fullmatch("[0-9a-f]{64}", h) for hashes in fetch_pose.SOURCES.values() for h in hashes.values())
    web = fetch_pose.ROOT / "web"
    worker = (web / "throw" / "pose-worker.js").read_text(encoding="utf-8")
    asked = set(re.findall(r"FILES \+ '([^']+)'", worker))
    assert asked == pinned, f"the worker loads {asked}, the tool fetches {pinned}"
    # A new version must be a new name, or devices keep the old files.
    assert f"'dartssam-pose-{fetch_pose.VERSION}-{fetch_pose.MODEL}'" in (web / "sw.js").read_text(encoding="utf-8")
    assert int(fetch_pose.VERSION.split(".")[0]) < 1, "from 1.0.0 the library reports its use to Google"
    for file in (web / "vision" / "pose").glob("*"):  # where they have been fetched
        body = file.read_bytes()
        # (type.googleapis.com/... without https:// is only how protobuf names its types)
        found = re.search(rb"https?://[\w.-]*googleapis\.com|x-goog-api-key|sendBeacon", body)
        assert not found, f"{file.name} has {found[0].decode()} in it"
    # Both servers send the worker with a policy that lets it reach nobody but us
    app = Starlette(routes=[Mount("/", version.WebFiles(directory=web))])
    got = TestClient(app).get("/throw/pose-worker.js")
    assert got.status_code == 200 and "default-src 'none'" in got.headers["content-security-policy"]
    assert "connect-src 'self'" in got.headers["content-security-policy"] and "http" not in got.headers["content-security-policy"]
    assert "content-security-policy" not in TestClient(app).get("/throw/pose.js").headers
    print("OK")


if __name__ == "__main__":
    main()
