"""Writes src/setup-needs.json: the names of the game files the steps of the set-up ask for, taken from the scripts themselves.

  python tools/setup/needs-tables.py --cs2 <Counter-Strike 2>   writes the table anew
  python tools/setup/needs-tables.py --check                    says whether the scripts still ask for what the table holds

The packaged app has no Python before it has fetched its tools, so src/setup-needs.cjs reads this table. Run it after a change of the names in one
of the scripts below. Only the folders of the weapons' clips come from the game: slots.json has the names of the clips, not where they lie.
Needs numpy and Pillow, because the scripts do. The game is only read.
"""
import argparse
import importlib.util
import json
import re
import sys
from pathlib import Path

sys.dont_write_bytecode = True
TOOLS = Path(__file__).resolve().parents[1]
CS2 = TOOLS / 'cs2'
TABLE = TOOLS.parent / 'src/setup-needs.json'
sys.path[:0] = [str(CS2 / 'base'), str(CS2), str(TOOLS)]
from cs2_game import HELP as CS2_HELP, game_vpk  # noqa: E402
from source2 import Vpk  # noqa: E402

VIEWMODEL = 'animation/anims/viewmodel/'
MODELS = 'weapons/models/'


def load(name):
    spec = importlib.util.spec_from_file_location(re.sub(r'\W', '_', name), CS2 / name)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def base_weapons(sounds, m4):
    """The weapons of slots.json and the two M4s: model, clips and sounds, as export-base.py, build-m4.py and build-sounds.py ask for them."""
    rows = json.loads((CS2 / 'base/slots.json').read_text(encoding='utf-8'))['slots']
    found = [dict(slot=row['slot'], name=row['name'], kind=row['kind'], model=row['model'].removesuffix('.glb'), stems=sorted(set(row['clips'].values())),
                  **({'olderBody': True} if row.get('handBody') == 'legacy' else {})) for row in rows]
    names = {51: 'M4A4', 52: 'M4A1-S'}
    for slot, (model, _) in m4.WEAPONS.items():
        found.append(dict(slot=slot, name=names[slot], kind='gun', model=MODELS + model, stems=['idle_m4a4']))
    for row in found:
        files, events, clips = set(), set(), set()
        for part in sounds.SOUNDS[row['slot']][1].values():
            if part[0] in ('clip', 'swing'):
                clips.add(part[1])
            elif part[0] == 'event':
                events.add(part[1])
            elif part[0] == 'timed':
                clips.add(part[2])
                files.update(name for name, _ in part[3].values())
            elif part[0] in ('queued', 'panned'):
                files.update(name for _, name in part[-1])
            else:
                files.update(part)
        row.update(sounds=sorted(files), events=sorted(events), clips=sorted(clips))
    return found


def other_weapons(audio, impacts, knives, known):
    """The other guns and knives of the app, which the set-up does not make yet. Their shots are named in the game's weapon table."""
    models, folders = {name: model for name, (_, model) in impacts.WEAPONS.items()}, {slot: folder for slot, _, folder in knives.KNIVES}
    # What a knife hits sounds the same for all of them.
    hits = sorted(set(re.findall(r'lookup\("(Weapon_Knife\.\w+)"\)', (CS2 / 'extract-weapon-audio.py').read_text(encoding='utf-8'))))
    found = []
    for row in audio.SLOTS:
        if row['slot'] in known:
            continue
        model = f'knife/{folders[row["slot"]]}/weapon_{folders[row["slot"]]}' if row['kind'] == 'knife' else models[row['name']]
        clips = [f'{row["clip_dir"]}/{row[key]}' for key in ('draw_clip', 'reload_clip', 'light_clip') if key in row]
        found.append(dict(slot=row['slot'], name=row['name'], kind=row['kind'], model=MODELS + model, stems=[], sounds=[], events=hits if row['kind'] == 'knife' else [], clips=clips, table=row['vdata']))
    return found


def clip_folders(rows, clips):
    """Where the clips of each weapon lie: below animation/anims/viewmodel/."""
    where = {}
    for name in clips:
        if name.startswith(VIEWMODEL) and name.endswith('.vnmclip_c'):
            folder, stem = name[len(VIEWMODEL):].rsplit('/', 1)
            where.setdefault(stem.split('.')[0], set()).add(folder)
    for row in rows:
        folders = {name.rsplit('/', 1)[0] for name in row['clips']}
        for stem in row['stems']:
            if len(where.get(stem, ())) != 1:
                raise SystemExit(f'{row["name"]}: the clip {stem} lies in {sorted(where.get(stem, ())) or "no folder"}')
            folders |= where[stem]
        row['folders'] = sorted(folders)


def tables(clips=None, before=None):
    export, team, sounds, m4 = load('base/export-base.py'), load('base/export-team-clips.py'), load('base/build-sounds.py'), load('../setup/build-m4.py')
    blood, utility, impacts, steps = (load(f'export-{name}.py') for name in ('blood-decals', 'utility-assets', 'impact-fx', 'step-sounds'))
    world, audio, hud, knives = load('extract-world-audio.py'), load('extract-weapon-audio.py'), load('export-hud-pictures.py'), load('prepare-knife-armory.py')
    rows = base_weapons(sounds, m4)
    rows += other_weapons(audio, impacts, knives, {row['slot'] for row in rows})
    if clips is None:
        folders = {row['slot']: row['folders'] for row in before['weapons']}
        for row in rows:
            row['folders'] = folders.get(row['slot'], [])
    else:
        clip_folders(rows, clips)
    for row in rows:
        del row['stems']
    arms, *players = export.PLAYERS
    source = (CS2 / 'extract-world-audio.py').read_text(encoding='utf-8')
    icons = (CS2 / 'export-kill-feed-icons.mjs').read_text(encoding='utf-8')
    notices = re.findall(r"'(\w+)'", re.search(r'const NOTICE = \[(.*?)\]', icons, re.S)[1])
    particle = utility.PARTICLE
    # An explosion is put together from three flipbooks (blast_frame).
    blast = [f'explosion_fireballs/{part}/explosion_fireball_01_{part}' for part in ('heat', 'smoke')]
    flipbooks = {file for _, file, _ in utility.BOOKS} | set(blast) | {re.sub(r'_seq\d+$', '', file) for _, file in utility.SINGLES}
    pictures = {*impacts.STILLS.values(), *(row[0] for row in impacts.FLIPBOOKS.values()), *(row[0] for row in impacts.SMALL.values())}
    return {
        'about': 'Written by tools/setup/needs-tables.py from the scripts of tools/cs2. Do not edit it by hand.',
        'weapons': sorted(rows, key=lambda row: row['slot']),
        'arms': arms,
        'players': players,
        # * stands for the name of one folder.
        'stances': [export.CLIPS['world'], *team.STANCES.values()],
        'holds': [f'{team.WORLD}*/*/{start}' for start in ('idle_', 'draw')],
        'steps': sorted({f'{steps.SOUNDS}/{name}' for actions in steps.BANKS.values() for names in actions.values() for name in names}),
        'worldSounds': {'tables': list(world.TABLES), 'events': world.wanted_events({}),
                        'eventPatterns': re.findall(r"for name in events if re\.match\(r'([^']+)', name\)", source)},
        'hudPictures': sorted(f'{hud.IMAGES}/{re.sub(r"_png[.]png$", "_png", re.sub(r"[.]svg$", "", path))}' for path in [*hud.COPIES.values(), 'hud/scope/scope_lens_tga']),
        'notices': notices,
        'blood': [f'blood_decals_{name}' for name in [*blood.SPRAYS, *(f'{group}_{index:02d}' for group in blood.WALL_SETS for index in blood.WALL_VARIANTS)]],
        'flipbooks': sorted(particle + name for name in flipbooks),
        'noise': utility.NOISE,
        'impactPictures': sorted(f'materials/{name}' for name in pictures),
        'decalGroups': sorted(set(impacts.DECAL_GROUPS.values())),
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--cs2', type=Path, help=CS2_HELP)
    parser.add_argument('--check', action='store_true')
    args = parser.parse_args()
    if args.check:
        before = json.loads(TABLE.read_text(encoding='utf-8'))
        now = json.loads(json.dumps(tables(before=before)))
        changed = [key for key in {**before, **now} if before.get(key) != now.get(key)]
        if changed:
            raise SystemExit(f'src/setup-needs.json is out of date ({", ".join(changed)}). Run: python tools/setup/needs-tables.py --cs2 <Counter-Strike 2>')
        return
    table = tables(clips=Vpk(game_vpk(args.cs2)).entries)
    lines = [f'  {json.dumps(key)}: ' + (json.dumps(value) if key != 'weapons' else '[\n    ' + ',\n    '.join(map(json.dumps, value)) + '\n  ]') for key, value in table.items()]
    TABLE.write_text('{\n' + ',\n'.join(lines) + '\n}\n', encoding='utf-8', newline='\n')
    print(f'{len(table["weapons"])} weapons, {len(table["worldSounds"]["events"])} sound events in {TABLE}')


if __name__ == '__main__':
    main()
