"""Packs a Source 2 Viewer weapon export into an armory held model (`source-armory/slot-<n>.glb`).

Generalized form of the hand-written installers for the AK-47, Glock-18, P250, AWP, Deagle, USP-S
and Karambit. It does what those did by hand:

  * keeps the HD body and drops the legacy one (the app draws the HD mesh only),
  * drops holster attachments (the Dual Berettas `eholster` mesh/material) that are not part of
    the weapon silhouette,
  * measures the default Muzzle from the `.body_hd` barrel when present, never from an accessory,
  * drops texture slots and images the surviving meshes never sample,
  * downsamples every exported texture to at most 1024x1024, which is what keeps the installed
    file inside the app's 64 MiB gate,
  * embeds the PNGs in the GLB, because a pack installs one file per model,
  * wraps the model in a `HeldModel` node at the grip and adds the `Muzzle` node the app looks for.

Usage:
  py -3 tools/cs2/pack-held-model.py <exported.glb> <target.glb> [options]

  --grip x,y,z        Grip offset in metres before the frame flip. Defaults to the CS2 model
                      origin, which is where the v_ models place the hand.
  --muzzle x,y,z      Muzzle point. Defaults to the front of the barrel, measured from the mesh.
  --no-muzzle         Skip the Muzzle node (melee weapons).
  --keep-legacy       Keep the `.body_legacy` meshes.
  --max-texture N     Longest texture edge, default 1024.
"""

import argparse
import io
import json
import struct
import sys
from pathlib import Path

import numpy as np
from PIL import Image

GLB_LIMIT = 64 * 1024 ** 2


def read_glb(path):
    raw = path.read_bytes()
    if raw[:4] != b"glTF" or struct.unpack_from("<I", raw, 4)[0] != 2:
        raise SystemExit(f"Not a GLB v2: {path}")
    total = struct.unpack_from("<I", raw, 8)[0]
    if total != len(raw):
        raise SystemExit(f"GLB length mismatch: {path}")
    json_end = 20 + struct.unpack_from("<I", raw, 12)[0]
    doc = json.loads(raw[20:json_end])
    bin_size = struct.unpack_from("<I", raw, json_end)[0]
    if raw[json_end + 4:json_end + 8] != b"BIN\0" or json_end + 8 + bin_size != len(raw):
        raise SystemExit(f"Expected a single binary buffer: {path}")
    if doc["buffers"][0].get("uri"):
        raise SystemExit(f"Expected an embedded buffer: {path}")
    return doc, raw[json_end + 8:]


def positions(doc, bin_data, accessor_index):
    accessor = doc["accessors"][accessor_index]
    if accessor["componentType"] != 5126 or accessor["type"] != "VEC3" or "sparse" in accessor:
        return None
    view = doc["bufferViews"][accessor["bufferView"]]
    offset = view.get("byteOffset", 0) + accessor.get("byteOffset", 0)
    stride = view.get("byteStride") or 12
    if stride == 12:
        flat = np.frombuffer(bin_data, dtype="<f4", count=accessor["count"] * 3, offset=offset)
        return flat.reshape(-1, 3)
    rows = np.frombuffer(bin_data, dtype=np.uint8, count=accessor["count"] * stride, offset=offset)
    rows = rows.reshape(-1, stride)[:, :12].copy().view("<f4").reshape(-1, 3)
    return rows


def has_holster_name(value):
    return isinstance(value, str) and "holster" in value.lower()


def drop_holster_attachments(doc):
    """Remove holster nodes' mesh/skin and their mesh/material entries from the packed doc."""
    nodes = doc.get("nodes", [])
    meshes = doc.get("meshes", [])
    materials = doc.get("materials", [])
    holster_meshes = set()
    for index, mesh in enumerate(meshes):
        names = [mesh.get("name")]
        for primitive in mesh.get("primitives", []):
            material_index = primitive.get("material")
            if isinstance(material_index, int) and 0 <= material_index < len(materials):
                names.append(materials[material_index].get("name"))
        if any(has_holster_name(name) for name in names):
            holster_meshes.add(index)
    for node in nodes:
        mesh_index = node.get("mesh")
        if not isinstance(mesh_index, int) or not (0 <= mesh_index < len(meshes)):
            continue
        if has_holster_name(node.get("name")) or mesh_index in holster_meshes:
            holster_meshes.add(mesh_index)
    if not holster_meshes:
        return

    holster_materials = set()
    for index in holster_meshes:
        for primitive in meshes[index].get("primitives", []):
            material_index = primitive.get("material")
            if isinstance(material_index, int):
                holster_materials.add(material_index)
    for node in nodes:
        mesh_index = node.get("mesh")
        if isinstance(mesh_index, int) and (
                mesh_index in holster_meshes or has_holster_name(node.get("name"))):
            node.pop("mesh", None)
            node.pop("skin", None)

    mesh_map = {}
    kept_meshes = []
    for index, mesh in enumerate(meshes):
        if index in holster_meshes:
            continue
        mesh_map[index] = len(kept_meshes)
        kept_meshes.append(mesh)
    for node in nodes:
        if node.get("mesh") in mesh_map:
            node["mesh"] = mesh_map[node["mesh"]]
    doc["meshes"] = kept_meshes

    surviving_materials = {
        primitive.get("material")
        for mesh in kept_meshes
        for primitive in mesh.get("primitives", [])
        if isinstance(primitive.get("material"), int)
    }
    holster_materials |= {
        index for index, material in enumerate(materials)
        if has_holster_name(material.get("name"))
    }
    holster_materials -= surviving_materials
    if holster_materials:
        material_map = {}
        kept_materials = []
        for index, material in enumerate(materials):
            if index in holster_materials:
                continue
            material_map[index] = len(kept_materials)
            kept_materials.append(material)
        for mesh in kept_meshes:
            for primitive in mesh.get("primitives", []):
                material_index = primitive.get("material")
                if material_index in material_map:
                    primitive["material"] = material_map[material_index]
        doc["materials"] = kept_materials


def skinned_to(doc, bin_data, attributes, joints):
    """Which vertices of a primitive hang mainly on one of the given joints."""
    accessors = [doc["accessors"][attributes[name]] for name in ("JOINTS_0", "WEIGHTS_0")]
    rows = []
    for accessor in accessors:
        dtype = np.dtype({5121: "u1", 5123: "<u2", 5126: "<f4"}[accessor["componentType"]])
        view = doc["bufferViews"][accessor["bufferView"]]
        stride = view.get("byteStride") or dtype.itemsize * 4
        rows.append(np.ndarray((accessor["count"], 4), dtype, bin_data,
                               view.get("byteOffset", 0) + accessor.get("byteOffset", 0), (stride, dtype.itemsize)))
    main = np.take_along_axis(rows[0], rows[1].argmax(axis=1)[:, None], axis=1)[:, 0]
    return np.isin(main, joints)


def measure_muzzle(doc, bin_data, mesh_indices):
    """The front of the barrel. A revolver's speedloader waits ahead of the barrel, so whatever hangs on it does not count."""
    front = -np.inf
    clouds = []
    skins = {node["mesh"]: doc["skins"][node["skin"]]["joints"] for node in doc["nodes"] if "mesh" in node and "skin" in node}
    for index in mesh_indices:
        loader = [slot for slot, joint in enumerate(skins.get(index, []))
                  if "loader" in (doc["nodes"][joint].get("name") or "").lower()]
        for primitive in doc["meshes"][index]["primitives"]:
            cloud = positions(doc, bin_data, primitive["attributes"]["POSITION"])
            if cloud is None:
                continue
            if loader:
                cloud = cloud[~skinned_to(doc, bin_data, primitive["attributes"], loader)]
            if not len(cloud):
                continue
            clouds.append(cloud)
            front = max(front, float(cloud[:, 2].max()))
    if not clouds or not np.isfinite(front):
        return None
    band = np.concatenate([cloud[cloud[:, 2] >= front - 0.01] for cloud in clouds])
    height = float(np.median(band[:, 1])) if len(band) else 0.0
    lateral = float(np.median(band[:, 0])) if len(band) else 0.0
    return [lateral, height, front]


def small_png(path, limit, preserve_alpha):
    bitmap = Image.open(path)
    if not preserve_alpha:
        bitmap = bitmap.convert("RGB")
    bitmap.thumbnail((limit, limit), Image.Resampling.LANCZOS)
    stream = io.BytesIO()
    bitmap.save(stream, format="PNG", compress_level=3)
    return stream.getvalue()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("source", type=Path)
    parser.add_argument("target", type=Path)
    parser.add_argument("--grip", default="0,0,0")
    parser.add_argument("--muzzle")
    parser.add_argument("--no-muzzle", action="store_true")
    parser.add_argument("--keep-legacy", action="store_true")
    parser.add_argument("--max-texture", type=int, default=1024)
    args = parser.parse_args()

    doc, bin_data = read_glb(args.source)
    directory = args.source.resolve().parent

    if not args.keep_legacy:
        # Only drop the legacy body when an HD body exists: the knives ship a single legacy mesh
        # and would otherwise pack with no geometry at all.
        has_hd = any((node.get("name") or "").endswith(".body_hd") for node in doc.get("nodes", []))
        for node in doc.get("nodes", []):
            name = node.get("name") or ""
            if not name.endswith(".body_legacy"):
                continue
            if has_hd:
                node.pop("mesh", None)
                node.pop("skin", None)

    drop_holster_attachments(doc)

    mesh_indices = sorted({node["mesh"] for node in doc.get("nodes", []) if "mesh" in node})
    hd_indices = sorted({
        node["mesh"] for node in doc.get("nodes", [])
        if "mesh" in node and (
            (node.get("name") or "").endswith(".body_hd")
            or (doc["meshes"][node["mesh"]].get("name") or "").endswith(".body_hd"))
    })
    muzzle = None
    if not args.no_muzzle:
        if args.muzzle:
            muzzle = [float(value) for value in args.muzzle.split(",")]
            if len(muzzle) != 3:
                raise SystemExit("--muzzle needs three comma-separated numbers")
        else:
            muzzle = measure_muzzle(doc, bin_data, hd_indices or mesh_indices)

    # Textures no surviving primitive samples are removed so the file stays small.
    active = {primitive.get("material") for index in mesh_indices
              for primitive in doc["meshes"][index]["primitives"]}
    used_images = set()

    def mask(obj, record):
        if isinstance(obj, dict):
            for key, value in list(obj.items()):
                if key.endswith("Texture") and isinstance(value, dict) and isinstance(value.get("index"), int):
                    if record:
                        used_images.add(doc["textures"][value["index"]]["source"])
                    else:
                        del obj[key]
                else:
                    mask(value, record)
        elif isinstance(obj, list):
            for item in obj:
                mask(item, record)

    for index, material in enumerate(doc.get("materials", [])):
        mask(material, index in active)

    # An image the export did not write, or a slot no surviving primitive samples, is dropped.
    # Occlusion and metallic-roughness are optional in the app's material path; the colour and normal
    # maps are not, so a missing one of those is an error rather than a silent grey weapon.
    def missing_image(index):
        image = doc["images"][index]
        if index not in used_images:
            return True
        uri = image.get("uri")
        if not uri or uri.startswith("data:"):
            return False
        return not (directory / uri.replace("%20", " ")).exists()

    bad_images = {index for index in range(len(doc.get("images", []))) if missing_image(index)}
    if bad_images:
        bad_textures = {index for index, texture in enumerate(doc.get("textures", []))
                        if texture.get("source") in bad_images}
        allowed = {"metallicRoughnessTexture", "occlusionTexture"}
        removed = {}

        def remap(obj):
            if isinstance(obj, dict):
                for key, value in list(obj.items()):
                    if key.endswith("Texture") and isinstance(value, dict) and isinstance(value.get("index"), int):
                        if value["index"] in bad_textures:
                            if key not in allowed:
                                raise SystemExit(f"Missing required exported texture: {key}")
                            removed[key] = removed.get(key, 0) + 1
                            del obj[key]
                    else:
                        remap(value)
            elif isinstance(obj, list):
                for item in obj:
                    remap(item)

        for material in doc.get("materials", []):
            remap(material)
        texture_map = {}
        textures = [texture for index, texture in enumerate(doc["textures"]) if index not in bad_textures]
        for index, texture in enumerate(doc["textures"]):
            if index not in bad_textures:
                texture_map[index] = len(texture_map)
        for material in doc.get("materials", []):
            def reindex(obj):
                if isinstance(obj, dict):
                    for key, value in list(obj.items()):
                        if key.endswith("Texture") and isinstance(value, dict) and isinstance(value.get("index"), int):
                            value["index"] = texture_map[value["index"]]
                        else:
                            reindex(value)
                elif isinstance(obj, list):
                    for item in obj:
                        reindex(item)
            reindex(material)
        image_map = {}
        images = [image for index, image in enumerate(doc["images"]) if index not in bad_images]
        for index in range(len(doc["images"])):
            if index not in bad_images:
                image_map[index] = len(image_map)
        for texture in textures:
            texture["source"] = image_map[texture["source"]]
        doc["textures"] = textures
        doc["images"] = images
        print(json.dumps({"unresolvedOptionalImages": len(bad_images), "removedReferences": removed}))

    scene = doc["scenes"][doc.get("scene", 0)]
    children = list(scene["nodes"])
    if muzzle is not None:
        children.append(len(doc["nodes"]))
        doc["nodes"].append({"name": "Muzzle", "translation": muzzle})
    scene["nodes"] = [len(doc["nodes"])]
    grip = [float(value) for value in args.grip.split(",")]
    if len(grip) != 3:
        raise SystemExit("--grip needs three comma-separated numbers")
    doc["nodes"].append({
        "name": "HeldModel",
        "rotation": [0, 1, 0, 0],
        "translation": [grip[0], -grip[1], grip[2]],
        "children": children,
    })

    transparent = set()
    for material in doc.get("materials", []):
        if material.get("alphaMode") in ("MASK", "BLEND"):
            diffuse = material.get("pbrMetallicRoughness", {}).get("baseColorTexture")
            if diffuse:
                transparent.add(doc["textures"][diffuse["index"]]["source"])

    # Replace every image with a downsampled PNG in a new buffer.
    views = doc["bufferViews"]
    embedded = {image["bufferView"]: index for index, image in enumerate(doc.get("images", []))
                if "bufferView" in image}
    data = bytearray()
    for index, view in enumerate(views):
        offset = view.get("byteOffset", 0)
        source = bin_data[offset:offset + view["byteLength"]]
        if index in embedded:
            image_index = embedded[index]
            preserve = image_index in transparent
            stream = io.BytesIO(source)
            stream.seek(0)
            source = small_png(stream, args.max_texture, preserve)
        view["byteOffset"] = len(data)
        view["byteLength"] = len(source)
        data.extend(source)
        data.extend(b"\0" * (-len(data) % 4))
    for index, image in enumerate(doc.get("images", [])):
        if "uri" in image:
            uri = image.pop("uri")
            if uri.startswith("data:"):
                raise SystemExit("Embedded data URI images are not supported")
            path = (directory / uri.replace("%20", " ")).resolve()
            index_new = len(doc["bufferViews"])
            payload = small_png(path, args.max_texture, index in transparent)
            doc["bufferViews"].append(dict(buffer=0, byteOffset=len(data), byteLength=len(payload)))
            data.extend(payload)
            data.extend(b"\0" * (-len(data) % 4))
            image["bufferView"] = index_new
        image["mimeType"] = "image/png"
        image.pop("uri", None)

    doc["buffers"][0]["byteLength"] = len(data)
    metadata = json.dumps(doc, separators=(",", ":")).encode()
    metadata += b" " * (-len(metadata) % 4)
    total = 28 + len(metadata) + len(data)
    if total >= GLB_LIMIT:
        raise SystemExit(f"Packed model is {total} bytes, over the app's {GLB_LIMIT} byte gate")

    args.target.parent.mkdir(parents=True, exist_ok=True)
    with args.target.open("wb") as handle:
        handle.write(struct.pack("<4sIII4s", b"glTF", 2, 28 + len(metadata) + len(data), len(metadata), b"JSON"))
        handle.write(metadata)
        handle.write(struct.pack("<I4s", len(data), b"BIN\0"))
        handle.write(data)

    print(f"{args.target.name}: {total / 1024 / 1024:.1f} MiB, {len(doc.get('images', []))} textures, "
          f"muzzle {muzzle if muzzle is None else [round(value, 3) for value in muzzle]}, "
          f"grip {[round(value, 3) for value in grip]}")


if __name__ == "__main__":
    sys.exit(main())
