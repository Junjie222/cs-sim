import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {
  formatCalloutName,
  lookupCallout,
  roundEndPayout,
  scaleformEquipmentIconId,
  weaponBuyPrice,
  weaponKillReward,
} from '../src/scaleform-hud.mjs';

test('lookupCallout resolves real Mirage zones from callouts.json in glTF meters', async () => {
  const raw = await fs.readFile(new URL('../assets/scaleform/overviews/callouts.json', import.meta.url), 'utf8');
  const callouts = JSON.parse(raw);

  assert.equal(formatCalloutName('TopofMid'), 'Top of Mid');
  assert.equal(formatCalloutName('CTSpawn'), 'CT Spawn');
  assert.equal(lookupCallout(callouts, 'de_mirage', { x: -40.96, y: -3.02, z: -16.83 }, 'Mirage'), 'Bombsite A');
  assert.equal(lookupCallout(callouts, 'de_mirage', { x: 4.13, y: -2.82, z: -64.77 }, 'Mirage'), 'Bombsite B');
  assert.equal(lookupCallout(callouts, 'de_mirage', { x: 999, y: 0, z: 999 }, 'Mirage'), 'Mirage');
});

test('CS:GO kill rewards, round payouts, and weapon prices match competitive rules', () => {
  assert.equal(weaponKillReward({ name: 'AK-47', category: 'Rifle' }), 300);
  assert.equal(weaponKillReward({ name: 'AWP', category: 'Sniper' }), 100);
  assert.equal(weaponKillReward({ name: 'MP9', category: 'SMG' }), 600);
  assert.equal(weaponKillReward({ name: 'P90', category: 'SMG' }), 300);
  assert.equal(weaponKillReward({ name: 'MAG-7', category: 'Shotgun' }), 900);
  assert.equal(weaponKillReward({ name: 'Karambit', category: 'Melee', melee: true }), 1500);
  assert.equal(weaponBuyPrice({ name: 'AK-47' }), 2700);
  assert.equal(roundEndPayout(true, 3), 3250);
  assert.equal(roundEndPayout(false, 0), 1400);
  assert.equal(roundEndPayout(false, 2), 2400);
  assert.equal(roundEndPayout(false, 8), 3400);
});

test('scaleformEquipmentIconId resolves CS:GO pistols, rifles, and knives to local SVGs', () => {
  assert.equal(scaleformEquipmentIconId('USP-S', 'usp_silencer'), 'usp_silencer');
  assert.equal(scaleformEquipmentIconId('Glock-18', 'glock'), 'glock');
  assert.equal(scaleformEquipmentIconId('P250', 'p250'), 'p250');
  assert.equal(scaleformEquipmentIconId('Karambit', 'knife_karambit'), 'knife_karambit');
  assert.equal(scaleformEquipmentIconId('Talon Knife', 'knife'), 'knife_widowmaker');
});
