import assert from 'node:assert/strict';
import test from 'node:test';
import { STAND_HEIGHT } from '../src/movement.mjs';
import { grenadeBotKills } from '../src/match.mjs';

const enemy = (over = {}) => ({ id: 7, team: 1, alive: true, health: 100, x: 0, y: 0, z: 0, crouched: false, ...over });
const state = bots => ({ bots, playerKills: 0 });
// A grenade that moved this tick from `from` to its current position.
const flight = (from, to, over = {}) => ({ id: 1, slot: 99, age: 0.4, ...to, prev: from, ...over });

test('a smoke grenade that flies into an enemy kills it outright, once, with a kill-feed event', () => {
  const bot = enemy();
  const world = state([bot]);
  const grenade = flight({ x: 0, y: 1.65, z: 1 }, { x: 0, y: 1.65, z: -1 }, { vx: 0, vy: 0, vz: -10 });
  const kills = grenadeBotKills(world, grenade);
  assert.equal(kills.length, 1);
  assert.deepEqual({ alive: bot.alive, health: bot.health }, { alive: false, health: 0 });
  assert.equal(kills[0].victimId, 7);
  assert.equal(kills[0].weapon, 99);
  assert.equal(kills[0].hitZone, 'head', 'it struck the top of the hull');
  assert.equal(world.playerKills, 1);
  assert.ok(Number.isFinite(bot.deathYaw) && bot.deathPoint, 'the corpse falls along the throw');
  assert.deepEqual(grenadeBotKills(world, grenade), [], 'a dead bot is not killed again');
});

test('a grenade that passes beside, over or before reaching an enemy, or hits a teammate, kills no one', () => {
  const bot = enemy();
  const misses = [
    flight({ x: 1.2, y: 1, z: 1 }, { x: 1.2, y: 1, z: -1 }),                           // beside
    flight({ x: 0, y: STAND_HEIGHT + 0.3, z: 1 }, { x: 0, y: STAND_HEIGHT + 0.3, z: -1 }), // over the head
    flight({ x: 0, y: 1, z: 3 }, { x: 0, y: 1, z: 1.2 }),                               // not there yet
    flight({ x: 0, y: 1, z: 1 }, { x: 0, y: 1, z: -1 }, { restedAt: 0.2 }),              // already lying on the floor
  ];
  for (const grenade of misses) assert.deepEqual(grenadeBotKills(state([bot]), grenade), []);
  const mate = enemy({ team: 0 });
  assert.deepEqual(grenadeBotKills(state([mate]), flight({ x: 0, y: 1, z: 1 }, { x: 0, y: 1, z: -1 })), []);
  assert.equal(bot.alive && mate.alive, true);
});

test('a crouched enemy is only hit below crouch height', () => {
  const bot = enemy({ crouched: true });
  assert.deepEqual(grenadeBotKills(state([bot]), flight({ x: 0, y: 1.5, z: 1 }, { x: 0, y: 1.5, z: -1 })), []);
  assert.equal(grenadeBotKills(state([bot]), flight({ x: 0, y: 0.6, z: 1 }, { x: 0, y: 0.6, z: -1 })).length, 1);
});
