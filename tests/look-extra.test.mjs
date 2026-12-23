// The look's settings beyond colours and weather: old looks, focus, kill effects, the feel of the camera, shaders and ready-made moves.
import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_LOOK, LOOK_COLORS, LOOK_FIELDS, LOOK_PRESETS, normalizeLook } from '../src/editor-look.mjs';
import { cleanHide, EXTRA_FIELDS, EXTRA_PRESETS, feelIsNeutral, LOOK_CHOICES, pictureStyleIsNeutral, sceneSettings, worldStyleIsNeutral } from '../src/look-extra.mjs';
import { focusDistance, lensBlur, lensFocus, mixFocus } from '../src/look-focus.mjs';
import { cuedKills, flashAt, joltAt, killShakeAt, killZoomAt, sinceKill, wavesAt } from '../src/look-cues.mjs';
import { feelOffset, recoilOnView, smoothedAim } from '../src/look-feel.mjs';
import { parseLookShader, readShaderLog, SHADER_EXAMPLES, shaderDefaults, shaderSource, shaderShare, shaderValue } from '../src/look-shader.mjs';
import { clearKeys, evenExposure, fadeKeys, hourText, keyValues, pictureLevel, sunAtHour, sunSweep, SUN_PROPS } from '../src/look-moves.mjs';
import { LOOK_TRACK_PROPS, presetFields, sampleLookTracks, sampleTrack, setTrackKey, trackCount } from '../src/look-tracks.mjs';
import { hexToOklab, mixOklab, oklabToHex } from '../src/oklab.mjs';

const near = (actual, expected, off = 1e-6, what = '') => assert.ok(Math.abs(actual - expected) <= off, `${what} ${actual} is not ${expected}`);

test('a look from before these settings leaves the picture, the world and the camera alone', () => {
  for (const look of [normalizeLook({ fog: 0.3, dof: 0.6, focus: 12, skybox: 'storm' }), DEFAULT_LOOK, normalizeLook(undefined)]) {
    assert.ok(pictureStyleIsNeutral(look) && worldStyleIsNeutral(look) && feelIsNeutral(look));
    assert.equal(lensFocus(look), false, 'the simple blur stays the simple blur');
  }
});

test('every one of these settings can be keyed, and what is not known is put right', () => {
  for (const prop of [...Object.keys(EXTRA_FIELDS), ...Object.keys(LOOK_CHOICES)]) assert.ok(LOOK_TRACK_PROPS.includes(prop), prop);
  const look = normalizeLook({ focusOn: 'bot:12', bokeh: '7', cast: 'nobody', xray: 'full', hide: 'weapon,junk,bot:3,weapon', shader: 'a\r\nb', killFlash: 9, light1On: 'camera' });
  assert.deepEqual([look.focusOn, look.bokeh, look.cast, look.xray, look.hide, look.shader, look.killFlash, look.light1On], ['distance', 'round', 'all', 'full', 'bot:3,weapon', 'a\nb', 1, 'camera']);
  assert.equal(normalizeLook({ shader: 'x'.repeat(30000) }).shader, '');
  assert.equal(cleanHide(''), '');
  assert.equal(cleanHide(4), undefined);
  assert.deepEqual(normalizeLook(JSON.parse(JSON.stringify(look))), look);
});

test('presets with these styles name real settings and leave the scene alone', () => {
  for (const [id, preset] of Object.entries(EXTRA_PRESETS)) {
    assert.ok(LOOK_PRESETS[id], id);
    for (const name of Object.keys(preset)) assert.ok(name === 'name' || name in LOOK_FIELDS || name in LOOK_COLORS || name in LOOK_CHOICES, name);
  }
  const scene = sceneSettings({ ...DEFAULT_LOOK, light2: 1, light2Color: '#112233', focusOn: 'bot:1', hide: 'weapon', aimSmooth: 0.4, cel: 1 });
  assert.deepEqual([scene.light2, scene.light2Color, scene.focusOn, scene.hide, scene.aimSmooth, 'cel' in scene, 'keepHue' in scene], [1, '#112233', 'bot:1', 'weapon', 0.4, false, false]);
});

test('colours blend the way the eye sees them and keep their ends', () => {
  for (const hex of ['#000000', '#ffffff', '#12ab9f', '#ff0000', '#0000ff']) assert.equal(oklabToHex(hexToOklab(hex)), hex);
  assert.equal(mixOklab('#0000ff', '#ffff00', 0), '#0000ff');
  assert.equal(mixOklab('#0000ff', '#ffff00', 1), '#ffff00');
  const [half] = hexToOklab(mixOklab('#0000ff', '#ffff00', 0.5));
  near(half, (hexToOklab('#0000ff')[0] + hexToOklab('#ffff00')[0]) / 2, 0.01, 'lightness');
});

test('focus follows its subject, racks like a focus ring and falls back to the distance', () => {
  const at = { player: 4, 'bot:1': 20 };
  const distanceOf = subject => at[subject] ?? null;
  const look = more => ({ ...DEFAULT_LOOK, dof: 1, ...more });
  assert.equal(focusDistance(look({ focus: 7 }), distanceOf), 7);
  assert.equal(focusDistance(look({ focusOn: 'bot:1' }), distanceOf), 20);
  assert.equal(focusDistance(look({ focusOn: 'bot:1', focusShift: -2 }), distanceOf), 18);
  assert.equal(focusDistance(look({ focusOn: 'bot:3', focus: 9 }), distanceOf), 9, 'a bot that is not there');
  assert.equal(focusDistance(look({}), distanceOf), 0, 'the middle of the picture');
  near(mixFocus(4, 20, 0.5), 1 / ((1 / 4 + 1 / 20) / 2), 1e-9);
  assert.equal(mixFocus(4, 20, 0), 4);
  // Two keys make a rack, and both ends move with who they are on.
  let tracks = setTrackKey({}, 'focusOn', 1, 'player', presetFields('linear'));
  tracks = setTrackKey(tracks, 'focusOn', 3, 'bot:1', presetFields('linear'));
  const middle = sampleLookTracks(look({ focusOn: 'player' }), tracks, 2);
  assert.ok(lensFocus(middle));
  near(focusDistance(middle, distanceOf), mixFocus(4, 20, 0.5), 1e-6, 'halfway');
  near(focusDistance(sampleLookTracks(look({}), tracks, 1), distanceOf), 4, 1e-6);
  near(focusDistance(sampleLookTracks(look({}), tracks, 3.5), distanceOf), 20, 1e-6);
});

test('an open or long lens blurs more, and no f-stop is no lens', () => {
  const lens = more => lensBlur({ strength: 1, fstop: 2.8, halfWidth: 1, height: 1080, aspect: 16 / 9, ...more });
  assert.ok(lens({ fstop: 1.4 }) > lens({}) * 1.9);
  assert.ok(lens({ halfWidth: 0.4 }) > lens({}) * 5);
  near(lens({ height: 540 }), lens({}) / 2, 1e-9, 'half the pixels');
  assert.equal(lens({ fstop: 0 }), 0);
});

const kills = [{ t: 2, films: [3, 9], x: 0, y: 1, z: 0, headshot: false }, { t: 5, films: [6], x: 4, y: 1, z: 0, headshot: true }];
test('kill effects start with the kills they are for', () => {
  assert.deepEqual(cuedKills(kills, 'last'), [kills[1]]);
  assert.deepEqual(cuedKills(kills, 'headshots'), [kills[1]]);
  assert.equal(sinceKill(kills, 'all', 2.9), Infinity);
  near(sinceKill(kills, 'all', 9.25), 0.25);
  near(sinceKill(kills, 'last', 9.25), 3.25);
  assert.equal(flashAt(-0.1, 0.4), 0);
  assert.ok(flashAt(0.03, 0.4) > 0.95 && flashAt(0.2, 0.4) < 0.5 && flashAt(0.4, 0.4) === 0);
  const look = { ...DEFAULT_LOOK, killWave: 1 };
  const [wave] = wavesAt(kills, look, 2.5);
  near(wave.radius, 0.5 * look.waveSpeed);
  assert.equal(wave.left, 1);
  assert.equal(wavesAt(kills, { ...look, waveTime: 8 }, 5.5).length, 2);
  assert.equal(wavesAt(kills, { ...look, killCue: 'last' }, 2.5).length, 0);
  assert.equal(wavesAt(kills, DEFAULT_LOOK, 2.5).length, 0);
});

test('a zoom and a shake on kills start with the kill, are over in half a second and are the same every time', () => {
  for (const age of [-0.1, 0, 0.5, Infinity]) assert.equal(killZoomAt(age, 1), 1);
  assert.equal(killZoomAt(0.07, 0), 1);
  assert.ok(killZoomAt(0.07, 1) < 0.66 && killZoomAt(0.07, 0.5) > killZoomAt(0.07, 1));
  for (let age = 0.07; age < 0.5; age += 0.01) assert.ok(killZoomAt(age + 0.01, 1) >= killZoomAt(age, 1) - 1e-9, 'it only comes back');
  assert.deepEqual([killShakeAt(2, -0.01, 1), killShakeAt(2, 0.5, 1), killShakeAt(2, 0.1, 0)], [null, null, null]);
  assert.deepEqual(killShakeAt(2, 0.1, 1), killShakeAt(2, 0.1, 1));
  assert.notDeepEqual(killShakeAt(2, 0.1, 1), killShakeAt(3, 0.1, 1));
  const size = age => { const { yaw, pitch, roll } = killShakeAt(2, age, 1); return Math.hypot(yaw, pitch, roll); };
  assert.ok(size(0.02) > 0.01 && size(0.02) < 0.1 && size(0.48) < 0.001);
});

test('shots near a camera jolt it at once and let it go', () => {
  const rows = [{ seconds: 1, start: [2, 1, 0] }, { seconds: 1.5, start: [60, 1, 0], shooter: 2 }, { seconds: 2, start: [3, 1, 0], shooter: 2 }];
  const camera = { x: 0, y: 1, z: 0 };
  const size = move => move ? Math.hypot(move.yaw, move.pitch, move.roll) : 0;
  assert.ok(size(joltAt(rows, camera, 1, 1)) > 0.005);
  assert.equal(joltAt(rows, camera, 1.4, 1), null);
  assert.equal(joltAt(rows, camera, 1.5, 1), null, 'too far away');
  assert.equal(joltAt(rows, camera, 1, 1, { own: false }), null, 'his own shots have their own recoil');
  assert.ok(size(joltAt(rows, camera, 2, 1, { own: false })) > 0);
  assert.equal(joltAt(rows, camera, 1, 0), null);
});

const tickRate = 128;
const replayOf = aim => ({ tickRate, frames: Array.from({ length: 256 }, (_, index) => ({ yaw: 0, pitch: 0, health: 100, ...aim(index) })) });
test('smoothed aim takes out the shaking, keeps an even turn and never blurs over a jump', () => {
  const shaky = replayOf(index => ({ pitch: index % 8 < 4 ? 0.02 : -0.02 }));
  let left = 0, was = 0;
  for (let frame = 60; frame < 190; frame++) {
    was += Math.abs(shaky.frames[frame].pitch);
    left += Math.abs(shaky.frames[frame].pitch + smoothedAim(shaky, frame / tickRate, 0.6).pitch);
  }
  assert.ok(left < was * 0.1, `${left} of ${was}`);
  // A steady turn that passes the half turn stays where it was: smoothing does not lag.
  const turning = replayOf(index => ({ yaw: Math.atan2(Math.sin(index * 0.05), Math.cos(index * 0.05)) }));
  near(smoothedAim(turning, 0.7, 1).yaw, 0, 5e-4);
  const jumped = replayOf(index => index < 128 ? {} : { yaw: 2, teleport: index === 128 });
  near(smoothedAim(jumped, 126 / tickRate, 1).yaw, 0, 1e-9);
  near(smoothedAim(jumped, 130 / tickRate, 1).yaw, 0, 1e-9);
  assert.deepEqual(smoothedAim(shaky, 1, 0), { yaw: 0, pitch: 0 });
});

test('the feel of the camera only adds what is asked for', () => {
  const pose = { yaw: 0, pitch: 0, vx: 6.35, vz: 0, health: 100, weapon: 0, csTurn: [0, 0], recoilPitch: 0.1, recoilYaw: -0.02, replayTime: 1 };
  assert.equal(feelOffset(DEFAULT_LOOK, pose), null);
  const kick = recoilOnView(pose), none = feelOffset({ ...DEFAULT_LOOK, viewKick: 0 }, pose);
  near(none.pitch, -kick.pitch); near(none.yaw, -kick.yaw);
  const lean = feelOffset({ ...DEFAULT_LOOK, strafeLean: 1 }, pose);
  near(lean.roll, -3 * Math.PI / 180, 1e-9, 'three degrees into a strafe to the right');
  const held = feelOffset({ ...DEFAULT_LOOK, povShake: 0.5 }, pose, { film: 2 });
  assert.ok(Math.abs(held.yaw) + Math.abs(held.pitch) > 0);
  assert.deepEqual(held, feelOffset({ ...DEFAULT_LOOK, povShake: 0.5 }, pose, { film: 2 }), 'the same at the same moment');
});

test('a shader names its settings, and mistakes point at their line', () => {
  const good = parseLookShader('// @param size "Dot size" 4 1 9\n// @color ink "Ink" #AABBCC\nvec3 final(vec2 uv) { return scene(uv) * ink * size; }');
  assert.deepEqual(good.errors, []);
  assert.deepEqual(good.params, [{ id: 'size', label: 'Dot size', value: 4, min: 1, max: 9 }]);
  assert.deepEqual([good.colors[0].value, good.final, good.world], ['#aabbcc', true, false]);
  near(shaderValue(good.params[0], shaderShare(good.params[0], 4)), 4);
  const bad = parseLookShader('// @param gl_x "A" 1 0 2\n// @param a "A" 1 3 2\n// @param b\n// @what\n// world(uv) in a comment does not count');
  assert.deepEqual(bad.errors.map(({ line }) => line), [1, 2, 3, 4, 1]);
  assert.deepEqual(readShaderLog("ERROR: 0:3: 'foo' : undeclared identifier\nERROR: 0:100002: 'x' : late\u0000\n", 4), [{ line: 3, text: 'foo: undeclared identifier' }, { line: 4, text: 'At the end of the code: x: late' }]);
  assert.match(shaderSource('vec3 world(vec2 uv) { return scene(uv); }', 'world'), /#line 1\nvec3 world/);
  assert.ok(!shaderSource('vec3 world(vec2 uv) { return scene(uv); }', 'world').includes('0.5 - bars)'), 'only the finished picture has bars');
});

test('the shaders to start from are whole and start at their own settings', () => {
  for (const { name, code } of Object.values(SHADER_EXAMPLES)) {
    const { errors, params } = parseLookShader(code);
    assert.deepEqual(errors, [], name);
    const start = shaderDefaults(code);
    params.forEach((param, index) => near(shaderValue(param, start[`shader${index + 1}`]), param.value, 1e-9, name));
    assert.equal(normalizeLook({ shader: code }).shader, code, 'it survives being saved');
  }
});

test('fades key one second and replace a fade that was there', () => {
  let tracks = fadeKeys({}, 2, 1, false, 20);
  assert.equal(sampleTrack('fade', tracks.fade, 0), 1, 'black before it');
  assert.equal(sampleTrack('fade', tracks.fade, 3), 0);
  tracks = fadeKeys(tracks, 19.6, 1, true, 20);
  near(tracks.fade.at(-1).t, 20); near(tracks.fade.at(-2).t, 19);
  assert.equal(sampleTrack('fade', tracks.fade, 10), 0);
  assert.equal(sampleTrack('fade', tracks.fade, 20), 1);
  assert.equal(fadeKeys(tracks, 19, 1, false, 20).fade.length, 4);
  assert.equal(trackCount(clearKeys(tracks, ['fade'], 0, 20)), 0);
});

test('the sun rises and sets, stands highest at noon and sweeps without a jump', () => {
  const [dawn, noon, dusk, night] = [6.5, 12, 18, 0].map(hour => sunAtHour(hour, 40));
  assert.ok(noon.sunElevation > 60 && dawn.sunElevation < 20 && dusk.sunElevation < 15 && night.sunElevation < 0);
  near(noon.sunAzimuth, 40, 0.2);
  assert.ok(night.sun < noon.sun && night.ambient < noon.ambient);
  for (const [name, value] of Object.entries(noon)) assert.deepEqual(normalizeLook({ [name]: value })[name], value, name);
  const tracks = sunSweep({}, { start: 2, end: 10, from: 6, to: 20, noon: 170 });
  assert.deepEqual(Object.keys(tracks).sort(), [...SUN_PROPS].sort());
  let before = null;
  for (let t = 2; t <= 10; t += 0.05) {
    const angle = sampleTrack('sunAzimuth', tracks.sunAzimuth, t);
    if (before !== null) assert.ok(Math.abs(Math.atan2(Math.sin((angle - before) * Math.PI / 180), Math.cos((angle - before) * Math.PI / 180))) < 0.08, `a jump at ${t}`);
    before = angle;
  }
  assert.equal(hourText(6.5), '06:30');
});

test('evening out keys the exposure against the picture and leaves an even film alone', () => {
  const grey = value => new Uint8ClampedArray(Array.from({ length: 16 * 9 }, () => [value, value, value, 255]).flat());
  assert.ok(pictureLevel(grey(200), 16, 9) > pictureLevel(grey(80), 16, 9));
  assert.equal(pictureLevel(grey(0), 16, 9), 0);
  const film = Array.from({ length: 31 }, (_, index) => ({ t: index / 3, level: index < 15 ? 0.3 : 0.08, exposure: 1 }));
  const keys = evenExposure(film, { strength: 1 });
  assert.ok(keys[0].v < keys.at(-1).v, 'the dark half is lifted');
  assert.ok(keys.length < 20, `${keys.length} keys`);
  assert.deepEqual(evenExposure(film.map(row => ({ ...row, level: 0.2 }))).map(({ v }) => v), [1, 1]);
  assert.deepEqual(evenExposure([]), []);
  const tracks = keyValues({}, 1, { exposure: 1.2, fade: 0.5 });
  assert.equal(trackCount(tracks), 2);
});
