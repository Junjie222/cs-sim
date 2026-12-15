"""Resolve CS2 paint kits to their texture files.

Parses `scripts/items/items_game.txt` (Valve KeyValues, duplicate blocks merged),
lists the paint kits and their materials, and matches each kit name against the
paint texture paths listed from the VPK index:

  * `materials/models/weapons/customization/paints/**`  (legacy kit art, 2243 paths)
  * `items/assets/paintkits/**`                          (modern kit art, 1309 paths, optional)

Outputs `build/finishes/kits.json` (compact kitId -> name/weapon/files map,
built by `map-finish-textures.py`) and optionally a detailed picker payload plus
a coverage report.  The detailed payload defaults to `build/finishes/kits-detail.json`
when `--out` would collide with the compact map.

usage:
  py -3 tools/cs2/read-paint-kits.py \
      --items build/finish-schema-evidence/items_game.txt \
      --index build/finish-schema-evidence/paint-vpk-customization-paints.txt \
      --assets build/finish-schema-evidence/paint-vpk-items-assets.txt \
      --composites build/finish-schema-evidence/paint-vpk-weapons-paints.txt \
      --material-refs build/finishes-evidence/paint-vmats-refs.txt \
      --map-out build/finishes/kits.json \
      --out build/finishes/kits-detail.json \
      --report build/finishes/kits-detail-report.md
"""

from __future__ import annotations

import argparse
import importlib.util
import json
import re
import sys
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path

MAPPER_PATH = Path(__file__).with_name("map-finish-textures.py")

TOKEN = re.compile(r'"((?:[^"\\]|\\.)*)"|([{}])')
FORMATS = {"tga", "psd", "png", "tif", "exr", "pfm"}
KIND_WORDS = {
    "normal": {"normal", "normals", "nrm", "bump"},
    "rough": {"rough", "roughness", "gloss", "glossiness", "metal", "metalness", "spec"},
    "mask": {"mask", "masks", "cavity", "alpha"},
    "ao": {"ao", "ambient", "occlusion"},
}
KINDS = ("color", "normal", "rough", "mask", "ao")
REQUIRED_KINDS = ("color", "normal", "rough", "mask")

WEAPON_ALIASES = {
    "ak": "ak47", "ak47": "ak47",
    "m4a1": "m4a1", "m4a1s": "m4a1", "m4a1_s": "m4a1", "m4a1silencer": "m4a1",
    "m4a4": "m4a4",
    "usp": "usp", "usps": "usp", "uspsilencer": "usp",
    "glock": "glock", "glock18": "glock",
    "hkp2000": "p2000", "p2000": "p2000", "p2k": "p2000",
    "p250": "p250", "cz75": "cz75", "cz75a": "cz75",
    "fiveseven": "fiveseven", "fiveseven": "fiveseven", "tec9": "tec9",
    "elite": "elite", "dualberettas": "elite", "dualelites": "elite", "duals": "elite",
    "revolver": "revolver", "r8": "revolver",
    "deagle": "deagle", "deserteagle": "deagle",
    "awp": "awp", "ssg08": "ssg08", "ssg": "ssg08", "scar20": "scar20", "scar": "scar20",
    "g3sg1": "g3sg1", "aug": "aug", "famas": "famas", "galil": "galil", "galilar": "galil",
    "sg553": "sg553", "sg556": "sg553", "m249": "m249", "negev": "negev",
    "nova": "nova", "xm1014": "xm1014", "mag7": "mag7", "sawedoff": "sawedoff",
    "bizon": "bizon", "mac10": "mac10", "mp7": "mp7", "mp9": "mp9",
    "mp5": "mp5sd", "mp5sd": "mp5sd", "ump45": "ump45", "p90": "p90", "taser": "taser",
    "knife": "knife", "bayonet": "knife", "bowie": "knife", "butterfly": "knife",
    "falchion": "knife", "flip": "knife", "gut": "knife", "karambit": "knife",
    "kukri": "knife", "m9": "knife", "navaja": "knife", "nomad": "knife",
    "paracord": "knife", "push": "knife", "skeleton": "knife", "stiletto": "knife",
    "talon": "knife", "ursus": "knife", "classic": "knife",
}
GENERIC = {
    "custom", "workshop", "paint", "painted", "painting", "anodized", "air", "multi",
    "antiqued", "hydrographic", "spray", "pattern", "template", "example", "default",
    "weapon", "weapons", "gun", "guns", "finish", "skin", "skins", "color", "colour",
    "normal", "rough", "roughness", "metal", "metalness", "metallic", "gloss",
    "glossiness", "mask", "masks", "alpha", "tga", "psd", "png", "tif", "exr", "pfm",
    "vtex", "vmat", "texture", "textures", "surface", "cavity", "ao", "ambient",
    "occlusion", "wear", "grunge", "sticker", "stickers", "anodizing", "hd", "legacy",
}
COLOR_WORDS = {
    "red", "blue", "green", "yellow", "orange", "purple", "pink", "black", "white",
    "grey", "gray", "gold", "silver", "cyan", "teal", "magenta", "brown", "olive",
    "tan", "beige", "crimson", "violet", "turquoise", "bronze", "emerald", "sapphire",
    "ruby", "pearl", "rainbow", "iridescent", "neon", "dark", "light", "bright",
}
COLLECTIONS = {
    "am", "cu", "hy", "sp", "gs", "aq", "an", "so", "ht", "aa", "soe", "soo", "soch",
    "hye", "gsch", "cue", "glove", "handwrap", "bloodhound", "motorcycle", "slick",
    "specialist", "sporty", "operation10",
}


def words(text: str) -> list[str]:
    return [w for w in re.split(r"[^a-z0-9]+", text.lower()) if w]


def parse_kv(text: str) -> dict:
    """Parse KeyValues, merging duplicate blocks the way Valve's loader does.

    Returns the root object. Duplicate blocks are also recorded under
    `__blocks__[key]` so callers can detect the last `paint_kits` block.
    """
    root: dict = {}
    stack = [root]
    pending: list[str | None] = []
    blocks = defaultdict(list)
    key = None
    for match in TOKEN.finditer(text):
        token, brace = match.group(1), match.group(2)
        if brace == "{":
            stack.append({})
            pending.append(key)
            key = None
        elif brace == "}":
            if len(stack) == 1:
                key = None
                continue
            child = stack.pop()
            opened_with = pending.pop()
            parent = stack[-1]
            if opened_with is None:
                parent.update(child)
            else:
                blocks[opened_with].append(child)
                existing = parent.get(opened_with)
                if isinstance(existing, dict):
                    existing.update(child)
                else:
                    parent[opened_with] = child
            key = None
        elif token is not None:
            if key is None:
                key = token
            else:
                stack[-1][key] = token
                key = None
    root["__blocks__"] = blocks
    return root


def read_index(path: Path | None, suffix: str) -> list[dict]:
    if not path or not path.exists():
        return []
    rows = []
    for line in path.read_text(encoding="utf-8-sig").splitlines():
        if not line.strip():
            continue
        vpk_path = line.split(" ")[0]
        if not vpk_path.endswith(suffix):
            continue
        stem = vpk_path.rsplit("/", 1)[-1][: -len(suffix)]
        stem = re.sub(r"_[0-9a-f]{6,}$", "", stem)
        kind, art = classify(stem)
        rows.append({"path": vpk_path, "stem": stem, "kind": kind, "tokens": sorted(art)})
    return rows


def classify(stem: str) -> tuple[str, set[str]]:
    """Return (kind, art tokens) for a texture stem."""
    parts = words(stem)
    format_at = next((index for index, part in enumerate(parts) if part in FORMATS), None)
    search = parts[:format_at] if format_at is not None else parts
    kind = "color"
    if search:
        last = search[-1]
        kind = next((name for name, keys in KIND_WORDS.items() if last in keys), "color")
        if kind == "color":
            for part in reversed(search):
                matched = next((name for name, keys in KIND_WORDS.items() if part in keys), None)
                if matched:
                    kind = matched
                    break
    art = {p for p in search if p not in FORMATS and len(p) >= 3}
    for keys in KIND_WORDS.values():
        art -= keys
    return kind, art


def weapons_in(tokens: list[str]) -> set[str]:
    return {WEAPON_ALIASES[t] for t in tokens if t in WEAPON_ALIASES}


def kit_art_tokens(name: str) -> tuple[list[str], set[str]]:
    tokens = words(name)
    weapons = weapons_in(tokens)
    art = []
    for index, token in enumerate(tokens):
        if index == 0 and token in COLLECTIONS:
            continue
        if token in WEAPON_ALIASES or token in GENERIC or token.isdigit() or len(token) < 4:
            continue
        art.append(token)
    return art, weapons


def prefix_match(kit_token: str, texture_token: str) -> bool:
    if kit_token == texture_token:
        return True
    # Only the texture side may carry extra suffixes (intelligence_tga for
    # am_intelligence_magenta). A texture token that is a prefix of the kit
    # token (bloom for desert_bloom) is treated as a different artwork.
    return len(kit_token) >= 5 and texture_token.startswith(kit_token)


def score_match(kit_tokens: list[str], kit_weapons: set[str], texture: dict) -> dict | None:
    texture_weapons = weapons_in([t for t in re.split(r"[^a-z0-9]+", texture["stem"].lower())])
    if kit_weapons and texture_weapons and kit_weapons.isdisjoint(texture_weapons):
        return None

    matched, via_prefix, unmatched = [], [], []
    for token in kit_tokens:
        hit = next((t for t in texture["tokens"] if prefix_match(token, t)), None)
        if hit is None:
            unmatched.append(token)
        elif hit == token:
            matched.append(token)
        else:
            matched.append(token)
            via_prefix.append(token)

    required = [t for t in kit_tokens if t not in COLOR_WORDS]
    if not required or any(t in unmatched for t in required):
        return None
    if not matched:
        return None

    weapon_hit = bool(kit_weapons & texture_weapons)
    exact_all = not via_prefix and not unmatched
    confidence = "high" if exact_all and (weapon_hit or not texture_weapons) else "medium"
    if len(kit_tokens) == 1 and len(kit_tokens[0]) < 6 and not weapon_hit:
        confidence = "medium"
    return {
        "confidence": confidence,
        "matchedBy": "name-token",
        "matchedTokens": matched,
        "weaponMatch": weapon_hit,
        "strict": exact_all and not unmatched,
    }


def pick(candidates: list[dict]) -> dict:
    candidates = sorted(
        candidates,
        key=lambda row: (
            row["confidence"] != "high",
            not row["weaponMatch"],
            -len(row["matchedTokens"]),
            len(row["texture"]["path"]),
        ),
    )
    best = candidates[0]
    return {**best["texture"], "confidence": best["confidence"],
            "matchedBy": best["matchedBy"], "matchedTokens": best["matchedTokens"]}


def resolve_kit(name: str, legacy: list[dict], assets: list[dict],
                explicit: bool, prefix: str | None) -> tuple[dict, dict, dict]:
    """Return (textures, alternates, evidence)."""
    textures = {kind: None for kind in KINDS}
    alternates = {kind: [] for kind in KINDS}
    evidence = {}

    if explicit and prefix:
        for texture in assets:
            if texture["stem"].lower().startswith(prefix + "_"):
                kind = texture["kind"]
                entry = {**texture, "confidence": "high", "matchedBy": "kit-name-prefix",
                         "matchedTokens": [prefix]}
                if textures[kind] is None:
                    textures[kind] = entry
                elif len(alternates[kind]) < 2:
                    alternates[kind].append(entry)
        evidence["assetPrefix"] = sum(1 for value in textures.values() if value)

    art, weapons = kit_art_tokens(name)
    if art:
        per_kind = defaultdict(list)
        for texture in legacy:
            result = score_match(art, weapons, texture)
            if not result:
                continue
            # Modern kits ship authored artwork under items/assets. A legacy-tree
            # guess is only acceptable when every kit token matches exactly, and
            # it stays medium confidence because the modern material does not
            # declare a legacy dependency.
            if explicit:
                if not result["strict"]:
                    continue
                result["confidence"] = "medium"
            per_kind[texture["kind"]].append({"texture": texture, **result})
        for kind, rows in per_kind.items():
            if textures[kind] is None:
                textures[kind] = pick(rows)
                evidence.setdefault("legacyToken", {})[kind] = len(rows)
            alternates[kind] = [
                {**row["texture"], "confidence": row["confidence"], "matchedBy": row["matchedBy"],
                 "matchedTokens": row["matchedTokens"]}
                for row in sorted(rows, key=lambda row: row["confidence"] != "high")[:2]
                if row["texture"]["path"] != (textures[kind] or {}).get("path")
            ][:2]
    return textures, alternates, evidence


def material_for(kit: dict, composite_index: set[str]) -> dict:
    name = kit["name"]
    explicit = kit.get("composite_material_path")
    if explicit:
        path = explicit + "_c"
        source = "composite_material_path"
    elif kit.get("vmt_path"):
        path = kit["vmt_path"] + "_c"
        source = "vmt_path"
    else:
        path = f"weapons/paints/legacy/{name}.vcompmat_c"
        source = "legacy-convention"
    legacy_vmat = None
    if source == "legacy-convention":
        legacy_vmat = f"materials/models/weapons/customization/paints/vmats/{name}.vmat_c"
    return {
        "composite": path,
        "legacyVmat": legacy_vmat,
        "resolvedFrom": source,
        "present": path.lower() in composite_index if composite_index else None,
    }


def load_finish_mapper():
    if not MAPPER_PATH.is_file():
        return None
    spec = importlib.util.spec_from_file_location("cs2_map_finish_textures", MAPPER_PATH)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def write_finish_map(items: Path, index: Path, refs_paths: list[Path], out: Path) -> dict | None:
    """Write the compact kitId -> {name, weapon, files} map; return its report."""
    mapper = load_finish_mapper()
    if mapper is None:
        print(f"kits.json not written: {MAPPER_PATH.name} missing", file=sys.stderr)
        return None
    refs = mapper.load_refs(refs_paths, [])
    if not refs:
        candidates = [
            path for path in (
                Path("build/finishes-evidence/paint-vmats-refs.txt"),
                Path("build/finishes-evidence/paint-vcompmats-refs.txt"),
                Path("build/finishes-evidence/paint-refs-with-19.txt"),
            ) if path.is_file()
        ]
        refs = mapper.load_refs(candidates, []) if candidates else {}
    if not refs:
        print("kits.json not written: no material refs (pass --material-refs)", file=sys.stderr)
        return None
    mapped, result = mapper.build_map(items, [index], refs)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(mapper.order_map(mapped), indent=2) + "\n", encoding="utf-8")
    return result["report"]


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--items", type=Path, required=True)
    parser.add_argument("--index", type=Path, required=True)
    parser.add_argument("--assets", type=Path)
    parser.add_argument("--composites", type=Path)
    parser.add_argument("--out", type=Path)
    parser.add_argument("--report", type=Path)
    parser.add_argument("--material-refs", type=Path, action="append", default=[],
                        help="Source 2 Viewer -b RERL dump for exact finish mapping (repeatable)")
    parser.add_argument("--map-out", type=Path, default=Path("build/finishes/kits.json"),
                        help="compact kitId -> files map (default: build/finishes/kits.json)")
    parser.add_argument("--no-map", action="store_true", help="skip the compact map")
    args = parser.parse_args()

    if args.out and args.map_out and args.out.resolve() == args.map_out.resolve():
        fallback = args.out.with_name("kits-detail.json")
        print(f"--out is the compact map path; writing the detailed payload to {fallback} instead",
              file=sys.stderr)
        args.out = fallback

    root = parse_kv(args.items.read_text(encoding="utf-8", errors="replace"))
    game = root["items_game"]
    kits = game.get("paint_kits", {})
    rarity = game.get("paint_kits_rarity", {})
    blocks = root["__blocks__"]
    last_block = blocks.get("paint_kits", [])[-1] if blocks.get("paint_kits") else {}
    last_names = {kit["name"] for kit in last_block.values() if isinstance(kit, dict) and kit.get("name")}

    legacy = read_index(args.index, ".vtex_c")
    legacy = [row for row in legacy if "/vmats/" not in row["path"] and "/shared/" not in row["path"]]
    assets = read_index(args.assets, ".vtex_c")
    composites = set()
    if args.composites and args.composites.exists():
        composites = {line.split(" ")[0].lower() for line in
                      args.composites.read_text(encoding="utf-8-sig").splitlines() if line.strip()}

    pairs = defaultdict(set)
    for block in game.get("item_sets", {}).values():
        if not isinstance(block, dict):
            continue
        for key in block.get("items") or {}:
            if key.startswith("[") and "]weapon_" in key:
                pairs[key[1:key.index("]")]].add(key[key.index("]") + 1:])

    weapons = []
    finishes_by_weapon = defaultdict(list)
    for kit_name, kit_weapons in pairs.items():
        for weapon_name in kit_weapons:
            finishes_by_weapon[weapon_name].append(kit_name)
    for section in ("prefabs", "items"):
        for key, entry in (game.get(section) or {}).items():
            if not isinstance(entry, dict) or "paint_data" not in entry:
                continue
            weapon_name = entry.get("name") or key.removesuffix("_prefab")
            slots = []
            for slot_name, slot in entry["paint_data"].items():
                if not slot_name.startswith("PaintableMaterial"):
                    continue
                slots.append({"slot": slot_name, "name": slot.get("Name"),
                              "origMat": slot.get("OrigMat"),
                              "viewmodelDim": slot.get("ViewmodelDim"),
                              "worldDim": slot.get("WorldDim"),
                              "baseTextureOverride": slot.get("BaseTextureOverride"),
                              "weaponLength": slot.get("WeaponLength"),
                              "uvScale": slot.get("UVScale"),
                              "finishes": sorted(finishes_by_weapon.get(weapon_name, []))})
            weapons.append({"name": weapon_name, "section": section, "key": key,
                            "model": entry.get("model_player"), "slots": slots})

    rows = []
    for kit_id, kit in kits.items():
        if not isinstance(kit, dict) or not kit.get("name"):
            continue
        name = kit["name"]
        explicit = bool(kit.get("composite_material_path"))
        material = material_for(kit, composites)
        glove = bool(kit.get("vmt_path")) or material["composite"].startswith("gloves/") \
            or material["composite"].startswith("materials/models/weapons/customization/paints_gloves")
        scope = "glove" if glove else ("default" if name in ("default", "workshop_default") else "weapon")
        prefix = name.lower() if explicit else None
        textures, alternates, evidence = resolve_kit(name, legacy, assets, explicit, prefix)
        row = {
            "kitIndex": kit_id,
            "name": name,
            "display": kit.get("description_string") or None,
            "descriptionTag": kit.get("description_tag") or None,
            "rarity": rarity.get(name),
            "style": kit.get("style"),
            "wear": {
                "default": kit.get("wear_default"),
                "min": kit.get("wear_remap_min"),
                "max": kit.get("wear_remap_max"),
            },
            "seed": kit.get("seed"),
            "useLegacyModel": kit.get("use_legacy_model"),
            "scope": scope,
            "inLastPaintKitsBlock": name in last_names,
            "weapons": sorted(pairs.get(name, [])),
            "material": material,
            "textures": textures,
            "alternates": {kind: rows for kind, rows in alternates.items() if rows},
            "previewReady": textures["color"] is not None,
            "complete4": all(textures[kind] is not None for kind in REQUIRED_KINDS),
        }
        rows.append(row)

    def stats(subset: list[dict]) -> dict:
        return {
            "kits": len(subset),
            "colorResolved": sum(1 for row in subset if row["textures"]["color"]),
            "normalResolved": sum(1 for row in subset if row["textures"]["normal"]),
            "roughResolved": sum(1 for row in subset if row["textures"]["rough"]),
            "maskResolved": sum(1 for row in subset if row["textures"]["mask"]),
            "aoResolved": sum(1 for row in subset if row["textures"]["ao"]),
            "complete4": sum(1 for row in subset if row["complete4"]),
            "previewReady": sum(1 for row in subset if row["previewReady"]),
            "materialPresent": sum(1 for row in subset if row["material"]["present"]),
        }

    explicit_rows = [row for row in rows if row["material"]["resolvedFrom"] == "composite_material_path"]
    last_rows = [row for row in rows if row["inLastPaintKitsBlock"]]
    weapon_rows = [row for row in rows if row["scope"] == "weapon"]
    glove_rows = [row for row in rows if row["scope"] == "glove"]

    explicit_legacy_only = 0
    for row in explicit_rows:
        art, kit_weapons = kit_art_tokens(row["name"])
        kinds = {kind: any((match := score_match(art, kit_weapons, texture)) and match["strict"]
                           for texture in legacy if texture["kind"] == kind)
                 for kind in REQUIRED_KINDS} if art else {}
        if all(kinds.get(kind) for kind in REQUIRED_KINDS):
            explicit_legacy_only += 1

    counts = {
        "kitsTotal": len(rows),
        "kitsWeapon": len(weapon_rows),
        "kitsGlove": len(glove_rows),
        "kitsDefault": len(rows) - len(weapon_rows) - len(glove_rows),
        "kitsWithCompositeMaterialPath": len(explicit_rows),
        "kitsWithCompositeMaterialPathWeapon": sum(1 for row in explicit_rows if row["scope"] == "weapon"),
        "kitsWithCompositeMaterialPathGlove": sum(1 for row in explicit_rows if row["scope"] == "glove"),
        "kitsInLastPaintKitsBlock": len(last_rows),
        "explicitComplete4UsingLegacyTreeOnly": explicit_legacy_only,
        "all": stats(rows),
        "weapon": stats(weapon_rows),
        "explicit332": stats(explicit_rows),
        "explicitWeapon": stats([row for row in explicit_rows if row["scope"] == "weapon"]),
        "lastBlock": stats(last_rows),
    }
    payload = {
        "schemaVersion": 1,
        "generatedAt": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "source": {
            "itemsGame": str(args.items).replace("\\", "/"),
            "itemsGameBytes": args.items.stat().st_size,
            "legacyIndex": str(args.index).replace("\\", "/") if args.index else None,
            "legacyTexturePaths": len(legacy),
            "assetIndex": str(args.assets).replace("\\", "/") if args.assets else None,
            "assetTexturePaths": len(assets),
        },
        "counts": counts,
        "weapons": weapons,
        "kits": rows,
    }

    if args.out:
        args.out.parent.mkdir(parents=True, exist_ok=True)
        args.out.write_text(json.dumps(payload, indent=2), encoding="utf-8")
    if args.report:
        args.report.parent.mkdir(parents=True, exist_ok=True)
        args.report.write_text(render_report(payload), encoding="utf-8")

    finish_map = None
    if not args.no_map:
        finish_map = write_finish_map(args.items, args.index, args.material_refs, args.map_out)

    summary = {
        "counts": counts,
        "index": {"legacy": len(legacy), "assets": len(assets)},
        "finishMap": finish_map,
        "finishMapOut": str(args.map_out).replace("\\", "/") if finish_map else None,
    }
    print(json.dumps(summary, indent=2))
    return 0


def render_report(payload: dict) -> str:
    counts = payload["counts"]
    lines = [
        "# CS2 paint-kit resolution",
        "",
        f"Generated {payload['generatedAt']} from `{payload['source']['itemsGame']}` "
        f"({payload['source']['itemsGameBytes']} bytes), "
        f"{payload['source']['legacyTexturePaths']} legacy paint textures and "
        f"{payload['source']['assetTexturePaths']} modern paint textures.",
        "",
        "## Counts",
        "",
        "| subset | kits | color | normal | rough | mask | complete (4/4) | preview-ready | material present |",
        "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
    ]
    for key, label in (("all", "all paint kits"), ("weapon", "weapon kits"),
                       ("explicit332", "composite_material_path kits"),
                       ("explicitWeapon", "  of which weapon kits"),
                       ("lastBlock", "last paint_kits block")):
        row = counts[key]
        lines.append(f"| {label} | {row['kits']} | {row['colorResolved']} | {row['normalResolved']} | "
                     f"{row['roughResolved']} | {row['maskResolved']} | {row['complete4']} | "
                     f"{row['previewReady']} | {row['materialPresent']} |")
    lines += [
        "",
        f"- `complete (4/4)` means color, normal, rough and mask each resolved to a distinct texture path.",
        f"- The table has {counts['kitsTotal']} unique kits; {counts['kitsWithCompositeMaterialPath']} carry an explicit "
        f"`composite_material_path` ({counts['kitsWithCompositeMaterialPathWeapon']} weapon, "
        f"{counts['kitsWithCompositeMaterialPathGlove']} glove). The last `paint_kits` block contains exactly those "
        f"{counts['kitsInLastPaintKitsBlock']} kits, which is why an earlier count reported 332 instead of the full table.",
        f"- `explicitComplete4UsingLegacyTreeOnly`: **{counts['explicitComplete4UsingLegacyTreeOnly']}** of "
        f"{counts['kitsWithCompositeMaterialPath']} explicit-path kits resolve all four kinds against the 2243-path "
        f"legacy tree alone; their authored art lives under `items/assets/paintkits/`, not that tree.",
        "",
        "## Method",
        "",
        "- Kit names are split into tokens; collection prefixes, weapon names, format words and generic "
        "paint words are dropped.",
        "- A candidate texture must match every remaining kit token (color words may be unmatched). "
        "A candidate naming a different weapon than the kit is rejected.",
        "- Kind is the token before the format suffix (`_normal_tga`, `_rough_psd`, `_masks_tga`); "
        "anything else is color.",
        "- For kits with `composite_material_path`, `items/assets/paintkits/<kit>_*` name-prefix matches "
        "take priority because those files are authored per kit.",
        "",
    ]
    return "\n".join(lines)


if __name__ == "__main__":
    sys.exit(main())
