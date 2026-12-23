"""What breaks in a CS:GO map: writes source-props/props.json, which the app cuts its breakable props from.

usage: python breakables.py <csgo folder> <map> <codename> <scene.glb> <source-props folder> [--cache dir] [--bsp file]
       python breakables.py <csgo folder> <map> <codename> --pack <installed pack> [--cache dir] [--backup dir]

The scene keeps every surface where convert-map.py put it, so nothing pinned to its hash changes. A prop names its pieces
there instead: whole nodes (models) or runs of triangles of a node (brushes, which share a mesh per material and cell), and
the app makes nodes of their own from them when it loads the map. convert-map.py runs this on the scene it has just written
and --pack on an installed one, so both give the same file for the same scene.

A scene from before the converter posed its models (studiomdl.py Model.pose) has the props with bones a quarter turn off: vent
covers across their holes, traffic cones on their sides, some collision hulls metres away. `poses` says where their nodes belong,
and the app puts them there. A scene converted since needs none.

Health comes from the entity, else from the model's prop_data through scripts/propdata.txt (propdata.json); the break sound
from the brush's material or the model's surface property. Doors are left out: they stand open.
"""
import argparse
import hashlib
import json
import mmap
import os
import re
import shutil
import struct
import sys
import time
from pathlib import Path

import numpy as np

import vbsp
from collision import SOLID, Brush
from geometry import Skybox, Transform, to_scene
from glb import quaternion
from props import PROP_CLASSES, SKIPPED_MODELS, model_scene
from studiomdl import angle_matrix, load_model

SCHEMA = 'valorant-source-map-props-1'
PROP_DATA = json.loads(Path(__file__).with_name('propdata.json').read_text(encoding='utf-8'))['rows']
BRUSHES = {'func_breakable', 'func_breakable_surf'}
MODELS = {'prop_dynamic', 'prop_dynamic_override', 'prop_physics', 'prop_physics_override', 'prop_physics_multiplayer'}
# A func_breakable's material: the surface it stands for and the sound it breaks with. 7 is unbreakable glass.
MATERIALS = {0: ('glass', 'Breakable.MatGlass'), 1: ('wood', 'Breakable.MatWood'), 2: ('metal', 'Breakable.MatMetal'),
             3: ('flesh', 'Breakable.MatFlesh'), 4: ('concrete', 'Breakable.MatConcrete'), 5: ('tile', 'Breakable.Ceiling'),
             6: ('computer', 'Breakable.Computer'), 8: ('rock', 'Breakable.MatConcrete')}
UNBREAKABLE = 7
TRIGGER_ONLY, NO_PENETRATION = 1, 0x800
DEBRIS = 4              # prop_physics: collides with neither players nor other props
MAX_SOLIDS, MAX_PROPS = 64, 1000


def text(row, key, default=''):
    return str(vbsp.first(row.get(key, default)))


def number(row, key, default=0.0):
    try:
        return float(text(row, key, default) or default)
    except ValueError:
        return default


# ---- what the game says about a prop ----

def keyvalues(source):
    """Valve KeyValues text as nested dicts with lower-case keys."""
    tokens = re.findall(r'"([^"]*)"|([{}])|([^\s"{}]+)', re.sub(r'//[^\n]*', '', source))

    def block(at):
        out = {}
        while at < len(tokens):
            quoted, brace, bare = tokens[at]
            if brace == '}':
                return out, at + 1
            if at + 1 >= len(tokens):
                break
            if tokens[at + 1][1] == '{':
                value, after = block(at + 2)
            else:
                value, after = tokens[at + 1][0] or tokens[at + 1][2], at + 2
            out[(quoted or bare).lower()] = value
            at = after
        return out, at
    return block(0)[0]


class SurfaceSounds:
    """The break sound of each surface property."""

    def __init__(self, files):
        self.rows = {}
        for name in ('scripts/surfaceproperties.txt', 'scripts/surfaceproperties_cs.txt'):
            data = files.read(name)
            for surface, row in keyvalues((data or b'').decode('latin-1')).items():
                if isinstance(row, dict):
                    self.rows.setdefault(surface, {}).update(row)

    def sound(self, surface):
        surface, seen = surface.lower(), set()
        while surface in self.rows and surface not in seen:
            seen.add(surface)
            found = self.rows[surface].get('break')
            if found:
                return '' if found.lower().startswith('silent') else found
            surface = self.rows[surface].get('base', '').lower()
        return ''


def model_facts(model):
    """(prop_data block, surface property) of an MDL."""
    surface_at, = struct.unpack_from('<i', model.mdl, 308)
    at, size = struct.unpack_from('<ii', model.mdl, 312)
    surface = bytes(model.mdl[surface_at:model.mdl.index(b'\0', surface_at)]).decode('latin-1')
    values = keyvalues(bytes(model.mdl[at:at + size]).split(b'\0')[0].decode('latin-1'))
    values = values.get('mdlkeyvalue', values)
    return (values.get('prop_data') if isinstance(values, dict) else None) or {}, surface


def prop_health(row, kind, data):
    """(health, damage shares) as the game gives them; health 0 does not break."""
    if 'override' in kind:
        return number(row, 'health'), [1, 1, 1]
    if kind == 'prop_dynamic' and str(data.get('allowstatic', '0')) == '0':
        data = {}     # the game does not let such a model stand still and break
    base = PROP_DATA.get(str(data.get('base', '')).lower(), [0, 1, 1, 1])
    shares = [float(data.get(key, base[i + 1])) for i, key in enumerate(('dmg.bullets', 'dmg.club', 'dmg.explosive'))]
    own = number(row, 'health')
    return (own if own > 0 else float(data.get('health', base[0]) or 0)), shares


# ---- where it is in the scene ----

class Scene:
    """The nodes and vertex data of a scene.glb of convert-map.py."""

    def __init__(self, path):
        self.file = open(path, 'rb')
        self.sha256 = hashlib.file_digest(self.file, 'sha256').hexdigest()
        self.map = mmap.mmap(self.file.fileno(), 0, access=mmap.ACCESS_READ)
        length, = struct.unpack_from('<I', self.map, 12)
        self.doc = json.loads(self.map[20:20 + length])
        self.start = 20 + length + 8
        # The app finds a node by its place among the scene's children.
        self.nodes = [(place, self.doc['nodes'][index]) for place, index in enumerate(self.doc['scenes'][self.doc.get('scene', 0)]['nodes'])]

    def accessor(self, index):
        row = self.doc['accessors'][index]
        view = self.doc['bufferViews'][row['bufferView']]
        dtype = {5126: '<f4', 5123: '<u2', 5125: '<u4'}[row['componentType']]
        width = {'SCALAR': 1, 'VEC3': 3}[row['type']]
        at = self.start + view.get('byteOffset', 0) + row.get('byteOffset', 0)
        return np.frombuffer(self.map, dtype, row['count'] * width, at).reshape(-1, width)

    def first_positions(self, place):
        """The vertices of the first primitive of a node."""
        return self.accessor(self.doc['meshes'][self.nodes[place][1]['mesh']]['primitives'][0]['attributes']['POSITION'])

    def triangles(self, node):
        """(float32 positions, triangles) of a node with one primitive."""
        primitive, = self.doc['meshes'][node['mesh']]['primitives']
        return self.accessor(primitive['attributes']['POSITION']), self.accessor(primitive['indices']).reshape(-1, 3)


def runs(numbers):
    """Numbers as [first, count] runs."""
    out = []
    for value in sorted(numbers):
        if out and out[-1][0] + out[-1][1] == value:
            out[-1][1] += 1
        else:
            out.append([int(value), 1])
    return out


def find_polygons(scene, prefix, polygons):
    """
    The triangles of the polygons ({ owner: [points in the scene, one list a polygon] }) in the nodes whose name starts with
    `prefix`: { owner: [{ node, name, triangles }] }. The converter wrote the same points, so they are compared bit by bit.
    """
    at = {}
    for owner, faces in polygons.items():
        for face, points in enumerate(faces):
            for point in np.asarray(points, '<f4'):
                at.setdefault(point.tobytes(), set()).add((owner, face))
    if not at:
        return {}
    wanted = np.frombuffer(b''.join(sorted(at)), 'V12')
    found = {}
    for place, node in scene.nodes:
        if not node['name'].startswith(prefix):
            continue
        positions, triangles = scene.triangles(node)
        keys = np.ascontiguousarray(positions).view('V12').reshape(-1)
        near = np.isin(keys, wanted)
        for index in np.nonzero(near[triangles].all(1))[0]:
            owners = set.intersection(*(at[keys[v].tobytes()] for v in triangles[index]))
            if owners:
                found.setdefault(min(owners)[0], {}).setdefault((place, node['name']), []).append(int(index))
    return {owner: [{'node': place, 'name': name, 'triangles': runs(rows)} for (place, name), rows in sorted(nodes.items())]
            for owner, nodes in found.items()}


class NodePlaces:
    """The nodes of placed models by name, place and turn; each is handed out once."""

    def __init__(self, scene):
        self.scene, self.rows, self.hulls = scene, {}, {}
        for place, node in scene.nodes:
            if 'translation' in node:
                self.rows.setdefault(self.key(node['name'], node['translation'], node.get('rotation')), []).append((place, node['name']))

    @staticmethod
    def key(name, translation, rotation):
        # -0.0 and 0.0 are the same key.
        return name, tuple(translation), tuple(rotation or (0, 0, 0, 1))

    def take(self, name, translation, rotation):
        found = self.rows.get(self.key(name, translation, rotation))
        return found.pop(0) if found else None

    def take_hull(self, model, translation, rotation):
        """(place, name) and turn of the collision node of a model; the props of one place (a pane and its frame) share its key."""
        found = self.rows.get(self.key('collision_prop', translation, rotation), [])
        if found and model not in self.hulls:
            try:
                points = [points for points, _ in model.hulls()]
            except (ValueError, IndexError):
                points = []
            self.hulls[model] = np.concatenate(points) if points else np.zeros((0, 3))
        for i, (place, name) in enumerate(found):
            points = self.scene.first_positions(place)
            if len(points) != len(self.hulls[model]):
                continue
            for turn in hull_turns(model):
                if np.abs(model_scene(points_by(self.hulls[model], turn)) - points).max() < 2e-3:
                    found.pop(i)
                    return (place, name), turn
        return None, None


def label_of(name):
    return re.sub(r'[^a-z0-9_]+', '_', name.rsplit('/', 1)[-1][:-4])


def to_pose(rotation, origin):
    """A turn and place of the game in the scene's frame, as the converter writes them."""
    return [round(float(v), 5) for v in to_scene(origin)], quaternion(rotation[[1, 2, 0]][:, [1, 2, 0]])


REST = np.eye(4)[:3]


def points_by(points, matrix):
    """Points before `matrix` (a turn and a shift) was done to them."""
    return points if matrix is REST else (points - matrix[:, 3]) @ matrix[:, :3]


def hull_turns(model):
    """
    What is still to be done to a model's hulls in a scene: nothing, or in one from before studiomdl.py posed the models the
    first bone's transform. That converter took a hull from its bone's space to the file's, and a single hull was never in it.
    """
    if model.static or not model.bones:
        return [REST]
    jointed = model.phy is not None and struct.unpack_from('<4i', model.phy, 0)[2] > 1
    return [REST, model.pose()[0] if jointed else model.pose_to_bone[0]]


def draw_turn(scene, place, model):
    """The same for its drawn node."""
    points = scene.first_positions(place)
    shown = any(len(mesh.positions) == len(points) and np.abs(model_scene(mesh.positions) - points).max() < 2e-3 for mesh in model.meshes())
    return REST if shown else model.pose()[0]


def find_poses(bsp, files, scene, log=print):
    """[{ node, name, p, q }]: where the nodes of models with bones belong, in a scene that has them off."""
    cameras = [row for row in bsp.entities if text(row, 'classname') == 'sky_camera']
    sky = Skybox(bsp, cameras[0]) if cameras else None
    places, models, turns, out, moved = NodePlaces(scene), {}, {}, [], {}
    for row in bsp.entities:
        kind, name = text(row, 'classname'), text(row, 'model').replace('\\', '/').lower().removeprefix('./')
        # The same props as Props.add_entities.
        if kind not in PROP_CLASSES or not name.endswith('.mdl') or SKIPPED_MODELS.search(name) or number(row, 'startdisabled') == 1 \
                or number(row, 'rendermode') == 10:
            continue
        if name not in models:
            try:
                models[name] = load_model(files, name)
            except (ValueError, IndexError):
                models[name] = None
        model = models[name]
        origin, angles = vbsp.vector(row, 'origin'), vbsp.vector(row, 'angles')
        if kind == 'prop_door_rotating':
            angles = angles + np.array([0, float(text(row, 'distance', '90') or 90), 0])
        rotation, scale = angle_matrix(angles), number(row, 'modelscale', 1) or 1
        translation, turned = to_pose(rotation, origin)
        turn = turned if np.any(angles) else None
        node = places.take(f'prop_{label_of(name)}', translation, turn)
        hull, hull_turn = places.take_hull(model, translation, turned) if node and model else (None, None)
        if node is None and sky:
            node = places.take(f'skybox3d_{label_of(name)}', to_pose(rotation, sky.expand(origin))[0], turn)
            origin, scale = sky.expand(origin), scale * sky.scale
        if node is None or model is None or model.static or model.vvd is None or model.vtx is None:
            continue
        if name not in turns:
            turns[name] = draw_turn(scene, node[0], model)
        for found, matrix in ((node, turns[name]), (hull, hull_turn)):
            if not found or np.abs(matrix - REST).max() < 1e-3:
                continue
            place, turned = to_pose(rotation @ matrix[:, :3], origin + rotation @ matrix[:, 3] * scale)
            out.append({'node': found[0], 'name': found[1], 'p': place, 'q': turned})
            moved[label_of(name)] = moved.get(label_of(name), 0) + 1
    if out:
        log(f'{len(out)} nodes put where the game shows them: {moved}')
    return out


# ---- the boxes that hold a player up and stop a bullet ----

class Convex(Brush):
    """A brush made of planes, or of a hull's points and triangles, in world space (Source units)."""

    def __init__(self, normals, dists, points):
        self.normals, self.dists, self.points = normals, dists, points
        self.low, self.high = points.min(0), points.max(0)

    @classmethod
    def brush(cls, brush, transform):
        normals = transform.normals(brush.normals)
        return cls(normals, brush.dists + normals @ transform.origin, transform.points(brush.points))

    @classmethod
    def hull(cls, points, triangles):
        a, b, c = (points[triangles[:, k]] for k in range(3))
        normals = np.cross(b - a, c - a)
        length = np.linalg.norm(normals, axis=1)
        keep = length > 1e-6
        normals, a = normals[keep] / length[keep, None], a[keep]
        outward = ((a - points.mean(0)) * normals).sum(1)
        normals = normals * np.where(outward < 0, -1, 1)[:, None]
        return cls(normals, (normals * a).sum(1), points)

    @classmethod
    def bounds(cls, points):
        box = np.stack([points.min(0), points.max(0)])
        return cls(np.concatenate([np.eye(3), -np.eye(3)]), np.concatenate([box[1], -box[0]]), box)

    def fills_its_box(self):
        """Whether its bounding box will do: nine in ten points of the box are in the shape, or it is a slightly bent sheet."""
        step = np.linspace(0.05, 0.95, 7)
        grid = np.stack(np.meshgrid(step, step, step, indexing='ij'), -1).reshape(-1, 3) * (self.high - self.low) + self.low
        share = (grid @ self.normals.T <= self.dists + 0.25).all(1).mean()
        return share > (0.3 if (self.high - self.low).min() < 8 else 0.9)


def solid_boxes(shapes):
    """Boxes of the scene frame that cover convex shapes, as fine as MAX_SOLIDS allows."""
    for step in (4.0, 6.0, 8.0, 12.0, 16.0, 32.0, 64.0, 0):
        out = []
        for shape in shapes:
            out += [(shape.low, shape.high)] if not step or shape.fills_its_box() else shape.boxes(step)
        if len(out) <= MAX_SOLIDS:
            break
    boxes = []
    for low, high in out[:MAX_SOLIDS]:
        a, b = to_scene(low), to_scene(high)
        # A pane thinner than half a centimetre would slip between two of the app's collision queries.
        thin = np.maximum(0, 0.005 - (b - a)) / 2
        boxes.append([round(float(v), 4) for v in (*(a - thin), *(b + thin))])
    return boxes


# ---- the map ----

def outputs(row):
    """(target, input) of a prop's OnBreak outputs."""
    rows = row.get('onbreak', [])
    for line in [rows] if isinstance(rows, str) else rows:
        fields = re.split('[\x1b,]', str(line))
        if len(fields) > 1:
            yield fields[0].lower(), fields[1].lower()


def brush_prop(bsp, row, kind, head):
    """A func_breakable: (prop, its faces in the scene, its brushes' sides in the scene), or why it is left out."""
    material = 0 if kind == 'func_breakable_surf' else int(number(row, 'material'))
    if material == UNBREAKABLE:
        return 'unbreakable glass'
    transform = Transform(vbsp.vector(row, 'origin'), vbsp.vector(row, 'angles'))
    shapes, sides = [], []
    for item in bsp.model_brushes(head['head']):
        brush = Brush(bsp, item) if int(bsp.brushes[item]['contents']) & SOLID else None
        if brush is None or brush.empty:
            continue
        shapes.append(Convex.brush(brush, transform))
        sides += [to_scene(transform.points(w)).astype(np.float32) for w in brush.windings if w is not None]
    if not shapes or number(row, 'solidity') == 1:
        return 'nothing solid'
    faces = [to_scene(transform.points(bsp.face_vertices(face).astype(np.float64))).astype(np.float32)
             for face in bsp.faces[head['first_face']:head['first_face'] + head['num_faces']] if face['num_edges'] >= 3 and face['disp'] < 0]
    surface, sound = MATERIALS.get(material, ('', ''))
    flags = int(number(row, 'spawnflags'))
    # One hit takes a whole pane of func_breakable_surf out here; the game lets it fall in tiles.
    return {'row': row, 'hp': 1 if kind == 'func_breakable_surf' else number(row, 'health'), 'damage': [1, 1, 1], 'surface': surface,
            'sound': sound, 'shapes': shapes, 'trigger': bool(flags & TRIGGER_ONLY), 'stops': bool(flags & NO_PENETRATION),
            'parts': [], 'debris': False}, faces, sides


def model_prop(row, kind, name, model, places, sounds):
    """A breakable model's prop, or why it is left out."""
    data, surface = model_facts(model)
    health, shares = prop_health(row, kind, data)
    debris = kind.startswith('prop_physics') and bool(int(number(row, 'spawnflags')) & DEBRIS)
    if kind.startswith('prop_dynamic') and text(row, 'solid', '6') == '0':
        return 'not solid'
    origin, angles = vbsp.vector(row, 'origin'), vbsp.vector(row, 'angles')
    rotation, scale = angle_matrix(angles), number(row, 'modelscale', 1) or 1
    # Exactly what Props.add and Collision.add_props wrote.
    translation = [round(float(v), 5) for v in to_scene(origin)]
    turned = quaternion(rotation[[1, 2, 0]][:, [1, 2, 0]])
    node = places.take(f'prop_{label_of(name)}', translation, turned if np.any(angles) else None)
    if node is None:
        return 'not in the scene'
    hull = None if debris else places.take_hull(model, translation, turned)[0]

    def world(points):
        return points @ rotation.T * scale + origin
    try:
        shapes = [Convex.hull(world(points), triangles) for points, triangles in model.hulls()]
    except (ValueError, IndexError):
        shapes = []
    if hull is None or not shapes:
        # Nobody walks on it: one box says whether a bullet hits it.
        shapes = [Convex.bounds(np.concatenate([shape.points for shape in shapes]) if shapes else world(np.array(
            [[(model.hull_min, model.hull_max)[(i >> k) & 1][k] for k in range(3)] for i in range(8)], np.float64)))]
    return {'row': row, 'hp': health, 'damage': shares, 'surface': surface.lower(), 'sound': sounds.sound(surface), 'shapes': shapes,
            'trigger': False, 'stops': False, 'debris': hull is None,
            'parts': [{'node': place, 'name': title} for place, title in filter(None, (node, hull))]}


def find_breakables(bsp, files, scene, log=print):
    """The rows of props.json."""
    sounds, places = SurfaceSounds(files), NodePlaces(scene)
    found, faces, sides, models, left_out = {}, {}, {}, {}, {}

    def drop(kind, why):
        left_out[f'{kind}: {why}'] = left_out.get(f'{kind}: {why}', 0) + 1

    for index, row in enumerate(bsp.entities):
        kind, name = text(row, 'classname'), text(row, 'model').replace('\\', '/').lower().removeprefix('./')
        if kind not in BRUSHES and kind not in MODELS:
            continue
        hidden = number(row, 'rendermode') == 10
        if number(row, 'startdisabled') == 1:
            drop(kind, 'starts disabled')
        elif kind in BRUSHES and re.fullmatch(r'\*\d+', name):
            made = brush_prop(bsp, row, kind, bsp.models[int(name[1:])])
            if isinstance(made, str):
                drop(kind, made)
                continue
            key = f'brush-{name[1:]}'
            found[key], drawn, walls = made
            if not hidden:
                faces[key], sides[key] = drawn, walls
        elif kind in MODELS and name.endswith('.mdl') and not SKIPPED_MODELS.search(name) and not hidden:
            if name not in models:
                try:
                    models[name] = load_model(files, name)
                except (ValueError, IndexError):
                    models[name] = None
            made = model_prop(row, kind, name, models[name], places, sounds) if models[name] else 'no model'
            if isinstance(made, str):
                drop(kind, made)
            else:
                found[f'prop-{index}'] = made

    # A name can stand for many: a wall of panes, or a vent cover's model and the brush in front of it.
    named = {}
    for key, item in found.items():
        named.setdefault(text(item['row'], 'targetname').lower(), []).append(key)

    def targets(pattern):
        if pattern.endswith('*'):
            return [key for name, keys in named.items() if name and name.startswith(pattern[:-1]) for key in keys]
        return named.get(pattern, []) if pattern else []

    for key, item in found.items():
        item['breaks'] = sorted({other for target, action in outputs(item['row']) if action in ('break', 'kill')
                                 for other in targets(target) if other != key})
    asked = {other for item in found.values() if item['hp'] > 0 for other in item['breaks']}
    keep = {key for key, item in found.items() if item['hp'] > 0 or key in asked}
    for key in found.keys() - keep:
        drop(text(found[key]['row'], 'classname'), 'no health')
    # Glass is solid in the scene as well, everything else of these brushes is not (convert-map.py).
    for prefix, polygons in (('brush_', faces), ('collision_world', sides)):
        for owner, parts in find_polygons(scene, prefix, {key: rows for key, rows in polygons.items() if key in keep}).items():
            found[owner]['parts'] += parts

    out = []
    for key in sorted(keep, key=lambda name: (name.split('-')[0], int(name.split('-')[1]))):
        item = found[key]
        solids = solid_boxes(item['shapes'])
        box = np.array(solids)
        middle = np.round((box[:, :3].min(0) + box[:, 3:].max(0)) / 2, 4)
        half = np.round((box[:, 3:].max(0) - box[:, :3].min(0)) / 2, 4)
        health = min(10000, item['hp'] if item['hp'] > 0 else 1)
        entry = {'id': key, 'kind': 'break', 'hp': int(health) if health == int(health) else health,
                 'meshSha256': hashlib.sha256(f'{scene.sha256}:{key}'.encode()).hexdigest(),
                 'base': {'p': middle.tolist(), 'q': [0, 0, 0, 1], 's': [1, 1, 1]},
                 'bounds': {'min': (-half).tolist(), 'max': half.tolist()}, 'parts': item['parts'], 'solids': solids}
        if item['damage'] != [1, 1, 1]:
            entry['damage'] = item['damage']
        for name, value in (('surface', item['surface']), ('sound', item['sound']), ('minimum', number(item['row'], 'minhealthdmg')),
                            ('trigger', item['trigger'] or item['hp'] <= 0), ('stops', item['stops']), ('debris', item['debris']),
                            ('breaks', [other for other in item['breaks'] if other in keep])):
            if value:
                entry[name] = value
        out.append(entry)
    if len(out) > MAX_PROPS:
        log(f'{len(out)} breakables; the app reads {MAX_PROPS}')
        out = out[:MAX_PROPS]
        kept = {entry['id'] for entry in out}
        for entry in out:
            if 'breaks' in entry:
                entry['breaks'] = [other for other in entry['breaks'] if other in kept]
    unseen = [entry['id'] for entry in out if faces.get(entry['id']) and not any(part['name'].startswith('brush_') for part in entry['parts'])]
    log(f'{len(out)} breakables ({sum(entry["id"].startswith("prop") for entry in out)} models), {sum(len(entry["parts"]) for entry in out)} '
        f'pieces, {sum(len(entry["solids"]) for entry in out)} boxes; left out {left_out}; brushes with no face in the scene: {unseen}')
    return out


def write_breakables(bsp, files, scene_path, codename, target, log=print):
    """Writes <target>/props.json for a scene and returns the scene's hash; no file and None when there is nothing to tell."""
    scene = Scene(scene_path)
    rows, poses = find_breakables(bsp, files, scene, log), find_poses(bsp, files, scene, log)
    path = Path(target) / 'props.json'
    if not rows and not poses:
        path.unlink(missing_ok=True)
        return None
    path.parent.mkdir(parents=True, exist_ok=True)
    document = {'schema': SCHEMA, 'codename': codename, 'scene': scene.sha256, 'assets': [], 'props': rows, **({'poses': poses} if poses else {})}
    replace(path, json.dumps(document, separators=(',', ':')).encode('utf-8'))
    return scene.sha256


def replace(path, data):
    """Writes a file beside its place and moves it there; a virus scanner can hold it for a moment."""
    staging = path.with_name(path.name + '.staging')
    staging.write_bytes(data)
    for attempt in range(5):
        try:
            return os.replace(staging, path)
        except PermissionError:
            time.sleep(1 + attempt)
    return os.replace(staging, path)


def install(pack, prepared, backup=None):
    """Puts a props.json into a pack and its hash into the manifest, which is read right before it is written."""
    manifest_path, target = pack / 'map-manifest.json', pack / 'source-props' / 'props.json'
    if backup:
        backup.mkdir(parents=True, exist_ok=True)
        for path in (manifest_path, target):
            copy = backup / f'{pack.name}.{path.name}'
            if path.exists() and not copy.exists():
                shutil.copyfile(path, copy)
    target.parent.mkdir(exist_ok=True)
    data = prepared.read_bytes()
    replace(target, data)
    manifest = json.loads(manifest_path.read_text(encoding='utf-8-sig'))
    manifest.setdefault('layers', {})['source_props'] = {'file': 'source-props/props.json', 'sha256': hashlib.sha256(data).hexdigest()}
    replace(manifest_path, json.dumps(manifest, indent=2).encode('utf-8'))


def main():
    from vpkfile import GameFiles, Vpk
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('game', type=Path)
    parser.add_argument('map')
    parser.add_argument('codename')
    parser.add_argument('scene', type=Path, nargs='?')
    parser.add_argument('target', type=Path, nargs='?')
    parser.add_argument('--pack', type=Path)
    parser.add_argument('--backup', type=Path)
    parser.add_argument('--cache', type=Path)
    parser.add_argument('--bsp', type=Path)
    args = parser.parse_args()
    bsp = vbsp.Bsp(args.bsp or args.game / 'maps' / f'{args.map}.bsp')
    files = GameFiles(bsp.pak, Vpk(args.game / 'pak01_dir.vpk', cache=args.cache))

    def log(line):
        print(f'{args.map}: {line}', flush=True)
    if not args.pack:
        write_breakables(bsp, files, args.scene, args.codename, args.target, log)
        return
    manifest = json.loads((args.pack / 'map-manifest.json').read_text(encoding='utf-8-sig'))
    if manifest['codename'] != args.codename:
        sys.exit(f"{args.pack} holds {manifest['codename']}, not {args.codename}")
    staging = args.pack / 'source-props.staging'
    made = write_breakables(bsp, files, args.pack / 'scene.glb', args.codename, staging, log)
    if made and made != manifest['scene']['sha256']:
        shutil.rmtree(staging, ignore_errors=True)
        sys.exit('the scene of the pack is not the one its manifest names')
    if made:
        install(args.pack, staging / 'props.json', args.backup)
    shutil.rmtree(staging, ignore_errors=True)


if __name__ == '__main__':
    main()
