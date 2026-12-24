#!/usr/bin/env python3
"""Packs Counter-Strike 2's bullet marks, impact debris, tracers and shell casings for src/impact-fx.mjs.

Everything comes from the game files; nothing is drawn or invented here:
  scripts/decalgroups.vdata          which bullet marks a surface can get, and how often
  materials/decals/**                those marks: colour, cover, ambient shadow and size in the world
  particles/impact_fx/*.vpcf         what flies off a surface: how many bits, how fast, how long, which pictures
  particles/blood_impact/*.vpcf      the same for a body
  particles/weapons/cs_weapon_fx/*   tracers (speed, length, colour) and ejected casings (speed, spin, life)
  scripts/weapons.vdata              how often a weapon fires a tracer
  weapons/models/**                  which casing a weapon throws, and where from
  weapons/models/shared/shells/**    the casings themselves

Writes:
  assets/impact-fx/decals.png        every bullet mark in one picture. A mark is stored as how much it darkens or
                                     lightens the wall it is on (180 = not at all), so the wall's own light stays right;
                                     cracks in glass keep their own colour and cover instead.
  assets/impact-fx/particles.png     the debris, dust, spark and smoke pictures, cover multiplied in
  assets/impact-fx/casings.png       the casings' textures side by side
  assets/impact-fx/casings.json      the casings' meshes
  src/impact-fx-table.mjs            all numbers, in metres and seconds, and which picture is where

The pictures are the game's, so they stay out of git like the other CS2 textures.

Usage:
  python tools/cs2/export-impact-fx.py [--cs2 <CS2 folder> | --game <pak01_dir.vpk>] [--cache build/cs2-impact-fx]
"""

from __future__ import annotations

import argparse
import importlib.util
import json
import math
import re
import struct
import subprocess
import sys
from pathlib import Path

import numpy as np
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parent))
from cs2_game import HELP as CS2_HELP, game_vpk  # noqa: E402

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from library_path import game_files  # noqa: E402

ROOT = Path(__file__).resolve().parents[2]
UNIT = 0.0254

spec = importlib.util.spec_from_file_location('world_audio', Path(__file__).with_name('extract-world-audio.py'))
world_audio = importlib.util.module_from_spec(spec)
spec.loader.exec_module(world_audio)
parse_kv3 = world_audio.parse_kv3

# Our decal names (src/impact-surfaces.mjs) and the game's groups for them.
DECAL_GROUPS = {
    'concrete': 'Concrete', 'asphalt': 'Asphalt', 'asphalt_grazing': 'Asphalt_Grazing', 'brick': 'Brick', 'rock': 'Rock',
    'plaster': 'Plaster', 'sheetrock': 'Sheetrock', 'tile': 'Tile', 'metal': 'Metal', 'metal_grazing': 'Metal_Grazing',
    'vent': 'Vent', 'computer': 'Computer', 'wood': 'Wood', 'wood_grazing': 'Wood_Grazing', 'glass': 'Glass', 'dirt': 'Dirt',
    'sand': 'Sand', 'snow': 'Snow', 'snow_grazing': 'Snow_Grazing', 'upholstery': 'Upholstery',
    'upholstery_grazing': 'Upholstery_Grazing', 'cardboard': 'Cardboard', 'plastic': 'Plastic', 'rubber': 'Rubber',
}
# Marks on something you can see through: they cannot darken it, so they are laid over it.
OVERLAID = {'glass', 'computer'}
DECAL_TILE, DECAL_COLUMNS, NEUTRAL = 160, 10, 180

# Our debris classes and the game's effect for each. The bits of the ones that fly as little models in the game
# (flecks3.vmdl) are the pictures its cheaper version of the same effect uses.
EFFECTS = {
    'concrete': ('impact_fx/impact_concrete', (35, 39)), 'brick': ('impact_fx/impact_brick', None),
    'dirt': ('impact_fx/impact_dirt', None), 'plaster': ('impact_fx/impact_plaster', (60, 63)),
    'tile': ('impact_fx/impact_tile', None), 'metal': ('impact_fx/impact_metal', None),
    'wood': ('impact_fx/impact_wood', None), 'foliage': ('impact_fx/impact_leaves', None),
    'grass': ('impact_fx/impact_grass', None), 'glass': ('impact_fx/impact_glass', (5, 9)),
    'sand': ('impact_fx/impact_sand', None), 'snow': ('impact_fx/impact_snow', (50, 54)),
    'cloth': ('impact_fx/impact_carpet', (8, 11)), 'plastic': ('impact_fx/impact_plastic', (17, 21)),
    'water': ('impact_fx/impact_wet', None), 'helmet': ('impact_fx/impact_helmet_headshot', None),
    'flesh': ('blood_impact/blood_impact_med', None),
    'headshot': ('blood_impact/blood_impact_high', None),
}
# Parts that are not debris: a smudge over the whole screen, puffs that are models, marks we draw as blood decals and the
# flash that only shows on a teammate.
SKIPPED = re.compile(r'screen|darken_model|ground_decal|localfront|friendly|_cheap')

# Pictures: name -> (texture, first sequence, sequences, frames). Frames of one sequence play over a bit's life.
FLIPBOOKS = {
    'smoke': ('particle/smoke/smokeburst/smokeloop_i_0', 0), 'smokeSoft': ('particle/smoke/smokeburst/smokeloop_i_0_sc', 0),
    'slate': ('particle/smoke/smokeburst/smokeburst_c_slate', 0), 'plume': ('particle/smoke/smokeburst/smokeburst_e', 0),
    'burst': ('particle/simulated/smoke/smoke_gr_burst_10', 0), 'mist': ('particle/simulated/steam/wispy_steam_burst_b', 0),
    'splash': ('particle/fluids/blood/blood_spray_multi', 1), 'spray': ('particle/fluids/blood/blood_spray_top', 0),
    'spatter': ('particle/spray1/spray1', 0),
}
STILLS = {  # 128 px each
    'debris': 'particle/particle_debris_burst/particle_debris_burst_002', 'beamSmoke': 'particle/beam_smoke_01',
    'puff': 'particle/particle_smokegrenade', 'smudge': 'particle/particle_flares/aircraft_hot',
    'glow': 'particle/glow_simple_01', 'star': 'effects/yellowflare', 'flare': 'particle/particle_flares/particle_flare_001',
    'hotline': 'particle/beam_hotwhite', 'drop': 'particle/water_drop', 'square': 'particle/glow_square_blur_01',
    'flame': 'particle/flames/flame_omni', 'oldSmoke': 'particle/smoke1/smoke1', 'light': 'sprites/light_glow04',
    'steam': 'particle/simulated/steam/wispy_steam_set', 'spark': 'effects/spark', 'soft': 'particle/particle_glow_01',
}
SMALL = {  # 64 px each: name -> (texture, first sequence, sequences)
    'flek': ('particle/impact/fleks', 0, 64), 'sparks': ('particle/sparks/sparks', 0, 8), 'leaf': ('particle/leaf/leafdead', 0, 8),
    'pebble': ('particle/pebble1/particle_pebble_1', 0, 4), 'droplet': ('particle/droplets/droplets', 0, 8),
}
# Pictures of streaks fill their cell: a streak's quad is as wide as its picture.
STREAKS = {'spark', 'sparks', 'hotline', 'drop', 'beamSmoke'}
CELL, COLUMNS, FRAMES = 64, 32, 16
SAME_PICTURE = {'particle/vistasmokev1/vistasmokev1_emods': 'smokeSoft', 'particle/smoke/smokeburst/smokeloop_g_1': 'smoke',
                'particle/particle_flares/particle_flare_gray': 'soft', 'particle/smoke/static/static_smoke': 'steam',
                'particle/particle_glow_04': 'soft', 'particle/fluids/blood/blood_spray_med': 'spray',
                'sprites/light_glow02': 'light'}

WEAPONS = {  # our name -> (class in weapons.vdata, model)
    'AK-47': ('ak47', 'ak47/weapon_rif_ak47'), 'Glock-18': ('glock', 'glock18/weapon_pist_glock18'),
    'USP-S': ('usp_silencer', 'usp_silencer/weapon_pist_usp_silencer'), 'Desert Eagle': ('deagle', 'deagle/weapon_pist_deagle'),
    'M4A4': ('m4a1', 'm4a4/weapon_rif_m4a4'), 'AWP': ('awp', 'awp/weapon_snip_awp'),
    'M4A1-S': ('m4a1_silencer', 'm4a1_silencer/weapon_rif_m4a1_silencer'), 'Galil AR': ('galilar', 'galilar/weapon_rif_galilar'),
    'FAMAS': ('famas', 'famas/weapon_rif_famas'), 'MP9': ('mp9', 'mp9/weapon_smg_mp9'), 'MAC-10': ('mac10', 'mac10/weapon_smg_mac10'),
    'Five-SeveN': ('fiveseven', 'fiveseven/weapon_pist_fiveseven'), 'P250': ('p250', 'p250/weapon_pist_p250'),
    'Tec-9': ('tec9', 'tec9/weapon_pist_tec9'), 'SSG 08': ('ssg08', 'ssg08/weapon_snip_ssg08'),
    'P2000': ('hkp2000', 'hkp2000/weapon_pist_hkp2000'), 'Dual Berettas': ('elite', 'elite/weapon_pist_elite'),
    'CZ75-Auto': ('cz75a', 'cz75a/weapon_pist_cz75a'), 'R8 Revolver': ('revolver', 'revolver/weapon_pist_revolver'),
    'MP7': ('mp7', 'mp7/weapon_smg_mp7'), 'MP5-SD': ('mp5sd', 'mp5sd/weapon_smg_mp5sd'), 'UMP-45': ('ump45', 'ump45/weapon_smg_ump45'),
    'P90': ('p90', 'p90/weapon_smg_p90'), 'PP-Bizon': ('bizon', 'bizon/weapon_smg_bizon'), 'Nova': ('nova', 'nova/weapon_shot_nova'),
    'XM1014': ('xm1014', 'xm1014/weapon_shot_xm1014'), 'MAG-7': ('mag7', 'mag7/weapon_shot_mag7'),
    'Sawed-Off': ('sawedoff', 'sawedoff/weapon_shot_sawedoff'), 'M249': ('m249', 'm249/weapon_mach_m249'),
    'Negev': ('negev', 'negev/weapon_mach_negev'), 'SG 553': ('sg556', 'sg556/weapon_rif_sg556'), 'AUG': ('aug', 'aug/weapon_rif_aug'),
    'G3SG1': ('g3sg1', 'g3sg1/weapon_snip_g3sg1'), 'SCAR-20': ('scar20', 'scar20/weapon_snip_scar20'),
}


# --- Reading the game -------------------------------------------------------------------------------------------------

def decompile(args, prefixes, *extra, stamp):
    """Decompiles everything under the given paths into the cache, once per `stamp`."""
    done = args.cache / f'{stamp}.done'
    if done.exists():
        return
    for start in range(0, len(prefixes), 40):
        # The viewer's exit code also counts files it could not read; what is missing is reported when it is used.
        subprocess.run([str(args.viewer), '-i', str(args.game or game_vpk(args.cs2)), '-f', ','.join(prefixes[start:start + 40]), '-d',
                        '-o', str(args.cache), '-q', *extra], cwd=args.cache, stdout=subprocess.DEVNULL)
    done.write_text('')


def read_kv3(path):
    return parse_kv3(path.read_text(encoding='utf-8'))


def span(value, default=(0.0, 0.0)):
    """A number in an effect file as the range it is drawn from."""
    if value is None:
        return default
    if isinstance(value, (int, float)):
        return float(value), float(value)
    kind = value.get('m_nType', 'PF_TYPE_LITERAL')
    if kind in ('PF_TYPE_LITERAL', 'PF_TYPE_PARTICLE_DETAIL_LEVEL'):  # the literal is what full detail uses
        number = float(value.get('m_flLiteralValue') or 0)
        return number, number
    if kind.startswith('PF_TYPE_RANDOM'):
        low, high = float(value.get('m_flRandomMin') or 0), float(value.get('m_flRandomMax') if value.get('m_flRandomMax') is not None else 1)
        return min(low, high), max(low, high)
    if kind == 'PF_TYPE_CONTROL_POINT_COMPONENT':  # how strong an impact is: 1 for every bullet
        return 1.0, 1.0
    if value.get('m_nMapType') == 'PF_MAP_TYPE_REMAP' or 'm_flOutput0' in value:
        low, high = float(value.get('m_flOutput0') or 0), float(value.get('m_flOutput1') if value.get('m_flOutput1') is not None else 1)
        return min(low, high), max(low, high)
    return default


def lean(value):
    """How far a range's draws lean to its low end: the power a fair draw from 0 to 1 is raised to. 1 is not at all."""
    if not isinstance(value, dict) or value.get('m_nType') != 'PF_TYPE_RANDOM_BIASED':
        return 1.0
    amount = max(-0.99, min(0.99, float(value.get('m_flBiasParameter') or 0)))
    if 'EXPONENTIAL' in str(value.get('m_nBiasType')):  # powers from 1 to 20, written as 0 to -1
        return 1 - 19 * amount if amount <= 0 else 1 / (1 + 19 * amount)
    return math.log((1 + amount) / 2) / math.log(0.5)


def vector(value):
    if isinstance(value, dict):
        value = value.get('m_vLiteralValue') or value.get('m_LiteralColor')
    return [float(part or 0) for part in (value or [0, 0, 0])][:3]


def colour(value, default=(255, 255, 255)):
    if isinstance(value, dict):
        value = value.get('m_LiteralColor')
    return [255.0 if part is None else float(part) for part in (value or default)][:3]


def texture_of(renderer):
    for entry in renderer.get('m_vecTexturesInput') or []:
        name = entry.get('m_hTexture') if isinstance(entry, dict) else None
        if name:
            return re.sub(r'\.vtex$', '', name).replace('materials/', '', 1)
    return None


# --- The debris -------------------------------------------------------------------------------------------------------

PICTURES = {path: name for name, path in STILLS.items()} | {path: name for name, (path, _) in FLIPBOOKS.items()} \
    | {path: name for name, (path, _, _) in SMALL.items()} | SAME_PICTURE


def layer(system, fleks, name):
    """One particle system as the numbers the shader needs, or None when it draws nothing we can."""
    count, life, radius, alpha, trail = [0.0, 0.0], [1.0, 1.0], None, [1.0, 1.0], [0.1, 0.1]
    low, high, scatter, spawn = np.zeros(3), np.zeros(3), [0.0, 0.0], 0.0
    tint_low, tint_high = [255.0] * 3, [255.0] * 3
    if system.get('m_ConstantColor'):
        tint_low = tint_high = colour(system['m_ConstantColor'])
    sequence = [int(system.get('m_nConstantSequenceNumber') or 0)] * 2
    turn = False
    leans = {}
    for emitter in system.get('m_Emitters') or []:
        if emitter.get('m_bDisableOperator') or 'Instantaneous' not in emitter['_class']:
            continue
        amount = span(emitter.get('m_nParticlesToEmit'), (100, 100))
        count = [count[0] + amount[0], count[1] + amount[1]]
        leans['count'] = lean(emitter.get('m_nParticlesToEmit'))
    for rule in system.get('m_Initializers') or []:
        if rule.get('m_bDisableOperator'):
            continue
        kind = rule['_class']
        if 'CreateWithinSphere' in kind or 'VelocityRandom' in kind:
            low += vector(rule.get('m_LocalCoordinateSystemSpeedMin'))
            high += vector(rule.get('m_LocalCoordinateSystemSpeedMax'))
            slow, fast = span(rule.get('m_fSpeedMin')), span(rule.get('m_fSpeedMax'))
            scatter = [scatter[0] + slow[0], scatter[1] + fast[1]]
            if 'Sphere' in kind:
                spawn = max(spawn, span(rule.get('m_fRadiusMax'))[1])
        elif 'InitialVelocityNoise' in kind:
            low += vector(rule.get('m_vecOutputMin'))
            high += vector(rule.get('m_vecOutputMax'))
        elif 'InitFloat' in kind:
            field, amount = int(rule.get('m_nOutputField', 3)), span(rule.get('m_InputValue'))
            scale = 'SCALE' in str(rule.get('m_nSetMethod'))
            if field in (1, 3) and not scale:
                leans['life' if field == 1 else 'radius'] = lean(rule.get('m_InputValue'))
            if field == 1:
                life = [life[0] * amount[0], life[1] * amount[1]] if scale else list(amount)
            elif field == 3:
                radius = [radius[0] * amount[0], radius[1] * amount[1]] if scale and radius else list(amount)
            elif field == 7:
                alpha = [alpha[0] * amount[0], alpha[1] * amount[1]] if scale else list(amount)
            elif field == 10 and not scale:
                trail = list(amount)
            elif field == 4:
                turn = turn or amount[1] - amount[0] > 1
        elif 'RandomColor' in kind:
            tint_low, tint_high = colour(rule.get('m_ColorMin')), colour(rule.get('m_ColorMax'))
        elif 'RandomSequence' in kind:
            sequence = [int(rule.get('m_nSequenceMin') or 0), int(rule.get('m_nSequenceMax') or 0)]
    gravity, drag, grow, bias, fade_in, fade_out = 0.0, 0.0, [1.0, 1.0], 0.5, 0.0, 1.0
    for rule in system.get('m_Operators') or []:
        if rule.get('m_bDisableOperator'):
            continue
        kind = rule['_class']
        if 'BasicMovement' in kind:
            gravity, drag = vector(rule.get('m_Gravity'))[2], span(rule.get('m_fDrag'))[1]
        elif 'InterpolateRadius' in kind:
            grow = [span(rule.get('m_flStartScale'), (1, 1))[1], span(rule.get('m_flEndScale'), (1, 1))[1]]
            bias = span(rule.get('m_flBias'), (0.5, 0.5))[1]
        elif 'FadeAndKill' in kind:
            fade_in = float(rule['m_flEndFadeInTime'] if rule.get('m_flEndFadeInTime') is not None else 0.5)
            fade_out = float(rule['m_flStartFadeOutTime'] if rule.get('m_flStartFadeOutTime') is not None else 0.5)
        elif 'FadeOut' in kind:
            last = rule.get('m_flFadeOutTimeMax', rule.get('m_flFadeOutTime', 0.25))
            fade_out = max(0.0, 1 - min(1.0, float(0.25 if last is None else last)))
        elif 'FadeIn' in kind:
            last = rule.get('m_flFadeInTimeMax', rule.get('m_flFadeInTime', 0.25))
            fade_in = min(1.0, float(0.25 if last is None else last))
    if count[1] <= 0 or life[1] <= 0:
        return None
    if radius is None:
        radius = [float(system.get('m_flConstantRadius') or 5)] * 2
    for renderer in system.get('m_Renderers') or []:
        if renderer.get('m_bDisableOperator'):
            continue
        kind = renderer['_class']
        trails = 'RenderTrails' in kind
        picture = None
        if 'RenderModels' in kind and fleks:
            picture, sequence = 'flek', list(fleks)
        elif trails or 'RenderSprites' in kind:
            texture = texture_of(renderer)
            picture = PICTURES.get(texture)
            if picture == 'flek' and sequence == [0, 0]:
                sequence = list(fleks or (0, 4))
        if not picture:
            continue
        size = span(renderer.get('m_flRadiusScale'), (1, 1))[1]
        cover = span(renderer.get('m_flAlphaScale'), (1, 1))[1]
        shade = colour(renderer.get('m_vecColorScale'))
        if trails:  # its head and tail have a tint each; one colour for both is close enough
            shade = [a * (b + c) / 510 for a, b, c in zip(shade, colour(renderer.get('m_vecHeadColorScale')), colour(renderer.get('m_vecTailColorScale')))]
        glowing = 'BLEND_MODE_ADD' in str(renderer.get('m_nOutputBlendMode'))
        # Overbright is for the game's own exposure; past 4 everything is simply white hot here.
        bright = min(4.0, max(0.05, span(renderer.get('m_flOverbrightFactor'), (1, 1))[1] or 1))
        number = lambda values, factor=1.0, digits=4: [round(float(v) * factor, digits) for v in values]
        result = {
            'part': name, 'picture': picture, 'count': [int(round(count[0])), int(round(count[1]))],
            'life': number(life, digits=3), 'radius': number(radius, UNIT * size), 'alpha': number(np.minimum(np.array(alpha) * cover, 1), digits=3),
            'low': number(np.minimum(low, high), UNIT, 3), 'high': number(np.maximum(low, high), UNIT, 3),
            'colour': [number([a * b / 65025 for a, b in zip(tint, shade)], digits=3) for tint in (tint_low, tint_high)],
        }
        for key, power in leans.items():
            if abs(power - 1) > 0.05 and result[key][1] > result[key][0]:
                result[key].append(round(power, 2))
        if scatter[1] > 0:
            result['scatter'] = number(scatter, UNIT, 3)
        if spawn > 0:
            result['spawn'] = round(spawn * UNIT, 4)
        if gravity:
            result['gravity'] = round(gravity * UNIT, 3)
        if drag > 0:  # the game loses this share every 1/30 s
            result['drag'] = round(-30 * math.log(1 - min(drag, 0.95)), 3)
        if grow != [1.0, 1.0]:
            result['grow'] = [round(grow[0], 3), round(grow[1], 3), round(bias, 3)]
        if fade_in > 0:
            result['fadeIn'] = round(fade_in, 3)
        if fade_out < 1:
            result['fadeOut'] = round(fade_out, 3)
        if trails:
            longest = span(renderer.get('m_flMaxLength'), (2000, 2000))[1]
            result['trail'] = [*number(trail, digits=3), round(span(renderer.get('m_flMinLength'))[1] * UNIT, 3), round(min(longest, 200) * UNIT, 3)]
            taper = [round(sum(span(renderer.get(key), (1, 1))) / 2, 3) for key in ('m_flRadiusHeadTaper', 'm_flRadiusTaper')]
            if taper != [1, 1]:
                result['taper'] = taper
        elif turn:
            result['turn'] = 1
        if glowing:
            result['glow'] = round(bright, 2)
        elif bright != 1:
            result['bright'] = round(min(bright, 2), 2)
        if picture in SMALL and SMALL[picture][2] > 1:
            most = SMALL[picture][2] - 1
            result['pick'] = [min(sequence[0], most), min(max(sequence), most)]
        return result
    return None


def debris(folder, name, fleks, missing):
    """An effect and everything it starts, as layers."""
    layers, seen = [], set()

    def visit(path):
        if path in seen or SKIPPED.search(path):
            return
        seen.add(path)
        file = folder / path
        if not file.exists():
            missing.append(path)
            return
        system = read_kv3(file)
        found = layer(system, fleks, path.split('/')[-1][:-5])
        if found:
            layers.append(found)
        for child in system.get('m_Children') or []:
            if child.get('m_ChildRef') and child.get('m_bDisableChild') is not True:
                visit(child['m_ChildRef'])

    visit(f'particles/{name}.vpcf')
    if name.startswith('blood'):
        # The droplets take their colour from the game's blood setting; the mist beside them states it.
        blood = next((row['colour'] for row in layers if row['picture'] == 'mist'), None)
        for row in layers:
            if blood and row['colour'] == [[1.0, 1.0, 1.0]] * 2:
                row['colour'] = blood
    return layers


# --- Pictures ---------------------------------------------------------------------------------------------------------

def sequence_files(folder, texture, sequence):
    """The frames of one sequence of a decompiled texture (a plain texture is one frame)."""
    base = folder / 'materials' / texture
    plain = base.with_suffix('.png')
    found = []
    for path in base.parent.glob(f'{base.name}_seq{sequence}*.png'):
        match = re.fullmatch(rf'{re.escape(base.name)}_seq{sequence}(?:_(\d+))?', path.stem)
        if match:
            found.append((int(match.group(1) or 0), path))
    if found:
        return [path for _, path in sorted(found)]
    return [plain] if plain.exists() else []


def picture(path, size, fill=False):
    """A picture as colour with its cover multiplied in, fitted into a square with a clear edge."""
    pixels = np.asarray(Image.open(path).convert('RGBA'), dtype=np.float32) / 255
    rgb, a = pixels[..., :3], pixels[..., 3:]
    if a.min() > 0.99:  # drawn on black: its brightness is its cover
        a = rgb.max(axis=2, keepdims=True)
    else:
        rgb = rgb * a
    mixed = Image.fromarray((np.concatenate([rgb, a], axis=2) * 255 + 0.5).astype(np.uint8), 'RGBA')
    inner = size - 4
    scale = min(inner / mixed.width, inner / mixed.height)
    mixed = mixed.resize((inner, inner) if fill else (max(1, round(mixed.width * scale)), max(1, round(mixed.height * scale))), Image.LANCZOS)
    cell = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    cell.paste(mixed, ((size - mixed.width) // 2, (size - mixed.height) // 2))
    # Resampling may leave colour a hair above its cover; keep it a valid premultiplied picture.
    out = np.array(cell)
    out[..., :3] = np.minimum(out[..., :3], out[..., 3:])
    return Image.fromarray(out, 'RGBA')


def particle_atlas(folder, missing):
    rows = len(FLIPBOOKS) * 2 + 2 + math.ceil(sum(count for _, _, count in SMALL.values()) / COLUMNS)
    atlas = Image.new('RGBA', (COLUMNS * CELL, rows * CELL), (0, 0, 0, 0))
    where, y = {}, 0
    for name, (texture, sequence) in FLIPBOOKS.items():
        files = sequence_files(folder, texture, sequence)
        if not files:
            missing.append(texture)
        for frame in range(FRAMES if files else 0):
            atlas.paste(picture(files[min(len(files) - 1, frame * len(files) // FRAMES)], CELL * 2), (frame * CELL * 2, y * CELL))
        where[name] = [0, y, 2, FRAMES]
        y += 2
    for index, (name, texture) in enumerate(STILLS.items()):
        files = sequence_files(folder, texture, 0)
        if files:
            atlas.paste(picture(files[len(files) // 3], CELL * 2, name in STREAKS), (index * CELL * 2, y * CELL))
        else:
            missing.append(texture)
        where[name] = [index * 2, y, 2, 1]
    y += 2
    at = 0
    for name, (texture, first, count) in SMALL.items():
        for index in range(count):
            files = sequence_files(folder, texture, first + index)
            if files:
                atlas.paste(picture(files[0], CELL, name in STREAKS), ((at + index) % COLUMNS * CELL, (y + (at + index) // COLUMNS) * CELL))
            else:
                missing.append(f'{texture} #{index}')
        where[name] = [at % COLUMNS, y + at // COLUMNS, 1, 1]
        at += count
    return atlas, where, rows


def to_linear(values):
    return np.where(values <= 0.04045, values / 12.92, ((values + 0.055) / 1.055) ** 2.4)


def decal_groups(folder, missing):
    found = {}

    def visit(node):
        if isinstance(node, dict):
            for key, value in node.items():
                if key.startswith('Impact.') and isinstance(value, dict) and value.get('m_vecOptions'):
                    found[key[7:]] = value['m_vecOptions']
                else:
                    visit(value)

    visit(read_kv3(folder / 'scripts/decalgroups.vdata'))
    tiles, table = [], {}
    for ours, game in DECAL_GROUPS.items():
        rows = []
        for option in found.get(game, []):
            path = folder / option['m_hMaterial']
            if not path.exists():
                missing.append(option['m_hMaterial'])
                continue
            text = path.read_text(encoding='utf-8')
            field = lambda key: (re.search(rf'"{key}"\s+"([^"]*)"', text) or [None, None])[1]
            if not (field('TextureColor') and (folder / field('TextureColor')).exists()):
                missing.append(option['m_hMaterial'])
                continue
            image, share = decal_picture(folder, field, ours in OVERLAID)
            width, height = float(field('DecalWorldWidth')) * UNIT, float(field('DecalWorldHeight')) * UNIT
            rows.append({'tile': len(tiles), 'weight': float(option.get('m_flProbability') or 1),
                         'width': round(width * share, 4), 'height': round(height * share, 4),
                         'variance': round(float(field('DecalSizeVariance') or 0) * UNIT * share, 4)})
            tiles.append(image)
        if rows:
            table[ours] = {'overlay': True, 'marks': rows} if ours in OVERLAID else {'marks': rows}
    height = math.ceil(len(tiles) / DECAL_COLUMNS)
    atlas = Image.new('RGBA', (DECAL_COLUMNS * DECAL_TILE, height * DECAL_TILE), (NEUTRAL, NEUTRAL, NEUTRAL, 0))
    for index, image in enumerate(tiles):
        atlas.paste(image, (index % DECAL_COLUMNS * DECAL_TILE, index // DECAL_COLUMNS * DECAL_TILE))
    return atlas, table, height


def decal_picture(folder, field, overlaid):
    """One bullet mark, cut to its cover around the middle, and which share of the material's size that leaves."""
    load = lambda name, mode: np.asarray(Image.open(folder / name).convert(mode), dtype=np.float32) / 255
    rgb = load(field('TextureColor'), 'RGB')
    cover = load(field('TextureTranslucency'), 'L') if field('TextureTranslucency') and (folder / field('TextureTranslucency')).exists() \
        else np.ones(rgb.shape[:2], np.float32)
    if cover.shape != rgb.shape[:2]:
        cover = np.asarray(Image.fromarray((cover * 255).astype(np.uint8)).resize(rgb.shape[1::-1], Image.LANCZOS), dtype=np.float32) / 255
    shadow = np.ones(rgb.shape[:2], np.float32)
    if (field('TextureAmbientOcclusion') or '').endswith('.png') and (folder / field('TextureAmbientOcclusion')).exists():
        shade = Image.open(folder / field('TextureAmbientOcclusion')).convert('L').resize(rgb.shape[1::-1], Image.LANCZOS)
        shadow = np.asarray(shade, dtype=np.float32) / 255
    ys, xs = np.where(cover > 0.04)
    middle = rgb.shape[0] / 2
    reach = min(middle, max(abs(xs - middle).max(), abs(ys - middle).max()) + 3) if len(xs) else middle
    if overlaid:
        out = np.concatenate([rgb * shadow[..., None], cover[..., None]], axis=2)
    else:
        light = to_linear(rgb)
        # What the mark sits on is not stored anywhere, so the thin rim where it meets the wall stands for the wall.
        rim = (cover > 0.08) & (cover < 0.55)
        weight = rim if rim.sum() > 40 else cover > 0.04
        wall = np.maximum(np.median(light[weight], axis=0) if weight.any() else np.array([0.2] * 3), 0.02)
        ratio = 1 + (light * shadow[..., None] / wall - 1) * cover[..., None]
        out = np.concatenate([np.sqrt(np.clip(ratio, 0, 2)) * NEUTRAL / 255, np.ones_like(cover[..., None])], axis=2)
    image = Image.fromarray((np.clip(out, 0, 1) * 255 + 0.5).astype(np.uint8), 'RGBA')
    box = tuple(round(v) for v in (middle - reach, middle - reach, middle + reach, middle + reach))
    image = image.crop(box).resize((DECAL_TILE - 4, DECAL_TILE - 4), Image.LANCZOS)
    tile = Image.new('RGBA', (DECAL_TILE, DECAL_TILE), (255, 255, 255, 0) if overlaid else (NEUTRAL, NEUTRAL, NEUTRAL, 255))
    tile.paste(image, (2, 2))
    return tile, reach / middle


# --- Tracers and casings ----------------------------------------------------------------------------------------------

def tracer_kind(folder, name):
    system = read_kv3(folder / f'particles/weapons/cs_weapon_fx/weapon_tracers_{name}.vpcf')
    result = {'speed': 20000 * UNIT, 'trail': [0.05, 0.05], 'radius': 1.0 * UNIT, 'alpha': [0.6, 0.7],
              'colour': [[247, 213, 94], [255, 245, 219]], 'longest': 900 * UNIT, 'grow': 0.05, 'fade': [0.2, 0.3, 0.95]}
    for rule in system.get('m_Initializers') or []:
        if rule.get('m_bDisableOperator'):
            continue
        if 'MoveBetweenPoints' in rule['_class']:
            result['speed'] = span(rule.get('m_flSpeedMin'))[1] * UNIT
        elif 'RandomColor' in rule['_class'] and rule.get('m_ColorMin'):
            result['colour'] = [colour(rule['m_ColorMin']), colour(rule.get('m_ColorMax'))]
        elif 'InitFloat' in rule['_class'] and 'SCALE' not in str(rule.get('m_nSetMethod')) and isinstance(rule.get('m_InputValue'), (dict, float)):
            field, amount = int(rule.get('m_nOutputField', 3)), span(rule['m_InputValue'])
            if field == 10:
                result['trail'] = list(amount)
            elif field == 7:
                result['alpha'] = [round(v, 3) for v in amount]
            elif field == 3 and amount[1] > 0:
                result['radius'] = amount[1] * UNIT
    for rule in system.get('m_Operators') or []:
        if 'FadeAndKillForTracers' in rule['_class']:
            result['fade'] = [float(rule.get(key) or 0) for key in ('m_flStartFadeInTime', 'm_flEndFadeInTime', 'm_flStartFadeOutTime')]
        elif 'ColorInterpolate' in rule['_class'] and rule.get('m_ColorFade'):
            result['colour'] = [colour(rule['m_ColorFade'])] * 2
    for renderer in system.get('m_Renderers') or []:
        result['size'] = [float(renderer.get('m_flMinSize') or 0.0005), float(renderer.get('m_flMaxSize') or 0.005)]
        if 'RenderTrails' in renderer['_class']:
            result['longest'] = span(renderer.get('m_flMaxLength'), (900, 900))[1] * UNIT
            result['grow'] = span(renderer.get('m_flLengthFadeInTime'), (0.05, 0.05))[1]
        elif 'RenderRopes' in renderer['_class']:
            # These draw a beam over the whole path and slide the streak along it: the slide is the speed.
            result['speed'] = abs(span(renderer.get('m_flTextureVScrollRate'))[1]) * UNIT or result['speed']
        result['radius'] *= span(renderer.get('m_flRadiusScale'), (1, 1))[1]
        break
    result['wisp'] = any('wisp' in str(child.get('m_ChildRef')) for child in system.get('m_Children') or [])
    clean = lambda v: [clean(x) for x in v] if isinstance(v, list) else round(v, 5) if isinstance(v, float) else v
    result['colour'] = [[round(v / 255, 3) for v in tint] for tint in result['colour']]
    return {key: clean(value) for key, value in result.items() if value is not False}


def casing_motion(folder, name):
    system = read_kv3(folder / f'particles/weapons/cs_weapon_fx/{name}.vpcf')
    result = {'delay': 0.0, 'life': 2.0, 'scale': 1.0}
    for emitter in system.get('m_Emitters') or []:
        result['delay'] = span(emitter.get('m_flStartTime'))[1]
    for rule in system.get('m_Initializers') or []:
        if 'CreateWithinSphere' in rule['_class']:
            low, high = vector(rule.get('m_LocalCoordinateSystemSpeedMin')), vector(rule.get('m_LocalCoordinateSystemSpeedMax'))
            result['low'] = [round(min(a, b) * UNIT, 3) for a, b in zip(low, high)]
            result['high'] = [round(max(a, b) * UNIT, 3) for a, b in zip(low, high)]
        elif 'InitFloat' in rule['_class'] and int(rule.get('m_nOutputField', 3)) == 1:
            result['life'] = span(rule.get('m_InputValue'))[1]
        elif 'InitFloat' in rule['_class'] and int(rule.get('m_nOutputField', 3)) == 3:
            result['scale'] = span(rule.get('m_InputValue'))[1]
    for rule in system.get('m_Operators') or []:
        if 'BasicMovement' in rule['_class']:
            result['gravity'] = round(vector(rule.get('m_Gravity'))[2] * UNIT, 3)
            result['drag'] = round(-30 * math.log(1 - span(rule.get('m_fDrag'))[1]), 3)
        elif 'RotateVector' in rule['_class']:
            result['spin'] = [round(math.radians(float(rule.get(key) or 0)), 2) for key in ('m_flRotRateMin', 'm_flRotRateMax')]
    for rule in system.get('m_Constraints') or []:
        if 'WorldTrace' in rule['_class']:
            result['bounce'] = [round(v, 3) for v in span(rule.get('m_flBounceAmount'))]
    model = None
    for renderer in system.get('m_Renderers') or []:
        if 'RenderModels' in renderer['_class']:
            model = renderer['m_ModelList'][0]['m_model']
            result['scale'] *= span(renderer.get('m_flRadiusScale'), (1, 1))[1]
    result['scale'] = round(result['scale'], 3)
    return result, model


def read_glb(path):
    data = path.read_bytes()
    size = struct.unpack('<I', data[12:16])[0]
    return json.loads(data[20:20 + size]), data[28 + size:]


def accessor(document, blob, index):
    row = document['accessors'][index]
    view = document['bufferViews'][row['bufferView']]
    kind = {5126: np.float32, 5123: np.uint16, 5125: np.uint32, 5121: np.uint8}[row['componentType']]
    width = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4}[row['type']]
    start = view.get('byteOffset', 0) + row.get('byteOffset', 0)
    stride = view.get('byteStride') or width * kind().itemsize
    rows = [np.frombuffer(blob, kind, width, start + stride * i) for i in range(row['count'])]
    return np.array(rows)


def casing_meshes(folder, models, missing):
    meshes, skins, textures = {}, [], {}
    for name, model in models.items():
        path = folder / re.sub(r'\.vmdl$', '.glb', model)
        if not path.exists():
            missing.append(model)
            continue
        document, blob = read_glb(path)
        primitive = document['meshes'][0]['primitives'][0]
        get = lambda key: accessor(document, blob, primitive['attributes'][key])
        source = document['materials'][primitive['material']]['pbrMetallicRoughness']['baseColorTexture']['index']
        uri = document['images'][document['textures'][source]['source']]['uri']
        if uri not in textures:
            textures[uri] = len(skins)
            skins.append(Image.open(path.parent / uri).convert('RGB').resize((128, 128), Image.LANCZOS))
        meshes[name] = {
            'skin': textures[uri], 'position': [round(float(v), 5) for v in get('POSITION').ravel()],
            'normal': [round(float(v), 2) for v in get('NORMAL').ravel()], 'uv': [round(float(v), 4) for v in get('TEXCOORD_0').ravel()],
            'index': [int(v) for v in accessor(document, blob, primitive['indices']).ravel()],
        }
    sheet = Image.new('RGB', (128 * max(1, len(skins)), 128))
    for index, skin in enumerate(skins):
        sheet.paste(skin, (index * 128, 0))
    return {'skins': len(skins), 'meshes': meshes}, sheet


def weapon_rows(folder, missing):
    """Per weapon: how often it shows a tracer, which kind, and the casing it throws."""
    data = read_kv3(folder / 'scripts/weapons.vdata')
    rows, casings, kinds = {}, {}, set()
    for name, (game, model) in WEAPONS.items():
        entry = data.get(f'weapon_{game}') or {}
        every = entry.get('m_nTracerFrequency') or 0
        every = [int(v) for v in every] if isinstance(every, list) else [int(every)] * 2
        kind = re.sub(r'.*weapon_tracers_|\.vpcf.*', '', entry.get('m_szTracerParticle') or 'assrifle')
        row = {'tracer': kind, 'every': every[0]}
        kinds.add(kind)
        if every[1] != every[0]:
            row['everyAlt'] = every[1]
        path = folder / f'weapons/models/{model}.vmdl'
        if path.exists():
            text = path.read_text(encoding='utf-8')
            found = re.findall(r'weapon_shell_casing_(\w+)\.vpcf', text)
            if found:
                row['casing'] = max(set(found), key=found.count)
                # When it leaves the gun: at once, or for a bolt or a pump when the hand works it (frames at 30 a second).
                frame = re.search(r'event_frame = (\d+)(?:(?!event_frame)[\s\S])*?weapon_shell_casing_', text)
                if frame and int(frame.group(1)) > 2:
                    row['eject'] = round(int(frame.group(1)) / 30, 2)
                casings[row['casing']] = None
        else:
            missing.append(f'{model}.vmdl')
        rows[name] = row
    return rows, sorted(casings), sorted(kinds)


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--viewer', type=Path, default=ROOT / 'build/counter-strike-export/source2viewer-cli/Source2Viewer-CLI.exe')
    parser.add_argument('--cs2', help=CS2_HELP)
    parser.add_argument('--game', type=Path, help='pak01_dir.vpk to read instead of the one in the CS2 folder')
    parser.add_argument('--cache', type=Path, default=ROOT / 'build/cs2-impact-fx')
    parser.add_argument('--out', type=Path, default=game_files('assets/impact-fx'))
    parser.add_argument('--table', type=Path, default=ROOT / 'src/impact-fx-table.mjs')
    args = parser.parse_args()
    args.cache = args.cache.resolve()
    args.cache.mkdir(parents=True, exist_ok=True)
    args.out.mkdir(parents=True, exist_ok=True)
    folder, missing = args.cache, []

    decompile(args, ['scripts/decalgroups.vdata_c', 'scripts/weapons.vdata_c', 'particles/impact_fx/', 'particles/blood_impact/',
                     'particles/ambient_fx/ricochet', 'particles/ambient_fx/impact', 'particles/weapons/cs_weapon_fx/'], stamp='effects')
    marks = sorted({re.sub(r'/[^/]+$', '/', path) for path in re.findall(
        r'materials/decals/\w+/\w+\.vmat', (folder / 'scripts/decalgroups.vdata').read_text(encoding='utf-8'))})
    decompile(args, marks, stamp='decals')
    pictures = [*STILLS.values(), *(row[0] for row in FLIPBOOKS.values()), *(row[0] for row in SMALL.values())]
    decompile(args, [f'materials/{texture}.vtex_c' for texture in pictures], stamp='pictures')
    decompile(args, [f'weapons/models/{model}.vmdl_c' for _, model in WEAPONS.values()], stamp='weapons')
    decompile(args, ['weapons/models/shared/shells/'], '-e', 'vmdl_c', '--gltf_export_format', 'glb', '--gltf_export_materials', stamp='shells')

    effects = {name: debris(folder, path, fleks, missing) for name, (path, fleks) in EFFECTS.items()}
    atlas, sprites, rows = particle_atlas(folder, missing)
    atlas.save(args.out / 'particles.png', optimize=True)
    decals, groups, decal_rows = decal_groups(folder, missing)
    decals.save(args.out / 'decals.png', optimize=True)
    weapons, casings, kinds = weapon_rows(folder, missing)
    motions = {name: casing_motion(folder, f'weapon_shell_casing_{name}') for name in casings}
    meshes, skins = casing_meshes(folder, {name: model for name, (_, model) in motions.items() if model}, missing)
    skins.save(args.out / 'casings.png', optimize=True)
    (args.out / 'casings.json').write_text(json.dumps(meshes, separators=(',', ':')), encoding='utf-8')

    compact = lambda value: json.dumps(value, separators=(', ', ': '))
    block = lambda rows_: '{\n' + ''.join(f'  {json.dumps(key)}: {compact(value)},\n' for key, value in rows_.items()) + '}'
    layers = '{\n' + ''.join(f'  {json.dumps(key)}: [\n' + ''.join(f'    {compact(row)},\n' for row in value) + '  ],\n'
                             for key, value in effects.items()) + '}'
    table = f'''// Generated by tools/cs2/export-impact-fx.py from the Counter-Strike 2 files. Metres and seconds; do not edit by hand.

// The bullet marks a surface can get: `tile` in assets/impact-fx/decals.png ({DECAL_COLUMNS} across), how likely it is and its size.
export const DECAL_ATLAS = Object.freeze({{ columns: {DECAL_COLUMNS}, rows: {decal_rows}, neutral: {NEUTRAL} }});
export const BULLET_MARKS = Object.freeze({block(groups)});

// Where a picture is in assets/impact-fx/particles.png: column, row, how many {CELL} px cells it is wide, and its frames.
export const PARTICLE_ATLAS = Object.freeze({{ columns: {COLUMNS}, rows: {rows} }});
export const PICTURES = Object.freeze({block(sprites)});

// What flies off a surface, layer by layer. `low` and `high` bound the launch speed (x and y along the wall, z off it),
// `scatter` adds a random direction, `grow` is [start, end, bias] of the size, fades are shares of the life, `trail` is
// [least, most seconds, shortest, longest metres] of a streak, `glow` adds light and `pick` is which of a row of pictures.
// A third number in `count`, `life` or `radius` is how far it leans to the low end: the power a draw from 0 to 1 is raised to.
// `taper` is a streak's width at its head and tail.
export const DEBRIS = Object.freeze({layers});

// Tracers: `trail` is their length in seconds of flight, `size` their width limits as a share of the picture's width.
export const TRACERS = Object.freeze({block({kind: tracer_kind(folder, kind) for kind in kinds})});

// Casings: launch speed out of the ejection port (x out, y forward, z up), bounce and spin.
export const CASINGS = Object.freeze({block({name: motion for name, (motion, _) in motions.items()})});

// Per weapon: one bullet in `every` shows a tracer (`everyAlt` with the silencer on), and the casing it throws,
// `eject` seconds after the shot when a hand has to work the bolt or pump first.
export const WEAPON_SHOTS = Object.freeze({block(weapons)});
'''
    args.table.write_text(table, encoding='utf-8', newline='\n')
    size = sum(path.stat().st_size for path in args.out.iterdir())
    print(f'{sum(len(g["marks"]) for g in groups.values())} bullet marks, {sum(map(len, effects.values()))} debris layers, '
          f'{len(kinds)} tracers, {len(meshes["meshes"])} casings: {size / 1e6:.1f} MB in {args.out}')
    if missing:
        print('Not in the game files or not readable:', ', '.join(sorted(set(missing))))


if __name__ == '__main__':
    main()
