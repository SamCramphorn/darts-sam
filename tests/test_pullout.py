# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only

"""A new dart, darts pulled out by hand, or a dart that dropped out by itself?

server.replay finds darts again in saved reports, but not this: it depends on
what went before. Here the tracker runs over pictures recorded on a real board
(tests/frames/pullout, 29 Dec 2026, from two problem reports: the board only,
at half size): the empty board, one dart in, two darts in, and the board just
after a pull-out. Nobody's hand is in them, so an arm is painted on, covering
about as much of the picture as a real one did (0.13 of it).

The pictures are not in the published code: without them only the phone's test runs.

  python -m tests.test_pullout
"""
import json
from pathlib import Path

import cv2
import numpy as np

from server import calib, phonevision
from server.tracker import HAND_FRACTION, STABLE_FRAMES, Tracker

FRAMES = Path(__file__).resolve().parent / "frames" / "pullout"
HAVE_FRAMES = FRAMES.is_dir()
CAL = json.loads((FRAMES / "calibration.json").read_text()) if HAVE_FRAMES else {}
PULLED, DROPPED = {"type": "takeout"}, {"type": "takeout", "hand": False}


def recorded(name):
    """What the three cameras saw, at the size they were calibrated at."""
    out = {}
    for c, p in CAL.items():
        img = cv2.imread(str(FRAMES / f"{name}-{c}.jpg"))
        assert img is not None, f"missing recorded picture {name}-{c}.jpg"
        out[int(c)] = cv2.resize(img, tuple(p["size"]), interpolation=cv2.INTER_LINEAR)
    return out


PICS = {n: recorded(n) for n in ("empty", "one", "two", "pulled")} if HAVE_FRAMES else {}


def arm(frames, reach=0.5):
    """An arm in from the side, as far as `reach` of the way across."""
    out = {}
    for c, f in frames.items():
        h, w = f.shape[:2]
        out[c] = f.copy()
        cv2.rectangle(out[c], (0, int(h * .36)), (int(w * reach), int(h * .64)), (120, 150, 200), -1)
    return out


class Board:
    def __init__(self):
        self.tracker = Tracker({int(c): calib.view(p) for c, p in CAL.items()}, use_nn=False)
        self.peak = 0.0

    def show(self, frames, n=STABLE_FRAMES + 3):
        events = []
        for _ in range(n):
            events += self.tracker.update({c: f.copy() for c, f in frames.items()})
            self.peak = max(self.peak, self.tracker._last_motion_frac)
        return events

    def hand(self, frames):
        """A hand comes in over `frames` and moves about: nothing may be said while it does."""
        self.peak = 0.0
        for reach in (0.25, 0.5, 0.4, 0.5):
            assert self.show(arm(frames, reach), 1) == []
        assert self.peak > HAND_FRACTION, self.peak

    def throw(self, *names):
        self.show(PICS["empty"])
        for name in names:
            events = self.show(PICS[name])
            assert [(e["type"], e["seg"], e["mult"]) for e in events] == [("dart", 20, 1)], (name, events)


def test_two_darts_pulled():
    """Also the picture after the pull was taken 40 s later, in slightly different light."""
    for after in ("empty", "pulled"):
        b = Board()
        b.throw("one", "two")
        b.hand(PICS["two"])
        assert b.show(PICS[after]) == [PULLED], after
        assert b.show(PICS[after]) == [] and b.tracker.darts == 0
        assert [e["type"] for e in b.show(PICS["one"])] == ["dart"], "the next visit's first dart"


def test_one_dart_pulled():
    b = Board()
    b.throw("one")
    b.hand(PICS["one"])
    assert b.show(PICS["empty"]) == [PULLED]


def test_two_at_once_need_no_hand():
    """Two darts never drop out in the same moment: too quick a hand to see is still a hand."""
    b = Board()
    b.throw("one", "two")
    assert b.show(PICS["empty"]) == [PULLED]


def test_only_dart_drops_out():
    b = Board()
    b.throw("one")
    b.peak = 0.0
    assert b.show(PICS["empty"]) == [DROPPED]
    assert b.peak < HAND_FRACTION, b.peak
    assert [e["type"] for e in b.show(PICS["one"])] == ["dart"], "the visit goes on"


def test_only_some_pulled():
    b = Board()
    b.throw("one", "two")
    b.hand(PICS["two"])
    assert b.show(PICS["one"]) == [{"type": "removed"}]
    b.hand(PICS["one"])
    assert b.show(PICS["empty"]) == [PULLED], "and then the last one"


def test_both_drop_out_one_after_the_other():
    b = Board()
    b.throw("one", "two")
    assert b.show(PICS["one"]) == [{"type": "removed"}]
    assert b.show(PICS["empty"]) == [DROPPED]


def test_a_hand_that_left_the_darts_alone_is_forgotten():
    b = Board()
    b.throw("one")
    b.hand(PICS["one"])
    assert b.show(PICS["one"]) == []
    assert b.show(PICS["empty"]) == [DROPPED]


def test_nothing_in_the_board():
    b = Board()
    b.throw()
    b.hand(PICS["empty"])
    assert b.show(PICS["empty"]) == []


def test_phone():
    """The phone's own camera runs the same tracker in the browser, one camera and steadied."""
    from tests.test_phonevision import H, W, calibrated, dart_at, picture

    def fed(raw, n=6):
        return [e for _ in range(n) for e in phonevision.feed(raw, W, H) if e["type"] != "still"]

    def reach(raw):
        img = np.frombuffer(raw, np.uint8).reshape(H, W, 4).copy()
        cv2.rectangle(img, (0, int(H * .36)), (W // 2, int(H * .64)), (200, 150, 120, 255), -1)
        return img.tobytes()

    a, b = dart_at(0, 60), dart_at(-60, -20)
    try:
        for by_hand, want in ((True, PULLED), (False, DROPPED)):
            phonevision.start(calibrated())
            fed(picture())
            assert [e["type"] for e in fed(picture([a]))] == ["dart"]
            if by_hand:
                assert [e["type"] for e in fed(picture([a, b]))] == ["dart"]
                assert fed(reach(picture([a, b])), 1) == []
            assert fed(picture()) == [want], by_hand
    finally:
        phonevision.stop()


def main():
    for name, test in list(globals().items()):
        if name.startswith("test_"):
            if not HAVE_FRAMES and name != "test_phone":
                print("skip", name, "(no recorded pictures here)")
                continue
            test()
            print("ok", name)


if __name__ == "__main__":
    main()
