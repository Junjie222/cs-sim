import assert from 'node:assert/strict';
import test from 'node:test';
import { MOVEMENT_PRESETS, SOURCE_UNITS_PER_METER, createPlayer, stepPlayer } from '../src/movement.mjs';
import { buildGhostTrail, clearCheckpoints, createCheckpointStack, createGhostState, createStrafeTracker, loadGhostReplay, removeCheckpoint, resolveCrosshairTeleport, saveCheckpoint, stepCheckpoint, stepGhost, stepStrafeTracker, teleportToCheckpoint, undoLastTeleport } from '../src/kz-tools.mjs';
import { createRecorder } from '../src/replay.mjs';

const floor = [{ x: 0, y: -1, z: 0, w: 60, h: 2, d: 60 }];

test('KZ checkpoint stack saves, teleports, cycles, preserves optional velocity, and undoes', () => {
  const stack = createCheckpointStack();
  const player = { x: 1, y: 0, z: 2, yaw: 0.5, pitch: -0.1, crouched: false, vx: 4, vy: 0, vz: -2 };
  saveCheckpoint(stack, player, { label: 'Start', keepVelocity: false });
  player.x = 8; player.z = -5; player.crouched = true; player.vx = 5;
  saveCheckpoint(stack, player, { label: 'Ledge', keepVelocity: true });
  assert.equal(stack.entries.length, 2);

  player.x = 20; player.z = 10; player.vx = 0; player.crouched = false;
  const tp = teleportToCheckpoint(stack, player, 0);
  assert.equal(tp.x, 1);
  assert.equal(tp.vx, 0);
  assert.equal(stack.undo.x, 20);

  const cycled = stepCheckpoint(stack, 1);
  assert.equal(cycled.name, 'Ledge');
  const tpVel = teleportToCheckpoint(stack, player, stack.index);
  assert.equal(tpVel.vx, 5);
  assert.equal(tpVel.crouched, true);

  const undone = undoLastTeleport(stack, player);
  assert.equal(undone.x, 20);
  assert.equal(removeCheckpoint(stack, 0), true);
  assert.equal(stack.entries.length, 1);
  clearCheckpoints(stack);
  assert.equal(stack.entries.length, 0);
});

test('crosshair teleport resolves a standing spot on the aimed floor', () => {
  const map = { solids: floor };
  const aim = { x: 0, y: 0, z: 0, eyeY: 1.65, yaw: 0, pitch: -0.35 };
  const spot = resolveCrosshairTeleport(map, aim, 30);
  assert.ok(spot);
  assert.equal(spot.y, 0);
  assert.ok(spot.z < -2);
});

test('strafe tracker computes CS units/s, sync %, and last jump summary', () => {
  const tracker = createStrafeTracker();
  const player = createPlayer({ x: 0, y: 0, z: 0, yaw: 0, pitch: 0 });
  player.grounded = true;
  player.vz = -6.25;
  stepStrafeTracker(tracker, player, { strafe: 0 }, 0, []);
  assert.equal(Math.round(tracker.unitsSpeed), 250);

  player.grounded = false;
  stepStrafeTracker(tracker, player, { strafe: -1 }, 0.02, ['jump']);
  for (let i = 0; i < 24; i++) {
    player.z -= 0.06;
    player.vz -= 0.02;
    stepStrafeTracker(tracker, player, { strafe: -1 }, 0.015, []);
  }
  player.grounded = true;
  stepStrafeTracker(tracker, player, { strafe: 0 }, 0, []);
  assert.ok(tracker.lastJump);
  assert.ok(tracker.lastJump.syncPct >= 90);
  assert.ok(tracker.lastJump.distanceUnits > 40);
  assert.equal(tracker.lastJump.strafes, 1);
});

test('CS:GO Bhop preset allows faster air speed than standard KZ cap', () => {
  const p = createPlayer({ x: 0, y: 0, z: 0, yaw: 0, pitch: 0 });
  p.grounded = false;
  p.vz = -10;
  stepPlayer(p, { forward: 0, strafe: 1, yaw: 0, pitch: 0 }, floor, { physics: MOVEMENT_PRESETS['csgo-bhop'].physics });
  assert.ok(Math.hypot(p.vx, p.vz) * SOURCE_UNITS_PER_METER > 350);
});

test('movement ghost builds speed-colored trail and loops smoothly', () => {
  const rec = createRecorder({ mapId: 'local-bind', tickRate: 64 });
  for (let i = 0; i < 65; i++) {
    rec.capture({ x: i * 0.1, y: 0, z: 0, vx: 6.4, vy: 0, vz: 0, yaw: 0, pitch: 0, grounded: true, crouched: false });
  }
  const replay = rec.finish();
  const ghost = createGhostState();
  loadGhostReplay(ghost, replay);
  assert.ok(buildGhostTrail(replay).length >= 2);
  assert.equal(ghost.playing, true);
  const mid = stepGhost(ghost, 0.5);
  assert.ok(mid.x > 2 && mid.x < 4.5);
  stepGhost(ghost, 0.75);
  assert.ok(ghost.time >= 0 && ghost.time < 1);
});
