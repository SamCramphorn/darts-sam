# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only

"""Linked replay controls, board ownership and authenticated MP4 export."""
import asyncio
import base64
import json
import tempfile
from pathlib import Path

from fastapi.testclient import TestClient

from server import host
from server.relay import Relay
from tests.test_relay import Sock

AIM = {"type": "replay", "aim": [20, 2]}
STOP = {"type": "replay", "stop": True}
KEY = "abcdef01" * 4
HELLO = json.dumps({"t": "hello", "calibrated": 1, "replay": True})


async def ownership():
    relay, helper, phone, tab = Relay(), Sock(), Sock(), Sock()
    await relay.helper_joined("a", helper)
    await relay.app_joined("a", phone, "version")
    await relay.app_joined("a", tab, "version")
    await relay.app_said("a", phone, '{"type":"claim","token":"phone"}')
    await relay.app_said("a", phone, json.dumps(AIM))
    assert not helper.sent  # earlier helper version
    await relay.helper_said("a", HELLO)
    assert phone.sent[-1]["replay"] and tab.sent[-1]["replay"]
    await relay.app_said("a", tab, json.dumps(AIM))
    assert not helper.sent  # only the scoring tab may start recording
    await relay.app_said("a", phone, json.dumps(AIM))
    assert helper.sent == [{"t": "replay", "command": AIM}]
    missing = {"type": "replay-missing", "key": KEY}
    await relay.helper_said("a", json.dumps({"t": "event", "event": missing}))
    assert phone.sent[-1] == missing and missing not in tab.sent
    await relay.app_said("a", tab, '{"type":"claim","token":"tab","force":true}')
    assert helper.sent[-1]["command"] == STOP and not relay.recording("a")
    await relay.app_said("a", tab, json.dumps(AIM))
    await relay.app_said("a", tab, '{"type":"release","token":"tab"}')
    assert helper.sent[-1]["command"] == STOP and not relay.recording("a")
    await relay.app_said("a", phone, '{"type":"claim","token":"phone"}')
    await relay.app_said("a", phone, json.dumps(AIM))
    relay.app_left("a", phone)
    await asyncio.sleep(0)
    assert helper.sent[-1]["command"] == STOP and not relay.recording("a")
    await relay.app_said("a", tab, '{"type":"claim","token":"tab","force":true}')
    await relay.app_said("a", tab, json.dumps(AIM))
    replacement = Sock()
    await relay.helper_joined("a", replacement)
    assert not relay.recording("a") and not tab.sent[-1].get("replay")
    assert await relay.helper_said("a", HELLO, helper) is None
    assert not tab.sent[-1].get("replay")
    await relay.helper_said("a", HELLO, replacement)
    assert tab.sent[-1]["replay"]
    await relay.helper_left("a", replacement)
    assert not tab.sent[-1].get("replay")


def export():
    with tempfile.TemporaryDirectory() as tmp:
        app = host.create(Path(tmp), {"google_client_id": "client", "dev": True},
                          check_google=lambda token, _: {"sub": token, "name": token})
        relay = app.state.relay
        url = f"/api/replay/{KEY}?portrait=true"
        panels = bytes(4 * 420 * 420 * 4)
        video = b"example mp4"

        class Helper(Sock):
            async def send_text(self, text):
                await super().send_text(text)
                q = self.sent[-1]
                if q["t"] == "req":
                    await relay.helper_said(account, json.dumps({
                        "t": "res", "id": q["id"], "type": "video/mp4", "status": 200,
                        "body": base64.b64encode(video).decode()}))

        helper, phone = Helper(), Sock()
        with TestClient(app) as client:
            assert client.post(url).status_code == 401
            account = client.post("/auth/google", json={"credential": "ann"}).json()["account"]["id"]
            assert client.post(url, content=panels).status_code == 404
            client.portal.call(relay.helper_joined, account, helper)
            client.portal.call(relay.helper_said, account, HELLO)
            client.portal.call(relay.app_said, account, phone, '{"type":"claim","token":"one"}')
            client.portal.call(relay.app_said, account, phone, json.dumps(AIM))
            assert client.post(url, content=b"bad").status_code == 400
            assert client.post("/api/replay/notakey", content=panels).status_code == 404
            response = client.post(url, content=panels)
            assert response.content == video and response.headers["content-type"] == "video/mp4"
            assert response.headers["cache-control"] == "no-store"
            q = helper.sent[-1]
            assert q["method"] == "POST" and q["path"] == url and base64.b64decode(q["body"]) == panels
            client.post("/auth/google", json={"credential": "bob"})
            assert client.post(url, content=panels).status_code == 404
            assert len(helper.sent) == 2


if __name__ == "__main__":
    asyncio.run(ownership())
    export()
    print("OK")
