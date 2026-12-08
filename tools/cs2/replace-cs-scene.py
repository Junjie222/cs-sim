"""Swap an installed map pack's scene for a newly packed one and add its baked lighting, keeping everything else.

usage: python replace-cs-scene.py <pack dir> <prepared dir>

For hand-built packs such as de_mirage, whose manifest carries layers install-cs-map.py does not write (collision,
entities, breakable props). <prepared dir> holds scene.glb from pack-cs-map.py --keep-lightmap-uv and, optionally,
baked-irradiance.png from bake-lightmap.py and sky-panorama.png from bake-sky.py. Every layer file that pins the old
scene hash (sites, traversal, props) is re-pinned to the new one, the stale irradiance layer is dropped, and the
previous manifest and scene are kept beside the new ones as *.before-baked-lighting.
"""
import hashlib
import json
import os
import shutil
import sys
from pathlib import Path

pack, prepared = map(Path, sys.argv[1:3])
manifest_path = pack / 'map-manifest.json'
manifest = json.loads(manifest_path.read_text(encoding='utf-8-sig'))
old_hash = manifest['scene']['sha256']


def digest(path):
    with path.open('rb') as file:
        return hashlib.file_digest(file, 'sha256').hexdigest()


def place(relative, source=None, payload=None):
    dest = pack / relative
    dest.parent.mkdir(parents=True, exist_ok=True)
    staging = dest.with_name(dest.name + '.staging')
    staging.unlink(missing_ok=True)
    if payload is not None:
        staging.write_text(json.dumps(payload, separators=(',', ':')), encoding='utf-8')
    else:
        shutil.copyfile(source, staging)
    os.replace(staging, dest)
    return {'file': relative, 'sha256': digest(dest)}


new_scene = prepared / 'scene.glb'
if digest(new_scene) == old_hash:
    raise SystemExit('The prepared scene is already installed.')
backup = pack / 'map-manifest.before-baked-lighting.json'
if not backup.exists():
    shutil.copyfile(manifest_path, backup)
scene_file = pack / manifest['scene']['file']
scene_backup = scene_file.with_name(scene_file.stem + '.before-baked-lighting.glb')
if not scene_backup.exists():
    os.link(scene_file, scene_backup)

manifest['scene'] = place(manifest['scene']['file'], new_scene)
repinned = []
for name, layer in list(manifest['layers'].items()):
    path = pack / layer['file']
    if path.suffix != '.json':
        continue
    data = json.loads(path.read_text(encoding='utf-8-sig'))
    if isinstance(data, dict) and data.get('scene') == old_hash:
        data['scene'] = manifest['scene']['sha256']
        manifest['layers'][name] = {**layer, **place(layer['file'], payload=data)}
        repinned.append(name)
# The older irradiance layer never lined up with the exported coordinates; the app no longer reads it.
manifest['layers'].pop('irradiance', None)
baked = prepared / 'baked-irradiance.png'
if baked.exists():
    manifest['layers']['baked_lighting'] = place('source-lighting/baked-irradiance.png', baked)
panorama = prepared / 'sky-panorama.png'
if panorama.exists():
    manifest['layers']['sky_panorama'] = place('source-sky/sky-panorama.png', panorama)
staging = pack / 'map-manifest.json.staging'
staging.write_text(json.dumps(manifest, indent=2), encoding='utf-8')
os.replace(staging, manifest_path)
print(json.dumps({'pack': str(pack), 'scene': manifest['scene']['sha256'], 'repinned': repinned,
                  'layers': sorted(manifest['layers'])}))
