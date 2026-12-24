"""Writes a binary glTF piece by piece: buffer data goes to a temporary file, so a 300 MB scene never sits in memory."""
import hashlib
import json
import os
import shutil
import struct
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np

COMPONENT = {'f4': 5126, 'u1': 5121, 'i1': 5120, 'u2': 5123, 'u4': 5125, 'i2': 5122}
WIDTH = {1: 'SCALAR', 2: 'VEC2', 3: 'VEC3', 4: 'VEC4'}
ARRAY_BUFFER, INDEX_BUFFER = 34962, 34963


def pack_normals(normals):
    """Unit normals as KHR_mesh_quantization wants them: normalized bytes, padded to four."""
    normals = np.asarray(normals, np.float32)
    length = np.linalg.norm(normals, axis=1, keepdims=True)
    unit = np.divide(normals, length, out=np.zeros_like(normals), where=length > 1e-8)
    out = np.zeros((len(unit), 4), np.int8)
    out[:, :3] = np.clip(np.round(unit * 127), -127, 127)
    return out


class Glb:
    def __init__(self, target):
        self.target = Path(target)
        self.scratch = self.target.with_name(self.target.name + '.buffer')
        self.target.parent.mkdir(parents=True, exist_ok=True)
        self.file = self.scratch.open('wb')
        self.offset = 0
        self.shared = {}
        self.pool, self.pictures = ThreadPoolExecutor(4), []
        # The generator keeps the project's first name: it is part of the file, so of the scene hashes that recorded takes and the
        # map layers refer to.
        self.doc = {'asset': {'version': '2.0', 'generator': 'strafe-studio csgo converter'}, 'scene': 0,
                    'scenes': [{'nodes': []}], 'nodes': [], 'meshes': [], 'materials': [], 'textures': [], 'images': [],
                    'samplers': [], 'accessors': [], 'bufferViews': [],
                    'extensionsUsed': ['KHR_mesh_quantization'], 'extensionsRequired': ['KHR_mesh_quantization']}

    def _add(self, name, value):
        self.doc[name].append(value)
        return len(self.doc[name]) - 1

    def view(self, data, stride=None, target=None):
        pad = -self.offset % 4
        self.file.write(b'\0' * pad)
        self.offset += pad
        view = {'buffer': 0, 'byteOffset': self.offset, 'byteLength': len(data)}
        if stride:
            view['byteStride'] = stride
        if target:
            view['target'] = target
        self.file.write(data)
        self.offset += len(data)
        return self._add('bufferViews', view)

    def attribute(self, values, normalized=False, bounds=False, width=None):
        """A vertex attribute. `width` says how many of the stored columns count (the rest pads to four bytes)."""
        values = np.ascontiguousarray(values)
        data = values.tobytes()
        key = (hashlib.sha1(data).digest(), values.dtype.str, normalized, width)
        if key in self.shared:
            return self.shared[key]
        kind = values.dtype.str[1:]
        accessor = {'bufferView': self.view(data, values.shape[1] * values.itemsize, ARRAY_BUFFER), 'componentType': COMPONENT[kind],
                    'count': len(values), 'type': WIDTH[width or values.shape[1]]}
        if normalized:
            accessor['normalized'] = True
        if bounds:
            accessor['min'], accessor['max'] = values.min(0).tolist(), values.max(0).tolist()
        self.shared[key] = self._add('accessors', accessor)
        return self.shared[key]

    def indices(self, values):
        values = np.asarray(values).reshape(-1)
        values = values.astype('<u2' if not len(values) or values.max() < 65535 else '<u4')
        data = values.tobytes()
        key = (hashlib.sha1(data).digest(), values.dtype.str, 'index')
        if key not in self.shared:
            self.shared[key] = self._add('accessors', {'bufferView': self.view(data, target=INDEX_BUFFER),
                                                       'componentType': COMPONENT[values.dtype.str[1:]],
                                                       'count': len(values), 'type': 'SCALAR'})
        return self.shared[key]

    def primitive(self, positions, indices, normals=None, uvs=None, material=None, lightmap=None, custom=None):
        """A triangle primitive; `custom` is { NAME: (values, normalized) } of extra attributes."""
        attributes = {'POSITION': self.attribute(np.asarray(positions, '<f4'), bounds=True)}
        if normals is not None:
            attributes['NORMAL'] = self.attribute(pack_normals(normals), True, width=3)
        if uvs is not None:
            attributes['TEXCOORD_0'] = self.attribute(np.asarray(uvs, '<f4'))
        if lightmap is not None:
            attributes['TEXCOORD_1'] = self.attribute(np.clip(np.round(np.asarray(lightmap) * 65535), 0, 65535).astype('<u2'), True)
        for name, (values, normalized) in (custom or {}).items():
            attributes[name] = self.attribute(values, normalized)
        out = {'attributes': attributes, 'indices': self.indices(indices)}
        if material is not None:
            out['material'] = material
        return out

    def mesh(self, name, primitives, **more):
        return self._add('meshes', {'name': name, 'primitives': primitives, **more})

    def node(self, name, root=True, **more):
        index = self._add('nodes', {'name': name, **more})
        if root:
            self.doc['scenes'][0]['nodes'].append(index)
        return index

    def image(self, make, name):
        """An image whose bytes and MIME type `make()` returns; it runs on another thread, a few at a time."""
        index = self._add('images', {'name': name})
        self.pictures.append((index, self.pool.submit(make)))
        if len(self.pictures) > 8:
            self._take_picture()
        return index

    def _take_picture(self):
        # In the order they were asked for, so the same map gives the same file.
        index, job = self.pictures.pop(0)
        data, mime = job.result()
        self.doc['images'][index].update(bufferView=self.view(data), mimeType=mime)

    def texture(self, image, name, clamp=(False, False), nearest=False):
        sampler = {'magFilter': 9728 if nearest else 9729, 'minFilter': 9987,
                   'wrapS': 33071 if clamp[0] else 10497, 'wrapT': 33071 if clamp[1] else 10497}
        if sampler not in self.doc['samplers']:
            self.doc['samplers'].append(sampler)
        return self._add('textures', {'name': name, 'source': image, 'sampler': self.doc['samplers'].index(sampler)})

    def material(self, value):
        return self._add('materials', value)

    def sun(self, direction_to_sun):
        """The map's sun as a directional light node (KHR_lights_punctual shines along the node's -z)."""
        z = np.asarray(direction_to_sun, np.float64)
        z = z / np.linalg.norm(z)
        up = np.array([0, 1, 0]) if abs(z[1]) < 0.99 else np.array([1, 0, 0])
        x = np.cross(up, z)
        x /= np.linalg.norm(x)
        rotation = quaternion(np.stack([x, np.cross(z, x), z], 1))
        self.doc.setdefault('extensions', {})['KHR_lights_punctual'] = {
            'lights': [{'type': 'directional', 'name': 'light_environment', 'color': [1, 1, 1], 'intensity': 1}]}
        self.doc['extensionsUsed'].append('KHR_lights_punctual')
        self.node('light_environment', rotation=rotation, extensions={'KHR_lights_punctual': {'light': 0}})

    def save(self):
        while self.pictures:
            self._take_picture()
        self.pool.shutdown()
        self.file.close()
        doc = {key: value for key, value in self.doc.items() if value or key in ('scene',)}
        pad = -self.offset % 4
        doc['buffers'] = [{'byteLength': self.offset}]
        meta = json.dumps(doc, separators=(',', ':')).encode('utf-8')
        meta += b' ' * (-len(meta) % 4)
        total = 12 + 8 + len(meta) + 8 + self.offset + pad
        staging = self.target.with_name(self.target.name + '.staging')
        with staging.open('wb') as out, self.scratch.open('rb') as data:
            out.write(struct.pack('<4sII', b'glTF', 2, total))
            out.write(struct.pack('<I4s', len(meta), b'JSON') + meta)
            out.write(struct.pack('<I4s', self.offset + pad, b'BIN\0'))
            shutil.copyfileobj(data, out, 4 << 20)
            out.write(b'\0' * pad)
        self.scratch.unlink()
        os.replace(staging, self.target)
        return {'bytes': total, 'json': len(meta), **{key: len(self.doc[key]) for key in ('nodes', 'meshes', 'materials', 'images', 'accessors')}}


def quaternion(matrix):
    """The unit quaternion [x, y, z, w] of a rotation matrix (columns are the axes)."""
    m = np.asarray(matrix, np.float64)
    trace = m[0, 0] + m[1, 1] + m[2, 2]
    if trace > 0:
        s = np.sqrt(trace + 1) * 2
        q = [(m[2, 1] - m[1, 2]) / s, (m[0, 2] - m[2, 0]) / s, (m[1, 0] - m[0, 1]) / s, s / 4]
    else:
        i = int(np.argmax([m[0, 0], m[1, 1], m[2, 2]]))
        j, k = (i + 1) % 3, (i + 2) % 3
        s = np.sqrt(max(1e-12, 1 + m[i, i] - m[j, j] - m[k, k])) * 2
        q = [0.0, 0.0, 0.0, (m[k, j] - m[j, k]) / s]
        q[i], q[j], q[k] = s / 4, (m[j, i] + m[i, j]) / s, (m[k, i] + m[i, k]) / s
    q = np.array(q)
    return [round(float(v), 7) for v in q / np.linalg.norm(q)]
