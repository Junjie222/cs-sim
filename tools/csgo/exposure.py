"""The exposure of a CS:GO map: what the game's auto exposure settles on, as one number for the whole map and as a grid of
what it aims for in every place and direction.

CS:GO turns the exposure until the brightest few percent of the picture (SetTonemapPercentBrightPixels, 2 by default)
reach a share of white (SetTonemapPercentTarget, 60 by default), within the map's limits. The one number (map_exposure) is
what takes from before the grid play at: the average over views from places all over the nav mesh. The grid (exposure_grid) is
`eye` in environment.json, which src/eye-exposure.mjs turns the exposure by as the game does:
  low, high (the map's limits), rate (SetTonemapRate), steps (a byte b stands for low * (high / low) ^ ((b - 1) / steps); 0 is
  no answer), pitches (Source degrees, down is positive), yaws (that many, from 0 degrees round), and fine and coarse, each
  { size [x, y, z], origin (the low corner), step, targets: base64 of gzipped bytes [z][y][x][pitch][yaw] }. A cell's answer is
  for its middle. The fine cells are where people stand, the coarse ones wherever there is air.

usage: python exposure.py <map.bsp> <map pack> <backup folder> <pak01_dir.vpk> <archive cache>
(adds the grid to a pack that is already installed)
"""
import base64
import gzip
import importlib.util
import json
import re
import subprocess
import sys
import tempfile
from pathlib import Path

import numpy as np

import vbsp

LUMINANCE = np.array([0.2126, 0.7152, 0.0722], np.float32)
EYE = 64.0
AZIMUTHS, ELEVATIONS = 72, 11
HALF_WIDE, HALF_HIGH = np.radians(53.0), np.radians(37.0)
# The compiler's one colour per material is its average; the brightest pixels of a view are the light parts of a texture.
CONTRAST = 1.3
# The same for the grid, measured: at 1.3 it aimed a third of a stop darker than 51 pictures of the app on Nuke, Mirage, Inferno and
# Dust 2 asked for. The one number for a map keeps its 1.3, or takes from before the grid would change.
GRID_CONTRAST = 1.1
HIDDEN = vbsp.SURF_NODRAW | vbsp.SURF_HINT | vbsp.SURF_SKIP | vbsp.SURF_TRIGGER


def outputs(entities, name):
    """The first value an entity output sends to <name>, or None."""
    for row in entities:
        for value in row.values():
            for text in value if isinstance(value, list) else [value]:
                match = re.search(rf'[,\x1b]{name}[,\x1b]([\d.]+)', str(text), re.I)
                if match:
                    return float(match[1])
    return None


def targets(entities):
    """(share of the picture that is the brightest, the level it is brought to) of the map's tonemap controller."""
    bright, level = outputs(entities, 'SetTonemapPercentBrightPixels'), outputs(entities, 'SetTonemapPercentTarget')
    # Cache writes .6 where the others write 60, and so plays at its lowest exposure.
    return (2.0 if bright is None else bright) / 100, (60.0 if level is None else level) / 100


def pick(points, count):
    """`count` of the points, each as far as possible from those before it."""
    points = np.asarray(points, np.float64)
    if len(points) <= count:
        return points
    chosen, distance = [0], np.linalg.norm(points - points[0], axis=1)
    while len(chosen) < count:
        chosen.append(int(distance.argmax()))
        distance = np.minimum(distance, np.linalg.norm(points - points[chosen[-1]], axis=1))
    return points[chosen]


def spots(bsp, nav, count=24):
    """Eye positions (Source units) spread over the nav mesh, or the spawns of a map without one."""
    middles = []
    if nav:
        path = Path(__file__).resolve().parent.parent / 'cs2' / 'extract-map-zones.py'
        spec = importlib.util.spec_from_file_location('map_zones', path)
        zones = importlib.util.module_from_spec(spec)
        if str(path.parent) not in sys.path:
            sys.path.append(str(path.parent))
        spec.loader.exec_module(zones)
        # Narrow areas are ledges and gaps between props, not places to look around from.
        for _, corners in zones.csgo_nav_areas(nav):
            corners = np.asarray(corners, np.float64)
            if np.ptp(corners[:, :2], axis=0).min() >= 48:
                middles.append(corners.mean(0))
    if not middles:
        middles = [vbsp.vector(row, 'origin') for row in bsp.entities
                   if vbsp.first(row.get('classname')) in ('info_player_terrorist', 'info_player_counterterrorist')]
    return pick(middles, count) + (0, 0, EYE) if len(middles) else np.zeros((0, 3))


class Faces:
    """The world's faces as triangles to cast rays at."""

    def __init__(self, bsp):
        self.bsp, corners, owners = bsp, [], []
        world = bsp.models[0]
        for index in range(int(world['first_face']), int(world['first_face'] + world['num_faces'])):
            face = bsp.faces[index]
            if bsp.texinfo[face['texinfo']]['flags'] & HIDDEN:
                continue
            winding = bsp.face_vertices(face)
            for k in range(1, len(winding) - 1):
                corners.append((winding[0], winding[k], winding[k + 1]))
                owners.append(index)
        self.corners, self.owners = np.array(corners, np.float32).reshape(-1, 3, 3), np.array(owners, np.int64)
        self.middles = self.corners.mean(1)
        self.radii = np.linalg.norm(self.corners - self.middles[:, None], axis=2).max(1)
        self.light = {}

    def cast(self, eye, rays):
        """The nearest triangle every ray meets (-1: none) and where."""
        eye = np.asarray(eye, np.float32)
        way = self.middles - eye
        distance = np.linalg.norm(way, axis=1)
        reach = np.arcsin(np.clip(self.radii / np.maximum(distance, 1e-3), 0, 1))
        reach[distance <= self.radii] = np.pi
        near = rays @ (way / np.maximum(distance, 1e-3)[:, None]).T >= np.cos(reach)
        ray, triangle = np.nonzero(near)
        a = self.corners[triangle, 0]
        ab, ac, d = self.corners[triangle, 1] - a, self.corners[triangle, 2] - a, rays[ray]
        p = np.cross(d, ac)
        det = (ab * p).sum(1)
        with np.errstate(divide='ignore', invalid='ignore'):
            s = eye - a
            u = (s * p).sum(1) / det
            q = np.cross(s, ab)
            v, t = (d * q).sum(1) / det, (ac * q).sum(1) / det
            hit = (np.abs(det) > 1e-6) & (u >= -1e-4) & (v >= -1e-4) & (u + v <= 1.0001) & (t > 1)
        ray, triangle, t = ray[hit], triangle[hit], t[hit]
        order = np.lexsort((t, ray))
        ray, triangle, t = ray[order], triangle[order], t[order]
        first = np.concatenate([[True], ray[1:] != ray[:-1]]) if len(ray) else np.zeros(0, bool)
        found, where = np.full(len(rays), -1), np.zeros((len(rays), 3), np.float32)
        found[ray[first]] = triangle[first]
        where[ray[first]] = eye + rays[ray[first]] * t[first, None]
        return found, where

    def level(self, triangle, point, chance):
        """The light a face sends back from a point at exposure 1, or None for the sky."""
        index = int(self.owners[triangle])
        face = self.bsp.faces[index]
        info = self.bsp.texinfo[face['texinfo']]
        if info['flags'] & (vbsp.SURF_SKY | vbsp.SURF_SKY2D):
            return None
        reflectivity = self.bsp.texdata[info['texdata']]['reflectivity']
        if index not in self.light:
            light = vbsp.face_light(self.bsp, face, bool(info['flags'] & vbsp.SURF_BUMPLIGHT)) if not info['flags'] & vbsp.SURF_NOLIGHT else None
            self.light[index] = None if light is None else light[0]
        total = self.light[index]
        if total is None:
            return float(reflectivity @ LUMINANCE)
        height, width = total.shape[:2]
        if face['disp'] >= 0:
            # A displacement's luxels follow its grid; any of them will do.
            s, t = int(chance * width * height) % width, int(chance * height)
        else:
            s, t = info['lm'][:, :3] @ point + info['lm'][:, 3] - face['lm_min']
        return float((total[min(max(int(t), 0), height - 1), min(max(int(s), 0), width - 1)] * reflectivity) @ LUMINANCE) * CONTRAST


def sky_at(sky, rays):
    """The light of the raw sky panorama (environment.sky_light) in Source directions."""
    level = sky @ LUMINANCE
    height, width = level.shape
    u = (-np.arctan2(rays[:, 1], rays[:, 0]) / (2 * np.pi)) % 1
    v = np.arccos(np.clip(rays[:, 2], -1, 1)) / np.pi
    return level[np.minimum((v * height).astype(int), height - 1), np.minimum((u * width).astype(int), width - 1)]


def view_exposures(faces, sky, eyes, limits, bright, target):
    """The game's exposure for eight views from every eye position."""
    azimuth = np.repeat(np.arange(AZIMUTHS) * 2 * np.pi / AZIMUTHS, ELEVATIONS)
    elevation = np.tile(np.linspace(-HALF_HIGH, HALF_HIGH, ELEVATIONS), AZIMUTHS)
    rays = np.stack([np.cos(elevation) * np.cos(azimuth), np.cos(elevation) * np.sin(azimuth), np.sin(elevation)], 1).astype(np.float32)
    haze = sky_at(sky, rays) if sky is not None else np.zeros(len(rays), np.float32)
    chances = np.random.default_rng(7).random(len(rays))
    found = []
    for eye in eyes:
        triangle, where = faces.cast(eye, rays)
        # An eye inside a wall or a prop's hole in the world sees nothing.
        if (triangle < 0).mean() > 0.3:
            continue
        levels = np.zeros(len(rays))
        for i in np.nonzero(triangle >= 0)[0]:
            level = faces.level(triangle[i], where[i], chances[i])
            levels[i] = haze[i] if level is None else level
        for yaw in np.arange(8) * np.pi / 4:
            view = levels[np.abs((azimuth - yaw + np.pi) % (2 * np.pi) - np.pi) <= HALF_WIDE]
            found.append(min(limits[1], max(limits[0], target / max(1e-3, float(np.quantile(view, 1 - bright))))))
    return found


def map_exposure(bsp, limits, sky=None, nav=None):
    """One exposure for the map, or None when it sets none itself."""
    if not limits:
        return None
    found = view_exposures(Faces(bsp), sky, spots(bsp, nav), limits, *targets(bsp.entities))
    # The average in stops: as far from the darkest rooms' exposure as from the brightest squares'.
    return round(float(np.exp(np.mean(np.log(found)))) if found else min(limits[1], max(limits[0], 1.0)), 4)


# The grid.
FINE, COARSE = (64.0, 64.0, 64.0), (256.0, 256.0, 192.0)
PITCHES, YAWS = (55.0, 22.0, 0.0, -22.0, -55.0), 8
RAYS_AROUND, RAYS_UP = 72, 34
# The part of the picture that counts, of a 16:9 screen.
LOOKED_AT = 0.9, 0.85
# The middle of the picture is not left darker than this.
AVERAGE = 0.03
# environment.json may take a megabyte.
ROOM = 1_000_000
SOLID, SKY, CUT_OUT = 0, 1, 2


def window_glow(files, source, color):
    """The windows that shine by the alpha of a mask (windows.py): (the share of the light on them that a texel still gives back, the
    light it has of its own), or None for all others."""
    if not source.flag('$selfillum_envmapmask_alpha') or not source.texture('$envmapmask'):
        return None
    from windows import glow_mask
    glow = glow_mask(files, source) / 255.0 * 8
    return np.maximum(1 - glow, 0), glow[..., None] * color * np.array(source.color('$selfillumtint'))


def texels(corners, shape):
    """The rows and columns of a picture under 15 points of every triangle (n, 3, 2) of texture coordinates."""
    # Panes shine and the bars between them do not: a triangle's share of either decides whether an eye takes it for a lamp.
    shares = np.array([(a + 1 / 3, b + 1 / 3, 13 / 3 - a - b) for a in range(5) for b in range(5 - a)]) / 5
    u, v = np.moveaxis(np.einsum('sk,nkd->nsd', shares, corners), -1, 0)
    return (v % 1 * shape[0]).astype(int) % shape[0], (u % 1 * shape[1]).astype(int) % shape[1]


class Scene:
    """Everything a view of the map sees as triangles that know their light: world faces, displacements and static props."""

    def __init__(self, bsp, files):
        self.bsp, self.files = bsp, files
        self.corners, self.owner, self.plain, self.kind = [], [], [], []
        self.faces, self.light, self.lit = [], [], 0
        self.painted = {}
        self.world()
        self.props()

    def add(self, corners, owner, plain, kind):
        self.corners.append(np.asarray(corners, np.float32).reshape(-1, 9))
        count = len(self.corners[-1])
        self.owner.append(np.full(count, owner, np.int32))
        self.plain.append(np.broadcast_to(np.asarray(plain, np.float32), count))
        self.kind.append(np.full(count, kind, np.uint8))

    def world(self):
        bsp, world = self.bsp, self.bsp.models[0]
        for index in range(int(world['first_face']), int(world['first_face'] + world['num_faces'])):
            face = bsp.faces[index]
            info = bsp.texinfo[face['texinfo']]
            # Glass shows what is behind it.
            if info['flags'] & (HIDDEN | vbsp.SURF_TRANS):
                continue
            winding = bsp.face_vertices(face)
            fan = np.array([(winding[0], winding[k], winding[k + 1]) for k in range(1, len(winding) - 1)], np.float32)
            if info['flags'] & (vbsp.SURF_SKY | vbsp.SURF_SKY2D):
                self.add(fan, -1, 0, SKY)
                continue
            color = self.world_color(int(info['texdata'])) * LUMINANCE * GRID_CONTRAST
            light = None if info['flags'] & vbsp.SURF_NOLIGHT else vbsp.face_light(bsp, face, bool(info['flags'] & vbsp.SURF_BUMPLIGHT))
            if light is None:
                self.add(fan, -1, color.sum(), SOLID)
                continue
            back = light[0] @ color
            height, width = back.shape
            shaped = vbsp.displacement(bsp, face, info) if face['disp'] >= 0 else None
            if shaped:
                points, _, _, side = shaped
                triangles = vbsp.displacement_triangles(side)
                # The lightmap of a displacement lies on its grid.
                t = np.minimum(((triangles // side).mean(1) / (side - 1) * height).astype(int), height - 1)
                s = np.minimum(((triangles % side).mean(1) / (side - 1) * width).astype(int), width - 1)
                self.add(points[triangles], -1, back[t, s], SOLID)
                continue
            lm, low = info['lm'].astype(np.float64), face['lm_min']
            self.faces.append([*lm[0, :3], lm[0, 3] - low[0], *lm[1, :3], lm[1, 3] - low[1], self.lit, width, height, 1])
            self.light.append(back.ravel())
            self.lit += back.size
            self.add(fan, len(self.faces) - 1, 0, SOLID)

    def world_color(self, index):
        """What a world material sends back, as it is drawn."""
        if index not in self.painted:
            import vmt
            from vtf import Vtf
            row = self.bsp.texdata[index]
            color, source = row['reflectivity'], vmt.load(self.files, self.bsp.material_names[row['name']])
            # $reflectivity only tells the light compiler how much to bounce: Nuke's river is drawn at an eighth of it.
            texture = source.texture('$basetexture') if '$reflectivity' in source.params else None
            data = self.files.read(f'materials/{texture}.vtf') if texture else None
            if data:
                color = np.array(Vtf(data).reflectivity) * np.clip(np.array(source.color('$color')) * source.color('$color2'), 0, 1) ** 2.2
            self.painted[index] = np.asarray(color, np.float32)
        return self.painted[index]

    def color(self, model, skin, index):
        """(what a prop material sends back, its kind, how it glows (window_glow) or None), or None for one that is looked through."""
        import vmt
        from vtf import Vtf
        for path in model.material_paths(model.skin_material(skin, index)):
            source = vmt.load(self.files, path)
            if not source.found:
                continue
            if source.flag('$translucent') or source.flag('$additive') or source.flag('$no_draw'):
                return None
            texture = source.texture('$basetexture')
            data = self.files.read(f'materials/{texture}.vtf') if texture else None
            color = np.array(Vtf(data).reflectivity) if data else np.full(3, 0.2)
            # The picture that is multiplied over the first (prop_paint.py). Valve's files have blanks after the names of these.
            values = {name.strip(): str(value).strip() for name, value in source.params.items()}
            second = values.get('$decaltexture') if values.get('$decalblendmode') == '1' else None
            data = self.files.read(f'materials/{second.lower().removesuffix(".vtf")}.vtf') if second else None
            if data:
                color = color * np.array(Vtf(data).reflectivity)
            color = color * np.array(source.color('$color2')) ** 2.2
            return color, CUT_OUT if source.flag('$alphatest') else SOLID, window_glow(self.files, source, color)
        return np.full(3, 0.2), SOLID, None

    def props(self):
        import environment
        from ambient import cubes_at
        from props import cube_light, vhv_light
        from studiomdl import angle_matrix, load_model, parse_vhv
        bsp = self.bsp
        version, data = bsp.game_lumps().get('sprp', (0, b''))
        if not len(data):
            return
        names, rows = vbsp.parse_static_props(version, data)
        sun = environment.find_sun(bsp.entities)
        cubes = cubes_at(bsp, rows['origin'].astype(np.float64) + (0, 0, 16))
        models, colors = {}, {}
        for index in np.argsort(rows['model'], kind='stable'):
            row = rows[index]
            name = names[row['model']]
            if name not in models:
                try:
                    model = load_model(self.files, name)
                    if model is not None:
                        model.shapes = model.meshes(0, 0) if model.vvd is not None and model.vtx is not None else []
                except (ValueError, IndexError):
                    model = None
                models[name] = model
            model = models[name]
            if model is None:
                continue
            baked = None
            for stem in (f'sp_hdr_{index}.vhv', f'sp_{index}.vhv'):
                if stem in bsp.pak:
                    baked = parse_vhv(bsp.pak.read(stem))[1]
                    break
            turn = angle_matrix(row['angles'])
            tint = (row['color'][:3] / 255.0) ** 2.2 if any(row['color'][:3]) else np.ones(3)
            for mesh in model.shapes:
                if not len(mesh.indices):
                    continue
                key = (name, int(row['skin']), mesh.material)
                if key not in colors:
                    colors[key] = self.color(model, int(row['skin']), mesh.material)
                if colors[key] is None:
                    continue
                color, kind, glow = colors[key]
                own = baked.get((0, mesh.light_mesh)) if baked else None
                if own is not None and len(own) == len(mesh.positions):
                    light, share = vhv_light(own)
                    light = light + share[:, None] * (sun['linear'] if sun else 0)
                else:
                    light = cube_light(np.nan_to_num(cubes[index], nan=0.05), mesh.normals @ turn.T)
                back = light @ (color * tint * LUMINANCE * GRID_CONTRAST)
                triangles = np.asarray(mesh.indices).reshape(-1, 3)
                points = mesh.positions @ turn.T * float(row['scale']) + row['origin']
                back = back[triangles].mean(1)
                if glow:
                    own, shine = (part[tuple(texels(mesh.uvs[triangles], part.shape))].mean(1) for part in glow)
                    back = back * own + shine @ (tint * LUMINANCE * GRID_CONTRAST)
                self.add(points[triangles], -1, back, kind)

    def write(self, folder):
        for name, rows, kind in (('corners', self.corners, np.float32), ('owner', self.owner, np.int32), ('plain', self.plain, np.float32),
                                 ('kind', self.kind, np.uint8), ('light', self.light, np.float32)):
            (folder / f'{name}.bin').write_bytes(np.concatenate(rows).astype(kind).tobytes() if rows else b'')
        (folder / 'faces.bin').write_bytes(np.array(self.faces, np.float64).tobytes())


def sky_camera(entities):
    """Where the model of the surroundings is seen from, and how much smaller it is; None for a map without one."""
    row = next((row for row in entities if vbsp.first(row.get('classname')) == 'sky_camera'), None)
    return [*map(float, vbsp.vector(row, 'origin')), max(1.0, float(vbsp.first(row.get('scale')) or 16))] if row else None


def grid_targets(scene, sky, eyes, bright, target, pitches=PITCHES, yaws=YAWS):
    """What the game's exposure aims for (places, pitches, yaws) without the map's limits, NaN where nothing can be seen."""
    with tempfile.TemporaryDirectory(prefix='strafe-eye-') as name:
        folder = Path(name)
        scene.write(folder)
        (folder / 'eyes.bin').write_bytes(np.asarray(eyes, np.float32).tobytes())
        level = (sky[::4, ::4] @ LUMINANCE if sky is not None else np.zeros((2, 4))).astype(np.float32)
        (folder / 'sky.bin').write_bytes(level.tobytes())
        job = {'azimuths': RAYS_AROUND, 'elevations': RAYS_UP, 'yaws': yaws, 'pitches': [-float(np.radians(p)) for p in pitches],
               'bright': bright, 'target': target, 'average': AVERAGE, 'halfWide': LOOKED_AT[0] * 4 / 3, 'halfHigh': LOOKED_AT[1] * 3 / 4,
               'camera': sky_camera(scene.bsp.entities), 'skySize': [level.shape[1], level.shape[0]]}
        (folder / 'scene.json').write_text(json.dumps(job))
        subprocess.run(['node', str(Path(__file__).with_name('exposure-views.mjs')), str(folder)], check=True)
        return np.fromfile(folder / 'targets.bin', np.float32).reshape(-1, len(pitches), yaws)


def places(bsp, areas, low, high, step, near):
    """(size, cell numbers, middles) of the cells to look from: those people's eyes come to, or all with air in them."""
    from ambient import leaves_at
    size = np.maximum(1, np.ceil((high - low) / step).astype(int))
    wanted = np.full(size[::-1], not near)
    if near:
        for corners in areas:
            # From a crouched player's eyes to the top of a jump, and half a cell more for the filtering.
            first = np.maximum(np.floor((corners.min(0) + (-16, -16, 40) - low) / step - 0.5), 0).astype(int)
            last = np.minimum(np.floor((corners.max(0) + (16, 16, 100) - low) / step + 0.5), size - 1).astype(int)
            wanted[first[2]:last[2] + 1, first[1]:last[1] + 1, first[0]:last[0] + 1] = True
    cells = np.flatnonzero(wanted)
    z, y, x = np.unravel_index(cells, size[::-1])
    middles = low + (np.stack([x, y, z], 1) + 0.5) * step
    leaves = bsp.leafs[leaves_at(bsp, middles)]
    air = ((leaves['contents'] & 1) == 0) & (leaves['cluster'] >= 0)
    return size, cells[air], middles[air]


def exposure_grid(bsp, files, limits, sky=None, nav=None, room=ROOM):
    """The `eye` entry of environment.json, or None for a map that sets no exposure or leaves nothing to adapt."""
    from ambient import nav_corners
    if not limits or limits[1] <= max(limits[0], 1e-3) * 1.02:
        return None
    areas = nav_corners(nav)
    if areas is not None:
        areas = areas.reshape(-1, 4, 3)
        low, high = areas.min((0, 1)) - (192, 192, 128), areas.max((0, 1)) + (192, 192, 512)
    else:
        spawns = np.array([vbsp.vector(row, 'origin') for row in bsp.entities if vbsp.first(row.get('classname')) in
                           ('info_player_terrorist', 'info_player_counterterrorist', 'info_deathmatch_spawn')])
        if not len(spawns):
            return None
        areas = np.stack([spawns + (x, y, 0) for x, y in ((-256, -256), (256, -256), (256, 256), (-256, 256))], 1)
        low, high = spawns.min(0) - (1024, 1024, 256), spawns.max(0) + (1024, 1024, 768)
    low, high = np.maximum(low, bsp.models[0]['min']), np.minimum(high, bsp.models[0]['max'])
    scene, (bright, target) = Scene(bsp, files), targets(bsp.entities)
    fine, coarse = np.array(FINE), np.array(COARSE)
    while True:
        parts = [(step, *places(bsp, areas, low, high, step, near)) for step, near in ((fine, True), (coarse, False))]
        eyes = np.concatenate([part[3] for part in parts])
        if len(eyes) <= 14_000:
            break
        fine, coarse = fine * 1.15, coarse * 1.1
    found = grid_targets(scene, sky, eyes, bright, target)
    if np.isnan(found).all():
        return None
    # A map may set no lowest exposure; what its brightest views ask for is one.
    bottom = max(limits[0], min(limits[1] * 0.9, float(np.nanpercentile(found, 1))), 0.05)
    # Steps of about 3 %, which the filtering between cells and the eye's own time smooth out.
    steps = int(np.clip(np.ceil(np.log(limits[1] / bottom) / 0.03), 8, 60))
    levels = np.log(np.clip(found, bottom, limits[1]) / bottom) / np.log(limits[1] / bottom) * steps
    data = np.where(np.isnan(found), 0, np.round(np.nan_to_num(levels)) + 1).astype(np.uint8)
    out = {'low': round(float(bottom), 4), 'high': round(float(limits[1]), 4), 'rate': outputs(bsp.entities, 'SetTonemapRate') or 1.0, 'steps': steps,
           'pitches': list(PITCHES), 'yaws': YAWS}
    at = 0
    for name, (step, size, cells, middles) in zip(('fine', 'coarse'), parts):
        grid = np.zeros((int(np.prod(size)), len(PITCHES) * YAWS), np.uint8)
        grid[cells] = data[at:at + len(cells)].reshape(len(cells), -1)
        at += len(cells)
        out[name] = {'size': [int(v) for v in size], 'origin': [round(float(v), 2) for v in low], 'step': [round(float(v), 2) for v in step],
                     'targets': base64.b64encode(gzip.compress(grid.tobytes(), 9, mtime=0)).decode('ascii')}
    if len(out['fine']['targets']) + len(out['coarse']['targets']) > room:
        print('no room for the fine exposure grid')
        del out['fine']
    return out


def main(source, pack, backup, archives, cache):
    import environment
    from ambient import change_environment
    from vpkfile import GameFiles, Vpk
    bsp = vbsp.Bsp(source)
    files = GameFiles(bsp.pak, Vpk(archives, cache=cache))
    nav, name = source.with_suffix('.nav'), str(vbsp.first(bsp.entities[0].get('skyname', ''))).lower()
    held = json.loads((pack / 'source-environment' / 'environment.json').read_text(encoding='utf-8'))
    held.pop('eye', None)
    grid = exposure_grid(bsp, files, environment.exposure_range(bsp.entities), environment.sky_light(files, name) if name else None,
                         nav.read_bytes() if nav.exists() else None, ROOM - len(json.dumps(held, separators=(',', ':'))))
    if not grid:
        sys.exit(f'{source.name} sets no exposure to adapt')
    change_environment(pack, backup, {'eye': grid})
    print(f'{pack.name}: {grid["low"]} to {grid["high"]}, rate {grid["rate"]}, {grid["steps"]} steps, '
          + ', '.join(f'{name} {grid[name]["size"]} {len(grid[name]["targets"]) // 1024} KB' for name in ('fine', 'coarse') if name in grid))


if __name__ == '__main__':
    main(*map(Path, sys.argv[1:6]))
