import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import {
  adjustCameraFov, CAMERA_SHOTS, cameraForward, cameraShotKeys, clearDistance, createFreeCamera, handheldOffset, lookAtAngles, normalizeCameraKeys,
  removeCameraKey, sampleCameraPath, stepFreeCamera, upsertCameraKey,
} from '../src/editor-camera.mjs';
import {
  applySceneLook, DEFAULT_LOOK, fogRange, gradeIsNeutral, LOOK_PRESETS, lookForPreset, normalizeLook, sceneLookIsNeutral,
} from '../src/editor-look.mjs';
import { bakeLighting } from '../src/local-scene.mjs';
import { normalizeTakeEdit } from '../src/take-edit.mjs';
import { createRecorder, parseReplay } from '../src/replay.mjs';
import { sizedVideoBitrate, videoBitrate, videoSize, VIDEO_SIZE_TARGETS } from '../src/video.mjs';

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

test('the free camera flies along its view and looks at a target', () => {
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
  const aim = lookAtAngles({ x: 0, y: 0, z: 0 }, { x: 0, y: 1, z: -1 });
  close(aim.yaw, 0);
  close(aim.pitch, Math.PI / 4);
  adjustCameraFov(camera, 100);
  assert.equal(camera.fov, 150);
});

test('handheld motion is deterministic and off at zero', () => {
  assert.deepEqual(handheldOffset(3.2, 0), { yaw: 0, pitch: 0, roll: 0 });
  assert.deepEqual(handheldOffset(3.2, 0.6), handheldOffset(3.2, 0.6));
  assert.ok(Math.abs(handheldOffset(3.2, 1).yaw) < 0.02);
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
    interpolation: 'ease', look: lookForPreset('night'), track: true, handheld: 0.4, trimIn: 0.005, trimOut: 0.02,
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

test('ready-made shots span the range and keep the player in frame', () => {
  // A player running along +X at 5 m/s.
  const player = t => ({ x: 5 * t, y: 0, z: 0, eyeY: 1.6, yaw: -Math.PI / 2, vx: 5, vz: 0 });
  for (const shot of Object.keys(CAMERA_SHOTS)) {
    const keys = cameraShotKeys(shot, player, 1, 3, { fov: 75 });
    assert.ok(keys.length >= 3, shot);
    assert.equal(keys[0].t, 1, shot);
    assert.equal(keys.at(-1).t, 3, shot);
    for (const key of keys) {
      const aim = player(key.t);
      const to = { x: aim.x - key.x, y: aim.eyeY - 0.45 - key.y, z: aim.z - key.z };
      const length = Math.hypot(to.x, to.y, to.z);
      const forward = cameraForward(key.yaw, key.pitch);
      assert.ok((forward.x * to.x + forward.y * to.y + forward.z * to.z) / length > 0.999, `${shot} key at ${key.t} looks at the player`);
      if (shot !== 'dollyzoom') assert.equal(key.fov, 75);
    }
  }
  // The orbit starts behind the runner and the push-in ends closer than it starts.
  const orbit = cameraShotKeys('orbit', player, 0, 2);
  assert.ok(orbit[0].x < player(0).x - 3);
  const push = cameraShotKeys('pushin', player, 0, 2);
  const distance = key => Math.hypot(key.x - player(key.t).x, key.z - player(key.t).z);
  assert.ok(distance(push[0]) > distance(push.at(-1)) * 3);
  // The dolly zoom widens the view as it closes in, keeping the player's size.
  const dolly = cameraShotKeys('dollyzoom', player, 0, 2);
  assert.ok(dolly[0].fov < 35 && dolly.at(-1).fov > 95);
  assert.ok(distance(dolly[0]) > distance(dolly.at(-1)) * 3);
  const size = key => Math.hypot(key.x - player(key.t).x, key.y - (player(key.t).eyeY - 0.45), key.z - player(key.t).z) *
    Math.tan(key.fov * Math.PI / 360);
  for (const key of dolly) assert.ok(Math.abs(size(key) / size(dolly[0]) - 1) < 0.02, `size at ${key.t}`);
  assert.deepEqual(cameraShotKeys('orbit', player, 2, 2), []);
  assert.deepEqual(cameraShotKeys('unknown', player, 0, 2), []);
});

test('clear distance stops at the first box on the line', () => {
  const origin = { x: 0, y: 0, z: 0 };
  const wall = { x: 5, y: 0, z: 0, w: 1, h: 4, d: 4 };
  assert.equal(clearDistance([wall], origin, { x: 10, y: 0, z: 0 }), 4.5);
  assert.equal(clearDistance([wall], origin, { x: 3, y: 0, z: 0 }), 3);
  assert.equal(clearDistance([wall], { x: 0, y: 3, z: 0 }, { x: 10, y: 3, z: 0 }), 10);
  assert.equal(clearDistance([], origin, { x: 3, y: 4, z: 0 }), 5);
  // A box around the start is skipped, as the Follow camera does.
  assert.equal(clearDistance([{ x: 0, y: 0, z: 0, w: 1, h: 1, d: 1 }, wall], origin, { x: 10, y: 0, z: 0 }), 4.5);
});

test('ready-made shots turn away from walls and pull keys in front of them', () => {
  // A player standing at the origin facing +X, with a wall 2.5 m behind them.
  const player = () => ({ x: 0, y: 0, z: 0, eyeY: 1.6, yaw: -Math.PI / 2, vx: 0, vz: 0 });
  const aim = { x: 0, y: 1.15, z: 0 };
  const reach = key => Math.hypot(key.x - aim.x, key.y - aim.y, key.z - aim.z);
  const behind = [{ x: -2.75, y: 0, z: 0, w: 0.5, h: 20, d: 40 }];
  for (const shot of ['pushin', 'dollyzoom']) {
    const keys = cameraShotKeys(shot, player, 0, 2, { clearance: (from, to) => clearDistance(behind, from, to) });
    for (const key of keys) assert.ok(clearDistance(behind, aim, key) >= reach(key) - 1e-6, `${shot} key at ${key.t} is in the open`);
    assert.ok(reach(keys[0]) > 6, `${shot} keeps its long start`);
  }
  // Boxed in on every side, every key comes in front of the walls.
  const room = [[-3, 0], [3, 0], [0, -3], [0, 3]].map(([x, z]) => ({ x, y: 0, z, w: x ? 0.5 : 8, h: 20, d: z ? 0.5 : 8 }));
  const boxed = (from, to) => clearDistance(room, from, to);
  for (const shot of Object.keys(CAMERA_SHOTS)) {
    for (const key of cameraShotKeys(shot, player, 0, 2, { clearance: boxed })) {
      // The line runs on past the key by the wall gap before it meets a wall.
      const past = (reach(key) + 0.19) / reach(key);
      const beyond = { x: aim.x + (key.x - aim.x) * past, y: aim.y + (key.y - aim.y) * past, z: aim.z + (key.z - aim.z) * past };
      assert.ok(boxed(aim, beyond) >= reach(key) + 0.19 - 1e-6, `${shot} key at ${key.t} sits in front of the wall`);
    }
  }
  // The dolly zoom still keeps the player's size: pulled-in keys widen their view to match.
  const dolly = cameraShotKeys('dollyzoom', player, 0, 2, { clearance: boxed });
  const size = key => reach(key) * Math.tan(key.fov * Math.PI / 360);
  for (const key of dolly) assert.ok(Math.abs(size(key) / size(dolly.at(-1)) - 1) < 0.02, `size at ${key.t}`);
  // Walls that crowd only the start cap the keys after them, so a push never backs off.
  const runner = t => ({ x: 5 * t, y: 0, z: 0, eyeY: 1.6, yaw: -Math.PI / 2, vx: 5, vz: 0 });
  const crowded = from => from.x < 2 ? 3 : Infinity;
  for (const shot of ['pushin', 'dollyzoom']) {
    const keys = cameraShotKeys(shot, runner, 0, 2, { clearance: crowded });
    const away = key => Math.hypot(key.x - runner(key.t).x, key.y - 1.15, key.z);
    assert.ok(away(keys[0]) < 3);
    for (let i = 1; i < keys.length; i++) assert.ok(away(keys[i]) <= away(keys[i - 1]) + 1e-9, `${shot} key ${i} closes in`);
  }
});
