"""Map CS2 paint kits to their colour / normal / rough / mask textures.

The authoritative link between a paint kit and the textures it paints with is the
kit's material, not its name.  Legacy kits resolve by exact material name:

    materials/models/weapons/customization/paints/vmats/<kit name>.vmat_c

and newer kits use the explicit `composite_material_path` field in
`scripts/items/items_game.txt`.  A material's external resource list (the RERL
block) names every texture it consumes.  This tool reads those lists, keeps kit
art under the legacy tree or `items/assets/paintkits/`, and classifies each path
from the suffix next to the image format:

    ..._normal_tga_<hash>.vtex        -> normal
    ..._normal_map_texture_tga_<hash>.vtex -> normal
    ..._rough_psd_<hash>.vtex         -> rough
    ..._masks_tga_<hash>.vtex         -> mask
    ..._albedo_texture_tga_<hash>.vtex -> color
    ..._<tga|psd|png>_<hash>.vtex     -> color (no explicit kind token)

It then writes the compact picker map `build/finishes/kits.json`:

    {"<kitId>": {"name": ..., "weapon": ..., "files": {color, normal, rough, mask}}}

and can print or write a per-weapon complete/partial report.  Read-only against
the depot.  Nothing is extracted into or installed into a game pack.  To produce
the RERL evidence without touching the depot, run Source 2 Viewer with `-b RERL`
(which only prints resource references), or point this tool at a folder of
decompiled `.vmat` / `.vcompmat` files.

usage:
  python.exe tools/cs2/map-finish-textures.py \
      --items build/finish-schema-evidence/items_game.txt \
      --index build/counter-strike-export/paint-index.txt \
      --refs build/finishes-evidence/paint-vmats-refs.txt \
      --refs build/finishes-evidence/paint-vcompmats-refs.txt \
      --out build/finishes/kits.json \
      --report build/finishes/kits-map-report.json \
      --markdown build/finishes/kits-map-report.md

  # or let it call Source 2 Viewer itself (still read-only):
  python.exe tools/cs2/map-finish-textures.py --items ... --index ... \
      --depot build/counter-strike-export/weapon-depot2/game/csgo \
      --s2v build/counter-strike-export/source2viewer-cli/Source2Viewer-CLI.exe
"""

from __future__ import annotations

import argparse
import importlib.util
import json
import re
import subprocess
import sys
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path

PAINT_ROOT = "materials/models/weapons/customization/paints/"
LEGACY_MATERIAL_ROOT = PAINT_ROOT + "vmats/"
# Modern kits ship their authored art outside the 2,243-path legacy tree.  A
# material RERL block is still the authority; these roots only widen the set of
# paths that can be a kit texture.
PAINT_ROOTS = (
    PAINT_ROOT,
    "items/assets/paintkits/",
    "gloves/paints/",
    "materials/models/weapons/customization/paints_gloves/",
)
EXCLUDED_TEXTURE_PARTS = ("/default/", "/shared/", "/templates/", "/vmats/")
KINDS = ("color", "normal", "rough", "mask")
FORMATS = {"tga", "psd", "png", "tif", "tiff", "exr", "pfm", "dds", "bmp"}
KIND_WORDS = {
    "normal": {"normal", "normals", "nrm", "bump", "normalmap"},
    "rough": {"rough", "roughness", "gloss", "glossiness", "metal", "metalness", "spec", "specular"},
    "mask": {"mask", "masks"},
    "color": {"albedo", "albedos", "color", "colour", "basecolor", "diffuse"},
}
# `albedo_texture_tga` and `normal_map_texture_tga` put bridge words between the
# kind and the format; walk back over these before giving up on the suffix.
KIND_BRIDGES = {"texture", "textures", "tex", "map", "material"}
AUXILIARY_WORDS = {
    "ao", "ambient", "occlusion", "cavity", "position", "pos", "surface", "alpha",
    "height", "paintao", "paintmask",
}
_READ_PAINT_KITS = None

# A small alias table is only used when item_sets does not name a weapon.
WEAPON_ALIASES = {
    "ak": "ak47", "ak47": "ak47",
    "m4a1": "m4a1", "m4a1s": "m4a1", "m4a1_s": "m4a1",
    "m4a4": "m4a4",
    "usp": "usp", "usps": "usp", "usp_s": "usp",
    "glock": "glock", "glock18": "glock",
    "hkp2000": "hkp2000", "p2000": "hkp2000", "p2k": "hkp2000",
    "p250": "p250", "cz75": "cz75a", "cz75a": "cz75a",
    "fiveseven": "fiveseven", "tec9": "tec9",
    "elite": "elite", "dualberettas": "elite", "duals": "elite",
    "revolver": "revolver", "r8": "revolver",
    "deagle": "deagle", "deserteagle": "deagle",
    "awp": "awp", "ssg08": "ssg08", "ssg": "ssg08",
    "scar20": "scar20", "g3sg1": "g3sg1",
    "aug": "aug", "famas": "famas", "galil": "galilar", "galilar": "galilar",
    "sg553": "sg556", "sg556": "sg556",
    "m249": "m249", "negev": "negev",
    "nova": "nova", "xm1014": "xm1014", "mag7": "mag7", "sawedoff": "sawedoff",
    "bizon": "bizon", "mac10": "mac10", "mp7": "mp7", "mp9": "mp9",
    "mp5": "mp5sd", "mp5sd": "mp5sd", "ump45": "ump45", "p90": "p90",
    "taser": "taser", "zeus": "taser",
    "knife": "knife", "bayonet": "knife", "bowie": "knife", "butterfly": "knife",
    "falchion": "knife", "flip": "knife", "gut": "knife", "karambit": "knife",
    "kukri": "knife", "m9": "knife", "navaja": "knife", "nomad": "knife",
    "paracord": "knife", "push": "knife", "skeleton": "knife", "stiletto": "knife",
    "talon": "knife", "ursus": "knife", "classic": "knife", "huntsman": "knife",
}
_TOKEN = re.compile(r'"((?:[^"\\]|\\.)*)"|([{}])|(//[^\n]*)|([^\s{}"]+)')
_BLOCK_HEADER = re.compile(r"^\[\d+/\d+\]\s+.*?:(?P<material>[A-Za-z0-9_./\\-]+\.(?:vmat|vcompmat)_c)\s*$")
_RESOURCE_NAME = re.compile(r'(?:CResourceString\s+m_pResourceName\s*=\s*|resource_name:)"([^"]+)"')
_VTEX_REF = re.compile(r"([A-Za-z0-9_./\\-]+\.vtex)\b")
_MATERIAL_NAME = re.compile(r'm_materialName\s*=\s*"([^"]+)"')


# ----------------------------------------------------------------------------
# KeyValues
# ----------------------------------------------------------------------------

def _read_paint_kits_module():
    """Load the shared KeyValues parser from read-paint-kits.py.

    That module owns the audit schema and the duplicate-block merge rules used
    for `items_game.txt`; the compact mapper reuses the same parser so both maps
    always see the same kit table.  Loading is lazy because read-paint-kits.py
    also imports this module for the compact-map step.
    """
    global _READ_PAINT_KITS
    if _READ_PAINT_KITS is not None:
        return _READ_PAINT_KITS
    path = Path(__file__).with_name("read-paint-kits.py")
    if not path.is_file():
        return None
    spec = importlib.util.spec_from_file_location("cs2_read_paint_kits", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    _READ_PAINT_KITS = module
    return module


def parse_kv(text: str) -> dict:
    """Parse Valve KeyValues with the parser shared with read-paint-kits.py."""
    shared = _read_paint_kits_module()
    if shared is not None:
        return shared.parse_kv(text)
    return _parse_kv_fallback(text)


def _parse_kv_fallback(text: str) -> dict:
    """Parser fallback if read-paint-kits.py is unavailable.

    Handles quoted and unquoted tokens, `//` comments and nested blocks.  When a
    key appears twice and both values are blocks, the later block extends the
    earlier one instead of replacing it.
    """
    root: dict = {}
    stack = [root]
    opened: list[str | None] = []
    key = None
    for match in _TOKEN.finditer(text):
        quoted, brace, comment, bare = match.groups()
        if comment is not None:
            continue
        if brace == "{":
            opened.append(key)
            stack.append({})
            key = None
        elif brace == "}":
            if len(stack) == 1:
                key = None
                continue
            child = stack.pop()
            name = opened.pop() if opened else None
            parent = stack[-1]
            if name is None:
                parent.update(child)
            else:
                existing = parent.get(name)
                if isinstance(existing, dict):
                    existing.update(child)
                else:
                    parent[name] = child
            key = None
        else:
            token = quoted if quoted is not None else bare
            if token is None:
                continue
            if key is None:
                key = token
            else:
                stack[-1][key] = token
                key = None
    return root


# ----------------------------------------------------------------------------
# Source 2 Viewer RERL dumps
# ----------------------------------------------------------------------------

def _normal_path(path: str) -> str:
    return path.replace("\\", "/").strip().lower()


def parse_refs_text(text: str) -> dict[str, list[str]]:
    """Parse `Source2Viewer-CLI -b RERL` output into material -> texture refs."""
    materials: dict[str, list[str]] = {}
    current = None
    for line in text.splitlines():
        header = _BLOCK_HEADER.match(line)
        if header:
            current = _normal_path(header.group("material"))
            materials.setdefault(current, [])
            continue
        if current is None:
            continue
        found = _RESOURCE_NAME.search(line)
        if found:
            ref = _normal_path(found.group(1))
            if ref not in materials[current]:
                materials[current].append(ref)
    return materials


def parse_decompiled_materials(root: Path) -> dict[str, list[str]]:
    """Parse decompiled .vmat/.vcompmat text files into material -> texture refs."""
    materials: dict[str, list[str]] = {}
    for path in sorted(root.rglob("*")):
        if not path.is_file() or path.suffix.lower() not in {".vmat", ".vcompmat", ".txt"}:
            continue
        text = path.read_text(encoding="utf-8", errors="replace")
        name = _MATERIAL_NAME.search(text)
        material = _normal_path(name.group(1) if name else path.as_posix())
        if material.endswith((".vmat", ".vcompmat")):
            material += "_c"
        refs = materials.setdefault(material, [])
        for found in _VTEX_REF.finditer(text):
            ref = _normal_path(found.group(1))
            if ref not in refs:
                refs.append(ref)
    return materials


def load_refs(paths: list[Path], directories: list[Path]) -> dict[str, list[str]]:
    materials: dict[str, list[str]] = {}
    for path in paths:
        if not path.exists():
            raise SystemExit(f"refs file not found: {path}")
        materials.update(parse_refs_text(path.read_text(encoding="utf-8", errors="replace")))
    for directory in directories:
        if not directory.is_dir():
            raise SystemExit(f"refs directory not found: {directory}")
        for material, refs in parse_decompiled_materials(directory).items():
            merged = materials.setdefault(material, [])
            for ref in refs:
                if ref not in merged:
                    merged.append(ref)
    return materials


def collect_refs_with_s2v(depots: list[Path], s2v: Path, cache: Path | None,
                          filters: list[str]) -> dict[str, list[str]]:
    """Run Source 2 Viewer in RERL-print mode.  The depot is only read."""
    if not s2v.is_file():
        raise SystemExit(f"Source 2 Viewer CLI not found: {s2v}")
    inputs = ",".join(str(path) for path in depots)
    command = [
        str(s2v), "-i", inputs, "--recursive_vpk",
        "-e", "vmat_c,vcompmat_c",
        "-f", ",".join(filters),
        "-b", "RERL",
    ]
    completed = subprocess.run(command, capture_output=True, text=True,
                               encoding="utf-8", errors="replace")
    if cache:
        cache.parent.mkdir(parents=True, exist_ok=True)
        cache.write_text(completed.stdout, encoding="utf-8")
        cache.with_suffix(cache.suffix + ".err").write_text(completed.stderr, encoding="utf-8")
    materials = parse_refs_text(completed.stdout)
    if not materials:
        raise SystemExit("Source 2 Viewer produced no material refs; pass --refs instead")
    return materials


# ----------------------------------------------------------------------------
# Texture matrix
# ----------------------------------------------------------------------------

def texture_stem(path: str) -> str:
    name = path.rsplit("/", 1)[-1]
    for suffix in (".vtex_c", ".vtex"):
        if name.endswith(suffix):
            return name[: -len(suffix)]
    return name


def classify_texture(path: str) -> tuple[str | None, str | None]:
    """Return (slot, auxiliary-kind) for a texture path.

    Slot is one of color/normal/rough/mask, or None when the file is an
    auxiliary input (AO, cavity, position, surface, alpha) that the requested
    schema does not carry.  The kind is taken from the token next to the image
    format, walking back over bridge words such as `texture` and `map` so both
    legacy (`_normal_tga`) and modern (`_normal_map_texture_tga`) names resolve.
    """
    tokens = [token for token in re.split(r"[^a-z0-9]+", texture_stem(path)) if token]
    kind_at = None
    for index, token in enumerate(tokens):
        if token in FORMATS and index > 0:
            kind_at = index - 1
            break
    if kind_at is None:
        return "color", None

    def slot_for(token: str) -> str | None:
        for slot, words in KIND_WORDS.items():
            if token in words:
                return slot
        return None

    token = tokens[kind_at]
    slot = slot_for(token)
    if slot is not None:
        return slot, None
    if token in AUXILIARY_WORDS:
        return None, token
    if token in KIND_BRIDGES:
        for index in range(kind_at - 1, -1, -1):
            token = tokens[index]
            slot = slot_for(token)
            if slot is not None:
                return slot, None
            if token in AUXILIARY_WORDS:
                return None, token
            if token not in KIND_BRIDGES:
                break
    return "color", None


def runtime_vtex(path: str) -> str:
    return path[:-2] if path.endswith("_c") else path


def paint_textures(refs: list[str], roots: tuple[str, ...] = PAINT_ROOTS) -> list[str]:
    out = []
    for ref in refs:
        if not (ref.endswith(".vtex") or ref.endswith(".vtex_c")):
            continue
        if not any(ref.startswith(root) for root in roots):
            continue
        if any(part in ref for part in EXCLUDED_TEXTURE_PARTS):
            continue
        ref = runtime_vtex(ref)
        if ref not in out:
            out.append(ref)
    return out


def read_vtex_index(paths: list[Path], roots: tuple[str, ...] = PAINT_ROOTS) -> set[str]:
    """Read VPK index listings and return paint `.vtex` paths (no `_c`)."""
    index: set[str] = set()
    for path in paths:
        if not path.exists():
            raise SystemExit(f"texture index not found: {path}")
        for line in path.read_text(encoding="utf-8-sig", errors="replace").splitlines():
            if not line.strip():
                continue
            entry = _normal_path(line.split()[0])
            if not any(entry.startswith(root) for root in roots):
                continue
            if any(part in entry for part in EXCLUDED_TEXTURE_PARTS):
                continue
            if entry.endswith(".vtex_c"):
                index.add(entry[:-2])
            elif entry.endswith(".vtex"):
                index.add(entry)
    return index


# ----------------------------------------------------------------------------
# Kit / weapon tables
# ----------------------------------------------------------------------------

def weapon_pairs(game: dict) -> dict[str, set[str]]:
    pairs: dict[str, set[str]] = defaultdict(set)
    for block in (game.get("item_sets") or {}).values():
        if not isinstance(block, dict):
            continue
        for key in block.get("items") or {}:
            if not (key.startswith("[") and "]weapon_" in key):
                continue
            kit = key[1:key.index("]")].strip().lower()
            weapon = key[key.index("]") + 1 :].strip()
            pairs[kit].add(weapon)
    return pairs


def weapon_from_name(name: str) -> str | None:
    tokens = [token for token in re.split(r"[^a-z0-9]+", name.lower()) if token]
    for token in tokens:
        alias = WEAPON_ALIASES.get(token)
        if alias:
            return "weapon_knife" if alias == "knife" else f"weapon_{alias}"
    return None


def pick_weapon(name: str, weapons: set[str]) -> str | None:
    if not weapons:
        return weapon_from_name(name)
    if len(weapons) == 1:
        return next(iter(weapons))
    from_name = weapon_from_name(name)
    if from_name in weapons:
        return from_name
    return sorted(weapons)[0]


def kit_materials(kit: dict) -> list[str]:
    """Material paths that can carry this kit's texture refs."""
    paths = []
    name = (kit.get("name") or "").strip()
    if name:
        paths.append(f"{LEGACY_MATERIAL_ROOT}{name.lower()}.vmat_c")
    composite = kit.get("composite_material_path")
    if composite:
        paths.append(_normal_path(composite) + "_c")
    vmt = kit.get("vmt_path")
    if vmt:
        paths.append(_normal_path(vmt) + "_c")
    return paths


def choose(candidates: list[str], kit_name: str) -> tuple[str | None, list[str]]:
    if not candidates:
        return None, []
    kit_tokens = {token for token in re.split(r"[^a-z0-9]+", kit_name.lower()) if len(token) >= 4}

    def score(path: str) -> tuple:
        name = texture_stem(path)
        tokens = {token for token in re.split(r"[^a-z0-9]+", name.lower()) if token}
        return (
            "missing" in name or "default" in name,
            -len(kit_tokens & tokens),
            len(path),
            path,
        )

    ordered = sorted(dict.fromkeys(candidates), key=score)
    return ordered[0], ordered[1:]


# ----------------------------------------------------------------------------
# Map builder
# ----------------------------------------------------------------------------

def build_map(items: Path, index_paths: list[Path], refs: dict[str, list[str]],
              include_modern: bool = True) -> tuple[dict, dict]:
    game = parse_kv(items.read_text(encoding="utf-8", errors="replace")).get("items_game") or {}
    kits = game.get("paint_kits") or {}
    pairs = weapon_pairs(game)
    roots = PAINT_ROOTS if include_modern else (PAINT_ROOT,)

    # Modern kits reference items/assets/paintkits/**; include that listing when
    # it sits next to items_game.txt so index coverage is still exact.
    index_paths = list(index_paths)
    if include_modern:
        for candidate in (
            items.parent / "paint-vpk-items-assets.txt",
            Path("build/finish-schema-evidence/paint-vpk-items-assets.txt"),
        ):
            if candidate.is_file() and candidate not in index_paths:
                index_paths.append(candidate)
    index = read_vtex_index(index_paths, roots)

    kits_by_name: dict[str, list[tuple[str, dict]]] = defaultdict(list)
    for kit_id, kit in kits.items():
        if isinstance(kit, dict) and kit.get("name"):
            kits_by_name[kit["name"].strip().lower()].append((kit_id, kit))
    explicit_names = {
        name for name, entries in kits_by_name.items()
        if any(kit.get("composite_material_path") for _, kit in entries)
    }

    def kit_scope(kit: dict) -> str:
        composite = (kit.get("composite_material_path") or "").lower()
        if kit.get("vmt_path") or composite.startswith(
            ("gloves/", "materials/models/weapons/customization/paints_gloves")
        ):
            return "glove"
        if (kit.get("name") or "").lower() in ("default", "workshop_default"):
            return "default"
        return "weapon"

    mapped: dict[str, dict] = {}
    detail: dict[str, dict] = {}
    unresolved: list[dict] = []
    material_stats = Counter()
    slot_counts = Counter()
    auxiliary = Counter()
    missing_from_index: set[str] = set()

    for name_lower, entries in kits_by_name.items():
        found_refs: list[str] = []
        materials: list[str] = []
        for kit_id, kit in entries:
            for material in kit_materials(kit):
                refs_for = refs.get(material)
                if refs_for is None:
                    continue
                materials.append(material)
                found_refs.extend(refs_for)

        if not materials:
            material_stats["no-material"] += 1
            unresolved.append({"name": entries[0][1]["name"], "reasonKey": "no-material",
                               "reason": "no material RERL record (absent or outside downloaded chunks)"})
            continue
        paint_refs = paint_textures(found_refs, roots)
        if not paint_refs:
            material_stats["material-without-paint-refs"] += 1
            unresolved.append({"name": entries[0][1]["name"], "reasonKey": "no-paint-refs",
                               "reason": "material has no paint texture refs",
                               "materials": materials})
            continue

        by_kind: dict[str, list[str]] = defaultdict(list)
        skipped: list[str] = []
        for ref in paint_refs:
            slot, aux = classify_texture(ref)
            if ref not in index:
                missing_from_index.add(ref)
            if slot is None:
                auxiliary[aux or "unknown"] += 1
                skipped.append(ref)
                continue
            if ref not in by_kind[slot]:
                by_kind[slot].append(ref)

        files: dict[str, str | None] = {}
        alternates: dict[str, list[str]] = {}
        for kind in KINDS:
            chosen, rest = choose(by_kind.get(kind, []), entries[0][1]["name"])
            files[kind] = chosen
            if rest:
                alternates[kind] = rest[:3]
            if chosen:
                slot_counts[kind] += 1

        if not any(files.values()):
            material_stats["only-auxiliary-textures"] += 1
            unresolved.append({"name": entries[0][1]["name"], "reasonKey": "only-auxiliary",
                               "reason": "only auxiliary textures",
                               "materials": materials, "auxiliary": skipped})
            continue

        kit_id, kit = entries[0]
        name = kit["name"]
        weapons = pairs.get(name_lower, set())
        weapon = pick_weapon(name, weapons)
        mapped[kit_id] = {"name": name, "weapon": weapon, "files": files}
        detail[kit_id] = {
            "name": name,
            "weapon": weapon,
            "weapons": sorted(weapons),
            "scope": kit_scope(kit),
            "explicit": name_lower in explicit_names,
            "materials": materials,
            "files": files,
            "alternates": alternates,
            "auxiliary": skipped,
        }
        material_stats["resolved"] += 1

    def blank_stats() -> dict:
        return {
            "kits": 0, "mapped": 0, "unresolved": 0,
            "complete": 0, "colorNormal": 0, "partial": 0,
            "color": 0, "normal": 0, "rough": 0, "mask": 0,
        }

    def add_row(stats: dict, row: dict) -> None:
        files = row["files"]
        stats["kits"] += 1
        stats["mapped"] += 1
        if all(files.get(kind) for kind in KINDS):
            stats["complete"] += 1
        else:
            stats["partial"] += 1
        if files.get("color") and files.get("normal"):
            stats["colorNormal"] += 1
        for kind in KINDS:
            if files.get(kind):
                stats[kind] += 1

    by_weapon: dict[str, dict] = defaultdict(blank_stats)
    for row in mapped.values():
        add_row(by_weapon[row["weapon"] or "unassigned"], row)

    explicit_by_weapon: dict[str, dict] = defaultdict(blank_stats)
    mapped_by_name = {row["name"].lower(): row for row in mapped.values()}
    for name_lower in sorted(explicit_names):
        kit = kits_by_name[name_lower][0][1]
        weapon = pick_weapon(kit["name"], pairs.get(name_lower, set()))
        key = "gloves" if kit_scope(kit) == "glove" else (weapon or "unassigned")
        stats = explicit_by_weapon[key]
        stats["kits"] += 1
        row = mapped_by_name.get(name_lower)
        if row is None:
            stats["unresolved"] += 1
        else:
            add_row(stats, row)

    def sorted_stats(source: dict[str, dict]) -> dict[str, dict]:
        return dict(sorted(source.items(), key=lambda item: (-item[1]["kits"], item[0])))

    complete = sum(1 for row in mapped.values()
                   if row["files"]["color"] and row["files"]["normal"])
    color_only = sum(1 for row in mapped.values()
                     if row["files"]["color"] and not any(
                         row["files"][kind] for kind in ("normal", "rough", "mask")))
    complete_all_four = sum(1 for row in mapped.values() if all(row["files"].values()))
    explicit_rows = [row for name, row in mapped_by_name.items() if name in explicit_names]
    explicit_legacy = sum(
        1 for row in explicit_rows
        if any(path and path.startswith(PAINT_ROOT) for path in row["files"].values())
    )
    explicit_unresolved = [
        row for row in unresolved if row["name"].lower() in explicit_names
    ]
    reason_counts = Counter(row.get("reasonKey", "unknown") for row in unresolved)
    report = {
        "kitsInItemsGame": sum(len(entries) for entries in kits_by_name.values()),
        "kitsWithName": len(kits_by_name),
        "kitsMapped": len(mapped),
        "completeColorNormal": complete,
        "partial": len(mapped) - complete,
        "partialColorOnly": color_only,
        "partialHasRoughOrMaskNoNormal": len(mapped) - complete - color_only,
        "completeAllFour": complete_all_four,
        "unresolved": len(unresolved),
        "unresolvedByReason": dict(reason_counts),
        "slotCounts": {kind: slot_counts[kind] for kind in KINDS},
        "auxiliarySkipped": dict(auxiliary),
        "materialStats": dict(material_stats),
        "weaponsMissing": sum(1 for row in mapped.values() if row["weapon"] is None),
        "textureIndexPaths": len(index),
        "indexFiles": [str(path).replace("\\", "/") for path in index_paths],
        "referencedTexturesNotInIndex": len(missing_from_index),
        "explicitKits": len(explicit_names),
        "explicitMapped": len(explicit_rows),
        "explicitCompleteAllFour": sum(1 for row in explicit_rows if all(row["files"].values())),
        "explicitCompleteColorNormal": sum(
            1 for row in explicit_rows if row["files"]["color"] and row["files"]["normal"]
        ),
        "explicitUnresolved": len(explicit_unresolved),
        "explicitMappedViaLegacyTree": explicit_legacy,
        "explicitByWeapon": sorted_stats(explicit_by_weapon),
        "byWeapon": sorted_stats(by_weapon),
        "unresolvedSample": unresolved[:25],
        "explicitUnresolvedSample": explicit_unresolved[:25],
    }
    return mapped, {"report": report, "detail": detail, "missingFromIndex": sorted(missing_from_index)}


def order_map(mapped: dict) -> dict:
    """Order numeric kit ids ascending, then any non-numeric ids."""
    return dict(sorted(
        mapped.items(),
        key=lambda item: (not item[0].isdigit(), int(item[0]) if item[0].isdigit() else 0, item[0]),
    ))


def render_report(result: dict) -> dict:
    report = result["report"]
    return {
        "generatedAt": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "report": report,
        "detail": result["detail"],
        "referencedTexturesNotInIndex": result["missingFromIndex"][:50],
    }


def render_markdown(result: dict) -> str:
    report = result["report"]
    lines = [
        "# CS2 finish texture map",
        "",
        f"Generated {datetime.now(timezone.utc).isoformat(timespec='seconds')}.",
        "",
        "## Summary",
        "",
        "| Metric | Count |",
        "| --- | ---: |",
        f"| Paint kits in `items_game.txt` | {report['kitsWithName']} |",
        f"| Kits mapped to at least one texture | {report['kitsMapped']} |",
        f"| Kits with color + normal | {report['completeColorNormal']} |",
        f"| Kits with all four slots | {report['completeAllFour']} |",
        f"| Unresolved kits | {report['unresolved']} |",
        f"| Texture paths in the indexes | {report['textureIndexPaths']} |",
        f"| Referenced textures missing from the indexes | {report['referencedTexturesNotInIndex']} |",
        "",
        "A kit is **complete** when `color`, `normal`, `rough` and `mask` each resolve to a "
        "distinct texture path.  `color + normal` is reported separately because many CS2 "
        "finishes intentionally use the default roughness/mask.",
        "",
        "## The 332 `composite_material_path` kits",
        "",
        "| Metric | Count |",
        "| --- | ---: |",
        f"| Explicit kits | {report['explicitKits']} |",
        f"| Mapped to at least one texture | {report['explicitMapped']} |",
        f"| Mapped via the 2,243-path legacy tree | {report['explicitMappedViaLegacyTree']} |",
        f"| Color + normal | {report['explicitCompleteColorNormal']} |",
        f"| Complete (4/4) | {report['explicitCompleteAllFour']} |",
        f"| Unresolved | {report['explicitUnresolved']} |",
        "",
        "The explicit kits reference `items/assets/paintkits/**` or glove materials, not the "
        "legacy `materials/models/weapons/customization/paints/**` tree.  Modern kits "
        "are mapped only when a local RERL record proves the material dependency.",
        "",
        "## Complete vs partial by weapon",
        "",
        "| Weapon | Kits | Complete 4/4 | Partial | Color + normal | Color | Normal | Rough | Mask |",
        "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
    ]
    for weapon, row in report["byWeapon"].items():
        lines.append(
            f"| {weapon} | {row['kits']} | {row['complete']} | {row['partial']} | "
            f"{row['colorNormal']} | {row['color']} | {row['normal']} | {row['rough']} | {row['mask']} |"
        )
    lines += [
        "",
        "## The 332 kits by weapon",
        "",
        "| Weapon | Kits | Mapped | Unresolved | Complete 4/4 | Partial | Color + normal |",
        "| --- | ---: | ---: | ---: | ---: | ---: | ---: |",
    ]
    for weapon, row in report["explicitByWeapon"].items():
        lines.append(
            f"| {weapon} | {row['kits']} | {row['mapped']} | {row['unresolved']} | "
            f"{row['complete']} | {row['partial']} | {row['colorNormal']} |"
        )
    lines += [
        "",
        "## Unresolved reasons",
        "",
        "| Reason | Kits |",
        "| --- | ---: |",
    ]
    for reason, count in sorted(report["unresolvedByReason"].items(), key=lambda item: (-item[1], item[0])):
        lines.append(f"| {reason} | {count} |")
    lines += [
        "",
        "## Method",
        "",
        "- `items_game.txt` is parsed with the parser in `tools/cs2/read-paint-kits.py`.",
        "- A kit is joined to its material(s): the legacy vmat, `composite_material_path` and `vmt_path`.",
        "- Only texture references listed by that material's RERL block are kept; name-only guesses are not written.",
        "- The slot is the token next to the image format, walking back over `texture`/`map` bridge words.",
        "- `materials/default`, `/shared/` and workshop templates are skipped; they are not kit art.",
        "- The depot is only read; this report does not fetch or install anything.",
        "",
    ]
    return "\n".join(lines)


def main() -> int:
    parser = argparse.ArgumentParser(description="Map CS2 paint kits to finish textures")
    parser.add_argument("--items", type=Path, required=True)
    parser.add_argument("--index", type=Path, action="append", default=[],
                        help="VPK paint index listing (repeatable)")
    parser.add_argument("--refs", type=Path, action="append", default=[],
                        help="Source 2 Viewer -b RERL dump (repeatable)")
    parser.add_argument("--refs-dir", type=Path, action="append", default=[],
                        help="directory of decompiled .vmat/.vcompmat files (repeatable)")
    parser.add_argument("--depot", type=Path, action="append", default=[],
                        help="depot folder of pak01 VPKs, read via Source 2 Viewer (repeatable)")
    parser.add_argument("--s2v", type=Path)
    parser.add_argument("--cache-refs", type=Path)
    parser.add_argument("--out", type=Path, default=Path("build/finishes/kits.json"))
    parser.add_argument("--report", type=Path)
    parser.add_argument("--markdown", type=Path, help="write a per-weapon complete/partial report")
    parser.add_argument("--legacy-only", action="store_true",
                        help="keep only the 2,243-path legacy paints tree (reproduces the 1,037-row map)")
    args = parser.parse_args()

    index_paths = args.index or [
        path for path in (
            Path("build/finish-schema-evidence/paint-vpk-customization-paints.txt"),
            Path("build/counter-strike-export/paint-index.txt"),
        ) if path.exists()
    ]
    if not index_paths:
        raise SystemExit("no texture index: pass --index")

    refs_paths = list(args.refs)
    refs_dirs = list(args.refs_dir)
    depots = list(args.depot)
    if not refs_paths and not refs_dirs and not depots:
        # Local evidence produced by the finish survey, if present.
        for candidate in (
            Path("build/finishes-evidence/paint-vmats-refs.txt"),
            Path("build/finishes-evidence/paint-vcompmats-refs.txt"),
            Path("build/finishes-evidence/paint-refs-with-19.txt"),
        ):
            if candidate.is_file():
                refs_paths.append(candidate)
        decompiled = Path("build/finish-schema-evidence/decompiled")
        if decompiled.is_dir():
            refs_dirs.append(decompiled)
        if not refs_paths and not refs_dirs:
            for candidate in (
                Path("build/counter-strike-export/weapon-depot2/game/csgo"),
                Path("build/finish-schema-evidence/depot/game/csgo"),
            ):
                if candidate.is_dir():
                    depots.append(candidate)

    refs = load_refs(refs_paths, refs_dirs)
    if not refs and depots:
        refs = collect_refs_with_s2v(
            depots,
            args.s2v or Path("build/counter-strike-export/source2viewer-cli/Source2Viewer-CLI.exe"),
            args.cache_refs,
            [LEGACY_MATERIAL_ROOT, "weapons/paints/"],
        )
    if not refs:
        raise SystemExit("no material refs: pass --refs/--refs-dir or --depot with --s2v")

    mapped, result = build_map(args.items, index_paths, refs, include_modern=not args.legacy_only)
    mapped = order_map(mapped)
    result["detail"] = {key: result["detail"][key] for key in mapped}
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(mapped, indent=2, sort_keys=False) + "\n", encoding="utf-8")
    if args.report:
        args.report.parent.mkdir(parents=True, exist_ok=True)
        args.report.write_text(json.dumps(render_report(result), indent=2) + "\n", encoding="utf-8")
    if args.markdown:
        args.markdown.parent.mkdir(parents=True, exist_ok=True)
        args.markdown.write_text(render_markdown(result), encoding="utf-8")
    print(json.dumps(result["report"], indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
