"""Makes the models of single weapons: <stage>/source-armory/slot-<n>.glb and slot-<n>-pov.glb.

  python tools/setup/build-weapon.py --slots 53,80 --cs2 <Counter-Strike 2> --s2v <Source2Viewer-CLI.exe> --addon <folder>
                                     --hands <library>/shared --stage <folder> --work <folder>

--slots  any of weapon_table.py: 46 to 90, and the knives and grenades of tools/cs2/base/slots.json, among them 12, 33, 36 and 42
--cs2    the installed game, or a small folder with the files weaponNeeds() of src/setup-needs.cjs names
--hands  a folder whose source-armory/ has first-person models already. The hands come from one of them (default: the stage)
--clips  the exported viewmodel clips, when there are some. Without it the clips of each weapon are read from the game
--work   scratch files. What is made there for a weapon is removed when it is done

The same tools and settings as tools/cs2/prepare-weapon-armory.py, pack-knife-model.py, swap-pov-clips.py and tools/cs2/base use, so the
files are the same too. A weapon that does not work out is left out, the others are made.
Ends with 0 when all were made, 3 when weapons were left out (a line "... is left out: ..." for each), and anything else when nothing
could be started.
"""
import argparse
import shutil
import subprocess
import sys
from pathlib import Path

from weapon_table import CS2, load, wanted, weapons  # it adds tools/cs2 to where Python looks
from cs2_game import game_folder
from rig_glb import take_arms
from s2v_export import export

LEFT_OUT = 3
WAYS = load('base/export-base.py')
SPECS = load('swap-pov-clips.py').CLIP_SPECS
# Whose first-person model the clips of a weapon are put on, the best one first: a pistol, a long gun or a knife with the same hands.
TEMPLATES = {'pistol': (32, 1, 44, 0), 'rifle': (0, 43, 32), 'knife': (12, 34, 35)}


def tool(name, *args):
    """Runs a script of tools/cs2. Its last words are the reason when it stops."""
    run = subprocess.run([sys.executable, str(CS2 / name), *map(str, args)], capture_output=True, text=True, encoding='utf-8', errors='replace')
    print(run.stdout, end='', flush=True)
    print(run.stderr, end='', file=sys.stderr, flush=True)
    if run.returncode:
        words = [line.strip() for line in (run.stderr or run.stdout).splitlines() if line.strip()]
        raise RuntimeError(words[-1] if words else f'{name} stopped with code {run.returncode}')


def hands(folder, slots=()):
    """A first-person model of the folder: one of these slots, or any."""
    armory = folder / 'source-armory'
    found = next((file for slot in slots if (file := armory / f'slot-{slot}-pov.glb').is_file()), None) or next(iter(sorted(armory.glob('slot-*-pov.glb'))), None)
    if not found:
        raise SystemExit(f'{armory} has no first-person model to take the hands from. Make the first weapons before this one.')
    return found


def clip_files(row):
    """Only the clips that are used. The game has clips that share one source file (ui_keychain_elite and lookat01_elite), and of a whole
    folder the last one written would stay."""
    folder = f'{WAYS.CLIPS["viewmodel"]}{row["clips"]}/'
    if row.get('base'):
        return [folder]
    names = [f'{prefix}_{row["stem"]}' for _, prefixes, _ in SPECS['knife' if row['kind'] == 'knife' else 'gun'] for prefix in prefixes]
    return [f'{folder}{name}.vnmclip_c' for name in names + [clip.split('=')[1] for clip in row['own']]]


def build(row, args, game, work):
    slot, armory = row['slot'], args.stage / 'source-armory'
    held, pov, base = armory / f'slot-{slot}.glb', armory / f'slot-{slot}-pov.glb', row.get('base')
    export(args.s2v, game, [f'{row["model"]}.vmdl_c'], WAYS.MODEL + (WAYS.WAYS[base['export']] if base else []), work / 'models')
    exported, clips = work / 'models' / f'{row["model"]}.glb', args.clips
    if not exported.is_file():
        raise RuntimeError('the game has no such model')
    if not clips:
        clips = work / 'clips'
        export(args.s2v, game, clip_files(row), [], clips)
    if base:
        grip = '--grip=' + ','.join(map(str, base['grip']))
        tool('pack-held-model.py', exported, held, grip, '--no-muzzle', '--max-texture', 4096)
        if base.get('heldMotion'):
            tool('base/add-held-motion.py', '--stage', args.stage, '--clips', clips, '--addon', args.addon)
        take_arms(hands(args.hands), work / 'arms.glb')
        tool('base/assemble-povs.py', '--stage', args.stage, '--arms', work / 'arms.glb', '--clips', clips, '--addon', args.addon, '--slots', slot)
        return
    if row['kind'] == 'knife':
        tool('pack-knife-model.py', '--export', work / 'models', '--stage', armory, '--only', slot, '--max-texture', 4096)
        small, profile = held, 'knife'
    else:
        small, profile = work / 'small.glb', 'gun'
        tool('pack-held-model.py', exported, held, '--max-texture', 4096)
        tool('pack-held-model.py', exported, small, '--max-texture', 1024)
    tool('swap-pov-clips.py', '--profile', profile, '--slot', slot, '--held', small, '--template', hands(args.hands, TEMPLATES[row['clips'].split('/')[0]]),
         '--clips', clips, '--weapon', row['stem'], '--out', pov, '--addon', args.addon, *(word for clip in row['own'] for word in ('--clip', clip)))


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--slots', required=True)
    parser.add_argument('--cs2', type=Path)
    for name in ('s2v', 'addon', 'stage', 'work'):
        parser.add_argument(f'--{name}', type=Path, required=True)
    for name in ('hands', 'clips'):
        parser.add_argument(f'--{name}', type=Path)
    args = parser.parse_args()
    args.work, args.s2v, args.hands = args.work.resolve(), args.s2v.resolve(), args.hands or args.stage
    rows = weapons()
    slots, game = wanted(args.slots, rows), game_folder(args.cs2)
    hands(args.hands)
    (args.stage / 'source-armory').mkdir(parents=True, exist_ok=True)
    left = 0
    for slot in slots:
        row, work = rows[slot], args.work / f'slot-{slot}'
        files = [args.stage / 'source-armory' / f'slot-{slot}{part}.glb' for part in ('', '-pov')]
        # Removed, not written over: a file of an earlier run may be linked into the library.
        for file in files:
            file.unlink(missing_ok=True)
        shutil.rmtree(work, ignore_errors=True)
        try:
            build(row, args, game, work)
            print(f'Slot {slot} ({row["name"]}) is made', flush=True)
        except (SystemExit, Exception) as error:
            left += 1
            for file in files:
                file.unlink(missing_ok=True)
            reason = str(error).strip() or type(error).__name__
            if '\n' in reason:  # what Source 2 Viewer said last
                print(reason, file=sys.stderr, flush=True)
            print(f'Slot {slot} ({row["name"]}) is left out: {reason.splitlines()[0]}', flush=True)
        shutil.rmtree(work, ignore_errors=True)
    return LEFT_OUT if left else 0


if __name__ == '__main__':
    sys.exit(main())
