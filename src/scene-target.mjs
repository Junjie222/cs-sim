import * as THREE from 'three';

// The one multisampled surface a frame is drawn into: the world, the scope, the viewmodel and the overlays all draw here,
// and one resolve hands the finished frame to the last pass (the grade or the map's LUT) as a texture.
//
// three resolves a multisampled render target after every renderer.render into it, so a frame of three or four renders
// copied the whole screen three or four times, and motion blur and depth of field each kept another 4x surface of their
// own. This surface is therefore a framebuffer of our own, handed to three through setRenderTargetFramebuffer on a target
// that says it has no samples: three binds it and draws, and never resolves it. resolve() is called when an image is wanted.
//
// The surface and its resolved image keep the canvas's size. Dynamic resolution draws into a smaller viewport of them
// (`scale`), so changing the resolution never allocates. Everything that reads an image takes the used part from it.

export const SAMPLE_COUNTS = Object.freeze([0, 2, 4, 8]);
export const DEFAULT_SAMPLES = 4;
// Past this many pixels a frame is an export at a size where multisampling would take over half a gigabyte: such frames are
// drawn without it (4K is 8.3 million).
export const MAX_MULTISAMPLED_PIXELS = 16e6;

export const validSamples = value => SAMPLE_COUNTS.includes(Number(value)) ? Number(value) : DEFAULT_SAMPLES;

/** The sample count a surface of this size really gets: at most what the GPU offers, none past the pixel budget. */
export function safeSamples(samples, width, height, maxSamples = DEFAULT_SAMPLES) {
  if (width * height > MAX_MULTISAMPLED_PIXELS) return 0;
  return Math.max(0, Math.min(validSamples(samples), maxSamples));
}

/** The part of a full side that is drawn at this scale, in whole pixels. */
export const scaledSide = (side, scale) => Math.max(1, Math.min(side, Math.round(side * scale)));

/**
 * A side of the canvas in CSS pixels, for a pixel ratio, that gives it exactly the `device` pixels it covers on the screen. At a
 * Windows scaling like 175% an element is 1097.14 CSS pixels wide and says 1097: a canvas made from that is a pixel short, and
 * the browser stretches the whole picture over it, softening all of it a little. `client` is the side the page knows now; a
 * `device` side measured before the last layout does not fit it and is left alone.
 */
export function canvasSide(client, device, ratio) {
  if (!(device > 0) || Math.abs(device - client * ratio) > ratio + 1 || Math.floor(client * ratio) === device) return client;
  return (device + 0.01) / ratio;
}

/**
 * A target three draws into exactly as it draws onto the canvas: every material tone maps and sRGB-encodes the same way
 * (no program recompiles), and passes that only draw "to the screen" also draw here.
 */
export function asScreen(target) {
  target.isXRRenderTarget = true;
  // three's render targets carry no userData of their own.
  target.userData = { screen: true };
  return target;
}

export function imageTarget(renderer, width, height) {
  return new THREE.WebGLRenderTarget(width, height, {
    colorSpace: renderer.outputColorSpace, internalFormat: 'RGBA8', depthBuffer: false, samples: 0,
    minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false,
  });
}

/**
 * The surface. `bind(renderer, { width, height, samples, scale })` allocates what the size needs and makes it the render
 * target; `resolve(renderer, { depth, into })` copies it into the resolved image (or into `into`, a target of the same
 * size) and describes that image:
 * { texture, depthTexture, width, height (the used part), targetWidth, targetHeight }. The object is reused.
 */
export function createSceneTarget() {
  let screen;
  let image;
  let depthTexture;
  let gl;
  // The renderer's own state object: a restored WebGL context makes a new one, and everything allocated before is gone.
  let owner;
  let framebuffer, color, depth, depthFramebuffer;
  let samples = 0;
  let resolves = 0;
  const resolved = { texture: null, depthTexture: null, width: 1, height: 1, targetWidth: 1, targetHeight: 1 };

  // `lost`: the context these were made in is gone, and its objects with it.
  function free(lost) {
    if (gl && !lost && !gl.isContextLost?.()) {
      gl.deleteFramebuffer(framebuffer);
      gl.deleteFramebuffer(depthFramebuffer);
      gl.deleteRenderbuffer(color);
      gl.deleteRenderbuffer(depth);
    }
    framebuffer = color = depth = depthFramebuffer = gl = owner = undefined;
    screen?.dispose();
    image?.dispose();
    depthTexture?.dispose();
    screen = image = depthTexture = undefined;
    resolved.texture = resolved.depthTexture = null;
  }
  const release = () => free(false);

  function allocate(renderer, width, height, count) {
    free(owner !== renderer.info);
    samples = count;
    owner = renderer.info;
    screen = asScreen(new THREE.WebGLRenderTarget(width, height, {
      colorSpace: renderer.outputColorSpace, internalFormat: 'RGBA8', depthBuffer: true, stencilBuffer: true, samples: 0,
      minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false,
    }));
    // three must think it has none; passes that soften edges of their own ask here.
    screen.userData.samples = count;
    image = imageTarget(renderer, width, height);
    // A renderer without a context (the logic tests) gets the same targets, drawn into as ordinary ones.
    if (!renderer.getContext || !renderer.setRenderTargetFramebuffer) return;
    gl = renderer.getContext();
    framebuffer = gl.createFramebuffer();
    color = gl.createRenderbuffer();
    depth = gl.createRenderbuffer();
    renderer.state.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.bindRenderbuffer(gl.RENDERBUFFER, color);
    gl.renderbufferStorageMultisample(gl.RENDERBUFFER, count, gl.RGBA8, width, height);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, color);
    gl.bindRenderbuffer(gl.RENDERBUFFER, depth);
    // Stencil too: the replay editor's player outlines use it.
    gl.renderbufferStorageMultisample(gl.RENDERBUFFER, count, gl.DEPTH24_STENCIL8, width, height);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_STENCIL_ATTACHMENT, gl.RENDERBUFFER, depth);
    gl.bindRenderbuffer(gl.RENDERBUFFER, null);
    renderer.setRenderTargetFramebuffer(screen, framebuffer);
  }

  // The world's depth as a texture, made by the first frame that filters the world by it (blur, depth of field, atmosphere).
  function ensureDepth(renderer) {
    if (depthTexture) return;
    depthTexture = new THREE.DepthTexture(screen.width, screen.height, THREE.UnsignedInt248Type);
    depthTexture.format = THREE.DepthStencilFormat;
    if (!gl) return;
    depthTexture.needsUpdate = true;
    renderer.initTexture(depthTexture);
    depthFramebuffer = gl.createFramebuffer();
    renderer.state.bindFramebuffer(gl.FRAMEBUFFER, depthFramebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_STENCIL_ATTACHMENT, gl.TEXTURE_2D,
      renderer.properties.get(depthTexture).__webglTexture, 0);
    gl.drawBuffers([gl.NONE]);
  }

  // Both rectangles cover the whole surface whatever the viewport: a multisampled copy may not be scaled, and drivers
  // resolve the whole surface either way.
  function blit(renderer, destination, mask) {
    renderer.state.bindFramebuffer(gl.READ_FRAMEBUFFER, framebuffer);
    renderer.state.bindFramebuffer(gl.DRAW_FRAMEBUFFER, destination);
    gl.blitFramebuffer(0, 0, screen.width, screen.height, 0, 0, screen.width, screen.height, mask, gl.NEAREST);
  }

  return {
    bind(renderer, { width, height, samples: wanted = DEFAULT_SAMPLES, scale = 1 }) {
      const count = safeSamples(wanted, width, height, renderer.capabilities?.maxSamples);
      if (!screen || screen.width !== width || screen.height !== height || count !== samples || owner !== renderer.info) {
        allocate(renderer, width, height, count);
      }
      screen.viewport.set(0, 0, scaledSide(width, scale), scaledSide(height, scale));
      renderer.setRenderTarget(screen);
      return screen;
    },

    resolve(renderer, { depth: withDepth = false, into = null } = {}) {
      const target = into ?? image;
      if (gl) {
        if (withDepth) ensureDepth(renderer);
        const properties = renderer.properties.get(target);
        if (properties.__webglFramebuffer === undefined) renderer.initRenderTarget(target);
        renderer.state.setScissorTest(false);
        blit(renderer, properties.__webglFramebuffer, gl.COLOR_BUFFER_BIT);
        if (withDepth) blit(renderer, depthFramebuffer, gl.DEPTH_BUFFER_BIT);
        // three tracks the two halves of the binding separately and never resets the reading one.
        renderer.state.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
        // Binding through three again keeps its viewport and material state in step with the new framebuffer.
        renderer.setRenderTarget(screen);
      } else if (withDepth) ensureDepth(renderer);
      resolves += 1;
      resolved.texture = target.texture;
      resolved.depthTexture = withDepth ? depthTexture : null;
      resolved.width = screen.viewport.z;
      resolved.height = screen.viewport.w;
      resolved.targetWidth = screen.width;
      resolved.targetHeight = screen.height;
      return resolved;
    },

    /** The render target the scene is drawn into, once bound. */
    get target() { return screen; },
    get samples() { return samples; },
    /** Resolves so far: a normal or scoped frame adds exactly one. */
    get resolves() { return resolves; },
    release,
    dispose: release,
  };
}
