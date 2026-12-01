# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only

"""Export 320x320 dart crops and YOLO-pose (2-keypoint: tip, tail) labels.

Reads saved problem reports in `data/reports/` (pre-labeled using the classical
`detect.find_dart` output so you only fix wrong tips) and can also generate
synthetic crops with exact ground-truth keypoints from `tests.test_vision`.

  python3 -m tools.export_crops --out data/pose_dataset --preview
  python3 -m tools.export_crops --out data/pose_dataset --synthetic 200
"""
import argparse
import json
from pathlib import Path

import cv2
import numpy as np

from server import calib, detect
from server.detect_nn import crop_box

CROP_SIZE = 320


def to_yolo_pose(box: tuple[int, int, int, int], tip_px: np.ndarray,
                 tail_px: np.ndarray) -> str:
    """Format 1-class, 2-keypoint (tip, tail) YOLO-pose label line."""
    x0, y0, x1, y1 = box
    bw, bh = max(1.0, float(x1 - x0)), max(1.0, float(y1 - y0))
    tx, ty = (float(tip_px[0]) - x0) / bw, (float(tip_px[1]) - y0) / bh
    fx, fy = (float(tail_px[0]) - x0) / bw, (float(tail_px[1]) - y0) / bh
    pts_x = [np.clip(tx, 0.0, 1.0), np.clip(fx, 0.0, 1.0)]
    pts_y = [np.clip(ty, 0.0, 1.0), np.clip(fy, 0.0, 1.0)]
    min_x, max_x = max(0.0, min(pts_x) - 0.08), min(1.0, max(pts_x) + 0.08)
    min_y, max_y = max(0.0, min(pts_y) - 0.08), min(1.0, max(pts_y) + 0.08)
    cx, cy = (min_x + max_x) / 2, (min_y + max_y) / 2
    w, h = max(0.05, max_x - min_x), max(0.05, max_y - min_y)
    return (f"0 {cx:.6f} {cy:.6f} {w:.6f} {h:.6f} "
            f"{pts_x[0]:.6f} {pts_y[0]:.6f} 2 {pts_x[1]:.6f} {pts_y[1]:.6f} 2\n")


def _save_sample(out: Path, split: str, stem: str, after: np.ndarray,
                 box: tuple[int, int, int, int], tip_px: np.ndarray,
                 tail_px: np.ndarray, preview: bool) -> None:
    x0, y0, x1, y1 = box
    crop = cv2.resize(after[y0:y1, x0:x1], (CROP_SIZE, CROP_SIZE), interpolation=cv2.INTER_AREA)
    img_dir = out / "images" / split
    lbl_dir = out / "labels" / split
    img_dir.mkdir(parents=True, exist_ok=True)
    lbl_dir.mkdir(parents=True, exist_ok=True)
    cv2.imwrite(str(img_dir / f"{stem}.jpg"), crop)
    (lbl_dir / f"{stem}.txt").write_text(to_yolo_pose(box, tip_px, tail_px))
    if preview:
        prev_dir = out / "preview"
        prev_dir.mkdir(parents=True, exist_ok=True)
        vis = crop.copy()
        sx, sy = CROP_SIZE / max(1, x1 - x0), CROP_SIZE / max(1, y1 - y0)
        tp = (int((tip_px[0] - x0) * sx), int((tip_px[1] - y0) * sy))
        fp = (int((tail_px[0] - x0) * sx), int((tail_px[1] - y0) * sy))
        cv2.line(vis, tp, fp, (255, 200, 0), 2)
        cv2.circle(vis, tp, 5, (0, 255, 0), -1)   # green = tip
        cv2.circle(vis, fp, 5, (0, 0, 255), -1)   # red = tail
        cv2.imwrite(str(prev_dir / f"{stem}.jpg"), vis)


def _mask_overlap(mask_dil: np.ndarray, tip_px: np.ndarray, tail_px: np.ndarray) -> float:
    h, w = mask_dil.shape[:2]
    ts = np.linspace(0.0, 1.0, 21)[:, None]
    pts = tip_px + ts * (tail_px - tip_px)
    xi = np.clip(np.round(pts[:, 0]).astype(int), 0, w - 1)
    yi = np.clip(np.round(pts[:, 1]).astype(int), 0, h - 1)
    inside = (pts[:, 0] >= 0) & (pts[:, 0] < w) & (pts[:, 1] >= 0) & (pts[:, 1] < h)
    return float(((mask_dil[yi, xi] > 0) & inside).mean())


def export_reports(reports_dir: Path, out: Path, thresh: int, preview: bool) -> int:
    count = 0
    kernel = np.ones((9, 9), np.uint8)
    for r_idx, rpath in enumerate(sorted(reports_dir.glob("*/report.json"))):
        split = "val" if r_idx % 5 == 0 else "train"
        folder = rpath.parent
        try:
            rep = json.loads(rpath.read_text())
        except (OSError, ValueError):
            continue
        H = {c: calib.view(p) for c, p in rep["calibration"].items() if p}
        for look in rep["looks"]:
            if look.get("outcome") != "dart" or not look.get("event"):
                continue
            ev_xy = np.array([look["event"]["x"], look["event"]["y"]], dtype=np.float64)
            for cam, c in look["cameras"].items():
                if cam not in H:
                    continue
                before = calib.read_picture(folder / c["before"])
                after = calib.read_picture(folder / c["after"])
                if before is None or after is None:
                    continue
                mask = detect.diff_mask(before, after, thresh=thresh)
                if cv2.countNonZero(mask) < detect.MIN_DART_AREA:
                    continue
                if detect.changed_fraction(mask) > detect.MAX_DART_FRACTION:
                    continue
                line = detect.find_dart(mask, H[cam], detect.diff_strength(before, after))
                if line is None or line.tip_px is None or line.ends_px is None:
                    continue
                if float(np.linalg.norm(line.tip - ev_xy)) > 25.0:
                    continue
                box = crop_box(mask)
                if box is None:
                    continue
                d0 = np.linalg.norm(line.ends_px[0] - line.tip_px)
                d1 = np.linalg.norm(line.ends_px[1] - line.tip_px)
                tail_px = line.ends_px[1] if d0 <= d1 else line.ends_px[0]
                if np.linalg.norm(tail_px - line.tip_px) < 20.0:
                    continue
                mask_dil = cv2.dilate(mask, kernel)
                if _mask_overlap(mask_dil, line.tip_px, tail_px) < 0.50:
                    continue
                stem = f"rep_{rep['id']}_l{look['n']}_c{cam}"
                _save_sample(out, split, stem, after, box, line.tip_px, tail_px, preview)
                count += 1
    return count


_BEND_MAPS: dict[tuple[int, int, float], tuple[np.ndarray, np.ndarray]] = {}


def _bend_fast(img: np.ndarray, k: float) -> np.ndarray:
    if k == 0.0:
        return img
    h, w = img.shape[:2]
    key = (w, h, k)
    if key not in _BEND_MAPS:
        f = max(w, h)
        xs, ys = np.meshgrid(np.arange(w, dtype=np.float64), np.arange(h, dtype=np.float64))
        xd, yd = (xs - w / 2) / f, (ys - h / 2) / f
        xu, yu = xd.copy(), yd.copy()
        for _ in range(20):
            s = 1 + k * (xu * xu + yu * yu)
            xu, yu = xd / s, yd / s
        _BEND_MAPS[key] = ((xu * f + w / 2).astype(np.float32), (yu * f + h / 2).astype(np.float32))
    mx, my = _BEND_MAPS[key]
    return cv2.remap(img, mx, my, cv2.INTER_LINEAR, borderValue=(25, 25, 25))


def _render_realistic(tv, P, darts, styles, rng, shadow_vec=None, alpha=1.0, beta=0.0):
    Hp = P[:, [0, 1, 3]]
    tex_to_mm = np.array([[1 / tv.TEX_SCALE, 0, -tv.TEX_C / tv.TEX_SCALE],
                          [0, -1 / tv.TEX_SCALE, tv.TEX_C / tv.TEX_SCALE], [0, 0, 1]])
    img = cv2.warpPerspective(tv.TEX, Hp @ tex_to_mm, (tv.W, tv.H), borderValue=(25, 25, 25))
    if shadow_vec is not None:
        for tip, tail in darts:
            s_tip = tv.project(P, tip)
            s_tail = tv.project(P, np.array([tip[0] + shadow_vec[0], tip[1] + shadow_vec[1], 0.0]))
            cv2.line(img, tuple(map(int, s_tip)), tuple(map(int, s_tail)), (35, 35, 35), 4, cv2.LINE_AA)
    for (tip, tail), (barrel_col, flight_col, flight_w) in zip(darts, styles):
        a, b = tv.project(P, tip), tv.project(P, tail)
        p_bar = a + (b - a) * 0.22
        p_shf = a + (b - a) * 0.56
        p_flt = a + (b - a) * 0.76
        cv2.line(img, tuple(map(int, a)), tuple(map(int, p_bar)), (145, 145, 155), 2, cv2.LINE_AA)
        cv2.line(img, tuple(map(int, p_bar)), tuple(map(int, p_shf)), barrel_col, 5, cv2.LINE_AA)
        cv2.line(img, tuple(map(int, p_shf)), tuple(map(int, p_flt)), (45, 45, 50), 3, cv2.LINE_AA)
        cv2.line(img, tuple(map(int, p_flt)), tuple(map(int, b)), flight_col, flight_w, cv2.LINE_AA)
    img = img.astype(np.float32) * alpha + beta + rng.normal(0, 2.5, img.shape)
    return np.clip(img, 0, 255).astype(np.uint8)


def export_synthetic(n_throws: int, out: Path, preview: bool) -> int:
    from tests import test_vision as tv
    rng = np.random.default_rng(42)
    barrel_cols = [(165, 165, 175), (60, 60, 68), (85, 160, 190), (120, 125, 135)]
    flight_cols = [(50, 75, 235), (220, 75, 45), (30, 30, 35), (225, 225, 230), (50, 175, 70), (45, 200, 220)]
    k_choices = [0.0, 0.0, 0.3, 0.5, 0.7, 0.9]
    count = 0
    for i in range(n_throws):
        radius = float(rng.uniform(245, 370))
        height = float(rng.uniform(75, 145))
        aim = (float(rng.uniform(-90, 90)), float(rng.uniform(-90, 90)))
        ang0 = float(rng.uniform(0, 120))
        cams = [tv.make_camera(ang0 + a, radius=radius, height=height, aim=aim) for a in (0, 120, 240)]
        k = float(k_choices[i % len(k_choices)])
        alpha = float(rng.uniform(0.78, 1.20))
        beta = float(rng.uniform(-22, 16))
        shadow = (float(rng.uniform(-65, 65)), float(rng.uniform(-65, 65))) if rng.random() < 0.3 else None

        darts, styles = [], []
        n_existing = int(rng.integers(0, 3))
        for j in range(n_existing + 1):
            if j > 0 and darts and rng.random() < 0.45:
                base = darts[0][0]
                tx = float(np.clip(base[0] + rng.uniform(-35, 35), -180, 180))
                ty = float(np.clip(base[1] + rng.uniform(-35, 35), -180, 180))
            else:
                r = float(rng.uniform(0, 185))
                ang = float(rng.uniform(0, 360))
                tx, ty = r * np.cos(np.radians(ang)), r * np.sin(np.radians(ang))
            tip = np.array([tx, ty, 0.0])
            tail = tip + np.array([rng.uniform(-30, 30), rng.uniform(-20, 35), rng.uniform(105, 155)])
            darts.append((tip, tail))
            styles.append((
                barrel_cols[int(rng.integers(len(barrel_cols)))],
                flight_cols[int(rng.integers(len(flight_cols)))],
                int(rng.integers(8, 13)),
            ))

        for ci, P in enumerate(cams):
            before = _bend_fast(_render_realistic(tv, P, darts[:-1], styles[:-1], rng, shadow, alpha, beta), k)
            after = _bend_fast(_render_realistic(tv, P, darts, styles, rng, shadow, alpha, beta), k)
            tip_px = tv.project(P, darts[-1][0])
            tail_px = tv.project(P, darts[-1][1])
            if k != 0.0:
                tip_px = tv.bend_point(tip_px, k, (tv.W, tv.H))
                tail_px = tv.bend_point(tail_px, k, (tv.W, tv.H))
            if not (0 <= tip_px[0] < tv.W and 0 <= tip_px[1] < tv.H):
                continue
            if not (0 <= tail_px[0] < tv.W and 0 <= tail_px[1] < tv.H):
                continue
            mask = detect.diff_mask(before, after)
            box = crop_box(mask)
            if box is None:
                continue
            x0, y0, x1, y1 = box
            if not (x0 <= tip_px[0] <= x1 and y0 <= tip_px[1] <= y1):
                continue
            if not (x0 <= tail_px[0] <= x1 and y0 <= tail_px[1] <= y1):
                continue
            split = "val" if i % 5 == 0 else "train"
            _save_sample(out, split, f"syn_{i:04d}_c{ci}", after, box, tip_px, tail_px, preview)
            count += 1
    return count


def write_yaml(out: Path) -> None:
    yaml_text = (
        f"path: {out.resolve()}\n"
        "train: images/train\n"
        "val: images/val\n"
        "kpt_shape: [2, 3]\n"
        "flip_idx: [0, 1]\n"
        "names:\n"
        "  0: dart\n"
    )
    (out / "dataset.yaml").write_text(yaml_text)


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--reports", type=Path, default=Path("data/reports"))
    ap.add_argument("--out", type=Path, default=Path("data/pose_dataset"))
    ap.add_argument("--thresh", type=int, default=28, help="diff_mask threshold for report crops")
    ap.add_argument("--synthetic", type=int, default=0, help="also generate N synthetic 3-cam throws")
    ap.add_argument("--preview", action="store_true", help="write annotated preview crops")
    args = ap.parse_args()

    n_rep = export_reports(args.reports, args.out, args.thresh, args.preview)
    n_syn = export_synthetic(args.synthetic, args.out, args.preview) if args.synthetic > 0 else 0
    write_yaml(args.out)
    print(f"Exported {n_rep} report crops + {n_syn} synthetic crops -> {args.out}")
    print(f"Dataset YAML: {args.out / 'dataset.yaml'}")


if __name__ == "__main__":
    main()
