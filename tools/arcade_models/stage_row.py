# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only
"""The rest of the town: terraces down both sides, the hill the street climbs at its end, and what stands on the skyline.

The street does not stop in a wall of fog. It bends right as it climbs, so the houses on the left of the hill turn their
fronts to the player and close the view, roof stepping up behind roof. Over them stand a church spire, the frame of a
gasholder, a mill chimney, two council towers and the moor. Where each of these stands was worked out from the camera
(siege-street.js: at 0, 4.8, 17, looking up the road): the top of the picture is about 0.2 m up for each metre away.
Every house is put together from the same few parts with its own width, height, colour and state, from fixed seeds.
Frames as in stage_building.py: X along a front, Y up, Z out of it. Every name is invented.
"""
import functools
import math

import numpy as np

import stage_building as building
from stage_building import IRON, LEAD, STONE
from stage_mesh import WHITE, frame, move, paint, scale, turn_x, turn_y, turn_z
from stage_paint import rng

FRONT = 9.2                                           # how far the fronts stand from the middle of the road
PAVE = 0.16
HILL_Z, HILL_LONG, HILL_UP, HILL_TURN = -35.0, 60.0, 9.0, 62.0
BRICKS = ('#ffffff', '#f0d6c6', '#e3d0b8', '#d2bdb0', '#f4dfcc')
RENDERS = ('#cfc4a6', '#9db0ba', '#a7b198', '#c0a56c', '#bd988b', '#c6c3b8', '#8fa19b')
SHOPS = ('fascia_butcher', 'fascia_wash', 'fascia_chip')


def opening(b, x, y, w, h, tile, reveal=0.13, tint=WHITE, sill=True, head=True, wall='brick'):
    """A window set back in the wall, with the least that still catches the light: reveals, a sill, a lintel."""
    for (x0, y0), (x1, y1) in (((x, y), (x, y + h)), ((x + w, y + h), (x + w, y)), ((x, y + h), (x + w, y + h))):
        b.quad((x0, y0, 0), (x0, y0, -reveal), (x1, y1, -reveal), (x1, y1, 0), wall, WHITE * 0.62)
    b.panel((x, y, -reveal), (1, 0, 0), (0, 1, 0), w, h, tile, tint)
    if sill:
        b.strip([(0.0, -0.12), (0.09, -0.12), (0.10, -0.01), (-reveal, 0.02)], (x - 0.08, y, 0), (x + w + 0.08, y, 0), (0, 0, 1), 'stone', STONE)
    if head:
        b.quad((x - 0.12, y + h, 0.02), (x + w + 0.12, y + h, 0.02), (x + w + 0.12, y + h + 0.22, 0.02), (x - 0.12, y + h + 0.22, 0.02), 'stone', STONE)


def stack(b, x, z, y0, y1, wide=0.6, deep=1.3, pots=4):
    """A chimney for the middle distance: stack, corbel, pots."""
    b.box(x - wide / 2, y0, z - deep / 2, x + wide / 2, y1, z + deep / 2, 'brick', WHITE * 0.8, skip='ud')
    b.box(x - wide / 2 - 0.08, y1 - 0.22, z - deep / 2 - 0.08, x + wide / 2 + 0.08, y1, z + deep / 2 + 0.08, 'brick', WHITE * 0.7)
    for k in range(pots):
        q = z - deep / 2 + (k + 0.5) / pots * deep
        t = b.rng.uniform(0.35, 0.65)
        b.box(x - 0.11, y1, q - 0.11, x + 0.11, y1 + t, q + 0.11, 'pot', WHITE * b.rng.uniform(0.6, 1.0), skip='d', taper=(0.025, 0.025))


def house(b, w, floors, kind, r, detail=1, deep=8.0):
    """One house of a terrace. kind: home, shop. Returns its ridge height."""
    rendered = r.random() < 0.38
    wall = 'render' if rendered else 'brick'
    tint = paint(r.choice(RENDERS)) * 1.15 if rendered else paint(r.choice(BRICKS)) * r.uniform(0.75, 1.0)
    ground = 3.55 if kind == 'shop' else 2.95
    storey = 2.75
    eaves = ground + storey * (floors - 1) + 0.35
    pitch = math.radians(r.uniform(33, 39))
    ridge = eaves + math.tan(pitch) * deep / 2
    wood = paint(r.choice(('#5b2f2a', '#2f4652', '#3d4d3b', '#6a6250', '#39343c', '#7a5a34')))
    panes = lambda: 'sash_' + r.choice(('dark', 'net', 'net', 'broken', 'boarded', 'lit', 'dark') if detail else ('dark', 'net', 'net', 'boarded', 'lit', 'lit', 'dark'))   # up the hill they still have light
    holes = []
    n = 2 if w > 3.9 else 1
    ww, wh = (0.95, 1.55) if floors < 4 else (0.9, 1.4)
    for f in range(1, floors):
        for k in range(n):
            holes.append((w * (k + 0.5) / n - ww / 2, ground + storey * (f - 1) + 0.62, ww, wh * (0.86 if f == floors - 1 and floors > 2 else 1), panes()))
    low = []
    if kind == 'home':
        dx = 0.45 if r.random() < 0.5 else w - 1.35
        wx = w - 2.35 if dx < 1 else 0.55
        low = [(dx, 0.12, 0.9, 2.35, 'door'), (wx, 0.95, 1.75, 1.6, None)]
    cut = [(x, y, x + a, y + h) for x, y, a, h, _ in holes + low] + ([(0.18, 0.0, w - 0.18, 3.0)] if kind == 'shop' else [])
    b.wall((0, 0, 0), (1, 0, 0), (0, 1, 0), w, eaves, cut, wall, tint, start=(r.uniform(0, 4), 0))
    b.quad((0, 0, 0.03), (w, 0, 0.03), (w, 0.32, 0.03), (0, 0.32, 0.03), 'stone', STONE * 0.6)
    for x, y, a, h, tile in holes:
        opening(b, x, y, a, h, tile, wall=wall)
    if kind == 'home':
        x, y, a, h, _ = low[0]
        opening(b, x, y, a, h, 'door', 0.2, sill=False, wall=wall, tint=wood / max(wood.max(), 1e-3) * 1.4)
        b.box(x - 0.1, 0.0, 0.0, x + a + 0.1, 0.12, 0.3, 'stone', STONE * 0.8, skip='bd')
        b.strip([(0.0, 0.0), (0.42, 0.03), (0.42, 0.13), (0.0, 0.22)], (x - 0.15, y + h + 0.12, 0), (x + a + 0.15, y + h + 0.12, 0), (0, 0, 1), 'paintwood', wood)
        x, y, a, h, _ = low[1]
        if r.random() < 0.6:                                  # a bay
            d, c = 0.62, 0.42
            plan = [(x - 0.1, 0.0), (x + c - 0.1, d), (x + a - c + 0.1, d), (x + a + 0.1, 0.0)]
            for i, ((x0, z0), (x1, z1)) in enumerate(zip(plan, plan[1:])):
                q = lambda t, yy: (x0 + (x1 - x0) * t, yy, z0 + (z1 - z0) * t)
                b.quad(q(0, 0), q(1, 0), q(1, y), q(0, y), wall, tint * 0.95)
                b.quad(q(0, y + h), q(1, y + h), q(1, y + h + 0.3), q(0, y + h + 0.3), 'paintwood', wood)
                span = math.hypot(x1 - x0, z1 - z0)
                t = b.tiles['sash_dark']
                keep = min(t['w'], span / h * t['h'])
                b.panel(q(0, y), ((x1 - x0) / span, 0, (z1 - z0) / span), (0, 1, 0), span, h, panes(), part=((t['w'] - keep) / 2, 0, (t['w'] + keep) / 2, t['h']))
            b.face([(plan[0][0], y + h + 0.3, 0), (plan[1][0], y + h + 0.3, d), (plan[1][0] + 0.2, y + h + 0.75, 0)], 'slate', [(0, 0), (0.7, 0), (0.5, 0.7)])
            b.quad((plan[1][0], y + h + 0.3, d), (plan[2][0], y + h + 0.3, d), (plan[2][0] - 0.2, y + h + 0.75, 0), (plan[1][0] + 0.2, y + h + 0.75, 0), 'slate')
            b.face([(plan[2][0], y + h + 0.3, d), (plan[3][0], y + h + 0.3, 0), (plan[2][0] - 0.2, y + h + 0.75, 0)], 'slate', [(0, 0), (0.7, 0), (0.2, 0.7)])
        else:
            opening(b, x, y, a, h, panes(), wall=wall)
    else:
        shut = r.random() < 0.5
        dx = r.choice((0.3, w - 1.25))
        b.panel((dx, 0.1, -0.35), (1, 0, 0), (0, 1, 0), 0.92, 2.4, 'door', wood / max(wood.max(), 1e-3) * 1.3)
        x0, x1 = (1.35, w - 0.3) if dx < 1 else (0.3, w - 1.4)
        if shut:
            b.panel((x0, 0.1, 0.02), (1, 0, 0), (0, 1, 0), x1 - x0, 2.75, 'shutter', part=(0.05, 0.05, 2.45, 2.55))
        else:
            b.box(x0, 0.0, -0.1, x1, 0.55, 0.03, 'tiles', wood / max(wood.max(), 1e-3), skip='bdlr')
            b.panel((x0, 0.55, -0.06), (1, 0, 0), (0, 1, 0), x1 - x0, 1.75, 'shop_window')
            b.quad((x0, 2.3, -0.02), (x1, 2.3, -0.02), (x1, 2.95, -0.02), (x0, 2.95, -0.02), 'paintwood', wood * 0.6)
        b.quad((0.18, 0.0, -0.36), (w - 0.18, 0.0, -0.36), (w - 0.18, 3.0, -0.36), (0.18, 3.0, -0.36), 'dark')
        for x in (0.05, w - 0.33):
            b.box(x, 0.0, 0.0, x + 0.28, 3.0, 0.14, 'paintwood', wood, skip='bd')
        b.box(0.0, 2.92, 0.0, w, 3.62, 0.16, 'paintwood', wood * 0.8, skip='b')
        b.face([(0.2, 2.97, 0.19), (w - 0.2, 2.97, 0.19), (w - 0.2, 3.57, 0.25), (0.2, 3.57, 0.25)], r.choice(SHOPS), [(0, 0), (5.6, 0), (5.6, 0.66), (0, 0.66)])
        b.strip([(0.0, 0.0), (0.30, 0.02), (0.34, 0.12), (0.0, 0.24)], (0, 3.6, 0), (w, 3.6, 0), (0, 0, 1), 'stone', STONE * 0.9)
        if r.random() < 0.55:                                 # an awning, half of it in ribbons
            c = paint(r.choice(('#7a2a24', '#3a5548', '#8a7a4a')))
            for k in range(6):
                a0, a1 = x0 + (x1 - x0) * k / 6, x0 + (x1 - x0) * (k + 1) / 6
                sag = r.uniform(0.0, 0.5) * (r.random() < 0.4)
                b.face([(a0, 2.35 - sag, 1.25 - sag * 0.5), (a1, 2.35 - sag, 1.25 - sag * 0.5), (a1, 2.92, 0.16), (a0, 2.92, 0.16)], 'plain', [(0, 0), (0.3, 0), (0.3, 0.3), (0, 0.3)],
                       c * (1.5 if k % 2 else 0.8), two_sided=True)
    # under the eaves, the roof, the gables
    b.strip([(0.0, 0.0), (0.10, 0.02), (0.13, 0.20), (0.24, 0.22), (0.24, 0.34), (0.0, 0.36)], (0, eaves - 0.3, 0), (w, eaves - 0.3, 0), (0, 0, 1), 'metal' if r.random() < 0.5 else 'stone', IRON if r.random() < 0.5 else STONE * 0.7)
    slope = math.hypot(deep / 2, ridge - eaves)
    rise = np.array([0, (ridge - eaves) / slope, -deep / 2 / slope])
    b.wall((0, eaves + 0.02, 0.22), (1, 0, 0), rise, w, slope + 0.27, tile='slate', tint=WHITE * r.uniform(0.8, 1.1), start=(r.uniform(0, 2), 0))
    b.wall((w, eaves + 0.02, -deep), (-1, 0, 0), rise * (1, 1, -1), w, slope, tile='slate', tint=WHITE * 0.85)
    side = wall if rendered else 'brick'
    b.wall((0, 0, -deep), (0, 0, 1), (0, 1, 0), deep, ridge + 0.26, tile=side, tint=tint * 0.85, outline=[(0, 0), (deep, 0), (deep, eaves + 0.24), (deep / 2, ridge + 0.26), (0, eaves + 0.24)])   # up past the slates, or the sky shows between
    b.wall((w, 0, 0), (0, 0, -1), (0, 1, 0), deep, ridge + 0.26, tile=side, tint=tint * 0.85, outline=[(0, 0), (deep, 0), (deep, eaves + 0.24), (deep / 2, ridge + 0.26), (0, eaves + 0.24)])   # up past the slates, or the sky shows between
    if detail:
        building.chimney(b, w - 0.3, -deep / 2 + 0.3, ridge - 0.7, ridge + r.uniform(0.7, 1.1), 0.62, 1.35, 4, lean=r.uniform(-1.5, 1.5))
        building.downpipe(b, 0.10, eaves, 0.15, out=0.2)
        if r.random() < 0.5:
            building.aerial(b, w - 0.3, ridge + 0.2, -deep / 2 + 1.0, 1.6, r.uniform(-50, 50), rods=5)
    else:
        stack(b, w - 0.3, -deep / 2, ridge - 0.5, ridge + r.uniform(0.7, 1.2))
    hull(b, w, deep, eaves, ridge)
    if floors > 2 and r.random() < 0.5:                       # a dormer
        x, y, z = w / 2, eaves + 0.35, -0.55
        b.box(x - 0.6, y, z - 1.6, x + 0.6, y + 1.3, z, 'slate', WHITE * 0.8, skip='bdf')
        b.panel((x - 0.6, y, z), (1, 0, 0), (0, 1, 0), 1.2, 1.3, panes())
        b.quad((x - 0.75, y + 1.3, z + 0.12), (x + 0.75, y + 1.3, z + 0.12), (x + 0.75, y + 1.42, z - 1.7), (x - 0.75, y + 1.42, z - 1.7), 'metal', LEAD)
    return ridge


def hull(b, w, deep, eaves, ridge):
    """Remembers a building's plain shape: `shade` makes the shadow from it, since the camera never sees the backs of houses."""
    b.hulls = [*getattr(b, 'hulls', []), (b.at[-1].copy(), w, deep, eaves, ridge)]


def shade(b, hulls):
    """What throws the houses' shadows: a box and a roof each, a hand's width inside the walls. The game never draws it."""
    q = 0.22
    for at, w, deep, eaves, ridge in hulls:
        b.at.append(at)
        m, f, k = -deep / 2, -q, -deep + q
        l, w = 0.01, w - 0.01                                 # two neighbours' party walls must not be one face
        b.box(l, -0.5, k, w, eaves, f, 'dark', skip='ud')
        b.quad((l, eaves, f), (w, eaves, f), (w, ridge - q, m), (l, ridge - q, m), 'dark')
        b.quad((w, eaves, k), (l, eaves, k), (l, ridge - q, m), (w, ridge - q, m), 'dark')
        for x in (l, w):
            b.face([(x, eaves, f), (x, eaves, k), (x, ridge - q, m)][::1 if x > l else -1], 'dark', [(0, 0), (0.1, 0), (0.05, 0.1)])
        b.box(w - 0.6, ridge - 1.0, m - 0.6, w, ridge + 0.9, m + 0.6, 'dark', skip='d')
        b.at.pop()


def terrace(b, at, along, length, seed, shops=0.4, floors=(2, 3), detail=1, rise=0.0):
    """Houses side by side from `at` along the row, together about `length` metres."""
    r = rng(seed)
    x, n = 0.0, max(1, round(length / 4.7))
    widths = r.uniform(0.85, 1.15, n)
    widths *= length / widths.sum()
    for w in widths:
        b.push(frame(np.asarray(at, float) + np.asarray(along, float) * x + (0, rise * x, 0), along))
        house(b, float(w), int(r.choice(floors)), 'shop' if r.random() < shops else 'home', r, detail)
        b.pop()
        x += w


# ---------- the hill ----------
@functools.lru_cache(maxsize=None)
def _hill(s):
    n = 60
    p = np.array([0.0, 0.0, HILL_Z])
    for k in range(n + 1):
        t = s * k / n
        a = math.radians(HILL_TURN) * min(1.0, max(0.0, t / HILL_LONG))
        d = np.array([math.sin(a), 0, -math.cos(a)])
        if k < n:
            p = p + d * s / n
    q = min(1.0, max(0.0, s / HILL_LONG))
    p[1] = HILL_UP * q * q * (3 - 2 * q) * 0.6 + HILL_UP * 0.4 * q
    return p, d


def hill(s):
    """The middle of the road s metres past the end of the level street: (place, direction)."""
    p, d = _hill(round(float(s), 3))
    return p.copy(), d.copy()


def easing(s, level, up):
    """The level street is wider than the hill: from one to the other over the first dozen metres."""
    k = min(1.0, max(0.0, s / 12))
    return level + (up - level) * k * k * (3 - 2 * k)


def hill_road(g):
    """Tarmac and pavements up the hill, on the ground's own picture."""
    steps = [*np.linspace(0, 12, 5), *np.linspace(16, HILL_LONG + 12, 13)]
    ring = []
    for s in steps:
        p, d = hill(s)
        w, deep = easing(s, 6.4, 5.4), easing(s, 9.94, 9.4)
        ring.append((p, np.array([-d[2], 0, d[0]]), s, [(0.0, 0.0, 0.0), (w, -0.03, 6.3), (w + 0.1, 0.12, 6.7), (deep, 0.16, 9.8)]))
    flat = [(0.5, 0.62)] * 4
    for (p0, n0, s0, r0), (p1, n1, s1, r1) in zip(ring, ring[1:]):
        for side in (1, -1):
            for k in range(3):
                (a0, ya0, v0), (b0, yb0, v1), (a1, ya1, _), (b1, yb1, _) = r0[k], r0[k + 1], r1[k], r1[k + 1]
                f = [p0 + n0 * side * a0 + (0, ya0 + 0.02, 0), p0 + n0 * side * b0 + (0, yb0 + 0.02, 0), p1 + n1 * side * b1 + (0, yb1 + 0.02, 0), p1 + n1 * side * a1 + (0, ya1 + 0.02, 0)]
                st = [(s0, v0), (s0, v1), (s1, v1), (s1, v0)]
                if side < 0:
                    f, st = f[::-1], st[::-1]
                g.face(f, 'road', st, chart=0, uv=flat)


def hill_houses(b):
    r = rng(404)
    for side, s, end in ((-1, 0.6, HILL_LONG + 4), (1, 7.5, 40.0)):
        while s < end:
            w = r.uniform(4.2, 5.2)
            p, d = hill(s + w / 2)
            n = np.array([-d[2], 0, d[0]]) * side
            mid = p + n * easing(s, FRONT, 8.6)
            mid[1] = hill(s)[0][1] + 0.14
            b.push(frame(mid - d * w / 2, d) if side < 0 else frame(mid + d * w / 2, -d))
            b.quad((0, -2.0, 0.02), (w, -2.0, 0.02), (w, 0.02, 0.02), (0, 0.02, 0.02), 'stone', STONE * 0.6)
            house(b, w, int(r.choice((2, 2, 3))), 'shop' if r.random() < 0.12 else 'home', r, detail=0)
            b.pop()
            s += w


def back_rows(b):
    """Roofs climbing the slopes behind the terraces, their windows towards the player."""
    r = rng(515)
    for z, y, x0, x1 in ((-60, 5.0, -52, -19), (-82, 9.0, -68, -16), (-108, 14.0, -84, -10), (-74, 7.0, 25, 62), (-98, 11.0, 26, 80), (-126, 16.0, 24, 98)):
        x = x0
        while x < x1:
            w = r.uniform(4.6, 5.6)
            b.push(frame((x, y + r.uniform(-0.25, 0.25) + 0.012 * abs(x), z), (1, 0, 0)))
            eaves, ridge = 5.6, 8.5
            c = paint(r.choice(BRICKS)) * r.uniform(0.7, 1.0)
            plain = r.random() < 0.3
            b.quad((0, -9, 0), (w, -9, 0), (w, eaves + 0.13, 0), (0, eaves + 0.13, 0), 'render' if plain else 'brick', paint(r.choice(RENDERS)) if plain else c)
            for k in (0.28, 0.72):
                b.panel((w * k - 0.5, 3.4, 0.03), (1, 0, 0), (0, 1, 0), 1.0, 1.5, 'sash_' + r.choice(('dark', 'net', 'dark', 'lit', 'dark', 'lit')))
            t = math.hypot(4, ridge - eaves)
            b.wall((0, eaves, 0.2), (1, 0, 0), (0, (ridge - eaves) / t, -4 / t), w, t, tile='slate', tint=WHITE * r.uniform(0.75, 1.1))
            stack(b, w - 0.25, -4, ridge - 0.4, ridge + 1.0, pots=3)
            b.pop()
            x += w + (r.uniform(1.0, 2.5) if r.random() < 0.12 else 0)


# ---------- the skyline ----------
def church(b, x, y, z, k, turn):
    """St. Nobody's: a square tower with a stair turret and a broach spire, its nave running off to the right."""
    b.push(move(x, y, z) @ turn_y(turn) @ scale(k))
    dim = STONE * 0.95
    b.box(-3.2, -4, -3.2, 3.2, 14.5, 3.2, 'stone', dim, skip='ud')
    for y in (4.6, 9.6, 14.3):
        b.box(-3.35, y, -3.35, 3.35, y + 0.35, 3.35, 'stone', dim * 1.1, skip='d')
    for sx in (-1, 1):                                           # buttresses
        for a, t in ((3.2, 9.6), (3.5, 5.0)):
            b.box(*(sorted((sx * 2.5, sx * a))[0], -4, 3.2, sorted((sx * 2.5, sx * a))[1], t, 3.2 + (a - 2.6)), 'stone', dim * 0.95, skip='bd', taper=(0, 0.1))
    for f in range(2):                                           # belfry lights, pointed
        x = -1.1 + f * 1.45
        pts = [(x, 10.6), (x + 0.75, 10.6), (x + 0.75, 12.6), (x + 0.375, 13.5), (x, 12.6)]
        b.face([(a, y, 3.23) for a, y in pts], 'dark', [(0.05 + (a - x) * 0.1, 0.02 + (y - 10.6) * 0.05) for a, y in pts])
        b.face([(3.23, y, -a) for a, y in pts], 'dark', [(0.05 + (a - x) * 0.1, 0.02 + (y - 10.6) * 0.05) for a, y in pts])
    ring = [(1.05 * math.cos(t), 7.2 + 1.05 * math.sin(t)) for t in np.linspace(0, 2 * math.pi, 13)[:-1]]
    b.face([(x, y, 3.24) for x, y in ring], 'plain', [(0.35 + x * 0.1, 0.17 + (y - 7.2) * 0.1) for x, y in ring], WHITE * 0.9)      # the clock, stopped
    b.box(-0.05, 7.2, 3.25, 0.05, 8.0, 3.27, 'dark', skip='b')
    b.box(-0.05, 7.13, 3.25, 0.6, 7.23, 3.27, 'dark', skip='b')
    for k in range(4):                                           # battlements
        for s in (-1, 1):
            c = -2.7 + k * 1.8
            b.box(c - 0.5, 14.65, s * 3.2 - 0.25, c + 0.5, 15.5, s * 3.2 + 0.25, 'stone', dim)
            b.box(s * 3.2 - 0.25, 14.65, c - 0.5, s * 3.2 + 0.25, 15.5, c + 0.5, 'stone', dim)
    b.lathe((0, 14.6, 0), [(2.7, 0), (2.3, 1.4), (0.0, 12.5)], 8, 'slate', WHITE * 0.95, turn=math.pi / 8)
    b.tube([(0, 26.8, 0), (0, 28.6, 0)], 0.09, 4, 'metal', IRON)
    b.tube([(-0.5, 28.0, 0), (0.5, 28.0, 0)], 0.09, 4, 'metal', IRON)
    b.box(3.2, -4, -4.2, 19, 6.2, 3.0, 'stone', dim * 0.9, skip='ud')
    b.quad((3.2, 6.1, 3.3), (19, 6.1, 3.3), (19, 11.2, -0.6), (3.2, 11.2, -0.6), 'slate')
    b.face([(19, 6.1, 3.3), (19, 6.1, -4.5), (19, 11.2, -0.6)], 'stone', [(0, 0), (2, 0), (1, 0.4)], dim)
    for k in range(4):
        x = 4.6 + k * 3.6
        pts = [(x, 1.5), (x + 1.3, 1.5), (x + 1.3, 4.0), (x + 0.65, 5.1), (x, 4.0)]
        b.face([(a, y, 3.03) for a, y in pts], 'dark', [(0.05 + (a - x) * 0.1, 0.02 + (y - 1.5) * 0.05) for a, y in pts])
    b.pop()


def gasholder(b, x, z, R=13.0, H=31.0):
    """The frame of a Victorian gasholder, its bell sunk low."""
    n = 14
    at = lambda k, y: (x + R * math.cos(2 * math.pi * k / n), y, z + R * math.sin(2 * math.pi * k / n))
    rust = paint('#5d5850')
    b.lathe((x, 0, z), [(R - 1.2, 0), (R - 1.2, 15.0), (R - 2.5, 16.4), (0.0, 17.6)], 20, 'metal', paint('#6d6a5e'))
    for k in range(n):
        b.tube([at(k, 0), at(k, H)], [0.42, 0.26], 4, 'metal', rust)
        for y in (H * 0.40, H * 0.70, H - 0.3):
            b.tube([at(k, y), at(k + 1, y)], 0.24, 3, 'metal', rust)
        b.tube([at(k, H * 0.70), at(k + 1, H - 0.3)], 0.10, 3, 'metal', rust)
        b.tube([at(k + 1, H * 0.70), at(k, H - 0.3)], 0.10, 3, 'metal', rust)


def tower_block(b, x, z, w, deep, floors, turn, seed):
    """A council tower: concrete frame, balconies, a few lights still on."""
    r = rng(seed)
    b.push(move(x, 0, z) @ turn_y(turn))
    h = floors * 2.8
    c = paint('#8f8c84')
    n = round(w / 3.2)
    for fx, fz, ang, wide, cols in ((-w / 2, deep / 2, 0, w, n), (w / 2, deep / 2, 90, deep, round(deep / 3.4)), (-w / 2, -deep / 2, -90, deep, round(deep / 3.4))):
        b.push(move(fx, 0, fz) @ turn_y(ang))
        b.quad((0, -6, 0), (wide, -6, 0), (wide, h, 0), (0, h, 0), 'render', c)
        for f in range(1, floors):
            y = f * 2.8
            if y < 9:
                continue
            for k in range(cols):
                g = wide / cols
                b.panel((k * g + 0.35, y + 0.75, 0.05), (1, 0, 0), (0, 1, 0), g - 0.7, 1.35, 'sash_lit' if r.random() < 0.10 else 'sash_dark', part=(0.1, 0.1, 0.95, 0.9))
            b.quad((0, y + 0.02, 0.10), (wide, y + 0.02, 0.10), (wide, y + 0.42, 0.10), (0, y + 0.42, 0.10), 'render', c * 0.62)
        b.pop()
    b.box(-w / 2 - 0.2, h, -deep / 2 - 0.2, w / 2 + 0.2, h + 0.7, deep / 2 + 0.2, 'render', c * 0.8, skip='d')
    b.box(-2.2, h + 0.7, -2, 2.0, h + 3.6, 2, 'render', c * 0.7, skip='d')
    b.tube([(1.2, h + 3.6, 0), (1.2, h + 8.0, 0)], 0.10, 3, 'metal', IRON)
    b.pop()


def mill(b, x, z, tall, wide=2.1):
    """What is left of a mill: its chimney, corbelled at the top, and a birch growing out of it."""
    b.lathe((x, 0, z), [(wide * 1.5, 0), (wide * 1.35, 9.0), (wide * 1.2, 9.3), (wide * 0.72, tall - 3.0), (wide * 0.95, tall - 2.2), (wide * 0.95, tall - 1.2), (wide * 0.72, tall - 0.6), (wide * 0.68, tall)], 8, 'brick', WHITE * 0.8)
    b.tube([(x + wide * 0.72, 9, z), (x + wide * 0.6, tall + 1.6, z)], 0.07, 3, 'metal', IRON)


def moor(b):
    """The hills behind the town, two of them, so the haze has something to come between; and the mast on the higher one."""
    r = rng(808)
    # ridge lines as (degrees right of the street's end, degrees up from the eye): long shoulders and one saddle, where the sun goes down
    ridges = ((-205, ((-60, 5.2), (-34, 4.6), (-20, 3.2), (-9, 2.4), (0, 2.8), (12, 4.0), (26, 5.0), (42, 4.2), (60, 3.0)), '#4a4c3c'),
              (-262, ((-60, 4.0), (-38, 6.4), (-24, 6.9), (-15, 5.6), (-7, 4.2), (2, 4.6), (14, 6.0), (24, 5.4), (40, 6.6), (60, 5.0)), '#474f4a'))
    for z, line, c in ridges:
        xs = np.linspace(-300, 300, 61)
        at = np.degrees(np.arctan2(xs, 17 - z))
        k = np.interp(at, *np.array(line).T)
        k = np.convolve(np.pad(k, 2, mode='edge'), (0.1, 0.22, 0.36, 0.22, 0.1), mode='valid')
        ys = 4.8 + np.hypot(xs, 17 - z) * np.tan(np.radians(k + 0.10 * r.standard_normal(len(k))))
        for x0, x1, y0, y1 in zip(xs, xs[1:], ys, ys[1:]):
            b.face([(x0, -12, z + 8), (x1, -12, z + 8), (x1, y1, z), (x0, y0, z)], 'plain', [(0.05, 0.05), (0.3, 0.05), (0.3, 0.3), (0.05, 0.3)], paint(c), smooth=True)
    x, z = 27.0, -261                                        # over the middle of the hill, where the sky is open
    b.tube([(x, 22, z), (x, 56, z)], [0.65, 0.25], 3, 'metal', IRON)
    for k in (-1, 1):
        b.tube([(x, 50, z), (x + k * 17, 24, z)], 0.07, 3, 'metal', IRON)


def tree(b, x, y, z, tall, seed, lean=0.0, spread=0.62, twigs=4):
    """A bare tree in winter: trunk, boughs, branches and twigs, each finer than the last."""
    r = rng(seed)
    bark = paint('#5d564b')

    def grow(p, d, long, thick, level):
        n = 3 if level == 0 else 2
        pts, q, e = [p], p, d
        for _ in range(n):
            e = e + r.normal(0, 0.10 + 0.05 * level, 3) + np.array([0, 0.05 * level, 0])
            e = e / np.linalg.norm(e)
            q = q + e * long / n
            pts.append(q)
        b.tube(pts, list(np.linspace(thick, thick * (0.55 if level else 0.62), len(pts))), (7, 5, 3, 3)[level], 'stone', bark * r.uniform(0.85, 1.1))
        if level == 3:
            return
        for k in range((6, 4, twigs)[level]):
            f = r.uniform(0.45, 1.0) if level else (0.42 + 0.58 * (k + 0.6) / 6)
            at = f * n
            i = min(int(at), n - 1)
            o = pts[i] + (pts[i + 1] - pts[i]) * (at - i)
            side = np.cross(e, r.normal(0, 1, 3))
            side = side / np.linalg.norm(side)
            out = e * (1 - spread) + side * spread * (1.15 if level == 0 else 1.0)
            grow(o, out / np.linalg.norm(out), long * r.uniform(0.50, 0.72), thick * (0.46 if level == 0 else 0.5) * (1.15 - 0.4 * f), level + 1)
    grow(np.array([x, y, z], float), np.array([math.sin(math.radians(lean)), 1.0, 0.0]), tall * 0.55, tall * 0.026, 0)


def pole(b, x, y, z, tall, turn=0):
    """A telegraph pole with steps, a cross arm and its insulators. Returns the height the wires leave from."""
    wood = paint('#5b4a39')
    b.tube([(x, y - 0.3, z), (x, y + tall, z)], [0.15, 0.105], 7, 'stone', wood, closed_ends=True)
    b.push(move(x, y + tall - 0.55, z) @ turn_y(turn))
    b.box(-0.85, -0.05, -0.05, 0.85, 0.07, 0.05, 'stone', wood * 0.9)
    for k in (-0.75, -0.45, 0.45, 0.75):
        b.lathe((k, 0.07, 0), [(0.025, 0.0), (0.05, 0.05), (0.05, 0.13), (0.0, 0.17)], 5, 'plain', WHITE * 0.9)
    b.pop()
    for k in range(5):
        b.box(x - 0.24 if k % 2 else x + 0.08, y + 2.6 + 0.5 * k, z - 0.015, x - 0.08 if k % 2 else x + 0.24, y + 2.63 + 0.5 * k, z + 0.015, 'metal', IRON)
    b.box(x - 0.13, y + 1.35, z + 0.12, x + 0.13, y + 1.75, z + 0.16, 'plain', paint('#8c8f45'))
    return y + tall - 0.35


def wire(b, p, q, sag=0.5, thick=0.017):
    p, q = np.asarray(p, float), np.asarray(q, float)
    n = 5
    b.tube([p + (q - p) * k / n - (0, sag * 4 * (k / n) * (1 - k / n), 0) for k in range(n + 1)], thick, 3, 'dark', WHITE * 0.7)


# ---------- things on the pavement ----------
def phone_box(b, x, z, turn):
    """An old red telephone box, plain: no crown, one pane kicked out, the lamp behind its sign still burning."""
    red = paint('#9c1f19') * 1.25
    b.push(move(x, PAVE, z) @ turn_y(turn) @ scale(1.12))
    h, w = 2.32, 0.45
    b.box(-w - 0.03, 0.0, -w - 0.03, w + 0.03, 0.09, w + 0.03, 'stone', STONE * 0.6, skip='d')
    b.box(-w, 0.09, -w, w, 0.30, w, 'plain', red * 0.8, skip='du')
    for sx in (-1, 1):
        for sz in (-1, 1):
            b.box(*(sorted((sx * w, sx * (w - 0.10)))[0], 0.30, sorted((sz * w, sz * (w - 0.10)))[0], sorted((sx * w, sx * (w - 0.10)))[1], h, sorted((sz * w, sz * (w - 0.10)))[1]), 'plain', red, skip='du')
    for t in (0, 90, -90):
        b.push(turn_y(t))
        b.quad((-w + 0.1, 0.30, w - 0.05), (w - 0.1, 0.30, w - 0.05), (w - 0.1, h - 0.34, w - 0.05), (-w + 0.1, h - 0.34, w - 0.05), 'pane', WHITE * 2.2)
        for k in range(1, 8):
            y = 0.30 + k * (h - 0.64) / 8
            b.quad((-w + 0.1, y - 0.014, w - 0.03), (w - 0.1, y - 0.014, w - 0.03), (w - 0.1, y + 0.014, w - 0.03), (-w + 0.1, y + 0.014, w - 0.03), 'plain', red)
        for q in (-0.21, 0.21):
            b.quad((q - 0.014, 0.30, w - 0.028), (q + 0.014, 0.30, w - 0.028), (q + 0.014, h - 0.34, w - 0.028), (q - 0.014, h - 0.34, w - 0.028), 'plain', red)
        b.box(-w + 0.1, h - 0.34, w - 0.09, w - 0.1, h, w - 0.005, 'plain', red * 0.9, skip='bdlr')
        b.panel((-w + 0.14, h - 0.26, w + 0.004), (1, 0, 0), (0, 1, 0), 2 * w - 0.28, 0.16, 'sash_lit', part=(0.25, 0.9, 0.8, 1.05))
        b.pop()
    b.box(-w - 0.05, h, -w - 0.05, w + 0.05, h + 0.09, w + 0.05, 'plain', red, skip='d')
    b.lathe((0, h + 0.09, 0), [(0.62, 0.0), (0.56, 0.12), (0.36, 0.22), (0.0, 0.27)], 4, 'plain', red * 0.95, turn=math.pi / 4)
    b.pop()


def wheelie_bin(b, x, z, turn, tint, tipped=False):
    m = move(x, PAVE, z) @ turn_y(turn)
    if tipped:
        m = m @ move(0, 0.29, 0) @ np.array([[1, 0, 0, 0], [0, 0, -1, 0], [0, 1, 0, 0], [0, 0, 0, 1.0]])
    b.push(m)
    k = 1.15
    b.box(-0.24 * k, 0.06, -0.27 * k, 0.24 * k, 0.12, 0.27 * k, 'plain', tint * 0.6)
    p = [(-0.22, 0.08, 0.25), (0.22, 0.08, 0.25), (0.29, 0.98, 0.33), (-0.29, 0.98, 0.33), (0.22, 0.08, -0.25), (-0.22, 0.08, -0.25), (-0.29, 0.98, -0.33), (0.29, 0.98, -0.33)]
    p = [np.array(q) * k for q in p]
    for f in ((0, 1, 2, 3), (4, 5, 6, 7), (1, 4, 7, 2), (5, 0, 3, 6)):
        b.quad(*(p[i] for i in f), 'plain', tint)
    b.box(-0.31 * k, 0.98 * k, -0.36 * k, 0.31 * k, 1.05 * k, 0.37 * k, 'plain', tint * 1.15, taper=(0.03, 0.05))
    for s in (-1, 1):
        b.push(move(s * 0.24 * k, 0.11, -0.28 * k) @ np.array([[0, 1, 0, 0], [-1, 0, 0, 0], [0, 0, 1, 0], [0, 0, 0, 1.0]]))
        b.lathe((0, -0.03, 0), [(0.0, 0), (0.11, 0), (0.11, 0.06), (0.0, 0.06)], 8, 'dark', WHITE * 1.5)
        b.pop()
    b.pop()


def pillar_box(b, x, z):
    """A red letter box, plain: no cipher, no crown."""
    red = paint('#a3201a') * 1.3
    b.lathe((x, PAVE, z), [(0.29, 0.0), (0.29, 0.22), (0.25, 0.26), (0.25, 1.32), (0.30, 1.36), (0.31, 1.46), (0.27, 1.54), (0.12, 1.62), (0.0, 1.64)], 12, 'plain', red)
    b.lathe((x, PAVE - 0.01, z), [(0.30, 0.0), (0.30, 0.20)], 12, 'dark')
    b.push(move(x, PAVE, z) @ turn_y(-90 if x > 0 else 90))
    b.box(-0.13, 1.13, 0.20, 0.13, 1.19, 0.262, 'dark', skip='b')
    b.box(-0.10, 0.78, 0.20, 0.10, 1.02, 0.258, 'plain', WHITE * 0.9, skip='b')
    b.pop()


def bollard(b, x, z, lean=0):
    b.lathe((x, PAVE, z), [(0.10, 0.0), (0.09, 0.10), (0.065, 0.16), (0.055, 0.82), (0.08, 0.86), (0.08, 0.92), (0.05, 0.99), (0.0, 1.02)], 8, 'metal', IRON * 0.8)


def cone(b, x, z, tipped=False):
    m = move(x, 0.02, z)
    if tipped:
        m = m @ move(0, 0.17, 0) @ turn_y(50) @ np.array([[1, 0, 0, 0], [0, 0.17, -0.985, 0], [0, 0.985, 0.17, 0], [0, 0, 0, 1.0]])
    b.push(m)
    o = paint('#c2481d') * 1.2
    b.box(-0.2, 0, -0.2, 0.2, 0.04, 0.2, 'plain', o * 0.7, skip='d')
    b.lathe((0, 0.04, 0), [(0.15, 0.0), (0.115, 0.22)], 9, 'plain', o)
    b.lathe((0, 0.04, 0), [(0.115, 0.22), (0.082, 0.42)], 9, 'plain', WHITE * 1.1)
    b.lathe((0, 0.04, 0), [(0.082, 0.42), (0.035, 0.70), (0.0, 0.70)], 9, 'plain', o)
    b.pop()


def town(b, solid):
    """All of it: the houses and the skyline into b, what stands on the pavement into solid, which throws its own shadow."""
    for z0, z1, s in ((9.0, -2.0, 11), (-16.2, HILL_Z + 0.4, 12)):           # left side: near end first; the pub stands between
        terrace(b, (-FRONT, PAVE, z0), (0, 0, -1), z0 - z1, s, shops=0.6 if z0 > 0 else 0.35, floors=(2, 3) if z0 > 0 else (2, 2, 3))
    for z0, z1, s in ((-4.0, 9.0, 23), (-33.0, -18.8, 25)):                  # right side: far end first; Mossop's between
        terrace(b, (FRONT, PAVE, z0), (0, 0, 1), z1 - z0, s, shops=0.6 if z1 > 0 else 0.35, floors=(2, 3) if z1 > 0 else (2, 2, 3))
    hill_houses(b)
    back_rows(b)
    church(b, -5.5, 13.5, -114.0, 0.72, -14)
    gasholder(b, -34.0, -122.0)
    mill(b, -25.0, -168.0, 39.0)
    mill(b, 86.0, -160.0, 34.0, 1.8)
    tower_block(b, 47, -172, 17, 11, 14, 22, 5)
    tower_block(b, 70, -190, 17, 11, 15, 14, 6)
    moor(b)

    tree(solid, 10.4, 0.6, -38.5, 15.0, 71, lean=-4)                           # where the terrace stops and the hill begins
    tree(solid, 12.2, 0.1, -6.8, 11.0, 72, lean=-7)                            # in the yard beside Mossop's
    tree(b, 6.5, 13.0, -96.0, 13.5, 73, twigs=3)                               # and in the churchyard
    tree(b, -15.5, 13.0, -104.0, 13.0, 74, twigs=3)
    top = pole(solid, -7.3, PAVE, -19.6, 8.6, 4)
    p, d = hill(17)
    far = pole(solid, p[0] - 6.6, p[1], p[2], 8.4, 12)
    for k in (-0.75, -0.45, 0.45, 0.75):
        wire(solid, (-7.3 + k, top, -19.6), (p[0] - 6.6 + k, far, p[2]), 0.55)
        wire(solid, (-7.3 + k, top, -19.6), (-7.9 + k, 8.9, 14.0), 0.6)
    for x, y, z in ((9.1, 6.1, -20.6), (9.1, 6.3, -25.4), (9.1, 6.0, -30.0), (-9.1, 6.2, -27.5), (9.1, 7.6, -13.0)):
        wire(solid, (-7.3, top - 0.1, -19.6), (x, y, z), 0.45, 0.013)
    phone_box(solid, 8.15, -8.3, -24)
    pillar_box(solid, 7.65, -10.2)
    for x, z, t, c, tip in ((-7.9, -15.3, 80, '#3a4038', 0), (-8.05, -16.1, 96, '#3f5a3c', 0), (-7.6, -4.4, 20, '#3a4038', 1), (8.3, -18.0, -80, '#33506a', 0), (8.4, -24.6, -95, '#3a4038', 0)):
        wheelie_bin(solid, x, z, t, paint(c), tip)
    for x, z in ((7.0, -4.6), (7.0, -6.2), (-7.0, -13.4), (-7.0, -22.8)):
        bollard(solid, x, z)
    for x, z, tip in ((-3.7, -10.9, 0), (-5.0, -12.3, 0), (-3.0, -12.0, 1), (4.0, -15.0, 0)):
        cone(solid, x, z, tip)
