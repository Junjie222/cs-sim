import assert from 'node:assert/strict';
import test from 'node:test';
import { createLivePose, finishFramePose, FRAME_KINDS, setFrameCamera } from '../src/frame-pose.mjs';
import { cameraWithRecoil, createRecoil } from '../src/recoil.mjs';
import { createRecorder, sampleReplay } from '../src/replay.mjs';
import { createViewmodelState } from '../src/viewmodel-motion.mjs';

const TICK = 1 / 128;
const settings = (fields = {}) => ({ agentCode: 'Wushu', viewmodelFov: 68, viewmodelOffset: [1, 2, 3], viewmodelMotion: [0, 1], leftHand: false,
  viewmodelResponse: { viewmodelRecoil: 1, viewmodelPresetpos: 0 }, takeViewmodel: null, botEsp: false, reviewBotEsp: true, reducedDistance: true,
  hideViewmodel: false, motionBlur: 0.4, routePreview: { route: 1 }, cameraPathPreview: { keys: [1] }, ...fields });

function take() {
  const rec = createRecorder({ mapId: 'haven', tickRate: 128 });
  for (let i = 0; i < 40; i++) {
    rec.capture({ x: i / 20, y: 0, z: 0, vx: 6.4, vy: 0, vz: 0, yaw: i / 100, pitch: 0, grounded: true, crouched: false }, [],
      { health: 100, weapon: 0, shot: i === 20, csTurn: [i / 1000, 0], bots: [[1, 0, i / 30, 0, 0, 100, i === 18]] });
  }
  return rec.finish();
}

test('review, a still and an export of the same moment differ only in what they must', () => {
  const replay = take();
  const at = 20.4 * TICK;
  const own = settings({ takeViewmodel: { viewmodelFov: 90, leftHand: true, ragdoll: { mass: 2 } }, hideViewmodel: true });
  const drawn = kind => finishFramePose(sampleReplay(replay, at), kind, own, { time: at });
  const review = drawn('review'), exported = drawn('export'), still = drawn('still');
  assert.deepEqual(still, exported);
  // The preview shows the path being edited and may redraw a moving sun's shadow late. Everything else is the picture.
  assert.equal(review.throttleSunShadow, true);
  assert.equal(exported.throttleSunShadow, false);
  assert.deepEqual(review.cameraPathPreview, { keys: [1] });
  assert.equal(exported.cameraPathPreview, undefined);
  assert.deepEqual({ ...review, throttleSunShadow: false, cameraPathPreview: undefined }, exported);

  assert.equal(exported.playback, true);
  assert.equal(exported.reducedDistance, false, 'the shorter live view distance is for live play');
  assert.equal(exported.viewmodelFov, 90, 'the take\'s own viewmodel wins');
  assert.equal(exported.leftHand, true);
  assert.deepEqual(exported.viewmodelOffset, [1, 2, 3], 'where it says nothing the settings hold');
  assert.equal(exported.viewmodelRecoil, 1);
  assert.equal(exported.hideViewmodel, true);
  assert.equal(exported.botEsp, true);
  assert.equal(exported.replayTime, at);
  assert.equal(exported.routePreview, undefined);
  assert.deepEqual(exported.mapProps, []);
  assert.equal(exported.agentCode, 'Wushu');
});

test('every kind of frame sets the same fields, so none can miss a new one', () => {
  const replay = take();
  const fields = kind => Object.keys(finishFramePose(sampleReplay(replay, 0.1), kind, settings(), { time: 0.1 })).sort();
  const shown = fields('review');
  assert.deepEqual(fields('export'), shown);
  assert.deepEqual(fields('still'), shown);
  // Only a take has a time, recorded props and kills to cue effects by.
  const recorded = shown.filter(field => field !== 'replayTime' && field !== 'mapProps' && field !== 'takeFx');
  assert.deepEqual(fields('live'), recorded);
  assert.deepEqual(fields('thumbnail'), recorded);
  assert.deepEqual(Object.keys(FRAME_KINDS), ['live', 'review', 'export', 'still', 'thumbnail']);
});

test('live play uses the live choices and ignores the ones of the take', () => {
  const pose = finishFramePose({ agentCode: 'Terra' }, 'live', settings({ takeViewmodel: { viewmodelFov: 90 }, hideViewmodel: true }), { cut: true });
  assert.equal(pose.agentCode, 'Terra');
  assert.equal(pose.viewmodelFov, 68);
  assert.equal(pose.hideViewmodel, false);
  assert.equal(pose.botEsp, false);
  assert.equal(pose.playback, false);
  assert.equal(pose.reducedDistance, true);
  assert.equal(pose.motionBlurReset, true);
  assert.deepEqual(pose.routePreview, { route: 1 });
  assert.equal(pose.cameraPathPreview, undefined);
  assert.equal(finishFramePose({}, 'live', settings(), { time: 3, cameraTime: 900.5 }).cameraTime, 900.5, 'the motion blur goes by the real clock');
});

test('a thumbnail is the map alone', () => {
  const pose = finishFramePose({ x: 1, weapon: 9, health: 0 }, 'thumbnail', settings());
  assert.deepEqual([pose.x, pose.weapon, pose.health, pose.hideViewmodel, pose.botEsp, pose.motionBlur, pose.motionBlurReset, pose.playback],
    [1, 0, 100, true, false, 0, true, true]);
});

test('the camera of the editor points any frame', () => {
  const pose = {}, override = { position: [1, 2, 3] };
  assert.equal(setFrameCamera(pose, { mode: 'free', override }), 'free');
  assert.equal(pose.cameraOverride, override);
});

/** A live game between two ticks. */
function live() {
  const player = { x: 0, y: 0, z: 0, vx: 4, vy: 0, vz: 0, yaw: 0, pitch: 0, grounded: true, crouched: false };
  const bot = (x, health = 100) => ({ x, y: 0, z: 0, yaw: 3, pitch: 0, health, alive: health > 0, shot: false });
  return { player, crouchView: { eyeY: 1.6, stanceBlend: 0, wallCorrectionX: 0.2, wallCorrectionZ: 0 }, recoil: createRecoil(), ladderYaw: undefined,
    loadout: { health: 100, weapon: 0, shot: false, reloading: false, bots: [bot(5), bot(8, 0)] }, practiceBots: false, skin: null, csTurn: null,
    sway: [0, 0], scopeLevel: 1, keys: 0, grenades: [], boost: null, equip: false, inspect: false, tracer: null };
}
const moment = fields => ({ previous: null, alpha: 1, running: true, renderTime: 10, shotAt: 9.99, reloadAt: -Infinity, equipAt: 4, inspectAt: -Infinity,
  deathAt: Infinity, secondaryShot: false, viewmodel: createViewmodelState(), cooking: false, cookAge: undefined, anim: null, tracers: [], impacts: [], ...fields });

test('a live frame lies between the last two ticks', () => {
  const game = live(), livePose = createLivePose(), viewmodel = createViewmodelState();
  const previous = livePose.remember(game, viewmodel, true);
  game.player.x = 1;
  game.sway[0] = 0.04;
  game.loadout.bots[0].x = 5.1;
  game.loadout.bots[0].yaw = -3; // the short way round, through pi
  viewmodel.bobBlend = 1;
  const base = () => cameraWithRecoil({ ...game.player, eyeY: 1.6, stanceBlend: 0, scopeLevel: 1 }, game.recoil);
  const pose = livePose.build(base(), game, moment({ previous, alpha: 0.25, viewmodel, tracers: [{ seconds: 9.9 }] }));
  assert.ok(Math.abs(pose.x - 0.45) < 1e-12, 'a quarter of the way, off the wall it leans on');
  assert.ok(Math.abs(pose.bobBlend - 0.25) < 1e-12);
  assert.ok(Math.abs(pose.sway[0] - 0.01) < 1e-12);
  assert.ok(Math.abs(pose.bots[0][0] - 5.025) < 1e-12);
  assert.ok(Math.abs(Math.abs(pose.bots[0][3]) - (3 + (2 * Math.PI - 6) / 4)) < 1e-9);
  assert.ok(Math.abs(pose.botVelocities[0][0] - 0.1 / TICK) < 1e-9, 'the speed of the whole tick');
  assert.equal(pose.botVelocities[1], null, 'a dead bot has none');
  assert.equal(pose.scopeLevel, 1, 'the first zoom step reaches the view, though a take only says scoped');
  assert.equal(pose.scoped, true);
  assert.equal(pose.shot, true);
  assert.ok(Math.abs(pose.tracers[0].age - 0.1) < 1e-9);
  assert.equal(pose.equipInterrupted, false);
  assert.equal(game.loadout.bots[0].x, 5.1, 'the game itself is not moved');

  const cut = livePose.build(base(), game, moment({ previous: null, alpha: 0.25, viewmodel }));
  assert.ok(Math.abs(cut.x - 1.2) < 1e-12, 'after a cut there is nothing to come from');
  assert.equal(cut.botVelocities, undefined);
  assert.equal(cut.bots[0][0], 5.1);
});

test('a paused game is drawn where it stands and finishes the weapon switch', () => {
  const game = live(), livePose = createLivePose(), viewmodel = createViewmodelState();
  const previous = livePose.remember(game, viewmodel, true);
  game.player.x = 1;
  const pose = livePose.build({ ...game.player, eyeY: 1.6, stanceBlend: 0 }, game, moment({ previous, running: false, deathAt: 9 }));
  assert.equal(pose.x, 1.2);
  assert.equal(pose.equipInterrupted, true);
  assert.equal(pose.deathAge, 1);
  assert.equal(pose.deathCrouched, false);
});
