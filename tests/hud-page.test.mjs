import assert from 'node:assert/strict';
import test from 'node:test';
import { hudSummary } from '../src/hud-page.mjs';

const summary = (ids, jump = false) => hudSummary({ on: id => ids.includes(id), jump });
test('the HUD row of the Export page names what is on', () => {
  assert.equal(summary(['video-killfeed', 'video-crosshair', 'video-weapon']), 'Kill feed, crosshair');
  assert.equal(summary(['video-weapon']), 'Off');
  assert.equal(summary(['video-player-hud', 'video-holds', 'review-bot-esp', 'video-weapon'], true), 'Full HUD, key hints, jump stats, Bot ESP');
  assert.equal(summary(['video-crosshair']), 'Crosshair, no weapon');
});
