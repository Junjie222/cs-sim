"""Builds the source-textures layer of an installed CS2 map: the game's own compressed textures, one row per material and the vertex
data that scene.glb no longer has. The scene, the manifest and every other file of the pack stay as they are.

usage: python pack-source-textures.py <game dir> <pack dir> [--export <world.glb>] [--also <game dir>] [--2048] [--out <dir>] [--report <json>]
       python pack-source-textures.py <game dir> --all <maps dir> [...]      every installed CS2 map the game dir has

<game dir>   the `game` folder with csgo/maps/<code>.vpk and csgo/pak01_dir.vpk
<pack dir>   an installed map: map-manifest.json and scene.glb
--export     the Source2Viewer export the scene was packed from (default <exports>/<code>-export/maps/<code>/world.glb, with --exports
             build/counter-strike-export). The packer drops the vertex paint and the second UV set; they are read back from here.
--also       another game folder to look in for textures the first one lists but does not hold. A compiled texture's name ends in a hash of
             its content, so the same name is the same picture
--2048       also store the 2048 px level (and 1024 px for the small data maps) in textures-2048.bin
--out        write the layer there instead of into the pack (nothing is installed)
--report     counts, sizes, times and every material that is not covered, as JSON

Written to <pack>/source-textures, first under a staging name and renamed when complete:
  materials.json      materials by glTF index, textures, and size and SHA-256 of the other files (schema strafe-cs-source-textures-1)
  textures-512.bin    every mip of 512 px and smaller
  textures-1024.bin   the 1024 px level
  vertices.bin        vertex paint, foliage parameters and second UV set
The layer names the SHA-256 of scene.glb, so a repacked scene drops it. Run the tool again then; it only replaces its own folder.

It stops before the disk gets tight: --reserve-gib (5) stays free and all source-textures folders together stay under --max-total-gib (8).
Needs numpy, lz4, pillow and texture2ddecoder.
"""
import argparse
import collections
import hashlib
import json
import os
import shutil
import struct
import sys
import time
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
import gpu_blocks  # noqa: E402
from source2 import Texture, Vpk, external_references  # noqa: E402
from source_materials import build_row, reads_paint, reads_second_uv  # noqa: E402

SCHEMA = 'strafe-cs-source-textures-1'
TOOL = 1
FOLDER = 'source-textures'
GIB = 1024 ** 3
VERTEX_MAGIC, VERTEX_VERSION = 0x31585653, 1
CONVERTIBLE = {'bc1', 'bc3', 'bc4', 'bc5', 'bc7', 'rgba8', 'bgra8', 'r8', 'rg8'}
MATERIALS_LIMIT, VERTICES_LIMIT = 8 << 20, 64 << 20       # what the app accepts (src/located-pack.cjs)
TIER_LIMITS = {'512': 512 << 20, '1024': 1 << 30, '2048': 3 << 30}


class Stop(Exception):
    """A reason to give up on a map without leaving anything behind."""


def file_sha256(path):
    with open(path, 'rb') as file:
        return hashlib.file_digest(file, 'sha256').hexdigest()


def directory_sha256(path):
    """Hash of a VPK's header and file table. The table holds a checksum of every file, so it names the build of the map."""
    with open(path, 'rb') as file:
        head = file.read(12)
        _, version, size = struct.unpack('<III', head)
        return hashlib.sha256(head + file.read((16 if version == 2 else 0) + size)).hexdigest()


class Budget:
    """Watches the disk while the layer is written."""

    def __init__(self, folder, others, max_total, reserve):
        self.folder, self.others, self.max_total, self.reserve = folder, others, max_total, reserve
        self.written = self.checked = 0
        self.check()

    def check(self):
        free = shutil.disk_usage(self.folder).free
        if free < self.reserve:
            raise Stop(f'only {free / GIB:.1f} GiB free on the disk, {self.reserve / GIB:.1f} must stay free')
        if self.others + self.written > self.max_total:
            raise Stop(f'all source-textures folders together would pass {self.max_total / GIB:.1f} GiB')
        self.checked = self.written

    def add(self, size):
        self.written += size
        if self.written - self.checked > 64 << 20:
            self.check()


class LayerFile:
    """One binary file of the layer: 16-byte aligned pieces, hashed while they are written."""

    def __init__(self, path, budget):
        self.path, self.budget, self.size, self.digest = path, budget, 0, hashlib.sha256()
        self.file = open(path, 'wb')

    def write(self, data):
        padding = -self.size % 16
        offset = self.size + padding
        for piece in ((b'\0' * padding, data) if padding else (data,)):
            self.file.write(piece)
            self.digest.update(piece)
            self.size += len(piece)
            self.budget.add(len(piece))
        return offset

    def close(self):
        self.file.close()
        return {'file': self.path.name, 'bytes': self.size, 'sha256': self.digest.hexdigest()}


# --- textures ---------------------------------------------------------------------------------------------------------------------------

def usable(texture):
    return texture.encoding in CONVERTIBLE and texture.depth <= 1 and not texture.flags & 0x10


def flat_value(texture):
    """RGBA of a texture that is only one colour (a 4x4 stand-in the compiler writes for a plain value), else None."""
    if (texture.actual_width, texture.actual_height) != (1, 1) and max(texture.width, texture.height) > 4:
        return None
    width, height, data = texture.levels()[0]
    image = gpu_blocks.decode(texture.encoding, data, width, height)
    value = image[0, 0] if (texture.actual_width, texture.actual_height) == (1, 1) else np.round(image.reshape(-1, 4).mean(0))
    return [int(v) for v in value]


def chain(texture, limit, encode, srgb=False):
    """[(width, height, blocks)] from `limit` px down to 4 px on the short side, each through encode(encoding, data, width, height).

    Some sources stop early (occlusion maps with three mips) and none may be under the limit; those levels are averaged from the last one."""
    levels = texture.levels(limit)
    if levels:
        first = levels[0]
        levels = [level for level in levels if min(level[0], level[1]) >= 4] or [first]
        done = [(width, height, encode(texture.encoding, data, width, height)) for width, height, data in levels]
        width, height, data = levels[-1]
    else:
        done, (width, height, data) = [], texture.levels()[-1]
    if min(width, height) > 4 or not done:
        image = gpu_blocks.decode(texture.encoding, data, width, height)
        while min(width, height) > 4 or not done:
            image = gpu_blocks.halve(image, srgb)
            height, width = image.shape[:2]
            if max(width, height) <= limit:
                done.append((width, height, encode('rgba8', np.ascontiguousarray(image).tobytes(), width, height)))
    return done


def red_blocks(encoding, data, width, height):
    """The red channel as BC4 blocks; BC4 is taken over as it is."""
    if encoding == 'bc4':
        return bytes(data)
    return gpu_blocks.encode_bc4(gpu_blocks.to_blocks(gpu_blocks.decode(encoding, data, width, height)[:, :, :1])).tobytes()


class TextureStore:
    """Stores the textures the rows ask for, each once, and hands out their ids. begin() points it at one material."""

    def __init__(self, sources, files, large, own=None):
        self.sources, self.files = sources, files
        self.own, self.borrowed = sources[:own], set()      # the sources after these belong to another build of the game
        self.limits = {'C': 2048, 'N': 2048, 'H': 2048, 'X': 1024} if large else {'C': 1024, 'N': 1024, 'H': 1024, 'X': 512}
        self.entries, self.ids, self.means, self.headers = [], {}, {}, {}
        self.slots, self.lost = {}, []
        self.counts = collections.Counter()

    def begin(self, vmat):
        """Reads the compiled material's references: TextureParams only has file names, the references have the folders."""
        name = vmat['Name'].lower() + '_c'
        source = next((s for s in self.sources if s.available(name)), None)
        paths = {}
        if source:
            for reference in external_references(source.read(name)):
                paths[reference.rsplit('/', 1)[-1]] = reference
        self.slots, self.lost = {}, []
        for slot, value in (vmat.get('TextureParams') or {}).items():
            value = value.lower()
            self.slots[slot] = paths.get(value.rsplit('/', 1)[-1]) or (value if '/' in value else None)
        return source is not None

    def open(self, path):
        """The parsed texture, or None when no source has it or its format has no use here."""
        source = next((s for s in self.sources if s.available(path + '_c')), None) if path else None
        if source is None:
            return None
        if source not in self.own:
            self.borrowed.add(path)
        texture = Texture(source.read(path + '_c'))
        return texture if usable(texture) else None

    def missing(self, slot):
        path = self.slots.get(slot)
        if path not in self.headers:
            self.headers[path] = self.open(path) is not None
        return not self.headers[path]

    def _add(self, key, entry, mean):
        self.ids[key] = len(self.entries)
        self.means[self.ids[key]] = mean
        self.entries.append(entry)
        return self.ids[key]

    def constant(self, use, value, name=None, srgb=False, mean=None):
        key = ('flat', use, tuple(value), srgb, None if mean is None else tuple(mean))
        if key in self.ids:
            return self.ids[key]
        entry = {'name': name or 'default', 'use': use, 'constant': [int(v) for v in value]}
        if srgb and use == 'X':
            entry['decode'] = 'srgb'
        if mean is None:
            color = gpu_blocks.to_linear(np.array(value[:3]) / 255) if use == 'C' or srgb else np.array(value[:3]) / 255
            mean = [*(float(v) for v in color), value[3] / 255]
        return self._add(key, entry, mean)

    def _store(self, key, name, use, form, size, mean, levels, srgb=False):
        mips = []
        for width, height, blocks in levels:
            # Named by the setting that opens the file: a data map above 512 px is only for the largest one.
            edge = max(width, height)
            tier = '512' if edge <= 512 else '1024' if edge <= 1024 and use != 'X' else '2048'
            mips.append([tier, self.files[tier].write(blocks), len(blocks), width, height])
        entry = {'name': name, 'use': use, 'format': form, 'srgb': use == 'C', 'width': size[0], 'height': size[1],
                 'mean': [round(float(v), 6) for v in mean], 'mips': mips}
        if srgb and use == 'X':
            entry['decode'] = 'srgb'
        return self._add(key, entry, mean)

    def _bc7(self, slot, use, default, srgb=False):
        path = self.slots.get(slot)
        key = (path, use, srgb)
        if path and key in self.ids:
            return self.ids[key]
        texture = self.open(path)
        if texture is None:
            self.lost.append(slot)
            self.counts['default for a missing map'] += 1
            return self.constant(use, default, srgb=srgb)
        name = path.removesuffix('.vtex')
        value = flat_value(texture)
        if value is not None:
            return self.constant(use, value, name, srgb, texture.reflectivity)
        self.counts[f'{use} from {texture.encoding}'] += 1
        # The occlusion and opacity in a colour's alpha are averaged as they are, only the colour in linear light.
        levels = chain(texture, self.limits[use], gpu_blocks.to_bc7, srgb or use == 'C')
        return self._store(key, name, use, 'bc7', (texture.width, texture.height), texture.reflectivity, levels, srgb)

    def mean(self, index):
        return self.means[index]

    def color(self, slot):
        return self._bc7(slot, 'C', [255, 255, 255, 255])

    def normal(self, slot):
        return self._bc7(slot, 'N', [128, 128, 128, 255])

    def height(self, slot):
        """Height, tint mask, occlusion and metalness of the environment shaders. Without a map: half way up, tinted, open, no metal."""
        return self._bc7(slot, 'H', [128, 255, 255, 0])

    def data(self, slot, srgb=False):
        if self.missing(slot):
            self.lost.append(slot)
            self.counts['left out: missing map'] += 1
            return -1
        return self._bc7(slot, 'X', [0, 0, 0, 0], srgb)

    def data_or_value(self, slot, default, srgb=False):
        """(id, None), or (-1, bytes) for a flat texture or one that is not there: a shader does not need to sample those."""
        if self.missing(slot):
            return -1, default
        index = self._bc7(slot, 'X', default, srgb)
        value = self.entries[index].get('constant')
        return (index, None) if value is None else (-1, value)

    def mask_pair(self, slot):
        """A texture that already has two masks (the two-way blend's tint masks)."""
        path = self.slots.get(slot)
        key = (path, 'H', 'pair')
        if path and key in self.ids:
            return self.ids[key]
        texture = self.open(path)
        if texture is None:
            self.lost.append(slot)
            return self.constant('H', [255, 255, 0, 255])
        name, value = path.removesuffix('.vtex'), flat_value(texture)
        if value is not None:
            return self.constant('H', [value[0], value[1], 0, 255], name)

        def encode(encoding, data, width, height):
            if encoding == 'bc5':
                return bytes(data)
            texels = gpu_blocks.to_blocks(gpu_blocks.decode(encoding, data, width, height))
            return gpu_blocks.bc4_pair(gpu_blocks.encode_bc4(texels[:, :, 0]), gpu_blocks.encode_bc4(texels[:, :, 1])).tobytes()
        self.counts[f'H from {texture.encoding}'] += 1
        return self._store(key, name, 'H', 'bc5', (texture.width, texture.height), (*texture.reflectivity[:2], 0, 1), chain(texture, self.limits['H'], encode))

    def masks(self, ao_slot, mask_slot):
        """Occlusion in red and tint mask in green. A side without a map is 1 everywhere."""
        parts = []
        for slot in (ao_slot, mask_slot):
            path = self.slots.get(slot) if slot else None
            if slot and self.missing(slot):
                if slot in self.slots:
                    self.lost.append(slot)
                    self.counts['default for a missing map'] += 1
                path = None
            parts.append(path)
        key = (*parts, 'H', 'masks')
        if key in self.ids:
            return self.ids[key]
        textures = [self.open(path) if path else None for path in parts]
        flats = [[255] * 4 if texture is None else flat_value(texture) for texture in textures]
        name = '+'.join(path.removesuffix('.vtex') for path in parts if path) or 'default'
        if all(flats):
            return self.constant('H', [flats[0][0], flats[1][0], 0, 255], name)
        chains = [None if flat else chain(texture, self.limits['H'], red_blocks) for texture, flat in zip(textures, flats)]
        for texture, flat in zip(textures, flats):
            if not flat:
                self.counts[f'H from {texture.encoding}'] += 1
        # The pair has the sizes of the larger map. The smaller one is stretched for the levels it does not have, which is what the
        # GPU does with it anyway; cutting the larger one down would blur masks that are up to eight times finer than the occlusion.
        largest = max((side for side in range(2) if chains[side]), key=lambda side: chains[side][0][0] * chains[side][0][1])
        other, sizes = 1 - largest, [level[:2] for level in chains[largest]]
        if chains[other] and [level[:2] for level in chains[other]] != sizes:
            self.counts['mask or occlusion stretched to match the other'] += 1
            have = {level[:2]: level for level in chains[other]}
            chains[other] = [have.get(size) or self._stretched(textures[other], size) for size in sizes]
        levels = []
        for at, (width, height) in enumerate(sizes):
            solid = (gpu_blocks.block_count(width, height), 1)
            sides = [np.frombuffer(levels_[at][2], np.uint8) if levels_ else np.tile(gpu_blocks.solid_bc4(flat[0]), solid)
                     for levels_, flat in zip(chains, flats)]
            levels.append((width, height, gpu_blocks.bc4_pair(*sides).tobytes()))
        mean = [flat[0] / 255 if flat else texture.reflectivity[0] for texture, flat in zip(textures, flats)]
        return self._store(key, name, 'H', 'bc5', (textures[largest].width, textures[largest].height), (*mean, 0, 1), levels)

    @staticmethod
    def _stretched(texture, size):
        """The red channel of a texture redrawn at another size, as a BC4 level."""
        from PIL import Image
        width, height, data = (texture.levels(max(size)) or texture.levels()[-1:])[0]
        image = Image.fromarray(np.ascontiguousarray(gpu_blocks.decode(texture.encoding, data, width, height)[:, :, 0]))
        values = np.asarray(image.resize(size, Image.BILINEAR))
        return (*size, gpu_blocks.encode_bc4(gpu_blocks.to_blocks(values[:, :, None])).tobytes())


# --- vertices ---------------------------------------------------------------------------------------------------------------------------

COMPONENTS = {5120: np.int8, 5121: np.uint8, 5122: np.int16, 5123: np.uint16, 5125: np.uint32, 5126: np.float32}
WIDTHS = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4}


class Glb:
    """Read-only view of a .glb; accessors come out as (count, width) arrays."""

    def __init__(self, path):
        self.data = np.memmap(path, np.uint8, 'r')
        magic, _, _, size, kind = struct.unpack('<4s4I', bytes(self.data[:20]))
        if magic != b'glTF' or kind != 0x4E4F534A:
            raise Stop(f'{path} is not a .glb')
        self.doc = json.loads(bytes(self.data[20:20 + size]))
        self.start = 20 + size + 8

    def read(self, index):
        accessor = self.doc['accessors'][index]
        view = self.doc['bufferViews'][accessor['bufferView']]
        kind, width = np.dtype(COMPONENTS[accessor['componentType']]), WIDTHS[accessor['type']]
        size = kind.itemsize * width
        stride = view.get('byteStride') or size
        start = self.start + view.get('byteOffset', 0) + accessor.get('byteOffset', 0)
        raw = self.data[start:start + stride * (accessor['count'] - 1) + size]
        rows = np.lib.stride_tricks.as_strided(np.frombuffer(raw, np.uint8), (accessor['count'], size), (stride, 1))
        return np.ascontiguousarray(rows).view(kind).reshape(accessor['count'], width)


def fnv1a(buffers):
    """32-bit FNV-1a of each buffer. The hash goes byte by byte, so all buffers advance together, longest first."""
    order = sorted(range(len(buffers)), key=lambda i: -len(buffers[i]))
    result = np.zeros(len(buffers), np.uint32)
    group = 0
    while group < len(order):       # groups of at most 32 MiB, so that a large map does not need all positions at once
        members, size = [], 0
        while group < len(order) and (not members or size + len(buffers[order[group]]) <= 32 << 20):
            members.append(order[group])
            size += len(buffers[order[group]])
            group += 1
        lengths = np.array([len(buffers[i]) for i in members])
        joined = np.frombuffer(b''.join(bytes(buffers[i]) for i in members), np.uint8).astype(np.uint32)
        starts = np.concatenate([[0], np.cumsum(lengths)[:-1]])
        state = np.full(len(members), 0x811C9DC5, np.uint32)
        active = len(members)
        for at in range(int(lengths.max(initial=0))):
            while active and lengths[active - 1] <= at:
                active -= 1
            head = state[:active]
            head ^= joined[starts[:active] + at]
            head *= np.uint32(0x01000193)
        result[members] = state
    return [int(value) for value in result]


def unorm8(values, name):
    """Float or byte values as 0-255. Paint is stored as n/255 by the exporter; anything else would be lost here, so it is an error."""
    if values.dtype == np.uint8:
        return values
    scaled = values.astype(np.float64) * 255
    rounded = np.round(scaled)
    if values.size and (np.abs(scaled - rounded).max() > 0.02 or rounded.min() < 0 or rounded.max() > 255):
        raise Stop(f'{name} holds values that are not n/255')
    return rounded.astype(np.uint8)


def build_vertices(raw, packed, rows, path, budget):
    """Writes vertices.bin for the primitives whose material reads paint, foliage parameters or the second UV set."""
    names = [[material.get('name') for material in glb.doc.get('materials', [])] for glb in (raw, packed)]
    if names[0] != names[1]:
        raise Stop('the export has other materials than scene.glb; give the export the scene was packed from')
    if len(raw.doc['meshes']) != len(packed.doc['meshes']):
        raise Stop('the export has other meshes than scene.glb')
    records, blobs, offsets, size = [], [], {}, 0
    counts, positions = collections.Counter(), []

    def keep(array):
        nonlocal size
        data = np.ascontiguousarray(array).tobytes()
        key = hashlib.blake2b(data, digest_size=16).digest()
        if key not in offsets:
            offsets[key] = size
            blobs.append(data)
            size += len(data) + -len(data) % 4
        return offsets[key]

    for mesh, (source, target) in enumerate(zip(raw.doc['meshes'], packed.doc['meshes'])):
        if len(source['primitives']) != len(target['primitives']):
            raise Stop(f'mesh {mesh} has another number of primitives in the export')
        for index, (primitive, packed_primitive) in enumerate(zip(source['primitives'], target['primitives'])):
            row = rows[primitive['material']] if 'material' in primitive else None
            if primitive.get('material') != packed_primitive.get('material'):
                raise Stop(f'mesh {mesh} primitive {index} has another material in the export')
            if not row or row.get('skip'):
                continue
            attributes = primitive['attributes']
            wants_paint = reads_paint(row) and '_TEXCOORD_4' in attributes
            wants_params = bool((row.get('generic') or {}).get('foliage')) and '_COLOR_0' in attributes
            wants_uv2 = mistaken = False
            if reads_second_uv(row):
                # A material with a second mapping has it in TEXCOORD_1; a lightmap's set comes after it. The map packer takes
                # the last set for the lightmap's when it lies in 0..1, so without a third set it kept this one as such: marked,
                # for the app must not look up baked light with it.
                wants_uv2 = 'TEXCOORD_1' in attributes
                mistaken = wants_uv2 and 'TEXCOORD_2' not in attributes and 'TEXCOORD_1' in packed_primitive['attributes']
                if mistaken:
                    counts['second UV sets the packed scene keeps as a lightmap set'] += 1
                counts['primitives with the second UV set' if wants_uv2 else 'primitives that ask for a second UV set the export does not have'] += 1
            if not (wants_paint or wants_params or wants_uv2):
                continue
            position = raw.read(attributes['POSITION'])
            used = slice(None)
            packed_count = packed.doc['accessors'][packed_primitive['attributes']['POSITION']]['count']
            if packed_count != len(position):
                used = np.unique(raw.read(primitive['indices']))
            position = position[used]
            if not np.array_equal(position, packed.read(packed_primitive['attributes']['POSITION'])):
                raise Stop(f'mesh {mesh} primitive {index}: vertices differ from scene.glb')
            paint = params = uv2 = None
            if wants_paint:
                paint = unorm8(raw.read(attributes['_TEXCOORD_4'])[used], 'vertex paint')
                if (paint == (0, 0, 0, 255)).all():     # what an unpainted mesh reads anyway
                    counts['primitives without any paint'] += 1
                    paint = None
            if wants_params:
                params = unorm8(raw.read(attributes['_COLOR_0'])[used], 'foliage parameters')
            if wants_uv2:
                uv2 = raw.read(attributes['TEXCOORD_1'])[used].astype(np.float32)
            if paint is None and params is None and uv2 is None:
                continue
            record = [mesh, index, len(position)]
            for name, array in (('paint', paint), ('params', params), ('uv2', uv2)):
                record.append(None if array is None else keep(array))
                if array is not None:
                    counts[f'vertices with {name}'] += len(array)
            records.append([*record, int(mistaken)])
            positions.append(position.tobytes())
    base = 16 + 32 * len(records)
    file = LayerFile(path, budget)
    head = [struct.pack('<4I', VERTEX_MAGIC, VERTEX_VERSION, len(records), 0)]
    for (mesh, index, count, *found, flags), digest in zip(records, fnv1a(positions)):
        head.append(struct.pack('<8I', mesh, index, count, digest, *(0 if offset is None else base + offset for offset in found), flags))
    body = b''.join(head) + b''.join(blob + b'\0' * (-len(blob) % 4) for blob in blobs)
    file.write(body)
    if file.size > VERTICES_LIMIT:
        raise Stop(f'vertices.bin has {file.size >> 20} MiB, the app reads at most {VERTICES_LIMIT >> 20}')
    return file.close(), {'records': len(records), **counts}


# --- one map ----------------------------------------------------------------------------------------------------------------------------

def layer_bytes(folder):
    return sum(entry.stat().st_size for entry in folder.iterdir() if entry.is_file()) if folder.is_dir() else 0


def owned(folder):
    """Whether a source-textures folder came from this tool."""
    try:
        return json.loads((folder / 'materials.json').read_text(encoding='utf-8')).get('schema', '').startswith('strafe-cs-source-textures-')
    except (OSError, ValueError):
        return False


def remove_leftovers(target):
    """Deletes what a killed run left next to the folder. A staging folder that changed within the hour may be another run's, and
    the replaced folder is the only copy until the new one is in place."""
    for folder in target.parent.glob(f'{target.name}.*'):
        kind, _, process = folder.name[len(target.name) + 1:].partition('-')
        if process.isdigit() and folder.is_dir() and (kind == 'staging' and time.time() - folder.stat().st_mtime > 3600 or kind == 'old' and target.exists()):
            shutil.rmtree(folder, ignore_errors=True)


def move(source, target):
    """Renames a folder. A virus scanner can hold a file that was just written for a moment, so it is worth a few tries."""
    for attempt in range(20):
        try:
            return source.rename(target)
        except PermissionError:
            if attempt == 19:
                raise
            time.sleep(.5)


def pack_map(game, also, pack, export, out, large, max_total, reserve):
    started = time.perf_counter()
    manifest = json.loads((pack / 'map-manifest.json').read_text(encoding='utf-8-sig'))
    code = manifest['codename']
    scene = file_sha256(pack / 'scene.glb')
    if manifest.get('scene', {}).get('sha256', scene).lower() != scene:
        raise Stop('scene.glb does not match map-manifest.json')
    archive = game / 'maps' / f'{code}.vpk'
    if not archive.is_file():
        raise Stop(f'{archive} is missing')
    paks = [game / 'pak01_dir.vpk', game.parent / 'core' / 'pak01_dir.vpk', *(folder / 'pak01_dir.vpk' for folder in also)]
    sources = [Vpk(archive), *(Vpk(path) for path in paks if path.is_file())]

    target = pack / FOLDER if out is None else out
    if target.exists() and not owned(target):
        raise Stop(f'{target} exists and is not from this tool')
    remove_leftovers(target)
    staging = target.with_name(f'{target.name}.staging-{os.getpid()}')
    others = sum(layer_bytes(folder) for folder in pack.parent.glob(f'*/{FOLDER}') if folder != target) if out is None else 0
    staging.mkdir(parents=True)
    files = {}
    try:
        budget = Budget(staging, others, max_total, reserve)
        files = {tier: LayerFile(staging / f'textures-{tier}.bin', budget) for tier in (('512', '1024', '2048') if large else ('512', '1024'))}
        store = TextureStore(sources, files, large, len(sources) - sum((folder / 'pak01_dir.vpk').is_file() for folder in also))
        packed = Glb(pack / 'scene.glb')
        rows, skips, unmatched, lost, notes = [], collections.Counter(), [], {}, {}
        shaders = collections.Counter()
        for index, material in enumerate(packed.doc.get('materials', [])):
            vmat = (material.get('extras') or {}).get('vmat')
            if not vmat:
                rows.append(None)
                unmatched.append(f"{index} {material.get('name')}: no vmat data")
                continue
            if not store.begin(vmat):
                rows.append({'shader': vmat.get('ShaderName', ''), 'skip': 'missing texture'})
                unmatched.append(f"{index} {vmat['Name']}: not in the game files")
                skips['missing texture'] += 1
                continue
            row, detail = build_row(vmat, material.get('alphaMode'), store)
            rows.append(row)
            shaders[f"{vmat.get('ShaderName')}{' (old path)' if row.get('skip') else ''}"] += 1
            if row.get('skip'):
                skips[row['skip']] += 1
                if detail:
                    notes.setdefault(f"{row['skip']}: {detail}", []).append(index)
            if store.lost:
                lost[f"{index} {vmat['Name']}"] = sorted(set(store.lost))
        described = {tier: file.close() for tier, file in files.items()}
        for tier, file in described.items():
            if file['bytes'] > TIER_LIMITS[tier]:
                raise Stop(f"{file['file']} has {file['bytes'] >> 20} MiB, the app reads at most {TIER_LIMITS[tier] >> 20}")
        textured = time.perf_counter()
        described['vertices'], vertex_report = build_vertices(Glb(export), packed, rows, staging / 'vertices.bin', budget)
        described.setdefault('2048', None)
        text = json.dumps({'schema': SCHEMA, 'map': code, 'scene': scene, 'source': {'vpk': directory_sha256(archive), 'tool': TOOL},
                           'files': described, 'textures': store.entries, 'materials': rows}, separators=(',', ':'), allow_nan=False)
        if len(text) > MATERIALS_LIMIT:
            raise Stop(f'materials.json has {len(text) >> 20} MiB, the app reads at most {MATERIALS_LIMIT >> 20}')
        (staging / 'materials.json').write_text(text, encoding='utf-8', newline='\n')
        budget.add(len(text))
        budget.check()

        old = target.with_name(f'{target.name}.old-{os.getpid()}')
        if target.exists():
            move(target, old)
        try:
            move(staging, target)
        except OSError:
            if old.exists():
                move(old, target)
            raise
        if old.exists():
            shutil.rmtree(old)
    except BaseException:
        for file in files.values():
            file.file.close()
        shutil.rmtree(staging, ignore_errors=True)
        raise
    finally:
        for source in sources:
            source.close()
    finished = time.perf_counter()
    return {
        'map': code, 'folder': str(target), 'materials': len(rows), 'rows': sum(1 for row in rows if row and not row.get('skip')),
        'skipped': dict(skips.most_common()), 'skipDetails': {key: value[:20] for key, value in notes.items()}, 'unmatched': unmatched,
        'missingMaps': lost, 'borrowed': sorted(store.borrowed), 'shaders': dict(shaders.most_common()), 'textures': len(store.entries),
        'flatTextures': sum('constant' in entry for entry in store.entries), 'sources': dict(store.counts.most_common()), 'vertices': vertex_report,
        'bytes': {name: file['bytes'] for name, file in described.items() if file} | {'materials': len(text)},
        'seconds': {'textures': round(textured - started, 1), 'total': round(finished - started, 1)},
    }


def show(report):
    mib = {name: f'{size / 2 ** 20:.1f}' for name, size in report['bytes'].items()}
    print(f"{report['map']}: {report['rows']} of {report['materials']} materials have a row, {report['textures']} textures "
          f"({report['flatTextures']} flat), {report['seconds']['total']} s")
    print(f"  MiB {mib}, together {sum(report['bytes'].values()) / 2 ** 20:.1f}")
    print(f"  on the old path: {report['skipped']}")
    for key, value in report['skipDetails'].items():
        print(f'    {key}: materials {value}')
    print(f"  not matched: {len(report['unmatched'])}")
    for line in report['unmatched']:
        print(f'    {line}')
    if report['missingMaps']:
        print(f"  maps the game files do not have: {len(report['missingMaps'])} materials")
        for name, slots in list(report['missingMaps'].items())[:12]:
            print(f"    {name}: {' '.join(slots)}")
    if report['borrowed']:
        print(f"  from the other game folder: {' '.join(report['borrowed'])}")
    print(f"  sources: {report['sources']}")
    print(f"  vertices: {report['vertices']}", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__.split('\n\n')[0])
    parser.add_argument('game', type=Path)
    parser.add_argument('pack', type=Path, nargs='?')
    parser.add_argument('--all', type=Path, metavar='MAPS', help='every installed map in this folder that the game dir has')
    parser.add_argument('--export', type=Path)
    parser.add_argument('--exports', type=Path, default=Path(__file__).resolve().parents[2] / 'build' / 'counter-strike-export')
    parser.add_argument('--also', type=Path, action='append', default=[])
    parser.add_argument('--2048', dest='large', action='store_true')
    parser.add_argument('--out', type=Path)
    parser.add_argument('--report', type=Path)
    parser.add_argument('--max-total-gib', type=float, default=8)
    parser.add_argument('--reserve-gib', type=float, default=5)
    args = parser.parse_args()
    game, *also = [folder / 'csgo' if (folder / 'csgo').is_dir() else folder for folder in [args.game, *args.also]]
    if args.all:
        packs = sorted(path.parent for path in args.all.glob('*/map-manifest.json') if (game / 'maps' / f'{path.parent.name}.vpk').is_file())
    elif args.pack:
        packs = [args.pack]
    else:
        parser.error('give a pack folder or --all')
    if len(packs) > 1 and (args.export or args.out):
        parser.error('--export and --out are for one map')
    reports, failed = [], []
    for pack in packs:
        export = args.export or args.exports / f'{pack.name}-export' / 'maps' / pack.name / 'world.glb'
        try:
            if not export.is_file():
                raise Stop(f'the export {export} is missing')
            reports.append(pack_map(game, also, pack, export, args.out, args.large, args.max_total_gib * GIB, args.reserve_gib * GIB))
            show(reports[-1])
        except Stop as error:
            failed.append(pack.name)
            print(f'{pack.name}: stopped, nothing was changed. {error}', flush=True)
        except Exception as error:      # a file in use, a damaged export: the other maps still get theirs
            failed.append(pack.name)
            print(f'{pack.name}: failed. {type(error).__name__}: {error}', flush=True)
    if args.report:
        args.report.write_text(json.dumps(reports, indent=1), encoding='utf-8')
    if reports and len(packs) > 1:
        print(f"{len(reports)} maps, {sum(sum(report['bytes'].values()) for report in reports) / GIB:.2f} GiB")
    sys.exit(1 if failed else 0)


if __name__ == '__main__':
    main()
