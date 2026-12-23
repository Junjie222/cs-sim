"""Builds the source-skybox layer of an installed CS2 map: the scenery behind the map (hills, houses, towers), which the game keeps in a small
map of its own. The renderer draws it with World detail on; the scene, the manifest and every other file of the pack stay as they are.

usage: python pack-source-skybox.py <game dir> <pack dir>... [--exporter <Source2Viewer-CLI>] [--work <dir>]

<game dir>   the `game` folder with csgo/maps/prefabs/**.vpk and csgo/pak01_dir.vpk
<pack dir>   an installed map: map-manifest.json and scene.glb
--work       where the exports go and are looked for (default build/counter-strike-export/skyboxes)

Which small map, and where it stands, comes from the map's own skybox_reference and that map's sky_camera.
Written to <pack>/source-skybox, first under a staging name and renamed when complete:
  skybox.json       the map it belongs to, placement, own fog, and size and SHA-256 of the scene (schema strafe-cs-source-skybox-1)
  skybox.glb        geometry only
  source-textures/  and source-light/   the same layers as a map's (pack-source-textures.py, pack-source-light.py), tied to skybox.glb
The layer names the SHA-256 of the pack's scene.glb: run the tool again when the scene is repacked. It only ever replaces its own folder.
"""
import argparse
import importlib.util
import json
import os
import shutil
import struct
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from map_entities import number, parse_entities, vector  # noqa: E402

SCHEMA = 'strafe-cs-source-skybox-1'
FOLDER = 'source-skybox'
SCENE_LIMIT = 64 << 20      # what the app accepts (src/located-pack.cjs)
RESERVE = 4 << 30
LIGHTMAP = 2048             # Ancient's is 8192 px, for hills far away
FOG = ('fogstart', 'fogend', 'fogmaxopacity', 'fogfalloffexponent', 'fogverticalexponent', 'fogstrength', 'fogstartheight', 'fogendheight', 'heightfog', 'fogcolor', 'StartDisabled')


class Stop(Exception):
    """A reason to give up on a map without leaving anything behind."""


def load(name):
    spec = importlib.util.spec_from_file_location(name.replace('-', '_'), HERE / f'{name}.py')
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def entities_of(path):
    return parse_entities(path.read_text(encoding='utf-8', errors='replace'))


def geometry_only(source, target):
    """The scene without its pictures: the texture layer has them."""
    data = source.read_bytes()
    size = struct.unpack_from('<I', data, 12)[0]
    doc, start = json.loads(data[20:20 + size]), 20 + size + 8
    for name in ('images', 'textures', 'samplers'):
        doc.pop(name, None)
    for material in doc.get('materials', []):
        for slot in ('normalTexture', 'occlusionTexture', 'emissiveTexture'):
            material.pop(slot, None)
        for slot in ('baseColorTexture', 'metallicRoughnessTexture'):
            material.get('pbrMetallicRoughness', {}).pop(slot, None)
        # An extension of a material only ever adds pictures here.
        material.pop('extensions', None)
    views, chunks, length, moved = [], [], 0, {}
    for accessor in doc['accessors']:
        old = accessor['bufferView']
        if old not in moved:
            view = dict(doc['bufferViews'][old])
            begin = start + view.get('byteOffset', 0)
            blob = data[begin:begin + view['byteLength']]
            view['byteOffset'] = length
            moved[old] = len(views)
            views.append(view)
            chunks.append(blob + bytes(-len(blob) % 4))
            length += len(chunks[-1])
        accessor['bufferView'] = moved[old]
    doc['bufferViews'], doc['buffers'] = views, [{'byteLength': length}]
    used = {name for material in doc.get('materials', []) for name in material.get('extensions', {})} | {'KHR_mesh_quantization'}
    for key in ('extensionsUsed', 'extensionsRequired'):
        if key in doc:
            doc[key] = [name for name in doc[key] if name in used]
            if not doc[key]:
                del doc[key]
    text = json.dumps(doc, separators=(',', ':')).encode()
    text += b' ' * (-len(text) % 4)
    with open(target, 'wb') as file:
        file.write(struct.pack('<4sII', b'glTF', 2, 12 + 8 + len(text) + 8 + length))
        file.write(struct.pack('<I4s', len(text), b'JSON') + text + struct.pack('<I4s', length, b'BIN\0'))
        for chunk in chunks:
            file.write(chunk)


def exported(game, prefab, work, exporter):
    """The Source2Viewer export of the small map and its entities, made when they are not there yet."""
    folder = work / 'maps' / prefab
    archive = game / 'csgo' / 'maps' / f'{prefab}.vpk'
    if not archive.is_file():
        raise Stop(f'{archive} is missing')
    scene, entities = folder / 'world.glb', folder / 'entities' / 'default_ents.vents'
    for wanted, stored, more in ((scene, 'world.vwrld_c', ['--gltf_export_format', 'glb', '--gltf_export_materials']), (entities, 'entities/default_ents.vents_c', [])):
        if wanted.is_file():
            continue
        if not exporter.is_file():
            raise Stop(f'{wanted} is missing, and so is the exporter {exporter}')
        work.mkdir(parents=True, exist_ok=True)
        subprocess.run([exporter, '-i', archive, '-f', f'maps/{prefab}/{stored}', '-d', '--threads', '2', *more, '-o', work], check=True, stdout=subprocess.DEVNULL)
        if not wanted.is_file():
            raise Stop(f'the exporter wrote no {wanted}')
    return scene, entities


def pack_map(game, pack, work, exporter, textures, light):
    manifest = json.loads((pack / 'map-manifest.json').read_text(encoding='utf-8-sig'))
    code, scene = manifest['codename'], light.file_sha256(pack / 'scene.glb')
    if manifest.get('scene', {}).get('sha256', scene).lower() != scene:
        raise Stop('scene.glb does not match map-manifest.json')
    listed = HERE.parents[1] / 'build' / 'counter-strike-export' / f'{code}-entities' / 'maps' / code / 'entities' / 'default_ents.vents'
    if not listed.is_file():
        raise Stop(f'{listed} is missing')
    reference = next((row for row in entities_of(listed) if row['classname'] == 'skybox_reference'), None)
    if not reference:
        raise Stop('the map has no 3D sky')
    prefab = reference['targetMapName'].removeprefix('maps/').removesuffix('.vmap')
    raw, entities = exported(game, prefab, work, exporter)
    rows = entities_of(entities)
    camera = next((row for row in rows if row['classname'] == 'sky_camera'), None)
    fog = next((row for row in rows if row['classname'] == 'env_gradient_fog' and row.get('StartDisabled') is not True), None)

    target = pack / FOLDER
    if target.exists():
        try:
            mine = json.loads((target / 'skybox.json').read_text(encoding='utf-8')).get('schema') == SCHEMA
        except (OSError, ValueError):
            mine = False
        if not mine:
            raise Stop(f'{target} exists and is not from this tool')
    if shutil.disk_usage(pack).free < RESERVE:
        raise Stop('less than 4 GiB would stay free on the disk')
    staging = target.with_name(f'{target.name}.staging-{os.getpid()}')
    staging.mkdir()
    try:
        # The same packer as the maps': it drops what the game never draws and marks the lightmap's coordinates.
        packed = staging / 'packed.glb'
        subprocess.run([sys.executable, HERE / 'pack-cs-map.py', raw, packed, '--keep-lightmap-uv', '--budget-mib', '60'], check=True, stdout=subprocess.DEVNULL)
        geometry_only(packed, staging / 'scene.glb')
        packed.unlink()
        own = light.file_sha256(staging / 'scene.glb')
        (staging / 'map-manifest.json').write_text(json.dumps({'codename': prefab, 'scene': {'sha256': own}}), encoding='utf-8')
        try:
            report = textures.pack_map(game / 'csgo', [], staging, raw, staging / 'source-textures', False, 8 << 30, RESERVE)
            lit = light.pack_map(game, staging, entities, staging / 'source-light', 128, LIGHTMAP)
        except (textures.Stop, light.Stop) as problem:
            raise Stop(str(problem)) from problem
        (staging / 'map-manifest.json').unlink()
        (staging / 'scene.glb').rename(staging / 'skybox.glb')
        size = (staging / 'skybox.glb').stat().st_size
        if size > SCENE_LIMIT:
            raise Stop(f'skybox.glb has {size >> 20} MiB, the app reads at most {SCENE_LIMIT >> 20}')
        (staging / 'skybox.json').write_text(json.dumps({
            'schema': SCHEMA, 'map': code, 'scene': scene, 'prefab': prefab, 'glb': {'file': 'skybox.glb', 'bytes': size, 'sha256': own},
            'origin': vector(camera, 'origin') if camera else [0, 0, 0], 'scale': number(camera, 'scale', 1) or 1 if camera else 1,
            'reference': vector(reference, 'origin'), **({'fog': {key: fog[key] for key in FOG if key in fog}} if fog else {}),
        }, indent=1), encoding='utf-8', newline='\n')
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
    total = sum(path.stat().st_size for path in target.rglob('*') if path.is_file())
    return {'map': code, 'prefab': prefab, 'MiB': round(total / 2 ** 20, 1), 'glb MiB': round(size / 2 ** 20, 1), 'materials': report['materials'], 'drawn': report['rows'],
            'left out': report['skipped'], 'volumes': lit['volumes'], 'own fog': bool(fog)}


def main():
    build = HERE.parents[1] / 'build' / 'counter-strike-export'
    parser = argparse.ArgumentParser(description=__doc__.split('\n\n')[0], formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('game', type=Path)
    parser.add_argument('packs', type=Path, nargs='+')
    parser.add_argument('--work', type=Path, default=build / 'skyboxes')
    parser.add_argument('--exporter', type=Path, default=build / 'source2viewer-cli' / 'Source2Viewer-CLI.exe')
    options = parser.parse_args()
    textures, light = load('pack-source-textures'), load('pack-source-light')
    failed = False
    for pack in options.packs:
        try:
            print(json.dumps(pack_map(options.game.resolve(), pack, options.work.resolve(), options.exporter, textures, light)), flush=True)
        except Stop as problem:
            failed = True
            print(f'{pack.name}: {problem}', file=sys.stderr)
    return 1 if failed else 0


if __name__ == '__main__':
    sys.exit(main())
