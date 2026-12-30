# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only

"""A USB camera that was knocked is noticed (server/camhealth.py), on pictures
drawn with a known shift. Run: python -m tests.test_camhealth"""
import contextlib
import io
import random
import time

from types import SimpleNamespace
from unittest.mock import patch

import cv2
import numpy as np

from server import app, calib, camhealth
from tests.test_vision import H, W, Rig, dart_at, make_camera, random_dart, render

P = make_camera(30)
VIEW = calib.view(np.linalg.inv(P[:, [0, 1, 3]]))  # picture px -> board mm, from the drawing's own camera
RNG = np.random.default_rng(5)
BASE = render(P, [], RNG)
ANCHOR = camhealth.unpack(camhealth.pack(BASE))


def moved(img, dx=0.0, dy=0.0, deg=0.0):
    M = cv2.getRotationMatrix2D((W / 2, H / 2), deg, 1.0)
    M[:, 2] += (dx, dy)
    return cv2.warpAffine(img, M, (W, H), borderMode=cv2.BORDER_REPLICATE)


def fresh():
    return render(P, [], RNG)  # the same board, new noise


def test_measures_a_known_shift():
    still = camhealth.measure(ANCHOR, fresh(), VIEW)
    assert still["match"] > camhealth.CHECK_MATCH and still["frac"] * W < 1.5 and abs(still["rotation_deg"]) < 0.2, still
    got = camhealth.measure(ANCHOR, moved(fresh(), 20, 8), VIEW)
    assert got["match"] > camhealth.CHECK_MATCH, got
    assert abs(got["frac"] * W - np.hypot(20, 8)) < 2.5, got  # the board's edge moved by that many px
    assert got["shift_mm"] > 3 and abs(got["rotation_deg"]) < 1.0, got
    turned = camhealth.measure(ANCHOR, moved(fresh(), deg=1.5), VIEW)
    assert turned["match"] > camhealth.CHECK_MATCH and abs(turned["rotation_deg"]) > camhealth.MOVED_DEG, turned  # (an oblique camera turns the board more than its own roll)
    # a picture of another size, or none, can't be compared
    assert camhealth.measure(ANCHOR, cv2.resize(BASE, (640, 360)), VIEW) is None
    assert camhealth.measure(None, BASE, VIEW) is None


def test_a_hand_is_not_a_knock():
    img = fresh()
    cv2.ellipse(img, (W // 2, H // 2), (230, 150), 20, 0, 360, (120, 150, 210), -1)  # a hand over the board
    got = camhealth.measure(ANCHOR, img, VIEW)
    health = camhealth.Health()
    flags = [health.observe("usb:0", 10.0 * i, got) for i in range(1, 8)]
    assert not any(flags) and health.flag("usb:0") is None, (got, flags)


def test_darts_in_the_board():
    """A knock often comes while darts are pulled: with 1 to 6 darts in the board the shift is still
    measured, and an unshifted board with darts is never read as moved."""
    py = random.Random(11)
    still, knocked = [], []
    for run in range(24):
        darts = [random_dart(py) for _ in range(1 + run % 6)]
        base = render(P, darts, RNG)
        a = camhealth.measure(ANCHOR, base, VIEW)
        b = camhealth.measure(ANCHOR, moved(base, 20, 8), VIEW)
        still.append(a)
        knocked.append(b)
        assert a["match"] > camhealth.CHECK_MATCH and a["frac"] < camhealth.MOVED_FRAC and abs(a["rotation_deg"]) < camhealth.MOVED_DEG, (run, a)
        assert b["match"] > camhealth.CHECK_MATCH and abs(b["frac"] * W - np.hypot(20, 8)) < 3.5, (run, b)
    print("darts in the board, unshifted: match %.3f-%.3f, frac %.4f max; shifted: match %.3f-%.3f, frac*W %.1f-%.1f"
          % (min(r["match"] for r in still), max(r["match"] for r in still), max(r["frac"] for r in still),
             min(r["match"] for r in knocked), max(r["match"] for r in knocked),
             min(r["frac"] for r in knocked) * W, max(r["frac"] for r in knocked) * W))


def result(frac=0.0, rot=0.0, match=0.95):
    return {"match": match, "frac": frac, "shift_mm": 9.0, "rotation_deg": rot}


def test_three_in_a_row():
    h = camhealth.Health()
    off = result(frac=0.02)
    assert h.observe("c", 10, off) is None and h.observe("c", 20, off) is None
    assert h.observe("c", 30, result()) is None  # one still check breaks the run
    assert h.observe("c", 40, off) is None and h.observe("c", 50, off) is None
    flagged = h.observe("c", 60, off)
    assert flagged["reason"] == "moved" and flagged["shift_mm"] == 9.0, flagged
    assert h.flag("c") == flagged and h.observe("c", 70, off) is None  # said once
    t = camhealth.Health()  # turned, not shifted
    assert [t.observe("c", 10 * i, result(rot=-0.8)) for i in (1, 2)] == [None, None]
    assert t.observe("c", 30, result(rot=-0.8))["reason"] == "moved"
    q = camhealth.Health()  # a poor match is thrown away, and neither counts nor breaks the run
    assert q.observe("c", 10, off) is None and q.observe("c", 20, result(frac=0.03, match=0.8)) is None
    assert q.observe("c", 30, off) is None and q.observe("c", 40, off)["reason"] == "moved"


def test_hold_off():
    h = camhealth.Health()
    off = result(frac=0.02)
    assert [h.observe("c", t, off) for t in (10.0, 10.5, 11.0, 11.9)] == [None] * 4  # too close: one check
    assert h.observe("c", 12.0, off) is None and h.observe("c", 14.0, off)["reason"] == "moved"
    assert h.due("d", 100.0) and not h.due("d", 102.0) and h.due("d", 105.1)


def test_moved_far():
    h = camhealth.Health()
    assert h.observe("c", 10, result()) is None  # the board was matched where it was
    far = result(frac=0.09)
    assert h.observe("c", 20, far) is None and h.observe("c", 30, far) is None
    assert h.observe("c", 40, far)["reason"] == "moved_far"
    lost = camhealth.Health()  # nothing like the board, never seen there: unknown, not "moved far"
    assert not any(lost.observe("c", 10 * i, None) for i in range(1, 6))
    lost.observe("c", 100, result())
    assert [lost.observe("c", 100 + 10 * i, result(match=0.3)) for i in (1, 2)] == [None, None]
    assert lost.observe("c", 130, result(match=0.3))["reason"] == "moved_far"
    real = camhealth.measure(ANCHOR, moved(fresh(), 110, 0), VIEW)  # ~8.6%: more than the phone's steady mode will take
    print("far shift measured as:", real)


def test_accuracy_tracking():
    h = camhealth.Health()
    sight = lambda x, y: SimpleNamespace(tip=np.array([float(x), float(y)]))
    # Single-camera setups: no-op
    h.record_dart(["usb:0"], {"usb:0": sight(0, -100)}, (0.0, -100.0))
    assert h.accuracy("usb:0") is None
    # Warming state: 1..4 darts
    for _ in range(4):
        h.record_dart(["usb:0", "usb:1"], {"usb:0": sight(0, -100), "usb:1": sight(2, -100)}, (0.0, -100.0))
    acc = h.accuracy("usb:0")
    assert acc["status"] == "warming" and acc["darts"] == 4 and acc["seen_pct"] == 100 and acc["agree_pct"] == 100, acc
    # 5th dart reaches MIN_ACCURACY_DARTS -> "ok"
    h.record_dart(["usb:0", "usb:1"], {"usb:0": sight(0, -100), "usb:1": sight(3, -100)}, (0.0, -100.0))
    acc0 = h.accuracy("usb:0")
    acc1 = h.accuracy("usb:1")
    assert acc0 == {"darts": 5, "seen_pct": 100, "agree_pct": 100, "mean_err_mm": 0.0, "status": "ok"}, acc0
    assert acc1["status"] == "ok" and acc1["agree_pct"] == 100 and acc1["mean_err_mm"] == 2.2, acc1
    # Frequent misses (seen_pct < 50) -> "bad"
    h2 = camhealth.Health()
    for i in range(6):
        s0 = sight(0, -100) if i < 2 else None
        h2.record_dart(["usb:0", "usb:1"], {"usb:0": s0, "usb:1": sight(0, -100)}, (0.0, -100.0))
    assert h2.accuracy("usb:0")["status"] == "bad" and h2.accuracy("usb:0")["seen_pct"] == 33, h2.accuracy("usb:0")
    # Large tip errors (agree_pct < 70) -> "bad"
    h3 = camhealth.Health()
    for _ in range(5):
        h3.record_dart(["usb:0", "usb:1"], {"usb:0": sight(80, 80), "usb:1": sight(0, -100)}, (0.0, -100.0))
    assert h3.accuracy("usb:0")["status"] == "bad" and h3.accuracy("usb:0")["agree_pct"] == 0, h3.accuracy("usb:0")
    # set_anchor resets accuracy history
    h.set_anchor("usb:0")
    assert h.accuracy("usb:0") is None


def test_fps_health():
    assert camhealth.fps_health(None, 15) is None
    assert camhealth.fps_health(15.0, 15, ok=False) is None
    assert camhealth.fps_health(15.0, 0) is None
    ok = camhealth.fps_health(14.8, 15)
    assert ok == {"actual": 14.8, "target": 15, "status": "ok", "reason": None}, ok
    warn = camhealth.fps_health(10.0, 15)
    assert warn == {"actual": 10.0, "target": 15, "status": "warn", "reason": "low_fps"}, warn
    bad_usb = camhealth.fps_health(4.0, 15, kind="usb")
    assert bad_usb == {"actual": 4.0, "target": 15, "status": "bad", "reason": "usb_bandwidth"}, bad_usb
    bad_phone = camhealth.fps_health(4.0, 15, kind="added")
    assert bad_phone == {"actual": 4.0, "target": 15, "status": "bad", "reason": "low_fps"}, bad_phone


def test_startup_swap_detection():
    p1, p2 = make_camera(30), make_camera(150)
    v1 = calib.view(np.linalg.inv(p1[:, [0, 1, 3]]))
    v2 = calib.view(np.linalg.inv(p2[:, [0, 1, 3]]))
    rng = np.random.default_rng(7)
    f1, f2 = render(p1, [], rng), render(p2, [], rng)
    a1, a2 = camhealth.pack(f1), camhealth.pack(f2)
    views = {"usb:0": v1, "usb:1": v2}
    packed = {"usb:0": a1, "usb:1": a2}
    # Unswapped -> no swaps
    h = camhealth.Health()
    assert h.check_startup_swaps({"usb:0": render(p1, [], rng), "usb:1": render(p2, [], rng)}, packed, views) == {}
    assert h.swap("usb:0") is None and h.swap("usb:1") is None
    # Swapped frames -> both flagged with each other's name
    h2 = camhealth.Health()
    swaps = h2.check_startup_swaps({"usb:0": render(p2, [], rng), "usb:1": render(p1, [], rng)}, packed, views)
    assert set(swaps.keys()) == {"usb:0", "usb:1"}, swaps
    assert swaps["usb:0"]["reason"] == "swapped" and swaps["usb:0"]["matched_name"] == "usb:1", swaps
    assert swaps["usb:1"]["reason"] == "swapped" and swaps["usb:1"]["matched_name"] == "usb:0", swaps
    assert h2.swap("usb:0") == swaps["usb:0"]
    # Running again is a no-op once checked
    assert h2.check_startup_swaps({"usb:0": render(p2, [], rng), "usb:1": render(p1, [], rng)}, packed, views) == {}
    # set_anchor clears the swap flag for that camera
    h2.set_anchor("usb:0")
    assert h2.swap("usb:0") is None and h2.swap("usb:1") is not None


class Cam:
    def __init__(self, i, frame, fps=14.9):
        self.id, self.device, self.frame, self.ok, self.refused, self.fps = i, i, frame, True, [], fps


def test_in_the_app():
    saved = (app.config, app.cams, app.save_config, app.loop, app.health, app.tracker.H)
    app.config = {**app.DEFAULTS, "calibration": {}, "anchors": {}, "needs_lineup": []}
    app.save_config = lambda: None
    app.loop, app.health = None, camhealth.Health()
    try:
        name = app.camlist.name(0)
        app.config["calibration"][name] = {"points": [[100, 100], [900, 100], [900, 600], [100, 600]]}
        cam = Cam(0, BASE.copy())
        app.cams = {0: cam}
        app.tracker.H = {0: VIEW}
        app.config["calibration"][name] = VIEW  # calib.view takes a View as it is
        assert app.status()["cameras"][0]["diagnostics"]["bearing"] == 30
        app.tracker.calm = app.tracker.clean = True
        app.tracker.darts = 0
        # a line-up from before anchors were kept: taken at the first still empty board, unless flagged
        app.config["needs_lineup"] = [name]
        assert app.check_health([cam], now=100.0) == [] and app.config["anchors"] == {}
        app.config["needs_lineup"] = []
        app.tracker.darts = 1
        assert app.check_health([cam], now=100.0) == [] and app.config["anchors"] == {}  # darts in the board: no anchor taken
        app.tracker.darts, app.tracker.clean = 0, False
        assert app.check_health([cam], now=100.0) == [] and app.config["anchors"] == {}  # picture not clean: none either
        app.tracker.clean = True
        app.tracker.darts, app.tracker.calm = 0, False
        assert app.check_health([cam], now=100.0) == [] and app.config["anchors"] == {}  # not still
        app._health_noted.clear()
        with contextlib.redirect_stdout(io.StringIO()) as out:  # the skips are logged, once, with their reason
            app.tracker.darts, app.tracker.calm = 1, True
            app.check_health([cam], now=200.0)
            app.check_health([cam], now=201.0)
            app.tracker.darts, app.tracker.calm = 0, False
            app.check_health([cam], now=210.0)
        lines = out.getvalue().splitlines()
        assert lines == [f"camera health: {name} skip: no anchor, waiting for an empty board", f"camera health: {name} skip: not calm"], lines
        app._health_noted.clear()
        app.tracker.calm = True
        app.check_health([cam], now=100.0)
        anchor = app.config["anchors"][name]
        assert camhealth.unpack(anchor).shape == (H // 4, W // 4) and len(anchor) < 20000
        # the camera is knocked: flagged on the third check (5 s apart at the quickest)
        cam.frame = moved(fresh(), 24, 10)
        with contextlib.redirect_stdout(io.StringIO()) as out:
            sent = [app.check_health([cam], now=t) for t in (110.0, 111.0, 120.0, 130.0, 140.0)]
        runs = [l for l in out.getvalue().splitlines() if " run: " in l]
        assert len(runs) == 4 and "match=" in runs[2] and "shift_mm=" in runs[2] and "off=3/3" in runs[2], runs
        assert [len(s) for s in sent] == [1, 0, 0, 1, 0], sent  # 111 is too soon after 110; 110, 120, 130 are three (110 also holds)
        assert sent[0][0]["type"] == "camera_hold" and sent[0][0]["held"] is True, sent[0]
        ev = sent[3][0]
        assert ev["type"] == "camera_health" and ev["reason"] == "moved" and ev["camera"] == 0 and ev["name"] == name, ev
        assert ev["shift_mm"] > 5, ev
        assert app.status()["cameras"][0]["health"]["reason"] == "moved"
        # the same with darts in the board and the picture not clean: the check still runs
        app.tracker.darts, app.tracker.clean = 2, False
        app.health = camhealth.Health()
        app._health_noted.clear()
        with contextlib.redirect_stdout(io.StringIO()) as out:
            sent = [app.check_health([cam], now=t) for t in (200.0, 210.0, 220.0)]
        assert [len(x) for x in sent] == [1, 0, 1] and sent[2][0]["reason"] == "moved", sent
        assert not any("skip" in l for l in out.getvalue().splitlines()), out.getvalue()
        app.tracker.darts, app.tracker.clean = 0, True
        # lined up again (manual or automatic): the flag goes, and a new anchor is kept
        app.config["anchors"].pop(name)
        app.calibrate(0, app.Calibration(points=[[100, 100], [900, 100], [900, 600], [100, 600]]))
        assert app.status()["cameras"][0]["health"] is None
        assert camhealth.unpack(app.config["anchors"][name]) is not None
        diag = app.status()["cameras"][0]["diagnostics"]
        assert set(diag.keys()) == {"swap", "fps", "accuracy"}, diag
        assert diag["fps"]["status"] == "ok" and diag["fps"]["actual"] == 14.9, diag
        # startup swap check emits camera_health event with reason == "swapped"
        p2 = make_camera(150)
        view2 = calib.view(np.linalg.inv(p2[:, [0, 1, 3]]))
        base2 = render(p2, [], RNG)
        name1 = app.camlist.name(1)
        app.config["calibration"][name] = VIEW
        app.config["calibration"][name1] = view2
        app.config["anchors"][name] = camhealth.pack(BASE)
        app.config["anchors"][name1] = camhealth.pack(base2)
        cam0 = Cam(0, base2.copy())
        cam1 = Cam(1, BASE.copy())
        app.cams = {0: cam0, 1: cam1}
        app.tracker.H = {0: VIEW, 1: view2}
        app.health = camhealth.Health()
        app.tracker.calm = app.tracker.clean = True
        app.tracker.darts = 0
        sent_swaps = app.check_health([cam0, cam1], now=300.0)
        swap_evs = [e for e in sent_swaps if e.get("reason") == "swapped"]
        assert len(swap_evs) == 2, sent_swaps
        assert {e["camera"] for e in swap_evs} == {0, 1}, swap_evs
        st_cams = app.status()["cameras"]
        assert st_cams[0]["diagnostics"]["swap"]["matched_name"] == name1, st_cams
        assert st_cams[1]["diagnostics"]["swap"]["matched_name"] == name, st_cams
    finally:
        app.config, app.cams, app.save_config, app.loop, app.health, app.tracker.H = saved
        app.tracker.calm = False


def test_held_state():
    h = camhealth.Health()
    off, still = result(frac=0.02), result()
    assert not h.held("c")
    assert h.observe("c", 10, off) is None and h.held("c")  # the first counted off check holds
    assert h.observe("c", 10.5, still) is None and h.held("c")  # too soon: not counted
    assert h.observe("c", 20, result(frac=0.03, match=0.8)) is None and h.held("c")  # poor match: discarded
    assert h.observe("c", 30, still) is None and not h.held("c")  # a still check lets go
    far = camhealth.Health()
    assert far.observe("c", 10, None) is None and not far.held("c")  # lost before the board was ever seen: nothing
    far.observe("c", 20, still)
    far.observe("c", 30, result(match=0.3))
    assert far.held("c")  # lost after matched
    far.observe("c", 40, off)
    far.set_anchor("c")
    assert not far.held("c")


def test_knock_hold_in_the_app():
    saved = (app.config, app.cams, app.save_config, app.loop, app.health, app.tracker.H)
    app.config = {**app.DEFAULTS, "calibration": {}, "anchors": {}, "needs_lineup": []}
    app.save_config = lambda: None
    app.loop, app.health = None, camhealth.Health()
    try:
        name = app.camlist.name(0)
        cam = Cam(0, BASE.copy())
        app.cams = {0: cam}
        app.tracker.H = {0: VIEW}
        app.config["calibration"][name] = VIEW
        app.config["anchors"][name] = camhealth.pack(BASE)
        app.tracker.calm, app.tracker.clean, app.tracker.darts = True, True, 0
        dart = lambda: [{"type": "dart", "seg": 20, "mult": 1}]
        evs = dart()
        app.tag_held([cam], evs)
        assert "held" not in evs[0]
        cam.frame = moved(fresh(), 24, 10)
        sent = app.check_health([cam], now=100.0)  # the first off check
        assert [e["type"] for e in sent] == ["camera_hold"] and sent[0]["held"] is True and sent[0]["camera"] == 0 and sent[0]["name"] == name, sent
        assert app.status()["cameras"][0]["held"] is True
        evs = dart() + [{"type": "takeout"}]
        app.tag_held([cam], evs)
        assert evs[0]["held"] is True and "held" not in evs[1], evs
        cam.frame = fresh()  # a still check releases
        sent = app.check_health([cam], now=110.0)
        assert [(e["type"], e["held"]) for e in sent] == [("camera_hold", False)], sent
        assert app.status()["cameras"][0]["held"] is False
        evs = dart()
        app.tag_held([cam], evs)
        assert "held" not in evs[0]
        # off again, then lined up: released
        cam.frame = moved(fresh(), 24, 10)
        assert app.check_health([cam], now=120.0)[0]["held"] is True
        got = []
        real_emit, app._lineup_emit = app._lineup_emit, got.append
        try:
            app.calibrate(0, app.Calibration(points=[[100, 100], [900, 100], [900, 600], [100, 600]]))
        finally:
            app._lineup_emit = real_emit
        assert got == [{"type": "camera_hold", "camera": 0, "name": name, "held": False}], got
        assert not app.health.held(name)
    finally:
        app.config, app.cams, app.save_config, app.loop, app.health, app.tracker.H = saved
        app.tracker.calm = False


def test_lineup_after_takeout():
    """flag -> takeout -> calm -> one idle line-up, events in order; never with darts in; failed waits for the next takeout."""
    saved = (app.config, app.cams, app.health, app._calibrate, app.loop, app.tracker.H, app.tracker.darts, app.tracker.calm)
    app.config = {**app.DEFAULTS, "calibration": {}, "anchors": {}, "needs_lineup": []}
    app.loop, app.health = None, camhealth.Health()
    calls, outcome = [], ["ok"]

    def fake_autocalibrate(cam_id, body, frames):
        assert body.idle and not app.tracker.darts
        calls.append(cam_id)
        if outcome[0] == "ok":
            app.health.set_anchor(app.camlist.name(cam_id))
        else:
            raise app.HTTPException(422, "no board")

    try:
        name = app.camlist.name(0)
        cam = Cam(0, BASE.copy())
        app.cams, app._calibrate = {0: cam}, fake_autocalibrate
        app.tracker.H = {0: VIEW}
        app._lineup_pending.clear()
        app.health._of(name)["flag"] = {"reason": "moved", "shift_mm": 9.0, "rotation_deg": 0.1}
        app.tracker.calm, app.tracker.darts = True, 0
        takeout, dart = [{"type": "takeout"}], [{"type": "dart"}]
        app.note_lineup_events([cam], dart, 100.0)
        assert not app._lineup_pending  # no takeout yet
        app.note_lineup_events([cam], takeout, 100.0)
        assert app._lineup_pending == {0}
        with contextlib.redirect_stdout(io.StringIO()):
            assert app.run_lineups(101.0) == [] and not calls  # not calm for LINEUP_CALM yet
            app.tracker.darts = 1
            assert app.run_lineups(110.0) == [] and not calls  # darts in: never
            app.tracker.darts = 0
            app.tracker.calm = False
            assert app.run_lineups(110.0) == [] and not calls  # not calm
            app.tracker.calm = True
            sent = app.run_lineups(100.0 + app.LINEUP_CALM)
            assert [e["state"] for e in sent] == ["started", "ok"] and calls == [0], (sent, calls)
            assert all(e["type"] == "camera_lineup" and e["camera"] == 0 and e["name"] == name for e in sent), sent
            assert app.health.flag(name) is None  # re-anchored
            assert app.run_lineups(200.0) == [] and calls == [0]  # exactly once
            # failed: the flag stays, no retry until the next takeout
            app.health._of(name)["flag"] = {"reason": "moved_far", "shift_mm": 40.0, "rotation_deg": 0.0}
            outcome[0] = "failed"
            app.note_lineup_events([cam], takeout, 300.0)
            sent = app.run_lineups(304.0)
            assert [e["state"] for e in sent] == ["started", "failed"] and calls == [0, 0], (sent, calls)
            assert app.health.flag(name) is not None
            assert app.run_lineups(400.0) == [] and calls == [0, 0]
            app.note_lineup_events([cam], takeout, 500.0)
            assert [e["state"] for e in app.run_lineups(504.0)] == ["started", "failed"] and len(calls) == 3

            # One disagreement in five darts must no longer stop the game.
            app.health.set_anchor(name)
            outcome[0] = "ok"
            # Seed 5 darts: 4 agreed, 1 disagreed -> 80% (< 90%)
            from types import SimpleNamespace as _NS
            for i in range(5):
                tip = np.array([0.0, 100.0]) if i < 4 else np.array([50.0, 100.0])
                app.health.record_dart([name, "other"], {name: _NS(tip=tip), "other": _NS(tip=np.array([0.0, 100.0]))}, (0.0, 100.0))
            assert app.health.accuracy(name)["agree_pct"] == 80
            # Off: skipped
            app.config["auto_calibrate_low_accuracy"] = False
            app.note_lineup_events([cam], takeout, 600.0)
            assert app.run_lineups(604.0) == []
            # On (default): still too little evidence.
            app.config["auto_calibrate_low_accuracy"] = True
            app.note_lineup_events([cam], takeout, 700.0)
            assert app.run_lineups(704.0) == []
    finally:
        app.config, app.cams, app.health, app._calibrate, app.loop, app.tracker.H, app.tracker.darts, app.tracker.calm = saved
        app._lineup_pending.clear()


def test_maintenance():
    name = app.camlist.name(0)
    cam = Cam(0, BASE)
    tracker = app.Tracker({0: VIEW})
    tracker.calm = True
    health = camhealth.Health()
    config = {**app.DEFAULTS, "calibration": {name: VIEW}}
    takeout = [{"type": "takeout"}]

    def visit(offsets, now):
        for x in offsets:
            seen = {} if x is None else {name: SimpleNamespace(tip=np.array([x, 100.0]))}
            health.record_dart([name, "second"], seen, (0, 100))
        app.note_lineup_events([cam], takeout, now)

    with patch.multiple(app, tracker=tracker, health=health, config=config, cams={0: cam},
                        _lineup_pending=set(), _lineup_quiet=0, _maintenance_window=None,
                        _board_match=("first", False), _lineup_emit=lambda e: None), patch.object(
                            app, "_calibrate", side_effect=RuntimeError("failed")), contextlib.redirect_stdout(io.StringIO()):
        # 30 observations, only 19 sightings. Unseen darts and duplicate takeouts don't count.
        visit([None] * 11 + [50] * 19, 10)
        visit([], 11)
        assert health.maintenance[name].poor == 0
        visit([50], 12)
        visit([None], 13)
        visit([], 14)
        assert health.maintenance[name].poor == 1
        visit([50], 15)
        assert not app._lineup_pending
        visit([50], 16)
        assert app._lineup_pending == {0}
        assert app.run_lineups(20)[-1]["state"] == "failed"
        for i in range(3):
            visit([50], 21 + i)
        assert not health.maintenance_due(name, "first", True, 900)  # same match
        assert not health.maintenance_due(name, "second", True, 619)
        assert health.maintenance_due(name, "second", False, 620)
        # Physical movement overrides disabled maintenance and the cooldown.
        config["auto_calibrate_low_accuracy"] = False
        visit([50], 30)
        assert not app._lineup_pending
        health._of(name)["flag"] = {"reason": "moved"}
        visit([], 31)
        assert app.run_lineups(35)[0]["reason"] == "moved"
        health.set_anchor(name)
        config["auto_calibrate_low_accuracy"] = True
        app.board_match("second", False)
        # 80% agreement is deferred, even with repeated poor readings.
        visit([0, 0, 0, 0, 50] * 4, 700)
        visit([0], 710)
        visit([0], 720)
        assert not app._lineup_pending
        assert health.maintenance_due(name, "second", True, 720)
        app.board_match("second", True)
        app.note_lineup_events([cam], [], 721)
        assert not app._lineup_pending
        app.board_match("rematch", False)
        app.note_lineup_events([cam], [], 724)
        assert not app._lineup_pending
        visit([50], 730)
        app.board_match("rematch", True)
        app.note_lineup_events([cam], [], 734)
        assert app.run_lineups(734)[0]["reason"] == "low_accuracy"
        # Severe but scattered errors are not evidence of a consistent offset.
        health.set_anchor(name)
        app.board_match("last", False)
        for i in range(12):
            visit([-50, 50], 1500 + i)
        assert not app._lineup_pending
        assert health.maintenance_due(name, "last", True, 1520)
        for i in range(10):
            visit([0, 0, 0], 1600 + i)
        assert not health.maintenance_due(name, "last", True, 1620)


def test_calibration_handoff():
    name = app.camlist.name(0)
    cam = Cam(0, BASE.copy())
    tracker = app.Tracker({0: VIEW})
    frames = {0: cam.frame}
    tracker.update(frames)
    tracker.calm = True
    empty = tracker.empty
    sent = []
    config = {**app.DEFAULTS, "calibration": {name: VIEW}, "anchors": {}}
    result = SimpleNamespace(saved=lambda: VIEW, joins=20, rms_px=1, lens=0)
    with patch.multiple(app, config=config, cams={0: cam}, health=camhealth.Health(), tracker=tracker,
                        _lineup_pending=set(), _lineup_quiet=0, _board_wait=None, _wait_started=0,
                        _lineup_emit=sent.append, save_config=lambda: None), patch.object(
                            app.autocalib, "detect", return_value=result) as detect:
        takeout = [{"type": "takeout"}]
        app.health._of(name)["flag"] = {"reason": "moved"}
        assert app.lineup_events([cam], takeout, 100) == takeout
        assert sent[-1]["state"] == "waiting"
        assert not app.run_lineups(101, frames)
        assert app.run_lineups(104, frames)[-1]["state"] == "ok"
        assert tracker.empty is empty and tracker.ref is not None
        assert not tracker.calm and app._board_wait == "waiting"
        tracker.calm = True
        app.run_lineups(105, frames)
        assert sent[-1]["state"] == "ready"

        # A throw while the detector is busy must not be saved as an empty board.
        def interrupted(img, *args):
            cam.frame = BASE.copy()
            cv2.line(cam.frame, (W//2, H//2), (W//2+100, H//2-60), (255, 255, 255), 12)
            return result

        detect.side_effect = interrupted
        app.health._of(name)["flag"] = {"reason": "moved"}
        app.lineup_events([cam], takeout, 110)
        assert app.run_lineups(114, frames)[-1]["state"] == "failed"
        assert tracker.empty is empty and app.health.flag(name)
        tracker.darts = 1
        assert app.lineup_events([cam], [{"type": "dart"}], 115) == []
        assert sent[-1]["state"] == "clear_board"
        tracker.darts = 0
        assert app.lineup_events([cam], takeout, 116) == []
        assert sent[-1]["state"] == "ready" and not app._lineup_pending


def test_blocked_camera_during_calibration():
    tracker = app.Tracker({0: VIEW}, use_nn=False)
    frames = {0: BASE.copy()}
    tracker.update(frames)
    blocked = {0: BASE.copy()}
    blocked[0][:, :640] = 90
    sent = []
    with patch.multiple(app, tracker=tracker, _lineup_pending={0}, _lineup_quiet=0,
                        _board_wait=None, _wait_started=0, _lineup_emit=sent.append), patch(
                            "server.tracker.STUCK_FRAMES", 6):
        app.lineup_events([], [{"type": "takeout"}], 1)
        for now in range(2, 40):
            app.lineup_events([], tracker.update(blocked), now)
            assert not app.run_lineups(now, blocked)
            assert app._board_wait == "waiting" and tracker.empty[0] is frames[0]
        # The queued calibration has timed out. A real clear board is still required.
        assert not app._lineup_pending
        for now in range(40, 46):
            app.lineup_events([], tracker.update(frames), now)
            app.run_lineups(now, frames)
        assert [e["state"] for e in sent] == ["waiting", "ready"]
        assert not tracker.protect_empty


def test_early_throw_on_three_cameras():
    rig = Rig(45)
    tracker = rig.tracker
    sent = []
    with patch.multiple(app, tracker=tracker, _lineup_pending={0}, _lineup_quiet=0,
                        _board_wait=None, _wait_started=0, _lineup_emit=sent.append):
        rig.settle([])
        assert rig.settle([dart_at(15, 95)]) == ["dart"]
        assert rig.settle([]) == ["takeout"]
        assert app.lineup_events([], rig.events, 10) == rig.events
        assert sent[-1]["state"] == "waiting"
        # A second player throws during the settling period.
        assert rig.settle([dart_at(-30, 50)]) == ["dart"]
        assert app.lineup_events([], rig.events, 11) == []
        assert sent[-1]["state"] == "clear_board"
        assert rig.settle([]) == ["takeout"]
        assert app.lineup_events([], rig.events, 12) == []
        assert sent[-1]["state"] == "ready"
        assert rig.settle([dart_at(20, 90)]) == ["dart"]
        assert app.lineup_events([], rig.events, 14) == rig.events


def main():
    for angle in range(0, 360, 30):
        projection = make_camera(angle)[:, [0, 1, 3]]
        assert calib.view(np.linalg.inv(projection)).bearing() == angle
    assert calib.view(np.eye(3)).bearing() is None
    assert calib.view(np.zeros((3, 3))).bearing() is None
    start = time.time()
    test_measures_a_known_shift()
    cost = time.time()
    for _ in range(5):
        camhealth.measure(ANCHOR, BASE, VIEW)
    print(f"one check: {(time.time() - cost) / 5 * 1000:.0f} ms")
    for t in (test_a_hand_is_not_a_knock, test_darts_in_the_board, test_three_in_a_row, test_hold_off, test_moved_far,
              test_accuracy_tracking, test_fps_health, test_startup_swap_detection, test_in_the_app, test_held_state,
              test_knock_hold_in_the_app, test_lineup_after_takeout, test_calibration_handoff,
              test_blocked_camera_during_calibration, test_early_throw_on_three_cameras, test_maintenance):
        t()
    print(f"OK ({time.time() - start:.1f} s)")


if __name__ == "__main__":
    main()
