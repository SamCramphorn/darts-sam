# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only
"""Paint box for the Zombie Siege street: every texture is painted here, in metres, from numbers alone.

A Sheet is a patch of surface with a colour, a height, a roughness, a metalness and a glow for each pixel.
Painters lay shapes and wear on it; the height then gives the normal map and the small-scale occlusion.
An Atlas packs many sheets into one picture and remembers where each went, so a model can ask for a piece
by name. Only numpy is needed (Blender's own Python has it); OpenImageIO, also Blender's, writes the PNGs.
"""
import json
import math

import numpy as np

F = np.float32


# ---------- small maths ----------
def clamp(a, lo=0.0, hi=1.0):
    return np.clip(a, lo, hi)


def mix(a, b, t):
    return a + (b - a) * t


def smooth(lo, hi, x):
    """0 below lo, 1 above hi, an even ramp between (lo > hi turns it round)."""
    t = clamp((x - lo) / (hi - lo + 1e-12))
    return t * t * (3 - 2 * t)


def srgb(code):
    """'#4B2F28' -> three floats, 0..1, still as the eye sees them."""
    code = code.lstrip('#')
    return np.array([int(code[i:i + 2], 16) / 255 for i in (0, 2, 4)], F)


def to_linear(c):
    c = np.asarray(c, F)
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def rng(seed):
    return np.random.default_rng(seed)


# ---------- a patch of surface ----------
class Sheet:
    """w x h metres at ppm pixels per metre. X runs right and Y runs UP, both in metres from the bottom left."""

    def __init__(self, w, h, ppm, colour='#808080', rough=0.85, metal=0.0, seed=1):
        self.w, self.h, self.ppm, self.seed = w, h, ppm, seed
        self.nx, self.ny = max(2, round(w * ppm)), max(2, round(h * ppm))
        x = (np.arange(self.nx, dtype=F) + 0.5) * (w / self.nx)
        y = (np.arange(self.ny, dtype=F)[::-1] + 0.5) * (h / self.ny)
        self.X, self.Y = np.meshgrid(x, y)
        s = (self.ny, self.nx)
        self.col = np.ones(s + (3,), F) * (srgb(colour) if isinstance(colour, str) else np.asarray(colour, F))
        self.hgt = np.zeros(s, F)
        self.rgh = np.full(s, rough, F)
        self.met = np.full(s, metal, F)
        self.glow = np.zeros(s, F)
        self.occ = np.ones(s, F)
        self.folds = None
        self._n = 0

    # ----- noise: made from its spectrum, so it always wraps round at the edges -----
    def noise(self, size, seed=None, octaves=1, gain=0.55, stretch=(1.0, 1.0)):
        """Cloudy noise, mean 0 and spread 1, blobs about `size` metres across. stretch is how fast it changes along X and
        Y: (1, 0.05) draws it out twenty times upwards, for folds and streaks; (0.05, 1) sideways, for wood grain."""
        if seed is None:
            self._n += 1
            seed = self.seed * 1009 + self._n
        white = rng(seed).standard_normal((self.ny, self.nx)).astype(F)
        fx = np.fft.rfftfreq(self.nx, self.w / self.nx) / stretch[0]
        fy = np.fft.fftfreq(self.ny, self.h / self.ny) / stretch[1]
        f = np.sqrt(fx[None, :] ** 2 + fy[:, None] ** 2) + 1e-9
        amp = np.zeros_like(f)
        for k in range(octaves):
            amp += gain ** k * np.exp(-0.5 * (np.log2(f * size / 2 ** k) / 0.55) ** 2) / (f * size / 2 ** k + 0.35)
        out = np.fft.irfft2(np.fft.rfft2(white) * amp, s=white.shape).astype(F)
        return (out - out.mean()) / (out.std() + 1e-9)

    def blur(self, a, radius):
        """Gaussian blur, radius in metres, wrapping."""
        fx = np.fft.rfftfreq(self.nx, self.w / self.nx)
        fy = np.fft.fftfreq(self.ny, self.h / self.ny)
        g = np.exp(-2 * (math.pi * radius) ** 2 * (fx[None, :] ** 2 + fy[:, None] ** 2))
        return np.fft.irfft2(np.fft.rfft2(a) * g, s=a.shape).astype(F)

    def cells(self, size, seed=None, jitter=0.9):
        """Voronoi cells about `size` metres across: (distance to the nearest point, to the edge between two, cell id 0..1)."""
        if seed is None:
            self._n += 1
            seed = self.seed * 1009 + self._n
        cx, cy = max(1, round(self.w / size)), max(1, round(self.h / size))
        r = rng(seed)
        px, py = (r.random((cy, cx)) - 0.5) * jitter + 0.5, (r.random((cy, cx)) - 0.5) * jitter + 0.5
        ids = r.random((cy, cx)).astype(F)
        gx, gy = self.X / self.w * cx, self.Y / self.h * cy
        ix, iy = np.floor(gx).astype(int), np.floor(gy).astype(int)
        d1 = np.full(gx.shape, 9.0, F)
        d2 = np.full(gx.shape, 9.0, F)
        who = np.zeros(gx.shape, F)
        for oy in (-1, 0, 1):
            for ox in (-1, 0, 1):
                jx, jy = ix + ox, iy + oy
                wx, wy = jx % cx, jy % cy
                d = np.hypot(jx + px[wy, wx] - gx, jy + py[wy, wx] - gy)
                near = d < d1
                d2 = np.where(near, d1, np.minimum(d2, d))
                who = np.where(near, ids[wy, wx], who)
                d1 = np.where(near, d, d1)
        k = self.w / cx
        return (d1 * k).astype(F), ((d2 - d1) * k).astype(F), who

    def warp(self, a, dx, dy):
        """`a` looked up dx, dy metres away (wrapping): bends straight things."""
        col = (self.X + dx) / self.w * self.nx - 0.5
        row = (self.h - (self.Y + dy)) / self.h * self.ny - 0.5
        c0, r0 = np.floor(col).astype(int), np.floor(row).astype(int)
        fc, fr = (col - c0).astype(F), (row - r0).astype(F)
        c0, c1, r0, r1 = c0 % self.nx, (c0 + 1) % self.nx, r0 % self.ny, (r0 + 1) % self.ny
        if a.ndim == 3:
            fc, fr = fc[..., None], fr[..., None]
        return mix(mix(a[r0, c0], a[r0, c1], fc), mix(a[r1, c0], a[r1, c1], fc), fr)

    # ----- shapes: signed distances in metres, below 0 inside -----
    def box(self, x0, y0, x1, y1, r=0.0):
        qx = np.abs(self.X - (x0 + x1) / 2) - (x1 - x0) / 2 + r
        qy = np.abs(self.Y - (y0 + y1) / 2) - (y1 - y0) / 2 + r
        return np.hypot(np.maximum(qx, 0), np.maximum(qy, 0)) + np.minimum(np.maximum(qx, qy), 0) - r

    def disc(self, x, y, r):
        return np.hypot(self.X - x, self.Y - y) - r

    def seg(self, x0, y0, x1, y1):
        """Distance to a line between two points (take the half width off it for a stroke)."""
        dx, dy = x1 - x0, y1 - y0
        t = clamp(((self.X - x0) * dx + (self.Y - y0) * dy) / (dx * dx + dy * dy + 1e-12))
        return np.hypot(self.X - x0 - t * dx, self.Y - y0 - t * dy)

    def path(self, pts):
        """Distance to a line through many points; only the pixels near each piece are worked out."""
        d = np.full(self.X.shape, 9.0, F)
        reach = 0.12
        for (x0, y0), (x1, y1) in zip(pts, pts[1:]):
            c0 = max(0, int((min(x0, x1) - reach) / self.w * self.nx))
            c1 = min(self.nx, int((max(x0, x1) + reach) / self.w * self.nx) + 2)
            r0 = max(0, int((self.h - max(y0, y1) - reach) / self.h * self.ny))
            r1 = min(self.ny, int((self.h - min(y0, y1) + reach) / self.h * self.ny) + 2)
            if c1 <= c0 or r1 <= r0:
                continue
            X, Y = self.X[r0:r1, c0:c1], self.Y[r0:r1, c0:c1]
            dx, dy = x1 - x0, y1 - y0
            t = clamp(((X - x0) * dx + (Y - y0) * dy) / (dx * dx + dy * dy + 1e-12))
            d[r0:r1, c0:c1] = np.minimum(d[r0:r1, c0:c1], np.hypot(X - x0 - t * dx, Y - y0 - t * dy))
        return d

    def edge(self, dist, soft=None):
        """A shape's distance as a 0..1 mask with a one-pixel edge (or `soft` metres)."""
        s = soft or 0.7 / self.ppm
        return smooth(s, -s, dist)

    def crack(self, x, y, angle, length, seed, wander=0.55, step=0.05, branch=0.25):
        """A crack that wanders from a point: a list of paths (the branches come after the trunk)."""
        r = rng(seed)
        out, todo = [], [(x, y, angle, length)]
        while todo:
            x, y, a, left = todo.pop(0)
            pts = [(x, y)]
            while left > 0:
                a += r.normal(0, wander) * 0.6
                x, y, left = x + math.cos(a) * step, y + math.sin(a) * step, left - step
                pts.append((x, y))
                if r.random() < branch * step * 4 and left > step * 3 and len(out) + len(todo) < 9:
                    todo.append((x, y, a + r.choice([-1, 1]) * r.uniform(0.5, 1.1), left * r.uniform(0.3, 0.6)))
            out.append(pts)
        return out

    # ----- laying things on -----
    def lay(self, m, colour=None, rough=None, metal=None, height=None, lift=None, glow=None):
        """Put a material on where the mask m is 1. height sets the level, lift adds to it (metres)."""
        if colour is not None:
            c = srgb(colour) if isinstance(colour, str) else np.asarray(colour, F)
            self.col = mix(self.col, c, m[..., None])
        if rough is not None:
            self.rgh = mix(self.rgh, rough, m)
        if metal is not None:
            self.met = mix(self.met, metal, m)
        if height is not None:
            self.hgt = mix(self.hgt, height, m)
        if lift is not None:
            self.hgt = self.hgt + lift * m
        if glow is not None:
            self.glow = mix(self.glow, glow, m)
        return self

    def shade(self, k):
        """Multiply the colour by a field (1 leaves it as it is)."""
        self.col = clamp(self.col * (k[..., None] if np.ndim(k) == 2 else k))
        return self

    def run_down(self, source, length, seed=None, stray=0.35):
        """Water's work: whatever is in `source` (0..1) drawn down the sheet in uneven streaks that fade over `length` metres."""
        col = self.noise(0.05, seed, octaves=3, stretch=(1, 0.02))
        fade = np.exp(-(self.h / self.ny) / (length * np.exp(col * stray * 1.6)))
        out = np.zeros_like(source)
        line = np.zeros(self.nx, F)
        for r in range(self.ny):
            line = np.maximum(line * fade[r], source[r])
            out[r] = line
        return clamp(out * (0.75 + 0.35 * col))

    def grime(self, seed=None, amount=0.35, size=0.6, streaks=0.5):
        """Years of weather: soft clouds with long streaks through them, darker towards the foot. No hard-edged blots."""
        cloud = self.noise(size, seed, octaves=5, gain=0.62)
        line = self.noise(size * 0.16, None if seed is None else seed + 1, octaves=3, stretch=(1, 0.06))
        k = 0.5 + 0.22 * (cloud * (1 - streaks * 0.5) + line * streaks) + 0.10 * (1 - 2 * self.Y / self.h)
        return self.shade(1 - amount * clamp(k))

    def hollow(self, radius):
        """How far below its surroundings each pixel lies, 0..1 (dirt settles there); worn edges are its opposite."""
        d = self.blur(self.hgt, radius) - self.hgt
        return clamp(d / (radius * 0.25))

    def proud(self, radius):
        d = self.hgt - self.blur(self.hgt, radius)
        return clamp(d / (radius * 0.25))

    def settle(self, dirt='#1c1a17', amount=0.6, radius=0.02):
        """Dirt in the hollows, and occlusion from the height."""
        self.lay(self.hollow(radius) * amount, dirt, rough=0.93)
        for r, k in ((0.008, 0.35), (0.03, 0.5), (0.09, 0.45)):
            self.occ *= 1 - k * clamp((self.blur(self.hgt, r) - self.hgt) / (r * 0.6))
        return self

    def normal(self, strength=1.0):
        """Tangent-space normals from the height (red right, green up)."""
        h = self.hgt * strength
        dx = (np.roll(h, -1, 1) - np.roll(h, 1, 1)) * (self.nx / self.w) / 2
        dy = (np.roll(h, 1, 0) - np.roll(h, -1, 0)) * (self.ny / self.h) / 2
        dx, dy = np.tanh(dx / 1.4) * 1.4, np.tanh(dy / 1.4) * 1.4  # a sheer step stays readable instead of turning edge-on
        n = np.stack([-dx, -dy, np.ones_like(h)], -1)
        if self.folds is not None:  # normals baked from a finer model, with this sheet's own grain on top
            n = np.stack([n[..., 0] + self.folds[..., 0], n[..., 1] + self.folds[..., 1], self.folds[..., 2]], -1)
        return n / np.linalg.norm(n, axis=-1, keepdims=True)


# ---------- many sheets in one picture ----------
class Atlas:
    """Sheets packed on shelves, tallest first; `pad` pixels round each are filled from its far side if it wraps, else its edge."""

    def __init__(self, name, width, height, pad=6):
        self.name, self.W, self.H, self.pad = name, width, height, pad
        self.sheets = {}
        self.at = {}

    def add(self, name, sheet, wrap=''):
        self.sheets[name] = (sheet, wrap)
        return sheet

    def pack(self):
        x = y = shelf = 0
        p = self.pad
        for name, (s, _) in sorted(self.sheets.items(), key=lambda kv: (-kv[1][0].ny, -kv[1][0].nx, kv[0])):
            px = 0 if s.nx == self.W else p  # a strip as wide as the picture repeats by itself and needs no padding
            w, h = s.nx + 2 * px, s.ny + 2 * p
            if x + w > self.W:
                x, y, shelf = 0, y + shelf, 0
            if y + h > self.H:
                raise SystemExit(f'{self.name}: "{name}" ({s.nx}x{s.ny}) does not fit; {y}+{h} > {self.H}')
            self.at[name] = (x + px, y + p)
            x, shelf = x + w, max(shelf, h)
        self.used = y + shelf
        return self

    def compose(self, normal_strength=1.0):
        """The finished pictures: colour, normal, orm (red occlusion, green roughness, blue metal) and glow."""
        W, H, p = self.W, self.H, self.pad
        col = np.zeros((H, W, 3), F)
        nrm = np.zeros((H, W, 3), F)
        nrm[...] = (0.5, 0.5, 1.0)
        orm = np.ones((H, W, 3), F)
        orm[..., 2] = 0
        glow = np.zeros((H, W), F)
        for name, (s, wrap) in self.sheets.items():
            x, y = self.at[name]
            px = 0 if s.nx == W else p
            rows, cols = np.arange(-p, s.ny + p), np.arange(-px, s.nx + px)
            rows = rows % s.ny if 'y' in wrap else np.clip(rows, 0, s.ny - 1)
            cols = cols % s.nx if 'x' in wrap else np.clip(cols, 0, s.nx - 1)
            at = (slice(y - p, y + s.ny + p), slice(x - px, x + s.nx + px))
            pick = np.ix_(rows, cols)
            col[at] = clamp(s.col)[pick]
            nrm[at] = (s.normal(normal_strength) * 0.5 + 0.5)[pick]
            orm[at] = np.stack([clamp(s.occ), clamp(s.rgh, 0.04, 1), clamp(s.met)], -1)[pick]
            glow[at] = clamp(s.glow)[pick]
        return {'colour': col, 'normal': nrm, 'orm': orm, 'glow': glow}

    def save(self, folder, normal_strength=1.0):
        pics = self.compose(normal_strength)
        for kind, a in pics.items():
            if kind == 'glow' and not a.any():
                continue
            write_png(f'{folder}/{self.name}_{kind}.png', a)
        layout = {n: {'x': self.at[n][0], 'y': self.at[n][1], 'nx': s.nx, 'ny': s.ny, 'w': s.w, 'h': s.h, 'wrap': wrap}
                  for n, (s, wrap) in self.sheets.items()}
        with open(f'{folder}/{self.name}.json', 'w') as f:
            json.dump({'width': self.W, 'height': self.H, 'tiles': layout}, f, indent=1)
        return pics


def write_png(path, a):
    """A float picture (0..1, one or three layers) as an 8-bit PNG, with a little dither so slow ramps do not band."""
    import OpenImageIO as oiio
    a = np.asarray(a, F)
    if a.ndim == 2:
        a = a[..., None]
    d = rng(7).random(a.shape[:2] + (1,)).astype(F) - 0.5
    out = np.clip(a * 255 + 0.5 + d * 0.6, 0, 255).astype(np.uint8)
    spec = oiio.ImageSpec(out.shape[1], out.shape[0], out.shape[2], 'uint8')
    f = oiio.ImageOutput.create(path)
    f.open(path, spec)
    f.write_image(np.ascontiguousarray(out))
    f.close()


def read_png(path):
    import OpenImageIO as oiio
    f = oiio.ImageInput.open(path)
    a = f.read_image('float')
    f.close()
    return np.asarray(a, F)
