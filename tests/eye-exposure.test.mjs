import assert from 'node:assert/strict';
import test from 'node:test';
import { gzipSync } from 'node:zlib';
import { createEyeGrid, createFilmEye, createLiveEye, createReviewEye, eyeRatio, readEyeGrid, stepExposure, takeEye } from '../src/eye-exposure.mjs';
import { createRecorder, parseReplay } from '../src/replay.mjs';
import { CS_FOG, setWorldFog } from '../src/map-fog.mjs';

const near = (actual, expected, within = 1e-6) => assert.ok(Math.abs(actual - expected) <= within, `${actual} is not ${expected}`);
const PITCHES = [55, 0, -55], YAWS = 4, UNIT = 0.0254;
// Two rooms along Source x, 100 units each: the first asks for 0.8 everywhere, the second for 1.3.
const cells = row => Uint8Array.from(row.flatMap(value => Array(PITCHES.length * YAWS).fill(value)));
const part = (row, over = {}) => ({ size: [row.length, 1, 1], origin: [0, 0, 0], step: [100, 100, 100], data: cells(row), ...over });
const grid = (fine, coarse = null, over = {}) => createEyeGrid({ low: 0.8, high: 1.3, rate: 0.1, steps: 20, pitches: PITCHES, yaws: YAWS, fine, coarse, base: 1, ...over });
const at = (to, x, yaw = 0, pitch = 0) => to.target(50 * UNIT, 50 * UNIT, x * UNIT, yaw * Math.PI / 180 + Math.PI, -pitch * Math.PI / 180);

test('a place asks for what its cells hold, in between in equal ratios', () => {
  const to = grid(part([1, 21]));
  near(at(to, 50), 0.8);
  near(at(to, 150), 1.3);
  near(at(to, 100), Math.sqrt(0.8 * 1.3));
  near(at(to, -500), 0.8, 1e-6);
});

test('the direction counts: yaw goes round from the Source x axis, pitch is down', () => {
  const data = new Uint8Array(PITCHES.length * YAWS).fill(1);
  data[1 * YAWS + 1] = 21; // level, along +y
  data[0 * YAWS + 2] = 21; // 55 degrees down, along -x
  const to = grid(part([1], { data }));
  near(at(to, 50, 90), 1.3);
  near(at(to, 50, 0), 0.8);
  near(at(to, 50, 450), 1.3);
  near(at(to, 50, 45), Math.sqrt(0.8 * 1.3));
  near(at(to, 50, 180, 55), 1.3);
  near(at(to, 50, 180, 89), 1.3);
  near(at(to, 50, 180, -55), 0.8);
});

test('where no cell knows an answer the wider grid has it, then the fixed exposure of the map', () => {
  near(at(grid(part([0, 21])), 50), 1);
  near(at(grid(part([0, 21]), part([11])), 50), Math.sqrt(0.8 * 1.3));
  near(at(grid(null, part([21])), 50), 1.3);
  // No step where the answers run out.
  const to = grid(part([0, 21]));
  for (let x = 40; x < 160; x++) assert.ok(Math.abs(at(to, x + 1) - at(to, x)) < 0.02);
});

test('the eye opens slowly and closes fast, as the game has it', () => {
  // SetTonemapRate .1 is a fifth of the way a second.
  let value = 0.8;
  for (let i = 0; i < 128 * 5; i++) value = stepExposure(value, 1.3, 0.1, 1 / 128);
  near(value, 1.3 - 0.5 * Math.exp(-1), 2e-3);
  let closing = 1.3;
  for (let i = 0; i < 128; i++) closing = stepExposure(closing, 0.8, 0.1, 1 / 128);
  assert.ok(closing < 0.93 && closing > 0.8, `${closing}`);
  // Never past the goal, however fast the map asks for.
  near(stepExposure(0.5, 1, 100, 1 / 128), 0.5 + 0.5 / 64);
});

const to = grid(part([1, 21]));
const frame = x => ({ x: 50 * UNIT, y: 0, z: x * UNIT, eyeY: 50 * UNIT, yaw: Math.PI, pitch: 0 });
// Walks from the one room to the other and stands there.
const walk = Array.from({ length: 1200 }, (_, i) => frame(Math.min(150, 20 + i)));

test('a take shows what the running game showed, from whichever side it is reached', () => {
  const live = createLiveEye(), shown = [];
  live.step(to, walk[0].x, walk[0].eyeY, walk[0].z, walk[0].yaw, 0, 1 / 128);
  const eyeExposure = live.value;
  for (const [i, row] of walk.entries()) {
    shown.push(live.at(to, row.x, row.eyeY, row.z, row.yaw, 0, 1));
    if (i < walk.length - 1) live.step(to, row.x, row.eyeY, row.z, row.yaw, 0, 1 / 128);
  }
  const take = { frames: walk, tickRate: 128, eyeExposure }, again = { ...take };
  const backwards = shown.map((_, i) => takeEye(to, again, (shown.length - 1 - i) / 128)).reverse();
  for (const [i, value] of shown.entries()) {
    near(takeEye(to, take, i / 128), value, 1e-6);
    near(backwards[i], value, 1e-6);
  }
  assert.ok(shown.at(-1) > 1.1 && shown[200] < 0.95, 'and it takes its time');
  near(takeEye(to, take, 300.5 / 128), (shown[300] + shown[301]) / 2, 1e-6);
});

test('a teleport or a respawn is a new place the eye is used to at once', () => {
  const frames = [...Array(100).fill(frame(20)), ...Array(100).fill({ ...frame(150), y: 5, eyeY: 50 * UNIT })];
  near(takeEye(to, { frames, tickRate: 128, eyeExposure: 0.8 }, 100 / 128), 1.3, 1e-6);
  const live = createLiveEye();
  live.step(to, 0, 0, 0, Math.PI, 0, 1 / 128);
  near(live.at(to, 50 * UNIT, 50 * UNIT, 150 * UNIT, Math.PI, 0, 0), 1.3);
  assert.equal(live.at(undefined, 0, 0, 0, 0, 0, 1), undefined);
});

test('older takes and maps without a grid keep the fixed exposure', () => {
  assert.equal(takeEye(to, { frames: walk, tickRate: 128 }, 1), undefined);
  assert.equal(takeEye(undefined, { frames: walk, tickRate: 128, eyeExposure: 1 }, 1), undefined);
  assert.equal(eyeRatio(undefined, 1.02), 1);
  near(eyeRatio(1.3, 1.02), 1.3 / 1.02, 2e-3);
});

test('a recorder keeps the exposure its first tick was drawn at', () => {
  let value = 0.9;
  const recorder = createRecorder({ mapId: 'm', tickRate: 128, readEyeExposure: () => value });
  const pose = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, yaw: 0, pitch: 0, grounded: true, crouched: false };
  recorder.capture(pose);
  value = 1.2;
  recorder.capture(pose);
  const take = recorder.finish();
  assert.equal(take.eyeExposure, 0.9);
  assert.equal(parseReplay(JSON.stringify(take), ['m']).eyeExposure, 0.9);
  assert.equal(parseReplay(JSON.stringify({ ...take, eyeExposure: 'bright' }), ['m']).eyeExposure, undefined);
  const plain = createRecorder({ mapId: 'm', tickRate: 128, readEyeExposure: () => undefined });
  plain.capture(pose);
  assert.equal('eyeExposure' in plain.finish(), false);
});

// A camera flying from the one room to the other, cutting to the first at 6 s.
const flying = seconds => ({ mode: 'free', cut: seconds < 6 ? 0 : 1000, override: { ...frame(seconds < 6 ? Math.min(150, 20 + seconds * 60) : 20), y: 50 * UNIT } });
const never = () => false;

test('a film camera is as bright at a second whichever way the second is reached', () => {
  const film = {}, ask = (eye, seconds) => eye(to, { film, choice: flying(seconds), seconds, cameraAt: flying, playerAt: () => 1, cutBetween: never });
  const forwards = createFilmEye(), jumping = createFilmEye(), values = [];
  for (let seconds = 0; seconds < 8; seconds += 1 / 60) values.push(ask(forwards, seconds));
  for (const i of [470, 3, 200, 100, 355, 201]) near(ask(jumping, i / 60), values[i], 1e-9);
  for (let i = 1; i < 6 * 60 - 1; i++) assert.ok(Math.abs(values[i] - values[i - 1]) < 0.004, `a step at ${i}`);
  assert.ok(values[150] < at(to, 150) - 0.1, 'it lags behind the place');
  near(values[6 * 60 + 1], 0.8, 1e-6);
});

test('gliding out of a camera into first person ends at the player\'s own eye without a step', () => {
  const film = {}, choose = seconds => seconds < 2 ? { cut: 0, override: { ...frame(20), y: 50 * UNIT } } : { cut: 0, override: undefined };
  const eye = createFilmEye(), values = [];
  for (let seconds = 0; seconds < 6; seconds += 1 / 64) values.push(eye(to, { film, choice: choose(seconds), seconds, cameraAt: choose, playerAt: () => 1.2, cutBetween: never }));
  near(values[64], 0.8, 1e-6);
  near(values.at(-1), 1.2, 1e-3);
  for (let i = 1; i < values.length; i++) assert.ok(Math.abs(values[i] - values[i - 1]) < 0.03, `a step at ${i}`);
});

test('the open take is seen by the player\'s eye, a film camera\'s or one that hangs in the air', () => {
  const take = { frames: walk, tickRate: 128, eyeExposure: 0.8 };
  const editor = { film: {}, clock: { cutBetween: never, takeAt: seconds => seconds }, cameraFor: flying };
  let open = take, map = to;
  const eye = createReviewEye({ grid: () => map, take: () => open, editor: () => editor }), pose = { replayTime: 3, cameraTime: 3 };
  near(eye.exposure(pose, { mode: 'pov' }), takeEye(to, take, 3));
  near(eye.exposure(pose, { mode: 'free', override: flying(3).override }), 1.3);
  assert.ok(eye.exposure(pose, flying(3)) < 1.25);
  near(eye.exposure(pose, { ...flying(3), shot: { split: {} } }), 1.3);
  open = { ...take, eyeExposure: undefined };
  assert.equal(eye.exposure(pose, flying(3)), undefined);
  open = take; map = undefined;
  assert.equal(eye.exposure(pose, { mode: 'pov' }), undefined);
});

test('the grid of a pack is unpacked, and anything that does not fit is left out', async () => {
  const packed = { size: [2, 1, 1], origin: [0, 0, 0], step: [100, 100, 100], targets: gzipSync(cells([1, 21])).toString('base64') };
  const eye = { low: 0.8, high: 1.3, rate: 0.1, steps: 20, pitches: PITCHES, yaws: YAWS, fine: packed, coarse: packed };
  near(at(await readEyeGrid({ eye }, 1), 150), 1.3);
  near(at(await readEyeGrid({ eye: { ...eye, fine: undefined } }, 1), 150), 1.3);
  assert.equal(await readEyeGrid({}, 1), undefined);
  for (const bad of [{ low: 2 }, { yaws: 5 }, { steps: 0 }, { pitches: [0] }]) assert.equal(await readEyeGrid({ eye: { ...eye, ...bad } }, 1), undefined);
});

test('Source 1 fog keeps its colour on screen whatever the exposure', () => {
  const values = new Float32Array(CS_FOG.length).fill(1);
  setWorldFog(values, 1.25);
  near(CS_FOG[12], 0.8, 1e-6);
  near(CS_FOG[11], 1);
  setWorldFog(values);
  near(CS_FOG[12], 1);
  setWorldFog(null);
});
