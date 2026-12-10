import assert from 'node:assert/strict';
import test from 'node:test';
import { CORPSE_HOLD_SECONDS, corpseSeconds, DEATH_CLIP_NAMES, LONG_DEAD_SECONDS } from '../src/death-clips.mjs';
import { BOT_FALL_SECONDS, createPracticeRange, placePracticeBot, respawnPracticeTargets, stepPracticeRange } from '../src/match.mjs';
import { TICK_RATE } from '../src/movement.mjs';
import { REST_SECONDS } from '../src/ragdoll.mjs';
import { cs2ClipDurations } from './cs2-fixture.mjs';

test('corpses are ragdolls: the authored death clips only mark a CS2 team rig', () => {
  const names = new Set(cs2ClipDurations().keys());
  for (const name of DEATH_CLIP_NAMES) assert.ok(names.has(name), name);
  assert.ok(LONG_DEAD_SECONDS > REST_SECONDS + CORPSE_HOLD_SECONDS, 'a take that opens on a corpse shows it settled');
  assert.equal(corpseSeconds(), REST_SECONDS + CORPSE_HOLD_SECONDS);
});

test('practice targets with CS2 rigs stay down until the corpse ragdoll has settled', () => {
  const player = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, grounded: true, crouched: false, vx: 0, vz: 0 };
  const ground = { x: 0, y: -0.5, z: 0, w: 40, h: 1, d: 40 };
  const run = (options, seconds, deadBot) => {
    const range = createPracticeRange({ spawn: player, solids: [ground] });
    placePracticeBot(range, { x: 3, y: 0, z: 4, yaw: 0.5 });
    Object.assign(range.bots[0], { health: 0, alive: false, deathAge: 0, deathElapsed: 0, deathZone: 'head', ...deadBot });
    for (let i = 0; i < Math.ceil(seconds * TICK_RATE); i++) stepPracticeRange(range, player, {}, false, { respawnTargets: true, ...options });
    return range.bots[0].alive;
  };
  // Without clips the old 1.2 s removal stays.
  assert.equal(run({}, BOT_FALL_SECONDS + 0.1), true);
  // With ragdolls the corpse falls for REST_SECONDS and is then held a little: the bot is still there before that and gone shortly after.
  const needed = REST_SECONDS + CORPSE_HOLD_SECONDS;
  assert.equal(run({ corpseClips: true }, BOT_FALL_SECONDS + 0.5), false);
  assert.equal(run({ corpseClips: true }, needed - 0.1), false);
  assert.equal(run({ corpseClips: true }, needed + 0.1), true);
  // Whatever the shot: the same fall time.
  assert.equal(run({ corpseClips: true }, needed - 0.1, { deathZone: 'leg' }), false);
  // A manual respawn (no minimum age) never waits.
  const range = createPracticeRange({ spawn: player, solids: [ground] });
  placePracticeBot(range, { x: 3, y: 0, z: 4, yaw: 0.5 });
  Object.assign(range.bots[0], { health: 0, alive: false, deathAge: 0, deathElapsed: 0, deathZone: 'head' });
  assert.equal(respawnPracticeTargets(range, 0, { corpseClips: true }), 1);
});
