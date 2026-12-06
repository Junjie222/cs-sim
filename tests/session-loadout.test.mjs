import assert from 'node:assert/strict';
import test from 'node:test';
import { createPracticeRange, equipWeapon, FIREFLY_SLOT, P250_SLOT, placePracticeBot, WEAPONS } from '../src/match.mjs';
import { applyWeaponLoadout, readSessionLoadouts, readPracticeSpawns, sessionKey, snapshotPracticeSpawns, snapshotWeaponLoadout } from '../src/session-loadout.mjs';

test('a team and mode can restore all weapon slots plus the held weapon', () => {
  const grenade = WEAPONS.findIndex(weapon => weapon.category === 'Grenade');
  const map = { id: 'local-mirage', team: 'ct', weapons: new Map([0, 1, P250_SLOT, FIREFLY_SLOT, grenade].map(slot => [slot, {}])) };
  const equipped = createPracticeRange(map);
  for (const slot of [0, P250_SLOT, FIREFLY_SLOT, grenade, P250_SLOT]) assert.ok(equipWeapon(equipped, slot));
  const key = sessionKey(map, 'practice');
  assert.notEqual(key, sessionKey(map, 'match'));
  assert.notEqual(key, sessionKey({ ...map, team: 't' }, 'practice'));
  const saved = readSessionLoadouts(JSON.parse(JSON.stringify({ [key]: snapshotWeaponLoadout(equipped) })));
  const restored = createPracticeRange(map);
  applyWeaponLoadout(restored, saved[key], slot => map.weapons.has(slot));
  assert.deepEqual(snapshotWeaponLoadout(restored), snapshotWeaponLoadout(equipped));
  const fallback = createPracticeRange(map);
  applyWeaponLoadout(fallback, saved[key], slot => slot !== P250_SLOT && map.weapons.has(slot));
  assert.equal(fallback.sidearmWeapon, 1);
  assert.equal(fallback.weapon, 0);
});

test('practice layout keeps original placements and an explicit clear', () => {
  const map = { id: 'local-mirage', team: 't' };
  const range = createPracticeRange(map);
  assert.ok(placePracticeBot(range, { x: 4, y: 2, z: -7, yaw: 0.5 }));
  Object.assign(range.bots[0], { yaw: 3, alive: false, health: 0 });
  const key = sessionKey(map, 'practice');
  const other = sessionKey({ ...map, team: 'ct' }, 'practice');
  const settings = readPracticeSpawns({ [key]: snapshotPracticeSpawns(range), [other]: [], bogus: [{ x: 5 }] });
  assert.deepEqual(settings[key], [{ x: 4, y: 2, z: -7, yaw: 0.5 }]);
  assert.deepEqual(settings[other], []);
  assert.equal(settings.bogus, undefined);
});
