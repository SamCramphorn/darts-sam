# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only
"""The tank: a builder as wide as a door, head sunk between his shoulders, arms hanging clear of his sides.

A dulled hi-vis waistcoat over a dark jumper, work trousers, big boots and a scuffed hard hat.
"""
import numpy as np

import zombie_paint as z
from zombie_bake import hexcol
from zombie_cast import Character
from zombie_clay import Clay, Ellipsoid, Tube, fbm, vec

CURL = dict(index=(20, 34, 22), middle=(24, 38, 26), ring=(28, 42, 28), pinky=(32, 46, 30))


class Tank(Character):
    NAME, SEED, PACE = 'tank', 37, 1.0
    BODY = dict(height=1.75, head=.97, shoulders=1.38, chest=1.46, belly=1.72, hips=1.30, arm=1.04, leg=.94, arm_r=1.50, leg_r=1.34, hand=1.28, finger=.94, stoop=.085, sink=.060, traps=1.9, foot=1.2, droop=51, deep=.30)
    HANDS = {'.R': dict(curl=CURL, bend=4, thumb=(22, 20, 20)), '.L': dict(curl=CURL, bend=6, thumb=(22, 20, 20))}
    HEAD = dict(jaw_open=9, jaw_width=1.16, gaunt=.45, hollow=.9, brow=1.25, sneer=(2.0, 5.5), lip=1.15, lids=((3.0, 3.8, 2.5), (1.4, 3.2, 3.5)), neck_thick=1.38, room=(160, 210), nose=.95, nose_bend=4.0, ears=(1.0, .8),
                wounds=[dict(at=[(-30, -84, -50), (-42, -68, -52), (-52, -48, -46)], r=[4, 7, 4], rough=3.0, deep=9),
                        dict(at=[(44, -70, -16), (52, -56, -30), (54, -44, -48)], r=[2.5, 4.5, 2.5], rough=2.2, lip=.0014)],
                missing=((0, 1, False), (3, 1, True)), tooth_loss=.16, broken=.3, hair=None)
    UNDER = (.150, .080, .110, .07, 9, 1.0)
    SHIRT = dict(sleeve=(.95, .95), length=.135, flare=.95, girth=.92, tuck=None, ease=1.05, collar_open=1.5, collar_wide=(1.5, .9))
    TROUSERS = dict(length=(.95, .95), hem=1.08)
    TORN = dict(sleeve=.012, leg=.012)
    TONE = (1.02, .98, .95)
    LEATHER = hexcol('#4A3726')

    def extras(self, fig, fine):
        H0, k = fig.j['eyes'], fig.hk; at = lambda *v: H0 + vec(*v) * 1e-3 * k
        c = Clay(at(-122, -160, 20), at(122, 160, 150), .0020 * fine)
        c.add(Ellipsoid(at(0, 12, 42), vec(93, 113, 88) * 1e-3 * k), 0)                      # the shell, level with the brow
        c.cut(lambda x, y, zz: at(0, 0, 44)[2] - zz + 0 * x + 0 * y)
        c.add(Ellipsoid(at(0, 0, 45), vec(108, 142, 5) * 1e-3 * k), .004)                  # the brim, longer at the front
        for x, r in ((0, 8), (30, 6), (-30, 6)):                                     # ribs over the crown
            c.add(Tube(np.array([at(x, -80, 92 - abs(x) * .2), at(x, -44, 119 - abs(x) * .2), at(x, 10, 131 - abs(x) * .18), at(x, 64, 119 - abs(x) * .2), at(x, 102, 92 - abs(x) * .2)]), np.full(5, r * 1e-3 * k)), .003)
        return dict(hat=(c, 760, 1.1, 'head'))

    def paint_extra(self, pt, k, fig):
        s, p = self.s, k.p; k.base(hexcol('#9A8F6C'), .55)
        k.tint(1 + .16 * fbm(p, 24, 3, s + 21)); k.tint(.40 + .60 * k.ao)
        k.lay(hexcol('#55575A'), z.smoothstep(.90, .98, z.ridged(p * [1, .4, 2.2], 26, 2, s + 22)) * .6, .8)      # scrapes
        z.grime(k, .42, s + 23, 16, z.MUD); q = fig.face_mm(p)
        z.blood(k, z.smoothstep(75, 20, np.linalg.norm(q - [40, -60, 80], axis=1)) * .85, s + 24); z.spatter(k, np.full(len(p), .4), s + 25, 60)
        return lambda v: .00010 * fbm(v, 120, 2, s + 26)

    def paint_shirt(self, pt, k, fig, g, pc):
        s, p = self.s, k.p; z.cloth(k, hexcol('#23282D'), s + 70, .90, .30)
        body = (pc == 'front') | (pc == 'back'); vest = body & (p[:, 2] > fig.j['hips'][2] - .085)
        k.lay(hexcol('#7E7C35') * (1 + .15 * fbm(p, 9, 3, s + 71))[:, None], vest * 1.0, .72)
        mid = g[pc == 'front', 0].max() / 2
        band = np.zeros(len(p), bool)
        for h in (fig.j['hips'][2] + .035, fig.j['chest'][2] - .015):
            band |= np.abs(p[:, 2] - h) < .024
        band |= (np.abs(np.abs(p[:, 0]) - .135) < .022) & (p[:, 2] > fig.j['chest'][2] - .015)
        k.lay(hexcol('#8E908A'), (band & vest) * .92, .42)
        k.tint(1 - .45 * ((pc == 'front') & (np.abs(g[:, 0] - mid) < .004)))               # the zip
        k.tint(.34 + .66 * k.ao ** .9)
        z.grime(k, .40 + .25 * z.smoothstep(1.10, .85, p[:, 2]) + .20 * (~body), s + 72, 9, z.MUD)
        k.lay(hexcol('#6A675E'), z.smoothstep(.15, .5, fbm(p, 13, 4, s + 73)) * .35)        # plaster dust
        self.bib(k, fig, s, .85); self.torn(k, pt, g, pc, self.TORN['sleeve'], 'sleeve', s + 76, .2)
        return self.w.crumple(s + 68, .0018)

    def paint_trousers(self, pt, k, fig, g, pc):
        return super().paint_trousers(pt, k, fig, g, pc, '#4A4336')

    def gait(self, body, fig):
        return self.stomp(body, fig, .98, sway=.055, roll=7, wide=.050, yaw=19, nod=26, side=.56, fore=.10)


CHARACTER = Tank()
