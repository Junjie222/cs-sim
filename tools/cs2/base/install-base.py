"""Puts weapons, sounds and player models into the installed Counter-Strike map packs.

  python tools/cs2/base/install-base.py [--stage <stage>] [--sounds <folder>] [--players <folder>] [--apply]

--stage    folder of pack-held-models.mjs and assemble-povs.py: the weapons in its source-armory/
--sounds   folder with wav/ and armoryAudio.json, from build-sounds.py or tools/cs2/extract-weapon-audio.py
--players  folder with ct.glb and t.glb from tools/cs2/build-team-animations.py
--maps     maps folder (default: the app's)
--only     only these packs, for example de_mirage,de_nuke
--also     weapons of the stage that slots.json does not list, for example 51:M4A4,52:M4A1-S
--shared   a folder to write instead of the maps: the files and shared.json, from which install-cs-map.py --shared gives every
           map its weapons, sounds and players

Without --apply it only says what it would do. Rows of slots that are not in the given folders stay as they are. The files are
copied into de_mirage and hard-linked into the other packs. On a computer without any map yet it starts de_mirage with the weapons
alone, which tools/cs2/build-cs-maps.sh needs there: build Mirage right after it, then the other maps.
"""
import argparse
import hashlib
import json
import os
import shutil
import sys
from pathlib import Path

from rig_glb import slot_rows

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from library_path import maps_folder  # noqa: E402

FIRST = 'de_mirage'
PREFIXES = ('de_', 'cs_', 'ar_', 'kz_', 'csgo_')
BACKUP = 'map-manifest.before-base.json'


def digest(path):
    with path.open('rb') as file:
        return hashlib.file_digest(file, 'sha256').hexdigest()


def record(files, relative, source):
    if not source.is_file():
        raise SystemExit(f'{source} is missing')
    files[relative] = source
    return {'file': relative, 'sha256': digest(source)}


def read_stage(stage, files, also=()):
    rows = []
    for row in [*slot_rows(), *also]:
        name = f'source-armory/slot-{row["slot"]}'
        if not (stage / f'{name}.glb').is_file():
            continue
        entry = {'slot': row['slot'], 'name': row['name'], **record(files, f'{name}.glb', stage / f'{name}.glb')}
        if 'firstPersonOffset' in row:
            entry['firstPersonOffset'] = row['firstPersonOffset']
        rows.append({**entry, 'firstPerson': record(files, f'{name}-pov.glb', stage / f'{name}-pov.glb')})
    if not rows:
        raise SystemExit(f'{stage} holds no source-armory/slot-<n>.glb')
    return sorted(rows, key=lambda row: row['slot'])


def read_sounds(folder, files, slots=None):
    rows = json.loads((folder / 'armoryAudio.json').read_text(encoding='utf-8'))
    if slots is not None:
        rows = [row for row in rows if row['slot'] in slots]
    for row in rows:
        for clip in (clip for action, clips in row.items() if action != 'slot' for clip in clips):
            if record(files, clip['file'], folder / 'wav' / Path(clip['file']).name) != clip:
                raise SystemExit(f'{clip["file"]} is not the file {folder / "armoryAudio.json"} was written for')
    return rows


def merged(old, new):
    slots = {row['slot'] for row in new}
    return sorted([row for row in old or [] if row['slot'] not in slots] + new, key=lambda row: row['slot'])


def place(source, target, link):
    """By rename: writing over the old file would change it in every pack that shares it."""
    target.parent.mkdir(parents=True, exist_ok=True)
    staged = target.with_name(target.name + '.staging')
    staged.unlink(missing_ok=True)
    try:
        if not link:
            raise OSError
        os.link(source, staged)
    except OSError:
        shutil.copyfile(source, staged)
    os.replace(staged, target)


def write_json(path, document):
    staged = path.with_name(path.name + '.staging')
    staged.write_text(json.dumps(document, indent=2), encoding='utf-8')
    os.replace(staged, path)


def added(folder, files, new):
    """The weapons tools/setup/add-weapon.py put into the folder later. They stay when the others are made anew."""
    try:
        old = json.loads((folder / 'shared.json').read_text(encoding='utf-8'))
    except FileNotFoundError:
        return new
    slots = {row['slot'] for row in new['armory']}
    armory = [row for row in old['armory'] if row['slot'] not in slots and (folder / row['file']).is_file()]
    kept = {row['slot'] for row in armory}
    audio = [row for row in old['armoryAudio'] if row['slot'] in kept]
    # The knives share their stab and hit sounds, and those may have been written anew.
    for clip in (clip for row in audio for action, clips in row.items() if action != 'slot' for clip in clips if clip['file'] in files):
        clip['sha256'] = digest(files[clip['file']])
    return {**new, 'armory': merged(armory, new['armory']), 'armoryAudio': merged(audio, new['armoryAudio'])}


def write_shared(folder, files, new):
    new = added(folder, files, new)
    for relative, source in files.items():
        place(source, folder / relative, link=True)
    write_json(folder / 'shared.json', {'schema': 'cs-sim-shared-1', **new})


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--stage', type=Path)
    parser.add_argument('--sounds', type=Path)
    parser.add_argument('--players', type=Path)
    parser.add_argument('--maps', type=Path, default=maps_folder())
    parser.add_argument('--only', default='')
    parser.add_argument('--also', default='')
    parser.add_argument('--shared', type=Path)
    parser.add_argument('--apply', action='store_true')
    args = parser.parse_args()
    if not (args.stage or args.sounds or args.players):
        parser.error('nothing to install: pass --stage, --sounds or --players')

    files, new = {}, {}
    if args.stage:
        also = [{'slot': int(slot), 'name': name} for slot, _, name in (row.partition(':') for row in args.also.split(',') if row)]
        new['armory'] = read_stage(args.stage, files, also)
    if args.sounds:
        # Into shared/ goes no sound of a weapon that could not be made.
        new['armoryAudio'] = read_sounds(args.sounds, files, {row['slot'] for row in new.get('armory', [])} if args.shared else None)
    if args.players:
        new['teamModels'] = {team: record(files, f'source-teams/{team}.glb', args.players / f'{team}.glb') for team in ('t', 'ct')}

    if args.shared:
        if set(new) != {'armory', 'armoryAudio', 'teamModels'}:
            parser.error('--shared needs --stage, --sounds and --players')
        print(f'{len(new["armory"])} weapons, sounds of {len(new["armoryAudio"])} slots, 2 player models ({len(files)} files) -> {args.shared}')
        if args.apply:
            write_shared(args.shared, files, new)
        else:
            print('Nothing was written. Pass --apply to install.')
        return

    only = {name for name in args.only.split(',') if name}
    packs = sorted((path.name for path in args.maps.glob('*') if path.name.startswith(PREFIXES) and (path / 'map-manifest.json').is_file()),
                   key=lambda name: (name != FIRST, name))
    fresh = FIRST not in packs
    if fresh:
        if set(new) != {'armory', 'armoryAudio', 'teamModels'}:
            raise SystemExit(f'{args.maps} has no {FIRST} yet: pass --stage, --sounds and --players together to start it')
        packs.insert(0, FIRST)
    packs = [name for name in packs if not only or name in only]
    if not packs:
        raise SystemExit(f'No such map pack in {args.maps}')
    print(f'{len(new.get("armory", []))} weapons, sounds of {len(new.get("armoryAudio", []))} slots, '
          f'{len(new.get("teamModels", {}))} player models ({len(files)} files) -> {", ".join(packs)}')
    if not args.apply:
        print('Nothing was written. Pass --apply to install.')
        return

    first = None
    for name in packs:
        pack = args.maps / name
        manifest_path = pack / 'map-manifest.json'
        if fresh and name == FIRST:
            pack.mkdir(parents=True, exist_ok=True)
            manifest = {'schema': 'mvm-map-pack-1', 'name': 'Mirage', 'codename': FIRST}
        else:
            manifest = json.loads(manifest_path.read_text(encoding='utf-8-sig'))
            if not (pack / BACKUP).exists():
                shutil.copyfile(manifest_path, pack / BACKUP)
        for relative, source in files.items():
            place(first / relative if first else source, pack / relative, link=bool(first))
        for key in ('armory', 'armoryAudio'):
            if key in new:
                manifest[key] = merged(manifest.get(key), new[key])
        if 'teamModels' in new:
            manifest['teamModels'] = new['teamModels']
        write_json(manifest_path, manifest)
        first = first or pack
        print(f'{name}: {len(manifest.get("armory", []))} weapons, sounds of {len(manifest.get("armoryAudio", []))} slots')


if __name__ == '__main__':
    main()
