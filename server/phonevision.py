# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only

"""The vision calls a phone makes when it scores with its own camera.

A phone's browser runs this file, and the rest of the vision code, in Python
inside the page (Pyodide, see web/vision-worker.js). Pictures come as the RGBA
bytes a canvas gives; answers go back as plain dicts and lists, ready to post
to the page. Nothing here touches a camera, a file or the network, so it is
tested on drawn pictures like the rest (python -m tests.test_phonevision).

One phone is one camera.
"""
import base64

import cv2
import numpy as np

from . import autocalib, board, calib, camhealth, tracker

CAMERA = 0  # its number, as the cameras' computer numbers them: reports say "Camera 1" (report.py)
MOVED_PX = 3.0   # rings' edges further than this from where the calibration puts them: the phone moved
MIN_EDGES = 40   # of up to 320 ring edges; fewer found and the board isn't where it was

# The setup check once the board is found (checks()). It still scores past
# these, worse: the player is told, and can go on anyway.
DARK = 110        # the board's middle brightness (0-255) below this: too dark. Sam's lit board reads
                  # about 195; a player's lit by one lamp off to the side (2026-11-24) about 80
SMALL = 0.45      # px per mm, where the board is seen least well, below this: too far away. Sam's
                  # webcams see about 0.7, so a double (8 mm) is under 4 px across below this
STEEP = 65        # degrees round from straight on, past this: the board is seen too edge on

CHECKS = {
    "dark": "The board is too dark for the camera to see darts well. Turn on a light that shines "
            "on the board, or bring a lamp nearer, then find the board again.",
    "small": "The board is small in the picture. Move the phone closer, or turn it sideways, so "
             "the board fills more of the picture.",
    "steep": "The phone is too far round to the side, so the board looks thin. Move it nearer the "
             "front: about halfway between straight on and side on.",
}

REPORTS = "/tmp/reports"  # in the browser's own file system; packed and sent, then gone

_tracker: tracker.Tracker | None = None
_calibration: dict | None = None
_last: np.ndarray | None = None  # the newest picture, for a report's "now"


def _picture(rgba, w: int, h: int) -> np.ndarray:
    if hasattr(rgba, "to_py"):  # a JavaScript array, as Pyodide hands it over
        rgba = rgba.to_py()
    return cv2.cvtColor(np.frombuffer(rgba, np.uint8).reshape(h, w, 4), cv2.COLOR_RGBA2BGR)


def calibrate(rgba, w: int, h: int, twenty=None) -> dict:
    """Find the board in a picture of it, empty. `twenty` is any pixel in the
    20. Answers {"ok": True, "calibration": ...} with the calibration as
    config.json keeps a camera's, or {"ok": False, "reason": ...} for the player."""
    img = _picture(rgba, w, h)
    try:
        found = autocalib.detect(img, None if twenty is None else tuple(twenty))
    except autocalib.Failed as e:
        return {"ok": False, "reason": str(e)}
    # The picture goes with it (small, grey): later pictures are lined up
    # with this one, so a phone a few px from where it was still scores right.
    ok, jpg = cv2.imencode(".jpg", tracker.small_grey(img), [cv2.IMWRITE_JPEG_QUALITY, 80])
    return {"ok": True, "calibration": {**found.saved(), **({"anchor": base64.b64encode(jpg.tobytes()).decode()} if ok else {})},
            "checks": [{"kind": k, "text": CHECKS[k]} for k in checks(img, found.view())]}


def checks(img, view: calib.View) -> list[str]:
    """What about the picture will cost darts: "dark", "small", "steep" (see
    CHECKS), from the picture the board was found in."""
    a = np.radians(np.arange(0, 360, 6))
    ring = np.stack([np.sin(a), -np.cos(a)], 1)
    outline = view.to_picture(ring * board.R_DOUBLE_OUT).astype(np.int32)
    inside = np.zeros(img.shape[:2], np.uint8)
    cv2.fillPoly(inside, [outline], 255)
    bright = cv2.cvtColor(img, cv2.COLOR_BGR2HSV)[..., 2][inside > 0]

    def stretch(mm):
        """How many px one mm becomes there, the most and the least, by direction."""
        p = view.to_picture([mm, mm + (1.0, 0.0), mm + (0.0, 1.0)])
        return np.linalg.svd(np.stack([p[1] - p[0], p[2] - p[0]], 1), compute_uv=False)

    most, least = stretch(np.zeros(2))
    worst = min(stretch(m)[1] for m in np.concatenate([ring * 100, ring * board.R_DOUBLE_OUT]))
    found = []
    if bright.size and np.median(bright) < DARK:
        found.append("dark")
    if worst < SMALL:
        found.append("small")
    if np.degrees(np.arccos(min(1.0, least / most))) > STEEP:
        found.append("steep")
    return found


def _anchor(calibration: dict):
    """The picture a calibration was made from, as calibrate() packed it; None
    for one saved before pictures were kept, or that can't be read."""
    try:
        return cv2.imdecode(np.frombuffer(base64.b64decode(calibration["anchor"]), np.uint8), cv2.IMREAD_GRAYSCALE)
    except (KeyError, TypeError, ValueError, cv2.error):
        return None


def start(calibration: dict) -> None:
    """Start watching with this calibration. The next picture is taken as the
    empty board."""
    global _tracker, _calibration
    anchor = _anchor(calibration)
    # use_nn=False: the phone gets only VISION_FILES (server/version.py), so it
    # has neither detect_nn nor the pose model; it finds darts the classic way.
    _tracker = tracker.Tracker({CAMERA: calib.view(calibration)}, steady=True,
                               anchors={} if anchor is None else {CAMERA: anchor}, use_nn=False)
    _calibration = {k: v for k, v in calibration.items() if k != "anchor"}  # as reports carry it


def stop() -> None:
    global _tracker
    _tracker = None


def restart() -> None:
    """Forget what the board looked like (the page was hidden and the camera
    stopped): the next picture is the empty board again."""
    if _tracker is not None:
        _tracker.reset()


def feed(rgba, w: int, h: int) -> list[dict]:
    """One picture from the camera: what happened, as /ws would say it."""
    global _last
    if _tracker is None:
        return []
    _last = _picture(rgba, w, h)
    events = _tracker.update({CAMERA: _last})
    if not events and _tracker.stable >= tracker.STABLE_FRAMES:
        # Nothing to say, but the picture has settled: the page counts on
        # hearing this, to tell a picture that never settles (autofocus
        # hunting, a flickering light) from a quiet board.
        return [{"type": "still"}]
    return events


def darts_in() -> int:
    """How many darts the tracker thinks are in the board. The page goes by
    this rather than counting events: the tracker can start again by itself
    (someone stood in front of it for a while) without saying so."""
    return _tracker.darts if _tracker is not None else 0


def still_matches(rgba, w: int, h: int, calibration: dict) -> bool:
    """Is the board still where the calibration says? The coloured rings'
    edges are looked for near where they should be; a knocked phone finds
    them somewhere else, or not at all. While watching with the calibration's
    own picture, the question is whether this one can be laid over it: a
    stand shaken a few px by the darts has not moved."""
    view = calib.view(calibration)
    img = _picture(rgba, w, h)
    if _tracker is not None and CAMERA in _tracker.given:
        return _tracker._warp(CAMERA, img) is not None
    if view.lens:
        img = cv2.remap(img, *calib.straighten_maps(view.lens, (w, h)), cv2.INTER_LINEAR)
    px, mm = autocalib._band_edges(autocalib._lab_a(img), view.H)
    if len(px) < MIN_EDGES:
        return False
    expected = autocalib._apply(np.linalg.inv(view.H), mm)
    return float(np.sqrt(np.mean(np.sum((expected - px) ** 2, axis=1)))) < MOVED_PX


def check_drift(rgba, w: int, h: int, calibration: dict) -> dict:
    """Measure how far the empty board has drifted from the calibration's anchor
    picture, using the same ECC thresholds as server/camhealth.py."""
    anchor = _anchor(calibration)
    if anchor is None:
        ok = still_matches(rgba, w, h, calibration)
        return {
            "ok": ok,
            "status": "ok" if ok else "knocked",
            "reason": None if ok else "lost",
            "shift_mm": None,
            "rotation_deg": None,
            "frac": None,
        }
    img = _picture(rgba, w, h)
    got = camhealth.measure(anchor, img, calib.view(calibration))
    if got is None or got["match"] < tracker.STEADY_MATCH:
        return {"ok": False, "status": "knocked", "reason": "lost", "shift_mm": None, "rotation_deg": None, "frac": None}
    if got["match"] < camhealth.CHECK_MATCH:
        return {"ok": True, "status": "uncertain", "shift_mm": got["shift_mm"], "rotation_deg": got["rotation_deg"], "frac": got["frac"]}
    if got["frac"] > camhealth.FAR_FRAC:
        return {"ok": False, "status": "knocked", "reason": "moved_far", "shift_mm": got["shift_mm"], "rotation_deg": got["rotation_deg"], "frac": got["frac"]}
    if got["frac"] > camhealth.MOVED_FRAC or abs(got["rotation_deg"]) > camhealth.MOVED_DEG:
        return {"ok": False, "status": "shifted", "reason": "moved", "shift_mm": got["shift_mm"], "rotation_deg": got["rotation_deg"], "frac": got["frac"]}
    return {"ok": True, "status": "ok", "shift_mm": got["shift_mm"], "rotation_deg": got["rotation_deg"], "frac": got["frac"]}


def realign(rgba, w: int, h: int, calibration: dict) -> dict:
    """Re-find the empty board automatically after a small shift, using the
    previous calibration's outer single-20 position so the player does not need
    to tap the 20 again."""
    img = _picture(rgba, w, h)
    try:
        approx_twenty = tuple(float(v) for v in calib.view(calibration).to_picture([board.polar(0, 130)])[0])
        found = autocalib.detect(img, approx_twenty)
    except (autocalib.Failed, KeyError, TypeError, ValueError, cv2.error) as e:
        return {"ok": False, "reason": str(e)}
    ok, jpg = cv2.imencode(".jpg", tracker.small_grey(img), [cv2.IMWRITE_JPEG_QUALITY, 80])
    new_cal = {**found.saved(), **({"anchor": base64.b64encode(jpg.tobytes()).decode()} if ok else {})}
    start(new_cal)
    return {"ok": True, "calibration": new_cal, "lines": outline(new_cal)}


def outline(calibration: dict) -> list[list[list[float]]]:
    """Where the board's rings and wires are in the picture (px), to draw over
    it so the player can see the board was found right: six rings (bull out to
    the outer double wire), then the twenty wires between the numbers."""
    view = calib.view(calibration)
    rings = [[board.polar(a, r) for a in range(0, 361, 3)]
             for r in (board.R_BULL, board.R_OUTER_BULL, board.R_TRIPLE_IN, board.R_TRIPLE_OUT,
                       board.R_DOUBLE_IN, board.R_DOUBLE_OUT)]
    wires = [[board.polar(9 + 18 * i, r) for r in np.linspace(board.R_OUTER_BULL, board.R_DOUBLE_OUT, 12)]
             for i in range(20)]
    return [np.round(view.to_picture(line), 1).tolist() for line in rings + wires]


def report(app: dict, expected: str = "", note: str = "") -> dict:
    """A problem report of what the camera saw (report.py's folder), packed as
    the site takes them (reportsync.py): {"id", "zip"}. Made only when the
    player taps Report; the page sends it to their account."""
    from pathlib import Path
    from . import report as reports, reportsync
    if _tracker is None or _last is None:
        raise ValueError("The phone camera isn't watching the board.")
    root = Path(REPORTS)
    made = reports.save(reports.snapshot(_tracker, _tracker.line_up({CAMERA: _last})), {str(CAMERA): _calibration},
                        app=app, root=root)
    if expected or note:
        reports.annotate_report(made["id"], expected, note, root=root)
    folder = root / made["id"]
    packed = reportsync.pack(folder, "all")
    for p in folder.iterdir():
        p.unlink()
    folder.rmdir()
    return {"id": made["id"], "zip": packed}
