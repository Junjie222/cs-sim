"""Pack a Source2Viewer CS2 world export into a cs-sim scene.glb under the 448 MiB pack limit.

usage: python pack-cs-map.py <export world.glb> <output scene.glb> [--entities default_ents.vents] [--budget-mib 250]

- Drops TANGENT attributes (the renderer derives normal-map frames; lightmapped surfaces ignore them).
- Drops UV sets above TEXCOORD_0 that no material samples. With --keep-lightmap-uv, the last UV set of a
  primitive with two or more becomes TEXCOORD_1, stored as 16-bit normalized values, when its coordinates
  all lie in 0..1: Source2Viewer writes the baked-lighting atlas coordinates there (TEXCOORD_2 on surfaces
  with a second texture mapping). Also stores normals as normalized 8-bit vectors (KHR_mesh_quantization),
  which cuts large maps by ~25%.
- Stores indices as 16-bit values wherever a primitive has fewer than 65536 vertices.
- Drops exporter-specific attributes (_TEXCOORD_4 vertex paint, _COLOR_0) the app does not read; the paint stays
  only on two-layer csgo_lightmappedgeneric blends.
- Embeds every exported texture. Opaque colour maps become JPEG; normal, occlusion and other data maps
  are downscaled to 1024 and re-encoded. If the scene is still too large, colour maps step down to 4096, 2048,
  then 1024 and finally 512, and data maps to 512, 256 and 128.
"""
import argparse
import hashlib
import io
import json
import struct
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from PIL import Image, ImageFile

Image.MAX_IMAGE_PIXELS = None
parser = argparse.ArgumentParser()
parser.add_argument('source', type=Path)
parser.add_argument('target', type=Path)
parser.add_argument('--budget-mib', type=float, default=440)
parser.add_argument('--entities', type=Path, help='decompiled default_ents.vents; hides disabled brushes and doors')
parser.add_argument('--keep-lightmap-uv', action='store_true', help='keep baked-lighting atlas coordinates (TEXCOORD_1)')
parser.add_argument('--float-normals', action='store_true', help='keep 32-bit normals instead of 8-bit quantized ones')
parser.add_argument('--cache', type=Path, help='folder for the encoded textures: a pack that was stopped goes on from there')
args = parser.parse_args()

payload = args.source.read_bytes()
assert payload[:4] == b'glTF' and struct.unpack_from('<I', payload, 4)[0] == 2
json_size = struct.unpack_from('<I', payload, 12)[0]
doc = json.loads(payload[20:20 + json_size])
bin_start = 20 + json_size + 8
binary = memoryview(payload)[bin_start:]
del payload
folder = args.source.parent

# 0. Entities a competitive round never shows: func_brush / func_nav_blocker / func_clip_vphysics / prop_dynamic
# entities that start disabled (Wingman 2v2 barriers, Retakes blockers, and inactive prop variants) and rotating
# doors, which open on use, are exported closed and would wall off routes.
removed_nodes = 0
if args.entities:
    import math
    from map_entities import metres, parse_entities, vector
    hidden_models = set()
    hidden_instances = []
    for entity in parse_entities(args.entities.read_text(encoding='utf-8', errors='replace')):
        classname, model = entity['classname'], entity.get('model')
        if not isinstance(model, str) or not model:
            continue
        disabled = entity.get('StartDisabled') is True
        stem = Path(model).stem.lower()
        if (classname in ('func_brush', 'func_nav_blocker', 'func_clip_vphysics') and disabled) or classname == 'prop_door_rotating':
            hidden_models.add(stem)
        elif classname in ('prop_dynamic', 'prop_dynamic_override') and disabled:
            hidden_instances.append((stem, metres(vector(entity, 'origin'))))
    unmatched = list(range(len(hidden_instances)))
    removed_props = 0
    for node in doc['nodes']:
        stem = node.get('name', '').split('.', 1)[0].lower()
        if stem in hidden_models:
            node.pop('mesh', None)
            node.pop('children', None)
            removed_nodes += 1
            continue
        if unmatched:
            pos = node.get('translation')
            if pos is None and 'matrix' in node:
                pos = node['matrix'][12:15]
            if pos is not None:
                for idx in unmatched:
                    dstem, dpos = hidden_instances[idx]
                    if stem == dstem and math.dist(pos, dpos) <= 0.05:
                        node.pop('mesh', None)
                        node.pop('children', None)
                        removed_nodes += 1
                        removed_props += 1
                        unmatched.remove(idx)
                        break
    print(f'hid {removed_nodes} nodes ({removed_props}/{len(hidden_instances)} disabled props, '
          f'{len(hidden_models)} disabled brush/door models): {sorted(hidden_models)}')

# 1. Drop tangents.
for mesh in doc['meshes']:
    for primitive in mesh['primitives']:
        primitive['attributes'].pop('TANGENT', None)

# 1b. Source2Viewer writes each aggregate fragment as an index range into the whole aggregate's vertex
# buffer. Give every such primitive its own compact vertex set, so its bounds (collision, culling and
# batching) cover only the fragment instead of the whole map.
import numpy as np

COMPONENTS = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4, 'MAT4': 16}
DTYPES = {5120: np.int8, 5121: np.uint8, 5122: np.int16, 5123: np.uint16, 5125: np.uint32, 5126: np.float32}
extra = bytearray()
extra_base = len(binary)


def read_accessor(index):
    accessor = doc['accessors'][index]
    view = doc['bufferViews'][accessor['bufferView']]
    dtype = np.dtype(DTYPES[accessor['componentType']])
    width = COMPONENTS[accessor['type']]
    stride = view.get('byteStride', 0) or dtype.itemsize * width
    start = view.get('byteOffset', 0) + accessor.get('byteOffset', 0)
    count = accessor['count']
    raw = np.frombuffer(binary, dtype=np.uint8, count=stride * (count - 1) + dtype.itemsize * width, offset=start)
    rows = np.lib.stride_tricks.as_strided(raw, shape=(count, dtype.itemsize * width), strides=(stride, 1))
    return np.ascontiguousarray(rows).view(dtype).reshape(count, width)


def write_accessor(template, array):
    global extra
    data = np.ascontiguousarray(array).tobytes()
    while len(extra) % 4:
        extra.append(0)
    doc['bufferViews'].append({'buffer': 0, 'byteOffset': extra_base + len(extra), 'byteLength': len(data)})
    extra.extend(data)
    accessor = {k: v for k, v in template.items() if k not in ('bufferView', 'byteOffset', 'min', 'max', 'sparse')}
    accessor['bufferView'] = len(doc['bufferViews']) - 1
    accessor['count'] = int(array.shape[0])
    if template['type'] in ('VEC3',) and template.get('componentType') == 5126 and 'min' in template:
        accessor['min'] = array.min(axis=0).astype(float).tolist()
        accessor['max'] = array.max(axis=0).astype(float).tolist()
    doc['accessors'].append(accessor)
    return len(doc['accessors']) - 1


compacted = 0
for mesh in doc['meshes']:
    for primitive in mesh['primitives']:
        if 'indices' not in primitive or 'POSITION' not in primitive['attributes']:
            continue
        vertex_count = doc['accessors'][primitive['attributes']['POSITION']]['count']
        indices = read_accessor(primitive['indices']).reshape(-1).astype(np.int64)
        used = np.unique(indices)
        if len(used) >= vertex_count * 0.9:
            continue
        remap = np.full(vertex_count, -1, dtype=np.int64)
        remap[used] = np.arange(len(used))
        for name, index in list(primitive['attributes'].items()):
            primitive['attributes'][name] = write_accessor(doc['accessors'][index], read_accessor(index)[used])
        new_indices = remap[indices].astype(np.uint16 if len(used) < 65536 else np.uint32)
        template = dict(doc['accessors'][primitive['indices']])
        template['componentType'] = 5123 if new_indices.dtype == np.uint16 else 5125
        primitive['indices'] = write_accessor(template, new_indices.reshape(-1, 1))
        compacted += 1
if extra:
    binary = memoryview(bytes(binary) + bytes(extra))
print(f'compacted {compacted} fragment primitives (+{len(extra) / 1024 ** 2:.1f} MiB before pruning)')

# 1c. UV sets no material reads.
sampled_sets = {0}


def collect_uv_sets(value):
    if isinstance(value, dict):
        if isinstance(value.get('texCoord'), int):
            sampled_sets.add(value['texCoord'])
        for field in value.values():
            collect_uv_sets(field)
    elif isinstance(value, list):
        for item in value:
            collect_uv_sets(item)


collect_uv_sets(doc['materials'])
dropped_sets = set()
extra = bytearray()
extra_base = len(binary)
lightmap_uvs = {}


def lightmap_uv(index):
    """The accessor as 16-bit normalized atlas coordinates, or None when it is not an atlas mapping."""
    global extra
    if index not in lightmap_uvs:
        lightmap_uvs[index] = None
        values = read_accessor(index).astype(np.float32)
        if values.size and values.shape[1] == 2 and values.min() >= -1e-4 and values.max() <= 1 + 1e-4:
            data = np.clip(np.round(values * 65535), 0, 65535).astype(np.uint16).tobytes()
            while len(extra) % 4:
                extra.append(0)
            doc['bufferViews'].append({'buffer': 0, 'byteOffset': extra_base + len(extra), 'byteLength': len(data),
                                       'byteStride': 4, 'target': 34962})
            extra.extend(data)
            doc['accessors'].append({'bufferView': len(doc['bufferViews']) - 1, 'componentType': 5123,
                                     'normalized': True, 'count': int(values.shape[0]), 'type': 'VEC2'})
            lightmap_uvs[index] = len(doc['accessors']) - 1
    return lightmap_uvs[index]


for mesh in doc['meshes']:
    for primitive in mesh['primitives']:
        uv_sets = sorted(int(name.split('_')[1]) for name in primitive['attributes'] if name.startswith('TEXCOORD_'))
        # Source2Viewer writes the baked-lighting atlas coordinates as the last UV set. On world surfaces with
        # a second texture mapping (most csgo_environment geometry) that is TEXCOORD_2, not TEXCOORD_1.
        atlas = None
        if args.keep_lightmap_uv and len(uv_sets) >= 2 and uv_sets[-1] not in sampled_sets:
            atlas = lightmap_uv(primitive['attributes'][f'TEXCOORD_{uv_sets[-1]}'])
        for number in uv_sets:
            if number not in sampled_sets:
                primitive['attributes'].pop(f'TEXCOORD_{number}')
                dropped_sets.add(f'TEXCOORD_{number}')
        if atlas is not None:
            if 1 in sampled_sets:
                raise SystemExit('A material samples TEXCOORD_1, which baked lighting needs.')
            primitive['attributes']['TEXCOORD_1'] = atlas
if extra:
    binary = memoryview(bytes(binary) + bytes(extra))
print(f'dropped unsampled UV sets: {sorted(dropped_sets)}')


# 1c2. Exporter-specific attributes the app does not read. Only two-layer csgo_lightmappedgeneric blends
# (F_LAYERS) use the vertex paint in _TEXCOORD_4; on csgo_environment(_blend) maps it is dead weight.
def paints_layers(primitive):
    material = doc['materials'][primitive['material']] if 'material' in primitive else {}
    vmat = (material.get('extras') or {}).get('vmat') or {}
    return vmat.get('ShaderName') == 'csgo_lightmappedgeneric.vfx' and (vmat.get('IntParams') or {}).get('F_LAYERS') == 1


dropped_custom = set()
for mesh in doc['meshes']:
    for primitive in mesh['primitives']:
        for name in list(primitive['attributes']):
            if name.startswith('_') and not (name == '_TEXCOORD_4' and paints_layers(primitive)):
                primitive['attributes'].pop(name)
                dropped_custom.add(name)
print(f'dropped unread exporter attributes: {sorted(dropped_custom)}')
if args.keep_lightmap_uv:
    kept = sum(1 for mesh in doc['meshes'] for primitive in mesh['primitives']
               if primitive['attributes'].get('TEXCOORD_1') in set(v for v in lightmap_uvs.values() if v is not None))
    print(f'kept baked-lighting coordinates on {kept} primitives')

# 1d. 8-bit normals, padded to 4-byte vertices as glTF requires.
if not args.float_normals:
    extra = bytearray()
    extra_base = len(binary)
    quantized = {}
    for mesh in doc['meshes']:
        for primitive in mesh['primitives']:
            index = primitive['attributes'].get('NORMAL')
            if index is None:
                continue
            if index not in quantized:
                accessor = doc['accessors'][index]
                if accessor['componentType'] != 5126 or accessor['type'] != 'VEC3':
                    quantized[index] = index
                    continue
                values = read_accessor(index).astype(np.float32)
                length = np.linalg.norm(values, axis=1, keepdims=True)
                values = np.divide(values, length, out=np.zeros_like(values), where=length > 1e-8)
                packed = np.zeros((values.shape[0], 4), dtype=np.int8)
                packed[:, :3] = np.clip(np.round(values * 127), -127, 127).astype(np.int8)
                data = packed.tobytes()
                while len(extra) % 4:
                    extra.append(0)
                doc['bufferViews'].append({'buffer': 0, 'byteOffset': extra_base + len(extra), 'byteLength': len(data),
                                           'byteStride': 4, 'target': 34962})
                extra.extend(data)
                doc['accessors'].append({'bufferView': len(doc['bufferViews']) - 1, 'componentType': 5120,
                                         'normalized': True, 'count': int(values.shape[0]), 'type': 'VEC3'})
                quantized[index] = len(doc['accessors']) - 1
            primitive['attributes']['NORMAL'] = quantized[index]
    if extra:
        binary = memoryview(bytes(binary) + bytes(extra))
        for name in ('extensionsUsed', 'extensionsRequired'):
            doc.setdefault(name, [])
            if 'KHR_mesh_quantization' not in doc[name]:
                doc[name].append('KHR_mesh_quantization')
    print(f'quantized {sum(1 for k, v in quantized.items() if k != v)} normal sets to 8 bits')

# 1e. 16-bit indices wherever the primitive's vertices allow it.
extra = bytearray()
extra_base = len(binary)
narrowed = {}
for mesh in doc['meshes']:
    for primitive in mesh['primitives']:
        index = primitive.get('indices')
        if index is None or doc['accessors'][index]['componentType'] != 5125:
            continue
        if index not in narrowed:
            values = read_accessor(index).reshape(-1)
            if values.size and int(values.max()) >= 65535:
                narrowed[index] = index
                continue
            data = values.astype(np.uint16).tobytes()
            while len(extra) % 4:
                extra.append(0)
            doc['bufferViews'].append({'buffer': 0, 'byteOffset': extra_base + len(extra), 'byteLength': len(data), 'target': 34963})
            extra.extend(data)
            accessor = {k: v for k, v in doc['accessors'][index].items() if k not in ('bufferView', 'byteOffset', 'min', 'max', 'sparse')}
            accessor.update(bufferView=len(doc['bufferViews']) - 1, componentType=5123)
            doc['accessors'].append(accessor)
            narrowed[index] = len(doc['accessors']) - 1
        primitive['indices'] = narrowed[index]
if extra:
    binary = memoryview(bytes(binary) + bytes(extra))
print(f'narrowed {sum(1 for k, v in narrowed.items() if k != v)} index sets to 16 bits')

# 2. Find which accessors and buffer views geometry still needs.
used_accessors = set()
for mesh in doc['meshes']:
    for primitive in mesh['primitives']:
        used_accessors.update(primitive['attributes'].values())
        if 'indices' in primitive:
            used_accessors.add(primitive['indices'])
        for target in primitive.get('targets', []):
            used_accessors.update(target.values())
for skin in doc.get('skins', []):
    if 'inverseBindMatrices' in skin:
        used_accessors.add(skin['inverseBindMatrices'])
for animation in doc.get('animations', []):
    for sampler in animation['samplers']:
        used_accessors.update((sampler['input'], sampler['output']))
accessor_map = {old: new for new, old in enumerate(sorted(used_accessors))}
accessors = [doc['accessors'][old] for old in sorted(used_accessors)]
geometry_views = sorted({a['bufferView'] for a in accessors if 'bufferView' in a})

# 3. Texture roles.
roles = {}


def collect(value):
    if isinstance(value, dict):
        for key, field in value.items():
            if key.endswith('Texture') and isinstance(field, dict) and isinstance(field.get('index'), int):
                source = doc['textures'][field['index']].get('source')
                if source is not None:
                    roles.setdefault(source, set()).add(key)
            else:
                collect(field)
    elif isinstance(value, list):
        for item in value:
            collect(item)


collect(doc['materials'])
def source_bytes(index):
    """An image as exported. Read when it is needed: a map's textures together are up to 3 GB."""
    image = doc['images'][index]
    if 'uri' in image:
        return (folder / image['uri']).read_bytes()
    view = doc['bufferViews'][image['bufferView']]
    start = view.get('byteOffset', 0)
    return bytes(binary[start:start + view['byteLength']])


def view_bytes(index):
    view = doc['bufferViews'][index]
    start = view.get('byteOffset', 0)
    return bytes(binary[start:start + view['byteLength']])


# The vertex data still needed; the rest of the export makes room for the textures.
geometry = [view_bytes(index) for index in geometry_views]
if all('uri' in image for image in doc['images']):
    binary = None


def shows_colour(index):
    kind = roles.get(index, set())
    return 'baseColorTexture' in kind or 'emissiveTexture' in kind or not kind


def encode(index, colour_limit, data_limit):
    data = source_bytes(index)
    is_colour = shows_colour(index)
    with Image.open(io.BytesIO(data)) as image:
        image.load()
        alpha = 'A' in image.getbands() and image.getchannel('A').getextrema() != (255, 255)
        limit = colour_limit if is_colour else data_limit
        if max(image.size) > limit:
            scale = limit / max(image.size)
            image = image.resize((max(1, round(image.width * scale)), max(1, round(image.height * scale))), Image.LANCZOS)
        out = io.BytesIO()
        if alpha:
            image.save(out, format='PNG', optimize=True)
            mime = 'image/png'
        else:
            # An optimized JPEG is written in one block, which must hold the whole encoded image (8K textures
            # overflow Pillow's default); a plain baseline encode is the fallback.
            ImageFile.MAXBLOCK = max(ImageFile.MAXBLOCK, image.width * image.height * 4)
            rgb = image.convert('RGB')
            options = dict(format='JPEG', quality=92 if is_colour else 88, subsampling=0)
            try:
                rgb.save(out, optimize=True, **options)
            except OSError:
                out = io.BytesIO()
                rgb.save(out, **options)
            mime = 'image/jpeg'
    encoded = out.getvalue()
    if len(encoded) >= len(data) and limit >= 8192 and data[:8] == b'\x89PNG\r\n\x1a\n':
        return data, 'image/png'
    return encoded, mime


def encode_cached(index, colour_limit, data_limit):
    """encode(), kept in the cache folder under the image's name, size and time and the size limit it was made for."""
    image = doc['images'][index]
    if not args.cache or 'uri' not in image:
        return encode(index, colour_limit, data_limit)
    source = (folder / image['uri']).stat()
    is_colour = shows_colour(index)
    key = f"{image['uri']}|{source.st_size}|{source.st_mtime_ns}|{is_colour}|{colour_limit if is_colour else data_limit}"
    stem = args.cache / hashlib.sha256(key.encode('utf-8')).hexdigest()[:32]
    for suffix, mime in (('.jpg', 'image/jpeg'), ('.png', 'image/png')):
        if stem.with_suffix(suffix).is_file():
            return stem.with_suffix(suffix).read_bytes(), mime
    data, mime = encode(index, colour_limit, data_limit)
    staging = stem.with_name(f'{stem.name}-{index}.staging')
    staging.write_bytes(data)
    staging.replace(stem.with_suffix('.png' if mime == 'image/png' else '.jpg'))
    return data, mime


if args.cache:
    args.cache.mkdir(parents=True, exist_ok=True)
geometry_bytes = sum(len(data) for data in geometry)
budget = args.budget_mib * 1024 ** 2
attempts = [(8192, 1024), (4096, 1024), (2048, 1024), (2048, 512), (1024, 512), (1024, 256), (512, 256), (512, 128)]
encoded_at = {}  # (image, size limit): what a smaller attempt keeps of the one before
for colour_limit, data_limit in attempts:
    limits = {index: colour_limit if shows_colour(index) else data_limit for index in range(len(doc['images']))}
    encoded_at = {key: value for key, value in encoded_at.items() if limits[key[0]] == key[1]}
    missing = [index for index in limits if (index, limits[index]) not in encoded_at]
    # Data maps first: the next attempt keeps them. A total over the budget only grows, so the rest is not encoded then.
    missing.sort(key=shows_colour)
    total = geometry_bytes + sum(len(data) for data, _ in encoded_at.values()) + 4 * 1024 ** 2
    # Pillow encodes outside the interpreter lock; more workers would mostly cost memory (an 8K texture is 256 MB).
    with ThreadPoolExecutor(4) as pool:
        waiting = {index: pool.submit(encode_cached, index, colour_limit, data_limit) for index in missing}
        for index, future in waiting.items():
            if total > budget:
                pool.shutdown(cancel_futures=True)
                break
            encoded_at[index, limits[index]] = future.result()
            total += len(encoded_at[index, limits[index]][0])
    if total > budget:
        print(f'colour<= {colour_limit}, data<= {data_limit}: over the budget', flush=True)
        continue
    images = {index: encoded_at[index, limits[index]] for index in limits}
    total = geometry_bytes + sum(len(data) for data, _ in images.values()) + 4 * 1024 ** 2
    print(f'colour<= {colour_limit}, data<= {data_limit}: {total / 1024 ** 2:.1f} MiB')
    if total <= budget:
        break
else:
    raise SystemExit('Scene does not fit the pack budget.')

# 4. Rebuild the binary chunk: geometry views first, then images.
chunks = []
offset = 0
views = []
view_map = {}


def append(data):
    global offset
    start = offset
    chunks.append(bytes(data))
    padding = (-len(data)) % 4
    if padding:
        chunks.append(b'\0' * padding)
    offset += len(data) + padding
    return start


for position, old in enumerate(geometry_views):
    view = dict(doc['bufferViews'][old])
    view['byteOffset'] = append(geometry[position])
    view['buffer'] = 0
    view_map[old] = len(views)
    views.append(view)
for accessor in accessors:
    if 'bufferView' in accessor:
        accessor['bufferView'] = view_map[accessor['bufferView']]
for index, image in enumerate(doc['images']):
    data, mime = images[index]
    views.append({'buffer': 0, 'byteOffset': append(data), 'byteLength': len(data)})
    image.pop('uri', None)
    image['bufferView'] = len(views) - 1
    image['mimeType'] = mime


def remap(primitive):
    primitive['attributes'] = {k: accessor_map[v] for k, v in primitive['attributes'].items()}
    if 'indices' in primitive:
        primitive['indices'] = accessor_map[primitive['indices']]
    if 'targets' in primitive:
        primitive['targets'] = [{k: accessor_map[v] for k, v in t.items()} for t in primitive['targets']]


for mesh in doc['meshes']:
    for primitive in mesh['primitives']:
        remap(primitive)
for skin in doc.get('skins', []):
    if 'inverseBindMatrices' in skin:
        skin['inverseBindMatrices'] = accessor_map[skin['inverseBindMatrices']]
for animation in doc.get('animations', []):
    for sampler in animation['samplers']:
        sampler['input'] = accessor_map[sampler['input']]
        sampler['output'] = accessor_map[sampler['output']]
doc['accessors'] = accessors
doc['bufferViews'] = views
doc['buffers'] = [{'byteLength': offset}]
meta = json.dumps(doc, separators=(',', ':')).encode('utf8')
meta += b' ' * ((-len(meta)) % 4)
total = 12 + 8 + len(meta) + 8 + offset
assert total <= 448 * 1024 ** 2, total
args.target.parent.mkdir(parents=True, exist_ok=True)
with args.target.open('xb') as file:
    file.write(struct.pack('<4sII', b'glTF', 2, total))
    file.write(struct.pack('<I4s', len(meta), b'JSON'))
    file.write(meta)
    file.write(struct.pack('<I4s', offset, b'BIN\0'))
    for chunk in chunks:
        file.write(chunk)
print(f'Wrote {args.target} ({total / 1024 ** 2:.1f} MiB, {len(images)} images)')
