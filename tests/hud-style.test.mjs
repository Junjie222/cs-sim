import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { hudStyleFor, movementFor, offeredHudStyles, VALORANT_CHOICES } from '../src/game-choices.mjs';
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
  // The Valorant entries are only added with a prepared Valorant map (offerValorant).
  assert.deepEqual(values('hud-style').sort(), offeredHudStyles(false).sort());
  assert.deepEqual(values('lobby-hud-style').sort(), offeredHudStyles(false).sort());
  assert.deepEqual(values('lobby-physics').sort(), Object.keys(MOVEMENT_PRESETS).filter(id => id !== 'valorant').sort());
  for (const { menu, before } of VALORANT_CHOICES) {
    const from = html.indexOf(`id="${menu.slice(1)}"`);
    assert.ok(from > 0, menu);
    if (before) assert.ok(html.slice(from, from + 2500).includes(before.slice(1, -1)), `${menu} has ${before}`);
  }
});

test('a saved Valorant choice rests without the pack and is there again with it', () => {
  assert.deepEqual(offeredHudStyles(true), [...HUD_STYLES]);
  assert.equal(hudStyleFor('valorant', false), 'csgo');
  assert.equal(hudStyleFor('valorant', true), 'valorant');
  assert.equal(hudStyleFor('clean', false), 'clean');
  assert.equal(movementFor('valorant', false), 'csgo-kz');
  assert.equal(movementFor('valorant', true), 'valorant');
  assert.equal(movementFor('csgo-surf', false), 'csgo-surf');
});
