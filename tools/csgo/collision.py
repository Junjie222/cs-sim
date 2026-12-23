"""What a player collides with in a CS:GO map: solid brushes, displacements and prop hulls, player clips and ladders.

Solid surfaces go into the scene as nodes marked { "collision": "only" }, which the app takes out of the drawn scene and
builds its collision from (src/scene-collision.mjs). Player clips and sky brushes become source-clips/player.json boxes:
they stop players and not bullets. Ladder brushes become the boxes derive-ladders.mjs places climbable ladders in.
"""
import numpy as np

import vbsp
from geometry import CELL, Transform, axes, facing_out, to_scene
from glb import quaternion
from props import model_scene
from studiomdl import METRES

SOLID = vbsp.CONTENTS_SOLID | vbsp.CONTENTS_WINDOW | vbsp.CONTENTS_GRATE
SKY = vbsp.SURF_SKY | vbsp.SURF_SKY2D
CLIP_STEP = 8.0      # inches: the footprint a sloped or diagonal clip is cut into
MAX_WALLS = 60000
SOLID_ENTITIES = {'func_brush', 'func_wall', 'func_breakable_surf', 'func_breakable', 'func_physbox', 'func_physbox_multiplayer',
                  'func_tracktrain', 'func_movelinear', 'func_button', 'func_lod', 'func_door', 'func_plat', 'func_train',
                  'func_monitor', 'func_reflective_glass', 'func_detail_blocker'}


class Brush:
    """A convex brush: planes, its faces' windings and its bounds (Source units)."""

    def __init__(self, bsp, number):
        row = bsp.brushes[number]
        sides = bsp.brush_sides[row['first_side']:row['first_side'] + row['num_sides']]
        sides = sides[sides['bevel'] == 0]
        planes = bsp.planes[sides['plane']]
        self.contents = int(row['contents'])
        self.normals, self.dists = planes['normal'].astype(np.float64), planes['dist'].astype(np.float64)
        flags = np.where(sides['texinfo'] >= 0, bsp.texinfo['flags'][np.maximum(sides['texinfo'], 0)], 0)
        self.sky = bool((flags & SKY).any())
        self.windings = vbsp.brush_windings(list(zip(self.normals, self.dists)))
        points = [w for w in self.windings if w is not None]
        self.points = np.concatenate(points) if points else np.zeros((0, 3))
        self.empty = len(points) < 4
        self.low, self.high = (self.points.min(0), self.points.max(0)) if points else (np.zeros(3), np.zeros(3))

    @property
    def box(self):
        return bool((np.abs(self.normals).max(1) > 0.9999).all())

    def boxes(self, step=CLIP_STEP):
        """The brush as axis-aligned boxes: itself, or columns over its footprint joined where they are alike."""
        if self.box:
            return [(self.low, self.high)]
        size = self.high - self.low
        counts = np.maximum(1, np.minimum(np.ceil(size[:2] / step), 400)).astype(int)
        cell = size[:2] / counts
        x = self.low[0] + (np.arange(counts[0]) + 0.5) * cell[0]
        y = self.low[1] + (np.arange(counts[1]) + 0.5) * cell[1]
        gx, gy = np.meshgrid(x, y, indexing='ij')
        bottom, top = np.full(gx.shape, self.low[2]), np.full(gx.shape, self.high[2])
        inside = np.ones(gx.shape, bool)
        # A column counts when the brush reaches at least a quarter cell of it, so thin diagonal walls stay whole.
        slack = np.abs(self.normals[:, :2]) @ (cell * 0.45)
        for (nx, ny, nz), dist, give in zip(self.normals, self.dists, slack):
            rest = dist - nx * gx - ny * gy
            if abs(nz) < 1e-6:
                inside &= rest >= -give
            elif nz > 0:
                top = np.minimum(top, rest / nz)
            else:
                bottom = np.maximum(bottom, rest / nz)
        inside &= top - bottom > 0.5
        out = []
        for j in range(counts[1]):
            i = 0
            while i < counts[0]:
                if not inside[i, j]:
                    i += 1
                    continue
                start = i
                low, high = bottom[i, j], top[i, j]
                while i < counts[0] and inside[i, j] and abs(bottom[i, j] - low) < 1 and abs(top[i, j] - high) < 1:
                    i += 1
                out.append([start, i, j, j + 1, low, high])
        # Join equal runs of neighbouring rows.
        joined = []
        open_runs = {}
        for run in out:
            key = (run[0], run[1], round(run[4]), round(run[5]))
            last = open_runs.get(key)
            if last is not None and last[3] == run[2]:
                last[3] = run[3]
                continue
            open_runs[key] = run
            joined.append(run)
        return [(np.array([self.low[0] + a * cell[0], self.low[1] + c * cell[1], low]),
                 np.array([self.low[0] + b * cell[0], self.low[1] + d * cell[1], high])) for a, b, c, d, low, high in joined]


class Collision:
    def __init__(self, bsp, glb):
        self.bsp, self.glb = bsp, glb
        self.groups = {}
        self.clips, self.ladders = [], []
        self.material = glb.material({'name': 'collision', 'pbrMetallicRoughness': {'metallicFactor': 0, 'roughnessFactor': 1}})
        self.hulls = {}
        self.stats = {'brushes': 0, 'clips': 0, 'hulls': 0, 'boxes': 0}

    def polygon(self, points, normal):
        """One convex polygon (Source units) into the collision mesh of its cell; floors apart from walls."""
        scene = to_scene(points)
        middle = scene.mean(0)
        floor = normal[2] > 0.7
        key = (int(middle[0] // CELL), int(middle[2] // CELL), int(middle[1] // 1.5) if floor else int(middle[1] // 12), floor)
        group = self.groups.setdefault(key, [[], [], 0])
        fan = np.arange(1, len(scene) - 1)
        triangles = facing_out(scene, np.stack([np.zeros_like(fan), fan, fan + 1], 1), axes(normal))
        group[0].append(scene.astype(np.float32))
        group[1].append(triangles + group[2])
        group[2] += len(scene)

    def add_brushes(self, head, transform=None, skip=None, solid=True):
        transform = transform or Transform()
        for number in self.bsp.model_brushes(head):
            contents = int(self.bsp.brushes[number]['contents'])
            if not contents & (SOLID | vbsp.CONTENTS_PLAYERCLIP | vbsp.CONTENTS_LADDER):
                continue
            brush = Brush(self.bsp, number)
            if brush.empty or (skip and skip(brush)):
                continue
            if contents & vbsp.CONTENTS_LADDER:
                points = transform.points(brush.points)
                self.ladders.append((points.min(0), points.max(0)))
                if not contents & SOLID:
                    continue
            if contents & SOLID and not brush.sky and solid:
                for normal, winding in zip(brush.normals, brush.windings):
                    if winding is not None:
                        self.polygon(transform.points(winding), transform.normals(normal[None])[0])
                self.stats['brushes'] += 1
            elif contents & vbsp.CONTENTS_PLAYERCLIP or brush.sky:
                if transform.identity:
                    self.clips += brush.boxes()
                else:
                    points = transform.points(brush.points)
                    self.clips.append((points.min(0), points.max(0)))
                self.stats['clips'] += 1

    def add_displacements(self, surfaces, sky=None):
        for index in np.nonzero(self.bsp.faces['disp'] >= 0)[0]:
            built = vbsp.displacement(self.bsp, self.bsp.faces[index], None)
            if built is None or (sky and sky.contains(built[0].mean(0))):
                continue
            points, _, _, side = built
            if not int(self.bsp.disp_info[self.bsp.faces[index]['disp']]['contents']) & SOLID:
                continue
            triangles = vbsp.displacement_triangles(side)
            face = self.bsp.faces[index]
            normal = self.bsp.face_normal(face)
            scene = to_scene(points)
            middle = scene.mean(0)
            key = ('disp', int(middle[0] // CELL), int(middle[2] // CELL), int(middle[1] // 6), bool(normal[2] > 0.7))
            group = self.groups.setdefault(key, [[], [], 0])
            group[0].append(scene.astype(np.float32))
            group[1].append(facing_out(scene, triangles, axes(normal)) + group[2])
            group[2] += len(scene)

    def hull_mesh(self, model, solid):
        """The shared collision mesh of a prop model: its convex hulls (solid 6) or its bounding box (solid 2)."""
        key = (model.name, solid == vbsp.SOLID_BBOX)
        if key not in self.hulls:
            pieces = []
            if solid == vbsp.SOLID_BBOX:
                low, high = model.hull_min, model.hull_max
                corners = np.array([[(low, high)[(i >> k) & 1][k] for k in range(3)] for i in range(8)], np.float64)
                faces = np.array([[0, 2, 1], [1, 2, 3], [4, 5, 6], [5, 7, 6], [0, 1, 4], [1, 5, 4], [2, 6, 3], [3, 6, 7],
                                  [0, 4, 2], [2, 4, 6], [1, 3, 5], [3, 7, 5]])
                pieces = [(corners, faces)]
            else:
                try:
                    pieces = model.hulls()
                except (ValueError, IndexError) as error:
                    print(f'{model.name}: collision hulls: {error}')
            if not pieces:
                self.hulls[key] = None
            else:
                offsets = np.cumsum([0] + [len(points) for points, _ in pieces])
                points = np.concatenate([p for p, _ in pieces])
                indices = np.concatenate([f + o for (_, f), o in zip(pieces, offsets)])
                primitive = self.glb.primitive(model_scene(points), indices, material=self.material)
                self.hulls[key] = self.glb.mesh('collision_prop', [primitive])
        return self.hulls[key]

    def add_props(self, placed):
        for model, rotation, origin, scale, solid in placed:
            if solid not in (vbsp.SOLID_BBOX, vbsp.SOLID_VPHYSICS):
                continue
            mesh = self.hull_mesh(model, solid)
            if mesh is None:
                continue
            node = {'mesh': mesh, 'translation': [round(float(v), 5) for v in to_scene(origin)], 'extras': {'collision': 'only'}}
            if solid != vbsp.SOLID_BBOX:
                node['rotation'] = quaternion(rotation[[1, 2, 0]][:, [1, 2, 0]])
            if abs(scale - 1) > 1e-4:
                node['scale'] = [round(float(scale), 5)] * 3
            self.glb.node('collision_prop', **node)
            self.stats['hulls'] += 1

    def emit(self):
        for key, (positions, indices, _) in sorted(self.groups.items(), key=lambda item: repr(item[0])):
            primitive = self.glb.primitive(np.concatenate(positions), np.concatenate(indices), material=self.material)
            self.glb.node('collision_world', mesh=self.glb.mesh('collision_world', [primitive]), extras={'collision': 'only'})

    def clip_walls(self):
        """The clip boxes in the scene frame for source-clips/player.json."""
        out = []
        for low, high in self.clips:
            a, b = to_scene(low), to_scene(high)
            if b[1] - a[1] < 0.01 or min(b[0] - a[0], b[2] - a[2]) < 0.002:
                continue
            out.append([round(float(v), 4) for v in (*a, *b)])
        self.stats['boxes'] = len(out)
        if len(out) > MAX_WALLS:
            print(f'{len(out)} clip boxes; the app reads {MAX_WALLS}')
            out.sort(key=lambda b: -(b[3] - b[0]) * (b[4] - b[1]) * (b[5] - b[2]))
            out = out[:MAX_WALLS]
        return out

    def ladder_boxes(self):
        """Ladder volumes at least 48 units tall, in the scene frame, as derive-ladders.mjs --physics reads them."""
        pieces = [(low.copy(), high.copy()) for low, high in self.ladders]
        # Rungs and stacked pieces of one ladder touch: join what overlaps within two units sideways and 20 up.
        joined = True
        while joined:
            joined = False
            for i in range(len(pieces)):
                for j in range(i + 1, len(pieces)):
                    (a, b), (c, d) = pieces[i], pieces[j]
                    if (np.abs((a + b)[:2] - (c + d)[:2]) / 2 <= 6).all() and a[2] <= d[2] + 20 and c[2] <= b[2] + 20:
                        pieces[i] = (np.minimum(a, c), np.maximum(b, d))
                        del pieces[j]
                        joined = True
                        break
                if joined:
                    break
        out = []
        for low, high in pieces:
            size = high - low
            if size[2] < 48:
                continue
            slabs = [(low, high)]
            if min(size[:2]) > 12:
                # A thick volume can be climbed from any side: try both of its middles.
                middle = (low + high) / 2
                slabs = []
                for axis in (0, 1):
                    a, b = low.copy(), high.copy()
                    a[axis], b[axis] = low[axis] + 1, high[axis] - 1
                    a[1 - axis], b[1 - axis] = middle[1 - axis] - 12, middle[1 - axis] + 12
                    a[axis], b[axis] = max(a[axis], middle[axis] - 11), min(b[axis], middle[axis] + 11)
                    slabs.append((a, b))
            for a, b in slabs:
                a, b = to_scene(a), to_scene(b)
                out.append({'min': [round(float(v), 4) for v in a], 'max': [round(float(v), 4) for v in b]})
        return out
