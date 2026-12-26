import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { AIM_ASSIST_PRESETS, AWP_SLOT, createMatch, createPracticeRange, DEAGLE_SLOT, equipWeapon, findAimAssistTarget, movePracticeBot, placePracticeBot,
  refreshEnemyArmor, respawnPracticeTarget, setEnemyArmor, setInfiniteAmmo, stepMatch, stepPracticeRange, USP_SLOT, weaponFor } from '../src/match.mjs';
import { hitboxAimPoint, stanceHitboxes } from '../src/cs2-hitboxes.mjs';
import { CS2_HITBOXES } from '../src/cs2-hitbox-data.mjs';
import { CS2_WEAPON_DATA } from '../src/cs2-weapon-data.mjs';
import { rangeFalloff } from '../src/cs2-damage.mjs';
import { TICK_RATE } from '../src/movement.mjs';

const ground = { x: 0, y: -0.5, z: 0, w: 400, h: 1, d: 400 };
const EVERY = [...Array(91).keys()].filter(slot => slot >= 32);
const csMap = (solids = [], extra = {}) => ({ id: 'local-mirage', spawn: { x: 0, y: 0, z: 0, yaw: 0, pitch: 0 }, solids: [ground, ...solids],
  weapons: new Map(EVERY.map(slot => [slot, {}])), ...extra });
const still = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, eyeY: 1.62, vx: 0, vy: 0, vz: 0, grounded: true, crouched: false };
const exact = { accuracy: 'pinpoint' };
const aimAt = ([x, y, z], from = still) => ({ yaw: Math.atan2(from.x - x, from.z - z), pitch: Math.atan2(y - from.eyeY, Math.hypot(from.x - x, from.z - z)) });
const press = { fire: true, firePressed: true };

// A practice range with one bot `metres` ahead, facing the runner unless told otherwise.
function duel(slot, metres = 10, { map = csMap(), yaw = Math.PI } = {}) {
  const range = createPracticeRange(map);
  assert.ok(placePracticeBot(range, { x: 0, y: 0, z: -metres, yaw }));
  if (slot !== 0) assert.ok(equipWeapon(range, slot));
  range.tick = 1000;
  return range;
}
// The middle of a named capsule of the first bot, in the world.
function capsule(range, name) {
  const index = CS2_HITBOXES.findIndex(({ bone }) => bone === name) * 6;
  const ends = stanceHitboxes(0), bot = range.bots[0];
  const x = (ends[index] + ends[index + 3]) / 2, y = (ends[index + 1] + ends[index + 4]) / 2, z = (ends[index + 2] + ends[index + 5]) / 2;
  const cos = Math.cos(bot.yaw), sin = Math.sin(bot.yaw);
  return [bot.x + x * cos + z * sin, bot.y + y, bot.z - x * sin + z * cos];
}
const fireAt = (range, name, options = exact) => stepPracticeRange(range, { ...still, ...aimAt(capsule(range, name)) }, press, false, options);

test('CS2 zones multiply the damage: head, chest, stomach and legs of the capsule on the line', () => {
  setEnemyArmor('off');
  const data = CS2_WEAPON_DATA['AK-47'];
  const taken = name => {
    const range = duel(0, 10);
    refreshEnemyArmor(range.bots);
    fireAt(range, name);
    const [hit] = range.shotTrace.hits;
    return [hit.hitbox, hit.hitZone, hit.damage];
  };
  const falloff = metres => rangeFalloff(data.rangeModifier, metres);
  assert.deepEqual(taken('head_0').slice(0, 2), ['head', 'head']);
  assert.ok(Math.abs(taken('head_0')[2] - 36 * 4 * falloff(9.8)) <= 1.5);
  // The arms holding the gun cover the upper chest, so this aims at the ribs.
  const [zone, body, chest] = taken('spine_1');
  assert.deepEqual([zone, body], ['chest', 'body']);
  assert.deepEqual(taken('arm_lower_L').slice(0, 2), ['arm', 'body']);
  assert.equal(chest, 35, '36 less a little falloff, in whole points');
  assert.deepEqual(taken('pelvis').slice(0, 2), ['stomach', 'body']);
  assert.equal(taken('pelvis')[2], Math.floor(36 * 1.25 * falloff(9.8)));
  assert.deepEqual(taken('leg_lower_L').slice(0, 2), ['leg', 'leg']);
  assert.equal(taken('leg_lower_L')[2], Math.floor(36 * 0.75 * falloff(9.8)));
});

test('damage falls off with distance and stops at the range of the weapon', () => {
  setEnemyArmor('off');
  const at = (slot, metres) => {
    const range = duel(slot, metres);
    refreshEnemyArmor(range.bots);
    fireAt(range, 'spine_2');
    return range.shotTrace.hit ? range.shotTrace.damage : 0;
  };
  assert.equal(at(1, 2), 29, 'a Glock up close');
  assert.ok(at(1, 40) < at(1, 20) && at(1, 20) < at(1, 2));
  assert.ok(Math.abs(at(1, 40) - 30 * 0.85 ** (40 / 0.0254 / 500)) <= 1.5);
  assert.equal(at(1, 110), 0, 'past 4096 units');
  assert.ok(at(0, 110) >= 30, 'a rifle still reaches');
});

test('a posed rig decides the hitboxes, and Valorant maps keep their boxes', () => {
  const range = duel(0, 10);
  const lying = Float64Array.from(stanceHitboxes(0), (value, i) => i % 3 === 1 ? 0.2 : value);
  const body = capsule(range, 'spine_2');
  stepPracticeRange(range, { ...still, ...aimAt(body) }, press, false, { ...exact, hitboxPose: index => index === 0 ? lying : null });
  assert.equal(range.shotTrace.hit, false, 'the drawn agent is on the floor');
  const haven = createPracticeRange({ id: 'local-haven', spawn: still, solids: [ground] });
  placePracticeBot(haven, { x: 0, y: 0, z: -10, yaw: Math.PI });
  // The Valorant head box reaches 2.02 m, above any CS2 agent.
  stepPracticeRange(haven, { ...still, ...aimAt([0, 1.95, -10]) }, press, false);
  assert.equal(haven.shotTrace.headshot, true);
  const cs = duel(0, 10);
  stepPracticeRange(cs, { ...still, ...aimAt([0, 1.95, -10]) }, press, false, exact);
  assert.equal(cs.shotTrace.hit, false);
});

test('aim assist aims at the middle of the same capsules', () => {
  const range = duel(0, 12);
  const target = findAimAssistTarget(range, { ...still }, { ...AIM_ASSIST_PRESETS.lock, target: 'head' });
  assert.deepEqual(target.point, hitboxAimPoint(range.bots[0], stanceHitboxes(0), 'head'));
  // An assisted bullet goes to the bone, whatever the gun's inaccuracy.
  stepPracticeRange(range, { ...still, vx: 5, yaw: 0.03 }, press, false, { aimAssist: { ...AIM_ASSIST_PRESETS.lock, target: 'head' } });
  assert.equal(range.shotTrace.headshot, true);
});

test('bullet magnetism keeps its exact bullets while moving, jumping and unscoped, also with nobody to hit', () => {
  const magnet = { aimAssist: { ...AIM_ASSIST_PRESETS.lock, magnet: true } }, noMagnet = { aimAssist: { ...AIM_ASSIST_PRESETS.lock, magnet: false } };
  const jumping = { grounded: false, y: 1, eyeY: 2.62, vx: 5, vy: 3 };
  assert.ok(worst(scatter(0, jumping, magnet, 5)) < 1e-9);
  assert.ok(worst(scatter(AWP_SLOT, {}, magnet, 5)) < 1e-9);
  assert.ok(worst(scatter(0, jumping, noMagnet, 5)) > 0.01, 'aim assist without magnetism leaves the gun its inaccuracy');
});

// Where the bullets of `shots` separate first shots go, as distances off the aim at 1 m.
function scatter(slot, pose, options = {}, shots = 60) {
  const wall = { x: 0, y: 5, z: -20, w: 300, h: 300, d: 1 };
  const range = createPracticeRange(csMap([wall]));
  if (slot !== 0) equipWeapon(range, slot);
  const offs = [];
  setInfiniteAmmo(true);
  for (let i = 0; i < shots; i += 1) {
    for (let wait = 0; wait < TICK_RATE * 2; wait += 1) stepPracticeRange(range, { ...still, ...pose }, {}, false, options);
    stepPracticeRange(range, { ...still, ...pose }, press, false, options);
    const { from, to } = range.shotTrace;
    offs.push([(to[0] - from[0]) / 19.5, (to[1] - from[1]) / 19.5]);
  }
  setInfiniteAmmo(false);
  return offs;
}
const worst = offs => Math.max(...offs.map(([x, y]) => Math.hypot(x, y)));

test('standing, crouching, running and jumping bullets stay inside the inaccuracy of the table', () => {
  const data = CS2_WEAPON_DATA['AK-47'];
  const standing = worst(scatter(0, {}));
  assert.ok(standing <= data.stand[0] + data.spread[0] + 1e-9 && standing > data.stand[0] * 0.5, `standing ${standing}`);
  const crouching = worst(scatter(0, { crouched: true, eyeY: 1.17 }));
  assert.ok(crouching <= data.crouch[0] + data.spread[0] + 1e-9);
  const running = worst(scatter(0, { vx: 215 * 0.0254 }));
  assert.ok(running > standing * 5 && running <= data.stand[0] + data.move[0] + data.spread[0] + 1e-9, `running ${running}`);
  const jumping = worst(scatter(0, { grounded: false, y: 1, eyeY: 2.62, vy: 3 }));
  assert.ok(jumping > running * 0.5, `jumping ${jumping}`);
  // A scoped AWP is a laser next to an unscoped one.
  assert.ok(worst(scatter(AWP_SLOT, { scopeLevel: 1 }, {}, 20)) * 10 < worst(scatter(AWP_SLOT, {}, {}, 20)));
});

test('bullets do not repeat a pattern, and the same seed gives the same bullets', () => {
  const run = scatter(0, { vx: 5 }, { shotSeed: 7 }, 20);
  assert.equal(new Set(run.map(([x, y]) => `${x.toFixed(6)},${y.toFixed(6)}`)).size, run.length);
  assert.deepEqual(scatter(0, { vx: 5 }, { shotSeed: 7 }, 20), run);
  assert.notDeepEqual(scatter(0, { vx: 5 }, { shotSeed: 8 }, 20), run);
});

test('the pinpoint option keeps the first standing bullet on the crosshair, and only that one', () => {
  assert.ok(worst(scatter(0, {}, exact, 5)) < 1e-9);
  assert.ok(worst(scatter(0, { vx: 5 }, exact, 5)) > 0);
  assert.ok(worst(scatter(AWP_SLOT, {}, exact, 5)) > 0.01, 'an unscoped sniper stays wild');
});

// The ticks on which a held trigger fires during `ticks`.
function shotTicks(slot, ticks, input = press, setup = () => {}, map = csMap()) {
  const range = createPracticeRange(map);
  if (slot !== 0) assert.ok(equipWeapon(range, slot));
  setInfiniteAmmo(true);
  range.tick = 1000;
  setup(range);
  const fired = [];
  for (let tick = 0; tick < ticks; tick += 1) {
    stepPracticeRange(range, still, typeof input === 'function' ? input(tick) : { ...input, firePressed: tick === 0 }, false);
    if (range.shot) fired.push(tick);
  }
  setInfiniteAmmo(false);
  return fired;
}

test('CS2 guns fire at their real rate and Valorant ones as before', () => {
  assert.equal(shotTicks(0, 1281).length, 101, 'AK-47: ten a second');
  const m4 = shotTicks(51, 1281);
  assert.equal(m4.length, Math.floor(1280 / (0.09 * TICK_RATE)) + 1);
  assert.deepEqual(shotTicks(51, 40).slice(0, 4), [0, 12, 24, 35], '11.52 ticks apart');
  const vandal = shotTicks(0, 321, press, () => {}, { id: 'local-haven', spawn: still, solids: [ground] });
  assert.equal(vandal[1] - vandal[0], 16);
  assert.equal(vandal.length, 21);
  // Tapping a pistol late never earns back the wait.
  const taps = shotTicks(1, 60, tick => ({ fire: tick === 0 || tick === 40, firePressed: tick === 0 || tick === 40 }));
  assert.deepEqual(taps, [0, 40]);
});

test('right click switches the Glock and FAMAS to three-round bursts', () => {
  const toggle = range => { stepPracticeRange(range, still, { secondaryAttack: true }, false); stepPracticeRange(range, still, {}, false); };
  const glock = shotTicks(1, 60, press, toggle);
  assert.equal(glock.length, 3, 'one press, three bullets');
  assert.ok(glock[1] - glock[0] <= 7 && glock[2] - glock[1] <= 7);
  const famas = shotTicks(54, 170, press, toggle);
  assert.equal(famas.length, 9, 'a held FAMAS keeps bursting');
  assert.ok(famas[3] - famas[0] >= 70);
  // Holding the button switches once, and a weapon change drops the rest of a burst.
  const range = createPracticeRange(csMap());
  equipWeapon(range, 1);
  range.tick = 1000;
  for (let i = 0; i < 20; i += 1) stepPracticeRange(range, still, { secondaryAttack: true }, false);
  assert.equal(range.inventory[1].altFire, true);
  stepPracticeRange(range, still, press, false);
  assert.equal(range.inventory[1].burstLeft, 2);
  equipWeapon(range, 0);
  equipWeapon(range, 1);
  for (let i = 0; i < 60; i += 1) { stepPracticeRange(range, still, {}, false); assert.equal(range.shot, false); }
});

test('taking the silencer off changes the column the gun reads and is remembered per gun', () => {
  const range = duel(USP_SLOT);
  stepPracticeRange(range, still, {}, false);
  assert.deepEqual([range.mode, range.unsilenced], [1, false]);
  stepPracticeRange(range, still, { secondaryAttack: true }, false);
  assert.deepEqual([range.mode, range.unsilenced, range.altToggled], [0, true, 'silencer']);
  stepPracticeRange(range, still, {}, false);
  assert.equal(range.altToggled, null);
  equipWeapon(range, 0);
  assert.equal(range.unsilenced, false);
  equipWeapon(range, USP_SLOT);
  assert.equal(range.unsilenced, true);
});

test('the R8 fans its hammer on right click: faster and wilder, and not on an empty cylinder', () => {
  const fan = shotTicks(50, 130, { secondaryAttack: true });
  assert.equal(fan[1] - fan[0], Math.ceil(0.4 * TICK_RATE));
  const range = createPracticeRange(csMap());
  equipWeapon(range, 50);
  range.tick = 1000;
  range.inventory[50].ammo = 0;
  stepPracticeRange(range, still, { secondaryAttack: true }, false);
  assert.equal(range.shot, false);
});

test('every shotgun pellet lands in its own place, and differently each time', () => {
  setEnemyArmor('off');
  const range = duel(67, 4);
  refreshEnemyArmor(range.bots);
  fireAt(range, 'spine_1', {});
  const first = range.shotTrace.hits.length;
  assert.ok(first >= 4 && first <= 9, `${first} pellets hit`);
  assert.ok(range.shotTrace.damage > 0 && range.bots[0].health < 100);
});

test('knives slash for 40, then 25, stab for 65 and kill from behind', () => {
  setEnemyArmor('off');
  const swing = (range, input, options = {}) => {
    refreshEnemyArmor(range.bots);
    const before = range.bots[0].health;
    stepPracticeRange(range, still, input, false, options);
    return before - range.bots[0].health;
  };
  const wait = (range, seconds) => { for (let i = 0; i < seconds * TICK_RATE; i += 1) stepPracticeRange(range, still, {}, false); };
  const range = duel(34, 0.9);
  assert.equal(swing(range, press), 40);
  assert.equal(range.inventory[34].ready - range.tick, Math.ceil(0.5 * TICK_RATE), 'a hit holds the knife back 0.5 s');
  wait(range, 0.52);
  assert.equal(swing(range, press), 25, 'a repeated slash is weaker');
  wait(range, 1.5);
  respawnPracticeTarget(range, 0, { force: true });
  assert.equal(swing(range, { secondaryAttack: true }), 65);
  const behind = duel(34, 0.9, { yaw: 0 });
  assert.equal(swing(behind, press), 90);
  const stabbed = duel(34, 0.9, { yaw: 0 });
  assert.equal(swing(stabbed, { secondaryAttack: true }), 100, '180 kills');
  assert.equal(stabbed.lastKill.headshot, false);
  // A slash reaches 48 units and a stab 32, measured between the two players' hulls: 80 and 64 units from middle to middle.
  const units = count => count * 0.0254;
  assert.equal(swing(duel(34, units(79)), press), 40);
  assert.equal(swing(duel(34, units(81)), press), 0);
  assert.equal(swing(duel(34, units(63)), { secondaryAttack: true }), 65);
  assert.equal(swing(duel(34, units(66)), { secondaryAttack: true }), 0);
  // Kevlar takes 15% off.
  setEnemyArmor('kevlar');
  const armoured = duel(34, 0.9);
  assert.equal(swing(armoured, press), 34);
  setEnemyArmor('off');
});

test('a hit slows an enemy bot, which gets its speed back', () => {
  setEnemyArmor('off');
  const range = duel(0, 10);
  refreshEnemyArmor(range.bots);
  fireAt(range, 'leg_lower_L');
  const slowed = range.bots[0].tag.velocity;
  assert.ok(slowed < 0.7, `slowed to ${slowed}`);
  for (let i = 0; i < TICK_RATE; i += 1) stepPracticeRange(range, still, {}, false);
  assert.ok(range.bots[0].tag.velocity > slowed + 0.3);
  for (let i = 0; i < TICK_RATE * 2; i += 1) stepPracticeRange(range, still, {}, false);
  assert.equal(range.bots[0].tag, null);
});

test('being shot leaves a mark the movement can use, and only on Counter-Strike maps', () => {
  const shotBy = map => {
    const range = createPracticeRange(map);
    placePracticeBot(range, { x: 0, y: 0, z: -8, yaw: Math.PI });
    let tagged = null;
    for (let i = 0; i < TICK_RATE * 4 && !tagged; i += 1) {
      stepPracticeRange(range, still, {}, true, { playerInvulnerable: true });
      tagged = range.playerTag;
    }
    assert.equal(range.health, 100);
    return tagged;
  };
  assert.ok(shotBy(csMap()).velocity < 0.8);
  assert.equal(shotBy({ id: 'local-haven', spawn: still, solids: [ground] }), null);
});

test('bots lose damage over distance and slow whom they hit too, and only on Counter-Strike maps', () => {
  const taken = (map, metres) => {
    const range = createPracticeRange(map);
    placePracticeBot(range, { x: 0, y: 0, z: -metres, yaw: Math.PI });
    for (let i = 0; i < TICK_RATE * 6; i += 1) {
      stepPracticeRange(range, still, {}, true, { playerInvulnerable: true });
      const hit = range.botTracers.flatMap(({ hits }) => hits)[0];
      if (hit) return hit.damage;
    }
    return null;
  };
  assert.equal(taken(csMap(), 5), 22);
  assert.equal(taken(csMap(), 40), Math.round(22 * rangeFalloff(CS2_WEAPON_DATA['AK-47'].rangeModifier, 39.8)));
  assert.equal(taken({ id: 'local-haven', spawn: still, solids: [ground] }, 40), 22);
  // Two bots of opposite sides in a match, with the runner out of the way.
  const fight = id => {
    const spots = side => [-9, -6, 0, 6, 9].map(x => ({ x, y: 0, z: side, yaw: side < 0 ? Math.PI : 0 }));
    const match = createMatch(csMap([], { id, spawn: { x: 0, y: 0, z: 9, yaw: 0 }, matchSpawns: [spots(12).slice(1), spots(-9)] }), { seed: 3 });
    const [mate, enemy] = [match.bots.find(bot => bot.team === 0), match.bots.find(bot => bot.team === 1)];
    match.bots = [mate, enemy];
    const far = { ...still, x: 150, z: 150 };
    for (let i = 0; i < TICK_RATE * 12; i += 1) {
      Object.assign(mate, { x: 0, y: 0, z: 0, health: 100 });
      Object.assign(enemy, { x: 0, y: 0, z: -8, health: 100 });
      stepMatch(match, far, {}, { playerInvulnerable: true });
      if (mate.tag || enemy.tag) return true;
    }
    return false;
  };
  assert.equal(fight('local-mirage'), true);
  assert.equal(fight('local-haven'), false);
});

test('walls: bullets pass them all by default, and by material and thickness in the CS2 mode', () => {
  setEnemyArmor('off');
  const surfaceBox = (wall, surface) => {
    const bounds = new Float32Array([wall.x - wall.w / 2, wall.y - wall.h / 2, wall.z - wall.d / 2, wall.x + wall.w / 2, wall.y + wall.h / 2, wall.z + wall.d / 2]);
    const cells = new Map();
    for (let x = -2; x <= 1; x += 1) for (let z = -3; z <= 1; z += 1) cells.set(x * 100003 + z, [0]);
    return { names: [surface], bounds, surfaces: new Uint8Array([0]), cells };
  };
  const through = (depth, surface, penetration, slot = 0) => {
    const wall = { x: 0, y: 1.5, z: -5, w: 4, h: 3, d: depth };
    const range = duel(slot, 10, { map: csMap([wall], { wallSurfaces: surfaceBox(wall, surface) }) });
    refreshEnemyArmor(range.bots);
    fireAt(range, 'spine_2', { ...exact, penetration });
    return range.shotTrace;
  };
  const free = through(1.2, 'concrete');
  assert.ok(free.hit && free.wallbang && free.damage < 35, 'the default goes through 1.2 m of concrete');
  const thick = through(1.2, 'concrete', 'materials');
  assert.equal(thick.hit, false);
  assert.equal(thick.impacts.length, 1, 'no exit hole where the bullet stays in the wall');
  assert.ok(Math.abs(thick.to[2] - -4.4) < 1e-6);
  const plank = through(0.05, 'wood', 'materials'), slab = through(0.2, 'concrete', 'materials');
  assert.ok(plank.hit && plank.wallbang);
  assert.ok(plank.damage > slab.damage, `${plank.damage} through wood, ${slab.damage} through concrete`);
  assert.ok(through(0.1, 'concrete', 'materials', 1).damage < through(0.1, 'concrete', 'materials').damage / 2, 'a Glock hardly gets through');
});

test('a scopeless rifle kill is not a no-scope, a scopeless AWP one is', () => {
  setEnemyArmor('off');
  const kill = slot => {
    const range = duel(slot, 3);
    refreshEnemyArmor(range.bots);
    for (let i = 0; i < 12 && !range.lastKill; i += 1) {
      fireAt(range, 'head_0', { ...exact, aimAssist: { ...AIM_ASSIST_PRESETS.lock, target: 'head' } });
      if (!range.lastKill) for (let wait = 0; wait < TICK_RATE * 2; wait += 1) stepPracticeRange(range, still, {}, false);
    }
    return range.lastKill;
  };
  assert.equal(kill(56).noscope, false, 'AUG');
  assert.equal(kill(AWP_SLOT).noscope, true);
  assert.equal(kill(DEAGLE_SLOT).noscope, false);
});

test('a match uses the same guns: one AK headshot kills and the round goes on', () => {
  setEnemyArmor('off');
  const spots = side => [-9, -6, 0, 6, 9].map(x => ({ x, y: 0, z: side, yaw: side < 0 ? Math.PI : 0 }));
  const match = createMatch(csMap([], { spawn: { x: 0, y: 0, z: 9, yaw: 0 }, matchSpawns: [spots(12).slice(1), spots(-9)] }));
  assert.equal(weaponFor(match, match.weapon).cs2, 'AK-47');
  const target = match.bots.find(bot => bot.team === 1 && bot.x === 0);
  const player = { ...still, z: 9 };
  const head = hitboxAimPoint({ ...target }, stanceHitboxes(0), 'head');
  stepMatch(match, { ...player, ...aimAt(head, player) }, press, exact);
  assert.equal(match.shot.headshot, true);
  assert.equal(target.alive, false);
  assert.equal(target.deathZone, 'head');
  assert.equal(match.phase, 'playing');
});

test('practice bots only shoot when they are told to, recording or not', () => {
  const shots = told => {
    const range = duel(0, 8);
    let count = 0;
    for (let i = 0; i < TICK_RATE * 4; i += 1) {
      stepPracticeRange(range, still, {}, told, { playerInvulnerable: true });
      count += range.botTracers.length;
    }
    return count;
  };
  assert.equal(shots(false), 0);
  assert.ok(shots(true) > 0);
  const app = readFileSync(new URL('../src/app.mjs', import.meta.url), 'utf8');
  assert.match(app, /stepPracticeRange\(practiceLoadout, shotPose, input, prefs\.liveBotFire, stepOptions\)/);
});

test('a target can be moved without leaving its place in the list', () => {
  const range = duel(0, 8);
  assert.ok(placePracticeBot(range, { x: 5, y: 0, z: -8, yaw: 0 }));
  const [first, second] = range.bots;
  assert.equal(movePracticeBot(range, 0, { x: 5.2, y: 0, z: -8, yaw: 1 }), false, 'the other target stands there');
  assert.equal(range.bots[0], first);
  first.alive = false;
  first.health = 0;
  assert.ok(movePracticeBot(range, 0, { x: -4, y: 0, z: -6, yaw: 1 }));
  const moved = range.bots[0];
  assert.deepEqual([moved.x, moved.y, moved.z, moved.scanBaseYaw, moved.id, moved.alive, moved.health], [-4, 0, -6, 1, 0, true, 100]);
  assert.equal(range.bots[1], second);
  assert.ok(movePracticeBot(range, 0, { x: -4.1, y: 0, z: -6, yaw: 1 }), 'a step aside is not blocked by itself');
  assert.equal(movePracticeBot(range, 7, { x: 0, y: 0, z: 0, yaw: 0 }), false);
});
