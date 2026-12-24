"""Builds the sounds of the slots in slots.json: <out>/wav/*.wav and <out>/armoryAudio.json.

  python tools/cs2/base/build-sounds.py --cs2 <Counter-Strike 2> [--out build/cs2-base/sounds] [--slots 0,1,43]

Everything comes from the installed game, which is only read. A single sound is the game's file decoded to WAV. Draw sounds are
mixed from the events the game's own draw clip fires, as tools/cs2/extract-weapon-audio.py does for the other weapons. The
reloads of slots 32, 43, 44 and 45 are put together from the samples and times below. The M4s (51 and 52) are not in slots.json:
name them with --slots, or let extract-weapon-audio.py make them with the other weapons. --slots also takes the weapons of that
tool, 46 to 90: their files are put together by its rules and are the same as the ones it writes. Source 2 Viewer decodes the files, and
ffmpeg those the game keeps as MP3. install-base.py --sounds <out> puts the result into the map packs.
"""
import argparse
import importlib.util
import json
import shutil
import sys
import wave
from pathlib import Path

import numpy as np

from rig_glb import slot_rows

REPO = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(REPO / 'tools/cs2'))
from cs2_game import HELP as CS2_HELP, game_vpk  # noqa: E402

RATE = 44100
ACTIONS = ('fire', 'secondary', 'equip', 'reload', 'hit', 'zoomIn', 'zoomOut')

# What an action is made of: a list of the game's files, ('clip', viewmodel clip) for a mix of the events it fires, ('swing', clip)
# for the files of the swish that clip fires, ('event', name) for the files of a sound event, or one of the reloads below.
KNIFE = {'secondary': ['weapons/knife/knife_stab'], 'hit': ['weapons/knife/knife_hit1', 'weapons/knife/knife_hit2']}


def knife(slug, folder, stem):
    return slug, {'fire': ('swing', f'knife/{folder}/light_miss1_{stem}'), 'equip': ('clip', f'knife/{folder}/draw_{stem}'), **KNIFE}


def grenade(slot, folder, stem, event):
    return f'grenade-{slot}', {'equip': ('clip', f'grenade/{folder}/draw_{stem}'), 'fire': ('event', event)}


SOUNDS = {
    0: ('ak47', {'fire': [f'weapons/ak47/ak47_0{i}' for i in (1, 2, 3, 4)], 'equip': ['weapons/ak47/ak47_draw'],
                 'reload': ['weapons/ak47/ak47_clipout_01']}),
    1: ('glock', {'fire': ['weapons/glock18/glock_01', 'weapons/glock18/glock_02'], 'equip': ('clip', 'pistol/pistol_glock18/draw_glock'),
                  'reload': ['weapons/glock18/glock_clipout']}),
    12: knife('karambit', 'knife_karambit', 'karambit'),
    32: ('p250', {'fire': ['weapons/p250/p250_01'], 'equip': ('clip', 'pistol/pistol_p250/draw_p250'),
                  'reload': ('panned', [(.400, 'weapons/p250/p250_clipout'), (.833, 'weapons/p250/p250_clipin'),
                                        (.933, 'weapons/p250/p250_addammo_01'), (1.500, 'weapons/p250/p250_slideback'),
                                        (1.667, 'weapons/p250/p250_sliderelease')])}),
    33: knife('m9', 'knife_m9', 'm9'),
    34: knife('tknife', 'knife_default_t', 'default_t'),
    35: knife('ctknife', '_default_knife', 'knife'),
    36: knife('butterfly', 'knife_butterfly', 'butterfly'),
    37: grenade(37, 'grenade_hegrenade', 'hegrenade', 'HEGrenade.Throw'),
    38: grenade(38, 'grenade_flashbang', 'flashbang', 'Flashbang.Throw'),
    39: grenade(39, 'grenade_smokegrenade', 'smoke', 'SmokeGrenade.Throw'),
    40: grenade(40, 'grenade_molotov', 'molotov', 'Molotov.Throw'),
    41: grenade(41, 'grenade_incendiary', 'incendiary', 'IncGrenade.Throw'),
    42: grenade(42, '_default_grenade', 'grenade', 'Decoy.Throw'),
    43: ('awp', {'fire': ['weapons/awp/awp_01', 'weapons/awp/awp_02'], 'equip': ['weapons/awp/awp_draw'],
                 'reload': ('queued', 3.666667, [(.30, 'weapons/awp/awp_clipout'), (1.00, 'weapons/awp/awp_clipin'),
                                                 (2.00, 'weapons/awp/awp_boltback'), (2.80, 'weapons/awp/awp_boltforward')]),
                 'zoomIn': ['weapons/awp/zoom'], 'zoomOut': ['weapons/awp/awp_zoom_out']}),
    44: ('deagle', {'fire': ['weapons/deagle/deagle_01', 'weapons/deagle/deagle_02'], 'equip': ('clip', 'pistol/pistol_deagle/draw_deagle'),
                    'reload': ('queued', 2.2, [(.30, 'weapons/deagle/de_clipout'), (1.00, 'weapons/deagle/de_clipin'),
                                               (1.50, 'weapons/deagle/de_slideback'), (1.90, 'weapons/deagle/de_slideforward')])}),
    # The reload takes its times from the game's clip.
    45: ('usp', {'fire': ['weapons/usp/usp_01'], 'equip': ('clip', 'pistol/_default_pistol/draw_silenced_pistol'),
                 'reload': ('timed', 2.2, 'pistol/_default_pistol/reload_pistol', {
                     'Weapon_USP.Clipout': ('weapons/usp/usp_clipout', 1.0), 'Weapon_USP.Clipin': ('weapons/usp/usp_clipin', .3),
                     'Weapon_USP.AddAmmo': ('weapons/usp/usp_addammo_01', .6), 'Weapon_USP.Slideback': ('weapons/usp/usp_slideback', 1.0),
                     'Weapon_USP.Sliderelease': ('weapons/usp/usp_sliderelease', 1.0)})}),
    51: ('m4a4', {'fire': ('event', 'Weapon_M4A4.Single'), 'equip': ('clip', 'rifle/rifle_m4a4/draw_m4a4'),
                  'reload': ('clip', 'rifle/rifle_m4a4/reload_m4a4')}),
    52: ('m4a1s', {'fire': ('event', 'Weapon_M4A1.Silenced'), 'equip': ('clip', 'rifle/rifle_m4a4/draw_m4a4'),
                   'reload': ('clip', 'rifle/rifle_m4a4/reload_silent_m4a4')}),
}
NAMES = {'zoomIn': 'zoom-in', 'zoomOut': 'zoom-out'}


def load_audio_tool():
    spec = importlib.util.spec_from_file_location('extract_weapon_audio', REPO / 'tools/cs2/extract-weapon-audio.py')
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def vsnd(name):
    return f'sounds/{name}.vsnd'


def queued(read, total, parts):
    """Mono; a part starts at its time, or when the one before it has ended."""
    data = np.zeros(0, '<i2')
    for at, name in parts:
        data = np.concatenate([data, np.zeros(max(0, round(RATE * at) - len(data)), '<i2'), read(name)])
    return np.concatenate([data, np.zeros(max(0, round(RATE * total) - len(data)), '<i2')]), 1


def timed(read, total, events, samples):
    """Stereo; every event of the clip at its frame and level."""
    data = np.zeros(round(RATE * total), '<i2')
    for frame, event in events:
        name, volume = samples[event]
        part = read(name).astype(np.float32) * np.float32(volume)
        start = round(RATE * (frame / 30.0))
        end = min(len(data), start + len(part))
        data[start:end] += np.clip(part[:end-start], -32768, 32767).astype('<i2')
    return np.repeat(data, 2), 2


def panned(read, parts):
    """Stereo; the parts are added up, each in the middle at equal power."""
    parts = [(int(at * 1000 + .5) * RATE // 1000, read(name)) for at, name in parts]
    data = np.zeros(max(start + len(part) for start, part in parts))
    for start, part in parts:
        data[start:start+len(part)] += part * 2 ** -.5
    return np.repeat(np.clip(np.rint(data), -32768, 32767).astype('<i2'), 2), 2


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--cs2', type=Path, help=CS2_HELP)
    parser.add_argument('--out', type=Path, default=REPO / 'build/cs2-base/sounds', help='output and cache folder (default build/cs2-base/sounds)')
    parser.add_argument('--s2v', type=Path, default=REPO / 'build/counter-strike-export/source2viewer-cli/Source2Viewer-CLI.exe', help='Source2Viewer-CLI.exe')
    parser.add_argument('--ffmpeg', default='ffmpeg')
    parser.add_argument('--threads', type=int, default=4)
    parser.add_argument('--slots', help='only these slots, for example 0,1,43')
    args = parser.parse_args()
    # Names the shared code looks for.
    # A small game folder lists the files of its own weapons only, so a list of an earlier run may not have these.
    args.refresh_index, args.force = bool(args.slots), False
    args.out, args.s2v = args.out.resolve(), args.s2v.resolve()
    args.events = args.out / 'evidence/game_sounds_weapons.vsndevts'
    args.vdata = args.out / 'evidence/weapons.vdata'

    audio = load_audio_tool()
    vpk, out = game_vpk(args.cs2), args.out
    for folder in ('evidence', 'work', 'raw/wav', 'wav'):
        (out / folder).mkdir(parents=True, exist_ok=True)
    (out / 'armoryAudio.json').unlink(missing_ok=True)  # so that a run that stops leaves no table of an earlier one
    rows = [int(slot) for slot in args.slots.split(',')] if args.slots else [row['slot'] for row in slot_rows()]
    recipes = {slot: SOUNDS[slot] for slot in rows if slot in SOUNDS}
    others = [slot for slot in dict.fromkeys(rows) if slot not in SOUNDS]
    later = audio.chosen_slots(','.join(map(str, others))) if others else []
    try:
        clips = {part[2] if part[0] == 'timed' else part[1] for _, actions in recipes.values() for part in actions.values()
                 if part[0] in ('clip', 'swing', 'timed')}
        audio.ensure_metadata(out, args, vpk)
        audio.ensure_clips(out, args, vpk, sorted(clips.union(audio.required_clips(later))))
        events = audio.parse_soundevents(args.events)
        read_clip = lambda name: audio.parse_clip(audio.clips_root(out) / f'{name}.vnmclip')

        # Every file to write: ('copy', file of the game), ('mix', plan) or a reload.
        plan = []
        for slot, (slug, actions) in recipes.items():
            for action in (name for name in ACTIONS if name in actions):
                part = actions[action]
                if part[0] == 'clip':
                    plan.append((slot, action, f'{slug}-{action}.wav', ('mix', audio.clip_mix(events, '', part[1], read_clip(part[1])))))
                    continue
                if part[0] in ('queued', 'timed', 'panned'):
                    plan.append((slot, action, f'{slug}-{action}.wav', part))
                    continue
                if part[0] == 'swing':
                    fired = [name for _, name in read_clip(part[1])['events']]
                    swish = [name for name in fired if 'swish' in name.lower() and 'gear' not in name.lower()]
                    light = [name for name in swish if 'light' in name.lower()]
                    part = ('event', (light or swish or ['Weapon_Knife.Swish.Light'])[0])
                if part[0] == 'event':
                    files = audio.unique_files(audio.find_event(events, part[1]))
                else:
                    files = [vsnd(name) for name in part]
                stem = {'secondary': 'knife-stab', 'hit': 'knife-hit'}.get(action) or f'{slug}-{"throw" if slug.startswith("grenade") else NAMES.get(action, action)}'
                numbered = len(files) > 1 or action == 'fire' and not slug.startswith('grenade')
                plan += [(slot, action, f'{stem}-{i}.wav' if numbered else f'{stem}.wav', ('copy', file)) for i, file in enumerate(files)]
        for entry, action, clip in audio.iter_slots_actions(audio.build_plan(events, audio.parse_vdata(args.vdata), audio.clips_root(out), later) if later else []):
            plan.append((entry['slot'], action, clip['output'], ('copy', clip['vsnd']) if clip['kind'] == 'sample' else ('mix', clip)))

        needed = set()
        for *_, part in plan:
            if part[0] == 'copy':
                needed.add(part[1])
            elif part[0] == 'mix':
                needed.update(layer['vsnd'] for layer in part[1]['layers'])
            elif part[0] == 'timed':
                needed.update(vsnd(name) for name, _ in part[3].values())
            else:
                needed.update(vsnd(name) for _, name in part[-1])
        folders = sorted({name.rsplit('/', 1)[0] + '/' for name in needed})
        index = audio.s2v_lookup(args.s2v, vpk, ','.join(folders), out / 'work')
        audio.extract_raw_wavs(out, args, vpk, index, sorted(needed))

        def read(name):
            channels, rate, _, samples = audio.read_wav_pcm(out / audio.raw_rel_for_vsnd(vsnd(name)))
            if channels != 1 or rate != RATE:
                raise audio.ToolError(f'{name}: expected mono at {RATE} Hz')
            return np.asarray(samples, dtype='<i2')

        armory = {}
        for slot, action, name, part in plan:
            target = out / 'wav' / name
            if part[0] == 'copy':
                shutil.copyfile(out / audio.raw_rel_for_vsnd(part[1]), target)
            elif part[0] == 'mix':
                audio.mix_composite(part[1], out, target)
            else:
                if part[0] == 'queued':
                    data, channels = queued(read, part[1], part[2])
                elif part[0] == 'panned':
                    data, channels = panned(read, part[1])
                else:
                    data, channels = timed(read, part[1], read_clip(part[2])['events'], part[3])
                with wave.open(str(target), 'wb') as handle:
                    handle.setparams((channels, 2, RATE, 0, 'NONE', None))
                    handle.writeframes(data.tobytes())
            armory.setdefault(slot, {'slot': slot}).setdefault(action, []).append(
                {'file': f'source-audio/{name}', 'sha256': audio.sha256_file(target)})
    except audio.ToolError as error:
        raise SystemExit(f'FAIL: {error}')
    (out / 'armoryAudio.json').write_text(json.dumps([armory[slot] for slot in sorted(armory)], indent=2) + '\n', encoding='utf-8')
    print(f'{len(armory)} slots, {len({name for _, _, name, _ in plan})} files in {out}')


if __name__ == '__main__':
    main()
