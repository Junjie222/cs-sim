/**
 * The sprites of grenades at one moment: flames, an HE's fireball, dust and debris, a flashbang's light, a popping smoke. Which
 * there are and where follows from the timeline (utility.mjs) and the time alone, so any moment of a take can be drawn on its
 * own. The pictures, sizes, colours and lives are from the game's own particle files (particles/inferno_fx, explosions_fx,
 * weapons/cs_weapon_fx), which keep many more of them alive at once.
 */
import { weaponFor } from './match.mjs';
import { decoyShots, effectsAt, fireFlames, fireSeconds, seeded, smokeFill, DECOY_LIFE, FIRE_RADIUS, INCENDIARY } from './utility.mjs';
import { smokeFront, smokeThin } from './utility-smoke.mjs';
import { SPRITE_FRAMES as FRAMES, SPRITES } from './utility-sprites.mjs';

export const MAX_SPRITES = 768;
/** Numbers for each sprite: x, y, z, half size | first cell, second cell, blend, turn | red, green, blue, alpha | added light (0 covers, 1 only adds), look, lie, heat. */
export const SPRITE_FLOATS = 16;
/** Looks: the picture as it is, lit by the map's sun and sky, or an explosion's smoke with the fire inside it (`heat`). */
export const RAW = 0, LIT = 1, BLAST = 2;
/** How it lies: facing the camera, or flat on the floor. */
const UPRIGHT = 0, FLAT = 1;

const clamp01 = value => Math.max(0, Math.min(1, value));
const smooth = value => { const t = clamp01(value); return t * t * (3 - 2 * t); };
const fall = (from, speed, gravity, t) => from + speed * t - gravity * t * t / 2;

export function createSpriteList() {
  const list = {
    data: new Float32Array(MAX_SPRITES * SPRITE_FLOATS),
    count: 0,
    /** Adds a picture: `cell` is where its flipbook starts and `t` (0 to 1) how far through it is, or null for a single one. */
    add(x, y, z, size, cell, t, r, g, b, alpha, { added = 0, look = RAW, lie = UPRIGHT, heat = 0, turn = 0 } = {}) {
      if (list.count >= MAX_SPRITES || !(alpha > 0.002) || !(size > 0)) return;
      const { data } = list;
      let first = cell, second = cell, blend = 0;
      if (t !== null) {
        const frame = clamp01(t) * (FRAMES - 1), whole = Math.min(FRAMES - 2, Math.floor(frame));
        first = cell + whole;
        second = first + 1;
        blend = frame - whole;
      }
      const at = list.count++ * SPRITE_FLOATS;
      data[at] = x; data[at + 1] = y; data[at + 2] = z; data[at + 3] = size;
      data[at + 4] = first; data[at + 5] = second; data[at + 6] = blend; data[at + 7] = turn;
      data[at + 8] = r; data[at + 9] = g; data[at + 10] = b; data[at + 11] = alpha;
      data[at + 12] = added; data[at + 13] = look; data[at + 14] = lie; data[at + 15] = heat;
    },
  };
  return list;
}

// One place in a fire gives off flame after flame, each a run through a flipbook.
const FLAME_LIFE = 1.05;
function fire(list, map, effect, timeline, age) {
  const { seed, x, y, z } = effect;
  const white = effect.slot === INCENDIARY;
  const seconds = fireSeconds(effect.slot);
  // The bottle breaks: a burst of burning gas.
  if (age < 0.75) {
    for (let n = 0; n < 4; n++) {
      const angle = seeded(seed, n, 90) * Math.PI * 2, out = 0.5 * seeded(seed, n, 91) * smooth(age * 4);
      list.add(x + Math.sin(angle) * out, y + 0.75 + age * 0.8, z + Math.cos(angle) * out, 1.25 + 0.5 * seeded(seed, n, 92), SPRITES.gas,
        age / (0.6 + 0.15 * seeded(seed, n, 93)), 1.3, 1.02, 0.8, age < 0.6 ? 1 : (0.75 - age) / 0.15, { added: 0.5, turn: (seeded(seed, n, 94) - 0.5) * 1.2 });
    }
    list.add(x, y + 0.6, z, 4.5, SPRITES.flare, null, 1, 0.55, 0.2, 0.5 * (1 - age / 0.75), { added: 1 });
  }
  const flames = fireFlames(map, effect, timeline);
  let burning = 0;
  for (let i = 0; i < flames.length; i++) {
    const flame = flames[i], end = Math.min(flame.out, seconds), since = age - flame.born;
    if (since < 0) continue;
    if (age < end) burning += 1;
    const slots = flame.size > 0.75 ? 5 : 4;
    for (let slot = 0; slot < slots; slot++) {
      const phase = seeded(seed, i, slot) * FLAME_LIFE;
      const n = Math.floor((since - phase) / FLAME_LIFE + 1);
      const lit = flame.born + phase + (n - 1) * FLAME_LIFE, t = (age - lit) / FLAME_LIFE;
      // A flame that was burning when the smoke came shrinks away instead of vanishing.
      if (lit >= end || lit < flame.born - FLAME_LIFE * 0.4) continue;
      const doused = age > end ? 1 - (age - end) / 0.35 : 1;
      if (doused <= 0) continue;
      const roll = i * 8 + slot;
      const angle = seeded(seed, roll, n, 1) * Math.PI * 2, out = 0.55 * Math.sqrt(seeded(seed, roll, n, 2));
      const size = (0.62 + 0.62 * seeded(seed, roll, n, 3)) * flame.size * (0.55 + 0.45 * smooth(since / 1.2)) * (0.6 + 0.4 * doused);
      const variants = white ? 2 : 4;
      const cell = (white ? SPRITES.fireWhite : SPRITES.fire) + Math.floor(seeded(seed, roll, n, 4) * variants) * FRAMES;
      const shade = 1 + 0.25 * seeded(seed, roll, n, 5);
      list.add(flame.x + Math.sin(angle) * out, flame.y + size * 0.62 + 0.35 * t * t, flame.z + Math.cos(angle) * out, size, cell, t,
        shade * 1.08, shade * (white ? 0.98 : 0.84), shade * (white ? 0.95 : 0.6), doused, { added: 0.45, turn: (seeded(seed, roll, n, 6) - 0.5) * 0.5 });
    }
    // Low flames that creep over the floor, seen from above.
    const edge = Math.min(smooth(since / 0.5), smooth((end + 0.3 - age) / 0.5));
    list.add(flame.x, flame.y + 0.03, flame.z, 0.95 * flame.size, SPRITES.surface, (age * 0.7 + seeded(seed, i, 50)) % 1, 1.2, 0.85, 0.55, edge,
      { added: 1, lie: FLAT, turn: seeded(seed, i, 51) * 6.28 });
    // Steam where it went out.
    const over = age - end;
    if (over > 0 && over < 1.9) {
      list.add(flame.x, flame.y + 0.6 + over * 0.7, flame.z, 0.7 + over * 0.25, SPRITES.steam, over / 1.9, 0.55, 0.55, 0.55, 0.4 * (1 - over / 1.9), { look: LIT });
    }
  }
  if (!burning) return;
  const flicker = 0.85 + 0.1 * Math.sin(age * 23 + seed % 7) + 0.05 * Math.sin(age * 37);
  const share = burning / flames.length;
  list.add(x, y + 0.05, z, FIRE_RADIUS * 1.5, SPRITES.flare, null, 1, 0.42, 0.12, 0.42 * share * flicker, { added: 1, lie: FLAT });
  list.add(x, y + 0.7, z, FIRE_RADIUS * 1.1, SPRITES.flare, null, 1, 0.42, 0.13, 0.2 * share * flicker, { added: 1 });
  // Thin dark smoke over it.
  for (let n = 0; n < 7; n++) {
    const life = 2.2, clock = age + seeded(seed, n, 70) * life, t = (clock % life) / life, turn = Math.floor(clock / life);
    if (age - t * life < 0) continue;
    const angle = seeded(seed, n, turn, 71) * Math.PI * 2, out = FIRE_RADIUS * 0.6 * seeded(seed, n, turn, 72);
    list.add(x + Math.sin(angle) * out, y + 1.2 + t * 1.9, z + Math.cos(angle) * out, 0.7 + t, SPRITES.puff + 3, null, 0.12, 0.11, 0.1,
      0.2 * share * Math.sin(Math.PI * t), { look: LIT, turn: angle + t });
  }
}

function explosion(list, effect, age, floorSize = 1) {
  const { seed, x, y, z } = effect;
  if (age < 0.25) {
    const t = age / 0.25;
    list.add(x, y + 0.5, z, (1.6 + 2.6 * Math.sqrt(t)) * floorSize, SPRITES.flare, null, 1.6, 1.05, 0.65, 1 - t * t, { added: 1 });
    list.add(x, y + 0.05, z, 5 * floorSize, SPRITES.flare, null, 1, 0.62, 0.35, 0.9 * (1 - t), { added: 1, lie: FLAT });
  }
  // The fireball: glowing smoke that cools and drifts up.
  for (let n = 0; n < 6; n++) {
    const life = 1.5 + 1.1 * seeded(seed, n, 1), t = age / life;
    if (t >= 1) continue;
    const angle = seeded(seed, n, 2) * Math.PI * 2, out = 0.55 * Math.min(1, age * 6);
    const size = (1.9 + 1.1 * seeded(seed, n, 3)) * (0.45 + 0.55 * (1 - Math.exp(-age * 9)) + 0.25 * t) * floorSize;
    list.add(x + Math.sin(angle) * out, y + 0.9 * floorSize + 0.55 * age, z + Math.cos(angle) * out, size, SPRITES.blast + (n % 2) * FRAMES, t,
      0.21, 0.19, 0.175, 0.97 * (1 - smooth((t - 0.55) / 0.45)), { look: BLAST, heat: Math.exp(-age * 5.5) * 1.7, turn: seeded(seed, n, 4) * 6.28 });
  }
  // Dust thrown out over the floor.
  for (let n = 0; n < 9; n++) {
    const life = 1.8 + 4 * seeded(seed, n, 10), t = age / life;
    if (t >= 1) continue;
    const angle = (n + seeded(seed, n, 11)) / 9 * Math.PI * 2, out = (0.6 + 2.3 * (1 - Math.exp(-age * 3.2)) + 0.25 * age) * floorSize;
    list.add(x + Math.sin(angle) * out, y + 0.45 + 0.12 * age, z + Math.cos(angle) * out, (0.9 + 0.8 * seeded(seed, n, 12) + 0.35 * t) * Math.min(1, 0.35 + age * 5) * floorSize,
      SPRITES.puff, (seeded(seed, n, 13) + age * 0.07) % 1, 0.5, 0.45, 0.39, 0.72 * smooth(age * 8) * (1 - smooth(t)), { look: LIT, turn: seeded(seed, n, 14) * 6.28 + age * 0.15 });
  }
  if (age > 1.6) return;
  // Bits of the ground and sparks, thrown up and falling back.
  for (let n = 0; n < 26; n++) {
    const spark = n >= 16, angle = seeded(seed, n, 20) * Math.PI * 2, speed = (spark ? 6 : 3) + (spark ? 9 : 6) * seeded(seed, n, 21);
    const rise = (spark ? 2 : 3) + 5 * seeded(seed, n, 22), height = fall(0.15, rise, spark ? 7 : 14, age);
    if (height < 0) continue;
    const drag = (1 - Math.exp(-age * 1.6)) / 1.6;
    const px = x + Math.sin(angle) * speed * drag, pz = z + Math.cos(angle) * speed * drag;
    if (spark) list.add(px, y + height, pz, 0.05, SPRITES.flare, null, 2, 1.2, 0.5, 1 - age / 0.9, { added: 1 });
    else list.add(px, y + height, pz, 0.05 + 0.08 * seeded(seed, n, 23), SPRITES.flek + n % 6, null, 0.35, 0.32, 0.28, 1 - age / 1.6, { look: LIT, turn: age * 14 * (seeded(seed, n, 24) - 0.5) });
  }
}

function flash(list, effect, age) {
  const { seed, x, y, z } = effect;
  if (age < 0.25) {
    const t = age / 0.25;
    for (let n = 0; n < 3; n++) {
      list.add(x, y + 0.1, z, 6.5 * (0.55 + 0.45 * Math.sqrt(t)) * (0.8 + 0.2 * n), SPRITES.flare, null, 1.4, 1.2, 1.05, (1 - t) * 0.9, { added: 1 });
    }
    list.add(x, y + 0.1, z, 1.3, SPRITES.flare, null, 3, 3, 3, 1 - t * t, { added: 1 });
  }
  const life = 1.1;
  if (age < life) {
    for (let n = 0; n < 3; n++) {
      const angle = seeded(seed, n, 1) * 6.28;
      list.add(x + Math.sin(angle) * 0.2, y + 0.25 + 0.35 * age, z + Math.cos(angle) * 0.2, 0.45 + 0.5 * Math.min(1, age * 3), SPRITES.puff, seeded(seed, n, 2), 0.8, 0.8, 0.8,
        0.4 * smooth(age * 8) * (1 - age / life), { look: LIT, turn: angle });
    }
  }
}

function decoy(list, map, effect, age) {
  const { x, y, z } = effect;
  const shots = effect.shots ??= decoyShots(effect.seed, weaponFor(map, effect.weapon));
  for (const shot of shots) {
    if (shot > age) break;
    if (age - shot < 0.05) list.add(x, y + 0.08, z, 0.35, SPRITES.flare, null, 1.6, 1.2, 0.7, 1, { added: 1 });
  }
  if (age >= DECOY_LIFE) explosion(list, effect, age - DECOY_LIFE, 0.3);
}

// The canister starts to smoke: a quick burst, before the cloud has grown past it.
function pop(list, effect, age) {
  if (age >= 0.7) return;
  const { seed, x, y, z } = effect;
  for (let n = 0; n < 2; n++) {
    list.add(x, y + 0.5, z, 1 + 0.5 * n, SPRITES.burst, age / 0.7, 0.9, 0.9, 0.9, 0.8 * (1 - age / 0.7), { look: LIT, turn: seeded(seed, n) * 6.28 });
  }
}

const PUFFS = 72;
// The cloud as sprites, for the low quality setting: a puff on every so many of its cells.
function puffs(list, map, effect, age) {
  const fill = smokeFill(map, effect);
  if (!effect.puffs) {
    const cells = [];
    for (let n = 0; n < fill.weight.length; n++) if (fill.weight[n] > 0.3) cells.push(n);
    effect.puffs = Array.from({ length: Math.min(PUFFS, cells.length) }, (_, n) => cells[Math.floor((n + seeded(effect.seed, n, 3)) / PUFFS * cells.length)]);
  }
  const front = smokeFront(age) * fill.reach, thin = smokeThin(age);
  for (let n = 0; n < effect.puffs.length; n++) {
    const cell = effect.puffs[n];
    const here = smooth((front - fill.arrival[cell]) / 0.8) * (1 - smooth(thin * 1.5 - 0.5 * seeded(effect.seed, n, 4)));
    if (here <= 0) continue;
    const i = cell % fill.nx, j = Math.floor(cell / fill.nx) % fill.ny, k = Math.floor(cell / (fill.nx * fill.ny));
    const shade = 0.55 + 0.35 * j / fill.ny, drift = seeded(effect.seed, n, 5) * 6.28;
    list.add(fill.x + i * fill.cell + 0.12 * Math.sin(age * 0.4 + drift), fill.y + j * fill.cell + 0.15, fill.z + k * fill.cell + 0.12 * Math.cos(age * 0.33 + drift),
      (0.75 + 0.55 * fill.weight[cell]) * (0.5 + 0.5 * here) * 1.35, SPRITES.puff, (seeded(effect.seed, n, 6) + age * 0.04) % 1, shade * 1.9, shade * 1.9, shade * 1.9,
      0.96 * here, { look: LIT, turn: drift + age * 0.06 * (n % 2 ? 1 : -1) });
  }
}

const running = [];
/** Fills `list` with every sprite of the moment. `flatSmoke` also draws smoke clouds with sprites. */
export function listSprites(list, map, timeline, time, flatSmoke = false) {
  list.count = 0;
  for (const effect of effectsAt(timeline, time, undefined, running)) {
    const age = time - effect.at;
    if (effect.kind === 'he') explosion(list, effect, age);
    else if (effect.kind === 'flash') flash(list, effect, age);
    else if (effect.kind === 'fire') fire(list, map, effect, timeline, age);
    else if (effect.kind === 'decoy') decoy(list, map, effect, age);
    else {
      pop(list, effect, age);
      if (flatSmoke) puffs(list, map, effect, age);
    }
  }
  return list.count;
}
