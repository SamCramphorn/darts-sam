# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only

"""Optional ONNX 2-keypoint (tip, tail) dart detector using OpenCV DNN.

Loads `DARTSSAM_POSE_MODEL` or `models/dart-pose.onnx` if present. Uses only
`cv2.dnn` so `requirements.txt` needs no PyTorch, Ultralytics, or ONNX Runtime.
"""
import os
from pathlib import Path

import cv2
import numpy as np

from . import calib, detect

INPUT_SIZE = 320
CONF_THRESH = 0.35
DEFAULT_MODEL = Path(__file__).resolve().parent.parent / "models" / "dart-pose.onnx"

_net = None
_net_path: Path | None = None


def model_path() -> Path:
    env = os.environ.get("DARTSSAM_POSE_MODEL", "").strip()
    return Path(env) if env else DEFAULT_MODEL


def available() -> bool:
    return model_path().is_file()


def _get_net():
    global _net, _net_path
    p = model_path()
    if _net is None or _net_path != p:
        _net = cv2.dnn.readNetFromONNX(str(p))
        _net_path = p
    return _net


def crop_box(mask: np.ndarray, pad: int = 48) -> tuple[int, int, int, int] | None:
    """Square (x0, y0, x1, y1) around non-zero pixels in `mask`."""
    ys, xs = np.nonzero(mask)
    if len(xs) == 0:
        return None
    h, w = mask.shape[:2]
    x0, x1 = int(xs.min()) - pad, int(xs.max()) + pad
    y0, y1 = int(ys.min()) - pad, int(ys.max()) + pad
    side = max(x1 - x0, y1 - y0, INPUT_SIZE // 2)
    cx, cy = (x0 + x1) // 2, (y0 + y1) // 2
    half = side // 2
    x0 = max(0, min(w - side, cx - half))
    y0 = max(0, min(h - side, cy - half))
    return x0, y0, min(w, x0 + side), min(h, y0 + side)


def decode_pose(output: np.ndarray, box: tuple[int, int, int, int],
                conf_thresh: float = CONF_THRESH) -> tuple[np.ndarray, np.ndarray, float] | None:
    """Decode YOLO-pose ONNX output (1, 11, N) or (1, N, 11) -> (tip_px, tail_px, conf)."""
    preds = np.squeeze(output, axis=0)
    if preds.ndim != 2:
        return None
    if preds.shape[0] < preds.shape[1] or preds.shape[1] < 11:
        preds = preds.T  # (N, C)
    if preds.shape[1] < 11:
        return None
    confs = preds[:, 4]
    best_i = int(np.argmax(confs))
    conf = float(confs[best_i])
    if conf < conf_thresh:
        return None
    row = preds[best_i]
    x0, y0, x1, y1 = box
    sx = (x1 - x0) / float(INPUT_SIZE)
    sy = (y1 - y0) / float(INPUT_SIZE)
    tip_px = np.array([x0 + float(row[5]) * sx, y0 + float(row[6]) * sy], dtype=np.float64)
    tail_px = np.array([x0 + float(row[8]) * sx, y0 + float(row[9]) * sy], dtype=np.float64)
    return tip_px, tail_px, conf


def find_dart(after: np.ndarray, mask: np.ndarray, H) -> "detect.DartLine | None":
    """Predict (tip, tail) on the changed crop and return a `detect.DartLine`."""
    if not available():
        return None
    box = crop_box(mask)
    if box is None:
        return None
    x0, y0, x1, y1 = box
    crop = after[y0:y1, x0:x1]
    blob = cv2.dnn.blobFromImage(crop, 1.0 / 255.0, (INPUT_SIZE, INPUT_SIZE), swapRB=True, crop=False)
    net = _get_net()
    net.setInput(blob)
    out = net.forward()
    decoded = decode_pose(out, box)
    if decoded is None:
        return None
    tip_px, tail_px, conf = decoded
    view = calib.view(H)
    ends_straight = view.straighten(np.vstack([tip_px, tail_px]))
    a, b = detect.to_board(view.H, ends_straight)
    direction = b - a
    norm = float(np.linalg.norm(direction))
    if norm < 1e-6:
        return None
    area = int(cv2.countNonZero(mask))
    return detect.DartLine(
        point=a,
        direction=direction / norm,
        tip=a,
        area=area,
        ends_px=np.vstack([tip_px, tail_px]),
        tip_px=tip_px,
        weight=1.0 + conf,
    )
