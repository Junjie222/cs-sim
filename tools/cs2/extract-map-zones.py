"""Read a map's gameplay zones out of its game files: bomb sites, hostages, rescue and buy zones, spawns and named places.

usage (CS2):   python extract-map-zones.py <map.vpk> <codename> <default_ents.vents> <out zones.json> --s2v <Source2Viewer-CLI.exe>
usage (CS:GO): python extract-map-zones.py <map.bsp> <codename> - <out zones.json> [--nav <map.nav>]

install-cs-map.py copies the result into the pack's source-sites/sites.json (put it at <prepared dir>/zones.json). It has:

  teams       { t, ct } spawns in priority order
  sites       bomb sites: id a/b/c, name, x y z on the floor in the middle of the bomb zone, and the zone's box
  objectives  where bots go on a map without bomb sites: the hostages, else the areas in the middle of the map
  hostages    hostage positions;  rescue  the rescue zones' boxes;  buy  { t: [box], ct: [box] }
  deathmatch  info_deathmatch_spawn points
  places      Valve's location names: { name, planes } convex hulls or { name, box }

Points and boxes are in the scene frame (metres; Source y, z, x). Planes and place boxes stay in Source units, the way
assets/scaleform/overviews/callouts.json has them.

A zone is a brush model: the compiled model's physics hulls (CS2, through Source2Viewer-CLI) or the BSP model's bounds
(CS:GO). Floors come from the map's own nav mesh, so a site's y is where a player stands and not where the brush starts.
CS2 maps name their places with env_cs_place brushes; CS:GO maps with the place names of the nav mesh.
"""
import argparse
import json
import math
import re
import struct
import subprocess
import sys
from pathlib import Path

from map_entities import metres, number, parse_entities, rotate, rotation, scene_yaw, spawn_rows, vector

SITE_NAMES = {'a': 'A Site', 'b': 'B Site', 'c': 'C Site'}
ZONE_CLASSES = ('func_bomb_target', 'func_buyzone', 'func_hostage_rescue', 'env_cs_place')
MAX_SPAWNS = 12  # a side
MIDDLE_AREAS = 3
MIDDLE_SPACING = 12.0  # metres between two middle areas


def place_label(name):
    """The readable form of a Valve place name, as scaleform-hud.mjs formatCalloutName writes it."""
    text = re.sub(r'^CT(?=[A-Z0-9])', 'CT ', name)
    text = re.sub(r'^T(?=[A-Z0-9])', 'T ', text)
    text = re.sub(r'([a-z0-9])([A-Z])', r'\1 \2', text)
    return re.sub(r'\s+', ' ', re.sub(r'([A-Z]+)([A-Z][a-z])', r'\1 \2', text)).strip()


# ---- CS2: brush models through Source2Viewer's text dump of their PHYS block ----

def hex_floats(text):
    raw = bytes.fromhex(re.sub(r'\s+', '', text))
    return struct.unpack(f'<{len(raw) // 4}f', raw)


def brush_shapes(vpk, codename, s2v):
    """{ model path: [ { 'points': [[x, y, z]], 'planes': [[nx, ny, nz, d]] } ] } of a map's entity brush models."""
    dump = subprocess.run([str(s2v), '-i', str(vpk), '-f', f'maps/{codename}/entities/', '-e', 'vmdl_c', '-b', 'PHYS'],
                          capture_output=True, text=True, encoding='utf-8', errors='replace').stdout
    shapes = {}
    for chunk in re.split(r'^\[\d+/\d+\] ', dump, flags=re.M)[1:]:
        name = chunk.split('\n', 1)[0].strip().removesuffix('_c').lower()
        rows = []
        # Each hull lists its corner positions and, after its faces, one plane per face.
        for hull in chunk.split('m_Hull = ')[1:]:
            points = re.search(r'm_VertexPositions =\s*#\[([^\]]*)\]', hull)
            planes = re.search(r'm_Faces =\s*#\[[^\]]*\]\s*m_Planes =\s*#\[([^\]]*)\]', hull)
            if not points:
                continue
            values = hex_floats(points[1])
            faces = hex_floats(planes[1]) if planes else ()
            rows.append({'points': [list(values[i:i + 3]) for i in range(0, len(values) - 2, 3)],
                         'planes': [list(faces[i:i + 4]) for i in range(0, len(faces) - 3, 4)]})
        # A zone cut from a mesh has no hull; its bounds stand in.
        for low, high in re.findall(r'm_Mesh =.*?m_vMin = \[([^\]]*)\].*?m_vMax = \[([^\]]*)\]', chunk, re.S):
            rows.append(box_shape([float(v) for v in low.split(',')], [float(v) for v in high.split(',')]))
        if rows:
            shapes[name] = rows
    return shapes


def box_shape(low, high):
    planes = []
    for axis in range(3):
        for sign, bound in ((1, high[axis]), (-1, -low[axis])):
            planes.append([sign if i == axis else 0 for i in range(3)] + [bound])
    return {'points': [[(low, high)[x][0], (low, high)[y][1], (low, high)[z][2]] for x in (0, 1) for y in (0, 1) for z in (0, 1)],
            'planes': planes}


def placed_shapes(entity, shapes):
    """The entity's hulls in world space (Source units)."""
    rows = shapes.get(str(entity.get('model', '')).lower())
    if not rows:
        return []
    turn, origin = rotation(vector(entity, 'angles')), vector(entity, 'origin')
    placed = []
    for row in rows:
        points = [[a + b for a, b in zip(rotate(turn, point), origin)] for point in row['points']]
        planes = []
        for nx, ny, nz, distance in row['planes']:
            normal = rotate(turn, [nx, ny, nz])
            planes.append([*normal, distance + sum(a * b for a, b in zip(normal, origin))])
        placed.append({'points': points, 'planes': planes})
    return placed


def bounds(shapes):
    points = [point for shape in shapes for point in shape['points']]
    return [min(p[i] for p in points) for i in range(3)], [max(p[i] for p in points) for i in range(3)]


# ---- the nav mesh ----

def cs2_nav_polygons(data):
    """The walkable polygons of a CS2 .nav (versions 31 and up), each a list of [x, y, z]."""
    if data is None or len(data) < 64 or struct.unpack_from('<I', data)[0] != 0xFEEDFACE:
        return []

    def read(at):
        """The corner table and polygon list that start at this offset, or None when they do not."""
        count = struct.unpack_from('<I', data, at)[0]
        after = at + 4 + count * 12
        if not 16 <= count <= 1_000_000 or after + 4 > len(data):
            return None
        corners = struct.unpack_from(f'<{count * 3}f', data, at + 4)
        if not all(math.isfinite(v) and abs(v) < 65536 for v in corners):
            return None
        total = struct.unpack_from('<I', data, after)[0]
        if not 8 <= total <= 1_000_000:
            return None
        # Version 35 added a word after each polygon.
        for extra in (4, 0):
            cursor, polygons = after + 4, []
            while len(polygons) < total and cursor < len(data):
                size = data[cursor]
                if not 3 <= size <= 64 or cursor + 1 + 4 * size > len(data):
                    break
                indices = struct.unpack_from(f'<{size}I', data, cursor + 1)
                if max(indices) >= count:
                    break
                polygons.append([list(corners[3 * i:3 * i + 3]) for i in indices])
                cursor += 1 + 4 * size + extra
            if len(polygons) == total:
                return polygons
        return None

    # The table follows the header; since version 36 a key-value block sits in between.
    for at in (16, 145):
        if found := read(at):
            return found
    for at in range(16, len(data) - 64):
        # Cheap rejection first: a plausible count and a plausible first corner.
        count = struct.unpack_from('<I', data, at)[0]
        if 64 <= count <= 400_000 and at + 8 + count * 12 < len(data) and (found := read(at)):
            return found
    return []


def csgo_nav_areas(data):
    """The areas of a CS:GO .nav (version 16): [(place name or '', [four corners as x, y, z])]."""
    if data is None or len(data) < 24 or struct.unpack_from('<I', data)[0] != 0xFEEDFACE:
        return []
    version, _, _ = struct.unpack_from('<III', data, 4)
    if version != 16:
        return []
    offset = 17  # magic, version, sub-version, BSP size, "analyzed" flag

    def take(layout):
        nonlocal offset
        values = struct.unpack_from('<' + layout, data, offset)
        offset += struct.calcsize('<' + layout)
        return values

    def skip_list(count_layout, row_bytes):
        nonlocal offset
        rows = take(count_layout)[0]
        offset += rows * row_bytes

    names = ['']
    for _ in range(take('H')[0]):
        length = take('H')[0]
        names.append(data[offset:offset + length].split(b'\0')[0].decode('latin1'))
        offset += length
    take('B')  # unnamed areas exist
    areas = []
    for _ in range(take('I')[0]):
        take('II')
        x0, y0, z0, x1, y1, z1, north_east, south_west = take('8f')
        for _ in range(4):
            skip_list('I', 4)  # connections
        skip_list('B', 17)  # hiding spots
        for _ in range(take('I')[0]):  # encounter paths
            take('IBIB')
            skip_list('B', 5)
        place = take('H')[0]
        for _ in range(2):
            skip_list('I', 4)  # ladders
        take('2f4f')
        skip_list('I', 5)  # visible areas
        take('I')
        skip_list('B', 14)
        areas.append((names[place] if place < len(names) else '',
                      [[x0, y0, z0], [x1, y0, north_east], [x1, y1, z1], [x0, y1, south_west]]))
    return areas


def floor_at(polygons, x, y, low, high):
    """The walkable height nearest to a point, among the floors between two heights; None when there is none near it."""
    best = None
    for polygon in polygons:
        height = sum(p[2] for p in polygon) / len(polygon)
        if not low <= height <= high:
            continue
        # Distance from the point to the polygon in plan: 0 inside.
        inside, distance = False, math.inf
        for (ax, ay, _), (bx, by, _) in zip(polygon, polygon[1:] + polygon[:1]):
            if (ay > y) != (by > y) and x < (bx - ax) * (y - ay) / (by - ay) + ax:
                inside = not inside
            length = (bx - ax) ** 2 + (by - ay) ** 2
            t = max(0, min(1, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / length)) if length else 0
            distance = min(distance, math.hypot(x - ax - t * (bx - ax), y - ay - t * (by - ay)))
        distance = 0 if inside else distance
        # Two floors under one point: the lower one is the bomb zone's own.
        if best is None or (distance, height) < best:
            best = (distance, height)
    return best and best[1] if best and best[0] < 400 else None


# ---- the zones ----

def scene_box(low, high):
    return {'min': metres(low), 'max': metres(high)}


def flat_distance(a, b):
    return math.hypot(a['x'] - b['x'], a['z'] - b['z'])


def centroid(points):
    return {axis: sum(p[axis] for p in points) / len(points) for axis in 'xyz'}


def place_of(places, point):
    """The name of the place a point in Source units is in."""
    for place in places:
        if 'planes' in place and place['planes'] and all(sum(n * v for n, v in zip(plane, point)) <= plane[3] + 1 for plane in place['planes']):
            return place['name']
        if 'box' in place and all(place['box'][i] - 1 <= point[i] <= place['box'][i + 3] + 1 for i in range(3)):
            return place['name']
    return ''


def source_point(point):
    return [point['z'] / 0.0254, point['x'] / 0.0254, point['y'] / 0.0254]


def scene_point(point):
    x, y, z = metres(point)
    return {'x': x, 'y': y, 'z': z}


def clusters(points, reach):
    """Groups of points closer than `reach` metres to a member of the group."""
    groups = []
    for point in points:
        near = [group for group in groups if any(flat_distance(point, other) < reach and abs(point['y'] - other['y']) < 3 for other in group)]
        merged = [point, *(p for group in near for p in group)]
        groups = [group for group in groups if group not in near] + [merged]
    return groups


def objectives_for(hostages, places, polygons, spawns, deathmatch):
    """Up to three places worth holding on a map without bomb sites, best first."""
    rows, used = [], {}

    def numbered(name):
        used[name] = used.get(name, 0) + 1
        return name if used[name] == 1 else f'{name} {used[name]}'

    for group in sorted(clusters(hostages, 9), key=len, reverse=True)[:MIDDLE_AREAS]:
        middle = min(group, key=lambda p: sum(flat_distance(p, q) for q in group))
        name = place_of(places, source_point({**middle, 'y': middle['y'] + 0.5}))
        rows.append({'name': numbered(f'Hostages ({place_label(name)})' if name else 'Hostages'), 'kind': 'hostage',
                     **{k: middle[k] for k in 'xyz'}})
    if len(rows) >= 2:
        return rows
    # The middle of the map: named places both teams reach at about the same distance, else open floor.
    homes = [centroid(rows_) for rows_ in spawns if rows_]
    if len(homes) < 2:
        return rows
    apart = max(1.0, flat_distance(*homes))
    candidates = []
    for place in places:
        if re.search('spawn', place['name'], re.I):
            continue
        low, high = place_bounds(place)
        middle = [(low[0] + high[0]) / 2, (low[1] + high[1]) / 2]
        floor = floor_at(polygons, *middle, low[2] - 40, high[2])
        if floor is not None:
            candidates.append((place_label(place['name']), scene_point([*middle, floor])))
    if not candidates:
        candidates = [('Middle', point) for point in deathmatch]
    if not candidates:
        for polygon in polygons:
            corners = [scene_point(p) for p in polygon]
            candidates.append(('Middle', centroid(corners)))
    scored = []
    for name, point in candidates:
        to_t, to_ct = (flat_distance(point, home) for home in homes)
        # Even between the teams, not far off to the side, and a place called middle first.
        score = abs(to_t - to_ct) / apart + 0.35 * max(0, (to_t + to_ct) / apart - 1.6) - (0.35 if re.search(r'\bmid', name, re.I) else 0)
        if min(to_t, to_ct) > min(10, apart * 0.25):
            scored.append((score, name, point))
    for score, name, point in sorted(scored, key=lambda row: row[0]):
        if len(rows) >= MIDDLE_AREAS or (rows and score > 0.9):
            break
        if any(flat_distance(point, row) < MIDDLE_SPACING for row in rows):
            continue
        rows.append({'name': numbered(name), 'kind': 'area', **{k: round(point[k], 4) for k in 'xyz'}})
    return rows


def place_bounds(place):
    return place['bounds'] if 'bounds' in place else (place['box'][:3], place['box'][3:])


def merged_boxes(areas, height=96, below=24):
    """The named areas of a CS:GO nav mesh as few boxes per place: neighbours that share a whole side are joined."""
    by_place = {}
    for name, corners in areas:
        if not name:
            continue
        xs, ys, zs = zip(*corners)
        by_place.setdefault(name, []).append([min(xs), min(ys), min(zs), max(xs), max(ys), max(zs)])
    rows = []
    for name, boxes in by_place.items():
        joined = True
        while joined:
            joined = False
            for i, a in enumerate(boxes):
                for j in range(len(boxes) - 1, i, -1):
                    b = boxes[j]
                    if min(abs(a[2] - b[2]), abs(a[5] - b[5])) > 40 or max(a[5], b[5]) - min(a[2], b[2]) > 160:
                        continue
                    for axis in (0, 1):
                        other = 1 - axis
                        if abs(a[other] - b[other]) < 1 and abs(a[other + 3] - b[other + 3]) < 1 and \
                                (abs(a[axis + 3] - b[axis]) < 1 or abs(b[axis + 3] - a[axis]) < 1):
                            a[:] = [min(a[k], b[k]) for k in range(3)] + [max(a[k], b[k]) for k in range(3, 6)]
                            boxes.pop(j)
                            joined = True
                            break
        for box in boxes:
            rows.append({'name': name, 'box': [round(v) for v in (*box[:2], box[2] - below, *box[3:5], box[5] + height)]})
    return rows


def build_zones(codename, entities, shapes_of, polygons, places):
    """shapes_of(entity) gives a brush entity's world-space hulls."""
    spawns = {side: [point for _, point in sorted(rows, key=lambda row: row[0])] for side, rows in spawn_rows(entities).items()}
    homes = {side: centroid(spawns[side]) for side in ('t', 'ct') if spawns[side]}
    targets, buy, rescue = [], {'t': [], 'ct': []}, []
    for entity in entities:
        kind = entity['classname']
        if kind not in ZONE_CLASSES or kind == 'env_cs_place':
            continue
        # Wingman brings its own buy zones; a competitive round keeps them off.
        if '2v2' in str(entity.get('targetname', '')) or entity.get('StartDisabled') is True:
            continue
        shapes = shapes_of(entity)
        if not shapes:
            print(f'{codename}: {kind} {entity.get("model")} has no shape; skipped', file=sys.stderr)
            continue
        low, high = bounds(shapes)
        box = scene_box(low, high)
        if kind == 'func_bomb_target':
            middle = [(low[0] + high[0]) / 2, (low[1] + high[1]) / 2]
            floor = floor_at(polygons, *middle, low[2] - 48, high[2])
            targets.append((int(number(entity, 'bomb_site_designation', len(targets))),
                            {**scene_point([*middle, low[2] if floor is None else floor]), 'box': box}))
        elif kind == 'func_hostage_rescue':
            rescue.append(box)
        else:
            team = {2: 't', 3: 'ct'}.get(int(number(entity, 'TeamNum')))
            middle = {axis: (box['min'][i] + box['max'][i]) / 2 for i, axis in enumerate('xyz')}
            # A zone for either team belongs to the side that spawns next to it.
            if team is None and len(homes) == 2:
                team = min(homes, key=lambda side: flat_distance(middle, homes[side]))
            if team:
                buy[team].append(box)
    # CS2 numbers its sites (0 is A). CS:GO does not: the caller orders them.
    targets.sort(key=lambda row: row[0])
    sites = [{'id': 'abc'[i], 'name': SITE_NAMES['abc'[i]], **site} for i, (_, site) in enumerate(targets[:3])]
    hostages = []
    for entity in entities:
        if entity['classname'] in ('hostage_entity', 'info_hostage_spawn'):
            hostages.append({**scene_point(vector(entity, 'origin')), 'yaw': scene_yaw(vector(entity, 'angles')[1])})
    zones = {'schema': 'strafe-map-zones-1', 'codename': codename, 'teams': {side: spawns[side][:MAX_SPAWNS] for side in ('t', 'ct')}}
    if sites:
        zones['sites'] = sites
    else:
        objectives = objectives_for(hostages, places, polygons, [spawns['t'], spawns['ct']], spawns['dm'])
        if objectives:
            zones['objectives'] = [{'id': 'abc'[i], **row} for i, row in enumerate(objectives[:3])]
    if hostages:
        zones['hostages'] = hostages
    if rescue:
        zones['rescue'] = rescue
    if buy['t'] or buy['ct']:
        zones['buy'] = buy
    if spawns['dm']:
        zones['deathmatch'] = spawns['dm']
    if places:
        zones['places'] = [{key: value for key, value in place.items() if key != 'bounds'} for place in places]
    return zones


def cs2_zones(vpk_path, codename, entities_path, s2v):
    from source2 import Vpk
    entities = parse_entities(Path(entities_path).read_text(encoding='utf-8', errors='replace'))
    shapes = brush_shapes(vpk_path, codename, s2v)
    vpk = Vpk(vpk_path)
    nav = f'maps/{codename}.nav'
    polygons = cs2_nav_polygons(vpk.read(nav)) if nav in vpk else []
    vpk.close()
    if not polygons:
        print(f'{codename}: no readable nav mesh; site heights come from the brushes', file=sys.stderr)
    places = []
    for entity in entities:
        name = entity.get('place_name')
        if entity['classname'] != 'env_cs_place' or not name:
            continue
        for shape in placed_shapes(entity, shapes):
            low, high = bounds([shape])
            planes = []
            for plane in shape['planes'] or box_shape(low, high)['planes']:
                row = [round(v, 4) for v in plane[:3]] + [round(plane[3], 1)]
                if row not in planes:
                    planes.append(row)
            places.append({'name': name, 'planes': planes, 'bounds': (low, high)})
    return build_zones(codename, entities, lambda entity: placed_shapes(entity, shapes), polygons, places)


def csgo_zones(bsp_path, codename, nav_path):
    sys.path.insert(0, str(Path(__file__).resolve().parent.parent / 'csgo'))
    from vbsp import Bsp
    bsp = Bsp(bsp_path)
    flat = lambda value: value[0] if isinstance(value, list) else value
    entities = []
    for row in bsp.entities:
        entity = {key: flat(value) for key, value in row.items()}
        for key in ('origin', 'angles'):
            if key in entity:
                entity[key] = [float(v) for v in str(entity[key]).split()]
        for key in ('enabled', 'StartDisabled'):
            if key in entity:
                entity[key] = str(entity[key]) not in ('0', 'false')
        if entity.get('classname'):
            entities.append(entity)
    models = bsp.models

    def shapes_of(entity):
        model = str(entity.get('model', ''))
        if not model.startswith('*') or int(model[1:]) >= len(models):
            return []
        row = models[int(model[1:])]
        return placed_shapes({**entity, 'model': 'x'}, {'x': [box_shape([float(v) for v in row['min']], [float(v) for v in row['max']])]})

    if nav_path is None:
        beside = Path(bsp_path).with_suffix('.nav')
        nav = beside.read_bytes() if beside.exists() else None
        if nav is None:
            name = f'maps/{Path(bsp_path).stem}.nav'
            nav = bsp.pak.read(name) if name in bsp.pak else None
    else:
        nav = Path(nav_path).read_bytes()
    areas = csgo_nav_areas(nav)
    zones = build_zones(codename, entities, shapes_of, [corners for _, corners in areas], merged_boxes(areas))
    # A CS:GO bomb target does not say which site it is; the nav mesh's BombsiteA / BombsiteB do.
    if 'sites' in zones:
        named = {}
        for name, corners in areas:
            match = re.fullmatch(r'Bombsite([ABC])', name, re.I)
            if match:
                middle = scene_point([sum(p[i] for p in corners) / 4 for i in range(3)])
                named.setdefault(match[1].lower(), []).append(middle)
        if len(zones['sites']) == 1 or len(named) >= len(zones['sites']):
            order = {}
            for site in zones['sites']:
                near = {letter: min(flat_distance(site, p) + 2 * abs(site['y'] - p['y']) for p in points) for letter, points in named.items() if letter not in order}
                if near:
                    order[min(near, key=near.get)] = site
            if len(order) == len(zones['sites']) and len(order) > 1:
                zones['sites'] = [{**order[letter], 'id': 'abc'[i], 'name': SITE_NAMES['abc'[i]]} for i, letter in enumerate(sorted(order))]
    return zones


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('map', type=Path, help='the map .vpk (CS2) or .bsp (CS:GO)')
    parser.add_argument('codename')
    parser.add_argument('entities', help='default_ents.vents, or - for a .bsp')
    parser.add_argument('output', type=Path)
    parser.add_argument('--s2v', type=Path, help='Source2Viewer-CLI.exe (CS2)')
    parser.add_argument('--nav', type=Path, help='the .nav beside the .bsp (CS:GO), when it has another name')
    args = parser.parse_args()
    if args.map.suffix.lower() == '.bsp':
        zones = csgo_zones(args.map, args.codename, args.nav)
    else:
        if not args.s2v:
            sys.exit('--s2v is needed for a CS2 map')
        zones = cs2_zones(args.map, args.codename, args.entities, args.s2v)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    staging = args.output.with_name(args.output.name + '.staging')
    staging.write_text(json.dumps(zones, separators=(',', ':')), encoding='utf-8')
    staging.replace(args.output)
    print(json.dumps({key: len(value) if isinstance(value, list) else {k: len(v) for k, v in value.items()} if isinstance(value, dict) else value
                      for key, value in zones.items()} | {'bytes': args.output.stat().st_size}))


if __name__ == '__main__':
    main()
