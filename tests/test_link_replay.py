# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only

"""The paired computer's replay buffer and export boundary."""
import asyncio
import base64
import json
import time
from unittest.mock import Mock, patch

from server import link, visitvideo


class Socket:
    async def send(self, data):
        if json.loads(data)["t"] != "hello":
            self.reply = json.loads(data)


async def exercise():
    ws = Socket()
    answer = Mock()
    match_state = Mock()
    helper = link.Link("https://example.org", "token", answer, dict, replay_camera=lambda *_: None, board_match=match_state)
    await helper._serve(ws, json.dumps({"t": "board_match", "id": "game", "finished": True}))
    match_state.assert_called_once_with("game", True)
    key = "ab" * 16
    path = f"/api/replay/{key}?portrait=true"
    panels = bytes(2 * visitvideo.PANEL ** 2 * 4)

    async def command(**values):
        await helper._serve(ws, json.dumps({"t": "replay", "command": {"type": "replay", **values}}))

    async def request(url=path, method="POST", body=b""):
        await helper._serve(ws, json.dumps({"t": "req", "method": method, "path": url, "id": 7,
                                            "body": base64.b64encode(body).decode()}))
        return ws.reply["status"]

    await command(aim=[20, 3])
    await command(index=0, finish=key)
    assert ws.reply == {"t": "event", "event": {"type": "replay-missing", "key": key}}
    recorder = helper._recorder
    recorder.add(time.monotonic(), b"frame")
    await command(index=0, finish=key)
    recorder.tail_until = 0
    assert await request(method="GET") == 404
    assert await request(path + "&extra=1") == 404
    assert await request(path.replace(key, "../status")) == 404
    assert await request() == 400
    async with visitvideo.encoding:
        assert await request(body=panels) == 409
    with patch.object(visitvideo, "encode", return_value=b"movie") as encode:
        assert await request(body=panels) == 200
        encode.assert_called_once_with(recorder.find(key), panels, True, linked=True)
        assert ws.reply["type"] == "video/mp4" and base64.b64decode(ws.reply["body"]) == b"movie"
        encode.return_value = bytes(11 * 2**20 + 1)
        assert await request(body=panels) == 413
        encode.side_effect = RuntimeError("encoder failed")
        assert await request(body=panels) == 502
    await command(stop=True)
    assert not recorder.find(key) and helper._recorder is None
    assert await request() == 404
    answer.assert_not_called()


def test_link_replay():
    asyncio.run(exercise())


if __name__ == "__main__":
    test_link_replay()
    print("linked replay: ok")
