import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { HUD_STYLES, savedHudStyle } from '../src/hud-style.mjs';
import { MOVEMENT_PRESETS } from '../src/movement.mjs';

test('a saved HUD style is kept, whatever build saved it', () => {
  for (const style of HUD_STYLES) assert.equal(savedHudStyle(style), style);
  assert.equal(savedHudStyle('minimal'), 'clean');
  assert.equal(savedHudStyle(undefined), 'csgo');
  assert.equal(savedHudStyle('toString'), 'csgo');
});

test('the lobby and the settings name every HUD style and movement preset, so neither menu goes blank', async () => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  const values = id => [...html.slice(html.indexOf(`<select id="${id}"`)).split('</select>')[0].matchAll(/value="([^"]+)"/g)].map(match => match[1]);
  assert.deepEqual(values('hud-style').sort(), [...HUD_STYLES].sort());
  assert.deepEqual(values('lobby-hud-style').sort(), [...HUD_STYLES].sort());
  assert.deepEqual(values('lobby-physics').sort(), Object.keys(MOVEMENT_PRESETS).sort());
});
