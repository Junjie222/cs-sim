"""Makes the two sheet-metal covers of Mirage's vents breakable: source-props/props.json of the installed map.

  python tools/cs2/base/mirage-vents.py [--pack <maps folder>/de_mirage]

Run it again after the map was installed again: the list names nodes of one scene.glb and is pinned to its hash. The app cuts
the covers from the scene when it loads the map (src/map-breakables.mjs).
"""
import argparse
import hashlib
import json
import os
import shutil
import struct
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from library_path import maps_folder  # noqa: E402

COVERS = [('ladder-short-vent', 'wall_hole_b_cover_sheetmetal', 3), ('window-room-vent', 'wall_hole_cover_sheetmetal', 7)]


def scene_nodes(path):
    with path.open('rb') as file:
        size = struct.unpack_from('<I', file.read(20), 12)[0]
        return {node.get('name') for node in json.loads(file.read(size))['nodes']}


def replace(path, data):
    staged = path.with_name(path.name + '.staging')
    staged.write_bytes(data)
    os.replace(staged, path)


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--pack', type=Path, default=maps_folder() / 'de_mirage', help='the installed map (default: the app\'s de_mirage)')
    args = parser.parse_args()
    manifest_path = args.pack / 'map-manifest.json'
    if not manifest_path.is_file():
        raise SystemExit(f'{args.pack} is not an installed map')
    manifest = json.loads(manifest_path.read_text(encoding='utf-8-sig'))
    scene, nodes, props = manifest['scene']['sha256'], scene_nodes(args.pack / manifest['scene']['file']), []
    for prop, mesh, panels in COVERS:
        names = [f'{mesh}.nails'] + [f'{mesh}.panel{i}' for i in range(panels)]
        missing = [name for name in names if name not in nodes]
        if missing:
            raise SystemExit(f'The scene has no {", ".join(missing)}: this is not Mirage, or its export merged the covers with the walls.')
        digest = hashlib.sha256(json.dumps([scene, names]).encode()).hexdigest()
        props.append({'id': prop, 'kind': 'break', 'hp': 1, 'meshSha256': digest, 'sourceNodes': names})
    data = json.dumps({'schema': 'valorant-source-map-props-1', 'codename': manifest['codename'], 'scene': scene, 'assets': [], 'props': props},
                      separators=(',', ':')).encode()
    target = args.pack / 'source-props/props.json'
    target.parent.mkdir(exist_ok=True)
    backup = manifest_path.with_name('map-manifest.before-breakable-vents.json')
    if not backup.exists():
        shutil.copyfile(manifest_path, backup)
    replace(target, data)
    manifest.setdefault('layers', {})['source_props'] = {'file': 'source-props/props.json', 'sha256': hashlib.sha256(data).hexdigest()}
    replace(manifest_path, json.dumps(manifest, indent=2).encode())
    print(f'{len(props)} breakable covers in {args.pack}')


if __name__ == '__main__':
    main()
