// Footsteps, landings and ladder climbing with CS2's own player samples (assets/audio/steps), picked by the surface
// under the player. The surface comes from the map's material names (see deriveSurfaceMap); anything unnamed or
// unknown is concrete, as in CS.
import * as THREE from 'three';

/** Surfaces that have samples, with the variants shipped for each (see assets/audio/steps/index.json). */
export const STEP_SURFACES = Object.freeze(['concrete', 'metal', 'grate', 'wood', 'tile', 'dirt', 'carpet', 'grass',
  'sand', 'gravel', 'snow', 'mud', 'glass', 'rubber', 'water']);
export const STEP_VARIANTS = 8;
export const LAND_VARIANTS = 5;

// First match wins, so the specific names come before the general ones.
const SURFACE_PATTERNS = Object.freeze([
  ['water', /water|puddle|\bwet\b|pool/i],
  ['snow', /snow|\bice\b/i],
  ['mud', /\bmud(?!brick)|swamp/i],
  ['grass', /grass|lawn|turf|moss|hedge/i],
  ['gravel', /gravel|pebble|rubble|cobble/i],
  ['sand', /(^|[^a-z])sand(?!stone)|desert|beach/i],
  ['dirt', /dirt|soil|earth|clay|ground|path\b/i],
  ['carpet', /carpet|\brug\b|fabric|cloth|couch|sofa|mattress/i],
  ['glass', /glass/i],
  ['rubber', /rubber|\btire|\btyre|foam/i],
  ['tile', /tile|ceramic|marble|bathroom|kitchen|terrazzo/i],
  ['grate', /grate|grating|catwalk|mesh|chainlink|chain_link|fence_metal/i],
  ['metal', /metal|steel|iron|alumin|\btin\b|corrug|rail|pipe|vent|container|truck|scaffold|girder|barrel/i],
  ['wood', /wood|plank|parquet|crate|pallet|\bdoor|beam|board|lumber|log\b|pergola|trellis/i],
]);

/** The surface a material name stands for ('concrete' when it names none). */
export function surfaceForMaterial(name) {
  const text = String(name ?? '');
  for (const [surface, pattern] of SURFACE_PATTERNS) if (pattern.test(text)) return surface;
  return 'concrete';
}

// Decals, overlays and signs sit on a floor without being it.
const NOT_A_FLOOR = /decal|overlay|stain|graffiti|trash|sign|stripe|sticker|poster|puddle_?edge|\bgrime|\bcrack|leak/i;

const CELL = 8;
const MIN_FACE = 0.7;
const MAX_FLOOR_THICKNESS = 8;

/**
 * Index of walkable-looking mesh boxes (top height, footprint, surface) in an 8 m grid, built from the unbatched map
 * scene while its meshes still carry their material names. Cheap: one bounding box per mesh instance.
 */
export function deriveSurfaceMap(scene) {
  const cells = new Map();
  const box = new THREE.Box3();
  const matrix = new THREE.Matrix4();
  let count = 0;
  const add = (node, transform) => {
    const materials = Array.isArray(node.material) ? node.material : [node.material];
    if (materials.every(material => !material || NOT_A_FLOOR.test(material.name ?? '') || material.polygonOffset === true ||
      (material.transparent && material.opacity < 0.95))) return;
    const surface = surfaceForMaterial(materials.find(material => material && !NOT_A_FLOOR.test(material.name ?? ''))?.name);
    if (!node.geometry.boundingBox) node.geometry.computeBoundingBox();
    box.copy(node.geometry.boundingBox).applyMatrix4(transform);
    if (box.isEmpty() || !Number.isFinite(box.min.x + box.max.x + box.min.y + box.max.y + box.min.z + box.max.z)) return;
    const width = box.max.x - box.min.x;
    const depth = box.max.z - box.min.z;
    if (width < MIN_FACE || depth < MIN_FACE || box.max.y - box.min.y > MAX_FLOOR_THICKNESS * 4) return;
    const entry = { minX: box.min.x, maxX: box.max.x, minZ: box.min.z, maxZ: box.max.z, top: box.max.y,
      area: width * depth, surface };
    const x0 = Math.floor(entry.minX / CELL), x1 = Math.floor(entry.maxX / CELL);
    const z0 = Math.floor(entry.minZ / CELL), z1 = Math.floor(entry.maxZ / CELL);
    // A footprint bigger than 24 cells across is a terrain or sky sheet: skip rather than fill the grid with it.
    if ((x1 - x0 + 1) * (z1 - z0 + 1) > 576) return;
    for (let cx = x0; cx <= x1; cx++) {
      for (let cz = z0; cz <= z1; cz++) {
        const key = cx * 100003 + cz;
        const list = cells.get(key);
        if (list) list.push(entry); else cells.set(key, [entry]);
      }
    }
    count++;
  };
  scene.updateMatrixWorld?.(true);
  scene.traverse(node => {
    if (!node.isMesh || !node.geometry || node.visible === false) return;
    if (node.isInstancedMesh) {
      for (let index = 0; index < node.count; index++) {
        node.getMatrixAt(index, matrix);
        add(node, matrix.premultiply(node.matrixWorld));
      }
    } else add(node, node.matrixWorld);
  });
  return { cells, count };
}

/** The surface under `(x, z)` whose top is closest to `y` (within `reach` above and below), smallest box first. */
export function surfaceAt(index, x, y, z, reach = 0.45) {
  const list = index?.cells.get(Math.floor(x / CELL) * 100003 + Math.floor(z / CELL));
  if (!list) return 'concrete';
  let best = null;
  for (const entry of list) {
    if (x < entry.minX || x > entry.maxX || z < entry.minZ || z > entry.maxZ) continue;
    const gap = Math.abs(entry.top - y);
    if (gap > reach) continue;
    if (!best || gap < best.gap - 0.05 || (Math.abs(gap - best.gap) <= 0.05 && entry.area < best.entry.area)) best = { entry, gap };
  }
  return best?.entry.surface ?? 'concrete';
}

const RUN_STRIDE = 2.25;    // metres of ground covered per footstep at a run
const MIN_STEP_SPEED = 3.4; // m/s (~135 u/s): slower than this is a walk or a crouch-walk, which CS makes silent
// A ladder sounds by time, not by rungs: once every 0.45 s, and only while the climber moves at 60 units a second or more.
export const LADDER_STEP_SECONDS = 0.45;
const MIN_LADDER_SPEED = 60 * 0.0254;
const MIN_LAND_SPEED = 2.6; // m/s of downward speed for a landing sound
const LATEST_SOUND_MS = 100;
const NO_EVENTS = Object.freeze([]);
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

/**
 * Turns a player's motion into step events: `update(state)` returns `{ kind: 'step'|'land'|'jump'|'ladder', surface,
 * gain, foot }` objects (usually none, and then always the same empty array). Walking (Shift) and crouching are silent,
 * as in CS. `jumped` marks a tick with a takeoff: the surface's step sounds at full volume for it, also when a
 * bunny hop takes off again on the tick it lands. The surface is `surface`, or looked up in the map's `surfaces`
 * (deriveSurfaceMap) only when something sounds. `teleport` marks a tick the player did not travel to.
 */
export function createFootsteps() {
  let travelled = 0;
  let ladderWait = 0; // seconds until a ladder may sound again; runs on off the ladder, so grabbing it again keeps the pace
  let wasGrounded = true;
  let lastVy = 0;
  let lastX = null, lastY = null, lastZ = null;
  let alternate = false;
  function reset() { travelled = ladderWait = 0; wasGrounded = true; lastVy = 0; lastX = lastY = lastZ = null; }
  function nextFoot() { alternate = !alternate; return alternate ? 'left' : 'right'; }
  return {
    reset,
    update({ dt, player, climbing, surface, surfaces, walking, crouched, active, jumped, teleport }) {
      if (!active) { reset(); return NO_EVENTS; }
      if (teleport) reset();
      let events = NO_EVENTS;
      const under = () => surface ?? surfaceAt(surfaces, player.x, player.y, player.z);
      const add = event => { if (events === NO_EVENTS) events = [event]; else events.push(event); };
      if (ladderWait > 0) ladderWait -= dt;
      if (climbing || player.ladder) {
        const moved = lastY === null ? 0 : Math.hypot((player.x ?? 0) - lastX, player.y - lastY, (player.z ?? 0) - lastZ);
        if (ladderWait <= 1e-9 && moved >= MIN_LADDER_SPEED * dt) {
          ladderWait = LADDER_STEP_SECONDS;
          add({ kind: 'ladder', surface: 'ladder', gain: 0.7, foot: nextFoot() });
        }
        wasGrounded = false;
        lastX = player.x ?? 0; lastY = player.y; lastZ = player.z ?? 0;
        lastVy = 0;
        return events;
      }
      if (jumped && !player.noclipOrigin) add({ kind: 'jump', surface: under(), gain: 1, foot: nextFoot() });
      if (player.grounded) {
        if (!wasGrounded && !player.noclipOrigin) {
          const fall = -lastVy;
          if (fall >= MIN_LAND_SPEED) {
            add({ kind: 'land', surface: under(), gain: clamp(0.35 + fall / 12, 0.35, 1) });
            travelled = 0;
          }
        }
        const speed = Math.hypot(player.vx, player.vz);
        if (speed >= MIN_STEP_SPEED && !walking && !crouched && !player.noclipOrigin) {
          travelled += speed * dt;
          if (travelled >= RUN_STRIDE) {
            travelled -= RUN_STRIDE;
            const foot = nextFoot();
            add({ kind: 'step', surface: under(), gain: foot === 'left' ? 0.8 : 0.72, foot });
          }
        } else travelled = Math.min(travelled, RUN_STRIDE * 0.5);
      }
      wasGrounded = player.grounded;
      lastVy = player.vy ?? 0;
      lastX = player.x ?? 0; lastY = player.y; lastZ = player.z ?? 0;
      return events;
    },
  };
}

/** The sample set a step event plays: a jump is the surface's step, ladders have one set for every surface. */
export function stepBank(kind, surface) {
  if (kind === 'ladder' || surface === 'ladder') return 'ladder';
  return `${STEP_SURFACES.includes(surface) ? surface : 'concrete'}-${kind === 'land' ? 'land' : 'step'}`;
}

/**
 * The sample (1 to count) and pitch of the `index`th sound of a bank. Neighbours never share a sample and each has its
 * own small pitch, so a run does not sound like a loop, and the same take always sounds the same.
 */
export function stepVariant(bank, index) {
  const count = bank.endsWith('-land') ? LAND_VARIANTS : STEP_VARIANTS;
  return { sample: 1 + index * 3 % count, rate: 0.96 + index * 0.618034 % 1 * 0.08 };
}

/** Plays the samples with Web Audio: each is fetched and decoded once. */
export function createStepPlayer({ base = 'assets/audio/steps' } = {}) {
  let context = null;
  const buffers = new Map();
  const loading = new Map();
  const played = new Map();
  const audio = () => {
    const AudioCtx = globalThis.AudioContext ?? globalThis.webkitAudioContext;
    return AudioCtx ? context ??= new AudioCtx() : null;
  };
  const load = (bank, sample) => {
    const url = `${base}/${bank}-${sample}.mp3`;
    if (buffers.has(url)) return Promise.resolve(buffers.get(url));
    if (!loading.has(url)) {
      // Without the game's samples on this computer the steps are silent, and are not asked for again.
      loading.set(url, fetch(url).then(response => (response.ok ? response.arrayBuffer().then(bytes => context.decodeAudioData(bytes)) : null))
        .then(buffer => { buffers.set(url, buffer); return buffer; }).catch(() => null)
        .finally(() => loading.delete(url)));
    }
    return loading.get(url);
  };
  const loadBank = bank => {
    const count = bank.endsWith('-land') ? LAND_VARIANTS : STEP_VARIANTS;
    return Promise.all(Array.from({ length: count }, (_, i) => load(bank, i + 1)));
  };
  const clip = (kind, surface, gain, index) => {
    const bank = stepBank(kind, surface);
    const { sample, rate } = stepVariant(bank, index);
    const buffer = buffers.get(`${base}/${bank}-${sample}.mp3`);
    return buffer ? { buffer, gain, rate } : null;
  };
  return {
    /** Plays a step event or cue at `volume` (0 to 1), `speed` times as fast. A cue's `index` picks its sample. */
    play({ kind, surface, gain, index }, volume, speed = 1) {
      if (!(volume > 0) || !audio()) return;
      if (context.state === 'suspended') context.resume().catch(() => {});
      const bank = stepBank(kind, surface);
      const count = index ?? played.get(bank) ?? 0;
      if (index === undefined) played.set(bank, count + 1);
      const start = ({ buffer, rate }) => {
        const source = context.createBufferSource();
        source.buffer = buffer;
        source.playbackRate.value = rate * speed;
        const node = context.createGain();
        node.gain.value = clamp(volume * gain, 0, 1);
        source.connect(node).connect(context.destination);
        source.start();
      };
      const ready = clip(kind, surface, gain, count);
      if (ready) { start(ready); return; }
      // The first sound on a surface waits for its sample, unless that takes so long that it would be out of step.
      const asked = performance.now();
      void loadBank(bank);
      void load(bank, stepVariant(bank, count).sample).then(() => {
        const late = clip(kind, surface, gain, count);
        if (late && performance.now() - asked < LATEST_SOUND_MS) start(late);
      });
    },
    /** Decodes every sample the cues can play, so clipFor can answer at once. */
    async load(cues) {
      if (!cues.length || !audio()) return;
      await Promise.all([...new Set(cues.map(cue => stepBank(cue.kind, cue.surface)))].map(loadBank));
    },
    /** The clip a cue plays in an export ({ buffer, gain, rate }), or null when its sample is not loaded. */
    clipFor: cue => clip(cue.kind, cue.surface, cue.gain, cue.index ?? 0),
    /** Decodes a surface's samples ahead of its first use. */
    warm(surface) {
      if (audio()) for (const kind of ['step', 'land']) void loadBank(stepBank(kind, surface));
    },
  };
}
