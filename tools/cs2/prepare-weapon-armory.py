"""Packs every exported CS2 gun into an armory held model and installs it.

The slot table is the same append-only list the catalog uses: slots 46-50 are the extra pistols
that previously borrowed the P250/Glock/Deagle rigs, and 51-73 are the `cs2Roster` guns in
`src/prepared-catalog.cjs`. Nothing here renumbers an installed slot.

Usage:
  py -3 tools/cs2/prepare-weapon-armory.py [--export <weapon-export-raw>] [--stage <weapon-stage>]
      [--max-texture 4096] [--install] [--only 51,52]

Without --install the packed files stay in the stage directory; add --install to write them into
every installed Counter-Strike map pack through install-weapon.py.
"""

import argparse
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from library_path import maps_folder  # noqa: E402

# slot, display name, exported model folder under weapons/models/
WEAPONS = [
    (46, "Five-SeveN", "fiveseven"),
    (47, "Tec-9", "tec9"),
    (48, "CZ75-Auto", "cz75a"),
    (49, "P2000", "hkp2000"),
    (50, "R8 Revolver", "revolver"),
    (51, "M4A4", "m4a4"),
    (52, "M4A1-S", "m4a1_silencer"),
    (53, "Galil AR", "galilar"),
    (54, "FAMAS", "famas"),
    (55, "SG 553", "sg556"),
    (56, "AUG", "aug"),
    (57, "SSG 08", "ssg08"),
    (58, "G3SG1", "g3sg1"),
    (59, "SCAR-20", "scar20"),
    (60, "MP9", "mp9"),
    (61, "MAC-10", "mac10"),
    (62, "MP7", "mp7"),
    (63, "MP5-SD", "mp5sd"),
    (64, "UMP-45", "ump45"),
    (65, "P90", "p90"),
    (66, "PP-Bizon", "bizon"),
    (67, "Nova", "nova"),
    (68, "XM1014", "xm1014"),
    (69, "Sawed-Off", "sawedoff"),
    (70, "MAG-7", "mag7"),
    (71, "Dual Berettas", "elite"),
    (72, "M249", "m249"),
    (73, "Negev", "negev"),
]


def main():
    root = Path(__file__).resolve().parent.parent.parent
    parser = argparse.ArgumentParser()
    parser.add_argument("--export", type=Path, default=root / "build/counter-strike-export/weapon-export-raw")
    parser.add_argument("--stage", type=Path, default=root / "build/counter-strike-export/weapon-stage")
    parser.add_argument("--max-texture", type=int, default=4096)
    parser.add_argument("--install", action="store_true")
    parser.add_argument("--pov", action="store_true", help="build first-person viewmodels from a POV template")
    parser.add_argument("--templates", type=Path, default=None,
                        help="pack directory holding the template POV models (default: Mirage)")
    parser.add_argument("--only", default="")
    args = parser.parse_args()

    templates = args.templates or maps_folder() / "de_mirage" / "source-armory"
    # Pistols pose in the one-handed pistol rig; everything else uses the two-handed rifle rig.
    PISTOL_SLOTS = {46, 47, 48, 49, 50, 71}

    only = {int(value) for value in args.only.split(",") if value.strip()}
    packer = Path(__file__).resolve().parent / "pack-held-model.py"
    installer = Path(__file__).resolve().parent / "install-weapon.py"
    args.stage.mkdir(parents=True, exist_ok=True)

    built = []
    failed = []
    for slot, name, folder in WEAPONS:
        if only and slot not in only:
            continue
        models = sorted((args.export / "weapons/models" / folder).glob("weapon_*.glb"))
        models = [path for path in models if not path.stem.endswith(("_mag", "_physics", "_mag_physics"))]
        if not models:
            failed.append((slot, name, "no exported model"))
            continue
        target = args.stage / f"slot-{slot}.glb"
        if target.exists() and target.stat().st_mtime >= models[0].stat().st_mtime:
            built.append((slot, name, target))
            continue
        result = subprocess.run([sys.executable, str(packer), str(models[0]), str(target),
                                 "--max-texture", str(args.max_texture)],
                                capture_output=True, text=True)
        if result.returncode != 0:
            failed.append((slot, name, (result.stderr or result.stdout).strip().splitlines()[-1:]
                           or "packer failed"))
            continue
        print(f"slot {slot:2d} {name}: {result.stdout.strip().splitlines()[-1]}")
        built.append((slot, name, target))

    print(f"packed {len(built)} weapon(s), {len(failed)} failed")
    for slot, name, reason in failed:
        print(f"  FAILED slot {slot} {name}: {reason}")

    if args.pov:
        packer = Path(__file__).resolve().parent / "pack-held-model.py"
        assembler = Path(__file__).resolve().parent / "assemble-weapon-pov.py"
        for slot, name, target in list(built):
            row = next((item for item in WEAPONS if item[0] == slot), None)
            source = sorted((args.export / "weapons/models" / row[2]).glob("weapon_*.glb"))
            source = [path for path in source if not path.stem.endswith(("_mag", "_physics", "_mag_physics"))]
            if not source:
                failed.append((slot, name, "no export for the viewmodel"))
                continue
            small = args.stage / f"slot-{slot}-pov-source.glb"
            if not small.exists() or small.stat().st_mtime < source[0].stat().st_mtime:
                result = subprocess.run([sys.executable, str(packer), str(source[0]), str(small),
                                         "--max-texture", "1024"], capture_output=True, text=True)
                if result.returncode != 0:
                    failed.append((slot, name, "pov source pack failed"))
                    continue
            template = templates / ("slot-32-pov.glb" if slot in PISTOL_SLOTS else "slot-0-pov.glb")
            if not template.is_file():
                failed.append((slot, name, f"missing template {template}"))
                continue
            out = args.stage / f"slot-{slot}-pov.glb"
            result = subprocess.run([sys.executable, str(assembler), "--slot", str(slot),
                                     "--held", str(small), "--template", str(template),
                                     "--out", str(out)], capture_output=True, text=True)
            if result.returncode != 0:
                failed.append((slot, name, (result.stderr or result.stdout).strip().splitlines()[-1:]))
                continue
            print(f"slot {slot:2d} {name} viewmodel: {result.stdout.strip().splitlines()[-1]}")

    if args.install:
        for slot, name, target in built:
            pov = args.stage / f"slot-{slot}-pov.glb"
            arguments = [sys.executable, str(installer), "--slot", str(slot),
                         "--name", name, "--model", str(target)]
            if args.pov and pov.is_file():
                arguments += ["--pov", str(pov)]
            result = subprocess.run(arguments, capture_output=True, text=True)
            if result.returncode != 0:
                print(f"  install failed for {name}: {result.stderr.strip()}")
                continue
            print("  " + result.stdout.strip().splitlines()[-1])

    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
