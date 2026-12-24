"""Exports the third-person clips tools/cs2/build-team-animations.py reads, with Source 2 Viewer.

  python tools/cs2/base/export-team-clips.py --cs2 <Counter-Strike 2> --out <export> --s2v <Source2Viewer-CLI.exe>

<export> is the folder of export-base.py. Its world/ gets the deaths beside the rifle stance (--dmx-root and --idle-root); the others
get a folder each, because the clips of one stance have the names of another's: knife/ (--knife-root), pistol/ (--pistol-root),
hold/ (--hold-root) and draw/ (--draw-root). The game is only read.
"""
import argparse
import re
import sys
from pathlib import Path

from s2v_export import export

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from cs2_game import HELP as CS2_HELP, game_folder  # noqa: E402
from source2 import Vpk  # noqa: E402

WORLD = 'animation/anims/world/'
STANCES = {'world': WORLD + 'shared/death_', 'knife': WORLD + 'knife/_default_knife/', 'pistol': WORLD + 'pistol/_default_pistol/'}


def per_weapon(names, start):
    """The filters for the clips of every weapon that start so. Source 2 Viewer knows no wildcards. The app has no healthshot."""
    pattern = re.compile(rf'{WORLD}\w+/(?!healthshot/)\w+/{start}')
    return sorted({match[0] for match in map(pattern.match, names) if match})


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--cs2', type=Path, help=CS2_HELP)
    parser.add_argument('--out', type=Path, required=True)
    parser.add_argument('--s2v', type=Path, required=True, help='Source2Viewer-CLI.exe')
    args = parser.parse_args()
    game, out, s2v = game_folder(args.cs2), args.out.resolve(), args.s2v.resolve()
    names = Vpk(game / 'pak01_dir.vpk').entries
    wanted = {name: [path] for name, path in STANCES.items()}
    wanted.update(hold=per_weapon(names, 'idle_'), draw=per_weapon(names, 'draw'))
    for name, filters in wanted.items():
        if not filters:
            raise SystemExit(f'The game has no {name} clips under {WORLD}')
        export(s2v, game, filters, [], out / name)
        count = sum(1 for _ in (out / name).rglob('*.dmx'))
        if not count:
            raise SystemExit(f'Source 2 Viewer wrote no {name} clips')
        print(f'{name}: {count} clips', flush=True)


if __name__ == '__main__':
    main()
