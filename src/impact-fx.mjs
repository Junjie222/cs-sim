/**
 * Draws what bullets do to the world, from Counter-Strike 2's own pictures (assets/impact-fx, made by
 * tools/cs2/export-impact-fx.py): the marks they leave, the bits and dust they throw up, their tracers, the casings on the
 * floor and the smoke of a hot barrel. What there is to draw follows from the frame alone (`pose.tracers`, `pose.impacts` and
 * `pose.shots`, see shot-log.mjs) through impact-motion.mjs, so a take shows any moment the same way at any speed and in any
 * order.
 *
 * Everything is instanced and made once: marks, cracks, bits and tracers are one draw each, a casing one per kind on the
 * floor and barrel smoke one per gun. A frame without any of it costs a look at three lists. Blood on walls and floors is
 * blood-decals.mjs.
 */
import * as THREE from 'three';
import { createBloodDecals, isBloodImpact } from './blood-decals.mjs';
import { decalFrame } from './blood.mjs';
import { CASINGS, DECAL_ATLAS, PARTICLE_ATLAS, PICTURES, TRACERS } from './impact-fx-table.mjs';
import { BARREL_SMOKE_SECONDS, barrelSmokeAt, buildDebris, casingAt, casingPath, DEBRIS_FLOATS, DEBRIS_SECONDS, debrisOf, markOf, markOpacity,
  seedOf, sequence, tracerAt, tracerOf, WISP_SECONDS, wispAt } from './impact-motion.mjs';
import { bitFragment, bitVertex, crackFragment, markFragment, markVertex, ropeFragment, ropeVertex, streakFragment, streakVertex } from './impact-shaders.mjs';
import { surfaceOfImpact } from './impact-surfaces.mjs';
import { worldCast } from './match.mjs';
import { MAX_IMPACTS } from './shot-log.mjs';

const FOLDER = 'assets/impact-fx/';
const MAX_EVENTS = 64;     // impacts whose bits are in the air at once
const MAX_BITS = 2048;
const MAX_STREAKS = 96;    // tracers, with a shotgun's pellets, and snipers' trails
const MAX_CASINGS = 64;
const MAX_ROPES = 4;       // smoking barrels near the camera besides the one in hand
const ROPE_POINTS = 25;
const ROPE_REACH = 6.5;    // metres; the game draws barrel smoke no farther
const CASING_KINDS = Object.keys(CASINGS);
const DEBRIS_LONGEST = Math.max(...Object.values(DEBRIS_SECONDS));
const NONE = Object.freeze([]);
const SOFT_REACH = 1.2;    // metres around an impact where a wall may cut through its dust
const COMPASS = [[1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1], [0, -1, 0], [0, 1, 0]];
const NO_WALL = Object.freeze(new THREE.Vector4(0, 0, 0, 1000));

// --- Pictures, loaded once for every map ------------------------------------------------------------------------------
const sheets = new Map();
/** A picture of the folder as a texture. It is decoded off the main thread; until then, or if it is missing, nothing that uses it is drawn. */
function sheet(name, colorSpace = THREE.NoColorSpace, anisotropy = 1) {
  const known = sheets.get(name);
  if (known) return known;
  const texture = new THREE.Texture();
  texture.flipY = false;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.anisotropy = anisotropy;
  texture.colorSpace = colorSpace;
  // Off the page (tests, workers) there is nothing to load it into.
  const entry = { texture, ready: typeof document === 'undefined', waiting: new Set() };
  sheets.set(name, entry);
  if (entry.ready) return entry;
  new THREE.ImageBitmapLoader().setOptions({ premultiplyAlpha: 'none', colorSpaceConversion: 'none' }).load(FOLDER + name, image => {
    texture.image = image;
    texture.needsUpdate = true;
    entry.ready = true;
    for (const tell of entry.waiting) tell();
    entry.waiting.clear();
  }, undefined, () => {});
  return entry;
}

let casingShapes;
/** The casings' shapes: kind -> geometry, or an empty map when the file is missing. */
function loadCasings() {
  casingShapes ??= typeof document === 'undefined' ? Promise.resolve(new Map())
    : fetch(`${FOLDER}casings.json`).then(reply => reply.ok ? reply.json() : null).then(file => new Map(Object.entries(file?.meshes ?? {}).map(([kind, shape]) => {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(shape.position, 3));
      geometry.setAttribute('normal', new THREE.Float32BufferAttribute(shape.normal, 3));
      // The skins lie side by side in one picture.
      geometry.setAttribute('uv', new THREE.Float32BufferAttribute(shape.uv.map((v, i) => i % 2 ? v : (shape.skin + Math.min(0.99, Math.max(0.01, v))) / file.skins), 2));
      geometry.setIndex(shape.index);
      return [kind, geometry];
    }))).catch(() => new Map());
  return casingShapes;
}

// --- Building blocks --------------------------------------------------------------------------------------------------
const over = { transparent: true, depthWrite: false, side: THREE.DoubleSide };
// Colour with its cover multiplied in: covers with alpha 1 and only adds light with alpha 0.
const premultiplied = { ...over, blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor };
const onWall = { ...over, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 };

/** `count` cards with `names.length` groups of four numbers each: x from -1 to 1 across a card, y from 0 to 1 along it. */
function cards(count, names) {
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0], 3));
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  const buffer = new THREE.InstancedInterleavedBuffer(new Float32Array(names.length * 4 * count), names.length * 4);
  buffer.setUsage(THREE.DynamicDrawUsage);
  names.forEach((name, index) => geometry.setAttribute(name, new THREE.InterleavedBufferAttribute(buffer, 4, index * 4)));
  geometry.instanceCount = 0;
  return { geometry, buffer };
}
function upload(buffer, floats) {
  buffer.clearUpdateRanges();
  buffer.addUpdateRange(0, floats);
  buffer.needsUpdate = true;
}

/**
 * `scene` is the map's, `viewmodelScene` the one the gun in hand is drawn in, `weaponName(slot)` the name of the gun in a
 * loadout slot on this map, and `loaded` runs when pictures arrive that a frame may have lacked.
 */
export function createImpactFx(scene, { map = {}, viewmodelScene = null, weaponName = () => undefined, loaded = () => {} } = {}) {
  const particles = sheet('particles.png'), decals = sheet('decals.png', THREE.NoColorSpace, 4), skins = sheet('casings.png', THREE.SRGBColorSpace);
  const arrived = () => loaded();
  for (const entry of [particles, decals, skins]) if (!entry.ready) entry.waiting.add(arrived);
  const updateBlood = createBloodDecals(scene);
  const cast = worldCast(map);
  const walled = Boolean(map.nearbySolids || map.solids);
  let closed = false;

  // --- Meshes ---
  const add = (mesh, name, order, parent = scene) => {
    mesh.name = name;
    mesh.frustumCulled = mesh.visible = false;
    mesh.renderOrder = order;
    parent.add(mesh);
    return mesh;
  };
  const grid = { value: new THREE.Vector2(DECAL_ATLAS.columns, DECAL_ATLAS.rows) };
  const markMesh = (name, count, material) => {
    const mesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), material, count);
    mesh.count = 0;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    // Made now, so the shader compiled with the map is the one the first shot uses.
    mesh.setColorAt(0, new THREE.Color(0, 0, 0));
    mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
    return add(mesh, name, 1);
  };
  const marks = markMesh('ShotBulletHoles', MAX_IMPACTS, new THREE.ShaderMaterial({
    ...onWall, toneMapped: false, uniforms: { atlas: { value: decals.texture }, grid, neutral: { value: DECAL_ATLAS.neutral / 255 } },
    vertexShader: markVertex, fragmentShader: markFragment,
    blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.DstColorFactor, blendDst: THREE.SrcColorFactor,
  }));
  const cracks = markMesh('ShotGlassCracks', MAX_IMPACTS, new THREE.ShaderMaterial({
    ...onWall, uniforms: { atlas: { value: decals.texture }, grid }, vertexShader: markVertex, fragmentShader: crackFragment,
  }));

  const cells = { value: new THREE.Vector2(PARTICLE_ATLAS.columns, PARTICLE_ATLAS.rows) };
  const atlas = { value: particles.texture };
  const ages = Array.from({ length: MAX_EVENTS / 4 }, () => new THREE.Vector4(-1, -1, -1, -1));
  const pixel = { value: 0.001 };
  const nearA = Array.from({ length: MAX_EVENTS }, () => new THREE.Vector4()), nearB = Array.from({ length: MAX_EVENTS }, () => new THREE.Vector4());
  const bitCards = cards(MAX_BITS, ['a0', 'a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7']);
  const bits = add(new THREE.Mesh(bitCards.geometry, new THREE.ShaderMaterial({ ...premultiplied, uniforms: { atlas, cells, ages: { value: ages }, nearA: { value: nearA }, nearB: { value: nearB }, pixel },
    vertexShader: bitVertex(MAX_EVENTS), fragmentShader: bitFragment })), 'ShotDebris', 3);
  const streakCards = cards(MAX_STREAKS, ['head', 'tail', 'tint', 'look']);
  const streaks = add(new THREE.Mesh(streakCards.geometry, new THREE.ShaderMaterial({ ...premultiplied, uniforms: { atlas, cells },
    vertexShader: streakVertex, fragmentShader: streakFragment })), 'ShotTracers', 4);

  // The casings' shapes come in later; their material is there from the start, so its shader is compiled with the map.
  const brass = new THREE.MeshLambertMaterial({ map: skins.texture });
  const empty = new THREE.BufferGeometry();
  for (const [name, size] of [['position', 3], ['normal', 3], ['uv', 2]]) empty.setAttribute(name, new THREE.Float32BufferAttribute(new Float32Array(3 * size), size));
  const casings = new Map(CASING_KINDS.map(kind => {
    const mesh = new THREE.InstancedMesh(empty, brass, MAX_CASINGS);
    mesh.receiveShadow = true;
    mesh.count = 0;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    return [kind, add(mesh, `ShotCasings-${kind}`, 0)];
  }));
  loadCasings().then(shapes => {
    if (closed) return;
    for (const [kind, geometry] of shapes) {
      const mesh = casings.get(kind);
      if (mesh) mesh.geometry = geometry;
    }
    if (shapes.size) loaded();
  });

  const ropeMaterial = new THREE.ShaderMaterial({ ...premultiplied, uniforms: { atlas, cells, cell: { value: new THREE.Vector2(PICTURES.beamSmoke[0], PICTURES.beamSmoke[1]) } },
    vertexShader: ropeVertex, fragmentShader: ropeFragment });
  const ropeMesh = parent => {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(ROPE_POINTS * 6), 3).setUsage(THREE.DynamicDrawUsage));
    geometry.setAttribute('rope', new THREE.Float32BufferAttribute(new Float32Array(ROPE_POINTS * 4), 2).setUsage(THREE.DynamicDrawUsage));
    const index = [];
    for (let n = 0; n < ROPE_POINTS - 1; n++) index.push(n * 2, n * 2 + 1, n * 2 + 3, n * 2, n * 2 + 3, n * 2 + 2);
    geometry.setIndex(index);
    return add(new THREE.Mesh(geometry, ropeMaterial), 'BarrelSmoke', 5, parent);
  };
  const ropes = Array.from({ length: MAX_ROPES }, () => ropeMesh(scene));
  const ownRope = viewmodelScene && ropeMesh(viewmodelScene);

  // --- What each impact is, worked out once ---
  const known = new Map();
  function impactRecord(ev) {
    const key = seedOf(ev.pos, ev.kind.length);
    let record = known.get(key);
    if (record && record.kind === ev.kind && record.surface === ev.surface && record.graze === ev.graze &&
        Math.abs(record.pos[0] - ev.pos[0]) + Math.abs(record.pos[1] - ev.pos[1]) + Math.abs(record.pos[2] - ev.pos[2]) < 0.005) return record;
    const wall = ev.kind === 'wall' || ev.kind === 'exit';
    const surface = wall ? surfaceOfImpact(ev, map.wallSurfaces) : null;
    record = { key, pos: ev.pos, kind: ev.kind, surface: ev.surface, graze: ev.graze, normal: ev.normal ?? [0, 1, 0],
      mark: wall ? markOf(ev, surface) : null, on: wall ? map.mapProps?.markedAt?.(ev.pos) : undefined, debris: debrisOf(ev, surface), bits: null, light: null, walls: null, cover: 0 };
    if (known.size >= 512) {
      for (const old of known.keys()) {
        known.delete(old);
        if (known.size <= 256) break;
      }
    }
    known.set(key, record);
    return record;
  }

  // --- Light on dust: the map's own sky, and its sun where the sun reaches ---
  const sky = new THREE.Color(), ground = new THREE.Color(), sun = new THREE.Color();
  const toSun = new THREE.Vector3(), target = new THREE.Vector3();
  const lastLight = new Float64Array(6).fill(NaN), nowLight = new Float64Array(6);
  let lights;
  const sunlit = new Map();
  /** Reads the scene's lights; returns whether they changed (the editor can move the sun). */
  function readLights() {
    lights ??= scene.children.filter(node => node.isHemisphereLight || node.isAmbientLight || node.isDirectionalLight);
    sky.setRGB(0, 0, 0); ground.setRGB(0, 0, 0); sun.setRGB(0, 0, 0);
    let strongest = null;
    for (const light of lights) {
      if (!light.visible) continue;
      if (light.isDirectionalLight) {
        if (!strongest || light.intensity > strongest.intensity) strongest = light;
        continue;
      }
      const share = light.intensity / Math.PI, low = light.groundColor ?? light.color;
      sky.r += light.color.r * share; sky.g += light.color.g * share; sky.b += light.color.b * share;
      ground.r += low.r * share; ground.g += low.g * share; ground.b += low.b * share;
    }
    if (strongest) {
      sun.copy(strongest.color).multiplyScalar(strongest.intensity / Math.PI);
      strongest.getWorldPosition(toSun).sub(strongest.target.getWorldPosition(target)).normalize();
    }
    nowLight[0] = sky.r + sky.g * 3 + sky.b * 7; nowLight[1] = ground.r + ground.g * 3 + ground.b * 7; nowLight[2] = sun.r + sun.g * 3 + sun.b * 7;
    nowLight[3] = toSun.x; nowLight[4] = toSun.y; nowLight[5] = toSun.z;
    let changed = false;
    for (let n = 0; n < 6; n++) if (Math.abs(nowLight[n] - lastLight[n]) < 1e-3 === false) changed = true;
    if (!changed) return false;
    lastLight.set(nowLight);
    sunlit.clear();
    for (const record of known.values()) record.light = null;
    return true;
  }
  const from = [0, 0, 0], sunWay = [0, 0, 0];
  function lightAt({ pos, normal }) {
    const up = normal[1] * 0.25 + 0.6;
    const light = [ground.r + (sky.r - ground.r) * up, ground.g + (sky.g - ground.g) * up, ground.b + (sky.b - ground.b) * up];
    if (sun.r + sun.g + sun.b > 0.001 && toSun.y > 0) {
      const cell = `${Math.round(pos[0] * 1.5)},${Math.round(pos[1] * 1.5)},${Math.round(pos[2] * 1.5)}`;
      let lit = sunlit.get(cell);
      if (lit === undefined) {
        for (let axis = 0; axis < 3; axis++) from[axis] = pos[axis] + normal[axis] * 0.15;
        lit = !walled || cast(from, toSun.toArray(sunWay), 60) === null;
        if (sunlit.size > 256) sunlit.clear();
        sunlit.set(cell, lit);
      }
      // Dust is lit from all round: about a third of the sun gets through to the eye.
      if (lit) { light[0] += sun.r * 0.35; light[1] += sun.g * 0.35; light[2] += sun.b * 0.35; }
    }
    return light;
  }

  // --- Walls near dust: it thins out towards them, as the game's does by depth, instead of ending in a straight cut ---
  const beside = [0, 0, 0];
  /** The two nearest surfaces around an impact as planes, but not the one it is on. */
  function wallsNear({ pos, normal, kind }) {
    const found = [], onWall = kind === 'wall' || kind === 'exit';
    for (let axis = 0; axis < 3; axis++) beside[axis] = pos[axis] + normal[axis] * 0.1;
    if (walled) for (const way of COMPASS) {
      if (onWall && way[0] * normal[0] + way[1] * normal[1] + way[2] * normal[2] < -0.5) continue;
      const hit = cast(beside, way, SOFT_REACH), n = hit?.normal;
      if (!n || (onWall && n[0] * normal[0] + n[1] * normal[1] + n[2] * normal[2] > 0.9)) continue;
      const at = beside.map((value, axis) => value + way[axis] * hit.distance);
      found.push({ distance: hit.distance, plane: new THREE.Vector4(n[0], n[1], n[2], -(n[0] * at[0] + n[1] * at[1] + n[2] * at[2])) });
    }
    found.sort((a, b) => a.distance - b.distance);
    return [found[0]?.plane ?? NO_WALL, found[1]?.plane ?? NO_WALL];
  }

  // --- Marks: only written again when one comes, goes or fades, or the light on the cracks changes ---
  const matrix = new THREE.Matrix4(), data = new THREE.Color();
  const marked = [];
  let markKey = 0;
  function drawMarks(events, relit) {
    marked.length = 0;
    let key = 0, fading = false;
    for (const ev of events) {
      if (!ev.pos || isBloodImpact(ev)) continue;
      const cover = markOpacity(ev.age);
      if (!cover) continue;
      const record = impactRecord(ev);
      // A mark goes with the pane or the pot it was on.
      if (!record.mark || record.on?.drawn === false) continue;
      if (cover < 1) fading = true;
      record.cover = cover;
      marked.push(record);
      // The lists of a take and of live play run in opposite directions, so their order must not count.
      key = (key + Math.imul(record.key | 1, 31)) | 0;
    }
    if (marked.length) key = (key + marked.length) | 0 || 1;
    if (key === markKey && !fading && !(relit && cracks.count)) return false;
    markKey = key;
    let plain = 0, laid = 0;
    for (const { pos, normal, mark, cover, key: seed } of marked) {
      if ((mark.overlay ? laid : plain) >= MAX_IMPACTS) continue;
      const { right, up, normal: out } = decalFrame(normal, mark.spin);
      // Overlapping marks sit at slightly different heights so they do not fight for depth.
      const lift = 0.004 + (seed % 8) * 0.0004;
      matrix.set(
        right[0] * mark.width, up[0] * mark.height, out[0], pos[0] + out[0] * lift,
        right[1] * mark.width, up[1] * mark.height, out[1], pos[1] + out[1] * lift,
        right[2] * mark.width, up[2] * mark.height, out[2], pos[2] + out[2] * lift,
        0, 0, 0, 1,
      );
      const mesh = mark.overlay ? cracks : marks, at = mark.overlay ? laid++ : plain++;
      mesh.setMatrixAt(at, matrix);
      mesh.setColorAt(at, data.setRGB(cover, mark.tile, (sky.g + ground.g) * 0.5));
    }
    marks.count = plain;
    cracks.count = laid;
    if (plain) marks.instanceMatrix.needsUpdate = marks.instanceColor.needsUpdate = true;
    if (laid) cracks.instanceMatrix.needsUpdate = cracks.instanceColor.needsUpdate = true;
    return true;
  }

  // --- Bits: an impact's numbers are copied in once; after that only its age changes ---
  const flying = [], written = [];
  const pool = Array.from({ length: 256 }, () => ({ age: 0, record: null }));
  const oldestFirst = (a, b) => b.age - a.age || a.record.key - b.record.key;
  function drawBits(events, height, camera, relit, firstPerson) {
    flying.length = 0;
    for (const ev of events) {
      if (!ev.pos || !(ev.age >= 0) || ev.age >= DEBRIS_LONGEST || isBloodImpact(ev) || flying.length >= pool.length) continue;
      // You do not see your own blood: it would fill the picture.
      if (firstPerson && ev.player) continue;
      const record = impactRecord(ev);
      if (!record.debris || ev.age >= DEBRIS_SECONDS[record.debris]) continue;
      const slot = pool[flying.length];
      slot.age = ev.age;
      slot.record = record;
      flying.push(slot);
    }
    if (!flying.length) {
      written.length = 0;
      return 0;
    }
    flying.sort(oldestFirst);
    // When there are too many, the oldest go.
    if (flying.length > MAX_EVENTS) flying.splice(0, flying.length - MAX_EVENTS);
    let same = !relit && written.length === flying.length;
    for (let n = 0; n < flying.length; n++) {
      if (same && written[n] !== flying[n].record) same = false;
      ages[n >> 2].setComponent(n & 3, flying[n].age);
    }
    pixel.value = 2 * Math.tan(camera.fov * Math.PI / 360) / Math.max(1, height);
    if (same) return bitCards.geometry.instanceCount;
    written.length = 0;
    let room = MAX_BITS * DEBRIS_FLOATS, first = flying.length;
    while (first > 0) {
      const { record } = flying[first - 1];
      record.bits ??= buildDebris(record, record.debris);
      if (record.bits.length > room) break;
      room -= record.bits.length;
      first -= 1;
    }
    const { array } = bitCards.buffer;
    let at = 0;
    for (let n = 0; n < flying.length; n++) {
      const { record } = flying[n];
      written.push(record);
      if (n < first) continue;
      const walls = record.walls ??= wallsNear(record);
      nearA[n].copy(walls[0]);
      nearB[n].copy(walls[1]);
      const light = record.light ??= lightAt(record);
      array.set(record.bits, at);
      for (const end = at + record.bits.length; at < end; at += DEBRIS_FLOATS) {
        array[at + 3] = n;
        if (!array[at + 29]) continue;
        array[at + 16] *= light[0]; array[at + 17] *= light[1]; array[at + 18] *= light[2];
      }
    }
    upload(bitCards.buffer, at);
    return at / DEBRIS_FLOATS;
  }

  // --- Tracers, and the trails of snipers' bullets ---
  const flight = {}, trail = {};
  const nameOf = shot => weaponName(shot.weapon ?? 0);
  let streakCount = 0;
  function streak(start, end, near, far, radius, alpha, r, g, b, thin, thick, picture) {
    if (streakCount >= MAX_STREAKS || !(alpha > 0.002)) return;
    const { array } = streakCards.buffer, at = streakCount++ * 16;
    const dx = end[0] - start[0], dy = end[1] - start[1], dz = end[2] - start[2], length = Math.hypot(dx, dy, dz) || 1;
    array[at] = start[0] + dx * near / length; array[at + 1] = start[1] + dy * near / length; array[at + 2] = start[2] + dz * near / length; array[at + 3] = radius;
    array[at + 4] = start[0] + dx * far / length; array[at + 5] = start[1] + dy * far / length; array[at + 6] = start[2] + dz * far / length; array[at + 7] = alpha;
    array[at + 8] = r; array[at + 9] = g; array[at + 10] = b;
    array[at + 12] = thin; array[at + 13] = thick; array[at + 14] = picture[0]; array[at + 15] = picture[1];
  }
  function drawTracer(shot, end, kind) {
    const { start, age } = shot;
    if (!tracerAt(kind, age, Math.hypot(end[0] - start[0], end[1] - start[1], end[2] - start[2]), flight)) return;
    const { radius, alpha, colour: [cool, hot], size } = TRACERS[kind], tone = sequence(seedOf(end, 12))();
    streak(start, end, flight.head, flight.tail, radius, flight.alpha * (alpha[0] + (alpha[1] - alpha[0]) * tone),
      (cool[0] + (hot[0] - cool[0]) * tone) ** 2.2, (cool[1] + (hot[1] - cool[1]) * tone) ** 2.2, (cool[2] + (hot[2] - cool[2]) * tone) ** 2.2,
      size[0], size[1], PICTURES.spark);
  }
  function drawStreaks(tracers, shots) {
    streakCount = 0;
    for (const shot of tracers) {
      const kind = tracerOf(shot, nameOf(shot));
      if (!kind) continue;
      // A shotgun's shot is one row with a mark for each pellet.
      if (kind !== 'shot' || !(shot.impacts?.length > 1)) drawTracer(shot, shot.end, kind);
      else for (const hit of shot.impacts) if (hit.kind === 'wall' || hit.kind === 'flesh' || hit.kind === 'headshot') drawTracer(shot, hit.pos, kind);
    }
    if (shots) {
      for (let n = shots.until - 1; n >= 0; n--) {
        const shot = shots.rows[n], age = shots.at - shot.seconds;
        if (age >= WISP_SECONDS || shot.seconds < shots.since) break;
        const kind = shot.end && age >= 0 ? tracerOf(shot, nameOf(shot)) : null;
        if (!kind || !TRACERS[kind].wisp || !wispAt(age, trail)) continue;
        const { start, end } = shot, { heat } = trail;
        const length = Math.min(120, Math.hypot(end[0] - start[0], end[1] - start[1], end[2] - start[2]));
        streak(start, end, Math.min(length, age * TRACERS[kind].speed), 0, trail.radius, trail.alpha,
          0.68 + 0.32 * heat, 0.74 - 0.4 * heat, 0.72 - 0.63 * heat, 0.0006, 0.02, PICTURES.beamSmoke);
      }
    }
    if (streakCount) upload(streakCards.buffer, streakCount * 16);
    return streakCount;
  }

  // --- Casings ---
  const paths = new WeakMap();
  const casing = { pos: [0, 0, 0] };
  const spun = new THREE.Quaternion(), flat = new THREE.Quaternion(), axis = new THREE.Vector3(), place = new THREE.Vector3(), scale = new THREE.Vector3();
  const along = new THREE.Vector3(0, 0, 1), level = new THREE.Vector3();
  const counts = new Map(CASING_KINDS.map(kind => [kind, 0]));
  let casingsShown = 0, lastShot = null;
  /** Returns whether any casing moved, came or went. */
  function drawCasings(shots, mirroredOwn) {
    if (!shots?.until && !casingsShown) return false;
    let moving = false, shown = 0;
    for (const kind of CASING_KINDS) counts.set(kind, 0);
    for (let n = shots ? shots.until - 1 : -1; n >= 0 && shown < MAX_CASINGS; n--) {
      const shot = shots.rows[n], age = shots.at - shot.seconds;
      if (age > 6 || shot.seconds < shots.since) break;
      if (!(age >= 0)) continue;
      const mirrored = shot.shooter === undefined && mirroredOwn;
      let path = paths.get(shot);
      if (path === undefined || (path && path.mirrored !== mirrored)) paths.set(shot, path = casingPath(shot, nameOf(shot), cast, { mirrored }));
      if (!path) continue;
      const out = age - path.delay;
      if (out < path.rests || out > path.life - 0.2) moving ||= out >= 0 && out < path.life + 0.1;
      if (!casingAt(path, age, casing)) continue;
      const mesh = casings.get(path.casing), at = counts.get(path.casing);
      spun.setFromAxisAngle(axis.fromArray(path.axis), casing.angle);
      if (casing.lying) spun.slerp(flat.setFromUnitVectors(along, level.set(Math.cos(path.lie), 0, Math.sin(path.lie))), casing.lying);
      mesh.setMatrixAt(at, matrix.compose(place.fromArray(casing.pos), spun, scale.setScalar(casing.scale)));
      counts.set(path.casing, at + 1);
      shown += 1;
    }
    for (const kind of CASING_KINDS) {
      const mesh = casings.get(kind), count = counts.get(kind);
      mesh.count = count;
      mesh.visible = count > 0 && skins.ready;
      if (count) mesh.instanceMatrix.needsUpdate = true;
    }
    const newest = shots?.until ? shots.rows[shots.until - 1] : null;
    const changed = moving || shown !== casingsShown || newest !== lastShot;
    casingsShown = shown;
    lastShot = newest;
    return changed;
  }

  // --- Barrel smoke ---
  const points = [], smoking = [];
  const eye = new THREE.Vector3(), muzzle = new THREE.Vector3(), upward = new THREE.Vector3(), east = new THREE.Vector3(), south = new THREE.Vector3();
  const here = new THREE.Vector3(), ahead = new THREE.Vector3(), side = new THREE.Vector3(), turnBack = new THREE.Quaternion();
  const ropePoint = (n, out) => out.copy(muzzle).addScaledVector(east, points[n].x).addScaledVector(upward, points[n].y).addScaledVector(south, points[n].z);
  /** Lays a rope from `muzzle` seen from `eye`; `turn` takes world directions into the space the mesh is drawn in. */
  function layRope(mesh, seed, age, turn) {
    const count = barrelSmokeAt(seed, age, points);
    mesh.visible = count > 1 && particles.ready;
    if (!mesh.visible) return;
    upward.set(0, 1, 0); east.set(1, 0, 0); south.set(0, 0, 1);
    if (turn) for (const way of [upward, east, south]) way.applyQuaternion(turn);
    const { position, rope } = mesh.geometry.attributes;
    for (let n = 0; n < count; n++) {
      ropePoint(n, here);
      ropePoint(n < count - 1 ? n + 1 : n - 1, ahead).sub(here);
      if (n === count - 1) ahead.negate();
      side.crossVectors(ahead, place.copy(eye).sub(here));
      side.multiplyScalar(points[n].radius / Math.max(1e-6, side.length()));
      position.setXYZ(n * 2, here.x - side.x, here.y - side.y, here.z - side.z);
      position.setXYZ(n * 2 + 1, here.x + side.x, here.y + side.y, here.z + side.z);
      rope.setXY(n * 2, -1, points[n].alpha);
      rope.setXY(n * 2 + 1, 1, points[n].alpha);
    }
    mesh.geometry.setDrawRange(0, (count - 1) * 6);
    position.needsUpdate = rope.needsUpdate = true;
  }
  /** Returns whether any smokes in the world (the one in hand is drawn with the gun). A gun that is put away takes its smoke along. */
  function drawSmoke(shots, held, camera, muzzleOf, ownMuzzle) {
    let used = 0;
    smoking.length = 0;
    if (ownRope) ownRope.visible = false;
    for (let n = shots ? shots.until - 1 : -1; n >= 0; n--) {
      const shot = shots.rows[n], age = shots.at - shot.seconds, who = shot.shooter ?? -1;
      if (age >= BARREL_SMOKE_SECONDS || shot.seconds < shots.since) break;
      if (!shot.smokes || !(age >= 0) || smoking.includes(who)) continue;
      smoking.push(who);
      if (who < 0 && held !== undefined && (shot.weapon ?? 0) !== held) continue;
      const seed = seedOf(shot.start, 31);
      if (who < 0 && ownRope && ownMuzzle?.(muzzle)) {
        eye.set(0, 0, 0);
        layRope(ownRope, seed, age, turnBack.copy(camera.quaternion).invert());
      } else if (used < MAX_ROPES && muzzleOf?.(shot.shooter, muzzle) && muzzle.distanceTo(camera.position) < ROPE_REACH) {
        eye.copy(camera.position);
        layRope(ropes[used++], seed, age, null);
      }
    }
    for (let n = used; n < MAX_ROPES; n++) ropes[n].visible = false;
    return used > 0;
  }

  const blood = [];
  return {
    /** The pictures every map shares: a view that closes must not free them. */
    textures: [particles.texture, decals.texture, skins.texture],
    /**
     * Shows the moment in `pose` and returns whether the picture of the world changes. `height` is the picture's, in pixels.
     * `muzzleOf(shooter, target)` puts the muzzle of a gun in the world into `target` (the player's for undefined) and says
     * whether it is in view; `ownMuzzle(target)` does the same for the gun in hand, in the space it is drawn in. `mirrored`
     * is a gun held in the left hand; `firstPerson` looks through the player's eyes.
     */
    update(pose, camera, { height = 1080, muzzleOf = null, ownMuzzle = null, mirrored = false, firstPerson = false } = {}) {
      const impacts = pose.impacts ?? NONE, tracers = pose.tracers ?? NONE, shots = pose.shots ?? null;
      blood.length = 0;
      for (const ev of impacts) if (isBloodImpact(ev)) blood.push(ev);
      let changing = updateBlood(blood);
      if (!impacts.length && !tracers.length && !shots?.until &&
        !marks.count && !cracks.count && !bits.visible && !streaks.visible && !casingsShown && !ropes[0].visible && !ownRope?.visible) return changing;
      const relit = impacts.length > blood.length && readLights();
      changing = drawMarks(impacts, relit) || changing;
      marks.visible = marks.count > 0 && decals.ready;
      cracks.visible = cracks.count > 0 && decals.ready;
      const bitCount = bitCards.geometry.instanceCount = drawBits(impacts, height, camera, relit, firstPerson);
      bits.visible = bitCount > 0 && particles.ready;
      const streakTotal = streakCards.geometry.instanceCount = drawStreaks(tracers, shots);
      streaks.visible = streakTotal > 0 && particles.ready;
      changing = drawCasings(shots, mirrored) || changing;
      changing = drawSmoke(shots, pose.weapon, camera, muzzleOf, ownMuzzle) || changing;
      return changing || bitCount > 0 || streakTotal > 0;
    },
    dispose() {
      closed = true;
      for (const entry of [particles, decals, skins]) entry.waiting.delete(arrived);
      empty.dispose();
    },
  };
}
