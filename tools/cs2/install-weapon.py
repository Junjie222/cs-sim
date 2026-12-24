"""Installs a prepared weapon into every installed Counter-Strike 2 map pack.

The armory contract is one file per model plus a hash-pinned manifest entry. This is the install
step of the CS2 weapon pipeline, generalized from the per-weapon installers used for the AK-47,
Glock-18, P250, AWP, Deagle, USP-S and Karambit:

  * copies `source-armory/slot-<n>.glb` (held/world model) and, when present,
    `source-armory/slot-<n>-pov.glb` (first-person model) into each pack,
  * replaces that slot's `armory[]` entry with the SHA-256 of the installed bytes, keeping the list
    sorted by slot and every other entry untouched,
  * writes `map-manifest.before-armory-<slot>.json` once, so the install can be undone by hand.

Usage:
  py -3 tools/cs2/install-weapon.py --slot 51 --name "M4A4" --model <held.glb>
      [--pov <pov.glb>] [--first-person-offset x,y,z] [--maps-dir <maps folder>]
      [--only de_mirage,de_nuke]

The maps directory defaults to the app's maps folder (tools/library_path.py).
"""

import argparse
import hashlib
import json
import os
import shutil
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from library_path import maps_folder  # noqa: E402


# Bomb, hostage, arms-race and KZ packs all carry the CS2 armory, and so do the CS:GO maps (csgo_de_cache).
PACK_PREFIXES = ("de_", "cs_", "ar_", "kz_", "csgo_")


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def place(source, target, shared):
    """Puts `source` at `target` by rename: the first pack gets a copy, the others a hard link to it. Writing over the
    old file instead would edit every pack that shares it (tools/cs2/dedupe-packs.py)."""
    staging = target.with_name(target.name + ".staging")
    staging.unlink(missing_ok=True)
    try:
        if source not in shared:
            raise OSError("first copy")
        os.link(shared[source], staging)
    except OSError:
        shutil.copyfile(source, staging)
    os.replace(staging, target)
    shared.setdefault(source, target)


def counter_strike_packs(maps_dir, only):
    packs = []
    for entry in sorted(maps_dir.iterdir()):
        if not entry.is_dir() or not entry.name.startswith(PACK_PREFIXES):
            continue
        if only and entry.name not in only:
            continue
        if (entry / "map-manifest.json").is_file():
            packs.append(entry)
    return packs


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--slot", type=int, required=True)
    parser.add_argument("--name", required=True)
    parser.add_argument("--model", type=Path, required=True)
    parser.add_argument("--pov", type=Path)
    parser.add_argument("--first-person-offset")
    parser.add_argument("--maps-dir", type=Path,
                        default=maps_folder())
    parser.add_argument("--only", default="")
    args = parser.parse_args()

    if not args.model.is_file():
        raise SystemExit(f"Missing held model: {args.model}")
    if args.pov and not args.pov.is_file():
        raise SystemExit(f"Missing first-person model: {args.pov}")
    only = {name.strip() for name in args.only.split(",") if name.strip()}
    packs = counter_strike_packs(args.maps_dir, only)
    if not packs:
        raise SystemExit(f"No Counter-Strike map packs under {args.maps_dir}")

    held_relative = f"source-armory/slot-{args.slot}.glb"
    pov_relative = f"source-armory/slot-{args.slot}-pov.glb"

    shared = {}
    for pack in packs:
        manifest_path = pack / "map-manifest.json"
        backup = pack / f"map-manifest.before-armory-{args.slot}.json"
        if not backup.exists():
            shutil.copyfile(manifest_path, backup)

        target = pack / held_relative
        target.parent.mkdir(parents=True, exist_ok=True)
        place(args.model, target, shared)
        entry = {
            "slot": args.slot,
            "name": args.name,
            "file": held_relative,
            "sha256": digest(target),
        }
        if args.pov:
            pov_target = pack / pov_relative
            place(args.pov, pov_target, shared)
            entry["firstPerson"] = {"file": pov_relative, "sha256": digest(pov_target)}
        if args.first_person_offset:
            offset = [float(value) for value in args.first_person_offset.split(",")]
            if len(offset) != 3:
                raise SystemExit("--first-person-offset needs three comma-separated numbers")
            entry["firstPersonOffset"] = offset

        manifest = json.loads(manifest_path.read_text(encoding="utf-8-sig"))
        armory = [row for row in manifest.get("armory", []) if row.get("slot") != args.slot]
        armory.append(entry)
        armory.sort(key=lambda row: row.get("slot", 0))
        manifest["armory"] = armory
        manifest_path.write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        print(f"{pack.name}: slot {args.slot} {args.name} {entry['sha256'][:12]} ({len(armory)} armory entries)")

    print(f"installed slot {args.slot} into {len(packs)} pack(s)")


if __name__ == "__main__":
    sys.exit(main())
