"""Bake a CS2 map's lightmaps into the cs-sim baked-lighting layer (baked-irradiance.png).

usage: python bake-lightmap.py <map vpk> <codename> <entities.vents> <output png> --s2v <Source2Viewer-CLI.exe> --work <dir>

CS2 lights a lightmapped surface as albedo * (irradiance + sun * N.L * baked sun shadow). irradiance.vtex_c holds the
sky light and bounces (HDR) and the red channel of direct_light_shadows.vtex_c holds the sun's baked shadow; the sun
itself is applied at runtime. The output is a 4096 RGBA PNG on the same atlas the scene's TEXCOORD_1 indexes
(pack-cs-map.py --keep-lightmap-uv):

- RGB: irradiance divided by the light_environment brightness and by RANGE, sRGB encoded, so the app restores it as
  lightMapIntensity = sun intensity * RANGE and the sky-to-sun balance stays the map's own.
- A: the red channel of direct_light_shadows, copied as it is.

It also prints diagnostics for the CS2 shading port: the lightmap version of world.vwrld_c, the native size of each
atlas (CS2 filters the baked shadow with a cubic B-spline only when the atlas is wider than 4096), and the shadow
mask's statistics on chart texels and gutter texels (irradiance 0), which show which way round the mask is.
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

RANGE = 2.0
SIZE = 4096
BYTE_LIMIT = 48 * 1024 ** 2

parser = argparse.ArgumentParser()
parser.add_argument('vpk', type=Path)
parser.add_argument('code')
parser.add_argument('entities', type=Path)
parser.add_argument('output', type=Path)
parser.add_argument('--s2v', type=Path, required=True)
parser.add_argument('--work', type=Path, required=True)
args = parser.parse_args()
work = args.work.resolve()
work.mkdir(parents=True, exist_ok=True)


def decode(name):
    """Decode one lightmap texture with Source 2 Viewer, running from the work directory."""
    entry = f'maps/{args.code}/lightmaps/{name}.vtex_c'
    subprocess.run([str(args.s2v), '-i', str(args.vpk.resolve()), '-f', entry, '-d', '-o', str(work)],
                   cwd=work, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=False)
    found = sorted((work / 'maps' / args.code / 'lightmaps').glob(f'{name}.*'))
    return found[0] if found else None


def world_lightmap_version():
    """m_nLightmapVersionNumber / m_nLightmapGameVersionNumber / m_vLightmapUvScale of the map's world.vwrld_c."""
    entry = f'maps/{args.code}/world.vwrld_c'
    result = subprocess.run([str(args.s2v), '-i', str(args.vpk.resolve()), '-f', entry, '-b', 'DATA'], cwd=work,
                            capture_output=True, text=True, errors='replace', check=False)
    found = {}
    for key in ('m_nLightmapVersionNumber', 'm_nLightmapGameVersionNumber', 'm_vLightmapUvScale'):
        values = re.findall(rf'{key}\s*=\s*(\[[^\]]*\]|[-\d.]+)', result.stdout)
        if values:
            found[key] = values[-1]
    return found


def sun_brightness():
    text = args.entities.read_text(encoding='utf-8', errors='replace')
    for block in re.split(r'\n====\d+====\n', text):
        if not re.search(r'^classname\s+"light_environment"', block, re.M):
            continue
        brightness = re.search(r'^brightness\s+(-?[\d.]+)\s*$', block, re.M)
        scale = re.search(r'^brightnessscale\s+(-?[\d.]+)\s*$', block, re.M)
        value = float(brightness[1]) * (float(scale[1]) if scale else 1.0) if brightness else 0.0
        if value > 0:
            return value
    print('no light_environment brightness; using 1.0', file=sys.stderr)
    return 1.0


def srgb(linear):
    linear = np.clip(linear, 0.0, 1.0)
    return np.where(linear <= 0.0031308, linear * 12.92, 1.055 * np.power(linear, 1 / 2.4) - 0.055)


print(f'world lightmap version: {world_lightmap_version()}')
irradiance_path = decode('irradiance')
if irradiance_path is None:
    sys.exit(f'{args.code} has no irradiance lightmap')
irradiance = cv2.imread(str(irradiance_path), cv2.IMREAD_UNCHANGED)
if irradiance is None or irradiance.ndim != 3:
    sys.exit(f'could not read {irradiance_path}')
size = min(SIZE, irradiance.shape[0], irradiance.shape[1])
print(f'irradiance atlas {irradiance.shape[1]}x{irradiance.shape[0]} ({irradiance_path.suffix}), output {size}x{size}')
gutter = irradiance[..., :3].max(axis=-1) <= 0
rgb = cv2.resize(irradiance[..., 2::-1].astype(np.float32), (size, size), interpolation=cv2.INTER_AREA)
del irradiance
if irradiance_path.suffix.lower() != '.exr':
    rgb = rgb / 255.0 if rgb.max() > 1.5 else rgb
    rgb = np.where(rgb <= 0.04045, rgb / 12.92, np.power((rgb + 0.055) / 1.055, 2.4))
brightness = sun_brightness()
encoded = np.round(srgb(rgb / (brightness * RANGE)) * 255).astype(np.uint8)
clipped = float((rgb / (brightness * RANGE) > 1).mean())
del rgb

shadows_path = decode('direct_light_shadows')
if shadows_path is not None:
    channels = np.asarray(Image.open(shadows_path).convert('RGBA'))
    shadows = channels[..., 0]
    print(f'direct_light_shadows atlas {channels.shape[1]}x{channels.shape[0]}, channel means '
          f'{[round(float(channels[..., c].mean()) / 255, 4) for c in range(4)]}')
    mask = cv2.resize(gutter.astype(np.uint8), (shadows.shape[1], shadows.shape[0]), interpolation=cv2.INTER_NEAREST).astype(bool)
    for name, texels in (('chart', shadows[~mask]), ('gutter', shadows[mask])):
        if texels.size:
            print(f'shadow R on {name} texels: mean {texels.mean() / 255:.4f}, '
                  f'{(texels >= 250).mean():.4f} at 1, {(texels <= 5).mean():.4f} at 0')
    del channels, mask
    alpha = cv2.resize(shadows, (size, size), interpolation=cv2.INTER_AREA)
    del shadows
else:
    print('no direct_light_shadows lightmap; the sun is unshadowed', file=sys.stderr)
    alpha = np.full((size, size), 255, np.uint8)

image = Image.fromarray(np.dstack([encoded, alpha]), 'RGBA')
args.output.parent.mkdir(parents=True, exist_ok=True)
while True:
    image.save(args.output, optimize=True)
    if args.output.stat().st_size <= BYTE_LIMIT or image.width <= 1024:
        break
    image = image.resize((image.width // 2, image.height // 2), Image.BOX)
print(f'{args.output} {image.width}x{image.height} {args.output.stat().st_size / 1024 ** 2:.1f} MiB, '
      f'sun brightness {brightness}, {clipped:.4%} clipped, shadows {"yes" if shadows_path else "no"}')
