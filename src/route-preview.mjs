import * as THREE from 'three';
import { Line2 } from 'three/addons/lines/Line2.js';
import { LineGeometry } from 'three/addons/lines/LineGeometry.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';

const groundColor = new THREE.Color('#70e6d3');
const airColor = new THREE.Color('#f3c989');

function addRoutePath(preview, poses) {
  const positions = [];
  const colors = [];
  for (const pose of poses) {
    const y = pose.y + 0.10;
    const last = positions.length - 3;
    if (last >= 0 && Math.hypot(pose.x - positions[last], y - positions[last + 1], pose.z - positions[last + 2]) < 0.02) continue;
    positions.push(pose.x, y, pose.z);
    const color = pose.grounded ? groundColor : airColor;
    colors.push(color.r, color.g, color.b);
  }
  if (positions.length < 6) return;

  const geometry = new LineGeometry().setPositions(positions).setColors(colors);
  const material = new LineMaterial({ vertexColors: true, linewidth: 2.5, toneMapped: false, depthWrite: false });
  const line = new Line2(geometry, material);
  line.name = 'Calculated Route Path';
  preview.add(line);
}

function addRouteMarkers(preview, start, points) {
  const markers = [...(start ? [start] : []), ...points];
  if (!markers.length) return;

  const geometry = new THREE.RingGeometry(0.17, 0.225, 36);
  const startMaterial = start && new THREE.MeshBasicMaterial({ color: groundColor, toneMapped: false, depthWrite: false });
  const targetMaterial = points.length && new THREE.MeshBasicMaterial({ color: airColor, toneMapped: false, depthWrite: false });
  for (const [index, marker] of markers.entries()) {
    const mesh = new THREE.Mesh(geometry, start && index === 0 ? startMaterial : targetMaterial);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(marker.x, marker.y + 0.06, marker.z);
    if (index === markers.length - 1 && points.length) mesh.scale.setScalar(1.35);
    preview.add(mesh);
  }
}

export function createRoutePreview(scene) {
  let points;
  let poses;
  let layer;

  function dispose() {
    if (!layer) return;
    const geometries = new Set();
    const materials = new Set();
    for (const node of layer.children) {
      geometries.add(node.geometry);
      materials.add(node.material);
    }
    for (const geometry of geometries) geometry.dispose();
    for (const material of materials) material.dispose();
    layer.removeFromParent();
    layer = undefined;
  }

  return {
    show(preview) {
      if (preview?.points === points && preview?.poses === poses) return false;
      const previous = layer;
      dispose();
      points = preview?.points;
      poses = preview?.poses;
      if (points?.length || poses?.length) {
        layer = new THREE.Group();
        layer.name = 'Calculated Route Preview';
        addRouteMarkers(layer, poses?.[0], points ?? []);
        if (poses?.length > 1) addRoutePath(layer, poses);
        scene.add(layer);
      }
      return Boolean(previous || layer);
    },
    dispose,
  };
}
