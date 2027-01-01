# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only
"""Builds the Zombie Siege characters from nothing: sculpt, clothes, light mesh, textures, skeleton, movement, .glb.

    blender --background --factory-startup --threads 5 --python tools/arcade_models/build_zombies.py -- walker [options]

    --out DIR       working files and the raw .glb (default .run/2.4/art/zombies in the main checkout)
    --stage a,b     only these stages: sculpt drape light bake rig (default all, in that order)
    --draft         coarser sculpt and 512 textures, for a quick look

Each stage saves its result in DIR/<name>/ and the next one reads it, so a change to the paint does not repeat
the sculpt. Then shrink the result for the game:  node tools/arcade_models/pack_zombies.mjs <name>
Nothing is downloaded: every shape, colour and movement comes from these scripts, with fixed seeds.
"""
import importlib
import pickle
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent)); sys.dont_write_bytecode = True

import bpy                                       # noqa: E402
import numpy as np                               # noqa: E402

import zombie_bake as bk                         # noqa: E402
import zombie_blend as zb                        # noqa: E402
import zombie_cloth as zc                        # noqa: E402
import zombie_move as mv                         # noqa: E402
import zombie_paint as zp                        # noqa: E402
import zombie_rig as zr                          # noqa: E402
from zombie_body import Figure                   # noqa: E402
from zombie_clay import Clay, vec                # noqa: E402

STAGES = ('sculpt', 'drape', 'light', 'bake', 'rig')


class Build:
    def __init__(self, name, out, draft=False):
        self.name, self.dir, self.draft = name, Path(out) / name, draft
        self.dir.mkdir(parents=True, exist_ok=True)
        m = importlib.import_module('zombie_' + name)
        self.w = getattr(m, 'CHARACTER', m)                                              # the walker is a plain module, the others are zombie_cast.Character
        self.t0 = time.time()

    def log(self, *a, **k):
        print(f'[{self.name} {time.time() - self.t0:5.0f}s]', *a, flush=True)

    def save(self, stage, data):
        with open(self.dir / f'{stage}.pkl', 'wb') as f:
            pickle.dump(data, f, protocol=5)

    def load(self, stage):
        with open(self.dir / f'{stage}.pkl', 'rb') as f:
            return pickle.load(f)

    # ---- 1. the sculpt ----
    def sculpt(self):
        fig = Figure(self.w.BODY)
        clay = self.w.sculpt(fig, 1.6 if self.draft else 1.0, self.log)
        whole = fig.whole(.007, shoes=self.w.SHOES)
        for c in list(clay.values()) + [whole]:
            c.d = np.clip(c.d, -.06, .06)
        self.save('sculpt', dict(fig=fig, clay=clay, whole=whole))

    # ---- 2. the clothes ----
    def drape(self):
        s = self.load('sculpt')
        self.save('drape', self.w.dress(s['fig'], s['whole'], 2 if self.draft else 3, self.log))

    # ---- 3. the light mesh and its texture layout ----
    def light(self):
        s, d = self.load('sculpt'), self.load('drape')
        zb.reset()
        parts = self.w.pieces(s['fig'], s['clay'], d, self.log)
        used = bk.pack(parts, .0035)
        n = {p.name: sum(len(f) - 2 for f in p.f) for p in parts}
        self.log(f'{sum(n.values())} triangles, texture {used * 100:.0f}% used', n)
        self.save('light', parts)

    # ---- 4. the textures ----
    def bake(self):
        s, parts = self.load('sculpt'), self.load('light')
        size = 512 if self.draft else 1024
        occlusion(parts, s['whole'], self.log, 12 if self.draft else 28)
        over = 2
        N = size * over
        col, nor, orm = np.zeros((N * N, 4), np.float32), np.zeros((N * N, 3), np.float32), np.zeros((N * N, 3), np.float32)
        done = np.zeros(N * N, bool)
        for pt in parts:
            r = bk.project(pt, N, self.log)
            ao = np.clip(r['a'].get('ao', np.ones(len(r['px']))), 0, 1); ao = np.maximum(ao, pt.extra.get('open', 0)); cv = r['a'].get('curv', np.zeros(len(r['px'])))
            k = zp.Coat(r, ao, cv)
            bump = self.w.paint(pt, k, s['fig'])
            n = r['n'] if bump is None else bk.bump(r['p'], r['n'], bump)
            px = r['px']
            nor[px] = bk.tangent_normal(r, n) * .5 + .5
            col[px, :3] = np.clip(k.c, 0, 1); col[px, 3] = k.a
            orm[px] = np.column_stack([ao, np.clip(k.r, .22, .96), np.zeros(len(px))])
            done[px] = True
        maps = {}
        m0 = done.reshape(N, N)
        for key, im in (('col', col), ('nor', nor * 2 - 1), ('orm', orm)):
            im = im.reshape(N, N, -1)
            if key == 'col':                                                               # cut-away texels keep their colour, so edges do not turn black
                im = im.copy()
            x, m = bk.half(im, m0)
            if key == 'nor':
                x = x / np.maximum(np.linalg.norm(x, axis=2, keepdims=True), 1e-6) * .5 + .5
            if key == 'col':
                x[..., :3] = bk.srgb(x[..., :3])
            x, _ = bk.bleed(x, m, 6)
            maps[key] = x
        flat = maps['nor'].sum(2) == 0; maps['nor'][flat] = (.5, .5, 1)
        for key, im in maps.items():
            bk.save_png(self.dir / f'{key}.png', im)
        self.save('maps', maps)
        self.log('textures', size)

    # ---- 5. skeleton, weights, movement, file ----
    def rig(self):
        s, parts, d = self.load('sculpt'), self.load('light'), self.load('drape')
        fig = s['fig']; fig.tie = d.get('tie_line')
        zb.reset()
        defs = self.w.skeleton(fig)
        names = [d[0] for d in defs]
        arm = zr.armature(defs)
        W = self.w.weights(fig, names, s, parts, self.log)
        ob = assemble(parts, self.name)
        W = zr.limit(np.vstack(W))
        zr.bind(ob, arm, names, W)
        self.save('skin', dict(names=names, par=[names.index(d[1]) if d[1] else -1 for d in defs], head=np.array([d[2] for d in defs]), W=W))
        ob.data.materials.append(game_material(self.dir, self.name))
        arm['pace'] = self.w.PACE                                                        # the game reads this to keep the feet in step with the road
        body = mv.Body(defs, fig, self.w.hands(fig))
        poses = self.w.moves(body, fig)
        self.save('moves', {n: dict(R=p.R, move=p.move) for n, p in poses.items()})
        clips = {n: mv.key(arm, body, p, n, only=getattr(p, 'only', None), every=2 if n == 'idle' else 1) for n, p in poses.items()}
        gait = next((p for n, p in poses.items() if n in ('walk', 'run')), None)
        if gait is not None and getattr(gait, 'stance', None):
            self.log(f'planted feet slide at most {mv.slip(gait, self.w.PACE):.1f} mm a frame')
        self.log(f'{len(names)} bones, clips', {n: round((a.frame_end - a.frame_start) / mv.FPS, 2) for n, a in clips.items()})
        bpy.ops.wm.save_as_mainfile(filepath=str(self.dir / f'{self.name}.blend'))
        export(arm, ob, clips, self.dir / f'{self.name}-raw.glb')
        self.log('wrote', self.dir / f'{self.name}-raw.glb')


def occlusion(parts, whole, log, samples):
    """Contact shadow at every heavy point, from Cycles, with the whole character standing there."""
    s = zb.reset()
    s.render.engine = 'CYCLES'; s.cycles.device = 'CPU'; s.cycles.samples = samples
    w = bpy.data.worlds.new('w'); s.world = w
    w.light_settings.distance = .22
    obs = []
    for pt in parts:
        if pt.hi is None:
            t = np.array([[f[a], f[b], f[c]] for f in pt.f for a, b, c in bk.split(f)])
            obs.append((pt, zb.to_object(pt.name, pt.p, t), False)); continue
        ob = zb.to_object(pt.name, pt.hi['p'], pt.hi['t'])
        obs.append((pt, ob, True))
    p, q = whole.mesh()
    zb.to_object('inside', p, q)
    for pt, ob, bake in obs:
        if not bake:
            continue
        me = ob.data
        a = me.color_attributes.new('ao', 'FLOAT_COLOR', 'POINT'); me.color_attributes.active_color = a
        zb.activate(ob)
        bpy.ops.object.bake(type='AO', target='VERTEX_COLORS')
        v = np.empty(len(me.vertices) * 4, np.float32); me.color_attributes['ao'].data.foreach_get('color', v)
        v = v.reshape(-1, 4)[:, :1].astype(float)
        e = np.unique(np.sort(np.vstack([pt.hi['t'][:, [0, 1]], pt.hi['t'][:, [1, 2]], pt.hi['t'][:, [2, 0]]]), 1), axis=0)
        pt.hi['a']['ao'] = zb.smooth_points(v, e, 6, None, .6)[:, 0]
    log('contact shadow')


def assemble(parts, name):
    """All parts as one mesh with one set of texture coordinates."""
    P = np.vstack([p.p for p in parts]); F, UV, base = [], [], 0
    for p in parts:
        F += [[i + base for i in f] for f in p.f]; UV += p.at; base += len(p.p)
    ob = zb.to_object(name, P, F)
    if len(ob.data.polygons) != len(F):
        raise RuntimeError('faces were lost while joining')
    ob.data.uv_layers.new(name='uv').uv.foreach_set('vector', np.concatenate(UV).astype(np.float32).ravel())
    return ob


def game_material(folder, name):
    m = bpy.data.materials.new(name); m.use_nodes = True
    t, b = m.node_tree, m.node_tree.nodes['Principled BSDF']

    def image(f, space):
        n = t.nodes.new('ShaderNodeTexImage'); n.image = bpy.data.images.load(str(folder / f)); n.image.colorspace_settings.name = space
        return n
    c, o, n = image('col.png', 'sRGB'), image('orm.png', 'Non-Color'), image('nor.png', 'Non-Color')
    t.links.new(c.outputs['Color'], b.inputs['Base Color'])
    cut = t.nodes.new('ShaderNodeMath'); cut.operation = 'GREATER_THAN'; cut.inputs[1].default_value = .5
    t.links.new(c.outputs['Alpha'], cut.inputs[0]); t.links.new(cut.outputs[0], b.inputs['Alpha'])
    s = t.nodes.new('ShaderNodeSeparateColor')
    t.links.new(o.outputs['Color'], s.inputs[0]); t.links.new(s.outputs['Green'], b.inputs['Roughness']); t.links.new(s.outputs['Blue'], b.inputs['Metallic'])
    nm = t.nodes.new('ShaderNodeNormalMap')
    t.links.new(n.outputs['Color'], nm.inputs['Color']); t.links.new(nm.outputs['Normal'], b.inputs['Normal'])
    m.use_backface_culling = False
    return m


def export(arm, ob, clips, path):
    for o in bpy.context.selected_objects:
        o.select_set(False)
    arm.select_set(True); ob.select_set(True); bpy.context.view_layer.objects.active = arm
    bpy.ops.export_scene.gltf(filepath=str(path), export_format='GLB', use_selection=True, export_yup=True, export_apply=False,
                              export_animations=True, export_animation_mode='ACTIONS', export_force_sampling=False, export_skins=True,
                              export_influence_nb=4, export_def_bones=False, export_rest_position_armature=True, export_tangents=False,
                              export_image_format='AUTO', export_optimize_animation_size=False, export_frame_range=False, export_extras=True)


def main():
    a = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
    opt = {a[i][2:]: a[i + 1] for i in range(len(a) - 1) if a[i].startswith('--') and a[i] != '--draft'}
    names = [x for i, x in enumerate(a) if not x.startswith('--') and (i == 0 or not a[i - 1].startswith('--') or a[i - 1] == '--draft')] or ['walker']
    out = opt.get('out', str(Path(__file__).resolve().parents[2] / '.run/2.4/art/zombies'))
    for n in names:
        b = Build(n, out, '--draft' in a)
        for st in (opt['stage'].split(',') if 'stage' in opt else STAGES):
            b.log(st); getattr(b, st)()
        b.log('done')


if __name__ == '__main__':
    main()
