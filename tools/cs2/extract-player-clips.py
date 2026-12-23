"""Build movement-only barriers for a local prepared map from its PHYS text dump.

Usage: python tools/cs2/extract-player-clips.py physics-kv3.txt path/to/de_map
Extract box hulls, rectangular panels and optional vertical triangle strips. Never box an
entire connected mesh, which would also seal the openings between walls.
"""
import argparse
import math
import json
import re
import struct
from pathlib import Path


def blob(segment, name):
    match = re.search(r'm_' + name + r' =\s*#\[(.*?)\]', segment, re.S)
    return bytes.fromhex(match[1]) if match else None


def rectangle(points):
    lo, hi = tuple(map(min, zip(*points))), tuple(map(max, zip(*points)))
    if hi[1] - lo[1] < 2 or max(hi[0] - lo[0], hi[2] - lo[2]) < 1:
        return None
    if all(all(p[i] in (lo[i], hi[i]) for i in range(3)) for p in points):
        return lo + hi


def strips(face):
    """Slice a vertical triangle along its longest horizontal axis."""
    a, b, c = face
    area = (b[0]-a[0])*(c[2]-a[2]) - (b[2]-a[2])*(c[0]-a[0])
    axis = max((0, 2), key=lambda i: max(p[i] for p in face) - min(p[i] for p in face))
    left, mid, right = sorted(face, key=lambda p: p[axis])
    width = right[axis] - left[axis]
    if width < .05 or abs(area) > .003*width or max(p[1] for p in face)-min(p[1] for p in face) < 1:
        return
    # Bound the footprint error on diagonal faces. Keep the thin pieces
    # separate so the empty half of a slanted wall stays walkable.
    count = math.ceil(width / .18)
    for i in range(count):
        t = (i+.5) / count
        h = left[axis] + width*t
        p, q = (left, mid) if h < mid[axis] else (mid, right)
        y = p[1] + (q[1]-p[1])*(h-p[axis])/(q[axis]-p[axis])
        other = left[1] + (right[1]-left[1])*t
        if abs(y-other) < .025:
            continue
        x, z = [(left[j]+(right[j]-left[j])*i/count,
                 left[j]+(right[j]-left[j])*(i+1)/count) for j in (0, 2)]
        yield tuple(round(v, 3) for v in (min(x), min(y,other), min(z), max(x), max(y,other), max(z)))


def panels(path, detailed=False):
    raw = path.read_bytes()
    text = raw.decode('utf-16' if raw.startswith(b'\xff\xfe') else 'utf-8-sig').replace('\r', '')
    shapes, attributes = text.split('m_collisionAttributes', 1)
    blocks = re.findall(r'\n\t\t\{(.*?)\n\t\t\}', attributes.split('\n\t]', 1)[0], re.S)
    ids = {i for i, block in enumerate(blocks) if '"playerclip"' in block and '"ladder"' not in block}
    walls = set()
    for shape in shapes.split('m_nCollisionAttributeIndex = ')[1:]:
        if int(shape.split('\n', 1)[0]) not in ids:
            continue
        indices = blob(shape, 'Triangles')
        vertices = blob(shape, 'Vertices' if indices else 'VertexPositions')
        if not vertices:
            continue
        # Same coordinate system as the prepared scene and ladder volumes.
        points = [tuple(round(v * 0.0254, 3) for v in (y, z, x))
                  for x, y, z in struct.iter_unpack('<fff', vertices)]
        if not indices:
            bounds = rectangle(points) if len(points) == len(set(points)) == 8 else None
            if bounds:
                walls.add(bounds)
            continue
        groups = {}
        faces = []
        for triangle in struct.iter_unpack('<iii', indices):
            face = [points[i] for i in triangle]
            bounds = rectangle(face)
            if detailed:
                faces.append((bounds, face))
            if bounds and (bounds[0] == bounds[3] or bounds[2] == bounds[5]):
                groups.setdefault(bounds, set()).update(face)
        complete = {bounds for bounds, corners in groups.items() if len(corners) == 4}
        walls.update(complete)
        for bounds, face in faces:
            if bounds not in complete:
                walls.update(strips(face))
    return sorted(walls)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('dump', type=Path)
    parser.add_argument('pack', type=Path)
    args = parser.parse_args()
    manifest = json.loads((args.pack / 'map-manifest.json').read_text(encoding='utf-8-sig'))
    code = manifest['codename']
    walls = panels(args.dump, detailed=code in ('de_anubis', 'de_inferno'))
    # This prepared scene exposes the unfinished riverbed beyond the CT quay.
    # Join the two banks only on the scene measured in the route sweep.
    if code == 'de_anubis' and manifest['scene']['sha256'] == 'c7f53f51368fe4e4069bd4726121633120da736697541b8a1314608da4092673':
        walls.append((62.586, -7.315, -20, 62.586, 6, 9.728))
    if not walls or len(walls) > 60000:
        parser.error(f'Unexpected panel count for {code}: {len(walls)}')
    layer = dict(version=1, scene=manifest['scene']['sha256'], codename=code, walls=walls)
    target = args.pack / 'source-clips' / 'player.json'
    data = json.dumps(layer, separators=(',', ':'))
    if target.exists() and json.loads(target.read_text()) == json.loads(data):
        print(f'{code}: {len(walls)} barriers already installed')
        return
    target.parent.mkdir(exist_ok=True)
    with target.open('x') as stream:
        stream.write(data)
    print(f'{code}: installed {len(walls)} barriers')


if __name__ == '__main__':
    main()
