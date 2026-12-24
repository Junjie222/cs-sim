"""Bake a CS2 map's lightmaps into the cs-sim baked-lighting layer (baked-irradiance.png).

usage: python bake-lightmap.py <map vpk> <codename> <entities.vents> <output png | -> --s2v <Source2Viewer-CLI.exe> --work <dir>
       [--layers <dir>] [--decoded <dir>]

CS2 lights a lightmapped surface as albedo * (irradiance + sun * N.L * baked sun shadow). irradiance.vtex_c holds the
sky light and bounces (HDR) and the red channel of direct_light_shadows.vtex_c holds the sun's baked shadow; the sun
itself is applied at runtime. The output is a 4096 RGBA PNG on the same atlas the scene's TEXCOORD_1 indexes
(pack-cs-map.py --keep-lightmap-uv):

- RGB: irradiance divided by the light_environment brightness and by RANGE, sRGB encoded, so the app restores it as
  lightMapIntensity = sun intensity * RANGE and the sky-to-sun balance stays the map's own.
- A: the red channel of direct_light_shadows, copied as it is.

With --layers <dir> it also writes the CS2-fidelity layers that the app prefers when present:

- baked-sun-shadow.png: the sun's channel of direct_light_shadows (picked by light_environment bakedshadowindex) as a
  single-channel PNG at the atlas's native size, as CS2 stores it (1 = the sun is blocked). Gutter texels (no chart:
  irradiance 0) are filled from the nearest chart texels, so filtering never pulls the gutters' "blocked" into a chart.
- baked-irradiance-rgbm.png: the irradiance divided by the sun brightness, RGBM encoded (rgb * alpha * RGBM_RANGE) so
  it is no longer clipped, downsampled with a chart-weighted average and push-pull filled into the gutters, at most
  4096 wide.
- baked-lighting-meta.json: sizes, channel and ranges, which install-baked-lighting.py turns into the layer descriptor.

The output png may be '-' to write only the layers. --decoded <dir> reads irradiance.exr and direct_light_shadows.png
already decoded there instead of running Source2Viewer-CLI.

It also prints diagnostics for the CS2 shading port: the lightmap version of world.vwrld_c, the native size of each
atlas (CS2 filters the baked shadow with a cubic B-spline only when the atlas is wider than 4096), and the shadow
mask's statistics on chart texels and gutter texels (irradiance 0), which show which way round the mask is.
"""
import argparse
import json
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
RGBM_RANGE = 16.0
SHADOW_BYTE_LIMIT = 64 * 1024 ** 2
# Gutter fill around the charts for the shadow: the B-spline footprint reaches two texels, bilinear one.
SHADOW_DILATE = 6

parser = argparse.ArgumentParser()
parser.add_argument('vpk', type=Path)
parser.add_argument('code')
parser.add_argument('entities', type=Path)
parser.add_argument('output', type=Path)
parser.add_argument('--s2v', type=Path, required=True)
parser.add_argument('--work', type=Path, required=True)
parser.add_argument('--layers', type=Path)
parser.add_argument('--decoded', type=Path)
args = parser.parse_args()
write_atlas = str(args.output) != '-'
work = args.work.resolve()
work.mkdir(parents=True, exist_ok=True)


def decode(name):
    """Decode one lightmap texture with Source 2 Viewer, running from the work directory."""
    if args.decoded:
        found = sorted(args.decoded.glob(f'{name}.*'))
        if found or not args.vpk.is_file():
            return found[0] if found else None
    entry = f'maps/{args.code}/lightmaps/{name}.vtex_c'
    subprocess.run([str(args.s2v), '-i', str(args.vpk.resolve()), '-f', entry, '-d', '-o', str(work)],
                   cwd=work, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=False)
    found = sorted((work / 'maps' / args.code / 'lightmaps').glob(f'{name}.*'))
    return found[0] if found else None


def world_lightmap_version():
    """m_nLightmapVersionNumber / m_nLightmapGameVersionNumber / m_vLightmapUvScale of the map's world.vwrld_c."""
    entry = f'maps/{args.code}/world.vwrld_c'
    if not args.vpk.is_file() or not args.s2v.is_file():
        return {}
    result = subprocess.run([str(args.s2v), '-i', str(args.vpk.resolve()), '-f', entry, '-b', 'DATA'], cwd=work,
                            capture_output=True, text=True, errors='replace', check=False)
    found = {}
    for key in ('m_nLightmapVersionNumber', 'm_nLightmapGameVersionNumber', 'm_vLightmapUvScale'):
        values = re.findall(rf'{key}\s*=\s*(\[[^\]]*\]|[-\d.]+)', result.stdout)
        if values:
            found[key] = values[-1]
    return found


def light_environment():
    text = args.entities.read_text(encoding='utf-8', errors='replace')
    for block in re.split(r'\n====\d+====\n', text):
        if re.search(r'^classname\s+"light_environment"', block, re.M):
            yield block


def sun_shadow_channel():
    """The direct_light_shadows channel of the sun: light_environment bakedshadowindex (CS2 maps use 0, red)."""
    for block in light_environment():
        index = re.search(r'^bakedshadowindex\s+"?(-?\d+)"?\s*$', block, re.M)
        if index and 0 <= int(index[1]) <= 3:
            return int(index[1])
    return 0


def sun_brightness():
    for block in light_environment():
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


def push_pull(values, weight):
    """Fills texels of zero weight from the weighted average of their surroundings at coarser and coarser levels
    (push-pull), leaving texels of full weight as they are. values: HxWxC float32, weight: HxW float32 in 0..1."""
    levels = [(values, weight)]
    while min(levels[-1][1].shape) > 1:
        v, w = levels[-1]
        h, wd = (v.shape[0] + 1) // 2, (v.shape[1] + 1) // 2
        sw = cv2.resize(w, (wd, h), interpolation=cv2.INTER_AREA)
        sv = cv2.resize(v * w[..., None], (wd, h), interpolation=cv2.INTER_AREA).reshape(h, wd, -1)
        filled = sw > 1e-6
        sv[filled] /= sw[filled][:, None]
        levels.append((sv, np.minimum(sw * 4, 1.0).astype(np.float32)))
        if not (sw <= 1e-6).any():
            break
    v = levels[-1][0]
    for fine, fine_w in reversed(levels[:-1]):
        up = cv2.resize(v, (fine.shape[1], fine.shape[0]), interpolation=cv2.INTER_LINEAR).reshape(fine.shape)
        v = fine * fine_w[..., None] + up * (1 - fine_w[..., None])
    return v.astype(np.float32)


def area_rgb(bgr, size):
    """The BGR(A) atlas as RGB, area averaged to size x size. In bands when the scale is whole: the same numbers without
    a second copy of an 8192 atlas in memory."""
    height, width = bgr.shape[:2]
    if height % size or width % size:
        return cv2.resize(bgr[..., 2::-1].astype(np.float32), (size, size), interpolation=cv2.INTER_AREA)
    step = height // size
    out = np.empty((size, size, 3), np.float32)
    for top in range(0, size, 256):
        rows = min(256, size - top)
        out[top:top + rows] = cv2.resize(bgr[top * step:(top + rows) * step, :, 2::-1].astype(np.float32), (size, rows),
                                         interpolation=cv2.INTER_AREA)
    return out


def dilate_into(values, valid, steps):
    """Grows uint8 chart values into the invalid texels around them, one ring of texels per step (the mean of the
    valid 3x3 neighbours); texels further than `steps` from a chart keep their value."""
    values = values.copy()
    valid = valid.copy()
    kernel = np.ones((3, 3), np.float32)
    for _ in range(steps):
        frontier = cv2.dilate(valid.astype(np.uint8), np.ones((3, 3), np.uint8)).astype(bool) & ~valid
        if not frontier.any():
            break
        ys, xs = np.nonzero(frontier)
        # Sum the valid neighbours of the frontier texels only, in bands to bound memory.
        for lo in range(0, len(ys), 1 << 22):
            y, x = ys[lo:lo + (1 << 22)], xs[lo:lo + (1 << 22)]
            total = np.zeros(len(y), np.float32)
            count = np.zeros(len(y), np.float32)
            for dy in (-1, 0, 1):
                for dx in (-1, 0, 1):
                    yy = np.clip(y + dy, 0, values.shape[0] - 1)
                    xx = np.clip(x + dx, 0, values.shape[1] - 1)
                    ok = valid[yy, xx]
                    total += np.where(ok, values[yy, xx], 0)
                    count += ok
            values[y, x] = np.round(total / np.maximum(count, 1)).astype(np.uint8)
        valid |= frontier
    return values, valid


def save_png(image, path, limit):
    """Saves a PIL image as PNG, halving it until it fits the byte limit; returns the image saved."""
    path.parent.mkdir(parents=True, exist_ok=True)
    while True:
        staging = path.with_name(path.name + '.staging')
        image.save(staging, format="PNG", optimize=True)
        if staging.stat().st_size <= limit or image.width <= 1024:
            os.replace(staging, path)
            return image
        image = image.resize((image.width // 2, image.height // 2), Image.BOX)


print(f'world lightmap version: {world_lightmap_version()}')
irradiance_path = decode('irradiance')
if irradiance_path is None:
    sys.exit(f'{args.code} has no irradiance lightmap')
# Not cv2.imread: it cannot open a path with letters outside the Windows code page.
irradiance = cv2.imdecode(np.fromfile(irradiance_path, np.uint8), cv2.IMREAD_UNCHANGED)
if irradiance is None or irradiance.ndim != 3:
    sys.exit(f'could not read {irradiance_path}')
size = min(SIZE, irradiance.shape[0], irradiance.shape[1])
source_size = (irradiance.shape[1], irradiance.shape[0])
print(f'irradiance atlas {irradiance.shape[1]}x{irradiance.shape[0]} ({irradiance_path.suffix}), output {size}x{size}')
gutter = np.maximum(np.maximum(irradiance[..., 0], irradiance[..., 1]), irradiance[..., 2]) <= 0
print(f'chart texels {1 - gutter.mean():.4f} of the atlas')
# Gutter texels are 0, so the plain area average is the chart sum; dividing by the chart share gives the chart mean.
rgb = area_rgb(irradiance, size)
del irradiance
if irradiance_path.suffix.lower() != '.exr':
    rgb = rgb / 255.0 if rgb.max() > 1.5 else rgb
    rgb = np.where(rgb <= 0.04045, rgb / 12.92, np.power((rgb + 0.055) / 1.055, 2.4)).astype(np.float32)
brightness = sun_brightness()
if write_atlas:
    encoded = np.round(srgb(rgb / (brightness * RANGE)) * 255).astype(np.uint8)
clipped = float((rgb / (brightness * RANGE) > 1).mean())

if args.layers:
    coverage = cv2.resize((~gutter).astype(np.float32), (size, size), interpolation=cv2.INTER_AREA)
    chart = coverage > 1e-6
    mean = np.zeros_like(rgb)
    mean[chart] = rgb[chart] / coverage[chart][:, None]
    filled = push_pull(mean / brightness, chart.astype(np.float32))
    del mean, coverage
    # RGBM: rgb * m * RGBM_RANGE, with m the brightest channel rounded up to a byte.
    peak = filled.max(axis=-1) / RGBM_RANGE
    m = np.clip(np.ceil(np.clip(peak, 1 / 255, 1) * 255), 1, 255) / 255
    scaled = np.clip(filled / (m[..., None] * RGBM_RANGE), 0, 1)
    rgbm = np.dstack([np.round(scaled * 255).astype(np.uint8), np.round(m * 255).astype(np.uint8)])
    over = float((peak > 1).mean())
    del filled, peak, m, scaled
    rgbm_image = save_png(Image.fromarray(rgbm, 'RGBA'), args.layers / 'baked-irradiance-rgbm.png', BYTE_LIMIT)
    del rgbm
    print(f'baked-irradiance-rgbm.png {rgbm_image.width}x{rgbm_image.height}, range {RGBM_RANGE}, {over:.4%} over range')
del rgb

channel = sun_shadow_channel()
shadows_path = decode('direct_light_shadows')
shadow_meta = None
if shadows_path is not None:
    channels = np.asarray(Image.open(shadows_path).convert('RGBA'))
    shadows = np.ascontiguousarray(channels[..., channel])
    print(f'direct_light_shadows atlas {channels.shape[1]}x{channels.shape[0]}, channel means '
          f'{[round(float(channels[..., c].mean()) / 255, 4) for c in range(4)]}, sun channel {channel}')
    del channels
    mask = cv2.resize(gutter.astype(np.uint8), (shadows.shape[1], shadows.shape[0]), interpolation=cv2.INTER_NEAREST).astype(bool)
    del gutter
    for name, texels in (('chart', shadows[~mask]), ('gutter', shadows[mask])):
        if texels.size:
            print(f'shadow on {name} texels: mean {texels.mean() / 255:.4f}, '
                  f'{(texels >= 250).mean():.4f} at 1, {(texels <= 5).mean():.4f} at 0')
    if args.layers:
        dilated, reached = dilate_into(shadows, ~mask, SHADOW_DILATE)
        # Texels further from any chart are never sampled; the sun's "unblocked" keeps them flat and cheap to store.
        dilated[~reached] = 0
        shadow_image = save_png(Image.fromarray(dilated, 'L'), args.layers / 'baked-sun-shadow.png', SHADOW_BYTE_LIMIT)
        del dilated, reached
        shadow_meta = {'width': shadow_image.width, 'height': shadow_image.height,
                       'sourceWidth': shadows.shape[1], 'sourceHeight': shadows.shape[0], 'channel': channel}
        print(f'baked-sun-shadow.png {shadow_image.width}x{shadow_image.height} '
              f'{(args.layers / "baked-sun-shadow.png").stat().st_size / 1024 ** 2:.1f} MiB')
    del mask
    alpha = cv2.resize(shadows, (size, size), interpolation=cv2.INTER_AREA) if write_atlas else None
    del shadows
else:
    print('no direct_light_shadows lightmap; the sun is unshadowed', file=sys.stderr)
    alpha = np.full((size, size), 255, np.uint8) if write_atlas else None

if args.layers:
    meta = {'codename': args.code, 'sourceSize': list(source_size), 'brightness': brightness,
            'irradiance': {'width': rgbm_image.width, 'height': rgbm_image.height, 'encoding': 'rgbm', 'range': RGBM_RANGE}}
    if shadow_meta:
        meta['shadow'] = {**shadow_meta, 'convention': 'occlusion'}
    (args.layers / 'baked-lighting-meta.json').write_text(json.dumps(meta, indent=2), encoding='utf-8')

if write_atlas:
    image = Image.fromarray(np.dstack([encoded, alpha]), 'RGBA')
    args.output.parent.mkdir(parents=True, exist_ok=True)
    while True:
        image.save(args.output, optimize=True)
        if args.output.stat().st_size <= BYTE_LIMIT or image.width <= 1024:
            break
        image = image.resize((image.width // 2, image.height // 2), Image.BOX)
    print(f'{args.output} {image.width}x{image.height} {args.output.stat().st_size / 1024 ** 2:.1f} MiB, '
          f'sun brightness {brightness}, {clipped:.4%} clipped, shadows {"yes" if shadows_path else "no"}')
