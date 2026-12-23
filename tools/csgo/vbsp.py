"""Reads a CS:GO BSP (VBSP 21): lumps (plain or LZMA), entities, the pakfile, static props and the world's structures.

The file stays memory mapped: a map's pakfile can be 400 MB and nothing here needs more than one entry of it at a time.
Struct layouts follow the public Source SDK 2013, with the CS:GO changes noted where they apply.
"""
import io
import lzma
import mmap
import re
import struct
import zlib

import numpy as np

from map_rules import displacement_triangles, sample_weights

HEADER_LUMPS = 64
LUMP_ENTITIES, LUMP_PLANES, LUMP_TEXDATA, LUMP_VERTEXES, LUMP_VISIBILITY, LUMP_NODES, LUMP_TEXINFO, LUMP_FACES = range(8)
LUMP_LIGHTING, LUMP_LEAFS, LUMP_EDGES, LUMP_SURFEDGES, LUMP_MODELS = 8, 10, 12, 13, 14
LUMP_LEAFFACES, LUMP_LEAFBRUSHES, LUMP_BRUSHES, LUMP_BRUSHSIDES = 16, 17, 18, 19
LUMP_DISPINFO, LUMP_DISP_VERTS, LUMP_GAME, LUMP_PAKFILE = 26, 33, 35, 40
LUMP_TEXDATA_STRINGS, LUMP_TEXDATA_TABLE, LUMP_OVERLAYS = 43, 44, 45
LUMP_PRIMITIVES, LUMP_PRIMVERTS, LUMP_PRIMINDICES, LUMP_DISP_TRIS = 37, 38, 39, 48
LUMP_LIGHTING_HDR, LUMP_AMBIENT_LIGHTING_HDR, LUMP_AMBIENT_LIGHTING = 53, 55, 56
LUMP_AMBIENT_INDEX_HDR, LUMP_AMBIENT_INDEX, LUMP_FACES_HDR = 51, 52, 58

SURF_LIGHT, SURF_SKY2D, SURF_SKY, SURF_WARP, SURF_TRANS, SURF_NOPORTAL, SURF_TRIGGER, SURF_NODRAW = (1 << i for i in range(8))
SURF_HINT, SURF_SKIP, SURF_NOLIGHT, SURF_BUMPLIGHT, SURF_NOSHADOWS, SURF_NODECALS = (1 << i for i in range(8, 14))

CONTENTS_SOLID, CONTENTS_WINDOW, CONTENTS_GRATE = 0x1, 0x2, 0x8
CONTENTS_WATER, CONTENTS_SLIME = 0x20, 0x10
CONTENTS_PLAYERCLIP, CONTENTS_MONSTERCLIP = 0x10000, 0x20000
CONTENTS_DETAIL, CONTENTS_TRANSLUCENT, CONTENTS_LADDER = 0x8000000, 0x10000000, 0x20000000

FACE = np.dtype([('plane', '<u2'), ('side', 'u1'), ('on_node', 'u1'), ('first_edge', '<i4'), ('num_edges', '<i2'),
                 ('texinfo', '<i2'), ('disp', '<i2'), ('fog', '<i2'), ('styles', 'u1', 4), ('light', '<i4'), ('area', '<f4'),
                 ('lm_min', '<i4', 2), ('lm_size', '<i4', 2), ('orig', '<i4'), ('num_prims', '<u2'), ('first_prim', '<u2'),
                 ('smoothing', '<u4')])
TEXINFO = np.dtype([('tex', '<f4', (2, 4)), ('lm', '<f4', (2, 4)), ('flags', '<i4'), ('texdata', '<i4')])
TEXDATA = np.dtype([('reflectivity', '<f4', 3), ('name', '<i4'), ('width', '<i4'), ('height', '<i4'), ('view_width', '<i4'),
                    ('view_height', '<i4')])
PLANE = np.dtype([('normal', '<f4', 3), ('dist', '<f4'), ('type', '<i4')])
MODEL = np.dtype([('min', '<f4', 3), ('max', '<f4', 3), ('origin', '<f4', 3), ('head', '<i4'), ('first_face', '<i4'),
                  ('num_faces', '<i4')])
NODE = np.dtype([('plane', '<i4'), ('children', '<i4', 2), ('min', '<i2', 3), ('max', '<i2', 3), ('first_face', '<u2'),
                 ('num_faces', '<u2'), ('area', '<i2'), ('pad', '<i2')])
LEAF = np.dtype([('contents', '<i4'), ('cluster', '<i2'), ('area_flags', '<i2'), ('min', '<i2', 3), ('max', '<i2', 3),
                 ('first_face', '<u2'), ('num_faces', '<u2'), ('first_brush', '<u2'), ('num_brushes', '<u2'),
                 ('water', '<i2'), ('pad', '<i2')])
BRUSH = np.dtype([('first_side', '<i4'), ('num_sides', '<i4'), ('contents', '<i4')])
BRUSHSIDE = np.dtype([('plane', '<u2'), ('texinfo', '<i2'), ('disp', '<i2'), ('bevel', 'u1'), ('thin', 'u1')])
DISPINFO = np.dtype({'names': ['start', 'first_vert', 'first_tri', 'power', 'tess', 'contents', 'face'],
                     'formats': [('<f4', 3), '<i4', '<i4', '<i4', '<u4', '<i4', '<u2'],
                     'offsets': [0, 12, 16, 20, 24, 32, 36], 'itemsize': 176})
DISPVERT = np.dtype([('vector', '<f4', 3), ('dist', '<f4'), ('alpha', '<f4')])
PRIMITIVE = np.dtype([('type', 'u1'), ('pad', 'u1'), ('first_index', '<u2'), ('num_indices', '<u2'), ('first_vert', '<u2'),
                      ('num_verts', '<u2')])
OVERLAY = np.dtype([('id', '<i4'), ('texinfo', '<i2'), ('faces_order', '<u2'), ('faces', '<i4', 64), ('u', '<f4', 2),
                    ('v', '<f4', 2), ('uv', '<f4', (4, 3)), ('origin', '<f4', 3), ('normal', '<f4', 3)])
AMBIENT_INDEX = np.dtype([('count', '<u2'), ('first', '<u2')])
AMBIENT_SAMPLE = np.dtype([('cube', 'u1', (6, 4)), ('x', 'u1'), ('y', 'u1'), ('z', 'u1'), ('pad', 'u1')])

SOLID_NONE, SOLID_BBOX, SOLID_VPHYSICS = 0, 2, 6


def unpack_lzma(properties, raw, size):
    """`size` bytes of a bare LZMA1 stream, which may or may not carry an end marker."""
    code, dictionary = properties[0], struct.unpack_from('<I', properties, 1)[0]
    filters = [{'id': lzma.FILTER_LZMA1, 'dict_size': max(4096, dictionary), 'lc': code % 9, 'lp': code // 9 % 5, 'pb': code // 45}]
    return lzma.LZMADecompressor(lzma.FORMAT_RAW, filters=filters).decompress(raw, max_length=size) if size else b''


def decompress_lump(data):
    """A lump as it was before compression: Source wraps LZMA in its own 17-byte header (LZMA, sizes, properties)."""
    if len(data) < 17 or bytes(data[:4]) != b'LZMA':
        return data
    actual, packed = struct.unpack_from('<II', data, 4)
    return unpack_lzma(bytes(data[12:17]), bytes(data[17:17 + packed]), actual)


def parse_entities(text):
    """The entity lump as a list of {key: value}; a repeated key (an output with several targets) becomes a list."""
    entities = []
    for block in re.finditer(r'\{(.*?)^\}', text, re.S | re.M):
        entity = {}
        for key, value in re.findall(r'"([^"\n]*)"\s+"([^"\n]*)"', block[1]):
            key = key.lower()
            if key in entity:
                if not isinstance(entity[key], list):
                    entity[key] = [entity[key]]
                entity[key].append(value)
            else:
                entity[key] = value
        if entity:
            entities.append(entity)
    return entities


def first(value):
    return value[0] if isinstance(value, list) else value


def vector(entity, key, default=(0.0, 0.0, 0.0)):
    raw = first(entity.get(key))
    if raw is None:
        return np.array(default, np.float64)
    parts = [float(v) for v in re.findall(r'-?\d*\.?\d+(?:e[-+]?\d+)?', raw, re.I)]
    return np.array((parts + list(default)[len(parts):])[:len(default)], np.float64)


class Pakfile:
    """The pakfile lump: a plain zip, read entry by entry from the mapped file. Names are lower-cased."""

    def __init__(self, view):
        self.view = view
        self.entries = {}
        size = len(view)
        end = bytes(view[max(0, size - 66000):]).rfind(b'PK\5\6')
        if end < 0:
            return
        end += max(0, size - 66000)
        count, _, directory = struct.unpack_from('<HII', view, end + 10)
        at = directory
        for _ in range(count):
            if bytes(view[at:at + 4]) != b'PK\1\2':
                break
            method, = struct.unpack_from('<H', view, at + 10)
            packed, actual, name_length, extra, comment = struct.unpack_from('<IIHHH', view, at + 20)
            local, = struct.unpack_from('<I', view, at + 42)
            name = bytes(view[at + 46:at + 46 + name_length]).decode('utf-8', 'replace').replace('\\', '/').lower()
            self.entries[name] = (local, method, packed, actual)
            at += 46 + name_length + extra + comment

    def __contains__(self, name):
        return name.lower() in self.entries

    def names(self):
        return self.entries.keys()

    def read(self, name):
        entry = self.entries.get(name.lower())
        if entry is None:
            return None
        local, method, packed, actual = entry
        name_length, extra = struct.unpack_from('<HH', self.view, local + 26)
        start = local + 30 + name_length + extra
        data = bytes(self.view[start:start + packed])
        if method == 0:
            return data
        if method == 8:
            return zlib.decompress(data, -15)
        if method == 14:
            # Zip LZMA: version, properties size, properties, then the raw stream.
            size, = struct.unpack_from('<H', data, 2)
            return unpack_lzma(data[4:4 + size], data[4 + size:], actual)
        raise ValueError(f'{name}: zip method {method}')


class Bsp:
    def __init__(self, path):
        if isinstance(path, (bytes, bytearray)):
            self.file, self.data = None, memoryview(path)
        else:
            self.file = open(path, 'rb')
            self.map = mmap.mmap(self.file.fileno(), 0, access=mmap.ACCESS_READ)
            self.data = memoryview(self.map)
        ident, self.version = struct.unpack_from('<4sI', self.data, 0)
        if ident != b'VBSP':
            raise ValueError('not a VBSP file')
        self.lumps = [struct.unpack_from('<IIII', self.data, 8 + i * 16) for i in range(HEADER_LUMPS)]
        self.revision, = struct.unpack_from('<I', self.data, 8 + HEADER_LUMPS * 16)
        self.cache = {}

    def lump(self, index):
        offset, length, _, _ = self.lumps[index]
        return decompress_lump(self.data[offset:offset + length])

    def array(self, index, dtype):
        # A struct type is known by its identity: spelling one out as a key takes longer than the read. The entry keeps it alive.
        key = (index, dtype if isinstance(dtype, str) else id(dtype))
        if key not in self.cache:
            data = self.lump(index)
            size = np.dtype(dtype).itemsize
            self.cache[key] = dtype, np.frombuffer(data, dtype, len(data) // size)
        return self.cache[key][1]

    @property
    def entities(self):
        if 'entities' not in self.cache:
            self.cache['entities'] = parse_entities(bytes(self.lump(LUMP_ENTITIES)).split(b'\0')[0].decode('utf-8', 'replace'))
        return self.cache['entities']

    @property
    def pak(self):
        if 'pak' not in self.cache:
            self.cache['pak'] = Pakfile(self.lump(LUMP_PAKFILE))
        return self.cache['pak']

    @property
    def hdr(self):
        return self.lumps[LUMP_LIGHTING_HDR][1] > 0

    @property
    def faces(self):
        return self.array(LUMP_FACES_HDR if self.hdr and self.lumps[LUMP_FACES_HDR][1] else LUMP_FACES, FACE)

    @property
    def lighting(self):
        return self.lump(LUMP_LIGHTING_HDR if self.hdr else LUMP_LIGHTING)

    @property
    def planes(self):
        return self.array(LUMP_PLANES, PLANE)

    @property
    def texinfo(self):
        return self.array(LUMP_TEXINFO, TEXINFO)

    @property
    def texdata(self):
        return self.array(LUMP_TEXDATA, TEXDATA)

    @property
    def models(self):
        return self.array(LUMP_MODELS, MODEL)

    @property
    def vertices(self):
        return self.array(LUMP_VERTEXES, '<f4').reshape(-1, 3)

    @property
    def edges(self):
        return self.array(LUMP_EDGES, '<u2').reshape(-1, 2)

    @property
    def surfedges(self):
        return self.array(LUMP_SURFEDGES, '<i4')

    @property
    def nodes(self):
        return self.array(LUMP_NODES, NODE)

    @property
    def leafs(self):
        return self.array(LUMP_LEAFS, LEAF)

    @property
    def leaf_brushes(self):
        return self.array(LUMP_LEAFBRUSHES, '<u2')

    @property
    def leaf_faces(self):
        return self.array(LUMP_LEAFFACES, '<u2')

    @property
    def brushes(self):
        return self.array(LUMP_BRUSHES, BRUSH)

    @property
    def brush_sides(self):
        return self.array(LUMP_BRUSHSIDES, BRUSHSIDE)

    @property
    def disp_info(self):
        return self.array(LUMP_DISPINFO, DISPINFO)

    @property
    def disp_verts(self):
        return self.array(LUMP_DISP_VERTS, DISPVERT)

    @property
    def overlays(self):
        return self.array(LUMP_OVERLAYS, OVERLAY)

    @property
    def material_names(self):
        """The material of every texdata entry, lower-case with forward slashes and no extension."""
        if 'names' not in self.cache:
            strings = bytes(self.lump(LUMP_TEXDATA_STRINGS))
            table = self.array(LUMP_TEXDATA_TABLE, '<i4')
            names = [strings[at:strings.index(b'\0', at)].decode('utf-8', 'replace').replace('\\', '/').lower() for at in table]
            self.cache['names'] = [names[row['name']] for row in self.texdata]
        return self.cache['names']

    def face_vertices(self, face):
        """The winding of a face as vertex positions (Source units)."""
        edges = self.surfedges[face['first_edge']:face['first_edge'] + face['num_edges']]
        pairs = self.edges[np.abs(edges)]
        return self.vertices[np.where(edges >= 0, pairs[:, 0], pairs[:, 1])]

    def face_normal(self, face):
        """The way a face looks. Planes come in pairs and a face names the one it lies on: its side flag must not turn it again."""
        return self.planes[face['plane']]['normal'].astype(np.float64)

    def model_brushes(self, head):
        """The brushes under a headnode: every brush model's own brushes (the world is model 0)."""
        found, stack = set(), [int(head)]
        nodes, leafs, leaf_brushes = self.nodes, self.leafs, self.leaf_brushes
        while stack:
            index = stack.pop()
            if index >= 0:
                stack.extend(int(child) for child in nodes[index]['children'])
                continue
            leaf = leafs[-1 - index]
            found.update(leaf_brushes[leaf['first_brush']:leaf['first_brush'] + leaf['num_brushes']].tolist())
        return sorted(found)

    def leaf_at(self, point):
        index = 0
        while index >= 0:
            node = self.nodes[index]
            plane = self.planes[node['plane']]
            side = 0 if float(np.dot(plane['normal'], point)) - plane['dist'] >= 0 else 1
            index = int(node['children'][side])
        return -1 - index

    def game_lumps(self):
        """The game lumps by their four-character id: { id: (version, bytes) }. Offsets in it are file offsets."""
        offset, length, _, _ = self.lumps[LUMP_GAME]
        found = {}
        if length < 4:
            return found
        count, = struct.unpack_from('<i', self.data, offset)
        for i in range(count):
            ident, flags, version, at, size = struct.unpack_from('<IHHii', self.data, offset + 4 + i * 16)
            data = self.data[at:at + size]
            found[struct.pack('>I', ident).decode('latin1')] = (version, decompress_lump(data) if flags & 1 else data)
        return found


def parse_static_props(version, data):
    """The sprp game lump: (model names, props), props as a structured array with the fields every CS:GO version has."""
    count, = struct.unpack_from('<i', data, 0)
    at = 4
    models = [bytes(data[at + i * 128:at + i * 128 + 128]).split(b'\0')[0].decode('utf-8', 'replace').replace('\\', '/').lower().removeprefix('./')
              for i in range(count)]
    at += count * 128
    leafs, = struct.unpack_from('<i', data, at)
    at += 4 + leafs * 2
    total, = struct.unpack_from('<i', data, at)
    at += 4
    dtype = np.dtype([('origin', '<f4', 3), ('angles', '<f4', 3), ('model', '<u2'), ('first_leaf', '<u2'), ('leaf_count', '<u2'),
                      ('solid', 'u1'), ('flags', 'u1'), ('skin', '<i4'), ('fade_min', '<f4'), ('fade_max', '<f4'),
                      ('light_origin', '<f4', 3), ('color', 'u1', 4), ('scale', '<f4')])
    props = np.zeros(total, dtype)
    props['color'] = 255
    props['scale'] = 1
    if not total:
        return models, props
    size = (len(data) - at) // total
    if size < 56 or (len(data) - at) % total:
        raise ValueError(f'static prop version {version}: {len(data) - at} bytes for {total} props')
    raw = np.frombuffer(data, np.uint8, size * total, at).reshape(total, size)

    def field(start, dtype, count=1):
        width = np.dtype(dtype).itemsize * count
        values = np.ascontiguousarray(raw[:, start:start + width]).view(dtype)
        return values.reshape(total, count) if count > 1 else values.reshape(total)

    props['origin'], props['angles'] = field(0, '<f4', 3), field(12, '<f4', 3)
    props['model'], props['first_leaf'], props['leaf_count'] = field(24, '<u2'), field(26, '<u2'), field(28, '<u2')
    props['solid'], props['flags'] = raw[:, 30], raw[:, 31]
    props['skin'], props['fade_min'], props['fade_max'] = field(32, '<i4'), field(36, '<f4'), field(40, '<f4')
    props['light_origin'] = field(44, '<f4', 3)
    # v5 adds the forced fade scale, v7+ the CPU/GPU levels and the diffuse modulation, v11 the uniform scale (last field).
    if version >= 7 and size >= 68:
        props['color'] = raw[:, 64:68]
    if version >= 11:
        scale = field(size - 4, '<f4')
        props['scale'] = np.where((scale > 0.001) & (scale < 100), scale, 1)
    return models, props


def light_to_linear(rgbe):
    """Rows of (r, g, b, signed exponent) as linear light, 1.0 = a fully lit surface at exposure 1."""
    rgbe = np.asarray(rgbe)
    exponent = np.ascontiguousarray(rgbe[..., 3]).view(np.int8).astype(np.float32)
    return rgbe[..., :3].astype(np.float32) * np.exp2(exponent)[..., None] / 255.0


def face_light(bsp, face, bumped):
    """The baked light of a face: (linear RGB, sun share), each (height, width, ...), or None for an unlit face.

    CS:GO stores style 0's flat sample, then (bump-mapped surfaces) three directional ones, then a fourth block of four
    bytes per luxel whose first byte is how much direct sun the luxel gets (softened N.L times visibility): the engine takes
    that part out again where its cascaded shadow maps darken the surface.
    """
    if face['light'] < 0 or face['styles'][0] == 255:
        return None
    width, height = int(face['lm_size'][0]) + 1, int(face['lm_size'][1]) + 1
    count = width * height
    styles = int((face['styles'] != 255).sum())
    samples = 4 if bumped else 1
    lighting = bsp.cache.setdefault('light bytes', bsp.lighting)
    start = int(face['light'])
    total = np.zeros((count, 3), np.float32)
    for style in range(styles):
        # Style 0 always burns; the others are switchable or flickering lights, on at map start unless a map turns them off.
        if style and face['styles'][style] >= 32:
            continue
        flat = np.frombuffer(lighting, np.uint8, count * 4, start + style * samples * count * 4).reshape(count, 4)
        total += light_to_linear(flat)
    sun_at = start + styles * samples * count * 4
    sun = np.frombuffer(lighting, np.uint8, count * 4, sun_at).reshape(count, 4)[:, 0] if bsp.sun_share and \
        sun_at + count * 4 <= len(lighting) else np.zeros(count, np.uint8)
    return total.reshape(height, width, 3), sun.astype(np.float32).reshape(height, width) / 255.0


def detect_sun_share(bsp):
    """True when the lighting lump carries the per-luxel sun share: the faces' light offsets then leave room for it."""
    faces = bsp.faces
    lit = np.nonzero((faces['light'] >= 0) & (faces['styles'][:, 0] != 255))[0]
    lit = lit[np.argsort(faces['light'][lit], kind='stable')]
    if len(lit) < 2:
        return False
    rows = faces[lit]
    luxels = (rows['lm_size'][:, 0].astype(np.int64) + 1) * (rows['lm_size'][:, 1] + 1)
    styles = (rows['styles'] != 255).sum(1)
    bumped = (bsp.texinfo['flags'][rows['texinfo']] & SURF_BUMPLIGHT) != 0
    plain = luxels * 4 * styles * np.where(bumped, 4, 1) + 4 * np.roll(styles, -1)
    gap = np.diff(rows['light'].astype(np.int64))
    return bool(np.mean(gap - plain[:-1] == luxels[:-1] * 4) > 0.9)


def sun_share(bsp):
    if 'sun share' not in bsp.cache:
        bsp.cache['sun share'] = detect_sun_share(bsp)
    return bsp.cache['sun share']


Bsp.sun_share = property(sun_share)


def triangulate_face(bsp, face, count):
    """Triangle indices into a face's winding: the compiler's own primitives (they carry its T-junctions), else a fan."""
    prims = int(face['num_prims']) & 0x7fff
    if prims:
        primitives = bsp.array(LUMP_PRIMITIVES, PRIMITIVE)
        indices = bsp.array(LUMP_PRIMINDICES, '<u2')
        out = []
        for row in primitives[face['first_prim']:face['first_prim'] + prims]:
            if row['num_verts']:
                out = None
                break
            values = indices[row['first_index']:row['first_index'] + row['num_indices']].astype(np.int64)
            if row['type'] == 1:
                # A strip: every other triangle turns round.
                for i in range(len(values) - 2):
                    a, b, c = values[i:i + 3]
                    out.append((a, b, c) if i % 2 == 0 else (b, a, c))
            else:
                out.extend(values[:len(values) // 3 * 3].reshape(-1, 3).tolist())
        if out and max(map(max, out)) < count:
            return np.array(out, np.int64)
    fan = np.arange(1, count - 1)
    return np.stack([np.zeros_like(fan), fan, fan + 1], 1)


def displacement(bsp, face, texinfo):
    """A displacement's grid: positions, texture UV sources (flat positions), alpha 0..1 and the lightmap grid.

    Returns (points, flat, alpha, side) with side = 2^power + 1; rows run along the face's second edge.
    """
    info = bsp.disp_info[face['disp']]
    corners = bsp.face_vertices(face).astype(np.float64)
    if len(corners) != 4:
        return None
    start = int(np.argmin(np.abs(corners - info['start']).sum(1)))
    corners = np.roll(corners, -start, axis=0)
    side = (1 << int(info['power'])) + 1
    t = np.linspace(0, 1, side)
    # Row i goes from corner 0 to 1, column j across to the opposite edge (3 to 2).
    left = corners[0] + (corners[1] - corners[0]) * t[:, None]
    right = corners[3] + (corners[2] - corners[3]) * t[:, None]
    flat = (left[:, None] + (right - left)[:, None] * t[None, :, None]).reshape(-1, 3)
    verts = bsp.disp_verts[info['first_vert']:info['first_vert'] + side * side]
    points = flat + verts['vector'] * verts['dist'][:, None]
    return points, flat, np.clip(verts['alpha'] / 255.0, 0, 1), side


def brush_windings(planes, epsilon=0.01):
    """The faces of a convex brush: planes [(normal, dist)] pointing outwards -> [vertices or None] per plane, by clipping."""
    out = []
    for i, (normal, dist) in enumerate(planes):
        normal = np.asarray(normal, np.float64)
        axis = np.zeros(3)
        axis[2 if abs(normal[2]) < 0.8 else 0] = 1
        up = axis - normal * axis.dot(normal)
        up /= np.linalg.norm(up)
        right = np.cross(up, normal)
        origin = normal * dist
        size = 65536.0
        winding = np.array([origin - right * size + up * size, origin + right * size + up * size,
                            origin + right * size - up * size, origin - right * size - up * size])
        for j, (other, d) in enumerate(planes):
            if j == i or winding is None:
                continue
            distances = winding @ np.asarray(other, np.float64) - d
            keep = distances <= epsilon
            if keep.all():
                continue
            if not keep.any():
                winding = None
                break
            points = []
            for k in range(len(winding)):
                n = (k + 1) % len(winding)
                if keep[k]:
                    points.append(winding[k])
                if keep[k] != keep[n]:
                    f = distances[k] / (distances[k] - distances[n])
                    points.append(winding[k] + (winding[n] - winding[k]) * f)
            winding = np.array(points) if len(points) >= 3 else None
        out.append(winding)
    return out


def ambient_cube(bsp, leaf, point):
    """The baked ambient cube (+x, -x, +y, -y, +z, -z, linear) at a point of a leaf, blended from the leaf's samples.

    The compiler stores these 255 times smaller than lightmap texels.
    """
    hdr = bsp.lumps[LUMP_AMBIENT_LIGHTING_HDR][1] > 0
    index = bsp.array(LUMP_AMBIENT_INDEX_HDR if hdr else LUMP_AMBIENT_INDEX, AMBIENT_INDEX)
    samples = bsp.array(LUMP_AMBIENT_LIGHTING_HDR if hdr else LUMP_AMBIENT_LIGHTING, AMBIENT_SAMPLE)
    if leaf < 0 or leaf >= len(index) or not index[leaf]['count']:
        return None
    rows = samples[index[leaf]['first']:index[leaf]['first'] + index[leaf]['count']]
    if not len(rows):
        return None
    box = bsp.leafs[leaf]
    low, high = box['min'].astype(np.float64), box['max'].astype(np.float64)
    at = low + np.stack([rows['x'], rows['y'], rows['z']], 1) / 255.0 * (high - low)
    distance = np.linalg.norm(at - point, axis=1)
    cubes = light_to_linear(rows['cube']) * 255
    if len(rows) == 1:
        return cubes[0]
    weight = sample_weights(distance * distance)
    return (cubes * weight[:, None, None]).sum(0) / weight.sum()


def sees_sky(bsp, point, direction, reach=20000.0):
    """True when a line from a point runs into the sky before it runs into the world's solid brushes."""
    stack = [(0, np.asarray(point, np.float64), np.asarray(point, np.float64) + np.asarray(direction, np.float64) * reach)]
    nodes, planes, leafs = bsp.nodes, bsp.planes, bsp.leafs
    while stack:
        index, start, end = stack.pop()
        while index >= 0:
            node = nodes[index]
            plane = planes[node['plane']]
            normal, dist = plane['normal'], float(plane['dist'])
            a, b = float(normal @ start) - dist, float(normal @ end) - dist
            if a >= 0 and b >= 0:
                index = int(node['children'][0])
            elif a < 0 and b < 0:
                index = int(node['children'][1])
            else:
                middle = start + (end - start) * (a / (a - b))
                near = 0 if a >= 0 else 1
                # The far half waits on the stack: the first solid leaf along the line decides.
                stack.append((int(node['children'][1 - near]), middle, end))
                index, end = int(node['children'][near]), middle
        leaf = leafs[-1 - index]
        if leaf['contents'] & CONTENTS_SOLID:
            return bool(sky_leaf(bsp, -1 - index, start))
    return True


def sky_leaf(bsp, leaf, point):
    """True when the solid a line entered at `point` is a sky brush."""
    row = bsp.leafs[leaf]
    sides, planes = bsp.brush_sides, bsp.planes
    for number in bsp.leaf_brushes[row['first_brush']:row['first_brush'] + row['num_brushes']]:
        brush = bsp.brushes[number]
        rows = sides[brush['first_side']:brush['first_side'] + brush['num_sides']]
        plane = planes[rows['plane']]
        if (plane['normal'] @ point - plane['dist'] <= 1.0).all():
            flags = bsp.texinfo['flags'][rows['texinfo'][rows['texinfo'] >= 0]]
            return bool((flags & (SURF_SKY | SURF_SKY2D)).any())
    return False
