# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only
"""The street's surfaces, painted from numbers: brick, stone, slate, windows, shutters, doors, signs and the lamp.

Colours keep to the style sheet: brick #4B2F28, render #6A675E, concrete #55575A, timber #523924, lamp light
#E69535. Only grime and hollows are painted, never the direction or colour of a light. Pale "neutral" tiles
(paintwood, metal, stone) are coloured per building by the model's vertex colours.
"""
import math

import numpy as np

import stage_vehicles as vehicles
from stage_letters import write
from stage_paint import Atlas, F, Sheet, clamp, mix, rng, smooth, srgb


def pick_tone(tones, u):
    """A colour for each value of u (0..1) out of a list of hex tones."""
    t = np.stack([srgb(c) for c in tones])
    return t[np.minimum((u * len(tones)).astype(int), len(tones) - 1)]


def flake(s, seed, holds, fine=0.05, big=0.4):
    """Where old paint still holds, 0..1, with ragged edges; also the rim of each bare patch."""
    n = s.noise(big, seed, octaves=4) * 0.8 + s.noise(fine, seed + 1, octaves=3) * 0.55 + holds
    return smooth(-0.06, 0.10, n), smooth(0.22, 0.0, np.abs(n))


# ---------- walls ----------
BRICK_RED = ('#5d3a30', '#54342b', '#643f34', '#4c3029', '#5a3b32', '#6b4637', '#483330')
MODULE, COURSE = 0.3375, 0.075


def brick(seed, tones=BRICK_RED, mortar='#665f54', modules=12, courses=54, ppm=512 / 4.05, soot=0.22, advert=None):
    """Flemish bond. advert(sheet) may return (mask, colour) for paint laid over the brickwork."""
    s = Sheet(modules * MODULE, courses * COURSE, ppm, mortar, rough=0.93, seed=seed)
    y = s.Y + s.noise(0.9) * 0.0016
    row = np.floor(y / COURSE)
    ry = y - row * COURSE
    x = s.X + s.noise(0.9) * 0.0016 + np.where(row % 2 > 0, MODULE / 2, 0.0)
    mod = np.floor(x / MODULE)
    rx = x - mod * MODULE
    head = rx > 0.225
    left, wide = np.where(head, 0.225, 0.0), np.where(head, 0.1125, 0.225)
    d = np.minimum(np.minimum(rx - left, left + wide - rx), np.minimum(ry, COURSE - ry)) - 0.0055
    d = d + s.noise(0.014) * 0.0013
    at = ((row % courses).astype(int), ((mod % modules) * 2 + head).astype(int))
    r = rng(seed)
    u, lift, blown, dark = (r.random((courses, modules * 2)).astype(F)[at] for _ in range(4))
    m = smooth(-0.003, 0.0045, d)
    grain = s.noise(0.02, octaves=3)
    tone = pick_tone(tones, u) * (0.82 + 0.34 * dark + 0.08 * grain)[..., None]
    tone = tone * np.where(head & (dark < 0.4), 0.76, 1.0)[..., None]  # headers burnt darker in the kiln
    s.col = s.col * (1 + 0.07 * s.noise(0.03, octaves=2))[..., None]
    s.lay(m, tone, rough=0.88)
    s.hgt = mix(np.full_like(d, -0.0065), 0.0022 * lift + 0.0006 * grain, m)
    gone = m * (blown > 0.972) * smooth(-0.6, 0.2, s.noise(0.05, octaves=2))  # faces blown off by frost
    s.lay(gone, srgb(tones[5]) * 1.25, rough=0.95, height=-0.009)
    if advert:
        paint, colour = advert(s)
        hold, rim = flake(s, seed + 40, 0.42)
        paint = paint * hold * smooth(-0.0035, 0.004, d + 0.0015)
        s.lay(paint * 0.86, colour * (1 + 0.06 * grain)[..., None], rough=0.8, lift=0.0004)
        s.lay(rim * paint * 0.25, '#2a2622')
    s.shade(1 - soot * clamp(0.5 + 0.3 * s.noise(0.7, octaves=5, gain=0.7)))
    s.lay(s.hollow(0.012) * 0.28, '#1d1a17')
    s.occ *= 1 - 0.55 * s.hollow(0.012)
    return s


def wall_advert(s):
    """A painted advert of the 1930s on the end wall, for the shop below it."""
    cream, blue = srgb('#b7ab8c'), srgb('#27303a')
    w, h = s.w, s.h
    panel = s.edge(s.box(0.12, 0.12, w - 0.12, h - 0.12))
    line = s.edge(np.abs(s.box(0.24, 0.24, w - 0.24, h - 0.24)) - 0.028)
    words = s.edge(np.minimum.reduce([
        write(s, "MOSSOP'S", w / 2, h * 0.575, 0.80, weight=0.16, slab=0.05, track=0.09, stretch=0.96, anchor='centre'),
        write(s, 'FOR ROPE NAILS', w / 2, h * 0.345, 0.40, weight=0.16, track=0.13, anchor='centre'),
        write(s, '& PARAFFIN', w / 2, h * 0.125, 0.46, weight=0.16, track=0.13, anchor='centre')]))
    ink = np.maximum(words, line)
    return panel, mix(blue, cream, ink[..., None])


def wall_advert_oche(s):
    """The pub's name and what it had to offer, painted on its end wall."""
    cream, red = srgb('#b7ab8c'), srgb('#3a1f1c')
    w, h = s.w, s.h
    panel = s.edge(s.box(0.12, 0.12, w - 0.12, h - 0.12))
    line = s.edge(np.abs(s.box(0.24, 0.24, w - 0.24, h - 0.24)) - 0.028)
    words = s.edge(np.minimum.reduce([
        write(s, 'THE', w / 2, h * 0.775, 0.26, weight=0.16, track=0.16, anchor='centre'),
        write(s, 'OCHE ARMS', w / 2, h * 0.44, 0.74, weight=0.16, slab=0.05, track=0.09, stretch=0.92, anchor='centre'),
        write(s, 'ALES', w * 0.25, h * 0.165, 0.42, weight=0.16, track=0.13, anchor='centre'),
        write(s, 'DARTS', w * 0.72, h * 0.165, 0.42, weight=0.16, track=0.13, anchor='centre')]))
    return panel, mix(red, cream, np.maximum(words, line)[..., None])


def stone(seed, w=2.4, h=0.5, ppm=128):
    """Painted stone or cast cement for sills, bands and cornices: pale, sooty, chipped."""
    s = Sheet(w, h, ppm, '#dedad1', rough=0.86, seed=seed)
    s.shade(1 + 0.05 * s.noise(0.25, octaves=4) + 0.03 * s.noise(0.02, octaves=2))
    s.hgt += 0.0012 * s.noise(0.06, octaves=4)
    chips = smooth(1.5, 1.9, s.noise(0.07, octaves=3))
    s.lay(chips, '#a39b8b', rough=0.95, lift=-0.005)
    s.grime(amount=0.42, size=0.5)
    return s.settle('#25211c', 0.5, 0.02)


def paintwood(seed, w=2.4, h=0.5, ppm=128):
    """Joinery under old gloss paint: neutral, coloured by the model. Bare grey wood shows where it has flaked."""
    s = Sheet(w, h, ppm, '#e2e0da', rough=0.62, seed=seed)
    grain = s.noise(0.02, octaves=3, stretch=(0.05, 1))
    hold, rim = flake(s, seed + 5, 1.25, fine=0.04, big=0.3)
    s.shade(1 + 0.04 * s.noise(0.3, octaves=3))
    s.lay(1 - hold, srgb('#a3937c') * (1 + 0.16 * grain)[..., None], rough=0.92, lift=-0.0016)
    s.lay(rim * (1 - hold) * 0.4, '#3c352c')
    s.hgt += 0.0005 * grain
    s.grime(amount=0.36, size=0.5)
    return s.settle('#201c18', 0.35, 0.015)


def metal(seed, w=2.4, h=0.5, ppm=128):
    """Painted iron and steel: neutral, chipped, with rust bleeding down from the chips."""
    s = Sheet(w, h, ppm, '#d9dbda', rough=0.6, metal=0.35, seed=seed)
    s.shade(1 + 0.05 * s.noise(0.3, octaves=4))
    chip = smooth(1.05, 1.35, s.noise(0.09, octaves=4) + 0.35 * s.noise(0.6))
    bleed = s.run_down(chip, 0.10)
    s.lay(bleed * 0.55, '#9a6a45', rough=0.85, metal=0.1)
    s.lay(chip, srgb('#84543a') * (1 + 0.25 * s.noise(0.012, octaves=2))[..., None], rough=0.95, metal=0.15, lift=-0.0014)
    s.hgt += 0.0004 * s.noise(0.04, octaves=2)
    s.grime(amount=0.36, size=0.5)
    return s


def slate(seed, w=2.4, h=1.6, ppm=107):
    """Welsh slate in broken bond: 0.3 m wide, 0.2 m showing; some slipped, moss in the joints."""
    s = Sheet(w, h, ppm, '#1c1e21', rough=0.7, seed=seed)
    y = s.Y + s.noise(0.5) * 0.002
    row = np.floor(y / 0.2)
    ry = y - row * 0.2
    x = s.X + np.where(row % 2 > 0, 0.15, 0) + s.noise(0.5) * 0.002
    cell = np.floor(x / 0.3)
    rx = x - cell * 0.3
    r = rng(seed)
    at = ((row % 8).astype(int), (cell % 8).astype(int))
    u, slip, tilt = (r.random((8, 8)).astype(F)[at] for _ in range(3))
    low = np.where(slip > 0.93, 0.03, 0.0) + 0.004 * s.noise(0.05)
    d = np.minimum(np.minimum(rx, 0.3 - rx) - 0.003, ry - low - 0.002)
    m = smooth(-0.003, 0.005, d)
    tone = pick_tone(('#3b3d40', '#424447', '#35383a', '#474546', '#3d4040'), u) * (1 + 0.08 * s.noise(0.05, octaves=3, stretch=(1, 0.3)))[..., None]
    s.lay(m, tone, rough=0.62)
    s.hgt = m * (0.007 - 0.030 * ry + 0.004 * (tilt - 0.5) * (rx - 0.15) / 0.15)
    s.lay(smooth(0.7, 1.7, s.noise(0.3, octaves=4)) * smooth(0.05, 0.0, ry) * 0.8, '#3a4028', rough=0.95, lift=0.003)
    s.grime(amount=0.3, size=0.7, streaks=0.3)
    return s.settle('#121314', 0.5, 0.02)


def glazed_tiles(seed, w=1.8, h=0.45, ppm=128):
    """Glazed tiles under the shop window: bottle green with a cream line, some lost."""
    s = Sheet(w, h, ppm, '#3a362f', rough=0.9, seed=seed)
    cx, cy = np.floor(s.X / 0.15), np.floor(s.Y / 0.15)
    rx, ry = s.X - cx * 0.15, s.Y - cy * 0.15
    d = np.minimum(np.minimum(rx, 0.15 - rx), np.minimum(ry, 0.15 - ry)) - 0.0025
    r = rng(seed)
    at = (cy.astype(int) % 3, cx.astype(int) % 12)
    u, lost = r.random((3, 12)).astype(F)[at], r.random((3, 12)).astype(F)[at]
    m = smooth(-0.002, 0.006, d) * (lost > 0.1)
    tone = np.where((cy == 2)[..., None], srgb('#8d8468'), srgb('#24382f')) * (0.8 + 0.4 * u + 0.08 * s.noise(0.08, octaves=2))[..., None]
    s.lay(m, tone, rough=0.34, height=0.006)
    for k in range(5):
        for path in s.crack(r.uniform(0, w), r.uniform(0, h), r.uniform(0, 6.3), r.uniform(0.15, 0.4), seed + k, step=0.03):
            s.lay(s.edge(s.path(path) - 0.002) * m * 0.8, '#14130f', rough=0.9, lift=-0.002)
    s.grime(amount=0.5, size=0.3)
    return s.settle('#171511', 0.5, 0.012)


def planks(seed, w=2.4, h=1.0, ppm=128, tones=('#5b4530', '#4b3826', '#66523c', '#524434', '#6b5a46')):
    """Rough boards side by side, grain along X."""
    s = Sheet(w, h, ppm, '#17120d', rough=0.93, seed=seed)
    n = 5
    each = h / n
    r = rng(seed)
    row = np.minimum(np.floor(s.Y / each), n - 1).astype(int)
    ry = s.Y - row * each
    off = r.uniform(-0.006, 0.006, n)[row]
    d = np.minimum(ry - 0.006 - off, each - 0.006 - ry + off)
    m = smooth(-0.002, 0.006, d + 0.002 * s.noise(0.05, stretch=(0.2, 1)))
    line = s.noise(0.02, octaves=3, stretch=(0.04, 1)) + 0.35 * np.sin((ry * 170 + 4 * s.noise(0.9, stretch=(0.25, 1))) * (0.6 + 0.5 * r.random(n)[row]))
    tone = pick_tone(tones, r.random(n).astype(F)[row]) * (1 + 0.13 * line)[..., None]
    s.lay(m, tone, rough=0.88, height=0.012)
    s.hgt += m * (0.0012 * line)
    for k in range(9):
        x, i = r.uniform(0, w), r.integers(n)
        s.lay(s.edge(np.hypot((s.X - x) * 0.6, s.Y - (i + r.uniform(0.3, 0.7)) * each) - r.uniform(0.006, 0.014), 0.008) * 0.85, '#21160d')
    s.grime(amount=0.4, size=0.6, streaks=0.2)
    return s.settle('#120e0a', 0.5, 0.012)


# ---------- windows and doors ----------
def _nails(s, xs, ys):
    for x in xs:
        for y in ys:
            s.lay(s.edge(s.disc(x, y, 0.007)), '#2b2522', rough=0.6, metal=0.4, lift=0.003)
            s.lay(s.edge(s.box(x - 0.004, y - 0.07, x + 0.004, y), 0.01) * 0.5, '#2e1c12')


def _boards_over(s, seed, rows, tones=('#5f4a33', '#4f3c29', '#6c5a44')):
    """Boards nailed across an opening, each cut and tilted its own way."""
    r = rng(seed)
    for k, (y, tall) in enumerate(rows):
        tilt, x0, x1 = r.uniform(-0.045, 0.045), r.uniform(-0.02, 0.05), s.w - r.uniform(-0.02, 0.05)
        yy = s.Y - y - tilt * (s.X - s.w / 2)
        d = np.maximum(np.maximum(x0 - s.X, s.X - x1), np.abs(yy) - tall / 2) + 0.003 * s.noise(0.05, seed + k)
        grain = s.noise(0.016, seed + 20 + k, octaves=3, stretch=(0.04, 1))
        s.lay(s.edge(d - 0.02, 0.03) * 0.55, '#060606')
        m = s.edge(d)
        s.lay(m, srgb(tones[k % len(tones)]) * (1 + 0.15 * grain)[..., None], rough=0.9, metal=0, height=0.03 + 0.006 * k, glow=0)
        s.hgt += m * grain * 0.0012
        for x in (x0 + 0.05, x1 - 0.05):
            _nails(s, [x], [y + tilt * (x - s.w / 2) + 0.02, y + tilt * (x - s.w / 2) - 0.025])


def sash(seed, kind, w=1.05, h=1.85, ppm=140, frame='#8d897d', bars=1):
    """A sliding sash window: 'dark', 'net' (net curtain), 'lit' (drawn curtains, someone home), 'broken' or 'boarded'."""
    s = Sheet(w, h, ppm, '#0b0d0f', rough=0.24, seed=seed)
    r = rng(seed)
    lit = kind == 'lit'
    if lit:
        frame = '#2a241d'
    st, mid = 0.055, h * 0.5
    top = s.edge(s.box(0.09, mid + 0.015, w - 0.09, h - 0.10))
    low = s.edge(s.box(0.09, 0.12, w - 0.09, mid - 0.03))
    glass = np.maximum(top, low)
    fold = s.noise(0.075, octaves=2, stretch=(1, 0.05)) + 0.4 * s.noise(0.2, stretch=(1, 0.1))
    s.shade(1 + 0.25 * smooth(0, h, s.Y))
    if kind == 'net':
        s.lay(glass * smooth(0.10, 0.16, s.Y), srgb('#4c4c47') * (0.8 + 0.16 * fold)[..., None], rough=0.4)
    elif kind == 'lit':
        gap = np.abs(s.X - w * 0.52 - 0.02 * np.sin(s.Y * 5) - 0.03 * (1 - s.Y / h))
        cloth = srgb('#a8692c') * (0.72 + 0.17 * fold + 0.35 * smooth(h * 0.15, h * 0.8, s.Y))[..., None]
        s.lay(glass, cloth, rough=0.5, glow=0.7)
        s.lay(glass * smooth(0.05, 0.02, gap), '#f0c27a', glow=1.0)
    elif kind == 'dark':
        s.lay(glass * smooth(0.02, 0.18, np.abs(s.X - w / 2)) * 0.5, srgb('#2b2d2c') * (0.8 + 0.2 * fold)[..., None])
    if kind == 'broken':  # a hole with teeth, black behind, cracks running to the frame
        hx, hy = w * 0.56, h * 0.33
        a = np.arctan2(s.Y - hy, s.X - hx)
        teeth = 0.17 + 0.07 * np.sin(a * 5 + 1) + 0.06 * np.sin(a * 11 + seed) + 0.03 * np.sin(a * 23)
        hole = s.edge(np.hypot(s.X - hx, s.Y - hy) - teeth) * low
        s.lay(low, '#23282a', rough=0.22)
        for k in range(9):
            t = k * 0.7 + r.uniform(-0.2, 0.2)
            s.lay(s.edge(s.seg(hx, hy, hx + math.cos(t) * 0.8, hy + math.sin(t) * 0.8) - 0.0025) * low * 0.6, '#8a9290', lift=0.001)
        s.lay(hole, '#040505', rough=0.95, height=-0.05)
    # dirt drawn into the corners of each pane
    inner = np.maximum(s.box(0.09, mid + 0.015, w - 0.09, h - 0.10), -9)
    inner = np.where(s.Y < mid, s.box(0.09, 0.12, w - 0.09, mid - 0.03), inner)
    s.lay(glass * smooth(-0.13, -0.01, inner + 0.03 * s.noise(0.08, octaves=2)) * 0.5, '#2c2a24' if not lit else '#4a2f16', rough=0.7)
    s.hgt = mix(s.hgt, -0.040, low * (kind != 'broken')) if kind != 'broken' else s.hgt - 0.04 * low
    s.hgt = mix(s.hgt, -0.018, top)
    # the joinery: box frame, stiles, meeting rail, glazing bars
    hold, _ = flake(s, seed + 9, 0.95, fine=0.03, big=0.25)
    grain = s.noise(0.012, octaves=2, stretch=(1, 0.05))
    wood = mix(srgb('#5b5346') * (1 + 0.15 * grain)[..., None], srgb(frame) * (1 + 0.04 * grain)[..., None], hold[..., None])
    joinery = 1 - glass
    s.lay(joinery, wood, rough=0.72, glow=0)
    s.hgt = np.where(joinery > 0.5, np.where(s.Y > mid - 0.03, 0.0, -0.022), s.hgt)
    box_ = s.edge(-s.box(st - 0.012, 0.07, w - st + 0.012, h - 0.055))
    s.lay(box_, height=0.022)
    for k in range(bars):
        x = 0.09 + (w - 0.18) * (k + 1) / (bars + 1)
        b = s.edge(np.abs(s.X - x) - 0.011) * (s.Y > 0.1) * (s.Y < h - 0.08)
        s.lay(b, wood, rough=0.72, lift=0.014, glow=0)
    if not lit:
        s.grime(amount=0.34, size=0.4)
    if kind == 'boarded':
        _boards_over(s, seed, [(0.28, 0.21), (0.66, 0.23), (1.07, 0.2), (1.5, 0.24)])
    return s.settle('#14120f', 0.35, 0.02) if not lit else s


def shop_window(seed, w=2.2, h=2.0, ppm=128):
    """Plate glass: whitewashed from inside, a notice, tape, and a hole someone climbed through."""
    s = Sheet(w, h, ppm, '#0c0e10', rough=0.24, seed=seed)
    r = rng(seed)
    s.lay(s.edge(s.box(0.1, 0.35, w - 0.1, 0.39)) * 0.5 + s.edge(s.box(0.1, 0.95, w - 0.1, 0.99)) * 0.4, '#24221e')  # shelves, just made out
    for k in range(15):
        x, y, a, b = r.uniform(0.2, w - 0.2), r.choice([0.39, 0.99]), r.uniform(0.03, 0.09), r.uniform(0.08, 0.3)
        s.lay(s.edge(s.box(x - a, y, x + a, y + b, 0.01), 0.02) * 0.5, r.choice(['#2a2824', '#1f2524', '#302420']))
    swirl = np.zeros_like(s.hgt)
    for k in range(34):  # whitewash, put on with a cloth in circles
        x, y, q = r.uniform(0.05, w * 0.62), r.uniform(1.0, h), r.uniform(0.10, 0.24)
        ring = np.abs(np.hypot(s.X - x, s.Y - y) - q) - 0.045
        swirl = np.maximum(swirl, s.edge(ring, 0.03) * r.uniform(0.35, 0.75))
    swirl *= 0.75 + 0.35 * s.noise(0.02, octaves=2, stretch=(1, 0.3))
    s.lay(clamp(swirl) * 0.7, '#77766d', rough=0.8)
    note = s.edge(s.box(w * 0.60, 1.05, w * 0.60 + 0.42, 1.64))
    s.lay(note, '#9b9684', rough=0.9, lift=0.001)
    ink = np.minimum(write(s, 'CLOSED', w * 0.60 + 0.21, 1.47, 0.09, anchor='centre'), write(s, 'STAY IN', w * 0.60 + 0.21, 1.33, 0.075, anchor='centre'))
    for k in range(5):
        ink = np.minimum(ink, s.box(w * 0.60 + 0.05, 1.12 + k * 0.035, w * 0.60 + 0.37 - 0.05 * (k == 0), 1.125 + k * 0.035))
    s.lay(s.edge(ink) * 0.85, '#2a2523')
    for a, b in (((0.1, 0.15), (w - 0.2, h - 0.1)), ((0.1, h - 0.2), (w * 0.9, 0.2))):
        s.lay(s.edge(s.seg(*a, *b) - 0.024) * 0.75, '#6f6349', rough=0.7, lift=0.001)
    hx, hy = w * 0.74, 0.52
    a = np.arctan2(s.Y - hy, s.X - hx)
    teeth = 0.36 + 0.08 * np.sin(a * 4 + 2) + 0.07 * np.sin(a * 9) + 0.05 * np.sin(a * 17 + 1)
    for k in range(13):
        t = k * 0.483 + r.uniform(-0.12, 0.12)
        s.lay(s.edge(s.seg(hx, hy, hx + math.cos(t) * 1.5, hy + math.sin(t) * 1.2) - 0.003) * 0.5, '#7f8886', lift=0.0012)
    s.lay(s.edge(np.hypot(s.X - hx, s.Y - hy) - teeth), '#030404', rough=0.95, height=-0.05)
    rim = -s.box(0, 0, w, h)
    s.lay(smooth(0.22, 0.0, rim + 0.04 * s.noise(0.1, octaves=2)) * 0.5, '#26241f', rough=0.8)
    return s


def shutter(seed, w=2.5, h=2.6, ppm=120, words=('NOTHING', 'LEFT')):
    """A roller shutter: dented slats, rust from the foot, and a message sprayed on it."""
    s = Sheet(w, h, ppm, '#6d7071', rough=0.55, metal=0.4, seed=seed)
    dent = 0
    r = rng(seed)
    for k in range(7):
        x, y, q = r.uniform(0.2, w - 0.2), r.uniform(0.2, 1.5), r.uniform(0.1, 0.3)
        dent = dent - r.uniform(0.006, 0.02) * np.exp(-((s.X - x) ** 2 + ((s.Y - y) * 1.3) ** 2) / (q * q))
    slat = 0.077
    p = (s.Y + dent * 0.6) / slat
    p = p - np.floor(p)
    s.hgt = 0.0085 * np.sqrt(clamp(np.sin(p * math.pi))) + dent
    s.shade(1 + 0.05 * s.noise(0.4, octaves=4) + 0.05 * np.where(np.floor(s.Y / slat) % 5 == 0, 1, 0))
    groove = smooth(0.12, 0.0, np.minimum(p, 1 - p))
    if words:
        d = np.minimum(write(s, words[0], 0.16, 1.42, 0.62, weight=0.12, wobble=0.045, round_ends=True, seed=seed, stretch=0.8, track=0.12, slant=0.05),
                       write(s, words[1], 0.42, 0.62, 0.62, weight=0.12, wobble=0.05, round_ends=True, seed=seed + 1, stretch=0.85, track=0.14, slant=-0.03))
        d = d + 0.004 * s.noise(0.02)
        spray = np.maximum(s.edge(d, 0.012), 0.55 * smooth(0.05, 0.0, d) * (s.noise(0.012) > 0.2))
        drip = s.run_down(s.edge(d) * (s.noise(0.05, stretch=(1, 0.05)) > 1.15), 0.16, stray=0.8)
        s.lay(np.maximum(spray, drip * 0.9) * (1 - 0.5 * groove), '#a39c8c', rough=0.75, metal=0.05)
    tag = s.path([(1.55 + 0.32 * math.sin(t * 0.9) + t * 0.05, 0.38 + 0.16 * math.sin(t * 2.3 + 1)) for t in np.linspace(0, 7, 40)])
    s.lay(s.edge(tag - 0.016, 0.01) * 0.8, '#2b2226', rough=0.7, metal=0.05)
    foot = smooth(0.75, 0.0, s.Y + 0.16 * s.noise(0.2, octaves=3))
    rust = clamp(foot * 0.9 + smooth(1.3, 1.9, s.noise(0.1, octaves=4)) * 0.8)
    s.lay(rust * 0.85, srgb('#5a3521') * (1 + 0.25 * s.noise(0.02, octaves=2))[..., None], rough=0.92, metal=0.1)
    s.lay(groove * 0.6, '#1b1816', rough=0.9)
    s.grime(amount=0.4, size=0.7, streaks=0.8)
    s.occ *= 1 - 0.4 * groove
    return s


def door(seed, w=0.9, h=2.65, ppm=128, colour='#43251f'):
    """The flat's front door: six panels under flaking paint, letterbox, a number, and a dirty light above."""
    s = Sheet(w, h, ppm, colour, rough=0.6, seed=seed)
    leaf = s.edge(s.box(0.045, 0.0, w - 0.045, 2.08))
    s.hgt = np.where(leaf > 0.5, -0.02, 0.02)
    for x0, x1 in ((0.13, 0.415), (0.485, 0.77)):
        for y0, y1 in ((0.2, 0.72), (0.98, 1.42), (1.52, 1.95)):
            d = s.box(x0, y0, x1, y1)
            s.hgt = np.where(d < 0, -0.036 + 0.012 * smooth(-0.03, -0.07, d), s.hgt)
            s.lay(s.edge(np.abs(d) - 0.005) * 0.6, '#150f0d')
    hold, rim = flake(s, seed + 3, 1.05, fine=0.035, big=0.35)
    kick = smooth(0.35, 0.0, s.Y + 0.1 * s.noise(0.08, octaves=3))
    hold = hold * (1 - 0.75 * kick)
    grain = s.noise(0.014, octaves=3, stretch=(1, 0.04))
    s.lay(1 - hold, srgb('#5d5140') * (1 + 0.18 * grain)[..., None], rough=0.92, lift=-0.001)
    s.lay(rim * (1 - hold) * 0.4, '#221814')
    s.lay(s.edge(s.box(0.33, 0.83, 0.57, 0.885, 0.006)), '#6a5a3c', rough=0.45, metal=0.7, height=-0.012)
    s.lay(s.edge(s.box(0.35, 0.845, 0.55, 0.87)), '#0a0908', height=-0.02)
    s.lay(s.edge(s.disc(0.79, 1.05, 0.028)), '#6a5a3c', rough=0.4, metal=0.7, height=0.02)
    s.lay(s.edge(write(s, '27A', w / 2, 1.985, 0.075, anchor='centre')), '#8a7c58', rough=0.5, metal=0.5, lift=0.004)
    light = s.edge(s.box(0.075, 2.17, w - 0.075, h - 0.06))
    s.lay(light, srgb('#101314') * (1 + 0.3 * s.noise(0.2))[..., None], rough=0.25, height=-0.03)
    s.lay(light * s.edge(np.abs(s.X - w / 2) - 0.012), '#5d5548', rough=0.8, height=-0.01)
    s.lay(s.edge(s.box(0.045, 2.08, w - 0.045, 2.13)), srgb(colour) * 0.9, height=0.015)
    s.grime(amount=0.45, size=0.5)
    return s.settle('#130e0c', 0.5, 0.02)


# ---------- signs ----------
def fascia(seed, big, small, ground='#2f463a', ink='#c9bc96', w=5.6, h=0.66, ppm=122, size=0.40, missing=(), slab=0.05):
    """A shop's name board: sign-written, sun-faded, flaking."""
    s = Sheet(w, h, ppm, ground, rough=0.6, seed=seed)
    s.hgt = np.where(s.box(0.07, 0.06, w - 0.07, h - 0.06) < 0, 0.0, 0.014)
    s.lay(s.edge(np.abs(s.box(0.12, 0.105, w - 0.12, h - 0.105)) - 0.006) * 0.8, ink)
    x = 0.42 if small else w / 2
    d = write(s, big, x, (h - size) / 2, size, weight=0.16, slab=slab, anchor='left' if small else 'centre', missing=missing, track=0.12, stretch=1.08)
    shadow = write(s, big, x + 0.022, (h - size) / 2 - 0.022, size, weight=0.16, slab=slab, anchor='left' if small else 'centre', missing=missing, track=0.12, stretch=1.08)
    s.lay(s.edge(shadow), srgb(ground) * 0.45)
    s.lay(s.edge(d), ink, rough=0.62, lift=0.0008)
    if missing:  # where a letter came away, a cleaner ghost and its fixings are left
        full = write(s, big, x, (h - size) / 2, size, weight=0.16, slab=slab, anchor='left' if small else 'centre', track=0.12, stretch=1.08)
        s.lay(s.edge(full) * (1 - s.edge(d)) * 0.4, srgb(ground) * 1.7)
    for k, line in enumerate(small):
        s.lay(s.edge(write(s, line, w - 0.34, h * 0.5 + 0.035 - k * 0.185, 0.125, weight=0.18, anchor='right', track=0.16)), ink)
    hold, rim = flake(s, seed + 7, 1.15, fine=0.05, big=0.5)
    grain = s.noise(0.02, octaves=3, stretch=(0.04, 1))
    s.lay(1 - hold, srgb('#5f5546') * (1 + 0.16 * grain)[..., None], rough=0.93, lift=-0.0014)
    s.lay(rim * (1 - hold) * 0.45, '#1d1a16')
    s.grime(amount=0.4, size=0.8, streaks=0.7)
    s.lay(s.run_down(smooth(h - 0.03, h, s.Y) * (s.noise(0.09, stretch=(1, 0.02)) > 0.5), 0.35) * 0.45, '#14130f', rough=0.8)
    return s.settle('#14130f', 0.4, 0.02)


def pub_sign(seed, w=1.1, h=1.35, ppm=128):
    """The hanging sign: a dartboard's rings, one dart left in it, the name above and below. Plain rings, no numbers."""
    s = Sheet(w, h, ppm, '#3a1f1c', rough=0.6, seed=seed)
    cx, cy, r = w / 2, 0.64, 0.375
    s.lay(s.edge(np.abs(s.box(0.045, 0.045, w - 0.045, h - 0.045)) - 0.010), '#b39a5a')
    d, a = np.hypot(s.X - cx, s.Y - cy), np.arctan2(s.Y - cy, s.X - cx)
    odd = np.floor((a / (2 * math.pi) + 1) * 20 + 0.5) % 2 > 0.5
    s.lay(s.edge(d - r - 0.045), '#17140f')
    s.lay(s.edge(d - r), np.where(odd[..., None], srgb('#b9ab86'), srgb('#211e19')))
    for k in (1.0, 0.62):
        s.lay(s.edge(np.abs(d - r * k + 0.014) - 0.014), np.where(odd[..., None], srgb('#3f5a44'), srgb('#7c2f27')))
    s.lay(s.edge(d - 0.052), '#3f5a44')
    s.lay(s.edge(d - 0.024), '#7c2f27')
    s.lay(s.edge(s.seg(cx + 0.01, cy + 0.01, cx + 0.20, cy + 0.17) - 0.011), '#c9bc96', height=0.004)
    s.lay(s.edge(s.seg(cx + 0.18, cy + 0.153, cx + 0.27, cy + 0.23) - 0.030), '#8c5a2e', height=0.004)
    s.lay(s.edge(write(s, 'THE OCHE', w / 2, h - 0.225, 0.125, weight=0.18, track=0.12, anchor='centre')), '#c9bc96')
    s.lay(s.edge(write(s, 'ARMS', w / 2, 0.085, 0.115, weight=0.18, track=0.16, anchor='centre')), '#c9bc96')
    hold, rim = flake(s, seed + 7, 1.2, fine=0.04, big=0.35)
    s.lay(1 - hold, srgb('#5f5546') * (1 + 0.16 * s.noise(0.02, octaves=3, stretch=(0.04, 1)))[..., None], rough=0.93, lift=-0.0014)
    s.lay(rim * (1 - hold) * 0.45, '#1d1a16')
    s.grime(amount=0.42, size=0.5, streaks=0.8)
    return s.settle('#14130f', 0.4, 0.02)


def posters(seed, w=0.9, h=0.62, ppm=128):
    """Two bills pasted up side by side: a missing person (no face) and a curfew notice. Torn and rained on."""
    s = Sheet(w, h, ppm, '#8f8a78', rough=0.92, seed=seed)
    s.lay(s.edge(s.box(w / 2 + 0.01, 0, w, h)), '#7b6f45')
    s.lay(s.edge(np.minimum(write(s, 'MISSING', 0.215, 0.515, 0.062, anchor='centre'), s.box(0.09, 0.22, 0.34, 0.49))), '#2c2725')
    s.lay(s.edge(np.minimum(s.disc(0.215, 0.385, 0.052), s.box(0.13, 0.22, 0.30, 0.305, 0.04))), '#6e6a5e')
    d = np.minimum(write(s, 'CURFEW', 0.68, 0.485, 0.075, anchor='centre'), write(s, 'STAY INSIDE', 0.68, 0.40, 0.042, anchor='centre'))
    for k in range(6):
        d = np.minimum(d, s.box(0.52, 0.10 + k * 0.045, 0.84 - 0.08 * (k == 0), 0.115 + k * 0.045))
        if k < 3:
            d = np.minimum(d, s.box(0.07, 0.06 + k * 0.045, 0.36 - 0.06 * (k == 0), 0.074 + k * 0.045))
    s.lay(s.edge(d) * 0.9, '#292320')
    s.lay(s.edge(s.box(w / 2 - 0.012, 0, w / 2 + 0.012, h)), '#37332c')
    tear, rim = flake(s, seed + 2, 1.35, fine=0.06, big=0.25)
    s.lay(1 - tear, '#4b473d', lift=-0.001)
    s.grime(amount=0.45, size=0.3, streaks=0.8)
    return s


# ---------- the street lamp ----------
def lamp_foot(seed, w=0.56, h=2.6, ppm=150):
    """The lowest 2.6 m of the column, unrolled: base compartment with its door ajar, bills, stickers, rust and dog-height dirt."""
    s = Sheet(w, h, ppm, '#5f6662', rough=0.58, metal=0.4, seed=seed)
    s.shade(1 + 0.06 * s.noise(0.25, octaves=4))
    r = rng(seed)
    d = s.box(0.19, 0.42, 0.37, 1.08, 0.02)
    s.lay(s.edge(np.abs(d) - 0.005), '#0e0f0f', height=-0.006)
    s.lay(s.edge(s.disc(0.28, 0.98, 0.012)), '#111111', height=-0.004)
    chip = smooth(1.0, 1.3, s.noise(0.05, octaves=4) + 0.5 * smooth(0.8, 0.0, s.Y))
    s.lay(s.run_down(chip, 0.12) * 0.6, '#5a3823', rough=0.88, metal=0.1)
    s.lay(chip, '#472a1b', rough=0.95, metal=0.1, lift=-0.001)
    for x, y, a, b, c in ((0.02, 1.35, 0.24, 0.34, '#8e8973'), (0.13, 1.62, 0.22, 0.30, '#7c7650'), (0.36, 1.48, 0.17, 0.24, '#7f7a70'), (0.31, 1.86, 0.14, 0.10, '#6d3a30')):
        t = r.uniform(-0.08, 0.08)
        X, Y = s.X - x - t * (s.Y - y), s.Y - y + t * (s.X - x)
        q = np.maximum(np.abs(X - a / 2) - a / 2, np.abs(Y - b / 2) - b / 2) + 0.008 * s.noise(0.04, octaves=2)
        m = s.edge(q)
        s.lay(m, srgb(c) * (1 + 0.1 * s.noise(0.05, octaves=2))[..., None], rough=0.9, metal=0, lift=0.0012)
        bars = (np.abs(((Y / 0.028) % 1) - 0.5) < 0.2) & (X > 0.02) & (X < a - 0.03) & (Y > 0.03) & (Y < b * 0.62)
        head = (Y > b * 0.72) & (Y < b * 0.88) & (X > 0.03) & (X < a - 0.03)
        s.lay(m * (bars | head) * 0.7, '#302a26')
    for y in (1.28, 2.18):
        s.lay(s.edge(np.abs(s.Y - y - 0.004 * np.sin(s.X * 40)) - 0.004), '#1a1a1a', rough=0.7, metal=0, lift=0.003)
    foot = smooth(0.5, 0.0, s.Y + 0.1 * s.noise(0.1, octaves=3))
    s.lay(foot * 0.75, srgb('#3a2719') * (1 + 0.2 * s.noise(0.02))[..., None], rough=0.95, metal=0.1)
    s.grime(amount=0.4, size=0.5, streaks=0.8)
    return s.settle('#161412', 0.4, 0.015)


def lamp_bowl(seed, w=0.64, h=0.32, ppm=128):
    """The lantern's ribbed plastic bowl, years of flies in the bottom; it glows, so it is painted as if lit from inside."""
    s = Sheet(w, h, ppm, '#ffd9a0', rough=0.45, seed=seed)
    rib = 0.5 + 0.5 * np.sin(s.X / 0.032 * 2 * math.pi)
    tube = np.exp(-((s.Y - h * 0.5) / 0.055) ** 2)
    s.col = mix(srgb('#c47a2c') * np.ones_like(s.col), srgb('#fff0cf') * np.ones_like(s.col), (0.25 + 0.75 * tube)[..., None])
    s.shade(0.84 + 0.16 * rib)
    s.lay(smooth(0.9, 1.6, s.noise(0.04, octaves=3)) * 0.6, '#5b3a18')
    s.lay(smooth(0.03, 0.0, np.minimum(s.X, w - s.X)) * 0.8, '#3a2a18')
    s.hgt = 0.003 * rib
    return s


def render(seed, w=2.7, h=2.7, ppm=100):
    """Pebbledash and painted render: pale, so a house can tint it, with cracks and damp showing through."""
    s = Sheet(w, h, ppm, '#c4c0b4', rough=0.93, seed=seed)
    s.shade(1 + 0.05 * s.noise(0.025, octaves=2) + 0.05 * s.noise(0.7, octaves=4))
    s.hgt = 0.0016 * s.noise(0.025, octaves=2)
    r = rng(seed)
    for k in range(4):
        for j, path in enumerate(s.crack(r.uniform(0.3, w - 0.3), r.uniform(0.3, h - 0.3), r.uniform(0, 6.3), r.uniform(0.6, 1.4), seed + k)):
            s.lay(s.edge(s.path(path) - 0.004, 0.006) * 0.7, '#4a463e', rough=0.95, lift=-0.002)
    s.lay(smooth(0.9, 1.9, s.noise(0.6, octaves=4)) * 0.45, '#6f6a5c')
    s.lay(smooth(1.5, 1.7, s.noise(0.45, octaves=4)) * 0.8, '#7d5a48', rough=0.95, lift=-0.004)      # fallen off, down to the brick
    return s


def flat(colour, rough=0.95, metal=0.0, seed=1, w=0.25, h=0.25):
    s = Sheet(w, h, 128, colour, rough=rough, metal=metal, seed=seed)
    s.shade(1 + 0.10 * s.noise(0.08, octaves=3))
    return s


# ---------- the street's one picture ----------
def street_atlas(size=2048):
    a = Atlas('street', size, size)
    a.add('brick', brick(11), 'xy')
    a.add('advert', brick(13, modules=14, courses=36, ppm=110, advert=wall_advert))
    a.add('stone', stone(21), 'x')
    a.add('paintwood', paintwood(22), 'x')
    a.add('metal', metal(23), 'x')
    a.add('slate', slate(24), 'xy')
    a.add('tiles', glazed_tiles(25), 'x')
    a.add('planks', planks(26), 'x')
    for k, kind in enumerate(('dark', 'net', 'lit', 'broken', 'boarded')):
        a.add('sash_' + kind, sash(31 + k, kind))
    a.add('shop_window', shop_window(41))
    a.add('shutter', shutter(42))
    a.add('door', door(43))
    a.add('fascia_mossop', fascia(51, "MOSSOP'S", ('HARDWARE', 'KEYS CUT'), missing=(4,)))
    a.add('posters', posters(52))
    a.add('advert_oche', brick(14, modules=14, courses=36, ppm=110, advert=wall_advert_oche))
    a.add('fascia_oche', fascia(53, 'THE OCHE ARMS', (), ground='#4a211d', ink='#b39a5a', size=0.36, missing=(9,)))
    a.add('sign_oche', pub_sign(54))
    a.add('lamp_foot', lamp_foot(61))
    a.add('lamp_bowl', lamp_bowl(62))
    a.add('render', render(81), 'xy')
    a.add('fascia_butcher', fascia(55, 'BRIGG & SON', ('FAMILY', 'BUTCHERS'), ground='#571f1c', ink='#c9bfa4'))
    a.add('fascia_wash', fascia(56, 'SUDS', ('COIN LAUNDRY', 'OPEN LATE'), ground='#2c4a5c', ink='#b9c4c2', missing=(1,), slab=0.0))
    a.add('fascia_chip', fascia(57, 'THE HOT PLAICE', (), ground='#b09a4e', ink='#27323a', size=0.36, slab=0.0))
    vehicles.tiles(a)
    a.add('dark', flat('#070808', seed=71))
    a.add('pot', flat('#6e4333', 0.9, seed=72))
    return a


if __name__ == '__main__':
    import sys
    import time
    t = time.time()
    atlas = street_atlas().pack()
    atlas.save(sys.argv[1])
    print(f'street atlas: {len(atlas.sheets)} tiles, {atlas.used} of {atlas.H} rows used, {time.time() - t:.0f} s')
