"""Builds the first-person models of the slots in slots.json: source-armory/slot-<n>-pov.glb.

  python tools/cs2/base/assemble-povs.py --stage <stage> --arms <weapon_arms.glb> --clips <export> --addon <folder> [--slots 0,1,43]

The weapon from pack-held-models.mjs is hung in the hand of the game's first-person arms (weapons/models/shared/arms/
weapon_arms.vmdl) and gets the game's own viewmodel clips. <export> is the viewmodel/ folder of export-base.py: every clip is
searched there by its name.
"""
import argparse
from pathlib import Path

import numpy as np

from rig_glb import HALF_TURN, Rig, insert_clips, inv, rotated, slot_rows, use_addon

EYE_OFFSET = [0, -.10, -.09]


def hang_weapon(rig, gun, socket):
    """Puts the weapon under the socket of the arms, its muzzle under its own root bone.

    Returns {bone in the clips: node of the rig} for the bones of the weapon.
    """
    shift = rig.merge(gun, 'Weapon_')
    nodes, own = rig.doc['nodes'], gun.doc['nodes']
    held, root = gun.node('HeldModel'), gun.node('weapon')
    parents = {child: parent for parent, row in enumerate(own) for child in row.get('children', [])}
    nodes[shift+held].pop('rotation', None)
    nodes[shift+held].pop('translation', None)
    nodes[socket].setdefault('children', []).append(shift+held)
    muzzle = next((i for i, row in enumerate(own) if row.get('name') == 'Muzzle'), None)
    if muzzle is not None:
        nodes[shift+held]['children'].remove(shift+muzzle)
        nodes[shift+root].setdefault('children', []).append(shift+muzzle)
        nodes[shift+muzzle]['translation'] = rotated(
            inv(np.array(own[root]['rotation'])), np.array(own[muzzle]['translation']) - own[root]['translation']).tolist()
    bones = {}
    for index, row in enumerate(own):
        current = index
        while current != root and current in parents:
            current = parents[current]
        if current == root:
            bones[row['name']] = nodes[shift+index]['name']
    return bones


def build(row, stage, arms, clips):
    rig = Rig(arms)
    source = 'first-person-source' if 'handBody' in row else 'source-armory'
    bones = hang_weapon(rig, Rig(stage / source / f'slot-{row["slot"]}.glb'), rig.node('wpn'))
    if 'handTilt' in row:
        held = rig.doc['nodes'][rig.node('Weapon_HeldModel')]
        held['rotation'] = [np.sin(row['handTilt'] / 2), 0, 0, np.cos(row['handTilt'] / 2)]
        held['translation'] = row['handShift']
    insert_clips(rig, clips, row['clips'], bones, row.get('still', ()), row.get('hammerRest'))
    rig.wrap(name='CS2_FirstPerson', rotation=HALF_TURN, translation=EYE_OFFSET)
    rig.finish(stage / 'source-armory' / f'slot-{row["slot"]}-pov.glb')
    return [clip['name'] for clip in rig.doc['animations']]


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--stage', type=Path, required=True, help='work folder with source-armory/ from pack-held-models.mjs')
    parser.add_argument('--arms', type=Path, required=True, help='exported weapon_arms.glb')
    parser.add_argument('--clips', type=Path, required=True, help='folder with the exported viewmodel clips (DMX)')
    parser.add_argument('--addon', type=Path, required=True, help='folder that holds SourceIO/')
    parser.add_argument('--slots', help='only these slots, for example 0,1,43')
    args = parser.parse_args()
    use_addon(args.addon)
    for row in slot_rows(args.slots):
        print(row['slot'], row['name'], build(row, args.stage, args.arms, args.clips))


if __name__ == '__main__':
    main()
