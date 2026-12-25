import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { attenuationAt, bulletPass, createClipStore, createWorldSound, gunSoundEvent, headshotCurve, hitSoundEvent, listenerAxes, listenerFor, muffle, nearShare,
  pickVoice, planCue, slowSoundRate, variantAt, wallBetween } from '../src/world-sound.mjs';
import { BOMB_ACTIONS, createWorldCueReader, grenadeSound, GRENADE_SOUNDS, ricochets, worldTakeCues } from '../src/world-sound-cues.mjs';
import { IMPACT_SURFACES, impactSurface, nameImpactSurfaces, surfaceOfImpact } from '../src/impact-surfaces.mjs';
import { exportCueTimes, clipTimeMap, takeSoundCues } from '../src/take-audio.mjs';
import { WEAPONS } from '../src/match.mjs';
import { CS2_WEAPON_DATA } from '../src/cs2-weapon-data.mjs';
import { wallSurfaceFor } from '../src/wall-surfaces.mjs';
import { STEP_SURFACES } from '../src/step-sounds.mjs';
import { gameFile } from './game-files.mjs';

// The table of the game's own sounds, when it was extracted on this computer.
const EXTRACTED = gameFile('assets/audio/world/index.json');

// The falloff of Weapon_AK47.Single in metres, as tools/cs2/extract-world-audio.py writes it.
const AK = [[0.635, 0.8, 1.5748, 1.5748], [0.762, 1, 0.05224, 0.05224], [4.463, 1, -0.03736, -0.02543], [11.176, 0.7353, -0.0237, -0.0237],
  [32.715, 0.3309, -0.01378, -0.01378], [63.5, 0.0147, -0.00614, -0.00614]];
const TABLE = {
  version: 1,
  files: ['ak1.ogg', 'ak2.ogg', 'ak3.ogg', 'far.ogg', 'con1.ogg', 'con2.ogg', 'dink.ogg', 'miss.ogg', 'fire.ogg', 'win.ogg', 'ric.ogg'],
  events: {
    'Weapon_AK47.Single': { files: [0, 1, 2], group: 'weapons', volume: 1.1, curve: AK, occlusion: 0.6, limit: 1, children: ['Weapon_AK47.SingleDistant'] },
    'Weapon_AK47.SingleDistant': { files: [3], group: 'weapons', volume: 0.5, pitchRandom: [-0.02, 0.02],
      curve: [[20.32, 0, 0, 0], [59.33, 0.54, 0.0018, -0.0329], [72.86, 0.0956, -0.0329, -0.0329]] },
    'Concrete.BulletImpact': { files: [4, 5], group: 'impacts', volume: 1, pitch: 1.1, curve: [[1, 1, 0, -0.1], [15.2, 0, 0, 0]], occlusion: 0.8 },
    'FX_RicochetSound.Ricochet_Legacy': { files: [10], group: 'impacts', volume: 0.3, curve: [[3, 1, 0, 0], [15.2, 0, 0, 0]] },
    'Player.DamageHeadShotArmor.AttackerFeedback': { files: [6], group: 'impacts', volume: 0.5, curve: [[2.6, 1, 0, 0], [28, 0.77, 0, 0]] },
    'Player.DamageHeadShotArmor.Onlooker': { files: [6], group: 'impacts', volume: 0.5, occlusion: 0.5,
      curve: [[0.559, 1, -0.08134, -0.08134], [7.576, 0.4292, -0.03717, -0.03717], [27.178, 0, -0.02157, -0.02157]] },
    'Player.DamageHeadShotArmor.Victim': { files: [6], group: 'impacts', volume: 0.75 },
    'BulletBy.Supersonic.Crack': { files: [7], group: 'impacts', volume: 1, pitch: 1.5 },
    'Inferno.Loop': { files: [8], group: 'utility', volume: 0.3, curve: [[0, 1, 0, 0], [30.5, 0, 0, 0]], loop: true },
    'UIPanorama.round_report_round_won': { files: [9], group: 'ui', volume: 0.7, flat: true },
    Step: { files: [], group: 'steps', volume: 0.9, curve: [[1.26, 0.45, 0.4, 0.4], [2.96, 1, -0.056, -0.056], [10.2, 0.489, -0.039, -0.039], [27.8, 0.03, -0.0276, -0.0276], [27.94, 0, 0, 0]], occlusion: 0.375 },
  },
};
const ears = { x: 0, y: 1.6, z: 0, yaw: 0, pitch: 0, roll: 0, firstPerson: true };

test('the level follows the game\'s curve: its points, between them, and flat beyond the ends', () => {
  for (const [metres, level] of AK) assert.ok(Math.abs(attenuationAt(AK, metres) - level) < 1e-9);
  assert.equal(attenuationAt(AK, 0), 0.8);
  assert.equal(attenuationAt(AK, 500), 0.0147);
  assert.equal(attenuationAt(undefined, 40), 1);
  let before = Infinity;
  for (let metres = 5; metres < 64; metres += 0.5) {
    const level = attenuationAt(AK, metres);
    assert.ok(level <= before + 1e-9 && level >= 0, `${metres} m`);
    before = level;
  }
  // A run is heard at CS distance: under half at 10 m, gone by 28 m (1100 units).
  assert.ok(attenuationAt(TABLE.events.Step.curve, 10.2) < 0.5);
  assert.equal(attenuationAt(TABLE.events.Step.curve, 28), 0);
});

test('walls between a sound and the ears muffle it by how thick they are', () => {
  // A wall of `thickness` metres across x = 5, `height` tall.
  const wall = (thickness, height = 100) => (from, vector, reach) => {
    if (Math.abs(vector[0]) < 1e-9) return null;
    const face = vector[0] > 0 ? 5 : 5 + thickness;
    const distance = (face - from[0]) / vector[0];
    if (distance <= 0 || distance > reach || from[1] + vector[1] * distance > height) return null;
    return { distance, normal: [-Math.sign(vector[0]), 0, 0] };
  };
  const listener = [0, 1.6, 0];
  assert.equal(wallBetween(wall(0.2), listener, [4, 1.6, 0]), 0);
  const thin = wallBetween(wall(0.2), listener, [12, 1.6, 0]), thick = wallBetween(wall(3), listener, [12, 1.6, 0]);
  assert.ok(thin >= 0.5 && thin < 0.65);
  assert.equal(thick, 1);
  // Over a low wall it still comes round.
  assert.equal(wallBetween(wall(3, 1.8), listener, [12, 1.6, 0]), 0.5);
  // An impact on the near face of the wall is not behind it.
  assert.equal(wallBetween(wall(3), listener, [5, 1.6, 0]), 0);

  assert.deepEqual(muffle(0, 0.6), { gain: 1, cutoff: 20000 });
  const heard = muffle(1, 0.6), whole = muffle(1, 1);
  assert.ok(heard.cutoff < 4000 && heard.cutoff > 1500 && heard.gain > 0.5);
  assert.ok(Math.abs(whole.cutoff - 700) < 1e-6 && Math.abs(whole.gain - 0.4) < 1e-9);
  assert.equal(muffle(1, 0).gain, 1);
});

test('a full voice pool gives up its least important voice, or refuses a sound that matters less', () => {
  const voices = [{ score: 0.5 }, { score: 0.1 }, { score: 0.9 }];
  assert.equal(pickVoice(voices, 0.01, 4), 3);
  assert.equal(pickVoice(voices, 0.3, 3), 1);
  assert.equal(pickVoice(voices, 0.05, 3), -1);
});

test('neighbouring sounds of a bank never share a sample, and every render picks the same', () => {
  for (const count of [2, 3, 5, 8]) {
    const picks = Array.from({ length: 200 }, (_, index) => variantAt(index, count));
    assert.ok(picks.every(pick => pick >= 0 && pick < count));
    assert.equal(new Set(picks).size, count);
    assert.deepEqual(picks, Array.from({ length: 200 }, (_, index) => variantAt(index, count)));
  }
  assert.equal(variantAt(7, 1), 0);
});

test('slow motion lowers the pitch, keeps it, or is silent', () => {
  assert.equal(slowSoundRate('pitch', 0.25), 0.25);
  assert.equal(slowSoundRate('pitch', 0.01), 0.05);
  assert.equal(slowSoundRate('natural', 0.25), 1);
  assert.equal(slowSoundRate('mute', 0.25), 0);
  assert.equal(slowSoundRate('mute', 1), 1);
  assert.equal(slowSoundRate('pitch', undefined), 1);
});

test('the listener is the camera: the eyes in first person, the free or path camera otherwise', () => {
  const pose = { x: 1, y: 2, z: 3, eyeY: 3.5, yaw: 0.5, pitch: -0.2, cameraOverride: { x: 9, y: 8, z: 7, yaw: 1, pitch: 0.1, roll: 0.3 } };
  assert.deepEqual(listenerFor(pose, 'pov'), { firstPerson: true, x: 1, y: 3.5, z: 3, yaw: 0.5, pitch: -0.2, roll: 0 });
  assert.deepEqual(listenerFor(pose, 'free'), { firstPerson: false, x: 9, y: 8, z: 7, yaw: 1, pitch: 0.1, roll: 0.3 });
  const close = (actual, expected) => expected.forEach((value, i) => assert.ok(Math.abs(actual[i] - value) < 1e-6, `${[...actual]}`));
  close(listenerAxes({ yaw: 0, pitch: 0, roll: 0 }), [0, 0, -1, 0, 1, 0]);
  close(listenerAxes({ yaw: Math.PI / 2, pitch: 0, roll: 0 }), [-1, 0, 0, 0, 1, 0]);
  close(listenerAxes({ yaw: 0, pitch: Math.PI / 2, roll: 0 }), [0, 1, 0, 0, 0, 1]);
  close(listenerAxes({ yaw: 0, pitch: 0, roll: Math.PI / 2 }), [0, 0, -1, -1, 0, 0]);
});

test('a shot brings its far-away layer, falls off with distance and passes the ears of whoever it misses', () => {
  const cue = { t: 0, world: true, what: 'gun', slot: 5, pos: [0, 1.6, -20], actor: 2, index: 0, to: [0.5, 1.6, 20] };
  const plans = planCue(TABLE, cue, ears, { cs2Name: () => 'AK-47' });
  assert.equal(plans.length, 3);
  const [shot, far, miss] = plans;
  assert.ok(shot.file <= 2 && far.file === 3 && miss.file === 7);
  assert.deepEqual(shot.pos, cue.pos);
  assert.ok(shot.key && !far.key, 'one shot at a time per gun, as the event says');
  assert.ok(shot.weight > far.weight);
  assert.ok(Math.abs(miss.pos[2]) < 0.1 && miss.rate === 1.5);
  // Your own shot does not whizz past you.
  assert.equal(planCue(TABLE, { ...cue, actor: -1 }, ears, { cs2Name: () => 'AK-47' }).length, 2);
  assert.equal(bulletPass([0, 1.6, -20], [0, 1.6, -5], ears), null, 'it stopped in a wall');
  assert.equal(bulletPass([10, 1.6, -20], [10, 1.6, 20], ears), null, 'too far to the side');
  assert.equal(nearShare('weapons', 0.5), 1);
  assert.equal(nearShare('weapons', 9), 0);
});

test('every Counter-Strike gun has a sound event', () => {
  for (const name of Object.keys(CS2_WEAPON_DATA)) {
    if (/knife|bayonet|karambit|daggers/i.test(name)) continue;
    assert.ok(gunSoundEvent(name), name);
  }
  assert.equal(gunSoundEvent('Vandal'), null);
  assert.equal(gunSoundEvent('USP-S'), 'Weapon_USP.SilencedShot');
  assert.equal(gunSoundEvent('USP-S', true), 'Weapon_USP.Single');
});

test('a headshot is heard where it landed: by the shooter, a spectator and an export; only a hit on the listener is in the head', () => {
  const hit = { t: 0, world: true, what: 'hit', zone: 'head', armored: true, killed: false, by: -1, actor: 3, pos: [0, 1.6, -30], index: 0 };
  assert.equal(hitSoundEvent(hit, 'Onlooker'), 'Player.DamageHeadShotArmor.Onlooker');
  assert.equal(hitSoundEvent({ zone: 'body', armored: false, killed: true }, 'Victim'), 'Player.DeathBody.Victim');
  const [own] = planCue(TABLE, hit, ears);
  assert.deepEqual(own.pos, hit.pos);
  assert.ok(own.placed && own.occlusion > 0, 'never spread over both ears, and a wall muffles it');
  const [near, middle, far, farther] = [5, 15, 30, 60].map(metres => attenuationAt(own.curve, metres));
  assert.ok(near > middle && middle > far && far > farther && farther > 0, `${near} ${middle} ${far} ${farther}`);
  assert.ok(far < 0.25, 'a long shot is faint');
  const [body] = planCue({ ...TABLE, events: { 'Player.DamageBodyArmor.AttackerFeedback': { files: [6], group: 'impacts', volume: 1 } } }, { ...hit, zone: 'body' }, ears);
  assert.deepEqual([body.pos, body.placed], [hit.pos, false], 'a hit in the body is as it was');
  const [spectator] = planCue(TABLE, hit, { ...ears, firstPerson: false });
  assert.equal(attenuationAt(spectator.curve, 30), 0);
  const [victim] = planCue(TABLE, { ...hit, actor: -1, by: 2 }, ears);
  assert.equal(victim.pos, null);
});

test('the player\'s own gun and feet are placed in the world once the camera has left his head', () => {
  const step = { t: 0, kind: 'step', surface: 'wood', gain: 0.8, index: 2, pos: [4, 0, 0] };
  const [plan] = planCue(TABLE, step, { ...ears, firstPerson: false });
  assert.deepEqual(plan.clip.step, { kind: 'step', surface: 'wood', gain: 1, index: 2 });
  assert.ok(Math.abs(plan.gain - 0.72) < 1e-9);
  assert.equal(planCue(TABLE, step, ears, { stepsOn: false }).length, 0);
  const [shot] = planCue(TABLE, { t: 0, action: 'fire', slot: 0, index: 0, pos: [4, 1, 0] }, ears, { cs2Name: () => null });
  assert.deepEqual(shot.clip.weapon, { action: 'fire', slot: 0, index: 0 });
});

test('the player\'s own grenade throw is heard once, from the weapon engine in first person and from the world outside it', () => {
  const table = { ...TABLE, events: { ...TABLE.events, 'HEGrenade.Throw': { files: [6], group: 'utility', volume: 1 } } };
  const [thrown] = createWorldCueReader({ weapon }).read([{ type: 'throw', pos: [0, 1.6, 0], data: { id: 1, slot: slotOf('HE Grenade') } }], 0);
  const pulled = { t: 0, action: 'fire', slot: slotOf('HE Grenade'), index: 0, pos: [0, 1.6, 0] };
  const count = (cue, listener, clip) => planCue(table, cue, listener, { isGrenade: slot => weapon(slot)?.category === 'Grenade', ownThrow: () => clip }).length;
  const outside = { ...ears, firstPerson: false };
  assert.equal(count(thrown, ears, true), 0, 'sfx.mjs plays it');
  assert.equal(count(thrown, ears, false), 1, 'sfx.mjs has no clip of it');
  assert.equal(count(thrown, outside, true), 1);
  assert.equal(count(pulled, outside, true), 0);
  // A bot's throw is the world's wherever the camera is.
  const [other] = createWorldCueReader({ weapon }).read([{ type: 'throw', pos: [0, 1.6, 0], data: { id: 1, slot: slotOf('HE Grenade'), actor: 3 } }], 0);
  assert.equal(count(other, ears, true), 1);
});

// --- What the take's events turn into ---------------------------------------------------------------------------------

const weapon = slot => WEAPONS[slot];
const slotOf = name => WEAPONS.findIndex(row => row.name === name);

test('events become cues: steps, shots, one impact per surface, wounds and deaths', () => {
  const reader = createWorldCueReader({ weapon });
  const read = rows => reader.read(rows, 2);
  assert.deepEqual(read([{ type: 'step', pos: [0, 0, 0], data: { surface: 'wood', gain: 0.8 } }]), [], 'the player\'s own feet have their own engine');
  const [step] = read([{ type: 'step', pos: [0, 0, 0], data: { surface: 'wood', gain: 0.8, actor: 1 } }]);
  assert.equal(step.what, 'step');
  const shot = read([{ type: 'shot', pos: [0, 1, 0], data: { actor: 1, to: [0, 1, -9] } },
    { type: 'impact', pos: [0, 1, -9], data: { actor: 1, kind: 'wall', normal: [0, 0, 1], surface: 'wood' } },
    { type: 'impact', pos: [0.1, 1, -9], data: { actor: 1, kind: 'wall', normal: [0, 0, 1], surface: 'wood' } },
    { type: 'impact', pos: [0, 1, -9], data: { actor: 1, kind: 'blood', normal: [0, 0, 1], tile: 0, size: 1, spin: 0 } }]);
  assert.deepEqual(shot.map(cue => cue.what === 'event' ? cue.name : cue.what), ['gun', 'Wood_Plank.BulletImpact']);
  const wound = read([{ type: 'hit', pos: [0, 1.6, 0], data: { actor: 1, by: 'player', zone: 'head', armored: true, killed: true } },
    { type: 'death', pos: [0, 0, 0], data: { actor: 1, zone: 'head', by: 'player' } }]);
  assert.deepEqual(wound.map(cue => cue.what), ['hit'], 'a headshot ends the scream');
  const older = read([{ type: 'death', pos: [0, 0, 0], data: { actor: 1, zone: 'body', by: 'player' } }]);
  assert.deepEqual(older.map(cue => cue.name ?? cue.what), ['hit', 'Player.Death']);
  assert.equal(older[0].killed, true);
  // A take that records its hits says so itself: this one died in a fire.
  assert.deepEqual(reader.read([{ type: 'death', pos: [0, 0, 0], data: { actor: 1, zone: 'body', by: 'player' } }], 2, false).map(cue => cue.name ?? cue.what), ['Player.Death']);
});

test('a bullet sings off the wall in the take exactly when it did live', () => {
  let some = 0;
  for (let n = 0; n < 400; n++) {
    const from = [n * 0.0137, 1.6, 0], to = [9 + n * 0.00313, 1.1234567, -0.7 - n * 0.0011], normal = [0, 0, 1];
    const kept = list => list.map(v => Math.round(v * 1000) / 1000);
    const live = ricochets('SolidMetal.BulletImpact', to, normal, from);
    assert.equal(ricochets('SolidMetal.BulletImpact', kept(to), normal, kept(from)), live);
    some += live;
  }
  assert.ok(some > 0 && some < 400, `${some}`);
});

test('a new map forgets the smokes and fires of the old one', () => {
  const reader = createWorldCueReader({ weapon });
  const burn = (slot, t) => reader.read([{ type: 'detonate', pos: [0, 0, 0], data: { id: t, slot: slotOf(slot), seed: 3 } }], t);
  burn('Smoke Grenade', 1);
  assert.equal(burn('Molotov', 2).some(cue => cue.what === 'loop' && cue.until > 3), false, 'the smoke puts it out');
  reader.reset();
  assert.equal(burn('Molotov', 3).some(cue => cue.what === 'loop' && cue.until > 9), true);
});

test('grenades: the way there, the blast, a fire that burns until smoke covers it, and a decoy that fires its gun', () => {
  const reader = createWorldCueReader({ weapon });
  const he = slotOf('HE Grenade'), molotov = slotOf('Molotov'), smoke = slotOf('Smoke Grenade'), decoy = slotOf('Decoy Grenade');
  const names = (type, slot, t = 0, data = {}) => reader.read([{ type, pos: [0, 0, 0], data: { id: 1, slot, ...data } }], t).map(cue => cue.name ?? cue.what);
  assert.deepEqual(names('pin', he), ['HEGrenade.PullPin_Grenade_Start']);
  assert.deepEqual(names('bounce', he), ['HEGrenade.Bounce']);
  assert.deepEqual(names('detonate', he), [], 'an older take\'s grenade only disappeared');
  assert.deepEqual(names('detonate', he, 0, { seed: 5 }), ['BaseGrenade.Explode']);
  assert.deepEqual(names('detonate', molotov, 0, { seed: 5, air: true }), ['Molotov.StartFailed']);
  const cues = reader.read([{ type: 'detonate', pos: [0, 0, 0], data: { id: 2, slot: molotov, seed: 5 } }], 10);
  const fire = cues.find(cue => cue.what === 'loop');
  assert.equal(fire.until, 17);
  assert.ok(names('detonate', smoke, 12, { seed: 5 }).includes('Molotov.Extinguish'));
  assert.ok(fire.until > 12 && fire.until < 13);
  const shots = reader.read([{ type: 'detonate', pos: [0, 0, 0], data: { id: 3, slot: decoy, seed: 9, weapon: slotOf('AK-47') } }], 20);
  assert.ok(shots.length > 3 && shots.every(cue => cue.what === 'gun' && cue.t > 20 && cue.t < 36));
  reader.read([{ type: 'clear' }], 24);
  assert.equal(shots[0].cut.at, 24);
  for (const kind of Object.keys(GRENADE_SOUNDS)) assert.ok(grenadeSound(kind, 'throw'));
});

test('the same take always gives the same cues, and an old one what its frames tell', () => {
  const frames = Array.from({ length: 64 }, (_, tick) => ({ x: 0, y: 0, z: 0, yaw: 0, pitch: 0, weapon: 0, bots: [[5, 0, 5, 0, 0, tick < 40 ? 100 : 0, tick === 10]],
    ...(tick === 20 && { shot: true, tracer: { start: [0, 1.6, 0], end: [0, 1.6, -9], impact: true, impacts: [{ pos: [0, 1.6, -9], normal: [0, 0, 1], kind: 'wall' }] } }),
    ...(tick === 39 && { shot: true, tracer: { start: [0, 1.6, 0], end: [5, 1, 5], hit: true, impacts: [{ pos: [5, 1, 5], normal: [0, 0, 1], kind: 'flesh' }] } }) }));
  const take = { tickRate: 64, frames };
  const options = { world: { weapon, walls: () => null } };
  const cues = takeSoundCues(take, options);
  assert.deepEqual(cues.map(cue => cue.name ?? cue.what ?? cue.action), ['gun', 'fire', 'Concrete.BulletImpact', 'fire', 'hit', 'Player.Death']);
  assert.deepEqual(takeSoundCues(JSON.parse(JSON.stringify(take)), options), cues);
  assert.ok(cues.every((cue, i) => i === 0 || cue.t >= cues[i - 1].t));
  assert.deepEqual(cues.find(cue => cue.action === 'fire').pos, [0, 1.62, 0]);
  // Without the world option the list is what it always was.
  assert.deepEqual(takeSoundCues(take), [{ t: 20 / 64, action: 'fire', slot: 0, index: 0 }, { t: 39 / 64, action: 'fire', slot: 0, index: 1 }]);
});

test('a fire that began before the clip is still heard in it, and its end is a sound of its own', () => {
  const rows = [{ tick: 0, type: 'detonate', pos: [0, 0, 0], data: { id: 1, slot: slotOf('Molotov'), seed: 3 } }];
  const cues = worldTakeCues({ tickRate: 64, frames: Array.from({ length: 640 }, () => ({})) }, rows, { weapon });
  assert.deepEqual(cues.filter(cue => cue.t > 1).map(cue => [cue.name, cue.t]), [['Inferno.FadeOut', 7]]);
  const placed = exportCueTimes(cues, 5, 9, clipTimeMap(5, 9, 0.5));
  assert.deepEqual(placed.map(({ cue, at }) => [cue.name, at]), [['Inferno.Loop', 0], ['Inferno.FadeOut', 4]]);
});

// --- Surfaces ---------------------------------------------------------------------------------------------------------

test('every surface a map can name has a sound, a mark and debris', () => {
  const table = EXTRACTED ? JSON.parse(readFileSync(EXTRACTED, 'utf8')) : null;
  for (const name of ['wood_door01', 'metal_oil_barrel', 'airduct_vent', 'garage_door', 'shipping_container', 'computer', 'claypot', 'cardboard_box', 'sheetrock',
    'plaster_wall', 'brick_wall', 'plastic_crate', 'sofa', 'rock_cliff', 'asphalt', 'bush_leaves', 'anything else']) {
    const surface = wallSurfaceFor(name);
    assert.ok(Object.hasOwn(IMPACT_SURFACES, surface), `${name} is ${surface}`);
  }
  for (const surface of STEP_SURFACES) assert.ok(Object.hasOwn(IMPACT_SURFACES, surface), surface);
  assert.equal(impactSurface('nonsense'), IMPACT_SURFACES.concrete);
  assert.equal(impactSurface(undefined), IMPACT_SURFACES.concrete);
  if (table) for (const { sound } of Object.values(IMPACT_SURFACES)) assert.ok(table.events[sound]?.files.length, sound);
});

test('an impact is on what its event says, or what the map has there', () => {
  // One wooden box around the origin (see deriveWallSurfaces).
  const walls = { names: ['wood'], bounds: new Float32Array([-1, 0, -1, 1, 2, 1]), surfaces: new Uint8Array([0]), cells: new Map([[0, [0]], [-1, [0]], [-100003, [0]], [-100004, [0]]]) };
  assert.equal(surfaceOfImpact({ pos: [1, 1, 0], surface: 'glass' }, walls), 'glass');
  assert.equal(surfaceOfImpact({ pos: [1, 1, 0] }, walls), 'wood');
  assert.equal(surfaceOfImpact({ pos: [3, 1, 0] }, walls), 'concrete');
  assert.equal(surfaceOfImpact({ pos: [1, 1, 0] }), 'concrete');
  const impacts = [{ pos: [1, 1, 0], kind: 'wall' }, { pos: [1, 1, 0], kind: 'flesh' }];
  nameImpactSurfaces(impacts, walls);
  assert.deepEqual(impacts.map(impact => impact.surface), ['wood', undefined]);
  assert.equal(ricochets('Wood_Plank.BulletImpact', [1, 2, 3], [0, 0, 1], [0, 0, 9]), false);
});

test('the extracted table has everything the game asks it for', { skip: !EXTRACTED }, () => {
  const { events, files } = JSON.parse(readFileSync(EXTRACTED, 'utf8'));
  for (const name of Object.keys(CS2_WEAPON_DATA)) {
    const event = gunSoundEvent(name);
    if (event) assert.ok(events[event]?.files.length, name);
  }
  for (const zone of ['head', 'body']) for (const armored of [true, false]) for (const killed of [true, false]) for (const who of ['AttackerFeedback', 'Onlooker', 'Victim']) {
    const name = hitSoundEvent({ zone, armored, killed }, who);
    assert.ok(events[name], name);
  }
  const reader = createWorldCueReader({ weapon });
  for (const action of BOMB_ACTIONS) {
    const [cue] = reader.read([{ type: 'bomb', pos: [0, 0, 0], data: { action } }], 0);
    assert.ok(events[cue.name]?.files.length, cue.name);
  }
  for (const [name, row] of Object.entries(events)) {
    for (const file of row.files) assert.ok(existsSync(path.join(path.dirname(EXTRACTED), files[file])), `${name}: ${files[file]}`);
    for (const child of row.children ?? []) assert.ok(events[child], `${name} -> ${child}`);
    if (row.curve) assert.ok(row.curve.every(([metres], i) => i === 0 || metres >= row.curve[i - 1][0]), name);
  }
});

// --- The engine, on a stand-in for Web Audio ---------------------------------------------------------------------------

function fakeAudio() {
  const made = { sources: [], panners: [], filters: [] };
  const param = value => ({ value, setTargetAtTime(next) { this.value = next; }, setValueAtTime(next) { this.value = next; }, linearRampToValueAtTime(next) { this.value = next; }, cancelScheduledValues() {} });
  const node = extra => ({ connect(next) { return next; }, disconnect() {}, ...extra });
  class AudioContext {
    constructor() {
      this.currentTime = 0;
      this.state = 'running';
      this.destination = node();
      this.listener = Object.fromEntries(['positionX', 'positionY', 'positionZ', 'forwardX', 'forwardY', 'forwardZ', 'upX', 'upY', 'upZ'].map(name => [name, param(0)]));
      made.context = this;
    }
    createGain() { return node({ gain: param(1) }); }
    createDynamicsCompressor() { return node({ threshold: param(0), knee: param(0), ratio: param(0), attack: param(0), release: param(0) }); }
    createBiquadFilter() { const filter = node({ frequency: param(0), Q: param(0) }); made.filters.push(filter); return filter; }
    createPanner() { const panner = node({ positionX: param(0), positionY: param(0), positionZ: param(0) }); made.panners.push(panner); return panner; }
    createBufferSource() {
      const source = node({ playbackRate: param(1), start(at) { this.startedAt = at; }, stop(at) { this.stoppedAt = at; } });
      made.sources.push(source);
      return source;
    }
  }
  return { AudioContext, made };
}
const settle = () => new Promise(resolve => setTimeout(resolve, 0));

test('the engine loads a sample once, plays it from its place, follows the camera and stops with the take', async t => {
  const { AudioContext, made } = fakeAudio();
  globalThis.AudioContext = AudioContext;
  t.after(() => { delete globalThis.AudioContext; });
  const loaded = [];
  const sound = createWorldSound({ table: TABLE, weapon: () => ({ cs2: 'AK-47' }), cast: () => () => null,
    loadClip: async file => { loaded.push(file); return { duration: 1, length: 48000, numberOfChannels: 1 }; } });
  sound.setConfig({ enabled: true, volume: 1 });
  sound.listen(ears);
  const shot = { t: 0, world: true, what: 'gun', slot: 5, pos: [0, 1.6, -30], actor: 2, index: 0 };
  sound.play(shot);
  assert.equal(made.sources.length, 0, 'not decoded yet');
  await settle();
  assert.equal(made.sources.length, 2, 'the shot and its far layer, a moment late');
  const gain = made.sources[0];
  assert.ok(gain.startedAt === 0);
  assert.deepEqual(made.panners[0].positionZ.value, -30);
  sound.play({ ...shot, index: 0 });
  await settle();
  assert.equal(loaded.length, new Set(loaded).size, 'each sample is loaded once');
  assert.equal(made.sources[0].stoppedAt, 0.1, 'the same gun cuts its last shot');
  sound.listen({ ...ears, x: 3 });
  assert.equal(made.context.listener.positionX.value, 3);

  // A fire burns while the clock is inside it, and pausing silences it.
  const fire = { t: 1, until: 8, world: true, what: 'loop', name: 'Inferno.Loop', id: 1, pos: [2, 0, 0], actor: -1, index: 0 };
  sound.listen(ears, { time: 2, loops: [fire] });
  await settle();
  made.context.currentTime = 1;
  sound.listen(ears, { time: 2.1, loops: [fire] });
  const burning = made.sources.at(-1);
  assert.equal(burning.loop, true);
  sound.listen(ears, { time: 2.2, loops: [fire], sounding: false });
  assert.ok(burning.stoppedAt > 0);

  sound.setConfig({ slow: 'mute' });
  const before = made.sources.length;
  sound.play(shot, 0.25);
  assert.equal(made.sources.length, before);
  sound.setConfig({ enabled: false });
  sound.play(shot);
  assert.equal(made.sources.length, before);
});

test('headshots sound from each head they hit, live, in review and in an export, with nothing in both ears at once', async t => {
  const { AudioContext, made } = fakeAudio();
  globalThis.AudioContext = AudioContext;
  t.after(() => { delete globalThis.AudioContext; });
  // Every way from a source to the output: without a panner on it a sound is flat.
  let flat = 0;
  const output = { value: null };
  const watch = context => {
    const make = context.createGain.bind(context);
    context.createGain = () => { const node = make(), connect = node.connect; node.connect = next => { if (next === output.value) flat += 1; return connect(next); }; return node; };
  };
  const armour = EXTRACTED ? JSON.parse(readFileSync(EXTRACTED, 'utf8')) : null;
  const heads = [[1, 1.65, -0.4], [-6, 1.7, -8], [20, 5.2, -35]];
  const rows = (killed, armored) => heads.map((pos, actor) => ({ type: 'hit', tick: 10, pos, data: { actor, by: 'player', weapon: 0, zone: 'head',
    ...(armored && { armored }), ...(killed && { killed }) } }));
  const cases = armour ? [[false, false], [false, true], [true, false], [true, true]] : [[false, true]];
  for (const [killed, armored] of cases) {
    const sound = createWorldSound({ table: armour ?? TABLE, weapon: () => ({ cs2: 'AK-47' }), loadClip: async () => ({ duration: 1, length: 48000, numberOfChannels: 1 }) });
    sound.setConfig({ enabled: true, volume: 1 });
    const name = `Player.${killed ? 'Death' : 'Damage'}HeadShot${armored ? 'Armor' : ''}`;
    sound.warm([`${name}.Onlooker`]);
    await settle();
    const places = from => [...new Set(made.panners.slice(from).map(({ positionX, positionY, positionZ }) => [positionX.value, positionY.value, positionZ.value].join()))].sort();
    const wanted = heads.map(String).sort();
    sound.listen(ears);
    // Live, and a review from the player's eyes.
    for (const cues of [createWorldCueReader({ weapon, live: true }).read(rows(killed, armored), 0), worldTakeCues({ tickRate: 64, frames: Array.from({ length: 20 }, () => ({})) }, rows(killed, armored), { weapon })]) {
      const [panners, sources] = [made.panners.length, made.sources.length];
      for (const cue of cues) sound.play(cue);
      assert.deepEqual(places(panners), wanted, name);
      assert.equal(made.panners.length - panners, made.sources.length - sources, 'every sample has its own place');
      assert.ok(made.sources.length > sources);
    }
    // An export.
    const cues = worldTakeCues({ tickRate: 64, frames: Array.from({ length: 20 }, () => ({})) }, rows(killed, armored), { weapon });
    const timeMap = clipTimeMap(0, 2), offline = new AudioContext();
    const mix = await sound.prepareMix(exportCueTimes(cues, 0, 2, timeMap), { timeMap, listenerAt: () => ears });
    output.value = offline.destination;
    const panners = made.panners.length, sources = made.sources.length;
    offline.suspend = () => Promise.resolve();
    offline.resume = () => {};
    const bus = [];
    watch(offline);
    const make = offline.createGain;
    offline.createGain = () => { const node = make(); bus.push(node); return node; };
    mix.schedule(offline, offline.destination, 2);
    await settle();
    assert.deepEqual(places(panners), wanted, `${name} in an export`);
    assert.equal(made.panners.length - panners, made.sources.length - sources);
    // The groups' own levels, and one level for each sample: a second gain beside the panner would be an unpanned share.
    assert.equal(bus.length, 5 + made.sources.length - sources);
    assert.equal(flat, 5, 'only the groups go straight to the output');
    flat = 0;
  }
  // Shot in the head himself, the player hears it in his own.
  const [mine] = planCue(TABLE, { t: 0, world: true, what: 'hit', zone: 'head', armored: true, killed: false, by: 2, actor: -1, pos: [0, 1.6, 0], index: 0 }, ears);
  assert.equal(mine.pos, null);
});

test('the falloff of a headshot goes on past the end of the game\'s curve', () => {
  const curve = headshotCurve([[0.559, 1, -0.08134, -0.08134], [7.576, 0.4292, -0.03756, -0.03756], [27.178, 0, -0.02189, -0.02189]]);
  let before = Infinity;
  for (let metres = 0.5; metres < 120; metres += 0.5) {
    const level = attenuationAt(curve, metres);
    assert.ok(level > 0 && level <= before + 1e-9, `${metres} m: ${level}`);
    before = level;
  }
  assert.ok(Math.abs(attenuationAt(curve, 7.576) - 0.4292) < 1e-9);
  assert.equal(headshotCurve(null), null);
});

test('a sound that has to wait for its wall check starts half muffled and is put right', async t => {
  const { AudioContext, made } = fakeAudio();
  globalThis.AudioContext = AudioContext;
  t.after(() => { delete globalThis.AudioContext; });
  const starts = [];
  const sound = createWorldSound({ table: TABLE, weapon: () => ({ cs2: 'AK-47' }), cast: () => from => { starts.push([...from]); return null; },
    loadClip: async () => ({ duration: 1, length: 48000, numberOfChannels: 1 }) });
  sound.setConfig({ enabled: true, volume: 1 });
  sound.warm(['Weapon_AK47.Single']);
  await settle();
  sound.listen(ears);
  for (let n = 0; n < 12; n++) sound.play({ t: 0, world: true, what: 'gun', slot: 5, pos: [n * 3 - 18, 1.6, -12], actor: n, index: n });
  assert.ok(starts.every(from => from[1] === 1.6), 'measured from the ears, the first sound too');
  assert.equal(made.filters.length, 4, 'the ones past the rays of a frame');
  const muffled = made.filters[0].frequency.value;
  assert.ok(muffled < 8000);
  sound.listen(ears);
  assert.equal(made.filters[0].frequency.value, 20000);
});

test('a fire takes on the speed the clip is played at', async t => {
  const { AudioContext, made } = fakeAudio();
  globalThis.AudioContext = AudioContext;
  t.after(() => { delete globalThis.AudioContext; });
  const sound = createWorldSound({ table: TABLE, loadClip: async () => ({ duration: 1, length: 48000, numberOfChannels: 1 }) });
  sound.setConfig({ enabled: true, volume: 1 });
  sound.warm(['Inferno.Loop']);
  await settle();
  const loops = [{ t: 1, until: 8, world: true, what: 'loop', name: 'Inferno.Loop', id: 1, pos: [2, 0, 0], actor: -1, index: 0 }];
  sound.listen(ears, { time: 2, loops });
  assert.equal(made.sources.at(-1).playbackRate.value, 1);
  sound.listen(ears, { time: 2.1, loops, speed: 0.5 });
  assert.equal(made.sources.length, 2);
  assert.ok(made.sources[0].stoppedAt >= 0);
  assert.equal(made.sources[1].playbackRate.value, 0.5);
  sound.listen(ears, { time: 2.2, loops, speed: 0.5 });
  assert.equal(made.sources.length, 2);
});

test('an export begins in the middle of a sound that was already going, at any slow motion', async t => {
  const { AudioContext } = fakeAudio();
  globalThis.AudioContext = AudioContext;
  t.after(() => { delete globalThis.AudioContext; });
  const sound = createWorldSound({ table: TABLE, weapon: () => ({ cs2: 'AK-47' }), loadClip: async () => ({ duration: 4, length: 192000, numberOfChannels: 1 }) });
  sound.setConfig({ enabled: true, volume: 1 });
  const cue = { t: 1.5, world: true, what: 'gun', slot: 5, pos: [0, 1.6, -5], actor: 2, index: 0 };
  const skipped = async (slow, speed) => {
    sound.setConfig({ slow });
    const timeMap = clipTimeMap(2, 6, speed), offline = new AudioContext();
    const mix = await sound.prepareMix(exportCueTimes([cue], 2, 6, timeMap), { timeMap, listenerAt: () => ears });
    const starts = [], make = offline.createBufferSource.bind(offline);
    offline.createBufferSource = () => { const source = make(); source.start = (at, from) => starts.push([at, from]); return source; };
    assert.ok(mix.schedule(offline, offline.destination, timeMap.duration) >= 1);
    return starts[0];
  };
  // Half a second into it, however slowly the clip runs; at its own pitch it is that much further on.
  assert.deepEqual(await skipped('pitch', 1), [0, 0.5]);
  assert.deepEqual(await skipped('pitch', 0.5), [0, 0.5]);
  assert.deepEqual(await skipped('natural', 0.5), [0, 1]);
});

test('a long export builds each sound shortly before it is heard, and the last shot of a gun still cuts the one before', async t => {
  const { AudioContext, made } = fakeAudio();
  globalThis.AudioContext = AudioContext;
  t.after(() => { delete globalThis.AudioContext; });
  const sound = createWorldSound({ table: TABLE, weapon: () => ({ cs2: 'AK-47' }), loadClip: async () => ({ duration: 1, length: 48000, numberOfChannels: 1 }) });
  sound.setConfig({ enabled: true, volume: 1 });
  const cues = Array.from({ length: 40 }, (_, n) => ({ t: n * 0.25, world: true, what: 'gun', slot: 5, pos: [0, 1.6, -5], actor: 2, index: n }));
  const timeMap = clipTimeMap(0, 10), offline = new AudioContext(), stops = [];
  let resumed = 0;
  offline.suspend = at => new Promise(resolve => { stops.push({ at, resolve }); });
  offline.resume = () => { resumed += 1; };
  const mix = await sound.prepareMix(exportCueTimes(cues, 0, 10, timeMap), { timeMap, listenerAt: () => ears });
  assert.equal(mix.schedule(offline, offline.destination, 10), 40);
  assert.ok(made.sources.length <= 3, 'only what begins at once');
  assert.equal(new Set(stops.map(stop => stop.at)).size, stops.length);
  for (const { at, resolve } of stops.sort((a, b) => a.at - b.at)) {
    const before = made.sources.length;
    offline.currentTime = at;
    resolve();
    await settle();
    for (const source of made.sources.slice(before)) assert.ok(source.startedAt >= at && source.startedAt < at + 0.6);
  }
  assert.equal(resumed, stops.length);
  assert.equal(made.sources.length, 40);
  made.sources.slice(0, -1).forEach((source, n) => assert.ok(Math.abs(source.stoppedAt - (n + 1) * 0.25 - 0.1) < 1e-9));
});

test('a decoy\'s later shots wait for their time and a new round cancels them', async t => {
  const { AudioContext, made } = fakeAudio();
  globalThis.AudioContext = AudioContext;
  t.after(() => { delete globalThis.AudioContext; });
  const sound = createWorldSound({ table: TABLE, weapon: () => ({ cs2: 'AK-47' }), loadClip: async () => ({ duration: 1, length: 48000, numberOfChannels: 1 }) });
  sound.setConfig({ enabled: true, volume: 1 });
  sound.warm(['Weapon_AK47.Single']);
  await settle();
  const cut = { at: Infinity };
  const shot = time => ({ t: time, world: true, what: 'gun', slot: 5, pos: [0, 1.6, -5], actor: 2, index: 0, cut });
  sound.hear([shot(1), shot(2), shot(3)], 1);
  const first = made.sources.length;
  assert.ok(first > 0);
  sound.listen(ears, { time: 1.5 });
  assert.equal(made.sources.length, first);
  sound.listen(ears, { time: 2.01 });
  assert.ok(made.sources.length > first);
  const second = made.sources.length;
  cut.at = 2.5;
  sound.listen(ears, { time: 3.01 });
  assert.equal(made.sources.length, second);
});

test('decoded samples stay within their budget, the ones unused longest going first', async () => {
  const store = createClipStore({ budget: 3 * 400, load: async file => (file === 'bad' ? null : { length: 100, numberOfChannels: 1 }) });
  for (const file of ['a', 'b', 'c']) await store.load(file);
  store.get('a');
  await store.load('d');
  assert.equal(store.get('b'), null);
  assert.ok(store.get('a') && store.get('c') && store.get('d'));
  assert.equal(store.bytes, 1200);
  assert.equal(await store.load('bad'), null);
});
