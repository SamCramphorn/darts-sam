# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only
"""The walker: an office worker who never got home. Slumped, right arm reaching, left foot bare and dragging.

One sleeve is torn off above the elbow, a shoe is gone, the trouser leg over the bare foot is ripped at the
shin, and the left cheek is torn open to the teeth. This file is the recipe; the tools are in the other modules.
"""
import bpy
import numpy as np

import zombie_bake as bk
import zombie_blend as zb
import zombie_cloth as zc
import zombie_move as mv
import zombie_paint as z
import zombie_rig as zr
from zombie_bake import hexcol
from zombie_body import gouge
from zombie_clay import Clay, fbm, ridged, smoothstep, vec
from zombie_head import Head, JAW_PIVOT
from zombie_move import cyc, follow, path, trail

NAME = 'walker'
SEED = 11

BODY = dict(height=1.75, head=1.07, arm_r=.96, leg_r=.98, chest=1.0, belly=1.0, hand=1.07, finger=1.06, stoop=.012, splay=1.0)


# ---------- head; millimetres from between the pupils, x to the character's left, -y front ----------

def _hair_cover(q):
    x, y, z = q
    line = 62 + 10 * smoothstep(18, 40, abs(x)) - 5 * smoothstep(0, 25, x)        # hairline, higher at the temples
    top = float(z > line - smoothstep(-70, 10, y) * 90)
    side = float(z > (24 if y < 12 else 24 - (y - 12) * 1.25)) if abs(x) > 50 or y > 40 else 1.0
    thin = 1 - .62 * np.exp(-((x - 6) ** 2 + (y + 20) ** 2) / 30 ** 2)            # going thin on top
    return top * side * thin * float(z > -42)


def _hair_comb(q):
    x, y, z = q
    if z > 62:                                                                     # combed over from a parting on the left
        return (-1.0 if x < 26 else .8, .25 if y > -30 else -.35, -.15)
    return (.12 * np.sign(x), .55 if y < 20 else .15, -1.0)


HEAD = dict(
    seed=SEED, jaw_open=13, sneer=(5.5, 3.0), lip_drop=2.0, lids=((1.2, 3.6, 3.5), (3.4, 4.2, 1.5)), nose_bend=2.0, neck_thick=.90,
    ears=(1.0, .62), hollow=1.15,
    wounds=[
        dict(at=[(33, -78, -72), (41, -66, -76), (48, -52, -74)], r=[7.5, 9.5, 6], rough=3.6, deep=20),     # cheek torn open to the teeth
        dict(at=[(-6, -114, -40), (-13, -106, -40)], r=[5.5, 5], rough=2.5),                            # one nostril gone
        dict(at=[(-38, -74, 46), (-47, -58, 58), (-52, -40, 66)], r=[2.2, 4.0, 2.4], rough=2.0, lip=.0012),   # split brow
    ],
    missing=((1, 1, False), (0, -1, True)), tooth_loss=.06, broken=.22,
    hair=dict(clumps=270, cover=_hair_cover, comb=_hair_comb, length=lambda q: 70 if q[2] > 62 else 44, mess=.20, weight=.60, lift=2.0, thick=5.0, stray=.05,
              cap=1.7, mask=lambda q: _cover_all(q)),
)

# ---------- hands: how far each joint is bent in the rest pose ----------
HANDS = {
    '.R': dict(curl=dict(index=(4, 22, 16), middle=(10, 28, 20), ring=(18, 34, 24), pinky=(20, 38, 26)), bend=-8, thumb=(26, 14, 18)),      # reaching, spread
    '.L': dict(curl=dict(index=(22, 32, 20), middle=(28, 40, 26), ring=(34, 46, 28), pinky=(38, 50, 30)), bend=12, thumb=(18, 20, 22)),     # hanging
}

SHOES = ('.R',)
SHIRT = dict(sleeve=(1.0, .40), length=.170, flare=1.0, girth=.92, tuck=(3, 7))              # left front still tucked in, the rest hanging out
TROUSERS = dict(length=(.735, 1.0))


def shirt_ruck(fig):
    """Where the shirt has cloth to spare: over the left elbow and above the left cuff."""
    e, w = fig.j['fore.L'], fig.j['hand.L']
    return lambda q: .16 * np.exp(-(np.linalg.norm(q - e, axis=1) / .07) ** 2) + .20 * np.exp(-(np.linalg.norm(q - w, axis=1) / .09) ** 2)


def trouser_ruck(fig):
    """Trousers gather above the shoe, at the backs of the knees and at the top of the legs."""
    return lambda q: .16 * np.exp(-((q[:, 2] - .16) / .09) ** 2) + .09 * np.exp(-((q[:, 2] - .49) / .06) ** 2) + .05 * np.exp(-((q[:, 2] - .84) / .05) ** 2)


# ---------- 1. sculpt ----------

def sculpt(fig, fine, log):
    out = {}
    h = Head(HEAD, 1.1 * fine).build(); hair, gums = h.hair(), h.gums(); log('head')
    H0 = fig.j['eyes']
    for c in (h.c, hair, gums):
        c.shift(H0, fig.hk)
    fig.trunk(h.c)
    out.update(head=h.c, hair=hair, gums=gums)
    fig.face = dict(eyes=h.eye, cuts=h.cuts, lips=(h.lip_top, h.lip_low), mouth=(h.mouth_mid, h.mouth_half), teeth=h.teeth())
    fig.chin = H0 + h.jaw(0, -84, -106) * 1e-3 * fig.hk
    for n, s in (('.L', 1), ('.R', -1)):
        S, E, W = (fig.j[a + n] for a in ('arm', 'fore', 'hand'))
        x = fig.arm_frame(n)[1]
        ends = np.array([S + (E - S) * .25, E, W, W + x * .22] if n == '.R' else [E + (W - E) * .45, W, W + x * .22])
        c = Clay(ends.min(0) - .075, ends.max(0) + .075, .00135 * fine)
        fig.arm(c, n)
        fig.frames = getattr(fig, 'frames', {}); fig.frames[n] = fig.hand(c, n, HANDS[n]['curl'], bend=HANDS[n]['bend'], thumb=HANDS[n]['thumb'])
        if n == '.R':                                                                   # bitten on the forearm
            u, v, f, o = fig.arm_frame(n); o = o if o[2] > 0 else -o
            q = E + (W - E) * .42 + o * .03
            fig.bite = gouge(c, [q - v * .020 + f * .008, q, q + v * .022 - f * .006], [.010, .015, .009], deep=.012, rough=.005, seed=SEED + 60)
        c.warp_noise(.0007, 70, SEED + 5, 3)
        out['arm' + n] = c
    K, A = fig.j['shin.L'], fig.j['foot.L']
    top = K + (A - K) * .30
    c = Clay(np.minimum(top, A) - vec(.085, .22, .09), np.maximum(top, A) + vec(.085, .10, 0), .0018 * fine)
    fig.leg(c, '.L'); fig.foot(c, '.L')
    fig.shin_cut = gouge(c, [A + vec(-.004, -.05, .17), A + vec(.006, -.05, .135), A + vec(.010, -.05, .10)], [.006, .010, .005], deep=.007, rough=.004, seed=SEED + 61)
    c.warp_noise(.0008, 60, SEED + 6, 3)
    out['foot.L'] = c
    A = fig.j['foot.R']
    c = Clay(A + vec(-.075, -.235, -.09), A + vec(.075, .10, .07), .0015 * fine)
    fig.shoe(c, '.R'); c.warp_noise(.0007, 45, SEED + 7, 3)
    out['shoe.R'] = c
    c = Clay(FLANK - .10, FLANK + .10, .003 * fine); fig.trunk(c); out['flank'] = c    # what shows through the holes in the clothes
    K = fig.j['shin.R']
    c = Clay(K - vec(.09, .10, .11), K + vec(.09, .02, .11), .003 * fine); fig.leg(c, '.R'); out['knee'] = c
    log('limbs')
    return out


FLANK = vec(-.115, -.055, 1.165)


# ---------- 2. clothes ----------

def dress(fig, whole, levels, log):
    gt = zc.trousers(fig, whole, TROUSERS)
    dt = zc.drape(gt, whole, levels=levels, ruck=trouser_ruck(fig), grow=(1.06, 1.05), slack=.10, bend=(.08, .09, .10), log=log)
    under = zc.layer(whole, gt['clay'], dt['p'])
    gs = zc.shirt(fig, whole, SHIRT)
    ds = zc.drape(gs, under, levels=levels, ruck=shirt_ruck(fig), grow=(1.09, 1.05), slack=.16, bend=(.05, .055, .06), log=log)
    n = gs['p'][gs['neck']]
    col = zc.collar(fig, n[[2, 1, 0, 11, 10, 9, 8, 7, 6, 5, 4]], up=(0.0, .55))          # the right leaf has flipped up
    q = ds['p']

    def front(x, z):
        m = (np.abs(q[:, 0] - x) < .014) & (np.abs(q[:, 2] - z) < .014)
        return q[m, 1].min() if m.any() else -.12
    ty = zc.tie(fig, n[3] + vec(.002, -.012, .004), front, length=.40, width=.041, slew=.045, gap=.005)
    bl = zc.belt(fig, gt['p'][gt['pin']])
    for g in (gt, gs):
        for k in ('clay', 'cage'):
            g.pop(k)
    t = ty['p'].reshape(-1, 4, 3).mean(1)
    tie = (t[2], t[len(t) // 2], t[-1])                                                   # where the tie hangs from and bends
    return dict(shirt=(gs, ds), trousers=(gt, dt), collar=col, tie=ty, belt=bl, tie_line=tie)


# ---------- 3. light mesh ----------

def cutter(clay, log):
    """skin(...): cuts a light part with its heavy twin out of one of the sculpts."""
    def skin(name, keep, count, label, density, cage=.006, coarse=True, crumb=None, weight=None, method='ANGLE_BASED', fit=None):
        c = clay[name]
        p, q = (c.half() if coarse else c).mesh(); p, q = bk.pick(p, q, keep, crumb)
        ob = zb.to_object(name, p, q); bk.reduce(ob, count)
        v, f = zb.verts(ob.data), bk.faces_of(ob.data); bpy.data.objects.remove(ob)
        v, f = bk.clean(bk.settle(v, f, c, rounds=2, relax=.12), f)
        P, Q = c.mesh(); P, Q = bk.pick(P, Q, keep, crumb)
        nr_ = c.gradient(P)
        if fit:
            v, P, nr_ = fit(v), fit(P), None
        hi = bk.heavy(P, Q, normals=nr_); hi['a']['curv'] = bk.curvature(P, hi['t'], .0032 if name == 'hair' else .0042)
        cen = np.array([v[x].mean(0) for x in f]); nrm = np.array([np.cross(v[x[1]] - v[x[0]], v[x[2]] - v[x[0]]) for x in f])
        nrm /= np.maximum(np.linalg.norm(nrm, axis=1, keepdims=True), 1e-12)
        uv = bk.smart(v, f) if label is None else bk.unwrap(v, f, tidy(f, label(cen, nrm)), method, weight)
        log(f'  {name}: {len(P)} points down to {len(f)} triangles')
        return bk.Part(name, v, f, uv, hi, density, cage)
    return skin


def head_parts(fig, clay, neck, skin, under=(.085, .034, .024, 9, .075)):
    """Head and neck down into the neckline (points of the shirt's edge), hair, gums, teeth and eyes.
    under: how far the skin goes on below the neckline in front and elsewhere, and out past it; how far out it may be
    behind the head (a hump belongs to the shirt); and up to what height over the neckline it is drawn in to fit.
    A sixth number is for a neck wider than its collar: how steeply the skin may widen above the neckline in front.
    Such a neck has no height limit, or the skin would step outwards there and leave a torn-looking gap."""
    H0, mm = fig.j['eyes'], fig.face_mm
    ax = neck.mean(0)
    na = np.arctan2(neck[:, 0] - ax[0], -(neck[:, 1] - ax[1])); o = np.argsort(na)
    nr = np.linalg.norm((neck - ax)[:, :2], axis=1)

    def collar_at(c):
        """Around the neck at the height of the collar: how far out a point is, the collar's radius there, and its height."""
        a = np.arctan2(c[:, 0] - ax[0], -(c[:, 1] - ax[1]))
        return a, np.linalg.norm((c - ax)[:, :2], axis=1), np.interp(a, na[o], nr[o], period=2 * np.pi), np.interp(a, na[o], neck[o, 2], period=2 * np.pi)

    def in_collar(c):
        a, out_, r, h = collar_at(c)
        low = np.where(np.abs(a) < 1.1, *under[:2])                                       # further down in front, where the shirt is open
        hump = (len(under) > 5) & (np.abs(a) > 1.75) & (out_ > r - .033 + .5 * np.maximum(c[:, 2] - h - .06, 0)) & (c[:, 2] < h + .11)   # shoulders risen behind the neck: the shirt has them
        return ~hump & (c[:, 2] > h - low) & ((out_ < r + under[2]) | ((c[:, 2] > h + .075) & ((np.abs(a) < 1.7) | (out_ < r + under[3]))))

    def into_collar(v):
        """Draws the root of the neck in until it fits the collar."""
        _, out_, r, h = collar_at(v)
        most = r - .005 + (under[5] if len(under) > 5 else .32) * np.maximum(v[:, 2] - h, 0) - .10 * np.maximum(h - v[:, 2], 0)
        f = np.where(v[:, 2] < h + under[4], np.minimum(1, most / np.maximum(out_, 1e-6)), 1)
        return np.column_stack([ax[0] + (v[:, 0] - ax[0]) * f, ax[1] + (v[:, 1] - ax[1]) * f, v[:, 2]])

    out = []
    mid, half = fig.face['mouth']

    def head_label(c, n):
        q = mm(c)
        lab = np.where(q[:, 1] > np.where(np.abs(q[:, 2]) < 42, 31, np.where(q[:, 2] > 0, 14, 12)), 1, 0)
        jawline = np.interp(q[:, 1], [-90, -60, -10, 30], [-131, -124, -92, -60])
        lab = np.where((lab == 0) & (q[:, 2] < jawline), 2, lab)                          # the front of the neck
        skull = (q[:, 0] / 71) ** 2 + ((q[:, 1] - 14) / 97) ** 2 + ((q[:, 2] - 28) / 90) ** 2
        ear = (np.abs(q[:, 0]) > 69) & (np.abs(q[:, 2] + 2) < 36) & (q[:, 1] > -6) & (q[:, 1] < 36)
        side = np.sign(q[:, 0]).astype(int)
        out_ = (n[:, 0] * side * .85 - n[:, 1] * .5) > 0
        lab = np.where(ear, 4 + (side > 0) * 2 + out_, lab)
        inside = ((q[:, 0] / 29) ** 2 + ((q[:, 1] + 54) / 34) ** 2 + ((q[:, 2] - mid) / (half + 10)) ** 2 < 1) & (q[:, 1] > -82)
        inside &= (n * ([0, -40, mid] - q)).sum(1) > 0                                    # only what looks inwards
        return np.where(inside, 9, lab)
    out.append(skin('head', in_collar, 2700, head_label, 2.5, .007, weight={0: 1.0, 1: .42, 2: .56, 9: .45, 4: .7, 5: .7, 6: .7, 7: .7}, method='MINIMUM_STRETCH', fit=into_collar))
    
    def hair_label(c, n):
        q = mm(c); a = np.degrees(np.arctan2(q[:, 0], -(q[:, 1] - 14)))
        return np.where(q[:, 2] > 72, 0, 1 + ((a + 225) % 360 // 90).astype(int))
    if 'hair' in clay:
        out.append(skin('hair', lambda c: clay['head'].sample(c) > -.0002, 900, hair_label, 1.25, .010, crumb=40))
    out.append(skin('gums', lambda c: c[:, 2] > 0, 260, None, .9, .004, coarse=False, crumb=60))
    P, F, U = [], [], []
    low = []
    for tp, tf, tu, is_low in fig.face['teeth']:
        F += [[i + sum(map(len, P)) for i in f] for f in tf]; P.append(tp * fig.hk + H0); U += tu; low += [is_low] * len(tp)
    out.append(bk.Part('teeth', np.vstack(P), F, spread_out(U, [len(t[1]) for t in fig.face['teeth']]), None, 1.6, extra=dict(low=np.array(low))))
    out.append(eyes(fig, H0))
    return out


def pieces(fig, clay, d, log):
    gs, ds = d['shirt']; skin = cutter(clay, log)
    out = head_parts(fig, clay, gs['p'][gs['neck']], skin)

    for n in ('.R', '.L'):
        S, E, W = (fig.j[a + n] for a in ('arm', 'fore', 'hand'))
        x, b, t = fig.frames[n]; v = (W - E) / np.linalg.norm(W - E); u = (E - S) / np.linalg.norm(E - S)
        keep = (lambda c, S=S, E=E, u=u: (c - S) @ u > .47 * np.linalg.norm(E - S)) if n == '.R' else (lambda c, E=E, W=W, v=v: (c - E) @ v > .66 * np.linalg.norm(W - E))
        out.append(skin('arm' + n, keep, 1240 if n == '.R' else 860, lambda c, nn, b=b: (nn @ b > .05).astype(int), 1.55, .005, coarse=False))
    A, K = fig.j['foot.L'], fig.j['shin.L']

    def foot_label(c, n):
        return np.where((n[:, 2] < -.45) & (c[:, 2] < .05), 2, (c[:, 0] > A[0] + (c[:, 1] - A[1]) * -.06).astype(int))
    out.append(skin('foot.L', lambda c: c[:, 2] < K[2] + (A[2] - K[2]) * .34, 560, foot_label, 1.25, .006, coarse=False))
    B = fig.j['foot.R']
    out.append(skin('shoe.R', lambda c: c[:, 2] < .118, 430, lambda c, n: np.where(c[:, 2] < .012, 2, (c[:, 0] > B[0]).astype(int)), 1.15, .007, coarse=False))
    front = lambda c, n: np.zeros(len(c), int)
    out.append(skin('flank', lambda c: (c[:, 0] < FLANK[0] + .040) & (np.abs(c[:, 2] - FLANK[2]) < .056) & (np.abs(c[:, 1] - FLANK[1]) < .046), 56, front, .9, .006, coarse=False))
    Kr = fig.j['shin.R']
    out.append(skin('knee', lambda c: (c[:, 1] < Kr[1] - .012) & (np.abs(c[:, 2] - Kr[2] - .005) < .050), 48, front, .9, .006, coarse=False))

    holes = out[-2:]
    out.append(garment(d['trousers'], 'trousers', .92, {'leg.R': .022}, [(clay['shoe.R'], .007), (clay['knee'], .008)]))
    out.append(garment(d['shirt'], 'shirt', 1.0, {'hem': .024, 'cuff.L': .020}, [(clay['head'], .007), (clay['arm.L'], .006), (clay['arm.R'], .006), (clay['flank'], .010)]))
    for pt, way, cloth_ in zip(holes, (vec(-.80, -.60, 0), vec(0, -1, 0)), (ds['p'], d['trousers'][1]['p'])):
        pt.extra['open'] = .75                                                            # not as dark as under whole cloth
        pt.p, pt.hi['p'] = bk.lay_under(pt.p, [pt.hi['p']], cloth_, way, .007)
        pt.hi['n'] = bk.heavy(pt.hi['p'], pt.hi['t'])['n']
    for name, dens, rough in (('collar', 1.25, .0012), ('tie', 1.25, .0010), ('belt', 1.0, .0004)):
        out.append(sheet(d[name], dens, rough))
    out[-2].extra['ts'] = d['tie']['ts']
    return out


def tidy(faces, lab, rounds=6):
    """Gives a face the label most of its neighbours have, so the cuts between texture pieces run straight."""
    lab = np.asarray(lab).copy(); owner = {}
    for i, f in enumerate(faces):
        for a in range(len(f)):
            owner.setdefault(tuple(sorted((f[a], f[(a + 1) % len(f)]))), []).append(i)
    nb = [[] for _ in faces]
    for w in owner.values():
        for a in w:
            nb[a] += [b for b in w if b != a]
    for _ in range(rounds):
        new = lab.copy()
        for i, w in enumerate(nb):
            v, c = np.unique(lab[w], return_counts=True) if w else ([lab[i]], [0])
            k = int(np.argmax(c))
            if c[k] >= 2 and v[k] != lab[i]:
                new[i] = v[k]
        if (new == lab).all():
            break
        lab = new
    return lab


def spread_out(uv, counts):
    """Small pieces side by side, so none share a place."""
    out, x, k = [], 0.0, 0
    for n in counts:
        w = max(c[:, 0].max() for c in uv[k:k + n])
        out += [c + [x, 0] for c in uv[k:k + n]]; x += w + .004; k += n
    return out


def eyes(fig, H0):
    P, F, U, who = [], [], [], []
    rings, seg = (0, 15, 32, 52, 74), 10
    for e, (s, c) in enumerate(sorted(fig.face['eyes'].items())):
        base = len(P); C = H0 + c * 1e-3 * fig.hk; r = .0123 * fig.hk
        look = np.array([-.05 * s, 0, .02])                                              # not quite focused on anything
        P.append(C + vec(0, -r, 0)); U.append((0, 0))
        for a in rings[1:]:
            for k in range(seg):
                t = 2 * np.pi * k / seg; a_ = np.radians(a)
                P.append(C + r * vec(np.sin(a_) * np.cos(t), -np.cos(a_), np.sin(a_) * np.sin(t))); U.append((a_ * np.cos(t) * r + e * .06, a_ * np.sin(t) * r))
        U[base] = (e * .06, 0)
        F += [[base, base + 1 + k, base + 1 + (k + 1) % seg] for k in range(seg)]
        for i in range(len(rings) - 2):
            a, b = base + 1 + i * seg, base + 1 + (i + 1) * seg
            F += [[a + k, b + k, b + (k + 1) % seg, a + (k + 1) % seg] for k in range(seg)]
        who += [C] * (1 + seg * (len(rings) - 1))
    U = np.array(U)
    return bk.Part('eyes', np.array(P), F, [U[f] for f in F], None, 3.2, extra=dict(centre=np.array(who)))


def garment(gd, name, density, rims, over=()):
    """The cage as a light part, with a turned-in edge at each finished opening. over: clay it must clear, and by how much."""
    g, d = gd
    p = zc.light_points(g, d)
    for c, gap in over:
        lo, hi = c.lo + .004, c.lo + (c.n - 1) * c.h - .004
        for _ in range(4):
            m = ((p > lo) & (p < hi)).all(1)
            m[m] = c.sample(p[m]) < gap
            if m.any():
                p[m] += c.gradient(p[m]) * (gap - c.sample(p[m]))[:, None] * .8
    f = [list(x) for x in g['f']]; uv = [np.array(c) for c in g['uv']]; piece = list(g['piece']); bake = [True] * len(f)
    corner = {}
    for i, x in enumerate(f):
        for v, c in zip(x, uv[i]):
            corner.setdefault((v, piece[i]), c)
    edge = {}
    for i, x in enumerate(f):
        for a in range(4):
            edge.setdefault(tuple(sorted((x[a], x[(a + 1) % 4]))), []).append((i, a))
    nl = bk.light_normals(p, np.array([t for x in f for t in ((x[0], x[1], x[2]), (x[0], x[2], x[3]))]))
    pts = [q for q in p]
    skip = set(g.get('tucked', ()))
    for key, deep in rims.items():
        loop = g['ends'][key]; made = {}
        inward = {}
        for v in loop:                                                                    # the way back along the cloth from the edge
            nb = [w for (a, b) in edge for w in ((b,) if a == v else (a,) if b == v else ()) if w not in loop]
            inward[v] = p[nb].mean(0) - p[v] if nb else vec(0, 0, .02)
        for v in loop:
            i = inward[v] / max(np.linalg.norm(inward[v]), 1e-9)
            made[v] = (len(pts), len(pts) + 1)
            pts.append(p[v] - nl[v] * .0045); pts.append(p[v] - nl[v] * .0060 + i * deep)
        for a, b in zip(loop, loop[1:] + loop[:1]):
            e = edge.get(tuple(sorted((a, b))))
            if not e or (a in skip and b in skip):
                continue
            fi, at = e[0]
            if f[fi][at] != a:
                a, b = b, a
            ca, cb = uv[fi][at], uv[fi][(at + 1) % 4]; back = uv[fi].mean(0) - (ca + cb) / 2; back = back / max(np.linalg.norm(back), 1e-9)
            for quad, c in (([b, a, made[a][0], made[b][0]], (cb, ca, ca + back * .003, cb + back * .003)),
                            ([made[b][0], made[a][0], made[a][1], made[b][1]], (cb + back * .003, ca + back * .003, ca + back * deep, cb + back * deep))):
                f.append(quad); uv.append(np.array(c)); piece.append(piece[fi]); bake.append(False)
    off = np.array([[i * 3.0, 0] for i in range(len(g['pieces']))])
    hi = bk.heavy(d['p'], d['f']); hi['a']['curv'] = bk.curvature(d['p'], hi['t'], .010)
    return bk.Part(name, np.array(pts), f, [c + off[k] for c, k in zip(uv, piece)], hi, density, .030, grid=uv, bake=bake, piece=[g['pieces'][k] for k in piece])


def sheet(g, density, rough):
    """A stiff piece (collar, tie, belt): the heavy version is the same sheet, finer and a little worn."""
    M = zc.Mesh4(g['f'], g['uv'], np.zeros(len(g['f']), int), len(g['p'])); p = g['p']
    for _ in range(3):
        M, up = M.split(); p = up(p); p = zb.smooth_points(p, M.e, 1, None, .35)
    p = p + fbm(p, 45, 3, SEED + 80)[:, None] * rough * bk.heavy(p, M.f)['n']
    hi = bk.heavy(p, M.f); hi['a']['curv'] = bk.curvature(p, hi['t'], .008)
    return bk.Part(g['name'], g['p'], g['f'], [np.array(c) for c in g['uv']], hi, density, .012, grid=[np.array(c) for c in g['uv']])


# ---------- 4. paint ----------

SHIRT_COL, TROUSER_COL = hexcol('#9A9584'), hexcol('#363B41')
TIE_COL, TIE_BAND = hexcol('#28323A'), hexcol('#6E5C34')
LEATHER, HAIR_COL = hexcol('#2E241E'), hexcol('#392D23')


def drips(fig):
    """Where blood ran from the mouth and cheek: down the chin and neck, into the collar and the shirt."""
    H0 = fig.j['eyes']; at = lambda x, y, z: H0 + vec(x, y, z) * 1e-3 * fig.hk
    c = fig.chin
    return [(*at(9, -84, -100), .075, .0050), (*at(-4, -84, -102), .055, .0040), (*at(20, -78, -96), .10, .0055), (*at(38, -62, -84), .085, .0050), (*at(46, -50, -80), .12, .0040),
            (c[0] + .004, -.10, c[2] - .10, .19, .0085), (c[0] - .022, -.10, c[2] - .115, .13, .0060), (c[0] + .030, -.10, c[2] - .105, .24, .0075), (c[0] + .052, -.10, c[2] - .12, .15, .0055)]


def paint(pt, k, fig):
    H0 = fig.j['eyes']; p = k.p; q = fig.face_mm(p); s = SEED * 10
    name = pt.name
    if name == 'head':
        z.skin(k, s)
        hair = _cover_all(q)
        for e, amt in ((31.5, .95), (-31.5, .85)):                                        # sunken, bruised eyes
            d = np.sqrt(((q[:, 0] - e) / 21) ** 2 + ((q[:, 1] + 80) / 22) ** 2 + ((q[:, 2] + 2) / 17) ** 2)
            t = z.smoothstep(1.35, .45, d + .16 * fbm(p, 60, 3, s + 11))
            k.lay(z.BRUISE, t * .74 * amt); k.tint(1 - .30 * t)
        lips = np.maximum(z.near(q, fig.face['lips'][0], 8), z.near(q, fig.face['lips'][1], 8))
        k.lay(hexcol('#3B2826'), z.smoothstep(.25, .75, lips + .2 * fbm(p, 130, 2, s + 12)) * .72)
        k.lay(hexcol('#5E4A44'), z.smoothstep(18, 4, np.linalg.norm(q - [2, -112, -34], axis=1)) * .5)
        k.lay(hexcol('#584741'), z.smoothstep(66, 76, np.abs(q[:, 0])) * (np.abs(q[:, 2]) < 38) * (q[:, 1] > -8) * .55)
        z.sunk(k, 1.0)
        z.grime(k, .14 + .24 * z.smoothstep(-115, -190, q[:, 2]), s + 14)
        k.lay(HAIR_COL, z.smoothstep(.15, .75, hair + .45 * combed(fig, s + 13)(p)) * .94, .72)
        mid, half = fig.face['mouth']
        inner = z.smoothstep(1.12, .85, np.sqrt((q[:, 0] / 27) ** 2 + ((q[:, 1] + 52) / 35) ** 2 + ((q[:, 2] - mid) / (half + 8)) ** 2))
        k.lay(hexcol('#2A100E'), inner * .95, .34); k.tint(1 - .45 * inner)
        m = np.zeros(len(p))
        for i, (c, r) in enumerate(fig.face['cuts']):                                     # raw edge, dark inside
            w = z.near(q, c, r.max() * 2.3)
            m = np.maximum(m, z.smoothstep(.22, .72, w))
        z.blood(k, m * .98, s + 15, wet=.55 * m, dark=.8)
        chin = z.near(q, fig.face['lips'][1], 34) * (q[:, 2] < fig.face['lips'][1][:, 2].max() + 4)
        cheek = z.near(q, [(30, -80, -74), (42, -62, -82), (40, -58, -100)], 26)
        z.blood(k, np.maximum(z.smoothstep(.05, .85, chin) * .86, z.smoothstep(.1, .9, cheek) * .8), s + 16, dark=.5)
        k.lay(z.BLOOD, z.runs(p, drips(fig), s + 17) * .9, .5)
        z.spatter(k, z.smoothstep(150, 40, np.linalg.norm(q - [10, -80, -80], axis=1)) * .8, s + 18, 95)
        return lambda v: .00006 * fbm(v, 300, 2, s + 19) - .00014 * z.ridged(v, 120, 2, s + 20) ** 8
    if name == 'hair':
        k.base(HAIR_COL, .68)
        k.tint(1 + .75 * combed(fig, s + 21)(p) + .8 * np.clip(k.curv, -.6, .8))
        k.tint(.42 + .58 * k.ao)
        z.grime(k, .10, s + 22, col=z.MUD)
        z.blood(k, z.smoothstep(34, 10, np.linalg.norm(q - [-50, -48, 62], axis=1)) * .62, s + 23)
        h = combed(fig, s + 21); return lambda v: .00011 * h(v)
    if name == 'gums':
        k.base(z.GUM, .32); k.tint(1 + .35 * fbm(p, 140, 3, s + 25)); k.tint(.30 + .70 * k.ao)
        k.lay(z.BLOOD_BLACK, z.smoothstep(-.1, .4, fbm(p, 90, 3, s + 26)) * .6)
        k.tint(z.smoothstep(-20, -78, q[:, 1]) * .75 + .25)                               # darker down the throat
        return None
    if name == 'teeth':
        k.base(z.TOOTH, .42)
        root = z.smoothstep(4.5, 0, np.abs(q[:, 2] - np.where(q[:, 2] > fig.face['mouth'][0], -58, 99))) + 0
        k.tint(1 + .35 * fbm(p, 210, 2, s + 27)); k.lay(hexcol('#4A3A22'), z.smoothstep(-.1, .5, fbm(p, 260, 2, s + 28)) * .55 + root * .4)
        k.lay(z.BLOOD, z.smoothstep(.15, .5, fbm(p, 120, 3, s + 29)) * .65, .35); k.tint(z.smoothstep(-28, -80, q[:, 1]) * .6 + .4)
        return None
    if name == 'eyes':
        c = H0 + (np.where(q[:, :1] > 0, 1, -1) * [31.5e-3, 0, 0] + vec(0, -69.5e-3, -1e-3)) * fig.hk
        d = p - c; look = np.where(d[:, 0] * 0 + q[:, 0] > 0, 1, -1)
        a = np.degrees(np.arctan2(np.hypot(d[:, 0] + .0006 * look, d[:, 2] - .0008), -d[:, 1])); t = np.arctan2(d[:, 2], d[:, 0])
        k.base(hexcol('#A8A184'), .24)
        vein = z.ridged(np.column_stack([np.cos(t) * 3, np.sin(t) * 3, a * .03]), 1.5, 3, s + 30) ** 7
        k.lay(hexcol('#6B2A20'), vein * z.smoothstep(26, 55, a) * .9 + z.smoothstep(48, 74, a) * .7)
        k.lay(hexcol('#8E968C'), z.smoothstep(29, 26, a)); k.lay(hexcol('#4E5650'), z.smoothstep(3, 0, np.abs(a - 27)) * .75)
        k.lay(hexcol('#5C655F'), z.smoothstep(.0, .5, fbm(np.column_stack([t * 5, a * .02, a * 0]), 1.0, 2, s + 31)) * (a < 26) * .5)
        k.lay(hexcol('#22261F'), z.smoothstep(11, 8, a) * .80)                             # clouded, but still a pupil
        k.tint(1 - .55 * z.smoothstep(.0055, .0115, d[:, 2]))                              # under the lid
        return None
    if name in ('arm.R', 'arm.L'):
        n = name[-2:]; W, E = fig.j['hand' + n], fig.j['fore' + n]; x, b, t = fig.frames[n]
        z.skin(k, s + 40 + (n == '.L') * 7); z.sunk(k, 1.1)
        along = (p - W) @ x
        z.grime(k, .20 + .50 * z.smoothstep(.03, .17, along), s + 43)
        for i, (c, d, up, rr) in enumerate(fig.nails):
            if (c[0] > 0) == (n == '.L'):
                e = p - c; m = (np.abs(e @ d) < rr * .92) & (np.abs(np.cross(d, up) @ e.T) < rr * .60) & (e @ up > -rr * .25)
                k.lay(hexcol('#3A3022'), m * .85, .5)
        tips = z.smoothstep(.12, .20, along)
        z.blood(k, tips * (.80 if n == '.R' else .42), s + 44, dark=.6)
        if n == '.R':
            w = z.near(p, fig.bite, .036)
            k.lay(z.BRUISE, z.smoothstep(.0, .5, w) * .55); z.blood(k, z.smoothstep(.22, .75, w), s + 45, wet=.6 * w, dark=.8)
            k.lay(z.BLOOD, streak(p, fig.bite.mean(0), x, .13, .010, s + 46) * .85, .55)
        return lambda v: .00007 * fbm(v, 240, 2, s + 47) - .00012 * z.ridged(v, 110, 2, s + 48) ** 8
    if name in ('foot.L', 'knee', 'flank'):
        z.skin(k, s + 50); z.sunk(k, 1.1)
        if name == 'foot.L':
            z.grime(k, .40 + .55 * z.smoothstep(.055, .0, p[:, 2]) + .25 * z.smoothstep(-.12, -.18, p[:, 1]), s + 51, col=z.DIRT)
            k.lay(z.BLOOD, z.smoothstep(-.10, -.175, p[:, 1] - fig.j['foot.L'][1] + .03) * z.smoothstep(-.1, .35, fbm(p, 55, 3, s + 52)) * .85, .6)   # scraped raw by the road
            z.blood(k, z.smoothstep(.2, .8, z.near(p, fig.shin_cut, .03)), s + 53, wet=.2, dark=.8)
            for (x, y, zz) in fig.shin_cut[-1:]:
                k.lay(z.BLOOD, z.runs(p, [(x, y, zz, .075, .005), (x + .01, y, zz + .02, .10, .004)], s + 54) * .9)
        else:
            z.blood(k, np.full(len(p), .52 if name == 'flank' else .34), s + 55, wet=.0, dark=.6)
        return lambda v: .00008 * fbm(v, 220, 2, s + 56)
    if name == 'shoe.R':
        k.base(LEATHER, .56); k.tint(1 + .22 * fbm(p, 40, 3, s + 60))
        wear = z.smoothstep(.10, .7, np.clip(k.curv, 0, 1) + .5 * z.smoothstep(-.16, -.22, p[:, 1]) + .30 * fbm(p, 90, 4, s + 61))
        k.lay(hexcol('#5B4B3C'), wear * .75, .8)
        k.lay(hexcol('#14110F'), z.smoothstep(.022, .017, p[:, 2]) * .8, .85)
        k.tint(.40 + .60 * k.ao)
        z.grime(k, .22 + .55 * z.smoothstep(.055, .012, p[:, 2]), s + 62, col=z.MUD); z.spatter(k, np.full(len(p), .25), s + 63, 70)
        return lambda v: .00016 * z.ridged(v, 130, 2, s + 64) ** 4
    if name == 'shirt':
        return paint_shirt(pt, k, fig, s)
    if name == 'collar':
        g = k.s['grid']; z.cloth(k, SHIRT_COL * 1.05, s + 80)
        k.tint(.36 + .64 * k.ao ** .9); z.grime(k, .42 + .2 * z.smoothstep(.04, .0, g[:, 1]), s + 81, col=hexcol('#5A4A2C'))
        k.tint(1 - .30 * z.smoothstep(.0016, .0006, np.abs(g[:, 1] - .0785)))
        z.blood(k, z.near(p, [fig.chin + vec(.01, 0, -.06), fig.chin + vec(.05, .02, -.09)], .075) * 1.05, s + 82, dark=.5)
        k.lay(z.BLOOD, z.runs(p, drips(fig), s + 17) * .9, .6)
        return lambda v: .00035 * fbm(v, 60, 2, s + 83)
    if name == 'tie':
        g = k.s['grid']; k.base(TIE_COL, .66)
        band = np.modf((g[:, 0] * .8 + g[:, 1]) / .034 + 50)[0]
        k.lay(TIE_BAND, z.smoothstep(.02, .06, band) * z.smoothstep(.30, .26, band) * .8); k.lay(hexcol('#4A1F1C'), (np.abs(band - .40) < .035) * .7)
        k.tint(1 + .18 * fbm(p, 30, 3, s + 90)); k.tint((1 + .3 * k.curv) * (.40 + .60 * k.ao))
        z.grime(k, .22, s + 91); z.blood(k, z.smoothstep(.10, .0, np.abs(g[:, 1] - .07)) * .8, s + 92); z.spatter(k, np.full(len(p), .5), s + 93, 60)
        return lambda v: .00022 * fbm(v, 80, 2, s + 94)
    if name == 'belt':
        g = k.s['grid']; k.base(LEATHER * 1.15, .58); k.tint(1 + .3 * fbm(p, 60, 3, s + 95)); k.tint(.35 + .65 * k.ao)
        u = np.abs(g[:, 0] - .86 * 6.4 / 24)
        k.lay(hexcol('#6E6858'), ((u < .024) & ~((u < .015) & (np.abs(g[:, 1] - .025) < .010))) * .95, .40)
        z.grime(k, .30, s + 96)
        return None
    if name == 'trousers':
        g = k.s['grid']; pc = np.array(pt.piece)[k.s['face']]
        z.cloth(k, TROUSER_COL, s + 100, .88, .30)
        knees = np.exp(-((p[:, 2] - .47) / .075) ** 2) * (p[:, 1] < .02)
        k.lay(z.DUST, knees * z.smoothstep(-.15, .45, fbm(p, 24, 4, s + 101)) * .55)
        k.tint(.36 + .64 * k.ao ** .9)
        for u0 in (0.0, .25):                                                              # side and inside seams
            k.tint(1 - .35 * z.smoothstep(.0022, .0008, np.abs(np.modf((g[:, 0] / .50) + 2)[0] * .50 - u0)))
        z.grime(k, .10 + .85 * z.smoothstep(.36, .06, p[:, 2]) + .25 * knees, s + 102, col=z.MUD)
        z.spatter(k, z.smoothstep(.75, 1.0, p[:, 2]) * .9, s + 103); z.blood(k, z.near(p, [(.06, -.12, .93), (.09, -.12, .80)], .10) * .85, s + 104)
        end = g[:, 1] - g[pc == 'leg.L', 1].min()
        a, edge = z.ragged(end, g[:, 0], s + 105, bite=.050, fray=.016)
        left = (pc == 'leg.L') & (end < .16)
        k.a = np.where(left, a, k.a); k.tint(1 - .35 * edge * left); z.blood(k, left * z.smoothstep(.12, .0, end) * (.42 + .5 * fbm(p, 16, 2, s + 110)), s + 106)
        kr = fig.j['shin.R']
        h1, e1 = z.hole(np.column_stack([p[:, 0], p[:, 2]]), np.array([kr[0] + .004, kr[2] + .006]), .026, s + 107, (1.35, .80), .15)
        m = (p[:, 1] < kr[1]) & (np.abs(p[:, 0] - kr[0]) < .09) & (np.abs(p[:, 2] - kr[2]) < .09)
        k.a = np.where(m, h1, k.a); k.lay(z.DUST * .8, e1 * m * .7); z.blood(k, m * z.smoothstep(.09, .02, np.hypot(p[:, 0] - kr[0], p[:, 2] - kr[2])) * .48, s + 108)
        return crumple(s + 109, .0016)
    raise KeyError(name)


def combed(fig, seed):
    """Fine strands along the way the hair lies: across the top from the parting, straight down at the sides."""
    def h(v):
        q = fig.face_mm(v); a = np.arctan2(q[:, 0], -(q[:, 1] - 14))
        side = fbm(np.column_stack([np.cos(a) * 34, np.sin(a) * 34, q[:, 2] * .035]), 1.0, 2, seed)
        top = fbm(np.column_stack([q[:, 1] * .55, q[:, 0] * .035, q[:, 2] * .05]), 1.0, 2, seed + 1)
        t = z.smoothstep(50, 70, q[:, 2])
        return side * (1 - t) + top * t
    return h


def _cover_all(q):
    """The hairline as a soft mask, for the stubble and roots painted on the scalp."""
    x, y, zz = q.T
    line = 62 + 10 * z.smoothstep(18, 40, np.abs(x)) - 5 * z.smoothstep(0, 25, x)
    top = z.smoothstep(-7, 7, zz - (line - z.smoothstep(-70, 10, y) * 90))
    low = np.where(y < 12, 22.0, 22 - (y - 12) * 1.25)
    side = np.where((np.abs(x) > 50) | (y > 40), z.smoothstep(-6, 7, zz - low), 1.0)
    return top * side * z.smoothstep(-52, -38, zz)


def streak(p, start, d, length, width, seed):
    """Blood drawn out along a limb."""
    v = p - start; t = v @ d; r = np.linalg.norm(v - np.outer(t, d), axis=1)
    side = np.cross(d, [0, 0, 1.0]); u = v @ side + .006 * fbm(p, 40, 2, seed)
    return (z.smoothstep(width, width * .4, np.abs(u)) * (t > 0) * z.smoothstep(length, length * .6, t) * (r < .05))


def crumple(seed, amount):
    """Slept-in creases too fine for the drape: long soft ridges that cross at an angle."""
    A, B = vec(1, .3, .55), vec(-.8, .2, .6)

    def h(v):
        w = v + np.column_stack([fbm(v, 6, 2, seed + i) for i in range(3)]) * .05
        a = ridged(np.column_stack([w @ A * 16, w @ vec(-.5, .8, .4) * 5, w @ vec(0, .5, 1) * 7]), 1.0, 2, seed + 3)
        b = ridged(np.column_stack([w @ B * 14, w @ vec(.6, .8, .2) * 5, w @ vec(.2, .5, 1) * 6]), 1.0, 2, seed + 4)
        return amount * (a ** 3 + .8 * b ** 3) + .00028 * fbm(v, 50, 2, seed + 5)
    return h


def paint_shirt(pt, k, fig, s):
    g, p = k.s['grid'], k.p; pc = np.array(pt.piece)[k.s['face']]
    z.cloth(k, SHIRT_COL, s + 70, .86, .20)
    stripe = np.modf(g[:, 0] / .0125 + 50)[0]
    k.tint(1 - .16 * z.smoothstep(.16, .10, np.abs(stripe - .5)))                          # a faint office stripe
    body = (pc == 'front') | (pc == 'back')
    u7 = g[pc == 'front', 0].max() / 2                                                    # the button strip
    strip = (pc == 'front') & (np.abs(g[:, 0] - u7) < .017)
    k.tint(1 - .32 * z.smoothstep(.0018, .0007, np.abs(np.abs(g[:, 0] - u7) - .017)) * (pc == 'front'))
    for v in np.arange(.06, .62, .088):
        r = np.hypot(g[:, 0] - u7, g[:, 1] - v) * (pc == 'front') + (pc != 'front')
        k.lay(hexcol('#6F6853'), (r < .0062) * .9, .45); k.tint(1 - .5 * z.smoothstep(.0022, .0008, np.abs(r - .0068)))
    k.tint(1 - .30 * z.smoothstep(.0018, .0007, np.abs(g[:, 1] - .017)) * body)            # hem stitching
    arm = fig.j['arm.L']; sweat = np.minimum(np.linalg.norm(p - arm - [-.02, 0, -.075], axis=1), np.linalg.norm(p - arm * [-1, 1, 1] - [.02, 0, -.075], axis=1))
    k.lay(hexcol('#6B5C38'), z.smoothstep(.13, .03, sweat + .03 * fbm(p, 20, 3, s + 71)) * .55)
    k.tint(.34 + .66 * k.ao ** .9)
    z.grime(k, .22 + .30 * z.smoothstep(1.12, .86, p[:, 2]) + .25 * z.smoothstep(.30, .55, np.abs(p[:, 0])), s + 72, 11, hexcol('#4A402E'))
    c = fig.chin                                                                          # the bib of blood under the torn cheek
    bib = z.near(p, [(c[0] + .012, -.10, c[2] - .10), (c[0] + .030, -.115, c[2] - .20), (c[0] + .022, -.13, c[2] - .31)], .105) * (p[:, 1] < .02)
    z.blood(k, z.smoothstep(.02, .80, bib) * .98, s + 73, dark=.55)
    k.lay(z.BLOOD, z.runs(p, drips(fig), s + 17) * (p[:, 1] < 0) * .92, .6)
    z.spatter(k, z.smoothstep(.34, .10, np.linalg.norm(p - [c[0], -.10, c[2] - .2], axis=1)) * 1.0, s + 74)
    hand = z.near(p, [(-.075, -.13, 1.235), (-.050, -.13, 1.20)], .05)                     # somebody grabbed him
    for i, (x, y) in enumerate(((-.095, 1.262), (-.082, 1.274), (-.066, 1.276), (-.050, 1.268), (-.040, 1.228))):
        hand = np.maximum(hand, z.near(p, [(-.072, -.13, 1.225), (x, -.13, y + .022)], .013) * 1.0)
    z.blood(k, z.smoothstep(.10, .62, hand) * (p[:, 1] < 0) * .74, s + 75, dark=.1)
    end = g[pc == 'sleeve.R', 1].max() - g[:, 1]
    a, edge = z.ragged(end, g[:, 0], s + 76, bite=.040, fray=.014)
    right = (pc == 'sleeve.R') & (end < .13)
    k.a = np.where(right, a, k.a); k.tint(1 - .35 * edge * right); z.blood(k, right * z.smoothstep(.10, .0, end) * (.45 + .6 * fbm(p, 18, 2, s + 66)), s + 77)
    fq = np.column_stack([p[:, 1] * .8 - p[:, 0] * .6, p[:, 2]]); f0 = np.array([FLANK[1] * .8 - FLANK[0] * .6, FLANK[2]])
    h1, e1 = z.hole(fq, f0, .024, s + 78, (.75, 1.5), .35)
    m = (p[:, 0] < -.05) & (np.linalg.norm(p - FLANK, axis=1) < .10) & body
    k.a = np.where(m, h1, k.a); z.blood(k, m * z.smoothstep(.095, .02, np.linalg.norm(p - FLANK, axis=1)) * .92, s + 79, dark=.6)
    k.lay(z.BLOOD, z.runs(p, [(FLANK[0], FLANK[1], FLANK[2] - .02, .15, .008), (FLANK[0] + .012, FLANK[1], FLANK[2] - .02, .10, .006)], s + 69) * (p[:, 0] < 0) * .9, .6)
    fold = crumple(s + 68, .0019)
    return fold


# ---------- 5. skeleton and weights ----------

def skeleton(fig):
    H0 = fig.j['eyes']
    T = fig.tie
    return zr.bones(fig, jaw=H0 + JAW_PIVOT * 1e-3 * fig.hk, chin=fig.chin, extra=(('tie1', 'chest', T[0], T[1]), ('tie2', 'tie1', T[1], T[2])))


def hands(fig):
    return fig.frames


def weights(fig, names, s, parts, log):
    H0 = fig.j['eyes']; at = {n: names.index(n) for n in names}
    w0, head = s['whole'], s['clay']['head']
    c = Clay(w0.lo, w0.lo + (w0.n - 1) * w0.h + vec(0, 0, .30), .008)                     # one body, head and all
    X, Y, Z = np.meshgrid(*c.ax, indexing='ij'); q = np.column_stack([X.ravel(), Y.ravel(), Z.ravel()]).astype(float)
    top = w0.lo[2] + (w0.n[2] - 2) * w0.h
    d = np.where(q[:, 2] < top, w0.sample(q), .06)
    lo, hi = head.lo + .003, head.lo + (head.n - 1) * head.h - .003
    m = ((q > lo) & (q < hi)).all(1) & (q[:, 2] > 1.40); d[m] = np.minimum(d[m], head.sample(q[m]))
    c.d = d.reshape(X.shape).astype(np.float32)
    p, f = c.mesh(); body = zr.body_skin(fig, names, p, f, c.h, reach=.042); log('body weights')
    arms = {}
    for n in ('.L', '.R'):
        S, E, W = (fig.j[a + n] for a in ('arm', 'fore', 'hand')); x = fig.arm_frame(n)[1]
        ends = np.array([S, E, W, W + x * .22]); a = Clay(ends.min(0) - .07, ends.max(0) + .07, .003)
        fig.arm(a, n); fig.hand(a, n, HANDS[n]['curl'], bend=HANDS[n]['bend'], thumb=HANDS[n]['thumb'])
        p, f = a.mesh(); arms[n] = zr.body_skin(fig, names, p, f, a.h, reach=.042, fingers=.006)
    log('arm weights')

    def only(n, name):
        w = np.zeros((n, len(names))); w[:, at[name]] = 1; return w
    out = []
    for pt in parts:
        v = pt.p; n = len(v)
        if pt.name == 'head':
            w = body.at(v); j = zr.jaw_share(v, H0, JAW_PIVOT, HEAD['jaw_open'], fig.hk)
            up = w[:, at['head']] + w[:, at['neck']]; w[:, at['jaw']] = up * j; w[:, at['head']] *= 1 - j; w[:, at['neck']] *= 1 - j
        elif pt.name == 'gums' or pt.name == 'teeth':
            low = pt.extra['low'] if pt.name == 'teeth' else zr.jaw_share(v, H0, JAW_PIVOT, HEAD['jaw_open'], fig.hk) > .5
            w = np.where(np.asarray(low)[:, None], only(n, 'jaw'), only(n, 'head'))
        elif pt.name in ('hair', 'eyes'):
            w = only(n, 'head')
        elif pt.name in ('arm.L', 'arm.R'):
            w = arms[pt.name[-2:]].at(v)
        elif pt.name == 'tie':
            t = np.repeat(pt.extra['ts'], 4)
            w = only(n, 'chest') * (1 - z.smoothstep(.05, .22, t))[:, None] + only(n, 'tie1') * (z.smoothstep(.05, .22, t) * (1 - z.smoothstep(.42, .66, t)))[:, None] + only(n, 'tie2') * z.smoothstep(.42, .66, t)[:, None]
        else:
            w = body.at(v)
            if pt.name in ('shirt', 'belt'):                                              # a shirt tail hangs from the hips, it does not split with the legs
                for a in ('.L', '.R'):
                    share = .72 if pt.name == 'shirt' else 1.0
                    w[:, at['hips']] += w[:, at['thigh' + a]] * share; w[:, at['thigh' + a]] *= 1 - share
            if pt.name == 'collar':
                w[:, at['chest']] += w[:, at['neck']] * .6; w[:, at['neck']] *= .4
                for b in ('head',):
                    w[:, at['neck']] += w[:, at[b]]; w[:, at[b]] = 0
            if pt.name in ('shirt', 'trousers'):
                e = np.unique(np.sort(np.array([(x[i], x[(i + 1) % len(x)]) for x in pt.f for i in range(len(x))]), 1), axis=0)
                w = zb.smooth_points(w, e, 2, None, .4)
        out.append(np.maximum(w, 0) / np.maximum(w.sum(1, keepdims=True), 1e-9))
    return out


# ---------- 6. movement ----------

PACE = 1.457                     # m/s on a 1.75 m body: how fast the street passes under a walker on Normal, wave 1


def closed(p):
    """The same loop with its first frame again at the end, so it plays round without a gap."""
    q = p.b.pose(p.n + 1); q.R = np.concatenate([p.R, p.R[:1]]); q.move = np.concatenate([p.move, p.move[:1]])
    q.only, q.stance = getattr(p, 'only', None), getattr(p, 'stance', {})
    return q


def sole(body, n):
    """Points under the foot in the rest pose: back of the heel, ball, tip of the toes."""
    A, T = body.head[body.i['foot' + n]], body.head[body.i['toe' + n]]
    return A, vec(A[0], A[1] + .036, 0), vec(T[0], T[1], 0), vec(T[0], T[1] - .080, 0)


def step(body, n, s, stance, mid, travel, pitch, yaw, lean, dx, clear, drag=False, weave=0.0, square=True):
    """One foot's whole cycle. s: phase since it touched down. While s < stance the sole keeps pace with the ground exactly.
    square: the heel lands in line with the turned-out ball, so the foot does not hop sideways as it rolls over.
    Returns ankle places and foot turns."""
    A, heel, ball, tip = sole(body, n)
    land = ball + mv.turn(0, 0, yaw)[0] @ (heel - ball) if square else heel
    lo = lambda x: path(x, pitch)
    face = lambda x: mv.turn(lo(x), lean, yaw)

    def down(x):
        g = np.column_stack([np.full(len(x), dx), travel * (x - mid), np.zeros(len(x))]); f = face(x); a = lo(x)
        return np.where((a < 0)[:, None], mv.planted(A, heel, land + g, f), mv.planted(A, ball, ball + g, f)), f
    a, f = down(np.minimum(s, stance))
    up = s >= stance
    if up.any():
        u = (s[up] - stance) / (1 - stance); e = 1e-3; T = 1 - stance
        if drag:                                                                          # the toes never leave the road
            b0, b1 = ball + vec(dx, travel * (stance - mid), 0), ball + vec(dx, travel * (0 - mid), 0)
            g = mv.hermite(u, b0, vec(0, travel, 0), b1, vec(0, travel * .2, 0), T)
            g[:, 0] += weave * np.sin(np.pi * u); g[:, 1] += .010 * np.sin(u * 6 * np.pi) * np.sin(np.pi * u); g[:, 2] = 0
            f[up] = face(s[up]); a[up] = mv.planted(A, ball, g, f[up])
        else:
            p0, p1 = down(np.array([stance]))[0], down(np.array([0.0]))[0]
            v0, v1 = (p0 - down(np.array([stance - e]))[0]) / e, (down(np.array([e]))[0] - p1) / e
            a[up] = mv.hermite(u, p0, v0 * .7, p1, v1 * .5, T); a[up, 2] += clear * np.sin(np.pi * u) ** 1.4; a[up, 0] += weave * np.sin(np.pi * u)
            f[up] = face(s[up])
    low = np.min([(a + np.einsum('fij,j->fi', f, q - A))[:, 2] for q in ((heel, ball) if drag else (heel, ball, tip + vec(0, 0, .012)))], axis=0)
    a[:, 2] += np.maximum(-low, 0)
    return a, f


def slump(P, nod, lean, twist, neck=(-8, 0, 0), head=(-15, 0, 0)):
    """The hunched back all the walker's movements share, in three joints, then neck and head."""
    for b, k in (('spine', .26), ('ribs', .35), ('chest', .39)):
        P.set(b, mv.turn(nod * k, lean * k, twist * k))
    P.set('neck', mv.turn(*neck)); P.set('head', mv.turn(*head))
    return P


def swing_tie(P, x1, y1, x2, y2):
    """The tie hangs straight down whatever the chest does, and swings: angles against the vertical."""
    P.solve(); P.give('tie1', mv.turn(x1, y1, 0)); P.solve(); P.give('tie2', mv.turn(x2, y2, 0))
    return P.solve()


def limp_arm(P, n, fore, side, reach=.505):
    """A dead arm, hanging from the shoulder: fore and side are how far it swings, as slopes."""
    s = 1 if n == '.L' else -1
    P.solve(); S = P.at('arm' + n)
    d = mv.norm(np.column_stack(np.broadcast_arrays(s * np.asarray(side, float), -np.asarray(fore, float), -1.0)))
    return P.limb('arm' + n, 'fore' + n, P.b.head[P.b.i['hand' + n]], S + d * reach, (s * .45, 1, 0), (0, 1, 0), mid='twist' + n)


def reach(P, n, offset, pole=None):
    """An arm that wants something: the wrist goes to offset from the shoulder."""
    s = 1 if n == '.L' else -1
    P.solve(); S = P.at('arm' + n)
    return P.limb('arm' + n, 'fore' + n, P.b.head[P.b.i['hand' + n]], S + offset, (s * .55, .25, -.8) if pole is None else pole, (0, 1, 0), mid='twist' + n)


def walk(body, fig, T=1.0):
    """Step and drag. The right leg takes the weight and lurches on; the left foot is turned out and scrapes after it."""
    N = int(round(T * mv.FPS)); ph = np.arange(N) / N; P = body.pose(N); wave = lambda at, k=1: np.sin(2 * np.pi * k * (ph - at))
    travel = PACE * T
    P.move = np.column_stack([cyc(ph, [(0, .000), (.25, -.040), (.48, -.006), (.68, .046), (.86, .026)]),
                              cyc(ph, [(0, .014), (.30, -.004), (.50, -.028), (.74, .016)]),
                              cyc(ph, [(0, -.070), (.27, -.028), (.48, -.066), (.61, -.100), (.80, -.076)])])
    lean = cyc(ph, [(0, 0), (.20, -4), (.45, 4), (.62, 3), (.78, -8), (.92, -4)])
    turn_ = cyc(ph, [(0, 9), (.50, -8)])
    P.set('hips', mv.turn(8 + 2.5 * wave(.40, 2), lean, turn_))
    a, f = step(body, '.R', np.mod(ph, 1), .60, .315, travel, [(0, -17), (.09, 0), (.33, 0), (.60, 42), (.70, 55), (.86, 10), (1, -17)], -7, 0, .018, .055, square=False)   # as in the finished walker.glb
    toe = -np.clip(path(np.mod(ph, 1), [(0, 0), (.33, 0), (.60, 34), (.72, 12), (.86, 0), (1, 0)]), 0, 60)
    P.leg('.R', a, f, (-.10, -1, 0), toe)
    s = np.mod(ph - .50, 1)
    a, f = step(body, '.L', s, .43, .225, travel, [(0, 12), (.08, 0), (.27, 0), (.43, 25), (.55, 42), (.78, 37), (.94, 18), (1, 12)], 33, 5, .030, 0, drag=True, weave=.050)
    P.leg('.L', a, f, (.42, -1, 0), -path(s, [(0, 12), (.08, 0), (.27, 0), (.43, 25), (.55, 43), (.78, 39), (.94, 19), (1, 12)]))
    nod = 34 + follow(cyc(ph, [(0, 1), (.28, -3), (.56, 6), (.80, 0)]), T, 2.6, .45)
    side = follow(cyc(ph, [(0, 0), (.24, -7), (.50, 1), (.68, 13), (.86, 5)]), T, 2.8, .5)
    P.set('clavicle.R', mv.turn(0, 9 + 2 * wave(.1), 15)); P.set('clavicle.L', mv.turn(0, 7 - 2 * wave(.55), 5))
    hs, hn = follow(side, T, 1.9, .30), follow(nod - 34, T, 2.1, .28)                    # the head arrives late and swings past
    slump(P, nod, side, 12 - 1.15 * turn_, neck=(-10 - .5 * hn, 5 + .35 * hs, -4), head=(-17 - .9 * hn, 9 + .8 * hs, -9 + 3 * wave(.2)))
    P.set('jaw', mv.rot(mv.X, 4 + 4.5 * wave(.42)))
    bob = follow(P.move[:, 2], T, 2.0, .35)
    reach(P, '.R', np.column_stack([-.250 + .035 * wave(.12), np.full(N, -.445), -.050 + 1.3 * (bob - bob.mean()) + .020 * wave(.3)]))
    P.hand('.R', bend=4 + 9 * wave(.36), drift=4 * wave(.1), roll=34); P.grip('.R', 4 + 18 * np.clip(wave(.38), -.4, 1), spread=8, thumb=6)
    limp_arm(P, '.L', .08 + follow(.16 * wave(.18), T, 1.5, .25), .27 + .07 * wave(.55))
    P.hand('.L', bend=20 + 8 * wave(.62), roll=-8); P.grip('.L', 6 + 4 * wave(.7))
    x, y = follow(4 * wave(.05), T, 1.9, .30), follow(5 * wave(.60), T, 1.8, .30)
    swing_tie(P, x - 2, y, 1.4 * follow(x, T, 2.0, .3), 1.4 * follow(y, T, 1.9, .3))
    P.stance = {'.R': (0.0, .60), '.L': (.50, .43)}
    return closed(P)


def stand(P, sway=0.0, back=0.0, drop=-.055, stagger=0.0):
    """Both feet where the walker stops: right one flat and ahead by stagger, left turned out behind."""
    b = P.b; n = P.n
    P.move = np.column_stack(np.broadcast_arrays(np.asarray(sway, float), np.asarray(back, float), np.asarray(drop, float), np.zeros(n))[:3]).astype(float)
    for s, yaw, y, lean in (('.R', -9, -stagger, 0), ('.L', 35, stagger * .8, 3)):
        A = b.head[b.i['foot' + s]]
        side = .012 if s == '.R' else .030
        P.leg(s, np.tile(A + vec(side, y, .002), (n, 1)), np.tile(mv.turn(0, lean, yaw)[0], (n, 1, 1)), (-.10, -1, 0) if s == '.R' else (.42, -1, 0), 0)
    return P


def idle(body, fig, T=3.4):
    """Swaying on the spot, with a twitch, as if listening."""
    N = int(round(T * mv.FPS)); ph = np.arange(N) / N; P = body.pose(N); w = lambda at, k=1: np.sin(2 * np.pi * k * (ph - at))
    P.set('hips', mv.turn(7, 3 * w(.1), 4 * w(.3)))
    stand(P, -.012 + .030 * w(0), .010 * w(.2), -.058 + .007 * w(.1, 2), .05)
    tw = cyc(ph, [(0, 0), (.50, 0), (.525, 1), (.555, -.5), (.59, .7), (.64, 0), (.9, 0)])
    slump(P, 36 + 2.5 * w(.25, 2), 5 * w(.05) + 3 * tw, 7 + 4 * w(.35), neck=(-9, 6 + 3 * w(.2) + 6 * tw, -3), head=(-14 + 3 * w(.4, 2) - 5 * tw, 11 + 5 * w(.15) + 14 * tw, -5 + 5 * w(.5) - 12 * tw))
    P.set('clavicle.R', mv.turn(0, 5, 9)); P.set('clavicle.L', mv.turn(0, 7, 5)); P.set('jaw', mv.rot(mv.X, 3 + 4 * w(.3, 2) + 5 * tw))
    reach(P, '.R', np.column_stack([-.17 + .02 * w(.1), -.33 + .03 * w(.3), -.19 + .03 * w(.2)]))
    P.hand('.R', bend=-6 + 6 * w(.3), roll=26); P.grip('.R', 10 + 9 * w(.45, 2) + 12 * tw, spread=4)
    limp_arm(P, '.L', .08 + .03 * w(.15), .25 + .03 * w(.0)); P.hand('.L', bend=18); P.grip('.L', 6 + 3 * w(.6))
    swing_tie(P, 3 * w(.4), 4 * w(.2), 5 * w(.45), 6 * w(.28))
    return closed(P)


def attack(body, fig, T=1.2):
    """At the barricade: rears up, brings the right arm down over the top and falls on it with his whole weight."""
    N = int(round(T * mv.FPS)) + 1; t = np.arange(N) / mv.FPS; P = body.pose(N)
    k = lambda *v: path(t, list(zip((0, .16, .34, .47, .56, .78, T), v)))
    P.set('hips', mv.turn(k(8, 0, -7, 20, 22, 14, 8), k(0, 3, 6, -5, -5, -2, 0), k(4, -6, -14, 14, 13, 7, 4)))
    stand(P, k(0, .01, .02, -.03, -.03, -.01, 0), k(0, .035, .055, -.105, -.112, -.05, 0), k(-.058, -.045, -.030, -.098, -.106, -.080, -.058), .13)
    slump(P, k(34, 18, 4, 40, 46, 40, 34), k(0, 4, 8, -8, -9, -3, 0), k(8, -8, -20, 20, 18, 12, 8), neck=(k(-9, -6, -2, -14, -12, -10, -9), 5, 0), head=(k(-15, -12, -22, -6, 10, -8, -15), k(9, 6, 2, 10, 14, 11, 9), k(-6, 4, 12, -8, -8, -6, -6)))
    P.set('jaw', mv.rot(mv.X, k(3, 8, 16, 14, 4, 2, 3)))
    P.set('clavicle.R', mv.turn(0, k(7, 18, 24, 8, 4, 6, 7), k(10, 0, -10, 18, 18, 14, 10))); P.set('clavicle.L', mv.turn(0, k(6, -4, -10, 0, 4, 6, 6), k(5, 8, 10, -10, -10, 0, 5)))
    reach(P, '.R', np.column_stack([k(-.16, -.22, -.17, -.05, -.04, -.10, -.16), k(-.40, -.22, .01, -.46, -.45, -.44, -.40), k(-.02, .24, .46, -.05, -.22, -.12, -.02)]), pole=np.column_stack([k(-.55, -.9, -1, -.7, -.6, -.55, -.55), k(.25, -.2, -.5, .1, .25, .25, .25), k(-.8, -.4, .1, -.4, -.6, -.8, -.8)]))
    P.hand('.R', bend=k(-12, -26, -38, 10, 26, 4, -12), roll=34); P.grip('.R', k(6, -4, -10, 18, 34, 22, 6), spread=8)
    reach(P, '.L', np.column_stack([k(.16, .24, .28, .12, .08, .12, .16), k(-.13, -.18, -.16, -.40, -.42, -.30, -.13), k(-.46, -.30, -.10, -.16, -.26, -.36, -.46)]), pole=(.7, .5, -.4))
    P.hand('.L', bend=k(16, 0, -14, 6, 18, 18, 16)); P.grip('.L', k(6, 0, -6, 14, 24, 14, 6))
    c = P.at('chest')[:, 1]; ac = np.gradient(np.gradient(c)) * mv.FPS ** 2
    x = trail(np.clip(-ac * 1.1, -26, 40), 1 / mv.FPS, 1.8, .25)
    swing_tie(P, x, 4, trail(x * 1.25, 1 / mv.FPS, 1.9, .25), 5)
    return P


UPPER = ['spine', 'ribs', 'chest', 'neck', 'head', 'jaw', 'tie1', 'tie2'] + [b + n for n in ('.L', '.R') for b in ('clavicle', 'arm', 'fore', 'twist', 'hand', 'index1', 'index2', 'middle1', 'middle2', 'ring1', 'ring2', 'thumb1', 'thumb2')]


def hit(body, fig, T=.43):
    """A dart in the right of the chest: the shoulder is thrown back, the head whips after it. Fully over in four tenths of a second.
    Only the upper body moves, so the legs keep walking under it."""
    N = int(round(T * mv.FPS)) + 1; t = np.arange(N) / mv.FPS; P = body.pose(N)
    e = path(t, [(0, 0), (.066, 1), (.13, .92), (.27, .25), (.36, -.06), (T, 0)]); h = path(t, [(0, 0), (.04, -.25), (.10, 1), (.17, .9), (.30, -.18), (T, 0)])
    P.set('hips', mv.turn(8, 0, 0))
    slump(P, 34 - 40 * e, 1 - 10 * e, 12 - 40 * e, neck=(-10 - 10 * h, 6 + 8 * h, -4 + 8 * h), head=(-17 - 24 * h, 9 + 16 * h, -9 + 18 * h))
    P.set('jaw', mv.rot(mv.X, 4 + 13 * h)); P.set('clavicle.R', mv.turn(0, 9 + 8 * e, 15 - 34 * e)); P.set('clavicle.L', mv.turn(0, 7 - 10 * e, 5 - 10 * e))
    reach(P, '.R', np.column_stack([-.250 - .06 * e, -.445 + .30 * e, -.050 + .26 * e])); P.hand('.R', bend=4 - 34 * h, roll=34); P.grip('.R', 8 - 14 * e, spread=7 + 5 * e, thumb=6)
    limp_arm(P, '.L', .08 + .50 * e, .27 + .42 * h); P.hand('.L', bend=20 - 26 * h, roll=-8); P.grip('.L', 6 - 10 * h)
    swing_tie(P, 26 * h, -10 * h, 38 * trail(h, 1 / mv.FPS, 3, .3), -12 * h)
    P.only = UPPER
    return P


def death(body, fig, T=1.33):
    """The strings are cut: knocked back, the knees go, he lands on them and pitches onto his face, the right arm still out."""
    N = int(round(T * mv.FPS)) + 1; t = np.arange(N) / mv.FPS; P = body.pose(N)
    K = (0, .08, .20, .38, .54, .66, .84, .96, 1.06, T); k = lambda *v: path(t, list(zip(K, v)))
    P.move = np.column_stack([k(-.01, -.01, -.005, .01, .02, .03, .045, .05, .05, .05), k(0, .05, .06, .03, -.03, -.09, -.34, -.49, -.52, -.52),
                              k(-.055, -.05, -.10, -.32, -.495, -.50, -.66, -.80, -.80, -.81)])
    P.set('hips', mv.turn(k(8, -6, -12, -10, 6, 20, 62, 86, 84, 86), k(0, -3, -4, 2, 5, 8, 12, 13, 12, 12), k(0, -10, -12, -6, 0, 4, 9, 10, 10, 10)))
    for n, s in (('.R', -1), ('.L', 1)):
        A, heel, ball, tip = sole(body, n); late = 0 if s < 0 else .05
        kk = lambda *v: path(t, list(zip([x + late * (0 < x < 1) for x in K], v)))
        f = mv.turn(kk(0, 0, 8, 46, 72, 78, 84, 88, 86, 87), 0, (-9 if s < 0 else 32) + kk(0, 0, 0, 2, 5, 8, 10, 14, 14, 14) * s)
        g = ball + np.column_stack([np.full(N, .012 if s < 0 else .03) + s * kk(0, 0, 0, .01, .02, .03, .05, .06, .06, .06), (-.05 if s < 0 else .06) + kk(0, 0, .01, .05, .12, .17, .32, .44, .46, .46), kk(0, 0, 0, .002, .01, .014, .02, .035, .02, .012)])
        P.leg(n, mv.planted(A, ball, g, f), f, (s * .30, -1, -.2), -kk(0, 0, 8, 40, 45, 40, 26, 10, 8, 8))
    nod, h = k(34, -4, -14, 6, 34, 46, 26, 2, -2, 0), k(0, 1, .7, -.4, -.9, -.5, .2, 0, 0, 0)
    slump(P, nod, k(0, -8, -10, 0, 8, 8, 4, 2, 2, 2), k(12, -26, -28, -8, 6, 10, 12, 10, 10, 10), neck=(k(-10, -24, -14, 12, 24, 10, -16, -12, -8, -9), k(6, 10, 8, 6, 8, 8, 4, 2, 2, 2), k(-4, 4, 6, 0, -4, 4, 14, 20, 20, 20)),
          head=(k(-17, -38, -16, 14, 26, 12, -20, -8, -4, -6), k(9, 20, 16, 4, 8, 8, 6, 5, 5, 5), k(-9, 8, 10, 0, -6, 4, 22, 36, 38, 38)))
    P.set('jaw', mv.rot(mv.X, k(4, 14, 10, 6, 10, 12, 8, 0, 3, 2)))
    P.set('clavicle.R', mv.turn(0, k(9, 16, 14, 4, 0, 4, 10, 12, 12, 12), k(15, -14, -14, 0, 4, 8, 6, 6, 6, 6))); P.set('clavicle.L', mv.turn(0, k(7, -4, -4, 6, 8, 4, -4, -6, -6, -6), 4))
    body_pts = [('hips', vec(0, -.085, .95), .0), ('ribs', vec(0, -.105, 1.24), .0), ('chest', vec(0, -.085, 1.36), .0), ('chest', vec(.12, -.03, 1.36), .03), ('chest', vec(-.12, -.03, 1.36), .03),
                ('head', fig.j['eyes'] + vec(0, -.02, 0), .088), ('head', fig.j['eyes'] + vec(0, -.05, -.09), .040), ('head', fig.j['eyes'] + vec(0, .03, .03), .095),
                ('shin.L', body.head[body.i['shin.L']], .050), ('shin.R', body.head[body.i['shin.R']], .055)]
    P.lift_clear(body_pts)

    def drop_to(n, x, y, z, pole):                                                        # hands: from the shoulder while he falls, but never under the road
        P.solve(); S = P.at('arm' + n); w = S + np.column_stack([x, y, z]); w[:, 2] = np.maximum(w[:, 2], .030)
        P.limb('arm' + n, 'fore' + n, body.head[body.i['hand' + n]], w, pole, (0, 1, 0), mid='twist' + n)
    drop_to('.R', k(-.25, -.30, -.30, -.24, -.18, -.18, -.20, -.16, -.14, -.14), k(-.445, -.12, .02, -.12, -.18, -.22, -.38, -.44, -.45, -.45), k(-.05, .24, .16, -.26, -.42, -.40, -.16, -.10, -.10, -.10),
            np.column_stack([k(*[-.55] * 6, -.9, -1, -1, -1), k(*[.25] * 6, .1, 0, 0, 0), k(*[-.8] * 6, .2, .45, .45, .45)]))
    P.hand('.R', bend=k(4, -30, -10, 14, 20, 10, -24, -14, -10, -12), roll=k(34, 34, 30, 20, 10, 10, 20, 30, 30, 30)); P.grip('.R', k(8, -8, -4, 10, 16, 10, 0, 6, 10, 12), spread=6)
    drop_to('.L', k(.14, .26, .30, .20, .14, .18, .24, .26, .26, .26), k(-.02, -.24, -.20, -.08, -.06, -.10, -.10, .10, .16, .17), k(-.50, -.38, -.34, -.46, -.49, -.45, -.34, -.12, -.10, -.10),
            np.column_stack([k(*[.45] * 6, .8, 1, 1, 1), k(*[1.0] * 6, .3, 0, 0, 0), k(*[0.0] * 6, .3, .45, .45, .45)]))
    P.hand('.L', bend=k(20, -10, 0, 20, 26, 10, -6, 10, 14, 14), roll=-8); P.grip('.L', k(6, -6, 0, 10, 14, 8, 6, 12, 14, 14))
    P.solve(); fl = np.clip((P.at('chest')[:, 2] - .30) / .35, 0, 1)                      # the tie hangs free until the chest is nearly down, then lies along the ground
    a = trail(k(0, 34, 20, -20, -10, 10, 10, 0, 0, 0), 1 / mv.FPS, 2, .3)
    return swing_tie(P, a * fl + 78 * (1 - fl), 0, 1.3 * a * fl + 86 * (1 - fl), 0)


def moves(body, fig):
    return dict(walk=walk(body, fig), idle=idle(body, fig), attack=attack(body, fig), hit=hit(body, fig), death=death(body, fig))
