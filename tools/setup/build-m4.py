"""Adds the M4A4 and the M4A1-S to the weapons of tools/cs2/base (slots 51 and 52, which its slots.json does not have).

  python tools/setup/build-m4.py --cs2 <Counter-Strike 2> --s2v <Source2Viewer-CLI.exe> --addon <folder> --stage <stage> --clips <viewmodel export> --work <folder>

This is build-weapon.py for these two while the maps are made: the hands come from the AK-47 of the stage, and the clips are there already.
"""
import runpy
import sys
from pathlib import Path

if __name__ == '__main__':
    sys.argv[1:1] = ['--slots', '51,52']
    runpy.run_path(str(Path(__file__).with_name('build-weapon.py')), run_name='__main__')
