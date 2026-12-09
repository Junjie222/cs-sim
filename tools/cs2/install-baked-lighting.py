"""Add the CS2-fidelity baked-lighting layers (bake-lightmap.py --layers) to an installed CS2 map pack.

usage: python install-baked-lighting.py <pack dir> <layers dir>

Copies baked-sun-shadow.png and baked-irradiance-rgbm.png into <pack>/source-baked-lighting/ and writes
source-baked-lighting/baked-lighting.json, the descriptor the app reads: schema, codename, the scene hash it was baked for
(from map-manifest.json, so a re-packed scene drops the layers), and each file's sha256, size and encoding.

It only adds files. The pack's existing files (map-manifest.json, scene.glb, baked-irradiance.png, ...) are never
touched, and a file it would replace must be one an earlier run of this tool installed (listed in the descriptor).
Packs without these layers keep reading baked-irradiance.png.
"""
import hashlib
import json
import os
import shutil
import sys
from pathlib import Path

SCHEMA = 'strafe-cs-baked-lighting-1'
FILES = {'shadow': 'baked-sun-shadow.png', 'irradiance': 'baked-irradiance-rgbm.png'}

if len(sys.argv) != 3:
    sys.exit(__doc__)
pack, layers = Path(sys.argv[1]), Path(sys.argv[2])
manifest = json.loads((pack / 'map-manifest.json').read_text(encoding='utf-8-sig'))
meta = json.loads((layers / 'baked-lighting-meta.json').read_text(encoding='utf-8'))
if meta.get('codename') != manifest.get('codename'):
    sys.exit(f"{layers} was baked for {meta.get('codename')}, the pack is {manifest.get('codename')}")
lighting = pack / 'source-baked-lighting'
descriptor_path = lighting / 'baked-lighting.json'
owned = set()
if descriptor_path.exists():
    previous = json.loads(descriptor_path.read_text(encoding='utf-8'))
    if previous.get('schema') != SCHEMA:
        sys.exit(f'{descriptor_path} is not a {SCHEMA} descriptor; left as it is')
    owned = {entry['file'] for key in FILES if isinstance(entry := previous.get(key), dict) and 'file' in entry}
    owned.add('source-baked-lighting/baked-lighting.json')
manifest_files = {manifest['scene']['file']} | {
    row['file'] for row in (manifest.get('layers') or {}).values() if isinstance(row, dict) and 'file' in row}


def digest(path):
    with path.open('rb') as file:
        return hashlib.file_digest(file, 'sha256').hexdigest()


def writable(relative):
    if relative in manifest_files:
        sys.exit(f'{relative} belongs to the pack manifest; not replacing it')
    if (pack / relative).exists() and relative not in owned:
        sys.exit(f'{pack / relative} exists and was not installed by this tool; not replacing it')


descriptor = {'schema': SCHEMA, 'codename': manifest['codename'], 'scene': manifest['scene']['sha256'],
              'sourceSize': meta.get('sourceSize'), 'brightness': meta.get('brightness')}
for key, name in FILES.items():
    source = layers / name
    if not source.exists() or key not in meta:
        continue
    relative = f'source-baked-lighting/{name}'
    writable(relative)
    staging = lighting / f'{name}.staging'
    lighting.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(source, staging)
    os.replace(staging, pack / relative)
    descriptor[key] = {**meta[key], 'file': relative, 'sha256': digest(pack / relative), 'bytes': (pack / relative).stat().st_size}
writable('source-baked-lighting/baked-lighting.json')
staging = lighting / 'baked-lighting.json.staging'
staging.write_text(json.dumps(descriptor, indent=2), encoding='utf-8')
os.replace(staging, descriptor_path)
print(json.dumps({'pack': str(pack), 'layers': [key for key in FILES if key in descriptor]}))
