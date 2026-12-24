import assert from 'node:assert/strict';
import test from 'node:test';
import {
  BOT_FALL_SECONDS, botAnimationSnapshot, createMatch, createPracticeRange, matchSnapshot, placePracticeBot, resetRound, stepMatch, stepPracticeRange,
} from '../src/match.mjs';
import { TICK_RATE } from '../src/movement.mjs';
import { createRecorder, parseReplay, sampleReplay } from '../src/replay.mjs';

const player = { x: 0, y: 0, z: 9, yaw: 0, pitch: 0, crouched: false };
const ground = { x: 0, y: -0.5, z: 0, w: 28, h: 1, d: 30 };
const arena = () => ({
  id: 'local-skirmish-a',
  spawn: player,
  solids: [ground],
  matchSpawns: [
    [-9, -6, 6, 9].map(x => ({ x, y: 0, z: 8 })),
    [0, -9, -6, 6, 9].map(x => ({ x, y: 0, z: -9, yaw: Math.PI })),
  ],
});
// Aims from the player at a point: yaw such that (-sin yaw, -cos yaw) points at it.
const yawTo = (x, z) => Math.atan2(-(x - player.x), -(z - player.z));

test('a kill captures the stance and the bullet yaw, and the death clock keeps running past the fall cap', () => {
  const match = createMatch(arena());
  const bot = match.bots[4];
  bot.x = 5;
  bot.crouched = true;
  const yaw = yawTo(bot.x, bot.z);
  assert.ok(Math.abs(yaw) > 0.2);
  stepMatch(match, { ...player, yaw }, { weapon: 0, fire: true });
  assert.equal(bot.alive, false);
  assert.equal(bot.deathZone, 'head');
  assert.equal(bot.deathElapsed, 0);
  assert.equal(bot.deathCrouched, true);
  assert.ok(Math.abs(bot.deathYaw - yaw) < 1e-12);
  assert.ok(bot.deathYaw >= -Math.PI && bot.deathYaw < Math.PI);

  for (let i = 0; i < 2 * TICK_RATE; i++) stepMatch(match, { ...player, yaw }, {}, { playerInvulnerable: true });
  assert.equal(bot.deathAge, BOT_FALL_SECONDS); // the validated fall age is unchanged
  assert.ok(Math.abs(bot.deathElapsed - 2) < 0.02);
  assert.equal(bot.deathCrouched, true);
  assert.ok(Math.abs(bot.deathYaw - yaw) < 1e-12);

  // A standing victim, shot while the shooter's yaw is outside the +-pi range, still reports a wrapped yaw.
  const standing = createMatch(arena());
  stepMatch(standing, { ...player, yaw: 0 }, { weapon: 0, fire: true });
  assert.equal(standing.bots[4].alive, false);
  assert.equal(standing.bots[4].deathCrouched, false);
  assert.equal(standing.bots[4].deathYaw, 0);
  // Teammates that live keep no death data.
  assert.equal(standing.bots[0].deathElapsed, undefined);
  assert.equal(standing.bots[0].deathYaw, undefined);
});

test('the runner records where the killing bullet came from', () => {
  const range = createPracticeRange(arena());
  assert.equal(placePracticeBot(range, { x: 0, y: 0, z: 1, yaw: Math.PI }), true);
  const exposed = { ...player, z: 3 };
  let ticks = 0;
  while (range.health > 0 && ticks < 40 * TICK_RATE) {
    stepPracticeRange(range, exposed, {}, true);
    ticks += 1;
  }
  assert.equal(range.health, 0);
  assert.ok(['head', 'body', 'leg'].includes(range.playerDeathZone));
  // The bot stands in front of the runner and shoots towards +z: forward is (-sin yaw, -cos yaw), so cos(yaw) < 0.
  assert.ok(Math.cos(range.playerDeathYaw) < -0.99 && Math.abs(Math.sin(range.playerDeathYaw)) < 0.1);
  assert.ok(range.playerDeathYaw >= -Math.PI && range.playerDeathYaw < Math.PI);

  const match = createMatch(arena());
  match.playerDeathZone = 'body';
  match.playerDeathYaw = 1;
  resetRound(match);
  assert.equal(match.playerDeathZone, null);
  assert.equal(match.playerDeathYaw, null);
});

test('the live snapshot of a kill passes the recorder and comes back out of the replay sampler', () => {
  const match = createMatch(arena());
  match.bots[4].x = 5;
  match.bots[4].crouched = true;
  match.bots[1].crouched = true;
  const yaw = yawTo(5, match.bots[4].z);
  const recorder = createRecorder({ mapId: 'harbor', tickRate: TICK_RATE });
  const pose = { ...player, vx: 0, vy: 0, vz: 0, grounded: true, yaw };
  assert.deepEqual(botAnimationSnapshot(match), { botCrouch: 0b10010 });
  for (let i = 0; i < 6; i++) {
    stepMatch(match, pose, i === 0 ? { weapon: 0, fire: true } : {}, { playerInvulnerable: true });
    const snapshot = botAnimationSnapshot(match);
    recorder.capture(pose, [], {
      bots: matchSnapshot(match), health: match.health,
      botDeathAges: match.bots.map(bot => bot.deathAge ?? null), botDeathZones: match.bots.map(bot => bot.alive ? null : bot.deathZone), ...snapshot,
    });
    if (i === 0) {
      assert.equal(snapshot.botCrouch & 0b10000, 0b10000); // the dead bot keeps the stance it died in (the AI may stand bot 1 up)
      assert.deepEqual(snapshot.botDeathElapsed.map(v => v === null ? null : Math.round(v * 1000)), [null, null, null, null, 0, null, null, null, null]);
      assert.equal(snapshot.botDeathCrouched[4], true);
      assert.ok(Math.abs(snapshot.botDeathYaws[4] - yaw) < 1e-12);
    }
  }
  const replay = parseReplay(JSON.stringify(recorder.finish()), ['harbor']);
  const sample = sampleReplay(replay, 3 / TICK_RATE);
  assert.ok(sample.botDeathPoints[4].every((v, i) => Math.abs(v - match.bots[4].deathPoint[i]) < 0.001));
  assert.equal(sample.botDeathCrouched[4], true);
  assert.equal(sample.botDeathCrouched[0], null);
  assert.ok(Math.abs(sample.botDeathYaws[4] - yaw) < 0.001);
  assert.ok(Math.abs(sample.botDeathElapsed[4] - 3 / TICK_RATE) < 1e-6);
  assert.equal(sample.botAnim[4], null);
  assert.equal(typeof sample.botAnim[1].crouch, 'number');
  assert.equal((replay.frames[3].botCrouch & 0b10000), 0b10000);
  assert.equal(sample.botDeathZones[4], 'head');
});
