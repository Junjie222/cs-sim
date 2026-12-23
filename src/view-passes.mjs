// The layers an export can save beside the picture, drawn from the same scene through the same camera: where the players are (matte)
// how far away everything is (depth) and which way it faces (normals). A pose asks for one with `pass`: { kind, far, packed }. The
// clean plate needs nothing of its own: the view simply leaves the players out. Nothing here is made until a layer is asked for.
import * as THREE from 'three';

/** A layer that holds data instead of a picture: no look, colour grade or motion blur goes on it. */
export const DATA_LAYERS = Object.freeze(['matte', 'depth', 'normal']);
export const isDataPass = pass => DATA_LAYERS.includes(pass?.kind);
/** Any layer leaves out what is only drawn for the picture, and the plate leaves out the players. */
export const hidesPlayers = pass => pass?.kind === 'plate';

const MATTE_LAYER = 30;
const SCREEN = 'varying vec2 screenUv; void main() { screenUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';
/** What counts as the player's shape: solid parts, not glows, outlines or muzzle flashes. */
export function solidMesh(node) {
  if (!node.isMesh || !node.visible) return false;
  const material = Array.isArray(node.material) ? node.material[0] : node.material;
  return Boolean(material) && material.visible !== false && material.side !== THREE.BackSide && material.depthTest !== false &&
    material.blending !== THREE.AdditiveBlending && !(material.transparent && !material.depthWrite);
}

export function createViewPasses() {
  const clearColor = new THREE.Color();
  let white, black, facing, quad, quadScene, quadCamera, depthMaterial, normalMaterial;
  // Drawn again over the same depth: a step towards the camera keeps the two from fighting.
  const over = { side: THREE.DoubleSide, toneMapped: false, fog: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -4 };
  const paint = color => new THREE.MeshBasicMaterial({ color, ...over });
  const { fog: _fog, ...bare } = over;
  const facingMaterial = () => facing ??= new THREE.MeshNormalMaterial(bare);

  /** Paints `actors` white on black over the depth the world left in the target that is bound now. */
  const matte = (renderer, scene, camera, actors) => paintActors(renderer, scene, camera, actors, white ??= paint(0xffffff), 1);
  function paintActors(renderer, scene, camera, actors, material, ground) {
    const marked = [];
    for (const actor of actors) {
      if (!actor?.visible) continue;
      actor.traverseVisible(node => { if (solidMesh(node)) { node.layers.enable(MATTE_LAYER); marked.push(node); } });
    }
    const { autoClear } = renderer;
    const alpha = renderer.getClearAlpha();
    const { overrideMaterial, background } = scene;
    const mask = camera.layers.mask;
    renderer.getClearColor(clearColor);
    try {
      renderer.autoClear = false;
      renderer.setClearColor(0x000000, ground);
      renderer.clear(true, false, false);
      if (!marked.length) return;
      scene.overrideMaterial = material;
      scene.background = null;
      camera.layers.set(MATTE_LAYER);
      renderer.render(scene, camera);
    } finally {
      camera.layers.mask = mask;
      scene.overrideMaterial = overrideMaterial;
      scene.background = background;
      renderer.setClearColor(clearColor, alpha);
      renderer.autoClear = autoClear;
      for (const node of marked) node.layers.disable(MATTE_LAYER);
    }
  }

  /**
   * Draws the world and leaves its distance from the camera as grey: black at the lens, white at `far` metres and beyond. `packed`
   * splits the value over red and green for a 16-bit file. `source` is the frame pipeline's (bind, resolve).
   */
  function depth(renderer, scene, camera, source, { far = 60, packed = false } = {}, afterWorld) {
    depthMaterial ??= new THREE.ShaderMaterial({
        uniforms: { worldDepth: { value: null }, range: { value: new THREE.Vector3() }, part: { value: new THREE.Vector2(1, 1) }, packed: { value: 0 } },
        vertexShader: SCREEN,
        fragmentShader: `
          uniform highp sampler2D worldDepth;
          uniform vec3 range;
          uniform vec2 part;
          uniform float packed;
          varying vec2 screenUv;
          void main() {
            float stored = texture2D(worldDepth, screenUv * part).x;
            float metres = range.x * range.y / (range.y - stored * (range.y - range.x));
            float grey = stored >= 1.0 ? 1.0 : clamp(metres / range.z, 0.0, 1.0);
            float whole = floor(grey * 65535.0 + 0.5);
            gl_FragColor = packed > 0.5 ? vec4(floor(whole / 256.0) / 255.0, mod(whole, 256.0) / 255.0, 0.0, 1.0) : vec4(vec3(grey), 1.0);
          }`,
        depthTest: false, depthWrite: false, toneMapped: false,
      });
    depthMaterial.uniforms.packed.value = packed ? 1 : 0;
    depthMaterial.uniforms.range.value.set(camera.near, camera.far, far);
    fromDepth(renderer, scene, camera, source, depthMaterial, afterWorld);
  }

  /**
   * Draws the world and leaves which way every surface faces, seen from the camera: red to the right, green up, blue towards it, black
   * where there is only sky. The map's are worked out from its depth, so leaves and fences keep their holes; `actors` are drawn with
   * their own smooth ones.
   */
  function normal(renderer, scene, camera, source, actors, afterWorld) {
    normalMaterial ??= new THREE.ShaderMaterial({
      uniforms: { worldDepth: { value: null }, drawn: { value: null }, range: { value: new THREE.Vector3() }, part: { value: new THREE.Vector2(1, 1) }, texel: { value: new THREE.Vector2() }, lens: { value: new THREE.Vector2() } },
      vertexShader: SCREEN,
      fragmentShader: `
        uniform highp sampler2D worldDepth;
        uniform sampler2D drawn;
        uniform vec3 range;
        uniform vec2 part, texel, lens;
        varying vec2 screenUv;
        vec4 at(vec2 shift) {
          vec2 uv = screenUv * part + shift * texel;
          float stored = texture2D(worldDepth, uv).x;
          float metres = range.x * range.y / (range.y - stored * (range.y - range.x));
          return vec4((uv / part * 2.0 - 1.0) * lens * metres, -metres, stored);
        }
        // The slope towards the neighbour that is nearer in depth: across an edge the other one belongs to something else.
        vec3 slope(vec3 here, vec2 way) {
          vec3 on = at(way).xyz - here, back = here - at(-way).xyz;
          // At the rim of the picture there is only one.
          vec2 next = screenUv * part + way * texel, last = screenUv * part - way * texel;
          if (next.x >= part.x || next.y >= part.y) return back;
          if (last.x <= 0.0 || last.y <= 0.0) return on;
          return abs(on.z) < abs(back.z) ? on : back;
        }
        void main() {
          vec4 here = at(vec2(0.0));
          vec3 map = here.w >= 1.0 ? vec3(0.0) : normalize(cross(slope(here.xyz, vec2(1.0, 0.0)), slope(here.xyz, vec2(0.0, 1.0)))) * 0.5 + 0.5;
          vec4 actor = texture2D(drawn, screenUv * part);
          gl_FragColor = vec4(actor.rgb + map * (1.0 - actor.a), 1.0);
        }`,
      depthTest: false, depthWrite: false, toneMapped: false,
    });
    normalMaterial.uniforms.range.value.set(camera.near, camera.far, 1);
    const { elements } = camera.projectionMatrix;
    normalMaterial.uniforms.lens.value.set(1 / elements[0], 1 / elements[5]);
    fromDepth(renderer, scene, camera, source, normalMaterial, () => {
      afterWorld?.();
      paintActors(renderer, scene, camera, actors, facingMaterial(), 0);
    });
  }

  // Draws the world into the pipeline's own target and `material`, which reads its depth, over the canvas.
  function fromDepth(renderer, scene, camera, source, material, afterWorld) {
    if (!quad) {
      quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
      quad.frustumCulled = false;
      quadScene = new THREE.Scene();
      quadScene.add(quad);
      quadCamera = new THREE.Camera();
    }
    quad.material = material;
    const destination = renderer.getRenderTarget();
    const { autoClear } = renderer;
    const { uniforms } = material;
    try {
      source.bind(renderer);
      renderer.render(scene, camera);
      afterWorld?.();
      const image = source.resolve(renderer);
      uniforms.worldDepth.value = image.depthTexture;
      if (uniforms.drawn) {
        uniforms.drawn.value = image.texture;
        uniforms.texel.value.set(1 / image.targetWidth, 1 / image.targetHeight);
      }
      uniforms.part.value.set(image.width / image.targetWidth, image.height / image.targetHeight);
      renderer.autoClear = false;
      renderer.setRenderTarget(destination);
      renderer.render(quadScene, quadCamera);
    } finally {
      uniforms.worldDepth.value = null;
      if (uniforms.drawn) uniforms.drawn.value = null;
      renderer.autoClear = autoClear;
      renderer.setRenderTarget(destination);
    }
  }

  /** Runs `draw` with the weapon in hand painted flat: white in the matte, black (at the lens) in the depth, the way it faces in the normals. */
  function paintViewmodel(scene, kind, draw) {
    const hidden = [];
    scene.traverseVisible(node => { if ((node.isMesh || node.isSprite || node.isPoints) && !solidMesh(node)) hidden.push(node); });
    for (const node of hidden) node.visible = false;
    const { overrideMaterial } = scene;
    scene.overrideMaterial = kind === 'matte' ? white ??= paint(0xffffff) : kind === 'normal' ? facingMaterial() : black ??= paint(0x000000);
    try { draw(); } finally {
      scene.overrideMaterial = overrideMaterial;
      for (const node of hidden) node.visible = true;
    }
  }

  return { matte, depth, normal, paintViewmodel, dispose() {
    for (const thing of [white, black, facing, depthMaterial, normalMaterial, quad?.geometry]) thing?.dispose();
  } };
}
