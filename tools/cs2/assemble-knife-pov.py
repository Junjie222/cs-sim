"""Builds a first-person melee viewmodel for an armory slot from an installed knife POV rig.

The installed knife POV rigs (`source-armory/slot-12-pov.glb` is the Karambit) are the CS2 arms
rig with one knife merged under its `wpn` socket and the melee clips (`idle`, `equip`, `fire`,
`secondary`, `inspect`) baked on top. A knife swap hides the old knife, merges the packed knife in
its place under the same socket, and keeps every clip.

The melee rig differs from the gun rig:

  * clips address the knife's `weapon` / `weapon_offset` bones, not a `bolt` / `clip` / `trigger`
    firearm set; the whole knife is skinned to those bones,
  * no `Muzzle` node is wanted (the app would mount a muzzle flash on it),
  * the packed knife may carry a `NativeKnifeMotion` wrapper and clips from the export pipeline.
    Those clips are not copied: the POV template owns the animation contract.

Three.js resolves animation tracks by node *name*. A plain merge leaves the template's hidden
`Weapon_weapon` / `Weapon_weapon_offset` nodes next to the new ones, and the mixer binds to the
first match, which is the hidden copy. This assembler renames the legacy held-model subtree
(`Template_...`) before merging, so every animated name resolves to the knife that is drawn.

Usage:
  py -3 tools/cs2/assemble-knife-pov.py --slot 74 --held build/knife-stage/slot-74.glb
      --template "<Documents>/cs-sim/maps/de_mirage/source-armory/slot-12-pov.glb"
      --out build/knife-stage/slot-74-pov.glb
"""

import argparse
import copy
import json
import math
import struct
import sys
from pathlib import Path

GLB_LIMIT = 64 * 1024 ** 2
MELEE_CLIPS = ("idle", "equip", "fire", "secondary", "inspect")
REQUIRED_CLIPS = ("idle", "equip")
DEFAULT_PREFIX = "Weapon_"
LEGACY_PREFIX = "Template_"

# Texture/geometry compression extensions change the index layout in ways this merger does not
# remap. The packer writes plain, embedded PNGs, so reject only the compressed variants.
UNSUPPORTED_EXTENSIONS = {
    "KHR_draco_mesh_compression",
    "EXT_meshopt_compression",
    "KHR_meshopt_compression",
    "KHR_texture_basisu",
    "EXT_texture_webp",
    "EXT_texture_avif",
    "MSFT_texture_dds",
}


def fail(message):
    raise SystemExit(message)


def read_glb(path):
    """Reads a single-buffer GLB and returns (json document, binary chunk)."""
    path = Path(path)
    try:
        raw = path.read_bytes()
    except OSError as error:
        fail(f"Cannot read {path}: {error}")
    if len(raw) < 28:
        fail(f"Not a GLB: {path}")
    magic, version, total = struct.unpack_from("<4sII", raw, 0)
    if magic != b"glTF" or version != 2:
        fail(f"Expected a GLB v2: {path}")
    if total != len(raw):
        fail(f"GLB length mismatch: {path} header {total} bytes, file {len(raw)} bytes")
    json_length, json_type = struct.unpack_from("<I4s", raw, 12)
    if json_type != b"JSON":
        fail(f"Expected a JSON chunk first: {path}")
    json_start = 20
    json_end = json_start + json_length
    if json_end > len(raw) - 8:
        fail(f"Truncated JSON chunk: {path}")
    binary_length, binary_type = struct.unpack_from("<I4s", raw, json_end)
    if binary_type not in (b"BIN\0", b"BIN "):
        fail(f"Expected a single BIN chunk: {path}")
    binary_start = json_end + 8
    if binary_start + binary_length != len(raw):
        fail(f"Expected exactly one binary chunk: {path}")
    try:
        document = json.loads(raw[json_start:json_end])
    except json.JSONDecodeError as error:
        fail(f"Invalid GLB JSON in {path}: {error}")
    return document, bytearray(raw[binary_start:binary_start + binary_length])


class Model:
    def __init__(self, path):
        self.path = Path(path)
        self.doc, self.data = read_glb(self.path)
        self._validate_source()
        for key in ("animations", "materials", "meshes", "skins", "images", "textures", "samplers"):
            self.doc.setdefault(key, [])
        try:
            scene = self.doc["scenes"][self.doc.get("scene", 0)]
            self.roots = scene["nodes"]
        except (KeyError, IndexError):
            fail(f"{self.path.name} has no scene node list")
        if len(self.data) % 4:
            self.data.extend(b"\0" * (-len(self.data) % 4))

    def _validate_source(self):
        buffers = self.doc.get("buffers", [])
        if len(buffers) != 1:
            fail(f"{self.path.name}: expected one embedded buffer, found {len(buffers)}")
        if buffers[0].get("uri"):
            fail(f"{self.path.name}: expected an embedded buffer, found {buffers[0]['uri']!r}")
        if buffers[0].get("byteLength", 0) > len(self.data):
            fail(f"{self.path.name}: buffer needs {buffers[0]['byteLength']} bytes, chunk has {len(self.data)}")
        for index, accessor in enumerate(self.doc.get("accessors", [])):
            if "sparse" in accessor:
                fail(f"{self.path.name}: sparse accessor {index} is not supported")
            if "bufferView" in accessor and accessor["bufferView"] >= len(self.doc.get("bufferViews", [])):
                fail(f"{self.path.name}: accessor {index} refers to a missing bufferView")
        for index, image in enumerate(self.doc.get("images", [])):
            if "uri" in image:
                fail(f"{self.path.name}: image {index} is external; pack it with pack-held-model.py")
        for index, texture in enumerate(self.doc.get("textures", [])):
            if "bufferView" in texture:
                fail(f"{self.path.name}: texture {index} has an unsupported bufferView source")
        used = set(self.doc.get("extensionsRequired", [])) | set(self.doc.get("extensionsUsed", []))
        unsupported = sorted(used & UNSUPPORTED_EXTENSIONS)
        if unsupported:
            fail(f"{self.path.name}: unsupported compression extension(s): {', '.join(unsupported)}")
        for index, view in enumerate(self.doc.get("bufferViews", [])):
            if view.get("buffer", 0) != 0:
                fail(f"{self.path.name}: bufferView {index} targets a second buffer")

    def append(self, payload):
        if len(self.data) % 4:
            self.data.extend(b"\0" * (-len(self.data) % 4))
        index = len(self.doc["bufferViews"])
        self.doc["bufferViews"].append(dict(buffer=0, byteOffset=len(self.data), byteLength=len(payload)))
        self.data.extend(payload)
        if len(self.data) % 4:
            self.data.extend(b"\0" * (-len(self.data) % 4))
        return index

    def add(self, node):
        self.doc["nodes"].append(node)
        return len(self.doc["nodes"]) - 1

    def named(self, name):
        matches = [index for index, node in enumerate(self.doc["nodes"]) if node.get("name") == name]
        return matches

    def node(self, name):
        matches = self.named(name)
        if not matches:
            fail(f"{self.path.name}: missing node {name!r}")
        if len(matches) > 1:
            fail(f"{self.path.name}: node name {name!r} is not unique ({matches})")
        return matches[0]

    def merge(self, other, prefix):
        """Appends another GLB's buffer, views, accessors, images and node hierarchy."""
        document = self.doc
        fields = ["bufferViews", "accessors", "images", "samplers", "textures", "materials", "meshes", "skins", "nodes"]
        shifts = {key: len(document.setdefault(key, [])) for key in fields}
        base = len(self.data)
        if base % 4:
            self.data.extend(b"\0" * (-base % 4))
            base = len(self.data)
        self.data.extend(other.data)

        def shift_material_textures(row):
            for key, value in row.items():
                if key.endswith("Texture") and isinstance(value, dict) and "index" in value:
                    value["index"] += shifts["textures"]
                elif isinstance(value, dict):
                    shift_material_textures(value)

        for key in fields:
            for offset, item in enumerate(copy.deepcopy(other.doc.get(key, []))):
                if key == "bufferViews":
                    item["byteOffset"] = base + item.get("byteOffset", 0)
                    item["buffer"] = 0
                elif key in ("accessors", "images"):
                    if "bufferView" in item:
                        item["bufferView"] += shifts["bufferViews"]
                elif key == "textures":
                    for prop, kind in (("source", "images"), ("sampler", "samplers")):
                        if prop in item:
                            item[prop] += shifts[kind]
                elif key == "materials":
                    shift_material_textures(item)
                elif key == "meshes":
                    for primitive in item["primitives"]:
                        for name in primitive.get("attributes", {}):
                            primitive["attributes"][name] += shifts["accessors"]
                        for target in primitive.get("targets", []):
                            for name in target:
                                target[name] += shifts["accessors"]
                        for prop, kind in (("indices", "accessors"), ("material", "materials")):
                            if prop in primitive:
                                primitive[prop] += shifts[kind]
                elif key == "skins":
                    item["joints"] = [joint + shifts["nodes"] for joint in item["joints"]]
                    for prop, kind in (("skeleton", "nodes"), ("inverseBindMatrices", "accessors")):
                        if prop in item:
                            item[prop] += shifts[kind]
                elif key == "nodes":
                    name = item.get("name")
                    # A knife has no muzzle. Prefix every node, including a stray `Muzzle`, so the
                    # app cannot mistake a packed knife marker for a firearm muzzle.
                    item["name"] = (prefix + name) if name else f"{prefix}node_{shifts['nodes'] + offset}"
                    for prop, kind in (("mesh", "meshes"), ("skin", "skins")):
                        if prop in item:
                            item[prop] += shifts[kind]
                    if "children" in item:
                        item["children"] = [child + shifts["nodes"] for child in item["children"]]
                document[key].append(item)

        document["extensionsUsed"] = sorted(set(document.get("extensionsUsed", [])) | set(other.doc.get("extensionsUsed", [])))
        document.setdefault("extensionsRequired", [])
        document["extensionsRequired"] = sorted(set(document["extensionsRequired"]) | set(other.doc.get("extensionsRequired", [])))
        return shifts["nodes"], base

    def finish(self, path):
        if len(self.data) % 4:
            self.data.extend(b"\0" * (-len(self.data) % 4))
        self.doc["buffers"][0]["byteLength"] = len(self.data)
        metadata = json.dumps(self.doc, separators=(",", ":")).encode()
        metadata += b" " * (-len(metadata) % 4)
        total = 28 + len(metadata) + len(self.data)
        if total >= GLB_LIMIT:
            raise SystemExit(
                f"Viewmodel is {total} bytes, over the app's {GLB_LIMIT} byte gate "
                f"({total / 1024 ** 2:.1f} MiB)")
        path = Path(path)
        path.parent.mkdir(parents=True, exist_ok=True)
        with path.open("wb") as handle:
            handle.write(struct.pack("<4sIII4s", b"glTF", 2, total, len(metadata), b"JSON"))
            handle.write(metadata)
            handle.write(struct.pack("<I4s", len(self.data), b"BIN\0"))
            handle.write(self.data)
        return total


def parents_of(model):
    parents = {}
    for index, node in enumerate(model.doc["nodes"]):
        for child in node.get("children", []):
            parents.setdefault(child, []).append(index)
    return parents


def subtree(model, root):
    seen = set()
    stack = [root]
    while stack:
        index = stack.pop()
        if index in seen:
            continue
        if not isinstance(index, int) or index < 0 or index >= len(model.doc["nodes"]):
            fail(f"{model.path.name}: child index {index!r} is out of range")
        seen.add(index)
        stack.extend(model.doc["nodes"][index].get("children", []))
    return seen


def descendants(model, root):
    return subtree(model, root) - {root}


def is_inside(model, index, ancestor):
    parents = parents_of(model)
    stack = [index]
    seen = set()
    while stack:
        current = stack.pop()
        if current == ancestor:
            return True
        if current in seen:
            continue
        seen.add(current)
        stack.extend(parents.get(current, []))
    return False


def find_template_held(model, socket):
    """Finds the template's active knife root under the socket."""
    candidates = []
    for index, node in enumerate(model.doc["nodes"]):
        if node.get("name") == "Weapon_HeldModel" and is_inside(model, index, socket):
            candidates.append(index)
    if not candidates:
        for index, node in enumerate(model.doc["nodes"]):
            if node.get("name") == "Weapon_weapon" and is_inside(model, index, socket):
                candidates.append(index)
    if not candidates:
        fail(f"{model.path.name}: no Weapon_HeldModel/Weapon_weapon under the {model.doc['nodes'][socket].get('name')!r} socket")
    with_meshes = [index for index in candidates
                   if any("mesh" in model.doc["nodes"][item] for item in subtree(model, index))]
    if len(with_meshes) > 1:
        names = [model.doc["nodes"][index].get("name") for index in with_meshes]
        fail(f"{model.path.name}: ambiguous template knife roots {names}")
    if not with_meshes:
        fail(f"{model.path.name}: the template knife has no mesh to hide")
    return with_meshes[0]


def hide_meshes(model, indices):
    hidden = 0
    for index in indices:
        node = model.doc["nodes"][index]
        if "mesh" not in node:
            continue
        node.pop("mesh", None)
        node.pop("skin", None)
        hidden += 1
    return hidden


def rename_subtree(model, root, prefix):
    indices = subtree(model, root)
    named = [(index, model.doc["nodes"][index].get("name")) for index in indices]
    named = [(index, name) for index, name in named if name]
    new_names = [prefix + name for _, name in named]
    if len(set(new_names)) != len(new_names):
        fail(f"{model.path.name}: renaming the legacy knife would produce duplicate node names")
    outside_names = {node.get("name") for index, node in enumerate(model.doc["nodes"])
                     if index not in indices and node.get("name")}
    collisions = sorted(set(new_names) & outside_names)
    if collisions:
        fail(f"{model.path.name}: renaming the legacy knife would collide with {collisions[:4]}")
    for index, name in named:
        model.doc["nodes"][index]["name"] = prefix + name
    return len(named)


def detach(model, index):
    removed = 0
    for node in model.doc["nodes"]:
        children = node.get("children")
        if not isinstance(children, list) or index not in children:
            continue
        node["children"] = [child for child in children if child != index]
        removed += 1
    return removed


def validate_template(model):
    clips = [clip.get("name") for clip in model.doc["animations"]]
    missing = [name for name in REQUIRED_CLIPS if name not in clips]
    if missing:
        fail(f"{model.path.name}: template is missing required clip(s): {', '.join(missing)}")
    if not any(name in clips for name in ("fire", "secondary")):
        fail(f"{model.path.name}: template has neither a fire nor a secondary melee clip")
    for clip in model.doc["animations"]:
        if not clip.get("channels"):
            fail(f"{model.path.name}: clip {clip.get('name')!r} has no channels")
        for channel in clip["channels"]:
            target = channel.get("target", {})
            index = target.get("node")
            if not isinstance(index, int) or index < 0 or index >= len(model.doc["nodes"]):
                fail(f"{model.path.name}: clip {clip.get('name')!r} targets a missing node {index!r}")
            if channel.get("sampler") is None or channel["sampler"] >= len(clip.get("samplers", [])):
                fail(f"{model.path.name}: clip {clip.get('name')!r} has an invalid sampler")
    return clips


def validate_knife(model, held, prefix):
    nodes = model.doc["nodes"]
    name_by_index = {index: node.get("name") for index, node in enumerate(nodes)}
    held_subtree = subtree(model, held)
    weapon_matches = [index for index in held_subtree if name_by_index[index] == prefix + "weapon"]
    if len(weapon_matches) != 1:
        fail(f"{model.path.name}: expected one {prefix}weapon bone under HeldModel, found {len(weapon_matches)}")
    meshes = [index for index in held_subtree if "mesh" in nodes[index]]
    if not meshes:
        fail(f"{model.path.name}: the knife has no mesh under HeldModel")
    mesh_nodes = {index for index in held_subtree if "mesh" in nodes[index]}
    for index in mesh_nodes:
        skin_index = nodes[index].get("skin")
        if skin_index is None:
            continue
        skin = model.doc["skins"][skin_index]
        for joint in skin.get("joints", []):
            if joint not in held_subtree:
                name = name_by_index.get(joint)
                fail(f"{model.path.name}: skin joint {name!r} is outside HeldModel; the knife would not follow the socket")
    return held_subtree, meshes


def mesh_stats(model, indices):
    triangles = 0
    vertices = 0
    minimum = [math.inf] * 3
    maximum = [-math.inf] * 3
    for index in indices:
        node = model.doc["nodes"][index]
        mesh = model.doc["meshes"][node["mesh"]]
        for primitive in mesh["primitives"]:
            position = primitive["attributes"].get("POSITION")
            if position is None:
                continue
            accessor = model.doc["accessors"][position]
            vertices += accessor["count"]
            if primitive.get("indices") is not None:
                triangles += model.doc["accessors"][primitive["indices"]]["count"] // 3
            else:
                triangles += accessor["count"] // 3
            if "min" in accessor and "max" in accessor:
                minimum = [min(minimum[axis], accessor["min"][axis]) for axis in range(3)]
                maximum = [max(maximum[axis], accessor["max"][axis]) for axis in range(3)]
    if not all(math.isfinite(value) for value in minimum + maximum):
        minimum = maximum = None
    return dict(vertices=vertices, triangles=triangles,
                bounds=None if minimum is None else [minimum, maximum])


def scene_name_counts(model):
    counts = {}
    roots = model.doc["scenes"][model.doc.get("scene", 0)]["nodes"]
    stack = list(roots)
    seen = set()
    while stack:
        index = stack.pop()
        if index in seen:
            continue
        seen.add(index)
        node = model.doc["nodes"][index]
        name = node.get("name")
        if name:
            counts[name] = counts.get(name, 0) + 1
        stack.extend(node.get("children", []))
    return counts, seen


def validate_tracks(model):
    counts, scene_nodes = scene_name_counts(model)
    active = {}
    for clip in model.doc["animations"]:
        for channel in clip["channels"]:
            index = channel["target"]["node"]
            name = model.doc["nodes"][index].get("name")
            if index not in scene_nodes:
                fail(f"{model.path.name}: clip {clip.get('name')!r} targets an off-scene node {name!r}")
            if not name:
                fail(f"{model.path.name}: clip {clip.get('name')!r} targets an unnamed node")
            if counts.get(name, 0) > 1:
                fail(f"{model.path.name}: clip {clip.get('name')!r} targets the ambiguous name {name!r}")
            active.setdefault(name, []).append(clip.get("name"))
    return active


def main():
    parser = argparse.ArgumentParser(description="Swap a packed CS2 knife into an installed knife POV rig.")
    parser.add_argument("--slot", type=int, default=None, help="armory slot (reported only)")
    parser.add_argument("--held", type=Path, required=True, help="packed knife model (source-armory/slot-<n>.glb shape)")
    parser.add_argument("--template", type=Path, required=True, help="installed knife POV rig (slot-12-pov.glb shape)")
    parser.add_argument("--out", type=Path, required=True, help="output first-person GLB")
    parser.add_argument("--socket", default="wpn", help="weapon socket node (default: wpn)")
    parser.add_argument("--prefix", default=DEFAULT_PREFIX, help="prefix for merged bones (default: Weapon_)")
    parser.add_argument("--legacy-prefix", default=LEGACY_PREFIX,
                        help="rename prefix for the hidden template knife (default: Template_)")
    parser.add_argument("--report", type=Path, default=None, help="write a JSON assembly report")
    args = parser.parse_args()

    template = Model(args.template)
    knife = Model(args.held)

    socket_matches = template.named(args.socket)
    if not socket_matches:
        fail(f"{template.path.name}: missing {args.socket!r} socket")
    if len(socket_matches) > 1:
        fail(f"{template.path.name}: more than one {args.socket!r} socket")
    socket = socket_matches[0]

    clips = validate_template(template)
    held_root = find_template_held(template, socket)
    original_names = [node.get("name") for node in template.doc["nodes"]]

    legacy_nodes = subtree(template, held_root)
    hidden = hide_meshes(template, legacy_nodes)
    if hidden == 0:
        fail(f"{template.path.name}: the template knife has no mesh to hide")
    renamed_legacy = rename_subtree(template, held_root, args.legacy_prefix)

    shift, _base = template.merge(knife, args.prefix)
    held = shift + knife.node("HeldModel")
    detach(template, held)
    template.doc["nodes"][held].pop("rotation", None)
    template.doc["nodes"][held].pop("translation", None)
    if "scale" in template.doc["nodes"][held]:
        scale = template.doc["nodes"][held]["scale"]
        if any(abs(value - 1.0) > 1e-5 for value in scale):
            fail(f"{knife.path.name}: HeldModel carries a non-unit scale {scale}; packed knives are metres")
    template.doc["nodes"][socket].setdefault("children", []).append(held)

    _held_subtree, knife_meshes = validate_knife(template, held, args.prefix)
    merged_names = {}
    for index in range(shift, len(template.doc["nodes"])):
        name = template.doc["nodes"][index].get("name")
        if not name:
            continue
        if name in merged_names:
            fail(f"{knife.path.name}: duplicate merged node name {name!r}")
        merged_names[name] = index
    if args.prefix + "weapon" not in merged_names:
        fail(f"{knife.path.name}: merged knife is missing a {args.prefix}weapon bone")

    has_offset = args.prefix + "weapon_offset" in merged_names
    offset_channels = []
    for clip in template.doc["animations"]:
        for channel in clip["channels"]:
            name = original_names[channel["target"]["node"]]
            if name == args.prefix + "weapon_offset":
                offset_channels.append((clip, channel))

    synthesized_offset = False
    if not has_offset and offset_channels:
        # Source's multi-hand knives (e.g. knife_push) have no weapon_offset bone. Insert the
        # identity offset node the template animates between weapon and its children, so the
        # authored swing applies to the whole knife without moving the weapon root twice.
        weapon_index = merged_names[args.prefix + "weapon"]
        offset_index = template.add({"name": args.prefix + "weapon_offset",
                                     "children": list(template.doc["nodes"][weapon_index].get("children", []))})
        template.doc["nodes"][weapon_index]["children"] = [offset_index]
        merged_names[args.prefix + "weapon_offset"] = offset_index
        has_offset = True
        synthesized_offset = True

    retargeted = 0
    leftovers = []
    for clip in template.doc["animations"]:
        for channel in clip["channels"]:
            index = channel["target"]["node"]
            name = original_names[index]
            if name is None:
                continue
            replacement = merged_names.get(name)
            if replacement is None:
                if name.startswith(args.prefix):
                    leftovers.append((clip.get("name"), name))
                continue
            channel["target"]["node"] = replacement
            retargeted += 1

    # A channel left on a legacy bone is harmless (the legacy mesh is hidden), but naming it is
    # useful: it means the new knife lacks that bone and will not play that part of the template.
    leftover_counts = {}
    for clip_name, name in leftovers:
        leftover_counts.setdefault(name, set()).add(clip_name)

    active_tracks = validate_tracks(template)
    legacy_tracks = sorted(name for name in active_tracks if name.startswith(args.legacy_prefix))

    stats = mesh_stats(template, knife_meshes)
    total = template.finish(args.out)

    report = {
        "slot": args.slot,
        "input": {"held": str(args.held), "template": str(args.template), "heldBytes": args.held.stat().st_size if args.held.exists() else None,
                  "templateBytes": args.template.stat().st_size if args.template.exists() else None},
        "output": str(args.out),
        "bytes": total,
        "mib": round(total / 1024 ** 2, 2),
        "clips": clips,
        "hiddenTemplateMeshes": hidden,
        "renamedLegacyNodes": renamed_legacy,
        "retargetedChannels": retargeted,
        "synthesizedWeaponOffset": synthesized_offset,
        "leftoverChannels": {name: sorted(value) for name, value in sorted(leftover_counts.items())},
        "legacyTracks": legacy_tracks,
        "animatedNodes": sorted(active_tracks),
        "socket": args.socket,
        "weaponBones": sorted(name for name in merged_names if name in (
            args.prefix + "weapon", args.prefix + "weapon_offset", args.prefix + "ag1_hand_r")),
        "knifeMeshes": len(knife_meshes),
        "knifeMeshStats": stats,
    }
    if args.report:
        args.report.parent.mkdir(parents=True, exist_ok=True)
        args.report.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")

    label = f"slot {args.slot}" if args.slot is not None else args.out.name
    print(f"{label}: {total / 1024 ** 2:.2f} MiB, {len(clips)} clips ({', '.join(clips)}), "
          f"hid {hidden} template mesh(es), renamed {renamed_legacy} legacy node(s), "
          f"retargeted {retargeted} channels, socket {args.socket}")
    print(f"  knife: {stats['triangles']} triangles, {stats['vertices']} vertices, "
          f"{len(knife_meshes)} mesh(es), bounds {stats['bounds']}")
    if synthesized_offset:
        print("  no weapon_offset bone: inserted an identity offset node under the knife root")
    if leftover_counts:
        print("  unmatched weapon channels (their bones are absent from the new knife):")
        for name, clips_with_name in sorted(leftover_counts.items()):
            print(f"    {name}: {', '.join(sorted(clips_with_name))}")
    if total > GLB_LIMIT * 0.9:
        print(f"  warning: {total / 1024 ** 2:.2f} MiB is close to the {GLB_LIMIT / 1024 ** 2:.0f} MiB gate")
    return 0


if __name__ == "__main__":
    sys.exit(main())
