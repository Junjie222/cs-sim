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
  return Array.from(selected, ([ms, { seconds, priority }]) => ({
    ms, pose: sampleReplay(replay, seconds), priority,
  }));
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
  if (degrees >= -180 && degrees <= 180) return degrees;
  return ((degrees + 180) % 360 + 360) % 360 - 180;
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
  createActor = false, actorName = 'cs-sim Runner', agentCode = 'Wushu', weaponCode = 'AK',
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
    const cameraSamples = motionSamples(samples, Math.min(240, poseLimit));
    const keys = cameraSamples.map(({ ms, pose }) => {
      const [x, y, z, yaw, pitch] = valuesAt(pose, origin, actor);
      const eyeOffsetCm = ((pose.eyeY ?? (pose.y + (pose.crouched ? 1.02 : 1.65))) - pose.y) * 100;
      return {
        Id: makeGuid(),
        TimeMs: startMs + ms,
        X: x,
        Y: y,
        Z: z + eyeOffsetCm,
        Yaw: yaw,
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
      Keys: keys,
      Interpolation: 'Cinematic',
    };
    project.Shots = [...(Array.isArray(project.Shots) ? project.Shots : []), shot];
    project.ActiveShotId = shotId;
  }

  project.PlayheadMs = startMs;
  project.ActiveTab = 'shot';
  project.WorkArea = { StartMs: startMs, EndMs: endMs };
  const output = JSON.stringify(project, null, 2);
  if (utf8.encode(output).length > MAX_BYTES) {
    throw new Error('The Director project copy exceeds 4 MiB. Trim the take or start with a smaller project.');
  }
  return output;
}
