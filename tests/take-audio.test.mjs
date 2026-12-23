import assert from 'node:assert/strict';
import test from 'node:test';
import { clipTimeMap, createCueSounds, cuesBetween, exportCueTimes, mixTakeAudio, takeSoundCues } from '../src/take-audio.mjs';

const frame = (fields = {}) => ({ weapon: 0, shot: false, reloading: false, ...fields });
const take = frames => ({ tickRate: 128, frames });

test('take sound cues follow shots, reloads, equips and scope changes', () => {
  const cues = takeSoundCues(take([
    frame(),
    frame({ shot: true }),
    frame(),
    frame({ shot: true }),
    frame({ reloading: true }),
    frame({ reloading: true }),
    frame(),
    frame({ weapon: 43, equip: true }),
    frame({ weapon: 43, scoped: true }),
    frame({ weapon: 43, scoped: true, scopeLevel: 2 }),
    frame({ weapon: 43, shot: true }),
    frame({ weapon: 12, secondaryShot: true, shot: true }),
  ]));
  assert.deepEqual(cues.map(({ action, slot, index }) => [action, slot, index]), [
    ['fire', 0, 0], ['fire', 0, 1], ['reload', 0, 0],
    ['equip', 43, 0], ['zoomIn', 43, 0], ['zoomIn', 43, 1], ['zoomOut', 43, 0], ['fire', 43, 0],
    ['equip', 12, 0], ['secondary', 12, 0],
  ]);
  assert.equal(cues[0].t, 1 / 128);
});

test('a weapon swap while scoped plays the unzoom of the old weapon', () => {
  const cues = takeSoundCues(take([frame({ weapon: 43, scoped: true }), frame({ weapon: 0 })]));
  assert.deepEqual(cues.map(({ action, slot }) => [action, slot]), [['zoomOut', 43], ['equip', 0]]);
});

test('the first frame never plays a sound', () => {
  assert.deepEqual(takeSoundCues(take([frame({ shot: true, reloading: true, equip: true })])), []);
  assert.deepEqual(takeSoundCues({ tickRate: 128, frames: [] }), []);
});

test('cuesBetween returns the cues in a half-open playback step', () => {
  const cues = [0.1, 0.2, 0.2, 0.5].map(t => ({ t }));
  assert.deepEqual(cuesBetween(cues, 0.1, 0.2).map(cue => cue.t), [0.2, 0.2]);
  assert.deepEqual(cuesBetween(cues, 0, 0.1).map(cue => cue.t), [0.1]);
  assert.deepEqual(cuesBetween(cues, 0.2, 0.2), []);
  assert.deepEqual(cuesBetween(cues, 0.5, 0.4), []);
});

test('export cue times follow the in mark and slow motion', () => {
  const cues = [{ t: 0.5 }, { t: 2 }, { t: 3 }, { t: 4.5 }].map((cue, index) => ({ ...cue, index }));
  const placed = exportCueTimes(cues, 2.5, 4, 0.5);
  // A sound that began before the in mark plays from its middle.
  assert.deepEqual(placed.map(({ cue, at, offset }) => [cue.t, at, offset]), [[0.5, 0, 2], [2, 0, 0.5], [3, 1, 0]]);
  // Sounds from more than three seconds before the in mark are already over.
  assert.equal(exportCueTimes(cues, 4, 5).some(({ cue }) => cue.t === 0.5), false);
});

test('a sound from before the in mark goes on where it was, at the speed of the clip', async t => {
  const starts = [], mixed = new Float32Array([0.5, -0.8, 1.2, -3]);
  const node = () => ({ connect: next => next, gain: { value: 1 }, playbackRate: { value: 1 }, start: (at, from) => starts.push([at, from]),
    ...Object.fromEntries(['threshold', 'knee', 'ratio', 'attack', 'release'].map(name => [name, { value: 0 }])) });
  globalThis.OfflineAudioContext = class { createDynamicsCompressor = node; createGain = node; createBufferSource = node; startRendering = () => ({ numberOfChannels: 1, getChannelData: () => mixed }); };
  t.after(() => { delete globalThis.OfflineAudioContext; });
  const placed = [{ cue: { t: 1 }, at: 0, offset: 1 }], clip = rate => () => ({ buffer: { duration: 3 }, rate });
  const [quiet, low, loud, wild] = (await mixTakeAudio(placed, 1, clip(1))).getChannelData(0);
  assert.deepEqual([quiet, low], [0.5, Math.fround(-0.8)], 'what is not too loud is left alone');
  assert.ok(loud > 0.9 && loud < 1 && wild < -0.9 && wild > -1);
  await mixTakeAudio(placed, 2, clip(0.5), { speed: 0.5 });
  // Slow motion that keeps the pitch: a second of the take is two of the clip.
  await mixTakeAudio(placed, 2, clip(1), { speed: 0.5 });
  assert.deepEqual(starts, [[0, 1], [0, 1], [0, 2]]);
});

test('the export time map stretches the clip by its slow motion and places sounds on it', () => {
  const normal = clipTimeMap(2, 6);
  assert.equal(normal.duration, 4);
  assert.equal(normal.replayTimeAt(1.5), 3.5);
  assert.equal(normal.replayTimeAt(99), 6, 'never past the out mark');
  assert.equal(normal.replayTimeAt(-1), 2);
  const slow = clipTimeMap(2, 6, 0.25);
  assert.equal(slow.duration, 16);
  assert.equal(slow.replayTimeAt(4), 3);
  assert.equal(slow.outputTimeAt(3), 4);
  const cues = [{ t: 3, slot: 0 }];
  assert.deepEqual(exportCueTimes(cues, 2, 6, slow).map(row => row.at), [4]);
  assert.deepEqual(exportCueTimes(cues, 2, 6, 0.25).map(row => row.at), [4]);
});

test('the clip time map reports its speed so weapon sounds can follow the timescale', async () => {
  const { clipTimeMap } = await import('../src/take-audio.mjs');
  assert.equal(clipTimeMap(2, 6, 0.25).speed, 0.25);
  assert.equal(clipTimeMap(2, 6).speed, 1);
});

test('the feet of the recorded player are heard in review and exports, merged with the weapons in time', () => {
  const step = (tick, type, data) => ({ tick, type, pos: [0, 0, 0], data });
  const recorded = { ...take([frame(), frame(), frame({ shot: true }), frame()]), takeEvents: { version: 1, rows: [
    step(1, 'step', { surface: 'wood', gain: 0.8, foot: 'left' }), step(1, 'step', { surface: 'wood', gain: 0.8, actor: 0 }),
    step(2, 'jump', { surface: 'wood', gain: 1 }), step(3, 'land', { surface: 'metal', gain: 0.6 }), step(3, 'shot', { actor: 0 })] } };
  assert.deepEqual(takeSoundCues(recorded).map(({ t, action, kind, surface, gain, index }) => [t * 128, action ?? kind, surface, gain, index]), [
    [1, 'step', 'wood', 0.8, 0], [2, 'fire', undefined, undefined, 0], [2, 'jump', 'wood', 1, 1], [3, 'land', 'metal', 0.6, 0]]);
});

test('a take from before the events gets its steps from the movement and the map', () => {
  const frames = Array.from({ length: 128 }, (_, i) => frame({ x: i * 6 / 128, y: 0, z: 1, vx: 6, vy: 0, vz: 0, grounded: true, crouched: false }));
  const surfaces = { cells: new Map([[0, [{ minX: 0, maxX: 8, minZ: 0, maxZ: 8, top: 0, area: 64, surface: 'wood' }]]]) };
  const cues = takeSoundCues(take(frames), { surfaces });
  assert.equal(cues.length, 2);
  assert.ok(cues.every(cue => cue.kind === 'step' && cue.surface === 'wood'));
  assert.ok(takeSoundCues(take(frames)).every(cue => cue.surface === 'concrete'), 'without the map they are on concrete');
});

test('each cue goes to the engine it belongs to, and the steps can be switched off', async () => {
  const calls = [];
  const sfx = { loadCueClips: async cues => { calls.push(['sfx load', cues.length]); }, playCue: (cue, weapon, speed) => calls.push(['sfx', weapon, speed]),
    clipForCue: (cue, weapon) => ({ weapon }) };
  const steps = { load: async cues => { calls.push(['steps load', cues.length]); }, play: (cue, volume, speed) => calls.push(['step', volume, speed]),
    clipFor: cue => ({ step: cue.surface }) };
  let on = true;
  const sounds = createCueSounds({ sfx, steps, weapon: slot => `gun ${slot}`, stepsOn: () => on, stepVolume: () => 0.5 });
  const cues = [{ t: 0, action: 'fire', slot: 3 }, { t: 0, kind: 'step', surface: 'wood', gain: 1 }];
  await sounds.load(cues);
  for (const cue of cues) sounds.play(cue, 0.25);
  assert.deepEqual(calls, [['sfx load', 1], ['steps load', 1], ['sfx', 'gun 3', 0.25], ['step', 0.5, 0.25]]);
  assert.deepEqual(cues.map(sounds.clipFor), [{ weapon: 'gun 3' }, { step: 'wood' }]);
  on = false;
  calls.length = 0;
  await sounds.load(cues);
  sounds.play(cues[1]);
  assert.deepEqual(calls, [['sfx load', 1]]);
  assert.equal(sounds.clipFor(cues[1]), null);
});

test('takes that recorded a rung every tenth of a second sound at the pace of the game, for each climber', () => {
  const rows = [];
  for (let tick = 10; tick < 266; tick += 14) for (const actor of [undefined, 2]) {
    rows.push({ tick, type: 'ladder', pos: [0, 1, 0], data: { surface: 'metal', gain: 0.8, ...(actor !== undefined && { actor }) } });
  }
  const recorded = structuredClone(rows);
  const old = { ...take(Array.from({ length: 300 }, () => frame())), takeEvents: { rows } };
  const own = takeSoundCues(old).filter(cue => cue.kind === 'ladder');
  assert.equal(rows.length, 38);
  assert.ok(own.length >= 4 && own.length <= 5, `${own.length} rungs in two seconds`);
  for (let i = 1; i < own.length; i++) assert.ok(own[i].t - own[i - 1].t >= 0.44, `${own[i].t - own[i - 1].t}`);
  const world = takeSoundCues(old, { world: {} });
  assert.equal(world.filter(cue => cue.kind === 'ladder' && !cue.world).length, own.length);
  const bot = world.filter(cue => cue.world && cue.kind === 'ladder');
  assert.equal(bot.length, own.length, 'a bot on a ladder keeps the same pace');
  assert.deepEqual(rows, recorded);
});
