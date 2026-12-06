"""Extract climbable ladder surfaces from a CS2 world_physics PHYS dump (Source2Viewer -b PHYS).

CS2 marks ladders with the "ladder" surface property (toolsladder), stored as a hash in
m_surfacePropertyHashes. Each collision shape block opens with its attribute and surface property
indices, followed by its m_Mesh or m_Hull payload. Ladder shapes are split into connected pieces,
pieces stacked on the same line are joined, and pieces at least 48 units tall and at most 40 units
thick are ladders (flat pieces would be stair clips).
Prints a JSON list of {min, max} boxes converted to the scene frame (metres, three.js = Source (y, z, x)).
usage: python extract-physics-ladders.py <physics-kv3.txt> > physics-ladders.json
"""
import json
import re
import struct
import sys
from pathlib import Path


def murmur2(data, seed=0x31415926):
    m, h, i = 0x5BD1E995, (seed ^ len(data)) & 0xFFFFFFFF, 0
    while len(data) - i >= 4:
        k = (int.from_bytes(data[i:i + 4], 'little') * m) & 0xFFFFFFFF
        k = ((k ^ (k >> 24)) * m) & 0xFFFFFFFF
        h = ((h * m) & 0xFFFFFFFF) ^ k
        i += 4
    rest = len(data) - i
    if rest == 3:
        h ^= data[i + 2] << 16
    if rest >= 2:
        h ^= data[i + 1] << 8
    if rest >= 1:
        h = ((h ^ data[i]) * m) & 0xFFFFFFFF
    h = ((h ^ (h >> 13)) * m) & 0xFFFFFFFF
    return h ^ (h >> 15)


LADDER = murmur2(b'ladder')
raw = Path(sys.argv[1]).read_bytes()
text = raw.decode('utf-16' if raw.startswith(b'\xff\xfe') else 'utf-8')
hashes = [int(n) for n in re.findall(r'\d+', re.search(r'm_surfacePropertyHashes =\s*\[(.*?)\]', text, re.S)[1])]
ladder_surfaces = {i for i, value in enumerate(hashes) if value == LADDER}
attributes = text.split('m_collisionAttributes', 1)[1].split('\n\t]', 1)[0]
blocks = re.findall(r'\n\t\t\{(.*?)\n\t\t\}', attributes, re.S)
ladder_attributes = {i for i, block in enumerate(blocks) if '"ladder"' in block}
shapes = text.split('m_collisionAttributes', 1)[0]


def hex_blob(segment, *names):
    for name in names:
        match = re.search(r'm_' + name + r' =\s*#\[(.*?)\]', segment, re.S)
        if match:
            return bytes.fromhex(match[1])
    return None


def bounds(points):
    return [[min(p[k] for p in points) for k in range(3)], [max(p[k] for p in points) for k in range(3)]]


pieces = []
starts = list(re.finditer(r'm_nCollisionAttributeIndex = (\d+)\n\s*m_nSurfacePropertyIndex = (\d+)\n', shapes))
for index, match in enumerate(starts):
    if int(match[1]) not in ladder_attributes and int(match[2]) not in ladder_surfaces:
        continue
    # The shape's payload follows its indices, up to the next shape.
    end = starts[index + 1].start() if index + 1 < len(starts) else len(shapes)
    segment = shapes[match.end():end]
    vertices = hex_blob(segment, 'Vertices', 'VertexPositions')
    if not vertices:
        continue
    verts = list(struct.iter_unpack('<fff', vertices))
    triangles = hex_blob(segment, 'Triangles')
    if not triangles:  # a hull is one convex piece
        pieces.append(bounds(verts))
        continue
    parent = list(range(len(verts)))

    def find(i):
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    tris = list(struct.iter_unpack('<iii', triangles))
    for a, b, c in tris:
        for u, v in ((a, b), (b, c)):
            parent[find(u)] = find(v)
    groups = {}
    for a, b, c in tris:
        groups.setdefault(find(a), set()).update((a, b, c))
    pieces.extend(bounds([verts[i] for i in members]) for members in groups.values())


def stacked(a, b):
    (alo, ahi), (blo, bhi) = a, b
    same = all(abs(alo[k] - blo[k]) < 2 and abs(ahi[k] - bhi[k]) < 2 for k in (0, 1))
    return same and blo[2] <= ahi[2] + 16 and alo[2] <= bhi[2] + 16


# Join pieces stacked on one ladder line (the same footprint, vertically within 16 units).
joined = []
for piece in pieces:
    for i, other in enumerate(joined):
        if stacked(piece, other):
            joined[i] = [[min(piece[0][k], other[0][k]) for k in range(3)], [max(piece[1][k], other[1][k]) for k in range(3)]]
            break
    else:
        joined.append(piece)


def scene(p):
    return [round(v * 0.0254, 4) for v in (p[1], p[2], p[0])]


ladders = []
for lo, hi in joined:
    size = [hi[k] - lo[k] for k in range(3)]
    if size[2] < 48 or min(size[0], size[1]) > 40:
        continue
    ladders.append({'min': scene(lo), 'max': scene(hi)})
print(json.dumps(ladders, indent=1))
