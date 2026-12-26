import { CROUCH_HEIGHT, PLAYER_RADIUS, STAND_HEIGHT, standingPosition, TICK, TICK_RATE } from './movement.mjs';
import prepared from './prepared-catalog.cjs';
import { corpseSeconds } from './death-clips.mjs';
import { bloodImpacts } from './blood.mjs';
import { accuracyShot, createAccuracy, offsetAim, shotOffsets, shotRandom, stepAccuracy } from './cs2-accuracy.mjs';
import { applyTagging, bulletFlight, CS2_KNIFE, hitDamage, isBackstab, KNIFE_REPEAT_SECONDS, knifeBounds, plainHitDamage, rangeFalloff, recoverTagging } from './cs2-damage.mjs';
import { bodyZone, hitboxAimPoint, rayHitboxes, stanceHitboxes, zoneMultiplier } from './cs2-hitboxes.mjs';
import { cs2KnifeSpec, cs2Spec, cs2WeaponMode } from './cs2-specs.mjs';
import { CS2_WEAPON_DATA } from './cs2-weapon-data.mjs';
import { wallSurfaceAt } from './wall-surfaces.mjs';
import { shootBreakables } from './map-breakables.mjs';
import { clearLives, createMatchStats, PLAYER, recordDamage } from './match-stats.mjs';

export const FIREFLY_SLOT = 12;
export const OPERATOR_SLOT = 16;
export const KESTREL_SLOT = 17;
export const P250_SLOT = prepared.p250Slot;
export const AWP_SLOT = prepared.awpSlot;
export const DEAGLE_SLOT = prepared.deagleSlot;
export const USP_SLOT = prepared.uspSlot;
export const MAX_PRACTICE_BOTS = 9;
export const BOT_FALL_SECONDS = 1.2;

export const AIM_ASSIST_PRESETS = Object.freeze({
  off: Object.freeze({ enabled: false, strength: 0, fov: 10, target: 'auto', magnet: false }),
  subtle: Object.freeze({ enabled: true, strength: 0.35, fov: 7, target: 'auto', magnet: true }),
  cinematic: Object.freeze({ enabled: true, strength: 0.65, fov: 12, target: 'auto', magnet: true }),
  lock: Object.freeze({ enabled: true, strength: 1, fov: 20, target: 'auto', magnet: true }),
});

export const ALLY_AGENT_POOL = Object.freeze([
  'Wushu', 'Thorne', 'Smonk', 'Hunter', 'Iris', 'Vampire', 'Sequoia', 'AggroBot',
]);
export const ENEMY_AGENT_POOL = Object.freeze([
  'Vampire', 'Smonk', 'Thorne', 'Wushu', 'Sequoia', 'Hunter', 'Iris', 'AggroBot',
]);

/**
 * Guarantees unique Valorant agent assignments per team with zero duplicate agents:
 * - 5v5 Allies (indices 0..3): 4 unique agents excluding the player's own agentCode.
 * - 5v5 Enemies (indices 4..8): 5 unique agents (Reyna, Omen, Sage, Jett, Iso).
 * - Practice bots (indices 0..8): cycles all 8 distinct agents before repeating on slot 9.
 */
export function botAgentCodeForSlot(index, { practiceBots = false, enemyOnly = false, playerAgent = 'Wushu' } = {}) {
  if (practiceBots || enemyOnly) {
    return ENEMY_AGENT_POOL[index % ENEMY_AGENT_POOL.length];
  }
  if (index < 4) {
    const allies = ALLY_AGENT_POOL.filter(code => code !== playerAgent);
    return allies[index % allies.length];
  }
  return ENEMY_AGENT_POOL[(index - 4) % ENEMY_AGENT_POOL.length];
}

// Live and recorded lineups put allies first. Mixed rounds always have five enemies.
export function alliedBotCount(frame) {
  return frame.practiceBots ? 0 : Math.max(0, (frame.bots?.length ?? 0) - 5);
}

export function visibleAgentCodes(playerAgent, showPlayer, lineups) {
  const codes = new Set(showPlayer ? [playerAgent] : []);
  const seen = new Set();
  for (const frame of lineups) {
    const count = frame.bots?.length ?? 0;
    const allies = alliedBotCount(frame);
    const enemyOnly = allies === 0;
    const key = count * 2 + Number(Boolean(enemyOnly));
    if (seen.has(key)) continue;
    seen.add(key);
    for (let index = 0; index < count; index++) {
      codes.add(botAgentCodeForSlot(index < allies ? index : index - allies, { playerAgent, enemyOnly: index >= allies }));
    }
  }
  return [...codes];
}

const categoryRecovery = { Shotgun: 0.40, Pistol: 0.26, SMG: 0.28, Heavy: 0.38 };

// hitzone damage profiles (scaled to 100 HP bots for true Valorant TTK & crisp 1-tap headshots).
const VALORANT_HITZONE_DAMAGE = Object.freeze({
  Vandal:   { head: 160, leg: 23 },
  Sheriff:  { head: 159, leg: 29 },
  Phantom:  { head: 156, leg: 24 },
  Classic:  { head: 68,  leg: 19 },
  Spectre:  { head: 62,  leg: 17 },
  Operator: { head: 255, leg: 120 },
  Frenzy:   { head: 65,  leg: 21 },
  Ghost:    { head: 105, leg: 20 },
  Shorty:   { head: 22,  leg: 9 },
  Bulldog:  { head: 105, leg: 26 },
  Guardian: { head: 195, leg: 49 },
  Marshal:  { head: 202, leg: 85 },
  Ares:     { head: 72,  leg: 25 },
  Warden:   { head: 120, leg: 42 },
  Bandit:   { head: 115, leg: 30 },
  Stinger:  { head: 64,  leg: 22 },
  Bucky:    { head: 40,  leg: 17 },
  Judge:    { head: 34,  leg: 14 },
  Outlaw:   { head: 238, leg: 119 },
  Odin:     { head: 95,  leg: 32 },
});

function finishSpec(weapon) {
  const category = weapon.pellets ? 'Shotgun' : weapon.category;
  const recoilRecovery = weapon.recoilRecovery ?? categoryRecovery[category] ??
    (category === 'Sniper' && weapon.zoom ? 0.45 : weapon.automatic ? 0.34 : 0.28);
  const hitzone = VALORANT_HITZONE_DAMAGE[weapon.name];
  const headDamage = hitzone?.head ?? weapon.headDamage ?? weapon.damage;
  const legDamage = hitzone?.leg ?? weapon.legDamage ?? weapon.damage;
  return Object.freeze({ ...weapon, headDamage, legDamage, recoilRecovery });
}

// Slots 0, 1 and 12 hold another weapon on the player's own Valorant maps (weaponFor). Nowhere else is one of these used.
const VALORANT_WEAPON_SPECS = Object.freeze({
  0: finishSpec({ name: 'Vandal', category: 'Rifle', magazine: 25, reserve: 75,
    damage: 28, range: 80, interval: 0.125, reload: 1.65, equip: 0.65, ready: 1, automatic: true, recoilRecovery: 0.375 }),
  1: finishSpec({ name: 'Sheriff', category: 'Pistol', magazine: 6, reserve: 24,
    damage: 37, range: 45, interval: 0.23, reload: 1.2, equip: 0.5, ready: 0.75, automatic: false, recoilRecovery: 0.30 }),
  12: finishSpec({ name: 'RGX 11z Pro Firefly', category: 'Melee', magazine: 0, reserve: 0,
    damage: 38, range: 1.85, interval: 0.48, equip: 0.45, automatic: false, melee: true,
    secondary: Object.freeze({ damage: 70, range: 1.65, interval: 0.85 }) }),
});

export const WEAPONS = Object.freeze([
  { name: 'AK-47', category: 'Rifle', ...cs2Spec('AK-47', { equip: 0.65 }), recoilRecovery: 0.375 },
  { name: 'Glock-18', category: 'Pistol', ...cs2Spec('Glock-18', { equip: 0.5 }), recoilRecovery: 0.30 },
  { name: 'Marrow', category: 'Pistol', magazine: 6, reserve: 24,
    damage: 55, range: 57, interval: 0.43, reload: 1.55, automatic: false },
  { name: 'Matchlight', category: 'Pistol', magazine: 16, reserve: 48,
    damage: 18, range: 32, interval: 0.095, reload: 1.35, automatic: true },
  { name: 'Beryl', category: 'SMG', magazine: 24, reserve: 72,
    damage: 21, range: 37, interval: 0.074, reload: 1.45, automatic: true },
  { name: 'Switchback', category: 'SMG', magazine: 35, reserve: 105,
    damage: 22, range: 49, interval: 0.088, reload: 1.75, automatic: true },
  { name: 'Stave', category: 'Rifle', magazine: 20, reserve: 60,
    damage: 36, range: 90, interval: 0.16, reload: 1.9, automatic: true },
  { name: 'Gravel', category: 'Shotgun', magazine: 5, reserve: 20,
    damage: 17, range: 16, interval: 0.65, reload: 2.05, automatic: false, pellets: 7, spread: 0.055 },
  { name: 'Latch', category: 'Shotgun', magazine: 8, reserve: 24,
    damage: 12, range: 13, interval: 0.32, reload: 2.25, automatic: true, pellets: 9, spread: 0.085 },
  { name: 'Longline', category: 'Sniper', magazine: 7, reserve: 21,
    damage: 82, range: 110, interval: 0.58, reload: 2.05, automatic: false },
  { name: 'Plumb', category: 'Sniper', magazine: 4, reserve: 12,
    damage: 110, range: 140, interval: 1.28, reload: 2.45, automatic: false },
  { name: 'Ballast', category: 'Heavy', magazine: 72, reserve: 144,
    damage: 25, range: 66, interval: 0.092, reload: 3.05, automatic: true },
  { name: 'Karambit', category: 'Melee', ...cs2KnifeSpec() },
  { name: 'Phantom', category: 'Rifle', magazine: 30, reserve: 90,
    damage: 29, range: 75, interval: 0.091, reload: 2.2, automatic: true },
  { name: 'Classic', category: 'Pistol', magazine: 12, reserve: 36,
    damage: 23, range: 40, interval: 0.15, reload: 1.5, ready: 0.75, automatic: false, recoilRecovery: 0.24 },
  { name: 'Spectre', category: 'SMG', magazine: 30, reserve: 90,
    damage: 20, range: 37, interval: 0.075, reload: 2.2, automatic: true },
  { name: 'Operator', category: 'Sniper', magazine: 5, reserve: 10,
    damage: 150, range: 140, interval: 1 / 0.6, reload: 4.5, ready: 1.5, automatic: false, zoom: [2.5, 5], unzoomOnShot: true },
  { name: 'Kestrel Bolt', category: 'Sniper', magazine: 5, reserve: 20,
    damage: 115, range: 140, interval: 1.46, reload: 3.55, ready: 1.25, automatic: false, zoom: [2.5, 5], unzoomOnShot: true },
  ...prepared.addedFirearms.map(({ name, category, magazine, reserve, damage, rate, reload, ready, automatic = false,
    pellets, spread, zoom, unzoomOnShot }) => ({ name, category, magazine, reserve, damage, interval: 1 / rate, reload, ready,
    automatic, pellets, spread, zoom, unzoomOnShot, range: pellets ? 18 : category === 'Pistol' ? 45 : 140 })),
  // From here on every weapon is a Counter-Strike 2 one. Its numbers come from the game's weapon table (cs2-specs.mjs).
  { name: 'P250', category: 'Pistol', ...cs2Spec('P250') },
  ...prepared.mirageEquipment.map(({ name, category }) => category === 'Melee' ? { name, category, ...cs2KnifeSpec() }
    : { name, category, magazine: 0, reserve: 0, damage: 0, range: 0, interval: 1, automatic: false }),
  // Counter-Strike 2 AWP. Slots 0-42 are fixed above, so this keeps the
  // map armory slot in sync with prepared.awpSlot (43).
  { name: 'AWP', category: 'Sniper', ...cs2Spec('AWP', { equip: 0.9, zoom: [2.05, 8.52] }) },
  { name: 'Desert Eagle', category: 'Pistol', ...cs2Spec('Desert Eagle'), recoilRecovery: 0.45 },
  { name: 'USP-S', category: 'Pistol', ...cs2Spec('USP-S', { equip: 0.65 }) },
  ...prepared.extraPistols.map(({ name }) => ({ name, category: 'Pistol', ...cs2Spec(name) })),
  // The catalog's magnifications stay for the takes made before the scope's own FOV was recorded.
  ...prepared.cs2Roster.map(({ name, category, reload, zoom }) => category === 'Melee'
    ? { name, category, ...cs2KnifeSpec() } : { name, category, ...cs2Spec(name, { reload, zoom }) }),
].map(finishSpec));

export const usesScope = slot => Boolean(WEAPONS[slot]?.zoom?.length);

// The sandbox keeps ammunition topped up so weapon tests, routes and recordings
// never stop on a reload. Manual reloads still play so the animation remains usable.
let infiniteAmmo = false;
export function setInfiniteAmmo(enabled) { infiniteAmmo = Boolean(enabled); }
export function infiniteAmmoEnabled() { return infiniteAmmo; }

// A sandbox rule on Counter-Strike maps, not CS2: any AWP hit kills, legs and armour included.
const CS_WEAPON_SPECS = Object.freeze({
  [AWP_SLOT]: Object.freeze({ ...WEAPONS[AWP_SLOT], legDamage: 115, oneShot: true }),
});
const counterStrikeMaps = new Set(prepared.counterStrikeMapIds);
const MAP_WEAPON_SPECS = Object.freeze(Object.fromEntries(prepared.maps.map(({ id }) =>
  [id, counterStrikeMaps.has(id) ? CS_WEAPON_SPECS : VALORANT_WEAPON_SPECS])));

/** The weapon a slot holds on a map: the Counter-Strike 2 one everywhere but on the player's own Valorant maps. */
export function weaponFor(mapOrLoadout, slot) {
  const mapId = mapOrLoadout?.map?.id ?? mapOrLoadout?.id;
  return MAP_WEAPON_SPECS[mapId]?.[slot] ?? WEAPONS[slot];
}

export function weaponEquipSeconds(slot, clipDuration) {
  return Math.min(clipDuration ?? 0, WEAPONS[slot]?.equip ?? Math.min(0.75, weaponReadySeconds(slot)));
}

/** Seconds from drawing a weapon to its first shot. On a Counter-Strike map (`mapOrLoadout`) slots 0, 1 and 12 are CS2 weapons. */
export function weaponReadySeconds(slot, mapOrLoadout) {
  const weapon = weaponFor(mapOrLoadout, slot);
  return weapon?.ready ?? (weapon?.melee ? 0.75 : 1);
}

export function operatorSteady(pose) {
  return pose.grounded === true && Math.hypot(pose.vx ?? 0, pose.vz ?? 0) <= 5.13 * 0.15;
}

// A sniper's random error in radians before burst spread: none scoped and steady, more moving, most in the air.
export function sniperSpread(pose) {
  const scoped = Boolean(pose.scopeLevel || pose.scoped);
  if (scoped && operatorSteady(pose)) return 0;
  const motion = Math.min(1, Math.hypot(pose.vx ?? 0, pose.vz ?? 0) / 6.25);
  return (scoped ? 0.014 : 0.065) + motion * 0.033 + (pose.grounded === false ? 0.065 : 0);
}

// The random error a scoped weapon shows in its scope lines, in radians.
export function scopedSpread(pose, slot) {
  if (WEAPONS[slot]?.category === 'Sniper') return sniperSpread({ ...pose, scoped: true });
  const motion = Math.min(1, Math.hypot(pose.vx ?? 0, pose.vz ?? 0) / 6.25);
  return pose.grounded !== false && motion < 0.15 ? 0 : 0.0004 + motion * 0.032 + (pose.grounded === false ? 0.062 : 0);
}

const MAX_RANGE = 80;
const PRACTICE_TRACE_STEP = 3;
const TRACE_MARGIN = 0.00001;
const BOT_VIEW = 42;
const BOT_RADIUS = 0.3;
const BOT_CLEARANCE_RADIUS = BOT_RADIUS - 0.02;
const BOT_CORE_RADIUS = 0.1;
const BOT_FOOT_RADIUS = 0.16;
export const BOT_HEIGHT = 1.75;

const AIM_ASSIST_WEAPON_CATEGORIES = new Set(['Rifle', 'Pistol', 'SMG', 'Shotgun', 'Heavy', 'Sniper']);
export const weaponSupportsAimAssist = slot => AIM_ASSIST_WEAPON_CATEGORIES.has(WEAPONS[slot]?.category);
const BOT_STEP_HEIGHT = 0.44;
const BOT_MAX_DROP = 1.65;
const WALK_SUBSTEP = 0.36;
const FLAT_NAV_STEP = 1.6;
const MULTI_NAV_STEP = 1.25;
const NAV_MAX_NODES = 12000;
const SPATIAL_CELL = 4;
const LOS_SCAN_STRIDE = 8; // 16 Hz bot LOS checks instead of 128 Hz — 8× faster with smooth per-tick movement
const NEIGHBORS = [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [-1, 1], [1, -1], [1, 1]];

// Real Valorant & CS2 bomb site anchors in glTF meters. A CS pack brings its own (map-locations.mjs) and those win; these
// are for packs made before that, and for the Valorant maps.
export const MAP_SITES = Object.freeze({
  'local-haven': Object.freeze([
    Object.freeze({ id: 'a', name: 'A Site', x: 65.27, y: 3.0, z: -93.17 }),
    Object.freeze({ id: 'b', name: 'B Site', x: 22.95, y: 2.99, z: -94.41 }),
    Object.freeze({ id: 'c', name: 'C Site', x: -23.48, y: 2.0, z: -91.12 }),
  ]),
  'local-bind': Object.freeze([
    Object.freeze({ id: 'a', name: 'A Site', x: 74.39, y: 3.0, z: 47.3 }),
    Object.freeze({ id: 'b', name: 'B Site', x: 58.09, y: 2.5, z: -39.68 }),
  ]),
  'local-corrode': Object.freeze([
    Object.freeze({ id: 'a', name: 'A Site', x: 45.42, y: 6.0, z: -19.27 }),
    Object.freeze({ id: 'b', name: 'B Site', x: -42.94, y: 6.0, z: -15.5 }),
  ]),
  'local-lotus': Object.freeze([
    Object.freeze({ id: 'a', name: 'A Site', x: 60.0, y: 2.0, z: 54.0 }),
    Object.freeze({ id: 'b', name: 'B Site', x: 65.27, y: 1.51, z: 0.96 }),
    Object.freeze({ id: 'c', name: 'C Site', x: 60.03, y: 2.0, z: -53.89 }),
  ]),
  'local-mirage': Object.freeze([
    Object.freeze({ id: 'a', name: 'A Site', x: -40.96, y: -3.02, z: -16.83 }),
    Object.freeze({ id: 'b', name: 'B Site', x: 4.13, y: -2.82, z: -64.77 }),
  ]),
  'local-nuke': Object.freeze([
    Object.freeze({ id: 'a', name: 'A Site', x: -26.34, y: -8.96, z: 10.14 }),
    Object.freeze({ id: 'b', name: 'B Site', x: -8.83, y: -15.53, z: 20.49 }),
  ]),
  'local-dust2': Object.freeze([
    Object.freeze({ id: 'a', name: 'A Site', x: 64.87, y: 4.47, z: 27.89 }),
    Object.freeze({ id: 'b', name: 'B Site', x: 65.87, y: 0.58, z: -44.64 }),
  ]),
  'local-inferno': Object.freeze([
    Object.freeze({ id: 'a', name: 'A Site', x: 11.68, y: 5.3, z: 51.58 }),
    Object.freeze({ id: 'b', name: 'B Site', x: 77.66, y: 6.11, z: 14.9 }),
  ]),
  'local-ancient': Object.freeze([
    Object.freeze({ id: 'a', name: 'A Site', x: 27.62, y: 3.11, z: -24.77 }),
    Object.freeze({ id: 'b', name: 'B Site', x: 18.41, y: 4.48, z: 33.02 }),
  ]),
  'local-anubis': Object.freeze([
    Object.freeze({ id: 'a', name: 'A Site', x: 43.79, y: -1.83, z: 26.28 }),
    Object.freeze({ id: 'b', name: 'B Site', x: 14.09, y: 2.44, z: -29.8 }),
  ]),
  'local-overpass': Object.freeze([
    Object.freeze({ id: 'a', name: 'A Site', x: 18.73, y: 13.65, z: -76.83 }),
    Object.freeze({ id: 'b', name: 'B Site', x: 1.91, y: 2.74, z: -18.73 }),
  ]),
  'local-vertigo': Object.freeze([
    // Centres of the large bombsite_line_spray markings on the playable decks.
    Object.freeze({ id: 'a', name: 'A Site', x: -15.75, y: 299.11, z: -7.90 }),
    Object.freeze({ id: 'b', name: 'B Site', x: 20.27, y: 298.30, z: -57.28 }),
  ]),
  'local-train': Object.freeze([
    Object.freeze({ id: 'a', name: 'A Site', x: 0.2, y: -2.03, z: 2.03 }),
    Object.freeze({ id: 'b', name: 'B Site', x: -32.72, y: -4.47, z: 11.43 }),
  ]),
});

/** The bomb sites of a loaded map, for the radar and the site choices: none on hostage and arms race maps. */
export function bombSites(map) {
  if (map?.sites?.length) return map.sites;
  return map?.objectives?.length ? [] : MAP_SITES[map?.id] ?? [];
}

const MAX_ROUTES_PER_TICK = 1;

const angleDelta = (target, angle) => Math.atan2(Math.sin(target - angle), Math.cos(target - angle));
const horizontalDistance = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const eyes = actor => [actor.x, actor.eyeY ?? actor.y + (actor.crouched ? 1.02 : 1.62), actor.z];
const wrapYaw = yaw => (Number.isFinite(yaw) ? ((yaw + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI : 0);

// Where a segment from `from` to `to` first enters an axis-aligned box: 0..1 along the segment, or null.
function segmentEntersBox(from, to, min, max) {
  let enter = 0, leave = 1;
  for (const axis of ['x', 'y', 'z']) {
    const d = to[axis] - from[axis];
    if (Math.abs(d) < 1e-9) {
      if (from[axis] < min[axis] || from[axis] > max[axis]) return null;
      continue;
    }
    let t0 = (min[axis] - from[axis]) / d, t1 = (max[axis] - from[axis]) / d;
    if (t0 > t1) [t0, t1] = [t1, t0];
    enter = Math.max(enter, t0);
    leave = Math.min(leave, t1);
    if (enter > leave) return null;
  }
  return enter;
}

const GRENADE_HIT_RADIUS = 2 / 39.37; // the CS2 grenade hull (2 units)

/**
 * A grenade in flight (it moved from `grenade.prev` to its position this tick) that strikes a living enemy kills it at
 * once. Returns the kill events (kill-feed rows) and does the same death bookkeeping as a lethal bullet.
 */
export function grenadeBotKills(state, grenade) {
  const kills = [];
  if (!state?.bots || !grenade?.prev || grenade.age < 0 || grenade.restedAt !== undefined) return kills;
  const to = { x: grenade.x, y: grenade.y, z: grenade.z };
  for (const bot of state.bots) {
    if (!bot.alive || bot.health <= 0 || bot.team === 0) continue;
    const height = bot.crouched ? CROUCH_HEIGHT : STAND_HEIGHT;
    const reach = PLAYER_RADIUS + GRENADE_HIT_RADIUS;
    const t = segmentEntersBox(grenade.prev, to,
      { x: bot.x - reach, y: bot.y - GRENADE_HIT_RADIUS, z: bot.z - reach },
      { x: bot.x + reach, y: bot.y + height + GRENADE_HIT_RADIUS, z: bot.z + reach });
    if (t === null) continue;
    const point = ['x', 'y', 'z'].map(axis => grenade.prev[axis] + (to[axis] - grenade.prev[axis]) * t);
    const hitZone = point[1] >= bot.y + height - 0.3 ? 'head' : point[1] < bot.y + height * 0.45 ? 'leg' : 'body';
    const yaw = wrapYaw(Math.atan2(-(to.x - grenade.prev.x), -(to.z - grenade.prev.z)));
    recordDamage(state.stats, { attacker: PLAYER, victim: bot.id, damage: bot.health, health: bot.health, killed: true });
    Object.assign(bot, { health: 0, alive: false, deathAge: 0, deathZone: hitZone, deathWallbang: false, deathElapsed: 0,
      deathCrouched: Boolean(bot.crouched), deathYaw: yaw, deathPitch: 0, deathPoint: point });
    state.playerKills = (state.playerKills ?? 0) + 1;
    kills.push({ victimId: bot.id, hitZone, headshot: false, wallbang: false, collateral: kills.length > 0, weapon: grenade.slot,
      noscope: false, inAir: false });
  }
  return kills;
}

/**
 * What an HE or a fire (utility-live.mjs) does to a bot: `health` and `armor` points it loses. `thrower` is the bot that threw it, or
 * undefined for the player, whose kills count and come back as a kill-feed row; anything else returns null.
 */
export function grenadeDamage(state, bot, { health, armor = 0, thrower, slot, from }) {
  const before = bot.health, damage = Math.min(before, health);
  if (!bot.alive || !(damage > 0)) return null;
  bot.health = before - damage;
  bot.armor = Math.max(0, (bot.armor ?? 0) - armor);
  const killed = bot.health === 0;
  recordDamage(state.stats, { attacker: thrower ? thrower.id : PLAYER, victim: bot.id, damage, health: before, killed,
    teammates: other => (other === PLAYER ? 0 : state.bots.find(row => row.id === other)?.team) === (thrower?.team ?? 0) });
  if (!killed) {
    // It knows something hurt it, not who threw it.
    bot.alertedTick = state.tick;
    bot.holdUntil = 0;
    if (bot.health <= 55) bot.retreatUntil = state.tick + Math.round(1.1 * TICK_RATE);
    return null;
  }
  Object.assign(bot, { alive: false, deathAge: 0, deathZone: 'body', deathWallbang: false, deathElapsed: 0, deathCrouched: Boolean(bot.crouched),
    deathYaw: wrapYaw(Math.atan2(from[0] - bot.x, from[2] - bot.z)), deathPitch: 0, deathPoint: [bot.x, bot.y + 1, bot.z] });
  if (thrower) return null;
  state.playerKills = (state.playerKills ?? 0) + 1;
  return { victimId: bot.id, hitZone: 'body', headshot: false, wallbang: false, collateral: false, weapon: slot, noscope: false, inAir: false };
}
const direction = (yaw, pitch) => [-Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch)];

function boundsOf({ x, y, z, w, h, d }) {
  return [[x - w / 2, y - h / 2, z - d / 2], [x + w / 2, y + h / 2, z + d / 2]];
}

function intersect(origin, vector, bounds, maxDistance) {
  let enter = 0;
  let exit = maxDistance;
  for (let axis = 0; axis < 3; axis += 1) {
    if (Math.abs(vector[axis]) < 1e-9) {
      if (origin[axis] < bounds[0][axis] || origin[axis] > bounds[1][axis]) return Infinity;
      continue;
    }
    const first = (bounds[0][axis] - origin[axis]) / vector[axis];
    const last = (bounds[1][axis] - origin[axis]) / vector[axis];
    enter = Math.max(enter, Math.min(first, last));
    exit = Math.min(exit, Math.max(first, last));
    if (enter > exit) return Infinity;
  }
  return enter;
}

// Allocation-free AABB slab hit distance against a raw { x, y, z, w, h, d } solid.
function intersectSolidDistance(origin, vector, solid, maxDistance) {
  const hw = solid.w * 0.5;
  const hh = solid.h * 0.5;
  const hd = solid.d * 0.5;
  let enter = 0;
  let exit = maxDistance;

  const vx = vector[0];
  if (Math.abs(vx) < 1e-9) {
    if (origin[0] < solid.x - hw || origin[0] > solid.x + hw) return Infinity;
  } else {
    const t0 = (solid.x - hw - origin[0]) / vx;
    const t1 = (solid.x + hw - origin[0]) / vx;
    enter = Math.max(enter, t0 < t1 ? t0 : t1);
    exit = Math.min(exit, t0 < t1 ? t1 : t0);
    if (enter > exit) return Infinity;
  }

  const vy = vector[1];
  if (Math.abs(vy) < 1e-9) {
    if (origin[1] < solid.y - hh || origin[1] > solid.y + hh) return Infinity;
  } else {
    const t0 = (solid.y - hh - origin[1]) / vy;
    const t1 = (solid.y + hh - origin[1]) / vy;
    enter = Math.max(enter, t0 < t1 ? t0 : t1);
    exit = Math.min(exit, t0 < t1 ? t1 : t0);
    if (enter > exit) return Infinity;
  }

  const vz = vector[2];
  if (Math.abs(vz) < 1e-9) {
    if (origin[2] < solid.z - hd || origin[2] > solid.z + hd) return Infinity;
  } else {
    const t0 = (solid.z - hd - origin[2]) / vz;
    const t1 = (solid.z + hd - origin[2]) / vz;
    enter = Math.max(enter, t0 < t1 ? t0 : t1);
    exit = Math.min(exit, t0 < t1 ? t1 : t0);
    if (enter > exit) return Infinity;
  }
  return enter;
}

// The running state of one slab test. It lives outside the function so the many misses of a bullet trace allocate
// nothing; only a hit builds its span.
let slabEnter = -Infinity;
let slabExit = Infinity;
let slabEnterAxis = -1;
let slabExitAxis = -1;
let slabEnterSign = 1;
let slabExitSign = 1;

// Narrows the slab test to one axis; false when the ray misses the box.
function clipSlabAxis(axis, origin, dir, min, max) {
  if (Math.abs(dir) < 1e-9) return !(origin < min || origin > max);
  const tMin = (min - origin) / dir;
  const tMax = (max - origin) / dir;
  const near = tMin <= tMax ? tMin : tMax;
  const far = tMin <= tMax ? tMax : tMin;
  if (near > slabEnter) { slabEnter = near; slabEnterAxis = axis; slabEnterSign = dir > 0 ? -1 : 1; }
  if (far < slabExit) { slabExit = far; slabExitAxis = axis; slabExitSign = dir > 0 ? 1 : -1; }
  return !(slabEnter > slabExit);
}

// Slab intersection returning [enter, exit] along the ray together with entry & exit face normals.
function intersectSlabSpan(origin, vector, minX, minY, minZ, maxX, maxY, maxZ, maxDistance) {
  slabEnter = -Infinity;
  slabExit = Infinity;
  slabEnterAxis = -1;
  slabExitAxis = -1;
  slabEnterSign = 1;
  slabExitSign = 1;
  if (!clipSlabAxis(0, origin[0], vector[0], minX, maxX) || !clipSlabAxis(1, origin[1], vector[1], minY, maxY) ||
      !clipSlabAxis(2, origin[2], vector[2], minZ, maxZ)) return null;
  const enter = slabEnter;
  const exit = slabExit;
  const enterAxis = slabEnterAxis;
  const exitAxis = slabExitAxis;
  const enterSign = slabEnterSign;
  const exitSign = slabExitSign;
  if (exit <= 1e-5 || enter >= maxDistance) return null;
  const enterNormal = [0, 0, 0];
  if (enterAxis >= 0) enterNormal[enterAxis] = enterSign;
  else { enterNormal[0] = -vector[0]; enterNormal[1] = -vector[1]; enterNormal[2] = -vector[2]; }
  const exitNormal = [0, 0, 0];
  if (exitAxis >= 0) exitNormal[exitAxis] = exitSign;
  else { exitNormal[0] = vector[0]; exitNormal[1] = vector[1]; exitNormal[2] = vector[2]; }
  return {
    enter: Math.max(0, enter),
    exit: Math.min(maxDistance, exit),
    enterNormal,
    exitNormal,
  };
}

/**
 * Spatial hash grid over AABB bounds for O(1) raycasting and horizontal clearance queries.
 * Eliminates the O(N_solids) 128Hz bottleneck on large maps (Haven, Bind, Corrode, Lotus, Abyss).
 */
function createSpatialIndex(boundsList, solidsList = null) {
  const cells = new Map();
  const keyOf = (cx, cz) => `${cx},${cz}`;
  for (let i = 0; i < boundsList.length; i += 1) {
    const [min, max] = boundsList[i];
    const x0 = Math.floor(min[0] / SPATIAL_CELL);
    const x1 = Math.floor(max[0] / SPATIAL_CELL);
    const z0 = Math.floor(min[2] / SPATIAL_CELL);
    const z1 = Math.floor(max[2] / SPATIAL_CELL);
    for (let cx = x0; cx <= x1; cx += 1) {
      for (let cz = z0; cz <= z1; cz += 1) {
        const key = keyOf(cx, cz);
        let bucket = cells.get(key);
        if (!bucket) { bucket = []; cells.set(key, bucket); }
        bucket.push(i);
      }
    }
  }
  const stamp = new Uint32Array(boundsList.length);
  const scratchSolids = [];
  let queryId = 0;

  function trace(origin, vector, maxDistance) {
    if (boundsList.length <= 24) {
      let distance = maxDistance;
      for (const solid of boundsList) distance = Math.min(distance, intersect(origin, vector, solid, distance));
      return distance;
    }
    const q = (++queryId) >>> 0;
    if (q === 0) stamp.fill(0);
    let distance = maxDistance;
    const vx = vector[0];
    const vz = vector[2];
    const endX = origin[0] + vx * maxDistance;
    const endZ = origin[2] + vz * maxDistance;
    const len2D = Math.hypot(endX - origin[0], endZ - origin[2]);
    const steps = Math.max(1, Math.ceil(len2D / (SPATIAL_CELL * 0.5)));
    for (let s = 0; s <= steps; s += 1) {
      const frac = s / steps;
      if (frac * maxDistance > distance) break;
      const px = origin[0] + (endX - origin[0]) * frac;
      const pz = origin[2] + (endZ - origin[2]) * frac;
      const cx = Math.floor(px / SPATIAL_CELL);
      const cz = Math.floor(pz / SPATIAL_CELL);
      for (let ox = -1; ox <= 1; ox += 1) {
        for (let oz = -1; oz <= 1; oz += 1) {
          const bucket = cells.get(keyOf(cx + ox, cz + oz));
          if (!bucket) continue;
          for (let k = 0; k < bucket.length; k += 1) {
            const idx = bucket[k];
            if (stamp[idx] === q) continue;
            stamp[idx] = q;
            const hit = intersect(origin, vector, boundsList[idx], distance);
            if (hit < distance) distance = hit;
          }
        }
      }
    }
    return distance;
  }

  function queryAabb(minX, maxX, minZ, maxZ, visitor) {
    const q = (++queryId) >>> 0;
    if (q === 0) stamp.fill(0);
    const x0 = Math.floor(minX / SPATIAL_CELL);
    const x1 = Math.floor(maxX / SPATIAL_CELL);
    const z0 = Math.floor(minZ / SPATIAL_CELL);
    const z1 = Math.floor(maxZ / SPATIAL_CELL);
    for (let cx = x0; cx <= x1; cx += 1) {
      for (let cz = z0; cz <= z1; cz += 1) {
        const bucket = cells.get(keyOf(cx, cz));
        if (!bucket) continue;
        for (let k = 0; k < bucket.length; k += 1) {
          const idx = bucket[k];
          if (stamp[idx] === q) continue;
          stamp[idx] = q;
          if (visitor(boundsList[idx]) === false) return false;
        }
      }
    }
    return true;
  }

  function collectSolids(x, z, radius, lowY, highY) {
    scratchSolids.length = 0;
    if (!solidsList) return scratchSolids;
    const q = (++queryId) >>> 0;
    if (q === 0) stamp.fill(0);
    const x0 = Math.floor((x - radius) / SPATIAL_CELL);
    const x1 = Math.floor((x + radius) / SPATIAL_CELL);
    const z0 = Math.floor((z - radius) / SPATIAL_CELL);
    const z1 = Math.floor((z + radius) / SPATIAL_CELL);
    for (let cx = x0; cx <= x1; cx += 1) {
      for (let cz = z0; cz <= z1; cz += 1) {
        const bucket = cells.get(keyOf(cx, cz));
        if (!bucket) continue;
        for (let k = 0; k < bucket.length; k += 1) {
          const idx = bucket[k];
          if (stamp[idx] === q) continue;
          stamp[idx] = q;
          const solid = solidsList[idx];
          if (solid.y + solid.h * 0.5 < lowY || solid.y - solid.h * 0.5 > highY) continue;
          if (Math.abs(x - solid.x) > solid.w * 0.5 + radius || Math.abs(z - solid.z) > solid.d * 0.5 + radius) continue;
          scratchSolids.push(solid);
        }
      }
    }
    return scratchSolids;
  }

  return { trace, queryAabb, collectSolids };
}

function createNearbyIndex(map) {
  function trace(origin, vector, maxDistance) {
    const len = Math.hypot(vector[0], vector[1], vector[2]);
    if (len < 1e-9 || maxDistance <= 0) return maxDistance;
    const totalDist = len * maxDistance;
    const ux = vector[0] / len;
    const uy = vector[1] / len;
    const uz = vector[2] / len;
    let bestT = maxDistance;
    const stepSize = WALL_SCAN_STEP;
    for (let start = 0; start < totalDist; start += stepSize) {
      const end = Math.min(totalDist, start + stepSize);
      const mid = (start + end) * 0.5;
      const half = (end - start) * 0.5;
      const px = origin[0] + ux * mid;
      const py = origin[1] + uy * mid;
      const pz = origin[2] + uz * mid;
      const radius = half * Math.max(Math.abs(ux), Math.abs(uz)) + 0.05;
      const vertical = half * Math.abs(uy) + 0.05;
      const endT = Math.min(bestT, end / len);
      for (const solid of map.nearbySolids(px, pz, radius, py - vertical, py + vertical)) {
        const t = intersectSolidDistance(origin, vector, solid, endT);
        if (t < bestT) bestT = t;
      }
      if (bestT <= end / len + 1e-6) break;
    }
    return bestT;
  }

  function queryAabb(minX, maxX, minZ, maxZ, visitor, lowY, highY) {
    const cx = (minX + maxX) * 0.5;
    const cz = (minZ + maxZ) * 0.5;
    const radius = Math.max((maxX - minX) * 0.5, (maxZ - minZ) * 0.5) + 0.1;
    for (const solid of map.nearbySolids(cx, cz, radius, lowY, highY)) {
      if (visitor(boundsOf(solid)) === false) return false;
    }
    return true;
  }

  return { trace, queryAabb };
}

function traceWorld(worldOrIndex, origin, vector, maxDistance) {
  if (typeof worldOrIndex?.trace === 'function') return worldOrIndex.trace(origin, vector, maxDistance);
  let distance = maxDistance;
  for (const solid of worldOrIndex) distance = Math.min(distance, intersect(origin, vector, solid, distance));
  return distance;
}

function pointAt(origin, vector, distance) {
  return origin.map((coordinate, axis) => coordinate + vector[axis] * distance);
}

export function tracePracticeShot(map, pose, range = MAX_RANGE) {
  const from = eyes(pose);
  const vector = direction(pose.yaw, pose.pitch);
  let distance = Infinity;
  if (map.nearbySolids) {
    for (let start = 0; start < range; start += PRACTICE_TRACE_STEP) {
      const end = Math.min(range, start + PRACTICE_TRACE_STEP);
      const middle = (start + end) / 2;
      const [x, y, z] = pointAt(from, vector, middle);
      const halfSpan = (end - start) / 2;
      const radius = halfSpan * Math.max(Math.abs(vector[0]), Math.abs(vector[2])) + TRACE_MARGIN;
      const vertical = halfSpan * Math.abs(vector[1]) + TRACE_MARGIN;
      for (const solid of map.nearbySolids(x, z, radius, y - vertical, y + vertical)) {
        distance = Math.min(distance, intersect(from, vector, boundsOf(solid), Math.min(distance, end)));
      }
      if (distance < Infinity) break;
    }
  } else {
    for (const solid of map.solids) {
      distance = Math.min(distance, intersect(from, vector, boundsOf(solid), Math.min(distance, range)));
    }
  }
  return { from, to: pointAt(from, vector, Math.min(range, distance)), impact: distance < Infinity };
}

function actorBounds(actor) {
  const height = actor.crouched ? 1.62 : 1.98;
  return [[actor.x - 0.32, actor.y, actor.z - 0.32], [actor.x + 0.32, actor.y + height, actor.z + 0.32]];
}

/**
 * Three-zone hitbox (Head / Body / Legs) matched to the height of the prepared Valorant models
 * (feet 0.00m, head 1.75–2.00m standing / 1.45–1.66m crouched).
 * Returns the closest intersected zone along the shot ray, or null on miss.
 */
function intersectActorZones(from, vector, actor, maxDistance) {
  const crouched = Boolean(actor.crouched);
  const zones = crouched
    ? [
        ['head', [[actor.x - 0.18, actor.y + 1.24, actor.z - 0.18], [actor.x + 0.18, actor.y + 1.68, actor.z + 0.18]]],
        ['body', [[actor.x - 0.30, actor.y + 0.56, actor.z - 0.30], [actor.x + 0.30, actor.y + 1.24, actor.z + 0.30]]],
        ['leg',  [[actor.x - 0.28, actor.y,        actor.z - 0.28], [actor.x + 0.28, actor.y + 0.56, actor.z + 0.28]]],
      ]
    : [
        ['head', [[actor.x - 0.18, actor.y + 1.60, actor.z - 0.18], [actor.x + 0.18, actor.y + 2.02, actor.z + 0.18]]],
        ['body', [[actor.x - 0.30, actor.y + 0.80, actor.z - 0.30], [actor.x + 0.30, actor.y + 1.60, actor.z + 0.30]]],
        ['leg',  [[actor.x - 0.28, actor.y,        actor.z - 0.28], [actor.x + 0.28, actor.y + 0.80, actor.z + 0.28]]],
      ];
  let bestDist = maxDistance;
  let bestZone = null;
  for (let i = 0; i < zones.length; i += 1) {
    const d = intersect(from, vector, zones[i][1], bestDist);
    if (d < bestDist) {
      bestDist = d;
      bestZone = zones[i][0];
    }
  }
  return bestZone ? { distance: bestDist, zone: bestZone } : null;
}

// Counter-Strike maps use the CS2 agents' own capsules, everything else the three boxes above. `match.hitboxPose(index)` gives
// the ones on a bot's drawn bones; a bot that is not drawn stands or crouches in its rest pose.
export const usesCapsules = match => counterStrikeMaps.has(match.map?.id);
export const hitboxEnds = (match, actor, index) => (index >= 0 && actor.health > 0 && match.hitboxPose?.(index)) ||
  stanceHitboxes(actor.stanceBlend ?? Number(Boolean(actor.crouched)));
function intersectActor(match, from, vector, actor, index, maxDistance) {
  return usesCapsules(match) ? rayHitboxes(from, vector, actor, hitboxEnds(match, actor, index), maxDistance)
    : intersectActorZones(from, vector, actor, maxDistance);
}

function penetrationProfile(weapon) {
  const category = weapon?.category ?? 'Rifle';
  const name = weapon?.name ?? '';
  if (category === 'Sniper') {
    return { maxWalls: 6, wallRetention: 0.86, thicknessDecay: 0.05, minScale: 0.45, maxBodies: 5, bodyRetention: 0.88 };
  }
  if (category === 'Heavy') {
    return { maxWalls: 6, wallRetention: 0.80, thicknessDecay: 0.08, minScale: 0.38, maxBodies: 4, bodyRetention: 0.78 };
  }
  if (category === 'Rifle' || name === 'Desert Eagle' || name === 'Sheriff') {
    return { maxWalls: 6, wallRetention: 0.76, thicknessDecay: 0.11, minScale: 0.32, maxBodies: 4, bodyRetention: 0.80 };
  }
  if (category === 'Pistol') {
    return { maxWalls: 5, wallRetention: 0.65, thicknessDecay: 0.15, minScale: 0.25, maxBodies: 3, bodyRetention: 0.62 };
  }
  return { maxWalls: 4, wallRetention: 0.60, thicknessDecay: 0.18, minScale: 0.22, maxBodies: 3, bodyRetention: 0.58 };
}

// Adjacent 0.30m collision-grid cells along one wall touch or nearly touch; spans closer than this fuse into one wall.
const WALL_MERGE_GAP = 0.09;
const byEnter = (a, b) => a.enter - b.enter;

function mergeWallSpans(rawSpans) {
  if (rawSpans.length <= 1) return rawSpans;
  rawSpans.sort(byEnter);
  const merged = [rawSpans[0]];
  for (let i = 1; i < rawSpans.length; i += 1) {
    const next = rawSpans[i];
    const cur = merged[merged.length - 1];
    if (next.enter <= cur.exit + WALL_MERGE_GAP) {
      if (next.exit > cur.exit) {
        cur.exit = next.exit;
        cur.exitNormal = next.exitNormal;
      }
    } else {
      merged.push(next);
    }
  }
  return merged;
}

// The first world surface a ray reaches, as `{ distance, normal }`, for blood: null when it starts inside a solid.
export function worldCast(map) {
  return (origin, vector, maxDistance) => {
    // Only the first wall's entry matters, unless the ray starts right at the far side of one and the next wall decides.
    // (A wall exiting that close is settled after the first query, so its exit is exact.)
    let spans = collectWallSpans(map, null, origin, vector, maxDistance, { walls: 1, depth: 0 });
    if (spans[0]?.exit <= 0.005) spans = collectWallSpans(map, null, origin, vector, maxDistance, { walls: 2, depth: 0 });
    for (const span of spans) {
      if (span.exit <= 0.005) continue;
      if (span.enter <= 0.005) return null;
      return span.enter <= maxDistance ? { distance: span.enter, normal: span.enterNormal } : null;
    }
    return null;
  };
}

// Impacts a tracer keeps (takes check at most 18); blood never crowds out the wall and exit holes after it.
const MAX_TRACER_IMPACTS = 18;

// Length of ray each collision query covers when collecting wall spans or tracing a bot's line of sight through the
// collision grid. Each query is a square around its piece of the ray, so short pieces test far fewer of the 0.30 m
// collision columns the ray does not cross (on Mirage, 1 m pieces make a 140 m bullet trace about 3.5x cheaper than
// 3.5 m ones), and a first-wall scan stops closer to the wall.
const WALL_SCAN_STEP = 1;
// Solids already tested by the trace in progress. The collision grid and map props hand out the same object for a
// solid on every query, so identity is enough; collectWallSpans never runs inside itself, so one set is reused.
const scannedSolids = new Set();

/**
 * How many leading walls a wall scan that has reached `scanned` along the ray can stop with, or -1 while it must go
 * on. Every span entering before `scanned` is known by then, but a span the ray enters later can already be known too,
 * while one entering just past `scanned` may not be yet. So only a merged wall's own exit settles it: the scan must be
 * past its merge gap. Walls are disjoint and sorted, so the walls after an unsettled one exit later and are unsettled
 * too. The scan is done when at least `walls` walls are settled and so is every wall entering before `through`.
 * The last wall the caller needs may also be unsettled once nothing can come before it (it enters before `scanned`)
 * and the part already known is more than `depth` thick and reaches past `through`, as its exit matters no further.
 */
function wallScanKeep(spans, scanned, walls, through, depth) {
  if (scanned <= through) return -1;
  spans.sort(byEnter);
  let settled = 0;
  for (let i = 0; i < spans.length;) {
    const enter = spans[i].enter;
    let exit = spans[i].exit;
    for (i += 1; i < spans.length && spans[i].enter <= exit + WALL_MERGE_GAP; i += 1) {
      if (spans[i].exit > exit) exit = spans[i].exit;
    }
    if (wallSettled(exit, scanned)) {
      settled += 1;
      continue;
    }
    if (settled >= walls && enter > through) return settled;
    return settled + 1 >= walls && enter < scanned && exit > through && exit - enter > depth ? settled + 1 : -1;
  }
  return settled >= walls ? settled : -1;
}

// A little past the merge gap, so a wall is only settled when no span still to come could fuse into it.
const wallSettled = (exit, scanned) => exit + WALL_MERGE_GAP + 0.01 < scanned;

/**
 * The walls along a ray as merged spans sorted by entry. A caller that reads only the start of the list can pass
 * `walls` (how many leading walls it needs; all of them by default) and `through` (it also needs every wall entering
 * before this distance); the scan then stops once both are exact and leaves out anything later it has not finished.
 * With `depth`, the caller needs the exact exit of the last wall it needs only where that wall is at most this thick
 * (0: never) or exits before `through`; a wall known to be thicker and to reach past `through` may come back with a
 * shorter exit than it really has.
 */
function collectWallSpans(map, world, origin, vector, maxDistance, { walls = Infinity, through = -Infinity, depth = Infinity } = {}) {
  const spans = [];
  if (map?.nearbySolids) {
    scannedSolids.clear();
    let keep = -1;
    let scanned = 0;
    for (let start = 0; start < maxDistance; start += WALL_SCAN_STEP) {
      const end = Math.min(maxDistance, start + WALL_SCAN_STEP);
      const mid = (start + end) * 0.5;
      const half = (end - start) * 0.5;
      const px = origin[0] + vector[0] * mid;
      const py = origin[1] + vector[1] * mid;
      const pz = origin[2] + vector[2] * mid;
      const radius = half * Math.max(Math.abs(vector[0]), Math.abs(vector[2])) + 0.06;
      const vertical = half * Math.abs(vector[1]) + 0.06;
      for (const solid of map.nearbySolids(px, pz, radius, py - vertical, py + vertical)) {
        if (scannedSolids.has(solid)) continue;
        scannedSolids.add(solid);
        const span = intersectSlabSpan(
          origin, vector,
          solid.x - solid.w * 0.5, solid.y - solid.h * 0.5, solid.z - solid.d * 0.5,
          solid.x + solid.w * 0.5, solid.y + solid.h * 0.5, solid.z + solid.d * 0.5,
          maxDistance,
        );
        if (span) spans.push(span);
      }
      scanned = end;
      if (end < maxDistance && (keep = wallScanKeep(spans, scanned, walls, through, depth)) >= 0) break;
    }
    scannedSolids.clear();
    if (keep >= 0) {
      // Any wall past those may still grow, fuse or gain a wall before it.
      const merged = mergeWallSpans(spans);
      merged.length = keep;
      return merged;
    }
  } else if (map?.solids) {
    for (const solid of map.solids) {
      const span = intersectSlabSpan(
        origin, vector,
        solid.x - solid.w * 0.5, solid.y - solid.h * 0.5, solid.z - solid.d * 0.5,
        solid.x + solid.w * 0.5, solid.y + solid.h * 0.5, solid.z + solid.d * 0.5,
        maxDistance,
      );
      if (span) spans.push(span);
    }
  } else if (world) {
    for (const [min, max] of world) {
      const span = intersectSlabSpan(origin, vector, min[0], min[1], min[2], max[0], max[1], max[2], maxDistance);
      if (span) spans.push(span);
    }
  }
  return mergeWallSpans(spans);
}

// The collision grid's cell. A wall that does not line up with it comes out up to one cell too thick.
const COLLISION_CELL = 0.3;
// A wall thicker than this gets no exit hole, so a wall scan need not find where the bullet would come out of it.
const MAX_EXIT_HOLE_THICKNESS = 2.4;

export function traceBulletSurface(map, pose, range = MAX_RANGE) {
  const from = eyes(pose);
  const vector = direction(pose.yaw, pose.pitch);
  const spans = collectWallSpans(map, null, from, vector, range, { walls: 1, depth: MAX_EXIT_HOLE_THICKNESS });
  if (!spans.length) {
    return { from, to: pointAt(from, vector, range), impact: false, normal: null, impacts: [] };
  }
  const first = spans[0];
  const entryPos = pointAt(from, vector, first.enter);
  const impacts = [{ pos: entryPos, normal: first.enterNormal, kind: 'wall' }];
  const thickness = first.exit - first.enter;
  if (first.exit < range - 0.05 && thickness > 0.02 && thickness <= MAX_EXIT_HOLE_THICKNESS) {
    impacts.push({ pos: pointAt(from, vector, first.exit), normal: first.exitNormal, kind: 'exit' });
  }
  return { from, to: entryPos, impact: true, normal: first.enterNormal, impacts };
}

// The scoreboard's numbers for one hit, after the victim's health changed.
function noteDamage(match, actor, target, hit) {
  const id = who => who === match.player ? PLAYER : who.id;
  recordDamage(match.stats, { attacker: id(actor), victim: id(target), killed: target.health === 0, ...hit,
    teammates: other => (other === PLAYER ? 0 : match.bots.find(bot => bot.id === other)?.team) === actor.team });
}

// The runner's CS2 weapons (`cs2`) use the game's damage: zone multipliers, falloff and armour from the weapon table.
function shoot(match, actor, team, yaw, pitch, damage, range = MAX_RANGE, { headDamage = damage, legDamage = damage, melee = false, penetrate = !melee, weapon = null, cs2 = null, knife = null } = {}) {
  const from = eyes(actor);
  const vector = direction(yaw, pitch);
  // A bullet that cannot pierce needs only the first wall. One that can needs the actors on its line first: the walls
  // before the farthest of them decide the shot, so the wall scan can stop there (or at the first wall on a miss).
  let spans = penetrate ? null : collectWallSpans(match.map, match.world, from, vector, range, { walls: 1, depth: 0 });
  const maxActorDist = penetrate ? range : (spans.length ? spans[0].enter : range);

  // Collect all actors intersected along the ray so firearms can pierce lined-up targets for collaterals.
  const intersected = [];
  if (melee) {
    let bestDist = maxActorDist;
    let bestActor = null;
    // A CS2 knife tries the straight line first and then a wide hull along it.
    for (const bounds of knife ? [knifeBounds, candidate => knifeBounds(candidate, true)] : [actorBounds]) {
      for (const candidate of [match.player, ...match.bots]) {
        if (candidate === actor || candidate.health <= 0) continue;
        const hitDistance = intersect(from, vector, bounds(candidate), bestDist);
        if (hitDistance < bestDist) {
          bestDist = hitDistance;
          bestActor = candidate;
        }
      }
      if (bestActor) break;
    }
    if (bestActor) intersected.push({ actor: bestActor, distance: bestDist, zone: 'body' });
  } else {
    for (let index = -1; index < match.bots.length; index += 1) {
      const candidate = index < 0 ? match.player : match.bots[index];
      if (candidate === actor || candidate.health <= 0) continue;
      const hitResult = intersectActor(match, from, vector, candidate, index, maxActorDist);
      if (hitResult) intersected.push({ actor: candidate, distance: hitResult.distance, zone: hitResult.zone });
    }
    intersected.sort((a, b) => a.distance - b.distance);
  }
  // A pierced wall's exit counts only up to the victim behind it, and the first wall's only for its exit hole.
  spans ??= collectWallSpans(match.map, match.world, from, vector, range, intersected.length
    ? { walls: 0, through: intersected[intersected.length - 1].distance, depth: MAX_EXIT_HOLE_THICKNESS }
    : { walls: 1, depth: MAX_EXIT_HOLE_THICKNESS });
  const firstWallDist = spans.length ? spans[0].enter : range;

  const profile = penetrationProfile(weapon ?? weaponFor(match, match.weapon ?? 0));
  // On Counter-Strike maps bots keep their own damage numbers, but their bullets weaken over distance and slow whom they hit
  // like the runner's: as an AK-47, or as the pistol of a pistol round.
  const botGun = actor !== match.player && usesCapsules(match) ? weapon?.cs2 ?? 'AK-47' : null;
  // "CS2 materials": what a wall takes depends on what it is made of and how thick it is. Otherwise bullets go through every wall.
  const flight = cs2 && !melee && match.penetrationMode === 'materials' ? bulletFlight(cs2, damage, range,
    distance => wallSurfaceAt(match.map?.wallSurfaces, pointAt(from, vector, distance), vector),
    match.map?.nearbySolids ? COLLISION_CELL / Math.max(0.25, Math.abs(vector[0]), Math.abs(vector[1]), Math.abs(vector[2])) : 0) : null;
  const impacts = [];
  const hits = [];
  const victimIds = [];
  let penScale = 1;
  let penetratedWalls = 0;
  let penetratedBodies = 0;
  let wallIdx = 0;
  let endDist = firstWallDist;
  let anyActorReached = false;
  let anyHeadshot = false;
  let anyWallbang = false;
  let anyKilled = false;
  let killCount = 0;
  let totalDamage = 0;
  let primaryZone = null;
  let stoppedAtWall = false;
  let bodyStop = range;

  for (let c = 0; c < intersected.length; c += 1) {
    const cand = intersected[c];
    // Process any walls located before this actor along the ray.
    while (wallIdx < spans.length && spans[wallIdx].enter < cand.distance - 1e-4) {
      const span = spans[wallIdx];
      if (!penetrate || penetratedWalls >= profile.maxWalls || (flight && !flight.wall(span))) {
        stoppedAtWall = true;
        if (!anyActorReached) {
          endDist = span.enter;
          impacts.push({ pos: pointAt(from, vector, span.enter), normal: span.enterNormal, kind: 'wall' });
        }
        break;
      }
      penetratedWalls += 1;
      wallIdx += 1;
      const thickness = Math.max(0.02, Math.min(span.exit, cand.distance) - span.enter);
      penScale *= profile.wallRetention * Math.exp(-thickness * profile.thicknessDecay);
      impacts.push({ pos: pointAt(from, vector, span.enter), normal: span.enterNormal, kind: 'wall' });
      if (span.exit < cand.distance - 1e-4) {
        impacts.push({ pos: pointAt(from, vector, span.exit), normal: span.exitNormal, kind: 'exit' });
      }
    }
    if (stoppedAtWall || (flight && flight.at(cand.distance) <= 0)) break;

    anyActorReached = true;
    endDist = cand.distance;
    const target = cand.actor;
    const hitZone = bodyZone(cand.zone);
    const enemyHit = target.team !== team;
    const headshot = enemyHit && !melee && hitZone === 'head';
    // CS2 marks a kill as penetrated when the bullet went through anything first: a wall, or a player (a collateral).
    const wallbang = enemyHit && (penetratedWalls > 0 || penetratedBodies > 0);
    if (!melee) {
      impacts.push({
        pos: pointAt(from, vector, cand.distance),
        normal: [-vector[0], -vector[1], -vector[2]],
        kind: headshot ? 'headshot' : 'flesh',
        ...(target === match.player && { player: true }), // not drawn through the eyes it hit
      });
    }

    if (enemyHit) {
      const falloff = botGun ? rangeFalloff(CS2_WEAPON_DATA[botGun].rangeModifier, cand.distance) : 1;
      const rawDamage = (melee ? damage : (hitZone === 'head' ? headDamage : hitZone === 'leg' ? legDamage : damage)) * falloff;
      const effectiveScale = (penetratedWalls > 0 || penetratedBodies > 0) ? Math.max(profile.minScale, penScale) : 1;
      let appliedDamage = (penetratedWalls > 0 || penetratedBodies > 0)
        ? Math.max(1, Math.round(rawDamage * effectiveScale))
        : botGun ? Math.max(1, Math.round(rawDamage)) : rawDamage;
      // CS2 kevlar: an armoured torso or helmeted head takes weapon armour-ratio × 0.5 of the damage to health,
      // and the vest loses the blocked share. Legs are never armoured. The AWP's oneShot makes any hit lethal.
      const armored = !melee && hitZone !== 'leg' && (hitZone === 'head' ? Boolean(target.helmet) : true);
      const plated = armored && (target.armor ?? 0) > 0; // before this hit wears the vest down
      if (headshot && plated) impacts[impacts.length - 1].surface = 'helmet'; // it sparks instead of only bleeding
      if (cs2) {
        const { rangeModifier, headshot: headMultiplier, armorRatio } = CS2_WEAPON_DATA[cs2];
        const reaching = knife ? (isBackstab(actor, target) ? knife.back : damage)
          : flight ? flight.at(cand.distance) : damage * rangeFalloff(rangeModifier, cand.distance) * effectiveScale;
        const taken = hitDamage(reaching * zoneMultiplier(cand.zone, headMultiplier), cand.zone, armorRatio, target);
        appliedDamage = taken.health;
        if (taken.loss) target.armor = Math.max(0, target.armor - taken.loss);
      } else if (armored && (target.armor ?? 0) > 0) {
        const armorRatio = Number.isFinite(weapon?.armorRatio) ? weapon.armorRatio : 0.5;
        const taken = plainHitDamage(appliedDamage, armorRatio, target.armor);
        appliedDamage = taken.health;
        target.armor = Math.max(0, target.armor - taken.loss);
      }
      if (target !== match.player && (cs2 || botGun)) target.tag = applyTagging(target.tag ?? {}, cs2 ?? botGun, botRunSpeed(match));
      if (weapon?.oneShot) appliedDamage = Math.max(appliedDamage, target.health);
      let killed = false;
      if (target === match.player && usesCapsules(match)) {
        match.playerTag = applyTagging(match.playerTag ?? {}, weapon?.cs2 ?? 'AK-47', CS2_WEAPON_DATA[weaponFor(match, match.weapon)?.cs2]?.speed[0] ?? 250);
      }
      if (target === match.player && match.playerInvulnerable) {
        target.health = 100;
        match.health = 100;
      } else {
        const healthBefore = target.health;
        target.health = Math.max(0, target.health - appliedDamage);
        noteDamage(match, actor, target, { damage: appliedDamage, health: healthBefore, headshot });
        if (target === match.player) {
          match.health = target.health;
          // How the runner went down: the zone and the bullet's world yaw (travel direction), for the death pose.
          if (target.health === 0) {
            match.playerDeathZone = hitZone ?? 'body';
            match.playerDeathYaw = wrapYaw(yaw);
            match.playerDeathPitch = pitch;
            match.playerDeathPoint = pointAt(from, vector, cand.distance);
          }
        } else if (target.health === 0) {
          target.alive = false;
          target.deathAge = 0;
          target.deathZone = hitZone ?? 'body';
          // Whether the killing bullet went through a wall first, for the clip's kill feed.
          target.deathWallbang = wallbang;
          // View-only death facts: an uncapped clock (deathAge stops at BOT_FALL_SECONDS), the stance at the kill,
          // and the bullet's world yaw so the corpse can fall along the shot.
          target.deathElapsed = 0;
          target.deathCrouched = Boolean(target.crouched);
          target.deathYaw = wrapYaw(yaw);
          target.deathPitch = pitch;
          target.deathPoint = pointAt(from, vector, cand.distance);
          killed = true;
        }
        if (actor === match.player && target.health === 0) {
          match.playerKills += 1;
          const killEvent = {
            victimId: target.id,
            hitZone: hitZone ?? 'body',
            headshot,
            wallbang,
            collateral: hits.length > 0,
            weapon: match.weapon,
            // For the kill feed's marks: a sniper shot without the scope up, and a kill made off the ground.
            noscope: Boolean(weapon?.zoom) && (!cs2 || weapon.category === 'Sniper') && !(actor.scopeLevel || actor.scoped),
            inAir: actor.grounded === false,
          };
          match.lastKill = killEvent;
          match.lastKills ??= [];
          match.lastKills.push(killEvent);
        }
      }
      totalDamage += appliedDamage;
      anyHeadshot ||= headshot;
      anyWallbang ||= wallbang;
      anyKilled ||= killed;
      if (killed) killCount += 1;
      if (headshot || !primaryZone) primaryZone = hitZone;
      if (target.id != null) victimIds.push(target.id);
      hits.push({
        victimId: target.id ?? null,
        hitZone,
        hitbox: cand.zone,
        headshot,
        wallbang,
        killed,
        damage: appliedDamage,
        collateral: hits.length > 0,
        // For the sound of it (take-event-sources.mjs): where it struck, whether kevlar or a helmet took it, and whom.
        at: pointAt(from, vector, cand.distance),
        armored: plated,
        ...(target === match.player && { player: true }),
      });
      // CS2 blood on the floor past the victim and on the walls behind it.
      const room = MAX_TRACER_IMPACTS - 2 - impacts.length;
      if (room > 0 && appliedDamage > 0) {
        impacts.push(...bloodImpacts({
          hit: pointAt(from, vector, cand.distance), vector, damage: appliedDamage, zone: hitZone,
          cast: worldCast(match.map), limit: Math.min(5, room),
        }));
      }
    }

    penetratedBodies += 1;
    if (!penetrate || penetratedBodies >= profile.maxBodies || (flight && !flight.body(cand.distance))) { bodyStop = cand.distance; break; }
    penScale *= profile.bodyRetention;
  }

  if (!anyActorReached) {
    endDist = firstWallDist;
    if (spans.length && firstWallDist < range) {
      const first = spans[0];
      impacts.length = 0;
      impacts.push({ pos: pointAt(from, vector, first.enter), normal: first.enterNormal, kind: 'wall' });
      const thickness = first.exit - first.enter;
      if (penetrate && first.exit < range - 0.05 && thickness > 0.02 && thickness <= MAX_EXIT_HOLE_THICKNESS && (!flight || flight.wall(first))) {
        impacts.push({ pos: pointAt(from, vector, first.exit), normal: first.exitNormal, kind: 'exit' });
      }
    }
  }

  const props = match.breaksNothing ? undefined : match.map?.mapProps;
  if (props?.along && melee) {
    // A knife that finds nobody scratches the first thing in its reach.
    const [first] = anyActorReached ? [] : props.along(from, vector, Math.min(range, firstWallDist + 0.02));
    if (first) props.strike(first.row, damage, 'slash');
  } else if (props?.along) {
    const ballistics = cs2 ?? botGun;
    const through = flight && bulletFlight(cs2, damage, range, distance => wallSurfaceAt(match.map.wallSurfaces, pointAt(from, vector, distance), vector),
      COLLISION_CELL / Math.max(0.25, Math.abs(vector[0]), Math.abs(vector[1]), Math.abs(vector[2])));
    let walls = 0, kept = 1;
    shootBreakables(props, from, vector, range, 'bullet', {
      end: bodyStop,
      spans: distance => collectWallSpans(match.map, match.world, from, vector, range, { walls: 0, through: distance + 0.01, depth: MAX_EXIT_HOLE_THICKNESS }),
      passes(span) {
        if (!penetrate || through) return Boolean(through?.wall(span));
        kept *= profile.wallRetention * Math.exp(-Math.max(0.02, span.exit - span.enter) * profile.thicknessDecay);
        return (walls += 1) <= profile.maxWalls;
      },
      at: distance => through ? through.at(distance)
        : damage * (ballistics ? rangeFalloff(CS2_WEAPON_DATA[ballistics].rangeModifier, distance) : 1) * (walls ? Math.max(profile.minScale, kept) : 1),
    });
  }

  const hit = hits.length > 0;
  return {
    from, to: pointAt(from, vector, endDist), hit, impact: endDist < range,
    normal: impacts[impacts.length - 1]?.normal ?? null,
    impacts,
    wallbang: anyWallbang,
    penetratedWalls,
    hitZone: hit ? primaryZone : null,
    headshot: anyHeadshot,
    killed: anyKilled,
    kills: killCount,
    collateral: hits.length > 1,
    damage: totalDamage,
    victimId: victimIds[0] ?? null,
    victimIds,
    hits,
  };
}

function aimBonePoint(world, actor, bone = 'head') {
  if (usesCapsules(world)) return hitboxAimPoint(actor, hitboxEnds(world, actor, world.bots.indexOf(actor)), bone);
  const crouched = Boolean(actor.crouched);
  // Matched to the height of the prepared Valorant models (standing head 1.75-2.00m -> center 1.85m).
  const offsetY = bone === 'chest'
    ? (crouched ? 1.02 : 1.38)
    : (crouched ? 1.52 : 1.85);
  return [actor.x, actor.y + offsetY, actor.z];
}

function aimPointAccess(world, from, point, excludeActor = null, { wallbang = false, maxWalls = 6 } = {}) {
  const dx = point[0] - from[0];
  const dy = point[1] - from[1];
  const dz = point[2] - from[2];
  const dist = Math.hypot(dx, dy, dz);
  if (dist < 1e-4) return { ok: true, throughWall: false };
  const dir = [dx / dist, dy / dist, dz / dist];
  const margin = Math.min(0.15, dist * 0.25);
  // Never lock or magnetize through a living allied teammate blocking the shot line.
  for (const bot of world.bots ?? []) {
    if (!bot.alive || bot.health <= 0 || bot === excludeActor || bot.team !== 0) continue;
    if (intersect(from, dir, actorBounds(bot), dist - margin) < dist - margin) return { ok: false, throughWall: false };
  }
  let wallDist;
  if (world.practice) {
    const yaw = Math.atan2(-dx, -dz);
    const pitch = Math.atan2(dy, Math.hypot(dx, dz));
    const trace = tracePracticeShot(world.map, {
      x: from[0], y: from[1] - 1.62, z: from[2], eyeY: from[1], yaw, pitch,
    }, dist);
    wallDist = trace.impact
      ? Math.hypot(trace.to[0] - from[0], trace.to[1] - from[1], trace.to[2] - from[2])
      : dist;
  } else {
    wallDist = traceWorld(world.worldIndex ?? world.world, from, dir, dist);
  }
  if (wallDist >= dist - margin) return { ok: true, throughWall: false };
  if (!wallbang) return { ok: false, throughWall: true };
  // Wallbang aimbot: allow locking onto enemies behind penetrable walls within the weapon's penetration budget.
  const spans = collectWallSpans(world.map, world.world, from, dir, dist - margin, { walls: maxWalls + 1, depth: 0 });
  return { ok: spans.length <= maxWalls, throughWall: true };
}

export function findAimAssistTarget(world, pose, options = {}, { maxRange = 95, eyeY } = {}) {
  if (!world?.bots?.length || !options?.enabled) return null;
  const fovDeg = Number.isFinite(options.fov) ? Math.max(1, Math.min(90, options.fov)) : 12;
  const fovRad = (fovDeg * Math.PI) / 180;
  const auto = !options.target || options.target === 'auto';
  const preferredBone = options.target === 'chest' ? 'chest' : 'head';
  const fallbackBone = preferredBone === 'chest' ? 'head' : 'chest';
  const bones = auto ? ['head', 'chest'] : [preferredBone, fallbackBone];
  const wallbang = Boolean(options.wallbang);
  const profile = penetrationProfile(weaponFor(world, world.weapon ?? 0));
  const from = [pose.x, eyeY ?? pose.eyeY ?? pose.y + (pose.crouched ? 1.02 : 1.62), pose.z];
  const look = direction(pose.yaw, pose.pitch);

  let best = null;
  let bestScore = Infinity;

  for (const bot of world.bots) {
    if (!bot.alive || bot.health <= 0 || bot.team === 0) continue;
    for (const bone of bones) {
      const point = aimBonePoint(world, bot, bone);
      const dx = point[0] - from[0];
      const dy = point[1] - from[1];
      const dz = point[2] - from[2];
      const dist = Math.hypot(dx, dy, dz);
      if (dist < 0.35 || dist > maxRange) continue;
      const dot = Math.max(-1, Math.min(1, (look[0] * dx + look[1] * dy + look[2] * dz) / dist));
      const angle = Math.acos(dot);
      if (angle > fovRad) continue;
      const access = aimPointAccess(world, from, point, bot, { wallbang, maxWalls: profile.maxWalls });
      if (!access.ok) continue;
      // Auto picks whichever bone is actually under the crosshair, so aiming at the body stays a body shot and
      // aiming at the head stays a headshot. A tiny chest penalty keeps a dead-centre tie on the head.
      // Prefer direct-sightline targets slightly over enemies behind walls at similar crosshair angle.
      const score = angle + (auto && bone === 'chest' ? 0.0015 : 0) + (!auto && bone === fallbackBone ? 0.015 : 0)
        + (access.throughWall ? 0.12 : 0) + dist * 0.0004;
      if (score < bestScore) {
        bestScore = score;
        best = {
          bot,
          bone,
          point,
          distance: dist,
          angle,
          fovRad,
          throughWall: access.throughWall,
          targetYaw: Math.atan2(-dx, -dz),
          targetPitch: Math.max(-1.53, Math.min(1.53, Math.atan2(dy, Math.hypot(dx, dz)))),
        };
      }
      if (!auto) break;
    }
  }
  return best;
}

export function aimAssistSlowdown(world, pose, options = {}, eyeY) {
  if (!options?.enabled) return 1;
  const strength = Number.isFinite(options.strength) ? Math.max(0, Math.min(1, options.strength)) : 0;
  if (strength <= 0) return 1;
  const stickyFov = Math.min(Number.isFinite(options.fov) ? options.fov : 12, 6);
  const target = findAimAssistTarget(world, pose, { ...options, fov: stickyFov }, { eyeY });
  if (!target) return 1;
  const closeness = Math.max(0, 1 - target.angle / Math.max(1e-4, target.fovRad));
  return Math.max(0.45, 1 - closeness * strength * 0.42);
}

export function applyAimAssist(world, pose, options = {}, dt = TICK, eyeY) {
  if (!options?.enabled || dt <= 0) return null;
  const strength = Number.isFinite(options.strength) ? Math.max(0, Math.min(1, options.strength)) : 0;
  if (strength <= 0) return null;
  const target = findAimAssistTarget(world, pose, options, { eyeY });
  if (!target) return null;

  const dYaw = angleDelta(target.targetYaw, pose.yaw);
  const dPitch = target.targetPitch - pose.pitch;
  const errMag = Math.hypot(dYaw, dPitch);
  if (errMag < 0.0004) return target;

  // Smooth ease near the outer rim of the FOV cone so tracking feels cinematic instead of snapping at the edge.
  const edgeFraction = Math.max(0, 1 - target.angle / Math.max(1e-4, target.fovRad));
  const coneWeight = Math.min(1, edgeFraction * 2.2);
  const rate = (3.5 + strength * 14.5) * strength;
  const blend = 1 - Math.exp(-rate * coneWeight * dt);
  let stepYaw = dYaw * blend;
  let stepPitch = dPitch * blend;

  const wideBoost = (Number.isFinite(options.fov) && options.fov > 25) ? 1 + ((Math.min(90, options.fov) - 25) / 65) * 1.4 : 1;
  const maxStep = (0.7 + strength * 3.8 * wideBoost) * dt;
  const stepMag = Math.hypot(stepYaw, stepPitch);
  if (stepMag > maxStep) {
    const scale = maxStep / stepMag;
    stepYaw *= scale;
    stepPitch *= scale;
  }

  pose.yaw = angleDelta(pose.yaw + stepYaw, 0);
  pose.pitch = Math.max(-1.53, Math.min(1.53, pose.pitch + stepPitch));
  return target;
}

export function shotAim(pose, loadout, aimAssist = null) {
  if (WEAPONS[loadout.weapon].melee || loadout.weapon === OPERATOR_SLOT || loadout.accuracyMode === 'exact') return pose;
  if (aimAssist?.enabled && aimAssist.magnet && weaponSupportsAimAssist(loadout.weapon)) return pose;
  const { shotCount, burst } = loadout.inventory[loadout.weapon];
  const scoped = Boolean(pose.scopeLevel || pose.scoped);
  const motion = Math.min(1, Math.hypot(pose.vx ?? 0, pose.vz ?? 0) / 6.25);
  const steadyStanding = pose.grounded !== false && motion < 0.15;
  let spread;
  if (usesScope(loadout.weapon) && WEAPONS[loadout.weapon].category === 'Sniper') {
    spread = sniperSpread(pose);
  } else {
    const burstSpread = Math.min(0.014, Math.max(0, burst - 2) * 0.0018);
    const moveSpread = motion * 0.032 + (pose.grounded === false ? 0.062 : 0);
    // Standing first shot is dead-center accurate (0 random error); spray and movement widen bullets off crosshair.
    spread = steadyStanding && burst <= 1 ? 0 : (scoped ? 0.0004 : 0.001) + burstSpread + moveSpread;
  }
  if (spread === 0) return pose;
  const phase = shotCount * 2.399963229728653;
  return { ...pose, yaw: pose.yaw + Math.cos(phase) * spread,
    pitch: Math.max(-1.53, Math.min(1.53, pose.pitch + Math.sin(phase) * spread)) };
}

// The optional pinpoint rule: a first shot fired standing (and, for a sniper, scoped) goes exactly where the crosshair is.
function pinpointShot(player, weapon, gun) {
  return gun.burst <= 1 && player.grounded !== false && Math.hypot(player.vx ?? 0, player.vz ?? 0) / 6.25 < 0.15 &&
    (weapon.category !== 'Sniper' || Boolean(player.scopeLevel || player.scoped));
}

function swingCs2Knife(match, weapon, secondary) {
  const { yaw, pitch } = match.player;
  const gun = match.inventory[match.weapon];
  const swing = secondary ? CS2_KNIFE.stab : CS2_KNIFE.slash;
  const shot = shoot(match, match.player, 0, yaw, pitch, match.knifeRepeat ? swing.repeat : swing.first, swing.range,
    { melee: true, weapon, cs2: weapon.cs2, knife: swing });
  // Hitting something, a wall too, holds the knife back a little longer than swinging through air.
  if (shot.impact) {
    gun.readyExact += (swing.hit - swing.miss) * TICK_RATE;
    gun.ready = Math.ceil(gun.readyExact - 1e-6);
  }
  return { ...shot, melee: true, secondary };
}

function shootWeapon(match, weapon, secondary, aimAssist = null) {
  if (weapon.cs2 === 'Knife') return swingCs2Knife(match, weapon, secondary);
  let { yaw, pitch } = weapon.cs2 ? match.player : shotAim(match.player, match, aimAssist);
  const attack = secondary ? weapon.secondary : weapon;
  const magnet = weaponSupportsAimAssist(match.weapon) && !secondary && aimAssist?.enabled && aimAssist.magnet;
  if (magnet) {
    // Mouse 1 has a wider forgiveness cone than the passive tracking cone so a
    // deliberate shot snaps to the nearest visible head/chest instead of missing.
    const fireAssist = { ...aimAssist, fov: Math.max(aimAssist.fov ?? 12, 35) };
    const assisted = findAimAssistTarget(match, { ...match.player, yaw, pitch }, fireAssist, { maxRange: attack.range });
    if (assisted) {
      yaw = assisted.targetYaw;
      pitch = assisted.targetPitch;
    }
  }
  const dmgOpts = {
    headDamage: secondary ? attack.damage : (weapon.headDamage ?? attack.damage),
    legDamage: secondary ? attack.damage : (weapon.legDamage ?? attack.damage),
    melee: Boolean(weapon.melee),
    penetrate: !weapon.melee,
    weapon,
    cs2: weapon.cs2 ?? null,
  };
  let offsets = null;
  if (weapon.cs2) {
    // A bullet lands inside the gun's current inaccuracy, and each pellet inside its spread around that. The magnetism option
    // of aim assist and the exact setting promise exact bullets while moving, jumping and spraying; pellets keep their pattern.
    const gun = match.inventory[match.weapon];
    const exact = magnet || match.accuracyMode === 'exact' || (match.accuracyMode === 'pinpoint' && pinpointShot(match.player, weapon, gun));
    offsets = exact && !weapon.pellets ? null : shotOffsets(weapon.cs2, match.mode, exact ? 0 : match.accuracy.value,
      shotRandom(match.shotSeed, match.shotSerial), Math.trunc(match.accuracy.index));
    match.shotSerial += 1;
    accuracyShot(match.accuracy);
  }
  const first = offsets ? offsetAim(yaw, pitch, offsets[0][0], offsets[0][1]) : { yaw, pitch };
  const shot = shoot(match, match.player, 0, first.yaw, first.pitch, attack.damage, attack.range, dmgOpts);
  for (let pellet = 1; pellet < (weapon.pellets ?? 1); pellet += 1) {
    const angle = (pellet - 1) / (weapon.pellets - 1) * Math.PI * 2;
    const way = offsets ? offsetAim(yaw, pitch, offsets[pellet][0], offsets[pellet][1])
      : { yaw: yaw + Math.cos(angle) * weapon.spread, pitch: pitch + Math.sin(angle) * weapon.spread };
    const scatter = shoot(match, match.player, 0, way.yaw, way.pitch, weapon.damage, weapon.range, dmgOpts);
    shot.hit ||= scatter.hit;
    shot.headshot ||= scatter.headshot;
    shot.killed ||= scatter.killed;
    shot.kills += scatter.kills ?? 0;
    shot.wallbang ||= scatter.wallbang;
    shot.damage += scatter.damage;
    if (scatter.impacts?.length && shot.impacts.length < 18) shot.impacts.push(scatter.impacts[0]);
    if (scatter.headshot) shot.hitZone = 'head';
    else if (!shot.hitZone && scatter.hitZone) shot.hitZone = scatter.hitZone;
    if (shot.victimId === null && scatter.victimId !== null) shot.victimId = scatter.victimId;
    for (const id of scatter.victimIds ?? []) {
      if (!shot.victimIds.includes(id)) shot.victimIds.push(id);
    }
    if (scatter.hits?.length) shot.hits.push(...scatter.hits);
    shot.collateral ||= shot.victimIds.length > 1;
  }
  return { ...shot, melee: Boolean(weapon.melee), secondary };
}

function floorArea([min, max]) {
  return (max[0] - min[0]) * (max[2] - min[2]);
}

function buildNodeBuckets(nodes, cellSize = 4) {
  const buckets = new Map();
  const keyOf = (cx, cz) => `${cx},${cz}`;
  for (const node of nodes) {
    const key = keyOf(Math.floor(node.x / cellSize), Math.floor(node.z / cellSize));
    let list = buckets.get(key);
    if (!list) { list = []; buckets.set(key, list); }
    list.push(node);
  }
  return { buckets, cellSize, keyOf };
}

const PIT_MAX_NODES = 12;

/**
 * Finds small hollows a bot can drop into but not walk out of, like Inferno's fountain (a player jumps out, a bot stood
 * there all round), takes the ways in out of the graph and returns their nodes. A large area without a way back, such
 * as a floor bots could only leave by a ladder, stays.
 */
function closePits(nodes) {
  if (!nodes.length) return [];
  const incoming = nodes.map(() => []);
  for (const node of nodes) for (const edge of node.edges) incoming[edge.index].push(node);
  // Nodes with a way back to the spawn the graph was grown from.
  const returns = new Uint8Array(nodes.length);
  returns[0] = 1;
  const main = [nodes[0]];
  for (let i = 0; i < main.length; i += 1) {
    for (const from of incoming[main[i].index]) if (!returns[from.index]) { returns[from.index] = 1; main.push(from); }
  }
  const seen = new Uint8Array(nodes.length);
  const pits = [];
  for (const node of nodes) {
    if (returns[node.index] || seen[node.index]) continue;
    const group = [node];
    seen[node.index] = 1;
    for (let i = 0; i < group.length; i += 1) {
      for (const other of [...group[i].edges, ...incoming[group[i].index]]) {
        if (!returns[other.index] && !seen[other.index]) { seen[other.index] = 1; group.push(other); }
      }
    }
    if (group.length <= PIT_MAX_NODES) pits.push(...group);
  }
  for (const pit of pits) {
    for (const from of incoming[pit.index]) if (returns[from.index]) from.edges = from.edges.filter(edge => edge !== pit);
  }
  return pits;
}

function labelComponents(nodes) {
  const components = new Map();
  if (!nodes.length) return components;
  // Build undirected adjacency so drop-offs and stairs belong to the same traversable region map.
  const undirected = Array.from({ length: nodes.length }, () => []);
  for (let i = 0; i < nodes.length; i += 1) {
    const node = nodes[i];
    node.component = -1;
    for (let e = 0; e < node.edges.length; e += 1) {
      const target = node.edges[e];
      undirected[i].push(target.index);
      undirected[target.index].push(i);
    }
  }
  const queue = [];
  let compId = 0;
  for (let i = 0; i < nodes.length; i += 1) {
    if (nodes[i].component !== -1) continue;
    const list = [];
    nodes[i].component = compId;
    queue.length = 0;
    queue.push(i);
    for (let cursor = 0; cursor < queue.length; cursor += 1) {
      const u = queue[cursor];
      list.push(nodes[u]);
      const adj = undirected[u];
      for (let k = 0; k < adj.length; k += 1) {
        const v = adj[k];
        if (nodes[v].component !== -1) continue;
        nodes[v].component = compId;
        queue.push(v);
      }
    }
    components.set(compId, list);
    compId += 1;
  }
  return components;
}

function createRouteScratch(nodeCount) {
  return {
    stamp: new Uint32Array(nodeCount),
    closed: new Uint32Array(nodeCount),
    gScore: new Float32Array(nodeCount),
    parents: new Int32Array(nodeCount),
    heapNodes: [],
    heapF: [],
    runId: 0,
  };
}

function nearestWalkableNode(nav, from, { requireTravel = true, component = -1 } = {}) {
  const { buckets, cellSize, keyOf } = nav.nodeBuckets;
  const cx = Math.floor(from.x / cellSize);
  const cz = Math.floor(from.z / cellSize);
  let best = null;
  let bestScore = Infinity;
  // Search expanding local rings first (O(1) on big maps). Never run nav.travel() over all 12,000 nodes!
  const travelCandidates = requireTravel ? [] : null;
  for (let ring = 0; ring <= 4; ring += 1) {
    for (let dx = -ring; dx <= ring; dx += 1) {
      for (let dz = -ring; dz <= ring; dz += 1) {
        if (ring > 0 && Math.abs(dx) < ring && Math.abs(dz) < ring) continue;
        const list = buckets.get(keyOf(cx + dx, cz + dz));
        if (!list) continue;
        for (let i = 0; i < list.length; i += 1) {
          const node = list[i];
          if (component !== -1 && node.component !== component) continue;
          const dy = Math.abs((node.y ?? 0) - (from.y ?? 0));
          if (dy > 2.6) continue;
          const score = horizontalDistance(from, node) + dy * 1.4;
          if (requireTravel) {
            if (score < 16) travelCandidates.push({ node, score });
          } else if (score < bestScore) {
            best = node;
            bestScore = score;
          }
        }
      }
    }
    if (!requireTravel && best) return best;
    if (requireTravel && travelCandidates.length > 0) {
      travelCandidates.sort((a, b) => a.score - b.score);
      const limit = Math.min(16, travelCandidates.length);
      for (let i = 0; i < limit; i += 1) {
        const cand = travelCandidates[i];
        if (nav.travel(from, cand.node)) return cand.node;
      }
      travelCandidates.length = 0;
    }
  }
  // When requireTravel is true and local rings failed, return null so caller cleanly falls back to geometric lookup.
  if (requireTravel) return null;
  for (let i = 0; i < nav.nodes.length; i += 1) {
    const node = nav.nodes[i];
    if (component !== -1 && node.component !== component) continue;
    const score = horizontalDistance(from, node) + Math.abs((node.y ?? 0) - (from.y ?? 0)) * 2;
    if (score < bestScore) {
      best = node;
      bestScore = score;
    }
  }
  return best;
}

const GAP_STRIDES = [0.115, 0.15, 0.185];
const SLIDE_DEFLECTIONS = [
  [Math.cos(0.62), Math.sin(0.62)],
  [Math.cos(-0.62), Math.sin(-0.62)],
];

function buildWallSlide(stepDirect, stepOver = null) {
  return function tryStep(from, dx, dz, allowSlide = true) {
    const len = Math.hypot(dx, dz);
    if (len < 1e-6) return { x: from.x, y: from.y, z: from.z };
    const direct = stepDirect(from, from.x + dx, from.z + dz);
    if (direct) return direct;
    const over = stepOver?.(from, dx / len, dz / len);
    if (over) return over;
    if (!allowSlide) return null;

    // Wall-slide along X, Z, or angled deflections so bots glide past doorframes, corners, and stair rails.
    const ux = dx / len;
    const uz = dz / len;
    let best = null;
    let bestProgress = 1e-5;
    const candidates = [
      [dx, 0],
      [0, dz],
      [(dx * SLIDE_DEFLECTIONS[0][0] - dz * SLIDE_DEFLECTIONS[0][1]) * 0.78, (dx * SLIDE_DEFLECTIONS[0][1] + dz * SLIDE_DEFLECTIONS[0][0]) * 0.78],
      [(dx * SLIDE_DEFLECTIONS[1][0] - dz * SLIDE_DEFLECTIONS[1][1]) * 0.78, (dx * SLIDE_DEFLECTIONS[1][1] + dz * SLIDE_DEFLECTIONS[1][0]) * 0.78],
    ];
    for (let i = 0; i < candidates.length; i += 1) {
      const [cx, cz] = candidates[i];
      if (Math.hypot(cx, cz) < 1e-5) continue;
      const stepped = stepDirect(from, from.x + cx, from.z + cz);
      if (!stepped) continue;
      const progress = (stepped.x - from.x) * ux + (stepped.z - from.z) * uz;
      if (progress > bestProgress) {
        bestProgress = progress;
        best = stepped;
      }
    }
    return best;
  };
}

// Real CS geometry has rails, crates and thresholds between the coarse samples: walk those maps in fine steps.
const preciseRouteMaps = new Set(prepared.counterStrikeMapIds);
const usesPreciseRoutes = map => preciseRouteMaps.has(map.id);

function createNavigation(map, world, worldIndex) {
  // Short landings and narrow lips can hide a blocking step between ordinary samples.
  const walkSubstep = usesPreciseRoutes(map) ? 0.115 : WALK_SUBSTEP;
  const allSpawns = [map.spawn, ...(map.matchSpawns?.flat() ?? []), ...(map.checkpoints ?? [])]
    .filter(p => p && Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z));
  const flatArena = !map.nearbySolids && world.length <= 24 &&
    allSpawns.every(p => Math.abs(p.y - map.spawn.y) < 0.15);

  if (flatArena) {
    const y = map.spawn.y;
    const floor = world.filter(([, max]) => Math.abs(max[1] - y) < 0.001)
      .sort((a, b) => floorArea(b) - floorArea(a))[0];
    if (!floor) throw new Error(`Bot arena ${map.id ?? 'layout'} needs a walkable spawn floor.`);

    const minFloorX = floor[0][0] + 0.16;
    const maxFloorX = floor[1][0] - 0.16;
    const minFloorZ = floor[0][2] + 0.16;
    const maxFloorZ = floor[1][2] - 0.16;
    const blockers = world.filter(([min, max]) => max[1] > y + 0.08 && min[1] < y + BOT_HEIGHT)
      .map(([min, max]) => [[min[0] - BOT_RADIUS, y - 1, min[2] - BOT_RADIUS], [max[0] + BOT_RADIUS, y + 1, max[2] + BOT_RADIUS]]);
    const nodes = [];
    const grid = new Map();
    const gridKey = (col, row) => `${col},${row}`;

    function inFloor(x, z) {
      return x >= minFloorX && x <= maxFloorX && z >= minFloorZ && z <= maxFloorZ;
    }

    function canStand(x, z) {
      if (!inFloor(x, z)) return null;
      for (let i = 0; i < blockers.length; i += 1) {
        const [bMin, bMax] = blockers[i];
        if (x >= bMin[0] && x <= bMax[0] && z >= bMin[2] && z <= bMax[2]) return null;
      }
      return y;
    }

    function travel(from, to) {
      if (!inFloor(to.x, to.z)) return false;
      const origin = [from.x, y, from.z];
      const vector = [to.x - from.x, 0, to.z - from.z];
      return blockers.every(blocker => intersect(origin, vector, blocker, 1) === Infinity);
    }

    const tryStep = buildWallSlide((from, tx, tz) => {
      const target = { x: tx, y, z: tz };
      return travel(from, target) ? target : null;
    });

    function findNearestClear(x, z) {
      const clampedX = Math.max(minFloorX, Math.min(maxFloorX, x));
      const clampedZ = Math.max(minFloorZ, Math.min(maxFloorZ, z));
      if (canStand(clampedX, clampedZ) !== null) return { x: clampedX, y, z: clampedZ };
      for (const radius of [0.18, 0.36, 0.58, 0.85, 1.25]) {
        for (let k = 0; k < 12; k += 1) {
          const angle = (k * Math.PI * 2) / 12;
          const cx = clampedX + Math.cos(angle) * radius;
          const cz = clampedZ + Math.sin(angle) * radius;
          if (canStand(cx, cz) !== null) return { x: cx, y, z: cz };
        }
      }
      return null;
    }

    const width = Math.floor((floor[1][0] - floor[0][0] - 2 * BOT_RADIUS) / FLAT_NAV_STEP);
    const depth = Math.floor((floor[1][2] - floor[0][2] - 2 * BOT_RADIUS) / FLAT_NAV_STEP);
    const offsetX = (floor[0][0] + floor[1][0] - width * FLAT_NAV_STEP) / 2;
    const offsetZ = (floor[0][2] + floor[1][2] - depth * FLAT_NAV_STEP) / 2;
    for (let col = 0; col <= width; col += 1) {
      for (let row = 0; row <= depth; row += 1) {
        const node = { x: offsetX + col * FLAT_NAV_STEP, y, z: offsetZ + row * FLAT_NAV_STEP, col, row, index: nodes.length, edges: [], component: 0 };
        if (canStand(node.x, node.z) === null) continue;
        nodes.push(node);
        grid.set(gridKey(col, row), node);
      }
    }
    for (const node of nodes) {
      node.edges = NEIGHBORS.map(([dx, dz]) => grid.get(gridKey(node.col + dx, node.row + dz)))
        .filter(neighbor => neighbor && travel(node, neighbor));
    }
    const components = labelComponents(nodes);
    return {
      step: FLAT_NAV_STEP,
      nodes,
      components,
      travel,
      canStand,
      tryStep,
      findNearestClear,
      floorHeight: () => y,
      nodeBuckets: buildNodeBuckets(nodes),
      scratch: createRouteScratch(nodes.length),
    };
  }

  // Multi-elevation walkable navigation for real prepared maps (Haven, Bind, Corrode, Lotus, Abyss).
  const candidateTops = [];
  function querySolidsNear(x, z, radius, lowY, highY) {
    if (map.nearbyPlayerSolids) return map.nearbyPlayerSolids(x, z, radius, lowY, highY);
    if (map.nearbySolids) return map.nearbySolids(x, z, radius, lowY, highY);
    return worldIndex.collectSolids(x, z, radius, lowY, highY);
  }

  /**
   * Finds the highest valid walkable floor height at (x, z) near refY.
   * Treats low stair treads/ramps within BOT_STEP_HEIGHT (0.44m) of the floor as walkable steps
   * while strictly rejecting walls, crates, railings, and low ceilings overlapping the bot's body.
   */
  function sampleFloor(x, z, refY, maxStepUp = BOT_STEP_HEIGHT, maxDrop = BOT_MAX_DROP) {
    const solids = querySolidsNear(x, z, BOT_RADIUS + 0.08, refY - maxDrop - 0.25, refY + maxStepUp + BOT_HEIGHT + 0.25);
    if (!solids.length) return null;
    const minFloor = refY - maxDrop - 0.01;
    const maxFloor = refY + maxStepUp + 0.01;
    candidateTops.length = 0;

    for (let i = 0; i < solids.length; i += 1) {
      const s = solids[i];
      if (Math.abs(x - s.x) >= s.w * 0.5 + BOT_FOOT_RADIUS || Math.abs(z - s.z) >= s.d * 0.5 + BOT_FOOT_RADIUS) continue;
      const top = s.y + s.h * 0.5;
      if (top < minFloor || top > maxFloor) continue;
      let duplicate = false;
      for (let k = 0; k < candidateTops.length; k += 1) {
        if (Math.abs(candidateTops[k] - top) < 0.005) { duplicate = true; break; }
      }
      if (!duplicate) candidateTops.push(top);
    }
    if (!candidateTops.length) return null;
    if (candidateTops.length > 1) candidateTops.sort((a, b) => b - a);

    for (let c = 0; c < candidateTops.length; c += 1) {
      const y = candidateTops[c];
      const coreTopY = y + 0.06;
      const stepTopY = y + BOT_STEP_HEIGHT;
      const headY = y + BOT_HEIGHT - 0.05;
      let blocked = false;
      for (let i = 0; i < solids.length; i += 1) {
        const s = solids[i];
        const sBottom = s.y - s.h * 0.5;
        const sTop = s.y + s.h * 0.5;
        if (sTop <= coreTopY || sBottom >= headY) continue;
        const dx = Math.abs(x - s.x) - s.w * 0.5;
        const dz = Math.abs(z - s.z) - s.d * 0.5;
        if (dx >= BOT_CLEARANCE_RADIUS || dz >= BOT_CLEARANCE_RADIUS) continue;
        // Torso/head blocker taller than climbable stair step height, OR center-core obstruction.
        if (sTop > stepTopY || (dx < BOT_CORE_RADIUS && dz < BOT_CORE_RADIUS)) {
          blocked = true;
          break;
        }
      }
      if (!blocked) return y;
    }
    return null;
  }

  /**
   * Sweeps from (fromX, fromY, fromZ) to (toX, toZ) in <= 0.36m substeps (< 2 * BOT_CLEARANCE_RADIUS).
   * Climbs multi-tread stairs/ramps smoothly while blocking vertical walls, crates, railings, and voids.
   */
  function traceWalk(fromX, fromY, fromZ, toX, toZ, targetY) {
    const dist = Math.hypot(toX - fromX, toZ - fromZ);
    if (dist < 1e-6) {
      const y = sampleFloor(toX, toZ, fromY);
      if (y === null) return null;
      if (targetY !== undefined && Math.abs(y - targetY) > BOT_STEP_HEIGHT + 0.15) return null;
      return { y, bidirectional: Math.abs(y - fromY) <= BOT_STEP_HEIGHT + 0.01 };
    }
    const steps = Math.max(1, Math.ceil(dist / walkSubstep));
    const dirX = (toX - fromX) / dist, dirZ = (toZ - fromZ) / dist;
    let curY = fromY;
    let maxRise = 0;
    let maxDrop = 0;
    let endX = toX, endZ = toZ;
    for (let s = 1; s <= steps; s += 1) {
      const t = s / steps;
      const px = fromX + (toX - fromX) * t;
      const pz = fromZ + (toZ - fromZ) * t;
      let nextY = sampleFloor(px, pz, curY);
      if (nextY === null) {
        const lip = floorPastLip(px, pz, dirX, dirZ, curY);
        if (!lip) return null;
        nextY = lip.y;
        // A step that ends inside the strip lands past it, on the floor below.
        if (s === steps) { endX = lip.x; endZ = lip.z; }
      }
      const dy = nextY - curY;
      if (dy > maxRise) maxRise = dy;
      if (-dy > maxDrop) maxDrop = -dy;
      curY = nextY;
    }
    if (targetY !== undefined && Math.abs(curY - targetY) > BOT_STEP_HEIGHT + 0.15) return null;
    return {
      x: endX,
      y: curY,
      z: endZ,
      bidirectional: maxDrop <= BOT_STEP_HEIGHT + 0.01 && maxRise <= BOT_MAX_DROP + 0.01,
    };
  }

  // Where a floor drops away, the upper floor ends a foot-width short of the edge and the lower floor sits too close to
  // the ledge face to stand on, leaving a ~0.12 m strip at every drop where nothing is standable. Long spans sample past
  // it, so routes go over the edge, but a walking bot's 3 cm steps land in it and stop there for the round (Mirage T
  // spawn, the ledge at x 4.1 on the way to B). Step over such a strip onto the floor below. Walls and railings leave
  // strips of at least twice the clearance radius, wider than this look-ahead, and still block.
  const LIP_LOOKAHEAD = 2 * (BOT_CLEARANCE_RADIUS - BOT_FOOT_RADIUS) + 0.02;
  function floorPastLip(x, z, dirX, dirZ, refY) {
    for (let d = 0.04; d <= LIP_LOOKAHEAD + 1e-9; d += 0.04) {
      const lx = x + dirX * d, lz = z + dirZ * d;
      const y = sampleFloor(lx, lz, refY, 0);
      if (y !== null && y < refY - BOT_STEP_HEIGHT) return { x: lx, y, z: lz };
    }
    return null;
  }

  // Route smoothing repeatedly tests the same short spans across a static
  // layout. A drop may be one-way, and moving endpoints must always be swept.
  const staticSpans = new Map();
  function travel(from, to) {
    const fromY = from.y ?? map.spawn.y;
    const toY = to.y;
    const dist = horizontalDistance(from, to);
    if (toY !== undefined && Math.abs(toY - fromY) > dist * 1.15 + BOT_MAX_DROP + 0.35) return false;
    const fixed = nodes[from.index] === from && nodes[to.index] === to;
    const key = fixed ? from.index * NAV_MAX_NODES + to.index : -1;
    const cached = fixed ? staticSpans.get(key) : undefined;
    if (cached !== undefined) return cached;
    const clear = traceWalk(from.x, fromY, from.z, to.x, to.z, toY) !== null;
    if (fixed && staticSpans.size < 32768) staticSpans.set(key, clear);
    return clear;
  }

  const tryStep = buildWallSlide((from, tx, tz) => {
    const fromY = from.y ?? map.spawn.y;
    const walked = traceWalk(from.x, fromY, from.z, tx, tz);
    return walked && !entersPit(fromY, walked.x ?? tx, walked.y, walked.z ?? tz)
      ? { x: walked.x ?? tx, y: walked.y, z: walked.z ?? tz } : null;
  }, usesPreciseRoutes(map) ? stepOverGap : null);

  // Links between nodes are walked in 0.115 m samples, so one can cross a narrower gap in the standable floor, like the
  // foot of Baggage's catwalk stairs. A bot's own steps are 3 to 7 cm and end in that gap: it takes it in one stride, as
  // the link did. A wall or railing leaves a gap of at least twice the clearance radius, far wider than this.
  function stepOverGap(from, dirX, dirZ) {
    for (const stride of GAP_STRIDES) {
      const x = from.x + dirX * stride, z = from.z + dirZ * stride;
      const y = sampleFloor(x, z, from.y ?? map.spawn.y);
      if (y !== null) return entersPit(from.y ?? map.spawn.y, x, y, z) ? null : { x, y, z };
    }
    return null;
  }

  // Set once the graph is built. A bot's step may round a corner more tightly than its route and drop in there.
  let pits = [];
  const entersPit = (fromY, x, y, z) => pits.length > 0 && fromY - y > BOT_STEP_HEIGHT &&
    pits.some(pit => Math.abs(pit.x - x) < step && Math.abs(pit.z - z) < step && Math.abs(pit.y - y) < 0.6);

  function findNearestClear(x, z, refY) {
    const directY = sampleFloor(x, z, refY);
    if (directY !== null) return { x, y: directY, z };
    for (const radius of [0.18, 0.36, 0.58, 0.85, 1.25]) {
      let best = null;
      let bestDy = Infinity;
      for (let k = 0; k < 12; k += 1) {
        const angle = (k * Math.PI * 2) / 12;
        const cx = x + Math.cos(angle) * radius;
        const cz = z + Math.sin(angle) * radius;
        const cy = sampleFloor(cx, cz, refY, BOT_STEP_HEIGHT + 0.3, BOT_MAX_DROP);
        if (cy === null) continue;
        const dy = Math.abs(cy - refY);
        if (dy < bestDy) {
          bestDy = dy;
          best = { x: cx, y: cy, z: cz };
        }
      }
      if (best) return best;
    }
    return null;
  }

  const step = MULTI_NAV_STEP;
  const nodes = [];
  const grid = new Map(); // key(col,row) -> array of nodes at distinct elevations (supports Heaven/Hell multi-story!)
  const keyOf = (col, row) => `${col},${row}`;
  const queue = [];

  function findCellNode(col, row, y) {
    const list = grid.get(keyOf(col, row));
    if (!list) return null;
    for (let i = 0; i < list.length; i += 1) {
      if (Math.abs(list[i].y - y) < 0.95) return list[i];
    }
    return null;
  }

  function addNode(col, row, x, y, z) {
    const existing = findCellNode(col, row, y);
    if (existing) return existing;
    if (nodes.length >= NAV_MAX_NODES) return null;
    const node = { x, y, z, col, row, index: nodes.length, edges: [], component: -1 };
    nodes.push(node);
    const key = keyOf(col, row);
    let list = grid.get(key);
    if (!list) { list = []; grid.set(key, list); }
    list.push(node);
    queue.push(node);
    return node;
  }

  function seedPoint(seed) {
    const baseCol = Math.round(seed.x / step);
    const baseRow = Math.round(seed.z / step);
    const seedY = sampleFloor(seed.x, seed.z, seed.y, BOT_STEP_HEIGHT + 0.25, BOT_MAX_DROP) ?? seed.y;
    for (const [dc, dr] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const c = baseCol + dc;
      const r = baseRow + dr;
      const gx = c * step;
      const gz = r * step;
      const walked = traceWalk(seed.x, seedY, seed.z, gx, gz);
      if (walked) {
        addNode(c, r, walked.x ?? gx, walked.y, walked.z ?? gz);
        return;
      }
    }
    const clear = findNearestClear(seed.x, seed.z, seedY);
    if (clear) addNode(baseCol, baseRow, clear.x, clear.y, clear.z);
  }

  let cursor = 0;
  function expandQueue() {
    for (; cursor < queue.length && nodes.length < NAV_MAX_NODES; cursor += 1) {
      const current = queue[cursor];
      for (let n = 0; n < NEIGHBORS.length; n += 1) {
        const [dx, dz] = NEIGHBORS[n];
        const nc = current.col + dx;
        const nr = current.row + dz;
        const existingList = grid.get(keyOf(nc, nr));
        let connectedExisting = false;

        if (existingList) {
          for (let i = 0; i < existingList.length; i += 1) {
            const neighbor = existingList[i];
            if (Math.abs(neighbor.y - current.y) > BOT_MAX_DROP + 0.5) continue;
            if (current.edges.includes(neighbor)) {
              connectedExisting = true;
              continue;
            }
            const walked = traceWalk(current.x, current.y, current.z, neighbor.x, neighbor.z, neighbor.y);
            if (!walked) continue;
            current.edges.push(neighbor);
            if (walked.bidirectional && !neighbor.edges.includes(current)) {
              neighbor.edges.push(current);
            }
            connectedExisting = true;
          }
        }
        if (connectedExisting || nodes.length >= NAV_MAX_NODES) continue;

        let nx = nc * step;
        let nz = nr * step;
        let walked = traceWalk(current.x, current.y, current.z, nx, nz);
        // For orthogonal neighbors through tight doorways, probe slight lateral offsets if the grid line grazed trim.
        if (!walked && (dx === 0 || dz === 0)) {
          const perpX = dz !== 0 ? 0.34 : 0;
          const perpZ = dx !== 0 ? 0.34 : 0;
          for (const sign of [1, -1]) {
            const tx = nx + perpX * sign;
            const tz = nz + perpZ * sign;
            if (sampleFloor(tx, tz, current.y, BOT_STEP_HEIGHT * 2.5, BOT_MAX_DROP) === null) continue;
            const alt = traceWalk(current.x, current.y, current.z, tx, tz);
            if (alt) {
              nx = tx;
              nz = tz;
              walked = alt;
              break;
            }
          }
        }
        if (!walked) continue;
        // A walk that ends past a ledge's edge stops on the floor below: the node belongs there, not in the gap.
        const neighbor = addNode(nc, nr, walked.x ?? nx, walked.y, walked.z ?? nz);
        if (!neighbor) continue;
        if (!current.edges.includes(neighbor)) current.edges.push(neighbor);
        if (walked.bidirectional && !neighbor.edges.includes(current)) {
          neighbor.edges.push(current);
        }
      }
    }
  }

  // Flood-fill the player's playable spawn component FIRST so disconnected cavities never starve the main map!
  if (allSpawns.length > 0) {
    seedPoint(allSpawns[0]);
    expandQueue();
  }
  for (let i = 1; i < allSpawns.length && nodes.length < NAV_MAX_NODES; i += 1) {
    seedPoint(allSpawns[i]);
  }
  expandQueue();

  if (usesPreciseRoutes(map)) pits = closePits(nodes);
  const components = labelComponents(nodes);
  return {
    step,
    nodes,
    components,
    travel,
    // The cached spans were walked against the map's props as they stood then (a door open, a crate broken).
    resetTravelCache: () => staticSpans.clear(),
    canStand: (x, z, refY) => sampleFloor(x, z, refY),
    tryStep,
    findNearestClear,
    floorHeight(x, z, refY) {
      const h = sampleFloor(x, z, refY);
      return h !== null ? h : refY;
    },
    nodeBuckets: buildNodeBuckets(nodes, 4),
    scratch: createRouteScratch(nodes.length),
  };
}

function pointNearSegment2D(px, pz, ax, az, bx, bz, radius) {
  const abx = bx - ax;
  const abz = bz - az;
  const lenSq = abx * abx + abz * abz;
  if (lenSq < 1e-6) return Math.hypot(px - ax, pz - az) < radius;
  const t = Math.max(0, Math.min(1, ((px - ax) * abx + (pz - az) * abz) / lenSq));
  return Math.hypot(px - (ax + abx * t), pz - (az + abz * t)) < radius;
}

/**
 * Fast A* pathfinding over the connected navgraph with zero per-call typed-array allocation,
 * soft squad-congestion avoidance (so bots split across lanes instead of walking single-file),
 * and short-range corner smoothing (string-pulling) around cover & stairs.
 */
function route(nav, from, target, avoidPoints = null) {
  const fromY = from.y ?? 0;
  const targetY = target.y ?? fromY;
  const directDist = horizontalDistance(from, target);
  const directCrowded = Boolean(avoidPoints?.length && directDist > 4 &&
    avoidPoints.some(pt => pointNearSegment2D(pt.x, pt.z, from.x, from.z, target.x, target.z, 2.2)));
  if (!directCrowded && directDist <= 14 && Math.abs(targetY - fromY) <= directDist * 0.9 + BOT_STEP_HEIGHT && nav.travel(from, target)) {
    return [target];
  }
  const start = nearestWalkableNode(nav, from, { requireTravel: true })
    ?? nearestWalkableNode(nav, from, { requireTravel: false });
  if (!start) return [];

  const goalNode = nearestWalkableNode(nav, target, { requireTravel: true, component: start.component })
    ?? nearestWalkableNode(nav, target, { requireTravel: false, component: start.component });
  const goalX = goalNode ? goalNode.x : target.x;
  const goalY = goalNode ? (goalNode.y ?? targetY) : targetY;
  const goalZ = goalNode ? goalNode.z : target.z;

  const { stamp, closed, gScore, parents, heapNodes, heapF } = nav.scratch;
  let run = (nav.scratch.runId + 1) >>> 0;
  if (run === 0) {
    stamp.fill(0);
    closed.fill(0);
    run = 1;
  }
  nav.scratch.runId = run;

  let heapSize = 0;
  function heapPush(nodeIdx, f) {
    let pos = heapSize++;
    while (pos > 0) {
      const parent = (pos - 1) >> 1;
      if (heapF[parent] <= f) break;
      heapNodes[pos] = heapNodes[parent];
      heapF[pos] = heapF[parent];
      pos = parent;
    }
    heapNodes[pos] = nodeIdx;
    heapF[pos] = f;
  }
  function heapPop() {
    const topNode = heapNodes[0];
    heapSize -= 1;
    if (heapSize > 0) {
      const lastNode = heapNodes[heapSize];
      const lastF = heapF[heapSize];
      let pos = 0;
      const half = heapSize >> 1;
      while (pos < half) {
        let child = (pos << 1) + 1;
        const right = child + 1;
        if (right < heapSize && heapF[right] < heapF[child]) child = right;
        if (lastF <= heapF[child]) break;
        heapNodes[pos] = heapNodes[child];
        heapF[pos] = heapF[child];
        pos = child;
      }
      heapNodes[pos] = lastNode;
      heapF[pos] = lastF;
    }
    return topNode;
  }

  stamp[start.index] = run;
  parents[start.index] = start.index;
  gScore[start.index] = 0;
  const startH = Math.hypot(start.x - goalX, start.z - goalZ) + Math.abs((start.y ?? 0) - goalY) * 1.2;
  heapPush(start.index, startH);

  let best = start;
  let bestTargetScore = Math.hypot(start.x - target.x, start.z - target.z) + Math.abs((start.y ?? 0) - targetY) * 1.4;

  // A search visits each node at most once, about a millisecond at worst. It used to stop after 1400 nodes, which left bots
  // on the floor above or below their goal on maps like Nuke, where the way there is long.
  while (heapSize > 0) {
    const u = heapPop();
    if (closed[u] === run) continue;
    closed[u] = run;
    const node = nav.nodes[u];

    const tScore = Math.hypot(node.x - target.x, node.z - target.z) + Math.abs((node.y ?? 0) - targetY) * 1.4;
    if (tScore < bestTargetScore) {
      best = node;
      bestTargetScore = tScore;
    }
    if (goalNode && u === goalNode.index) {
      best = node;
      break;
    }

    const gU = gScore[u];
    const edges = node.edges;
    for (let e = 0; e < edges.length; e += 1) {
      const edge = edges[e];
      const v = edge.index;
      if (closed[v] === run) continue;
      let edgeCost = Math.hypot(edge.x - node.x, edge.z - node.z) + Math.abs((edge.y ?? 0) - (node.y ?? 0)) * 0.85;
      if (avoidPoints?.length) {
        for (let a = 0; a < avoidPoints.length; a += 1) {
          const ap = avoidPoints[a];
          const adx = edge.x - ap.x;
          const adz = edge.z - ap.z;
          const adSq = adx * adx + adz * adz;
          if (ap.blocked && adSq < 1) edgeCost += 30;
          else if (adSq < 12.96) edgeCost += (3.6 - Math.sqrt(adSq)) * 1.45;
        }
      }
      const tentativeG = gU + edgeCost;
      if (stamp[v] !== run || tentativeG < gScore[v]) {
        stamp[v] = run;
        parents[v] = u;
        gScore[v] = tentativeG;
        const h = Math.hypot(edge.x - goalX, edge.z - goalZ) + Math.abs((edge.y ?? 0) - goalY) * 1.2;
        heapPush(v, tentativeG + h);
      }
    }
  }

  const raw = [];
  let cur = best;
  while (cur.index !== start.index) {
    raw.push(cur);
    cur = nav.nodes[parents[cur.index]];
  }
  raw.push(start);
  raw.reverse();
  if (horizontalDistance(best, target) > 0.25 && horizontalDistance(best, target) <= 10 && nav.travel(best, target)) {
    raw.push(target);
  }
  if (raw.length <= 1 && horizontalDistance(from, target) > 1.2) return [];
  if (raw.length <= 2) return raw;

  // Short-range line-of-sight smoothing to eliminate grid zigzagging around doorways and stairs.
  const smoothed = [];
  let i = 0;
  // Skip start node immediately if the bot can already travel cleanly to raw[1] or raw[2].
  let anchor = from;
  for (let skip = Math.min(raw.length - 1, 2); skip >= 1; skip -= 1) {
    if (horizontalDistance(from, raw[skip]) <= 6.5 && nav.travel(from, raw[skip])) {
      i = skip;
      break;
    }
  }
  smoothed.push(raw[i]);
  anchor = raw[i];
  while (i < raw.length - 1) {
    let nextIdx = i + 1;
    const maxLook = Math.min(raw.length - 1, i + 4);
    for (let j = maxLook; j > i + 1; j -= 1) {
      if (horizontalDistance(anchor, raw[j]) <= 7.5 && nav.travel(anchor, raw[j])) {
        nextIdx = j;
        break;
      }
    }
    smoothed.push(raw[nextIdx]);
    anchor = raw[nextIdx];
    i = nextIdx;
  }
  return smoothed;
}

const BOT_ROLES = Object.freeze(['entry', 'flank-left', 'flank-right', 'anchor', 'lurker']);

// Every round rolls its own seed, so roles, site setups, patrol picks, lanes and timings change from round to round instead
// of replaying the same script. `createMatch(map, { seed })` pins the match seed (tests, benchmarks); rounds still differ.
function mixSeed(a, b) {
  let h = Math.imul((a ^ 0x9e3779b9) >>> 0, 0x85ebca6b) ^ (b | 0);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}
/** A stable 0..1 value for this round and the given keys (bot id, node index...). */
export function roundRandom(match, ...keys) {
  let h = match.roundSeed >>> 0;
  for (const key of keys) h = mixSeed(h, Math.round(key * 1024));
  return h / 4294967296;
}
/** A small non-negative integer that changes every round, for the modulo-based picks below. */
const roundSalt = match => (match.roundSeed >>> 0) % 65521;
function roundRoleOrder(match) {
  const order = BOT_ROLES.map((_, i) => i);
  for (let i = order.length - 1; i > 0; i -= 1) {
    const j = Math.floor(roundRandom(match, 911, i) * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  return order;
}
const BOT_ROLE_SPEED = Object.freeze({
  entry: 5.15,
  'flank-left': 4.8,
  'flank-right': 4.7,
  anchor: 4.25,
  lurker: 3.65,
});
const BOT_ROLE_START_DELAY = Object.freeze({
  entry: 8,
  'flank-left': 36,
  'flank-right': 68,
  anchor: 96,
  lurker: 145,
});

export const ENEMY_ARMOR_MODES = Object.freeze(['off', 'kevlar', 'helmet']);
let enemyArmorMode = 'off';

/** How much kevlar (and whether a helmet) every enemy target carries. Off keeps the old 100 HP target. */
export function setEnemyArmor(mode) {
  enemyArmorMode = ENEMY_ARMOR_MODES.includes(mode) ? mode : 'off';
  return enemyArmorMode;
}

export function enemyArmorModeValue() {
  return enemyArmorMode;
}

function armorFields(mode = enemyArmorMode) {
  if (mode === 'helmet') return { armor: 100, helmet: true };
  if (mode === 'kevlar') return { armor: 100, helmet: false };
  return { armor: 0, helmet: false };
}

/** Applies the current enemy armour setting to bots that already exist, for a live settings change. */
export function refreshEnemyArmor(bots) {
  for (const bot of bots ?? []) {
    if (bot?.team === 1) Object.assign(bot, armorFields());
  }
}

function newBot(spawn, id, team = id < 4 ? 0 : 1, roleIndex = id) {
  const role = BOT_ROLES[((roleIndex % BOT_ROLES.length) + BOT_ROLES.length) % BOT_ROLES.length];
  const bot = {
    ...spawn, id, team, role,
    moveSpeed: BOT_ROLE_SPEED[role] ?? 4.75,
    startDelayTicks: BOT_ROLE_START_DELAY[role] ?? 24,
    health: 100, alive: true, weapon: 0, shot: false,
    yaw: spawn.yaw ?? (team === 0 ? 0 : Math.PI), pitch: 0,
    target: null, targetSince: 0, fireAt: 0, planAt: id * 7, path: [],
    visibleEnemy: null, visibleHeight: 0,
    strafeDir: id % 2 === 0 ? 1 : -1,
    strafeUntil: 0,
    burstShots: 0,
    stuckTicks: 0,
    progressX: spawn.x,
    progressZ: spawn.z,
    progressTick: 0,
    patrolGoal: null,
    tacticalGoal: null,
    tacticalUntil: 0,
    holdUntil: 0,
    scanBaseYaw: spawn.yaw ?? (team === 0 ? 0 : Math.PI),
    scanPhase: id * 1.37,
    lastSeenPos: null,
    lastSeenTick: -Infinity,
    alertedTick: -Infinity,
    damagedTick: -Infinity,
    heardTick: -Infinity,
    alertScan: false,
    targetReactionTicks: 46,
    minPlanAt: 0,
    replanFailCount: 0,
    crouched: false,
    crouchUntil: 0,
    shotsInMag: 0,
    reloadingUntil: 0,
    retreatUntil: 0,
    suppressShots: 0,
    siteSpot: null,
    siteArrived: false,
    siteWatchYaw: spawn.yaw ?? (team === 0 ? 0 : Math.PI),
    siteShiftAt: 0,
  };
  if (team === 1) Object.assign(bot, armorFields());
  return bot;
}

export function createPracticeLoadout(map, preferredMelee) {
  const inventory = WEAPONS.map((_, index) => {
    const weapon = weaponFor(map, index);
    // altFire: burst mode on, or the silencer off. readyExact: the next shot's time in ticks before rounding.
    return { ammo: weapon.magazine, reserve: weapon.reserve,
      ready: 0, readyExact: 0, reloadUntil: 0, shotCount: 0, burst: 0, lastShot: -Infinity, altFire: false, burstLeft: 0, burstAt: 0 };
  });
  const teamKnife = map?.team === 'ct' ? 35 : 34;
  const defaultKnife = map?.weapons?.has(teamKnife) ? teamKnife : FIREFLY_SLOT;
  const availableMelee = Number.isInteger(preferredMelee) && map?.weapons?.has(preferredMelee) && WEAPONS[preferredMelee]?.melee;
  const meleeWeapon = availableMelee ? preferredMelee : defaultKnife;
  const sidearmWeapon = map?.team === 'ct' && map?.weapons?.has(USP_SLOT) ? USP_SLOT : 1;
  const loadout = { inventory, weapon: 0, primaryWeapon: 0, sidearmWeapon, meleeWeapon, grenadeWeapon: null,
    tick: 0, fireWasHeld: false, secondaryWasHeld: false, shot: false, shotSecondary: false, knifeRepeat: false,
    accuracy: createAccuracy(), mode: 0, shotSerial: 0, shotSeed: 0, playerTag: null, unsilenced: false, altToggled: null };
  publishWeapon(loadout);
  return loadout;
}

export function createPracticeRange(map, loadout = createPracticeLoadout(map)) {
  return Object.assign(loadout, { practice: true, map, bots: [], botTracers: [], player: {}, health: 100, playerKills: 0, shotTrace: null, stats: createMatchStats() });
}

const practiceSpotTaken = (range, point, except) => range.bots.some(bot => bot !== except &&
  Math.abs(bot.y - point.y) < BOT_HEIGHT && horizontalDistance(bot, point) < 0.72);

export function placePracticeBot(range, point) {
  if (range.bots.length >= MAX_PRACTICE_BOTS || practiceSpotTaken(range, point)) return false;
  range.bots.push(newPracticeTarget(range, point, range.bots.length));
  return true;
}

/** Stands target `index` at another point, alive. It keeps its place in the list, so a running recording shows the same target. */
export function movePracticeBot(range, index, point) {
  const bot = range.bots[index];
  if (!bot || practiceSpotTaken(range, point, bot)) return false;
  range.bots[index] = newPracticeTarget(range, point, bot.id);
  return true;
}

function newPracticeTarget(range, point, id) {
  const bot = newBot(point, id);
  bot.team = 1;
  Object.assign(bot, armorFields());
  bot.fireAt = range.tick + Math.ceil(0.42 * TICK_RATE);
  return bot;
}

/**
 * Respawns defeated practice targets whose death age reached `minDeathAge`. With `corpseClips` (CS2 team rigs, whose
 * corpses are ragdolls that take a few seconds to fall and settle) an automatic respawn also waits until it has settled.
 */
export function respawnPracticeTargets(range, minDeathAge = 0, { corpseClips = false } = {}) {
  let count = 0;
  for (let index = 0; index < range.bots.length; index += 1) {
    const bot = range.bots[index];
    if (bot.alive || (bot.deathAge ?? BOT_FALL_SECONDS) < minDeathAge) continue;
    if (corpseClips && minDeathAge > 0 && (bot.deathElapsed ?? bot.deathAge ?? BOT_FALL_SECONDS) < corpseSeconds()) continue;
    respawnPracticeTarget(range, index, { force: true });
    count++;
  }
  return count;
}

export function respawnPracticeTarget(range, index, { force = false } = {}) {
  const bot = range.bots[index];
  if (!bot || (!force && bot.alive)) return false;
  const { x, y, z, scanBaseYaw, id } = bot;
  range.bots[index] = newPracticeTarget(range, { x, y, z, yaw: scanBaseYaw }, id);
  return true;
}

export function respawnAllPracticeTargets(range) {
  let count = 0;
  for (let index = 0; index < range.bots.length; index += 1) {
    if (respawnPracticeTarget(range, index, { force: true })) count++;
  }
  return count;
}

// Whether nothing solid stands between a practice bot's eyes and the runner at `height`.
function practiceSightClear(range, bot, height) {
  return sightClear(range, eyes(bot), [range.player.x, height, range.player.z]);
}

/** Whether no wall of a match or practice range, and no smoke, is between two points. */
export function sightClear({ map, world, utility }, from, to) {
  const vector = to.map((part, axis) => part - from[axis]);
  const length = Math.hypot(...vector);
  if (length < 1e-6) return true;
  const spans = collectWallSpans(map, world, from, vector.map(part => part / length), length, { walls: 1, depth: 0 });
  return (!spans.length || spans[0].enter >= length) && !utility?.hides(from, to);
}

// How the runner's CS2 weapons are played, from the settings: the first shot, walls, a seed for this session's bullets and
// where to read the drawn bots' hitboxes.
function applyGunplay(match, { accuracy, penetration, shotSeed, hitboxPose }) {
  match.accuracyMode = accuracy;
  match.penetrationMode = penetration;
  if (hitboxPose) match.hitboxPose = hitboxPose;
  if (shotSeed !== undefined) match.shotSeed = mixSeed(shotSeed, match.round ?? 0);
}

export function stepPracticeRange(range, player, input, enemyFire, options = {}) {
  applyGunplay(range, options);
  advanceBotEffects(range);
  if (options.respawnTargets) respawnPracticeTargets(range, BOT_FALL_SECONDS, { corpseClips: Boolean(options.corpseClips) });
  if (options?.playerInvulnerable) {
    range.playerInvulnerable = true;
    range.health = 100;
  }
  Object.assign(range.player, player, { health: range.health, team: 0 });
  stepPracticeLoadout(range, { ...input, canAttack: input.canAttack !== false && range.health > 0 });
  const weapon = weaponFor(range, range.weapon);
  settleAccuracy(range, weapon, input);
  range.shotTrace = range.shot && (range.bots.length || weapon.cs2) && weapon.category !== 'Grenade'
    ? shootWeapon(range, weapon, range.shotSecondary, options?.aimAssist) : null;
  for (const bot of range.bots) {
    if (!bot.alive || range.health <= 0) continue;
    if (range.tick < (bot.blindUntil ?? 0)) { bot.practiceSees = bot.practiceSeenAt = null; continue; }
    const distance = horizontalDistance(bot, range.player);
    if (distance > BOT_VIEW) { bot.practiceSees = null; continue; }
    const height = range.player.y + (range.player.crouched ? 0.75 : 1.22);
    const alignment = face(bot, range.player.x, height, range.player.z);
    // Practice bots react like the match bots: the clock starts when they can see the runner and aim at them, and like
    // theirs the sight line is traced at 16 Hz, staggered by bot (a trace costs up to a millisecond on Train). A bot
    // traces at once when it first lines up, and again before it fires, so it never shoots at a stale sighting.
    const linedUp = enemyFire && alignment <= 0.035;
    if (!linedUp) bot.practiceSees = null;
    else if (bot.practiceSees == null || (range.tick + bot.id) % LOS_SCAN_STRIDE === 0) {
      bot.practiceSees = practiceSightClear(range, bot, height);
      bot.practiceSightTick = range.tick;
    }
    if (!bot.practiceSees) { bot.practiceSeenAt = null; continue; }
    bot.practiceSeenAt ??= range.tick;
    if (range.tick < bot.fireAt || range.tick < bot.practiceSeenAt + botReactionTicks(range, bot, 0.1, distance)) continue;
    if (bot.practiceSightTick !== range.tick && !(bot.practiceSees = practiceSightClear(range, bot, height))) {
      bot.practiceSeenAt = null;
      continue;
    }
    bot.fireAt = range.tick + Math.ceil(0.28 * TICK_RATE);
    const ray = shoot(range, bot, bot.team, bot.yaw, bot.pitch, 22, Math.hypot(distance, height - (bot.y + 1.62)) + 0.4, { penetrate: false });
    bot.shot = ray.hit;
    range.botTracers.push({ from: ray.from, to: ray.to, impact: ray.impact, impacts: ray.impacts, hits: ray.hits, shooter: bot.id });
  }
}

const SITE_SETUP_DELAY = Object.freeze({
  entry: 6,
  'flank-left': 24,
  'flank-right': 44,
  anchor: 68,
  lurker: 94,
});
const SITE_SETUP_SPEED = Object.freeze({
  entry: 5.15,
  'flank-left': 4.85,
  'flank-right': 4.75,
  anchor: 4.5,
  lurker: 4.25,
});

function resolveMatchSites(map, nav, mainComp) {
  const mainPool = mainComp !== -1 ? (nav.components?.get(mainComp) ?? []) : nav.nodes;
  if (!mainPool.length) return [];

  const snapSite = (raw, maxSnapDist = 22) => {
    const node = nearestWalkableNode(nav, raw, { requireTravel: false, component: mainComp });
    if (!node) return null;
    if (horizontalDistance(raw, node) > maxSnapDist) return null;
    return { id: raw.id, name: raw.name, x: node.x, y: node.y, z: node.z };
  };

  // 1. The map's own bomb sites, else the areas its pack names for the fight (hostages, the middle of the map), else the
  //    built-in site table. A map with one site (wingman) plays on that one.
  const authored = Array.isArray(map.sites) && map.sites.length ? map.sites : map.objectives;
  const explicit = authored?.length ? authored : MAP_SITES[map.id];
  if (explicit?.length) {
    const resolved = explicit.map(s => snapSite(s, 22)).filter(Boolean);
    if (resolved.length >= Math.min(2, explicit.length)) return resolved;
  }

  // 2. Derived map checkpoints (excluding spawn) that live inside mainComp and are well separated.
  const cpCandidates = (map.checkpoints ?? []).filter(cp => cp && cp.id !== 'spawn');
  if (cpCandidates.length >= 2) {
    const picked = [];
    for (const cp of cpCandidates) {
      const snapped = snapSite({ id: cp.id, name: cp.name, x: cp.x, y: cp.y, z: cp.z }, 10);
      if (!snapped) continue;
      if (horizontalDistance(snapped, map.spawn) < 12) continue;
      if (picked.some(other => horizontalDistance(other, snapped) < 14)) continue;
      picked.push(snapped);
      if (picked.length >= 2) break;
    }
    if (picked.length >= 2) {
      return [
        { id: 'a', name: 'A Site', x: picked[0].x, y: picked[0].y, z: picked[0].z },
        { id: 'b', name: 'B Site', x: picked[1].x, y: picked[1].y, z: picked[1].z },
      ];
    }
  }

  // 3. Procedural lateral site anchors for Abyss / custom arenas without authored sites.
  const enemies = map.matchSpawns?.[1] ?? [];
  const enemyCenter = enemies.length
    ? {
        x: enemies.reduce((s, p) => s + p.x, 0) / enemies.length,
        z: enemies.reduce((s, p) => s + p.z, 0) / enemies.length,
      }
    : { x: map.spawn.x, z: map.spawn.z - 16 };
  const ax = enemyCenter.x - map.spawn.x;
  const az = enemyCenter.z - map.spawn.z;
  const axisLen = Math.max(1e-4, Math.hypot(ax, az));
  const fwdX = ax / axisLen;
  const fwdZ = az / axisLen;
  const rightX = -fwdZ;
  const rightZ = fwdX;
  const midX = map.spawn.x + fwdX * axisLen * 0.55;
  const midZ = map.spawn.z + fwdZ * axisLen * 0.55;

  const pickSide = sign => {
    let best = null;
    let bestScore = -Infinity;
    for (let i = 0; i < mainPool.length; i += 1) {
      const node = mainPool[i];
      if (node.edges.length < 3) continue;
      const dx = node.x - midX;
      const dz = node.z - midZ;
      const lat = (dx * rightX + dz * rightZ) * sign;
      const fwd = dx * fwdX + dz * fwdZ;
      if (lat < 1.5) continue;
      const score = Math.min(24, lat) * 1.3 - Math.abs(fwd) * 0.45 + Math.min(4, node.edges.length * 0.4);
      if (score > bestScore) {
        bestScore = score;
        best = node;
      }
    }
    return best;
  };
  const leftSite = pickSide(-1);
  const rightSite = pickSide(1);
  const fallbackSites = [];
  if (leftSite) fallbackSites.push({ id: 'a', name: 'A Site', x: leftSite.x, y: leftSite.y, z: leftSite.z });
  if (rightSite) fallbackSites.push({ id: 'b', name: 'B Site', x: rightSite.x, y: rightSite.y, z: rightSite.z });
  return fallbackSites;
}

function selectActiveSite(match) {
  if (!match.sites?.length || match.targetSite === 'roam') return null;
  if (!match.targetSite || match.targetSite === 'auto') {
    return match.sites[(Math.max(1, match.round) - 1 + (match.seed ?? 0)) % match.sites.length];
  }
  return match.sites.find(site => site.id === match.targetSite) ?? match.sites[0];
}

function collectSiteNodes(nav, siteNode, site, maxPathDist = 13.5, maxHeightDelta = 3.6) {
  if (!siteNode) return [];
  const distByIdx = new Map([[siteNode.index, 0]]);
  const queue = [siteNode];
  const results = [];
  for (let cursor = 0; cursor < queue.length; cursor += 1) {
    const cur = queue[cursor];
    const curDist = distByIdx.get(cur.index);
    const euclid = horizontalDistance(cur, site);
    if (cur.edges.length >= 2) results.push({ node: cur, dist: euclid, pathDist: curDist });
    for (let e = 0; e < cur.edges.length; e += 1) {
      const next = cur.edges[e];
      if (Math.abs(next.y - site.y) > maxHeightDelta) continue;
      const stepDist = horizontalDistance(cur, next);
      const nextDist = curDist + stepDist;
      if (nextDist > maxPathDist) continue;
      const prev = distByIdx.get(next.index);
      if (prev !== undefined && prev <= nextDist) continue;
      distByIdx.set(next.index, nextDist);
      queue.push(next);
    }
  }
  return results;
}

/**
 * Assigns each living enemy bot a distinct, well-spaced defensive setup position around
 * `match.activeSite` (front choke, left crossfire, right crossfire, back-site anchor, off-angle)
 * using walkable-edge BFS from the site center so spots stay strictly inside the actual bomb site
 * rather than leaking through walls into unrelated rooms.
 */
const WATCH_OFFSETS = [0, 0.34, -0.34, 0.72, -0.72, 1.18, -1.18];

// Picks the clearest real corridor / choke sightline near `preferredYaw` so bots never stare into walls.
function pickBestWatchYaw(worldOrIndex, spot, preferredYaw) {
  if (!worldOrIndex) return preferredYaw;
  const from = [spot.x, (spot.y ?? 0) + 1.56, spot.z];
  let bestYaw = preferredYaw;
  let bestScore = -Infinity;
  for (let i = 0; i < WATCH_OFFSETS.length; i += 1) {
    const offset = WATCH_OFFSETS[i];
    const yaw = angleDelta(preferredYaw + offset, 0);
    const dir = [-Math.sin(yaw), 0, -Math.cos(yaw)];
    const clearDist = traceWorld(worldOrIndex, from, dir, 16);
    const score = Math.min(16, clearDist) - Math.abs(offset) * 3.4;
    if (score > bestScore) {
      bestScore = score;
      bestYaw = yaw;
    }
  }
  return bestYaw;
}

function assignSiteSetupSpots(match, { resetPaths = false } = {}) {
  const enemies = match.bots.filter(bot => bot.team === 1 && bot.alive);
  const site = match.activeSite;
  if (!site) {
    for (const bot of enemies) {
      bot.siteSpot = null;
      bot.siteArrived = false;
      bot.siteShiftAt = 0;
      if (resetPaths) {
        bot.path = [];
        bot.planAt = match.tick;
        bot.minPlanAt = match.tick;
        bot.replanFailCount = 0;
        bot.holdUntil = 0;
      }
    }
    return;
  }

  const siteNode = nearestWalkableNode(match.nav, site, { requireTravel: false, component: match.mainComp ?? -1 });
  let localNodes = collectSiteNodes(match.nav, siteNode, site, 13.5, 3.6);
  if (localNodes.length < 10) {
    localNodes = collectSiteNodes(match.nav, siteNode, site, 18.0, 4.5);
  }
  if (!localNodes.length && siteNode) localNodes.push({ node: siteNode, dist: 0, pathDist: 0 });
  match.activeSiteNodes = localNodes;

  // Approach axis points from the bomb site toward the attacker spawn (where the player enters from).
  const appDx = match.player.x - site.x;
  const appDz = match.player.z - site.z;
  const appLen = Math.max(1e-4, Math.hypot(appDx, appDz));
  const appX = appDx / appLen;
  const appZ = appDz / appLen;
  const rightX = -appZ;
  const rightZ = appX;

  const chosen = [];
  const roundSpin = roundRandom(match, 77) < 0.5 ? -1 : 1;

  for (let idx = 0; idx < enemies.length; idx += 1) {
    const bot = enemies[idx];
    const role = bot.role ?? BOT_ROLES[idx % BOT_ROLES.length];
    let picked = null;

    for (const minGap of [3.4, 2.4, 1.5, 0]) {
      let best = null;
      let bestScore = -Infinity;
      for (let i = 0; i < localNodes.length; i += 1) {
        const { node, dist } = localNodes[i];
        if (minGap > 0 && chosen.some(other => horizontalDistance(other, node) < minGap)) continue;
        const dx = node.x - site.x;
        const dz = node.z - site.z;
        const fwd = dx * appX + dz * appZ;     // positive = toward attacker entrance
        const lat = (dx * rightX + dz * rightZ) * roundSpin;
        const elevated = node.y - site.y;

        // Prefer spots adjacent to partial cover (boxes/pillars/corners: 3..6 edges) over exposed open centers (8 edges).
        let score = (node.edges.length >= 3 && node.edges.length <= 6) ? 3.0
          : (node.edges.length >= 7 ? 1.1 : -1.5);
        if (role === 'entry') {
          // Front site / entrance contact holder
          score += fwd * 1.15 - Math.abs(lat) * 0.45 - Math.abs(dist - 5.5) * 0.7;
        } else if (role === 'flank-left') {
          // Left crossfire angle
          score += Math.min(11, -lat * 1.25) - Math.abs(fwd - 1.0) * 0.55 - Math.abs(dist - 7.5) * 0.55;
        } else if (role === 'flank-right') {
          // Right crossfire angle
          score += Math.min(11, lat * 1.25) - Math.abs(fwd - 1.0) * 0.55 - Math.abs(dist - 7.5) * 0.55;
        } else if (role === 'anchor') {
          // Deep back-site anchor
          score += (-fwd) * 1.25 - Math.abs(lat) * 0.35 - Math.abs(dist - 6.8) * 0.6;
        } else {
          // Off-angle / heaven / cubby lurker on edge of site
          score += Math.min(10, Math.abs(lat) * 0.9) + (elevated > 0.5 ? 4.5 : 0) - Math.abs(dist - 10.5) * 0.55;
        }
        // A per-round preference per bot and spot, so the setup is a different good spread every round.
        score += (roundRandom(match, bot.id, node.index ?? i) - 0.5) * 5;
        // Slight spacing bonus so all 5 hold natural crossfires instead of clustering.
        for (const other of chosen) {
          const d = horizontalDistance(node, other);
          if (d < 6.0) score -= (6.0 - d) * 1.1;
        }
        if (score > bestScore) {
          bestScore = score;
          best = node;
        }
      }
      if (best) { picked = best; break; }
    }

    const spot = picked
      ? { x: picked.x, y: picked.y, z: picked.z }
      : { x: site.x, y: site.y, z: site.z };
    chosen.push(spot);
    bot.siteSpot = spot;
    bot.siteArrived = horizontalDistance(bot, spot) <= 1.25 && Math.abs((spot.y ?? bot.y) - bot.y) <= 1.15;
    // Validate watch angle with short raycasts so the bot holds an actual open sightline/choke.
    const watchTargetX = site.x + appX * 14;
    const watchTargetZ = site.z + appZ * 14;
    const rawWatchYaw = Math.atan2(spot.x - watchTargetX, spot.z - watchTargetZ);
    bot.siteWatchYaw = pickBestWatchYaw(match.worldIndex ?? match.world, spot, rawWatchYaw);
    bot.scanBaseYaw = bot.siteWatchYaw;
    bot.siteShiftAt = match.tick + Math.round((5.5 + idx * 1.4 + roundRandom(match, bot.id, 5) * 4) * TICK_RATE);
    bot.moveSpeed = SITE_SETUP_SPEED[role] ?? 4.75;
    if (resetPaths) {
      bot.startDelayTicks = Math.min(bot.startDelayTicks ?? 0, match.tick);
      bot.path = [];
      bot.planAt = match.tick;
      bot.minPlanAt = match.tick;
      bot.replanFailCount = 0;
      bot.holdUntil = 0;
      bot.patrolGoal = null;
      bot.tacticalGoal = null;
      bot.stuckTicks = 0;
    } else {
      bot.startDelayTicks = (SITE_SETUP_DELAY[role] ?? 24) + Math.floor(roundRandom(match, bot.id, 6) * 0.8 * TICK_RATE);
    }
  }
}

export function setMatchSite(match, targetSite = 'auto') {
  if (!match) return null;
  match.targetSite = targetSite || 'auto';
  match.activeSite = selectActiveSite(match);
  assignSiteSetupSpots(match, { resetPaths: true });
  return match.activeSite;
}

function pickSiteMicroShift(match, bot) {
  const site = match.activeSite;
  const siteNodes = match.activeSiteNodes;
  if (!site || !siteNodes?.length) return null;
  const seed = bot.id * 41 + roundSalt(match) * 19 + Math.floor(match.tick / 128) * 13;
  const stride = Math.max(1, Math.floor(siteNodes.length / 40));
  let best = null;
  let bestScore = -Infinity;

  for (let i = seed % stride; i < siteNodes.length; i += stride) {
    const { node: n, dist: dSite } = siteNodes[i];
    if (n.edges.length < 3) continue;
    const dBot = horizontalDistance(n, bot);
    if (dBot < 2.2 || dBot > 6.5) continue;
    let crowded = false;
    for (const mate of match.bots) {
      if (mate === bot || !mate.alive || mate.team !== bot.team) continue;
      if (horizontalDistance(n, mate) < 3.0) { crowded = true; break; }
      if (mate.siteSpot && horizontalDistance(n, mate.siteSpot) < 3.0) { crowded = true; break; }
    }
    if (crowded) continue;
    const score = 10 - Math.abs(dBot - 4.0) - Math.abs(dSite - 6.0) * 0.4 + Math.min(3, n.edges.length * 0.35);
    if (score > bestScore) {
      bestScore = score;
      best = { x: n.x, y: n.y, z: n.z };
    }
  }
  return best;
}

function alertSiteSquad(match, sourceActor, threatPos, includeSelf = false) {
  if (!threatPos) return;
  for (const mate of match.bots) {
    if (!mate.alive || mate.team !== 1) continue;
    if (!includeSelf && mate === sourceActor) continue;
    const dist = horizontalDistance(mate, sourceActor);
    const nearThreat = mate === sourceActor || dist <= 22 || mate.siteArrived;
    if (!nearThreat) continue;
    mate.lastSeenPos = { x: threatPos.x, y: threatPos.y, z: threatPos.z };
    mate.lastSeenTick = match.tick;
    mate.heardTick = match.tick;
    mate.holdUntil = 0;
    // Nearby entry/flank teammates actively swing to trade when a teammate takes contact.
    if (mate !== sourceActor && mate.siteArrived && dist <= 16 &&
        (mate.role === 'entry' || mate.role === 'flank-left' || mate.role === 'flank-right')) {
      mate.siteArrived = false;
      mate.path = [];
      mate.planAt = Math.min(mate.planAt, match.tick + 12);
    }
  }
}

export function alertBotsToSound(match, sourcePos, radius) {
  if (!sourcePos || !match.bots?.length) return;
  for (const bot of match.bots) {
    if (!bot.alive || bot.team !== 1) continue;
    const dist = horizontalDistance(bot, sourcePos);
    if (dist > radius || Math.abs((bot.y ?? 0) - (sourcePos.y ?? 0)) > 8.5) continue;
    bot.heardTick = match.tick;
    if (!bot.visibleEnemy) {
      bot.lastSeenPos = { x: sourcePos.x, y: sourcePos.y, z: sourcePos.z };
      bot.lastSeenTick = match.tick;
      bot.holdUntil = 0;
    }
  }
}

function onBotDamaged(match, victim, attacker) {
  if (!victim || !attacker) return;
  if (victim.alive) {
    victim.lastSeenPos = { x: attacker.x, y: attacker.y, z: attacker.z };
    victim.lastSeenTick = match.tick;
    victim.alertedTick = match.tick;
    victim.damagedTick = match.tick;
    victim.alertScan = true;
    victim.holdUntil = 0;
    victim.crouched = false;
    // Do not teleport-snap yaw onto the shooter; let face() turn smoothly at human speed while seeking cover if hurt.
    if (victim.health <= 55) victim.retreatUntil = match.tick + Math.round(1.1 * TICK_RATE);
  }
  alertSiteSquad(match, victim, attacker, false);
}

export function selectCourseTeam(map, side) {
  if (!map.teamSpawns) return map;
  const team = side === 'ct' ? 'ct' : 't';
  const allies = map.teamSpawns[team];
  const enemies = map.teamSpawns[team === 't' ? 'ct' : 't'];
  const spawn = allies[0];
  const checkpoints = [{ ...spawn, id: 'spawn', name: `${team.toUpperCase()} Spawn` }];
  // Packs label T as "spawn" and CT as "ct-start". Switching sides must keep
  // both decks selectable instead of listing CT twice and dropping T.
  const opposite = team === 'ct' ? 't' : 'ct';
  if (map.checkpoints.some(point => point.id === 'ct-start' || point.id === 't-start')) {
    checkpoints.push({ ...enemies[0], id: `${opposite}-start`, name: `${opposite.toUpperCase()} Spawn` });
  }
  checkpoints.push(...map.checkpoints.filter(point => !['spawn', 'ct-start', 't-start'].includes(point.id)));
  return Object.assign(Object.create(map), { team, spawn, checkpoints, matchSpawns: [allies.slice(1, 5), enemies] });
}

// Bot navigation already built for a course, reused by its later matches: a build takes about 1.5 s on Mirage and
// 5-19 s on Train, and a mode, team or checkpoint change starts a new match on the same layout. Keyed by the course
// behind a team view (selectCourseTeam makes a new view every start) and checked against everything the build reads,
// so another team's spawns, other checkpoints or a door left open build afresh. Both sides of a course are kept.
const builtLayouts = new WeakMap();
const LAYOUTS_PER_COURSE = 2;

function layoutSignature(map) {
  const point = p => p && [p.x, p.y, p.z];
  return JSON.stringify([map.id ?? null, point(map.spawn), map.matchSpawns?.map(group => group.map(point)) ?? null,
    map.checkpoints?.map(point) ?? null, map.mapProps?.standing?.() ?? map.mapProps?.snapshot?.() ?? null]);
}

function matchLayout(map) {
  const course = Object.hasOwn(map, 'team') ? Object.getPrototypeOf(map) : map;
  let layouts = builtLayouts.get(course);
  if (!layouts) builtLayouts.set(course, layouts = []);
  const signature = layoutSignature(map);
  let layout = layouts.find(entry => entry.signature === signature && entry.nearbySolids === map.nearbySolids &&
    (map.nearbySolids || entry.solids === map.solids));
  if (layout) {
    // A match drops the edges its bots could not walk (breakStalledEdge); the next one starts from the graph as built,
    // and walks its spans afresh against the map's props as they now stand (the flat arena caches none).
    layout.nav.nodes.forEach((node, index) => { node.edges = layout.edges[index]; });
    delete layout.nav.edgeFailures;
    layout.nav.resetTravelCache?.();
    return layout;
  }
  // A map with `nearbySolids` makes every one of its boxes, millions on some, when it is asked for `solids`.
  const solids = map.nearbySolids ? null : map.solids;
  const world = solids?.map(boundsOf) ?? null;
  const worldIndex = solids ? createSpatialIndex(world, solids) : createNearbyIndex(map);
  const nav = createNavigation(map, world ?? [], worldIndex);
  // breakStalledEdge replaces a node's edge array rather than changing it, so these stay as built.
  layout = { signature, nearbySolids: map.nearbySolids, solids, world, worldIndex, nav,
    edges: nav.nodes.map(node => node.edges) };
  layouts.push(layout);
  if (layouts.length > LAYOUTS_PER_COURSE) layouts.shift();
  return layout;
}

export function createMatch(map, { includeAllies = true, targetSite, meleeWeapon, navigationSource, pistolRound = false, seed = 0 } = {}) {
  const alliesOk = !includeAllies || map.matchSpawns?.[0]?.length === 4;
  if (!alliesOk || map.matchSpawns?.[1]?.length !== 5) {
    throw new Error('A bot arena needs four allied and five enemy spawn points.');
  }
  // A benchmark can borrow the paused round's map queries. Never share bots, inventory or score.
  const layout = navigationSource?.map === map ? navigationSource : matchLayout(map);
  const { world, worldIndex } = layout;
  const resolvedTargetSite = targetSite ?? (includeAllies ? 'roam' : 'auto');
  const match = {
    map, world, worldIndex, nav: layout.nav,
    includeAllies: Boolean(includeAllies),
    pistolRound: Boolean(pistolRound),
    targetSite: resolvedTargetSite,
    sites: [],
    activeSite: null,
    mainComp: -1,
    round: 0, score: [0, 0],
    stats: createMatchStats(),
    seed: seed >>> 0,
  };
  resetRound(match, meleeWeapon);
  return match;
}

export function resetRound(match, preferredMelee = match.meleeWeapon) {
  match.round += 1;
  clearLives(match.stats);
  match.roundSeed = mixSeed(match.seed ?? 0, match.round);
  const roleOrder = roundRoleOrder(match);
  match.phase = 'playing';
  match.winner = null;
  match.health = 100;
  match.playerDeathZone = match.playerDeathYaw = match.playerDeathPitch = null;
  match.playerDeathPoint = null;
  match.playerKills = 0;
  match.lastKill = null;
  match.lastKills = [];
  match.player = { ...match.map.spawn, health: match.health, team: 0 };
  const playerNode = nearestWalkableNode(match.nav, match.player, { requireTravel: false });
  const mainComp = playerNode ? playerNode.component : -1;
  match.mainComp = mainComp;
  const mainPool = mainComp !== -1 ? (match.nav.components?.get(mainComp) ?? []) : [];
  const placed = [match.player];

  if (!match.sites.length) {
    match.sites = resolveMatchSites(match.map, match.nav, mainComp);
  }
  match.activeSite = selectActiveSite(match);

  const spawnEntries = [
    ...(match.includeAllies ? match.map.matchSpawns[0].map((spawn, slot) => ({ spawn, team: 0, slot })) : []),
    ...match.map.matchSpawns[1].map((spawn, slot) => ({ spawn, team: 1, slot })),
  ];

  match.bots = spawnEntries.map(({ spawn, team, slot }, id) => {
    const bot = newBot(spawn, id, team, roleOrder[slot % roleOrder.length]);
    bot.startDelayTicks += Math.floor(roundRandom(match, id, 3) * 0.9 * TICK_RATE);
    if (match.nav.canStand(bot.x, bot.z, bot.y) === null) {
      const clear = match.nav.findNearestClear(bot.x, bot.z, bot.y);
      if (clear) {
        bot.x = clear.x;
        bot.y = clear.y;
        bot.z = clear.z;
      }
    }
    // Safety net: if a bot spawned inside a hollow wall cavity or disconnected pocket,
    // relocate it to the nearest open node in the main playable component!
    if (mainPool.length > 0) {
      const botNode = nearestWalkableNode(match.nav, bot, { requireTravel: true })
        ?? nearestWalkableNode(match.nav, bot, { requireTravel: false });
      if (!botNode || botNode.component !== mainComp) {
        let best = null;
        let bestScore = Infinity;
        for (let i = 0; i < mainPool.length; i += 1) {
          const n = mainPool[i];
          if (n.edges.length < 3) continue;
          if (placed.some(p => horizontalDistance(p, n) < BOT_MIN_SEPARATION + 0.25 && Math.abs(p.y - n.y) < BOT_HEIGHT)) continue;
          const score = horizontalDistance(bot, n) + Math.abs(n.y - bot.y) * 2.5;
          if (score < bestScore) { bestScore = score; best = n; }
        }
        if (best) {
          bot.x = best.x;
          bot.y = best.y;
          bot.z = best.z;
        }
      }
    }
    bot.progressX = bot.x;
    bot.progressZ = bot.z;
    placed.push(bot);
    return bot;
  });
  Object.assign(match, createPracticeLoadout(match.map, preferredMelee));
  if (match.pistolRound) {
    // A pistol round starts with the team pistol only: no primary, and the enemies carry pistols too.
    match.primaryWeapon = match.weapon = match.sidearmWeapon;
    publishWeapon(match);
    match.botWeaponSlot = match.map?.team === 't' && match.map.weapons?.has(USP_SLOT) ? USP_SLOT : 1;
  } else match.botWeaponSlot = undefined;
  match.shot = null;
  match.grenadeThrown = false;
  match.botTracers = [];
  assignSiteSetupSpots(match);
}

function publishWeapon(loadout) {
  const gun = loadout.inventory[loadout.weapon];
  loadout.ammo = gun.ammo;
  loadout.reserve = gun.reserve;
  loadout.reloading = gun.reloadUntil > 0;
  loadout.unsilenced = gun.altFire && weaponFor(loadout, loadout.weapon).altToggle === 'silencer';
}

// The held CS2 gun's inaccuracy after this tick's movement, for the shot this tick fires and for the crosshair.
function settleAccuracy(loadout, weapon, input) {
  const { player } = loadout;
  const gun = loadout.inventory[loadout.weapon];
  player.walking = Boolean(input.walking);
  loadout.mode = cs2WeaponMode(weapon, { scoped: Boolean(player.scopeLevel || player.scoped), altFire: gun.altFire, secondary: loadout.shotSecondary });
  stepAccuracy(loadout.accuracy, weapon.cs2, loadout.mode, player, TICK, { reloading: loadout.reloading });
}

/** Whether a weapon may be bought and held in a pistol round: pistols, knives and grenades. */
export const pistolRoundAllows = weapon => weapon?.category === 'Pistol' || Boolean(weapon?.melee) || weapon?.category === 'Grenade';

export function equipWeapon(loadout, index) {
  if (!Number.isInteger(index) || index < 0 || index >= WEAPONS.length) return false;
  if (index >= P250_SLOT && !loadout.map?.weapons?.has(index)) return false;
  // Between the starting weapons and those lie the Valorant guns.
  if (index < P250_SLOT && ![0, 1, FIREFLY_SLOT].includes(index) && counterStrikeMaps.has(loadout.map?.id)) return false;
  const weapon = weaponFor(loadout, index);
  if (loadout.pistolRound && !pistolRoundAllows(weapon)) return false;
  if (index !== loadout.weapon) Object.assign(loadout.inventory[loadout.weapon], { reloadUntil: 0, burstLeft: 0 });
  if (weapon.category === 'Pistol') {
    loadout.sidearmWeapon = index;
    if (loadout.pistolRound) loadout.primaryWeapon = index;
  }
  else if (weapon.melee) loadout.meleeWeapon = index;
  else if (weapon.category === 'Grenade') loadout.grenadeWeapon = index;
  else loadout.primaryWeapon = index;
  loadout.weapon = index;
  publishWeapon(loadout);
  return true;
}

export function cycleGrenade(loadout, queued = loadout.weapon) {
  const slots = prepared.mirageEquipment.filter(item => item.category === 'Grenade' && loadout.map?.weapons?.has(item.slot))
    .map(item => item.slot);
  if (!slots.length) return undefined;
  if (!slots.includes(queued) && slots.includes(loadout.grenadeWeapon)) return loadout.grenadeWeapon;
  return slots[(slots.indexOf(queued) + 1) % slots.length];
}

function updateWeapon(loadout, input, canAttack) {
  if (input.weapon !== undefined && input.weapon !== loadout.weapon) equipWeapon(loadout, input.weapon);
  const weapon = weaponFor(loadout, loadout.weapon);
  const grenade = weapon.category === 'Grenade';
  const state = loadout.inventory[loadout.weapon];
  const secondary = Boolean(weapon.secondary && input.secondaryAttack && (weapon.melee || state.ammo > 0));
  const attack = secondary ? weapon.secondary : weapon;
  loadout.shotSecondary = false;
  loadout.altToggled = null;
  // Right click switches burst fire, or takes the silencer off and puts it back on.
  if (weapon.altToggle && canAttack && input.secondaryAttack && !loadout.secondaryWasHeld && state.reloadUntil === 0 &&
      state.burstLeft === 0 && loadout.tick >= state.ready) {
    state.altFire = !state.altFire;
    loadout.altToggled = weapon.altToggle;
  }
  loadout.secondaryWasHeld = Boolean(input.secondaryAttack);

  for (let index = 0; index < loadout.inventory.length; index += 1) {
    const gun = loadout.inventory[index];
    if (gun.reloadUntil === 0 || loadout.tick < gun.reloadUntil) continue;
    const restored = Math.min(weaponFor(loadout, index).magazine - gun.ammo, gun.reserve);
    gun.ammo += restored;
    gun.reserve -= restored;
    gun.reloadUntil = 0;
  }

  let shot = null;
  if (canAttack && state.reloadUntil === 0) {
    // A grenade is cooked while the attack button is held (it never goes off in the hand) and thrown on release.
    if (!grenade || loadout.cookingSlot !== loadout.weapon) loadout.cookingSlot = null;
    if (grenade && input.fire && loadout.tick >= state.ready) loadout.cookingSlot = loadout.weapon;
    const released = grenade && loadout.cookingSlot === loadout.weapon && !input.fire;
    const primary = grenade ? released : input.fire && (weapon.melee || state.ammo > 0) &&
      (weapon.melee || weapon.automatic || input.firePressed || !loadout.fireWasHeld);
    if (released) loadout.cookingSlot = null;
    const emptyReloadReady = loadout.tick >= state.ready &&
      loadout.tick - state.lastShot >= Math.ceil(Math.max(attack.interval, 0.28) * TICK_RATE);
    const canReload = !weapon.melee && !grenade &&
      (infiniteAmmo || (state.ammo < weapon.magazine && state.reserve > 0));
    if (canReload && (input.reload || (input.fire && state.ammo === 0 && emptyReloadReady))) {
      const { reloadSeconds } = input;
      const duration = Number.isFinite(reloadSeconds) && reloadSeconds > 0
        ? Math.min(8, Math.max(0.05, reloadSeconds))
        : weapon.reload;
      state.reloadUntil = loadout.tick + Math.ceil(duration * TICK_RATE);
      state.burstLeft = 0;
    } else if (state.burstLeft > 0) {
      // The rest of a burst follows the first bullet by itself, whatever the trigger does.
      if (state.ammo <= 0) state.burstLeft = 0;
      else if (loadout.tick >= state.burstAt - 1e-6) {
        if (!infiniteAmmo) state.ammo -= 1;
        state.burstLeft -= 1;
        state.burstAt += weapon.burst.gap * TICK_RATE;
        state.burst += 1;
        state.lastShot = loadout.tick;
        state.shotCount++;
        shot = weapon;
      }
    } else if ((secondary || primary) && loadout.tick >= state.ready) {
      if (!weapon.melee && !grenade && !infiniteAmmo) state.ammo -= 1;
      state.burst = loadout.tick - state.lastShot < weapon.recoilRecovery * TICK_RATE ? state.burst + 1 : 1;
      state.lastShot = loadout.tick;
      state.shotCount++;
      if (weapon.cs2) {
        // CS2 weapons fire at their real rate: a held trigger carries the part of a tick the last shot was rounded up by.
        const bursting = weapon.burst && state.altFire;
        const due = state.readyExact > loadout.tick - 1 ? state.readyExact : loadout.tick;
        loadout.knifeRepeat = state.shotCount > 1 && loadout.tick - state.readyExact < KNIFE_REPEAT_SECONDS * TICK_RATE;
        state.readyExact = due + (bursting ? weapon.burst.cycle : attack.interval) * TICK_RATE;
        state.ready = Math.ceil(state.readyExact - 1e-6);
        if (bursting) { state.burstLeft = 2; state.burstAt = loadout.tick + weapon.burst.gap * TICK_RATE; }
      } else state.ready = loadout.tick + Math.ceil(attack.interval * TICK_RATE);
      shot = weapon;
      loadout.shotSecondary = secondary;
    }
  }
  loadout.fireWasHeld = Boolean(input.fire);
  publishWeapon(loadout);
  return shot;
}

export function stepPracticeLoadout(loadout, input = {}) {
  loadout.tick += 1;
  loadout.shot = updateWeapon(loadout, input, input.canAttack !== false) !== null;
}

function face(bot, x, y, z, turnRate = 0.068, pitchRate = 0.052) {
  const yaw = Math.atan2(bot.x - x, bot.z - z);
  const eyeHeight = bot.crouched ? 1.18 : 1.62;
  const pitch = Math.atan2(y - (bot.y + eyeHeight), Math.hypot(bot.x - x, bot.z - z));
  bot.yaw += Math.max(-turnRate, Math.min(turnRate, angleDelta(yaw, bot.yaw)));
  bot.yaw = angleDelta(bot.yaw, 0);
  bot.pitch += Math.max(-pitchRate, Math.min(pitchRate, pitch - bot.pitch));
  return Math.abs(angleDelta(yaw, bot.yaw)) + Math.abs(pitch - bot.pitch);
}

// Walk a short, clear leg away from a blocked approach before replanning.
// Sampling at actual walking speed catches lips skipped by route smoothing.
function escapeApproach(match, bot, point) {
  const angle = Math.atan2(point.z - bot.z, point.x - bot.x);
  const side = bot.id % 2 ? 1 : -1;
  for (const turn of [2, -2, 3, -3, 4]) {
    const heading = angle + side * turn * Math.PI / 4;
    const dx = Math.cos(heading) * 0.035, dz = Math.sin(heading) * 0.035;
    let end = bot;
    for (let i = 0; i < 42; i++) {
      end = match.nav.tryStep(end, dx, dz, false);
      if (!end || crowdedAt(match, bot, end, BOT_MIN_SEPARATION)) break;
    }
    if (end && !crowdedAt(match, bot, end, BOT_MIN_SEPARATION)) return end;
  }
  return null;
}

function pickPatrolTarget(match, bot, fallbackEnemy) {
  if (match.nav.nodes.length > 0 && (bot.stuckTicks > 26 || !fallbackEnemy)) {
    const anchor = nearestWalkableNode(match.nav, bot, { requireTravel: false });
    const pool = (anchor && match.nav.components?.get(anchor.component)) || match.nav.nodes;
    if (pool.length > 0) {
      const seed = bot.id * 137 + roundSalt(match) * 53 + Math.floor(match.tick / 96) * 29 + bot.stuckTicks * 7;
      let chosen = pool[seed % pool.length];
      // Prefer a reachable patrol point at least 4m away so unstuck recovery actually leaves the tight spot.
      for (let attempt = 0; attempt < Math.min(8, pool.length); attempt += 1) {
        const candidate = pool[(seed + attempt * 31) % pool.length];
        if (horizontalDistance(bot, candidate) >= 4.0) {
          chosen = candidate;
          break;
        }
      }
      bot.patrolGoal = chosen;
      bot.stuckTicks = 0;
      return bot.patrolGoal;
    }
  }
  return fallbackEnemy;
}

const BOT_MIN_SEPARATION = 0.92;
const BOT_AVOID_RADIUS = 1.45;
const BOT_COMBAT_SPREAD = 2.4;

function squadAvoidPoints(match, bot) {
  const pts = [];
  for (const mate of match.bots) {
    if (mate === bot || !mate.alive || mate.team !== bot.team) continue;
    pts.push({ x: mate.x, z: mate.z });
    if (mate.path?.length > 1) {
      const wp = mate.path[Math.min(2, mate.path.length - 1)];
      pts.push({ x: wp.x, z: wp.z });
    }
  }
  return pts;
}

/**
 * Picks a distinct lane / off-angle tactical waypoint per bot role (entry, left flank, right flank,
 * site anchor, lurker) spaced away from squadmates so bots split across the map naturally instead
 * of marching behind each other in a single-file line.
 */
function pickTacticalWaypoint(match, bot, enemyRef) {
  if (!match.nav.nodes.length || !enemyRef) return null;
  const anchor = nearestWalkableNode(match.nav, bot, { requireTravel: false });
  const pool = (anchor && match.nav.components?.get(anchor.component)) || match.nav.nodes;
  if (pool.length < 6) return null;

  const totalDist = horizontalDistance(bot, enemyRef);
  if (totalDist < 6.5) return null;
  const fwdX = (enemyRef.x - bot.x) / totalDist;
  const fwdZ = (enemyRef.z - bot.z) / totalDist;
  const rightX = -fwdZ;
  const rightZ = fwdX;

  const claimed = [];
  for (const mate of match.bots) {
    if (mate === bot || !mate.alive || mate.team !== bot.team) continue;
    claimed.push(mate);
    if (mate.tacticalGoal) claimed.push(mate.tacticalGoal);
  }

  const role = bot.role ?? 'entry';
  const maxSamples = 64;
  const stride = Math.max(1, Math.floor(pool.length / maxSamples));
  const seed = (bot.id * 19 + roundSalt(match) * 13 + Math.floor(match.tick / 192) * 7) % stride;

  let best = null;
  let bestScore = -Infinity;

  for (let i = seed; i < pool.length; i += stride) {
    const node = pool[i];
    if (node.edges.length < 3) continue;
    const dx = node.x - bot.x;
    const dz = node.z - bot.z;
    const distFromBot = Math.hypot(dx, dz);
    if (distFromBot < 3.5) continue;

    const fwdProj = dx * fwdX + dz * fwdZ;
    const latProj = dx * rightX + dz * rightZ;
    const fwdFrac = fwdProj / totalDist;
    const distToEnemy = horizontalDistance(node, enemyRef);
    if (fwdFrac < 0.08 || fwdFrac > 0.92) continue;

    let score = 0;
    if (role === 'flank-left') {
      score += Math.min(10, Math.max(-4, -latProj * 1.15)) - Math.abs(fwdFrac - 0.55) * 10;
    } else if (role === 'flank-right') {
      score += Math.min(10, Math.max(-4, latProj * 1.15)) - Math.abs(fwdFrac - 0.55) * 10;
    } else if (role === 'anchor') {
      score += (node.edges.length >= 5 ? 3.5 : 0) - Math.abs(fwdFrac - 0.45) * 12 + Math.min(5, Math.abs(latProj) * 0.55);
    } else if (role === 'lurker') {
      const sideSign = roundRandom(match, bot.id, 8) < 0.5 ? 1 : -1;
      score += Math.min(11, Math.max(-3, latProj * sideSign * 1.1)) - Math.abs(fwdFrac - 0.62) * 9;
    } else {
      // entry: pushes forward down a direct or slightly off-center lane
      score += (1 - Math.abs(fwdFrac - 0.65)) * 8 - Math.abs(latProj) * 0.4;
    }

    // Prefer nodes that actually make progress toward engagement range without crowding squadmates.
    score -= distToEnemy * 0.06;
    for (const c of claimed) {
      const cd = horizontalDistance(node, c);
      if (cd < 7.5) score -= (7.5 - cd) * 2.4;
    }

    if (score > bestScore) {
      bestScore = score;
      best = node;
    }
  }
  return best;
}

function crowdedAt(match, bot, point, minDistance = BOT_MIN_SEPARATION) {
  for (const other of [match.player, ...match.bots]) {
    if (other === bot || other.health <= 0 || Math.abs(other.y - point.y) > BOT_HEIGHT) continue;
    if (horizontalDistance(point, other) < minDistance) return true;
  }
  return false;
}

function updateBotElevation(bot, targetY) {
  const dy = targetY - bot.y;
  if (dy > 0) {
    // Climb steps immediately enough that feet never sink into risers on stairs.
    bot.y += Math.min(0.24, dy);
  } else if (dy < 0) {
    bot.y += Math.max(-0.14, dy);
  }
}

/**
 * Guarantees a bot can never remain trapped inside a wall, pillar, or invalid floor void:
 * if its current position fails standing clearance, smoothly ejects it onto the closest clear floor or nav node.
 */
function depenetrateBot(match, bot) {
  const floorY = match.nav.canStand(bot.x, bot.z, bot.y);
  if (floorY !== null) {
    if (Math.abs(floorY - bot.y) > 0.02 && Math.abs(floorY - bot.y) <= BOT_STEP_HEIGHT) {
      updateBotElevation(bot, floorY);
    }
    return false;
  }
  const clear = match.nav.findNearestClear(bot.x, bot.z, bot.y);
  if (clear) {
    bot.x = clear.x;
    bot.y = clear.y;
    bot.z = clear.z;
    bot.path = [];
    bot.planAt = match.tick;
    bot.stuckTicks = 0;
    bot.progressX = clear.x;
    bot.progressZ = clear.z;
    bot.progressTick = match.tick;
    return true;
  }
  const fallbackNode = nearestWalkableNode(match.nav, bot, { requireTravel: false });
  if (fallbackNode) {
    bot.x = fallbackNode.x;
    bot.y = fallbackNode.y;
    bot.z = fallbackNode.z;
    bot.path = [];
    bot.planAt = match.tick;
    bot.stuckTicks = 0;
    bot.progressX = fallbackNode.x;
    bot.progressZ = fallbackNode.z;
    bot.progressTick = match.tick;
    return true;
  }
  return false;
}

function resolveBotOverlaps(match) {
  const living = match.bots.filter(bot => bot.alive);
  for (let pass = 0; pass < 2; pass += 1) {
    for (let i = 0; i < living.length; i += 1) {
      const a = living[i];
      // Keep bots out of the player's body without moving the player or pushing the bot into a wall.
      if (match.health > 0 && Math.abs(a.y - match.player.y) <= BOT_HEIGHT) {
        let dx = a.x - match.player.x;
        let dz = a.z - match.player.z;
        let dist = Math.hypot(dx, dz);
        if (dist < BOT_MIN_SEPARATION) {
          if (dist < 1e-4) {
            const angle = (a.id * 2.399963229728653) % (Math.PI * 2);
            dx = Math.cos(angle);
            dz = Math.sin(angle);
            dist = 1;
          }
          const push = (BOT_MIN_SEPARATION - dist) + 0.01;
          const steppedA = match.nav.tryStep(a, (dx / dist) * push, (dz / dist) * push, true);
          if (steppedA) {
            a.x = steppedA.x;
            a.z = steppedA.z;
            updateBotElevation(a, steppedA.y);
          }
        }
      }
      for (let j = i + 1; j < living.length; j += 1) {
        const b = living[j];
        if (Math.abs(a.y - b.y) > BOT_HEIGHT) continue;
        let dx = b.x - a.x;
        let dz = b.z - a.z;
        let dist = Math.hypot(dx, dz);
        if (dist >= BOT_MIN_SEPARATION) continue;
        if (dist < 1e-4) {
          const angle = ((a.id * 7 + b.id * 13) * 1.1) % (Math.PI * 2);
          dx = Math.cos(angle);
          dz = Math.sin(angle);
          dist = 1;
        }
        const overlap = (BOT_MIN_SEPARATION - dist) * 0.5 + 0.005;
        const nx = dx / dist;
        const nz = dz / dist;
        const steppedA = match.nav.tryStep(a, -nx * overlap, -nz * overlap, false);
        const steppedB = match.nav.tryStep(b, nx * overlap, nz * overlap, false);
        if (steppedA) { a.x = steppedA.x; a.z = steppedA.z; updateBotElevation(a, steppedA.y); }
        if (steppedB) { b.x = steppedB.x; b.z = steppedB.z; updateBotElevation(b, steppedB.y); }
        // If one bot is pinned against a wall, push the other bot the full remaining overlap (never into a wall).
        if (steppedA && !steppedB) {
          const extraA = match.nav.tryStep(a, -nx * overlap, -nz * overlap, true);
          if (extraA) { a.x = extraA.x; a.z = extraA.z; updateBotElevation(a, extraA.y); }
        } else if (steppedB && !steppedA) {
          const extraB = match.nav.tryStep(b, nx * overlap, nz * overlap, true);
          if (extraB) { b.x = extraB.x; b.z = extraB.z; updateBotElevation(b, extraB.y); }
        }
      }
    }
  }
}

function botMove(match, bot, target) {
  const prevX = bot.x;
  const prevZ = bot.z;
  const siteSpot = bot.team === 1 ? bot.siteSpot : null;
  bot.crouched = false;

  // Staggered opening beat so bots don't all sprint out of spawn in lockstep on tick 1.
  if (match.tick < (bot.startDelayTicks ?? 0) && match.tick - (bot.alertedTick ?? -Infinity) > TICK_RATE * 2) {
    const lookGoal = siteSpot ?? target;
    const idleLookYaw = Math.atan2(bot.x - lookGoal.x, bot.z - lookGoal.z);
    const sweep = Math.sin(match.tick * 0.025 + bot.scanPhase) * 0.22;
    bot.yaw += Math.max(-0.04, Math.min(0.04, angleDelta(idleLookYaw + sweep, bot.yaw)));
    bot.yaw = angleDelta(bot.yaw, 0);
    return;
  }

  const recentSeen = Boolean(bot.lastSeenPos && (match.tick - bot.lastSeenTick < TICK_RATE * 4.5));
  const aggressiveRole = bot.role === 'entry' || bot.role === 'flank-left' || bot.role === 'flank-right';

  // Site setup hold: once arrived on the chosen bomb site, hold validated crossfire angles,
  // swing to trade/peek nearby contacts, and micro-reposition periodically.
  if (siteSpot) {
    const distToSpot = horizontalDistance(bot, siteSpot);
    const dyToSpot = Math.abs((siteSpot.y ?? bot.y) - bot.y);
    const shouldTradePeek = recentSeen && aggressiveRole &&
      horizontalDistance(bot, bot.lastSeenPos) <= 22 && horizontalDistance(siteSpot, bot.lastSeenPos) <= 20;
    if (!bot.siteArrived && !shouldTradePeek && distToSpot <= 1.25 && dyToSpot <= 1.15) {
      bot.siteArrived = true;
      bot.path = [];
      bot.patrolGoal = null;
      bot.stuckTicks = 0;
      bot.replanFailCount = 0;
      bot.siteShiftAt = match.tick + Math.round((7.0 + (bot.id % 5) * 1.4) * TICK_RATE);
    } else if (bot.siteArrived && (distToSpot > 2.4 || shouldTradePeek)) {
      bot.siteArrived = false;
    }

    if (bot.siteArrived) {
      const recentAlert = bot.lastSeenPos && (match.tick - bot.lastSeenTick < TICK_RATE * 5.5);
      const baseYaw = recentAlert
        ? Math.atan2(bot.x - bot.lastSeenPos.x, bot.z - bot.lastSeenPos.z)
        : (bot.siteWatchYaw ?? Math.atan2(bot.x - target.x, bot.z - target.z));
      const sweepAmp = recentAlert ? 0.12 : 0.28;
      const sweep = Math.sin((match.tick * 0.026) + bot.scanPhase) * sweepAmp;
      bot.yaw += Math.max(-0.06, Math.min(0.06, angleDelta(baseYaw + sweep, bot.yaw)));
      bot.yaw = angleDelta(bot.yaw, 0);
      if (recentAlert) {
        const dy = ((bot.lastSeenPos.y ?? bot.y) + 1.35) - (bot.y + 1.62);
        const horiz = Math.max(0.5, horizontalDistance(bot, bot.lastSeenPos));
        const wantPitch = Math.atan2(dy, horiz);
        bot.pitch += Math.max(-0.03, Math.min(0.03, wantPitch - bot.pitch));
      } else {
        bot.pitch += Math.max(-0.02, Math.min(0.02, -bot.pitch));
      }
      bot.progressX = bot.x;
      bot.progressZ = bot.z;
      bot.progressTick = match.tick;
      bot.stuckTicks = 0;

      if (!recentAlert && match.tick >= (bot.siteShiftAt ?? 0)) {
        const shifted = pickSiteMicroShift(match, bot);
        bot.siteShiftAt = match.tick + Math.round((6.0 + roundRandom(match, bot.id, match.tick) * 7) * TICK_RATE);
        if (shifted) {
          bot.siteSpot = shifted;
          bot.siteWatchYaw = pickBestWatchYaw(match.worldIndex ?? match.world, shifted, bot.siteWatchYaw);
          bot.siteArrived = false;
          bot.path = [];
          bot.planAt = match.tick;
        }
      }
      return;
    }
  }

  // Tactical angle hold (roam mode): hold a validated sightline briefly before rotating.
  if (!siteSpot && match.tick < (bot.holdUntil ?? 0)) {
    const threat = recentSeen ? bot.lastSeenPos : target;
    const baseYaw = recentSeen
      ? Math.atan2(bot.x - threat.x, bot.z - threat.z)
      : (bot.scanBaseYaw ?? (threat ? Math.atan2(bot.x - threat.x, bot.z - threat.z) : bot.yaw));
    const sweep = Math.sin((match.tick * 0.028) + bot.scanPhase) * (recentSeen ? 0.14 : 0.28);
    bot.yaw += Math.max(-0.055, Math.min(0.055, angleDelta(baseYaw + sweep, bot.yaw)));
    bot.yaw = angleDelta(bot.yaw, 0);
    bot.pitch += Math.max(-0.02, Math.min(0.02, -bot.pitch));
    bot.progressX = bot.x;
    bot.progressZ = bot.z;
    bot.progressTick = match.tick;
    return;
  }

  // Periodic anti-oscillation check: catch bots jittering back and forth in tight doorways/stairs.
  const progressAge = match.tick - bot.progressTick;
  if (progressAge > 160) {
    bot.progressX = bot.x;
    bot.progressZ = bot.z;
    bot.progressTick = match.tick;
  } else if (progressAge >= 128) {
    if (Math.hypot(bot.x - bot.progressX, bot.z - bot.progressZ) < 0.45) {
      bot.stuckTicks = Math.max(bot.stuckTicks, 32);
    }
    bot.progressX = bot.x;
    bot.progressZ = bot.z;
    bot.progressTick = match.tick;
  }

  if (bot.stuckTicks >= 30) {
    pickPatrolTarget(match, bot, null);
    bot.tacticalGoal = null;
    bot.patrolUntil = match.tick + (siteSpot ? 192 : 280);
    bot.path = [];
    bot.planAt = Math.max(match.tick, bot.minPlanAt ?? 0);
  }

  if (bot.patrolGoal && (horizontalDistance(bot, bot.patrolGoal) <= 1.2 || match.tick >= (bot.patrolUntil ?? Infinity))) {
    bot.patrolGoal = null;
  }

  // Expire or complete current tactical lane waypoint (roam mode) -> brief validated angle hold.
  if (!siteSpot && bot.tacticalGoal) {
    const arrived = horizontalDistance(bot, bot.tacticalGoal) <= 1.35 && Math.abs((bot.tacticalGoal.y ?? bot.y) - bot.y) < 1.1;
    if (arrived || match.tick >= (bot.tacticalUntil ?? 0)) {
      bot.tacticalGoal = null;
      bot.path = [];
      bot.planAt = Math.max(match.tick, bot.minPlanAt ?? 0);
      if (arrived && horizontalDistance(bot, target) > 5.5) {
        const holdSec = bot.role === 'anchor' ? 1.8 : bot.role === 'lurker' ? 1.35 : bot.role === 'entry' ? 0.45 : 0.9;
        bot.holdUntil = match.tick + Math.round(holdSec * TICK_RATE);
        const rawYaw = Math.atan2(bot.x - target.x, bot.z - target.z);
        bot.scanBaseYaw = pickBestWatchYaw(match.worldIndex ?? match.world, bot, rawYaw);
        return;
      }
    }
  }

  // Strict route budget & failure backoff: prevents round-2+ multi-level A* stalls (e.g. Nuke 3 FPS lock).
  // Keep a valid approach to a fixed site. Replanning from a stair mid-turn
  // can snap the start node back to the landing the bot just left.
  const precise = usesPreciseRoutes(match.map);
  const followingSite = precise && siteSpot && bot.plannedSite === siteSpot &&
    bot.path.length && !bot.patrolGoal && !recentSeen;
  const wantsPlan = !followingSite && (match.tick >= bot.planAt || (!bot.path.length && match.tick >= (bot.minPlanAt ?? 0)));
  if (wantsPlan && (match.routesThisTick ?? 0) < MAX_ROUTES_PER_TICK) {
    let goal;
    if (siteSpot) {
      const pursueContact = recentSeen && aggressiveRole &&
        horizontalDistance(bot, bot.lastSeenPos) <= 22 && horizontalDistance(siteSpot, bot.lastSeenPos) <= 20;
      goal = bot.patrolGoal ?? (pursueContact ? bot.lastSeenPos : siteSpot);
    } else {
      const recentSight = bot.lastSeenPos && (match.tick - bot.lastSeenTick < TICK_RATE * 4.5);
      if (!bot.patrolGoal && !bot.tacticalGoal && !recentSight && horizontalDistance(bot, target) > 8.5 &&
          match.tick >= (bot.tacticalUntil ?? 0)) {
        const laneWp = pickTacticalWaypoint(match, bot, target);
        if (laneWp) {
          bot.tacticalGoal = laneWp;
          const roamSec = bot.role === 'anchor' ? 4.2 : bot.role === 'lurker' ? 4.8 : 3.4;
          bot.tacticalUntil = match.tick + Math.round(roamSec * TICK_RATE);
        }
      }
      goal = bot.patrolGoal ?? bot.tacticalGoal ?? (recentSight ? bot.lastSeenPos : target);
    }
    // A replan that lands while the bot is pinned short of its waypoint would take the same edge again.
    if (bot.waypoint && match.tick - bot.waypointSince >= WAYPOINT_REPLAN_STALL_TICKS) {
      breakStalledEdge(match, bot, bot.waypoint);
      blockWaypoint(match, bot, bot.waypoint, 8);
    }
    const avoid = squadAvoidPoints(match, bot);
    if (bot.blockedPoints?.length) {
      bot.blockedPoints = bot.blockedPoints.filter(point => match.tick < point.until);
      avoid.push(...bot.blockedPoints);
    }
    bot.plannedSite = goal === siteSpot ? siteSpot : null;
    match.routesThisTick = (match.routesThisTick ?? 0) + 1;
    bot.path = goal ? route(match.nav, bot, goal, avoid) : [];
    if (!bot.path.length) {
      bot.replanFailCount = Math.min(6, (bot.replanFailCount ?? 0) + 1);
      const backoff = Math.min(128, 24 * bot.replanFailCount);
      bot.minPlanAt = match.tick + backoff;
      bot.planAt = match.tick + backoff + bot.id * 7;
      if (match.nav.nodes.length) {
        pickPatrolTarget(match, bot, null);
        bot.patrolUntil = match.tick + 220;
      }
    } else {
      bot.replanFailCount = 0;
      bot.minPlanAt = match.tick + 18;
      bot.planAt = match.tick + 78 + bot.id * 9;
    }
  }

  while (bot.path.length > 0) {
    const wp = bot.path[0];
    const threshold = bot.path.length > 1 ? (precise ? 0.045 : 0.42) : 0.24;
    if (horizontalDistance(bot, wp) < threshold && Math.abs((wp.y ?? bot.y) - bot.y) < 0.9) {
      bot.path.shift();
    } else {
      break;
    }
  }
  const point = bot.path[0];
  if (!point) {
    bot.patrolGoal = null;
    bot.tacticalGoal = null;
    bot.stuckTicks += 1;
    // Even while waiting on a backoff replan, stay alert and look toward the threat or corridor.
    if (recentSeen) {
      face(bot, bot.lastSeenPos.x, (bot.lastSeenPos.y ?? bot.y) + 1.4, bot.lastSeenPos.z, 0.055);
    }
    return;
  }

  const distance = horizontalDistance(bot, point);
  const moveSpeed = (bot.moveSpeed ?? (4.6 + (bot.id % 3) * 0.25)) * (bot.tag?.velocity ?? 1);
  const stepLen = Math.min(distance, moveSpeed * TICK);
  const baseDx = ((point.x - bot.x) / Math.max(1e-6, distance)) * stepLen;
  const baseDz = ((point.z - bot.z) / Math.max(1e-6, distance)) * stepLen;

  let adjDx = baseDx;
  let adjDz = baseDz;
  for (const other of [match.player, ...match.bots]) {
    if (other === bot || other.health <= 0 || Math.abs(other.y - bot.y) > BOT_HEIGHT) continue;
    let dx = (bot.x + adjDx) - other.x;
    let dz = (bot.z + adjDz) - other.z;
    let separation = Math.hypot(dx, dz);
    if (separation >= BOT_AVOID_RADIUS) continue;
    if (separation < 1e-4) {
      const angle = (bot.id * 2.399963229728653) % (Math.PI * 2);
      dx = Math.cos(angle);
      dz = Math.sin(angle);
      separation = 1;
    }
    const nx = dx / separation;
    const nz = dz / separation;
    if (separation < BOT_MIN_SEPARATION) {
      const overlap = BOT_MIN_SEPARATION - separation;
      adjDx += nx * overlap;
      adjDz += nz * overlap;
    } else {
      const factor = (BOT_AVOID_RADIUS - separation) / (BOT_AVOID_RADIUS - BOT_MIN_SEPARATION);
      const side = bot.id % 2 === 0 ? 1 : -1;
      const steer = factor * moveSpeed * TICK * 0.72;
      adjDx += (nx * 0.55 - nz * side * 0.85) * steer;
      adjDz += (nz * 0.55 + nx * side * 0.85) * steer;
    }
  }

  let destination = null;
  const steppedAdj = match.nav.tryStep(bot, adjDx, adjDz, true);
  if (steppedAdj && !crowdedAt(match, bot, steppedAdj, BOT_MIN_SEPARATION * 0.94)) {
    destination = steppedAdj;
  } else {
    const steppedBase = match.nav.tryStep(bot, baseDx, baseDz, true);
    if (steppedBase && !crowdedAt(match, bot, steppedBase, BOT_MIN_SEPARATION * 0.96)) {
      destination = steppedBase;
    } else if (!steppedAdj && !steppedBase) {
      // Discourage the failed corner for this bot only, without closing a narrow route.
      if (precise) blockWaypoint(match, bot, point, 4);
      if (match.map.id === 'local-dust2' && siteSpot && !recentSeen && !bot.patrolGoal) {
        const escape = escapeApproach(match, bot, point);
        if (escape) {
          bot.path = [escape];
          bot.patrolGoal = escape;
          bot.patrolUntil = bot.planAt = match.tick + 64;
          bot.stuckTicks = 0;
          bot.waypoint = null;
          return;
        }
      }
      bot.replanFailCount = Math.min(6, (bot.replanFailCount ?? 0) + 1);
      const backoff = Math.min(96, 18 * bot.replanFailCount);
      bot.minPlanAt = Math.max(bot.minPlanAt ?? 0, match.tick + backoff);
      bot.planAt = Math.min(bot.planAt, bot.minPlanAt);
      bot.path = [];
      bot.stuckTicks += 6;
      return;
    }
  }

  // Pre-aim known enemy position when closing in, otherwise look smoothly ahead along path corners.
  if (recentSeen && horizontalDistance(bot, bot.lastSeenPos) <= 24) {
    face(bot, bot.lastSeenPos.x, (bot.lastSeenPos.y ?? bot.y) + 1.48, bot.lastSeenPos.z, 0.072);
  } else {
    const lookTarget = bot.path[Math.min(2, bot.path.length - 1)] ?? point;
    face(bot, lookTarget.x, (lookTarget.y ?? bot.y) + 1.62, lookTarget.z, 0.056);
  }

  if (destination) {
    bot.x = destination.x;
    bot.z = destination.z;
    updateBotElevation(bot, destination.y);
  }

  if (Math.hypot(bot.x - prevX, bot.z - prevZ) < 0.002) bot.stuckTicks += 1;
  else bot.stuckTicks = 0;

  // A bot sliding along a wall keeps moving without ever closing on its next waypoint, so the stuck counter never
  // fires and every replan takes the same edge again. On Mirage a T-spawn lurker rocked between x -17.5 and -19.3 for
  // whole rounds against a ledge it could not round. Mark the waypoint it cannot reach and route round it.
  const remaining = horizontalDistance(bot, point);
  if (!bot.waypoint || bot.waypoint.x !== point.x || bot.waypoint.z !== point.z) {
    bot.waypoint = point;
    bot.waypointCrowded = false;
    bot.waypointBest = remaining;
    bot.waypointSince = match.tick;
  } else if (remaining < bot.waypointBest - 0.05) {
    bot.waypointBest = remaining;
    bot.waypointSince = match.tick;
  }
  // A bot held back by squadmates is not evidence that the way is shut.
  if (crowdedAt(match, bot, bot, BOT_AVOID_RADIUS)) {
    bot.waypointCrowded = true;
    if (siteSpot && match.tick - bot.waypointSince > SPOT_TRADE_TICKS) tradeSiteSpots(match, bot, point);
  } else if (match.tick - bot.waypointSince > WAYPOINT_STALL_TICKS) {
    breakStalledEdge(match, bot, point);
    blockWaypoint(match, bot, point, 8);
    bot.waypoint = null;
    bot.path = [];
    bot.planAt = Math.max(match.tick, bot.minPlanAt ?? 0);
  }
}

// How long a bot may go without closing on its next waypoint before it treats the waypoint as out of reach; shorter
// when a replan is due, since walking bots close in every tick or two.
const WAYPOINT_STALL_TICKS = Math.round(TICK_RATE * 0.75);
const WAYPOINT_REPLAN_STALL_TICKS = 12;
const SPOT_TRADE_TICKS = Math.round(TICK_RATE * 0.35);

/**
 * On a narrow stair or catwalk a squadmate that already holds its spot can bar the only way to the others' spots. The
 * two trade spots then: the one in front walks on, and the one behind takes its place.
 */
function tradeSiteSpots(match, bot, point) {
  const ahead = horizontalDistance(bot, point);
  const mate = match.bots.find(other => other !== bot && other.alive && other.team === bot.team && other.siteArrived &&
    Math.abs(other.y - bot.y) < BOT_HEIGHT && horizontalDistance(other, bot) < BOT_AVOID_RADIUS &&
    horizontalDistance(other, point) < ahead);
  if (!mate) return;
  [bot.siteSpot, mate.siteSpot] = [mate.siteSpot, bot.siteSpot];
  [bot.siteWatchYaw, mate.siteWatchYaw] = [mate.siteWatchYaw, bot.siteWatchYaw];
  for (const each of [bot, mate]) {
    Object.assign(each, { siteArrived: false, path: [], patrolGoal: null, waypoint: null, stuckTicks: 0, planAt: match.tick, minPlanAt: match.tick });
  }
}

/**
 * The nav graph can link nodes across a wall the bot's collider cannot pass (Mirage T spawn: nodes at x 3.75 joined to
 * nodes at x 5-7.5 through the wall at x 4.4, so one bot in every round walked into it all round). When a bot stalls
 * short of a waypoint for the second time on the same edge, without squadmates in the way, the edge goes for the rest
 * of the match, for every bot.
 */
function breakStalledEdge(match, bot, point) {
  const nav = match.nav;
  if (!Array.isArray(point?.edges) || bot.waypointCrowded) return false;
  const failures = nav.edgeFailures ??= new Map();
  let broke = false;
  for (const neighbor of [...point.edges]) {
    if (horizontalDistance(neighbor, bot) > 2.2 || Math.abs((neighbor.y ?? bot.y) - bot.y) > 1) continue;
    const key = Math.min(neighbor.index, point.index) + ':' + Math.max(neighbor.index, point.index);
    const count = (failures.get(key) ?? 0) + 1;
    failures.set(key, count);
    if (count < 2) continue;
    neighbor.edges = neighbor.edges.filter(edge => edge !== point && edge.index !== point.index);
    point.edges = point.edges.filter(edge => edge !== neighbor && edge.index !== neighbor.index);
    broke = true;
  }
  return broke;
}

/** Makes routes for this bot avoid `point` for `seconds` (a soft cost, so a sole way through stays open). */
function blockWaypoint(match, bot, point, seconds) {
  const until = match.tick + Math.round(TICK_RATE * seconds);
  const kept = (bot.blockedPoints ?? []).filter(other => match.tick < other.until && horizontalDistance(other, point) > 0.5);
  kept.push({ x: point.x, z: point.z, blocked: true, until });
  bot.blockedPoints = kept.slice(-4);
}

function botCombatStrafe(match, bot, enemy) {
  const distToEnemy = horizontalDistance(bot, enemy);
  const reloading = match.tick < (bot.reloadingUntil ?? 0);
  const seekingCover = reloading || match.tick < (bot.retreatUntil ?? 0) || bot.health <= 45;
  const bursting = !reloading && bot.burstShots > 0 && bot.burstShots < 3;

  // Dynamic CS crouch-peek during close/mid bursts so bots don't stand rigidly at one head height.
  if (bursting && distToEnemy < 17 && distToEnemy > 3.5 && ((bot.id + roundSalt(match) + Math.floor(match.tick / 96)) % 3 === 0)) {
    bot.crouched = true;
    return;
  }
  bot.crouched = false;
  if (bursting && !seekingCover) return;

  // Fan out laterally away from any nearby squadmate to create crossfires instead of stacking.
  let forcedDir = 0;
  for (const mate of match.bots) {
    if (mate === bot || !mate.alive || mate.team !== bot.team) continue;
    const dist = horizontalDistance(bot, mate);
    if (dist < BOT_COMBAT_SPREAD) {
      const rightX = Math.cos(bot.yaw);
      const rightZ = -Math.sin(bot.yaw);
      const sideDot = (mate.x - bot.x) * rightX + (mate.z - bot.z) * rightZ;
      forcedDir = sideDot >= 0 ? -1 : 1;
      break;
    }
  }

  // When hurt or reloading, check if dipping left or right breaks LOS behind adjacent cover!
  if (forcedDir === 0 && seekingCover && (match.tick % 16 === 0)) {
    const rightX = Math.cos(bot.yaw);
    const rightZ = -Math.sin(bot.yaw);
    const enemyEye = eyes(enemy);
    const worldIdx = match.worldIndex ?? match.world;
    for (const dir of [1, -1]) {
      const probeX = bot.x + rightX * dir * 1.45;
      const probeZ = bot.z + rightZ * dir * 1.45;
      if (match.nav.canStand(probeX, probeZ, bot.y) === null) continue;
      const vec = [probeX - enemyEye[0], (bot.y + 1.45) - enemyEye[1], probeZ - enemyEye[2]];
      if (traceWorld(worldIdx, enemyEye, vec, 1) < 0.96) {
        forcedDir = dir;
        break;
      }
    }
  }

  if (forcedDir !== 0) {
    bot.strafeDir = forcedDir;
  } else if (match.tick >= bot.strafeUntil) {
    bot.strafeDir = -bot.strafeDir;
    bot.strafeUntil = match.tick + 22 + ((bot.id * 13 + match.tick) % 30);
  }
  const perpX = Math.cos(bot.yaw) * bot.strafeDir;
  const perpZ = -Math.sin(bot.yaw) * bot.strafeDir;
  const strafeSpeed = (seekingCover ? 3.8 : (forcedDir !== 0 ? 3.4 : 3.1)) * (bot.tag?.velocity ?? 1);
  const strafeStep = strafeSpeed * TICK;
  const stepped = match.nav.tryStep(bot, perpX * strafeStep, perpZ * strafeStep, false);
  if (stepped && horizontalDistance(stepped, enemy) > 2.4 && !crowdedAt(match, bot, stepped, BOT_MIN_SEPARATION)) {
    bot.x = stepped.x;
    bot.z = stepped.z;
    updateBotElevation(bot, stepped.y);
  } else {
    bot.strafeDir = -bot.strafeDir;
  }
}

/** The slot of the gun the bots hold, for what a decoy of theirs plays: the AK-47, or their pistol in a pistol round. */
export const botWeaponSlotOf = match => match.pistolRound ? match.botWeaponSlot ?? 1 : 0;
const BOT_RIFLE = Object.freeze({ damage: 18, head: 42, leg: 14, magazine: 24, spread: 0, spec: null, gap: 0 });

// What a bot shoots with: the usual rifle numbers, or in a pistol round its team pistol at a pistol's cadence.
// Values are the real pistol's scaled to the bots' 100 HP rifle balance (about half the body damage).
function botGunFor(match) {
  if (!match.pistolRound) return BOT_RIFLE;
  let gun = match.botGun;
  if (gun?.slot === match.botWeaponSlot) return gun;
  const spec = weaponFor(match, match.botWeaponSlot ?? 1);
  gun = Object.freeze({
    slot: match.botWeaponSlot, spec,
    damage: Math.round(spec.damage * 0.5), head: Math.round(Math.min(spec.headDamage ?? spec.damage * 4, spec.damage * 4) * 0.3),
    leg: Math.round((spec.legDamage ?? spec.damage) * 0.5), magazine: spec.magazine, spread: 0.012,
    gap: Math.round(spec.interval * TICK_RATE) + 10,
  });
  match.botGun = gun;
  return gun;
}

// The run speed of what the bots hold, in units/s: how hard a hit slows them depends on it.
const botRunSpeed = match => CS2_WEAPON_DATA[match.pistolRound ? weaponFor(match, match.botWeaponSlot ?? 1).cs2 : 'AK-47']?.speed[0] ?? 215;

// A bot's human reaction: the time from first seeing a target to the first shot. It grows with how far the
// target is from where the bot was looking and how far away it is, and varies per bot and per sighting, so a
// peek is never punished on the same tick it appears.
function botReactionTicks(match, bot, angleError, distance) {
  const jitter = ((bot.id * 37 + (match.roundSeed ? roundSalt(match) : 0) * 11 + match.tick) % 29) / 29;
  // 0.5 s for a target already on the crosshair, up to ~1.45 s for a flick across the screen at range.
  const seconds = 0.5 + Math.min(0.45, angleError * 0.4) + Math.min(0.2, distance / 150) + jitter * 0.3;
  return Math.round(seconds * TICK_RATE);
}

// Aim error added on top of a bot's burst spread: large when it has only just reacted, settling over
// ~0.6 s, and larger against a runner who is strafing.
export function botAimPenalty(match, bot, enemy, reactionTicks) {
  const settle = Math.min(1, Math.max(0, (match.tick - bot.targetSince - reactionTicks) / (0.9 * TICK_RATE)));
  const moving = Math.min(0.05, Math.hypot(enemy.vx ?? 0, enemy.vz ?? 0) * 0.008);
  return (1 - settle) * 0.1 + moving;
}

// One step in a direction, for a bot that is getting away from something. Returns whether there was room.
function botStepAway(match, bot, x, z, speed) {
  const stepped = match.nav.tryStep(bot, x * speed * TICK, z * speed * TICK, true);
  if (!stepped) return false;
  bot.x = stepped.x;
  bot.z = stepped.z;
  updateBotElevation(bot, stepped.y);
  return true;
}

/**
 * A blinded bot sees nobody. It turns away and backs off, or it sprays where it last knew someone to be, as some players do.
 */
function blindBotStep(match, bot) {
  bot.visibleEnemy = bot.target = null;
  bot.burstShots = 0;
  bot.path = [];
  bot.progressX = bot.x; bot.progressZ = bot.z;
  bot.progressTick = match.tick;
  const since = match.tick - (bot.blindFrom ?? match.tick);
  const known = bot.lastSeenPos && match.tick - bot.lastSeenTick < TICK_RATE * 5 ? bot.lastSeenPos : null;
  if (known && (bot.id * 7 + (bot.blindFrom ?? 0)) % 5 < 2) {
    if (since < 0.15 * TICK_RATE || since > 1.6 * TICK_RATE || match.tick < bot.fireAt || match.tick < (bot.reloadingUntil ?? 0)) return;
    const gun = botGunFor(match), drift = (bot.id * 9 + match.tick) * 1.47;
    const ray = shoot(match, bot, bot.team, bot.yaw + Math.sin(drift) * 0.11, bot.pitch + Math.cos(drift) * 0.05, gun.damage,
      gun.spec ? gun.spec.range : MAX_RANGE, { headDamage: gun.head, legDamage: gun.leg, penetrate: true, weapon: gun.spec });
    bot.shot = true;
    bot.fireAt = match.tick + (gun.gap || 13);
    match.botTracers.push({ from: ray.from, to: ray.to, impact: ray.impact, impacts: ray.impacts, hits: ray.hits, shooter: bot.id });
    return;
  }
  const dx = known ? bot.x - known.x : Math.sin(bot.yaw), dz = known ? bot.z - known.z : Math.cos(bot.yaw);
  const length = Math.hypot(dx, dz) || 1;
  // Its head goes down and away from the light.
  bot.pitch += Math.max(-0.03, Math.min(0.03, -0.7 - bot.pitch));
  if (since < 1.5 * TICK_RATE && match.nav) botStepAway(match, bot, dx / length, dz / length, 3.2);
}

function botStep(match, bot, enemies) {
  if (!bot.alive) return;
  depenetrateBot(match, bot);
  if (match.tick < (bot.blindUntil ?? 0)) return blindBotStep(match, bot);
  const away = match.utility?.escape(bot);
  if (away && (botStepAway(match, bot, away.x, away.z, 5.2) || botStepAway(match, bot, away.z, -away.x, 5.2) ||
      botStepAway(match, bot, -away.z, away.x, 5.2))) {
    bot.siteArrived = false;
    bot.path = [];
  }

  // True staggered 16 Hz LOS throttle (1 bot per tick), plus immediate re-scan when alerted or target died.
  const shouldScan = ((match.tick + bot.id) % LOS_SCAN_STRIDE) === 0 ||
    (bot.visibleEnemy && bot.visibleEnemy.health <= 0) ||
    bot.alertScan;
  if (shouldScan) {
    bot.alertScan = false;
    const from = eyes(bot);
    const lookX = -Math.sin(bot.yaw);
    const lookZ = -Math.cos(bot.yaw);
    // Only bypass the forward 125° vision cone if point-blank or just took direct damage (no 360° sound ESP).
    const damagedRecently = match.tick - (bot.damagedTick ?? -Infinity) < TICK_RATE * 2.0;
    let visible = null;
    const nearest = enemies.map(enemy => ({ enemy, distance: horizontalDistance(bot, enemy) }))
      .sort((a, b) => a.distance - b.distance);
    const worldIdx = match.worldIndex ?? match.world;
    for (const { enemy, distance } of nearest) {
      if (distance > BOT_VIEW) break;
      // Realistic ~125° vision cone unless the enemy is point-blank or just shot this bot.
      if (!damagedRecently && distance > 4.5 && bot.visibleEnemy !== enemy) {
        const toX = (enemy.x - bot.x) / Math.max(1e-4, distance);
        const toZ = (enemy.z - bot.z) / Math.max(1e-4, distance);
        if (toX * lookX + toZ * lookZ < 0.44) continue;
      }
      // Check both head (catches headglitches & peeks) and upper chest!
      const headH = enemy.y + (enemy.crouched ? 1.44 : 1.72);
      const chestH = enemy.y + (enemy.crouched ? 0.92 : 1.32);
      let seenHeight = null;
      for (const h of [headH, chestH]) {
        const vector = [enemy.x - from[0], h - from[1], enemy.z - from[2]];
        if (traceWorld(worldIdx, from, vector, 1) >= 1 && !match.utility?.hides(from, [enemy.x, h, enemy.z])) {
          const friendly = [match.player, ...match.bots].some(ally => ally !== bot && ally.team === bot.team && ally.health > 0
            && intersect(from, vector, actorBounds(ally), 1) < 1);
          if (!friendly) {
            seenHeight = h;
            break;
          }
        }
      }
      if (seenHeight !== null) {
        visible = { enemy, height: seenHeight };
        break;
      }
    }
    bot.visibleEnemy = visible?.enemy ?? null;
    bot.visibleHeight = visible?.height ?? 0;
    bot.nearestEnemy = nearest[0]?.enemy ?? null;
  } else if (bot.visibleEnemy) {
    bot.visibleHeight = bot.visibleEnemy.y + (bot.visibleEnemy.crouched ? 1.38 : 1.56);
  }

  if (!bot.visibleEnemy) {
    // Occasional 1-shot wallbang suppression if enemy just ducked behind thin cover (brief human hesitation first).
    const sinceLost = match.tick - bot.lastSeenTick;
    if (bot.lastSeenPos && bot.suppressShots > 0 && sinceLost > Math.round(0.20 * TICK_RATE) && sinceLost < Math.round(0.50 * TICK_RATE) &&
        match.tick >= bot.fireAt && match.tick >= (bot.reloadingUntil ?? 0)) {
      const aimPos = bot.lastSeenPos;
      const alignment = face(bot, aimPos.x, (aimPos.y ?? bot.y) + 1.42, aimPos.z, 0.045, 0.035);
      if (alignment < 0.09) {
        const drift = (bot.id * 9 + match.tick) * 1.47;
        const ray = shoot(match, bot, bot.team, bot.yaw + Math.sin(drift) * 0.032, bot.pitch + Math.cos(drift) * 0.018,
          16, MAX_RANGE, { headDamage: 36, legDamage: 12, penetrate: true });
        bot.shot = true;
        bot.suppressShots -= 1;
        bot.fireAt = match.tick + 24;
        match.botTracers.push({ from: ray.from, to: ray.to, impact: ray.impact, impacts: ray.impacts, hits: ray.hits, shooter: bot.id });
      }
    }
    bot.target = null;
    bot.burstShots = 0;
    const goal = bot.nearestEnemy ?? enemies[0];
    const { x, y, z } = bot;
    if (goal && !away) botMove(match, bot, goal);
    // Nobody walks into a fire: it waits in front of it.
    if (match.utility?.burning(bot.x, bot.y, bot.z, 0.35) && !match.utility.burning(x, y, z, 0.35)) {
      Object.assign(bot, { x, y, z, progressX: x, progressZ: z, progressTick: match.tick, stuckTicks: 0 });
    }
    return;
  }

  const enemy = bot.visibleEnemy;
  bot.holdUntil = 0;
  bot.tacticalGoal = null;
  bot.lastSeenPos = { x: enemy.x, y: enemy.y, z: enemy.z };
  bot.lastSeenTick = match.tick;
  bot.alertedTick = match.tick;
  bot.suppressShots = 1;
  if (bot.team === 1) alertSiteSquad(match, bot, enemy);
  bot.stuckTicks = 0;
  bot.progressX = bot.x;
  bot.progressZ = bot.z;
  bot.progressTick = match.tick;
  if (bot.target !== enemy) {
    bot.target = enemy;
    bot.targetSince = match.tick;
    bot.burstShots = 0;
    // Measure the angular error BEFORE turning, so the reaction depends on where the bot was looking.
    const initialYaw = Math.atan2(bot.x - enemy.x, bot.z - enemy.z);
    const initialErr = Math.abs(angleDelta(initialYaw, bot.yaw));
    bot.targetReactionTicks = botReactionTicks(match, bot, initialErr, horizontalDistance(bot, enemy));
  }
  // Human flick speed (~250 deg/s) instead of aimbot snap.
  const alignment = face(bot, enemy.x, bot.visibleHeight, enemy.z, 0.034, 0.028);
  if (!away) botCombatStrafe(match, bot, enemy);
  if (match.tick < (bot.reloadingUntil ?? 0)) return;
  const reactionTicks = bot.targetReactionTicks ?? 64;
  if (alignment < 0.085 && match.tick >= bot.fireAt && match.tick >= bot.targetSince + reactionTicks) {
    const gun = botGunFor(match);
    const burstSpread = 0.026 + gun.spread + bot.burstShots * 0.008 + botAimPenalty(match, bot, enemy, reactionTicks);
    const drift = (bot.id * 9 + match.tick) * 1.47;
    const ray = shoot(match, bot, bot.team,
      bot.yaw + Math.sin(drift) * burstSpread,
      bot.pitch + Math.cos(drift) * (burstSpread * 0.55),
      gun.damage, gun.spec ? gun.spec.range : MAX_RANGE, { headDamage: gun.head, legDamage: gun.leg, penetrate: true, weapon: gun.spec });
    bot.shot = true;
    match.botTracers.push({ from: ray.from, to: ray.to, impact: ray.impact, impacts: ray.impacts, hits: ray.hits, shooter: bot.id });
    bot.shotsInMag = (bot.shotsInMag ?? 0) + 1;
    if (bot.shotsInMag >= gun.magazine) {
      bot.shotsInMag = 0;
      bot.reloadingUntil = match.tick + Math.round(1.5 * TICK_RATE);
      bot.burstShots = 0;
      bot.fireAt = bot.reloadingUntil;
    } else {
      bot.burstShots = (bot.burstShots + 1) % 3;
      // Human burst rhythm: 3-shot burst, strafe reset, repeat. A pistol is tapped at its own cadence.
      bot.fireAt = match.tick + (bot.burstShots === 0 ? 44 : gun.gap || 16 + (bot.id % 3) * 2);
    }
  }
}

function advanceBotEffects(match) {
  match.botTracers = [];
  match.lastKill = null;
  match.lastKills = [];
  if (match.playerTag && recoverTagging(match.playerTag, TICK).velocity >= 1 && match.playerTag.stack >= 1) match.playerTag = null;
  for (const bot of match.bots) {
    bot.shot = false;
    if (bot.tag && recoverTagging(bot.tag, TICK).velocity >= 1 && bot.tag.stack >= 1) bot.tag = null;
    if (!bot.alive) {
      bot.deathAge = Math.min(BOT_FALL_SECONDS, (bot.deathAge ?? BOT_FALL_SECONDS) + TICK);
      bot.deathElapsed = (bot.deathElapsed ?? BOT_FALL_SECONDS) + TICK;
    }
  }
}

export function stepMatch(match, player, input = {}, options = {}) {
  applyGunplay(match, options);
  match.shot = null;
  match.shotSecondary = false;
  match.routesThisTick = 0;
  advanceBotEffects(match);
  if (options?.playerInvulnerable) {
    match.playerInvulnerable = true;
    match.health = 100;
  }

  Object.assign(match.player, player, { health: match.health, team: 0 });
  match.tick += 1;
  const weapon = updateWeapon(match, input, match.health > 0 && input.canAttack !== false);
  match.grenadeThrown = weapon?.category === 'Grenade';
  settleAccuracy(match, weaponFor(match, match.weapon), input);
  if (weapon && weapon.category !== 'Grenade') {
    match.shot = shootWeapon(match, weapon, match.shotSecondary, options?.aimAssist);
    if (!weapon.melee) alertBotsToSound(match, match.player, 22);
    if (match.shot.hit) {
      for (const vid of match.shot.victimIds ?? (match.shot.victimId != null ? [match.shot.victimId] : [])) {
        const victim = match.bots.find(b => b.id === vid);
        if (victim) onBotDamaged(match, victim, match.player);
      }
    }
  }
  if (match.phase !== 'playing') return;

  // Running footsteps alert nearby enemies within ~10m.
  if ((match.tick % 32) === 0 && match.health > 0 && player.grounded && !player.crouched) {
    if (Math.hypot(player.vx ?? 0, player.vz ?? 0) > 4.2) {
      alertBotsToSound(match, match.player, 10.5);
    }
  }

  const allies = [];
  const enemies = [];
  if (match.health > 0) allies.push(match.player);
  for (const bot of match.bots) {
    if (!bot.alive) continue;
    if (bot.team === 0) allies.push(bot);
    else enemies.push(bot);
  }
  for (const bot of match.bots) {
    botStep(match, bot, bot.team === 0 ? enemies : allies);
  }
  resolveBotOverlaps(match);

  const teamSize = [Number(match.health > 0), 0];
  for (const bot of match.bots) teamSize[bot.team] += Number(bot.alive);
  if (teamSize[0] === 0 || teamSize[1] === 0) {
    match.phase = 'ended';
    if (teamSize[0] !== teamSize[1]) {
      match.winner = teamSize[0] > teamSize[1] ? 0 : 1;
      match.score[match.winner] += 1;
    }
  }
}

/**
 * View-only animation facts for a pose, with the key names the replay sampler uses: `botCrouch` (bitmask over bot
 * index; a defeated bot keeps the stance it died in), and once a bot is down `botDeathElapsed` (uncapped seconds),
 * `botDeathCrouched` and `botDeathYaws` (world yaw of the killing bullet). While the runner is dead, `deathZone` and
 * `deathYaw` when known. The recorder keeps `botCrouch`, `botDeathYaws`, `deathZone` and `deathYaw`.
 */
export function botAnimationSnapshot(match) {
  const bots = match.bots ?? [];
  const botCrouch = bots.reduce((mask, bot, i) => mask | ((bot.alive ? bot.crouched : bot.deathCrouched) ? 1 << i : 0), 0);
  const anyDead = bots.some(bot => !bot.alive);
  const dead = match.health <= 0;
  return {
    ...(botCrouch && { botCrouch }),
    ...(anyDead && { botDeathElapsed: bots.map(bot => bot.alive ? null : (bot.deathElapsed ?? BOT_FALL_SECONDS)) }),
    ...(anyDead && { botDeathCrouched: bots.map(bot => bot.alive ? null : Boolean(bot.deathCrouched)) }),
    ...(anyDead && { botDeathYaws: bots.map(bot => bot.alive ? null : (bot.deathYaw ?? null)) }),
    ...(anyDead && { botDeathPitches: bots.map(bot => bot.alive ? null : (bot.deathPitch ?? null)) }),
    ...(anyDead && { botDeathPoints: bots.map(bot => bot.alive ? null : (bot.deathPoint ?? null)) }),
    ...(dead && match.playerDeathPoint && { deathPoint: match.playerDeathPoint }),
    ...(dead && Number.isFinite(match.playerDeathPitch) && { deathPitch: match.playerDeathPitch }),
    ...(dead && match.playerDeathZone && { deathZone: match.playerDeathZone }),
    ...(dead && Number.isFinite(match.playerDeathYaw) && { deathYaw: match.playerDeathYaw }),
  };
}

export function matchSnapshot(match) {
  return match.bots.map(bot => [bot.x, bot.y, bot.z, bot.yaw, bot.pitch, bot.health, bot.shot]);
}
