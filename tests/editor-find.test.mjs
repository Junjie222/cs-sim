import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { findSettings } from '../src/editor-find.mjs';
import { LOOK_FIELDS } from '../src/editor-look.mjs';
import { ROOMS } from '../src/editor-rooms.mjs';
import { FOLD_WORDS, SETTING_WORDS } from '../src/editor-words.mjs';

const ids = new Set(ROOMS.flatMap(room => [room.id, ...room.folds.map(fold => fold.id)]));
// What the panel itself lists (editor-rooms-view.mjs, controls): tabs, folds, the sections with a title of their own, settings.
const rows = [
  ...ROOMS.flatMap(room => [{ label: room.label, group: 'Tab', words: FOLD_WORDS[room.id] ?? '' },
    ...room.folds.filter(fold => !fold.plain).map(fold => ({ label: fold.title, group: room.label, words: FOLD_WORDS[fold.id] ?? '' }))]),
  ...Object.keys(FOLD_WORDS).filter(key => !ids.has(key)).map(label => ({ label, group: '', words: FOLD_WORDS[label] })),
  ...[...new Set([...Object.keys(SETTING_WORDS), ...Object.values(LOOK_FIELDS).map(field => field.label).filter(Boolean)])].map(label => ({ label, group: '', words: SETTING_WORDS[label] ?? '' })),
];
const top = query => findSettings(query, rows).slice(0, 3).map(row => row.label);

test('the usual words find their setting among the first three', () => {
  const wanted = { 'kill feed': 'Kill feed', killfeed: 'Kill feed', hud: 'HUD', crosshair: 'Crosshair', viewmodel: 'Viewmodel', ragdoll: 'Ragdolls', dof: 'Depth of field',
    'x-ray': 'X-ray', xray: 'X-ray', 'slow motion': 'Slow motion', slowmo: 'Slow motion', 'slow-mo': 'Slow motion', range: 'Range', 'what to film': 'Range', 'speed colours': 'HUD', 'save without asking': 'Skip save dialog', edgebug: 'Key hints (EB, JB, PX)', jumpbug: 'Key hints (EB, JB, PX)', fps: 'Frame rate', fov: 'Field of view',
    'green screen': 'X-ray and green screen', campath: 'Camera path', freecam: 'Free cam', 'black bars': 'Letterbox', glow: 'Bloom', keyframes: 'Keyframes', wallhack: 'Bot ESP', '4k': 'Resolution', handheld: 'Camera shake', noclip: 'Free cam' };
  for (const [query, label] of Object.entries(wanted)) assert.ok(top(query).includes(label), `${query}: ${top(query).join(' | ')}`);
});
test('a setting is still found by the name it had before', () => {
  const wanted = { 'take-off speed': 'Jump stats', 'hide the weapon': 'Viewmodel', 'track player': 'Mode', 'shake speed': 'Pace', 'keyframe easing': 'Ease', 'what it follows': 'Target', 'every key': 'Keyframes', 'this key': 'Selected keyframe',
    'timing to the next key': 'Easing curve', 'whole path': 'Camera path', 'ready-made moves': 'Camera moves', 'cuts and split screen': 'Cuts', 'handheld and feel': 'Camera shake', 'flying and recording': 'Free cam',
    glide: 'Smoothing', 'record a flight': 'Record camera', 'saved views': 'Saved positions', 'framing guides': 'Guides', 'camera for other programs': 'Import / export camera', people: 'Players',
    'things that go off': 'Effects', cues: 'Effects', 'sky and light': 'Sky and lighting', 'sun over time': 'Time of day', 'film lights': 'Lights', 'show and hide': 'Visibility', 'weapon in hand': 'Viewmodel',
    'how bodies fall': 'Ragdolls', 'copy look': 'Presets', 'even exposure': 'Auto exposure', 'focus blur': 'Depth of field', 'frame and fades': 'Letterbox and fades', 'special effect': 'Special effect amount', 'players and world': 'X-ray and green screen',
    'on kills': 'Kill effects', 'length and loop': 'Trim and loop', highlights: 'Movement', 'save as': 'Format', 'name and folder': 'File name and folder', 'extra layers': 'Render layers', pictures: 'Screenshot', 'render list': 'Render queue' };
  for (const [query, label] of Object.entries(wanted)) assert.ok(top(query).includes(label), `${query}: ${top(query).join(' | ')}`);
});
test('the words belong to something the editor has', () => {
  const text = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8') + fs.readdirSync(new URL('../src/', import.meta.url)).filter(name => name.endsWith('.mjs') && !/^editor-(words|find)/.test(name))
    .map(name => fs.readFileSync(new URL(`../src/${name}`, import.meta.url), 'utf8')).join('\n');
  const there = label => [`>${label}<`, `> ${label}<`, `'${label}'`].some(form => text.includes(form));
  assert.deepEqual([...Object.keys(SETTING_WORDS), ...Object.keys(FOLD_WORDS).filter(key => !ids.has(key))].filter(label => !there(label)), []);
});
