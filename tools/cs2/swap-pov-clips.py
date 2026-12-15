"""Builds a first-person viewmodel that plays the weapon's own CS2 viewmodel clips.

Variant of `assemble-weapon-pov.py`. The template POV rig (for example the AK-47
`slot-0-pov.glb`) is the CS2 arms rig with one weapon merged under its `wpn` socket and Valve's
generic clips baked on top. This tool swaps the gun exactly like the base assembler, then *removes*
those template clips and imports the new weapon's own viewmodel clips (`draw`, `idle`, `shoot1`,
`reload`, `lookat01`) from the extracted CS2 clip set. Channels are retargeted by bone name onto
the merged weapon bones, so the bolt, magazine, trigger and hands animate for this weapon instead
of borrowing another gun's motion.

The clips are the DMX files Source2Viewer writes when it decompiles a `vnmclip_c`. Decode them once
per weapon from the local CS2 files (nothing is downloaded):

  Source2Viewer-CLI.exe -i <csgo folder> --recursive_vpk \
      -f animation/anims/viewmodel/rifle/rifle_m4a4/ -o build/counter-strike-export/m4a4-clips -d

That writes `phase2/animation/anims/viewmodel/rifle/rifle_m4a4/<group>/dmx/<clip>.dmx`. Pass the
export root as `--clips` and either let the tool infer the weapon suffix from the available stems
or name it with `--weapon m4a4`.

Retarget convention (matches the baked template clips that `assemble-mirage-rigs.py` writes):

  * The gun's skeleton is merged with the `Weapon_` prefix, so `weapon` -> `Weapon_weapon`,
    `weapon_offset` -> `Weapon_weapon_offset`, `bolt` -> `Weapon_bolt`, `clip` -> `Weapon_clip`,
    `trigger` -> `Weapon_trigger`, and the arms / `wpn` socket keep their names.
  * The weapon-root channels matter: the held model carries a bind-space offset on `weapon` /
    `weapon_offset`, while the DMX clip keys the weapon skeleton root at zero. Applying the native
    zero keys cancels the bind offset and mounts the gun on the `wpn` socket; leaving the offset in
    place floats the gun above the hands.
  * `root_motion` is not keyed (the pelvis / `wpn` carries the motion), `econ` has no node, and the
    `Muzzle` placement is owned by the assembler.
  * positions: DMX inches * 0.0254 -> metres, no axis swap; rotations: DMX quaternion (x, y, z, w),
    normalised, hemisphere-continuous, no axis swap.
  * samples with t < 0 are dropped, times start at zero, LINEAR interpolation, constant tracks are
    collapsed to two keys. A one-frame source (the M4A4 idle pose) gets a 2-key 1/30 s clip because
    the app ignores zero-duration clips.

Template clips are replaced, not kept. The old hidden template weapon subtree is renamed from
`Weapon_*` to `Template_Weapon_*` before the merge so every animated `Weapon_*` name resolves to
the drawn gun at runtime (Three.js binds animation tracks by node name, not node index).

`--profile knife` uses the melee clip contract instead of the firearm one. It maps the five CS2
knife stems onto the app's action names:

  draw_<suffix>        -> equip
  idle1_<suffix>       -> idle
  light_hit1_<suffix>  -> fire
  heavy_hit1_<suffix>  -> secondary   (falls back to heavy_backstab_<suffix>)
  lookat01_<suffix>    -> inspect

The template is an installed knife POV rig (the Karambit `slot-12-pov.glb`): its clips are removed
and each knife's own clips drive the arms, `wpn` socket and knife bones. The knife clips author the
swing on `wpn` / `wpnHand_*` rather than a firearm bolt, so the moving-part check is profile-aware.
Navaja is the documented suffix exception: CS2 ships no `heavy_hit1_navaja`, so its `secondary`
comes from `heavy_backstab_navaja` (same knife folder). Blade bones (`blade`) and Shadow Daggers'
multi-hand bones (`weapon_hand_l` / `weapon_hand_r` / `weapon_l` / `weapon_r`) are imported from
the decoded clips too, rather than being left on hidden template nodes.

Usage:
  py -3 tools/cs2/swap-pov-clips.py --slot 51 \
      --held build/counter-strike-export/weapon-stage/slot-51.glb \
      --template "<Documents>/cs-sim/maps/de_mirage/source-armory/slot-0-pov.glb" \
      --clips build/counter-strike-export/m4a4-clips --weapon m4a4 \
      --out build/counter-strike-export/weapon-stage/slot-51-pov-clips.glb

  py -3 tools/cs2/swap-pov-clips.py --profile knife --slot 82 \
      --held build/counter-strike-export/weapon-stage/slot-82.glb \
      --template "<Documents>/cs-sim/maps/de_mirage/source-armory/slot-12-pov.glb" \
      --clips build/counter-strike-export/knife-clips --weapon navaja \
      --out build/counter-strike-export/weapon-stage/slot-82-pov-clips.glb

Nothing is installed into the packs; that is a separate, explicit step.
"""

import argparse
import importlib.util
import json
import struct
import sys
from pathlib import Path

import numpy as np

INCH = 0.0254
FPS_FALLBACK = 1 / 30
GLB_LIMIT = 64 * 1024 ** 2
# Runtime Muzzle frame must land on the authored muzzle point to within 0.1 mm.
MUZZLE_FRAME_TOLERANCE = 1e-4
MUZZLE_ROTATION_TOLERANCE = 1e-3

# canonical clip name -> candidate source stem prefixes, loop flag
CLIP_SPECS = {
    "gun": (
        # G3SG1 and M249 name their idle `idle1_*`; Dual Berettas ship per-hand shots and no `shoot1`.
        ("idle", ("idle", "idle1"), True),
        ("equip", ("draw",), False),
        ("fire", ("shoot1", "shoot", "shoot_right1", "shoot_left1"), False),
        ("reload", ("reload",), False),
        ("inspect", ("lookat01", "lookat"), False),
    ),
    # Melee clips name the swing `light_hit1` / `heavy_hit1`; the app calls those fire / secondary.
    "knife": (
        ("idle", ("idle1",), True),
        ("equip", ("draw",), False),
        ("fire", ("light_hit1",), False),
        ("secondary", ("heavy_hit1", "heavy_backstab"), False),
        ("inspect", ("lookat01",), False),
    ),
}

# Stems used to infer the common suffix when --weapon is omitted.
INFER_PREFIXES = {
    "gun": ("idle", "draw", "shoot1", "lookat01"),
    "knife": ("idle1", "draw", "light_hit1", "lookat01"),
}

# Elements that are deliberately not animated. See the module docstring.
SKIP_ELEMENTS = {
    "root_motion": "not keyed; the pelvis and wpn carry the motion",
    "econ": "no matching node in the POV rig",
    "econ_l": "no matching node in the POV rig",
    "muzzle": "the assembler owns the muzzle placement",
}

# The merged weapon bones the retarget can address, per profile. Reported as evidence.
WEAPON_BONES = {
    "gun": ("weapon", "weapon_offset", "bolt", "clip", "trigger"),
    "knife": ("weapon", "weapon_offset", "ag1_hand_r", "blade",
              "weapon_hand_l", "weapon_l", "weapon_hand_r", "weapon_r"),
}

# Knife clips move the knife either through the wpn socket (arms swing) or through the knife's own
# bones (Shadow Daggers has no wpn channels and swings its multi-hand bones instead).
KNIFE_TRACKED_NODES = frozenset(f"Weapon_{name}" for name in WEAPON_BONES["knife"]) | {"wpn"}
KNIFE_EXTRA_BONES = ("Weapon_blade", "Weapon_weapon_hand_l", "Weapon_weapon_hand_r",
                     "Weapon_weapon_l", "Weapon_weapon_r")


def fail(message):
    raise SystemExit(message)


def load_base():
    path = Path(__file__).with_name("assemble-weapon-pov.py")
    if not path.is_file():
        fail(f"missing sibling assembler: {path}")
    spec = importlib.util.spec_from_file_location("assemble_weapon_pov", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def load_datamodel(addon):
    addon = Path(addon)
    if not (addon / "SourceIO").is_dir():
        fail(f"--addon does not contain SourceIO: {addon}")
    sys.path.insert(0, str(addon))
    try:
        from SourceIO.library.utils import datamodel_v2
    except Exception as error:  # pragma: no cover - depends on the addon checkout
        fail(f"cannot import SourceIO datamodel_v2 from {addon}: {error}")
    return datamodel_v2


def index_dmx(root):
    root = Path(root)
    if not root.is_dir():
        fail(f"--clips is not a directory: {root}")
    found = {}
    for path in sorted(root.rglob("*.dmx")):
        found.setdefault(path.stem, []).append(path)
    if not found:
        fail(f"no DMX files under {root}; decompile the weapon's vnmclip_c set first")
    return found


def infer_weapon(index, weapon, profile="gun"):
    if weapon:
        return weapon
    # Only the unambiguous stem families: `reload_*` also matches `reload_silent_*`, which would
    # make every real suffix look ambiguous.
    suffixes = None
    for prefix in INFER_PREFIXES[profile]:
        values = {stem[len(prefix) + 1:] for stem in index
                  if stem.startswith(prefix + "_") and len(stem) > len(prefix)}
        suffixes = values if suffixes is None else suffixes & values
        if not suffixes:
            break
    if suffixes and len(suffixes) == 1:
        return suffixes.pop()
    candidates = ", ".join(sorted(suffixes)) if suffixes else "none"
    fail(f"cannot infer the weapon clip suffix ({candidates}); pass --weapon <suffix>")


def pick_clip(index, prefix, weapon):
    for candidate in (f"{prefix}_{weapon}", prefix):
        rows = index.get(candidate, [])
        if len(rows) == 1:
            return candidate, rows[0]
        if len(rows) > 1:
            fail(f"ambiguous DMX '{candidate}.dmx': {rows}")
    return None, None


def read_dmx(datamodel_v2, path):
    """-> (fps, {element: {"position"|"orientation": (times >= 0, values)}})."""
    data = datamodel_v2.load(Path(path))
    try:
        clip = data.root["animationList"]["animations"][0]
    except (KeyError, IndexError):
        fail(f"{path.name}: no animationList/animations[0]")
    fps = float(clip["frameRate"])
    tracks = {}
    for channel in clip["channels"]:
        attribute = channel["toAttribute"]
        if attribute not in ("position", "orientation"):
            continue
        layer = channel["log"]["layers"][0]
        times = np.array([float(value) for value in layer["times"]], dtype=np.float64)
        values = np.array([[float(component) for component in row] for row in layer["values"]],
                          dtype=np.float64)
        if len(times) != len(values):
            fail(f"{path.name}: {channel['toElement'].name}.{attribute} time/value mismatch")
        keep = times >= 0
        if not keep.any():
            continue
        tracks.setdefault(channel["toElement"].name, {})[attribute] = (times[keep], values[keep])
    if not tracks:
        fail(f"{path.name}: no position/orientation channels")
    return fps, tracks


def qnormalize(values, label):
    lengths = np.linalg.norm(values, axis=1)
    if np.any(lengths < 1e-9):
        fail(f"{label}: zero-length quaternion")
    values = values / lengths[:, None]
    for index in range(1, len(values)):
        if float(values[index - 1] @ values[index]) < 0:
            values[index] = -values[index]
    return values


def is_constant(values, attribute):
    if len(values) <= 1:
        return True
    return bool(np.abs(values - values[0]).max() < 1e-6)


def dedupe_times(times, values, label):
    times32 = times.astype("<f4")
    keep = np.concatenate([[True], np.diff(times32) > 0])
    if not keep.all():
        if keep.sum() < 2:
            fail(f"{label}: fewer than two distinct keys after float32 conversion")
        times32, values = times32[keep], values[keep]
    return times32, values


class ClipBuilder:
    def __init__(self, model, view_index, blob):
        self.model = model
        self.view_index = view_index
        self.blob = blob

    def accessor(self, values, kind):
        values = np.ascontiguousarray(values, dtype="<f4")
        offset = len(self.blob)
        self.blob.extend(values.tobytes())
        self.blob.extend(b"\0" * (-len(self.blob) % 4))
        item = dict(bufferView=self.view_index, byteOffset=offset, componentType=5126,
                    count=len(values), type=kind)
        if kind == "SCALAR":
            item.update(min=[float(values[0])], max=[float(values[-1])])
        self.model.doc["accessors"].append(item)
        return len(self.model.doc["accessors"]) - 1


def add_clip(model, name, source, fps, tracks, by_name, loop):
    """Appends one glTF animation; returns a report row."""
    nodes = model.doc["nodes"]
    view_index = len(model.doc["bufferViews"])
    blob = bytearray()
    builder = ClipBuilder(model, view_index, blob)
    times_cache = {}
    animation = dict(name=name, samplers=[], channels=[])
    model.doc["animations"].append(animation)

    # The clip's own first sample time. Every track is rebased to it.
    starts = [float(t[0]) for props in tracks.values() for t, _ in props.values()]
    t0 = min(starts)
    ends = [float(t[-1]) for props in tracks.values() for t, _ in props.values()]
    duration = max(ends) - t0
    if duration <= 0:
        duration = FPS_FALLBACK

    def time_accessor(times32):
        key = times32.tobytes()
        cached = times_cache.get(key)
        if cached is None:
            cached = builder.accessor(times32, "SCALAR")
            times_cache[key] = cached
        return cached

    channels, skipped, unmapped, mapped_elements = [], [], [], []
    max_keys = 0
    source_frames = 0
    for element in sorted(tracks):
        if element in SKIP_ELEMENTS:
            skipped.append(element)
            continue
        node = by_name.get(f"Weapon_{element}")
        if node is None:
            node = by_name.get(element)
        if node is None:
            unmapped.append(element)
            continue
        mapped_elements.append(element)
        for attribute, gltf_path, kind in (("position", "translation", "VEC3"),
                                           ("orientation", "rotation", "VEC4")):
            if attribute not in tracks[element]:
                continue
            times, values = tracks[element][attribute]
            source_frames = max(source_frames, len(times))
            times = times - t0
            if attribute == "position":
                values = values * INCH
            else:
                values = qnormalize(values, f"{source}.{element}.orientation")
            constant = is_constant(values, attribute)
            if constant:
                times32 = np.array([0.0, max(duration, FPS_FALLBACK)], dtype="<f4")
                out = np.vstack([values[0], values[0]]).astype("<f4")
            else:
                times32, values = dedupe_times(times, values, f"{source}.{element}.{attribute}")
                if len(times32) < 2:
                    times32 = np.array([0.0, max(duration, FPS_FALLBACK)], dtype="<f4")
                    out = np.vstack([values[0], values[0]]).astype("<f4")
                else:
                    out = np.ascontiguousarray(values, dtype="<f4")
            if attribute == "orientation":
                out = qnormalize(out.astype(np.float64), f"{source}.{element}.orientation").astype("<f4")
            max_keys = max(max_keys, len(times32))
            channels.append(dict(sampler=len(channels),
                                 target=dict(node=node, path=gltf_path)))
            animation["samplers"].append(dict(
                input=time_accessor(times32),
                output=builder.accessor(out, kind),
                interpolation="LINEAR"))

    if not channels:
        fail(f"{source}: no channels mapped onto the POV rig")
    animation["channels"] = channels
    animation["extras"] = {"cs2": dict(
        source=source, fps=round(fps, 6), frames=source_frames,
        duration=round(duration, 6), loop=loop, group="viewmodel")}
    model.append(bytes(blob))
    report = dict(
        name=name,
        source=source,
        fps=round(fps, 6),
        duration=round(duration, 6),
        channels=len(channels),
        targets=len({channel["target"]["node"] for channel in channels}),
        elements=len({element for element in mapped_elements}),
        keys=max_keys,
        source_frames=source_frames,
        loop=loop,
        skipped=skipped,
        unmapped=unmapped,
    )
    return report


def rename_template_weapon(nodes, held_index):
    """Prefixes the hidden template weapon subtree so no animated name is ambiguous."""
    stack = [held_index]
    renamed = 0
    seen = set()
    while stack:
        index = stack.pop()
        if index in seen:
            continue
        seen.add(index)
        node = nodes[index]
        name = node.get("name")
        if name and not name.startswith("Template_"):
            node["name"] = "Template_" + name
            renamed += 1
        stack.extend(node.get("children", []))
    # The template can also carry orphan Weapon_* nodes that are not in the scene graph
    # (slot-12-pov.glb has an unreachable Weapon_NativeKnifeMotion). Rename them too so an
    # imported clip can never bind to a hidden template node instead of the merged knife.
    for index, node in enumerate(nodes):
        if index in seen:
            continue
        name = node.get("name")
        if name and name.startswith("Weapon_"):
            node["name"] = "Template_" + name
            renamed += 1
    return renamed


def muzzle_expectation(gun, base=None):
    """Authored Muzzle frame in the weapon bone bind frame.

    Uses the same full transform chain as assemble-weapon-pov.py:
    inverse(bind_weapon_in_held) * muzzle_in_held, and inv(q_weapon) * q_muzzle for rotation.
    """
    base = base or load_base()
    muzzles = [index for index, row in enumerate(gun.doc["nodes"]) if row.get("name") == "Muzzle"]
    if len(muzzles) > 1:
        fail(f"{gun.path.name}: held model has {len(muzzles)} Muzzle nodes; expected at most one")
    if not muzzles:
        return None
    muzzle = muzzles[0]
    parents = base.parent_map(gun.doc)
    held = gun.node("HeldModel")
    weapon = gun.node("weapon")
    muzzle_in_held = base.mat_apply_point(
        base.chain_matrix(gun.doc, parents, muzzle, held), [0.0, 0.0, 0.0])
    weapon_in_held = base.chain_matrix(gun.doc, parents, weapon, held)
    translation = base.mat_apply_point(base.mat_inverse(weapon_in_held), muzzle_in_held)
    rotation = None
    if "rotation" in gun.doc["nodes"][muzzle]:
        q_muzzle_held = base.chain_rotation(gun.doc, parents, muzzle, held)
        q_weapon_held = base.chain_rotation(gun.doc, parents, weapon, held)
        rotation = base.quat_mul(base.quat_inverse(q_weapon_held), q_muzzle_held)
    return dict(translation=[float(value) for value in translation], rotation=rotation)


def attach_weapon(model, gun, socket_name, base=None):
    """Merges the held model and returns (merged_start, merged_by_name, moved_muzzle)."""
    base = base or load_base()
    merged_start = len(model.doc["nodes"])
    shift = model.merge(gun, "Weapon_")
    nodes = model.doc["nodes"]
    held = shift + gun.node("HeldModel")
    root_joint = shift + gun.node("weapon")
    socket = model.node(socket_name)
    nodes[held].pop("rotation", None)
    nodes[held].pop("translation", None)
    nodes[socket].setdefault("children", []).append(held)

    frame = muzzle_expectation(gun, base)
    moved_muzzle = None
    if frame is not None:
        muzzle = next(index for index, row in enumerate(gun.doc["nodes"])
                      if row.get("name") == "Muzzle")
        gun_parents = base.parent_map(gun.doc)
        old_parent = gun_parents.get(muzzle)
        if old_parent is None:
            fail(f"{gun.path.name}: Muzzle node has no parent")
        merged_muzzle = shift + muzzle
        nodes[merged_muzzle]["translation"] = frame["translation"]
        if frame["rotation"] is not None:
            nodes[merged_muzzle]["rotation"] = frame["rotation"]
        nodes[merged_muzzle].pop("matrix", None)
        nodes[old_parent + shift].setdefault("children", []).remove(merged_muzzle)
        nodes[root_joint].setdefault("children", []).append(merged_muzzle)
        moved_muzzle = merged_muzzle

    merged_by_name = {}
    for index, node in enumerate(nodes):
        name = node.get("name")
        if name:
            merged_by_name[name] = index
    return merged_start, merged_by_name, moved_muzzle


def read_glb(path):
    raw = Path(path).read_bytes()
    if len(raw) < 28:
        fail(f"not a GLB: {path}")
    magic, version, total = struct.unpack_from("<4sII", raw, 0)
    if magic != b"glTF" or version != 2 or total != len(raw):
        fail(f"invalid GLB header: {path}")
    json_length, json_type = struct.unpack_from("<I4s", raw, 12)
    if json_type != b"JSON":
        fail(f"missing JSON chunk: {path}")
    doc = json.loads(raw[20:20 + json_length])
    offset = 20 + json_length
    binary_length, binary_type = struct.unpack_from("<I4s", raw, offset)
    if binary_type != b"BIN\0":
        fail(f"missing BIN chunk: {path}")
    return doc, bytearray(raw[offset + 8:offset + 8 + binary_length])


def gltf_accessor(doc, data, index):
    acc = doc["accessors"][index]
    view = doc["bufferViews"][acc["bufferView"]]
    start = view.get("byteOffset", 0) + acc.get("byteOffset", 0)
    components = {"SCALAR": 1, "VEC3": 3, "VEC4": 4}[acc["type"]]
    values = np.frombuffer(data, dtype="<f4", count=acc["count"] * components, offset=start)
    return values.reshape(acc["count"], components)


def scene_nodes(doc):
    try:
        roots = doc["scenes"][doc.get("scene", 0)]["nodes"]
    except (KeyError, IndexError):
        fail("GLB has no scene node list")
    reachable = set()
    stack = list(roots)
    while stack:
        index = stack.pop()
        if not isinstance(index, int) or not 0 <= index < len(doc.get("nodes", [])):
            fail(f"scene references invalid node {index!r}")
        if index in reachable:
            continue
        reachable.add(index)
        stack.extend(doc["nodes"][index].get("children", []))
    return reachable


def rotation_matrix(quat):
    x, y, z, w = quat
    return np.array([
        [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
        [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
        [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)],
    ], dtype=np.float64)


def runtime_node_matrix(node, override=None):
    """Local glTF node matrix, with an idle-clip channel value applied when present."""
    override = override or {}
    if "matrix" in node:
        if override:
            fail(f"animated matrix node {node.get('name')!r} is not supported")
        return np.array(node["matrix"], dtype=np.float64).reshape(4, 4).T
    translation = np.asarray(override.get("translation", node.get("translation", [0.0, 0.0, 0.0])),
                             dtype=np.float64)
    rotation = np.asarray(override.get("rotation", node.get("rotation", [0.0, 0.0, 0.0, 1.0])),
                          dtype=np.float64)
    length = float(np.linalg.norm(rotation))
    if length < 1e-9:
        fail(f"node {node.get('name')!r} has a zero-length rotation")
    rotation = rotation / length
    scale = np.asarray(override.get("scale", node.get("scale", [1.0, 1.0, 1.0])),
                       dtype=np.float64)
    matrix = np.eye(4, dtype=np.float64)
    matrix[:3, :3] = rotation_matrix(rotation) * scale[None, :]
    matrix[:3, 3] = translation
    return matrix


def clip_start_overrides(doc, data, clip):
    """Channel values at t=0; every clip written by add_clip starts its keys at t=0."""
    overrides = {}
    for channel in clip.get("channels", []):
        path = channel["target"].get("path")
        if path not in ("translation", "rotation", "scale"):
            continue
        node = channel["target"].get("node")
        if not isinstance(node, int) or not 0 <= node < len(doc.get("nodes", [])):
            fail(f"clip {clip.get('name')!r}: invalid runtime node {node!r}")
        sampler = clip["samplers"][channel["sampler"]]
        values = gltf_accessor(doc, data, sampler["output"])
        interpolation = sampler.get("interpolation", "LINEAR")
        row = values[1] if interpolation == "CUBICSPLINE" and len(values) > 1 else values[0]
        value = np.asarray(row, dtype=np.float64)
        if path == "rotation":
            length = float(np.linalg.norm(value))
            if length < 1e-9:
                fail(f"clip {clip.get('name')!r}: zero-length rotation key")
            value = value / length
        overrides.setdefault(node, {})[path] = value
    return overrides


def runtime_world_matrices(doc, data, clip):
    nodes = doc.get("nodes", [])
    overrides = clip_start_overrides(doc, data, clip) if clip else {}
    local = [runtime_node_matrix(node, overrides.get(index)) for index, node in enumerate(nodes)]
    world = {}

    def visit(index, parent):
        if index in world:
            return
        world[index] = parent @ local[index]
        for child in nodes[index].get("children", []):
            visit(child, world[index])

    try:
        roots = doc["scenes"][doc.get("scene", 0)]["nodes"]
    except (KeyError, IndexError):
        fail("GLB has no scene node list")
    for root in roots:
        visit(root, np.eye(4, dtype=np.float64))
    return world


def muzzle_frame_metrics(doc, data, merged_start, muzzle_expected):
    """Runtime Muzzle frame error at idle t=0, mirroring verify-pov.mjs frame_error_m."""
    nodes = doc.get("nodes", [])
    muzzles = [index for index, node in enumerate(nodes) if node.get("name") == "Muzzle"]
    if len(muzzles) > 1:
        fail(f"multiple Muzzle nodes in output: indices {muzzles}")
    if not muzzles:
        fail("output has no Muzzle node")
    muzzle = muzzles[0]
    if muzzle < merged_start:
        fail(f"Muzzle node {muzzle} is not part of the merged weapon")
    weapons = [index for index, node in enumerate(nodes) if node.get("name") == "Weapon_weapon"]
    if len(weapons) != 1:
        fail(f"expected exactly one Weapon_weapon node, found {len(weapons)}")
    weapon = weapons[0]
    if weapon < merged_start:
        fail(f"Weapon_weapon node {weapon} is not part of the merged weapon")
    helds = [index for index, node in enumerate(nodes) if node.get("name") == "Weapon_HeldModel"]
    if len(helds) != 1:
        fail(f"expected exactly one Weapon_HeldModel node, found {len(helds)}")
    held = helds[0]
    parents = {}
    for index, node in enumerate(nodes):
        for child in node.get("children", []):
            parents[child] = index
    parent = parents.get(muzzle)
    if parent != weapon:
        parent_name = nodes[parent].get("name") if parent is not None else None
        fail(f"Muzzle parent is {parent_name!r}, expected 'Weapon_weapon'")
    cursor = weapon
    while cursor != held:
        cursor = parents.get(cursor)
        if cursor is None:
            fail("Muzzle / Weapon_weapon is not under merged Weapon_HeldModel")

    if not isinstance(muzzle_expected, dict) or "translation" not in muzzle_expected:
        fail("gun profile requires the expected Muzzle frame from the held model")
    expected_translation = np.asarray(muzzle_expected["translation"], dtype=np.float64)
    if expected_translation.shape != (3,) or not np.all(np.isfinite(expected_translation)):
        fail(f"invalid expected Muzzle translation: {muzzle_expected['translation']!r}")
    idle = next((clip for clip in doc.get("animations", []) if clip.get("name") == "idle"), None)
    if idle is None:
        fail("output has no idle clip to evaluate the Muzzle runtime frame")
    world = runtime_world_matrices(doc, data, idle)
    for label, index in (("Muzzle", muzzle), ("Weapon_weapon", weapon),
                         ("Weapon_HeldModel", held)):
        if index not in world:
            fail(f"{label} node {index} is not reachable from the scene root")
    held_inverse = np.linalg.inv(world[held])
    muzzle_in_held = (held_inverse @ world[muzzle] @ np.array([0.0, 0.0, 0.0, 1.0]))[:3]
    # The rendered skinned muzzle point is jointWorld * IBM * authored_muzzle; IBM * authored
    # is the expected weapon-local translation, carried by the animated Weapon_weapon frame.
    weapon_in_held = held_inverse @ world[weapon]
    expected_in_held = weapon_in_held[:3, :3] @ expected_translation + weapon_in_held[:3, 3]
    error = float(np.linalg.norm(muzzle_in_held - expected_in_held))
    rotation_error = None
    if muzzle_expected.get("rotation") is not None:
        expected_rotation = np.asarray(muzzle_expected["rotation"], dtype=np.float64)
        expected_rotation = expected_rotation / np.linalg.norm(expected_rotation)
        actual_rotation = world[weapon][:3, :3].T @ world[muzzle][:3, :3]
        delta = rotation_matrix(expected_rotation).T @ actual_rotation
        cosine = float(np.clip((np.trace(delta) - 1.0) / 2.0, -1.0, 1.0))
        rotation_error = float(np.arccos(cosine))
    metrics = dict(
        node=muzzle,
        parent=nodes[parent].get("name"),
        expected_local=[float(value) for value in expected_translation],
        muzzle_in_held=[float(value) for value in muzzle_in_held],
        expected_in_held=[float(value) for value in expected_in_held],
        frame_error_m=error,
        rotation_error_rad=rotation_error,
        tolerance_m=MUZZLE_FRAME_TOLERANCE,
    )
    if not np.isfinite(error) or error > MUZZLE_FRAME_TOLERANCE:
        fail(f"Muzzle runtime frame error {error:.6g} m exceeds tolerance "
             f"{MUZZLE_FRAME_TOLERANCE:g} m (runtime {metrics['muzzle_in_held']}, "
             f"expected {metrics['expected_in_held']})")
    if rotation_error is not None and rotation_error > MUZZLE_ROTATION_TOLERANCE:
        fail(f"Muzzle runtime rotation error {rotation_error:.6g} rad exceeds tolerance "
             f"{MUZZLE_ROTATION_TOLERANCE:g} rad")
    return metrics


def verify(path, expected, merged_start, profile="gun", muzzle_expected=None, metrics=None):
    doc, data = read_glb(path)
    nodes = doc.get("nodes", [])
    if profile == "gun":
        muzzles = [index for index, node in enumerate(nodes) if node.get("name") == "Muzzle"]
        if len(muzzles) > 1:
            fail(f"multiple Muzzle nodes in output: indices {muzzles}")
    names = [node.get("name") for node in nodes]
    duplicates = sorted({name for name in names if name and names.count(name) > 1})
    if duplicates:
        fail(f"duplicate node names would break runtime track binding: {duplicates}")
    reachable = scene_nodes(doc)
    animations = doc.get("animations", [])
    if [clip.get("name") for clip in animations] != [row["name"] for row in expected]:
        fail(f"clip names {[clip.get('name') for clip in animations]} != "
             f"{[row['name'] for row in expected]}")
    animated = set()
    details = {}
    spans = {}
    weapon_targets = {}

    def gun_mechanism(node_name):
        if not node_name or not node_name.startswith("Weapon_"):
            return False
        if node_name in ("Weapon_weapon", "Weapon_HeldModel", "Weapon_weapon_offset"):
            return False
        # Armature root nodes are named Weapon_weapon_<model>; hands are part of the arms rig.
        if node_name.startswith("Weapon_weapon_"):
            return False
        if "_hand" in node_name or node_name.startswith("Weapon_ag"):
            return False
        return True

    for clip in animations:
        clip_name = clip.get("name")
        duration = 0.0
        targets = set()
        targets_by_name = set()
        for channel in clip["channels"]:
            node = channel["target"].get("node")
            if not isinstance(node, int) or not 0 <= node < len(nodes):
                fail(f"{clip_name}: invalid target node {node!r}")
            if node not in reachable:
                fail(f"{clip_name}: target {names[node]!r} is not in the scene graph")
            property_name = channel["target"].get("path")
            if property_name not in ("translation", "rotation", "scale"):
                fail(f"{clip_name}: unsupported target path {property_name!r}")
            targets.add(node)
            targets_by_name.add(names[node])
            animated.add(node)
            sampler = clip["samplers"][channel["sampler"]]
            times = gltf_accessor(doc, data, sampler["input"]).reshape(-1)
            values = gltf_accessor(doc, data, sampler["output"])
            if len(times) != len(values):
                fail(f"{clip_name}: input/output count mismatch")
            if len(times) < 2 or np.any(np.diff(times.astype(np.float32)) <= 0):
                fail(f"{clip_name}: times are not strictly increasing")
            if property_name == "rotation":
                lengths = np.linalg.norm(values, axis=1)
                if np.abs(lengths - 1).max() > 1e-5:
                    fail(f"{clip_name}: unnormalised quaternion")
            duration = max(duration, float(times[-1]))
            node_name = names[node]
            tracked = (profile == "knife" and node_name in KNIFE_TRACKED_NODES) or \
                      (profile == "gun" and gun_mechanism(node_name))
            if tracked and property_name in ("translation", "rotation"):
                if property_name == "translation":
                    span = float(np.abs(values - values[0]).max())
                else:
                    quats = values.astype(np.float64)
                    dots = np.clip(quats @ quats[0], -1.0, 1.0)
                    span = float(np.arccos(dots).max() * 2.0)
                key = (clip_name, node_name, property_name)
                spans[key] = max(spans.get(key, 0.0), span)
        details[clip_name] = dict(duration=duration, channels=len(clip["channels"]),
                                  targets=len(targets))
        weapon_targets[clip_name] = {name for name in targets_by_name
                                     if name and (name.startswith("Weapon_") or name == "wpn")}

    for row in expected:
        got = details[row["name"]]
        if abs(got["duration"] - row["duration"]) > 1e-3:
            fail(f"{row['name']}: duration {got['duration']} != {row['duration']}")
        if got["channels"] != row["channels"]:
            fail(f"{row['name']}: channels {got['channels']} != {row['channels']}")
        if got["targets"] != row["targets"]:
            fail(f"{row['name']}: targets {got['targets']} != {row['targets']}")

    # Every animated node must be reachable, unique and either an arm/wpn node or a merged bone.
    for node in animated:
        name = names[node]
        if node < merged_start:
            if name in ("wpn", "wpnTip", "wpnEnd", "wpnHand_L", "wpnHand_R") or \
                    (name and name.startswith(("arm", "hand", "finger", "attachHand"))):
                continue
            fail(f"unexpected template target: {name}")
        elif not name or not name.startswith("Weapon_"):
            fail(f"unexpected non-weapon merged target: {name}")

    def span(clip_name, node_name, property_name="translation"):
        return spans.get((clip_name, node_name, property_name), 0.0)

    # Evidence that the moving parts really changed.
    if profile == "gun":
        muzzle_info = muzzle_frame_metrics(doc, data, merged_start, muzzle_expected)
        if metrics is not None:
            metrics["muzzle"] = muzzle_info
        def gun_moves(clip_name, min_translation=0.002, min_rotation=0.02):
            return any(key[0] == clip_name and
                       ((key[2] == "translation" and value >= min_translation) or
                        (key[2] == "rotation" and value >= min_rotation))
                       for key, value in spans.items())

        if not gun_moves("reload", 0.005, 0.05):
            fail(f"reload does not move a weapon mechanism: {spans}")
        # Some own-clip weapons (for example XM1014) carry their draw/fire motion on the arms and
        # wpn socket while their mechanism bones only move during reload, so no fire mechanism gate.
    elif profile == "knife":
        merged_names = {names[index] for index in range(merged_start, len(nodes)) if names[index]}

        def knife_motion(clip_name, idle=False):
            wpn_t = span(clip_name, "wpn", "translation")
            wpn_r = span(clip_name, "wpn", "rotation")
            weapon_t = max((span(clip_name, name, "translation")
                            for name in KNIFE_TRACKED_NODES if name.startswith("Weapon_")), default=0.0)
            weapon_r = max((span(clip_name, name, "rotation")
                            for name in KNIFE_TRACKED_NODES if name.startswith("Weapon_")), default=0.0)
            if idle:
                return wpn_t > 1e-4 or wpn_r > 1e-3 or weapon_t > 1e-4 or weapon_r > 1e-3
            return wpn_t > 0.02 or wpn_r > 0.05 or weapon_t > 0.002 or weapon_r > 0.02

        for clip_name in ("equip", "fire", "secondary", "inspect"):
            if not knife_motion(clip_name):
                fail(f"{clip_name}: knife/wpn bones do not move: {spans}")
        if not knife_motion("idle", idle=True):
            fail(f"idle: knife/wpn bones are static: {spans}")
        for clip_name in details:
            clip_targets = weapon_targets.get(clip_name, set())
            if "Weapon_weapon" not in clip_targets:
                fail(f"{clip_name}: missing channel for Weapon_weapon")
            if "Weapon_weapon_offset" in merged_names and "Weapon_weapon_offset" not in clip_targets:
                fail(f"{clip_name}: knife has Weapon_weapon_offset but the clip does not target it")
            for extra in KNIFE_EXTRA_BONES:
                if extra in merged_names and extra not in clip_targets:
                    fail(f"{clip_name}: knife bone {extra} is present but not targeted by the clip")
    else:
        fail(f"unknown profile: {profile}")
    return doc, details, spans


def main():
    parser = argparse.ArgumentParser(description=__doc__,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--slot", type=int, required=True)
    parser.add_argument("--profile", choices=sorted(CLIP_SPECS), default="gun",
                        help="clip contract: gun (idle/equip/fire/reload/inspect) or knife "
                             "(idle/equip/fire/secondary/inspect); default: gun")
    parser.add_argument("--held", type=Path, required=True)
    parser.add_argument("--template", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--clips", type=Path, required=True)
    parser.add_argument("--weapon", help="clip suffix, e.g. m4a4 or navaja; inferred when unambiguous")
    parser.add_argument("--socket", default="wpn")
    parser.add_argument("--addon", type=Path,
                        default=Path(__file__).resolve().parents[2] / "build" /
                        "counter-strike-export" / "addon")
    parser.add_argument("--report", type=Path, help="optional JSON report path")
    parser.add_argument("--clip", action="append", default=[], metavar="ROLE=STEM",
                        help="override the source clip stem for one role, e.g. reload=reload_silent_m4a4")
    args = parser.parse_args()
    profile = args.profile
    specs = CLIP_SPECS[profile]
    clip_overrides = {}
    valid_roles = {name for name, _, _ in specs}
    for item in args.clip:
        role, sep, stem = item.partition("=")
        if not sep or role not in valid_roles or not stem:
            fail(f"invalid --clip {item!r}; expected ROLE=STEM with role in {sorted(valid_roles)}")
        clip_overrides[role] = stem

    base = load_base()
    datamodel_v2 = load_datamodel(args.addon)
    index = index_dmx(args.clips)
    weapon = infer_weapon(index, args.weapon, profile)

    model = base.Model(args.template)
    gun = base.Model(args.held)
    template_clips = len(model.doc.get("animations", []))
    if not template_clips:
        fail(f"{args.template.name}: no template clips to replace")

    # Hide the template gun, then rename its whole hidden subtree. The rename must happen before
    # the merge so the merged `Weapon_*` bones are the only nodes with those names.
    hidden = 0
    for node in model.doc["nodes"]:
        if node.get("name", "").startswith("Weapon_") and node.get("mesh") is not None:
            del node["mesh"]
            node.pop("skin", None)
            hidden += 1
    old_held = model.node("Weapon_HeldModel")
    renamed = rename_template_weapon(model.doc["nodes"], old_held)

    muzzle_expected = muzzle_expectation(gun, base) if profile == "gun" else None
    merged_start, by_name, moved_muzzle = attach_weapon(model, gun, args.socket, base)
    model.doc["animations"] = []

    rows = []
    selected = []
    for name, prefixes, loop in specs:
        source = None
        path = None
        chosen_prefix = None
        override = clip_overrides.get(name)
        if override:
            matches = index.get(override, [])
            if len(matches) != 1:
                fail(f"--clip {name}={override}: expected one DMX stem, found {len(matches)} under {args.clips}")
            source, path = override, matches[0]
        else:
            for prefix in prefixes:
                source, path = pick_clip(index, prefix, weapon)
                if path is not None:
                    chosen_prefix = prefix
                    break
        if path is None:
            fail(f"no DMX for clip {name!r} and weapon {weapon!r} under {args.clips}; "
                 f"looked for {', '.join(prefix + '_' + weapon for prefix in prefixes)}")
        fps, tracks = read_dmx(datamodel_v2, path)
        row = add_clip(model, name, source, fps, tracks, by_name, loop)
        row["fallback_from"] = (prefixes[0] if not override and chosen_prefix != prefixes[0] else None)
        if profile == "knife" and row["unmapped"]:
            fail(f"{source}: clip elements did not map onto the POV rig: {row['unmapped']}")
        if row["fallback_from"]:
            model.doc["animations"][-1]["extras"]["cs2"]["fallbackFrom"] = \
                f"{row['fallback_from']}_{weapon}"
        rows.append(row)
        selected.append((name, path, row))

    total = model.finish(args.out)
    metrics = {}
    doc, details, spans = verify(args.out, rows, merged_start, profile,
                                  muzzle_expected=muzzle_expected, metrics=metrics)

    print(f"{args.out}: {total / 1024 / 1024:.2f} MiB, {len(rows)} clips, "
          f"profile {profile}, weapon {weapon}, template {args.template.name} "
          f"({template_clips} clips replaced)")
    print(f"  hid {hidden} template mesh(es), renamed {renamed} template node(s), "
          f"merged {len(gun.doc['nodes'])} node(s), muzzle {moved_muzzle}")
    if metrics.get("muzzle"):
        muzzle_info = metrics["muzzle"]
        print(f"  Muzzle frame error {muzzle_info['frame_error_m']:.3e} m "
              f"(tolerance {MUZZLE_FRAME_TOLERANCE:g} m), expected local "
              f"[{', '.join(f'{value:.6f}' for value in muzzle_info['expected_local'])}]")
    print(f"  skipped elements per clip: "
          f"{', '.join(sorted({element for row in rows for element in row['skipped']}))}")
    print(f"  {'clip':9s} {'source':24s} {'duration':>9s} {'channels':>8s} {'targets':>7s} "
          f"{'keys':>5s} {'source fps':>10s}")
    for name, path, row in selected:
        line = (f"  {name:9s} {path.stem:24s} {row['duration']:9.4f} {row['channels']:8d} "
                f"{row['targets']:7d} {row['keys']:5d} {row['fps']:10.2f}")
        if row["source_frames"] == 1:
            line += "  (single-frame pose expanded to 2 keys)"
        if row["fallback_from"]:
            line += f"  (fallback from {row['fallback_from']}_{weapon})"
        print(line)
    for (clip, node, property_name), span in sorted(spans.items()):
        if span <= 0:
            continue
        unit = "m" if property_name == "translation" else "rad"
        print(f"  moving part {clip}.{node} ({property_name}): max span {span:.4f} {unit}")

    if args.report:
        args.report.parent.mkdir(parents=True, exist_ok=True)
        args.report.write_text(json.dumps(dict(
            output=str(args.out), slot=args.slot, profile=profile, weapon=weapon,
            template=str(args.template), held=str(args.held),
            clips_root=str(args.clips), size_bytes=total,
            template_clips_replaced=template_clips, hidden_meshes=hidden,
            renamed_template_nodes=renamed, merged_nodes=len(gun.doc["nodes"]),
            merged_start=merged_start, skipped_elements=SKIP_ELEMENTS,
            weapon_bones=list(WEAPON_BONES[profile]),
            clips=[dict(name=row["name"], source=row["source"], duration=row["duration"],
                        channels=row["channels"], targets=row["targets"], keys=row["keys"],
                        source_frames=row["source_frames"], fps=row["fps"], loop=row["loop"],
                        fallback_from=row["fallback_from"], unmapped=row["unmapped"],
                        source_path=str(path)) for name, path, row in selected],
            verified=details,
            muzzle=metrics.get("muzzle"),
            muzzle_expected=muzzle_expected,
            moving_part_spans={f"{clip}.{node}.{property_name}": round(span, 6)
                               for (clip, node, property_name), span in spans.items()},
        ), indent=2) + "\n", encoding="utf-8")
        print(f"  report: {args.report}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
