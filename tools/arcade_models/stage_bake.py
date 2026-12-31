# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only
"""Shadow in the corners and weather on the walls, worked out from the finished shapes.

Occlusion is found by casting rays from every corner (small parts) and every point of the grime picture (big faces).
The weather then follows from the building: damp at the foot, soot where rain never washes, streaks under sills and
broken pipes. No light direction or colour goes in, so the game can light the street for any time of day.
"""
import math

import numpy as np

from stage_paint import F, Sheet, clamp, mix, rng, smooth, write_png


def scene_tree(builds, floor=0.0, size=90.0):
    """All the shapes in one ray-casting tree (game axes), with a floor under them (None for no floor)."""
    from mathutils.bvhtree import BVHTree
    pts, polys = [], []
    for b in builds:
        base = len(pts)
        pts += [tuple(p) for p in b.points]
        polys += [[base + c[0] for c in f[0]] for f in b.faces]
    if floor is not None:
        base = len(pts)
        pts += [(-size, floor, size), (size, floor, size), (size, floor, -size), (-size, floor, -size)]
        polys.append([base, base + 1, base + 2, base + 3])
    return BVHTree.FromPolygons(pts, polys, epsilon=0.0)


def _rays(n, seed=3):
    """n directions over a half sphere round +Z, thickest in the middle, evenly spread."""
    i = np.arange(n) + 0.5
    r, a = np.sqrt(i / n), i * 2.399963 + rng(seed).random() * 6.28
    return np.stack([r * np.cos(a), r * np.sin(a), np.sqrt(1 - r * r)], -1)


def open_sky(tree, points, normals, rays=40, reach=2.2, seed=5):
    """How open each point is, 0 (shut in) to 1: near things count for more than far ones."""
    from mathutils import Vector
    dirs, r = _rays(rays), rng(seed)
    out = np.ones(len(points), F)
    turn = r.random(len(points)) * 6.283
    for i, (p, n) in enumerate(zip(points, normals)):
        t = np.cross(n, (0.0, 1.0, 0.0) if abs(n[1]) < 0.9 else (1.0, 0.0, 0.0))
        t /= np.linalg.norm(t) + 1e-12
        s = np.cross(n, t)
        c, d = math.cos(turn[i]), math.sin(turn[i])
        t, s = t * c + s * d, s * c - t * d
        o = Vector(p + n * 0.012)
        shut = 0.0
        for v in dirs @ np.stack([t, s, n]):
            hit = tree.ray_cast(o, Vector(v), reach)[3]
            if hit is not None:
                shut += 1.0 - hit / reach
        out[i] = 1.0 - shut / rays
    return out


def _normal(q):
    """A flat face's direction, from all its corners."""
    n = np.zeros(3)
    for a, b in zip(q, np.roll(q, -1, 0)):
        n += np.cross(a, b)
    return n / (np.linalg.norm(n) + 1e-12)


def shade_small(b, tree, strength=1.0, floor=0.22, rays=36, reach=1.6, only=None):
    """Occlusion of the parts that are not on a chart, multiplied into their colour, corner by corner. only(tile) picks parts."""
    P = np.array(b.points)
    keys, where, pts, nrm = {}, [], [], []
    for fi, (corners, _, _, chart, tile) in enumerate(b.faces):
        if chart is not None or (only and not only(tile)):
            continue
        q = P[[c[0] for c in corners]]
        n, mid = _normal(q), q.mean(0)
        for ci, p in enumerate(q):
            s = p + (mid - p) * 0.12
            k = (*np.round(s, 2), *np.round(n, 1))
            if k not in keys:
                keys[k] = len(pts)
                pts.append(s)
                nrm.append(n)
            where.append((fi, ci, keys[k]))
    if not pts:
        return 0
    ao = open_sky(tree, np.array(pts), np.array(nrm), rays, reach)
    ao = floor + (1 - floor) * np.clip(ao, 0, 1) ** strength
    shades = b.shades or [np.ones((len(f[0]), 1)) for f in b.faces]
    for fi, ci, k in where:
        shades[fi][ci] = ao[k]
    b.shades = shades
    return len(pts)


def grime_picture(b, tree, size, path, seed=9, rays=32, reach=2.4):
    """The unique layer over the big faces: occlusion times weather, as a colour to multiply by."""
    P = np.array(b.points)
    img = np.ones((size, size, 3), F)
    by_chart = {}
    for corners, _, _, chart, _ in b.faces:
        if chart is not None:
            by_chart.setdefault(chart, []).append(corners)
    for ci, faces in by_chart.items():
        c = b.charts[ci]
        k = c['density']
        nx, ny = math.ceil(c['w'] * k), math.ceil(c['h'] * k)
        spot = np.full((ny, nx, 3), np.nan)
        face_n = np.zeros((ny, nx, 3))
        for corners in faces:
            uv = np.array([q[2] for q in corners]) * k
            q = P[[q[0] for q in corners]]
            n = _normal(q)
            # an affine map from chart pixels to the wall, by least squares over the corners
            A = np.c_[uv, np.ones(len(uv))]
            M, *_ = np.linalg.lstsq(A, q, rcond=None)
            x0, y0 = np.maximum(np.floor(uv.min(0)).astype(int) - 1, 0)
            x1, y1 = np.minimum(np.ceil(uv.max(0)).astype(int) + 1, (nx, ny))
            if x1 <= x0 or y1 <= y0:
                continue
            gx, gy = np.meshgrid(np.arange(x0, x1) + 0.5, np.arange(y0, y1) + 0.5)
            inside = np.ones(gx.shape, bool)
            flip = np.sign(sum(a[0] * d[1] - d[0] * a[1] for a, d in zip(uv, np.roll(uv, -1, 0)))) or 1
            for a, d in zip(uv, np.roll(uv, -1, 0)):
                inside &= ((d[0] - a[0]) * (gy - a[1]) - (d[1] - a[1]) * (gx - a[0])) * flip >= -0.75 * np.hypot(*(d - a))
            pos = np.stack([gx, gy, np.ones_like(gx)], -1) @ M
            block = spot[y0:y1, x0:x1]
            block[inside] = pos[inside]
            face_n[y0:y1, x0:x1][inside] = n
        have = ~np.isnan(spot[..., 0])
        ao = np.ones((ny, nx), F)
        step = max(1, round(k / 8))                       # rays every 12 cm are enough; the rest is filled in smoothly
        iy, ix = np.nonzero(have)
        some = (iy % step == step // 2) & (ix % step == step // 2)
        iy, ix = iy[some], ix[some]
        ao[...] = np.nan
        ao[iy, ix] = open_sky(tree, spot[iy, ix], face_n[iy, ix], rays, reach)
        ao = _fill(ao, step * 0.75)
        w = weather(c, nx, ny, ao, spot, seed + ci)
        x, y = c['at']
        rows, cols = np.clip(np.arange(-2, ny + 2), 0, ny - 1), np.clip(np.arange(-2, nx + 2), 0, nx - 1)
        img[y - 2:y + ny + 2, x - 2:x + nx + 2] = w[::-1][np.ix_(rows, cols)]
    write_png(path, img)
    return img


def _fill(a, spread):
    """A smooth picture through scattered samples (NaN elsewhere): each pixel the mean of those around it, near ones most."""
    pad = 24
    ok = ~np.isnan(a)
    v, m = (np.pad(q.astype(F), pad, mode='edge') for q in (np.where(ok, a, 0), ok))
    fy, fx = np.fft.fftfreq(v.shape[0])[:, None], np.fft.rfftfreq(v.shape[1])[None, :]
    out = np.zeros_like(v)
    left = np.ones_like(v)
    for wide in (spread, spread * 3, spread * 9):         # wider looks fill what the narrow one could not reach
        g = np.exp(-2 * (math.pi * wide) ** 2 * (fx * fx + fy * fy))
        blur = lambda q: np.fft.irfft2(np.fft.rfft2(q) * g, s=q.shape)
        w = np.maximum(blur(m), 0)
        k = left * np.clip(w * wide * wide * 6, 0, 1)
        out += k * blur(v) / np.maximum(w, 1e-6)
        left -= k
    out = out + left
    return np.clip(out[pad:-pad, pad:-pad], 0, 1).astype(F)


def weather(c, nx, ny, ao, spot, seed):
    """A century of rain and smoke on one wall (rows run upwards here)."""
    s = Sheet(c['w'], c['h'], c['density'], seed=seed)
    X, Y = np.meshgrid((np.arange(nx) + 0.5) / c['density'], (np.arange(ny) + 0.5) / c['density'])
    pick = lambda a: a[np.minimum((np.arange(ny) * s.ny / ny).astype(int), s.ny - 1)][:, np.minimum((np.arange(nx) * s.nx / nx).astype(int), s.nx - 1)]
    cloud = pick(s.noise(2.6, octaves=4))
    line = pick(s.noise(0.16, octaves=3, stretch=(1, 0.03)))
    fine = pick(s.noise(0.09, octaves=2, stretch=(1, 0.02)))
    high = np.where(np.isnan(spot[..., 1]), 5.0, spot[..., 1])
    dirt = 0.10 + 0.13 * cloud + 0.06 * line
    dirt += 0.35 * smooth(0.75, 0.25, ao)                                        # soot stays where rain does not reach
    damp = np.exp(-np.maximum(high - 0.1, 0) / 0.55) * (0.8 + 0.25 * line + 0.15 * cloud)
    green = 0.55 * damp
    for x0, x1, y, strong, far in c['drips']:
        w = x1 - x0
        ends = np.exp(-np.minimum(np.abs(X - x0), np.abs(X - x1)) / 0.07) if w > 0.5 else 1.0
        col = clamp(0.30 + 0.42 * fine + 0.25 * line + 0.45 * ends, 0, 1.3)
        side = smooth(-0.06, 0.03, X - x0) * smooth(-0.06, 0.03, x1 - X)
        fall = np.where(Y <= y, np.exp(-np.maximum(y - Y, 0) / (far * np.maximum(col, 0.15))), 0)
        run = strong * col * side * fall
        dirt += 0.62 * run
        green += (0.7 if strong >= 0.9 else 0.12) * run
    dirt = clamp(dirt + 0.45 * damp)
    soot = np.stack([1 - 0.62 * dirt, 1 - 0.65 * dirt, 1 - 0.69 * dirt], -1)
    moss = np.stack([1 - 0.42 * clamp(green), 1 - 0.30 * clamp(green), 1 - 0.55 * clamp(green)], -1)
    return clamp(soot * moss * (0.18 + 0.82 * clamp(ao)[..., None] ** 1.25))


def seen(b, tree, eyes, only=None, seed=11):
    """Which faces the game's camera can ever see: a list of True and False. The camera only sways and shakes about its
    fixed place, so what is hidden from every one of `eyes` is not worth sending. only(tile) limits the test."""
    from mathutils import Vector
    P, r = np.array(b.points), rng(seed)
    out = []
    for corners, _, _, _, tile in b.faces:
        if only and not only(tile):
            out.append(True)
            continue
        q = P[[c[0] for c in corners]]
        n, mid = _normal(q), q.mean(0)
        size = np.linalg.norm(q - mid, axis=1).max()
        spots = [mid, *(q + (mid - q) * 0.06), *(q + (mid - q) * 0.45), *((q + np.roll(q, -1, 0)) / 2 * 0.94 + mid * 0.06)]
        for _ in range(int(min(60, size * size * 12))):
            w = r.dirichlet(np.ones(len(q)))
            spots.append(w @ q)
        ok = False
        for eye in eyes:
            if (eye - mid) @ n < -0.02 * size:
                continue
            e = Vector(eye)
            for p in spots:
                d = Vector(p) - e
                far = d.length
                hit = tree.ray_cast(e, d / far, far - 0.015)[3]
                if hit is None:
                    ok = True
                    break
            if ok:
                break
        out.append(ok)
    return out


def seen_from_behind(b, tree, eyes, where=False):
    """Faces the camera meets on their wrong side, by tile: they would be holes in the game. {tile: how many}"""
    from mathutils import Vector
    P, out, spots = np.array(b.points), {}, []
    for corners, _, _, _, tile in b.faces:
        q = P[[c[0] for c in corners]]
        n, mid = _normal(q), q.mean(0)
        for eye in eyes[:1]:
            if (eye - mid) @ n > -0.12 * np.linalg.norm(eye - mid):
                continue                                      # edge-on: too near the outline to judge
            d = Vector(mid) - Vector(eye)
            if tree.ray_cast(Vector(eye), d.normalized(), d.length - 0.003)[3] is None:
                out[tile] = out.get(tile, 0) + 1
                spots.append((tile, np.round(mid, 2).tolist(), np.round(n, 1).tolist()))
    return spots if where else out


def ground_shade(tree, x0, x1, z0, z1, size, rays=28, reach=2.6):
    """How much the things standing on the ground shut it in, as a picture seen from above (top row nearest the player)."""
    nx, ny = size
    x = x0 + (np.arange(nx) + 0.5) / nx * (x1 - x0)
    z = z1 - (np.arange(ny) + 0.5) / ny * (z1 - z0)
    X, Z = np.meshgrid(x, z)
    p = np.stack([X.ravel(), np.where(np.abs(X.ravel()) > 8.4, 0.16, 0.02), Z.ravel()], -1)
    ao = open_sky(tree, p, np.tile((0.0, 1.0, 0.0), (len(p), 1)), rays, reach).reshape(ny, nx)
    return _fill(ao, 0.6)


# ---------- looking at it in Blender ----------
def preview_material(name, folder, atlas, grime=None, glow=0.0, macro_strength=1.0):
    import bpy
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    n, l = m.node_tree.nodes, m.node_tree.links
    bsdf = next(x for x in n if x.type == 'BSDF_PRINCIPLED')

    def pic(kind, uv, colour):
        t = n.new('ShaderNodeTexImage')
        t.image = bpy.data.images.load(f'{folder}/{kind}.png', check_existing=True)
        t.image.colorspace_settings.name = 'sRGB' if colour else 'Non-Color'
        u = n.new('ShaderNodeUVMap')
        u.uv_map = uv
        l.new(u.outputs[0], t.inputs[0])
        return t.outputs[0]

    def times(a, b):
        x = n.new('ShaderNodeVectorMath')
        x.operation = 'MULTIPLY'
        l.new(a, x.inputs[0])
        l.new(b, x.inputs[1])
        return x.outputs[0]

    col = n.new('ShaderNodeVertexColor')
    col.layer_name = 'Col'
    base = times(pic(f'{atlas}_colour', 'atlas', True), col.outputs[0])
    if grime:
        base = times(base, pic(grime, 'grime', False))
    l.new(base, bsdf.inputs['Base Color'])
    sep = n.new('ShaderNodeSeparateColor')
    l.new(pic(f'{atlas}_orm', 'atlas', False), sep.inputs[0])
    l.new(sep.outputs[1], bsdf.inputs['Roughness'])
    l.new(sep.outputs[2], bsdf.inputs['Metallic'])
    nm = n.new('ShaderNodeNormalMap')
    nm.uv_map = 'atlas'
    l.new(pic(f'{atlas}_normal', 'atlas', False), nm.inputs['Color'])
    l.new(nm.outputs[0], bsdf.inputs['Normal'])
    if glow:
        l.new(base, bsdf.inputs['Emission Color'])
        bsdf.inputs['Emission Strength'].default_value = glow
    return m
