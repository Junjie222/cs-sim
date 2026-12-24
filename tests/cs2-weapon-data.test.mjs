import assert from 'node:assert/strict';
import test from 'node:test';
import { cs2Spec, cs2WeaponMode } from '../src/cs2-specs.mjs';
import { CS2_WEAPON_DATA, CS2_WEAPON_DATA_DATE } from '../src/cs2-weapon-data.mjs';
import { mirageMovement, SOURCE_UNITS_PER_METER } from '../src/movement.mjs';
import prepared from '../src/prepared-catalog.cjs';
import { AWP_SLOT, DEAGLE_SLOT, P250_SLOT, USP_SLOT, weaponFor, weaponReadySeconds, WEAPONS } from '../src/match.mjs';
import { weaponModule } from '../tools/cs2/export-weapon-data.mjs';

const CS_MAP = { id: 'local-mirage' };
// Every armory slot and the row it must read. Slots are append-only, so this list only grows.
const SLOTS = [[0, 'AK-47'], [1, 'Glock-18'], [12, 'Knife'], [P250_SLOT, 'P250'], [AWP_SLOT, 'AWP'], [DEAGLE_SLOT, 'Desert Eagle'], [USP_SLOT, 'USP-S'],
  ...[...prepared.mirageEquipment, ...prepared.extraPistols, ...prepared.cs2Roster].filter(({ category }) => category !== 'Grenade')
    .map(({ slot, name, category }) => [slot, category === 'Melee' ? 'Knife' : name])];

test('every CS2 armory slot reads its numbers from the generated table', () => {
  assert.equal(new Set(SLOTS.map(([slot]) => slot)).size, SLOTS.length);
  for (const [slot, name] of SLOTS) {
    const spec = weaponFor(CS_MAP, slot), data = CS2_WEAPON_DATA[name];
    assert.ok(data, `${name} is in the table`);
    assert.equal(spec.cs2, name, `slot ${slot}`);
    assert.equal(spec.armorRatio, data.armorRatio, name);
    if (name === 'Knife') continue;
    assert.equal(spec.damage, data.damage, `${name} damage`);
    assert.equal(spec.headDamage, Math.round(data.damage * data.headshot), `${name} head damage`);
    assert.equal(spec.magazine, data.magazine, `${name} magazine`);
    assert.equal(spec.reserve, data.reserve, `${name} reserve`);
    assert.equal(spec.interval, data.cycle[0], `${name} fire rate`);
    assert.equal(spec.automatic, data.automatic, `${name} automatic`);
    assert.equal(spec.pellets ?? 1, data.pellets, `${name} pellets`);
    assert.ok(Math.abs(spec.range * SOURCE_UNITS_PER_METER - data.range) < 1e-6, `${name} range`);
    assert.equal(weaponReadySeconds(slot, CS_MAP), data.deploy, `${name} draw`);
    // The runner moves at the table's speed; the R8's first speed is only for a cocked hammer.
    const units = Math.round(mirageMovement(slot).physics.runSpeed * SOURCE_UNITS_PER_METER);
    assert.equal(units, data.speed[name === 'R8 Revolver' ? 1 : 0], `${name} speed`);
    if (data.zoomFov.length) {
      assert.deepEqual(spec.zoomFov, data.zoomFov, `${name} zoom`);
      assert.equal(spec.zoom.length, data.zoomFov.length, `${name} zoom steps`);
      assert.equal(Math.round(mirageMovement(slot, false, null, true).physics.runSpeed * SOURCE_UNITS_PER_METER), data.speed[1], `${name} scoped speed`);
    }
  }
});

test('the named exceptions to the table are the sandbox ones and nothing else', () => {
  const awp = weaponFor(CS_MAP, AWP_SLOT);
  assert.equal(awp.oneShot, true, 'any AWP hit kills');
  assert.equal(awp.legDamage, 115);
  const others = SLOTS.filter(([slot]) => slot !== AWP_SLOT).map(([slot]) => weaponFor(CS_MAP, slot));
  assert.equal(others.some(spec => spec.oneShot), false);
  // Shell-by-shell shotguns keep a whole reload, which the installed clip then times.
  assert.deepEqual(SLOTS.filter(([slot, name]) => name !== 'Knife' && Math.abs(weaponFor(CS_MAP, slot).reload - CS2_WEAPON_DATA[name].reload) > 1e-6)
    .map(([, name]) => name), ['Nova', 'XM1014', 'Sawed-Off']);
});

test('well-known CS2 values, pinned by hand', () => {
  const pick = (name, ...keys) => keys.map(key => CS2_WEAPON_DATA[name][key]);
  assert.deepEqual(pick('AK-47', 'damage', 'headshot', 'armorRatio', 'magazine'), [36, 4, 1.55, 30]);
  assert.deepEqual(pick('AWP', 'damage', 'magazine', 'zoomFov', 'speed'), [115, 5, [40, 10], [200, 100]]);
  assert.deepEqual(pick('AUG', 'zoomFov', 'unzoomOnShot'), [[45], false]);
  assert.deepEqual(pick('SSG 08', 'zoomFov', 'unzoomOnShot'), [[40, 15], true]);
  assert.equal(CS2_WEAPON_DATA['G3SG1'].unzoomOnShot, false);
  assert.equal(CS2_WEAPON_DATA['M4A1-S'].headshot, 3.475);
  assert.ok(CS2_WEAPON_DATA['Glock-18'].burst && CS2_WEAPON_DATA.FAMAS.burst);
  assert.deepEqual(Object.keys(CS2_WEAPON_DATA).filter(name => CS2_WEAPON_DATA[name].silencer), ['USP-S', 'M4A1-S', 'MP5-SD']);
});

test('Valorant slots keep their own numbers', () => {
  const haven = { id: 'local-haven' };
  assert.deepEqual(['name', 'damage', 'interval', 'range'].map(field => weaponFor(haven, 0)[field]), ['Vandal', 28, 0.125, 80]);
  assert.equal(weaponFor(haven, 0).cs2, undefined);
  assert.equal(weaponReadySeconds(0, haven), 1);
  assert.deepEqual([0, 1, 12].map(slot => weaponFor(haven, slot).name), ['Vandal', 'Sheriff', 'RGX 11z Pro Firefly']);
  assert.equal(WEAPONS.slice(0, P250_SLOT).some((_, slot) => weaponFor(haven, slot).cs2), false);
  // Everywhere else, also without any map, these slots are Counter-Strike 2 weapons.
  for (const map of [undefined, null, {}, { id: 'gone' }, { id: 'local-mirage' }]) {
    assert.deepEqual([0, 1, 12].map(slot => weaponFor(map, slot).name), ['AK-47', 'Glock-18', 'Karambit']);
  }
});

test('the second column is the scoped, bursting, silenced or fanned one', () => {
  assert.equal(cs2WeaponMode(cs2Spec('AUG'), { scoped: true }), 1);
  assert.equal(cs2WeaponMode(cs2Spec('AUG')), 0);
  assert.equal(cs2WeaponMode(cs2Spec('USP-S')), 1, 'the USP-S starts with its silencer on');
  assert.equal(cs2WeaponMode(cs2Spec('USP-S'), { altFire: true }), 0);
  assert.equal(cs2WeaponMode(cs2Spec('Glock-18'), { altFire: true }), 1);
  assert.equal(cs2WeaponMode(cs2Spec('R8 Revolver'), { secondary: true }), 1);
  assert.equal(cs2WeaponMode(cs2Spec('MP5-SD')), 0, 'a built-in silencer has one mode');
  assert.equal(cs2WeaponMode(undefined, { scoped: true }), 0);
  // The silenced column really is the steadier one.
  assert.ok(CS2_WEAPON_DATA['USP-S'].fire[1] < CS2_WEAPON_DATA['USP-S'].fire[0]);
});

test('the generator reads a weapon script and names what is missing', () => {
  assert.match(CS2_WEAPON_DATA_DATE, /^\d{4}-\d\d-\d\d$/);
  assert.throws(() => weaponModule('<!-- kv3 -->\n{\n}\n', '2026-01-01'));
});
