# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only
"""The four skies over the Zombie Siege street, worked out from numbers alone: no photograph, no other person's picture.

  .venv/bin/python tools/arcade_models/stage_sky.py --out web/arcade/models/stage [--only midnight] [--small]

Each is a panorama round the end of the street, WIDE degrees across and from LOW to HIGH degrees up, saved as WebP with
its light divided by `scale` (web/arcade/siege-street.js multiplies it back). The open sky is a painted gradient with
the sun's or moon's glow in it. The clouds are solid: a noise field walked through ray by ray, with the light walked
through it again from every step. Needs numpy and OpenCV (both in the app's own .venv).
"""
import argparse
import math
import time

import numpy as np

F = np.float32
WIDE, LOW, HIGH = 96.0, -1.0, 36.5                    # degrees; siege-street.js knows these numbers too
SIZE = (1152, 450)

# Colours are screen colours with a brightness after them. low, mid, top: the open sky at the horizon, a hand's breadth
# up, and overhead. glow: round the sun. beam: a cloud face in full sun. up, down: shaded cloud from above and beneath.
# sun: (degrees right of the street's end, degrees up); disc: its radius in degrees, colour, brightness. cover: share of the sky with cloud in it; base, top: km;
# big: km across one repeat of the cloud shapes; thick: how solid; clear: how many km before far clouds melt into the air.
SKIES = {
    'morning': dict(sun=(6.5, 8.0), scale=2.4, disc=(0.42, 0xFFE9C4, 2.4), low=(0xF4CD98, 0.98), mid=(0xBCC6CC, 0.70), top=(0x6F96BA, 0.52), glow=(0xFFC27A, 1.7),
                    beam=(0xFFDCAE, 1.35), up=(0xAEBFD0, 0.52), down=(0xB9A48F, 0.40), silver=1.3,
                    cover=0.40, base=1.5, top_km=2.5, big=8.5, thick=9, clear=15, seed=3, wisps=0.8),
    'midday': dict(sun=(70, 50.0), scale=1.8, low=(0xD5E0E6, 0.95), mid=(0x93B9DB, 0.78), top=(0x3C78B8, 0.58), glow=(0xFFF6E0, 0.25),
                   beam=(0xFFFAF0, 1.45), up=(0xB9CDE4, 0.50), down=(0xA3AEB8, 0.40), silver=0.4,
                   cover=0.36, base=1.2, top_km=3.1, big=9.0, thick=15, clear=20, seed=12, wisps=0.35),
    'evening': dict(sun=(-5.5, 5.6), scale=2.4, disc=(0.50, 0xFFD9A0, 2.4), low=(0xFFA65A, 1.25), mid=(0xA88496, 0.56), top=(0x2F4472, 0.40), glow=(0xFF9A48, 2.2),
                    beam=(0xF7A06C, 1.20), up=(0x5B6796, 0.34), down=(0x7C6070, 0.26), silver=1.6,
                    cover=0.46, base=1.9, top_km=2.8, big=8.0, thick=10, clear=16, seed=21, wisps=1.0),
    'midnight': dict(sun=(-6.5, 9.5), scale=0.9, disc=(0.60, 0xE8F0FF, 1.0), low=(0x33475F, 0.62), mid=(0x1B2A44, 0.60), top=(0x0A1224, 0.60), glow=(0x9FBCE4, 0.16),
                     beam=(0xB4CBEA, 0.30), up=(0x24344F, 0.42), down=(0x20242E, 0.42), silver=3.0,
                     cover=0.50, base=1.3, top_km=2.5, big=8.0, thick=11, clear=14, seed=60, wisps=0.7, night=True),
}


def smooth(lo, hi, x):
    t = np.clip((x - lo) / (hi - lo), 0, 1)
    return t * t * (3 - 2 * t)


def unit(v):
    v = np.asarray(v, F)
    return v / np.linalg.norm(v)


def light(c):
    """(0xRRGGBB on screen, brightness) as light"""
    v = np.array([c[0] >> 16, c[0] >> 8 & 255, c[0] & 255], F) / 255
    return np.where(v <= 0.04045, v / 12.92, ((v + 0.055) / 1.055) ** 2.4).astype(F) * c[1]


def toward(across, up):
    """x right, y up, z away down the street."""
    a, e = math.radians(across), math.radians(up)
    return unit((math.sin(a) * math.cos(e), math.sin(e), math.cos(a) * math.cos(e)))


# ---------- the noise the clouds are cut from ----------
def billows(n, cells, r):
    """1 in the middle of a cell, 0 where cells meet: heaped rounds, the way cumulus grows. Wraps on every side."""
    p = r.random((cells, cells, cells, 3)).astype(F)
    g = (np.arange(n, dtype=F) + 0.5) / n * cells
    i = np.floor(g).astype(int)
    best = np.full((n, n, n), 9, F)
    for dx in (-1, 0, 1):
        for dy in (-1, 0, 1):
            for dz in (-1, 0, 1):
                ix, iy, iz = i + dx, i + dy, i + dz
                q = p[np.ix_(ix % cells, iy % cells, iz % cells)]
                d = (ix[:, None, None] + q[..., 0] - g[:, None, None]) ** 2 + (iy[None, :, None] + q[..., 1] - g[None, :, None]) ** 2 + (iz[None, None, :] + q[..., 2] - g[None, None, :]) ** 2
                np.minimum(best, d, out=best)
    return 1 - np.clip(np.sqrt(best), 0, 1)


def drift(n, first, octaves, r):
    """Plain cloudy noise, 0..1, wrapping."""
    f = np.fft.fftfreq(n, 1 / n)
    k = np.sqrt(f[:, None, None] ** 2 + f[None, :, None] ** 2 + np.fft.rfftfreq(n, 1 / n)[None, None, :] ** 2)
    amp = np.where((k >= first * 0.6) & (k <= first * 2 ** octaves), (k + 0.5) ** -2.4, 0)
    a = np.fft.irfftn(np.fft.rfftn(r.standard_normal((n, n, n))) * amp, s=(n, n, n), axes=(0, 1, 2)).astype(F)
    a = (a - a.mean()) / a.std()
    return np.clip(0.5 + a * 0.2, 0, 1)


class Clouds:
    def __init__(self, k):
        r = np.random.default_rng(k['seed'])
        n = 96
        body = 0.62 * billows(n, 7, r) + 0.26 * billows(n, 14, r) + 0.12 * billows(n, 24, r)
        soft = drift(n, 2, 4, r)
        shape = np.clip((soft - (1 - body) * 0.55) / (1 - (1 - body) * 0.55), 0, 1)
        q, full = np.quantile(shape, 1 - k['cover']), np.quantile(shape, 0.995)
        self.shape = ((shape - q) / (full - q)).astype(F)                      # above nought: cloud
        self.fine = (0.6 * billows(n, 8, r) + 0.4 * billows(n, 18, r)).astype(F)
        self.where = (drift(n, 1, 3, r) - 0.5).astype(F)                       # banks of cloud, and the gaps between them
        self.k, self.n = k, n

    def pick(self, vol, x, y, z):
        """vol at places given in tiles, between its points, wrapping."""
        n = self.n
        out = 0
        parts = []
        for a in (x, y, z):
            a = (a % 1) * n - 0.5
            i = np.floor(a).astype(np.int32)
            parts.append((i % n, (i + 1) % n, (a - i).astype(F)))
        (x0, x1, fx), (y0, y1, fy), (z0, z1, fz) = parts
        flat = vol.ravel()
        for ix, wx in ((x0, 1 - fx), (x1, fx)):
            for iy, wy in ((y0, 1 - fy), (y1, fy)):
                row = (ix * n + iy) * n
                w = wx * wy
                out = out + w * ((1 - fz) * flat[row + z0] + fz * flat[row + z1])
        return out

    def density(self, p, fine=True):
        """p: (m, 3) km. Flat feet, heaped tops, edges eaten away."""
        k = self.k
        h = (p[:, 1] - k['base']) / (k['top_km'] - k['base'])
        inside = (h > 0) & (h < 1)
        out = np.zeros(len(p), F)
        if not inside.any():
            return out
        q, h = p[inside], h[inside]
        x, y, z = q[:, 0] / k['big'], q[:, 1] / k['big'], q[:, 2] / k['big']
        bank = self.pick(self.where, x * 0.31 + 0.2, 0 * y + 0.5, z * 0.31)
        d = self.pick(self.shape, x, y, z) + bank * 1.1 - (1 - smooth(0.0, 0.10, h)) - smooth(0.20, 1.0, h) * (0.62 - bank)
        if fine:
            some = d > 0
            e = self.pick(self.fine, x[some] * 4.7, y[some] * 4.7, z[some] * 4.7)
            d[some] = d[some] - (1 - e) * 0.46 * (1 - np.clip(d[some] * 1.3, 0, 1))
        out[inside] = np.clip(d * 1.25, 0, 1)
        return out


def flat_noise(n, r, u, v):
    """Soft noise over a plane, by place, wrapping; stretched by whoever calls."""
    f = np.fft.fftfreq(n, 1 / n)
    kk = np.sqrt(f[:, None] ** 2 + np.fft.rfftfreq(n, 1 / n)[None, :] ** 2)
    a = np.fft.irfft2(np.fft.rfft2(r.standard_normal((n, n))) * np.where((kk > 1.5) & (kk < n / 3), (kk + 0.5) ** -1.7, 0), s=(n, n))
    a = (a - a.mean()) / a.std() * 0.2 + 0.5
    x, y = (u % 1) * n, (v % 1) * n
    i, j = np.floor(x).astype(int), np.floor(y).astype(int)
    fx, fy = x - i, y - j
    fx, fy = fx * fx * (3 - 2 * fx), fy * fy * (3 - 2 * fy)
    i, j, i1, j1 = i % n, j % n, (i + 1) % n, (j + 1) % n
    return ((a[i, j] * (1 - fx) + a[i1, j] * fx) * (1 - fy) + (a[i, j1] * (1 - fx) + a[i1, j1] * fx) * fy).astype(F)


def paint(name, small=False):
    k = SKIES[name]
    nx, ny = (SIZE[0] // 3, SIZE[1] // 3) if small else SIZE
    az = np.radians((np.arange(nx) + 0.5) / nx * WIDE - WIDE / 2)
    el = np.radians(HIGH - (np.arange(ny) + 0.5) / ny * (HIGH - LOW))
    A, E = np.meshgrid(az.astype(F), el.astype(F))
    dirs = np.stack([np.sin(A) * np.cos(E), np.sin(E), np.cos(A) * np.cos(E)], -1)
    sun = toward(*k['sun'])
    c = np.clip(dirs @ sun, 0, 1)
    r = np.random.default_rng(k['seed'] + 100)
    low, mid, top, glow, beam, up, down = (light(k[n]) for n in ('low', 'mid', 'top', 'glow', 'beam', 'up', 'down'))
    # ----- the open sky -----
    e = np.degrees(E)
    a, b = smooth(-2, 11, e)[..., None], smooth(6, 40, e)[..., None]
    sky = (low * (1 - a) + mid * a) * (1 - b) + top * b
    flat = np.exp(-np.maximum(e, 0) / 9)                                       # the glow lies along the horizon
    sky = sky + glow * (0.22 * c ** 9 * (0.35 + 0.65 * flat) + 0.30 * c ** 70 + 0.55 * c ** 700)[..., None]
    disc = 0
    if 'disc' in k:                                                           # the sun or the moon itself, a little larger than life
        gap = np.degrees(np.arccos(np.clip(dirs @ sun, -1, 1)))
        disc = smooth(k['disc'][0] + 0.05, k['disc'][0] - 0.05, gap)[..., None] * light(k['disc'][1:])
    if k.get('night'):
        stars = r.random((ny, nx))
        shine = np.where(stars > 0.9986, r.random((ny, nx)) ** 3 * 0.6 + 0.05, 0)
        sky = sky + (shine * smooth(3, 16, e))[..., None] * np.array([0.9, 0.95, 1.0], F)
        x, y = (A - math.radians(k['sun'][0])) / math.radians(0.6), (E - math.radians(k['sun'][1])) / math.radians(0.6)
        seas = 0.5 + 0.5 * np.sin(x * 3.1 + 1.0 + np.sin(y * 2.7)) * np.cos(y * 2.3 - 0.6 + x)
        disc = disc * (1 - 0.35 * smooth(0.35, 0.9, seas))[..., None]
    # ----- high ice: thin streaks far above the rest, drawn out by the wind -----
    s = np.maximum(dirs[..., 1], 0.05)
    u, v = (dirs[..., 0] * 0.92 + dirs[..., 2] * 0.38) / s * 0.050, (dirs[..., 2] * 0.92 - dirs[..., 0] * 0.38) / s * 0.012
    ice = flat_noise(128, r, u, v) * 0.75 + flat_noise(128, r, u * 3.1, v * 2.3) * 0.25
    ice = (smooth(0.50, 0.86, ice) * smooth(4, 13, e) * k['wisps'])[..., None]
    sky = sky * (1 - 0.30 * ice) + (beam * (0.30 + 0.5 * c ** 8)[..., None] + up * 0.35) * ice * 0.75
    # ----- the clouds -----
    clouds = Clouds(k)
    steps, inner = (44, 5) if small else (90, 7)
    out, left = np.zeros((ny * nx, 3), F), np.ones(ny * nx, F)
    d, flat_sky = dirs.reshape(-1, 3), sky.reshape(-1, 3)
    near = k['base'] / np.maximum(d[:, 1], 1e-3)
    far = np.minimum(k['top_km'] / np.maximum(d[:, 1], 1e-3), 46.0)
    live = np.nonzero((d[:, 1] > 0.02) & (near < 45))[0]
    shake = r.random(ny * nx).astype(F)
    edge = 1 + k['silver'] * (0.45 * c ** 10 + 1.3 * c ** 60).ravel()             # thin cloud before the sun lights up
    ray = sun if sun[1] > 0.16 else unit((sun[0], 0.16, sun[2]))                # a sun on the horizon would shine through every cloud there is
    reach = (k['top_km'] - k['base']) * 1.1
    for part in np.array_split(live, max(1, len(live) // 60000)):
        n0, step = near[part], (far[part] - near[part]) / steps
        T, C = np.ones(len(part), F), np.zeros((len(part), 3), F)
        for i in range(steps):
            t = n0 + step * (i + shake[part])
            p = d[part] * t[:, None] + (3.1, 0, 0.7)
            den = clouds.density(p)
            hit = np.nonzero((den > 0.004) & (T > 0.01))[0]
            if len(hit):
                q, through = p[hit], np.zeros(len(hit), F)
                for j in range(inner):
                    a, b = (j / inner) ** 1.6 * reach, ((j + 1) / inner) ** 1.6 * reach
                    through += clouds.density(q + ray * (a + b) / 2, fine=j < 3) * (b - a)
                x = through * k['thick'] * 0.55
                lit = 0.74 * np.exp(-x) + 0.26 * np.exp(-x * 0.2)                   # the second part stands for light that wandered
                h = np.clip((q[:, 1] - k['base']) / (k['top_km'] - k['base']), 0, 1)[:, None]
                shine = beam * (lit * edge[part][hit] * (1 - 0.35 * np.exp(-den[hit] * 8)))[:, None] + down * (1 - h) + up * h
                solid = 1 - np.exp(-den[hit] * k['thick'] * np.minimum(step[hit], 0.30))
                haze = np.exp(-(t[hit] / k['clear']) ** 1.5)[:, None]
                C[hit] += (T[hit] * solid)[:, None] * (shine * haze + flat_sky[part][hit] * (1 - haze))
                T[hit] *= 1 - solid
        out[part], left[part] = C, T
    pic = out.reshape(ny, nx, 3) + (sky + disc) * left.reshape(ny, nx, 1)
    if k.get('night'):                                                              # the moon's own halo in the thin cloud before it
        pic = pic + glow * (1.1 * c ** 900 + 0.35 * c ** 110)[..., None]
    return np.maximum(pic, 0)


def encode(pic, scale, seed=5):
    x = np.clip(pic / scale, 0, 1)
    s = np.where(x <= 0.0031308, x * 12.92, 1.055 * x ** (1 / 2.4) - 0.055)
    grain = np.random.default_rng(seed).random(pic.shape[:2] + (1,)) - 0.5
    return np.clip(s * 255 + 0.5 + grain, 0, 255).astype(np.uint8)


def main():
    import cv2
    a = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    a.add_argument('--out', required=True)
    a.add_argument('--only', default=','.join(SKIES))
    a.add_argument('--small', action='store_true', help='a third of the size, for a quick look')
    a.add_argument('--png', action='store_true')
    a.add_argument('--quality', type=int, default=84)
    o = a.parse_args()
    for name in o.only.split(','):
        t = time.time()
        pic = encode(paint(name, o.small), SKIES[name]['scale'])[..., ::-1]
        path = f"{o.out}/sky-{name}.{'png' if o.png else 'webp'}"
        cv2.imwrite(path, pic, [] if o.png else [cv2.IMWRITE_WEBP_QUALITY, o.quality])
        print(f'{path}: {time.time() - t:.0f} s', flush=True)


if __name__ == '__main__':
    main()
