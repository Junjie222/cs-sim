import { equipWeapon, MAX_PRACTICE_BOTS, weaponSupportsAimAssist, WEAPONS } from './match.mjs';

const roles = {
  primaryWeapon: (weapon, slot) => weapon.category !== 'Pistol' && weaponSupportsAimAssist(slot),
  sidearmWeapon: weapon => weapon.category === 'Pistol',
  meleeWeapon: weapon => weapon.melee,
  grenadeWeapon: weapon => weapon.category === 'Grenade',
};
const scopePattern = /^[a-z0-9-]{1,56}:(?:t|ct|solo):(?:practice|match)$/i;

export function sessionKey(map, mode) {
  const team = map.team === 't' || map.team === 'ct' ? map.team : 'solo';
  return `${map.id}:${team}:${mode}`;
}

export function snapshotWeaponLoadout(loadout) {
  const { primaryWeapon, sidearmWeapon, meleeWeapon, grenadeWeapon, weapon } = loadout;
  return { primaryWeapon, sidearmWeapon, meleeWeapon, grenadeWeapon: grenadeWeapon ?? null, weapon };
}

export function applyWeaponLoadout(loadout, saved, available) {
  for (const [role, accepts] of Object.entries(roles)) {
    const slot = saved[role];
    if (Number.isInteger(slot) && WEAPONS[slot] && accepts(WEAPONS[slot], slot) && available(slot)) equipWeapon(loadout, slot);
  }
  const held = saved.weapon;
  const assigned = Object.keys(roles).some(role => loadout[role] === held);
  equipWeapon(loadout, assigned && available(held) ? held : loadout.primaryWeapon);
}

function profileEntries(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return [];
  return Object.entries(raw).filter(([key]) => scopePattern.test(key)).slice(0, 128);
}

export function readSessionLoadouts(raw) {
  return Object.fromEntries(profileEntries(raw).filter(([, value]) => value && typeof value === 'object').map(([key, value]) => {
    const fields = ['primaryWeapon', 'sidearmWeapon', 'meleeWeapon', 'grenadeWeapon', 'weapon'];
    return [key, Object.fromEntries(fields.map(field => {
      const slot = value[field];
      return [field, Number.isInteger(slot) && WEAPONS[slot] ? slot : null];
    }))];
  }));
}

export function snapshotPracticeSpawns(range) {
  return range.bots.map(({ x, y, z, yaw, scanBaseYaw }) => ({ x, y, z, yaw: scanBaseYaw ?? yaw }));
}

export function readPracticeSpawns(raw) {
  return Object.fromEntries(profileEntries(raw).filter(([, points]) => Array.isArray(points)).map(([key, points]) => [key,
    points.slice(0, MAX_PRACTICE_BOTS).filter(point => point && [point.x, point.y, point.z, point.yaw]
      .every(value => Number.isFinite(value) && Math.abs(value) <= 100000))
      .map(({ x, y, z, yaw }) => ({ x, y, z, yaw })),
  ]));
}
