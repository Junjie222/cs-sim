"""Where the app keeps its map packs, for the tools (library-path.mjs is the same for Node, src/app-folders.cjs the app's own).

Documents/cs-sim/maps, or Documents/Valorant-Source/maps on a computer that has the folder of the earlier name.
"""
import os
from pathlib import Path


def library_folder(documents=None):
    documents = Path(documents) if documents else Path(os.environ.get('USERPROFILE') or Path.home()) / 'Documents'
    earlier = documents / 'Valorant-Source'
    return earlier if earlier.is_dir() else documents / 'cs-sim'


def maps_folder(documents=None):
    return library_folder(documents) / 'maps'


def game_files(*parts, documents=None):
    """Where pictures, sounds and finishes taken from the game go: the app reads them from here, never from the repository."""
    root = os.environ.get('CSSIM_GAME_FILES')
    return (Path(root) if root else library_folder(documents) / 'game-files').joinpath(*parts)
