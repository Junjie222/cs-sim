import { scoreboardAllies } from '../src/tactical-hud.mjs';
import { hitboxAimPoint, stanceHitboxes } from '../src/cs2-hitboxes.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  alliedBotCount, AIM_ASSIST_PRESETS, aimAssistSlowdown, applyAimAssist, AWP_SLOT, BOT_FALL_SECONDS, createMatch, createPracticeLoadout, createPracticeRange, DEAGLE_SLOT, ENEMY_ARMOR_MODES, equipWeapon, findAimAssistTarget, FIREFLY_SLOT, infiniteAmmoEnabled, MAP_SITES, matchSnapshot, OPERATOR_SLOT,
  P250_SLOT, USP_SLOT, cycleGrenade, placePracticeBot, refreshEnemyArmor, resetRound, respawnAllPracticeTargets, respawnPracticeTarget, respawnPracticeTargets, selectCourseTeam, setEnemyArmor, setInfiniteAmmo, setMatchSite, shotAim, stepMatch, stepPracticeLoadout, stepPracticeRange, traceBulletSurface, tracePracticeShot, botAimPenalty as botAimPenaltyFor, visibleAgentCodes, weaponFor, weaponReadySeconds, weaponSupportsAimAssist, worldCast, WEAPONS,
} from '../src/match.mjs';
import { TICK_RATE } from '../src/movement.mjs';

const player = { x: 0, y: 0, z: 9, yaw: 0, pitch: 0, crouched: false };
const ground = { x: 0, y: -0.5, z: 0, w: 28, h: 1, d: 30 };

test('the benchmark borrows only navigation from a paused round on the same map', () => {
  const map = arena();
  const live = createMatch(map, { includeAllies: false });
  const session = createMatch(map, { includeAllies: false, navigationSource: live });
  assert.equal(session.nav, live.nav);
  assert.notEqual(session.bots[0], live.bots[0]);
  assert.notEqual(session.inventory[0], live.inventory[0]);
  stepMatch(session, player);
  assert.equal(live.tick, 0);
  assert.equal(session.tick, 1);
  assert.notEqual(createMatch(arena(), { navigationSource: live }).nav, live.nav);
});

test('additional pistols equip only if the map has loaded their assets', () => {
  const map = { id: 'local-mirage', spawn: player, solids: [ground], weapons: new Map() };
  const range = createPracticeRange(map);
  for (const slot of [46, 47, 48, 49, 50]) {
    assert.equal(equipWeapon(range, slot), false);
    map.weapons.set(slot, {});
    assert.equal(equipWeapon(range, slot), true);
    assert.equal(range.sidearmWeapon, slot);
    assert.equal(range.ammo, WEAPONS[slot].magazine);
  }
});

test('only firearms can use aim assist', () => {
  for (const slot of [0, 1, P250_SLOT, OPERATOR_SLOT]) assert.equal(weaponSupportsAimAssist(slot), true);
  const grenade = WEAPONS.findIndex(weapon => weapon.category === 'Grenade');
  assert.ok(grenade >= 0);
  for (const slot of [FIREFLY_SLOT, grenade, -1]) assert.equal(weaponSupportsAimAssist(slot), false);
});

test('practice target respawn restores defeated bots at their placed position', () => {
  const range = createPracticeRange({ spawn: player, solids: [ground] });
  const point = { x: 3, y: 0, z: 4, yaw: 0.5 };
  assert.equal(placePracticeBot(range, point), true);
  const bot = range.bots[0];
  Object.assign(bot, { health: 0, alive: false, deathAge: 0, deathZone: 'head', yaw: 2 });
  range.playerKills = 3;
  stepPracticeRange(range, player, {}, false);
  assert.equal(bot.alive, false);
  assert.equal(respawnPracticeTargets(range), 1);
  assert.equal(respawnPracticeTargets(range), 0);
  const respawned = range.bots[0];
  assert.deepEqual([respawned.x, respawned.y, respawned.z, respawned.yaw], [3, 0, 4, 0.5]);
  assert.equal(respawned.id, bot.id);
  assert.equal(respawned.health, 100);
  assert.equal(respawned.deathZone, undefined);
  assert.equal(range.playerKills, 3);
  Object.assign(respawned, { health: 0, alive: false, deathAge: 0 });
  stepPracticeRange(range, player, {}, false, { respawnTargets: true });
  assert.equal(range.bots[0].alive, false);
  for (let i = 0; i < Math.ceil(BOT_FALL_SECONDS * TICK_RATE); i++) {
    stepPracticeRange(range, player, {}, false, { respawnTargets: true });
  }
  assert.equal(range.bots[0].alive, true);
});

test('team selection swaps the player and opposing bot spawn groups', () => {
  const t = Array.from({length: 5}, (_, i) => ({ x: i }));
  const ct = Array.from({length: 5}, (_, i) => ({ x: i + 10 }));
  const map = { spawn: player, checkpoints: [], teamSpawns: { t, ct } };
  const selected = selectCourseTeam(map, 'ct');
  assert.equal(selected.spawn, ct[0]);
  assert.deepEqual(selected.matchSpawns, [ct.slice(1), t]);
  assert.equal(selected.checkpoints[0].name, 'CT Spawn');
  assert.equal(map.spawn, player);
  assert.equal(selectCourseTeam(map, 't').matchSpawns[1], ct);
});

test('Vertigo keeps both spawn decks and site checkpoints when changing sides', () => {
  const t = [{ x: -28, y: 291.8, z: -36 }];
  const ct = [{ x: 24, y: 299.1, z: -22 }];
  const map = { id: 'local-vertigo', teamSpawns: { t, ct }, checkpoints: [
    { id: 'spawn', ...t[0] }, { id: 'ct-start', ...ct[0] }, { id: 'site-a' }, { id: 'site-b' },
  ] };
  const selected = selectCourseTeam(map, 'ct');
  assert.deepEqual(selected.checkpoints.map(p => p.id), ['spawn', 't-start', 'site-a', 'site-b']);
  assert.equal(selected.checkpoints[1].y, t[0].y);
  const swapped = selectCourseTeam(selected, 't');
  assert.deepEqual(swapped.checkpoints.map(p => p.id), ['spawn', 'ct-start', 'site-a', 'site-b']);
  assert.equal(swapped.checkpoints[1].y, ct[0].y);
});

test('Counter-Terrorist practice starts with the USP-S and Terrorists keep the Glock-18', () => {
  const weapons = new Map([[USP_SLOT, {}]]);
  assert.equal(createPracticeLoadout({ id: 'local-mirage', team: 'ct', weapons }).sidearmWeapon, USP_SLOT);
  assert.equal(createPracticeLoadout({ id: 'local-mirage', team: 't', weapons }).sidearmWeapon, 1);
});

test('Mirage uses authentic CS2 AK-47 (30/90) and Glock-18 (20/60) weapon specs without affecting Valorant maps', () => {
  const mirage = { id: 'local-mirage', spawn: player, solids: [ground] };
  const range = createPracticeRange(mirage);
  assert.equal(weaponFor(range, 0).name, 'AK-47');
  assert.equal(range.ammo, 30);
  assert.equal(range.reserve, 90);
  equipWeapon(range, 1);
  assert.equal(weaponFor(range, 1).name, 'Glock-18');
  assert.equal(range.ammo, 20);
  assert.equal(range.reserve, 60, 'three spare magazines, as in the game table of December 2026');
  assert.equal(weaponFor(range, 1).damage, 30);
  assert.equal(weaponFor(range, 1).headDamage, 120);
  assert.equal(weaponFor(range, 1).legDamage, 22);
  assert.equal(weaponFor(range, 1).armorRatio, 0.94);
  assert.equal(equipWeapon(range, P250_SLOT), false);
  mirage.weapons = new Map([[P250_SLOT, {}]]);
  assert.equal(equipWeapon(range, P250_SLOT), true);
  assert.equal(weaponFor(range, range.weapon).name, 'P250');
  assert.equal(range.sidearmWeapon, P250_SLOT);
  assert.equal(range.ammo, 13);
  assert.equal(range.reserve, 39);
  assert.equal(weaponFor(range, P250_SLOT).damage, 38);
  assert.equal(weaponFor(range, P250_SLOT).headDamage, 152);
  assert.equal(weaponFor(range, P250_SLOT).legDamage, 28);
  assert.equal(weaponFor(range, P250_SLOT).armorRatio, 1.28);
  assert.equal(equipWeapon(range, USP_SLOT), false);
  mirage.weapons.set(USP_SLOT, {});
  assert.equal(equipWeapon(range, USP_SLOT), true);
  const usp = weaponFor(range, range.weapon);
  assert.equal(usp.name, 'USP-S');
  assert.equal(range.weapon, USP_SLOT);
  assert.equal(range.sidearmWeapon, USP_SLOT);
  assert.equal(range.ammo, 12);
  assert.equal(range.reserve, 24);
  assert.equal(usp.damage, 35);
  assert.equal(usp.headDamage, 140);
  assert.equal(usp.legDamage, 26);
  assert.equal(usp.armorRatio, 1.01);
  assert.equal(equipWeapon(range, AWP_SLOT), false);
  mirage.weapons.set(AWP_SLOT, {});
  assert.equal(equipWeapon(range, AWP_SLOT), true);
  const awp = weaponFor(range, range.weapon);
  assert.equal(awp.name, 'AWP');
  assert.equal(range.weapon, AWP_SLOT);
  assert.equal(range.primaryWeapon, AWP_SLOT);
  assert.equal(range.ammo, 5);
  assert.equal(range.reserve, 10);
  assert.equal(awp.headDamage, 460);
  assert.equal(awp.legDamage, 115);
  assert.equal(awp.armorRatio, 1.95);
  assert.equal(awp.oneShot, true);
  assert.deepEqual(awp.zoom, [2.05, 8.52]);
  assert.deepEqual(awp.zoomFov, [40, 10]);
  assert.equal(awp.unzoomOnShot, true);
  assert.equal(awp.equip, 0.9);
  assert.ok(Math.abs(awp.ready - 1.266667) < 1e-6, 'the AWP takes its real 1.27 s to come up');
  assert.equal(equipWeapon(range, DEAGLE_SLOT), false);
  mirage.weapons.set(DEAGLE_SLOT, {});
  assert.equal(equipWeapon(range, DEAGLE_SLOT), true);
  const deagle = weaponFor(range, range.weapon);
  assert.equal(deagle.name, 'Desert Eagle');
  assert.equal(range.weapon, DEAGLE_SLOT);
  assert.equal(range.sidearmWeapon, DEAGLE_SLOT);
  assert.equal(range.ammo, 7);
  assert.equal(range.reserve, 21);
  assert.equal(deagle.headDamage, 207);
  assert.equal(deagle.legDamage, 39);
  assert.equal(deagle.armorRatio, 1.864);
  equipWeapon(range, 0);
  assert.equal(range.sidearmWeapon, DEAGLE_SLOT);

  const haven = { id: 'local-haven', spawn: player, solids: [ground] };
  const valRange = createPracticeRange(haven);
  assert.equal(weaponFor(valRange, 0).name, 'Vandal');
  assert.equal(valRange.ammo, 25);
  equipWeapon(valRange, 1);
  assert.equal(weaponFor(valRange, 1).name, 'Sheriff');
  assert.equal(valRange.ammo, 6);
  assert.equal(equipWeapon(valRange, P250_SLOT), false);
});

test('third-person rig loading follows actual practice, match and replay lineups', () => {
  assert.deepEqual(visibleAgentCodes('Iris', false, [{}]), []);
  assert.deepEqual(visibleAgentCodes('Iris', true, [{}]), ['Iris']);
  assert.deepEqual(visibleAgentCodes('Iris', false, [{ bots: [{}], practiceBots: true }]), ['Vampire']);
  const round = { bots: Array(5).fill({}) };
  assert.deepEqual(visibleAgentCodes('Iris', false, [round, round]), ['Vampire', 'Smonk', 'Thorne', 'Wushu', 'Sequoia']);
  const teamRound = { bots: Array(9).fill({}) };
  assert.ok(visibleAgentCodes('Iris', true, [round, teamRound]).includes('Hunter'));
});

// One of the player's own Valorant maps, where slots 0, 1 and 12 keep their Valorant weapons.
const valorantArena = wall => ({ ...arena(wall), id: 'local-skirmish-a' });

function arena(wall) {
  return {
    spawn: player,
    solids: wall ? [ground, wall] : [ground],
    matchSpawns: [
      [-9, -6, 6, 9].map(x => ({ x, y: 0, z: 8 })),
      [0, -9, -6, 6, 9].map(x => ({ x, y: 0, z: -9, yaw: Math.PI })),
    ],
  };
}

test('scoreboard allies vary by round while both sides play solo against five enemies', () => {
  for (const team of ['ct', 't']) {
    const map = { ...arena(), team };
    const match = createMatch(map, { includeAllies: false, seed: 123 });
    const seen = new Set();
    for (let round = 0; round < 40; round++) {
      assert.equal(alliedBotCount(match), 0);
      assert.equal(match.bots.length, 5);
      assert.ok(match.bots.every(bot => bot.team === 1 && bot.alive));
      const display = scoreboardAllies(match);
      seen.add(display.length);
      stepMatch(match, player);
      assert.deepEqual(scoreboardAllies(match), display);
      match.health = 0;
      assert.ok(scoreboardAllies(match).every(alive => !alive));
      resetRound(match);
    }
    assert.deepEqual(seen, new Set([1, 2, 3, 4, 5]));
  }
  assert.equal(alliedBotCount({ practiceBots: true, bots: Array(9) }), 0);
});

test('starts with exactly four allied bots and five enemy bots, with replay-ready poses', () => {
  const match = createMatch(arena());
  assert.equal(match.bots.filter(bot => bot.team === 0).length, 4);
  assert.equal(match.bots.filter(bot => bot.team === 1).length, 5);
  assert.equal(match.health, 100);
  assert.equal(match.phase, 'playing');
  const rows = matchSnapshot(match);
  assert.deepEqual(rows[4], [0, 0, -9, Math.PI, 0, 100, false]);
  assert.equal(rows.length, 9);
});

test('a round stays active past 150 seconds and scores only after a team is eliminated', () => {
  const match = createMatch(arena());
  match.tick = 150 * TICK_RATE - 1;
  stepMatch(match, player);
  assert.equal(match.phase, 'playing');
  match.tick = 24 * 60 * 60 * TICK_RATE;
  stepMatch(match, player);
  assert.equal(match.phase, 'playing');
  assert.deepEqual(match.score, [0, 0]);
  for (const bot of match.bots.filter(bot => bot.team === 1)) Object.assign(bot, { alive: false, health: 0 });
  stepMatch(match, player);
  assert.equal(match.phase, 'ended');
  assert.deepEqual(match.score, [1, 0]);
});

test('player weapon shots drain the magazine, hit enemies, and wallbang through cover with entry/exit impacts', () => {
  const clear = createMatch(arena());
  stepMatch(clear, player, { fire: true });
  assert.equal(clear.ammo, WEAPONS[0].magazine - 1);
  assert.ok(clear.bots[4].health < 100);
  assert.ok(clear.shot.hit);
  assert.equal(clear.shot.wallbang, false);

  // Rifle wallbangs cleanly through a 1m wall with reduced penetration damage and entry+exit+flesh impacts.
  const blocked = createMatch(arena({ x: 0, y: 2, z: 0, w: 7, h: 4, d: 1 }));
  stepMatch(blocked, player, { fire: true });
  assert.equal(blocked.shot.hit, true);
  assert.equal(blocked.shot.wallbang, true);
  assert.equal(blocked.shot.penetratedWalls, 1);
  assert.ok(blocked.shot.damage > 0 && blocked.shot.damage < clear.shot.damage);
  assert.ok(blocked.bots[4].health < 100);
  // The hit also leaves CS2 blood (floor spray and wall splats) after the bullet's own impacts.
  const bulletImpacts = blocked.shot.impacts.filter(i => i.kind !== 'blood' && i.kind !== 'bloodfloor');
  assert.deepEqual(bulletImpacts.map(i => i.kind), ['wall', 'exit', blocked.shot.headshot ? 'headshot' : 'flesh']);
  assert.ok(blocked.shot.impacts.slice(3).every(i => i.kind === 'blood' || i.kind === 'bloodfloor'));
  assert.deepEqual(blocked.shot.impacts[0].normal, [0, 0, 1]);
  assert.deepEqual(blocked.shot.impacts[1].normal, [0, 0, -1]);

  // Multi-wall wallbang through two separate concrete walls still penetrates with further attenuation.
  const twoWalls = createMatch({
    ...arena(),
    solids: [ground, { x: 0, y: 2, z: 2, w: 7, h: 4, d: 1 }, { x: 0, y: 2, z: -2, w: 7, h: 4, d: 1 }],
  });
  stepMatch(twoWalls, player, { fire: true });
  assert.equal(twoWalls.shot.hit, true);
  assert.equal(twoWalls.shot.wallbang, true);
  assert.equal(twoWalls.shot.penetratedWalls, 2);
  assert.ok(twoWalls.shot.damage > 0 && twoWalls.shot.damage < blocked.shot.damage);

  // Melee strikes still stop at solid cover.
  const meleeBlocked = createMatch(arena({ x: 0, y: 2, z: -8, w: 7, h: 4, d: 0.4 }));
  stepMatch(meleeBlocked, { ...player, z: -7.4 }, { weapon: FIREFLY_SLOT, fire: true });
  assert.equal(meleeBlocked.shot.hit, false);
  assert.equal(meleeBlocked.bots[4].health, 100);
});

test('bots investigate nearby gunfire smoothly without instant 360 snap and never spin A* on unreachable goals', () => {
  const match = createMatch(arena(), { includeAllies: false });
  // Turn enemy bot away from player, then fire a shot nearby — bot hears gunfire without instant 360° ESP.
  const bot = match.bots[0];
  bot.yaw = 0; // facing away from player at z=9
  bot.startDelayTicks = 0;
  stepMatch(match, { ...player, yaw: 0.35 }, { fire: true });
  assert.equal(bot.visibleEnemy, null, 'hearing gunfire behind the bot must not grant instant 360° lock');
  assert.ok(bot.lastSeenPos !== null && bot.heardTick === match.tick);

  // Shooting a bot directly alerts it and makes it turn smoothly toward the attacker over ~0.6s (not tick-1 teleport).
  const damagedMatch = createMatch(arena(), { includeAllies: false });
  const bot2 = damagedMatch.bots[0];
  bot2.yaw = 0;
  bot2.health = 100;
  bot2.x = 0;
  bot2.z = 0;
  bot2.startDelayTicks = 0;
  stepMatch(damagedMatch, { ...player, yaw: 0, pitch: Math.atan2(1.15 - 1.62, 9) }, { weapon: 0, fire: true, firePressed: true });
  assert.equal(bot2.damagedTick, damagedMatch.tick);
  for (let t = 0; t < 80; t += 1) stepMatch(damagedMatch, player, {}, { playerInvulnerable: true });
  assert.ok(Math.abs(Math.atan2(Math.sin(bot2.yaw - Math.PI), Math.cos(bot2.yaw - Math.PI))) < 0.8);

  // Unreachable multi-level target backs off cleanly without exceeding 1 route per tick.
  const upper = { x: 0, y: 8, z: 0, w: 4, h: 0.4, d: 4 };
  const stacked = createMatch({ ...arena(), solids: [ground, upper] }, { includeAllies: false });
  for (const b of stacked.bots) {
    b.siteSpot = { x: 0, y: 8.2, z: 0 };
    b.siteArrived = false;
    b.startDelayTicks = 0;
  }
  const t0 = performance.now();
  for (let tick = 0; tick < 256; tick += 1) {
    stepMatch(stacked, player, {}, { playerInvulnerable: true });
  }
  assert.ok(performance.now() - t0 < 250, 'Unreachable multi-level site must not stall tick loop');
});

test('defeated bots stay at the hit location and finish falling even after the winning shot', () => {
  const match = createMatch(arena());
  const practice = createPracticeRange(arena());
  placePracticeBot(practice, { x: 0, y: 0, z: -9, yaw: Math.PI });
  for (const other of match.bots.slice(5)) Object.assign(other, { alive: false, health: 0 });
  for (const [world, target, advance] of [
    [match, match.bots[4], input => stepMatch(match, player, input)],
    [practice, practice.bots[0], input => stepPracticeRange(practice, player, input, false)],
  ]) {
    target.health = 1;
    advance({ fire: true });
    assert.equal(target.alive, false);
    assert.equal(target.deathAge, 0);
    assert.equal(world.playerKills, 1);
    const position = [target.x, target.y, target.z];
    advance({});
    assert.equal(target.deathAge, 1 / TICK_RATE);
    for (let i = 0; i < 2 * TICK_RATE; i++) advance({ fire: true });
    assert.equal(target.deathAge, BOT_FALL_SECONDS);
    assert.deepEqual([target.x, target.y, target.z], position);
    assert.equal(world.playerKills, 1);
  }
  assert.equal(match.phase, 'ended');
  resetRound(match);
  assert.ok(match.bots.every(bot => bot.alive && bot.deathAge === undefined));
});

test('checkpoint respawn restores every practice target at its spawned position', () => {
  const range = createPracticeRange({ id: 'local-mirage', solids: [ground] });
  placePracticeBot(range, { x: 1, y: 0, z: -9, yaw: Math.PI });
  placePracticeBot(range, { x: -2, y: 0, z: -6, yaw: 0.4 });
  const before = range.bots.map(({ x, y, z }) => [x, y, z]);
  for (const bot of range.bots) Object.assign(bot, { alive: false, health: 0 });
  assert.equal(respawnAllPracticeTargets(range), 2);
  assert.deepEqual(range.bots.map(({ x, y, z }) => [x, y, z]), before);
  assert.ok(range.bots.every(bot => bot.alive && bot.health === 100));
  range.bots[0].alive = false;
  assert.equal(respawnPracticeTarget(range, 0, { force: true }), true);
  assert.equal(range.bots[0].alive, true);
});

test('the sidearm uses a fresh click and weapons preserve their own magazine state', () => {
  const match = createMatch(arena());
  stepMatch(match, player, { weapon: 1, fire: true });
  for (let tick = 0; tick < 90; tick += 1) stepMatch(match, player, { fire: true });
  assert.equal(match.ammo, WEAPONS[1].magazine - 1);
  stepMatch(match, player, { fire: false });
  stepMatch(match, player, { fire: true });
  assert.equal(match.ammo, WEAPONS[1].magazine - 2);
  stepMatch(match, player, { weapon: 0 });
  assert.equal(match.ammo, WEAPONS[0].magazine);
  stepMatch(match, player, { weapon: 1, reload: true });
  assert.ok(match.reloading);
  for (let tick = 0; tick < 330; tick += 1) stepMatch(match, player);
  assert.equal(match.ammo, WEAPONS[1].magazine);
  assert.equal(match.reserve, WEAPONS[1].reserve - 2);
});

test('the buy menu can equip every category without discarding magazine state', () => {
  const match = createMatch(arena());
  assert.equal(FIREFLY_SLOT, 12);
  assert.deepEqual(WEAPONS.slice(FIREFLY_SLOT + 1, 18).map(weapon => weapon.name), ['Phantom', 'Classic', 'Spectre', 'Operator', 'Kestrel Bolt']);
  assert.deepEqual(WEAPONS.slice(18, P250_SLOT).map(weapon => weapon.name), [
    'Frenzy', 'Ghost', 'Shorty', 'Bulldog', 'Guardian', 'Marshal', 'Ares', 'Warden',
    'Bandit', 'Stinger', 'Bucky', 'Judge', 'Outlaw', 'Odin',
  ]);
  assert.deepEqual(WEAPONS.slice(0, 2).map(({ name, magazine }) => [name, magazine]), [['AK-47', 30], ['Glock-18', 20]]);
  assert.deepEqual(new Set(WEAPONS.map(weapon => weapon.category)), new Set(['Pistol', 'SMG', 'Rifle', 'Shotgun', 'Sniper', 'Heavy', 'Melee', 'Grenade']));
  for (const [index, weapon] of WEAPONS.slice(0, P250_SLOT).entries()) {
    assert.equal(equipWeapon(match, index), true);
    assert.equal(match.weapon, index);
    assert.equal(match.ammo, weapon.magazine);
  }
  assert.equal(equipWeapon(match, -1), false);
  assert.equal(equipWeapon(match, WEAPONS.length), false);
  assert.equal(match.weapon, P250_SLOT - 1);
  equipWeapon(match, FIREFLY_SLOT - 1);
  stepMatch(match, player, { fire: true });
  equipWeapon(match, FIREFLY_SLOT);
  equipWeapon(match, FIREFLY_SLOT - 1);
  assert.equal(match.ammo, WEAPONS[FIREFLY_SLOT - 1].magazine - 1);
});

test('Mirage stocks the team knife and cycles available grenades without replacing either gun', () => {
  const map = { id: 'local-mirage', team: 'ct', spawn: player, solids: [ground],
    weapons: new Map([33, 35, 37, 39].map(slot => [slot, {}])) };
  const range = createPracticeRange(map);
  assert.equal(range.meleeWeapon, 35);
  assert.equal(equipWeapon(range, 33), true);
  assert.equal(range.meleeWeapon, 33);
  assert.equal(cycleGrenade(range), 37);
  assert.equal(equipWeapon(range, 37), true);
  assert.equal(cycleGrenade(range), 39);
  assert.equal(equipWeapon(range, 39), true);
  assert.equal(cycleGrenade(range), 37);
  assert.equal(equipWeapon(range, 38), false);
  assert.equal(range.primaryWeapon, 0);
  assert.equal(range.sidearmWeapon, 1);
  assert.equal(range.meleeWeapon, 33);
});

test('CS armories restore the saved knife in new sessions and retain the choice between rounds', () => {
  const team = Array.from({ length: 5 }, (_, i) => ({ ...player, x: i * 2 - 4 }));
  const mirage = { id: 'local-mirage', team: 'ct', spawn: player, solids: [ground],
    matchSpawns: [team.slice(1), team], weapons: new Map([0, 1, 12, 33, 35, 36, 37].map(slot => [slot, {}])) };
  const nuke = { ...mirage, id: 'local-nuke', team: 't', weapons: new Map([0, 1, 12, 33, 34].map(slot => [slot, {}])) };
  const match = createMatch(mirage, { meleeWeapon: 36 });
  assert.equal(match.meleeWeapon, 36);
  assert.equal(match.weapon, 0);

  assert.equal(equipWeapon(match, 33), true);
  assert.equal(equipWeapon(match, 1), true);
  resetRound(match);
  assert.equal(match.meleeWeapon, 33);
  assert.equal(match.weapon, 0);
  assert.equal(createMatch(nuke, { meleeWeapon: 33 }).meleeWeapon, 33);
  assert.equal(createPracticeLoadout(nuke, 33).meleeWeapon, 33);

  assert.equal(createPracticeLoadout(nuke, 36).meleeWeapon, 34);
  assert.equal(createPracticeLoadout(mirage, 37).meleeWeapon, 35);
  assert.equal(createPracticeLoadout({ id: 'local-haven' }, 33).meleeWeapon, FIREFLY_SLOT);
});

test('sustained fire and movement widen the deterministic tracer direction', () => {
  const loadout = createPracticeLoadout();
  stepPracticeLoadout(loadout, { fire: true });
  const first = shotAim(player, loadout);
  const spread = aim => Math.hypot(aim.yaw - player.yaw, aim.pitch - player.pitch);
  for (let tick = 0; tick < TICK_RATE / 2; tick++) stepPracticeLoadout(loadout, { fire: true });
  const burst = shotAim(player, loadout);
  assert.ok(spread(burst) > spread(first));
  const running = shotAim({ ...player, vz: 6 }, loadout);
  assert.ok(spread(running) > spread(burst));
  assert.deepEqual(shotAim(player, loadout), burst);
});

test('weapon readiness uses gameplay timing even when draw footage has a longer tail', () => {
  assert.equal(weaponReadySeconds(OPERATOR_SLOT), 1.5);
  assert.equal(weaponReadySeconds(0), 1);
});

test('Operator has zero spread when scoped, unscoped, moving, and airborne', () => {
  const loadout = createPracticeLoadout();
  equipWeapon(loadout, OPERATOR_SLOT);
  const aim = { ...player, grounded: true, scopeLevel: 2 };
  assert.equal(shotAim(aim, loadout).yaw, aim.yaw);
  assert.equal(shotAim(aim, loadout).pitch, aim.pitch);
  const airborne = { ...aim, grounded: false, vx: 7.5, vz: -4.0 };
  assert.equal(shotAim(airborne, loadout).yaw, airborne.yaw);
  assert.equal(shotAim(airborne, loadout).pitch, airborne.pitch);
  const noscopeAir = { ...airborne, scopeLevel: 0 };
  assert.equal(shotAim(noscopeAir, loadout).yaw, noscopeAir.yaw);
  assert.equal(shotAim(noscopeAir, loadout).pitch, noscopeAir.pitch);

  // Mid-air Operator shot lands dead-center on target even with aim assist off.
  const match = createMatch(arena());
  equipWeapon(match, OPERATOR_SLOT);
  stepMatch(match, noscopeAir, { fire: true, firePressed: true }, { aimAssist: AIM_ASSIST_PRESETS.off });
  assert.equal(match.shot.hit, true);
  assert.equal(match.shot.killed, true);
});

test('equipping a sidearm or knife keeps the selected primary and its magazine', () => {
  const loadout = createPracticeLoadout();
  equipWeapon(loadout, OPERATOR_SLOT);
  stepPracticeLoadout(loadout, { fire: true, firePressed: true });
  equipWeapon(loadout, 14);
  equipWeapon(loadout, FIREFLY_SLOT);
  assert.equal(loadout.sidearmWeapon, 14);
  assert.equal(loadout.primaryWeapon, OPERATOR_SLOT);
  equipWeapon(loadout, loadout.primaryWeapon);
  assert.equal(loadout.weapon, OPERATOR_SLOT);
  assert.equal(loadout.ammo, 4);
});

test('a placed practice enemy holds position, respects cover, and kills during live fire', () => {
  const wall = { x: 0, y: 1.5, z: 5, w: 3, h: 3, d: 0.1 };
  const map = arena(wall);
  const range = createPracticeRange(map);
  const enemy = { x: 0, y: 0, z: 1, yaw: Math.PI };
  assert.equal(placePracticeBot(range, enemy), true);
  assert.equal(placePracticeBot(range, enemy), false);
  for (let i = 0; i < 2 * TICK_RATE; i++) stepPracticeRange(range, player, {}, true);
  assert.equal(range.health, 100);
  const exposed = { ...player, z: 3 };
  for (let i = 0; i < 2 * TICK_RATE; i++) stepPracticeRange(range, exposed, {}, false);
  assert.equal(range.health, 100);
  for (let i = 0; i < 2 * TICK_RATE; i++) stepPracticeRange(range, exposed, {}, true);
  assert.equal(range.health, 0);
  assert.deepEqual(matchSnapshot(range)[0].slice(0, 3), [enemy.x, enemy.y, enemy.z]);
  stepPracticeRange(range, exposed, { fire: true }, true);
  assert.equal(range.shot, false);
});

test('practice reuses weapon switching, shot pulses and magazine reload', () => {
  const loadout = createPracticeLoadout();
  assert.equal(loadout.weapon, 0);
  assert.equal(loadout.ammo, WEAPONS[0].magazine);
  stepPracticeLoadout(loadout, { weapon: 1, fire: true, canAttack: false });
  assert.equal(loadout.shot, false);
  assert.equal(loadout.weapon, 1);
  assert.equal(loadout.ammo, WEAPONS[1].magazine);
  stepPracticeLoadout(loadout);
  stepPracticeLoadout(loadout, { fire: true });
  assert.equal(loadout.shot, true);
  assert.equal(loadout.ammo, WEAPONS[1].magazine - 1);
  stepPracticeLoadout(loadout, { reload: true });
  assert.equal(loadout.shot, false);
  assert.equal(loadout.reloading, true);
  for (let tick = 0; tick < 330; tick += 1) stepPracticeLoadout(loadout);
  assert.equal(loadout.reloading, false);
  assert.equal(loadout.ammo, WEAPONS[1].magazine);
  assert.equal(loadout.reserve, WEAPONS[1].reserve - 1);
});

test('infinite ammo keeps magazines full while a manual reload still plays', () => {
  const loadout = createPracticeLoadout();
  setInfiniteAmmo(true);
  try {
    assert.equal(infiniteAmmoEnabled(), true);
    for (let shot = 0; shot < 3; shot += 1) {
      stepPracticeLoadout(loadout, { fire: true, firePressed: true });
      assert.equal(loadout.shot, true);
      for (let t = 0; t < 35; t += 1) stepPracticeLoadout(loadout, { fire: false });
    }
    assert.equal(loadout.ammo, WEAPONS[0].magazine);
    assert.equal(loadout.reserve, WEAPONS[0].reserve);
    stepPracticeLoadout(loadout, { reload: true });
    assert.equal(loadout.reloading, true);
    for (let t = 0; t < Math.ceil(WEAPONS[0].reload * TICK_RATE) + 3; t += 1) stepPracticeLoadout(loadout);
    assert.equal(loadout.reloading, false);
    assert.equal(loadout.ammo, WEAPONS[0].magazine);
    assert.equal(loadout.reserve, WEAPONS[0].reserve);
  } finally {
    setInfiniteAmmo(false);
  }
});

test('emptying a magazine lets the last shot animate before empty-click reload and switching cancels reload', () => {
  const loadout = createPracticeLoadout();
  stepPracticeLoadout(loadout, { weapon: 1 });
  for (let shot = 0; shot < WEAPONS[1].magazine; shot += 1) {
    stepPracticeLoadout(loadout, { fire: true, firePressed: true });
    assert.equal(loadout.shot, true);
    if (shot < WEAPONS[1].magazine - 1) {
      for (let t = 0; t < 35; t += 1) stepPracticeLoadout(loadout, { fire: false });
    }
  }
  assert.equal(loadout.ammo, 0);
  // Holding fire right after the final round must not cancel its fire animation into reload.
  for (let t = 0; t < 15; t += 1) {
    stepPracticeLoadout(loadout, { fire: true });
    assert.equal(loadout.reloading, false);
  }
  for (let t = 0; t < 25; t += 1) stepPracticeLoadout(loadout, { fire: false });
  stepPracticeLoadout(loadout, { fire: true, firePressed: true });
  assert.equal(loadout.reloading, true);
  // Switching away cancels the active reload cleanly.
  stepPracticeLoadout(loadout, { weapon: 0 });
  assert.equal(loadout.reloading, false);
  stepPracticeLoadout(loadout, { weapon: 1 });
  assert.equal(loadout.reloading, false);
});

test('a compatible clip can set reload duration within sandbox limits', () => {
  for (const [reloadSeconds, duration] of [[0.2, 0.2], [0.01, 0.05], [12, 8], [NaN, WEAPONS[0].reload]]) {
    const loadout = createPracticeLoadout();
    stepPracticeLoadout(loadout, { fire: true });
    stepPracticeLoadout(loadout, { reload: true, reloadSeconds });
    const durationTicks = Math.ceil(TICK_RATE * duration);
    for (let tick = 1; tick < durationTicks; tick += 1) stepPracticeLoadout(loadout);
    assert.equal(loadout.reloading, true);
    assert.equal(loadout.ammo, WEAPONS[0].magazine - 1);
    stepPracticeLoadout(loadout);
    assert.equal(loadout.reloading, false);
    assert.equal(loadout.ammo, WEAPONS[0].magazine);
  }
});

test('holding either knife attack repeats it at its own cooldown until release', () => {
  assert.equal(WEAPONS[FIREFLY_SLOT].name, 'Karambit');
  const map = { id: 'local-skirmish-a' };
  assert.equal(weaponFor(map, FIREFLY_SLOT).name, 'RGX 11z Pro Firefly');
  for (const secondary of [false, true]) {
    const loadout = Object.assign(createPracticeLoadout(map), { map });
    const weapon = weaponFor(map, FIREFLY_SLOT);
    const interval = Math.ceil((secondary ? weapon.secondary : weapon).interval * TICK_RATE);
    const attack = secondary ? { secondaryAttack: true } : { fire: true };
    stepPracticeLoadout(loadout, { weapon: FIREFLY_SLOT, ...attack });
    assert.equal(loadout.shot, true);
    assert.equal(loadout.shotSecondary, secondary);
    for (let tick = 1; tick <= 2 * interval; tick++) {
      stepPracticeLoadout(loadout, attack);
      assert.equal(loadout.shot, tick % interval === 0);
      assert.equal(loadout.shotSecondary, secondary && loadout.shot);
    }
    for (let tick = 0; tick <= interval; tick++) {
      stepPracticeLoadout(loadout, { reload: true });
      assert.equal(loadout.shot, false);
    }
    assert.equal(loadout.reloading, false);
    assert.equal(loadout.ammo, 0);
    assert.equal(loadout.reserve, 0);
  }
});

test('a match swing uses short range', () => {
  const farMatch = createMatch(arena());
  stepMatch(farMatch, player, { weapon: FIREFLY_SLOT, fire: true });
  assert.equal(farMatch.shot.hit, false);
  assert.equal(farMatch.bots[4].health, 100);

  const closeMatch = createMatch(arena());
  stepMatch(closeMatch, { ...player, z: -7.4 }, { weapon: FIREFLY_SLOT, fire: true });
  assert.equal(closeMatch.shot.hit, true);
  assert.equal(closeMatch.bots[4].health, 100 - WEAPONS[FIREFLY_SLOT].damage);
});

test('secondary is a knife-only attack that shares cooldown with primary swings', () => {
  const loadout = createPracticeLoadout();
  stepPracticeLoadout(loadout, { secondaryAttack: true });
  assert.equal(loadout.shot, false);
  assert.equal(loadout.shotSecondary, false);
  assert.equal(loadout.ammo, WEAPONS[0].magazine);

  stepPracticeLoadout(loadout, { weapon: FIREFLY_SLOT, secondaryAttack: true, canAttack: false });
  assert.equal(loadout.shot, false);
  stepPracticeLoadout(loadout, { secondaryAttack: true });
  assert.equal(loadout.shot, true);
  assert.equal(loadout.shotSecondary, true);
  assert.equal(loadout.ammo, 0);
  stepPracticeLoadout(loadout, { fire: true });
  assert.equal(loadout.shot, false);
  assert.equal(loadout.shotSecondary, false);

  for (let tick = 0; tick < Math.ceil(WEAPONS[FIREFLY_SLOT].secondary.interval * TICK_RATE); tick += 1) stepPracticeLoadout(loadout);
  stepPracticeLoadout(loadout, { fire: true });
  assert.equal(loadout.shot, true);
  assert.equal(loadout.shotSecondary, false);
  stepPracticeLoadout(loadout, { secondaryAttack: true });
  assert.equal(loadout.shot, false);
});

test('match secondary strikes damage close enemies without emitting a firearm shot', () => {
  const match = createMatch(arena());
  stepMatch(match, { ...player, z: -7.5 }, { weapon: FIREFLY_SLOT, secondaryAttack: true });
  assert.equal(match.shotSecondary, true);
  assert.equal(match.shot.secondary, true);
  assert.equal(match.shot.melee, true);
  assert.equal(match.shot.hit, true);
  assert.equal(match.bots[4].health, 100 - WEAPONS[FIREFLY_SLOT].secondary.damage);
  stepMatch(match, player);
  assert.equal(match.shot, null);
  assert.equal(match.shotSecondary, false);
});

test('practice shot traces stop at the first impact with indexed or authored collision', () => {
  const wall = { x: 0, y: 2, z: 2, w: 7, h: 4, d: 1 };
  const behindWall = { ...wall, z: -8 };
  const solids = [ground, behindWall, wall];
  const crouched = { ...player, crouched: true, eyeY: 1.1 };
  const expected = { from: [0, 1.1, 9], to: [0, 1.1, 2.5], impact: true };
  assert.deepEqual(tracePracticeShot({ solids }, crouched, 80), expected);

  let queried = 0;
  const nearbySolids = (x, z, radius, low, high) => {
    queried += 1;
    return solids.filter(box => Math.abs(x - box.x) <= radius + box.w / 2 && Math.abs(z - box.z) <= radius + box.d / 2 &&
      high >= box.y - box.h / 2 && low <= box.y + box.h / 2);
  };
  assert.deepEqual(tracePracticeShot({ nearbySolids }, crouched, 80), expected);
  assert.ok(queried <= 3);
  assert.deepEqual(tracePracticeShot({ solids }, crouched, 3), { from: [0, 1.1, 9], to: [0, 1.1, 6], impact: false });
});

test('short-range scatter weapons hit at close range while a sniper reaches across the lane', () => {
  const scatter = WEAPONS.findIndex(weapon => weapon.category === 'Shotgun');
  const sniper = WEAPONS.findIndex(weapon => weapon.category === 'Sniper');
  const farMatch = createMatch(arena());
  stepMatch(farMatch, player, { weapon: scatter, fire: true });
  assert.equal(farMatch.shot.hit, false);
  assert.equal(farMatch.bots[4].health, 100);
  const closeMatch = createMatch(arena());
  stepMatch(closeMatch, { ...player, z: -6 }, { weapon: scatter, fire: true });
  assert.equal(closeMatch.shot.hit, true);
  assert.ok(closeMatch.bots[4].health < 100 - WEAPONS[scatter].damage);
  const sniperMatch = createMatch(arena());
  stepMatch(sniperMatch, player, { weapon: sniper, fire: true });
  assert.equal(sniperMatch.shot.hit, true);
  assert.equal(sniperMatch.bots[4].health, 100 - WEAPONS[sniper].damage);
});

test('bots navigate around cover and complete a round without player firing', () => {
  const wall = { x: 0, y: 2, z: 0, w: 24, h: 4, d: 1 };
  const match = createMatch(arena(wall));
  let traversedCorner = false;
  for (let tick = 0; tick < 128 * 90 && match.phase === 'playing'; tick += 1) {
    stepMatch(match, player);
    traversedCorner ||= match.bots.some(bot => Math.abs(bot.x) > 12.3 && Math.abs(bot.z) < 1);
    assert.ok(match.bots.every(bot => Math.abs(bot.x) > 12.24 || Math.abs(bot.z) >= 0.74));
  }
  assert.ok(traversedCorner);
  assert.equal(match.phase, 'ended');
  assert.equal(match.score[0] + match.score[1], 1);
  const score = [...match.score];
  resetRound(match);
  assert.equal(match.round, 2);
  assert.equal(match.phase, 'playing');
  assert.equal(match.health, 100);
  assert.deepEqual(match.score, score);
});

test('route smoothing reuses directed static spans but still probes moving endpoints', () => {
  const solids = [{ x: 0, y: -0.5, z: 0, w: 14, h: 1, d: 14 }];
  let queries = 0;
  const spawn = { x: 0, y: 0, z: 0 };
  const { nav } = createMatch({
    spawn, solids, matchSpawns: [-4, 4].map(z => (z < 0 ? [-4, -2, 2, 4] : [-4, -2, 0, 2, 4]).map(x => ({ x, y: 0, z }))),
    nearbySolids() { queries++; return solids; },
  });
  const a = nav.nodes[0], b = a.edges[0];
  assert.equal(nav.travel(a, b), true);
  const first = queries;
  assert.equal(nav.travel(a, b), true);
  assert.equal(queries, first);
  assert.equal(nav.travel(b, a), true);
  assert.ok(queries > first);
  assert.equal(nav.travel(a, { ...b, x: 15 }), false);
});

test('a walking bot steps over the unstandable strip at a ledge lip onto the floor below, but walls still block', () => {
  // Upper floor ends at x 4.1; the lower floor is 1.2 m down. Between them sits a strip where neither floor is standable.
  const upper = { x: -2, y: -0.6, z: 0, w: 12.2, h: 1.2, d: 10 };
  const lower = { x: 9, y: -1.7, z: 0, w: 9.8, h: 1, d: 10 };
  const wall = { x: 0, y: 1, z: 4.4, w: 12, h: 2, d: 0.4 };
  const solids = [upper, lower, wall];
  const spawn = { x: -4, y: 0, z: 0 };
  const { nav } = createMatch({
    spawn, solids, matchSpawns: [[-6, -4, -2, 0].map(x => ({ x, y: 0, z: -2 })), [6, 8, 10, 12, 13].map(x => ({ x, y: -1.2, z: 0 }))],
    nearbySolids: () => solids,
  });
  assert.equal(nav.canStand(4.3, 0, 0), null, 'fixture reproduces the lip strip');
  let at = { x: 4.2, y: 0, z: 0 };
  for (let i = 0; i < 10 && at.y > -1; i++) {
    const next = nav.tryStep(at, 0.03, 0, false);
    assert.ok(next, `step ${i} from x ${at.x.toFixed(2)} is not refused`);
    at = next;
  }
  assert.ok(Math.abs(at.y - -1.2) < 1e-6, 'lands on the lower floor');
  assert.notEqual(nav.canStand(at.x, at.z, at.y), null, 'and the landing point is standable');
  const walled = nav.tryStep({ x: 0, y: 0, z: 3.9 }, 0, 0.3, false);
  assert.ok(walled === null || walled.z < 4.2, 'a wall is not stepped through');
});

// Counter-Strike maps are walked in fine steps; the fixtures below use one of their ids for that.
const queried = solids => (x, z, radius, low = -Infinity, high = Infinity) => solids.filter(box =>
  Math.abs(x - box.x) <= radius + box.w / 2 && Math.abs(z - box.z) <= radius + box.d / 2 &&
  box.y - box.h / 2 <= high && box.y + box.h / 2 >= low);
const twoRows = (a, b, y = 0) => [[-3, -1, 1, 3].map(z => ({ x: a, y, z })), [-4, -2, 0, 2, 4].map(z => ({ x: b, y, z }))];

test('a bot takes a gap in the floor that is narrower than a link sample in one stride', () => {
  const solids = [{ x: -3, y: -0.5, z: 0, w: 14, h: 1, d: 12 }, { x: 9.21, y: -0.5, z: 0, w: 9.58, h: 1, d: 12 }];
  const { nav } = createMatch({ id: 'local-mirage', spawn: { x: -4, y: 0, z: 0 }, solids, nearbySolids: queried(solids), matchSpawns: twoRows(-6, 10) });
  assert.equal(nav.canStand(4.2, 0, 0), null, 'the fixture has the gap');
  let at = { x: 4, y: 0, z: 0 };
  for (let i = 0; i < 12; i++) at = nav.tryStep(at, 0.04, 0, false) ?? at;
  assert.ok(at.x > 4.3 && at.y === 0, `x ${at.x}`);
});

test('a map that answers for the boxes near a point is never asked for all of them', () => {
  const solids = [{ x: 0, y: -0.5, z: 0, w: 24, h: 1, d: 12 }];
  let asked = 0;
  const course = Object.defineProperty({ id: 'local-mirage', spawn: { x: -4, y: 0, z: 0 }, nearbySolids: queried(solids), matchSpawns: twoRows(-6, 10) },
    'solids', { enumerable: true, configurable: true, get() { asked++; return solids; } });
  const first = createMatch(course);
  assert.equal(createMatch(course).nav, first.nav, 'the built navigation is kept');
  assert.notEqual(createMatch({ ...course, nearbySolids: queried(solids) }).nav, first.nav);
  assert.equal(asked, 1, 'only by the copy made here');
});

test('routes and steps stay out of a hollow bots cannot walk out of, but still drop to a floor with a way back', () => {
  const rim = (x, z, w, d) => ({ x, y: -1, z, w, h: 2, d });
  const basin = { x: 0, y: -1.7, z: 0, w: 4, h: 1, d: 4 };
  const solids = [rim(-6, 0, 8, 16), rim(6, 0, 8, 16), rim(0, -5, 4, 6), rim(0, 5, 4, 6), basin];
  const build = extra => {
    const all = [...solids, ...extra];
    return createMatch({ id: 'local-inferno', spawn: { x: -8, y: 0, z: 0 }, solids: all, nearbySolids: queried(all), matchSpawns: twoRows(-6, 6) }).nav;
  };
  const linked = nav => nav.nodes.some(node => node.y > -0.5 && node.edges.some(edge => edge.y < -1));
  const fall = nav => { let at = { x: -2, y: 0, z: 0 }; for (let i = 0; i < 20; i++) at = nav.tryStep(at, 0.07, 0, false) ?? at; return at.y; };
  const closed = build([]);
  assert.ok(!linked(closed));
  assert.equal(fall(closed), 0);
  // Three stairs lead out again.
  const stairs = build([0, 1, 2].map(step => ({ x: -0.5 + step * 0.7, y: -1.7 + (step + 1) * 0.15, z: 1.5, w: 0.7, h: 1 + (step + 1) * 0.3, d: 1 })));
  assert.ok(linked(stairs));
  assert.ok(fall(stairs) < -1);
});

test('a bot held up on a narrow way by a squadmate on its spot trades spots with it', () => {
  const solids = [{ x: 0, y: -0.5, z: 0, w: 30, h: 1, d: 10 }, ...[-1, 1].map(side => ({ x: 0, y: 1, z: side * 1.05, w: 30, h: 2, d: 1 }))];
  const match = createMatch({ id: 'local-mirage', spawn: { x: -12, y: 0, z: 0 }, solids, nearbySolids: queried(solids),
    matchSpawns: [[-11, -10, -9, -8].map(x => ({ x, y: 0, z: 0 })), [-6, -4, 8, 10, 12].map(x => ({ x, y: 0, z: 0 }))] }, { includeAllies: false });
  const [behind, holding, ...rest] = match.bots;
  for (const bot of rest) Object.assign(bot, { alive: false, health: 0, y: -50 });
  for (const bot of match.bots) bot.startDelayTicks = 0;
  Object.assign(holding, { x: 0, y: 0, z: 0, siteSpot: { x: 0, y: 0, z: 0 }, siteArrived: true, siteShiftAt: Infinity });
  Object.assign(behind, { x: -3, y: 0, z: 0, siteSpot: { x: 5, y: 0, z: 0 } });
  const away = { x: 900, y: 0, z: 0, yaw: 0, pitch: 0, crouched: false };
  for (let tick = 0; tick < TICK_RATE * 5; tick++) stepMatch(match, away, {}, { playerInvulnerable: true });
  assert.ok(behind.siteArrived && Math.abs(behind.x) < 1.3, `behind at ${behind.x}`);
  assert.ok(holding.siteArrived && holding.x > 3.7, `the one in front went on to ${holding.x}`);
});

test('bots navigate multi-elevation ramps via spatial navgraph and emit combat tracers', () => {
  const lower = { x: 0, y: -0.5, z: 6, w: 18, h: 1, d: 14 };
  const step1 = { x: 0, y: -0.3, z: -1.5, w: 10, h: 1, d: 3 };
  const upper = { x: 0, y: -0.1, z: -8, w: 18, h: 1, d: 12 };
  const solids = [lower, step1, upper];
  const map = {
    spawn: { x: 0, y: 0, z: 10, yaw: 0, pitch: 0 },
    solids,
    nearbySolids(x, z, radius, low, high) {
      return solids.filter(box =>
        Math.abs(x - box.x) <= radius + box.w / 2 &&
        Math.abs(z - box.z) <= radius + box.d / 2 &&
        (high === undefined || high >= box.y - box.h / 2) &&
        (low === undefined || low <= box.y + box.h / 2));
    },
    matchSpawns: [
      [-5, -2, 2, 5].map(x => ({ x, y: 0, z: 8 })),
      [-5, -2, 0, 2, 5].map(x => ({ x, y: 0.4, z: -9, yaw: Math.PI })),
    ],
  };
  const match = createMatch(map);
  assert.ok(match.nav.nodes.length >= 10);
  let sawBotTracer = false;
  let botClimbed = false;
  for (let tick = 0; tick < 128 * 20 && match.phase === 'playing'; tick += 1) {
    stepMatch(match, map.spawn);
    if (match.botTracers.length > 0) sawBotTracer = true;
    // Each tracer names the bot that fired it (the view times that bot's muzzle flash from it), and that bot is its index.
    for (const tracer of match.botTracers) {
      const shooter = match.bots[tracer.shooter];
      assert.ok(shooter && shooter.id === tracer.shooter, 'a bot tracer names its shooter');
      assert.ok(Math.hypot(tracer.from[0] - shooter.x, tracer.from[2] - shooter.z) < 1, 'the tracer starts at its shooter');
    }
    if (match.bots.slice(0, 4).some(b => b.y > 0.15)) botClimbed = true;
  }
  assert.ok(sawBotTracer, 'Expected active bots to emit visible shot tracers');
  assert.ok(botClimbed || match.phase === 'ended', 'Expected bots to traverse elevated floors');
});

test('playerInvulnerable prevents bots from damaging or killing the player in 5v5 and practice', () => {
  const range = createPracticeRange(arena());
  assert.equal(placePracticeBot(range, { x: 0, y: 0, z: 1, yaw: Math.PI }), true);
  const exposed = { ...player, z: 3 };
  for (let i = 0; i < 4 * TICK_RATE; i += 1) {
    stepPracticeRange(range, exposed, {}, true, { playerInvulnerable: true });
  }
  assert.equal(range.health, 100);

  const match = createMatch(arena());
  for (let i = 0; i < 6 * TICK_RATE && match.phase === 'playing'; i += 1) {
    stepMatch(match, { ...player, z: -2 }, {}, { playerInvulnerable: true });
  }
  assert.equal(match.health, 100);
});

test('standing first bullet of a rifle has zero random spread', () => {
  const loadout = createPracticeLoadout();
  stepPracticeLoadout(loadout, { fire: true });
  const standing = { ...player, grounded: true, vx: 0, vz: 0 };
  const aimed = shotAim(standing, loadout);
  assert.equal(aimed.yaw, standing.yaw);
  assert.equal(aimed.pitch, standing.pitch);
});

test('bots maintain physical separation and never overlap inside each other while routing or strafing', () => {
  const map = arena();
  const match = createMatch(map);
  // Place two allied bots directly on top of each other to verify immediate hard separation, then run combat ticks.
  match.bots[0].x = match.bots[1].x = 0;
  match.bots[0].z = match.bots[1].z = 6;
  for (let tick = 0; tick < TICK_RATE * 6 && match.phase === 'playing'; tick += 1) {
    stepMatch(match, player, {}, { playerInvulnerable: true });
    const living = match.bots.filter(b => b.alive);
    for (let i = 0; i < living.length; i += 1) {
      for (let j = i + 1; j < living.length; j += 1) {
        const dist = Math.hypot(living[i].x - living[j].x, living[i].z - living[j].z);
        assert.ok(dist >= 0.85, `bots ${living[i].id} and ${living[j].id} overlapped at tick ${tick} (dist=${dist.toFixed(3)})`);
      }
    }
  }
});

test('bots smoothly climb and descend realistic multi-tread walled staircases without getting stuck or clipping side walls', () => {
  const lower = { x: 0, y: -0.5, z: 7.5, w: 14, h: 1, d: 9 }; // z in [3, 12], top = 0.0
  const upper = { x: 0, y: 1.26, z: -4.4, w: 14, h: 1, d: 9.2 }; // z in [-9, 0.2], top = 1.76
  // 8 realistic stair treads (0.35m deep × 0.22m tall each = 1.76m total climb at ~32° slope).
  const treads = Array.from({ length: 8 }, (_, i) => {
    const top = (i + 1) * 0.22;
    return { x: 0, y: top - 0.5, z: 2.825 - i * 0.35, w: 2.4, h: 1, d: 0.35 };
  });
  // Solid stair side walls enclosing x in [-1.2, +1.2] and blocking shortcuts off the stairs.
  const leftWall = { x: -4.1, y: 2.2, z: 1.6, w: 5.8, h: 5.4, d: 3.2 };
  const rightWall = { x: 4.1, y: 2.2, z: 1.6, w: 5.8, h: 5.4, d: 3.2 };
  // L-corner wall across the upper landing (opening at x in [3.5, 7]) so bots MUST climb all 8 treads to gain sightlines.
  const upperCornerWall = { x: -1.75, y: 3.6, z: -2.4, w: 10.5, h: 3.6, d: 0.6 };
  const solids = [lower, upper, ...treads, leftWall, rightWall, upperCornerWall];
  const map = {
    spawn: { x: -5, y: 0, z: 10.5, yaw: 0, pitch: 0 },
    solids,
    nearbySolids(x, z, radius, low, high) {
      return solids.filter(box =>
        Math.abs(x - box.x) <= radius + box.w / 2 &&
        Math.abs(z - box.z) <= radius + box.d / 2 &&
        (high === undefined || high >= box.y - box.h / 2) &&
        (low === undefined || low <= box.y + box.h / 2));
    },
    matchSpawns: [
      [-4, -1.5, 1.5, 4].map(x => ({ x, y: 0, z: 8.5 })),
      [-4, -2, 0, 2, 4].map(x => ({ x, y: 1.76, z: -7.5, yaw: Math.PI })),
    ],
  };

  const match = createMatch(map);
  const lowerNode = match.nav.nodes.find(n => n.z > 4 && Math.abs(n.y) < 0.2);
  const upperNode = match.nav.nodes.find(n => n.z < -3 && Math.abs(n.y - 1.76) < 0.25);
  assert.ok(lowerNode && upperNode, 'Navgraph should include both lower and upper stair landings');
  assert.equal(lowerNode.component, upperNode.component, 'Staircase should connect lower and upper landings in one component');

  let maxAllyY = 0;
  let minEnemyY = 1.76;
  for (let tick = 0; tick < TICK_RATE * 25 && match.phase === 'playing'; tick += 1) {
    stepMatch(match, map.spawn, {}, { playerInvulnerable: true });
    for (const bot of match.bots) {
      if (!bot.alive) continue;
      if (bot.team === 0) maxAllyY = Math.max(maxAllyY, bot.y);
      else minEnemyY = Math.min(minEnemyY, bot.y);
      // Verify no bot clips into the stair side walls while traversing the stairwell.
      if (bot.z > 0.2 && bot.z < 3.0) {
        assert.ok(Math.abs(bot.x) <= 0.96, `bot ${bot.id} clipped into stair wall at x=${bot.x.toFixed(3)}, z=${bot.z.toFixed(3)}`);
      }
      assert.notEqual(match.nav.canStand(bot.x, bot.z, bot.y), null,
        `bot ${bot.id} ended up off walkable floor / inside wall at (${bot.x.toFixed(2)}, ${bot.y.toFixed(2)}, ${bot.z.toFixed(2)})`);
    }
  }
  assert.ok(maxAllyY >= 1.7,
    `Expected allied bots to climb all 8 stair treads to the upper landing (maxAllyY=${maxAllyY.toFixed(2)})`);
  assert.ok(minEnemyY <= 1.2 || maxAllyY >= 1.7,
    `Expected bots to traverse full staircase cleanly (maxAllyY=${maxAllyY.toFixed(2)}, minEnemyY=${minEnemyY.toFixed(2)})`);
});

test('bots escape wall penetration immediately and navigate through off-grid narrow doorways', () => {
  const floor = { x: 0, y: -0.5, z: 0, w: 22, h: 1, d: 24 };
  // Dividing wall at z = 0 with a 1.7m off-grid doorway spanning x in [0.15, 1.85].
  const leftDivider = { x: -5.425, y: 2, z: 0, w: 11.15, h: 4, d: 0.8 };  // x in [-11, 0.15]
  const rightDivider = { x: 6.425, y: 2, z: 0, w: 9.15, h: 4, d: 0.8 };   // x in [1.85, 11]
  const solids = [floor, leftDivider, rightDivider];
  const map = {
    spawn: { x: -4, y: 0, z: 9, yaw: 0, pitch: 0 },
    solids,
    nearbySolids(x, z, radius, low, high) {
      return solids.filter(box =>
        Math.abs(x - box.x) <= radius + box.w / 2 &&
        Math.abs(z - box.z) <= radius + box.d / 2 &&
        (high === undefined || high >= box.y - box.h / 2) &&
        (low === undefined || low <= box.y + box.h / 2));
    },
    matchSpawns: [
      [-6, -3, 3, 6].map(x => ({ x, y: 0, z: 7 })),
      [-6, -3, 0, 3, 6].map(x => ({ x, y: 0, z: -7, yaw: Math.PI })),
    ],
  };

  // Roles are shuffled per round; seed 5 sends a bot through the doorway lane before the fight ends.
  const match = createMatch(map, { seed: 5 });
  // Artificially jam bot 0 inside the dividing wall to verify automatic depenetration recovery.
  match.bots[0].x = -3.0;
  match.bots[0].z = 0.0;
  assert.equal(match.nav.canStand(match.bots[0].x, match.bots[0].z, match.bots[0].y), null);

  stepMatch(match, map.spawn, {}, { playerInvulnerable: true });
  assert.notEqual(match.nav.canStand(match.bots[0].x, match.bots[0].z, match.bots[0].y), null,
    'Jammed bot should be ejected out of the wall on the very next tick');

  let crossedDoorway = false;
  for (let tick = 0; tick < TICK_RATE * 30 && match.phase === 'playing'; tick += 1) {
    stepMatch(match, map.spawn, {}, { playerInvulnerable: true });
    for (const bot of match.bots) {
      if (!bot.alive) continue;
      if (Math.abs(bot.z) < 0.6 && bot.x > 0.15 && bot.x < 1.85) crossedDoorway = true;
      assert.notEqual(match.nav.canStand(bot.x, bot.z, bot.y), null,
        `bot ${bot.id} penetrated wall at tick ${tick} (${bot.x.toFixed(2)}, ${bot.z.toFixed(2)})`);
    }
  }
  assert.ok(crossedDoorway, 'Bots should route cleanly through the narrow off-grid doorway');
});

test('Valorant weapons distinguish head, body, and leg hitboxes with authentic 1-tap headshots and deathZone tracking', () => {
  // Standing player at (0, 0, 9), eyeY = 1.62; enemy bot 4 at (0, 0, -9) -> horizontal distance = 18m.
  // 1. Headshot with Vandal (pitch = 0 hits y = 1.62 inside head zone [1.44..1.78]) => instant 1-tap!
  const hsMatch = createMatch(valorantArena());
  stepMatch(hsMatch, player, { weapon: 0, fire: true });
  assert.equal(hsMatch.shot.hit, true);
  assert.equal(hsMatch.shot.headshot, true);
  assert.equal(hsMatch.shot.hitZone, 'head');
  assert.equal(hsMatch.shot.killed, true);
  assert.equal(hsMatch.bots[4].health, 0);
  assert.equal(hsMatch.bots[4].deathZone, 'head');
  assert.equal(hsMatch.lastKill?.headshot, true);

  // 2. Sheriff headshot => instant 1-tap!
  const sheriffMatch = createMatch(valorantArena());
  stepMatch(sheriffMatch, player, { weapon: 1, fire: true });
  assert.equal(sheriffMatch.shot.headshot, true);
  assert.equal(sheriffMatch.bots[4].health, 0);
  assert.equal(sheriffMatch.bots[4].deathZone, 'head');

  // 3. Body shot with Vandal (aimed at chest y = 1.15) => body damage (28), not a headshot!
  const bodyMatch = createMatch(valorantArena());
  const bodyPitch = Math.atan2(1.15 - 1.62, 18);
  stepMatch(bodyMatch, { ...player, pitch: bodyPitch }, { weapon: 0, fire: true });
  assert.equal(bodyMatch.shot.hit, true);
  assert.equal(bodyMatch.shot.headshot, false);
  assert.equal(bodyMatch.shot.hitZone, 'body');
  assert.equal(bodyMatch.bots[4].health, 100 - weaponFor(valorantArena(), 0).damage);

  // 4. Leg shot with Vandal (aimed at shin y = 0.35) => reduced leg damage (23), hitZone = 'leg'!
  const legMatch = createMatch(valorantArena());
  const legPitch = Math.atan2(0.35 - 1.62, 18);
  stepMatch(legMatch, { ...player, pitch: legPitch }, { weapon: 0, fire: true });
  assert.equal(legMatch.shot.hit, true);
  assert.equal(legMatch.shot.headshot, false);
  assert.equal(legMatch.shot.hitZone, 'leg');
  assert.equal(legMatch.bots[4].health, 100 - weaponFor(valorantArena(), 0).legDamage);
  assert.ok(weaponFor(valorantArena(), 0).legDamage < weaponFor(valorantArena(), 0).damage);
});

test('resetRound relocates any bot spawn trapped inside a sealed hollow wall pocket onto the main playable component', () => {
  const floor = { x: 0, y: -0.5, z: 0, w: 28, h: 1, d: 28 };
  // Sealed 4-wall hollow pocket centered at (10, 0, -10) spanning x in [8, 12], z in [-12, -8].
  const cavityWalls = [
    { x: 8, y: 2, z: -10, w: 0.6, h: 4, d: 4.6 },
    { x: 12, y: 2, z: -10, w: 0.6, h: 4, d: 4.6 },
    { x: 10, y: 2, z: -8, w: 4.6, h: 4, d: 0.6 },
    { x: 10, y: 2, z: -12, w: 4.6, h: 4, d: 0.6 },
  ];
  const solids = [floor, ...cavityWalls];
  const map = {
    spawn: { x: 0, y: 0, z: 8, yaw: 0, pitch: 0 },
    solids,
    nearbySolids(x, z, radius, low, high) {
      return solids.filter(box =>
        Math.abs(x - box.x) <= radius + box.w / 2 &&
        Math.abs(z - box.z) <= radius + box.d / 2 &&
        (high === undefined || high >= box.y - box.h / 2) &&
        (low === undefined || low <= box.y + box.h / 2));
    },
    matchSpawns: [
      [-6, -3, 3, 6].map(x => ({ x, y: 0, z: 6 })),
      // Enemy bot 4 intentionally placed inside the sealed hollow wall cavity!
      [{ x: 10, y: 0, z: -10, yaw: Math.PI }, ...[-6, -3, 0, 3].map(x => ({ x, y: 0, z: -6, yaw: Math.PI }))],
    ],
  };
  const match = createMatch(map);
  const trapped = match.bots[4];
  const stillInsideCavity = trapped.x > 7.7 && trapped.x < 12.3 && trapped.z > -12.3 && trapped.z < -7.7;
  assert.equal(stillInsideCavity, false,
    `Enemy bot should have been relocated out of sealed wall cavity, got (${trapped.x.toFixed(2)}, ${trapped.z.toFixed(2)})`);
});

test('aim assist smoothly pulls camera toward visible enemy head or chest and ignores walls and allies', () => {
  const clearMatch = createMatch(arena());
  // Player at (0, 0, 9), enemy bot 4 at (0, 0, -9). Offset yaw by ~6 degrees (0.105 rad).
  const offAim = { ...player, yaw: 0.105, pitch: 0.04 };
  const target = findAimAssistTarget(clearMatch, offAim, AIM_ASSIST_PRESETS.cinematic);
  assert.ok(target, 'Should find visible enemy bot 4 inside 12-deg cone');
  assert.equal(target.bot.id, 4);
  assert.equal(target.bone, 'head');
  // Calibrated head height: the middle of the 1.75–2.00m Valorant head (~1.85m).
  assert.ok(target.point[1] >= 1.82 && target.point[1] <= 1.90, `Expected calibrated head Y (~1.85m), got ${target.point[1]}`);

  // Verify slowdown engages near target and stays 1.0 when disabled or looking away.
  const closeAim = { ...player, yaw: 0.02, pitch: 0 };
  assert.ok(aimAssistSlowdown(clearMatch, closeAim, AIM_ASSIST_PRESETS.cinematic) < 0.9);
  assert.equal(aimAssistSlowdown(clearMatch, closeAim, AIM_ASSIST_PRESETS.off), 1);
  assert.equal(aimAssistSlowdown(clearMatch, { ...player, yaw: Math.PI }, AIM_ASSIST_PRESETS.cinematic), 1);

  // Smooth pull moves incrementally over ticks (not an instant 1-tick snap) and converges cleanly onto head.
  const tracked = { ...offAim };
  applyAimAssist(clearMatch, tracked, AIM_ASSIST_PRESETS.cinematic);
  assert.ok(tracked.yaw < offAim.yaw && tracked.yaw > 0.01, 'Single tick should pull smoothly without snapping');
  for (let i = 0; i < Math.round(TICK_RATE * 0.45); i += 1) {
    applyAimAssist(clearMatch, tracked, AIM_ASSIST_PRESETS.cinematic);
  }
  assert.ok(Math.abs(tracked.yaw) < 0.015, `Expected yaw near 0 after smooth pull, got ${tracked.yaw}`);
  assert.ok(Math.abs(tracked.pitch - target.targetPitch) < 0.015, `Expected pitch near head target, got ${tracked.pitch}`);

  // Chest bone preference pitches down toward enemy chest (y + 1.38 vs eyeY 1.62).
  const chestTarget = findAimAssistTarget(clearMatch, offAim, { ...AIM_ASSIST_PRESETS.cinematic, target: 'chest' });
  assert.equal(chestTarget?.bone, 'chest');
  assert.ok(chestTarget.targetPitch < -0.01);

  // Allied bot directly in front of player is NEVER targeted.
  const allyMatch = createMatch(arena());
  for (const bot of allyMatch.bots.filter(b => b.team === 1)) Object.assign(bot, { alive: false, health: 0 });
  Object.assign(allyMatch.bots[0], { x: 0, y: 0, z: 3 });
  assert.equal(findAimAssistTarget(allyMatch, player, AIM_ASSIST_PRESETS.lock), null);

  // Solid wall completely blocks aim assist pull and slowdown.
  const blockedMatch = createMatch(arena({ x: 0, y: 2, z: 0, w: 7, h: 4, d: 1 }));
  assert.equal(findAimAssistTarget(blockedMatch, offAim, AIM_ASSIST_PRESETS.lock), null);
  assert.equal(aimAssistSlowdown(blockedMatch, closeAim, AIM_ASSIST_PRESETS.lock), 1);
  const blockedPose = { ...offAim };
  applyAimAssist(blockedMatch, blockedPose, AIM_ASSIST_PRESETS.lock);
  assert.equal(blockedPose.yaw, offAim.yaw);
  assert.equal(blockedPose.pitch, offAim.pitch);
});

test('aim assist auto picks the bone under the crosshair: head when aiming head, chest when aiming chest', () => {
  const match = createMatch(arena());
  for (const bot of match.bots.slice(5)) Object.assign(bot, { alive: false, health: 0 });
  const headPitch = Math.atan2(1.85 - 1.62, 18);
  const chestPitch = Math.atan2(1.38 - 1.62, 18);
  const head = findAimAssistTarget(match, { ...player, yaw: 0, pitch: headPitch }, AIM_ASSIST_PRESETS.cinematic);
  const chest = findAimAssistTarget(match, { ...player, yaw: 0, pitch: chestPitch }, AIM_ASSIST_PRESETS.cinematic);
  assert.equal(head?.bone, 'head');
  assert.equal(chest?.bone, 'chest');
  // An explicit bone still wins over the auto choice.
  const forcedChest = findAimAssistTarget(match, { ...player, yaw: 0, pitch: headPitch },
    { ...AIM_ASSIST_PRESETS.cinematic, target: 'chest' });
  assert.equal(forcedChest?.bone, 'chest');
});

test('enemy armour stops a USP-S headshot until it is turned off, and the AWP still one-shots any zone', () => {
  const map = { id: 'local-mirage', spawn: player, solids: [ground],
    weapons: new Map([[USP_SLOT, {}], [AWP_SLOT, {}]]) };
  const range = createPracticeRange(map);
  placePracticeBot(range, { x: 0, y: 0, z: -9, yaw: Math.PI });
  const still = { ...player, grounded: true, vx: 0, vz: 0 };
  const aimAt = ([x, y, z]) => ({ yaw: Math.atan2(player.x - x, player.z - z), pitch: Math.atan2(y - 1.62, Math.hypot(player.x - x, player.z - z)) });
  const headAim = { ...still, ...aimAt(hitboxAimPoint(range.bots[0], stanceHitboxes(0), 'head')) };
  // The bot faces the player, so its left shin is a little to the right of its middle.
  const legAim = { ...still, ...aimAt([0.22, 0.32, -9.3]), scoped: true, scopeLevel: 1 };
  const exact = { accuracy: 'pinpoint' };

  // Off: USP-S one-taps the head.
  setEnemyArmor('off');
  refreshEnemyArmor(range.bots);
  equipWeapon(range, USP_SLOT);
  stepPracticeRange(range, headAim, { fire: true, firePressed: true }, false, exact);
  assert.equal(range.bots[0].health, 0, 'USP-S headshot kills an unarmoured target');

  // Kevlar + helmet: the same headshot is no longer lethal.
  respawnPracticeTarget(range, 0, { force: true });
  setEnemyArmor('helmet');
  refreshEnemyArmor(range.bots);
  equipWeapon(range, USP_SLOT);
  range.tick += Math.ceil(0.5 * TICK_RATE);
  stepPracticeRange(range, headAim, { fire: true, firePressed: true }, false, exact);
  assert.ok(range.bots[0].health > 0 && range.bots[0].health < 100, 'helmet reduces a USP-S headshot');

  // AWP legs are not armoured and the oneShot rule makes any hit lethal.
  respawnPracticeTarget(range, 0, { force: true });
  refreshEnemyArmor(range.bots);
  equipWeapon(range, AWP_SLOT);
  range.tick += Math.ceil(1.6 * TICK_RATE);
  stepPracticeRange(range, legAim, { fire: true, firePressed: true }, false, exact);
  assert.equal(range.shotTrace?.hitZone, 'leg');
  assert.equal(range.bots[0].health, 0, 'AWP one-shots a leg even through a helmet');
  setEnemyArmor('off');
  assert.equal(ENEMY_ARMOR_MODES.includes('helmet'), true);
});

test('aim assist bullet magnetism and air accuracy turn near-miss airborne shots into headshots without shooting through walls', () => {
  // Airborne, fast-moving player aiming ~6.5 degrees off center (completely misses without assist).
  const airborneNearMiss = { ...player, grounded: false, vx: 6.5, vz: 2.0, yaw: 0.115, pitch: 0.03 };

  // 1. Off mode preserves vanilla airborne spread and misses.
  const vanillaMatch = createMatch(valorantArena());
  equipWeapon(vanillaMatch, 1); // Sheriff
  assert.notEqual(shotAim(airborneNearMiss, vanillaMatch, AIM_ASSIST_PRESETS.off).yaw, airborneNearMiss.yaw);
  stepMatch(vanillaMatch, airborneNearMiss, { fire: true, firePressed: true }, { aimAssist: AIM_ASSIST_PRESETS.off });
  assert.equal(vanillaMatch.shot.hit, false);
  assert.equal(vanillaMatch.bots[4].health, 100);

  // 2. Cinematic preset removes air/move spread and curves near-miss shot onto bot 4's head (1-tap kill!).
  const assistedMatch = createMatch(valorantArena());
  equipWeapon(assistedMatch, 1); // Sheriff
  assert.equal(shotAim(airborneNearMiss, assistedMatch, AIM_ASSIST_PRESETS.cinematic).yaw, airborneNearMiss.yaw);
  stepMatch(assistedMatch, airborneNearMiss, { fire: true, firePressed: true }, { aimAssist: AIM_ASSIST_PRESETS.cinematic });
  assert.equal(assistedMatch.shot.hit, true);
  assert.equal(assistedMatch.shot.headshot, true);
  assert.equal(assistedMatch.shot.killed, true);
  assert.equal(assistedMatch.bots[4].health, 0);
  assert.equal(assistedMatch.bots[4].deathZone, 'head');

  // 3. Works identically on placed Practice range bots!
  const range = createPracticeRange(valorantArena());
  placePracticeBot(range, { x: 0, y: 0, z: -9, yaw: Math.PI });
  equipWeapon(range, 1);
  stepPracticeRange(range, airborneNearMiss, { fire: true, firePressed: true }, false, { aimAssist: AIM_ASSIST_PRESETS.cinematic });
  assert.equal(range.shotTrace?.hit, true);
  assert.equal(range.shotTrace?.headshot, true);
  assert.equal(range.bots[0].health, 0);

  // 4. Never curves shots outside the fire assist cone.
  const farOffMatch = createMatch(valorantArena());
  for (const bot of farOffMatch.bots.slice(5)) Object.assign(bot, { alive: false, health: 0 });
  equipWeapon(farOffMatch, 1);
  stepMatch(farOffMatch, { ...airborneNearMiss, yaw: 0.9 }, { fire: true, firePressed: true }, { aimAssist: AIM_ASSIST_PRESETS.cinematic });
  assert.equal(farOffMatch.shot.hit, false);
  assert.equal(farOffMatch.bots[4].health, 100);

  // 5. Never curves shots through solid cover.
  const walledMatch = createMatch(valorantArena({ x: 0, y: 2, z: 0, w: 24, h: 4, d: 1 }));
  equipWeapon(walledMatch, 1);
  stepMatch(walledMatch, airborneNearMiss, { fire: true, firePressed: true }, { aimAssist: AIM_ASSIST_PRESETS.lock });
  assert.equal(walledMatch.shot.hit, false);
  assert.equal(walledMatch.bots[4].health, 100);
});

test('mouse 1 fire assist snaps a wide near-miss onto the target head', () => {
  const range = createPracticeRange(arena());
  placePracticeBot(range, { x: 0, y: 0, z: -9, yaw: Math.PI });
  equipWeapon(range, 0);
  stepPracticeRange(range, { x: 0, y: 0, z: 0, yaw: 0.45, pitch: 0, grounded: true, vx: 0, vz: 0, crouched: false },
    { fire: true, firePressed: true }, false,
    { aimAssist: { enabled: true, strength: 1, fov: 25, target: 'head', magnet: true } });
  assert.equal(range.shotTrace?.hit, true);
  assert.equal(range.shotTrace?.headshot, true);
  assert.equal(range.bots[0].health, 0);
});

test('1v5 solo mode removes teammates, splits enemies across tactical lanes, and keeps player unlocked after round end', () => {
  const solo = createMatch(arena({ x: 0, y: 2, z: 0, w: 8, h: 4, d: 1 }), { includeAllies: false });
  assert.equal(solo.bots.length, 5);
  assert.ok(solo.bots.every(bot => bot.team === 1), '1v5 mode should contain zero allied teammates');
  assert.equal(new Set(solo.bots.map(bot => bot.role)).size, 5, 'Each enemy bot should have a distinct tactical role');

  // Step 3 seconds behind cover: enemy bots should fan out laterally across lanes with varied speeds instead of stacking single-file.
  for (let tick = 0; tick < TICK_RATE * 3; tick += 1) {
    stepMatch(solo, player, {}, { playerInvulnerable: true });
  }
  const xs = solo.bots.map(b => b.x);
  const lateralSpread = Math.max(...xs) - Math.min(...xs);
  assert.ok(lateralSpread >= 6.0, `Expected enemies to fan across lanes (spread=${lateralSpread.toFixed(2)}m)`);

  // Eliminate all 5 enemies to trigger round end, then verify weapon switching and shooting stay unlocked (no freeze!).
  for (const bot of solo.bots) Object.assign(bot, { alive: false, health: 0, deathAge: 0 });
  stepMatch(solo, player, {}, { playerInvulnerable: true });
  assert.equal(solo.phase, 'ended');
  assert.equal(solo.winner, 0);

  stepMatch(solo, player, { weapon: 1, fire: true, firePressed: true }, { playerInvulnerable: true });
  assert.equal(solo.weapon, 1, 'Player should still be able to switch weapons after round end');
  assert.ok(solo.shot, 'Player should still be able to fire/swing freely after round end');
  assert.equal(solo.bots[0].deathAge > 0, true, 'Dead bots should finish falling after round end');
});

test('1v5 bots walk to one chosen site, spread across distinct defensive angles, and rotate on site switch', () => {
  const wideFloor = { x: 0, y: -0.5, z: 0, w: 48, h: 1, d: 36 };
  // Mid wall separating player spawn (z = +14) from the two sites (z = -6) so bots set up undisturbed.
  const midWall = { x: 0, y: 2, z: 4, w: 44, h: 4, d: 1 };
  const twoSiteMap = {
    spawn: { x: 0, y: 0, z: 14, yaw: 0, pitch: 0 },
    solids: [wideFloor, midWall],
    sites: [
      { id: 'a', name: 'A Site', x: -14, y: 0, z: -6 },
      { id: 'b', name: 'B Site', x: 14, y: 0, z: -6 },
    ],
    matchSpawns: [
      [-6, -2, 2, 6].map(x => ({ x, y: 0, z: 13 })),
      [-4, -2, 0, 2, 4].map(x => ({ x, y: 0, z: -15, yaw: Math.PI })),
    ],
  };

  const match = createMatch(twoSiteMap, { includeAllies: false, targetSite: 'a' });
  assert.equal(match.sites.length, 2);
  assert.equal(match.activeSite?.id, 'a');
  assert.ok(match.bots.every(bot => bot.siteSpot !== null), 'Every enemy bot should have a site setup spot');

  // Verify the 5 assigned defensive setup spots are well spaced around Site A (no stacking!).
  for (let i = 0; i < match.bots.length; i += 1) {
    const spotA = match.bots[i].siteSpot;
    assert.ok(Math.hypot(spotA.x - match.activeSite.x, spotA.z - match.activeSite.z) <= 15.5,
      `Bot ${i} siteSpot should be inside Site A zone`);
    for (let j = i + 1; j < match.bots.length; j += 1) {
      const spotB = match.bots[j].siteSpot;
      assert.ok(Math.hypot(spotA.x - spotB.x, spotA.z - spotB.z) >= 2.8,
        `Setup spots ${i} and ${j} should not stack on top of each other`);
    }
  }

  // Step 10 seconds: all 5 enemy agents should walk from spawn onto A Site and hold there (not wander to B Site!).
  for (let tick = 0; tick < TICK_RATE * 10; tick += 1) {
    stepMatch(match, twoSiteMap.spawn, {}, { playerInvulnerable: true });
  }
  const siteA = match.sites[0];
  const siteB = match.sites[1];
  for (const bot of match.bots) {
    const distA = Math.hypot(bot.x - siteA.x, bot.z - siteA.z);
    const distB = Math.hypot(bot.x - siteB.x, bot.z - siteB.z);
    assert.ok(distA <= 15.5 && distA < distB,
      `Expected bot ${bot.id} to set up on A Site (distA=${distA.toFixed(1)}m, distB=${distB.toFixed(1)}m)`);
  }

  // Switch target site live mid-round to B Site: all 5 should rotate across to B Site!
  const nextActive = setMatchSite(match, 'b');
  assert.equal(nextActive?.id, 'b');
  for (let tick = 0; tick < TICK_RATE * 14; tick += 1) {
    stepMatch(match, twoSiteMap.spawn, {}, { playerInvulnerable: true });
  }
  for (const bot of match.bots) {
    const distA = Math.hypot(bot.x - siteA.x, bot.z - siteA.z);
    const distB = Math.hypot(bot.x - siteB.x, bot.z - siteB.z);
    assert.ok(distB <= 14.0 && distB < distA,
      `Expected bot ${bot.id} to rotate onto B Site (distA=${distA.toFixed(1)}m, distB=${distB.toFixed(1)}m)`);
  }

  // Auto mode rotates sites cleanly each round, and Roam disables site locking.
  const autoMatch = createMatch(twoSiteMap, { includeAllies: false, targetSite: 'auto' });
  assert.equal(autoMatch.activeSite?.id, 'a');
  resetRound(autoMatch);
  assert.equal(autoMatch.activeSite?.id, 'b');
  resetRound(autoMatch);
  assert.equal(autoMatch.activeSite?.id, 'a');

  setMatchSite(autoMatch, 'roam');
  assert.equal(autoMatch.activeSite, null);
  assert.ok(autoMatch.bots.every(bot => bot.siteSpot === null));
  assert.equal(MAP_SITES['local-haven'].length, 3);
});

test('enemy bots work with one bomb site, with hostage areas and with no site at all', () => {
  const map = {
    spawn: { x: 0, y: 0, z: 14, yaw: 0, pitch: 0 },
    // The wall keeps the player out of sight, so bots go to their places undisturbed.
    solids: [{ x: 0, y: -0.5, z: 0, w: 48, h: 1, d: 36 }, { x: 0, y: 2, z: 4, w: 44, h: 4, d: 1 }],
    matchSpawns: [
      [-6, -2, 2, 6].map(x => ({ x, y: 0, z: 13 })),
      [-4, -2, 0, 2, 4].map(x => ({ x, y: 0, z: -15, yaw: Math.PI })),
    ],
  };
  const play = (course, options) => {
    const match = createMatch(course, { includeAllies: false, ...options });
    const starts = match.bots.map(bot => ({ x: bot.x, z: bot.z }));
    for (let tick = 0; tick < TICK_RATE * 12; tick += 1) stepMatch(match, map.spawn, {}, { playerInvulnerable: true });
    return { match, moved: match.bots.map((bot, i) => Math.hypot(bot.x - starts[i].x, bot.z - starts[i].z)) };
  };

  // Wingman: one site, in every round and whatever site was picked on the last map.
  const single = { ...map, sites: [{ id: 'a', name: 'A Site', x: -14, y: 0, z: -6 }] };
  const wingman = play(single, { targetSite: 'b' }).match;
  assert.deepEqual(wingman.sites.map(site => site.id), ['a']);
  assert.equal(wingman.activeSite.id, 'a');
  assert.ok(wingman.bots.every(bot => bot.siteArrived));
  resetRound(wingman);
  assert.equal(wingman.activeSite.id, 'a');

  // Hostage and arms race maps bring areas to hold instead. They keep their own names.
  const areas = { ...map, objectives: [{ id: 'a', name: 'Hostages (Garage)', kind: 'hostage', x: 14, y: 0, z: -6 },
    { id: 'b', name: 'Middle', kind: 'area', x: -14, y: 0, z: -6 }] };
  const hostage = play(areas, { targetSite: 'auto' }).match;
  assert.deepEqual(hostage.sites.map(site => site.name), ['Hostages (Garage)', 'Middle']);
  assert.ok(hostage.bots.every(bot => bot.siteArrived && bot.x > 0));

  // Bomb sites win over areas, and a map with neither still gets bots that move.
  assert.deepEqual(createMatch({ ...areas, sites: single.sites }, { includeAllies: false }).sites.map(site => site.name), ['A Site']);
  const roam = play(map, { targetSite: 'roam' });
  assert.equal(roam.match.activeSite, null);
  assert.ok(roam.moved.some(distance => distance > 3));
});

test('firearms pierce lined-up bots for double and triple collateral kills (including through walls)', () => {
  // 1. AWP (Operator slot 7) body-shot double collateral in open lane
  const map = valorantArena();
  const match = createMatch(map, { includeAllies: false });
  // Line up 3 enemies directly in front of player (0,0,9) along -Z
  match.bots[0].x = 0; match.bots[0].z = 1;
  match.bots[1].x = 0; match.bots[1].z = -2;
  match.bots[2].x = 0; match.bots[2].z = -5;
  match.bots[3].x = 7; match.bots[3].z = -5;
  match.bots[4].x = -7; match.bots[4].z = -5;
  // Aim at head height (pitch = 0, eyeY = 1.62 hits head zone [1.60..2.02]) with AK-47/Vandal (slot 0)
  stepMatch(match, { ...player, scoped: true, scopeLevel: 1 }, { weapon: 0, fire: true });
  assert.equal(match.shot.hit, true);
  assert.equal(match.shot.collateral, true);
  assert.equal(match.shot.kills, 3, 'single rifle headshot line-up should triple-collat 3 lined-up bots');
  assert.equal(match.playerKills, 3);
  assert.equal(match.lastKills.length, 3);
  assert.equal(match.bots[0].alive, false);
  assert.equal(match.bots[1].alive, false);
  assert.equal(match.bots[2].alive, false);
  assert.ok(match.shot.to[2] <= -4.5, 'tracer should pierce through all 3 collateral victims');
  // As in CS2, a kill the bullet reached through another player shows the penetration (wallbang) mark; the first does not.
  assert.deepEqual(match.lastKills.map(kill => kill.wallbang), [false, true, true]);
  assert.deepEqual([0, 1, 2].map(i => match.bots[i].deathWallbang), [false, true, true]);

  // 2. Sniper (Operator/AWP) body-shot double collateral through a wall (wallbang + collateral!)
  const wall = { x: 0, y: 1.5, z: 4, w: 6, h: 3, d: 0.35 };
  const wbMatch = createMatch(valorantArena(wall), { includeAllies: false });
  wbMatch.bots[0].x = 0; wbMatch.bots[0].z = 0;
  wbMatch.bots[1].x = 0; wbMatch.bots[1].z = -3;
  wbMatch.bots[2].x = 7; wbMatch.bots[2].z = -3;
  wbMatch.bots[3].x = -7; wbMatch.bots[3].z = -3;
  wbMatch.bots[4].x = 7; wbMatch.bots[4].z = -6;
  const chestPitch = Math.atan2(1.25 - 1.62, 10.5);
  stepMatch(wbMatch, { ...player, pitch: chestPitch, scoped: true, scopeLevel: 1 }, { weapon: OPERATOR_SLOT, fire: true });
  assert.equal(wbMatch.shot.hit, true);
  assert.equal(wbMatch.shot.wallbang, true);
  assert.equal(wbMatch.shot.collateral, true);
  assert.equal(wbMatch.shot.victimIds.length, 2, 'sniper wallbang should penetrate both lined-up bots');
  assert.equal(wbMatch.bots[0].alive, false);
  assert.equal(wbMatch.bots[1].alive, false);
  assert.equal(wbMatch.playerKills, 2);
  assert.equal(wbMatch.lastKills.length, 2);
});

test('bots turn smoothly at human speed and respect human reaction windows without insta-locking', () => {
  const match = createMatch(arena(), { includeAllies: false });
  const bot = match.bots[0];
  // Place bot looking directly AWAY from the player (facing -Z while player is at +Z behind them).
  bot.x = 0; bot.z = 0; bot.yaw = 0;
  for (let i = 1; i < match.bots.length; i += 1) {
    match.bots[i].alive = false;
    match.bots[i].health = 0;
  }
  const shooter = { x: 0, y: 0, z: 8, yaw: 0, pitch: Math.atan2(1.15 - 1.62, 8), vx: 0, vz: 0, grounded: true };
  // Shoot bot in the back (body shot so bot survives): yaw must NOT teleport-snap toward shooter!
  stepMatch(match, shooter, { weapon: 0, fire: true }, { playerInvulnerable: true });
  assert.ok(bot.alive && bot.health < 100);
  const deltaFromAway = Math.abs(Math.atan2(Math.sin(bot.yaw - 0), Math.cos(bot.yaw - 0)));
  assert.ok(deltaFromAway < 0.25, `bot should turn smoothly, not insta-snap on damage (delta=${deltaFromAway.toFixed(3)} rad)`);

  // Even when a bot already sees the player, it must not fire within the first 0.34 s (the shortest reaction).
  const duel = createMatch(arena(), { includeAllies: false });
  const enemy = duel.bots[0];
  enemy.x = 0; enemy.z = 0; enemy.yaw = Math.PI; // facing player at z = 8
  for (let i = 1; i < duel.bots.length; i += 1) {
    duel.bots[i].alive = false;
    duel.bots[i].health = 0;
  }
  let firedEarly = false;
  for (let t = 0; t < Math.floor(0.33 * TICK_RATE); t += 1) {
    stepMatch(duel, { x: 0, y: 0, z: 8, yaw: 0, pitch: 0 }, {}, { playerInvulnerable: true });
    if (enemy.shot) firedEarly = true;
  }
  assert.equal(firedEarly, false, 'bot should wait a human reaction window before firing on sight');
});

test('a bot that has only just reacted aims worse than one that has settled, and worse at a strafing runner', () => {
  const match = createMatch(arena(), { includeAllies: false });
  const bot = match.bots[0];
  Object.assign(bot, { targetSince: 100 });
  match.tick = 100 + 30;
  const fresh = botAimPenaltyFor(match, bot, { vx: 0, vz: 0 }, 30);
  match.tick = 100 + 30 + Math.ceil(1.0 * TICK_RATE);
  const settled = botAimPenaltyFor(match, bot, { vx: 0, vz: 0 }, 30);
  const strafing = botAimPenaltyFor(match, bot, { vx: 6, vz: 0 }, 30);
  assert.ok(fresh > settled + 0.05, `fresh ${fresh} settled ${settled}`);
  assert.equal(settled, 0);
  assert.ok(strafing > settled);
});

test('aim assist supports full-screen FOV up to 90 degrees and optional wallbang aimbot', () => {
  // 1. Wide 65-degree off-axis enemy is ignored at 25 deg FOV, but locked cleanly at 90 deg full-screen FOV.
  const openMatch = createMatch(arena(), { includeAllies: false });
  for (let i = 1; i < openMatch.bots.length; i += 1) {
    openMatch.bots[i].alive = false;
    openMatch.bots[i].health = 0;
  }
  openMatch.bots[0].x = 8;
  openMatch.bots[0].z = 5.3; // ~65 deg off forward -Z from player at (0,0,9)
  const narrow = findAimAssistTarget(openMatch, player, { enabled: true, fov: 25, target: 'head', strength: 1 });
  assert.equal(narrow, null);
  const fullScreen = findAimAssistTarget(openMatch, player, { enabled: true, fov: 90, target: 'head', strength: 1 });
  assert.equal(fullScreen?.bot, openMatch.bots[0]);
  assert.equal(fullScreen?.throughWall, false);

  // 2. Wallbang aimbot: enemy behind wall is skipped when wallbang=false, locked & killed when wallbang=true.
  const wall = { x: 0, y: 1.5, z: 4, w: 12, h: 3, d: 0.35 };
  const wbMatch = createMatch(arena(wall), { includeAllies: false });
  for (let i = 1; i < wbMatch.bots.length; i += 1) {
    wbMatch.bots[i].alive = false;
    wbMatch.bots[i].health = 0;
  }
  wbMatch.bots[0].x = 0;
  wbMatch.bots[0].z = -2;
  const offAim = { ...player, yaw: 0.45, pitch: 0.1 }; // ~26 deg off target behind wall
  assert.equal(findAimAssistTarget(wbMatch, offAim, { enabled: true, fov: 90, wallbang: false }), null);
  const locked = findAimAssistTarget(wbMatch, offAim, { enabled: true, fov: 90, wallbang: true, target: 'head' });
  assert.equal(locked?.bot, wbMatch.bots[0]);
  assert.equal(locked?.throughWall, true);

  // Firing with wallbang aimbot + magnet snaps through the wall and scores a real wallbang headshot kill!
  stepMatch(wbMatch, offAim, { weapon: 0, fire: true }, {
    aimAssist: { enabled: true, fov: 90, strength: 1, target: 'head', magnet: true, wallbang: true },
  });
  assert.equal(wbMatch.shot.hit, true);
  assert.equal(wbMatch.shot.wallbang, true);
  assert.equal(wbMatch.shot.headshot, true);
  assert.equal(wbMatch.bots[0].alive, false);
});

test('a pistol round starts everyone on a pistol and refuses other weapons', () => {
  const map = { ...arena(), team: 't', weapons: new Map([[USP_SLOT, {}]]) };
  const match = createMatch(map, { includeAllies: false, pistolRound: true });
  assert.equal(match.pistolRound, true);
  assert.equal(WEAPONS[match.weapon].category, 'Pistol');
  assert.equal(match.primaryWeapon, match.weapon, 'the primary slot holds the pistol too');
  assert.equal(match.botWeaponSlot, USP_SLOT, 'T-side bots carry the USP-S where the map has it');
  assert.equal(equipWeapon(match, 0), false, 'no AK-47');
  assert.equal(equipWeapon(match, AWP_SLOT), false, 'no AWP');
  assert.equal(equipWeapon(match, 1), true);
  assert.equal(match.weapon, 1);
  const knife = WEAPONS.findIndex(weapon => weapon.melee);
  if (knife >= 0) assert.equal(equipWeapon(match, knife), true, 'the knife stays');
  const full = createMatch(arena(), { includeAllies: false });
  assert.equal(Boolean(full.pistolRound), false);
  assert.equal(equipWeapon(full, 0), true);
});

test('every round rolls new bot roles and site setups, and a pinned match seed repeats them', () => {
  const setup = m => m.bots.map(b => `${b.role}@${b.siteSpot ? `${b.siteSpot.x.toFixed(1)},${b.siteSpot.z.toFixed(1)}` : '-'}:${b.startDelayTicks}`).join(' ');
  const a = createMatch(arena(), { includeAllies: false, seed: 11 });
  const b = createMatch(arena(), { includeAllies: false, seed: 11 });
  assert.equal(setup(a), setup(b), 'the same match seed replays the same round');
  const rounds = new Set([setup(a)]);
  for (let i = 0; i < 5; i += 1) { resetRound(a); rounds.add(setup(a)); }
  assert.ok(rounds.size >= 5, `rounds differ (${rounds.size} distinct of 6)`);
  const other = createMatch(arena(), { includeAllies: false, seed: 12 });
  assert.notEqual(setup(other), setup(b), 'another match seed plays differently');
});

// A field of walls for trace tests: thin and thick slabs, pairs that fuse into one wall (gap under 9 cm) and pairs that
// stay two walls, some floating, some on the floor. `query` answers like the collision grid (same objects every time).
function wallField(seed = 1) {
  let state = seed;
  const random = () => ((state = (state * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const solids = [ground];
  for (let i = 0; i < 90; i += 1) {
    const x = (random() - 0.5) * 26, z = (random() - 0.5) * 28, y = random() * 2.4;
    const along = random() < 0.5;
    const thick = 0.02 + random() * random() * 1.6;
    const wall = { x, y, z, w: along ? 0.6 + random() * 4 : thick, h: 0.2 + random() * 2.6, d: along ? thick : 0.6 + random() * 4 };
    solids.push(wall);
    if (random() < 0.3) {
      const gap = random() < 0.5 ? random() * 0.08 : 0.1 + random() * 0.3;
      solids.push(along ? { ...wall, z: wall.z + wall.d + gap } : { ...wall, x: wall.x + wall.w + gap });
    }
  }
  const query = (x, z, radius, low = -Infinity, high = Infinity) => solids.filter(s =>
    Math.abs(x - s.x) <= radius + s.w / 2 && Math.abs(z - s.z) <= radius + s.d / 2 &&
    s.y - s.h / 2 <= high && s.y + s.h / 2 >= low);
  return { solids, query };
}

test('bullet traces that stop at the first wall match a full scan of every wall', () => {
  for (const seed of [1, 2, 3]) {
    const { solids, query } = wallField(seed);
    const scanned = { spawn: player, nearbySolids: query };
    const full = { spawn: player, solids };
    const castScanned = worldCast(scanned), castFull = worldCast(full);
    for (let k = 0; k < 160; k += 1) {
      const pose = { x: (k % 7) - 3, y: (k % 3) * 0.4, z: 9 - (k % 5) * 3, yaw: k * 0.39, pitch: Math.sin(k) * 0.35 };
      for (const range of [8, 80, 140]) {
        assert.deepEqual(traceBulletSurface(scanned, pose, range), traceBulletSurface(full, pose, range), `seed ${seed} ray ${k} range ${range}`);
      }
      const origin = [pose.x, 0.05 + (k % 4) * 0.5, pose.z];
      const length = Math.hypot(1, Math.sin(k * 1.3), Math.cos(k));
      const vector = [1 / length, Math.sin(k * 1.3) / length, Math.cos(k) / length];
      for (const distance of [0.2, 4.4, 6.5]) {
        assert.deepEqual(castScanned(origin, vector, distance), castFull(origin, vector, distance), `seed ${seed} cast ${k}`);
      }
    }
  }
});

test('a first-wall trace keeps scanning until no later slab could fuse into that wall', () => {
  // Two slabs 8 cm apart are one wall. Wherever the scan's query pieces end, even between the slabs, the trace must
  // report the far side of both.
  const near = { x: 3, y: 1.5, z: 0, w: 0.5, h: 3, d: 4 };
  const far = { x: 3.53, y: 1.5, z: 0, w: 0.4, h: 3, d: 4 };
  const solids = [near, far];
  const scanned = { nearbySolids: (x, z, radius) => solids.filter(s => Math.abs(x - s.x) <= radius + s.w / 2 && Math.abs(z - s.z) <= radius + s.d / 2) };
  for (let offset = 0; offset < 2; offset += 0.01) {
    const trace = traceBulletSurface(scanned, { x: offset, y: 0, z: 0, yaw: -Math.PI / 2, pitch: 0 }, 80);
    assert.deepEqual(trace, traceBulletSurface({ solids }, { x: offset, y: 0, z: 0, yaw: -Math.PI / 2, pitch: 0 }, 80));
    assert.ok(Math.abs(trace.impacts[1].pos[0] - 3.73) < 1e-9, `exit hole at the far slab from x ${offset.toFixed(2)}`);
  }
});

test('a later wall the scan already knows does not settle a wall that an unseen slab may still extend', () => {
  // The first query square reaches S2, which the ray only enters at 1.25 m, but not U, which the ray enters within the
  // merge gap of G's exit. G and U are one wall, so the exit hole is U's far side.
  const box = (x0, x1, z0, z1) => ({ x: (x0 + x1) / 2, y: 0, z: (z0 + z1) / 2, w: x1 - x0, h: 2, d: z1 - z0 });
  const solids = [box(0.4, 0.796, 0, 0.7), box(0.862, 1, 0.5, 0.66), box(0.8, 3, 0.75, 3)];
  const nearbySolids = (x, z, r, low, high) => solids.filter(s => Math.abs(s.x - x) <= s.w / 2 + r &&
    Math.abs(s.z - z) <= s.d / 2 + r && s.y + s.h / 2 >= low && s.y - s.h / 2 <= high);
  const pose = { x: 0, y: 0, eyeY: 0, z: 0, yaw: Math.atan2(-0.8, -0.6), pitch: 0 };
  const trace = traceBulletSurface({ nearbySolids }, pose, 20);
  assert.deepEqual(trace, traceBulletSurface({ solids }, pose, 20));
  assert.ok(Math.abs(Math.hypot(...trace.impacts[1].pos) - 1.1) < 1e-9, 'the exit hole is past both slabs of the wall');
});

test('solids that differ only in depth are both tested by a wall scan', () => {
  // Same centre, width and height; only the deeper one reaches the ray.
  const shallow = { x: 0, y: 1.5, z: 3, w: 4, h: 3, d: 0.2 };
  const deep = { x: 0, y: 1.5, z: 3, w: 4, h: 3, d: 2 };
  const pose = { ...player, x: -6, z: 2.5, yaw: -Math.PI / 2, pitch: 0 };
  for (const solids of [[shallow, deep], [deep, shallow]]) {
    const trace = traceBulletSurface({ spawn: player, nearbySolids: () => solids }, pose, 40);
    assert.equal(trace.impacts[0]?.kind, 'wall');
    assert.ok(Math.abs(trace.impacts[0].pos[0] + 2) < 1e-6, 'enters the deep solid at its side');
  }
});

test('wallbangs and collaterals come out the same whether the walls are scanned to the farthest victim or in full', () => {
  for (const seed of [4, 5]) {
    const { solids, query } = wallField(seed);
    for (let k = 0; k < 40; k += 1) {
      const results = [{ spawn: player, nearbySolids: query }, { spawn: player, solids }].map(map => {
        const range = createPracticeRange(map);
        for (let b = 0; b < 4; b += 1) placePracticeBot(range, { x: Math.sin(k + b) * 1.5, y: 0, z: 5 - b * 4.5, yaw: 0 });
        const aim = { ...player, yaw: Math.sin(k * 0.7) * 0.25, pitch: Math.atan2(1.3 - 1.62, 9) + Math.cos(k) * 0.05, grounded: true, vx: 0, vz: 0 };
        stepPracticeRange(range, aim, { fire: true, firePressed: true }, false);
        return [range.shotTrace, range.bots.map(bot => bot.health)];
      });
      assert.deepEqual(results[0], results[1], `seed ${seed} shot ${k}`);
    }
  }
});

test('a new match on the same course reuses its navigation, restored to the graph as built', () => {
  const map = arena({ x: 0, y: 1.5, z: 0, w: 8, h: 3, d: 0.4 });
  const first = createMatch(map, { includeAllies: false, seed: 3 });
  const built = first.nav.nodes.map(node => [...node.edges]);
  const node = first.nav.nodes.find(candidate => candidate.edges.length > 1);
  node.edges = node.edges.slice(1);
  first.nav.edgeFailures = new Map([['0:1', 2]]);
  for (let i = 0; i < 3 * TICK_RATE; i += 1) stepMatch(first, player);

  const second = createMatch(map, { includeAllies: false, seed: 3 });
  assert.equal(second.nav, first.nav);
  assert.deepEqual(second.nav.nodes.map(n => n.edges), built);
  assert.equal(second.nav.edgeFailures, undefined);
  // It plays exactly like a match on a freshly built graph.
  const fresh = createMatch(arena({ x: 0, y: 1.5, z: 0, w: 8, h: 3, d: 0.4 }), { includeAllies: false, seed: 3 });
  assert.notEqual(fresh.nav, second.nav);
  for (let i = 0; i < 4 * TICK_RATE; i += 1) {
    stepMatch(second, player);
    stepMatch(fresh, player);
    assert.deepEqual(matchSnapshot(second), matchSnapshot(fresh), `tick ${i}`);
  }
  // Anything the build reads changing (here a spawn) builds afresh.
  map.matchSpawns[1][0] = { x: 1, y: 0, z: -9, yaw: Math.PI };
  assert.notEqual(createMatch(map, { includeAllies: false }).nav, first.nav);
});

test('a reused navigation walks its spans afresh against the props as the new match finds them', () => {
  const floor = { x: 0, y: -0.5, z: 0, w: 14, h: 1, d: 14 };
  let door = null;
  const map = {
    spawn: { x: 0, y: 0, z: 0 }, solids: [floor],
    matchSpawns: [-4, 4].map(z => (z < 0 ? [-4, -2, 2, 4] : [-4, -2, 0, 2, 4]).map(x => ({ x, y: 0, z }))),
    nearbySolids: () => (door ? [floor, door] : [floor]),
  };
  const first = createMatch(map, { includeAllies: false });
  const a = first.nav.nodes[0], b = a.edges[0];
  // A prop closes across the span during the first match, then the session resets it open.
  door = { x: (a.x + b.x) / 2, y: 1, z: (a.z + b.z) / 2, w: 0.6, h: 2, d: 0.6 };
  assert.equal(first.nav.travel(a, b), false);
  door = null;
  const second = createMatch(map, { includeAllies: false });
  assert.equal(second.nav, first.nav);
  assert.equal(second.nav.travel(a, b), true);
});

test('each side of a course keeps its own navigation across new team views', () => {
  const t = [-6, -3, 0, 3, 6].map(x => ({ x, y: 0, z: 8, yaw: 0 }));
  const ct = [-6, -3, 0, 3, 6].map(x => ({ x, y: 0, z: -9, yaw: Math.PI }));
  const course = { spawn: player, solids: [ground], checkpoints: [], teamSpawns: { t, ct } };
  const navOf = side => createMatch(selectCourseTeam(course, side), { includeAllies: true }).nav;
  const ctNav = navOf('ct');
  const tNav = navOf('t');
  assert.notEqual(tNav, ctNav);
  assert.equal(navOf('ct'), ctNav);
  assert.equal(navOf('t'), tNav);
});

test('a practice bot traces its sight line at 16 Hz but never fires on a stale sighting', () => {
  const wall = { x: 2.5, y: 1.5, z: 0, w: 3, h: 3, d: 0.4 };
  const range = createPracticeRange({ spawn: player, solids: [ground, wall] });
  assert.equal(placePracticeBot(range, { x: 0, y: 0, z: -3, yaw: 0 }), true);
  const open = { ...player, x: 0, z: 5, grounded: true, vx: 0, vz: 0 };
  const shots = [];
  for (let i = 0; i < 3 * TICK_RATE; i += 1) {
    range.botTracers.length = 0;
    stepPracticeRange(range, open, {}, true, { playerInvulnerable: true });
    shots.push(...range.botTracers);
  }
  assert.ok(shots.length > 0, 'the bot sees and fires at the runner in the open');
  const struck = shots.flatMap(shot => shot.impacts).filter(hit => hit.kind === 'flesh' || hit.kind === 'headshot');
  assert.ok(struck.length > 0 && struck.every(hit => hit.player), 'a hit on the player says so');
  // Step behind the wall: every later shot needs a fresh clear sight line, so the bot holds fire.
  const hidden = { ...open, x: 3, z: 3 };
  const fired = [];
  for (let i = 0; i < 3 * TICK_RATE; i += 1) {
    range.botTracers.length = 0;
    stepPracticeRange(range, hidden, {}, true, { playerInvulnerable: true });
    fired.push(...range.botTracers);
  }
  assert.equal(fired.length, 0);
  assert.equal(range.bots[0].practiceSeenAt, null);
});
