"""Puts single weapons into a finished library: into shared/, from where every later map takes its weapons, and into the maps that are there.

  python tools/setup/add-weapon.py --library <cs-sim folder> --slots 53,80 --stage <folder of build-weapon.py> --sounds <folder of build-sounds.py>
  python tools/setup/add-weapon.py --library <cs-sim folder>        gives the maps what is in shared/ and not in them

Only maps with the mark of the set-up are changed. shared/ gets files of its own, the maps get hard links to them. A file is always put in
place by rename, and the list that names it is written after it, so a run that was stopped leaves a library that works and can be run again.
What is there already is not written again. The set-up must not be making a map at the same time.
Ends with 0 when all weapons are in, 3 when some were left out (a line "... is left out: ..." for each), and anything else when it could not go on.
"""
import argparse
import json
import os
import struct
import sys
from pathlib import Path

from weapon_table import load, wanted, weapons
from work import MARK, patiently

LEFT_OUT = 3
GLB_LIMIT = 64 * 1024 ** 2  # the app reads no larger model
base = load('base/install-base.py')


class LeftOut(Exception):
    pass


def read_json(path):
    return json.loads(path.read_text(encoding='utf-8-sig'))


def clips_of(row):
    return [clip for action, clips in row.items() if action != 'slot' for clip in clips]


def place(source, target, link):
    try:
        patiently(lambda: base.place(source, target, link))
    finally:
        target.with_name(target.name + '.staging').unlink(missing_ok=True)


def put(folder, source, row, link):
    """The file of a row, unless it is there."""
    target = folder / row['file']
    if not target.is_file() or not (link and os.path.samefile(source, target) or base.digest(target) == row['sha256']):
        place(source, target, link)


def install(folder, lists, weapon, sounds, sources, link):
    """One weapon into shared/ or a map, and its rows into the lists. Returns whether they are different now."""
    slot = weapon['slot']
    for row in (weapon, weapon['firstPerson']):
        put(folder, sources[row['file']], row, link)
    # The knives share their stab and hit sounds. Such a file stays as the other weapons know it.
    others = {clip['file']: clip['sha256'] for row in lists.get('armoryAudio') or [] if row['slot'] != slot for clip in clips_of(row)}
    row = {'slot': slot}
    for action, clips in sounds.items():
        if action == 'slot':
            continue
        row[action] = [{**clip, 'sha256': others.get(clip['file'], clip['sha256'])} for clip in clips]
        for clip in row[action]:
            if clip['file'] not in others or not (folder / clip['file']).is_file():
                put(folder, sources[clip['file']], clip, link)
    changed = False
    for name, new in (('armory', weapon), ('armoryAudio', row)):
        if next((old for old in lists.get(name) or [] if old['slot'] == slot), None) != new:
            lists[name] = base.merged(lists.get(name), [new])
            changed = True
    return changed


def checked_model(path, what):
    if not path.is_file():
        raise LeftOut(f'its {what} is missing')
    with path.open('rb') as file:
        head = file.read(12)
    size = path.stat().st_size
    if len(head) < 12 or head[:4] != b'glTF' or struct.unpack_from('<I', head, 8)[0] != size or size > GLB_LIMIT:
        raise LeftOut(f'its {what} is damaged')
    return base.digest(path)


def staged(row, args, rows):
    """What build-weapon.py and build-sounds.py made for a weapon: its armory row, its sounds and where the files lie."""
    slot, sources = row['slot'], {}
    weapon = {'slot': slot, 'name': row['name']}
    for part, what, entry in (('', 'model', weapon), ('-pov', 'first-person model', weapon.setdefault('firstPerson', {}))):
        file = f'source-armory/slot-{slot}{part}.glb'
        sources[file] = args.stage / file
        entry |= {'file': file, 'sha256': checked_model(sources[file], what)}
    if 'firstPersonOffset' in (row.get('base') or {}):
        weapon['firstPersonOffset'] = row['base']['firstPersonOffset']
    sounds = rows.get(slot)
    if not sounds:
        raise LeftOut('its sounds are missing')
    for clip in clips_of(sounds):
        source = sources[clip['file']] = args.sounds / 'wav' / Path(clip['file']).name
        if not source.is_file() or base.digest(source) != clip['sha256']:
            raise LeftOut(f'the sound {source.name} is missing or damaged')
    return weapon, sounds, sources


def shared_weapon(slot, name, shared, lists):
    """The same of a weapon that is in shared/ already."""
    weapon, sounds = (next((row for row in lists.get(key) or [] if row['slot'] == slot), None) for key in ('armory', 'armoryAudio'))
    if not weapon or not sounds:
        raise LeftOut('it has not been made yet')
    files = [weapon, weapon['firstPerson'], *clips_of(sounds)]
    for row in files:
        if not (shared / row['file']).is_file() or base.digest(shared / row['file']) != row['sha256']:
            raise LeftOut(f'{row["file"]} in {shared} is missing or damaged')
    return weapon, sounds, {row['file']: shared / row['file'] for row in files}


def maps_of(library):
    """The maps the set-up made. Every other map is the player's own and is not looked at any further."""
    return sorted(mark.parent for mark in (library / 'maps').glob(f'*/{MARK}') if (mark.parent / 'map-manifest.json').is_file())


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--library', type=Path, required=True)
    parser.add_argument('--slots', help='without it: all weapons of shared/')
    for name in ('stage', 'sounds'):
        parser.add_argument(f'--{name}', type=Path)
    args = parser.parse_args()
    if bool(args.stage) != bool(args.sounds):
        parser.error('--stage and --sounds go together')
    shared = args.library / 'shared'
    try:
        lists = read_json(shared / 'shared.json')
    except FileNotFoundError:
        raise SystemExit(f'{args.library} has no weapons of the set-up to add to. Nothing was changed.') from None
    table = weapons()
    if args.slots:
        slots = wanted(args.slots, table)
    elif args.stage:
        parser.error('say with --slots which weapons of the stage to add')
    else:
        slots = [row['slot'] for row in lists['armory']]
    names = {slot: row['name'] for slot, row in table.items()} | {row['slot']: row['name'] for row in lists['armory']}
    made = {row['slot']: row for row in read_json(args.sounds / 'armoryAudio.json')} if args.sounds and (args.sounds / 'armoryAudio.json').is_file() else {}

    ready, new, left = [], [], 0
    for slot in slots:
        title = f'Slot {slot} ({names[slot]})'
        try:
            if args.stage and (args.stage / f'source-armory/slot-{slot}.glb').is_file():
                if install(shared, lists, *staged(table[slot], args, made), link=False):
                    new.append(slot)
            ready.append((title, *shared_weapon(slot, names[slot], shared, lists)))
        except LeftOut as reason:
            left += 1
            print(f'{title} is left out: {reason}', flush=True)
    if new:
        patiently(lambda: base.write_json(shared / 'shared.json', lists))

    busy = []
    for pack in maps_of(args.library):
        manifest = read_json(pack / 'map-manifest.json')
        try:
            changed = [title for title, *weapon in ready if install(pack, manifest, *weapon, link=True)]
            if changed:
                patiently(lambda: base.write_json(pack / 'map-manifest.json', manifest))
            print(f'{pack.name}: {", ".join(changed) + " added" if changed else "has them already"}', flush=True)
        except PermissionError:
            busy.append(pack)
    if busy:
        raise SystemExit(f'{busy[0]} is in use. Leave the map in cs-sim, then try again.')
    print(f'{len(ready)} of {len(slots)} weapons are in')
    return LEFT_OUT if left else 0


if __name__ == '__main__':
    sys.exit(main())
