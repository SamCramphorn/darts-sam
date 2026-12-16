# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only


"""Run with python -m tests.test_visitvideo."""
import asyncio
import tempfile
import time
from pathlib import Path

import cv2
import numpy as np

from server import visitvideo as video


async def exercise():
    recorder = video.Recorder(lambda *_: None)
    for i in range(3):
        recorder.command({'aim': [20, 3]})
        for n in range(video.FPS * 8):
            recorder.add(time.monotonic(), b'frame')
        assert len(recorder.frames) == video.FPS * video.LEAD
        recorder.command({'index': i, **({'finish': 'a', 'highlight': True} if i == 2 else {})})
    recorder.add(time.monotonic(), b'tail')
    assert len(recorder.find('a')) == 3
    assert recorder.find('a')[-1][1][-1][1] == b'tail'
    recorder.tail_until = 0
    recorder.add(time.monotonic(), b'new')
    recorder.command({'index': 0, 'finish': 'b'})
    assert recorder.find('a') and recorder.find('b')
    recorder.close()
    assert not recorder.find('a') and not recorder.find('b')


def test_buffer():
    asyncio.run(exercise())


def test_encode():
    colours = [40, 100, 180]
    frames = [cv2.imencode('.jpg', np.full((720, 720, 3), x, np.uint8))[1].tobytes() for x in colours]
    parts = [(20 + i, [(19 + i, data)]) for i, data in enumerate(frames)]
    panels = np.zeros((4, video.PANEL, video.PANEL, 4), np.uint8)
    for i in range(4):
        panels[i, :, :, :3] = 60 * i
    with tempfile.TemporaryDirectory() as directory:
        path = Path(directory) / 'replay.mp4'
        for portrait in (False, True):
            path.write_bytes(video.encode(parts, panels.tobytes(), portrait))
            reader = cv2.VideoCapture(str(path))
            try:
                assert reader.get(cv2.CAP_PROP_FPS) == video.FPS
                for n in range(5 * video.FPS):
                    ok, image = reader.read()
                    assert ok and image.shape[:2] == ((1280, 720) if portrait else (720, 1280))
                    assert abs(image[350, 350].mean() - colours[min(n // video.FPS, 2)]) < 6
                    score = image[960, 350] if portrait else image[350, 960]
                    assert abs(score.mean() - min(n // video.FPS, 3) * 60) < 6
                assert not reader.read()[0]
            finally:
                reader.release()


if __name__ == '__main__':
    test_buffer()
    test_encode()
    print('visit video: ok')
