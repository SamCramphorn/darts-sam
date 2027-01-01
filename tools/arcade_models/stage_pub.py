# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only
"""The Oche Arms, the corner pub on the left of the street: an invented house, named for the line darts players throw from.

Built from the same parts as the shop opposite (stage_building.py) and seen the same way: a front at a shallow angle, a
gable that faces the player, and a hanging sign square to both. Frame: X along the front from the near corner, Y up, Z out.
"""
import math

import numpy as np

from stage_building import IRON, LEAD, STONE, aerial, chimney, downpipe, gutter, swan_lamp, window
from stage_mesh import WHITE, paint

SOOT = WHITE * 0.82


def pub(b):
    """7.4 m of sooty brick, two floors and a slate roof. The gable at X = 0 faces the player."""
    W, D, EAVES, RIDGE, RUN = 7.4, 8.6, 8.1, 10.3, 4.3
    ox, gilt = paint('#5a2a24'), paint('#8a7a4e')
    front = b.chart(W, EAVES, 18, drips=[(0.0, W, 4.2, 0.35, 0.5), (W - 0.25, W - 0.05, 6.0, 0.9, 3.0)])   # 18 pixels a metre (the shop has 22): the finest at which both buildings fit the 512 picture
    top, d0, d1 = 3.30, 3.10, 4.30                                      # the pub front's height, and the doorway
    ups = [(0.95, 4.95, 1.05, 1.75, 'net'), (3.18, 4.95, 1.05, 1.75, 'lit'), (5.40, 4.95, 1.05, 1.75, 'broken')]
    b.wall((0, 0, 0), (1, 0, 0), (0, 1, 0), W, EAVES, [(0.3, 0.0, W - 0.3, top)] + [(x, y, x + w, y + h) for x, y, w, h, _ in ups], 'brick', SOOT, chart=front, at=(0, 0))
    for x, y, w, h, kind in ups:
        window(b, x, y, w, h, kind, front)

    # ----- ground floor: glazed tiles to the sills, two pairs of windows, the door set back between them -----
    for x0, x1, kinds in ((0.62, d0 - 0.18, ('boarded', 'dark')), (d1 + 0.18, W - 0.62, ('broken', 'boarded'))):
        for y in (0.0, 0.45):
            b.panel((x0, y, 0.02), (1, 0, 0), (0, 1, 0), x1 - x0, 0.45, 'tiles', part=(0, 0, 1.8, 0.45), tint=paint('#b59a8a'), chart=front, at=(x0, y))
        b.strip([(0.0, 0.0), (0.10, 0.0), (0.10, 0.05), (-0.03, 0.09)], (x0, 0.90, 0.02), (x1, 0.90, 0.02), (0, 0, 1), 'paintwood', ox)
        half = (x1 - x0) / 2
        for k, kind in enumerate(kinds):
            b.panel((x0 + k * half, 0.98, -0.04), (1, 0, 0), (0, 1, 0), half, 1.72, 'sash_' + kind, chart=front, at=(x0 + k * half, 0.98))
        for x in (x0 + 0.03, x0 + half, x1 - 0.03):
            b.box(x - 0.05, 0.95, -0.05, x + 0.05, top, 0.06, 'paintwood', ox, skip='udb')
        b.box(x0, 2.70, -0.05, x1, 2.80, 0.07, 'paintwood', ox, skip='lrb')
        b.quad((x0, 2.80, 0.0), (x1, 2.80, 0.0), (x1, top, 0.0), (x0, top, 0.0), 'paintwood', ox * 0.8)
    back = -0.75
    b.panel((d0 + 0.13, 0.12, back), (1, 0, 0), (0, 1, 0), d1 - d0 - 0.26, 2.65, 'door')
    b.quad((d0, 0.12, 0.0), (d0, 0.12, back), (d0, top, back), (d0, top, 0.0), 'paintwood', ox * 0.55)
    b.quad((d1, 0.12, back), (d1, 0.12, 0.0), (d1, top, 0.0), (d1, top, back), 'paintwood', ox * 0.55)
    b.quad((d0, 2.77, back), (d1, 2.77, back), (d1, top, back), (d0, top, back), 'paintwood', ox * 0.4)
    b.quad((d0, top, back), (d1, top, back), (d1, top, 0.0), (d0, top, 0.0), 'paintwood', ox * 0.35)
    b.box(d0 - 0.1, -0.02, back, d1 + 0.1, 0.12, 0.28, 'stone', STONE * 0.7, skip='bd')
    for x in (0.30, d0 - 0.18, d1 - 0.0, W - 0.62):                     # pilasters
        w = 0.32 if x in (0.30, W - 0.62) else 0.18
        b.box(x, 0.0, 0.0, x + w, 0.34, 0.17, 'paintwood', ox * 0.8, skip='bd')
        b.box(x, 0.34, 0.0, x + w, top, 0.12, 'paintwood', ox, skip='bud')
        b.box(x - 0.03, top - 0.22, 0.0, x + w + 0.03, top - 0.06, 0.18, 'paintwood', gilt, skip='b')
    L, R = 0.90, 6.50
    b.box(0.25, top, 0.0, W - 0.25, top + 0.74, 0.14, 'paintwood', ox * 0.9, skip='bd')
    b.face([(L, top + 0.04, 0.17), (R, top + 0.04, 0.17), (R, top + 0.70, 0.24), (L, top + 0.70, 0.24)], 'fascia_oche', [(0, 0), (5.6, 0), (5.6, 0.66), (0, 0.66)],
           chart=front, uv=[(L, top), (R, top), (R, top + 0.7), (L, top + 0.7)])
    b.strip([(0.14, 0.0), (0.28, 0.03), (0.32, 0.10), (0.42, 0.14), (0.42, 0.20), (0.0, 0.34)], (0.2, top + 0.72, 0), (W - 0.2, top + 0.72, 0), (0, 0, 1), 'stone', STONE * 0.9)
    for x in (1.9, 3.7, 5.5):
        swan_lamp(b, x, 4.30, 0.2)

    # ----- the hanging sign, square to the front so it faces up and down the street -----
    x, y, z0, wide, tall = 0.80, 4.95, 0.42, 1.10, 1.35
    b.box(x - 0.035, y - 0.06, z0 - 0.06, x + 0.035, y + tall + 0.06, z0 + wide + 0.06, 'paintwood', ox * 0.8)
    b.panel((x - 0.045, y, z0), (0, 0, 1), (0, 1, 0), wide, tall, 'sign_oche')
    b.panel((x + 0.045, y, z0 + wide), (0, 0, -1), (0, 1, 0), wide, tall, 'sign_oche')
    b.tube([(x, y + tall + 0.22, 0.0), (x, y + tall + 0.22, z0 + wide + 0.12)], 0.030, 5, 'metal', IRON)
    b.tube([(x, y + tall + 0.95, 0.0), (x, y + tall + 0.22, z0 + wide * 0.75)], 0.018, 4, 'metal', IRON)
    for z in (z0 + 0.12, z0 + wide - 0.12):
        b.tube([(x, y + tall + 0.05, z), (x, y + tall + 0.22, z)], 0.014, 3, 'metal', IRON)

    # ----- eaves, roof, gables -----
    b.strip([(0.0, 0.0), (0.07, 0.03), (0.09, 0.12), (0.0, 0.17)], (0, 7.15, 0), (W, 7.15, 0), (0, 0, 1), 'stone', STONE)
    b.strip([(0.0, 0.0), (0.06, 0.0), (0.06, 0.15), (0.12, 0.15), (0.12, 0.30), (0.17, 0.30), (0.17, 0.42)], (0, EAVES - 0.42, 0), (W, EAVES - 0.42, 0), (0, 0, 1), 'brick', SOOT)
    b.quad((0, EAVES, 0), (W, EAVES, 0), (W, EAVES + 0.17, 0), (0, EAVES + 0.17, 0), 'brick', SOOT * 0.5)        # up to the slates, or the sky shows under them
    gutter(b, -0.05, W + 0.05, EAVES + 0.05, 0.30)
    downpipe(b, W - 0.14, EAVES, 0.12, out=0.30)
    slope = math.hypot(RUN, RIDGE - EAVES)
    rise = np.array([0, (RIDGE - EAVES) / slope, -RUN / slope])
    b.wall((0, EAVES + 0.03, 0.30), (1, 0, 0), rise, W, slope + 0.3, tile='slate', chart=b.chart(W, slope, 14), tint=WHITE * 0.9)
    b.wall((W, EAVES + 0.03, -2 * RUN - 0.1), (-1, 0, 0), rise * (1, 1, -1), W, slope + 0.1, tile='slate', tint=WHITE * 0.8)
    gable = b.chart(D, RIDGE + 0.4, 18, drips=[(D - 0.5, D, EAVES - 0.1, 0.8, 2.6), (3.2, 5.4, RIDGE - 1.0, 0.5, 2.2)])
    ax, ay, aw, ah = 11 * 0.3375, 56 * 0.075, 14 * 0.3375, 36 * 0.075     # keeps the painted courses in step with the wall's
    wx, wy = 1.55, 4.55
    b.wall((0, 0, -D), (0, 0, 1), (0, 1, 0), D, RIDGE + 0.4, [(ax, ay, ax + aw, ay + ah), (wx, wy, wx + 0.95, wy + 1.6)], 'brick', SOOT, chart=gable,
           outline=[(0, 0), (D, 0), (D, EAVES + 0.35), (D - RUN, RIDGE + 0.4), (0, EAVES + 0.35)])
    b.panel((0, ay, ax - D), (0, 0, 1), (0, 1, 0), aw, ah, 'advert_oche', SOOT, chart=gable, at=(ax, ay))
    window(b, wx, wy, 0.95, 1.6, 'boarded', gable, origin=(0, 0, -D), along=(0, 0, 1), out=(-1, 0, 0), head='none')
    b.panel((-0.012, 1.35, -2.3), (0, 0, 1), (0, 1, 0), 0.9, 0.62, 'posters')
    b.wall((W, 0, 0), (0, 0, -1), (0, 1, 0), D, RIDGE + 0.4, tile='brick', tint=SOOT, outline=[(0, EAVES - 3), (D, EAVES - 3), (D, EAVES + 0.35), (RUN, RIDGE + 0.4), (0, EAVES + 0.35)])
    for x, s in ((W, 1), (0.0, -1)):                                    # coping stones up both slopes of each gable
        for (u0, v0), (u1, v1) in (((-0.12, EAVES + 0.28), (RUN, RIDGE + 0.4)), ((RUN, RIDGE + 0.4), (D + 0.1, EAVES + 0.28))):
            p, q = np.array([x, v0, -u0]), np.array([x, v1, -u1])
            up = np.array([0, abs(u1 - u0), (v1 - v0)]) / math.hypot(u1 - u0, v1 - v0)
            prof = [(0.0, -0.05), (0.06, -0.05), (0.06, 0.06), (-0.24, 0.10), (-0.24, -0.25)]
            b.strip(prof, *((p, q) if s > 0 else (q, p)), (s, 0, 0), 'stone', STONE, up=up)
    b.tube([(-0.09, 0.0, -6.6), (-0.09, EAVES + 1.2, -6.6)], 0.06, 6, 'metal', IRON)
    chimney(b, 0.42, -RUN, RIDGE - 0.6, RIDGE + 1.05, 0.72, 1.5, 4, lean=-1.2)
    chimney(b, W - 0.4, -RUN, RIDGE - 0.6, RIDGE + 0.75, 0.66, 1.2, 3)
    aerial(b, 0.42, RIDGE + 0.3, -RUN + 0.9, 1.8, -30)

    # ----- the yard beside it: kegs that were never collected, and the cellar flap -----
    for x, z, tip in ((-0.55, -1.1, 0), (-0.62, -1.75, 0), (-1.15, -1.45, 0), (-0.60, -1.40, 1)):
        y = 0.60 * tip
        b.lathe((x, y, z), [(0.0, 0.015), (0.19, 0.0), (0.205, 0.06), (0.205, 0.17), (0.222, 0.19), (0.205, 0.21), (0.205, 0.39), (0.222, 0.41), (0.205, 0.43), (0.205, 0.54), (0.19, 0.60), (0.15, 0.60), (0.15, 0.55), (0.0, 0.55)],
                9, 'metal', LEAD * (1.0 + 0.15 * tip), turn=b.rng.uniform(0, 40))
    b.box(-1.5, 0.0, -3.9, -0.12, 0.10, -2.7, 'planks', WHITE * 0.7, skip='d')
    return W, D
