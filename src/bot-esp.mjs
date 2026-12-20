import * as THREE from 'three';
import { screenSize } from './screen-target.mjs';
import { BOT_HEIGHT, MAX_PRACTICE_BOTS } from './match.mjs';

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
  let vertices = 0;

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

  function draw(renderer, camera, pose) {
    const { width, height } = screenSize(renderer);
    const dx = 2 / width;
    const dy = 2 / height;
    const rows = pose.bots;
    const enemyOnly = pose.practiceBots || rows.length <= 5;
    camera.updateMatrixWorld();
    vertices = 0;
    for (let i = 0; i < Math.min(rows.length, MAX_PRACTICE_BOTS); i++) {
      const [x, y, z, , , health] = rows[i];
      if (!(health > 0)) continue;
      head.set(x, y + BOT_HEIGHT, z).project(camera);
      feet.set(x, y, z).project(camera);
      if (head.z < -1 || head.z > 1 || feet.z < -1 || feet.z > 1) continue;
      const top = Math.max(head.y, feet.y);
      const bottom = Math.min(head.y, feet.y);
      if (top - bottom < 12 * dy || top < -1 || bottom > 1) continue;
      const horizontalPad = (top - bottom) * height / width * 0.23;
      const left = Math.min(feet.x, head.x) - horizontalPad;
      const right = Math.max(feet.x, head.x) + horizontalPad;
      if (right < -1 || left > 1) continue;
      const armX = (right - left) * 0.28;
      const armY = (top - bottom) * 0.21;
      const tint = enemyOnly || i >= 4 ? enemy : ally;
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
