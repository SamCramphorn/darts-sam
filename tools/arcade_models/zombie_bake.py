# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only
"""From heavy sculpt to light game mesh: retopology, unwrapping, and carrying the detail over into textures.

The projection is our own (rays from each texel of the light mesh to the heavy one), for two reasons: every
later layer of paint can be worked out from the true position on the body, so nothing shows at a texture
seam; and the normal map is solved against the exact frame the game's renderer builds from the texture
coordinates (three.js getTangentFrame), so the light mesh shades like the sculpt without extra data.
"""
import math

import bpy
import numpy as np
from mathutils.bvhtree import BVHTree

import zombie_blend as zb
from zombie_look import frame


class Part:
    """One piece of the character. lo: points, faces, corner coordinates. hi: heavy points, triangles, normals, extras per point."""
    def __init__(self, name, p, f, uv=None, hi=None, density=1.0, cage=.01, grid=None, bake=None, piece=None, extra=None):
        self.name, self.p, self.f = name, np.asarray(p, float), [list(map(int, x)) for x in f]
        self.uv = uv                                    # list of per-face corner coordinates, any scale
        self.hi, self.density, self.cage = hi, density, cage
        self.piece, self.extra = piece, extra or {}     # which pattern piece each face belongs to; anything else the paint needs
        self.grid = grid                                # pattern coordinates per face corner, for clothes
        self.bake = [True] * len(self.f) if bake is None else list(bake)      # False: shares another face's texture


def heavy(p, faces, attrs=None, normals=None):
    """A heavy mesh ready for projection."""
    f = np.asarray(faces)
    t = f if f.shape[1] == 3 else np.vstack([f[:, [0, 1, 2]], f[:, [0, 2, 3]]])
    if normals is None:
        n = np.cross(p[t[:, 1]] - p[t[:, 0]], p[t[:, 2]] - p[t[:, 0]])
        normals = np.zeros_like(p)
        for i in range(3):
            for a in range(3):
                normals[:, a] += np.bincount(t[:, i], n[:, a], len(p))
        normals /= np.maximum(np.linalg.norm(normals, axis=1, keepdims=True), 1e-12)
    return dict(p=np.asarray(p, float), t=t.astype(np.int32), n=normals, a=dict(attrs or {}))


def curvature(p, t, scale=.004):
    """How much each point stands proud (+) or sits in a groove (-), about -1 to 1, against surroundings `scale` metres wide and up."""
    e = np.unique(np.sort(np.vstack([t[:, [0, 1]], t[:, [1, 2]], t[:, [2, 0]]]), 1), axis=0)
    size = np.median(np.linalg.norm(p[e[:, 0]] - p[e[:, 1]], axis=1))
    n = max(1, int((scale / (size * 1.2)) ** 2))
    q0 = zb.smooth_points(p, e, max(1, n // 3), None, .7)                                 # the grid's own noise goes first
    nr = heavy(q0, t)['n']
    out, q = 0, q0
    for k in (n, n * 4):
        w = zb.smooth_points(q, e, k, None, .7)
        out = out + ((q0 - w) * nr).sum(1) / (scale * .16 * math.sqrt(k / n)); q = w
    return np.clip(out * .5, -1, 1)


# ---------- retopology ----------

def quads(ob, count, preserve=False, seed=1):
    """Even quads that follow the form (QuadriFlow). Done at a hundred times the size: the operator refuses edges under 0.1 mm."""
    zb.activate(ob)
    zb.set_verts(ob.data, zb.verts(ob.data) * 100)
    before = len(ob.data.polygons)
    bpy.ops.object.quadriflow_remesh(mode='FACES', target_faces=int(count), use_preserve_boundary=preserve, use_preserve_sharp=False,
                                     use_mesh_symmetry=False, smooth_normals=False, seed=seed)
    if len(ob.data.polygons) == before:
        raise RuntimeError('QuadriFlow would not take the mesh')
    zb.set_verts(ob.data, zb.verts(ob.data) / 100)
    return ob


def reduce(ob, count, group=None):
    """Fewer triangles, spent where the form needs them."""
    zb.activate(ob)
    n = len(zb.tris(ob.data))
    m = ob.modifiers.new('less', 'DECIMATE'); m.ratio = min(1.0, count / n); m.use_collapse_triangulate = True
    if group:
        m.vertex_group = group; m.vertex_group_factor = 1.0
    bpy.ops.object.modifier_apply(modifier=m.name)
    return ob


def pick(p, faces, keep, crumb=None):
    """The part of a mesh whose faces satisfy keep(face centres), renumbered. Only the largest connected piece stays,
    or every piece of at least `crumb` faces."""
    f = np.asarray(faces); f = f[keep(p[f].mean(1))]
    lab = np.arange(len(p)); e = np.vstack([f[:, [i, (i + 1) % f.shape[1]]] for i in range(f.shape[1])])
    while True:                                                                           # loose crumbs go: only the largest piece stays
        new = lab.copy(); np.minimum.at(new, e[:, 0], lab[e[:, 1]]); np.minimum.at(new, e[:, 1], new[e[:, 0]]); new = new[new]
        if (new == lab).all():
            break
        lab = new
    who = lab[f[:, 0]]; size = np.bincount(who); f = f[size[who] >= (size.max() if crumb is None else crumb)]
    u, inv = np.unique(f, return_inverse=True)
    return p[u], inv.reshape(f.shape)


def faces_of(me):
    return [list(p.vertices) for p in me.polygons]


def clean(p, faces):
    """Drops faces that lost their area or lie exactly on another, then points nothing uses."""
    seen, out = set(), []
    for f in faces:
        k = tuple(sorted(f))
        if len(set(f)) == len(f) and k not in seen and area3(p, f) > 1e-10:
            seen.add(k); out.append(f)
    u, inv = np.unique(np.concatenate(out), return_inverse=True)
    k, new = 0, []
    for f in out:
        new.append([int(i) for i in inv[k:k + len(f)]]); k += len(f)
    return p[u], new


def lay_under(p, others, cloth, way, gap):
    """Moves a patch of skin along `way` until it follows the cloth over it, `gap` behind, keeping its own small shapes."""
    way = way / np.linalg.norm(way); u = np.cross(way, [0, 0, 1.0]); u /= np.linalg.norm(u); w = np.cross(u, way)
    mid = p.mean(0); size = np.abs((p - mid) @ np.column_stack([u, w])).max()

    def fit(x, d):
        a, b = (x - mid) @ u / size, (x - mid) @ w / size
        return np.column_stack([np.ones(len(a)), a, b, a * a, a * b, b * b]), d
    c = cloth[(np.abs((cloth - mid) @ u) < size * 1.1) & (np.abs((cloth - mid) @ w) < size * 1.1)]
    d = (c - mid) @ way; c, d = c[d > np.median(d[d > 0]) - .03] if (d > 0).any() else c, d[d > np.median(d[d > 0]) - .03] if (d > 0).any() else d
    A, y = fit(c, d); over, *_ = np.linalg.lstsq(A, y, rcond=None)
    A, y = fit(p, (p - mid) @ way); own, *_ = np.linalg.lstsq(A, y, rcond=None)
    return [x + (fit(x, 0)[0] @ (over - own) - gap)[:, None] * way for x in [p] + list(others)]


def settle(p, faces, clay, rounds=3, relax=.25, keep=None):
    """Pulls a light mesh back onto the sculpt's surface after retopology."""
    e = np.array(sorted({tuple(sorted((f[i], f[(i + 1) % len(f)]))) for f in faces for i in range(len(f))}))
    for _ in range(rounds):
        p = zb.smooth_points(p, e, 1, keep, relax)
        for _ in range(3):
            p = p - clay.gradient(p) * np.clip(clay.sample(p), -.004, .004)[:, None] * .9
    return p


# ---------- texture coordinates ----------

def unwrap(p, faces, label, method='ANGLE_BASED', weight=None):
    """Cuts the mesh between differently labelled faces and lays each piece flat. Returns corner coordinates per face, in metres.
    weight: label -> how much more texture that piece deserves."""
    ob = zb.to_object('uv', p, faces)
    me = ob.data
    if len(me.polygons) != len(faces):
        raise RuntimeError('faces were lost while unwrapping')
    lab = np.asarray(label)
    owner = {}
    for fi, f in enumerate(faces):
        for i in range(len(f)):
            owner.setdefault(tuple(sorted((f[i], f[(i + 1) % len(f)]))), []).append(fi)
    for ed in me.edges:
        fs = owner.get(tuple(sorted(ed.vertices)), [])
        ed.use_seam = len({lab[x] for x in fs}) > 1
    me.uv_layers.new(name='uv')
    zb.activate(ob)
    bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.unwrap(method=method, margin=.01, **(dict(iterations=60) if method == 'MINIMUM_STRETCH' else {}))
    bpy.ops.object.mode_set(mode='OBJECT')
    uv = np.empty(len(me.loops) * 2, np.float32); me.uv_layers[0].uv.foreach_get('vector', uv); uv = uv.reshape(-1, 2).astype(float)
    out, k = [], 0
    for f in faces:
        out.append(uv[k:k + len(f)].copy()); k += len(f)
    bpy.data.objects.remove(ob)
    for v in np.unique(lab):                                                              # a piece that would not lie flat (a torn ear) is cut up instead
        own = np.nonzero(lab == v)[0]; flat = [i for i in own if area2(out[i]) < 1e-13]
        if flat:
            own = own if len(flat) > .2 * len(own) else flat
            for i, c in zip(own, smart(p, [faces[i] for i in own])):
                out[i] = c + [10 + 2 * int(v), 10]
    out = true_scale(p, faces, out)
    return out if weight is None else [c * weight.get(int(k), 1.0) for c, k in zip(out, lab)]


def smart(p, faces, angle=66):
    """Lets Blender cut a busy shape (hair, gums) into flat pieces by itself."""
    ob = zb.to_object('uv', p, faces); me = ob.data
    if len(me.polygons) != len(faces):
        raise RuntimeError('faces were lost while unwrapping')
    me.uv_layers.new(name='uv'); zb.activate(ob)
    bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.smart_project(angle_limit=math.radians(angle), island_margin=.002)
    bpy.ops.object.mode_set(mode='OBJECT')
    uv = np.empty(len(me.loops) * 2, np.float32); me.uv_layers[0].uv.foreach_get('vector', uv); uv = uv.reshape(-1, 2).astype(float)
    out, k = [], 0
    for f in faces:
        out.append(uv[k:k + len(f)].copy()); k += len(f)
    bpy.data.objects.remove(ob)
    return true_scale(p, faces, out)


def islands(faces, uv):
    """Connected pieces in texture space: an island number per face."""
    parent = list(range(len(faces)))

    def find(a):
        while parent[a] != a:
            parent[a] = parent[parent[a]]; a = parent[a]
        return a
    seen = {}
    for i, f in enumerate(faces):
        for v, c in zip(f, uv[i]):
            k = (v, round(float(c[0]), 5), round(float(c[1]), 5))
            if k in seen:
                parent[find(i)] = find(seen[k])
            else:
                seen[k] = i
    roots = {}
    return np.array([roots.setdefault(find(i), len(roots)) for i in range(len(faces))])


def area3(p, f):
    a = 0
    for i in range(1, len(f) - 1):
        a += np.linalg.norm(np.cross(p[f[i]] - p[f[0]], p[f[i + 1]] - p[f[0]])) / 2
    return a


def area2(c):
    x, y = c[:, 0], c[:, 1]
    return abs((x * np.roll(y, -1) - y * np.roll(x, -1)).sum()) / 2


def true_scale(p, faces, uv):
    """Every island at the size it has on the body."""
    isl = islands(faces, uv)
    A3 = np.bincount(isl, [area3(p, f) for f in faces]); A2 = np.bincount(isl, [area2(c) for c in uv])
    s = np.sqrt(A3 / np.maximum(A2, 1e-12))
    return [c * s[isl[i]] for i, c in enumerate(uv)]


def pack(parts, margin=.004):
    """Lays all pieces out on one square. Faces with bake=False ride along on the island they share."""
    pts, faces, uvs, own = [], [], [], []
    base = 0
    for pi, pt in enumerate(parts):
        for fi, f in enumerate(pt.f):
            if not pt.bake[fi]:
                continue
            own.append((pi, fi)); c = np.asarray(pt.uv[fi], float) * pt.density
            faces.append(list(range(base, base + len(f)))); base += len(f)
            pts.extend((x, y, pi * 10.0) for x, y in c); uvs.append(c)
    # weld corners that share a texture point, so Blender sees the islands
    P = np.array(pts); key = np.round(P, 6)
    _, first, inv = np.unique(key, axis=0, return_index=True, return_inverse=True)
    inv = inv.ravel()
    ob = zb.to_object('pack', P[first], [[int(inv[i]) for i in f] for f in faces])
    me = ob.data
    if len(me.polygons) != len(faces):
        raise RuntimeError(f'pack lost faces: {len(me.polygons)} of {len(faces)}')
    lay = me.uv_layers.new(name='uv')
    lay.uv.foreach_set('vector', np.concatenate(uvs).astype(np.float32).ravel())
    zb.activate(ob)
    bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.select_all(action='SELECT')
    bpy.ops.uv.pack_islands(rotate=True, rotate_method='ANY', scale=True, margin_method='FRACTION', margin=margin, shape_method='CONCAVE')
    bpy.ops.object.mode_set(mode='OBJECT')
    q = np.empty(len(me.loops) * 2, np.float32); me.uv_layers[0].uv.foreach_get('vector', q); q = q.reshape(-1, 2).astype(float)
    k = 0
    out = [[None] * len(pt.f) for pt in parts]
    src = {}
    for (pi, fi), c in zip(own, uvs):
        out[pi][fi] = q[k:k + len(c)]; k += len(c)
        src.setdefault(pi, []).append((c, out[pi][fi]))
    bpy.data.objects.remove(ob)
    for pi, pt in enumerate(parts):                        # shared faces: the same move their island made
        for fi, f in enumerate(pt.f):
            if out[pi][fi] is None:
                c = np.asarray(pt.uv[fi], float) * pt.density
                best = min(src[pi], key=lambda s: np.abs(s[0].mean(0) - c.mean(0)).sum())
                A = np.column_stack([best[0], np.ones(len(best[0]))])
                M, *_ = np.linalg.lstsq(A, best[1], rcond=None)
                out[pi][fi] = np.column_stack([c, np.ones(len(c))]) @ M
        pt.at = out[pi]
    used = sum(area2(c) for pt in parts for c, b in zip(pt.at, pt.bake) if b)
    return used


# ---------- projection ----------

def light_normals(p, tri):
    n = np.cross(p[tri[:, 1]] - p[tri[:, 0]], p[tri[:, 2]] - p[tri[:, 0]])
    out = np.zeros_like(p)
    ang = np.empty((len(tri), 3))
    for i in range(3):
        a, b = p[tri[:, (i + 1) % 3]] - p[tri[:, i]], p[tri[:, (i + 2) % 3]] - p[tri[:, i]]
        c = (a * b).sum(1) / np.maximum(np.linalg.norm(a, axis=1) * np.linalg.norm(b, axis=1), 1e-12)
        ang[:, i] = np.arccos(np.clip(c, -1, 1))
    n /= np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-12)
    for i in range(3):
        for a in range(3):
            out[:, a] += np.bincount(tri[:, i], n[:, a] * ang[:, i], len(p))
    return out / np.maximum(np.linalg.norm(out, axis=1, keepdims=True), 1e-12)


def split(f):
    """Triangles of a face, cut the way the exporter will."""
    return [(0, 1, 2)] if len(f) == 3 else [(0, i, i + 1) for i in range(1, len(f) - 1)]


def raster(uv, size):
    """Which triangle covers each texel. uv: (triangles, 3, 2). Returns triangle number, weights and texel index for every covered texel."""
    P = uv * size - .5
    lo = np.clip(np.floor(P.min(1)).astype(int), 0, size - 1); hi = np.clip(np.ceil(P.max(1)).astype(int), 0, size - 1)
    w = hi - lo + 1
    n = w[:, 0] * w[:, 1]
    tid = np.repeat(np.arange(len(uv)), n)
    off = np.arange(n.sum()) - np.repeat(np.cumsum(n) - n, n)
    x = lo[tid, 0] + off % w[tid, 0]; y = lo[tid, 1] + off // w[tid, 0]
    a, b, c = P[:, 0], P[:, 1], P[:, 2]
    det = (b[:, 0] - a[:, 0]) * (c[:, 1] - a[:, 1]) - (c[:, 0] - a[:, 0]) * (b[:, 1] - a[:, 1])
    det = np.where(np.abs(det) < 1e-12, 1e-12, det)
    dx, dy = x - a[tid, 0], y - a[tid, 1]
    wb = (dx * (c[tid, 1] - a[tid, 1]) - (c[tid, 0] - a[tid, 0]) * dy) / det[tid]
    wc = ((b[tid, 0] - a[tid, 0]) * dy - dx * (b[tid, 1] - a[tid, 1])) / det[tid]
    wa = 1 - wb - wc
    ok = np.minimum(np.minimum(wa, wb), wc) > -.02
    tid, W, px = tid[ok], np.clip(np.column_stack([wa, wb, wc])[ok], 0, 1), (y * size + x)[ok]
    _, keep = np.unique(px, return_index=True)
    W = W[keep]
    return tid[keep], W / W.sum(1, keepdims=True), px[keep]


def project(part, size, log=print):
    """For every texel of the part: where it is on the light mesh and what the heavy mesh holds there."""
    tri, cuv, pat, share, own = [], [], [], [], []
    for fi, f in enumerate(part.f):
        for a, b, c in split(f):
            tri.append((f[a], f[b], f[c])); cuv.append(part.at[fi][[a, b, c]]); share.append(part.bake[fi]); own.append(fi)
            if part.grid is not None:
                pat.append(np.asarray(part.grid[fi])[[a, b, c]])
    tri, cuv, share = np.array(tri), np.array(cuv), np.array(share)
    nl = light_normals(part.p, tri)
    sel = np.nonzero(share)[0]
    t, W, px = raster(cuv[sel], size)
    t = sel[t]
    P = np.einsum('ij,ijk->ik', W, part.p[tri[t]])
    N = np.einsum('ij,ijk->ik', W, nl[tri[t]]); N /= np.maximum(np.linalg.norm(N, axis=1, keepdims=True), 1e-12)
    out = dict(px=px, tid=t, W=W, P=P, N=N, tri=tri, cuv=cuv, face=np.array(own)[t])
    if part.grid is not None:
        out['grid'] = np.einsum('ij,ijk->ik', W, np.array(pat)[t])
    out['uvp'] = np.einsum('ij,ijk->ik', W, cuv[t])
    h = part.hi
    if h is None:
        out['p'], out['n'], out['a'] = P, N, {}
        out['T'], out['B'] = frame(part.p[tri], cuv, N, t)
        return out
    bvh = BVHTree.FromPolygons(h['p'].tolist(), h['t'].tolist(), all_triangles=True)
    O, D = P + N * part.cage, -N
    idx = np.empty(len(P), np.int64); loc = np.empty((len(P), 3)); miss = 0
    ray, near, far = bvh.ray_cast, bvh.find_nearest, part.cage * 2.2
    for i, (o, d) in enumerate(zip(O.tolist(), D.tolist())):
        hit = ray(o, d, far)
        if hit[2] is None:
            hit = near(P[i].tolist()); miss += 1
        idx[i] = hit[2]; loc[i] = hit[0]
    q = h['t'][idx]
    a, b, c = h['p'][q[:, 0]], h['p'][q[:, 1]], h['p'][q[:, 2]]
    v0, v1, v2 = b - a, c - a, loc - a
    d00, d01, d11 = (v0 * v0).sum(1), (v0 * v1).sum(1), (v1 * v1).sum(1)
    d20, d21 = (v2 * v0).sum(1), (v2 * v1).sum(1)
    den = np.maximum(d00 * d11 - d01 * d01, 1e-24)
    w1 = np.clip((d11 * d20 - d01 * d21) / den, 0, 1); w2 = np.clip((d00 * d21 - d01 * d20) / den, 0, 1)
    w0 = np.clip(1 - w1 - w2, 0, 1); s = w0 + w1 + w2
    w = np.column_stack([w0, w1, w2]) / s[:, None]
    n = np.einsum('ij,ijk->ik', w, h['n'][q]); n /= np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-12)
    out['p'], out['n'] = loc, n
    out['a'] = {k: np.einsum('ij,ij...->i...', w, v[q]) for k, v in h['a'].items()}
    out['T'], out['B'] = frame(part.p[tri], cuv, N, t)
    log(f'  project {part.name}: {len(P)} texels, {miss} by nearest point')
    return out


def tangent_normal(s, n):
    """The normal map value that makes the renderer show normal n at each texel."""
    nz = (n * s['N']).sum(1, keepdims=True)
    r = n - nz * s['N']
    T, B = s['T'], s['B']
    tt, tb, bb = (T * T).sum(1), (T * B).sum(1), (B * B).sum(1)
    rt, rb = (r * T).sum(1), (r * B).sum(1)
    det = np.maximum(tt * bb - tb * tb, 1e-9)
    m = np.column_stack([(bb * rt - tb * rb) / det, (tt * rb - tb * rt) / det, np.maximum(nz[:, 0], .08)])
    return m / np.linalg.norm(m, axis=1, keepdims=True)


def bump(p, n, height, eps=.0006):
    """Tilts normals n by a height function of position: fine grain that would be too small to sculpt."""
    h0 = height(p)
    g = np.column_stack([(height(p + d) - h0) / eps for d in np.eye(3) * eps])
    g = g - (g * n).sum(1, keepdims=True) * n
    q = n - g
    return q / np.maximum(np.linalg.norm(q, axis=1, keepdims=True), 1e-9)


# ---------- images ----------

def fill(size, px, val, back=0.0):
    im = np.full((size * size, val.shape[1]), back, np.float32); im[px] = val
    m = np.zeros(size * size, bool); m[px] = True
    return im.reshape(size, size, -1), m.reshape(size, size)


def bleed(im, m, steps=8):
    """Spreads the paint past the edge of each island, so no seam shows when the texture is shrunk."""
    im, m = im.copy(), m.copy()
    for _ in range(steps):
        s = np.zeros_like(im); c = np.zeros(m.shape, np.float32)
        for dy, dx in ((0, 1), (0, -1), (1, 0), (-1, 0), (1, 1), (1, -1), (-1, 1), (-1, -1)):
            mm = np.roll(m, (dy, dx), (0, 1)); ii = np.roll(im, (dy, dx), (0, 1))
            s += ii * mm[..., None]; c += mm
        new = ~m & (c > 0)
        im[new] = s[new] / c[new][:, None]; m |= new
    return im, m


def half(im, m):
    """Down to half size, counting only painted texels."""
    h, w = m.shape
    ww = m.astype(np.float32).reshape(h // 2, 2, w // 2, 2)
    v = (im * m[..., None]).reshape(h // 2, 2, w // 2, 2, -1).sum((1, 3)); c = ww.sum((1, 3))
    return v / np.maximum(c, 1e-6)[..., None], c > 0


def srgb(c):
    c = np.clip(c, 0, 1)
    return np.where(c <= .0031308, c * 12.92, 1.055 * c ** (1 / 2.4) - .055)


def linear(c):
    c = np.asarray(c, float)
    return np.where(c <= .04045, c / 12.92, ((c + .055) / 1.055) ** 2.4)


def hexcol(h):
    """A palette colour as linear light."""
    h = h.lstrip('#')
    return linear(np.array([int(h[i:i + 2], 16) for i in (0, 2, 4)]) / 255)


def save_png(path, im):
    """im: rows from the bottom up (Blender's way), values 0..1 as they should be stored."""
    import OpenImageIO as oiio
    a = (np.clip(im[::-1], 0, 1) * 255 + .5).astype(np.uint8)
    spec = oiio.ImageSpec(a.shape[1], a.shape[0], a.shape[2], oiio.UINT8)
    spec.attribute('oiio:UnassociatedAlpha', 1)                                           # or it divides the colour by the cover, and torn edges glow
    b = oiio.ImageBuf(spec)
    b.set_pixels(oiio.ROI(), np.ascontiguousarray(a)); b.write(str(path))
    return str(path)
