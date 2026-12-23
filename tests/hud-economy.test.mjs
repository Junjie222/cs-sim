import assert from 'node:assert/strict';
import test from 'node:test';
import { createHudEconomy, earn, setMoney, settleRound, spend, startEconomy } from '../src/hud-economy.mjs';
import { roundEndPayout } from '../src/scaleform-hud.mjs';

test('Practice starts from the setting, counts kills and lets the player buy for free', () => {
  const economy = createHudEconomy();
  startEconomy(economy, { practiceMoney: 4300 });
  assert.equal(economy.money, 4300);
  assert.equal(spend(economy, 2700), 0);
  assert.equal(economy.money, 4300);
  assert.equal(earn(economy, 300), 300);
  assert.equal(economy.money, 4600);
  assert.equal(setMoney(economy, 800), -3800, 'typing an amount moves the counter to it');
  startEconomy(economy, { practiceMoney: 4300 });
  assert.equal(economy.money, 4300, 'and the next session starts from the setting again');
});

test('a match has its own money: buying costs, a kill pays and the total stays within the game\'s limits', () => {
  const economy = createHudEconomy();
  startEconomy(economy, { match: { round: 1, winner: null }, practiceMoney: 50 });
  assert.equal(economy.money, 10000);
  assert.equal(spend(economy, 2700), -2700);
  assert.equal(spend(economy, 0), 0);
  assert.equal(earn(economy, 20000), 8700);
  assert.equal(economy.money, 16000);
  startEconomy(economy, { match: { round: 1, winner: null }, pistolRound: true });
  assert.equal(economy.money, 800);
  assert.equal(spend(economy, 5000), -800);
});

test('a decided round pays once, however often it is looked at, and losses in a row pay more', () => {
  const economy = createHudEconomy();
  const match = { round: 1, winner: null };
  startEconomy(economy, { match, pistolRound: true });
  assert.equal(settleRound(economy, match), 0);
  match.winner = 1;
  assert.equal(settleRound(economy, match), roundEndPayout(false, 0));
  assert.equal(settleRound(economy, match), 0);
  Object.assign(match, { round: 2, winner: null });
  assert.equal(settleRound(economy, match), 0);
  match.winner = 1;
  assert.equal(settleRound(economy, match), roundEndPayout(false, 1));
  Object.assign(match, { round: 3, winner: 0 });
  assert.equal(settleRound(economy, match), roundEndPayout(true, 2));
  assert.equal(economy.lossStreak, 0);
  assert.equal(settleRound(economy, null), 0);
});
