// The money on the live HUD. It belongs to the session: it starts from the round type in a match or from the "Money" setting
// in Practice, and never writes that setting.

import { roundEndPayout } from './scaleform-hud.mjs';

export const MAX_MONEY = 16000;
const START_MONEY = Object.freeze({ pistol: 800, full: 10000 });
const clampMoney = value => Math.max(0, Math.min(MAX_MONEY, Math.round(Number(value) || 0)));

export function createHudEconomy() {
  return { money: 0, inMatch: false, lossStreak: 0, paidRound: 0 };
}

/** A new session or map: a match starts with the round's money, Practice with the amount the player set. */
export function startEconomy(economy, { match = null, pistolRound = false, practiceMoney = 0 } = {}) {
  economy.inMatch = Boolean(match);
  economy.money = match ? START_MONEY[pistolRound ? 'pistol' : 'full'] : clampMoney(practiceMoney);
  economy.lossStreak = 0;
  // A round that has already been decided when the session starts is not paid again.
  economy.paidRound = match && match.winner !== null ? match.round : 0;
}

/** The player typed a new amount in the settings. */
export function setMoney(economy, amount) {
  const before = economy.money;
  economy.money = clampMoney(amount);
  return economy.money - before;
}

export const earn = (economy, amount) => setMoney(economy, economy.money + amount);

/** Buying costs money in a match only: Practice has no rounds to earn it back. Returns what the counter moved by. */
export function spend(economy, price) {
  return economy.inMatch && price > 0 ? setMoney(economy, economy.money - price) : 0;
}

/** Pays a decided round once. Call it after every simulated tick; returns what was paid, or 0. */
export function settleRound(economy, match) {
  if (!match || match.winner === null || economy.paidRound === match.round) return 0;
  economy.paidRound = match.round;
  const won = match.winner === 0;
  const paid = earn(economy, roundEndPayout(won, economy.lossStreak));
  economy.lossStreak = won ? 0 : Math.min(4, economy.lossStreak + 1);
  return paid;
}
