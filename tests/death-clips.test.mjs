import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CORPSE_HOLD_SECONDS, corpseSeconds, corpseYaw, DEATH_CLIPS, deathBehind, deathLift, pickDeathClip,
} from '../src/death-clips.mjs';
import { BOT_FALL_SECONDS, createPracticeRange, placePracticeBot, respawnPracticeTargets, stepPracticeRange } from '../src/match.mjs';
import { TICK_RATE } from '../src/movement.mjs';
import { cs2ClipDurations } from './cs2-fixture.mjs';

const near = (actual, expected, epsilon = 1e-9) => assert.ok(Math.abs(actual - expected) <= epsilon, `${actual} !~ ${expected}`);

test('the death clip comes from zone, bot index parity and the side of the shot', () => {
  assert.deepEqual([0, 1].map(i => pickDeathClip('head', i)), ['death_chest_a', 'death_rshoulder']);
  assert.deepEqual([0, 1].map(i => pickDeathClip('body', i)), ['death_chest_b', 'death_gut_a']);
  assert.deepEqual([0, 1].map(i => pickDeathClip('leg', i)), ['death_rknee_a', 'death_rknee_b']);
  assert.equal(pickDeathClip(undefined, 2), 'death_chest_b', 'an unknown zone counts as body');
  assert.equal(pickDeathClip('head', 4), pickDeathClip('head', 0));
  // A shot in the back always picks the forward-falling gut clip.
  for (const zone of ['head', 'body', 'leg']) for (const i of [0, 1]) assert.equal(pickDeathClip(zone, i, true), 'death_gut_a');
  assert.equal(DEATH_CLIPS.death_gut_a.fall, 'forward');
});

test('behind means the bullet travels the way the victim faces (app yaw convention)', () => {
  // yaw 0 faces -z; a bullet with yaw 0 flies towards -z, so it hits the back of that victim.
  assert.equal(deathBehind(0, 0), true);
  assert.equal(deathBehind(0, 0.4), true);
  assert.equal(deathBehind(0, Math.PI), false);
  assert.equal(deathBehind(1, 1 + Math.PI - 0.2), false);
  assert.equal(deathBehind(2.5, -3.0), true, 'angles wrap');
  assert.equal(deathBehind(0, NaN), false);
  assert.equal(deathBehind(0, null), false);
});

test('the corpse turns so the fall follows the bullet', () => {
  // Falling onto the back: the body ends up facing the shooter (bullet travel + 180 degrees).
  near(corpseYaw(0, Math.PI, 'death_chest_a'), 0);
  const side = corpseYaw(0, -Math.PI / 2, 'death_chest_a');
  near(((side % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI), Math.PI / 2);
  // A forward fall after a shot in the back goes along the bullet; a doubled-over gut shot from the front keeps the facing.
  near(corpseYaw(0, 0.5, 'death_gut_a'), 0.5);
  near(corpseYaw(0, Math.PI, 'death_gut_a'), 0);
  // No bullet direction (old takes, bot-vs-bot): leave the yaw alone.
  assert.equal(corpseYaw(1.25, NaN, 'death_chest_a'), 1.25);
  assert.equal(corpseYaw(1.25, undefined, 'death_gut_a'), 1.25);
});

test('the lift keeps the whole body above the floor and holds after the clip', () => {
  for (const [name, clip] of Object.entries(DEATH_CLIPS)) {
    assert.equal(clip.lift.length, Math.round(clip.seconds * 30) + 1, name);
    assert.ok(clip.lift.every(value => value >= 0.005 && value < 0.35), name);
    const end = clip.lift.at(-1);
    assert.ok(end >= 0.12, `${name} ends well below the floor, lift ${end}`);
    near(deathLift(name, clip.seconds), end);
    near(deathLift(name, clip.seconds + 5), end);
    assert.equal(deathLift(name, -1), clip.lift[0]);
  }
  near(deathLift('death_chest_b', 1 / 30), DEATH_CLIPS.death_chest_b.lift[1]);
  near(deathLift('death_chest_b', 1.5 / 30), (DEATH_CLIPS.death_chest_b.lift[1] + DEATH_CLIPS.death_chest_b.lift[2]) / 2);
  assert.equal(deathLift('nope', 1), 0);
});

test('the table durations are the real clip durations of the rigs', () => {
  const real = cs2ClipDurations();
  for (const [name, clip] of Object.entries(DEATH_CLIPS)) near(clip.seconds, real.get(name), 0.001);
});

test('practice targets with CS2 clips stay down until the chosen clip has played and settled', () => {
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
  // With clips a head shot on bot 0 plays death_chest_a (2.5 s) plus the settle; the bot is still there at 2.4 s and gone shortly after.
  const needed = 2.5 + CORPSE_HOLD_SECONDS;
  assert.equal(run({ corpseClips: true }, BOT_FALL_SECONDS + 0.5), false);
  assert.equal(run({ corpseClips: true }, needed - 0.1), false);
  assert.equal(run({ corpseClips: true }, needed + 0.1), true);
  // The chosen clip decides: a leg shot (death_rknee_a, 1.5 s) leaves earlier, a shot in the back plays death_gut_a.
  assert.equal(run({ corpseClips: true }, 1.5 + CORPSE_HOLD_SECONDS + 0.1, { deathZone: 'leg' }), true);
  near(corpseSeconds('leg', 0, 0.5, undefined), 1.5 + CORPSE_HOLD_SECONDS);
  near(corpseSeconds('head', 0, 0.5, 0.6), 2.3666 + CORPSE_HOLD_SECONDS, 1e-3);
  // A manual respawn (no minimum age) never waits.
  const range = createPracticeRange({ spawn: player, solids: [ground] });
  placePracticeBot(range, { x: 3, y: 0, z: 4, yaw: 0.5 });
  Object.assign(range.bots[0], { health: 0, alive: false, deathAge: 0, deathElapsed: 0, deathZone: 'head' });
  assert.equal(respawnPracticeTargets(range, 0, { corpseClips: true }), 1);
});
