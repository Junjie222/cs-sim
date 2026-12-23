"""Converts a CS:GO map to the files tools/cs2/install-cs-map.py makes a cs-sim map pack of.

usage: python convert-map.py <csgo folder> <map> <codename> <prepared folder> [--cache <folder>] [--bsp <file>]

<csgo folder> is the depot's csgo folder (maps/<map>.bsp, pak01_dir.vpk and its archives). It writes scene.glb,
baked-lighting-layers/, sky-panorama.png, environment.json, player-clips.json, physics-ladders.json and report.json (what
is missing or left out). Nothing is invented: a texture the game files lack leaves its material in the average colour the
map compiler recorded for it, and the report names it. Exit code 3 means archives are still missing.
"""
import argparse
import json
import os
import re
import sys
import time
from pathlib import Path

import numpy as np

import environment
import vbsp
import windows
from ambient import ambient_grid
from breakables import write_breakables
from collision import SOLID_ENTITIES, Collision
from exposure import ROOM, exposure_grid, map_exposure
from geometry import Skybox, Surfaces, Transform
from glb import Glb
from lightmap import Atlas
from materials import Materials
from prop_lamps import prop_lamps
from prop_paint import prop_paint
from props import PROP_CLASSES, SKIPPED_MODELS, Props
from ropes import add_ropes
from vpkfile import GameFiles, Vpk

# Brush entities a round shows. Triggers, clips, area portals and the rest have no drawn faces or no place in it.
SHOWN = SOLID_ENTITIES | {'func_illusionary', 'func_rotating', 'func_door_rotating', 'func_water', 'func_water_analog',
                          'func_conveyor', 'func_wall_toggle', 'func_ladder', 'func_occluder_dummy'}
THROUGH = {'func_illusionary', 'func_rotating', 'func_door_rotating', 'func_door', 'func_water', 'func_water_analog', 'func_ladder'}


def value(row, key, default='0'):
    return str(vbsp.first(row.get(key, default)))


def number(row, key, default=0.0):
    try:
        return float(value(row, key, str(default)) or default)
    except ValueError:
        return default


def brush_entities(bsp):
    """(row, model number, transform, solid) of every brush entity to draw, doors standing open."""
    for row in bsp.entities:
        kind, model = value(row, 'classname', ''), value(row, 'model', '')
        if kind not in SHOWN or not re.fullmatch(r'\*\d+', model):
            continue
        if number(row, 'rendermode') == 10 or number(row, 'startdisabled') == 1:
            continue
        origin, angles = vbsp.vector(row, 'origin'), vbsp.vector(row, 'angles')
        model = int(model[1:])
        solid = kind not in THROUGH and number(row, 'solidity') != 1
        if kind == 'func_breakable' and number(row, 'material') != 0:
            # Boards, vent covers and grates are there to be broken: breakables.py gives them their boxes until they are.
            solid = False
        if kind == 'func_door_rotating':
            flags = int(number(row, 'spawnflags'))
            axis = 2 if flags & 64 else 0 if flags & 128 else 1
            angles = angles + np.eye(3)[axis] * number(row, 'distance', 90) * (-1 if flags & 2 else 1)
        elif kind == 'func_door':
            turn = vbsp.vector(row, 'movedir')
            p, y = np.radians(turn[0]), np.radians(turn[1])
            way = np.array([np.cos(p) * np.cos(y), np.cos(p) * np.sin(y), -np.sin(p)])
            size = bsp.models[model]['max'] - bsp.models[model]['min'] - 2
            if not int(number(row, 'spawnflags')) & 1:
                origin = origin + way * max(0.0, float(np.abs(way) @ size) - number(row, 'lip'))
        yield row, model, Transform(origin, angles), solid


def wanted_files(bsp, files, materials):
    """What the map reads from the archives, so prefetch can sweep the disk once: models first, then their textures."""
    names = set()
    version, data = bsp.game_lumps().get('sprp', (0, b''))
    if len(data):
        names.update(vbsp.parse_static_props(version, data)[0])
    for row in bsp.entities:
        model = value(row, 'model', '').lower().replace('\\', '/')
        if value(row, 'classname', '') in PROP_CLASSES and model.endswith('.mdl') and not SKIPPED_MODELS.search(model):
            names.add(model)
    return names


def prefetch(vpk, bsp, files, materials):
    from studiomdl import Model
    models = wanted_files(bsp, files, materials)
    paths = [stem + end for stem in (name[:-4] for name in models) for end in ('.mdl', '.vvd', '.dx90.vtx', '.phy')
             if stem + end not in bsp.pak]
    missing = vpk.prefetch(paths)
    wanted = set(bsp.material_names)
    wanted.update(value(row, 'texture', '').lower().replace('\\', '/') for row in bsp.entities if value(row, 'classname', '') == 'infodecal')
    for name in models:
        data = files.read(name)
        if data is not None:
            try:
                model = Model(data)
            except (ValueError, IndexError):
                continue
            for index in range(len(model.materials)):
                wanted.update(path for path in model.material_paths(index) if f'materials/{path}.vmt' in files)
    textures = set()
    for name in wanted:
        if not name or name.startswith('tools/'):
            continue
        source = materials.load(name)
        for key in ('$basetexture', '$basetexture2', '$basetexture3', '$basetexture4', '$bumpmap', '$normalmap', '$selfillummask'):
            texture = source.texture(key)
            if texture and f'materials/{texture}.vtf' not in bsp.pak:
                textures.add(f'materials/{texture}.vtf')
        if windows.wanted(name, source):
            shown = [source.texture(key) for key in ('$envmap', '$envmapmask')]
            textures.update(file for file in (f'materials/{texture}{end}' for texture in shown if texture for end in ('.vtf', '.hdr.vtf'))
                            if file not in bsp.pak and file in files)
    return missing + vpk.prefetch(textures)


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('game', type=Path)
    parser.add_argument('map')
    parser.add_argument('codename')
    parser.add_argument('prepared', type=Path)
    parser.add_argument('--cache', type=Path)
    parser.add_argument('--bsp', type=Path, help='a copy of the map on a faster disk')
    args = parser.parse_args()
    began = time.time()

    def log(text):
        print(f'[{time.time() - began:6.1f}s] {text}', flush=True)

    bsp = vbsp.Bsp(args.bsp or args.game / 'maps' / f'{args.map}.bsp')
    vpk = Vpk(args.game / 'pak01_dir.vpk', cache=args.cache)
    files = GameFiles(bsp.pak, vpk)
    args.prepared.mkdir(parents=True, exist_ok=True)
    glb = Glb(args.prepared / 'scene.glb')
    materials = Materials(files, glb)
    materials.reflectivity = {name: tuple(float(v) for v in row['reflectivity']) for name, row in zip(bsp.material_names, bsp.texdata)}
    log(f'{args.map}: VBSP {bsp.version}, {len(bsp.faces)} faces, {len(bsp.pak.entries)} packed files, sun share {bsp.sun_share}')
    missing = prefetch(vpk, bsp, files, materials)
    log(f'archives read, {missing} files not there')
    if files.unavailable or missing:
        for line in sorted(files.unavailable)[:20]:
            print('  ', line)

    sun = environment.find_sun(bsp.entities)
    cameras = [row for row in bsp.entities if value(row, 'classname', '') == 'sky_camera']
    sky = Skybox(bsp, cameras[0]) if cameras else None
    spawns = [vbsp.vector(row, 'origin') for row in bsp.entities if value(row, 'classname', '') in
              ('info_player_terrorist', 'info_player_counterterrorist')]
    if sky and any(sky.contains(point) for point in spawns):
        log('the sky camera stands in the map itself; no 3D skybox')
        sky = None
    atlas = Atlas(sun['linear'] if sun else np.zeros(3))
    surfaces = Surfaces(bsp, materials, atlas, sky)
    surfaces.sun_direction = sun['direction'] if sun else None
    surfaces.reserve_black()
    surfaces.add_model(0)
    log(f'world: {surfaces.stats}')
    collision = Collision(bsp, glb)
    outside = (lambda brush: sky.contains((brush.low + brush.high) / 2)) if sky else None
    collision.add_brushes(bsp.models[0]['head'], skip=outside)
    collision.add_displacements(surfaces, sky)
    shown = {}
    for row, model, transform, solid in brush_entities(bsp):
        surfaces.add_model(model, transform, tag='brush')
        collision.add_brushes(bsp.models[model]['head'], transform, solid=solid)
        shown[value(row, 'classname', '')] = shown.get(value(row, 'classname', ''), 0) + 1
    for row in bsp.entities:
        # Clips that a brush entity carries (func_brush of toolsplayerclip and the like) are covered above; ladders are world brushes.
        if value(row, 'classname', '') == 'func_ladder' and re.fullmatch(r'\*\d+', value(row, 'model', '')):
            collision.add_brushes(bsp.models[int(value(row, 'model')[1:])]['head'], Transform(vbsp.vector(row, 'origin')), solid=False)
    surfaces.add_overlays()
    for row in bsp.entities:
        if value(row, 'classname', '') == 'infodecal' and value(row, 'texture', ''):
            surfaces.add_decal(vbsp.vector(row, 'origin'), value(row, 'texture'))
    log(f'brush entities {shown}, {surfaces.stats}')
    props = Props(bsp, files, materials, glb, sun, sky)
    props.add_static()
    log(f'static props: {props.stats}')
    props.add_entities(bsp.entities)
    log(f'ropes: {add_ropes(bsp.entities, materials, props, glb, sky)}')
    collision.add_props(props.placed)
    collision.emit()
    log(f'props: {props.stats}, collision {collision.stats}')
    atlas.pack()
    log(f'lightmap atlas {atlas.width} x {atlas.height}, {len(atlas.charts)} charts')
    surfaces.emit(glb)
    corner = bsp.models[0]['min'].astype(np.float64)
    from geometry import to_scene
    for name in materials.carriers():
        spot = to_scene(corner) + np.array([[0, 0, 0], [0, 0, 0.01], [0.01, 0, 0]])
        glb.node('layer_carrier', mesh=glb.mesh('layer_carrier', [glb.primitive(
            spot, np.array([0, 1, 2]), np.tile([0, 1.0, 0], (3, 1)), np.zeros((3, 2)), materials.carrier(name))]))
    direction = sun['direction'] if sun else np.array([0.3, 0.3, 0.9])
    glb.sun(direction[[1, 2, 0]])
    scene = glb.save()
    log(f'scene.glb {scene}')
    write_breakables(bsp, files, args.prepared / 'scene.glb', args.codename, args.prepared / 'source-props', log)

    brightness = sun['brightness'] if sun else 1.0
    shade = atlas.save(args.prepared / 'baked-lighting-layers', brightness)
    document = environment.environment(args.codename, bsp.entities, files, sun, shade)
    limits = environment.exposure_range(bsp.entities)
    name = value(bsp.entities[0], 'skyname', '').lower()
    light = environment.sky_light(files, name) if name else None
    nav = args.game / 'maps' / f'{args.map}.nav'
    exposure = map_exposure(bsp, limits, light, nav.read_bytes() if nav.exists() else None)
    if exposure:
        document['tonemapControllers'][0].update(minexposure=exposure, maxexposure=exposure, autoexposuremin=limits[0], autoexposuremax=limits[1])
    ambient = ambient_grid(bsp, nav.read_bytes() if nav.exists() else None)
    if ambient:
        document['ambient'] = ambient
    if materials.unfogged:
        document['noFog'] = sorted(materials.unfogged)
    lamps = prop_lamps(bsp, files, args.prepared / 'scene.glb')
    if lamps:
        document['lamps'] = lamps
    paint = prop_paint(bsp, files)
    if paint:
        document['paint'] = paint
    eye = exposure_grid(bsp, files, limits, light, nav.read_bytes() if nav.exists() else None, ROOM - len(json.dumps(document, separators=(',', ':'))))
    if eye:
        document['eye'] = eye
    glass = windows.windows(bsp, files, args.prepared / 'scene.glb', windows.room_in(document), log)
    if glass:
        document['windows'] = glass
    (args.prepared / 'environment.json').write_text(json.dumps(document, separators=(',', ':')), encoding='utf-8')
    picture = environment.panorama(light, exposure or 1.0, environment.color_correction(bsp.entities, files)) if light is not None else None
    target = args.prepared / 'sky-panorama.png'
    target.unlink(missing_ok=True)
    if picture:
        picture.save(target, optimize=True)
        if target.stat().st_size > 8 * 1024 ** 2:
            picture.resize((1024, 512)).save(target, optimize=True)
    walls = collision.clip_walls()
    (args.prepared / 'player-clips.json').write_text(json.dumps(walls, separators=(',', ':')), encoding='utf-8')
    (args.prepared / 'physics-ladders.json').write_text(json.dumps(collision.ladder_boxes()), encoding='utf-8')
    report = {
        'map': args.map, 'codename': args.codename, 'seconds': round(time.time() - began, 1), 'scene': scene,
        'surfaces': surfaces.stats, 'brushEntities': shown, 'props': props.stats, 'collision': collision.stats,
        'atlas': [atlas.width, atlas.height], 'exposure': exposure, 'sky': name if picture else None,
        'clips': len(walls), 'ladders': len(collision.ladders),
        'missing': {'materials': sorted(materials.missing_materials), 'textures': sorted(materials.missing_textures),
                    'models': sorted(props.missing), 'archives': sorted(files.unavailable)},
        'leftOut': {why: sorted(names) for why, names in materials.dropped.items()},
        'propsWithoutBakedLight': props.unlit,
    }
    (args.prepared / 'report.json').write_text(json.dumps(report, indent=1), encoding='utf-8')
    log(f'done: missing {({key: len(rows) for key, rows in report["missing"].items()})}, sky {report["sky"]}, exposure {exposure}')
    return 3 if files.unavailable else 0


if __name__ == '__main__':
    code = main()
    sys.stdout.flush()
    # Everything is on disk: giving a map's memory back piece by piece takes half a minute on a PC that is short of it.
    os._exit(code)
