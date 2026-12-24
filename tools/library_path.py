"""Where the app keeps its map packs, for the tools (library-path.mjs is the same for Node, src/app-folders.cjs the app's own).

Documents/cs-sim/maps, or Documents/Valorant-Source/maps on a computer that has the folder of the earlier name. CSSIM_LIBRARY names
another library folder: the app's own set-up (src/setup-steps.cjs) runs the tools with it. Windows is asked where Documents is, as the
app does: OneDrive or the player can have moved it out of the user's folder.
"""
import ctypes
import os
import uuid
from pathlib import Path


def _ask_windows():
    if os.name != 'nt':
        return ''
    found = ctypes.c_void_p()
    documents, unverified = uuid.UUID('FDD39AD0-238F-46AF-ADB4-6C85480369C7').bytes_le, 0x4000
    try:
        if ctypes.windll.shell32.SHGetKnownFolderPath(documents, ctypes.c_ulong(unverified), None, ctypes.byref(found)):
            return ''
        return ctypes.wstring_at(found.value)
    finally:
        ctypes.windll.ole32.CoTaskMemFree(found)


def documents_folder(ask=_ask_windows):
    """The player's Documents folder. `ask` is only for tests."""
    return Path(ask() or Path(os.environ.get('USERPROFILE') or Path.home()) / 'Documents')


def library_folder(documents=None):
    if documents is None and os.environ.get('CSSIM_LIBRARY'):
        return Path(os.environ['CSSIM_LIBRARY'])
    documents = Path(documents) if documents else documents_folder()
    earlier = documents / 'Valorant-Source'
    return earlier if earlier.is_dir() else documents / 'cs-sim'


def maps_folder(documents=None):
    return library_folder(documents) / 'maps'


def game_files(*parts, documents=None):
    """Where pictures, sounds and finishes taken from the game go: the app reads them from here, never from the repository."""
    root = os.environ.get('CSSIM_GAME_FILES')
    return (Path(root) if root else library_folder(documents) / 'game-files').joinpath(*parts)
