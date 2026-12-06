import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildDirectorProject,
  createStandaloneDirectorProject,
  decodeActorTrack,
  describeDirectorProject,
  forStockDirector,
  inspectDirectorProject,
  worldPoseToDirector,
} from '../src/director.mjs';
import { FIREFLY_SLOT } from '../src/match.mjs';
import { preparedKnifeKey } from '../src/director-weapons.mjs';
import { createRecorder, parseReplay } from '../src/replay.mjs';

const actorId = '973da39a-1617-4657-988e-54f66d0702b0';
const otherId = 'd15e33f8-c93a-41f1-8ab9-e10a2ce0a32c';
const actor = {
  Id: actorId, Name: 'Stunt actor', Kind: 'actor', X: 500, Y: -300, Z: 25, Yaw: 0,
  Actor: { Agent: 'Wushu', Weapon: 'Melee' },
};
const otherTrack = {
  Property: `object.${otherId}.x`, Keys: [{ TimeMs: 250, Value: [15], Ease: 'linear' }],
};
const base = {
  Format: 'mvm-cine-project-1', Demo: { Sha256: 'a'.repeat(64), PathHint: 'saved.vrf' },
  SceneObjects: [actor, { Id: otherId, Name: 'Set light', Kind: 'point' }],
  SceneKeys: [otherTrack], PlayheadMs: 1000, ActiveTab: 'player', Shots: [], Notes: 'Keep scene notes.',
};
const pose = { x: 3, y: 0, z: 2, vx: 0, vy: 0, vz: 0, yaw: 0, pitch: 0, grounded: true, crouched: false };

test('a standalone Source take preserves its recorded scene and actors without a map replay', () => {
  const sceneSha256 = 'c'.repeat(64);
  const recorder = createRecorder({ mapId: 'local-skirmish-a', sceneSha256, tickRate: 128, agentCode: 'Wushu' });
  recorder.capture(pose);
  recorder.capture({ ...pose, x: 3.5 });
  const replay = parseReplay(JSON.stringify(recorder.finish()), ['local-skirmish-a']);
  assert.equal(replay.sceneSha256, sceneSha256);
  const sourceScene = { MapId: replay.mapId, MapCode: 'Skirmish_A', SceneSha256: sceneSha256 };
  const options = { replay, sourceScene, demoSha256: 'd'.repeat(64), startMs: 0 };
  const text = createStandaloneDirectorProject(options);
  const project = JSON.parse(text);
  assert.equal(project.Demo.PathHint, '');
  assert.deepEqual(project.Demo.SourceTake, { ...sourceScene, StartMs: 0, InSeconds: 0, OutSeconds: 1 / 128 });
  assert.equal(project.Shots[0].DemoId, options.demoSha256);
  assert.equal(project.SceneObjects.length, 1);
  assert.equal(project.SelectedActorId, project.SceneObjects[0].Id);
  assert.deepEqual(project.HiddenPlayers, [0]);
  assert.throws(() => forStockDirector(text), /supports Source recordings/);
  assert.throws(() => createStandaloneDirectorProject({ ...options, sourceScene: { ...sourceScene, SceneSha256: 'f'.repeat(64) } }), /differs/);
  assert.throws(() => createStandaloneDirectorProject({ ...options, sourceScene: { ...sourceScene, MapId: 'local-bind' } }), /differs/);
});

function makeReplay(poses = [pose, { ...pose, x: 4, y: 0.5, z: 0, yaw: Math.PI / 2, pitch: Math.PI / 6, crouched: true }], tickRate = 2) {
  const recorder = createRecorder({ mapId: 'training', tickRate });
  for (const sample of poses) recorder.capture(sample);
  return recorder.finish();
}

function build(project = base, settings = {}) {
  return JSON.parse(buildDirectorProject({
    text: JSON.stringify(project), replay: makeReplay(), actorId, ...settings,
  }));
}

test('exports the runboost teammate as a separate editable Director actor with its stance', () => {
  const teammate = { x: 3, y: 2, z: -8, yaw: 0, speed: 0, crouched: true };
  const next = { ...teammate, x: 4, z: -7, speed: 4, crouched: false };
  const recorder = createRecorder({ mapId: 'training', tickRate: 2 });
  recorder.capture(pose, [], { boostTeammate: teammate });
  recorder.capture(pose, [], { boostTeammate: next });
  const replay = recorder.finish();
  const text = createStandaloneDirectorProject({ demoSha256: 'a'.repeat(64), demoPath: 'saved.vrf', replay });
  const project = JSON.parse(text);
  const ally = project.SceneObjects.find(row => row.Name === 'Runboost teammate');
  const samples = decodeActorTrack(ally.Actor.Track);
  assert.notEqual(ally.Actor.Agent, project.SceneObjects[0].Actor.Agent);
  assert.deepEqual(samples.map(s => [s.x, s.y, s.z, s.crouch]), [[300, 800, 200, 1], [400, 700, 200, 0]]);
  const anchoredAlly = build(base, { replay }).SceneObjects.find(row => row.Name === 'Runboost teammate');
  assert.equal(anchoredAlly.Actor.Track.StartMs, 1000);
  assert.equal(decodeActorTrack(anchoredAlly.Actor.Track).at(-1).crouch, 0);
});

test('a trimmed portal take holds the entrance until one millisecond before arrival', () => {
  const replay = makeReplay([pose, pose, { ...pose, x: 85, teleport: true }, { ...pose, x: 86 }], 128);
  const project = build(base, { replay, inSeconds: 0.5 / 128, outSeconds: 2 / 128, startMs: 0 });
  const rows = decodeActorTrack(project.SceneObjects[0].Actor.Track);
  assert.equal(rows.at(-1).timeMs - rows.at(-2).timeMs, 1);
  assert.equal(rows.at(-2).x, rows[0].x);
  assert.equal(rows.at(-2).y, rows[0].y);
  assert.ok(Math.hypot(rows.at(-1).x - rows[0].x, rows.at(-1).y - rows[0].y) > 8000);
});

test('exposes eligible actor names and the saved playhead', () => {
  assert.deepEqual(describeDirectorProject(`\uFEFF${JSON.stringify(base)}`), {
    actors: [{ id: actorId, name: 'Stunt actor' }], playheadMs: 1000,
  });
  assert.deepEqual(describeDirectorProject(JSON.stringify({ ...base, SceneObjects: null })).actors, []);
  assert.throws(() => describeDirectorProject('{}'), /format/i);
});

test('anchors feet, facing, crouch, and aim into a compact ActorTrack with zero added SceneKeys', () => {
  const project = build();
  assert.deepEqual(project.Demo, base.Demo);
  assert.deepEqual(project.Shots, base.Shots);
  assert.equal(project.Notes, base.Notes);
  assert.deepEqual(project.SceneKeys, [otherTrack]);
  assert.deepEqual(project.WorkArea, { StartMs: 1000, EndMs: 1500 });
  assert.equal(project.ActiveTab, 'shot');
  assert.equal(project.PlayheadMs, 1000);

  const exportedActor = project.SceneObjects.find(o => o.Id === actorId);
  const rows = decodeActorTrack(exportedActor.Actor.Track);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].timeMs, 1000);
  assert.equal(rows[1].timeMs, 1500);
  assert.ok(Math.abs(rows[0].x - 500) < 1e-3 && Math.abs(rows[1].x - 700) < 1e-3);
  assert.ok(Math.abs(rows[0].y - (-300)) < 1e-3 && Math.abs(rows[1].y - (-400)) < 1e-3);
  assert.ok(Math.abs(rows[0].z - 25) < 1e-3 && Math.abs(rows[1].z - 75) < 1e-3);
  assert.ok(Math.abs(rows[0].yaw - 0) < 1e-3 && Math.abs(rows[1].yaw - 90) < 1e-3);
  assert.ok(Math.abs(rows[1].pitch - 30) < 1e-3);
  assert.equal(rows[0].crouch, 0);
  assert.equal(rows[1].crouch, 1);
});

test('uses fractional trim endpoints for the anchor and placement', () => {
  const project = build(base, { startMs: 450, inSeconds: 0.125, outSeconds: 0.375 });
  assert.deepEqual(project.WorkArea, { StartMs: 450, EndMs: 700 });
  const rows = decodeActorTrack(project.SceneObjects[0].Actor.Track);
  assert.equal(rows[0].timeMs, 450);
  assert.equal(rows[0].x, 500);
  assert.equal(rows[1].timeMs, 700);
  assert.ok(Math.abs(rows[1].x - (500 + 100 * Math.cos(Math.PI / 8) -
    50 * Math.sin(Math.PI / 8))) < 1e-2);
});

test('protects existing overlapping SceneKeys on the target actor and keeps disjoint keys', () => {
  const x = times => ({
    Property: `object.${actorId}.x`, Keys: times.map(TimeMs => ({ TimeMs, Value: [25], Ease: 'linear' })),
  });
  assert.throws(() => build({ ...base, SceneKeys: [x([1250])] }), /overlap/i);
  assert.throws(() => build({ ...base, SceneKeys: [x([800, 1600])] }), /overlap/i);
  const project = build({ ...base, SceneKeys: [x([800])] });
  assert.equal(project.SceneKeys.find(t => t.Property === `object.${actorId}.x`).Keys.length, 1);
  assert.ok(project.SceneObjects[0].Actor.Track);
});

test('keeps dense 128Hz takes compact in ActorTrack without spamming campath or scene keys', () => {
  const samples = Array.from({ length: 1801 }, (_, index) => ({ ...pose, x: index / 75 }));
  const project = build(base, { replay: makeReplay(samples, 128) });
  const rows = decodeActorTrack(project.SceneObjects[0].Actor.Track);
  assert.ok(rows.length >= 200 && rows.length <= 1801);
  assert.equal(rows[0].timeMs, 1000);
  assert.equal(rows.at(-1).timeMs, 15063);
  assert.ok(rows.every((row, index) => !index || row.timeMs > rows[index - 1].timeMs));
  assert.deepEqual(project.SceneKeys, [otherTrack]);
});

test('reports invalid capture ranges and actors with authored actions', () => {
  assert.throws(() => build(base, { inSeconds: 0.4, outSeconds: 0.3 }), /range/i);
  assert.throws(() => build(base, { startMs: 86400000 }), /timeline/i);
  assert.throws(() => build(base, { actorId: otherId }), /actor/i);
  assert.throws(() => build({
    ...base, SceneObjects: [{ ...actor, Actor: { ...actor.Actor, Actions: [{ TimeMs: 1200, Kind: 'jump' }] } }],
  }), /authored actions/i);
});

test('auto-creates a world actor when project has no actors without polluting Shots with 1000 keys', () => {
  const emptyProject = {
    ...base,
    Name: 'Edit Hope',
    SceneObjects: [],
    SceneKeys: [],
    Shots: [{ Id: '11111111-1111-4111-8111-111111111111', Name: 'Campath 1', DemoId: base.Demo.Sha256,
      Keys: [{ Id: '22222222-2222-4222-8222-222222222222', TimeMs: 1000, X: 1200, Y: 400, Z: 260, Yaw: 0, Pitch: 0, Roll: 0, Fov: 76, Cut: false }] }],
  };
  const info = inspectDirectorProject(JSON.stringify(emptyProject));
  assert.equal(info.name, 'Edit Hope');
  assert.equal(info.actors.length, 0);
  assert.equal(info.shots, 1);

  const exported = JSON.parse(buildDirectorProject({
    text: JSON.stringify(emptyProject),
    replay: makeReplay(),
    createActor: true,
    agentCode: 'Wushu',
    weaponCode: 'AK',
    exportCamera: true,
  }));
  assert.equal(exported.SceneObjects.length, 1);
  assert.equal(exported.SceneObjects[0].Kind, 'actor');
  assert.equal(exported.SceneObjects[0].Actor.Agent, 'Wushu');
  assert.equal(exported.SceneObjects[0].X, 1200);
  assert.equal(exported.SceneObjects[0].Z, 100);
  assert.equal(exported.SceneKeys.length, 0);
  assert.equal(exported.Shots.length, 1);
  assert.equal(exported.SelectedActorId, exported.SceneObjects[0].Id);
  assert.equal(exported.ActiveTab, 'player');
});

test('creates a clean 0-keyframe standalone project with HiddenPlayers, bots + deaths, and full 1P weapon events', () => {
  const havenPose1 = { x: 52.04, y: 3.16, z: -89.72, vx: 0, vy: 0, vz: 0, yaw: 0, pitch: 0.1, grounded: true, crouched: false };
  const havenPose2 = { x: 50.0, y: 3.16, z: -91.72, vx: 0, vy: 0, vz: 0, yaw: Math.PI / 2, pitch: 0, grounded: true, crouched: true };
  const recorder = createRecorder({ mapId: 'local-haven', tickRate: 8, agentCode: 'Wushu', weaponSkins: { 0: 'rifle-skin', [FIREFLY_SLOT]: 'knife-skin' } });
  recorder.capture(havenPose1, [], {
    weapon: 0, shot: true, practiceBots: true,
    bots: [[55, 3.16, -92, 0.5, 0, 100, false], [58, 3.16, -90, -0.5, 0, 100, true]],
  });
  recorder.capture(havenPose1, [], {
    weapon: 0, reloading: true, practiceBots: true,
    bots: [[55, 3.16, -92, 0.5, 0, 0, false], [58, 3.16, -90, -0.5, 0, 100, false]],
  });
  recorder.capture(havenPose1, [], {
    weapon: 0, reloading: false, inspect: true, practiceBots: true,
    bots: [[55, 3.16, -92, 0.5, 0, 0, false], [58, 3.16, -90, -0.5, 0, 100, false]],
  });
  recorder.capture(havenPose2, [], {
    weapon: FIREFLY_SLOT, equip: true, practiceBots: true,
    bots: [[55, 3.16, -92, 0.5, 0, 0, false], [58, 3.16, -90, -0.5, 0, 100, false]],
  });
  recorder.capture(havenPose2, [], {
    weapon: FIREFLY_SLOT, shot: true, secondaryShot: true, practiceBots: true,
    bots: [[55, 3.16, -92, 0.5, 0, 0, false], [58, 3.16, -90, -0.5, 0, 100, false]],
  });
  const take = recorder.finish();

  const w1 = worldPoseToDirector(havenPose1);
  assert.ok(Math.abs(w1.x - 5204) < 1e-6);
  assert.ok(Math.abs(w1.y - 8972) < 1e-6);
  assert.ok(Math.abs(w1.z - 316) < 1e-6);
  assert.equal(w1.actorYaw, 90);
  assert.equal(w1.cameraYaw, 0);

  const raw = createStandaloneDirectorProject({
    name: 'Haven Take 1',
    demoSha256: 'b'.repeat(64),
    demoPath: 'C:\\Demos\\haven.vrf',
    replay: take,
    agentCode: 'Wushu',
    weaponCode: 'AK',
    weaponCodes: { 0: 'AK', [FIREFLY_SLOT]: 'Melee' },
    exportCamera: true,
    startMs: 5000,
    now: new Date('2026-11-24T00:00:00.000Z'),
  });
  const project = JSON.parse(raw);
  assert.equal(project.Format, 'mvm-cine-project-1');
  assert.equal(project.Name, 'Haven Take 1');
  assert.equal(project.PlayheadMs, 5000);
  assert.deepEqual(project.WorkArea, { StartMs: 5000, EndMs: 5500 });
  assert.equal(project.ActiveTab, 'player');
  assert.equal(project.SelectedActorId, project.SceneObjects[0].Id);

  // Zero keyframe clutter: empty Campath 1 and omitted SceneKeys.
  assert.equal(project.Shots.length, 1);
  assert.equal(project.Shots[0].Name, 'Campath 1');
  assert.equal(project.Shots[0].Interpolation, 'Cinematic');
  assert.equal(project.Shots[0].Keys.length, 0);
  assert.equal(project.SceneKeys, undefined);

  // Original demo players hidden and ghost demo audio muted.
  assert.deepEqual(project.HiddenPlayers, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  assert.equal(project.NativeAudioEnabled, false);

  // Runner + 2 exported bots.
  assert.equal(project.SceneObjects.length, 3);
  const runner = project.SceneObjects[0];
  assert.equal(runner.Actor.Agent, 'Wushu');
  assert.equal(runner.Actor.Weapon, 'AK');
  assert.equal(runner.Actor.Skin, 'rifle-skin');
  assert.deepEqual(runner.Actor.Shots, [5000]);
  assert.deepEqual(runner.Actor.EquipmentChanges, [
    { TimeMs: 5000, Weapon: 'AK', Skin: 'rifle-skin' },
    { TimeMs: 5375, Weapon: 'Melee', Skin: 'knife-skin' },
  ]);
  assert.deepEqual(runner.Actor.PovEvents.map(e => e.Kind), ['reload', 'inspect', 'equip', 'attack_alt']);
  assert.equal(runner.Actor.PovEvents[0].EndMs, 5250);
  const runnerRows = decodeActorTrack(runner.Actor.Track);
  assert.ok(Math.abs(runnerRows[0].x - 5204) < 1e-2);
  assert.ok(Math.abs(runnerRows[0].y - 8972) < 1e-2);

  // Bot 1 died at tick 1 (5125ms) and deduplicated its stationary track cleanly.
  const bot1 = project.SceneObjects[1];
  assert.equal(bot1.Actor.IsBot, true);
  assert.equal(bot1.Actor.Agent, 'Vampire');
  assert.deepEqual(bot1.Actor.Actions, [{ TimeMs: 5125, Kind: 'death', Clip: 'TP_Core_Death_Head_Front_SM' }]);
  assert.equal(decodeActorTrack(bot1.Actor.Track).length, 2);

  // Bot 2 fired at tick 0 (5000ms) and stayed alive.
  const bot2 = project.SceneObjects[2];
  assert.equal(bot2.Actor.IsBot, true);
  assert.deepEqual(bot2.Actor.Shots, [5000]);
  assert.equal(bot2.Actor.Actions, undefined);
});

test('exports grounded transitions, actual equipment and converts cleanly for stock Director', () => {
  const recorder = createRecorder({ mapId: 'training', tickRate: 8, agentCode: 'Wushu', weaponSkins: { 0: 'rifle-skin' } });
  for (let i = 0; i < 6; i++) recorder.capture({ ...pose, grounded: i === 0 || i > 3, y: [0, 1, 2, 1, 0, 0][i] }, [], { weapon: i < 3 ? 0 : 1 });
  const text = createStandaloneDirectorProject({ demoSha256: 'a'.repeat(64), demoPath: 'test.vrf', replay: recorder.finish(), weaponCodes: { 0: 'AK', 1: 'Melee' } });
  const project = JSON.parse(text);
  const settings = project.SceneObjects[0].Actor;
  assert.deepEqual(settings.Airborne, [{ StartMs: 5125, ApexMs: 5250, EndMs: 5500 }]);
  assert.deepEqual(settings.EquipmentChanges, [{ TimeMs: 5000, Weapon: 'AK', Skin: 'rifle-skin' }, { TimeMs: 5375, Weapon: 'Melee' }]);
  assert.equal(project.Shots[0].Keys.length, 0);

  const stock = JSON.parse(forStockDirector(text));
  assert.equal(stock.ActiveTab, 'shot');
  assert.equal(stock.SelectedActorId, undefined);
  assert.equal(stock.Shots[0].PovActorId, undefined);
  assert.ok(stock.Shots[0].Keys.length >= 2);
  assert.ok(stock.SceneKeys.length >= 5);
  assert.equal(stock.SceneObjects[0].Actor.Track, undefined);
  assert.equal(stock.SceneObjects[0].Actor.PovEvents, undefined);
  assert.equal(stock.SceneObjects[0].Actor.ShotTracers, undefined);
  assert.equal(stock.SceneObjects[0].Actor.Airborne, undefined);
  assert.equal(stock.SceneObjects[0].Actor.EquipmentChanges, undefined);
});

test('restores the prepared knife and later armory changes when exporting a saved take', () => {
  const stock = preparedKnifeKey({ kind: 'director', filename: "Yoru's Stylish Butterfly Comb" });
  assert.equal(stock, '3b8e5479cb7c8814bb69');
  const recon = 'melee:1d7c8108816d69088d5c';
  const recorder = createRecorder({ mapId: 'training', tickRate: 8, weaponSkins: { 12: stock } });
  for (const skin of [stock, recon, recon, stock]) recorder.capture(pose, [], { weapon: 12, skin });
  const replay = parseReplay(JSON.stringify(recorder.finish()), ['training']);
  const { EquipmentChanges } = build(base, { replay }).SceneObjects[0].Actor;
  assert.deepEqual(EquipmentChanges.slice(0, 3).map(e => e.Skin), [stock, recon, stock]);
});

test('exports world-space recoiled ShotTracers and supplemental melee skins cleanly, stripping extensions for stock Director', () => {
  const replay = {
    format: 'cs-sim-replay',
    version: 1,
    mapId: 'local-haven',
    checkpointId: 'haven-mid',
    tickRate: 8,
    agentCode: 'Wushu',
    weaponSkins: { 12: 'melee:781a4e183cc70cf4f24b' },
    frames: [
      { x: 1, y: 0, z: -2, vx: 0, vy: 0, vz: 0, yaw: 0, pitch: 0, grounded: true, crouched: false, weapon: 12, equip: true },
      { x: 1, y: 0, z: -2, vx: 0, vy: 0, vz: 0, yaw: 0, pitch: 0, grounded: true, crouched: false, weapon: 0, equip: true },
      {
        x: 1, y: 0, z: -2, vx: 0, vy: 0, vz: 0, yaw: 0, pitch: 0.04, grounded: true, crouched: false, weapon: 0, shot: true,
        tracer: { start: [1.18, 1.48, -2.55], end: [1.65, 2.95, -14.2], impact: true },
      },
      { x: 1, y: 0, z: -2, vx: 0, vy: 0, vz: 0, yaw: 0, pitch: 0.02, grounded: true, crouched: false, weapon: 0 },
    ],
    events: [],
  };
  const text = createStandaloneDirectorProject({
    name: 'Butterfly Recoil Take',
    demoSha256: 'a'.repeat(64),
    demoPath: 'C:/demos/haven.vrf',
    replay,
    weaponCodes: { 0: 'AK', 12: 'Melee' },
    startMs: 5000,
  });
  const project = JSON.parse(text);
  const runner = project.SceneObjects[0].Actor;
  assert.equal(runner.Weapon, 'Melee');
  assert.equal(runner.Skin, 'melee:781a4e183cc70cf4f24b');
  assert.equal(runner.ShotTracers?.length, 1);
  assert.deepEqual(runner.ShotTracers[0], {
    TimeMs: 5250,
    StartX: 118,
    StartY: 255,
    StartZ: 148,
    EndX: 165,
    EndY: 1420,
    EndZ: 295,
    Impact: true,
  });

  const stock = JSON.parse(forStockDirector(text));
  assert.equal(stock.SceneObjects[0].Actor.ShotTracers, undefined);
  assert.equal(stock.SceneObjects[0].Actor.Skin, undefined);
});

test('assigns unique agents on each 5v5 team with zero duplicates and preserves pre-trim knife inspect', () => {
  const mkBots = () => Array.from({ length: 9 }, (_, i) => [i, 0, i < 4 ? 5 : -5, 0, 0, 100, false]);
  const replay = {
    format: 'cs-sim-replay',
    version: 1,
    mapId: 'local-haven',
    checkpointId: 'haven-mid',
    tickRate: 8,
    agentCode: 'Wushu',
    weaponSkins: { 12: 'melee:781a4e183cc70cf4f24b' },
    frames: [
      { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, yaw: 0, pitch: 0, grounded: true, crouched: false, weapon: 12, inspect: true, bots: mkBots() },
      { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, yaw: 0, pitch: 0, grounded: true, crouched: false, weapon: 12, bots: mkBots() },
      { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, yaw: 0, pitch: 0, grounded: true, crouched: false, weapon: 12, bots: mkBots() },
      { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, yaw: 0, pitch: 0, grounded: true, crouched: false, weapon: 12, bots: mkBots() },
      { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, yaw: 0, pitch: 0, grounded: true, crouched: false, weapon: 12, bots: mkBots() },
    ],
    events: [],
  };
  // Trim in AFTER the inspect pulse at t=0 — the active knife inspect must still be preserved!
  const text = createStandaloneDirectorProject({
    name: 'Unique Teams & Trimmed Inspect',
    demoSha256: 'b'.repeat(64),
    demoPath: 'C:/demos/haven.vrf',
    replay,
    agentCode: 'Wushu',
    weaponCodes: { 0: 'AK', 12: 'Melee' },
    startMs: 5000,
    inSeconds: 0.25,
    outSeconds: 0.5,
  });
  const project = JSON.parse(text);
  const runner = project.SceneObjects[0].Actor;
  const bots = project.SceneObjects.slice(1).map(o => o.Actor.Agent);
  const allyTeam = [runner.Agent, ...bots.slice(0, 4)];
  const enemyTeam = bots.slice(4, 9);
  assert.equal(new Set(allyTeam).size, 5, `Duplicate agent on ally team: ${allyTeam.join(', ')}`);
  assert.equal(new Set(enemyTeam).size, 5, `Duplicate agent on enemy team: ${enemyTeam.join(', ')}`);
  assert.ok(runner.PovEvents?.some(e => e.Kind === 'inspect' && e.TimeMs < 5000), 'expected pre-trim active inspect preserved');
});

test('splits chained bhops into distinct airborne spans with touchdown gaps and exports weapon sway to PovFeel', () => {
  const tickRate = 128;
  const frames = [];
  const events = [];
  // Grounded for 20 ticks, then two chained bhops (60 ticks each) where grounded stays false on the bounce tick, then land.
  for (let t = 0; t < 170; t += 1) {
    let grounded = true;
    let y = 0;
    let vy = 0;
    if (t >= 20 && t < 80) {
      grounded = false;
      const u = (t - 20) / 60;
      y = 4 * 1.1 * u * (1 - u);
      vy = 7.5 * (1 - 2 * u);
    } else if (t >= 80 && t < 140) {
      grounded = false;
      const u = (t - 80) / 60;
      y = 4 * 1.1 * u * (1 - u);
      vy = 7.5 * (1 - 2 * u);
    }
    if (t === 20) events.push({ tick: t, type: 'jump' });
    if (t === 80) events.push({ tick: t, type: 'bhop' });
    frames.push({ x: t * 0.05, y, z: 0, vx: 6.4, vy, vz: 0, yaw: t * 0.01, pitch: 0, grounded, crouched: false, weapon: 0 });
  }
  const replay = {
    format: 'cs-sim-replay',
    version: 1,
    mapId: 'local-haven',
    checkpointId: 'haven-mid',
    tickRate,
    agentCode: 'Wushu',
    frames,
    events,
  };
  const text = createStandaloneDirectorProject({
    name: 'Bhop & Sway',
    demoSha256: 'c'.repeat(64),
    demoPath: 'C:/demos/haven.vrf',
    replay,
    agentCode: 'Wushu',
    weaponCodes: { 0: 'AK' },
    startMs: 5000,
    viewmodelMotion: [0.4, 0.25, 0.78, 0.85],
    viewmodelFov: 62,
    viewmodelOffset: [0.06, -0.04, 0.08],
    leftHand: true,
  });
  const project = JSON.parse(text);
  const airborne = project.SceneObjects[0].Actor.Airborne;
  assert.ok(Array.isArray(airborne) && airborne.length === 2, `expected 2 separate bhop airborne spans, got ${JSON.stringify(airborne)}`);
  assert.ok(airborne[1].StartMs > airborne[0].EndMs + 40, `expected touchdown landing gap between bhops: ${JSON.stringify(airborne)}`);
  assert.ok(airborne.every(s => s.StartMs <= s.ApexMs && s.ApexMs < s.EndMs));
  assert.ok(project.PovFeel && project.PovFeel['Bob.Look.Amount'] > 0.8, 'expected configured weapon sway exported to PovFeel');
  assert.ok(project.PovFeel['Bob.Walk.Amount'] > 0.3, 'expected walk bob exported to PovFeel');
  assert.equal(project.PovFeel['Viewmodel.Hand'], 1);
  assert.equal(project.PovFeel['Viewmodel.Fov'], 78);
  assert.equal(project.PovFeel['Viewmodel.Rifle.Right'], 6);
  assert.equal(project.PovFeel['Viewmodel.Rifle.Forward'], 8);
});

test('exports 1v5 solo takes with 5 unique enemy bots and zero allied bots', () => {
  const mkEnemies = () => Array.from({ length: 5 }, (_, i) => [i * 2 - 4, 0, -8, Math.PI, 0, 100, false]);
  const replay = {
    format: 'cs-sim-replay',
    version: 1,
    mapId: 'local-haven',
    checkpointId: 'haven-mid',
    tickRate: 8,
    agentCode: 'Wushu',
    frames: [
      { x: 0, y: 0, z: 6, vx: 0, vy: 0, vz: 0, yaw: 0, pitch: 0, grounded: true, crouched: false, weapon: 0, bots: mkEnemies() },
      { x: 0, y: 0, z: 6, vx: 0, vy: 0, vz: 0, yaw: 0, pitch: 0, grounded: true, crouched: false, weapon: 0, bots: mkEnemies() },
    ],
    events: [],
  };
  const project = JSON.parse(createStandaloneDirectorProject({
    name: '1v5 Solo Clutch',
    demoSha256: 'd'.repeat(64),
    demoPath: 'C:/demos/haven.vrf',
    replay,
    agentCode: 'Wushu',
    weaponCodes: { 0: 'AK' },
    startMs: 5000,
  }));
  const botObjects = project.SceneObjects.slice(1);
  assert.equal(botObjects.length, 5);
  assert.ok(botObjects.every((o, i) => o.Name.startsWith(`Enemy Bot ${i + 1} (`)),
    `Expected Enemy Bot 1..5 names, got ${botObjects.map(o => o.Name).join(', ')}`);
  assert.equal(new Set(botObjects.map(o => o.Actor.Agent)).size, 5);
});
