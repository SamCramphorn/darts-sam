# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only
"""Paint for the zombies: dead skin, blood, cloth, leather and dirt, in layers.

Every layer is worked out from where a texel sits on the body (metres, rest pose), so patterns run across
texture seams without a break. Colours are kept as linear light; the palette is the style sheet's.
Only grime and contact shadow are painted in. Light always comes from the game.
"""
import numpy as np

from zombie_bake import hexcol
from zombie_clay import Tube, fbm, perlin, ridged, smoothstep, vec, worley

SKIN, SKIN_DARK, SKIN_PALE = hexcol('#6E7263'), hexcol('#4F5547'), hexcol('#8A8672')
BLOOD, BLOOD_BLACK, BLOOD_WET = hexcol('#431712'), hexcol('#1E0F0C'), hexcol('#5A1713')
LIVID, VEIN, BRUISE = hexcol('#5B4A49'), hexcol('#39423D'), hexcol('#3E3638')
DIRT, MUD, DUST = hexcol('#2B251D'), hexcol('#3A3127'), hexcol('#6A675E')
BONE, TOOTH, GUM = hexcol('#A79C7E'), hexcol('#8E8260'), hexcol('#4B211F')


def mix(a, b, t):
    t = np.clip(np.asarray(t, float), 0, 1)
    return a + (b - a) * (t[:, None] if t.ndim == 1 else t)


class Coat:
    """The paint on one part while it is being built up: colour, roughness, cover, and a height map for fine grain."""
    def __init__(self, s, ao, curv):
        n = len(s['px'])
        self.s, self.p, self.n, self.ao, self.curv = s, s['p'], s['n'], ao, curv
        self.c = np.zeros((n, 3)); self.r = np.full(n, .8); self.a = np.ones(n)
        self.wet = np.zeros(n)

    def base(self, col, rough):
        self.c = np.broadcast_to(col, self.c.shape).copy(); self.r[:] = rough
        return self

    def lay(self, col, t, rough=None):
        t = np.clip(t, 0, 1); self.c = mix(self.c, col, t)
        if rough is not None:
            self.r = self.r + (rough - self.r) * t
        return self

    def tint(self, f):
        """Multiplies the colour: 1 leaves it alone."""
        self.c = self.c * (f[:, None] if np.ndim(f) == 1 else f)
        return self


def skin(k, seed, fresh=0.0):
    """Skin days after death: pale and green-grey, blood settled in blotches, veins showing."""
    p = k.p
    big = fbm(p, 9, 3, seed); mid = fbm(p, 26, 4, seed + 1); fine = fbm(p, 95, 3, seed + 2)
    k.base(SKIN * 1.9, .70)                                                               # the layers and the street are dark: start light, land on the palette
    k.lay(SKIN_PALE * 1.7, smoothstep(-.12, .42, big + mid * .35) * .75)
    k.lay(SKIN_DARK * 1.7, smoothstep(.10, .50, -big + mid * .5) * .62)
    k.lay(LIVID * 1.5, smoothstep(.06, .42, fbm(p, 15, 4, seed + 3)) * .62)                       # settled blood
    k.lay(hexcol('#A5A174'), smoothstep(.20, .5, fbm(p, 19, 3, seed + 4)) * .28)            # jaundice
    warp = p + np.column_stack([perlin(p * 21 + 5 * i, seed + 9 + i) for i in range(3)]) * .012
    v = smoothstep(.93, .99, ridged(warp, 17, 1, seed + 5)) * smoothstep(.05, .35, fbm(p, 24, 2, seed + 6))      # short lengths, never whole rings
    v = np.maximum(v, smoothstep(.94, .99, ridged(warp * [1.6, 1.6, .7], 26, 1, seed + 15)) * smoothstep(.10, .35, fbm(p, 19, 2, seed + 16)) * .8)
    k.lay(VEIN, v * .42)
    k.tint(1 - .30 * smoothstep(.0, .45, fbm(p, 6, 4, seed + 17, gain=.6)))                # whole areas gone dull
    f1, _, who = worley(p, 330, seed + 7)
    k.lay(hexcol('#3B342B'), (f1 < .26) * (who > .80) * .55)                                # moles, sores
    k.tint(1 + .16 * fine + .10 * fbm(p, 420, 2, seed + 8))
    k.r += .06 * fine
    return k


def sunk(k, dirt=1.0, seed=5):
    """Dirt and shadow gather in creases; high points are rubbed paler."""
    g = np.clip(-k.curv, 0, 1); h = np.clip(k.curv, 0, 1)
    k.lay(DIRT, smoothstep(.10, .85, g) * .60 * dirt)
    k.tint(1 + .34 * smoothstep(.10, .9, h))
    k.tint(.46 + .54 * np.clip(k.ao, 0, 1))
    return k


def grime(k, amount, seed, freq=13, col=DIRT, rough=.88):
    """Patchy dirt. amount: 0..1 per texel or one number."""
    n = fbm(k.p, freq, 5, seed, gain=.6)
    t = smoothstep(.30, .85, np.asarray(amount) + n * .55) * (.70 + .30 * smoothstep(-.3, .4, fbm(k.p, 120, 2, seed + 1)))
    return k.lay(col, t * .82, rough)


def blood(k, mask, seed, wet=.0, dark=.35):
    """Old blood where mask (0..1) is high: brown-black where it lies thick, thin and red at the edge."""
    n = fbm(k.p, 60, 4, seed, gain=.6)
    t = np.clip(mask + n * .38, 0, 1)
    edge, core = smoothstep(.40, .58, t), smoothstep(.62, .95, t)
    k.lay(BLOOD, edge * .88, .62)
    k.lay(BLOOD_BLACK, core * (.55 + dark * .5), .58)
    if np.any(wet):
        k.lay(BLOOD_WET, core * wet * .6); k.r = k.r + (.30 - k.r) * np.clip(core * wet, 0, 1)
    return k


def spatter(k, where, seed, freq=48, size=.30, share=.22):
    """Drops. where: 0..1 chance per texel."""
    q = k.p + fbm(k.p, 90, 2, seed)[:, None] * .004
    for i, f in enumerate((freq, freq * 2.1)):
        f1, _, who = worley(q, f, seed + i)
        k.lay(BLOOD * .8, (f1 < size * (.55 + who * .7)) * (who < share * np.asarray(where) * 2.2) * .9, .6)
    return k


def runs(p, tops, seed):
    """How much of a drip lies on each point: streaks that fall from tops [(x, y, z, reach, width)] and wander a little."""
    out = np.zeros(len(p))
    rng = np.random.default_rng(seed)
    for (x, y, z, ln, w) in tops:
        ph = rng.uniform(0, 50)
        m = np.nonzero((np.abs(p[:, 0] - x) < .012 + 2.2 * w) & (p[:, 2] < z + .06 * ln) & (p[:, 2] > z - 1.05 * ln))[0]
        if not len(m):
            continue
        q = p[m]
        t = (z - q[:, 2]) / ln
        wob = perlin(np.column_stack([np.full(len(q), ph), q[:, 2] * 26, np.zeros(len(q))]), seed) * .010
        d = np.sqrt((q[:, 0] - x - wob) ** 2 + (.35 * (q[:, 1] - y)) ** 2)
        wd = w * (1 - .55 * np.clip(t, 0, 1)) * (1 + .35 * np.sin(q[:, 2] * 190 + ph))
        bead = np.exp(-(((q[:, 2] - (z - ln)) / (w * 1.3)) ** 2)) * w * .6
        out[m] = np.maximum(out[m], (1 - smoothstep(wd * .6 + bead, wd * 1.4 + bead, d)) * (t > -.05) * (1 - smoothstep(.97, 1.03, t)))
    return out


def near(p, pts, rad):
    """1 at a line through pts, falling to 0 at rad."""
    q = np.asarray(pts, float); out = np.zeros(len(p))
    m = np.nonzero(((p > q.min(0) - rad) & (p < q.max(0) + rad)).all(1))[0]
    if len(m):
        x, y, z = p[m].astype(np.float32).T
        out[m] = np.clip(1 - Tube(q, 1e-4, n=max(2, 6 * len(q)))(x, y, z) / rad, 0, 1)
    return out


def cloth(k, col, seed, rough=.86, fade=.22, weave=0.0):
    """Woven cloth, washed out on the folds and darker in them."""
    p = k.p
    k.base(col, rough)
    k.tint(1 + .16 * fbm(p, 7, 3, seed) + .10 * fbm(p, 60, 3, seed + 1) + .06 * fbm(p, 500, 1, seed + 2))
    k.tint(1 + fade * np.clip(k.curv, -1, 1))
    return k


def ragged(dist, u, seed, bite=.030, fray=.010):
    """Cover (0 or 1) along a torn edge. dist: metres in from where the edge would be; u: metres along it."""
    z = np.zeros_like(u)
    q = np.column_stack([u, z, z])
    line = bite * (.55 + .55 * fbm(q, 16, 3, seed)) + .35 * bite * np.abs(perlin(q * 52, seed + 3))
    body = dist > line
    f = np.floor(u / .0034)
    r = np.modf(np.abs(np.sin(f * 12.9898 + seed) * 43758.5453))[0]
    threads = (np.modf(np.abs(u) / .0034)[0] < .42) & (dist > line - fray * r * 1.6) & (r > .35)
    return (body | threads).astype(float), np.clip(1 - (dist - line) / .012, 0, 1) * body


def hole(uv, at, size, seed, stretch=(1.0, 1.0), rot=0.0):
    """A torn hole in pattern coordinates: (cover, how close to its edge 0..1)."""
    d = np.asarray(uv) - at
    c, s = np.cos(rot), np.sin(rot)
    x, y = (d[:, 0] * c + d[:, 1] * s) / stretch[0], (-d[:, 0] * s + d[:, 1] * c) / stretch[1]
    q = np.column_stack([uv[:, 0], uv[:, 1], np.zeros(len(uv))])
    r = np.sqrt(x * x + y * y) - size * (1 + .55 * fbm(q, 26, 3, seed) + .22 * fbm(q, 90, 2, seed + 1))
    strand = (np.abs(np.modf((uv[:, 1] + .002 * perlin(q * 70, seed)) / .0075)[0] - .5) < .13) & (np.modf(np.abs(np.sin(np.floor(uv[:, 1] / .0075) * 78.233 + seed) * 43758.5))[0] > .62)
    return ((r > 0) | (strand & (r > -size * .8))).astype(float), np.clip(1 - np.abs(r) / .010, 0, 1)
