"""The installed Counter-Strike 2 the tools read (cs2-game.mjs is the same for Node). Nothing is ever written into it.

The folder comes from --cs2 or the environment variable CS2_DIR: the one that holds game/csgo.
"""
import os
import re
from pathlib import Path

HELP = 'folder of the installed Counter-Strike 2, the one that holds game/csgo (default: environment variable CS2_DIR)'


def game_folder(folder=None):
    """game/csgo of the installation."""
    folder = folder or os.environ.get('CS2_DIR')
    if not folder:
        raise SystemExit('Where is Counter-Strike 2? Pass --cs2 <folder> or set CS2_DIR, the folder that holds game/csgo.')
    for candidate in (Path(folder) / 'game' / 'csgo', Path(folder)):
        if (candidate / 'pak01_dir.vpk').is_file():
            return candidate.resolve()
    raise SystemExit(f'{folder} holds no game/csgo/pak01_dir.vpk. Pass the folder of the installed Counter-Strike 2.')


def game_vpk(folder=None):
    return game_folder(folder) / 'pak01_dir.vpk'


def archive_name(number):
    return f'pak01_{int(number):03d}.vpk'


def missing_message(names):
    names = sorted(names)
    return f'{", ".join(names)} {"is" if len(names) == 1 else "are"} missing. Verify the game files in Steam.'


def missing_archives(game, numbers):
    """The archives of these numbers that are not there. What the directory file holds itself has the number 0x7fff."""
    return sorted(name for name in {archive_name(number) for number in numbers if number != 0x7fff} if not (Path(game) / name).is_file())


def need_archives(game, numbers):
    missing = missing_archives(game, numbers)
    if missing:
        raise SystemExit(missing_message(missing))


def archives_named(game, text):
    """The archives a log of Source 2 Viewer names that are not in the installation. It stops at the first one it cannot open,
    which can be the game's own (csgo) or the engine's (core)."""
    named = set(re.findall(r'(?:\b(core|csgo)[\\/]+)?(pak01_\d{3}\.vpk)', text))
    return sorted({name for folder, name in named if not (Path(game).parent / (folder or 'csgo') / name).is_file()})
