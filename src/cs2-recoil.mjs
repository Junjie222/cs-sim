// Recoil: the kicks every weapon has in store, and how they push the aim and the picture during a spray.
import { CS2_RECOIL_DATA } from './cs2-recoil-data.mjs';

const f32 = Math.fround;
const RAD = Math.PI / 180;

const KICKS = 64;
const SOFT_START = [0.75, 0.8125, 0.875, 0.9375];
const FOLLOW = f32(0.55);

const MODULUS = 2147483647;
const DECK_SIZE = 32;
const TO_SHARE = 1 / MODULUS;
const SHARE_LIMIT = 1 - 1.2e-7;
const SHARE_TOP = f32(SHARE_LIMIT);

const STEP = 1 / 64;
// A little less than a step, so that a sum of short ticks that lands just below one still counts as one.
const STEP_REACHED = STEP - 1e-9;
const PULL_BACK = 18 / 64;
const KEEP_POSITION = Math.exp(-8 / 64);
const KEEP_SPEED = Math.exp(-4.5 / 64);
const KEEP_SHAKE = Math.exp(-18 / 64);
const KEEP_INDEX = Math.exp((-1 / 64) * Math.LN10 * 2);

const SHAKE_PER_KICK = 0.055;
const AIM_SCALE = 2;
const PICTURE_SHARE = 0.45;

const FIRST_RANDOM = 0x2545f491;

// The tables start empty and are filled when a weapon is first asked for them.
const weapons = new Map(Object.entries(CS2_RECOIL_DATA).map(([name, [seed, fullAuto, interval, first, second]]) => [
  name,
  { seed, fullAuto, pause: 1.1 * interval, modes: [first, second], tables: [null, null] },
]));

/** A seeded source of random numbers; the function it returns gives one between `low` and `high`. */
function seededRandom(seed) {
  let running = Math.max(1, Math.abs(seed));
  const advance = () => (running = (running * 16807) % MODULUS);

  for (let i = 0; i < 8; i++) advance();
  const deck = new Array(DECK_SIZE).fill(0);
  for (let place = DECK_SIZE - 1; place >= 0; place--) deck[place] = advance();
  let card = deck[0];

  return (low, high) => {
    // The card in hand picks the place; its top five bits are the place's number.
    const place = card >>> 26;
    card = deck[place];
    deck[place] = advance();
    let share = f32(card * TO_SHARE);
    if (share > SHARE_LIMIT) share = SHARE_TOP;
    return f32(f32(share * f32(high - low)) + low);
  };
}

function buildTable({ seed, fullAuto, modes }, mode) {
  const [size, sizeVariation, angle, angleVariation] = modes[mode].map(f32);
  const between = seededRandom(seed);
  const table = [];
  let lastAngle = 0;
  let lastSize = 0;

  for (let shot = 0; shot < KICKS; shot++) {
    // Both numbers are drawn every time, or a weapon without variation would shift all that follow.
    let kickAngle = f32(angle + between(-angleVariation, angleVariation));
    let kickSize = f32(size + between(-sizeVariation, sizeVariation));

    if (fullAuto) {
      if (shot > 0) {
        kickAngle = f32(lastAngle + f32(f32(kickAngle - lastAngle) * FOLLOW));
        kickSize = f32(lastSize + f32(f32(kickSize - lastSize) * FOLLOW));
      }
      if (shot < SOFT_START.length) kickSize = f32(kickSize * SOFT_START[shot]);
      lastAngle = kickAngle;
      lastSize = kickSize;
    }
    table.push([kickAngle, kickSize]);
  }
  return table;
}

function tableOf(weapon, mode) {
  return (weapon.tables[mode] ??= buildTable(weapon, mode));
}

/** The 64 kicks of a weapon as `[angle in degrees, size]`; any truthy `mode` is the second one. `null` if unknown. */
export function cs2RecoilTable(name, mode = 0) {
  const weapon = weapons.get(name);
  return weapon ? tableOf(weapon, mode ? 1 : 0) : null;
}

/** Whether there are recoil numbers for a weapon. */
export function hasCs2Recoil(name) {
  return weapons.has(name);
}

/** The recoil state of a freshly taken gun: plain numbers, angles in degrees, pitch below zero is up. */
export function createCs2Recoil(name) {
  return {
    name,
    index: 0,
    velPitch: 0,
    velYaw: 0,
    posPitch: 0,
    posYaw: 0,
    shakePitch: 0,
    shakeYaw: 0,
    sinceShot: Infinity,
    rest: 0,
    random: FIRST_RANDOM,
  };
}

/** Which of the 64 kicks the next shot takes: along the table for full auto, any of them for the others. */
function nextKick(state, weapon) {
  if (weapon.fullAuto) return Math.min(Math.floor(state.index), KICKS - 1);
  let bits = state.random;
  bits ^= bits << 13;
  bits ^= bits >>> 17;
  bits ^= bits << 5;
  state.random = bits;
  return bits & (KICKS - 1);
}

function kick(state, weapon, mode) {
  const [degrees, size] = tableOf(weapon, mode)[nextKick(state, weapon)];
  const angle = degrees * RAD;
  const up = -Math.cos(angle) * size;
  const side = -Math.sin(angle) * size;
  state.velPitch += up;
  state.velYaw += side;
  state.shakePitch += SHAKE_PER_KICK * up;
  state.shakeYaw += SHAKE_PER_KICK * side;
  state.index += 1;
  state.sinceShot = 0;
}

function settle(state, pause) {
  // The aim falls back to the middle: a share of the way, then a fixed length, never past it.
  let pitch = state.posPitch * KEEP_POSITION;
  let yaw = state.posYaw * KEEP_POSITION;
  const length = Math.hypot(pitch, yaw);
  if (length > PULL_BACK) {
    const keep = 1 - PULL_BACK / length;
    pitch *= keep;
    yaw *= keep;
  } else {
    pitch = 0;
    yaw = 0;
  }

  // Half the step is moved with the speed before it is slowed, half with the speed after.
  pitch += state.velPitch * STEP * 0.5;
  yaw += state.velYaw * STEP * 0.5;
  state.velPitch *= KEEP_SPEED;
  state.velYaw *= KEEP_SPEED;
  state.posPitch = pitch + state.velPitch * STEP * 0.5;
  state.posYaw = yaw + state.velYaw * STEP * 0.5;

  state.shakePitch *= KEEP_SHAKE;
  state.shakeYaw *= KEEP_SHAKE;

  // With some weapons this already starts between two shots of a held trigger; that is meant to be so.
  state.sinceShot += STEP;
  if (state.index > 0 && state.sinceShot > pause) state.index *= KEEP_INDEX;
}

/**
 * Moves the recoil on by `seconds`, after the shot if one is `fired` now; `alt` is the weapon's second mode.
 * Changes and returns `state`. The rule has its own fixed step, so the length of a tick does not alter it.
 */
export function stepCs2Recoil(state, fired, seconds, alt = false) {
  const weapon = weapons.get(state.name);
  if (!weapon) return state;

  if (fired) kick(state, weapon, alt ? 1 : 0);
  state.rest += seconds;
  while (state.rest >= STEP_REACHED) {
    settle(state, weapon.pause);
    state.rest -= STEP;
  }
  return state;
}

/** How far bullets leave off the view, in radians: pitch above zero is up, yaw above zero is left. */
export function cs2AimOffset(state) {
  return {
    pitch: -state.posPitch * AIM_SCALE * RAD,
    yaw: state.posYaw * AIM_SCALE * RAD,
  };
}

/** How far the picture turns, in radians, with the same signs: part of the aim's way plus the shake. */
export function cs2CameraOffset(state) {
  return {
    pitch: -(state.posPitch * AIM_SCALE * PICTURE_SHARE + state.shakePitch) * RAD,
    yaw: (state.posYaw * AIM_SCALE * PICTURE_SHARE + state.shakeYaw) * RAD,
  };
}
