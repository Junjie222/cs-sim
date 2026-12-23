import assert from 'node:assert/strict';
import test from 'node:test';
import { CAPTION_LIMIT, KEY_BITS, captionAlpha, drawClipHud, keyBits, movementLayout, normalizeCaption, speedColor } from '../src/clip-hud.mjs';
import { crosshairRects } from '../src/crosshair.mjs';
import { createRecorder, parseReplay, sampleReplay } from '../src/replay.mjs';

const pose = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, yaw: 0, pitch: 0, grounded: true, crouched: false };

test('held movement keys become a bitmask', () => {
  assert.equal(keyBits({ forward: 1, strafe: -1, jump: true, crouch: false }), KEY_BITS.forward | KEY_BITS.left | KEY_BITS.jump);
  assert.equal(keyBits({ forward: -1, strafe: 1, crouch: true, walk: true }), KEY_BITS.back | KEY_BITS.right | KEY_BITS.crouch | KEY_BITS.walk);
  assert.equal(keyBits(undefined), 0);
});

test('recorded keys survive a take round trip and are validated', () => {
  const recorder = createRecorder({ mapId: 'local-mirage', tickRate: 128 });
  recorder.capture(pose, [], { keys: KEY_BITS.forward | KEY_BITS.right });
  recorder.capture(pose, [], { keys: 0 });
  const take = parseReplay(JSON.stringify(recorder.finish()), ['local-mirage']);
  assert.equal(sampleReplay(take, 0).keys, KEY_BITS.forward | KEY_BITS.right);
  assert.equal(sampleReplay(take, 1 / 128).keys, undefined);
  const bad = { ...take, frames: [{ ...pose, keys: 999 }] };
  assert.throws(() => parseReplay(JSON.stringify(bad), ['local-mirage']), /Invalid combat data/);
});

test('the speed counter colours match the live indicator', () => {
  assert.equal(speedColor(100), '#ffffff');
  assert.equal(speedColor(250), '#ffe27a');
  assert.equal(speedColor(300), '#7dff8a');
});

test('captions are one trimmed line of at most the limit', () => {
  assert.equal(normalizeCaption('  ace\n on   b\t'), 'ace on b');
  assert.equal(normalizeCaption(undefined), '');
  assert.equal(normalizeCaption('x'.repeat(CAPTION_LIMIT + 9)).length, CAPTION_LIMIT);
});

test('start and end captions fade over their three seconds', () => {
  assert.equal(captionAlpha(5, 10, 'clip'), 1);
  assert.equal(captionAlpha(0, 10, 'start'), 1);
  assert.ok(captionAlpha(2.8, 10, 'start') > 0 && captionAlpha(2.8, 10, 'start') < 1);
  assert.equal(captionAlpha(3.2, 10, 'start'), 0);
  assert.equal(captionAlpha(6.9, 10, 'end'), 0);
  assert.ok(captionAlpha(7.2, 10, 'end') > 0 && captionAlpha(7.2, 10, 'end') < 1);
  assert.equal(captionAlpha(10, 10, 'end'), 1);
  // A clip shorter than the window shows the caption from the first or to the last frame.
  assert.equal(captionAlpha(0, 2, 'end'), 0);
  assert.equal(captionAlpha(2, 2, 'end'), 1);
  assert.equal(captionAlpha(0, 0, 'clip'), 0);
});

test('a long caption shrinks to fit the frame', () => {
  const fonts = [];
  const context = new Proxy({}, {
    get: (target, name) => name in target ? target[name] : name === 'measureText' ? text => ({ width: text.length * 40 }) : () => {},
    set: (target, name, value) => { if (name === 'font') fonts.push(value); target[name] = value; return true; },
  });
  drawClipHud(context, { caption: { text: 'x'.repeat(60), place: 'lower-right', alpha: 1 } }, 1280, 720);
  // The stub measures every font at 40 px per character, so the fitted width scales with the size ratio.
  const sizes = fonts.map(font => Number(/(\d+)px/.exec(font)[1]));
  const fitted = 60 * 40 * sizes.at(-1) / sizes[0];
  assert.ok(sizes.at(-1) < sizes[0] && fitted <= 1280, `fitted width ${fitted}`);
  assert.equal(context.textAlign, 'right');
});

test('the movement overlays stay where they were, and stand on the margin at the bottom', () => {
  const plain = movementLayout({ speed: true, keys: true, jump: false }, 1080, 1920, 1080);
  assert.deepEqual([plain.x, plain.speedY, plain.keysX, plain.keysY, plain.unit], [960, 1080 * 0.62, 960 - 1.6 * 1080 * 0.034, 1080 * 0.68, 1080 * 0.034]);
  for (const size of [0.75, 1, 2]) for (const place of ['lower', 'corner']) {
    const at = movementLayout({ place, size, speed: true, keys: true, jump: true }, 1080, 1920, 1080);
    // From the top: the number, the line about the jump, the keys, and then the margin.
    assert.ok(at.speedY + 1080 * size * 0.021 <= at.jumpY - 1080 * size * 0.011 && at.jumpY + 1080 * size * 0.011 <= at.keysY);
    assert.ok(Math.abs(at.keysY + 3.2 * at.unit - 1026) < 1e-6);
    assert.equal(at.align, place === 'corner' ? 'left' : 'center');
  }
  const alone = movementLayout({ place: 'lower', speed: true }, 1080, 1920, 1080);
  assert.ok(Math.abs(alone.speedY + 1080 * 0.021 - 1026) < 1e-6);
  const texts = [], context = new Proxy({}, { get: (target, name) => name in target ? target[name] : name === 'fillText' ? text => texts.push([text, target.fillStyle]) : () => {}, set: (target, name, value) => { target[name] = value; return true; } });
  drawClipHud(context, { speed: 300, jump: 'Take-off 250', hud: { plain: true } }, 1280, 720);
  drawClipHud(context, { speed: 300 }, 1280, 720);
  assert.deepEqual(texts, [['300', '#ffffff'], ['Take-off 250', '#ffffff'], ['300', '#7dff8a']]);
});

test('the crosshair scales from 1080p and stays centred on whole pixels', () => {
  const settings = { length: 4, thickness: 2, gap: 3, dot: true };
  const full = crosshairRects(settings, 1920, 1080);
  assert.equal(full.length, 5);
  assert.deepEqual(full[0], [959, 533, 2, 4], 'top arm');
  assert.deepEqual(full[3], [963, 539, 4, 2], 'right arm');
  const uhd = crosshairRects(settings, 3840, 2160);
  assert.deepEqual(uhd[0], [1918, 1066, 4, 8]);
  // A dot-only crosshair, and a thin one that never disappears at small sizes.
  assert.equal(crosshairRects({ length: 0, thickness: 2, gap: 3, dot: true }, 1920, 1080).length, 1);
  assert.equal(crosshairRects({ length: 0, thickness: 2, gap: 3, dot: false }, 1920, 1080).length, 0);
  assert.ok(crosshairRects({ length: 1, thickness: 1, gap: 1 }, 640, 360).every(([, , w, h]) => w >= 1 && h >= 1));
});
