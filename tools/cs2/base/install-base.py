"""Puts weapons, sounds and player models into the installed Counter-Strike map packs.

  python tools/cs2/base/install-base.py [--stage <stage>] [--sounds <folder>] [--players <folder>] [--apply]

--stage    folder of pack-held-models.mjs and assemble-povs.py: the weapons in its source-armory/
--sounds   folder with wav/ and armoryAudio.json, from build-sounds.py or tools/cs2/extract-weapon-audio.py
--players  folder with ct.glb and t.glb from tools/cs2/build-team-animations.py
--maps     maps folder (default: the app's)
--only     only these packs, for example de_mirage,de_nuke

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


def read_stage(stage, files):
    rows = []
    for row in slot_rows():
        name = f'source-armory/slot-{row["slot"]}'
        if not (stage / f'{name}.glb').is_file():
            continue
        entry = {'slot': row['slot'], 'name': row['name'], **record(files, f'{name}.glb', stage / f'{name}.glb')}
        if 'firstPersonOffset' in row:
            entry['firstPersonOffset'] = row['firstPersonOffset']
        rows.append({**entry, 'firstPerson': record(files, f'{name}-pov.glb', stage / f'{name}-pov.glb')})
    if not rows:
        raise SystemExit(f'{stage} holds no source-armory/slot-<n>.glb')
    return rows


def read_sounds(folder, files):
    rows = json.loads((folder / 'armoryAudio.json').read_text(encoding='utf-8'))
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


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--stage', type=Path)
    parser.add_argument('--sounds', type=Path)
    parser.add_argument('--players', type=Path)
    parser.add_argument('--maps', type=Path, default=maps_folder())
    parser.add_argument('--only', default='')
    parser.add_argument('--apply', action='store_true')
    args = parser.parse_args()
    if not (args.stage or args.sounds or args.players):
        parser.error('nothing to install: pass --stage, --sounds or --players')

    files, new = {}, {}
    if args.stage:
        new['armory'] = read_stage(args.stage, files)
    if args.sounds:
        new['armoryAudio'] = read_sounds(args.sounds, files)
    if args.players:
        new['teamModels'] = {team: record(files, f'source-teams/{team}.glb', args.players / f'{team}.glb') for team in ('t', 'ct')}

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
        staged = manifest_path.with_name(manifest_path.name + '.staging')
        staged.write_text(json.dumps(manifest, indent=2), encoding='utf-8')
        os.replace(staged, manifest_path)
        first = first or pack
        print(f'{name}: {len(manifest.get("armory", []))} weapons, sounds of {len(manifest.get("armoryAudio", []))} slots')


if __name__ == '__main__':
    main()
