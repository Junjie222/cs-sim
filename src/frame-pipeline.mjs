import * as THREE from 'three';
import { FRAME_UNIFORMS } from './frame-uniforms.mjs';
import { asScreen, createSceneTarget, DEFAULT_SAMPLES, imageTarget, validSamples } from './scene-target.mjs';
import { screenSize } from './screen-target.mjs';
import { createUpscaler, haltonJitter, internalSize, jitterCamera, rebuildStrength } from './upscale.mjs';
import { createWorldEffects, worldFxActive } from './world-fx.mjs';
import { createScreenReflections, reflectionsActive } from './ssr.mjs';

// Every frame is drawn through the frame pipeline into targets of the engine's own; the canvas has no antialiasing, depth or
// stencil and only receives the finished image. A frame takes one of two paths.
//
// The normal path draws at the canvas's size (or, with dynamic resolution, into part of a target of that size):
//   begin() binds the one multisampled surface S (scene-target.mjs) -> the view draws the world into S -> afterWorld() puts
//   the reflections and world effects over it, when the look has any -> the view draws the scope, viewmodel and overlays into S
//   -> end() resolves S once and returns the image, which the grade (look-post.mjs) or the map's LUT draws onto the canvas.
//      A frame the dynamic resolution drew smaller is first rebuilt at the canvas's size (upscale.mjs 'rebuild'); a stretch
//      would leave it soft.
// So a normal frame, scoped or not, is resolved exactly once. Only something that filters the world by itself (motion blur,
// depth of field, atmosphere) needs one more resolve, of the world, before it draws the filtered world back into S.
//
// The internal path is for frames drawn at another size: rendered lower and rebuilt with FSR 1 or a temporal upscaler
// (upscale.mjs), which also shakes the camera by a sub-pixel jitter every frame, or rendered higher and filtered down
// (supersampled exports):
//   begin() binds the world target W -> the view draws the world -> afterWorld() draws W through the reflections and world
//   effects (or a plain copy) into the overlay target O and binds it -> the view draws the scope, viewmodel and overlays ->
//   end() rebuilds O at full size, onto the canvas or into a texture for the last pass.
// With no reflections or world effects and no temporal resolve, W stays bound and the overlays draw straight over the world.
// W keeps the world's depth for the temporal reprojection; O's depth, cleared before the viewmodel pass, marks the
// first-person pixels, which move with the camera. Motion blur and depth of field borrow S here, at W's size.
//
// All of these are flagged as screens and as XR targets (scene-target.mjs asScreen), so every material tone maps and
// sRGB-encodes exactly as it does for the canvas, and passes that only draw "to the screen" also draw here.

export { isScreenTarget, onScreen, screenSize } from './screen-target.mjs';

export const FRAME_DEFAULTS = Object.freeze({ mode: 'off', scale: 1, sharpness: 0, samples: DEFAULT_SAMPLES, resolution: 1 });

// Supersampled frames stop growing at this many pixels (two RGBA8 + depth-stencil targets: about 0.6 GB at the cap), so a
// 3x export of a 4K video draws at about 2.2x instead of running the GPU out of memory.
export const MAX_SUPERSAMPLE_PIXELS = 36e6;

/** The scale a frame of this output size can really draw at: never past the GPU's texture size or the supersample budget. */
export function safeFrameScale(scale, outputWidth, outputHeight, maxTextureSize = 8192) {
  const width = Math.max(1, outputWidth), height = Math.max(1, outputHeight);
  const budget = Math.max(1, Math.sqrt(MAX_SUPERSAMPLE_PIXELS / (width * height)));
  return Math.max(0.25, Math.min(scale, maxTextureSize / width, maxTextureSize / height, budget));
}

/**
 * Settings with junk dropped: { mode: 'off' | 'fsr1' | 'temporal', scale: 0.25-3, sharpness: 0-1, samples: 0 | 2 | 4 | 8,
 * resolution: 0.25-1 }. `scale` picks the internal path; `resolution` is the dynamic resolution of the normal one.
 */
export function normalizeFrameSettings(settings) {
  const mode = ['off', 'fsr1', 'temporal'].includes(settings?.mode) ? settings.mode : 'off';
  // An upscaler draws at most twice as large; a supersampled export goes to three times.
  const scale = Number.isFinite(settings?.scale) ? Math.min(mode === 'off' ? 3 : 2, Math.max(0.25, settings.scale)) : 1;
  const sharpness = Number.isFinite(settings?.sharpness) ? Math.min(1, Math.max(0, settings.sharpness)) : 0;
  const samples = validSamples(settings?.samples);
  const resolution = Number.isFinite(settings?.resolution) ? Math.min(1, Math.max(0.25, settings.resolution)) : 1;
  return { mode, scale, sharpness, samples, resolution };
}

/** True when a frame with these settings is drawn at another size and rebuilt: the internal path. */
export function needsInternalSize(settings) {
  return settings.mode !== 'off' || Math.abs(settings.scale - 1) > 1e-6;
}

function screenTarget(renderer, width, height) {
  const depthTexture = new THREE.DepthTexture(width, height, THREE.UnsignedInt248Type);
  depthTexture.format = THREE.DepthStencilFormat;
  return asScreen(new THREE.WebGLRenderTarget(width, height, {
    colorSpace: renderer.outputColorSpace, internalFormat: 'RGBA8', depthBuffer: true, stencilBuffer: true, depthTexture, samples: 0,
    minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false,
  }));
}

// Frames in a row that do not use a target before it is freed (the upscaler was switched off, or on, and the other path's
// targets lie idle). A frame that needs them again allocates them again.
export const IDLE_RELEASE_FRAMES = 120;

// Passed to the atmosphere when the view has no sun: shafts and sun-lit fog stay off.
const NO_SUN = Object.freeze({ direction: new THREE.Vector3(0, 1, 0), color: new THREE.Color(1, 1, 1), visible: false });

const copyVertex = 'varying vec2 screenUv; void main() { screenUv = uv; gl_Position = vec4(position.xy, 0., 1.); }';
const copyFragment = 'uniform sampler2D image; varying vec2 screenUv; void main() { gl_FragColor = texture2D(image, screenUv); }';

function createCopyPass() {
  const scene = new THREE.Scene();
  const camera = new THREE.Camera();
  const material = new THREE.ShaderMaterial({ uniforms: { image: { value: null } }, vertexShader: copyVertex, fragmentShader: copyFragment,
    depthTest: false, depthWrite: false, toneMapped: false });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
  quad.frustumCulled = false;
  scene.add(quad);
  return {
    render(renderer, texture) {
      material.uniforms.image.value = texture;
      const { autoClear } = renderer;
      renderer.autoClear = false;
      try { renderer.render(scene, camera); } finally { renderer.autoClear = autoClear; }
    },
    dispose() { quad.geometry.dispose(); material.dispose(); },
  };
}

export function createFramePipeline() {
  // S: the multisampled surface, its resolved image and depth.
  const surface = createSceneTarget();
  let world;
  let overlay;
  let upscaler;
  let effects;
  let reflections;
  // The reflected world, when both reflections and the atmosphere run: the atmosphere then reads it instead of W.
  let reflected;
  // The rebuilt frame, when the view asks end() for it instead of the canvas.
  let output;
  let copy;
  let frameIndex = 0;
  let sizeKey = '';
  let lastMode = '';
  // Frames in a row that left the internal targets, or S, unused.
  let internalIdle = 0;
  let surfaceIdle = 0;
  // Frames since one was rebuilt from a lower dynamic resolution.
  let rebuildIdle = 0;
  let previousCamera = false;
  // The frame being drawn: null between frames, else the one state object, reused so a frame allocates nothing.
  let frame = null;
  const state = {
    mode: 'off', sharpness: 0, samples: DEFAULT_SAMPLES, native: true, width: 1, height: 1, outputWidth: 1, outputHeight: 1,
    jitter: null, temporal: false, jittered: false, cameras: [], reset: false, worldDepth: null, overlaid: false,
  };
  const beforeWorldHooks = new Set();
  const afterWorldHooks = new Set();
  const drawingSize = new THREE.Vector2();
  const canvasSize = { width: 0, height: 0 };
  const viewProjection = new THREE.Matrix4();
  const restores = new Map();
  const jitterTarget = { x: 0, y: 0 };
  const noJitter = Object.freeze({ x: 0, y: 0 });
  // The rebuilt frame as an image (scene-target.mjs describes S's the same way).
  const rebuilt = { texture: null, depthTexture: null, width: 1, height: 1, targetWidth: 1, targetHeight: 1 };

  // The overlay target is made on the first frame that draws through it (afterWorld), at the world's size.
  function resize(renderer, width, height) {
    const key = `${width}x${height}`;
    if (key === sizeKey && world) return false;
    world?.dispose();
    world?.depthTexture?.dispose();
    overlay?.dispose();
    overlay?.depthTexture?.dispose();
    world = screenTarget(renderer, width, height);
    overlay = undefined;
    sizeKey = key;
    return true;
  }

  // Free the targets of the internal path, or everything, and keep the passes, whose programs would otherwise compile again.
  function releaseInternal() {
    for (const target of [world, overlay, reflected, output]) {
      target?.depthTexture?.dispose();
      target?.dispose();
    }
    world = overlay = reflected = output = undefined;
    upscaler?.release();
    rebuilt.texture = null;
    sizeKey = '';
    internalIdle = 0;
  }
  function release() {
    releaseInternal();
    surface.release();
    surfaceIdle = 0;
  }

  /**
   * S as the source of a pass that filters the world by itself (motion blur, depth of field): bind() makes it the target the
   * world is drawn into, resolve() returns the drawn world's colour and depth as an image. The pass then draws its result
   * into the target that was bound before, which on the normal path is S itself.
   */
  const worldSource = {
    bind(renderer) {
      if (frame.native) renderer.setRenderTarget(surface.target);
      else {
        surface.bind(renderer, { width: frame.width, height: frame.height, samples: frame.samples });
        surfaceIdle = 0;
      }
    },
    resolve(renderer) {
      const image = surface.resolve(renderer, { depth: true });
      frame.worldDepth = image.depthTexture;
      return image;
    },
  };

  return {
    /**
     * Starts a frame: binds the target the world is drawn into and picks this frame's jitter. `cameras` are the cameras to
     * jitter (the world and viewmodel cameras). `reset` drops the temporal history (camera cuts). `resolution` under 1 draws
     * into that share of S (dynamic resolution); a look with atmosphere or reflections always draws at full size, as those
     * passes size their targets by the frame. Returns the drawn size.
     */
    begin(renderer, { mode = 'off', scale = 1, sharpness = 0, samples = DEFAULT_SAMPLES, resolution = 1, look = null, cameras = [],
      reset = false, subpixel = null } = {}) {
      if (renderer.getDrawingBufferSize) renderer.getDrawingBufferSize(drawingSize);
      else {
        screenSize(renderer, canvasSize);
        drawingSize.set(canvasSize.width, canvasSize.height);
      }
      const outputWidth = Math.max(1, drawingSize.x), outputHeight = Math.max(1, drawingSize.y);
      const native = !needsInternalSize({ mode, scale });
      const temporal = mode === 'temporal';
      let width, height;
      let resized = false;
      if (native) {
        const filtered = Boolean(look) && (worldFxActive(look) || reflectionsActive(look));
        const share = filtered ? 1 : resolution;
        const target = surface.bind(renderer, { width: outputWidth, height: outputHeight, samples, scale: share });
        width = target.viewport.z;
        height = target.viewport.w;
        surfaceIdle = 0;
        rebuildIdle += 1;
        // The frames the dynamic resolution rebuilds use the internal path's output.
        internalIdle = Math.min(internalIdle + 1, rebuildIdle);
        if (internalIdle >= IDLE_RELEASE_FRAMES && (world || output || (reflected && !filtered) || rebuildIdle === IDLE_RELEASE_FRAMES)) releaseInternal();
      } else {
        ({ width, height } = internalSize(outputWidth, outputHeight,
          safeFrameScale(scale, outputWidth, outputHeight, renderer.capabilities?.maxTextureSize)));
        resized = resize(renderer, width, height);
        internalIdle = 0;
        surfaceIdle += 1;
        if (surfaceIdle >= IDLE_RELEASE_FRAMES && surface.target) surface.release();
        renderer.setRenderTarget(world);
      }
      // `subpixel` is the caller's own shift in output pixels, y up: a large still is several shifted frames woven together.
      const jitter = temporal ? haltonJitter(frameIndex, 8, jitterTarget)
        : subpixel ? { x: subpixel.x * width / outputWidth, y: subpixel.y * height / outputHeight } : noJitter;
      frameIndex = (frameIndex + 1) % 1024;
      frame = state;
      frame.mode = mode;
      frame.sharpness = sharpness;
      frame.samples = samples;
      frame.native = native;
      frame.width = width;
      frame.height = height;
      frame.outputWidth = outputWidth;
      frame.outputHeight = outputHeight;
      frame.jitter = jitter;
      frame.temporal = temporal;
      frame.jittered = temporal || Boolean(subpixel);
      frame.cameras = cameras;
      frame.reset = reset || resized || mode !== lastMode;
      frame.worldDepth = null;
      frame.overlaid = false;
      if (frame.reset) previousCamera = false;
      lastMode = mode;
      FRAME_UNIFORMS.frameSize.value.set(width, height);
      FRAME_UNIFORMS.frameTexel.value.set(1 / width, 1 / height);
      FRAME_UNIFORMS.frameScale.value = width / outputWidth;
      FRAME_UNIFORMS.frameMipBias.value = mode !== 'off' && width < outputWidth ? Math.log2(width / outputWidth) : 0;
      FRAME_UNIFORMS.frameJitter.value.set(jitter.x, jitter.y);
      FRAME_UNIFORMS.frameIndex.value = frameIndex;
      return { width, height };
    },

    /** Inside renderer.render (scene.onBeforeRender): jitters a camera this frame jitters. */
    jitter(camera) {
      if (!frame?.jittered || !frame.cameras.includes(camera) || restores.has(camera)) return;
      restores.set(camera, jitterCamera(camera, frame.jitter, frame.width, frame.height));
    },
    /** After the render (scene.onAfterRender): puts the camera's own projection back. */
    unjitter(camera) {
      const restore = restores.get(camera);
      if (!restore) return;
      restores.delete(camera);
      restore();
    },
    /** Hooks a scene so its renders jitter the frame's cameras; keeps any hooks the scene already had. */
    hook(scene) {
      const before = scene.onBeforeRender;
      const after = scene.onAfterRender;
      const pipeline = this;
      scene.onBeforeRender = function(renderer, scene, camera, target) {
        before.call(this, renderer, scene, camera, target);
        pipeline.jitter(camera);
      };
      scene.onAfterRender = function(renderer, scene, camera) {
        pipeline.unjitter(camera);
        after.call(this, renderer, scene, camera);
      };
    },

    active: () => Boolean(frame),
    /** True while the frame is drawn on the normal path, straight into S. */
    native: () => Boolean(frame?.native),
    worldSource,
    /**
     * The world's depth as a texture when what is bound now does not hold it (the overlay target, or W after a filter that drew
     * the world into S), otherwise null: on the normal path S always holds it.
     */
    worldDepth: () => frame && !frame.native && (frame.overlaid || (frame.worldDepth && frame.worldDepth !== world.depthTexture))
      ? frame.worldDepth : null,
    /** S's image without ending the frame, copied into `into` (a colour target of the canvas's size): the still view. */
    capture: (renderer, into) => surface.resolve(renderer, { into }),
    /** Resolves of S so far, and its sample count: what a frame cost, for tests and dev traces. */
    get resolves() { return surface.resolves; },
    get samples() { return surface.samples; },

    /**
     * Hooks for the world renderer, called every frame with (renderer, { camera, time, width, height }). `onBeforeWorld` runs
     * with the world's target bound, before anything is drawn; `onAfterWorld` right after the world is drawn, with its depth
     * still there and before any filter. A hook that binds another target must bind the first one again. Each returns a
     * function that removes the hook.
     */
    onBeforeWorld(hook) {
      beforeWorldHooks.add(hook);
      return () => beforeWorldHooks.delete(hook);
    },
    onAfterWorld(hook) {
      afterWorldHooks.add(hook);
      return () => afterWorldHooks.delete(hook);
    },

    /** The world is about to be drawn through `camera`: brings the shared frame uniforms (frame-uniforms.mjs) up to date. */
    beforeWorld(renderer, { camera, time = 0 }) {
      if (!frame) return;
      camera.updateMatrixWorld();
      viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      const { frameViewProjection, framePreviousViewProjection, frameTime } = FRAME_UNIFORMS;
      framePreviousViewProjection.value.copy(previousCamera ? frameViewProjection.value : viewProjection);
      frameViewProjection.value.copy(viewProjection);
      frameTime.value = Number.isFinite(time) ? time : 0;
      previousCamera = true;
      if (beforeWorldHooks.size) runHooks(beforeWorldHooks, renderer, camera, time);
    },
    /** The world is drawn and nothing else yet. */
    worldDrawn(renderer, { camera, time = 0 }) {
      if (frame && afterWorldHooks.size) runHooks(afterWorldHooks, renderer, camera, time);
    },

    /**
     * After the world and its own filters, before the scope, viewmodel and overlays: draws the reflections and the
     * screen-space atmosphere over the world and leaves the target of the rest of the frame bound.
     */
    afterWorld(renderer, { camera, look, time = 0, sun, shelter = null }) {
      if (!frame || frame.overlaid) return;
      const atmosphere = Boolean(look) && worldFxActive(look);
      const mirror = Boolean(look) && reflectionsActive(look);
      if (!frame.native) frame.worldDepth ??= world.depthTexture;
      // With no screen-space pass to run, the scope, viewmodel and overlays draw straight over the world, saving a
      // full-frame copy. Only the temporal resolve needs them apart: it finds the first-person pixels by O's depth.
      if (!atmosphere && !mirror && !frame.temporal) return;
      let color;
      if (frame.native) {
        const image = surface.resolve(renderer, { depth: !frame.worldDepth });
        frame.worldDepth ??= image.depthTexture;
        color = image.texture;
      } else color = world.texture;
      if (mirror && atmosphere) {
        reflected ??= new THREE.WebGLRenderTarget(frame.width, frame.height, {
          internalFormat: 'RGBA8', depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false,
        });
        if (reflected.width !== frame.width || reflected.height !== frame.height) reflected.setSize(frame.width, frame.height);
        renderer.setRenderTarget(reflected);
        if ((reflections ??= createScreenReflections()).render(renderer, { color, depth: frame.worldDepth, width: frame.width,
          height: frame.height, camera, look, temporal: frame.temporal, shelter })) color = reflected.texture;
      }
      if (frame.native) renderer.setRenderTarget(surface.target);
      else {
        overlay ??= screenTarget(renderer, frame.width, frame.height);
        renderer.setRenderTarget(overlay);
        // The overlay's depth must read "nothing" before the viewmodel pass, which is how end() finds the viewmodel.
        renderer.clear(false, true, true);
      }
      const drawn = atmosphere ? (effects ??= createWorldEffects()).render(renderer, {
        color, depth: frame.worldDepth, width: frame.width, height: frame.height, camera, look, time,
        sun: sun ?? NO_SUN,
      }) : mirror && (reflections ??= createScreenReflections()).render(renderer, { color, depth: frame.worldDepth,
        width: frame.width, height: frame.height, camera, look, temporal: frame.temporal, shelter });
      if (frame.native) return;
      if (!drawn) (copy ??= createCopyPass()).render(renderer, color);
      frame.overlaid = true;
    },

    /**
     * Ends the frame and binds the canvas. On the normal path it resolves S and returns the image for the last pass to draw
     * onto the canvas. On the internal path it rebuilds the frame at full size, straight onto the canvas (returning null) or,
     * with `toTexture`, into a texture returned as an image. Images are { texture, width, height, targetWidth, targetHeight }.
     */
    end(renderer, { camera, toTexture = false }) {
      if (!frame) return null;
      const current = frame;
      frame = null;
      for (const [cam, restore] of restores) { restore(); restores.delete(cam); }
      if (current.native) {
        const image = surface.resolve(renderer);
        // EASU is made for up to twice the size; the camera monitor's picture is smaller, and is shown small.
        if (image.width >= current.outputWidth || image.width * 2 < current.outputWidth) {
          renderer.setRenderTarget(null);
          return image;
        }
        rebuildIdle = 0;
        bindOutput(renderer, current, toTexture);
        (upscaler ??= createUpscaler()).render(renderer, {
          mode: 'rebuild', color: image.texture, width: image.width, height: image.height, outputWidth: current.outputWidth,
          outputHeight: current.outputHeight, strength: rebuildStrength(image.width / current.outputWidth, current.sharpness),
        });
        return toTexture ? rebuiltImage(renderer, current) : null;
      }
      bindOutput(renderer, current, toTexture);
      (upscaler ??= createUpscaler()).render(renderer, {
        mode: current.mode,
        color: current.overlaid ? overlay.texture : world.texture,
        width: current.width, height: current.height,
        depth: current.worldDepth ?? world.depthTexture,
        viewmodelDepth: current.overlaid ? overlay.depthTexture : null,
        camera, jitter: current.jitter,
        outputWidth: current.outputWidth, outputHeight: current.outputHeight,
        sharpness: current.sharpness, reset: current.reset,
      });
      return toTexture ? rebuiltImage(renderer, current) : null;
    },

    /** Prepares the passes that rebuild a frame drawn at a lower dynamic resolution, before the first one needs them. */
    warmRebuild: renderer => (upscaler ??= createUpscaler()).warm(renderer),

    /** Drops the temporal history: the next frame starts clean. */
    reset() { lastMode = ''; },

    /** Frees the screen targets now (after an export), keeping the passes. The next frame allocates what it needs. */
    release,

    dispose() {
      release();
      upscaler?.dispose();
      effects?.dispose();
      reflections?.dispose();
      copy?.dispose();
      upscaler = effects = reflections = copy = undefined;
      beforeWorldHooks.clear();
      afterWorldHooks.clear();
    },
  };

  // Where the upscaler draws the frame at full size: the canvas, or the texture the last pass reads.
  function bindOutput(renderer, { outputWidth, outputHeight }, toTexture) {
    if (toTexture) {
      if (output && (output.width !== outputWidth || output.height !== outputHeight)) {
        output.dispose();
        output = undefined;
      }
      output ??= asScreen(imageTarget(renderer, outputWidth, outputHeight));
    }
    renderer.setRenderTarget(toTexture ? output : null);
  }

  function rebuiltImage(renderer, { outputWidth, outputHeight }) {
    renderer.setRenderTarget(null);
    rebuilt.texture = output.texture;
    rebuilt.width = rebuilt.targetWidth = outputWidth;
    rebuilt.height = rebuilt.targetHeight = outputHeight;
    return rebuilt;
  }

  function runHooks(hooks, renderer, camera, time) {
    const details = { camera, time, width: frame.width, height: frame.height };
    for (const hook of hooks) hook(renderer, details);
  }
}
