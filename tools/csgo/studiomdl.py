"""Reads Source studio models (MDL 44-49, VVD 4, VTX 7, PHY): LOD 0 geometry in model space (posed as the game's
first sequence starts), skins, and collision hulls.

Layouts follow the public Source SDK 2013. CS:GO's VTX strip groups and strips carry two
extra integers (topology indices), which are recognised by where the data they point at has to lie.
"""
import struct

import numpy as np

VVD_VERTEX = np.dtype([('weight', '<f4', 3), ('bone', 'u1', 3), ('bones', 'u1'), ('position', '<f4', 3), ('normal', '<f4', 3),
                       ('uv', '<f4', 2)])
VTX_VERTEX = np.dtype([('weight', 'u1', 3), ('bones', 'u1'), ('id', '<u2'), ('bone', 'i1', 3)])
FLAG_STATIC_PROP = 0x10
METRES = 0.0254


def angle_matrix(angles):
    """Rotation columns forward, left, up from (pitch, yaw, roll) degrees."""
    pitch, yaw, roll = np.radians(np.asarray(angles, np.float64))
    sp, cp, sy, cy, sr, cr = np.sin(pitch), np.cos(pitch), np.sin(yaw), np.cos(yaw), np.sin(roll), np.cos(roll)
    return np.array([
        [cp * cy, sr * sp * cy - cr * sy, cr * sp * cy + sr * sy],
        [cp * sy, sr * sp * sy + cr * cy, cr * sp * sy - sr * cy],
        [-sp, sr * cp, cr * cp],
    ])


def turn_matrix(x, y, z, w):
    """The rotation of a quaternion."""
    return np.array([[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
                     [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
                     [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]])


def text_at(data, at):
    return bytes(data[at:data.index(b'\0', at)]).decode('utf-8', 'replace')


class Mesh:
    """One material's triangles of a model: positions, normals, UVs, indices and each vertex's place in the VHV file."""

    def __init__(self, material, positions, normals, uvs, indices, light_index):
        self.material, self.positions, self.normals, self.uvs = material, positions, normals, uvs
        self.indices, self.light_index = indices, light_index


class Model:
    def __init__(self, mdl, vvd=None, vtx=None, phy=None):
        if mdl[:4] != b'IDST':
            raise ValueError('not an MDL')
        self.mdl = mdl
        self.version, self.checksum = struct.unpack_from('<ii', mdl, 4)
        self.hull_min, self.hull_max = np.array(struct.unpack_from('<3f', mdl, 104)), np.array(struct.unpack_from('<3f', mdl, 116))
        self.flags, bones, bone_at = struct.unpack_from('<iii', mdl, 152)
        self.static = bool(self.flags & FLAG_STATIC_PROP)
        self.illumination = np.array(struct.unpack_from('<3f', mdl, 92))
        count, texture_at, folders, folder_at, refs, families, skin_at, parts, part_at = struct.unpack_from('<9i', mdl, 204)
        self.materials = [text_at(mdl, texture_at + i * 64 + struct.unpack_from('<i', mdl, texture_at + i * 64)[0])
                          .replace('\\', '/').lower() for i in range(count)]
        self.folders = [text_at(mdl, struct.unpack_from('<i', mdl, folder_at + i * 4)[0]).replace('\\', '/').lower()
                        for i in range(folders)]
        self.skins = np.frombuffer(mdl, '<i2', refs * families, skin_at).reshape(families, refs) if refs and families else None
        # poseToBone of each bone, which takes a hull from its bone's space to the model's.
        self.pose_to_bone = [np.array(struct.unpack_from('<12f', mdl, bone_at + i * 216 + 96)).reshape(3, 4) for i in range(bones)]
        self.bones, self.bone_at = bones, bone_at
        self.parts, self.part_at = parts, part_at
        self._pose = None
        self.vvd, self.vtx, self.phy = vvd, vtx, phy

    def skin_material(self, skin, index):
        if self.skins is None or index >= self.skins.shape[1]:
            return index
        return int(self.skins[skin if 0 <= skin < len(self.skins) else 0, index])

    def material_paths(self, index):
        """The materials a texture slot may mean, in search order (one per $cdmaterials folder)."""
        name = self.materials[index]
        return [f'{folder.strip("/")}/{name}'.lstrip('/') if folder.strip('/') else name for folder in self.folders] or [name]

    def pose(self):
        """
        What takes each bone's vertices from the reference pose of the file to where the game shows them: the first frame of the
        first sequence (3x4 a bone). The files of props with bones are a quarter turn from it: undone, Mirage's vent covers stand
        across their holes and Vertigo's traffic cones lie on their sides.
        """
        if self._pose is None:
            world = []
            for bone, (position, turn) in enumerate(self._first_frame()):
                parent, = struct.unpack_from('<i', self.mdl, self.bone_at + bone * 216 + 4)
                own = np.vstack([np.hstack([turn, position[:, None]]), [0, 0, 0, 1]])
                world.append(world[parent] @ own if 0 <= parent < bone else own)
            self._pose = np.array([(own @ np.vstack([to_bone, [0, 0, 0, 1]]))[:3] for own, to_bone in zip(world, self.pose_to_bone)])
        return self._pose

    def _first_frame(self):
        """(position, rotation) of every bone within its parent in frame 0 of sequence 0; a bone it leaves out keeps its rest."""
        mdl = self.mdl
        rest = [(np.array(struct.unpack_from('<3f', mdl, at + 32)), struct.unpack_from('<4f', mdl, at + 44), struct.unpack_from('<3f', mdl, at + 60),
                 struct.unpack_from('<3f', mdl, at + 72), struct.unpack_from('<3f', mdl, at + 84))
                for at in range(self.bone_at, self.bone_at + self.bones * 216, 216)]
        out = [(position, turn_matrix(*quat)) for position, quat, _, _, _ in rest]
        animations, animation_at, sequences, sequence_at = struct.unpack_from('<4i', mdl, 180)
        if not animations or not sequences:
            return out
        first, = struct.unpack_from('<h', mdl, sequence_at + struct.unpack_from('<i', mdl, sequence_at + 60)[0])
        desc = animation_at + (first if 0 <= first < animations else 0) * 100
        flags, = struct.unpack_from('<i', mdl, desc + 12)
        block, at = struct.unpack_from('<ii', mdl, desc + 52)
        section_at, section_frames = struct.unpack_from('<ii', mdl, desc + 80)
        if section_frames:
            block, at = struct.unpack_from('<ii', mdl, desc + section_at)
        if block or not at or flags & 0x40:      # in an .ani file, or packed by frame: no prop of the maps has either
            return out
        at += desc
        while True:
            bone, kind, after = struct.unpack_from('<BBh', mdl, at)
            if bone >= self.bones:
                break
            position, _, euler, position_scale, euler_scale = rest[bone]
            turn, data = out[bone][1], at + 4
            delta = bool(kind & 0x10)

            def first_values(offsets_at, scales):
                """Frame 0 of three run-length packed channels."""
                values = []
                for axis, offset in enumerate(struct.unpack_from('<3h', mdl, offsets_at)):
                    values.append(struct.unpack_from('<h', mdl, offsets_at + offset + 2)[0] * scales[axis] if offset else 0.0)
                return np.array(values)
            if kind & 0x02:
                x, y, z = struct.unpack_from('<3H', mdl, data)
                x, y, w_sign, z = (x - 32768) / 32768, (y - 32768) / 32768, z >> 15, ((z & 0x7fff) - 16384) / 16384
                turn = turn_matrix(x, y, z, max(0, 1 - x * x - y * y - z * z) ** 0.5 * (-1 if w_sign else 1))
                data += 6
            if kind & 0x20:
                packed, = struct.unpack_from('<Q', mdl, data)
                x, y, z = (((packed >> shift & 0x1fffff) - 1048576) / 1048576.5 for shift in (0, 21, 42))
                turn = turn_matrix(x, y, z, max(0, 1 - x * x - y * y - z * z) ** 0.5 * (-1 if packed >> 63 else 1))
                data += 8
            if kind & 0x08:
                roll, pitch, yaw = first_values(data, euler_scale) + (0 if delta else euler)
                turn = angle_matrix(np.degrees([pitch, yaw, roll]))
                data += 6
            if kind & 0x01:
                position = np.frombuffer(mdl, '<f2', 3, data).astype(np.float64)
            elif kind & 0x04:
                position = first_values(data, position_scale) + (0 if delta else position)
            if not delta:
                out[bone] = (position, turn)
            if not after:
                break
            at += after
        return out

    def _posed(self, vertices):
        """(positions, normals) of vertices as the game shows them."""
        positions, normals = vertices['position'].astype(np.float64), vertices['normal'].astype(np.float64)
        if self.static:
            return vertices['position'], vertices['normal']
        pose = self.pose()
        weights = np.where(np.arange(3) < np.maximum(vertices['bones'], 1)[:, None], vertices['weight'], 0).astype(np.float64)
        weights /= np.maximum(weights.sum(1, keepdims=True), 1e-9)
        matrices = np.einsum('vk,vkij->vij', weights, pose[np.minimum(vertices['bone'], self.bones - 1)])
        placed = np.einsum('vij,vj->vi', matrices[:, :, :3], positions) + matrices[:, :, 3]
        turned = np.einsum('vij,vj->vi', matrices[:, :, :3], normals)
        turned /= np.maximum(np.linalg.norm(turned, axis=1, keepdims=True), 1e-9)
        return placed.astype(np.float32), turned.astype(np.float32)

    def _vertices(self):
        data = self.vvd
        if data[:4] != b'IDSV':
            raise ValueError('not a VVD')
        lods, = struct.unpack_from('<i', data, 12)
        total, = struct.unpack_from('<i', data, 16)
        fixups, fixup_at, vertex_at, _ = struct.unpack_from('<4i', data, 48)
        if not fixups:
            return np.frombuffer(data, VVD_VERTEX, total, vertex_at)
        raw = np.frombuffer(data, VVD_VERTEX, (len(data) - vertex_at) // 48, vertex_at)
        rows = np.frombuffer(data, '<i4', fixups * 3, fixup_at).reshape(-1, 3)
        return np.concatenate([raw[first:first + count] for _, first, count in rows])

    def second_uvs(self):
        """The second texture coordinates by vertex (a mesh's are second_uvs()[mesh.rows]), or None. They follow the tangents."""
        data = self.vvd
        total, = struct.unpack_from('<i', data, 16)
        fixups, _, _, tangent_at = struct.unpack_from('<4i', data, 48)
        at = tangent_at + total * 16
        if fixups or len(data) < at + 8:
            return None
        count, size = struct.unpack_from('<2i', data, at)
        for kind, offset, width in struct.iter_unpack('<3i', data[at + 8:at + 8 + count * 12]):
            if kind == 1 and width == 8 and at + offset + total * 8 <= len(data):
                return np.frombuffer(data, '<f4', total * 2, at + offset).reshape(-1, 2)
        return None

    def meshes(self, lod=0, bodygroup=0):
        """The triangles of one LOD, grouped by mesh, with `bodygroup` picked in every body part."""
        vertices = self._vertices()
        vtx, mdl = self.vtx, self.mdl
        version, = struct.unpack_from('<i', vtx, 0)
        vtx_parts, vtx_part_at = struct.unpack_from('<ii', vtx, 28)
        out = []
        # A VHV file lists its vertices per mesh in body part, model and LOD order, as the strip groups hold them.
        light_mesh = 0
        for part in range(min(self.parts, vtx_parts)):
            at = self.part_at + part * 16
            _, models, _, model_at = struct.unpack_from('<4i', mdl, at)
            v_part = vtx_part_at + part * 8
            v_models, v_model_at = struct.unpack_from('<ii', vtx, v_part)
            for index in range(min(models, v_models)):
                m_at = at + model_at + index * 148
                mesh_count, mesh_at, vertex_count, vertex_bytes = struct.unpack_from('<4i', mdl, m_at + 72)
                v_model = v_part + v_model_at + index * 8
                lods, lod_at = struct.unpack_from('<ii', vtx, v_model)
                for level in range(lods):
                    v_lod = v_model + lod_at + level * 12
                    v_meshes, v_mesh_at = struct.unpack_from('<ii', vtx, v_lod)
                    for m in range(v_meshes):
                        v_mesh = v_lod + v_mesh_at + m * 9
                        groups, group_at = struct.unpack_from('<ii', vtx, v_mesh)
                        if level == lod and index == (bodygroup if bodygroup < models else 0) and m < mesh_count and groups:
                            mesh = self._mesh(vertices, m_at + mesh_at + m * 116, vertex_bytes // 48, v_mesh + group_at, groups)
                            if mesh is not None:
                                mesh.light_mesh = light_mesh
                                out.append(mesh)
                        if groups:
                            light_mesh += 1
        return out

    def _mesh(self, vertices, mesh_at, first, group_at, groups):
        material, _, _, offset = struct.unpack_from('<4i', self.mdl, mesh_at)
        vtx = self.vtx
        size = self._group_size(group_at, groups)
        ids, faces, base = [], [], 0
        for g in range(groups):
            at = group_at + g * size
            count, vertex_at, index_count, index_at, strips, strip_at = struct.unpack_from('<6i', vtx, at)
            if not count:
                continue
            ids.append(np.frombuffer(vtx, VTX_VERTEX, count, at + vertex_at)['id'].astype(np.int64))
            indices = np.frombuffer(vtx, '<u2', index_count, at + index_at)
            strip_size = 35 if size == 33 else 27
            for s in range(strips):
                n, start, _, _, _, flags = struct.unpack_from('<iiiihB', vtx, at + strip_at + s * strip_size)
                values = indices[start:start + n].astype(np.int64)
                if flags & 2:
                    tri = np.stack([values[:-2], values[1:-1], values[2:]], 1)
                    tri[1::2] = tri[1::2][:, [1, 0, 2]]
                elif flags & 1 or not flags:
                    tri = values[:n // 3 * 3].reshape(-1, 3)
                else:
                    continue
                faces.append(tri + base)
            base += count
        if not faces:
            return None
        order = np.concatenate(ids)
        rows = order + offset + first
        if rows.max() >= len(vertices):
            return None
        picked = vertices[rows]
        faces = np.concatenate(faces)
        # Source winds front faces clockwise; glTF wants counter-clockwise.
        positions, normals = self._posed(picked)
        mesh = Mesh(material, positions, normals, picked['uv'], faces[:, ::-1], np.arange(len(order)))
        mesh.rows = rows
        return mesh

    def _group_size(self, at, groups):
        """33 bytes a strip group in CS:GO files (topology indices), 25 in older ones: the vertices follow the headers."""
        for size in (33, 25):
            good = True
            for g in range(groups):
                if at + (g + 1) * size > len(self.vtx):
                    good = False
                    break
                count, vertex_at, index_count, index_at, strips, strip_at = struct.unpack_from('<6i', self.vtx, at + g * size)
                flags = self.vtx[at + g * size + 24]
                strip_size = 35 if size == 33 else 27
                base = at + g * size
                if not (0 <= count <= 65535 and 0 <= index_count <= 10_000_000 and 0 <= strips <= 65535 and flags < 0x40 and
                        vertex_at >= 0 and base + vertex_at + count * 9 <= len(self.vtx) and
                        index_at >= 0 and base + index_at + index_count * 2 <= len(self.vtx) and
                        strip_at >= size and base + strip_at + strips * strip_size <= len(self.vtx)):
                    good = False
                    break
                for s in range(strips):
                    n, start, _, _, _, _ = struct.unpack_from('<iiiihB', self.vtx, base + strip_at + s * strip_size)
                    if n < 0 or start < 0 or start + n > index_count:
                        good = False
                        break
                if not good:
                    break
            if good:
                return size
        raise ValueError('unreadable VTX strip groups')

    def hulls(self):
        """The collision model as convex pieces: [(points, triangles)] in model space, Source units."""
        data = self.phy
        if not data:
            return []
        header, _, solids, _ = struct.unpack_from('<4i', data, 0)
        at = header
        out = []
        for solid in range(solids):
            size, = struct.unpack_from('<i', data, at)
            start = at + 4
            body = start + 28 if data[start:start + 4] == b'VPHY' else start
            pieces = compact_surface(data, body, start + size)
            if not self.static and solids > 1 and solid < self.bones:
                # Each hull of a jointed model sits in its bone's space. A single one lies as the model is shown.
                to_model = self.pose()[solid] @ np.vstack([np.hstack([np.linalg.inv(self.pose_to_bone[solid][:, :3]), np.zeros((3, 1))]), [0, 0, 0, 1]])
                shift = self.pose_to_bone[solid][:, 3]
                pieces = [((points - shift) @ to_model[:, :3].T + to_model[:, 3], faces) for points, faces in pieces]
            out += pieces
            at = start + size
        return out


def compact_surface(data, at, end):
    """The convex ledges of an IVP compact surface."""
    root, = struct.unpack_from('<i', data, at + 32)
    out, stack, seen = [], [at + root], set()
    while stack:
        node = stack.pop()
        if node in seen or node < at or node + 28 > end or len(seen) > 100_000:
            continue
        seen.add(node)
        right, ledge = struct.unpack_from('<ii', data, node)
        if right:
            stack += [node + 28, node + right]
        if ledge and not right:
            out.append(compact_ledge(data, node + ledge))
    return [piece for piece in out if piece is not None]


def compact_ledge(data, at):
    point_at, _, _, count = struct.unpack_from('<iiIh', data, at)
    if count <= 0:
        return None
    raw = np.frombuffer(data, '<u4', count * 4, at + 16).reshape(count, 4)
    faces = (raw[:, 1:] & 0xffff).astype(np.int64)
    used, compact = np.unique(faces, return_inverse=True)
    points = np.frombuffer(data, '<f4', (int(used.max()) + 1) * 4, at + point_at).reshape(-1, 4)[used, :3].astype(np.float64)
    # Havok/IVP metres with y down to Source inches: (x, z, -y).
    return points[:, [0, 2, 1]] * (1, 1, -1) / METRES, compact.reshape(-1, 3)


def parse_vhv(data):
    """The baked vertex colours of a static prop: { (LOD, mesh number): (vertices, 1 or 3, RGBA) uint8 } in strip-group order."""
    version, checksum, flags, size, total, meshes = struct.unpack_from('<iIIIIi', data, 0)
    out = {}
    for mesh in range(meshes):
        lod, count, offset = struct.unpack_from('<III', data, 40 + mesh * 28)
        if size < 4 or offset + count * size > len(data):
            continue
        # Stored as Direct3D's vertex colours are: blue first.
        out[(lod, mesh)] = np.frombuffer(data, np.uint8, count * size, offset).reshape(count, size)[:, :size // 4 * 4].reshape(count, -1, 4)[..., [2, 1, 0, 3]]
    return checksum, out


def load_model(files, name):
    """The model `name` (…/thing.mdl) with whatever companions exist, or None when it has no MDL."""
    stem = name[:-4]
    mdl = files.read(name)
    if mdl is None:
        return None
    vtx = files.read(f'{stem}.dx90.vtx')
    if vtx is None:
        vtx = files.read(f'{stem}.vtx')
    return Model(mdl, files.read(f'{stem}.vvd'), vtx, files.read(f'{stem}.phy'))
