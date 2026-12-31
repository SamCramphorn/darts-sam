# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only
"""Model-sheet pictures of the stage pieces: Cycles on the processor, small and quick."""
import math

import bpy


def game(x, y, z):
    return (x, -z, y)


def studio(sky=(0.30, 0.34, 0.40), sky_strength=0.7, sun=2.6, sun_from=(-6, 12, 14), warm=(1.0, 0.9, 0.78)):
    """An overcast sky and one soft sun, so shapes can be judged."""
    sc = bpy.context.scene
    sc.render.engine = 'CYCLES'
    sc.cycles.device = 'CPU'
    sc.world = sc.world or bpy.data.worlds.new('w')
    sc.world.use_nodes = True
    bg = next(n for n in sc.world.node_tree.nodes if n.type == 'BACKGROUND')
    bg.inputs[0].default_value = (*sky, 1)
    bg.inputs[1].default_value = sky_strength
    lamp = bpy.data.lights.new('sun', 'SUN')
    lamp.energy, lamp.angle, lamp.color = sun, 0.15, warm
    ob = bpy.data.objects.new('sun', lamp)
    sc.collection.objects.link(ob)
    aim(ob, sun_from, (0, 0, 0))
    sc.view_settings.view_transform = 'AgX'
    return ob


def aim(ob, at, to):
    from mathutils import Vector
    a, t = Vector(game(*at)), Vector(game(*to))
    ob.location = a
    ob.rotation_euler = (t - a).to_track_quat('-Z', 'Y').to_euler()


def shoot(path, at, to, fov=46, size=(960, 640), samples=24):
    """One picture from a point in the game's own space; fov is up and down, as in the game."""
    sc = bpy.context.scene
    cam = bpy.data.objects.get('cam')
    if not cam:
        cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam'))
        sc.collection.objects.link(cam)
    sc.camera = cam
    cam.data.sensor_fit = 'VERTICAL'
    cam.data.angle = math.radians(fov)
    aim(cam, at, to)
    sc.render.resolution_x, sc.render.resolution_y = size
    sc.render.resolution_percentage = 100
    sc.cycles.samples = samples
    sc.cycles.use_adaptive_sampling = True
    sc.cycles.max_bounces = 3
    sc.cycles.use_denoising = True
    sc.render.image_settings.file_format = 'PNG'
    sc.render.filepath = path
    bpy.ops.render.render(write_still=True)
    print('wrote', path)
