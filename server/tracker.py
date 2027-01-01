# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only

"""Turns a stream of camera frames into 'dart' and 'takeout' events.

Pure logic, no camera or network code, so it can be tested with synthetic
frames (see tests/test_vision.py).
"""
import math
import time
from collections import deque

import cv2
import numpy as np

from . import board, calib, detect

MOTION_FRACTION = 0.0015  # frame-to-frame change above this = something moving
STABLE_FRAMES = 3         # still frames required before we look for a dart
STUCK_FRAMES = 90         # big static change for this long = re-baseline
HISTORY = 12              # looks kept for a problem report (see report.py); was 4, which one dart's looks (about 4) used up
MAX_TIP_GAP = 40.0        # mm; a position further than this from every camera's own tip is no dart
KNOWN_EMPTY = 4           # pictures of the empty board kept, in case the newest was taken with darts in
SAME_DART = 25.0          # mm; a "new" dart uncovered this near a scored one is that one
LEFT_OVER = 0.15          # of a usual dart's px: less than this still different after a pull-out is no dart
HEAL_AFTER = 2            # darts scored since the last pull-out before trusting a matching one
BOUNCE_MAX_FRAMES = 25    # ~1.7 s at 15 fps: longer motion is a walk-up/hand, not a bounce-out
BOUNCE_MAX_FRACTION = 0.08  # peak motion fraction: bigger is a hand/body in front of the board
HAND_FRACTION = 0.05      # peak motion fraction: bigger is a hand taking darts out, not a dart dropping out by itself
                          # (saved reports: one dart changes 0.007, at most 0.034; a hand pulling darts 0.13)

# A phone on a stand doesn't keep still: each dart's thump leaves the picture a
# few px from where it was, and then every wire and number looks changed. With
# `steady`, each still picture is first laid over the one the board was found
# in (see Tracker.line_up, small_grey) and only the board itself is compared.
STEADY_SCALE = 4          # the pictures are lined up at this fraction of their size (1/4)
STEADY_REACH_MM = 260.0   # from the bull: what is compared. Beyond the numbers; short of a surround's lights,
                          # which stand in front of the board and so never line up with it
STEADY_MOST = 0.06        # of the picture's longer side: moved further than this, it was knocked, not shaken
STEADY_MATCH = 0.75       # how alike the lined-up pictures must be (ECC's 0..1); another view of the room is less
STEADY_FLIGHT = 0.12      # of the picture's longer side: how far past the board's edge a dart's
                          # flight can show, when the phone looks across the board from low down
STEADY_AGAIN = 16         # still frames between lining up again, for a stand that creeps


def small_grey(frame):
    """A picture as pictures are lined up with it: small and grey."""
    h, w = frame.shape[:2]
    return cv2.cvtColor(cv2.resize(frame, (w // STEADY_SCALE, h // STEADY_SCALE), interpolation=cv2.INTER_AREA),
                        cv2.COLOR_BGR2GRAY)


def _small(frame):
    return cv2.GaussianBlur(
        cv2.cvtColor(cv2.resize(frame, (320, 180)), cv2.COLOR_BGR2GRAY), (5, 5), 0)


class Tracker:
    def __init__(self, homographies: dict, steady: bool = False, anchors: dict | None = None,
                 use_nn: bool = True, stable_frames: int = STABLE_FRAMES):
        self.H = homographies  # cam id -> calib.View (or a bare 3x3 image->board matrix)
        self.steady = steady   # line pictures up before comparing them (a phone's camera)
        self.use_nn = use_nn   # prefer ONNX pose detector when installed, else classical only
        self.stable_frames = max(1, int(stable_frames))
        # cam id -> the picture its calibration was made from (small_grey): what
        # pictures are lined up with, so they are where the calibration says the
        # board is. Without one, the first still picture stands in.
        self.given = dict(anchors or {})
        self.regions = {}      # cam id -> the part of its picture that is compared, when steady
        # The last few times something on the board had changed and was still:
        # the pictures, what each camera made of them and what was decided.
        self.history = deque(maxlen=HISTORY)
        self.protect_empty = False  # keep the verified reference while the server waits for calibration
        self.reset()

    def reset(self):
        """Call when the board is empty (startup, or the user says so)."""
        self.ref = None      # frames just before the next dart
        self.empty = None    # frames of the empty board
        self.prev_small = None
        self.stable = 0
        self.darts = 0
        self.area_vs_empty = 0
        self.noted = False   # this still spell's "saw nothing" is already in the history
        self.clean = True    # nothing has been taken into ref since it was the empty board
        self.low = None      # frames after the last time darts came out but the board didn't look empty
        self.since_low = 0   # darts scored since then
        self.warps = {}      # cam id -> how this still spell's pictures lie over the anchor (None: they don't)
        self.shifts = {}     # fixed cameras: accepted translations for this still spell
        self.anchors = dict(self.given)
        self.calm = False    # still for stable_frames, and not too much changed: a time to look at the cameras
                             # themselves (camhealth). Read-only for others; nothing here depends on it.
        self._last_motion_frac = 0.0
        self._burst_frames = 0
        self._burst_peak = 0.0
        self._burst_ready = False
        self._burst_shifted = False
        self.occluded = False  # True after a "one camera only" sighting, until scored or cleared
        self.known = deque(maxlen=KNOWN_EMPTY)  # earlier pictures of the empty board
        self.sizes = []        # how many px the darts since the last takeout changed, over all cameras
        self.scored = []       # where those darts were scored, mm
        self.pulling = False   # something came out but the board didn't look empty: look again as it settles
        self.doubtful = False  # `empty` was taken with darts or a person in view (see STUCK_FRAMES)
        self.hand = False      # a hand was at the board since it last looked just as the last look left it
        self.quiet = 0         # frames since something moved (`stable` also starts again after each look)
        self.changed_at = None  # still frames counted when a change first showed with nothing seen moving
        self.changed_px = 0
        self.changed_masks = {}  # where the change first appeared in each camera

    def _look(self, frames, masks, sightings, outcome=None):
        look = {"ts": time.time(), "before": self.ref, "after": dict(frames), "masks": masks,
                "sightings": sightings, "outcome": outcome, "event": None, "darts": self.darts}
        self.history.append(look)
        return look

    def _unseen(self, frames, masks, outcome):
        """A change that was not scored. It is there on every frame until
        something moves, so it is kept once."""
        if not self.noted:
            self.noted = True
            self._look(frames, masks, {}, outcome)

    def _region(self, c, shape):
        """The board in camera c's picture, as a mask, clear of the picture's
        edges (where a lined-up picture has nothing of its own to show)."""
        if c not in self.regions:
            h, w = shape[:2]
            region = np.zeros((h, w), np.uint8)
            view = calib.view(self.H[c])
            ring = [board.polar(a, STEADY_REACH_MM) for a in range(0, 360, 3)]
            cv2.fillPoly(region, [np.round(view.to_picture(ring)).astype(np.int32)], 255)
            m = int(np.ceil(STEADY_MOST * max(h, w)))
            region[:m] = region[-m:] = 0
            region[:, :m] = region[:, -m:] = 0
            self.regions[c] = region
        return self.regions[c]

    def _dart_region(self, c, shape):
        """Where a change can be a dart: the board, and as far round it as a
        flight sticks out (STEADY_FLIGHT), clear of warp borders when steady."""
        key = ("darts", c)
        if key not in self.regions:
            h, w = shape[:2]
            reach = int(STEADY_FLIGHT * max(h, w))
            ring = [board.polar(deg, STEADY_REACH_MM) for deg in range(0, 360, 3)]
            outline = np.round(calib.view(self.H[c]).to_picture(ring)).astype(np.int32)
            grown = np.zeros((h, w), np.uint8)
            cv2.fillPoly(grown, [outline], 255)
            cv2.polylines(grown, [outline], True, 255, 2 * reach)  # a thick pen round it: quick on a phone
            if self.steady:
                m = int(np.ceil(STEADY_MOST * max(h, w)))
                grown[:m] = grown[-m:] = 0
                grown[:, :m] = grown[:, -m:] = 0
            self.regions[key] = grown
        return self.regions[key]

    def _warp(self, c, frame):
        """How `frame` lies over camera c's anchor: a 3x3 perspective matrix taking the
        anchor's px to this picture's, or None if it can't be told or the
        camera has moved too far for it to be a shake."""
        a, b = self.anchors[c], small_grey(frame)
        if a.shape != b.shape:
            return None
        h, w = frame.shape[:2]
        region = cv2.resize(self._region(c, frame.shape), (a.shape[1], a.shape[0]), interpolation=cv2.INTER_NEAREST)
        if not cv2.countNonZero(region):
            return None
        (dx, dy), _ = cv2.phaseCorrelate(np.float32(a), np.float32(b))  # roughly, to start from
        W = np.float32([[1, 0, dx], [0, 1, dy], [0, 0, 1]])
        try:
            match, W = cv2.findTransformECC(a, b, W, cv2.MOTION_HOMOGRAPHY,
                                            (cv2.TERM_CRITERIA_EPS | cv2.TERM_CRITERIA_COUNT, 60, 1e-6), region, 5)
        except cv2.error:  # it found nothing to line up
            return None
        S = np.diag([STEADY_SCALE, STEADY_SCALE, 1.0])
        W = S @ W @ np.linalg.inv(S)
        # How far the board moved: measured round its edge, not at the picture's
        # corners, which a perspective fit swings about far more than the board.
        ring = [board.polar(deg, STEADY_REACH_MM) for deg in range(0, 360, 30)]
        edge = np.float32(calib.view(self.H[c]).to_picture(ring)).reshape(-1, 1, 2)
        moved = np.abs(cv2.perspectiveTransform(edge, W) - edge).max()
        if match < STEADY_MATCH or moved > STEADY_MOST * max(h, w):
            return None
        return W

    def line_up(self, frames: dict) -> dict:
        """The pictures as they would be had the cameras not moved since their
        anchors were taken. One that can't be lined up is given back as it is."""
        if not self.steady:
            return frames
        out = {}
        for c, f in frames.items():
            if c not in self.anchors or c not in self.H:
                out[c] = f
                continue
            if c not in self.warps:
                self.warps[c] = self._warp(c, f)
            W = self.warps[c]
            out[c] = f if W is None else cv2.warpPerspective(
                f, W, (f.shape[1], f.shape[0]), flags=cv2.INTER_LINEAR | cv2.WARP_INVERSE_MAP, borderMode=cv2.BORDER_REPLICATE)
        return out

    def lined_up(self, c) -> bool:
        """Did this still spell's picture from camera c lie over its anchor?"""
        return self.warps.get(c) is not None

    def _diff(self, c, before, after):
        mask = detect.diff_mask(before, after)
        if c in self.H and (not self.steady or self.warps.get(c) is not None):
            mask = cv2.bitwise_and(mask, self._dart_region(c, mask.shape))
        return mask

    def unchanged(self, base, frames) -> bool:
        """No scoring camera saw a dart-sized change during calibration."""
        return all(cv2.countNonZero(self._diff(c, base[c], f)) < detect.min_dart_area(f.shape)
                   for c, f in frames.items())

    def _area(self, base, frames) -> int:
        """How much of the pictures differs from `base`, in px over all cameras."""
        return sum(cv2.countNonZero(self._diff(c, base[c], f))
                   for c, f in frames.items() if c in base)

    def _looks_empty(self, frames) -> bool:
        """No camera sees anything dart-shaped against the empty board."""
        return not any(detect.find_dart(self._diff(c, self.empty[c], f), self.H[c],
                                        after=f if self.use_nn else None) is not None
                       for c, f in frames.items() if c in self.empty and c in self.H)

    def _left_over(self) -> float:
        """Fewer changed px than this are too few for a dart like those thrown."""
        return LEFT_OVER * float(np.median(self.sizes)) if self.sizes else 0.0

    @staticmethod
    def _white_balance_only(base, frames, areas) -> bool:
        """After a hand leaves, one camera can stay blue for seconds. Require
        at least two unchanged views and check the odd one for a dart too."""
        if len(areas) < 3 or len(areas) != len(frames):
            return False
        changed = [c for c, px in areas.items() if px >= detect.min_dart_area(frames[c].shape)]
        if len(changed) != 1:
            return False
        c = changed[0]
        a, b = base[c], frames[c]
        # A shift across the whole picture, not just a coloured flight.
        delta = b[::8, ::8].mean(axis=(0, 1)) - a[::8, ::8].mean(axis=(0, 1))
        if np.ptp(delta) < 12:
            return False
        # Check brightness more strictly than usual, and retain strong colour
        # edges even where a dart has the same brightness as the bed.
        grey = detect.diff_mask(cv2.cvtColor(a, cv2.COLOR_BGR2GRAY), cv2.cvtColor(b, cv2.COLOR_BGR2GRAY), 20)
        unit = detect.min_dart_area(b.shape)
        return cv2.countNonZero(grey) < unit and cv2.countNonZero(detect.diff_mask(a, b, 60)) < unit

    def _is_empty(self, frames) -> bool:
        """Is this the empty board, as it is in any picture of it there is?
        `empty` alone can be wrong (taken with darts in the board), and wires
        and light seldom come back to the pixel, so what may differ is
        measured against the size of the darts that were in."""
        unit = min(detect.min_dart_area(f.shape) for f in frames.values())
        most = max(unit * len(frames), self._left_over())
        # A camera missing from an old picture has no comparison, not zero
        # changed pixels. Only use references covering every active view.
        for base in [None if self.doubtful else self.empty, *self.known]:
            if not base or not all(c in base and base[c].shape == f.shape for c, f in frames.items()):
                continue
            areas = {c: cv2.countNonZero(self._diff(c, base[c], f)) for c, f in frames.items()}
            if sum(areas.values()) < most or self._white_balance_only(base, frames, areas):
                return True
        return False

    def _taken_out(self, frames, look):
        """The darts are out: this is the empty board now. The event says hand:
        False when the one dart left went with nothing like a hand seen: it
        dropped out by itself. Several going at once are always pulled."""
        look["outcome"] = "takeout"
        event = {"type": "takeout", "hand": False} if self.darts == 1 and not self.hand else {"type": "takeout"}
        self.hand = False
        if self.empty is not None and not self.doubtful:
            self.known.append(self.empty)
        self.ref = self.empty = dict(frames)
        self.darts = self.area_vs_empty = 0
        self.scored, self.sizes = [], []
        self.stable = 0
        self.clean = True
        self.low = None
        self.occluded = self.pulling = self.doubtful = False
        self.changed_at = None
        self._burst_frames = 0
        self._burst_peak = 0.0
        self._burst_ready = False
        return [event]

    @staticmethod
    def _translation(before, after):
        """Small, confident whole-picture shift back to the reference."""
        h, w = after.shape[:2]
        ga = np.float32(cv2.cvtColor(before, cv2.COLOR_BGR2GRAY))
        gb = np.float32(cv2.cvtColor(after, cv2.COLOR_BGR2GRAY))
        (dx, dy), resp = cv2.phaseCorrelate(ga, gb)
        shift = math.hypot(dx, dy)
        if resp < 0.25 or shift < 0.25 or shift > STEADY_MOST * max(h, w):
            return None
        return np.float32([[1, 0, -dx], [0, 1, -dy]])

    @staticmethod
    def _translate(after, M):
        h, w = after.shape[:2]
        return cv2.warpAffine(after, M, (w, h), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)

    def _settle_rig(self, frames, masks):
        """Impact can shift the ring as the dart lands. Correct widespread
        wire changes before they drown the dart or inflate the takeout area."""
        if self.shifts or self.stable != self.stable_frames or len(masks) < 2:
            return frames
        if sum(cv2.countNonZero(m) >= detect.min_dart_area(m.shape) for m in masks.values()) < 2:
            return frames
        out = dict(frames)
        for c, mask in masks.items():
            # Smaller changes can be just a dart. Resampling those views
            # can move the tip across a wire on a double.
            if c not in self.H or detect.changed_fraction(mask) < 0.02:
                continue
            _, _, w, h = cv2.boundingRect(mask)
            if max(w, h) <= detect.MAX_DART_LENGTH * mask.shape[1]:
                continue
            M = self._translation(self.ref[c], frames[c])
            if M is None or np.linalg.norm(M[:, 2]) > 0.01 * max(mask.shape):
                continue
            aligned = self._translate(frames[c], M)
            corrected = self._diff(c, self.ref[c], aligned)
            if cv2.countNonZero(corrected) * 2 < cv2.countNonZero(mask):
                self.shifts[c] = M
                out[c], masks[c] = aligned, corrected
        return out

    def _unshaken(self, c, before, after, sighting):
        """When one fixed camera shifts slightly (e.g. a laptop on a desk),
        align `after` to `before` and re-check so 1-px edge outlines aren't
        mistaken for a dart."""
        M = self._translation(before, after)
        if M is None:
            return sighting
        aligned = self._translate(after, M)
        m2 = self._diff(c, before, aligned)
        if cv2.countNonZero(m2) < detect.min_dart_area(m2.shape):
            return None
        return detect.find_dart(m2, self.H[c], after=aligned if self.use_nn else None)

    def _moving(self, frames) -> bool:
        small = {c: _small(f) for c, f in frames.items()}
        moving = False
        peak = 0.0
        if self.prev_small is not None:
            for c, s in small.items():
                p = self.prev_small.get(c)
                if p is None:
                    continue
                changed = cv2.countNonZero(
                    cv2.threshold(cv2.absdiff(p, s), 20, 255, cv2.THRESH_BINARY)[1])
                frac = changed / s.size
                if frac > peak:
                    peak = frac
                if frac > MOTION_FRACTION:
                    moving = True
        self._last_motion_frac = peak
        self.prev_small = small
        return moving

    def update(self, frames: dict) -> list[dict]:
        """frames: cam id -> BGR image. Returns a list of event dicts."""
        if not frames:
            return []
        if self.ref is None and not self.steady:
            self.ref = self.empty = dict(frames)
            self._moving(frames)
            return []
        if self._moving(frames):
            self.stable = self.quiet = 0
            self.noted = False
            self.warps = {}
            self.changed_at = None
            if not self._burst_frames:
                self._burst_shifted = bool(self.shifts)
            self.shifts = {}
            self.calm = False
            self._burst_frames += 1
            if self._last_motion_frac > self._burst_peak:
                self._burst_peak = self._last_motion_frac
            self._burst_ready = True
            if self._last_motion_frac > HAND_FRACTION or self._burst_frames > BOUNCE_MAX_FRAMES:
                self.hand = True
            return []
        self.stable += 1
        self.quiet += 1
        if self.stable < self.stable_frames:
            self.calm = False
            return []
        if self.steady:
            if self.stable % STEADY_AGAIN == 0:
                self.warps = {}
            frames = self.line_up(frames)
        if self.ref is None:
            # Steady: the empty board's picture is taken once the camera is
            # still, not as a finger leaves the phone.
            self.ref = self.empty = dict(frames)
            for c, f in frames.items():
                self.anchors.setdefault(c, small_grey(f))
            self.calm = True
            return []

        if self.shifts:
            frames = {c: self._translate(f, self.shifts[c]) if c in self.shifts else f
                      for c, f in frames.items()}
        masks = {c: self._diff(c, self.ref[c], f)
                 for c, f in frames.items() if c in self.ref}
        if not masks:
            return []
        if not self.steady:
            frames = self._settle_rig(frames, masks)
        areas = {c: cv2.countNonZero(m) for c, m in masks.items()}
        biggest = max(px / masks[c].size for c, px in areas.items())
        differs = any(px >= detect.min_dart_area(masks[c].shape) for c, px in areas.items())
        # Let the white balance return without scoring it or holding up calibration.
        if self.clean and not self.pulling and differs and self._white_balance_only(self.ref, frames, areas):
            self.ref = self.empty = dict(frames)
            self.calm = True
            self.hand = self._burst_ready = False
            self._burst_frames = self._burst_peak = 0
            self.changed_at = None
            return []
        # Out of the board, whatever the newest empty picture says. While darts
        # are being pulled it is asked again as the picture settles: the last
        # change (a hand leaving, the light coming back) can be too small to
        # be looked at on its own.
        now_and_then = self.stable % self.stable_frames == 0
        if ((self.darts > 0 and differs and (now_and_then or biggest <= detect.MAX_DART_FRACTION))
                or (self.pulling and now_and_then)) and self._is_empty(frames):
            look = self._look(frames, masks, {})
            look.update(area=self._area(self.empty, frames), prev_area=self.area_vs_empty)
            return self._taken_out(frames, look)
        if biggest > detect.MAX_DART_FRACTION:
            # Pulling all 3 darts at once can exceed MAX_DART_FRACTION on close
            # cameras: check whether the board is now empty before ignoring.
            if self.darts > 0:
                area = self._area(self.empty, frames)
                unit = min(detect.min_dart_area(m.shape) for m in masks.values())
                if area < 0.85 * self.area_vs_empty and (area < unit * len(frames) or self._looks_empty(frames)):
                    look = self._look(frames, masks, {})
                    look.update(area=area, prev_area=self.area_vs_empty)
                    return self._taken_out(frames, look)
            # Someone is standing still in view, or the lights changed.
            self._unseen(frames, masks, "too much changed")
            self.calm = False
            # During a calibration wait a stationary hand must never become
            # the new empty board, even if the calibration attempt times out.
            if self.stable > STUCK_FRAMES and not self.protect_empty:
                # Start again from this picture, but it may well have darts or
                # a hand in it: remember what the empty board looked like.
                known = [*self.known] if self.doubtful else [*self.known, self.empty]
                sizes, pulling = self.sizes, self.darts > 0 or self.pulling
                self.reset()
                self.known.extend(known)
                self.sizes, self.pulling, self.doubtful = sizes, pulling, pulling
            return []
        self.calm = True

        # A dart on its way in can be too small a change to count as motion,
        # and would be scored in the air. What shows up in a picture that was
        # still already has to stay as long as anything else does.
        if not self.steady:
            if not differs:
                self.changed_at = None
            elif self.quiet > self.stable_frames:
                px = sum(areas.values())
                # A moving dart can cover the same number of pixels in a
                # different place. Compare with the start of the still spell
                # so gradual movement also restarts the settling period.
                overlap = 0
                if self.changed_at is not None and masks.keys() == self.changed_masks.keys():
                    overlap = sum(cv2.countNonZero(cv2.bitwise_and(m, self.changed_masks[c]))
                                  for c, m in masks.items())
                if (self.changed_at is None or px - self.changed_px >= detect.MIN_DART_AREA
                        or 2 * overlap < max(px, self.changed_px)):
                    self.changed_at, self.changed_px = self.quiet, px
                    self.changed_masks = masks
                if self.quiet - self.changed_at < self.stable_frames - 1:
                    return []

        # A phone has one camera, so the tip is all it has: follow the thin point.
        sightings = {c: (detect.find_dart(m, self.H[c], detect.diff_strength(self.ref[c], frames[c]) if self.steady else None,
                                          after=frames[c] if self.use_nn else None)
                         if areas[c] >= detect.min_dart_area(m.shape) else None)
                     for c, m in masks.items() if c in self.H}
        if not self.steady and len(masks) == 1:
            for c, s in list(sightings.items()):
                if s is not None:
                    sightings[c] = self._unshaken(c, self.ref[c], frames[c], s)
        lines = [s for s in sightings.values() if s is not None]
        # Check removal even when no dart is found (e.g. NN mode after all darts
        # are pulled out, where the "after" frame is the empty board).
        area = self._area(self.empty, frames) if (lines or (self.darts > 0 and differs)) else None
        empty_now = self.darts > 0 and differs and not lines and self._looks_empty(frames)
        removing = self.darts > 0 and area is not None and (area < 0.85 * self.area_vs_empty or empty_now)
        burst_frames, burst_peak, burst_ready = self._burst_frames, self._burst_peak, self._burst_ready
        self._burst_frames = 0
        self._burst_peak = 0.0
        self._burst_ready = False
        if not lines and not removing:
            # Neither the impact shift nor the stand springing back is a bounce.
            if (burst_ready and not self.shifts and not self._burst_shifted
                    and self.darts < 3 and 1 <= burst_frames <= BOUNCE_MAX_FRAMES
                    and MOTION_FRACTION < burst_peak <= BOUNCE_MAX_FRACTION
                    and not differs):
                self._look(frames, masks, sightings, "bounce")
                return [{"type": "bounce"}]
            if not differs and not self.pulling:
                self.hand = False  # it came and went, and the darts are as they were
            if any(px >= detect.MIN_PART_AREA for px in areas.values()):
                self._unseen(frames, masks, "nothing dart-shaped")
            # Follow slow light drift. But if something was taken into ref
            # without being scored (see below), the board may not be empty:
            # check once per still spell before calling this picture "empty",
            # or a takeout would never be seen again.
            if self.darts == 0 and (self.clean or (self.stable == self.stable_frames and self._looks_empty(frames))):
                self.ref = self.empty = dict(frames)
                self.clean = True
            return []

        # Something changed and is now still. Dart added, or dart(s) removed?
        prev_area, self.area_vs_empty = self.area_vs_empty, area
        look = self._look(frames, masks, sightings)
        look.update(area=area, prev_area=prev_area)
        self.ref = dict(frames)
        self.changed_at = None
        self.stable = 0
        self.clean = False

        unit = min(detect.min_dart_area(m.shape) for m in masks.values())
        if removing:
            nothing = unit * len(frames)
            # The empty picture can be wrong (taken with a dart in the board),
            # and then pulling the darts never looks empty. But the board being
            # exactly as it was after the last pull-out, with darts thrown in
            # between, is the empty board; that picture replaces the wrong one.
            # Also accept `_looks_empty(frames)` when all darts are gone but
            # slight light/board shift left scattered speckle above `nothing`.
            if (area < nothing or empty_now or self._looks_empty(frames)
                    or (self.low is not None and self.since_low >= HEAL_AFTER
                        and self._area(self.low, frames) < nothing)):
                return self._taken_out(frames, look)
            self.low, self.since_low = dict(frames), 0
            self.darts = max(0, self.darts - 1)  # one fell out or was pulled
            self.pulling = True
            look["outcome"] = "removed"
            events = [{"type": "removed"}]
            if self.occluded and len(frames) >= 2:
                rem_masks = {c: self._diff(c, self.empty[c], f)
                             for c, f in frames.items() if c in self.empty and c in self.H}
                rem_sightings = {c: (detect.find_dart(m, self.H[c],
                                                      detect.diff_strength(self.empty[c], frames[c]) if self.steady else None,
                                                      after=frames[c] if self.use_nn else None)
                                     if cv2.countNonZero(m) >= detect.min_dart_area(m.shape) else None)
                                 for c, m in rem_masks.items()}
                rem_lines = [s for s in rem_sightings.values() if s is not None]
                if len(rem_lines) >= 2:
                    found = detect.locate(rem_lines)
                    if found is not None:
                        (rx, ry), rconf = found
                        # Not one that was scored already, nor what a hand or the light left behind.
                        fresh = all(math.hypot(rx - x, ry - y) > SAME_DART for x, y in self.scored)
                        whole = sum(s.area for s in rem_lines) >= self._left_over()
                        if fresh and whole and min(np.linalg.norm(np.array([rx, ry]) - s.tip) for s in rem_lines) <= MAX_TIP_GAP:
                            self.occluded = False
                            self.darts += 1
                            self.since_low += 1
                            self.scored.append((float(rx), float(ry)))
                            rev_ev = {"type": "dart", "x": round(float(rx), 1), "y": round(float(ry), 1),
                                      "confidence": rconf, "cameras": len(rem_lines), "revealed": True,
                                      **board.score(rx, ry)}
                            rev_look = self._look(frames, rem_masks, rem_sightings, "dart")
                            rev_look["event"] = rev_ev
                            events.append(rev_ev)
            return events

        # A dart that is really there is seen by more than one camera. A change
        # in just one is the camera or board still shaking from the last dart,
        # a shadow, or a hand leaving: scoring it would log a miss (the "dart"
        # lands wherever that one camera's scraps point) and use up a throw.
        # The new picture is already the reference, so it is simply absorbed.
        if len(masks) >= 2 and len(lines) < 2:
            self.occluded = True
            look["outcome"] = "one camera only"
            return []
        # A new dart adds to what differs from the empty board. A dart sagging,
        # or wires glinting, changes the pictures without adding anything.
        if area - prev_area < unit * len(lines):
            look["outcome"] = "nothing new"
            return []
        found = detect.locate(lines)
        if found is None:
            look["outcome"] = "no position"
            return []
        (x, y), conf = found
        # Lines through scraps cross anywhere. A real dart is scored near where
        # at least one camera saw its point.
        if min(np.linalg.norm(np.array([x, y]) - s.tip) for s in lines) > MAX_TIP_GAP:
            look["outcome"] = "tips disagree"
            return []
        self.darts += 1
        self.since_low += 1
        self.occluded = self.pulling = self.hand = False
        self.sizes.append(sum(s.area for s in lines))
        self.scored.append((float(x), float(y)))
        look["outcome"] = "dart"
        look["event"] = {"type": "dart", "x": round(float(x), 1), "y": round(float(y), 1),
                         "confidence": conf, "cameras": len(lines), **board.score(x, y)}
        if len(lines) == 1:
            # One camera can't cross lines: say how sure it is of each bed, so
            # the app can ask the player when it isn't.
            cam = next(c for c, s in sightings.items() if s is not None)
            odds = detect.bed_odds(lines[0], self.H[cam])
            look["event"].update(odds=odds, confidence=odds[0]["p"])
        return [look["event"]]
