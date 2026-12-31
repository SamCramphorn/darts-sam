# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only
"""Shapes for the Zombie Siege street, built face by face and dressed from the painted atlases.

Everything is said in the game's own terms (web/arcade/zombies-3d.js): x right, y up, z towards the player, metres.
`push(matrix)` moves into a building's frame: X along its front, Y up, Z out into the street.

Each corner carries: its place in the atlas (uv0), a colour (the shop's paint, times the shadow in the corners), and,
for big flat faces, a place on a "chart" (uv1): a small unique picture of grime and occlusion laid over the
repeating brick, so no two walls look alike. Small parts keep their occlusion in the colour alone.
"""
import json
import math

import numpy as np

from stage_paint import rng, srgb, to_linear


def turn_y(deg):
    a = math.radians(deg)
    m = np.eye(4)
    m[0, 0] = m[2, 2] = math.cos(a)
    m[0, 2], m[2, 0] = math.sin(a), -math.sin(a)
    return m


def turn_x(deg):
    a = math.radians(deg)
    m = np.eye(4)
    m[1, 1] = m[2, 2] = math.cos(a)
    m[1, 2], m[2, 1] = -math.sin(a), math.sin(a)
    return m


def turn_z(deg):
    a = math.radians(deg)
    m = np.eye(4)
    m[0, 0] = m[1, 1] = math.cos(a)
    m[0, 1], m[1, 0] = -math.sin(a), math.sin(a)
    return m


def move(x, y, z):
    m = np.eye(4)
    m[:3, 3] = (x, y, z)
    return m


def scale(x, y=None, z=None):
    return np.diag([x, x if y is None else y, x if z is None else z, 1.0])


def frame(origin, along, up=(0, 1, 0)):
    """The frame of a house front: X along it, Y up, Z out of it."""
    x, y = np.asarray(along, float), np.asarray(up, float)
    m = np.eye(4)
    m[:3, 0], m[:3, 1], m[:3, 2], m[:3, 3] = x, y, np.cross(x, y), origin
    return m


def unit(v):
    v = np.asarray(v, float)
    return v / (np.linalg.norm(v) + 1e-12)


def paint(code, k=1.0):
    """A shop's colour for a neutral tile: hex as the eye sees it, handed over as light."""
    return to_linear(np.clip(srgb(code) * k, 0, 1))


WHITE = np.ones(3)


class Build:
    def __init__(self, layouts, seed=1):
        """layouts: the .json files the atlases were saved with."""
        self.tiles = {}
        for path in layouts:
            with open(path) as f:
                j = json.load(f)
            for name, t in j['tiles'].items():
                self.tiles[name] = {**t, 'W': j['width'], 'H': j['height']}
        self.rng = rng(seed)
        self.at = [np.eye(4)]
        self.points, self.faces = [], []
        self.charts = []
        self.shades = None      # occlusion for each corner of each face, once stage_bake has worked it out

    # ----- frames -----
    def push(self, m):
        self.at.append(self.at[-1] @ m)
        return self

    def pop(self):
        self.at.pop()

    # ----- charts -----
    def chart(self, w, h, density=16, drips=()):
        """Room on the grime picture for a face w x h metres; drips = (x0, x1, y, strength, length) where water runs from."""
        self.charts.append({'w': w, 'h': h, 'density': density, 'drips': list(drips), 'at': None})
        return len(self.charts) - 1

    # ----- faces -----
    def face(self, pts, tile, st, tint=WHITE, smooth=False, chart=None, uv=None, two_sided=False):
        """A flat face: 3D corners (anticlockwise from outside), their places on the tile in metres, and on the chart."""
        t = self.tiles[tile]
        pts = [np.asarray(p, float) for p in pts]
        uv = uv if uv is not None else [(0.0, 0.0)] * len(pts)
        polys = [[(p, tuple(map(float, a)), tuple(map(float, c))) for p, a, c in zip(pts, st, uv)]]
        for axis, size, wraps in ((0, t['w'], 'x' in t['wrap']), (1, t['h'], 'y' in t['wrap'])):
            if wraps:
                polys = [q for poly in polys for q in _split(poly, axis, size)]
        for poly in polys:
            mid_s = sum(a[0] for _, a, _ in poly) / len(poly)
            mid_t = sum(a[1] for _, a, _ in poly) / len(poly)
            ks = math.floor(mid_s / t['w']) * t['w'] if 'x' in t['wrap'] else 0
            kt = math.floor(mid_t / t['h']) * t['h'] if 'y' in t['wrap'] else 0
            corners = []
            for p, (s, v), c in poly:
                s, v = min(max(s - ks, 0), t['w']), min(max(v - kt, 0), t['h'])
                u0 = ((t['x'] + s / t['w'] * t['nx']) / t['W'], 1 - (t['y'] + (1 - v / t['h']) * t['ny']) / t['H'])
                corners.append((self._point(p), u0, c))
            self.faces.append((corners, np.asarray(tint, float), smooth, chart, tile))
            if two_sided:  # the back gets points of its own a few millimetres behind, or Blender takes it for a copy
                q = [self.points[c[0]] for c in corners]
                n = unit(np.cross(q[1] - q[0], q[2] - q[0])) * 0.004
                back = []
                for (_, u0, c), p in zip(corners, q):
                    self.points.append(p - n)
                    back.append((len(self.points) - 1, u0, c))
                self.faces.append((back[::-1], np.asarray(tint, float), smooth, chart, tile))

    def _point(self, p):
        q = self.at[-1] @ np.array([p[0], p[1], p[2], 1.0])
        self.points.append(q[:3])
        return len(self.points) - 1

    def _spot(self, tile, w, h):
        """Somewhere on a tile with room for w x h metres, and by how much h must shrink to fit."""
        t = self.tiles[tile]
        s = self.rng.uniform(0, t['w']) if 'x' in t['wrap'] else self.rng.uniform(0, max(0.0, t['w'] - w))
        k = min(1.0, t['h'] / max(h, 1e-6)) if 'y' not in t['wrap'] else 1.0
        v = self.rng.uniform(0, max(0.0, t['h'] - h * k)) if 'y' not in t['wrap'] else self.rng.uniform(0, t['h'])
        return s, v, k

    def panel(self, origin, along, up, w, h, tile, tint=WHITE, chart=None, at=(0, 0), part=None, flip=False):
        """A rectangle showing a whole tile (a window, a sign), or part=(s0, t0, s1, t1) metres of it."""
        t = self.tiles[tile]
        o, a, u = np.asarray(origin, float), np.asarray(along, float), np.asarray(up, float)
        s0, t0, s1, t1 = part or (0, 0, t['w'], t['h'])
        if flip:
            s0, s1 = s1, s0
        self.face([o, o + a * w, o + a * w + u * h, o + u * h], tile, [(s0, t0), (s1, t0), (s1, t1), (s0, t1)], tint, chart=chart,
                  uv=[at, (at[0] + w, at[1]), (at[0] + w, at[1] + h), (at[0], at[1] + h)])

    def wall(self, origin, along, up, w, h, holes=(), tile='brick', tint=WHITE, chart=None, at=(0, 0), start=(0, 0), outline=None, cuts=()):
        """A wall with openings, holes = (x0, y0, x1, y1). outline: a convex shape in wall metres that trims it (a gable)."""
        o, a, u = np.asarray(origin, float), np.asarray(along, float), np.asarray(up, float)
        xs = sorted({0.0, w, *(c for q in holes for c in (q[0], q[2]) if 0 < c < w), *(c for c in cuts if 0 < c < w)})
        ys = sorted({0.0, h, *(c for q in holes for c in (q[1], q[3]) if 0 < c < h)})
        for x0, x1 in zip(xs, xs[1:]):
            for y0, y1 in zip(ys, ys[1:]):
                mx, my = (x0 + x1) / 2, (y0 + y1) / 2
                if any(q[0] < mx < q[2] and q[1] < my < q[3] for q in holes):
                    continue
                poly = [(x0, y0), (x1, y0), (x1, y1), (x0, y1)]
                if outline:
                    poly = _clip(poly, outline)
                    if len(poly) < 3:
                        continue
                self.face([o + a * x + u * y for x, y in poly], tile, [(start[0] + x, start[1] + y) for x, y in poly], tint,
                          chart=chart, uv=[(at[0] + x, at[1] + y) for x, y in poly])

    def box(self, x0, y0, z0, x1, y1, z1, tile, tint=WHITE, skip='', chart=None, taper=(0, 0)):
        """A block; skip names faces not needed: l r (left, right) d u (down, up) b f (back, front). taper draws the top in (x, z)."""
        a, c = taper
        p = {k: v for k, v in zip('01234567', [
            (x0, y0, z1), (x1, y0, z1), (x1 - a, y1, z1 - c), (x0 + a, y1, z1 - c),
            (x1, y0, z0), (x0, y0, z0), (x0 + a, y1, z0 + c), (x1 - a, y1, z0 + c)])}
        for key, ids in (('f', '0123'), ('b', '4567'), ('r', '1472'), ('l', '5036'), ('u', '3276'), ('d', '5410')):
            if key in skip:
                continue
            q = [np.asarray(p[i], float) for i in ids]
            self.quad(*q, tile, tint)

    def quad(self, p0, p1, p2, p3, tile, tint=WHITE, smooth=False, spot=None):
        """Any four-cornered face, on a random piece of the tile, its longer side along the tile's length."""
        p0, p1, p2, p3 = (np.asarray(p, float) for p in (p0, p1, p2, p3))
        w, h = max(np.linalg.norm(p1 - p0), np.linalg.norm(p2 - p3)), max(np.linalg.norm(p3 - p0), np.linalg.norm(p2 - p1))
        if h > w * 1.05:
            p0, p1, p2, p3, w, h = p1, p2, p3, p0, h, w
        s, t, k = spot or self._spot(tile, w, h)
        self.face([p0, p1, p2, p3], tile, [(s, t), (s + w, t), (s + w, t + h * k), (s, t + h * k)], tint, smooth)

    def strip(self, profile, start, end, out, tile, tint=WHITE, up=(0, 1, 0), caps=True, smooth=False):
        """A moulding: profile points (out, up) drawn from start to end, seen from outside with start on the left."""
        a, b, o, u = np.asarray(start, float), np.asarray(end, float), unit(out), np.asarray(up, float)
        length = np.linalg.norm(b - a)
        run = [0.0]
        for (x0, y0), (x1, y1) in zip(profile, profile[1:]):
            run.append(run[-1] + math.hypot(x1 - x0, y1 - y0))
        s, t, k = self._spot(tile, length, run[-1])
        at = lambda e, q: e + o * q[0] + u * q[1]
        for i, (q0, q1) in enumerate(zip(profile, profile[1:])):
            self.face([at(a, q0), at(b, q0), at(b, q1), at(a, q1)], tile,
                      [(s, t + run[i] * k), (s + length, t + run[i] * k), (s + length, t + run[i + 1] * k), (s, t + run[i + 1] * k)], tint, smooth)
        if caps:
            big = max(max(abs(q[0]), abs(q[1])) for q in profile) + 1e-6
            size = min(1.0, 0.45 * self.tiles[tile]['h'] / big)
            for e, pts in ((a, profile), (b, profile[::-1])):
                self.face([at(e, q) for q in pts], tile, [(0.3 + q[0] * size, self.tiles[tile]['h'] / 2 + q[1] * size) for q in pts], tint)

    def tube(self, pts, radius, sides, tile, tint=WHITE, closed_ends=False, squash=1.0):
        """A pipe or rod through many points; radius may be one number or one for each point."""
        pts = [np.asarray(p, float) for p in pts]
        rad = radius if isinstance(radius, (list, tuple)) else [radius] * len(pts)
        rings, runs = [], [0.0]
        side = None
        for i, p in enumerate(pts):
            d = unit((pts[min(i + 1, len(pts) - 1)] - pts[max(i - 1, 0)]))
            if side is None:
                side = unit(np.cross(d, (0, 1, 0) if abs(d[1]) < 0.9 else (1, 0, 0)))
            side = unit(side - d * np.dot(side, d))
            over = np.cross(d, side)
            rings.append([p + (side * math.cos(2 * math.pi * j / sides) + over * math.sin(2 * math.pi * j / sides) * squash) * rad[i] for j in range(sides)])
            if i:
                runs.append(runs[-1] + np.linalg.norm(p - pts[i - 1]))
        girth = 2 * math.pi * max(rad)
        s, t, k = self._spot(tile, runs[-1], girth)
        for i in range(len(pts) - 1):
            for j in range(sides):
                n = (j + 1) % sides
                t0, t1 = t + girth * k * j / sides, t + girth * k * (j + 1) / sides
                self.face([rings[i][j], rings[i][n], rings[i + 1][n], rings[i + 1][j]], tile,
                          [(s + runs[i], t0), (s + runs[i], t1), (s + runs[i + 1], t1), (s + runs[i + 1], t0)], tint, True)
        if closed_ends:
            for ring in (rings[0][::-1], rings[-1]):
                self.face(ring, tile, [(0.3 + 0.1 * math.cos(2 * math.pi * j / sides), 0.2 + 0.1 * math.sin(2 * math.pi * j / sides)) for j in range(sides)], tint)

    def lathe(self, centre, profile, sides, tile, tint=WHITE, wrap_tile=False, turn=0.0):
        """A turned shape round an upright line: profile = (radius, height) from the foot up. wrap_tile lays the whole tile once round."""
        c = np.asarray(centre, float)
        t = self.tiles[tile]
        run = [0.0]
        for (r0, y0), (r1, y1) in zip(profile, profile[1:]):
            run.append(run[-1] + math.hypot(r1 - r0, y1 - y0))
        girth = 2 * math.pi * max(r for r, _ in profile)
        s, v, k = (0, 0, t['h'] / run[-1]) if wrap_tile else self._spot(tile, run[-1], girth)
        at = lambda r, y, j: c + (r * math.sin(2 * math.pi * j / sides + turn), y, r * math.cos(2 * math.pi * j / sides + turn))
        for i, ((r0, y0), (r1, y1)) in enumerate(zip(profile, profile[1:])):
            for j in range(sides):
                p = [at(r0, y0, j), at(r0, y0, j + 1), at(r1, y1, j + 1), at(r1, y1, j)]
                if wrap_tile:
                    a, b = t['w'] * j / sides, t['w'] * (j + 1) / sides
                    st = [(a, run[i] * k), (b, run[i] * k), (b, run[i + 1] * k), (a, run[i + 1] * k)]
                else:
                    a, b = v + girth * k * j / sides, v + girth * k * (j + 1) / sides
                    st = [(s + run[i], a), (s + run[i], b), (s + run[i + 1], b), (s + run[i + 1], a)]
                if r0 < 1e-6:
                    p, st = p[1:], st[1:]
                elif r1 < 1e-6:
                    p, st = p[:3], st[:3]
                self.face(p, tile, st, tint, True)

    # ----- handing over to Blender -----
    def triangles(self):
        return sum(len(f[0]) - 2 for f in self.faces)

    def take(self, wanted):
        """Lift the faces out that `wanted(tile name)` picks, into a Build of their own."""
        other = Build([], 1)
        other.tiles, other.charts, other.points = self.tiles, self.charts, self.points
        pick = [bool(wanted(f[4])) for f in self.faces]
        shades = self.shades or [None] * len(self.faces)
        other.faces = [f for f, p in zip(self.faces, pick) if p]
        other.shades = [q for q, p in zip(shades, pick) if p] if self.shades else None
        self.faces = [f for f, p in zip(self.faces, pick) if not p]
        self.shades = [q for q, p in zip(shades, pick) if not p] if self.shades else None
        return other

    def keep(self, flags):
        self.faces = [f for f, k in zip(self.faces, flags) if k]
        if self.shades:
            self.shades = [q for q, k in zip(self.shades, flags) if k]

    def pack_charts(self, size):
        """Give every chart its place on a size x size picture (shelves, tallest first)."""
        x = y = shelf = 0
        for c in sorted(self.charts, key=lambda c: (-c['h'] * c['density'], -c['w'] * c['density'])):
            w, h = math.ceil(c['w'] * c['density']) + 4, math.ceil(c['h'] * c['density']) + 4
            if x + w > size:
                x, y, shelf = 0, y + shelf, 0
            if y + h > size:
                raise SystemExit(f'the grime picture is full: {len(self.charts)} charts need more than {size}x{size}')
            c['at'] = (x + 2, y + 2)
            x, shelf = x + w, max(shelf, h)
        return y + shelf

    def object(self, name, size=1024, sharp=38):
        """The Blender mesh object: uv0 'atlas', uv1 'grime', colour 'Col' (the tint; occlusion is multiplied in later)."""
        import bpy
        P = np.array(self.points)
        idx = [[c[0] for c in f[0]] for f in self.faces]
        used, inverse = np.unique(np.round(P, 5), axis=0, return_inverse=True)
        inverse = inverse.reshape(-1)
        mesh = bpy.data.meshes.new(name)
        # Blender is Z up and Y away: (x, y, z) in the game is (x, -z, y) there
        mesh.from_pydata([(p[0], -p[2], p[1]) for p in used.tolist()], [], [[int(inverse[i]) for i in f] for f in idx])
        if len(mesh.polygons) != len(self.faces):
            raise SystemExit(f'{name}: some faces were lost')
        uv0 = mesh.uv_layers.new(name='atlas')
        uv1 = mesh.uv_layers.new(name='grime')
        col = mesh.color_attributes.new('Col', 'FLOAT_COLOR', 'CORNER')
        a, b, c = [], [], []
        for i, (corners, tint, _, chart, _) in enumerate(self.faces):
            k = self.charts[chart] if chart is not None else None
            for j, (_, u, g) in enumerate(corners):
                a += u
                b += ((k['at'][0] + g[0] * k['density']) / size, 1 - (k['at'][1] + (k['h'] - g[1]) * k['density']) / size) if k else (0.5 / size, 1 - 0.5 / size)
                c += (*(tint * (self.shades[i][j] if self.shades else 1.0)), 1.0)
        uv0.uv.foreach_set('vector', np.asarray(a, np.float32))
        uv1.uv.foreach_set('vector', np.asarray(b, np.float32))
        col.data.foreach_set('color', np.asarray(c, np.float32))
        mesh.polygons.foreach_set('use_smooth', [f[2] for f in self.faces])
        big = mesh.attributes.new('on_chart', 'BOOLEAN', 'FACE')
        big.data.foreach_set('value', [f[3] is not None for f in self.faces])
        mesh.set_sharp_from_angle(angle=math.radians(sharp))
        if mesh.validate():
            raise SystemExit(f'{name}: Blender had to mend this mesh; two faces are the same, or one has no size')
        ob = bpy.data.objects.new(name, mesh)
        bpy.context.scene.collection.objects.link(ob)
        return ob


def _split(poly, axis, size):
    """Cut a face wherever its tile repeats along one axis."""
    lo, hi = min(q[1][axis] for q in poly), max(q[1][axis] for q in poly)
    out, k = [], math.floor(lo / size + 1e-6) + 1
    while k * size < hi - 1e-6:
        inside, outside = [], []
        for (p0, a0, c0), (p1, a1, c1) in zip(poly, poly[1:] + poly[:1]):
            d0, d1 = a0[axis] - k * size, a1[axis] - k * size
            if d0 <= 1e-9:
                inside.append((p0, a0, c0))
            if d0 >= -1e-9:
                outside.append((p0, a0, c0))
            if (d0 < -1e-9 and d1 > 1e-9) or (d0 > 1e-9 and d1 < -1e-9):
                f = d0 / (d0 - d1)
                m = (p0 + (p1 - p0) * f, tuple(x + (y - x) * f for x, y in zip(a0, a1)), tuple(x + (y - x) * f for x, y in zip(c0, c1)))
                inside.append(m)
                outside.append(m)
        if len(inside) >= 3:
            out.append(inside)
        poly = outside
        k += 1
    if len(poly) >= 3:
        out.append(poly)
    return out


def _clip(poly, outline):
    """The part of a flat shape inside a convex outline (anticlockwise)."""
    for (ax, ay), (bx, by) in zip(outline, outline[1:] + outline[:1]):
        side = lambda q: (bx - ax) * (q[1] - ay) - (by - ay) * (q[0] - ax)
        out = []
        for p, q in zip(poly, poly[1:] + poly[:1]):
            d0, d1 = side(p), side(q)
            if d0 >= -1e-9:
                out.append(p)
            if (d0 > 1e-9 and d1 < -1e-9) or (d0 < -1e-9 and d1 > 1e-9):
                f = d0 / (d0 - d1)
                out.append((p[0] + (q[0] - p[0]) * f, p[1] + (q[1] - p[1]) * f))
        poly = out
        if len(poly) < 3:
            return []
    return poly
