"""Pins a map's player clips to its installed scene: <pack>/source-clips/player.json, as extract-player-clips.py writes it.

usage: python install-clips.py <prepared folder>/player-clips.json <pack folder>
"""
import json
import os
import sys
from pathlib import Path

if len(sys.argv) != 3:
    sys.exit(__doc__)
walls, pack = json.loads(Path(sys.argv[1]).read_text(encoding='utf-8')), Path(sys.argv[2])
manifest = json.loads((pack / 'map-manifest.json').read_text(encoding='utf-8-sig'))
target = pack / 'source-clips' / 'player.json'
if not walls:
    target.unlink(missing_ok=True)
    sys.exit(print('no player clips'))
target.parent.mkdir(exist_ok=True)
staging = target.with_suffix('.staging')
staging.write_text(json.dumps({'version': 1, 'scene': manifest['scene']['sha256'], 'codename': manifest['codename'], 'walls': walls},
                              separators=(',', ':')), encoding='utf-8')
os.replace(staging, target)
print(f"{manifest['codename']}: {len(walls)} clip boxes")
