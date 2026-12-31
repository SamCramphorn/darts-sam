# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only
"""What the runner, tank, looter and boss share: the walker's recipe with other proportions, clothes, extras, paint and gait.

A character is a subclass of Character in its own file, with CHARACTER = that class, made once. Its class attributes are
the recipe; paint_shirt() and paint_trousers() colour its clothes; gait() is its walk or run. extras() can add sculpted
pieces of its own (a sack, a hood), sheets() stiff cloth (an apron).
"""
import importlib.util
from pathlib import Path

import numpy as np

import zombie_bake as bk
import zombie_blend as zb
import zombie_cloth as zc
import zombie_move as mv
import zombie_paint as z
import zombie_rig as zr
from zombie_bake import hexcol
from zombie_body import gouge
from zombie_clay import Clay, fbm, vec
from zombie_head import Head, JAW_PIVOT
from zombie_move import cyc, follow

SIDES = (('.L', 1), ('.R', -1))


def walker_copy(name):
    """The walker's recipe as a module of its own, so a character can put its own numbers in without touching the walker."""
    spec = importlib.util.spec_from_file_location('walker_for_' + name, Path(__file__).with_name('zombie_walker.py'))
    m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
    return m


def along(a, b, c, t):
    """A point on a limb: 0..1 its upper half, 1..2 its lower half."""
    return a + (b - a) * t if t <= 1 else b + (c - b) * (t - 1)


class Character:
    NAME, SEED, PACE, GAIT = '', 1, 1.0, 'walk'
    BODY, HEAD, HANDS = {}, {}, {}
    SHOES, BOOT = ('.L', '.R'), 0.0
    SHIRT, TROUSERS = dict(sleeve=(1.0, 1.0), tuck=None), dict(length=(1.0, 1.0))
    SHIRT_DRAPE = dict(grow=(1.07, 1.05), slack=.14, bend=(.05, .055, .06))
    TORN = dict(sleeve=.030, leg=.030)                    # how deep the torn edges go; 0 = a sewn edge
    BELT = True
    TONE = (1.0, 1.0, 1.0)                                # over the skin colour
    HAIR, LEATHER = hexcol('#392D23'), hexcol('#2E241E')
    BITE = .42                                            # where on the right forearm, None = no bite
    HEAD_TRIS, ARM_TRIS = 2500, 1150
    UNDER = (.135, .070, .050, 9, .075)                            # how far the neck goes on under a top without a collar

    def __init__(self):
        w = self.w = walker_copy(self.NAME)
        w.SEED, w.HEAD, w.HANDS = self.SEED, dict(self.HEAD, seed=self.SEED, below=120), self.HANDS
        w.HAIR_COL, w.LEATHER = self.HAIR, self.LEATHER
        w.swing_tie = lambda P, *a: P.solve()             # nobody else wears one
        self.s = self.SEED * 10
        w._cover_all = lambda q: self.hairline(q)

    # ---- what a character may change ----
    def hairline(self, q):
        return np.zeros(len(q))

    def extras(self, fig, fine):
        """name -> (clay, triangles, texture density, bone or None to follow the body)"""
        return {}

    def sheets(self, fig, d):
        return []

    def bones(self, fig):
        return ()

    # ---- 1. sculpt ----
    def bare_from(self, n):
        """Where skin starts to show on the arm and the leg of side n, as in along()."""
        i = 0 if n == '.L' else 1
        return self.SHIRT['sleeve'][i] * 2, self.TROUSERS['length'][i] * 2.04

    def sculpt(self, fig, fine, log):
        w, out = self.w, {}
        h = Head(w.HEAD, 1.1 * fine).build(); gums, hair = h.gums(), h.hair(); H0 = fig.j['eyes']
        for c in (h.c, gums) + ((hair,) if hair else ()):
            c.shift(H0, fig.hk)
        if hair:
            out['hair'] = hair
        fig.trunk(h.c); log('head')
        out.update(head=h.c, gums=gums)
        fig.face = dict(eyes=h.eye, cuts=h.cuts, lips=(h.lip_top, h.lip_low), mouth=(h.mouth_mid, h.mouth_half), teeth=h.teeth())
        fig.chin = H0 + h.jaw(0, -84, -106) * 1e-3 * fig.hk
        fig.frames, fig.bite = {}, np.tile(vec(9, 9, 9), (3, 1))
        for n, s in SIDES:
            S, E, W = (fig.j[a + n] for a in ('arm', 'fore', 'hand')); x = fig.arm_frame(n)[1]
            t = max(0, self.bare_from(n)[0] - .30)
            ends = np.array([along(S, E, W, t)] + ([E] if t < 1 else []) + [W, W + x * .22 * fig.r['hand']])
            pad = .055 + .030 * fig.r['arm_r']
            c = Clay(ends.min(0) - pad, ends.max(0) + pad, .00145 * fine * max(1, fig.r['arm_r'] ** .5))
            fig.arm(c, n)
            H = self.HANDS[n]; fig.frames[n] = fig.hand(c, n, H['curl'], bend=H['bend'], thumb=H['thumb'], missing=H.get('missing', ()))
            if n == '.R' and self.BITE and self.bare_from(n)[0] < 1.2:
                _, v, f, o = fig.arm_frame(n); o = o if o[2] > 0 else -o
                q = E + (W - E) * self.BITE + o * .03 * fig.r['arm_r']
                fig.bite = gouge(c, [q - v * .020 + f * .008, q, q + v * .022 - f * .006], [.010, .015, .009], deep=.012, rough=.005, seed=self.SEED + 60)
            c.warp_noise(.0007, 70, self.SEED + 5, 3)
            out['arm' + n] = c
            H_, K, A = (fig.j[a + n] for a in ('thigh', 'shin', 'foot')); t = self.bare_from(n)[1]
            if t < 1.9:                                                                   # bare below the trouser leg
                top = along(H_, K, A, max(.2, t - .30)); q = np.array([top, K, A] if t < 1.2 else [top, A])
                pad = .03 + .065 * fig.r['leg_r']
                c = Clay(q.min(0) - vec(pad, pad + .02, .03), q.max(0) + vec(pad, pad + .02, 0), .0021 * fine)
                fig.leg(c, n); c.warp_noise(.0008, 60, self.SEED + 6, 3); out['shin' + n] = c
            f = fig.r.get('foot', 1.0)
            c = Clay(A + vec(-.075 * f, -.235 * f, -.09), A + vec(.075 * f, .10 * f, .07 * f + self.BOOT), .0016 * fine)
            fig.shoe(c, n, self.BOOT); c.warp_noise(.0007, 45, self.SEED + 7, 3)
            out['shoe' + n] = c
        self.more = self.extras(fig, fine)
        out.update({k: v[0] for k, v in self.more.items()})
        fig.more = {k: v[1:] for k, v in self.more.items()}                              # kept with the figure for the later stages
        log('limbs')
        return out

    # ---- 2. clothes ----
    def shirt_ruck(self, fig):
        E = [fig.j['fore.L'], fig.j['fore.R']] if self.SHIRT['sleeve'][0] > .6 else []
        W = [fig.j['hand.L'], fig.j['hand.R']] if self.SHIRT['sleeve'][0] > .9 else []
        g = lambda q, c, r: np.exp(-(np.linalg.norm(q - c, axis=1) / r) ** 2)
        return lambda q: sum((.16 * g(q, e, .07) for e in E), 0 * q[:, 0]) + sum((.18 * g(q, e, .09) for e in W), 0 * q[:, 0])

    def dress(self, fig, whole, levels, log):
        gt = zc.trousers(fig, whole, self.TROUSERS)
        dt = zc.drape(gt, whole, levels=levels, ruck=self.w.trouser_ruck(fig), grow=(1.06, 1.05), slack=.10, bend=(.08, .09, .10), log=log)
        under = zc.layer(whole, gt['clay'], dt['p'])
        gs = zc.shirt(fig, whole, self.SHIRT)
        ds = zc.drape(gs, under, levels=levels, ruck=self.shirt_ruck(fig), log=log, **self.SHIRT_DRAPE)
        out = dict(shirt=(gs, ds), trousers=(gt, dt))
        if self.BELT:
            out['belt'] = zc.belt(fig, gt['p'][gt['pin']])
        gs['ends']['neck'] = list(gs['neck'])
        for g in (gt, gs):
            for k in ('clay', 'cage'):
                g.pop(k)
        for g in self.sheets(fig, out):
            out[g['name']] = g
        return out

    # ---- 3. light mesh ----
    def pieces(self, fig, clay, d, log):
        w = self.w; gs = d['shirt'][0]; skin = w.cutter(clay, log)

        def head_skin(name, keep, count, *a, **k):
            return skin(name, keep, self.HEAD_TRIS if name == 'head' else count, *a, **k)
        out = w.head_parts(fig, clay, gs['p'][gs['neck']], head_skin, under=self.UNDER)
        for n, s in SIDES:
            S, E, W = (fig.j[a + n] for a in ('arm', 'fore', 'hand')); b = fig.frames[n][1]
            t = max(0, self.bare_from(n)[0] - .22)
            a, v = along(S, E, W, t), (E - S) if t < 1 else (W - E); v = v / np.linalg.norm(v)
            count = round(self.ARM_TRIS * np.interp(t, [.3, 1.8], [1.0, .74]))
            out.append(skin('arm' + n, lambda c, a=a, v=v: (c - a) @ v > 0, count, lambda c, nn, b=b: (nn @ b > .05).astype(int), 1.45, .005, coarse=False))
            A, K, H = fig.j['foot' + n], fig.j['shin' + n], fig.j['thigh' + n]; t = self.bare_from(n)[1]
            if 'shin' + n in clay:
                top, low = along(H, K, A, max(.2, t - .20))[2], A[2] - .012
                out.append(skin('shin' + n, lambda c, top=top, low=low: (c[:, 2] < top) & (c[:, 2] > low), 230, lambda c, nn: (nn[:, 1] > 0).astype(int), 1.1, .006))
            out.append(skin('shoe' + n, lambda c: c[:, 2] < .118 * fig.r.get('foot', 1.0) + self.BOOT, 400, lambda c, nn, A=A: np.where(c[:, 2] < .012, 2, (c[:, 0] > A[0]).astype(int)), 1.1, .007, coarse=False))
        for name, (count, density, _) in fig.more.items():
            out.append(skin(name, lambda c: c[:, 2] > -9, count, None, density, .010))
        shoes = [(clay['shoe' + n], .007) for n, _ in SIDES]; legs = [(clay[k], .006) for k in ('shin.L', 'shin.R') if k in clay]
        out.append(w.garment(d['trousers'], 'trousers', .92, {'leg.L': .022, 'leg.R': .022}, shoes + legs))
        over = [(clay['head'], .007), (clay['arm.L'], .006), (clay['arm.R'], .006)]
        out.append(w.garment(d['shirt'], 'shirt', 1.0, {'hem': .024, 'cuff.L': .020, 'cuff.R': .020, 'neck': .014}, over))
        for name, g in d.items():
            if name not in ('shirt', 'trousers'):
                out.append(w.sheet(g, 1.0, g.get('rough', .0004)))
        return out

    # ---- 4. paint ----
    def paint(self, pt, k, fig):
        w, s, name, p = self.w, self.s, pt.name, k.p
        if name == 'shirt':
            return self.paint_shirt(pt, k, fig, k.s['grid'], np.array(pt.piece)[k.s['face']])
        if name == 'trousers':
            return self.paint_trousers(pt, k, fig, k.s['grid'], np.array(pt.piece)[k.s['face']])
        if name in fig.more or name in ('apron',) or (name == 'hair' and hasattr(self, 'paint_hat')):
            return (self.paint_hat if name == 'hair' else self.paint_extra)(pt, k, fig)
        if name.startswith('shin'):
            z.skin(k, s + 50); z.sunk(k, 1.1); k.c = k.c * self.TONE
            z.grime(k, .22 + .55 * z.smoothstep(.34, .09, p[:, 2]), s + 51, col=z.MUD)
            z.blood(k, z.smoothstep(.1, .5, fbm(p, 11, 3, s + 52)) * .55, s + 53, dark=.6); z.spatter(k, np.full(len(p), .5), s + 54, 60)
            return lambda v: .00008 * fbm(v, 220, 2, s + 56)
        if name.startswith('shoe'):
            real = pt.name; pt.name = 'shoe.R'
            try:
                return w.paint(pt, k, fig)
            finally:
                pt.name = real
        out = w.paint(pt, k, fig)
        if name in ('head', 'arm.L', 'arm.R'):
            k.c = k.c * self.TONE
        return out

    def torn(self, k, pt, g, pc, deep, prefix, seed, stain=.4):
        """Tears the ends of the sleeves or legs, with a dark edge and blood soaked in."""
        for n, _ in SIDES:
            on = pc == prefix + n
            if not on.any() or not deep:
                continue
            ends = np.concatenate([np.asarray(c)[:, 1] for c, q in zip(pt.grid, pt.piece) if q == prefix + n])
            end = ends.max() - g[:, 1] if prefix == 'sleeve' else g[:, 1] - ends.min()
            a, edge = z.ragged(end, g[:, 0], seed + (n == '.L'), bite=deep, fray=deep * .35)
            m = on & (end < .16); k.a = np.where(m, a, k.a); k.tint(1 - .35 * edge * m)
            z.blood(k, m * z.smoothstep(.11, .0, end) * (stain + .5 * fbm(k.p, 17, 2, seed + 7)), seed + 9)

    def bib(self, k, fig, s, amount=.95):
        """Blood down the front from the mouth."""
        c, p = fig.chin, k.p; y = -.12 * fig.r['chest']
        b = z.near(p, [(c[0] + .006, y, c[2] - .10), (c[0] + .012, y - .01, c[2] - .20), (c[0], y - .015, c[2] - .30)], .11) * (p[:, 1] < .02)
        z.blood(k, z.smoothstep(.02, .80, b) * amount, s + 73, dark=.55)
        k.lay(z.BLOOD, z.runs(p, self.w.drips(fig), s + 17) * (p[:, 1] < 0) * .9, .6)
        z.spatter(k, z.smoothstep(.36, .10, np.linalg.norm(p - [c[0], y, c[2] - .2], axis=1)), s + 74)

    def paint_trousers(self, pt, k, fig, g, pc, col='#363B41'):
        s, p = self.s, k.p; z.cloth(k, hexcol(col), s + 100, .88, .30)
        knees = np.exp(-((p[:, 2] - fig.j['shin.L'][2] + .02) / .075) ** 2) * (p[:, 1] < .02)
        k.lay(z.DUST, knees * z.smoothstep(-.15, .45, fbm(p, 24, 4, s + 101)) * .55); k.tint(.36 + .64 * k.ao ** .9)
        for u0 in (0.0, .25):                                                              # side and inside seams
            k.tint(1 - .35 * z.smoothstep(.0022, .0008, np.abs(np.modf((g[:, 0] / .50) + 2)[0] * .50 - u0)))
        z.grime(k, .10 + .75 * z.smoothstep(.36, .06, p[:, 2]) + .25 * knees, s + 102, col=z.MUD)
        z.spatter(k, z.smoothstep(.70, 1.0, p[:, 2]) * .9, s + 103)
        self.torn(k, pt, g, pc, self.TORN['leg'], 'leg', s + 105)
        return self.w.crumple(s + 109, .0014)

    # ---- 5. skeleton and weights ----
    def skeleton(self, fig):
        return zr.bones(fig, jaw=fig.j['eyes'] + JAW_PIVOT * 1e-3 * fig.hk, chin=fig.chin, extra=self.bones(fig))

    def hands(self, fig):
        return fig.frames

    def weights(self, fig, names, s, parts, log):
        own = [p for p in parts if fig.more.get(p.name, (0, 0, None))[2] or p.name == 'apron']
        W = dict(zip([p.name for p in parts if p not in own], self.w.weights(fig, names, s, [p for p in parts if p not in own], log)))
        for p in own:
            w = np.zeros((len(p.p), len(names)))
            if p.name == 'apron':                                                         # hangs from the trunk; below the hips it goes with both thighs
                at = [names.index(b) for b in ('hips', 'spine', 'ribs', 'chest')]; hs = [fig.j['hips'][2] + .02, fig.j['spine'][2] + .06, fig.j['chest'][2] + .05, fig.j['chest'][2] + .16]
                for i, b in enumerate(at):
                    w[:, b] = np.interp(p.p[:, 2], hs, np.eye(4)[i])
                low = z.smoothstep(hs[0] - .04, hs[0] - .18, p.p[:, 2]) * .94; side = z.smoothstep(-.09, .09, p.p[:, 0])
                w *= (1 - low)[:, None]; w[:, names.index('thigh.L')] += low * side; w[:, names.index('thigh.R')] += low * (1 - side)
            else:
                w[:, names.index(fig.more[p.name][2])] = 1
            W[p.name] = w
        return [W[p.name] for p in parts]

    # ---- 6. movement ----
    def moves(self, body, fig):
        w = self.w
        return {self.GAIT: self.gait(body, fig), 'idle': w.idle(body, fig), 'attack': w.attack(body, fig), 'hit': self.hit(body, fig), 'death': self.death(body, fig)}

    def hit(self, body, fig, T=.43):
        """A dart in the right of the chest, out of this character's own stance: the shoulder is thrown back, the head whips after it."""
        N = int(round(T * mv.FPS)) + 1; t = np.arange(N) / mv.FPS; P = body.pose(N); P.R[:] = self.gait(body, fig).R[0]
        e = mv.path(t, [(0, 0), (.066, 1), (.13, .92), (.27, .25), (.36, -.06), (T, 0)]); h = mv.path(t, [(0, 0), (.04, -.25), (.10, 1), (.17, .9), (.30, -.18), (T, 0)])
        for b, k in (('spine', .26), ('ribs', .35), ('chest', .39)):
            P.add(b, mv.turn(-40 * e * k, -10 * e * k, -40 * e * k))
        P.add('neck', mv.turn(-10 * h, 8 * h, 8 * h)); P.add('head', mv.turn(-24 * h, 16 * h, 18 * h)); P.add('jaw', mv.rot(mv.X, 13 * h))
        P.add('clavicle.R', mv.turn(0, 8 * e, -34 * e)); P.add('clavicle.L', mv.turn(0, -10 * e, -10 * e)); P.add('arm.R', mv.turn(-26 * e, 0, 0)); P.add('arm.L', mv.turn(-14 * e, 0, 0))
        P.only = self.w.UPPER
        return P.solve()

    def death(self, body, fig):
        """The walker's fall, held off the road by this character's own thickness."""
        P = self.w.death(body, fig); r = fig.r
        P.lift_clear([('spine', vec(0, -.080 * r['belly'], 1.08), .02), ('ribs', vec(0, -.100 * r['chest'], 1.25), .02),
                      ('shin.L', fig.j['shin.L'], .050 * r['leg_r']), ('shin.R', fig.j['shin.R'], .050 * r['leg_r'])]
                     + [('spine', vec(*p) + vec(0, -rr[1], 0), .0) for p, rr in r['lumps']])
        return P

    def run(self, body, fig, T, stance=.36, bounce=.030, lean=52, hunch=0, high=.20, wide=.0, arms=None):
        """Both feet leave the road between steps. lean: how far the whole back is over; high: how far the heel comes up behind."""
        w = self.w; N = int(round(T * mv.FPS)); ph = np.arange(N) / N; P = body.pose(N); wave = lambda at, k=1: np.sin(2 * np.pi * k * (ph - at))
        travel = self.PACE * T
        P.move = np.column_stack([.016 * wave(.93), .012 * wave(.1, 2), -.112 + bounce * wave(stance / 2 + .125, 2)])
        tw = 11 * wave(.02 + .25); P.set('hips', mv.turn(lean * .38, 4 * wave(.93), tw))
        for n, at, yaw in (('.R', 0, -5), ('.L', .5, 6)):
            s = np.mod(ph - at, 1); sg = 1 if n == '.L' else -1
            pitch = [(0, -9), (.07, 0), (stance * .45, 0), (stance, 46), (stance + .16, 74), (.80, 30), (.93, -6), (1, -9)]
            a, f = w.step(body, n, s, stance, stance * .47, travel, pitch, yaw, 0, sg * wide, high)
            P.leg(n, a, f, (sg * .08, -1, 0), -np.clip(mv.path(s, [(0, 0), (stance * .5, 0), (stance, 34), (stance + .14, 8), (1, 0)]), 0, 60))
        nod = lean * .62 + hunch + follow(5 * wave(.3, 2), T, 4.0, .5)
        w.slump(P, nod, -4 * wave(.93), -1.9 * tw, neck=(-lean * .30 - 3 * wave(.4, 2), 4 * wave(.2), .5 * tw), head=(-lean * .34 - hunch * .7 - 4 * wave(.5, 2), 7 + 5 * wave(.15), .5 * tw))
        P.set('jaw', mv.rot(mv.X, 5 + 5 * wave(.3)))
        (arms or self.claw)(P, wave, T)
        P.stance = {'.R': (0.0, stance), '.L': (.5, stance)}
        return w.closed(P)

    def claw(self, P, wave, T):
        """Both arms out in front, snatching in turn."""
        N = P.n
        for n, sg, at in (('.R', -1, .25), ('.L', 1, .75)):
            v = wave(at); P.set('clavicle' + n, mv.turn(0, -sg * (7 + 5 * v), -sg * (14 + 8 * v)))
            self.w.reach(P, n, np.column_stack([sg * (.20 - .05 * v), -.31 - .13 * v, .02 + .10 * wave(at + .1)]), pole=(sg * .9, .3, -.45))
            P.hand(n, bend=-14 - 22 * v, roll=30); P.grip(n, 10 - 16 * v, spread=9)

    def stomp(self, body, fig, T, stance=.62, sway=.050, roll=6.0, wide=.045, yaw=17, nod=30, lift=.075, side=.42, fore=.10):
        """Heavy steps: the weight goes right over each foot, arms hang wide."""
        w = self.w; N = int(round(T * mv.FPS)); ph = np.arange(N) / N; P = body.pose(N); wave = lambda at, k=1: np.sin(2 * np.pi * k * (ph - at))
        travel = self.PACE * T; mid = stance / 2
        P.move = np.column_stack([-sway * np.cos(2 * np.pi * (ph - mid)), .012 * wave(.1, 2), -.060 + cyc(ph, [(0, -.018), (.07, -.030), (.30, .010), (.5, -.018), (.57, -.030), (.80, .010)])])
        lean = -roll * np.cos(2 * np.pi * (ph - mid - .04)); tw = 7 * np.cos(2 * np.pi * ph)
        P.set('hips', mv.turn(7, .55 * lean, tw))
        for n, at, sg in (('.R', 0, -1), ('.L', .5, 1)):
            s = np.mod(ph - at, 1)
            a, f = w.step(body, n, s, stance, mid, travel, [(0, -10), (.08, 0), (stance * .72, 0), (stance, 26), (stance + .10, 34), (.90, -4), (1, -10)], sg * yaw, 0, sg * wide, lift, weave=sg * .03)
            P.leg(n, a, f, (sg * .28, -1, 0), -np.clip(mv.path(s, [(0, 0), (stance * .72, 0), (stance, 22), (stance + .12, 4), (1, 0)]), 0, 60))
        thud = follow(cyc(ph, [(0, 0), (.08, 6), (.25, 0), (.5, 0), (.58, 6), (.75, 0)]), T, 2.2, .4)
        w.slump(P, nod + thud, .5 * lean, -1.7 * tw, neck=(-8 - .5 * thud, 2, .5 * tw), head=(-nod * .42 - .6 * thud, 4 + .5 * lean, .7 * tw))
        P.set('jaw', mv.rot(mv.X, 4 + 4 * wave(.2)))
        for n, sg, at in (('.R', -1, .5), ('.L', 1, 0)):
            P.set('clavicle' + n, mv.turn(0, -sg * 3 + .3 * lean, -sg * 10))
            w.limp_arm(P, n, fore + follow(.20 * np.cos(2 * np.pi * (ph - at)), T, 1.4, .3), side + .04 * wave(at), reach=.505 * fig.r['arm'])
            P.hand(n, bend=14 + 7 * wave(at), roll=24); P.grip(n, 14 + 8 * wave(at + .2), spread=4)
        P.stance = {'.R': (0.0, stance), '.L': (.5, stance)}
        return w.closed(P)
