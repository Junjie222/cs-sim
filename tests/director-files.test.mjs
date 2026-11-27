import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { saveDirectorPair, saveDirectorThumbnail, sidecarFor } from '../src/director-files.cjs';
import { createStandaloneDirectorProject } from '../src/director.mjs';
import { createRecorder } from '../src/replay.mjs';

async function fixture(t) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'source-handoff-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return { directory, project: path.join(directory, 'Run.mvmcine') };
}

function capture(x) {
  const sceneSha256 = 'b'.repeat(64), mapId = 'local-skirmish-a';
  const recorder = createRecorder({ mapId, sceneSha256, tickRate: 128 });
  const pose = { x, y: 0, z: 3, vx: 0, vy: 0, vz: 1, pitch: 0, yaw: 0, grounded: true, crouched: false };
  recorder.capture(pose); recorder.capture({ ...pose, z: 3.01 });
  const replay = recorder.finish(), take = JSON.stringify(replay);
  const text = createStandaloneDirectorProject({ replay, startMs: 0, demoSha256: createHash('sha256').update(take).digest('hex'),
    sourceScene: { MapId: mapId, MapCode: 'Skirmish_A', SceneSha256: sceneSha256 } });
  return { take, projectBytesFor(candidate) {
    const project = JSON.parse(text);
    project.Demo.PathHint = sidecarFor(candidate);
    return Buffer.from(JSON.stringify(project));
  } };
}

test('a sidecar collision preserves the existing take and publishes no project', async t => {
  const { directory, project } = await fixture(t), recording = capture(1);
  await writeFile(sidecarFor(project), 'existing take');
  await assert.rejects(saveDirectorPair(project, recording.take, recording.projectBytesFor), { code: 'EEXIST' });
  assert.deepEqual(await readdir(directory), ['Run.take.json']);
  assert.equal(await readFile(sidecarFor(project), 'utf8'), 'existing take');
});

test('a project collision rolls back the new sidecar and preserves the original project', async t => {
  const { directory, project } = await fixture(t), recording = capture(2);
  await writeFile(project, 'existing project');
  await assert.rejects(saveDirectorPair(project, recording.take, recording.projectBytesFor), { code: 'EEXIST' });
  assert.deepEqual(await readdir(directory), ['Run.mvmcine']);
  assert.equal(await readFile(project, 'utf8'), 'existing project');
  const retry = await saveDirectorPair(project, recording.take, recording.projectBytesFor, true);
  assert.equal(path.basename(retry), 'Run 2.mvmcine');
  assert.equal(JSON.parse(await readFile(retry)).Demo.PathHint, sidecarFor(retry));
  assert.equal(await readFile(sidecarFor(retry), 'utf8'), recording.take);
});

test('two concurrent exports produce separate, fully matching project and take pairs', async t => {
  const { directory, project } = await fixture(t);
  const recordings = [capture(3), capture(4)];
  const outputs = await Promise.all(recordings.map(r => saveDirectorPair(project, r.take, r.projectBytesFor, true)));
  assert.equal(new Set(outputs).size, 2);
  assert.equal((await readdir(directory)).length, 4);
  for (const [i, file] of outputs.entries()) {
    const project = JSON.parse(await readFile(file));
    const bytes = await readFile(project.Demo.PathHint);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), project.Demo.Sha256);
    assert.equal(bytes.toString(), recordings[i].take);
  }
});

test('a staging failure leaves both destination names available', async t => {
  const { directory, project } = await fixture(t);
  await assert.rejects(saveDirectorPair(project, {}, () => Buffer.from('staged project')));
  assert.deepEqual(await readdir(directory), []);
});

test('a thumbnail follows the final project name, preserves existing art and publishes no partial files', async t => {
  const { directory, project } = await fixture(t);
  await writeFile(project + '.png', 'previous artwork');
  const published = await saveDirectorPair(project, null, () => Buffer.from('project'), true);
  assert.equal(path.basename(published), 'Run 2.mvmcine');
  function frame() {
    const rgba = new Uint8Array(480 * 270 * 4);
    rgba.set([11, 22, 33, 255, 1, 2, 3, 255]);
    return rgba.buffer;
  }
  const encode = (pixels, size) => {
    assert.deepEqual(size, { width: 480, height: 270 });
    assert.deepEqual([...pixels.subarray(0, 8)], [33, 22, 11, 255, 3, 2, 1, 255]);
    return Buffer.from('encoded thumbnail');
  };
  assert.equal(await saveDirectorThumbnail(published, frame(), encode), true);
  assert.equal(await saveDirectorThumbnail(published, frame(), () => Buffer.from('different thumbnail')), false);
  assert.equal(await readFile(published + '.png', 'utf8'), 'encoded thumbnail');
  assert.equal(await readFile(project + '.png', 'utf8'), 'previous artwork');
  assert.deepEqual((await readdir(directory)).sort(), ['Run 2.mvmcine', 'Run 2.mvmcine.png', 'Run.mvmcine.png']);
});

test('invalid or blank thumbnail data never reaches the native encoder', async t => {
  const { directory, project } = await fixture(t);
  for (const data of [undefined, 'filename.png', new ArrayBuffer(200), new ArrayBuffer(480 * 270 * 4)]) {
    assert.equal(await saveDirectorThumbnail(project, data, () => assert.fail('invalid frame')), false);
  }
  assert.deepEqual(await readdir(directory), []);
});
