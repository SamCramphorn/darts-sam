# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only
"""The street lamp: a council steel column of the 1970s with a sodium lantern on a swept arm.

The game makes the light itself, at the places stage_build.py writes on the lamps ("lanterns": x, y, z, x, y, z, ...).
Frame: Y up from the pavement, the arm reaches 1.85 m along +X over the road.
"""
import math

import numpy as np

from stage_mesh import WHITE, move, paint, turn_x, turn_y, turn_z

STEEL = paint('#666d69')
HOOD = paint('#70746f')
REACH, HEIGHT = 1.85, 7.25     # lantern centre, from the foot


def lantern(b, tilt=0.0):
    """Canopy above, ribbed bowl below; the bowl goes to its own Build because it glows. Returns the bowl's frame."""
    b.push(move(REACH, HEIGHT, 0) @ turn_z(4 + tilt))
    top = [(-0.52, 0.055, 0.035), (-0.44, 0.115, 0.10), (-0.1, 0.165, 0.135), (0.3, 0.17, 0.13), (0.47, 0.13, 0.085), (0.52, 0.06, 0.03)]
    arc = np.linspace(0, math.pi, 6)
    ring = lambda q: [(q[0], q[2] * math.sin(a) + 0.02, -q[1] * math.cos(a)) for a in arc]
    for p, q in zip(top, top[1:]):
        r0, r1 = ring(p), ring(q)
        for j in range(5):
            b.quad(r0[j], r0[j + 1], r1[j + 1], r1[j], 'metal', HOOD, smooth=True)
        b.quad((p[0], 0.02, p[1]), (p[0], -0.02, p[1] * 0.96), (q[0], -0.02, q[1] * 0.96), (q[0], 0.02, q[1]), 'metal', HOOD * 0.8)
        b.quad((q[0], 0.02, -q[1]), (q[0], -0.02, -q[1] * 0.96), (p[0], -0.02, -p[1] * 0.96), (p[0], 0.02, -p[1]), 'metal', HOOD * 0.8)
        b.quad((p[0], -0.02, -p[1] * 0.96), (q[0], -0.02, -q[1] * 0.96), (q[0], -0.02, q[1] * 0.96), (p[0], -0.02, p[1] * 0.96), 'dark')
    for q, near in ((top[0], False), (top[-1], True)):                                   # its two ends
        r = ring(q) + [(q[0], -0.02, q[1]), (q[0], -0.02, -q[1])]
        b.face(r[::-1] if near else r, 'metal', [(0.3 + z, 0.2 + y) for _, y, z in (r[::-1] if near else r)], HOOD * 0.9)
    b.lathe((0.02, 0.15, 0), [(0.035, 0), (0.035, 0.05), (0.0, 0.065)], 6, 'dark')       # the light sensor
    at = b.at[-1].copy()
    b.pop()
    return at


def bowl(g, at):
    """The lit part: a shallow ribbed tray, seen from below and from the side."""
    g.at.append(at)                                       # already the whole way from the street, so not on top of g's own
    t = g.tiles['lamp_bowl']
    ends = [(-0.36, 0.05, 0.02), (-0.28, 0.115, 0.075), (0.30, 0.13, 0.09), (0.42, 0.06, 0.02)]
    arc = np.linspace(0, math.pi, 6)
    ring = lambda q: [(q[0], -0.02 - q[2] * math.sin(a), q[1] * math.cos(a)) for a in arc]
    for p, q in zip(ends, ends[1:]):
        r0, r1 = ring(p), ring(q)
        s0, s1 = (p[0] + 0.36) / 0.78 * t['w'], (q[0] + 0.36) / 0.78 * t['w']
        for j in range(5):
            v0, v1 = j / 5 * t['h'], (j + 1) / 5 * t['h']
            g.face([r0[j], r0[j + 1], r1[j + 1], r1[j]], 'lamp_bowl', [(s0, v0), (s0, v1), (s1, v1), (s1, v0)], WHITE, True)
    g.pop()


def lamp(b, g, turn=0.0, lean=0.0, tilt=0.0, door=0.0):
    """One lamp. turn spins the column (and so its bills) about itself; lean is how far a van has pushed it over. Returns where its light is."""
    b.push(turn_x(lean))
    b.lathe((0, 0, 0), [(0.093, 0.0), (0.093, 1.42), (0.086, 1.50), (0.066, 1.60), (0.064, 2.6)], 10, 'lamp_foot', wrap_tile=True, turn=math.radians(turn))
    b.lathe((0, 0, 0), [(0.17, 0.0), (0.155, 0.045), (0.10, 0.06)], 8, 'stone', paint('#6b6a63'))
    pts = [(0, 2.6, 0), (0, 4.6, 0), (0, 6.35, 0), (0.06, 6.72, 0), (0.24, 7.0, 0), (0.55, 7.16, 0), (REACH - 0.48, 7.22, 0)]
    b.tube(pts, [0.064, 0.058, 0.052, 0.047, 0.043, 0.038, 0.034], 8, 'metal', STEEL)
    b.tube([(0, 6.3, 0), (0, 6.36, 0)], 0.07, 8, 'metal', STEEL * 0.8)
    # the base door, prised open for its cable
    a = math.radians(turn + 180)
    b.push(move(0.095 * math.sin(a), 0.42, 0.095 * math.cos(a)) @ turn_y(turn + 180 + door))
    b.box(-0.005, 0.0, 0.0, 0.15, 0.62, 0.012, 'metal', STEEL * 0.9)
    b.pop()
    # a parking plate on two bands, bent by someone's shoulder
    b.push(move(0, 2.38, 0) @ turn_y(96) @ turn_x(-7))
    b.box(-0.13, -0.17, 0.062, 0.13, 0.17, 0.072, 'metal', paint('#8a7c3c'))
    b.pop()
    at = lantern(b, tilt)
    bowl(g, at)
    b.pop()
    return (at @ np.array([0.03, -0.08, 0.0, 1.0]))[:3].tolist()
