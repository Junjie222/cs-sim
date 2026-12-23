"""Builds a first-person viewmodel for an armory slot from an existing CS2 POV rig.

The installed POV rigs (AK-47, P250, AWP, USP-S, ...) are the CS2 arms rig with one weapon merged
under its `wpn` socket and Valve's viewmodel clips baked on top. This swaps the weapon: it hides the
old gun, merges the packed held model in its place under the same socket, and retargets the clips,
so the hands draw, fire and reload exactly as they do for the weapon the rig was built around.

Clips drive the `wpn` socket and the `Weapon_*` bones (weapon, weapon_offset, bolt/clip/trigger on
the rifle rig; weapon, weapon_offset, slide/hammer/magazine/trigger on the pistol rig). Every gun
keeps the CS2 part names it ships with, so a slot may omit a template bone or name the same part
differently (`magazine` vs `clip`, `chargehandle` vs `bolt`, `pump` vs `bolt`, and the Dual
Berettas' `_l`/`_r` pairs). `SLOT_ALIASES` maps those template targets onto the merged gun's bones;
a template target can map to several merged bones (the track is cloned and rebased per bone). A
template target with no counterpart is dropped and reported on stderr rather than left on a hidden
template node.

What the swap fixes in the assembled GLB:

  * The hidden template weapon subtree (including its old `Muzzle`) is renamed `Template_*`, so the
    app's `getObjectByName('Muzzle')` / `getObjectByName('Weapon_HeldModel')` resolve the merged
    weapon's nodes and only the merged muzzle is called `Muzzle`.
  * The merged `Muzzle` is parented to the merged `Weapon_weapon` bone with its transform expressed
    in that bone's inverse-bind frame (computed with 4x4 matrices, not a hand-rolled quaternion),
    so with the identity root track it sits exactly on the authored barrel tip.
  * Retargeted moving-part tracks are rebased from the template bone's bind pose to the merged
    bone's bind pose: translations add `new_bind - old_bind`; rotations compose
    `new_bind * inverse(old_bind) * track_rotation` and are normalised. The model-frame root tracks
    (`Weapon_weapon`, `Weapon_weapon_offset`) keep their identity samples and are only re-addressed.

Usage:
  py -3 tools/cs2/assemble-weapon-pov.py --slot 51 \
      --held build/counter-strike-export/weapon-stage/slot-51-pov-source.glb \
      --template "<Documents>/cs-sim/maps/de_mirage/source-armory/slot-0-pov.glb" \
      --out build/counter-strike-export/weapon-stage/slot-51-pov.glb
"""

import argparse
import copy
import hashlib
import json
import math
import struct
import sys
from pathlib import Path

GLB_LIMIT = 64 * 1024 ** 2

# Template bones whose clips are model-frame identity tracks. They address the merged root bone
# directly: the gun's inverse bind matrix carries its own placement, so these must not be rebased.
ROOT_IDENTITY_BONES = {"Weapon_weapon", "Weapon_weapon_offset"}
ROOT_BONES = ROOT_IDENTITY_BONES  # compatibility alias used by sibling tools
TEMPLATE_MUZZLE_NAMES = {"Muzzle", "MuzzlePoint", "MuzzlePoint_Silencer"}

# Per-slot moving-part aliases: template bone name -> merged gun bone name(s). An empty list marks a
# template target with no counterpart on that gun (dropped with a warning). Any template target not
# named here must exist under the same name on the merged gun.
# Keys are prefixed with `Weapon_` after the merge. Slot ids are the stable armory slots 46-73.
SLOT_ALIASES = {
    46: {
        "Weapon_hammer": [],  # Five-SeveN skeleton has no hammer bone
    },
    47: {
        "Weapon_magazine": ["Weapon_clip"],  # Tec-9 calls its magazine `clip`
        "Weapon_hammer": [],  # Tec-9 skeleton has no hammer bone
    },
    49: {
        "Weapon_magazine": ["Weapon_clip"],  # P2000 calls its magazine `clip`
    },
    50: {
        # R8 Revolver has no slide or magazine. `release` (latch) stands in for the slide's small
        # fire motion and `crane` carries the whole cylinder/ejector/round assembly on reload.
        "Weapon_slide": ["Weapon_release"],
        "Weapon_magazine": ["Weapon_crane"],
    },
    53: {
        "Weapon_clip": ["Weapon_magazine"],  # Galil AR calls its magazine `magazine`
    },
    54: {
        "Weapon_clip": ["Weapon_magazine"],  # FAMAS calls its magazine `magazine`
    },
    55: {
        "Weapon_bolt": ["Weapon_chamber"],  # SG 553 cycles its bolt via `chamber`
    },
    60: {
        "Weapon_bolt": ["Weapon_chargehandle"],  # MP9 has a charging handle, no bolt bone
    },
    63: {
        "Weapon_clip": ["Weapon_mag"],  # MP5-SD calls its magazine `mag`
    },
    64: {
        "Weapon_cliprelease": ["Weapon_release"],  # UMP-45 release latch (constant bind track)
    },
    65: {
        "Weapon_bolt": ["Weapon_chargehandle"],  # P90 has a charging handle, no bolt bone
        "Weapon_cliprelease": ["Weapon_release"],  # P90 release latch (constant bind track)
    },
    67: {
        "Weapon_bolt": ["Weapon_pump"],  # Nova pump action stands in for the bolt track
        "Weapon_clip": ["Weapon_shell"],  # Nova shell/carrier stands in for the magazine track
    },
    68: {
        # XM1014 has no bolt/clip/trigger bones: loader is the loading mechanism and shell1..4 are
        # the four shell bones. The magazine reload track is cloned onto every shell bone.
        "Weapon_bolt": ["Weapon_loader"],
        "Weapon_clip": ["Weapon_shell1", "Weapon_shell2", "Weapon_shell3", "Weapon_shell4"],
        "Weapon_cliprelease": [],  # constant bind track; no counterpart
        "Weapon_trigger": [],  # trigger geometry is weighted to weapon_offset; no trigger bone
    },
    69: {
        "Weapon_bolt": ["Weapon_pump"],  # Sawed-Off pump action stands in for the bolt track
        "Weapon_clip": ["Weapon_shell"],  # Sawed-Off shell stands in for the magazine track
    },
    70: {
        "Weapon_bolt": ["Weapon_pump"],  # MAG-7 pump action stands in for the bolt track
        "Weapon_clip": ["Weapon_magazine"],  # MAG-7 calls its magazine `magazine`
    },
    71: {
        # Dual Berettas have a left and right pistol under Weapon_weapon with no weapon_offset node.
        # Each pistol template moving-part track drives both sides, rebased to each side's bind pose.
        "Weapon_weapon_offset": [],
        "Weapon_slide": ["Weapon_slide_l", "Weapon_slide_r"],
        "Weapon_hammer": ["Weapon_hammer_l", "Weapon_hammer_r"],
        "Weapon_magazine": ["Weapon_magazine_l", "Weapon_magazine_r"],
        "Weapon_trigger": ["Weapon_trigger_l", "Weapon_trigger_r"],
    },
    72: {
        "Weapon_bolt": ["Weapon_chargehandle"],  # M249 charging handle stands in for the bolt track
        "Weapon_clip": ["Weapon_ammobox"],  # M249 ammo box stands in for the magazine track
    },
    73: {
        "Weapon_bolt": ["Weapon_chargehandle"],  # Negev charging handle stands in for the bolt track
        "Weapon_clip": ["Weapon_ammobox"],  # Negev ammo box stands in for the magazine track
    },
}


# Readable reasons for deliberately dropped template targets (keys prefixed with `Weapon_`).
SLOT_SKIP_REASONS = {
    46: {"Weapon_hammer": "Five-SeveN held model has no hammer bone"},
    47: {"Weapon_hammer": "Tec-9 held model has no hammer bone"},
    68: {
        "Weapon_cliprelease": "constant bind track; XM1014 has no cliprelease bone",
        "Weapon_trigger": "XM1014 has no trigger bone (trigger geometry is weighted to weapon_offset)",
    },
    71: {
        "Weapon_weapon_offset": "Dual Berettas held model has no weapon_offset bone; both pistols "
                                "hang from Weapon_weapon, which receives the root identity track",
    },
}


# ---------------------------------------------------------------------------
# 4x4 matrix and quaternion helpers (row-major matrices, glTF [x, y, z, w] quats)
# ---------------------------------------------------------------------------

def quat_normalize(q, label="quaternion"):
    x, y, z, w = q
    length = math.sqrt(x * x + y * y + z * z + w * w)
    if length < 1e-12:
        raise SystemExit(f"zero-length {label} in bind pose or animation track")
    return [x / length, y / length, z / length, w / length]


def quat_inverse(q, label="quaternion"):
    x, y, z, w = quat_normalize(q, label)
    return [-x, -y, -z, w]


def quat_multiply(a, b):
    ax, ay, az, aw = a
    bx, by, bz, bw = b
    return [
        aw * bx + ax * bw + ay * bz - az * by,
        aw * by - ax * bz + ay * bw + az * bx,
        aw * bz + ax * by - ay * bx + az * bw,
        aw * bw - ax * bx - ay * by - az * bz,
    ]


def quat_mul(a, b):
    """Compatibility name used by swap-pov-clips.py and its tests."""
    return quat_multiply(a, b)


def quat_rotate(q, v):
    """Rotates vector v by unit quaternion q (three.js Quaternion * Vector3)."""
    p = quat_multiply(quat_multiply(quat_normalize(q, "rotation"), [v[0], v[1], v[2], 0.0]),
                      quat_inverse(q, "rotation"))
    return [p[0], p[1], p[2]]


def quat_is_identity(q, tolerance=1e-6):
    return abs(abs(q[3]) - 1.0) <= tolerance and all(abs(value) <= tolerance for value in q[:3])


# 4x4 list-of-lists matrix helpers shared with swap-pov-clips.py (muzzle_expectation/attach_weapon).
def mat_identity():
    return [[1.0 if row == col else 0.0 for col in range(4)] for row in range(4)]


def mat_mul(a, b):
    return [[sum(a[row][k] * b[k][col] for k in range(4)) for col in range(4)] for row in range(4)]


def mat_apply_point(m, point):
    x, y, z = point
    return [m[row][0] * x + m[row][1] * y + m[row][2] * z + m[row][3] for row in range(3)]


def mat_from_node(node):
    if "matrix" in node:
        raw = node["matrix"]
        return [[raw[col * 4 + row] for col in range(4)] for row in range(4)]
    scale = node.get("scale", [1.0, 1.0, 1.0])
    x, y, z, w = quat_normalize(node.get("rotation", [0.0, 0.0, 0.0, 1.0]),
                                f"rotation of node {node.get('name')!r}")
    rotation = [
        [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
        [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
        [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)],
    ]
    translation = node.get("translation", [0.0, 0.0, 0.0])
    matrix = mat_identity()
    for row in range(3):
        for col in range(3):
            matrix[row][col] = rotation[row][col] * scale[col]
        matrix[row][3] = translation[row]
    return matrix


def mat_inverse(m):
    flat = mat4_inverse([m[row][col] for row in range(4) for col in range(4)])
    return [[flat[row * 4 + col] for col in range(4)] for row in range(4)]


def chain_matrix(doc, parents, node_index, stop_index):
    matrix = mat_identity()
    current = node_index
    while current != stop_index:
        if current is None or current not in parents:
            raise SystemExit(f"node {node_index} is not under node {stop_index}")
        matrix = mat_mul(mat_from_node(doc["nodes"][current]), matrix)
        current = parents[current]
    return matrix


def chain_rotation(doc, parents, node_index, stop_index):
    rotation = [0.0, 0.0, 0.0, 1.0]
    current = node_index
    while current != stop_index:
        if current is None or current not in parents:
            raise SystemExit(f"node {node_index} is not under node {stop_index}")
        local = quat_normalize(doc["nodes"][current].get("rotation", [0.0, 0.0, 0.0, 1.0]),
                               f"rotation of node {doc['nodes'][current].get('name')!r}")
        rotation = quat_multiply(local, rotation)
        current = parents[current]
    return rotation


def mat4_identity():
    return [1.0, 0.0, 0.0, 0.0,
            0.0, 1.0, 0.0, 0.0,
            0.0, 0.0, 1.0, 0.0,
            0.0, 0.0, 0.0, 1.0]


def mat4_multiply(a, b):
    out = [0.0] * 16
    for row in range(4):
        for col in range(4):
            out[row * 4 + col] = sum(a[row * 4 + k] * b[k * 4 + col] for k in range(4))
    return out


def mat4_inverse(m):
    # Gauss-Jordan elimination on [m | I].
    a = [[m[row * 4 + col] for col in range(4)] + [1.0 if row == col else 0.0 for col in range(4)]
         for row in range(4)]
    for col in range(4):
        pivot = max(range(col, 4), key=lambda row: abs(a[row][col]))
        if abs(a[pivot][col]) < 1e-12:
            raise SystemExit("singular node transform while placing the muzzle")
        if pivot != col:
            a[col], a[pivot] = a[pivot], a[col]
        scale = a[col][col]
        a[col] = [value / scale for value in a[col]]
        for row in range(4):
            if row == col:
                continue
            factor = a[row][col]
            if factor:
                a[row] = [value - factor * pivot_value for value, pivot_value in zip(a[row], a[col])]
    return [a[row][4 + col] for row in range(4) for col in range(4)]


def mat4_from_trs(node):
    if "matrix" in node:
        raw = node["matrix"]  # glTF stores column-major matrices
        return [raw[col * 4 + row] for row in range(4) for col in range(4)]
    q = quat_normalize(node.get("rotation") or [0.0, 0.0, 0.0, 1.0])
    x, y, z, w = q
    t = node.get("translation") or [0.0, 0.0, 0.0]
    s = node.get("scale") or [1.0, 1.0, 1.0]
    r = [
        [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
        [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
        [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)],
    ]
    return [
        r[0][0] * s[0], r[0][1] * s[1], r[0][2] * s[2], t[0],
        r[1][0] * s[0], r[1][1] * s[1], r[1][2] * s[2], t[1],
        r[2][0] * s[0], r[2][1] * s[1], r[2][2] * s[2], t[2],
        0.0, 0.0, 0.0, 1.0,
    ]


def quat_from_mat4_rotation(m):
    # Strip scale from the rotation columns before extracting the quaternion.
    cols = []
    for col in range(3):
        c = [m[0 * 4 + col], m[1 * 4 + col], m[2 * 4 + col]]
        length = math.sqrt(sum(v * v for v in c))
        if length < 1e-12:
            raise SystemExit("degenerate rotation in muzzle transform")
        cols.append([v / length for v in c])
    r00, r10, r20 = cols[0]
    r01, r11, r21 = cols[1]
    r02, r12, r22 = cols[2]
    trace = r00 + r11 + r22
    if trace > 0.0:
        s = math.sqrt(trace + 1.0) * 2.0
        w = 0.25 * s
        x = (r21 - r12) / s
        y = (r02 - r20) / s
        z = (r10 - r01) / s
    elif r00 > r11 and r00 > r22:
        s = math.sqrt(1.0 + r00 - r11 - r22) * 2.0
        w = (r21 - r12) / s
        x = 0.25 * s
        y = (r01 + r10) / s
        z = (r02 + r20) / s
    elif r11 > r22:
        s = math.sqrt(1.0 + r11 - r00 - r22) * 2.0
        w = (r02 - r20) / s
        x = (r01 + r10) / s
        y = 0.25 * s
        z = (r12 + r21) / s
    else:
        s = math.sqrt(1.0 + r22 - r00 - r11) * 2.0
        w = (r10 - r01) / s
        x = (r02 + r20) / s
        y = (r12 + r21) / s
        z = 0.25 * s
    q = quat_normalize([x, y, z, w])
    if q[3] < 0:
        q = [-v for v in q]
    return q


def parent_map(doc):
    parents = {}
    for index, node in enumerate(doc.get("nodes", [])):
        for child in node.get("children", []):
            parents[child] = index
    return parents


def node_world_matrices(doc):
    nodes = doc.get("nodes", [])
    parents = parent_map(doc)
    roots = list(doc.get("scenes", [{}])[doc.get("scene", 0)].get("nodes", []))
    # Include orphan roots so a node outside the scene graph still gets a world transform.
    for index in range(len(nodes)):
        if index not in parents and index not in roots:
            roots.append(index)
    worlds = {}
    stack = [(index, mat4_identity()) for index in roots]
    while stack:
        index, parent_world = stack.pop()
        if index in worlds:
            continue
        world = mat4_multiply(parent_world, mat4_from_trs(nodes[index]))
        worlds[index] = world
        for child in nodes[index].get("children", []):
            stack.append((child, world))
    return worlds


def read_ibm(doc, data, skin_index, joint_name):
    skin = doc["skins"][skin_index]
    joints = skin["joints"]
    joint_node = next((j for j in joints if doc["nodes"][j].get("name") == joint_name), None)
    if joint_node is None:
        return None
    local_joint = joints.index(joint_node)
    accessor_index = skin.get("inverseBindMatrices")
    if accessor_index is None:
        return None
    accessor = doc["accessors"][accessor_index]
    if accessor.get("type") != "MAT4" or accessor.get("componentType") != 5126:
        return None
    view = doc["bufferViews"][accessor["bufferView"]]
    offset = view.get("byteOffset", 0) + accessor.get("byteOffset", 0)
    stride = view.get("byteStride") or 64
    raw = struct.unpack_from("<16f", data, offset + local_joint * stride)
    # glTF matrices are column-major; return row-major and convert vector as m * [x,y,z,1].
    return [raw[col * 4 + row] for row in range(4) for col in range(4)]


def mat4_transform_point(m, point):
    x, y, z = point
    return [
        m[0] * x + m[1] * y + m[2] * z + m[3],
        m[4] * x + m[5] * y + m[6] * z + m[7],
        m[8] * x + m[9] * y + m[10] * z + m[11],
    ]


# ---------------------------------------------------------------------------
# GLB model
# ---------------------------------------------------------------------------

class Model:
    def __init__(self, path):
        raw = Path(path).read_bytes()
        if len(raw) < 28 or raw[:4] != b"glTF":
            raise SystemExit(f"not a GLB file: {path}")
        size = struct.unpack_from("<I", raw, 12)[0]
        self.doc = json.loads(raw[20:20 + size])
        self.data = bytearray(raw[28 + size:])
        self.path = Path(path)
        self.roots = self.doc["scenes"][self.doc.get("scene", 0)]["nodes"]
        for key in ("animations", "materials", "meshes", "skins", "images", "textures", "samplers",
                    "nodes", "accessors", "bufferViews"):
            self.doc.setdefault(key, [])

    def append(self, data):
        index = len(self.doc["bufferViews"])
        self.doc["bufferViews"].append(dict(buffer=0, byteOffset=len(self.data), byteLength=len(data)))
        self.data.extend(data)
        self.data.extend(b"\0" * (-len(self.data) % 4))
        return index

    def add(self, node):
        self.doc["nodes"].append(node)
        return len(self.doc["nodes"]) - 1

    def node(self, name):
        for index, row in enumerate(self.doc["nodes"]):
            if row.get("name") == name:
                return index
        raise SystemExit(f"{self.path.name}: node {name!r} not found")

    def merge(self, other, prefix):
        doc = self.doc
        fields = ["bufferViews", "accessors", "images", "samplers", "textures", "materials", "meshes", "skins", "nodes"]
        shifts = {key: len(doc.setdefault(key, [])) for key in fields}
        base = len(self.data)
        self.data.extend(other.data)

        def material_textures(row):
            for key, value in row.items():
                if key.endswith("Texture") and isinstance(value, dict) and "index" in value:
                    value["index"] += shifts["textures"]
                elif isinstance(value, dict):
                    material_textures(value)

        for key in fields:
            for item in copy.deepcopy(other.doc.get(key, [])):
                if key == "bufferViews":
                    item["byteOffset"] = base + item.get("byteOffset", 0)
                elif key in ("accessors", "images"):
                    if "bufferView" in item:
                        item["bufferView"] += shifts["bufferViews"]
                elif key == "textures":
                    for prop, kind in [("source", "images"), ("sampler", "samplers")]:
                        if prop in item:
                            item[prop] += shifts[kind]
                elif key == "materials":
                    material_textures(item)
                elif key == "meshes":
                    for primitive in item["primitives"]:
                        for name in primitive["attributes"]:
                            primitive["attributes"][name] += shifts["accessors"]
                        for target in primitive.get("targets", []):
                            for name in target:
                                target[name] += shifts["accessors"]
                        for prop, kind in [("indices", "accessors"), ("material", "materials")]:
                            if prop in primitive:
                                primitive[prop] += shifts[kind]
                elif key == "skins":
                    item["joints"] = [joint + shifts["nodes"] for joint in item["joints"]]
                    for prop, kind in [("skeleton", "nodes"), ("inverseBindMatrices", "accessors")]:
                        if prop in item:
                            item[prop] += shifts[kind]
                elif key == "nodes":
                    if "name" in item and item["name"] != "Muzzle":
                        item["name"] = prefix + item["name"]
                    for prop, kind in [("mesh", "meshes"), ("skin", "skins")]:
                        if prop in item:
                            item[prop] += shifts[kind]
                    if "children" in item:
                        item["children"] = [child + shifts["nodes"] for child in item["children"]]
                doc[key].append(item)
        return shifts["nodes"]

    def finish(self, path):
        self.data.extend(b"\0" * (-len(self.data) % 4))
        self.doc["buffers"][0]["byteLength"] = len(self.data)
        metadata = json.dumps(self.doc, separators=(",", ":")).encode()
        metadata += b" " * (-len(metadata) % 4)
        total = 28 + len(metadata) + len(self.data)
        if total >= GLB_LIMIT:
            raise SystemExit(f"Viewmodel is {total} bytes, over the app's {GLB_LIMIT} byte gate")
        path.parent.mkdir(parents=True, exist_ok=True)
        with path.open("wb") as handle:
            handle.write(struct.pack("<4sIII4s", b"glTF", 2, total, len(metadata), b"JSON"))
            handle.write(metadata)
            handle.write(struct.pack("<I4s", len(self.data), b"BIN\0"))
            handle.write(self.data)
        return total


# ---------------------------------------------------------------------------
# Accessor read / clone / write helpers for animation output rebasing
# ---------------------------------------------------------------------------

ACCESSOR_COMPONENTS = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4}


def accessor_values(model, accessor_index):
    doc = model.doc
    accessor = doc["accessors"][accessor_index]
    if accessor.get("componentType") != 5126:
        raise SystemExit(f"animation output accessor {accessor_index} is not float32")
    components = ACCESSOR_COMPONENTS[accessor["type"]]
    view = doc["bufferViews"][accessor["bufferView"]]
    base = view.get("byteOffset", 0) + accessor.get("byteOffset", 0)
    stride = view.get("byteStride") or components * 4
    values = []
    for index in range(accessor["count"]):
        values.append(list(struct.unpack_from("<" + "f" * components, model.data, base + index * stride)))
    return values


def clone_accessor(model, accessor_index):
    """Copies an accessor's elements into a fresh bufferView so its values can be edited safely."""
    doc = model.doc
    original = doc["accessors"][accessor_index]
    values = accessor_values(model, accessor_index)
    components = ACCESSOR_COMPONENTS[original["type"]]
    blob = bytearray()
    for row in values:
        blob.extend(struct.pack("<" + "f" * components, *row))
    view_index = model.append(bytes(blob))
    cloned = copy.deepcopy(original)
    cloned["bufferView"] = view_index
    cloned["byteOffset"] = 0
    doc["accessors"].append(cloned)
    return len(doc["accessors"]) - 1


def write_accessor_values(model, accessor_index, values):
    doc = model.doc
    accessor = doc["accessors"][accessor_index]
    components = ACCESSOR_COMPONENTS[accessor["type"]]
    if len(values) != accessor["count"]:
        raise SystemExit(f"accessor {accessor_index}: value count changed during rebase")
    view = doc["bufferViews"][accessor["bufferView"]]
    base = view.get("byteOffset", 0) + accessor.get("byteOffset", 0)
    stride = view.get("byteStride") or components * 4
    for index, row in enumerate(values):
        if len(row) != components or not all(math.isfinite(v) for v in row):
            raise SystemExit(f"accessor {accessor_index}: non-finite or malformed rebased value")
        struct.pack_into("<" + "f" * components, model.data, base + index * stride, *row)
    if "min" in accessor or "max" in accessor:
        accessor["min"] = [min(row[k] for row in values) for k in range(components)]
        accessor["max"] = [max(row[k] for row in values) for k in range(components)]


# ---------------------------------------------------------------------------
# Retargeting
# ---------------------------------------------------------------------------

def resolve_bone_name(name):
    return name if name.startswith("Weapon_") else "Weapon_" + name


def rebase_translation(values, old_bind, new_bind):
    delta = [new_bind[k] - old_bind[k] for k in range(3)]
    return [[row[0] + delta[0], row[1] + delta[1], row[2] + delta[2]] for row in values]


def rebase_rotation(values, old_bind, new_bind):
    delta = quat_multiply(quat_normalize(new_bind), quat_inverse(old_bind))
    return [quat_normalize(quat_multiply(delta, row)) for row in values]


def rebase_scale(values, old_bind, new_bind):
    ratios = [(new_bind[k] / old_bind[k]) if old_bind[k] else 1.0 for k in range(3)]
    return [[row[0] * ratios[0], row[1] * ratios[1], row[2] * ratios[2]] for row in values]


def verify_unique_names(nodes):
    seen = {}
    duplicates = []
    for index, node in enumerate(nodes):
        name = node.get("name")
        if not name:
            continue
        if name in seen:
            duplicates.append(name)
        seen[name] = index
    if duplicates:
        raise SystemExit(f"duplicate node names after assembly: {sorted(set(duplicates))}")


def template_hidden_indices(nodes, shift):
    """Template node indices that belong to the hidden old weapon and need Template_ names.

    Includes every template node under the template's `Weapon_HeldModel` wrapper plus any stray
    template `Weapon_*` / `Muzzle` nodes (orphans or leftovers outside that subtree).
    """
    hidden = set()
    for index in range(shift):
        name = nodes[index].get("name", "")
        if name in TEMPLATE_MUZZLE_NAMES or name.startswith("Weapon_"):
            hidden.add(index)
    root = next((i for i in range(shift) if nodes[i].get("name") == "Weapon_HeldModel"), None)
    if root is not None:
        stack = [root]
        while stack:
            index = stack.pop()
            if index in hidden and nodes[index].get("name", "").startswith("Template_"):
                continue
            hidden.add(index)
            stack.extend(nodes[index].get("children", []))
    return sorted(hidden)


def main():
    parser = argparse.ArgumentParser(description=__doc__,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--slot", type=int, required=True)
    parser.add_argument("--held", type=Path, required=True)
    parser.add_argument("--template", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--socket", default="wpn")
    parser.add_argument("--report", type=Path, help="optional JSON report path")
    args = parser.parse_args()

    if not args.template.is_file():
        raise SystemExit(f"missing template: {args.template}")
    if not args.held.is_file():
        raise SystemExit(f"missing packed held model: {args.held}")

    model = Model(args.template)
    gun = Model(args.held)
    template_node_count = len(model.doc["nodes"])

    # Refuse to re-run on an already-assembled rig: two held models or two muzzles would stack.
    template_names = [node.get("name", "") for node in model.doc["nodes"]]
    if any(name.startswith("Template_") for name in template_names):
        raise SystemExit(f"{args.template.name}: template already contains Template_ nodes (already assembled)")
    template_duplicates = sorted({name for name in template_names
                                  if name and template_names.count(name) > 1})
    if template_duplicates:
        raise SystemExit(f"{args.template.name}: template has duplicate node names: "
                         f"{', '.join(template_duplicates[:8])}")
    if sum(1 for node in model.doc["nodes"] if node.get("name") == "Weapon_HeldModel") != 1:
        raise SystemExit(f"{args.template.name}: template must contain exactly one Weapon_HeldModel")
    if sum(1 for node in model.doc["nodes"] if node.get("name") == "Muzzle") > 1:
        raise SystemExit(f"{args.template.name}: template already contains several Muzzle nodes")
    if gun.doc["nodes"] and sum(1 for node in gun.doc["nodes"] if node.get("name") == "HeldModel") != 1:
        raise SystemExit(f"{args.held.name}: held model must contain exactly one HeldModel")

    # Hide the template's own weapon without removing nodes: animation channels address nodes by
    # index, so the template node array must keep its length. The old gun keeps its transform but
    # loses its mesh and skin references; its nodes are renamed Template_* after retargeting.
    hidden = 0
    for node in model.doc["nodes"]:
        if node.get("name", "").startswith("Weapon_") and node.get("mesh") is not None:
            del node["mesh"]
            node.pop("skin", None)
            hidden += 1

    # Locate the gun's parts and compute the muzzle placement in the weapon bone's bind frame
    # *before* merging, using full parent-chain matrices (handles intermediate gun nodes).
    gun_nodes = gun.doc["nodes"]
    gun_positions = {node.get("name"): index for index, node in enumerate(gun_nodes)}
    for required in ("HeldModel", "weapon"):
        if required not in gun_positions:
            raise SystemExit(f"{args.held.name}: packed held model has no {required!r} node")
    gun_weapon = gun_positions["weapon"]
    gun_muzzles = [index for index, node in enumerate(gun_nodes) if node.get("name") == "Muzzle"]
    if len(gun_muzzles) > 1:
        raise SystemExit(f"{args.held.name}: packed held model has several Muzzle nodes")
    gun_muzzle = gun_muzzles[0] if gun_muzzles else None
    gun_held = gun_positions["HeldModel"]
    gun_parents = parent_map(gun.doc)

    muzzle_authored = None
    muzzle_local_translation = None
    muzzle_local_rotation = None
    muzzle_local_scale = None
    muzzle_ibm_expected = None
    muzzle_ibm_error = None
    if gun_muzzle is not None:
        worlds = node_world_matrices(gun.doc)
        if gun_weapon not in worlds or gun_muzzle not in worlds:
            raise SystemExit(f"{args.held.name}: weapon or Muzzle node is not in the scene graph")
        ancestor = gun_parents.get(gun_weapon)
        while ancestor is not None and ancestor != gun_held:
            ancestor = gun_parents.get(ancestor)
        if ancestor != gun_held:
            raise SystemExit(f"{args.held.name}: weapon bone is not under HeldModel")
        local = mat4_multiply(mat4_inverse(worlds[gun_weapon]), worlds[gun_muzzle])
        muzzle_local_translation = [local[3], local[7], local[11]]
        muzzle_local_rotation = quat_from_mat4_rotation(local)
        scale = []
        for col in range(3):
            c = [local[0 * 4 + col], local[1 * 4 + col], local[2 * 4 + col]]
            scale.append(math.sqrt(sum(v * v for v in c)))
        muzzle_local_scale = scale if any(abs(v - 1.0) > 1e-5 for v in scale) else None
        muzzle_authored = gun_nodes[gun_muzzle].get("translation") or [0.0, 0.0, 0.0]
        # Cross-check against the gun skin's inverse bind matrix for its `weapon` joint.
        for skin_index, skin in enumerate(gun.doc.get("skins", [])):
            ibm = read_ibm(gun.doc, gun.data, skin_index, "weapon")
            if ibm is not None:
                muzzle_ibm_expected = mat4_transform_point(ibm, muzzle_authored)
                muzzle_ibm_error = max(abs(muzzle_ibm_expected[k] - muzzle_local_translation[k])
                                       for k in range(3))
                break
        if muzzle_ibm_expected is not None and muzzle_ibm_error > 1e-4:
            raise SystemExit(
                f"{args.held.name}: muzzle matrix placement disagrees with IBM*Muzzle by "
                f"{muzzle_ibm_error:.6f} m")

    shift = model.merge(gun, "Weapon_")
    nodes = model.doc["nodes"]
    held = shift + gun_held
    root_joint = shift + gun_weapon
    socket_index = next((i for i, row in enumerate(nodes) if row.get("name") == args.socket), None)
    if socket_index is None:
        raise SystemExit(f"{args.template.name}: template has no socket named {args.socket!r}")
    # The POV convention drops the held model wrapper's own transform; the gun's inverse bind
    # matrix carries its placement in the socket frame.
    held_node = nodes[held]
    if any(abs(value) > 1e-6 for value in held_node.get("translation", [0.0, 0.0, 0.0])):
        print(f"WARNING: slot {args.slot}: dropping non-zero HeldModel translation "
              f"{held_node['translation']} (grip offsets are held-model-only)", file=sys.stderr)
    held_node.pop("rotation", None)
    held_node.pop("translation", None)
    nodes[socket_index].setdefault("children", []).append(held)

    muzzle_merged = None
    if gun_muzzle is not None:
        muzzle_merged = shift + gun_muzzle
        parent_gun = gun_parents.get(gun_muzzle)
        if parent_gun is None:
            raise SystemExit(f"{args.held.name}: Muzzle node has no parent")
        parent_merged = shift + parent_gun
        children = nodes[parent_merged].get("children", [])
        if muzzle_merged not in children:
            raise SystemExit(f"{args.held.name}: Muzzle is not listed as a child of its parent")
        children.remove(muzzle_merged)
        nodes[root_joint].setdefault("children", []).append(muzzle_merged)
        nodes[muzzle_merged]["translation"] = muzzle_local_translation
        nodes[muzzle_merged]["rotation"] = muzzle_local_rotation
        if muzzle_local_scale is not None:
            nodes[muzzle_merged]["scale"] = muzzle_local_scale
        else:
            nodes[muzzle_merged].pop("scale", None)

    # Merged gun bones by their post-prefix names (only nodes appended by merge).
    merged_by_name = {}
    for index in range(shift, len(nodes)):
        name = nodes[index].get("name")
        if name and name.startswith("Weapon_"):
            merged_by_name[name] = index

    # Resolve every template Weapon_* target once. Template names are still intact here.
    overrides = SLOT_ALIASES.get(args.slot, {})
    template_targets = []
    target_seen = set()
    for clip in model.doc.get("animations", []):
        for channel in clip.get("channels", []):
            target = channel.get("target", {})
            index = target.get("node")
            if not isinstance(index, int) or not 0 <= index < template_node_count:
                continue
            name = nodes[index].get("name")
            if name and name.startswith("Weapon_") and name not in target_seen:
                target_seen.add(name)
                template_targets.append(name)
    mapping = {}
    skipped = {}
    aliases_used = {}
    for name in template_targets:
        if name in overrides:
            requested = overrides[name]
            if requested:
                resolved = []
                for candidate in requested:
                    candidate_name = resolve_bone_name(candidate)
                    if candidate_name not in merged_by_name:
                        raise SystemExit(
                            f"slot {args.slot}: alias {name} -> {candidate_name} not present on "
                            f"{args.held.name} (available: {', '.join(sorted(merged_by_name))})")
                    resolved.append(merged_by_name[candidate_name])
                mapping[name] = resolved
                aliases_used[name] = [nodes[i]["name"] for i in resolved]
            else:
                skipped[name] = SLOT_SKIP_REASONS.get(args.slot, {}).get(
                    name, "explicitly unmapped for this slot (no matching part on the held model)")
        else:
            if name not in merged_by_name:
                skipped[name] = f"held model has no bone named {name!r}"
            else:
                mapping[name] = [merged_by_name[name]]
                if nodes[merged_by_name[name]]["name"] != name:
                    aliases_used[name] = [nodes[merged_by_name[name]]["name"]]

    # Rebuild animation channels: retarget and rebase. Cloned samplers/accessors keep the template
    # data untouched for other channels, and multi-target mappings get one cloned track per bone.
    skipped_channels = {}
    retargeted_sources = 0
    retargeted_channels = 0
    for clip in model.doc.get("animations", []):
        new_channels = []
        for channel in clip.get("channels", []):
            target = channel.get("target", {})
            index = target.get("node")
            path = target.get("path")
            if not isinstance(index, int) or not 0 <= index < len(nodes):
                raise SystemExit(f"{clip.get('name')}: channel target node {index!r} out of range")
            name = nodes[index].get("name") if index < shift else None
            if not (name and name.startswith("Weapon_")):
                new_channels.append(channel)
                continue
            if name in skipped or name not in mapping:
                skipped_channels[name] = skipped_channels.get(name, 0) + 1
                continue
            targets = mapping[name]
            retargeted_sources += 1
            template_node = nodes[index]
            for target_index in targets:
                target_node = nodes[target_index]
                if name in ROOT_IDENTITY_BONES and target_node.get("name") == name:
                    # Model-frame root track: keep the identity samples verbatim, only re-address.
                    rebased_channel = copy.deepcopy(channel)
                    rebased_channel["target"]["node"] = target_index
                    new_channels.append(rebased_channel)
                else:
                    sampler = clip["samplers"][channel["sampler"]]
                    output_index = sampler["output"]
                    values = accessor_values(model, output_index)
                    if path == "translation":
                        old_bind = template_node.get("translation") or [0.0, 0.0, 0.0]
                        new_bind = target_node.get("translation") or [0.0, 0.0, 0.0]
                        rebased = rebase_translation(values, old_bind, new_bind)
                    elif path == "rotation":
                        old_bind = template_node.get("rotation") or [0.0, 0.0, 0.0, 1.0]
                        new_bind = target_node.get("rotation") or [0.0, 0.0, 0.0, 1.0]
                        rebased = rebase_rotation(values, old_bind, new_bind)
                    elif path == "scale":
                        old_bind = template_node.get("scale") or [1.0, 1.0, 1.0]
                        new_bind = target_node.get("scale") or [1.0, 1.0, 1.0]
                        rebased = rebase_scale(values, old_bind, new_bind)
                    else:
                        raise SystemExit(f"{clip.get('name')}: unsupported target path {path!r}")
                    cloned_output = clone_accessor(model, output_index)
                    write_accessor_values(model, cloned_output, rebased)
                    new_sampler = copy.deepcopy(sampler)
                    new_sampler["output"] = cloned_output
                    clip["samplers"].append(new_sampler)
                    new_channel = copy.deepcopy(channel)
                    new_channel["sampler"] = len(clip["samplers"]) - 1
                    new_channel["target"]["node"] = target_index
                    new_channels.append(new_channel)
                retargeted_channels += 1
        clip["channels"] = new_channels

    # Rename the hidden template weapon subtree (and stray template Weapon_*/Muzzle nodes) so no
    # template name shadows the merged gun at runtime. Index preservation keeps every skin joint
    # and channel valid; names are what three.js and view.mjs look up.
    renamed_template = 0
    for index in template_hidden_indices(nodes, shift):
        node = nodes[index]
        name = node.get("name")
        if name and not name.startswith("Template_"):
            node["name"] = "Template_" + name
            renamed_template += 1

    verify_unique_names(nodes)

    # Structural assertions before writing.
    for clip in model.doc.get("animations", []):
        for channel in clip.get("channels", []):
            target_index = channel["target"]["node"]
            if not 0 <= target_index < len(nodes):
                raise SystemExit(f"{clip.get('name')}: retargeted node {target_index} out of range")
            target_name = nodes[target_index].get("name", "")
            if target_index < shift and (
                    target_name.startswith("Template_") or target_name == "Muzzle"):
                raise SystemExit(f"{clip.get('name')}: channel still targets hidden template node "
                                 f"{target_name!r}")
    if gun_muzzle is not None:
        muzzle_named = [i for i, node in enumerate(nodes) if node.get("name") == "Muzzle"]
        if muzzle_named != [muzzle_merged]:
            raise SystemExit(f"assembled file has Muzzle nodes at {muzzle_named}, expected "
                             f"[{muzzle_merged}]")
        if muzzle_merged not in nodes[root_joint].get("children", []):
            raise SystemExit("merged Muzzle is not parented to merged Weapon_weapon")
    else:
        if any(node.get("name") == "Muzzle" for node in nodes):
            raise SystemExit("held model has no Muzzle but assembled file still has a node named Muzzle")

    total = model.finish(args.out)
    for name in sorted(skipped):
        print(f"WARNING slot {args.slot}: template target {name} not retargeted "
              f"({skipped[name]}); dropped {skipped_channels.get(name, 0)} channel(s)",
              file=sys.stderr)
    for name, targets in sorted(aliases_used.items()):
        print(f"slot {args.slot} alias: {name} -> {', '.join(targets)}")
    if muzzle_local_translation is not None:
        muzzle_line = (f"muzzle local ({muzzle_local_translation[0]:.4f}, "
                       f"{muzzle_local_translation[1]:.4f}, {muzzle_local_translation[2]:.4f}) m, "
                       f"IBM check {muzzle_ibm_error if muzzle_ibm_error is not None else float('nan'):.2e} m")
    else:
        muzzle_line = "no muzzle node in held model"
    print(f"slot {args.slot}: hid {hidden} template mesh(es), renamed {renamed_template} template "
          f"node(s), retargeted {retargeted_sources} source channels to {retargeted_channels} "
          f"merged channel(s), skipped {sum(skipped_channels.values())} channel(s), {muzzle_line}")

    if args.report:
        report = {
            "slot": args.slot,
            "output": str(args.out),
            "outputBytes": total,
            "outputSha256": hashlib.sha256(args.out.read_bytes()).hexdigest(),
            "template": str(args.template),
            "held": str(args.held),
            "clips": [clip.get("name") for clip in model.doc.get("animations", [])],
            "hiddenTemplateMeshes": hidden,
            "renamedTemplateNodes": renamed_template,
            "retargetedSourceChannels": retargeted_sources,
            "retargetedChannels": retargeted_channels,
            "skippedChannels": sum(skipped_channels.values()),
            "skipped": [{"bone": name, "reason": skipped[name], "channels": skipped_channels.get(name, 0)}
                        for name in sorted(skipped)],
            "aliases": [{"from": name, "to": targets} for name, targets in sorted(aliases_used.items())],
            "socket": args.socket,
            "muzzle": {
                "authored": muzzle_authored,
                "localTranslation": muzzle_local_translation,
                "localRotation": muzzle_local_rotation,
                "expectedFromIbm": muzzle_ibm_expected,
                "ibmErrorMeters": muzzle_ibm_error,
            },
        }
        args.report.parent.mkdir(parents=True, exist_ok=True)
        args.report.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
        print(f"  report: {args.report}")

    # Last line stays compatible with prepare-weapon-armory.py's single-line summary parsing.
    print(f"{args.out.name}: {total / 1024 / 1024:.1f} MiB, "
          f"{len(model.doc.get('animations', []))} clips, hid {hidden} template mesh(es), "
          f"retargeted {retargeted_channels} channels, socket {args.socket}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
