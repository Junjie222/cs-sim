import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { BufferAttribute, BufferGeometry, Group, Mesh } from 'three';
import { createNativeAssets, IDLE_CHECK_MS, IDLE_RELEASE_MS, LOW_FREE_MEMORY, LOW_MEMORY_ASSET_BUDGET, modelBytes, NATIVE_ASSET_BUDGET } from '../src/native-assets.mjs';
import { takeEventRows } from '../src/take-event-sources.mjs';
import { FLASH, HE, SMOKE, takeTimeline } from '../src/utility.mjs';

const source = readFileSync(new URL('../src/app.mjs', import.meta.url), 'utf8');
function extractFunction(signature) {
  const start = source.indexOf(signature);
  assert.notEqual(start, -1, `expected ${signature} in src/app.mjs`);
  return source.slice(start, source.indexOf('\n}', start) + 2);
}

// A model whose vertices weigh `megabytes` in memory and as much again on the GPU.
function model(megabytes = 1) {
  const geometry = new BufferGeometry().setAttribute('position', new BufferAttribute(new Uint8Array(megabytes * 1024 ** 2), 4));
  return { scene: new Group().add(new Mesh(geometry)), animations: [] };
}
const fileFor = name => name.startsWith('glove-') ? { gloveLayer: name.slice(6), rawBytes: new ArrayBuffer(1) }
  : { teamModel: name, rawBytes: new ArrayBuffer(1) };
const budgets = { held: {}, world: {} };

test('agents, hands and glove layers are read once and answer only for what is still missing', async () => {
  const disposed = [];
  const assets = createNativeAssets({ load: async () => model(), dispose: asset => disposed.push(asset), lighting: () => () => {} });
  const wanted = ['t', 'ct', 'ct-hands', 'glove-slick'];
  assert.deepEqual(assets.missingModels(wanted), wanted);
  const files = ['t', 'ct', 'ct-hands'].map(fileFor);
  await Promise.all(files.map(file => assets.loadModelFile(file, budgets)));
  assert.ok(files.every(file => file.rawBytes === undefined), 'the file bytes are not kept');
  // One glove layer or agent being there says nothing about the others.
  assert.deepEqual(assets.missingModels(wanted), ['glove-slick']);
  assert.deepEqual([[...assets.teamModels.keys()], [...assets.gloveLayers.keys()], Boolean(assets.ctHands)], [['t', 'ct'], [], true]);
  await assets.loadModelFile(fileFor('glove-slick'), budgets);
  assert.deepEqual(assets.missingModels(wanted), []);
  assert.ok(assets.gloveLayers.get('slick').scene);
  // Released models leave every map's live list, and are missing again.
  assets.holdMap('local-mirage', { models: ['ct', 'ct-hands'] });
  assets.releaseIdle();
  assert.deepEqual([[...assets.teamModels.keys()], [...assets.gloveLayers.keys()], Boolean(assets.ctHands)], [['ct'], [], true]);
  assert.deepEqual(assets.missingModels(wanted), ['t', 'glove-slick']);
  assert.equal(disposed.length, 2);
});

test('a model that fails to load is missing again instead of breaking the map', async () => {
  const assets = createNativeAssets({ load: async () => { throw new Error('bad file'); }, lighting: () => () => {} });
  const file = fileFor('ct');
  assert.equal(await assets.loadModelFile(file, budgets), null);
  assert.equal(file.rawBytes, undefined);
  assert.deepEqual(assets.missingModels(['ct']), ['ct']);
});

test('spare weapons stay within the budget, which shrinks while the computer is short of memory', async () => {
  let free = LOW_FREE_MEMORY * 4;
  const detached = [];
  const assets = createNativeAssets({ freeMemory: () => free, detachWeapon: asset => detached.push(asset.slot), dispose: () => {} });
  const size = 30; // each weapon counts 60 MiB, eight fit at startup and six under pressure
  for (let slot = 0; slot < 8; slot++) await assets.loadWeapon(slot, async () => ({ ...model(size), slot }));
  assert.ok(8 * 2 * size * 1024 ** 2 < NATIVE_ASSET_BUDGET);
  assets.hold('loadout', { weapons: [0, 1, undefined, -1] });
  assert.deepEqual(assets.trim(), []);
  free = LOW_FREE_MEMORY / 2;
  assets.trim();
  assert.deepEqual(detached, [2, 3], 'the oldest spares go, the loadout stays');
  assert.ok(assets.stats().totalBytes <= LOW_MEMORY_ASSET_BUDGET);
  assert.ok(assets.weapon(0) && assets.weapon(7) && !assets.weapon(2));
  assert.equal(assets.knowsWeapon(2), false);
});

test('releasing a weapon takes its paint kit off, then lets every map go of it, then disposes it', async () => {
  const events = [];
  const course = { id: 'local-mirage', weapons: new Map() };
  const context = vm.createContext({
    maps: new Map([[course.id, course]]),
    viewFor: () => ({ releaseWeaponAsset: asset => events.push(`release:${asset.slot}`) }),
    weaponFinishHandles: new Map(),
    restoreWeaponFinish: slot => { events.push(`restore:${slot}`); context.weaponFinishHandles.delete(slot); },
  });
  vm.runInContext(extractFunction('function detachNativeWeapon('), context);
  const assets = createNativeAssets({ detachWeapon: context.detachNativeWeapon, dispose: asset => events.push(`dispose:${asset.slot}`) });
  for (const slot of [70, 71]) course.weapons.set(slot, await assets.loadWeapon(slot, async () => ({ slot, scene: new Group(), animations: [] })));
  context.weaponFinishHandles.set(70, { asset: course.weapons.get(70) });
  assets.hold('loadout', { weapons: [71] });
  assets.releaseIdle();
  assert.deepEqual(events, ['restore:70', 'release:70', 'dispose:70']);
  assert.deepEqual([...course.weapons.keys()], [71], 'the weapon in use is untouched');
});

test('a take keeps every weapon it draws: held, thrown, in the bots\' hands and lying there since before it started', () => {
  const context = vm.createContext({ takeArmoryCache: new WeakMap(), takeEventRows, takeTimeline, replay: null, map: null });
  vm.runInContext(extractFunction('function takeArmorySlots('), context);
  const rows = [HE, SMOKE].map((slot, id) => ({ tick: 0, type: 'detonate', pos: [0, 0, 0], data: { id, slot, seed: 1, age: 3 } }));
  const take = { tickRate: 128, takeEvents: { rows }, frames: [{ weapon: 0, botWeapon: 45 }, { weapon: 12, thrownGrenades: [{ slot: FLASH }] }] };
  assert.deepEqual([...context.takeArmorySlots(take)].sort((a, b) => a - b), [0, 12, FLASH, SMOKE, 45]);
  assert.deepEqual([...context.takeArmorySlots({ tickRate: 128, frames: [{ weapon: 0 }], takeEvents: { rows: [] } })], [0]);
});

test('the idle lobby gives the models and sounds back only once memory is short', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let free = LOW_FREE_MEMORY * 2, busy = false, lobby = true;
  const audio = [];
  const assets = createNativeAssets({ freeMemory: () => free, inLobby: () => lobby, isBusy: () => busy, dispose: () => {}, releaseAudio: entries => audio.push(entries) });
  const bank = [{ slot: 0 }];
  assets.weaponAudio = bank;
  await assets.loadWeapon(0, async () => model());
  assets.startIdle();
  t.mock.timers.tick(IDLE_RELEASE_MS);
  assert.ok(assets.weapon(0), 'there is room, so the next map starts fast');
  free = LOW_FREE_MEMORY / 4;
  busy = true;
  t.mock.timers.tick(IDLE_CHECK_MS);
  assert.ok(assets.weapon(0), 'never in the middle of a load');
  busy = false;
  t.mock.timers.tick(IDLE_CHECK_MS);
  assert.equal(assets.weapon(0), undefined);
  assert.deepEqual(audio, [bank]);
  assert.equal(assets.weaponAudio, null, 'the next map reads the sounds again');

  // A session ends the watch; a map the lobby still keeps loaded keeps its models and sounds.
  await assets.loadWeapon(0, async () => model());
  lobby = false;
  assets.startIdle(0);
  t.mock.timers.tick(1);
  assert.ok(assets.weapon(0));
  lobby = true;
  assets.weaponAudio = bank;
  assets.holdMap('local-nuke', { weapons: [0] });
  assets.releaseIdle();
  assert.ok(assets.weapon(0) && assets.weaponAudio === bank);
});

test('model bytes count shared vertex buffers once and animation tracks', () => {
  const geometry = new BufferGeometry().setAttribute('position', new BufferAttribute(new Float32Array(30), 3)).setIndex([0, 1, 2]);
  const scene = new Group().add(new Mesh(geometry), new Mesh(geometry));
  const clip = { tracks: [{ times: new Float32Array(2), values: new Float32Array(6) }] };
  const indexBytes = geometry.index.array.byteLength;
  assert.equal(modelBytes({ scene, animations: [clip] }), (120 + indexBytes) * 2 + 32);
  assert.equal(modelBytes({ scene, animations: { idle: clip } }), (120 + indexBytes) * 2 + 32, 'agents list their clips by name');
});
