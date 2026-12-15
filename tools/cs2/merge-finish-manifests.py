"""Merge per-slot finish extraction manifests into one runtime texture manifest.

`extract-finish-textures.py` writes a single `manifest.json` per run, so running
it once per armory slot leaves only the last slot's results. The finish library
(`src/finish-library.mjs`) indexes decoded PNGs by kit id from a single
`textures/manifest.json`, so the per-slot manifests have to be combined.

Each input is the manifest from one run (default:
`build/finishes/textures/.work/manifests/slot-<N>.json`). Results are de-duplicated
by kit id, keeping the record with the most decoded PNGs, and annotated with the
app slot and weapon from `build/finishes/kits.json`. A coverage report is written
alongside: per slot, how many kits declare colour + normal, how many decoded both,
total PNG bytes, and slots with no complete kit.

usage:
  py -3 tools/cs2/merge-finish-manifests.py
  py -3 tools/cs2/merge-finish-manifests.py --manifests build/finishes/textures/.work/manifests
  py -3 tools/cs2/merge-finish-manifests.py --dry-run

The output manifest keeps schemaVersion 1 and the extractor's field names so
existing readers (and `make-finish-swatches.py`) keep working; it adds `slot`
and `weapon` to every result and a `slotSummary` block.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import struct
import sys
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DEFAULT_MANIFESTS = ROOT / "build" / "finishes" / "textures" / ".work" / "manifests"
DEFAULT_KITS = ROOT / "build" / "finishes" / "kits.json"
DEFAULT_OUT = ROOT / "build" / "finishes" / "textures" / "manifest.json"
DEFAULT_REPORT = ROOT / "build" / "finishes" / "finish-extract-coverage.json"
DEFAULT_REPORT_MD = ROOT / "build" / "finishes" / "finish-extract-coverage.md"

# Stable app slots. Keep in step with src/prepared-catalog.cjs and
# src/finish-library.mjs. CS2 weapon entity -> app armory slot.
SLOT_BY_WEAPON = {
    "weapon_ak47": 0,
    "weapon_glock": 1,
    "weapon_p250": 32,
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
}

SLOT_NAMES = {
    0: "AK-47", 1: "Glock-18", 32: "P250", 43: "AWP", 44: "Desert Eagle",
    45: "USP-S", 46: "Five-SeveN", 47: "Tec-9", 48: "CZ75-Auto", 49: "P2000",
    50: "R8 Revolver", 51: "M4A4", 52: "M4A1-S", 53: "Galil AR", 54: "FAMAS",
    55: "SG 553", 56: "AUG", 57: "SSG 08", 58: "G3SG1", 59: "SCAR-20",
    60: "MP9", 61: "MAC-10", 62: "MP7", 63: "MP5-SD", 64: "UMP-45", 65: "P90",
    66: "PP-Bizon", 67: "Nova", 68: "XM1014", 69: "Sawed-Off", 70: "MAG-7",
    71: "Dual Berettas", 72: "M249", 73: "Negev",
}

STATUS_RANK = {"both": 4, "color-only": 3, "normal-only": 2, "missing": 1}


def parse_args(argv: list[str]) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--manifests", type=Path, default=DEFAULT_MANIFESTS, help="folder of slot-<N>.json manifests")
    parser.add_argument("--kits", type=Path, default=DEFAULT_KITS, help="compact kits.json")
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT, help="merged texture manifest to write")
    parser.add_argument("--report", type=Path, default=DEFAULT_REPORT, help="JSON coverage report")
    parser.add_argument("--report-md", type=Path, default=DEFAULT_REPORT_MD, help="Markdown coverage report")
    parser.add_argument("--dry-run", action="store_true", help="print the summary without writing files")
    return parser.parse_args(argv)


def png_info(path: Path) -> dict | None:
    try:
        with path.open("rb") as handle:
            head = handle.read(33)
    except OSError:
        return None
    if len(head) < 24 or head[:8] != b"\x89PNG\r\n\x1a\n" or head[12:16] != b"IHDR":
        return None
    width, height = struct.unpack(">II", head[16:24])
    return {"width": width, "height": height, "bytes": path.stat().st_size,
            "sha256": hashlib.sha256(path.read_bytes()).hexdigest()}


def load_json(path: Path) -> dict:
    return json.loads(path.read_text(encoding="utf-8-sig"))


def kit_rows(kits: dict) -> dict[str, dict]:
    rows = {}
    for ident, row in kits.items():
        if isinstance(row, dict):
            rows[str(ident)] = row
    return rows


def decoded_pngs(result: dict) -> list[Path]:
    found: list[Path] = []
    for kind in ("color", "normal"):
        for item in result.get("textures", {}).get(kind, []) or []:
            raw = item.get("png")
            if not raw:
                continue
            path = Path(raw)
            if path.is_file() and png_info(path):
                found.append(path)
    return found


def result_quality(result: dict) -> tuple:
    pngs = decoded_pngs(result)
    return (STATUS_RANK.get(result.get("status", "missing"), 0), len(pngs),
            sum(path.stat().st_size for path in pngs))


def merge(manifests: list[tuple[Path, dict]], kits_by_id: dict[str, dict]) -> tuple[dict, dict]:
    best: dict[str, tuple[tuple, dict, Path]] = {}
    downloads: list[dict] = []
    errors: list[str] = []
    sources: list[dict] = []
    for path, manifest in manifests:
        sources.append({
            "path": str(path),
            "slot": manifest.get("slot"),
            "weapon": manifest.get("weapon"),
            "selected": (manifest.get("counts") or {}).get("selected", 0),
            "downloads": len(manifest.get("downloads") or []),
            "errors": len(manifest.get("errors") or []),
        })
        downloads.extend(manifest.get("downloads") or [])
        for error in manifest.get("errors") or []:
            errors.append(f"{path.name}: {error}")
        for result in manifest.get("results") or []:
            ident = str(result.get("kitIndex") or result.get("name") or "").strip()
            if not ident:
                continue
            quality = result_quality(result)
            if ident not in best or quality > best[ident][0]:
                best[ident] = (quality, result, path)

    merged_results = []
    for ident, (quality, result, source) in best.items():
        row = dict(result)
        kit = kits_by_id.get(ident) or {}
        weapon = kit.get("weapon") or row.get("weapon")
        slot = SLOT_BY_WEAPON.get(weapon) if weapon else None
        row["weapon"] = weapon
        row["slot"] = slot
        row["sourceManifest"] = source.name
        row["decodedPngs"] = len(decoded_pngs(row))
        merged_results.append(row)

    merged_results.sort(key=lambda row: (row.get("slot") if row.get("slot") is not None else 999, numeric_key(row.get("kitIndex"))))
    counts = {"selected": len(merged_results), "both": 0, "color-only": 0, "normal-only": 0, "missing": 0}
    for row in merged_results:
        counts[row.get("status", "missing")] = counts.get(row.get("status", "missing"), 0) + 1
    return {
        "schemaVersion": 1,
        "generatedAt": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "sources": sources,
        "counts": counts,
        "results": merged_results,
        "downloads": downloads,
        "errors": errors,
    }, {"sources": sources}


def numeric_key(value) -> tuple:
    text = str(value or "")
    return (0, int(text)) if text.isdigit() else (1, text)


def coverage(merged: dict, kits_by_id: dict[str, dict]) -> dict:
    # Every kit that declares colour + normal in kits.json is a candidate.
    expected: dict[int, list[str]] = {}
    for ident, kit in kits_by_id.items():
        weapon = kit.get("weapon")
        slot = SLOT_BY_WEAPON.get(weapon)
        if slot is None:
            continue
        files = kit.get("files") or {}
        if files.get("color") and files.get("normal"):
            expected.setdefault(slot, []).append(ident)

    decoded = {row.get("kitIndex"): row for row in merged["results"]}
    slots: dict[str, dict] = {}
    for slot, ids in sorted(expected.items()):
        complete = [i for i in ids if (decoded.get(i) or {}).get("status") == "both"]
        bytes_total = sum(
            sum(path.stat().st_size for path in decoded_pngs(decoded[i]))
            for i in complete
        )
        slots[str(slot)] = {
            "slot": slot,
            "name": SLOT_NAMES.get(slot, ""),
            "weapon": (kits_by_id.get(ids[0]) or {}).get("weapon"),
            "declaredComplete": len(ids),
            "extractedComplete": len(complete),
            "pngBytes": bytes_total,
            "missingKits": sorted(set(ids) - set(complete), key=numeric_key),
        }

    zero = [row for row in slots.values() if row["extractedComplete"] == 0]
    total_png_bytes = sum(
        sum(path.stat().st_size for path in decoded_pngs(row)) for row in merged["results"]
    )
    total_pngs = sum(len(decoded_pngs(row)) for row in merged["results"])
    return {
        "generatedAt": merged["generatedAt"],
        "slots": slots,
        "totals": {
            "slots": len(slots),
            "declaredComplete": sum(row["declaredComplete"] for row in slots.values()),
            "extractedComplete": sum(row["extractedComplete"] for row in slots.values()),
            "pngs": total_pngs,
            "pngBytes": total_png_bytes,
            "zeroCompleteSlots": [row["slot"] for row in zero],
        },
    }


def markdown(report: dict) -> str:
    lines = [
        "# Finish extraction coverage",
        "",
        f"Generated {report['generatedAt']} by `tools/cs2/merge-finish-manifests.py`.",
        "",
        "| Slot | Weapon | Kits with colour+normal | Extracted both | PNG bytes |",
        "| ---: | --- | ---: | ---: | ---: |",
    ]
    for row in sorted(report["slots"].values(), key=lambda item: item["slot"]):
        lines.append(
            f"| {row['slot']} | {row['name']} | {row['declaredComplete']} | "
            f"{row['extractedComplete']} | {row['pngBytes']:,} |"
        )
    totals = report["totals"]
    lines += [
        "",
        f"Totals: {totals['extractedComplete']}/{totals['declaredComplete']} complete kits, "
        f"{totals['pngs']} PNGs, {totals['pngBytes']:,} bytes.",
        "",
    ]
    if totals["zeroCompleteSlots"]:
        lines.append("Slots with zero complete kits: " + ", ".join(str(s) for s in totals["zeroCompleteSlots"]))
    else:
        lines.append("Every slot has at least one complete kit.")
    return "\n".join(lines) + "\n"


def main(argv: list[str] | None = None) -> int:
    args = parse_args(sys.argv[1:] if argv is None else argv)
    if not args.manifests.is_dir():
        print(f"error: manifest folder not found: {args.manifests}", file=sys.stderr)
        return 2
    paths = sorted(args.manifests.glob("slot-*.json"), key=lambda path: numeric_key(path.stem.split("-", 1)[1]))
    if not paths:
        print(f"error: no slot-*.json manifests in {args.manifests}", file=sys.stderr)
        return 2
    manifests = [(path, load_json(path)) for path in paths]
    kits_by_id = kit_rows(load_json(args.kits))

    merged, _ = merge(manifests, kits_by_id)
    report = coverage(merged, kits_by_id)
    merged["coverage"] = report["totals"]
    merged["slotSummary"] = {
        slot: {key: row[key] for key in ("name", "weapon", "declaredComplete", "extractedComplete", "pngBytes")}
        for slot, row in report["slots"].items()
    }

    print(f"merged {len(merged['results'])} kits from {len(manifests)} slot manifests")
    print(f"counts: {merged['counts']}")
    for row in sorted(report["slots"].values(), key=lambda item: item["slot"]):
        print(f"  slot {row['slot']:>3} {row['name']:<14} {row['extractedComplete']}/{row['declaredComplete']} "
              f"pngBytes={row['pngBytes']:,}")
    print(f"downloads recorded: {len(merged['downloads'])}, errors: {len(merged['errors'])}")

    if args.dry_run:
        return 0
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(merged, indent=2) + "\n", encoding="utf-8")
    args.report.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    args.report_md.write_text(markdown(report), encoding="utf-8")
    print(f"manifest: {args.out}")
    print(f"report: {args.report}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
