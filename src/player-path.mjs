// The way the player went, drawn into the map while the free camera (or Follow, or Wide) is on: coloured by how fast he was, with a dot
// where he jumped and a red one where he got a kill, to place a camera along it. It is part of the editor's own drawing like the camera
// path (camera-path-preview.mjs), so no still and no render has it.
import * as THREE from 'three';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js';
import { rangeSpan } from './film-marks.mjs';
import { SOURCE_UNITS_PER_METER } from './movement.mjs';

/** Without marks the path is this long on both sides of the playhead. */
export const AROUND_SECONDS = 5;
const STEPS = 1000;            // the most pieces a path is made of
const DOTS = 200;
const FEET = 0.08;             // over the floor
const LEAP = 3;                // metres in one step: a teleport or a respawn, not a way he went
// Units a second and the colour there; standing still is blue, a run yellow, a fast bhop red.
const RAMP = [[0, [0.29, 0.49, 1]], [150, [0.31, 0.82, 0.77]], [250, [1, 0.89, 0.48]], [400, [1, 0.35, 0.24]]];

/** The colour of a speed in units a second, as [r, g, b]. */
export function pathColor(units, out = []) {
  let i = 1;
  while (i < RAMP.length - 1 && RAMP[i][0] < units) i++;
  const [low, a] = RAMP[i - 1], [high, b] = RAMP[i], u = Math.min(1, Math.max(0, (units - low) / (high - low)));
  for (let c = 0; c < 3; c++) out[c] = a[c] + (b[c] - a[c]) * u;
  return out;
}
/** The film seconds that are drawn: between the marks, or around the playhead in steps of a second, so playing does not build it every frame. */
export function pathWindow(range, time, duration) {
  if (range) { const { start, end } = rangeSpan(range, duration); return [start, end]; }
  const middle = Math.round(time);
  return [Math.max(0, middle - AROUND_SECONDS), Math.min(duration, middle + AROUND_SECONDS)];
}
/**
 * The path over [from, to] film seconds: { lines: [x, y, z, x, y, z, ...], colors, jumps, kills }, with a pair of ends for every piece.
 * `placeAt(film)` is where he is, `unitsAt(film)` how fast, `cut(a, b)` whether the film jumps in between, `jumps` and `kills` film seconds.
 */
export function playerPath(from, to, { placeAt, unitsAt, cut = () => false, jumps = [], kills = [] }) {
  const lines = [], colors = [], count = Math.max(1, Math.min(STEPS, Math.ceil((to - from) * 32)));
  let last = null;
  for (let i = 0; i <= count; i++) {
    const t = from + (to - from) * i / count, at = placeAt(t);
    if (!at) { last = null; continue; }
    const here = { t, x: at.x, y: at.y + FEET, z: at.z, color: pathColor(unitsAt(t)) };
    if (last && !cut(last.t, t) && Math.hypot(here.x - last.x, here.y - last.y, here.z - last.z) < LEAP) {
      lines.push(last.x, last.y, last.z, here.x, here.y, here.z);
      colors.push(...last.color, ...here.color);
    }
    last = here;
  }
  const dots = times => times.filter(t => t >= from && t <= to).slice(0, DOTS).flatMap(t => { const at = placeAt(t); return at ? [at.x, at.y + FEET, at.z] : []; });
  return { lines, colors, jumps: dots(jumps), kills: dots(kills) };
}

/** Answers the path for the film as it is now, the same object until something about it changes. `kills()` are take seconds. */
export function createPlayerPath({ editor, replay, kills }) {
  let made = null, key = [];
  return () => {
    const take = replay();
    if (!take) return null;
    const { film, clock, time, duration } = editor;
    const [from, to] = pathWindow(film.range, time, duration), next = [take, clock, film.actors, from, to];
    if (made && next.every((value, i) => value === key[i])) return made;
    key = next;
    const { frames, tickRate } = take, occurs = t => clock.occurrences(t).map(({ f }) => f);
    return made = playerPath(from, to, {
      placeAt: t => editor.subjectAt(t, { subject: undefined, rig: 'own' }),
      unitsAt(t) { const frame = frames[Math.min(frames.length - 1, Math.round(clock.takeAt(t) * tickRate))]; return Math.hypot(frame.vx ?? 0, frame.vz ?? 0) * SOURCE_UNITS_PER_METER; },
      cut: (a, b) => clock.cutBetween(a, b),
      jumps: (take.events ?? []).filter(event => event.type !== 'edgebug').flatMap(event => occurs(event.tick / tickRate)), kills: kills().flatMap(occurs),
    });
  };
}

/** Draws what createPlayerPath answers. The buffers are made once and filled again. */
export function createPlayerPathView(scene, texture) {
  let group = null, line, jumps, kills, shown = null;
  const overlay = { toneMapped: false, depthTest: false, depthWrite: false, transparent: true };
  function build() {
    group = new THREE.Group();
    group.name = 'Player Path';
    const geometry = new LineSegmentsGeometry().setPositions(new Float32Array(STEPS * 6)).setColors(new Float32Array(STEPS * 6));
    line = new LineSegments2(geometry, new LineMaterial({ vertexColors: true, linewidth: 3, opacity: 0.85, ...overlay }));
    const dots = (color, size) => {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(DOTS * 3), 3));
      return new THREE.Points(geometry, new THREE.PointsMaterial({ size, sizeAttenuation: false, color, map: texture(), alphaTest: 0.5, ...overlay, transparent: false }));
    };
    jumps = dots('#ffffff', 10);
    kills = dots('#ff4a3d', 15);
    for (const [order, node] of [line, jumps, kills].entries()) { node.renderOrder = 1990 + order; node.frustumCulled = false; group.add(node); }
    scene.add(group);
  }
  const fill = (attribute, values) => { const { array } = attribute.data ?? attribute; array.set(values.length > array.length ? values.slice(0, array.length) : values); (attribute.data ?? attribute).needsUpdate = true; };
  return {
    /** True when the scene changed. */
    show(path) {
      if (!path) { const was = Boolean(group?.visible); if (group) group.visible = false; return was; }
      if (!group) build();
      const back = !group.visible;
      group.visible = true;
      if (path === shown) return back;
      shown = path;
      const { geometry } = line;
      fill(geometry.attributes.instanceStart, path.lines);
      fill(geometry.attributes.instanceColorStart, path.colors);
      geometry.instanceCount = Math.min(STEPS, path.lines.length / 6);
      for (const [node, values] of [[jumps, path.jumps], [kills, path.kills]]) { fill(node.geometry.attributes.position, values); node.geometry.setDrawRange(0, values.length / 3); node.visible = values.length > 0; }
      return true;
    },
    hide() { if (group) group.visible = false; },
    dispose() {
      group?.traverse(node => { node.geometry?.dispose(); node.material?.map?.dispose(); node.material?.dispose(); });
      group?.removeFromParent();
      group = shown = null;
    },
  };
}
