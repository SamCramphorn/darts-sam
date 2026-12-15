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

from . import calib, detect, paths

INPUT_SIZE = 320
CONF_THRESH = 0.35
DEFAULT_MODEL = paths.BUNDLE / "models" / "dart-pose.onnx"

_net = None
_net_path: Path | None = None


def model_path() -> Path:
    env = os.environ.get("DARTSSAM_POSE_MODEL", "").strip()
    if env:
        return Path(env)
    kept = paths.HOME / "models" / "dart-pose.onnx"
    return kept if kept.is_file() else DEFAULT_MODEL


def available() -> bool:
    return model_path().is_file()


def _get_net():
    global _net, _net_path
    p = model_path()
    if _net is None or _net_path != p:
        _net = cv2.dnn.readNetFromONNX(str(p))
        _net_path = p
    return _net


def _box_from_mask(mask: np.ndarray, pad: int = 48) -> tuple[int, int, int, int] | None:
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


def crop_box(mask: np.ndarray, pad: int = 48) -> tuple[int, int, int, int] | None:
    """Square (x0, y0, x1, y1) around the primary dart cluster in `mask`."""
    comps = detect._dart_components(mask)
    if comps is None:
        return None
    labels, _areas, _cents, _biggest, keep = comps
    return _box_from_mask(np.isin(labels, keep), pad=pad)


def _mask_overlap(mask_dil: np.ndarray, tip_px: np.ndarray, tail_px: np.ndarray) -> float:
    """Fraction of points along [tip_px, tail_px] falling on changed pixels."""
    h, w = mask_dil.shape[:2]
    ts = np.linspace(0.0, 1.0, 21)[:, None]
    pts = tip_px + ts * (tail_px - tip_px)
    xi = np.clip(np.round(pts[:, 0]).astype(int), 0, w - 1)
    yi = np.clip(np.round(pts[:, 1]).astype(int), 0, h - 1)
    inside = (pts[:, 0] >= 0) & (pts[:, 0] < w) & (pts[:, 1] >= 0) & (pts[:, 1] < h)
    hits = (mask_dil[yi, xi] > 0) & inside
    return float(hits.mean())


def decode_pose(output: np.ndarray, box: tuple[int, int, int, int],
                conf_thresh: float = CONF_THRESH,
                mask: np.ndarray | None = None) -> tuple[np.ndarray, np.ndarray, float] | None:
    """Decode YOLO-pose ONNX output (1, 11, N) or (1, N, 11) -> (tip_px, tail_px, conf)."""
    preds = np.squeeze(output, axis=0)
    if preds.ndim != 2:
        return None
    if preds.shape[0] < preds.shape[1] or preds.shape[1] < 11:
        preds = preds.T  # (N, C)
    if preds.shape[1] < 11:
        return None
    confs = preds[:, 4]
    x0, y0, x1, y1 = box
    sx = (x1 - x0) / float(INPUT_SIZE)
    sy = (y1 - y0) / float(INPUT_SIZE)

    if mask is None:
        best_i = int(np.argmax(confs))
        conf = float(confs[best_i])
        if conf < conf_thresh:
            return None
        row = preds[best_i]
        tip_px = np.array([x0 + float(row[5]) * sx, y0 + float(row[6]) * sy], dtype=np.float64)
        tail_px = np.array([x0 + float(row[8]) * sx, y0 + float(row[9]) * sy], dtype=np.float64)
        return tip_px, tail_px, conf

    cands = np.nonzero(confs >= conf_thresh)[0]
    if len(cands) == 0:
        return None
    if len(cands) > 32:
        cands = cands[np.argsort(confs[cands])[-32:]]
    mask_dil = cv2.dilate(mask, np.ones((5, 5), np.uint8))
    best = None
    best_score = -1.0
    for i in cands:
        row = preds[i]
        conf = float(confs[i])
        tip_px = np.array([x0 + float(row[5]) * sx, y0 + float(row[6]) * sy], dtype=np.float64)
        tail_px = np.array([x0 + float(row[8]) * sx, y0 + float(row[9]) * sy], dtype=np.float64)
        if np.linalg.norm(tail_px - tip_px) < 8.0:
            continue
        ov = _mask_overlap(mask_dil, tip_px, tail_px)
        if ov < 0.40:
            continue
        score = conf * ov * ov
        if score > best_score:
            best_score = score
            best = (tip_px, tail_px, conf)
    return best


def _refine_tip(mask: np.ndarray, tip_px: np.ndarray, tail_px: np.ndarray,
                view=None, strength: np.ndarray | None = None) -> np.ndarray:
    """Snap `tip_px` to the furthest changed pixel along the dart corridor in `mask`."""
    vec = tip_px - tail_px
    length = float(np.linalg.norm(vec))
    if length < 8.0:
        return tip_px
    u = vec / length
    n_vec = np.array([-u[1], u[0]])
    h, w = mask.shape[:2]
    pad = 24
    x0 = max(0, int(min(tip_px[0], tail_px[0])) - pad)
    x1 = min(w, int(max(tip_px[0], tail_px[0])) + pad + 1)
    y0 = max(0, int(min(tip_px[1], tail_px[1])) - pad)
    y1 = min(h, int(max(tip_px[1], tail_px[1])) + pad + 1)
    ys, xs = np.nonzero(mask[y0:y1, x0:x1])
    if len(xs) < 10:
        return tip_px
    pts = np.column_stack([xs + x0, ys + y0]).astype(np.float64)
    rel = pts - tail_px
    proj = rel @ u
    perp = rel @ n_vec
    in_corridor = (np.abs(perp) <= 8.0) & (proj >= 0.0) & (proj <= length + 30.0)
    if int(in_corridor.sum()) < 10:
        return tip_px
    proj_c = proj[in_corridor]
    perp_c = perp[in_corridor]
    max_proj = float(proj_c.max())
    if abs(max_proj - length) > 35.0:
        return tip_px
    near_tip = perp_c[proj_c >= max_proj - 6.0]
    across = float(near_tip.mean()) if len(near_tip) else 0.0
    refined = tail_px + u * max_proj + n_vec * across
    if strength is not None and view is not None:
        ends_s = view.straighten(np.vstack([tail_px, refined]))
        out = ends_s[1] - ends_s[0]
        onorm = float(np.linalg.norm(out))
        if onorm > 1e-6:
            followed = detect._follow_point(strength, view, ends_s[1], out / onorm)
            refined = view.bend(followed)[0]
    return refined


def _refine_axis(mask: np.ndarray, tip_px: np.ndarray, tail_px: np.ndarray,
                 view) -> tuple[np.ndarray, float]:
    """Fit the barrel/shaft direction from `mask` pixels in the NN dart corridor.

    Returns (tail_straight, quality) in straightened pixel coordinates. Falls back
    to the raw NN `tail_px` when the mask is too sparse or disagrees by > 25 deg.
    """
    ends_s = view.straighten(np.vstack([tip_px, tail_px]))
    tip_s, tail_s = ends_s[0], ends_s[1]
    vec = tail_s - tip_s
    length = float(np.linalg.norm(vec))
    if length < 12.0:
        return tail_s, 1.0
    u = vec / length
    n_vec = np.array([-u[1], u[0]])
    h, w = mask.shape[:2]
    pad = 24
    x0 = max(0, int(min(tip_px[0], tail_px[0])) - pad)
    x1 = min(w, int(max(tip_px[0], tail_px[0])) + pad + 1)
    y0 = max(0, int(min(tip_px[1], tail_px[1])) - pad)
    y1 = min(h, int(max(tip_px[1], tail_px[1])) + pad + 1)
    ys, xs = np.nonzero(mask[y0:y1, x0:x1])
    if len(xs) < 24:
        return tail_s, 1.0
    pts_s = view.straighten(np.column_stack([xs + x0, ys + y0])).astype(np.float32)
    rel = pts_s - tip_s
    proj = rel @ u
    perp = rel @ n_vec
    in_corridor = (np.abs(perp) <= 18.0) & (proj >= -4.0) & (proj <= length + 16.0)
    if int(in_corridor.sum()) < 24:
        return tail_s, 1.0
    _o, d_s, quality = detect._axis(pts_s[in_corridor])
    if float(d_s @ u) < 0.0:
        d_s = -d_s
    if float(d_s @ u) < 0.90:  # > ~25 deg off NN axis: likely shadow/noise
        return tail_s, 1.0
    return tip_s + d_s * length, quality


def find_dart(after: np.ndarray, mask: np.ndarray, H,
              strength: np.ndarray | None = None) -> "detect.DartLine | None":
    """Predict (tip, tail) on the changed crop and return a `detect.DartLine`."""
    if not available():
        return None
    if detect.changed_fraction(mask) > detect.MAX_DART_FRACTION:
        return None
    comps = detect._dart_components(mask)
    if comps is None:
        return None
    labels, areas, _cents, _biggest, keep = comps
    area = int(areas[keep].sum())
    if area < detect.min_dart_area(mask.shape):
        return None
    dart_mask = np.where(np.isin(labels, keep), np.uint8(255), np.uint8(0))
    box = _box_from_mask(dart_mask)
    if box is None:
        return None
    x0, y0, x1, y1 = box
    crop = after[y0:y1, x0:x1]
    blob = cv2.dnn.blobFromImage(crop, 1.0 / 255.0, (INPUT_SIZE, INPUT_SIZE), swapRB=True, crop=False)
    net = _get_net()
    net.setInput(blob)
    out = net.forward()
    decoded = decode_pose(out, box, mask=dart_mask)
    if decoded is None:
        return None
    tip_px, tail_px, conf = decoded
    view = calib.view(H)
    tip_px = _refine_tip(dart_mask, tip_px, tail_px, view=view, strength=strength)
    tip_s = view.straighten(np.vstack([tip_px]))[0]
    tail_s, quality = _refine_axis(dart_mask, tip_px, tail_px, view)
    ends_straight = np.vstack([tip_s, tail_s])
    a, b = detect.to_board(view.H, ends_straight)
    direction = b - a
    norm = float(np.linalg.norm(direction))
    if norm < 1e-6:
        return None
    tail_px_out = view.bend(tail_s)[0]
    return detect.DartLine(
        point=a,
        direction=direction / norm,
        tip=a,
        area=area,
        ends_px=np.vstack([tip_px, tail_px_out]),
        tip_px=tip_px,
        weight=max(0.5, quality) * (1.0 + conf),
    )
