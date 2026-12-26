import assert from 'node:assert/strict';
import test from 'node:test';
import { createHudLog, createHudSampler, eventAge, holdsAt, hudAt, HOLD_BITS, NO_BLOOM, normalizeHudLog, SEES_ALL, shotTickBefore, SURFING, usesEdgeJump } from '../src/hud-log.mjs';
import { createRollingClip, createSampleStore } from '../src/live-sample.mjs';
import { createCrouchView } from '../src/crouch-view.mjs';
import { createPlayer } from '../src/movement.mjs';
import { createPracticeLoadout } from '../src/match.mjs';
import { createRecorder, parseReplay } from '../src/replay.mjs';
import { createTakeTextCache } from '../src/take-autosave.mjs';

const pose = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, yaw: 0, pitch: 0, grounded: true, crouched: false };
const start = { holds: 0, ammo: 30, reserve: 90, primary: 20, sidearm: 13, melee: 12, grenade: -1, armor: 100, money: 800, ct: 8, t: 6, ctAlive: 1, tAlive: 5, round: 1, winner: 0, kills: 0, bloom: NO_BLOOM, seen: SEES_ALL };

function sampler() {
  const one = createHudSampler();
  Object.assign(one.next, start);
  return { ...one, at(change = {}, moments = {}) { Object.assign(one.next, change); Object.assign(one.moments, moments); return one.sample(); } };
}

test('a tick without news is the same sample, and nothing in it changes later', () => {
  const hud = sampler(), first = hud.at();
  assert.equal(hud.at(), first);
  const second = hud.at({ ammo: 29 });
  assert.notEqual(second, first);
  assert.deepEqual([first.ammo, second.ammo], [30, 29]);
  assert.throws(() => { second.ammo = 1; });
  // Odd values from settings are kept in what a take may hold.
  assert.deepEqual([hud.at({ money: NaN, armor: 400 }).money, hud.at().armor], [0, 100]);
});

test('a take keeps the HUD through its file: only what changed, tick by tick', () => {
  const hud = sampler(), recorder = createRecorder({ mapId: 'local-mirage', tickRate: 128, keepText: true });
  const capture = (sample, markers = []) => recorder.capture(pose, markers, { hud: sample, weapon: 20 });
  capture(hud.at());
  capture(hud.at());
  capture(hud.at({ holds: HOLD_BITS.jumpbug }, { takeoff: { speed: 251 } }), ['jumpbug']);
  capture(hud.at({ ammo: 29, holds: HOLD_BITS.jumpbug | SURFING }));
  capture(hud.at({ holds: HOLD_BITS.edgejump, money: 1100 }, { paid: { delta: 300 }, jump: { headline: 'LJ 248 u', detail: 'PRE 276', isNewPb: true } }));
  capture(hud.at({}, { paid: { delta: 300 } }));
  const take = recorder.finish();
  assert.deepEqual(take.hud.rows.map(([tick, row]) => [tick, Object.keys(row).length]), [[0, 18], [2, 2], [3, 2], [4, 4], [5, 1]]);
  const text = createTakeTextCache({}).text(take, { trimIn: 0 });
  const back = parseReplay(text, ['local-mirage']);
  assert.deepEqual(back.hud, take.hud);
  assert.equal(hudAt(back, 1.9).holds, 0);
  assert.equal(hudAt(back, 2).takeoff, 251);
  assert.deepEqual(hudAt(back, 4.5).jump, ['LJ 248 u', 'PRE 276', 1]);
  // The same amount twice is two payments.
  assert.deepEqual([hudAt(back, 4).paidTick, hudAt(back, 5).paidTick], [4, 5]);
  assert.equal(shotTickBefore(back, 4, 3), 3);
  assert.equal(shotTickBefore(back, 5, 1), -1);
  assert.equal(usesEdgeJump(back), true);
});

test('a bind is lit while it is held, and shines after what it is for', () => {
  const hud = sampler(), recorder = createRecorder({ mapId: 'local-mirage', tickRate: 128 });
  for (let tick = 0; tick < 200; tick++) {
    recorder.capture(pose, tick === 20 ? ['jumpbug'] : [], { hud: hud.at({ holds: (tick >= 10 && tick < 40 ? HOLD_BITS.jumpbug : 0) | (tick >= 100 && tick < 110 ? HOLD_BITS.pixelSurf | SURFING : 0) }) });
  }
  const take = recorder.finish();
  assert.deepEqual(holdsAt(take, 9), { held: 0, hit: 0 });
  assert.deepEqual(holdsAt(take, 12.5), { held: HOLD_BITS.jumpbug, hit: 0 });
  assert.deepEqual(holdsAt(take, 20), { held: HOLD_BITS.jumpbug, hit: HOLD_BITS.jumpbug });
  assert.deepEqual(holdsAt(take, 60), { held: 0, hit: HOLD_BITS.jumpbug });
  assert.deepEqual(holdsAt(take, 95), { held: 0, hit: 0 });
  assert.deepEqual(holdsAt(take, 105), { held: HOLD_BITS.pixelSurf, hit: HOLD_BITS.pixelSurf });
  assert.deepEqual(holdsAt(take, 120), { held: 0, hit: HOLD_BITS.pixelSurf });
  assert.deepEqual(holdsAt(take, 170), { held: 0, hit: 0 });
  assert.equal(usesEdgeJump(take), false);
  assert.equal(eventAge(take, 'edgebug', 50), Infinity);
});

test('the radar knows when it lost an enemy', () => {
  const hud = sampler(), log = createHudLog();
  for (const [tick, seen] of [[0, 0], [10, 3], [20, 2], [30, 3], [31, 0]]) log.add(tick, hud.at({ seen }));
  const take = { hud: log.finish(), frames: [], tickRate: 128 };
  assert.deepEqual(hudAt(take, 25).seenTicks.slice(0, 3), [19, -1, -1]);
  assert.deepEqual(hudAt(take, 40).seenTicks.slice(0, 3), [30, 30, -1]);
});

test('a new round knows nothing of who was seen in the last one', () => {
  const hud = sampler(), recorder = createRecorder({ mapId: 'local-mirage', tickRate: 128 });
  for (let tick = 0; tick < 60; tick++) recorder.capture(pose, [], { hud: hud.at({ seen: tick < 30 ? 3 : 0 }, tick === 30 || tick === 50 ? { reset: {} } : {}) });
  const take = parseReplay(JSON.stringify(recorder.finish()), ['local-mirage']);
  assert.deepEqual(take.hud.rows.map(([tick]) => tick), [0, 30, 50]);
  assert.ok(hudAt(take, 29).seen === 3 && hudAt(take, 40).seenTicks.every(tick => tick === -1));
});

test('an old take has none, and a damaged one opens without', () => {
  const recorder = createRecorder({ mapId: 'local-mirage', tickRate: 128 });
  recorder.capture(pose);
  recorder.capture(pose);
  const old = recorder.finish();
  assert.equal('hud' in old, false);
  assert.equal(hudAt(old, 1), null);
  assert.equal(holdsAt(old, 1), null);
  const file = hud => parseReplay(JSON.stringify({ ...old, hud }), ['local-mirage']).hud;
  assert.deepEqual(file({ version: 1, rows: [[0, start]] }), { version: 1, rows: [[0, start]] });
  for (const bad of [null, 3, { version: 2, rows: [[0, start]] }, { version: 1, rows: [] }, { version: 1, rows: [[0, { ammo: 3 }]] }, { version: 1, rows: [[0, start], [0, { ammo: 3 }]] },
    { version: 1, rows: [[0, start], [2, { ammo: 3 }]] }, { version: 1, rows: [[0, { ...start, ammo: 'x' }]] }, { version: 1, rows: [[0, start], [1, { jump: ['a', 'b'.repeat(500), 0] }]] },
    { version: 1, rows: [[0, start], [1, { paid: 1.5 }]] }, { version: 1, rows: [[0, start], [1, null]] }]) assert.equal(file(bad), undefined, JSON.stringify(bad)?.slice(0, 60));
  assert.equal(normalizeHudLog({ version: 1, rows: [[0, { ...start, extra: 5 }]] }, 2).rows[0][1].extra, undefined);
});

test('the last seconds kept for a clip bring their HUD along', () => {
  const hud = sampler(), player = createPlayer({ x: 0, y: 0, z: 0, yaw: 0 }), loadout = { ...createPracticeLoadout(), bots: [], health: 100 };
  const live = { player, crouchView: createCrouchView(player), recoil: { pitch: 0, yaw: 0, cameraYaw: 0, weapon: 0 }, loadout, practiceBots: false, skin: null, csTurn: null, sway: [0, 0], scopeLevel: 0, keys: 0, grenades: [], boost: null };
  const clip = createRollingClip({ seconds: 1, tickRate: 128 });
  for (let tick = 0; tick < 200; tick++) clip.push(tick, { ...live, hud: hud.at({ ammo: 200 - tick }) });
  const recorder = createRecorder({ mapId: 'local-mirage', tickRate: 128 });
  clip.copyTo(recorder);
  const take = recorder.finish();
  assert.equal(take.frames.length, 128);
  assert.deepEqual([hudAt(take, 0).ammo, hudAt(take, 127).ammo], [128, 1]);
  assert.equal(createSampleStore(1).take({ ...live, hud: undefined }).combat.hud, undefined);
});
