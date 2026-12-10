import * as THREE from 'three';
import { Line2 } from 'three/addons/lines/Line2.js';
import { LineGeometry } from 'three/addons/lines/LineGeometry.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js';
import { cameraForward, sampleCameraPath } from './editor-camera.mjs';

// The replay editor's camera path drawn into the map while the free camera is active: the curve the
// camera travels, a dot at every key and a short stroke showing where each key looks. It draws over
// walls so a path behind cover stays visible, and renders never include it.

const PATH_COLOR = '#ffcf4a';
const KEY_COLOR = '#ffffff';
const SAMPLES_PER_SECOND = 30;
const SAMPLE_LIMIT = 4000;
const AIM_LENGTH = 0.9;

/** Positions along the path, sampled evenly in take time, as a flat [x, y, z, ...] array. */
export function cameraPathPoints(keys, interpolation = 'smooth') {
  if (!(keys?.length > 1)) return [];
  const start = keys[0].t;
  const span = keys.at(-1).t - start;
  const count = Math.max(2, Math.min(SAMPLE_LIMIT, Math.ceil(span * SAMPLES_PER_SECOND) + 1));
  const points = [];
  for (let i = 0; i < count; i++) {
    const pose = sampleCameraPath(keys, start + span * i / (count - 1), interpolation);
    points.push(pose.x, pose.y, pose.z);
  }
  return points;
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
  let layer;

  function dispose() {
    if (!layer) return;
    layer.traverse(node => {
      node.geometry?.dispose();
      node.material?.map?.dispose();
      node.material?.dispose();
    });
    layer.removeFromParent();
    layer = undefined;
  }

  function build() {
    const group = new THREE.Group();
    group.name = 'Camera Path Preview';
    group.renderOrder = 2000;
    const overlay = { toneMapped: false, depthTest: false, depthWrite: false, transparent: true };
    const points = cameraPathPoints(keys, interpolation);
    if (points.length >= 6) {
      const line = new Line2(new LineGeometry().setPositions(points),
        new LineMaterial({ color: PATH_COLOR, linewidth: 3.5, opacity: 0.95, ...overlay }));
      line.computeLineDistances();
      line.renderOrder = 2000;
      line.frustumCulled = false;
      group.add(line);
    }
    const aims = [];
    for (const key of keys) {
      const forward = cameraForward(key.yaw, key.pitch);
      aims.push(key.x, key.y, key.z, key.x + forward.x * AIM_LENGTH, key.y + forward.y * AIM_LENGTH, key.z + forward.z * AIM_LENGTH);
    }
    // Thick strokes, so a key reads as a camera looking somewhere even from far away.
    const aimLines = new LineSegments2(new LineSegmentsGeometry().setPositions(aims),
      new LineMaterial({ color: KEY_COLOR, linewidth: 3, opacity: 0.95, ...overlay }));
    aimLines.renderOrder = 2001;
    aimLines.frustumCulled = false;
    group.add(aimLines);
    const dotGeometry = new THREE.BufferGeometry();
    dotGeometry.setAttribute('position', new THREE.Float32BufferAttribute(keys.flatMap(key => [key.x, key.y, key.z]), 3));
    // Fixed-size dots: a dot at the camera's own position is behind the near plane, so it never fills the view.
    const dots = new THREE.Points(dotGeometry, new THREE.PointsMaterial({
      size: 16, sizeAttenuation: false, map: dotTexture(), alphaTest: 0.5, ...overlay, transparent: false,
    }));
    dots.renderOrder = 2002;
    dots.frustumCulled = false;
    group.add(dots);
    return group;
  }

  return {
    /** Shows `preview` ({ keys, interpolation } or undefined). Returns true when the scene changed. */
    show(preview) {
      const nextKeys = preview?.keys?.length ? preview.keys : undefined;
      if (nextKeys === keys && (!nextKeys || preview.interpolation === interpolation)) return false;
      const previous = layer;
      dispose();
      keys = nextKeys;
      interpolation = preview?.interpolation;
      if (keys) {
        layer = build();
        scene.add(layer);
      }
      return Boolean(previous || layer);
    },
    dispose,
  };
}
