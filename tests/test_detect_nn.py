# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only

"""Unit tests for ONNX pose decoding, crop export, and detector switching."""
import tempfile
from pathlib import Path

import numpy as np
from fastapi.testclient import TestClient

from server import app as srv, detect, detect_nn
from server.tracker import STABLE_FRAMES, Tracker
from tools import export_crops


def test_crop_box_and_decode_roundtrip():
    mask = np.zeros((720, 1280), dtype=np.uint8)
    mask[300:340, 600:640] = 255
    box = detect_nn.crop_box(mask, pad=48)
    assert box is not None
    x0, y0, x1, y1 = box
    assert x1 - x0 == y1 - y0

    # Mock a (1, 11, 2) YOLO-pose prediction in 320x320 crop space
    pred = np.zeros((1, 11, 2), dtype=np.float32)
    pred[0, 4, 0] = 0.20  # low conf
    pred[0, 4, 1] = 0.90  # high conf
    pred[0, 5, 1] = 160.0  # tip x in 320x320
    pred[0, 6, 1] = 160.0  # tip y in 320x320
    pred[0, 8, 1] = 240.0  # tail x
    pred[0, 9, 1] = 80.0   # tail y

    res = detect_nn.decode_pose(pred, box)
    assert res is not None
    tip_px, tail_px, conf = res
    assert abs(conf - 0.90) < 1e-5
    assert np.allclose(tip_px, [(x0 + x1) / 2, (y0 + y1) / 2], atol=1.0)
    assert tail_px[0] > tip_px[0] and tail_px[1] < tip_px[1]

    # Verify YOLO-pose label round-trip
    line = export_crops.to_yolo_pose(box, tip_px, tail_px).strip().split()
    assert len(line) == 11
    assert line[0] == "0"
    assert abs(float(line[5]) - 0.5) < 0.02
    assert abs(float(line[6]) - 0.5) < 0.02


def test_crop_box_ignores_distant_specks():
    mask = np.zeros((720, 1280), dtype=np.uint8)
    mask[300:360, 600:640] = 255  # main dart blob (2400 px)
    mask[50:70, 1100:1120] = 255  # distant shake blob (> MAX_DART_LENGTH away)
    box = detect_nn.crop_box(mask, pad=48)
    assert box is not None
    x0, y0, x1, y1 = box
    assert x1 < 900 and x0 > 450


def test_decode_pose_prefers_new_dart_on_mask():
    mask = np.zeros((720, 1280), dtype=np.uint8)
    mask[200:320, 500:520] = 255  # new dart at x=510, y=200..320
    box = detect_nn.crop_box(mask, pad=48)
    assert box is not None
    x0, y0, x1, y1 = box
    sx = 320.0 / (x1 - x0)
    sy = 320.0 / (y1 - y0)

    pred = np.zeros((1, 11, 2), dtype=np.float32)
    # Candidate 0: higher conf (0.95), but off the mask (old dart)
    pred[0, 4, 0] = 0.95
    pred[0, 5, 0], pred[0, 6, 0] = (460 - x0) * sx, (260 - y0) * sy
    pred[0, 8, 0], pred[0, 9, 0] = (460 - x0) * sx, (180 - y0) * sy
    # Candidate 1: lower conf (0.70), directly on the mask (new dart)
    pred[0, 4, 1] = 0.70
    pred[0, 5, 1], pred[0, 6, 1] = (510 - x0) * sx, (315 - y0) * sy
    pred[0, 8, 1], pred[0, 9, 1] = (510 - x0) * sx, (205 - y0) * sy

    res = detect_nn.decode_pose(pred, box, mask=mask)
    assert res is not None
    tip_px, _tail_px, conf = res
    assert abs(conf - 0.70) < 1e-5
    assert abs(tip_px[0] - 510.0) < 1.0


def test_tracker_use_nn_switch():
    calls = []
    orig = detect_nn.find_dart

    def spy(*args, **kwargs):
        calls.append(True)
        return orig(*args, **kwargs)

    detect_nn.find_dart = spy
    try:
        frame0 = np.zeros((180, 320, 3), dtype=np.uint8)
        frame1 = frame0.copy()
        frame1[60:110, 150:160] = 255
        for use_nn, expected in [(False, 0), (True, 1)]:
            calls.clear()
            t = Tracker({0: np.eye(3)}, use_nn=use_nn)
            t.update({0: frame0})
            for _ in range(STABLE_FRAMES + 2):
                t.update({0: frame1})
            assert len(calls) == expected, (use_nn, len(calls))
    finally:
        detect_nn.find_dart = orig


def test_camera_settings_detector_switch():
    old_path = srv.CONFIG_PATH
    old_cfg = dict(srv.config)
    old_use_nn = srv.tracker.use_nn
    with tempfile.TemporaryDirectory() as tmp:
        srv.CONFIG_PATH = Path(tmp) / "config.json"
        srv.config.clear()
        srv.config.update(srv.DEFAULTS)
        try:
            client = TestClient(srv.app)
            st = client.get("/api/status").json()
            assert "detector" in st["settings"]
            assert "classic" in st["choices"]["detectors"]

            res = client.post("/api/cameras/settings", json={
                "width": srv.config["width"], "height": srv.config["height"],
                "fps": srv.config["fps"], "standby": srv.config["standby"],
                "detector": "classic",
            })
            assert res.status_code == 200
            assert res.json()["settings"]["detector"] == "classic"
            assert srv.tracker.use_nn is False

            if detect_nn.available():
                res = client.post("/api/cameras/settings", json={
                    "width": srv.config["width"], "height": srv.config["height"],
                    "fps": srv.config["fps"], "standby": srv.config["standby"],
                    "detector": "nn",
                })
                assert res.status_code == 200
                assert res.json()["settings"]["detector"] == "nn"
                assert srv.tracker.use_nn is True

            bad = client.post("/api/cameras/settings", json={
                "width": srv.config["width"], "height": srv.config["height"],
                "fps": srv.config["fps"], "standby": srv.config["standby"],
                "detector": "bogus",
            })
            assert bad.status_code == 400
        finally:
            srv.CONFIG_PATH = old_path
            srv.config.clear()
            srv.config.update(old_cfg)
            srv.tracker.use_nn = old_use_nn


def test_nn_falls_back_to_classic():
    if not detect_nn.available():
        return
    frame0 = np.zeros((180, 320, 3), dtype=np.uint8)
    frame1 = frame0.copy()
    frame1[60:110, 150:160] = 255
    mask = detect.diff_mask(frame0, frame1)
    assert detect.find_dart(mask, np.eye(3), after=None) is not None
    orig = detect_nn.find_dart
    detect_nn.find_dart = lambda *args, **kwargs: None
    try:
        assert detect.find_dart(mask, np.eye(3), after=frame1) is not None
    finally:
        detect_nn.find_dart = orig


def test_nn_takeout_without_classic_fallback():
    if not detect_nn.available():
        return
    orig = detect_nn.find_dart
    # Simulate NN rejecting the empty "after" frame on takeout while finding the dart on throw.
    fake_line = detect.DartLine(
        point=np.array([155.0, 105.0]),
        direction=np.array([0.0, 1.0]),
        tip=np.array([155.0, 105.0]),
        area=500,
    )
    frame0 = np.zeros((180, 320, 3), dtype=np.uint8)
    frame1 = frame0.copy()
    frame1[60:110, 150:160] = 255
    detect_nn.find_dart = lambda after, *args, **kwargs: fake_line if int(after.sum()) > 0 else None
    try:
        t = Tracker({0: np.eye(3)}, use_nn=True)
        t.update({0: frame0})
        evs = []
        for _ in range(STABLE_FRAMES + 2):
            evs.extend(t.update({0: frame1}))
        assert [e["type"] for e in evs] == ["dart"]
        evs = []
        for _ in range(STABLE_FRAMES + 2):
            evs.extend(t.update({0: frame0}))
        assert [e["type"] for e in evs] == ["takeout"]
    finally:
        detect_nn.find_dart = orig


def test_nn_refine_axis_corrects_noisy_tail():
    from server import calib
    mask = np.zeros((360, 640), dtype=np.uint8)
    # Clean vertical dart shaft at x=320, y=120..220 (tip at bottom y=220)
    mask[120:220, 317:324] = 255
    tip_px = np.array([320.0, 220.0])
    noisy_tail_px = np.array([336.0, 120.0])  # ~9 deg off true vertical axis
    tail_s, quality = detect_nn._refine_axis(mask, tip_px, noisy_tail_px, calib.view(np.eye(3)))
    assert abs(tail_s[0] - 320.0) < 2.0, f"expected vertical axis near x=320, got {tail_s}"
    assert quality > 0.5


def test_two_cam_shallow_angle_guard():
    # Two near-parallel lines (~4 deg apart) whose raw intersection shoots ~60 mm away from both tips
    l0 = detect.DartLine(point=np.array([0.0, 100.0]), direction=np.array([0.0, 1.0]),
                         tip=np.array([0.0, 100.0]), area=400, weight=1.5)
    d1 = np.array([np.sin(np.radians(4.0)), np.cos(np.radians(4.0))])
    l1 = detect.DartLine(point=np.array([4.0, 100.0]), direction=d1,
                         tip=np.array([4.0, 100.0]), area=400, weight=1.5)
    found = detect.locate([l0, l1])
    assert found is not None
    xy, conf = found
    # Guard pulls position near the tips instead of y ~ 157 mm
    assert abs(xy[1] - 100.0) < 10.0, f"expected shallow-angle guard near y=100, got {xy}"
    assert conf < 0.6


def test_tracker_bounce_out_and_pull_to_reveal():
    H = {0: np.eye(3), 1: np.eye(3)}
    t = Tracker(H, use_nn=False)
    empty = np.zeros((180, 320, 3), dtype=np.uint8)
    t.update({0: empty, 1: empty})
    for _ in range(STABLE_FRAMES):
        t.update({0: empty, 1: empty})

    # Brief localized motion (bounce-out) that settles back to empty
    blip = empty.copy()
    blip[70:110, 140:165] = 255
    evs = []
    evs.extend(t.update({0: blip, 1: blip}))
    for _ in range(STABLE_FRAMES + 2):
        evs.extend(t.update({0: empty, 1: empty}))
    assert [e["type"] for e in evs] == ["bounce"], evs

    # Pull-blocking-dart-to-reveal:
    # 1) Throw Dart 1 (seen by both cameras)
    d1_c0 = empty.copy()
    d1_c0[40:100, 60:72] = 255
    d1_c1 = empty.copy()
    d1_c1[60:72, 40:100] = 255
    evs = []
    for _ in range(STABLE_FRAMES + 2):
        evs.extend(t.update({0: d1_c0, 1: d1_c1}))
    assert [e["type"] for e in evs] == ["dart"], evs

    # 2) Throw Dart 2 hidden from cam 1 (only cam 0 sees it -> "one camera only", occluded=True)
    d12_c0 = d1_c0.copy()
    d12_c0[90:150, 120:132] = 255
    d12_c1 = d1_c1.copy()  # cam 1 still only sees d1
    evs = []
    for _ in range(STABLE_FRAMES + 2):
        evs.extend(t.update({0: d12_c0, 1: d12_c1}))
    assert evs == []
    assert t.occluded is True

    # 3) Pull Dart 1 out: cam 0 now has only Dart 2, cam 1 now uncovers Dart 2 -> removed + revealed dart
    d2_c0 = empty.copy()
    d2_c0[90:150, 120:132] = 255
    d2_c1 = empty.copy()
    d2_c1[120:132, 90:150] = 255
    evs = []
    for _ in range(STABLE_FRAMES + 2):
        evs.extend(t.update({0: d2_c0, 1: d2_c1}))
    assert [e["type"] for e in evs] == ["removed", "dart"], evs
    assert evs[1].get("revealed") is True
    assert t.occluded is False


def test_tracker_takeout_with_speckle_and_large_pull():
    # 1) Takeout succeeds even when scattered light/board-shift speckle exceeds unit * len(frames)
    H = {0: np.eye(3), 1: np.eye(3)}
    t = Tracker(H, use_nn=False)
    empty = np.zeros((180, 320, 3), dtype=np.uint8)
    t.update({0: empty, 1: empty})
    for _ in range(STABLE_FRAMES):
        t.update({0: empty, 1: empty})

    d1_c0 = empty.copy()
    d1_c0[40:100, 60:72] = 255
    d1_c1 = empty.copy()
    d1_c1[60:72, 40:100] = 255
    evs = []
    for _ in range(STABLE_FRAMES + 2):
        evs.extend(t.update({0: d1_c0, 1: d1_c1}))
    assert [e["type"] for e in evs] == ["dart"], evs

    # Empty board with scattered speckle (> 300 px total across 2 cams, but nothing dart-shaped)
    noisy_empty = empty.copy()
    for y in range(10, 170, 20):
        for x in range(10, 310, 40):
            noisy_empty[y:y + 3, x:x + 3] = 80
    evs = []
    for _ in range(STABLE_FRAMES + 2):
        evs.extend(t.update({0: noisy_empty, 1: noisy_empty}))
    assert [e["type"] for e in evs] == ["takeout"], evs

    # 2) Pulling 3 big darts at once (> MAX_DART_FRACTION of frame) still emits takeout
    t2 = Tracker({0: np.eye(3)}, use_nn=False)
    t2.update({0: empty})
    for _ in range(STABLE_FRAMES):
        t2.update({0: empty})
    # Seed tracker with 3 darts covering > 12% of the 320x180 frame
    big = empty.copy()
    big[20:160, 40:95] = 255  # 7700 px > 12% of 57600 (6912 px)
    t2.darts = 3
    t2.ref = {0: big}
    t2.area_vs_empty = 7700
    evs = []
    for _ in range(STABLE_FRAMES + 2):
        evs.extend(t2.update({0: empty}))
    assert [e["type"] for e in evs] == ["takeout"], evs


if __name__ == "__main__":
    test_crop_box_and_decode_roundtrip()
    test_crop_box_ignores_distant_specks()
    test_decode_pose_prefers_new_dart_on_mask()
    test_tracker_use_nn_switch()
    test_camera_settings_detector_switch()
    test_nn_falls_back_to_classic()
    test_nn_takeout_without_classic_fallback()
    test_nn_refine_axis_corrects_noisy_tail()
    test_two_cam_shallow_angle_guard()
    test_tracker_bounce_out_and_pull_to_reveal()
    test_tracker_takeout_with_speckle_and_large_pull()
    print("OK")
