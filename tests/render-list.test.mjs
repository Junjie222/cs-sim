import assert from 'node:assert/strict';
import test from 'node:test';
import { joinAudio } from '../src/export-effects.mjs';
import { progressText } from '../src/export-spec.mjs';
import { createFilmHistory } from '../src/film-history.mjs';
import { moveRow, renderEach, rowSeconds, rowText } from '../src/render-list.mjs';
import { JOINT_ORDER, JOINTS, jointOf, packRows, readRows, takeFilesOf } from '../src/render-rows.mjs';

const row = (name, start = 0, end = 4) => ({ name, span: { start, end }, settings: { speed: 0.5, width: 1920, height: 1080, fps: 60, format: 'mp4' } });

test('rows say how long their video is, and move up and down', () => {
  assert.equal(rowSeconds(row('a', 1, 4)), 6);
  assert.equal(rowText(row('a'), seconds => `0:0${seconds}`), '0:08 · 1920×1080 · 60 fps · MP4 video');
  const rows = ['a', 'b', 'c'];
  assert.deepEqual(moveRow(rows, 2, -1), ['a', 'c', 'b']);
  assert.equal(moveRow(rows, 0, -1), rows);
});
test('one film that fails does not stop the others; a cancel does', async () => {
  const rows = ['a', 'b', 'c'].map(name => row(name));
  const told = [];
  const signal = { aborted: false };
  const result = await renderEach(rows, { signal, progress: state => told.push(state), async render({ name }, { progress }) {
    progress({ frame: 1, frames: 2 });
    if (name === 'b') throw new Error('No room.');
    return { saved: `${name}.mp4` };
  } });
  assert.deepEqual([result.saved, result.failed.map(({ row, error }) => [row.name, error.message]), result.canceled], [['a.mp4', 'c.mp4'], [['b', 'No room.']], false]);
  assert.deepEqual(result.done, [rows[0], rows[2]]);
  assert.match(progressText(told[1], String), /^Video 2 of 3 · Frame 1 of 2/);
  const stopped = await renderEach(rows, { signal, async render({ name }) { if (name === 'b') { signal.aborted = true; throw new Error('stop'); } return { saved: name }; } });
  assert.deepEqual([stopped.saved, stopped.canceled], [['a'], true]);
});
test('sounds are joined where their part starts, and a silent part stays silent', () => {
  const buffer = ({ length, numberOfChannels, sampleRate }) => { const data = Array.from({ length: numberOfChannels }, () => new Float32Array(length)); return { length, numberOfChannels, sampleRate, getChannelData: c => data[c] }; };
  const ones = seconds => { const made = buffer({ length: seconds * 100, numberOfChannels: 2, sampleRate: 100 }); made.getChannelData(0).fill(1); return made; };
  const joined = joinAudio([{ audio: ones(1), at: 0 }, { audio: null, at: 1 }, { audio: ones(2), at: 2 }], 3.5, buffer);
  assert.equal(joined.length, 350);
  assert.deepEqual([50, 150, 250, 349].map(i => joined.getChannelData(0)[i]), [1, 0, 1, 1]);
  assert.equal(joinAudio([{ audio: null, at: 0 }], 1, buffer), null);
});
test('a film put away comes back with its history', () => {
  const history = createFilmHistory('a');
  history.apply('One', 'b');
  history.apply('Two', 'c');
  history.undo();
  const back = history.keep();
  history.reset('other');
  history.apply('Else', 'x');
  back();
  assert.equal(history.film, 'b');
  assert.deepEqual([history.undoLabel, history.redoLabel], ['One', 'Two']);
});

const kept = (more = {}) => ({ name: 'Ace', ref: { key: 'local-mirage-27s-1a2b3c4d', map: 'local-mirage', frames: 3457 }, edit: { trimIn: 1 }, span: { start: 1, end: 4 },
  settings: { speed: 1, width: 1920, height: 1080, fps: 60, format: 'mp4', quality: 'high', layers: ['matte'], blend: { samples: 8, shutter: 0.5 }, supersample: 1, fadeIn: 0.5, fadeOut: 0, depthFar: 60, centerShutter: false, jump: true, hud: { place: 'lower', size: 1.5, plain: true }, speedo: true, caption: { text: '', place: 'lower-left', timing: 'clip' } }, camera: 'pov', ...more });
test('every way two films can meet is offered, the plain ones first', () => {
  assert.deepEqual(JOINT_ORDER.map(id => JOINTS[id].name), ['Cut', 'Through black', 'Slowly through black', 'White flash']);
  assert.equal(JOINT_ORDER.length, Object.keys(JOINTS).length);
});
test('the list comes back as it was, without the takes themselves', () => {
  const back = readRows(packRows([{ ...kept(), id: 4, take: { frames: [] } }], 'flash'));
  assert.equal(back.joint, 'flash');
  assert.deepEqual(JSON.parse(JSON.stringify(back.rows)), [JSON.parse(JSON.stringify(kept()))]);
});
test('a list that was damaged gives what can still be used', () => {
  assert.deepEqual(readRows('{"rows":['), { joint: '0', rows: [] });
  assert.deepEqual(readRows(null).rows, []);
  const rows = readRows(JSON.stringify({ joint: 'spin', rows: [null, kept({ span: { start: 4, end: 1 } }), kept({ ref: { key: '../x' } }), kept({ settings: { width: 1e9, fps: 'x', blend: 3 }, camera: 'moon' })] }));
  assert.equal(rows.joint, '0');
  assert.equal(rows.rows.length, 1);
  const [{ settings, camera }] = rows.rows;
  assert.deepEqual([settings.width, settings.fps, settings.speed, settings.blend.samples, settings.format, camera], [7680, 60, 1, 1, 'mp4', undefined]);
});
test('a row finds its take under Recent takes first, then any take as long on its map', () => {
  const { ref } = kept();
  const files = [{ id: 1, name: 'my ace', mapId: 'local-mirage', frames: 3457 }, { id: 2, name: ref.key, recent: true, mapId: 'local-mirage', frames: 3457 }, { id: 3, name: 'other', mapId: 'local-dust2', frames: 3457 }, { id: 4, valid: false, mapId: 'local-mirage', frames: 3457 }];
  assert.deepEqual(takeFilesOf(ref, files).map(file => file.id), [2, 1]);
  assert.deepEqual(takeFilesOf(ref, files.slice(2)), []);
});
test('films meet with a cut, through black, or in a white flash that leaves the sound', () => {
  assert.deepEqual(jointOf('0'), { name: 'Cut' });
  assert.deepEqual([jointOf('flash').color, jointOf('flash').sound, jointOf('0.5').fall], ['#ffffff', false, 0.25]);
  assert.equal(jointOf('nothing').name, 'Cut');
});
