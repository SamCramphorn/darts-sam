# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only
"""What was left standing in the road: a British police estate, a burnt-out car, an oil drum, a rescue helicopter.

The car is nobody's: a plain five-door estate of no make, no badge, no number on its plates and no force's name or crest,
only the blue and yellow squares and the word every British police car carries. Its skin is one sheet drawn through
cross-sections; the arches are cut by where the sheet ends. The sides, the top and the two ends are painted flat, like a
paper model, and laid on from their own direction. Car frame: X forwards from the middle, Y up from the road, Z to its left.
"""
import math

import numpy as np

from stage_letters import write
from stage_mesh import WHITE, move, paint, turn_y, turn_z, unit
from stage_paint import F, Sheet, clamp, mix, rng, smooth, srgb

PPM = {True: 150, False: 96}                        # the police car is looked at, the burnt one is not
LONG, TALL, WIDE = 4.4, 1.5, 1.8                    # what each painted view covers, metres
AXLES, ARCH, WHEEL, HUB = (1.32, -1.28), 0.385, 0.325, 0.33
#        x     top   waist half-width sill
FORM = [(2.17, 0.60, 0.52, 0.66, 0.30), (2.13, 0.69, 0.60, 0.74, 0.24), (2.04, 0.775, 0.68, 0.805, 0.215), (1.88, 0.84, 0.75, 0.855, 0.20),
        (1.60, 0.895, 0.81, 0.885, 0.19), (1.32, 0.93, 0.845, 0.895, 0.19), (1.02, 0.965, 0.87, 0.90, 0.19), (0.86, 0.99, 0.885, 0.90, 0.19),
        (0.52, 1.20, 0.90, 0.90, 0.19), (0.18, 1.385, 0.905, 0.90, 0.19), (0.02, 1.435, 0.91, 0.90, 0.19), (-0.40, 1.465, 0.915, 0.90, 0.19),
        (-0.90, 1.465, 0.92, 0.90, 0.19), (-1.40, 1.445, 0.925, 0.895, 0.19), (-1.70, 1.415, 0.93, 0.885, 0.20), (-1.86, 1.375, 0.93, 0.87, 0.21),
        (-1.98, 1.14, 0.92, 0.85, 0.22), (-2.09, 0.93, 0.885, 0.82, 0.24), (-2.15, 0.84, 0.80, 0.77, 0.27), (-2.17, 0.66, 0.60, 0.72, 0.32)]
GLASS = '#11171c'
PAINT = '#b9bcb9'                                                                     # police white: a shade off, or it burns out in the sun


# ---------- painting ----------
def shape(s, *pts, r=0.02):
    """Distance to a convex shape through its corners (anticlockwise), its corners rounded by r."""
    d = np.full(s.X.shape, -9.0, F)
    for (x0, y0), (x1, y1) in zip(pts, pts[1:] + pts[:1]):
        n = math.hypot(x1 - x0, y1 - y0)
        d = np.maximum(d, ((s.X - x0) * (y1 - y0) - (s.Y - y0) * (x1 - x0)) / n + r)
    return np.where(d > 0, d, d) - r


def side_glass(s, x):
    """The three windows of a side; x is measured from the middle of the car."""
    p = lambda *q: tuple((a + LONG / 2, b) for a, b in q)
    return [shape(s, *p((-0.31, 0.955), (0.70, 0.955), (0.14, 1.325), (-0.31, 1.365))),
            shape(s, *p((-1.24, 0.965), (-0.40, 0.955), (-0.40, 1.367), (-1.20, 1.352))),
            shape(s, *p((-1.90, 0.985), (-1.33, 0.970), (-1.29, 1.350), (-1.76, 1.315)))]


def seams(s):
    """Where the doors, wings and bumpers meet, seen from the side."""
    h = LONG / 2
    runs = [[(0.78, 0.30), (0.80, 0.55), (0.76, 0.88)], [(-0.355, 0.26), (-0.355, 0.93)], [(-1.29, 0.93), (-1.24, 0.72), (-0.98, 0.52), (-0.88, 0.30)],
            [(0.78, 0.27), (-0.88, 0.27)], [(2.18, 0.56), (1.74, 0.56), (1.66, 0.46)], [(-2.18, 0.62), (-1.78, 0.62), (-1.64, 0.50)]]
    d = np.full(s.X.shape, 9.0, F)
    for run in runs:
        for (x0, y0), (x1, y1) in zip(run, run[1:]):
            d = np.minimum(d, s.seg(x0 + h, y0, x1 + h, y1))
    return d


def car_side(seed, police=True):
    s = Sheet(LONG, TALL, PPM[police], PAINT if police else '#4d3427', rough=0.34 if police else 0.9, metal=0.0 if police else 0.15, seed=seed)
    x = s.X - LONG / 2
    glass = side_glass(s, x)
    if police:
        # two rows of squares, turn about, the length of the body
        k, row = np.floor((x + 2.42) / 0.44), (s.Y > 0.62).astype(F)
        band = (s.Y > 0.435) & (s.Y < 0.805)
        blue = (k + row) % 2 > 0.5
        s.lay((band & blue) * 1.0, '#153b8c', rough=0.32)
        s.lay((band & ~blue) * 1.0, '#d3d22c', rough=0.32)
    else:
        burn(s, 0.75 * smooth(0.80, 1.25, s.Y))
        near = np.minimum.reduce(glass)
        s.lay(smooth(0.30, 0.0, near + 0.06 * s.noise(0.2, octaves=3)) * 0.85, '#15110e', rough=1.0)
    s.hgt += 0.004 * smooth(0.05, 0.0, np.abs(s.Y - 0.835 - 0.012 * x))
    d = seams(s)
    s.lay(s.edge(d - 0.004, 0.005), '#0c0d0e', rough=0.9, lift=-0.006)
    for q in glass:
        s.lay(s.edge(q - 0.022), '#0b0c0d', rough=0.7)                                  # the rubber round it
        if police:
            s.lay(s.edge(q), GLASS, rough=0.06)
        else:
            s.lay(s.edge(q), '#050505', rough=1.0, metal=0)
    for hx in (-0.24, -1.12):
        s.lay(s.edge(s.box(hx + LONG / 2, 0.850, hx + LONG / 2 + 0.17, 0.878, 0.012)), '#a9aeab' if police else '#241d19', rough=0.4, lift=0.004)
        s.lay(s.edge(s.box(hx + LONG / 2, 0.838, hx + LONG / 2 + 0.17, 0.849)), '#0d0e0f', lift=-0.003)
    s.lay(s.edge(s.box(0, 0, LONG, 0.265)) * 0.92, '#1a1b1c', rough=0.85)                # black plastic along the foot
    for ax in AXLES:
        r = np.hypot(x - ax, s.Y - HUB)
        s.lay(s.edge(np.abs(r - ARCH - 0.02) - 0.028), '#161718', rough=0.85)
    lamp = shape(s, (1.72 + 2.2, 0.655), (2.14 + 2.2, 0.60), (2.12 + 2.2, 0.70), (1.70 + 2.2, 0.77))
    tail = shape(s, (0.03, 0.70), (0.26, 0.72), (0.38, 0.93), (0.20, 1.10), (0.10, 1.10))
    s.lay(s.edge(lamp - 0.01), '#0b0c0d')
    s.lay(s.edge(lamp), '#aab6ba' if police else '#0b0a09', rough=0.12 if police else 1)
    s.lay(s.edge(tail), '#7c1713' if police else '#1c0f0b', rough=0.15 if police else 0.9)
    wear(s, x, seed, police)
    if police:   # somebody leaned on the back door on the way down
        print_ = s.run_down(s.edge(np.hypot((x + 0.72) / 1.6, s.Y - 0.90) - 0.035) * 1.0, 0.10, seed + 5)
        s.lay(clamp(print_) * 0.7 * smooth(0.55, 0.65, s.Y), '#3a100d', rough=0.5)
    return s


def burn(s, ash):
    """What a fire leaves: bare steel gone to rust, scale where it was hottest, soot, and ash where `ash` says (0..1)."""
    a, b, c = s.noise(1.1, octaves=4), s.noise(0.34, octaves=4), s.noise(0.03, octaves=2)
    s.shade(1 + 0.10 * a + 0.05 * c)
    s.lay(smooth(-0.3, 1.4, a) * 0.65, '#71462c', rough=0.95)
    s.lay(smooth(0.5, 1.7, b) * 0.5, '#87552f', rough=0.95)
    s.lay(smooth(0.2, 1.7, -a + 0.4 * b) * 0.7, '#251d19', rough=1.0)
    s.lay(clamp(ash * (0.75 + 0.35 * b)), '#7b766e', rough=1.0)
    s.hgt += 0.0015 * b


def wear(s, x, seed, police):
    r = rng(seed + 3)
    if police:
        for _ in range(5):                                                            # scrapes along the flank, down to primer
            cx, cy, n = r.uniform(0.3, 4.1), r.uniform(0.40, 0.88), r.uniform(0.15, 0.6)
            q = s.seg(cx, cy, cx + n, cy + r.uniform(-0.02, 0.02)) - 0.006
            s.lay(s.edge(q, 0.006) * smooth(-0.6, 0.6, s.noise(0.05, octaves=2)) * 0.8, r.choice(['#565a5b', '#6e4a34']), rough=0.8)
    road = smooth(0.60, 0.20, s.Y + 0.03 * s.noise(0.7, octaves=3))
    for ax in AXLES:                                                                  # thrown up behind each wheel
        road = np.maximum(road, 0.95 * smooth(0.52, 0.08, np.hypot((x - ax + 0.40) / 1.5, s.Y - 0.40) + 0.02 * s.noise(0.3, octaves=2)))
    s.lay(clamp(road) * (0.68 if police else 0.4), '#443e33', rough=0.95)
    s.lay(clamp(0.13 + 0.05 * s.noise(1.2, octaves=3)), '#5f5c50', rough=0.6)         # a film of town over all of it
    line = smooth(0.7, 1.8, s.noise(0.06, octaves=2, stretch=(1, 0.02))) * smooth(0.95, 0.80, s.Y) * smooth(0.25, 0.7, s.Y)
    s.lay(line * 0.22, '#3a372f', rough=0.7)                                          # and the rain that ran down it
    s.hgt += 0.003 * s.noise(1.0, octaves=2)                                          # it has been knocked about


def car_top(seed, police=True):
    """Seen from above: bonnet, windscreen, roof. Y runs across the car."""
    s = Sheet(LONG, WIDE, PPM[police], PAINT if police else '#4d3427', rough=0.34 if police else 0.9, seed=seed)
    x, z = s.X - LONG / 2, s.Y - WIDE / 2
    a = np.abs(z)
    if not police:
        burn(s, 0.75 * smooth(0.6, -0.1, x) + 0.35)
    s.hgt += 0.004 * smooth(0.05, 0.0, np.abs(a - 0.42 - 0.06 * (x - 1))) * (x > 0.95)           # creases in the bonnet
    gap = np.minimum(np.where((x > 0.9) & (x < 2.0), np.abs(a - 0.71 + 0.05 * (x - 1)), 9), np.where(a < 0.72, np.abs(x - 2.0 + 0.16 * (a / 0.7) ** 2), 9))
    s.lay(s.edge(gap - 0.004, 0.005), '#0c0d0e', rough=0.9, lift=-0.006)
    cowl = (x > 0.80) & (x < 0.93)
    s.lay(cowl * 1.0 * (a < 0.74), '#0e0f10', rough=0.85)
    wide = np.interp(x, [0.18, 0.88], [0.60, 0.76])
    glass = np.maximum(np.maximum(0.17 - x, x - 0.85), a - wide)
    s.lay(s.edge(glass - 0.025), '#0b0c0d', rough=0.7)
    s.lay(s.edge(glass), GLASS if police else '#050505', rough=0.06 if police else 1.0, metal=0)
    if police:
        s.lay(clamp(0.12 + 0.05 * s.noise(1.0, octaves=3)), '#5f5c50', rough=0.6)
        for k in range(16):                                                           # a starred windscreen
            t = k * 0.3927 + 0.1 * math.sin(k * 5)
            n = 0.14 + 0.15 * abs(math.sin(k * 7.7))
            s.lay(s.edge(s.seg(2.72, 1.18, 2.72 + n * math.cos(t), 1.18 + n * math.sin(t)) - 0.0025, 0.004) * s.edge(glass) * 0.7, '#a9b4b8', rough=0.6)
        s.lay(s.edge(np.hypot(s.X - 2.72, s.Y - 1.18) - 0.022, 0.02), '#c3cbcd', rough=0.7)
        for z0, z1 in ((0.05, 0.62), (-0.62, -0.02)):
            s.lay(s.edge(s.seg(0.86 + LONG / 2, z0 + WIDE / 2, 0.70 + LONG / 2, z1 + WIDE / 2) - 0.009), '#0a0a0a', rough=0.8, lift=0.004)
        r = rng(seed)
        for _ in range(26):                                                           # leaves stuck to it
            cx, cy = r.uniform(0.3, 3.9), r.uniform(0.2, 1.6)
            s.lay(s.edge(np.hypot((s.X - cx) * r.uniform(0.7, 1.4), s.Y - cy) - r.uniform(0.012, 0.028)) * 0.9, r.choice(['#40311f', '#4c3b23', '#38351f']), rough=0.8)
    return s


def car_end(seed, front=True, police=True):
    """The face or the tail, drawn square on."""
    s = Sheet(WIDE, TALL, PPM[police], PAINT if police else '#4d3427', rough=0.34 if police else 0.92, seed=seed)
    a = np.abs(s.X - WIDE / 2)
    if not police:
        burn(s, 0.6 * smooth(0.8, 1.2, s.Y))
    if front:
        s.lay(s.edge(np.maximum(np.abs(s.Y - 0.40) - 0.085, a - 0.52)), '#0b0c0d', rough=0.8, lift=-0.01)      # the lower grille
        s.lay(s.edge(np.maximum(np.abs(s.Y - 0.645) - 0.036, a - 0.40)), '#0b0c0d', rough=0.7, lift=-0.01)     # the upper one
        s.lay(s.edge(np.abs(np.maximum(np.abs(s.Y - 0.645) - 0.036, a - 0.40)) - 0.006), '#8f9694' if police else '#2a2420', rough=0.3, lift=0.003)
        s.lay(s.edge(np.maximum(np.abs(((s.Y - 0.32) / 0.042) % 1 - 0.5) * 0.042 - 0.006, np.maximum(np.abs(s.Y - 0.40) - 0.08, a - 0.5))) * 0.8, '#3b3f40', rough=0.6)
        lamp = np.maximum(np.maximum(0.43 - a, a - 0.80), np.maximum(0.575 + 0.12 * (a - 0.43) - s.Y, s.Y - 0.705 - 0.12 * (a - 0.43)))
        s.lay(s.edge(lamp - 0.014), '#0b0c0d', rough=0.6)
        s.lay(s.edge(lamp), '#6f7c83' if police else '#090807', rough=0.08 if police else 1)
        if police:
            for c, q in ((0.53, 0.050), (0.68, 0.042)):
                s.lay(s.edge(np.hypot(a - c, s.Y - 0.655) - q - 0.012), '#23282b', rough=0.2)
                s.lay(s.edge(np.hypot(a - c, s.Y - 0.655) - q), '#dfe6e6', rough=0.08)
        s.lay(s.edge(np.hypot(a - 0.64, s.Y - 0.40) - 0.045), '#1a1c1d' if not police else '#8a9498', rough=0.2)
        s.lay(s.edge(s.box(WIDE / 2 - 0.26, 0.475, WIDE / 2 + 0.26, 0.585, 0.01)), '#b9b9ae' if police else '#2a2420', rough=0.6, lift=0.004)   # a plate, too filthy to read
        s.lay(s.edge(s.box(WIDE / 2 - 0.26, 0.475, WIDE / 2 + 0.26, 0.585, 0.01)) * smooth(-0.6, 0.5, s.noise(0.12, octaves=3)) * 0.85, '#4f493c', rough=0.9)
    else:
        s.lay(s.edge(np.maximum(np.abs(s.Y - 1.17) - 0.155, a - 0.60 + 0.2 * (s.Y - 1.05))), GLASS if police else '#050505', rough=0.06 if police else 1.0)
        light = np.maximum(np.maximum(0.60 - a, a - 0.84), np.abs(s.Y - 0.88) - 0.17)
        s.lay(s.edge(light - 0.01), '#0b0c0d')
        s.lay(s.edge(light), '#7c1814' if police else '#1c0f0b', rough=0.15 if police else 0.9)
        s.lay(s.edge(np.maximum(light, np.abs(s.Y - 0.90) - 0.03)), '#a9a196' if police else '#1c0f0b', rough=0.18)
        if police:                                                                    # red and yellow chevrons on the tailgate
            k = np.floor((a + (s.Y - 0.3)) / 0.13) % 2
            zone = (s.Y > 0.66) & (s.Y < 0.99) & (a < 0.57)
            s.lay((zone & (k > 0)) * 1.0, '#a3211c')
            s.lay((zone & (k < 1)) * 1.0, '#d3d22c')
        s.lay(s.edge(s.box(WIDE / 2 - 0.26, 0.52, WIDE / 2 + 0.26, 0.63, 0.01)), '#a08f3c' if police else '#2a2420', rough=0.6, lift=0.004)
        s.lay(s.edge(np.abs(s.Y - 0.645) - 0.004) * (a < 0.75), '#0c0d0e', lift=-0.005)
    s.lay((s.Y < 0.30) * 0.9, '#161718', rough=0.85)
    s.lay(clamp(smooth(0.62, 0.2, s.Y + 0.04 * s.noise(0.6, octaves=3))) * 0.55, '#443e33', rough=0.95)
    s.lay(clamp(0.12 + 0.04 * s.noise(0.8, octaves=3)), '#5f5c50', rough=0.6)
    return s


def wheel(seed, w=0.66, ppm=130):
    """A five-spoke wheel, and the tyre's wall round it."""
    s = Sheet(w, w, ppm, '#131415', rough=0.9, seed=seed)
    x, y = s.X - w / 2, s.Y - w / 2
    r, t = np.hypot(x, y), np.arctan2(y, x)
    s.lay(s.edge(np.abs(r - 0.265) - 0.004), '#232526', lift=0.003)
    s.lay(s.edge(r - 0.218), '#0a0b0c', rough=0.9, lift=-0.01)                          # the dark behind the spokes
    arm = np.abs(((t / (2 * math.pi) * 5) % 1) - 0.5) * 2 * math.pi / 5 * r             # how far round from the middle of a spoke
    s.lay(s.edge(np.maximum(arm - 0.026 - 0.10 * np.maximum(r - 0.11, 0), r - 0.20)), '#8b9193', rough=0.42, metal=0.4, lift=0.008)
    s.lay(s.edge(np.abs(r - 0.206) - 0.014), '#8b9193', rough=0.42, metal=0.4, lift=0.01)
    s.lay(s.edge(r - 0.052), '#777d7f', rough=0.45, metal=0.4, lift=0.006)
    s.lay(s.edge(r - 0.026), '#2b2d2e', rough=0.6)
    s.lay(clamp(0.30 + 0.12 * s.noise(0.3, octaves=2)) * smooth(0.32, 0.05, r - 0.05) * 0.8 + 0.1, '#443e33', rough=0.95)
    return s


def word(seed, w=1.16, h=0.25, ppm=180):
    s = Sheet(w, h, ppm, '#163a86', rough=0.4, seed=seed)
    s.lay(s.edge(write(s, 'POLICE', 0.07, 0.045, 0.16, weight=0.2, stretch=1.9)), '#dfe2df', rough=0.34)
    s.lay(clamp(0.10 + 0.05 * s.noise(0.5, octaves=2)), '#5f5c50', rough=0.6)
    return s


def drum(seed, w=3.52, h=1.5, ppm=92):
    """An oil drum's wall unrolled: red paint going to rust, a warning diamond, runs of whatever is in it."""
    s = Sheet(w, h, ppm, '#8e1f17', rough=0.5, seed=seed)
    s.shade(1 + 0.10 * s.noise(0.5, octaves=4))
    s.lay(s.edge(np.abs(s.Y - 0.75) - 0.17), '#b9a13a', rough=0.55)
    for k in range(2):
        cx = w * (0.25 + 0.5 * k)
        d = (np.abs(s.X - cx) + np.abs(s.Y - 0.75)) * 0.7071
        s.lay(s.edge(d - 0.25), '#c9c4b4', rough=0.6)
        s.lay(s.edge(np.abs(d - 0.215) - 0.010), '#17120f')
        flame = np.minimum(np.hypot((s.X - cx) * 1.15, s.Y - 0.68) - 0.085, np.maximum(np.abs(s.X - cx - 0.02 * np.sin(s.Y * 30)) - 0.085 * clamp((0.93 - s.Y) / 0.25), np.abs(s.Y - 0.80) - 0.13))
        s.lay(s.edge(flame), '#17120f')
    rust = smooth(0.4, 1.4, s.noise(0.22, octaves=5, gain=0.65) + 1.0 * smooth(0.20, 0.0, np.minimum(np.abs(s.Y - 0.5), np.minimum(np.abs(s.Y - 1.0), np.minimum(s.Y, h - s.Y)))) - 0.15)
    s.lay(rust * 0.9, '#5a3018', rough=0.92, lift=-0.001)
    s.lay(smooth(1.2, 2.0, s.noise(0.09, octaves=3)) * 0.8, '#8a5128', rough=0.95)
    s.lay(s.run_down(s.edge(np.abs(s.Y - 1.44) - 0.03) * smooth(0.6, 1.4, s.noise(0.3, octaves=2)), 0.5) * 0.8, '#1a120d', rough=0.35)
    s.lay(smooth(0.35, 0.0, s.Y + 0.05 * s.noise(0.2, octaves=3)) * 0.6, '#2a241c', rough=0.95)
    return s


def tiles(a):
    """Everything above, put on the street's picture (stage_textures.street_atlas)."""
    a.add('police_side', car_side(101))
    a.add('police_top', car_top(102))
    a.add('police_front', car_end(103))
    a.add('police_rear', car_end(104, front=False))
    a.add('wreck_side', car_side(111, police=False))
    a.add('wreck_top', car_top(112, police=False))
    a.add('wreck_front', car_end(113, police=False))
    a.add('wheel', wheel(121))
    a.add('police_word', word(122))
    a.add('drum', drum(123), 'x')
    s = Sheet(0.7, 0.35, 90, '#c4c7c4', rough=0.45, seed=124)
    s.shade(1 + 0.018 * s.noise(0.3, octaves=2))
    a.add('plain', s, 'x')
    a.add('pane', Sheet(0.35, 0.35, 90, GLASS, rough=0.08, seed=125), 'x')


# ---------- the car ----------
def _at(x, k):
    f = np.array(FORM)[::-1]
    return float(np.interp(x, f[:, 0], f[:, k]))


def section(x, bent=lambda p: p, drop=0.0):
    """The skin at one place along the car, from the sill up to the middle of the roof: [(x, y, z)]."""
    top, waist, hw, sill = (_at(x, k) for k in (1, 2, 3, 4))
    low = sill
    for ax in AXLES:
        if abs(x - ax) < ARCH:
            low = max(low, HUB + math.sqrt(ARCH ** 2 - (x - ax) ** 2))
    g = top - waist
    rail = top - min(0.075, g * 0.45)
    edge = hw - 0.055 - 0.36 * max(0.0, rail - waist - 0.02)
    up = waist - low
    pts = [(low, hw - 0.012), (low + 0.35 * up, hw + 0.004), (low + 0.72 * up, hw), (waist - 0.035 * min(1, up / 0.3), hw - 0.012), (waist, hw - 0.045),
           (waist + 0.25 * (rail - waist), hw - 0.055 - 0.25 * (hw - 0.055 - edge)), (rail, edge), (top - min(0.02, g * 0.12), edge - 0.09), (top, edge * 0.5), (top + 0.012, 0.0)]
    return [bent(np.array([x, y - drop, z])) for y, z in pts]


def car(b, police=True):
    kind = 'police' if police else 'wreck'
    drop = 0.0 if police else 0.10
    r = rng(5)

    def bent(p):
        if police:
            p[1] -= 0.035 * math.exp(-((p[0] - 1.75) / 0.35) ** 2 - ((p[2] - 0.6) / 0.3) ** 2)
            return p
        p[1] -= 0.13 * math.exp(-((p[0] + 0.1) / 0.55) ** 2 - ((p[2] - 0.35) / 0.45) ** 2) * (p[1] > 1.0)   # the roof has come down
        p[1] += 0.05 * math.sin(p[2] * 7 + p[0] * 5) * math.exp(-((p[0] - 1.55) / 0.4) ** 2) * (p[1] > 0.75)
        return p
    xs = sorted({q[0] for q in FORM} | {round(ax + ARCH * math.cos(t), 3) for ax in AXLES for t in np.linspace(0, math.pi, 9)}, reverse=True)
    for side in (1, -1):
        rows = [[p * (1, 1, side) for p in section(x, bent, drop)] for x in xs]
        for q0, q1 in zip(rows, rows[1:]):                                            # q0 is nearer the front
            for i in range(len(q0) - 1):
                f = [q1[i], q0[i], q0[i + 1], q1[i + 1]]
                skin(b, f if side > 0 else f[::-1], kind, drop)
            for i0, tile in ((0, 'dark'),):                                           # turned in under the sill and round the arches
                a, c = q1[0], q0[0]
                inn = np.array([0, 0, -0.26 * side])
                f = [a + inn, c + inn, c, a]
                b.quad(*(f if side > 0 else f[::-1]), tile)
        for ring, flip in ((rows[0], side < 0), (rows[-1], side > 0)):                 # the two ends
            c = np.array([ring[0][0], ring[4][1], 0.0])
            foot = np.array([ring[0][0], ring[0][1], 0.0])
            for p, q in zip([foot, *ring], [*ring]):
                f = [c, q, p] if not flip else [c, p, q]
                if np.linalg.norm(np.cross(f[1] - f[0], f[2] - f[0])) > 1e-5:
                    skin(b, f, kind, drop, end=True)
        for ax in AXLES:
            b.push(move(ax, HUB - (0.0 if police else 0.09), side * 0.785) @ turn_y(0 if side > 0 else 180) @ turn_z(r.uniform(0, 70)))
            R = WHEEL if police else 0.235
            n = 14
            ring = [(R * math.cos(t), R * math.sin(t)) for t in np.linspace(0, 2 * math.pi, n + 1)[:-1]]
            k = 0.32 / R if police else 0.21 / R
            b.face([(x, y, 0.10) for x, y in ring], 'wheel', [(0.33 + x * k, 0.33 + y * k) for x, y in ring], WHITE * (1 if police else 0.45))
            for (x0, y0), (x1, y1) in zip(ring, ring[1:] + ring[:1]):
                b.quad((x0, y0, -0.12), (x1, y1, -0.12), (x1, y1, 0.10), (x0, y0, 0.10), 'dark', WHITE * 1.6, smooth=True)
            b.pop()
        b.quad(*[(x, 0.22 - drop, z) for x, z in (((-2.0, 0.62 * side), (-2.0, 0), (2.0, 0), (2.0, 0.62 * side)) if side > 0 else ((-2.0, 0), (-2.0, 0.62 * side), (2.0, 0.62 * side), (2.0, 0)))], 'dark')
        if police:                                                                    # mirror, and the word on the doors
            m = [(0.60, 0.90), (0.78, 1.07)]
            z0, z1 = sorted((side * 0.90, side * 1.09))
            b.box(m[0][0], m[0][1], z0, m[1][0], m[1][1], z1, 'plain', WHITE * 0.06, taper=(0.02, 0.02))
            q0, q1 = sorted((side * 0.80, side * 0.92))                                # its arm
            b.box(0.63, 0.905, q0, 0.73, 0.945, q1, 'plain', WHITE * 0.05)
            z = side * (0.90 + 0.012)
            o, along = ((-1.02, 0.487, z), (1, 0, 0)) if side > 0 else ((0.14, 0.487, z), (-1, 0, 0))
            b.panel(o, along, (0, 1, 0), 1.16, 0.25, 'police_word')
    if police:
        lay = [np.array(p) + (0, 0.012, 0) for p in ((1.50, 0.9, -0.42), (1.50, 0.9, 0.42), (1.24, 0.94, 0.42), (1.24, 0.94, -0.42))]   # and across the bonnet, for whoever is in front to read
        for p in lay:
            p[1] = np.interp(abs(p[2]), [0, 0.42], [_at(p[0], 1) + 0.022, _at(p[0], 1) + 0.014])
        lay = [lay[1], lay[0], lay[3], lay[2]]
        b.face(lay, 'police_word', [(0, 0), (1.16, 0), (1.16, 0.25), (0, 0.25)][::1])
        b.box(-0.24, 1.455, -0.62, 0.08, 1.50, 0.62, 'dark', WHITE * 1.4, skip='d')
        b.box(-0.22, 1.50, -0.12, 0.06, 1.60, 0.12, 'plain', WHITE * 0.95, skip='d', taper=(0.02, 0))
        for side in (1, -1):                                                          # two headlamps nobody switched off
            for z, q in ((0.53, 0.050), (0.68, 0.042)):
                ring = [(2.05 + 0.115 * (0.80 - z) / 0.27 + 0.02, 0.655 + q * math.sin(t), -side * z + q * math.cos(t)) for t in np.linspace(0, 2 * math.pi, 11)[:-1]]
                b.face(ring[::-1], 'sash_lit', [(0.5 + 0.04 * math.cos(t), 0.95 + 0.04 * math.sin(t)) for t in np.linspace(0, 2 * math.pi, 11)[:-1]])
        b.tube([(-1.55, 1.44, 0.0), (-1.72, 1.80, 0.0)], 0.012, 3, 'dark')


def skin(b, f, kind, drop, end=False):
    """One face of the body, painted from whichever side it faces."""
    n = np.zeros(3)
    for p, q in zip(f, f[1:] + f[:1]):
        n += np.cross(p, q)
    if np.linalg.norm(n) < 1e-7:
        return
    n = unit(n)
    pts, last = [], None
    for p in f:                                                                       # drop corners that fell together
        if last is None or np.linalg.norm(p - last) > 1e-4:
            pts.append(p)
        last = p
    if len(pts) < 3:
        return
    y = lambda p: min(max(p[1] + drop, 0), TALL)
    if end or abs(n[0]) > 0.74:
        front = n[0] > 0
        tile = kind + ('_front' if front or kind == 'wreck' else '_rear')
        st = [((WIDE / 2 - p[2]) if front else (WIDE / 2 + p[2]), y(p)) for p in pts]
    elif n[1] > 0.55:
        tile, st = kind + '_top', [(p[0] + LONG / 2, WIDE / 2 - p[2]) for p in pts]
    else:
        tile, st = kind + '_side', [(p[0] + LONG / 2, y(p)) for p in pts]
    b.face(pts, tile, st, smooth=True)


def beacons(b, which):
    """The blue lenses of the light bar, one end each, lit by the game."""
    z0, z1 = (0.13, 0.61) if which else (-0.61, -0.13)
    b.box(-0.23, 1.50, z0, 0.07, 1.61, z1, 'plain', skip='d', taper=(0.035, 0.02))


def barrel(b):
    """An oil drum, as big as the game draws it: hoops rolled into its wall, a rim, two bungs."""
    r, h = 0.56, 1.48
    wall = [(r - 0.02, 0.0), (r + 0.012, 0.02), (r + 0.012, 0.06), (r - 0.012, 0.08), (r - 0.012, 0.44), (r + 0.026, 0.48), (r + 0.026, 0.53), (r - 0.012, 0.57),
            (r - 0.012, 0.94), (r + 0.026, 0.98), (r + 0.026, 1.03), (r - 0.012, 1.07), (r - 0.012, 1.40), (r + 0.014, 1.43), (r + 0.014, h), (r - 0.03, h)]
    b.lathe((0, 0, 0), wall, 18, 'drum', wrap_tile=True)
    b.lathe((0, 0, 0), [(r - 0.03, h), (r - 0.035, h - 0.05), (0.0, h - 0.045)], 18, 'metal', paint('#6a2a20'))
    b.lathe((0.30, h - 0.05, 0.1), [(0.07, 0), (0.065, 0.045), (0, 0.045)], 8, 'metal', paint('#8a8a80'))
    b.lathe((-0.32, h - 0.05, -0.1), [(0.045, 0), (0.04, 0.035), (0, 0.035)], 8, 'metal', paint('#8a8a80'))


# ---------- the helicopter ----------
def helicopter(b):
    """A rescue helicopter of no service in particular, red over white. It looks towards +Z, the middle of its cabin at the origin."""
    red, white, grey = paint('#a3241c') * 1.2, WHITE * 1.15, WHITE * 0.35
    rib = lambda z, w, up, dn, c=0.0, n=14: [(w * math.copysign(abs(math.cos(t)) ** 0.75, math.cos(t)), c + (up if math.sin(t) > 0 else dn) * math.copysign(abs(math.sin(t)) ** 0.75, math.sin(t)), z)
                                              for t in np.linspace(0, 2 * math.pi, n + 1)[:-1]]
    ribs = [rib(2.75, 0.05, 0.05, 0.05, -0.38), rib(2.62, 0.40, 0.24, 0.24, -0.36), rib(2.25, 0.76, 0.56, 0.46, -0.24), rib(1.65, 0.98, 0.92, 0.66, -0.10), rib(1.05, 1.06, 1.04, 0.80),
            rib(0.2, 1.08, 1.06, 0.86), rib(-0.9, 1.08, 1.06, 0.86), rib(-1.6, 0.95, 1.00, 0.66, 0.05), rib(-2.3, 0.55, 0.62, 0.36, 0.28), rib(-3.0, 0.34, 0.32, 0.26, 0.42), rib(-6.2, 0.16, 0.16, 0.16, 0.62)]

    def loft(ribs, dress):
        n = len(ribs[0])
        for i, (q0, q1) in enumerate(zip(ribs, ribs[1:])):
            for j in range(n):
                k = (j + 1) % n
                b.quad(q1[j], q1[k], q0[k], q0[j], *dress(i, j, n), smooth=True)

    def skin_of(i, j, n):
        up = j < n // 2
        glass = i in (1, 2, 3) and up and not (i == 3 and j == 3)
        return ('pane', WHITE) if glass else ('plain', red if up or i >= 8 else white)
    loft(ribs, skin_of)
    for side in (1, -1):
        for z0, z1 in ((0.15, 0.95), (-0.75, 0.02)):                                  # cabin windows
            q = [(side * 1.095, 0.10, z1), (side * 1.095, 0.10, z0), (side * 1.02, 0.62, z0), (side * 1.02, 0.62, z1)]
            b.quad(*(q if side > 0 else q[::-1]), 'pane')
        b.tube([(side * 1.12, -1.42, 2.25), (side * 1.12, -1.55, 1.9), (side * 1.12, -1.55, -1.7)], 0.055, 5, 'metal', grey)      # skids
        for z in (1.05, -0.85):
            b.tube([(side * 0.55, -0.72, z), (side * 1.12, -1.55, z)], 0.045, 4, 'metal', grey)
        b.box(*((0.12, 0.60, -5.35, 0.98, 0.65, -4.9) if side > 0 else (-0.98, 0.60, -5.35, -0.12, 0.65, -4.9)), 'plain', white * 0.9)
    b.box(-0.05, 0.55, -6.75, 0.05, 2.05, -5.95, 'plain', red, taper=(0.0, 0.12))
    loft([rib(0.98, 0.10, 0.06, 0.06, 0.98, 10), rib(0.70, 0.44, 0.30, 0.2, 0.96, 10), rib(-0.1, 0.56, 0.46, 0.2, 0.96, 10), rib(-1.2, 0.54, 0.44, 0.2, 0.94, 10), rib(-2.1, 0.34, 0.26, 0.2, 0.86, 10), rib(-2.6, 0.10, 0.08, 0.1, 0.78, 10)],
         lambda i, j, n: ('plain', red * 0.92))                                                                                    # engine cowl
    b.tube([(0, 1.4, 0), (0, 1.82, 0)], 0.09, 6, 'metal', grey)
    b.tube([(0.10, 1.55, -6.35), (0.24, 1.55, -6.35)], 0.05, 5, 'metal', grey)
    b.tube([(0, -0.95, 1.5), (0, -1.02, 1.62)], 0.16, 8, 'metal', grey, closed_ends=True)                                         # the searchlight


def rotor(b):
    """The hub and the roots of its four blades: beyond them the game draws the blur of the blades turning (siege-street.js)."""
    for t in (0, 90, 180, 270):
        b.push(turn_y(t))
        b.box(0.0, -0.03, -0.10, 0.75, 0.03, 0.08, 'metal', WHITE * 0.25)
        b.pop()
    b.lathe((0, -0.12, 0), [(0.22, 0), (0.2, 0.2), (0.0, 0.26)], 8, 'metal', WHITE * 0.4)
