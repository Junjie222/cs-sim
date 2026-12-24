"""The small file jobs between the steps of the app's set-up (src/setup-steps.cjs). It changes nothing outside the folders it is given.

  python tools/setup/work.py clear <work folder> <file or folder in it> [...]   removes what an earlier try left there
  python tools/setup/work.py place <finished map> <maps folder>         moves a map that was built in the work folder into the library
"""
import json
import os
import shutil
import sys
import time
from pathlib import Path

MARK = 'made-by-setup.json'  # tells the maps this put there from maps the player installed


def patiently(action):
    """Virus scanners and the search index hold new files for a moment."""
    for turn in range(8):
        try:
            return action()
        except PermissionError:
            if turn == 7:
                raise
            time.sleep(.25 * (turn + 1))


def clear(work, *names):
    work = Path(work).resolve()
    for name in names:
        name = Path(name)
        # A link is not followed: only what lies in the work folder itself is removed.
        if work not in name.resolve().parents:
            raise SystemExit(f'{name} is not inside {work}')
        if name.is_dir():
            patiently(lambda: shutil.rmtree(name))
        else:
            patiently(lambda: name.unlink(missing_ok=True))


def place(built, maps):
    built, target = Path(built), Path(maps) / Path(built).name
    if not json.loads((built / 'map-manifest.json').read_text(encoding='utf-8-sig')).get('armory'):
        raise SystemExit(f'{built} has no weapons')
    old = built.with_name(f'{built.name}.old')
    if old.exists():
        patiently(lambda: shutil.rmtree(old))
    if target.exists():
        if any(target.iterdir()) and not (target / MARK).is_file():
            raise SystemExit(f'{target} is there already and was not made by the set-up, so it was left as it is.')
        try:
            patiently(lambda: os.replace(target, old))
        except PermissionError:
            raise SystemExit(f'{target} is in use. Leave the map in cs-sim, then try again.') from None
    (built / MARK).write_text(json.dumps({'made': int(time.time())}), encoding='utf-8')
    target.parent.mkdir(parents=True, exist_ok=True)
    patiently(lambda: os.replace(built, target))
    if old.exists():
        shutil.rmtree(old, ignore_errors=True)
    print(f'{target} is ready')


if __name__ == '__main__':
    commands = {'clear': clear, 'place': place}
    if len(sys.argv) < 4 or sys.argv[1] not in commands:
        raise SystemExit(__doc__)
    commands[sys.argv[1]](*sys.argv[2:])
