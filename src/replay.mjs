import { MAX_KEY_BITS } from './clip-hud.mjs';
import { defaultEyeY } from './crouch-view.mjs';
import { normalizeTakeEdit } from './take-edit.mjs';
import { BOT_FALL_SECONDS, WEAPONS } from './match.mjs';
import { checkedMapProps, createMapPropRecorder, sampledMapProps } from './map-prop-replay.mjs';
import { TICK_RATE } from './movement.mjs';
import { createViewmodelState, resetViewmodelState, stepViewmodelTravel } from './viewmodel-motion.mjs';

const FORMAT = 'valorant-source-replay';
const VERSION = 1;
const MAX_TICK_RATE = 256;
const ANGLE_TURN = 2 * Math.PI;
const IDENTIFIER = /^[a-z0-9][a-z0-9_-]{0,79}$/i;
const EVENT_TYPES = new Set(['jump', 'bhop', 'jumpbug', 'edgebug', 'edgejump']);
const COMBAT_FLAGS = ['shot', 'reloading', 'equip', 'inspect', 'secondaryShot', 'scoped', 'practiceBots'];
const MAX_BOTS = 9;
const MAX_WEAPON_INDEX = WEAPONS.length - 1;
const SHOT_FLASH_SECONDS = 0.065;
const BOT_YAW_LIMIT = Math.floor(Math.PI * 1000) / 1000;
const BOT_PITCH_LIMIT = Math.floor(Math.PI * 500) / 1000;
const weaponTimings = new WeakMap();
const viewmodelTracks = new WeakMap();

export const MAX_REPLAY_SECONDS = 3600;
export const MAX_REPLAY_TEXT_LENGTH = 128 * 1024 * 1024;
export const TRACER_SECONDS = 0.18;
const REPLAY_IMPACT_SECONDS = 25;
const IMPACT_KINDS = new Set(['wall', 'exit', 'flesh', 'headshot']);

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
  if (combat.sway !== undefined) {
    if (!Array.isArray(combat.sway) || combat.sway.length !== 2 ||
        ![combat.sway[0], combat.sway[1]].every(value => bounded(value, 0.18))) throw invalid();
    fields.sway = combat.sway.map(compact);
  }
  if (combat.recoilPitch !== undefined) {
    if (!bounded(combat.recoilPitch, 0.35) || combat.recoilPitch < 0) throw invalid();
    fields.recoilPitch = compact(combat.recoilPitch);
  }
  if (combat.recoilYaw !== undefined) {
    if (!bounded(combat.recoilYaw, 0.15)) throw invalid();
    fields.recoilYaw = compact(combat.recoilYaw);
  }
  if (combat.tracer !== undefined) {
    const { start, end, impact, impacts } = combat.tracer ?? {};
    const checkedPoint = point => {
      if (!Array.isArray(point) || point.length !== 3) throw invalid();
      return Array.from(point, coordinate => {
        if (!bounded(coordinate, 101000)) throw invalid();
        return compact(coordinate);
      });
    };
    if (impact !== undefined && typeof impact !== 'boolean') throw invalid();
    let checkedImpacts;
    if (impacts !== undefined) {
      if (!Array.isArray(impacts) || impacts.length > 18) throw invalid();
      checkedImpacts = impacts.map(ev => {
        if (!ev || typeof ev !== 'object' || !IMPACT_KINDS.has(ev.kind)) throw invalid();
        return {
          pos: checkedPoint(ev.pos),
          ...(ev.normal ? { normal: checkedPoint(ev.normal) } : {}),
          kind: ev.kind,
        };
      });
    }
    fields.tracer = {
      start: checkedPoint(start),
      end: checkedPoint(end),
      ...(impact !== undefined && { impact }),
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
  if (combat.botDeathZones !== undefined) {
    const zones = combat.botDeathZones;
    if (!Array.isArray(zones) || zones.length !== bots?.length) throw invalid();
    fields.botDeathZones = Array.from(zones, zone => {
      if (zone === null || zone === 'head' || zone === 'body' || zone === 'leg') return zone;
      throw invalid();
    });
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
      (eyeY !== undefined && (!Number.isFinite(eyeY) || !bounded(eyeY - y, 2.5))) ||
      (stanceBlend !== undefined && (!Number.isFinite(stanceBlend) || stanceBlend < 0 || stanceBlend > 1))) {
    throw new Error(`Invalid replay frame ${tick}.`);
  }

  return {
    x, y, z, vx, vy, vz, yaw: normalizeYaw(yaw), pitch, grounded, crouched,
    ...(frame.teleport && { teleport: true }),
    ...(frame.ladder && { ladder: true }),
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
 */
function recordedLoadout(agentCode, weaponSkins) {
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
  return loadout;
}

export function createRecorder({ mapId, sceneSha256, checkpointId = null, tickRate, quickEquip = false, agentCode, weaponSkins, readMapProps, team, maxSeconds = MAX_REPLAY_SECONDS }) {
  validateIdentifiers(mapId, checkpointId);
  const loadout = recordedLoadout(agentCode, weaponSkins);
  const baseLimit = frameLimit(tickRate);
  const limit = maxSeconds === Infinity ? Infinity
    : (Number.isFinite(maxSeconds) && maxSeconds > 0 ? Math.min(baseLimit, Math.round(maxSeconds * tickRate) + 1) : baseLimit);
  const frames = [];
  const events = [];
  const propRecorder = createMapPropRecorder(sceneSha256 && readMapProps);
  let finished = false;
  let replay = null;

  return {
    get full() {
      return frames.length >= limit;
    },

    capture(player, markers = [], combat = {}) {
      if (finished || frames.length >= limit) {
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
      frames.push(frame);
      propRecorder?.capture(tick);
      if (markers.length > 0) {
        for (const type of new Set(markers)) {
          events.push({ tick, type });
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
            ...(quickEquip && { quickEquip: true }) };
          const props = propRecorder?.finish();
          if (props?.length) replay.mapProps = props;
        }
      }
      return replay;
    },
  };
}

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
  const edit = normalizeTakeEdit(data.edit);
  if (props?.length && !data.sceneSha256) throw new Error('Recorded map props need their scene digest.');
  return { format: FORMAT, version: VERSION, mapId, checkpointId, tickRate, frames, events, ...recordedLoadout(data.agentCode, data.weaponSkins),
    ...(team && { team }),
    ...(props?.length && { mapProps: props }),
    ...(data.sceneSha256 && { sceneSha256: data.sceneSha256 }),
    ...(quickEquip && { quickEquip: true }),
    ...(edit && { edit }) };
}

export function replayDuration(replay) {
  return (replay.frames.length - 1) / replay.tickRate;
}

function botDeathAgeAt(replay, index, tick, bot) {
  const first = Math.max(0, index - Math.ceil(BOT_FALL_SECONDS * replay.tickRate));
  for (let frame = index; frame > first; frame--) {
    if (replay.frames[frame - 1].bots?.[bot]?.[5] !== 0) {
      return Math.min(BOT_FALL_SECONDS, (tick - frame) / replay.tickRate);
    }
  }
  if (first > 0) return BOT_FALL_SECONDS;
  const initialAge = replay.frames[0].botDeathAges?.[bot] ?? BOT_FALL_SECONDS;
  return Math.min(BOT_FALL_SECONDS, initialAge + tick / replay.tickRate);
}

function weaponTimingFor(replay) {
  const cached = weaponTimings.get(replay);
  if (cached) return cached;

  const shotTicks = new Int32Array(replay.frames.length);
  const reloadTicks = new Int32Array(replay.frames.length);
  const equipTicks = new Int32Array(replay.frames.length);
  const inspectTicks = new Int32Array(replay.frames.length);
  const deathTicks = new Int32Array(replay.frames.length);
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
    drawCuts[tick] = Number(Boolean(drawCut));
  }

  const timing = { shotTicks, reloadTicks, equipTicks, inspectTicks, deathTicks, drawCuts };
  weaponTimings.set(replay, timing);
  return timing;
}

function viewmodelTrackFor(replay) {
  const cached = viewmodelTracks.get(replay);
  if (cached) return cached;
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
    bob[i] = state.bobBlend;
    lower[i] = state.lowerBlend;
    air[i] = state.airY;
  }
  const track = { bob, lower, air };
  viewmodelTracks.set(replay, track);
  return track;
}

export function sampleReplay(replay, seconds) {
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

  const sample = { ...a, ...(replay.agentCode && { agentCode: replay.agentCode }), ...(replay.team && { team: replay.team }) };
  const { bob, lower, air } = viewmodelTrackFor(replay);
  const next = b.teleport ? index : Math.min(index + 1, lastTick);
  sample.bobBlend = lerp(bob[index], bob[next]);
  sample.lowerBlend = lerp(lower[index], lower[next]);
  sample.airY = lerp(air[index], air[next]);
  if (replay.mapProps) sample.mapProps = sampledMapProps(replay.mapProps, tick);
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
    sample.x = lerp(a.x, b.x);
    sample.y = lerp(a.y, b.y);
    sample.z = lerp(a.z, b.z);
    sample.vx = lerp(a.vx, b.vx);
    sample.vy = lerp(a.vy, b.vy);
    sample.vz = lerp(a.vz, b.vz);
    sample.yaw = lerpYaw(a.yaw, b.yaw);
    sample.pitch = lerp(a.pitch, b.pitch);
    if (a.eyeY !== undefined || b.eyeY !== undefined) {
      sample.eyeY = lerp(a.eyeY ?? defaultEyeY(a), b.eyeY ?? defaultEyeY(b));
    }
    if (a.stanceBlend !== undefined || b.stanceBlend !== undefined) {
      sample.stanceBlend = lerp(a.stanceBlend ?? Number(a.crouched), b.stanceBlend ?? Number(b.crouched));
    }
    if (a.sway || b.sway) sample.sway = [0, 1].map(axis => lerp(a.sway?.[axis] ?? 0, b.sway?.[axis] ?? 0));
    for (const axis of ['recoilPitch', 'recoilYaw']) {
      if (a[axis] !== undefined || b[axis] !== undefined) sample[axis] = lerp(a[axis] ?? 0, b[axis] ?? 0);
    }
  }

  const { shotTicks, reloadTicks, equipTicks, inspectTicks, deathTicks, drawCuts } = weaponTimingFor(replay);
  if (deathTicks[index] >= 0) sample.deathAge = (tick - deathTicks[index]) / replay.tickRate;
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
    const tracer = replay.frames[shotTick].tracer;
    if (tracer) (sample.tracers ??= []).push({ ...tracer, age: (tick - shotTick) / replay.tickRate });
  }
  // Collect persistent surface impacts within the current round (stopping at any round-restart teleport cut).
  const firstImpactTick = Math.max(0, Math.floor(tick - REPLAY_IMPACT_SECONDS * replay.tickRate));
  for (let shotTick = index; shotTick >= firstImpactTick; shotTick -= 1) {
    const frame = replay.frames[shotTick];
    if (frame.tracer?.impacts?.length) {
      const age = (tick - shotTick) / replay.tickRate;
      const list = (sample.impacts ??= []);
      for (const ev of frame.tracer.impacts) {
        if (list.length >= 128) break;
        list.push({ ...ev, age });
      }
    }
    if (shotTick > firstImpactTick && frame.teleport) break;
  }

  if (a.bots) {
    if (a.bots.some(row => row[5] === 0)) {
      sample.botDeathAges = a.bots.map((row, i) => row[5] === 0 ? botDeathAgeAt(replay, index, tick, i) : null);
      if (a.botDeathZones) sample.botDeathZones = a.botDeathZones;
    }
    // The project keeps raw one-tick pulses. Rendering needs a short flash window.
    const start = Math.max(0, Math.ceil(tick - SHOT_FLASH_SECONDS * replay.tickRate));
    const recent = replay.frames.slice(start, index + 1);
    // Evaluate gait from the take so a seek or shutter subsample has the same pose as continuous playback.
    const radius = Math.max(1, Math.round(replay.tickRate * 0.05));
    const first = Math.max(0, index - radius);
    const last = Math.min(lastTick, index + radius);
    sample.botSpeeds = a.bots.map((row, i) => {
      const from = replay.frames[first].bots?.[i], to = replay.frames[last].bots?.[i];
      if (!from?.[5] || !to?.[5] || !row[5] || last === first) return 0;
      return Math.min(6, Math.hypot(to[0] - from[0], to[2] - from[2]) * replay.tickRate / (last - first));
    });
    sample.bots = a.bots.map((row, botIndex) => {
      const next = b.bots?.[botIndex];
      const jumped = !next || b.teleport || Math.hypot(next[0] - row[0], next[2] - row[2]) > 3.5;
      const target = row[5] > 0 && next?.[5] > 0 && !jumped ? next : row;
      return [
        lerp(row[0], target[0]), lerp(row[1], target[1]), lerp(row[2], target[2]),
        lerpYaw(row[3], target[3]), lerp(row[4], target[4]), row[5],
        recent.some(frame => frame.bots?.[botIndex]?.[6]),
      ];
    });
  }
  return sample;
}
