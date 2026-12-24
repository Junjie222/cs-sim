import * as THREE from 'three';
// A renderer that draws nothing but records what a frame asks of it: each render with the target it went to, and each copy
// out of the multisampled surface. Enough of WebGL 2 for the frame pipeline's own surface (scene-target.mjs).

export function fakeWebGL({ width = 1280, height = 720, maxSamples = 8 } = {}) {
  const log = [];
  const properties = new WeakMap();
  const bound = {};
  const live = { framebuffers: 0, renderbuffers: 0 };
  const allocations = [];
  let next = 0;
  let target = null;
  const gl = {
    FRAMEBUFFER: 'framebuffer', READ_FRAMEBUFFER: 'read', DRAW_FRAMEBUFFER: 'draw', RENDERBUFFER: 'renderbuffer', RGBA8: 'rgba8',
    DEPTH24_STENCIL8: 'depth-stencil', COLOR_ATTACHMENT0: 'color', DEPTH_STENCIL_ATTACHMENT: 'depth-stencil-attachment',
    TEXTURE_2D: '2d', NONE: 0, NEAREST: 'nearest', COLOR_BUFFER_BIT: 1, DEPTH_BUFFER_BIT: 2,
    isContextLost: () => false,
    createFramebuffer: () => { live.framebuffers++; return { framebuffer: next++ }; },
    createRenderbuffer: () => { live.renderbuffers++; return { renderbuffer: next++ }; },
    deleteFramebuffer(object) { if (object) live.framebuffers--; },
    deleteRenderbuffer(object) { if (object) live.renderbuffers--; },
    bindRenderbuffer() {},
    renderbufferStorageMultisample(_, samples, format, w, h) { allocations.push({ samples, format, width: w, height: h }); },
    framebufferRenderbuffer() {},
    framebufferTexture2D() {},
    drawBuffers() {},
    blitFramebuffer(x0, y0, x1, y1, u0, v0, u1, v1, mask) {
      log.push({ blit: mask === 1 ? 'color' : 'depth', from: bound.read, to: bound.draw, size: [x1, y1], same: x1 === u1 && y1 === v1 });
    },
  };
  const get = object => {
    if (!properties.has(object)) properties.set(object, {});
    return properties.get(object);
  };
  const renderer = {
    isWebGLRenderer: true, outputColorSpace: 'srgb', autoClear: true, info: {}, capabilities: { maxSamples, maxTextureSize: 16384 },
    domElement: { width, height },
    state: {
      bindFramebuffer(slot, framebuffer) { bound[slot] = framebuffer; },
      setScissorTest() {},
    },
    properties: { get },
    getContext: () => gl,
    getDrawingBufferSize(out) { return out.set(this.domElement.width, this.domElement.height); },
    getRenderTarget: () => target,
    getActiveCubeFace: () => 0,
    getActiveMipmapLevel: () => 0,
    setRenderTarget(value) { target = value; },
    setRenderTargetFramebuffer(object, framebuffer) { get(object).__webglFramebuffer = framebuffer; },
    initRenderTarget(object) { get(object).__webglFramebuffer = { framebuffer: next++ }; },
    initTexture(texture) { get(texture).__webglTexture = {}; },
    clear() {},
    clearDepth() {},
    getClearAlpha: () => 1,
    getClearColor: color => color,
    setClearColor() {},
    render(scene) {
      log.push({ draw: scene.name || scene.children[0]?.material?.name || 'quad', target, on: target === null ? 'canvas' : target.userData?.screen ? 'screen' : 'data',
        size: target?.viewport ? [target.viewport.z, target.viewport.w] : null });
    },
  };
  return {
    renderer, gl, log, live, allocations,
    /** The frame's draws as [name, 'canvas' | 'screen' | 'data'], and how often its colour and depth were resolved. */
    draws: () => log.filter(entry => entry.draw).map(entry => [entry.draw, entry.on]),
    resolves: kind => log.filter(entry => entry.blit === kind).length,
    resize(w, h) { renderer.domElement.width = w; renderer.domElement.height = h; },
    clearLog() { log.length = 0; },
  };
}

/** Plain guns for slots 0 to 31, so that a view has something to draw in the hand: without a model nothing stands in for one. */
export const plainGuns = () => new Map(Array.from({ length: 32 }, (_, slot) => [slot, { scene: new THREE.Group(), animations: [] }]));
