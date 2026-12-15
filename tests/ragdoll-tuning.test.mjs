import assert from 'node:assert/strict';
import test from 'node:test';
import { createRagdoll, sampleRagdoll, simulateRagdoll } from '../src/ragdoll.mjs';
import { normalizeRagdollTuning, RAGDOLL_TUNING_PRESETS, ragdollTuningKey } from '../src/ragdoll-tuning.mjs';
import { normalizeTakeEdit } from '../src/take-edit.mjs';
import { REST_POSES } from './cs2-fixture.mjs';

const slab = (top, thickness) => ({ x: 0, y: top - thickness / 2, z: 0, w: 100, h: thickness, d: 100 });
const flatWorld = { solids: () => [slab(0, 1)] };
const input = extra => ({ rest: REST_POSES.idle, velocity: [0, 0, 0], zone: 'body', shot: [0, 1], index: 0, floorY: 0, ...extra });
const horizontal = (a, b) => Math.hypot(a[0] - b[0], a[2] - b[2]);

test('the tuning is clamped, rounded and undefined when stock', () => {
  assert.equal(normalizeRagdollTuning(undefined), undefined);
  assert.equal(normalizeRagdollTuning({ force: 1, gravity: 1, friction: 1, speed: 1 }), undefined);
  assert.equal(normalizeRagdollTuning(RAGDOLL_TUNING_PRESETS.stock), undefined);
  assert.deepEqual(normalizeRagdollTuning({ force: 9, gravity: 0, friction: -1, speed: 0.333 }), { force: 4, gravity: 0.25, friction: 0, speed: 0.33 });
  assert.deepEqual(normalizeRagdollTuning({ gravity: 'x', force: 2 }), { force: 2, gravity: 1, friction: 1, speed: 1 });
  assert.equal(ragdollTuningKey({ speed: 0.3 }), '', 'speed alone does not change the simulation');
  assert.notEqual(ragdollTuningKey({ force: 2 }), ragdollTuningKey({ gravity: 2 }));
});

test('a take keeps its ragdoll physics through save and load', () => {
  const edit = normalizeTakeEdit({ cameraKeys: [], ragdoll: { force: 3.2, gravity: 0.8, friction: 0.6, speed: 1 } });
  assert.deepEqual(edit.ragdoll, { force: 3.2, gravity: 0.8, friction: 0.6, speed: 1 });
  assert.deepEqual(normalizeTakeEdit(JSON.parse(JSON.stringify(edit))).ragdoll, edit.ragdoll);
  assert.equal(normalizeTakeEdit({ cameraKeys: [], ragdoll: { force: 1 } })?.ragdoll, undefined);
});

test('stock tuning is the stock corpse bit for bit; force throws it farther, low gravity keeps it up longer', () => {
  const stock = simulateRagdoll(input(), flatWorld);
  const explicit = simulateRagdoll(input({ tuning: { force: 1, gravity: 1, friction: 1, speed: 0.5 } }), flatWorld);
  assert.deepEqual(explicit.pelvis, stock.pelvis);
  assert.deepEqual(explicit.quats, stock.quats);
  const start = sampleRagdoll(createRagdoll(input(), flatWorld), 0).pelvis;
  const travel = tuning => {
    const sim = createRagdoll(input({ tuning }), flatWorld);
    sim.advance(Infinity);
    return horizontal(sampleRagdoll(sim, 3).pelvis, start);
  };
  const base = travel(undefined), strong = travel({ force: 3.5 }), weak = travel({ force: 0.2 });
  assert.ok(strong > base + 0.3, `force 3.5 throws farther (${strong.toFixed(2)} vs ${base.toFixed(2)} m)`);
  assert.ok(weak < base, `force 0.2 drops closer (${weak.toFixed(2)} vs ${base.toFixed(2)} m)`);
  const height = (tuning, seconds) => {
    const sim = createRagdoll(input({ tuning }), flatWorld);
    sim.advance(Math.ceil(seconds * 120) + 1);
    return sampleRagdoll(sim, seconds).pelvis[1];
  };
  assert.ok(height({ gravity: 0.3 }, 0.6) > height(undefined, 0.6) + 0.05, 'moon gravity: the pelvis is still higher at 0.6 s');
});
