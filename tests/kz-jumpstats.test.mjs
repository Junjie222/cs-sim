import assert from 'node:assert/strict';
import test from 'node:test';
import {
  cancelJumpstat,
  createJumpstatTracker,
  formatJumpstatConsole,
  formatJumpstatSummaryLine,
  jumpstatAudioFile,
  jumpstatModeLabel,
  stepJumpstatTracker,
} from '../src/kz-jumpstats.mjs';
import { SOURCE_UNITS_PER_METER, TICK } from '../src/movement.mjs';

test('tracks a multi-strafe Long Jump with exact GOKZ console breakdown', () => {
  const tracker = createJumpstatTracker();
  const mPerU = 1 / SOURCE_UNITS_PER_METER;
  let x = 0, y = 0, z = 0;
  let speedU = 250;

  // Standing tick on ground
  assert.equal(stepJumpstatTracker(tracker, { x, y, z, vx: speedU * mPerU, vy: 0, vz: 0, grounded: true }, { forward: true }, 0, []), null);

  // Takeoff tick
  let result = stepJumpstatTracker(tracker, { x, y: 0, z, vx: speedU * mPerU, vy: 6, vz: 0, grounded: false }, { forward: false, left: true }, 0.05, ['jump'], { modeLabel: 'KZT', playerName: 'player' });
  assert.equal(result, null);

  // 96 air ticks (~0.75 s at 128-tick) alternating 4 strafes (A/D) with speed gains and slight overlap/dead-air
  for (let t = 0; t < 96; t++) {
    const seg = Math.floor(t / 24);
    const left = seg % 2 === 0;
    const ol = t === 24 || t === 48;
    const da = t === 0 || t === 72;
    const input = {
      forward: false,
      left: da ? false : (ol ? true : left),
      right: da ? false : (ol ? true : !left),
    };
    const gain = da ? -0.3 : (ol ? 0 : 0.65);
    speedU += gain;
    x += speedU * mPerU * TICK;
    z += (left ? -1 : 1) * 0.25 * mPerU;
    y = Math.sin(((t + 1) / 97) * Math.PI) * 57 * mPerU;
    const yawDelta = (left ? 1 : -1) * 0.028;
    stepJumpstatTracker(tracker, {
      x, y, z, vx: speedU * mPerU, vy: 0, vz: 0, grounded: false, crouched: t > 82,
    }, input, yawDelta, [], { modeLabel: 'KZT', playerName: 'player' });
  }

  // Land on ground
  result = stepJumpstatTracker(tracker, {
    x: x + speedU * mPerU * TICK, y: 0, z, vx: speedU * mPerU, vy: 0, vz: 0, grounded: true,
  }, {}, 0, [], { modeLabel: 'KZT', playerName: 'player' });

  assert.ok(result, 'landing completes a jumpstat');
  assert.equal(result.type, 'LJ');
  assert.equal(result.typeName, 'Long Jump');
  assert.equal(result.mode, 'KZT');
  assert.ok(result.distance > 220 && result.distance < 300, `realistic LJ distance: ${result.distance}`);
  assert.ok(Math.abs(result.pre - 250) < 0.01);
  assert.ok(result.max > result.pre);
  assert.ok(Math.abs(result.height - 57) < 1.5);
  assert.equal(result.wReleasedClean, true);
  assert.equal(result.ol, 2);
  assert.equal(result.da, 2);
  assert.ok(result.strafes.length >= 4, `expected >= 4 strafes, got ${result.strafes.length}`);

  const summary = formatJumpstatSummaryLine(result);
  assert.match(summary, /^\[KZ\] LJ: \d+\.\d{4} \[Pre: 250\.00 \| Max:/);
  assert.match(summary, /-W: ✓/);
  const lines = formatJumpstatConsole(result);
  assert.equal(lines[1], `player jumped ${result.distance.toFixed(4)} units with a Long Jump`);
  assert.match(lines[2], /^KZT \| \d+ Strafes \| \d+% Sync \| 250\.00 Pre/);
  assert.match(lines[3], /#\.  Sync\s+Gain\s+Loss\s+Airtime\s+Width\s+OL\s+DA/);
  assert.equal(lines.length, 4 + result.strafes.length);
});

test('cancelJumpstat clears an in-flight jump so teleports never produce bogus stats', () => {
  const tracker = createJumpstatTracker();
  stepJumpstatTracker(tracker, { x: 0, y: 0, z: 0, vx: 6, vy: 0, vz: 0, grounded: true }, {}, 0, []);
  stepJumpstatTracker(tracker, { x: 0, y: 0.2, z: 0, vx: 6, vy: 5, vz: 0, grounded: false }, { left: true }, 0.02, ['jump']);
  cancelJumpstat(tracker);
  const res = stepJumpstatTracker(tracker, { x: 200, y: 0, z: 200, vx: 0, vy: 0, vz: 0, grounded: true }, {}, 0, []);
  assert.equal(res, null);
  assert.equal(jumpstatModeLabel('csgo-standard'), 'VNL');
  assert.equal(jumpstatModeLabel('csgo-kz'), 'KZT');
});

test('a teleport into the air is no jump: it neither reports the way there nor becomes a record', () => {
  const bests = {};
  const tracker = createJumpstatTracker();
  cancelJumpstat(tracker, { resetSession: true, personalBests: bests });
  const at = (x, y, grounded) => stepJumpstatTracker(tracker, { x, y, z: 0, vx: 6, vy: 0, vz: 0, grounded }, {}, 0, [], { minDistance: 225 });
  for (let tick = 0; tick < 5; tick++) at(0, 0, true);
  // A checkpoint saved in the air (it keeps its speed), or a portal, 30 metres away.
  cancelJumpstat(tracker);
  for (let tick = 0; tick < 30; tick++) assert.equal(at(30 + tick * 0.047, 0.5, false), null);
  assert.equal(at(31.5, 0, true), null);
  assert.deepEqual(bests, {});
  // The next real jump counts again.
  for (let tick = 0; tick < 10; tick++) at(31.5, 0, true);
  for (let tick = 0; tick < 95; tick++) at(31.5 + (tick + 1) * 0.06, 0.5, false);
  assert.equal(at(31.5 + 96 * 0.06, 0, true)?.type, 'LJ');
});

test('ignores jumps under 225 units and measures VNL 64 Hz air-strafe sync accurately', () => {
  const mPerU = 1 / SOURCE_UNITS_PER_METER;

  // 1. Short ~218u LJ should not print (< 225u threshold)
  const shortTracker = createJumpstatTracker();
  let x = 0;
  stepJumpstatTracker(shortTracker, { x: 0, y: 0, z: 0, vx: 240 * mPerU, vy: 0, vz: 0, grounded: true }, {}, 0, []);
  stepJumpstatTracker(shortTracker, { x: 0, y: 0.05, z: 0, vx: 240 * mPerU, vy: 6, vz: 0, grounded: false }, { left: true }, 0.02, ['jump'], { modeLabel: 'VNL' });
  for (let t = 0; t < 94; t++) {
    x += 245 * mPerU * TICK;
    stepJumpstatTracker(shortTracker, { x, y: 0.5, z: 0, vx: 245 * mPerU, vy: 0, vz: 0, grounded: false }, { left: true }, 0.02, [], { modeLabel: 'VNL' });
  }
  const shortRes = stepJumpstatTracker(shortTracker, { x: x + 245 * mPerU * TICK, y: 0, z: 0, vx: 245 * mPerU, vy: 0, vz: 0, grounded: true }, {}, 0, [], { modeLabel: 'VNL' });
  assert.equal(shortRes, null, 'jumps below 225u must not spam chat/console');

  // 2. VNL alternating 64 Hz air-accel ticks should read ~100% sync when every evaluated tick gains speed
  const vnlTracker = createJumpstatTracker();
  x = 0;
  let speedU = 250;
  stepJumpstatTracker(vnlTracker, { x: 0, y: 0, z: 0, vx: speedU * mPerU, vy: 0, vz: 0, grounded: true }, {}, 0, []);
  stepJumpstatTracker(vnlTracker, { x: 0, y: 0.05, z: 0, vx: speedU * mPerU, vy: 6, vz: 0, grounded: false }, { left: true }, 0.02, ['jump'], { modeLabel: 'VNL' });
  for (let t = 0; t < 96; t++) {
    // Only odd airTicks (t=1,3,5,... since takeoff was airTick 1) gain speed in VNL
    const airTick = t + 2;
    if (airTick % 2 === 1) speedU += 0.9;
    x += speedU * mPerU * TICK;
    stepJumpstatTracker(vnlTracker, { x, y: 0.5, z: 0, vx: speedU * mPerU, vy: 0, vz: 0, grounded: false }, { left: true }, 0.02, [], { modeLabel: 'VNL' });
  }
  const vnlRes = stepJumpstatTracker(vnlTracker, { x: x + speedU * mPerU * TICK, y: 0, z: 0, vx: speedU * mPerU, vy: 0, vz: 0, grounded: true }, {}, 0, [], { modeLabel: 'VNL' });
  assert.ok(vnlRes, '225+ VNL jump reports');
  assert.ok(vnlRes.distance >= 225, `expected >= 225u, got ${vnlRes.distance}`);
  assert.ok(vnlRes.sync >= 95, `expected ~100% VNL sync, got ${vnlRes.sync}`);

  // 3. Dropping -32u off a block must NOT report as a flat LJ
  const dropTracker = createJumpstatTracker();
  x = 0;
  stepJumpstatTracker(dropTracker, { x: 0, y: 32 * mPerU, z: 0, vx: 250 * mPerU, vy: 0, vz: 0, grounded: true }, {}, 0, []);
  stepJumpstatTracker(dropTracker, { x: 0, y: 32.1 * mPerU, z: 0, vx: 250 * mPerU, vy: 6, vz: 0, grounded: false }, { left: true }, 0.02, ['jump'], { modeLabel: 'VNL' });
  for (let t = 0; t < 110; t++) {
    x += 260 * mPerU * TICK;
    stepJumpstatTracker(dropTracker, { x, y: 20 * mPerU, z: 0, vx: 260 * mPerU, vy: -4, vz: 0, grounded: false }, { left: true }, 0.02, [], { modeLabel: 'VNL' });
  }
  const dropRes = stepJumpstatTracker(dropTracker, { x: x + 260 * mPerU * TICK, y: 0, z: 0, vx: 260 * mPerU, vy: 0, vz: 0, grounded: true }, {}, 0, [], { modeLabel: 'VNL' });
  assert.equal(dropRes, null, 'drop-offs (-32u offset) must not report as flat LJ');
});

test('a long jump that misses its block is reported as FAILED, measured to where it fell below the takeoff level', () => {
  const tracker = createJumpstatTracker();
  const mPerU = 1 / SOURCE_UNITS_PER_METER;
  const speedU = 300;
  const state = (x, y, grounded = false) => ({ x, y, z: 0, vx: speedU * mPerU, vy: 0, vz: 0, grounded, airTicks: 1 });
  stepJumpstatTracker(tracker, state(0, 0, true), { forward: false }, 0, []);
  stepJumpstatTracker(tracker, state(0, 0), { forward: false }, 0, ['edgejump'], { modeLabel: 'KZT', playerName: 'player' });
  // Up and back down through the takeoff level at tick 100, then 12 more ticks of falling to a floor 24 units lower.
  const heightU = t => 57 * (1 - ((t - 50) / 50) ** 2) - Math.max(0, t - 100) * 2;
  let x = 0;
  for (let t = 1; t <= 112; t++) {
    x += speedU * mPerU * TICK;
    stepJumpstatTracker(tracker, state(x, heightU(t) * mPerU), { forward: false }, 0, []);
  }
  const result = stepJumpstatTracker(tracker, state(x + speedU * mPerU * TICK, -24 * mPerU, true), {}, 0, [], { modeLabel: 'KZT', playerName: 'player' });
  assert.ok(result, 'the missed block still reports');
  assert.equal(result.failed, true);
  assert.equal(result.sound, null);
  assert.equal(result.tier, 'failed');
  // About 100 ticks at 300 u/s plus the hull width, not the 112+ ticks to the floor.
  assert.ok(result.distance > 225 && result.distance < 285, `distance ${result.distance}`);
  assert.match(formatJumpstatSummaryLine(result), /^\[KZ\] FAILED LJ: .*-W: ✓ \| W: 0 \|/);
});

test('plays PB wickedsick and KZTimer streak sounds (rampage, dominating, unstoppable, holyshit)', () => {
  const tracker = createJumpstatTracker();
  const mPerU = 1 / SOURCE_UNITS_PER_METER;
  const runJump = (speedU, ticks = 96) => {
    let x = 0;
    for (let g = 0; g < 10; g++) {
      stepJumpstatTracker(tracker, { x: 0, y: 0, z: 0, vx: speedU * mPerU, vy: 0, vz: 0, grounded: true }, {}, 0, [], { modeLabel: 'VNL' });
    }
    stepJumpstatTracker(tracker, { x: 0, y: 0.05, z: 0, vx: speedU * mPerU, vy: 6, vz: 0, grounded: false }, {}, 0.02, ['edgejump'], { modeLabel: 'VNL' });
    for (let t = 0; t < ticks; t++) {
      x += speedU * mPerU * TICK;
      stepJumpstatTracker(tracker, { x, y: 0.4, z: 0, vx: speedU * mPerU, vy: 0, vz: 0, grounded: false, airTicks: t + 1 }, {}, 0.02, [], { modeLabel: 'VNL' });
    }
    return stepJumpstatTracker(tracker, { x: x + speedU * mPerU * TICK, y: 0, z: 0, vx: speedU * mPerU, vy: 0, vz: 0, grounded: true }, {}, 0, [], { modeLabel: 'VNL' });
  };

  // First 232u jump -> impressive, no prior PB yet
  const first = runJump(275);
  assert.equal(first.tier, 'impressive');
  assert.equal(first.isPB, false);
  assert.equal(first.sound, 'impressive');

  // Beating session PB at 236u -> perfect tier, PB triggers wickedsick!
  const pbJump = runJump(280);
  assert.equal(pbJump.tier, 'perfect');
  assert.equal(pbJump.isPB, true);
  assert.equal(pbJump.sound, 'wickedsick');

  // Chain 7 consecutive 242u godlike jumps -> rampage (3x), dominating (5x), unstoppable (7x)
  const sounds = [];
  for (let i = 1; i <= 7; i++) {
    sounds.push(runJump(288).sound);
  }
  assert.equal(sounds[2], 'rampage');
  assert.equal(sounds[4], 'dominating');
  assert.equal(sounds[6], 'unstoppable');

  // Pack resolution: GOKZ vs KZTimer Classic
  assert.equal(jumpstatAudioFile('godlike', 'gokz'), 'godlike');
  assert.equal(jumpstatAudioFile('godlike', 'kztimer'), 'kzt_godlike');
  assert.equal(jumpstatAudioFile('rampage', 'gokz'), 'rampage');
  assert.equal(jumpstatAudioFile('rampage', 'kztimer'), 'rampage');
});
