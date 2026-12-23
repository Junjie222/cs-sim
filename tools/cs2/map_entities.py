"""The entities of a CS2 map, as Source2Viewer-CLI writes them (default_ents.vents), for the map tools in this folder.

Two spellings exist: newer maps write typed values (origin [ 1.0, 2.0, 3.0 ], model resource_name:"maps/x.vmdl"), older
ones quoted strings (origin "1.0 2.0 3.0", model "maps\\\\x.vmdl"). parse_entities reads both into the same values.
"""
import math
import re

UNIT = 0.0254  # metres in one Source unit
_VECTOR_KEYS = {'origin', 'angles', 'scales', 'local.origin', 'local.angles', 'local.scales'}


def parse_value(raw, key=''):
    text = raw.strip()
    if text in ('true', 'false'):
        return text == 'true'
    resource = re.fullmatch(r'resource_name:"(.*)"', text)
    if resource:
        return resource[1].replace('\\', '/').replace('//', '/')
    quoted = re.fullmatch(r'"(.*)"', text)
    if quoted:
        text = quoted[1]
        if key in _VECTOR_KEYS:
            try:
                return [float(part) for part in text.split()]
            except ValueError:
                return text
        return text.replace('\\', '/').replace('//', '/') if key == 'model' else text
    if text.startswith('[') and text.endswith(']'):
        try:
            return [float(part) for part in text[1:-1].split(',') if part.strip()]
        except ValueError:
            return text
    try:
        return float(text) if '.' in text or 'e' in text else int(text)
    except ValueError:
        return text


def parse_entities(text):
    entities = []
    for block in re.split(r'^====\d+====$', text.replace('\r\n', '\n'), flags=re.M):
        entity = {}
        for line in block.split('\n'):
            match = re.match(r'([A-Za-z_][\w.:]*)\s+(.*)$', line)
            if match:
                entity[match[1]] = parse_value(match[2], match[1])
        if isinstance(entity.get('classname'), str):
            entities.append(entity)
    return entities


def number(entity, key, fallback=0):
    try:
        return float(entity.get(key, fallback))
    except (TypeError, ValueError):
        return fallback


def vector(entity, key):
    value = entity.get(key)
    return [float(v) for v in value] if isinstance(value, list) and len(value) == 3 else [0.0, 0.0, 0.0]


def metres(point):
    """Source (x, y, z up) in units to the scene frame (y, z, x) in metres, as the exporter writes it."""
    x, y, z = point
    return [round(float(v) * UNIT, 4) for v in (y, z, x)]


def scene_yaw(degrees):
    angle = math.radians(degrees - 180)
    return round(math.atan2(math.sin(angle), math.cos(angle)), 6)


def rotation(angles):
    """The matrix (rows) of Source angles: pitch, yaw, roll in degrees."""
    pitch, yaw, roll = (math.radians(v) for v in angles)
    sp, cp, sy, cy, sr, cr = math.sin(pitch), math.cos(pitch), math.sin(yaw), math.cos(yaw), math.sin(roll), math.cos(roll)
    return [[cp * cy, sp * sr * cy - cr * sy, sp * cr * cy + sr * sy],
            [cp * sy, sp * sr * sy + cr * cy, sp * cr * sy - sr * cy],
            [-sp, cp * sr, cp * cr]]


def rotate(matrix, point):
    return [sum(row[i] * point[i] for i in range(3)) for row in matrix]


def spawn_rows(entities):
    """Team and deathmatch spawns: { 't': [(priority, point)], 'ct': [...], 'dm': [...] }, points in the scene frame."""
    rows = {'t': [], 'ct': [], 'dm': []}
    sides = {'info_player_terrorist': 't', 'info_player_counterterrorist': 'ct', 'info_deathmatch_spawn': 'dm'}
    for entity in entities:
        side = sides.get(entity['classname'])
        # pool_day ships its deathmatch spawns disabled (its game mode enables them); a team spawn that starts disabled is
        # for another mode.
        if not side or (side != 'dm' and entity.get('enabled') is False):
            continue
        x, y, z = metres(vector(entity, 'origin'))
        rows[side].append((int(number(entity, 'priority')), {'x': x, 'y': y, 'z': z, 'yaw': scene_yaw(vector(entity, 'angles')[1])}))
    return rows
