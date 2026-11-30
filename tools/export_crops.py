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


def export_reports(reports_dir: Path, out: Path, thresh: int, preview: bool) -> int:
    count = 0
    for r_idx, rpath in enumerate(sorted(reports_dir.glob("*/report.json"))):
        split = "val" if r_idx % 5 == 0 else "train"
        folder = rpath.parent
        rep = json.loads(rpath.read_text())
        H = {c: calib.view(p) for c, p in rep["calibration"].items() if p}
        for look in rep["looks"]:
            for cam, c in look["cameras"].items():
                if cam not in H:
                    continue
                before = calib.read_picture(folder / c["before"])
                after = calib.read_picture(folder / c["after"])
                mask = detect.diff_mask(before, after, thresh=thresh)
                if detect.changed_fraction(mask) > detect.MAX_DART_FRACTION:
                    continue
                line = detect.find_dart(mask, H[cam], detect.diff_strength(before, after))
                if line is None or line.tip_px is None or line.ends_px is None:
                    continue
                box = crop_box(mask)
                if box is None:
                    continue
                d0 = np.linalg.norm(line.ends_px[0] - line.tip_px)
                d1 = np.linalg.norm(line.ends_px[1] - line.tip_px)
                tail_px = line.ends_px[1] if d0 <= d1 else line.ends_px[0]
                stem = f"rep_{rep['id']}_l{look['n']}_c{cam}"
                _save_sample(out, split, stem, after, box, line.tip_px, tail_px, preview)
                count += 1
    return count


def export_synthetic(n_throws: int, out: Path, preview: bool) -> int:
    from tests import test_vision as tv
    rng = np.random.default_rng(42)
    cams = [tv.make_camera(a) for a in (0, 120, 240)]
    count = 0
    for i in range(n_throws):
        darts = []
        n_existing = int(rng.integers(0, 3))
        for _ in range(n_existing + 1):
            r = float(rng.uniform(0, 175))
            ang = float(rng.uniform(0, 360))
            tx = r * np.cos(np.radians(ang))
            ty = r * np.sin(np.radians(ang))
            tip = np.array([tx, ty, 0.0])
            tail = tip + np.array([rng.uniform(-35, 35), rng.uniform(-35, 35), rng.uniform(95, 130)])
            darts.append((tip, tail))
        for ci, P in enumerate(cams):
            before = tv.render(P, darts[:-1], rng)
            after = tv.render(P, darts, rng)
            tip_px = tv.project(P, darts[-1][0])
            tail_px = tv.project(P, darts[-1][1])
            mask = detect.diff_mask(before, after)
            box = crop_box(mask)
            if box is None:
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
