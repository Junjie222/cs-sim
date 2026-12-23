import * as THREE from 'three';
import { screenSize } from './screen-target.mjs';
import { alliedBotCount, BOT_HEIGHT, MAX_PRACTICE_BOTS } from './match.mjs';
import { CS2_HITBOXES } from './cs2-hitbox-data.mjs';

const outline = new THREE.Color(0x111019);
const enemy = new THREE.Color(0xf5a2bc);
const ally = new THREE.Color(0x8cdcd8);
const lowHealth = new THREE.Color(0xf05262);
const fullHealth = new THREE.Color(0xa6f577);

export function createBotEsp() {
  const scene = new THREE.Scene();
  scene.name = 'Bot ESP';
  const screen = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 2);
  screen.position.z = 1;
  const geometry = new THREE.BufferGeometry();
  const position = new THREE.BufferAttribute(new Float32Array(MAX_PRACTICE_BOTS * 18 * 6 * 3), 3).setUsage(THREE.DynamicDrawUsage);
  const color = new THREE.BufferAttribute(new Float32Array(position.array.length), 3).setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('position', position);
  geometry.setAttribute('color', color);
  const material = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false, depthTest: false, depthWrite: false });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  scene.add(mesh);
  const head = new THREE.Vector3();
  const feet = new THREE.Vector3();
  const healthColor = new THREE.Color();
  const headView = new THREE.Vector3();
  const feetView = new THREE.Vector3();
  const capsuleEnd = new THREE.Vector3();
  const bounds = { left: 0, right: 0, bottom: 0, top: 0 };
  let vertices = 0;

  // The screen rectangle around an agent's hitbox capsules, in `bounds`. False when part of it is behind the camera.
  function capsuleBounds(ends, x, y, z, yaw, camera) {
    const view = camera.matrixWorldInverse, scaleX = camera.projectionMatrix.elements[0], scaleY = camera.projectionMatrix.elements[5];
    const shiftX = camera.projectionMatrix.elements[8], shiftY = camera.projectionMatrix.elements[9];
    const cos = Math.cos(yaw), sin = Math.sin(yaw);
    bounds.left = bounds.bottom = Infinity;
    bounds.right = bounds.top = -Infinity;
    for (let i = 0; i < CS2_HITBOXES.length; i++) {
      const { radius } = CS2_HITBOXES[i];
      for (let at = i * 6; at < i * 6 + 6; at += 3) {
        capsuleEnd.set(x + ends[at] * cos + ends[at + 2] * sin, y + ends[at + 1], z - ends[at] * sin + ends[at + 2] * cos).applyMatrix4(view);
        const depth = -capsuleEnd.z;
        if (depth < camera.near * 1.5 + radius) return false;
        const ndcX = capsuleEnd.x * scaleX / depth - shiftX, ndcY = capsuleEnd.y * scaleY / depth - shiftY;
        bounds.left = Math.min(bounds.left, ndcX - radius * scaleX / depth);
        bounds.right = Math.max(bounds.right, ndcX + radius * scaleX / depth);
        bounds.bottom = Math.min(bounds.bottom, ndcY - radius * scaleY / depth);
        bounds.top = Math.max(bounds.top, ndcY + radius * scaleY / depth);
      }
    }
    return true;
  }

  // Projects a world point to NDC. A point behind the near plane is pulled along the segment to `other` until it sits
  // just in front of it, so a box the camera is inside or standing on keeps its true screen size and never flips.
  function projectClipped(out, view, other, camera) {
    if (view.z > -camera.near * 1.5) {
      const edge = -camera.near * 1.5;
      const t = (edge - view.z) / (other.z - view.z);
      out.copy(view).lerp(other, Math.min(1, Math.max(0, t)));
      out.z = edge;
    } else out.copy(view);
    return out.applyMatrix4(camera.projectionMatrix);
  }

  function vertex(x, y, tint) {
    position.setXYZ(vertices, x, y, 0);
    color.setXYZ(vertices++, tint.r, tint.g, tint.b);
  }

  function rect(left, bottom, right, top, tint) {
    vertex(left, bottom, tint);
    vertex(right, bottom, tint);
    vertex(right, top, tint);
    vertex(left, bottom, tint);
    vertex(right, top, tint);
    vertex(left, top, tint);
  }

  // `hitboxes(index)` gives a bot's CS2 capsules in its own frame; the box then encloses those instead of a fixed height.
  function draw(renderer, camera, pose, hitboxes = null) {
    const { width, height } = screenSize(renderer);
    const dx = 2 / width;
    const dy = 2 / height;
    const rows = pose.bots;
    const allies = alliedBotCount(pose);
    camera.updateMatrixWorld();
    vertices = 0;
    for (let i = 0; i < Math.min(rows.length, MAX_PRACTICE_BOTS); i++) {
      const [x, y, z, yaw, , health] = rows[i];
      // Somebody of the film stands in for him (staged-scene.mjs).
      if (!(health > 0) || (pose.hiddenBots >> i & 1)) continue;
      headView.set(x, y + BOT_HEIGHT, z).applyMatrix4(camera.matrixWorldInverse);
      feetView.set(x, y, z).applyMatrix4(camera.matrixWorldInverse);
      if (headView.z > -camera.near * 1.5 && feetView.z > -camera.near * 1.5) continue;
      projectClipped(head, headView.clone(), feetView, camera);
      projectClipped(feet, feetView.clone(), headView, camera);
      if (head.z > 1 || feet.z > 1) continue;
      const fitted = hitboxes !== null && capsuleBounds(hitboxes(i), x, y, z, yaw, camera);
      const top = fitted ? bounds.top : Math.max(head.y, feet.y);
      const bottom = fitted ? bounds.bottom : Math.min(head.y, feet.y);
      if (top - bottom < 12 * dy || top < -1 || bottom > 1) continue;
      const horizontalPad = (top - bottom) * height / width * 0.23;
      const left = fitted ? bounds.left : Math.min(feet.x, head.x) - horizontalPad;
      const right = fitted ? bounds.right : Math.max(feet.x, head.x) + horizontalPad;
      if (right < -1 || left > 1) continue;
      const armX = (right - left) * 0.28;
      const armY = (top - bottom) * 0.21;
      const tint = i >= allies ? enemy : ally;
      for (const [edgeX, directionX] of [[left, 1], [right, -1]]) {
        for (const [edgeY, directionY] of [[bottom, 1], [top, -1]]) {
          const innerX = edgeX + armX * directionX;
          const innerY = edgeY + armY * directionY;
          const x0 = Math.min(edgeX, innerX);
          const x1 = Math.max(edgeX, innerX);
          const y0 = Math.min(edgeY, innerY);
          const y1 = Math.max(edgeY, innerY);
          rect(x0 - dx, edgeY - 1.5 * dy, x1 + dx, edgeY + 1.5 * dy, outline);
          rect(edgeX - 1.5 * dx, y0 - dy, edgeX + 1.5 * dx, y1 + dy, outline);
          rect(x0, edgeY - 0.5 * dy, x1, edgeY + 0.5 * dy, tint);
          rect(edgeX - 0.5 * dx, y0, edgeX + 0.5 * dx, y1, tint);
        }
      }
      const fraction = Math.min(1, health / 100);
      rect(left - 7 * dx, bottom - dy, left - 3 * dx, top + dy, outline);
      rect(left - 6 * dx, bottom, left - 4 * dx, bottom + fraction * (top - bottom), healthColor.copy(lowHealth).lerp(fullHealth, fraction));
    }
    if (!vertices) return;
    position.needsUpdate = color.needsUpdate = true;
    geometry.setDrawRange(0, vertices);
    const autoClear = renderer.autoClear;
    try {
      renderer.autoClear = false;
      renderer.render(scene, screen);
    } finally {
      renderer.autoClear = autoClear;
    }
  }

  // Its first draw would otherwise finish linking the program synchronously mid-round (~270-300 ms on ANGLE).
  // Compile on the parallel path, then draw one zero-area triangle to the canvas: nothing shows, but the draw
  // takes the program's first-use path ahead of time.
  async function warm(renderer) {
    await renderer.compileAsync(scene, screen);
    vertices = 0;
    for (let i = 0; i < 3; i++) vertex(0, 0, outline);
    position.needsUpdate = color.needsUpdate = true;
    geometry.setDrawRange(0, vertices);
    const autoClear = renderer.autoClear;
    const previousTarget = renderer.getRenderTarget();
    try {
      renderer.autoClear = false;
      renderer.setRenderTarget(null);
      renderer.render(scene, screen);
    } finally {
      renderer.autoClear = autoClear;
      renderer.setRenderTarget(previousTarget);
    }
  }
  return { draw, warm, dispose() { geometry.dispose(); material.dispose(); } };
}
