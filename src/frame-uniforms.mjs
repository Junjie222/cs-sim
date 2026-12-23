import * as THREE from 'three';

// What every material may want to know about the frame being drawn, as shared uniform objects: a material that puts one of
// these objects into its uniforms (or into `shader.uniforms` in onBeforeCompile) always reads the current frame, with one
// update a frame for all of them and nothing to keep in step by hand.
//
// The frame pipeline sets them, in this order:
//   begin()        frameSize, frameTexel, frameScale, frameJitter, frameMipBias, frameIndex
//   beforeWorld()  frameTime, frameViewProjection, framePreviousViewProjection; then its onBeforeWorld hooks run, with the
//                  frame's target bound and nothing drawn yet
//   (the view draws the world)
//   afterWorld()   its onAfterWorld hooks run first, with the world's own target still bound and its depth intact, before
//                  any filter, scope or viewmodel
// framePreviousViewProjection is the last frame's camera, or this frame's own after a cut, so motion reads as none.
// Both matrices are the camera's own, without the temporal jitter, which is in frameJitter (internal pixels).
export const FRAME_UNIFORMS = Object.freeze({
  /** Pixels being drawn (inside a target that may be larger), and one over them. */
  frameSize: { value: new THREE.Vector2(1, 1) },
  frameTexel: { value: new THREE.Vector2(1, 1) },
  /** Drawn size over canvas size: under 1 with an upscaler or dynamic resolution, over 1 in supersampled exports. */
  frameScale: { value: 1 },
  /** log2(frameScale) when an upscaler rebuilds the missing detail, else 0: add it to a texture lookup's bias. */
  frameMipBias: { value: 0 },
  frameJitter: { value: new THREE.Vector2() },
  frameIndex: { value: 0 },
  /** Take or match time in seconds. */
  frameTime: { value: 0 },
  frameViewProjection: { value: new THREE.Matrix4() },
  framePreviousViewProjection: { value: new THREE.Matrix4() },
});

/** GLSL declarations for the uniforms above, for a material that uses them all. */
export const FRAME_UNIFORMS_SHADER = `
  uniform vec2 frameSize, frameTexel, frameJitter;
  uniform float frameScale, frameMipBias, frameTime;
  uniform int frameIndex;
  uniform mat4 frameViewProjection, framePreviousViewProjection;`;
