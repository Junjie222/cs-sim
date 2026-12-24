"""Packs and installs the CS2 knives.

The knives share the armory contract with the guns, but CS2 ships them with a single `body_legacy`
mesh (no HD body) and no muzzle, and their first-person rig is the melee POV (the Karambit's), whose
clips drive `fire` and `secondary` as light and heavy swings.

Usage:
  py -3 tools/cs2/prepare-knife-armory.py [--pov] [--install] [--only 74,75]

Slots come from `cs2Roster` in src/prepared-catalog.cjs; each maps to the CS2 model folder of the
same knife.
"""

import argparse
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from library_path import maps_folder  # noqa: E402

# slot, display name, exported model folder (CS2 code name)
KNIVES = [
    (74, "Bayonet", "knife_bayonet"),
    (75, "Flip Knife", "knife_flip"),
    (76, "Gut Knife", "knife_gut"),
    (77, "Huntsman Knife", "knife_tactical"),
    (78, "Falchion Knife", "knife_falchion"),
    (79, "Bowie Knife", "knife_bowie"),
    (80, "Shadow Daggers", "knife_push"),
    (81, "Ursus Knife", "knife_ursus"),
    (82, "Navaja Knife", "knife_navaja"),
    (83, "Stiletto Knife", "knife_stiletto"),
    (84, "Talon Knife", "knife_talon"),
    (85, "Classic Knife", "knife_css"),
    (86, "Paracord Knife", "knife_cord"),
    (87, "Survival Knife", "knife_canis"),
    (88, "Nomad Knife", "knife_outdoor"),
    (89, "Skeleton Knife", "knife_skeleton"),
    (90, "Kukri Knife", "knife_kukri"),
]


def main():
    root = Path(__file__).resolve().parent.parent.parent
    parser = argparse.ArgumentParser()
    parser.add_argument("--export", type=Path, default=root / "build/counter-strike-export/weapon-export-raw")
    parser.add_argument("--stage", type=Path, default=root / "build/counter-strike-export/weapon-stage")
    parser.add_argument("--max-texture", type=int, default=4096)
    parser.add_argument("--pov", action="store_true")
    parser.add_argument("--install", action="store_true")
    parser.add_argument("--only", default="")
    args = parser.parse_args()

    only = {int(value) for value in args.only.split(",") if value.strip()}
    packer = Path(__file__).resolve().parent / "pack-held-model.py"
    # The knife assembler synthesizes the identity `weapon_offset` bone that the Karambit template
    # clips drive, which knife_push/Shadow Daggers lacks; the gun assembler leaves it on the hidden
    # template node and its mesh never moves. Prefer the knife assembler, fall back if absent.
    knife_assembler = Path(__file__).resolve().parent / "assemble-knife-pov.py"
    assembler = knife_assembler if knife_assembler.is_file() else Path(__file__).resolve().parent / "assemble-weapon-pov.py"
    installer = Path(__file__).resolve().parent / "install-weapon.py"
    template = maps_folder() / "de_mirage" / "source-armory" / "slot-12-pov.glb"
    args.stage.mkdir(parents=True, exist_ok=True)

    built, failed = [], []
    for slot, name, folder in KNIVES:
        if only and slot not in only:
            continue
        models = [path for path in sorted((args.export / "weapons/models/knife" / folder).glob("weapon_*.glb"))
                  if not path.stem.endswith(("_physics", "_mag"))]
        if not models:
            failed.append((slot, name, "no exported model"))
            continue
        target = args.stage / f"slot-{slot}.glb"
        if not target.exists() or target.stat().st_mtime < models[0].stat().st_mtime:
            result = subprocess.run([sys.executable, str(packer), str(models[0]), str(target),
                                     "--no-muzzle", "--max-texture", str(args.max_texture)],
                                    capture_output=True, text=True, errors='replace')
            if result.returncode != 0:
                failed.append((slot, name, (result.stderr or result.stdout).strip().splitlines()[-1:]))
                continue
        print(f"slot {slot:2d} {name}: {target.stat().st_size / 1024 / 1024:.1f} MiB")
        built.append((slot, name, target))

        if args.pov:
            if not template.is_file():
                failed.append((slot, name, f"missing template {template}"))
                continue
            out = args.stage / f"slot-{slot}-pov.glb"
            result = subprocess.run([sys.executable, str(assembler), "--slot", str(slot),
                                     "--held", str(target), "--template", str(template),
                                     "--out", str(out)], capture_output=True, text=True, errors='replace')
            if result.returncode != 0:
                failed.append((slot, name, (result.stderr or result.stdout).strip().splitlines()[-1:]))
                continue
            print(f"         viewmodel: {result.stdout.strip().splitlines()[-1]}")

    print(f"packed {len(built)} knife(s), {len(failed)} failed")
    for slot, name, reason in failed:
        print(f"  FAILED slot {slot} {name}: {reason}")

    if args.install:
        for slot, name, target in built:
            arguments = [sys.executable, str(installer), "--slot", str(slot), "--name", name, "--model", str(target)]
            pov = args.stage / f"slot-{slot}-pov.glb"
            if args.pov and pov.is_file():
                arguments += ["--pov", str(pov)]
            result = subprocess.run(arguments, capture_output=True, text=True, errors='replace')
            print("  " + (result.stdout.strip().splitlines()[-1] if result.returncode == 0 else result.stderr.strip()))

    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
