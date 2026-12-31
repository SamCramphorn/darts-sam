# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only
"""The barricade's surfaces: boards with their nails and splinters, scarred concrete, sacking, rust, a road sign.

A board's picture is unrolled: its lower edge, its face, its upper edge, one above the other, so a plank modelled as a
thin box shows real end-to-end grain on every side the player can see.
"""
import math

import numpy as np

from stage_letters import write
from stage_paint import Atlas, F, Sheet, clamp, mix, read_png, rng, smooth, srgb

LONG, EDGE, FACE = 3.7, 0.045, 0.22       # one board, metres
PPM = 190


def board(seed, wood, grey=0.35, knots=5, dirt=0.4):
    """Bare sawn timber: grain, knots the grain flows round, drying cracks from the ends, old nail holes."""
    h = FACE + 2 * EDGE
    s = Sheet(LONG, h, PPM, wood, rough=0.9, seed=seed)
    r = rng(seed)
    bend = 0.010 * s.noise(1.1, octaves=2, stretch=(0.5, 1))
    ks = [(r.uniform(0.2, LONG - 0.2), r.uniform(EDGE + 0.03, EDGE + FACE - 0.03), r.uniform(0.010, 0.022)) for _ in range(knots)]
    for x, y, q in ks:                                       # the grain is pushed aside by each knot
        d = np.hypot((s.X - x) * 0.32, s.Y - y)
        bend += np.sign(s.Y - y) * q * 1.4 * np.exp(-(d / (q * 1.8)) ** 2)
    yy = s.Y + bend
    ring = np.sin(yy * 2 * math.pi / 0.017 + 2.2 * s.noise(1.6, stretch=(0.3, 1)))
    line = s.noise(0.012, octaves=3, stretch=(0.03, 1))
    s.shade(1 + 0.12 * ring + 0.13 * line + 0.05 * s.noise(0.5, octaves=2, stretch=(0.4, 1)))
    s.hgt = 0.0007 * ring + 0.0009 * line
    old = clamp(grey * (0.8 + 0.5 * s.noise(0.5, octaves=3, stretch=(0.4, 1))))
    s.lay(old, srgb('#77736a') * (1 + 0.10 * ring + 0.12 * line)[..., None], rough=0.95)
    for x, y, q in ks:
        d = np.hypot((s.X - x) * 0.75, s.Y - y)
        s.lay(smooth(q, q * 0.75, d), srgb('#3a2616') * (1 + 0.25 * np.sin(d / 0.0035))[..., None], rough=0.8, lift=0.001)
        s.lay(smooth(q * 1.35, q, d) * smooth(q * 0.7, q, d) * 0.6, '#20150c')
    for k in range(9):                                       # drying cracks run in from the ends
        left = r.random() < 0.5
        y, n = r.uniform(EDGE + 0.02, EDGE + FACE - 0.02), r.uniform(0.15, 0.7)
        x0 = 0.0 if left else LONG
        path = [(x0 + (1 if left else -1) * n * t, y + 0.006 * math.sin(t * 5 + k) + r.normal(0, 0.001)) for t in np.linspace(0, 1, 14)]
        s.lay(s.edge(s.path(path) - 0.0022 * r.uniform(0.6, 1.4), 0.004) * 0.9, '#120c07', lift=-0.004)
    ends = smooth(0.10, 0.0, np.minimum(s.X, LONG - s.X) + 0.03 * s.noise(0.03, stretch=(1, 0.5)))
    s.lay(ends * 0.55, '#2a1d12', rough=0.95)
    s.dirt = dirt
    return s


def nails(s, seed, xs, rust=0.7):
    """Pairs of nails driven in where the board crosses a post, rust run down from each."""
    r = rng(seed)
    for x in xs:
        for y in (EDGE + 0.05, EDGE + FACE - 0.05):
            a, b = x + r.uniform(-0.03, 0.03), y + r.uniform(-0.012, 0.012)
            s.lay(np.exp(-((s.X - a) / 0.012) ** 2) * smooth(0.0, 0.01, b - s.Y) * smooth(0.12, 0.0, b - s.Y) * rust, '#2f1a0e', rough=0.95)
            s.lay(s.edge(s.disc(a, b, 0.013), 0.006) * 0.7, '#1a120b', lift=-0.0015)
            s.lay(s.edge(s.disc(a, b, 0.0085)), '#5a4d42', rough=0.55, metal=0.5, lift=0.004)
    return s


def finish(s):
    """Edges worn pale where hands and boots have been, dirt in the grain, darker lower edge."""
    line = np.minimum(np.abs(s.Y - EDGE), np.abs(s.Y - EDGE - FACE)) + 0.004 * s.noise(0.05, octaves=2)
    s.lay(smooth(0.010, 0.0, line) * 0.45, srgb('#8d7a5c'), rough=0.85)
    s.lay((s.Y < EDGE) * 0.45, '#15100b')
    s.grime(amount=s.dirt, size=0.5, streaks=0.35)
    return s.settle('#120d09', 0.45, 0.008)


CROSS = (0.12, 1.22, 2.45, 3.58)          # where the boards are nailed


def scaffold(seed):
    """A scaffolder's board: silver-grey pine, cement splashes, hoop iron round its ends."""
    s = board(seed, '#75644c', grey=0.55, knots=6, dirt=0.32)
    s.lay(smooth(1.55, 1.8, s.noise(0.045, octaves=3)) * 0.8, '#8f8c84', rough=0.95, lift=0.0015)
    for x in (0.0, LONG - 0.07):
        m = s.edge(s.box(x, 0, x + 0.07, s.h))
        s.lay(m, srgb('#6f7271') * (1 + 0.08 * s.noise(0.02))[..., None], rough=0.5, metal=0.6, height=0.003)
        s.lay(m * smooth(0.2, 1.2, s.noise(0.04, octaves=2)) * 0.8, '#58341f', rough=0.9, metal=0.1)
        for y in (EDGE + 0.05, EDGE + 0.17):
            s.lay(s.edge(s.disc(x + 0.035, y, 0.008)), '#3a3633', lift=0.002)
    s.lay(s.edge(write(s, 'NO 7', 1.55, EDGE + 0.05, 0.11, weight=0.2, track=0.2)) * 0.35, '#27405a')
    return finish(nails(s, seed, CROSS[1:3]))


def barrier(seed):
    """A plank off a roadworks barrier: red and white blocks, scraped by years of vans."""
    s = board(seed, '#6d5b45', grey=0.3, knots=3, dirt=0.42)
    red = np.floor(s.X / 0.462 + 0.5) % 2 < 1
    scratch = s.noise(0.014, octaves=2, stretch=(0.02, 1)) + 0.6 * s.noise(0.25, octaves=3)
    holds = smooth(-1.35, -0.95, scratch) * smooth(0.0, 0.07, np.minimum(s.X, LONG - s.X) + 0.03 * s.noise(0.05))
    coat = np.where(red[..., None], srgb('#7b2a22'), srgb('#a8a294')) * (1 + 0.05 * s.noise(0.1, octaves=3))[..., None]
    s.lay(holds * 0.96, coat, rough=0.6, lift=0.0012)
    return finish(nails(s, seed, CROSS))


def shop_board(seed):
    """Half of somebody's shop sign, sawn off and pressed into service."""
    s = board(seed, '#5d4a35', grey=0.3, knots=2, dirt=0.36)
    line = s.noise(0.02, octaves=2, stretch=(0.05, 1))
    holds = smooth(-1.1, -0.7, 0.8 * s.noise(0.12, octaves=4) + 0.4 * line) * smooth(0.0, 0.05, np.minimum(s.X, LONG - s.X) + 0.03 * s.noise(0.05))
    s.lay(holds, srgb('#23364a') * (1 + 0.06 * s.noise(0.2, octaves=3))[..., None], rough=0.6, lift=0.001)
    d = write(s, 'FRIED FISH & CHIPS', 0.12, EDGE + 0.035, 0.15, weight=0.17, slab=0.04, track=0.17, stretch=1.62)
    s.lay(s.edge(d) * holds, '#b8a877', rough=0.6)
    s.lay(s.edge(np.abs(s.Y - EDGE - FACE + 0.014) - 0.003) * holds, '#b8a877')
    return finish(nails(s, seed, CROSS))


def floorboard(seed):
    """Ripped up from upstairs: dark stain on the face, pale where it broke."""
    s = board(seed, '#6b5238', grey=0.12, knots=3, dirt=0.38)
    s.lay(smooth(-1.3, -0.7, s.noise(0.3, octaves=4, stretch=(0.5, 1))) * 0.75, srgb('#3d2a1b') * (1 + 0.10 * s.noise(0.012, octaves=3, stretch=(0.03, 1)))[..., None], rough=0.7)
    return finish(nails(s, seed, CROSS))


def sleeper(seed):
    """Heavy, tarry timber with deep splits: the last board to go up."""
    s = board(seed, '#4a3a2a', grey=0.25, knots=4, dirt=0.45)
    r = rng(seed + 1)
    for k in range(12):
        x, y, n = r.uniform(0.1, 3.2), r.uniform(EDGE + 0.015, EDGE + FACE - 0.015), r.uniform(0.3, 1.1)
        path = [(x + n * t, y + 0.008 * math.sin(t * 4 + k)) for t in np.linspace(0, 1, 12)]
        s.lay(s.edge(s.path(path) - 0.0028, 0.005) * 0.95, '#0c0805', lift=-0.006)
    for x in (0.55, 3.1):
        s.lay(s.edge(s.box(x, EDGE + 0.03, x + 0.2, EDGE + FACE - 0.03, 0.01)), srgb('#4b3324') * (1 + 0.2 * s.noise(0.03, octaves=2))[..., None], rough=0.85, metal=0.3, height=0.005)
    return finish(nails(s, seed, CROSS, rust=0.9))


def pallet(seed):
    """Rough pale slats, stamped, with the saw's marks still across them."""
    s = board(seed, '#85704f', grey=0.3, knots=7, dirt=0.4)
    s.hgt += 0.0008 * np.sin(s.X * 2 * math.pi / 0.014 + s.noise(0.3))
    s.lay(s.edge(write(s, 'HT', 0.75, EDGE + 0.06, 0.10, weight=0.2)) * 0.55, '#2b2018')
    return finish(nails(s, seed, CROSS))


def concrete(seed, w=2.4, h=1.0, ppm=150):
    """Cast concrete that has been hit by cars and shot at: chips, craters with pale rims, cracks, tide marks."""
    s = Sheet(w, h, ppm, '#6d6e6c', rough=0.88, seed=seed)
    r = rng(seed)
    s.shade(1 + 0.05 * s.noise(0.02, octaves=2) + 0.07 * s.noise(0.5, octaves=4))
    s.hgt = 0.0012 * s.noise(0.03, octaves=3)
    s.lay(smooth(1.6, 1.9, s.noise(0.018)) * 0.8, '#3a3a38', lift=-0.003)                 # air holes
    s.lay(s.edge(np.abs((s.Y / 0.25) % 1 - 0.5) * 0.25 - 0.0025) * 0.5, '#55554f', lift=0.002)   # the mould's board lines
    for k in range(11):                                                                    # shots
        x, y, q = r.uniform(0.1, w - 0.1), r.uniform(0.15, h - 0.08), r.uniform(0.016, 0.034)
        d = np.hypot(s.X - x, s.Y - y) * (1 + 0.22 * np.sin(np.arctan2(s.Y - y, s.X - x) * 5 + k))
        s.lay(smooth(q * 2.1, q * 1.3, d) * 0.85, srgb('#908f88') * (1 + 0.1 * s.noise(0.01))[..., None], rough=0.95)
        s.hgt -= 0.016 * smooth(q * 1.7, 0.0, d)
        s.lay(smooth(q * 0.55, q * 0.2, d) * 0.8, '#23221f')
        if k % 3 == 0:
            for path in s.crack(x, y, r.uniform(0, 6.3), 0.3, seed + k, step=0.03, wander=0.4):
                s.lay(s.edge(s.path(path) - 0.0018, 0.004) * 0.85, '#1c1b19', lift=-0.003)
    chip = smooth(0.055, 0.02, np.minimum(np.minimum(s.Y, h - s.Y), np.minimum(s.X, w - s.X)) + 0.030 * s.noise(0.10, octaves=3) + 0.012)
    s.lay(chip * 0.9, srgb('#88857c') * (1 + 0.12 * s.noise(0.012, octaves=2))[..., None], rough=0.95, lift=-0.010)
    scrape = smooth(0.9, 1.6, s.noise(0.02, octaves=2, stretch=(0.04, 1)) + 1.2 * np.exp(-((s.Y - 0.42) / 0.05) ** 2) - 0.4)
    s.lay(scrape * 0.7, '#8b3a2e' if seed % 2 else '#a29d90', rough=0.8)
    s.grime(amount=0.52, size=0.6, streaks=0.75)
    s.lay(smooth(0.22, 0.0, s.Y + 0.05 * s.noise(0.2, octaves=2)) * 0.55, '#27261d', rough=0.95)
    return s.settle('#181714', 0.5, 0.015)


def sacking(seed, folder, w=0.72, h=0.42, ppm=250, tone='#73674f'):
    """The face of a sandbag: hessian over the folds that the cloth simulation left (baked by stage_build.py)."""
    s = Sheet(w, h, ppm, tone, rough=0.94, seed=seed)
    weave = np.sin(s.X * 2 * math.pi / 0.0085) * np.sin(s.Y * 2 * math.pi / 0.0085)
    s.shade(1 + 0.05 * weave + 0.05 * s.noise(0.012, octaves=2) + 0.06 * s.noise(0.2, octaves=3))
    s.hgt = 0.0004 * weave
    s.lay(clamp(0.28 + 0.16 * s.noise(0.25, octaves=5, gain=0.7)), '#4a4130')
    seam = np.minimum(np.minimum(s.X, w - s.X), np.minimum(s.Y, h - s.Y))
    s.lay(s.edge(np.abs(seam - 0.018) - 0.0022) * (np.sin(s.X * 420 + s.Y * 420) > -0.2) * 0.7, '#2c2518', lift=-0.001)
    if seed % 2 == 0:
        s.lay(s.edge(write(s, 'SAND', w / 2, h / 2 - 0.045, 0.09, weight=0.2, anchor='centre', track=0.2)) * smooth(-0.6, 0.4, s.noise(0.03, octaves=2)) * 0.5, '#2a261e')
    try:
        n = _fit(read_png(f'{folder}/bag_{seed % 10}_normal.png')[..., :3], s.ny, s.nx) * 2 - 1
        ao = _fit(read_png(f'{folder}/bag_{seed % 10}_occlusion.png')[..., :1], s.ny, s.nx)[..., 0]
        s.folds = n / np.maximum(np.linalg.norm(n, axis=-1, keepdims=True), 1e-6)
        s.shade(0.34 + 0.66 * clamp(ao) ** 1.2)
        s.lay(smooth(0.8, 0.4, ao) * 0.35, '#1d1910')
    except Exception as e:
        raise SystemExit(f'no baked folds for this sandbag ({e}); run stage_build.py --only bags first')
    return s


def _fit(a, ny, nx):
    """A picture brought to another size, by averaging or repeating."""
    y, x = (np.arange(ny) + 0.5) / ny * a.shape[0] - 0.5, (np.arange(nx) + 0.5) / nx * a.shape[1] - 0.5
    y0, x0 = np.clip(np.floor(y).astype(int), 0, a.shape[0] - 2), np.clip(np.floor(x).astype(int), 0, a.shape[1] - 2)
    fy, fx = clamp(y - y0)[:, None, None], clamp(x - x0)[None, :, None]
    return mix(mix(a[y0][:, x0], a[y0][:, x0 + 1], fx), mix(a[y0 + 1][:, x0], a[y0 + 1][:, x0 + 1], fx), fy).astype(F)


def rust(seed, w=1.5, h=0.3, ppm=170, base='#4d4f4e'):
    """Scaffold tube and wire: galvanising gone dull, rust coming through."""
    s = Sheet(w, h, ppm, base, rough=0.6, metal=0.55, seed=seed)
    n = s.noise(0.09, octaves=4) + 0.4 * s.noise(0.4)
    s.lay(smooth(-0.1, 0.8, n), srgb('#54341f') * (1 + 0.22 * s.noise(0.012, octaves=2))[..., None], rough=0.92, metal=0.12, lift=0.0006)
    s.lay(smooth(0.9, 1.6, n) * 0.8, '#2d1b11', rough=0.95)
    return s.settle('#16100b', 0.4, 0.01)


def sheet_iron(seed, w=1.8, h=0.84, ppm=130):
    """Corrugated iron, dented, painted once."""
    s = Sheet(w, h, ppm, '#5f6563', rough=0.6, metal=0.45, seed=seed)
    wave = np.sin(s.X * 2 * math.pi / 0.076)
    s.hgt = 0.009 * wave + 0.006 * s.noise(0.4, octaves=2)
    n = s.noise(0.14, octaves=4) + 0.7 * smooth(0.3, 0.0, s.Y) + 0.3 * s.noise(0.02, stretch=(1, 0.04))
    s.lay(smooth(0.2, 0.9, n) * 0.95, srgb('#593720') * (1 + 0.22 * s.noise(0.015, octaves=2))[..., None], rough=0.93, metal=0.1)
    s.lay(smooth(-0.2, -0.9, wave) * 0.45, '#171310')
    s.grime(amount=0.4, size=0.6, streaks=0.9)
    return s


def road_sign(seed, w=1.05, h=0.70, ppm=170):
    """ROAD CLOSED, bent and shot through."""
    s = Sheet(w, h, ppm, '#7a261f', rough=0.5, metal=0.1, seed=seed)
    r = rng(seed)
    s.lay(s.edge(np.abs(s.box(0.03, 0.03, w - 0.03, h - 0.03, 0.03)) - 0.008), '#aaa496')
    d = np.minimum(write(s, 'ROAD', w / 2, 0.385, 0.21, weight=0.17, anchor='centre', track=0.14, stretch=1.05), write(s, 'CLOSED', w / 2, 0.105, 0.21, weight=0.17, anchor='centre', track=0.12))
    s.lay(s.edge(d), '#aaa496')
    s.shade(1 + 0.06 * s.noise(0.2, octaves=3))
    for k in range(5):
        x, y = r.uniform(0.1, w - 0.1), r.uniform(0.1, h - 0.1)
        q = s.disc(x, y, 0.011)
        s.lay(smooth(0.016, 0.004, q) * 0.8, '#57504a', rough=0.6, metal=0.6, lift=-0.002)
        s.lay(s.edge(q), '#050505', height=-0.01)
    s.lay(smooth(1.0, 1.6, s.noise(0.05, octaves=3, stretch=(1, 0.4))) * 0.7, '#4f2e1c', rough=0.93)
    s.grime(amount=0.5, size=0.4, streaks=0.8)
    return s


def rubber(seed, w=1.6, h=0.22, ppm=150):
    s = Sheet(w, h, ppm, '#191919', rough=0.85, seed=seed)
    t = np.abs(((s.X + np.where(s.Y > h / 2, 0.02, 0)) / 0.045) % 1 - 0.5) < 0.17
    s.lay(t * (s.box(0, 0.05, w, h - 0.05) < 0) * 1.0, '#0c0c0c', lift=-0.006)
    s.lay(smooth(0.0, 1.5, s.noise(0.15, octaves=3)) * 0.5, '#33302a', rough=0.95)
    return s


def gate_atlas(bags_folder):
    a = Atlas('gate', 1024, 1024, pad=5)
    a.add('scaffold', scaffold(101))
    a.add('barrier', barrier(102))
    a.add('shop_board', shop_board(103))
    a.add('floorboard', floorboard(104))
    a.add('sleeper', sleeper(105))
    a.add('pallet', pallet(106))
    a.add('concrete', concrete(111))
    for k in (1, 2, 3):
        a.add(f'bag_{k}', sacking(120 + k, bags_folder))
    a.add('rust', rust(131), 'x')
    a.add('sheet_iron', sheet_iron(132))
    a.add('road_sign', road_sign(133))
    a.add('rubber', rubber(134), 'x')
    return a


if __name__ == '__main__':
    import sys
    import time
    t = time.time()
    a = gate_atlas(sys.argv[1]).pack()
    a.save(sys.argv[1])
    print(f'gate atlas: {a.used} of {a.H} rows, {time.time() - t:.0f} s')
