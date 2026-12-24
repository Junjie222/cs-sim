"""Exports what the other scripts of this folder read from the installed game, with Source 2 Viewer.

  python tools/cs2/base/export-base.py --cs2 <Counter-Strike 2> [--out build/cs2-base/export] [--slots 0,1,43]

  <out>/weapons     the weapon models of slots.json         pack-held-models.mjs --models
  <out>/players     the first-person arms and the players   assemble-povs.py --arms, assemble-players.py --models
  <out>/viewmodel   the first-person clips (DMX)            add-held-motion.py and assemble-povs.py --clips
  <out>/world       the clips of the rifle stance (DMX)     assemble-players.py --clips

The two kinds of clips stay apart because some of them have the same name. The game is only read.
"""
import argparse
import subprocess
import sys
from pathlib import Path

from rig_glb import slot_rows

REPO = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(REPO / 'tools/cs2'))
from cs2_game import HELP as CS2_HELP, archives_named, game_folder, missing_message  # noqa: E402

MODEL = ['--gltf_export_format', 'glb', '--gltf_export_materials']
# 'export' of slots.json. Adapted: roughness and metalness in one picture, as glTF wants it. The app's materials were tuned on
# the weapons as they are here, so a weapon keeps its way.
WAYS = {'plain': [], 'animated': ['--gltf_export_animations'], 'adapted': ['--gltf_textures_adapt']}
PLAYERS = ['weapons/models/shared/arms/weapon_arms', 'agents/models/ctm_sas/ctm_sas', 'agents/models/tm_leet/tm_leet_variantc']
CLIPS = {'viewmodel': 'animation/anims/viewmodel/', 'world': 'animation/anims/world/rifle/_default_rifle/'}


def export(s2v, game, filters, options, out):
    """One run of Source 2 Viewer. It leaves an exceptions.txt where it runs, so it runs in the output folder."""
    out.mkdir(parents=True, exist_ok=True)
    run = subprocess.run([str(s2v), '-i', str(game / 'pak01_dir.vpk'), '-f', ','.join(filters), '-d', *options, '-o', str(out)],
                         capture_output=True, text=True, encoding='utf-8', errors='replace', cwd=out)
    log = run.stdout + run.stderr
    missing = archives_named(game, log)
    if missing:
        raise SystemExit(missing_message(missing))
    if run.returncode:
        raise SystemExit(f'Source 2 Viewer stopped with code {run.returncode}:\n{log[-2000:]}')


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--cs2', type=Path, help=CS2_HELP)
    parser.add_argument('--out', type=Path, default=REPO / 'build/cs2-base/export', help='default build/cs2-base/export')
    parser.add_argument('--s2v', type=Path, default=REPO / 'build/counter-strike-export/source2viewer-cli/Source2Viewer-CLI.exe',
                        help='Source2Viewer-CLI.exe')
    parser.add_argument('--slots', help='only the weapons of these slots, for example 0,1,43')
    args = parser.parse_args()
    game, out, s2v = game_folder(args.cs2), args.out.resolve(), args.s2v.resolve()
    if out.is_relative_to(game.parents[1]):
        raise SystemExit('The output folder is inside the game. Choose another one with --out.')
    if not s2v.is_file():
        raise SystemExit(f'{s2v} is missing. Pass Source2Viewer-CLI.exe with --s2v.')

    rows = slot_rows(args.slots)
    models = [out / 'weapons' / row['model'] for row in rows]
    for way, options in WAYS.items():
        paths = [row['model'].removesuffix('.glb') + '.vmdl_c' for row in rows if row['export'] == way]
        if paths:
            export(s2v, game, paths, MODEL + options, out / 'weapons')
            print(f'weapons, {way}: {len(paths)}', flush=True)
    export(s2v, game, [f'{path}.vmdl_c' for path in PLAYERS], MODEL + WAYS['adapted'], out / 'players')
    models += [out / 'players' / f'{path}.glb' for path in PLAYERS]
    absent = [str(model) for model in models if not model.is_file()]
    if absent:
        raise SystemExit('Source 2 Viewer did not write\n  ' + '\n  '.join(absent))
    print(f'arms and players: {len(PLAYERS)}', flush=True)
    for name, path in CLIPS.items():
        export(s2v, game, [path], [], out / name)
        count = sum(1 for _ in (out / name).rglob('*.dmx'))
        if not count:
            raise SystemExit(f'Source 2 Viewer wrote no clips of {path}')
        print(f'{name}: {count} clips', flush=True)


if __name__ == '__main__':
    main()
