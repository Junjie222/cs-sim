"""Shared by the scripts of this folder: a GLB that a weapon, a hand rig and game animations are joined into.

Rig reads a GLB as Source 2 Viewer or pack-held-models.mjs wrote it. Its pictures are made smaller (1024 pixels at most) and
packed into the file. merge() adds another rig, insert_clips() turns decompiled viewmodel or world clips (DMX) into glTF
animations and finish() writes the file. The same inputs, with the same Pillow, give the same bytes. take_arms() is the way back:
it gets the bare arms out of a finished first-person model.

The DMX files are read with the SourceIO addon for Blender, used as a plain Python package: use_addon() takes the folder that
holds SourceIO/.
"""
import copy
import io
import json
import struct
import sys
from pathlib import Path

import numpy as np
from PIL import Image

INCH = .0254
HALF_TURN = [0, 1, 0, 0]  # the exports look along +Z, the app's models along -Z
MAX_BYTES = 64 * 1024**2  # the app reads no larger first-person or player model
TEXTURE_SIZE = 1024


def mul(a, b):
    return np.append(a[3]*b[:3] + b[3]*a[:3] + np.cross(a[:3], b[:3]), a[3]*b[3] - np.dot(a[:3], b[:3]))


def inv(q):
    return q * [-1, -1, -1, 1]


def rotated(q, v):
    return mul(mul(q, np.append(v, 0)), inv(q))[:3]


class Rig:
    def __init__(self, path):
        path = Path(path)
        raw = path.read_bytes()
        size = struct.unpack_from('<I', raw, 12)[0]
        self.doc = json.loads(raw[20:20+size])
        self.data = bytearray(raw[28+size:])
        self.roots = self.doc['scenes'][self.doc.get('scene', 0)]['nodes']
        self.doc.setdefault('animations', [])
        self.pack_images(path)

    def pack_images(self, path):
        images = self.doc.get('images', [])
        transparent = set()
        for material in self.doc.get('materials', []):
            if material.get('alphaMode') in ('MASK', 'BLEND'):
                diffuse = material.get('pbrMetallicRoughness', {}).get('baseColorTexture')
                if diffuse:
                    transparent.add(self.doc['textures'][diffuse['index']]['source'])
        embedded = {image['bufferView']: i for i, image in enumerate(images) if 'bufferView' in image}
        data, self.data = self.data, bytearray()
        for index, view in enumerate(self.doc['bufferViews']):
            offset = view.get('byteOffset', 0)
            source = data[offset:offset+view['byteLength']]
            if index in embedded:
                source = self.small_png(Image.open(io.BytesIO(source)), embedded[index] in transparent)
            view.update(byteOffset=len(self.data), byteLength=len(source))
            self.data.extend(source)
            self.data.extend(b'\0' * (-len(self.data) % 4))
        for index, image in enumerate(images):
            if 'uri' in image:
                bitmap = Image.open(path.parent / image.pop('uri'))
                image['bufferView'] = self.append(self.small_png(bitmap, index in transparent))
            image['mimeType'] = 'image/png'

    @staticmethod
    def small_png(bitmap, keep_alpha):
        if not keep_alpha:
            bitmap = bitmap.convert('RGB')
        bitmap.thumbnail((TEXTURE_SIZE, TEXTURE_SIZE), Image.Resampling.LANCZOS)
        stream = io.BytesIO()
        bitmap.save(stream, format='PNG', compress_level=3)
        return stream.getvalue()

    def append(self, data):
        index = len(self.doc['bufferViews'])
        self.doc['bufferViews'].append(dict(buffer=0, byteOffset=len(self.data), byteLength=len(data)))
        self.data.extend(data)
        self.data.extend(b'\0' * (-len(self.data) % 4))
        return index

    def accessor(self, values, kind):
        values = np.asarray(values, dtype='<f4')
        item = dict(bufferView=self.append(values.tobytes()), componentType=5126, count=len(values), type=kind)
        if kind == 'SCALAR':
            item.update(min=[float(values[0])], max=[float(values[-1])])
        self.doc['accessors'].append(item)
        return len(self.doc['accessors'])-1

    def node(self, name):
        return next(i for i, row in enumerate(self.doc['nodes']) if row.get('name') == name)

    def wrap(self, **node):
        """Puts everything in the scene under one new node."""
        self.doc['nodes'].append({**node, 'children': self.roots[:]})
        self.roots[:] = [len(self.doc['nodes'])-1]

    def merge(self, other, prefix):
        """Adds everything of another rig but its scene and animations, and returns how far its node numbers moved.

        Its nodes get the prefix; the muzzle keeps its name, which the app looks for.
        """
        doc = self.doc
        fields = ['bufferViews', 'accessors', 'images', 'samplers', 'textures', 'materials', 'meshes', 'skins', 'nodes']
        shifts = {k: len(doc.setdefault(k, [])) for k in fields}
        base = len(self.data)
        self.data.extend(other.data)

        def shift(item, **kinds):
            for key, kind in kinds.items():
                if key in item:
                    item[key] += shifts[kind]

        def material_textures(row):
            for k, v in row.items():
                if k.endswith('Texture') and isinstance(v, dict) and 'index' in v:
                    v['index'] += shifts['textures']
                elif isinstance(v, dict):
                    material_textures(v)

        for k in fields:
            for item in copy.deepcopy(other.doc.get(k, [])):
                if k == 'bufferViews':
                    item['byteOffset'] = base + item.get('byteOffset', 0)
                elif k in ('accessors', 'images'):
                    shift(item, bufferView='bufferViews')
                    assert 'sparse' not in item
                elif k == 'textures':
                    shift(item, source='images', sampler='samplers')
                elif k == 'materials':
                    material_textures(item)
                elif k == 'meshes':
                    for primitive in item['primitives']:
                        for attributes in [primitive['attributes'], *primitive.get('targets', [])]:
                            for key in attributes:
                                attributes[key] += shifts['accessors']
                        shift(primitive, indices='accessors', material='materials')
                elif k == 'skins':
                    item['joints'] = [j+shifts['nodes'] for j in item['joints']]
                    shift(item, skeleton='nodes', inverseBindMatrices='accessors')
                elif k == 'nodes':
                    if 'name' in item and item['name'] != 'Muzzle':
                        item['name'] = prefix + item['name']
                    shift(item, mesh='meshes', skin='skins')
                    if 'children' in item:
                        item['children'] = [j+shifts['nodes'] for j in item['children']]
                doc[k].append(item)
        doc['extensionsUsed'] = sorted(set(doc.get('extensionsUsed', [])) | set(other.doc.get('extensionsUsed', [])))
        return shifts['nodes']

    def finish(self, path):
        write_glb(path, self.doc, self.data)


def write_glb(path, doc, data):
    doc['buffers'][0]['byteLength'] = len(data)
    metadata = json.dumps(doc, separators=(',', ':')).encode()
    metadata += b' ' * (-len(metadata) % 4)
    assert len(metadata) + len(data) < MAX_BYTES
    with Path(path).open('wb') as f:
        f.write(struct.pack('<4sIII4s', b'glTF', 2, 28+len(metadata)+len(data), len(metadata), b'JSON'))
        f.write(metadata)
        f.write(struct.pack('<I4s', len(data), b'BIN\0'))
        f.write(data)


def take_arms(pov, path):
    """Writes the arms of a first-person model, without its weapon and clips, as Source 2 Viewer exported them.

    The arms were there first, and merge() and the clips only added to the ends of the lists. So everything from the first node
    of the weapon on is cut off, and of the other lists what the arms do not reach.
    """
    raw = Path(pov).read_bytes()
    size = struct.unpack_from('<I', raw, 12)[0]
    doc = json.loads(raw[20:20+size])
    end = next((i for i, row in enumerate(doc['nodes']) if row.get('name', '').startswith(('Weapon_', 'Template_')) or row.get('name') == 'Muzzle'), 0)
    top = next((row for row in doc['nodes'][end:] if row.get('name') == 'CS2_FirstPerson'), None)
    if not end or not top or not any('mesh' in row for row in doc['nodes'][:end]):
        raise ValueError(f'{pov} is not a first-person model of these tools')
    kept = {'nodes': doc['nodes'][:end]}
    for row in kept['nodes']:
        if 'children' in row:
            row['children'] = [child for child in row['children'] if child < end]
            if not row['children']:
                del row['children']

    def cut(name, numbers):
        kept[name] = doc.get(name, [])[:max(numbers, default=-1)+1]
        return kept[name]

    def textures(row):
        return [number for key, value in row.items() if isinstance(value, dict)
                for number in ([value['index']] if key.endswith('Texture') and 'index' in value else textures(value))]

    nodes = kept['nodes']
    parts = [part for mesh in cut('meshes', [row['mesh'] for row in nodes if 'mesh' in row]) for part in mesh['primitives']]
    skins = cut('skins', [row['skin'] for row in nodes if 'skin' in row])
    pictures = cut('textures', [number for row in cut('materials', [part['material'] for part in parts if 'material' in part]) for number in textures(row)])
    images = cut('images', [row['source'] for row in pictures])
    cut('samplers', [row['sampler'] for row in pictures if 'sampler' in row])
    accessors = cut('accessors', [number for part in parts for number in (*part['attributes'].values(), *([part['indices']] if 'indices' in part else []),
                                                                           *(number for target in part.get('targets', []) for number in target.values()))]
                    + [row['inverseBindMatrices'] for row in skins if 'inverseBindMatrices' in row])
    views = cut('bufferViews', [row['bufferView'] for row in (*accessors, *images) if 'bufferView' in row])
    length = max(view.get('byteOffset', 0) + view['byteLength'] for view in views)
    doc.update(kept, animations=[], scene=0, scenes=[{'nodes': [child for child in top['children'] if child < end]}])
    write_glb(path, doc, raw[28+size:28+size+length+(-length % 4)])


def slot_rows(wanted=None):
    """The rows of slots.json, or those of a list of numbers such as "0,1,43"."""
    rows = json.loads(Path(__file__).with_name('slots.json').read_text(encoding='utf-8'))['slots']
    if not wanted:
        return rows
    numbers = {int(number) for number in wanted.split(',')}
    unknown = numbers - {row['slot'] for row in rows}
    if unknown:
        raise SystemExit(f'Not in slots.json: {", ".join(map(str, sorted(unknown)))}')
    return [row for row in rows if row['slot'] in numbers]


def use_addon(folder):
    if not (Path(folder) / 'SourceIO').is_dir():
        raise SystemExit(f'{folder} does not hold SourceIO/, the Blender addon that reads the game\'s clips')
    sys.path.insert(0, str(folder))


def read_dmx(folder, name):
    """The channels of the decompiled clip <name>.dmx, wherever it lies under the folder."""
    from SourceIO.library.utils import datamodel_v2
    paths = list(Path(folder).rglob(name + '.dmx'))
    if len(paths) != 1:
        raise SystemExit(f'{folder}: expected one {name}.dmx, found {len(paths)}')
    return datamodel_v2.load(paths[0]).root['animationList']['animations'][0]['channels']


def dmx_tracks(folder, name):
    for channel in read_dmx(folder, name):
        prop = channel['toAttribute']
        if prop not in ('position', 'orientation'):
            continue
        layer = channel['log']['layers'][0]
        rows = [(float(t), np.array(v, dtype=float)) for t, v in zip(layer['times'], layer['values']) if float(t) >= 0]
        if rows:
            yield channel['toElement'].name, prop, rows


def insert_clips(rig, folder, names, bones=None, still=(), hammer_rest=None):
    """Adds the clips {name in the app: name of the DMX}. Tracks of bones the rig lacks are left out.

    bones        renames tracks: {bone in the clip: node of the rig}
    still        clips that hold their first frame for two seconds
    hammer_rest  {'clip': DMX whose first frame has the hammer at rest, 'in': clips that keep it there}
    """
    bones = bones or {}
    nodes = {row.get('name'): i for i, row in enumerate(rig.doc['nodes'])}
    if hammer_rest:
        rest = next(rows[0][1] for bone, prop, rows in dmx_tracks(folder, hammer_rest['clip'])
                    if bone == 'hammer' and prop == 'orientation')
    for alias, name in names.items():
        animation = dict(name=alias, samplers=[], channels=[])
        for source, prop, rows in dmx_tracks(folder, name):
            bone = bones.get(source, source)
            if bone not in nodes or bone == 'root_motion':
                continue
            if alias in still:
                rows = [(0.0, rows[0][1]), (2.0, rows[0][1])]
            if hammer_rest and alias in hammer_rest['in'] and source == 'hammer' and prop == 'orientation':
                rows = [(time, rest) for time, _ in rows]
            position = prop == 'position'
            data = [v * INCH if position else v / np.linalg.norm(v) for _, v in rows]
            if not position:
                for i in range(1, len(data)):
                    if np.dot(data[i-1], data[i]) < 0:
                        data[i] = -data[i]
            times = [time for time, _ in rows]
            if len(times) == 1:
                times = times + [times[0] + 1/30]
                data = data + data[-1:]
            if any(a >= b for a, b in zip(times, times[1:])):
                raise ValueError((name, bone, prop, times))
            animation['channels'].append(dict(sampler=len(animation['samplers']),
                                              target=dict(node=nodes[bone], path='translation' if position else 'rotation')))
            animation['samplers'].append(dict(input=rig.accessor(times, 'SCALAR'),
                                              output=rig.accessor(data, 'VEC3' if position else 'VEC4'), interpolation='LINEAR'))
        assert animation['channels']
        rig.doc['animations'].append(animation)
