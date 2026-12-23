import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';

const require = createRequire(import.meta.url);
const { describeTakeText, launchTake, validTakeName } = require('../src/take-files.cjs');

test('a take is described by its map, tick rate and length without a full parse', () => {
  const frame = { x: 1, y: 0, z: 2, boostTeammate: { x: 4, y: 0, z: 1 }, bots: [[0, 0, 0, 0, 0, 100, false]] };
  const text = JSON.stringify({ format: 'valorant-source-replay', version: 1, mapId: 'local-mirage', checkpointId: 'spawn',
    tickRate: 128, frames: Array.from({ length: 256 }, () => frame), events: [], cameraKeys: [{ x: 3 }] });
  assert.deepEqual(describeTakeText(text), { valid: true, mapId: 'local-mirage', tickRate: 128, frames: 256, seconds: 2 });
  assert.deepEqual(describeTakeText('{"format":"something-else"}'), { valid: false });
});

test('take names must be ones Windows can keep', () => {
  for (const name of ['Sample take', 'Mirage Movement 2026-12-01 06-18-23', 'clip (2)', '  padded  ']) assert.equal(validTakeName(name), true, name);
  for (const name of ['', '   ', 'a/b', 'a\\b', 'what?', 'x:y', 'trailing.', 'CON', 'nul.txt', '..', 'x'.repeat(101), 3]) {
    assert.equal(validTakeName(name), false, String(name));
  }
});

test('the app can be started with a take, at a time and in a camera', () => {
  const start = (...words) => launchTake(['electron.exe', '.', ...words]);
  assert.deepEqual(start('--open-take=C:\\My takes\\Scene1.json', '--at=24.29', '--camera=free'), { file: 'C:\\My takes\\Scene1.json', seconds: 24.29, camera: 'free' });
  assert.deepEqual(start('--open-take=a.json', '--at=0'), { file: 'a.json', seconds: 0, camera: null });
  assert.deepEqual(start('--open-take=a.json', '--at=soon', '--camera=roof'), { file: 'a.json', seconds: null, camera: null });
  assert.deepEqual(start('--open-take=a.json', '--at=-3'), { file: 'a.json', seconds: null, camera: null });
  assert.equal(start('--open-take=notes.txt'), null);
  assert.equal(start(), null);
});
