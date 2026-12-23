// Several cameras at once: a shot with a split shows two to four pictures side by side, stacked or in a grid (film-shots.mjs). Every
// panel is a whole frame of its own size drawn by the app's renderer, kept as a texture and put in its place at the end, so the editor
// and an export show the same picture. Nothing here exists until a split is drawn.
import * as THREE from 'three';

/** The dark line between two panels, as a share of the picture's height. */
const SEAM = 1 / 270;

/**
 * Where `count` panels go in a picture of `width` x `height`: { width, height } of every panel (all are the same size) and `places`, their
 * left and top edges; `seams` are the lines between them, [x, y, width, height].
 */
export function splitPanels(layout, count, width, height) {
  const columns = layout === 'rows' ? 1 : layout === 'grid' && count > 3 ? 2 : count;
  const rows = Math.ceil(count / columns);
  const line = Math.max(1, Math.round(height * SEAM));
  // A size that does not divide evenly overlaps by a pixel under the line.
  const places = Array.from({ length: count }, (_, i) => ({ x: Math.floor((i % columns) * width / columns), y: Math.floor(Math.floor(i / columns) * height / rows) }));
  const seams = [...Array.from({ length: columns - 1 }, (_, i) => [Math.round((i + 1) * width / columns - line / 2), 0, line, height]),
    ...Array.from({ length: rows - 1 }, (_, i) => [0, Math.round((i + 1) * height / rows - line / 2), width, line])];
  return { width: Math.ceil(width / columns), height: Math.ceil(height / rows), places, seams };
}

/** begin() gives the canvas the size of a panel; draw each panel and keep() it; end() puts them together on the full canvas. */
export function createSplitView() {
  const size = new THREE.Vector2(), clearColor = new THREE.Color();
  const kept = [];
  let scene, camera, quad;
  function build() {
    const material = new THREE.ShaderMaterial({
      uniforms: { picture: { value: null }, place: { value: new THREE.Vector4() } },
      vertexShader: 'uniform vec4 place; varying vec2 at; void main() { at = uv; gl_Position = vec4(place.xy + uv * place.zw, 0.0, 1.0); }',
      fragmentShader: 'uniform sampler2D picture; varying vec2 at; void main() { gl_FragColor = vec4(texture2D(picture, at).rgb, 1.0); }',
      depthTest: false, depthWrite: false, toneMapped: false,
    });
    quad = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), material);
    quad.frustumCulled = false;
    scene = new THREE.Scene();
    scene.add(quad);
    camera = new THREE.Camera();
  }
  function textureFor(index, width, height) {
    const { image } = kept[index] ?? {};
    if (image?.width === width && image.height === height) return kept[index];
    kept[index]?.dispose();
    const texture = kept[index] = new THREE.FramebufferTexture(width, height);
    texture.minFilter = texture.magFilter = THREE.NearestFilter;
    return texture;
  }
  return {
    begin(renderer, layout, count) {
      renderer.getSize(size);
      const plan = { ...splitPanels(layout, count, size.x, size.y), full: [size.x, size.y] };
      renderer.setSize(plan.width, plan.height, false);
      return plan;
    },
    keep(renderer, index, plan) {
      renderer.setRenderTarget(null);
      renderer.copyFramebufferToTexture(textureFor(index, plan.width, plan.height));
    },
    end(renderer, { width, height, places, seams, full: [fullWidth, fullHeight] }) {
      if (!quad) build();
      renderer.setSize(fullWidth, fullHeight, false);
      const { autoClear } = renderer, alpha = renderer.getClearAlpha();
      renderer.getClearColor(clearColor);
      const { picture, place } = quad.material.uniforms;
      try {
        renderer.autoClear = false;
        for (const [i, { x, y }] of places.entries()) {
          picture.value = kept[i];
          place.value.set(2 * x / fullWidth - 1, 1 - 2 * (y + height) / fullHeight, 2 * width / fullWidth, 2 * height / fullHeight);
          renderer.render(scene, camera);
        }
        renderer.setClearColor(0x000000, 1);
        renderer.setScissorTest(true);
        for (const [x, y, w, h] of seams) { renderer.setScissor(x, fullHeight - y - h, w, h); renderer.clear(true, false, false); }
      } finally {
        picture.value = null;
        renderer.setScissorTest(false);
        renderer.setScissor(0, 0, fullWidth, fullHeight);
        renderer.setClearColor(clearColor, alpha);
        renderer.autoClear = autoClear;
      }
    },
    release() { for (const texture of kept.splice(0)) texture.dispose(); },
  };
}
