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


if __name__ == "__main__":
    test_crop_box_and_decode_roundtrip()
    print("OK")
