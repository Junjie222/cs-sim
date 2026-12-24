"""Install a packed CS2 map as a cs-sim map pack.

usage: python install-cs-map.py <prepared-dir> <entities.vents> <maps-root> <codename> <display name> <source vpk> [--shared <folder>]
       python install-cs-map.py --sites <zones.json> <pack dir>

<prepared-dir> holds scene.glb from pack-cs-map.py and, when present, zones.json from extract-map-zones.py (bomb sites,
objectives, hostage, buy and rescue zones, deathmatch spawns and place names, written into source-sites/sites.json),
traversal.json from derive-ladders.mjs,
baked-irradiance.png from bake-lightmap.py (for a scene that keeps its lightmap coordinates), sky-panorama.png
from bake-sky.py, environment.json from write-environment.mjs and baked-lighting-layers/ from bake-lightmap.py
--layers (the CS2-fidelity sun shadow and RGBM irradiance, with their descriptor pinned in the manifest). The CS2 armory, weapon audio, team models and
glove layers come through hard links, so they cost no extra space: from --shared (a folder with shared.json from
base/install-base.py --shared, or an installed pack), else from the installed de_mirage pack, else from shared/ beside <maps-root>.
A CS:GO map gives its .bsp as the source and "-" for the entities; its spawns then come from zones.json.

--sites writes the zones of an extracted zones.json into a pack that is already installed. Only source-sites/sites.json
and its hash in the manifest change; the files from before are kept beside them (*.before-zones.json).
"""
import hashlib
import json
import os
import shutil
import sys
from pathlib import Path

from map_entities import parse_entities, spawn_rows

MAX_SPAWNS = 12  # a side; the app reads no more
# What sites.json takes from zones.json as it is; the rest of zones.json is its own header.
ZONE_KEYS = ('sites', 'objectives', 'hostages', 'rescue', 'buy', 'deathmatch', 'places')


def digest(path):
    with path.open('rb') as file:
        return hashlib.file_digest(file, 'sha256').hexdigest()


def write_json(dest, payload, **options):
    staging = dest.with_name(dest.name + '.staging')
    staging.write_text(json.dumps(payload, **options), encoding='utf-8', newline='\n')
    os.replace(staging, dest)


def sites_document(scene_hash, teams, zones):
    """source-sites/sites.json: spawns and start points, then the map's own zones when they were extracted."""
    return {
        'scene': scene_hash,
        'teams': teams,
        'checkpoints': [
            {'id': 'spawn', 'name': 'T Spawn', **{k: teams['t'][0][k] for k in 'xyz'}},
            {'id': 'ct-start', 'name': 'CT Spawn', **{k: teams['ct'][0][k] for k in 'xyz'}},
        ],
        **{key: zones[key] for key in ZONE_KEYS if zones.get(key)},
    }


if len(sys.argv) == 4 and sys.argv[1] == '--sites':
    zones = json.loads(Path(sys.argv[2]).read_text(encoding='utf-8'))
    pack = Path(sys.argv[3])
    manifest_path, sites_path = pack / 'map-manifest.json', pack / 'source-sites' / 'sites.json'
    manifest = json.loads(manifest_path.read_text(encoding='utf-8-sig'))
    if manifest['codename'] != zones['codename']:
        sys.exit(f"{sys.argv[2]} is for {zones['codename']}, the pack is {manifest['codename']}")
    layer = (manifest.get('layers') or {}).get('source_sites')
    if not layer or layer['file'] != 'source-sites/sites.json':
        sys.exit(f'{pack} has no source_sites layer; install the map with this tool first')
    current = json.loads(sites_path.read_text(encoding='utf-8'))
    # Spawns, start points and anything else the pack already has stay as they are.
    document = {**{key: value for key, value in current.items() if key not in ZONE_KEYS},
                **{key: zones[key] for key in ZONE_KEYS if zones.get(key)}}
    if document != current:
        for path in (manifest_path, sites_path):
            backup = path.with_name(path.stem + '.before-zones.json')
            if not backup.exists():
                shutil.copyfile(path, backup)
        write_json(sites_path, document, separators=(',', ':'))
        layer['sha256'] = digest(sites_path)
        write_json(manifest_path, manifest, indent=2)
    print(json.dumps({'pack': str(pack), 'changed': document != current,
                      'zones': {key: len(document[key]) for key in ZONE_KEYS if key in document}}))
    sys.exit(0)

if len(sys.argv) < 7:
    sys.exit(__doc__)
common = None
if '--shared' in sys.argv:
    at = sys.argv.index('--shared')
    common = Path(sys.argv[at + 1])
    del sys.argv[at:at + 2]
prepared, entities_path, maps_root, codename, display_name, source_vpk = sys.argv[1:7]
prepared, maps_root, source_vpk = Path(prepared), Path(maps_root), Path(source_vpk)
pack = maps_root / codename
if common is None:
    common = maps_root / 'de_mirage'
    if not (common / 'map-manifest.json').exists() and (maps_root.parent / 'shared/shared.json').exists():
        common = maps_root.parent / 'shared'
common_file = next((path for name in ('shared.json', 'map-manifest.json') if (path := common / name).exists()), None)
if common_file is None:
    sys.exit(f'{common} has no weapons and players to take. Build them first with tools/cs2/base.')
common_manifest = json.loads(common_file.read_text(encoding='utf-8-sig'))
pack.mkdir(parents=True, exist_ok=True)


def place(relative, source=None, payload=None, link=False):
    dest = pack / relative
    dest.parent.mkdir(parents=True, exist_ok=True)
    staging = dest.with_name(dest.name + '.staging')
    staging.unlink(missing_ok=True)
    if payload is not None:
        staging.write_text(json.dumps(payload, separators=(',', ':')), encoding='utf-8')
    elif link:
        try:
            os.link(source, staging)
        except OSError:  # another drive, or a file system without hard links
            shutil.copyfile(source, staging)
    else:
        shutil.copyfile(source, staging)
    os.replace(staging, dest)
    return {'file': relative, 'sha256': digest(dest)}


# Spawns from the entity lump, in the order the game fills them.
zones_path = prepared / 'zones.json'
zones = json.loads(zones_path.read_text(encoding='utf-8')) if zones_path.exists() else {}
if zones and zones.get('codename') != codename:
    sys.exit(f"{zones_path} is for {zones.get('codename')}, not {codename}")
if entities_path == '-':
    teams = {side: zones['teams'][side][:MAX_SPAWNS] for side in ('t', 'ct')}
else:
    spawns = spawn_rows(parse_entities(Path(entities_path).read_text(encoding='utf-8', errors='replace')))
    teams = {side: [point for _, point in sorted(spawns[side], key=lambda row: row[0])][:MAX_SPAWNS] for side in ('t', 'ct')}
assert all(len(rows) >= 5 for rows in teams.values()), {side: len(rows) for side, rows in teams.items()}

# Scene and lighting first: the site and traversal layers are pinned to the scene hash.
scene = place('scene.glb', prepared / 'scene.glb')
layers = {'source_sites': place('source-sites/sites.json', payload=sites_document(scene['sha256'], teams, zones))}
traversal = prepared / 'traversal.json'
if traversal.exists():
    data = json.loads(traversal.read_text(encoding='utf-8'))
    data['scene'] = scene['sha256']
    layers['source_traversal'] = place('source-traversal/traversal.json', payload=data)
# What breaks (tools/csgo/breakables.py), cut from the scene when the app loads it.
breakables = prepared / 'source-props' / 'props.json'
if breakables.exists():
    layers['source_props'] = place('source-props/props.json', breakables)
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
for entry in common_manifest['armory']:
    row = dict(entry)
    row.update(place(entry['file'], common / entry['file'], link=True))
    if 'firstPerson' in entry:
        row['firstPerson'] = place(entry['firstPerson']['file'], common / entry['firstPerson']['file'], link=True)
    shared.setdefault('armory', []).append(row)
audio = []
for entry in common_manifest.get('armoryAudio', []):
    row = {'slot': entry['slot']}
    for action, clips in entry.items():
        if action == 'slot':
            continue
        row[action] = [place(clip['file'], common / clip['file'], link=True) for clip in clips]
    audio.append(row)
team_models = {team: place(row['file'], common / row['file'], link=True) for team, row in common_manifest['teamModels'].items()}
# First-person glove and hand layers sit beside the team rigs with a descriptor each and are not in the manifest.
for layer in sorted((common / 'source-teams').glob('*.json')):
    model = layer.with_suffix('.glb')
    if model.exists():
        for file in (layer, model):
            place(f'source-teams/{file.name}', file, link=True)

legacy = source_vpk.suffix.lower() == '.bsp'
manifest = {
    'schema': 'mvm-map-pack-1',
    'name': display_name,
    'codename': codename,
    'placeholder': False,
    'scene': scene,
    'source': {'game': 'CS:GO' if legacy else 'Counter-Strike 2', 'appId': 730, 'depotId': 731 if legacy else 2347770,
               'file': source_vpk.name, 'sha256': digest(source_vpk)},
    'armory': shared['armory'],
    'armoryAudio': audio,
    'teamModels': team_models,
    'layers': layers,
}
staging = pack / 'map-manifest.json.staging'
staging.write_text(json.dumps(manifest, indent=2), encoding='utf-8')
os.replace(staging, pack / 'map-manifest.json')
print(json.dumps({'pack': str(pack), 'spawns': {k: len(v) for k, v in teams.items()}, 'layers': list(layers),
                  'zones': {key: len(zones[key]) for key in ZONE_KEYS if zones.get(key)}}))
