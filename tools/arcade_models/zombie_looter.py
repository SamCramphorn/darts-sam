# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only
"""The looter: still running with what he took. A bulging canvas sack over the right shoulder, held shut in his fist.

A grey-green hooded top, jeans and a knitted hat.
"""
import numpy as np

import zombie_move as mv
import zombie_paint as z
from zombie_bake import hexcol
from zombie_cast import Character
from zombie_clay import Clay, Ellipsoid, Tube, fbm, vec
from zombie_move import follow

CURL = dict(index=(14, 28, 20), middle=(18, 32, 24), ring=(22, 36, 26), pinky=(26, 40, 28))
GRAB = vec(-.110, -.185, 1.300)                       # where the fist holds the neck of the sack, on the 1.75 m body


def _knit(q):
    return z.smoothstep(-3, 3, q[:, 2] - np.where(q[:, 1] < 0, 34, 34 - q[:, 1] * .42))


class Looter(Character):
    NAME, SEED, PACE, GAIT = 'looter', 41, 2.60, 'run'
    BODY = dict(height=1.75, head=1.05, shoulders=1.0, chest=1.0, belly=.95, arm_r=.96, leg_r=.94, hand=1.08, finger=1.04, stoop=.030, deep=.52)
    HANDS = {'.R': dict(curl=CURL, bend=0, thumb=(26, 16, 18)), '.L': dict(curl=CURL, bend=-4, thumb=(26, 16, 18))}
    HEAD = dict(jaw_open=11, sneer=(5.0, 2.0), lids=((4.2, 4.2, 1.0), (3.0, 4.6, 2.0)), gaunt=1.15, cheekbone=1.05, nose=1.06, neck_thick=.90, ears=(.45, .45), jaw_width=.94,
                wounds=[dict(at=[(6, -98, -62), (14, -92, -76), (20, -84, -92)], r=[3.5, 5.5, 3.5], rough=2.6, deep=6),
                        dict(at=[(-46, -66, -12), (-54, -50, -24), (-56, -36, -42)], r=[3, 6, 3], rough=2.6, deep=6)],
                missing=((1, -1, False),), tooth_loss=.10, broken=.2,
                hair=dict(clumps=0, cap=8, lumpy=.16, mask=_knit))
    SHIRT = dict(sleeve=(1.0, 1.0), length=.110, flare=.98, girth=.98, tuck=None, ease=1.18)
    TROUSERS = dict(length=(1.0, 1.0), ease=.95)
    TORN = dict(sleeve=0, leg=.014)
    TONE = (1.0, 1.0, 1.02)
    LEATHER = hexcol('#55524B')

    def extras(self, fig, fine):
        c = Clay(vec(-.40, -.21, 1.04), vec(.17, .52, 1.68), .0040 * fine)
        c.add(Ellipsoid(vec(-.120, .275, 1.355), vec(.205, .165, .225), (14, 10, 0)), 0)
        for p, r in (((-.245, .30, 1.27), (.085, .10, .10)), ((-.02, .33, 1.24), (.10, .09, .09)), ((-.20, .30, 1.49), (.085, .085, .075)), ((-.05, .36, 1.42), (.085, .085, .10)), ((-.13, .27, 1.16), (.12, .11, .07))):
            c.add(Ellipsoid(vec(*p), vec(*r)), .022)                                       # whatever is in there pushes out
        c.add(Tube(np.array([vec(-.125, .150, 1.500), vec(-.130, .060, 1.515), vec(-.130, -.045, 1.480), vec(-.120, -.120, 1.395), GRAB + vec(0, .020, .02), GRAB + vec(.002, .010, -.055)]),
                   np.array([.070, .040, .031, .028, .026, .036])), .045)
        for a in range(7):                                                                 # gathers running into the neck of the sack
            t = 2 * np.pi * a / 7; d = vec(np.cos(t), 0, np.sin(t))
            c.stroke(np.array([fig.on(c, vec(-.125, .13, 1.49) + d * .06), fig.on(c, vec(-.125, .20, 1.46) + d * .13), fig.on(c, vec(-.125, .27, 1.40) + d * .19)]), .012, np.array([-.006, -.007, 0]))
        c.warp_noise(.006, 9, self.SEED + 30, 3)
        n = fig.j['neck']                                                                  # the hood, lying in a heap round the neck
        h = Clay(n + vec(-.19, -.16, -.13), n + vec(.19, .21, .13), .0026 * fine)
        ring = [n + vec(.098 * np.cos(t), .012 + (.100 if np.sin(t) > 0 else .092) * np.sin(t), .012 + .030 * np.sin(t) - .030 * max(0, -np.sin(t)) ** 2) for t in np.linspace(-np.pi / 2 + .22, 1.5 * np.pi - .22, 17)]
        h.add(Tube(np.array(ring), np.interp(np.linspace(0, 1, 17), [0, .25, .5, .75, 1], [.017, .026, .036, .026, .017])), 0)
        h.add(Ellipsoid(n + vec(0, .118, -.030), vec(.088, .040, .070), (-14, 0, 0)), .03)
        h.warp_noise(.005, 13, self.SEED + 31, 3)
        return dict(bag=(c, 760, .62, 'bag'), hood=(h, 420, .9, 'chest'))

    def bones(self, fig):
        return (('bag', 'chest', vec(-.125, .06, 1.50), vec(-.12, .28, 1.24)),)

    def paint_hat(self, pt, k, fig):
        s, p = self.s, k.p; q = fig.face_mm(p); z.cloth(k, hexcol('#5E4527'), s + 21, .94, .25)
        a = np.arctan2(q[:, 0], -(q[:, 1] - 14)); turn_up = q[:, 2] < 62 - np.maximum(q[:, 1], 0) * .42
        k.tint(1 - .30 * z.smoothstep(.25, .10, np.abs(np.modf(a * 14 + 60)[0] - .5)) * (.5 + .5 * turn_up)); k.tint(np.where(turn_up, 1.12, .92)); k.tint(.38 + .62 * k.ao)
        z.grime(k, .30, s + 22); z.blood(k, z.smoothstep(60, 15, np.linalg.norm(q - [-50, -50, 60], axis=1)) * .8, s + 23)
        return lambda v: .00020 * fbm(v, 260, 2, s + 24)

    def paint_extra(self, pt, k, fig):
        s, p = self.s, k.p
        if pt.name == 'hood':
            z.cloth(k, hexcol('#414A42'), s + 30, .92, .28); k.tint(.34 + .66 * k.ao ** .9); z.grime(k, .30, s + 31); self.bib(k, fig, s, .7)
            return self.w.crumple(s + 32, .0014)
        z.cloth(k, hexcol('#75654A'), s + 40, .93, .34); k.tint(.36 + .64 * k.ao ** .9)
        weave = np.abs(np.modf(p[:, 2] / .0065 + 90)[0] - .5) + np.abs(np.modf((p[:, 0] + p[:, 1]) / .0065 + 90)[0] - .5); k.tint(.90 + .20 * weave)
        for at, w in (((-.26, .40, 1.36), .060), ((-.02, .42, 1.30), .050)):               # patches
            d = np.abs(p - at).max(1) + .004 * fbm(p, 30, 2, s + 41); k.tint(np.where(d < w, .74, 1)); k.tint(1 - .5 * (np.abs(d - w) < .003))
        z.grime(k, .34 + .30 * z.smoothstep(1.32, 1.12, p[:, 2]), s + 42, 9, z.MUD); z.blood(k, z.smoothstep(.12, .02, np.linalg.norm(p - GRAB, axis=1)) * .8, s + 43)
        z.blood(k, z.smoothstep(.05, .5, fbm(p, 6, 3, s + 44)) * z.smoothstep(1.30, 1.10, p[:, 2]) * .95, s + 45); z.spatter(k, np.full(len(p), .35), s + 46, 40)
        return self.w.crumple(s + 47, .0022)

    def paint_shirt(self, pt, k, fig, g, pc):
        s, p = self.s, k.p; z.cloth(k, hexcol('#414A42'), s + 70, .92, .28)
        mid = g[pc == 'front', 0].max() / 2; u = np.abs(g[:, 0] - mid); front = pc == 'front'
        pouch = np.maximum(u - .125 + np.clip(g[:, 1] - .12, 0, 1) * .55, np.maximum(.055 - g[:, 1], g[:, 1] - .225))     # the pocket across the belly
        k.tint(np.where(front & (pouch < 0), .88, 1)); k.tint(1 - .45 * front * (np.abs(pouch) < .0022))
        ends = {n: g[pc == 'sleeve' + n, 1].max() for n in ('.L', '.R')}
        rib = ((pc == 'front') | (pc == 'back')) & (g[:, 1] < .045)
        for n, e in ends.items():
            rib |= (pc == 'sleeve' + n) & (g[:, 1] > e - .050)
        k.tint(np.where(rib, .80 + .22 * (np.modf(g[:, 0] / .008 + 90)[0] < .5), 1))
        k.lay(hexcol('#8A8672'), front * (np.abs(u - .030) < .0028) * (g[:, 1] > .42) * .7)  # drawstrings
        k.tint(.34 + .66 * k.ao ** .9); z.grime(k, .26 + .25 * z.smoothstep(1.10, .90, p[:, 2]), s + 72, 11)
        self.bib(k, fig, s, .75); hands = [z.smoothstep(.16, .04, np.linalg.norm(p - fig.j['hand' + n], axis=1)) for n in ('.L', '.R')]
        z.blood(k, np.max(hands, 0) * .65, s + 75); z.spatter(k, np.full(len(p), .30), s + 77)
        return self.w.crumple(s + 68, .0018)

    def paint_trousers(self, pt, k, fig, g, pc):
        out = super().paint_trousers(pt, k, fig, g, pc, '#2F3B47')
        k.lay(hexcol('#5E6C78'), np.exp(-((k.p[:, 2] - .66) / .13) ** 2) * (k.p[:, 1] < -.01) * z.smoothstep(-.2, .4, fbm(k.p, 14, 3, self.s + 111)) * .40)      # worn pale thighs
        return out

    def hold(self, P):
        """Right fist on the neck of the sack, whatever the body does."""
        P.solve(); w = P.at('chest', GRAB + vec(-.020, -.020, -.085))
        P.limb('arm.R', 'fore.R', P.b.head[P.b.i['hand.R']], w, (-.75, .25, -.6), (0, 1, 0), mid='twist.R')
        P.hand('.R', bend=8, roll=10); P.grip('.R', 46, spread=0, thumb=30)
        return P.solve()

    def arms(self, P, wave, T):
        P.set('clavicle.R', mv.turn(0, 10, 6)); self.hold(P)
        v = wave(.75); P.set('clavicle.L', mv.turn(0, -6 - 4 * v, -10 - 8 * v))
        self.w.reach(P, '.L', np.column_stack([.17 - .04 * v, -.24 - .18 * v, -.12 + .10 * wave(.85)]), pole=(.8, .5, -.45))
        P.hand('.L', bend=-8 - 18 * v, roll=28); P.grip('.L', 14 - 14 * v, spread=7)
        k = follow(10 * wave(.1, 2), T, 2.4, .35); P.set('bag', mv.turn(k, .5 * follow(9 * wave(.93), T, 2.0, .35), 0)); P.solve()

    def gait(self, body, fig):
        return self.run(body, fig, .62, lean=42, hunch=10, high=.18, arms=self.arms)

    def moves(self, body, fig):
        m = super().moves(body, fig)
        for n in ('idle', 'hit'):
            self.hold(m[n])
        return m


CHARACTER = Looter()
