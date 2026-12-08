import assert from 'node:assert/strict';
import test from 'node:test';
import { KEY_BITS, keyBits, speedColor } from '../src/clip-hud.mjs';
import { createRecorder, parseReplay, sampleReplay } from '../src/replay.mjs';

const pose = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, yaw: 0, pitch: 0, grounded: true, crouched: false };

test('held movement keys become a bitmask', () => {
  assert.equal(keyBits({ forward: 1, strafe: -1, jump: true, crouch: false }), KEY_BITS.forward | KEY_BITS.left | KEY_BITS.jump);
  assert.equal(keyBits({ forward: -1, strafe: 1, crouch: true, walk: true }), KEY_BITS.back | KEY_BITS.right | KEY_BITS.crouch | KEY_BITS.walk);
  assert.equal(keyBits(undefined), 0);
});

test('recorded keys survive a take round trip and are validated', () => {
  const recorder = createRecorder({ mapId: 'local-mirage', tickRate: 128 });
  recorder.capture(pose, [], { keys: KEY_BITS.forward | KEY_BITS.right });
  recorder.capture(pose, [], { keys: 0 });
  const take = parseReplay(JSON.stringify(recorder.finish()), ['local-mirage']);
  assert.equal(sampleReplay(take, 0).keys, KEY_BITS.forward | KEY_BITS.right);
  assert.equal(sampleReplay(take, 1 / 128).keys, undefined);
  const bad = { ...take, frames: [{ ...pose, keys: 999 }] };
  assert.throws(() => parseReplay(JSON.stringify(bad), ['local-mirage']), /Invalid combat data/);
});

test('the speed counter colours match the live indicator', () => {
  assert.equal(speedColor(100), '#ffffff');
  assert.equal(speedColor(250), '#ffe27a');
  assert.equal(speedColor(300), '#7dff8a');
});
