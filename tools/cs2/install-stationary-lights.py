"""Add a CS2 map's stationary lights to its installed map pack (source-baked-lighting/stationary-lights.json).

usage: python install-stationary-lights.py <pack dir> <entities.vents> --decoded <dir> --cookies <dir>
       python install-stationary-lights.py <pack dir> <entities.vents> --vpk <map vpk> --pak <pak01_dir.vpk>
           --s2v <Source2Viewer-CLI.exe> --work <dir>

CS2 bakes most local lights into the irradiance lightmap, but a light with directlight 3 (stationary) is evaluated
live: only its shadow is baked, as one channel of the lightmap direct_light_shadows (the light's bakedshadowindex;
the sun uses another). Without these lights the places they light stay dark: Train's A site, Nuke and Ancient.
This tool writes what the app needs to light them live. The numbers of a light are built from its entity keys as Source 2
Viewer (MIT) does it in SceneLight.cs; src/light-shapes.mjs says what they do:

- stationary-lights.json: each stationary light_barn and light_omni2 in numbers, in Source units:
  the world-to-frustum matrix, the inverse-square anchor, the near and far skirts, the distance and angle fades,
  the linear colour times its intensity (2^brightness, stated 100 units in front of the luminaire), the soft edge
  or cookie, the illumination OBB, the direct_light_shadows channel and a bounding sphere. 15 vec4s per light
  (see PARAM_LAYOUT).
- stationary-shadows.png: direct_light_shadows as it is (RGBA, 1 = the light is blocked), gutter texels filled from
  the nearest chart texels, at most 4096 wide.
- stationary-cookies.png: the light cookies the lights project, side by side in 256 px tiles (sRGB).

The scene hash in the descriptor pins it to the pack's scene.glb, as install-baked-lighting.py does. Only files
this tool wrote are ever replaced.
"""
import argparse
import hashlib
import json
import math
import os
import re
import shutil
import subprocess
import sys
from pathlib import Path

os.environ['OPENCV_IO_ENABLE_OPENEXR'] = '1'
import cv2  # noqa: E402
import numpy as np  # noqa: E402
from PIL import Image  # noqa: E402

Image.MAX_IMAGE_PIXELS = None
SCHEMA = 'strafe-cs-stationary-lights-1'
DIRECTORY = 'source-baked-lighting'
DESCRIPTOR = 'stationary-lights.json'
SHADOWS = 'stationary-shadows.png'
COOKIES = 'stationary-cookies.png'
MAX_SHADOW_SIZE = 4096
COOKIE_TILE = 256
MAX_LIGHTS = 64
# Gutter fill: bilinear filtering of the halved atlas reaches one source texel past a chart, so a few rings suffice.
SHADOW_DILATE = 4
# The shader reads each light as 15 vec4s, in this order.
PARAM_LAYOUT = [
    'frustum column 0', 'frustum column 1', 'frustum column 2', 'frustum column 3',
    'position xyz, inverse-square anchor (0: directional, xyz is the direction to the light)',
    'linear colour * intensity, cookie tile + 1 (0: soft edge)',
    'near skirt, far skirt, distance fade offset, distance fade rate',
    'soft edge x, soft edge y, superellipse exponent (0: rectangle), unused',
    'forward axis xyz, angle fade bias',
    'luminaire segment (Y axis * half length) xyz, angle fade scale',
    'illumination OBB row 0', 'illumination OBB row 1', 'illumination OBB row 2',
    'baked shadow channel mask',
    'bounding sphere centre xyz, radius squared (the shader skips lights whose sphere a point is outside)',
]

args = None
code = None


# ---- entities ------------------------------------------------------------------------------------------------------

def parse_value(text):
    text = text.strip()
    if text.startswith('['):
        return [float(v) for v in re.findall(r'-?[\d.]+(?:e-?\d+)?', text)]
    if text.startswith('resource_name:'):
        return text[len('resource_name:'):].strip('"')
    text = text.strip('"')
    if text in ('true', 'false'):
        return text == 'true'
    try:
        return float(text)
    except ValueError:
        return text


def entities(path):
    text = Path(path).read_text(encoding='utf-8-sig', errors='replace')
    for block in re.split(r'(?m)^====\d+====\s*$', text):
        yield {key: parse_value(value) for key, value in re.findall(r'(?m)^([\w.]+)\s+([^\r\n]+)$', block)}


def vector(entity, key, default):
    value = entity.get(key)
    if isinstance(value, str):
        value = [float(v) for v in value.split()] if value.strip() else None
    return np.array(value if isinstance(value, list) and len(value) == len(default) else default, np.float64)


def number(entity, key, default):
    value = entity.get(key, default)
    return float(value) if isinstance(value, (int, float)) and math.isfinite(value) else default


# ---- the light constants (VRF SceneLight.cs, CS2 csgo_environment) -------------------------------------------------

def angle_axes(angles):
    """The entity's forward (X), left (Y) and up (Z) axes for pitch, yaw, roll in degrees."""
    pitch, yaw, roll = (math.radians(a) for a in angles)
    sp, cp, sy, cy, sr, cr = math.sin(pitch), math.cos(pitch), math.sin(yaw), math.cos(yaw), math.sin(roll), math.cos(roll)
    forward = np.array([cp * cy, cp * sy, -sp])
    left = np.array([sr * sp * cy - cr * sy, sr * sp * sy + cr * cy, sr * cp])
    up = np.array([cr * sp * cy + sr * sy, cr * sp * sy - sr * cy, cr * cp])
    return forward, left, up


def normalize(v):
    return v / max(np.linalg.norm(v), 1e-12)


def look_at(eye, forward, up):
    """System.Numerics CreateLookAtLeftHanded as a column-vector 4x4: view = M @ [p, 1]."""
    z = normalize(forward)
    x = normalize(np.cross(up, z))
    y = np.cross(z, x)
    m = np.eye(4)
    m[0, :3], m[1, :3], m[2, :3] = x, y, z
    m[:3, 3] = [-x @ eye, -y @ eye, -z @ eye]
    return m


def perspective_off_center(left, right, bottom, top, near, far):
    """CreatePerspectiveOffCenterLeftHanded (z maps near..far to 0..1), column-vector."""
    m = np.zeros((4, 4))
    m[0, 0] = 2 * near / (right - left)
    m[0, 2] = (left + right) / (left - right)
    m[1, 1] = 2 * near / (top - bottom)
    m[1, 2] = (top + bottom) / (bottom - top)
    m[2, 2] = far / (far - near)
    m[2, 3] = -near * far / (far - near)
    m[3, 2] = 1
    return m


def orthographic_off_center(left, right, bottom, top, near, far):
    m = np.eye(4)
    m[0, 0] = 2 / (right - left)
    m[0, 3] = (left + right) / (left - right)
    m[1, 1] = 2 / (top - bottom)
    m[1, 3] = (top + bottom) / (bottom - top)
    m[2, 2] = 1 / (far - near)
    m[2, 3] = near / (near - far)
    return m


def obb_valid(entity):
    return entity.get('precomputedfieldsvalid') in (1.0, True, '1')


def bounding_sphere(entity, reach):
    """A sphere around everything the light can light: its OBB when it has one, else its reach around its origin."""
    if obb_valid(entity):
        extent = vector(entity, 'precomputedobbextent', [0, 0, 0]) / 0.999
        return [*vector(entity, 'precomputedobborigin', [0, 0, 0]), float(extent @ extent) * 1.0001]
    return [*vector(entity, 'origin', [0, 0, 0]), reach * reach]


def obb_rows(entity):
    """The illumination OBB the shader lights inside of (VRF ComputeObbMatrices), as three rows; zeros when absent."""
    if not obb_valid(entity):
        return np.zeros((3, 4))
    center = vector(entity, 'precomputedobborigin', [0, 0, 0])
    extent = np.maximum(vector(entity, 'precomputedobbextent', [0, 0, 0]), 1e-3)
    axes = angle_axes(vector(entity, 'precomputedobbangles', [0, 0, 0]))
    rows = np.zeros((3, 4))
    for i, axis in enumerate(axes):
        scale = 0.999 / extent[i]
        rows[i, :3] = axis * scale
        rows[i, 3] = -(center @ axis) * scale
    return rows


def srgb_to_linear(c):
    c = np.asarray(c, np.float64) / 255
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def distance_fade(range_, skirt):
    start = (1 - skirt) * range_
    end = max(range_, np.nextafter(np.float32(start), np.float32(np.inf)))
    length = end - start
    return end / length, -1 / length


def angle_fade(outer, inner):
    if outer >= 180:
        return 1.0, 0.0
    if outer <= 0:
        return 0.0, 0.0
    cos_outer = min(math.cos(math.radians(outer)), 1 - 1e-7)
    cos_inner = math.cos(math.radians(min(max(inner, 0), outer - 0.001))) if inner > 0 else 1.0
    denom = cos_outer - cos_inner
    if denom >= 0:
        denom = -1e-7
    return cos_outer / denom, 1 / denom


def intensity(linear_brightness, falloff_dist_sq, luminaire_distance):
    """VRF ComputeIntensity: the brightness is stated 100 units in front of the luminaire."""
    if falloff_dist_sq <= 0:
        return linear_brightness
    reference = luminaire_distance + 100
    return linear_brightness * reference * reference / falloff_dist_sq


def barn_reach(size, shear, range_):
    """How far from its origin a barn light's frustum reaches: the far corners (the frustum widens by far / near)."""
    spread = (1 + range_ * size[2]) if size[2] > 0 else 1
    return math.hypot(range_, (size[0] * spread) + abs(shear[0]), (size[1] * spread) + abs(shear[1]))


def barn_constants(entity, cookie_tile):
    origin = vector(entity, 'origin', [0, 0, 0])
    forward, left, up = angle_axes(vector(entity, 'angles', [0, 0, 0]))
    right = normalize(np.cross(up, forward))
    size = vector(entity, 'size_params', [16, 16, 0.0625])
    shear = vector(entity, 'shear', [0, 0])
    range_ = number(entity, 'range', 512)
    skirt = number(entity, 'skirt', 0.1)
    skirt_near_key = number(entity, 'skirt_near', 0.05)
    if size[2] <= 0:
        view = look_at(origin, forward, up)
        shear_m = np.eye(4)
        shear_m[0, 2] = -shear[0] / range_
        shear_m[1, 2] = -shear[1] / range_
        frustum = orthographic_off_center(-size[0], size[0], -size[1], size[1], 0, range_) @ shear_m @ view
        skirt_near = 1 / skirt_near_key if skirt_near_key > 0 else 0
        skirt_far = 1 / skirt if skirt > 0 else 0
        direction = normalize(range_ * forward + shear[0] * right + shear[1] * up)
        position = np.array([*-direction, 0.0])
    else:
        near = 1 / size[2]
        far = near + range_
        cx, cy = shear[0] / range_ * near, shear[1] / range_ * near
        eye = origin - near * forward - cx * right - cy * up
        frustum = perspective_off_center(cx - size[0], cx + size[0], cy - size[1], cy + size[1], near, far) @ look_at(eye, forward, up)
        skirt_near = (near + skirt_near_key * range_) / (far * skirt_near_key) if skirt_near_key > 0 else 0
        skirt_far = (near + (1 - skirt) * range_) / (near * skirt) if skirt > 0 else 0
        position = np.array([*eye, cx * cx + cy * cy + near * near])
    brightness = 2 ** number(entity, 'brightness', 0) * number(entity, 'brightnessscale', 1)
    color = srgb_to_linear(vector(entity, 'color', [255, 255, 255])) * intensity(brightness, position[3], math.sqrt(position[3]))
    shape = number(entity, 'shape', 0)
    shape_exponent = min(shape, 1) * 0.875 + 0.125 if shape > 0 else 0
    soft = [1 - number(entity, 'soft_x', 0.25), 1 - number(entity, 'soft_y', 0.25)]
    return {
        'frustum': frustum, 'position': position, 'color': color, 'cookie': cookie_tile,
        'fade': [skirt_near, skirt_far, 1.0, 0.0], 'soft': [*soft, shape_exponent, 0.0],
        'forward': forward, 'angle': [1.0, 0.0], 'segment': np.zeros(3), 'obb': obb_rows(entity),
        'sphere': bounding_sphere(entity, barn_reach(size, shear, range_)),
    }


def omni2_constants(entity, cookie_tile):
    """An omni2 as VRF lights one without a shadow map: one box around its range, lit from its origin."""
    origin = vector(entity, 'origin', [0, 0, 0])
    forward, left, up = angle_axes(vector(entity, 'angles', [0, 0, 0]))
    size = vector(entity, 'size_params', [0, 0, 0])
    range_ = number(entity, 'range', 512)
    shape = int(number(entity, 'shape', -1))
    outer = number(entity, 'outer_angle', 180)
    inner = number(entity, 'inner_angle', 0)
    angle = math.radians(min(max(outer, 1), 180))
    height = size[1] if shape in (1, 2) else 0
    side = max(range_ - height, 0) * math.sin(angle) + height if angle < math.pi / 2 else range_
    back = -math.cos(angle) * range_ if angle > math.pi / 2 else 0
    frustum = orthographic_off_center(-side, side, -side, side, -back, range_) @ look_at(origin, forward, up)
    brightness = 2 ** number(entity, 'brightness', 0) * number(entity, 'brightnessscale', 1)
    color = srgb_to_linear(vector(entity, 'color', [255, 255, 255])) * intensity(brightness, 1, 0)
    offset, rate = distance_fade(range_, number(entity, 'skirt', 0.1))
    bias, scale = angle_fade(outer, inner)
    segment = {1: size[1], 2: size[1], 0: number(entity, 'luminaire_size', 0)}.get(shape, 0)
    return {
        'frustum': frustum, 'position': np.array([*origin, 1.0]), 'color': color, 'cookie': 0,
        'fade': [0.0, 0.0, offset, rate], 'soft': [1.0, 1.0, 0.0, 0.0],
        'forward': forward, 'angle': [bias, scale], 'segment': left * segment, 'obb': obb_rows(entity),
        'sphere': bounding_sphere(entity, range_ + abs(segment)),
    }


def pack_params(c, channel):
    mask = [0.0] * 4
    mask[channel] = 1.0
    rows = [*c['frustum'].T, c['position'], [*c['color'], c['cookie']], c['fade'], c['soft'],
            [*c['forward'], c['angle'][0]], [*c['segment'], c['angle'][1]], *c['obb'], mask, c['sphere']]
    flat = [float(v) for row in rows for v in row]
    assert len(flat) == 4 * len(PARAM_LAYOUT) and all(math.isfinite(v) for v in flat)
    return [float(f'{v:.7g}') for v in flat]


def limit(value):
    return min(max(value, 0.0), 1.0)


def lamp_reach(c, point, depth):
    """lampReach of src/light-shapes.mjs: how much of the light arrives at a point, and the direction to the lamp."""
    near, far, offset, rate = c['fade']
    reach = (limit(depth * near) if near > 0 else 1.0) * (limit((1 - depth) * far) if far > 0 else 1.0)
    place, anchor = c['position'][:3], c['position'][3]
    if anchor == 0:
        return reach, place

    def direction(v):
        length = math.sqrt(v @ v)
        return v / length if length > 1e-6 else -c['forward']

    to_lamp = place - point
    squared = to_lamp @ to_lamp
    reach *= anchor / max(squared, anchor) * limit(offset + rate * math.sqrt(squared))
    # The nearest point of a tube is its middle plus -1 to 1 times its half.
    tube = c['segment']
    along = min(max(-(to_lamp @ tube) / max(tube @ tube, 1e-12), -1.0), 1.0)
    bias, scale = c['angle']
    return reach * limit(bias + scale * (c['forward'] @ direction(to_lamp + along * tube))), direction(to_lamp)


def lamp_mask(shape, across):
    """lampMask of src/light-shapes.mjs: 1 in the lit part of the beam, 0 at its edge."""
    size, p = np.array(shape[:2], float), np.abs(np.asarray(across, float))
    if shape[2] <= 0:
        lit = np.clip((1 - p) / np.maximum(1 - size, 1e-6), 0, 1)
        return float(np.prod(lit * lit * (3 - 2 * lit)))
    power = 2 / max(shape[2], 0.01)

    def growth(q):
        large = max(q.max(), 1e-6)
        return large * (1 + (q.min() / large) ** power) ** (1 / power)

    outer, inner = growth(p), max(growth(p / np.maximum(size, 1e-4)), 1e-3)
    lit = limit(inner * (1 - outer) / max(inner - outer, 1e-6))
    return lit * lit * (3 - 2 * lit)


def evaluate(c, point, normal):
    """The light's diffuse irradiance at a point as the app draws it (for --check), without its cookie and the baked shadow."""
    beam = c['frustum'] @ np.array([*point, 1.0])
    if beam[3] <= 0 or max(abs(beam[0]), abs(beam[1])) >= beam[3] or not 0 < beam[2] < beam[3]:
        return np.zeros(3)
    across, depth = beam[:2] / beam[3], beam[2] / beam[3]
    if (np.abs(c['obb'][:, :3] @ point + c['obb'][:, 3]) > 1).any():
        return np.zeros(3)
    reach, to_lamp = lamp_reach(c, point, depth)
    mask = 1.0 if c['cookie'] else lamp_mask(c['soft'], across)
    return c['color'] * (reach * mask * max(0.0, normal @ to_lamp))


# ---- lightmaps and cookies -----------------------------------------------------------------------------------------

def decode(vpk, entry, name, work):
    subprocess.run([str(args.s2v), '-i', str(vpk.resolve()), '-f', entry, '-d', '-o', str(work)], cwd=work,
                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=False)
    found = sorted((work / Path(entry).parent).glob(f'{name}.*'))
    return found[0] if found else None


def lightmap(name):
    if args.decoded:
        found = sorted(args.decoded.glob(f'{name}.*'))
        if found:
            return found[0]
    if not (args.vpk and args.s2v and args.work):
        sys.exit(f'no decoded {name}; pass --decoded or --vpk, --s2v and --work')
    args.work.mkdir(parents=True, exist_ok=True)
    return decode(args.vpk, f'maps/{code}/lightmaps/{name}.vtex_c', name, args.work)


def cookie_image(path):
    name = Path(path).stem
    if args.cookies:
        found = sorted(args.cookies.rglob(f'{name}.png'))
        if found:
            return Image.open(found[0])
    if args.pak and args.s2v and args.work:
        args.work.mkdir(parents=True, exist_ok=True)
        found = decode(args.pak, f'{Path(path).with_suffix(".vtex_c").as_posix()}', name, args.work)
        if found:
            return Image.open(found)
    print(f'cookie {path} not found; that light gets a soft edge instead', file=sys.stderr)
    return None


def dilate_into(values, valid, steps):
    """Grows chart texels into the gutter around them, one ring per step (the mean of the valid 3x3 neighbours)."""
    values = values.copy()
    valid = valid.copy()
    for _ in range(steps):
        frontier = cv2.dilate(valid.astype(np.uint8), np.ones((3, 3), np.uint8)).astype(bool) & ~valid
        if not frontier.any():
            break
        ys, xs = np.nonzero(frontier)
        total = np.zeros((len(ys), values.shape[2]), np.float32)
        count = np.zeros(len(ys), np.float32)
        for dy in (-1, 0, 1):
            for dx in (-1, 0, 1):
                yy = np.clip(ys + dy, 0, values.shape[0] - 1)
                xx = np.clip(xs + dx, 0, values.shape[1] - 1)
                ok = valid[yy, xx]
                total += np.where(ok[:, None], values[yy, xx], 0)
                count += ok
        values[ys, xs] = np.round(total / np.maximum(count, 1)[:, None]).astype(np.uint8)
        valid |= frontier
    return values


def digest(path):
    with path.open('rb') as file:
        return hashlib.file_digest(file, 'sha256').hexdigest()


# ---- main ----------------------------------------------------------------------------------------------------------

def main():
    global args, code
    parser = argparse.ArgumentParser()
    parser.add_argument('pack', type=Path)
    parser.add_argument('entities', type=Path)
    parser.add_argument('--decoded', type=Path, help='a folder holding direct_light_shadows.png and irradiance.exr')
    parser.add_argument('--cookies', type=Path, help='a folder holding materials/effects/lightcookies/*.png')
    parser.add_argument('--vpk', type=Path, help='the map vpk, to decode the lightmaps from')
    parser.add_argument('--pak', type=Path, help="csgo's pak01_dir.vpk, to decode the light cookies from")
    parser.add_argument('--s2v', type=Path)
    parser.add_argument('--work', type=Path)
    parser.add_argument('--check', action='store_true', help='print each light and what it puts on the floor under it')
    args = parser.parse_args()

    manifest = json.loads((args.pack / 'map-manifest.json').read_text(encoding='utf-8-sig'))
    code = manifest['codename']

    found = []
    sun_channel = None
    for entity in entities(args.entities):
        classname = entity.get('classname')
        if classname == 'light_environment':
            index = int(number(entity, 'bakedshadowindex', -1))
            if number(entity, 'brightness', 0) > 0 and 0 <= index <= 3:
                sun_channel = index
        if classname not in ('light_barn', 'light_omni2') or entity.get('directlight') != 3.0 or entity.get('enabled') is False:
            continue
        channel = int(number(entity, 'bakedshadowindex', -1))
        if not 0 <= channel <= 3:
            print(f'{classname} at {entity.get("origin")} has no baked shadow channel; skipped', file=sys.stderr)
            continue
        found.append((classname, channel, entity))
    if not found:
        sys.exit(f'{code} has no stationary lights')
    if len(found) > MAX_LIGHTS:
        sys.exit(f'{code} has {len(found)} stationary lights; the app reads at most {MAX_LIGHTS}')

    cookie_paths = []
    for classname, _, entity in found:
        path = entity.get('lightcookie')
        if classname == 'light_barn' and isinstance(path, str) and path and path not in cookie_paths:
            cookie_paths.append(path)
    cookie_images = {path: cookie_image(path) for path in cookie_paths}
    cookie_paths = [path for path in cookie_paths if cookie_images[path] is not None]

    lights = []
    for classname, channel, entity in found:
        path = entity.get('lightcookie')
        tile = cookie_paths.index(path) + 1 if classname == 'light_barn' and path in cookie_paths else 0
        constants = barn_constants(entity, tile) if classname == 'light_barn' else omni2_constants(entity, tile)
        lights.append({'class': classname, 'channel': channel, 'origin': [round(v, 3) for v in vector(entity, 'origin', [0, 0, 0])],
                       'cookie': cookie_paths[tile - 1] if tile else None, 'params': pack_params(constants, channel),
                       'constants': constants})

    shadows_path = lightmap('direct_light_shadows')
    irradiance_path = lightmap('irradiance')
    if shadows_path is None or irradiance_path is None:
        sys.exit('the map has no direct_light_shadows or irradiance lightmap')
    channels = np.asarray(Image.open(shadows_path).convert('RGBA'))
    # Not cv2.imread: it cannot open a path with letters outside the Windows code page.
    irradiance = cv2.imdecode(np.fromfile(irradiance_path, np.uint8), cv2.IMREAD_UNCHANGED)
    valid = cv2.resize((irradiance[..., :3].max(axis=-1) > 0).astype(np.uint8), (channels.shape[1], channels.shape[0]),
                       interpolation=cv2.INTER_NEAREST).astype(bool)
    del irradiance
    used = sorted({channel for _, channel, _ in found})
    print(f'direct_light_shadows {channels.shape[1]}x{channels.shape[0]}, chart texels {valid.mean():.4f}, '
          f'lights on channels {used}, sun on {sun_channel}')
    if sun_channel in used:
        print(f'warning: the sun and a stationary light share channel {sun_channel}', file=sys.stderr)
    filled = dilate_into(channels, valid, SHADOW_DILATE)
    del channels
    size = min(MAX_SHADOW_SIZE, filled.shape[1])
    if size != filled.shape[1]:
        filled = cv2.resize(filled, (size, size * filled.shape[0] // filled.shape[1]), interpolation=cv2.INTER_AREA)

    if args.check:
        for light in lights:
            c = light['constants']
            hit = c['position'][:3] if c['position'][3] != 0 else light['origin']
            below = np.array(light['origin']) - np.array([0, 0, 128.0])
            lit = evaluate(c, below, np.array([0, 0, 1.0]))
            print(f"{light['class']} ch{light['channel']} at {light['origin']}: {np.round(lit, 3)} on a floor 128 units below"
                  f"{' (cookie ' + light['cookie'] + ')' if light['cookie'] else ''}")

    lighting = args.pack / DIRECTORY
    lighting.mkdir(parents=True, exist_ok=True)
    descriptor_path = lighting / DESCRIPTOR
    owned = {f'{DIRECTORY}/{DESCRIPTOR}'}
    if descriptor_path.exists():
        previous = json.loads(descriptor_path.read_text(encoding='utf-8'))
        if previous.get('schema') != SCHEMA:
            sys.exit(f'{descriptor_path} is not a {SCHEMA} descriptor; left as it is')
        owned |= {entry['file'] for key in ('shadows', 'cookies') if isinstance(entry := previous.get(key), dict) and 'file' in entry}


    def install(image, name):
        relative = f'{DIRECTORY}/{name}'
        target = args.pack / relative
        if target.exists() and relative not in owned:
            sys.exit(f'{target} exists and was not installed by this tool; not replacing it')
        staging = target.with_name(target.name + '.staging')
        image.save(staging, format='PNG', optimize=True)
        os.replace(staging, target)
        return {'file': relative, 'sha256': digest(target), 'bytes': target.stat().st_size, 'width': image.width, 'height': image.height}


    descriptor = {
        'schema': SCHEMA, 'codename': code, 'scene': manifest['scene']['sha256'], 'layout': PARAM_LAYOUT, 'sunChannel': sun_channel,
        'shadows': {**install(Image.fromarray(filled, 'RGBA'), SHADOWS), 'convention': 'occlusion',
                    'sourceWidth': int(valid.shape[1]), 'sourceHeight': int(valid.shape[0])},
        'lights': [{key: value for key, value in light.items() if key != 'constants'} for light in lights],
    }
    if cookie_paths:
        atlas = Image.new('RGB', (COOKIE_TILE * len(cookie_paths), COOKIE_TILE))
        for i, path in enumerate(cookie_paths):
            atlas.paste(cookie_images[path].convert('RGB').resize((COOKIE_TILE, COOKIE_TILE), Image.LANCZOS), (i * COOKIE_TILE, 0))
        descriptor['cookies'] = {**install(atlas, COOKIES), 'tiles': len(cookie_paths), 'paths': cookie_paths, 'colorSpace': 'srgb'}
    staging = lighting / f'{DESCRIPTOR}.staging'
    staging.write_text(json.dumps(descriptor, indent=1), encoding='utf-8')
    os.replace(staging, descriptor_path)
    print(json.dumps({'pack': str(args.pack), 'lights': len(lights), 'cookies': len(cookie_paths), 'shadows': descriptor['shadows']['width']}))


if __name__ == '__main__':
    main()
