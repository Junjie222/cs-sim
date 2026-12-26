import assert from 'node:assert/strict';
import test from 'node:test';
import { drawClipHud, movementLayout } from '../src/clip-hud.mjs';
import { exportSummary } from '../src/export-page.mjs';
import { hasOverlays } from '../src/film-export.mjs';
import { createHudSampler, HOLD_BITS, SEES_ALL } from '../src/hud-log.mjs';
import { drawPlayerHud, hudRoom, hudScale, playerHud, playerHudKey } from '../src/player-hud.mjs';
import { createRecorder, sampleReplay } from '../src/replay.mjs';
import { WEAPONS } from '../src/match.mjs';
import { crosshairRects } from '../src/crosshair.mjs';
import { cleanHudLook, hudLook } from '../src/hud-style.mjs';
import { cleanSettings } from '../src/render-rows.mjs';

const prefs = { indShowTech: true, indShowSpeed: true, indShowTakeoff: true, indShowSparkline: false, indShowKeys: true, indShowJumpstats: true, valShowMinimap: true };
const still = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, yaw: 0, pitch: 0, grounded: true, crouched: false };
const gun = WEAPONS.findIndex(row => row.magazine === 30);
const base = { holds: 0, ammo: 30, reserve: 90, primary: gun, sidearm: 1, melee: 12, grenade: -1, armor: 100, money: 800, ct: 8, t: 6, ctAlive: 1, tAlive: 5, round: 3, winner: 0, kills: 0, bloom: 0, seen: 0 };
const options = more => ({ style: 'csgo', csMap: true, solo: false, prefs, skip: {}, radar: true, hasKeys: true, itemFor: slot => WEAPONS[slot], labelFor: slot => WEAPONS[slot].name, iconFor: () => null, color: '#96c8ff', alpha: 0.72, plain: true, ...more });

// 200 ticks: a jump at 40, a jumpbug held 30-90, shots at 100 and 101, an enemy seen 0-60, a payment at 120.
function record(old = false) {
  const hud = createHudSampler(), recorder = createRecorder({ mapId: 'local-mirage', tickRate: 128 });
  Object.assign(hud.next, base);
  for (let tick = 0; tick < 200; tick++) {
    if (tick === 40) hud.moments.takeoff = { speed: 260 };
    if (tick === 120) { hud.moments.paid = { delta: 300 }; hud.next.money = 1100; }
    hud.next.holds = tick >= 30 && tick < 90 ? HOLD_BITS.jumpbug : 0;
    hud.next.ammo = tick < 100 ? 30 : tick < 101 ? 29 : 28;
    hud.next.seen = tick <= 60 ? 1 : 0;
    recorder.capture({ ...still, vx: 5 }, tick === 40 ? ['jumpbug'] : [], { weapon: gun, health: tick < 150 ? 100 : 60, practiceBots: true, bots: [[tick / 10, 0, 0, 0, 0, 100, false], [3, 0, 0, 0, 0, 100, tick === 70]], ...(!old && { hud: hud.sample() }) });
  }
  return recorder.finish();
}
const take = record(), shown = (tick, more) => playerHud(take, sampleReplay(take, tick / 128), tick / 128, options(more));

test('the HUD says what it said at that tick, forwards, backwards and between ticks', () => {
  assert.deepEqual([shown(99).csgo.ammo.mag, shown(100.5).csgo.ammo.mag, shown(150).csgo.ammo.mag, shown(99).csgo.ammo.mag], [30, 29, 28, 30]);
  assert.deepEqual(shown(119).csgo.money.paid, null);
  assert.deepEqual([shown(121).csgo.money.now, shown(121).csgo.money.paid], [1100, 300]);
  assert.deepEqual([shown(140).csgo.health, shown(155).csgo.health, shown(155).csgo.hurt > 0, shown(140).csgo.hurt], [100, 60, true, 0]);
  assert.deepEqual(shown(20).indicators.tokens, []);
  assert.deepEqual(shown(35).indicators.tokens, [['jb', false]]);
  assert.deepEqual(shown(45).indicators.tokens, [['jb', true]]);
  assert.deepEqual([shown(39).indicators.takeoff, shown(41).indicators.takeoff, shown(199).indicators.takeoff], [null, 260, null]);
  assert.deepEqual(shown(50).csgo.score, { ct: 8, t: 6, ctAlive: 1, tAlive: 5 });
  assert.equal(playerHudKey(shown(50), sampleReplay(take, 50 / 128)), playerHudKey(shown(50), sampleReplay(take, 50 / 128)));
});

test('every style shows its own parts', () => {
  const pose = [shown(50, { style: 'indicators' }), shown(50, { style: 'clean' }), shown(50, { style: 'clean', csMap: false }), shown(50, { style: 'csgo', csMap: false }), shown(50, { solo: true })];
  assert.deepEqual(pose.map(model => model && [Boolean(model.indicators), Boolean(model.csgo), Boolean(model.radar)]), [[true, false, false], [true, false, false], null, [false, true, true], [true, true, false]]);
  assert.deepEqual([pose[4].csgo.money, pose[4].csgo.score], [null, null]);
});

test('what is drawn beside the HUD is not in it as well', () => {
  const { indicators } = shown(45, { skip: { speed: true, keys: true, jump: true } });
  assert.deepEqual([indicators.speed, indicators.takeoff, indicators.keys, indicators.jump], [null, null, null, null]);
});

test('the radar has the enemies the player knew of then', () => {
  const at = tick => shown(tick).radar;
  assert.deepEqual([...at(30).spotting.marks.keys()], [0]);
  assert.equal(at(30).showAll, false);
  const lost = at(100).spotting.marks.get(0);
  assert.deepEqual([lost.seenAt, lost.x], [60 / 128, 6]);
  assert.equal(at(80).spotting.shots.get(1), 70 / 128);
});

test('a take from before shows what it knows and makes nothing up', () => {
  const old = record(true), model = playerHud(old, sampleReplay(old, 0.8), 0.8, options());
  assert.equal(model.csgo.health, 100);
  assert.deepEqual([model.csgo.armor, model.csgo.ammo, model.csgo.money, model.csgo.score, model.csgo.result, model.csgo.kills], [null, null, null, null, null, 0]);
  assert.deepEqual(model.csgo.slots, [{ number: null, label: WEAPONS[gun].name, icon: null, selected: true }]);
  assert.deepEqual([model.indicators.tokens, model.indicators.takeoff], [[], null]);
  assert.ok(model.indicators.speed > 0);
  assert.equal(model.radar.bots.length, 0);
});

// A canvas that writes down what is drawn on it and what is left changed.
function paper() {
  const texts = [], state = { globalAlpha: 1 }, stack = [];
  const box = { addColorStop() {} };
  const context = new Proxy(state, {
    get: (target, name) => name === 'measureText' ? text => ({ width: String(text).length * 10, fontBoundingBoxAscent: 8, fontBoundingBoxDescent: 2 })
      : name === 'createLinearGradient' ? () => box : name === 'fillText' ? (text, x, y) => texts.push([text, x, y])
        : name === 'save' ? () => stack.push({ ...target }) : name === 'restore' ? () => { for (const key of Object.keys(target)) delete target[key]; Object.assign(target, stack.pop()); }
          : name === 'setTransform' ? () => assert.fail('a large still draws the HUD in bands and moves it itself') : name in target ? target[name] : () => {},
    set: (target, name, value) => { target[name] = value; return true; },
  });
  return { context, texts, stack, state };
}
globalThis.Path2D ??= class {};
const pictures = { get: () => null, tint: () => null };

test('the HUD is inside the frame at every shape and leaves the canvas as it was', () => {
  for (const [width, height] of [[1920, 1080], [1080, 1920], [1080, 1080], [3840, 2160], [640, 362]]) {
    const { context, texts, stack, state } = paper(), s = hudScale(width, height);
    drawPlayerHud(context, shown(125), width, height, { pictures, radar: { label: () => 'Mid', draw: () => null } });
    assert.deepEqual([stack.length, state.globalAlpha], [0, 1]);
    for (const text of ['100', '28', '/90', '$1100', '+$300', '8', '6', 'Mid', 'ALIVE']) assert.ok(texts.some(row => row[0] === text), text);
    for (const [text, x, y] of texts) assert.ok(x * s >= -1 && x * s <= width && y * s >= 0 && y * s <= height + 1, `${text} at ${x},${y} in ${width}x${height}`);
  }
  assert.equal(hudScale(3840, 2160), 2);
  assert.equal(hudScale(1080, 1920), 1);
});

test('the overlays beside the HUD keep off it', () => {
  const model = shown(50), room = hudRoom(model, 1920, 1080), parts = { speed: true, keys: true, holds: true };
  const at = movementLayout({ ...parts, room }, 1080, 1920, 1080);
  assert.ok(at.speedY - 1080 * 0.021 >= room.below - 1e-6);
  assert.ok(at.keysY > at.speedY && at.holdsY > at.keysY + 3.2 * at.unit);
  const corner = movementLayout({ ...parts, place: 'corner', room }, 1080, 1920, 1080);
  assert.ok(corner.holdsY + 19.8 <= 1080 - 60);
  assert.ok(corner.speedY < corner.keysY && corner.keysY < corner.holdsY);
  // A narrow frame has the bars where the middle is; a wide one does not.
  const [tall, wide] = [[1080, 1920], [1920, 1080]].map(([width, height]) => height - movementLayout({ holds: true, place: 'lower', room }, 1080, width, height).holdsY);
  assert.ok(Math.abs(tall - wide - 60) < 1e-6);
  // Without the HUD nothing moves.
  assert.deepEqual(movementLayout({ speed: true, keys: true }, 1080, 1920, 1080), movementLayout({ speed: true, keys: true, room: undefined }, 1080, 1920, 1080));
});

test('the overlays stay in the frame at every size, and where they were without the new row', () => {
  // With every indicator on, which is the least room there can be.
  for (const [width, height] of [[1920, 1080], [1080, 1920], [1080, 1080], [2560, 1080]]) for (const size of [0.75, 1, 1.5, 2]) for (const jump of [false, true]) for (const speed of [false, true]) {
    const room = hudRoom(shown(50, { prefs: { ...prefs, indShowSparkline: true } }), width, height), scale = Math.sqrt(width * height * 9 / 16), at = movementLayout({ speed, jump, keys: true, holds: true, size, room }, scale, width, height);
    assert.ok(at.holdsY + scale * at.size * 19.8 / 1080 <= height, `${width}x${height} at ${size}`);
    assert.ok(at.size >= Math.min(size, 0.7) - 1e-9, `${width}x${height} at ${size} is ${at.size}`);
  }
  assert.equal(movementLayout({ speed: true, jump: true, keys: true, size: 2 }, 1080, 1920, 1080).size, 2);
});

test('the overlays keep their size while the jump line comes and goes', () => {
  for (const [width, height] of [[1920, 1080], [2560, 1080]]) for (const size of [1, 1.5, 2]) for (const speed of [true, false]) {
    const [without, shows] = [false, true].map(jump => movementLayout({ speed, jump, mayJump: true, keys: true, holds: true, size }, Math.sqrt(width * height * 9 / 16), width, height));
    assert.equal(without.size, shows.size);
    assert.ok(without.holdsY + without.unit * 0.55 <= height);
  }
});

test('the overlays beside the HUD do not jump when the player dies', () => {
  const dead = playerHud(take, { ...sampleReplay(take, 50 / 128), health: 0 }, 50 / 128, options({ style: 'indicators' }));
  assert.equal(dead.indicators, null);
  assert.deepEqual(hudRoom(dead, 1920, 1080), hudRoom(shown(50, { style: 'indicators' }), 1920, 1080));
});

test('a take that does not know the keys has no key caps', () => {
  assert.equal(shown(50, { hasKeys: false }).indicators.keys, null);
  assert.equal(shown(50).indicators.keys, 0);
});

test('a film on the render list keeps the HUD it was added with', () => {
  const look = hudLook('indicators', { ...prefs, csgoHudColor: '#96c8ff', csgoHudAlpha: 0.5 }, false);
  assert.deepEqual(cleanSettings(JSON.parse(JSON.stringify({ playerHud: true, playerHudLook: look }))).playerHudLook, look);
  for (const bad of [null, 3, {}, { ...look, style: 'other' }, { ...look, color: 'red' }, { ...look, prefs: null }]) assert.equal(cleanHudLook(bad), undefined);
});

test('the crosshair in a picture opens as far as it is told', () => {
  const config = { length: 5, thickness: 1, gap: 2, screenHeight: 1080 }, [closed, open] = [0, 20].map(spread => crosshairRects(config, 1920, 1080, spread));
  assert.deepEqual(closed, crosshairRects(config, 1920, 1080));
  assert.deepEqual([closed[0][1] - open[0][1], open[1][1] - closed[1][1]], [20, 20]);
});

test('the hold buttons look as in the game, wherever they are drawn', () => {
  const drawn = state => { const { context, texts } = paper(); drawClipHud(context, state, 1920, 1080); return texts; };
  const names = held => [...new Set(drawn({ holds: { held, hit: 0 } }).map(row => row[0]))];
  assert.deepEqual(names(HOLD_BITS.jumpbug), ['jb']);
  assert.deepEqual(names(HOLD_BITS.edgebug | HOLD_BITS.jumpbug | HOLD_BITS.pixelSurf), ['eb', 'jb', 'px']);
  // Nothing at all while no button is held.
  assert.deepEqual(names(0), []);
  assert.deepEqual(drawn({ holds: null }), []);
  // The very same strokes as among the indicators, at the same height when they are alone.
  const only = { ...prefs, indShowTakeoff: false, indShowSparkline: true, indShowKeys: false, indShowJumpstats: false, indShowTech: false };
  const inHud = paper();
  globalThis.OffscreenCanvas ??= class { getContext() { return paper().context; } };
  drawPlayerHud(inHud.context, shown(35, { style: 'indicators', prefs: only, holds: true }), 1920, 1080, { pictures });
  assert.deepEqual(inHud.texts.filter(row => row[0] === 'jb').map(row => row.map(value => typeof value === 'number' ? Math.round(value) : value)),
    drawn({ holds: { held: HOLD_BITS.jumpbug, hit: 0 } }).map(row => row.map(value => typeof value === 'number' ? Math.round(value) : value)));
});

test('the hold buttons are in the HUD when they are asked for, also with the setting off', () => {
  const off = { ...prefs, indShowTech: false };
  assert.deepEqual(shown(35, { prefs: off }).indicators.tokens, []);
  assert.deepEqual(shown(35, { prefs: off, holds: true }).indicators.tokens, [['jb', false]]);
});

test('an export with only one of the two has overlays and says so', () => {
  const caption = { text: '' };
  assert.equal(hasOverlays({ playerHud: true, caption }), true);
  assert.equal(hasOverlays({ holds: true, caption }), true);
  assert.match(exportSummary({ format: 'mp4', width: 1920, height: 1080, fps: 60, seconds: 2, blend: { samples: 1 }, layers: [], playerHud: true, holds: true }, () => '0:02'), /120 frames · player HUD · hold buttons$/);
});
