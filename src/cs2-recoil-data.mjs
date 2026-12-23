// The recoil columns of the weapon table, per weapon: [seed, full auto, seconds between shots,
// for the first mode [size, size variation, angle, angle variation],
// the same for the second mode].
import { CS2_WEAPON_DATA } from './cs2-weapon-data.mjs';

const mode = (weapon, index) => [weapon.recoilMagnitude[index], weapon.recoilMagnitudeVariance[index],
  weapon.recoilAngle[index], weapon.recoilAngleVariance[index]];

export const CS2_RECOIL_DATA = Object.freeze(Object.fromEntries(Object.entries(CS2_WEAPON_DATA)
  .filter(([name]) => name !== 'Knife')
  .map(([name, weapon]) => [name, [weapon.recoilSeed, weapon.automatic, weapon.cycle[0], mode(weapon, 0), mode(weapon, 1)]])));
