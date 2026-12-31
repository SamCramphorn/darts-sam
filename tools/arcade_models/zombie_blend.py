# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only
"""Blender helpers for the Zombie Siege characters: meshes from numpy and back, and pictures to check the work by."""
import math
import os

import numpy as np

try:                                    # the sculpting modules also run in plain Python, for quick looks
    import bpy
    from mathutils import Vector
except ImportError:
    bpy = None


def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    s = bpy.context.scene
    s.render.threads_mode = 'FIXED'
    s.render.threads = 5
    return s


def to_object(name, pts, faces, smooth=True, collection=None):
    """A mesh object from points and faces: an (n, 3) or (n, 4) array, or a list of faces of any size."""
    me = bpy.data.meshes.new(name)
    if isinstance(faces, np.ndarray):
        nf, k = faces.shape
        me.vertices.add(len(pts)); me.vertices.foreach_set('co', np.asarray(pts, np.float32).ravel())
        me.loops.add(nf * k); me.loops.foreach_set('vertex_index', faces.astype(np.int32).ravel())
        me.polygons.add(nf); me.polygons.foreach_set('loop_start', np.arange(0, nf * k, k, dtype=np.int32))
        me.update(calc_edges=True)
    else:
        me.from_pydata([tuple(p) for p in pts], [], [tuple(int(i) for i in f) for f in faces])
        me.update()
    me.validate(clean_customdata=False)
    if smooth:
        me.polygons.foreach_set('use_smooth', np.ones(len(me.polygons), bool))
    ob = bpy.data.objects.new(name, me)
    (collection or bpy.context.scene.collection).objects.link(ob)
    return ob


def verts(me):
    a = np.empty(len(me.vertices) * 3, np.float32); me.vertices.foreach_get('co', a)
    return a.reshape(-1, 3).astype(np.float64)


def set_verts(me, p):
    me.vertices.foreach_set('co', np.asarray(p, np.float32).ravel()); me.update()


def normals(me):
    a = np.empty(len(me.vertices) * 3, np.float32); me.vertex_normals.foreach_get('vector', a)
    return a.reshape(-1, 3).astype(np.float64)


def tris(me):
    me.calc_loop_triangles()
    a = np.empty(len(me.loop_triangles) * 3, np.int32); me.loop_triangles.foreach_get('vertices', a)
    return a.reshape(-1, 3)


def edges(me):
    a = np.empty(len(me.edges) * 2, np.int32); me.edges.foreach_get('vertices', a)
    return a.reshape(-1, 2)


def activate(ob):
    for o in bpy.context.selected_objects:
        o.select_set(False)
    ob.select_set(True)
    bpy.context.view_layer.objects.active = ob
    return ob


def apply_modifier(ob, kind, **settings):
    activate(ob)
    m = ob.modifiers.new(kind.lower(), kind)
    for k, v in settings.items():
        setattr(m, k, v)
    bpy.ops.object.modifier_apply(modifier=m.name)
    return ob


def smooth_points(p, e, times, keep=None, factor=0.5):
    """Relaxes points along the mesh's edges; keep is a 0..1 weight per point (1 = does not move)."""
    p = p.copy(); n = len(p)
    deg = np.maximum(np.bincount(e.ravel(), minlength=n), 1)[:, None]
    w = factor if keep is None else factor * (1 - np.asarray(keep)[:, None])
    for _ in range(times):
        s = np.zeros_like(p)
        for c in range(p.shape[1]):
            s[:, c] = np.bincount(e[:, 0], p[e[:, 1], c], n) + np.bincount(e[:, 1], p[e[:, 0], c], n)
        p = p + w * (s / deg - p)
    return p


# ---------- pictures ----------

def material(name, color=(0.6, 0.58, 0.54), rough=0.7, attribute=None):
    m = bpy.data.materials.new(name); m.use_nodes = True
    b = m.node_tree.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = (*color, 1); b.inputs['Roughness'].default_value = rough
    if attribute:
        a = m.node_tree.nodes.new('ShaderNodeVertexColor'); a.layer_name = attribute
        m.node_tree.links.new(a.outputs['Color'], b.inputs['Base Color'])
    return m


def studio(scene, key=3.2, fill=0.55, rim=3.0, back=(0.05, 0.055, 0.06)):
    w = bpy.data.worlds.new('studio'); scene.world = w; w.use_nodes = True
    w.node_tree.nodes['Background'].inputs[0].default_value = (*back, 1)
    w.node_tree.nodes['Background'].inputs[1].default_value = fill * 6
    for name, rot, power, size, col in (('key', (52, 0, -38), key, 12, (1, 0.95, 0.88)), ('rim', (-62, 0, 28), rim, 4, (0.8, 0.9, 1)),
                                        ('side', (75, 0, 80), key * 0.25, 20, (0.85, 0.92, 1))):
        l = bpy.data.lights.new(name, 'SUN'); l.energy = power; l.angle = math.radians(size); l.color = col
        o = bpy.data.objects.new(name, l); o.rotation_euler = [math.radians(a) for a in rot]
        scene.collection.objects.link(o)


def shoot(path, target, dist, az=0.0, el=0.0, lens=85, size=(480, 720), samples=24, ortho=None, film=False, exposure=0.0,
          look='AgX - Medium High Contrast'):
    """One picture. az 0 is the front (the camera stands at -y), 90 is the character's left side."""
    s = bpy.context.scene
    cam = bpy.data.objects.get('shot') or bpy.data.objects.new('shot', bpy.data.cameras.new('shot'))
    if cam.name not in s.collection.objects:
        s.collection.objects.link(cam)
    a, e = math.radians(az), math.radians(el)
    d = Vector((math.sin(a) * math.cos(e), -math.cos(a) * math.cos(e), math.sin(e)))
    t = Vector(target)
    cam.location = t + d * dist
    cam.rotation_euler = (-d).to_track_quat('-Z', 'Y').to_euler()
    cam.data.type = 'ORTHO' if ortho else 'PERSP'
    if ortho:
        cam.data.ortho_scale = ortho
    cam.data.lens = lens; cam.data.clip_start = 0.01
    s.camera = cam
    r = s.render
    r.engine = 'CYCLES'; r.resolution_x, r.resolution_y = size; r.resolution_percentage = 100
    r.film_transparent = film; r.image_settings.file_format = 'PNG'; r.filepath = str(path)
    c = s.cycles
    c.device = 'CPU'; c.samples = samples; c.use_denoising = samples > 1; c.use_adaptive_sampling = True
    c.max_bounces = 3; c.diffuse_bounces = 2; c.glossy_bounces = 2
    s.view_settings.view_transform = 'AgX'
    try:
        s.view_settings.look = look
    except TypeError:
        pass
    s.view_settings.exposure = exposure
    os.makedirs(os.path.dirname(str(path)), exist_ok=True)
    bpy.ops.render.render(write_still=True)
    return str(path)


def sheet(paths, out, cols, gap=6, back=(0.02, 0.02, 0.02)):
    """Several pictures of one size on one page, by rows."""
    import OpenImageIO as oiio
    ims = [oiio.ImageBuf(str(p)) for p in paths]
    w = max(i.spec().width for i in ims); h = max(i.spec().height for i in ims)
    rows = math.ceil(len(ims) / cols)
    page = oiio.ImageBuf(oiio.ImageSpec(cols * w + (cols + 1) * gap, rows * h + (rows + 1) * gap, 3, oiio.UINT8))
    oiio.ImageBufAlgo.fill(page, back)
    for i, im in enumerate(ims):
        rgb = oiio.ImageBufAlgo.channels(im, (0, 1, 2))
        oiio.ImageBufAlgo.paste(page, gap + (i % cols) * (w + gap), gap + (i // cols) * (h + gap), 0, 0, rgb)
    page.write(str(out))
    return str(out)
