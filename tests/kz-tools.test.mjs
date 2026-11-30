import assert from 'node:assert/strict';
import test from 'node:test';
import { MOVEMENT_PRESETS, SOURCE_UNITS_PER_METER, createPlayer, stepPlayer } from '../src/movement.mjs';
import {
  clearCheckpoints, createCheckpointStack, createRoutePlayback, createRouteStore, createStrafeTracker,
  deleteMovementRoute, exportMovementRoute, importMovementRoute, removeCheckpoint, renameMovementRoute,
  resolveCrosshairTeleport, routesForMap, saveCheckpoint, saveMovementRoute, selectedMovementRoute,
  startRoutePlayback, stepCheckpoint, stepRoutePlayback, stepStrafeTracker, teleportToCheckpoint, undoLastTeleport,
} from '../src/kz-tools.mjs';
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
  player.vz = -250 / SOURCE_UNITS_PER_METER;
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

test('movement route recorder saves, exports/imports, and plays routes back cleanly for replays', () => {
  const rec = createRecorder({ mapId: 'local-haven', tickRate: 64 });
  for (let i = 0; i < 65; i++) {
    rec.capture({ x: i * 0.1, y: 0, z: 0, vx: 6.4, vy: 0, vz: 0, yaw: 0.25, pitch: 0, grounded: true, crouched: false });
  }
  const replay = rec.finish();
  const store = createRouteStore();
  const saved = saveMovementRoute(store, replay, { mapName: 'Haven' });
  assert.ok(saved);
  assert.equal(saved.name, 'Haven Route 1');
  assert.equal(routesForMap(store, 'local-haven').length, 1);
  assert.equal(selectedMovementRoute(store, 'local-haven').id, saved.id);
  assert.equal(renameMovementRoute(store, saved.id, 'A-Long Bhop'), true);
  assert.equal(saved.name, 'A-Long Bhop');

  const json = exportMovementRoute(saved);
  const imported = importMovementRoute(json, ['local-haven']);
  assert.equal(imported.name, 'A-Long Bhop');
  assert.equal(imported.replay.frames.length, 65);

  const playback = createRoutePlayback();
  assert.equal(startRoutePlayback(playback, saved, { recordToTake: true }), true);
  const first = stepRoutePlayback(playback, 0.5);
  assert.equal(first.finished, false);
  assert.ok(first.pose.x >= 0 && first.pose.x < 1);
  const mid = stepRoutePlayback(playback, 0.6);
  assert.equal(mid.finished, true);
  assert.ok(mid.pose.x > 2.5);
  assert.equal(playback.active, false);

  assert.equal(deleteMovementRoute(store, saved.id), true);
  assert.equal(routesForMap(store, 'local-haven').length, 0);
});
