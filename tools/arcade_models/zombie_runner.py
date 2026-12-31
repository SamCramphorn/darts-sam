# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only
"""The runner: out for a jog when it happened. All sinew, bent far forward, both arms snatching at the air ahead.

A faded red running top with a torn race bib (no number: the game's own number is the one to throw at), black shorts,
bare shins and grey trainers.
"""
import numpy as np

import zombie_paint as z
from zombie_bake import hexcol
from zombie_cast import Character
from zombie_clay import fbm, smoothstep, vec


def _cover(q):
    x, y, zz = q
    return float(zz > (58 + 10 * smoothstep(18, 40, abs(x)) if y < 0 else 20 - y * .5)) * float(zz > (26 if y < 12 else -34))


def _comb(q):
    return (.10 * np.sign(q[0]), .9, .1 if q[2] > 50 else -.8)


CURL = dict(index=(8, 26, 20), middle=(12, 30, 22), ring=(16, 34, 24), pinky=(20, 38, 26))


class Runner(Character):
    NAME, SEED, PACE, GAIT = 'runner', 23, 2.66, 'run'
    BODY = dict(height=1.75, head=1.05, shoulders=.97, chest=.90, belly=.80, hips=.94, arm=1.05, leg=1.03, arm_r=.84, leg_r=.86, hand=1.10, finger=1.12, stoop=.018, ribs=1.5)
    HANDS = {'.R': dict(curl=CURL, bend=-10, thumb=(28, 14, 18)), '.L': dict(curl=CURL, bend=-6, thumb=(26, 16, 18))}
    HEAD = dict(jaw_open=25, sneer=(6.5, 6.0), lip_drop=3.0, lids=((5.6, 5.0, .5), (5.0, 4.8, .5)), hollow=1.35, gaunt=1.35, cheekbone=1.12, neck_thick=.80, ears=(.62, 1.0), nose_bend=-2.5,
                wounds=[dict(at=[(-24, -90, -86), (-34, -76, -88), (-44, -58, -80)], r=[4, 7, 4.5], rough=3.0, deep=14),
                        dict(at=[(20, -82, 44), (32, -76, 52), (44, -62, 60)], r=[2.5, 5, 3], rough=2.4, lip=.0012)],
                missing=((2, 1, False),), tooth_loss=.04, broken=.15,
                hair=dict(clumps=190, cover=_cover, comb=_comb, length=lambda q: 34, mess=.22, weight=.35, lift=2.0, thick=4.4, stray=.10, cap=1.2, mask=lambda q: _line(q)))
    SHIRT = dict(sleeve=(.21, .21), length=.095, flare=1.0, girth=.88, tuck=None, ease=.9)
    TROUSERS = dict(length=(.44, .44), ease=1.0)
    TORN = dict(sleeve=.018, leg=.022)
    BELT = False
    TONE = (1.03, 1.0, .97)
    HAIR, LEATHER = hexcol('#1F1A17'), hexcol('#4A4C4C')
    HEAD_TRIS, ARM_TRIS = 2600, 1500

    def hairline(self, q):
        return _line(q)

    def paint_shirt(self, pt, k, fig, g, pc):
        s, p = self.s, k.p; z.cloth(k, hexcol('#5A2F2A'), s + 70, .80, .26)
        side = np.abs(p[:, 0]) > .100 + .03 * z.smoothstep(1.2, 1.0, p[:, 2])
        k.lay(hexcol('#2A2C2E'), side * (np.abs(p[:, 0]) < .2) * .9)                       # dark side panels
        k.tint(.34 + .66 * k.ao ** .9)
        mid = g[pc == 'front', 0].max() / 2; u, v = g[:, 0] - mid, g[:, 1] - (1.175 - (fig.j['hips'][2] - self.SHIRT['length']))
        edge = .006 * fbm(p, 60, 3, s + 71)
        bib = (pc == 'front') & (np.abs(u + edge) < .088) & (np.abs(v + edge) < .066) & (u + v < .105 + 3 * edge)      # the bib, one corner torn off
        k.lay(hexcol('#9C978A'), bib * .96, .72)
        k.lay(hexcol('#33424A'), bib * (np.abs(v - .045) < .012) * .85); k.lay(hexcol('#33424A'), bib * (np.abs(v + .052) < .004) * .85)
        k.tint(1 - .4 * bib * z.smoothstep(.0, .5, fbm(p, 30, 3, s + 72)))
        sweat = np.min([np.linalg.norm(p - fig.j['arm' + n] - [0, 0, -.08], axis=1) for n in ('.L', '.R')], axis=0)
        k.tint(1 - .42 * z.smoothstep(.13, .03, sweat + .03 * fbm(p, 20, 3, s + 73)))
        z.grime(k, .22 + .25 * z.smoothstep(1.10, .92, p[:, 2]), s + 74, 11, hexcol('#3A3127'))
        self.bib(k, fig, s, .80); self.torn(k, pt, g, pc, self.TORN['sleeve'], 'sleeve', s + 76)
        return self.w.crumple(s + 68, .0013)

    def paint_trousers(self, pt, k, fig, g, pc):
        out = super().paint_trousers(pt, k, fig, g, pc, '#23262A')
        stripe = np.modf(g[:, 0] / .50 + 2)[0] * .50; stripe = np.minimum(stripe, .50 - stripe)
        k.lay(hexcol('#7D7A70'), (np.abs(stripe - .010) < .0045) * .7 * (.4 + .6 * k.ao))
        return out

    def gait(self, body, fig):
        return self.run(body, fig, .60, lean=58, high=.24)


def _line(q):
    x, y, zz = q.T
    line = np.where(y < 0, 60 + 10 * z.smoothstep(18, 40, np.abs(x)) - z.smoothstep(-70, 0, y) * 34, 26 - y * .5)
    return z.smoothstep(-6, 7, zz - line) * z.smoothstep(-52, -38, zz)


CHARACTER = Runner()
