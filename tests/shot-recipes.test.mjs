import assert from 'node:assert/strict';
import test from 'node:test';
import { makeShot, SHOT_RECIPES } from '../src/shot-recipes.mjs';
import { CAMERA_RIGS, CHEST_HEIGHT, keysForNewRig, pathCameraAt } from '../src/camera-rig.mjs';
import { createCameraSubjects, takeBotAt } from '../src/camera-subject.mjs';
import { createFilmCamera } from '../src/film-model.mjs';
import { quatFromAngles } from '../src/quat.mjs';

const near = (a, b, within = 1e-6, message = '') => assert.ok(Math.abs(a - b) <= within, `${a} is not ${b} ${message}`);
// Somebody running along a corridor, looking about; walls on both sides and a floor.
const subjectAt = t => ({ x: 5 * t, y: 0, z: 0, yaw: -Math.PI / 2 + 0.4 * Math.sin(3 * t) });
const eyesAt = t => ({ ...subjectAt(t), y: 1.63, pitch: 0.05, roll: 0, fov: 90 });
const WALLS = [-3, 6];
function clear(a, b) {
  let part = 1;
  for (const wall of WALLS) { const at = (wall - a[2]) / (b[2] - a[2]); if (at > 0 && at < part) part = at; }
  const floor = -a[1] / (b[1] - a[1]);
  if (floor > 0 && floor < part) part = floor;
  return part * Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
}

for (const [id, recipe] of Object.entries(SHOT_RECIPES)) test(`${recipe.name}: stays inside the walls, sees him and moves without a jump`, () => {
  const [start, end] = [1, 1 + recipe.seconds];
  const targetAt = id === 'whip' ? () => ({ x: 12, y: 0, z: 3, yaw: 0 }) : undefined;
  const shot = makeShot(id, { start, end, subjectAt, eyesAt, clear, fov: 75, targetAt });
  assert.equal(shot.clear, true);
  assert.ok(CAMERA_RIGS.includes(shot.rig));
  near(shot.keys[0].t, start);
  near(shot.keys.at(-1).t, end);
  const film = { ...createFilmCamera(), ...shot };
  let before = null, turned = 0;
  for (let i = 0; i <= 200; i++) {
    const t = start + (end - start) * i / 200;
    const at = pathCameraAt(film, t, subjectAt);
    assert.ok(at.z > WALLS[0] && at.z < WALLS[1] && at.y > 0, `${id} at ${t}`);
    if (before) assert.ok(Math.hypot(at.x - before.x, at.y - before.y, at.z - before.z) < 0.4);
    before = at;
    // How far off the middle of the picture he is, when the shot is one that keeps him in it.
    if (!recipe.eyes && id !== 'whip' && (id !== 'reveal' || i > 150)) {
      const him = subjectAt(t);
      const yaw = Math.atan2(at.x - him.x, at.z - him.z);
      turned = Math.max(turned, Math.abs(Math.atan2(Math.sin(at.yaw - yaw), Math.cos(at.yaw - yaw))));
    }
  }
  assert.ok(turned < 0.35, `${id} loses him by ${turned}`);
});

test('an eye move starts or ends exactly in first person', () => {
  const out = makeShot('eyesOut', { start: 1, end: 2.5, subjectAt, eyesAt, clear });
  const into = makeShot('eyesIn', { start: 1, end: 2.5, subjectAt, eyesAt, clear });
  for (const [key, t] of [[out.keys[0], 1], [into.keys.at(-1), 2.5]]) for (const name of ['x', 'y', 'z', 'yaw', 'pitch', 'fov']) near(key[name], eyesAt(t)[name], 1e-5, name);
});

test('a recipe comes closer where there is no room, and says so', () => {
  const box = (a, b) => Math.min(1.4, Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]));
  const shot = makeShot('orbit', { start: 0, end: 4, subjectAt: () => ({ x: 0, y: 0, z: 0, yaw: 0 }), eyesAt, clear: box });
  assert.equal(shot.clear, false);
  for (const key of shot.keys) assert.ok(Math.hypot(key.x, key.y - CHEST_HEIGHT, key.z) < 1.5);
  assert.equal(makeShot('nothing', { start: 0, end: 1, subjectAt }), null);
  assert.equal(makeShot('orbit', { start: 1, end: 1, subjectAt }), null);
});

test('a dolly zoom keeps him the same size', () => {
  const shot = makeShot('dolly', { start: 1, end: 4, subjectAt, eyesAt, clear });
  const size = key => 1 / (Math.hypot(key.x - subjectAt(key.t).x, key.z) * Math.tan(key.fov * Math.PI / 360));
  const sizes = shot.keys.map(size);
  assert.ok(Math.max(...sizes) / Math.min(...sizes) < 1.03);
  assert.ok(shot.keys[0].fov - shot.keys.at(-1).fov > 40);
});

// ── Rigs ──
const key = (t, more) => ({ t, x: 0, y: 1.5, z: 4, yaw: 0, pitch: 0, roll: 0, fov: 75, ...more });
test('an eyes rig sits in the head and turns with it, a mounted one keeps its place on a hand', () => {
  const head = { x: 3, y: 1.6, z: 1, yaw: Math.PI / 2, q: quatFromAngles({ yaw: Math.PI / 2 }) };
  const own = { ...createFilmCamera(), keys: [key(0)] };
  const eyes = { ...own, rig: 'eyes' };
  eyes.keys = keysForNewRig(own, () => head, eyes);
  const at = pathCameraAt(eyes, 0, () => head);
  for (const name of ['x', 'y', 'z', 'yaw']) near(at[name], own.keys[0][name], 1e-6, name);
  // He turns a quarter further: the camera swings round with him.
  const turned = { ...head, yaw: Math.PI, q: quatFromAngles({ yaw: Math.PI }) };
  const next = pathCameraAt(eyes, 0, () => turned);
  near(next.yaw, Math.PI / 2, 1e-6);
  near(Math.hypot(next.x - 3, next.z - 1), Math.hypot(at.x - 3, at.z - 1), 1e-6);
});

test('an orbit goes round him between two keys instead of through him', () => {
  const him = { x: 0, y: 0, z: 0, yaw: 0 };
  const own = { ...createFilmCamera(), interpolation: 'linear', keys: [key(0, { z: 4 }), key(2, { z: -4, yaw: Math.PI })] };
  const orbit = { ...own, rig: 'orbit' };
  orbit.keys = keysForNewRig(own, () => him, orbit);
  const at = pathCameraAt(orbit, 1, () => him);
  near(Math.hypot(at.x, at.z), 4, 0.05);
  assert.ok(Math.hypot(...['x', 'z'].map(name => pathCameraAt(own, 1)[name])) < 0.1);
});

// ── Who a camera follows ──
const TICK = 128;
const replay = { tickRate: TICK, frames: Array.from({ length: 257 }, (_, i) => ({ x: i / 64, y: 0, z: 0, yaw: 0, pitch: 0.1, eyeY: 1.63,
  bots: [[5, 0, i / 64, 1, 0, i < 192 ? 100 : 0]] })) };
test('a camera can follow a bot, and looks down when he falls', () => {
  const bot = takeBotAt(replay, 0, 1);
  near(bot.x, 5);
  near(bot.z, 2);
  assert.equal(bot.fallen, 0);
  assert.equal(takeBotAt(replay, 0, 1.6).fallen < 1, true);
  assert.equal(takeBotAt(replay, 3, 1), null);
  const subjects = createCameraSubjects({ take: () => replay });
  near(subjects.at(1, { subject: 0, rig: 'orbit' }).x, 5);
  near(subjects.at(1, {}).x, 2);
  near(subjects.eyesAt(1).y, 1.63);
  const hit = { tickRate: 10, frames: Array.from({ length: 21 }, (_, i) => ({ x: 0, y: 0, z: 0, yaw: 0, health: i < 15 ? 100 : 0, bots: [[1, 0, 1, 0, 0, i < 10 ? 100 : 0]] })) };
  const falls = createCameraSubjects({ take: () => hit, staged: subject => subject === 16 ? { fallen: 1 } : undefined });
  assert.deepEqual([falls.downAt(0.5, 0), falls.downAt(1.5, 0), falls.downAt(1), falls.downAt(1.8), falls.downAt(0, 16), falls.downAt(1, 3)], [false, true, false, true, true, false]);
  const drawn = createCameraSubjects({ take: () => replay, boneAt: (subject, bone) => bone === 'handR' ? { x: 9, y: 1, z: 9, q: [0, 0, 0, 1] } : null });
  near(drawn.at(1, { subject: 0, rig: 'mount', bone: 'handR' }).x, 9);
  near(drawn.at(1, { subject: 0, rig: 'mount', bone: 'head' }).x, 5);
});
test('a longer lens stands further back and keeps him as large; a move can bring its own', () => {
  const open = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  const still = () => ({ x: 0, y: 0, z: 0, yaw: 0 });
  const make = (id, more) => makeShot(id, { start: 0, end: 4, subjectAt: still, eyesAt, clear: open, ...more }).keys[0];
  const large = key => 1 / (Math.hypot(key.x, key.z) * Math.tan(key.fov / 2 * Math.PI / 180));
  const [plain, long, auto] = [make('orbit'), make('orbit', { lens: 50 }), make('orbit', { lens: 'auto' })];
  near(plain.fov, 75);
  near(long.fov, 2 * Math.atan(13.5 / 50) * 180 / Math.PI);
  near(large(long), large(plain), 1e-6);
  assert.ok(auto.fov < 75 && auto.fov > long.fov);
  near(large(auto), large(plain), 1e-6);
  assert.deepEqual(make('dolly', { lens: 85 }), make('dolly'), 'a dolly zoom is its lens');
  assert.deepEqual(make('rise', { lens: 'auto' }), make('rise'));
});
