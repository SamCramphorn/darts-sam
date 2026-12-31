# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only
"""The zombies' heads: skull first, then muscle, skin, damage and hair.

Coordinates here are millimetres from the point between the pupils: x to the character's left, -y the front,
z up. The crown is at z 115 and a closed chin at z -117, an adult man's head. place() moves it onto the body.
"""
import math

import numpy as np

from zombie_clay import Clay, Ellipsoid, Tube, euler, fbm, smax, smin, spline, vec

MM = 1e-3
JAW_PIVOT = vec(0, 4, -14)       # the hinge just in front of the ears


def m(*v):
    return np.array(v, dtype=np.float64) * MM


def ell(c, r, rot=None):
    return Ellipsoid(m(*c), m(*r) if np.ndim(r) else np.full(3, r * MM), rot)


def tube(pts, r, **k):
    return Tube(np.asarray(pts, float) * MM, np.asarray(r, float) * MM, **k)


class Head:
    """Builds one head from a recipe (see HEAD below for the keys)."""
    def __init__(self, recipe, voxel=1.2):
        self.r = r = {**HEAD, **recipe}
        self.rng = np.random.default_rng(r['seed'])
        self.voxel = voxel * MM
        self.open = r['jaw_open']
        side, behind = r['room']                                                            # thick shoulders need more, or the block's walls cut them off flat
        self.c = Clay(m(-side, -150, -r['neck_len'] - r['below']), m(side, behind, 140), self.voxel)

    def jaw(self, *p):
        """Where a point of the closed jaw goes when the mouth hangs open."""
        return euler(self.open) @ (vec(*p) - JAW_PIVOT) + JAW_PIVOT

    def jaws(self, pts):
        return [self.jaw(*p) for p in pts]

    def snap(self, pts, n=None):
        """Points in mm moved onto the surface as it is now, so creases and cuts always land in the skin."""
        p = np.asarray(pts, float)
        q = spline(p, n or 1 + 5 * (len(p) - 1)) * MM
        for _ in range(8):
            q = q - self.c.gradient(q) * np.clip(self.c.sample(q), -.01, .01)[:, None] * .9
        return q

    def crease(self, pts, width, depth, sharp=True):
        """A line on the skin: depth in mm (negative cuts, positive raises), one number or one per point."""
        q = self.snap(pts)
        d = np.broadcast_to(np.asarray(depth, float), (len(pts),))
        d = np.interp(np.linspace(0, 1, len(q)), np.linspace(0, 1, len(pts)), d)
        self.c.stroke(q, width * MM, d * MM, sharp=sharp, n=len(q))

    def dab(self, at, r, s):
        self.c.brush(self.snap([at, at], 2)[0], m(*r) if np.ndim(r) else r * MM, s * MM)

    # ---- forms ----
    def skull(self):
        c, r = self.c, self.r
        g = r['gaunt']
        c.add(ell((0, 12, 28), (73, 95, 86)), 0)
        c.add(ell((0, 40, 34), (76, 68, 74)), .02)
        c.add(ell((0, -36, 42), (60, 54, 52)), .022)
        c.add(ell((0, -46, -30), (48, 43, 46)), .02)                                     # upper jaw
        c.add(ell((17, -62, -38), (19, 26, 27), (0, 0, -14)), .014, mirror=True)         # either side of the nose
        c.add(ell((50, -36, -2), (17, 34, 26)), .02, mirror=True)                        # temple muscle
        c.add(ell((0, -14, -40), (50, 48, 52)), .02)                                     # solid behind the face
        b = r['brow']
        c.add(tube([(55, -61, 6), (47, -77, 14), (31, -88, 18.5), (13, -92, 15.5), (0, -90, 13)], [6, 8.2 * b, 9.8 * b, 9.6 * b, 8.5]), .013, mirror=True)
        z = r['cheekbone']
        c.add(tube([(26, -78, -25), (41, -75, -23), (54, -62, -18), (62, -40, -12), (66, -14, -8), (67, 6, -6)],
                   [9, 11 * z, 10.5 * z, 7.5 * z, 5, 4]), .02, mirror=True)
        c.brush(m(64, -44, 22), m(13, 20, 18), -.0042 * g, mirror=True)                  # hollow temples
        c.brush(m(0, 100, -38), m(60, 30, 25), -.006)                                    # under the back of the skull

    def jawbone(self):
        c, r = self.c, self.r
        w = r['jaw_width']
        J = self.jaw
        c.add(tube(self.jaws([(61, 2, -18), (57 * w, 2, -46), (51 * w, -10, -72), (35 * w, -48, -93), (15, -77, -104), (0, -83, -106)]),
                   [7, 9, 10.5, 9.5, 10, 11]), .014, mirror=True)
        c.add(Ellipsoid(J(0, -80, -99) * MM, m(17, 13, 14), (self.open, 0, 0)), .014)
        c.add(Ellipsoid(J(0, -40, -84) * MM, m(38 * w, 44, 17), (self.open + 8, 0, 0)), .016)
        c.add(tube([(61, -30, -14), J(56 * w, -18, -42), J(51 * w, -16, -70)], [9, 13, 11], flat=((1, 0, 0), .75)), .016, mirror=True)
        lo = J(44, -48, -78)
        c.add(tube([(45, -52, -30), (vec(45, -50, -30) + lo) / 2 + vec(1.5, 0, 0), lo], [12, 12, 11], flat=((.86, -.5, 0), .6)), .016, mirror=True)  # cheek wall
        mid = (vec(0, -64, -56) + J(0, -60, -78)) / 2
        c.add(ell(mid, (32, 30, 25 + self.open * .5)), .015)                             # the muzzle round the teeth
        c.brush((vec(50, -56, -40) + J(48, -50, -62)) / 2 * MM, m(11, 17, 17), -.0060 * r['gaunt'], mirror=True)

    def eyes(self):
        c, r = self.c, self.r
        k = r['socket']
        c.carve(ell((33, -97, 0), (20.5 * k, 24, 16 * k), (0, 12, 14)), .010, mirror=True)
        self.eye = {}
        for s, (up, low, drop) in ((1, r['lids'][0]), (-1, r['lids'][1])):                # open above the pupil, open below, droop of the outer corner
            e = self.eye[s] = vec(31.5 * s, -69.5, -1)
            c.add(ell(e, 14.0), .004)
            c.add(tube([(17 * s, -79, -2), (24 * s, -82.5, up + 4.5), (34 * s, -81.5, up + 5), (46 * s, -72, 2 - drop)], [2, 2.7, 2.9, 2]), .006)
            c.add(tube([(17 * s, -79, -5), (26 * s, -81.5, -low - 4), (36 * s, -80, -low - 4), (46 * s, -72, -2 - drop)], [2, 2.8, 3, 2]), .006)
            c.carve(ell(e + vec(.5 * s, -15, (up - low) / 2), (13.8, 15.2, (up + low) / 2), (0, s * drop * 1.6, 0)), .0018)
            self.crease([(18 * s, -84, up + 3), (27 * s, -88, up + 8), (38 * s, -86, up + 8), (48 * s, -72, up + 1 - drop)], 2.0, [0, -2.2, -2.2, 0])
            self.crease([(16 * s, -84, -low - 3), (27 * s, -88, -low - 9), (39 * s, -84, -low - 9), (50 * s, -72, -low - 3)], 2.2, [-1, -2.6, -2.4, 0])
            self.crease([(17 * s, -86, -low - 9), (28 * s, -88, -low - 15), (42 * s, -82, -low - 14)], 2.4, [-.8, -1.8, 0])
            h = r['hollow']
            self.crease([(17 * s, -86, 8), (26 * s, -86, 11.5), (37 * s, -82, 11), (47 * s, -70, 6)], 4.2, np.array([-2.5, -4.6, -4.6, -1.5]) * h, sharp=False)   # sunk above the lid
            self.crease([(16 * s, -86, -10), (24 * s, -86, -15), (36 * s, -83, -15.5), (47 * s, -72, -11)], 4.6, np.array([-3.5, -4.4, -3.8, -1]) * h, sharp=False)  # and below it

    def nose(self):
        c, r = self.c, self.r
        n, bend = r['nose'], r['nose_bend']
        c.add(tube([(0, -88, 12), (bend * .5, -98, -4), (bend, -108 * n, -19), (bend * .8, -112 * n, -31)], [6.5, 6.4, 7, 8]), .010)
        c.add(ell((bend * .8, -110.5 * n, -34), (8.5, 9, 7.5)), .006)
        c.add(tube([(8, -104, -33), (13.5, -99, -36), (14.5, -92, -40)], [5, 5.5, 4.5]), .007, mirror=True)
        c.add(tube([(0, -107, -41), (0, -98, -45), (0, -94, -52)], [3, 4, 6]), .007)
        c.carve(tube([(6.8, -108, -45.5), (6.8, -100, -40), (5, -90, -32)], [3, 3.6, 3]), .002, mirror=True)
        for s in (1, -1):
            self.crease([(13 * s, -99, -27), (19 * s, -93, -35), (17 * s, -92, -44)], 2.2, [0, -2.4, -1.5])

    def mouth(self):
        c, r = self.c, self.r
        J = self.jaw
        L, R = r['sneer']                                                                # lifts the upper lip off the teeth, left and right
        up = [(-27, -78, -65), (-15, -91, -59.5 + R), (-5, -95.5, -57.5 + R * .6), (0, -96, -58.5 + (L + R) * .25), (5, -95.5, -57.5 + L * .6), (15, -91, -59.5 + L), (27, -78, -65)]
        q = r['lip_drop']
        lo = [vec(-27, -77, -67), J(-14, -88, -74 - q), J(0, -92.5, -76 - q), J(14, -88, -74 - q), vec(27, -77, -67)]
        self.lip_top, self.lip_low = np.array(up, float), np.array(lo, float)
        c.add(tube(up, np.array([2.2, 3.0, 3.3, 3.2, 3.3, 3.0, 2.2]) * r['lip']), .007)
        c.add(tube(lo, np.array([2.2, 3.2, 3.5, 3.2, 2.2]) * r['lip']), .007)
        top, bot = self.lip_top[3][2] - 2.2, self.lip_low[2][2] + 2.6
        mid, half = (top + bot) / 2, max((top - bot) / 2, 1.0)
        self.mouth_mid, self.mouth_half = mid, half
        c.carve(ell((0, -88, top - half * .62), (25, 28, half * .62), (self.open * .3, 0, 0)), .0025)
        c.carve(ell((0, -88, mid - half * .08), (19.5, 28, half * .95), (self.open * .5, 0, 0)), .0025)
        c.carve(ell((0, -54, mid + 1), (25.5, 32, half + 7), (self.open * .5, 0, 0)), .004)
        n = 9
        for i in range(n):                                                               # lips dried until they split
            t = (i + .5 + self.rng.uniform(-.3, .3)) / n
            for line, dz in ((self.lip_top, 1), (self.lip_low, -1)):
                q = spline(line, 41)[int(t * 40)]
                self.crease([q + [0, -3, -3.2 * dz], q + [0, -4, 0], q + [0, -2, 5.5 * dz]], .9, [-1.7, -1.5, 0])
        for s in (1, -1):
            self.crease([(17 * s, -96, -34), (26 * s, -88, -50), (32 * s, -78, -66), J(32 * s, -70, -80)], 3.6, [-1, -4.0, -3.4, 0], sharp=False)
            self.crease([(29 * s, -78, -64), J(28 * s, -76, -80), J(24 * s, -78, -92)], 2.2, [-1.5, -2.4, 0])
            self.crease([(4 * s, -97, -44), (4.5 * s, -98, -54)], 1.6, .8, sharp=False)

    def ears(self):
        c, r = self.c, self.r
        for side, keep in ((1, r['ears'][0]), (-1, r['ears'][1])):
            if keep <= 0:
                c.add(ell((73 * side, 14, -4), (6, 11, 16)), .008)
                c.carve(ell((80 * side, 10, -4), (6, 4, 5)), .002)
                continue
            o = vec(72 * side, 8, -4)
            eu, ev = vec(.52 * side, .85, -.06), vec(.10 * side, .16, .98)
            P = lambda u, v, lift=0: o + eu * u + ev * v + vec(.85 * side, -.5, 0) * lift
            c.add(tube([P(3, -16), P(7, 0), P(8, 16)], [6, 9, 8], flat=((.85 * side, -.5, 0), .45)), .005)
            rim = [(-3, 3, 1), (-7, 13, 2), (-3, 24, 2.5), (7, 30, 2.5), (18, 25, 2.5), (22, 11, 2.5), (18, -5, 2), (10, -19, 1), (2, -29, 1), (-5, -26, 0), (-6, -15, 0)]
            rim = rim[:max(4, round(len(rim) * keep))]
            c.add(tube([P(*q) for q in rim], [2.4] + [2.9] * (len(rim) - 2) + [3.2]), .0032)
            if keep >= 1:
                c.add(Ellipsoid(P(2, -24, 0) * MM, m(3.5, 7, 7)), .004)
            c.add(tube([P(4, 18, 1.5), P(13, 10, 1.5), P(12, -6, 1.5), P(3, -14, 1)], [1.6, 2.6, 2.4, 2]), .003)
            c.carve(Ellipsoid(P(3, 0, 4) * MM, m(5, 7, 9), (0, 0, -30 * side)), .003)

    def neck(self):
        c, r = self.c, self.r
        L, t = r['neck_len'], r['neck_thick']
        self.neck_base = vec(0, 26, -L)
        c.add(tube([(0, 26, -30), (0, 22, -80), (0, 22, -L * .7), (0, 27, -L - 20)], np.array([50, 45, 46, 54]) * t), .02)
        c.add(tube([(58, 24, -28), (47, 6, -78), (29, -17, -L * .74), (12, -31, -L + 2)], np.array([8, 10, 9.5, 5]) * t), .011, mirror=True)   # the cords from ear to breastbone
        c.add(tube([(0, -22, -88), (0, -30, -L * .62), (0, -27, -L + 4)], np.array([13, 12, 11]) * t), .014)                                     # windpipe
        c.add(ell((0, -40 * t, -L * .60), (7.5, 8, 9)), .007)
        c.add(tube([(26, 62, -46), (40, 54, -L * .6), (70, 45, -L + 4), (108, 37, -L - 6)], np.array([16, 17, 16, 15]) * t), .02, mirror=True)
        for x0, x1 in ((8, 16), (-9, -20), (16, 30)):                                                                                             # tendons under loose skin
            c.stroke(np.array([(x0, -38, -100), (x1 * .8, -36, -L * .72), (x1, -32, -L + 14)]) * MM, .0035, [.0005, .0028, .001])

    # ---- age and rot ----
    def skin(self):
        c, r, J = self.c, self.r, self.jaw
        a, rng = r['age'], self.rng
        c.warp_noise(.0011 * a, 34, seed=r['seed'], octaves=2)
        c.warp_noise(.00040 * a, 150, seed=r['seed'] + 2, octaves=2)                       # leathery
        for z in (34, 43, 51, 60):                                                        # forehead lines
            o = rng.uniform(-2, 2, 5)
            self.crease([(-40, -70, z - 5 + o[0]), (-20, -86, z + o[1]), (0, -90, z - 2.5 + o[2]), (20, -86, z + o[3]), (40, -70, z - 5 + o[4])], 1.9, np.array([0, -1.7, -1.3, -1.8, 0]) * a)
        for x in (5.5, -6.5):                                                             # the frown
            self.crease([(x, -98, 12), (x * 1.3, -97, 23), (x * 1.1, -92, 32)], 2.2, np.array([-.8, -2.8, 0]) * a)
        for s in (1, -1):
            for dz, ln in ((8, 13), (2, 17), (-4, 16), (-10, 13)):                        # crow's feet
                self.crease([(48 * s, -72, dz * .4 - 1), (54 * s, -64, dz * .8), (60 * s, -64 + ln, dz * 1.6)], 1.5, np.array([-.3, -1.5, 0]) * a)
            for k in range(4):                                                            # slack folds in the hollow cheeks
                x = 37 + k * 5.5
                self.crease([(x * s, -76 + k * 8, -32), J((x + 3) * s, -66 + k * 9, -56), J((x - 1) * s, -60 + k * 9, -82)], 2.0, np.array([0, -1.9, -.2]) * a)
            for k in range(4):                                                            # lines above the lip
                self.crease([((4 + k * 6) * s, -98 + k * 3, -45), ((3 + k * 6) * s, -99 + k * 3, -55)], 1.1, -.9 * a)
            for k in range(3):                                                            # under the chin
                self.crease([J(12 * s + k * 9 * s, -70 + k * 9, -112), J(20 * s + k * 9 * s, -44 + k * 9, -106)], 2.0, -1.4 * a)

    def wounds(self):
        """Torn cheek, eaten nose, split scalp: ragged holes with a lip of raised, dried skin round them."""
        c = self.c
        self.cuts = []                                                                   # kept for the paint: (points, radii) in mm
        for i, w in enumerate(self.r['wounds']):
            rad, depth = np.asarray(w['r'], float), w.get('lip', .0018)
            pts = np.array([self.snap([q, q], 2)[0] / MM for q in w['at']]) if w.get('snap', True) else np.asarray(w['at'], float)
            self.cuts.append((pts, rad))
            inward = -c.gradient(pts * MM)
            c.stroke(pts * MM, float(rad.max()) * 1.35 * MM, depth)
            t = Tube(pts * MM, rad * MM)
            deep = Tube(pts * MM + inward * w.get('deep', 0) * MM, rad * .92 * MM)
            pad = .012
            sl, (x, y, z) = c.block(np.minimum(t.lo, deep.lo) - pad, np.maximum(t.hi, deep.hi) + pad)
            d = t(x, y, z)
            if w.get('deep'):
                for f in np.linspace(.3, 1, 3):
                    d = np.minimum(d, Tube(pts * MM + inward * w['deep'] * f * MM, rad * (1 - .08 * f) * MM)(x, y, z))
            X, Y, Z = np.broadcast_arrays(x, y, z)
            p = np.column_stack([X.ravel(), Y.ravel(), Z.ravel()])
            d = d + (fbm(p, w.get('rag', 190), 4, seed=self.r['seed'] + 40 + i, gain=.62) * w.get('rough', 3.0) * MM).reshape(d.shape)
            c.d[sl] = smax(c.d[sl], -d, .0012)

    # ---- teeth, gums, tongue, eyes: their own pieces ----
    def arch(self, a, low=False):
        """A point on the dental arch at angle a (0 = front), and the outward direction."""
        w, d, y0 = (22.5, 32, -54) if low else (24, 34, -54)
        s, k = math.sin(a), math.cos(a)
        n = vec(s / w, -k / d, 0)
        return vec(w * s, y0 - d * k, 0), n / np.linalg.norm(n)

    def teeth(self):
        """[(points, faces)] per tooth, each a small tapered block with a worn edge."""
        out = []
        rng = np.random.default_rng(self.r['seed'] + 7)
        widths = ((8.4, 6.6, 7.4, 6.8, 6.8, 9.6), (5.4, 5.8, 6.8, 6.8, 7, 10))
        th = np.linspace(0, 1.75, 200)                                                    # equal steps along the arch
        for low in (False, True):
            q = np.array([self.arch(a, low)[0] for a in th])
            run = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(q, axis=0), axis=1))])
            for side in (1, -1):
                at = .2
                for i, w in enumerate(widths[low]):
                    a = side * np.interp(at + w / 2, run, th); at += w + .25
                    lost, snapped, ln = rng.random(), rng.random(), rng.uniform(.86, 1.05)
                    if (i, side, low) in self.r['missing'] or lost < self.r['tooth_loss']:
                        continue
                    p, n = self.arch(a, low)
                    ln *= (10.5 if i < 2 else 11.6 if i == 2 else 8.5) * (.85 if low else 1)
                    if snapped < self.r['broken']:
                        ln *= rng.uniform(.4, .7)
                    out.append(self._tooth(p, n, w, ln, i, low, rng))
        return out

    def _tooth(self, p, n, w, ln, i, low, rng):
        """One tooth: rings of four points and a cap, with flat texture coordinates in metres."""
        t = np.cross([0, 0, 1], n)
        thick = 3.4 if i < 3 else 6.8
        z0 = -76 if low else -55.5
        s = 1 if low else -1
        lean = rng.normal(0, .09, 2)
        prof = ((-2.5, .84, .95), (ln * .55, 1.0, .92), (ln, .84 if i != 2 else .42, .42)) if i < 3 else ((-2.5, .90, .92), (ln, .90, .66))
        P = []
        for h, sw, st in prof:
            c = p + t * lean[0] * h + n * (lean[1] * h - thick * .5 + (.12 * h if not low else .05 * h))
            for u, v in ((-1, 1), (1, 1), (1, -1), (-1, -1)):
                q = c + t * u * w * .5 * sw + n * v * thick * .5 * st + vec(0, 0, z0 + s * h)
                P.append(self.jaw(*q) if low else q)
        P = np.array(P) * MM
        faces, uv = [], []
        side = np.array([0, w, w + thick, 2 * w + thick, 2 * w + 2 * thick]) * MM
        for k in range(len(prof) - 1):
            y0, y1 = prof[k][0] * MM, prof[k + 1][0] * MM
            for j in range(4):
                f = [k * 4 + j, k * 4 + (j + 1) % 4, k * 4 + (j + 1) % 4 + 4, k * 4 + j + 4]
                c = [(side[j], y0), (side[j + 1], y0), (side[j + 1], y1), (side[j], y1)]
                faces.append(f if low else f[::-1]); uv.append(np.array(c if low else c[::-1]))
        k = (len(prof) - 1) * 4; y = prof[-1][0] * MM
        f, c = [k, k + 1, k + 2, k + 3], [(0, y), (w * MM, y), (w * MM, y + thick * MM), (0, y + thick * MM)]
        faces.append(f if low else f[::-1]); uv.append(np.array(c if low else c[::-1]))
        return P, faces, uv, low

    def gums(self):
        """Gum ridges and tongue as clay."""
        g = Clay(m(-40, -104, -135), m(40, -8, -35), self.voxel * .9)
        th = np.linspace(-1.2, 1.2, 15)
        up = [self.arch(a)[0] - self.arch(a)[1] * 3 + vec(0, 0, -53) for a in th]
        lo = [self.jaw(*(self.arch(a, True)[0] - self.arch(a, True)[1] * 3 + vec(0, 0, -80))) for a in th]
        g.add(tube(up, 4.4, flat=((0, 0, 1), .95), n=60), 0)
        g.add(tube(lo, 4.4, n=60), 0)
        for a in np.linspace(-1.05, 1.05, 13):
            q, n = self.arch(a)
            g.add(ell(q + vec(0, 0, -55), (2.6, 2.6, 4)), .003)
            q, n = self.arch(a, True)
            g.add(ell(self.jaw(*(q + vec(0, 0, -78))), (2.4, 2.4, 4)), .003)
        g.add(ell((0, -48, -51), (24, 30, 7)), .006)                                      # the roof of the mouth
        J = self.jaw
        g.add(tube([J(0, -22, -74), J(1, -48, -70), J(3, -70, -72), J(5, -84, -75)], [13, 13, 11, 6], flat=((0, 0, 1), .5)), .006)
        g.stroke(np.array([J(0, -40, -64), J(3, -66, -66), J(5, -84, -72)]) * MM, .0025, -.002)
        g.warp_noise(.0008, 260, seed=self.r['seed'] + 3, octaves=2)
        return g

    # ---- hair ----
    def hair(self):
        """Greasy clumps that start on the scalp and fall with the comb and gravity. Each is a grooved, tapering tube."""
        r = self.r['hair']
        if not r:
            return None
        rng = np.random.default_rng(self.r['seed'] + 21)
        h = Clay(m(-108, -128, -110), m(108, 128, 142), self.voxel)
        n, made, tries = r['clumps'], 0, 0
        while made < n and tries < n * 40:
            tries += 1
            th, ph = rng.uniform(-math.pi, math.pi), math.acos(rng.uniform(-.25, 1))
            q = vec(math.sin(th) * math.sin(ph) * 76, 14 - math.cos(th) * math.sin(ph) * 96, 30 + math.cos(ph) * 86)
            if rng.random() > r['cover'](q):
                continue
            made += 1
            L = r['length'](q) * rng.uniform(.7, 1.15)
            loose = rng.random() < r.get('stray', .15)                                    # most lie down, a few stand off
            steps = 7
            p, path = q.copy(), []
            comb = vec(r['comb'](q)); comb = comb / np.linalg.norm(comb)
            v = comb + rng.normal(0, r['mess'], 3)
            for k in range(steps):
                path.append(p.copy())
                v = v + vec(0, 0, -r['weight']) * (k / steps) + rng.normal(0, r['mess'] * .35, 3)
                v = v / np.linalg.norm(v)
                p = p + v * L / steps
                g = self.c.gradient(p[None] * MM)[0]; d = self.c.sample(p[None] * MM)[0] / MM
                want = r['lift'] * (1 + .6 * k / steps) + rng.uniform(-.4, .8)
                if d < want + 9:
                    p = p + g * (want - d) * (1 if d < want else .25 if loose else .8)
            w = r['thick'] * rng.uniform(.7, 1.35)
            rad = w * np.array([.75, 1.05, 1.1, .95, .72, .42, .10])
            g = self.c.gradient(path[2][None] * MM)[0]
            h.add(tube(path, rad, flat=(tuple(g), .55), n=15, ridges=(int(rng.integers(5, 9)), .16, rng.uniform(-.5, .5))), .0016)
        if r.get('cap'):                                                                  # the mass under the clumps: it swells out of the scalp where hair grows
            mine, theirs, ax = h.common(self.c)
            D = self.c.d[theirs]; i = np.nonzero(D < .010); q = np.column_stack([v[k] for v, k in zip(ax, i)]); d = D[i]
            grow = np.full(len(q), -.5); rim = d > -.012                                   # deep inside it is solid anyway
            grow[rim] = r['mask'](q[rim] / MM) * (1 + r.get('lumpy', .45) * fbm(q[rim] * [1, 1, .4], 120, 3, seed=self.r['seed'] + 22)) - .5
            f = h.d[mine]; f[i] = smin(f[i], (d - grow * 2 * r['cap'] * MM).astype(np.float32), .0022); h.d[mine] = f     # solid: what lies inside the head is thrown away later
        return h

    def build(self):
        self.skull(); self.jawbone(); self.neck(); self.eyes(); self.nose(); self.mouth(); self.ears(); self.skin()
        for f in self.r['extra']:
            f(self)
        self.wounds()
        return self


HEAD = dict(
    seed=1, gaunt=1.0, hollow=1.0, lip=1.0, age=1.0, jaw_open=13.0, jaw_width=1.0, brow=1.0, cheekbone=1.0, socket=1.0,
    nose=1.0, nose_bend=0.0, sneer=(3.0, 3.0), lip_drop=2.0,
    lids=((5.2, 4.6, 1.5), (5.2, 4.6, 1.5)),      # left, right: open above, open below, outer corner drop
    ears=(1.0, 1.0), neck_len=205, below=25, room=(108, 128), neck_thick=1.0, wounds=(), extra=(), missing=(), tooth_loss=.08, broken=.2, hair=None,
)
