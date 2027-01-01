# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only
"""The barricade in front of the safehouse, and the four rows of boards that go up on it.

Where it stands is decided by the camera (siege-street.js: at 0, 4.8, 17, looking up the road). The bottom of the
picture cuts the gate off at about 0.8 m and the game's lower bar at about 1.3 m, so everything that has to be read
stands above that: the four rows of boards from 1.2 to 2.25 m, a fifth of the picture. Higher would hide the zombies'
feet too soon. Each row is its own object (board_1 the lowest), shown as the gate's strength grows: scaffold boards, a red
and white roadworks plank, half a chip-shop sign, a tarred sleeper bound with wire. The middle 3 m matter most: that is
all an upright phone shows.
"""
import math

import numpy as np

from stage_gate_paint import EDGE, FACE, LONG
from stage_mesh import WHITE, move, paint, scale, turn_x, turn_y, turn_z

Z = 7.5                                   # the plane the boards are nailed in
POSTS = (-8.2, -4.92, -1.64, 1.64, 4.92, 8.2)
ROWS = (1.28, 1.555, 1.83, 2.11)
EYE = np.array([0, 4.8, 17.0])            # where the wire turns its flat side
THICK = 0.045


def plank(b, tile, x0, x1, y, z, turn=0.0, lean=0.0, flip=False, jag=(0.0, 0.0), start=None, tint=WHITE, bow=0.012, thick=THICK):
    """One board from x0 to x1. jag: how far each end is splintered, metres (0 is a clean saw cut)."""
    r, t = b.rng, b.tiles[tile]
    n = x1 - x0
    s0 = start if start is not None else r.uniform(0, max(0.0, t['w'] - n))
    c, h = 0.008, FACE / 2
    prof = [(-h, thick / 2, EDGE), (-h / 3, thick / 2, EDGE + FACE / 3), (h / 3, thick / 2, EDGE + FACE * 2 / 3),
            (h - c, thick / 2, EDGE + FACE - c), (h, thick / 2 - c, EDGE + FACE), (h, -thick / 2, 2 * EDGE + FACE)]
    steps = max(2, round(n / 0.62))
    off0 = np.array([r.uniform(0, 1) ** 1.5 * jag[0] for _ in prof])
    off1 = np.array([r.uniform(0, 1) ** 1.5 * jag[1] for _ in prof])
    warp, twist = r.uniform(-1, 1) * bow, r.uniform(-1, 1) * 0.02
    b.push(move((x0 + x1) / 2, y, z) @ turn_z(turn) @ turn_x(lean))
    rows = []
    for i in range(steps + 1):
        f = i / steps
        x = -n / 2 + n * f
        ring = []
        for k, (py, pz, v) in enumerate(prof):
            xx = x + (off0[k] if i == 0 else 0) - (off1[k] if i == steps else 0)
            ring.append(((xx, py + warp * math.sin(math.pi * f), pz + warp * math.sin(math.pi * f) + twist * (f - 0.5) * py / h), (s0 + (xx + n / 2), v)))
        rows.append(ring)
    at = lambda s, v: ((t['w'] - s) if flip else s, v)
    for p, q in zip(rows, rows[1:]):
        for k in range(len(prof) - 1):
            b.face([p[k][0], q[k][0], q[k + 1][0], p[k + 1][0]], tile, [at(*p[k][1]), at(*q[k][1]), at(*q[k + 1][1]), at(*p[k + 1][1])], tint)
        # back and underside, plain: seen only through the gaps, but they throw the shadow
        a, z0 = (-h, thick / 2), (-h, -thick / 2)
        P = lambda ring, y_, z_: (ring[0][0][0] if y_ < 0 else ring[-1][0][0], y_ + ring[0][0][1] + h, z_ + ring[0][0][2] - thick / 2)
        b.face([P(p, *z0), P(q, *z0), P(q, *a), P(p, *a)], tile, [at(p[0][1][0], 0), at(q[0][1][0], 0), at(q[0][1][0], EDGE), at(p[0][1][0], EDGE)], tint * 0.6)
        top_p, top_q = p[-1][0], q[-1][0]
        b.face([P(q, *z0), P(p, *z0), top_p, top_q], tile, [at(q[0][1][0], EDGE), at(p[0][1][0], EDGE), at(p[0][1][0], EDGE + FACE), at(q[0][1][0], EDGE + FACE)], tint * 0.7)
    for ring, first in ((rows[0], True), (rows[-1], False)):   # the sawn or broken ends
        pts = [q[0] for q in ring] + [(ring[0][0][0], ring[0][0][1], -thick / 2)]
        if first:
            pts = pts[::-1]
        b.face(pts, 'pallet', [(0.02 + 0.05 * k / 6, EDGE + 0.02 + 0.02 * (k % 2)) for k in range(7)], tint * 0.9)
    b.pop()


def post(b, x, z, top, lean=0.0, wide=0.115, tint=WHITE):
    b.push(move(x, 0, z) @ turn_z(lean))
    w = wide / 2
    for k, (p, q) in enumerate((((-w, w), (w, w)), ((w, w), (w, -w)), ((w, -w), (-w, -w)), ((-w, -w), (-w, w)))):
        cut = 0.05 * (1 if p[0] < 0 else -1), 0.05 * (1 if q[0] < 0 else -1)
        v = EDGE + 0.05 + 0.02 * k
        s = 0.1 + 0.17 * k
        b.face([(p[0], 0.4, p[1]), (q[0], 0.4, q[1]), (q[0], top + cut[1], q[1]), (p[0], top + cut[0], p[1])], 'sleeper',
               [(s, v), (s, v + wide), (s + top - 0.4, v + wide), (s + top - 0.4, v)], tint)
    b.face([(-w, top + 0.05, w), (w, top - 0.05, w), (w, top - 0.05, -w), (-w, top + 0.05, -w)], 'pallet', [(0.03, 0.1), (0.13, 0.1), (0.13, 0.2), (0.03, 0.2)], tint)
    b.pop()


def block(b, x, y, z, w, h, d, turn=0.0, tint=WHITE):
    """A cast concrete block, its upper front edge broken away unevenly."""
    r = b.rng
    b.push(move(x, y, z) @ turn_y(turn))
    n = 5
    s0 = r.uniform(0, max(0.0, 2.4 - w))
    xs = np.linspace(-w / 2, w / 2, n + 1)
    bite = [(r.uniform(0.015, 0.075), r.uniform(0.02, 0.09)) for _ in xs]
    for i in range(n):
        (a, e), (c, f) = bite[i], bite[i + 1]
        p, q = xs[i], xs[i + 1]
        u, v = s0 + p + w / 2, s0 + q + w / 2
        b.face([(p, 0, d / 2), (q, 0, d / 2), (q, h - c, d / 2), (p, h - a, d / 2)], 'concrete', [(u, 0), (v, 0), (v, h - c), (u, h - a)], tint)
        b.face([(p, h - a, d / 2), (q, h - c, d / 2), (q, h, d / 2 - f), (p, h, d / 2 - e)], 'concrete', [(u, 0.90), (v, 0.90), (v, 0.99), (u, 0.99)], tint * 1.15)
        b.face([(p, h, d / 2 - e), (q, h, d / 2 - f), (q, h, -d / 2), (p, h, -d / 2)], 'concrete', [(u, 0.42), (v, 0.42), (v, 0.42 + d * 0.8), (u, 0.42 + d * 0.8)], tint)
    for s in (-1, 1):
        p = [(s * w / 2, 0, d / 2), (s * w / 2, 0, -d / 2), (s * w / 2, h, -d / 2), (s * w / 2, h - 0.04, d / 2)]
        q = [(0.3, 0), (0.3 + d, 0), (0.3 + d, h), (0.3, h - 0.04)]
        b.face(p if s > 0 else p[::-1], 'concrete', q if s > 0 else q[::-1], tint * 0.9)
    b.face([(w / 2, 0, -d / 2), (-w / 2, 0, -d / 2), (-w / 2, h, -d / 2), (w / 2, h, -d / 2)], 'concrete', [(0, 0), (w, 0), (w, h), (0, h)], tint * 0.8)
    b.pop()


class Bags:
    """Sandbags from the cloth simulation, laid like bricks."""

    def __init__(self, folder):
        d = np.load(f'{folder}/bags.npz')
        self.kinds = [(d[f'face{k}'], d[f'uv{k}'], d[f'under{k}'], k) for k in (1, 2, 3)]

    def lay(self, b, x, y, z, turn=0.0, size=1.0, tint=WHITE, roll=0.0, squash=1.0):
        faces, uvs, under, k = self.kinds[b.rng.integers(3)]
        t = b.tiles[f'bag_{k}']
        b.push(move(x, y, z) @ turn_y(turn + (180 if b.rng.random() < 0.5 else 0)) @ turn_z(roll) @ scale(size, size * squash, size))
        for f, m in zip(faces, uvs):
            b.face(list(f), f'bag_{k}', [(u * t['w'], v * t['h']) for u, v in m], tint, True)
        b.pop()

    def wall(self, b, x0, x1, y, z, courses, step=0.68, rise=0.155, gaps=()):
        """Courses of bags in broken bond. Damp and dirt differ from bag to bag; one now and then sits crosswise."""
        r = b.rng
        tones = ('#d8cdb4', '#c4b797', '#b9b5a2', '#a59a80', '#cfc6b2', '#9aa08a')
        for c in range(courses):
            x = x0 + (step / 2 if c % 2 else 0) + r.uniform(-0.03, 0.03)
            while x < x1:
                if not any(g0 <= x <= g1 and c >= g2 for g0, g1, g2 in gaps):
                    cross = r.random() < 0.06
                    self.lay(b, x, y + c * rise + r.uniform(-0.008, 0.008), z + r.uniform(-0.03, 0.03), (90 if cross else 0) + r.normal(0, 4.5),
                             r.uniform(0.86, 0.96), paint(str(r.choice(tones)), r.uniform(0.8, 1.05)), r.normal(0, 2.0), r.uniform(0.92, 1.05))
                x += step * r.uniform(0.96, 1.05)


def coil(b, x0, x1, y, z, radius=0.23, pitch=0.24, sides=9, sag=0.05):
    """Razor wire in a coil along X: a flat ribbon with its blades, thick enough to be seen from the camera."""
    turns = int((x1 - x0) / pitch)
    pts = []
    for i in range(turns * sides + 1):
        a = i / sides * 2 * math.pi
        f = i / (turns * sides)
        q = radius * (1 + 0.10 * math.sin(a * 0.37 + 1) + 0.07 * math.sin(a * 0.21))
        pts.append(np.array([x0 + (x1 - x0) * f + 0.05 * math.sin(a * 0.5), y + q * math.cos(a) - sag * math.sin(math.pi * f), z + q * math.sin(a)]))
    ribbon(b, pts, 0.012)
    for i in range(1, len(pts) - 1, 2):
        d = pts[i + 1] - pts[i - 1]
        d = d / np.linalg.norm(d)
        blade(b, pts[i], d, 0.036)


def ribbon(b, pts, half):
    """A flat band through points, turned towards the camera and drawn from both sides."""
    eye = EYE
    side = []
    for i, p in enumerate(pts):
        d = pts[min(i + 1, len(pts) - 1)] - pts[max(i - 1, 0)]
        s = np.cross(d, eye - p)
        side.append(s / (np.linalg.norm(s) + 1e-9) * half)
    for p, q, s, t in zip(pts, pts[1:], side, side[1:]):
        c = [p - s, q - t, q + t, p + s]
        b.quad(*(c if np.cross(c[1] - c[0], c[3] - c[0]) @ (eye - p) > 0 else c[::-1]), 'rust')


def blade(b, p, along, size):
    eye = EYE
    up = np.cross(along, eye - p)
    up = up / (np.linalg.norm(up) + 1e-9)
    c = [p - along * size * 0.5, p - up * size, p + along * size * 0.5, p + up * size]
    b.face(c if np.cross(c[1] - c[0], c[3] - c[0]) @ (eye - p) > 0 else c[::-1], 'rust', [(0.1, 0.1), (0.13, 0.07), (0.16, 0.1), (0.13, 0.13)], WHITE * 1.3)


def gate(b, bags):
    """Everything that is always there: posts, braces, blocks, sandbags, wire, and the stumps of earlier boards."""
    r = b.rng
    back = Z - THICK / 2 - 0.062
    for x, top, lean in zip(POSTS, (2.55, 2.46, 2.40, 2.48, 2.38, 2.60), (1.2, -0.8, 0.5, -0.6, 1.4, -1.0)):
        post(b, x, back, top, lean)
        # a scaffold tube props each post from behind, on the player's side
        s = r.uniform(-0.25, 0.25)
        b.tube([(x + 0.09, 1.90, back + 0.02), (x + 0.09 + s, 0.05, Z + 1.55)], 0.030, 6, 'rust')
        b.tube([(x + 0.09, 1.96, back), (x + 0.09 + s * 0.06, 1.80, back + 0.16)], 0.045, 6, 'rust', WHITE * 0.8)
    b.tube([(-8.7, 2.30, back - 0.09), (-3.2, 2.265, back - 0.09)], 0.026, 6, 'rust')
    b.tube([(3.0, 2.29, back - 0.09), (8.8, 2.32, back - 0.09)], 0.026, 6, 'rust')
    # stumps of boards that did not hold, still nailed up
    for x, y, n, tile, turn, end in ((-1.52, 1.94, 0.42, 'floorboard', -9, 1), (1.40, 1.46, 0.36, 'pallet', 12, 0), (-4.7, 1.62, 0.5, 'sleeper', 7, 1),
                                     (4.74, 2.00, 0.46, 'floorboard', -13, 0), (8.0, 1.7, 0.5, 'pallet', 6, 0), (-8.0, 2.05, 0.5, 'pallet', -8, 1)):
        plank(b, tile, x - (0.1 if end else n - 0.1), x + (n - 0.1 if end else 0.1), y, Z - 0.018, turn, jag=(0.0, 0.16) if end else (0.16, 0.0), start=0.05 if end else LONG - n - 0.05, bow=0)
    # concrete along the foot, a second tier at the sides
    for x in (-7.35, -4.9, -2.45, 0.0, 2.45, 4.9, 7.35):
        block(b, x, 0.0, Z + 0.62, 2.38, 0.92, 0.62, r.uniform(-1.5, 1.5))
    for x, turn in ((-6.75, 3), (6.55, -4), (-8.9, -6), (8.75, 5)):
        block(b, x, 0.92, Z + 0.56, 2.1, 0.62, 0.60, turn, WHITE * r.uniform(0.9, 1.05))
    # sandbags on top of it, climbing towards the sides
    bags.wall(b, -5.6, 5.7, 0.93, Z + 0.50, 3, gaps=((-0.25, 0.25, 2), (2.5, 2.9, 2), (-3.4, -2.9, 2)))
    bags.wall(b, -5.35, -2.65, 1.37, Z + 0.47, 2, gaps=((-3.3, -2.5, 1),))
    bags.wall(b, 2.95, 5.5, 1.37, Z + 0.47, 2, gaps=((2.8, 3.5, 1),))
    bags.wall(b, -9.6, -5.6, 1.54, Z + 0.52, 3)
    bags.wall(b, 5.7, 9.6, 1.54, Z + 0.52, 3, gaps=((5.6, 6.2, 2),))
    bags.wall(b, -9.4, -6.6, 1.98, Z + 0.50, 2, gaps=((-7.2, -6.5, 1),))
    # a corrugated sheet, a road sign, tyres
    b.push(move(6.9, 1.60, Z + 0.06) @ turn_z(-5) @ turn_x(-4))
    n = 6
    for i in range(n):
        u0, u1 = i / n, (i + 1) / n
        z0, z1 = 0.05 * math.sin(u0 * 3.2) - 0.16 * max(0, u0 - 0.75), 0.05 * math.sin(u1 * 3.2) - 0.16 * max(0, u1 - 0.75)
        p = [(-0.9 + 1.8 * u0, -0.42, z0), (-0.9 + 1.8 * u1, -0.42, z1), (-0.9 + 1.8 * u1, 0.42 - 0.05 * (i == n - 1), z1 * 1.8), (-0.9 + 1.8 * u0, 0.42, z0 * 1.8)]
        q = [(1.8 * u0, 0), (1.8 * u1, 0), (1.8 * u1, 0.84), (1.8 * u0, 0.84)]
        b.face(p, 'sheet_iron', q, two_sided=True)
    b.pop()
    b.push(move(-2.05, 1.86, Z + 0.46) @ turn_y(7) @ turn_z(6) @ turn_x(-10))
    b.panel((-0.525, -0.35, 0.012), (1, 0, 0), (0, 1, 0), 1.05, 0.70, 'road_sign')
    b.panel((0.525, -0.35, -0.006), (-1, 0, 0), (0, 1, 0), 1.05, 0.70, 'sheet_iron', part=(0.2, 0.05, 1.25, 0.75))
    for s in (-0.3, 0.3):
        b.tube([(s, -0.9, -0.03), (s, 0.3, -0.03)], 0.02, 5, 'rust')
    b.pop()
    for k, (y, dx) in enumerate(((1.97, 0.0), (2.17, 0.05), (2.36, -0.06))):
        b.push(move(7.75 + dx, y, Z + 0.60) @ turn_y(40 * k) @ turn_z(3 - 3 * k))
        ring = [(0.31 + 0.085 * math.cos(a), 0.095 * math.sin(a)) for a in np.linspace(math.pi, -math.pi, 8)]
        b.lathe((0, 0, 0), ring[::-1], 12, 'rubber', WHITE * 1.2)
        b.pop()
    # wire along both shoulders; none in the middle, where it would lie across the zombies
    coil(b, -8.9, -3.9, 2.58, back - 0.02)
    coil(b, 3.6, 8.9, 2.58, back - 0.02)


def boards(make):
    """The four rows, lowest first; make() gives a fresh Build for each. Returns them in order."""
    out = []
    kinds = (
        # (tile, x0, x1, turn, lift, layer, flip, jag)
        (('scaffold', -8.55, -4.75, 0.5, 0.0, 0, False, (0, 0)), ('pallet', -5.15, -1.5, -0.9, 0.01, 1, False, (0, 0.05)), ('scaffold', -1.92, 1.76, 0.7, 0.0, 0, False, (0, 0)),
         ('floorboard', 1.45, 5.12, -0.6, 0.005, 1, True, (0.06, 0.1)), ('scaffold', 4.72, 8.42, 0.4, 0.0, 0, True, (0, 0))),
        (('sleeper', -8.45, -4.78, -0.6, 0.0, 1, False, (0, 0.05)), ('floorboard', -5.2, -1.55, 1.0, 0.0, 0, True, (0.12, 0.04)), ('barrier', -1.83, 1.85, -1.1, 0.0, 1, False, (0.02, 0.07)),
         ('barrier', 1.5, 5.15, 0.9, 0.0, 0, True, (0.0, 0.03)), ('pallet', 4.78, 8.4, -0.7, 0.0, 1, False, (0.05, 0))),
        (('pallet', -8.4, -4.75, 0.9, 0.0, 0, True, (0, 0.08)), ('barrier', -5.1, -1.46, -0.7, 0.0, 0, True, (0.05, 0.0)), ('shop_board', -1.88, 1.80, 1.3, 0.0, 1, False, (0.0, 0.14)),
         ('sleeper', 1.42, 5.1, -0.8, 0.0, 0, True, (0.04, 0.04)), ('floorboard', 4.7, 8.38, 0.6, 0.0, 1, False, (0.1, 0))),
        (('floorboard', -8.5, -4.8, -0.8, 0.0, 1, False, (0, 0.1)), ('sleeper', -5.25, -1.56, 0.8, 0.0, 0, False, (0.05, 0.03)), ('sleeper', -1.8, 1.9, -0.9, 0.0, 1, True, (0.03, 0.05)),
         ('pallet', 1.5, 5.18, 1.1, 0.0, 0, False, (0.0, 0.12)), ('scaffold', 4.8, 8.45, -0.5, 0.0, 1, False, (0, 0))),
    )
    for k, (row, y) in enumerate(zip(kinds, ROWS)):
        b = make(k)
        for tile, x0, x1, turn, lift, layer, flip, jag in row:
            plank(b, tile, x0, x1, y + lift, Z + layer * (THICK + 0.004) + 0.001 * k, turn, flip=flip, jag=jag, start=0.0 if x1 - x0 > 3.6 else None)
        if k == 3:                                            # the last row is bound on with barbed wire
            for x0 in (-1.35, -0.2, 0.95):
                turns, pts = 2, []
                for i in range(turns * 8 + 1):
                    a = i / 8 * 2 * math.pi
                    pts.append(np.array([x0 + 0.17 * i / 8, y + 0.125 * math.cos(a) - 0.015 * x0, Z + THICK + 0.052 * math.sin(a)]))
                ribbon(b, pts, 0.007)
                for i in (1, 5, 9, 13, 15):
                    blade(b, pts[i], np.array([0.5, 0.5, 0.2]), 0.026)
        out.append(b)
    return out
