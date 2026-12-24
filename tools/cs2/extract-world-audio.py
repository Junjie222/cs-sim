#!/usr/bin/env python3
"""Extracts the world sounds (gunfire, hits, impacts, grenades, bomb, knife, UI) from Counter-Strike 2.

Everything comes from the game files. The sound event tables (soundevents/game_sounds_*.vsndevts) say which samples
an event plays, how loud, at what pitch, how it falls off with distance, how much walls muffle it and which further
events it starts (the far-away layer of a gunshot, for example). The samples are decoded with Source 2 Viewer, mixed to
one channel and stored as Ogg Vorbis, which has no encoder delay and loops cleanly. Nothing is synthesised or edited.

Writes (default assets/audio/world):
  <folder>/<sample>.ogg   the samples, in the same folders as in the game
  index.json              sound event -> samples, volume, pitch, falloff, occlusion, children (see world-sound.mjs)

Distances in the table are metres (1 unit = 0.0254 m). Falloff points are [distance, level, slope in, slope out]: the
game joins them with cubic Hermite curves.

Footstep samples are already shipped in assets/audio/steps; this table only adds how they fall off, as
"Step", "Land" and "Ladder" events without samples.

Usage:
  python tools/cs2/extract-world-audio.py [--cs2 <CS2 folder> | --game <pak01_dir.vpk>] [--out assets/audio/world] [--cache build/cs2-world-audio]
"""

from __future__ import annotations

import argparse
import json
import re
import shutil
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from cs2_game import HELP as CS2_HELP, game_vpk  # noqa: E402

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from library_path import game_files  # noqa: E402

ROOT = Path(__file__).resolve().parents[2]
UNIT = 0.0254
TABLES = ('weapons', 'player', 'physics', 'world', 'footsteps', 'ui')
GUNS = ('AK47', 'AUG', 'AWP', 'bizon', 'CZ75A', 'DEagle', 'ELITE', 'FAMAS', 'FiveSeven', 'G3SG1', 'GalilAR', 'Glock',
        'hkp2000', 'M249', 'M4A4', 'MAC10', 'Mag7', 'MP5', 'MP7', 'MP9', 'Negev', 'Nova', 'P250', 'P90', 'Revolver',
        'Sawedoff', 'SCAR20', 'sg556', 'SSG08', 'tec9', 'UMP45', 'USP', 'XM1014', 'Taser')
GRENADES = ('HEGrenade', 'Flashbang', 'SmokeGrenade', 'Decoy', 'IncGrenade', 'Molotov')
IMPACTS = ('Default', 'Concrete', 'SolidMetal', 'MetalVehicle', 'MetalBarrel', 'MetalGrate', 'Metal_Box', 'ChainLink',
           'Dirt', 'Sand', 'Mud', 'Grass', 'Foliage', 'Snow', 'Tile', 'ceiling_tile', 'Glass', 'GlassBottle', 'Pottery',
           'Computer', 'Carpet', 'Cardboard', 'Plastic_Barrel', 'Plastic_Box', 'Rubber', 'Rubber_Tire', 'Wood',
           'Wood_Solid', 'Wood_Box', 'Wood_Plank', 'Wood_Panel', 'drywall', 'Water', 'Flesh')
# What a map's breakables sound like as they go (tools/csgo/breakables.py names them by their material).
BREAKS = ('Breakable.MatGlass', 'Breakable.MatWood', 'Breakable.MatMetal', 'Breakable.MatConcrete', 'Breakable.MatFlesh',
          'Breakable.Ceiling', 'Breakable.Computer', 'Glass.Break', 'GlassBottle.Break', 'Pottery.Break', 'Wood.Break',
          'Wood_Box.Break', 'Wood_Crate.Break', 'Wood_Furniture.Break', 'Wood_Panel.Break', 'Wood_Plank.Break', 'Wood_Solid.Break',
          'Cardboard.Break', 'Plastic_Box.Break', 'Plastic_Barrel.Break', 'Metal_Box.Break', 'ceiling_tile.Break',
          'radio_computer.break', 'Flesh.Break')

# Which volume group an event belongs to. The first match wins.
GROUPS = (
    ('ui', r'^(UI|UIPanorama)\.'),
    ('steps', r'^(Step|Land|Ladder|Player\.DamageFall|Player\.Swim|Land\.)'),
    ('utility', r'(?i)grenade|^flashbang|^molotov|^decoy|^basesmoke|^inferno|^c4\.|^BaseExplosion|^Player\.PickupC4'),
    ('impacts', r'BulletImpact|^Breakable\.|\.[Bb]reak$|^FX_Ricochet|^BulletBy|^Player\.|^Weapon_Knife\.(Hit|Stab)'),
    ('weapons', r'.'),
)
LOOPS = {'Molotov.Loop', 'Inferno.Loop', 'Molotov.IdleLoop', 'Molotov.Throw.Loop', 'IncGrenade.Throw.Loop'}


def wanted_events(events):
    names = []
    for gun in GUNS:
        names.append(f'Weapon_{gun}.Single')
    names += ['Weapon_M4A1.Silenced', 'Weapon_M4A1.Single', 'Weapon_USP.SilencedShot', 'Weapon_Negev.SingleFocused']
    for grenade in GRENADES:
        for action in ('PullPin', 'PullPin_Grenade_Start', 'PullPin_Grenade', 'Throw', 'Bounce', 'Draw'):
            names.append(f'{grenade}.{action}')
    names += ['BaseGrenade.JumpThrow', 'Grenade.Throw.Gear', 'BaseGrenade.Explode', 'Flashbang.Explode',
              'Flashbang.Ring.Long', 'Flashbang.Ring.Medium', 'Flashbang.Ring.Short', 'BaseSmokeEffect.Sound',
              'SmokeGrenade.Clear', 'SmokeGrenade.Bounce_Can', 'Molotov.Start', 'Molotov.StartFailed', 'Molotov.Loop',
              'Molotov.Extinguish', 'Molotov.Smash', 'Molotov.IdleLoop', 'Molotov.Throw.Loop', 'IncGrenade.Throw.Loop',
              'IncGrenade.Start', 'IncGrenade.StartFailed', 'Inferno.Loop', 'Inferno.FadeOut', 'Inferno.Fire.Ignite',
              'Player.DamageGrenadeBounce']
    names += [f'{name}.BulletImpact' for name in IMPACTS]
    names += BREAKS
    names += ['FX_RicochetSound.Ricochet', 'FX_RicochetSound.Ricochet_Legacy', 'BulletBy.Supersonic.Crack', 'BulletBy.Subsonic']
    names += [name for name in events if re.match(r'Player\.(Damage|Death)(Head|Body)', name)]
    names += ['Player.Death', 'Player.DeathFem', 'Player.DamageKevlar', 'Player.BurnDamage', 'Player.DamageFall', 'Player.Swim']
    names += ['Weapon_Knife.Hit', 'Weapon_Knife.HitWall', 'Weapon_Knife.Slash', 'Weapon_Knife.Stab',
              'Weapon_Knife.Swish.Light', 'Weapon_Knife.Swish.Heavy', 'Weapon_Knife.Hit.Light.Flesh', 'Weapon_Knife.Hit.Heavy.Flesh',
              'Weapon_Knife.Hit.Light.Backstab', 'Weapon_Knife.Hit.Light.Backstab.Flesh', 'Weapon_Knife.Hit.Heavy.Backstab',
              'Weapon_Knife.Hit.Heavy.Backstab.Flesh', 'Weapon_Knife.Hit.Light', 'Weapon_Knife.Hit.Heavy']
    names += ['c4.initiate', 'c4.keypressquiet', 'c4.plant', 'c4.plantquiet', 'c4.disarmstart', 'c4.disarmfinish', 'c4.explode',
              'c4.explode.close', 'c4.shockwave.boom', 'c4.shockwave.hit', 'C4.PlantSound', 'C4.PlantSoundB', 'C4.PlantSound_10sec',
              'C4.PlantSoundB_10sec', 'C4.ExplodeWarning', 'C4.ExplodeTriggerTrip', 'C4.10Seconds', 'Player.PickupC4']
    names += ['UI.DeathNotice', 'UI.DeathMatchBonusKill', 'UI.ArmsRace.Kill1', 'UI.CounterBeep', 'UI.CounterDoneBeep',
              'UIPanorama.round_report_round_won', 'UIPanorama.round_report_round_lost']
    return list(dict.fromkeys(names))


# --- The game's text format (KV3) -------------------------------------------------------------------------------------

TOKEN = re.compile(r'\s+|//[^\n]*|<!--.*?-->|/\*.*?\*/|("""\n?.*?\n?""")|("(?:\\.|[^"\\])*")|([{}\[\]=,])|([^\s{}\[\]=,"]+)', re.S)


def parse_kv3(text):
    tokens = []
    for match in TOKEN.finditer(text):
        token = match.group(1) or match.group(2) or match.group(3) or match.group(4)
        if token:
            tokens.append(token)
    at = 0

    def scalar(token):
        if token.startswith('"""'):
            return token[3:-3].strip('\n')
        if token.startswith('"'):
            return token[1:-1].replace('\\"', '"').replace('\\\\', '\\')
        if token in ('true', 'false'):
            return token == 'true'
        if token == 'null':
            return None
        try:
            return float(token)
        except ValueError:
            return token

    def value():
        nonlocal at
        token = tokens[at]
        at += 1
        if token == '{':
            result = {}
            while tokens[at] != '}':
                key = scalar(tokens[at])
                at += 1
                if tokens[at] == '=':
                    at += 1
                result[key if isinstance(key, str) else str(key)] = value()
                if tokens[at] == ',':
                    at += 1
            at += 1
            return result
        if token == '[':
            result = []
            while tokens[at] != ']':
                result.append(value())
                if tokens[at] == ',':
                    at += 1
            at += 1
            return result
        if token.endswith(':'):  # a flag such as resource:"..." or soundevent:"..."
            return value()
        return scalar(token)

    return value()


# --- Reading the game -------------------------------------------------------------------------------------------------

def decompile(args, names, out):
    """Decodes files from the game archive into `out`, skipping what is already there."""
    pending = list(names)
    while pending:
        batch, size = [], 0
        while pending and size + len(pending[0]) + 1 < 7000:  # Windows limits a command line's length
            size += len(pending[0]) + 1
            batch.append(pending.pop(0))
        # Files that cannot be read fail one by one; main() reports what is missing. The viewer
        # writes its error log to the working folder, so that is the cache.
        out.mkdir(parents=True, exist_ok=True)
        subprocess.run([str(args.viewer.resolve()), '-i', str((args.game or game_vpk(args.cs2)).resolve()), '-o', str(out.resolve()), '-d', '-f', ','.join(batch)],
                       cwd=out, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


def as_list(value):
    if value is None or value == '':
        return []
    return [entry for entry in (value if isinstance(value, list) else [value]) if entry]


def rounded(value, digits=5):
    result = round(float(value), digits)
    return int(result) if result == int(result) else result


def curve_of(event):
    if event.get('use_distance_volume_mapping_curve') is False:
        return None
    points = [[rounded(p[0] * UNIT, 3), rounded(max(0, p[1]), 4), rounded(p[2] / UNIT), rounded(p[3] / UNIT)]
              for p in event.get('distance_volume_mapping_curve') or []]
    return points or None


def resolve(events, name, seen=()):
    """The event with everything it inherits from its base."""
    event = events[name]
    base = event.get('base')
    if isinstance(base, str) and base in events and base not in seen:
        return {**resolve(events, base, (*seen, name)), **event}
    return event


def describe(events, name, files):
    event = resolve(events, name)
    samples = [entry for entry in as_list(event.get('vsnd_files_track_01')) + as_list(event.get('vsnd_files'))
               if not entry.endswith('/null.vsnd')]
    children = [child for key, value in event.items() if key.startswith('soundevent_') for child in as_list(value)
                if child in events] if event.get('enable_child_events') else []
    row = {'files': [files.setdefault(sample, len(files)) for sample in samples]}
    row['group'] = next(group for group, pattern in GROUPS if re.search(pattern, name))
    volume = event.get('volume')
    row['volume'] = rounded(1 if volume is None else volume, 3)
    pitch = event.get('pitch')
    if pitch not in (None, 1):
        row['pitch'] = rounded(pitch, 3)
    low, high = event.get('pitch_random_min') or 0, event.get('pitch_random_max') or 0
    if low or high:
        row['pitchRandom'] = [rounded(low, 3), rounded(high, 3)]
    low, high = event.get('volume_random_min') or 0, event.get('volume_random_max') or 0
    if low or high:
        row['volumeRandom'] = [rounded(low, 3), rounded(high, 3)]
    curve = curve_of(event)
    if curve:
        row['curve'] = curve
    occlusion = event.get('occlusion_intensity')
    if isinstance(occlusion, float) and occlusion:
        row['occlusion'] = rounded(occlusion, 3)
    if isinstance(event.get('delay'), float) and event['delay']:
        row['delay'] = rounded(event['delay'], 3)
    if isinstance(event.get('instance_limit'), float) and event['instance_limit']:
        row['limit'] = int(event['instance_limit'])
    if name in LOOPS:
        row['loop'] = True
    if event.get('is_ui_sound') or row['group'] == 'ui':
        row['flat'] = True
        row.pop('curve', None)
    if children:
        row['children'] = children
    return row


def main():
    parser = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    parser.add_argument('--cs2', help=CS2_HELP)
    parser.add_argument('--game', type=Path, help='pak01_dir.vpk to read instead of the one in the CS2 folder')
    parser.add_argument('--out', type=Path, default=game_files('assets/audio/world'))
    parser.add_argument('--cache', type=Path, default=ROOT / 'build/cs2-world-audio')
    parser.add_argument('--viewer', type=Path, default=ROOT / 'build/counter-strike-export/source2viewer-cli/Source2Viewer-CLI.exe')
    parser.add_argument('--ffmpeg', default='ffmpeg')
    parser.add_argument('--quality', default='3', help='Vorbis quality (-1 to 10)')
    args = parser.parse_args()

    raw = args.cache / 'raw'
    tables = [f'soundevents/game_sounds_{table}.vsndevts' for table in TABLES]
    missing = [f'{table}_c' for table in tables if not (raw / table).exists()]
    if missing:
        decompile(args, missing, raw)
    events = {}
    for table in tables:
        for name, event in parse_kv3((raw / table).read_text(encoding='utf8')).items():
            if isinstance(event, dict):
                events[name] = event

    files, rows, absent = {}, {}, []
    queue = wanted_events(events)
    while queue:
        name = queue.pop(0)
        if name in rows:
            continue
        if name not in events:
            absent.append(name)
            continue
        rows[name] = describe(events, name, files)
        queue += rows[name].get('children', [])
    # The recorded and live footsteps bring their own samples (assets/audio/steps); only the falloff is needed here.
    for name, source in (('Step', 'Base.Footstep'), ('Land', 'Base.Land'), ('Ladder', 'Base.Footstep')):
        row = describe(events, source, {})
        rows[name] = {**row, 'files': [], 'group': 'steps'}
        rows[name].pop('children', None)
        rows[name].pop('volumeRandom', None)

    def wav_of(sample):
        return (raw / sample).with_suffix('.wav')

    def source_of(sample):
        return next((path for path in (wav_of(sample), (raw / sample).with_suffix('.mp3')) if path.exists()), None)

    todo = [f'{sample}_c' for sample in files if not source_of(sample)]
    if todo:
        print(f'decoding {len(todo)} samples')
        decompile(args, todo, raw)

    if args.out.exists():
        shutil.rmtree(args.out)
    args.out.mkdir(parents=True)
    names = {}

    def encode(entry):
        sample, index = entry
        source = source_of(sample)
        if not source:
            return index, None
        target = Path(sample).relative_to('sounds').with_suffix('.ogg')
        (args.out / target).parent.mkdir(parents=True, exist_ok=True)
        subprocess.run([args.ffmpeg, '-v', 'error', '-y', '-i', str(source), '-vn', '-map_metadata', '-1', '-fflags', '+bitexact',
                        '-flags:a', '+bitexact', '-ac', '1', '-c:a', 'libvorbis', '-q:a', args.quality, str(args.out / target)], check=True)
        return index, target.as_posix()

    with ThreadPoolExecutor(max_workers=4) as pool:
        for index, target in pool.map(encode, list(files.items())):
            names[index] = target
    lost = {index for index, target in names.items() if target is None}
    if lost:
        print('no sample in the archive for:', *(sample for sample, index in files.items() if index in lost), sep='\n  ')
    # The table keeps only samples that exist, renumbered in order.
    order = [index for index in sorted(names) if index not in lost]
    renumber = {index: position for position, index in enumerate(order)}
    for row in rows.values():
        row['files'] = [renumber[index] for index in row['files'] if index in renumber]
    table = {'version': 1, 'units': 'metres', 'files': [names[index] for index in order], 'events': dict(sorted(rows.items()))}
    lines = ['{"version":1,"units":"metres","files":[']
    lines.append(',\n'.join(json.dumps(name) for name in table['files']))
    lines.append('],"events":{')
    lines.append(',\n'.join(f'{json.dumps(name)}:{json.dumps(row, separators=(",", ":"))}' for name, row in table['events'].items()))
    lines.append('}}\n')
    (args.out / 'index.json').write_text('\n'.join(lines), encoding='utf8', newline='\n')
    size = sum(path.stat().st_size for path in args.out.rglob('*') if path.is_file())
    print(f'{len(order)} samples, {len(rows)} events, {size / 1e6:.1f} MB in {args.out}')
    if absent:
        print('not in the event tables:', ', '.join(absent))


if __name__ == '__main__':
    sys.exit(main())
