import assert from 'node:assert/strict';
import test from 'node:test';
import { accuracyShot, createAccuracy, movementInaccuracy, offsetAim, shotOffsets, shotRandom, stepAccuracy, weaponSpread } from '../src/cs2-accuracy.mjs';
import { CS2_WEAPON_DATA as DATA } from '../src/cs2-weapon-data.mjs';
import { SOURCE_UNITS_PER_METER as U, TICK } from '../src/movement.mjs';

const still = { grounded: true, crouched: false, vx: 0, vy: 0, vz: 0 };
const settled = (name, pose, mode = 0) => {
  const state = createAccuracy();
  for (let i = 0; i < 640; i += 1) stepAccuracy(state, name, mode, pose, TICK);
  return state.value;
};
const near = (actual, expected, margin = 1e-6) => assert.ok(Math.abs(actual - expected) <= margin, `${actual} is not ${expected}`);

test('a settled gun has its table inaccuracy for the stance', () => {
  for (const name of ['AK-47', 'Desert Eagle', 'MAC-10', 'Glock-18', 'Nova']) {
    near(settled(name, still), DATA[name].stand[0]);
    near(settled(name, { ...still, crouched: true }), DATA[name].crouch[0]);
    near(settled(name, { ...still, ladder: true, grounded: false }), DATA[name].stand[0] + DATA[name].ladder[0]);
  }
  assert.ok(settled('AK-47', { ...still, crouched: true }) < settled('AK-47', still), 'crouching helps');
});

test('scoping, the silencer and burst use the alternate column', () => {
  near(settled('AWP', still, 0), 0.0808);
  near(settled('AWP', still, 1), 0.002);
  near(settled('Glock-18', { ...still, crouched: true }, 1), 0.003);
});

test('moving costs a rifle far more than an SMG, nothing under the crouch speed, and a walk less than a run', () => {
  const at = (name, share, extra) => ({ ...still, vx: DATA[name].speed[0] / U * share, ...extra });
  assert.equal(movementInaccuracy(DATA['AK-47'], 0, at('AK-47', 0.3)), 0);
  near(movementInaccuracy(DATA['AK-47'], 0, at('AK-47', 1)), 0.17506);
  assert.ok(movementInaccuracy(DATA['MAC-10'], 0, at('MAC-10', 1)) < 0.05);
  const run = movementInaccuracy(DATA['AK-47'], 0, at('AK-47', 0.52));
  const walk = movementInaccuracy(DATA['AK-47'], 0, at('AK-47', 0.52, { walking: true }));
  near(walk, 0.17506 * (0.52 - 0.34) / (0.95 - 0.34), 1e-9);
  assert.ok(run > walk * 2);
});

test('a jump is worst at takeoff and calmest at the top', () => {
  const air = vy => movementInaccuracy(DATA['SSG 08'], 1, { grounded: false, vx: 0, vz: 0, vy: vy / U });
  near(air(301.993377), 0.20872);
  assert.equal(air(0), 0);
  assert.equal(air(-15), 0, 'the still moment lasts a little');
  near(air(-2000), 2 * 0.20872, 1e-9);
  near(movementInaccuracy(DATA['Desert Eagle'], 0, { grounded: false, vy: 0 }), 0.33155);
});

test('shots add up in a spray and settle to a tenth of the way back in the recovery time', () => {
  const state = createAccuracy();
  stepAccuracy(state, 'AK-47', 0, still, TICK);
  let peak = 0;
  for (let shot = 0; shot < 10; shot += 1) {
    accuracyShot(state);
    assert.ok(state.penalty > peak);
    peak = state.penalty;
    for (let i = 0; i < 13; i += 1) stepAccuracy(state, 'AK-47', 0, still, TICK);
  }
  const before = state.penalty - DATA['AK-47'].stand[0];
  // After five shots the final recovery time counts; it falls back to the first as the spray's shot count decays.
  assert.ok(state.index >= 9);
  let seconds = 0;
  while (state.penalty - DATA['AK-47'].stand[0] > before / 10) { stepAccuracy(state, 'AK-47', 0, still, TICK); seconds += TICK; }
  assert.ok(seconds > DATA['AK-47'].recoverStand[0] && seconds < DATA['AK-47'].recoverStand[1] + 2 * TICK, `${seconds}`);
});

test('landing throws the aim off by the fall speed, and switching guns starts clean', () => {
  const state = createAccuracy();
  for (let i = 0; i < 40; i += 1) stepAccuracy(state, 'AK-47', 0, { ...still, grounded: false, vy: -300 / U }, TICK);
  const air = state.penalty;
  stepAccuracy(state, 'AK-47', 0, still, 1e-9);
  near(state.penalty, air + DATA['AK-47'].land[0] * 300, 1e-6);
  stepAccuracy(state, 'P250', 0, still, TICK);
  near(state.value, DATA.P250.stand[0]);
  assert.equal(stepAccuracy(state, 'HE Grenade', 0, still, TICK), 0);
  assert.equal(state.name, null);
});

test('a shot repeats for its seed and number and never between shots', () => {
  const draw = (seed, serial) => shotOffsets('AK-47', 0, 0.05, shotRandom(seed, serial))[0];
  assert.deepEqual(draw(7, 3), draw(7, 3));
  const seen = new Set();
  for (let serial = 0; serial < 500; serial += 1) seen.add(draw(7, serial).join());
  assert.equal(seen.size, 500);
  assert.notDeepEqual(draw(7, 3), draw(8, 3));
});

test('bullets stay inside inaccuracy plus spread and fill the circle evenly around the aim', () => {
  let right = 0, up = 0, widest = 0;
  for (let serial = 0; serial < 4000; serial += 1) {
    const [[x, y]] = shotOffsets('AK-47', 0, 0.02, shotRandom(1, serial));
    widest = Math.max(widest, Math.hypot(x, y));
    right += x; up += y;
  }
  assert.ok(widest <= 0.02 + weaponSpread('AK-47') + 1e-12 && widest > 0.018);
  assert.ok(Math.abs(right / 4000) < 0.0006 && Math.abs(up / 4000) < 0.0006);
});

test('shotgun pellets share the inaccuracy and spread on their own', () => {
  const pellets = shotOffsets('Nova', 0, 0, shotRandom(4, 1));
  assert.equal(pellets.length, DATA.Nova.pellets);
  assert.equal(new Set(pellets.map(String)).size, pellets.length);
  for (const [x, y] of pellets) assert.ok(Math.hypot(x, y) <= DATA.Nova.spread[0]);
});

test('a fanned R8 shot is drawn to the edge of its cone', () => {
  const mean = mode => {
    let total = 0;
    for (let serial = 0; serial < 2000; serial += 1) {
      const [[x, y]] = shotOffsets('R8 Revolver', mode, 0, shotRandom(2, serial));
      total += Math.hypot(x, y) / DATA['R8 Revolver'].spread[mode];
    }
    return total / 2000;
  };
  near(mean(0), 0.5, 0.03);
  near(mean(1), 2 / 3, 0.03);
});

test('an offset aim turns right and up by its tangents at any view angle', () => {
  for (const [yaw, pitch] of [[0, 0], [2, 0.5], [-3, -1.1]]) {
    near(offsetAim(yaw, pitch, 0, 0).pitch, pitch, 1e-12);
    near(Math.cos(offsetAim(yaw, pitch, 0, 0).yaw - yaw), 1, 1e-12);
    near(offsetAim(yaw, pitch, 0, 0.1).pitch, pitch + Math.atan(0.1), 1e-12);
  }
  near(offsetAim(1, 0, 0.1, 0).yaw, 1 - Math.atan(0.1), 1e-12);
});
