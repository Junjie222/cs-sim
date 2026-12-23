"""Turns a BSP's drawn surfaces into material groups in the scene frame: brush faces, displacements, overlays and decals.

The scene frame is the CS2 packs' one: Source (x, y, z) inches -> (y, z, x) metres.
"""
import numpy as np

import vbsp
from map_rules import decal_axes
from studiomdl import METRES, angle_matrix

CELL = 16.0  # metres; one mesh per material and cell, so the app can cull what is out of view
NO_DRAW = vbsp.SURF_NODRAW | vbsp.SURF_SKY | vbsp.SURF_SKY2D | vbsp.SURF_SKIP | vbsp.SURF_HINT | vbsp.SURF_TRIGGER
LUMP_VERTNORMALS, LUMP_VERTNORMALINDICES, LUMP_DISP_MULTIBLEND = 30, 31, 63
OVERLAY_LIFT = 0.12  # inches off the surface


def to_scene(points):
    """Source positions (inches) in the scene frame (metres)."""
    return np.asarray(points, np.float64)[..., [1, 2, 0]] * METRES


def axes(vectors):
    """Source directions in the scene frame."""
    return np.asarray(vectors)[..., [1, 2, 0]]


class Group:
    __slots__ = ('positions', 'normals', 'uvs', 'lightmap', 'paint', 'indices', 'count')

    def __init__(self):
        self.positions, self.normals, self.uvs, self.lightmap, self.paint, self.indices, self.count = [], [], [], [], [], [], 0

    def add(self, positions, normals, uvs, lightmap, indices, paint=None):
        self.positions.append(np.asarray(positions, np.float32))
        self.normals.append(np.broadcast_to(np.asarray(normals, np.float32), (len(positions), 3)))
        self.uvs.append(np.asarray(uvs, np.float32))
        self.lightmap.append(lightmap)
        self.indices.append(np.asarray(indices, np.int64) + self.count)
        if paint is not None:
            self.paint.append(np.asarray(paint, np.float32))
        self.count += len(positions)


class Transform:
    """Where a brush model stands: p -> rotation p + origin, then (3D skybox) scaled about the sky camera."""

    def __init__(self, origin=(0, 0, 0), angles=(0, 0, 0)):
        self.origin, self.rotation = np.asarray(origin, np.float64), angle_matrix(angles)
        self.identity = not np.any(self.origin) and not np.any(angles)

    def points(self, points):
        return points if self.identity else np.asarray(points) @ self.rotation.T + self.origin

    def normals(self, normals):
        return normals if self.identity else np.asarray(normals) @ self.rotation.T


class Surfaces:
    def __init__(self, bsp, materials, atlas, sky=None):
        self.bsp, self.materials, self.atlas, self.sky = bsp, materials, atlas, sky
        self.groups = {}
        self.charts = {}
        self.drawn = []         # the faces that were drawn, for overlays and decals
        self.windings = {}
        self.disps = {}
        self.pending = []       # atlas coordinates are only known once every chart is in
        self.sun_direction = None
        self.stats = {'faces': 0, 'displacements': 0, 'overlays': 0, 'decals': 0, 'unlit': 0}
        normals = bsp.array(LUMP_VERTNORMALS, '<f4')
        self.vert_normals = normals[:len(normals) // 3 * 3].reshape(-1, 3)
        self.normal_index = bsp.array(LUMP_VERTNORMALINDICES, '<u2')
        self.first_normal = np.concatenate([[0], np.cumsum(bsp.faces['num_edges'].astype(np.int64))])

    # ---- lightmaps ----

    def chart(self, index, normals_at):
        """The atlas chart of a face, made on first use. `normals_at(s, t)` gives unit normals at luxel positions."""
        if index in self.charts:
            return self.charts[index]
        bsp, face = self.bsp, self.bsp.faces[index]
        info = bsp.texinfo[face['texinfo']]
        light = vbsp.face_light(bsp, face, bool(info['flags'] & vbsp.SURF_BUMPLIGHT)) if not info['flags'] & vbsp.SURF_NOLIGHT else None
        if light is None:
            self.stats['unlit'] += 1
            self.charts[index] = None
            return None
        total, share = light
        height, width = share.shape
        t, s = np.mgrid[0:height, 0:width]
        facing = np.maximum(normals_at(s.reshape(-1), t.reshape(-1)) @ self.sun_direction, 0).reshape(height, width) \
            if self.sun_direction is not None else np.zeros((height, width))
        self.charts[index] = self.atlas.add(total, share, facing.astype(np.float32))
        return self.charts[index]

    # ---- faces ----

    def group(self, material, centre, tag=''):
        cell = tuple(int(v) for v in np.floor(np.asarray(centre)[[0, 2]] / CELL)) if tag != 'skybox3d' else (0, 0)
        return self.groups.setdefault((material, cell, tag), Group())

    def face_normals(self, index, count, plane_normal):
        """The compiler's smoothed vertex normals of a face, or its plane's."""
        at = self.first_normal[index]
        rows = self.normal_index[at:at + count]
        if len(rows) == count and count and rows.max() < len(self.vert_normals):
            normals = self.vert_normals[rows].astype(np.float64)
            length = np.linalg.norm(normals, axis=1)
            if (length > 0.5).all() and ((normals @ plane_normal) > 0.1).all():
                return normals / length[:, None]
        return np.broadcast_to(plane_normal, (count, 3))

    def texture_uv(self, info, points, material, layer=0):
        data = self.bsp.texdata[info['texdata']]
        size = np.array([max(1, data['width']), max(1, data['height'])], np.float64)
        uv = (points @ info['tex'][:, :3].T.astype(np.float64) + info['tex'][:, 3]) / size
        if material.transform is not None:
            (a, b, c), (d, e, f) = material.transform
            uv = np.stack([uv[:, 0] * a + uv[:, 1] * b + c, uv[:, 0] * d + uv[:, 1] * e + f], 1)
        if material.repeats:
            # Keeps the fraction exact in 32-bit floats: worlds place textures thousands of repeats from the origin.
            uv = uv - np.floor(uv.mean(0))
        return uv

    def lightmap_st(self, face, info, points):
        st = points @ info['lm'][:, :3].T.astype(np.float64) + info['lm'][:, 3] - face['lm_min'].astype(np.float64)
        return np.clip(st, 0, face['lm_size'].astype(np.float64)) + 0.5

    def add_model(self, number, transform=None, keep=None, tag=''):
        """Every drawn face of a brush model (0 is the world)."""
        model = self.bsp.models[number]
        transform = transform or Transform()
        for index in range(model['first_face'], model['first_face'] + model['num_faces']):
            face = self.bsp.faces[index]
            if face['texinfo'] < 0:
                continue
            info = self.bsp.texinfo[face['texinfo']]
            if info['flags'] & NO_DRAW:
                continue
            if face['disp'] >= 0:
                self.add_displacement(index, face, info, transform, tag)
            elif face['num_edges'] >= 3:
                self.add_face(index, face, info, transform, tag)

    def placed(self, points, tag):
        """Source positions -> the scene, with the 3D skybox blown up to where the player sees it."""
        if self.sky and (tag == 'skybox3d' or (not tag and self.sky.contains(points.mean(0)))):
            return self.sky.expand(points), 'skybox3d'
        return points, tag

    def add_face(self, index, face, info, transform, tag):
        bsp = self.bsp
        points = bsp.face_vertices(face).astype(np.float64)
        normal = bsp.face_normal(face)
        material = self.materials.world(bsp.material_names[info['texdata']])
        if material is None:
            return
        normals = self.face_normals(index, len(points), normal)
        st = self.lightmap_st(face, info, points)
        world_normals = transform.normals(normals)
        smooth = not np.allclose(world_normals, world_normals[0], atol=1e-3)

        def normals_at(s, t):
            if not smooth:
                return np.broadcast_to(world_normals[0], (len(s), 3))
            # Normals over the face as the best affine fit of its corners'.
            basis = np.column_stack([st - 0.5, np.ones(len(st))])
            fit = np.linalg.lstsq(basis, world_normals, rcond=None)[0]
            out = np.column_stack([s, t, np.ones(len(s))]) @ fit
            return out / np.maximum(np.linalg.norm(out, axis=1, keepdims=True), 1e-6)

        chart = self.chart(index, normals_at) if material.lit else None
        triangles = vbsp.triangulate_face(bsp, face, len(points))
        placed, tag = self.placed(transform.points(points), tag)
        scene = to_scene(placed)
        triangles = facing_out(scene, triangles, axes(world_normals).mean(0))
        self.group(material, scene.mean(0), tag).add(scene, axes(world_normals), self.texture_uv(info, points, material),
                                                     (chart, st), triangles, material.paint_row(None, len(points)))
        self.stats['faces'] += 1
        if transform.identity and tag != 'skybox3d':
            self.drawn.append(index)
            self.windings[index] = (points, normal)

    def add_displacement(self, index, face, info, transform, tag):
        bsp = self.bsp
        built = vbsp.displacement(bsp, face, info)
        if built is None:
            return
        points, flat, alpha, side = built
        triangles = vbsp.displacement_triangles(side)
        normal = bsp.face_normal(face)
        normals = self.disp_normals(index)
        blends = self.multiblend(face, side)
        material = self.materials.world(bsp.material_names[info['texdata']], blends)
        if material is None:
            return
        world_normals = transform.normals(normals)
        size = face['lm_size'].astype(np.float64)
        rows, columns = np.divmod(np.arange(side * side), side)
        st = np.stack([columns / (side - 1) * size[0] + 0.5, rows / (side - 1) * size[1] + 0.5], 1)
        grid = world_normals.reshape(side, side, 3)

        def normals_at(s, t):
            x = np.clip(s / max(size[0], 1) * (side - 1), 0, side - 1)
            y = np.clip(t / max(size[1], 1) * (side - 1), 0, side - 1)
            x0, y0 = np.minimum(x.astype(int), side - 2), np.minimum(y.astype(int), side - 2)
            fx, fy = (x - x0)[:, None], (y - y0)[:, None]
            out = (grid[y0, x0] * (1 - fx) + grid[y0, x0 + 1] * fx) * (1 - fy) + \
                (grid[y0 + 1, x0] * (1 - fx) + grid[y0 + 1, x0 + 1] * fx) * fy
            return out / np.maximum(np.linalg.norm(out, axis=1, keepdims=True), 1e-6)

        chart = self.chart(index, normals_at) if material.lit else None
        placed, tag = self.placed(transform.points(points), tag)
        scene = to_scene(placed)
        triangles = facing_out(scene, triangles, axes(transform.normals(normal[None]))[0])
        self.group(material, scene.mean(0), tag).add(scene, axes(world_normals), self.texture_uv(info, flat, material),
                                                     (chart, st), triangles, material.paint_row(blends if blends is not None else alpha,
                                                                                               len(points)))
        self.stats['displacements'] += 1
        if transform.identity and tag != 'skybox3d':
            self.disps[index] = (points, triangles, normals, st)

    def disp_normals(self, index):
        """Vertex normals of a displacement, smoothed over the edges it shares with its neighbours."""
        if 'disp normals' not in self.bsp.cache:
            faces = [i for i in np.nonzero(self.bsp.faces['disp'] >= 0)[0]]
            sums, rows = {}, {}
            for i in faces:
                face = self.bsp.faces[i]
                built = vbsp.displacement(self.bsp, face, None)
                if built is None:
                    continue
                points, _, _, side = built
                triangles = vbsp.displacement_triangles(side)
                a, b, c = (points[triangles[:, k]] for k in range(3))
                cross = np.cross(b - a, c - a)
                plane = self.bsp.face_normal(face)
                if cross.sum(0) @ plane < 0:
                    cross = -cross
                normals = np.zeros_like(points)
                for k in range(3):
                    np.add.at(normals, triangles[:, k], cross)
                normals /= np.maximum(np.linalg.norm(normals, axis=1, keepdims=True), 1e-9)
                border = [r * side + s for r in range(side) for s in range(side) if r in (0, side - 1) or s in (0, side - 1)]
                keys = [tuple(v) for v in np.round(points[border] * 4).astype(np.int64).tolist()]
                rows[int(i)] = (normals, border, keys)
                for key, n in zip(keys, normals[border]):
                    sums.setdefault(key, []).append(n)
            out = {}
            for i, (normals, border, keys) in rows.items():
                for at, key in zip(border, keys):
                    # Only faces of the same slope blend: a cliff's edge stays an edge.
                    near = [n for n in sums[key] if n @ normals[at] > 0.5]
                    total = np.sum(near, 0)
                    normals[at] = total / np.linalg.norm(total)
                out[i] = normals
            self.bsp.cache['disp normals'] = out
        return self.bsp.cache['disp normals'][int(index)]

    def multiblend(self, face, side):
        """The four layer weights per vertex of a displacement painted for a 4-way blend, or None."""
        if 'multiblend' not in self.bsp.cache:
            # Only displacements with the flag have rows (blend, alpha blend, four tints), one after the other.
            info = self.bsp.disp_info
            flagged = info['tess'] >> 30 == 3
            counts = np.where(flagged, ((1 << info['power']) + 1) ** 2, 0)
            self.bsp.cache['multiblend'] = flagged, np.concatenate([[0], np.cumsum(counts)]), self.bsp.lump(LUMP_DISP_MULTIBLEND)
        flagged, first, data = self.bsp.cache['multiblend']
        number = face['disp']
        if not flagged[number] or first[-1] * 80 != len(data):
            return None
        return np.frombuffer(data, '<f4', side * side * 20, int(first[number]) * 80).reshape(-1, 20)[:, :4]

    # ---- overlays and decals ----

    def add_overlays(self):
        for row in self.bsp.overlays:
            if row['texinfo'] < 0:
                continue
            info = self.bsp.texinfo[row['texinfo']]
            material = self.materials.overlay(self.bsp.material_names[info['texdata']])
            if material is None:
                continue
            normal = row['normal'].astype(np.float64)
            basis_u = row['uv'][:3, 2].astype(np.float64)
            if np.linalg.norm(basis_u) < 1e-6:
                continue
            basis_v = np.cross(normal, basis_u)
            if row['uv'][3, 2] == 1:
                basis_v = -basis_v
            quad = row['uv'][:, :2].astype(np.float64)
            u, v = row['u'].astype(np.float64), row['v'].astype(np.float64)
            corners = np.array([[u[0], v[0]], [u[0], v[1]], [u[1], v[1]], [u[1], v[0]]])
            count, order = int(row['faces_order']) & 0x3fff, int(row['faces_order']) >> 14
            origin = row['origin'].astype(np.float64)
            for index in row['faces'][:count]:
                self.project(int(index), origin, basis_u, basis_v, quad, corners, material, OVERLAY_LIFT * (1 + order), 'overlay')
            self.stats['overlays'] += 1

    def add_decal(self, origin, name):
        """An infodecal: it lies on every surface within four units, sized by its texture."""
        material = self.materials.overlay(name)
        if material is None:
            return False
        size = np.array(material.size, np.float64) * material.decal_scale / 2
        radius = float(np.linalg.norm(size))
        hit = False
        for index in self.near(origin, radius):
            normal = self.windings[index][1]
            s, t = decal_axes(normal)
            quad = np.array([[-1, -1], [-1, 1], [1, 1], [1, -1]]) * size
            corners = np.array([[0, 0], [0, 1], [1, 1], [1, 0]], np.float64)
            hit |= self.project(index, origin, s, t, quad, corners, material, OVERLAY_LIFT * 0.8, 'decal')
        self.stats['decals'] += hit
        return hit

    def near(self, point, radius):
        """The drawn world faces a decal at `point` can lie on."""
        if 'decal faces' not in self.bsp.cache:
            rows = list(self.windings)
            self.bsp.cache['decal faces'] = (
                np.array(rows), np.array([self.windings[i][1] for i in rows]), np.array([self.windings[i][1] @ self.windings[i][0][0] for i in rows]),
                np.array([self.windings[i][0].min(0) for i in rows]), np.array([self.windings[i][0].max(0) for i in rows]))
        rows, normals, dists, low, high = self.bsp.cache['decal faces']
        close = (np.abs(normals @ point - dists) < 4) & (low <= point + radius).all(1) & (high >= point - radius).all(1)
        return rows[close].tolist()

    def project(self, index, origin, basis_u, basis_v, quad, corners, material, lift, tag):
        """Lays a textured quad (its 2D corners on the overlay's plane) onto a face, clipped to it."""
        if index in self.windings:
            points, normal = self.windings[index]
            face = self.bsp.faces[index]
            info = self.bsp.texinfo[face['texinfo']]
            pieces = [(points, np.broadcast_to(normal, points.shape), self.lightmap_st(face, info, points))]
        elif index in self.disps:
            points, triangles, normals, st = self.disps[index]
            flat = np.stack([(points - origin) @ basis_u, (points - origin) @ basis_v], 1)
            low, high = quad.min(0), quad.max(0)
            tri = flat[triangles]
            near = (tri.max(1) >= low).all(1) & (tri.min(1) <= high).all(1)
            pieces = [(points[row], normals[row], st[row]) for row in triangles[near]]
        else:
            return False
        chart = self.charts.get(index)
        hit = False
        for points, normals, st in pieces:
            at = np.stack([(points - origin) @ basis_u, (points - origin) @ basis_v], 1)
            for half in ((0, 1, 2), (0, 2, 3)):
                clipped = clip_to_triangle(np.column_stack([at, points, normals, st]), quad[list(half)])
                if clipped is None:
                    continue
                uv = affine(clipped[:, :2], quad[list(half)], corners[list(half)])
                if material.transform is not None:
                    (a, b, c), (d, e, f) = material.transform
                    uv = np.stack([uv[:, 0] * a + uv[:, 1] * b + c, uv[:, 0] * d + uv[:, 1] * e + f], 1)
                lifted = clipped[:, 2:5] + clipped[:, 5:8] * lift
                scene = to_scene(lifted)
                fan = np.arange(1, len(scene) - 1)
                triangles = facing_out(scene, np.stack([np.zeros_like(fan), fan, fan + 1], 1), axes(clipped[:, 5:8]).mean(0))
                self.group(material, scene.mean(0), 'mesh_overlay').add(scene, axes(clipped[:, 5:8]), uv, (chart, clipped[:, 8:10]), triangles)
                hit = True
        return hit

    # ---- output ----

    def emit(self, glb):
        """Writes the groups as meshes; call after the atlas is packed."""
        triangles = 0
        for (material, cell, tag), group in sorted(self.groups.items(), key=lambda item: (item[0][0].index, item[0][1], item[0][2])):
            positions = np.concatenate(group.positions)
            lit = material.lit and any(chart is not None for chart, _ in group.lightmap)
            lightmap = None
            if lit:
                # A face without light (a lamp's glass) among lit ones reads a black chart.
                lightmap = np.concatenate([self.atlas.uv(chart if chart is not None else self.black(), *(
                    (st[:, 0], st[:, 1]) if chart is not None else (np.full(len(st), 0.5),) * 2)) for chart, st in group.lightmap])
            custom = None
            if group.paint:
                paint = np.zeros((len(positions), 4), np.float32)
                paint[:, 0] = np.concatenate(group.paint)
                custom = {'_TEXCOORD_4': (paint, False)}
            indices = np.concatenate(group.indices)
            triangles += len(indices)
            primitive = glb.primitive(positions, indices, np.concatenate(group.normals), np.concatenate(group.uvs), material.index,
                                      lightmap, custom)
            name = f'{tag or "world"}_{material.label}_{cell[0]}_{cell[1]}'
            glb.node(name, mesh=glb.mesh(name, [primitive]))
        self.stats['triangles'] = triangles
        self.stats['meshes'] = len(self.groups)

    def black(self):
        """A chart without any light, made with the first face so it exists before packing."""
        return self.black_chart

    def reserve_black(self):
        self.black_chart = self.atlas.add(np.zeros((2, 2, 3), np.float32), np.zeros((2, 2), np.float32), 0.0)


def facing_out(points, triangles, normal):
    """The triangles wound counter-clockwise as seen from where `normal` points."""
    a, b, c = (points[triangles[:, k]] for k in range(3))
    if np.cross(b - a, c - a).sum(0) @ normal < 0:
        return triangles[:, ::-1]
    return triangles


def affine(points, source, target):
    """Maps 2D points by the affine map that takes the triangle `source` to `target`."""
    matrix = np.column_stack([source, np.ones(3)])
    try:
        return np.column_stack([points, np.ones(len(points))]) @ np.linalg.solve(matrix, target)
    except np.linalg.LinAlgError:
        return np.zeros((len(points), 2))


def clip_to_triangle(rows, triangle):
    """Clips a polygon (rows whose first two columns are 2D positions, the rest is interpolated) to a triangle."""
    (ax, ay), (bx, by) = triangle[1] - triangle[0], triangle[2] - triangle[0]
    area = ax * by - ay * bx
    if abs(area) < 1e-6:
        return None
    sign = 1 if area > 0 else -1
    for i in range(3):
        a, b = triangle[i], triangle[(i + 1) % 3]
        side = sign * ((b[0] - a[0]) * (rows[:, 1] - a[1]) - (b[1] - a[1]) * (rows[:, 0] - a[0]))
        keep = side >= -1e-7
        if keep.all():
            continue
        if not keep.any():
            return None
        out = []
        for k in range(len(rows)):
            n = (k + 1) % len(rows)
            if keep[k]:
                out.append(rows[k])
            if keep[k] != keep[n]:
                f = side[k] / (side[k] - side[n])
                out.append(rows[k] + (rows[n] - rows[k]) * f)
        if len(out) < 3:
            return None
        rows = np.array(out)
    return rows


class Skybox:
    """The 3D skybox: the room around sky_camera, drawn `scale` times as big around the player."""

    def __init__(self, bsp, camera):
        self.origin = vbsp.vector(camera, 'origin')
        self.scale = float(vbsp.first(camera.get('scale', '16')) or 16)
        leaf = bsp.leafs[bsp.leaf_at(self.origin)]
        area = leaf['area_flags'] & 0x1ff
        rows = bsp.leafs[((bsp.leafs['area_flags'] & 0x1ff) == area) & ((bsp.leafs['contents'] & 1) == 0)]
        self.low = rows['min'].min(0).astype(np.float64) - 1
        self.high = rows['max'].max(0).astype(np.float64) + 1
        self.area = int(area)

    def contains(self, point):
        return bool((point >= self.low).all() and (point <= self.high).all())

    def expand(self, points):
        return (points - self.origin) * self.scale
