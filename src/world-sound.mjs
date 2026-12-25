// Sound of the world around the camera: the bots' guns and feet, bullets hitting walls and people, grenades, fire and the
// bomb. The samples, levels, falloff curves and wall muffling are Counter-Strike 2's own (assets/audio/world, made by
// tools/cs2/extract-world-audio.py). What happens comes from the take events (world-sound-cues.mjs), so live play, review
// and export sound alike. The recorded player's own gun and feet keep their engines (sfx.mjs, step-sounds.mjs) while the
// camera is at his eyes, and are placed in the world here when it is not.
import { reversedBuffer, reversePlay } from './back-sound.mjs';
import { grenadeSound } from './world-sound-cues.mjs';

export const SOUND_GROUPS = Object.freeze(['weapons', 'steps', 'impacts', 'utility', 'ui']);
export const SPATIAL_MODES = Object.freeze(['stereo', 'hrtf']);
export const SLOW_SOUND_MODES = Object.freeze(['pitch', 'natural', 'mute']);

const MAX_VOICES = 48;
const SILENT = 0.004;            // below this a sound is not worth a voice
const LATE = 0.12;               // a sample still decoding when it was needed may start this much late, else it is skipped
const CLIP_BUDGET = 32 * 1024 * 1024;
const RAYS_PER_FRAME = 8;        // each wall check is up to three rays through the map's collision
const WALL_MEMORY = 0.25;        // seconds a wall check holds for the same source
const FADE = 0.1;                // the game fades a sound that is cut off over this long
const LISTENER_STEP = 1 / 30;    // how often an export places the listener
const MIX_SLICE = 0.5;           // seconds of an export whose sounds are built at a time
const OPEN_HZ = 20000, MUFFLED_HZ = 700;
const EAR_PARAMS = Object.freeze(['positionX', 'positionY', 'positionZ', 'forwardX', 'forwardY', 'forwardZ', 'upX', 'upY', 'upZ']);
// The guns' samples at the level the player's own gun plays them (0.78 for an event of volume 1.1).
const LEVEL = 0.7;
const MISS_RADIUS = 3;           // metres: a bullet this close to the ears is heard passing
// Which voice gives way when there are too many: the quietest, counting some kinds for more than others.
const WEIGHT = Object.freeze({ ui: 4, blast: 4, gun: 2, hit: 2, step: 1.6, utility: 1.5, miss: 1.2, impact: 0.7, far: 0.6 });
// Reloads, draws and scope clicks heard from outside: full to 10 m, gone by 28 m (the falloff of the game's gear sounds).
const GEAR_CURVE = Object.freeze([[10.08, 1, 0, 0], [28.12, 0, 0, 0]]);

const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
const frac = value => value - Math.floor(value);

/** The game's level at a distance: cubic Hermite through [metres, level, slope in, slope out] points, flat past both ends. */
export function attenuationAt(curve, metres) {
  if (!curve?.length) return 1;
  const last = curve.length - 1;
  if (metres <= curve[0][0]) return curve[0][1];
  if (metres >= curve[last][0]) return curve[last][1];
  let i = 1;
  while (curve[i][0] < metres) i++;
  const from = curve[i - 1], to = curve[i];
  const width = to[0] - from[0];
  const t = (metres - from[0]) / width, t2 = t * t, t3 = t2 * t;
  const level = (2 * t3 - 3 * t2 + 1) * from[1] + (t3 - 2 * t2 + t) * width * from[3] +
    (3 * t2 - 2 * t3) * to[1] + (t3 - t2) * width * to[2];
  return clamp(level, 0, Math.max(from[1], to[1]));
}

/** The highest frequency and the level that pass `blocked` (0 to 1) wall for an event of this occlusion intensity. */
export function muffle(blocked, intensity) {
  const share = clamp(blocked * intensity, 0, 1);
  return { gain: 1 - 0.6 * share, cutoff: OPEN_HZ * (MUFFLED_HZ / OPEN_HZ) ** share };
}

const LIFT = 1;                  // metres: a sound just behind a box still comes over it
const ray = [0, 0, 0];
function castBetween(cast, from, x, y, z, stop) {
  const dx = x - from[0], dy = y - from[1], dz = z - from[2];
  const length = Math.hypot(dx, dy, dz);
  if (length <= stop) return null;
  ray[0] = dx / length; ray[1] = dy / length; ray[2] = dz / length;
  return cast(from, ray, length - stop);
}
/**
 * How much wall is between the listener and a sound: 0 open, 0.5 a thin wall, 1 a thick one. `cast` is the map's
 * first-hit ray (worldCast in match.mjs). An open wall costs one ray, a closed one three.
 */
export function wallBetween(cast, listener, source) {
  const distance = Math.hypot(source[0] - listener[0], source[1] - listener[1], source[2] - listener[2]);
  if (distance < 0.6) return 0;
  // An impact sits on its wall, so the ray stops short of it.
  const near = castBetween(cast, listener, source[0], source[1], source[2], 0.25);
  if (!near) return 0;
  const far = castBetween(cast, source, listener[0], listener[1], listener[2], 0.25);
  const thickness = far ? Math.max(0, distance - near.distance - far.distance) : 0.7;
  const blocked = 0.5 + 0.5 * Math.min(1, thickness / 1.2);
  return castBetween(cast, listener, source[0], source[1] + LIFT, source[2], 0.25) ? blocked : blocked * 0.5;
}

/** The rate a sound plays at in a clip running at `speed`, or 0 for silence. 'pitch' is what the app always did. */
export function slowSoundRate(mode, speed) {
  const rate = Number.isFinite(speed) ? clamp(speed, 0.05, 4) : 1;
  if (mode === 'natural') return 1;
  return mode === 'mute' && rate < 0.999 ? 0 : rate;
}

/** Which of `count` samples the `index`th sound of a bank plays: never the same one twice running, and the same on every render. */
export function variantAt(index, count) {
  if (count <= 1) return 0;
  const at = i => Math.floor(frac(Math.sin(i * 12.9898 + 4.1) * 43758.5453) * count);
  const pick = at(index);
  return index > 0 && pick === at(index - 1) ? (pick + 1 + index % (count - 1)) % count : pick;
}

/** The slot a new voice takes: a free one, or the least important voice's when it matters less than the new one. -1 for none. */
export function pickVoice(voices, score, limit = MAX_VOICES) {
  if (voices.length < limit) return voices.length;
  let weakest = -1, least = score;
  for (let i = 0; i < voices.length; i++) if (voices[i].score < least) { least = voices[i].score; weakest = i; }
  return weakest;
}

/** The part of a sound that is not panned because it is this close: a shot next to you is all around you (CS2's unfiltered stereo). */
export const nearShare = (group, metres) => (group === 'weapons' ? clamp((7.6 - metres) / 6.7, 0, 1) : clamp((1.5 - metres) / 0.5, 0, 1));

/** Where the camera of a frame hears from: its own place for the free and path cameras, else the player's ears. */
export function listenerFor(pose, mode, out = {}) {
  const override = mode === 'free' ? pose.cameraOverride : undefined;
  out.firstPerson = !override;
  out.x = override ? override.x : pose.x;
  out.y = override ? override.y : pose.eyeY ?? pose.y + (pose.crouched ? 1.18 : 1.62);
  out.z = override ? override.z : pose.z;
  out.yaw = (override ?? pose).yaw ?? 0;
  out.pitch = (override ?? pose).pitch ?? 0;
  out.roll = override?.roll ?? 0;
  return out;
}

/** The camera's forward and up vectors, as Web Audio wants them: six numbers into `out`. */
export function listenerAxes({ yaw, pitch, roll }, out = new Float32Array(6)) {
  const sy = Math.sin(yaw), cy = Math.cos(yaw), sp = Math.sin(pitch), cp = Math.cos(pitch), sr = Math.sin(roll), cr = Math.cos(roll);
  out[0] = -sy * cp; out[1] = sp; out[2] = -cy * cp;
  out[3] = cr * sy * sp - sr * cy; out[4] = cr * cp; out[5] = cr * cy * sp + sr * sy;
  return out;
}

// The CS2 fire event of each weapon by its Counter-Strike name (weaponFor(map, slot).cs2).
const GUN_EVENTS = Object.freeze({
  'AK-47': 'AK47', AUG: 'AUG', AWP: 'AWP', 'PP-Bizon': 'bizon', 'CZ75-Auto': 'CZ75A', 'Desert Eagle': 'DEagle', 'Dual Berettas': 'ELITE',
  FAMAS: 'FAMAS', 'Five-SeveN': 'FiveSeven', G3SG1: 'G3SG1', 'Galil AR': 'GalilAR', 'Glock-18': 'Glock', P2000: 'hkp2000', M249: 'M249',
  M4A4: 'M4A4', 'MAC-10': 'MAC10', 'MAG-7': 'Mag7', 'MP5-SD': 'MP5', MP7: 'MP7', MP9: 'MP9', Negev: 'Negev', Nova: 'Nova', P250: 'P250',
  P90: 'P90', 'R8 Revolver': 'Revolver', 'Sawed-Off': 'Sawedoff', 'SCAR-20': 'SCAR20', 'SG 553': 'sg556', 'SSG 08': 'SSG08', 'Tec-9': 'tec9',
  'UMP-45': 'UMP45', XM1014: 'XM1014', 'Zeus x27': 'Taser',
});
const QUIET_GUNS = Object.freeze({ 'USP-S': 'Weapon_USP.SilencedShot', 'M4A1-S': 'Weapon_M4A1.Silenced' });
const LOUD_GUNS = Object.freeze({ 'USP-S': 'Weapon_USP.Single', 'M4A1-S': 'Weapon_M4A1.Single' });
/** The CS2 sound event of a gun's shot, or null for a gun that is not a Counter-Strike one. */
export function gunSoundEvent(cs2Name, unsilenced = false) {
  if (Object.hasOwn(QUIET_GUNS, cs2Name ?? '')) return unsilenced ? LOUD_GUNS[cs2Name] : QUIET_GUNS[cs2Name];
  return Object.hasOwn(GUN_EVENTS, cs2Name ?? '') ? `Weapon_${GUN_EVENTS[cs2Name]}.Single` : null;
}
// Slower than sound: the silenced guns and the .45s.
const SUBSONIC = new Set(['USP-S', 'M4A1-S', 'MP5-SD', 'UMP-45']);

/** Where a bullet passes closest to the ears: { pos, distance }, or null when it does not go past them. */
export function bulletPass(from, to, listener) {
  const dx = to[0] - from[0], dy = to[1] - from[1], dz = to[2] - from[2];
  const length = Math.hypot(dx, dy, dz);
  if (length < 0.5) return null;
  const along = ((listener.x - from[0]) * dx + (listener.y - from[1]) * dy + (listener.z - from[2]) * dz) / length;
  // Not from a muzzle at the ear, and not a bullet that stopped before it got here.
  if (along < 2 || along > length - 0.3) return null;
  const pos = [from[0] + dx * along / length, from[1] + dy * along / length, from[2] + dz * along / length];
  const distance = Math.hypot(pos[0] - listener.x, pos[1] - listener.y, pos[2] - listener.z);
  return distance < MISS_RADIUS ? { pos, distance } : null;
}

/** How much of a sound at `metres` is not panned. A `placed` one always comes from its spot, also right in front of you. */
const unpanned = (plan, metres) => (plan.pos && !plan.placed ? nearShare(plan.group, metres) : 0);

/**
 * The falloff of a headshot for who fired it: as close by as for anybody else, but where the game's own curve dies out at 27 m it
 * goes on getting quieter with the distance, so that a long shot is still heard, faint and from where it landed.
 */
export function headshotCurve(curve) {
  const last = curve?.findLastIndex(([metres, level]) => metres > 0 && level > 0) ?? -1;
  if (last < 0) return curve;
  const [from, level, slope] = curve[last];
  const at = metres => [metres, level * from / metres, -level * from / metres ** 2, -level * from / metres ** 2];
  return [...curve.slice(0, last), [from, level, slope, at(from)[3]], ...[2, 4, 8, 16].map(times => at(from * times))];
}

const HIT_NAMES = new Map();
/** The game's sound event for a bullet in somebody, as the shooter, the one hit or anybody else hears it. */
export function hitSoundEvent({ zone, armored, killed }, who) {
  const key = `${zone}${armored ? 1 : 0}${killed ? 1 : 0}${who}`;
  let name = HIT_NAMES.get(key);
  if (!name) HIT_NAMES.set(key, name = `Player.${killed ? 'Death' : 'Damage'}${zone === 'head' ? 'HeadShot' : 'Body'}${armored ? 'Armor' : ''}.${who}`);
  return name;
}

/**
 * What a cue plays for this listener: a list of single sounds, each { file | clip, pos (null for no place), gain, rate,
 * delay, curve, occlusion, group, weight, key, limit, loop, placed }. `clip` stands for a sample another engine owns: { step } or
 * { weapon } cues for step-sounds.mjs and sfx.mjs. Pure, so a test and an export get exactly what live play gets.
 * `isGrenade(slot)` says whether a slot throws, and `ownThrow(slot)` whether sfx.mjs has the sound of that throw.
 */
export function planCue(table, cue, listener, { cs2Name = () => null, stepsOn = true, isGrenade = () => false, ownThrow = () => false } = {}) {
  const plans = [];
  const events = table?.events ?? {};
  function add(name, pos, { index = 0, weight = WEIGHT.utility, key = null, gain = 1, delay = 0, level = LEVEL, loop, depth = 0, placed = false, falloff = curve => curve } = {}) {
    const row = events[name];
    if (!row) return;
    const roll = frac((index + 1) * 0.618034), other = frac((index + 1) * 0.754878);
    const later = delay + (row.delay ?? 0);
    if (row.files.length) {
      const [low, high] = row.pitchRandom ?? [0, 0], [quiet, loud] = row.volumeRandom ?? [0, 0];
      plans.push({ file: row.files[variantAt(index, row.files.length)], pos: row.flat ? null : pos,
        gain: gain * level * Math.max(0, row.volume + quiet + (loud - quiet) * other), rate: Math.max(0.1, (row.pitch ?? 1) + low + (high - low) * roll),
        delay: later, curve: falloff(row.curve ?? null), placed, occlusion: row.occlusion ?? 0, group: row.group, weight, limit: row.limit ?? 0,
        key: row.limit && key !== null ? `${key}|${name}` : null, loop: loop ?? Boolean(row.loop) });
    }
    if (row.children && depth < 3) {
      for (const child of row.children) add(child, pos, { index, weight: /Distant$/.test(child) ? weight * WEIGHT.far : weight, key, gain, delay: later, level, depth: depth + 1, placed, falloff });
    }
  }
  // A shot: the gun's own event, or a sample from the weapon engine with a rifle's falloff.
  function gun(slot, pos, index, actor, action = 'fire') {
    const name = gunSoundEvent(cs2Name(slot), action === 'secondary');
    const options = { index, weight: WEIGHT.gun, key: actor };
    if (name && events[name]) { add(name, pos, options); return; }
    const row = events['Weapon_AK47.Single'];
    plans.push({ clip: { weapon: { action, slot: slot ?? 0, index } }, pos, gain: 1, rate: 1, delay: 0, curve: row?.curve ?? null, occlusion: row?.occlusion ?? 0,
      group: 'weapons', weight: WEIGHT.gun, limit: 0, key: null, loop: false });
  }
  function step({ kind, surface, gain, index }, pos) {
    if (!stepsOn) return;
    const row = events[kind === 'land' ? 'Land' : kind === 'ladder' ? 'Ladder' : 'Step'];
    plans.push({ clip: { step: { kind, surface, gain: 1, index } }, pos, gain: gain * (row?.volume ?? 1), rate: 1, delay: 0, curve: row?.curve ?? null,
      occlusion: row?.occlusion ?? 0, group: 'steps', weight: WEIGHT.step, limit: 0, key: null, loop: false });
  }

  const own = cue.actor === undefined || cue.actor === -1;
  if (!cue.world) {
    // The recorded player's own sounds, heard from outside.
    if (cue.kind !== undefined) step(cue, cue.pos);
    // The `throw` event is a throw's sound out here, and sfx.mjs is in first person: one of the two.
    else if (cue.action === 'fire' && isGrenade(cue.slot)) return plans;
    else if (cue.action === 'fire' || cue.action === 'secondary') gun(cue.slot, cue.pos, cue.index, -1, cue.action);
    else {
      plans.push({ clip: { weapon: cue }, pos: cue.pos, gain: 0.6, rate: 1, delay: 0, curve: GEAR_CURVE, occlusion: 0.4, group: 'weapons', weight: WEIGHT.step,
        limit: 0, key: null, loop: false });
    }
  } else if (cue.what === 'gun') {
    gun(cue.slot, cue.pos, cue.index, cue.actor);
    const pass = cue.to && !(own && listener.firstPerson) ? bulletPass(cue.pos, cue.to, listener) : null;
    if (pass) {
      add(SUBSONIC.has(cs2Name(cue.slot)) ? 'BulletBy.Subsonic' : 'BulletBy.Supersonic.Crack', pass.pos,
        { index: cue.index, weight: WEIGHT.miss, key: 'miss', gain: 1 - pass.distance / MISS_RADIUS });
    }
  } else if (cue.what === 'step') step(cue, cue.pos);
  else if (cue.what === 'hit') {
    const mine = listener.firstPerson && cue.by === -1, head = cue.zone === 'head';
    // The game gives the shooter a headshot sound that hardly fades with distance or behind walls, as if it were at his own
    // ear. Here a headshot is heard at the head it hit, by everybody but the one who took it.
    const who = listener.firstPerson && own ? 'Victim' : mine && !head ? 'AttackerFeedback' : 'Onlooker';
    add(hitSoundEvent(cue, who), who === 'Victim' ? null : cue.pos, { index: cue.index, weight: WEIGHT.hit, key: `hit${cue.actor}`,
      placed: head, ...(mine && head && { falloff: headshotCurve }) });
  } else if (cue.what === 'loop') add(cue.name, cue.pos, { index: cue.index, key: `loop${cue.id}` });
  else if (cue.inHead) { if (listener.firstPerson) add(cue.name, null, { index: cue.index, weight: WEIGHT.ui }); }
  else if (cue.thrown === undefined || !listener.firstPerson || !ownThrow(cue.thrown)) {
    const impact = cue.name.endsWith('.BulletImpact') || cue.name.startsWith('FX_');
    add(cue.name, cue.pos, { index: cue.index, key: cue.actor ?? -1, gain: cue.gain ?? 1,
      weight: impact ? WEIGHT.impact : /Explode$/.test(cue.name) ? WEIGHT.blast : WEIGHT.utility });
  }
  return plans;
}

/** Decoded samples, loaded when first needed; past `budget` bytes the ones unused longest are dropped. */
export function createClipStore({ load, budget = CLIP_BUDGET } = {}) {
  const clips = new Map();       // file -> AudioBuffer, least recently used first
  const loading = new Map();
  let bytes = 0;
  const size = buffer => buffer.length * buffer.numberOfChannels * 4;
  return {
    get bytes() { return bytes; },
    get count() { return clips.size; },
    get(file) {
      const buffer = clips.get(file);
      if (!buffer) return null;
      clips.delete(file);
      clips.set(file, buffer);
      return buffer;
    },
    load(file) {
      if (clips.has(file)) return Promise.resolve(clips.get(file));
      if (!loading.has(file)) {
        loading.set(file, Promise.resolve().then(() => load(file)).then(buffer => {
          if (!buffer) return null;
          clips.set(file, buffer);
          bytes += size(buffer);
          for (const [name, old] of clips) {
            if (bytes <= budget || name === file) break;
            clips.delete(name);
            bytes -= size(old);
          }
          return buffer;
        }).catch(() => null).finally(() => loading.delete(file)));
      }
      return loading.get(file);
    },
    clear() { clips.clear(); bytes = 0; },
  };
}

/** Builds one sound's nodes: source, level, wall filter and panner. `near` is the unpanned share. */
function buildVoice(context, output, buffer, plan, { gain, rate, cutoff, near, model }) {
  const source = context.createBufferSource();
  source.buffer = buffer;
  source.playbackRate.value = rate;
  source.loop = plan.loop;
  const level = context.createGain();
  level.gain.value = gain;
  source.connect(level);
  if (!plan.pos) { level.connect(output); return { source, level, filter: null }; }
  let filter = null, tail = level;
  if (cutoff < OPEN_HZ * 0.95 || plan.loop) {
    filter = context.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = cutoff;
    filter.Q.value = 0.4;
    level.connect(filter);
    tail = filter;
  }
  if (near > 0.01) {
    const direct = context.createGain();
    direct.gain.value = near * Math.SQRT1_2;
    tail.connect(direct).connect(output);
    const rest = context.createGain();
    rest.gain.value = 1 - near;
    tail = tail.connect(rest);
  }
  const panner = context.createPanner();
  panner.panningModel = model;
  // The level follows the game's curve, not the panner's.
  panner.distanceModel = 'linear';
  panner.rolloffFactor = 0;
  panner.positionX.value = plan.pos[0];
  panner.positionY.value = plan.pos[1];
  panner.positionZ.value = plan.pos[2];
  tail.connect(panner).connect(output);
  return { source, level, filter };
}

function limiterFor(context) {
  const limiter = context.createDynamicsCompressor();
  limiter.threshold.value = -6;
  limiter.knee.value = 4;
  limiter.ratio.value = 12;
  limiter.attack.value = 0.002;
  limiter.release.value = 0.12;
  return limiter;
}

/**
 * The engine. `steps` and `sfx` own the footstep and weapon samples; `weapon(slot)` is the weapon a slot holds on this
 * map; `cast()` is the map's ray (or null) and `table`/`loadClip` are for tests.
 */
export function createWorldSound({ base = 'assets/audio/world', steps = null, sfx = null, weapon = () => null, cast = () => null, table: givenTable = null,
  loadClip = null } = {}) {
  let table = givenTable;
  let tableLoad = null;
  let context = null, buses = null;
  let enabled = true, volume = 0.55, model = 'equalpower', slowMode = 'pitch';
  const groups = Object.fromEntries(SOUND_GROUPS.map(group => [group, 1]));
  const listener = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0, firstPerson: true };
  const ears = [0, 0, 0];
  const axes = new Float32Array(6);
  const placed = new Float64Array(6).fill(NaN);
  const voices = [];
  const loops = new Map();       // loop cue -> { voice, retry }: without a voice it is tried again at `retry`
  const walls = new Map();       // source -> { x, y, z, blocked, at }
  const liveLoops = [], ahead = [];
  const own = { cs2Name: slot => weapon(slot ?? 0)?.cs2 ?? null, stepsOn: true, isGrenade: slot => weapon(slot)?.category === 'Grenade',
    ownThrow: slot => Boolean(sfx?.has('fire', weapon(slot), slot)) };
  let rays = RAYS_PER_FRAME;

  const audible = () => enabled && volume > 0.001;
  function audio() {
    if (context) return context;
    const AudioCtx = globalThis.AudioContext ?? globalThis.webkitAudioContext;
    if (!AudioCtx) return null;
    try { context = new AudioCtx(); } catch { return null; }
    const limiter = limiterFor(context);
    limiter.connect(context.destination);
    buses = {};
    for (const group of SOUND_GROUPS) {
      buses[group] = context.createGain();
      buses[group].connect(limiter);
    }
    setBuses();
    return context;
  }
  function setBuses() {
    if (buses) for (const group of SOUND_GROUPS) buses[group].gain.value = volume * groups[group];
  }
  const store = createClipStore({ load: async file => {
    if (loadClip) return loadClip(table.files[file]);
    const response = await fetch(`${base}/${table.files[file]}`);
    return response.ok ? audio()?.decodeAudioData(await response.arrayBuffer()) : null;
  } });
  function ready() {
    if (table) return true;
    tableLoad ??= fetch(`${base}/index.json`).then(response => (response.ok ? response.json() : null)).then(value => {
      if (value?.version === 1) table = value;
    }).catch(() => { /* no world sounds are installed: the player's own still play */ });
    return false;
  }
  /** A plan's sample: { buffer, gain, rate }, or null while it is not decoded. */
  function clipOf(plan) {
    if (plan.file !== undefined) { const buffer = store.get(plan.file); return buffer && { buffer, gain: 1, rate: 1 }; }
    return plan.clip.step ? steps?.clipFor(plan.clip.step) ?? null : sfx?.clipForCue(plan.clip.weapon, weapon(plan.clip.weapon.slot)) ?? null;
  }
  function loadClipOf(plan) {
    if (plan.file !== undefined) return store.load(plan.file);
    if (plan.clip.step) return steps?.load([plan.clip.step]);
    return sfx?.loadCueClips([plan.clip.weapon], weapon);
  }
  const distanceTo = pos => Math.hypot(pos[0] - listener.x, pos[1] - listener.y, pos[2] - listener.z);

  // How walled off a source is, or null when this frame has no rays left to find out. Steps and shots of one bot come from
  // nearly the same place, so an answer holds a while.
  function blockedAt(pos, now) {
    const key = `${Math.round(pos[0])},${Math.round(pos[1] / 2)},${Math.round(pos[2])}`;
    const known = walls.get(key);
    if (known && now - known.at < WALL_MEMORY) return known.blocked;
    if (rays <= 0) return known?.blocked ?? null;
    const trace = cast();
    if (!trace) return 0;
    rays -= 1;
    const blocked = wallBetween(trace, ears, pos);
    if (blocked > 0) rays -= 1;
    if (walls.size > 256) walls.clear();
    walls.set(key, { blocked, at: now });
    return blocked;
  }

  function release(voice, fade = FADE) {
    const now = context.currentTime;
    voice.level.gain.setTargetAtTime(0, now, fade / 4);
    try { voice.source.stop(now + fade); } catch { /* it ended by itself */ }
    voice.score = -1;
    voice.key = null;
  }

  // `back` ({ row, now }) plays it reversed, up to where its cue is reached (back-sound.mjs); `given` is a sample of the caller's own.
  function start(plan, rate, asked, back = null, given = null) {
    const distance = plan.pos ? distanceTo(plan.pos) : 0;
    const bare = plan.gain * attenuationAt(plan.curve, distance);
    if (bare * volume * groups[plan.group] < SILENT) return null;
    const now = context.currentTime;
    const clip = given ?? clipOf(plan);
    if (!clip?.buffer) {
      if (back) void loadClipOf(plan);
      else if (asked === undefined) {
        const at = performance.now();
        void Promise.resolve(loadClipOf(plan)).then(() => {
          if (performance.now() - at < LATE * 1000 && !plan.loop && audible()) start(plan, rate, at);
        });
      }
      return null;
    }
    const turned = back && reversePlay(back.row, { seconds: clip.buffer.duration, rate: rate * plan.rate * (clip.rate ?? 1), delay: plan.delay / rate });
    if (back && !(turned?.stop > back.now)) return null;
    // One that has to wait for its rays starts half muffled and is put right by the next frames.
    const blocked = plan.pos && plan.occlusion > 0 ? blockedAt(plan.pos, now) : 0;
    const wall = muffle(blocked ?? 0.5, plan.occlusion);
    const gain = bare * wall.gain * (clip.gain ?? 1);
    const score = gain * plan.weight;
    if (plan.key) {
      // The game lets one source play an event only so many times at once: the oldest gives way.
      let same = 0, oldest = null;
      for (const voice of voices) if (voice.key === plan.key) { same++; oldest ??= voice; }
      if (same >= plan.limit && oldest) release(oldest);
    }
    const at = pickVoice(voices, score);
    if (at < 0) return null;
    if (at < voices.length) { release(voices[at], 0.02); voices.splice(at, 1); }
    const nodes = buildVoice(context, buses[plan.group], turned ? reversedBuffer(clip.buffer) : clip.buffer, plan, { gain, rate: rate * plan.rate * (clip.rate ?? 1), cutoff: wall.cutoff,
      near: unpanned(plan, distance), model });
    const voice = { ...nodes, plan, key: plan.key, score, gain, clipGain: clip.gain ?? 1, wall: wall.gain, checked: blocked === null ? -Infinity : now, rate, pitch: plan.rate * (clip.rate ?? 1), back: Boolean(back) };
    voices.push(voice);
    nodes.source.onended = () => {
      const index = voices.indexOf(voice);
      if (index >= 0) voices.splice(index, 1);
      nodes.level.disconnect();
    };
    if (turned) {
      const late = Math.max(0, back.now - turned.begin);
      nodes.source.start(now + Math.max(0, turned.begin - back.now), turned.skip + late * rate * voice.pitch);
      nodes.source.stop(now + turned.stop - back.now);
    } else nodes.source.start(now + plan.delay / rate);
    return voice;
  }

  function play(cue, speed = 1) {
    if (cue.what === 'loop' || !audible() || !ready() || !audio()) return;
    const rate = slowSoundRate(slowMode, speed);
    if (!rate) return;
    if (context.state === 'suspended') context.resume().catch(() => {});
    for (const plan of planCue(table, cue, listener, own)) start(plan, rate);
  }

  /** Plays the sounds of a row the take runs backwards through; `given` ({ clip, group }) is one of the player's own, heard in his head. */
  function playBack(row, now, given = null) {
    if (row.cue.what === 'loop' || !audible() || !ready() || !audio()) return;
    const rate = slowSoundRate(slowMode, row.speed);
    if (!rate) return;
    if (context.state === 'suspended') context.resume().catch(() => {});
    const back = { row, now };
    if (given) start({ group: given.group, gain: 1, rate: 1, delay: 0, weight: WEIGHT.utility, limit: 0, occlusion: 0, loop: false }, rate, undefined, back, given.clip);
    else for (const plan of planCue(table, row.cue, listener, own)) if (!plan.loop) start(plan, rate, undefined, back);
  }

  // Fires and other lasting sounds follow the clock, so a scrub into the middle of one hears it.
  function runLoops(active, time, sounding, rate) {
    for (const [cue, { voice }] of loops) {
      // One that lasts follows a speed that eases, and starts afresh only when it runs at a clearly different one.
      if (sounding && rate && time >= cue.t && time < cue.until && (!voice || Math.abs(voice.rate / rate - 1) < 0.5) && active.includes(cue)) {
        if (voice && voice.rate !== rate) {
          voice.source.playbackRate?.setTargetAtTime?.(rate * voice.pitch, context.currentTime, 0.03);
          voice.rate = rate;
        }
        continue;
      }
      if (voice) release(voice);
      loops.delete(cue);
    }
    if (!sounding || !rate) return;
    const now = context.currentTime;
    for (const cue of active) {
      if (time < cue.t || time >= cue.until) continue;
      let row = loops.get(cue);
      if (!row) loops.set(cue, row = { voice: null, retry: 0 });
      if (row.voice?.score < 0) row.voice = null; // it gave way to something louder
      if (row.voice || now < row.retry) continue;
      row.retry = now + WALL_MEMORY;
      const [plan] = planCue(table, cue, listener, own);
      if (plan && !store.get(plan.file)) void store.load(plan.file);
      else if (plan) row.voice = start({ ...plan, loop: true }, rate);
    }
  }

  return {
    get voices() { return voices.length; },
    stats: () => ({ voices: voices.length, clips: store.count, clipBytes: store.bytes, table: Boolean(table), state: context?.state ?? 'none' }),
    /** Volumes (0 to 1), `spatial` ('stereo' or 'hrtf') and `slow` ('pitch', 'natural' or 'mute'). */
    setConfig(next = {}) {
      if (typeof next.enabled === 'boolean') enabled = next.enabled;
      if (Number.isFinite(next.volume)) volume = clamp(next.volume, 0, 1);
      if (typeof next.steps === 'boolean') own.stepsOn = next.steps;
      if (SPATIAL_MODES.includes(next.spatial)) model = next.spatial === 'hrtf' ? 'HRTF' : 'equalpower';
      if (SLOW_SOUND_MODES.includes(next.slow)) slowMode = next.slow;
      for (const group of SOUND_GROUPS) if (Number.isFinite(next.groups?.[group])) groups[group] = clamp(next.groups[group], 0, 1);
      setBuses();
    },
    /** Whether anything here can be heard, so the caller can skip reading events for it. */
    get active() { return audible(); },
    /** The rate the player's own sounds play at in a clip at `speed`; 0 is silent. */
    rateFor: speed => slowSoundRate(slowMode, speed),
    /** Whether a cue is this engine's: the world's always, the player's own once the camera has left his head. */
    owns: cue => Boolean(cue.world || (cue.pos && !listener.firstPerson)),
    play, playBack,
    /** Ends what plays backwards: the film was paused, or runs forwards again. */
    stopBack() { for (const voice of [...voices]) if (voice.back && voice.score >= 0) release(voice, 0.04); },
    /** Live play's cues of the tick at `time`. The ones that last or lie ahead are kept for `listen`. */
    hear(cues, time) {
      for (const cue of cues) {
        if (cue.what === 'loop') liveLoops.push(cue);
        else if (cue.t > time + 0.02) ahead.push(cue);
        else play(cue);
      }
    },
    /**
     * Once a drawn frame: where the camera hears from (listenerFor), and the clock for sounds that last. `loops` are the
     * take's loop cues in review; live play keeps its own.
     */
    listen(from, { time = 0, sounding = true, speed = 1, loops: takeLoops = null } = {}) {
      Object.assign(listener, from);
      ears[0] = listener.x; ears[1] = listener.y; ears[2] = listener.z;
      rays = RAYS_PER_FRAME;
      if (takeLoops && (liveLoops.length || ahead.length)) liveLoops.length = ahead.length = 0;
      for (let i = ahead.length - 1; i >= 0 && sounding; i--) {
        if (ahead[i].t > time && !(ahead[i].cut?.at <= time)) continue;
        const [cue] = ahead.splice(i, 1);
        if (!(cue.cut?.at <= time)) play(cue, speed);
      }
      const active = takeLoops ?? liveLoops;
      if (!context) {
        if (!(active.length && sounding && audible() && ready() && audio())) return;
      }
      const { x, y, z, yaw, pitch, roll } = listener;
      const moved = !(Math.abs(x - placed[0]) + Math.abs(y - placed[1]) + Math.abs(z - placed[2]) < 0.02);
      if (moved || yaw !== placed[3] || pitch !== placed[4] || roll !== placed[5]) {
        placed[3] = yaw; placed[4] = pitch; placed[5] = roll;
        listenerAxes(listener, axes);
        const ear = context.listener;
        if (moved) { ear.positionX.value = placed[0] = x; ear.positionY.value = placed[1] = y; ear.positionZ.value = placed[2] = z; }
        ear.forwardX.value = axes[0]; ear.forwardY.value = axes[1]; ear.forwardZ.value = axes[2];
        ear.upX.value = axes[3]; ear.upY.value = axes[4]; ear.upZ.value = axes[5];
      }
      const now = context.currentTime;
      for (let i = 0; i < voices.length; i++) {
        const voice = voices[i];
        const { plan } = voice;
        if (!plan.pos || voice.score < 0) continue;
        if (voice.filter && now - voice.checked > WALL_MEMORY && rays > 0 && plan.occlusion > 0) {
          voice.checked = now;
          const wall = muffle(blockedAt(plan.pos, now) ?? 0.5, plan.occlusion);
          voice.wall = wall.gain;
          voice.filter.frequency.setTargetAtTime(wall.cutoff, now, 0.05);
        } else if (!moved) continue;
        const gain = plan.gain * voice.clipGain * voice.wall * attenuationAt(plan.curve, distanceTo(plan.pos));
        if (Math.abs(gain - voice.gain) < 0.02 * voice.gain) continue;
        voice.gain = gain;
        voice.level.gain.setTargetAtTime(gain, now, 0.02);
      }
      if (active.length || loops.size) {
        runLoops(active, time, sounding && audible(), slowSoundRate(slowMode, speed));
        for (let i = liveLoops.length - 1; i >= 0; i--) {
          if (time < liveLoops[i].until) continue;
          const [cue] = liveLoops.splice(i, 1);
          if (cue.end) play({ t: time, world: true, what: 'event', name: cue.end, pos: cue.pos, actor: -1, index: 0 }, speed);
        }
      }
    },
    /** Cuts everything: a new map, a new round, leaving a take. */
    stop() {
      for (const voice of [...voices]) release(voice, 0.05);
      liveLoops.length = ahead.length = 0;
      loops.clear();
      walls.clear();
    },
    /** Decodes the sounds these cues or events may play ahead of time. */
    warm(names) {
      if (!audible() || !audio()) return;
      if (!ready()) { void tableLoad.then(() => { if (table) this.warm(names); }); return; }
      const seen = new Set();
      const visit = name => {
        const row = table.events[name];
        if (!row || seen.has(name)) return;
        seen.add(name);
        for (const file of row.files) void store.load(file);
        for (const child of row.children ?? []) visit(child);
      };
      for (const name of names) visit(name);
    },

    // For the parts of the game that have no take event of their own. A take event (take-events.mjs: pin, throw, bounce,
    // detonate, blind, bomb) is better: it is recorded, and its sound follows by itself.
    /** A CS2 sound event by name, at `pos` or, without one, in the head (a flash ring, a UI sound). */
    event(name, pos = null, { gain = 1, actor = -1, index = Math.floor(Math.random() * 997) } = {}) {
      play({ t: 0, world: true, what: 'event', name, pos, actor, index, gain });
    },
    /** A grenade's draw, pin, throw, bounce, detonate or failed sound. `kind` is he, flash, smoke, decoy, fire or molotov. */
    grenade(kind, action, pos, options) {
      const name = grenadeSound(kind, action);
      if (name) this.event(name, pos, options);
    },

    /**
     * Gets the sounds of an export ready. `placed` is exportCueTimes' list, `listenerAt(t)` the camera at a take time and
     * `timeMap` the clip's (take-audio.mjs). The result says which cues it takes (`takes`) and puts them into an offline
     * mix (`schedule`), with the camera's path as the listener's. In a film whose time was changed the rows are filmCueTimes'
     * and `listenerAt` takes film seconds: each sound then runs at the speed of its own moment.
     */
    async prepareMix(list, { listenerAt, timeMap }) {
      if (!table) { ready(); await tableLoad; }
      const taken = new Set();
      const sounds = [];
      const clipRate = slowSoundRate(slowMode, timeMap.speed ?? 1);
      const heard = list.some(row => slowSoundRate(slowMode, row.speed ?? timeMap.speed ?? 1));
      const trace = cast();
      if (table && audio() && heard) {
        for (const row of list) {
          const { cue, at, offset } = row;
          Object.assign(listener, listenerAt(row.film ?? cue.t + offset));
          if (!cue.world && (listener.firstPerson || !cue.pos)) continue;
          taken.add(cue);
          for (const plan of planCue(table, cue, listener, own)) {
            const distance = plan.pos ? distanceTo(plan.pos) : 0;
            // A loop is kept even when the camera is far off, because it may come closer.
            if (!plan.loop && plan.gain * attenuationAt(plan.curve, distance) * groups[plan.group] < SILENT) continue;
            const ear = [listener.x, listener.y, listener.z];
            const wall = plan.pos && plan.occlusion > 0 && trace ? muffle(wallBetween(trace, ear, plan.pos), plan.occlusion) : { gain: 1, cutoff: OPEN_HZ };
            sounds.push({ cue, plan, at, offset, wall, distance, clip: null, row });
          }
        }
        // An export holds all its samples at once, whatever the live budget is.
        const buffers = new Map();
        await Promise.all(sounds.map(async sound => {
          const { plan } = sound;
          if (plan.file === undefined) { await loadClipOf(plan); sound.clip = clipOf(plan); return; }
          if (!buffers.has(plan.file)) buffers.set(plan.file, store.load(plan.file));
          const buffer = await buffers.get(plan.file);
          sound.clip = buffer && { buffer, gain: 1, rate: 1 };
        }));
      } else for (const { cue } of list) if (cue.world || (!heard && cue.pos)) taken.add(cue);
      return {
        takes: cue => taken.has(cue),
        /** Puts the sounds into `offline`, mixed into `output`. Returns how many. */
        schedule(offline, output, duration) {
          if (!sounds.length) return 0;
          const mix = {};
          for (const group of SOUND_GROUPS) {
            mix[group] = offline.createGain();
            mix[group].gain.value = groups[group];
            mix[group].connect(output);
          }
          const count = Math.ceil(duration / LISTENER_STEP) + 1;
          const track = [];
          const ear = offline.listener;
          // Once a block (2.7 ms) is often enough; every panner would work out its angles for each sample otherwise.
          for (const name of EAR_PARAMS) ear[name].automationRate = 'k-rate';
          for (let i = 0; i < count; i++) {
            const at = Math.min(duration, i * LISTENER_STEP);
            const pose = { ...listenerAt(timeMap.replayTimeAt(at)) };
            track.push(pose);
            const facing = listenerAxes(pose, axes);
            for (const [param, value] of [[ear.positionX, pose.x], [ear.positionY, pose.y], [ear.positionZ, pose.z], [ear.forwardX, facing[0]],
              [ear.forwardY, facing[1]], [ear.forwardZ, facing[2]], [ear.upX, facing[3]], [ear.upY, facing[4]], [ear.upZ, facing[5]]]) {
              if (i === 0) param.setValueAtTime(value, 0); else param.linearRampToValueAtTime(value, at);
            }
          }
          const playing = new Map();
          const slices = new Map();
          let audibleCount = 0;
          for (const { cue, plan, at, offset, wall, distance, clip, row } of sounds) {
            if (!clip?.buffer) continue;
            const rate = row.speed === undefined ? clipRate : slowSoundRate(slowMode, row.speed);
            if (!rate) continue;
            // `offset` is how far into the sound the clip begins, in seconds of the take.
            const turned = row.back && reversePlay(row, { seconds: clip.buffer.duration, rate: rate * plan.rate * (clip.rate ?? 1), delay: plan.delay / rate });
            if (row.back && (plan.loop || !turned)) continue;
            const wait = plan.delay / rate - offset / (row.speed ?? timeMap.speed ?? 1);
            const speed = rate * plan.rate * (clip.rate ?? 1);
            const begin = turned ? turned.begin : at + Math.max(0, wait), skip = turned ? turned.skip : plan.loop ? 0 : Math.max(0, -wait) * speed;
            if (begin >= duration || (!plan.loop && skip >= clip.buffer.duration)) continue;
            const stop = turned ? turned.stop : plan.loop ? Math.min(duration, row.until ?? timeMap.outputTimeAt(cue.until)) : begin + (clip.buffer.duration - skip) / speed;
            const slice = Math.max(0, Math.floor((begin - 0.01) / MIX_SLICE));
            if (!slices.has(slice)) slices.set(slice, []);
            slices.get(slice).push({ plan, clip: turned ? { ...clip, buffer: reversedBuffer(clip.buffer) } : clip, cut: Boolean(turned), wall, distance, begin, skip, stop, speed });
            audibleCount++;
          }
          function place({ plan, clip, cut, wall, distance, begin, skip, stop, speed }) {
            const base = plan.gain * (clip.gain ?? 1) * wall.gain;
            const nodes = buildVoice(offline, mix[plan.group], clip.buffer, plan, { gain: base * attenuationAt(plan.curve, distance), rate: speed,
              cutoff: wall.cutoff, near: unpanned(plan, distance), model });
            if (plan.pos && plan.curve) {
              // The level follows the camera while the sound lasts.
              for (let i = Math.floor(begin / LISTENER_STEP); i < count && i * LISTENER_STEP <= stop + LISTENER_STEP; i += 3) {
                const pose = track[i];
                const level = base * attenuationAt(plan.curve, Math.hypot(plan.pos[0] - pose.x, plan.pos[1] - pose.y, plan.pos[2] - pose.z));
                const when = Math.max(begin, i * LISTENER_STEP);
                if (when === begin) nodes.level.gain.setValueAtTime(level, begin); else nodes.level.gain.linearRampToValueAtTime(level, when);
              }
            }
            if (plan.key) {
              const same = playing.get(plan.key) ?? [];
              same.push({ nodes, begin });
              playing.set(plan.key, same);
              if (same.length > plan.limit) {
                const old = same.shift();
                old.nodes.level.gain.cancelScheduledValues(begin);
                old.nodes.level.gain.setTargetAtTime(0, begin, FADE / 4);
                old.nodes.source.stop(begin + FADE);
              }
            }
            nodes.source.start(begin, skip);
            if (plan.loop || cut) nodes.source.stop(Math.max(begin, stop));
          }
          // A sound costs from the moment it is built, long before it starts. So the mix stops for a moment before each slice
          // and gets the sounds of that one; built all at once, half a minute of a firefight took minutes.
          for (const [slice, list] of slices) {
            list.sort((a, b) => a.begin - b.begin);
            if (slice) offline.suspend(slice * MIX_SLICE).then(() => { try { list.forEach(place); } finally { offline.resume(); } });
          }
          slices.get(0)?.forEach(place);
          return audibleCount;
        },
      };
    },
  };
}
