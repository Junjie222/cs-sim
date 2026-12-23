// Typed settings with their defaults, kept in one plain object. The page's inputs are only the editing surface: they are
// read when they fire an input or change event, and the 128 Hz tick and the HUD read `values`. The saved format is the one
// app.mjs has always written, so a name with a dot (`msl.mode`) is saved inside an object (`msl: { mode }`).
//
// A field is [name, control id, type, default, options]. Types: check (boolean), number, percent (a number whose control
// works in hundredths), select (the control's value, from `options.values`, or from the control's own list) and text.

export const SETTING_FIELDS = Object.freeze([
  // Movement
  ['autoHop', 'auto-hop', 'check', true],
  ['mouseSmoothing', 'mouse-smoothing', 'check', true],
  ['csMouseSmoothing', 'cs-mouse-smoothing', 'check', false],
  ['rawMouse', 'raw-mouse', 'check', true],
  ['allowSurfJump', 'allow-surf-jump', 'check', false],
  // Old settings had one switch for both: "Allow surf jump" outside the realistic mode also meant the ledge collision.
  ['dust2SurfCollision', 'dust2-surf-collision', 'check', stored => stored.allowSurfJump === true && stored.pixelSurfMode !== 'realistic'],
  ['surfHeadTap', 'surf-head-tap', 'check', false],
  ['ejCrouch', 'ej-crouch', 'check', true],
  ['ejRelease', 'ej-release', 'select', 'forward', { values: ['none', 'forward', 'back', 'left', 'right'] }],
  ['nulling', 'nulling-mode', 'select', 'off', { values: ['off', 'ad', 'full'] }],
  ['pixelSurfMode', 'pixel-surf-mode', 'select', 'creative', { values: ['realistic', 'creative'] }],
  ['msl.enabled', 'msl-enabled', 'check', false],
  ['msl.mode', 'msl-mode', 'select', 'always', { values: ['always', 'hold', 'toggle'] }],
  ['msl.airOnly', 'msl-air-only', 'check', false],
  ['msl.affectYaw', 'msl-affect-yaw', 'check', true],
  ['msl.yawLimit', 'msl-yaw-limit', 'number', 360, { min: 60, max: 1600 }],
  ['msl.affectPitch', 'msl-affect-pitch', 'check', false],
  ['msl.pitchLimit', 'msl-pitch-limit', 'number', 180, { min: 0, max: 1200 }],
  // Jump stats
  ['jumpStats.enabled', 'js-enabled', 'check', true],
  ['jumpStats.chat', 'js-chat', 'check', true],
  ['jumpStats.console', 'js-console', 'check', true],
  ['jumpStats.sound', 'js-sound', 'check', true],
  ['jumpStats.pack', 'js-pack', 'select', 'gokz', { values: ['gokz', 'kztimer'] }],
  ['jumpStats.failed', 'js-failed', 'check', true],
  ['jumpStats.detail', 'js-detail', 'select', 'standard', { values: ['distance', 'standard', 'full'] }],
  ['jumpStats.min', 'js-min', 'number', 225, { min: 100, max: 260 }],
  ['cpKeepVel', 'cp-keep-vel', 'check', false],
  // Practice and sound
  ['liveBotFire', 'live-bot-fire', 'check', false],
  ['autoRespawnTargets', 'auto-respawn-targets', 'check', false],
  ['botEsp', 'bot-esp', 'check', false],
  ['sfxEnabled', 'sfx-enabled', 'check', true],
  ['stepSounds', 'step-sounds', 'check', true],
  ['sfxVolume', 'sfx-volume', 'number', 0.55, { min: 0, max: 1 }],
  // Shares of that volume by kind of sound, how sounds are placed around the camera, and what slow motion does to them.
  ['soundWeapons', 'sound-weapons', 'number', 1, { min: 0, max: 1 }],
  ['soundSteps', 'sound-steps', 'number', 1, { min: 0, max: 1 }],
  ['soundImpacts', 'sound-impacts', 'number', 1, { min: 0, max: 1 }],
  ['soundUtility', 'sound-utility', 'number', 1, { min: 0, max: 1 }],
  ['soundUi', 'sound-ui', 'number', 1, { min: 0, max: 1 }],
  ['soundSpace', 'sound-space', 'select', 'stereo', { values: ['stereo', 'hrtf'] }],
  ['soundSlow', 'sound-slow', 'select', 'pitch', { values: ['pitch', 'natural', 'mute'] }],
  ['soundBack', 'sound-back', 'select', 'reverse', { values: ['reverse', 'mute'] }],
  // Shooting
  // Its older name, csFirstShot, was saved as 'cs2' for everybody who never touched it, so only 'pinpoint' was a choice.
  ['shotAccuracy', 'shot-accuracy', 'select', stored => stored.csFirstShot === 'pinpoint' ? 'pinpoint' : 'exact', { values: ['exact', 'pinpoint', 'cs2'] }],
  ['csWalls', 'cs-walls', 'select', 'all', { values: ['all', 'materials'] }],
  ['csZoomSensitivity', 'cs-zoom-sensitivity', 'number', 1, { min: 0.1, max: 3 }],
  ['csTagging', 'cs-tagging', 'check', false],
  // Grenades
  ['grenadePreview', 'grenade-preview', 'select', 'practice', { values: ['off', 'practice', 'always'] }],
  ['grenadeMarks', 'grenade-marks', 'check', true],
  ['botGrenades', 'bot-grenades', 'check', false],
  ['smokeQuality', 'smoke-quality', 'select', 'high', { values: ['low', 'medium', 'high', 'ultra'] }],
  // HUD
  ['csgoHudColor', 'csgo-hud-color', 'select', '#96c8ff'],
  ['csgoHudAlpha', 'csgo-hud-alpha', 'percent', 0.72, { min: 0, max: 1 }],
  ['fakeScoreAlly', 'fake-score-ally', 'number', 8],
  ['fakeScoreEnemy', 'fake-score-enemy', 'number', 6],
  ['fakeArmor', 'fake-armor', 'number', 50, { values: [0, 25, 50, 100] }],
  ['fakeMoney', 'fake-money', 'number', 800],
  ['fakePlayerName', 'fake-player-name', 'text', 'Player'],
  ['cleanRecHud', 'clean-rec-hud', 'check', true],
  ['indShowTech', 'ind-show-tech', 'check', true],
  ['indShowSpeed', 'ind-show-speed', 'check', true],
  ['indShowTakeoff', 'ind-show-takeoff', 'check', true],
  ['indShowSparkline', 'ind-show-sparkline', 'check', true],
  ['indShowKeys', 'ind-show-keys', 'check', false],
  ['indShowJumpstats', 'ind-show-jumpstats', 'check', false],
  ['valShowMinimap', 'val-show-minimap', 'check', true],
  ['radarEnemies', 'radar-enemies', 'select', 'practice', { values: ['spotted', 'practice', 'all'] }],
  // Image: a grade on top of the map's own CS2 colours. Neutral is no grade (see shading.mjs for old settings).
  ['shadingTemp', 'shading-temp', 'percent', 0, { min: -1, max: 1 }],
  ['shadingContrast', 'shading-contrast', 'percent', 1, { min: 0.5, max: 1.6 }],
  ['shadingSaturation', 'shading-saturation', 'percent', 1, { min: 0, max: 2 }],
  ['shadingExposure', 'shading-exposure', 'percent', 1, { min: 0.6, max: 1.5 }],
].map(([name, id, type, fallback, options = {}]) => Object.freeze({ name, id, type, fallback, ...options })));

const clamp = (value, { min = -Infinity, max = Infinity }) => Math.max(min, Math.min(max, value));

/** `value` when it is valid for `field`, or undefined. `options` is the control's own list for a select without `values`. */
export function validSetting(field, value, options) {
  if (field.type === 'check') return typeof value === 'boolean' ? value : undefined;
  if (field.type === 'select') {
    const allowed = field.values ?? options;
    return typeof value === 'string' && (!allowed || allowed.includes(value)) ? value : undefined;
  }
  if (field.type === 'text') return typeof value === 'string' && value.trim() ? value : undefined;
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
  if (field.values) return field.values.includes(value) ? value : undefined;
  return clamp(value, field);
}

function readPath(object, name) {
  const dot = name.indexOf('.');
  return dot < 0 ? object?.[name] : object?.[name.slice(0, dot)]?.[name.slice(dot + 1)];
}

function writePath(object, name, value) {
  const dot = name.indexOf('.');
  if (dot < 0) object[name] = value;
  else (object[name.slice(0, dot)] ??= {})[name.slice(dot + 1)] = value;
}

/** The values a saved settings object stands for: every field, with its default where nothing valid is stored. */
export function settingsFrom(stored = {}, { fields = SETTING_FIELDS, options = () => undefined } = {}) {
  const values = {};
  for (const field of fields) {
    const fallback = typeof field.fallback === 'function' ? field.fallback(stored) : field.fallback;
    writePath(values, field.name, validSetting(field, readPath(stored, field.name), options(field)) ?? fallback);
  }
  return values;
}

const controlValue = (field, control) => field.type === 'check' ? control.checked
  : field.type === 'percent' ? Number(control.value) / 100
    : field.type === 'number' ? Number(control.value) : control.value;

function writeControl(field, control, value) {
  if (field.type === 'check') control.checked = value;
  else control.value = String(field.type === 'percent' ? Math.round(value * 100) : value);
}

/**
 * The live settings. `control(id)` finds an input (document.getElementById in the page). `values` is one object for the
 * life of the model, so readers can keep a reference to it.
 */
export function createSettingsModel({ stored = {}, control, fields = SETTING_FIELDS }) {
  const byId = new Map(fields.map(field => [field.id, field]));
  const byName = new Map(fields.map(field => [field.name, field]));
  const controls = new Map();
  const find = field => {
    if (!controls.has(field.id)) controls.set(field.id, control(field.id) ?? null);
    return controls.get(field.id);
  };
  const optionsOf = field => {
    const list = field.type === 'select' && find(field)?.options;
    return list ? [...list].map(option => option.value) : undefined;
  };
  const values = settingsFrom(stored, { fields, options: optionsOf });
  for (const field of fields) if (find(field)) writeControl(field, find(field), readPath(values, field.name));

  /** Reads one input into `values`. Returns whether it is a setting of this model. */
  function readControl(id) {
    const field = byId.get(id);
    const input = field && find(field);
    if (!input) return false;
    const value = controlValue(field, input);
    // What is typed is kept as typed (an empty number box is 0, as it was when the inputs were the store).
    writePath(values, field.name, typeof value === 'number' && !Number.isFinite(value) ? 0 : value);
    return true;
  }

  return {
    values,
    readControl,
    /** Sets a value from code: the object and the input both change. */
    set(name, value) {
      const field = byName.get(name);
      if (!field) throw new Error(`Unknown setting ${name}.`);
      const valid = validSetting(field, value, optionsOf(field));
      if (valid === undefined) return false;
      writePath(values, name, valid);
      const input = find(field);
      if (input) writeControl(field, input, valid);
      return true;
    },
    /** Follows the inputs. The listener runs in the capture phase, so a control's own handler already sees the new value. */
    listen(root) {
      const onEvent = event => { if (byId.has(event.target?.id)) readControl(event.target.id); };
      root.addEventListener('input', onEvent, true);
      root.addEventListener('change', onEvent, true);
    },
    /** The part of the saved settings this model owns, in the saved format. */
    saved() {
      const result = {};
      for (const field of fields) writePath(result, field.name, readPath(values, field.name));
      return result;
    },
  };
}
