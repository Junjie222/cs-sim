"""Install (or roll back) the animated CS2 team rigs in every installed CS2 map pack.

usage: python -I tools/cs2/install-team-animations.py [--built DIR] [--maps DIR] [--apply] [--rollback]

--built  folder with the ct.glb / t.glb that build-team-animations.py wrote (default build/counter-strike-export/team-animations)
--maps   the maps root (default: the app's maps folder, tools/library_path.py); the packs are every de_* folder holding source-teams/ct.glb + t.glb
--apply  do it; without it the script only checks and reports (a dry run)
--previous  folder with the animated rigs installed now (an earlier build): their hashes are replaced too, so a rebuilt clip
          set (e.g. the added draw_* deploys) upgrades the packs; the backups keep naming the un-animated rig
--rollback  put the un-animated rigs back (the backups below) and swap the two manifest hashes back

Install, per pack and team:
  * `source-teams/{team}.before-animations.glb` is the backup of the rig being replaced (a hard link, so it costs no space; created
    when missing) and `map-manifest.before-animations.json` is a copy of the manifest (created when missing);
  * the new bytes are written ONCE (de_mirage, staged beside the target then os.replace, never through the old hard link) and every
    other pack is hard-linked to that file, exactly like tools/cs2/install-cs-map.py does for a new map;
  * in `map-manifest.json` only the two `teamModels.{t,ct}.sha256` strings change, replaced in the text so key order, indentation
    and line endings stay byte-identical (a pack whose manifest differs elsewhere is left alone and reported).
The app pins both files by sha256 (src/located-pack.cjs readPinnedLayer), so a copied-over file without the matching manifest would
make the team model silently disappear: always use this script, never copy a rig over a pack by hand. Idempotent.
Rollback re-links `{team}.glb` to the backup inode and swaps the hashes back; the animated rig stays in the build folder.
"""
import argparse
import hashlib
import os
import shutil
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from library_path import maps_folder  # noqa: E402

REPO = Path(__file__).resolve().parents[2]
TEAMS = ("ct", "t")


def sha256(path):
    with open(path, "rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def staged(dest, make):
    tmp = dest.with_name(dest.name + ".staging")
    tmp.unlink(missing_ok=True)
    make(tmp)
    os.replace(tmp, dest)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--built", type=Path, default=REPO / "build" / "counter-strike-export" / "team-animations")
    ap.add_argument("--maps", type=Path, default=maps_folder())
    ap.add_argument("--apply", action="store_true")
    ap.add_argument("--rollback", action="store_true")
    ap.add_argument("--previous", type=Path, default=None)
    args = ap.parse_args()
    maps = args.maps
    packs = sorted(p.name for p in maps.glob("*_*") if p.name.startswith(("de_", "cs_", "ar_", "kz_", "csgo_")) and all((p / "source-teams" / f"{t}.glb").exists() for t in TEAMS))
    if "de_mirage" not in packs:
        raise SystemExit(f"{maps}: de_mirage pack with source-teams/ct.glb + t.glb not found")
    packs.remove("de_mirage")
    packs.insert(0, "de_mirage")                                       # de_mirage owns the bytes, the others link to it
    new = {t: args.built / f"{t}.glb" for t in TEAMS}
    for t in TEAMS:
        if not new[t].exists():
            raise SystemExit(f"{new[t]} missing; run tools/cs2/build-team-animations.py first")
    new_sha = {t: sha256(new[t]) for t in TEAMS}
    old_sha = {}
    for t in TEAMS:
        backup = maps / "de_mirage" / "source-teams" / f"{t}.before-animations.glb"
        live = maps / "de_mirage" / "source-teams" / f"{t}.glb"
        if backup.exists():
            old_sha[t] = sha256(backup)
        elif sha256(live) != new_sha[t]:
            old_sha[t] = sha256(live)                                  # first run: the live rig is the original
        else:
            raise SystemExit(f"{live} is already the animated rig and no {backup.name} exists to roll back to")
        if old_sha[t] == new_sha[t]:
            raise SystemExit(f"{t}: the built rig equals the un-animated rig")
    prev_sha = {t: sha256(args.previous / f"{t}.glb") for t in TEAMS} if args.previous else {}
    if prev_sha:
        print("previous   ", prev_sha)
    print("un-animated", old_sha)
    print("animated   ", new_sha)
    want = old_sha if args.rollback else new_sha                       # hashes the packs must end up with
    other = new_sha if args.rollback else old_sha                      # hashes that are replaced
    problems = []
    for pack in packs:
        raw = (maps / pack / "map-manifest.json").read_bytes()
        for t in TEAMS:
            prev_count = raw.count(prev_sha[t].encode()) if t in prev_sha else 0
            if raw.count(old_sha[t].encode()) + raw.count(new_sha[t].encode()) + prev_count != 1:
                problems.append(f"{pack}: manifest holds the {t} hash {raw.count(old_sha[t].encode())}+{raw.count(new_sha[t].encode())} times, expected exactly once")
            live = maps / pack / "source-teams" / f"{t}.glb"
            if sha256(live) not in (old_sha[t], new_sha[t], prev_sha.get(t)):
                problems.append(f"{pack}: {live} is neither the original nor the animated rig")
            backup = maps / pack / "source-teams" / f"{t}.before-animations.glb"
            # A backup of an earlier animated rig (this tool once made those in packs that never held the original) is replaced below.
            if backup.exists() and sha256(backup) not in (old_sha[t], prev_sha.get(t)):
                problems.append(f"{pack}: {backup} is not the original rig")
            if args.rollback and not backup.exists():
                problems.append(f"{pack}: no backup {backup.name} to roll back to")
    if problems:
        raise SystemExit("not touching anything:\n  " + "\n  ".join(problems))
    print(f"preflight ok: {len(packs)} packs, mode {'rollback' if args.rollback else 'install'}, apply={args.apply}")
    if not args.apply:
        return

    for pack in packs:                                                 # backups first (install only)
        if args.rollback:
            continue
        manifest = maps / pack / "map-manifest.json"
        saved = maps / pack / "map-manifest.before-animations.json"
        if not saved.exists() and manifest.read_bytes().count(old_sha["ct"].encode()) == 1:
            shutil.copyfile(manifest, saved)
        for t in TEAMS:
            live = maps / pack / "source-teams" / f"{t}.glb"
            backup = maps / pack / "source-teams" / f"{t}.before-animations.glb"
            if backup.exists() and sha256(backup) == old_sha[t]:
                continue
            # A pack made after the animated rigs never held the original one: its backup is de_mirage's.
            origin = live if sha256(live) == old_sha[t] else maps / "de_mirage" / "source-teams" / f"{t}.before-animations.glb"
            staged(backup, lambda tmp: os.link(origin, tmp))

    for t in TEAMS:                                                    # the rig files
        if args.rollback:
            source = maps / "de_mirage" / "source-teams" / f"{t}.before-animations.glb"
        else:
            source = new[t]
        mirage = maps / "de_mirage" / "source-teams" / f"{t}.glb"
        if sha256(mirage) != want[t]:
            staged(mirage, (lambda tmp: os.link(source, tmp)) if args.rollback else (lambda tmp: shutil.copyfile(source, tmp)))
        assert sha256(mirage) == want[t], mirage
        for pack in packs[1:]:
            dest = maps / pack / "source-teams" / f"{t}.glb"
            if not (dest.exists() and os.path.samefile(dest, mirage)):
                staged(dest, lambda tmp: os.link(mirage, tmp))
    for pack in packs:                                                 # the manifests: only the two hashes
        path = maps / pack / "map-manifest.json"
        raw = path.read_bytes()
        out = raw
        for t in TEAMS:
            out = out.replace(other[t].encode(), want[t].encode())
            if t in prev_sha:
                out = out.replace(prev_sha[t].encode(), want[t].encode())
        if out != raw:
            staged(path, lambda tmp: tmp.write_bytes(out))
    print("rolled back" if args.rollback else "installed")


if __name__ == "__main__":
    sys.exit(main())
