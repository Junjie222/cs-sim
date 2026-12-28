"""Read exported lighting from paths containing non-ASCII Windows usernames."""
import os
from pathlib import Path

import cv2


def read_hdr(path):
    # OpenCV's EXR imdecode writes a temporary file under TEMP and can fail
    # reopening it on Windows. Let Python handle the directory and pass only
    # the exported filename to OpenCV. These setup scripts run in separate processes.
    path = Path(path)
    previous = Path.cwd()
    try:
        os.chdir(path.parent)
        return cv2.imread(path.name, cv2.IMREAD_UNCHANGED)
    finally:
        os.chdir(previous)
