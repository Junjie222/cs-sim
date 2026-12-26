import { neighbours, smoothBetween, smoothTurn } from './smooth-sample.mjs';
import { breakImpacts } from './break-fx.mjs';
import { MAX_KEY_BITS } from './clip-hud.mjs';
import { defaultEyeY } from './crouch-view.mjs';
import { normalizeTakeEdit } from './take-edit.mjs';
import { BOT_FALL_SECONDS, WEAPONS } from './match.mjs';
import { checkedMapProps, createMapPropRecorder, sampledMapProps } from './map-prop-replay.mjs';
import { TICK_RATE } from './movement.mjs';
import { createViewmodelState, resetViewmodelState, stepViewmodelTravel } from './viewmodel-motion.mjs';
import { createGaitTracker, KEY_WALK, UNDER_FIELDS, wrapDegrees } from './anim-gait.mjs';
import { IMPACT_SECONDS, MAX_IMPACTS, shotsUntil, takeShots } from './shot-log.mjs';
import { createTakeEventLog, normalizeTakeEvents } from './take-events.mjs';
import { createHudLog, normalizeHudLog } from './hud-log.mjs';

const FORMAT = 'valorant-source-replay';
const VERSION = 1;
const MAX_TICK_RATE = 256;
const ANGLE_TURN = 2 * Math.PI;
const IDENTIFIER = /^[a-z0-9][a-z0-9_-]{0,79}$/i;
const EVENT_TYPES = new Set(['jump', 'bhop', 'jumpbug', 'edgebug', 'edgejump']);
const COMBAT_FLAGS = ['shot', 'reloading', 'equip', 'inspect', 'secondaryShot', 'scoped', 'practiceBots', 'unsilenced', 'lastRound'];
const MAX_BOTS = 9;
const MAX_WEAPON_INDEX = WEAPONS.length - 1;
const SCOPE_FIELDS = [['zoomFov', 90], ['inaccuracy', 1]];
const SHOT_FLASH_SECONDS = 0.065;
const BOT_YAW_LIMIT = Math.floor(Math.PI * 1000) / 1000;
const BOT_PITCH_LIMIT = Math.floor(Math.PI * 500) / 1000;
const weaponTimings = new WeakMap();
const viewmodelTracks = new WeakMap();
const animTracks = new WeakMap();
const botTracks = new WeakMap();
const worldShots = new WeakMap();
const shotLogs = new WeakMap();
const JUMP_EVENTS = new Set(['jump', 'bhop', 'jumpbug', 'edgejump']);
const DEATH_ZONES = new Set(['head', 'body', 'leg']);
// A take that opens on a bot whose capped death age is saturated (1.2 s) cannot know how long ago it died.
const LONG_DEAD_SECONDS = 30;
const BOT_MOVE_LIMIT = 3.5;
const BOT_SPEED_LIMIT = 8;
const MAX_ANIM_AGE = 99;

export const MAX_REPLAY_SECONDS = 3600;
export const MAX_REPLAY_TEXT_LENGTH = 128 * 1024 * 1024;
export const TRACER_SECONDS = 0.18;
// The largest recoil a frame may store (radians). A recorder clamps to these instead of failing the tick: CS2's MAG-7
// punch briefly passes 0.35, and the viewmodel clamps the same way when it plays a take back.
export const RECORDED_RECOIL_PITCH = 0.35;
export const RECORDED_RECOIL_YAW = 0.15;
// blood: a CS2 wall blood splat; bloodfloor: a CS2 floor spray that lands `delay` s after the shot and lasts `life` s.
const IMPACT_KINDS = new Set(['wall', 'exit', 'flesh', 'headshot', 'blood', 'bloodfloor']);

function normalizeYaw(yaw) {
  if (yaw >= -Math.PI && yaw < Math.PI) {
    return yaw;
  }
  return ((yaw + Math.PI) % ANGLE_TURN + ANGLE_TURN) % ANGLE_TURN - Math.PI;
}

function bounded(value, limit) {
  return Number.isFinite(value) && Math.abs(value) <= limit;
}

function validHealth(value) {
  return Number.isFinite(value) && value >= 0 && value <= 100;
}

function compact(value) {
  return Math.round(value * 1000) / 1000;
}

function compactAngle(value, limit) {
  return Math.max(-limit, Math.min(limit, compact(value)));
}

function checkedCombat(combat, tick) {
  const invalid = () => new Error(`Invalid combat data at replay frame ${tick}.`);
  function checkedPoint(point) {
    if (!Array.isArray(point) || point.length !== 3) throw invalid();
    return Array.from(point, coordinate => {
      if (!bounded(coordinate, 101000)) throw invalid();
      return compact(coordinate);
    });
  }
  if (!combat || typeof combat !== 'object') {
    throw invalid();
  }

  const { bots, weapon, health } = combat;
  const fields = {};
  if (weapon !== undefined) {
    if (!Number.isInteger(weapon) || weapon < 0 || weapon > MAX_WEAPON_INDEX) {
      throw invalid();
    }
    fields.weapon = weapon;
  }
  if (combat.botWeapon !== undefined) {
    // The one gun every bot holds in a pistol round; other rounds leave the rig's own rifle.
    if (!Number.isInteger(combat.botWeapon) || combat.botWeapon < 0 || combat.botWeapon > MAX_WEAPON_INDEX) throw invalid();
    fields.botWeapon = combat.botWeapon;
  }
  if (combat.skin !== undefined) {
    if (weapon === undefined || (combat.skin !== null && (typeof combat.skin !== 'string' || !/^(?:melee:)?[a-f0-9]{16,32}$/.test(combat.skin)))) throw invalid();
    fields.skin = combat.skin;
  }
  if (health !== undefined) {
    if (!validHealth(health)) {
      throw invalid();
    }
    fields.health = compact(health);
  }
  for (const flag of COMBAT_FLAGS) {
    const value = combat[flag];
    if (value === undefined) continue;
    if (typeof value !== 'boolean') {
      throw invalid();
    }
    fields[flag] = value;
  }
  if (combat.keys !== undefined) {
    if (!Number.isInteger(combat.keys) || combat.keys < 0 || combat.keys > MAX_KEY_BITS) throw invalid();
    if (combat.keys) fields.keys = combat.keys;
  }
  if (combat.scopeLevel !== undefined) {
    const allowed = WEAPONS[weapon]?.zoom?.length ?? 0;
    if (combat.scoped !== true || !Number.isInteger(combat.scopeLevel) || combat.scopeLevel < 1 || combat.scopeLevel > allowed) throw invalid();
    fields.scopeLevel = combat.scopeLevel;
  }
  // A CS2 scope's own FOV and the gun's error in it. Older takes have neither and keep the zoom they were made with.
  for (const [name, max] of SCOPE_FIELDS) {
    if (combat[name] === undefined) continue;
    if (combat.scoped !== true || !bounded(combat[name], max) || combat[name] < 0) throw invalid();
    // The error decides how sharp a scope is: a thousandth is six pixels at the AWP's second zoom, so it keeps more digits.
    fields[name] = Math.round(combat[name] * 1e5) / 1e5;
  }
  if (combat.csTurn !== undefined) {
    if (!Array.isArray(combat.csTurn) || combat.csTurn.length !== 2 ||
        ![combat.csTurn[0], combat.csTurn[1]].every(value => bounded(value, Math.PI + 0.00001))) throw invalid();
    fields.csTurn = combat.csTurn.map(compact);
  }
  if (combat.sway !== undefined) {
    if (!Array.isArray(combat.sway) || combat.sway.length !== 2 ||
        ![combat.sway[0], combat.sway[1]].every(value => bounded(value, 0.18))) throw invalid();
    fields.sway = combat.sway.map(compact);
  }
  if (combat.recoilPitch !== undefined) {
    if (!bounded(combat.recoilPitch, RECORDED_RECOIL_PITCH) || combat.recoilPitch < 0) throw invalid();
    fields.recoilPitch = compact(combat.recoilPitch);
  }
  if (combat.recoilYaw !== undefined) {
    if (!bounded(combat.recoilYaw, RECORDED_RECOIL_YAW)) throw invalid();
    fields.recoilYaw = compact(combat.recoilYaw);
  }
  if (combat.tracer !== undefined) {
    const { start, end, impact, impacts, hit, headshot } = combat.tracer ?? {};
    if ([impact, hit, headshot].some(flag => flag !== undefined && typeof flag !== 'boolean')) throw invalid();
    let checkedImpacts;
    if (impacts !== undefined) {
      if (!Array.isArray(impacts) || impacts.length > 18) throw invalid();
      checkedImpacts = impacts.map(ev => {
        if (!ev || typeof ev !== 'object' || !IMPACT_KINDS.has(ev.kind)) throw invalid();
        const blood = ev.kind === 'blood' || ev.kind === 'bloodfloor';
        if (blood && (!Number.isInteger(ev.tile) || ev.tile < 0 || ev.tile > 63 || !bounded(ev.size, 4) || ev.size <= 0 ||
          !bounded(ev.spin, 100) || !ev.normal)) throw invalid();
        if (ev.kind === 'bloodfloor' && (!bounded(ev.delay, 5) || ev.delay < 0 || !bounded(ev.life, 60) || ev.life <= 0)) throw invalid();
        return {
          pos: checkedPoint(ev.pos),
          ...(ev.normal ? { normal: checkedPoint(ev.normal) } : {}),
          kind: ev.kind,
          // What the wall is made of, for its mark, debris and sound. Older takes do not say.
          ...(typeof ev.surface === 'string' && /^[a-z]{1,24}$/.test(ev.surface) && { surface: ev.surface }),
          ...(ev.graze !== undefined && bounded(ev.graze, 10) && { graze: compact(ev.graze) }),
          ...(blood && { tile: ev.tile, size: compact(ev.size), spin: compact(ev.spin) }),
          ...(ev.kind === 'bloodfloor' && { delay: compact(ev.delay), life: compact(ev.life) }),
        };
      });
    }
    fields.tracer = {
      start: checkedPoint(start),
      end: checkedPoint(end),
      ...(impact !== undefined && { impact }),
      ...(hit && { hit }), ...(headshot && { headshot }),
      ...(checkedImpacts?.length && { impacts: checkedImpacts }),
    };
  }
  if (combat.boostTeammate !== undefined) {
    const { x, y, z, yaw, speed, crouched } = combat.boostTeammate ?? {};
    if (![x, y, z].every(value => bounded(value, 100000)) || !bounded(yaw, 1000000) ||
        !bounded(speed, 100) || speed < 0 || typeof crouched !== 'boolean') throw invalid();
    fields.boostTeammate = {
      x: compact(x), y: compact(y), z: compact(z),
      yaw: compactAngle(normalizeYaw(yaw), BOT_YAW_LIMIT), speed: compact(speed), crouched,
    };
  }
  if (combat.thrownGrenades !== undefined) {
    const grenades = combat.thrownGrenades;
    if (!Array.isArray(grenades) || grenades.length > 12) throw invalid();
    const ids = new Set();
    fields.thrownGrenades = Array.from(grenades, grenade => {
      const { id, slot, x, y, z, age, restedAt } = grenade ?? {};
      if (!Number.isSafeInteger(id) || id < 0 || ids.has(id) || !Number.isInteger(slot) ||
          WEAPONS[slot]?.category !== 'Grenade' || ![x, y, z].every(value => bounded(value, 100000)) ||
          !bounded(age, 60) || (restedAt !== undefined && (!bounded(restedAt, 60) || restedAt < 0 || restedAt > age))) {
        throw invalid();
      }
      ids.add(id);
      return { id, slot, x: compact(x), y: compact(y), z: compact(z), age: compact(age),
        ...(restedAt !== undefined && { restedAt: compact(restedAt) }) };
    });
  }
  if (bots !== undefined) {
    if (!Array.isArray(bots) || bots.length > MAX_BOTS) {
      throw invalid();
    }
    fields.bots = Array.from(bots, row => {
      if (!Array.isArray(row) || row.length !== 7) {
        throw invalid();
      }
      const [x, y, z, yaw, pitch, hp, fired] = row;
      if (!bounded(x, 100000) || !bounded(y, 100000) || !bounded(z, 100000) ||
          !bounded(yaw, 1000000) || !bounded(pitch, Math.PI / 2) ||
          !validHealth(hp) || typeof fired !== 'boolean') {
        throw invalid();
      }
      return [
        compact(x), compact(y), compact(z),
        compactAngle(normalizeYaw(yaw), BOT_YAW_LIMIT), compactAngle(pitch, BOT_PITCH_LIMIT),
        compact(hp), fired,
      ];
    });
  }
  // A take can start midway through a fall. Subsequent deaths are visible in the health samples.
  if (tick === 0 && combat.botDeathAges !== undefined) {
    const ages = combat.botDeathAges;
    if (!Array.isArray(ages) || ages.length !== bots?.length) throw invalid();
    fields.botDeathAges = Array.from(ages, (age, i) => {
      if (age === null && bots[i][5] > 0) return null;
      if (bots[i][5] !== 0 || !Number.isFinite(age) || age < 0 || age > BOT_FALL_SECONDS) throw invalid();
      return compact(age);
    });
  }
  // The legacy fall clock stops before the physics simulation does. Keep the full clock at take start.
  if (tick === 0 && combat.botDeathElapsed !== undefined) {
    const elapsed = combat.botDeathElapsed;
    if (!Array.isArray(elapsed) || elapsed.length !== bots?.length) throw invalid();
    fields.botDeathElapsed = Array.from(elapsed, (age, i) => {
      if (age === null && bots[i][5] > 0) return null;
      if (bots[i][5] !== 0 || !Number.isFinite(age) || age < 0) throw invalid();
      return compact(Math.min(age, LONG_DEAD_SECONDS));
    });
  }
  if (combat.botDeathZones !== undefined) {
    const zones = combat.botDeathZones;
    if (!Array.isArray(zones) || zones.length !== bots?.length) throw invalid();
    fields.botDeathZones = Array.from(zones, zone => {
      if (zone === null || zone === 'head' || zone === 'body' || zone === 'leg') return zone;
      throw invalid();
    });
  }
  if (combat.botDeathWall !== undefined) {
    const walls = combat.botDeathWall;
    if (!Array.isArray(walls) || walls.length !== bots?.length || walls.some(flag => typeof flag !== 'boolean')) throw invalid();
    if (walls.some(Boolean)) fields.botDeathWall = Array.from(walls);
  }
  if (combat.botCrouch !== undefined) {
    const mask = combat.botCrouch;
    if (!Number.isInteger(mask) || mask < 0 || mask >= 1 << MAX_BOTS || !bots || (mask >> bots.length) !== 0) throw invalid();
    if (mask) fields.botCrouch = mask;
  }
  if (combat.botDeathYaws !== undefined) {
    const yaws = combat.botDeathYaws;
    if (!Array.isArray(yaws) || yaws.length !== bots?.length) throw invalid();
    const checked = Array.from(yaws, (yaw, i) => {
      if (yaw === null) return null;
      if (!bounded(yaw, 1000000) || bots[i][5] !== 0) throw invalid();
      return compactAngle(normalizeYaw(yaw), BOT_YAW_LIMIT);
    });
    if (checked.some(yaw => yaw !== null)) fields.botDeathYaws = checked;
  }
  if (combat.botDeathPitches !== undefined) {
    const pitches = combat.botDeathPitches;
    if (!Array.isArray(pitches) || pitches.length !== bots?.length) throw invalid();
    const checked = Array.from(pitches, (pitch, i) => {
      if (pitch === null) return null;
      if (!bounded(pitch, Math.PI / 2) || bots[i][5] !== 0) throw invalid();
      return compactAngle(pitch, BOT_PITCH_LIMIT);
    });
    if (checked.some(pitch => pitch !== null)) fields.botDeathPitches = checked;
  }
  if (combat.botDeathPoints !== undefined) {
    const points = combat.botDeathPoints;
    if (!Array.isArray(points) || points.length !== bots?.length) throw invalid();
    fields.botDeathPoints = Array.from(points, (point, i) => {
      if (point === null) return null;
      if (bots[i][5] !== 0) throw invalid();
      return checkedPoint(point);
    });
  }
  if (combat.deathPoint != null) {
    if (fields.health !== 0) throw invalid();
    fields.deathPoint = checkedPoint(combat.deathPoint);
  }
  if (combat.deathPitch != null) {
    if (fields.health !== 0 || !bounded(combat.deathPitch, Math.PI / 2)) throw invalid();
    fields.deathPitch = compactAngle(combat.deathPitch, BOT_PITCH_LIMIT);
  }
  // The runner's killing blow, stored on the health 0 frame (the recorder keeps only the first one).
  for (const field of ['deathZone', 'deathYaw']) {
    if (combat[field] === undefined || combat[field] === null) continue;
    if (fields.health !== 0 || (field === 'deathZone' ? !DEATH_ZONES.has(combat.deathZone) : !bounded(combat.deathYaw, 1000000))) throw invalid();
    fields[field] = field === 'deathZone' ? combat.deathZone : compactAngle(normalizeYaw(combat.deathYaw), BOT_YAW_LIMIT);
  }
  return fields;
}

function checkedFrame(frame, tick, combat = frame) {
  if (!frame || typeof frame !== 'object') {
    throw new Error(`Invalid replay frame ${tick}.`);
  }

  const { x, y, z, vx, vy, vz, yaw, pitch, grounded, crouched, eyeY, stanceBlend } = frame;
  if (!bounded(x, 100000) || !bounded(y, 100000) || !bounded(z, 100000) ||
      !bounded(vx, 10000) || !bounded(vy, 10000) || !bounded(vz, 10000) ||
      !bounded(yaw, 1000000) || !bounded(pitch, Math.PI / 2) ||
      typeof grounded !== 'boolean' || typeof crouched !== 'boolean' ||
      (frame.teleport !== undefined && typeof frame.teleport !== 'boolean') ||
      (frame.ladder !== undefined && typeof frame.ladder !== 'boolean') ||
      (frame.ladderYaw !== undefined && !bounded(frame.ladderYaw, 1000000)) ||
      (eyeY !== undefined && (!Number.isFinite(eyeY) || !bounded(eyeY - y, 2.5))) ||
      (stanceBlend !== undefined && (!Number.isFinite(stanceBlend) || stanceBlend < 0 || stanceBlend > 1))) {
    throw new Error(`Invalid replay frame ${tick}.`);
  }

  return {
    x, y, z, vx, vy, vz, yaw: normalizeYaw(yaw), pitch, grounded, crouched,
    ...(frame.teleport && { teleport: true }),
    ...(frame.ladder && { ladder: true }),
    // The yaw that faces INTO the ladder, only meaningful while climbing.
    ...(frame.ladder && frame.ladderYaw !== undefined && { ladderYaw: compactAngle(normalizeYaw(frame.ladderYaw), BOT_YAW_LIMIT) }),
    ...(eyeY !== undefined && { eyeY: compact(eyeY) }),
    ...(stanceBlend !== undefined && { stanceBlend: compact(stanceBlend) }),
    ...checkedCombat(combat, tick),
  };
}

function frameLimit(tickRate) {
  if (!Number.isInteger(tickRate) || tickRate < 1 || tickRate > MAX_TICK_RATE) {
    throw new Error('Invalid replay tick rate.');
  }
  return MAX_REPLAY_SECONDS * tickRate + 1;
}

function validateIdentifiers(mapId, checkpointId) {
  if (typeof mapId !== 'string' || !IDENTIFIER.test(mapId)) {
    throw new Error('Invalid replay map ID.');
  }
  if (checkpointId !== null && (typeof checkpointId !== 'string' || !IDENTIFIER.test(checkpointId))) {
    throw new Error('Invalid replay checkpoint ID.');
  }
}

/**
 * Version 1 stores sampled player poses indexed by tick, starting with tick zero.
 * Positions are feet in world coordinates (metres, Y up). View angles are radians.
 * Frames may store the absolute camera height and visual crouch blend (0 to 1).
 * Events are sorted tick/type markers, with at most one of each type per tick.
 * Match frames may also store player weapon index, health, reload state,
 * one-tick shot, equip and inspect pulses, and bot tuples
 * [x, y, z, yaw, pitch, health, shot] in ally-then-enemy order.
 * A shot may also store its world tracer or mark a secondary knife attack.
 * Weapon index changes always count as equip ticks.
 * New takes may set quickEquip to use the shorter draw timing.
 * Optional animation fields (older readers drop them, older takes default them): `botCrouch` (bitmask over the bot
 * rows), `botDeathYaws` (world yaw in radians of the bullet that killed each defeated bot, else null), the player's
 * `ladderYaw` (the yaw that faces into the ladder while climbing) and, on the first health 0 frame, `deathZone` and
 * `deathYaw`. sampleReplay derives `anim`, `botAnim` and the uncapped death clocks from the recorded frames alone.
 * What happened around the player (steps, the bots' shots and deaths, grenades) is in `takeEvents` (take-events.mjs).
 */
function recordedLoadout(agentCode, weaponSkins, weaponFinishes) {
  const loadout = {};
  if (agentCode !== undefined) {
    if (typeof agentCode !== 'string' || !/^[a-zA-Z0-9_]{1,64}$/.test(agentCode)) throw new Error('Invalid recorded agent.');
    loadout.agentCode = agentCode;
  }
  if (weaponSkins !== undefined) {
    if (!weaponSkins || typeof weaponSkins !== 'object' || Array.isArray(weaponSkins)) throw new Error('Invalid recorded skins.');
    const entries = Object.entries(weaponSkins);
    if (entries.some(([slot, key]) => !/^(?:[0-9]|[12][0-9]|3[01])$/.test(slot) || typeof key !== 'string' ||
      !key.length || key.length > 300 || /[\u0000-\u001f]/.test(key))) throw new Error('Invalid recorded skin.');
    if (entries.length) loadout.weaponSkins = Object.fromEntries(entries);
  }
  if (weaponFinishes !== undefined) {
    // The CS2 paint kits the runner had on when the take started: armory slot -> kit id.
    if (!weaponFinishes || typeof weaponFinishes !== 'object' || Array.isArray(weaponFinishes)) throw new Error('Invalid recorded finishes.');
    const entries = Object.entries(weaponFinishes);
    if (entries.length > 64 || entries.some(([slot, id]) => !/^\d{1,3}$/.test(slot) || typeof id !== 'string' || !/^[A-Za-z0-9_.-]{1,64}$/.test(id))) {
      throw new Error('Invalid recorded finish.');
    }
    if (entries.length) loadout.weaponFinishes = Object.fromEntries(entries);
  }
  return loadout;
}

// The JSON text of a recorded take's frames array, written tick by tick while it was recorded (see keepText). It is
// handed over once: the take text cache keeps it inside the take's text, and a second reference here would hold a
// second copy of a long take's text (tens of MB) once that text has been sent to disk and flattened.
const recordedFrameTexts = new WeakMap();
export function takeRecordedFramesJson(take) {
  const text = recordedFrameTexts.get(take);
  recordedFrameTexts.delete(take);
  return text;
}

/**
 * keepText writes each frame's JSON as it is captured (10-15 µs a tick with 9 bots), so saving a long take
 * afterwards joins text instead of stringifying every frame at once on the main thread, and `full` can also stop the
 * take once its frames, events, world events and map props reach maxTextLength characters (a take file must stay under
 * MAX_REPLAY_TEXT_LENGTH to reopen).
 */
export function createRecorder({ mapId, sceneSha256, checkpointId = null, tickRate, quickEquip = false, agentCode, weaponSkins, weaponFinishes, readMapProps, readEyeExposure, team, maxSeconds = MAX_REPLAY_SECONDS, keepText = false, maxTextLength = Infinity }) {
  validateIdentifiers(mapId, checkpointId);
  const loadout = recordedLoadout(agentCode, weaponSkins, weaponFinishes);
  const baseLimit = frameLimit(tickRate);
  const limit = maxSeconds === Infinity ? Infinity
    : (Number.isFinite(maxSeconds) && maxSeconds > 0 ? Math.min(baseLimit, Math.round(maxSeconds * tickRate) + 1) : baseLimit);
  const frames = [];
  const events = [];
  const propRecorder = createMapPropRecorder(sceneSha256 && readMapProps);
  const world = createTakeEventLog();
  const hud = createHudLog();
  // Frame JSON in joined runs of 1024, so a long take is a few thousand strings rather than one per tick.
  const textRuns = [];
  let textRun = [];
  let textLength = 0;
  let eventTextLength = 0;
  // How bright the picture was as the take began, on a map the eye adapts on (eye-exposure.mjs).
  let eyeExposure;
  let finished = false;
  let replay = null;
  const full = () => frames.length >= limit ||
    textLength + eventTextLength + world.textLength + hud.textLength + (propRecorder?.textLength ?? 0) >= maxTextLength;

  return {
    get full() {
      return full();
    },

    /**
     * Adds the next tick. Everything kept is copied, so a caller may hand over objects it reuses. `worldEvents` are
     * this tick's rows for the take's event channel (take-events.mjs): `{ type, pos, data }`. `combat.hud` is what the HUD shows
     * beside the frame (hud-log.mjs).
     */
    capture(player, markers = [], combat = {}, worldEvents = undefined) {
      if (finished || full()) {
        return false;
      }
      if (!Array.isArray(markers)) {
        throw new Error('Replay events must be an array.');
      }
      for (const type of markers) {
        if (!EVENT_TYPES.has(type)) {
          throw new Error('Invalid replay event type.');
        }
      }

      const tick = frames.length;
      const frame = checkedFrame(player, tick, combat);
      if (frame.skin === (loadout.weaponSkins?.[frame.weapon] ?? null)) delete frame.skin;
      // Only the first health 0 frame carries how the runner died.
      if (frames[tick - 1]?.health === 0) {
        delete frame.deathZone;
        delete frame.deathYaw;
        delete frame.deathPitch;
        delete frame.deathPoint;
      }
      // The impact angle belongs to the transition, not every subsequent dead frame.
      for (const key of ['botDeathPitches', 'botDeathPoints']) {
        const values = frame[key];
        if (!values) continue;
        for (let i = 0; i < values.length; i++) if (frames[tick - 1]?.bots?.[i]?.[5] === 0) values[i] = null;
        if (values.every(value => value === null)) delete frame[key];
      }
      frames.push(frame);
      if (tick === 0) eyeExposure = checkedEyeExposure(readEyeExposure?.());
      if (keepText) {
        // A frame is never changed once pushed, so its text now is its text at save time.
        const text = JSON.stringify(frame);
        textRun.push(text);
        textLength += text.length + 1;
        if (textRun.length === 1024) {
          textRuns.push(textRun.join(','));
          textRun = [];
        }
      }
      propRecorder?.capture(tick);
      world.add(tick, worldEvents);
      hud.add(tick, combat.hud);
      if (markers.length > 0) {
        for (const type of new Set(markers)) {
          events.push({ tick, type });
          eventTextLength += JSON.stringify({ tick, type }).length + 1;
        }
      }
      return true;
    },

    finish() {
      if (!finished) {
        finished = true;
        if (frames.length > 0) {
          replay = { format: FORMAT, version: VERSION, mapId, checkpointId, tickRate, frames, events, ...loadout,
            ...((team === 'ct' || team === 't') && { team }),
            ...(/^[a-f0-9]{64}$/.test(sceneSha256) && { sceneSha256 }),
            ...(quickEquip && { quickEquip: true }),
            // Takes made before 2026-12-22 dipped the Counter-Strike viewmodel on jumps and landings; the game has no such motion.
            ...(frames.some(frame => frame.csTurn) && { steadyAir: true }),
            ...(eyeExposure && { eyeExposure }) };
          const props = propRecorder?.finish();
          if (props?.length) replay.mapProps = props;
          const takeEvents = world.finish();
          if (takeEvents) replay.takeEvents = takeEvents;
          const shown = hud.finish();
          if (shown) replay.hud = shown;
          if (keepText) {
            if (textRun.length) textRuns.push(textRun.join(','));
            recordedFrameTexts.set(replay, `[${textRuns.join(',')}]`);
            textRuns.length = 0;
            textRun = [];
          }
        }
      }
      return replay;
    },
  };
}

const checkedEyeExposure = value => typeof value === 'number' && value > 0 && value <= 100 ? Math.round(value * 1e5) / 1e5 : undefined;

export function parseReplay(text, mapIds) {
  if (typeof text !== 'string' || text.length > MAX_REPLAY_TEXT_LENGTH) {
    throw new Error('Replay file exceeds the supported size.');
  }

  let data;
  try {
    data = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    throw new Error('Replay file is missing valid JSON.');
  }

  if (data?.format !== FORMAT || data.version !== VERSION) {
    throw new Error('Unsupported replay format or version.');
  }

  const { mapId, checkpointId, tickRate, quickEquip, team } = data;
  if (data.sceneSha256 !== undefined && !/^[a-f0-9]{64}$/.test(data.sceneSha256)) throw new Error('Invalid replay scene digest.');
  validateIdentifiers(mapId, checkpointId);
  if (quickEquip !== undefined && typeof quickEquip !== 'boolean') throw new Error('Invalid replay equip timing.');
  if (team !== undefined && team !== 'ct' && team !== 't') throw new Error('Invalid replay team.');
  if (!new Set(mapIds).has(mapId)) {
    throw new Error(`Replay map "${mapId}" is unavailable.`);
  }
  const limit = frameLimit(tickRate);
  if (!Array.isArray(data.frames) || data.frames.length < 1 || data.frames.length > limit) {
    throw new Error('Invalid replay frame count.');
  }
  if (!Array.isArray(data.events) || data.events.length > data.frames.length * EVENT_TYPES.size) {
    throw new Error('Invalid replay event count.');
  }

  const frames = data.frames.map((frame, tick) => checkedFrame(frame, tick));
  let previousTick = -1;
  const typesAtTick = new Set();
  const events = data.events.map((event, index) => {
    const { tick, type } = event ?? {};
    if (!Number.isInteger(tick) || tick < 0 || tick >= frames.length || tick < previousTick ||
        !EVENT_TYPES.has(type)) {
      throw new Error(`Invalid replay event ${index}.`);
    }
    if (tick !== previousTick) {
      previousTick = tick;
      typesAtTick.clear();
    }
    if (typesAtTick.has(type)) {
      throw new Error(`Duplicate replay event at tick ${tick}.`);
    }
    typesAtTick.add(type);
    return { tick, type };
  });

  const props = checkedMapProps(data.mapProps, frames.length);
  const takeEvents = normalizeTakeEvents(data.takeEvents, frames.length);
  const hud = normalizeHudLog(data.hud, frames.length);
  const edit = normalizeTakeEdit(data.edit);
  if (props?.length && !data.sceneSha256) throw new Error('Recorded map props need their scene digest.');
  return { format: FORMAT, version: VERSION, mapId, checkpointId, tickRate, frames, events, ...recordedLoadout(data.agentCode, data.weaponSkins, data.weaponFinishes),
    ...(team && { team }),
    ...(props?.length && { mapProps: props }),
    ...(takeEvents && { takeEvents }),
    ...(hud && { hud }),
    ...(data.sceneSha256 && { sceneSha256: data.sceneSha256 }),
    ...(quickEquip && { quickEquip: true }),
    ...(data.steadyAir === true && { steadyAir: true }),
    // Takes made before 2026-12-22 have none and keep the one exposure of their map.
    ...(checkedEyeExposure(data.eyeExposure) && { eyeExposure: data.eyeExposure }),
    ...(edit && { edit }) };
}

export function replayDuration(replay) {
  return (replay.frames.length - 1) / replay.tickRate;
}

function weaponTimingFor(replay) {
  const cached = weaponTimings.get(replay);
  if (cached) return cached;

  const shotTicks = new Int32Array(replay.frames.length);
  const reloadTicks = new Int32Array(replay.frames.length);
  const equipTicks = new Int32Array(replay.frames.length);
  const inspectTicks = new Int32Array(replay.frames.length);
  const deathTicks = new Int32Array(replay.frames.length);
  const impactTicks = new Int32Array(replay.frames.length);
  const cutTicks = new Int32Array(replay.frames.length);
  let impactTick = -1;
  let cutTick = 0;
  let weapon = replay.frames[0].weapon;
  let skin = replay.frames[0].skin === undefined ? replay.weaponSkins?.[weapon] : replay.frames[0].skin;
  let shotTick = -1;
  let reloadTick = -1;
  let equipTick = 0;
  let inspectTick = -1;
  let deathTick = -1;
  let drawCut = false;
  const drawCuts = new Uint8Array(replay.frames.length);
  for (const [tick, frame] of replay.frames.entries()) {
    const frameSkin = frame.skin === undefined ? replay.weaponSkins?.[frame.weapon] : frame.skin;
    const equipped = frame.weapon !== weapon || frameSkin !== skin || frame.equip;
    if (equipped) {
      weapon = frame.weapon;
      skin = frameSkin;
      equipTick = tick;
      shotTick = reloadTick = -1;
      drawCut = false;
    }
    if (frame.shot) shotTick = tick;
    if (!frame.reloading) reloadTick = -1;
    else if (reloadTick < 0) reloadTick = tick;
    if (equipped || frame.shot || frame.reloading) inspectTick = -1;
    else if (frame.inspect) inspectTick = tick;
    drawCut ||= frame.shot || inspectTick === tick;
    shotTicks[tick] = shotTick;
    reloadTicks[tick] = reloadTick;
    equipTicks[tick] = equipTick;
    inspectTicks[tick] = inspectTick;
    if (frame.health === 0) {
      if (deathTick < 0) deathTick = tick;
    } else deathTick = -1;
    deathTicks[tick] = deathTick;
    if (frame.teleport) { impactTick = -1; cutTick = tick; }
    cutTicks[tick] = cutTick;
    if (frame.tracer?.impacts?.length) impactTick = tick;
    impactTicks[tick] = impactTick;
    drawCuts[tick] = Number(Boolean(drawCut));
  }

  const timing = { shotTicks, reloadTicks, equipTicks, inspectTicks, deathTicks, impactTicks, cutTicks, drawCuts };
  weaponTimings.set(replay, timing);
  return timing;
}

function viewmodelTrackFor(replay) {
  const cached = viewmodelTracks.get(replay);
  if (cached) return cached;
  const csSpeed = new Float32Array(replay.frames.length);
  const csTime = new Float64Array(replay.frames.length);
  const bob = new Float32Array(replay.frames.length);
  const lower = new Float32Array(replay.frames.length);
  const air = new Float32Array(replay.frames.length);
  const state = createViewmodelState();
  const steps = Math.ceil(TICK_RATE / replay.tickRate);
  const dt = 1 / (replay.tickRate * steps);
  for (let i = 0; i < replay.frames.length; i++) {
    const frame = replay.frames[i];
    if (i === 0 || frame.teleport) {
      resetViewmodelState(state, frame.grounded);
    } else {
      // Live viewmodel motion samples the player before each movement tick.
      for (let step = 0; step < steps; step++) stepViewmodelTravel(state, replay.frames[i - 1], dt);
    }
    csSpeed[i] = state.csBobSpeed;
    csTime[i] = state.csBobTime;
    bob[i] = state.bobBlend;
    lower[i] = state.lowerBlend;
    air[i] = state.airY;
  }
  const track = { bob, lower, air, csSpeed, csTime };
  viewmodelTracks.set(replay, track);
  return track;
}

/**
 * Direction facing INTO the ladder for every climbing frame (NaN elsewhere): the recorded `ladderYaw`, or for takes
 * that predate it an estimate from the climb itself. The estimate assumes the climber faces the ladder (circular mean
 * of the view yaw over the whole climb) and, when the climber slid sideways along the rungs, snaps to the direction
 * perpendicular to that slide that is closest to the mean.
 */
function ladderYawsFor(frames) {
  const yaws = new Float32Array(frames.length).fill(NaN);
  for (let start = 0; start < frames.length;) {
    if (!frames[start].ladder) { start++; continue; }
    let end = start + 1;
    while (end < frames.length && frames[end].ladder && !frames[end].teleport) end++;
    let missing = false, sin = 0, cos = 0;
    for (let i = start; i < end; i++) {
      if (frames[i].ladderYaw === undefined) missing = true;
      sin += Math.sin(frames[i].yaw);
      cos += Math.cos(frames[i].yaw);
    }
    let estimate = Math.atan2(sin, cos);
    if (missing) {
      let slideSin = 0, slideCos = 0, slides = 0;
      for (let i = start; i < end; i++) {
        const { vx, vz } = frames[i];
        const speed = Math.hypot(vx, vz);
        if (speed < 0.5) continue;
        // Into the ladder is either perpendicular to the slide; yaw of a direction (dx, dz) is atan2(-dx, -dz).
        const first = Math.atan2(vz / speed, -vx / speed), second = first + Math.PI;
        const pick = Math.abs(normalizeYaw(first - estimate)) <= Math.abs(normalizeYaw(second - estimate)) ? first : second;
        slideSin += Math.sin(pick) * speed;
        slideCos += Math.cos(pick) * speed;
        slides++;
      }
      if (slides >= 8) estimate = Math.atan2(slideSin, slideCos);
    }
    for (let i = start; i < end; i++) yaws[i] = frames[i].ladderYaw ?? estimate;
    start = end;
  }
  return yaws;
}

/**
 * Per-frame gait of the runner, precomputed once per replay (like viewmodelTrackFor) so any scrub, seek or export
 * sub-frame reads the same values. One causal gait tracker runs over every frame (the same maths the live path steps
 * per tick); the height above the ground then looks ahead to where each airborne stretch lands, which a recorded
 * replay allows. Heights: while a jump rises the ground below blends from the takeoff level to the landing level
 * (so hopping onto a ledge does not start in the landing pose); while falling it is simply the height above the
 * landing; riding (surf / ramp slide) is 0.
 */
function animTrackFor(replay) {
  const cached = animTracks.get(replay);
  if (cached) return cached;
  const { frames, tickRate } = replay;
  const count = frames.length;
  const dt = 1 / tickRate;
  const jumpAt = new Uint8Array(count);
  for (const event of replay.events ?? []) if (JUMP_EVENTS.has(event.type) && event.tick < count) jumpAt[event.tick] = 1;
  const ladderYaw = ladderYawsFor(frames);
  const track = {
    fwd: new Float32Array(count), left: new Float32Array(count), phase: new Float64Array(count),
    air: new Uint8Array(count), jumped: new Uint8Array(count), airTime: new Float32Array(count),
    height: new Float32Array(count), landAge: new Float32Array(count), riding: new Uint8Array(count),
    ladderBack: new Uint8Array(count), ladderYaw: new Float32Array(count), yawRate: new Float32Array(count),
    // `ladderFrom` is the last tick before the grab whose fade-in this tick is part of (-1: none): the pose under it.
    ladderWeight: new Float32Array(count), ladderTurn: new Float32Array(count), ladderPhase: new Float32Array(count),
    ladderExit: new Uint8Array(count), ladderFrom: new Int32Array(count).fill(-1), ladderHeld: new Float32Array(count), ladderSide: new Int8Array(count),
  };
  const tracker = createGaitTracker();
  const out = {};
  for (let i = 0; i < count; i++) {
    const frame = frames[i];
    tracker.step({
      vx: frame.vx, vy: frame.vy, vz: frame.vz, yaw: frame.yaw, y: frame.y, grounded: frame.grounded,
      crouch: frame.stanceBlend ?? Number(frame.crouched), keys: frame.keys ?? 0, jump: jumpAt[i] === 1,
      ladder: Boolean(frame.ladder), ladderYaw: ladderYaw[i], teleport: i === 0 || Boolean(frame.teleport),
    }, dt, out);
    track.fwd[i] = out.fwd;
    track.left[i] = out.left;
    track.phase[i] = out.phase;
    track.air[i] = Number(out.air);
    track.jumped[i] = Number(out.jumped);
    track.airTime[i] = out.airTime;
    track.height[i] = out.height;
    track.landAge[i] = out.landAge;
    track.riding[i] = Number(out.riding);
    track.ladderBack[i] = Number(out.ladderBack);
    track.ladderYaw[i] = out.ladderYaw;
    track.ladderWeight[i] = out.ladderWeight;
    track.ladderTurn[i] = out.ladderTurn;
    track.ladderPhase[i] = out.ladderPhase;
    track.ladderExit[i] = Number(out.ladderExit);
    track.ladderHeld[i] = out.ladderHeld;
    track.ladderSide[i] = out.ladderSide;
    if (out.ladderUnder) track.ladderFrom[i] = frame.ladder && !frames[i - 1].ladder ? i - 1 : track.ladderFrom[i - 1];
    track.yawRate[i] = out.yawRate;
  }
  const { air, airTime, riding, height } = track;
  for (let start = 0; start < count;) {
    if (!air[start]) { start++; continue; }
    // A run ends at touchdown, a ladder grab, a teleport, or a fresh takeoff (a bunny hop lands and jumps on one tick).
    let end = start + 1;
    while (end < count && air[end] && airTime[end] > 0 && !frames[end].teleport) end++;
    const landed = end < count && !frames[end].teleport;
    let apexY = -Infinity, lowY = Infinity;
    for (let i = start; i < end; i++) {
      apexY = Math.max(apexY, frames[i].y);
      lowY = Math.min(lowY, frames[i].y);
    }
    const takeoffY = frames[start].y;
    const landY = landed ? frames[end].y : lowY;
    const lift = Math.min(takeoffY, landY);
    for (let i = start; i < end; i++) {
      const { y, vy } = frames[i];
      let ground = landY;
      if (vy > 0 && apexY > takeoffY) ground = lift + (landY - lift) * Math.min(1, Math.max(0, (y - takeoffY) / (apexY - takeoffY)));
      height[i] = riding[i] ? 0 : Math.max(0, y - ground);
    }
    start = end;
  }
  // The held pose under a grab, one object per grab (there are only a few in a take).
  const held = new Map();
  track.under = tick => {
    let under = held.get(tick);
    if (!under) {
      const frame = frames[tick];
      under = { crouch: frame.stanceBlend ?? Number(frame.crouched), walk: ((frame.keys ?? 0) & KEY_WALK) !== 0 };
      for (const field of UNDER_FIELDS) if (!(field in under)) under[field] = track[field] instanceof Uint8Array ? track[field][tick] === 1 : track[field][tick];
      held.set(tick, under);
    }
    return under;
  };
  animTracks.set(replay, track);
  return track;
}

/**
 * Gait and death bookkeeping for every bot row, precomputed once per replay. Velocity is the position change over a
 * +-0.05 s window clipped to one uninterrupted life, so the last living pose retains its momentum.
 * `deathStart` is the (possibly fractional or negative) tick a bot's current death began; takes that open on a dead
 * bot start from its recorded capped age, or from a long time ago when that age is saturated. Null without bots.
 */
function botTrackFor(replay) {
  if (botTracks.has(replay)) return botTracks.get(replay);
  const { frames, tickRate } = replay;
  const count = frames.length;
  let bots = 0;
  for (const frame of frames) bots = Math.max(bots, frame.bots?.length ?? 0);
  if (!bots) {
    botTracks.set(replay, null);
    return null;
  }
  const dt = 1 / tickRate;
  const radius = Math.max(1, Math.round(tickRate * 0.05));
  const tracker = createGaitTracker();
  const out = {};
  const rows = Array.from({ length: bots }, (_, bot) => {
    const row = {
      fwd: new Float32Array(count), left: new Float32Array(count), crouch: new Float32Array(count),
      phase: new Float32Array(count), yawRate: new Float32Array(count),
      deathStart: new Float32Array(count).fill(NaN), deathCrouched: new Uint8Array(count),
      // The gait data of the last living tick of every death that started inside the take (death start tick -> anim).
      deathAnims: new Map(),
    };
    tracker.reset();
    let alive = false, deathStart = NaN, deathCrouched = 0;
    let segmentStart = 0, segmentEnd = -1;
    for (let i = 0; i < count; i++) {
      const frame = frames[i];
      const bits = frame.botCrouch ?? 0;
      const crouched = (bits >> bot) & 1;
      const state = frame.bots?.[bot];
      if (state && state[5] === 0) {
        if (Number.isNaN(deathStart)) {
          let start = i;
          if (i === 0) {
            const age = frame.botDeathAges?.[bot] ?? BOT_FALL_SECONDS;
            start = -(frame.botDeathElapsed?.[bot] ?? (age >= BOT_FALL_SECONDS - 1e-6 ? LONG_DEAD_SECONDS : age)) * tickRate;
          }
          deathStart = start;
          deathCrouched = crouched;
          if (alive && !frame.teleport) row.deathAnims.set(start, botGaitAt(row, i - 1));
        }
        row.deathStart[i] = deathStart;
        row.deathCrouched[i] = deathCrouched;
      } else deathStart = NaN;
      if (!(state?.[5] > 0)) {
        alive = false;
        continue;
      }
      if (i > segmentEnd) {
        segmentStart = segmentEnd = i;
        while (segmentEnd + 1 < count) {
          const next = frames[segmentEnd + 1], to = next.bots?.[bot], from = frames[segmentEnd].bots[bot];
          if (next.teleport || !(to?.[5] > 0) || Math.hypot(to[0] - from[0], to[2] - from[2]) > BOT_MOVE_LIMIT) break;
          segmentEnd++;
        }
      }
      const first = Math.max(segmentStart, i - radius), last = Math.min(segmentEnd, i + radius);
      const from = frames[first].bots?.[bot], to = frames[last].bots?.[bot];
      let vx = 0, vz = 0;
      if (last > first) {
        const span = (last - first) * dt;
        vx = (to[0] - from[0]) / span;
        vz = (to[2] - from[2]) / span;
        if (Math.hypot(vx, vz) > BOT_SPEED_LIMIT) vx = vz = 0;
      }
      tracker.step({ vx, vz, yaw: state[3], y: state[1], crouched: Boolean(crouched), teleport: i === segmentStart }, dt, out);
      alive = true;
      row.fwd[i] = out.fwd;
      row.left[i] = out.left;
      row.crouch[i] = out.crouch;
      row.phase[i] = out.phase;
      row.yawRate[i] = out.yawRate;
    }
    return row;
  });
  const result = { rows };
  botTracks.set(replay, result);
  return result;
}

/**
 * The bots' shots and what they hit, from the take's event channel, or null for a take without them. Older takes only say
 * that a bot fired, so they show its muzzle flash and no bullet, as they always did.
 */
function worldShotsFor(replay) {
  if (worldShots.has(replay)) return worldShots.get(replay);
  const shots = [], impacts = [];
  for (const { tick, type, pos, data } of replay.takeEvents?.rows ?? []) {
    if (type === 'shot' && data?.to) {
      shots.push({ tick, tracer: { start: pos, end: data.to, impact: data.impact, ...(data.actor !== undefined && { shooter: data.actor }),
        ...(data.weapon !== undefined && { weapon: data.weapon }) } });
    } else if (type === 'impact') {
      const { actor, ...hit } = data;
      // Blood is drawn from its atlas tile: without one there is nothing to draw.
      if ((hit.kind === 'blood' || hit.kind === 'bloodfloor') && (hit.tile === undefined || !(hit.size > 0) || hit.spin === undefined || !hit.normal)) continue;
      if (hit.kind === 'bloodfloor' && (hit.delay === undefined || !(hit.life > 0))) continue;
      impacts.push({ tick, impact: { pos, ...hit } });
    } else if (type === 'break') {
      for (const impact of breakImpacts({ pos, data })) impacts.push({ tick, impact });
    }
  }
  const result = shots.length || impacts.length ? { shots, impacts } : null;
  worldShots.set(replay, result);
  return result;
}

/** The first row of a tick-sorted list after `tick`. */
function rowAfter(rows, tick) {
  let low = 0, high = rows.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (rows[mid].tick <= tick) low = mid + 1;
    else high = mid;
  }
  return low;
}

function runnerAnimAt(replay, tick, index, blend, next, a, sample) {
  const track = animTrackFor(replay);
  const mix = array => array[index] + (array[next] - array[index]) * blend;
  const since = blend / replay.tickRate;
  const ladder = Boolean(a.ladder), onNext = Boolean(replay.frames[next].ladder);
  // Between the last tick before a grab and the first on the ladder the body already holds the pose of the former; between the last
  // tick on a ladder and the first off it, what comes under the fading ladder is the pose of the latter.
  const grab = onNext && !ladder && next !== index, off = ladder && !onNext;
  const at = off ? next : index;
  const air = track.air[at] === 1;
  const ladderWeight = mix(track.ladderWeight);
  // Off the ladder at one end of the step only: the climb's own values are the ones at the other end.
  const climb = array => (track.ladderWeight[index] > 0 ? track.ladderWeight[next] > 0 ? mix(array) : array[index] : array[next]);
  const ladderYaw = track.ladderYaw[track.ladderWeight[index] > 0 ? index : next];
  const from = grab ? index : track.ladderFrom[index];
  const side = track.ladderWeight[next] > 0 ? next : index;
  const fwd = mix(track.fwd), left = mix(track.left);
  return {
    fwd, left, speed: Math.hypot(fwd, left),
    walk: ((a.keys ?? 0) & KEY_WALK) !== 0,
    crouch: sample.stanceBlend ?? Number(a.crouched),
    phase: mix(track.phase),
    air,
    jumped: track.jumped[at] === 1,
    airTime: air ? track.airTime[at] + (off ? 0 : since) : 0,
    height: air ? (off ? track.height[next] : mix(track.height)) : 0,
    landAge: Math.min(MAX_ANIM_AGE, track.landAge[index] + since),
    riding: air && track.riding[at] === 1,
    ladder,
    ladderWeight,
    ladderPhase: ladderWeight > 0 ? climb(track.ladderPhase) : 0,
    ladderAngle: ladderWeight > 0 ? wrapDegrees((sample.yaw - ladderYaw) * 180 / Math.PI) : 0,
    ladderBack: ladderWeight > 0 && track.ladderBack[side] === 1,
    ladderTurn: ladderWeight > 0 ? climb(track.ladderTurn) : 0,
    ladderSide: track.ladderSide[side],
    ladderHeld: grab ? 1 - ladderWeight : mix(track.ladderHeld),
    ladderUnder: from >= 0 ? track.under(from) : null,
    ladderExit: air && track.ladderExit[at] === 1,
    yawRate: mix(track.yawRate),
  };
}

/** The stored gait data of a bot row at tick `index` as an anim object (no interpolation). */
function botGaitAt(row, index) {
  const fwd = row.fwd[index], left = row.left[index];
  return {
    fwd, left, speed: Math.hypot(fwd, left), walk: false, crouch: row.crouch[index], phase: row.phase[index],
    air: false, jumped: false, airTime: 0, height: 0, landAge: MAX_ANIM_AGE, riding: false, yawRate: row.yawRate[index],
  };
}

function botAnimAt(row, state, b, bot, index, blend) {
  if (!(state[5] > 0)) return null;
  const to = b.bots?.[bot];
  const t = blend > 0 && to?.[5] > 0 && !b.teleport && Math.hypot(to[0] - state[0], to[2] - state[2]) <= BOT_MOVE_LIMIT ? blend : 0;
  const mix = array => (t > 0 ? array[index] + (array[index + 1] - array[index]) * t : array[index]);
  const fwd = mix(row.fwd), left = mix(row.left);
  return {
    fwd, left, speed: Math.hypot(fwd, left), walk: false, crouch: mix(row.crouch), phase: mix(row.phase),
    air: false, jumped: false, airTime: 0, height: 0, landAge: MAX_ANIM_AGE, riding: false, yawRate: mix(row.yawRate),
  };
}

const MOVING = ['x', 'y', 'z', 'vx', 'vy', 'vz', 'pitch'];
const NO_NEIGHBOURS = Object.freeze([]);
/**
 * The take's moment at `seconds`. `smooth` puts what moves on one curve through the ticks (smooth-sample.mjs) instead of straight
 * lines between them: the replay editor, its stills and its exports all ask for that, so slow motion is even everywhere.
 */
export function sampleReplay(replay, seconds, { smooth = false } = {}) {
  const lastTick = replay.frames.length - 1;
  const approximateTick = Math.min(lastTick, Math.max(0, seconds * replay.tickRate || 0));
  const nearestTick = Math.round(approximateTick);
  const tick = Math.abs(approximateTick - nearestTick) < 1e-9 ? nearestTick : approximateTick;
  const index = Math.floor(tick);
  const blend = tick - index;
  const a = replay.frames[index];
  const b = replay.frames[index + 1] ?? a;
  const lerp = (start, end) => start + (end - start) * blend;
  const lerpYaw = (start, end) => normalizeYaw(start + normalizeYaw(end - start) * blend);
  const curved = smooth && blend > 0 && !b.teleport;
  const [before, after] = curved ? neighbours(replay.frames, index) : NO_NEIGHBOURS;
  // `read` takes the value out of a frame.
  const along = read => curved ? smoothBetween(before && read(before), read(a), read(b), after && read(after), blend) : lerp(read(a), read(b));
  const turning = read => curved ? normalizeYaw(smoothTurn(before && read(before), read(a), read(b), after && read(after), blend)) : lerpYaw(read(a), read(b));

  const sample = { ...a, ...(replay.agentCode && { agentCode: replay.agentCode }), ...(replay.team && { team: replay.team }) };
  const { bob, lower, air, csSpeed, csTime } = viewmodelTrackFor(replay);
  const next = b.teleport ? index : Math.min(index + 1, lastTick);
  if (a.csTurn || b.csTurn) {
    sample.csBobSpeed = lerp(csSpeed[index], csSpeed[next]);
    sample.csBobTime = lerp(csTime[index], csTime[next]);
  }
  sample.bobBlend = lerp(bob[index], bob[next]);
  sample.lowerBlend = lerp(lower[index], lower[next]);
  sample.airY = replay.steadyAir ? 0 : lerp(air[index], air[next]);
  if (replay.mapProps) sample.mapProps = sampledMapProps(replay.mapProps, tick);
  if (blend > 0 && a.thrownGrenades && b.thrownGrenades) {
    sample.thrownGrenades = a.thrownGrenades.map(grenade => {
      const nextGrenade = b.thrownGrenades.find(other => other.id === grenade.id && other.slot === grenade.slot);
      if (!nextGrenade) return grenade;
      return { ...grenade, x: lerp(grenade.x, nextGrenade.x), y: lerp(grenade.y, nextGrenade.y),
        z: lerp(grenade.z, nextGrenade.z), age: lerp(grenade.age, nextGrenade.age) };
    });
  }
  if (sample.skin === undefined && replay.weaponSkins?.[a.weapon] !== undefined) sample.skin = replay.weaponSkins[a.weapon];
  if (blend > 0 && a.boostTeammate && b.boostTeammate) {
    const from = a.boostTeammate;
    const to = b.boostTeammate;
    sample.boostTeammate = {
      x: lerp(from.x, to.x), y: lerp(from.y, to.y), z: lerp(from.z, to.z),
      yaw: lerpYaw(from.yaw, to.yaw), speed: lerp(from.speed, to.speed),
      crouched: from.crouched, stanceBlend: lerp(Number(from.crouched), Number(to.crouched)),
    };
  }
  if (blend > 0 && !b.teleport) {
    for (const name of MOVING) sample[name] = along(frame => frame[name]);
    sample.yaw = turning(frame => frame.yaw);
    if (a.eyeY !== undefined || b.eyeY !== undefined) {
      sample.eyeY = along(frame => frame.eyeY ?? defaultEyeY(frame));
    }
    if (a.stanceBlend !== undefined || b.stanceBlend !== undefined) {
      sample.stanceBlend = along(frame => frame.stanceBlend ?? Number(frame.crouched));
    }
    if (a.csTurn || b.csTurn) {
      sample.csTurn = [turning(frame => frame.csTurn?.[0] ?? 0), along(frame => frame.csTurn?.[1] ?? 0)];
    }
    if (a.sway || b.sway) sample.sway = [0, 1].map(axis => along(frame => frame.sway?.[axis] ?? 0));
    for (const axis of ['recoilPitch', 'recoilYaw']) {
      if (a[axis] !== undefined || b[axis] !== undefined) sample[axis] = along(frame => frame[axis] ?? 0);
    }
  }

  const { shotTicks, reloadTicks, equipTicks, inspectTicks, deathTicks, impactTicks, cutTicks, drawCuts } = weaponTimingFor(replay);
  if (deathTicks[index] >= 0) {
    sample.deathAge = (tick - deathTicks[index]) / replay.tickRate;
    // How the runner died: the stance from the death tick, the zone and bullet yaw only when the take recorded them.
    const dead = replay.frames[deathTicks[index]];
    sample.deathCrouched = Boolean(dead.crouched);
    sample.deathZone = dead.deathZone ?? null;
    sample.deathYaw = dead.deathYaw ?? null;
    sample.deathPitch = dead.deathPitch ?? null;
    sample.deathPoint = dead.deathPoint ?? null;
    // The gait data of the last living tick: the pose the runner's ragdoll starts from.
    const before = Math.max(0, deathTicks[index] - 1);
    sample.deathAnim = runnerAnimAt(replay, before, before, 0, before, replay.frames[before], replay.frames[before]);
    sample.deathAnim.vy = replay.frames[before].vy ?? 0;
  }
  sample.anim = runnerAnimAt(replay, tick, index, blend, next, a, sample);
  const lastShotTick = shotTicks[index];
  const reloadStart = reloadTicks[index];
  const inspectStart = inspectTicks[index];
  const fireAge = lastShotTick < 0 ? Infinity : (tick - lastShotTick) / replay.tickRate;
  const weapon = WEAPONS[a.weapon];
  const longAttack = weapon?.melee || (weapon?.category === 'Sniper' && weapon.zoom);
  const maxActionAge = longAttack ? 2.5 : 1;
  sample.fireAge = fireAge <= maxActionAge ? fireAge : Infinity;
  sample.reloadAge = reloadStart < 0 ? Infinity : (tick - reloadStart) / replay.tickRate;
  sample.equipAge = (tick - equipTicks[index]) / replay.tickRate;
  if (drawCuts[index]) sample.equipInterrupted = true;
  if (replay.quickEquip) sample.quickEquip = true;
  sample.inspectAge = inspectStart < 0 ? Infinity : (tick - inspectStart) / replay.tickRate;
  if (a.shot !== undefined) sample.shot = fireAge <= SHOT_FLASH_SECONDS;
  if (sample.fireAge !== Infinity && replay.frames[lastShotTick]?.secondaryShot) sample.secondaryShot = true;
  else if (sample.secondaryShot !== undefined) delete sample.secondaryShot;

  // A tracer belongs to the world, so weapon animation resets on equip do not affect it.
  if (sample.tracer) delete sample.tracer;
  const firstTracerTick = Math.max(0, Math.floor(tick - TRACER_SECONDS * replay.tickRate) + 1);
  for (let shotTick = index; shotTick >= firstTracerTick; shotTick -= 1) {
    const { tracer, weapon, unsilenced } = replay.frames[shotTick];
    if (tracer) (sample.tracers ??= []).push({ ...tracer, own: true, weapon, ...(unsilenced && { unsilenced }), age: (tick - shotTick) / replay.tickRate });
  }
  // Collect persistent surface impacts within the current round (stopping at any round-restart teleport cut).
  const firstImpactTick = Math.max(0, Math.floor(tick - IMPACT_SECONDS * replay.tickRate));
  for (let shotTick = impactTicks[index]; shotTick >= firstImpactTick; shotTick = impactTicks[shotTick - 1]) {
    const frame = replay.frames[shotTick];
    if (frame.tracer?.impacts?.length) {
      const age = (tick - shotTick) / replay.tickRate;
      const list = (sample.impacts ??= []);
      for (const ev of frame.tracer.impacts) {
        if (list.length >= MAX_IMPACTS) break;
        list.push({ ...ev, age });
      }
    }
    if (shotTick === 0 || frame.teleport || sample.impacts?.length >= MAX_IMPACTS) break;
  }
  const world = worldShotsFor(replay);
  // What the shots of the last seconds left: casings, trails and barrel smoke (shot-log.mjs).
  let shots = shotLogs.get(replay);
  if (!shots) shotLogs.set(replay, shots = takeShots(replay, world?.shots));
  if (shots.length) sample.shots = { rows: shots, until: shotsUntil(shots, tick / replay.tickRate), at: tick / replay.tickRate, since: cutTicks[index] / replay.tickRate };
  if (world) {
    for (let i = rowAfter(world.shots, tick) - 1; i >= 0 && world.shots[i].tick >= firstTracerTick; i--) {
      (sample.tracers ??= []).push({ ...world.shots[i].tracer, age: (tick - world.shots[i].tick) / replay.tickRate });
    }
    // A cut clears the marks of the bots' bullets as it does the player's.
    const oldest = Math.max(firstImpactTick, cutTicks[index]);
    const own = sample.impacts?.length ?? 0;
    for (let i = rowAfter(world.impacts, tick) - 1; i >= 0 && world.impacts[i].tick >= oldest; i--) {
      const list = (sample.impacts ??= []);
      if (list.length - own >= MAX_IMPACTS) break;
      list.push({ ...world.impacts[i].impact, age: (tick - world.impacts[i].tick) / replay.tickRate });
    }
    // Live play keeps the newest of all of them, whoever fired.
    if (sample.impacts?.length > MAX_IMPACTS) sample.impacts = sample.impacts.sort((one, two) => one.age - two.age).slice(0, MAX_IMPACTS);
  }

  if (a.bots) {
    const botTrack = botTrackFor(replay);
    if (a.bots.some(row => row[5] === 0)) {
      if (a.botDeathZones) sample.botDeathZones = a.botDeathZones;
      if (a.botDeathWall) sample.botDeathWall = a.botDeathWall;
      // Uncapped seconds since death, the stance at death and the killing bullet's yaw (null when unknown).
      sample.botDeathElapsed = a.bots.map((row, i) => row[5] === 0 ? (tick - botTrack.rows[i].deathStart[index]) / replay.tickRate : null);
      sample.botDeathAges = sample.botDeathElapsed.map((age, i) => {
        if (age === null) return null;
        const start = botTrack.rows[i].deathStart[index];
        // The initial capped age is optional in legacy takes (including takes edited in place).
        if (start <= 0) return Math.min(BOT_FALL_SECONDS, (replay.frames[0].botDeathAges?.[i] ?? BOT_FALL_SECONDS) + tick / replay.tickRate);
        return Math.min(BOT_FALL_SECONDS, age);
      });
      sample.botDeathCrouched = a.bots.map((row, i) => row[5] === 0 ? botTrack.rows[i].deathCrouched[index] === 1 : null);
      const impactFrame = i => replay.frames[Math.max(0, botTrack.rows[i].deathStart[index])];
      sample.botDeathYaws = a.bots.map((row, i) => row[5] === 0 ? impactFrame(i).botDeathYaws?.[i] ?? a.botDeathYaws?.[i] ?? null : null);
      sample.botDeathPitches = a.bots.map((row, i) => row[5] === 0 ? impactFrame(i).botDeathPitches?.[i] ?? null : null);
      sample.botDeathPoints = a.bots.map((row, i) => {
        if (row[5] !== 0) return null;
        const frame = impactFrame(i);
        if (frame.botDeathPoints?.[i]) return frame.botDeathPoints[i];
        // Older takes carry the player's impacts. Only associate an unambiguous
        // contact near this victim on the death tick, never a wall or a later shot.
        const hits = frame.tracer?.impacts?.filter(({ kind, pos }) =>
          (kind === 'flesh' || kind === 'headshot') && Math.hypot(pos[0] - row[0], pos[2] - row[2]) < 0.45 &&
          pos[1] >= row[1] && pos[1] <= row[1] + 2);
        return hits?.length === 1 ? hits[0].pos : null;
      });
      // The gait data of the last living tick of each corpse (the pose its ragdoll starts from), null when the take opens on a corpse.
      sample.botDeathAnim = a.bots.map((row, i) => row[5] === 0 ? botTrack.rows[i].deathAnims.get(botTrack.rows[i].deathStart[index]) ?? null : null);
    }
    // The project keeps raw one-tick pulses. Rendering needs a short flash window.
    const start = Math.max(0, Math.ceil(tick - SHOT_FLASH_SECONDS * replay.tickRate));
    const recent = replay.frames.slice(start, index + 1);
    // Evaluate gait from the take so a seek or shutter subsample has the same pose as continuous playback.
    sample.bots = a.bots.map((row, botIndex) => {
      const next = b.bots?.[botIndex];
      const jumped = !next || b.teleport || Math.hypot(next[0] - row[0], next[2] - row[2]) > 3.5;
      const target = row[5] > 0 && next?.[5] > 0 && !jumped ? next : row;
      if (curved && target === next) {
        // The rows around count only while the bot lived and walked there.
        const near = (frame, from) => {
          const other = frame?.bots?.[botIndex];
          return other?.[5] > 0 && Math.hypot(other[0] - from[0], other[2] - from[2]) <= 3.5 ? other : undefined;
        };
        const from = near(before, row), to = near(after, next);
        const at = n => smoothBetween(from?.[n], row[n], next[n], to?.[n], blend);
        return [at(0), at(1), at(2), normalizeYaw(smoothTurn(from?.[3], row[3], next[3], to?.[3], blend)), at(4), row[5],
          recent.some(frame => frame.bots?.[botIndex]?.[6])];
      }
      return [
        lerp(row[0], target[0]), lerp(row[1], target[1]), lerp(row[2], target[2]),
        lerpYaw(row[3], target[3]), lerp(row[4], target[4]), row[5],
        recent.some(frame => frame.bots?.[botIndex]?.[6]),
      ];
    });
    sample.botAnim = a.bots.map((row, i) => botAnimAt(botTrack.rows[i], row, b, i, index, blend));
    sample.botSpeeds = sample.botAnim.map(anim => Math.min(6, anim?.speed ?? 0));
  }
  return sample;
}
