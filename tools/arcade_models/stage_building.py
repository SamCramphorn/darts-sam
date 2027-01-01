# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only
"""The buildings of the high street, put together from parts a real one has.

A front is seen from the middle of the road at a shallow angle, so whatever stands out from the wall is modelled
(shop fascia, bay, sills, gutters, pipes, chimney), and what lies flat is painted. Frame: X along the front from the
left, Y up from the pavement, Z out over it. Every shop name is invented.
"""
import math

import numpy as np

from stage_mesh import WHITE, move, paint, turn_y, turn_z

STONE = paint('#8b867a')
LEAD = paint('#5a5e62')
IRON = paint('#3b3f40')
CREAM = paint('#85806f')


# ---------- parts ----------
def window(b, x, y, w, h, kind, chart, reveal=0.13, tint=WHITE, sill=True, head='stone', origin=(0, 0, 0), along=(1, 0, 0), out=(0, 0, 1), flip=False):
    """What fills a hole in a wall: the brick reveals, the window set back in it, a sill that throws water off, a lintel."""
    o, a, n, u = (np.asarray(v, float) for v in (origin, along, out, (0, 1, 0)))
    p = lambda s, t, z: o + a * s + u * t + n * z
    for q0, q1 in (((x, y), (x, y + h)), ((x + w, y + h), (x + w, y)), ((x, y + h), (x + w, y + h)), ((x + w, y), (x, y))):
        b.quad(p(*q0, 0), p(*q0, -reveal), p(*q1, -reveal), p(*q1, 0), 'brick' if q0[0] == q1[0] else 'stone', WHITE * 0.8)
    b.panel(p(x, y, -reveal), a, u, w, h, 'sash_' + kind, tint, chart=chart, at=(x, y), flip=flip)
    if sill:
        b.strip([(0.0, -0.13), (0.09, -0.13), (0.10, -0.02), (-reveal, 0.03)], p(x - 0.09, y, 0), p(x + w + 0.09, y, 0), n, 'stone', STONE)
        b.charts[chart]['drips'].append((x - 0.09, x + w + 0.09, y - 0.13, 0.75, 1.1))
    if head == 'stone':
        b.strip([(0.0, 0.0), (0.035, 0.0), (0.035, 0.24), (0.0, 0.27)], p(x - 0.16, y + h, 0), p(x + w + 0.16, y + h, 0), n, 'stone', STONE)
        c = x + w / 2
        b.quad(p(c - 0.09, y + h - 0.02, 0.075), p(c + 0.09, y + h - 0.02, 0.075), p(c + 0.13, y + h + 0.32, 0.075), p(c - 0.13, y + h + 0.32, 0.075), 'stone', STONE)
        for s in (-1, 1):
            q = [p(c + s * 0.09, y + h - 0.02, 0.0), p(c + s * 0.09, y + h - 0.02, 0.075), p(c + s * 0.13, y + h + 0.32, 0.075), p(c + s * 0.13, y + h + 0.32, 0.0)]
            b.quad(*(q if s < 0 else q[::-1]), 'stone', STONE * 0.9)
    return (x, y, x + w, y + h)


def bay(b, x, y, w, h, deep, kinds, tint):
    """A canted bay hung on the front: three windows, panels under them, a moulded head and a little lead roof."""
    cant = (w - 1.45) / 2
    plan = [(x, 0.0), (x + cant, deep), (x + w - cant, deep), (x + w, 0.0)]
    apron, win = 0.62, h - 0.62 - 0.34
    for i, ((x0, z0), (x1, z1)) in enumerate(zip(plan, plan[1:])):
        along = np.array([x1 - x0, 0, z1 - z0])
        wide = np.linalg.norm(along)
        along /= wide
        out = np.cross(along, (0, 1, 0))
        o = np.array([x0, y, z0])
        up = np.array([0, 1.0, 0])
        b.quad(o, o + along * wide, o + along * wide + up * apron, o + up * apron, 'paintwood', tint)
        q = o + out * 0.02 + along * 0.13 + up * 0.13
        b.quad(q, q + along * (wide - 0.26), q + along * (wide - 0.26) + up * (apron - 0.26), q + up * (apron - 0.26), 'paintwood', tint * 0.82)
        b.strip([(0.0, -0.05), (0.06, -0.05), (0.06, 0.0), (-0.05, 0.02)], o + up * apron, o + along * wide + up * apron, out, 'stone', STONE)
        t = b.tiles['sash_' + kinds[i]]
        keep = min(t['w'], wide / win * t['h'] * 1.12)
        b.panel(o + up * apron - out * 0.05, along, up, wide, win, 'sash_' + kinds[i], part=((t['w'] - keep) / 2, 0, (t['w'] + keep) / 2, t['h']))
        b.quad(o + up * (apron + win), o + along * wide + up * (apron + win), o + along * wide + up * h, o + up * h, 'paintwood', tint)
        for e in (o, o + along * wide):  # corner posts
            b.tube([e + up * apron, e + up * (apron + win)], 0.055, 5, 'paintwood', tint)
        b.strip([(0.0, 0.0), (0.10, 0.04), (0.17, 0.13), (0.17, 0.17), (0.0, 0.22)], o + up * h, o + along * wide + up * h, out, 'stone', STONE, caps=False)
    # roof and underside drawn in to the wall
    top, low = y + h + 0.2, y
    grow = [(x - 0.12, 0.0), (x + cant - 0.05, deep + 0.15), (x + w - cant + 0.05, deep + 0.15), (x + w + 0.12, 0.0)]
    peak = [(x + 0.45, 0.0), (x + cant + 0.2, 0.0), (x + w - cant - 0.2, 0.0), (x + w - 0.45, 0.0)]
    for i in range(3):
        (a, az), (c, cz) = grow[i], grow[i + 1]
        (p, pz), (q, qz) = peak[i], peak[i + 1]
        b.quad((a, top, az), (c, top, cz), (q, top + 0.5, qz), (p, top + 0.5, pz), 'metal', LEAD)
        (a, az), (c, cz) = plan[i], plan[i + 1]
        b.quad((p, low - 0.45, 0.0), (q, low - 0.45, 0.0), (c, low, cz), (a, low, az), 'paintwood', tint * 0.7)


def gutter(b, x0, x1, y, z, tint=IRON):
    r = 0.075
    b.strip([(r * math.cos(a), -r * math.sin(a)) for a in np.linspace(math.pi, 0, 6)], (x0, y, z), (x1, y, z), (0, 0, 1), 'metal', tint, smooth=True)
    b.strip([(r - 0.012, 0.0), (-r + 0.012, 0.0)], (x0, y - 0.03, z), (x1, y - 0.03, z), (0, 0, 1), 'dark', caps=False)


def downpipe(b, x, top, foot, z=0.09, out=0.36, tint=IRON, shoe=True):
    """A pipe from the gutter: swan neck under the eaves, collars at the joints, a shoe at the foot."""
    pts = [(x, top, out), (x, top - 0.12, out), (x, top - 0.42, z), (x, foot, z)]
    if shoe:
        pts += [(x, foot - 0.1, z + 0.12)]
    b.tube(pts, 0.05, 6, 'metal', tint)
    for y in np.arange(foot + 0.6, top - 0.6, 1.83):
        b.tube([(x, y, z), (x, y + 0.11, z)], 0.066, 6, 'metal', tint)


def chimney(b, x, z, y0, y1, wide, deep, pots, lean=0.0):
    b.push(move(x, y0, z) @ turn_z(lean))
    h = y1 - y0
    b.box(-wide / 2, 0, -deep / 2, wide / 2, h - 0.35, deep / 2, 'brick', WHITE * 0.85, skip='ud')
    for k, g in enumerate((0.04, 0.09, 0.05)):
        b.box(-wide / 2 - g, h - 0.35 + k * 0.1, -deep / 2 - g, wide / 2 + g, h - 0.25 + k * 0.1, deep / 2 + g, 'brick', WHITE * 0.75, skip='' if k == 2 else 'u')
    for k in range(pots):
        q = (k + 0.5) / pots * deep - deep / 2
        tall = b.rng.uniform(0.42, 0.72)
        b.lathe((b.rng.uniform(-0.04, 0.04), h - 0.06, q), [(0.15, 0.0), (0.125, tall * 0.8), (0.155, tall * 0.86), (0.145, tall), (0.10, tall), (0.10, tall - 0.12)], 7, 'pot', WHITE * b.rng.uniform(0.6, 1.0))
    b.pop()


def aerial(b, x, y, z, tall, turn, rods=7, tint=paint('#6c7072')):
    """A television aerial. The rods are thicker than life so they hold their line at 25 m."""
    b.push(move(x, y, z) @ turn_y(turn) @ turn_z(b.rng.uniform(-7, 7)))
    b.tube([(0, 0, 0), (0, tall, 0)], 0.026, 4, 'metal', tint)
    b.tube([(-0.55, tall - 0.12, 0), (0.75, tall - 0.12, 0)], 0.018, 4, 'metal', tint)
    for k in range(rods):
        s, q = -0.5 + k * 1.2 / (rods - 1), 0.30 - 0.015 * k
        if k == 4:
            continue  # one lost to the wind
        b.tube([(s, tall - 0.12, -q), (s, tall - 0.12, q)], 0.014, 3, 'metal', tint)
    b.tube([(-0.55, tall - 0.4, -0.22), (-0.55, tall + 0.16, -0.22)], 0.016, 3, 'metal', tint)
    b.tube([(-0.55, tall - 0.4, 0.22), (-0.55, tall + 0.16, 0.22)], 0.016, 3, 'metal', tint)
    b.pop()


def dish(b, x, y, z, turn, tint=paint('#77756c')):
    b.push(move(x, y, z) @ turn_y(turn))
    b.tube([(0, 0, 0), (0, 0, 0.2), (0, 0.1, 0.26)], 0.02, 4, 'metal', IRON)
    b.push(move(0, 0.1, 0.28) @ np.array([[1, 0, 0, 0], [0, 0.35, -0.94, 0], [0, 0.94, 0.35, 0], [0, 0, 0, 1.0]]))
    rim = [(0.31 * math.cos(a), 0.0, 0.27 * math.sin(a)) for a in np.linspace(0, 2 * math.pi, 11)[:-1]]
    for p, q in zip(rim, rim[1:] + rim[:1]):
        b.face([(0, -0.07, 0), q, p], 'metal', [(0.3, 0.25), (0.45, 0.3), (0.45, 0.2)], tint, True, two_sided=True)
    b.tube([(0, -0.05, -0.24), (0, 0.24, -0.02)], 0.012, 3, 'metal', IRON)
    b.pop()
    b.pop()


def swan_lamp(b, x, y, z):
    """The curled lamps over a shop's name board, dead now."""
    pts = [(x, y, z), (x, y + 0.24, z + 0.08), (x, y + 0.33, z + 0.26), (x, y + 0.26, z + 0.44), (x, y + 0.16, z + 0.48)]
    b.tube(pts, 0.017, 4, 'metal', IRON)
    b.lathe((x, y + 0.02, z + 0.5), [(0.0, 0.05), (0.105, 0.012), (0.125, 0.0), (0.09, 0.09), (0.03, 0.16)], 7, 'metal', IRON)


def key_sign(b, x, y, z):
    """The locksmith's trade sign: a sheet-iron key as long as an arm, hung square to the front."""
    rust = paint('#7a6a45')
    b.tube([(x, y + 0.92, z), (x, y + 0.92, z + 1.28)], 0.022, 4, 'metal', IRON)
    b.tube([(x, y + 0.42, z), (x, y + 0.92, z + 0.75)], 0.014, 3, 'metal', IRON)
    b.push(move(x, y + 0.5, z + 0.2) @ turn_y(-90) @ turn_z(-6))
    for s in (0.24, 0.92):
        b.tube([(s, 0.1, 0), (s, 0.44, 0)], 0.008, 3, 'metal', IRON)
    d = 0.028
    ring, hole = [(0.17 + 0.20 * math.cos(a), 0.20 * math.sin(a)) for a in np.linspace(0, 2 * math.pi, 13)[:-1]], []
    hole = [(0.17 + 0.115 * math.cos(a), 0.115 * math.sin(a)) for a in np.linspace(0, 2 * math.pi, 13)[:-1]]
    for (p, q, i, j) in zip(ring, ring[1:] + ring[:1], hole, hole[1:] + hole[:1]):
        b.quad((*p, d), (*q, d), (*j, d), (*i, d), 'metal', rust)
        b.quad((*q, -d), (*p, -d), (*i, -d), (*j, -d), 'metal', rust)
        b.quad((*q, d), (*p, d), (*p, -d), (*q, -d), 'metal', rust * 0.7)
        b.quad((*i, d), (*j, d), (*j, -d), (*i, -d), 'metal', rust * 0.7)
    b.box(0.36, -0.045, -d, 1.12, 0.045, d, 'metal', rust)
    b.box(0.86, -0.25, -d, 0.95, -0.045, d, 'metal', rust)
    b.box(1.02, -0.21, -d, 1.12, -0.045, d, 'metal', rust)
    b.pop()


# ---------- Mossop's Hardware ----------
def mossop(b):
    """7.2 m of Victorian brick, a hardware shop with a flat over it. The gable at X = 7.2 faces the player across an alley."""
    W, D, EAVES, RIDGE, RUN = 7.2, 8.6, 9.6, 11.75, 4.3    # low enough for the chimneys to stay in the picture
    green = paint('#3f5748')
    front = b.chart(W, EAVES, 22, drips=[(0.0, W, 3.98, 0.35, 0.5), (0.0, W, 7.22, 0.4, 0.8), (0.05, 0.25, 6.0, 1.0, 3.2)])
    # ----- shop: x 1.3 to 7.2; the flat's own door is left of it -----
    L, R = 1.62, 6.88                     # between the pilasters
    lob0, lob1, d0, d1, back = 3.55, 5.0, 3.80, 4.75, -1.15   # the way in, narrowing to the door
    sill, trans, head = 0.52, 2.62, 3.06
    holes = [(0.22, 0.0, 1.12, 2.65), (1.3, 0.0, W, 3.9)]
    # upper windows first: their holes are cut in the same wall
    ups = [(0.62, 4.95, 1.05, 1.85, 'boarded'), (1.05, 7.62, 0.95, 1.45, 'broken'), (3.2, 7.62, 0.95, 1.45, 'dark'), (5.35, 7.62, 0.95, 1.45, 'net')]
    holes += [(x, y, x + w, y + h) for x, y, w, h, _ in ups]
    b.wall((0, 0, 0), (1, 0, 0), (0, 1, 0), W, EAVES, holes, 'brick', chart=front, at=(0, 0))
    for x, y, w, h, kind in ups:
        window(b, x, y, w, h, kind, front)

    # the flat's door, a step, a stone surround
    b.panel((0.22, 0.0, -0.16), (1, 0, 0), (0, 1, 0), 0.9, 2.65, 'door', chart=front, at=(0.22, 0.0))
    for x, s in ((0.22, 1), (1.12, -1)):
        q = [(x, 0, 0), (x, 0, -0.16), (x, 2.65, -0.16), (x, 2.65, 0)]
        b.quad(*(q if s > 0 else q[::-1]), 'stone', STONE * 0.8)
        b.box(x - (0.17 if s > 0 else 0), 0, 0, x + (0 if s > 0 else 0.17), 2.78, 0.05, 'stone', STONE, skip='bd')
    b.strip([(0.0, 0.0), (0.05, 0.0), (0.05, 0.16), (0.17, 0.22), (0.17, 0.27), (0.0, 0.33)], (0.02, 2.65, 0), (1.32, 2.65, 0), (0, 0, 1), 'stone', STONE)
    b.box(0.14, -0.13, 0.0, 1.2, 0.04, 0.32, 'stone', STONE * 0.8, skip='bd')

    # stall risers, glass, transom lights
    for x0, x1 in ((L, lob0), (lob1, R)):
        b.panel((x0, 0.0, 0.03), (1, 0, 0), (0, 1, 0), x1 - x0, 0.45, 'tiles', part=(0, 0, x1 - x0, 0.45) if x1 - x0 <= 1.8 else (0, 0, 1.8, 0.45), chart=front, at=(x0, 0))
        b.strip([(0.0, 0.0), (0.09, 0.0), (0.09, 0.05), (-0.03, 0.08)], (x0, 0.45, 0.03), (x1, 0.45, 0.03), (0, 0, 1), 'paintwood', green, caps=False)
    b.panel((L, sill, -0.02), (1, 0, 0), (0, 1, 0), lob0 - L, trans - sill, 'shop_window', chart=front, at=(L, sill))
    b.panel((lob1, sill, -0.05), (1, 0, 0), (0, 1, 0), R - lob1, trans - sill, 'dark', chart=front, at=(lob1, sill))
    # the splayed way in
    for x0, z0, x1, z1 in ((lob0, 0.0, d0, back), (d1, back, lob1, 0.0)):
        a = np.array([x1 - x0, 0, z1 - z0])
        n = np.linalg.norm(a)
        b.panel((x0, 0.0, z0), a / n, (0, 1, 0), n, sill, 'tiles', part=(0, 0, 1.2, 0.45), tint=WHITE * 0.7)
        b.panel((x0, sill, z0), a / n, (0, 1, 0), n, trans - sill, 'shop_window', part=(1.0, 0.1, 2.1, 1.9), tint=WHITE * 0.7)
        b.quad((x0, trans, z0), (x1, trans, z1), (x1, head, z1), (x0, head, z0), 'paintwood', green * 0.6)
    b.panel((d0, 0.0, back), (1, 0, 0), (0, 1, 0), d1 - d0, head, 'dark')
    b.push(move(d0 + 0.02, 0.03, back + 0.02) @ turn_y(-52))   # the shop door, kicked in and hanging
    b.box(0.0, 0.0, -0.04, 0.88, 2.1, 0.0, 'paintwood', green * 0.8)
    b.panel((0.12, 0.95, 0.006), (1, 0, 0), (0, 1, 0), 0.64, 1.0, 'sash_broken', part=(0.1, 0.1, 0.95, 0.85))
    b.pop()
    b.quad((lob0, 0.015, 0.0), (lob1, 0.015, 0.0), (d1, 0.015, back), (d0, 0.015, back), 'stone', STONE * 0.55)
    b.quad((d0, head, back), (d1, head, back), (lob1, head, 0.0), (lob0, head, 0.0), 'paintwood', green * 0.4)
    # frame posts and rails
    for x, z in ((L + 0.03, 0.02), (lob0, 0.02), (lob1, 0.02), (R - 0.03, 0.02), (2.6, 0.0)):
        b.box(x - 0.04, sill, z - 0.05, x + 0.04, head, z + 0.05, 'paintwood', green, skip='udb')
    for x0, x1 in ((L, lob0), (lob0, lob1), (lob1, R)):
        b.box(x0, trans - 0.05, -0.04, x1, trans + 0.05, 0.07, 'paintwood', green, skip='lrb')
        b.panel((x0, trans + 0.05, 0.0), (1, 0, 0), (0, 1, 0), x1 - x0, head - trans - 0.05, 'sash_dark', part=(0.1, 0.95, 0.95, 1.7), chart=front, at=(x0, trans + 0.05))
        for k in range(1, 4):
            x = x0 + (x1 - x0) * k / 4
            b.quad((x - 0.02, trans, 0.03), (x + 0.02, trans, 0.03), (x + 0.02, head, 0.03), (x - 0.02, head, 0.03), 'paintwood', green)
    # the shutter on the near window: levered up at one corner and jammed
    b.panel((lob1 + 0.06, 0.34, 0.12), (1, 0.035, 0), (0, 1, 0), R - lob1 - 0.12, head - 0.62, 'shutter', part=(0.0, 0.0, 2.35, 2.45), chart=front, at=(lob1 + 0.06, 0.34))
    b.box(lob1, head - 0.30, 0.0, R, head + 0.02, 0.27, 'metal', paint('#6b6f70'), skip='b')
    for x in (lob1 + 0.03, R - 0.03):
        b.box(x - 0.035, 0.0, 0.07, x + 0.035, head - 0.3, 0.15, 'metal', paint('#5b5f60'), skip='udb')
    # pilasters with their brackets, name board, cornice
    for x in (1.3, R):
        b.box(x, 0.0, 0.0, x + 0.32, 0.34, 0.20, 'paintwood', green * 0.8, skip='bd')
        b.box(x, 0.34, 0.0, x + 0.32, 3.02, 0.15, 'paintwood', green, skip='bud')
        b.box(x + 0.075, 0.62, 0.15, x + 0.245, 2.8, 0.165, 'paintwood', green * 1.25, skip='bud')
        b.strip([(0.0, 0.0), (0.19, 0.03), (0.22, 0.22), (0.30, 0.42), (0.34, 0.72), (0.42, 0.80), (0.42, 0.90), (0.0, 0.94)], (x, 3.02, 0), (x + 0.32, 3.02, 0), (0, 0, 1), 'paintwood', green)
    b.face([(L, 3.08, 0.16), (R, 3.08, 0.16), (R, 3.74, 0.27), (L, 3.74, 0.27)], 'fascia_mossop', [(0, 0), (5.6, 0), (5.6, 0.66), (0, 0.66)],
           chart=front, uv=[(L, 3.08), (R, 3.08), (R, 3.74), (L, 3.74)])
    b.quad((L, 3.06, 0.0), (R, 3.06, 0.0), (R, 3.08, 0.16), (L, 3.08, 0.16), 'paintwood', green * 0.5)
    b.strip([(0.27, 0.0), (0.33, 0.03), (0.36, 0.10), (0.46, 0.14), (0.46, 0.20), (0.0, 0.34)], (L, 3.74, 0), (R, 3.74, 0), (0, 0, 1), 'stone', STONE * 0.9)
    for x in (2.35, 3.75, 6.15):
        swan_lamp(b, x, 3.98, 0.2)

    # ----- first floor -----
    bay(b, 3.15, 4.42, 2.75, 2.45, 0.78, ('lit', 'lit', 'lit'), CREAM)
    key_sign(b, 6.62, 4.35, 0.0)
    b.box(2.28, 6.05, 0.0, 2.58, 6.42, 0.12, 'metal', paint('#8a7a3e'), skip='b')     # a burglar alarm that no longer rings
    dish(b, 2.4, 5.2, 0.0, 35)
    b.strip([(0.0, 0.0), (0.07, 0.03), (0.09, 0.12), (0.0, 0.17)], (0, 7.18, 0), (W, 7.18, 0), (0, 0, 1), 'stone', STONE)
    # ----- under the eaves: brick corbels, gutter, a downpipe that has lost its lower half -----
    b.strip([(0.0, 0.0), (0.06, 0.0), (0.06, 0.15), (0.12, 0.15), (0.12, 0.30), (0.17, 0.30), (0.17, 0.42)], (0, EAVES - 0.42, 0), (W, EAVES - 0.42, 0), (0, 0, 1), 'brick', WHITE * 0.9)
    for k in range(22):
        x = 0.1 + k * (W - 0.2) / 22
        b.box(x, EAVES - 0.42, 0.055, x + 0.16, EAVES - 0.28, 0.125, 'brick', WHITE * 0.85, skip='bu')
    b.quad((0, EAVES, 0), (W, EAVES, 0), (W, EAVES + 0.17, 0), (0, EAVES + 0.17, 0), 'brick', WHITE * 0.45)       # up to the slates, or the sky shows under them
    gutter(b, -0.05, W + 0.05, EAVES + 0.05, 0.30)
    downpipe(b, 0.14, EAVES, 6.05, shoe=False, out=0.30)
    downpipe(b, 0.14, 2.9, 0.12)

    # ----- roof, and the gable with its coping -----
    slope = math.hypot(RUN, RIDGE - EAVES)
    roof = b.chart(W, slope, 14)
    rise = np.array([0, (RIDGE - EAVES) / slope, -RUN / slope])
    b.wall((0, EAVES + 0.03, 0.30), (1, 0, 0), rise, W, slope + 0.3, tile='slate', chart=roof)
    b.wall((W, EAVES + 0.03, -2 * RUN - 0.1), (-1, 0, 0), rise * (1, 1, -1), W, slope + 0.1, tile='slate', tint=WHITE * 0.8)
    gable = b.chart(D, RIDGE + 0.4, 22, drips=[(0.0, 0.5, EAVES - 0.1, 0.8, 2.6), (3.2, 5.4, RIDGE - 1.0, 0.5, 2.2), (6.2, 6.5, 6.6, 0.9, 4.0)])
    line = [(0, 0), (D, 0), (D, EAVES + 0.35), (RUN, RIDGE + 0.4), (0, EAVES + 0.35)]
    ax, ay = 4 * 0.3375, 70 * 0.075                          # keeps the painted courses in step with the wall's
    aw, ah = 14 * 0.3375, 36 * 0.075
    wx, wy = 6.65, 4.6
    b.wall((W, 0, 0), (0, 0, -1), (0, 1, 0), D, RIDGE + 0.4, [(ax, ay, ax + aw, ay + ah), (wx, wy, wx + 0.95, wy + 1.6)], 'brick', chart=gable, outline=line)
    b.panel((W, ay, -ax), (0, 0, -1), (0, 1, 0), aw, ah, 'advert', chart=gable, at=(ax, ay))
    window(b, wx, wy, 0.95, 1.6, 'boarded', gable, origin=(W, 0, 0), along=(0, 0, -1), out=(1, 0, 0), head='none')
    b.wall((0, 0, -D), (0, 0, 1), (0, 1, 0), D, RIDGE + 0.4, tile='brick', tint=WHITE * 0.9, outline=[(0, EAVES - 3), (D, EAVES - 3), (D, EAVES + 0.35), (D - RUN, RIDGE + 0.4), (0, EAVES + 0.35)])
    for x, s in ((W, 1), (0.0, -1)):                          # coping stones up both slopes of each gable
        for (u0, v0), (u1, v1) in (((-0.12, EAVES + 0.28), (RUN, RIDGE + 0.4)), ((RUN, RIDGE + 0.4), (D + 0.1, EAVES + 0.28))):
            p, q = np.array([x, v0, -u0]), np.array([x, v1, -u1])
            up = np.array([0, abs(u1 - u0), (v1 - v0)]) / math.hypot(u1 - u0, v1 - v0)
            prof = [(0.0, -0.05), (0.06, -0.05), (0.06, 0.06), (-0.24, 0.10), (-0.24, -0.25)]
            if s > 0:
                b.strip(prof, p, q, (1, 0, 0), 'stone', STONE, up=up)
            else:
                b.strip(prof, q, p, (-1, 0, 0), 'stone', STONE, up=up)
    # vent pipe, a run of cable and a bricked patch on the gable
    b.tube([(W + 0.09, 0.0, -6.3), (W + 0.09, RIDGE - 0.35, -6.3)], 0.06, 6, 'metal', IRON)
    b.tube([(W + 0.03, 8.95, -0.2), (W + 0.03, 8.6, -1.6), (W + 0.03, 8.75, -3.2), (W + 0.05, 8.45, -6.2)], 0.018, 3, 'dark')
    chimney(b, W - 0.42, -RUN, RIDGE - 0.6, RIDGE + 0.95, 0.72, 1.7, 4)
    chimney(b, 0.4, -RUN, RIDGE - 0.6, RIDGE + 0.75, 0.66, 1.2, 3, lean=1.5)
    aerial(b, W - 0.42, RIDGE + 0.2, -RUN + 1.0, 2.0, 24)
    aerial(b, 0.4, RIDGE + 0.2, -RUN + 0.75, 1.7, 60, rods=6)
    return W, D
