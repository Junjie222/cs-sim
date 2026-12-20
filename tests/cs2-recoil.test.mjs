import assert from 'node:assert/strict';
import test from 'node:test';
import { TICK } from '../src/movement.mjs';
import { createCs2Recoil, cs2AimOffset, cs2CameraOffset, cs2RecoilTable, stepCs2Recoil } from '../src/cs2-recoil.mjs';
import { cameraWithRecoil, createRecoil, stepRecoil } from '../src/recoil.mjs';

test('the kicks of an automatic gun start soft and the first ones are the stored ones', () => {
  const table = cs2RecoilTable('AK-47');
  assert.equal(table.length, 64);
  // Angle in degrees and size, in single precision. tests/stored/shooting.json has a check number for every weapon.
  assert.deepEqual(table.slice(0, 3), [[27.3303223, 22.5], [-17.8303871, 21.6328125], [5.80077934, 22.9554195]].map(row => row.map(Math.fround)));
  assert.equal(cs2RecoilTable('Knife'), null);
});

function spray(name, shots, interval) {
  const state = createCs2Recoil(name);
  const trace = [];
  let next = 0;
  for (let t = 0, fired = 0; fired < shots || t < next + 1.5; t += TICK) {
    const fire = fired < shots && t >= next - 1e-9;
    if (fire) { fired += 1; next += interval; }
    stepCs2Recoil(state, fire, TICK);
    trace.push({ t, aim: cs2AimOffset(state), camera: cs2CameraOffset(state), index: state.index });
  }
  return { state, trace };
}

test('an AK-47 spray climbs, the camera shows 45 % of the bullets\' punch, and it all recovers after release', () => {
  const { trace } = spray('AK-47', 30, 0.1);
  const peak = Math.max(...trace.map(row => row.aim.pitch));
  // The AK's spray climbs roughly 10 degrees (bullets go double that above the crosshair's start).
  assert.ok(peak > 0.15 && peak < 0.6, `peak bullet offset ${(peak * 180 / Math.PI).toFixed(1)} deg`);
  // 0.2 s after the last shot the shake of the single shots has faded and the picture shows 45 % of the aim's way.
  const settled = trace.find(row => row.t >= 2.9 + 0.2);
  assert.ok(Math.abs(settled.camera.pitch / settled.aim.pitch - 0.45) < 0.03, `camera/bullets ${settled.camera.pitch / settled.aim.pitch}`);
  assert.ok(Math.max(...trace.map(row => Math.abs(row.aim.yaw))) > 0.005, 'the spray pulls sideways too');
  const end = trace.at(-1);
  assert.ok(Math.abs(end.aim.pitch) < 1e-3 && Math.abs(end.aim.yaw) < 1e-3, 'the punch is gone 1.5 s after the last shot');
  assert.ok(end.index < 1, `the recoil index decays when idle (${end.index})`);
});

test('the first AK bullet kicks straight from row 1 of the table, and a tap after a pause starts the pattern over', () => {
  const { state } = spray('AK-47', 1, 0.1);
  assert.ok(state.index < 1);
  const first = createCs2Recoil('AK-47');
  stepCs2Recoil(first, true, TICK);
  const [angle, magnitude] = cs2RecoilTable('AK-47')[0];
  assert.ok(Math.abs(first.velPitch + Math.cos(angle * Math.PI / 180) * magnitude) < 1e-9);
  assert.ok(Math.abs(first.velYaw + Math.sin(angle * Math.PI / 180) * magnitude) < 1e-9);
});

test('on a Counter-Strike map stepRecoil runs the CS2 model for CS weapons and the old profiles for the rest', () => {
  const cs = createRecoil(0);
  stepRecoil(cs, 0, true, TICK, { csName: 'AK-47' });
  assert.ok(cs.cs2, 'AK-47 uses the CS2 model');
  for (let t = 0; t < 0.15; t += TICK) stepRecoil(cs, 0, false, TICK, { csName: 'AK-47' });
  assert.ok(cs.pitch > 0, 'the bullets rise');
  const camera = cameraWithRecoil({ yaw: 0, pitch: 0 }, cs);
  assert.ok(camera.pitch > 0 && camera.pitch < cs.pitch, 'the camera rises less than the bullets');
  const other = createRecoil(0);
  stepRecoil(other, 0, true, TICK);
  assert.equal(other.cs2, undefined, 'without a CS weapon name the sandbox profile stays');
});

test('a reload restarts the CS2 spray pattern from the first shot', () => {
  const state = createRecoil(0);
  for (let i = 0; i < 10; i++) stepRecoil(state, 0, true, 0.1, { csName: 'AK-47' });
  assert.ok(state.cs2.index > 9);
  stepRecoil(state, 0, false, TICK, { csName: 'AK-47', reloading: true });
  assert.equal(state.cs2.index, 0);
});
