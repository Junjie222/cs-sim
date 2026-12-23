import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import {
  adjustCameraFov, cameraForward, createFreeCamera, handheldOffset, normalizeCameraKeys,
  removeCameraKey, sampleCameraPath, stepFreeCamera, upsertCameraKey,
} from '../src/editor-camera.mjs';
import {
  applySceneLook, DEFAULT_LOOK, fogRange, gradeIsNeutral, LOOK_PRESETS, lookForPreset, normalizeLook, sceneLookIsNeutral,
} from '../src/editor-look.mjs';
import { bakeLighting } from '../src/local-scene.mjs';
import { normalizeTakeEdit, placeTrimMark } from '../src/take-edit.mjs';
import { createRecorder, parseReplay } from '../src/replay.mjs';
import { sizedVideoBitrate, videoBitrate, videoSize, VIDEO_SIZE_TARGETS } from '../src/video.mjs';

test('re-marking outside a saved selection honours the playhead and resets only the conflicting edge', () => {
  const mark = (edge, time, start, end) => placeTrimMark(edge, time, start, end, 29, 128);
  assert.deepEqual(mark('out', 2.5, 12, 12 + 1 / 128), { trimIn: 0, trimOut: 2.5 });
  assert.deepEqual(mark('in', 0.5, 0, 2.5), { trimIn: 0.5, trimOut: 2.5 });
  assert.deepEqual(mark('in', 15, 0.5, 2.5), { trimIn: 15, trimOut: 29 });
  assert.deepEqual(mark('out', 0, 15, 29), { trimIn: 0, trimOut: 1 / 128 });
  assert.deepEqual(mark('in', 29, 0, 1), { trimIn: 29 - 1 / 128, trimOut: 29 });
});

const close = (actual, expected, epsilon = 1e-6) =>
  assert.ok(Math.abs(actual - expected) <= epsilon, `${actual} should be within ${epsilon} of ${expected}`);

test('camera keys sort, snap and drop invalid rows', () => {
  const keys = normalizeCameraKeys([
    { t: 2, x: 1, y: 0, z: 0, yaw: 0, pitch: 0, fov: 90 },
    { t: 0, x: 0, y: 0, z: 0, yaw: 0, pitch: 0, fov: 90 },
    { t: NaN, x: 5 },
    { t: 2.0004, x: 9, y: 0, z: 0, yaw: 0, pitch: 0, fov: 500 },
  ]);
  assert.deepEqual(keys.map(key => key.t), [0, 2.0004]);
  assert.equal(keys[1].x, 9, 'the later of two keys within a millisecond wins');
  assert.equal(keys[1].fov, 150, 'field of view is clamped');
  const updated = upsertCameraKey(keys, { t: 2.005, x: 3, y: 0, z: 0, yaw: 0, pitch: 0, fov: 70 }, 0.01);
  assert.deepEqual(updated.map(key => [key.t, key.x]), [[0, 0], [2.005, 3]]);
  assert.deepEqual(removeCameraKey(updated, 0).map(key => key.t), [2.005]);
});

test('camera paths pass through every key and hold outside the keyed range', () => {
  const keys = normalizeCameraKeys([
    { t: 0, x: 0, y: 1, z: 0, yaw: 0, pitch: 0, fov: 90 },
    { t: 1, x: 10, y: 1, z: 0, yaw: 0, pitch: 0, fov: 60 },
    { t: 3, x: 10, y: 5, z: -10, yaw: 1, pitch: 0.2, fov: 60 },
  ]);
  for (const interpolation of ['smooth', 'linear', 'ease']) {
    for (const key of keys) {
      const pose = sampleCameraPath(keys, key.t, interpolation);
      close(pose.x, key.x);
      close(pose.z, key.z);
      close(pose.fov, key.fov);
    }
  }
  assert.equal(sampleCameraPath(keys, -1).x, 0);
  assert.equal(sampleCameraPath(keys, 9).z, -10);
  close(sampleCameraPath(keys, 0.5, 'linear').x, 5);
  // Smooth paths keep moving through a key; eased paths stop on it.
  const speedAround = (interpolation, t) => sampleCameraPath(keys, t + 0.01, interpolation).x - sampleCameraPath(keys, t - 0.01, interpolation).x;
  assert.ok(speedAround('smooth', 1) > 0.05);
  assert.ok(Math.abs(speedAround('ease', 1)) < 0.01);
  assert.equal(sampleCameraPath([], 1), undefined);
});

test('camera paths turn the short way across ±180°', () => {
  const keys = normalizeCameraKeys([
    { t: 0, x: 0, y: 0, z: 0, yaw: Math.PI - 0.1, pitch: 0, fov: 90 },
    { t: 1, x: 0, y: 0, z: 0, yaw: -Math.PI + 0.1, pitch: 0, fov: 90 },
  ]);
  const middle = sampleCameraPath(keys, 0.5, 'linear');
  close(Math.abs(middle.yaw), Math.PI, 1e-6);
});

test('the free camera flies along its view', () => {
  const camera = createFreeCamera({ x: 0, y: 0, z: 0, yaw: 0, pitch: 0 });
  camera.speed = 2;
  assert.ok(stepFreeCamera(camera, { forward: 1 }, 0.5));
  close(camera.z, -1, 1e-9);
  stepFreeCamera(camera, { right: 1 }, 0.5);
  close(camera.x, 1, 1e-9);
  stepFreeCamera(camera, { lookX: Math.PI / 2 }, 0.016);
  const forward = cameraForward(camera.yaw, camera.pitch);
  close(forward.x, 1, 1e-9);
  assert.equal(stepFreeCamera(camera, {}, 0.016), false);
  adjustCameraFov(camera, 100);
  assert.equal(camera.fov, 150);
});

test('handheld motion is deterministic and off at zero', () => {
  assert.deepEqual(handheldOffset(3.2, 0), { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0 });
  assert.deepEqual(handheldOffset(3.2, 0.6), handheldOffset(3.2, 0.6));
  assert.notDeepEqual(handheldOffset(3.2, 0.6, 1, 1), handheldOffset(3.2, 0.6, 1, 2));
  assert.ok(Math.abs(handheldOffset(3.2, 1).yaw) < 0.04);
});

test('looks normalize, and presets differ from the map default', () => {
  assert.deepEqual(normalizeLook(undefined), { ...DEFAULT_LOOK });
  const look = normalizeLook({ fog: 4, fogColor: 'red', saturation: -3, letterbox: 3, preset: 'nope' });
  assert.equal(look.fog, 1);
  assert.equal(look.fogColor, DEFAULT_LOOK.fogColor);
  assert.equal(look.saturation, 0);
  assert.equal(look.letterbox, 0);
  assert.equal(look.preset, 'default');
  assert.ok(sceneLookIsNeutral(DEFAULT_LOOK) && gradeIsNeutral(DEFAULT_LOOK));
  for (const id of Object.keys(LOOK_PRESETS)) {
    const preset = lookForPreset(id);
    assert.equal(preset.preset, id);
    if (id !== 'default') assert.ok(!sceneLookIsNeutral(preset) || !gradeIsNeutral(preset), `${id} changes something`);
  }
  const thin = fogRange(0.1);
  const thick = fogRange(0.9);
  assert.ok(thick.near < thin.near && thick.far < thin.far);
});

test('a night look darkens lights, lightmaps and sky, and the default restores them', () => {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#88aaff');
  const sun = new THREE.DirectionalLight('#ffffff', 2);
  const fill = new THREE.HemisphereLight('#ffffff', '#444444', 1.5);
  const lightmap = new THREE.Texture();
  const floor = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({ lightMap: lightmap, lightMapIntensity: 4 }));
  scene.add(sun, fill, floor);
  assert.equal(applySceneLook(scene, DEFAULT_LOOK), false, 'an untouched scene needs no change');
  assert.ok(applySceneLook(scene, lookForPreset('night')));
  assert.ok(sun.intensity < 0.2);
  assert.ok(fill.intensity < 1);
  assert.ok(floor.material.lightMapIntensity < 2);
  assert.ok(scene.fog?.isFog);
  assert.ok(scene.background.getHex() !== 0x88aaff);
  applySceneLook(scene, DEFAULT_LOOK);
  assert.equal(sun.intensity, 2);
  assert.equal(fill.intensity, 1.5);
  assert.equal(floor.material.lightMapIntensity, 4);
  assert.equal(scene.fog, null);
  assert.equal(scene.background.getHexString(), '88aaff');
});

test('the ambient color tints baked CS lighting and the fill light, and the default restores them', () => {
  const scene = new THREE.Scene();
  const fill = new THREE.HemisphereLight('#ffffff', '#808080', 1);
  const wall = bakeLighting(new THREE.MeshStandardMaterial({ lightMap: new THREE.Texture(), lightMapIntensity: 4 }));
  scene.add(fill, new THREE.Mesh(new THREE.BufferGeometry(), wall));
  const shader = { uniforms: {}, fragmentShader: '#include <lights_fragment_begin>\n#include <lights_fragment_maps>', vertexShader: '' };
  wall.onBeforeCompile(shader);
  assert.equal(shader.uniforms.bakedTint.value, wall.userData.bakedTint);
  assert.match(shader.fragmentShader, /irradiance = lightMapIrradiance \* bakedTint;/);
  const night = lookForPreset('night');
  applySceneLook(scene, night);
  assert.equal(wall.userData.bakedTint.getHexString(), night.ambientColor.slice(1));
  assert.ok(wall.userData.bakedTint.b > wall.userData.bakedTint.r, 'moonlight is blue');
  assert.ok(fill.groundColor.b > fill.groundColor.r);
  applySceneLook(scene, DEFAULT_LOOK);
  assert.equal(wall.userData.bakedTint.getHexString(), 'ffffff');
  assert.equal(fill.color.getHexString(), 'ffffff');
  assert.equal(fill.groundColor.getHexString(), '808080');
});

test('a map with its own haze keeps it and thickens it for fog looks', () => {
  const scene = new THREE.Scene();
  const haze = new THREE.Fog('#ccddee', 25, 126);
  scene.fog = haze;
  applySceneLook(scene, normalizeLook({ fog: 0.8 }));
  assert.equal(scene.fog, haze, 'the original fog object is reused, so materials do not recompile');
  assert.ok(haze.far < 126);
  applySceneLook(scene, DEFAULT_LOOK);
  assert.equal(haze.near, 25);
  assert.equal(haze.far, 126);
  assert.equal(haze.color.getHexString(), 'ccddee');
});

test('take edits round-trip through a saved replay', () => {
  const recorder = createRecorder({ mapId: 'local-mirage', tickRate: 128 });
  const pose = { x: 1, y: 2, z: 3, vx: 0, vy: 0, vz: 0, yaw: 0, pitch: 0, grounded: true, crouched: false };
  for (let tick = 0; tick < 4; tick++) recorder.capture({ ...pose, x: tick });
  const edit = {
    cameraKeys: [{ t: 0.01, x: 1, y: 2, z: 3, yaw: 0.5, pitch: 0, roll: 0, fov: 80 }],
    interpolation: 'ease', look: lookForPreset('night'), handheld: 0.4, trimIn: 0.005, trimOut: 0.02,
  };
  const take = parseReplay(JSON.stringify({ ...recorder.finish(), edit }), ['local-mirage']);
  assert.deepEqual(take.edit, normalizeTakeEdit(edit));
  assert.equal(take.edit.look.preset, 'night');
  assert.equal(take.edit.interpolation, 'ease');
  const plain = parseReplay(JSON.stringify(recorder.finish()), ['local-mirage']);
  assert.equal(plain.edit, undefined);
  assert.equal(normalizeTakeEdit({ interpolation: 'zigzag', handheld: 7 }).interpolation, 'smooth');
});

test('video sizes keep even sides for every aspect and bitrates stay in range', () => {
  assert.deepEqual(videoSize(1080, '16:9'), { width: 1920, height: 1080 });
  assert.deepEqual(videoSize(2160, '16:9'), { width: 3840, height: 2160 });
  assert.deepEqual(videoSize(1080, '9:16'), { width: 1080, height: 1920 });
  assert.deepEqual(videoSize(1080, '1:1'), { width: 1080, height: 1080 });
  for (const aspect of ['21:9', '4:3', '4:5']) {
    const { width, height } = videoSize(1440, aspect);
    assert.equal(width % 2, 0);
    assert.equal(height % 2, 0);
  }
  assert.deepEqual(videoSize(999, 'bogus'), { width: 1920, height: 1080 });
  const standard = videoBitrate(1920, 1080, 60, 'standard');
  const max = videoBitrate(1920, 1080, 60, 'max');
  assert.ok(standard < max);
  assert.ok(videoBitrate(3840, 2160, 240, 'max') <= 180_000_000);
  assert.ok(videoBitrate(320, 240, 24, 'standard') >= 4_000_000);
});

test('size-capped renders pick a bitrate that keeps the clip and its sound under the cap', () => {
  const tenMb = VIDEO_SIZE_TARGETS['size-10'];
  const frame = { width: 1280, height: 720, fps: 60 };
  for (const seconds of [8, 27, 60, 100]) {
    const { bitrate, fits } = sizedVideoBitrate(tenMb, seconds, frame);
    assert.equal(fits, true, `${seconds} s fits`);
    const bytes = (bitrate + 192_000) * seconds / 8;
    assert.ok(bytes <= tenMb * 0.85, `${seconds} s: ${(bytes / 1e6).toFixed(2)} MB leaves room for encoder overshoot`);
    assert.ok(bytes >= tenMb * 0.75 || bitrate === videoBitrate(1280, 720, 60, 'max'), `${seconds} s uses the room it has`);
  }
  // A short clip stops at the Max quality rate instead of padding the file.
  assert.equal(sizedVideoBitrate(tenMb, 2, frame).bitrate, videoBitrate(1280, 720, 60, 'max'));
  // Without sound the picture gets the whole budget.
  assert.ok(sizedVideoBitrate(tenMb, 60, { ...frame, audio: false }).bitrate > sizedVideoBitrate(tenMb, 60, frame).bitrate);
  // Ten minutes cannot fit in 10 MB at a watchable rate.
  const long = sizedVideoBitrate(tenMb, 600, frame);
  assert.equal(long.fits, false);
  assert.equal(long.bitrate, 400_000);
  assert.equal(sizedVideoBitrate(VIDEO_SIZE_TARGETS['size-50'], 300, frame).fits, true);
});

test('takes saved with camera cuts, speed keys or an aim-at-the-player flag still load without them', () => {
  const recorder = createRecorder({ mapId: 'local-mirage', tickRate: 128 });
  const pose = { x: 1, y: 2, z: 3, vx: 0, vy: 0, vz: 0, yaw: 0, pitch: 0, grounded: true, crouched: false };
  for (let tick = 0; tick < 4; tick++) recorder.capture({ ...pose, x: tick });
  const edit = {
    cameraKeys: [{ t: 0.01, x: 1, y: 2, z: 3, yaw: 0.5, pitch: 0, roll: 0, fov: 80 }, { t: 0.02, x: 2, y: 2, z: 3, yaw: 0.5, pitch: 0, roll: 0, fov: 70 }],
    interpolation: 'linear', look: lookForPreset('night'), handheld: 0.2, trimIn: 0.005, trimOut: 0.02,
    cameraCuts: [{ t: 0.01, mode: 'follow' }], speedKeys: [{ t: 0, speed: 0.25 }, { t: 0.02, speed: 1 }], track: true,
  };
  const take = parseReplay(JSON.stringify({ ...recorder.finish(), edit }), ['local-mirage']);
  assert.equal(take.edit.cameraKeys.length, 2);
  assert.equal(take.edit.interpolation, 'linear');
  assert.equal(take.edit.look.preset, 'night');
  assert.equal(take.edit.handheld, 0.2);
  for (const gone of ['cameraCuts', 'speedKeys', 'track']) assert.ok(!(gone in take.edit), `${gone} is dropped`);
  assert.deepEqual(Object.keys(normalizeTakeEdit(edit)).sort(), ['cameraKeys', 'handheld', 'interpolation', 'look', 'trimIn', 'trimOut']);
});
