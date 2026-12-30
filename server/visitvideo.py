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

from . import paths

FPS = 25
LEAD = 6  # keep up to six seconds before each dart, trimming longer pauses
TAIL = 2
PANEL = 420
MAX_JPEG = 96000
encoding = asyncio.Lock()


class Recorder:
    """Owned by the scoring socket. Only the event loop mutates the buffers."""

    def __init__(self, prepare, focus=None, last_dart=None):
        self.prepare = prepare
        self.focus = focus
        self.last_dart = last_dart
        self.aim = None
        self.until = 0
        self.frames = deque(maxlen=FPS * LEAD)
        self.parts = []
        self.part_scores = []
        self.part_hits = []
        self.last = self.highlight = None
        self.meta = {}
        self.tail_until = 0
        self.tail_cam = None
        self.task = None

    def close(self):
        if self.task:
            self.task.cancel()
        self.aim = None
        self.until = self.tail_until = 0
        self.tail_cam = None
        self.frames.clear()
        self.parts.clear()
        self.part_scores.clear()
        self.part_hits.clear()
        self.last = self.highlight = None
        self.meta.clear()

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
                        del self.part_scores[keep:]
                        del self.part_hits[keep:]
                    else:
                        del self.parts[keep:]
                        del self.part_scores[keep:]
                        del self.part_hits[keep:]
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
        del self.part_scores[index:]
        del self.part_hits[index:]
        if index != len(self.parts) or not self.frames or now - self.frames[-1][0] > 1:
            self.parts.clear()
            self.part_scores.clear()
            self.part_hits.clear()
            return
        hit = msg.get('hit')
        xy = msg.get('xy')
        if not (isinstance(xy, list) and len(xy) == 2 and all(isinstance(v, (int, float)) for v in xy)):
            xy = None
        if not (isinstance(hit, list) and len(hit) == 2
                and all(type(n) is int for n in hit)
                and 0 <= hit[0] <= 25 and 0 <= hit[1] <= 3):
            hit = None
        # Fallback to the server's most recent camera dart (so hosted/cached clients
        # that don't send hit/xy/total still focus on the actual dart & call the score).
        if (hit is None or xy is None) and self.last_dart:
            ld = self.last_dart()
            if isinstance(ld, dict) and now - ld.get('at', 0) <= 5.0:
                if hit is None and isinstance(ld.get('seg'), int) and isinstance(ld.get('mult'), int):
                    hit = [ld['seg'], ld['mult']]
                if xy is None and isinstance(ld.get('x'), (int, float)) and isinstance(ld.get('y'), (int, float)):
                    xy = [float(ld['x']), float(ld['y'])]
        if hit is not None:
            self.part_scores.append(hit[0] * hit[1])
            self.part_hits.append((hit[0], hit[1]))
        else:
            self.part_hits.append(None)
        tail_cam = None
        if self.focus and isinstance(self.frames[-1][1], dict):
            resolved = None
            if hit is not None:
                try:
                    resolved = self.focus(hit[0], hit[1], xy)
                except (ValueError, KeyError, cv2.error, np.linalg.LinAlgError):
                    resolved = None
            if resolved is None:
                try:
                    resolved = self.focus(self.aim[0], self.aim[1], None)
                except (ValueError, KeyError, cv2.error, np.linalg.LinAlgError):
                    resolved = None
            if resolved is None:
                self.parts.clear()
                self.part_scores.clear()
                self.part_hits.clear()
                self.frames.clear()
                return
            cam_id, coords = resolved
            cam_frames = [(t, f[cam_id]) for t, f in self.frames if isinstance(f, dict) and cam_id in f]
            if not cam_frames:
                self.parts.clear()
                self.part_scores.clear()
                self.part_hits.clear()
                self.frames.clear()
                return
            self.parts.append((now, cam_frames, coords))
            tail_cam = cam_id
        else:
            self.parts.append((now, list(self.frames)))
        self.frames.clear()
        key = msg.get('finish')
        if isinstance(key, str) and 0 < len(key) <= 64:
            self.last = (key, self.parts)
            if msg.get('highlight'):
                self.highlight = self.last
            total = msg.get('total')
            if not (type(total) is int and 0 <= total <= 180) and len(self.part_scores) == len(self.parts):
                total = min(180, sum(self.part_scores))
            if type(total) is int and 0 <= total <= 180:
                self.meta[key] = {
                    'total': total,
                    'bust': bool(msg.get('bust')),
                    'checkout': bool(msg.get('checkout')),
                    'hits': list(self.part_hits),
                }
            keep_keys = {c[0] for c in (self.last, self.highlight) if c}
            self.meta = {k: v for k, v in self.meta.items() if k in keep_keys}
            self.parts = []
            self.part_scores = []
            self.part_hits = []
            self.tail_until = now + TAIL
            self.tail_aim = self.aim
            self.tail_cam = tail_cam
            self.until = max(self.until, self.tail_until)

    def add(self, now, frame):
        if now < self.tail_until:
            if isinstance(frame, dict):
                if self.tail_cam is not None and self.tail_cam in frame:
                    self.last[1][-1][1].append((now, frame[self.tail_cam]))
            else:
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
                    ok_frame = isinstance(frame, dict) and bool(frame) or (
                        isinstance(frame, (bytes, bytearray)) and len(frame) <= MAX_JPEG
                    )
                    if aim == wanted and ok_frame:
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
        meta = recorder.meta.get(key)
        kwargs = {'linked': linked, **({'meta': meta} if meta else {})}
        worker = asyncio.create_task(asyncio.to_thread(encode, parts, panels, portrait, **kwargs))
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
    for i, part in enumerate(parts):
        hit, frames = part[0], part[1]
        coords = part[2] if len(part) > 2 else None
        start = max(start, hit - LEAD)
        end = hit + (TAIL if i == len(parts) - 1 else 0)
        cursor = 0
        for n in range(max(1, round((end - start) * FPS))):
            at = start + n / FPS
            while cursor + 1 < len(frames) and frames[cursor + 1][0] <= at:
                cursor += 1
            yield frames[cursor][1], i + int(at >= hit), coords
        start = hit


def _audio_cues(parts, meta):
    """Return list of (delay_ms, audio_path) for dart thuds, per-dart bed calls, and the visit total."""
    if not meta:
        return [], 0.0
    audio_dir = paths.BUNDLE / 'web' / 'audio'
    caller_dir = audio_dir / 'caller' / 'british'
    hits = meta.get('hits') or []
    cues = []
    start = parts[0][1][0][0]
    elapsed_frames = 0
    last_hit_ms = 0
    last_had_bed = False
    total_frames = 0
    for i, part in enumerate(parts):
        hit = part[0]
        start = max(start, hit - LEAD)
        hit_ms = round((elapsed_frames + max(0.0, hit - start) * FPS) * 1000 / FPS)
        last_hit_ms = hit_ms
        thud = audio_dir / f'dart-{(i % 3) + 1}.mp3'
        if thud.is_file():
            cues.append((hit_ms, thud))
        bed_hit = hits[i] if i < len(hits) else None
        last_had_bed = False
        if bed_hit is not None:
            seg, mult = bed_hit
            bed_clip = caller_dir / f'bed-{seg}-{mult}.mp3'
            if bed_clip.is_file():
                cues.append((hit_ms + 50, bed_clip))
                last_had_bed = True
        end = hit + (TAIL if i == len(parts) - 1 else 0)
        elapsed_frames += max(1, round((end - start) * FPS))
        total_frames = elapsed_frames
        start = hit

    if meta.get('bust'):
        call = caller_dir / 'phrase-bust.mp3'
    elif meta.get('checkout'):
        call = caller_dir / 'phrase-gameshot.mp3'
        if not call.is_file():
            call = caller_dir / f"score-{meta['total']}.mp3"
    else:
        call = caller_dir / f"score-{meta['total']}.mp3"
    if call.is_file():
        cues.append((last_hit_ms + (900 if last_had_bed else 80), call))
    return cues, total_frames / FPS


def encode(parts, panels, portrait, *, linked=False, meta=None):
    import imageio_ffmpeg

    # Panels come from the app's canvas so names and translations use the same fonts.
    rgba = np.frombuffer(panels, np.uint8).reshape(len(parts) + 1, PANEL, PANEL, 4)
    cards = [cv2.resize(cv2.cvtColor(p, cv2.COLOR_RGBA2BGR), (560, 560)) for p in rgba]
    shape = (1280, 720, 3) if portrait else (720, 1280, 3)
    canvas = np.full(shape, (33, 24, 16), np.uint8)
    cues, dur_sec = _audio_cues(parts, meta)
    with tempfile.TemporaryDirectory() as folder:
        output = Path(folder) / 'visit.mp4'
        cmd = [imageio_ffmpeg.get_ffmpeg_exe(), '-loglevel', 'error', '-f', 'rawvideo',
               '-pix_fmt', 'bgr24', '-s', f'{shape[1]}x{shape[0]}', '-r', str(FPS),
               '-i', 'pipe:0']
        if cues:
            for _, clip_path in cues:
                cmd += ['-i', str(clip_path)]
            filters = []
            labels = []
            for idx, (delay_ms, _) in enumerate(cues, start=1):
                d = max(0, int(delay_ms))
                filters.append(f'[{idx}:a]adelay={d}|{d},aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo[a{idx}]')
                labels.append(f'[a{idx}]')
            pad = f'apad=whole_dur={max(0.5, dur_sec):.3f},atrim=0:{max(0.5, dur_sec):.3f}'
            if len(labels) == 1:
                filters.append(f'{labels[0]}{pad}[aout]')
            else:
                filters.append(f'{"".join(labels)}amix=inputs={len(labels)}:duration=longest:normalize=0,{pad}[aout]')
            cmd += ['-filter_complex', ';'.join(filters), '-map', '0:v', '-map', '[aout]',
                    '-c:a', 'aac', '-b:a', '128k']
        else:
            cmd += ['-an']
        cmd += ['-c:v', 'libx264', '-threads', '1', '-preset', 'ultrafast',
                '-crf', '21', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', str(output)]
        if linked:
            # At most 3 x 6 seconds plus a 2 second tail. Keep the base64
            # response inside the hosted helper socket's 16 MiB message limit.
            cmd[-1:-1] = ['-maxrate', '3600k', '-bufsize', '3600k']
        proc = subprocess.Popen(cmd, stdin=subprocess.PIPE,
                                creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
        try:
            for data, index, coords in timeline(parts):
                image = cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_COLOR)
                if image is None:
                    raise RuntimeError('corrupt video frame')
                if image.ndim == 2:
                    image = cv2.cvtColor(image, cv2.COLOR_GRAY2BGR)
                if coords is not None:
                    image = cv2.remap(image, coords, None, cv2.INTER_LINEAR)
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
