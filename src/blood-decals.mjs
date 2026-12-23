// Draws the blood impacts (src/blood.mjs) as CS2's own blood decals, from assets/blood-decals/blood-atlas.png
// (tools/cs2/export-blood-decals.py). Each decal multiplies the surface under it, so blood stays as dark as the wall
// or floor it is on, in shade or in light, the way a stain does.
import * as THREE from 'three';
import { BLOOD_FLOOR_FADES, decalFrame } from './blood.mjs';
import { BLOOD_ATLAS_GRID } from './blood-decal-table.mjs';
import { MAX_IMPACTS } from './shot-log.mjs';

export const BLOOD_ATLAS_URL = 'assets/blood-decals/blood-atlas.png';
const MAX_BLOOD_DECALS = MAX_IMPACTS;
// Wall blood stays like a bullet hole: 38 s, then a 7 s fade.
const WALL_HOLD = 38;
const WALL_FADE = 7;

export const isBloodImpact = ev => ev?.kind === 'blood' || ev?.kind === 'bloodfloor';

/** How visible a blood impact is at its age: 0 before it lands and after it is gone. */
export function bloodOpacity(ev) {
  const age = ev.age;
  if (!(age >= 0)) return 0;
  if (ev.kind === 'blood') return age >= WALL_HOLD + WALL_FADE ? 0 : age > WALL_HOLD ? 1 - (age - WALL_HOLD) / WALL_FADE : 1;
  const landed = age - (ev.delay ?? 0);
  const life = ev.life ?? 0;
  if (landed < 0 || landed >= life) return 0;
  const { fadeIn = 0.14, fadeOut = 0.1 } = BLOOD_FLOOR_FADES[ev.tile] ?? {};
  const rise = fadeIn > 0 ? Math.min(1, landed / fadeIn) : 1;
  const fall = fadeOut > 0 ? Math.min(1, (life - landed) / fadeOut) : 1;
  return Math.max(0, Math.min(rise, fall));
}

export function createBloodDecals(scene, { url = BLOOD_ATLAS_URL, loader = new THREE.TextureLoader() } = {}) {
  let ready = false;
  // Off the page (tests, workers) there is nothing to load the atlas into: blood just stays hidden.
  const atlas = typeof document === 'undefined' ? new THREE.Texture()
    : loader.load(url, () => { ready = true; }, undefined, () => { ready = false; });
  atlas.colorSpace = THREE.SRGBColorSpace;
  atlas.anisotropy = 4;
  const material = new THREE.ShaderMaterial({
    uniforms: { atlas: { value: atlas }, grid: { value: BLOOD_ATLAS_GRID } },
    vertexShader: `
      varying vec2 vUv;
      varying vec3 vData;
      void main() {
        vUv = uv;
        vData = instanceColor;
        gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
      }`,
    // instanceColor carries (opacity, tile, 0). The atlas's top row is tile 0.
    fragmentShader: `
      uniform sampler2D atlas;
      uniform float grid;
      varying vec2 vUv;
      varying vec3 vData;
      void main() {
        float tile = floor(vData.g + 0.5);
        vec2 cell = vec2(mod(tile, grid), grid - 1.0 - floor(tile / grid));
        vec4 texel = texture2D(atlas, (cell + clamp(vUv, 0.004, 0.996)) / grid);
        float cover = texel.a * vData.r;
        gl_FragColor = vec4(mix(vec3(1.0), min(vec3(1.0), texel.rgb * 4.0 + vec3(0.04, 0.0, 0.0)), cover), 1.0);
      }`,
    transparent: true,
    depthWrite: false,
    toneMapped: false,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
    side: THREE.DoubleSide,
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation,
    blendSrc: THREE.DstColorFactor,
    blendDst: THREE.ZeroFactor,
  });
  const mesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), material, MAX_BLOOD_DECALS);
  mesh.name = 'BloodDecals';
  mesh.frustumCulled = false;
  mesh.visible = false;
  mesh.count = 0;
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  // Create the per-instance data now, so the shader compiled at warm-up is the one used on the first hit.
  mesh.setColorAt(0, new THREE.Color(0, 0, 0));
  mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
  mesh.renderOrder = 1;
  scene.add(mesh);

  const matrix = new THREE.Matrix4();
  const data = new THREE.Color();
  let lastKey = 0;

  /** Shows `events` (blood impacts with ages). Returns true while any of them is still appearing or fading. */
  return function update(events = []) {
    let count = 0;
    let changing = false;
    let key = ready ? 0 : -1;
    if (ready) {
      for (const ev of events) {
        if (count >= MAX_BLOOD_DECALS || !ev.pos || !ev.normal) continue;
        const opacity = bloodOpacity(ev);
        if (ev.kind === 'bloodfloor' && ev.age >= 0 && ev.age - (ev.delay ?? 0) < (ev.life ?? 0)) changing ||= opacity < 1;
        else if (ev.kind === 'blood' && ev.age > WALL_HOLD && opacity > 0) changing = true;
        if (opacity <= 0) continue;
        const { right, up, normal } = decalFrame(ev.normal, ev.spin ?? 0);
        // Stagger overlapping decals a little off the surface so none of them fights the wall for depth.
        const lift = 0.004 + (count % 8) * 0.0004;
        const s = ev.size;
        matrix.set(
          right[0] * s, up[0] * s, normal[0], ev.pos[0] + normal[0] * lift,
          right[1] * s, up[1] * s, normal[1], ev.pos[1] + normal[1] * lift,
          right[2] * s, up[2] * s, normal[2], ev.pos[2] + normal[2] * lift,
          0, 0, 0, 1,
        );
        mesh.setMatrixAt(count, matrix);
        mesh.setColorAt(count, data.setRGB(opacity, ev.tile, 0));
        key = (Math.imul(key, 31) + Math.round(ev.pos[0] * 1000) + Math.imul(Math.round(ev.pos[2] * 1000), 7919) + Math.round(opacity * 1000) * 104729) | 0 || 1;
        count += 1;
      }
    }
    if (key !== lastKey) {
      lastKey = key;
      mesh.count = count;
      mesh.visible = count > 0;
      if (count) {
        mesh.instanceMatrix.needsUpdate = true;
        mesh.instanceColor.needsUpdate = true;
      }
      changing = true;
    }
    return changing;
  };
}
