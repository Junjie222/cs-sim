"""Extract CS2 paint-kit textures to PNG with Source2Viewer-CLI.

Kit ids and their resolved texture paths come from `build/finishes/kits.json`
(produced by the finish schema work). For each selected kit the tool decodes the
kit's color and normal `.vtex_c` files to PNG, keeping Source 2 Viewer's VPK
folder layout under one output folder per kit.

Source 2 Viewer stops when a texture lives in a `pak01` archive that is not in
the local depot. When that happens the tool runs
`tools/cs2/resolve-export-chunks.mjs` on the archives named in `exceptions.txt`
and retries, which is the same loop the weapon and map exports use.

usage:
  py -3 tools/cs2/extract-finish-textures.py
  py -3 tools/cs2/extract-finish-textures.py --slot 0 --require both --limit 10
  py -3 tools/cs2/extract-finish-textures.py --kit cu_panther_ak47 --kit aq_ak47_cartel
  py -3 tools/cs2/extract-finish-textures.py --dry-run

The default output is `build/finishes/textures/`; a `manifest.json` there records
the selected kits, every decoded PNG, its size, PNG dimensions and sha256, plus
the archives the resolver downloaded.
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
DEFAULT_KITS = ROOT / "build" / "finishes" / "kits.json"
DEFAULT_OUT = ROOT / "build" / "finishes" / "textures"
DEFAULT_S2V = ROOT / "build" / "counter-strike-export" / "source2viewer-cli" / "Source2Viewer-CLI.exe"
DEFAULT_DEPOT = ROOT / "build" / "counter-strike-export" / "weapon-depot2"
DEFAULT_FILELIST = ROOT / "build" / "counter-strike-export" / "weapon-base-chunks-padded.txt"
DEFAULT_DOWNLOADER = ROOT / "build" / "counter-strike-export" / "depot-downloader" / "DepotDownloader.exe"
DEFAULT_RESOLVER = ROOT / "tools" / "cs2" / "resolve-export-chunks.mjs"
DEFAULT_DEPOT_ID = "2347770"

# Stable app slot -> CS2 weapon entity (src/prepared-catalog.cjs). Slot 0 is the AK-47.
SLOT_WEAPONS = {
    0: "weapon_ak47",
    1: "weapon_glock",
    32: "weapon_p250",
    43: "weapon_awp",
    44: "weapon_deagle",
    45: "weapon_usp_silencer",
    46: "weapon_fiveseven",
    47: "weapon_tec9",
    48: "weapon_cz75a",
    49: "weapon_hkp2000",
    50: "weapon_revolver",
    51: "weapon_m4a1",
    52: "weapon_m4a1_silencer",
    53: "weapon_galilar",
    54: "weapon_famas",
    55: "weapon_sg556",
    56: "weapon_aug",
    57: "weapon_ssg08",
    58: "weapon_g3sg1",
    59: "weapon_scar20",
    60: "weapon_mp9",
    61: "weapon_mac10",
    62: "weapon_mp7",
    63: "weapon_mp5sd",
    64: "weapon_ump45",
    65: "weapon_p90",
    66: "weapon_bizon",
    67: "weapon_nova",
    68: "weapon_xm1014",
    69: "weapon_sawedoff",
    70: "weapon_mag7",
    71: "weapon_elite",
    72: "weapon_m249",
    73: "weapon_negev",
}

PAINT_PREFIXES = (
    "items/assets/paintkits/",
    "materials/models/weapons/customization/paints/",
)
PAINT_EXCLUDES = (
    "materials/default/",
    "materials/models/weapons/customization/shared/",
    "/stickers/",
)
KIND_ORDER = ("color", "normal", "rough", "mask")


class ExtractionError(RuntimeError):
    pass


def parse_args(argv: list[str]) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--kits", type=Path, default=DEFAULT_KITS, help="finish kit table (kits.json)")
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT, help="folder for decoded PNGs")
    parser.add_argument("--weapon", default=None, help="weapon entity, default weapon_ak47")
    parser.add_argument("--slot", type=int, default=None, help="app armory slot; slot 0 selects weapon_ak47")
    parser.add_argument("--kit", action="append", default=[], help="kit id/name to extract; repeatable")
    parser.add_argument("--limit", type=int, default=10, help="maximum kits to extract")
    parser.add_argument(
        "--require",
        choices=("any", "color", "both"),
        default="any",
        help="filter kits by textures declared in kits.json before taking --limit",
    )
    parser.add_argument("--s2v", type=Path, default=DEFAULT_S2V, help="Source2Viewer-CLI.exe")
    parser.add_argument("--depot", type=Path, default=DEFAULT_DEPOT, help="DepotDownloader game folder (contains game/csgo)")
    parser.add_argument("--filelist", type=Path, default=DEFAULT_FILELIST, help="VPK chunk file list used by the resolver")
    parser.add_argument("--exceptions", type=Path, default=None, help="exceptions.txt path; default <out>/.work/exceptions.txt")
    parser.add_argument("--downloader", type=Path, default=DEFAULT_DOWNLOADER, help="DepotDownloader.exe")
    parser.add_argument("--resolve-script", type=Path, default=DEFAULT_RESOLVER, help="resolve-export-chunks.mjs")
    parser.add_argument("--depot-id", default=DEFAULT_DEPOT_ID, help="Steam depot id passed to DepotDownloader")
    parser.add_argument("--max-rounds", type=int, default=6, help="download/retry rounds for one Source2Viewer call")
    parser.add_argument("--manifest", type=Path, default=None, help="manifest path; default <out>/manifest.json")
    parser.add_argument("--force", action="store_true", help="re-decode textures that already exist")
    parser.add_argument("--dry-run", action="store_true", help="print the selection and texture paths without extracting")
    parser.add_argument("--verbose", action="store_true", help="print resolver output")
    return parser.parse_args(argv)


def flatten_kits(data: object) -> list[dict]:
    """Accept {kits:[...]}, a bare list, or an id -> kit object map."""
    if isinstance(data, dict):
        for key in ("kits", "finishes", "items"):
            value = data.get(key)
            if isinstance(value, list):
                return [row for row in value if isinstance(row, dict)]
            if isinstance(value, dict):
                return [dict(row, id=key) if isinstance(row, dict) else {"id": key, "name": str(row)} for key, row in value.items()]
        # A single kit record, or an id -> kit map (the compact kits.json shape).
        if any(key in data for key in ("name", "files", "textures", "weapon", "material")):
            return [data]
        rows = []
        for key, value in data.items():
            if isinstance(value, dict):
                rows.append(dict(value, id=key))
            elif isinstance(value, str):
                rows.append({"id": key, "name": value})
        if rows:
            return rows
    if isinstance(data, list):
        return [row for row in data if isinstance(row, dict)]
    raise ExtractionError("kits.json does not contain a kit list")


def kit_id(kit: dict) -> str:
    for key in ("kitIndex", "kit_index", "id", "kitId", "key", "name"):
        value = kit.get(key)
        if value is not None and str(value).strip():
            return str(value)
    raise ExtractionError("kit record has no id/name")


def kit_name(kit: dict) -> str:
    for key in ("name", "kitName", "id", "kitIndex"):
        value = kit.get(key)
        if value is not None and str(value).strip():
            return str(value)
    raise ExtractionError("kit record has no name")


def as_list(value: object) -> list[str]:
    if value is None:
        return []
    if isinstance(value, str):
        return [value]
    if isinstance(value, (list, tuple)):
        return [str(item) for item in value if item is not None]
    return []


def declared_texture_paths(kit: dict) -> dict[str, list[str]]:
    """Read `textures.color.path` style fields from kits.json.

    Also accepts flat fields such as `color`/`normal`, `vtex` lists, or a
    `textures` list of path strings, so the extractor keeps working if the
    schema gets a small shape change.
    """
    found: dict[str, list[str]] = {kind: [] for kind in KIND_ORDER}
    textures = kit.get("textures")
    if isinstance(textures, dict):
        for kind in KIND_ORDER:
            value = textures.get(kind)
            if isinstance(value, dict):
                found[kind].extend(as_list(value.get("path") or value.get("vtex")))
            else:
                found[kind].extend(as_list(value))
    elif isinstance(textures, list):
        for path in as_list(textures):
            found[classify_paint_texture(path)].append(path)

    aliases = {
        "color": ("color", "albedo", "pattern", "colorTexture", "albedoTexture"),
        "normal": ("normal", "normalMap", "normalTexture", "normalMapTexture"),
        "rough": ("rough", "roughness", "roughnessTexture"),
        "mask": ("mask", "materialMask", "masks", "maskTexture"),
    }
    for kind, keys in aliases.items():
        for key in keys:
            found[kind].extend(as_list(kit.get(key)))

    files = kit.get("files")
    if isinstance(files, dict):
        for kind in KIND_ORDER:
            found[kind].extend(as_list(files.get(kind)))
    elif isinstance(files, list):
        for path in as_list(files):
            found[classify_paint_texture(path)].append(path)

    vtex = kit.get("vtex")
    if isinstance(vtex, dict):
        for kind in KIND_ORDER:
            found[kind].extend(as_list(vtex.get(kind)))
    elif vtex is not None:
        for path in as_list(vtex):
            found[classify_paint_texture(path)].append(path)

    for kind in KIND_ORDER:
        found[kind] = unique_paths(found[kind])
    return found


def unique_paths(paths: list[str]) -> list[str]:
    seen = set()
    out = []
    for path in paths:
        normalized = normalize_vtex(path)
        if normalized and normalized not in seen:
            seen.add(normalized)
            out.append(normalized)
    return out


def normalize_vtex(path: str) -> str:
    path = str(path).strip().replace("\\", "/").lstrip("/")
    if not path:
        return ""
    if path.endswith(".vtex_c"):
        return path
    if path.endswith(".vtex"):
        return path + "_c"
    return path


def classify_paint_texture(path: str) -> str:
    stem = Path(path).stem.lower()
    if "normal" in stem or "nrm" in stem or "bump" in stem:
        return "normal"
    if "rough" in stem or "gloss" in stem or "metal" in stem:
        return "rough"
    if "mask" in stem or "cavity" in stem:
        return "mask"
    return "color"


def is_paint_texture(path: str) -> bool:
    lower = path.lower()
    if any(token in lower for token in PAINT_EXCLUDES):
        return False
    return any(lower.startswith(prefix) or f"/{prefix}" in lower for prefix in PAINT_PREFIXES)


def weapon_matches(kit: dict, weapon: str | None, slot: int | None) -> bool:
    if slot is not None:
        for key in ("slot", "weaponSlot", "armorySlot"):
            value = kit.get(key)
            if value is not None:
                try:
                    if int(value) == slot:
                        return True
                except (TypeError, ValueError):
                    pass

    if not weapon:
        return True
    target = weapon.lower().replace("_", "").replace("-", "")
    haystack: list[str] = [kit_name(kit).replace("_", "").replace("-", ""), kit_id(kit).replace("_", "").replace("-", "")]
    for key in ("weapon", "weaponName", "weapons", "weaponNames", "item", "target", "model", "paintSlot", "paintSlots"):
        value = kit.get(key)
        if isinstance(value, dict):
            value = list(value.values())
        if isinstance(value, list):
            haystack.extend(str(item).replace("_", "").replace("-", "") for item in value if item is not None)
        elif value is not None:
            haystack.append(str(value).replace("_", "").replace("-", ""))
    text = " ".join(haystack).lower()
    if target == "weaponak47":
        return "weaponak47" in text or "ak47" in text
    return target in text


def select_kits(kits: list[dict], args: argparse.Namespace) -> list[dict]:
    requested = {item.lower() for item in args.kit}

    def named(kit: dict) -> bool:
        return kit_name(kit).lower() in requested or kit_id(kit).lower() in requested

    pool = [kit for kit in kits if named(kit)] if requested else list(kits)
    if not requested:
        pool = [kit for kit in pool if weapon_matches(kit, args.weapon, args.slot)]

    if args.require != "any":
        filtered = []
        for kit in pool:
            paths = declared_texture_paths(kit)
            if args.require == "both" and paths["color"] and paths["normal"]:
                filtered.append(kit)
            elif args.require == "color" and paths["color"]:
                filtered.append(kit)
        pool = filtered

    return pool[: max(0, args.limit)]


def material_paths(kit: dict) -> list[str]:
    material = kit.get("material")
    candidates: list[str] = []
    if isinstance(material, dict):
        for key in ("composite", "composite_material_path", "compositeMaterialPath", "legacyVmat", "vmat"):
            value = material.get(key)
            if value:
                candidates.append(str(value))
    for key in ("composite", "composite_material_path", "compositeMaterialPath", "vmat"):
        value = kit.get(key)
        if value:
            candidates.append(str(value))
    if not any("vcompmat" in path for path in candidates):
        candidates.append(f"weapons/paints/legacy/{kit_name(kit)}.vcompmat_c")
    return unique_paths(candidates)


def parse_paint_refs(text: str) -> dict[str, list[str]]:
    found: dict[str, list[str]] = {kind: [] for kind in KIND_ORDER}
    for raw in re.findall(r"[A-Za-z0-9_./\\-]+\.vtex\b", text):
        path = raw.replace("\\", "/")
        if not is_paint_texture(path):
            continue
        found[classify_paint_texture(path)].append(normalize_vtex(path))
    return {kind: unique_paths(paths) for kind, paths in found.items()}


def png_info(path: Path) -> dict | None:
    try:
        with path.open("rb") as handle:
            head = handle.read(33)
    except OSError:
        return None
    if len(head) < 24 or head[:8] != b"\x89PNG\r\n\x1a\n" or head[12:16] != b"IHDR":
        return None
    width, height = struct.unpack(">II", head[16:24])
    digest = hashlib.sha256(path.read_bytes()).hexdigest()
    return {"width": width, "height": height, "bytes": path.stat().st_size, "sha256": digest}


def output_name(kit: dict) -> str:
    ident = kit_id(kit)
    name = kit_name(kit)
    stem = name if name != ident else ident
    if ident != name:
        stem = f"{ident}-{name}"
    cleaned = re.sub(r"[^A-Za-z0-9._-]+", "_", stem).strip("._ ")
    return cleaned[:100] or "kit"


class Extractor:
    def __init__(self, args: argparse.Namespace):
        self.args = args
        self.kits_path = args.kits.resolve()
        self.out = args.out.resolve()
        self.manifest_path = (args.manifest or (self.out / "manifest.json")).resolve()
        self.work = self.out / ".work"
        self.work.mkdir(parents=True, exist_ok=True)
        self.exceptions = (args.exceptions or (self.work / "exceptions.txt")).resolve()
        self.exceptions.parent.mkdir(parents=True, exist_ok=True)
        self.exceptions.write_text("", encoding="utf-8")

        self.s2v = args.s2v.resolve()
        self.depot = args.depot.resolve()
        self.game_dir = self.depot / "game" / "csgo"
        self.vpk = self.game_dir / "pak01_dir.vpk"
        self.downloader = args.downloader.resolve()
        self.resolver = args.resolve_script.resolve()
        self.chunks = self.work / "chunks.txt"
        self._prepare_filelist(args.filelist.resolve())

        self.downloads: list[dict] = []
        self.errors: list[str] = []

    def _prepare_filelist(self, source: Path) -> None:
        """Work on a copy so a run cannot race another export over the shared list."""
        if source.is_file():
            shutil.copyfile(source, self.chunks)
            return
        names = sorted(path.name for path in self.game_dir.glob("pak01_*.vpk") if path.name != "pak01_dir.vpk")
        self.chunks.write_text("".join(f"game/csgo/{name}\n" for name in names), encoding="utf-8")

    def check_inputs(self) -> None:
        if not self.kits_path.is_file():
            raise ExtractionError(f"kits.json not found: {self.kits_path}")
        if not self.s2v.is_file():
            raise ExtractionError(f"Source2Viewer-CLI not found: {self.s2v}")
        if not self.vpk.is_file():
            raise ExtractionError(f"VPK not found: {self.vpk}")
        if not self.downloader.is_file():
            raise ExtractionError(f"DepotDownloader not found: {self.downloader}")
        if not self.resolver.is_file():
            raise ExtractionError(f"resolver not found: {self.resolver}")
        self.clear_placeholder_archives()

    def clear_placeholder_archives(self) -> None:
        """Remove zero-filled preallocated chunks so S2V reports them as missing."""
        for path in sorted(self.game_dir.glob("pak01_*.vpk")):
            if path.name == "pak01_dir.vpk":
                continue
            if not self.archive_ready(path.name):
                try:
                    path.unlink()
                except OSError:
                    pass

    def run(self, command: list[object], cwd: Path | None = None) -> subprocess.CompletedProcess:
        return subprocess.run(
            [str(item) for item in command],
            cwd=str(cwd or self.work),
            capture_output=True,
            text=True,
            errors="replace",
        )

    def archive_ready(self, name: str) -> bool:
        """An archive is usable only when present and not an all-zero placeholder.

        An interrupted DepotDownloader run leaves preallocated, zero-filled
        pak01_###.vpk files behind. The resolver treats any existing file as
        downloaded, so those placeholders have to be removed before a retry.
        """
        path = self.game_dir / name
        if not path.is_file():
            return False
        try:
            size = path.stat().st_size
            if size <= 0:
                return False
            with path.open("rb") as handle:
                head = handle.read(65536)
                if not any(head):
                    return False
                handle.seek(max(0, size - 65536))
                tail = handle.read(65536)
                if not any(tail):
                    return False
                return True
        except OSError:
            return False
        return False

    def missing_archives(self) -> list[str]:
        if not self.exceptions.is_file():
            return []
        text = self.exceptions.read_text(encoding="utf-8", errors="replace")
        names = {f"pak01_{match}.vpk" for match in re.findall(r"pak01_(\d{3})\.vpk", text)}
        return sorted(name for name in names if not self.archive_ready(name))

    def resolve_missing(self, missing: list[str]) -> bool:
        if not missing:
            return False
        # Drop zero-filled placeholders so the resolver sees these archives as missing.
        for name in missing:
            path = self.game_dir / name
            if path.is_file() and not self.archive_ready(name):
                try:
                    path.unlink()
                except OSError:
                    return False
        self.exceptions.write_text(
            "".join(f"missing archive: {name}\n" for name in missing),
            encoding="utf-8",
        )
        result = self.run(
            [
                "node",
                self.resolver,
                "--depot",
                self.depot,
                "--filelist",
                self.chunks,
                "--exceptions",
                self.exceptions,
                "--downloader",
                self.downloader,
                "--depot-id",
                self.args.depot_id,
                "--rounds",
                "1",
            ],
            cwd=ROOT,
        )
        still = [name for name in missing if not self.archive_ready(name)]
        self.downloads.append(
            {
                "archives": missing,
                "resolverExit": result.returncode,
                "stillMissing": still,
            }
        )
        if self.args.verbose:
            sys.stderr.write((result.stdout or "") + (result.stderr or ""))
        return not still

    def with_resolve(self, label: str, action, success) -> subprocess.CompletedProcess | None:
        """Run an S2V action, fetching archives it reports missing until it works."""
        transient = 0
        for attempt in range(1, self.args.max_rounds + 1):
            self.exceptions.write_text("", encoding="utf-8")
            result = action()
            if success(result):
                return result
            missing = self.missing_archives()
            if not missing:
                output = (result.stderr or result.stdout or "").strip()
                if transient < 2 and ("Failed to create CoreCLR" in output or "0x80004005" in output):
                    transient += 1
                    time.sleep(0.75)
                    continue
                detail = output.splitlines()
                detail = detail[-1] if detail else "no output"
                self.errors.append(f"{label}: {detail}")
                return None
            if not self.resolve_missing(missing):
                self.errors.append(f"{label}: could not fetch {', '.join(missing)}")
                return None
            if self.args.verbose:
                sys.stderr.write(f"retry {label} after fetching {', '.join(missing)}\n")
        self.errors.append(f"{label}: gave up after {self.args.max_rounds} download rounds")
        return None

    def dump(self, entry: str) -> str:
        def action() -> subprocess.CompletedProcess:
            return self.run([self.s2v, "-i", self.vpk, "-f", entry, "-b", "RERL"])

        def success(result: subprocess.CompletedProcess) -> bool:
            return result.returncode == 0 and "Resource Type:" in (result.stdout or "")

        result = self.with_resolve(f"dump {entry}", action, success)
        return (result.stdout or "") if result is not None else ""

    def extract_texture(self, entry: str, destination: Path) -> Path | None:
        expected = destination / (entry[: -len(".vtex_c")] + ".png" if entry.endswith(".vtex_c") else entry + ".png")
        if not self.args.force and expected.is_file() and png_info(expected):
            return expected

        def action() -> subprocess.CompletedProcess:
            return self.run([self.s2v, "-i", self.vpk, "-f", entry, "-d", "-o", destination, "-q"])

        def success(result: subprocess.CompletedProcess) -> bool:
            if expected.is_file() and png_info(expected):
                return True
            # Source 2 Viewer may case-fold or normalise the output path; accept
            # any PNG with the same stem under this kit folder.
            stem = Path(expected).stem.lower()
            for candidate in destination.rglob("*.png"):
                if candidate.stem.lower() == stem and png_info(candidate):
                    return True
            return False

        if self.with_resolve(f"extract {entry}", action, success) is not None:
            if expected.is_file() and png_info(expected):
                return expected
            stem = Path(expected).stem.lower()
            for candidate in destination.rglob("*.png"):
                if candidate.stem.lower() == stem and png_info(candidate):
                    return candidate
        return None

    def fallback_textures(self, kit: dict) -> dict[str, list[str]]:
        found: dict[str, list[str]] = {kind: [] for kind in KIND_ORDER}
        for entry in material_paths(kit):
            text = self.dump(entry)
            if not text:
                continue
            refs = parse_paint_refs(text)
            for kind in KIND_ORDER:
                found[kind].extend(refs[kind])
            if found["color"] or found["normal"]:
                break
        # A vmat's RERL block can also be read when the composite itself is absent.
        if not found["color"] and not found["normal"]:
            material = kit.get("material")
            if isinstance(material, dict):
                legacy = material.get("legacyVmat")
                if legacy:
                    text = self.dump(str(legacy))
                    refs = parse_paint_refs(text)
                    for kind in KIND_ORDER:
                        found[kind].extend(refs[kind])
        return {kind: unique_paths(paths) for kind, paths in found.items()}

    def extract_kit(self, kit: dict) -> dict:
        name = kit_name(kit)
        ident = kit_id(kit)
        folder = self.out / output_name(kit)
        folder.mkdir(parents=True, exist_ok=True)
        declared = declared_texture_paths(kit)
        textures = {kind: list(paths) for kind, paths in declared.items()}

        if not textures["color"] or not textures["normal"]:
            fallback = self.fallback_textures(kit)
            for kind in KIND_ORDER:
                for path in fallback[kind]:
                    if path not in textures[kind]:
                        textures[kind].append(path)

        result = {
            "kitIndex": ident,
            "name": name,
            "folder": str(folder),
            "declared": {kind: declared[kind] for kind in ("color", "normal")},
            "textures": {},
            "status": "missing",
        }
        for kind in ("color", "normal"):
            extracted = []
            for entry in textures[kind]:
                if self.args.dry_run:
                    extracted.append({"vtex": entry, "png": None})
                    continue
                png = self.extract_texture(entry, folder)
                if png is None:
                    self.errors.append(f"{name} {kind}: {entry} did not decode to PNG")
                    extracted.append({"vtex": entry, "png": None})
                    continue
                info = png_info(png)
                extracted.append({"vtex": entry, "png": str(png), **(info or {})})
            result["textures"][kind] = extracted

        color_ok = any(item.get("png") for item in result["textures"]["color"])
        normal_ok = any(item.get("png") for item in result["textures"]["normal"])
        if color_ok and normal_ok:
            result["status"] = "both"
        elif color_ok:
            result["status"] = "color-only"
        elif normal_ok:
            result["status"] = "normal-only"
        return result

    def manifest(self, selected: list[dict], results: list[dict]) -> dict:
        counts = {"selected": len(selected), "both": 0, "color-only": 0, "normal-only": 0, "missing": 0}
        for result in results:
            counts[result["status"]] = counts.get(result["status"], 0) + 1
        return {
            "schemaVersion": 1,
            "generatedAt": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            "kitsJson": str(self.kits_path),
            "kitsSha256": hashlib.sha256(self.kits_path.read_bytes()).hexdigest(),
            "weapon": self.args.weapon,
            "slot": self.args.slot,
            "selection": {
                "kit": self.args.kit,
                "limit": self.args.limit,
                "require": self.args.require,
                "force": self.args.force,
            },
            "vpk": str(self.vpk),
            "depot": str(self.depot),
            "chunkFileList": str(self.chunks),
            "counts": counts,
            "results": results,
            "downloads": self.downloads,
            "errors": self.errors,
        }


def print_report(manifest: dict) -> None:
    print(f"{'kit':34} {'status':11} color png")
    for result in manifest["results"]:
        color = next((item.get("png") for item in result["textures"].get("color", []) if item.get("png")), "-")
        print(f"{result['name'][:34]:34} {result['status']:11} {color}")
    counts = manifest["counts"]
    print(
        f"\nselected {counts['selected']}: both={counts['both']} color-only={counts['color-only']} "
        f"normal-only={counts['normal-only']} missing={counts['missing']}"
    )
    if manifest["downloads"]:
        fetched = sorted({name for row in manifest["downloads"] for name in row["archives"]})
        print(f"archives fetched by resolver: {', '.join(fetched)}")
    if manifest["errors"]:
        print(f"errors: {len(manifest['errors'])} (see manifest.json)")
        for error in manifest["errors"][:8]:
            print(f"  {error}")


def main(argv: list[str] | None = None) -> int:
    args = parse_args(sys.argv[1:] if argv is None else argv)
    if args.slot is not None and args.weapon is None:
        args.weapon = SLOT_WEAPONS.get(args.slot)
        if args.weapon is None:
            raise SystemExit(f"unknown armory slot {args.slot}; pass --weapon explicitly")
    if args.weapon is None:
        args.weapon = "weapon_ak47"

    try:
        extractor = Extractor(args)
        extractor.check_inputs()
        data = json.loads(extractor.kits_path.read_text(encoding="utf-8-sig"))
        kits = flatten_kits(data)
        selected = select_kits(kits, args)
        if not selected:
            raise ExtractionError("no kits matched --weapon/--slot/--kit/--require")
    except (ExtractionError, json.JSONDecodeError, OSError) as error:
        print(f"error: {error}", file=sys.stderr)
        return 2

    if args.dry_run:
        print(json.dumps(
            {
                "weapon": args.weapon,
                "slot": args.slot,
                "selected": [
                    {
                        "kitIndex": kit_id(kit),
                        "name": kit_name(kit),
                        "color": declared_texture_paths(kit)["color"],
                        "normal": declared_texture_paths(kit)["normal"],
                    }
                    for kit in selected
                ],
            },
            indent=2,
        ))
        return 0

    results = []
    for kit in selected:
        result = extractor.extract_kit(kit)
        results.append(result)
        print(f"[{result['status']}] {result['name']}", file=sys.stderr, flush=True)

    manifest = extractor.manifest(selected, results)
    extractor.manifest_path.parent.mkdir(parents=True, exist_ok=True)
    extractor.manifest_path.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    print_report(manifest)
    print(f"\nmanifest: {extractor.manifest_path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
