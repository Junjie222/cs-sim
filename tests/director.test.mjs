import assert from 'node:assert/strict';
import test from 'node:test';
import { buildDirectorProject, createStandaloneDirectorProject, describeDirectorProject, forStockDirector, inspectDirectorProject, worldPoseToDirector } from '../src/director.mjs';
import { createRecorder } from '../src/replay.mjs';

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

function track(project, field) {
  return project.SceneKeys.find(entry => entry.Property === `object.${actorId}.${field}`);
}

test('exposes eligible actor names and the saved playhead', () => {
  assert.deepEqual(describeDirectorProject(`\uFEFF${JSON.stringify(base)}`), {
    actors: [{ id: actorId, name: 'Stunt actor' }], playheadMs: 1000,
  });
  assert.deepEqual(describeDirectorProject(JSON.stringify({ ...base, SceneObjects: null })).actors, []);
  assert.throws(() => describeDirectorProject('{}'), /format/i);
});

test('anchors feet, facing, crouch, and aim to a Director actor and preserves the original replay reference', () => {
  const project = build();
  assert.deepEqual(project.Demo, base.Demo);
  assert.deepEqual(project.SceneObjects, base.SceneObjects);
  assert.deepEqual(project.Shots, base.Shots);
  assert.equal(project.Notes, base.Notes);
  assert.deepEqual(project.SceneKeys[0], otherTrack);
  assert.deepEqual(project.WorkArea, { StartMs: 1000, EndMs: 1500 });
  assert.equal(project.ActiveTab, 'shot');
  assert.equal(project.PlayheadMs, 1000);
  assert.deepEqual(track(project, 'x').Keys.map(key => key.Value[0]), [500, 700]);
  assert.deepEqual(track(project, 'y').Keys.map(key => key.Value[0]), [-300, -400]);
  assert.deepEqual(track(project, 'z').Keys.map(key => key.Value[0]), [25, 75]);
  assert.deepEqual(track(project, 'yaw').Keys.map(key => key.Value[0]), [0, 90]);
  assert.ok(Math.abs(track(project, 'actor-pitch').Keys[1].Value[0] - 30) < 1e-9);
  assert.deepEqual(track(project, 'actor-crouch').Keys, [
    { TimeMs: 1000, Value: [0], Ease: 'hold' },
    { TimeMs: 1500, Value: [1], Ease: 'hold' },
  ]);
});

test('uses fractional trim endpoints for the anchor and placement', () => {
  const project = build(base, { startMs: 450, inSeconds: 0.125, outSeconds: 0.375 });
  assert.deepEqual(project.WorkArea, { StartMs: 450, EndMs: 700 });
  const keys = track(project, 'x').Keys;
  assert.deepEqual(keys[0], { TimeMs: 450, Value: [500], Ease: 'linear' });
  assert.equal(keys[1].TimeMs, 700);
  assert.ok(Math.abs(keys[1].Value[0] - (500 + 100 * Math.cos(Math.PI / 8) -
    50 * Math.sin(Math.PI / 8))) < 1e-9);
});

test('protects keys throughout the occupied span and keeps disjoint keys', () => {
  const x = (times) => ({
    Property: `object.${actorId}.x`, Keys: times.map(TimeMs => ({ TimeMs, Value: [25], Ease: 'linear' })),
  });
  assert.throws(() => build({ ...base, SceneKeys: [x([1250])] }), /overlap/i);
  assert.throws(() => build({ ...base, SceneKeys: [x([800, 1600])] }), /overlap/i);
  const project = build({ ...base, SceneKeys: [x([800])] });
  assert.deepEqual(track(project, 'x').Keys.map(key => key.TimeMs), [800, 1000, 1500]);
  assert.equal(track(project, 'x').Keys[0].Value[0], 25);
});

test('caps dense native tracks and includes the selected start and end', () => {
  const samples = Array.from({ length: 1801 }, (_, index) => ({ ...pose, x: index / 75 }));
  const project = build(base, { replay: makeReplay(samples, 128) });
  const { Keys } = track(project, 'x');
  assert.ok(Keys.length <= 1000);
  assert.equal(Keys[0].TimeMs, 1000);
  assert.equal(Keys.at(-1).TimeMs, 15063);
  assert.ok(Keys.every((key, index) => !index || key.TimeMs > Keys[index - 1].TimeMs));
});

test('reports invalid capture ranges and actors with authored actions', () => {
  assert.throws(() => build(base, { inSeconds: 0.4, outSeconds: 0.3 }), /range/i);
  assert.throws(() => build(base, { startMs: 86400000 }), /timeline/i);
  assert.throws(() => build(base, { actorId: otherId }), /actor/i);
  assert.throws(() => build({
    ...base, SceneObjects: [{ ...actor, Actor: { ...actor.Actor, Actions: [{ TimeMs: 1200, Kind: 'jump' }] } }],
  }), /authored actions/i);
});

test('auto-creates a world actor and optional POV camera campath when project has no actors', () => {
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
    cameraName: 'Bind Bhop POV',
  }));
  assert.equal(exported.SceneObjects.length, 1);
  assert.equal(exported.SceneObjects[0].Kind, 'actor');
  assert.equal(exported.SceneObjects[0].Actor.Agent, 'Wushu');
  assert.equal(exported.SceneObjects[0].X, 1200);
  assert.equal(exported.SceneObjects[0].Z, 100);
  assert.equal(exported.SceneKeys.length, 6);
  assert.equal(exported.Shots.length, 2);
  assert.equal(exported.Shots[1].Name, 'Bind Bhop POV');
  assert.equal(exported.ActiveShotId, exported.Shots[1].Id);
  assert.equal(exported.Shots[1].Keys.length, 2);
});

test('creates a standalone mvm-cine-project-1 with exact map world coordinates and POV campath', () => {
  const havenPose1 = { x: 52.04, y: 3.16, z: -89.72, vx: 0, vy: 0, vz: 0, yaw: 0, pitch: 0.1, grounded: true, crouched: false };
  const havenPose2 = { x: 50.0, y: 3.16, z: -91.72, vx: 0, vy: 0, vz: 0, yaw: Math.PI / 2, pitch: 0, grounded: true, crouched: true };
  const recorder = createRecorder({ mapId: 'local-haven', tickRate: 2 });
  recorder.capture(havenPose1, [], { weapon: 0, shot: true });
  recorder.capture(havenPose2, [], { weapon: 0, shot: false });
  const take = recorder.finish();

  const w1 = worldPoseToDirector(havenPose1);
  assert.ok(Math.abs(w1.x - 5204) < 1e-6);
  assert.ok(Math.abs(w1.y - 8972) < 1e-6);
  assert.ok(Math.abs(w1.z - 316) < 1e-6);
  assert.equal(w1.actorYaw, 90);
  assert.equal(w1.cameraYaw, 0);

  const w2 = worldPoseToDirector(havenPose2);
  assert.equal(w2.cameraYaw, -90);
  assert.equal(Math.abs(w2.actorYaw), 180);

  const raw = createStandaloneDirectorProject({
    name: 'Haven Take 1',
    demoSha256: 'b'.repeat(64),
    demoPath: 'C:\\Demos\\haven.vrf',
    replay: take,
    agentCode: 'Wushu',
    weaponCode: 'AK',
    exportCamera: true,
    cameraName: 'Haven POV Take',
    startMs: 5000,
    now: new Date('2026-11-24T00:00:00.000Z'),
  });
  const project = JSON.parse(raw);
  assert.equal(project.Format, 'mvm-cine-project-1');
  assert.equal(project.Name, 'Haven Take 1');
  assert.equal(project.Demo.Sha256, 'b'.repeat(64));
  assert.equal(project.Demo.PathHint, 'C:\\Demos\\haven.vrf');
  assert.equal(project.PlayheadMs, 5000);
  assert.deepEqual(project.WorkArea, { StartMs: 5000, EndMs: 5500 });
  assert.equal(project.SceneObjects.length, 1);
  assert.equal(project.SceneObjects[0].Kind, 'actor');
  assert.equal(project.SceneObjects[0].Actor.Agent, 'Wushu');
  assert.equal(project.SceneObjects[0].Actor.Weapon, 'AK');
  assert.deepEqual(project.SceneObjects[0].Actor.Shots, [5000]);
  assert.equal(project.SceneKeys.length, 6);
  assert.equal(project.Shots.length, 1);
  assert.equal(project.Shots[0].Interpolation, 'Linear');
  assert.equal(project.ActiveTab, 'player');
  assert.equal(project.SelectedActorId, project.SceneObjects[0].Id);
  assert.equal(project.Shots[0].PovActorId, project.SelectedActorId);
  assert.equal(project.ActiveShotId, project.Shots[0].Id);
  assert.ok(Math.abs(project.Shots[0].Keys[0].X - 5204) < 1e-6);
  assert.ok(Math.abs(project.Shots[0].Keys[0].Y - 8972) < 1e-6);
  assert.equal(project.Shots[0].Keys[1].Yaw, -90);
});

test('exports grounded transitions, actual equipment and a compatible stock campath', () => {
  const recorder = createRecorder({ mapId: 'training', tickRate: 8, agentCode: 'Wushu', weaponSkins: { 0: 'rifle-skin' } });
  for (let i = 0; i < 6; i++) recorder.capture({ ...pose, grounded: i === 0 || i > 3, y: [0, 1, 2, 1, 0, 0][i] }, [], { weapon: i < 3 ? 0 : 1 });
  const text = createStandaloneDirectorProject({ demoSha256: 'a'.repeat(64), demoPath: 'test.vrf', replay: recorder.finish(), weaponCodes: { 0: 'AK', 1: 'Melee' } });
  const project = JSON.parse(text);
  const settings = project.SceneObjects[0].Actor;
  assert.deepEqual(settings.Airborne, [{ StartMs: 5125, ApexMs: 5250, EndMs: 5500 }]);
  assert.deepEqual(settings.EquipmentChanges, [{ TimeMs: 5000, Weapon: 'AK', Skin: 'rifle-skin' }, { TimeMs: 5375, Weapon: 'Melee' }]);
  const stock = JSON.parse(forStockDirector(text));
  assert.equal(stock.Shots[0].Keys.length, project.Shots[0].Keys.length);
  assert.equal(stock.ActiveTab, 'shot');
  assert.equal(stock.SelectedActorId, undefined);
  assert.equal(stock.Shots[0].PovActorId, undefined);
  assert.equal(stock.SceneObjects[0].Actor.Airborne, undefined);
  assert.equal(stock.SceneObjects[0].Actor.EquipmentChanges, undefined);
});
