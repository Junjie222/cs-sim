import assert from 'node:assert/strict';
import test from 'node:test';
import { createKeymap, KEY_ACTIONS, keyName } from '../src/editor-keys.mjs';
import { freePlaceName, normalizePlaces, putPlace } from '../src/camera-places.mjs';
import { hintFor, HINTS } from '../src/hint-bar.mjs';
import { markRooms } from '../src/mark-names.mjs';

const keymap = createKeymap(null);
const keyOf = id => keyName(keymap.keys(id).find(Boolean));
test('the line goes by what is going on, with the keys that are set', () => {
  assert.match(hintFor({ rendering: true, picked: true }, keyOf), /^Rendering/);
  assert.equal(hintFor({ free: true, freeEmpty: true }, keyOf), 'Hold the right button and fly with W A S D · K keys this view');
  assert.match(hintFor({ free: true }, keyOf), /^K keys this view · , \/ \. go/);
  assert.match(hintFor({}, keyOf), /^Space plays · 2 flies · K keys the camera · I \/ O mark · Ctrl\+K searches$/);
});
test('an action without a key is left out, and no line is empty', () => {
  assert.equal(hintFor({}, id => id === 'play' ? 'N' : ''), 'N plays · Ctrl+K searches');
  for (const [id, text] of HINTS) {
    assert.ok(hintFor({ [id]: true }, () => 'X').length > 10, id);
    for (const [, action] of text.matchAll(/\[(\w+)\]/g)) assert.ok(action === 'search' || KEY_ACTIONS.some(row => row.id === action) || ['recordFlight', 'cutHere', 'nudgeBack', 'nudgeForward', 'duplicateKeys'].includes(action), action);
  }
});
test('a mark has the room up to the next one', () => {
  assert.deepEqual(markRooms([1, 2, 6], 10), [0.1, 0.4, 0.4]);
  assert.deepEqual(markRooms([6, 1, 1], 10), [0.4, 0, 0.5]);
  assert.deepEqual(markRooms([1], 0), [0]);
});
const pose = { x: 1, y: 2, z: 3, yaw: 0, pitch: 0, roll: 0, fov: 70 };
test('saved views belong to their map, and a name is there once', () => {
  let list = putPlace([], { map: 'a', name: ' Long  one ', pose });
  list = putPlace(list, { map: 'b', name: 'View 1', pose });
  list = putPlace(list, { map: 'a', name: 'Long one', pose: { ...pose, x: 9 } });
  assert.deepEqual(list.map(row => [row.map, row.name, row.pose.x]), [['a', 'Long one', 9], ['b', 'View 1', 1]]);
  assert.deepEqual([freePlaceName(list, 'b'), freePlaceName(list, 'a')], ['View 2', 'View 1']);
  assert.deepEqual(normalizePlaces([null, { map: 'a', name: 'x' }, { map: 'a', name: '', pose }, { map: 'a', name: 'x', pose: { x: 'y' } }]), []);
  assert.deepEqual(normalizePlaces('junk'), []);
});
