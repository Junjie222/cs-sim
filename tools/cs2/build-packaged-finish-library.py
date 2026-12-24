"""Build the packaged runtime finish payload under `assets/finishes/`.

`make-finish-swatches.py` writes the 96 px swatch and 256 px preview for every
decoded paint kit, but packaged Electron builds cannot see the machine-local
`build/finishes/` workspace. This tool copies each kit's real decoded color and
normal PNG from `build/finishes/textures/` into the kit's existing asset folder
and emits the schemaVersion 2 manifest that `src/finish-library.mjs` reads from
`assets/finishes/`:

  assets/finishes/<kitId>/swatch.png    (existing, left untouched)
  assets/finishes/<kitId>/preview.png   (existing, left untouched)
  assets/finishes/<kitId>/color.png     (copied from the decoded color PNG)
  assets/finishes/<kitId>/normal.png    (copied when the kit has a decoded normal)
  assets/finishes/manifest.json         (schemaVersion 2, slots shape)

Inputs:
  build/finishes/swatches-report.json   kit ids, folders, color paths + hashes
  build/finishes/kits.json              weapon per kit id
  build/finishes/textures/<folder>/...  decoded color/normal PNGs

Every URL in the manifest is relative to `assets/finishes/` and resolves inside
that folder. A kit with no decoded normal map (currently kit 1393) gets
`normalUrl: null`; no placeholder or source texture is ever substituted. All
inputs are validated and hashed before anything is copied, so a bad or missing
decode fails the run without touching the packaged folder.

usage:
  python.exe tools/cs2/build-packaged-finish-library.py
  python.exe tools/cs2/build-packaged-finish-library.py --dry-run
  python.exe tools/cs2/build-packaged-finish-library.py --force
  python.exe tools/cs2/build-packaged-finish-library.py --verify-only
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import shutil
import struct
import sys
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from library_path import game_files  # noqa: E402

ROOT = Path(__file__).resolve().parents[2]
DEFAULT_KITS = ROOT / "build" / "finishes" / "kits.json"
DEFAULT_REPORT = ROOT / "build" / "finishes" / "swatches-report.json"
DEFAULT_TEXTURES = ROOT / "build" / "finishes" / "textures"
DEFAULT_OUT = game_files("assets/finishes")
DEFAULT_NAME_MAP = ROOT / "build" / "finish-name-map.json"

# Stable app slots. Keep in step with WEAPON_SLOTS in src/finish-library.mjs
# and SLOT_BY_WEAPON in tools/cs2/merge-finish-manifests.py.
SLOT_BY_WEAPON = {
    "weapon_ak47": 0,
    "weapon_glock": 1,
    "weapon_knife_karambit": 12,
    "weapon_p250": 32,
    "weapon_knife_m9_bayonet": 33,
    "weapon_knife_m9": 33,
    "weapon_knife_t": 34,
    "weapon_knife_default_t": 34,
    "weapon_knife": 34,
    "weapon_knife_ct": 35,
    "weapon_knife_default_ct": 35,
    "weapon_knife_butterfly": 36,
    "weapon_awp": 43,
    "weapon_deagle": 44,
    "weapon_usp_silencer": 45,
    "weapon_fiveseven": 46,
    "weapon_tec9": 47,
    "weapon_cz75a": 48,
    "weapon_hkp2000": 49,
    "weapon_revolver": 50,
    "weapon_m4a1": 51,
    "weapon_m4a1_silencer": 52,
    "weapon_galilar": 53,
    "weapon_famas": 54,
    "weapon_sg556": 55,
    "weapon_aug": 56,
    "weapon_ssg08": 57,
    "weapon_g3sg1": 58,
    "weapon_scar20": 59,
    "weapon_mp9": 60,
    "weapon_mac10": 61,
    "weapon_mp7": 62,
    "weapon_mp5sd": 63,
    "weapon_ump45": 64,
    "weapon_p90": 65,
    "weapon_bizon": 66,
    "weapon_nova": 67,
    "weapon_xm1014": 68,
    "weapon_sawedoff": 69,
    "weapon_mag7": 70,
    "weapon_elite": 71,
    "weapon_m249": 72,
    "weapon_negev": 73,
    "weapon_knife_bayonet": 74,
    "weapon_knife_flip": 75,
    "weapon_knife_gut": 76,
    "weapon_knife_tactical": 77,
    "weapon_knife_falchion": 78,
    "weapon_knife_bowie": 79,
    "weapon_knife_survival_bowie": 79,
    "weapon_knife_push": 80,
    "weapon_knife_ursus": 81,
    "weapon_knife_navaja": 82,
    "weapon_knife_gypsy_jackknife": 82,
    "weapon_knife_stiletto": 83,
    "weapon_knife_widowmaker": 84,
    "weapon_knife_talon": 84,
    "weapon_knife_css": 85,
    "weapon_knife_cord": 86,
    "weapon_knife_canis": 87,
    "weapon_knife_outdoor": 88,
    "weapon_knife_skeleton": 89,
    "weapon_knife_kukri": 90,
}

SLOT_NAMES = {
    0: "AK-47", 1: "Glock-18", 12: "Karambit", 32: "P250", 43: "AWP", 44: "Desert Eagle",
    45: "USP-S", 46: "Five-SeveN", 47: "Tec-9", 48: "CZ75-Auto", 49: "P2000",
    50: "R8 Revolver", 51: "M4A4", 52: "M4A1-S", 53: "Galil AR", 54: "FAMAS",
    55: "SG 553", 56: "AUG", 57: "SSG 08", 58: "G3SG1", 59: "SCAR-20",
    60: "MP9", 61: "MAC-10", 62: "MP7", 63: "MP5-SD", 64: "UMP-45", 65: "P90",
    66: "PP-Bizon", 67: "Nova", 68: "XM1014", 69: "Sawed-Off", 70: "MAG-7",
    71: "Dual Berettas", 72: "M249", 73: "Negev",
}

NORMAL_WORDS = ("normal", "nrm", "bump")


class BuildError(RuntimeError):
    pass


def parse_args(argv: list[str]) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--kits", type=Path, default=DEFAULT_KITS, help="compact kits.json")
    parser.add_argument("--report", type=Path, default=DEFAULT_REPORT, help="swatches-report.json")
    parser.add_argument("--textures", type=Path, default=DEFAULT_TEXTURES, help="decoded texture root")
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT, help="packaged finish asset root")
    parser.add_argument("--name-map", type=Path, default=DEFAULT_NAME_MAP,
                        help="optional finish-name-map.json from extract-finish-names.py")
    parser.add_argument("--force", action="store_true", help="re-copy color/normal PNGs that already match")
    parser.add_argument("--dry-run", action="store_true", help="validate inputs and print the plan without writing")
    parser.add_argument("--verify-only", action="store_true", help="validate existing packaged files/manifest without writing")
    parser.add_argument("--json", action="store_true", help="print the final summary as JSON")
    return parser.parse_args(argv)


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1 << 20), b""):
            digest.update(chunk)
    return digest.hexdigest()


def load_json(path: Path, label: str) -> object:
    if not path.is_file():
        raise BuildError(f"{label} not found: {path}")
    try:
        return json.loads(path.read_text(encoding="utf-8-sig"))
    except (OSError, json.JSONDecodeError) as error:
        raise BuildError(f"{label} could not be read: {path}: {error}") from error


def png_info(path: Path) -> dict | None:
    try:
        with path.open("rb") as handle:
            head = handle.read(33)
    except OSError:
        return None
    if len(head) < 24 or head[:8] != b"\x89PNG\r\n\x1a\n" or head[12:16] != b"IHDR":
        return None
    width, height = struct.unpack(">II", head[16:24])
    if width <= 0 or height <= 0:
        return None
    return {
        "width": width,
        "height": height,
        "bytes": path.stat().st_size,
        "sha256": sha256_file(path),
    }


def numeric_key(value: object) -> tuple:
    text = str(value or "")
    return (0, int(text)) if text.isdigit() else (1, text)


def is_normal_name(path: Path) -> bool:
    stem = path.stem.lower()
    return any(word in stem for word in NORMAL_WORDS)


def resolve_under(root: Path, relative: str, label: str) -> Path:
    candidate = (root / relative.replace("\\", "/")).resolve()
    root_resolved = root.resolve()
    if candidate != root_resolved and root_resolved not in candidate.parents:
        raise BuildError(f"{label} escapes {root}: {relative}")
    return candidate


def validate_kit(record: dict, kits_by_id: dict[str, dict], textures: Path, out_dir: Path) -> dict:
    kit_id = str(record.get("kitId") or "").strip()
    if not kit_id or not kit_id.isdigit():
        raise BuildError(f"kit record has no numeric kitId: {record.get('kitId')!r}")
    status = str(record.get("status") or "")
    if status in {"missing-color", "error"}:
        raise BuildError(f"kit {kit_id} has swatch status {status!r}")
    folder_name = str(record.get("folder") or "").strip()
    if not folder_name:
        raise BuildError(f"kit {kit_id} has no folder in the swatch report")
    folder = resolve_under(textures, folder_name, f"kit {kit_id} folder")
    if not folder.is_dir():
        raise BuildError(f"kit {kit_id} texture folder not found: {folder}")

    kit = kits_by_id.get(kit_id)
    if not isinstance(kit, dict):
        raise BuildError(f"kit {kit_id} is missing from kits.json")
    weapon = str(kit.get("weapon") or "").strip().lower()
    if weapon not in SLOT_BY_WEAPON:
        raise BuildError(f"kit {kit_id} weapon {weapon!r} has no app armory slot")
    slot = SLOT_BY_WEAPON[weapon]
    kit_name = str(kit.get("name") or record.get("name") or folder_name).strip()
    if not kit_name:
        raise BuildError(f"kit {kit_id} has no name")

    color_rel = str(record.get("color") or "").strip()
    if not color_rel:
        raise BuildError(f"kit {kit_id} has no decoded color path in the swatch report")
    color_path = resolve_under(textures, color_rel, f"kit {kit_id} color")
    if not color_path.is_file():
        raise BuildError(f"kit {kit_id} color PNG not found: {color_path}")
    color_info = png_info(color_path)
    if not color_info:
        raise BuildError(f"kit {kit_id} color file is not a valid PNG: {color_path}")
    expected_color_sha = str(record.get("colorSha256") or "").strip().lower()
    if expected_color_sha and color_info["sha256"] != expected_color_sha:
        raise BuildError(
            f"kit {kit_id} color sha256 mismatch: report {expected_color_sha}, file {color_info['sha256']}"
        )

    normal_candidates = [
        path for path in folder.rglob("*.png")
        if path.resolve() != color_path
    ]
    normal_path = None
    normal_info = None
    if len(normal_candidates) > 1:
        named = [path for path in normal_candidates if is_normal_name(path)]
        if len(named) != 1:
            listing = ", ".join(str(path.relative_to(folder)) for path in sorted(normal_candidates))
            raise BuildError(f"kit {kit_id} has ambiguous normal PNGs: {listing}")
        normal_candidates = named
    if normal_candidates:
        normal_path = normal_candidates[0]
        if not is_normal_name(normal_path):
            raise BuildError(
                f"kit {kit_id} extra PNG does not look like a normal map: {normal_path.name}"
            )
        normal_info = png_info(normal_path)
        if not normal_info:
            raise BuildError(f"kit {kit_id} normal file is not a valid PNG: {normal_path}")

    swatch_path = out_dir / kit_id / "swatch.png"
    preview_path = out_dir / kit_id / "preview.png"
    if not swatch_path.is_file() or not preview_path.is_file():
        raise BuildError(f"kit {kit_id} is missing existing swatch.png/preview.png under {out_dir}")
    swatch_info = png_info(swatch_path)
    preview_info = png_info(preview_path)
    if not swatch_info or not preview_info:
        raise BuildError(f"kit {kit_id} existing swatch/preview is not a valid PNG")
    for label, info, key in (
        ("swatch", swatch_info, "swatchSha256"),
        ("preview", preview_info, "previewSha256"),
    ):
        expected = str(record.get(key) or "").strip().lower()
        if expected and info["sha256"] != expected:
            raise BuildError(
                f"kit {kit_id} existing {label} sha256 mismatch: report {expected}, file {info['sha256']}"
            )

    return {
        "id": kit_id,
        "name": kit_name,
        "kitName": kit_name,
        "weapon": weapon,
        "slot": slot,
        "colorSource": color_path,
        "colorInfo": color_info,
        "normalSource": normal_path,
        "normalInfo": normal_info,
        "swatchPath": swatch_path,
        "previewPath": preview_path,
        "swatchHash": swatch_info["sha256"],
        "previewHash": preview_info["sha256"],
    }


def copy_verified(source: Path, destination: Path, expected_sha: str, expected_bytes: int, force: bool) -> tuple[bool, str]:
    """Copy `source` to `destination` atomically unless it already matches."""
    destination.parent.mkdir(parents=True, exist_ok=True)
    if not force and destination.is_file() and destination.stat().st_size == expected_bytes:
        if sha256_file(destination) == expected_sha:
            return False, expected_sha
    temporary = destination.with_name(destination.name + ".tmp")
    shutil.copyfile(source, temporary)
    if sha256_file(temporary) != expected_sha or temporary.stat().st_size != expected_bytes:
        temporary.unlink(missing_ok=True)
        raise BuildError(f"copy verification failed for {destination}")
    os.replace(temporary, destination)
    return True, expected_sha


def payload_digest(rows: list[dict]) -> str:
    """Deterministic digest over every packaged color/normal file."""
    lines = []
    for row in rows:
        lines.append(f"{row['colorSha256']}  {row['id']}/color.png")
        if row.get("normalSha256"):
            lines.append(f"{row['normalSha256']}  {row['id']}/normal.png")
    return sha256_bytes("".join(line + "\n" for line in lines).encode("utf-8"))


def build_manifest(rows: list[dict], generated_at: str) -> dict:
    slots: dict[str, list[dict]] = {}
    for row in sorted(rows, key=lambda item: (item["slot"], (item.get("displayName") or item["name"]).lower(), numeric_key(item["id"]))):
        entry = {
            "id": row["id"],
            "name": row.get("displayName") or row["name"],
            "kitName": row["kitName"],
            "weapon": row["weapon"],
            "slot": row["slot"],
            "swatchUrl": f"{row['id']}/swatch.png",
            "previewUrl": f"{row['id']}/preview.png",
            "colorUrl": f"{row['id']}/color.png",
            "normalUrl": f"{row['id']}/normal.png" if row.get("normalSha256") else None,
        }
        if row.get("description"):
            entry["description"] = row["description"]
        slots.setdefault(str(row["slot"]), []).append(entry)
    ordered = {str(slot): slots[str(slot)] for slot in sorted(int(key) for key in slots)}
    normal_count = sum(1 for row in rows if row.get("normalSha256"))
    return {
        "schemaVersion": 2,
        "generatedAt": generated_at,
        "counts": {
            "kits": len(rows),
            "slots": len(ordered),
            "color": len(rows),
            "normal": normal_count,
            "colorOnly": len(rows) - normal_count,
            "payloadBytes": sum(
                row["colorBytes"] + (row.get("normalBytes") or 0) for row in rows
            ),
        },
        "slots": ordered,
    }


def verify_layout(manifest: dict, out_dir: Path, rows: list[dict]) -> list[str]:
    errors: list[str] = []
    out_resolved = out_dir.resolve()
    seen: set[str] = set()
    for slot, entries in manifest.get("slots", {}).items():
        if not str(slot).isdigit():
            errors.append(f"slot key is not numeric: {slot!r}")
        for entry in entries:
            ident = str(entry.get("id") or "")
            if ident in seen:
                errors.append(f"duplicate id in manifest: {ident}")
            seen.add(ident)
            for key in ("swatchUrl", "previewUrl", "colorUrl", "normalUrl"):
                value = entry.get(key)
                if value is None and key == "normalUrl":
                    continue
                if not isinstance(value, str) or not value:
                    errors.append(f"{ident}: missing {key}")
                    continue
                candidate = (out_dir / value.replace("\\", "/")).resolve()
                if out_resolved not in candidate.parents:
                    errors.append(f"{ident}: {key} escapes {out_dir}: {value}")
                    continue
                if not candidate.is_file():
                    errors.append(f"{ident}: {key} file missing: {value}")
    return errors


def main(argv: list[str] | None = None) -> int:
    args = parse_args(sys.argv[1:] if argv is None else argv)
    kits_path = args.kits.resolve()
    report_path = args.report.resolve()
    textures = args.textures.resolve()
    out_dir = args.out.resolve()
    manifest_path = out_dir / "manifest.json"

    try:
        if not textures.is_dir():
            raise BuildError(f"texture root not found: {textures}")
        if not out_dir.is_dir():
            raise BuildError(f"asset root not found: {out_dir}")
        report = load_json(report_path, "swatch report")
        if not isinstance(report, dict):
            raise BuildError("swatch report is not a JSON object")
        kit_list = report.get("kits")
        if not isinstance(kit_list, list) or not kit_list:
            raise BuildError("swatch report has no kits[] entries")
        kits_data = load_json(kits_path, "kits.json")
        if not isinstance(kits_data, dict):
            raise BuildError("kits.json is not a JSON object")

        records = [record for record in kit_list if isinstance(record, dict)]
        if len(records) != len(kit_list):
            raise BuildError("swatch report has non-object kits[] entries")
        ids = [str(record.get("kitId") or "").strip() for record in records]
        duplicates = sorted({kit_id for kit_id in ids if ids.count(kit_id) > 1})
        if duplicates:
            raise BuildError(f"duplicate kit ids in swatch report: {', '.join(duplicates)}")

        rows = [validate_kit(record, kits_data, textures, out_dir) for record in records]
        name_map = {}
        name_map_path = args.name_map.resolve()
        if name_map_path.is_file():
            loaded_names = load_json(name_map_path, "finish name map")
            if not isinstance(loaded_names, dict) or not isinstance(loaded_names.get("kits"), dict):
                raise BuildError("finish name map has no kits{} object")
            name_map = loaded_names["kits"]
        for row in rows:
            names = name_map.get(row["id"])
            if isinstance(names, dict):
                display = str(names.get("name") or "").strip()
                if display:
                    row["displayName"] = display
                description = str(names.get("description") or "").strip()
                if description:
                    row["description"] = description
            row["colorSha256"] = row["colorInfo"]["sha256"]
            row["colorBytes"] = row["colorInfo"]["bytes"]
            row["normalSha256"] = row["normalInfo"]["sha256"] if row["normalInfo"] else None
            row["normalBytes"] = row["normalInfo"]["bytes"] if row["normalInfo"] else None
    except BuildError as error:
        print(f"error: {error}", file=sys.stderr)
        return 2

    total_payload_bytes = sum(row["colorBytes"] + (row["normalBytes"] or 0) for row in rows)
    plan = {
        "kits": len(rows),
        "slots": dict(sorted(Counter(row["slot"] for row in rows).items())),
        "colorFiles": len(rows),
        "normalFiles": sum(1 for row in rows if row["normalSha256"]),
        "colorOnlyKits": [row["id"] for row in rows if not row["normalSha256"]],
        "payloadBytes": total_payload_bytes,
        "payloadSha256": payload_digest(rows),
    }

    if args.dry_run:
        summary = {**plan, "dryRun": True}
        if args.json:
            print(json.dumps(summary, indent=2))
        else:
            print(f"validated {plan['kits']} kits, {plan['normalFiles']} normals, "
                  f"{plan['payloadBytes']:,} bytes; color-only: {', '.join(plan['colorOnlyKits']) or 'none'}")
            for slot, count in plan["slots"].items():
                print(f"  slot {slot:>3} {SLOT_NAMES.get(int(slot), ''):<14} {count} kits")
        return 0

    copied_files = 0
    copied_bytes = 0
    try:
        if not args.verify_only:
            for row in rows:
                dest_dir = out_dir / row["id"]
                for kind, source_key, info_key, sha_key, bytes_key in (
                    ("color.png", "colorSource", "colorInfo", "colorSha256", "colorBytes"),
                    ("normal.png", "normalSource", "normalInfo", "normalSha256", "normalBytes"),
                ):
                    source = row[source_key]
                    if source is None:
                        # A stale normal from an older payload must not survive a color-only kit.
                        stale = dest_dir / kind
                        if kind == "normal.png" and stale.exists():
                            stale.unlink()
                        continue
                    did_copy, _ = copy_verified(
                        source, dest_dir / kind, row[sha_key], row[bytes_key], args.force
                    )
                    if did_copy:
                        copied_files += 1
                        copied_bytes += row[bytes_key]

            manifest = build_manifest(rows, datetime.now(timezone.utc).isoformat(timespec="seconds"))
            errors = verify_layout(manifest, out_dir, rows)
            if errors:
                raise BuildError("; ".join(errors[:10]))
            text = json.dumps(manifest, indent=2) + "\n"
            temporary = manifest_path.with_name(manifest_path.name + ".tmp")
            temporary.write_text(text, encoding="utf-8", newline="\n")
            os.replace(temporary, manifest_path)

            # Prove the existing swatch/preview art was not modified by the copy pass.
            for row in rows:
                if sha256_file(row["swatchPath"]) != row["swatchHash"]:
                    raise BuildError(f"kit {row['id']} swatch.png changed during packaging")
                if sha256_file(row["previewPath"]) != row["previewHash"]:
                    raise BuildError(f"kit {row['id']} preview.png changed during packaging")

        manifest = load_json(manifest_path, "packaged manifest")
        if not isinstance(manifest, dict):
            raise BuildError("packaged manifest is not a JSON object")
        if manifest.get("schemaVersion") != 2:
            raise BuildError(f"packaged manifest schemaVersion is {manifest.get('schemaVersion')!r}, expected 2")
        errors = verify_layout(manifest, out_dir, rows)
        if errors:
            raise BuildError("; ".join(errors[:10]))
        manifest_ids = {
            str(entry.get("id"))
            for entries in manifest.get("slots", {}).values()
            for entry in entries
        }
        missing_ids = sorted(set(row["id"] for row in rows) - manifest_ids, key=numeric_key)
        if missing_ids:
            raise BuildError(f"manifest is missing kit ids: {', '.join(missing_ids)}")
        for row in rows:
            for kind, expected in (
                ("color.png", row["colorSha256"]),
                ("normal.png", row["normalSha256"]),
            ):
                target = out_dir / row["id"] / kind
                if expected is None:
                    if target.exists():
                        raise BuildError(f"kit {row['id']} has no decoded normal but {kind} exists")
                    continue
                if not target.is_file():
                    raise BuildError(f"kit {row['id']} packaged {kind} is missing")
                actual = sha256_file(target)
                if actual != expected:
                    raise BuildError(f"kit {row['id']} packaged {kind} sha256 mismatch: {actual} != {expected}")
    except (BuildError, OSError) as error:
        print(f"error: {error}", file=sys.stderr)
        return 1

    manifest_bytes = manifest_path.stat().st_size
    manifest_sha256 = sha256_file(manifest_path)
    summary = {
        **plan,
        "manifest": str(manifest_path),
        "manifestBytes": manifest_bytes,
        "manifestSha256": manifest_sha256,
        "copiedFiles": copied_files,
        "copiedBytes": copied_bytes,
        "verified": True,
        "verifyOnly": bool(args.verify_only),
        "force": bool(args.force),
    }
    if args.json:
        print(json.dumps(summary, indent=2))
    else:
        print(f"packaged {plan['kits']} kits across {len(plan['slots'])} slots in {out_dir}")
        print(f"payload: {plan['colorFiles']} color + {plan['normalFiles']} normal PNGs, "
              f"{plan['payloadBytes']:,} bytes; color-only: {', '.join(plan['colorOnlyKits']) or 'none'}")
        print(f"copied: {copied_files} files, {copied_bytes:,} bytes")
        for slot, count in plan["slots"].items():
            print(f"  slot {slot:>3} {SLOT_NAMES.get(int(slot), ''):<14} {count} kits")
        print(f"manifest: {manifest_bytes:,} bytes, sha256 {manifest_sha256}")
        print(f"payload sha256: {plan['payloadSha256']}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
