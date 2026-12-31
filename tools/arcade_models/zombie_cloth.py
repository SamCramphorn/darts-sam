# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only
"""Clothes for the zombies.

A garment starts as a cage: a tidy grid of quads, laid out like a sewing pattern, wrapped round the body.
The cage is divided ever finer while it falls onto the body under a small cloth simulation (position based,
with the sculpt's own distance field to land on), which makes the folds. The cage's own points, read back
from the draped cloth, become the light mesh the game draws, so the heavy mesh and the light one match everywhere. Every corner carries pattern coordinates (metres along and across the
cloth), which later place stripes, seams, tears and frayed edges.
"""
import math

import numpy as np

import zombie_blend as zb
from zombie_body import unit
from zombie_clay import Clay, Ellipsoid, Tube, fbm, smin, vec


class Cage:
    """Named points, quads with pattern coordinates, and the loops at the open ends."""
    def __init__(self):
        self.p, self.id, self.f, self.uv, self.piece = [], {}, [], [], []
        self.same = {}

    def key(self, k):
        while k in self.same:
            k = self.same[k]
        return k

    def point(self, k, pos=None):
        k = self.key(k)
        if k not in self.id:
            self.id[k] = len(self.p); self.p.append(vec(pos))
        return self.id[k]

    def quad(self, keys, uvs, piece, flip=False):
        ids = [self.id[self.key(k)] for k in keys]
        if flip:
            ids, uvs = ids[::-1], uvs[::-1]
        self.f.append(ids); self.uv.append(uvs); self.piece.append(piece)

    def loop(self, keys):
        return [self.id[self.key(k)] for k in keys]

    def arrays(self):
        self.pieces = sorted(set(self.piece))
        return np.array(self.p), np.array(self.f), np.array(self.uv, float), np.array([self.pieces.index(x) for x in self.piece])


def ring_edges(f):
    e = np.vstack([f[:, [0, 1]], f[:, [1, 2]], f[:, [2, 3]], f[:, [3, 0]]])
    return np.unique(np.sort(e, 1), axis=0)


def relax(p, f, clay, fixed, times=60, iso=0.0):
    """Evens the cage out over the clay's surface; fixed points only settle onto the surface once."""
    e = ring_edges(f)
    keep = np.zeros(len(p)); keep[list(fixed)] = 1
    for i in range(times):
        q = zb.smooth_points(p, e, 1, keep, .5)
        d = np.clip(clay.sample(q) - iso, -.02, .02)
        q = q - clay.gradient(q) * d[:, None] * .8 * (1 - keep[:, None])
        p = q
    return p


SHIRT = dict(length=.175, ease=1.0, girth=1.0, sleeve=(1.0, 1.0), flare=1.0, collar_open=1.0, collar_wide=(1.0, 1.0), tuck=None, waist=.030)


def shirt(fig, body, recipe):
    """A shirt: 28 points round the trunk, 14 round each sleeve. sleeve: how much of each arm is left, 1 = to the wrist."""
    r = {**SHIRT, **recipe}
    j, k = fig.j, fig.k
    top, hem = j['neck'][2], j['hips'][2] - r['length'] * k
    pit = j['arm.L'][2] - .085 * k
    R, C = 9, Cage()
    # ---- what the shirt would look like held out stiffly: a loose skin over the body
    c = body.copy()
    X, Y, Z = np.meshgrid(*c.ax, indexing='ij', sparse=True)
    loose = (.008 + .016 * np.clip((top - .10 - Z) / .3, 0, 1)) * r['ease']
    c.d = c.d - loose.astype(np.float32)
    ch, be = fig.r['chest'], fig.r['belly']
    O = j['chest']
    w = max(.150 * ch, .150 * fig.r['hips'], .135 * be) * k
    c.add(Tube([O + vec(0, -.022, .12) * k, O + vec(0, -.022, 0), vec(0, .008, hem - .16)],
               (np.array([w * .98, w * 1.05, w * 1.17 * r['flare']]) + .012) * r['girth'], flat=((0, 1, 0), .74 + .14 * (be - 1))), .05)
    for n in ('.L', '.R'):
        S, E, W = j['arm' + n], j['fore' + n], j['hand' + n]
        q = fig.r['arm_r'] * k
        c.add(Tube([S + (E - S) * .12, S + (E - S) * .6, E, E + (W - E) * .55, W + (W - E) * .1], np.array([.058, .051, .047, .043, .034]) * q * r['ease'], n=17), .05)
    for _ in range(3):                                                                    # soften the muscles away
        for ax in range(3):
            c.d = (np.roll(c.d, 1, ax) + c.d * 2 + np.roll(c.d, -1, ax)) / 4
    # ---- the pattern
    circ = 2 * math.pi * w * .9
    col = lambda i: i / 28 * circ
    ang = lambda i: 2 * math.pi * i / 28
    cy = lambda z: float(np.interp(z, [hem, j['hips'][2], O[2], top], [.008, .008, .014, .030]))
    zr = lambda row: hem + (pit - hem) * row / R if row <= R else pit + (j['arm.L'][2] + .034 * k - pit) * ((row - R) / 5) ** .9
    for (a, b) in ((26, 2), (25, 3), (24, 4), (16, 12), (17, 11), (18, 10)):
        C.same[('t', R + 5, a)] = ('t', R + 5, b)
    neck = {4: (.067, -.018, .012), 5: (.050, -.050, -.010), 6: (.025, -.070, -.034), 7: (0, -.080, -.058), 8: (-.025, -.070, -.034), 9: (-.050, -.050, -.010), 10: (-.067, -.018, .012),
            19: (-.058, .026, .028), 20: (-.034, .051, .033), 21: (0, .059, .034), 22: (.034, .051, .033), 23: (.058, .026, .028)}
    for row in range(R + 6):
        z = zr(row)
        for i in range(28):
            if row > R and not (2 <= i <= 12 or 16 <= i <= 26):
                continue
            x, y = math.cos(ang(i)) * w, -math.sin(ang(i)) * w * .72 + cy(z)
            if row > R:
                t = (row - R) / 5
                x = x * (1 + .10 * t) if abs(x) > .1 else x
                y = y * (1 - .55 * t) + .010 * t
            pos = vec(x, y, z)
            if row == R + 5 and i in neck:
                wide, back = r['collar_wide']                                             # for a thick neck: the front and sides, and the back
                g = vec(neck[i]) * [wide, wide if neck[i][1] < 0 else back, r['collar_open']] * k
                pos = vec(g[0] * 1.02, j['neck'][1] - .022 * k + g[1], top - .022 * k + g[2])
            elif row == R + 5:
                sx = .160 if i in (2, 26, 12, 16) else .112
                pos = vec(math.copysign(sx * fig.r['shoulders'] * k, x), .022, j['arm.L'][2] + .045 * k)
            C.point(('t', row, i), pos)
    for row in range(R + 5):
        for i in range(28):
            if row >= R and not (2 <= i < 12 or 16 <= i < 26):
                continue
            a, b = i, (i + 1) % 28
            piece = 'front' if 0 <= i < 14 else 'back'
            C.quad([('t', row, a), ('t', row + 1, a), ('t', row + 1, b), ('t', row, b)],
                   [(col(i), zr(row) - hem), (col(i), zr(row + 1) - hem), (col(i + 1), zr(row + 1) - hem), (col(i + 1), zr(row) - hem)], piece)
    order = [(R, 0), (R, 1), (R, 2), (R + 1, 2), (R + 2, 2), (R + 3, 2), (R + 4, 2), (R + 5, 2), (R + 4, 26), (R + 3, 26), (R + 2, 26), (R + 1, 26), (R, 26), (R, 27)]
    steps = np.array([.10, .24, .40, .56, .70, .82, .92, 1.0, 1.08, 1.18, 1.32, 1.48, 1.64, 1.78, 1.86, 1.95])     # 0..1 the upper arm, 1..2 the forearm
    cuffs = {}
    for side, n, s in ((0, '.L', 1), (1, '.R', -1)):
        S, E, W = j['arm' + n], j['fore' + n], j['hand' + n]
        u, v, f, o = fig.arm_frame(n)
        o = o if o[2] > 0 else -o
        for q, (row, i) in enumerate(order):
            C.same[('s' + n, 0, q)] = ('t', row, i if s > 0 else (14 - i) % 28)
        reach = r['sleeve'][side] * 2
        st = [x for x in steps if x <= reach + 1e-6]
        L1, L2 = np.linalg.norm(E - S), np.linalg.norm(W - E)
        for mrow, t in enumerate(st, 1):
            cen = S + (E - S) * t if t <= 1 else E + (W - E) * (t - 1)
            axis = unit(u * (1 - np.clip(t - .8, 0, .4) / .4) + v * np.clip(t - .8, 0, .4) / .4)
            fr = unit(vec(0, -1, 0) - axis * (vec(0, -1, 0) @ axis))
            up = unit(np.cross(axis, fr)); up = up if up[2] > 0 else -up
            rad = np.interp(t, [0, .3, 1, 1.5, 1.80, 1.86, 2], [.064, .057, .050, .046, .042, .031, .030]) * fig.r['arm_r'] * k * r['ease']
            for q in range(14):
                a = 2 * math.pi * q / 14
                C.point(('s' + n, mrow, q), cen + (-up * math.cos(a) + fr * math.sin(a)) * rad)
        along = lambda t: (L1 * t if t <= 1 else L1 + L2 * (t - 1))
        ts = [0.0] + st
        for mrow in range(len(st)):
            for q in range(14):
                b = (q + 1) % 14
                cu = lambda i: i / 14 * .36 * k
                C.quad([('s' + n, mrow, q), ('s' + n, mrow + 1, q), ('s' + n, mrow + 1, b), ('s' + n, mrow, b)],
                       [(cu(q), along(ts[mrow])), (cu(q), along(ts[mrow + 1])), (cu(q + 1), along(ts[mrow + 1])), (cu(q + 1), along(ts[mrow]))], 'sleeve' + n, flip=s < 0)
        cuffs[n] = C.loop([('s' + n, len(st), q) for q in range(14)])
    p, f, uv, piece = C.arrays()
    hemloop = C.loop([('t', 0, i) for i in range(28)])
    neckloop = C.loop([('t', R + 5, i) for i in (4, 5, 6, 7, 8, 9, 10, 19, 20, 21, 22, 23)])
    fixed = set(hemloop) | set(neckloop) | set(cuffs['.L']) | set(cuffs['.R'])
    p = relax(p, f, c, fixed, 80)
    out = dict(name='shirt', p=p, f=f, uv=uv, piece=piece, pieces=C.pieces, clay=c, pin=list(neckloop),
               ends={'hem': hemloop, 'cuff.L': cuffs['.L'], 'cuff.R': cuffs['.R']}, neck=neckloop, cage=C)
    if r['tuck']:                                                                         # columns stuffed into the waistband: the cloth above has to bunch
        a, b = r['tuck']; zw = j['hips'][2] + (r['waist'] - .005) * k
        start = p.copy()
        for i in range(a - 2, b + 3):
            share = float(np.interp(i, [a - 2, a, b, b + 2], [0, 1, 1, 0]))
            for row in range(R + 1):
                v = C.id[C.key(('t', row, i % 28))]
                to = pit - (pit - p[v, 2]) * (pit - zw) / (pit - hem)
                start[v, 2] += (to - p[v, 2]) * share
            if share == 1:
                v = C.id[('t', 0, i % 28)]; a_ = 2 * math.pi * i / 28; w_ = .152 * fig.r['hips'] * k
                start[v] = vec(math.cos(a_) * w_ * 1.0, -math.sin(a_) * w_ * .70 + .010, zw)   # just inside the waistband
                out['pin'].append(v)
        out['start'] = start
        out['tucked'] = [C.id[('t', 0, i % 28)] for i in range(a, b + 1)]
    return out


TROUSERS = dict(ease=1.0, length=(1.0, 1.0), waist=0.030, hem=1.0)


def trousers(fig, body, recipe):
    """Trousers: 24 points round the waist, 16 round each leg. length: how much of each leg is left, 1 = to the ankle."""
    r = {**TROUSERS, **recipe}
    j, k = fig.j, fig.k
    C = Cage()
    q = fig.r['leg_r'] * k
    c = body.copy()
    c.d = c.d - np.float32(.007 * r['ease'])
    for n in ('.L', '.R'):
        H, K, A = j['thigh' + n], j['shin' + n], j['foot' + n]
        s = 1 if n == '.L' else -1
        c.add(Tube([H + vec(-.004 * s, .004, .02), H + (K - H) * .5, K, K + (A - K) * .55, A + vec(0, -.012, -.055)],
                   np.array([.088, .083, .073, .068, .069 * r['hem']]) * q * r['ease'], n=21), .03)
    for _ in range(3):
        for ax in range(3):
            c.d = (np.roll(c.d, 1, ax) + c.d * 2 + np.roll(c.d, -1, ax)) / 4
    top, fork = j['hips'][2] + r['waist'] * k, j['thigh.L'][2] - .085 * k
    rows = 5
    wide = .152 * fig.r['hips'] * k
    ww = wide * 2 * math.pi * .86
    for row in range(rows + 1):
        t = row / rows
        z = top + (fork - top) * t
        for i in range(24):
            a = 2 * math.pi * i / 24
            C.point(('w', row, i), vec(math.cos(a) * wide * (1 + .06 * t), -math.sin(a) * wide * (.70 + .05 * t) + .010, z))
    for row in range(rows):
        for i in range(24):
            b = (i + 1) % 24
            v0, v1 = (top - fork) * (1 - row / rows), (top - fork) * (1 - (row + 1) / rows)
            piece = 'leg.L' if (i >= 18 or i < 6) else 'leg.R'
            u = (i - 24 if i >= 18 else i) if piece == 'leg.L' else 12 - i
            du = 1 if piece == 'leg.L' else -1
            C.quad([('w', row, i), ('w', row, b), ('w', row + 1, b), ('w', row + 1, i)],
                   [(u / 24 * ww, v0), ((u + du) / 24 * ww, v0), ((u + du) / 24 * ww, v1), (u / 24 * ww, v1)], piece)
    F, B = C.p[C.id[('w', rows, 6)]], C.p[C.id[('w', rows, 18)]]
    for m, t in enumerate((.25, .5, .75)):
        C.point(('c', m), F * (1 - t) + B * t - vec(0, 0, .028 * math.sin(math.pi * t) * k))
    steps = np.array([.13, .28, .44, .60, .75, .88, 1.0, 1.12, 1.26, 1.42, 1.58, 1.74, 1.89, 2.04])            # 0..1 the thigh, 1..2 the shin
    ends = {}
    for side, n, s in ((0, '.L', 1), (1, '.R', -1)):
        H, K, A = j['thigh' + n], j['shin' + n], j['foot' + n]
        ring0 = [('w', rows, i) for i in range(7)] + [('c', m) for m in range(3)] + [('w', rows, i) for i in range(18, 24)]
        if s < 0:
            ring0 = [('w', rows, 12 - i) for i in range(7)] + [('c', m) for m in range(3)] + [('w', rows, 18 - i) for i in range(6)]
        for a, key in enumerate(ring0):
            C.same[('l' + n, 0, a)] = key
        st = [x for x in steps if x <= r['length'][side] * 2.04 + 1e-6]
        base = vec(H[0], H[1], fork)
        for mrow, t in enumerate(st, 1):
            cen = base + (K - base) * t if t <= 1 else K + (A - K) * (t - 1)
            rad = np.interp(t, [0, 1, 1.5, 2.1], [.088, .073, .068, .069 * r['hem']]) * q * r['ease']
            for a in range(16):
                b = 2 * math.pi * a / 16
                C.point(('l' + n, mrow, a), cen + vec(math.cos(b) * rad * s, -math.sin(b) * rad, 0))
        L1, L2 = base[2] - K[2], K[2] - A[2]
        along = lambda t: -(L1 * t if t <= 1 else L1 + L2 * (t - 1))
        ts = [0.0] + st
        for mrow in range(len(st)):
            for a in range(16):
                b = (a + 1) % 16
                cu = lambda i: (i if i <= 9.5 else i - 16) / 16 * .50 * k
                u0 = cu(a); u1 = u0 + .50 * k / 16
                C.quad([('l' + n, mrow, a), ('l' + n, mrow, b), ('l' + n, mrow + 1, b), ('l' + n, mrow + 1, a)],
                       [(u0, along(ts[mrow])), (u1, along(ts[mrow])), (u1, along(ts[mrow + 1])), (u0, along(ts[mrow + 1]))], 'leg' + n, flip=s < 0)
        ends['leg' + n] = C.loop([('l' + n, len(st), a) for a in range(16)])
    p, f, uv, piece = C.arrays()
    waist = C.loop([('w', 0, i) for i in range(24)])
    p = relax(p, f, c, set(waist) | set(ends['leg.L']) | set(ends['leg.R']), 80)
    return dict(name='trousers', p=p, f=f, uv=uv, piece=piece, pieces=C.pieces, clay=c, pin=waist, ends=ends, cage=C)


# ---------- draping ----------

class Mesh4:
    """A quad mesh that can be halved: every edge and face gets a middle point, and the old points keep their numbers."""
    def __init__(self, f, uv, piece, n):
        self.f, self.uv, self.piece, self.n = f, uv, piece, n
        e = np.sort(np.vstack([f[:, [0, 1]], f[:, [1, 2]], f[:, [2, 3]], f[:, [3, 0]]]), 1)
        self.e, inv = np.unique(e, axis=0, return_inverse=True)
        self.fe = inv.ravel().reshape(4, len(f)).T                                        # the four edges of each face
        c = uv                                                                            # how each edge lies in the cloth: 1 = lengthways, 0 = across
        d = np.abs(np.concatenate([c[:, 1] - c[:, 0], c[:, 2] - c[:, 1], c[:, 3] - c[:, 2], c[:, 0] - c[:, 3]]))
        up = d[:, 1] / np.maximum(d.sum(1), 1e-9)
        self.along = np.bincount(inv.ravel(), up) / np.bincount(inv.ravel())

    def split(self):
        f, n, m = self.f, self.n, len(self.e)
        a, b, c, d = f.T
        ab, bc, cd, da = (self.fe + n).T
        o = np.arange(len(f)) + n + m
        F4 = np.stack([np.stack([a, ab, o, da], 1), np.stack([ab, b, bc, o], 1), np.stack([o, bc, c, cd], 1), np.stack([da, o, cd, d], 1)], 1).reshape(-1, 4)
        A, B, C, D = (self.uv[:, i] for i in range(4))
        O = (A + B + C + D) / 4; AB, BC, CD, DA = (A + B) / 2, (B + C) / 2, (C + D) / 2, (D + A) / 2
        U4 = np.stack([np.stack([A, AB, O, DA], 1), np.stack([AB, B, BC, O], 1), np.stack([O, BC, C, CD], 1), np.stack([DA, O, CD, D], 1)], 1).reshape(-1, 4, 2)
        return Mesh4(F4, U4, np.repeat(self.piece, 4), n + m + len(f)), lambda v: np.vstack([v, (v[self.e[:, 0]] + v[self.e[:, 1]]) / 2, v[f].mean(1)])


def across(mesh):
    """Pairs of neighbours that face each other over a point, for bending: (point, one side, other side)."""
    f = mesh.f
    pair = {}
    for i in range(4):                                                                    # at each corner: its two neighbours belong to this face
        v, a, b = f[:, i], f[:, (i + 1) % 4], f[:, (i + 3) % 4]
        for x, y, z in zip(v.tolist(), a.tolist(), b.tolist()):
            pair.setdefault(x, []).append((y, z))
    out = []
    for v, ps in pair.items():
        if len(ps) != 4:
            continue
        nb = {}
        for y, z in ps:
            nb.setdefault(y, set()).add(z); nb.setdefault(z, set()).add(y)
        done = set()
        for y in nb:
            opp = [w for w in nb if w != y and w not in nb[y]]
            if len(nb) == 4 and len(opp) == 1 and (opp[0], y) not in done:
                done.add((y, opp[0])); out.append((v, y, opp[0]))
    return np.array(out, int)


def layer(clay, inner, cloth, thick=.0035):
    """The clay with a draped garment laid on it, for the next garment to fall on. inner fills the space beneath."""
    c = clay.copy(); c.d = smin(c.d, inner.d + np.float32(.004), .006)
    g = np.arange(-2, 3); o = np.array(np.meshgrid(g, g, g, indexing='ij')).reshape(3, -1).T
    b = np.round((cloth - c.lo) / c.h).astype(int)
    for d in o:
        i = b + d; ok = ((i >= 0) & (i < c.n)).all(1); i = i[ok]
        np.minimum.at(c.d, (i[:, 0], i[:, 1], i[:, 2]), (np.linalg.norm(i * c.h + c.lo - cloth[ok], axis=1) - thick).astype(np.float32))
    return c


def tether(n, pairs, length, pins):
    """For every point: the held point it hangs from along the cloth, and how far away that allows it to be."""
    I, J = np.concatenate([pairs[:, 0], pairs[:, 1]]), np.concatenate([pairs[:, 1], pairs[:, 0]])
    L = np.concatenate([length, length])
    far = np.full(n, 1e9); far[pins] = 0; who = np.arange(n)
    for _ in range(600):
        t = far[I] + L
        new = far.copy(); np.minimum.at(new, J, t)
        m = t <= new[J] + 1e-12; better = m & (t < far[J] - 1e-9)
        if not better.any():
            break
        who[J[better]] = who[I[better]]; far = new
    return who, far


def drape(g, collide, grow=(1.05, 1.06), levels=3, steps=(110, 60, 30), rounds=(40, 22, 14), bend=(.10, .16, .20), weight=(.28, .07, .018), pull=(0, 0, -1),
          gap=.0035, slip=.55, seed=3, ruck=None, slack=.0, log=print):
    """Lets a garment fall into folds. Each round halves the grid: the big shapes settle first, then ever finer creases.

    The cloth hardly stretches but buckles easily, which is what makes folds. grow: extra cloth across and along;
    ruck(points) can add more in places, as where a sleeve is pushed up. collide: clay of everything underneath.
    weight: how far the cloth would fall in one step, in mm; less on the finer grids, which are softer."""
    import time
    t0 = time.time()
    M = Mesh4(np.asarray(g['f']), np.asarray(g['uv'], float), np.asarray(g['piece']), len(g['p']))
    p, rest = g.get('start', g['p']).copy(), g['p'].copy()
    pin = np.zeros((len(p), 1)); pin[g['pin']] = 1
    rng = np.random.default_rng(seed)
    for lev in range(levels):
        M, up = M.split()
        p, rest, pin = up(p), up(rest), up(pin)
        for _ in range(5):                                                                # the pattern stays on the smooth, unfolded shape
            rest = zb.smooth_points(rest, M.e, 1, (pin[:, 0] > .99).astype(float), .3) if lev < 2 else rest
            rest = rest - g['clay'].gradient(rest) * np.clip(g['clay'].sample(rest), -.01, .01)[:, None] * .7 * (pin < .99)
        held = pin[:, 0] > .99
        e, n = M.e, M.n
        q = np.vstack([M.f[:, [0, 2]], M.f[:, [1, 3]]])
        L = np.linalg.norm(rest[e[:, 0]] - rest[e[:, 1]], axis=1) * (grow[0] + (grow[1] - grow[0]) * M.along)
        Q = np.linalg.norm(rest[q[:, 0]] - rest[q[:, 1]], axis=1) * (grow[0] + grow[1]) / 2
        mid = (rest[e[:, 0]] + rest[e[:, 1]]) / 2
        L = L * (1 + slack * np.clip(fbm(mid, 7, 2, seed=seed + 50) + .25, 0, 1))         # uneven: baggier here, tighter there
        if ruck is not None:
            L = L * (1 + ruck((rest[e[:, 0]] + rest[e[:, 1]]) / 2) * M.along); Q = Q * (1 + .5 * ruck((rest[q[:, 0]] + rest[q[:, 1]]) / 2))
        pairs, want = np.vstack([e, q]), np.concatenate([L, Q])
        push = np.concatenate([np.full(len(e), .35), np.full(len(q), .15)]); draw = np.concatenate([np.full(len(e), 1.0), np.full(len(q), .45)])
        I, J = pairs[:, 0], pairs[:, 1]
        cnt = np.maximum(np.bincount(np.concatenate([I, J]), np.concatenate([draw, draw]), n), 1e-6)
        who, far = tether(n, pairs, want, np.nonzero(held)[0]); far = far * 1.004
        B = across(M); bc = np.maximum(np.bincount(B.ravel(), minlength=n), 1)[:, None]
        p = p + fbm(p + rng.uniform(0, 9), 14 * 2 ** lev, 2, seed=seed + lev)[:, None] * np.array([1, 1, .3]) * .006 / 2 ** lev * (1 - pin)
        v = np.zeros_like(p); a = np.asarray(pull, float) * weight[lev] * 1e-3
        for st in range(steps[lev]):
            old = p
            p = p + (v * .86 + a) * (~held)[:, None]
            for it in range(rounds[lev]):
                d = p[J] - p[I]; ln = np.sqrt((d * d).sum(1)); err = ln - want
                c = d * (err * np.where(err > 0, draw, push) * .5 / np.maximum(ln, 1e-9))[:, None]
                mv = np.empty_like(p)
                for k in range(3):
                    mv[:, k] = np.bincount(I, c[:, k], n) - np.bincount(J, c[:, k], n)
                mv = mv / cnt[:, None] * 1.75
                m = (p[B[:, 1]] + p[B[:, 2]]) * .5 - p[B[:, 0]]
                w = m * bend[lev] * .5
                for k in range(3):
                    mv[:, k] += (np.bincount(B[:, 0], w[:, k], n) - .5 * np.bincount(B[:, 1], w[:, k], n) - .5 * np.bincount(B[:, 2], w[:, k], n)) / bc[:, 0]
                p = p + mv * (~held)[:, None]
                if it % 3 == 0:
                    d = p - p[who]; ln = np.sqrt((d * d).sum(1)); over = (ln > far) & ~held
                    p[over] = p[who[over]] + d[over] * (far[over] / ln[over])[:, None]
                if it % 6 == 5 or it == rounds[lev] - 1:
                    dist = collide.sample(p); hit = (dist < gap) & ~held
                    if hit.any():
                        x = p[hit]; gn = collide.gradient(x)
                        x = x + gn * (gap - dist[hit])[:, None]
                        s = x - old[hit]; s = s - gn * (s * gn).sum(1, keepdims=True)
                        p[hit] = x - s * slip * .5
            v = p - old
            sp = np.linalg.norm(v, axis=1, keepdims=True); v = v * np.minimum(1, .012 / np.maximum(sp, 1e-9))
        x = np.linalg.norm(p[e[:, 0]] - p[e[:, 1]], axis=1) / L
        log(f'  {g["name"]} level {lev + 1}: {n} points, stretch {np.percentile(x, 50):.2f} to {np.percentile(x, 98):.2f}, {time.time() - t0:.0f}s', flush=True)
    return dict(p=p, f=M.f, uv=M.uv, piece=M.piece, rest=rest, e=M.e)


def light_points(g, d, blur=12):
    """The cage's points, read from a softened copy of the draped cloth so none sits on the tip of a crease."""
    keep = np.zeros(len(d['p'])); ends = sorted({i for l in g['ends'].values() for i in l} | set(g['pin']))
    q = zb.smooth_points(d['p'], d['e'], blur, None, .5)
    out = q[:len(g['p'])].copy()
    out[ends] = d['p'][ends]
    return out


# ---------- pieces that keep their shape: collar and tie ----------

def strip(rows, piece, size):
    """A sheet from rows of points, with pattern coordinates in metres."""
    P = np.array(rows); r, c = P.shape[:2]
    f, uv = [], []
    for a in range(r - 1):
        for b in range(c - 1):
            f.append([a * c + b, a * c + b + 1, (a + 1) * c + b + 1, (a + 1) * c + b])
            uv.append([(b / (c - 1) * size[0], a / (r - 1) * size[1]), ((b + 1) / (c - 1) * size[0], a / (r - 1) * size[1]),
                       ((b + 1) / (c - 1) * size[0], (a + 1) / (r - 1) * size[1]), (b / (c - 1) * size[0], (a + 1) / (r - 1) * size[1])])
    return P.reshape(-1, 3), np.array(f), np.array(uv, float)


def collar(fig, neck, cols=20, up=(0.0, 0.0), point=1.0):
    """A shirt collar round the neckline points (left front, round the back, right front).
    up: 0 lies flat, 1 stands up, for the left and the right leaf."""
    k = fig.k
    n = np.asarray(neck); axis = vec(0, n[:, 1].mean() * .5 + fig.j['neck'][1] * .5 - .012, 0)
    from zombie_clay import spline
    line = spline(n, cols + 1)
    rows = [[] for _ in range(6)]
    for i, b in enumerate(line):
        s = 1 - 2 * i / cols                                                              # 1 = left front, 0 = back, -1 = right front
        d = unit((b - axis) * [1, 1, 0]); front = abs(s) ** 3
        lift = np.interp(s, [-1, -.35, 0, .35, 1], [up[1], up[1] * .6, 0, up[0] * .6, up[0]])
        tan = unit(np.gradient(line, axis=0)[i]) * (1 if s > 0 else -1)                   # towards the front opening
        h = vec(0, 0, 1)
        lean = d * (-.10 * front)
        stand = (.030 - .010 * front) * k
        p0 = b - h * .004 * k + d * .001
        p1 = b + (h + lean) * stand * .6 + d * .001
        p2 = b + (h + lean) * stand + d * .003
        down = unit(-h * (1 - lift) + h * lift * 1.1 + d * (.42 + .5 * lift * (1 - lift)))
        leaf = (.034 + .022 * point * abs(s) ** 6) * k
        slide = -tan * -.012 * point * abs(s) ** 6 * k
        p3 = p2 + d * .005 * k + down * leaf * .22
        p4 = p2 + d * .006 * k + down * leaf * .62 + slide * .5
        p5 = p2 + d * .005 * k + down * leaf + slide
        for r, p in zip(rows, (p0, p1, p2, p3, p4, p5)):
            r.append(p)
    p, f, uv = strip(rows, 'collar', (.40 * k, .085 * k))
    return dict(name='collar', p=p, f=f, uv=uv)


def tie(fig, start, surface, length=.42, width=.040, slew=.0, rows=11, gap=.010):
    """A loosened tie: a knot, then a blade that lies on the front of the shirt. surface(x, z) gives the shirt's front y."""
    k = fig.k
    R, half = [], width * k
    z0 = start[2]
    prof = [(0, .42), (.045, .30), (.075, .55), (.10, .62)]
    ts = np.concatenate([[0, .035, .075, .095], np.linspace(.16, .90, rows - 5), [1.0]])
    for i, t in enumerate(ts):
        z = z0 - length * k * t
        x = start[0] + slew * k * t + .006 * math.sin(t * 7)
        if t < .09:                                                                       # knot
            w = half * (.52 if i == 0 else .56 if i == 1 else .40); deep = .013 if i == 1 else .008
        elif i == 3:
            w, deep = half * .46, .004
        else:
            w, deep = half * (np.interp(t, [.1, .9], [.55, 1.0]) if t < .99 else .06), .003
        y = min(surface(x, z), surface(x + w * .7, z), surface(x - w * .7, z)) - gap * k * (1 + .4 * math.sin(t * 9))
        if i == 0:
            y = start[1] - .004
        R.append([vec(x - w, y + deep * .9, z), vec(x - w * .42, y - deep * .7, z), vec(x + w * .42, y - deep * .7, z), vec(x + w, y + deep * .9, z)])
    p, f, uv = strip(R, 'tie', (2 * half, length * k))
    return dict(name='tie', p=p, f=f, uv=uv, ts=ts)


def belt(fig, waist, width=.034, out=.0045, cols=24):
    """A belt round the waist points, with a square buckle at the front."""
    k = fig.k
    n = np.asarray(waist); c = n.mean(0)
    line = np.vstack([n, n[:1]])
    from zombie_clay import spline
    line = spline(line, cols + 1)
    rows = [[], [], [], []]
    for q in line:
        d = unit((q - c) * [1, 1, 0])
        for r, (h, o) in zip(rows, ((-.40, .2), (-.5, 1.0), (.5, 1.0), (.40, .2))):
            r.append(q + d * out * o * k + vec(0, 0, h * width - .014) * k)
    p, f, uv = strip(rows, 'belt', (.86 * k, .05 * k))
    return dict(name='belt', p=p, f=f[:, ::-1], uv=uv[:, ::-1])
