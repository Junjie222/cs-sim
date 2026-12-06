import { BOT_FALL_SECONDS, botAgentCodeForSlot, FIREFLY_SLOT, WEAPONS } from './match.mjs';
import { replayDuration, sampleReplay } from './replay.mjs';

const FORMAT = 'mvm-cine-project-1';
const MAX_BYTES = 4 * 1024 * 1024;
const MAX_TIME_MS = 86_400_000;
const MAX_KEYS = 1000;
const MAX_TRACK_SAMPLES = 48_000;
const MAX_ACTIONS = 400;
const MAX_POV_EVENTS = 8000;
const RUNNER_TRACK_STEP_MS = 15; // ~66 Hz + exact event ticks -> butter-smooth interpolation with tiny size
const BOT_TRACK_STEP_MS = 31;    // ~32 Hz for moving bots; stationary bots collapse to 2 samples
const POSITION_LIMIT = 1_000_000;
const DEG = 180 / Math.PI;
const GUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const MOTION_FIELDS = ['x', 'y', 'z', 'yaw', 'actor-pitch', 'actor-crouch'];
const DEFAULT_HIDDEN_PLAYERS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
const DEFAULT_DEATH_CLIP = 'TP_Core_Death_Head_Front_SM';
const AGENT_LABELS = {
  Wushu: 'Jett',
  Vampire: 'Reyna',
  Thorne: 'Sage',
  Smonk: 'Omen',
  Hunter: 'Sova',
  AggroBot: 'Gekko',
  Sequoia: 'Iso',
  Iris: 'Clove',
};
const utf8 = new TextEncoder();

function projectFrom(text) {
  if (typeof text !== 'string' || text.length > MAX_BYTES || utf8.encode(text).length > MAX_BYTES) {
    throw new Error('Choose a Director project file up to 4 MiB.');
  }
  let project;
  try {
    project = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    throw new Error('The Director project file is missing valid JSON.');
  }
  if (project?.Format !== FORMAT || !/^[0-9a-f]{64}$/.test(project.Demo?.Sha256 ?? '')) {
    throw new Error('Choose a saved Director .mvmcine project in the current format.');
  }
  if (!Number.isSafeInteger(project.PlayheadMs) || project.PlayheadMs < 0 ||
      project.PlayheadMs > MAX_TIME_MS ||
      (project.SceneObjects != null && !Array.isArray(project.SceneObjects)) ||
      (project.SceneKeys != null && !Array.isArray(project.SceneKeys))) {
    throw new Error('The Director project has invalid timeline or scene settings.');
  }
  return project;
}

function isActor(object) {
  return object?.Kind === 'actor' && typeof object.Id === 'string' && GUID.test(object.Id) &&
    typeof object.Name === 'string' && object.Actor &&
    (object.Attachment == null || object.Attachment === 'world') && !object.Hidden;
}

function bytesToBase64(bytes) {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64');
  }
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

function base64ToBytes(base64) {
  if (typeof Buffer !== 'undefined') {
    const buf = Buffer.from(base64, 'base64');
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  }
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/**
 * Pack captured actor motion samples into a compact little-endian float32 base64 track.
 * Stride 6: [dtMs, x, y, z, yaw, pitch]
 * Stride 8: [dtMs, x, y, z, yaw, pitch, eyeZ, crouch]
 */
export function encodeActorTrack(startMs, samples, includeEye = false) {
  if (!Array.isArray(samples) || samples.length < 2 || samples.length > MAX_TRACK_SAMPLES) {
    throw new Error('Captured actor track must contain between 2 and 48,000 samples.');
  }
  const stride = includeEye ? 8 : 6;
  const buffer = new ArrayBuffer(samples.length * stride * 4);
  const view = new DataView(buffer);
  let prevDt = -1;
  for (let i = 0; i < samples.length; i += 1) {
    const s = samples[i];
    const dt = i === 0 ? 0 : Math.max(prevDt + 0.5, s.dtMs);
    prevDt = dt;
    const base = i * stride * 4;
    view.setFloat32(base, dt, true);
    view.setFloat32(base + 4, s.x, true);
    view.setFloat32(base + 8, s.y, true);
    view.setFloat32(base + 12, s.z, true);
    view.setFloat32(base + 16, s.yaw, true);
    view.setFloat32(base + 20, s.pitch, true);
    if (includeEye) {
      view.setFloat32(base + 24, s.eyeZ, true);
      view.setFloat32(base + 28, Math.max(0, Math.min(1, s.crouch ?? 0)), true);
    }
  }
  return {
    StartMs: startMs,
    Count: samples.length,
    Stride: stride,
    Data: bytesToBase64(new Uint8Array(buffer)),
  };
}

export function decodeActorTrack(track) {
  if (!track || typeof track.Data !== 'string' || !Number.isInteger(track.Count) ||
      (track.Stride !== 6 && track.Stride !== 8)) {
    throw new Error('Invalid captured actor track.');
  }
  const bytes = base64ToBytes(track.Data);
  const expected = track.Count * track.Stride * 4;
  if (bytes.byteLength !== expected) throw new Error('Captured actor track byte length mismatch.');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const rows = [];
  for (let i = 0; i < track.Count; i += 1) {
    const base = i * track.Stride * 4;
    const dtMs = view.getFloat32(base, true);
    const row = {
      timeMs: track.StartMs + dtMs,
      dtMs,
      x: view.getFloat32(base + 4, true),
      y: view.getFloat32(base + 8, true),
      z: view.getFloat32(base + 12, true),
      yaw: view.getFloat32(base + 16, true),
      pitch: view.getFloat32(base + 20, true),
    };
    if (track.Stride === 8) {
      row.eyeZ = view.getFloat32(base + 24, true);
      row.crouch = view.getFloat32(base + 28, true);
    }
    rows.push(row);
  }
  return rows;
}

function stockFallbackKeys(samples, maxKeys = 120) {
  if (samples.length <= maxKeys) return samples;
  const picked = [samples[0]];
  const inner = maxKeys - 2;
  for (let i = 0; i < inner; i += 1) {
    const idx = 1 + Math.floor((i + 0.5) * (samples.length - 2) / inner);
    if (samples[idx] !== picked.at(-1)) picked.push(samples[idx]);
  }
  picked.push(samples.at(-1));
  return picked;
}

/**
 * Strip patched-Director extensions so an unpatched stock Director install can still open the project.
 * Materializes a lightweight SceneKeys fallback for tracked actors only when converting for stock Director.
 */
export function forStockDirector(text) {
  const project = projectFrom(text);
  if (project.Demo.SourceTake) throw new Error('This project needs a Director build that supports Source recordings.');
  const selectedActorId = project.SelectedActorId;
  if (project.SelectedActorId && project.ActiveTab === 'player') project.ActiveTab = 'shot';
  delete project.SelectedActorId;
  for (const shot of project.Shots ?? []) delete shot.PovActorId;

  const fallbackTracks = [];
  const existingProps = new Set((project.SceneKeys ?? []).map(t => t?.Property));
  let stockCameraSamples = null;

  for (const object of project.SceneObjects ?? []) {
    if (!object.Actor) continue;
    const rawTrack = object.Actor.Track;
    delete object.Actor.Track;
    delete object.Actor.PovEvents;
    delete object.Actor.ShotTracers;
    delete object.Actor.IsBot;
    delete object.Actor.Airborne;
    delete object.Actor.EquipmentChanges;
    if (typeof object.Actor.Skin === 'string' && object.Actor.Skin.startsWith('melee:')) {
      delete object.Actor.Skin;
    }
    if (rawTrack && !existingProps.has(`object.${object.Id}.x`)) {
      try {
        const decoded = decodeActorTrack(rawTrack);
        const sampled = stockFallbackKeys(decoded, object.Id === selectedActorId ? 180 : 60);
        if (object.Id === selectedActorId) stockCameraSamples = sampled;
        const fields = ['x', 'y', 'z', 'yaw', 'actor-pitch', ...(rawTrack.Stride === 8 ? ['actor-crouch'] : [])];
        const tracks = fields.map(field => ({ Property: `object.${object.Id}.${field}`, Keys: [] }));
        let lastTime = -1;
        for (const row of sampled) {
          const t = Math.round(row.timeMs);
          if (t <= lastTime || t > MAX_TIME_MS) continue;
          lastTime = t;
          tracks[0].Keys.push({ TimeMs: t, Value: [row.x], Ease: 'linear' });
          tracks[1].Keys.push({ TimeMs: t, Value: [row.y], Ease: 'linear' });
          tracks[2].Keys.push({ TimeMs: t, Value: [row.z], Ease: 'linear' });
          tracks[3].Keys.push({ TimeMs: t, Value: [row.yaw], Ease: 'linear' });
          tracks[4].Keys.push({ TimeMs: t, Value: [row.pitch], Ease: 'linear' });
          if (tracks[5]) tracks[5].Keys.push({ TimeMs: t, Value: [row.crouch ?? 0], Ease: 'hold' });
        }
        if (tracks[0].Keys.length >= 2) fallbackTracks.push(...tracks);
      } catch { /* Ignore malformed track in fallback mode. */ }
    }
  }
  if (fallbackTracks.length) {
    project.SceneKeys = [...(project.SceneKeys ?? []), ...fallbackTracks];
  }
  if (stockCameraSamples && Array.isArray(project.Shots) && project.Shots.length > 0 &&
      project.Shots[0].Keys.length === 0) {
    const fov = Number.isFinite(project.ShotCameraFov) ? project.ShotCameraFov : 103;
    let lastTime = -1;
    const keys = [];
    for (const row of stockCameraSamples) {
      const t = Math.round(row.timeMs);
      if (t <= lastTime || t > MAX_TIME_MS) continue;
      lastTime = t;
      keys.push({
        Id: makeGuid(),
        TimeMs: t,
        X: row.x,
        Y: row.y,
        Z: row.eyeZ ?? (row.z + 162 - 60 * (row.crouch ?? 0)),
        Yaw: angle(90 - row.yaw),
        Pitch: row.pitch,
        Roll: 0,
        Fov: fov,
        Cut: false,
      });
    }
    if (keys.length >= 2) {
      project.Shots[0].Keys = keys;
      project.Shots[0].Interpolation = 'Linear';
    }
  }
  return JSON.stringify(project, null, 2);
}

export function describeDirectorProject(text) {
  const project = projectFrom(text);
  const actors = (project.SceneObjects ?? []).filter(isActor)
    .map(({ Id: id, Name: name }) => ({ id, name }));
  return { actors, playheadMs: project.PlayheadMs };
}

export function inspectDirectorProject(text) {
  const project = projectFrom(text);
  const actors = (project.SceneObjects ?? []).filter(isActor)
    .map(({ Id: id, Name: name }) => ({ id, name }));
  const shots = Array.isArray(project.Shots) ? project.Shots.length : 0;
  return {
    name: typeof project.Name === 'string' && project.Name.trim() ? project.Name.trim() : 'Director Project',
    actors,
    shots,
    playheadMs: project.PlayheadMs,
    demoPath: typeof project.Demo?.PathHint === 'string' ? project.Demo.PathHint : '',
    activeTab: typeof project.ActiveTab === 'string' ? project.ActiveTab : 'shot',
  };
}

function makeGuid() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  const hex = n => Math.floor(Math.random() * 16 ** n).toString(16).padStart(n, '0');
  return `${hex(8)}-${hex(4)}-4${hex(3)}-${((8 + Math.floor(Math.random() * 4)).toString(16))}${hex(3)}-${hex(12)}`;
}

function anchorFromProject(project) {
  const active = Array.isArray(project.Shots)
    ? project.Shots.find(shot => shot?.Id === project.ActiveShotId) ?? project.Shots.find(shot => Array.isArray(shot?.Keys) && shot.Keys.length > 0)
    : null;
  const firstKey = active?.Keys?.[0];
  if (firstKey && [firstKey.X, firstKey.Y, firstKey.Z].every(Number.isFinite)) {
    return {
      X: firstKey.X,
      Y: firstKey.Y,
      Z: Math.max(-POSITION_LIMIT, firstKey.Z - 160),
      Yaw: Number.isFinite(firstKey.Yaw) ? angle(firstKey.Yaw) : 0,
    };
  }
  return { X: 0, Y: 0, Z: 0, Yaw: 0 };
}

function samplesInRange(replay, start, end) {
  const durationMs = Math.round((end - start) * 1000);
  const selected = new Map([[0, { seconds: start, priority: true }]]);
  const eventTicks = new Set((replay.events ?? []).map(({ tick }) => tick));
  const shotPriorityTicks = new Set();
  for (let tick = Math.ceil(start * replay.tickRate); tick < end * replay.tickRate; tick++) {
    if (replay.frames[tick]?.shot) {
      shotPriorityTicks.add(tick - 1);
      shotPriorityTicks.add(tick);
      shotPriorityTicks.add(tick + 2);
      shotPriorityTicks.add(tick + 5);
      shotPriorityTicks.add(tick + 9);
    }
  }
  for (let tick = Math.ceil(start * replay.tickRate); tick <= end * replay.tickRate; tick++) {
    const seconds = tick / replay.tickRate;
    const ms = Math.round((seconds - start) * 1000);
    // Director's actor track has millisecond timestamps. Hold at the entrance
    // right up to the destination key so a portal never becomes a camera fly-through.
    if (replay.frames[tick]?.teleport && ms > 1 && ms <= durationMs) {
      selected.set(ms - 1, { seconds: start + (ms - 1) / 1000, priority: true });
    }
    if (ms > 0 && ms < durationMs) {
      const frame = replay.frames[tick];
      const priority = eventTicks.has(tick) || shotPriorityTicks.has(tick) || Boolean(frame?.teleport || frame?.shot || frame?.equip || frame?.inspect);
      selected.set(ms, { seconds, priority });
    }
  }
  selected.set(durationMs, { seconds: end, priority: true });
  const samples = Array.from(selected, ([ms, { seconds, priority }]) => ({
    ms, pose: sampleReplay(replay, seconds), priority,
  }));
  for (let i = 1; i < samples.length; i++) {
    const previous = samples[i - 1];
    const current = samples[i];
    if (previous.pose.grounded !== current.pose.grounded ||
        previous.pose.crouched !== current.pose.crouched ||
        previous.pose.weapon !== current.pose.weapon ||
        (!current.pose.grounded && previous.pose.vy > 0 && current.pose.vy <= 0)) {
      previous.priority = true;
      current.priority = true;
    }
  }
  return samples;
}

function downsampleForTrack(samples, minStepMs, limit = MAX_TRACK_SAMPLES) {
  if (samples.length <= 2) return samples;
  const kept = [samples[0]];
  let lastMs = samples[0].ms;
  for (let i = 1; i < samples.length - 1; i += 1) {
    const item = samples[i];
    if (item.priority || item.ms - lastMs >= minStepMs) {
      kept.push(item);
      lastMs = item.ms;
    }
  }
  kept.push(samples.at(-1));
  if (kept.length <= limit) return kept;
  const reduced = [kept[0]];
  const inner = limit - 2;
  for (let i = 0; i < inner; i += 1) {
    const idx = 1 + Math.floor((i + 0.5) * (kept.length - 2) / inner);
    if (kept[idx] !== reduced.at(-1)) reduced.push(kept[idx]);
  }
  reduced.push(kept.at(-1));
  return reduced;
}

function angle(degrees) {
  const normalized = degrees >= -180 && degrees <= 180
    ? degrees
    : ((degrees + 180) % 360 + 360) % 360 - 180;
  return normalized === 0 ? 0 : normalized;
}

function angleDiffDeg(a, b) {
  return Math.abs(angle(a - b));
}

function valuesAt(pose, origin, actor) {
  const { X = 0, Y = 0, Z = 0, Yaw = 0 } = actor;
  const sourceSin = Math.sin(origin.yaw);
  const sourceCos = Math.cos(origin.yaw);
  const targetSin = Math.sin(Yaw / DEG);
  const targetCos = Math.cos(Yaw / DEG);
  const dx = pose.x - origin.x;
  const dz = pose.z - origin.z;
  const forward = (-dx * sourceSin - dz * sourceCos) * 100;
  const right = (dx * sourceCos - dz * sourceSin) * 100;
  const x = X + forward * targetCos + right * targetSin;
  const y = Y + forward * targetSin - right * targetCos;
  const z = Z + (pose.y - origin.y) * 100;
  const yaw = angle(Yaw + (pose.yaw - origin.yaw) * DEG);
  const pitch = Math.max(-89, Math.min(89, pose.pitch * DEG));
  if (![x, y, z].every(value => Number.isFinite(value) && Math.abs(value) <= POSITION_LIMIT) ||
      !Number.isFinite(yaw) || !Number.isFinite(pitch)) {
    throw new Error('The captured route exceeds Director’s scene coordinates. Move the anchor or trim the take.');
  }
  return [x, y, z, yaw, pitch];
}

/**
 * Direct glTF-metres -> Director native UE centimetres transform (matches GltfScene.cs ScenePoint
 * (X*100, -Z*100, Y*100), NativeStage.cs CameraBasis, and SceneObjects.cs / SceneActors.cs Yaw).
 */
export function worldPoseToDirector(pose) {
  const x = pose.x * 100;
  const y = -pose.z * 100;
  const z = pose.y * 100;
  const actorYaw = angle(pose.yaw * DEG + 90);
  const cameraYaw = angle(-pose.yaw * DEG);
  const pitch = Math.max(-89, Math.min(89, pose.pitch * DEG));
  const eyeZ = (pose.eyeY ?? (pose.y + (pose.crouched ? 1.02 : 1.62))) * 100;
  if (![x, y, z, eyeZ].every(value => Number.isFinite(value) && Math.abs(value) <= POSITION_LIMIT) ||
      !Number.isFinite(actorYaw) || !Number.isFinite(cameraYaw) || !Number.isFinite(pitch)) {
    throw new Error('The captured route exceeds Director’s world coordinates. Trim the take and try again.');
  }
  return { x, y, z, eyeZ, actorYaw, cameraYaw, pitch };
}

function sanitizeDirectorName(raw, fallback = 'cs-sim Take') {
  const cleaned = String(raw ?? '')
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\.+$/, '')
    .slice(0, 80)
    .trim();
  return cleaned || fallback;
}

function captureAirborne(samples, startMs, replay = null, inSeconds = 0) {
  const spans = [];
  const bounceEvents = new Set();
  if (Array.isArray(replay?.events) && Number.isInteger(replay.tickRate)) {
    for (const ev of replay.events) {
      if (ev?.type === 'bhop' || ev?.type === 'jumpbug' || ev?.type === 'edgebug' || ev?.type === 'jump') {
        bounceEvents.add(Math.round((ev.tick / replay.tickRate - inSeconds) * 1000));
      }
    }
  }
  const pushSpan = (s, a, e) => {
    if (s === undefined || !Number.isFinite(e)) return;
    const end = Math.round(e);
    const start = Math.round(s);
    if (end - start < 40) return;
    const prev = spans.at(-1);
    const clampedStart = prev ? Math.max(start, prev.EndMs) : start;
    if (end - clampedStart < 40) return;
    const clampedApex = Math.max(clampedStart, Math.min(Math.round(a), end - 1));
    spans.push({ StartMs: clampedStart, ApexMs: clampedApex, EndMs: end });
  };

  let start;
  let apex;
  let peak;
  let prevPose = null;
  let reopenAfterMs = -Infinity;
  for (const { ms, pose } of samples) {
    const absMs = startMs + ms;
    if (pose.grounded) {
      if (start !== undefined) pushSpan(start, apex, absMs);
      start = undefined;
      reopenAfterMs = -Infinity;
    } else {
      const bounced = start !== undefined && absMs - start >= 120 && (
        (prevPose && prevPose.vy <= -0.4 && pose.vy >= 0.8) ||
        (bounceEvents.has(ms) && prevPose && prevPose.vy < 0)
      );
      if (bounced) {
        // Close this jump right at touchdown and leave a crisp ~75 ms landing beat so the 3P model visibly lands before re-jumping.
        pushSpan(start, apex, Math.max(start + 40, absMs - 20));
        start = undefined;
        reopenAfterMs = absMs + 55;
      } else if (start === undefined) {
        if (absMs >= reopenAfterMs) {
          start = absMs;
          apex = absMs;
          peak = pose.y;
        }
      } else if (pose.y > peak) {
        apex = absMs;
        peak = pose.y;
      }
    }
    prevPose = pose;
  }
  if (start !== undefined) {
    pushSpan(start, apex, startMs + samples.at(-1).ms + 1);
  }
  return spans;
}

const DIRECTOR_WEAPON_CLASSES = ['Sidearm', 'Smg', 'Shotgun', 'Rifle', 'Sniper', 'Heavy', 'Melee'];

function buildDirectorPovFeel({ viewmodelMotion, viewmodelFov, viewmodelOffset, leftHand } = {}) {
  const feel = {};
  const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
  const round = (v, digits = 3) => {
    const f = 10 ** digits;
    return Math.round(v * f) / f;
  };
  if (Array.isArray(viewmodelMotion) && viewmodelMotion.length >= 4) {
    const lateral = clamp(Number(viewmodelMotion[0]) || 0, 0, 1.5);
    const vertical = clamp(Number(viewmodelMotion[1]) || 0, 0, 1.5);
    const cycle = clamp(Number(viewmodelMotion[2]) || 0.78, 0.2, 1.5);
    const sway = clamp(Number(viewmodelMotion[3]) || 0, 0, 1.5);
    if (sway > 0.01) {
      feel['Bob.Look.Amount'] = round(clamp(sway * 1.15, 0, 2));
      feel['Bob.Look.Sway'] = 1.25;
      feel['Bob.Look.Tilt'] = 1.15;
      feel['Bob.Look.Response'] = 5.5;
      feel['Bob.Look.Inertia'] = 0.35;
    }
    const walkMag = Math.max(lateral, vertical);
    if (walkMag > 0.01) {
      feel['Bob.Walk.Amount'] = round(clamp(walkMag * 1.15, 0, 2));
      feel['Bob.Walk.Sway'] = round(clamp(lateral / walkMag, 0, 2));
      feel['Bob.Walk.Tilt'] = round(clamp(vertical / walkMag, 0, 2));
      const cadence = round(clamp(0.78 / cycle, 0.5, 2));
      if (Math.abs(cadence - 1) > 0.01) feel['Bob.Walk.Cadence'] = cadence;
    }
  }
  if (Number.isFinite(viewmodelFov) && Math.abs(viewmodelFov - 54) > 0.25) {
    feel['Viewmodel.Fov'] = round(clamp(70 + (viewmodelFov - 54), 40, 120), 1);
  }
  if (leftHand === true) {
    feel['Viewmodel.Hand'] = 1;
  }
  if (Array.isArray(viewmodelOffset) && viewmodelOffset.length >= 3) {
    const rightCm = round(clamp((Number(viewmodelOffset[0]) || 0) * 100, -30, 30), 1);
    const upCm = round(clamp((Number(viewmodelOffset[1]) || 0) * 100, -30, 30), 1);
    const fwdCm = round(clamp((Number(viewmodelOffset[2]) || 0) * 100, -30, 30), 1);
    if (Math.abs(rightCm) > 0.05 || Math.abs(upCm) > 0.05 || Math.abs(fwdCm) > 0.05) {
      for (const cls of DIRECTOR_WEAPON_CLASSES) {
        if (Math.abs(fwdCm) > 0.05) feel[`Viewmodel.${cls}.Forward`] = fwdCm;
        if (Math.abs(rightCm) > 0.05) feel[`Viewmodel.${cls}.Right`] = rightCm;
        if (Math.abs(upCm) > 0.05) feel[`Viewmodel.${cls}.Up`] = upCm;
      }
    }
  }
  return Object.keys(feel).length > 0 ? feel : null;
}

function resolveWeaponCode(slot, weaponCodes, fallback) {
  if (!Number.isInteger(slot)) return fallback;
  const mapped = weaponCodes?.[slot];
  if (typeof mapped === 'string' && /^[A-Za-z0-9_]{1,64}$/.test(mapped)) return mapped;
  if (slot === FIREFLY_SLOT || WEAPONS[slot]?.melee) return 'Melee';
  return fallback;
}

function isMeleeWeapon(slot, code) {
  return code === 'Melee' || Boolean(WEAPONS[slot]?.melee);
}

function pointToDirector(point, origin = null, actor = null) {
  if (!Array.isArray(point) || point.length !== 3 || !point.every(Number.isFinite)) return null;
  let x;
  let y;
  let z;
  if (origin && actor) {
    const { X = 0, Y = 0, Z = 0, Yaw = 0 } = actor;
    const sourceSin = Math.sin(origin.yaw);
    const sourceCos = Math.cos(origin.yaw);
    const targetSin = Math.sin(Yaw / DEG);
    const targetCos = Math.cos(Yaw / DEG);
    const dx = point[0] - origin.x;
    const dz = point[2] - origin.z;
    const forward = (-dx * sourceSin - dz * sourceCos) * 100;
    const right = (dx * sourceCos - dz * sourceSin) * 100;
    x = X + forward * targetCos + right * targetSin;
    y = Y + forward * targetSin - right * targetCos;
    z = Z + (point[1] - origin.y) * 100;
  } else {
    x = point[0] * 100;
    y = -point[2] * 100;
    z = point[1] * 100;
  }
  if (![x, y, z].every(v => Number.isFinite(v) && Math.abs(v) <= POSITION_LIMIT)) return null;
  return [Math.round(x * 10) / 10, Math.round(y * 10) / 10, Math.round(z * 10) / 10];
}

/**
 * Extract equipment changes, firearm shots + exact world-space recoiled bullet tracers,
 * 1P animation events (equip/reload/inspect/melee attacks), and matching 3P ActorActions.
 */
function collectRunnerCombat(replay, inSeconds, outSeconds, startMs, weaponCodes, fallbackWeapon, origin = null, actorAnchor = null) {
  const startTick = Math.max(0, Math.floor(inSeconds * replay.tickRate));
  const endTick = Math.min(replay.frames.length - 1, Math.ceil(outSeconds * replay.tickRate));
  const endMs = startMs + Math.round((outSeconds - inSeconds) * 1000);
  const equipment = [];
  const shots = [];
  const shotTracers = [];
  const povEvents = [];
  const actionsByTime = new Map();

  const recordAction = (timeMs, action) => {
    if (timeMs < 0 || timeMs > MAX_TIME_MS || actionsByTime.size >= MAX_ACTIONS) return;
    if (!actionsByTime.has(timeMs)) actionsByTime.set(timeMs, action);
  };
  const pushPovEvent = event => {
    if (povEvents.length >= MAX_POV_EVENTS) return;
    const prev = povEvents.at(-1);
    if (prev && prev.TimeMs === event.TimeMs && prev.Kind === event.Kind) return;
    povEvents.push(event);
  };

  let prevWeaponKey = null;
  let wasReloading = false;
  let openReload = null;
  let lastShotMs = -1;
  let knifeCombo = 0;

  // Preserve an active inspect that started before a trimmed Mark In (up to 6s lookback on the same weapon).
  if (startTick > 0) {
    const startFrame = replay.frames[startTick];
    const startSlot = Number.isInteger(startFrame?.weapon) ? startFrame.weapon : undefined;
    const lookbackStart = Math.max(0, startTick - Math.ceil(6 * replay.tickRate));
    for (let t = startTick - 1; t >= lookbackStart; t -= 1) {
      const prior = replay.frames[t];
      if (!prior) break;
      const priorSlot = Number.isInteger(prior.weapon) ? prior.weapon : undefined;
      if (priorSlot !== startSlot || prior.equip || prior.shot || prior.reloading) break;
      if (prior.inspect === true) {
        const priorMs = Math.max(0, startMs + Math.round((t / replay.tickRate - inSeconds) * 1000));
        pushPovEvent({ TimeMs: priorMs, Kind: 'inspect' });
        break;
      }
    }
  }

  for (let tick = startTick; tick <= endTick; tick += 1) {
    const frame = replay.frames[tick];
    if (!frame) continue;
    const rawMs = startMs + Math.round((tick / replay.tickRate - inSeconds) * 1000);
    const ms = Math.max(startMs, Math.min(endMs, rawMs));
    const slot = Number.isInteger(frame.weapon) ? frame.weapon : undefined;
    const code = resolveWeaponCode(slot, weaponCodes, fallbackWeapon);
    const skin = frame.skin !== undefined ? frame.skin : replay.weaponSkins?.[slot];
    const weaponKey = `${code}:${skin ?? ''}`;

    const switched = prevWeaponKey !== null && weaponKey !== prevWeaponKey;
    if (prevWeaponKey === null || switched) {
      const lastEq = equipment.at(-1);
      const eqTime = lastEq && ms <= lastEq.TimeMs ? lastEq.TimeMs + 1 : ms;
      if (eqTime <= MAX_TIME_MS) {
        equipment.push({ TimeMs: eqTime, Weapon: code, ...(skin && { Skin: skin }) });
      }
      prevWeaponKey = weaponKey;
    }

    if (switched || frame.equip === true) {
      if (openReload) {
        openReload.EndMs = Math.max(openReload.TimeMs + 1, ms);
        openReload = null;
      }
      wasReloading = false;
      pushPovEvent({ TimeMs: ms, Kind: 'equip' });
      if (switched) recordAction(ms, { TimeMs: ms, Kind: 'equip' });
    }

    const reloadingNow = Boolean(frame.reloading);
    if (reloadingNow && !wasReloading) {
      openReload = { TimeMs: ms, Kind: 'reload', EndMs: endMs };
      pushPovEvent(openReload);
      recordAction(ms, { TimeMs: ms, Kind: 'reload' });
    } else if (!reloadingNow && wasReloading && openReload) {
      openReload.EndMs = Math.max(openReload.TimeMs + 1, ms);
      openReload = null;
    }
    wasReloading = reloadingNow;

    if (frame.inspect === true) {
      pushPovEvent({ TimeMs: ms, Kind: 'inspect' });
    }

    if (frame.shot === true) {
      if (openReload) {
        openReload.EndMs = Math.max(openReload.TimeMs + 1, ms);
        openReload = null;
      }
      if (isMeleeWeapon(slot, code)) {
        const secondary = Boolean(frame.secondaryShot);
        pushPovEvent({ TimeMs: ms, Kind: secondary ? 'attack_alt' : 'attack' });
        knifeCombo = (knifeCombo % 4) + 1;
        recordAction(ms, { TimeMs: ms, Kind: 'play', Clip: `knife-${knifeCombo}` });
      } else if (ms > lastShotMs && ms <= MAX_TIME_MS && shots.length < 4000) {
        shots.push(ms);
        lastShotMs = ms;
        if (frame.tracer) {
          const startPt = pointToDirector(frame.tracer.start, origin, actorAnchor);
          const endPt = pointToDirector(frame.tracer.end, origin, actorAnchor);
          if (startPt && endPt) {
            shotTracers.push({
              TimeMs: ms,
              StartX: startPt[0],
              StartY: startPt[1],
              StartZ: startPt[2],
              EndX: endPt[0],
              EndY: endPt[1],
              EndZ: endPt[2],
              Impact: Boolean(frame.tracer.impact),
            });
          }
        }
      }
    }
  }

  const actions = [...actionsByTime.values()].sort((a, b) => a.TimeMs - b.TimeMs);
  return { equipment, shots, shotTracers, povEvents, actions };
}

function botPoseChanged(a, b) {
  return Math.abs(a.x - b.x) > 0.15 || Math.abs(a.y - b.y) > 0.15 || Math.abs(a.z - b.z) > 0.15 ||
    angleDiffDeg(a.yaw, b.yaw) > 0.08 || Math.abs(a.pitch - b.pitch) > 0.08;
}

function deduplicateBotTrackSamples(samples) {
  if (samples.length <= 2) return samples;
  const out = [samples[0]];
  for (let i = 1; i < samples.length - 1; i += 1) {
    const prev = out.at(-1);
    const cur = samples[i];
    const next = samples[i + 1];
    if (botPoseChanged(prev, cur) || botPoseChanged(cur, next)) {
      out.push(cur);
    }
  }
  out.push(samples.at(-1));
  return out;
}

function findInitialBotDeathMs(replay, startTick, inSeconds, startMs, botIndex) {
  for (let t = startTick; t > 0; t -= 1) {
    if (replay.frames[t - 1]?.bots?.[botIndex]?.[5] > 0) {
      const deathSeconds = t / replay.tickRate;
      return Math.max(0, startMs + Math.round((deathSeconds - inSeconds) * 1000));
    }
  }
  const initialAge = replay.frames[0]?.botDeathAges?.[botIndex] ?? BOT_FALL_SECONDS;
  return Math.max(0, startMs - Math.round((inSeconds + initialAge) * 1000));
}

/**
 * Export all recorded sandbox bots (Practice range bots and 5v5 bots) as Director actors
 * with deduplicated smooth motion tracks, shots, and persistent deaths.
 */
function collectBotActors(replay, inSeconds, outSeconds, startMs, transformPose = null, playerAgent = 'Wushu') {
  const startTick = Math.max(0, Math.floor(inSeconds * replay.tickRate));
  const endTick = Math.min(replay.frames.length - 1, Math.ceil(outSeconds * replay.tickRate));
  const durationMs = Math.max(1, Math.round((outSeconds - inSeconds) * 1000));
  let maxBots = 0;
  let isPractice = false;
  for (let tick = startTick; tick <= endTick; tick += 1) {
    const frame = replay.frames[tick];
    if (frame?.practiceBots) isPractice = true;
    if (Array.isArray(frame?.bots) && frame.bots.length > maxBots) maxBots = frame.bots.length;
  }
  if (maxBots === 0) return [];

  const bots = [];
  for (let b = 0; b < maxBots; b += 1) {
    const rawSamples = [];
    const shots = [];
    let lastShotMs = -1;
    let lastSampledMs = -Infinity;
    let prevAlive = null;
    let deathMs = null;
    let deathZone = null;

    for (let tick = startTick; tick <= endTick; tick += 1) {
      const frame = replay.frames[tick];
      const row = frame?.bots?.[b];
      if (!row) continue;
      const dtMs = Math.max(0, Math.min(durationMs, Math.round((tick / replay.tickRate - inSeconds) * 1000)));
      const alive = row[5] > 0;
      const fired = alive && Boolean(row[6]);

      if (prevAlive === null) {
        if (!alive) {
          deathMs = findInitialBotDeathMs(replay, tick, inSeconds, startMs, b);
          deathZone = frame?.botDeathZones?.[b] ?? null;
        }
      } else if (prevAlive && !alive && deathMs === null) {
        deathMs = startMs + dtMs;
        deathZone = frame?.botDeathZones?.[b] ?? null;
      } else if (!alive && !deathZone && frame?.botDeathZones?.[b]) {
        deathZone = frame.botDeathZones[b];
      }
      prevAlive = alive;

      if (fired) {
        const shotMs = startMs + dtMs;
        if (shotMs > lastShotMs && shotMs <= MAX_TIME_MS && shots.length < 4000) {
          shots.push(shotMs);
          lastShotMs = shotMs;
        }
      }

      const mustKeep = rawSamples.length === 0 || tick === endTick || fired || (deathMs === startMs + dtMs);
      if (mustKeep || dtMs - lastSampledMs >= BOT_TRACK_STEP_MS) {
        const botPose = { x: row[0], y: row[1], z: row[2], yaw: row[3], pitch: row[4], crouched: false };
        const mapped = transformPose ? transformPose(botPose) : worldPoseToDirector(botPose);
        if (rawSamples.length > 0 && rawSamples.at(-1).dtMs === dtMs) {
          rawSamples[rawSamples.length - 1] = {
            dtMs, x: mapped.x, y: mapped.y, z: mapped.z, yaw: mapped.actorYaw, pitch: mapped.pitch,
          };
        } else {
          rawSamples.push({
            dtMs, x: mapped.x, y: mapped.y, z: mapped.z, yaw: mapped.actorYaw, pitch: mapped.pitch,
          });
        }
        lastSampledMs = dtMs;
      }
    }

    if (rawSamples.length === 0) continue;
    if (rawSamples.length === 1) {
      rawSamples.push({ ...rawSamples[0], dtMs: Math.max(1, durationMs) });
    } else if (rawSamples.at(-1).dtMs <= rawSamples[0].dtMs) {
      rawSamples[rawSamples.length - 1] = { ...rawSamples.at(-1), dtMs: rawSamples[0].dtMs + 1 };
    }
    const compactSamples = deduplicateBotTrackSamples(rawSamples);
    const first = compactSamples[0];
    const enemyOnly = isPractice || maxBots <= 5;
    const isEnemy = enemyOnly || b >= 4;
    const agentCode = botAgentCodeForSlot(b, { practiceBots: isPractice, enemyOnly, playerAgent });
    const label = AGENT_LABELS[agentCode] ?? agentCode;
    const botName = isPractice
      ? `Practice Bot ${b + 1} (${label})`
      : enemyOnly
        ? `Enemy Bot ${b + 1} (${label})`
        : (isEnemy ? `Enemy Bot ${b - 3} (${label})` : `Ally Bot ${b + 1} (${label})`);

    const deathClip = deathZone === 'body'
      ? 'TP_Core_Death_Body_Front_SM'
      : deathZone === 'leg'
        ? 'TP_Core_Death_Leg_Front_LG'
        : deathZone === 'head'
          ? (b % 2 === 0 ? 'TP_Core_Death_Head_Front_SM' : 'TP_Core_Death_Headshot01')
          : DEFAULT_DEATH_CLIP;

    bots.push({
      Id: makeGuid(),
      Name: botName,
      Kind: 'actor',
      X: first.x,
      Y: first.y,
      Z: first.z,
      Yaw: first.yaw,
      Actor: {
        Agent: agentCode,
        Weapon: 'AK',
        AimPitch: first.pitch,
        Crouch: 0,
        Ads: 0,
        IsBot: true,
        ShotEffects: true,
        ...(shots.length > 0 && { Shots: shots }),
        ...(deathMs !== null && { Actions: [{ TimeMs: deathMs, Kind: 'death', Clip: deathClip }] }),
        Track: encodeActorTrack(startMs, compactSamples, false),
      },
    });
  }

  return bots;
}

function collectBoostTeammate(samples, startMs, playerAgent, transformPose = worldPoseToDirector) {
  const active = samples.filter(({ pose }) => pose.boostTeammate);
  if (!active.length) return null;
  const firstMs = active[0].ms;
  const rows = downsampleForTrack(active, BOT_TRACK_STEP_MS).map(({ ms, pose }) => {
    const teammate = pose.boostTeammate;
    const mapped = transformPose({ ...teammate, pitch: 0 });
    const crouch = teammate.stanceBlend ?? Number(teammate.crouched);
    return {
      dtMs: ms - firstMs, x: mapped.x, y: mapped.y, z: mapped.z,
      yaw: mapped.actorYaw, pitch: mapped.pitch,
      eyeZ: mapped.eyeZ ?? mapped.z + 162 - 60 * crouch, crouch,
    };
  });
  const first = rows[0];
  if (rows.length === 1) rows.push({ ...first, dtMs: 1 });
  return {
    Id: makeGuid(), Name: 'Runboost teammate', Kind: 'actor',
    X: first.x, Y: first.y, Z: first.z, Yaw: first.yaw,
    Actor: {
      Agent: botAgentCodeForSlot(0, { playerAgent }), Weapon: 'Melee',
      AimPitch: first.pitch, Crouch: first.crouch, Ads: 0, IsBot: true,
      Track: encodeActorTrack(startMs + firstMs, rows, true),
    },
  };
}

/**
 * Create a brand-new standalone Director .mvmcine project bound to the current map's .vrf demo:
 * - Clean empty Campath 1 (0 keyframes) and no cluttered SceneKeys
 * - Smooth runner Track + full 1P weapon animations (equip, reload, inspect, fire, melee attacks)
 * - Exported sandbox bots with smooth motion, shots, and persistent deaths
 * - Hidden original .vrf demo players + muted ghost demo audio
 */
export function createStandaloneDirectorProject({
  name,
  demoSha256,
  demoPath,
  sourceScene,
  replay,
  actorName = 'cs-sim Runner',
  agentCode = 'Wushu',
  weaponCode = 'AK',
  weaponCodes,
  exportCamera = true,
  cameraFov = 103,
  startMs = 5000,
  inSeconds = 0,
  outSeconds,
  viewmodelMotion,
  viewmodelFov,
  viewmodelOffset,
  leftHand,
  now = new Date(),
}) {
  if (typeof demoSha256 !== 'string' || !/^[0-9a-f]{64}$/.test(demoSha256)) {
    throw new Error('A valid local .vrf demo is required to create a Director project.');
  }
  if (sourceScene) {
    if (!/^[a-f0-9]{64}$/.test(sourceScene.SceneSha256) || !/^[A-Za-z0-9_]{1,64}$/.test(sourceScene.MapCode) ||
        !/^local-[a-z0-9-]{1,64}$/.test(sourceScene.MapId) || sourceScene.MapId !== replay?.mapId ||
        (replay.sceneSha256 && replay.sceneSha256 !== sourceScene.SceneSha256)) throw new Error('The prepared map differs from the recorded scene.');
  } else if (typeof demoPath !== 'string' || !demoPath.trim() || demoPath.length > 1024 || /[\u0000-\u001f]/.test(demoPath)) {
    throw new Error('Choose a valid local .vrf demo path.');
  }
  if (!Array.isArray(replay?.frames) || replay.frames.length < 2 ||
      !Number.isInteger(replay.tickRate) || replay.tickRate < 1 || replay.tickRate > 256) {
    throw new Error('Record at least two movement samples before exporting to Director.');
  }
  const duration = replayDuration(replay);
  if (duration > 180) throw new Error('Choose a movement replay up to 180 seconds.');
  outSeconds ??= duration;
  const durationMs = Math.round((outSeconds - inSeconds) * 1000);
  if (!Number.isFinite(inSeconds) || !Number.isFinite(outSeconds) || inSeconds < 0 ||
      outSeconds > duration || durationMs < 1) {
    throw new Error('Choose a valid range inside the movement replay.');
  }
  const endMs = startMs + durationMs;
  if (!Number.isSafeInteger(startMs) || startMs < 0 || endMs > MAX_TIME_MS) {
    throw new Error('Choose a valid Director timeline start for this clip.');
  }

  const timestamp = (now instanceof Date ? now : new Date(now)).toISOString();
  const projectName = sanitizeDirectorName(name, 'cs-sim Take');
  const safeActorName = sanitizeDirectorName(actorName, 'cs-sim Runner').slice(0, 80);
  const safeAgent = typeof agentCode === 'string' && /^[A-Za-z0-9_]{1,64}$/.test(agentCode) ? agentCode : 'Wushu';
  const safeWeapon = typeof weaponCode === 'string' && /^[A-Za-z0-9_]{1,64}$/.test(weaponCode) ? weaponCode : 'AK';
  const fov = Number.isFinite(cameraFov) ? Math.max(20, Math.min(150, cameraFov)) : 103;

  const samples = samplesInRange(replay, inSeconds, outSeconds);
  const firstSample = samples[0].pose;
  const firstWorld = worldPoseToDirector(firstSample);
  const actorId = makeGuid();
  const airborne = captureAirborne(samples, startMs, replay, inSeconds);
  const combat = collectRunnerCombat(replay, inSeconds, outSeconds, startMs, weaponCodes, safeWeapon);
  const povFeel = buildDirectorPovFeel({ viewmodelMotion, viewmodelFov, viewmodelOffset, leftHand });
  const trackSamples = downsampleForTrack(samples, RUNNER_TRACK_STEP_MS).map(({ ms, pose }) => {
    const w = worldPoseToDirector(pose);
    return {
      dtMs: ms,
      x: w.x,
      y: w.y,
      z: w.z,
      yaw: w.actorYaw,
      pitch: w.pitch,
      eyeZ: w.eyeZ,
      crouch: pose.stanceBlend ?? Number(Boolean(pose.crouched)),
    };
  });

  const actor = {
    Id: actorId,
    Name: safeActorName,
    Kind: 'actor',
    X: firstWorld.x,
    Y: firstWorld.y,
    Z: firstWorld.z,
    Yaw: firstWorld.actorYaw,
    Actor: {
      Agent: safeAgent,
      Weapon: combat.equipment[0]?.Weapon ?? safeWeapon,
      ...(combat.equipment[0]?.Skin && { Skin: combat.equipment[0].Skin }),
      ...(combat.equipment.length > 1 && { EquipmentChanges: combat.equipment }),
      AimPitch: firstWorld.pitch,
      Crouch: firstSample.stanceBlend ?? Number(Boolean(firstSample.crouched)),
      Ads: 0,
      ...(airborne.length > 0 && { Airborne: airborne }),
      ShotEffects: true,
      ...(combat.shots.length > 0 && { Shots: combat.shots }),
      ...(combat.shotTracers.length > 0 && { ShotTracers: combat.shotTracers }),
      ...(combat.actions.length > 0 && { Actions: combat.actions }),
      ...(combat.povEvents.length > 0 && { PovEvents: combat.povEvents }),
      Track: encodeActorTrack(startMs, trackSamples, true),
    },
  };

  const botActors = collectBotActors(replay, inSeconds, outSeconds, startMs, null, safeAgent);
  const boostTeammate = collectBoostTeammate(samples, startMs, safeAgent);
  const campathId = makeGuid();
  const shots = [{
    Id: campathId,
    Name: 'Campath 1',
    DemoId: demoSha256,
    Keys: [],
    Interpolation: 'Cinematic',
  }];

  const project = {
    Format: FORMAT,
    Name: projectName,
    CreatedUtc: timestamp,
    ModifiedUtc: timestamp,
    Demo: {
      Sha256: demoSha256,
      PathHint: sourceScene ? '' : demoPath,
      ...(sourceScene && { SourceTake: { ...sourceScene, StartMs: startMs, InSeconds: inSeconds, OutSeconds: outSeconds } }),
    },
    Shots: shots,
    ActiveShotId: campathId,
    PlayheadMs: startMs,
    ActiveTab: exportCamera ? 'player' : 'shot',
    ...(exportCamera && { SelectedActorId: actorId }),
    SelectedPlayer: -1,
    PlayerCameraFov: 103,
    ShotCameraFov: fov,
    WorkArea: { StartMs: startMs, EndMs: endMs },
    ViewportMode: 0,
    Audio: null,
    NativeAudioEnabled: false,
    Render: {
      Quality: 0,
      Size: 1,
      Rate: 0,
      Look: 0,
      Focus: 0,
      OutputFolder: null,
      FrameRate: '60',
      Video: true,
    },
    Crosshair: { Enabled: true },
    ...(povFeel && { PovFeel: povFeel }),
    Composition: null,
    Weather: null,
    HiddenPlayers: sourceScene ? [0] : [...DEFAULT_HIDDEN_PLAYERS],
    SceneObjects: [actor, ...botActors, ...(boostTeammate ? [boostTeammate] : [])],
    Notes: '',
  };

  const output = JSON.stringify(project, null, 2);
  if (utf8.encode(output).length > MAX_BYTES) {
    throw new Error('The Director project exceeds 4 MiB. Trim the take and try again.');
  }
  return output;
}

function occupiedTracks(project, propertyNames, startMs, endMs) {
  const originals = new Map();
  for (const track of project.SceneKeys ?? []) {
    if (!propertyNames.includes(track?.Property)) continue;
    const keys = track.Keys;
    if (originals.has(track.Property) || !Array.isArray(keys) || !keys.length ||
        keys.length > MAX_KEYS || keys.some((key, index) => !Number.isSafeInteger(key?.TimeMs) ||
          (index > 0 && key.TimeMs <= keys[index - 1].TimeMs))) {
      throw new Error('The selected actor has an invalid Director motion track.');
    }
    if (keys[0].TimeMs <= endMs && keys.at(-1).TimeMs >= startMs) {
      throw new Error('The selected actor’s existing keys overlap the take. Choose another actor or a different start time.');
    }
    originals.set(track.Property, track);
  }
  return originals;
}

export function buildDirectorProject({
  text, replay, actorId, startMs, inSeconds = 0, outSeconds,
  createActor = false, actorName = 'cs-sim Runner', agentCode = 'Wushu', weaponCode = 'AK', weaponCodes,
  exportCamera = false, viewmodelMotion, viewmodelFov, viewmodelOffset, leftHand,
}) {
  const project = projectFrom(text);
  let targetActorId = actorId;
  let actor = (project.SceneObjects ?? []).find(object => isActor(object) && object.Id === targetActorId);
  if (!actor && (createActor || targetActorId === '__new__')) {
    const anchor = anchorFromProject(project);
    targetActorId = makeGuid();
    actor = {
      Id: targetActorId,
      Name: typeof actorName === 'string' && actorName.trim() ? actorName.trim().slice(0, 64) : 'cs-sim Runner',
      Kind: 'actor',
      X: anchor.X,
      Y: anchor.Y,
      Z: anchor.Z,
      Yaw: anchor.Yaw,
      Actor: {
        Agent: typeof agentCode === 'string' && /^[A-Za-z0-9_-]{1,32}$/.test(agentCode) ? agentCode : 'Wushu',
        Weapon: typeof weaponCode === 'string' && /^[A-Za-z0-9_-]{1,32}$/.test(weaponCode) ? weaponCode : 'AK',
      },
    };
    project.SceneObjects = [...(project.SceneObjects ?? []), actor];
  }
  if (!actor) {
    throw new Error('Add and select a visible, world-positioned Actor in the saved Director project.');
  }
  if (actor.Actor.Actions?.length) {
    throw new Error('Choose an actor without authored actions so Director uses the captured motion.');
  }
  if (!Array.isArray(replay?.frames) || replay.frames.length < 2 ||
      !Number.isInteger(replay.tickRate) || replay.tickRate < 1 || replay.tickRate > 256) {
    throw new Error('Record at least two movement samples before exporting to Director.');
  }
  const duration = replayDuration(replay);
  if (duration > 180) throw new Error('Choose a movement replay up to 180 seconds.');
  outSeconds ??= duration;
  const durationMs = Math.round((outSeconds - inSeconds) * 1000);
  if (!Number.isFinite(inSeconds) || !Number.isFinite(outSeconds) || inSeconds < 0 ||
      outSeconds > duration || durationMs < 1) {
    throw new Error('Choose a valid range inside the movement replay.');
  }
  startMs ??= project.PlayheadMs;
  const endMs = startMs + durationMs;
  if (!Number.isSafeInteger(startMs) || startMs < 0 || endMs > MAX_TIME_MS) {
    throw new Error('Choose a valid Director timeline start for this clip.');
  }

  const propertyNames = MOTION_FIELDS.map(field => `object.${targetActorId}.${field}`);
  occupiedTracks(project, propertyNames, startMs, endMs);

  const samples = samplesInRange(replay, inSeconds, outSeconds);
  const origin = samples[0].pose;
  const airborne = captureAirborne(samples, startMs, replay, inSeconds);
  const previousAir = actor.Actor.Airborne ?? [];
  if (previousAir.some(span => span.StartMs <= endMs && span.EndMs > startMs)) {
    throw new Error('The selected actor already has captured jumps within this take.');
  }
  if (airborne.length) actor.Actor.Airborne = [...previousAir, ...airborne].sort((a, b) => a.StartMs - b.StartMs);

  const combat = collectRunnerCombat(replay, inSeconds, outSeconds, startMs, weaponCodes, actor.Actor.Weapon, origin, actor);
  if (combat.equipment.length) {
    const original = actor.Actor.EquipmentChanges ?? [];
    if (original.some(key => key.TimeMs >= startMs && key.TimeMs <= endMs)) {
      throw new Error('The selected actor already changes weapons during this take.');
    }
    const prior = original.filter(key => key.TimeMs < startMs).at(-1) ?? actor.Actor;
    const restore = endMs < MAX_TIME_MS && !original.some(key => key.TimeMs === endMs + 1)
      ? [{ TimeMs: endMs + 1, Weapon: prior.Weapon, ...(prior.Skin && { Skin: prior.Skin }) }] : [];
    actor.Actor.EquipmentChanges = [...original, ...combat.equipment, ...restore].sort((a, b) => a.TimeMs - b.TimeMs);
  }
  if (combat.shots.length) {
    const mergedShots = [...new Set([...(actor.Actor.Shots ?? []), ...combat.shots])].sort((a, b) => a - b);
    if (mergedShots.length > 4000) throw new Error('This actor has too many shots. Trim the take or choose a fresh actor.');
    actor.Actor.Shots = mergedShots;
  }
  if (combat.shotTracers.length) {
    const mergedTracers = [...(actor.Actor.ShotTracers ?? []), ...combat.shotTracers].sort((a, b) => a.TimeMs - b.TimeMs);
    if (mergedTracers.length <= 4000) actor.Actor.ShotTracers = mergedTracers;
  }
  if (combat.actions.length) actor.Actor.Actions = combat.actions;
  if (combat.povEvents.length) actor.Actor.PovEvents = combat.povEvents;

  const trackSamples = downsampleForTrack(samples, RUNNER_TRACK_STEP_MS).map(({ ms, pose }) => {
    const [x, y, z, yaw, pitch] = valuesAt(pose, origin, actor);
    const eyeOffsetCm = ((pose.eyeY ?? (pose.y + (pose.crouched ? 1.02 : 1.62))) - pose.y) * 100;
    return {
      dtMs: ms,
      x,
      y,
      z,
      yaw,
      pitch,
      eyeZ: z + eyeOffsetCm,
      crouch: pose.stanceBlend ?? Number(Boolean(pose.crouched)),
    };
  });
  actor.Actor.Track = encodeActorTrack(startMs, trackSamples, true);

  const mapActorPose = botPose => {
    const [x, y, z, actorYaw, pitch] = valuesAt(botPose, origin, actor);
    return { x, y, z, actorYaw, pitch };
  };
  const botActors = collectBotActors(replay, inSeconds, outSeconds, startMs, mapActorPose, actor.Actor.Agent);
  const boostTeammate = collectBoostTeammate(samples, startMs, actor.Actor.Agent, mapActorPose);
  if (boostTeammate) botActors.push(boostTeammate);
  if (botActors.length) {
    project.SceneObjects = [...(project.SceneObjects ?? []), ...botActors];
  }

  if (exportCamera) {
    project.SelectedActorId = targetActorId;
    const povFeel = buildDirectorPovFeel({ viewmodelMotion, viewmodelFov, viewmodelOffset, leftHand });
    if (povFeel && !project.PovFeel) project.PovFeel = povFeel;
  }
  project.PlayheadMs = startMs;
  project.ActiveTab = exportCamera ? 'player' : 'shot';
  project.WorkArea = { StartMs: startMs, EndMs: endMs };

  const output = JSON.stringify(project, null, 2);
  if (utf8.encode(output).length > MAX_BYTES) {
    throw new Error('The Director project copy exceeds 4 MiB. Trim the take or start with a smaller project.');
  }
  return output;
}
