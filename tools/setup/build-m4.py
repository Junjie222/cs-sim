"""Adds the M4A4 and the M4A1-S to the weapons of tools/cs2/base (slots 51 and 52, which its slots.json does not have).

  python tools/setup/build-m4.py --cs2 <Counter-Strike 2> --s2v <Source2Viewer-CLI.exe> --addon <folder> --stage <stage> --clips <viewmodel export> --work <folder>

The same tools and settings as tools/cs2/prepare-weapon-armory.py and swap-pov-clips.py use for the other weapons. The hands come from
the AK-47 of the stage. A weapon that does not work out is left out, the others stay.
"""
import argparse
import subprocess
import sys
from pathlib import Path

CS2 = Path(__file__).resolve().parents[1] / 'cs2'
sys.path[:0] = [str(CS2 / 'base'), str(CS2)]
from cs2_game import game_folder  # noqa: E402
from s2v_export import export  # noqa: E402

# The M4A1-S has the clips of the M4A4, but its own reload.
WEAPONS = {51: ('m4a4/weapon_rif_m4a4', []), 52: ('m4a1_silencer/weapon_rif_m4a1_silencer', ['--clip', 'reload=reload_silent_m4a4'])}


def tool(name, *args):
    subprocess.run([sys.executable, str(CS2 / name), *map(str, args)], check=True)


def build(slot, model, clips, args, game):
    export(args.s2v.resolve(), game, [f'weapons/models/{model}.vmdl_c'], ['--gltf_export_format', 'glb', '--gltf_export_materials'], args.work)
    exported, small = args.work / f'weapons/models/{model}.glb', args.work / f'slot-{slot}.glb'
    held, pov = args.stage / f'source-armory/slot-{slot}.glb', args.stage / f'source-armory/slot-{slot}-pov.glb'
    tool('pack-held-model.py', exported, held, '--max-texture', 4096)
    tool('pack-held-model.py', exported, small, '--max-texture', 1024)
    tool('swap-pov-clips.py', '--slot', slot, '--held', small, '--template', args.stage / 'source-armory/slot-0-pov.glb', '--clips', args.clips,
         '--weapon', 'm4a4', '--out', pov, '--addon', args.addon, *clips)


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--cs2', type=Path)
    for name in ('s2v', 'addon', 'stage', 'clips', 'work'):
        parser.add_argument(f'--{name}', type=Path, required=True)
    args = parser.parse_args()
    args.work = args.work.resolve()
    args.work.mkdir(parents=True, exist_ok=True)
    game = game_folder(args.cs2)
    for slot, (model, clips) in WEAPONS.items():
        try:
            build(slot, model, clips, args, game)
        except (SystemExit, subprocess.CalledProcessError) as error:
            print(f'Slot {slot} is left out: {error}')
            for name in (f'slot-{slot}.glb', f'slot-{slot}-pov.glb'):
                (args.stage / 'source-armory' / name).unlink(missing_ok=True)


if __name__ == '__main__':
    main()
