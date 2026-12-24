"""Bake a CS2 map's sky panorama into the cs-sim sky layer (sky-panorama.png).

usage: python bake-sky.py <game csgo dir> <map vpk> <entities.vents> <output png> --s2v <Source2Viewer-CLI.exe> --work <dir>

The map's first enabled env_sky names a sky.vfx material whose SkyTexture is an HDR equirectangular panorama. CS2
looks it up at u = (env_sky yaw - azimuth) / 360, with the azimuth measured from Source +x towards +y and the
zenith on the top row. The output folds the yaw in, so column u faces azimuth -360u, and applies the entity's
brightness scale and tint and the material's exposure bias, rolled off to 0..1 and sRGB encoded. Below the horizon,
which CS2 hides behind 3D skybox scenery, it fades to the haze just above the horizon. Maps whose sky
only lights the scene (a *_lighting material) get no panorama and keep the app's gradient sky.
"""
import argparse
import os
import re
import subprocess
import sys
from pathlib import Path

os.environ['OPENCV_IO_ENABLE_OPENEXR'] = '1'
import cv2  # noqa: E402
import numpy as np  # noqa: E402
from PIL import Image  # noqa: E402

from map_entities import number, parse_entities, vector  # noqa: E402

WIDTH, HEIGHT = 2048, 1024

parser = argparse.ArgumentParser()
parser.add_argument('game', type=Path)
parser.add_argument('vpk', type=Path)
parser.add_argument('entities', type=Path)
parser.add_argument('output', type=Path)
parser.add_argument('--s2v', type=Path, required=True)
parser.add_argument('--work', type=Path, required=True)
args = parser.parse_args()

sky = None
for entity in parse_entities(args.entities.read_text(encoding='utf-8', errors='replace')):
    if entity['classname'] != 'env_sky' or not isinstance(entity.get('skyname'), str) or not entity['skyname']:
        continue
    tint = entity.get('tint_color')
    row = {
        'material': entity['skyname'],
        'disabled': entity.get('StartDisabled') is True,
        'yaw': vector(entity, 'angles')[1],
        'brightness': number(entity, 'brightnessscale', 1.0),
        'tint': [float(v) / 255 for v in tint[:3]] if isinstance(tint, list) and len(tint) >= 3 else [1.0, 1.0, 1.0],
    }
    if sky is None or (sky['disabled'] and not row['disabled']):
        sky = row
if sky is None:
    sys.exit('The map has no env_sky.')
# Lighting-only skies (Ancient's *_lighting) feed the bake and image-based light; the visible sky is scenery.
if Path(sky['material']).stem.endswith('_lighting'):
    sys.exit(f'{sky["material"]} only lights the map.')

args.work.mkdir(parents=True, exist_ok=True)
compiled = sky['material'] + '_c'
for archive in (args.vpk, args.game / 'pak01_dir.vpk'):
    subprocess.run([str(args.s2v), '-i', str(archive), '-f', compiled, '-d', '-o', str(args.work)],
                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    if (args.work / sky['material']).exists():
        break
vmat_path = args.work / sky['material']
if not vmat_path.exists():
    sys.exit(f'Could not decompile {sky["material"]}.')
vmat = vmat_path.read_text(encoding='utf-8', errors='replace')
if not re.search(r'"shader"\s+"sky\.vfx"', vmat):
    sys.exit(f'{sky["material"]} is not a sky.vfx panorama.')


def vmat_number(key):
    match = re.search(rf'"{key}"\s+"([-\d.]+)"', vmat)
    return float(match[1]) if match else 0.0


texture = re.search(r'"SkyTexture"\s+"([^"]+)"', vmat)
if not texture or not (args.work / texture[1]).exists():
    sys.exit(f'{sky["material"]} has no exported SkyTexture.')
# Not cv2.imread: it cannot open a path with letters outside the Windows code page.
hdr = cv2.imdecode(np.fromfile(args.work / texture[1], np.uint8), cv2.IMREAD_UNCHANGED)
if hdr is None or hdr.ndim != 3 or hdr.shape[1] != 2 * hdr.shape[0]:
    sys.exit('The sky texture is not an equirectangular panorama.')
rgb = hdr[:, :, 2::-1].astype(np.float32)  # OpenCV reads BGR(A).
rgb = cv2.resize(rgb, (WIDTH, HEIGHT), interpolation=cv2.INTER_AREA)
# Fold the entity's yaw in: output column u shows texture column u + yaw / 360.
rgb = np.roll(rgb, -int(round(sky['yaw'] / 360 * WIDTH)), axis=1)
scale = sky['brightness'] * 2 ** (vmat_number('g_flBrightnessExposureBias') + vmat_number('g_flRenderOnlyExposureBias'))
linear = np.clip(rgb * scale * np.array(sky['tint'], dtype=np.float32), 0, None)
# CS2 always covers the lower half with the 3D skybox's scenery, which is not part of the scene. Fill it with the
# haze just above the horizon so a free camera looking down past the map sees a horizon, not the unfinished half.
haze = linear[int(HEIGHT * 0.44):HEIGHT // 2].mean(axis=(0, 1))
rows = (np.arange(HEIGHT, dtype=np.float32) + 0.5) / HEIGHT
blend = np.clip((rows - 0.49) / 0.04, 0, 1)
blend = (blend * blend * (3 - 2 * blend))[:, None, None]
linear = linear * (1 - blend) + haze * blend
linear = 1 - np.exp(-linear)
srgb = np.where(linear <= 0.0031308, linear * 12.92, 1.055 * np.power(linear, 1 / 2.4) - 0.055)
args.output.parent.mkdir(parents=True, exist_ok=True)
Image.fromarray(np.clip(np.round(srgb * 255), 0, 255).astype(np.uint8), 'RGB').save(args.output, optimize=True)
print(f'{args.output} {WIDTH}x{HEIGHT} {args.output.stat().st_size / 1024 ** 2:.1f} MiB from {sky["material"]}, '
      f'yaw {sky["yaw"]}, scale {scale:.2f}')
