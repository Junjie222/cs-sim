import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { lowerLevelBelow, overviewImage, overviewPoint } from '../src/radar-hud.mjs';
import { clearRadarSpotting, createRadarSpotting, LAST_SEEN_SECONDS, noteRadarShot, pointInView, radarMarks, radarShowsAll, stepRadarSpotting } from '../src/radar-spotting.mjs';
import { gameFile } from './game-files.mjs';

const pose = { x: 0, y: 0, z: 0, eyeY: 1.62, yaw: 0, pitch: 0 };
const view = { tanH: 4 / 3, tanV: 0.75 };
const enemy = (id, x, z, extra = {}) => ({ id, team: 1, alive: true, x, y: 0, z, ...extra });

test('a point is in view inside the picture\'s edges only, whichever way the player looks', () => {
  assert.equal(pointInView(pose, 0, 1.62, -10, 4 / 3, 0.75), true, 'yaw 0 looks along -z');
  assert.equal(pointInView(pose, 0, 1.62, 10, 4 / 3, 0.75), false);
  assert.equal(pointInView(pose, 13, 1.62, -10, 4 / 3, 0.75), true);
  assert.equal(pointInView(pose, 14, 1.62, -10, 4 / 3, 0.75), false);
  assert.equal(pointInView(pose, 0, 9.4, -10, 4 / 3, 0.75), false);
  assert.equal(pointInView({ ...pose, pitch: 0.7 }, 0, 9.4, -10, 4 / 3, 0.75), true);
  assert.equal(pointInView({ ...pose, yaw: Math.PI / 2 }, -10, 1.62, 0, 4 / 3, 0.75), true);
});

test('an enemy is on the radar while seen, leaves a fading mark, and is gone after that', () => {
  const spotting = createRadarSpotting();
  const bot = enemy(1, 0, -10);
  let wall = true;
  const step = now => {
    stepRadarSpotting(spotting, { now, pose, bots: [bot], sightClear: () => !wall, ...view });
    return radarMarks(spotting, { now, pose, bots: [bot], showAll: false });
  };
  assert.deepEqual(step(1), [], 'behind a wall and never seen');
  wall = false;
  assert.equal(step(1.2)[0].ghost, false);
  bot.x = 2;
  assert.equal(step(1.25)[0].x, 2, 'the dot moves with the enemy');
  wall = true;
  step(1.4);
  bot.x = 8;
  const mark = step(1.6)[0];
  assert.equal(mark.ghost, true);
  assert.equal(mark.x, 2, 'the mark stays where the enemy was seen');
  const faded = step(1.25 + LAST_SEEN_SECONDS * 0.9)[0];
  assert.ok(faded.alpha < 0.3 && faded.alpha > 0);
  assert.deepEqual(step(1.3 + LAST_SEEN_SECONDS + 0.2), []);
});

test('a teammate\'s sight counts, a dead enemy is dropped and a dead player sees nothing', () => {
  const spotting = createRadarSpotting();
  const bot = enemy(1, 0, 10);
  const ally = { id: 2, team: 0, alive: true, x: 5, y: 0, z: 5, visibleEnemy: bot };
  const bots = [ally, bot];
  stepRadarSpotting(spotting, { now: 1, pose, bots, sightClear: () => true, ...view });
  assert.deepEqual(radarMarks(spotting, { now: 1, pose, bots, showAll: false }).map(mark => mark.id), [2, 1]);
  bot.alive = false;
  stepRadarSpotting(spotting, { now: 1.1, pose, bots, sightClear: () => true, ...view });
  assert.deepEqual(radarMarks(spotting, { now: 1.1, pose, bots, showAll: false }).map(mark => mark.id), [2]);
  // Back alive: nothing is remembered from the life before.
  Object.assign(bot, { alive: true, z: -10 });
  ally.visibleEnemy = null;
  stepRadarSpotting(spotting, { now: 2, pose, alive: false, bots, sightClear: () => true, ...view });
  assert.deepEqual(radarMarks(spotting, { now: 2, pose, bots, showAll: false }).map(mark => mark.id), [2]);
});

test('sight is traced eight times a second, and only for enemies inside the view', () => {
  const spotting = createRadarSpotting();
  const bots = [enemy(1, 0, -10), enemy(2, 0, 10), enemy(3, 1, -10)];
  let traces = 0;
  for (let frame = 0; frame < 40; frame++) {
    stepRadarSpotting(spotting, { now: frame / 20, pose, bots, sightClear: () => { traces++; return true; }, ...view });
  }
  assert.ok(traces >= 26 && traces <= 34, `${traces} traces in two seconds for two enemies in view`);
});

test('the radar setting: spotted, always in Practice, or always', () => {
  assert.equal(radarShowsAll('practice', true), true);
  assert.equal(radarShowsAll('practice', false), false);
  assert.equal(radarShowsAll('spotted', true), false);
  assert.equal(radarShowsAll('all', false), true);
  const spotting = createRadarSpotting();
  assert.equal(radarMarks(spotting, { now: 0, pose, bots: [enemy(1, 0, 10)], showAll: true }).length, 1);
});

test('marks say who is above, below, on the other level and shooting', () => {
  const spotting = createRadarSpotting();
  const bots = [enemy(1, 0, -5, { y: 4 }), enemy(2, 0, -5, { y: -4 }), enemy(3, 0, -5, { y: 1 })];
  noteRadarShot(spotting, 3, 10);
  const marks = radarMarks(spotting, { now: 10.1, pose, bots, showAll: true, lowerBelow: -3 });
  assert.deepEqual(marks.map(mark => mark.height), [1, -1, 0]);
  assert.deepEqual(marks.map(mark => mark.lower), [false, true, false]);
  assert.deepEqual(marks.map(mark => mark.firing), [false, false, true]);
  clearRadarSpotting(spotting);
  assert.equal(radarMarks(spotting, { now: 10.1, pose, bots, showAll: true })[2].firing, false);
});

test('a map with two levels switches its picture at the height its row gives', () => {
  const nuke = { posX: -3453, posY: 2887, scale: 7, image: 'de_nuke_radar.png', lower: 'de_nuke_lower_radar.png', lowerMax: -495 };
  const mirage = { posX: -3230, posY: 1713, scale: 5, image: 'de_mirage_radar.png' };
  assert.ok(Math.abs(lowerLevelBelow(nuke) - -12.57) < 0.01);
  // Nuke's A site is upstairs and its B site under it.
  assert.equal(overviewImage(nuke, 'de_nuke', -8.96), 'de_nuke_radar.png');
  assert.equal(overviewImage(nuke, 'de_nuke', -15.53), 'de_nuke_lower_radar.png');
  assert.equal(overviewImage(mirage, 'de_mirage', -50), mirage.image, 'a map with one level has one picture');
  assert.equal(overviewImage({ posX: 0, posY: 0, scale: 4 }, 'de_old', 0), 'de_old.png', 'a row without a picture name uses the map\'s');
  const [x, y] = overviewPoint(nuke, -26.34, 10.14);
  assert.ok(x > 250 && x < 300 && y > 260 && y < 300, `A site at ${x},${y}`);
});

test('the game\'s maps with two levels have both pictures', { skip: !gameFile('assets/scaleform/overviews') }, async () => {
  const folder = gameFile('assets/scaleform/overviews');
  const overviews = JSON.parse(await readFile(path.join(folder, 'overviews.json'), 'utf8'));
  for (const code of ['de_nuke', 'de_train', 'de_vertigo']) {
    const row = overviews[code];
    for (const file of [row.image, row.lower]) {
      const png = await readFile(path.join(folder, file));
      assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [512, 512], file);
    }
  }
});
