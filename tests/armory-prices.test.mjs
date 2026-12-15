import assert from 'node:assert/strict';
import { test } from 'node:test';
import prepared from '../src/prepared-catalog.cjs';
import { ARMORY_PRICES, getArmoryPrice, getArmoryPriceLabel } from '../src/armory-prices.mjs';

// The 62 slots every installed Counter-Strike pack ships: the four fixed slots plus the
// prepared catalog rosters. This is the same union the map loader accepts.
const installedSlots = [...new Set([
  0, 1, 12, 32, 43, 44, 45,
  ...prepared.cs2Roster.map(({ slot }) => slot),
  ...prepared.extraPistols.map(({ slot }) => slot),
  ...prepared.mirageEquipment.map(({ slot }) => slot),
])].sort((a, b) => a - b);

const meleeSlots = new Set([
  12, 33, 34, 35, 36,
  ...prepared.cs2Roster.filter(({ category }) => category === 'Melee').map(({ slot }) => slot),
]);

test('prices exactly the installed armory slots and nothing else', () => {
  assert.equal(installedSlots.length, 62);
  const priced = Object.keys(ARMORY_PRICES).map(Number).sort((a, b) => a - b);
  assert.deepEqual(priced, installedSlots);
  assert.ok(Object.isFrozen(ARMORY_PRICES));
});

test('uses the real CS2 buy-menu prices for the installed roster', () => {
  const expected = new Map([
    [0, 2700], [1, 200], [12, 0], [32, 300], [33, 0], [34, 0], [35, 0], [36, 0],
    [37, 300], [38, 200], [39, 300], [40, 400], [41, 500], [42, 50],
    [43, 4750], [44, 700], [45, 200], [46, 500], [47, 500], [48, 500],
    [49, 200], [50, 600], [51, 2900], [52, 2900], [53, 1800], [54, 1950],
    [55, 3000], [56, 3300], [57, 1700], [58, 5000], [59, 5000], [60, 1250],
    [61, 1050], [62, 1400], [63, 1400], [64, 1200], [65, 2350], [66, 1300],
    [67, 1050], [68, 2000], [69, 1100], [70, 1300], [71, 300], [72, 5200],
    [73, 1700], [74, 0], [75, 0], [76, 0], [77, 0], [78, 0], [79, 0],
    [80, 0], [81, 0], [82, 0], [83, 0], [84, 0], [85, 0], [86, 0],
    [87, 0], [88, 0], [89, 0], [90, 0],
  ]);
  for (const [slot, price] of expected) assert.equal(getArmoryPrice(slot), price, `slot ${slot}`);
  assert.equal(expected.size, installedSlots.length);
  for (const slot of installedSlots) {
    const price = getArmoryPrice(slot);
    assert.ok(Number.isInteger(price) && price >= 0, `slot ${slot} has a real price`);
    assert.equal(price === 0, meleeSlots.has(slot), `only knives are free (slot ${slot})`);
  }
});

test('formats labels and returns null for unknown slots', () => {
  assert.equal(getArmoryPriceLabel(0), '$2700');
  assert.equal(getArmoryPriceLabel(43), '$4750');
  assert.equal(getArmoryPriceLabel(74), '$0');
  assert.equal(getArmoryPrice('51'), 2900);
  assert.equal(getArmoryPrice(' 51 '), 2900);
  assert.equal(getArmoryPriceLabel('51'), '$2900');
  for (const slot of [-1, 2, 13, 31, 91, 100, 1.5, NaN, Infinity, '', 'weapon', '51x', null, undefined, {}, [], true]) {
    assert.equal(getArmoryPrice(slot), null, `unpriced slot ${String(slot)}`);
    assert.equal(getArmoryPriceLabel(slot), null, `unpriced label ${String(slot)}`);
  }
});
