# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only
"""Skeleton and skin weights.

Weights are worked out on the sculpted body, where the surface is even: each point starts with the bone whose
flesh it lies in, then the borders are softened along the skin (never through the air, so one finger never
drags its neighbour). Clothes and the light meshes read their weights from the body under them.
"""
import bpy
import numpy as np
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree

import zombie_blend as zb
from zombie_clay import smoothstep, vec

MAX_INFLUENCES = 4


def bones(fig, jaw=None, chin=None, crown=None, extra=()):
    """[(name, parent, head, tail)]: at most 45, the game's limit. extra: bones for hair, ties, sacks."""
    j, k = fig.j, fig.k
    up = j['chest'] * .55 + j['neck'] * .45
    mid = j['spine'] * .5 + j['chest'] * .5
    crown = j['eyes'] + vec(0, .01, .115) * fig.hk if crown is None else crown
    out = [
        ('root', None, vec(0, 0, 0), vec(0, 0, .15)),
        ('hips', 'root', j['hips'], mid), ('spine', 'hips', mid, j['chest']), ('ribs', 'spine', j['chest'], up),
        ('chest', 'ribs', up, j['neck']), ('neck', 'chest', j['neck'], j['head']), ('head', 'neck', j['head'], crown),
    ]
    if jaw is not None:
        out.append(('jaw', 'head', jaw, chin))
    for n in ('.L', '.R'):
        E, W = j['fore' + n], j['hand' + n]
        half = E * .5 + W * .5
        out += [('clavicle' + n, 'chest', j['clavicle' + n], j['arm' + n]), ('arm' + n, 'clavicle' + n, j['arm' + n], E),
                ('fore' + n, 'arm' + n, E, half), ('twist' + n, 'fore' + n, half, W), ('hand' + n, 'twist' + n, W, j.get('middle1' + n, W + (W - E) * .4))]
        if 'index1' + n in j:
            out += [('thumb1' + n, 'hand' + n, j['thumb1' + n], j['thumb2' + n]), ('thumb2' + n, 'thumb1' + n, j['thumb2' + n], j['thumb4' + n]),
                    ('index1' + n, 'hand' + n, j['index1' + n], j['index2' + n]), ('index2' + n, 'index1' + n, j['index2' + n], j['index4' + n]),
                    ('middle1' + n, 'hand' + n, j['middle1' + n], j['middle2' + n]), ('middle2' + n, 'middle1' + n, j['middle2' + n], j['middle4' + n]),
                    ('ring1' + n, 'hand' + n, j['ring1' + n], j['ring2' + n]), ('ring2' + n, 'ring1' + n, j['ring2' + n], j['ring4' + n])]
        out += [('thigh' + n, 'hips', j['thigh' + n], j['shin' + n]), ('shin' + n, 'thigh' + n, j['shin' + n], j['foot' + n]),
                ('foot' + n, 'shin' + n, j['foot' + n], j['toe' + n]), ('toe' + n, 'foot' + n, j['toe' + n], j['toe' + n] + vec(0, -.07, 0) * k)]
    out += list(extra)
    if len(out) > 45:
        raise ValueError(f'{len(out)} bones, the limit is 45')
    return out


def flesh(fig):
    """Which bone each part of the body belongs to: bone -> tapered capsules (a, b, radius a, radius b)."""
    j, k = fig.j, fig.k
    r, q, a = fig.r, fig.r['leg_r'] * fig.k, fig.r['arm_r'] * fig.k
    C = lambda p, d: j[p] + vec(d) * k
    up = j['chest'] * .55 + j['neck'] * .45
    mid = j['spine'] * .5 + j['chest'] * .5
    be, ch, hp = r['belly'], r['chest'], r['hips']
    f = {
        'hips': [(C('hips', (-.07 * hp, 0, -.03)), C('hips', (.07 * hp, 0, -.03)), .088 * hp * k, .088 * hp * k), (j['hips'], mid, .10 * be * k, .10 * be * k)],
        'spine': [(mid, j['chest'], .105 * be * k, .115 * ch * k)],
        'ribs': [(j['chest'] + vec(0, -.02, .02) * k, up + vec(0, -.02, 0) * k, .125 * ch * k, .125 * ch * k)],
        'chest': [(up + vec(-.07 * ch, -.015, .02) * k, up + vec(.07 * ch, -.015, .02) * k, .095 * ch * k, .095 * ch * k), (up, j['neck'] - vec(0, .02, .02) * k, .10 * k, .055 * k)],
        'neck': [(j['neck'] - vec(0, .015, 0) * k, j['head'] - vec(0, .012, .015) * k, .050 * k, .048 * k)],
        'head': [(j['eyes'] + vec(0, -.03, -.02) * fig.hk, j['eyes'] + vec(0, .03, .03) * fig.hk, .078 * fig.hk, .085 * fig.hk)],
    }
    for n in ('.L', '.R'):
        s = 1 if n == '.L' else -1
        S, E, W, H, K, A = (j[x + n] for x in ('arm', 'fore', 'hand', 'thigh', 'shin', 'foot'))
        half = E * .5 + W * .5
        f['clavicle' + n] = [(C('clavicle' + n, (s * .035, .01, .004)), S + vec(-s * .02, .004, .022) * k, .030 * k, .038 * k)]
        f['arm' + n] = [(S + (E - S) * .06, E, .046 * a, .030 * a)]
        f['fore' + n] = [(E, half, .033 * a, .030 * a)]
        f['twist' + n] = [(half, W, .030 * a, .021 * a)]
        f['hand' + n] = [(W, j.get('middle1' + n, W + (W - E) * .35), .024 * a, .03 * k * r['hand'])]
        for x, w in (('thumb', .0100), ('index', .0085), ('middle', .0088), ('ring', .0083), ('pinky', .0074)):
            if x + '1' + n in j:
                w *= k * r['hand']
                b = 'ring' if x == 'pinky' else x
                f.setdefault(b + '1' + n, []).append((j[x + '1' + n], j[x + '2' + n], w, w))
                f.setdefault(b + '2' + n, []).append((j[x + '2' + n], j[x + '4' + n], w, w * .8))
        f['thigh' + n] = [(H + (K - H) * .10, K, .080 * q, .046 * q)]
        f['shin' + n] = [(K, A, .046 * q, .026 * q)]
        f['foot' + n] = [(A, j['toe' + n] + vec(0, 0, .008) * k, .030 * k, .024 * k), (A, A + vec(0, .035, -.05) * k, .03 * k, .03 * k)]
        f['toe' + n] = [(j['toe' + n] + vec(0, -.008, 0) * k, j['toe' + n] + vec(0, -.08, 0) * k, .024 * k, .016 * k)]
    return f


def nearest_bone(p, fl, names):
    best = np.full(len(p), 9.0); who = np.zeros(len(p), int)
    for i, n in enumerate(names):
        for a, b, ra, rb in fl.get(n, ()):
            ab = b - a
            t = np.clip(((p - a) @ ab) / max(ab @ ab, 1e-12), 0, 1)
            d = np.linalg.norm(p - a - ab * t[:, None], axis=1) - (ra + (rb - ra) * t)
            m = d < best
            best[m] = d[m]; who[m] = i
    return who


def spread(w, e, reach, size):
    """Softens weights along the surface to about reach metres either side of a border."""
    n = len(w)
    times = max(1, int((reach / (size * .62)) ** 2))
    deg = np.maximum(np.bincount(e.ravel(), minlength=n), 1)[:, None]
    live = np.nonzero(w.max(0) > 0)[0]
    x = w[:, live].astype(np.float64)
    for _ in range(times):
        s = np.empty_like(x)
        for c in range(x.shape[1]):
            s[:, c] = np.bincount(e[:, 0], x[e[:, 1], c], n) + np.bincount(e[:, 1], x[e[:, 0], c], n)
        x = .4 * x + .6 * s / deg
    out = np.zeros_like(w); out[:, live] = x
    return out


class Skin:
    """Weights on a sculpted surface, ready to be read at any nearby point."""
    def __init__(self, p, t, names, w):
        self.p, self.t, self.names, self.w = p, t, names, w
        self.bvh = BVHTree.FromPolygons(p.tolist(), t.tolist(), all_triangles=True)

    def at(self, q):
        out = np.empty((len(q), len(self.names)))
        for i, v in enumerate(np.asarray(q).tolist()):
            loc, _, f, _ = self.bvh.find_nearest(v)
            a, b, c = self.t[f]
            A, B, C, L = self.p[a], self.p[b], self.p[c], np.array(loc)
            v0, v1, v2 = B - A, C - A, L - A
            d00, d01, d11, d20, d21 = v0 @ v0, v0 @ v1, v1 @ v1, v2 @ v0, v2 @ v1
            den = max(d00 * d11 - d01 * d01, 1e-20)
            y, z = (d11 * d20 - d01 * d21) / den, (d00 * d21 - d01 * d20) / den
            out[i] = self.w[a] * (1 - y - z) + self.w[b] * y + self.w[c] * z
        return np.maximum(out, 0)


def body_skin(fig, names, p, quads, size, reach=.045, fingers=.006):
    """Weights over a sculpted body or limb. size: the sculpt's voxel. Fingers get their own, tighter borders."""
    t = np.vstack([quads[:, [0, 1, 2]], quads[:, [0, 2, 3]]])
    e = np.unique(np.sort(np.vstack([quads[:, [0, 1]], quads[:, [1, 2]], quads[:, [2, 3]], quads[:, [3, 0]]]), 1), axis=0)
    who = nearest_bone(p, flesh(fig), names)
    digit = np.array([any(n.startswith(x) for x in ('thumb', 'index', 'middle', 'ring')) for n in names])
    hand = {s: names.index('hand' + s) for s in ('.L', '.R')}
    limb = who.copy()
    for i in np.nonzero(digit)[0]:
        limb[who == i] = hand[names[i][-2:]]
    W = np.eye(len(names))[limb]
    W = spread(W, e, reach, size)
    if digit[who].any():
        F = spread(np.eye(len(names))[who], e, fingers, size)
        for s, h in hand.items():
            d = [i for i in np.nonzero(digit)[0] if names[i].endswith(s)]
            tot = F[:, d].sum(1) + F[:, h]
            part = np.where(tot > 1e-6, F[:, d].sum(1) / np.maximum(tot, 1e-6), 0)
            for i in d:
                W[:, i] = W[:, h] * F[:, i] / np.maximum(tot, 1e-6)
            W[:, h] = W[:, h] * (1 - part)
    return Skin(p, t, names, W / np.maximum(W.sum(1, keepdims=True), 1e-9))


def jaw_share(p, origin, pivot, open_deg, k=1.0):
    """How much of each point follows the jaw. Points in metres; pivot and opening as in zombie_head."""
    q = (p - origin) / k * 1000 - pivot
    ang = np.degrees(np.arctan2(-q[:, 2], -q[:, 1]))
    far = np.linalg.norm(q[:, 1:], axis=1)
    lo, hi = 27.0, 30.0 + open_deg
    w = smoothstep(lo, hi, ang) * (1 - smoothstep(84, 122, ang)) * smoothstep(8, 40, far)
    return w * (q[:, 1] < 6)


def limit(w, most=MAX_INFLUENCES, least=.02):
    """At most four bones per point, adding up to one."""
    w = np.where(w < least, 0, w)
    drop = np.argsort(w, axis=1)[:, :-most]
    np.put_along_axis(w, drop, 0, axis=1)
    return w / np.maximum(w.sum(1, keepdims=True), 1e-9)


def armature(defs, name='zombie'):
    a = bpy.data.armatures.new(name)
    ob = bpy.data.objects.new(name, a)
    bpy.context.scene.collection.objects.link(ob)
    zb.activate(ob)
    bpy.ops.object.mode_set(mode='EDIT')
    for n, par, h, t in defs:
        b = a.edit_bones.new(n); b.head = Vector(h); b.tail = Vector(t)
        if (b.tail - b.head).length < .004:
            b.tail = b.head + Vector((0, 0, .02))
        b.roll = 0
        if par:
            b.parent = a.edit_bones[par]
    bpy.ops.object.mode_set(mode='OBJECT')
    return ob


def bind(ob, arm, names, w):
    """Gives a mesh its weights and ties it to the skeleton."""
    for i, n in enumerate(names):
        idx = np.nonzero(w[:, i] > 0)[0]
        if not len(idx):
            continue
        g = ob.vertex_groups.new(name=n)
        for v in idx:
            g.add([int(v)], float(w[v, i]), 'REPLACE')
    m = ob.modifiers.new('rig', 'ARMATURE'); m.object = arm
    ob.parent = arm
    return ob


def rest(arm):
    """Rest rotation (3x3) and head position of every bone, in the character's space."""
    R, P = {}, {}
    for b in arm.data.bones:
        m = np.array(b.matrix_local)
        R[b.name], P[b.name] = m[:3, :3], m[:3, 3]
    return R, P
