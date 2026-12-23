"""Draws pictures of an installed CS:GO map pack without the app, slowly and on the CPU, to check a conversion.

usage: python preview.py <pack folder> <out.jpg> [views, default 8] [width, default 480]

Views stand at both teams' first spawns, the sites and places spread over the map, and look the way their neighbours are.
It shades as the app does (irradiance + sun x N.L x occlusion, exposure, colour table) but filters nothing and draws
see-through surfaces as cut-outs, so use it for places, textures and light, not for looks.
"""
import base64
import io
import json
import math
import struct
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

from environment import apply_lut, srgb_bytes

TYPES = {5120: 'i1', 5121: 'u1', 5122: '<i2', 5123: '<u2', 5125: '<u4', 5126: '<f4'}
WIDTHS = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4}
NEAR = 0.08
TEXTURE = 512


def linear(value):
    value = np.asarray(value, np.float32)
    return np.where(value <= 0.04045, value / 12.92, ((value + 0.055) / 1.055) ** 2.4)


class Scene:
    def __init__(self, pack):
        data = (pack / 'scene.glb').read_bytes()
        length, = struct.unpack_from('<I', data, 12)
        self.gltf, self.bin = json.loads(data[20:20 + length]), memoryview(data)[28 + length:]
        self.images = {}
        light = pack / 'source-baked-lighting'
        info = json.loads((light / 'baked-lighting.json').read_text())
        # Kept as bytes: this runs on a PC with little memory to spare.
        self.rgbm = np.asarray(Image.open(light / 'baked-irradiance-rgbm.png').convert('RGBA'))
        self.light_scale = info['irradiance']['range'] * info['brightness'] / 255 / 255
        self.occlusion = np.asarray(Image.open(light / 'baked-sun-shadow.png').convert('L'))
        environment = json.loads((pack / 'source-environment' / 'environment.json').read_text())
        sun = environment['lightEnvironment']
        self.sun = linear(np.array(sun['color']) / 255) * sun['brightness']
        pitch, yaw = np.radians(sun['angles'][:2])
        way = -np.array([math.cos(pitch) * math.cos(yaw), math.cos(pitch) * math.sin(yaw), -math.sin(pitch)])
        self.to_sun = way[[1, 2, 0]]
        tone = (environment.get('tonemapControllers') or [{}])[0]
        self.exposure = tone.get('maxexposure', 1.0)
        lut = environment.get('postProcessing', {}).get('lut')
        self.lut = (lut['size'], base64.b64decode(lut['rgb'])) if lut else None
        self.fog = environment.get('fog')
        sky = pack / 'source-sky' / 'sky-panorama.png'
        self.sky = np.asarray(Image.open(sky).convert('RGB')) if sky.exists() else np.full((2, 4, 3), 128, np.uint8)
        self.draws = []
        for node in self.gltf['nodes']:
            if 'mesh' not in node or node.get('extras', {}).get('collision') == 'only':
                continue
            matrix = np.eye(4)
            if 'rotation' in node:
                x, y, z, w = node['rotation']
                matrix[:3, :3] = [[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
                                  [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
                                  [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]]
            matrix[:3, :3] *= node.get('scale', [1, 1, 1])
            matrix[:3, 3] = node.get('translation', [0, 0, 0])
            for primitive in self.gltf['meshes'][node['mesh']]['primitives']:
                box = self.gltf['accessors'][primitive['attributes']['POSITION']]
                low, high = np.array(box['min']), np.array(box['max'])
                centre = matrix[:3, :3] @ ((low + high) / 2) + matrix[:3, 3]
                radius = np.linalg.norm(high - low) / 2 * np.linalg.norm(matrix[:3, 0])
                self.draws.append((primitive, matrix, centre, radius))

    def accessor(self, index):
        row = self.gltf['accessors'][index]
        view = self.gltf['bufferViews'][row['bufferView']]
        dtype, width = np.dtype(TYPES[row['componentType']]), WIDTHS[row['type']]
        start, stride = view.get('byteOffset', 0) + row.get('byteOffset', 0), view.get('byteStride', dtype.itemsize * width)
        raw = np.frombuffer(self.bin, np.uint8, stride * (row['count'] - 1) + dtype.itemsize * width, start)
        values = np.lib.stride_tricks.as_strided(raw, (row['count'], dtype.itemsize * width), (stride, 1))
        values = np.ascontiguousarray(values).view(dtype).reshape(row['count'], width)
        if row.get('normalized'):
            return values.astype(np.float32) / {1: 127 if dtype.kind == 'i' else 255, 2: 65535}[dtype.itemsize]
        return values

    def picture(self, texture):
        """A texture as mips of linear colour and alpha."""
        if texture not in self.images:
            row = self.gltf['textures'][texture]
            source = row.get('source', row.get('extensions', {}).get('EXT_texture_webp', {}).get('source'))
            view = self.gltf['bufferViews'][self.gltf['images'][source]['bufferView']]
            start = view.get('byteOffset', 0)
            image = Image.open(io.BytesIO(bytes(self.bin[start:start + view['byteLength']]))).convert('RGBA')
            image.thumbnail((TEXTURE, TEXTURE), Image.BOX)
            mips = [np.asarray(image)]
            while min(mips[-1].shape[:2]) > 4:
                mips.append(np.asarray(image.resize((mips[-1].shape[1] // 2, mips[-1].shape[0] // 2), Image.BOX)))
            self.images[texture] = mips
        return self.images[texture]


def sample(mips, uv, level):
    out = np.zeros((len(uv), 4), np.float32)
    level = np.clip(level, 0, len(mips) - 1).astype(int)
    for index in np.unique(level):
        at = level == index
        image = mips[index]
        height, width = image.shape[:2]
        out[at] = image[(np.floor(uv[at, 1] * height).astype(int)) % height, (np.floor(uv[at, 0] * width).astype(int)) % width] / 255.0
    return out


def beach_foam(mips, uv, time=4.0):
    """The foam of $beachfoam at one moment, as foamWash in src/light-shapes.mjs draws it."""
    def masks(across, along):
        # The picture is clamped sideways and repeats along the beach.
        return linear(sample(mips, np.stack([np.clip(across, 0, 0.9999), along], 1), np.zeros(len(across)))[:, :3])

    def smooth(low, high, value):
        t = np.clip((value - low) / (high - low), 0, 1)
        return t * t * (3 - 2 * t)

    across, phase, turn = uv[:, 0], time / 16 % 1, 0.22
    stir = 2 * masks(across, uv[:, 1] + phase)[:, 1] - 1

    def wash(phase, along):
        # The water's edge runs up the beach until `turn` and back down until 1.
        age = (phase - turn) / (turn if phase < turn else 1 - turn)
        run, worn = 1 - age * age, 0.7 * max(age, 0)
        picture = masks(across * (1 - 0.25 * run), along)
        covered = smooth(0, 0.05, run * (0.6 + 0.33 * picture[:, 2] + 0.04 * stir) - across)
        return smooth(worn, worn + 0.5, picture[:, 0]) * covered * min(run, 1 - age) * (1 - 0.6 * np.clip(across, 0, 1))
    first, second = wash(phase, uv[:, 1]), wash((phase + 0.5) % 1, uv[:, 1] + 0.5)
    return (first + second - first * second)[:, None]


def view(scene, eye, yaw, width, pitch=-0.06, fov=74):
    """One picture. The camera looks along -z turned by yaw, as the app's does."""
    height = width * 9 // 16
    focal = height / 2 / math.tan(math.radians(fov) / 2)
    cy, sy, cp, sp = math.cos(yaw), math.sin(yaw), math.cos(pitch), math.sin(pitch)
    forward = np.array([-sy * cp, sp, -cy * cp])
    right = np.array([cy, 0, -sy])
    up = np.cross(right, forward)
    basis = np.stack([right, up, forward])
    depth, color = np.full((height, width), np.inf), np.zeros((height, width, 3), np.float32)
    seen = np.zeros((height, width), bool)
    ys, xs = np.mgrid[0:height, 0:width]
    rays = ((xs[..., None] + 0.5 - width / 2) / focal * right + (height / 2 - ys[..., None] - 0.5) / focal * up + forward)
    rays /= np.linalg.norm(rays, axis=-1, keepdims=True)
    order = sorted(scene.draws, key=lambda draw: ((scene.gltf['materials'][draw[0]['material']].get('alphaMode', 'OPAQUE') == 'BLEND'),
                                                  np.linalg.norm(draw[2] - eye) - draw[3]))
    for primitive, matrix, centre, radius in order:
        local = basis @ (centre - eye)
        if local[2] < -radius or abs(local[0]) - radius * 1.3 > max(local[2], 0) * width / 2 / focal + radius or \
                abs(local[1]) - radius * 1.3 > max(local[2], 0) * height / 2 / focal + radius:
            continue
        # What is too small to see, or wholly behind what nearer meshes drew, is not worth a slow triangle loop.
        reach = float(np.linalg.norm(centre - eye))
        if radius * focal < 1.5 * reach:
            continue
        if reach > radius * 1.5 and local[2] > radius + NEAR:
            half = radius * focal / (local[2] - radius) + 1
            left, top = local[0] / local[2] * focal + width / 2, height / 2 - local[1] / local[2] * focal
            covered = depth[max(0, int(top - half)):max(0, int(top + half) + 1), max(0, int(left - half)):max(0, int(left + half) + 1)]
            if covered.size and covered.max() < local[2] - radius:
                continue
        material = scene.gltf['materials'][primitive['material']]
        names = primitive['attributes']
        attributes, triangles = {name: scene.accessor(index) for name, index in names.items()}, scene.accessor(primitive['indices']).reshape(-1, 3).astype(int)
        world = attributes['POSITION'] @ matrix[:3, :3].T + matrix[:3, 3]
        eyes = (world - eye) @ basis.T
        corners = eyes[triangles]
        ahead = (corners[..., 2] > NEAR).sum(1)
        columns = [world, attributes.get('NORMAL', np.zeros_like(world)) @ matrix[:3, :3].T, attributes['TEXCOORD_0'] if 'TEXCOORD_0' in attributes else np.zeros((len(world), 2)),
                   attributes['TEXCOORD_1'] if 'TEXCOORD_1' in attributes else np.zeros((len(world), 2)),
                   attributes['_BAKEDLIGHT'] if '_BAKEDLIGHT' in attributes else np.zeros((len(world), 4)),
                   attributes['_TEXCOORD_4'][:, :1] if '_TEXCOORD_4' in attributes else np.zeros((len(world), 1)),
                   attributes['COLOR_0'][:, :3] if 'COLOR_0' in attributes else np.ones((len(world), 3))]
        rows = np.concatenate(columns, 1).astype(np.float64)
        pieces = [(corners[ahead == 3], rows[triangles[ahead == 3]])]
        for index in np.nonzero((ahead > 0) & (ahead < 3))[0]:
            points, values = corners[index], rows[triangles[index]]
            out_p, out_v = [], []
            for a in range(3):
                b = (a + 1) % 3
                if points[a, 2] > NEAR:
                    out_p.append(points[a]); out_v.append(values[a])
                if (points[a, 2] > NEAR) != (points[b, 2] > NEAR):
                    f = (NEAR - points[a, 2]) / (points[b, 2] - points[a, 2])
                    out_p.append(points[a] + (points[b] - points[a]) * f); out_v.append(values[a] + (values[b] - values[a]) * f)
            for k in range(1, len(out_p) - 1):
                pieces.append((np.array([[out_p[0], out_p[k], out_p[k + 1]]]), np.array([[out_v[0], out_v[k], out_v[k + 1]]])))
        points, values = np.concatenate([p for p, _ in pieces]), np.concatenate([v for _, v in pieces])
        if not len(points):
            continue
        z = points[..., 2]
        x, y = points[..., 0] / z * focal + width / 2, height / 2 - points[..., 1] / z * focal
        area = (x[:, 1] - x[:, 0]) * (y[:, 2] - y[:, 0]) - (x[:, 2] - x[:, 0]) * (y[:, 1] - y[:, 0])
        keep = (x.max(1) >= 0) & (x.min(1) <= width) & (y.max(1) >= 0) & (y.min(1) <= height) & (np.abs(area) > 1e-9)
        if not material.get('doubleSided'):
            # Counter-clockwise is the front; the picture's y runs down.
            keep &= area < 0
        hit_y, hit_x, hit_values, hit_z = [], [], [], []
        blended, tested = material.get('alphaMode') == 'BLEND', material.get('alphaMode') == 'MASK'
        for index in np.nonzero(keep)[0]:
            x0, x1 = max(0, int(x[index].min())), min(width, int(x[index].max()) + 2)
            y0, y1 = max(0, int(y[index].min())), min(height, int(y[index].max()) + 2)
            if x0 >= x1 or y0 >= y1:
                continue
            px, py = np.arange(x0, x1) + 0.5, (np.arange(y0, y1) + 0.5)[:, None]
            (ax, bx, cx), (ay, by, cy_) = x[index], y[index]
            w1 = ((px - ax) * (cy_ - ay) - (cx - ax) * (py - ay)) / area[index]
            w2 = ((bx - ax) * (py - ay) - (px - ax) * (by - ay)) / area[index]
            w0 = 1 - w1 - w2
            inside = (w0 >= 0) & (w1 >= 0) & (w2 >= 0)
            if not inside.any():
                continue
            iy, ix = np.nonzero(inside)
            weight = np.stack([w0[inside], w1[inside], w2[inside]], 1) / z[index]
            total = weight.sum(1)
            near = 1 / total < depth[iy + y0, ix + x0]
            if not near.any():
                continue
            iy, ix, weight, total = iy[near] + y0, ix[near] + x0, weight[near], total[near]
            if not (blended or tested):
                depth[iy, ix] = 1 / total
            hit_y.append(iy); hit_x.append(ix); hit_z.append(1 / total)
            hit_values.append((weight @ values[index]) / total[:, None])
        if not hit_y:
            continue
        iy, ix, hz, hit = np.concatenate(hit_y), np.concatenate(hit_x), np.concatenate(hit_z), np.concatenate(hit_values)
        if not (blended or tested):
            mine = depth[iy, ix] == hz
            iy, ix, hz, hit = iy[mine], ix[mine], hz[mine], hit[mine]
        pbr = material['pbrMetallicRoughness']
        factor = np.array(pbr.get('baseColorFactor', [1, 1, 1, 1]), np.float32)
        base = np.tile(factor, (len(hit), 1))
        texels = 0
        if 'baseColorTexture' in pbr or 'emissiveTexture' in material:
            mips = scene.picture((pbr.get('baseColorTexture') or material['emissiveTexture'])['index'])
            # The level whose texel is about a pixel, from how fast UVs change over the world.
            edge = np.linalg.norm(values[:, 1, :3] - values[:, 0, :3], axis=1).sum()
            texels = np.linalg.norm((values[:, 1, 6:8] - values[:, 0, 6:8]) * (mips[0].shape[1], mips[0].shape[0]), axis=1).sum() / max(edge, 1e-6)
            level = np.floor(np.log2(np.maximum(texels * hz / focal, 1)) + 0.3)
            texel = sample(mips, hit[:, 6:8], level)
            layer = material.get('extras', {}).get('vmat', {}).get('TextureParams', {}).get('g_tLayer2Color')
            if layer:
                other = next((i for i, row in enumerate(scene.gltf['textures']) if row.get('name') == layer), None)
                if other is not None:
                    texel = texel + (sample(scene.picture(other), hit[:, 6:8], level) - texel) * hit[:, 14:15].astype(np.float32)
            texel[:, :3] = linear(texel[:, :3])
            if 'baseColorTexture' in pbr:
                base = base * texel
        base[:, :3] *= hit[:, 15:18]
        vmat = material.get('extras', {}).get('vmat', {})
        if 'water' in vmat.get('ShaderName', ''):
            base = np.tile(np.append(linear(np.array(vmat['VectorParams']['g_vWaterFogColor'])), 0.9).astype(np.float32), (len(hit), 1))
        glow = np.zeros((len(hit), 3), np.float32)
        if 'emissiveTexture' in material:
            glow = (texel[:, :3] if material['emissiveTexture'] == pbr.get('baseColorTexture') or 'baseColorTexture' not in pbr
                    else linear(sample(scene.picture(material['emissiveTexture']['index']), hit[:, 6:8], np.zeros(len(hit)))[:, :3])) * np.array(material.get('emissiveFactor', [0, 0, 0]))
        additive = vmat.get('IntParams', {}).get('F_ADDITIVE') == 1
        if vmat.get('IntParams', {}).get('F_BEACHFOAM') == 1:
            glow = beach_foam(scene.picture(material['emissiveTexture']['index']), hit[:, 6:8]) * np.array(material.get('emissiveFactor', [0, 0, 0]))
        normal = hit[:, 3:6] / np.maximum(np.linalg.norm(hit[:, 3:6], axis=1, keepdims=True), 1e-6)
        facing = np.maximum(normal @ scene.to_sun, 0)
        if 'TEXCOORD_1' in names:
            h, w = scene.occlusion.shape
            u, v = np.clip((hit[:, 8] * w).astype(int), 0, w - 1), np.clip((hit[:, 9] * h).astype(int), 0, h - 1)
            texel_light = scene.rgbm[v, u].astype(np.float32)
            light = texel_light[:, :3] * texel_light[:, 3:] * scene.light_scale + scene.sun * (facing * (1 - scene.occlusion[v, u] / 255.0))[:, None]
        elif '_BAKEDLIGHT' in names:
            light = hit[:, 10:13] ** 2 * 4.6 + scene.sun * (facing * hit[:, 13])[:, None]
        else:
            light = np.full((len(hit), 3), 0.4 / scene.exposure)
        result = base[:, :3] * light + glow
        if scene.fog and not additive:
            amount = np.clip((hz - scene.fog['start']) / (scene.fog['end'] - scene.fog['start']), 0, 1) * scene.fog['maxDensity']
            result = result + (linear(np.array(scene.fog['color']) / 255) / scene.exposure - result) * amount[:, None]
        if blended or tested:
            cut = material.get('alphaCutoff', 0.5) if tested else 0
            # Nearest last, so it wins.
            for i in np.argsort(-hz, kind='stable'):
                if base[i, 3] > cut and hz[i] <= depth[iy[i], ix[i]]:
                    share = 1 if tested else min(1, base[i, 3])
                    color[iy[i], ix[i]] += result[i] if additive else (result[i] - color[iy[i], ix[i]]) * share
                    if tested:
                        depth[iy[i], ix[i]] = hz[i]
                        seen[iy[i], ix[i]] = True
        else:
            color[iy, ix], seen[iy, ix] = result, True
    image = srgb_bytes(color * scene.exposure)
    if scene.lut:
        image = apply_lut(image, *scene.lut)
    u = (-np.arctan2(rays[..., 0], rays[..., 2]) / (2 * math.pi)) % 1
    v = np.arccos(np.clip(rays[..., 1], -1, 1)) / math.pi
    sky = scene.sky[np.minimum((v * scene.sky.shape[0]).astype(int), scene.sky.shape[0] - 1), (u * scene.sky.shape[1]).astype(int) % scene.sky.shape[1]]
    return Image.fromarray(np.where(seen[..., None], np.clip(image, 0, 255), sky).astype(np.uint8), 'RGB')


def places(sites, count):
    """(label, eye, yaw) of the views: spawns, sites, then the named places farthest from what is chosen already."""
    spots = [(f'{side} spawn', np.array([row['x'], row['y'] + 1.63, row['z']]), row['yaw'])
             for side in ('t', 'ct') for row in sites.get('teams', {}).get(side, [])[:1]]
    boxes = [(row['name'], np.array(row['box'], np.float64) * 0.0254) for row in sites.get('places', [])]
    floors = [(name, np.array([(b[1] + b[4]) / 2, b[5] - 72 * 0.0254 + 1.63, (b[0] + b[3]) / 2])) for name, b in boxes]
    if not floors:
        floors = [(f'spawn {i}', np.array([row['x'], row['y'] + 1.63, row['z']])) for side in ('t', 'ct') for i, row in enumerate(sites.get('teams', {}).get(side, []))]
    points = np.array([p for _, p in floors])
    for site in sites.get('sites', []) + sites.get('objectives', []):
        middle = np.array([site['x'], site['y'] + 1.63, site['z']])
        distance = np.linalg.norm(points - middle, axis=1)
        near = np.nonzero((distance > 4) & (distance < 14))[0]
        spot = points[near[distance[near].argmax()]] if len(near) else middle + (4, 0, 0)
        spots.append((site['name'], spot, math.atan2(spot[0] - site['x'], spot[2] - site['z'])))
    while len(spots) < count:
        distance = np.min([np.linalg.norm(points - p, axis=1) for _, p, _ in spots], axis=0)
        pick = int(distance.argmax())
        if distance[pick] < 3:
            break
        eye = points[pick]
        offsets = points - eye
        reach = np.linalg.norm(offsets, axis=1)
        best = max(range(16), key=lambda i: ((offsets @ np.array([-math.sin(i * math.pi / 8), 0, -math.cos(i * math.pi / 8)]) > reach * 0.95) & (reach < 50)).sum())
        spots.append((floors[pick][0], eye, best * math.pi / 8))
    return spots[:count]


def main():
    pack, out = Path(sys.argv[1]), Path(sys.argv[2])
    count, width = int(sys.argv[3]) if len(sys.argv) > 3 else 8, int(sys.argv[4]) if len(sys.argv) > 4 else 480
    scene = Scene(pack)
    sites = json.loads((pack / 'source-sites' / 'sites.json').read_text())
    spots = places(sites, count)
    height, across = width * 9 // 16, 3
    sheet = Image.new('RGB', (width * across, height * ((len(spots) + across - 1) // across)))
    for i, (label, eye, yaw) in enumerate(spots):
        picture = view(scene, eye, yaw, width)
        ImageDraw.Draw(picture).text((6, 4), f'{pack.name} {label}', fill=(255, 0, 255))
        sheet.paste(picture, (i % across * width, i // across * height))
    sheet.save(out, quality=88)


if __name__ == '__main__':
    main()
