"""Packs the exported CS2 knives into melee armory held models (`weapon-stage/slot-<n>.glb`).

Slots 74-90 of `src/prepared-catalog.cjs` are the CS2 knives. Their Source 2 exports differ from
the guns in three ways the shared packer already understands:

  * the whole blade is the `.body_legacy` mesh, so legacy meshes have to be kept (a gun export
    carries a separate HD body the app draws instead),
  * melee models never get a `Muzzle` node,
  * the held pose is the `weapon` bone origin (0, 0.0127, 0), which the packer turns into the
    `HeldModel` offset (0, -0.0127, 0) used by the installed M9 Bayonet (slot 33) and default knife
    (slot 34), rather than a measured barrel front.

So this tool owns the knife roster and the melee pose, and reuses `pack-held-model.py` for the
texture pruning, downsampling, PNG embedding and the 64 MiB gate:

  py -3 tools/cs2/pack-knife-model.py [--export <weapon-export-raw>] [--stage <weapon-stage>]
      [--max-texture 1024] [--only 74,90]

Every requested slot is packed even when its stage file already exists, so a rerun is deterministic
and does not depend on file timestamps.
"""

import argparse
import json
import struct
import subprocess
import sys
from pathlib import Path

# slot, display name, export folder under weapons/models/knife
KNIVES = [
    (74, "Bayonet", "bayonet"),
    (75, "Flip Knife", "flip"),
    (76, "Gut Knife", "gut"),
    (77, "Huntsman Knife", "tactical"),
    (78, "Falchion Knife", "falchion"),
    (79, "Bowie Knife", "bowie"),
    (80, "Shadow Daggers", "push"),
    (81, "Ursus Knife", "ursus"),
    (82, "Navaja Knife", "navaja"),
    (83, "Stiletto Knife", "stiletto"),
    (84, "Talon Knife", "talon"),
    (85, "Classic Knife", "css"),
    (86, "Paracord Knife", "cord"),
    (87, "Survival Knife", "canis"),
    (88, "Nomad Knife", "outdoor"),
    (89, "Skeleton Knife", "skeleton"),
    (90, "Kukri Knife", "kukri"),
]

GLB_LIMIT = 64 * 1024 ** 2


def read_glb_json(path):
    """Return the JSON chunk of a GLB v2, validating its header and single binary buffer."""
    raw = path.read_bytes()
    if raw[:4] != b"glTF" or struct.unpack_from("<I", raw, 4)[0] != 2:
        raise ValueError(f"not a GLB v2: {path}")
    total = struct.unpack_from("<I", raw, 8)[0]
    if total != len(raw):
        raise ValueError(f"GLB length mismatch: {path}")
    json_end = 20 + struct.unpack_from("<I", raw, 12)[0]
    doc = json.loads(raw[20:json_end])
    bin_size = struct.unpack_from("<I", raw, json_end)[0]
    if raw[json_end + 4:json_end + 8] != b"BIN\0" or json_end + 8 + bin_size != len(raw):
        raise ValueError(f"expected a single binary buffer: {path}")
    return doc


def knife_grip(export):
    """The melee grip is the `weapon` bone origin; the packer negates Y for the HeldModel node."""
    doc = read_glb_json(export)
    weapon = next((node for node in doc.get("nodes", []) if node.get("name") == "weapon"), None)
    if weapon is None or "translation" not in weapon:
        raise ValueError("export has no positioned `weapon` bone to take the grip from")
    # Export transforms carry float noise (a few 1e-7 m); snap it so every knife gets the same
    # clean melee pose the installed M9/karambit models use.
    return [0.0 if abs(value) < 1e-4 else round(float(value), 6) for value in weapon["translation"]]


def validate_packed(target, grip):
    """Check the wrapper the app looks for, the mesh it draws, and the embedded textures."""
    size = target.stat().st_size
    if size >= GLB_LIMIT:
        raise ValueError(f"{size} bytes is over the app's {GLB_LIMIT} byte gate")
    doc = read_glb_json(target)
    held = next(((index, node) for index, node in enumerate(doc.get("nodes", []))
                 if node.get("name") == "HeldModel"), None)
    if held is None:
        raise ValueError("missing HeldModel wrapper")
    held_index, held = held
    if doc["scenes"][doc.get("scene", 0)]["nodes"] != [held_index]:
        raise ValueError("HeldModel is not the scene root")
    expected = [grip[0], -grip[1], grip[2]]
    actual = held.get("translation", [0.0, 0.0, 0.0])
    if any(abs(a - b) > 1e-5 for a, b in zip(actual, expected)):
        raise ValueError(f"HeldModel translation {actual} != {expected}")
    if any(abs(a - b) > 1e-6 for a, b in zip(held.get("rotation", [0, 0, 0, 1]), [0, 1, 0, 0])):
        raise ValueError(f"HeldModel rotation {held.get('rotation')} is not the 180-degree Y flip")
    if any(node.get("name") == "Muzzle" for node in doc.get("nodes", [])):
        raise ValueError("knife export must not carry a Muzzle node")
    meshes = [doc["meshes"][node["mesh"]] for node in doc.get("nodes", []) if "mesh" in node]
    if not meshes or not any(mesh.get("name", "").endswith(".body_legacy") for mesh in meshes):
        raise ValueError("no .body_legacy mesh survived")
    if not any(doc["accessors"][primitive["attributes"]["POSITION"]]["count"]
               for mesh in meshes for primitive in mesh["primitives"]):
        raise ValueError("the packed mesh has no vertices")
    for image in doc.get("images", []):
        if image.get("uri") or image.get("mimeType") != "image/png" or "bufferView" not in image:
            raise ValueError(f"image {image.get('name')!r} is not an embedded PNG")
        if not doc["bufferViews"][image["bufferView"]]["byteLength"]:
            raise ValueError(f"image {image.get('name')!r} has an empty buffer view")
    return {"images": len(doc.get("images", [])), "meshes": len(meshes)}


def main():
    root = Path(__file__).resolve().parent.parent.parent
    parser = argparse.ArgumentParser()
    parser.add_argument("--export", type=Path, default=root / "build/counter-strike-export/weapon-export-raw")
    parser.add_argument("--stage", type=Path, default=root / "build/counter-strike-export/weapon-stage")
    parser.add_argument("--max-texture", type=int, default=1024)
    parser.add_argument("--only", default="")
    args = parser.parse_args()

    only = {int(value) for value in args.only.split(",") if value.strip()}
    known = {slot for slot, _, _ in KNIVES}
    unknown = sorted(only - known)
    if unknown:
        parser.error(f"slot(s) {','.join(str(slot) for slot in unknown)} are not in the knife roster")
    packer = Path(__file__).resolve().parent / "pack-held-model.py"
    args.stage.mkdir(parents=True, exist_ok=True)

    built = []
    failed = []
    for slot, name, folder in KNIVES:
        if only and slot not in only:
            continue
        source = args.export / "weapons/models/knife" / f"knife_{folder}" / f"weapon_knife_{folder}.glb"
        if not source.is_file():
            failed.append((slot, name, f"missing export {source}"))
            continue
        try:
            grip = knife_grip(source)
        except ValueError as error:
            failed.append((slot, name, str(error)))
            continue
        target = args.stage / f"slot-{slot}.glb"
        command = [sys.executable, str(packer), str(source), str(target),
                   "--no-muzzle", "--keep-legacy",
                   "--grip", ",".join(f"{value:.9f}" for value in grip),
                   "--max-texture", str(args.max_texture)]
        result = subprocess.run(command, capture_output=True, text=True, errors='replace')
        if result.returncode != 0:
            detail = (result.stderr or result.stdout).strip().splitlines()
            failed.append((slot, name, detail[-1] if detail else "packer failed"))
            continue
        try:
            summary = validate_packed(target, grip)
        except (ValueError, KeyError, IndexError, json.JSONDecodeError) as error:
            target.unlink(missing_ok=True)
            failed.append((slot, name, f"packed file failed its check: {error}"))
            continue
        size = target.stat().st_size
        built.append((slot, name, target, size, summary))
        print(f"slot {slot:2d} {name}: {size / 1024 / 1024:.2f} MiB, "
              f"{summary['images']} embedded texture(s), grip {[round(value, 4) for value in grip]}")

    print(f"packed {len(built)} knife(s), {len(failed)} failed")
    for slot, name, reason in failed:
        print(f"  FAILED slot {slot} {name}: {reason}")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
