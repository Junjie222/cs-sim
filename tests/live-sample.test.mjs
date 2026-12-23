import assert from 'node:assert/strict';
import test from 'node:test';
import { createRollingClip, createSampleStore } from '../src/live-sample.mjs';
import { BOT_FALL_SECONDS, WEAPONS } from '../src/match.mjs';
import { cameraWithRecoil, createRecoil } from '../src/recoil.mjs';
import { createRecorder, parseReplay } from '../src/replay.mjs';

const GRENADE = WEAPONS.findIndex(weapon => weapon.category === 'Grenade');
const digest = 'a'.repeat(64);

/** A game in motion that changes everything it has in place, the way the app's does. */
function game({ bots = 3 } = {}) {
  const live = {
    player: { x: 1, y: 0, z: 2, vx: 6, vy: 0, vz: 0, yaw: 0.5, pitch: 0.1, grounded: true, crouched: false, teleport: false, ladder: null },
    crouchView: { eyeY: 1.62, stanceBlend: 0, wallCorrectionX: 0.1 },
    recoil: { ...createRecoil(), pitch: 0.05, yaw: -0.02 },
    ladderYaw: undefined,
    loadout: { health: 100, weapon: 0, shot: false, reloading: false, bots: Array.from({ length: bots }, (_, id) => ({ id, x: id, y: 0, z: 5,
      yaw: 0.2 * id, pitch: 0, health: 100, alive: true, crouched: id === 1, shot: false })) },
    practiceBots: false, skin: null, csTurn: [0, 0], sway: [0, 0], scopeLevel: 0, keys: 1, grenades: [], boost: null,
    equip: false, inspect: false, tracer: null,
  };
  const step = tick => {
    const { player, loadout, csTurn, grenades } = live;
    player.x += 0.05;
    player.yaw += 0.01;
    csTurn[0] = Math.sin(tick / 9) * 0.1;
    csTurn[1] = Math.cos(tick / 7) * 0.05;
    for (const bot of loadout.bots) { bot.x += 0.03; bot.shot = false; }
    loadout.shot = tick % 10 === 3;
    live.tracer = loadout.shot ? { start: [player.x, 1.5, 2], end: [9, 1, 2], impact: true } : null;
    if (loadout.bots[2]) loadout.bots[2].shot = tick % 12 === 5;
    if (tick === 20) grenades.push({ id: 7, slot: GRENADE, x: 0, y: 1, z: 0, vx: 4, vy: 2, vz: 0, age: 0 });
    for (const grenade of grenades) { grenade.x += 0.03; grenade.age += 1 / 128; }
    if (tick === 40) grenades.length = 0;
    if (tick === 30 && loadout.bots[0]) {
      Object.assign(loadout.bots[0], { health: 0, alive: false, deathAge: 0, deathElapsed: 0, deathZone: 'head', deathCrouched: true,
        deathYaw: 1.2, deathPitch: -0.1, deathPoint: [1, 1.6, 5], deathWallbang: true });
    }
    return tick === 15 ? ['jump'] : [];
  };
  return { live, step };
}

test('a sample keeps nothing of the game: later ticks do not change earlier ones', () => {
  const { live, step } = game();
  const store = createSampleStore(3);
  step(1); store.write(0, live);
  const first = structuredClone(store.read(0));
  for (let tick = 2; tick < 60; tick++) step(tick);
  store.write(1, live);
  store.read(1);
  assert.deepEqual(structuredClone(store.read(0)), first);
  assert.notDeepEqual(structuredClone(store.read(1)), first);
});

test('a sample has the fields a recorder expects, and undefined for what does not apply', () => {
  const { live, step } = game();
  step(1);
  const store = createSampleStore(1);
  const { pose, combat } = store.take(live);
  const seen = cameraWithRecoil(live.player, live.recoil);
  assert.ok(Math.abs(pose.yaw - seen.yaw) < 1e-12 && Math.abs(pose.pitch - seen.pitch) < 1e-12, 'the camera as it was seen');
  assert.equal(pose.x, live.player.x, 'not the drawn position, which leans off walls');
  assert.equal(pose.ladderYaw, undefined);
  assert.deepEqual(combat.csTurn, live.csTurn);
  for (const absent of ['sway', 'equip', 'inspect', 'scoped', 'scopeLevel', 'secondaryShot', 'practiceBots', 'tracer', 'botWeapon', 'thrownGrenades',
    'boostTeammate', 'botDeathAges', 'botDeathZones', 'botDeathWall', 'deathPoint', 'deathZone', 'deathYaw']) assert.equal(combat[absent], undefined, absent);
  assert.equal(combat.botCrouch, 2);
  assert.deepEqual(combat.bots[1], [live.loadout.bots[1].x, 0, 5, 0.2, 0, 100, false]);

  Object.assign(live.loadout.bots[0], { health: 0, alive: false, deathCrouched: true });
  Object.assign(live, { csTurn: null, sway: [0.01, 0], scopeLevel: 2, equip: true, practiceBots: true,
    boost: { x: 1, y: 2, z: 3, yaw: 0.4, speed: 5, crouched: true } });
  live.recoil.pitch = 0.9;
  Object.assign(live.loadout, { health: 0, playerDeathZone: 'leg', playerDeathYaw: 1, playerDeathPoint: [1, 2, 3], pistolRound: true, botWeaponSlot: 1 });
  store.take(live);
  assert.deepEqual(combat.sway, [0.01, 0]);
  assert.equal(combat.csTurn, undefined);
  assert.equal(combat.scoped && combat.scopeLevel, 2);
  assert.ok(combat.equip && combat.practiceBots);
  assert.equal(combat.recoilPitch, 0.35, 'held to what a take may store');
  assert.deepEqual(combat.boostTeammate, live.boost);
  assert.equal(combat.botWeapon, 1);
  assert.deepEqual([combat.deathZone, combat.deathYaw, combat.deathPitch, combat.deathPoint], ['leg', 1, undefined, [1, 2, 3]]);
  // An unknown death reads as an old one that hit the body.
  assert.deepEqual(combat.botDeathElapsed, [BOT_FALL_SECONDS, null, null]);
  assert.deepEqual(combat.botDeathZones, ['body', null, null]);
  assert.deepEqual(combat.botDeathYaws, [null, null, null]);
  assert.equal(combat.botCrouch, 3, 'a corpse keeps the stance it died in');
  assert.equal(combat.botDeathWall, undefined);
});

test('a CS2 scope is kept with its error while it is up, and a silencer that is off', () => {
  const { live } = game();
  const store = createSampleStore(1);
  Object.assign(live, { scopeLevel: 1, zoomFov: 40 });
  Object.assign(live.loadout, { accuracy: { value: 0.0125 }, unsilenced: true });
  let { combat } = store.take(live);
  assert.deepEqual([combat.zoomFov, combat.inaccuracy, combat.unsilenced], [40, 0.0125, true]);
  Object.assign(live, { scopeLevel: 0 });
  live.loadout.unsilenced = false;
  ({ combat } = store.take(live));
  assert.deepEqual([combat.zoomFov, combat.inaccuracy, combat.unsilenced], [undefined, undefined, undefined]);
});

test('a bot row that fired is a new one every time it is read', () => {
  const { live } = game();
  const store = createSampleStore(1);
  const quiet = store.take(live).combat.bots[2];
  assert.equal(store.take(live).combat.bots[2], quiet, 'the others are reused');
  live.loadout.bots[2].shot = true;
  const fired = store.take(live).combat.bots[2];
  assert.notEqual(fired, quiet);
  assert.notEqual(store.take(live).combat.bots[2], fired);
  live.loadout.bots[2].shot = false;
  assert.notEqual(store.take(live).combat.bots[2], fired);
  assert.equal(fired[6], true, 'and stays as the view last saw it');
});

const recorder = readMapProps => createRecorder({ mapId: 'haven', tickRate: 128, sceneSha256: digest, readMapProps });
const prop = (x, visible = true) => ({ id: 'door', meshSha256: digest, p: [x, 0, 0], q: [0, 0, 0, 1], s: [1, 1, 1], visible });

test('the F10 clip is the recording of the same seconds', () => {
  const { live, step } = game();
  let door = [prop(0)];
  const recording = recorder(() => door);
  const sample = createSampleStore(1);
  const clip = createRollingClip({ seconds: 1, tickRate: 128 });
  for (let tick = 0; tick < 100; tick++) {
    const markers = step(tick);
    if (tick > 50) door = [prop(tick / 10)];
    const world = tick % 9 === 0 ? [{ type: 'step', pos: [live.player.x, 0, 2], data: { surface: 'wood', gain: 0.8, foot: 'left' } }] : [];
    const { pose, combat } = sample.take(live);
    recording.capture(pose, markers, combat, world);
    clip.push(tick, live, markers, world, door);
  }
  assert.equal(clip.length, 100);
  const saved = recorder(clip.readMapProps);
  clip.copyTo(saved);
  const expected = recording.finish(), take = saved.finish();
  assert.deepEqual(take, expected);
  // Each part really moved, so equal means something.
  assert.notDeepEqual(take.frames[10].csTurn, take.frames[60].csTurn);
  assert.notEqual(take.frames[25].thrownGrenades[0].x, take.frames[35].thrownGrenades[0].x);
  assert.equal(take.frames[50].thrownGrenades, undefined);
  assert.ok(take.mapProps[0].keys.length > 1);
  assert.equal(take.takeEvents.rows.length, 12);
  const text = JSON.stringify(take);
  assert.deepEqual(parseReplay(text, ['haven']), JSON.parse(text), 'and opens again');
});

test('the clip keeps the last seconds only, and starts over after a gap, a clear or a release', () => {
  const { live, step } = game({ bots: 0 });
  const clip = createRollingClip({ seconds: 0.25, tickRate: 128 });
  const saved = () => { const rec = recorder(); clip.copyTo(rec); return rec.finish(); };
  let tick = 0;
  const play = count => { for (let i = 0; i < count; i++, tick++) { step(tick); clip.push(tick, live, [], []); } };
  play(50);
  assert.equal(clip.length, 32);
  const last = live.player.x;
  const take = saved();
  assert.ok(Math.abs(take.frames.at(-1).x - last) < 1e-9);
  assert.ok(Math.abs(take.frames[0].x - (last - 31 * 0.05)) < 1e-9, 'oldest first');
  tick += 5;
  play(3);
  assert.equal(clip.length, 3, 'ticks that were not kept cut the clip');
  clip.clear();
  assert.equal(clip.length, 0);
  assert.equal(saved(), null);
  play(2);
  assert.equal(clip.length, 2);
  clip.release();
  assert.equal(clip.length, 0);
  play(2);
  assert.equal(clip.length, 2, 'and takes its room again when it is switched back on');
});

test('a clip that starts while a smoke stands gets it on its first tick', () => {
  const { live, step } = game({ bots: 0 });
  const clip = createRollingClip({ seconds: 0.25, tickRate: 128 });
  for (let tick = 0; tick < 50; tick++) { step(tick); clip.push(tick, live, [], []); }
  assert.equal(clip.firstTick, 18);
  const rec = recorder();
  clip.copyTo(rec, [{ type: 'detonate', pos: [1, 0, 2], data: { id: 4, slot: 39, seed: 7, age: 3.5 } }]);
  const [row] = rec.finish().takeEvents.rows;
  assert.ok(JSON.stringify(row).includes('3.5'));
});
test('the shot that empties a magazine is marked, and only that one', () => {
  const { live } = game();
  const store = createSampleStore(1);
  const gun = WEAPONS.findIndex(weapon => weapon.magazine > 1 && !weapon.melee && weapon.category !== 'Grenade');
  const marked = patch => { Object.assign(live.loadout, { weapon: gun, shot: true, ammo: 0 }, patch); store.write(0, live); return store.read(0).combat.lastRound; };
  assert.equal(marked({}), true);
  assert.equal(marked({ ammo: 1 }), undefined);
  assert.equal(marked({ shot: false }), undefined);
  assert.equal(marked({ weapon: GRENADE }), undefined);
  const recorder = createRecorder({ mapId: 'ascent', tickRate: 128 });
  marked({});
  const { pose, combat } = store.read(0);
  recorder.capture(pose, [], combat);
  assert.equal(parseReplay(JSON.stringify(recorder.finish()), ['ascent']).frames[0].lastRound, true);
});
