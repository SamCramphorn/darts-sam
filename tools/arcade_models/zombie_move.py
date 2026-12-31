# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only
"""Movement for the zombies, written as curves over time and solved to poses, then keyed in Blender.

How the poses work: every bone has a turn relative to its parent, given about the character's own axes
(x = nod, y = lean, z = twist; +x bows forward, +y leans to the character's left, +z turns to the left).
Legs, and arms that reach for something, are solved from where the foot or hand has to be, so a planted
foot moves back at exactly the ground's speed and cannot slide.
"""
import math

import numpy as np

from zombie_clay import vec

FPS = 30


# ---------- small tools; the first axis is always the frame ----------

def rot(axis, deg):
    """Rotations about one axis by an array of degrees: (frames, 3, 3)."""
    a = np.asarray(axis, float); a = a / np.linalg.norm(a)
    t = np.radians(np.atleast_1d(np.asarray(deg, float)))
    K = np.array([[0, -a[2], a[1]], [a[2], 0, -a[0]], [-a[1], a[0], 0]])
    return np.eye(3) + np.sin(t)[:, None, None] * K + (1 - np.cos(t))[:, None, None] * (K @ K)


X, Y, Z = np.eye(3)


def turn(x=0, y=0, z=0):
    """Nod, lean and twist together."""
    return rot(Z, z) @ rot(Y, y) @ rot(X, x)


def cyc(ph, keys):
    """A smooth loop through (phase, value) keys."""
    k = sorted(keys); t = np.array([a for a, _ in k], float); v = np.array([b for _, b in k], float)
    T = np.concatenate([t[-2:] - 1, t, t[:3] + 1]); V = np.concatenate([v[-2:], v, v[:3]])
    return _spline(np.mod(np.asarray(ph, float), 1.0), T, V)


def path(t, keys):
    """A smooth line through (time, value) keys that rests at both ends."""
    T = np.array([a for a, _ in keys], float); V = np.array([b for _, b in keys], float)
    T = np.concatenate([[T[0] - 1], T, [T[-1] + 1]]); V = np.concatenate([V[:1], V, V[-1:]])
    return _spline(np.asarray(t, float), T, V)


def _spline(x, T, V):
    """Monotone-ish cubic: slopes from the neighbours, held back where the curve turns, so it never overshoots a key."""
    d = np.diff(V) / np.diff(T)
    m = np.zeros(len(V))
    for i in range(1, len(V) - 1):
        a, b = d[i - 1], d[i]
        if a * b > 0:
            h0, h1 = T[i] - T[i - 1], T[i + 1] - T[i]
            w1, w2 = 2 * h1 + h0, h1 + 2 * h0
            m[i] = (w1 + w2) / (w1 / a + w2 / b)
    i = np.clip(np.searchsorted(T, x, 'right') - 1, 0, len(T) - 2)
    h = T[i + 1] - T[i]; u = (x - T[i]) / h
    return ((2 * u ** 3 - 3 * u ** 2 + 1) * V[i] + (u ** 3 - 2 * u ** 2 + u) * h * m[i]
            + (-2 * u ** 3 + 3 * u ** 2) * V[i + 1] + (u ** 3 - u ** 2) * h * m[i + 1])


def follow(sig, period, freq, damp=.35):
    """What a loose part does when its holder moves like sig, in an endless loop: it lags and swings past. freq in swings per second."""
    s = np.asarray(sig, float)
    w = np.fft.fftfreq(len(s), period / len(s)) / freq
    H = 1 / (1 - w ** 2 + 2j * damp * w)
    return np.real(np.fft.ifft(np.fft.fft(s, axis=0) * (H if s.ndim == 1 else H[:, None]), axis=0))


def trail(sig, dt, freq, damp=.35, start=None):
    """The same for a movement that happens once."""
    s = np.asarray(sig, float); w = 2 * math.pi * freq
    x = np.array(s[0] if start is None else start, float); v = np.zeros_like(x); out = [x.copy()]
    n = max(1, int(dt * freq * 40))
    for i in range(1, len(s)):
        for k in range(n):
            g = s[i - 1] + (s[i] - s[i - 1]) * (k + 1) / n
            v = v + (w * w * (g - x) - 2 * damp * w * v) * dt / n; x = x + v * dt / n
        out.append(x.copy())
    return np.array(out)


def norm(v):
    return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-9)


def basis(d, pole):
    """Frames with their first axis along d and their second across the bend."""
    d = norm(d); h = norm(np.cross(d, pole)); return np.stack([d, h, np.cross(d, h)], -1)


class Body:
    """The skeleton as arrays, and the solving."""
    def __init__(self, defs, fig, hands=None):
        self.names = [d[0] for d in defs]; self.i = {n: k for k, n in enumerate(self.names)}
        self.par = [self.i[d[1]] if d[1] else -1 for d in defs]
        self.head = np.array([d[2] for d in defs]); self.tail = np.array([d[3] for d in defs])
        self.fig, self.hands = fig, hands or {}

    def pose(self, frames):
        return Pose(self, frames)


class Pose:
    """All bones over all frames of one movement."""
    def __init__(self, body, frames):
        self.b, self.n = body, frames
        self.R = np.tile(np.eye(3), (frames, len(body.names), 1, 1))
        self.move = np.zeros((frames, 3))                                                # of the hips
        self.G = self.P = None

    def set(self, name, R):
        self.R[:, self.b.i[name]] = R; return self

    def add(self, name, R):
        k = self.b.i[name]; self.R[:, k] = R @ self.R[:, k]; return self

    def solve(self, upto=None):
        """Turns and places of every bone in the character's space."""
        b = self.b
        G = np.empty((self.n, len(b.names), 3, 3)); P = np.empty((self.n, len(b.names), 3))
        for k, p in enumerate(b.par):
            if p < 0:
                G[:, k] = self.R[:, k]; P[:, k] = b.head[k]
            else:
                G[:, k] = G[:, p] @ self.R[:, k]; P[:, k] = P[:, p] + np.einsum('fij,j->fi', G[:, p], b.head[k] - b.head[p])
            if b.names[k] == 'hips':
                P[:, k] += self.move
        self.G, self.P = G, P
        return self

    def at(self, name, point=None):
        """Where a bone's head (or a point fixed to it, given in the rest pose) is, per frame."""
        k = self.b.i[name]
        return self.P[:, k] if point is None else self.P[:, k] + np.einsum('fij,j->fi', self.G[:, k], np.asarray(point) - self.b.head[k])

    def give(self, name, G):
        """Sets a bone by its turn in the character's space instead of its parent's."""
        k = self.b.i[name]; p = self.b.par[k]
        self.R[:, k] = np.swapaxes(self.G[:, p], 1, 2) @ G; self.G[:, k] = G
        return self

    def limb(self, upper, lower, end, target, pole, rest_pole, soft=.985, ease=.94, mid=None):
        """Bends two bones so that `end` (a point at the far joint) reaches target. pole: the way the joint points.
        A limb slows as it gets straight (from ease on) instead of snapping, and never passes soft of its length."""
        b = self.b
        a, m = b.head[b.i[upper]], b.head[b.i[lower]]
        e = np.asarray(end, float)
        L1, L2 = np.linalg.norm(m - a), np.linalg.norm(e - m)
        self.solve()
        S = self.P[:, b.i[upper]]
        d = target - S; D = np.linalg.norm(d, axis=1); reach = (L1 + L2) * soft
        D2 = np.where(D > reach * ease, reach * ease + reach * (1 - ease) * np.tanh((D - reach * ease) / (reach * (1 - ease))), D)
        D2 = np.maximum(D2, abs(L1 - L2) + .01)
        d = norm(d); pole = np.broadcast_to(np.asarray(pole, float), d.shape)
        q = norm(pole - (pole * d).sum(1, keepdims=True) * d)
        c = np.clip((L1 ** 2 + D2 ** 2 - L2 ** 2) / (2 * L1 * D2), -1, 1); s = np.sqrt(1 - c * c)
        J = S + d * (L1 * c)[:, None] + q * (L1 * s)[:, None]; T = S + d * D2[:, None]
        r0 = np.asarray(rest_pole, float)
        A0, B0 = basis((m - a)[None], r0[None])[0], basis((e - m)[None], r0[None])[0]
        self.give(upper, basis(J - S, q) @ A0.T)
        self.solve()
        low = basis(T - J, q) @ B0.T
        if mid:                                                                          # a twist bone shares the lower half
            self.give(lower, low); self.solve(); self.R[:, b.i[mid]] = np.eye(3)
        else:
            self.give(lower, low)
        return self.solve()

    def leg(self, n, ankle, foot, knee=(0, -1, 0), toe=None):
        """ankle: where the ankle goes; foot: the foot's turn in the character's space."""
        self.limb('thigh' + n, 'shin' + n, self.b.head[self.b.i['foot' + n]], ankle, knee, (0, -1, 0), soft=.999, ease=.985)
        self.give('foot' + n, foot)
        if toe is not None:
            self.set('toe' + n, rot(X, toe))
        return self.solve()

    def grip(self, n, curl, spread=0.0, thumb=None):
        """Closes the fingers: curl in degrees per joint, one number or one per frame. Rest pose is 0."""
        x, b, t = self.b.hands[n]
        ax = t if np.dot(np.cross(t, x), b) < 0 else -t
        for k, (f, g) in enumerate((('index', .9), ('middle', 1.0), ('ring', 1.12))):
            if f + '1' + n not in self.b.i:
                continue
            c = np.asarray(curl, float) * g
            self.set(f + '1' + n, rot(b, np.asarray(spread, float) * (1 - k) * (1 if np.dot(np.cross(b, x), t) > 0 else -1)) @ rot(ax, c))
            self.set(f + '2' + n, rot(ax, c * 1.15))
        if 'thumb1' + n in self.b.i:
            c = np.asarray(curl if thumb is None else thumb, float)
            self.set('thumb1' + n, rot(ax, c * .35)); self.set('thumb2' + n, rot(ax, c * .5))
        return self

    def hand(self, n, bend=0.0, drift=0.0, roll=0.0):
        """Wrist: bend towards the palm, drift towards the thumb, roll of palm down (shared with the forearm's twist bone)."""
        x, b, t = self.b.hands[n]
        ax = t if np.dot(np.cross(t, x), b) < 0 else -t
        s = 1 if n == '.L' else -1
        W = self.b.head[self.b.i['hand' + n]]; E = self.b.head[self.b.i['fore' + n]]
        self.set('twist' + n, rot(W - E, np.asarray(roll, float) * .6 * s))
        self.set('hand' + n, rot(x, np.asarray(roll, float) * .4 * s) @ rot(b, np.asarray(drift, float) * (1 if np.dot(np.cross(b, x), t) > 0 else -1)) @ rot(ax, bend))
        return self

    def lift_clear(self, points, ease=0):
        """Keeps the body out of the ground: raises the hips where any of (bone, rest point, radius) would sink in."""
        self.solve()
        low = np.min([self.at(b, p)[:, 2] - r for b, p, r in points], axis=0)
        up = np.maximum(-low, 0)
        self.move[:, 2] += up
        return self.solve()


# ---------- feet ----------

def planted(rest_ankle, pivot, ground, foot):
    """Where the ankle is when the foot turns about a point that stays on the ground."""
    return ground + np.einsum('fij,j->fi', foot, np.asarray(rest_ankle) - np.asarray(pivot))


def hermite(u, p0, v0, p1, v1, T):
    u = u[:, None]
    return ((2 * u ** 3 - 3 * u ** 2 + 1) * p0 + (u ** 3 - 2 * u ** 2 + u) * T * v0 + (-2 * u ** 3 + 3 * u ** 2) * p1 + (u ** 3 - u ** 2) * T * v1)


def slip(pose, pace):
    """The most any planted foot slides against the road between two frames, in mm. pose.stance: side -> (phase it lands, share of the loop it stays)."""
    b, n, worst = pose.b, pose.n - 1, 0.0
    pose.solve()
    for side, (start, share) in pose.stance.items():
        A, T = b.head[b.i['foot' + side]], b.head[b.i['toe' + side]]
        tr = [pose.at('foot' + side, q) for q in (np.array([A[0], A[1] + .036, 0]), np.array([T[0], T[1], 0]))]
        for f in range(n):
            u = (f / n - start) % 1
            if u + 1 / n > share:
                continue
            down = [t for t in tr if max(t[f, 2], t[f + 1, 2]) < .012]
            if down:
                worst = max(worst, min(np.linalg.norm((t[f + 1] - t[f])[:2] - [0, pace / FPS]) for t in down) * 1000)
    return worst


# ---------- into Blender ----------

def key(arm, body, pose, name, only=None, fps=FPS, every=1):
    """Writes a solved pose as an action on the armature: a key every `every` frames, straight lines between them."""
    import bpy
    from mathutils import Matrix, Vector
    bpy.context.scene.render.fps = fps
    frames = sorted({*range(0, pose.n, every), pose.n - 1})
    act = bpy.data.actions.new(name); act.use_fake_user = True
    ad = arm.animation_data or arm.animation_data_create()
    ad.action = act
    if hasattr(ad, 'action_slot') and ad.action_slot is None:
        ad.action_slot = act.slots.new('OBJECT', arm.name)
    Rr = {b.name: np.array(b.matrix_local)[:3, :3] for b in arm.data.bones}
    last = {}
    for k, n in enumerate(body.names):
        if only is not None and n not in only:
            continue
        pb = arm.pose.bones[n]; pb.rotation_mode = 'QUATERNION'
        M = Rr[n]
        still = np.abs(pose.R[:, k] - np.eye(3)).max() < 1e-5
        if n == 'root':
            continue
        for f in frames:
            q = Matrix((M.T @ pose.R[f, k] @ M).tolist()).to_quaternion()
            if n in last and last[n].dot(q) < 0:
                q.negate()
            last[n] = q
            pb.rotation_quaternion = q
            if not still or f in (0, pose.n - 1):
                pb.keyframe_insert('rotation_quaternion', frame=f)
        if n == 'hips':
            for f in frames:
                pb.location = Vector((M.T @ pose.move[f]).tolist()); pb.keyframe_insert('location', frame=f)
    for layer in act.layers:                                                              # splines would triple the file for nothing: the keys are dense
        for strip in layer.strips:
            for bag in strip.channelbags:
                for c in bag.fcurves:
                    for q in c.keyframe_points:
                        q.interpolation = 'LINEAR'
    act.frame_start, act.frame_end = 0, pose.n - 1; act.use_frame_range = True
    for pb in arm.pose.bones:
        pb.rotation_quaternion = (1, 0, 0, 0); pb.location = (0, 0, 0)
    ad.action = None
    return act


def play(arm, act, frame):
    """Shows one frame of an action, for pictures."""
    import bpy
    ad = arm.animation_data or arm.animation_data_create()
    ad.action = act
    if hasattr(ad, 'action_slot') and act.slots:
        ad.action_slot = act.slots[0]
    bpy.context.scene.frame_set(int(math.floor(frame)), subframe=frame - math.floor(frame))
