// The look's settings beyond light, weather and colour grading: focus that follows somebody, styles, highlighted players, film lights,
// effects on kills, the feel of the camera, and look shaders. They are part of the look like every other setting (editor-look.mjs adds
// them to its list), so each of them can be keyed, copied, undone, saved in a preset and shaped in the graph editor. Every one starts at
// a value that leaves the picture alone: a film from before they existed looks the same.
//
// A field with `own` has its control in a panel of its own (look-tools.mjs) instead of the long list of sliders. `stays` marks what
// belongs to the film's scene and not to its colours: picking a look preset leaves it as it is.

const percent = { min: 0, max: 1, step: 0.01, value: 0, own: true };
const one = value => String(Math.round(value * 10) / 10);
const metres = value => `${Math.round(value * 100) / 100} m`;
const seconds = value => `${Math.round(value * 100) / 100} s`;
const degrees = value => `${Math.round(value)}°`;

export const LIGHT_COUNT = 4;
export const SHADER_VALUES = 8;
const lightNumbers = Array.from({ length: LIGHT_COUNT }, (_, index) => index + 1);
// Where a light can be, in world metres (or metres from the camera or the player it is fixed to).
const PLACE = { min: -4000, max: 4000, step: 0.01, value: 0, own: true, stays: true, text: metres };

const lightFields = Object.fromEntries(lightNumbers.flatMap(n => [
  [`light${n}`, { min: 0, max: 4, step: 0.01, value: 0, own: true, stays: true, label: `Light ${n}`, text: value => value ? `${Math.round(value * 100)}%` : 'Off' }],
  [`light${n}X`, { ...PLACE, label: `Light ${n} X` }],
  [`light${n}Y`, { ...PLACE, label: `Light ${n} Y` }],
  [`light${n}Z`, { ...PLACE, label: `Light ${n} Z` }],
  [`light${n}Reach`, { min: 0.5, max: 60, step: 0.1, value: 8, own: true, stays: true, label: `Light ${n} reach`, text: metres }],
  [`light${n}Cone`, { min: 5, max: 180, step: 1, value: 180, own: true, stays: true, label: `Light ${n} cone`, text: value => value >= 180 ? '360°' : degrees(value) }],
  [`light${n}Yaw`, { min: -180, max: 180, step: 1, value: 0, wrap: true, own: true, stays: true, label: `Light ${n} yaw`, text: degrees }],
  [`light${n}Pitch`, { min: -90, max: 90, step: 1, value: -45, own: true, stays: true, label: `Light ${n} pitch`, text: degrees }],
]));

export const EXTRA_FIELDS = Object.freeze({
  // The finished picture.
  brightness: { min: -1, max: 1, step: 0.01, value: 0, label: 'Brightness' },
  fade: { ...percent, label: 'Fade' },
  // Focus. The f-stop makes the blur behave like a lens; 0 keeps the simple blur looks had before.
  fstop: { min: 0, max: 22, step: 0.1, value: 0, own: true, label: 'F-stop', text: value => value ? `f/${one(value)}` : 'Off' },
  focusShift: { min: -5, max: 5, step: 0.05, value: 0, own: true, stays: true, label: 'Focus offset', text: value => `${value > 0 ? '+' : ''}${metres(value)}` },
  bokehSqueeze: { min: 1, max: 2, step: 0.01, value: 1, own: true, label: 'Anamorphic bokeh', text: value => value > 1 ? `${Math.round(value * 100) / 100}×` : 'Round' },
  bokehGlow: { ...percent, label: 'Bokeh brightness' },
  // Styles.
  keepColor: { ...percent, label: 'Selective colour' },
  keepRange: { ...percent, value: 0.2, label: 'Colour tolerance' },
  dream: { ...percent, label: 'Dream' },
  vhs: { ...percent, label: 'VHS' },
  cel: { ...percent, label: 'Cel shading' },
  celSteps: { min: 2, max: 8, step: 1, value: 4, own: true, label: 'Cel shading steps', text: value => String(Math.round(value)) },
  ink: { ...percent, label: 'Outlines' },
  inkSize: { min: 0.5, max: 4, step: 0.1, value: 1, own: true, label: 'Outline width', text: value => `${one(value)}×` },
  // The world around the highlighted players.
  worldGrey: { ...percent, label: 'Desaturate map' },
  worldDark: { ...percent, label: 'Darken map' },
  worldFlat: { ...percent, label: 'Solid map colour' },
  worldShade: { ...percent, value: 0.5, label: 'Map shading' },
  skyFlat: { ...percent, label: 'Solid sky colour' },
  // Rain running down the lens.
  lensRain: { ...percent, label: 'Lens rain' },
  lensDrops: { ...percent, value: 0.5, label: 'Lens drop size' },
  // What a kill sets off.
  killFlash: { ...percent, label: 'Kill flash' },
  killFlashTime: { min: 0.05, max: 2, step: 0.01, value: 0.35, own: true, label: 'Flash length', text: seconds },
  killWave: { ...percent, label: 'Shockwave' },
  waveSpeed: { min: 2, max: 60, step: 0.5, value: 18, own: true, label: 'Shockwave speed', text: value => `${one(value)} m/s` },
  waveTime: { min: 0.2, max: 8, step: 0.05, value: 2.5, own: true, label: 'Shockwave length', text: seconds },
  killZoom: { ...percent, stays: true, label: 'Kill zoom' },
  killShake: { ...percent, stays: true, label: 'Kill shake' },
  // The feel of the camera.
  povShake: { ...percent, stays: true, label: 'First person shake' },
  povShakePace: { min: 0.3, max: 3, step: 0.05, value: 1, own: true, stays: true, label: 'First person shake speed', text: value => `${Math.round(value * 100) / 100}×` },
  aimSmooth: { ...percent, stays: true, label: 'Aim smoothing' },
  strafeLean: { ...percent, stays: true, label: 'Strafe roll' },
  viewKick: { min: 0, max: 2, step: 0.01, value: 1, own: true, stays: true, label: 'View recoil' },
  jolt: { ...percent, stays: true, label: 'Gunshot shake' },
  // Film lights.
  ...lightFields,
  lightBeams: { ...percent, stays: true, label: 'Light beams' },
  // The film's own shader: how much of it shows, and its own settings.
  shaderMix: { ...percent, value: 1, label: 'Special effect amount' },
  ...Object.fromEntries(Array.from({ length: SHADER_VALUES }, (_, index) => [`shader${index + 1}`, { ...percent, label: `Special effect setting ${index + 1}` }])),
});

const LIGHT_COLORS = ['#ffd9a8', '#7fb4ff', '#ff5a4a', '#ffffff'];
export const EXTRA_COLORS = Object.freeze({
  fadeColor: '#000000', keepHue: '#c8281e', inkColor: '#0a0a0c', worldColor: '#ffffff', skyColor: '#ffffff', xrayColor: '#ff3b30',
  killFlashColor: '#ffffff', waveColor: '#ffb050', ...Object.fromEntries(lightNumbers.map(n => [`light${n}Color`, LIGHT_COLORS[n - 1]])),
});
export const EXTRA_COLOR_LABELS = Object.freeze({
  fadeColor: 'Fade colour', keepHue: 'Colour to keep', inkColor: 'Outline colour', worldColor: 'Map colour', skyColor: 'Sky colour', xrayColor: 'X-ray colour',
  killFlashColor: 'Flash colour', waveColor: 'Shockwave colour', ...Object.fromEntries(lightNumbers.map(n => [`light${n}Color`, `Light ${n} colour`])),
});

export const SHADER_LIMIT = 24000;
// The nine bots a take has, and the film's actors from 17 on (film-actors.mjs).
const HIDE_TOKEN = /^(?:effects|weapon|player|bot:(?:\d|1[7-9]|[2-9]\d))$/;
/** What a film leaves out, as one sorted text ("bot:1,weapon"); what is not known is dropped. */
export function cleanHide(value) {
  if (typeof value !== 'string') return undefined;
  return [...new Set(value.split(',').filter(token => HIDE_TOKEN.test(token)))].sort().join(',');
}
const FOCUS_ON = /^(?:distance|player|weapon|bot:(?:\d|1[7-9]|[2-9]\d))$/;

/**
 * Settings that are one of a few words. Keyed, they switch when the next key is reached, except focusOn, which is racked
 * (look-focus.mjs). `clean` returns a valid value or undefined.
 */
const choice = (label, options, more = {}) => ({ label, options, value: options[0][0], clean: value => options.some(([id]) => id === value) ? value : undefined, ...more });
export const LOOK_CHOICES = Object.freeze({
  focusOn: choice('Focus on', [['distance', 'Distance'], ['player', 'Player'], ['weapon', 'Weapon']], { stays: true, clean: value => FOCUS_ON.test(value ?? '') ? value : undefined }),
  focusBone: choice('Body part', [['head', 'Head'], ['chest', 'Chest'], ['hips', 'Hips'], ['handR', 'Right hand']], { stays: true }),
  bokeh: choice('Bokeh shape', [['round', 'Round'], ['5', '5 blades'], ['6', '6 blades'], ['8', '8 blades']]),
  cast: choice('Highlight players', [['all', 'All'], ['player', 'Player'], ['bots', 'Bots'], ['focus', 'In focus']]),
  xray: choice('X-ray', [['off', 'Off'], ['tint', 'Solid colour'], ['full', 'Normal']]),
  waveStyle: choice('Shockwave style', [['colour', 'Restore colour'], ['drain', 'Remove colour'], ['light', 'Light ring'], ['white', 'White world']]),
  killCue: choice('Kills', [['all', 'All'], ['headshots', 'Headshots'], ['last', 'Last kill']]),
  lightningCue: choice('Lightning', [['free', 'Random'], ['kills', 'On kills']]),
  ...Object.fromEntries(lightNumbers.map(n => [`light${n}On`, choice(`Light ${n} attached to`, [['world', 'None'], ['camera', 'Camera'], ['player', 'Player']], { stays: true })])),
  hide: { label: 'Hidden', value: '', stays: true, clean: cleanHide },
  shader: { label: 'Special effect', value: '', clean: value => typeof value === 'string' && value.length <= SHADER_LIMIT ? value.replace(/\r\n?/g, '\n') : undefined },
});

/** The settings of a look that belong to the film's scene, to put back over a preset. */
export function sceneSettings(look) {
  const kept = {};
  for (const [name, field] of Object.entries(EXTRA_FIELDS)) if (field.stays) kept[name] = look[name];
  for (const [name, field] of Object.entries(LOOK_CHOICES)) if (field.stays) kept[name] = look[name];
  for (const n of lightNumbers) kept[`light${n}Color`] = look[`light${n}Color`];
  return kept;
}

const LIGHTS = lightNumbers.map(n => `light${n}`);
export const lightsOn = look => LIGHTS.some(name => look[name] > 0);
/** True when the look has a shader and it shows. */
export const shaderOn = look => Boolean(look.shader) && look.shaderMix > 0;

/** True when the last pass has none of these to add to the finished picture. */
export function pictureStyleIsNeutral(look) {
  return !look.brightness && !(look.fade > 0) && !(look.keepColor > 0) && !(look.dream > 0) && !(look.vhs > 0) && !(look.cel > 0) &&
    !(look.lensRain > 0) && !(look.killFlash > 0) && !shaderOn(look);
}
/** True when nothing is drawn over the world itself (world-style.mjs). */
export function worldStyleIsNeutral(look) {
  return !(look.worldGrey > 0) && !(look.worldDark > 0) && !(look.worldFlat > 0) && !(look.skyFlat > 0) && !(look.ink > 0) && !(look.killWave > 0) &&
    (look.xray ?? 'off') === 'off' && !lightsOn(look) && !shaderOn(look);
}
/** True when the camera is as the take and its path have it (look-feel.mjs). */
export function feelIsNeutral(look) {
  return !(look.povShake > 0) && !(look.aimSmooth > 0) && !(look.strafeLean > 0) && !(look.jolt > 0) && (look.viewKick ?? 1) === 1;
}

/** Looks made of these settings, for the preset list. */
export const EXTRA_PRESETS = Object.freeze({
  redNoir: { name: 'Noir, selective colour', saturation: 1, contrast: 1.28, vignette: 0.5, grain: 0.28, exposure: 0.95, keepColor: 1, keepHue: '#c8281e', keepRange: 0.15 },
  dream: { name: 'Dream', dream: 0.7, bloom: 0.4, bloomSize: 0.8, saturation: 1.06, contrast: 0.92, temperature: 0.08, vignette: 0.15 },
  vhs: { name: 'VHS', vhs: 0.75, saturation: 1.12, contrast: 1.05, grain: 0.22, vignette: 0.2 },
  cel: { name: 'Cel shading', cel: 0.85, celSteps: 4, ink: 0.9, saturation: 1.25, contrast: 1.06 },
  whiteWorld: { name: 'White world', worldFlat: 0.92, worldColor: '#ffffff', worldShade: 0.55, worldGrey: 1, skyFlat: 1, skyColor: '#ffffff', contrast: 1.05 },
  greyWorld: { name: 'Grey world', worldGrey: 1, worldDark: 0.25, contrast: 1.12, vignette: 0.3 },
});
