#!/usr/bin/env python3
"""Verify the installed source-teams/glove-<layer>.glb layers and sidecars.

Read-only: checks every installed de_* pack against the real CS2 exports, the
before-install hash snapshot (build/glove-layers-pack/before-state.json) and
the existing team / ct-hands pins. Optionally writes a JSON report.

Usage:
    python.exe tools/cs2/verify-glove-layers.py [--maps-dir <maps>] [--json <report.json>]
"""

from __future__ import annotations

import argparse
import hashlib
import json
import struct
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from library_path import maps_folder  # noqa: E402

REPO = Path(__file__).resolve().parents[2]
LAYERS = [
    ("slick", "glove_slick", "build/glove-export-extra/glove_slick/agents/models/shared/arms/glove_slick/glove_slick.glb", 52),
    ("specialist", "glove_specialist", "build/glove-export-extra/glove_specialist/agents/models/shared/arms/glove_specialist/glove_specialist.glb", 52),
    ("handwrap", "glove_handwrap", "build/glove-export-extra/glove_handwrap/agents/models/shared/arms/glove_handwrap/glove_handwrap.glb", 52),
    ("motorcycle", "glove_motorcycle", "build/glove-export-extra/glove_motorcycle/agents/models/shared/arms/glove_motorcycle/glove_motorcycle.glb", 54),
    ("bloodhound", "glove_bloodhound", "build/glove-export-extra/glove_bloodhound/agents/models/shared/arms/glove_bloodhound/glove_bloodhound.glb", 52),
    ("brokenfang", "glove_brokenfang", "build/glove-export-extra/glove_brokenfang/agents/models/shared/arms/glove_brokenfang/glove_brokenfang.glb", 52),
    ("sporty", "glove_sporty", "build/counter-strike-export/glove-export/agents/models/shared/arms/glove_sporty/glove_sporty.glb", 52),
]
PNG_MAGIC = b"\x89PNG\r\n\x1a\n"
CT_HANDS_SHA = "4680e6694e9d521c1c9dbef07de7ad325a719854bb81e7325598d038499d0e50"

failures: list[str] = []


def fail(message: str) -> None:
    failures.append(message)


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def png_info(data: bytes) -> dict:
    if data[:8] != PNG_MAGIC:
        raise ValueError("missing PNG signature")
    if data[12:16] != b"IHDR":
        raise ValueError("missing IHDR")
    width, height = struct.unpack(">II", data[16:24])
    return {"bytes": len(data), "width": width, "height": height, "sha256": sha256(data)}


def parse_glb(data: bytes):
    if len(data) < 28:
        raise ValueError("too short for a GLB")
    magic, version, declared = struct.unpack_from("<4sII", data, 0)
    if magic != b"glTF" or version != 2 or declared != len(data):
        raise ValueError(f"bad header magic={magic!r} version={version} declared={declared} actual={len(data)}")
    json_len, json_type = struct.unpack_from("<II", data, 12)
    if json_type != 0x4E4F534A or json_len % 4:
        raise ValueError("bad JSON chunk header")
    json_bytes = data[20:20 + json_len]
    bin_at = 20 + json_len
    bin_len, bin_type = struct.unpack_from("<II", data, bin_at)
    if bin_type != 0x004E4942:
        raise ValueError("bad BIN chunk header")
    if bin_at + 8 + bin_len != len(data):
        raise ValueError("BIN chunk does not end at file end")
    doc = json.loads(json_bytes)
    return {
        "magic": magic.decode(), "version": version, "declaredLength": declared, "actualLength": len(data),
        "jsonLength": json_len, "binLength": bin_len, "doc": doc,
        "json": json_bytes, "bin": data[bin_at + 8:],
    }


def pack_expected(source_path: Path) -> dict:
    """Independent Python re-implementation of the install-gloves.mjs packing rules."""
    source_bytes = source_path.read_bytes()
    parsed = parse_glb(source_bytes)
    doc = parsed["doc"]
    parts = [parsed["bin"]]
    size = len(parsed["bin"])
    image_records = []
    for image in doc["images"]:
        uri = image.get("uri")
        if not uri:
            continue
        png = (source_path.parent / uri).read_bytes()
        info = png_info(png)
        image["bufferView"] = len(doc["bufferViews"])
        doc["bufferViews"].append({"buffer": 0, "byteOffset": size, "byteLength": len(png)})
        del image["uri"]
        image["mimeType"] = "image/png"
        pad = (-len(png)) % 4
        parts.append(png)
        if pad:
            parts.append(b"\0" * pad)
        size += len(png) + pad
        info["uri"] = uri
        info["name"] = image.get("name")
        image_records.append(info)
    doc["buffers"][0]["byteLength"] = size
    bin_bytes = b"".join(parts)
    # JSON text is deliberately not re-serialized here: Node and Python format
    # floats differently (e.g. 6.0832e-8 vs 6.0832e-08), so the verifier compares
    # the parsed JSON document and the exact BIN bytes/lengths instead.
    return {
        "sourceSha256": sha256(source_bytes), "sourceBytes": len(source_bytes),
        "doc": doc, "bin": parsed["bin"], "expectedBin": bin_bytes, "images": image_records,
    }


def verify_packed_structure(layer: str, glove: str, expected_joints: int, data: bytes, source_doc: dict, source_bin: bytes, source_images: list[dict]) -> dict:
    try:
        parsed = parse_glb(data)
    except Exception as error:  # noqa: BLE001
        fail(f"{layer}: unreadable installed GLB: {error}")
        return {}
    doc, binary = parsed["doc"], parsed["bin"]
    if doc["buffers"][0]["byteLength"] != len(binary):
        fail(f"{layer}: buffer byteLength {doc['buffers'][0]['byteLength']} != BIN {len(binary)}")
    if binary[:len(source_bin)] != source_bin:
        fail(f"{layer}: geometry/animation BIN prefix differs from the source export")
    # Scene: both the third-person worldmodel and first-person viewmodel, same nodes/skeleton as the source export.
    source_scene_names = [source_doc["nodes"][i].get("name") for i in source_doc["scenes"][0]["nodes"]]
    scene_names = [doc["nodes"][i]["name"] for i in doc["scenes"][0]["nodes"]]
    if scene_names != source_scene_names:
        fail(f"{layer}: scene nodes {scene_names} differ from source export {source_scene_names}")
    for part in ("worldmodel", "viewmodel"):
        if f"{glove}.{part}" not in scene_names:
            fail(f"{layer}: {part} node missing from scene")
    mesh_names = [mesh.get("name") for mesh in doc["meshes"]]
    if mesh_names != [mesh.get("name") for mesh in source_doc["meshes"]]:
        fail(f"{layer}: mesh list changed: {mesh_names}")
    material_names = [material.get("name") for material in doc["materials"]]
    for name in (f"{glove}_left", f"{glove}_right", "bare_arm_133"):
        if name not in material_names:
            fail(f"{layer}: material {name} missing")
    part_materials = {}
    primitive_materials = []
    for part in ("worldmodel", "viewmodel"):
        node_index = next((i for i, n in enumerate(doc["nodes"]) if n.get("name") == f"{glove}.{part}"), None)
        if node_index is None or "mesh" not in doc["nodes"][node_index]:
            fail(f"{layer}: {part} node has no mesh")
            continue
        part_mesh = doc["meshes"][doc["nodes"][node_index]["mesh"]]
        if part_mesh.get("name") != f"{glove}.{part}":
            fail(f"{layer}: {part} mesh name {part_mesh.get('name')!r}")
        names = []
        for primitive in part_mesh["primitives"]:
            for attribute in ("POSITION", "NORMAL", "TEXCOORD_0", "JOINTS_0", "WEIGHTS_0"):
                if attribute not in primitive["attributes"]:
                    fail(f"{layer}: {part} primitive missing {attribute}")
            if "material" not in primitive:
                fail(f"{layer}: {part} primitive has no material")
            else:
                names.append(material_names[primitive["material"]])
        part_materials[part] = names
        if {f"{glove}_left", f"{glove}_right"} - set(names):
            fail(f"{layer}: {part} primitive materials {names}")
        if part == "viewmodel":
            primitive_materials = names
            if set(names) != {f"{glove}_left", f"{glove}_right", "bare_arm_133"}:
                fail(f"{layer}: viewmodel primitive materials {names}")
        if not set(names) <= {f"{glove}_left", f"{glove}_right", "bare_arm_133"}:
            fail(f"{layer}: {part} has unexpected materials {names}")
    # Skeleton matches the source export's arms rig.
    source_joint_names = [source_doc["nodes"][i].get("name") for i in source_doc["skins"][0]["joints"]]
    joint_names = [doc["nodes"][i].get("name") for i in doc["skins"][0]["joints"]]
    if joint_names != source_joint_names or len(joint_names) != expected_joints:
        fail(f"{layer}: skeleton joints differ from source export ({len(joint_names)} vs {expected_joints})")
    if "skeleton" in doc["skins"][0]:
        skel_name = doc["nodes"][doc["skins"][0]["skeleton"]].get("name")
    else:
        skel_name = None
    # Every image is an embedded PNG equal to the exported PNG on disk.
    image_report = []
    if len(doc["images"]) != len(source_images):
        fail(f"{layer}: image count {len(doc['images'])} != source {len(source_images)}")
    for index, (image, src) in enumerate(zip(doc["images"], source_images)):
        if "uri" in image:
            fail(f"{layer}: image {index} still has a uri")
        if image.get("mimeType") != "image/png":
            fail(f"{layer}: image {index} mimeType {image.get('mimeType')!r}")
        view = doc["bufferViews"][image["bufferView"]]
        offset = view.get("byteOffset", 0)
        embedded = binary[offset:offset + view["byteLength"]]
        info = png_info(embedded)
        if info["sha256"] != src["sha256"] or info["bytes"] != src["bytes"]:
            fail(f"{layer}: embedded image {image.get('name')} differs from {src['uri']}")
        if (info["width"], info["height"]) != (src["width"], src["height"]):
            fail(f"{layer}: image dimensions differ for {src['uri']}")
        image_report.append({
            "name": image.get("name"), "source": src["uri"], "pngBytes": info["bytes"],
            "width": info["width"], "height": info["height"], "sha256": info["sha256"],
        })
    # All bufferViews stay inside the BIN chunk.
    for i, view in enumerate(doc["bufferViews"]):
        if view.get("buffer") != 0 or view.get("byteOffset", 0) + view["byteLength"] > len(binary):
            fail(f"{layer}: bufferView {i} out of bounds")
    return {
        "glbBytes": len(data), "sha256": sha256(data), "header": {
            "magic": parsed["magic"], "version": parsed["version"], "declaredLength": parsed["declaredLength"],
            "jsonLength": parsed["jsonLength"], "binLength": parsed["binLength"], "fileBytes": parsed["actualLength"],
        },
        "sceneNodes": scene_names, "allNodeCount": len(doc["nodes"]), "meshes": mesh_names, "materials": material_names,
        "viewmodelPrimitiveMaterials": part_materials.get("viewmodel", []),
        "worldmodelPrimitiveMaterials": part_materials.get("worldmodel", []),
        "skinJoints": len(joint_names), "skinSkeleton": skel_name, "images": image_report,
    }


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--maps-dir", type=Path, default=maps_folder())
    parser.add_argument("--json", type=Path)
    args = parser.parse_args()
    maps = args.maps_dir
    before_path = REPO / "build" / "glove-layers-pack" / "before-state.json"
    before = json.loads(before_path.read_text(encoding="utf-8"))["maps"] if before_path.exists() else None
    if before is None:
        fail(f"missing before snapshot {before_path}")

    expected = {}
    for layer, glove, relative, expected_joints in LAYERS:
        source = REPO / relative
        if not source.is_file():
            fail(f"{layer}: source export missing {relative}")
            continue
        packed = pack_expected(source)
        expected[layer] = {"glove": glove, "relative": relative, "expectedJoints": expected_joints, **packed}

    packs = sorted(d for d in maps.iterdir() if d.is_dir() and d.name.startswith("de_") and (d / "source-teams" / "ct.glb").is_file())
    report = {"mapsDir": str(maps), "packs": {}, "layers": {}, "failures": failures}
    if len(packs) != 9:
        fail(f"expected 9 installed de_* packs with source-teams/ct.glb, found {len(packs)}")

    for layer, item in expected.items():
        layer_summary = {
            "glove": item["glove"], "source": item["relative"], "sourceBytes": item["sourceBytes"],
            "sourceSha256": item["sourceSha256"], "expectedBinBytes": len(item["expectedBin"]),
        }
        report["layers"][layer] = layer_summary

    for pack in packs:
        teams = pack / "source-teams"
        manifest_path = pack / "map-manifest.json"
        entry = {"layers": {}, "filesAdded": [], "filesChangedOrRemoved": [], "postSnapshotChanges": []}
        manifest = json.loads(manifest_path.read_text(encoding="utf-8-sig")) if manifest_path.is_file() else {}
        # Existing team pins from the manifest.
        for team in ("t", "ct"):
            pin = (manifest.get("teamModels") or {}).get(team)
            if pin:
                target = pack / pin["file"]
                actual = sha256(target.read_bytes()) if target.is_file() else None
                entry[f"team_{team}"] = {"file": pin["file"], "pin": pin["sha256"], "actual": actual, "match": actual == pin["sha256"]}
                if actual != pin["sha256"]:
                    fail(f"{pack.name}: {pin['file']} does not match manifest pin")
        hands = teams / "ct-hands.glb"
        hands_json = teams / "ct-hands.json"
        hands_actual = sha256(hands.read_bytes()) if hands.is_file() else None
        hands_pin = json.loads(hands_json.read_text(encoding="utf-8")).get("sha256") if hands_json.is_file() else None
        entry["ctHands"] = {"actual": hands_actual, "sidecarSha256": hands_pin, "expected": CT_HANDS_SHA,
                            "match": hands_actual == hands_pin == CT_HANDS_SHA and hands_actual == CT_HANDS_SHA}
        if not entry["ctHands"]["match"]:
            fail(f"{pack.name}: ct-hands layer changed or unpinned")

        # Only the seven layers may carry a glove-*.glb sidecar pair.
        glove_files = sorted(p.name for p in teams.iterdir() if p.name.startswith("glove-"))
        expected_names = sorted(name for layer in expected for name in (f"glove-{layer}.glb", f"glove-{layer}.json"))
        if glove_files != expected_names:
            fail(f"{pack.name}: unexpected glove-* file set: {glove_files}")
        for layer, item in expected.items():
            glb_rel = f"source-teams/glove-{layer}.glb"
            json_rel = f"source-teams/glove-{layer}.json"
            glb_path, json_path = pack / glb_rel, pack / json_rel
            if not glb_path.is_file() or not json_path.is_file():
                fail(f"{pack.name}/{layer}: missing GLB or sidecar")
                continue
            glb_bytes = glb_path.read_bytes()
            sidecar_raw = json_path.read_bytes()
            if len(sidecar_raw) > 1024:
                fail(f"{pack.name}/{layer}: sidecar exceeds 1024 bytes")
            try:
                sidecar = json.loads(sidecar_raw.decode("utf-8"))
            except Exception as error:  # noqa: BLE001
                fail(f"{pack.name}/{layer}: unreadable sidecar: {error}")
                continue
            if set(sidecar) != {"file", "sha256"} or sidecar.get("file") != glb_rel:
                fail(f"{pack.name}/{layer}: sidecar shape wrong: {sidecar}")
            if not isinstance(sidecar.get("sha256"), str) or len(sidecar["sha256"]) != 64 or any(c not in "0123456789abcdef" for c in sidecar["sha256"]):
                fail(f"{pack.name}/{layer}: sidecar sha256 is not 64 lowercase hex")
            actual_sha = sha256(glb_bytes)
            if actual_sha != sidecar.get("sha256"):
                fail(f"{pack.name}/{layer}: installed GLB hash != sidecar pin")
            try:
                installed = parse_glb(glb_bytes)
            except Exception as error:  # noqa: BLE001
                fail(f"{pack.name}/{layer}: unreadable installed GLB: {error}")
                installed = None
            if installed is not None:
                if installed["bin"] != item["expectedBin"]:
                    fail(f"{pack.name}/{layer}: installed BIN bytes differ from source BIN + exported PNGs")
                if installed["doc"] != item["doc"]:
                    fail(f"{pack.name}/{layer}: installed JSON document differs from the source transform")
                if installed["binLength"] != len(item["expectedBin"]):
                    fail(f"{pack.name}/{layer}: BIN chunk length {installed['binLength']} != expected {len(item['expectedBin'])}")
                if len(glb_bytes) != 28 + installed["jsonLength"] + installed["binLength"]:
                    fail(f"{pack.name}/{layer}: GLB size does not equal header + JSON chunk + BIN chunk")
            layer_entry = {"sidecarBytes": len(sidecar_raw), "sidecar": sidecar, "glbBytes": len(glb_bytes), "glbSha256": actual_sha}
            if layer == "slick" or pack.name == "de_mirage":
                layer_entry.update(verify_packed_structure(layer, item["glove"], item["expectedJoints"], glb_bytes, item["doc"], item["bin"], item["images"]))
            entry["layers"][layer] = layer_entry

        # Snapshot delta: only the 14 layer files may be added; ct-hands and the
        # before-animation backups must stay byte-identical to the pre-install
        # snapshot. Team rigs and map-manifest.json can legitimately advance in
        # later waves (team animations, parity work) as long as the current
        # teamModels pins match the current ct.glb/t.glb bytes checked above.
        allowed_drift = {"map-manifest.json", "source-teams/ct.glb", "source-teams/t.glb"}
        if before is not None:
            prior = before.get(pack.name, {})
            current = {"map-manifest.json": sha256(manifest_path.read_bytes())} if manifest_path.is_file() else {}
            for p in teams.iterdir():
                if p.is_file():
                    current["source-teams/" + p.name] = sha256(p.read_bytes())
            for key, digest in prior.items():
                if current.get(key) != digest:
                    if key in allowed_drift:
                        entry["postSnapshotChanges"].append(key)
                    else:
                        entry["filesChangedOrRemoved"].append(key)
                        fail(f"{pack.name}: immutable pre-existing {key} changed")
            added = sorted(set(current) - set(prior))
            entry["filesAdded"] = added
            if len(added) != 14 or any(not (name.startswith("source-teams/glove-") and (name.endswith(".glb") or name.endswith(".json"))) for name in added):
                fail(f"{pack.name}: unexpected added files {added}")
        report["packs"][pack.name] = entry
        print(f"{pack.name}: layers={len(entry['layers'])}/{len(expected)} ct-hands={entry['ctHands']['actual'][:12]} "
              f"team ct/t match={entry.get('team_ct',{}).get('match')}/{entry.get('team_t',{}).get('match')} added={len(entry['filesAdded'])} "
              f"post-snapshot team/manifest updates={len(entry['postSnapshotChanges'])}")

    report["ok"] = not failures
    if args.json:
        args.json.parent.mkdir(parents=True, exist_ok=True)
        args.json.write_text(json.dumps(report, indent=2), encoding="utf-8")
    if failures:
        print("FAILURES:")
        for message in failures:
            print(" -", message)
        return 1
    print(f"OK: {len(packs)} packs x {len(expected)} glove layers verified; ct-hands unchanged; ct/t match current manifest pins; "
          f"post-snapshot team/manifest updates={sum(len(p.get('postSnapshotChanges', [])) for p in report['packs'].values())}")
    for layer, summary in report["layers"].items():
        installed = next(iter(report["packs"].values()))["layers"].get(layer, {})
        print(f"  {layer}: {installed.get('glbBytes')} bytes sha256={installed.get('glbSha256')}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
