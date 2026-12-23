import assert from 'node:assert/strict';
import test from 'node:test';
import { jumpstatChatParts } from '../src/jumpstat-output.mjs';

const jump = { type: 'LJ', tier: 'godlike', distance: 262.418, pre: 276.12, max: 331.4, sync: 88.25, strafes: [1, 2, 3], airTicks: 97, height: 56.2,
  wReleasedClean: true, wTicks: 0, ol: 1, da: 2 };
const text = (js, detail) => jumpstatChatParts(js, detail).map(part => part.text).join('');

test('the chat line has the detail that was asked for', () => {
  assert.equal(text(jump, 'distance'), '[KZ] LJ: 262.42');
  assert.equal(text(jump), '[KZ] LJ: 262.42 [Pre: 276.12 | Max: 331.4 | Sync: 88.3% | Strafes: 3 | Air: 97 | Height: 56.2]');
  assert.match(text(jump, 'full'), / \| -W: ✓ \| W: 0 \| OL: 1 \| DA: 2\]$/);
});

test('a personal best, a streak and a failed jump are marked', () => {
  assert.equal(text({ ...jump, isPB: true, streakLabel: 'RAMPAGE (3x)' }, 'distance'), '[KZ] LJ: 262.42 [PB] · RAMPAGE (3x)');
  const failed = jumpstatChatParts({ ...jump, failed: true, tier: 'failed' }, 'distance');
  assert.deepEqual(failed[1], { cls: 'kz-tier-failed', text: 'FAILED LJ: 262.42' });
});
