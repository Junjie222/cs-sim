"""Share identical files between installed map packs through NTFS hard links.

usage: python dedupe-packs.py [--maps-dir <maps>] [--min-kib 64] [--apply]

Every CS2 pack carries the same armory, weapon audio and team rigs. install-cs-map.py links them, but the later
installers (weapons, gloves, team animations) write a copy into each pack. This finds files with the same size and
SHA-256 across the packs and replaces the extra copies with links to one of them. Nothing in a manifest changes:
the bytes, names and hashes stay the same.

Without --apply it only reports. Each replacement is a link created beside the file and moved over it, so a pack is
never missing a file, and a file that changed between hashing and linking is left alone. The packs' own installers
write a new file and rename it into place, which detaches that pack's name from the shared copy, so a later install
into one pack never edits the others.
"""
import argparse
import hashlib
import sys
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from library_path import maps_folder  # noqa: E402

parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
parser.add_argument('--maps-dir', type=Path, default=maps_folder())
parser.add_argument('--min-kib', type=int, default=64, help='ignore files smaller than this')
parser.add_argument('--apply', action='store_true', help='replace the duplicates; the default only reports them')
args = parser.parse_args()


def digest(path):
    with path.open('rb') as file:
        return hashlib.file_digest(file, 'sha256').hexdigest()


def signature(path):
    info = path.stat()
    return info.st_size, info.st_mtime_ns, info.st_dev, info.st_ino


by_size = defaultdict(list)
for pack in sorted(args.maps_dir.iterdir()):
    if not pack.is_dir() or not (pack / 'map-manifest.json').is_file():
        continue
    for path in sorted(pack.rglob('*')):
        if path.is_file() and not path.is_symlink() and path.stat().st_size >= args.min_kib * 1024:
            by_size[path.stat().st_size].append(path)

# One representative per physical file: names that are already linked share an inode and need no hashing.
candidates = []
for size, paths in by_size.items():
    files = defaultdict(list)
    for path in paths:
        info = path.stat()
        files[info.st_dev, info.st_ino].append(path)
    if len(files) > 1:
        candidates.append((size, list(files.values())))

seen = {}
representatives = [names[0] for _, files in candidates for names in files]
for path in representatives:
    seen[path] = signature(path)
with ThreadPoolExecutor(4) as pool:
    hashes = dict(zip(representatives, pool.map(digest, representatives)))

saved = replaced = skipped = 0
for size, files in candidates:
    groups = defaultdict(list)
    for names in files:
        groups[hashes[names[0]]].append(names)
    for same in groups.values():
        # Keep the copy that already has the most names, so the fewest files are touched.
        same.sort(key=len, reverse=True)
        keep = same[0][0]
        for names in same[1:]:
            saved += size
            if not args.apply:
                replaced += len(names)
                continue
            if signature(keep) != seen[keep] or signature(names[0]) != seen[names[0]]:
                skipped += len(names)
                saved -= size
                continue
            for path in names:
                staging = path.with_name(path.name + '.linking')
                staging.unlink(missing_ok=True)
                os.link(keep, staging)
                os.replace(staging, path)
                replaced += 1

print(f"{'linked' if args.apply else 'would link'} {replaced} files, {saved / 1024 ** 3:.2f} GiB "
      f"{'freed' if args.apply else 'to free'}{f', {skipped} changed while running and were left alone' if skipped else ''}")
sys.exit(0)
