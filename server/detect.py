# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only

"""Find a newly-landed dart in one camera and locate it across cameras.

Method (the same idea the commercial systems use):
  1. Diff the current frame against the frame from before the dart landed.
  2. The changed blob is the dart. Fit a straight line along its shaft.
  3. Push that line through the camera's calibration onto the board plane
     (taking out the lens's bend first, see calib.py).
     The dart's tip touches the board, so the tip lies on that line.
  4. Two or more cameras give two or more lines; they cross at the tip.
"""
from dataclasses import dataclass

import cv2
import numpy as np

from . import board, calib

MIN_DART_AREA = 150      # px of changed pixels at 720p; smaller is noise
MIN_DART_SHARE = 0.30    # fraction of changed pixels that must belong to the dart (rejects whole-frame shake)
# was 0.40: dropped real darts at 0.34/0.37 share, 2026-12-02 replay
MAX_DART_FRACTION = 0.12  # more of the frame than this changing is a hand/body
MIN_PART_AREA = 30        # px; a piece of the dart smaller than this is speckle
MAX_OFF_AXIS = 14         # px; a piece further than this from the dart's line isn't part of it
MAX_DART_LENGTH = 0.25    # of the picture's width; pieces further apart than this aren't one dart
# The steel point is thin, and over a cream bed hardly darker, so it is mostly
# lost from the mask: the tip would be put where the barrel starts, 15-30 mm
# short. Given how strongly each pixel changed (diff_strength), the dart's
# line is followed on from there for as long as it still changed this much.
POINT_CHANGE = 14         # 0-255, in any one colour
POINT_REACH = 0.05        # of the picture's longer side: the furthest it is followed
POINT_GAP = 2             # px along the line that may show no change (a wire crossing it)


def diff_mask(before: np.ndarray, after: np.ndarray, thresh: int = 28) -> np.ndarray:
    diff = cv2.absdiff(before, after)
    if diff.ndim == 3:
        # Max across BGR channels: a steel point or coloured flight over a
        # matching-luminance bed shows up clearly where greyscale loses it.
        diff = np.maximum(np.maximum(diff[:, :, 0], diff[:, :, 1]), diff[:, :, 2])
    diff = cv2.GaussianBlur(diff, (5, 5), 0)
    mask = cv2.threshold(diff, thresh, 255, cv2.THRESH_BINARY)[1]
    k = np.ones((3, 3), np.uint8)
    mask = cv2.morphologyEx(mask, cv2.MORPH_OPEN, k)
    return cv2.morphologyEx(mask, cv2.MORPH_CLOSE, k, iterations=2)


def diff_strength(before: np.ndarray, after: np.ndarray) -> np.ndarray:
    """How much each pixel changed, in whichever colour changed most: a
    steel point over a cream bed changes the blue far more than the grey."""
    return cv2.absdiff(before, after).max(axis=2)


def _follow_point(strength: np.ndarray, view, tip: np.ndarray, out: np.ndarray) -> np.ndarray:
    """From `tip` (straightened px), go on in direction `out` for as long as
    the picture changed along the line: where the thin point really ends."""
    h, w = strength.shape[:2]
    reach = int(POINT_REACH * max(h, w))
    across = np.array([-out[1], out[0]])
    steps = np.arange(1, reach + 1)
    offsets = np.arange(-2, 3)
    pts = tip + steps[:, None, None] * out + offsets[None, :, None] * across
    px = np.asarray(view.bend(pts.reshape(-1, 2)), np.float64).reshape(len(steps), len(offsets), 2)
    xi, yi = np.round(px[..., 0]).astype(int), np.round(px[..., 1]).astype(int)
    inside = (xi >= 0) & (xi < w) & (yi >= 0) & (yi < h)
    seen = np.where(inside, strength[np.clip(yi, 0, h - 1), np.clip(xi, 0, w - 1)], 0).max(axis=1)
    seen = np.convolve(seen.astype(np.float64), np.ones(3) / 3, "same")  # one bright speck isn't a point
    last, gap = 0, 0
    for i, v in enumerate(seen):
        if v >= POINT_CHANGE:
            last, gap = i + 1, 0
        else:
            gap += 1
            if gap > POINT_GAP:
                break
    return tip + out * last


def min_dart_area(shape) -> int:
    """Minimum changed pixels for a dart at `shape` (scaled from 720p, never below MIN_DART_AREA)."""
    h, w = shape[:2]
    return max(MIN_DART_AREA, round(MIN_DART_AREA * (h * w) / (1280 * 720)))


def changed_fraction(mask: np.ndarray) -> float:
    return float(cv2.countNonZero(mask)) / mask.size


@dataclass
class DartLine:
    """A dart seen by one camera, expressed on the board plane (mm)."""
    point: np.ndarray      # a point on the line
    direction: np.ndarray  # unit vector
    tip: np.ndarray        # this camera's own guess at the tip
    area: int
    # Where that was in the camera's picture (px), kept for problem reports.
    ends_px: np.ndarray | None = None  # the two ends of the dart
    tip_px: np.ndarray | None = None
    weight: float = 1.0    # line-fit quality (higher for slender side-views, lower for end-on blobs)


def to_board(H: np.ndarray, pts) -> np.ndarray:
    pts = np.asarray(pts, dtype=np.float64).reshape(-1, 1, 2)
    return cv2.perspectiveTransform(pts, H).reshape(-1, 2)


def _axis(pts: np.ndarray) -> tuple[np.ndarray, np.ndarray, float]:
    """The line along a dart, as (point, unit direction, quality) in pixels.

    A plain line fit is pulled about by the flight, which is most of the
    dart's pixels and an asymmetric shape. After a first rough fit, take the
    midpoint and width at each pixel step along the dart and fit to the
    midpoints weighted inversely by width (Huber IRLS), so the narrow
    cylindrical barrel/shaft dominates while the wide flight carries little
    weight. Also returns a quality score (0.25..3.0) reflecting slenderness
    and barrel straightness.
    """
    vx, vy, x0, y0 = cv2.fitLine(pts, cv2.DIST_HUBER, 0, 0.01, 0.01).ravel()
    d = np.array([vx, vy], dtype=np.float64)
    o = np.array([x0, y0], dtype=np.float64)
    n_vec = np.array([-d[1], d[0]])
    rel = pts - o
    t_raw = np.round(rel @ d).astype(int)
    u_raw = rel @ n_vec
    t0 = int(t_raw.min())
    t = t_raw - t0
    span = int(t.max()) + 1
    lo = np.full(span, np.inf)
    hi = np.full(span, -np.inf)
    np.minimum.at(lo, t, u_raw)
    np.maximum.at(hi, t, u_raw)
    steps = np.nonzero(np.isfinite(lo))[0]
    if len(steps) < 8:
        return o, d, 0.5
    xs = (steps + t0).astype(np.float64)
    mids = (lo[steps] + hi[steps]) * 0.5
    widths = hi[steps] - lo[steps]

    # Barrel, shaft and point slices (<= 18 px wide) all get full weight 1.0;
    # only the wide, asymmetric flight (> 18 px) decays smoothly so it cannot
    # yank the fitted line off-axis.
    narrow = widths <= 18.0
    excess = np.maximum(0.0, widths - 18.0)
    w_base = 1.0 / (1.0 + (excess / 10.0) ** 2)

    w = w_base.copy()
    a, b = 0.0, 0.0
    for _ in range(3):
        ws = float(w.sum())
        if ws < 1e-9:
            break
        mx = float((w * xs).sum() / ws)
        my = float((w * mids).sum() / ws)
        dx = xs - mx
        denom = float((w * dx * dx).sum())
        if denom < 1e-6:
            break
        a = float((w * dx * (mids - my)).sum() / denom)
        b = my - a * mx
        res = np.abs(mids - (a * xs + b))
        huber = np.where(res <= 2.5, 1.0, 2.5 / np.maximum(res, 1e-6))
        w = w_base * huber

    o_new = o + b * n_vec
    d_new = d + a * n_vec
    d_new /= max(float(np.linalg.norm(d_new)), 1e-9)

    ref = narrow if int(narrow.sum()) >= 6 else np.ones(len(steps), dtype=bool)
    barrel_w = max(4.0, float(np.median(widths[ref])))
    length = float(steps[-1] - steps[0])
    fit_err = float(np.median(np.abs(mids[ref] - (a * xs[ref] + b))))
    slender = min(3.0, (length / barrel_w) / 8.0)
    quality = float(np.clip(slender / (1.0 + fit_err * 0.4), 0.25, 3.0))
    return o_new, d_new, quality


def _dart_components(mask: np.ndarray):
    """Connected components near the biggest changed blob, or None if empty."""
    n, labels, stats, cents = cv2.connectedComponentsWithStats(mask, connectivity=8)
    if n < 2:
        return None
    areas = stats[:, cv2.CC_STAT_AREA]
    biggest = 1 + int(np.argmax(areas[1:]))
    reach = MAX_DART_LENGTH * max(mask.shape)
    near_biggest = np.linalg.norm(cents - cents[biggest], axis=1) <= reach
    keep = [i for i in range(1, n) if (areas[i] >= MIN_PART_AREA and near_biggest[i]) or i == biggest]
    return labels, areas, cents, biggest, keep


def _seed_axis(pts_by_id: dict[int, np.ndarray], biggest: int, keep: list[int]) -> tuple[np.ndarray, np.ndarray]:
    """Pick an initial (point, direction) through `biggest` that captures the
    most pixels across `keep` without being tilted by distant specks or shake."""
    all_pts = np.vstack([pts_by_id[i] for i in keep])
    candidates = []
    if len(pts_by_id[biggest]) >= 16:
        candidates.append(_axis(pts_by_id[biggest])[:2])
    for j in keep:
        if j != biggest:
            candidates.append(_axis(np.vstack([pts_by_id[biggest], pts_by_id[j]]))[:2])
    best_od, best_score = None, -1.0
    for o_c, d_c in candidates:
        perp = np.abs((all_pts - o_c) @ np.array([-d_c[1], d_c[0]]))
        score = float((perp <= MAX_OFF_AXIS).sum()) + 0.5 * float((perp <= 6.0).sum())
        if score > best_score:
            best_score = score
            best_od = (o_c, d_c)
    return best_od if best_od is not None else _axis(all_pts)[:2]


def find_dart(mask: np.ndarray, H, strength: np.ndarray | None = None,
              after: np.ndarray | None = None) -> DartLine | None:
    """Locate the dart blob in a diff mask. H is the camera's calibration: a
    calib.View, or a bare image px -> board mm homography. With `strength`
    (diff_strength of the same two pictures), the thin point is followed
    past the end of the blob. When `after` is given and an ONNX pose model
    is installed, `detect_nn.find_dart` runs first with classical fallback;
    the fallback keeps the shake (MIN_DART_SHARE) and size (min_dart_area)
    checks below, so non-dart blobs still come back None."""
    if after is not None:
        from . import detect_nn
        nn = detect_nn.find_dart(after, mask, H, strength=strength)
        if nn is not None:
            return nn
    view = calib.view(H)
    H = view.H
    comps = _dart_components(mask)
    if comps is None:
        return None
    labels, areas, cents, biggest, keep = comps
    # Straight through the lens: a straight dart is a straight line again.
    pts_by_id = {}
    for i in keep:
        ys, xs = np.nonzero(labels == i)
        pts_by_id[i] = view.straighten(np.column_stack([xs, ys])).astype(np.float32)
    cent_s = {i: view.straighten(cents[i : i + 1])[0] for i in keep}

    quality = 1.0
    if len(keep) > 1:
        o, d = _seed_axis(pts_by_id, biggest, keep)
        n_vec = np.array([-d[1], d[0]])
        keep = [i for i in keep if abs((cent_s[i] - o) @ n_vec) <= MAX_OFF_AXIS or i == biggest]
    for _ in range(3):
        pts = np.vstack([pts_by_id[i] for i in keep])
        o, d, quality = _axis(pts)
        n_vec = np.array([-d[1], d[0]])
        on_line = [i for i in keep if abs((cent_s[i] - o) @ n_vec) <= MAX_OFF_AXIS or i == biggest]
        if len(on_line) == len(keep):
            break
        keep = on_line
    pts = np.vstack([pts_by_id[i] for i in keep])
    total = int(areas[keep].sum())
    if total < min_dart_area(mask.shape):
        return None
    mask_px = int(cv2.countNonZero(mask))
    if mask_px > 0 and total / mask_px < MIN_DART_SHARE:
        return None

    t = (pts - o) @ d
    ends = np.array([o + d * t.min(), o + d * t.max()])

    # Which end is the tip? H's third row measures distance from the board's
    # horizon line in the image; the end nearer the camera (the tip, since the
    # flight's "shadow" falls away from the camera) has the larger value.
    w = np.abs(H[2, 0] * ends[:, 0] + H[2, 1] * ends[:, 1] + H[2, 2])
    tip_img = ends[int(np.argmax(w))]
    # Refine: keep the very end of the dart along its length, but centre it
    # across the width of the last few px (the point may sit off the fitted line).
    near = pts[np.linalg.norm(pts - tip_img, axis=1) < 6]
    if len(near):
        across = np.array([-d[1], d[0]])
        tip_img = tip_img + across * float(((near - tip_img) @ across).mean())
    if strength is not None:
        other = ends[1 - int(np.argmax(w))]
        out = (tip_img - other) / max(np.linalg.norm(tip_img - other), 1e-6)
        tip_img = _follow_point(strength, view, tip_img, out)

    a, b = to_board(H, ends)
    direction = b - a
    norm = np.linalg.norm(direction)
    if norm < 1e-6:
        return None
    # ends_px and tip_px go on the camera's own picture, so they are bent back.
    return DartLine(point=a, direction=direction / norm,
                    tip=to_board(H, [tip_img])[0], area=total, ends_px=view.bend(ends), tip_px=view.bend(tip_img)[0],
                    weight=quality)


# A dart on a wire: where the cameras' lines cross can be a millimetre or two
# out, and on some set-ups each of x and y is set by one camera alone, so it
# lands on the wrong side (players' reports, 25 Nov 2026). When the crossing is
# this close to another bed, the bed that at least two cameras' own tips agree
# on wins, counting only tips this near the crossing (a camera that sees the
# dart end-on puts its tip 15-35 mm out).
WIRE_MM = 2.0
WIRE_TIP_MM = 10.0
_WIRE_GRID = [np.array([dx, dy]) for dx in np.linspace(-WIRE_MM, WIRE_MM, 17)
              for dy in np.linspace(-WIRE_MM, WIRE_MM, 17) if dx * dx + dy * dy <= WIRE_MM * WIRE_MM]


def _bed(p) -> tuple[int, int]:
    s = board.score(float(p[0]), float(p[1]))
    return s["seg"], s["mult"]


def _wire_vote(x: np.ndarray, lines: list[DartLine]) -> np.ndarray:
    """x, or the nearest point in the bed the cameras' tips agree on (see WIRE_MM)."""
    near = {}  # each bed within WIRE_MM of x: its nearest point to x
    for d in sorted(_WIRE_GRID, key=lambda d: float(d @ d)):
        near.setdefault(_bed(x + d), x + d)
    if len(near) < 2:
        return x
    votes = {}
    for ln in lines:
        bed = _bed(ln.tip)
        if bed in near and np.linalg.norm(ln.tip - x) <= WIRE_TIP_MM:
            votes[bed] = votes.get(bed, 0) + 1
    if not votes:
        return x
    most = max(votes.values())
    winners = [b for b, n in votes.items() if n == most]
    if most < 2 or len(winners) > 1 or winners[0] == _bed(x):
        return x
    return near[winners[0]]


def locate(lines: list[DartLine]) -> tuple[np.ndarray, float] | None:
    """Combine per-camera sightings into one board position.

    Returns (xy_mm, confidence 0..1) or None.
    """
    if not lines:
        return None
    if len(lines) == 1:
        return lines[0].tip, 0.3  # single camera: usable but shaky
    found = _cross(lines)
    return None if found is None else (_wire_vote(found[0], lines), found[1])


SHALLOW_SIN = 0.25  # ~14.5 deg: 2-camera crossing shallower than this amplifies angle noise


def _cross(lines: list[DartLine]) -> tuple[np.ndarray, float] | None:
    """Where two or more cameras' lines cross, and how sure that is."""

    def intersect(ls):
        A = np.zeros((2, 2))
        b = np.zeros(2)
        for ln in ls:
            P = (np.eye(2) - np.outer(ln.direction, ln.direction)) * ln.weight
            A += P
            b += P @ ln.point
        if abs(np.linalg.det(A)) < 1e-6:  # near-parallel lines
            return None
        return np.linalg.solve(A, b)

    def residual(x, ls):
        return max(abs(ln.direction[0] * (x - ln.point)[1] - ln.direction[1] * (x - ln.point)[0])
                   for ln in ls)

    x = intersect(lines)
    if x is None:
        ws = np.array([max(0.1, ln.weight) for ln in lines], dtype=np.float64)
        return np.average([ln.tip for ln in lines], axis=0, weights=ws), 0.3
    if len(lines) == 2:
        d0, d1 = lines[0].direction, lines[1].direction
        sin_theta = abs(float(d0[0] * d1[1] - d0[1] * d1[0]))
        if sin_theta < SHALLOW_SIN:
            ws = np.array([max(0.1, lines[0].weight), max(0.1, lines[1].weight)], dtype=np.float64)
            tip_avg = np.average([lines[0].tip, lines[1].tip], axis=0, weights=ws)
            alpha = (sin_theta / SHALLOW_SIN) ** 2
            x = alpha * x + (1.0 - alpha) * tip_avg
            return x, round(0.35 + 0.45 * alpha, 2)
    res = residual(x, lines)
    if len(lines) >= 3 and res > 4.0:
        # One camera probably saw something odd; try dropping each in turn.
        best = None
        for i in range(len(lines)):
            sub = lines[:i] + lines[i + 1:]
            xs = intersect(sub)
            if xs is not None:
                r = residual(xs, sub)
                # Pairs always intersect exactly, so judge them by how well
                # they agree with the cameras' own tip guesses.
                r += np.mean([np.linalg.norm(xs - ln.tip) for ln in sub])
                if best is None or r < best[1]:
                    best = (xs, r)
        if best is not None:
            return best[0], 0.6
    conf = 0.95 if len(lines) >= 3 else 0.8
    if res > 4.0:
        conf = 0.5
    return x, conf


# One camera's tip is unsure mostly ALONG the dart (where along its line the
# point really is) and much less across it. These are the spreads, in mm, for
# a dart seen clearly at ODDS_REF_MM_PER_PX; tuned from players' corrections.
ODDS_ALONG_MM = 4.0
ODDS_ACROSS_MM = 2.0
ODDS_REF_MM_PER_PX = 0.6
_GRID = np.linspace(-3, 3, 21)
_WEIGHTS = np.exp(-0.5 * (_GRID[:, None] ** 2 + _GRID[None, :] ** 2))


def bed_odds(line: DartLine, view, along: float = ODDS_ALONG_MM, across: float = ODDS_ACROSS_MM) -> list[dict]:
    """How likely each bed is for a dart one camera saw: up to three
    {"seg", "mult", "p"}, likeliest first.

    The tip's position is taken as a spread longer along the dart's line than
    across it, wider when the camera sees that part of the board coarsely or
    saw little of the dart, and the spread is added up inside each bed. A fixed
    grid, not random samples, so the same dart always gets the same odds."""
    view = calib.view(view)
    k = 1.0
    if line.tip_px is not None:
        a, b = view.to_board([line.tip_px, np.asarray(line.tip_px) + (1.0, 0.0)])
        k = max(1.0, float(np.linalg.norm(b - a)) / ODDS_REF_MM_PER_PX)
    if line.area < 2 * MIN_DART_AREA:
        k *= 1.5
    d = line.direction / np.linalg.norm(line.direction)
    n = np.array([-d[1], d[0]])
    totals: dict[tuple[int, int], float] = {}
    for i, u in enumerate(_GRID * along * k):
        for j, v in enumerate(_GRID * across * k):
            x, y = line.tip + u * d + v * n
            s = board.score(x, y)
            key = (s["seg"], s["mult"])
            totals[key] = totals.get(key, 0.0) + _WEIGHTS[i, j]
    whole = float(_WEIGHTS.sum())
    best = sorted(totals.items(), key=lambda kv: -kv[1])[:3]
    return [{"seg": int(seg), "mult": int(mult), "p": round(float(w) / whole, 2)} for (seg, mult), w in best]
