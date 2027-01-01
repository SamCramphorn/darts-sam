# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only
"""The road, the kerbs and the pavements.

One painted strip, 8 m long, holds half the street from its middle to the shop fronts; it repeats along the road and is
turned round for the other side. Over it lies one unique picture of the whole street ("ground_wet": red = grime and
shadow, green = how wet), which carries the puddles, tyre marks and stains, so the repeat does not show. The middle
of the road is kept quiet: that is where the zombies have to stand out.
"""
import math

import numpy as np

from stage_letters import write
from stage_mesh import WHITE
from stage_paint import Atlas, F, Sheet, clamp, mix, rng, smooth, srgb, write_png

LONG = 8.0            # the strip's length along the road
ROAD = 6.4            # half the road: an old high street, two cars wide and a bit
FACE = 0.19           # height of the kerb face, as painted
TOP = 0.15            # its top
WALK = 3.2            # pavement painted behind it
DEEP = ROAD + FACE + TOP + WALK
KERB_Y, GUTTER_Y = 0.13, -0.05
STEAL_Z = -0.8        # half way down the zombies' walk: siegeZ(50) in web/arcade/siege-street.js
Z0, Z1, HALF = -36.0, 19.0, 10.4      # what the unique picture covers
PUDDLES = (                            # x, z, half width, half length: the middle stays clear of the largest
    (4.1, 2.2, 0.95, 2.0), (-3.9, 0.2, 1.05, 2.1), (4.9, -6.6, 0.75, 2.6), (-2.2, -8.8, 0.7, 2.0), (2.4, -11.6, 0.8, 2.0),
    (-4.6, -13.8, 0.8, 2.2), (4.2, -17.8, 1.0, 3.0), (-1.6, -20.0, 0.9, 2.4), (-4.2, -24.8, 1.1, 3.2), (2.6, -27.4, 1.0, 3.0), (-2.4, -32.2, 1.0, 2.4),
    (8.3, -3.4, 0.5, 1.2), (-8.1, -5.4, 0.55, 1.0), (8.0, -15.0, 0.5, 1.4), (-8.3, -18.0, 0.55, 1.5))


def strip(seed=81, ppm=128):
    """Tarmac (from the middle to ROAD), kerb face, kerb top, paving."""
    s = Sheet(LONG, DEEP, ppm, '#202224', rough=0.72, seed=seed)
    X, Y = s.X, s.Y
    r = rng(seed)
    # ----- tarmac: chippings in bitumen, worn smooth where wheels run -----
    grit = s.noise(0.026, octaves=2)
    cloud = s.noise(1.5, octaves=5, gain=0.6)
    s.shade(1 + 0.11 * grit + 0.07 * cloud)
    s.lay(smooth(1.5, 2.3, grit) * 0.6, '#3f4244', rough=0.8)
    s.hgt = 0.0013 * grit + 0.0009 * cloud
    track = sum(np.exp(-((Y - c) / 0.33) ** 2) for c in (1.15, 2.75, 4.0, 5.4))
    track = track * (0.7 + 0.35 * s.noise(1.8, octaves=2))
    s.shade(1 + 0.06 * track)
    s.rgh -= 0.05 * track
    s.hgt -= 0.003 * track
    # the seam between two laid widths, sealed with a wandering line of tar
    line = Y - 3.35 - 0.03 * np.sin(X * math.pi / 2) - 0.012 * s.noise(0.4, stretch=(1, 0.1))
    s.lay(s.edge(np.abs(line) - 0.028, 0.01) * 0.85, '#101214', rough=0.4, lift=0.0015)
    for k in range(7):  # cracks, none of them long, fewer towards the middle
        y = 1.0 + (ROAD - 1.7) * r.random() ** 0.6
        for j, path in enumerate(s.crack(r.uniform(0.8, LONG - 0.8), y, r.uniform(0, 6.3), r.uniform(0.6, 1.5), seed + k, step=0.06)):
            path = [(x, min(max(y, 0.1), ROAD - 0.4)) for x, y in path]
            s.lay(s.edge(s.path(path) - (0.0055 if j == 0 else 0.003), 0.006) * 0.85, '#0c0d0e', rough=0.85, lift=-0.003)
    craze = s.cells(0.13)[1]                             # crazed like mud near the gutter
    zone = smooth(ROAD - 1.8, ROAD - 1.1, Y) * smooth(ROAD - 0.4, ROAD - 0.8, Y) * smooth(0.2, 1.0, s.noise(1.6, octaves=2))
    s.lay(smooth(0.012, 0.003, craze) * zone * 0.8, '#0d0e0f', rough=0.85, lift=-0.0025)
    # the middle line: mostly worn away
    hold = smooth(-0.1, 0.5, s.noise(0.05, octaves=3) + 0.7 * s.noise(0.5, octaves=2) - 0.15)
    dash = s.edge(np.maximum(np.abs(X - 2.4) - 2.0, Y - 0.055))
    s.lay(dash * hold * 0.6, '#7d7e78', rough=0.7, lift=0.0008)
    # double yellow lines, laid by a machine that wavered
    for c in (ROAD - 0.70, ROAD - 0.50):
        w = np.abs(Y - c - 0.006 * np.sin(X * math.pi / 4 + c * 9)) - 0.045 + 0.004 * s.noise(0.03)
        hold = smooth(-0.35, 0.15, s.noise(0.06, octaves=3) + 0.8 * s.noise(0.7, octaves=2, stretch=(0.5, 1)) + 0.55)
        s.lay(s.edge(w) * hold * 0.9, srgb('#8d7633') * (1 + 0.07 * s.noise(0.05, octaves=2))[..., None], rough=0.66, lift=0.0018)
    # the channel: silt, then leaves
    silt = smooth(ROAD - 0.38, ROAD - 0.04, Y + 0.05 * s.noise(0.3, octaves=3)) * (Y < ROAD)
    s.lay(silt * 0.75, '#191713', rough=0.8, lift=0.002)
    # ----- kerb stones, 0.915 m long, scuffed by tyres -----
    y0 = ROAD
    stone = np.floor(X / (LONG / 9))
    gap = np.minimum(X - stone * (LONG / 9), (stone + 1) * (LONG / 9) - X)
    tone = r.uniform(0.86, 1.1, 9).astype(F)[stone.astype(int) % 9]
    m = (Y >= y0) & (Y < y0 + FACE + TOP)
    s.lay(m * 1.0, srgb('#5d5e5b') * (tone * (1 + 0.07 * s.noise(0.02, octaves=2) + 0.05 * s.noise(0.3, octaves=3)))[..., None], rough=0.82, height=0.0)
    s.hgt = np.where(m, 0.0012 * s.noise(0.03, octaves=3), s.hgt)
    face = m & (Y < y0 + FACE)
    s.lay(face * smooth(0.16, 0.0, Y - y0 + 0.03 * s.noise(0.1)) * 0.75, '#1f1d19', rough=0.85)
    s.lay(face * smooth(0.5, 1.5, s.noise(0.25, octaves=3, stretch=(0.25, 1))) * 0.6, '#17181a', rough=0.7)
    s.lay(m * s.edge(gap - 0.005) * 0.9, '#15140f', rough=0.95, lift=-0.005)
    chip = m * smooth(1.4, 1.8, s.noise(0.09, octaves=3)) * smooth(0.06, 0.0, np.abs(Y - y0 - FACE))
    s.lay(chip, '#77766f', rough=0.9, lift=-0.006)
    # ----- paving: 0.9 x 0.6 slabs in broken bond, some cracked, one patch made good with tarmac -----
    w0 = y0 + FACE + TOP
    walk = Y >= w0
    q = Y - w0
    row = np.floor(q / 0.6)
    ry = q - row * 0.6
    n = 9
    each = LONG / n
    xx = X + np.where(row % 2 > 0, each / 2, 0) + 0.002 * s.noise(0.6)
    slab = np.floor(xx / each)
    rx = xx - slab * each
    at = (np.clip(row, 0, 7).astype(int), (slab % n).astype(int))
    u, tip, tint = (r.random((8, n)).astype(F)[at] for _ in range(3))
    d = np.minimum(np.minimum(rx, each - rx), np.minimum(ry, 0.6 - ry)) - 0.004 + 0.0015 * s.noise(0.04)
    top = smooth(-0.002, 0.005, d) * walk
    s.lay(walk * 1.0, '#1a1914', rough=0.95, height=-0.007)
    tone = pick((('#565856'), ('#4f514f'), ('#5c5c58'), ('#535250')), u) * (0.9 + 0.2 * tint + 0.05 * s.noise(0.025, octaves=2) + 0.05 * cloud)[..., None]
    s.lay(top, tone, rough=0.80)
    s.hgt = np.where(walk, mix(-0.007, 0.003 * tip + 0.004 * (tint - 0.5) * (rx / each - 0.5) + 0.0006 * s.noise(0.02, octaves=2), top), s.hgt)
    for k in range(6):
        i, j = r.integers(1, 4), r.integers(1, n - 1)
        x, y = (j + 0.5 - (0.5 if i % 2 else 0)) * each, w0 + (i + 0.5) * 0.6
        near = np.maximum(np.abs(X - x) - each / 2, np.abs(Y - y) - 0.3) < 0
        a = r.uniform(0, 3.14)
        for t in (a, a + r.uniform(1.6, 2.4), a + r.uniform(3.4, 4.4)):
            path = [(x + math.cos(t) * g + r.normal(0, 0.012), y + math.sin(t) * g + r.normal(0, 0.012)) for g in np.linspace(0, 0.62, 9)]
            s.lay(s.edge(s.path(path) - 0.004, 0.006) * near * 0.9, '#12110e', rough=0.95, lift=-0.005)
    patch = s.edge(s.box(5.3, w0 + 0.62, 6.65, w0 + 1.82, 0.05) + 0.010 * s.noise(0.25, octaves=2), 0.012)
    s.lay(patch, srgb('#25272a') * (1 + 0.12 * grit)[..., None], rough=0.82)
    s.hgt = mix(s.hgt, 0.004 + 0.0015 * grit, patch)
    for k in range(70):                                   # chewing gum, trodden black: no British pavement is without it
        x, y, g = r.uniform(0.05, LONG - 0.05), w0 + r.uniform(0.1, WALK - 0.2), r.uniform(0.010, 0.022)
        s.lay(s.edge(np.hypot(X - x, (Y - y) * 1.2) - g, 0.008) * 0.65, r.choice(['#2b2a27', '#77756d', '#232322']), rough=0.7)
    s.lay(walk * smooth(0.7, 1.9, s.noise(0.5, octaves=4)) * smooth(0.03, 0.0, d) * 0.8, '#2f3524', rough=0.95, lift=0.002)   # moss in the joints
    leaves(s, r, 260, lambda: (r.uniform(0, LONG), ROAD - abs(r.normal(0, 0.11)) - 0.02))
    leaves(s, r, 90, lambda: (r.uniform(0, LONG), w0 + r.uniform(0, 1) ** 1.6 * WALK))
    leaves(s, r, 16, lambda: (r.uniform(0, LONG), r.uniform(ROAD - 3.2, ROAD - 0.6)))
    s.lay(s.hollow(0.012) * 0.45, '#0e0e0d')
    s.occ *= 1 - 0.5 * s.hollow(0.015)
    return s


def pick(tones, u):
    t = np.stack([srgb(c) for c in tones])
    return t[np.minimum((u * len(tones)).astype(int), len(tones) - 1)]


def leaves(s, r, count, where):
    """Plane-tree leaves, flat and wet, three points to a leaf."""
    for _ in range(count):
        x, y = where()
        size, a, c = r.uniform(0.022, 0.05), r.uniform(0, 6.28), r.choice(['#40311f', '#4c3b23', '#30261a', '#463220', '#38351f'])
        c0, c1 = max(0, int((x - 0.08) / s.w * s.nx)), min(s.nx, int((x + 0.08) / s.w * s.nx) + 1)
        r0, r1 = max(0, int((s.h - y - 0.08) / s.h * s.ny)), min(s.ny, int((s.h - y + 0.08) / s.h * s.ny) + 1)
        if c1 - c0 < 3 or r1 - r0 < 3:
            continue
        X, Y = s.X[r0:r1, c0:c1] - x, s.Y[r0:r1, c0:c1] - y
        t = np.arctan2(Y, X) - a
        edge = size * (0.62 + 0.38 * np.abs(np.cos(1.5 * t)) ** 1.5)
        m = smooth(0.004, -0.004, np.hypot(X, Y) - edge)[..., None]
        s.col[r0:r1, c0:c1] = mix(s.col[r0:r1, c0:c1], srgb(c) * r.uniform(0.75, 1.15), m * 0.95)
        s.rgh[r0:r1, c0:c1] = mix(s.rgh[r0:r1, c0:c1], 0.5, m[..., 0])
        s.hgt[r0:r1, c0:c1] = mix(s.hgt[r0:r1, c0:c1], s.hgt[r0:r1, c0:c1].mean() + 0.003, m[..., 0])


def repair(seed, w, h, ppm=110):
    """A trench dug by some utility and filled: newer, blacker tarmac, its edge sealed with tar."""
    s = Sheet(w, h, ppm, '#1a1c1e', rough=0.78, seed=seed)
    grit = s.noise(0.03, octaves=2)
    s.shade(1 + 0.14 * grit + 0.08 * s.noise(0.5, octaves=3))
    s.hgt = 0.0016 * grit
    d = -s.box(0, 0, w, h) + 0.012 * s.noise(0.2, octaves=2)
    s.lay(smooth(0.085, 0.06, d) * 0.9, '#0d0f10', rough=0.42, lift=0.002)
    s.lay(smooth(0.02, 0.0, d), '#1c1f21', rough=0.75)
    return s


def cover(seed, w=0.68, h=0.68, ppm=128):
    """A cast-iron cover: raised squares, two keyholes, rust and grit."""
    s = Sheet(w, h, ppm, '#26282a', rough=0.6, metal=0.5, seed=seed)
    frame_ = s.box(0.05, 0.05, w - 0.05, h - 0.05)
    p = np.maximum(np.abs((s.X / 0.058) % 1 - 0.5), np.abs((s.Y / 0.058) % 1 - 0.5))
    boss = smooth(0.40, 0.30, p) * (frame_ < -0.02)
    s.hgt = 0.006 * boss + 0.004 * (frame_ > 0)
    s.lay(boss * 0.7, '#4b4c4b', rough=0.5, metal=0.6)
    s.lay(s.edge(np.abs(frame_) - 0.006), '#08090a', rough=0.9, height=-0.006)
    for x in (0.12, w - 0.12):
        s.lay(s.edge(s.box(x - 0.012, h / 2 - 0.03, x + 0.012, h / 2 + 0.03)), '#050505', rough=0.9, height=-0.01)
    s.lay(smooth(0.2, 1.4, s.noise(0.15, octaves=3)) * 0.6, '#3c281b', rough=0.9, metal=0.1)
    return s


def gully(seed, w=0.46, h=0.42, ppm=128):
    """The drain in the gutter: slots, half of them choked with leaves."""
    s = Sheet(w, h, ppm, '#2a2c2d', rough=0.6, metal=0.5, seed=seed)
    k = (s.X - 0.05) / (w - 0.1) * 7
    slot = (np.abs(k % 1 - 0.5) < 0.27) & (s.box(0.05, 0.06, w - 0.05, h - 0.06) < 0) & (np.abs(s.Y - h / 2) > 0.02)
    s.lay(slot * 1.0, '#030303', rough=0.95, metal=0, height=-0.012)
    leaves(s, rng(seed), 26, lambda r=rng(seed + 1): (r.uniform(0.02, w - 0.02), r.uniform(0.02, h * 0.7)))
    s.lay(smooth(0.3, 1.5, s.noise(0.1, octaves=3)) * 0.5, '#3c281b', rough=0.9)
    return s


def stop_line(seed, w=4.1, h=0.62, ppm=100):
    """The looters' line: a band of hazard stripes someone rolled across the road in a hurry, and a warning beside it."""
    s = Sheet(w, h, ppm, '#1d2022', rough=0.72, seed=seed)
    grit = s.noise(0.03, octaves=2)
    s.shade(1 + 0.11 * grit)
    s.hgt = 0.0013 * grit
    d = np.abs(((s.X + s.Y * 0.9) / 0.5125) % 1 - 0.5) - 0.27
    band = np.maximum(d * 0.5125, np.abs(s.Y - h / 2 - 0.012 * np.sin(s.X * 1.532 * 2)) - 0.20 + 0.01 * s.noise(0.08))
    hold = smooth(-0.4, 0.3, s.noise(0.07, octaves=3) + 0.7 * s.noise(0.6, octaves=2) + 0.35)
    s.lay(s.edge(band) * hold * 0.92, srgb('#94803c') * (1 + 0.08 * s.noise(0.06, octaves=2))[..., None], rough=0.66, lift=0.001)
    return s


def ground_atlas():
    a = Atlas('ground', 1024, 2048)
    a.add('road', strip(), 'x')
    a.add('repair_a', repair(83, 3.3, 1.15))
    a.add('repair_b', repair(84, 1.7, 1.15))
    a.add('stop_line', stop_line(85), 'x')
    a.add('cover', cover(86))
    a.add('gully', gully(87))
    return a


# ---------- the unique picture over the whole street ----------
def wet_picture(path, props=(), size=(512, 1536), seed=91, shade=None):
    """Red: grime and the shadow of what stands on the ground. Green: standing water. props = (x, z, radius) of things on it."""
    nx, ny = size
    w, h = 2 * HALF, Z1 - Z0
    s = Sheet(w, h, nx / w, seed=seed)
    s.nx, s.ny = nx, ny
    x = (np.arange(nx) + 0.5) / nx * w - HALF
    z = Z1 - (np.arange(ny) + 0.5) / ny * h
    s.X, s.Y = np.meshgrid(x.astype(F), z.astype(F))
    s.hgt = np.zeros((ny, nx), F)
    a = np.abs(s.X)
    big, mid, low = s.noise(7.0, octaves=3), s.noise(2.2, octaves=4), s.noise(0.5, octaves=3)
    dark = 0.10 + 0.05 * big + 0.05 * mid + 0.03 * low
    for c in (-4.8, -2.9, -1.0, 1.0, 2.9, 4.8):       # tyre-black lanes, faint
        dark += 0.05 * np.exp(-((s.X - c) / 0.5) ** 2) * (1 + 0.5 * mid)
    r = rng(seed)
    for k in range(9):                                     # oil, and older darker things
        x0, z0, q = r.uniform(-5.6, 5.6), r.uniform(-32, 7), r.uniform(0.25, 0.7)
        dark += 0.30 * np.exp(-(((s.X - x0) / q) ** 2 + ((s.Y - z0) / (q * 1.5)) ** 2) ** 1.5) * (0.8 + 0.3 * low)
    for x0, z0, x1, z1 in ((-1.4, -21.0, -4.9, -9.6), (-3.0, -21.4, -6.4, -10.4), (3.4, -24.0, 5.6, -16.6), (4.8, -24.2, 6.9, -17.0)):  # skids to the two cars
        dark += 0.38 * np.exp(-(s.seg(x0, z0, x1, z1) / 0.10) ** 2) * (0.75 + 0.35 * low)
    dark += 0.25 * smooth(0.5, 0.0, np.abs(a - ROAD + 0.05)) + 0.30 * smooth(1.3, 0.0, 9.4 - a)
    for x0, z0, q in props:
        dark += 0.55 * np.exp(-((np.hypot(s.X - x0, s.Y - z0) / q) ** 2))
    # water lies along the gutters and in a few dips: large and few, or the road would glitter behind the zombies
    lap = 0.05 * s.noise(1.1)
    wx, wz = s.noise(5.5) + 0.22 * s.noise(1.8), s.noise(5.5) + 0.22 * s.noise(1.8)
    pool = np.full_like(dark, -1.0)
    for x0, z0, rx, rz in PUDDLES:                         # their outlines wander
        pool = np.maximum(pool, 0.9 - np.hypot((s.X - x0) / rx + 0.30 * wx, (s.Y - z0) / rz + 0.26 * wz) ** 1.5)
    side = 0.55 - np.abs((a - ROAD + 0.3) / 0.40) ** 1.5 + 0.55 * s.noise(3.4, octaves=2) + 0.1 * wx
    side = np.where((a > ROAD - 1.4) & (a < ROAD), side, -1)
    wet = smooth(-0.10, 0.42, np.maximum(pool, side) + lap) * smooth(ROAD + 0.04, ROAD - 0.02, a) + smooth(-0.10, 0.42, pool + lap) * (a > ROAD + 0.2)
    damp = smooth(-0.7, 0.2, np.maximum(pool, side) + lap)
    red = clamp(1 - dark) * (1 - 0.10 * damp)
    if shade is not None:
        red = red * shade
    write_png(path, np.stack([red, wet, np.zeros_like(wet)], -1))
    return red, wet


# ---------- the shape ----------
def ground(b, chart_at=None):
    """Both halves of the street from end to end, with covers, drains, repairs and the looters' line lying on it."""
    ys = [(0.0, 0.012), (2.1, 0.006), (4.2, -0.006), (ROAD - 1.0, -0.028), (ROAD - 0.3, GUTTER_Y + 0.004), (ROAD, GUTTER_Y)]
    zs = list(np.arange(Z1, Z0 - 1e-6, -LONG / 2))
    if zs[-1] > Z0:
        zs.append(Z0)
    wet = lambda p: (min(1, max(0, (p[0] + HALF) / (2 * HALF))), min(1, max(0, (p[2] - Z0) / (Z1 - Z0))))
    for side in (1, -1):
        shift = 0.0 if side > 0 else LONG * 0.43          # the far side starts elsewhere on the strip, so the two never match
        for z0, z1 in zip(zs, zs[1:]):
            t0, t1 = shift - z0 * side, shift - z1 * side
            rows = [((x0, y0), (x1, y1), x0, x1) for (x0, y0), (x1, y1) in zip(ys, ys[1:])]
            rows.append(((ROAD, GUTTER_Y), (ROAD + 0.02, KERB_Y - 0.015), ROAD, ROAD + FACE))
            rows.append(((ROAD + 0.02, KERB_Y - 0.015), (ROAD + 0.045, KERB_Y), ROAD + FACE, ROAD + FACE + 0.03))
            rows.append(((ROAD + 0.045, KERB_Y), (ROAD + TOP, KERB_Y), ROAD + FACE + 0.03, ROAD + FACE + TOP))
            rows.append(((ROAD + TOP, KERB_Y), (ROAD + TOP + WALK, KERB_Y + 0.05), ROAD + FACE + TOP, DEEP))
            for (x0, y0), (x1, y1), v0, v1 in rows:
                p = [(side * x0, y0, z0), (side * x1, y1, z0), (side * x1, y1, z1), (side * x0, y0, z1)]
                st = [(t0, v0), (t0, v1), (t1, v1), (t1, v0)]
                if side < 0:
                    p, st = p[::-1], st[::-1]
                b.face(p, 'road', st, chart=0, uv=[wet(q) for q in p])
    height = lambda x: float(np.interp(abs(x), [q[0] for q in ys], [q[1] for q in ys]))

    def lay(tile, x, z, w, d, turn=0.0, lift=0.006, part=None):
        t = b.tiles[tile]
        c, s = math.cos(math.radians(turn)), math.sin(math.radians(turn))
        q = [(-w / 2, d / 2), (w / 2, d / 2), (w / 2, -d / 2), (-w / 2, -d / 2)]
        p = [(x + a * c + e * s, height(x + a * c + e * s) + lift, z - a * s + e * c) for a, e in q]
        s0, s1 = part or (0, t['w'])
        b.face(p, tile, [(s0, 0), (s1, 0), (s1, t['h']), (s0, t['h'])], chart=0, uv=[wet(e) for e in p])

    lay('repair_a', -4.4, -4.6, 3.3, 1.15, 90)
    lay('repair_b', 4.2, -1.2, 1.7, 1.15, 0)
    lay('repair_a', 4.7, -13.0, 3.3, 1.15, 90)
    lay('repair_b', -1.9, -22.0, 1.7, 1.15, 0)
    lay('cover', -1.95, -5.2, 0.68, 0.68, 7, 0.008)
    lay('cover', 2.6, -9.0, 0.68, 0.68, -4, 0.008)
    lay('cover', 4.9, 3.6, 0.68, 0.68, 0, 0.008)
    for z in (3.4, -8.6, -23.0):
        lay('gully', ROAD - 0.26, z, 0.46, 0.42, 90, 0.008)
        lay('gully', -ROAD + 0.26, z - 3.2, 0.46, 0.42, -90, 0.008)
    for k in range(3):                                     # the line at STEAL_Z: half way, where looters start to steal
        x = -6.15 + 4.1 * k + 2.05
        for a, e in ((x - 1.025, 0), (x + 1.025, 2.05)):
            lay('stop_line', a, STEAL_Z, 2.05, 0.62, 0, 0.007, (e, e + 2.05))
    # a dark apron under the houses and out to the horizon, so no gap shows
    far = 150.0
    for x0, x1, z0, z1, y in ((-far, -ROAD - TOP - WALK, 40, -far, 0.12), (ROAD + TOP + WALK, far, 40, -far, 0.12), (-ROAD - 6, ROAD + 6, Z0, -far, -0.06), (-ROAD - 6, ROAD + 6, 40, Z1, 0.0)):
        p = [(x0, y, z0), (x1, y, z0), (x1, y, z1), (x0, y, z1)]
        b.face(p, 'repair_b', [(0.4, 0.4), (0.9, 0.4), (0.9, 0.8), (0.4, 0.8)], WHITE * 0.7, chart=0, uv=[(0.5, 0.999)] * 4)


if __name__ == '__main__':
    import sys
    import time
    t = time.time()
    a = ground_atlas().pack()
    a.save(sys.argv[1])
    wet_picture(sys.argv[1] + '/ground_wet.png')
    print(f'ground atlas: {a.used} of {a.H} rows, {time.time() - t:.0f} s')
