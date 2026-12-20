import * as THREE from 'three';
import { createUpscaler, haltonJitter, internalSize, jitterCamera } from './upscale.mjs';
import { createWorldEffects, worldFxActive } from './world-fx.mjs';
import { createScreenReflections, reflectionsActive } from './ssr.mjs';

// The frame pipeline draws a frame into an internal "screen" target instead of the canvas, so the engine can:
// - render at a lower resolution and rebuild full resolution with FSR 1 or a temporal upscaler (upscale.mjs),
//   or render above it and filter down (supersampled exports);
// - shake the camera by a sub-pixel jitter every frame, which a temporal resolve turns into anti-aliasing;
// - trace screen-space reflections (ssr.mjs: glossy floors, wet ground, puddles) and run screen-space atmosphere
//   (world-fx.mjs: ambient occlusion, height fog, light shafts) on the world before the first-person viewmodel is drawn over it.
//
// A frame goes: begin() binds the world target (W) -> the view draws the world -> afterWorld() draws W through the
// reflections and the world effects (or a plain copy) into the overlay target (O) and binds it -> the view draws the scope, viewmodel and overlays
// -> end() binds the canvas and resolves O into it at full size. The grade (look-post.mjs) then runs on the canvas as before.
// With no reflections or world effects and no temporal resolve, W stays bound and the overlays draw straight over the world.
// W keeps the world's depth for the temporal reprojection; O's depth, cleared before the viewmodel pass, marks the
// first-person pixels, which move with the camera.
//
// Both targets are flagged as screens (userData.screen) and as XR targets, so every material tone maps and sRGB-encodes
// exactly as it does for the canvas (no program recompiles), and passes that only draw "to the screen" also draw here.

export { isScreenTarget, onScreen, screenSize } from './screen-target.mjs';

export const FRAME_DEFAULTS = Object.freeze({ mode: 'off', scale: 1, sharpness: 0 });

// Supersampled frames stop growing at this many pixels (two RGBA8 + depth-stencil targets: about 0.6 GB at the cap), so a
// 3x export of a 4K video draws at about 2.2x instead of running the GPU out of memory.
export const MAX_SUPERSAMPLE_PIXELS = 36e6;

/** The scale a frame of this output size can really draw at: never past the GPU's texture size or the supersample budget. */
export function safeFrameScale(scale, outputWidth, outputHeight, maxTextureSize = 8192) {
  const width = Math.max(1, outputWidth), height = Math.max(1, outputHeight);
  const budget = Math.max(1, Math.sqrt(MAX_SUPERSAMPLE_PIXELS / (width * height)));
  return Math.max(0.25, Math.min(scale, maxTextureSize / width, maxTextureSize / height, budget));
}

/** Settings with junk dropped: { mode: 'off' | 'fsr1' | 'temporal', scale: 0.25-2, sharpness: 0-1 }. */
export function normalizeFrameSettings(settings) {
  const mode = ['off', 'fsr1', 'temporal'].includes(settings?.mode) ? settings.mode : 'off';
  const scale = Number.isFinite(settings?.scale) ? Math.min(2, Math.max(0.25, settings.scale)) : 1;
  const sharpness = Number.isFinite(settings?.sharpness) ? Math.min(1, Math.max(0, settings.sharpness)) : 0;
  return { mode, scale, sharpness };
}

/** True when a frame with these settings and this look has to go through the pipeline at all. */
export function needsPipeline(settings, look) {
  return settings.mode !== 'off' || Math.abs(settings.scale - 1) > 1e-6 || Boolean(look && (worldFxActive(look) || reflectionsActive(look)));
}

function screenTarget(renderer, width, height) {
  const depthTexture = new THREE.DepthTexture(width, height, THREE.UnsignedInt248Type);
  depthTexture.format = THREE.DepthStencilFormat;
  const target = new THREE.WebGLRenderTarget(width, height, {
    colorSpace: renderer.outputColorSpace, internalFormat: 'RGBA8', depthBuffer: true, stencilBuffer: true, depthTexture, samples: 0,
    minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false,
  });
  target.isXRRenderTarget = true;
  // three's render targets carry no userData of their own.
  target.userData = { screen: true };
  return target;
}

// The finished frame at output size, for a last full-frame pass (the CS2 LUT) to read instead of copying the canvas back.
function outputTarget(renderer, width, height) {
  const target = new THREE.WebGLRenderTarget(width, height, {
    colorSpace: renderer.outputColorSpace, internalFormat: 'RGBA8', depthBuffer: false,
    minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false,
  });
  target.isXRRenderTarget = true;
  target.userData = { screen: true };
  return target;
}

// Live frames drawn without the pipeline before it frees its screen targets (the upscaler or the atmosphere was switched
// off, or an export drew at a supersampled size). A frame that needs them again allocates them again.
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
  let world;
  let overlay;
  let upscaler;
  let effects;
  let reflections;
  // The reflected world, when both reflections and the atmosphere run: the atmosphere then reads it instead of W.
  let reflected;
  // The resolved frame, when the view asks end() for it instead of the canvas.
  let output;
  let copy;
  let frameIndex = 0;
  let sizeKey = '';
  let lastMode = '';
  let idleFrames = 0;
  // The frame being drawn: null between frames.
  let frame = null;
  const drawingSize = new THREE.Vector2();
  const restores = new Map();
  const jitterTarget = { x: 0, y: 0 };
  const noJitter = Object.freeze({ x: 0, y: 0 });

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

  // Frees the screen targets and keeps the passes, whose shader programs would otherwise compile again.
  function release() {
    for (const target of [world, overlay, reflected, output]) {
      target?.depthTexture?.dispose();
      target?.dispose();
    }
    world = overlay = reflected = output = undefined;
    sizeKey = '';
    idleFrames = 0;
  }

  return {
    /**
     * Starts a frame: binds the world target and picks this frame's jitter. `cameras` are the cameras to jitter (the world
     * and viewmodel cameras). `reset` drops the temporal history (camera cuts). Returns the internal size.
     */
    begin(renderer, { mode, scale, sharpness, cameras = [], reset = false }) {
      renderer.getDrawingBufferSize(drawingSize);
      const outputWidth = Math.max(1, drawingSize.x), outputHeight = Math.max(1, drawingSize.y);
      const { width, height } = internalSize(outputWidth, outputHeight,
        safeFrameScale(scale, outputWidth, outputHeight, renderer.capabilities?.maxTextureSize));
      const resized = resize(renderer, width, height);
      idleFrames = 0;
      const temporal = mode === 'temporal';
      const jitter = temporal ? haltonJitter(frameIndex, 8, jitterTarget) : noJitter;
      frameIndex = (frameIndex + 1) % 1024;
      frame = {
        mode, sharpness, width, height, outputWidth, outputHeight, jitter, temporal,
        cameras: new Set(cameras), reset: reset || resized || mode !== lastMode, worldDepth: null, overlaid: false,
      };
      lastMode = mode;
      renderer.setRenderTarget(world);
      return { width, height };
    },

    /** Inside renderer.render (scene.onBeforeRender): jitters a camera this frame jitters. */
    jitter(camera) {
      if (!frame?.temporal || !frame.cameras.has(camera) || restores.has(camera)) return;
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

    /**
     * After the world (and before the scope, viewmodel and overlays): draws the world through the screen-space atmosphere
     * into the overlay target and binds it. `depthTexture` is the world's depth when a pass (depth of field, motion blur)
     * drew the world into its own target; otherwise the world target's own depth is used.
     */
    afterWorld(renderer, { camera, look, time = 0, sun, depthTexture = null, shelter = null }) {
      if (!frame || frame.overlaid) return;
      frame.worldDepth = depthTexture ?? world.depthTexture;
      const atmosphere = Boolean(look) && worldFxActive(look);
      const mirror = Boolean(look) && reflectionsActive(look);
      // With no screen-space pass to run, the scope, viewmodel and overlays draw straight over the world in W, saving a
      // full-frame copy. Only the temporal resolve needs them apart: it finds the first-person pixels by O's depth.
      if (!atmosphere && !mirror && !frame.temporal) return;
      let color = world.texture;
      if (mirror && atmosphere) {
        reflected ??= new THREE.WebGLRenderTarget(frame.width, frame.height, {
          internalFormat: 'RGBA8', depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false,
        });
        if (reflected.width !== frame.width || reflected.height !== frame.height) reflected.setSize(frame.width, frame.height);
        renderer.setRenderTarget(reflected);
        if ((reflections ??= createScreenReflections()).render(renderer, { color, depth: frame.worldDepth, width: frame.width,
          height: frame.height, camera, look, temporal: frame.temporal, shelter })) color = reflected.texture;
      }
      overlay ??= screenTarget(renderer, frame.width, frame.height);
      renderer.setRenderTarget(overlay);
      // The overlay's depth must read "nothing" before the viewmodel pass, which is how end() finds the viewmodel.
      renderer.clear(false, true, true);
      const drawn = atmosphere ? (effects ??= createWorldEffects()).render(renderer, {
        color, depth: frame.worldDepth, width: frame.width, height: frame.height, camera, look, time,
        sun: sun ?? NO_SUN,
      }) : mirror && (reflections ??= createScreenReflections()).render(renderer, { color, depth: frame.worldDepth,
        width: frame.width, height: frame.height, camera, look, temporal: frame.temporal, shelter });
      if (!drawn) (copy ??= createCopyPass()).render(renderer, color);
      frame.overlaid = true;
    },

    /**
     * Ends the frame: binds the canvas and resolves the internal image into it at full size. With `toTexture` the image
     * goes into an output-sized target instead, whose texture is returned for a last pass to draw onto the canvas
     * (the canvas is bound again on return); otherwise returns null.
     */
    end(renderer, { camera, toTexture = false }) {
      if (!frame) return null;
      const current = frame;
      frame = null;
      for (const [cam, restore] of restores) { restore(); restores.delete(cam); }
      if (toTexture) {
        if (output && (output.width !== current.outputWidth || output.height !== current.outputHeight)) {
          output.dispose();
          output = undefined;
        }
        output ??= outputTarget(renderer, current.outputWidth, current.outputHeight);
      }
      renderer.setRenderTarget(toTexture ? output : null);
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
      if (!toTexture) return null;
      renderer.setRenderTarget(null);
      return output.texture;
    },

    /** Drops the temporal history: the next frame starts clean. */
    reset() { lastMode = ''; },

    /** A live frame drew without the pipeline: after IDLE_RELEASE_FRAMES of them in a row its targets are freed. */
    idle() {
      if (!world && !output) return;
      idleFrames += 1;
      if (idleFrames >= IDLE_RELEASE_FRAMES) release();
    },

    /** Frees the screen targets now (after an export), keeping the passes. The next frame allocates what it needs. */
    release,

    dispose() {
      release();
      upscaler?.dispose();
      effects?.dispose();
      reflections?.dispose();
      copy?.dispose();
      upscaler = effects = reflections = copy = undefined;
    },
  };
}
