# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only
"""A quick look at a mesh without waiting for Blender's renderer: a small depth-buffer painter in numpy.

Used while working (forms, poses, silhouettes, textures). It lights with one lamp, a rim and soft contact
shading, so it is close enough to judge shapes by. Finished pictures come from Cycles and from the game.
"""
import math

import numpy as np


def camera(target, dist, az=0.0, el=0.0, fov=20.0, ortho=None):
    a, e = math.radians(az), math.radians(el)
    d = np.array([math.sin(a) * math.cos(e), -math.cos(a) * math.cos(e), math.sin(e)])
    f = -d; r = np.cross(f, [0, 0, 1.0]); r /= np.linalg.norm(r); u = np.cross(r, f)
    return dict(o=np.asarray(target, float) + d * dist, r=r, u=u, f=f, k=1 / math.tan(math.radians(fov) / 2), ortho=ortho)


def smooth_normals(p, t):
    n = np.cross(p[t[:, 1]] - p[t[:, 0]], p[t[:, 2]] - p[t[:, 0]])
    out = np.zeros_like(p)
    for i in range(3):
        for a in range(3):
            out[:, a] += np.bincount(t[:, i], n[:, a], len(p))
    return out / np.maximum(np.linalg.norm(out, axis=1, keepdims=True), 1e-12)


def frame(P, UV, N, tid):
    """The renderer's own tangent frame at each texel: columns T, B for texture coordinates with v pointing up."""
    E1, E2 = P[:, 1] - P[:, 0], P[:, 2] - P[:, 0]
    U1, U2 = UV[:, 1] - UV[:, 0], UV[:, 2] - UV[:, 0]
    a, b = np.cross(E2[tid], N), np.cross(N, E1[tid])
    T = a * U1[tid, 0:1] + b * U2[tid, 0:1]
    B = a * U1[tid, 1:2] + b * U2[tid, 1:2]
    s = 1 / np.sqrt(np.maximum(np.maximum((T * T).sum(1), (B * B).sum(1)), 1e-30))[:, None]
    return T * s, B * s


def _blur(im, r):
    k = 2 * r + 1
    for ax in (0, 1):
        c = np.cumsum(np.pad(im, [(r + 1, r) if a == ax else (0, 0) for a in range(2)], 'edge'), axis=ax)
        im = (np.take(c, range(k, c.shape[ax]), ax) - np.take(c, range(0, c.shape[ax] - k), ax)) / k
    return im


def _read(tex, uv):
    """A texture read between its texels."""
    h, w = tex.shape[:2]; x, y = np.clip(uv[:, 0] * w - .5, 0, w - 1.001), np.clip(uv[:, 1] * h - .5, 0, h - 1.001)
    i, j = x.astype(int), y.astype(int); a, b = (x - i)[:, None], (y - j)[:, None]
    return (tex[j, i] * (1 - a) + tex[j, i + 1] * a) * (1 - b) + (tex[j + 1, i] * (1 - a) + tex[j + 1, i + 1] * a) * b


def draw(items, cam, size=(420, 640), ss=2, back=(.17, .185, .20), key=(-.45, -.65, .62), wire=False, flat=None, exposure=1.0):
    """items: dicts with p, t and optionally n, color (one, or per point), uv (per triangle corner) and maps (color, normal frame ready), rough."""
    W, H = size[0] * ss, size[1] * ss
    depth = np.full(W * H, 1e9); img = np.zeros((W * H, 3)); nor = np.zeros((W * H, 3)); hitm = np.zeros(W * H, bool)
    for it in items:
        p, t = np.asarray(it['p'], float), np.asarray(it['t'])
        q = p - cam['o']; x, y, z = q @ cam['r'], q @ cam['u'], q @ cam['f']
        s = H / 2 * (cam['k'] / z if not cam['ortho'] else 2 / cam['ortho'])
        sx, sy = W / 2 + x * s, H / 2 - y * s
        P = np.stack([sx[t], sy[t]], -1)
        det = (P[:, 1, 0] - P[:, 0, 0]) * (P[:, 2, 1] - P[:, 0, 1]) - (P[:, 2, 0] - P[:, 0, 0]) * (P[:, 1, 1] - P[:, 0, 1])
        ok = (np.abs(det) > 1e-9) & (z[t].min(1) > .01)
        if not it.get('double', True):
            ok &= det < 0
        T = np.nonzero(ok)[0]; P, det = P[T], det[T]
        lo = np.clip(np.ceil(P.min(1) - .5), 0, [W - 1, H - 1]).astype(int); hi = np.clip(np.floor(P.max(1) + .5), 0, [W - 1, H - 1]).astype(int)
        w = np.maximum(hi - lo + 1, 0); n = w[:, 0] * w[:, 1]
        i = np.repeat(np.arange(len(T)), n); off = np.arange(n.sum()) - np.repeat(np.cumsum(n) - n, n)
        px = lo[i, 0] + off % w[i, 0]; py = lo[i, 1] + off // w[i, 0]
        dx, dy = px - P[i, 0, 0], py - P[i, 0, 1]
        b = (dx * (P[i, 2, 1] - P[i, 0, 1]) - (P[i, 2, 0] - P[i, 0, 0]) * dy) / det[i]
        c = ((P[i, 1, 0] - P[i, 0, 0]) * dy - dx * (P[i, 1, 1] - P[i, 0, 1])) / det[i]
        a = 1 - b - c
        m = (a >= -1e-4) & (b >= -1e-4) & (c >= -1e-4)
        i, px, py, B = i[m], px[m], py[m], np.column_stack([a, b, c])[m]
        tri = t[T[i]]; zz = (z[tri] * B).sum(1); k = py * W + px
        front = zz < depth[k] - 1e-6
        i, k, zz, B, tri = i[front], k[front], zz[front], B[front], tri[front]
        o = np.argsort(-zz, kind='stable'); i, k, zz, B, tri = i[o], k[o], zz[o], B[o], tri[o]
        away = det[i] > 0                                                                # seen from behind
        N = it.get('n'); N = smooth_normals(p, t) if N is None else N
        nn = np.einsum('ij,ijk->ik', B, N[tri])
        col = np.asarray(it.get('color', (.55, .52, .46)), float)
        cc = np.einsum('ij,ijk->ik', B, col[tri]) if col.ndim == 2 else np.broadcast_to(col, (len(k), 3)).copy()
        if 'uv' in it:
            uv = np.einsum('ij,ijk->ik', B, it['uv'][T[i]])
            tx = _read(it['map'], uv); cc = tx[:, :3]
            if tx.shape[1] > 3:
                keep = tx[:, 3] > .5
                k, zz, cc, nn, uv, i, B, away = k[keep], zz[keep], cc[keep], nn[keep], uv[keep], i[keep], B[keep], away[keep]
            if 'tmap' in it:                                                             # the normal map, as the game reads it
                nn = nn / np.maximum(np.linalg.norm(nn, axis=1, keepdims=True), 1e-9)
                TT, BB = frame(p[t[T]], it['uv'][T], nn, i); m = _read(it['tmap'], uv) * 2 - 1
                nn = TT * m[:, :1] + BB * m[:, 1:2] + nn * m[:, 2:]
        if wire:
            L = np.stack([np.linalg.norm(P[i, 1] - P[i, 2], axis=1), np.linalg.norm(P[i, 2] - P[i, 0], axis=1), np.linalg.norm(P[i, 0] - P[i, 1], axis=1)], 1)
            hgt = B * np.abs(det[i])[:, None] / np.maximum(L, 1e-6)
            hide = it.get('hide_edge')
            if hide is not None:
                hgt = np.where(hide[T[i]], 1e9, hgt)
            cc = np.where((hgt.min(1) < .6 * ss)[:, None], .02, cc)
        depth[k] = zz; img[k] = cc; nor[k] = np.where(away[:, None], -nn, nn); hitm[k] = True
    nor /= np.maximum(np.linalg.norm(nor, axis=1, keepdims=True), 1e-9)
    if flat is not None:
        out = np.where(hitm[:, None], flat, 1.0 if back is None else back).reshape(H, W, 3)
        return out.reshape(size[1], ss, size[0], ss, 3).mean((1, 3))
    view = cam['f']
    K = np.asarray(key, float); K = K[0] * cam['r'] + K[2] * np.array([0, 0, 1.0]) - abs(K[1]) * cam['f']; K /= np.linalg.norm(K)
    dif = np.clip((nor @ K + .15) / 1.15, 0, 1)
    rimd = np.clip(1 + nor @ view, 0, 1) ** 3 * np.clip(nor[:, 2] * .5 + .6, 0, 1)
    D = np.where(hitm, depth, np.nan).reshape(H, W)
    Df = np.where(np.isnan(D), np.nanmax(D) + .05, D)
    ao = np.ones((H, W))
    for r, g in ((3 * ss, 26), (9 * ss, 10)):
        ao *= np.clip(1 - np.clip(Df - _blur(Df, r), 0, .03) * g, .35, 1)
    half = norm3(K - view); sp = np.clip(nor @ half, 0, 1) ** 28 * .10
    amb = .30 + .16 * nor[:, 2]
    lit = img * (dif[:, None] * np.array([1.55, 1.48, 1.38]) + (amb * ao.ravel())[:, None] * np.array([.92, .98, 1.06])) * (.45 + .55 * ao.ravel()[:, None]) + (rimd * .16)[:, None] * [.8, .9, 1] + sp[:, None]
    lit = lit * exposure
    lit = np.where(hitm[:, None], np.clip(lit / (1 + lit * .25), 0, 1) ** (1 / 2.2), np.asarray(back))
    return lit.reshape(H, W, 3).reshape(size[1], ss, size[0], ss, 3).mean((1, 3))


def norm3(v):
    return v / np.linalg.norm(v)


def page(ims, cols, gap=4, back=.03):
    h, w = ims[0].shape[:2]; rows = math.ceil(len(ims) / cols)
    out = np.full((rows * (h + gap) + gap, cols * (w + gap) + gap, 3), back)
    for i, im in enumerate(ims):
        y, x = gap + (i // cols) * (h + gap), gap + (i % cols) * (w + gap); out[y:y + h, x:x + w] = im
    return out


def save(path, im):
    a = (np.clip(im, 0, 1) * 255 + .5).astype(np.uint8)
    try:
        import cv2
        cv2.imwrite(str(path), a[:, :, ::-1])
    except ImportError:
        import OpenImageIO as oiio
        b = oiio.ImageBuf(oiio.ImageSpec(a.shape[1], a.shape[0], 3, oiio.UINT8)); b.set_pixels(oiio.ROI(), np.ascontiguousarray(a)); b.write(str(path))
    return str(path)
