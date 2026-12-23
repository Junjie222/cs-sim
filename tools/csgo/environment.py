"""A CS:GO map's sun, sky panorama, fog, exposure and colour correction, in the app's environment layer.

The layer is the CS2 packs' (strafe-cs-environment-1). CS:GO has no filmic curve, so none is written and the app takes its
near-linear one. `fog` and `skyFog` are this converter's own keys: colour, start, end and density
of env_fog_controller, and of sky_camera where the 3D skybox has a fog of its own.
"""
import base64
import re

import numpy as np
from PIL import Image

import vbsp
import vmt
import vtf

PANORAMA = (2048, 1024)


def light_values(entity, key='_light'):
    """(linear colour 0..1, intensity as 1 = full) of a light's "r g b intensity" value; HDR values win when they are set."""
    values = None
    for name in (key.replace('_light', '_lighthdr', 1), key):
        raw = vbsp.vector(entity, name, (-1, -1, -1, -1))
        if name.endswith('hdr') and raw.min() < 0:
            continue
        values = raw
        break
    if values is None or values[:3].min() < 0:
        return np.zeros(3), 0.0
    return (np.clip(values[:3], 0, 255) / 255) ** 2.2, max(0.0, float(values[3])) / 255


def find_sun(entities):
    """The first light_environment as { direction (to the sun, Source axes), linear, colour, brightness, pitch, yaw }."""
    for row in entities:
        if vbsp.first(row.get('classname')) != 'light_environment':
            continue
        angles = vbsp.vector(row, 'angles')
        pitch = float(vbsp.first(row['pitch'])) if 'pitch' in row else -angles[0]
        yaw = angles[1]
        color, brightness = light_values(row)
        if not brightness or not color.any():
            return None
        # `pitch` counts up from the horizon, so a sun shining down has a negative one.
        p, y = np.radians(pitch), np.radians(yaw)
        forward = np.array([np.cos(p) * np.cos(y), np.cos(p) * np.sin(y), np.sin(p)])
        sky, sky_level = light_values(row, '_ambient')
        return {'direction': -forward, 'linear': color * brightness, 'color': color, 'brightness': brightness,
                'pitch': -pitch, 'yaw': float(yaw), 'sky': sky, 'sky_level': sky_level}
    return None


def srgb_bytes(linear):
    """Bytes (with a fraction) whose sRGB decoding gives these linear values; the app decodes colours that way."""
    linear = np.clip(np.asarray(linear, np.float64), 0, 1)
    return np.where(linear <= 0.0031308, linear * 12.92, 1.055 * linear ** (1 / 2.4) - 0.055) * 255


def exposure_range(entities):
    """(min, max) auto exposure the map sets when it spawns, or None."""
    found = {}
    for row in entities:
        for value in row.values():
            for text in value if isinstance(value, list) else [value]:
                match = re.search(r'[,\x1b]SetAutoExposure(Min|Max)[,\x1b]([\d.]+)', text, re.I)
                if match:
                    found.setdefault(match[1].lower(), float(match[2]))
    low, high = found.get('min'), found.get('max')
    if low is None and high is None:
        return None
    return (low if low is not None else min(0.5, high)), (high if high is not None else max(2.0, low))


def fog(entities, kind='env_fog_controller'):
    """The fog of the map, or of its 3D skybox (kind sky_camera, whose distances are in the map's scale as well)."""
    rows = [row for row in entities if vbsp.first(row.get('classname')) == kind]
    # The master controller (spawnflag 1) is the one players get; of several sky cameras (Tuscan), the last one made.
    if kind == 'sky_camera':
        rows.reverse()
    rows.sort(key=lambda row: 0 if int(float(vbsp.first(row.get('spawnflags', '0')) or 0)) & 1 else 1)
    for row in rows:
        if vbsp.first(row.get('fogenable', '0')) != '1':
            return None
        return {'color': [round(float(v), 2) for v in vbsp.vector(row, 'fogcolor', (255, 255, 255))],
                'start': round(float(vbsp.first(row.get('fogstart', '0'))) * 0.0254, 3),
                'end': round(float(vbsp.first(row.get('fogend', '10000'))) * 0.0254, 3),
                'maxDensity': round(min(1.0, max(0.0, float(vbsp.first(row.get('fogmaxdensity', '1')) or 1))), 3)}
    return None


def color_correction(entities, files):
    """The map's always-on colour correction as (size, RGB bytes), blended with the identity by its weight."""
    for row in entities:
        if vbsp.first(row.get('classname')) != 'color_correction' or vbsp.first(row.get('startdisabled', '0')) == '1':
            continue
        # A fall-off makes it local to a spot (a doorway); only a map-wide one is the map's look.
        if float(vbsp.first(row.get('maxfalloff', '-1')) or -1) > 0:
            continue
        name = str(vbsp.first(row.get('filename', ''))).replace('\\', '/').lower()
        data = files.read(name) if name else None
        if data is None or len(data) != 32 ** 3 * 3:
            continue
        weight = min(1.0, max(0.0, float(vbsp.first(row.get('maxweight', '1')) or 1)))
        lut = np.frombuffer(data, np.uint8).astype(np.float32)
        ramp = np.arange(32) * (255 / 31)
        b, g, r = np.meshgrid(ramp, ramp, ramp, indexing='ij')
        identity = np.stack([r, g, b], -1).reshape(-1)
        return 32, np.clip(np.round(identity + (lut - identity) * weight), 0, 255).astype(np.uint8).tobytes()
    return None


# Which way each sky face looks and how its picture lies on it, as the game's own pictures join up: for a direction d in the
# face, s and t (-1..1, right and up on the picture) are d[axis] * sign / |depth|.
FACES = {
    'rt': (0, 1, (1, -1), (2, 1)), 'lf': (0, -1, (1, 1), (2, 1)),
    'bk': (1, 1, (0, 1), (2, 1)), 'ft': (1, -1, (0, -1), (2, 1)),
    'up': (2, 1, (1, -1), (0, -1)), 'dn': (2, -1, (1, -1), (0, 1)),
}


def sky_image(files, name):
    """One sky face as linear light (height, width, 3) with its texture transform, or None."""
    material = vmt.load(files, f'skybox/{name}')
    if not material.found:
        return None
    for key in ('$hdrcompressedtexture', '$hdrbasetexture', '$basetexture'):
        texture = material.texture(key)
        data = files.read(f'materials/{texture}.vtf') if texture else None
        if data is None:
            continue
        source = vtf.Vtf(data)
        pixels = source.pixels(source.mip_for(1024))
        if pixels.dtype != np.uint8:
            linear = pixels[..., :3].astype(np.float32)
        elif key == '$hdrcompressedtexture' or (source.format in ('BGRA8888', 'RGBA8888') and key == '$hdrbasetexture'):
            # Compressed HDR skies: colour times alpha, up to eight times white.
            linear = pixels[..., :3].astype(np.float32) / 255 * (pixels[..., 3:].astype(np.float32) / 255 * 8)
        else:
            value = pixels[..., :3].astype(np.float32) / 255
            linear = np.where(value <= 0.04045, value / 12.92, ((value + 0.055) / 1.055) ** 2.4)
        transform = material.transform('$basetexturetransform')
        # The Sky shader multiplies by $color as it is; the unlit ones read it as a gamma colour, as everywhere else.
        color = np.array(material.color('$color'), np.float32)
        return linear * (color if material.shader == 'sky' else color ** 2.2), transform
    return None


def sample(image, u, v, transform):
    if transform is not None:
        (a, b, c), (d, e, f) = transform
        u, v = u * a + v * b + c, u * d + v * e + f
    height, width = image.shape[:2]
    x, y = np.clip(u * width - 0.5, 0, width - 1), np.clip(v * height - 0.5, 0, height - 1)
    x0, y0 = np.floor(x).astype(int), np.floor(y).astype(int)
    x1, y1 = np.minimum(x0 + 1, width - 1), np.minimum(y0 + 1, height - 1)
    fx, fy = (x - x0)[..., None], (y - y0)[..., None]
    return (image[y0, x0] * (1 - fx) + image[y0, x1] * fx) * (1 - fy) + (image[y1, x0] * (1 - fx) + image[y1, x1] * fx) * fy


def sky_light(files, sky, size=PANORAMA):
    """The six sky pictures as one equirectangular image of linear light at exposure 1, or None without them: column u
    looks at azimuth -360u, the zenith is on top."""
    width, height = size
    faces = {}
    for suffix in FACES:
        # With HDR on (CS:GO's default) the engine asks for <sky>_hdr first.
        faces[suffix] = sky_image(files, f'{sky}_hdr{suffix}') or sky_image(files, f'{sky}{suffix}')
    if not any(faces[side] for side in ('rt', 'lf', 'bk', 'ft')):
        return None
    azimuth = -2 * np.pi * (np.arange(width) + 0.5) / width
    out = np.zeros((height, width, 3), np.float32)
    for row in range(height):
        elevation = np.pi * (0.5 - (row + 0.5) / height)
        d = np.stack([np.cos(elevation) * np.cos(azimuth), np.cos(elevation) * np.sin(azimuth), np.full(width, np.sin(elevation))], 1)
        major = np.abs(d).argmax(1)
        for suffix, (axis, sign, (s_axis, s_sign), (t_axis, t_sign)) in FACES.items():
            mask = (major == axis) & (np.sign(d[:, axis]) == sign)
            if not mask.any() or faces[suffix] is None:
                continue
            image, transform = faces[suffix]
            depth = np.abs(d[mask, axis])
            s, t = d[mask, s_axis] * s_sign / depth, d[mask, t_axis] * t_sign / depth
            out[row, mask] = sample(image, (s + 1) / 2, 1 - (t + 1) / 2, transform)
    if faces['dn'] is None:
        # Skies without a floor picture keep the haze just above the horizon below it.
        out[height // 2 + 4:] = out[height // 2 - 8:height // 2].mean((0, 1))
    return out


def panorama(light, exposure=1.0, lut=None):
    """The sky's light as an sRGB picture.

    The app draws it untouched, so the map's exposure and colour correction are already in it. CS:GO's auto exposure turns
    down for a view with a bright sky, so the exposure stops where the sky's brightest 2 % would burn out.
    """
    level = light[:light.shape[0] // 2] @ np.array([0.2126, 0.7152, 0.0722], np.float32)
    exposure = min(exposure, 0.8 / max(1e-3, float(np.percentile(level[::4, ::4], 98))))
    colors = srgb_bytes(light * exposure)
    if lut:
        colors = apply_lut(colors, *lut)
    return Image.fromarray(np.clip(np.round(colors), 0, 255).astype(np.uint8), 'RGB')


def apply_lut(colors, size, table):
    """Bytes (height, width, 3) through a red-fastest colour table with trilinear filtering."""
    table = np.frombuffer(table, np.uint8).reshape(size, size, size, 3).astype(np.float32)
    at = np.clip(colors, 0, 255) / 255 * (size - 1)
    low = np.minimum(at.astype(int), size - 2)
    part = (at - low).astype(np.float32)
    out = np.zeros(colors.shape, np.float32)
    for corner in range(8):
        bits = np.array([corner & 1, corner >> 1 & 1, corner >> 2 & 1])
        weight = np.where(bits, part, 1 - part).prod(-1)
        index = low + bits
        out += table[index[..., 2], index[..., 1], index[..., 0]] * weight[..., None]
    return out


def environment(codename, entities, files, sun, shade):
    """The environment.json document."""
    brightness = sun['brightness'] if sun else 1.0
    light = {'classname': 'light_environment', 'enabled': True, 'color': [255, 255, 255], 'brightness': 0,
             'brightnessscale': 1, 'angles': [60, 0, 0], 'skycolor': [200, 220, 255], 'skyintensity': 1}
    if sun:
        light.update(color=[round(float(v), 3) for v in srgb_bytes(sun['color'])], brightness=round(brightness, 5),
                     angles=[round(sun['pitch'], 4), round(sun['yaw'], 4), 0],
                     skycolor=[round(float(v), 3) for v in srgb_bytes(sun['sky'])], skyintensity=round(sun['sky_level'], 5))
    out = {'schema': 'strafe-cs-environment-1', 'codename': codename, 'lightEnvironment': light, 'bakedBrightness': brightness,
           'bakedAmbient': {'shade': [round(float(np.clip(v / (brightness * 2), 0, 1)), 5) for v in shade]}, 'source': 'csgo'}
    limits = exposure_range(entities)
    if limits:
        out['tonemapControllers'] = [{'classname': 'env_tonemap_controller', 'master': True, 'enableexposure': True,
                                      'minexposure': limits[0], 'maxexposure': limits[1]}]
    haze = fog(entities)
    if haze:
        out['fog'] = haze
    far = fog(entities, 'sky_camera')
    if far != haze and any(vbsp.first(row.get('classname')) == 'sky_camera' for row in entities):
        # Written as well when the skybox alone has no fog.
        out['skyFog'] = far or {**haze, 'maxDensity': 0}
    lut = color_correction(entities, files)
    if lut:
        out['postProcessing'] = {'lut': {'size': lut[0], 'rgb': base64.b64encode(lut[1]).decode('ascii')}}
    return out
