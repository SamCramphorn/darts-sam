# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only

"""Test the calls a phone's browser makes (server/phonevision.py) on a drawn
phone's picture: find the board, score a dart, notice the phone was knocked.

  python -m tests.test_phonevision
"""
import json
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

import cv2
import numpy as np

from server import board, phonevision
from server.version import VISION_FILES
from tests.test_calib import K, camera, render
from tests.test_vision import H, W, dart_at, project

P = camera(angle=30, radius=330, height=120)
RNG = np.random.default_rng(11)


def picture(darts=()):
    """What the phone sees, as the RGBA bytes a browser canvas gives."""
    img = render(P, RNG)
    for tip, tail in darts:
        a, b = project(P, tip), project(P, tail)
        mid = a + (b - a) * 0.55
        cv2.line(img, tuple(map(int, a)), tuple(map(int, mid)), (150, 150, 160), 5, cv2.LINE_AA)
        cv2.line(img, tuple(map(int, mid)), tuple(map(int, b)), (60, 90, 240), 9, cv2.LINE_AA)
    return cv2.cvtColor(img, cv2.COLOR_BGR2RGBA).tobytes()


def twenty():
    return tuple(float(v) for v in project(P, np.array([*board.polar(3, 60), 0.0])))


def calibrated():
    found = phonevision.calibrate(picture(), W, H, twenty())
    assert found["ok"], found
    return found["calibration"]


def test_calibrate():
    cal = calibrated()
    assert cal["size"] == [W, H], cal
    json.dumps(cal)  # kept in the account's settings


def test_calibrate_fails_with_a_reason():
    blank = np.full((H, W, 4), 90, np.uint8).tobytes()
    found = phonevision.calibrate(blank, W, H, None)
    assert found["ok"] is False and found["reason"], found


def test_takes_a_browser_array():
    """In the browser a picture arrives as a JavaScript array, which Pyodide
    hands over as an object with to_py() (giving a memoryview)."""
    class FromJs:
        def __init__(self, b): self.b = b
        def to_py(self): return memoryview(self.b)
    found = phonevision.calibrate(FromJs(picture()), W, H, twenty())
    assert found["ok"], found


def test_nothing_before_start():
    phonevision.stop()
    assert phonevision.feed(picture(), W, H) == []


def test_scores_a_dart():
    phonevision.start(calibrated())
    events = []
    for _ in range(5):
        events += phonevision.feed(picture(), W, H)
    for _ in range(5):
        events += phonevision.feed(picture([dart_at(0, 60)]), W, H)
    darts = [e for e in events if e["type"] == "dart"]
    assert len(darts) == 1, events
    assert phonevision.darts_in() == 1  # the page goes by this, not its own count
    assert darts[0]["seg"] == 20 and darts[0]["odds"], darts
    json.dumps(events)  # posted from the worker as is


def shifted(rgba: bytes, dx: float, dy: float) -> bytes:
    """The same picture from a phone that has moved a little on its stand."""
    img = np.frombuffer(rgba, np.uint8).reshape(H, W, 4)
    return cv2.warpAffine(img, np.float32([[1, 0, dx], [0, 1, dy]]), (W, H), borderMode=cv2.BORDER_REPLICATE).tobytes()


def test_scores_a_dart_when_the_phone_has_shifted():
    """A dart's thump, or a finger on the screen, leaves the phone a few px
    from where the board was found (reported 2026-11-21: no dart was ever
    counted, as the whole board looked changed). The dart is still scored, and
    where it would have been with the phone unmoved."""
    cal = calibrated()
    assert cal["anchor"], "the picture the board was found in goes with the calibration"
    phonevision.start(cal)
    for _ in range(5):
        phonevision.feed(picture(), W, H)
    want = [e for _ in range(5) for e in phonevision.feed(picture([dart_at(0, 60)]), W, H) if e["type"] == "dart"]
    assert len(want) == 1, want

    phonevision.start(cal)
    events = []
    for _ in range(5):
        events += phonevision.feed(shifted(picture(), 9, -7), W, H)  # moved before the first picture, too
    for _ in range(5):
        events += phonevision.feed(shifted(picture([dart_at(0, 60)]), -6, 5), W, H)
    for _ in range(5):
        events += phonevision.feed(shifted(picture([dart_at(0, 60)]), 4, 8), W, H)  # and again: nothing new
    darts = [e for e in events if e["type"] == "dart"]
    assert len(darts) == 1 and phonevision.darts_in() == 1, events
    assert darts[0]["seg"] == 20, darts
    assert np.hypot(darts[0]["x"] - want[0]["x"], darts[0]["y"] - want[0]["y"]) < 2.0, (darts, want)
    # Shaken is not knocked; pointing somewhere else is.
    assert phonevision.still_matches(shifted(picture(), 9, -7), W, H, cal)
    assert not phonevision.still_matches(shifted(picture(), 90, -70), W, H, cal)


def tipped(dx_deg, dy_deg, dz_deg):
    """The phone's camera turned a little on its stand: the board's perspective
    changes, not only its place in the picture."""
    M = np.linalg.inv(K) @ P
    R, t = M[:, :3], M[:, 3]
    C = -R.T @ t
    R2 = cv2.Rodrigues(np.radians([dx_deg, dy_deg, dz_deg]))[0] @ R
    return K @ np.hstack([R2, (-R2 @ C).reshape(3, 1)])


def real_picture(cam, darts=()):
    """A dart as a phone sees one: a thin steel point that hardly shows on a
    cream bed, then barrel, shaft and a big flight."""
    img = render(cam, RNG)
    for tip, tail in darts:
        at = lambda f: tuple(int(round(v)) for v in project(cam, tip + (tail - tip) * f))
        cv2.line(img, at(0.0), at(0.2), (175, 175, 180), 2, cv2.LINE_AA)
        cv2.line(img, at(0.2), at(0.45), (90, 95, 100), 6, cv2.LINE_AA)
        cv2.line(img, at(0.45), at(0.75), (200, 60, 40), 3, cv2.LINE_AA)
        cv2.line(img, at(0.75), at(1.0), (220, 80, 40), 16, cv2.LINE_AA)
    return cv2.cvtColor(img, cv2.COLOR_BGR2RGBA).tobytes()


def test_tipped_phone_finds_the_point():
    """Each dart tips the phone a little further on its stand (about a degree),
    and the steel point is thin: each dart is still found, to within a few mm
    of its point, not where the barrel starts (2026-11-25: darts given to the
    wrong bed, the phone asking 20 or 1 for a dart in the middle of the 20)."""
    found = phonevision.calibrate(real_picture(P), W, H, twenty())
    assert found["ok"], found
    phonevision.start(found["calibration"])
    poses = [(0, 0, 0), (0.4, -0.3, 0.2), (-0.5, 0.6, -0.4), (0.9, 0.2, 0.5)]
    throws = [(-20.0, 60.0), (45.0, 100.0), (-80.0, -30.0)]  # 5, near the treble 1, 8
    darts = []
    for _ in range(5):
        phonevision.feed(real_picture(tipped(*poses[0])), W, H)
    for (x, y), pose in zip(throws, poses[1:]):
        darts.append((np.array([x, y, 0.0]), np.array([x + 10, y + 25, 140.0])))
        events = []
        for _ in range(5):
            events += phonevision.feed(real_picture(tipped(*pose), darts), W, H)
        got = [e for e in events if e["type"] == "dart"]
        assert len(got) == 1, (x, y, events)
        assert np.hypot(got[0]["x"] - x, got[0]["y"] - y) < 5.0, (x, y, got)
        assert (got[0]["seg"], got[0]["mult"]) == (board.score(x, y)["seg"], board.score(x, y)["mult"]), (x, y, got)
    phonevision.stop()


def test_an_old_calibration_still_scores():
    """One saved before pictures were kept: the first still picture stands in."""
    cal = {k: v for k, v in calibrated().items() if k != "anchor"}
    phonevision.start(cal)
    events = []
    for _ in range(5):
        events += phonevision.feed(picture(), W, H)
    for _ in range(5):
        events += phonevision.feed(shifted(picture([dart_at(0, 60)]), -6, 5), W, H)
    assert [e["seg"] for e in events if e["type"] == "dart"] == [20], events


def test_restart_forgets_the_board():
    phonevision.start(calibrated())
    for _ in range(5):
        phonevision.feed(picture([dart_at(0, 60)]), W, H)
    phonevision.restart()
    # After a restart the picture it sees first is the empty board, even with a
    # dart in it: nothing is scored for what was there already.
    events = []
    for _ in range(6):
        events += phonevision.feed(picture([dart_at(0, 60)]), W, H)
    assert not [e for e in events if e["type"] == "dart"], events


def test_says_when_the_picture_is_still():
    """The page needs to know the picture settles at all (autofocus hunting or
    a flickering light never does): a still board says "still"."""
    phonevision.start(calibrated())
    said = [phonevision.feed(picture(), W, H) for _ in range(5)]
    assert said[-1] == [{"type": "still"}], said
    moving = [phonevision.feed(picture([dart_at(0, 60)] if i % 2 else []), W, H) for i in range(6)]
    assert not any({"type": "still"} in s for s in moving[1:]), moving


def test_outline_sits_on_the_board():
    """The lines drawn over the phone's picture to show where it found the
    board: rings and wires, in the picture's pixels, where the board really is."""
    cal = calibrated()
    lines = phonevision.outline(cal)
    json.dumps(lines)
    assert len(lines) == 6 + 20, len(lines)  # six rings, twenty wires
    double_out = lines[5]
    truth = [project(P, np.array([*board.polar(a, board.R_DOUBLE_OUT), 0.0])) for a in (0, 90, 180, 270)]
    for t in truth:
        assert min(np.hypot(x - t[0], y - t[1]) for x, y in double_out) < 6, t


def test_report_replays():
    """A problem report from the phone is a report like any other: packed as the
    site takes them, and server.replay finds the same dart in it again."""
    import contextlib, io, tempfile
    from pathlib import Path
    from server import replay, reportsync
    phonevision.start(calibrated())
    for _ in range(5):
        phonevision.feed(picture(), W, H)
    for _ in range(5):
        phonevision.feed(picture([dart_at(0, 60)]), W, H)
    made = phonevision.report({"game": "x01"}, "T20")
    assert made["id"] and isinstance(made["zip"], bytes), made.keys()
    with tempfile.TemporaryDirectory() as tmp:
        folder = Path(tmp) / made["id"]
        reportsync.unpack(made["zip"], folder)
        rep = json.loads((folder / "report.json").read_text())
        assert rep["expected"] == "T20" and rep["app"] == {"game": "x01"}, rep.keys()
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            replay.replay(folder)
        assert "now 20 (" in out.getvalue(), out.getvalue()


def test_still_matches():
    cal = calibrated()
    roll = lambda px: np.roll(np.frombuffer(picture(), np.uint8).reshape(H, W, 4), px, axis=1).tobytes()
    # Not watching: the rings must be where the calibration put them.
    phonevision.stop()
    assert phonevision.still_matches(picture(), W, H, cal)
    assert not phonevision.still_matches(roll(40), W, H, cal)
    # Watching: a phone that slid 40 px is lined back up and goes on scoring;
    # one moved a long way was knocked.
    phonevision.start(cal)
    assert phonevision.still_matches(roll(40), W, H, cal)
    assert not phonevision.still_matches(roll(150), W, H, cal)
    phonevision.stop()


def test_check_drift_ok_uncertain_shifted_and_knocked():
    from server import camhealth, tracker
    cal = calibrated()
    # Unmoved empty board -> ok
    ok = phonevision.check_drift(picture(), W, H, cal)
    assert ok["ok"] is True and ok["status"] == "ok", ok
    assert isinstance(ok["shift_mm"], (int, float)) and isinstance(ok["rotation_deg"], (int, float)), ok

    # Moderate shift (~25 px: > MOVED_FRAC and < FAR_FRAC) -> shifted
    sh = phonevision.check_drift(shifted(picture(), 25, -15), W, H, cal)
    assert sh["ok"] is False and sh["status"] == "shifted" and sh["reason"] == "moved", sh
    assert isinstance(sh["shift_mm"], (int, float)) and isinstance(sh["rotation_deg"], (int, float)), sh

    # Large knock (~150 px) or blank frame -> knocked
    far = phonevision.check_drift(shifted(picture(), 150, -120), W, H, cal)
    assert far["ok"] is False and far["status"] == "knocked", far
    blank = np.full((H, W, 4), 90, np.uint8).tobytes()
    lost = phonevision.check_drift(blank, W, H, cal)
    assert lost["ok"] is False and lost["status"] == "knocked" and lost["reason"] == "lost", lost

    # Threshold precedence: STEADY_MATCH <= match < CHECK_MATCH must return uncertain even with large frac
    orig_measure = camhealth.measure
    try:
        camhealth.measure = lambda a, f, v: {
            "match": (tracker.STEADY_MATCH + camhealth.CHECK_MATCH) / 2,
            "frac": camhealth.FAR_FRAC + 0.1,
            "shift_mm": 45.0,
            "rotation_deg": 4.2,
        }
        unc = phonevision.check_drift(picture(), W, H, cal)
        assert unc["ok"] is True and unc["status"] == "uncertain", unc
    finally:
        camhealth.measure = orig_measure

    # Fallback when calibration has no anchor
    no_anchor = {k: v for k, v in cal.items() if k != "anchor"}
    phonevision.stop()
    fb_ok = phonevision.check_drift(picture(), W, H, no_anchor)
    assert fb_ok["ok"] is True and fb_ok["status"] == "ok", fb_ok


def test_realign_recovers_shifted_board():
    cal = calibrated()
    dx, dy = 25, -18
    got = phonevision.realign(shifted(picture(), dx, dy), W, H, cal)
    assert got["ok"] is True, got
    assert got["calibration"]["anchor"], got["calibration"].keys()
    assert len(got["lines"]) == 6 + 20, len(got["lines"])
    json.dumps(got)  # posted from the worker as is

    # Subsequent feed() with a dart in the shifted view scores the exact bed (20)
    events = []
    for _ in range(5):
        events += phonevision.feed(shifted(picture(), dx, dy), W, H)
    for _ in range(5):
        events += phonevision.feed(shifted(picture([dart_at(0, 60)]), dx, dy), W, H)
    darts = [e for e in events if e["type"] == "dart"]
    assert len(darts) == 1 and darts[0]["seg"] == 20, events
    phonevision.stop()

    # Blank / obstructed image fails cleanly with a reason
    blank = np.full((H, W, 4), 90, np.uint8).tobytes()
    bad = phonevision.realign(blank, W, H, cal)
    assert bad["ok"] is False and bad["reason"], bad


ROOT = Path(__file__).resolve().parent.parent

# The phone's own Python: only the files the server sends it, as a package.
ON_THE_PHONE = """
import json, pathlib, sys
here = pathlib.Path(sys.argv[1])
sys.path.insert(0, str(here))
from server import phonevision
assert pathlib.Path(phonevision.__file__).parent == here / "server", phonevision.__file__
w, h = int(sys.argv[2]), int(sys.argv[3])
phonevision.start(json.loads((here / "cal.json").read_text()))
events = []
for name in ["empty"] * 5 + ["dart"] * 5:
    events += phonevision.feed((here / name).read_bytes(), w, h)
print(json.dumps(events))
"""


def test_scores_a_dart_with_only_the_files_a_phone_gets():
    """A phone runs only VISION_FILES (web/vision-worker.js fetches them into
    Pyodide), so anything else they import is missing there. Since 2.0 detect
    imported the dart pose model's code, which the phone never gets, and the
    phone scored nothing (the test above has the whole server to hand)."""
    with tempfile.TemporaryDirectory(dir=ROOT / "tests", prefix=".phone-") as tmp:
        here = Path(tmp)
        (here / "server").mkdir()
        (here / "server" / "__init__.py").write_text("")
        for name in VISION_FILES:
            shutil.copy(ROOT / "server" / f"{name}.py", here / "server")
        (here / "cal.json").write_text(json.dumps(calibrated()))
        (here / "empty").write_bytes(picture())
        (here / "dart").write_bytes(picture([dart_at(0, 60)]))
        (here / "phone.py").write_text(ON_THE_PHONE)
        done = subprocess.run([sys.executable, "-I", str(here / "phone.py"), str(here), str(W), str(H)],
                              cwd=here, capture_output=True, text=True, timeout=120)
    assert done.returncode == 0, done.stderr
    darts = [e for e in json.loads(done.stdout) if e["type"] == "dart"]
    assert len(darts) == 1 and darts[0]["seg"] == 20, darts


def test_the_phone_is_sent_the_files_it_fetches():
    """The worker's list and the server's must match: a file only one of them
    names is never fetched, or never served."""
    worker = (ROOT / "web" / "vision-worker.js").read_text(encoding="utf-8")
    files = re.search(r"^const FILES = \[(.*?)\];", worker, re.M)
    assert files, "web/vision-worker.js has no FILES list"
    assert re.findall(r"'(\w+)'", files.group(1)) == list(VISION_FILES), files.group(0)


# ---------- the setup check after the board is found ----------
GOOD = camera(angle=30, radius=250, height=420)  # 31° round from straight on, the board filling the picture


def found_with(P, dim=1.0):
    img = (render(P, np.random.default_rng(3)) * dim).astype(np.uint8)
    tw = tuple(float(v) for v in project(P, np.array([*board.polar(3, 60), 0.0])))
    found = phonevision.calibrate(cv2.cvtColor(img, cv2.COLOR_BGR2RGBA).tobytes(), W, H, tw)
    assert found["ok"], found
    return [c["kind"] for c in found["checks"]], found


def test_a_good_setup_passes_the_checks():
    kinds, found = found_with(GOOD)
    assert kinds == [], found["checks"]


def test_a_dark_board_is_too_dark():
    """A player's board lit by one lamp off to the side (2026-11-24) read about
    80 of 255 in the middle of its brightness; a well lit one about 195."""
    kinds, found = found_with(GOOD, dim=0.45)
    assert kinds == ["dark"], found["checks"]
    assert "light" in found["checks"][0]["text"]
    json.dumps(found)  # posted from the worker as is


def test_a_phone_far_round_the_side_is_too_steep():
    kinds, _ = found_with(camera(angle=30, radius=520, height=200))  # 69°
    assert "steep" in kinds, kinds


def test_a_far_away_board_is_too_small():
    kinds, _ = found_with(P)  # the drawn phone: 70° round and the board small
    assert "small" in kinds, kinds


def main():
    test_calibrate()
    test_calibrate_fails_with_a_reason()
    test_takes_a_browser_array()
    test_nothing_before_start()
    test_scores_a_dart()
    test_scores_a_dart_when_the_phone_has_shifted()
    test_tipped_phone_finds_the_point()
    test_an_old_calibration_still_scores()
    test_restart_forgets_the_board()
    test_says_when_the_picture_is_still()
    test_outline_sits_on_the_board()
    test_report_replays()
    test_still_matches()
    test_check_drift_ok_uncertain_shifted_and_knocked()
    test_realign_recovers_shifted_board()
    test_the_phone_is_sent_the_files_it_fetches()
    test_scores_a_dart_with_only_the_files_a_phone_gets()
    test_a_good_setup_passes_the_checks()
    test_a_dark_board_is_too_dark()
    test_a_phone_far_round_the_side_is_too_steep()
    test_a_far_away_board_is_too_small()
    print("OK")


if __name__ == "__main__":
    main()
