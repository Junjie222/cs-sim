#!/usr/bin/env python3
"""Writes the footsteps, landings and ladder sounds of Counter-Strike 2 for src/step-sounds.mjs.

  python tools/cs2/export-step-sounds.py [--cs2 <CS2 folder>] --s2v <Source2Viewer-CLI.exe> --work <folder> [--ffmpeg <ffmpeg>]

Writes assets/audio/steps/<surface>-<step|land>-<n>.mp3 (one channel), ladder-<n>.mp3, ladder-wood-<n>.mp3 and index.json, which
says how many there are. The game has up to 42 variants of a step; BANKS picks the eight the app plays.
"""
import argparse
import json
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from cs2_game import HELP as CS2_HELP, archives_named, game_folder, missing_message  # noqa: E402

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from library_path import game_files  # noqa: E402

EIGHT, FIVE = range(1, 9), range(1, 6)
SOUNDS = 'sounds/player/footsteps'


def files(name, numbers):
    return [f'{name}_{number:02d}' for number in numbers]


BANKS = {
    'concrete': {'step': files('concrete_ct', EIGHT), 'land': ['land_concrete_01', *files('land_auto', range(1, 5))]},
    'metal': {'step': files('metal_solid', range(35, 43)), 'land': files('land_metal_solid', FIVE)},
    'grate': {'step': files('metal_grate', EIGHT), 'land': files('land_metal_grate', FIVE)},
    'wood': {'step': files('wood', EIGHT), 'land': files('land_auto', FIVE)},
    'tile': {'step': files('tile', EIGHT), 'land': files('land_tile', FIVE)},
    'dirt': {'step': files('dirt', EIGHT), 'land': files('land_dirt', FIVE)},
    'carpet': {'step': files('carpet', [1, 3, 4, 5, 8, 9, 11, 14]), 'land': files('land_carpet', FIVE)},
    'grass': {'step': files('grass', EIGHT), 'land': files('land_grass', FIVE)},
    'sand': {'step': files('sand', EIGHT), 'land': files('land_sand', FIVE)},
    'gravel': {'step': files('gravel', EIGHT), 'land': files('land_gravel', FIVE)},
    'snow': {'step': files('snow', [1, 2, 3, 9, 5, 6, 7, 8]), 'land': files('land_snow', FIVE)},
    'mud': {'step': files('mud', EIGHT), 'land': files('land_mud', FIVE)},
    'glass': {'step': files('glass', [1, *range(7, 14)]), 'land': files('land_glass', FIVE)},
    'rubber': {'step': files('rubber', [*range(3, 9), 11, 12]), 'land': files('land_rubber', FIVE)},
    'water': {'step': files('puddle', EIGHT), 'land': files('water_entry', [1, 2, 3, 4, 6])},
    'ladder': {'step': files('ladder', [*range(1, 7), 8, 9])},
    'ladder-wood': {'step': files('ladder_wood', EIGHT)},
}


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--cs2', help=CS2_HELP)
    parser.add_argument('--s2v', type=Path, required=True)
    parser.add_argument('--work', type=Path, required=True)
    parser.add_argument('--ffmpeg', default='ffmpeg')
    args = parser.parse_args()
    game, work, out = game_folder(args.cs2), args.work.resolve(), game_files('assets/audio/steps').resolve()
    work.mkdir(parents=True, exist_ok=True)
    out.mkdir(parents=True, exist_ok=True)

    plan = {}
    for surface, actions in BANKS.items():
        for action, names in actions.items():
            for number, name in enumerate(names, 1):
                plan[f'{surface}-{number}' if surface.startswith('ladder') else f'{surface}-{action}-{number}'] = name
    wanted = sorted(set(plan.values()))
    run = subprocess.run([str(args.s2v.resolve()), '-i', str(game / 'pak01_dir.vpk'), '-d', '-o', str(work), '-q',
                          '-f', ','.join(f'{SOUNDS}/{name}.vsnd_c' for name in wanted)], cwd=work, capture_output=True, text=True, errors='replace')
    if missing := archives_named(game, run.stdout + run.stderr):
        raise SystemExit(missing_message(missing))

    # The game keeps some as MP3, the others come out as WAV.
    sources = {name: next((path for kind in ('wav', 'mp3') if (path := work / SOUNDS / f'{name}.{kind}').is_file()), None) for name in wanted}
    if absent := [name for name, path in sources.items() if not path]:
        raise SystemExit(f'Source 2 Viewer wrote no {", ".join(absent)}')

    def encode(row):
        target, name = row
        subprocess.run([args.ffmpeg, '-v', 'error', '-y', '-i', str(sources[name]), '-map_metadata', '-1', '-fflags', '+bitexact', '-flags:a', '+bitexact',
                        '-ac', '1', '-ar', '44100', '-c:a', 'libmp3lame', '-b:a', '64k', str(out / f'{target}.mp3')], check=True)

    with ThreadPoolExecutor(4) as pool:
        list(pool.map(encode, plan.items()))
    index = {surface: {action: len(names) for action, names in actions.items()} for surface, actions in BANKS.items()}
    (out / 'index.json').write_text(json.dumps(index, indent=1), encoding='utf-8')
    print(f'{len(plan)} sounds in {out}')


if __name__ == '__main__':
    main()
