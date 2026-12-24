"""The weapons that can be added to a finished library one by one (build-weapon.py, add-weapon.py): all the app knows but the guns that are made
together with the maps. Nothing is listed here: the names, models and clips are those of the scripts of tools/cs2 that made them before.
"""
import importlib.util
import json
import re
import sys
from pathlib import Path

CS2 = Path(__file__).resolve().parents[1] / 'cs2'
sys.path[:0] = [str(CS2 / 'base'), str(CS2)]
MODELS = 'weapons/models/'


def load(name):
    """A script of tools/cs2 as a module. Their names have dashes, so they cannot be imported."""
    spec = importlib.util.spec_from_file_location(re.sub(r'\W', '_', name), CS2 / name)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def later_weapons():
    """{slot: row} of slots 46 to 90, whose clips are named after the weapon."""
    audio = load('extract-weapon-audio.py')
    models, folders = {name: model for name, (_, model) in load('export-impact-fx.py').WEAPONS.items()}, {slot: folder for slot, _, folder in load('prepare-knife-armory.py').KNIVES}
    rows = {}
    for row in audio.SLOTS:
        slot, stem = row['slot'], row['draw_clip'].removeprefix('draw_')
        model = f'knife/{folders[slot]}/weapon_{folders[slot]}' if row['kind'] == 'knife' else models[row['name']]
        # The M4A1-S has the clips of the M4A4, but its own reload.
        own = [f'reload={row["reload_clip"]}'] if row.get('reload_clip', f'reload_{stem}') != f'reload_{stem}' else []
        rows[slot] = dict(slot=slot, name=row['name'], kind=row['kind'], model=MODELS + model, clips=row['clip_dir'], stem=stem, own=own)
    return rows


def weapons():
    """{slot: row}: the later weapons, and the knives and grenades of slots.json with what stands there ('base')."""
    sounds = load('base/build-sounds.py').SOUNDS
    base = json.loads((CS2 / 'base/slots.json').read_text(encoding='utf-8'))['slots']
    rows = {row['slot']: dict(slot=row['slot'], name=row['name'], kind=row['kind'], model=row['model'].removesuffix('.glb'),
                              clips=sounds[row['slot']][1]['equip'][1].rsplit('/', 1)[0], base=row) for row in base if row['kind'] != 'gun'}
    return rows | later_weapons()


def wanted(text, rows):
    """The slots of "53,80", each once. An unknown one is a mistake of the caller, not a weapon that did not work out."""
    slots = list(dict.fromkeys(int(slot) for slot in text.split(',')))
    unknown = [str(slot) for slot in slots if slot not in rows]
    if unknown:
        raise SystemExit(f'No weapon that can be added has the slot {", ".join(unknown)}.')
    return slots
