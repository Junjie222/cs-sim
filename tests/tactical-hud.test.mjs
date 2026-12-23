import test from 'node:test';
import assert from 'node:assert/strict';
import { tacticalLabel, tacticalSides, tacticalSlots } from '../src/tactical-hud.mjs';

test('CT stays left with the correct score and roster on either side', () => {
  const allies = [true], enemies = [false, true];
  const ct = tacticalSides('ct', 2, 4, allies, enemies);
  assert.deepEqual(ct, [{ score: 2, players: allies }, { score: 4, players: enemies }]);
  assert.deepEqual(tacticalSides('t', 2, 4, allies, enemies), ct.reverse());
});

test('equipped melee and grenade slots follow the loadout without duplicating the pistol', () => {
  const state = { primaryWeapon: 0, sidearmWeapon: 1, meleeWeapon: 35, grenadeWeapon: null };
  assert.deepEqual(tacticalSlots(state), [0, 1, 35, null]);
  assert.deepEqual(tacticalSlots({ ...state, grenadeWeapon: 21 }), [0, 1, 35, 21]);
  assert.deepEqual(tacticalSlots({ ...state, pistolRound: true }), [null, 1, 35, null]);
  assert.deepEqual(tacticalSlots({ ...state, primaryWeapon: 1 }), [null, 1, 35, null]);
});

test('finish labels preserve case and avoid duplicate weapon names', () => {
  assert.equal(tacticalLabel('AK-47'), 'AK-47');
  assert.equal(tacticalLabel('AK-47', 'Slate'), 'AK-47 | Slate');
  assert.equal(tacticalLabel('AK-47', 'AK-47 | Slate'), 'AK-47 | Slate');
  assert.equal(tacticalLabel('AK-47', 'ak-47'), 'AK-47');
});
