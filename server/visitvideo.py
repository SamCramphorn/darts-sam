# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only


"""Local visit replays. Camera sampling is independent of dart detection."""
import asyncio
from collections import deque
import subprocess
import tempfile
import time
from pathlib import Path

import cv2
import numpy as np
from fastapi import HTTPException

FPS = 25
LEAD = 6  # keep up to six seconds before each dart, trimming longer pauses
TAIL = 2
PANEL = 420
MAX_JPEG = 96000
encoding = asyncio.Lock()


class Recorder:
    """Owned by the scoring socket. Only the event loop mutates the buffers."""

    def __init__(self, prepare):
        self.prepare = prepare
        self.aim = None
        self.until = 0
        self.frames = deque(maxlen=FPS * LEAD)
        self.parts = []
        self.last = self.highlight = None
        self.tail_until = 0
        self.task = None

    def close(self):
        if self.task:
            self.task.cancel()
        self.aim = None
        self.until = self.tail_until = 0
        self.frames.clear()
        self.parts.clear()
        self.last = self.highlight = None

    def command(self, msg):
        now = time.monotonic()
        if 'aim' in msg:
            aim = msg['aim']
            if aim is None:
                self.aim = None
                self.frames.clear()
                self.parts.clear()
            elif (isinstance(aim, list) and len(aim) == 2
                  and all(type(n) is int for n in aim)
                  and 0 <= aim[0] <= 25 and 0 <= aim[1] <= 3):
                if msg.get('reset'):
                    self.frames.clear()
                    keep = msg.get('keep', 0)
                    if type(keep) is not int or keep not in (1, 2):
                        keep = 0
                    if keep and self.last and msg.get('undo') == self.last[0]:
                        self.parts = self.last[1][:keep]
                    else:
                        del self.parts[keep:]
                    if msg.get('undo'):
                        self.tail_until = 0
                self.aim = tuple(aim)
                self.until = now + 45
                if not self.task or self.task.done():
                    self.task = asyncio.create_task(self.run())
            return
        index = msg.get('index')
        if not self.aim or type(index) is not int or not 0 <= index <= 2:
            return
        del self.parts[index:]
        if index != len(self.parts) or not self.frames or now - self.frames[-1][0] > 1:
            self.parts.clear()
            return
        self.parts.append((now, list(self.frames)))
        self.frames.clear()
        key = msg.get('finish')
        if isinstance(key, str) and 0 < len(key) <= 64:
            self.last = (key, self.parts)
            if msg.get('highlight'):
                self.highlight = self.last
            self.parts = []
            self.tail_until = now + TAIL
            self.tail_aim = self.aim
            self.until = max(self.until, self.tail_until)

    def add(self, now, frame):
        if now < self.tail_until:
            self.last[1][-1][1].append((now, frame))
        elif self.aim:
            self.frames.append((now, frame))

    async def run(self):
        previous = grab = None
        retry = 0
        while True:
            now = time.monotonic()
            aim = self.tail_aim if now < self.tail_until else self.aim
            if aim is None or now > self.until:
                # A suspended tab can miss its heartbeat without closing the
                # socket. Drop the unfinished visit, preserving playable clips.
                self.aim = None
                self.frames.clear()
                self.parts.clear()
                return
            try:
                if aim != previous or now >= retry:
                    previous = aim  # throttle retries even when prepare raises
                    grab = await asyncio.to_thread(self.prepare, *aim)
                    retry = now + (5 if grab else 1)
                    ready = time.monotonic()
                    if ready > self.until or aim != (self.tail_aim if ready < self.tail_until else self.aim):
                        continue  # stopped or switched targets during preparation
                if grab:
                    frame = await asyncio.to_thread(grab)
                    at = time.monotonic()
                    wanted = self.tail_aim if at < self.tail_until else self.aim
                    if aim == wanted and frame is not None and len(frame) <= MAX_JPEG:
                        self.add(at, frame)
            except (ValueError, KeyError, cv2.error, np.linalg.LinAlgError):
                grab = None
                retry = now + 1
            await asyncio.sleep(max(0, now + 1 / FPS - time.monotonic()))

    def find(self, key):
        for clip in (self.last, self.highlight):
            if clip and clip[0] == key:
                return clip[1]
        return None


async def export(recorder, key, panels, portrait, *, linked=False):
    """Local and linked scorers share one encoder slot on the camera computer."""
    if not recorder or not recorder.find(key):
        raise HTTPException(404, "visit unavailable")
    if encoding.locked():
        raise HTTPException(409, "another export in progress")
    async with encoding:
        if recorder.last and recorder.last[0] == key:
            await asyncio.sleep(max(0, recorder.tail_until - time.monotonic()))
        parts = recorder.find(key)
        if not parts or len(panels) != (len(parts) + 1) * PANEL ** 2 * 4:
            raise HTTPException(400, "incomplete visit")
        # Disconnecting can't stop a running ffmpeg process. Keep its slot
        # until the worker exits, even if the helper reconnects immediately.
        worker = asyncio.create_task(asyncio.to_thread(encode, parts, panels, portrait, linked=linked))
        try:
            video = await asyncio.shield(worker)
        except asyncio.CancelledError:
            await asyncio.gather(worker, return_exceptions=True)
            raise
        if linked and len(video) > 11 * 2**20:
            raise HTTPException(413, "video too large")
        return video


def timeline(parts):
    """Resample by elapsed time so a slow camera never speeds up a throw."""
    start = parts[0][1][0][0]
    for i, (hit, frames) in enumerate(parts):
        start = max(start, hit - LEAD)
        end = hit + (TAIL if i == len(parts) - 1 else 0)
        cursor = 0
        for n in range(max(1, round((end - start) * FPS))):
            at = start + n / FPS
            while cursor + 1 < len(frames) and frames[cursor + 1][0] <= at:
                cursor += 1
            yield frames[cursor][1], i + int(at >= hit)
        start = hit


def encode(parts, panels, portrait, *, linked=False):
    import imageio_ffmpeg

    # Panels come from the app's canvas so names and translations use the same fonts.
    rgba = np.frombuffer(panels, np.uint8).reshape(len(parts) + 1, PANEL, PANEL, 4)
    cards = [cv2.resize(cv2.cvtColor(p, cv2.COLOR_RGBA2BGR), (560, 560)) for p in rgba]
    shape = (1280, 720, 3) if portrait else (720, 1280, 3)
    canvas = np.full(shape, (33, 24, 16), np.uint8)
    with tempfile.TemporaryDirectory() as folder:
        output = Path(folder) / 'visit.mp4'
        cmd = [imageio_ffmpeg.get_ffmpeg_exe(), '-loglevel', 'error', '-f', 'rawvideo',
               '-pix_fmt', 'bgr24', '-s', f'{shape[1]}x{shape[0]}', '-r', str(FPS),
               '-i', 'pipe:0', '-an', '-c:v', 'libx264', '-threads', '1', '-preset', 'ultrafast',
               '-crf', '21', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', str(output)]
        if linked:
            # At most 3 x 6 seconds plus a 2 second tail. Keep the base64
            # response inside the hosted helper socket's 16 MiB message limit.
            cmd[-1:-1] = ['-maxrate', '3600k', '-bufsize', '3600k']
        proc = subprocess.Popen(cmd, stdin=subprocess.PIPE,
                                creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
        try:
            for data, index in timeline(parts):
                image = cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_COLOR)
                if image is None:
                    raise RuntimeError('corrupt video frame')
                if image.ndim == 2:
                    image = cv2.cvtColor(image, cv2.COLOR_GRAY2BGR)
                if image.shape != (720, 720, 3):
                    image = cv2.resize(image, (720, 720))
                canvas[:720, :720] = image
                if portrait:
                    canvas[720:, 80:640] = cards[index]
                else:
                    canvas[80:640, 720:] = cards[index]
                proc.stdin.write(canvas)
            proc.stdin.close()
            if proc.wait(timeout=15):
                raise RuntimeError('video encoding failed')
        except BaseException:
            if proc.stdin:
                try:
                    proc.stdin.close()
                except OSError:
                    pass
            try:
                proc.kill()
            except OSError:
                pass
            proc.wait()
            raise
        return output.read_bytes()
