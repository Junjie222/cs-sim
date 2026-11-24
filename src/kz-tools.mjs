import { SOURCE_UNITS_PER_METER, STAND_HEIGHT, standingPosition } from './movement.mjs';
import { tracePracticeShot } from './match.mjs';
import { parseReplay, replayDuration, sampleReplay } from './replay.mjs';

export const MAX_CHECKPOINTS = 32;
export const MAX_SAVED_ROUTES = 24;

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
    trend: 0,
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

/**
 * Movement Route Recorder & Player (route saving + live playback into Replay/Director).
 * Routes store full 128 Hz replay data so any saved route can be replayed live on your player OR sent
 * directly into Replay Studio / 1080p Render / Director.
 */
export function createRouteStore(initial = []) {
  const routes = Array.isArray(initial)
    ? initial.filter(r => r && typeof r.id === 'string' && typeof r.name === 'string' && r.replay?.frames?.length >= 2).slice(0, MAX_SAVED_ROUTES)
    : [];
  return {
    routes,
    selectedId: routes[0]?.id ?? null,
  };
}

export function saveMovementRoute(store, replay, { name, mapName } = {}) {
  if (!replay?.frames?.length || replay.frames.length < 2) return null;
  const duration = replayDuration(replay);
  if (duration <= 0) return null;
  const id = `route-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const sameMapCount = store.routes.filter(r => r.mapId === replay.mapId).length;
  const label = typeof name === 'string' && name.trim()
    ? name.trim().slice(0, 48)
    : `${mapName || replay.mapId} Route ${sameMapCount + 1}`;
  const entry = {
    id,
    name: label,
    mapId: replay.mapId,
    duration,
    savedAt: Date.now(),
    replay,
  };
  if (store.routes.length >= MAX_SAVED_ROUTES) store.routes.pop();
  store.routes.unshift(entry);
  store.selectedId = entry.id;
  return entry;
}

export function routesForMap(store, mapId) {
  return store.routes.filter(r => r.mapId === mapId);
}

export function selectedMovementRoute(store, mapId) {
  const mapRoutes = mapId ? routesForMap(store, mapId) : store.routes;
  return mapRoutes.find(r => r.id === store.selectedId) ?? mapRoutes[0] ?? null;
}

export function renameMovementRoute(store, id, name) {
  const route = store.routes.find(r => r.id === id);
  const trimmed = typeof name === 'string' ? name.trim().slice(0, 48) : '';
  if (!route || !trimmed) return false;
  route.name = trimmed;
  return true;
}

export function deleteMovementRoute(store, id) {
  const idx = store.routes.findIndex(r => r.id === id);
  if (idx < 0) return false;
  store.routes.splice(idx, 1);
  if (store.selectedId === id) store.selectedId = store.routes[0]?.id ?? null;
  return true;
}

export function exportMovementRoute(route) {
  if (!route?.replay) return null;
  return JSON.stringify({
    kind: 'valorant-source-route',
    version: 1,
    name: route.name,
    mapId: route.mapId,
    savedAt: route.savedAt ?? Date.now(),
    replay: route.replay,
  });
}

export function importMovementRoute(text, allowedMapIds) {
  let parsed;
  try { parsed = JSON.parse(text); } catch { throw new Error('Route file is not valid JSON.'); }
  const rawReplay = parsed?.kind === 'valorant-source-route' ? parsed.replay : parsed;
  const replay = parseReplay(JSON.stringify(rawReplay), allowedMapIds);
  const name = typeof parsed?.name === 'string' && parsed.name.trim() ? parsed.name.trim().slice(0, 48) : undefined;
  return { name, replay };
}

/** Live route playback state: drives the local player along a saved route tick-by-tick. */
export function createRoutePlayback() {
  return {
    active: false,
    route: null,
    time: 0,
    recordToTake: false,
  };
}

export function startRoutePlayback(playback, route, { recordToTake = false } = {}) {
  if (!route?.replay?.frames?.length || replayDuration(route.replay) <= 0) return false;
  playback.active = true;
  playback.route = route;
  playback.time = 0;
  playback.recordToTake = Boolean(recordToTake);
  return true;
}

export function stopRoutePlayback(playback) {
  playback.active = false;
  playback.recordToTake = false;
  playback.time = 0;
}

export function stepRoutePlayback(playback, dt) {
  if (!playback.active || !playback.route?.replay) return null;
  const replay = playback.route.replay;
  const duration = replayDuration(replay);
  const pose = sampleReplay(replay, Math.min(playback.time, duration));
  playback.time += dt;
  const finished = playback.time >= duration;
  if (finished) {
    playback.active = false;
  }
  return { pose, finished, progress: duration > 0 ? Math.min(1, playback.time / duration) : 1 };
}

export const CROSSHAIR_PRESETS = Object.freeze({
  'val-pro': Object.freeze({ name: 'Cyan', color: '#00f5d4', length: 4, thickness: 2, gap: 3, outline: true, dot: false, dynamic: false }),
  'cs-classic': Object.freeze({ name: 'CS:GO Classic Green', color: '#4cff4c', length: 6, thickness: 2, gap: 4, outline: true, dot: false, dynamic: true }),
  'center-dot': Object.freeze({ name: 'Crisp Center Dot', color: '#ffffff', length: 0, thickness: 2, gap: 0, outline: true, dot: true, dynamic: false }),
  'val-white': Object.freeze({ name: 'Tactical White', color: '#ece8e1', length: 5, thickness: 2, gap: 2, outline: true, dot: false, dynamic: false }),
  'cs-yellow': Object.freeze({ name: 'CS Yellow Small', color: '#ffe84d', length: 4, thickness: 1, gap: 2, outline: true, dot: false, dynamic: true }),
  'none': Object.freeze({ name: 'Hidden', color: '#ffffff', length: 0, thickness: 0, gap: 0, outline: false, dot: false, dynamic: false }),
});
