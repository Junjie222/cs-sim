#!/usr/bin/env python3
"""Writes the pictures the app's HUD and map list take from Counter-Strike 2.

  python tools/cs2/export-hud-pictures.py [--cs2 <CS2 folder>] --s2v <Source2Viewer-CLI.exe> --work <folder> [<map code> ...]

  assets/scope/circle.png, lens.jpg          the ring and the dirt of the sniper scope
  assets/scaleform/equipment/<weapon>.svg    the weapon icons of the HUD
  assets/scaleform/ui/kill_pip_*.svg         the marks for the kills of a round
  assets/scaleform/hud/teamcounter/*.png     the two team emblems
  assets/map-thumbs/<map code>.jpg           the picture of each map named
"""
import argparse
import shutil
import subprocess
import sys
from pathlib import Path

from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parent))
from cs2_game import HELP as CS2_HELP, archives_named, game_folder, missing_message  # noqa: E402

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from library_path import game_files  # noqa: E402

IMAGES = 'panorama/images'
COPIES = {
    'scope/circle.png': 'hud/scope/scope_circle_png.png',
    'scaleform/ui/kill_pip_default.svg': 'hud/kill_pip_default.svg',
    'scaleform/ui/kill_pip_headshot.svg': 'hud/kill_pip_headshot.svg',
    'scaleform/hud/teamcounter/teamcounter_alivebgCT.png': 'hud/teamcounter/teamcounter_alivebgct_png.png',
    'scaleform/hud/teamcounter/teamcounter_alivebgT.png': 'hud/teamcounter/teamcounter_alivebgt_png.png',
}


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--cs2', help=CS2_HELP)
    parser.add_argument('--s2v', type=Path, required=True)
    parser.add_argument('--work', type=Path, required=True)
    parser.add_argument('maps', nargs='*')
    args = parser.parse_args()
    game, work = game_folder(args.cs2), args.work.resolve()
    work.mkdir(parents=True, exist_ok=True)
    screenshots = f'{IMAGES}/map_icons/screenshots/720p'
    filters = [f'{IMAGES}/{path}' for path in ('icons/equipment/', 'hud/scope/', 'hud/kill_pip_', 'hud/teamcounter/teamcounter_alivebg')]
    filters += [f'{screenshots}/{code}_png' for code in args.maps]
    run = subprocess.run([str(args.s2v.resolve()), '-i', str(game / 'pak01_dir.vpk'), '-d', '-o', str(work), '-q', '-f', ','.join(filters)],
                         cwd=work, capture_output=True, text=True, errors='replace')
    if missing := archives_named(game, run.stdout + run.stderr):
        raise SystemExit(missing_message(missing))

    absent = []

    def source(path):
        if (work / path).is_file():
            return work / path
        absent.append(path)
        return None

    def target(name):
        path = game_files('assets', *name.split('/'))
        path.parent.mkdir(parents=True, exist_ok=True)
        return path

    copies = {name: f'{IMAGES}/{path}' for name, path in COPIES.items()}
    icons = sorted((work / IMAGES / 'icons/equipment').glob('*.svg'))
    copies.update({f'scaleform/equipment/{path.name}': path.relative_to(work).as_posix() for path in icons})
    for name, path in copies.items():
        if found := source(path):
            shutil.copyfile(found, target(name))
    if found := source(f'{IMAGES}/hud/scope/scope_lens_tga.png'):
        Image.open(found).convert('RGB').convert('L').save(target('scope/lens.jpg'), quality=92)
    for code in args.maps:
        if found := source(f'{screenshots}/{code}_png.png'):
            Image.open(found).convert('RGB').resize((1280, 720), Image.LANCZOS).save(target(f'map-thumbs/{code}.jpg'), quality=84)
    print(f'{len(icons)} weapon icons, {len(args.maps)} map pictures in {game_files("assets")}')
    if absent:
        raise SystemExit(f'Source 2 Viewer did not write {", ".join(absent)}')


if __name__ == '__main__':
    main()
