import assert from 'node:assert/strict';
import test from 'node:test';
import { clearLives, createMatchStats, damagePerRound, headshotShare, PLAYER, recordDamage, statsFor } from '../src/match-stats.mjs';
import { scoreboardModel } from '../src/scoreboard-hud.mjs';

test('damage counts up to the victim\'s health, and the kill goes to who took the last of it', () => {
  const stats = createMatchStats();
  recordDamage(stats, { attacker: PLAYER, victim: 3, damage: 27, health: 100 });
  recordDamage(stats, { attacker: PLAYER, victim: 3, damage: 110, health: 73, headshot: true, killed: true });
  assert.deepEqual(statsFor(stats, PLAYER), { kills: 1, deaths: 0, assists: 0, headshots: 1, damage: 100 });
  assert.equal(statsFor(stats, 3).deaths, 1);
  assert.deepEqual(statsFor(stats, 9), { kills: 0, deaths: 0, assists: 0, headshots: 0, damage: 0 });
  recordDamage(undefined, { attacker: 1, victim: 2, damage: 5, health: 5 });
});

test('an assist needs more than 40 damage in the same life, from a teammate', () => {
  const stats = createMatchStats();
  const teammates = id => id !== 7;
  recordDamage(stats, { attacker: 1, victim: 5, damage: 41, health: 100 });
  recordDamage(stats, { attacker: 2, victim: 5, damage: 40, health: 59 });
  recordDamage(stats, { attacker: PLAYER, victim: 5, damage: 19, health: 19, killed: true, teammates });
  assert.equal(statsFor(stats, 1).assists, 1);
  assert.equal(statsFor(stats, 2).assists, 0);
  // Damage from before the round ended earns nothing in the next one.
  recordDamage(stats, { attacker: 1, victim: 5, damage: 80, health: 100 });
  clearLives(stats);
  recordDamage(stats, { attacker: PLAYER, victim: 5, damage: 100, health: 100, killed: true, teammates });
  recordDamage(stats, { attacker: 7, victim: 6, damage: 90, health: 100 });
  recordDamage(stats, { attacker: PLAYER, victim: 6, damage: 90, health: 10, killed: true, teammates });
  assert.equal(statsFor(stats, 1).assists, 1);
  assert.equal(statsFor(stats, 7).assists, 0);
  assert.equal(statsFor(stats, 1).damage, 121);
});

test('shares and averages survive having nothing to divide by', () => {
  assert.equal(headshotShare({ kills: 0, headshots: 0 }), 0);
  assert.equal(headshotShare({ kills: 3, headshots: 2 }), 67);
  assert.equal(damagePerRound({ damage: 250 }, 3), 83);
  assert.equal(damagePerRound({ damage: 250 }, 0), 0);
});

test('the board has both real teams, the counter-terrorists first and the best player on top', () => {
  const stats = createMatchStats();
  recordDamage(stats, { attacker: PLAYER, victim: 1, damage: 100, health: 100, killed: true, headshot: true });
  recordDamage(stats, { attacker: 2, victim: PLAYER, damage: 60, health: 100 });
  const bots = [{ id: 0, team: 1, alive: true }, { id: 1, team: 1, alive: false }, { id: 2, team: 1, alive: true }, { id: 3, team: 0, alive: true }];
  const match = { stats, bots, health: 40, score: [2, 1], round: 4 };
  const board = scoreboardModel(match, { team: 't', ownName: 'me', nameFor: id => `bot${id}`, title: 'Mirage' });
  assert.equal(board.title, 'Mirage');
  assert.equal(board.round, 'Round 4');
  assert.deepEqual(board.sides.map(side => [side.team, side.score]), [['ct', 1], ['t', 2]]);
  assert.deepEqual(board.sides[0].rows.map(row => row.name), ['bot2', 'bot0', 'bot1']);
  const own = board.sides[1].rows[0];
  assert.deepEqual({ ...own }, { name: 'me', own: true, alive: true, kills: 1, deaths: 0, assists: 0, headshots: 100, damage: 100, adr: 25 });
  assert.equal(board.sides[0].rows.find(row => row.name === 'bot1').alive, false);
  assert.deepEqual(scoreboardModel(match, { team: 'ct' }).sides.map(side => side.team), ['ct', 't']);
});

test('Practice has no score and no rounds to average over', () => {
  const board = scoreboardModel({ practice: true, stats: createMatchStats(), bots: [{ id: 0, team: 1, alive: true }], health: 100 }, { team: 'ct' });
  assert.equal(board.round, 'Practice');
  assert.deepEqual(board.sides.map(side => side.score), [null, null]);
  assert.equal(board.sides[0].rows[0].adr, null);
  const alone = scoreboardModel({ practice: true, stats: createMatchStats(), bots: [], health: 100 }, { team: 't' });
  assert.deepEqual(alone.sides.map(side => side.team), ['t'], 'no empty side');
});
