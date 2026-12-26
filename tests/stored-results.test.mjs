import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import * as legs from '../src/anim-gait.mjs';
import * as blood from '../src/blood.mjs';
import * as crosshair from '../src/crosshair.mjs';
import * as fog from '../src/cs-source1.mjs';
import * as accuracy from '../src/cs2-accuracy.mjs';
import * as damage from '../src/cs2-damage.mjs';
import * as recoil from '../src/cs2-recoil.mjs';
import { CS2_WEAPON_DATA } from '../src/cs2-weapon-data.mjs';
import * as eye from '../src/eye-exposure.mjs';
import * as movement from '../src/movement.mjs';
import * as lamps from '../src/prop-lamps.mjs';
import * as shots from '../src/shot-log.mjs';
import * as utility from '../src/utility.mjs';
import * as hands from '../src/viewmodel-motion.mjs';
import { bodyResults, grenadeResults, lightResults, shootingResults } from './stored/scenes.mjs';

const stored = name => JSON.parse(readFileSync(new URL(`./stored/${name}.json`, import.meta.url), 'utf8'));

/** Compares every number in two trees and names the first place that differs by more than `limit`. */
function sameNumbers(now, before, limit, place = '') {
  if (typeof before === 'number') {
    assert.ok(Math.abs(now - before) <= limit, `${place}: ${now}, stored ${before}`);
    return;
  }
  assert.deepEqual(Object.keys(now), Object.keys(before), `${place} has the same parts`);
  for (const key of Object.keys(before)) sameNumbers(now[key], before[key], limit, place ? `${place} ${key}` : key);
}

test('shooting and damage give the stored results', () => {
  const before = stored('shooting'), now = shootingResults({ accuracy, damage, recoil, weapons: CS2_WEAPON_DATA });
  for (const part of ['kicks', 'bullets', 'knife']) sameNumbers(now[part], before[part], 0, part);
  sameNumbers(now, before, 1e-9);
});

test('grenades and the ground give the stored results', () => {
  sameNumbers(grenadeResults({ movement, utility }), stored('grenades'), 0);
});

test('hands, barrel smoke, blood and ladders give the stored results', () => {
  const before = stored('body'), now = bodyResults({ hands, shots, blood, legs });
  sameNumbers(now.hands, before.hands, 1e-12, 'hands');
  for (const part of ['smoke', 'blood', 'ladder']) sameNumbers(now[part], before[part], 0, part);
});

test('exposure, fog, lamps and crosshair codes give the stored results', () => {
  const before = stored('light'), now = lightResults({ eye, fog, lamps, crosshair });
  sameNumbers(now.eye, before.eye, 1e-6, 'eye');
  for (const part of ['fog', 'lamps', 'crosshairs']) sameNumbers(now[part], before[part], 0, part);
});
