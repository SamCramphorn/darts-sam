# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only

"""Has a USB camera been knocked or moved since the board was lined up?

When a line-up is saved, a small grey picture of the camera's view goes with it
(the anchor, packed like a phone's: see phonevision.calibrate). While the board
is empty and the scene still, a later picture is laid over the anchor the way
the phone does (tracker.Tracker._warp: phase correlation, then ECC masked to
the board's ring) and how far the board's outline moved is measured. Only the
player is told, with "Line it up again": nothing here corrects the scoring.
Pure logic: no camera or network code (server/app.py calls it).
"""
import base64
import math
import threading
from collections import deque
from dataclasses import dataclass

import cv2
import numpy as np

from . import board, calib
from .tracker import STEADY_MATCH, STEADY_MOST, STEADY_REACH_MM, STEADY_SCALE, small_grey

# Untuned: first values from the design, to be set from real knocks.
CHECK_EVERY = 5.0     # s, at most one check per camera this often
CHECK_GAP = 2.0       # s, checks closer than this to the last one count for nothing
CHECK_MATCH = 0.85    # ECC match (0..1) a picture needs for its shift to be believed; below it, discarded
MOVED_FRAC = 0.01     # of the picture's longer side: the board's outline moved further than this (~6 mm at its edge)
MOVED_DEG = 0.5       # degrees the board turned in the picture
MOVED_IN_A_ROW = 3    # checks showing the same, one after another, before a camera is flagged
FAR_FRAC = STEADY_MOST  # of the longer side: further than this the phone's steady mode gives up too ("moved far")

ACCURACY_WINDOW = 30    # recent multi-camera darts kept per camera
MIN_ACCURACY_DARTS = 5  # fewer than this: "warming"
AGREE_MM = 12.0         # mm from scored position within which a camera's tip agrees
MAINTENANCE_SEEN = 20
MAINTENANCE_VISITS = 3
MAINTENANCE_COOLDOWN = 600  # seconds between accuracy-based attempts per camera
WARN_AGREEMENT = 85
BAD_AGREEMENT = 70


@dataclass
class Maintenance:
    fresh: bool = False
    poor: int = 0
    biased: int = 0
    attempted_match: str | None = None
    retry_after: float = 0

    def assess(self, recent):
        """Count only takeouts with new sightings. Missing darts aren't alignment errors."""
        seen = [d for d in recent if d["seen"]]
        if len(seen) < MAINTENANCE_SEEN:
            self.poor = self.biased = 0
        if not self.fresh or len(seen) < MAINTENANCE_SEEN:
            self.fresh = False
            return
        self.fresh = False
        agree = round(100 * sum(d["agreed"] for d in seen) / len(seen))
        self.poor = self.poor + 1 if agree < WARN_AGREEMENT else 0
        # A consistent offset is stronger evidence than scattered tip errors.
        bias = np.linalg.norm(np.mean([d["offset"] for d in seen], axis=0))
        self.biased = self.biased + 1 if agree < BAD_AGREEMENT and bias > AGREE_MM else 0

    def due(self, match_id, finished, now):
        if not match_id or self.attempted_match == match_id or now < self.retry_after:
            return False
        return (self.poor if finished else self.biased) >= MAINTENANCE_VISITS

LOW_FPS_MIN = 5.0       # fps below which a stream is flagged bad regardless of target
LOW_FPS_BAD = 0.5       # actual / target below this -> bad
LOW_FPS_WARN = 0.75     # actual / target below this -> warn

SWAP_OWN_MAX = 0.70     # own-anchor match must be below this (or far) to consider a swap
SWAP_MATCH_MIN = 0.85   # other-anchor match must reach this to flag a swap
SWAP_MARGIN = 0.15      # other-anchor match must beat own-anchor match by at least this


def pack(frame) -> str:
    """A picture as an anchor is kept in config.json: small, grey, jpg, base64 (a few KB)."""
    ok, jpg = cv2.imencode(".jpg", small_grey(frame), [cv2.IMWRITE_JPEG_QUALITY, 80])
    return base64.b64encode(jpg.tobytes()).decode() if ok else ""


def unpack(packed):
    """The anchor as pictures are compared with it; None if there is none or it can't be read."""
    try:
        return cv2.imdecode(np.frombuffer(base64.b64decode(packed), np.uint8), cv2.IMREAD_GRAYSCALE)
    except (TypeError, ValueError, cv2.error):
        return None


def measure(anchor, frame, view: calib.View):
    """How `frame` lies over `anchor`, as the board's outline moved: {"match" (ECC, 0..1), "frac"
    (the most the outline moved, of the longer side), "shift_mm" (the same, in the board's own
    mm), "rotation_deg"}. None when the pictures can't be compared (another size, nothing to
    line up). Works on `frame` as given, never changes it."""
    b = small_grey(frame)
    if anchor is None or anchor.shape != b.shape:
        return None
    h, w = frame.shape[:2]
    s = float(STEADY_SCALE)
    ring = [board.polar(deg, STEADY_REACH_MM) for deg in range(0, 360, 3)]
    region = np.zeros(anchor.shape, np.uint8)
    cv2.fillPoly(region, [np.round(view.to_picture(ring) / s).astype(np.int32)], 255)
    m = int(np.ceil(STEADY_MOST * max(h, w) / s))
    region[:m] = region[-m:] = 0
    region[:, :m] = region[:, -m:] = 0
    if not cv2.countNonZero(region):
        return None
    (dx, dy), _ = cv2.phaseCorrelate(np.float32(anchor), np.float32(b))
    W = np.float32([[1, 0, dx], [0, 1, dy], [0, 0, 1]])
    try:
        match, W = cv2.findTransformECC(anchor, b, W, cv2.MOTION_HOMOGRAPHY,
                                        (cv2.TERM_CRITERIA_EPS | cv2.TERM_CRITERIA_COUNT, 60, 1e-6), region, 5)
    except cv2.error:  # it found nothing to line up
        return None
    # round the board's edge, as the phone measures it: a perspective fit swings the picture's corners about
    mm = np.float32([board.polar(deg, STEADY_REACH_MM) for deg in range(0, 360, 30)])
    edge = np.float32(view.to_picture(mm)).reshape(-1, 1, 2) / s
    there = cv2.perspectiveTransform(edge, W)
    frac = float(np.abs(there - edge).max() * s / max(h, w))
    now = view.to_board((there.reshape(-1, 2) * s).astype(np.float64))
    shift = float(np.linalg.norm(now - mm, axis=1).max())
    A, _ = cv2.estimateAffinePartial2D(mm.astype(np.float32), now.astype(np.float32))
    turn = 0.0 if A is None else math.degrees(math.atan2(A[1, 0], A[0, 0]))
    return {"match": float(match), "frac": frac, "shift_mm": round(shift, 1), "rotation_deg": round(turn, 2)}


def fps_health(actual_fps: float | None, target_fps: int, kind: str = "usb", ok: bool = True) -> dict | None:
    """Assess a camera's actual frame rate against its configured target."""
    if not ok or actual_fps is None or target_fps <= 0:
        return None
    ratio = actual_fps / target_fps
    if actual_fps < LOW_FPS_MIN or ratio < LOW_FPS_BAD:
        status, reason = "bad", ("usb_bandwidth" if kind == "usb" else "low_fps")
    elif ratio < LOW_FPS_WARN:
        status, reason = "warn", "low_fps"
    else:
        status, reason = "ok", None
    return {"actual": round(float(actual_fps), 1), "target": int(target_fps), "status": status, "reason": reason}


def detect_swaps(frames: dict, anchors: dict, views: dict) -> dict[str, dict]:
    """Check whether calibrated cameras' live frames match another camera's saved anchor
    much better than their own (e.g. USB cameras swapped on startup)."""
    names = [n for n in frames if frames[n] is not None and anchors.get(n) is not None and n in views]
    if len(names) < 2:
        return {}
    swaps = {}
    for name in names:
        own = measure(anchors[name], frames[name], views[name])
        own_match = own["match"] if (own is not None and own["frac"] <= FAR_FRAC) else 0.0
        if own_match >= SWAP_OWN_MAX:
            continue
        best_other, best_match = None, -1.0
        for other in names:
            if other == name:
                continue
            got = measure(anchors[other], frames[name], views[other])
            if got is None:
                continue
            m = got["match"]
            if m >= SWAP_MATCH_MIN and got["frac"] <= FAR_FRAC and m >= own_match + SWAP_MARGIN and m > best_match:
                best_other, best_match = other, m
        if best_other is not None:
            swaps[name] = {
                "reason": "swapped",
                "matched_name": best_other,
                "match": round(float(best_match), 3),
                "own_match": round(float(own_match), 3),
            }
    return swaps


class Health:
    """What the checks have shown, per camera name. A camera is flagged after MOVED_IN_A_ROW
    checks one after another that each show it off; the flag stays until set_anchor (a line-up).
    Apart from the flag, held(name) is true from the first counted off/far/lost check until an "ok" one
    or set_anchor: darts seen meanwhile may be misplaced, so the app holds them."""

    def __init__(self):
        self.state = {}    # name -> {"last", "off", "far", "matched", "flag"}
        self.checked = {}  # name -> when it was last checked (due())
        self.decoded = {}  # name -> (packed, anchor picture)
        self.darts = {}    # name -> deque of {"seen", "agreed", "err_mm"}
        self.maintenance = {}
        self.swaps = {}    # name -> swap dict from detect_swaps()
        self._swap_checked = False
        self._lock = threading.Lock()

    def _of(self, name):
        return self.state.setdefault(name, {"last": -1e9, "off": 0, "far": 0, "matched": False, "flag": None, "held": False})

    def anchor(self, name, packed):
        """The anchor picture for what config.json keeps (decoded once)."""
        if not packed:
            return None
        if self.decoded.get(name, (None,))[0] != packed:
            self.decoded[name] = (packed, unpack(packed))
        return self.decoded[name][1]

    def set_anchor(self, name):
        """A line-up was saved for this camera: what was seen before no longer counts."""
        self.state.pop(name, None)
        self.checked.pop(name, None)
        self.decoded.pop(name, None)
        with self._lock:
            self.darts.pop(name, None)
            if plan := self.maintenance.get(name):
                plan.fresh = False
                plan.poor = plan.biased = 0  # keep the cooldown across a successful adjustment
            self.swaps.pop(name, None)

    def record_dart(self, active_names: list[str], sightings_by_name: dict, scored_xy: tuple[float, float]):
        """Record per-camera dart sightings against the multi-camera scored position."""
        if len(active_names) < 2 or scored_xy is None:
            return
        xy = np.array(scored_xy, dtype=float)
        scored_bed = board.score(*scored_xy)
        entries = []
        for name in active_names:
            s = sightings_by_name.get(name)
            if s is None:
                entries.append((name, {"seen": False, "agreed": None, "err_mm": None}))
            else:
                err = float(np.linalg.norm(xy - s.tip))
                agreed = (err <= AGREE_MM) or (board.score(*s.tip) == scored_bed)
                entries.append((name, {"seen": True, "agreed": bool(agreed), "err_mm": err,
                                       "offset": np.asarray(s.tip) - xy}))
        with self._lock:
            for name, entry in entries:
                self.darts.setdefault(name, deque(maxlen=ACCURACY_WINDOW)).append(entry)
                if entry["seen"]:
                    self.maintenance.setdefault(name, Maintenance()).fresh = True

    def assess_visit(self, name):
        with self._lock:
            if plan := self.maintenance.get(name):
                plan.assess(self.darts.get(name, ()))

    def maintenance_due(self, name, match_id, finished, now):
        with self._lock:
            plan = self.maintenance.get(name)
            return bool(plan and plan.due(match_id, finished, now))

    def low_agreement(self, name):
        with self._lock:
            plan = self.maintenance.get(name)
            if not plan or not plan.poor:
                return None
        return (self.accuracy(name) or {}).get("agree_pct")

    def attempted(self, name, match_id, now):
        with self._lock:
            plan = self.maintenance[name]
            plan.attempted_match = match_id
            plan.retry_after = now + MAINTENANCE_COOLDOWN
            plan.poor = plan.biased = 0

    def accuracy(self, name: str) -> dict | None:
        """Per-camera dart agreement summary over the recent window, or None if 0 darts."""
        with self._lock:
            buf = self.darts.get(name)
            items = tuple(buf) if buf else ()
        if not items:
            return None
        n = len(items)
        seen = [r for r in items if r["seen"]]
        seen_pct = round(100 * len(seen) / n)
        if seen:
            agree_pct = round(100 * sum(1 for r in seen if r["agreed"]) / len(seen))
            mean_err_mm = round(sum(r["err_mm"] for r in seen) / len(seen), 1)
        else:
            agree_pct = None
            mean_err_mm = None
        if n < MIN_ACCURACY_DARTS:
            status = "warming"
        elif seen_pct < 50 or (agree_pct is not None and agree_pct < BAD_AGREEMENT):
            status = "bad"
        elif seen_pct < 80 or (agree_pct is not None and agree_pct < WARN_AGREEMENT) or (mean_err_mm is not None and mean_err_mm > 15.0):
            status = "warn"
        else:
            status = "ok"
        return {"darts": n, "seen_pct": seen_pct, "agree_pct": agree_pct, "mean_err_mm": mean_err_mm, "status": status}

    def check_startup_swaps(self, frames: dict, packed_anchors: dict, views: dict) -> dict[str, dict]:
        """Run startup swap detection once when at least 2 calibrated cameras have frames and anchors."""
        with self._lock:
            if self._swap_checked:
                return {}
        anchors = {n: self.anchor(n, (packed_anchors or {}).get(n)) for n in frames if n in views and frames[n] is not None}
        ready = [n for n, a in anchors.items() if a is not None]
        if len(ready) < 2:
            return {}
        with self._lock:
            if self._swap_checked:
                return {}
            self._swap_checked = True
        found = detect_swaps({n: frames[n] for n in ready}, {n: anchors[n] for n in ready}, {n: views[n] for n in ready})
        with self._lock:
            self.swaps.update(found)
        return found

    def swap(self, name: str) -> dict | None:
        with self._lock:
            sw = self.swaps.get(name)
            return dict(sw) if sw is not None else None

    def reset_swaps(self):
        with self._lock:
            self.swaps.clear()
            self._swap_checked = False

    def due(self, name, now) -> bool:
        """Is it time to check this camera again? (Taking the turn: the next is CHECK_EVERY later.)"""
        if now - self.checked.get(name, -1e9) < CHECK_EVERY:
            return False
        self.checked[name] = now
        return True

    def held(self, name) -> bool:
        """Has the camera's latest counted check shown it off (or lost), with no still check since?"""
        return bool(self.state.get(name, {}).get("held"))

    def flag(self, name):
        """{"reason": "moved" | "moved_far", "shift_mm", "rotation_deg"}, or None."""
        return self._of(name)["flag"]

    def observe(self, name, now, got):
        """One check's result (measure()). The flag, as an event body, when it has just been set or
        made stronger; else None. Poor matches are discarded: a hand or a shadow, not a knock."""
        st = self._of(name)
        if now - st["last"] < CHECK_GAP:
            return None
        if got is None or got["match"] < STEADY_MATCH:
            kind = "lost"  # nothing like the board where it was
        elif got["match"] < CHECK_MATCH:
            return None
        elif got["frac"] > FAR_FRAC:
            kind = "far"
        elif got["frac"] > MOVED_FRAC or abs(got["rotation_deg"]) > MOVED_DEG:
            kind = "off"
        else:
            kind = "ok"
        st["last"] = now
        if kind == "ok":
            st["matched"], st["off"], st["far"], st["held"] = True, 0, 0, False
        elif kind == "lost":
            if st["matched"]:  # not before the board was seen there at all
                st["far"] += 1
                st["held"] = True
        else:
            st["matched"], st["off"], st["held"] = True, st["off"] + 1, True
            st["far"] = st["far"] + 1 if kind == "far" else 0
        reason = "moved_far" if st["far"] >= MOVED_IN_A_ROW else "moved" if st["off"] >= MOVED_IN_A_ROW else None
        if reason is None or (st["flag"] and st["flag"]["reason"] == reason) or (st["flag"] and reason == "moved"):
            return None
        shown = got or {}
        st["flag"] = {"reason": reason, "shift_mm": shown.get("shift_mm"), "rotation_deg": shown.get("rotation_deg")}
        return dict(st["flag"])
