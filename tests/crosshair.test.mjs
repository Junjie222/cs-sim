import assert from 'node:assert/strict';
import test from 'node:test';
import {
  crosshairColors, crosshairFromCode, crosshairRects, crosshairSizes, crosshairSpread, crosshairStyle, crosshairToCode, crosshairVisible,
  drawCrosshair, editCrosshair, normalizeCrosshair, styleCrosshair,
} from '../src/crosshair.mjs';
import { decodeCrosshairCode, encodeCrosshairCode } from '../src/crosshair-code.mjs';

const PLAIN = Object.freeze({ name: 'Valorant Cyan', color: '#00f5d4', length: 4, thickness: 2, gap: 3, outline: true, dot: false, dynamic: false });
const CS2_CODE = 'CSAB6Oby2JUDOrBRy4jRcsR6JOQdhbszKF9GuKQGhKVwAc';
const CSGO_CODE = 'CSGO-WsnnD-eHaMw-QNDf9-oxuDh-ydOUD';

test('saved crosshairs from before share codes keep every value and gain no fields', () => {
  assert.deepEqual(normalizeCrosshair(PLAIN), PLAIN);
  assert.deepEqual(normalizeCrosshair({ ...PLAIN, dynamic: true }), { ...PLAIN, dynamic: true });
  assert.equal(crosshairStyle(PLAIN).label, 'Static cross');
  assert.equal(crosshairStyle({ ...PLAIN, dynamic: true }).label, 'Dynamic cross');
  // They open exactly as before: while moving, never from a shot.
  assert.equal(crosshairSpread(PLAIN, { speed: 6, sinceShot: 0 }), 0);
  assert.ok(Math.abs(crosshairSpread({ ...PLAIN, dynamic: true }, { speed: 5, grounded: false, sinceShot: 0 }) - 8.5) < 1e-9);
  assert.equal(crosshairSpread({ ...PLAIN, dynamic: true }, { speed: 50 }), 10);
});

test('damaged saved values fall back instead of breaking the HUD', () => {
  const fixed = normalizeCrosshair({ color: 'red', length: 'long', thickness: 900, style: 42, alpha: 999, code: 'nonsense', screenHeight: 1, cs: 5 }, PLAIN);
  assert.equal(fixed.color, PLAIN.color);
  assert.equal(fixed.length, 4);
  assert.equal(fixed.thickness, 32);
  assert.equal(fixed.alpha, 255);
  assert.equal(fixed.screenHeight, 240);
  for (const name of ['style', 'code', 'cs']) assert.ok(!(name in fixed), name);
});

test('a CS:GO code becomes the pixels CS:GO draws at 1080p', () => {
  // size 10, thickness 0.6, gap -2.2, outline 1, green, alpha 200.
  const config = crosshairFromCode(CSGO_CODE);
  assert.equal(config.screenHeight, 1080);
  assert.equal(config.length, 23, '10 * 1080 / 480 = 22.5');
  assert.equal(config.thickness, 1);
  assert.equal(config.gap, 1, '3.6 - 2.2 = 1.4');
  assert.equal(config.color, '#32fa32');
  assert.equal(config.alpha, 200);
  assert.equal(config.outline, true);
  assert.equal(config.dynamic, true);
  // One pixel thick, one pixel free on both sides of the middle one.
  assert.deepEqual(crosshairRects(config, 1920, 1080), [[960, 516, 1, 23], [960, 542, 1, 23], [936, 540, 23, 1], [962, 540, 23, 1]]);
});

test('a CS2 code keeps its pixels at its own screen height and scales to others', () => {
  const config = crosshairFromCode(CS2_CODE);
  assert.equal(config.screenHeight, 1440);
  assert.equal(config.tStyle, true);
  assert.equal(config.outline, true);
  assert.equal(crosshairColors(config).halfOutline, true);
  assert.equal(crosshairColors(config).outline, 'rgba(40, 50, 60, 0.502)');
  assert.equal(crosshairColors(config).fill, 'rgba(10, 20, 30, 0.784)');
  assert.deepEqual(crosshairSizes(config, 1), { bar: 12, length: 255, half: 6, gap: -7, before: -1, after: -1, outline: 1 });
  assert.equal(crosshairSizes(config, 0.5).length, 128);
  // T-style: no top arm.
  assert.equal(crosshairRects(config, 2560, 1440).length, 3);
});

test('an imported code comes back unchanged, and an edited one keeps the settings that are not shown here', () => {
  const config = crosshairFromCode(CS2_CODE);
  assert.equal(crosshairToCode(config), CS2_CODE);
  assert.equal(crosshairToCode(normalizeCrosshair(JSON.parse(JSON.stringify(config)))), CS2_CODE, 'after saving and loading');
  const edited = editCrosshair(config, { length: 20 });
  assert.equal(edited.code, undefined);
  assert.deepEqual(decodeCrosshairCode(crosshairToCode(edited)), { ...decodeCrosshairCode(CS2_CODE), length: 20 });
  // Turning the outline off and on gives a whole outline.
  assert.equal(decodeCrosshairCode(crosshairToCode(editCrosshair(config, { outline: false }))).outlineMode, 0);
  assert.equal(decodeCrosshairCode(crosshairToCode(editCrosshair(config, { outline: true }))).outlineMode, 1);
  assert.equal(crosshairToCode(crosshairFromCode(CSGO_CODE), { game: 'csgo' }), CSGO_CODE);
});

test('any crosshair can be copied for CS2 and for CS:GO and looks the same when it is read back', () => {
  const samples = [PLAIN, { ...PLAIN, thickness: 1, gap: 2, dot: true, dynamic: true }, { ...PLAIN, length: 9, thickness: 3, gap: 6, color: '#ff66e5' },
    normalizeCrosshair({ ...PLAIN, style: 5, tStyle: true, alpha: 180, outlineThickness: 2 }), crosshairFromCode(CSGO_CODE)];
  for (const sample of samples) {
    for (const game of ['cs2', 'csgo']) {
      const code = crosshairToCode(sample, { game });
      assert.match(code, game === 'cs2' ? /^CS[^G]/ : /^CSGO-/);
      const read = crosshairFromCode(code);
      assert.equal(read.color, sample.color.toLowerCase());
      assert.equal(read.alpha, sample.alpha ?? 255);
      assert.equal(Boolean(read.tStyle), Boolean(sample.tStyle));
      assert.equal(read.outline, sample.outline);
      assert.equal(crosshairStyle(read).moves, crosshairStyle(sample).moves);
      const before = crosshairSizes(sample, 1);
      const after = crosshairSizes(read, 1);
      assert.equal(after.length, before.length, `${game} length`);
      assert.equal(after.bar, before.bar, `${game} thickness`);
      assert.equal(after.before, before.before, `${game} gap`);
    }
  }
});

test('a code made at a small window says so, so CS2 scales it like the window did', () => {
  assert.equal(decodeCrosshairCode(crosshairToCode(PLAIN, { stageHeight: 720 })).screenHeight, 720);
});

test('a dynamic crosshair opens by the gun it is given, within the picture and the limit of the code', () => {
  const dynamic = normalizeCrosshair({ ...PLAIN, style: 2 });
  assert.equal(crosshairSpread(dynamic, { speed: 6, bloom: 14 }), 14);
  assert.equal(crosshairSpread(dynamic, { speed: 6, bloom: 0 }), 0, 'the gun decides, not the movement');
  assert.ok(crosshairSpread(dynamic, { bloom: 5000 }) < 200);
  assert.equal(crosshairSpread(normalizeCrosshair({ ...PLAIN, style: 2, cs: { dynamicSpreadLimit: 3 } }), { bloom: 14 }), 3);
  assert.equal(crosshairSpread(normalizeCrosshair({ ...PLAIN, style: 5 }), { bloom: 14 }), 0, 'a crosshair that only follows shots keeps doing so');
  assert.equal(crosshairSpread(PLAIN, { bloom: 14 }), 0);
});

test('styles decide what moves and what is drawn', () => {
  const shots = normalizeCrosshair({ ...PLAIN, style: 5 });
  assert.equal(crosshairSpread(shots, { speed: 6 }), 0);
  assert.equal(crosshairSpread(shots, { sinceShot: 0 }), 5);
  assert.equal(crosshairSpread(shots, { sinceShot: 0.3 }), 0);
  const limited = normalizeCrosshair({ ...PLAIN, style: 2, cs: { dynamicSpreadLimit: 3 } });
  assert.equal(crosshairSpread(limited, { speed: 6 }), 3);
  const dot = normalizeCrosshair({ ...PLAIN, style: 6 });
  assert.deepEqual(crosshairRects(dot, 1920, 1080), [[959, 539, 2, 2]]);
  assert.ok(crosshairVisible(dot));
  assert.ok(!crosshairVisible({ ...PLAIN, length: 0 }));
  assert.ok(crosshairVisible({ ...PLAIN, length: 0, dot: true }));
});

function recorder() {
  const calls = [];
  const context = new Proxy({}, {
    get: (_target, name) => (...args) => { calls.push([name, ...args]); },
    set: (_target, name, value) => { calls.push(['set', name, value]); return true; },
  });
  return { calls, context };
}

test('a render draws each bar once in its colour and the outline only around it', () => {
  const { calls, context } = recorder();
  drawCrosshair(context, { ...PLAIN, alpha: 128 }, 1920, 1080);
  const rects = calls.filter(call => call[0] === 'fillRect');
  assert.equal(rects.length, 4 * 4 + 4);
  assert.ok(calls.some(call => call[1] === 'fillStyle' && call[2] === 'rgba(0, 245, 212, 0.502)'));
  // The top bar's outline strips never cover the bar itself.
  const [x, y, w, h] = crosshairRects(PLAIN, 1920, 1080)[0];
  for (const [, ox, oy, ow, oh] of rects.slice(0, 4)) assert.ok(ox + ow <= x || ox >= x + w || oy + oh <= y || oy >= y + h);
  const ring = recorder();
  drawCrosshair(ring.context, normalizeCrosshair({ ...PLAIN, style: 3 }), 1920, 1080);
  assert.equal(ring.calls.filter(call => call[0] === 'arc').length, 3);
});

test('the live element gets the same sizes as a render of the same height', () => {
  const styles = new Map();
  const parts = ['ch-top', 'ch-bottom', 'ch-left', 'ch-right', 'ch-dot', 'ch-ring'].map(className => ({ className, hidden: false }));
  const target = { style: { setProperty: (name, value) => styles.set(name, value), removeProperty: name => styles.delete(name) },
    classList: { toggle() {} }, children: parts };
  styleCrosshair(target, PLAIN, { spread: 2 });
  assert.equal(styles.get('--ch-gap'), '5px');
  assert.equal(styles.get('--ch-thick'), '2px');
  assert.ok(!styles.has('--ch-half'), 'the app\'s own crosshair is drawn exactly as before');
  assert.deepEqual(parts.map(part => part.hidden), [false, false, false, false, true, true]);
  const config = crosshairFromCode(CSGO_CODE);
  styleCrosshair(target, config, { stageHeight: 720, pixelRatio: 1.5 });
  const { bar, length, before } = crosshairSizes(config, 1);
  assert.equal(styles.get('--ch-thick'), `${bar / 1.5}px`);
  assert.equal(styles.get('--ch-len'), `${length / 1.5}px`);
  assert.equal(styles.get('--ch-gap'), `${before / 1.5}px`);
  styleCrosshair(target, normalizeCrosshair({ ...PLAIN, tStyle: true }));
  assert.equal(parts[0].hidden, true);
  assert.equal(parts[1].hidden, false);
});

test('codes the game would write for odd input still pass its checksum', () => {
  const code = encodeCrosshairCode({ ...decodeCrosshairCode(CS2_CODE), red: 999, length: -4, thickness: NaN });
  const read = decodeCrosshairCode(code);
  assert.equal(read.red, 255);
  assert.equal(read.length, 0);
  assert.equal(read.thickness, 0);
});
