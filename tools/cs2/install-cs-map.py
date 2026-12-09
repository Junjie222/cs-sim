"""Install a packed CS2 map as a cs-sim map pack.

usage: python install-cs-map.py <prepared-dir> <entities.vents> <maps-root> <codename> <display name> <source vpk>

<prepared-dir> holds scene.glb from pack-cs-map.py and, when present, traversal.json from derive-ladders.mjs,
baked-irradiance.png from bake-lightmap.py (for a scene that keeps its lightmap coordinates), sky-panorama.png
from bake-sky.py, environment.json from write-environment.mjs and baked-lighting-layers/ from bake-lightmap.py
--layers (the CS2-fidelity sun shadow and RGBM irradiance, with their descriptor pinned in the manifest). The CS2 armory, weapon audio and team models are
shared with the installed de_mirage pack through hard links, so they cost no extra space.
"""
import hashlib
import json
import math
import os
import re
import shutil
import sys
from pathlib import Path

prepared, entities_path, maps_root, codename, display_name, source_vpk = sys.argv[1:7]
prepared, maps_root, source_vpk = Path(prepared), Path(maps_root), Path(source_vpk)
pack = maps_root / codename
mirage = maps_root / 'de_mirage'
mirage_manifest = json.loads((mirage / 'map-manifest.json').read_text(encoding='utf-8-sig'))
pack.mkdir(parents=True, exist_ok=True)


def digest(path):
    with path.open('rb') as file:
        return hashlib.file_digest(file, 'sha256').hexdigest()


def place(relative, source=None, payload=None, link=False):
    dest = pack / relative
    dest.parent.mkdir(parents=True, exist_ok=True)
    staging = dest.with_name(dest.name + '.staging')
    staging.unlink(missing_ok=True)
    if payload is not None:
        staging.write_text(json.dumps(payload, separators=(',', ':')), encoding='utf-8')
    elif link:
        os.link(source, staging)
    else:
        shutil.copyfile(source, staging)
    os.replace(staging, dest)
    return {'file': relative, 'sha256': digest(dest)}


def game(point):
    """Source (x, y, z up) in inches to the scene frame (y, z, x) in metres, as the exporter writes it."""
    x, y, z = point
    return [round(v * 0.0254, 4) for v in (y, z, x)]


def yaw(degrees):
    angle = math.radians(degrees - 180)
    return round(math.atan2(math.sin(angle), math.cos(angle)), 6)


# Spawns from the entity lump.
text = entities_path.read_text(encoding='utf-8', errors='replace') if isinstance(entities_path, Path) else Path(entities_path).read_text(encoding='utf-8', errors='replace')
spawns = {'t': [], 'ct': []}
for block in re.split(r'\n====\d+====\n', text):
    classname = re.search(r'^classname\s+"([^"]+)"', block, re.M)
    if not classname or classname[1] not in ('info_player_terrorist', 'info_player_counterterrorist'):
        continue
    if re.search(r'^enabled\s+false', block, re.M):
        continue
    origin = [float(v) for v in re.search(r'^origin\s+\[([^\]]+)\]', block, re.M)[1].split(',')]
    angles = [float(v) for v in re.search(r'^angles\s+\[([^\]]+)\]', block, re.M)[1].split(',')]
    priority = int((re.search(r'^priority\s+(-?\d+)', block, re.M) or [0, 0])[1])
    side = 't' if classname[1] == 'info_player_terrorist' else 'ct'
    x, y, z = game(origin)
    spawns[side].append((priority, {'x': x, 'y': y, 'z': z, 'yaw': yaw(angles[1])}))
teams = {side: [point for _, point in sorted(rows, key=lambda row: row[0])][:12] for side, rows in spawns.items()}
assert all(len(rows) >= 5 for rows in teams.values()), {side: len(rows) for side, rows in teams.items()}

# Scene and lighting first: the site and traversal layers are pinned to the scene hash.
scene = place('scene.glb', prepared / 'scene.glb')
sites = {
    'scene': scene['sha256'],
    'teams': teams,
    'checkpoints': [
        {'id': 'spawn', 'name': 'T Spawn', **{k: teams['t'][0][k] for k in 'xyz'}},
        {'id': 'ct-start', 'name': 'CT Spawn', **{k: teams['ct'][0][k] for k in 'xyz'}},
    ],
}
layers = {'source_sites': place('source-sites/sites.json', payload=sites)}
traversal = prepared / 'traversal.json'
if traversal.exists():
    data = json.loads(traversal.read_text(encoding='utf-8'))
    data['scene'] = scene['sha256']
    layers['source_traversal'] = place('source-traversal/traversal.json', payload=data)
# The baked-lighting atlas from bake-lightmap.py, for a scene packed with --keep-lightmap-uv.
baked = prepared / 'baked-irradiance.png'
if baked.exists():
    layers['baked_lighting'] = place('source-lighting/baked-irradiance.png', baked)
# The sky panorama from bake-sky.py.
panorama = prepared / 'sky-panorama.png'
if panorama.exists():
    layers['sky_panorama'] = place('source-sky/sky-panorama.png', panorama)
# The environment layer (light_environment, sky, fog, exposure, tone curve and LUT) from write-environment.mjs.
environment = prepared / 'environment.json'
if environment.exists():
    layers['source_environment'] = place('source-environment/environment.json', environment)

# The CS2-fidelity baked-lighting layers (bake-lightmap.py --layers): the files, then their descriptor, pinned to the scene.
baked_layers = prepared / 'baked-lighting-layers'
if (baked_layers / 'baked-lighting-meta.json').exists():
    meta = json.loads((baked_layers / 'baked-lighting-meta.json').read_text(encoding='utf-8'))
    descriptor = {'schema': 'strafe-cs-baked-lighting-1', 'codename': codename, 'scene': scene['sha256'],
                  'sourceSize': meta.get('sourceSize'), 'brightness': meta.get('brightness')}
    for key, name in (('shadow', 'baked-sun-shadow.png'), ('irradiance', 'baked-irradiance-rgbm.png')):
        if key in meta and (baked_layers / name).exists():
            row = place(f'source-baked-lighting/{name}', baked_layers / name)
            descriptor[key] = {**meta[key], **row, 'bytes': (pack / row['file']).stat().st_size}
    if 'shadow' in descriptor:
        layers['cs_baked_lighting'] = place('source-baked-lighting/baked-lighting.json', payload=descriptor)

# Shared CS2 armory, audio and team rigs.
shared = {}
for entry in mirage_manifest['armory']:
    row = dict(entry)
    row.update(place(entry['file'], mirage / entry['file'], link=True))
    if 'firstPerson' in entry:
        row['firstPerson'] = place(entry['firstPerson']['file'], mirage / entry['firstPerson']['file'], link=True)
    shared.setdefault('armory', []).append(row)
audio = []
for entry in mirage_manifest.get('armoryAudio', []):
    row = {'slot': entry['slot']}
    for action, clips in entry.items():
        if action == 'slot':
            continue
        row[action] = [place(clip['file'], mirage / clip['file'], link=True) for clip in clips]
    audio.append(row)
team_models = {team: place(row['file'], mirage / row['file'], link=True) for team, row in mirage_manifest['teamModels'].items()}

manifest = {
    'schema': 'mvm-map-pack-1',
    'name': display_name,
    'codename': codename,
    'placeholder': False,
    'scene': scene,
    'source': {'game': 'Counter-Strike 2', 'appId': 730, 'depotId': 2347770, 'file': source_vpk.name, 'sha256': digest(source_vpk)},
    'armory': shared['armory'],
    'armoryAudio': audio,
    'teamModels': team_models,
    'layers': layers,
}
staging = pack / 'map-manifest.json.staging'
staging.write_text(json.dumps(manifest, indent=2), encoding='utf-8')
os.replace(staging, pack / 'map-manifest.json')
print(json.dumps({'pack': str(pack), 'spawns': {k: len(v) for k, v in teams.items()}, 'layers': list(layers)}))
