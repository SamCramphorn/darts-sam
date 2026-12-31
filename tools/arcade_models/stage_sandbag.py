# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only
"""Sandbags with real folds: a flat sewn bag is filled and dropped in Blender's cloth simulation.

Each kind is simulated once, finely; a light copy (the same weave, every few threads) goes into the game, and the fine
one's folds are baked onto it. Run by stage_build.py; the results are kept in the work folder until the seeds change.
"""
import math

import bpy
import numpy as np

NU, NV = 72, 40                    # threads of the fine bag, long and across
LU, LV, LB = 9, 10, 20             # the light copy keeps every 9th and 10th (top) or 20th (underside)
LONG, WIDE = 0.86, 0.50            # the empty bag, sewn flat, metres
KINDS = (                          # (seed, fill in cubic metres, what it lands on)
    (1, 0.0400, 'two'), (2, 0.0365, 'flat'), (3, 0.0415, 'two'))
SHEET = (288, 168)                 # the baked folds, pixels


def _grid(seed):
    """The empty bag: two flat sheets sewn along their edges, puckered a little so that folds have somewhere to start.
    It has to start flat: the edges are drawn in as it fills, and that is what makes the folds."""
    r = np.random.default_rng(seed)
    u, v = np.meshgrid(np.linspace(0, 1, NU + 1), np.linspace(0, 1, NV + 1), indexing='ij')
    edge = np.minimum(np.minimum(u, 1 - u) * LONG, np.minimum(v, 1 - v) * WIDE)
    puff = 0.009 * (1 - np.exp(-edge / 0.05))
    k = r.uniform(18, 40, 6)
    ripple = sum(np.sin(q * u + r.uniform(0, 6)) * np.cos(q * 0.7 * v + r.uniform(0, 6)) for q in k) * 0.0016
    x, y = (u - 0.5) * LONG, (v - 0.5) * WIDE
    y = y * (1 - 0.30 * np.exp(-((1 - u) / 0.07) ** 2))       # the tied end is drawn in
    top = np.stack([x, y, puff + ripple * (edge > 0.01)], -1)
    low = np.stack([x, y, -puff + ripple * (edge > 0.01)], -1)
    ids_top = np.arange((NU + 1) * (NV + 1)).reshape(NU + 1, NV + 1)
    ids_low = ids_top.copy()
    inner = ids_top[1:-1, 1:-1]
    ids_low[1:-1, 1:-1] = ids_top.max() + 1 + np.arange(inner.size).reshape(inner.shape)
    verts = np.concatenate([top.reshape(-1, 3), low[1:-1, 1:-1].reshape(-1, 3)])
    faces = []
    for i in range(NU):
        for j in range(NV):
            faces.append((ids_top[i, j], ids_top[i + 1, j], ids_top[i + 1, j + 1], ids_top[i, j + 1]))
            faces.append((ids_low[i, j + 1], ids_low[i + 1, j + 1], ids_low[i + 1, j], ids_low[i, j]))
    return verts, faces, ids_top, ids_low


def _mesh(name, verts, faces):
    me = bpy.data.meshes.new(name)
    me.from_pydata([tuple(map(float, v)) for v in verts], [], [tuple(map(int, f)) for f in faces])
    ob = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(ob)
    return ob


def fill(seed, volume, lands_on, frames=80):
    """Fill the bag with `volume` cubic metres and let it settle; returns the resting corners."""
    verts, faces, ids_top, ids_low = _grid(seed)
    bag = _mesh(f'bag{seed}', verts + (0, 0, 0.30), faces)
    beds = []
    if lands_on == 'two':                                     # the two bags below it leave a shallow valley
        pts = [(x, y, 0.042 - 0.024 * math.cos(x * math.pi / 0.36)) for y in (-0.6, 0.6) for x in np.linspace(-0.75, 0.75, 31)]
        beds.append(_mesh('bed', pts, [(k, k + 1, k + 32, k + 31) for k in range(30)]))
    beds.append(_mesh('floor', [(-2, -2, 0), (2, -2, 0), (2, 2, 0), (-2, 2, 0)], [(0, 1, 2, 3)]))
    for b in beds:
        c = b.modifiers.new('hit', 'COLLISION')
        b.collision.thickness_outer = 0.004
        b.collision.cloth_friction = 40
        del c
    m = bag.modifiers.new('cloth', 'CLOTH')
    s = m.settings
    s.quality = 14
    s.mass = 18.0 / len(verts)                                # Blender counts kilograms per corner, not for the whole cloth
    s.air_damping = 1.0
    s.tension_stiffness = 900                                 # sacking does not stretch, but it creases at once
    s.compression_stiffness = 14
    s.shear_stiffness = 40
    s.bending_stiffness = 0.05
    s.tension_damping = s.compression_damping = s.shear_damping = 12
    s.bending_damping = 0.35
    s.use_pressure = True
    s.use_pressure_volume = True
    s.target_volume = volume
    s.uniform_pressure_force = 0.0
    s.fluid_density = 1.6                                     # sand presses harder at the bottom
    m.collision_settings.use_collision = True
    m.collision_settings.distance_min = 0.004
    m.collision_settings.use_self_collision = True
    m.collision_settings.self_distance_min = 0.003
    m.point_cache.frame_start, m.point_cache.frame_end = 1, frames
    # kPa pushing towards the wanted volume. It has to come in early: if the two sheets touch while the bag is still
    # slack they pass through each other, and part of it fills inside out
    way = 'modifiers["cloth"].settings.pressure_factor'
    for f, kpa in ((1, 0.3), (12, 2.0), (30, 22.0), (50, 60.0), (frames, 60.0)):
        s.pressure_factor = kpa
        bag.keyframe_insert(way, frame=f)
    sc = bpy.context.scene
    sc.frame_start, sc.frame_end = 1, frames
    for f in range(1, frames + 1):
        sc.frame_set(f)
    ev = bag.evaluated_get(bpy.context.evaluated_depsgraph_get())
    out = np.empty(len(ev.data.vertices) * 3, np.float32)
    ev.data.vertices.foreach_get('co', out)
    out = out.reshape(-1, 3).astype(float)
    # the four corners stand out like ears; whoever stacks the bags folds them under, so they are drawn in and down here
    u, v = np.meshgrid(np.linspace(-1, 1, NU + 1), np.linspace(-1, 1, NV + 1), indexing='ij')
    ear = np.clip((np.abs(u) ** 3 * np.abs(v) ** 3), 0, 1)
    mid = (out.max(0) + out.min(0)) / 2
    for ids in (ids_top, ids_low):
        inner_only = ids is ids_low
        for i, j in np.argwhere(ear > 0.02):
            if inner_only and (i in (0, NU) or j in (0, NV)):
                continue                                      # the seam belongs to both sheets: moved once
            k = ids[i, j]
            out[k, :2] += (mid[:2] - out[k, :2]) * (0.20, 0.26) * ear[i, j]
            out[k, 2] -= (out[k, 2] - out[:, 2].min()) * 0.35 * ear[i, j]
    for o in (bag, *beds):
        bpy.data.objects.remove(o)
    return out, faces, ids_top, ids_low


def light(pts, ids_top, ids_low):
    """The game's copy: corners taken from the fine bag (gently evened out), with the bag's own weave as its map."""
    def even(ids):
        g = pts[ids]
        for _ in range(3):
            q = np.pad(g, ((1, 1), (1, 1), (0, 0)), mode='edge')
            g = np.where(np.ones_like(g, bool), (q[1:-1, 1:-1] * 2 + q[:-2, 1:-1] + q[2:, 1:-1] + q[1:-1, :-2] + q[1:-1, 2:]) / 6, g)
        g[0], g[-1], g[:, 0], g[:, -1] = pts[ids][0], pts[ids][-1], pts[ids][:, 0], pts[ids][:, -1]
        return g
    top, low = even(ids_top), even(ids_low)
    us = list(range(0, NU + 1, LU))
    faces = []
    for a, b in zip(us, us[1:]):
        vs = list(range(0, NV + 1, LV))
        for c, d in zip(vs, vs[1:]):
            faces.append(([top[a, c], top[b, c], top[b, d], top[a, d]], [(a / NU, c / NV), (b / NU, c / NV), (b / NU, d / NV), (a / NU, d / NV)], False))
        vs = list(range(0, NV + 1, LB))
        for c, d in zip(vs, vs[1:]):
            faces.append(([low[a, d], low[b, d], low[b, c], low[a, c]], [(a / NU, d / NV), (b / NU, d / NV), (b / NU, c / NV), (a / NU, c / NV)], True))
    return faces


def bake(pts, faces, copy, folder, seed):
    """The fine bag's folds and the shadow in them, as pictures laid out like the bag's own cloth."""
    fine = _mesh('fine', pts, faces)
    fine.data.polygons.foreach_set('use_smooth', [True] * len(faces))
    v = np.array([c for f, _, _ in copy for c in f])
    used, idx = np.unique(np.round(v, 5), axis=0, return_inverse=True)
    idx = idx.reshape(-1, 4)
    low = _mesh('light', used, idx)
    low.data.polygons.foreach_set('use_smooth', [True] * len(copy))
    uv = low.data.uv_layers.new(name='uv')
    # the underside shares the picture but must not be baked over the top: it is moved off the sheet for now
    uv.uv.foreach_set('vector', np.array([(u + (2 if under else 0), w) for _, m, under in copy for u, w in m], np.float32).ravel())
    mat = bpy.data.materials.new('bake')
    mat.use_nodes = True
    low.data.materials.append(mat)
    tex = mat.node_tree.nodes.new('ShaderNodeTexImage')
    mat.node_tree.nodes.active = tex
    sc = bpy.context.scene
    sc.render.engine = 'CYCLES'
    sc.cycles.device = 'CPU'
    sc.world = sc.world or bpy.data.worlds.new('w')
    sc.world.light_settings.distance = 0.12
    k = sc.render.bake
    k.use_selected_to_active, k.cage_extrusion, k.max_ray_distance, k.margin, k.use_clear = True, 0.035, 0.08, 6, True
    bpy.ops.object.select_all(action='DESELECT')
    fine.select_set(True)
    low.select_set(True)
    bpy.context.view_layer.objects.active = low
    for kind, name, samples in (('NORMAL', 'normal', 8), ('AO', 'occlusion', 96)):
        img = bpy.data.images.new(f'bag_{seed}_{name}', *SHEET, float_buffer=False)
        img.colorspace_settings.name = 'Non-Color'
        tex.image = img
        sc.cycles.samples = samples
        bpy.ops.object.bake(type=kind)
        img.filepath_raw, img.file_format = f'{folder}/bag_{seed}_{name}.png', 'PNG'
        img.save()
    bpy.data.objects.remove(fine)
    bpy.data.objects.remove(low)


def make(folder, log=print):
    """Simulate, lighten and bake every kind; bags.npz holds the light ones in the game's axes (x long, y up, z across)."""
    out = {}
    for seed, volume, on in KINDS:
        pts, faces, it, il = fill(seed, volume, on)
        pts -= ((pts[:, 0].max() + pts[:, 0].min()) / 2, (pts[:, 1].max() + pts[:, 1].min()) / 2, pts[:, 2].min())
        copy = light(pts, it, il)
        bake(pts, faces, copy, folder, seed)
        q = np.array([f for f, _, _ in copy])
        out[f'face{seed}'] = np.stack([q[..., 0], q[..., 2], -q[..., 1]], -1)
        out[f'uv{seed}'] = np.array([m for _, m, _ in copy])
        out[f'under{seed}'] = np.array([u for _, _, u in copy])
        out[f'fine{seed}'], out['fine_faces'] = pts, np.array(faces)
        log(f'sandbag {seed}: {np.round(np.ptp(pts, axis=0), 3)} m, {len(copy) * 2} triangles', flush=True)
    np.savez_compressed(f'{folder}/bags.npz', **out)


if __name__ == '__main__':
    import sys
    sys.path.insert(0, __file__.rsplit('/', 1)[0])
    from stage_view import shoot, studio
    folder, picture = sys.argv[sys.argv.index('--') + 1:][:2]
    for o in list(bpy.data.objects):
        bpy.data.objects.remove(o)
    make(folder)
    d = np.load(f'{folder}/bags.npz')
    m = bpy.data.materials.new('clay')
    m.use_nodes = True
    next(x for x in m.node_tree.nodes if x.type == 'BSDF_PRINCIPLED').inputs[0].default_value = (0.32, 0.28, 0.21, 1)
    for k, (seed, _, _) in enumerate(KINDS):
        fine = _mesh(f'fine{seed}', d[f'fine{seed}'] + (k * 0.85 - 0.85, 0.32, 0), d['fine_faces'])
        fine.data.polygons.foreach_set('use_smooth', [True] * len(fine.data.polygons))
        q = d[f'face{seed}']
        v = np.stack([q[..., 0] + k * 0.85 - 0.85, -q[..., 2] - 0.32, q[..., 1]], -1).reshape(-1, 3)
        used, idx = np.unique(np.round(v, 5), axis=0, return_inverse=True)
        low = _mesh(f'light{seed}', used, idx.reshape(-1, 4))
        low.data.polygons.foreach_set('use_smooth', [True] * len(low.data.polygons))
        for o in (fine, low):
            o.data.materials.append(m)
    studio(sun_from=(-6, 7, 5), sun=3.5, sky_strength=0.5)
    shoot(picture, (0.2, 1.5, 2.0), (0, 0.05, 0.0), 34, (1000, 640), 16)
