import * as THREE from 'three';
import { Line2 } from 'three/addons/lines/Line2.js';
import { LineGeometry } from 'three/addons/lines/LineGeometry.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js';
import { cameraForward, sampleCameraPath } from './editor-camera.mjs';
import { createPlayerPathView } from './player-path.mjs';

// The replay editor's camera path drawn into the map while the free camera is active: the curve the
// camera travels, a dot and the camera's own frame at every key, and a mark where the film is now. It draws over
// walls so a path behind cover stays visible, and renders never include it. `poseAt(t)` is where the film's camera
// really is (camera-rig.mjs pathCameraAt), so a camera that watches or rides with the player is drawn where it goes.

const PATH_COLOR = '#ffcf4a';
const KEY_COLOR = '#ffffff';
const NOW_COLOR = '#ff6a3d';
const SAMPLES_PER_SECOND = 30;
const SAMPLE_LIMIT = 4000;
const AIM_LENGTH = 0.7;
const DEGREES = 180 / Math.PI;

/** Positions along the path, sampled evenly in take time, as a flat [x, y, z, ...] array. */
export function cameraPathPoints(keys, interpolation = 'smooth', poseAt = t => sampleCameraPath(keys, t, interpolation)) {
  if (!(keys?.length > 1)) return [];
  const start = keys[0].t;
  const span = keys.at(-1).t - start;
  const count = Math.max(2, Math.min(SAMPLE_LIMIT, Math.ceil(span * SAMPLES_PER_SECOND) + 1));
  const points = [];
  for (let i = 0; i < count; i++) {
    const pose = poseAt(start + span * i / (count - 1));
    points.push(pose.x, pose.y, pose.z);
  }
  return points;
}

/**
 * Continuous runs of curve points split across `hold` cuts so hard cuts never draw a connecting line. `rides` says the camera
 * moves with the player, so a held key travels too and gets a line of its own.
 */
export function cameraPathRuns(keys, interpolation = 'smooth', poseAt = t => sampleCameraPath(keys, t, interpolation), rides = false) {
  if (!(keys?.length > 1)) return [];
  const hasHold = keys.slice(0, -1).some(key => key.ease === 'hold');
  if (!hasHold) {
    const points = cameraPathPoints(keys, interpolation, poseAt);
    return points.length >= 6 ? [points] : [];
  }
  const runs = [];
  let current = [];
  for (let i = 0; i < keys.length - 1; i++) {
    const a = keys[i];
    const b = keys[i + 1];
    const held = a.ease === 'hold';
    if (held) {
      if (current.length >= 6) runs.push(current);
      current = [];
      if (!rides) continue;
    }
    const span = Math.max(b.t - a.t, 1e-6);
    const steps = Math.max(2, Math.min(SAMPLE_LIMIT, Math.ceil(span * SAMPLES_PER_SECOND) + 1));
    for (let s = current.length ? 1 : 0; s < steps; s++) {
      // A held key's own line stops just short of the cut.
      const pose = poseAt(a.t + span * s / (steps - 1) - (held && s === steps - 1 ? 1e-4 : 0));
      current.push(pose.x, pose.y, pose.z);
    }
    if (held) {
      runs.push(current);
      current = [];
    }
  }
  if (current.length >= 6) runs.push(current);
  return runs;
}

/**
 * A camera at `pose` as thick strokes, a flat [x, y, z, ...] list of line ends: four edges from the lens to the frame it sees, the
 * frame, and a tick on its upper side. Wide lenses make wide frames, so the shot reads from outside.
 */
export function cameraFrame({ x, y, z, yaw, pitch, roll = 0, fov = 90 }, length = AIM_LENGTH) {
  const forward = cameraForward(yaw, pitch);
  // Level right, and the up that goes with it; the roll turns both round the way it looks.
  const right = { x: Math.cos(yaw), y: 0, z: -Math.sin(yaw) };
  const up = { x: right.y * forward.z - right.z * forward.y, y: right.z * forward.x - right.x * forward.z, z: right.x * forward.y - right.y * forward.x };
  const cos = Math.cos(roll), sin = Math.sin(roll);
  // The field of view is that of a 4:3 picture; the frame drawn is the 16:9 one round it.
  const half = Math.tan(Math.min(150, fov) / 2 / DEGREES) * 0.75 * length;
  const corner = (across, over) => {
    const a = across * cos - over * sin, o = across * sin + over * cos;
    return [x + forward.x * length + right.x * a + up.x * o, y + forward.y * length + right.y * a + up.y * o, z + forward.z * length + right.z * a + up.z * o];
  };
  const wide = half * 16 / 9;
  const corners = [corner(-wide, half), corner(wide, half), corner(wide, -half), corner(-wide, -half)];
  const lines = [];
  corners.forEach((point, index) => lines.push(x, y, z, ...point, ...point, ...corners[(index + 1) % 4]));
  return [...lines, ...corner(-half * 0.3, half), ...corner(0, half * 1.35), ...corner(0, half * 1.35), ...corner(half * 0.3, half)];
}

function dotTexture() {
  const size = 32;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const distance = Math.hypot(x + 0.5 - size / 2, y + 0.5 - size / 2) / (size / 2);
      const index = (y * size + x) * 4;
      // A white dot with a dark rim, so it reads on bright and dark walls.
      const shade = distance < 0.62 ? 255 : 20;
      data[index] = data[index + 1] = data[index + 2] = shade;
      data[index + 3] = distance < 1 ? 255 : 0;
    }
  }
  const texture = new THREE.DataTexture(data, size, size);
  texture.needsUpdate = true;
  return texture;
}

export function createCameraPathPreview(scene) {
  let keys;
  let interpolation;
  let math;
  let rig;
  let layer;
  let poseAt;
  // Where the film is on the path now.
  let now, nowTime;
  const player = createPlayerPathView(scene, dotTexture);

  function clear() {
    if (!layer) return;
    layer.traverse(node => {
      node.geometry?.dispose();
      node.material?.map?.dispose();
      node.material?.dispose();
    });
    layer.removeFromParent();
    layer = now = undefined;
  }

  function build() {
    const group = new THREE.Group();
    group.name = 'Camera Path Preview';
    group.renderOrder = 2000;
    const overlay = { toneMapped: false, depthTest: false, depthWrite: false, transparent: true };
    const runs = cameraPathRuns(keys, interpolation, poseAt, ['follow', 'orbit', 'eyes', 'mount'].includes(rig));
    const poses = keys.map(key => poseAt(key.t));
    for (const points of runs) {
      const line = new Line2(new LineGeometry().setPositions(points),
        new LineMaterial({ color: PATH_COLOR, linewidth: 3.5, opacity: 0.95, ...overlay }));
      line.computeLineDistances();
      line.renderOrder = 2000;
      line.frustumCulled = false;
      group.add(line);
    }
    const aims = [];
    for (const pose of poses) aims.push(...cameraFrame(pose));
    // Thick strokes, so a key reads as a camera looking somewhere even from far away.
    const aimLines = new LineSegments2(new LineSegmentsGeometry().setPositions(aims),
      new LineMaterial({ color: KEY_COLOR, linewidth: 2, opacity: 0.9, ...overlay }));
    aimLines.renderOrder = 2001;
    aimLines.frustumCulled = false;
    group.add(aimLines);
    const dotGeometry = new THREE.BufferGeometry();
    dotGeometry.setAttribute('position', new THREE.Float32BufferAttribute(poses.flatMap(pose => [pose.x, pose.y, pose.z]), 3));
    // Fixed-size dots: a dot at the camera's own position is behind the near plane, so it never fills the view.
    const dots = new THREE.Points(dotGeometry, new THREE.PointsMaterial({
      size: 16, sizeAttenuation: false, map: dotTexture(), alphaTest: 0.5, ...overlay, transparent: false,
    }));
    dots.renderOrder = 2002;
    dots.frustumCulled = false;
    group.add(dots);
    if (keys.length > 1) {
      const place = new THREE.BufferGeometry();
      place.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0], 3));
      now = new THREE.Points(place, new THREE.PointsMaterial({ size: 12, sizeAttenuation: false, color: NOW_COLOR, map: dotTexture(), alphaTest: 0.5, ...overlay, transparent: false }));
      now.renderOrder = 2003;
      now.frustumCulled = false;
      now.visible = false;
      group.add(now);
    }
    nowTime = undefined;
    return group;
  }

  /** Builds the path again when it is another one. Returns true when the scene changed. */
  function follow(preview) {
    const nextKeys = preview?.keys?.length ? preview.keys : undefined;
    if (nextKeys === keys && (!nextKeys || (preview.interpolation === interpolation && preview.math === math && preview.rig === rig))) return false;
    const previous = layer;
    clear();
    keys = nextKeys;
    interpolation = preview?.interpolation;
    math = preview?.math;
    rig = preview?.rig;
    if (keys) {
      poseAt = preview.poseAt ?? (t => sampleCameraPath(keys, t, interpolation, math));
      layer = build();
      scene.add(layer);
    }
    return Boolean(previous || layer);
  }

  return {
    /**
     * Shows `preview` ({ keys, interpolation, math, rig, poseAt } or undefined; without `poseAt` the keys' own path). Rebuilt only
     * when the path itself changes; at `time` it marks where the film is. `player` is the way the player went (player-path.mjs).
     * Returns true when the scene changed.
     */
    show(preview, time) {
      const walked = player.show(preview?.player), rebuilt = follow(preview) || walked;
      if (!layer) return rebuilt;
      const shown = !layer.visible;
      layer.visible = true;
      if (!now || time === nowTime) return rebuilt || shown;
      nowTime = time;
      now.visible = time > keys[0].t && time < keys.at(-1).t;
      if (now.visible) now.position.copy(poseAt(time));
      return true;
    },
    /** Out of the way of a frame that shows the film (the camera monitor), without taking it apart. */
    hide() { if (layer) layer.visible = false; player.hide(); },
    dispose() { clear(); player.dispose(); },
  };
}
