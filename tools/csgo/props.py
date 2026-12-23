"""Places a map's models: static props with the light vrad baked into their vertices, and the entity props a round shows.

Each model's geometry is written once and shared by its instances; an instance only adds its light, a _BAKEDLIGHT
attribute of four bytes a vertex: the light without the sun as sqrt(E / LIGHT_RANGE), and how much of the sun reaches it.
"""
import re

import numpy as np

import vbsp
from geometry import axes, to_scene
from glb import quaternion
from studiomdl import METRES, angle_matrix, load_model, parse_vhv

LIGHT_RANGE = 4.6    # (2 * 255 / 255) ^ 2.2, the brightest colour a VHV file can hold
PROP_CLASSES = {'prop_dynamic', 'prop_dynamic_override', 'prop_physics', 'prop_physics_override', 'prop_physics_multiplayer',
                'prop_door_rotating', 'prop_exploding_barrel', 'prop_detail', 'prop_static_multiplayer'}
# Entity models that are not part of the scenery: gameplay markers, effects and things the app has its own version of.
SKIPPED_MODELS = re.compile(r'(^|/)(error|chicken|pigeon|crow|seagull|dove|birds?_|fly\d|butterfl)|/weapons/|/player/|/hostage')


def model_scene(positions):
    return positions[:, [1, 2, 0]].astype(np.float64) * METRES


def encode_light(light, visible):
    """The _BAKEDLIGHT bytes of vertices: light without the sun, and the share of the sun that reaches them."""
    out = np.empty((len(light), 4), np.uint8)
    out[:, :3] = np.round(np.sqrt(np.clip(light / LIGHT_RANGE, 0, 1)) * 255)
    out[:, 3] = np.round(np.clip(visible, 0, 1) * 255)
    return out


def vhv_light(colors):
    """(light without the sun, sun share) of VHV vertex colours, shaped (vertices, streams, 4).

    The three streams are the light along the three bump directions, stored as gamma 2.2 with a factor of two in hand;
    a surface without a normal map sees their mean. The sun is not in the colours: the alphas add up to its softened N.L
    times its visibility, which the engine scales by the live sun and its shadow maps.
    """
    light = np.power(colors[..., :3].astype(np.float32) * (2 / 255), 2.2).mean(1)
    return light, colors[..., 3].astype(np.float32).sum(1) / 255


def cube_light(cube, normals):
    """An ambient cube seen by world normals (Source axes)."""
    squared = np.asarray(normals, np.float32) ** 2
    sides = np.where(np.asarray(normals) < 0, 1, 0) + np.array([0, 2, 4])
    return (cube[sides] * squared[..., None]).sum(1)


class Props:
    def __init__(self, bsp, files, materials, glb, sun, sky=None):
        self.bsp, self.files, self.materials, self.glb, self.sun, self.sky = bsp, files, materials, glb, sun, sky
        self.models, self.geometry, self.meshes = {}, {}, {}
        self.missing, self.unlit = set(), 0
        self.placed = []     # (model, rotation, origin, scale, solid) for the collision scene
        self.stats = {'static': 0, 'in the map': 0, 'dynamic': 0, 'baked': 0, 'triangles': 0}

    def model(self, name):
        if name not in self.models:
            loaded = None
            try:
                loaded = load_model(self.files, name)
                if loaded is not None and (loaded.vvd is None or loaded.vtx is None):
                    loaded = None
            except (ValueError, IndexError) as error:
                print(f'{name}: {error}')
            if loaded is None:
                self.missing.add(name)
            else:
                loaded.name = name
                loaded.parts_of = {}
            self.models[name] = loaded
        return self.models[name]

    def parts(self, model, bodygroup=0):
        if bodygroup not in model.parts_of:
            model.parts_of[bodygroup] = model.meshes(0, bodygroup)
        return model.parts_of[bodygroup]

    def attributes(self, model, mesh, transform):
        """The shared accessors of a model's mesh (one per UV transform its materials ask for)."""
        key = (model.name, id(mesh), transform)
        if key not in self.geometry:
            uvs = mesh.uvs.astype(np.float64)
            if transform is not None:
                (a, b, c), (d, e, f) = transform
                uvs = np.stack([uvs[:, 0] * a + uvs[:, 1] * b + c, uvs[:, 0] * d + uvs[:, 1] * e + f], 1)
            self.geometry[key] = self.glb.primitive(model_scene(mesh.positions), mesh.indices, axes(mesh.normals), uvs)
        return self.geometry[key]

    def add(self, name, origin, angles, scale=1.0, skin=0, tint=None, colors=None, light_at=None, bodygroup=0, solid=True, label=''):
        model = self.model(name)
        if model is None:
            return False
        rotation = angle_matrix(angles)
        origin = np.asarray(origin, np.float64)
        sky = bool(self.sky and self.sky.contains(origin))
        primitives = []
        cube = None
        for mesh in self.parts(model, bodygroup):
            if not len(mesh.indices):
                continue
            material, paint = self.materials.model(model.material_paths(model.skin_material(skin, mesh.material)), tint)
            if material is None:
                continue
            normals = mesh.normals @ rotation.T
            facing = np.maximum(normals @ self.sun['direction'], 0) if self.sun else np.zeros(len(normals))
            baked = colors.get((0, mesh.light_mesh)) if colors else None
            if baked is not None and len(baked) == len(mesh.positions):
                light, share = vhv_light(baked)
                visible = np.where(facing > 0.02, share / np.maximum(facing, 0.02), 0)
                # The sun's edge falls between two vertices: give the far one its neighbours' answer instead of black.
                if share.max() > 0:
                    visible = np.where((facing <= 0.02), 1.0 if share.mean() > 0.02 else 0.0, visible)
                self.stats['baked'] += 1
            else:
                if cube is None:
                    cube, lit = self.ambient(light_at if light_at is not None else origin + rotation @ model.illumination * scale)
                light, visible = cube_light(cube, normals), np.full(len(normals), lit)
            shared = self.attributes(model, mesh, material.transform)
            primitive = {'attributes': dict(shared['attributes']), 'indices': shared['indices'], 'material': material.index}
            if material.lit:
                primitive['attributes']['_BAKEDLIGHT'] = self.glb.attribute(encode_light(light, visible), True)
            if paint is not None:
                row = np.append(np.round((np.array(paint) / 255) ** 2.2 * 255), 255).astype(np.uint8)
                primitive['attributes']['COLOR_0'] = self.glb.attribute(np.tile(row, (len(mesh.positions), 1)), True)
            primitives.append(primitive)
            self.stats['triangles'] += len(mesh.indices)
        if not primitives:
            return False
        if sky:
            origin, scale = self.sky.expand(origin), scale * self.sky.scale
        label = label or re.sub(r'[^a-z0-9_]+', '_', name.rsplit('/', 1)[-1][:-4])
        key = repr(primitives)
        if key not in self.meshes:
            self.meshes[key] = self.glb.mesh(label, primitives)
        permuted = rotation[[1, 2, 0]][:, [1, 2, 0]]
        node = {'mesh': self.meshes[key], 'translation': [round(float(v), 5) for v in to_scene(origin)]}
        if np.any(np.asarray(angles)):
            node['rotation'] = quaternion(permuted)
        if abs(scale - 1) > 1e-4:
            node['scale'] = [round(float(scale), 5)] * 3
        self.glb.node(('skybox3d_' if sky else 'prop_') + label, **node)
        if solid and not sky:
            self.placed.append((model, rotation, origin, scale, solid))
        return True

    def ambient(self, point):
        """(ambient cube, sun visibility) at a point, for models vrad baked no vertex light into."""
        self.unlit += 1
        leaf = self.bsp.leaf_at(point)
        cube = vbsp.ambient_cube(self.bsp, leaf, point)
        if cube is None:
            # Inside a wall or an unlit leaf: look around for one with light.
            for step in (16, 48, 96):
                for axis in ((0, 0, 1), (1, 0, 0), (-1, 0, 0), (0, 1, 0), (0, -1, 0), (0, 0, -1)):
                    near = point + np.array(axis) * step
                    cube = vbsp.ambient_cube(self.bsp, self.bsp.leaf_at(near), near)
                    if cube is not None:
                        break
                if cube is not None:
                    break
        if cube is None:
            cube = np.full((6, 3), 0.1, np.float32)
        lit = 0.0
        if self.sun:
            offsets = np.array([[0, 0, 4], [12, 0, 16], [-12, 0, 16], [0, 12, 16], [0, -12, 16]])
            lit = float(np.mean([vbsp.sees_sky(self.bsp, point + offset, self.sun['direction']) for offset in offsets]))
        return cube, lit

    def add_static(self):
        version, data = self.bsp.game_lumps().get('sprp', (0, b''))
        if not len(data):
            return
        names, rows = vbsp.parse_static_props(version, data)
        self.stats['in the map'] = len(rows)
        pak = self.bsp.pak
        # In disk order of the models, so a slow disk is swept once and a model is in memory only while it is placed.
        # Flag 4 (no draw) is not looked at: the engine sets it itself while it runs, and Cache's file has it on every prop.
        for index in np.argsort(rows['model'], kind='stable'):
            row = rows[index]
            colors = None
            for stem in (f'sp_hdr_{index}.vhv', f'sp_{index}.vhv'):
                if stem in pak:
                    colors = parse_vhv(pak.read(stem))[1]
                    break
            tint = tuple(int(v) for v in row['color'][:3])
            self.stats['static'] += self.add(names[row['model']], row['origin'], row['angles'], float(row['scale']), int(row['skin']),
                                             None if tint == (255, 255, 255) or not any(tint) else tint, colors, solid=int(row['solid']))

    def add_entities(self, entities):
        for row in entities:
            kind = vbsp.first(row.get('classname', ''))
            name = str(vbsp.first(row.get("model", ""))).replace("\\", "/").lower().removeprefix("./")
            if kind not in PROP_CLASSES or not name.endswith('.mdl') or SKIPPED_MODELS.search(name):
                continue
            if vbsp.first(row.get('startdisabled', '0')) == '1' or vbsp.first(row.get('rendermode', '0')) == '10':
                continue
            angles = vbsp.vector(row, 'angles')
            solid = 6 if vbsp.first(row.get('solid', '6')) != '0' else 0
            if kind == 'prop_door_rotating':
                # Nothing opens doors in the app, so they stand open, and an open leaf does not block the way.
                angles = angles + np.array([0, float(vbsp.first(row.get('distance', '90')) or 90), 0])
                solid = 0
            if kind.startswith('prop_physics'):
                solid = 0 if int(float(vbsp.first(row.get('spawnflags', '0')) or 0)) & 4 else 6
            tint = tuple(int(v) for v in vbsp.vector(row, 'rendercolor', (255, 255, 255)))
            self.stats['dynamic'] += self.add(name, vbsp.vector(row, 'origin'), angles, float(vbsp.first(row.get('modelscale', '1')) or 1),
                                              int(float(vbsp.first(row.get('skin', '0')) or 0)), None if tint == (255, 255, 255) else tint,
                                              solid=solid)
