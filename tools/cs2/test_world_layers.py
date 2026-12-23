"""Tests of the source-textures packer: python tools/cs2/test_world_layers.py

They make their own small game folder and pack in a temporary directory, so no game files are needed. Needs what the tool needs
(numpy, lz4, pillow, texture2ddecoder).
"""
import hashlib
import importlib.util
import json
import math
import os
import struct
import sys
import tempfile
import unittest
from pathlib import Path

import numpy as np
import texture2ddecoder

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import gpu_blocks as blocks  # noqa: E402
import source_materials as materials  # noqa: E402

spec = importlib.util.spec_from_file_location('pack_source_textures', HERE / 'pack-source-textures.py')
tool = importlib.util.module_from_spec(spec)
spec.loader.exec_module(tool)


def picture(width, height, seed=1):
    """A soft picture with some noise and an alpha that has nothing to do with the colour."""
    random = np.random.default_rng(seed)
    y, x = np.mgrid[0:height, 0:width] / 16
    image = np.stack([np.sin(x) * 60 + 120, np.cos(y + x / 2) * 60 + 110, np.sin(x * y / 9) * 40 + 90, np.cos(y * 1.7) * 100 + 128], -1)
    return np.clip(image + random.normal(0, 4, image.shape), 0, 255).astype(np.uint8)


def read_bc7(data, width, height):
    return np.frombuffer(texture2ddecoder.decode_bc7(bytes(data), width, height), np.uint8).reshape(height, width, 4)[:, :, [2, 1, 0, 3]].astype(int)


def read_bc5(data, width, height):
    return np.frombuffer(texture2ddecoder.decode_bc5(bytes(data), width, height), np.uint8).reshape(height, width, 4)[:, :, [2, 1]].astype(int)


# --- a small game --------------------------------------------------------------------------------------------------------------------------

def resource(chunks):
    """A compiled resource: 16 bytes of header, the block table and the blocks."""
    head, body = 16 + 12 * len(chunks), b''
    table = b''
    for index, (kind, data) in enumerate(chunks):
        row = 16 + 12 * index
        table += kind.encode() + struct.pack('<II', head + len(body) - (row + 4), len(data))
        body += data + b'\0' * (-len(data) % 16)
    size = head + len(body)
    return struct.pack('<IHHII', size, 12, 0, 8, len(chunks)) + table + body


def compiled_texture(encoding, width, height, levels, mean=(.2, .3, .4, 0)):
    """levels: the mips as stored, largest first."""
    code = {'bc1': 1, 'bc4': 27, 'bc7': 20, 'rgba8': 4}[encoding]
    data = struct.pack('<HH4fHHHBBIII', 1, 0, *mean, width, height, 1, code, len(levels), 0, 8, 0)
    return resource([('DATA', data)]) + b''.join(reversed(levels))


def compiled_material(references):
    names, rows, texts = [name.encode() + b'\0' for name in references], b'', b''
    for index, name in enumerate(names):
        pointer = 8 + 16 * index + 8
        rows += struct.pack('<QII', index, 8 + 16 * len(names) + len(texts) - pointer, 0)
        texts += name
    return resource([('RERL', struct.pack('<II', 8, len(names)) + rows + texts), ('DATA', b'\0' * 4)])


def write_vpk(path, files):
    tree, body = b'', b''
    for name, data in files.items():
        folder, _, file = name.rpartition('/')
        stem, _, extension = file.rpartition('.')
        tree += f'{extension}\0{folder}\0{stem}\0'.encode() + struct.pack('<IHHIIH', 0, 0, 0x7FFF, len(body), len(data), 0xFFFF) + b'\0\0'
        body += data
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(struct.pack('<III', 0x55AA1234, 1, len(tree) + 1) + tree + b'\0' + body)


def write_glb(path, document, arrays):
    """arrays: name -> (values, type). Accessors get the index the names have in order."""
    body, views, accessors = b'', [], []
    for values, kind in arrays:
        code = {np.dtype(np.float32): 5126, np.dtype(np.uint8): 5121, np.dtype(np.uint32): 5125}[values.dtype]
        views.append({'buffer': 0, 'byteOffset': len(body), 'byteLength': values.nbytes})
        accessors.append({'bufferView': len(views) - 1, 'componentType': code, 'count': len(values), 'type': kind})
        body += values.tobytes() + b'\0' * (-values.nbytes % 4)
    text = json.dumps({**document, 'accessors': accessors, 'bufferViews': views, 'buffers': [{'byteLength': len(body)}]}).encode()
    text += b' ' * (-len(text) % 4)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(struct.pack('<4sII', b'glTF', 2, 28 + len(text) + len(body)) + struct.pack('<II', len(text), 0x4E4F534A) + text
                     + struct.pack('<II', len(body), 0x004E4942) + body)


def mips_of(image, encode):
    levels = [encode(image)]
    while min(image.shape[:2]) > 4:
        image = blocks.halve(image, False)
        levels.append(encode(image))
    return levels


def small_game(root):
    """A game with one map, its export and its pack: a two-layer wall, a crate, a sheet of glass and a material without data."""
    bc7 = lambda image: blocks.encode_bc7(blocks.to_blocks(image)).tobytes()
    bc4 = lambda image: blocks.encode_bc4(blocks.to_blocks(image[:, :, :1])).tobytes()
    wall, moss, crate, ao, mask = (picture(*size, seed) for seed, size in enumerate([(64, 64), (32, 64), (32, 32), (32, 32), (8, 8)]))
    flat = compiled_texture('rgba8', 4, 4, [bytes([128, 128, 90, 255]) * 16])
    pak = {
        'materials/wall_color_1.vtex_c': compiled_texture('bc7', 64, 64, mips_of(wall, bc7)),
        'materials/flat_normal_2.vtex_c': flat,
        'materials/crate_color_3.vtex_c': compiled_texture('bc7', 32, 32, mips_of(crate, bc7)[:2]),       # a chain that stops early
        'materials/crate_ao_4.vtex_c': compiled_texture('bc4', 32, 32, mips_of(ao, bc4)),
        'materials/crate_mask_5.vtex_c': compiled_texture('bc4', 8, 8, mips_of(mask, bc4)),
    }
    for name, textures in {'wall': ['wall_color_1', 'flat_normal_2', 'moss_color_6'], 'crate': ['crate_color_3', 'flat_normal_2', 'crate_ao_4', 'crate_mask_5'],
                           'glass': ['wall_color_1']}.items():
        pak[f'materials/{name}.vmat_c'] = compiled_material([f'materials/{texture}.vtex' for texture in textures])
    write_vpk(root / 'game/csgo/pak01_dir.vpk', pak)
    write_vpk(root / 'game/csgo/maps/de_small.vpk', {'maps/de_small.txt': b'map'})
    # Only the newer game has the moss.
    write_vpk(root / 'newer/csgo/pak01_dir.vpk', {'materials/moss_color_6.vtex_c': compiled_texture('bc7', 32, 64, mips_of(moss, bc7))})

    vmats = [
        {'Name': 'materials/wall.vmat', 'ShaderName': 'csgo_environment_blend.vfx', 'IntParams': {'g_nUVSet2': 2},
         'TextureParams': {'g_tColor1': 'wall_color_1.vtex', 'g_tNormal1': 'flat_normal_2.vtex', 'g_tColor2': 'moss_color_6.vtex', 'g_tNormal2': 'flat_normal_2.vtex'}},
        {'Name': 'materials/crate.vmat', 'ShaderName': 'csgo_complex.vfx', 'IntParams': {'F_TINT_MASK': 1},
         'TextureParams': {'g_tColor': 'crate_color_3.vtex', 'g_tNormal': 'flat_normal_2.vtex', 'g_tAmbientOcclusion': 'crate_ao_4.vtex', 'g_tTintMask': 'crate_mask_5.vtex'}},
        {'Name': 'materials/glass.vmat', 'ShaderName': 'csgo_glass.vfx', 'TextureParams': {'g_tColor': 'wall_color_1.vtex'}},
    ]
    document = {'asset': {'version': '2.0'}, 'materials': [{'name': vmat['Name'], 'extras': {'vmat': vmat}} for vmat in vmats] + [{'name': 'default'}]}
    points = np.arange(30, dtype=np.float32).reshape(10, 3)
    paint = np.zeros((10, 4), np.float32)
    paint[:, 0] = np.arange(10) / 255
    paint[:, 3] = 1
    uv = np.linspace(0, 1, 20, dtype=np.float32).reshape(10, 2)
    used, all_used = np.array([[1], [3], [5], [5], [3], [1]], np.uint32), np.arange(10, dtype=np.uint32)[:, None]
    write_glb(root / 'export/world.glb', {**document, 'meshes': [
        {'primitives': [{'attributes': {'POSITION': 0, 'TEXCOORD_0': 2, 'TEXCOORD_1': 3, 'TEXCOORD_2': 2, '_TEXCOORD_4': 1}, 'indices': 4, 'material': 0}]},
        {'primitives': [{'attributes': {'POSITION': 0, 'TEXCOORD_0': 2, '_TEXCOORD_4': 1}, 'indices': 5, 'material': 0},
                        {'attributes': {'POSITION': 0, 'TEXCOORD_0': 2, '_TEXCOORD_4': 1}, 'indices': 5, 'material': 1}]},
        {'primitives': [{'attributes': {'POSITION': 0, 'TEXCOORD_0': 3, 'TEXCOORD_1': 2}, 'indices': 5, 'material': 0}]}]},
              [(points, 'VEC3'), (paint, 'VEC4'), (uv, 'VEC2'), (uv + 1, 'VEC2'), (used, 'SCALAR'), (all_used, 'SCALAR')])
    # The packed scene keeps only the vertices that are used, and neither paint nor the second UV set. The last mesh has no lightmap, but
    # its second set lies in 0..1, so the packer kept that as one.
    pack = root / 'maps/de_small'
    write_glb(pack / 'scene.glb', {**document, 'meshes': [
        {'primitives': [{'attributes': {'POSITION': 0, 'TEXCOORD_0': 2, 'TEXCOORD_1': 2}, 'indices': 3, 'material': 0}]},
        {'primitives': [{'attributes': {'POSITION': 1, 'TEXCOORD_0': 4}, 'indices': 5, 'material': 0},
                        {'attributes': {'POSITION': 1, 'TEXCOORD_0': 4}, 'indices': 5, 'material': 1}]},
        {'primitives': [{'attributes': {'POSITION': 1, 'TEXCOORD_0': 4, 'TEXCOORD_1': 4}, 'indices': 5, 'material': 0}]}]},
              [(points[[1, 3, 5]], 'VEC3'), (points, 'VEC3'), (uv[[1, 3, 5]], 'VEC2'), (np.array([[0], [1], [2], [2], [1], [0]], np.uint32), 'SCALAR'),
               (uv, 'VEC2'), (all_used, 'SCALAR')])
    digest = hashlib.sha256((pack / 'scene.glb').read_bytes()).hexdigest()
    (pack / 'map-manifest.json').write_text(json.dumps({'schema': 'mvm-map-pack-1', 'codename': 'de_small', 'scene': {'file': 'scene.glb', 'sha256': digest}}))
    return {'pack': pack, 'wall': wall, 'moss': moss, 'crate': crate, 'ao': ao, 'mask': mask, 'paint': paint, 'uv': uv, 'points': points}


def run(root, pack, also=True, max_total=tool.GIB, reserve=0, large=False):
    return tool.pack_map(root / 'game/csgo', [root / 'newer/csgo'] if also else [], pack, root / 'export/world.glb', None, large, max_total, reserve)


class Layer(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory(prefix='strafe-world-layers-')
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        self.game = small_game(self.root)
        self.pack = self.game['pack']

    def read(self):
        layer = self.pack / 'source-textures'
        data = json.loads((layer / 'materials.json').read_text())
        return data, {key: (layer / file['file']).read_bytes() for key, file in data['files'].items() if file}

    def level(self, data, files, texture, at=0):
        tier, offset, size, width, height = data['textures'][texture]['mips'][at]
        return files[tier][offset:offset + size], width, height

    def test_layer(self):
        before = {path.name: path.read_bytes() for path in self.pack.iterdir()}
        report = run(self.root, self.pack)
        self.assertEqual({path.name: path.read_bytes() for path in self.pack.iterdir() if path.is_file()}, before, 'the pack itself is not touched')
        self.assertEqual(sorted(path.name for path in self.pack.iterdir()), ['map-manifest.json', 'scene.glb', 'source-textures'])
        data, files = self.read()
        self.assertEqual((data['schema'], data['map'], data['scene']), ('strafe-cs-source-textures-1', 'de_small', hashlib.sha256(before['scene.glb']).hexdigest()))
        for key, file in data['files'].items():
            if file:
                self.assertEqual((file['bytes'], file['sha256']), (len(files[key]), hashlib.sha256(files[key]).hexdigest()))
        self.assertIsNone(data['files']['2048'])

        wall, crate, glass, default = data['materials']
        self.assertEqual((glass, default), ({'shader': 'csgo_glass.vfx', 'skip': 'glass'}, None))
        self.assertEqual(report['unmatched'], ['3 default: no vmat data'])
        self.assertEqual(report['borrowed'], ['materials/moss_color_6.vtex'])
        # The same texture is stored once, whichever material asks.
        self.assertEqual(wall['layers'][0]['normal'], crate['layers'][0]['normal'])
        self.assertEqual(data['textures'][crate['layers'][0]['normal']]['constant'], [128, 128, 90, 255])

        # The game's own BC7 blocks are copied, whatever the shape.
        for texture, image in ((wall['layers'][0]['color'], self.game['wall']), (wall['layers'][1]['color'], self.game['moss'])):
            entry = data['textures'][texture]
            self.assertEqual((entry['use'], entry['srgb'], entry['height'], entry['width']), ('C', True, *image.shape[:2]))
            content, width, height = self.level(data, files, texture)
            self.assertEqual(content, blocks.encode_bc7(blocks.to_blocks(image)).tobytes())
            self.assertEqual([mip[3:] for mip in entry['mips']][-1], [4, 4] if width == height else [4, 8])
            self.assertTrue(all(mip[1] % 16 == 0 for mip in entry['mips']))
        # A chain that stops early is continued down to 4 px.
        self.assertEqual([mip[3] for mip in data['textures'][crate['layers'][0]['color']]['mips']], [32, 16, 8, 4])

        # Occlusion in red, tint mask in green; the 8 px mask is stretched to the 32 px occlusion and its own mips are kept.
        pair = crate['layers'][0]['height']
        self.assertEqual((data['textures'][pair]['format'], data['textures'][pair]['use'], data['textures'][pair]['width']), ('bc5', 'H', 32))
        self.assertLess(np.abs(read_bc5(*self.level(data, files, pair))[:, :, 0] - self.game['ao'][:, :, 0]).max(), 12)
        small = read_bc5(*self.level(data, files, pair, 2))[:, :, 1]
        self.assertLess(np.abs(small - self.game['mask'][:, :, 0]).max(), 12)
        large = read_bc5(*self.level(data, files, pair))[:, :, 1]
        self.assertLess(np.abs(large.reshape(8, 4, 8, 4).mean((1, 3)) - self.game['mask'][:, :, 0]).mean(), 12)

        # Vertex data in the packed scene's order: compacted for the first mesh, as it was for the second. The crate reads none.
        head = np.frombuffer(files['vertices'][:16], '<u4')
        self.assertEqual(head[:3].tolist(), [0x31585653, 1, 3])
        records = np.frombuffer(files['vertices'][16:112], '<u4').reshape(3, 8)
        self.assertEqual(records[:, :3].tolist(), [[0, 0, 3], [1, 0, 10], [2, 0, 10]])
        for record, chosen in zip(records, ([1, 3, 5], range(10))):
            chosen = list(chosen)
            digest = 0x811C9DC5
            for byte in self.game['points'][chosen].tobytes():
                digest = (digest ^ byte) * 0x01000193 & 0xFFFFFFFF
            self.assertEqual(int(record[3]), digest)
            paint = np.frombuffer(files['vertices'], np.uint8, len(chosen) * 4, int(record[4])).reshape(-1, 4)
            self.assertEqual(paint[:, 0].tolist(), chosen)
        uv2 = np.frombuffer(files['vertices'], np.float32, 6, int(records[0][6])).reshape(3, 2)
        self.assertTrue(np.array_equal(uv2, self.game['uv'][[1, 3, 5]] + 1))
        self.assertEqual(int(records[1][6]), 0, 'a mesh without a second UV set gets none')
        # A second set that the packed scene has as its lightmap set is still the second set, and is marked as no lightmap.
        uv2 = np.frombuffer(files['vertices'], np.float32, 20, int(records[2][6])).reshape(10, 2)
        self.assertTrue(np.array_equal(uv2, self.game['uv']))
        self.assertEqual(records[:, 7].tolist(), [0, 0, 1])

    def test_a_texture_no_folder_has_keeps_its_material_on_the_old_path(self):
        report = run(self.root, self.pack, also=False)
        self.assertEqual(self.read()[0]['materials'][0], {'shader': 'csgo_environment_blend.vfx', 'skip': 'missing texture'})
        self.assertEqual(report['skipDetails'], {'missing texture: g_tColor2': [0]})

    def test_replaces_only_its_own_folder(self):
        run(self.root, self.pack, also=False)
        first = self.read()[0]['materials'][0]
        run(self.root, self.pack)
        self.assertNotEqual(self.read()[0]['materials'][0], first)
        self.assertEqual(sorted(path.name for path in self.pack.iterdir()), ['map-manifest.json', 'scene.glb', 'source-textures'])
        (self.pack / 'source-textures/materials.json').write_text('{"schema": "something else"}')
        with self.assertRaisesRegex(tool.Stop, 'not from this tool'):
            run(self.root, self.pack)

    def test_leaves_nothing_behind_when_it_stops(self):
        run(self.root, self.pack)
        good = (self.pack / 'source-textures/materials.json').read_bytes()
        # Too little room on the disk, too much in total, and an export of another build of the map.
        with self.assertRaisesRegex(tool.Stop, 'must stay free'):
            run(self.root, self.pack, reserve=1 << 60)
        with self.assertRaisesRegex(tool.Stop, 'together would pass'):
            run(self.root, self.pack, max_total=1000)
        export = self.root / 'export/world.glb'
        export.write_bytes(export.read_bytes().replace(np.float32(16).tobytes(), np.float32(17).tobytes()))
        with self.assertRaisesRegex(tool.Stop, 'vertices differ'):
            run(self.root, self.pack)
        self.assertEqual(sorted(path.name for path in self.pack.iterdir()), ['map-manifest.json', 'scene.glb', 'source-textures'])
        self.assertEqual((self.pack / 'source-textures/materials.json').read_bytes(), good)
        # A scene that is not the one its manifest names.
        (self.pack / 'map-manifest.json').write_text(json.dumps({'codename': 'de_small', 'scene': {'sha256': '0' * 64}}))
        with self.assertRaisesRegex(tool.Stop, 'does not match'):
            run(self.root, self.pack)

    def test_removes_what_a_killed_run_left(self):
        run(self.root, self.pack)
        old, dead, busy = (self.pack / f'source-textures.{name}' for name in ('old-11', 'staging-12', 'staging-13'))
        for folder in (old, dead, busy):
            folder.mkdir()
        os.utime(dead, (0, 0))
        run(self.root, self.pack)
        self.assertEqual([folder.exists() for folder in (old, dead, busy)], [False, False, True], 'the last one may belong to a run of this moment')

    def test_total_counts_the_other_maps(self):
        other = self.root / 'maps/de_other/source-textures'
        other.mkdir(parents=True)
        (other / 'textures-512.bin').write_bytes(b'\0' * 5000)
        with self.assertRaisesRegex(tool.Stop, 'together would pass'):
            run(self.root, self.pack, max_total=4000)


class Blocks(unittest.TestCase):
    def assertClose(self, a, b, mean, top):
        error = np.abs(np.asarray(a, int) - np.asarray(b, int))
        self.assertLess(error.mean(), mean)
        self.assertLessEqual(error.max(), top)

    def test_bc1_keeps_its_line(self):
        random = np.random.default_rng(3)
        source = random.integers(0, 256, (4096, 8), np.uint8)
        words = source[:, :4].copy().view('<u2')
        opaque = words[:, 0] > words[:, 1]
        ours = read_bc7(blocks.bc1_to_bc7(source[opaque]).tobytes(), 4, 4 * int(opaque.sum())).reshape(-1, 16, 4)
        truth = np.frombuffer(texture2ddecoder.decode_bc1(source[opaque].tobytes(), 4, 4 * int(opaque.sum())), np.uint8).reshape(-1, 16, 4)[:, :, [2, 1, 0, 3]]
        self.assertClose(ours[:, :, :3], truth[:, :, :3], 1.5, 6)
        self.assertTrue((ours[:, :, 3] == 255).all())

    def test_bc1_transparent_black_stays_transparent(self):
        source = np.zeros((1, 8), np.uint8)
        source[0, :4] = struct.unpack('4B', struct.pack('<HH', 0x0841, 0xF800))        # first <= second: the fourth entry is transparent black
        source[0, 4:] = [0xFF, 0x55, 0x55, 0x55]
        ours = read_bc7(blocks.bc1_to_bc7(source).tobytes(), 4, 4)
        self.assertLess(ours[0, :, 3].max(), 6)
        self.assertGreater(ours[1:, :, 3].min(), 249)

    def test_encoder(self):
        image = picture(128, 64)
        self.assertClose(read_bc7(blocks.to_bc7('rgba8', image.tobytes(), 128, 64), 128, 64), image, 5, 60)
        image[:, :, 3] = 255
        ours = read_bc7(blocks.to_bc7('rgba8', image.tobytes(), 128, 64), 128, 64)
        self.assertClose(ours, image, 4, 50)
        self.assertTrue((ours[:, :, 3] == 255).all(), 'an opaque texture must not turn see-through')
        flat = np.broadcast_to(np.array([12, 200, 99, 31], np.uint8), (8, 8, 4))
        self.assertClose(read_bc7(blocks.to_bc7('rgba8', flat.tobytes(), 8, 8), 8, 8), flat, 1, 1)

    def test_bc4_pair(self):
        image = picture(32, 32)
        red, green = (blocks.encode_bc4(blocks.to_blocks(image[:, :, i:i + 1])) for i in (0, 1))
        ours = read_bc5(blocks.bc4_pair(red, green).tobytes(), 32, 32)
        self.assertClose(ours, image[:, :, :2], 3, 12)
        half = read_bc5(blocks.bc4_pair(red, np.tile(blocks.solid_bc4(77), (64, 1))).tobytes(), 32, 32)
        self.assertTrue((half[:, :, 1] == 77).all())
        self.assertTrue(np.array_equal(half[:, :, 0], ours[:, :, 0]))

    def test_halve(self):
        image = np.zeros((2, 4, 4), np.uint8)
        image[0], image[:, :, 3] = 255, 200
        self.assertEqual(blocks.halve(image, False)[0, 0].tolist(), [128, 128, 128, 200])
        self.assertEqual(blocks.halve(image, True)[0, 0].tolist(), [188, 188, 188, 200], 'colour is averaged as light, alpha is not')
        self.assertEqual(blocks.halve(image[:1], False).shape, (1, 2, 4))


class Rows(unittest.TestCase):
    class Textures:
        """Answers every request; `gone` are the slots without a texture."""
        def __init__(self, gone=()):
            self.gone, self.asked = set(gone), []

        def _id(self, *what):
            if what not in self.asked:
                self.asked.append(what)
            return self.asked.index(what)

        def color(self, slot): return self._id('C', slot)
        def normal(self, slot): return self._id('N', slot)
        def height(self, slot): return self._id('H', slot)
        def masks(self, ao, mask): return self._id('H', ao, mask)
        def mask_pair(self, slot): return self._id('H', slot)
        def data(self, slot, srgb=False): return -1 if slot in self.gone else self._id('X', slot, srgb)
        def data_or_value(self, slot, default, srgb=False): return (-1, default) if slot in self.gone else (self.data(slot, srgb), None)
        def mean(self, index): return [.5, .5, .5, 0]
        def missing(self, slot): return slot in self.gone

    def row(self, shader, ints=None, floats=None, vectors=None, gone=(), alpha=None):
        return materials.build_row({'ShaderName': f'csgo_{shader}.vfx', 'IntParams': ints or {}, 'FloatParams': floats or {}, 'VectorParams': vectors or {}},
                                   alpha, self.Textures(gone))[0]

    def test_transforms(self):
        point = lambda m, u, v: (m[0] * u + m[1] * v + m[2], m[3] * u + m[4] * v + m[5])
        near = lambda a, b: self.assertTrue(np.allclose(a, b, atol=1e-6), (a, b))
        near(materials.primary_xform(0, (2, 3), (.5, .5), (.1, .2)), [2, 0, .1, 0, 3, .2])
        near(point(materials.primary_xform(90, (1, 1), (.5, .5), (0, 0)), .5, .5), (.5, .5))        # the centre stays
        near(point(materials.primary_xform(90, (1, 1), (.5, .5), (0, 0)), 1, .5), (.5, 1))
        near(point(materials.detail_xform(0, (4, 4), (0, 0)), .5, .5), (.5, .5))
        first, second = materials.primary_xform(30, (2, 1), (.5, .5), (0, .3)), materials.primary_xform(-70, (1, 5), (.2, .5), (1, 0))
        near(point(materials.compose(second, first), .3, .8), point(second, *point(first, .3, .8)))
        near(point(materials.scaled(first, (2, 3)), .3, .8), np.multiply(point(first, .3, .8), (2, 3)))

    def test_color_matrix(self):
        run = lambda m, color: np.asarray(m).reshape(3, 4) @ [*color, 1]
        mean, color = (.2, .3, .4), np.array([.5, .1, .3])
        self.assertTrue(np.allclose(run(materials.color_matrix(1, 1, 1, mean), color), color))
        self.assertTrue(np.allclose(run(materials.color_matrix(2, 1, 1, mean), color), (color - mean) * 2 + mean))
        self.assertTrue(np.allclose(run(materials.color_matrix(1, 1, 3, mean), color), color * 3))
        grey = run(materials.color_matrix(1, 0, 1, mean), color)
        self.assertTrue(np.allclose(grey, grey[0]))
        self.assertTrue(np.allclose(run(materials.color_matrix(1, 1, 1, mean, (.7, .7, .7)), color), color), 'a grey tint has no colour to give')
        # A full tint replaces the colour by the tint's own difference from grey.
        tint = np.array([1, 0, 0.])
        weights = np.array([.2125, .7154, .0721]) ** 2
        weights /= weights.sum()
        self.assertTrue(np.allclose(run(materials.color_matrix(1, 1, 1, mean, tint), color), tint - weights @ tint + weights @ color + weights @ tint - weights @ color))

    def test_environment(self):
        row = self.row('environment')
        self.assertEqual(row, {'shader': 'csgo_environment.vfx', 'family': 'E', 'layers': [{'color': 0, 'normal': 1, 'height': 2}]})
        row = self.row('environment_blend', {'F_ENABLE_LAYER_3': 1, 'F_BLEND_EFFECTS_2': 1, 'F_ALPHA_TEST': 1, 'g_nVertexColorMode2': 1},
                       {'g_flBlendSoftness2': .3, 'g_flBevelStrength2': 40, 'g_flTexCoordRotation1': 90}, {'g_vColorTint': [.5, .5, 1, 0]})
        self.assertEqual((len(row['layers']), len(row['blend']['upper']), row['alpha'], row['cutoff']), (3, 2, 'mask', .5))
        self.assertAlmostEqual(row['tint'][0], ((.5 + .055) / 1.055) ** 2.4, 5)
        self.assertEqual(row['blend']['upper'][0]['softness'], .3)
        self.assertEqual(row['blend']['upper'][0]['bevel']['strength'], 40)
        self.assertNotIn('border', row['blend']['upper'][1])
        self.assertTrue(np.allclose(row['layers'][0]['spin'], [math.cos(math.pi / 2), 1], atol=1e-6))
        self.assertTrue(materials.reads_paint(row))

    def test_generic(self):
        row = self.row('complex', {'F_TINT_MASK': 1, 'F_SECONDARY_UV': 1, 'g_bUseSecondaryUvForAmbientOcclusion': 1})
        self.assertEqual((row['generic']['kind'], row['generic']['vertexTint'], row['generic']['aoUv'], row['generic']['aoScale']), ('complex', 'masked', 2, 0))
        self.assertTrue(materials.reads_second_uv(row))
        self.assertFalse(materials.reads_second_uv(self.row('complex')))
        self.assertFalse(materials.reads_paint(self.row('complex')))
        row = self.row('vertexlitgeneric', {'F_NOTINT': 1}, vectors={'g_vColorTint': [.1, .1, .1]}, gone=['g_tMetalness'])
        self.assertEqual((row['generic']['vertexTint'], row.get('tint'), row['modelTint'], row['generic']['metal']), ('none', None, 0, 0))
        self.assertEqual(self.row('complex', {'F_METALNESS_TEXTURE': 1})['generic']['metalFromAlpha'], True)
        self.assertEqual(self.row('lightmappedgeneric', {'F_LAYERS': 1, 'F_FANCY_BLENDING': 1})['generic']['blend']['fancy'], 1)
        self.assertTrue(self.row('foliage', {'F_ALPHA_TEST': 1})['flatLightmap'])

    def test_textures_that_do_not_repeat(self):
        self.assertNotIn('address', self.row('foliage', {'g_nTextureAddressModeU': 0, 'g_nTextureAddressModeV': 0}))
        self.assertEqual(self.row('foliage', {'g_nTextureAddressModeU': 4})['address'], [4, 0])

    def test_cutoff_the_shader_starts_with(self):
        self.assertEqual([self.row(shader, {'F_ALPHA_TEST': 1})['cutoff'] for shader in ('complex', 'lightmappedgeneric')], [.5, .01])

    def test_what_stays_on_the_old_path(self):
        skip = lambda *args, **more: self.row(*args, **more).get('skip')
        self.assertEqual(skip('glass'), 'glass')
        self.assertEqual(skip('static_overlay'), 'overlay')
        self.assertEqual(skip('complex', {'F_TRANSLUCENT': 1}), 'blended')
        self.assertEqual(skip('complex', alpha='BLEND'), 'blended')
        self.assertEqual(skip('complex', {'F_TEXTURE_ANIMATION': 1}), 'animated')
        self.assertEqual(skip('complex', {'F_SOMETHING_NEW': 1}), 'unknown combo')
        self.assertEqual(skip('brand_new'), 'unknown shader')
        self.assertEqual(skip('environment', gone=['g_tNormal1']), 'missing texture')
        self.assertIsNone(skip('complex', {'F_WETNESS': 1, 'F_SOMETHING_NEW': 0}))


class Vertices(unittest.TestCase):
    def test_hash(self):
        random = np.random.default_rng(5)
        buffers = [random.integers(0, 256, size, np.uint8).tobytes() for size in (12, 0, 240, 36, 36, 1)]
        expected = []
        for data in buffers:
            value = 0x811C9DC5
            for byte in data:
                value = (value ^ byte) * 0x01000193 & 0xFFFFFFFF
            expected.append(value)
        self.assertEqual(tool.fnv1a(buffers), expected)
        self.assertEqual(tool.fnv1a([]), [])

    def test_paint_must_be_bytes(self):
        self.assertEqual(tool.unorm8(np.array([[0, 1, 127 / 255, .2]], np.float32), 'paint').tolist(), [[0, 255, 127, 51]])
        with self.assertRaisesRegex(tool.Stop, 'n/255'):
            tool.unorm8(np.array([.5 / 255]), 'paint')
        with self.assertRaisesRegex(tool.Stop, 'n/255'):
            tool.unorm8(np.array([2.]), 'paint')


if __name__ == '__main__':
    unittest.main()
