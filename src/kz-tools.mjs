import { SOURCE_UNITS_PER_METER, STAND_HEIGHT, standingPosition } from './movement.mjs';
import { tracePracticeShot } from './match.mjs';
import { replayDuration, sampleReplay } from './replay.mjs';

export const MAX_CHECKPOINTS = 32;

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

function copyPose(player, keepVelocity = false) {
  return {
    x: player.x,
    y: player.y,
    z: player.z,
    yaw: player.yaw,
    pitch: player.pitch,
    crouched: Boolean(player.crouched),
    vx: keepVelocity ? (player.vx ?? 0) : 0,
    vy: keepVelocity ? (player.vy ?? 0) : 0,
    vz: keepVelocity ? (player.vz ?? 0) : 0,
    keepVelocity: Boolean(keepVelocity),
    savedAt: Date.now(),
  };
}

export function createCheckpointStack(initial = []) {
  const entries = Array.isArray(initial)
    ? initial.filter(item => item && [item.x, item.y, item.z, item.yaw, item.pitch].every(Number.isFinite)).slice(0, MAX_CHECKPOINTS)
    : [];
  return {
    entries,
    index: entries.length - 1,
    undo: null,
  };
}

export function saveCheckpoint(stack, player, { label, keepVelocity = false } = {}) {
  const pose = copyPose(player, keepVelocity);
  const name = typeof label === 'string' && label.trim()
    ? label.trim().slice(0, 48)
    : `CP #${stack.entries.length + 1}`;
  const entry = { ...pose, name };
  if (stack.entries.length >= MAX_CHECKPOINTS) stack.entries.shift();
  stack.entries.push(entry);
  stack.index = stack.entries.length - 1;
  return entry;
}

export function currentCheckpoint(stack) {
  return stack.index >= 0 ? stack.entries[stack.index] ?? null : null;
}

export function teleportToCheckpoint(stack, player, targetIndex = stack.index, { restoreVelocity } = {}) {
  const index = clamp(targetIndex, 0, stack.entries.length - 1);
  const target = stack.entries[index];
  if (!target) return null;
  stack.undo = copyPose(player, true);
  stack.index = index;
  const keepVel = restoreVelocity ?? Boolean(target.keepVelocity);
  return {
    x: target.x,
    y: target.y,
    z: target.z,
    yaw: target.yaw,
    pitch: target.pitch,
    crouched: Boolean(target.crouched),
    vx: keepVel ? (target.vx ?? 0) : 0,
    vy: keepVel ? (target.vy ?? 0) : 0,
    vz: keepVel ? (target.vz ?? 0) : 0,
    name: target.name,
    index,
  };
}

export function stepCheckpoint(stack, delta) {
  if (!stack.entries.length) return null;
  stack.index = (stack.index + delta + stack.entries.length) % stack.entries.length;
  return stack.entries[stack.index];
}

export function undoLastTeleport(stack, player) {
  if (!stack.undo) return null;
  const target = stack.undo;
  stack.undo = copyPose(player, true);
  return target;
}

export function removeCheckpoint(stack, index = stack.index) {
  if (index < 0 || index >= stack.entries.length) return false;
  stack.entries.splice(index, 1);
  stack.index = Math.min(stack.index, stack.entries.length - 1);
  return true;
}

export function clearCheckpoints(stack) {
  stack.entries.length = 0;
  stack.index = -1;
  stack.undo = null;
}

export function resolveCrosshairTeleport(map, aimPose, maxDistance = 42) {
  const hit = tracePracticeShot(map, aimPose, maxDistance);
  if (!hit.impact) return null;
  const [hx, hy, hz] = hit.to;
  const [fx, fy, fz] = hit.from;
  const dx = hx - fx;
  const dy = hy - fy;
  const dz = hz - fz;
  const dist = Math.hypot(dx, dy, dz);
  if (dist < 0.6) return null;
  // Probe slightly back from the hit point and at the hit point to land cleanly on walls/ledges/floors.
  const probes = [
    [hx, hy, hz],
    [hx - (dx / dist) * 0.42, hy - (dy / dist) * 0.42, hz - (dz / dist) * 0.42],
    [hx - (dx / dist) * 0.42, hy + 0.35, hz - (dz / dist) * 0.42],
  ];
  for (const [x, y, z] of probes) {
    const solids = map.nearbySolids?.(x, z, 0.9, y - 1.5, y + STAND_HEIGHT + 0.5) ?? map.solids;
    const spot = standingPosition({ x, y, z, yaw: aimPose.yaw, pitch: aimPose.pitch }, solids);
    if (spot) return spot;
  }
  return null;
}

/** Tracks live CS:GO / KZ strafe telemetry: Source units/s, gain/loss, sync %, pre-speed, jump distance. */
export function createStrafeTracker() {
  return {
    unitsSpeed: 0,
    prevSpeed: 0,
    trend: 0, // +1 gaining, -1 losing, 0 steady
    airborne: false,
    airTicks: 0,
    syncTicks: 0,
    strafeCount: 0,
    lastStrafeSign: 0,
    takeoffPos: null,
    preSpeed: 0,
    peakSpeed: 0,
    lastJump: null,
  };
}

export function resetStrafeTracker(tracker) {
  Object.assign(tracker, createStrafeTracker());
}

export function stepStrafeTracker(tracker, player, input, yawDelta, events = []) {
  const speedMs = Math.hypot(player.vx, player.vz);
  const units = speedMs * SOURCE_UNITS_PER_METER;
  const deltaSpeed = units - tracker.prevSpeed;
  tracker.trend = deltaSpeed > 0.35 ? 1 : deltaSpeed < -0.35 ? -1 : 0;
  tracker.unitsSpeed = units;

  const tookOff = !player.grounded && (!tracker.airborne || events.some(e => e === 'jump' || e === 'bhop' || e === 'jumpbug'));
  if (tookOff) {
    tracker.airborne = true;
    tracker.airTicks = 0;
    tracker.syncTicks = 0;
    tracker.strafeCount = 0;
    tracker.lastStrafeSign = 0;
    tracker.takeoffPos = { x: player.x, y: player.y, z: player.z };
    tracker.preSpeed = units;
    tracker.peakSpeed = units;
  } else if (!player.grounded && tracker.airborne) {
    tracker.airTicks += 1;
    tracker.peakSpeed = Math.max(tracker.peakSpeed, units);
    const strafe = input?.strafe ?? 0;
    const strafeSign = strafe > 0 ? 1 : strafe < 0 ? -1 : 0;
    if (strafeSign !== 0 && strafeSign !== tracker.lastStrafeSign) {
      tracker.strafeCount += 1;
      tracker.lastStrafeSign = strafeSign;
    }
    // Positive yawDelta turns left (strafe < 0), negative yawDelta turns right (strafe > 0).
    const synced = (strafe < 0 && yawDelta > 1e-4) || (strafe > 0 && yawDelta < -1e-4) || deltaSpeed > 0.12;
    if (synced) tracker.syncTicks += 1;
  } else if (player.grounded && tracker.airborne) {
    if (tracker.airTicks >= 16 && tracker.takeoffPos) {
      const distanceM = Math.hypot(player.x - tracker.takeoffPos.x, player.z - tracker.takeoffPos.z);
      const distanceUnits = distanceM * SOURCE_UNITS_PER_METER;
      const syncPct = Math.round(100 * tracker.syncTicks / Math.max(1, tracker.airTicks));
      tracker.lastJump = {
        distanceUnits: Math.round(distanceUnits),
        preSpeed: Math.round(tracker.preSpeed),
        peakSpeed: Math.round(tracker.peakSpeed),
        syncPct,
        strafes: tracker.strafeCount,
        kind: events.includes('jumpbug') ? 'JB' : events.includes('edgebug') ? 'EB' : tracker.preSpeed >= 255 ? 'BHOP' : 'LJ',
      };
    }
    tracker.airborne = false;
  }
  tracker.prevSpeed = units;
  return tracker;
}

/** Movement ghost playback helper built directly on top of valorant-source replay data. */
export function createGhostState() {
  return {
    replay: null,
    playing: false,
    loop: true,
    showTrail: true,
    ridePov: false,
    time: 0,
    rate: 1,
    trail: [],
  };
}

export function buildGhostTrail(replay, maxPoints = 320) {
  if (!replay?.frames?.length) return [];
  const frames = replay.frames;
  const step = Math.max(1, Math.floor(frames.length / maxPoints));
  const points = [];
  for (let i = 0; i < frames.length; i += step) {
    const f = frames[i];
    points.push({ x: f.x, y: f.y + 0.14, z: f.z, speed: Math.hypot(f.vx, f.vz) * SOURCE_UNITS_PER_METER });
  }
  const last = frames.at(-1);
  if (points.at(-1)?.x !== last.x || points.at(-1)?.z !== last.z) {
    points.push({ x: last.x, y: last.y + 0.14, z: last.z, speed: Math.hypot(last.vx, last.vz) * SOURCE_UNITS_PER_METER });
  }
  return points;
}

export function loadGhostReplay(ghost, replay) {
  ghost.replay = replay ?? null;
  ghost.time = 0;
  ghost.playing = Boolean(replay);
  ghost.trail = replay ? buildGhostTrail(replay) : [];
}

export function stepGhost(ghost, elapsedSeconds) {
  if (!ghost.replay || !ghost.playing) return ghost.replay ? sampleReplay(ghost.replay, ghost.time) : null;
  const duration = replayDuration(ghost.replay);
  if (duration <= 0) return sampleReplay(ghost.replay, 0);
  ghost.time += elapsedSeconds * ghost.rate;
  if (ghost.time >= duration) {
    if (ghost.loop) ghost.time = ghost.time % duration;
    else {
      ghost.time = duration;
      ghost.playing = false;
    }
  }
  return sampleReplay(ghost.replay, ghost.time);
}

export const CROSSHAIR_PRESETS = Object.freeze({
  'val-pro': Object.freeze({ name: 'Cyan', color: '#00f5d4', length: 4, thickness: 2, gap: 3, outline: true, dot: false, dynamic: false }),
  'cs-classic': Object.freeze({ name: 'CS:GO Classic Green', color: '#4cff4c', length: 6, thickness: 2, gap: 4, outline: true, dot: false, dynamic: true }),
  'center-dot': Object.freeze({ name: 'Crisp Center Dot', color: '#ffffff', length: 0, thickness: 2, gap: 0, outline: true, dot: true, dynamic: false }),
  'val-white': Object.freeze({ name: 'Tactical White', color: '#ece8e1', length: 5, thickness: 2, gap: 2, outline: true, dot: false, dynamic: false }),
  'cs-yellow': Object.freeze({ name: 'CS Yellow Small', color: '#ffe84d', length: 4, thickness: 1, gap: 2, outline: true, dot: false, dynamic: true }),
  'none': Object.freeze({ name: 'Hidden', color: '#ffffff', length: 0, thickness: 0, gap: 0, outline: false, dot: false, dynamic: false }),
});
