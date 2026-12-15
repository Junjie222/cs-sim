"""Builds a first-person viewmodel for an armory slot from an existing CS2 POV rig.

The installed POV rigs (AK-47, P250, AWP, USP-S, ...) are the CS2 arms rig with one weapon merged
under its `wpn` socket and Valve's viewmodel clips baked on top. This swaps the weapon: it hides the
old gun, merges the packed held model in its place under the same socket, and keeps every clip, so
the hands draw, fire and reload exactly as they do for the weapon the rig was built around.

Clips drive the `wpn` socket and the `Weapon_*` bones (weapon, bolt, clip, trigger), and every CS2
weapon model uses those same bone names, so a rifle template animates a rifle's bolt and magazine.
Where a gun uses a different bone name for the same mechanism (Galil `magazine` vs the template's
`clip`, MP9/P90/M249/Negev `chargehandle` vs `bolt`, shotgun `pump`/`shell`, Dual Berettas `_l`/`_r`
pairs), `BONE_ALIASES` maps the template bone onto the merged gun's bone(s). Unmatched template
bones are reported on stderr and classed as either animated or inert in the template clips.

Retargeting rules:

  * Template nodes (`Weapon_*`, `Muzzle`) are hidden and renamed with a `Template_` prefix after the
    retarget loop, so the app's name lookups (`Weapon_HeldModel`, `Muzzle`, ...) resolve to the
    merged gun and node indices stay valid for the hands skin and animation channels.
  * The merged gun's `Muzzle` is re-expressed in the `Weapon_weapon` bone frame the clips drive,
    using the inverse bind-frame transform (the gun's inverse bind matrix), not a hand-rolled
    quaternion inverse.
  * `Weapon_weapon` / `Weapon_weapon_offset` keep the template's model-frame identity tracks. Every
    other retargeted translation track is rebased by `new_bind - old_bind`, and rotation tracks by
    `q_new_bind * inverse(q_old_bind) * q_track`. One-to-many aliases (Dual Berettas) clone the
    channel and sampler so each target gets its own bind rebase.

Usage:
  py -3 tools/cs2/assemble-weapon-pov.py --slot 51 \
      --held build/counter-strike-export/weapon-stage/slot-51-pov-source.glb \
      --template "<Documents>/cs-sim/maps/de_mirage/source-armory/slot-0-pov.glb" \
      --out build/counter-strike-export/weapon-stage/pov-fix-stage/slot-51-pov.glb
"""

import argparse
import copy
import json
import math
import struct
import sys
from pathlib import Path

GLB_LIMIT = 64 * 1024 ** 2
ROOT_BONES = {"Weapon_weapon", "Weapon_weapon_offset"}  # model-frame identity tracks, never rebased
TEMPLATE_MUZZLE_NAMES = {"Muzzle", "MuzzlePoint", "MuzzlePoint_Silencer"}

# Per-weapon alias map: template bone name -> merged gun bone name(s). Keyed by the gun's armature
# node name (`weapon_rif_m4a4`, ...). Names not listed map by identical `Weapon_*` name.
BONE_ALIASES = {
    # Pistols (slot-32-pov template: slide, hammer, magazine, trigger, weapon_offset)
    "weapon_pist_tec9": {"Weapon_magazine": ["Weapon_clip"]},
    "weapon_pist_hkp2000": {"Weapon_magazine": ["Weapon_clip"]},
    # R8 has no slide or magazine; hammer + trigger match by name and stay mapped.
    "weapon_pist_elite": {
        "Weapon_slide": ["Weapon_slide_l", "Weapon_slide_r"],
        "Weapon_hammer": ["Weapon_hammer_l", "Weapon_hammer_r"],
        "Weapon_magazine": ["Weapon_magazine_l", "Weapon_magazine_r"],
        "Weapon_trigger": ["Weapon_trigger_l", "Weapon_trigger_r"],
    },
    # Rifles / SMGs (slot-0-pov template: bolt, clip, cliprelease, trigger, weapon_offset)
    "weapon_rif_galilar": {"Weapon_clip": ["Weapon_magazine"]},
    "weapon_rif_famas": {"Weapon_clip": ["Weapon_magazine"]},
    "weapon_rif_sg556": {"Weapon_bolt": ["Weapon_chamber"]},
    "weapon_smg_mp9": {"Weapon_bolt": ["Weapon_chargehandle"]},
    "weapon_smg_mp5sd": {"Weapon_clip": ["Weapon_mag"]},
    "weapon_smg_p90": {"Weapon_bolt": ["Weapon_chargehandle"]},
    # Shotguns
    "weapon_shot_nova": {"Weapon_bolt": ["Weapon_pump"], "Weapon_clip": ["Weapon_shell"]},
    "weapon_shot_xm1014": {"Weapon_bolt": ["Weapon_loader"], "Weapon_clip": ["Weapon_shell1"]},
    "weapon_shot_sawedoff": {"Weapon_bolt": ["Weapon_pump"], "Weapon_clip": ["Weapon_shell"]},
    "weapon_shot_mag7": {"Weapon_bolt": ["Weapon_pump"], "Weapon_clip": ["Weapon_magazine"]},
    # Machine guns
    "weapon_mach_m249": {"Weapon_bolt": ["Weapon_chargehandle"], "Weapon_clip": ["Weapon_ammobox"]},
    "weapon_mach_negev": {"Weapon_bolt": ["Weapon_chargehandle"], "Weapon_clip": ["Weapon_ammobox"]},
}


# ---------------------------------------------------------------------------
# Quaternion / matrix helpers (glTF quaternion order is [x, y, z, w])

def quat_normalize(q, label="quaternion"):
    if not isinstance(q, (list, tuple)) or len(q) != 4 or not all(math.isfinite(v) for v in q):
        raise SystemExit(f"{label} is not a finite 4-vector: {q!r}")
    norm = math.sqrt(sum(v * v for v in q))
    if norm < 1e-6:
        raise SystemExit(f"{label} has zero length")
    if abs(norm - 1.0) > 0.05:
        raise SystemExit(f"{label} is not unit length (|q| = {norm:.6f})")
    return [v / norm for v in q]


def quat_mul(a, b):
    ax, ay, az, aw = a
    bx, by, bz, bw = b
    return [
        aw * bx + ax * bw + ay * bz - az * by,
        aw * by - ax * bz + ay * bw + az * bx,
        aw * bz + ax * by - ay * bx + az * bw,
        aw * bw - ax * bx - ay * by - az * bz,
    ]


def quat_inverse(q, label="quaternion"):
    q = quat_normalize(q, label)
    return [-q[0], -q[1], -q[2], q[3]]


def quat_rotate(q, v):
    """Rotates vector v by unit quaternion q (three.js Quaternion * Vector3)."""
    q = quat_normalize(q)
    p = quat_mul(quat_mul(q, [v[0], v[1], v[2], 0.0]), quat_inverse(q))
    return [p[0], p[1], p[2]]


def quat_is_identity(q, tolerance=1e-6):
    return abs(abs(q[3]) - 1.0) <= tolerance and all(abs(v) <= tolerance for v in q[:3])


def mat_identity():
    return [[1.0 if i == j else 0.0 for j in range(4)] for i in range(4)]


def mat_mul(a, b):
    return [[sum(a[i][k] * b[k][j] for k in range(4)) for j in range(4)] for i in range(4)]


def mat_apply_point(m, point):
    x, y, z = point
    return [m[i][0] * x + m[i][1] * y + m[i][2] * z + m[i][3] for i in range(3)]


def mat_from_node(node):
    if "matrix" in node:
        raise SystemExit(f"matrix node is not supported in the muzzle chain: {node.get('name')!r}")
    scale = node.get("scale", [1.0, 1.0, 1.0])
    if any(abs(value - 1.0) > 1e-6 for value in scale):
        raise SystemExit(f"scaled node is not supported in the muzzle chain: {node.get('name')!r}")
    x, y, z, w = quat_normalize(node.get("rotation", [0.0, 0.0, 0.0, 1.0]),
                                f"rotation of node {node.get('name')!r}")
    rotation = [
        [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
        [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
        [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)],
    ]
    translation = node.get("translation", [0.0, 0.0, 0.0])
    matrix = mat_identity()
    for i in range(3):
        for j in range(3):
            matrix[i][j] = rotation[i][j]
        matrix[i][3] = translation[i]
    return matrix


def mat_inverse(m):
    a = [list(row) + [1.0 if i == j else 0.0 for j in range(4)] for i, row in enumerate(m)]
    for col in range(4):
        pivot = max(range(col, 4), key=lambda row: abs(a[row][col]))
        if abs(a[pivot][col]) < 1e-12:
            raise SystemExit("singular transform in weapon chain")
        a[col], a[pivot] = a[pivot], a[col]
        value = a[col][col]
        a[col] = [item / value for item in a[col]]
        for row in range(4):
            if row != col and a[row][col] != 0.0:
                factor = a[row][col]
                a[row] = [left - factor * right for left, right in zip(a[row], a[col])]
    return [row[4:] for row in a]


def parent_map(doc):
    parents = {}
    for index, node in enumerate(doc["nodes"]):
        for child in node.get("children", []):
            parents[child] = index
    return parents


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
        rotation = quat_mul(local, rotation)
        current = parents[current]
    return rotation


class Model:
    def __init__(self, path):
        raw = Path(path).read_bytes()
        if raw[:4] != b"glTF":
            raise SystemExit(f"not a GLB file: {path}")
        size = struct.unpack_from("<I", raw, 12)[0]
        self.doc = json.loads(raw[20:20 + size])
        self.data = bytearray(raw[28 + size:])
        self.path = Path(path)
        for key in ("animations", "materials", "meshes", "skins", "images", "textures", "samplers"):
            self.doc.setdefault(key, [])
        self.doc.setdefault("nodes", [])
        self.doc.setdefault("accessors", [])
        self.doc.setdefault("bufferViews", [])

    def append(self, data):
        pad = -len(self.data) % 4
        if pad:
            self.data.extend(b"\0" * pad)
        index = len(self.doc["bufferViews"])
        self.doc["bufferViews"].append(dict(buffer=0, byteOffset=len(self.data), byteLength=len(data)))
        self.data.extend(data)
        return index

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

        def shift_textures(row):
            for key, value in row.items():
                if key.endswith("Texture") and isinstance(value, dict) and "index" in value:
                    value["index"] += shifts["textures"]
                elif isinstance(value, dict):
                    shift_textures(value)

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
                    shift_textures(item)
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
# Accessor helpers for animation rebasing

ACCESSOR_COMPONENTS = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4, "MAT4": 16}


def read_float_accessor(model, index):
    acc = model.doc["accessors"][index]
    if acc.get("componentType") != 5126:
        raise SystemExit(f"accessor {index} is not FLOAT (componentType {acc.get('componentType')}); "
                         "cannot rebase animation output")
    if "sparse" in acc:
        raise SystemExit(f"accessor {index} is sparse; cannot rebase animation output")
    components = ACCESSOR_COMPONENTS.get(acc.get("type"))
    if components is None:
        raise SystemExit(f"accessor {index} has unsupported type {acc.get('type')!r}")
    view = model.doc["bufferViews"][acc["bufferView"]]
    offset = view.get("byteOffset", 0) + acc.get("byteOffset", 0)
    stride = view.get("byteStride", components * 4)
    data = model.data
    if offset < 0 or offset + stride * max(acc["count"] - 1, 0) + components * 4 > len(data):
        raise SystemExit(f"accessor {index} reads past the binary buffer")
    return [list(struct.unpack_from("<" + "f" * components, data, offset + row * stride))
            for row in range(acc["count"])]


def write_float_accessor(model, template_index, values, components):
    template = model.doc["accessors"][template_index]
    raw = b"".join(struct.pack("<" + "f" * components, *row) for row in values)
    view_index = model.append(raw)
    acc = {key: copy.deepcopy(value) for key, value in template.items()
           if key not in ("bufferView", "byteOffset", "sparse")}
    acc["bufferView"] = view_index
    acc["byteOffset"] = 0
    acc["componentType"] = 5126
    acc["count"] = len(values)
    acc["type"] = {1: "SCALAR", 2: "VEC2", 3: "VEC3", 4: "VEC4"}[components]
    if "min" in acc or "max" in acc:
        columns = list(zip(*values))
        if "min" in acc:
            acc["min"] = [min(column) for column in columns]
        if "max" in acc:
            acc["max"] = [max(column) for column in columns]
    model.doc["accessors"].append(acc)
    return len(model.doc["accessors"]) - 1


def rebase_translation_accessor(model, accessor_index, interpolation, delta):
    if max(abs(value) for value in delta) < 1e-9:
        return accessor_index
    acc = model.doc["accessors"][accessor_index]
    if acc.get("componentType") != 5126 or acc.get("type") != "VEC3" or "sparse" in acc:
        raise SystemExit(f"translation output accessor {accessor_index} is not a plain FLOAT VEC3")
    values = read_float_accessor(model, accessor_index)
    if interpolation == "CUBICSPLINE":
        if len(values) % 3:
            raise SystemExit(f"CUBICSPLINE accessor {accessor_index} count is not a multiple of 3")
        shifted = []
        for row_index, value in enumerate(values):
            if row_index % 3 == 1:  # middle element of [in-tangent, value, out-tangent]
                shifted.append([value[k] + delta[k] for k in range(3)])
            else:
                shifted.append(value)
    else:
        shifted = [[value[0] + delta[0], value[1] + delta[1], value[2] + delta[2]] for value in values]
    return write_float_accessor(model, accessor_index, shifted, 3)


def rebase_rotation_accessor(model, accessor_index, interpolation, delta_quat):
    if quat_is_identity(delta_quat):
        return accessor_index
    acc = model.doc["accessors"][accessor_index]
    if acc.get("componentType") != 5126 or acc.get("type") != "VEC4" or "sparse" in acc:
        raise SystemExit(f"rotation output accessor {accessor_index} is not a plain FLOAT VEC4")
    if interpolation == "CUBICSPLINE":
        raise SystemExit("CUBICSPLINE rotation rebase is not supported")
    values = read_float_accessor(model, accessor_index)
    rotated = []
    for value in values:
        key = quat_normalize(value, "template rotation key")
        result = quat_mul(delta_quat, key)
        norm = math.sqrt(sum(item * item for item in result))
        rotated.append([item / norm for item in result])
    return write_float_accessor(model, accessor_index, rotated, 4)


def template_bone_motion(model, shift):
    """Returns the set of template `Weapon_*` bones that actually move in any clip."""
    moving = set()
    nodes = model.doc["nodes"]
    for clip in model.doc.get("animations", []):
        for channel in clip.get("channels", []):
            target = channel.get("target", {})
            index = target.get("node")
            if not isinstance(index, int) or not (0 <= index < shift):
                continue
            node = nodes[index]
            name = node.get("name", "")
            if not name.startswith("Weapon_"):
                continue
            sampler = clip["samplers"][channel["sampler"]]
            interpolation = sampler.get("interpolation", "LINEAR")
            path = target.get("path")
            if path == "translation":
                values = read_float_accessor(model, sampler["output"])
                bind = node.get("translation", [0.0, 0.0, 0.0])
                if any(abs(value[k] - bind[k]) > 1e-4 for value in values for k in range(3)):
                    moving.add(name)
            elif path == "rotation":
                values = read_float_accessor(model, sampler["output"])
                bind = quat_normalize(node.get("rotation", [0.0, 0.0, 0.0, 1.0]), f"bind of {name}")
                for value in values:
                    key = quat_normalize(value, f"rotation key of {name}")
                    dot = abs(sum(key[k] * bind[k] for k in range(4)))
                    if 2 * math.acos(min(dot, 1.0)) > 1e-3:  # 0.057 deg; ignore sub-milliradian rest jitter
                        moving.add(name)
                        break
            elif path == "scale":
                values = read_float_accessor(model, sampler["output"])
                if any(abs(value[k] - 1.0) > 1e-4 for value in values for k in range(3)):
                    moving.add(name)
    return moving


def gun_armature_name(gun):
    """Top-level child of HeldModel that carries the `weapon` bone (e.g. weapon_rif_m4a4)."""
    parents = parent_map(gun.doc)
    weapon = gun.node("weapon")
    held = gun.node("HeldModel")
    current = weapon
    while parents.get(current) not in (None, held):
        current = parents[current]
    if parents.get(current) != held:
        raise SystemExit(f"{gun.path.name}: `weapon` bone is not under HeldModel")
    return gun.doc["nodes"][current].get("name", "")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--slot", type=int, required=True)
    parser.add_argument("--held", type=Path, required=True)
    parser.add_argument("--template", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--socket", default="wpn")
    args = parser.parse_args()

    model = Model(args.template)
    gun = Model(args.held)

    # Refuse to assemble on top of an already-assembled template: that would hide the previous
    # merged gun and stack a second set of duplicate names on top of the template nodes.
    template_names = [node.get("name", "") for node in model.doc["nodes"]]
    if any(name.startswith("Template_") for name in template_names):
        raise SystemExit(f"{args.template.name}: template already contains Template_ nodes (already assembled)")
    if template_names.count("Muzzle") > 1:
        raise SystemExit(f"{args.template.name}: template contains more than one Muzzle node")
    duplicates = sorted({name for name in template_names if name and template_names.count(name) > 1})
    if duplicates:
        raise SystemExit(f"{args.template.name}: template has duplicate node names: {', '.join(duplicates[:8])}")

    # Hide the template's own weapon without removing nodes: animation channels address nodes by
    # index, so the array must stay the same length. The old gun keeps its transform but loses its
    # meshes (and its now-unused skin reference), and the new gun is merged in under the socket.
    hidden = 0
    for node in model.doc["nodes"]:
        if node.get("name", "").startswith("Weapon_") and node.get("mesh") is not None:
            del node["mesh"]
            node.pop("skin", None)
            hidden += 1

    shift = model.merge(gun, "Weapon_")
    nodes = model.doc["nodes"]
    held_gun = gun.node("HeldModel")
    weapon_gun = gun.node("weapon")
    held = shift + held_gun
    weapon = shift + weapon_gun
    socket = model.node(args.socket)

    # HeldModel carries the packer's 180-degree Y flip for the held/world model; the POV convention
    # has always popped it (the merged skinned mesh is drawn from its inverse bind matrices).
    held_node = nodes[held]
    if any(abs(value) > 1e-6 for value in held_node.get("translation", [0.0, 0.0, 0.0])):
        print(f"WARNING: slot {args.slot}: dropping non-zero HeldModel translation "
              f"{held_node['translation']} (grip offsets are held-model-only)", file=sys.stderr)
    held_node.pop("rotation", None)
    held_node.pop("translation", None)
    nodes[socket].setdefault("children", []).append(held)

    gun_parents = parent_map(gun.doc)
    muzzle = next((i for i, row in enumerate(gun.doc["nodes"]) if row.get("name") == "Muzzle"), None)
    muzzle_frame = None
    if muzzle is not None:
        # Express the muzzle in the weapon bone's bind frame, which is what the POV clips drive
        # (identity local transform at runtime). The skinned mesh is rendered through the gun's
        # inverse bind matrix, so the matching point is inv(bind_weapon) * muzzle_in_held.
        muzzle_in_held = mat_apply_point(chain_matrix(gun.doc, gun_parents, muzzle, held_gun), [0.0, 0.0, 0.0])
        weapon_in_held = chain_matrix(gun.doc, gun_parents, weapon_gun, held_gun)
        local_translation = mat_apply_point(mat_inverse(weapon_in_held), muzzle_in_held)
        merged_muzzle = shift + muzzle
        nodes[merged_muzzle]["translation"] = local_translation
        if "rotation" in gun.doc["nodes"][muzzle]:
            q_muzzle_held = chain_rotation(gun.doc, gun_parents, muzzle, held_gun)
            q_weapon_held = chain_rotation(gun.doc, gun_parents, weapon_gun, held_gun)
            nodes[merged_muzzle]["rotation"] = quat_mul(quat_inverse(q_weapon_held), q_muzzle_held)
        nodes[merged_muzzle].pop("matrix", None)
        # Reparent the muzzle under the merged `Weapon_weapon` bone so the weapon clips carry it.
        old_parent = gun_parents.get(muzzle)
        if old_parent is None:
            raise SystemExit(f"{gun.path.name}: Muzzle node has no parent")
        merged_old_parent = old_parent + shift
        nodes[merged_old_parent]["children"].remove(merged_muzzle)
        nodes[weapon].setdefault("children", []).append(merged_muzzle)
        muzzle_frame = local_translation
        print(f"slot {args.slot}: Muzzle -> Weapon_weapon local [{', '.join(f'{v:.6f}' for v in local_translation)}]")
    else:
        print(f"WARNING: slot {args.slot}: held model has no Muzzle node; template Muzzle will be hidden",
              file=sys.stderr)

    # Point every `Weapon_*` animation channel at the merged weapon's bones instead of the hidden
    # template gun, so the draw/fire/reload clips drive this weapon's moving parts and hand socket.
    merged_by_name = {}
    for index, node in enumerate(nodes[shift:], start=shift):
        name = node.get("name")
        if name and name.startswith("Weapon_"):
            if name in merged_by_name:
                raise SystemExit(f"{gun.path.name}: duplicate merged bone name {name!r}")
            merged_by_name[name] = index

    armature = gun_armature_name(gun)
    aliases = BONE_ALIASES.get(armature, {})
    template_moving = template_bone_motion(model, shift)

    unmatched = {}
    missing_alias_targets = set()
    mapped_names = {}
    retargeted = 0
    cloned = 0

    for clip in model.doc.get("animations", []):
        samplers = clip.setdefault("samplers", [])
        channels = clip.setdefault("channels", [])
        extra_channels = []
        for channel in channels:
            target = channel.get("target", {})
            index = target.get("node")
            if not isinstance(index, int) or not (0 <= index < shift):
                continue
            node = nodes[index]
            name = node.get("name", "")
            if not name.startswith("Weapon_"):
                continue
            path = target.get("path")
            if name in aliases:
                wanted = aliases[name]
                targets = [merged_by_name[item] for item in wanted if item in merged_by_name]
                for item in wanted:
                    if item not in merged_by_name:
                        missing_alias_targets.add(f"{name}->{item}")
            else:
                targets = [merged_by_name[name]] if name in merged_by_name else []
            if not targets:
                unmatched.setdefault(name, set()).add(path or "?")
                continue
            sampler_index = channel["sampler"]
            sampler = samplers[sampler_index]
            interpolation = sampler.get("interpolation", "LINEAR")
            output_index = sampler["output"]
            rebased = output_index
            template_bind_t = node.get("translation", [0.0, 0.0, 0.0])
            template_bind_q = quat_normalize(node.get("rotation", [0.0, 0.0, 0.0, 1.0]),
                                             f"template bind rotation of {name}")
            if name not in ROOT_BONES and path in ("translation", "rotation"):
                target_node = nodes[targets[0]]
                new_bind_t = target_node.get("translation", [0.0, 0.0, 0.0])
                new_bind_q = quat_normalize(target_node.get("rotation", [0.0, 0.0, 0.0, 1.0]),
                                            f"merged bind rotation of {target_node.get('name')}")
                if path == "translation":
                    delta = [new_bind_t[k] - template_bind_t[k] for k in range(3)]
                    rebased = rebase_translation_accessor(model, output_index, interpolation, delta)
                else:
                    delta_q = quat_mul(new_bind_q, quat_inverse(template_bind_q))
                    rebased = rebase_rotation_accessor(model, output_index, interpolation, delta_q)
                sampler["output"] = rebased
            # First target: retarget the existing channel in place.
            target["node"] = targets[0]
            retargeted += 1
            mapped_names.setdefault(name, set()).add(nodes[targets[0]].get("name", "?"))
            # Additional targets: clone the sampler (with its own bind rebase) and channel.
            for extra in targets[1:]:
                extra_sampler = copy.deepcopy(sampler)
                extra_output = sampler["output"]
                if name not in ROOT_BONES and path in ("translation", "rotation"):
                    target_node = nodes[extra]
                    new_bind_t = target_node.get("translation", [0.0, 0.0, 0.0])
                    new_bind_q = quat_normalize(target_node.get("rotation", [0.0, 0.0, 0.0, 1.0]),
                                                f"merged bind rotation of {target_node.get('name')}")
                    if path == "translation":
                        delta = [new_bind_t[k] - template_bind_t[k] for k in range(3)]
                        extra_output = rebase_translation_accessor(model, output_index, interpolation, delta)
                    else:
                        delta_q = quat_mul(new_bind_q, quat_inverse(template_bind_q))
                        extra_output = rebase_rotation_accessor(model, output_index, interpolation, delta_q)
                extra_sampler["output"] = extra_output
                extra_sampler_index = len(samplers)
                samplers.append(extra_sampler)
                extra_channel = copy.deepcopy(channel)
                extra_channel["sampler"] = extra_sampler_index
                extra_channel["target"]["node"] = extra
                extra_channels.append(extra_channel)
                retargeted += 1
                cloned += 1
                mapped_names.setdefault(name, set()).add(nodes[extra].get("name", "?"))
        if extra_channels:
            channels.extend(extra_channels)

    # Rename template nodes only after the retarget loop (which looks them up by their old names).
    # Index preservation keeps the hands skin and every channel target valid.
    for index in range(shift):
        node = nodes[index]
        name = node.get("name")
        if isinstance(name, str) and (name.startswith("Weapon_") or name in TEMPLATE_MUZZLE_NAMES):
            node["name"] = "Template_" + name

    # Defensive invariants: unique names, one merged Muzzle parented to the merged Weapon_weapon.
    seen = {}
    for index, node in enumerate(nodes):
        name = node.get("name")
        if not name:
            continue
        if name in seen:
            raise SystemExit(f"duplicate node name after assembly: {name!r} (nodes {seen[name]} and {index})")
        seen[name] = index
    if muzzle is not None:
        muzzles = [index for index, node in enumerate(nodes) if node.get("name") == "Muzzle"]
        if muzzles != [shift + muzzle]:
            raise SystemExit(f"expected exactly one Muzzle at node {shift + muzzle}, found {muzzles}")
        if nodes[weapon].get("name") != "Weapon_weapon" or (shift + muzzle) not in nodes[weapon].get("children", []):
            raise SystemExit("merged Muzzle is not a child of merged Weapon_weapon")
    for clip in model.doc.get("animations", []):
        for channel in clip.get("channels", []):
            target = channel.get("target", {})
            index = target.get("node")
            if isinstance(index, int) and not (0 <= index < len(nodes)):
                raise SystemExit(f"animation target node {index} out of range after assembly")

    if mapped_names:
        print("slot %d: %s mapping: %s" % (args.slot, armature or "gun", ", ".join(
            f"{name}{'->' + '/'.join(sorted(targets)) if targets != {name} else ''}"
            for name, targets in sorted(mapped_names.items()))))
    for item in sorted(missing_alias_targets):
        print(f"WARNING: slot {args.slot}: alias target missing on gun: {item}", file=sys.stderr)
    for name in sorted(unmatched):
        active = name in template_moving
        kind = "WARNING: unmapped ANIMATED template bone" if active else "note: unmapped inert template bone"
        print(f"{kind} {name} ({', '.join(sorted(unmatched[name]))}) has no merged counterpart on slot "
              f"{args.slot} ({armature})", file=sys.stderr)

    total = model.finish(args.out)
    clone_note = f" (+{cloned} cloned)" if cloned else ""
    print(f"{args.out.name}: {total / 1024 / 1024:.1f} MiB, {len(model.doc.get('animations', []))} clips, "
          f"hid {hidden} template mesh(es), retargeted {retargeted} channels{clone_note}, socket {args.socket}")


if __name__ == "__main__":
    sys.exit(main())
