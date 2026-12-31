# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only
"""The zombies' bodies from the collarbones down: joints, then bones, muscles and skin laid over them.

Everything is in metres in the character's own space (feet at z 0, facing -y). The same strokes can be pressed
into any block of clay, so a coarse whole body and a fine hand come from one description and always line up.
"""
import math

import numpy as np

from zombie_clay import Clay, Ellipsoid, Tube, fbm, smax, smin, vec


def unit(v):
    return v / max(np.linalg.norm(v), 1e-9)


def flip(v, s):
    return vec(v[0] * s, v[1], v[2])


def gouge(c, pts, rad, deep=.010, rough=.003, rag=170, seed=0, lip=.0015):
    """A ragged wound along pts: a raised rim of dried skin, then flesh torn out to `deep`."""
    p = np.array([Figure.on(c, q) for q in np.asarray(pts, float)]); rad = np.asarray(rad, float)
    into = -c.gradient(p)
    c.stroke(p, float(rad.max()) * 1.35, lip)
    lo, hi = np.minimum(p, p + into * deep).min(0) - rad.max() - .01, np.maximum(p, p + into * deep).max(0) + rad.max() + .01
    sl, (x, y, z) = c.block(lo, hi)
    d = np.minimum(Tube(p, rad)(x, y, z), Tube(p + into * deep * .6, rad * .75)(x, y, z))
    X, Y, Z = np.broadcast_arrays(x, y, z)
    n = fbm(np.column_stack([X.ravel(), Y.ravel(), Z.ravel()]), rag, 4, seed, gain=.62).reshape(X.shape)
    c.d[sl] = smax(c.d[sl], -(d + n * rough), .0012).astype(np.float32)
    return p


BODY = dict(
    height=1.75, shoulders=1.0, hips=1.0, arm=1.0, leg=1.0, chest=1.0, belly=1.0, neck=1.0,
    arm_r=1.0, leg_r=1.0, hand=1.0, finger=1.0, head=1.0, stoop=0.0, droop=48.0,     # droop: how far the arms hang in the rest pose, degrees
    sink=0.0,                                                                        # how far the head is sunk between the shoulders, in metres
    deep=.24,                                                                        # half the depth of the block the coarse body is made in, in metres
    lumps=(),                                                                        # more flesh on the trunk: (centre, radii) on a 1.75 m body
)


class Figure:
    """Joint positions and the strokes that build a body on them."""
    def __init__(self, recipe):
        self.r = r = {**BODY, **recipe}
        k = r['height'] / 1.75
        sh, L, st = r['shoulders'], r['leg'], r['stoop']
        hip = .915 * L
        up = lambda z: hip + (z - .915)
        j = {}
        j['hips'] = vec(0, .012, up(.965))
        j['spine'] = vec(0, .030, up(1.075))
        j['chest'] = vec(0, .036, up(1.215))
        j['neck'] = vec(0, .044 - st * .4, up(1.470))
        j['head'] = vec(0, .004 - st, up(1.560) - r['sink'] * .6)
        j['eyes'] = vec(0, -.014 - st, up(1.632) - r['sink'])             # where the head sculpt's own zero goes
        a = math.radians(r['droop'])
        for s, n in ((1, '.L'), (-1, '.R')):
            S = vec(.176 * sh, .016, up(1.398))
            E = S + vec(math.cos(a), .03, -math.sin(a)) * .285 * r['arm']
            W = E + unit(vec(math.cos(a + .05) * .97, -.20, -math.sin(a + .05))) * .255 * r['arm']
            j['clavicle' + n] = flip(vec(.022, -.020, up(1.425)), s)
            j['arm' + n], j['fore' + n], j['hand' + n] = flip(S, s), flip(E, s), flip(W, s)
            H = vec(.090 * r['hips'], .006, up(.918))
            K = vec(.100 * r['hips'], -.006, .492 * L)
            A = vec(.106 * r['hips'], .030, .085)
            j['thigh' + n], j['shin' + n], j['foot' + n] = flip(H, s), flip(K, s), flip(A, s)
            j['toe' + n] = flip(A + vec(.012, -.128, -.060), s)
        self.j = {n: v * k for n, v in j.items()}
        self.k, self.hk = k, k * r['head']                                                # hk: size of the head
        self.j['eyes'] = self.j['eyes'] + vec(0, .026, -.205) * (k - self.hk)             # a bigger head grows up from the neck

    def face_mm(self, p):
        """Points on the body in the head sculpt's own millimetres."""
        return (p - self.j['eyes']) / self.hk * 1000

    # ---- trunk ----
    def trunk(self, c, neck=True):
        r, j, k = self.r, self.j, self.k
        ch, be, sh, hp = r['chest'], r['belly'], r['shoulders'], r['hips']
        O = j['chest'] - vec(0, .036, 1.215) * k
        P = lambda x, y, z: O + vec(x, y, z) * k
        E = lambda p, rr, rot=None: Ellipsoid(p, vec(rr) * k, rot)
        T = lambda pts, rr, **kw: Tube(pts, np.asarray(rr) * k, **kw)
        c.add(E(P(0, .014, 1.255), (.138 * ch, .100 * ch, .178)), 0)
        c.add(E(P(0, .020, 1.365), (.120 * ch, .080 * ch, .070)), .05)
        c.add(E(P(0, .024, 1.412), (.150 * sh, .046, .036)), .04)                                                                             # solid between collarbones and shoulder blades
        c.add(E(P(0, -.006, 1.398), (.150 * sh, .042, .044)), .035)
        c.add(E(P(0, .008, 1.060), (.112 * be, .076 * be, .120)), .06)
        c.add(E(P(0, .014, .960), (.142 * hp, .092, .088)), .06)
        c.add(E(P(.066 * hp, .062, .915), (.070, .060, .078)), .04, mirror=True)
        t = r.get('traps', 1.0)
        c.add(T([P(.026, .060, 1.540), P(.062, .054, 1.462), P(.122 * sh, .040, 1.430), P(.172 * sh, .022, 1.421)], np.array([.022, .025, .022, .020]) * t), .03, mirror=True)
        for p, rr in r['lumps']:
            c.add(E(P(*p), rr), .06)
        c.add(T([P(.135 * ch, .040, 1.345), P(.140 * ch, .046, 1.230), P(.100, .050, 1.090)], [.040, .036, .028]), .04, mirror=True)      # back muscle
        c.add(E(P(.085 * sh, .088, 1.345), (.052, .018, .074), (8, 0, -10)), .02, mirror=True)                                               # shoulder blade
        c.add(E(P(.072 * ch, -.062 * ch, 1.330), (.074, .026, .050), (18, 12, 14)), .025, mirror=True)                                       # chest muscle
        c.add(T([P(.016, -.044, 1.424), P(.060, -.056, 1.430), P(.118 * sh, -.036, 1.440), P(.170 * sh, .000, 1.430)], [.0085, .0075, .0075, .0085]), .012, mirror=True)
        c.add(T([P(0, -.052, 1.415), P(0, -.082 * ch, 1.335), P(0, -.088 * ch, 1.240)], [.014, .016, .013]), .02)                             # breastbone
        c.brush(P(0, -.050, 1.440), .016 * k, -.005 * k)                                                                                      # the notch above it
        c.brush(P(.075, -.030, 1.456), vec(.035, .022, .014) * k, -.012 * k, mirror=True)                                                     # hollows behind the collarbones
        g = r.get('ribs', 1.0)
        for i in range(8):                                                                                                                    # ribs under thin skin
            z = 1.375 - i * .030
            w = .138 * ch * (1 - ((z - 1.255) / .19) ** 2 * .55)
            pts = [P(.022, -.092 * ch - .004, z - .020), P(w * .62, -.080 * ch, z - .022), P(w * 1.01, -.006, z + .006), P(w * .78, .078, z + .040)]
            c.stroke([self.on(c, p) for p in pts], .0085 * k, np.array([0, .0042, .0046, .001]) * g * k, mirror=True)
        c.stroke([self.on(c, P(0, .11, z)) for z in (1.44, 1.3, 1.15, 1.0)], .012 * k, -.008 * k)
        for z in np.arange(1.0, 1.47, .031):
            c.brush(self.on(c, P(0, .11, z)), .009 * k, .0045 * k)

    @staticmethod
    def on(c, p):
        p = vec(p)[None]
        for _ in range(10):
            p = p - c.gradient(p) * np.clip(c.sample(p), -.02, .02)[:, None] * .9
        return p[0]

    # ---- arm ----
    def arm_frame(self, n):
        """Directions along the arm: (upper axis, lower axis, front of the arm, outer side) for side n."""
        S, E, W = (self.j[a + n] for a in ('arm', 'fore', 'hand'))
        u, v = unit(E - S), unit(W - E)
        f = unit(vec(0, -1, 0) - u * (vec(0, -1, 0) @ u))
        return u, v, f, unit(np.cross(u, f)) * (1 if n == '.L' else -1)

    def arm(self, c, n, thick=1.0):
        S, E, W = (self.j[a + n] for a in ('arm', 'fore', 'hand'))
        u, v, f, o = self.arm_frame(n)
        if o[2] < 0:
            o = -o                                                                    # outer side is the upper one when the arm hangs
        L1, L2 = np.linalg.norm(E - S), np.linalg.norm(W - E)
        q = self.r['arm_r'] * self.k * thick
        T = lambda pts, rr, **kw: Tube(pts, np.asarray(rr) * q, **kw)
        c.add(T([S - u * .01, S + u * L1 * .5, E], [.033, .029, .028]), .02)
        c.add(T([S + o * .012 - u * .012, S + u * L1 * .20 + o * .018, S + u * L1 * .46 + o * .008], [.038, .035, .014]), .02)                 # shoulder cap
        c.add(T([S + u * L1 * .18 + f * .010, S + u * L1 * .56 + f * .017 * q, E - u * L1 * .08 + f * .012], [.017, .0235, .012]), .012)     # biceps
        c.add(T([S + u * L1 * .16 - f * .010, S + u * L1 * .46 - f * .016 * q, E - u * L1 * .10 - f * .015], [.019, .0235, .013]), .012)     # triceps
        c.add(Ellipsoid(E - f * .021 * q, np.full(3, .0145 * q)), .012)                                                                       # elbow
        for s in (1, -1):
            c.add(Ellipsoid(E + o * s * .024 * q, np.full(3, .013 * q)), .014)
        d = unit(f - v * (f @ v))
        c.add(T([E, E + v * L2 * .27, E + v * L2 * .66, W], [.0265, .0315, .0235, .0185], flat=(np.cross(v, o), .86)), .016)
        c.add(T([E - u * L1 * .12 + o * .013, E + v * L2 * .20 + o * .015 + d * .008, E + v * L2 * .62 + o * .004], [.011, .0195, .009]), .012)
        c.add(T([E - o * .014, E + v * L2 * .24 - o * .013 + d * .004, E + v * L2 * .70 - o * .005], [.014, .0205, .010]), .012)
        c.add(T([E - f * .020 * q, E + v * L2 * .5 - d * .016 * q, W - d * .009 * q], [.009, .0085, .0095]), .008)                              # the bone along the back of the forearm
        c.add(Ellipsoid(W - v * .008 - d * .014 * q - o * .010 * q, np.full(3, .0085 * q)), .006)
        for a in (-.4, 0, .45):                                                                                                               # cords inside the wrist
            c.stroke([self.on(c, W - v * L2 * .45 + d * .02 + o * a * .02), self.on(c, W - v * L2 * .2 + d * .02 + o * a * .018), self.on(c, W + d * .02 + o * a * .015)],
                     .0032 * q, np.array([0, .0022, .0024]) * q)

    # ---- hand ----
    def hand_frame(self, n, roll=0.0, bend=0.0, drift=0.0):
        """(along the fingers, out of the back of the hand, towards the thumb). Rest pose: palm facing the thigh, turned back a little."""
        u, v, f, o = self.arm_frame(n)
        s = 1 if n == '.L' else -1
        thumb = unit(vec(0, -1, 0) - v * (vec(0, -1, 0) @ v))
        back = unit(np.cross(thumb, v)) * s
        if back[0] * s < 0:
            back = -back
        a = math.radians(roll)
        back, thumb = back * math.cos(a) + thumb * math.sin(a), thumb * math.cos(a) - back * math.sin(a)
        b = math.radians(bend)
        v, back = v * math.cos(b) - back * math.sin(b), back * math.cos(b) + v * math.sin(b)
        d = math.radians(drift)
        v, thumb = v * math.cos(d) + thumb * math.sin(d), thumb * math.cos(d) - v * math.sin(d)
        return unit(v), unit(back), unit(thumb)

    FINGERS = {            # knuckle along and across the palm, three bone lengths, radius, spread
        'index': (.094, .031, (.044, .026, .021), .0088, 7), 'middle': (.098, .010, (.049, .030, .022), .0091, 1),
        'ring': (.093, -.012, (.045, .028, .022), .0086, -6), 'pinky': (.084, -.032, (.036, .021, .019), .0074, -15),
    }

    def hand(self, c, n, curl, roll=0.0, bend=0.0, drift=0.0, thumb=(28, 18, 22), missing=()):
        """curl: per finger, the bend of its three joints in degrees. Leaves the joint places in self.j."""
        W = self.j['hand' + n]
        q = self.r['hand'] * self.k
        x, b, t = self.hand_frame(n, roll, bend, drift)
        P = lambda along, across, up=0.0: W + (x * along + t * across + b * up) * q
        palm = c
        w = self.r['arm_r'] * self.k
        palm.add(Tube([W - x * .012, P(.022, 0), P(.050, 0)], [.0185 * w, .020 * q, .020 * q], flat=(b, .72)), .010)
        for (a, y, _, rr, _), r0 in zip(self.FINGERS.values(), (.0125, .0125, .012, .011)):
            palm.add(Tube([P(.012, y * .42, .001), P(a * .55, y * .80, .004), P(a, y, .002)], np.array([.012, r0, r0 * .93]) * q, flat=(b, .86)), .010)
        palm.add(Tube([P(.016, .012, -.006), P(.040, .028, -.010), P(.062, .037, -.010)], np.array([.013, .0165, .011]) * q), .010)              # ball of the thumb
        palm.add(Tube([P(.018, -.016, -.006), P(.050, -.029, -.007), P(.076, -.031, -.005)], np.array([.012, .0135, .009]) * q), .010)
        palm.brush(P(.060, -.002, -.020), .022 * q, -.0055 * q)
        fing = palm.copy(); fing.d[:] = .25
        self.nails, f = getattr(self, 'nails', []), self.r['finger']
        for name, (a, y, bones, rr, spread) in self.FINGERS.items():
            keep = 3 - dict(missing).get(name, 0)
            sp = math.radians(spread * self.r.get('splay', 1.0))
            d0 = unit(x * math.cos(sp) + t * math.sin(sp))
            p, ang, pts, rad, dirs = P(a, y), 0.0, [P(a - .016, y * .93, -.001)], [rr * 1.02], []
            pts.append(p); rad.append(rr * 1.14)
            for i, ln in enumerate(bones[:keep]):
                ang += math.radians(curl[name][i])
                d = unit(d0 * math.cos(ang) - b * math.sin(ang))
                e = p + d * ln * q * f
                pts += [p + (e - p) * .5, e]
                rad += [rr * (.90 - .07 * i), rr * ((1.02, .90, .62)[i])]
                dirs.append((p, e, d))
                self.j[f'{name}{i + 1}{n}'] = p
                p = e
            self.j[f'{name}4{n}'] = p
            fing.add(Tube(pts, np.array(rad) * q, n=len(pts) * 5), .0008)
            if keep == 3:
                p0, e, d = dirs[-1]
                up = unit(b * math.cos(ang) + d0 * math.sin(ang))
                self.nails.append((e - d * .0055 * q + up * rr * .60 * q, d, up, rr * q))
        # thumb: turned to face across the palm
        a1, a2, a3 = (math.radians(v) for v in thumb)
        side = unit(t * .80 - b * .42)
        p, pts, rad, dirs = P(.024, .022, -.006), [], [], []
        ang = math.radians(52)
        for i, (ln, dd) in enumerate(((.046, 0), (.036, a2), (.030, a3))):
            ang -= dd if i else 0
            d = unit(x * math.cos(ang + (a1 - .49) * (1 if i == 0 else 1)) + side * math.sin(ang + (a1 - .49)))
            e = p + d * ln * q * (f if i else 1)
            pts += [p, p + (e - p) * .5]; rad += [(.0125, .0108, .0098)[i], (.0112, .0092, .0090)[i]]
            dirs.append((p, e, d)); self.j[f'thumb{i + 1}{n}'] = p; p = e
        pts.append(p); rad.append(.0062); self.j[f'thumb4{n}'] = p
        fing.add(Tube(pts, np.array(rad) * q, n=30), .0008)
        up = unit(np.cross(dirs[-1][2], unit(np.cross(dirs[-1][2], b)))) * -1
        self.nails.append((p - dirs[-1][2] * .006 * q + up * .0055 * q, dirs[-1][2], up, .0098 * q))
        c.d = smin(palm.d, fing.d, .0075 * q)
        for name, (a, y, _, rr, _) in self.FINGERS.items():                                                                                     # cords and knuckles
            c.stroke([self.on(c, P(.012, y * .35, .02)), self.on(c, P(a * .55, y * .78, .02)), self.on(c, P(a * .95, y, .02))], .0026 * q, np.array([.0004, .0021, .0024]) * q)
            c.brush(self.on(c, P(a + .001, y, .02)), .0065 * q, .0022 * q)
        for (a, y), (a2_, y2) in zip([(.05, .022), (.05, .001), (.05, -.020)], [(.085, .021), (.088, -.001), (.082, -.022)]):
            c.stroke([self.on(c, P(a, y, .02)), self.on(c, P(a2_, y2, .02))], .0045 * q, -.0028 * q)
        for p, d, up, rr in self.nails[-5:]:
            c.add(Ellipsoid(p + d * rr * .28, vec(rr * .60, rr * 1.12, rr * .22), np.column_stack([unit(np.cross(d, up)), d, up])), .0009)
        return x, b, t

    # ---- leg ----
    def leg(self, c, n, thick=1.0):
        H, K, A = (self.j[a + n] for a in ('thigh', 'shin', 'foot'))
        s = 1 if n == '.L' else -1
        q = self.r['leg_r'] * self.k * thick
        u, v = unit(K - H), unit(A - K)
        f, o = vec(0, -1, 0), vec(s, 0, 0)
        L1, L2 = np.linalg.norm(K - H), np.linalg.norm(A - K)
        T = lambda pts, rr, **kw: Tube(pts, np.asarray(rr) * q, **kw)
        c.add(T([H + vec(0, 0, .03), H + u * L1 * .45, K], [.066, .056, .041]), .03)
        c.add(T([H + u * L1 * .18 + f * .022 * q, H + u * L1 * .52 + f * .028 * q, K - u * L1 * .10 + f * .018 * q], [.040, .038, .019]), .02)
        c.add(T([H + u * L1 * .22 + o * .028 * q, H + u * L1 * .55 + o * .025 * q, K - u * L1 * .09 + o * .017 * q], [.032, .034, .017]), .02)
        c.add(Ellipsoid(K - u * L1 * .12 + (f * .014 - o * .023) * q, np.full(3, .024 * q)), .02)
        c.add(T([H + u * L1 * .2 - f * .030 * q, H + u * L1 * .55 - f * .027 * q, K - u * .02 - f * .021 * q], [.042, .037, .019]), .02)
        c.add(T([H + vec(-s * .035, 0, -.02), H + u * L1 * .45 - o * .030 * q], [.042, .028]), .03)
        c.add(Ellipsoid(K + f * .031 * q, vec(.024, .014, .029) * q), .020)                                                                   # kneecap
        c.add(Ellipsoid(K + v * .058 * q + f * .023 * q, np.full(3, .0125 * q)), .022)
        c.add(T([K, K + v * L2 * .38, A], [.037, .030, .0215]), .02)
        c.add(T([K - (f * .018 + o * .014) * q, K + v * L2 * .27 - (f * .030 + o * .014) * q, K + v * L2 * .56 - (f * .016 + o * .006) * q], [.022, .029, .014]), .014)
        c.add(T([K - (f * .018 - o * .014) * q, K + v * L2 * .24 - (f * .028 - o * .015) * q, K + v * L2 * .50 - (f * .016 - o * .008) * q], [.021, .026, .013]), .014)
        c.add(T([K + v * L2 * .55 - f * .024 * q, A - f * .029 * q + vec(0, 0, .015), A - f * .033 * q - vec(0, 0, .035)], [.013, .0075, .012]), .012)
        c.stroke([self.on(c, K + v * L2 * a + f * .04 - o * .006) for a in (.18, .5, .85)], .006 * q, .003 * q)                                   # shin
        c.add(Ellipsoid(A + vec(s * .0205, .004, -.004) * q, np.full(3, .0115 * q)), .016)
        c.add(Ellipsoid(A + vec(-s * .021, -.004, .005) * q, np.full(3, .0125 * q)), .016)

    def foot(self, c, n):
        """A bare foot, a little splayed."""
        A = self.j['foot' + n]
        s = 1 if n == '.L' else -1
        q = self.k * self.r.get('foot', 1.0)
        P = lambda x, y, z: A + vec(s * x, y, 0) * q + vec(0, 0, z * q - A[2] + .085 * q * 0)
        T = lambda pts, rr, **kw: Tube(pts, np.asarray(rr) * q, **kw)
        c.add(Ellipsoid(P(-.001, .036, .032), vec(.0285, .032, .032) * q), .018)
        c.add(T([P(0, -.004, .066), P(-.003, -.050, .052), P(-.004, -.100, .034)], [.027, .026, .018], flat=((0, .4, .9), .82)), .016)
        c.add(Ellipsoid(P(.006, -.018, .034), vec(.027, .056, .030) * q), .016)                                      # the middle of the foot
        c.add(T([P(.012, .030, .018), P(.024, -.040, .017), P(.032, -.100, .017)], [.016, .0165, .015]), .014)
        c.add(T([P(-.022, -.060, .030), P(-.024, -.108, .021)], [.015, .017]), .014)
        c.add(Ellipsoid(P(.002, -.112, .021), vec(.041, .026, .017) * q), .014)
        for x0, x1, y1, rr in ((-.024, -.023, -.182, .0130), (-.006, -.003, -.184, .0088), (.009, .013, -.176, .0082), (.022, .027, -.164, .0078), (.033, .040, -.148, .0078)):
            m = (y1 - .118) / 2
            c.add(T([P(x0, -.112, .020), P((x0 + x1) / 2, m, .023), P(x1, y1 + .004, .0125)], [rr * 1.05, rr, rr * .92]), .005)
            c.stroke([self.on(c, P(x0 * .4, -.040, .07)), self.on(c, P(x0 * .8, -.085, .06)), self.on(c, P(x0, -.115, .05))], .0042 * q, np.array([0, .0016, .0014]) * q)
        c.soften(2)
        sl, (x, y, z) = c.block(A - .3, A + .3)
        c.d[sl] = np.maximum(c.d[sl], .0015 - z)

    def shoe(self, c, n, boot=0.0):
        """A laced leather shoe on the foot of side n; boot raises the ankle, in metres."""
        A = self.j['foot' + n]
        s = 1 if n == '.L' else -1
        q = self.k * self.r.get('foot', 1.0)
        P = lambda x, y, z: vec(A[0] + s * x * q, A[1] + y * q, z * q)
        T = lambda pts, rr, **kw: Tube(pts, np.asarray(rr) * q, **kw)
        top = .100 + boot
        c.add(Ellipsoid(P(-.001, .030, .050), vec(.0345, .040, .046) * q), .012)                                     # heel cup
        c.add(T([P(0, .012, top * .86), P(.001, -.045, .064), P(.004, -.105, .044), P(.005, -.150, .034)], [.034, .034, .030, .024]), .014)
        c.add(T([P(.012, .030, .034), P(.020, -.045, .032), P(.022, -.110, .030), P(.012, -.165, .028)], [.024, .024, .025, .020]), .014)
        c.add(T([P(-.014, .025, .034), P(-.016, -.050, .032), P(-.018, -.110, .030), P(-.006, -.165, .028)], [.022, .021, .025, .020]), .014)
        c.add(Ellipsoid(P(.004, -.160, .030), vec(.036, .038, .024) * q), .012)                                      # toe cap
        c.add(T([P(0, .012, .060), P(0, .010, top)], [.037, .038]), .012)
        c.carve(T([P(0, .008, top - .030), P(0, .006, top + .06)], [.027, .034]), .004)                               # where the foot goes in
        ring = [P(.034 * math.cos(a), .010 + .037 * math.sin(a), top - .001 + .004 * math.sin(a)) for a in np.linspace(0, 2 * math.pi, 13)]
        c.add(T(ring, .0042), .003)                                                                                   # padded rim
        c.stroke([P(-.030, -.128, .052), P(.004, -.140, .062), P(.036, -.126, .052)], .003 * q, -.0016 * q)           # toe cap seam
        for d in (-.092, -.100, -.111):                                                                               # creases where the foot bends
            c.stroke([self.on(c, P(-.030, d - .004, .050)), self.on(c, P(.004, d, .075)), self.on(c, P(.036, d + .004, .048))], .0032 * q, np.array([-.0006, -.0024, -.0006]) * q, sharp=True)
        for i in range(4):                                                                                            # laces over the tongue
            y, z = -.026 - .016 * i, .102 - .0095 * i
            pts = [self.on(c, P(-.017, y - .004, z)), self.on(c, P(.001, y, z + .012)), self.on(c, P(.019, y + .004, z))]
            c.add(T([v + vec(0, -.0005, .0012) for v in pts], .0024), .0012)
        for x in (-.021, .023):
            c.stroke([self.on(c, P(x, -.018, .098)), self.on(c, P(x * 1.05, -.050, .080)), self.on(c, P(x * .9, -.084, .066))], .0028 * q, .0016 * q)
        out = [(0, .072, .034), (0, .030, .036), (.006, -.045, .034), (.010, -.110, .046), (.007, -.160, .038), (.005, -.186, .022)]
        sole = Clay(A - [.09, .26, .09], A + [.09, .12, .06], c.h)
        for (x0, y0, w0), (x1, y1, w1) in zip(out, out[1:]):
            for t in np.linspace(0, 1, 5):
                x, y, w = x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, w0 + (w1 - w0) * t
                sole.add(Ellipsoid(P(x, y, .0), vec(w, max(w * .8, .014), .5) * q), .004)
        sl, (x, y, z) = c.block(sole.lo, sole.lo + (sole.n - 1) * sole.h)
        X, Y, Z_ = np.meshgrid(x.ravel(), y.ravel(), z.ravel(), indexing='ij')
        d = sole.sample(np.column_stack([X.ravel(), Y.ravel(), Z_.ravel()])).reshape(X.shape).astype(np.float32)
        thick = np.where(Y > A[1] - .020 * q, .0, .009 * q)                                                           # the heel block, then the arch
        slab = np.maximum(d, np.maximum(Z_ - .019 * q, thick - Z_ - .0 * X)).astype(np.float32)
        front = np.maximum(d, np.maximum(Z_ - .019 * q, .0005 - Z_)).astype(np.float32)
        slab = np.where(Y < A[1] - .075 * q, front, slab).astype(np.float32)
        c.d[sl] = smin(c.d[sl], slab, .0015)
        c.d[sl] = np.maximum(c.d[sl], .0005 - Z_).astype(np.float32)

    def whole(self, voxel=.006, arms=True, legs=True, shoes=()):
        """The coarse body: what the clothes hang on and what the skeleton's pull is worked out in."""
        top = self.j['neck'][2] + .06
        x, y = max(.72 * self.k, self.j['hand.L'][0] + .14 * self.k * self.r['hand']), self.r['deep']
        c = Clay((-x, -y, -.01), (x, y, top), voxel)
        self.trunk(c)
        for n in ('.L', '.R'):
            if legs:
                self.leg(c, n)
                (self.shoe if n in shoes else self.foot)(c, n)
            if arms:
                self.arm(c, n)
                W, v = self.j['hand' + n], self.arm_frame(n)[1]
                c.add(Tube([W, W + v * .05 * self.k, W + v * .13 * self.k], np.array([.022, .042, .034]) * self.k * self.r['hand']), .012)
        return c
