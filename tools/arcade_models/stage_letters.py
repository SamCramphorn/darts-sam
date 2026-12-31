# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only
"""A sign-writer's alphabet of our own: capitals, figures and a few marks, drawn as strokes one unit high.

Being strokes, the same letters serve a painted fascia, a faded wall advert and a message sprayed on a shutter;
only the weight, slant, ends and wobble change. No font file is involved.
"""
import math

import numpy as np

from stage_paint import F, clamp, rng

T = 0.17  # the usual stroke width
W = 0.60  # the usual letter width


def _bend(cx, cy, r, a0, a1, n=5):
    return [(cx + r * math.cos(math.radians(a0 + (a1 - a0) * i / n)), cy + r * math.sin(math.radians(a0 + (a1 - a0) * i / n)))
            for i in range(n + 1)]


def _glyphs(t):
    """Letter -> (width, strokes); each stroke is a line of points down the middle of the brush."""
    h = t / 2
    L, B, U, p = h, h, 1 - h, 0.2
    R = W - h
    c = W / 2
    ne, nw = _bend(R - p, U - p, p, 0, 90), _bend(L + p, U - p, p, 90, 180)
    sw, se = _bend(L + p, B + p, p, 180, 270), _bend(R - p, B + p, p, 270, 360)
    ring = ne + nw + sw + se + [(R, U - p)]
    bowl = lambda top, low, r: [(L, top), (R - r, top)] + _bend(R - r, (top + low) / 2, (top - low) / 2, 90, -90, 8) + [(L, low)]
    g = {
        'A': (W + 0.04, [[(L - 0.03, -0.1), (c + 0.02, 1.12)], [(R + 0.07, -0.1), (c + 0.02, 1.12)], [(L + 0.1, 0.26), (R - 0.06, 0.26)]]),
        'B': (W, [[(L, 0), (L, 1)], bowl(U, 0.52, 0.2), bowl(0.52, B, 0.17)]),
        'C': (W, [[(R, 0.68)] + ne + nw + sw + se + [(R, 0.32)]]),
        'D': (W, [[(L, B), (L, U)] + ne[::-1] + se[::-1] + [(L, B)]]),
        'E': (W - 0.07, [[(R - 0.07, U), (L, U), (L, B), (R - 0.07, B)], [(L, 0.51), (R - 0.12, 0.51)]]),
        'F': (W - 0.08, [[(R - 0.07, U), (L, U), (L, 0)], [(L, 0.5), (R - 0.12, 0.5)]]),
        'G': (W, [[(R, 0.7)] + ne + nw + sw + se + [(R, 0.46), (c, 0.46)]]),
        'H': (W, [[(L, 0), (L, 1)], [(R, 0), (R, 1)], [(L, 0.51), (R, 0.51)]]),
        'I': (t, [[(h, 0), (h, 1)]]),
        'J': (W - 0.06, [[(R - 0.06, 1), (R - 0.06, B + p)] + [(x - 0.06, y) for x, y in se[::-1]] + sw[::-1] + [(L, 0.3)]]),
        'K': (W + 0.02, [[(L, 0), (L, 1)], [(R + 0.05, 1.1), (L + 0.04, 0.4)], [(L + 0.17, 0.6), (R + 0.07, -0.1)]]),
        'L': (W - 0.09, [[(L, 1), (L, B), (R - 0.09, B)]]),
        'M': (0.78, [[(L, 0), (L, 1)], [(0.78 - h, 0), (0.78 - h, 1)], [(L, 1.05), (0.39, 0.22)], [(0.78 - h, 1.05), (0.39, 0.22)]]),
        'N': (W + 0.02, [[(L, 0), (L, 1)], [(R + 0.02, 0), (R + 0.02, 1)], [(L, 1.0), (R + 0.02, 0.0)]]),
        'O': (W, [ring]),
        'P': (W - 0.02, [[(L, 0), (L, 1)], [(x - 0.02, y) for x, y in bowl(U, 0.44, 0.22)]]),
        'Q': (W, [ring, [(c + 0.04, 0.27), (R + 0.07, -0.05)]]),
        'R': (W, [[(L, 0), (L, 1)], bowl(U, 0.47, 0.21), [(c - 0.03, 0.47), (R + 0.04, -0.1)]]),
        'S': (W - 0.02, [[(R - 0.02, 0.7)] + [(x - 0.02, y) for x, y in ne] + nw + _bend(L + 0.17, 0.68, 0.17, 180, 270)
                         + [(x - 0.02, y) for x, y in _bend(R - 0.17, 0.34, 0.17, 90, 0)] + [(x - 0.02, y) for x, y in se[::-1]] + sw[::-1] + [(L, 0.3)]]),
        'T': (W - 0.02, [[(0, U), (W - 0.02, U)], [(c - 0.01, 0), (c - 0.01, U)]]),
        'U': (W, [[(L, 1)] + sw + se + [(R, 1)]]),
        'V': (W + 0.02, [[(L - 0.03, 1.1), (c + 0.01, -0.1)], [(R + 0.05, 1.1), (c + 0.01, -0.1)]]),
        'W': (0.88, [[(L - 0.03, 1.1), (0.26, -0.1)], [(0.26, -0.1), (0.44, 0.9)], [(0.44, 0.9), (0.62, -0.1)], [(0.62, -0.1), (0.91 - h, 1.1)]]),
        'X': (W + 0.02, [[(L - 0.04, 1.1), (R + 0.06, -0.1)], [(R + 0.06, 1.1), (L - 0.04, -0.1)]]),
        'Y': (W + 0.02, [[(L - 0.05, 1.1), (c + 0.01, 0.42)], [(R + 0.07, 1.1), (c + 0.01, 0.42)], [(c + 0.01, 0.46), (c + 0.01, 0)]]),
        'Z': (W - 0.04, [[(L - h, U), (R - 0.04, U), (L, B), (R - 0.04 + h, B)]]),
        '0': (W - 0.04, [[(x - (0.04 if x > c else 0), y) for x, y in ring]]),
        '1': (0.36, [[(0.36 - h, 0), (0.36 - h, 1)], [(0.36 - h, 0.93), (0.02, 0.74)]]),
        '2': (W - 0.04, [[(L, 0.7)] + nw[::-1] + [(x - 0.04, y) for x, y in ne[::-1]] + [(R - 0.04, 0.62), (L, B + 0.02), (R - 0.04 + h, B)]]),
        '3': (W - 0.04, [[(L, 0.74)] + nw[::-1] + [(x - 0.04, y) for x, y in ne[::-1]] + _bend(R - 0.2, 0.67, 0.16, 0, -90) + [(c - 0.05, 0.51)],
                          [(c, 0.51)] + _bend(R - 0.21, 0.34, 0.17, 90, 0) + [(x - 0.04, y) for x, y in se[::-1]] + sw[::-1] + [(L, 0.27)]]),
        '4': (W, [[(R - 0.1, 0), (R - 0.1, 1)], [(R - 0.1, 0.98), (L, 0.28), (R + h, 0.28)]]),
        '5': (W - 0.04, [[(R - 0.04, U), (L, U), (L, 0.55), (R - 0.22, 0.58)] + _bend(R - 0.22, 0.4, 0.18, 90, 0) + [(x - 0.04, y) for x, y in se[::-1]] + sw[::-1] + [(L, 0.26)]]),
        '6': (W - 0.02, [[(R - 0.02, 0.72)] + ne + nw + sw + [(x - 0.02, y) for x, y in se] + _bend(R - 0.22, 0.37, 0.2, 0, 90) + [(L, 0.57)]]),
        '7': (W - 0.06, [[(0, U), (R - 0.06, U), (L + 0.12, -0.1)]]),
        '8': (W - 0.02, [_bend(c, 0.72, 0.195, 0, 360, 16), _bend(c, 0.3, 0.215, 0, 360, 16)]),
        '9': (W - 0.02, [[(L, 0.28)] + sw + [(x - 0.02, y) for x, y in se] + [(x - 0.02, y) for x, y in ne] + nw + _bend(L + 0.2, 0.63, 0.2, 180, 270) + [(R - 0.02, 0.43)]]),
        '&': (W + 0.12, [[(R + 0.14, 0.02), (L + 0.1, 0.72)] + _bend(L + 0.24, 0.8, 0.125, 200, -60, 8) + [(L + 0.02, 0.4)]
                         + _bend(L + 0.2, 0.28, 0.2, 170, 300, 8) + [(R + 0.12, 0.46)]]),
        "'": (t, [[(h, 0.72), (h, 1)]]),
        '.': (t, [[(h, 0), (h, t)]]),
        '-': (0.36, [[(0.04, 0.48), (0.32, 0.48)]]),
        '!': (t, [[(h, 0.36), (h, 1)], [(h, 0), (h, t)]]),
        ' ': (0.3, []),
    }
    return g


def measure(text, weight=T, track=0.1):
    g = _glyphs(weight)
    return sum(g[ch][0] + track for ch in text) - track


def write(sheet, text, x, y, height, weight=T, stretch=1.0, slant=0.0, track=0.1, wobble=0.0, seed=1, round_ends=False, slab=0.0,
          anchor='left', missing=()):
    """The distance (metres, below 0 inside) to `text` written with its foot at x, y: feed it to sheet.edge()."""
    g = _glyphs(weight)
    r = rng(seed)
    wide = measure(text, weight, track) * height * stretch
    x -= {'left': 0, 'centre': wide / 2, 'right': wide}[anchor]
    out = np.full(sheet.X.shape, 9.0, F)
    for i, ch in enumerate(text):
        w, strokes = g[ch]
        jx, jy, js = r.normal(0, wobble, 3) * height if wobble else (0, 0, 0)
        if i not in missing:
            c0 = max(0, int((x - height * 0.4) / sheet.w * sheet.nx))
            c1 = min(sheet.nx, int((x + (w * stretch + 0.5) * height) / sheet.w * sheet.nx) + 1)
            r0 = max(0, int((sheet.h - y - height * 1.4) / sheet.h * sheet.ny))
            r1 = min(sheet.ny, int((sheet.h - y + height * 0.4) / sheet.h * sheet.ny) + 1)
            if c1 > c0 and r1 > r0:
                X = (sheet.X[r0:r1, c0:c1] - x - jx) / height
                Y = (sheet.Y[r0:r1, c0:c1] - y - jy) / height
                X = (X - slant * Y - js * 0.2 * (Y - 0.5)) / stretch
                d = np.full(X.shape, 9.0, F)
                for s in strokes:
                    if wobble:
                        s = [(a + r.normal(0, wobble * 0.45), b + r.normal(0, wobble * 0.45)) for a, b in s]
                    d = np.minimum(d, _brush(X, Y, s, weight / 2, round_ends, slab))
                if not round_ends:  # cut level at the foot and the head, as a sign-writer would
                    d = np.maximum(d, np.maximum(-Y, Y - 1))
                out[r0:r1, c0:c1] = np.minimum(out[r0:r1, c0:c1], d * height)
        x += (w + track) * height * stretch
    return out


def _brush(X, Y, pts, h, round_ends, slab):
    """A brush drawn along the points: square at the ends and at sharp corners, round where a curve bends."""
    pts = [p for i, p in enumerate(pts) if i == 0 or math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]) > 1e-4]
    d = np.full(X.shape, 9.0, F)
    way = [math.atan2(b[1] - a[1], b[0] - a[0]) for a, b in zip(pts, pts[1:])]
    sharp = [True] + [abs((b - a + math.pi) % (2 * math.pi) - math.pi) > 0.7 for a, b in zip(way, way[1:])] + [True]
    for i, ((x0, y0), (x1, y1)) in enumerate(zip(pts, pts[1:])):
        n = math.hypot(x1 - x0, y1 - y0)
        ux, uy = (x1 - x0) / n, (y1 - y0) / n
        a = (X - x0) * ux + (Y - y0) * uy
        b = np.abs((X - x0) * uy - (Y - y0) * ux)
        if round_ends:
            d = np.minimum(d, np.hypot(a - clamp(a, 0, n), b) - h)
            continue
        lo, hi = (-h if sharp[i] else 0), n + (h if sharp[i + 1] else 0)
        q, p = np.abs(a - (lo + hi) / 2) - (hi - lo) / 2, b - h
        d = np.minimum(d, np.hypot(np.maximum(q, 0), np.maximum(p, 0)) + np.minimum(np.maximum(q, p), 0))
        if not sharp[i + 1]:
            d = np.minimum(d, np.hypot(X - x1, Y - y1) - h)
    if slab:
        for x, y in (pts[0], pts[-1]):
            if y < 0.06 or y > 0.94:
                yy = h * 0.42 if y < 0.5 else 1 - h * 0.42
                q, p = np.abs(X - x) - h - slab, np.abs(Y - yy) - h * 0.42
                d = np.minimum(d, np.hypot(np.maximum(q, 0), np.maximum(p, 0)) + np.minimum(np.maximum(q, p), 0))
    return d


if __name__ == '__main__':
    import sys
    from stage_paint import Sheet, write_png
    s = Sheet(9.6, 5.2, 130, '#1d2b25')
    for k, (line, kw) in enumerate([
        ('ABCDEFGHIJKLM', {}), ('NOPQRSTUVWXYZ', {}), ("0123456789 &'.-!", {}),
        ("MOSSOP'S HARDWARE", dict(slab=0.05, weight=0.15)),
        ('NOTHING LEFT TO TAKE', dict(weight=0.1, wobble=0.05, round_ends=True, slant=0.08)),
    ]):
        s.lay(s.edge(write(s, line, 0.2, 4.2 - k * 1.0, 0.8 if k < 3 else 0.62, **kw)), '#d8cfb4')
    write_png(sys.argv[1] + '/letters.png', s.col)
