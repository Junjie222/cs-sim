import * as THREE from 'three';

// Frame blending renders several sub-frames per output frame and averages them, the classic CS edit motion blur.
export const FRAME_BLEND_SAMPLES = [1, 4, 8, 16, 32];
// Shutter as a fraction of the frame interval: 0.5 is a 180° shutter, 1 blends the whole interval. Any share in between works.
export const FRAME_BLEND_SHUTTERS = [0.125, 0.25, 0.375, 0.5, 0.625, 0.75, 0.85, 1];
export const FADE_CHOICES = [0, 0.25, 0.5, 1, 2];

export function normalizeBlend(samples, shutter) {
  return {
    samples: FRAME_BLEND_SAMPLES.includes(samples) ? samples : 1,
    shutter: shutter > 0 && shutter <= 1 ? shutter : 1,
  };
}

// Output-time offsets of one blended frame's sub-frames, spread evenly over the open shutter: from the frame's time on, or
// `centered` around it, so the blur reaches as far back as ahead.
export function blendOffsets(samples, fps, shutter = 1, centered = false) {
  const count = FRAME_BLEND_SAMPLES.includes(samples) ? samples : 1;
  const open = Math.min(1, Math.max(0, shutter)) / fps;
  const first = centered && count > 1 ? (open / count - open) / 2 : 0;
  return Array.from({ length: count }, (_, index) => first + index * open / count);
}

// How visible the picture is at an output time: 0 is black, 1 is untouched. Fades are linear.
export function fadeLevel(seconds, duration, fadeIn = 0, fadeOut = 0) {
  const rise = fadeIn > 0 ? Math.min(1, Math.max(0, seconds / fadeIn)) : 1;
  const fall = fadeOut > 0 ? Math.min(1, Math.max(0, (duration - seconds) / fadeOut)) : 1;
  return Math.min(rise, fall);
}

// Fades a mixed AudioBuffer (or anything with numberOfChannels, sampleRate and getChannelData) in place.
export function fadeAudio(audio, fadeIn = 0, fadeOut = 0) {
  if (!audio || (!(fadeIn > 0) && !(fadeOut > 0))) return audio;
  const duration = audio.length / audio.sampleRate;
  const inSamples = Math.min(audio.length, Math.ceil(fadeIn * audio.sampleRate));
  const outStart = Math.max(0, audio.length - Math.ceil(fadeOut * audio.sampleRate));
  for (let channel = 0; channel < audio.numberOfChannels; channel++) {
    const data = audio.getChannelData(channel);
    for (let index = 0; index < inSamples; index++) data[index] *= fadeLevel(index / audio.sampleRate, duration, fadeIn, fadeOut);
    for (let index = Math.max(inSamples, outStart); index < audio.length; index++) {
      data[index] *= fadeLevel(index / audio.sampleRate, duration, fadeIn, fadeOut);
    }
  }
  return audio;
}

/** One mix out of several, each starting `at` its second: [{ audio, at }]. Null when none has any sound. */
export function joinAudio(mixes, duration, create = options => new AudioBuffer(options)) {
  const any = mixes.find(({ audio }) => audio)?.audio;
  if (!any) return null;
  const joined = create({ length: Math.ceil(duration * any.sampleRate), numberOfChannels: any.numberOfChannels, sampleRate: any.sampleRate });
  for (const { audio, at } of mixes) if (audio) for (let channel = 0; channel < joined.numberOfChannels; channel++) {
    const from = Math.round(at * joined.sampleRate), data = joined.getChannelData(channel);
    data.set(audio.getChannelData(Math.min(channel, audio.numberOfChannels - 1)).subarray(0, Math.max(0, data.length - from)), from);
  }
  return joined;
}

const SCREEN_VERTEX = `
  varying vec2 screenUv;
  void main() {
    screenUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

// Averages finished canvas frames on the GPU, in linear light or (`linear: false`, for a matte) as the values stand. Call begin(), then add() after each sub-frame has
// been drawn to the canvas, then finish() to write the average back to the canvas.
export function createFrameBlender() {
  const size = new THREE.Vector2();
  const screenCamera = new THREE.Camera();
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
  quad.frustumCulled = false;
  const scene = new THREE.Scene();
  scene.add(quad);
  const accumulate = new THREE.ShaderMaterial({
    uniforms: { frame: { value: null }, weight: { value: 1 }, light: { value: 1 } },
    vertexShader: SCREEN_VERTEX,
    fragmentShader: `
      uniform sampler2D frame;
      uniform float weight;
      uniform float light;
      varying vec2 screenUv;
      void main() {
        vec4 color = texture2D(frame, screenUv);
        gl_FragColor = vec4((light > 0.5 ? sRGBTransferEOTF(color) : color).rgb * weight, weight);
      }
    `,
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneFactor,
    blendSrcAlpha: THREE.OneFactor,
    blendDstAlpha: THREE.OneFactor,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
  });
  const resolve = new THREE.ShaderMaterial({
    uniforms: { sum: { value: null }, light: accumulate.uniforms.light },
    vertexShader: SCREEN_VERTEX,
    fragmentShader: `
      uniform sampler2D sum;
      uniform float light;
      varying vec2 screenUv;
      void main() {
        vec4 color = vec4(texture2D(sum, screenUv).rgb, 1.0);
        gl_FragColor = light > 0.5 ? sRGBTransferOETF(color) : color;
      }
    `,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
  });
  let capture;
  let target;

  function render(renderer, material, renderTarget, clear) {
    const previousTarget = renderer.getRenderTarget();
    const autoClear = renderer.autoClear;
    renderer.autoClear = clear;
    quad.material = material;
    renderer.setRenderTarget(renderTarget);
    renderer.render(scene, screenCamera);
    renderer.setRenderTarget(previousTarget);
    renderer.autoClear = autoClear;
  }

  return {
    begin(renderer, { linear = true } = {}) {
      accumulate.uniforms.light.value = linear ? 1 : 0;
      renderer.getDrawingBufferSize(size);
      if (!target || target.width !== size.x || target.height !== size.y) {
        capture?.dispose();
        target?.dispose();
        capture = new THREE.FramebufferTexture(size.x, size.y);
        target = new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType, depthBuffer: false });
      }
      const previousTarget = renderer.getRenderTarget();
      const clearColor = renderer.getClearColor(new THREE.Color());
      const clearAlpha = renderer.getClearAlpha();
      renderer.setRenderTarget(target);
      renderer.setClearColor(0x000000, 0);
      renderer.clear(true, false, false);
      renderer.setClearColor(clearColor, clearAlpha);
      renderer.setRenderTarget(previousTarget);
    },
    // Copies the canvas as it stands into the running average with this weight (1 / sample count).
    add(renderer, weight) {
      const previousTarget = renderer.getRenderTarget();
      renderer.setRenderTarget(null);
      renderer.copyFramebufferToTexture(capture);
      renderer.setRenderTarget(previousTarget);
      accumulate.uniforms.frame.value = capture;
      accumulate.uniforms.weight.value = weight;
      render(renderer, accumulate, target, false);
    },
    finish(renderer) {
      resolve.uniforms.sum.value = target.texture;
      render(renderer, resolve, null, true);
    },
    dispose() {
      capture?.dispose();
      target?.dispose();
      accumulate.dispose();
      resolve.dispose();
      quad.geometry.dispose();
    },
  };
}
