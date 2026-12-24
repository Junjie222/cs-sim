import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { P250_SLOT, WEAPONS, createPracticeLoadout, selectCourseTeam, stepPracticeLoadout } from '../src/match.mjs';
import { TICK_RATE } from '../src/movement.mjs';
import { findWeaponClip } from '../src/view.mjs';

const source = readFileSync(new URL('../src/app.mjs', import.meta.url), 'utf8');

function extractFunction(signature) {
  const start = source.indexOf(signature);
  assert.notEqual(start, -1, `expected ${signature} in src/app.mjs`);
  const end = source.indexOf('\n}', start);
  assert.notEqual(end, -1, `expected the end of ${signature} in src/app.mjs`);
  return source.slice(start, end + 2);
}

const reloadHelper = extractFunction('function weaponReloadSeconds(asset)');
const mapWeaponLoader = extractFunction('async function loadMapWeapon(');
const clip = (name, duration) => ({ name, duration });

function armoryLoader(assets) {
  const queue = [...assets];
  const context = vm.createContext({
    findWeaponClip,
    P250_SLOT,
    CS_WORLD_MODEL_TEXTURES: {},
    CS_HELD_MODEL_TEXTURES: {},
    loadLocalWeapon: async () => queue.shift(),
    disposeLocalWeapon: () => {},
    pairGunBodies: () => {},
  });
  vm.runInContext(`${reloadHelper}\n${mapWeaponLoader}`, context);
  return vm.runInContext('loadMapWeapon', context);
}

test('loadMapWeapon takes reloadSeconds from the first-person reload clip for gameplay timing', async () => {
  const held = { scene: 'held', animations: [clip('idle', 1), clip('reload', 3.1)] };
  const pov = { scene: 'pov', animations: [clip('idle', 1), clip('equip', 0.8), clip('reload_silent', 2.43)] };
  const loadMapWeapon = armoryLoader([held, pov]);
  const file = { weaponSlot: 52, weaponName: 'M4A1-S', rawBytes: new ArrayBuffer(8) };
  const povFile = { rawBytes: new ArrayBuffer(8) };

  const result = await loadMapWeapon({ external: true }, file, povFile, []);
  assert.ok(result);
  const [slot, asset] = result;
  assert.equal(slot, 52);
  assert.equal(asset.firstPerson, pov);
  assert.equal(asset.cameraSpace, true);
  assert.equal(asset.reloadSeconds, 2.43);

  // The match simulation must spend the clip duration reloading, not the catalog fallback.
  const loadout = createPracticeLoadout();
  stepPracticeLoadout(loadout, { fire: true });
  stepPracticeLoadout(loadout, { reload: true, reloadSeconds: asset.reloadSeconds });
  const clipTicks = Math.ceil(TICK_RATE * 2.43);
  assert.notEqual(clipTicks, Math.ceil(TICK_RATE * WEAPONS[0].reload));
  for (let tick = 1; tick < clipTicks; tick += 1) stepPracticeLoadout(loadout);
  assert.equal(loadout.reloading, true);
  stepPracticeLoadout(loadout);
  assert.equal(loadout.reloading, false);
});

test('loadMapWeapon falls back the same way as the other weapon loaders when no first-person reload clip exists', async () => {
  const heldOnly = { scene: 'held', animations: [clip('idle', 1), clip('reload', 2.75)] };
  const withHeldFallback = armoryLoader([heldOnly]);
  const file = { weaponSlot: 0, weaponName: 'Vandal', rawBytes: new ArrayBuffer(8) };
  const [, heldAsset] = await withHeldFallback({ external: false }, file, null, []);
  assert.equal(heldAsset.reloadSeconds, 2.75);

  const held = { scene: 'held', animations: [clip('idle', 1), clip('reload', 3.1)] };
  const povWithoutReload = { scene: 'pov', animations: [clip('idle', 1), clip('equip', 0.8)] };
  const withPov = armoryLoader([held, povWithoutReload]);
  const [, povAsset] = await withPov({ external: true },
    { weaponSlot: 51, weaponName: 'M4A4', rawBytes: new ArrayBuffer(8) },
    { rawBytes: new ArrayBuffer(8) }, []);
  // Same precedence as loadWeaponRecord/loadCosmeticAsset: POV animations own the reload timing;
  // without a clip, undefined tells match.mjs to use the catalog weapon.reload fallback.
  assert.equal(povAsset.reloadSeconds, undefined);

  const noReload = armoryLoader([{ scene: 'held', animations: [clip('idle', 1), clip('reload', 0)] }]);
  const [, zeroAsset] = await noReload({ external: false },
    { weaponSlot: 0, weaponName: 'Vandal', rawBytes: new ArrayBuffer(8) }, null, []);
  assert.equal(zeroAsset.reloadSeconds, undefined);
});

test('the starting weapons a map did not wait for load after the spawn, one at a time, until another map is played', async () => {
  const spawn = { x: 0, y: 0, z: 0 };
  const course = { id: 'local-mirage', checkpoints: [], teamSpawns: { t: [spawn], ct: [spawn] } };
  const steps = [];
  const warmDeferred = (map, onLoad = () => {}) => {
    const context = vm.createContext({
      map, maps: new Map([[course.id, course]]), renderer: {},
      ensureNativeMapWeapon: async (_, slot) => { steps.push(`load ${slot}`); onLoad(context, slot); return slot !== 34; },
      viewFor: () => ({ warmHotbar: async (_, slots, team) => { steps.push(`warm ${slots} ${team}`); } }),
    });
    vm.runInContext(extractFunction('async function warmDeferredWeapons('), context);
    return context.warmDeferredWeapons(course, [2, 34, 35]);
  };
  // A session plays its team's view of the course, never the course object itself.
  const played = selectCourseTeam(course, 'ct');
  assert.notEqual(played, course);
  await warmDeferred(played);
  assert.deepEqual(steps, ['load 2', 'warm 2 ct', 'load 34', 'load 35', 'warm 35 ct']);

  steps.length = 0;
  await warmDeferred(played, context => { context.map = { id: 'local-dust2' }; });
  assert.deepEqual(steps, ['load 2'], 'another map');
  steps.length = 0;
  await warmDeferred(played, context => { context.map = null; });
  assert.deepEqual(steps, ['load 2'], 'the lobby');
  steps.length = 0;
  await warmDeferred(played, context => { context.maps.set(course.id, { ...course }); });
  assert.deepEqual(steps, ['load 2'], 'the same map read again');
});

test('all weapon loaders assign reloadSeconds through the shared first-person clip helper', () => {
  const assignments = source.match(/asset\.reloadSeconds = weaponReloadSeconds\(asset\);/g) ?? [];
  assert.equal(assignments.length, 3);
  const matches = findWeaponClip([clip('reload_silent', 2.43)], 'reload');
  assert.equal(matches?.duration, 2.43);
});
