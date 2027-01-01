# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only
"""Builds the Zombie Siege street, start to finish, from these scripts alone. No model, picture, font or scan is loaded.

  blender --background --factory-startup --threads 5 --python tools/arcade_models/stage_build.py -- --work <folder>
  node tools/arcade_models/stage_pack.mjs --work <folder> --out web/arcade/models/stage/stage.glb --tools <folder>

Options: --only bags,paint,shapes (what to redo; the rest is reused from <folder>)   --look (model-sheet pictures too)
All seeds are fixed, so the same scripts give the same street. <folder> is scratch: never commit it.
"""
import math
import os
import sys
import time

sys.dont_write_bytecode = True
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import bpy  # noqa: E402
import numpy as np  # noqa: E402

import stage_bake as bake  # noqa: E402
import stage_building as building  # noqa: E402
import stage_gate as gate  # noqa: E402
import stage_gate_paint as gate_paint  # noqa: E402
import stage_lamp as lamp  # noqa: E402
import stage_pub as pub  # noqa: E402
import stage_road as road  # noqa: E402
import stage_sandbag as sandbag  # noqa: E402
import stage_row as row_  # noqa: E402
import stage_textures as textures  # noqa: E402
import stage_vehicles as vehicles  # noqa: E402
from stage_mesh import Build, frame, move, scale, turn_y, turn_z  # noqa: E402

GRIME = 512                                                   # the walls' unique picture, pixels square
EYES = [np.array(e, float) for e in ((0, 4.8, 17), (-0.5, 4.8, 17), (0.5, 4.8, 17), (0, 5.2, 17), (0, 4.4, 17))]   # siege-street.js
LAMP_X, LAMPS = 7.1, (-3, -17, -31)                           # on the level street; HILL_LAMPS: metres up the hill, and the side
HILL_LAMPS = ((12, 1), (21, -1), (36, -1), (51, -1))
LOOSE = ('police', 'beacon_1', 'beacon_2', 'wreck', 'barrel', 'helicopter', 'rotor')   # each its own object: the game lights, moves or hides them
POLICE = ((-6.25, 0.065, -8.7), -38, -2.4)                    # where it stopped, how it is turned (0: nose to the right), and its back wheels up the kerb
WRECK = ((6.4, 0.065, -16.6), 118, -2.4)
BIG = 1.18                                                    # the zombies are giants of 2.3 m, so what stands beside them is drawn up too
T0 = time.time()


def say(*a):
    print(f'[{time.time() - T0:5.0f} s]', *a, flush=True)


def option(name, default=None):
    a = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
    return default if '--' + name not in a else (a[a.index('--' + name) + 1] if a.index('--' + name) + 1 < len(a) else True)


def paint(tex):
    a = textures.street_atlas().pack()
    a.save(tex)
    say(f'street pictures: {a.used} of {a.H} rows')
    a = road.ground_atlas().pack()
    a.save(tex)
    say(f'ground pictures: {a.used} of {a.H} rows')
    a = gate_paint.gate_atlas(tex).pack()
    a.save(tex)
    say(f'gate pictures: {a.used} of {a.H} rows')


def shapes(tex):
    """Every part as a Build: name -> (Build, material)."""
    street = Build([f'{tex}/street.json'], seed=7)
    lamps, bowls, bad = (Build([f'{tex}/street.json'], seed=k) for k in (21, 22, 23))
    for along, at, put, eaves, ridge in (((0, 0, 1), (row_.FRONT, road.KERB_Y + 0.03, -16.8), building.mossop, 9.6, 11.75),   # right-hand side; its near gable at z = -9.6
                                         ((0, 0, -1), (-row_.FRONT, road.KERB_Y + 0.03, -7.2), pub.pub, 8.1, 10.3)):          # left-hand side; its near gable at z = -7.2
        street.push(frame(at, along))
        w, deep = put(street)
        row_.hull(street, w, deep, eaves, ridge)
        street.pop()
    row_.town(street, lamps)
    shade = Build([f'{tex}/street.json'], seed=8)
    behind = [(frame((side * row_.FRONT, 0, z), (0, 0, side)), 17.0, 8.0, 6.4, 9.2) for side, z in ((1, 9.0), (-1, 26.0))]   # houses behind the camera, for their shadow on the road
    row_.shade(shade, street.hulls + behind)

    lanterns = []
    places = [(np.array([side * LAMP_X, road.KERB_Y, z]), 0 if side < 0 else 180) for z in LAMPS for side in (-1, 1)]
    for s, side in HILL_LAMPS:
        p, d = row_.hill(s)
        n = np.array([-d[2], 0, d[0]])
        places.append((p + n * side * row_.easing(s, 7.1, 6.0) + (0, 0.14, 0), (0 if side < 0 else 180) - math.degrees(math.atan2(d[0], -d[2]))))
    for i, (p, turn) in enumerate(places):
        for b in (lamps, bowls, bad):
            b.push(move(*p) @ turn_y(turn))
        lanterns += lamp.lamp(lamps, bad if i == 2 else bowls, turn=(200, 60, 150, 20, 95, 250)[i % 6], lean=(0.6, -0.8, 2.6, 0.5, -0.4, 0.9)[i % 6],
                              tilt=(0, 2, -7, 0, 1, -2)[i % 6], door=(0, 25, 70, 0, 38, 0)[i % 6])
        for b in (lamps, bowls, bad):
            b.pop()
    lamps.extras = {'lanterns': [round(float(v), 3) for v in lanterns]}

    ground = Build([f'{tex}/ground.json'], seed=31)
    ground.charts = [{'w': 1, 'h': 1, 'density': 1, 'drips': [], 'at': (0, 0)}]   # its picture is laid over the whole street
    road.ground(ground)
    row_.hill_road(ground)

    bags = gate.Bags(tex)
    base = Build([f'{tex}/gate.json'], seed=41)
    gate.gate(base, bags)
    rows = gate.boards(lambda k: Build([f'{tex}/gate.json'], seed=50 + k))
    small = {name: Build([f'{tex}/street.json'], seed=60 + k) for k, name in enumerate(LOOSE)}
    for name in ('police', 'beacon_1', 'beacon_2'):
        small[name].push(move(*POLICE[0]) @ turn_y(POLICE[1]) @ turn_z(POLICE[2]) @ scale(BIG))
    small['wreck'].push(move(*WRECK[0]) @ turn_y(WRECK[1]) @ turn_z(WRECK[2]) @ scale(BIG))
    vehicles.car(small['police'])
    vehicles.car(small['wreck'], police=False)
    for k in (0, 1):
        vehicles.beacons(small[f'beacon_{k + 1}'], k)
    vehicles.barrel(small['barrel'])
    vehicles.helicopter(small['helicopter'])
    vehicles.rotor(small['rotor'])
    return {**small, 'street': street, 'shade': shade, 'lamps': lamps, 'bowls': bowls, 'lit_flicker': bad, 'ground': ground, 'gate': base,
            **{f'board_{k + 1}': b for k, b in enumerate(rows)}}


def finish(parts, tex):
    """Occlusion, grime, and out with whatever the fixed camera can never see."""
    boards = [f'board_{k}' for k in (1, 2, 3, 4)]
    solid = [parts[k] for k in ('street', 'lamps', 'ground', 'gate', 'police', 'wreck')]
    tree = bake.scene_tree(solid, floor=None)
    say('used', parts['street'].pack_charts(GRIME), f'of {GRIME} rows of the grime picture')
    sack = lambda tile: tile.startswith('bag_')
    n = [bake.shade_small(parts['street'], tree), bake.shade_small(parts['lamps'], tree),
         bake.shade_small(parts['gate'], tree, 1.1, reach=0.7, only=lambda tile: not sack(tile)),
         bake.shade_small(parts['gate'], tree, 1.7, floor=0.08, rays=48, reach=0.34, only=sack)]   # deep shadow where bag meets bag
    say('occlusion at', n, 'corners')
    for name in ('police', 'wreck'):
        bake.shade_small(parts[name], tree, 1.2, reach=1.0)
    for name in ('barrel', 'helicopter'):
        bake.shade_small(parts[name], bake.scene_tree([parts[name]], floor=0.0 if name == 'barrel' else None), reach=0.9)
    placed = [b for name, b in parts.items() if name not in ('barrel', 'helicopter', 'rotor', 'shade')]
    full = bake.scene_tree(placed, floor=None)
    for name in boards:
        bake.shade_small(parts[name], full, reach=0.35)
    bake.grime_picture(parts['street'], tree, GRIME, f'{tex}/grime.png')
    shade = bake.ground_shade(tree, -road.HALF, road.HALF, road.Z0, road.Z1, (128, 380))
    shade = 0.25 + 0.75 * gate_paint._fit(shade[..., None], 1536, 512)[..., 0]
    road.wet_picture(f'{tex}/ground_wet.png', shade=shade)
    say('grime pictures painted')
    for name, b in parts.items():
        if name in ('barrel', 'helicopter', 'rotor', 'shade'):
            continue
        wrong = bake.seen_from_behind(b, full, EYES)
        if wrong:
            say(f'CHECK {name}: seen from behind', wrong)
    before = {k: b.triangles() for k, b in parts.items()}
    for name in ('street', 'lamps', 'gate', 'bowls', 'lit_flicker', 'police', 'wreck', *boards):   # what is left still throws a shadow: the game draws both sides of it there
        parts[name].keep(bake.seen(parts[name], tree, EYES))
    lit = parts['lit'] = parts['street'].take(lambda tile: tile == 'sash_lit')
    for more in (parts.pop('bowls'), parts['lamps'].take(lambda tile: tile == 'sash_lit'), parts['police'].take(lambda tile: tile == 'sash_lit')):
        base = len(lit.points)                                # lanterns, lit windows and headlamps glow together, in one draw
        lit.points = list(lit.points) + list(more.points)
        lit.faces += [([(c[0] + base, *c[1:]) for c in f[0]], *f[1:3], None, f[4]) for f in more.faces]
    lit.shades = None
    say('triangles', sum(before.values()), '->', sum(b.triangles() for b in parts.values()), {k: b.triangles() for k, b in parts.items()})
    return parts


KIND = {'street': 'street', 'shade': 'shade', 'lamps': 'props', 'lit': 'lit', 'lit_flicker': 'lit', 'ground': 'ground', 'gate': 'gate',
        **{name: 'props' for name in LOOSE}}
PICTURES = {'street': ('street', 'grime', 0), 'shade': ('street', None, 0), 'props': ('street', None, 0), 'lit': ('street', None, 1.6), 'ground': ('ground', None, 0), 'gate': ('gate', None, 0)}


def hand_over(parts, work):
    """Blender objects with preview materials, then the plain .glb that stage_pack.mjs dresses."""
    mats, obs = {}, []
    for name, b in parts.items():
        kind = KIND.get(name, 'gate')
        if kind not in mats:
            atlas, grime, glow = PICTURES[kind]
            mats[kind] = bake.preview_material(kind, f'{work}/tex', atlas, grime, glow)
        ob = b.object(name, 1 if name == 'ground' else GRIME)
        ob.data.materials.append(mats[kind])
        for key, value in getattr(b, 'extras', {}).items():
            ob[key] = value
        obs.append(ob)
    bpy.ops.object.select_all(action='DESELECT')
    for ob in obs:
        ob.select_set(True)
    bpy.ops.export_scene.gltf(filepath=f'{work}/stage_plain.glb', export_format='GLB', use_selection=True, export_yup=True, export_apply=False,
                              export_texcoords=True, export_normals=True, export_tangents=False, export_materials='EXPORT', export_image_format='NONE',
                              export_vertex_color='NAME', export_vertex_color_name='Col', export_all_vertex_colors=False, export_extras=True,
                              export_animations=False, export_skins=False, export_morph=False, export_attributes=False)
    bpy.ops.wm.save_as_mainfile(filepath=f'{work}/blend/stage.blend')
    say('exported', f'{work}/stage_plain.glb')


def main():
    work = option('work')
    if not work:
        raise SystemExit(__doc__)
    only = set(str(option('only', 'bags,paint,shapes')).split(','))
    tex = f'{work}/tex'
    for d in (tex, f'{work}/blend', f'{work}/renders'):
        os.makedirs(d, exist_ok=True)
    for o in list(bpy.data.objects):
        bpy.data.objects.remove(o)
    if 'bags' in only:
        sandbag.make(tex, say_plain)
        say('sandbags simulated and baked')
    if 'paint' in only:
        paint(tex)
    if 'shapes' in only:
        hand_over(finish(shapes(tex), tex), work)
    say('done')


def say_plain(*a, **k):
    say(*a)


if __name__ == '__main__':
    main()
