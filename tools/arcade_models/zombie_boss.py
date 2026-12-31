# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only
"""The boss: something that kept growing. A hump higher than his head, arms down to his shins, fists like buckets.

What is left of a white vest, dark trousers and boots, and the long leather apron he wore at work.
"""
import numpy as np

import zombie_cloth as zc
import zombie_paint as z
from zombie_bake import hexcol
from zombie_cast import Character
from zombie_clay import fbm, vec

CURL = dict(index=(16, 30, 22), middle=(20, 34, 24), ring=(24, 38, 26), pinky=(28, 42, 28))


class Boss(Character):
    NAME, SEED, PACE = 'boss', 53, .56
    BODY = dict(height=1.75, head=.86, shoulders=1.44, chest=1.50, belly=1.28, hips=1.18, arm=1.24, leg=.92, arm_r=1.62, leg_r=1.32, hand=1.46, finger=1.08, stoop=.085, sink=.020, traps=2.3, foot=1.25, ribs=1.5, droop=52, deep=.36,
                lumps=(((.045, .135, 1.405), (.170, .105, .150)), ((-.150, .095, 1.420), (.120, .095, .115)), ((.10, .125, 1.24), (.110, .080, .130))))
    HANDS = {'.R': dict(curl=CURL, bend=-2, thumb=(26, 16, 20)), '.L': dict(curl=CURL, bend=4, thumb=(24, 18, 20))}
    HEAD = dict(jaw_open=28, jaw_width=1.12, gaunt=1.1, hollow=1.3, brow=1.4, cheekbone=1.15, sneer=(7.5, 7.0), lip=.9, lip_drop=4.0, lids=((4.6, 4.4, 1.0), (.8, 2.2, 4.0)), neck_thick=1.42, room=(160, 210), nose=.86, ears=(.45, 0), age=1.4,
                wounds=[dict(at=[(30, -80, -66), (42, -64, -74), (52, -44, -72)], r=[7, 10, 6], rough=4.0, deep=18),
                        dict(at=[(-30, -82, -64), (-42, -66, -72), (-50, -48, -70)], r=[5, 8, 5], rough=3.6, deep=16),
                        dict(at=[(-8, -84, 62), (-24, -66, 82), (-36, -34, 100), (-36, 6, 108)], r=[3, 8, 11, 6], rough=4.2, lip=.002),
                        dict(at=[(4, -112, -36), (-6, -106, -38)], r=[6, 6], rough=2.6)],
                missing=((0, 1, True), (2, -1, False)), tooth_loss=.10, broken=.35, hair=None)
    UNDER = (.150, .080, .110, .05, 9, 1.0)
    SHIRT = dict(sleeve=(.21, .21), length=.07, flare=.95, girth=.92, tuck=None, ease=1.0, collar_open=1.4, collar_wide=(1.45, .8))
    TROUSERS = dict(length=(.95, .95), hem=1.05)
    TORN = dict(sleeve=.012, leg=.050)
    TONE = (.98, .93, .90)
    HAIR, LEATHER = hexcol('#2B221B'), hexcol('#33281F')
    HEAD_TRIS, ARM_TRIS = 4600, 3300
    BITE = .50

    def sheets(self, fig, d):
        """The apron: hangs from the chest, over the belly and straight down to the shins."""
        q = np.vstack([d['shirt'][1]['p'], d['trousers'][1]['p']]); q = q[q[:, 1] < .02]
        hs = np.concatenate([np.linspace(fig.j['chest'][2] + .115, fig.j['hips'][2], 8), np.linspace(fig.j['hips'][2] - .07, .36, 9)]); xs = np.linspace(-1, 1, 11)
        wide = np.interp(hs, [.36, fig.j['hips'][2], fig.j['spine'][2], hs[0]], [.255, .235, .215, .120])
        Y = np.empty((len(hs), len(xs)))
        for a, (h, w) in enumerate(zip(hs, wide)):
            for b, u in enumerate(xs):
                r = .035
                while True:
                    m = (np.abs(q[:, 0] - u * w) < r) & (np.abs(q[:, 2] - h) < r)
                    if m.any():
                        break
                    r *= 1.4
                Y[a, b] = q[m, 1].min() - np.interp(h, [fig.j['hips'][2] - .10, fig.j['hips'][2]], [.034, .012])
        for a in range(1, len(hs)):                                                        # leather hangs: it leaves the belly and does not come back in
            Y[a] = np.minimum(Y[a], Y[a - 1] + (.22 * (hs[a - 1] - hs[a])))
        for _ in range(2):
            Y[:, 1:-1] = np.minimum(Y[:, 1:-1], (Y[:, :-2] + Y[:, 2:]) / 2)
        fold = .010 * np.sin(xs * 9 + .6)[None] * np.clip((hs[0] - hs) / .8, 0, 1)[:, None]
        rows = [[vec(u * w, Y[a, b] + fold[a, b], h) for b, u in enumerate(xs)] for a, (h, w) in enumerate(zip(hs, wide))]
        p, f, uv = zc.strip(rows, 'apron', (.50, float(hs[0] - hs[-1])))
        return [dict(name='apron', p=p, f=f[:, ::-1], uv=uv[:, ::-1], rough=.0022)]

    def paint_extra(self, pt, k, fig):
        s, p, g = self.s, k.p, k.s['grid']; k.base(hexcol('#4B3324'), .62)
        k.tint(1 + .26 * fbm(p, 8, 4, s + 40) + .12 * fbm(p, 70, 3, s + 41)); k.tint(1 + .30 * np.clip(k.curv, -1, 1)); k.tint(.40 + .60 * k.ao)
        rim = np.minimum(np.minimum(g[:, 0], .50 - g[:, 0]), g[:, 1])
        k.tint(1 - .40 * z.smoothstep(.0030, .0012, np.abs(rim - .012)))                   # stitched hem
        k.lay(hexcol('#6E5A42'), z.smoothstep(.90, .98, z.ridged(p * [1, 1, .45], 20, 2, s + 42)) * .45, .8)
        z.grime(k, .20 + .45 * z.smoothstep(.70, .38, p[:, 2]), s + 43, 10, z.MUD)
        z.blood(k, z.smoothstep(.34, .05, np.abs(p[:, 2] - .98)) * z.smoothstep(.22, .06, np.abs(p[:, 0] + .03)) * .92, s + 44, wet=.25, dark=.6)
        tops = [(x, p[:, 1].mean(), h, ln, w) for x, h, ln, w in ((-.13, .92, .34, .010), (-.07, .88, .44, .013), (-.01, .90, .30, .009), (.05, .86, .40, .012), (.11, .93, .28, .009), (.16, .98, .36, .008))]
        k.lay(z.BLOOD, z.runs(p, tops, s + 45) * .95, .5); z.spatter(k, np.full(len(p), .55), s + 46, 36)
        a, edge = z.ragged(g[:, 1].max() - g[:, 1], g[:, 0], s + 47, bite=.040, fray=0); k.a = np.where(g[:, 1] > g[:, 1].max() - .10, a, k.a)
        return lambda v: .00022 * z.ridged(v, 90, 2, s + 48) ** 4

    def paint_shirt(self, pt, k, fig, g, pc):
        s, p = self.s, k.p; z.cloth(k, hexcol('#6F6A5C'), s + 70, .88, .24)
        k.tint(.92 + .12 * (np.modf(g[:, 0] / .009 + 90)[0] < .5)); k.tint(.34 + .66 * k.ao ** .9)
        z.grime(k, .42 + .25 * z.smoothstep(1.15, .95, p[:, 2]), s + 71, 9, hexcol('#4A402E'))
        z.blood(k, z.smoothstep(-.05, .45, fbm(p, 7, 3, s + 72)) * .72, s + 73); self.bib(k, fig, s, 1.0)
        body = (pc == 'front') | (pc == 'back')
        a, edge = z.ragged(g[:, 1], g[:, 0], s + 74, bite=.045, fray=.014); m = body & (g[:, 1] < .10); k.a = np.where(m, a, k.a)
        return self.w.crumple(s + 68, .0018)

    def paint_trousers(self, pt, k, fig, g, pc):
        return super().paint_trousers(pt, k, fig, g, pc, '#2A2B2C')

    def gait(self, body, fig):
        return self.stomp(body, fig, 1.45, sway=.060, roll=8, wide=.045, yaw=16, nod=40, lift=.060, side=.40, fore=.34)


CHARACTER = Boss()
