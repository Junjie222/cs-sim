"""Gives a map with fewer than five spawns a team (Wingman and Guardian maps) more places to stand beside the ones it has.

usage: python fill-spawns.py <zones.json>      (from tools/cs2/extract-map-zones.py)

The app starts five players a side and passes over a spawn without room for one, so the extra places are only offered.
"""
import json
import math
import sys
from pathlib import Path

NEEDED, OFFERED, STEP = 5, 12, 1.2


def fill(spawns):
    """The spawns with places around them added, nearest rings first, at least STEP metres (less a little) apart."""
    if not spawns or len(spawns) >= NEEDED:
        return spawns
    out = list(spawns)
    for ring in (1, 2):
        for spawn in spawns:
            for turn in range(8):
                angle = turn * math.pi / 4
                x, z = spawn['x'] + math.cos(angle) * STEP * ring, spawn['z'] + math.sin(angle) * STEP * ring
                if len(out) < OFFERED and all(math.hypot(x - other['x'], z - other['z']) > STEP * 0.7 for other in out):
                    out.append({**spawn, 'x': round(x, 4), 'z': round(z, 4)})
    return out


if __name__ == '__main__':
    path = Path(sys.argv[1])
    zones = json.loads(path.read_text(encoding='utf-8'))
    before = {side: len(rows) for side, rows in zones.get('teams', {}).items()}
    zones['teams'] = {side: fill(rows) for side, rows in zones.get('teams', {}).items()}
    after = {side: len(rows) for side, rows in zones['teams'].items()}
    if after != before:
        path.write_text(json.dumps(zones, separators=(',', ':')), encoding='utf-8')
        print(f'spawns {before} -> {after}')
