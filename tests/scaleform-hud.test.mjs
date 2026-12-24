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
import { gameFile } from './game-files.mjs';

test('callout names are written in words, and a map without zones uses its own name', () => {
  assert.equal(formatCalloutName('TopofMid'), 'Top of Mid');
  assert.equal(formatCalloutName('CTSpawn'), 'CT Spawn');
  assert.equal(lookupCallout({}, 'de_mirage', { x: 0, y: 0, z: 0 }, 'Mirage'), 'Mirage');
  // One box of 10 metres around the origin, in Source units: [nx, ny, nz, distance] planes.
  const reach = 5 / 0.0254, box = [[1, 0, 0, reach], [-1, 0, 0, reach], [0, 1, 0, reach], [0, -1, 0, reach], [0, 0, 1, reach], [0, 0, -1, reach]];
  const callouts = { de_test: [{ name: 'BombsiteA', planes: box }] };
  assert.equal(lookupCallout(callouts, 'de_test', { x: 4, y: 0, z: -4 }, 'Test'), formatCalloutName('BombsiteA'));
  assert.equal(lookupCallout(callouts, 'de_test', { x: 6, y: 0, z: 0 }, 'Test'), 'Test');
});

const CALLOUTS = gameFile('assets/scaleform/overviews/callouts.json');
test('lookupCallout resolves real Mirage zones from callouts.json in glTF meters', { skip: !CALLOUTS }, async () => {
  const callouts = JSON.parse(await fs.readFile(CALLOUTS, 'utf8'));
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
