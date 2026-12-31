# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only
"""Digital clay for the Zombie Siege characters: a signed distance field on a grid, in metres.

Shapes are pressed into the block with soft joins (add), scooped out (carve) or drawn on the surface with
brushes (brush, stroke), the way a sculptor works. OpenVDB, which ships inside Blender, turns the block into a
quad mesh. Everything is plain numpy, so a sculpt is one readable list of strokes and always comes out the same.

Axes are Blender's: x to the character's left, -y is the front, z is up.
"""
import math

import numpy as np

F = np.float32


def vec(*v):
    return np.array(v[0] if len(v) == 1 else v, dtype=np.float64)


def euler(rx=0.0, ry=0.0, rz=0.0):
    """Rotation matrix from degrees: x, then y, then z, all about the fixed axes."""
    a, b, c = (math.radians(v) for v in (rx, ry, rz))
    X = np.array([[1, 0, 0], [0, math.cos(a), -math.sin(a)], [0, math.sin(a), math.cos(a)]])
    Y = np.array([[math.cos(b), 0, math.sin(b)], [0, 1, 0], [-math.sin(b), 0, math.cos(b)]])
    Z = np.array([[math.cos(c), -math.sin(c), 0], [math.sin(c), math.cos(c), 0], [0, 0, 1]])
    return Z @ Y @ X


def spline(pts, n):
    """n points along a Catmull-Rom curve through pts (any number of columns, so radii can ride along)."""
    p = np.asarray(pts, dtype=np.float64)
    if len(p) < 3:
        t = np.linspace(0, 1, n)[:, None]
        return p[0] * (1 - t) + p[-1] * t
    q = np.vstack([2 * p[0] - p[1], p, 2 * p[-1] - p[-2]])
    u = np.linspace(0, len(p) - 1, n)
    i = np.minimum(u.astype(int), len(p) - 2)
    t = (u - i)[:, None]
    a, b, c, d = q[i], q[i + 1], q[i + 2], q[i + 3]
    return 0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t ** 2 + (3 * b - a - 3 * c + d) * t ** 3)


# ---------- shapes: each knows its bounding box and its distance ----------

class Ellipsoid:
    def __init__(self, c, r, rot=None):
        self.c, self.r = vec(c), vec(r) if np.ndim(r) else np.full(3, float(r))
        self.R = np.eye(3) if rot is None else (euler(*rot) if np.ndim(rot) == 1 else np.asarray(rot))
        e = np.sqrt(((self.R * self.r) ** 2).sum(1))
        self.lo, self.hi = self.c - e, self.c + e

    def mirror(self):
        S = np.diag([-1.0, 1, 1])
        return Ellipsoid(S @ self.c, self.r, S @ self.R @ S)

    def __call__(self, x, y, z):
        x, y, z = x - F(self.c[0]), y - F(self.c[1]), z - F(self.c[2])
        R, r = self.R.astype(F), self.r.astype(F)
        q = [(x * R[0, i] + y * R[1, i] + z * R[2, i]) / r[i] for i in range(3)]
        k0 = np.sqrt(q[0] ** 2 + q[1] ** 2 + q[2] ** 2)
        k1 = np.sqrt((q[0] / r[0]) ** 2 + (q[1] / r[1]) ** 2 + (q[2] / r[2]) ** 2)
        return k0 * (k0 - 1) / np.maximum(k1, F(1e-6))


class Box:
    """A box with rounded edges, optionally tapered: the +z end is `taper` times the size of the -z end."""
    def __init__(self, c, half, rnd=0.0, rot=None, taper=1.0):
        self.c, self.half, self.rnd, self.taper = vec(c), vec(half), rnd, taper
        self.R = np.eye(3) if rot is None else (euler(*rot) if np.ndim(rot) == 1 else np.asarray(rot))
        e = (np.abs(self.R) * self.half * max(1, taper)).sum(1)
        self.lo, self.hi = self.c - e, self.c + e

    def mirror(self):
        S = np.diag([-1.0, 1, 1])
        return Box(S @ self.c, self.half, self.rnd, S @ self.R @ S, self.taper)

    def __call__(self, x, y, z):
        x, y, z = x - F(self.c[0]), y - F(self.c[1]), z - F(self.c[2])
        R, h = self.R.astype(F), self.half.astype(F)
        q = [x * R[0, i] + y * R[1, i] + z * R[2, i] for i in range(3)]
        s = 1 + (self.taper - 1) * np.clip(q[2] / (2 * h[2]) + F(0.5), 0, 1) if self.taper != 1 else F(1)
        d = [np.abs(q[0]) - (h[0] * s - self.rnd), np.abs(q[1]) - (h[1] * s - self.rnd), np.abs(q[2]) - (h[2] - self.rnd)]
        out = np.sqrt(sum(np.maximum(v, 0) ** 2 for v in d))
        return out + np.minimum(np.maximum(d[0], np.maximum(d[1], d[2])), 0) - F(self.rnd)


class Tube:
    """A tapering tube along a curve: limbs, muscles, tendons, lips, strands.

    pts: control points; radii: one per point (or one number). flat=(direction, factor) squashes the section.
    ridges=(count, depth, twist) grooves the surface along its length, for hair and rope."""
    def __init__(self, pts, radii, flat=None, n=None, ridges=None):
        self.ctrl = np.asarray(pts, dtype=np.float64)
        self.rad = np.broadcast_to(np.asarray(radii, dtype=np.float64), (len(self.ctrl),)).copy()
        self.flat, self.ridges, self.nn = flat, ridges, n
        n = n or (2 if len(self.ctrl) == 2 else 1 + 6 * (len(self.ctrl) - 1))
        s = spline(np.column_stack([self.ctrl, self.rad]), n)
        self.p, self.r = s[:, :3], np.maximum(s[:, 3], 1e-5)
        m = self.r.max()
        self.lo, self.hi = self.p.min(0) - m, self.p.max(0) + m

    def mirror(self):
        S = np.array([-1.0, 1, 1])
        fl = None if self.flat is None else (vec(self.flat[0]) * S, self.flat[1])
        return Tube(self.ctrl * S, self.rad, fl, self.nn, self.ridges)

    def __call__(self, x, y, z, pad=None):
        """Distance to the curve less the radius there, so a bend never shows the joints between its pieces.
        pad: only points this close matter, so each piece is worked out near itself (x, y, z are then a block's axes)."""
        size = np.broadcast_shapes(np.shape(x), np.shape(y), np.shape(z))
        best = np.full(size, 1e6, F); rad = np.zeros(size, F)
        if self.flat is not None:
            f = vec(self.flat[0]); f = (f / np.linalg.norm(f)).astype(F); s = F(self.flat[1])
        ax = None if pad is None else [np.ravel(v) for v in (x, y, z)]
        for i in range(len(self.p) - 1):
            a, b = self.p[i], self.p[i + 1]
            X, Y, Z, sl = x, y, z, ...
            if ax is not None:
                m = max(self.r[i], self.r[i + 1]) + pad
                sl = tuple(slice(np.searchsorted(v, min(p, q) - m), np.searchsorted(v, max(p, q) + m, 'right')) for v, p, q in zip(ax, a, b))
                X, Y, Z = x[sl[0]], y[:, sl[1]], z[:, :, sl[2]]
                if 0 in (X.size, Y.size, Z.size):
                    continue
            ab = (b - a).astype(F); L2 = F(max(float(ab @ ab), 1e-12))
            px, py, pz = X - F(a[0]), Y - F(a[1]), Z - F(a[2])
            t = np.clip((px * ab[0] + py * ab[1] + pz * ab[2]) / L2, 0, 1)
            dx, dy, dz = px - ab[0] * t, py - ab[1] * t, pz - ab[2] * t
            q = dx * dx + dy * dy + dz * dz
            if self.flat is not None:
                c = dx * f[0] + dy * f[1] + dz * f[2]
                q = q + c * c * (1 / (s * s) - 1)
            r = F(self.r[i]) + F(self.r[i + 1] - self.r[i]) * t
            if self.ridges is not None:
                cnt, depth, tw = self.ridges
                T = ab / np.sqrt(L2)
                U = np.cross(T, [0, 0, 1] if abs(T[2]) < 0.9 else [1, 0, 0]); U = (U / np.linalg.norm(U)).astype(F)
                V = np.cross(T, U).astype(F)
                ang = np.arctan2(dx * V[0] + dy * V[1] + dz * V[2], dx * U[0] + dy * U[1] + dz * U[2])
                r = r * (1 - F(depth) * (0.5 + 0.5 * np.cos(ang * cnt + F(tw) * (i + t))))
            m = q < best[sl]
            best[sl] = np.where(m, q, best[sl]); rad[sl] = np.where(m, r, rad[sl])
        d = np.sqrt(best) - rad
        return d if self.flat is None else d * F(math.sqrt(self.flat[1]))


def smin(a, b, k):
    if k <= 0:
        return np.minimum(a, b)
    h = np.maximum(k - np.abs(a - b), 0) / F(k)
    return np.minimum(a, b) - h * h * F(k * 0.25)


def smax(a, b, k):
    return -smin(-a, -b, k)


class Clay:
    """The block of clay. Negative inside, positive outside."""
    def __init__(self, lo, hi, voxel):
        self.h = float(voxel)
        self.lo = np.floor(vec(lo) / self.h) * self.h
        self.n = np.ceil((vec(hi) - self.lo) / self.h).astype(int) + 1
        self.d = np.full(self.n, 0.25, F)
        self.ax = [(self.lo[i] + np.arange(self.n[i]) * self.h).astype(F) for i in range(3)]

    def copy(self):
        c = object.__new__(Clay)
        c.h, c.lo, c.n, c.ax, c.d = self.h, self.lo.copy(), self.n.copy(), self.ax, self.d.copy()
        return c

    def block(self, lo, hi):
        i0 = np.clip(np.floor((vec(lo) - self.lo) / self.h).astype(int), 0, self.n)
        i1 = np.clip(np.ceil((vec(hi) - self.lo) / self.h).astype(int) + 1, 0, self.n)
        s = tuple(slice(a, max(a, b)) for a, b in zip(i0, i1))
        xyz = (self.ax[0][s[0]][:, None, None], self.ax[1][s[1]][None, :, None], self.ax[2][s[2]][None, None, :])
        return s, xyz

    def _each(self, shapes, mirror):
        for s in (shapes if isinstance(shapes, (list, tuple)) else [shapes]):
            yield s
            if mirror:
                yield s.mirror()

    def add(self, shapes, k=0.01, mirror=False):
        for s in self._each(shapes, mirror):
            pad = max(k, 0.0) + 0.02
            sl, xyz = self.block(s.lo - pad, s.hi + pad)
            if 0 in self.d[sl].shape:
                continue
            self.d[sl] = smin(self.d[sl], s(*xyz, pad) if isinstance(s, Tube) else s(*xyz), k)
        return self

    def carve(self, shapes, k=0.005, mirror=False):
        for s in self._each(shapes, mirror):
            pad = max(k, 0.0) + 2 * self.h
            sl, xyz = self.block(s.lo - pad, s.hi + pad)
            if 0 in self.d[sl].shape:
                continue
            self.d[sl] = smax(self.d[sl], -(s(*xyz, pad) if isinstance(s, Tube) else s(*xyz)), k)
        return self

    def brush(self, c, r, s, mirror=False, stretch=None):
        """A soft dab: raises (s > 0) or sinks (s < 0) the surface by up to s metres around c."""
        for side in ((1, -1) if mirror else (1,)):
            cc = vec(c) * vec(side, 1, 1)
            rr = vec(r) if np.ndim(r) else np.full(3, float(r))
            sl, (x, y, z) = self.block(cc - rr * 2.4, cc + rr * 2.4)
            q = ((x - F(cc[0])) / F(rr[0])) ** 2 + ((y - F(cc[1])) / F(rr[1])) ** 2 + ((z - F(cc[2])) / F(rr[2])) ** 2
            self.d[sl] -= F(s) * np.exp(-q)
        return self

    def stroke(self, pts, r, s, mirror=False, sharp=False, n=None):
        """A brush drawn along a curve. sharp=True cuts a crease with a V-shaped bottom instead of a round one.
        s may be one number or one per point, so a stroke can fade in and out."""
        for side in ((1, -1) if mirror else (1,)):
            p = np.asarray(pts, dtype=np.float64) * [side, 1, 1]
            st = np.broadcast_to(np.asarray(s, dtype=np.float64), (len(p),))
            q = spline(np.column_stack([p, st]), n or (2 if len(p) == 2 else 1 + 6 * (len(p) - 1)))
            sl, (x, y, z) = self.block(q[:, :3].min(0) - 3 * r, q[:, :3].max(0) + 3 * r)
            if 0 in self.d[sl].shape:
                continue
            best = np.full(self.d[sl].shape, 1e9, F); amt = np.zeros_like(best)
            for i in range(len(q) - 1):
                a, b = q[i], q[i + 1]
                ab = (b[:3] - a[:3]).astype(F); L2 = F(max(float(ab @ ab), 1e-12))
                px, py, pz = x - F(a[0]), y - F(a[1]), z - F(a[2])
                t = np.clip((px * ab[0] + py * ab[1] + pz * ab[2]) / L2, 0, 1)
                e = (px - ab[0] * t) ** 2 + (py - ab[1] * t) ** 2 + (pz - ab[2] * t) ** 2
                m = e < best
                np.copyto(best, e, where=m)
                np.copyto(amt, F(a[3]) + F(b[3] - a[3]) * t, where=m)
            u = np.sqrt(best) / F(r)
            self.d[sl] -= amt * (np.exp(-1.6 * u) if sharp else np.exp(-u * u))
        return self

    def soften(self, times=1):
        """Rubs the clay with a thumb: takes off tool marks a grain or two wide."""
        for _ in range(times):
            for ax in range(3):
                a = np.concatenate([self.d.take([0], ax), self.d.take(range(self.n[ax] - 1), ax)], ax)
                b = np.concatenate([self.d.take(range(1, self.n[ax]), ax), self.d.take([-1], ax)], ax)
                self.d = (a + 2 * self.d + b) * F(.25)
        return self

    def warp_noise(self, amp, freq, seed=0, octaves=3, lo=None, hi=None):
        """Uneven, lumpy surface over a region."""
        sl, (x, y, z) = self.block(self.lo if lo is None else lo, self.lo + self.n * self.h if hi is None else hi)
        near = np.abs(self.d[sl]) < amp * 4 + 3 * self.h
        i, j, k = np.nonzero(near)
        p = np.column_stack([x.ravel()[i], y.ravel()[j], z.ravel()[k]])
        sub = self.d[sl]
        sub[i, j, k] -= F(amp) * fbm(p, freq, octaves, seed)
        self.d[sl] = sub
        return self

    def sample(self, p):
        """Distance at points p (n, 3), read between the grid's values."""
        q = (np.asarray(p, dtype=np.float64) - self.lo) / self.h
        q = np.clip(q, 0, self.n - 1.001)
        i = q.astype(int); f = (q - i).astype(F)
        out = 0
        for c in range(8):
            o = np.array([c & 1, (c >> 1) & 1, (c >> 2) & 1])
            w = np.prod(np.where(o, f, 1 - f), axis=1)
            out = out + w * self.d[i[:, 0] + o[0], i[:, 1] + o[1], i[:, 2] + o[2]]
        return out

    def gradient(self, p):
        e = self.h
        g = np.column_stack([self.sample(p + d) - self.sample(p - d) for d in np.eye(3) * e])
        return g / np.maximum(np.linalg.norm(g, axis=1, keepdims=True), 1e-9)

    def half(self):
        """The same block at half the resolution."""
        c = object.__new__(Clay)
        c.h, c.lo, c.d = self.h * 2, self.lo.copy(), self.d[::2, ::2, ::2]
        c.n, c.ax = np.array(c.d.shape), [a[::2] for a in self.ax]
        return c

    def shift(self, by, size=1.0):
        """Moves the block, sculpt and all, after scaling it about its zero."""
        self.lo = self.lo * size + by; self.h *= size; self.d = self.d * F(size)
        self.ax = [a * F(size) + F(b) for a, b in zip(self.ax, by)]
        return self

    def common(self, other):
        """The part two blocks of the same grain share: (slices of this one, slices of the other, the points there)."""
        o = np.round((other.lo - self.lo) / self.h).astype(int)
        a, b = np.maximum(o, 0), np.minimum(o + other.n, self.n)
        mine = tuple(slice(i, j) for i, j in zip(a, b)); theirs = tuple(slice(i - k, j - k) for i, j, k in zip(a, b, o))
        return mine, theirs, [v[s] for v, s in zip(self.ax, mine)]

    def cut(self, keep):
        """Takes away everything where keep(x, y, z), a distance, is positive."""
        sl, xyz = self.block(self.lo, self.lo + self.n * self.h)
        self.d = np.maximum(self.d, np.asarray(keep(*xyz), F))
        return self

    def mesh(self, iso=0.0, closed=False):
        """(points, quads) of the surface. closed: caps it where it runs off the block."""
        import openvdb as vdb
        if closed:
            for ax in range(3):
                for end in (0, -1):
                    s = [slice(None)] * 3; s[ax] = end
                    self.d[tuple(s)] = np.maximum(self.d[tuple(s)], self.h)
        g = vdb.FloatGrid(0.25)
        g.copyFromArray(np.clip(self.d, -4 * self.h - abs(iso), 4 * self.h + abs(iso)))
        g.transform = vdb.createLinearTransform(voxelSize=self.h)
        pts, quads = g.convertToQuads(iso)
        return pts.astype(np.float64) + self.lo, quads[:, ::-1].astype(np.int32)


# ---------- noise, the same everywhere in space so it never shows a seam ----------

def _hash(ix, iy, iz, seed):
    h = (ix.astype(np.uint32) * np.uint32(0x8DA6B343)) ^ (iy.astype(np.uint32) * np.uint32(0xD8163841)) \
        ^ (iz.astype(np.uint32) * np.uint32(0xCB1AB31F)) ^ np.uint32((seed * 0x9E3779B1) & 0xFFFFFFFF)
    h ^= h >> np.uint32(15); h *= np.uint32(0x2C1B3C6D)
    h ^= h >> np.uint32(12); h *= np.uint32(0x297A2D39)
    return h ^ (h >> np.uint32(15))


def perlin(p, seed=0):
    """Gradient noise at points p (n, 3), about -1 to 1."""
    p = np.asarray(p, dtype=np.float64)
    i = np.floor(p).astype(np.int64); f = (p - i).astype(F)
    u = f * f * f * (f * (f * 6 - 15) + 10)
    out = np.zeros(len(p), F)
    for c in range(8):
        o = (c & 1, (c >> 1) & 1, (c >> 2) & 1)
        h = _hash(i[:, 0] + o[0], i[:, 1] + o[1], i[:, 2] + o[2], seed)
        gx = (h & np.uint32(1023)).astype(F) / 511.5 - 1
        gy = ((h >> np.uint32(10)) & np.uint32(1023)).astype(F) / 511.5 - 1
        gz = ((h >> np.uint32(20)) & np.uint32(1023)).astype(F) / 511.5 - 1
        w = (u[:, 0] if o[0] else 1 - u[:, 0]) * (u[:, 1] if o[1] else 1 - u[:, 1]) * (u[:, 2] if o[2] else 1 - u[:, 2])
        out += w * (gx * (f[:, 0] - o[0]) + gy * (f[:, 1] - o[1]) + gz * (f[:, 2] - o[2]))
    return out * F(1.35)


def fbm(p, freq, octaves=4, seed=0, gain=0.5):
    """Layered noise, about -1 to 1. freq in cycles per metre, one number or one per axis."""
    p = np.asarray(p, dtype=np.float64) * freq
    out, a, tot = 0, 1.0, 0.0
    for o in range(octaves):
        out = out + a * perlin(p * 2.03 ** o + 17.3 * o, seed + 101 * o); tot += a; a *= gain
    return out / tot


def ridged(p, freq, octaves=4, seed=0, gain=0.5):
    """Sharp-crested noise, 0 to 1: veins, cracks, creases."""
    p = np.asarray(p, dtype=np.float64) * freq
    out, a, tot = 0, 1.0, 0.0
    for o in range(octaves):
        n = 1 - np.abs(perlin(p * 2.03 ** o + 9.1 * o, seed + 57 * o))
        out = out + a * n * n; tot += a; a *= gain
    return out / tot


def worley(p, freq, seed=0):
    """Distance to the nearest and second nearest of scattered points, and a random number per nearest point."""
    p = np.asarray(p, dtype=np.float64) * freq
    i = np.floor(p).astype(np.int64); f = (p - i).astype(F)
    f1 = np.full(len(p), 9.0, F); f2 = f1.copy(); who = np.zeros(len(p), F)
    for ox in (-1, 0, 1):
        for oy in (-1, 0, 1):
            for oz in (-1, 0, 1):
                h = _hash(i[:, 0] + ox, i[:, 1] + oy, i[:, 2] + oz, seed)
                jx = (h & np.uint32(1023)).astype(F) / 1023; jy = ((h >> np.uint32(10)) & np.uint32(1023)).astype(F) / 1023
                jz = ((h >> np.uint32(20)) & np.uint32(1023)).astype(F) / 1023
                d = (ox + jx - f[:, 0]) ** 2 + (oy + jy - f[:, 1]) ** 2 + (oz + jz - f[:, 2]) ** 2
                near = d < f1
                f2 = np.where(near, f1, np.minimum(f2, d))
                who = np.where(near, (h % np.uint32(997)).astype(F) / 997, who)
                f1 = np.where(near, d, f1)
    return np.sqrt(f1), np.sqrt(f2), who


def smoothstep(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)
