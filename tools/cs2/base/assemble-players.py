"""Builds the two player models: source-teams/ct.before-animations.glb and t.before-animations.glb.

  python tools/cs2/base/assemble-players.py --stage <stage> --models <export> --clips <export> --addon <folder>

The game's SAS and Phoenix models hold the AK-47 of slot 0 on their weapon bone and get the rifle stance's idle, run and crouch
clips. tools/cs2/build-team-animations.py adds all the other clips to these files.

<export> of the models is the players/ folder of export-base.py, that of the clips its world/ folder.
"""
import argparse
from pathlib import Path

from rig_glb import HALF_TURN, Rig, insert_clips, use_addon

PLAYERS = {'ct': ('ctm_sas', 'CS2_CT'), 't': ('tm_leet_variantc', 'CS2_T')}
CLIPS = {'idle': 'idle_rifle', 'run': 'run_n_rifle', 'crouch': 'idle_crouch_rifle'}
# Where the rifle sits on the weapon bone.
GRIP_ROTATION = [0.48775234818458557, 0.5060229897499084, 0.49376964569091797, 0.5120840668678284]
GRIP_OFFSET = [-0.06939908084209741, -0.03182125734019319, -0.04971094492813575]


def build(team, stage, models, clips):
    model, name = PLAYERS[team]
    found = sorted(models.rglob(f'{model}.glb'))
    if len(found) != 1:
        raise SystemExit(f'{models}: expected one {model}.glb, found {len(found)}')
    rig = Rig(found[0])
    nodes = rig.doc['nodes']
    # The export also holds the model's own first-person arms and lower levels of detail.
    rig.roots[:] = [i for i in rig.roots if nodes[i]['name'] == model or 'thirdperson' in nodes[i]['name']]
    gun, socket = Rig(stage / 'source-armory/slot-0.glb'), rig.node('wpn')
    held = rig.merge(gun, 'Weapon_') + gun.node('HeldModel')
    nodes[held].update(rotation=GRIP_ROTATION, translation=GRIP_OFFSET)
    nodes[socket].setdefault('children', []).append(held)
    insert_clips(rig, clips, CLIPS)
    nodes[socket]['name'] = 'ThirdPersonWeaponSocket'
    rig.wrap(name=name, rotation=HALF_TURN)
    target = stage / f'source-teams/{team}.before-animations.glb'
    target.parent.mkdir(parents=True, exist_ok=True)
    rig.finish(target)
    return target


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--stage', type=Path, required=True, help='work folder with source-armory/slot-0.glb from pack-held-models.mjs')
    parser.add_argument('--models', type=Path, required=True, help='folder with the exported player models')
    parser.add_argument('--clips', type=Path, required=True, help='folder with the exported world clips (DMX)')
    parser.add_argument('--addon', type=Path, required=True, help='folder that holds SourceIO/')
    args = parser.parse_args()
    use_addon(args.addon)
    for team in PLAYERS:
        print(build(team, args.stage, args.models, args.clips))


if __name__ == '__main__':
    main()
