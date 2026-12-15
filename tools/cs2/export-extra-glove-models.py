"""Export and verify the six remaining CS2 glove models from the local depot.

The app already ships `glove_hardknuckle`, `glove_fingerless` and `glove_sporty`.
This tool exports the other six glove families that exist in the local CS2 depot
(`glove_slick`, `glove_specialist`, `glove_handwrap`, `glove_motorcycle`,
`glove_bloodhound`, `glove_brokenfang`) with Source2Viewer-CLI, resolving any
`pak01` archive the viewer names in `exceptions.txt` through DepotDownloader
(the same workflow as `tools/cs2/resolve-export-chunks.mjs`). It then verifies
each GLB against the existing `glove_sporty` export:

  * GLB v2 header, JSON/BIN chunk sizes and single embedded buffer,
  * 52-joint arms skeleton (node names, hierarchy, joints, inverse bind
    matrices), with extra skeleton nodes listed rather than silently ignored,
  * `glove_<x>.worldmodel` and `glove_<x>.viewmodel` meshes, the viewmodel
    skinned with POSITION/TEXCOORD_0/NORMAL/TANGENT/JOINTS_0/WEIGHTS_0,
  * the glove left/right materials plus `bare_arm_133`, their `.vmat` metadata
    and PBR texture bindings,
  * every external PNG exists, has a valid PNG header/trailer, and has the
    dimensions/sha256 recorded; shared bare-arm textures must match the sporty
    baseline byte for byte,
  * the viewmodel mesh occupies the same first-person envelope as sporty's
    viewmodel (arms to elbow, not the shorter worldmodel),
  * indices in range and every vertex weighted to a valid joint.

Nothing is installed into map packs and nothing under `src/` is touched.

Usage:
  python.exe tools/cs2/export-extra-glove-models.py
  python.exe tools/cs2/export-extra-glove-models.py --verify-only
  python.exe tools/cs2/export-extra-glove-models.py --force --only glove_slick

Outputs live under `build/glove-export-extra/`:
  <glove>/agents/models/shared/arms/<glove>/<glove>.glb + PNGs
  manifest.json          machine-readable paths, sizes, hashes, checks
  REPORT.md              short human-readable table
  extra-glove-chunks.txt archives fetched to complete the export
"""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import shutil
import struct
import subprocess
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
S2V = ROOT / "build/counter-strike-export/source2viewer-cli/Source2Viewer-CLI.exe"
DEPOT = ROOT / "build/counter-strike-export/weapon-depot2"
DOWNLOADER = ROOT / "build/counter-strike-export/depot-downloader/DepotDownloader.exe"
BASELINE = (
    ROOT
    / "build/counter-strike-export/glove-export/agents/models/shared/arms/glove_sporty/glove_sporty.glb"
)
OUT = ROOT / "build/glove-export-extra"
DEPOT_ID = "2347770"

GLOVES = [
    "glove_slick",
    "glove_specialist",
    "glove_handwrap",
    "glove_motorcycle",
    "glove_bloodhound",
    "glove_brokenfang",
]

ARM_MATERIAL = "bare_arm_133"
ARM_VMAT = "characters/models/shared/arms/bare_arms/materials/bare_arm_133.vmat"
SHADER = "csgo_character.vfx"

SHARED_ARM_IMAGES = [
    "bare_arm_133_color_psd_5b76e0cf.png",
    "bare_arm_normal_tga_c9fefc2d.png",
    "default_metal_tga_dbfb4d6e.png",
    "default_ao_tga_559f1ac6.png",
    "bare_arm_133_vmat_g_tambientocclusion_9782fd5c.png",
]

EXPECTED_ATTRS = ["POSITION", "TEXCOORD_0", "NORMAL", "TANGENT", "JOINTS_0", "WEIGHTS_0"]
PNG_SIG = b"\x89PNG\r\n\x1a\n"
ENVELOPE_TOLERANCE = 0.01

COMPONENT = {
    5120: ("b", 1),
    5121: ("B", 1),
    5122: ("h", 2),
    5123: ("H", 2),
    5125: ("I", 4),
    5126: ("f", 4),
}
TYPE_COUNT = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4, "MAT4": 16}


class ExportError(RuntimeError):
    pass


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def png_info(path: Path) -> dict:
    data = path.read_bytes()
    info = {
        "bytes": len(data),
        "sha256": sha256_bytes(data),
        "pngSignature": data[:8] == PNG_SIG,
        "pngComplete": data[-8:-4] == b"IEND" if len(data) >= 12 else False,
        "width": None,
        "height": None,
    }
    if len(data) >= 24 and data[:8] == PNG_SIG and data[12:16] == b"IHDR":
        info["width"], info["height"] = struct.unpack(">II", data[16:24])
    return info


def read_glb(path: Path) -> dict:
    raw = path.read_bytes()
    header = {
        "magic": raw[:4].decode("ascii", "replace") if len(raw) >= 4 else "",
        "version": struct.unpack_from("<I", raw, 4)[0] if len(raw) >= 8 else None,
        "declaredLength": struct.unpack_from("<I", raw, 8)[0] if len(raw) >= 12 else None,
        "jsonLength": struct.unpack_from("<I", raw, 12)[0] if len(raw) >= 16 else None,
        "jsonType": raw[16:20].decode("ascii", "replace") if len(raw) >= 20 else "",
    }
    if len(raw) < 28 or raw[:4] != b"glTF" or header["jsonType"] != "JSON":
        raise ExportError(f"Not a GLB v2 file: {path}")
    json_len = header["jsonLength"]
    bin_header = 20 + json_len
    header["binLength"] = struct.unpack_from("<I", raw, bin_header)[0]
    header["binType"] = raw[bin_header + 4 : bin_header + 8].decode("ascii", "replace")
    header["bytes"] = len(raw)
    header["valid"] = (
        header["version"] == 2
        and header["declaredLength"] == len(raw)
        and header["binType"] == "BIN\0"
        and bin_header + 8 + header["binLength"] == len(raw)
    )
    doc = json.loads(raw[20 : 20 + json_len])
    bin_data = raw[bin_header + 8 : bin_header + 8 + header["binLength"]]
    return {"raw": raw, "header": header, "doc": doc, "bin": bin_data}


def read_accessor(glb: dict, accessor_index: int) -> list[tuple]:
    doc = glb["doc"]
    acc = doc["accessors"][accessor_index]
    if "sparse" in acc:
        raise ExportError("sparse accessors are not expected in a Source 2 Viewer export")
    fmt, comp_size = COMPONENT[acc["componentType"]]
    ncomp = TYPE_COUNT[acc["type"]]
    count = acc["count"]
    view = doc["bufferViews"][acc["bufferView"]]
    base = view.get("byteOffset", 0) + acc.get("byteOffset", 0)
    stride = view.get("byteStride") or comp_size * ncomp
    data = glb["bin"]
    out = []
    for i in range(count):
        off = base + i * stride
        vals = struct.unpack_from("<" + fmt * ncomp, data, off)
        out.append(vals)
    return out


def tex_ref(doc: dict, ref: dict | None) -> dict | None:
    if not ref:
        return None
    tex = doc["textures"][ref["index"]]
    image = doc["images"][tex["source"]]
    return {
        "textureIndex": ref["index"],
        "textureName": tex.get("name"),
        "imageName": image.get("name"),
        "uri": image.get("uri"),
    }


def load_baseline() -> dict:
    if not BASELINE.exists():
        raise ExportError(f"Missing sporty baseline GLB: {BASELINE}")
    glb = read_glb(BASELINE)
    doc = glb["doc"]
    base_dir = BASELINE.parent
    shared = {}
    for name in SHARED_ARM_IMAGES:
        info = png_info(base_dir / name)
        shared[name] = {k: info[k] for k in ("bytes", "sha256", "width", "height")}
    skin = doc["skins"][0]
    joint_names = [doc["nodes"][i]["name"] for i in skin["joints"]]
    vm_mesh = next(m for m in doc["meshes"] if m["name"].endswith(".viewmodel"))
    mins = [float("inf")] * 3
    maxs = [float("-inf")] * 3
    for prim in vm_mesh["primitives"]:
        pos = doc["accessors"][prim["attributes"]["POSITION"]]
        for axis in range(3):
            mins[axis] = min(mins[axis], pos["min"][axis])
            maxs[axis] = max(maxs[axis], pos["max"][axis])
    return {
        "path": str(BASELINE.relative_to(ROOT)),
        "glb": glb,
        "nodeNames": [n["name"] for n in doc["nodes"]],
        "jointNames": joint_names,
        "viewmodelBounds": {"min": mins, "max": maxs},
        "viewmodelMaterialNames": [doc["materials"][p["material"]]["name"] for p in vm_mesh["primitives"]],
        "sharedImages": shared,
        "bytes": len(glb["raw"]),
        "sha256": sha256_bytes(glb["raw"]),
    }


def run_command(cmd: list[str], cwd: Path | None = None, timeout: int | None = None) -> subprocess.CompletedProcess:
    return subprocess.run(
        cmd,
        cwd=str(cwd) if cwd else None,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=timeout,
    )


def record_chunks(out: Path, chunks: list[str]) -> None:
    path = out / "extra-glove-chunks.txt"
    existing = []
    if path.exists():
        existing = [line.strip() for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]
    for chunk in chunks:
        line = f"game/csgo/{chunk}"
        if line not in existing:
            existing.append(line)
    path.write_text("\n".join(sorted(set(existing))) + ("\n" if existing else ""), encoding="utf-8")


def export_glove(glove: str, out: Path, args: argparse.Namespace) -> dict:
    game_dir = args.depot / "game" / "csgo"
    vpk = game_dir / "pak01_dir.vpk"
    if not vpk.exists():
        raise ExportError(f"Missing depot dir VPK: {vpk}")
    dest = out / glove
    glb_path = dest / "agents/models/shared/arms" / glove / f"{glove}.glb"
    if args.force and dest.exists():
        shutil.rmtree(dest)
    work = out / ".work" / glove
    work.mkdir(parents=True, exist_ok=True)
    exceptions = work / "exceptions.txt"
    cmd = [
        str(args.s2v),
        "-i", str(vpk),
        "-f", f"agents/models/shared/arms/{glove}/",
        "--gltf_export_format", "glb",
        "--gltf_export_materials",
        "-o", str(dest),
        "--threads", str(args.threads),
    ]
    downloaded: list[str] = []
    last_output = ""
    for round_index in range(1, args.max_rounds + 1):
        if exceptions.exists():
            exceptions.unlink()
        proc = run_command(cmd, cwd=work)
        last_output = proc.stdout or ""
        if proc.returncode == 0 and glb_path.exists():
            return {"exported": True, "rounds": round_index, "downloaded": downloaded, "logTail": last_output[-1200:]}
        text = exceptions.read_text(encoding="utf-8", errors="replace") if exceptions.exists() else ""
        names = sorted({f"pak01_{n.zfill(3)}.vpk" for n in re.findall(r"pak01_(\d+)\.vpk", text)})
        missing = [n for n in names if not (game_dir / n).exists()]
        if not missing:
            raise ExportError(
                f"{glove}: Source2Viewer-CLI exited {proc.returncode} and named no missing archive.\n"
                f"exceptions.txt: {text[-800:]}\noutput tail:\n{last_output[-1200:]}"
            )
        round_list = work / "missing-chunks.txt"
        round_list.write_text("".join(f"game/csgo/{name}\n" for name in missing), encoding="utf-8")
        print(f"  {glove}: round {round_index} missing {', '.join(missing)}; downloading", flush=True)
        dl = run_command([
            str(args.downloader),
            "-app", "730",
            "-depot", DEPOT_ID,
            "-filelist", str(round_list),
            "-dir", str(args.depot),
        ])
        if dl.returncode != 0:
            raise ExportError(f"{glove}: DepotDownloader exited {dl.returncode}\n{(dl.stdout or '')[-1200:]}")
        still = [n for n in missing if not (game_dir / n).exists()]
        if still:
            raise ExportError(f"{glove}: DepotDownloader finished but archives are still missing: {', '.join(still)}")
        downloaded.extend(missing)
        record_chunks(out, missing)
    raise ExportError(f"{glove}: export failed after {args.max_rounds} rounds\n{last_output[-1200:]}")


def verify_glove(glove: str, out: Path, baseline: dict) -> dict:
    glb_path = out / glove / "agents/models/shared/arms" / glove / f"{glove}.glb"
    failures: list[str] = []
    checks: dict[str, bool] = {}

    def check(name: str, ok: bool, detail: str = "") -> bool:
        checks[name] = bool(ok)
        if not ok:
            failures.append(f"{name}: {detail}" if detail else name)
        return bool(ok)

    if not glb_path.exists():
        return {
            "glove": glove,
            "ok": False,
            "firstPersonLayer": False,
            "failures": [f"missing GLB: {glb_path}"],
            "checks": {},
        }
    glb_obj = read_glb(glb_path)
    raw, header, doc, bin_data = glb_obj["raw"], glb_obj["header"], glb_obj["doc"], glb_obj["bin"]
    base_doc = baseline["glb"]["doc"]
    glb_dir = glb_path.parent

    check("glb_header", header["valid"], json.dumps({k: header[k] for k in ("magic", "version", "declaredLength", "jsonLength", "binLength", "binType", "bytes")}))
    generator_ok = str(doc.get("asset", {}).get("generator", "")).startswith("Source 2 Viewer")
    check("glb_generator_source2viewer", generator_ok, str(doc.get("asset", {}).get("generator")))

    # Buffer views + accessors
    bounds_ok = all(
        (bv.get("byteOffset", 0) + bv["byteLength"]) <= header["binLength"]
        for bv in doc.get("bufferViews", [])
    )
    check("buffer_views_in_bin", bounds_ok, f"binLength={header['binLength']}")
    single_buffer_ok = (
        len(doc.get("buffers", [])) == 1
        and doc["buffers"][0].get("byteLength") == header["binLength"]
        and "uri" not in doc["buffers"][0]
    )
    check("single_embedded_buffer", single_buffer_ok, json.dumps(doc.get("buffers")))

    # Scene / nodes
    nodes = doc.get("nodes", [])
    node_names = [n.get("name") for n in nodes]
    base_nodes = baseline["nodeNames"]
    base_joints = baseline["jointNames"]
    expected_nodes = [
        glove if n == "glove_sporty"
        else f"{glove}.worldmodel" if n == "glove_sporty.worldmodel"
        else f"{glove}.viewmodel" if n == "glove_sporty.viewmodel"
        else n
        for n in base_nodes
    ]
    mesh_node_names = {f"{glove}.worldmodel", f"{glove}.viewmodel"}
    expected_skeleton_nodes = [n for n in expected_nodes if not n.endswith((".worldmodel", ".viewmodel"))]
    missing_nodes = [n for n in expected_skeleton_nodes if n not in node_names]
    extra_nodes = [n for n in node_names if n not in expected_nodes]
    scene = (doc.get("scenes") or [{}])[0]
    scene_names = [node_names[i] for i in scene.get("nodes", [])]
    check(
        "scene_root_and_mesh_nodes",
        scene.get("name") == glove
        and scene_names == [glove, f"{glove}.worldmodel", f"{glove}.viewmodel"]
        and node_names[0] == glove,
        f"scene={scene.get('name')} nodes={scene_names}",
    )
    check("skeleton_node_names_match_sporty", not missing_nodes, f"missing={missing_nodes}")
    check(
        "only_expected_skeleton_extras",
        all(n in ("attachHand_L", "attachHand_R") for n in extra_nodes),
        f"extra={extra_nodes}",
    )

    # Skin / joints
    skins = doc.get("skins", [])
    skin = skins[0] if len(skins) == 1 else None
    joint_names = [node_names[i] for i in skin["joints"]] if skin else []
    extra_joints = [n for n in joint_names if n not in base_joints]
    missing_joints = [n for n in base_joints if n not in joint_names]
    skin_ok = (
        skin is not None
        and not missing_joints
        and set(extra_joints) == {n for n in extra_nodes if n in ("attachHand_L", "attachHand_R")}
    )
    check("skin_joints_match_sporty", skin_ok, f"missing={missing_joints} extra={extra_joints}")
    ibm = doc["accessors"][skin["inverseBindMatrices"]] if skin and "inverseBindMatrices" in skin else None
    check(
        "inverse_bind_matrices_count",
        ibm is not None and ibm["count"] == len(joint_names) and ibm["type"] == "MAT4",
        json.dumps({"count": ibm["count"] if ibm else None, "joints": len(joint_names), "type": ibm["type"] if ibm else None}),
    )

    # Node hierarchy + transforms relative to sporty (for shared skeleton nodes)
    base_name_to_index = {n["name"]: i for i, n in enumerate(base_doc["nodes"])}
    node_index_by_name = {n["name"]: i for i, n in enumerate(nodes)}
    hierarchy_mismatches = []
    for name in base_joints:
        if name not in node_index_by_name:
            continue
        bnode = base_doc["nodes"][base_name_to_index[name]]
        enode = nodes[node_index_by_name[name]]
        bchildren = sorted(base_doc["nodes"][c]["name"] for c in bnode.get("children", []))
        echildren = sorted(nodes[c]["name"] for c in enode.get("children", []))
        echildren_shared = [c for c in echildren if c in base_joints or c.endswith((".worldmodel", ".viewmodel"))]
        if bchildren != echildren_shared:
            hierarchy_mismatches.append(f"{name}: children {echildren_shared} != {bchildren}")
        for key in ("translation", "rotation", "scale"):
            bv = bnode.get(key)
            ev = enode.get(key)
            if (bv is None) != (ev is None):
                hierarchy_mismatches.append(f"{name}: {key} presence differs")
            elif bv is not None and any(abs(a - b) > 1e-5 for a, b in zip(bv, ev)):
                hierarchy_mismatches.append(f"{name}: {key} differs")
    check("skeleton_hierarchy_and_rest_pose_match_sporty", not hierarchy_mismatches, "; ".join(hierarchy_mismatches[:5]))
    extra_joint_parents = {
        name: node_names[next((i for i, n in enumerate(nodes) if name in [node_names[c] for c in n.get("children", [])]), -1)]
        if any(name in [node_names[c] for c in n.get("children", [])] for n in nodes)
        else None
        for name in extra_joints
    }

    # Meshes
    meshes = doc.get("meshes", [])
    mesh_by_name = {m.get("name"): m for m in meshes}
    check(
        "meshes_worldmodel_and_viewmodel",
        set(mesh_by_name) == mesh_node_names,
        f"meshes={list(mesh_by_name)}",
    )
    materials = doc.get("materials", [])
    material_names = [m.get("name") for m in materials]
    expected_materials = {f"{glove}_left", f"{glove}_right", ARM_MATERIAL}
    check("material_names", set(material_names) == expected_materials and len(material_names) == 3, f"materials={material_names}")

    mesh_nodes = {n.get("name"): n for n in nodes if n.get("name") in mesh_node_names}
    check(
        "mesh_nodes_skinned",
        all(mn.get("mesh") is not None and mn.get("skin") == 0 for mn in mesh_nodes.values())
        and len(mesh_nodes) == 2,
        json.dumps({k: {"mesh": v.get("mesh"), "skin": v.get("skin")} for k, v in mesh_nodes.items()}),
    )

    mesh_summaries = []
    index_overflow = 0
    joint_range_bad = 0
    weight_bad = 0
    all_attrs_ok = True
    for mesh_name in (f"{glove}.worldmodel", f"{glove}.viewmodel"):
        mesh = mesh_by_name.get(mesh_name)
        if not mesh:
            continue
        prims = []
        for prim in mesh["primitives"]:
            attrs = prim.get("attributes", {})
            if list(attrs.keys()) != EXPECTED_ATTRS:
                all_attrs_ok = False
            pos = doc["accessors"][attrs["POSITION"]]
            idx = doc["accessors"][prim["indices"]]
            verts = pos["count"]
            index_vals = [v[0] for v in read_accessor(glb_obj, prim["indices"])]
            for v in index_vals:
                if v >= verts:
                    index_overflow += 1
                    break
            joint_vals = read_accessor(glb_obj, attrs["JOINTS_0"])
            weight_vals = read_accessor(glb_obj, attrs["WEIGHTS_0"])
            wacc = doc["accessors"][attrs["WEIGHTS_0"]]
            wscale = 1.0
            if wacc["componentType"] == 5121:
                wscale = 255.0
            elif wacc["componentType"] == 5123:
                wscale = 65535.0
            for jv, wv in zip(joint_vals, weight_vals):
                if any(j >= len(joint_names) for j in jv):
                    joint_range_bad += 1
                    break
                if abs(sum(wv) / wscale - 1.0) > 0.02:
                    weight_bad += 1
                    break
            prims.append({
                "material": material_names[prim["material"]] if "material" in prim else None,
                "vertices": verts,
                "triangles": idx["count"] // 3,
                "indicesMultipleOf3": idx["count"] % 3 == 0,
                "attributes": list(attrs.keys()),
                "bounds": {"min": pos.get("min"), "max": pos.get("max")},
            })
        mesh_summaries.append({"name": mesh_name, "primitives": prims})
    check("primitive_attributes_match_sporty", all_attrs_ok, str([p["attributes"] for m in mesh_summaries for p in m["primitives"]][:1]))
    check("indices_in_range", index_overflow == 0, f"overflowPrims={index_overflow}")
    check("joint_indices_in_range", joint_range_bad == 0, f"badPrims={joint_range_bad}")
    check("vertex_weights_normalised", weight_bad == 0, f"badPrims={weight_bad}")
    check(
        "all_primitives_have_triangles",
        all(p["triangles"] > 0 and p["indicesMultipleOf3"] for m in mesh_summaries for p in m["primitives"]),
    )

    world = next((m for m in mesh_summaries if m["name"].endswith(".worldmodel")), None)
    view = next((m for m in mesh_summaries if m["name"].endswith(".viewmodel")), None)
    world_mats = sorted(p["material"] for p in world["primitives"]) if world else []
    view_mats = sorted(p["material"] for p in view["primitives"]) if view else []
    check(
        "viewmodel_material_set",
        set(view_mats) == expected_materials and len(view_mats) == 3,
        f"viewmodel={view_mats}",
    )
    check(
        "worldmodel_material_set",
        set(world_mats) == {f"{glove}_left", f"{glove}_right"} or set(world_mats) == expected_materials,
        f"worldmodel={world_mats}",
    )

    def bounds_of(mesh_summary):
        mins = [float("inf")] * 3
        maxs = [float("-inf")] * 3
        for prim in mesh_summary["primitives"]:
            for axis in range(3):
                mins[axis] = min(mins[axis], prim["bounds"]["min"][axis])
                maxs[axis] = max(maxs[axis], prim["bounds"]["max"][axis])
        return {"min": mins, "max": maxs}

    view_bounds = bounds_of(view) if view else None
    world_bounds = bounds_of(world) if world else None
    sporty_bounds = baseline["viewmodelBounds"]
    if view_bounds:
        within = all(
            abs(view_bounds[key][axis] - sporty_bounds[key][axis]) <= ENVELOPE_TOLERANCE
            for key in ("min", "max")
            for axis in range(3)
        )
        longer_than_world = bool(world_bounds and view_bounds["max"][1] > world_bounds["max"][1] + 0.2)
    else:
        within = False
        longer_than_world = False
    check("viewmodel_first_person_envelope_matches_sporty", within, f"viewmodel={view_bounds} sporty={sporty_bounds}")
    check("viewmodel_extends_beyond_worldmodel_arms", longer_than_world, f"world={world_bounds} view={view_bounds}")

    # Materials + textures
    material_summaries = []
    material_ok = True
    material_problems = []
    vm_material_lookup = {m["name"]: m for m in materials}
    for m in materials:
        name = m.get("name")
        vmat = m.get("extras", {}).get("vmat", {})
        vmat_name = vmat.get("Name")
        pbr = m.get("pbrMetallicRoughness", {})
        base = tex_ref(doc, pbr.get("baseColorTexture"))
        metal = tex_ref(doc, pbr.get("metallicRoughnessTexture"))
        normal = tex_ref(doc, m.get("normalTexture"))
        tex_params = vmat.get("TextureParams", {})
        if name == ARM_MATERIAL:
            expected_vmat = ARM_VMAT
        else:
            expected_vmat = f"characters/models/shared/arms/{glove}/materials/{name}.vmat"
        if vmat_name != expected_vmat:
            material_ok = False
            material_problems.append(f"{name}: vmat {vmat_name} != {expected_vmat}")
        if vmat.get("ShaderName") != SHADER:
            material_ok = False
            material_problems.append(f"{name}: shader {vmat.get('ShaderName')}")
        for label, ref in (("baseColor", base), ("metalRough", metal), ("normal", normal)):
            if not ref or not ref.get("uri"):
                material_ok = False
                material_problems.append(f"{name}: missing {label}")
        if name != ARM_MATERIAL:
            for key in ("g_tColor", "g_tMetalness", "g_tNormal", "g_tAmbientOcclusion"):
                if key not in tex_params:
                    material_ok = False
                    material_problems.append(f"{name}: missing TextureParam {key}")
            if normal and tex_params.get("g_tNormal") != Path(normal["uri"]).with_suffix(".vtex").name:
                material_ok = False
                material_problems.append(f"{name}: g_tNormal {tex_params.get('g_tNormal')} != {normal['uri']}")
        material_summaries.append({
            "name": name,
            "vmat": vmat_name,
            "shader": vmat.get("ShaderName"),
            "baseColor": base,
            "metallicRoughness": metal,
            "normal": normal,
            "textureParams": tex_params,
            "textureColor": vmat.get("VectorParams", {}).get("TextureColor"),
            "usedByViewmodel": name in view_mats,
        })
    check("materials_vmat_shader_and_bindings", material_ok, "; ".join(material_problems[:6]))

    images = doc.get("images", [])
    textures = doc.get("textures", [])
    image_summaries = []
    seen_uris = set()
    for image in images:
        uri = image.get("uri")
        path = glb_dir / uri if uri else None
        exists = bool(path and path.exists())
        info = png_info(path) if exists else {}
        entry = {
            "name": image.get("name"),
            "uri": uri,
            "exists": exists,
            "bytes": info.get("bytes"),
            "sha256": info.get("sha256"),
            "width": info.get("width"),
            "height": info.get("height"),
            "pngSignature": info.get("pngSignature"),
            "pngComplete": info.get("pngComplete"),
        }
        image_summaries.append(entry)
        if uri:
            seen_uris.add(uri)
    check("all_images_referenced_by_textures", len(textures) == len(images) and all(t.get("source") == i for i, t in enumerate(textures)), f"textures={len(textures)} images={len(images)}")
    check("all_image_files_present", all(e["exists"] for e in image_summaries), f"missing={[e['uri'] for e in image_summaries if not e['exists']]}")
    check(
        "all_pngs_valid_and_complete",
        all(e["exists"] and e["pngSignature"] and e["pngComplete"] and e["width"] and e["height"] for e in image_summaries),
        str([e["uri"] for e in image_summaries if not (e["exists"] and e["pngSignature"] and e["pngComplete"])]),
    )
    check("unique_image_files", len(seen_uris) == len(images), f"images={len(images)} unique={len(seen_uris)}")
    check("ten_external_images_like_sporty", len(images) == 10, f"images={len(images)}")

    shared_hashes_ok = True
    shared_checks = {}
    for name in SHARED_ARM_IMAGES:
        entry = next((e for e in image_summaries if e["uri"] == name), None)
        expected = baseline["sharedImages"][name]
        ok = bool(entry and entry["sha256"] == expected["sha256"] and entry["width"] == expected["width"] and entry["height"] == expected["height"])
        shared_checks[name] = {"matchesSporty": ok, "sha256": entry["sha256"] if entry else None, "bytes": entry["bytes"] if entry else None}
        if not ok:
            shared_hashes_ok = False
    check("shared_arm_textures_match_sporty", shared_hashes_ok, json.dumps(shared_checks))

    # Glove normal maps must be real decoded textures; base colour/metalness stay tiny placeholders (skins bind colour at runtime, like sporty).
    glove_mats = [m for m in material_summaries if m["name"] != ARM_MATERIAL]
    normal_real = True
    placeholders_ok = True
    normal_details = []
    for m in glove_mats:
        n_uri = m["normal"]["uri"]
        n_entry = next((e for e in image_summaries if e["uri"] == n_uri), None)
        ok = bool(n_entry and n_entry["width"] and n_entry["width"] >= 1024 and n_entry["height"] >= 1024 and n_entry["bytes"] > 100_000)
        normal_details.append({"material": m["name"], "uri": n_uri, "width": n_entry["width"] if n_entry else None, "height": n_entry["height"] if n_entry else None, "bytes": n_entry["bytes"] if n_entry else None})
        if not ok:
            normal_real = False
        for label in ("baseColor", "metallicRoughness"):
            ref = m[label]
            e = next((x for x in image_summaries if x["uri"] == ref["uri"]), None)
            if not (e and e["width"] and e["width"] <= 16 and e["height"] <= 16):
                placeholders_ok = False
    check("glove_normal_maps_are_real_textures", normal_real, json.dumps(normal_details))
    check("glove_color_and_metalness_placeholders_like_sporty", placeholders_ok, "expected 1x1 color / 16x16 metalness placeholders from the base .vmat")

    # First-person verdict: the viewmodel mesh is present, skinned, uses the glove + arm materials, and matches sporty's viewmodel envelope
    first_person = bool(
        checks.get("meshes_worldmodel_and_viewmodel")
        and checks.get("mesh_nodes_skinned")
        and checks.get("viewmodel_material_set")
        and checks.get("viewmodel_first_person_envelope_matches_sporty")
        and checks.get("viewmodel_extends_beyond_worldmodel_arms")
        and checks.get("primitive_attributes_match_sporty")
        and checks.get("vertex_weights_normalised")
    )

    all_ok = all(checks.values()) and not failures
    return {
        "glove": glove,
        "ok": all_ok,
        "firstPersonLayer": first_person,
        "glb": {
            "path": str(glb_path),
            "relativePath": str(glb_path.relative_to(ROOT)),
            "bytes": len(raw),
            "sha256": sha256_bytes(raw),
            "header": header,
            "generator": doc.get("asset", {}).get("generator"),
            "scene": scene.get("name"),
            "nodeCount": len(nodes),
            "materialCount": len(materials),
            "imageCount": len(images),
            "accessorCount": len(doc.get("accessors", [])),
            "bufferViewCount": len(doc.get("bufferViews", [])),
        },
        "skeleton": {
            "nodeCount": len(nodes),
            "jointCount": len(joint_names),
            "matchesSportyJoints": not missing_joints,
            "extraNodes": extra_nodes,
            "extraJoints": extra_joints,
            "extraJointParents": extra_joint_parents,
            "nodeNames": node_names,
            "jointNames": joint_names,
        },
        "meshes": mesh_summaries,
        "materials": material_summaries,
        "images": image_summaries,
        "sharedArmImages": shared_checks,
        "gloveNormalMaps": normal_details,
        "viewmodelBounds": view_bounds,
        "worldmodelBounds": world_bounds,
        "sportyViewmodelBounds": sporty_bounds,
        "checks": checks,
        "failures": failures,
    }


def write_report(out: Path, manifest: dict) -> None:
    lines = [
        "# Extra CS2 glove model exports",
        "",
        f"Generated {manifest['generatedAt']} by `tools/cs2/export-extra-glove-models.py`.",
        "",
        f"Source: `{manifest['source']['vpk']}` via `{manifest['source']['source2viewer']}`",
        f"(generator: {manifest['source']['generator']}).",
        f"Baseline: `{manifest['source']['baseline']}`.",
        "",
    ]
    if manifest["source"]["downloadedArchives"]:
        lines.append("Archives fetched to complete the export: " + ", ".join(f"`{c}`" for c in manifest["source"]["downloadedArchives"]) + ".")
        lines.append("")
    lines += [
        "| Glove | GLB bytes | sha256 (12) | Nodes / joints | Viewmodel tris | Materials | Normal map | First-person layer | Verified |",
        "| --- | ---: | --- | --- | ---: | --- | --- | --- | --- |",
    ]
    for rec in manifest["gloves"]:
        if "glb" not in rec:
            lines.append(f"| {rec['glove']} | - | - | - | - | - | - | no | FAILED |")
            continue
        vm = next((m for m in rec["meshes"] if m["name"].endswith(".viewmodel")), None)
        vm_tris = sum(p["triangles"] for p in vm["primitives"]) if vm else 0
        normals = ", ".join(sorted({f"{n['width']}x{n['height']}" for n in rec["gloveNormalMaps"]}))
        mats = ", ".join(m["name"] for m in rec["materials"])
        lines.append(
            f"| {rec['glove']} | {rec['glb']['bytes']} | `{rec['glb']['sha256'][:12]}` | "
            f"{rec['skeleton']['nodeCount']} / {rec['skeleton']['jointCount']} | {vm_tris} | {mats} | {normals} | "
            f"{'yes' if rec['firstPersonLayer'] else 'no'} | {'yes' if rec['ok'] else 'NO'} |"
        )
    lines += ["", "## Per-glove details", ""]
    for rec in manifest["gloves"]:
        if "glb" not in rec:
            continue
        lines.append(f"### {rec['glove']}")
        lines.append("")
        lines.append(f"- GLB: `{rec['glb']['relativePath']}` ({rec['glb']['bytes']} bytes, sha256 `{rec['glb']['sha256']}`)")
        if rec["skeleton"]["extraNodes"]:
            lines.append(
                "- Extra skeleton nodes beyond the sporty 52-joint arms rig: "
                + ", ".join(f"`{n}` (parent `{rec['skeleton']['extraJointParents'].get(n)}`)" for n in rec["skeleton"]["extraJoints"])
            )
        for mesh in rec["meshes"]:
            prim_text = "; ".join(f"{p['material']}: {p['vertices']} v / {p['triangles']} t" for p in mesh["primitives"])
            lines.append(f"- Mesh `{mesh['name']}`: {prim_text}")
        for m in rec["materials"]:
            lines.append(
                f"- Material `{m['name']}` -> `{m['vmat']}` (base `{m['baseColor']['uri']}`, metalness `{m['metallicRoughness']['uri']}`, normal `{m['normal']['uri']}`)"
            )
        for img in rec["images"]:
            kind = "placeholder" if img["width"] <= 16 else "decoded"
            lines.append(f"- Image `{img['uri']}`: {img['bytes']} bytes, {img['width']}x{img['height']} ({kind}), sha256 `{img['sha256'][:16]}`")
        if rec["failures"]:
            lines.append("- Failures: " + "; ".join(rec["failures"]))
        lines.append("")
    (out / "REPORT.md").write_text("\n".join(lines) + "\n", encoding="utf-8")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--out", type=Path, default=OUT)
    parser.add_argument("--depot", type=Path, default=DEPOT)
    parser.add_argument("--s2v", type=Path, default=S2V)
    parser.add_argument("--downloader", type=Path, default=DOWNLOADER)
    parser.add_argument("--only", default="", help="comma-separated glove names (default: all six)")
    parser.add_argument("--force", action="store_true", help="delete and re-export the selected gloves")
    parser.add_argument("--verify-only", action="store_true", help="skip Source2Viewer and verify existing exports")
    parser.add_argument("--threads", type=int, default=4)
    parser.add_argument("--max-rounds", type=int, default=6)
    args = parser.parse_args()

    out = args.out.resolve()
    out.mkdir(parents=True, exist_ok=True)
    selected = [g.strip() for g in args.only.split(",") if g.strip()] or GLOVES
    unknown = [g for g in selected if g not in GLOVES]
    if unknown:
        print(f"Unknown glove(s): {', '.join(unknown)}", file=sys.stderr)
        return 2

    baseline = load_baseline()
    export_results = {}
    for glove in selected:
        glb_path = out / glove / "agents/models/shared/arms" / glove / f"{glove}.glb"
        if args.verify_only:
            export_results[glove] = {"skipped": "verify-only"}
            continue
        if glb_path.exists() and not args.force:
            print(f"{glove}: existing export found, verifying (use --force to re-export)", flush=True)
            export_results[glove] = {"skipped": "existing"}
            continue
        print(f"{glove}: exporting with Source2Viewer-CLI", flush=True)
        export_results[glove] = export_glove(glove, out, args)

    records = []
    for glove in GLOVES:
        if glove not in selected:
            existing_manifest = out / "manifest.json"
            if existing_manifest.exists():
                prior = {r["glove"]: r for r in json.loads(existing_manifest.read_text(encoding="utf-8")).get("gloves", [])}
                if glove in prior:
                    records.append(prior[glove])
                    continue
        records.append(verify_glove(glove, out, baseline))

    chunks_path = out / "extra-glove-chunks.txt"
    chunks = []
    if chunks_path.exists():
        chunks = [Path(line.strip()).name for line in chunks_path.read_text(encoding="utf-8").splitlines() if line.strip()]

    manifest = {
        "schema": "glove-extra-models-export/v1",
        "generatedAt": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "source": {
            "depot": str(args.depot),
            "vpk": str(args.depot / "game/csgo/pak01_dir.vpk"),
            "source2viewer": str(args.s2v),
            "downloader": str(args.downloader),
            "generator": baseline["glb"]["doc"].get("asset", {}).get("generator"),
            "exportCommand": "Source2Viewer-CLI.exe -i <depot>/game/csgo/pak01_dir.vpk -f agents/models/shared/arms/<glove>/ --gltf_export_format glb --gltf_export_materials -o <out>/<glove> --threads 4",
            "baseline": baseline["path"],
            "baselineSha256": baseline["sha256"],
            "downloadedArchives": chunks,
        },
        "exports": export_results,
        "gloves": records,
        "summary": {
            "selected": selected,
            "gloveCount": len(records),
            "verified": sum(1 for r in records if r.get("ok")),
            "firstPersonLayers": sum(1 for r in records if r.get("firstPersonLayer")),
            "failed": [r["glove"] for r in records if not r.get("ok")],
        },
    }
    (out / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    write_report(out, manifest)

    for rec in records:
        status = "OK" if rec.get("ok") else "FAIL"
        fp = "first-person" if rec.get("firstPersonLayer") else "not-first-person"
        size = rec.get("glb", {}).get("bytes", 0)
        sha = rec.get("glb", {}).get("sha256", "")[:12]
        print(f"{status} {rec['glove']}: {size} bytes sha256={sha}... {fp}")
        for failure in rec.get("failures", []):
            print(f"    - {failure}")
    s = manifest["summary"]
    print(f"summary: {s['verified']}/{s['gloveCount']} verified, {s['firstPersonLayers']} first-person layers")
    if s["failed"]:
        print(f"failed: {', '.join(s['failed'])}", file=sys.stderr)
        return 1
    if len(records) != len(GLOVES):
        print("warning: manifest does not cover all six gloves", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except ExportError as exc:
        print(f"error: {exc}", file=sys.stderr)
        sys.exit(1)
