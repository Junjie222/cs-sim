"""Builds the source-light layer of an installed CS2 map: the game's own baked light, exactly as the map file stores it. The renderer
reads it together with source-textures (World detail); the scene, the manifest and every other file of the pack stay as they are.

usage: python pack-source-light.py <game dir> <pack dir>... [--entities <default_ents.vents>] [--out <dir>] [--cubes 128]

<game dir>   the `game` folder with csgo/maps/<code>.vpk
<pack dir>   an installed map: map-manifest.json and scene.glb
--entities   the map's entities from Source2Viewer-CLI (default build/counter-strike-export/<code>-entities/maps/<code>/entities/default_ents.vents)
--cubes      largest cubemap face in pixels (the game stores 256; reflections on a map's surfaces are rough, and 128 takes a quarter)

Written to <pack>/source-light, first under a staging name and renamed when complete:
  light.json          size, format and SHA-256 of the other files, and the light volumes (schema strafe-cs-native-light-1)
  irradiance.bin      BC6H lightmap of sky and bounce light
  directional.bin     which way that light comes from, and how much of it from everywhere
  shadows.bin         what the sun (red) and the stationary lights (green to alpha) reach
  probes.bin          BC6H 3D atlas of the light probe volumes: six directions, stacked in depth
  cubemaps.bin        BC6H cubemap faces as a 2D array, cube after cube
Each file holds the mips largest first. The layer names the SHA-256 of scene.glb, so a repacked scene drops it: run the tool again then.
It only ever replaces its own folder. Needs lz4.
"""
import argparse
import hashlib
import json
import os
import shutil
import struct
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from map_entities import number, parse_entities, rotation, vector  # noqa: E402
from source2 import Texture, Vpk, resource_blocks  # noqa: E402

SCHEMA = 'strafe-cs-native-light-1'
FOLDER = 'source-light'
FILE_LIMIT = 128 << 20      # what the app accepts (src/located-pack.cjs)
RESERVE = 4 << 30
LUMA = (0.2125, 0.7154, 0.0721)
VOLUMES = {'env_combined_light_probe_volume', 'env_light_probe_volume', 'env_cubemap_box'}
BLOCK = {'bc1': 8, 'bc4': 8, 'bc5': 16, 'bc6h': 16, 'bc7': 16}


class Stop(Exception):
    """A reason to give up on a map without leaving anything behind."""


def file_sha256(path):
    with open(path, 'rb') as file:
        return hashlib.file_digest(file, 'sha256').hexdigest()


def radiance_coefficients(data):
    """The spherical harmonics a compiled cubemap carries: 27 floats per cube, red's nine first. Empty when it has none."""
    start = resource_blocks(data)['DATA'][0]
    _, extra_offset, extra_count = struct.unpack_from('<III', data, start + 28)
    for index in range(extra_count):
        row = start + 32 + extra_offset + index * 12
        kind, offset, _ = struct.unpack_from('<III', data, row)
        if kind == 5:
            body = row + 4 + offset
            at, count = struct.unpack_from('<II', data, body)
            return struct.unpack_from(f'<{count}f', data, body + at)
    return ()


def turn(matrix, point):
    return [sum(matrix[row][column] * point[column] for column in range(3)) for row in range(3)]


def normalization(coefficients, cube, matrix):
    """The brightness a cubemap was taken in, as four factors for a dot with (normal, 1). A port of ValveResourceFormat's
    SceneEnvMap.CalculateNormalizationSH (MIT)."""
    if cube < 0 or (cube + 1) * 27 > len(coefficients):
        return [0, 0, 0, 0]
    rows = coefficients[cube * 27:(cube + 1) * 27]
    luma = [sum(rows[channel * 9 + band] * LUMA[channel] for channel in range(3)) for band in range(4)]
    constant = luma[0] * 0.282095
    if constant <= 0:
        return [0, 0, 0, 0.01]
    # The linear band is stored y, z, x, with y and x of opposite sign to the normal's axes.
    linear = turn(matrix, [-luma[3] * 0.325735, -luma[1] * 0.325735, luma[2] * 0.325735])
    length = sum(value * value for value in (*linear, constant)) ** 0.5
    scale = min(constant * 0.99 / length, 1)
    return [value * scale for value in linear] + [constant]


def key(entity, name):
    """A number under a key whose axis letter some maps write in capitals (light_probe_atlas_Y)."""
    return int(number(entity, name) or number(entity, name[:-1] + name[-1].upper()))


def light_volumes(entities, coefficients, cubes, atlas):
    """The box volumes in the order the game reads them: indoor level first, then the smaller box."""
    volumes = []
    for entity in entities:
        kind = entity['classname']
        if kind not in VOLUMES or entity.get('StartDisabled') is True:
            continue
        low, high = vector(entity, 'box_mins'), vector(entity, 'box_maxs')
        size = [high[axis] - low[axis] for axis in range(3)]
        if min(size) <= 0:
            continue
        matrix, origin = rotation(vector(entity, 'angles')), vector(entity, 'origin')
        inverse = [[matrix[row][column] for row in range(3)] for column in range(3)]
        moved = turn(inverse, origin)
        grid, offset = ([key(entity, f'light_probe_{name}_{axis}') for axis in 'xyz'] for name in ('size', 'atlas'))
        probes = kind != 'env_cubemap_box' and atlas and min(grid) > 0 and all(offset[axis] + grid[axis] <= atlas[axis] for axis in range(3))
        # A map's own picture in place of the baked cube is not part of the array.
        own = kind != 'env_light_probe_volume' and entity.get('cubemaptexture') and not entity.get('customcubemaptexture')
        cube = int(number(entity, 'array_index', -1)) if own else -1
        cube = cube if 0 <= cube < cubes else -1
        if not probes and cube < 0:
            continue
        # Without a cubemap a probe volume ends at its box; the others fade out towards it.
        fade = [0, 0, 0] if kind == 'env_light_probe_volume' else vector(entity, 'edge_fade_dists')
        boxed = 'boxproject_mins' in entity and 'boxproject_maxs' in entity
        volumes.append({
            'level': int(number(entity, 'indoor_outdoor_level')), 'space': size[0] * size[1] * size[2],
            'worldToLocal': [round(value, 6) for row in range(3) for value in (*inverse[row], -moved[row])],
            'mins': low, 'maxs': high, 'edgeFade': fade,
            **({'boxMins': vector(entity, 'boxproject_mins'), 'boxMaxs': vector(entity, 'boxproject_maxs')} if boxed else {}),
            **({'atlasOffset': offset, 'probeSize': grid} if probes else {}), 'cube': cube,
            'sh': [round(value, 6) for value in normalization(coefficients, cube, matrix)],
        })
    volumes.sort(key=lambda row: (-row['level'], row['space'], row['cube']))
    return [{name: value for name, value in row.items() if name != 'space'} for row in volumes]


def write_levels(texture, path, largest=None):
    """The texture's mips, largest first, in one file. Returns its entry for light.json."""
    if texture.encoding not in BLOCK:
        raise Stop(f'{path.name}: cannot use {texture.encoding}')
    # A lightmap without mips (Ancient's sky) keeps the one size it has.
    levels = texture.levels(largest) or texture.levels(None)[-1:]
    # Mips below one block add nothing, and a texture's storage has at most this many levels.
    levels = [level for index, level in enumerate(levels) if index == 0 or min(level[0], level[1]) >= 4]
    digest, size = hashlib.sha256(), 0
    with open(path, 'wb') as file:
        for _, _, data in levels:
            file.write(data)
            digest.update(data)
            size += len(data)
    if size > FILE_LIMIT:
        raise Stop(f'{path.name} has {size >> 20} MiB, the app reads at most {FILE_LIMIT >> 20}')
    layers = max(1, texture.depth) * (6 if texture.flags & 0x10 else 1)
    return {'file': path.name, 'bytes': size, 'sha256': digest.hexdigest(), 'format': texture.encoding, 'width': levels[0][0], 'height': levels[0][1],
            'depth': layers, 'mips': len(levels)}


def pack_map(game, pack, entities, out, face, lightmap=None):
    manifest = json.loads((pack / 'map-manifest.json').read_text(encoding='utf-8-sig'))
    code, scene = manifest['codename'], file_sha256(pack / 'scene.glb')
    if manifest.get('scene', {}).get('sha256', scene).lower() != scene:
        raise Stop('scene.glb does not match map-manifest.json')
    archive = game / 'csgo' / 'maps' / f'{code}.vpk'
    entities = entities or Path('build/counter-strike-export') / f'{code}-entities' / 'maps' / code / 'entities' / 'default_ents.vents'
    for needed in (archive, entities):
        if not needed.is_file():
            raise Stop(f'{needed} is missing')
    target = out or pack / FOLDER
    if target.exists():
        try:
            mine = json.loads((target / 'light.json').read_text(encoding='utf-8')).get('schema') == SCHEMA
        except (OSError, ValueError):
            mine = False
        if not mine:
            raise Stop(f'{target} exists and is not from this tool')
    if shutil.disk_usage(target.parent).free < RESERVE:
        raise Stop('less than 4 GiB would stay free on the disk')
    staging = target.with_name(f'{target.name}.staging-{os.getpid()}')
    staging.mkdir(parents=True)
    source = Vpk(archive)
    try:
        def texture(name):
            path = f'maps/{code}/{name}.vtex_c'
            return Texture(source.read(path)) if path in source else None
        files, needed = {}, {'irradiance': 'lightmaps/irradiance', 'directional': 'lightmaps/directional_irradiance', 'shadows': 'lightmaps/direct_light_shadows'}
        for name, stored in needed.items():
            found = texture(stored)
            if not found:
                raise Stop(f'the map has no {stored}')
            files[name] = write_levels(found, staging / f'{name}.bin', lightmap)
        coefficients, cubes, atlas = (), 0, None
        found = texture('lightmaps/env_light_probe_volume_atlas')
        if found and found.depth % 6 == 0:
            files['probes'] = write_levels(found, staging / 'probes.bin')
            atlas = (found.width, found.height, found.depth // 6)
        found = texture('cubemaps/env_cubemap_array')
        if found and found.flags & 0x10:
            files['cubemaps'] = write_levels(found, staging / 'cubemaps.bin', face)
            coefficients, cubes = radiance_coefficients(found.data), max(1, found.depth)
        volumes = light_volumes(parse_entities(entities.read_text(encoding='utf-8', errors='replace')), coefficients, cubes, atlas)
        text = json.dumps({'schema': SCHEMA, 'map': code, 'scene': scene, 'files': files, 'volumes': volumes}, separators=(',', ':'), allow_nan=False)
        (staging / 'light.json').write_text(text, encoding='utf-8', newline='\n')
        old = target.with_name(f'{target.name}.old-{os.getpid()}')
        if target.exists():
            target.rename(old)
        try:
            staging.rename(target)
        except OSError:
            if old.exists():
                old.rename(target)
            raise
        if old.exists():
            shutil.rmtree(old)
    except BaseException:
        shutil.rmtree(staging, ignore_errors=True)
        raise
    finally:
        source.close()
    return {'map': code, 'folder': str(target), 'MiB': {name: round(row['bytes'] / 2 ** 20, 1) for name, row in files.items()}, 'volumes': len(volumes),
            'with probes': sum('probeSize' in row for row in volumes), 'with a cubemap': sum(row['cube'] >= 0 for row in volumes)}


def main():
    parser = argparse.ArgumentParser(description=__doc__.split('\n\n')[0], formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('game', type=Path)
    parser.add_argument('packs', type=Path, nargs='+')
    parser.add_argument('--entities', type=Path)
    parser.add_argument('--out', type=Path)
    parser.add_argument('--cubes', type=int, default=128)
    options = parser.parse_args()
    if len(options.packs) > 1 and (options.entities or options.out):
        parser.error('--entities and --out take one pack')
    failed = False
    for pack in options.packs:
        try:
            print(json.dumps(pack_map(options.game, pack, options.entities, options.out, options.cubes)))
        except Stop as problem:
            failed = True
            print(f'{pack.name}: {problem}', file=sys.stderr)
    return 1 if failed else 0


if __name__ == '__main__':
    sys.exit(main())
