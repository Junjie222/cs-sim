"""Exports what the tools need of one Counter-Strike 2 map, with Source 2 Viewer. The game is only read.

  python tools/setup/export-map.py check <Counter-Strike 2> <map code> [...]
  python tools/setup/export-map.py read <Counter-Strike 2> <map code> <folder> --s2v <Source2Viewer-CLI.exe>
  python tools/setup/export-map.py world <Counter-Strike 2> <map code> <folder> --s2v <Source2Viewer-CLI.exe>

check   names the archives of the game the maps need and that are not there
read    <folder>/entities.vents and <folder>/physics.txt, the map's entities and its physics as text
world   <folder>/maps/<map code>/world.glb with its pictures beside it, and export.log
"""
import argparse
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

CS2 = Path(__file__).resolve().parents[1] / 'cs2'
sys.path.insert(0, str(CS2))
from cs2_game import archives_named, game_folder, missing_message  # noqa: E402


def map_file(game, code):
    path = game / f'maps/{code}.vpk'
    if not path.is_file():
        raise SystemExit(f'The game has no {code}. Verify the game files in Steam.')
    return path


def check(game, codes):
    for code in codes:
        map_file(game, code)
    with tempfile.TemporaryDirectory() as folder:
        found = Path(folder) / 'missing.txt'
        # Maps come from the game's own list, so their references resolve; the archives of materials and models are what can be absent.
        subprocess.run([sys.executable, str(CS2 / 'resolve-map-closure.py'), str(game.parent), str(found), *codes], check=True)
        missing = [re.sub(r'^game/', '', name) for name in found.read_text(encoding='utf-8').split()]
    if missing:
        raise SystemExit(missing_message(name.rsplit('/', 1)[-1] for name in missing))


def read(game, code, out, s2v):
    entities, vpk = f'maps/{code}/entities/default_ents.vents', map_file(game, code)
    subprocess.run([str(s2v), '-i', str(vpk), '-f', f'{entities}_c', '-d', '-o', str(out / 'read')], cwd=out, stdout=subprocess.DEVNULL)
    if not (out / 'read' / entities).is_file():
        raise SystemExit(f'Source 2 Viewer did not write the entities of {code}')
    shutil.move(out / 'read' / entities, out / 'entities.vents')
    with (out / 'physics.txt').open('wb') as file:
        subprocess.run([str(s2v), '-i', str(vpk), '-f', f'maps/{code}/world_physics.vmdl_c', '-b', 'PHYS'], cwd=out, stdout=file)
    if (out / 'physics.txt').stat().st_size < 1000:
        raise SystemExit(f'Source 2 Viewer did not write the physics of {code}')


def world(game, code, out, s2v):
    log = out / 'export.log'
    with log.open('wb') as file:
        run = subprocess.run([str(s2v), '-i', str(map_file(game, code)), '--game', str(game), '-f', f'maps/{code}/world.vwrld_c', '--gltf_export_format', 'glb',
                              '--gltf_export_materials', '--threads', '4', '-o', str(out)], cwd=out, stdout=file, stderr=subprocess.STDOUT)
    text = log.read_text(encoding='utf-8', errors='replace')
    missing = archives_named(game, text)
    if missing:
        raise SystemExit(missing_message(missing))
    scene = out / f'maps/{code}/world.glb'
    if run.returncode or not scene.is_file():
        raise SystemExit(f'Source 2 Viewer did not write {code} (code {run.returncode}):\n{text[-2000:]}')
    print(f'{code}: {scene.stat().st_size / 2**20:.0f} MB of geometry')


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('what', choices=['check', 'read', 'world'])
    parser.add_argument('cs2', type=Path)
    parser.add_argument('names', nargs='+')
    parser.add_argument('--s2v', type=Path)
    args = parser.parse_args()
    game = game_folder(args.cs2)
    if args.what == 'check':
        return check(game, args.names)
    code, out = args.names[0], Path(args.names[1]).resolve()
    out.mkdir(parents=True, exist_ok=True)
    {'read': read, 'world': world}[args.what](game, code, out, args.s2v.resolve())


if __name__ == '__main__':
    main()
