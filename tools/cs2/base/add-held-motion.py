"""Gives the held Karambit its movement in the hand of other players: source-armory/slot-12.glb is rewritten.

  python tools/cs2/base/add-held-motion.py --stage <stage> --clips <export> --addon <folder>

A NativeKnifeMotion node above the model plays how the game's viewmodel clips move the weapon bone away from where the idle
clip starts. Run it after pack-held-models.mjs and before assemble-povs.py.
"""
import argparse
import json
import os
import struct
from pathlib import Path

import numpy as np

from rig_glb import INCH, inv, mul, read_dmx, slot_rows, use_addon

AXES = np.array([-.5, -.5, -.5, .5])  # the clip's axes to those of the model
NODE = 'NativeKnifeMotion'


def weapon_tracks(clips, name):
    result = {}
    for channel in read_dmx(clips, name):
        if channel.name in ('wpn_p', 'wpn_o'):
            layer = channel['log']['layers'][0]
            rows = [(float(t), np.array(v, dtype=float)) for t, v in zip(layer['times'], layer['values']) if float(t) >= 0]
            assert len(rows) >= 2 and all(np.isfinite(value).all() for _, value in rows)
            result[channel.name] = rows
    assert len(result) == 2, name
    return result


def add_motion(path, names, clips):
    raw = path.read_bytes()
    size = struct.unpack_from('<I', raw, 12)[0]
    doc, data = json.loads(raw[20:20+size]), bytearray(raw[28+size:])
    if any(row.get('name') == NODE for row in doc['nodes']):
        raise SystemExit(f'{path} has the movement already. Run pack-held-models.mjs again first.')
    scene = doc['scenes'][doc.get('scene', 0)]
    node = len(doc['nodes'])
    doc['nodes'].append(dict(name=NODE, children=scene['nodes']))
    scene['nodes'] = [node]

    def accessor(values, kind, limits=False):
        values = np.asarray(values, dtype='<f4')
        doc['bufferViews'].append(dict(buffer=0, byteOffset=len(data), byteLength=values.nbytes))
        data.extend(values.tobytes())
        item = dict(bufferView=len(doc['bufferViews'])-1, componentType=5126, count=len(values), type=kind)
        if limits:
            item.update(min=[float(values[0])], max=[float(values[-1])])
        doc['accessors'].append(item)
        return len(doc['accessors'])-1

    idle = weapon_tracks(clips, names['idle'])
    start_position, start_turn = idle['wpn_p'][0][1], idle['wpn_o'][0][1]
    for alias, name in names.items():
        tracks = weapon_tracks(clips, name)
        animation = dict(name=alias, samplers=[], channels=[])
        for key, target, kind in [('wpn_p', 'translation', 'VEC3'), ('wpn_o', 'rotation', 'VEC4')]:
            values = []
            for _, value in tracks[key]:
                if target == 'translation':
                    value = (value - start_position)[[1, 2, 0]] * INCH
                else:
                    value = mul(mul(AXES, mul(value, inv(start_turn))), inv(AXES))
                    value = value / np.linalg.norm(value)
                    if values and np.dot(values[-1], value) < 0:
                        value = -value
                values.append(value)
            times = [time - tracks[key][0][0] for time, _ in tracks[key]]
            assert all(a < b for a, b in zip(times, times[1:]))
            animation['channels'].append(dict(sampler=len(animation['samplers']), target=dict(node=node, path=target)))
            animation['samplers'].append(dict(input=accessor(times, 'SCALAR', True), output=accessor(values, kind), interpolation='LINEAR'))
        doc.setdefault('animations', []).append(animation)

    doc['buffers'][0]['byteLength'] = len(data)
    metadata = json.dumps(doc, separators=(',', ':')).encode()
    metadata += b' ' * (-len(metadata) % 4)
    staged = path.with_suffix('.staged')
    with staged.open('wb') as f:
        f.write(struct.pack('<4sIII4s', b'glTF', 2, 28+len(metadata)+len(data), len(metadata), b'JSON'))
        f.write(metadata)
        f.write(struct.pack('<I4s', len(data), b'BIN\0'))
        f.write(data)
    os.replace(staged, path)


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--stage', type=Path, required=True, help='work folder with source-armory/ from pack-held-models.mjs')
    parser.add_argument('--clips', type=Path, required=True, help='folder with the exported viewmodel clips (DMX)')
    parser.add_argument('--addon', type=Path, required=True, help='folder that holds SourceIO/')
    args = parser.parse_args()
    use_addon(args.addon)
    for row in slot_rows():
        if row.get('heldMotion'):
            add_motion(args.stage / 'source-armory' / f'slot-{row["slot"]}.glb', row['clips'], args.clips)
            print(row['slot'], row['name'], list(row['clips']))


if __name__ == '__main__':
    main()
