import { replayDuration, sampleReplay } from './replay.mjs';

const FORMAT = 'mvm-cine-project-1';
const MAX_BYTES = 4 * 1024 * 1024;
const MAX_TIME_MS = 86_400_000;
const MAX_KEYS = 1000;
const POSITION_LIMIT = 1_000_000;
const DEG = 180 / Math.PI;
const GUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const MOTION_FIELDS = ['x', 'y', 'z', 'yaw', 'actor-pitch', 'actor-crouch'];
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

export function forStockDirector(text) {
  const project = projectFrom(text);
  if (project.SelectedActorId && project.ActiveTab === 'player') project.ActiveTab = 'shot';
  delete project.SelectedActorId;
  for (const shot of project.Shots ?? []) delete shot.PovActorId;
  for (const object of project.SceneObjects ?? []) {
    if (!object.Actor) continue;
    delete object.Actor.Airborne;
    delete object.Actor.EquipmentChanges;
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
  for (let tick = Math.ceil(start * replay.tickRate); tick < end * replay.tickRate; tick++) {
    const seconds = tick / replay.tickRate;
    const ms = Math.round((seconds - start) * 1000);
    if (ms > 0 && ms < durationMs) {
      selected.set(ms, { seconds, priority: eventTicks.has(tick) });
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
        (!current.pose.grounded && previous.pose.vy > 0 && current.pose.vy <= 0)) {
      previous.priority = true;
      current.priority = true;
    }
  }
  return samples;
}

function spread(samples, count) {
  if (samples.length <= count) return samples;
  return Array.from({ length: count }, (_, index) =>
    samples[Math.floor((index + 0.5) * samples.length / count)]);
}

function motionSamples(samples, limit) {
  if (samples.length <= limit) return samples;
  const middle = samples.slice(1, -1);
  const priority = spread(middle.filter(sample => sample.priority), limit - 2);
  const ordinary = spread(middle.filter(sample => !sample.priority), limit - 2 - priority.length);
  return [samples[0], ...priority, ...ordinary, samples.at(-1)].sort((a, b) => a.ms - b.ms);
}

function angle(degrees) {
  const normalized = degrees >= -180 && degrees <= 180
    ? degrees
    : ((degrees + 180) % 360 + 360) % 360 - 180;
  return normalized === 0 ? 0 : normalized;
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

function captureAirborne(samples, startMs) {
  const spans = [];
  let start;
  let apex;
  let peak;
  for (const { ms, pose } of samples) {
    if (pose.grounded) {
      if (start !== undefined) spans.push({ StartMs: start, ApexMs: apex, EndMs: startMs + ms });
      start = undefined;
    } else {
      if (start === undefined) {
        start = startMs + ms;
        apex = start;
        peak = pose.y;
      } else if (pose.y > peak) {
        apex = startMs + ms;
        peak = pose.y;
      }
    }
  }
  if (start !== undefined) {
    spans.push({ StartMs: start, ApexMs: apex, EndMs: startMs + samples.at(-1).ms + 1 });
  }
  return spans;
}

function capturedEquipment(samples, startMs, replay, weaponCodes, fallback) {
  if (!weaponCodes) return [];
  const changes = [];
  for (const { ms, pose } of samples) {
    if (!Number.isInteger(pose.weapon)) continue;
    const code = weaponCodes[pose.weapon] ?? fallback;
    if (typeof code !== 'string' || !/^[A-Za-z0-9_]{1,64}$/.test(code)) continue;
    const skin = replay.weaponSkins?.[pose.weapon];
    const last = changes.at(-1);
    if (last?.Weapon !== code || last.Skin !== skin) {
      changes.push({ TimeMs: startMs + ms, Weapon: code, ...(skin && { Skin: skin }) });
    }
  }
  return changes;
}

function collectShotTimesMs(replay, inSeconds, outSeconds, startMs) {
  const times = [];
  const startTick = Math.max(0, Math.ceil(inSeconds * replay.tickRate));
  const endTick = Math.min(replay.frames.length - 1, Math.floor(outSeconds * replay.tickRate));
  let lastMs = -1;
  for (let tick = startTick; tick <= endTick; tick += 1) {
    const frame = replay.frames[tick];
    const fired = Boolean(frame?.shot);
    if (fired) {
      const ms = startMs + Math.round((tick / replay.tickRate - inSeconds) * 1000);
      if (ms > lastMs && ms <= MAX_TIME_MS && times.length < 4000) {
        times.push(ms);
        lastMs = ms;
      }
    }
  }
  return times;
}

/**
 * Create a brand-new standalone Director .mvmcine project bound to the current map's .vrf demo,
 * placing the recorded actor and optional POV camera campath at their exact world coordinates on that map.
 */
export function createStandaloneDirectorProject({
  name,
  demoSha256,
  demoPath,
  replay,
  actorName = 'cs-sim Runner',
  agentCode = 'Wushu',
  weaponCode = 'AK',
  weaponCodes,
  exportCamera = true,
  cameraName = 'cs-sim POV',
  cameraFov = 103,
  startMs = 5000,
  inSeconds = 0,
  outSeconds,
  now = new Date(),
}) {
  if (typeof demoSha256 !== 'string' || !/^[0-9a-f]{64}$/.test(demoSha256)) {
    throw new Error('A valid local .vrf demo is required to create a Director project.');
  }
  if (typeof demoPath !== 'string' || !demoPath.trim() || demoPath.length > 1024 || /[\u0000-\u001f]/.test(demoPath)) {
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
  const safeCameraName = sanitizeDirectorName(cameraName, 'cs-sim POV').slice(0, 128);
  const safeAgent = typeof agentCode === 'string' && /^[A-Za-z0-9_]{1,64}$/.test(agentCode) ? agentCode : 'Wushu';
  const safeWeapon = typeof weaponCode === 'string' && /^[A-Za-z0-9_]{1,64}$/.test(weaponCode) ? weaponCode : 'AK';
  const fov = Number.isFinite(cameraFov) ? Math.max(20, Math.min(150, cameraFov)) : 103;

  const samples = samplesInRange(replay, inSeconds, outSeconds);
  const firstSample = samples[0].pose;
  const firstWorld = worldPoseToDirector(firstSample);
  const actorId = makeGuid();
  const airborne = captureAirborne(samples, startMs);
  const equipment = capturedEquipment(samples, startMs, replay, weaponCodes, safeWeapon);
  const shotTimes = collectShotTimesMs(replay, inSeconds, outSeconds, startMs);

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
      Weapon: equipment[0]?.Weapon ?? safeWeapon,
      ...(equipment[0]?.Skin && { Skin: equipment[0].Skin }),
      ...(equipment.length > 1 && { EquipmentChanges: equipment }),
      AimPitch: firstWorld.pitch,
      Crouch: Number(Boolean(firstSample.crouched)),
      Ads: 0,
      ...(airborne.length && { Airborne: airborne }),
      ShotEffects: true,
      ...(shotTimes.length > 0 && { Shots: shotTimes }),
    },
  };

  const propertyNames = MOTION_FIELDS.map(field => `object.${actorId}.${field}`);
  const tracks = propertyNames.map(Property => ({ Property, Keys: [] }));
  const chosenSamples = motionSamples(samples, MAX_KEYS);
  for (const { ms, pose } of chosenSamples) {
    const w = worldPoseToDirector(pose);
    const values = [w.x, w.y, w.z, w.actorYaw, w.pitch];
    for (let i = 0; i < values.length; i += 1) {
      tracks[i].Keys.push({ TimeMs: startMs + ms, Value: [values[i]], Ease: 'linear' });
    }
  }
  const crouchTrack = tracks.at(-1);
  let lastCrouched;
  for (const { ms, pose } of samples) {
    if (pose.crouched === lastCrouched && ms !== durationMs) continue;
    lastCrouched = pose.crouched;
    crouchTrack.Keys.push({ TimeMs: startMs + ms, Value: [Number(Boolean(pose.crouched))], Ease: 'hold' });
  }
  if (crouchTrack.Keys.length > MAX_KEYS) {
    const trimmed = motionSamples(
      crouchTrack.Keys.map(k => ({ ms: k.TimeMs - startMs, key: k, priority: false })),
      MAX_KEYS,
    ).map(item => item.key);
    crouchTrack.Keys = trimmed;
  }

  const shots = [];
  let activeShotId = null;
  if (exportCamera) {
    const shotId = makeGuid();
    const cameraSamples = chosenSamples;
    const keys = cameraSamples.map(({ ms, pose }) => {
      const w = worldPoseToDirector(pose);
      return {
        Id: makeGuid(),
        TimeMs: startMs + ms,
        X: w.x,
        Y: w.y,
        Z: w.eyeZ,
        Yaw: w.cameraYaw,
        Pitch: w.pitch,
        Roll: 0,
        Fov: fov,
        Cut: false,
      };
    });
    shots.push({
      Id: shotId,
      Name: safeCameraName,
      PovActorId: actorId,
      DemoId: demoSha256,
      Keys: keys,
      Interpolation: 'Linear',
    });
    activeShotId = shotId;
  }

  const project = {
    Format: FORMAT,
    Name: projectName,
    CreatedUtc: timestamp,
    ModifiedUtc: timestamp,
    Demo: {
      Sha256: demoSha256,
      PathHint: demoPath,
    },
    Shots: shots,
    ActiveShotId: activeShotId,
    PlayheadMs: startMs,
    ActiveTab: exportCamera ? 'player' : 'shot',
    ...(exportCamera && { SelectedActorId: actorId }),
    SelectedPlayer: -1,
    PlayerCameraFov: 103,
    ShotCameraFov: fov,
    WorkArea: { StartMs: startMs, EndMs: endMs },
    ViewportMode: 0,
    Audio: null,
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
    Composition: null,
    Weather: null,
    SceneKeys: tracks,
    SceneObjects: [actor],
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
  exportCamera = false, cameraName = 'cs-sim POV', cameraFov = 78,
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
  const originals = occupiedTracks(project, propertyNames, startMs, endMs);
  const remaining = name => MAX_KEYS - (originals.get(name)?.Keys.length ?? 0);
  const poseLimit = Math.min(...propertyNames.slice(0, -1).map(remaining));
  if (poseLimit < 2) throw new Error('The motion tracks are full. Choose an actor with fewer keys.');

  const samples = samplesInRange(replay, inSeconds, outSeconds);
  const origin = samples[0].pose;
  const airborne = captureAirborne(samples, startMs);
  const previousAir = actor.Actor.Airborne ?? [];
  if (previousAir.some(span => span.StartMs <= endMs && span.EndMs > startMs)) {
    throw new Error('The selected actor already has captured jumps within this take.');
  }
  if (airborne.length) actor.Actor.Airborne = [...previousAir, ...airborne].sort((a, b) => a.StartMs - b.StartMs);
  const equipment = capturedEquipment(samples, startMs, replay, weaponCodes, actor.Actor.Weapon);
  if (equipment.length) {
    const original = actor.Actor.EquipmentChanges ?? [];
    if (original.some(key => key.TimeMs >= startMs && key.TimeMs <= endMs)) throw new Error('The selected actor already changes weapons during this take.');
    const prior = original.filter(key => key.TimeMs < startMs).at(-1) ?? actor.Actor;
    const restore = endMs < MAX_TIME_MS && !original.some(key => key.TimeMs === endMs + 1)
      ? [{ TimeMs: endMs + 1, Weapon: prior.Weapon, ...(prior.Skin && { Skin: prior.Skin }) }] : [];
    actor.Actor.EquipmentChanges = [...original, ...equipment, ...restore].sort((a, b) => a.TimeMs - b.TimeMs);
  }
  const shotTimes = collectShotTimesMs(replay, inSeconds, outSeconds, startMs);
  if (shotTimes.length) {
    const shots = [...new Set([...(actor.Actor.Shots ?? []), ...shotTimes])].sort((a, b) => a - b);
    if (shots.length > 4000) throw new Error('This actor has too many shots. Trim the take or choose a fresh actor.');
    actor.Actor.Shots = shots;
  }
  const tracks = propertyNames.map(Property => ({ Property, Keys: [] }));
  const chosenSamples = motionSamples(samples, poseLimit);
  for (const { ms, pose } of chosenSamples) {
    valuesAt(pose, origin, actor).forEach((value, index) => {
      tracks[index].Keys.push({ TimeMs: startMs + ms, Value: [value], Ease: 'linear' });
    });
  }
  const crouch = tracks.at(-1);
  let lastCrouched;
  for (const { ms, pose } of samples) {
    if (pose.crouched === lastCrouched && ms !== durationMs) continue;
    lastCrouched = pose.crouched;
    crouch.Keys.push({ TimeMs: startMs + ms, Value: [Number(pose.crouched)], Ease: 'hold' });
  }
  if (crouch.Keys.length > remaining(crouch.Property)) {
    throw new Error('The capture has too many crouch changes for this actor. Trim the take or choose a fresh actor.');
  }

  const additions = new Map(tracks.map(track => [track.Property, track]));
  project.SceneKeys = (project.SceneKeys ?? []).map(track => {
    const added = additions.get(track?.Property);
    if (!added) return track;
    additions.delete(track.Property);
    return { ...track, Keys: [...track.Keys, ...added.Keys].sort((a, b) => a.TimeMs - b.TimeMs) };
  });
  project.SceneKeys.push(...additions.values());

  if (exportCamera) {
    const shotId = makeGuid();
    const fov = Number.isFinite(cameraFov) ? Math.max(40, Math.min(120, cameraFov)) : 78;
    const cameraSamples = chosenSamples;
    const keys = cameraSamples.map(({ ms, pose }) => {
      const [x, y, z, yaw, pitch] = valuesAt(pose, origin, actor);
      const eyeOffsetCm = ((pose.eyeY ?? (pose.y + (pose.crouched ? 1.02 : 1.65))) - pose.y) * 100;
      return {
        Id: makeGuid(),
        TimeMs: startMs + ms,
        X: x,
        Y: y,
        Z: z + eyeOffsetCm,
        Yaw: angle(90 - yaw),
        Pitch: pitch,
        Roll: 0,
        Fov: fov,
        Cut: false,
      };
    });
    const shot = {
      Id: shotId,
      Name: typeof cameraName === 'string' && cameraName.trim() ? cameraName.trim().slice(0, 64) : 'cs-sim POV',
      DemoId: project.Demo.Sha256,
      PovActorId: targetActorId,
      Keys: keys,
      Interpolation: 'Linear',
    };
    project.Shots = [...(Array.isArray(project.Shots) ? project.Shots : []), shot];
    project.ActiveShotId = shotId;
    project.SelectedActorId = targetActorId;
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
