# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only

"""Camera capture: USB cameras, or network streams such as a phone running an
IP-webcam app. One background thread per camera keeps the newest frame."""
import sys
import threading
import time
from collections import deque

import cv2


def backend() -> int:
    """Which OpenCV camera system opens USB cameras. V4L2 is Linux's.
    On Windows it is DirectShow, not OpenCV's default Media
    Foundation: Media Foundation starts each camera uncompressed before MJPG
    can be asked for, and two uncompressed cameras sharing one USB hub don't
    fit, so the second won't open and only one camera ever shows a picture.
    DirectShow takes MJPG (see open_usb). On a Mac let OpenCV pick."""
    if sys.platform == "linux":
        return cv2.CAP_V4L2
    if sys.platform == "win32":
        return cv2.CAP_DSHOW
    return cv2.CAP_ANY


def open_usb(index: int, w: int, h: int, fps: int):
    """Open a USB camera in MJPG at w x h. MJPG is essential: three raw (YUYV)
    720p streams won't fit on one USB bus.

    On Windows DirectShow only takes MJPG, size and rate when they are passed
    in the open call: set afterwards, each camera has already started
    uncompressed, so behind one USB 2 hub only one of three gives pictures.
    If a camera won't open that way, it is opened plainly and asked after."""
    mjpg = cv2.VideoWriter_fourcc(*"MJPG")
    if sys.platform == "win32":
        params = [cv2.CAP_PROP_FOURCC, mjpg, cv2.CAP_PROP_FRAME_WIDTH, w,
                  cv2.CAP_PROP_FRAME_HEIGHT, h, cv2.CAP_PROP_FPS, fps]
        cap = cv2.VideoCapture(index, backend(), params)
        if cap.isOpened():
            return cap
        cap.release()
    cap = cv2.VideoCapture(index, backend())
    cap.set(cv2.CAP_PROP_FOURCC, mjpg)
    cap.set(cv2.CAP_PROP_FRAME_WIDTH, w)
    cap.set(cv2.CAP_PROP_FRAME_HEIGHT, h)
    cap.set(cv2.CAP_PROP_FOURCC, mjpg)  # DirectShow can drop it when the size changes
    cap.set(cv2.CAP_PROP_FPS, fps)
    cap.set(cv2.CAP_PROP_BUFFERSIZE, 1)
    return cap


# What can be set about a camera's picture (the Cameras screen, "Picture and
# crop"), saved per camera in config.json. None: left as the camera has it.
CONTROL_DEFAULTS = {
    "auto_exposure": None,
    "exposure": None,
    "auto_focus": None,
    "focus": None,
    "auto_wb": None,
    "wb_temp": None,
    "brightness": None,
    "contrast": None,
    "gain": None,
    "zoom": 1.0,
    "pan_x": 0.5,
    "pan_y": 0.5,
}
AUTO = {"auto_exposure": cv2.CAP_PROP_AUTO_EXPOSURE, "auto_focus": cv2.CAP_PROP_AUTOFOCUS,
        "auto_wb": cv2.CAP_PROP_AUTO_WB}
# set by hand, and only while the automatic it belongs to isn't on
MANUAL = {"exposure": ("auto_exposure", cv2.CAP_PROP_EXPOSURE), "focus": ("auto_focus", cv2.CAP_PROP_FOCUS),
          "wb_temp": ("auto_wb", cv2.CAP_PROP_WB_TEMPERATURE)}
LEVELS = {"brightness": cv2.CAP_PROP_BRIGHTNESS, "contrast": cv2.CAP_PROP_CONTRAST, "gain": cv2.CAP_PROP_GAIN}
# Exposure is counted differently by each system's camera driver: [least, most, step].
# (OpenCV can't say what range a camera takes for anything, so the levels' range
# in the app is the usual one, and a camera that refuses a value is named: see
# Camera.refused.)
EXPOSURE_RANGE = [1, 5000, 10] if sys.platform == "linux" else [-13, -1, 1]


def _switch(key: str, on: bool) -> float:
    """The number that turns one of a camera's automatics on or off."""
    if key != "auto_exposure":
        return 1.0 if on else 0.0
    if sys.platform == "linux":
        return 3.0 if on else 1.0  # V4L2: 3 is automatic, 1 by hand
    return 0.75 if on else 0.25


def read_levels(cap) -> dict:
    """Brightness, contrast and gain as the camera has them now: what clearing
    one goes back to. Read before anything of ours is set."""
    return {key: cap.get(prop) for key, prop in LEVELS.items()}


def apply_controls(cap, controls: dict | None, back: dict | None = None) -> list[str]:
    """Set an open USB camera as `controls` says. The settings in `back` have
    just been cleared, and are put back first: an automatic is switched on
    again, a level goes back to the value given. Returns the names in
    `controls` that the camera would not take (not every camera, or every
    system's driver, has every setting)."""
    controls, refused = controls or {}, []

    def put(key, prop, value, asked=True):
        try:
            took = cap.set(prop, float(value))
        except Exception:
            took = False
        if asked and not took:
            refused.append(key)

    for key, value in (back or {}).items():
        if key in AUTO:
            put(key, AUTO[key], _switch(key, True), asked=False)
        elif key in LEVELS and value is not None:
            put(key, LEVELS[key], value, asked=False)
    for key, prop in AUTO.items():
        if controls.get(key) is not None:
            put(key, prop, _switch(key, controls[key]))
    for key, (auto, prop) in MANUAL.items():
        if controls.get(key) is not None and controls.get(auto) is not True:
            put(key, prop, controls[key])
    for key, prop in LEVELS.items():
        if controls.get(key) is not None:
            put(key, prop, controls[key])
    return refused


def crop_window(controls: dict | None) -> tuple[float, float, float]:
    """The part of a camera's picture that its zoom and crop keep, in fractions
    of the whole picture: (left, top, share of the width and height).
    (0, 0, 1) is all of it."""
    controls = controls or {}
    zoom = min(3.0, max(1.0, float(controls.get("zoom") or 1.0)))
    if zoom <= 1.01:
        return (0.0, 0.0, 1.0)

    def pan(key):
        at = controls.get(key)
        return min(1.0, max(0.0, float(0.5 if at is None else at)))
    share = 1.0 / zoom
    return ((1.0 - share) * pan("pan_x"), (1.0 - share) * pan("pan_y"), share)


def apply_crop(frame, controls: dict | None):
    """A picture zoomed in to its crop window, at the size it came in: a
    camera's pictures are one size whatever its zoom. The board is somewhere
    else in the picture afterwards, so a calibration has to follow (recrop(),
    and the app's set_camera_controls)."""
    left, top, share = crop_window(controls)
    if share >= 1.0:
        return frame
    h, w = frame.shape[:2]
    cw, ch = max(16, round(w * share)), max(16, round(h * share))
    x0, y0 = min(w - cw, round(w * left)), min(h - ch, round(h * top))
    return cv2.resize(frame[y0:y0 + ch, x0:x0 + cw], (w, h), interpolation=cv2.INTER_LINEAR)


def recrop(point, size, before, after) -> list[float]:
    """Where a place [x, y] in a picture of `size` [w, h] made with one crop
    window is in a picture made with another."""
    moved = []
    for at, full, was, now in zip(point, size, before[:2], after[:2]):
        whole = was + at / full * before[2]  # as a fraction of the camera's whole picture
        moved.append((whole - now) / after[2] * full)
    return moved


class Camera:
    def __init__(self, cam_id: int, device, width: int, height: int, fps: int,
                 controls: dict | None = None, levels: dict | None = None):
        self.id = cam_id
        self.device = device
        self.frame = None
        self.seq = 0
        self.ok = False
        self.levels = levels  # brightness, contrast and gain before any was set here (read_levels)
        self.refused: list[str] = []  # the settings the camera would not take, the last time it was set
        self._size = (width, height, fps)
        self._controls = dict(controls or {})
        self._back: dict = {}  # settings cleared since the camera was last set: put back then
        self._asked = 0   # how many times the settings have changed
        self._set = -1    # ...which of those the camera is set to
        self._shown = -1  # ...and the newest picture was made with
        self._tuning = threading.Lock()
        self._stop = False
        self._awake = threading.Event()  # cleared: resting (standby), the device let go
        self._awake.set()
        self._ts: deque[float] = deque(maxlen=30)
        self._ts_lock = threading.Lock()
        self._thread = threading.Thread(target=self._run, daemon=True)
        self._thread.start()

    @property
    def fps(self) -> float | None:
        """Actual frame rate measured from recent capture timestamps."""
        if not self.ok:
            return 0.0
        with self._ts_lock:
            ts = tuple(self._ts)
        if len(ts) < 2 or ts[-1] - ts[0] <= 0.1:
            return None
        return round((len(ts) - 1) / (ts[-1] - ts[0]), 1)

    def set_controls(self, controls: dict | None):
        """New picture settings, from the next picture on. One that has been
        cleared goes back to how the camera had it: an automatic on, a level
        where it started."""
        new = dict(controls or {})
        with self._tuning:
            for key, was in self._controls.items():
                if was is not None and new.get(key) is None:
                    if key in AUTO:
                        self._back[key] = True
                    elif key in LEVELS:
                        self._back[key] = (self.levels or {}).get(key)
            self._controls = new
            self._asked += 1

    def wait_applied(self, timeout: float = 1.5) -> bool:
        """Wait for a picture made with the newest settings. False: none came."""
        end = time.time() + timeout
        while self._shown != self._asked and time.time() < end:
            time.sleep(0.02)
        return self._shown == self._asked

    def _open(self):
        w, h, fps = self._size
        if isinstance(self.device, str):
            # A network stream, e.g. a phone running an "IP webcam" app:
            # http://192.168.1.50:8080/video. The phone decides size and rate.
            return cv2.VideoCapture(self.device)
        return open_usb(self.device, w, h, fps)

    def _tune(self, cap) -> dict:
        """Set the camera as last asked (a USB camera: a phone's stream has
        nothing to set). Returns the settings, for the crop."""
        with self._tuning:
            asked, controls, back, self._back = self._asked, self._controls, self._back, {}
        if not isinstance(self.device, str) and cap.isOpened():
            if self.levels is None:
                self.levels = read_levels(cap)
            self.refused = apply_controls(cap, controls, back)
        self._set = asked
        return controls

    def _run(self):
        cap = None
        w, h, _ = self._size
        controls = self._controls
        while not self._stop:
            if not self._awake.is_set():
                if cap is not None:
                    cap.release()
                    cap = None
                self.frame, self.ok = None, False
                with self._ts_lock:
                    self._ts.clear()
                self._awake.wait(1)
                continue
            opened = cap is None or not cap.isOpened()
            if opened:
                cap = self._open()
            if opened or self._set != self._asked:
                controls = self._tune(cap)
            good, frame = cap.read()
            if good:
                if not isinstance(self.device, str) and frame.shape[:2] != (h, w):
                    # A USB camera that can't give the size asked for: every
                    # picture is the size its calibration is saved at.
                    frame = cv2.resize(frame, (w, h))
                self.frame, self.ok = apply_crop(frame, controls), True
                self.seq += 1
                with self._ts_lock:
                    self._ts.append(time.monotonic())
                self._shown = self._set
            else:
                self.ok = False
                with self._ts_lock:
                    self._ts.clear()
                cap.release()
                cap = None
                time.sleep(2)  # unplugged? keep retrying
        if cap is not None:
            cap.release()

    def sleep(self):
        """Rest: let go of the camera until wake()."""
        self._awake.clear()
        with self._ts_lock:
            self._ts.clear()

    def wake(self):
        self._awake.set()

    def stop(self):
        self._stop = True
        self._awake.set()

    def join(self, timeout: float = 5):
        """Wait for a stopped camera to let go of its device."""
        self._thread.join(timeout)


def windows_indices() -> list[int] | None:
    """The DirectShow numbers of the real cameras; None if they can't be listed."""
    # Reading the DirectShow property bags does not open any capture filters.
    # Preserve the actual indices even when a virtual device is in the middle.
    try:
        from cv2_enumerate_cameras import enumerate_cameras
        listed = list(enumerate_cameras(cv2.CAP_DSHOW))
        real = [d for d in listed
                if "virtual" not in d.name.lower() and "nvidia broadcast" not in d.name.lower()]
        if not listed or real and not any(d.path for d in real):
            return None
        return [d.index for d in real if d.path]
    except Exception as exc:
        print("Cannot list physical USB cameras:", exc)
        return None


def discover(max_index: int = 10, size: tuple = (1280, 720, 15)) -> list[int]:
    """Find the camera numbers that deliver pictures. On Linux each
    UVC camera usually exposes two /dev/video nodes, only one of which does, so
    every number is tried. On a Mac or Windows cameras are numbered from 0
    without gaps and trying a missing one is slow, so the search stops after
    two in a row give nothing. So is it on Windows when the real cameras can't
    be listed."""
    if sys.platform != "linux":
        from . import camlist  # here: autocalib's copies of this file go without it
        camlist.before_search()
    found = []
    linux = sys.platform == "linux"
    misses = 0
    listed = windows_indices() if sys.platform == "win32" else None
    indices = range(max_index) if listed is None else listed
    for i in indices:
        if i >= max_index:
            continue
        # The same camera system as Camera uses, so the numbers match. On
        # Windows opened just as Camera opens it, so a camera that only gives
        # pictures in MJPG isn't missed.
        cap = open_usb(i, *size) if sys.platform == "win32" else cv2.VideoCapture(i, backend())
        if cap.isOpened() and cap.read()[0]:
            found.append(i)
            misses = 0
        else:
            misses += 1
        cap.release()
        if not linux and listed is None and misses == 2:
            break
    return found
