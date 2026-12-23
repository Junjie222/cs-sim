import assert from 'node:assert/strict';
import test from 'node:test';
import { AWP_SLOT, BOT_FALL_SECONDS, OPERATOR_SLOT, P250_SLOT, USP_SLOT } from '../src/match.mjs';
import { createReplayKnifeCache } from '../src/replay-knife.mjs';
import { createViewmodelState, stepViewmodelState, viewmodelMotion } from '../src/viewmodel-motion.mjs';
import {
  createRecorder, MAX_REPLAY_TEXT_LENGTH, parseReplay, replayDuration, sampleReplay,
} from '../src/replay.mjs';

const pose = {
  x: 10, y: 2, z: -4,
  vx: 1, vy: 0, vz: -3,
  yaw: 0, pitch: 0.2, grounded: true, crouched: false,
};

test('a saved grenade remains visible after a weapon switch and stops at the end of its trajectory', () => {
  const take = createRecorder({ mapId: 'local-mirage', tickRate: 128 });
  const grenade = { id: 0, slot: 37, x: 1, y: 2, z: 3, age: 0.1 };
  take.capture(pose, [], { weapon: 37, thrownGrenades: [grenade] });
  grenade.x = 3;
  grenade.age = 0.108;
  take.capture(pose, [], { weapon: 0, thrownGrenades: [grenade] });
  take.capture(pose, [], { weapon: 0 });
  const saved = parseReplay(JSON.stringify(take.finish()), ['local-mirage']);
  assert.equal(sampleReplay(saved, 0.5 / 128).thrownGrenades[0].x, 2);
  assert.equal(sampleReplay(saved, 1 / 128).thrownGrenades[0].slot, 37);
  assert.equal(sampleReplay(saved, 2 / 128).thrownGrenades, undefined);
  assert.equal(sampleReplay(saved, 0).thrownGrenades[0].x, 1);
  const invalid = { ...saved, frames: [{ ...pose, thrownGrenades: [{ ...grenade, slot: 0 }] }] };
  assert.throws(() => parseReplay(JSON.stringify(invalid), ['local-mirage']), /Invalid combat data/);
});

test('a runboost teammate is captured, validated and scrubbed independently of the player', () => {
  const teammate = { x: 1, y: 1, z: -4, yaw: Math.PI - 0.2, speed: 0, crouched: true };
  const recorder = createRecorder({ mapId: 'local-mirage', tickRate: 128 });
  recorder.capture(pose, [], { boostTeammate: teammate });
  recorder.capture({ ...pose, teleport: true }, [], {
    boostTeammate: { ...teammate, x: 3, yaw: -Math.PI + 0.2, speed: 4, crouched: false },
  });
  recorder.capture(pose);
  teammate.x = 99;
  const take = parseReplay(JSON.stringify(recorder.finish()), ['local-mirage']);
  const middle = sampleReplay(take, 0.5 / 128).boostTeammate;
  assert.equal(middle.x, 2);
  assert.equal(middle.speed, 2);
  assert.ok(Math.abs(Math.abs(middle.yaw) - Math.PI) < 0.002);
  assert.equal(middle.stanceBlend, 0.5);
  assert.equal(sampleReplay(take, 1 / 128).boostTeammate.crouched, false);
  assert.equal(sampleReplay(take, 2 / 128).boostTeammate, undefined);
  const bad = { ...take, frames: [{ ...pose, boostTeammate: { ...teammate, speed: -1 } }] };
  assert.throws(() => parseReplay(JSON.stringify(bad), ['local-mirage']), /Invalid combat data/);
});

test('a Mirage take keeps the selected side when it is reopened or scrubbed', () => {
  const recorder = createRecorder({ mapId: 'local-mirage', tickRate: 128, team: 'ct' });
  recorder.capture(pose);
  const take = recorder.finish();
  assert.equal(sampleReplay(parseReplay(JSON.stringify(take), ['local-mirage']), 0).team, 'ct');
  assert.throws(() => parseReplay(JSON.stringify({ ...take, team: 'invalid' }), ['local-mirage']), /Invalid replay team/);
});

test('teleporter arrivals cut at the recorded tick when scrubbing in either direction', () => {
  const record = createRecorder({ mapId: 'local-bind', tickRate: 128 });
  record.capture(pose);
  record.capture({ ...pose, x: 90, yaw: 1, teleport: true });
  record.capture({ ...pose, x: 91, yaw: 1 });
  const take = parseReplay(JSON.stringify(record.finish()), ['local-bind']);
  assert.equal(sampleReplay(take, 1 / 128).x, 90);
  assert.equal(sampleReplay(take, 0.99 / 128).x, pose.x);
  assert.equal(sampleReplay(take, 0.99 / 128).yaw, pose.yaw);
  assert.equal(sampleReplay(take, 1.5 / 128).x, 90.5);
});

function recorder() {
  return createRecorder({ mapId: 'harbor', checkpointId: 'roof-drop', tickRate: 128 });
}

test('a replay reuses a knife with the hands of the recorded agent', async () => {
  const retired = [];
  const cache = createReplayKnifeCache(async (key, agent) => ({ key, agent, dispose() { retired.push(agent); } }), () => {});
  const jett = cache.request('knife', 'Wushu');
  await jett.ready;
  assert.equal(cache.request('knife', 'Wushu'), jett);
  const reyna = cache.request('knife', 'Vampire');
  await reyna.ready;
  assert.equal(reyna.asset.agent, 'Vampire');
  assert.deepEqual(retired, ['Wushu']);
  cache.clear();
  assert.deepEqual(retired, ['Wushu', 'Vampire']);
});

test('scrubbing uses the recorded melee identity, including mid-take changes and stock', () => {
  const recon = 'melee:1d7c8108816d69088d5c';
  const firefly = 'melee:e5b60d43e432a568ddf0';
  const take = createRecorder({ mapId: 'harbor', tickRate: 128, weaponSkins: { 12: recon } });
  for (const skin of [recon, firefly, null, recon]) take.capture(pose, [], { weapon: 12, skin });
  const parsed = parseReplay(JSON.stringify(take.finish()), ['harbor']);
  assert.deepEqual([3, 2, 1, 0].map(tick => sampleReplay(parsed, tick / 128).skin), [recon, null, firefly, recon]);
  assert.equal(sampleReplay(parsed, 1 / 128).equipAge, 0);
});

test('replay knife loads coalesce, discard superseded results, and release assets on exit', async () => {
  const started = [], released = [], ready = [];
  let finish;
  const cache = createReplayKnifeCache(async key => {
    started.push(key);
    if (key === 'one') await new Promise(resolve => { finish = resolve; });
    return { dispose: () => released.push(key) };
  }, entry => ready.push(entry.key));
  cache.request('one');
  await Promise.resolve();
  cache.request('skipped');
  const last = cache.request('last');
  assert.equal(cache.request('last'), last);
  finish();
  await last.ready;
  assert.deepEqual(started, ['one', 'last']);
  assert.deepEqual(ready, ['last']);
  assert.deepEqual(released, ['one']);
  cache.clear();
  assert.deepEqual(released, ['one', 'last']);
});

function jsonReplay(change = {}) {
  return JSON.stringify({
    format: 'valorant-source-replay', version: 1,
    mapId: 'harbor', checkpointId: 'roof-drop', tickRate: 128,
    frames: [pose, { ...pose, x: 12 }],
    events: [{ tick: 1, type: 'edgebug' }],
    ...change,
  });
}

test('retains a copy of each pose and places technique markers on the tick captured', () => {
  const take = recorder();
  const player = { ...pose };
  take.capture(player);
  player.x = 12;
  take.capture(player, ['edgebug']);
  player.x = 999;

  const replay = take.finish();
  assert.deepEqual(replay, JSON.parse(jsonReplay()));
  assert.equal(replayDuration(replay), 1 / 128);
  assert.equal(take.capture(pose), false);
});

test('retains the faster equip timing on saved new takes and keeps older takes at source timing', () => {
  const take = createRecorder({ mapId: 'harbor', tickRate: 128, quickEquip: true });
  take.capture(pose, [], { weapon: 0 });
  take.capture(pose, [], { weapon: 1, equip: true });
  const loaded = parseReplay(JSON.stringify(take.finish()), ['harbor']);
  assert.equal(sampleReplay(loaded, 1 / 128).quickEquip, true);
  assert.equal(sampleReplay(parseReplay(jsonReplay(), ['harbor']), 1 / 128).quickEquip, undefined);
});

test('allows the pose at exactly the configured limit, then caps the recording (and supports unlimited recording)', () => {
  const take = createRecorder({ mapId: 'harbor', tickRate: 128, maxSeconds: 180 });
  for (let i = 0; i <= 23040; i++) {
    assert.equal(take.capture(pose), true);
  }
  assert.equal(take.full, true);
  assert.equal(take.capture(pose), false);
  assert.equal(replayDuration(take.finish()), 180);

  const continuous = createRecorder({ mapId: 'harbor', tickRate: 128, maxSeconds: Infinity });
  continuous.capture(pose);
  assert.equal(continuous.full, false);
});

test('mid-recording round restart teleport cuts both player and bots cleanly without lerping across the map', () => {
  const take = createRecorder({ mapId: 'harbor', tickRate: 128 });
  take.capture(pose, [], { weapon: 0, bots: [[0, 0, -9, 0, 0, 100, false]] });
  take.capture({ ...pose, x: 20, z: 20, teleport: true }, [], { weapon: 0, bots: [[15, 0, 15, 0, 0, 100, false]] });
  const loaded = parseReplay(JSON.stringify(take.finish()), ['harbor']);
  const mid = sampleReplay(loaded, 0.5 / 128);
  assert.equal(mid.x, pose.x);
  assert.equal(mid.bots[0][0], 0);
  assert.equal(mid.bots[0][2], -9);
});

test('keeps both Operator zoom stages when saving and scrubbing a take', () => {
  const take = recorder();
  take.capture(pose, [], { weapon: OPERATOR_SLOT, scoped: true });
  take.capture(pose, [], { weapon: OPERATOR_SLOT, scoped: true, scopeLevel: 2 });
  take.capture(pose, [], { weapon: OPERATOR_SLOT, shot: true });
  const replay = parseReplay(JSON.stringify(take.finish()), ['harbor']);
  assert.equal(sampleReplay(replay, 0).scoped, true);
  assert.equal(sampleReplay(replay, 1 / 128).scopeLevel, 2);
  assert.equal(sampleReplay(replay, 2 / 128).scopeLevel, undefined);
  replay.frames[1].scopeLevel = 3;
  assert.throws(() => parseReplay(JSON.stringify(replay), ['harbor']), /combat state|replay frame/i);
});

test('a take keeps the CS2 scope it saw: its field of view, the error behind the blur and a silencer taken off', () => {
  const take = recorder();
  take.capture(pose, [], { weapon: AWP_SLOT, scoped: true, scopeLevel: 1, zoomFov: 40, inaccuracy: 0.0125 });
  take.capture(pose, [], { weapon: USP_SLOT, unsilenced: true });
  take.capture(pose, [], { weapon: USP_SLOT });
  const replay = parseReplay(JSON.stringify(take.finish()), ['harbor']);
  assert.deepEqual([sampleReplay(replay, 0).zoomFov, sampleReplay(replay, 0).inaccuracy], [40, 0.0125]);
  assert.equal(sampleReplay(replay, 1 / 128).unsilenced, true);
  assert.deepEqual([sampleReplay(replay, 2 / 128).unsilenced, sampleReplay(replay, 2 / 128).zoomFov], [undefined, undefined]);
  // Takes from before these fields read as they did.
  assert.equal('zoomFov' in parseReplay(jsonReplay(), ['harbor']).frames[0], false);
  for (const change of [{ zoomFov: 120 }, { inaccuracy: -1 }, { scoped: undefined, scopeLevel: undefined }]) {
    const broken = structuredClone(replay);
    Object.assign(broken.frames[0], change);
    assert.throws(() => parseReplay(JSON.stringify(broken), ['harbor']), /combat state|replay frame/i, JSON.stringify(change));
  }
});

test('keeps placed enemy fire and interpolates sway while the death camera starts on the hit tick', () => {
  const take = recorder();
  const alive = { weapon: 0, health: 22, practiceBots: true, bots: [[0, 0, 1, 0, 0, 100, false]] };
  take.capture(pose, [], alive);
  take.capture(pose, [], { ...alive, health: 0, csTurn: [0.6, -0.2], sway: [0.1, -0.05], bots: [[0, 0, 1, 0, 0, 100, true]] });
  take.capture(pose, [], { ...alive, health: 0 });
  const loaded = parseReplay(JSON.stringify(take.finish()), ['harbor']);
  assert.equal(sampleReplay(loaded, 0.5 / 128).deathAge, undefined);
  assert.ok(Math.abs(sampleReplay(loaded, 0.5 / 128).csTurn[0] - 0.3) < 1e-8);
  assert.deepEqual(sampleReplay(loaded, 0.5 / 128).sway, [0.05, -0.025]);
  const dead = sampleReplay(loaded, 1.5 / 128);
  assert.equal(dead.deathAge, 0.5 / 128);
  assert.equal(dead.bots[0][6], true);
  assert.equal(dead.practiceBots, true);
});

test('returns null if no starting pose was captured', () => {
  assert.equal(recorder().finish(), null);
});

test('scrubbing bot falls preserves mid-fall starts, older takes, final poses, and round resets', () => {
  const take = createRecorder({ mapId: 'harbor', tickRate: 10 });
  const live = [0, 0, 0, 0, 0, 100, false];
  const dead = [0, 0, 0, 0, 0, 0, false];
  take.capture(pose, [], { bots: [dead, live], botDeathAges: [0.375, null] });
  take.capture(pose, [], { bots: [dead, live] });
  for (let i = 0; i < 20; i++) take.capture(pose, [], { bots: [dead, dead] });
  take.capture(pose, [], { bots: [live, live] });
  take.capture(pose, [], { bots: [dead, live] });
  const replay = parseReplay(JSON.stringify(take.finish()), ['harbor']);
  assert.deepEqual(sampleReplay(replay, 1.9).botDeathAges, [BOT_FALL_SECONDS, BOT_FALL_SECONDS]);
  assert.deepEqual(sampleReplay(replay, 0.25).botDeathAges, [0.625, 0.05]);
  assert.equal(sampleReplay(replay, 0.2).botDeathAges[1], 0);
  assert.equal(sampleReplay(replay, 0.15).botDeathAges[1], null);
  assert.equal(sampleReplay(replay, 2.2).botDeathAges, undefined);
  assert.deepEqual(sampleReplay(replay, 2.3).botDeathAges, [0, null]);
  delete replay.frames[0].botDeathAges;
  assert.deepEqual(sampleReplay(replay, 0).botDeathAges, [BOT_FALL_SECONDS, null]);
});

test('keeps recording at the same tick if malformed markers are submitted', () => {
  const take = recorder();
  take.capture(pose);
  assert.throws(() => take.capture(pose, Array(1)), /event type/);
  take.capture({ ...pose, x: 12 }, ['jumpbug', 'jumpbug']);
  const replay = take.finish();
  assert.equal(replay.frames.length, 2);
  assert.deepEqual(replay.events, [{ tick: 1, type: 'jumpbug' }]);
});

test('opens a valid replay and projects only the supported fields', () => {
  const text = jsonReplay({ frames: [pose, { ...pose, playerHandle: 123 }] });
  const replay = parseReplay(`\uFEFF${text}`, new Set(['harbor']));
  assert.deepEqual(replay.frames[1], pose);
  assert.deepEqual(replay.events, [{ tick: 1, type: 'edgebug' }]);
});

test('round-trips and interpolates visual crouch without changing the collision stance', () => {
  const take = recorder();
  take.capture({ ...pose, eyeY: 3.65, stanceBlend: 0 });
  take.capture({ ...pose, y: 2.2, crouched: true, eyeY: 3.4, stanceBlend: 0.48 });
  const replay = parseReplay(JSON.stringify(take.finish()), ['harbor']);
  assert.equal(replay.frames[1].eyeY, 3.4);
  assert.equal(replay.frames[1].stanceBlend, 0.48);

  const sample = sampleReplay(replay, 0.5 / 128);
  assert.equal(sample.y, 2.1);
  assert.equal(sample.eyeY, 3.525);
  assert.equal(sample.stanceBlend, 0.24);
  assert.equal(sample.crouched, false);
  assert.equal(sampleReplay(replay, 1 / 128).crouched, true);
});

test('keeps legacy frames compatible and validates optional visual crouch fields', () => {
  const replay = parseReplay(jsonReplay(), ['harbor']);
  assert.equal(sampleReplay(replay, 0.5 / 128).eyeY, undefined);
  assert.equal(sampleReplay(replay, 0.5 / 128).stanceBlend, undefined);
  for (const invalid of [{ eyeY: '3.1' }, { eyeY: 500 }, { stanceBlend: -0.1 }, { stanceBlend: 1.01 }]) {
    assert.throws(() => parseReplay(jsonReplay({ frames: [pose, { ...pose, ...invalid }] }), ['harbor']), /Invalid replay frame 1/);
  }
});

test('rejects malformed or incompatible clip payloads before playback', () => {
  for (const [payload, error] of [
    ['{', /valid JSON/],
    [jsonReplay({ version: 2 }), /format or version/],
    [jsonReplay({ mapId: 'foreign-map' }), /map/],
    [jsonReplay({ tickRate: 0 }), /tick rate/],
    [jsonReplay({ frames: [] }), /frame count/],
    [jsonReplay({ frames: [pose, { ...pose, x: '12' }] }), /frame 1/],
    [jsonReplay({ frames: [pose, { ...pose, x: null }] }), /frame 1/],
    [jsonReplay({ frames: [pose, { ...pose, pitch: 2 }] }), /frame 1/],
    [jsonReplay({ frames: [pose, { ...pose, grounded: 1 }] }), /frame 1/],
    [jsonReplay({ events: [{ tick: 1, type: 'unknown' }] }), /event/],
    [jsonReplay({ events: [{ tick: 2, type: 'jump' }] }), /event/],
    [jsonReplay({ events: [{ tick: 1, type: 'jump' }, { tick: 0, type: 'bhop' }] }), /event/],
    [jsonReplay({ events: [{ tick: 1, type: 'jump' }, { tick: 1, type: 'jump' }] }), /event/],
  ]) {
    assert.throws(() => parseReplay(payload, ['harbor']), error);
  }
});

test('rejects oversized replay files before parsing', () => {
  assert.throws(() => parseReplay(' '.repeat(MAX_REPLAY_TEXT_LENGTH + 1), ['harbor']), /size/);
});

test('samples positions and velocities between ticks and takes the shorter yaw path', () => {
  const angle = Math.PI * 179 / 180;
  const replay = parseReplay(jsonReplay({
    frames: [
      { ...pose, yaw: angle },
      { ...pose, x: 16, y: 6, vx: 3, yaw: -angle, grounded: false, crouched: true },
    ],
  }), ['harbor']);

  const middle = sampleReplay(replay, 0.5 / 128);
  assert.equal(middle.x, 13);
  assert.equal(middle.y, 4);
  assert.equal(middle.vx, 2);
  assert.equal(middle.grounded, true);
  assert.equal(middle.crouched, false);
  assert.ok(Math.abs(Math.abs(middle.yaw) - Math.PI) < 1e-12);

  const { anim: firstAnim, ...first } = sampleReplay(replay, -1);
  assert.deepEqual(first, {
    ...replay.frames[0], bobBlend: 0, lowerBlend: 0, airY: 0, fireAge: Infinity, reloadAge: Infinity, equipAge: 0, inspectAge: Infinity,
  });
  assert.equal(firstAnim.air, false);
  const moved = createViewmodelState();
  stepViewmodelState(moved, replay.frames[0], 0, 0, 1 / 128);
  const { anim: lastAnim, ...last } = sampleReplay(replay, 1);
  assert.equal(lastAnim.air, true);
  assert.deepEqual(last, {
    ...replay.frames[1], bobBlend: Math.fround(moved.bobBlend), lowerBlend: Math.fround(moved.lowerBlend), airY: Math.fround(moved.airY),
    fireAge: Infinity, reloadAge: Infinity, equipAge: 1 / 128, inspectAge: Infinity,
  });
});

test('new Counter-Strike takes keep the viewmodel level through jumps; takes from before keep the dip they were made with', () => {
  const recorder = createRecorder({ mapId: 'harbor', tickRate: 128 });
  for (let i = 0; i < 40; i++) recorder.capture({ ...pose, vy: i < 20 ? -4 : 0, grounded: i >= 20 }, [], { weapon: 0, csTurn: [0, 0] });
  const saved = JSON.parse(JSON.stringify(recorder.finish()));
  const now = parseReplay(JSON.stringify(saved), ['harbor']);
  assert.equal(now.steadyAir, true);
  assert.equal(sampleReplay(now, 24 / 128).airY, 0);
  delete saved.steadyAir;
  assert.ok(sampleReplay(parseReplay(JSON.stringify(saved), ['harbor']), 24 / 128).airY < -0.0005);
});

test('legacy POV playback reconstructs live landing motion through repeated jumps, scrubs and export subframes', () => {
  const recorder = createRecorder({ mapId: 'harbor', tickRate: 128 });
  const state = createViewmodelState();
  const expected = [];
  let previous;
  for (let i = 0; i < 160; i++) {
    const grounded = i % 64 < 32;
    const frame = { ...pose, vx: 7, vy: grounded ? 0 : -4, grounded };
    if (previous) stepViewmodelState(state, previous, 0, 0, 1 / 128);
    recorder.capture(frame);
    expected.push([state.bobBlend, state.airY]);
    previous = frame;
  }
  const replay = recorder.finish();
  for (const i of [129, 127, 128, 34, 30, 65, 64, 63, 65]) {
    const sample = sampleReplay(replay, i / 128);
    assert.ok(Math.abs(sample.bobBlend - expected[i][0]) < 1e-6);
    assert.ok(Math.abs(sample.airY - expected[i][1]) < 1e-6);
    const t = i / 128;
    const before = viewmodelMotion(sampleReplay(replay, t - 1e-6), t - 1e-6);
    const current = viewmodelMotion(sample, t);
    for (const k of ['x', 'y', 'pitch', 'roll']) assert.ok(Math.abs(current[k] - before[k]) < 1e-5);
  }
});

test('uses the pose at the requested tick when a fractional tick rate period rounds down', () => {
  const take = createRecorder({ mapId: 'harbor', tickRate: 7 });
  for (let tick = 0; tick < 63; tick++) {
    take.capture({ ...pose, crouched: tick === 61 });
  }
  assert.equal(sampleReplay(take.finish(), 61 / 7).crouched, true);
});

test('round-trips the optional match snapshot and preserves raw shots on their ticks', () => {
  const take = recorder();
  const bots = [[1, 2, 3, 0, 0, 100, false]];
  take.capture(pose, [], { bots, weapon: 0, health: 100, shot: true });
  bots[0][0] = 5;
  bots[0][6] = true;
  take.capture(pose, ['jump'], { bots, weapon: 1, health: 80, shot: false });
  const replay = parseReplay(JSON.stringify(take.finish()), ['harbor']);

  assert.deepEqual(replay.frames[0].bots, [[1, 2, 3, 0, 0, 100, false]]);
  assert.deepEqual(replay.frames[1].bots, bots);
  assert.equal(replay.frames[0].shot, true);
  assert.equal(replay.frames[1].shot, false);
  assert.equal(replay.frames[1].weapon, 1);
  assert.equal(replay.frames[1].health, 80);
});

test('round-trips expanded weapon indices without a replay version change', () => {
  const take = recorder();
  take.capture(pose, [], { weapon: 0 });
  take.capture(pose, [], { weapon: 31 });
  take.capture(pose, [], { weapon: P250_SLOT });
  const replay = parseReplay(JSON.stringify(take.finish()), ['harbor']);

  assert.equal(replay.version, 1);
  assert.equal(sampleReplay(replay, 0).weapon, 0);
  assert.equal(sampleReplay(replay, 1 / 128).weapon, 31);
  assert.equal(sampleReplay(replay, 2 / 128).weapon, P250_SLOT);
});

test('interpolates bot motion and holds a shot long enough to show up during video export', () => {
  const take = recorder();
  take.capture(pose, [], { bots: [[0, 0, 0, 3.124, 0, 100, true]], shot: true });
  for (let tick = 1; tick <= 15; tick++) {
    take.capture(pose, [], { bots: [[tick * 2, 0, 0, -3.124, 0, 100, false]], shot: false });
  }
  const replay = take.finish();
  const between = sampleReplay(replay, 0.5 / 128);
  assert.equal(between.bots[0][0], 1);
  assert.ok(Math.abs(Math.abs(between.bots[0][3]) - Math.PI) < 1e-12);

  const firstVideoFrame = sampleReplay(replay, 1 / 60);
  assert.equal(firstVideoFrame.shot, true);
  assert.equal(firstVideoFrame.bots[0][6], true);
  assert.equal(sampleReplay(replay, 0.1).shot, false);
  assert.equal(sampleReplay(replay, 0.1).bots[0][6], false);
});

test('derives exact shot age even when sampling out of order and expires it after one second', () => {
  const take = recorder();
  for (let tick = 0; tick <= 131; tick++) {
    take.capture(pose, [], { weapon: 1, shot: tick === 1 || tick === 2 });
  }
  const replay = take.finish();

  assert.equal(sampleReplay(replay, 131 / 128).fireAge, Infinity);
  assert.equal(sampleReplay(replay, 130 / 128).fireAge, 1);
  assert.equal(sampleReplay(replay, 2.5 / 128).fireAge, 0.5 / 128);
  assert.equal(sampleReplay(replay, 1 / 128).fireAge, 0);
  assert.equal(sampleReplay(replay, 0).fireAge, Infinity);
});

test('retains the longer butterfly attack through its full prepared clip', () => {
  const take = recorder();
  for (let tick = 0; tick <= 321; tick++) take.capture(pose, [], { weapon: 12, shot: tick === 0 });
  const replay = take.finish();
  assert.equal(sampleReplay(replay, 2.25).fireAge, 2.25);
  assert.equal(sampleReplay(replay, 2.25).shot, false);
  assert.equal(sampleReplay(replay, 321 / 128).fireAge, Infinity);
});

test('retains a shot path across a switch and samples the exact secondary knife attack', () => {
  const take = recorder();
  const tracer = { start: [10, 3.2, -4.5], end: [10, 3.2, -24], impact: true };
  for (let tick = 0; tick <= 32; tick++) {
    take.capture(pose, [], {
      weapon: tick >= 9 ? 1 : tick >= 1 ? 12 : 0,
      shot: tick === 0 || tick === 2 || tick === 7,
      ...(tick === 0 && { tracer }),
      ...(tick === 2 && { secondaryShot: true }),
    });
  }
  const replay = parseReplay(JSON.stringify(take.finish()), ['harbor']);
  assert.equal(replay.frames[1].tracer, undefined);
  const switched = sampleReplay(replay, 1.5 / 128);
  assert.equal(switched.fireAge, Infinity);
  // It still says which gun fired it, for the tracer that gun has.
  assert.deepEqual(switched.tracers, [{ ...tracer, own: true, weapon: 0, age: 1.5 / 128 }]);
  assert.equal(sampleReplay(replay, 5 / 128).secondaryShot, true);
  assert.equal(sampleReplay(replay, 7 / 128).secondaryShot, undefined);
  assert.equal(sampleReplay(replay, 9 / 128).secondaryShot, undefined);
  assert.equal(sampleReplay(replay, 25 / 128).tracers, undefined);
});

test('round-trips reload state and restarts weapon animation timing after each swap', () => {
  const take = recorder();
  const combat = [
    { weapon: 0, shot: true },
    { weapon: 0, shot: false, reloading: true },
    { weapon: 0, shot: false, reloading: true },
    { weapon: 7, shot: false, reloading: true },
    { weapon: 7, shot: false, reloading: false },
    { weapon: 0, shot: false },
    { weapon: 0, shot: true },
  ];
  for (const frame of combat) take.capture(pose, [], frame);
  const replay = parseReplay(JSON.stringify(take.finish()), ['harbor']);
  const sample = tick => sampleReplay(replay, tick / 128);

  assert.equal(replay.frames[0].reloading, undefined);
  assert.equal(replay.frames[1].reloading, true);
  assert.equal(replay.frames[4].reloading, false);
  assert.equal(sample(2.5).reloadAge, 1.5 / 128);
  assert.equal(sample(2.5).shot, true);
  assert.equal(sample(3).reloadAge, 0);
  assert.equal(sample(3).fireAge, Infinity);
  assert.equal(sample(3).shot, false);
  assert.equal(sample(4).reloadAge, Infinity);
  assert.equal(sample(5).fireAge, Infinity);
  assert.equal(sample(5).reloadAge, Infinity);
  assert.equal(sample(6).fireAge, 0);
});

test('scrubs the equip animation from the first pose, a slot swap, or an explicit equip pulse', () => {
  const take = recorder();
  const combat = [
    { weapon: 0 },
    { weapon: 0, shot: true },
    { weapon: 12 },
    { weapon: 12, shot: true },
    { weapon: 12, equip: true, shot: false },
    { weapon: 12, equip: false, shot: true },
    { weapon: 0 },
  ];
  for (const frame of combat) take.capture(pose, [], frame);
  const replay = parseReplay(JSON.stringify(take.finish()), ['harbor']);
  const sample = tick => sampleReplay(replay, tick / 128);

  assert.equal(sample(5.5).equipAge, 1.5 / 128);
  assert.equal(sample(5.5).fireAge, 0.5 / 128);
  assert.equal(sample(5.5).equipInterrupted, true);
  assert.equal(sample(0).equipAge, 0);
  assert.equal(sample(1.5).equipAge, 1.5 / 128);
  assert.equal(sample(2.25).equipAge, 0.25 / 128);
  assert.equal(sample(3.75).equipAge, 1.75 / 128);
  assert.equal(sample(4).equipAge, 0);
  assert.equal(sample(4).fireAge, Infinity);
  assert.equal(sample(6).equipAge, 0);
  assert.equal(sample(6).equipInterrupted, undefined);
  assert.equal(replay.frames[4].equip, true);
  assert.equal(replay.frames[5].equip, false);
  assert.equal(replay.frames[6].equip, undefined);
});

test('scrubs inspect pulses and cancels them on shots, reloads, or equips', () => {
  const take = recorder();
  const combat = [
    { weapon: 0, inspect: true },
    { weapon: 0, inspect: false },
    { weapon: 0, shot: true, inspect: true },
    { weapon: 0, inspect: true },
    { weapon: 0, reloading: true },
    { weapon: 0, reloading: true, inspect: true },
    { weapon: 0, inspect: true },
    { weapon: 0, equip: true, inspect: true },
    { weapon: 0, inspect: true },
    { weapon: 12, inspect: true },
    { weapon: 12, inspect: true },
  ];
  for (const frame of combat) take.capture(pose, [], frame);
  const replay = parseReplay(JSON.stringify(take.finish()), ['harbor']);
  const sample = tick => sampleReplay(replay, tick / 128);

  assert.equal(replay.frames[0].inspect, true);
  assert.equal(replay.frames[1].inspect, false);
  assert.equal(replay.frames[4].inspect, undefined);
  assert.equal(sample(10).inspectAge, 0);
  assert.equal(sample(9).inspectAge, Infinity);
  assert.equal(sample(8.75).inspectAge, 0.75 / 128);
  assert.equal(sample(7).inspectAge, Infinity);
  assert.equal(sample(6).inspectAge, 0);
  assert.equal(sample(5).inspectAge, Infinity);
  assert.equal(sample(4).inspectAge, Infinity);
  assert.equal(sample(3).inspectAge, 0);
  assert.equal(sample(2).inspectAge, Infinity);
  assert.equal(sample(1.25).inspectAge, 1.25 / 128);
  assert.equal(sample(0).inspectAge, 0);
});

test('recorded sustained viewmodel recoil survives saving and scrubbing through recovery', () => {
  const take = recorder();
  take.capture(pose, [], { weapon: 0, recoilPitch: 0.1, recoilYaw: -0.02 });
  take.capture(pose, [], { weapon: 0 });
  const saved = parseReplay(JSON.stringify(take.finish()), ['harbor']);
  const halfway = sampleReplay(saved, 0.5 / 128);
  assert.equal(halfway.recoilPitch, 0.05);
  assert.equal(halfway.recoilYaw, -0.01);
  assert.equal(halfway.pitch, pose.pitch);
});

test('rejects malformed optional combat fields during import', () => {
  for (const fields of [
    { bots: Array(10).fill([0, 0, 0, 0, 0, 100, false]) },
    { bots: [[0, 0, 0, 0, 0, 100]] },
    { bots: [[0, 0, 0, 0, 0, 110, false]] },
    { weapon: -1 },
    { weapon: 0.5 },
    { weapon: 100 },
    { health: 150 },
    { shot: 1 },
    { reloading: 1 },
    { equip: 1 },
    { inspect: 1 },
    { secondaryShot: 1 },
    { recoilPitch: -1 },
    { recoilYaw: 'left' },
    { tracer: { start: [0, 0], end: [1, 1, 1] } },
    { tracer: { start: [0, 0, 0], end: [1, 1, null] } },
    { tracer: { start: [0, 0, 0], end: [1, 1, 1], impact: 1 } },
  ]) {
    assert.throws(
      () => parseReplay(jsonReplay({ frames: [pose, { ...pose, ...fields }] }), ['harbor']),
      /combat data at replay frame 1/,
    );
  }
});

test('CS turn lag interpolates across the yaw seam without snapping through zero', () => {
  const take = recorder();
  for (const yaw of [3.1, -3.1]) take.capture(pose, [], { weapon: 0, csTurn: [yaw, 0] });
  const loaded = parseReplay(JSON.stringify(take.finish()), ['harbor']);
  const turn = sampleReplay(loaded, 0.5 / 128).csTurn;
  assert.ok(Math.abs(Math.abs(turn[0]) - Math.PI) < 1e-8);
});
