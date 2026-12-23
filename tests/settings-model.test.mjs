import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createSettingsModel, SETTING_FIELDS, settingsFrom } from '../src/settings-model.mjs';

/** Inputs as the page has them, just enough of one for the model. */
function page(fields = SETTING_FIELDS) {
  const controls = new Map(fields.map(field => [field.id, field.type === 'check' ? { checked: false } : { value: '' }]));
  controls.get('csgo-hud-color').options = ['#ffffff', '#96c8ff', '#ff8b2c'].map(value => ({ value }));
  return { controls, control: id => controls.get(id) };
}

// What app.mjs wrote for these settings before the model, for a profile that changed most of them.
const OLD_PROFILE = {
  autoHop: false, mouseSmoothing: false, csMouseSmoothing: true, rawMouse: false, allowSurfJump: true, dust2SurfCollision: false,
  surfHeadTap: true, ejCrouch: false, ejRelease: 'left', nulling: 'full', pixelSurfMode: 'realistic',
  msl: { enabled: true, mode: 'toggle', key: 'KeyX', airOnly: true, affectYaw: false, yawLimit: 420, affectPitch: true, pitchLimit: 90 },
  jumpStats: { enabled: true, chat: false, console: false, sound: false, pack: 'kztimer', failed: false, detail: 'full', min: 240 },
  cpKeepVel: true, liveBotFire: true, autoRespawnTargets: true, botEsp: true, sfxEnabled: false, stepSounds: false, sfxVolume: 0.3,
  csgoHudColor: '#ff8b2c', csgoHudAlpha: 0.35, fakeScoreAlly: 11, fakeScoreEnemy: 9, fakeArmor: 25, fakeMoney: 4300, fakePlayerName: 'someone',
  cleanRecHud: false, indShowTech: false, indShowSpeed: false, indShowTakeoff: false, indShowSparkline: false, indShowKeys: true,
  indShowJumpstats: true, valShowMinimap: false, shadingTemp: 0.1, shadingContrast: 1.2, shadingSaturation: 0.9, shadingExposure: 1.1,
};

test('a saved profile comes back from the inputs exactly as it was saved', () => {
  const { control } = page();
  const model = createSettingsModel({ stored: OLD_PROFILE, control });
  const saved = model.saved();
  const { key, ...msl } = OLD_PROFILE.msl;
  for (const [name, value] of Object.entries({ ...OLD_PROFILE, msl })) assert.deepEqual(saved[name], value, name);
  // The inputs show the same values: reading every one of them again changes nothing.
  for (const field of SETTING_FIELDS) model.readControl(field.id);
  assert.deepEqual(model.saved(), saved);
});

test('an empty profile gets the defaults, and damaged values do too', () => {
  const values = settingsFrom({});
  assert.equal(values.autoHop, true);
  assert.deepEqual(values.msl, { enabled: false, mode: 'always', airOnly: false, affectYaw: true, yawLimit: 360, affectPitch: false, pitchLimit: 180 });
  assert.deepEqual(values.jumpStats, { enabled: true, chat: true, console: true, sound: true, pack: 'gokz', failed: true, detail: 'standard', min: 225 });
  assert.equal(values.fakeMoney, 800);
  assert.equal(values.radarEnemies, 'practice');
  const damaged = settingsFrom({ autoHop: 'yes', msl: null, jumpStats: { min: 9000, pack: 'other' }, sfxVolume: '1', nulling: 'maybe', fakeArmor: 33, fakePlayerName: '  ' });
  assert.deepEqual({ ...damaged, jumpStats: { ...damaged.jumpStats, min: 225 } }, values);
  assert.equal(damaged.jumpStats.min, 260, 'a number past its range is moved into it');
});

test('one old switch for both surf options still sets both', () => {
  assert.equal(settingsFrom({ allowSurfJump: true }).dust2SurfCollision, true);
  assert.equal(settingsFrom({ allowSurfJump: true, pixelSurfMode: 'realistic' }).dust2SurfCollision, false);
  assert.equal(settingsFrom({ allowSurfJump: true, dust2SurfCollision: false }).dust2SurfCollision, false);
});

test('the values follow the inputs\' events and are read nowhere else', () => {
  const { controls, control } = page();
  const model = createSettingsModel({ stored: {}, control });
  const listeners = {};
  model.listen({ addEventListener: (type, run, capture) => { listeners[type] = { run, capture }; } });
  const { values } = model;
  const limit = controls.get('msl-yaw-limit');
  limit.value = '420';
  assert.equal(values.msl.yawLimit, 360, 'an input that was changed without an event is not noticed');
  listeners.input.run({ target: { id: 'msl-yaw-limit' } });
  assert.equal(values.msl.yawLimit, 420);
  controls.get('auto-hop').checked = false;
  listeners.change.run({ target: { id: 'auto-hop' } });
  assert.equal(values.autoHop, false);
  controls.get('csgo-hud-alpha').value = '40';
  listeners.input.run({ target: { id: 'csgo-hud-alpha' } });
  assert.equal(values.csgoHudAlpha, 0.4);
  listeners.input.run({ target: { id: 'some-other-input' } });
  assert.equal(listeners.change.capture && listeners.input.capture, true, 'before the input\'s own handler, which saves');
  assert.equal(model.values, values);
});

test('setting a value from code moves the input and refuses what the setting cannot be', () => {
  const { controls, control } = page();
  const model = createSettingsModel({ stored: {}, control });
  assert.equal(model.set('msl.yawLimit', 280), true);
  assert.equal(controls.get('msl-yaw-limit').value, '280');
  assert.equal(model.set('shadingContrast', 1.06), true);
  assert.equal(controls.get('shading-contrast').value, '106');
  assert.equal(model.set('nulling', 'sometimes'), false);
  assert.equal(model.values.nulling, 'off');
  assert.throws(() => model.set('nothing', 1));
});

test('every setting has its input on the page, and no list on the page is missing a value', async () => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  for (const field of SETTING_FIELDS) {
    assert.match(html, new RegExp(`id="${field.id}"`), field.id);
    if (field.type !== 'select' || !field.values) continue;
    const list = html.slice(html.indexOf(`<select id="${field.id}"`)).split('</select>')[0];
    for (const value of field.values) assert.match(list, new RegExp(`value="${value}"`), `${field.id}: ${value}`);
  }
});

test('the simulation tick reads no input', async () => {
  const app = await readFile(new URL('../src/app.mjs', import.meta.url), 'utf8');
  const start = app.indexOf('function advance(yawDelta = 0) {');
  const tick = app.slice(start, app.indexOf('\n}\n', start));
  assert.ok(tick.length > 1000);
  assert.doesNotMatch(tick, /\$\('[^']+'\)\.(?:checked|value|valueAsNumber)/);
});

test('every shot is on the crosshair unless somebody chose otherwise', () => {
  const accuracy = stored => settingsFrom(stored).shotAccuracy;
  assert.equal(accuracy({}), 'exact');
  assert.equal(accuracy({ csFirstShot: 'cs2' }), 'exact', 'the old default was saved for everybody');
  assert.equal(accuracy({ csFirstShot: 'pinpoint' }), 'pinpoint', 'the old choice');
  assert.equal(accuracy({ csFirstShot: 'pinpoint', shotAccuracy: 'cs2' }), 'cs2', 'the new setting wins');
  assert.equal(accuracy({ shotAccuracy: 'laser' }), 'exact');
});
