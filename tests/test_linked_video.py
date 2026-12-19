# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only

"""A phone, hosted site and paired camera computer over real connections."""
import asyncio
import json
import tempfile
from pathlib import Path

import cv2
import httpx2 as httpx
import numpy as np
import websockets

from server import link, visitvideo
from tests.test_link import free_port, start_host, until


async def run(folder):
    port = free_port()
    base = f"http://127.0.0.1:{port}"
    _, stop = start_host(folder, port)
    try:
        with httpx.Client(base_url=base, timeout=20) as phone:
            phone.post("/auth/google", json={"credential": "x"}).raise_for_status()
            pair = phone.post("/api/pair/start").json()
            phone.post("/api/pair/claim", json={"code": pair["code"]}).raise_for_status()
            token = phone.post("/api/pair/collect", json={k: pair[k] for k in ("code", "secret")}).json()["token"]
            jpeg = cv2.imencode(".jpg", np.full((720, 720, 3), 170, np.uint8))[1].tobytes()
            frames = []

            def grab():
                frames.append(1)
                return jpeg

            helper = link.Link(base, token, None, lambda: {"calibrated": 2, "cameras": 2, "replay": True},
                               replay_camera=lambda *_: grab)
            task = asyncio.create_task(helper.run())
            try:
                await until(lambda: phone.get("/api/me").json()["helper"]["cameras"] == 2)
                cookie = f"ds_session={phone.cookies['ds_session']}"
                async with websockets.connect(f"ws://127.0.0.1:{port}/ws", additional_headers={"Cookie": cookie}) as ws:
                    assert json.loads(await ws.recv())["replay"]
                    await ws.send(json.dumps({"type": "claim", "token": "phone"}))
                    assert json.loads(await ws.recv())["owner"]
                    await ws.send(json.dumps({"type": "replay", "aim": [20, 3], "reset": True}))
                    key = "ab" * 16
                    for index in range(3):
                        target = len(frames) + 4
                        await until(lambda: len(frames) >= target)
                        msg = {"type": "replay", "index": index}
                        if index == 2:
                            msg["finish"] = key
                        await ws.send(json.dumps(msg))
                    # Wait for the final command to reach the site before the independent HTTP request.
                    await ws.send(json.dumps({"type": "claim", "token": "phone"}))
                    assert json.loads(await ws.recv())["owner"]
                    panels = bytes(4 * visitvideo.PANEL ** 2 * 4)
                    response = await asyncio.to_thread(phone.post, f"/api/replay/{key}?portrait=true", content=panels)
                    assert response.status_code == 200, response.content[:200]
                    assert response.headers["content-type"] == "video/mp4"
                    path = folder / "visit.mp4"
                    path.write_bytes(response.content)
                    reader = cv2.VideoCapture(str(path))
                    try:
                        ok, frame = reader.read()
                        assert ok and frame.shape == (1280, 720, 3)
                        assert abs(frame[360, 360].mean() - 170) < 6
                    finally:
                        reader.release()
            finally:
                helper.stop()
                await asyncio.wait_for(task, 5)
    finally:
        stop()


def test_linked_video():
    with tempfile.TemporaryDirectory() as tmp:
        asyncio.run(asyncio.wait_for(run(Path(tmp)), 40))


if __name__ == "__main__":
    test_linked_video()
