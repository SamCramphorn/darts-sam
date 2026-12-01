# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only

"""Unit tests for ONNX pose decoding and crop export helpers."""
import numpy as np

from server import detect_nn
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


if __name__ == "__main__":
    test_crop_box_and_decode_roundtrip()
    test_crop_box_ignores_distant_specks()
    test_decode_pose_prefers_new_dart_on_mask()
    print("OK")
