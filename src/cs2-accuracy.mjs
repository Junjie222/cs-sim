// How far off the aim a bullet may land. All amounts are tangents: the miss at distance 1.
// Table pairs are read as [first mode, second mode]; only the recovery pairs are [early in a spray, late in a spray].
import { CS2_WEAPON_DATA } from './cs2-weapon-data.mjs';
import { SOURCE_UNITS_PER_METER } from './movement.mjs';

// Shares of a gun's top speed: below the first moving is free, from the second on it costs everything.
const FREE_SPEED = 0.34;
const FULL_SPEED = 0.95;
const RUN_CURVE = 0.25;

// Speed up or down (units a second) at which being in the air costs exactly `jumpInitial`, as its square root.
const JUMP_ROOT = Math.sqrt(301.993377);
const AIR_RECOVERY_FACTOR = 4;

// The spray counter starts to run down once the trigger rests for this many shot intervals.
const SPRAY_PAUSE = 1.1;
const SPRAY_END = 0.001;

const inAir = (pose) => pose.grounded === false && !pose.ladder;

/** A fresh state: no gun in the hands, nothing fired. Plain data, so it can be cloned and compared. */
export function createAccuracy() {
  return {
    name: null,
    value: 0,
    index: 0,
    penalty: 0,
    mode: 0,
    sinceShot: Infinity,
    airborne: false,
    fallSpeed: 0,
  };
}

/** What the gun has in this pose once everything has settled. */
function settledInaccuracy(data, column, pose) {
  if (pose.ladder) return data.stand[column] + data.ladder[column];
  if (inAir(pose)) return data.stand[column] + data.jump[column];
  return pose.crouched ? data.crouch[column] : data.stand[column];
}

/** Seconds until a tenth of the extra inaccuracy is left. */
function recoveryTime(data, index, pose) {
  if (pose.ladder) return data.recoverStand[0];
  if (inAir(pose)) return AIR_RECOVERY_FACTOR * data.recoverCrouch[0];

  const times = pose.crouched ? data.recoverCrouch : data.recoverStand;
  const from = data.recoverShots[0];
  const to = data.recoverShots[1];
  const shots = Math.floor(index);
  if (to <= from || shots >= to) return times[1];
  if (shots <= from) return times[0];
  return times[0] + (times[1] - times[0]) * (shots - from) / (to - from);
}

/** What moving and being in the air add right now. `data` is the weapon's row in the table. */
export function movementInaccuracy(data, mode, pose) {
  const column = mode ? 1 : 0;
  const { vx = 0, vy = 0, vz = 0 } = pose;

  // A crouched player moves at exactly the free speed, and the curve makes much of the smallest excess: so the speed is compared in
  // metres, as movement.mjs works it out, and not as a share.
  const topSpeed = data.speed[column] / SOURCE_UNITS_PER_METER;
  const tooFast = Math.hypot(vx, vz) - topSpeed * FREE_SPEED;
  let cost = Math.min(1, Math.max(0, tooFast / (topSpeed * (FULL_SPEED - FREE_SPEED))));
  // Running loses most of its accuracy right after the free part, walking loses it evenly.
  if (!pose.walking) cost = Math.pow(cost, RUN_CURVE);
  const moving = cost * data.move[column];
  if (!inAir(pose)) return moving;

  const { jumpInitial, jumpApex } = data;
  const root = Math.sqrt(Math.abs(vy) * SOURCE_UNITS_PER_METER);
  const jumping = jumpApex + (jumpInitial - jumpApex) * (root - JUMP_ROOT / 4) / (JUMP_ROOT * 3 / 4);
  // The lower limit is applied last: it wins where a gun's two limits cross.
  return moving + Math.max(jumpApex, Math.min(2 * jumpInitial, jumping));
}

/**
 * One game tick with gun `name` in the hands. Changes `state` and returns its new `value`.
 * Speeds in `pose` are metres a second.
 */
export function stepAccuracy(state, name, mode, pose, seconds, { reloading = false } = {}) {
  const data = CS2_WEAPON_DATA[name];
  if (!data) {
    if (state.name !== null) Object.assign(state, createAccuracy());
    return 0;
  }

  const column = mode ? 1 : 0;
  const settled = settledInaccuracy(data, column, pose);
  if (state.name !== name) {
    Object.assign(state, createAccuracy());
    state.name = name;
    state.penalty = settled;
  }
  state.mode = column;
  if (reloading) state.index = 0;

  // On a ladder a player is not in the air, but has not come down on the ground either.
  const airborne = inAir(pose);
  if (state.airborne && !airborne && pose.grounded) state.penalty += data.land[column] * state.fallSpeed;
  state.airborne = airborne;
  state.fallSpeed = airborne ? Math.max(0, -(pose.vy ?? 0)) * SOURCE_UNITS_PER_METER : 0;

  // A worse stance counts at once, a better one is reached little by little.
  const extra = state.penalty - settled;
  const recovery = recoveryTime(data, state.index, pose);
  if (extra <= 0 || recovery <= 0) state.penalty = settled;
  else state.penalty = settled + extra * Math.exp(-seconds * Math.LN10 / recovery);

  // This comes after the recovery, which still goes by the spray as it was when the tick began.
  state.sinceShot += seconds;
  if (state.index > 0 && state.sinceShot > SPRAY_PAUSE * data.cycle[0]) {
    state.index *= Math.exp(-seconds * Math.LN10 * 2);
    if (state.index < SPRAY_END) state.index = 0;
  }

  state.value = Math.min(1, state.penalty + movementInaccuracy(data, column, pose));
  return state.value;
}

/** Adds the shot that just left the gun. It shows in `value` from the next tick on. */
export function accuracyShot(state) {
  const data = CS2_WEAPON_DATA[state.name];
  if (!data) return;
  state.penalty = Math.min(1, state.penalty + data.fire[state.mode]);
  state.index += 1;
  state.sinceShot = 0;
}

/** How often the random number is squared to push a shot outwards; 0 leaves it as it is. */
function outwardSquarings(name, column, index) {
  if (name === 'R8 Revolver') return column;
  // The first shots of this gun land near the edge, each one less so than the shot before.
  if (name === 'Negev') return index < 3 ? 3 - index : 0;
  return 0;
}

/** Turns a random number into the share of the largest miss. */
function farShare(number, squarings) {
  if (squarings === 0) return number;
  let power = number;
  // Squared step by step: Math.pow can differ in the last digit.
  for (let i = 0; i < squarings; i += 1) power *= power;
  return 1 - power;
}

/**
 * Where the pellets of one shot go: one `[right, up]` per pellet, as tangents.
 * `random` gives numbers from 0 up to 1. It is called twice for the shot and twice for each pellet, always the
 * direction first, so the same numbers give the same shot. `index` is the whole number of shots before this one.
 */
export function shotOffsets(name, mode, inaccuracy, random, index = Infinity) {
  const data = CS2_WEAPON_DATA[name];
  if (!data) return [];

  const column = mode ? 1 : 0;
  const squarings = outwardSquarings(name, column, index);
  const spread = data.spread[column];

  const direction = random() * Math.PI * 2;
  const distance = farShare(random(), squarings) * inaccuracy;
  const sharedRight = Math.cos(direction) * distance;
  const sharedUp = Math.sin(direction) * distance;

  const offsets = [];
  for (let pellet = 0; pellet < data.pellets; pellet += 1) {
    const turn = random() * Math.PI * 2;
    const reach = farShare(random(), squarings) * spread;
    offsets.push([sharedRight + Math.cos(turn) * reach, sharedUp + Math.sin(turn) * reach]);
  }
  return offsets;
}

/** Random numbers for one shot (mulberry32): the same seed and shot number always give the same bullets, and no two shots repeat. */
export function shotRandom(seed, serial) {
  let state = Math.imul(seed ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(serial + 1, 0xc2b2ae35);
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The yaw and pitch of an aim moved by [right, up] tangents. */
export function offsetAim(yaw, pitch, right, up) {
  const sinYaw = Math.sin(yaw), cosYaw = Math.cos(yaw), sinPitch = Math.sin(pitch), cosPitch = Math.cos(pitch);
  const x = -sinYaw * cosPitch + cosYaw * right + sinYaw * sinPitch * up;
  const y = sinPitch + cosPitch * up;
  const z = -cosYaw * cosPitch - sinYaw * right + cosYaw * sinPitch * up;
  return { yaw: Math.atan2(-x, -z), pitch: Math.max(-1.53, Math.min(1.53, Math.atan2(y, Math.hypot(x, z)))) };
}

/** What a scope's blurred lines show: the error on top of the scope's own when standing still, so a steady scope is sharp. */
export const scopeError = (name, inaccuracy) => Math.max(0, inaccuracy - (CS2_WEAPON_DATA[name]?.stand[1] ?? 0));

/** The gun's own spread in `mode`, 0 for a weapon without CS2 numbers. */
export const weaponSpread = (name, mode = 0) => CS2_WEAPON_DATA[name]?.spread[mode] ?? 0;
