import * as THREE from 'three';
import { warmPasses } from './pass-warm.mjs';

// In-engine upscaling for the game view, the replay editor and video export, in the spirit of AMD FSR 1, FSR 2 and DLSS.
// The frame pipeline (frame-pipeline.mjs) draws the world and the viewmodel into an internal target at the render scale,
// shaken by a sub-pixel jitter each frame for the temporal mode, then calls render() to rebuild the frame at the output
// size into whatever target is bound (the canvas, or an export frame).
//
//   off       a bilinear stretch
//   fsr1      FXAA on the internal frame (it has no MSAA, and FSR 1 expects anti-aliased input), AMD FSR 1 EASU, then RCAS
//   temporal  temporal anti-aliasing and upscaling: each frame's jittered samples are weighted by how close their true
//             positions fall to each output pixel and gathered into an output-sized history, which is reprojected through
//             the depth buffer and clipped to the current frame's neighbourhood
//   rebuild   EASU, then RCAS: a frame the dynamic resolution drew smaller. It has MSAA, so FXAA would only soften it, and it
//             fills part of a texture that keeps its size. Not a setting: the frame pipeline picks it
//
// A frame drawn above the output size (supersampled exports) is never stretched or run through EASU: every mode
// area-filters it down in linear light (the temporal mode before its resolve). A frame drawn at the output size is copied
// as it is, or resolved by the temporal mode, which is then plain TAA. Sharpness above 0 ends every mode with one RCAS pass.
//
// Image convention: every texture coming in holds display-referred, tone-mapped, sRGB-encoded values (RGBA8), and the
// output is sRGB-encoded too. FXAA, EASU and RCAS work on the encoded values, the perceptual space AMD designed them for.
// Passes that average light (the area filter and the temporal history) decode to linear light first so an edge pixel
// half covered by white is half as bright, not darker; the history is kept in linear light in a half-float target.

export const UPSCALERS = Object.freeze({ off: { label: 'Off' }, fsr1: { label: 'FSR 1 (spatial)' }, temporal: { label: 'Temporal (TAAU)' } });
export const UPSCALE_QUALITIES = Object.freeze({
  native: { label: 'Native', scale: 1 }, ultraQuality: { label: 'Ultra Quality', scale: 1 / 1.3 }, quality: { label: 'Quality', scale: 1 / 1.5 },
  balanced: { label: 'Balanced', scale: 1 / 1.7 }, performance: { label: 'Performance', scale: 1 / 2 }, ultraPerformance: { label: 'Ultra Performance', scale: 1 / 3 },
});

/** The internal frame size for an output size and a render scale; a scale above 1 supersamples. */
export function internalSize(width, height, scale) {
  const factor = Number.isFinite(scale) && scale > 0 ? scale : 1;
  return { width: Math.max(1, Math.round(width * factor)), height: Math.max(1, Math.round(height * factor)) };
}

function halton(index, base) {
  let result = 0;
  let fraction = 1 / base;
  for (let i = index; i > 0; i = Math.floor(i / base)) {
    result += (i % base) * fraction;
    fraction /= base;
  }
  return result;
}

/**
 * The sub-pixel camera jitter for frame `index`, in internal pixels within [-0.5, 0.5): the Halton (2, 3) sequence, which
 * spreads any run of frames evenly over the pixel. It repeats every `phases` frames and starts at Halton index 1, because
 * index 0 is the pixel corner (0, 0) for both bases. `target` lets a caller reuse one object every frame.
 * When upscaling, FSR 2 uses about 8 * (output / internal)^2 phases so every output pixel collects several samples:
 * 32 at half resolution. Eight still converges, with a little more shimmer on sub-pixel detail.
 */
export function haltonJitter(index, phases = 8, target = {}) {
  const count = Math.max(1, Math.floor(phases) || 1);
  const step = ((Math.floor(index) || 0) % count + count) % count + 1;
  target.x = halton(step, 2) - 0.5;
  target.y = halton(step, 3) - 0.5;
  return target;
}

const noop = () => {};
const jitterStates = new WeakMap();

/**
 * Shifts a perspective camera's projection so every world point lands `jitter.x` internal pixels right of and `jitter.y`
 * internal pixels above (gl_FragCoord's convention) where it would. Returns a function that puts projectionMatrix and
 * projectionMatrixInverse back exactly; jittering the same camera again before that restores it first.
 *
 * Why elements 8 and 9: a perspective projection's bottom row is (0, 0, -1, 0), so clip w = -z(view), and elements[8]
 * (row 0, column 2) adds e8 * z(view) to clip x. Lowering it by dx moves NDC x by -dx * z / -z = +dx (right) for every
 * depth alike; dx = 2 * jitter.x / width turns pixels into NDC units (NDC spans 2 across `width` pixels). elements[9] does
 * the same for y, which points up. The new matrix is the old one with a clip-space shift S = translate(dx * w, dy * w) in
 * front of it, so its inverse is the old inverse times S^-1, which only changes the inverse's last column.
 */
export function jitterCamera(camera, jitter, width, height) {
  if (!camera?.isPerspectiveCamera) return noop;
  let state = jitterStates.get(camera);
  if (!state) {
    state = { active: false, projection: new Array(16), inverse: new Array(16), restore: null };
    // One restore function per camera, so a jitter every frame allocates nothing.
    state.restore = () => {
      if (!state.active) return;
      state.active = false;
      camera.projectionMatrix.fromArray(state.projection);
      camera.projectionMatrixInverse.fromArray(state.inverse);
    };
    jitterStates.set(camera, state);
  }
  state.restore();
  // Math.max(1, NaN) is NaN: a missing size must not turn the projection into NaN for the frame.
  const dx = 2 * (Number(jitter?.x) || 0) / (width >= 1 ? width : 1);
  const dy = 2 * (Number(jitter?.y) || 0) / (height >= 1 ? height : 1);
  camera.projectionMatrix.toArray(state.projection);
  camera.projectionMatrixInverse.toArray(state.inverse);
  state.active = true;
  const projection = camera.projectionMatrix.elements;
  projection[8] -= dx;
  projection[9] -= dy;
  const inverse = camera.projectionMatrixInverse.elements;
  for (let row = 0; row < 4; row++) inverse[12 + row] -= dx * inverse[row] + dy * inverse[4 + row];
  return state.restore;
}

/** RCAS sharpness in AMD's stops (0 is the strongest, each stop halves it) for a 0-1 sharpness: 1 is 0 stops, 0 is 2. */
export function rcasStops(sharpness) {
  return 2 * (1 - Math.min(1, Math.max(0, Number(sharpness) || 0)));
}

/**
 * How strongly RCAS sharpens a frame rebuilt from this share of the resolution (0-1, linear): about as much as the frame lost,
 * so the picture neither goes soft nor visibly changes as the resolution moves. Fitted at sharpness 1 to the mean gradient of
 * full frames of CS:GO Nuke; RCAS at its own full strength overshot it by half and more. The setting takes off up to half.
 */
export function rebuildStrength(scale, sharpness) {
  const lost = Math.min(1, Math.max(0, (1 - scale) / 0.3));
  return 0.6 * lost ** 0.4 * (0.5 + 0.5 * Math.min(1, Math.max(0, sharpness)));
}

/**
 * Which passes a frame runs: { fxaa, spatial, temporal, rcas }. `spatial` is the resize from the internal frame:
 * 'bilinear' or 'easu' to upscale, 'downsample' (area filter in linear light) for a frame larger than the output, 'copy'
 * for one the same size, or 'none'. The temporal mode resolves straight from the internal frame, or after the downsample
 * when the frame is larger than the output. `out` lets the upscaler reuse one object every frame.
 */
export function upscalePasses({ mode, width, height, outputWidth, outputHeight, sharpness }, out = {}) {
  const temporal = mode === 'temporal';
  const fsr1 = mode === 'fsr1';
  const edges = fsr1 || mode === 'rebuild';
  const upscale = width < outputWidth || height < outputHeight;
  const same = width === outputWidth && height === outputHeight;
  out.fxaa = fsr1;
  out.temporal = temporal;
  if (temporal) out.spatial = upscale || same ? 'none' : 'downsample';
  else out.spatial = same ? 'copy' : upscale ? (edges ? 'easu' : 'bilinear') : 'downsample';
  out.rcas = sharpness > 0 || mode === 'rebuild';
  return out;
}

// Texels an area-filtered output pixel can cover per axis: enough for supersampling up to 7x.
const DOWNSAMPLE_TAPS = 8;
// The history's weight limit, in units of one sample right on a pixel's centre. Native-resolution TAA gathers about
// pi / 2.29 = 1.37 of that a frame, so the limit holds the blend near 0.1 there; at low render scales each frame's
// samples cover a pixel less and the history is trusted for longer, as in FSR 2.
const MAX_HISTORY_WEIGHT = 12;
// The clip box around the neighbourhood mean, in standard deviations.
const CLIP_GAMMA = 1.25;
// How fast a moving pixel's history loses trust, per pixel of motion in a 1080-pixel-tall frame. Motion is measured
// against the frame height so a 4K export trusts its history exactly as long as the 1080p preview does.
const MOTION_PENALTY = 0.25;

/** The temporal shader's motion penalty per output pixel of motion, for a frame `outputHeight` pixels tall. */
export function motionPenalty(outputHeight) {
  return MOTION_PENALTY * 1080 / Math.max(1, Number(outputHeight) || 1080);
}

/**
 * The most a pixel's history may weigh after it moved `motionPixels` output pixels since last frame (mirrors the
 * temporal shader): MAX_HISTORY_WEIGHT when still, less the faster it moves across the screen.
 */
export function historyWeightLimit(motionPixels, outputHeight) {
  return MAX_HISTORY_WEIGHT / (1 + motionPenalty(outputHeight) * Math.max(0, motionPixels));
}

const vertexShader = 'varying vec2 screenUv; void main() { screenUv = uv; gl_Position = vec4(position.xy, 0., 1.); }';

// The exact sRGB transfer functions. Inputs to srgbToLinear are 0-1 texture values; linearToSrgb clamps first so pow()
// never sees a negative base (undefined in GLSL, and a NaN would survive mix()).
const transferGlsl = `
  vec3 srgbToLinear(vec3 c) {
    return mix(pow((c + 0.055) / 1.055, vec3(2.4)), c / 12.92, vec3(lessThanEqual(c, vec3(0.04045))));
  }
  vec3 linearToSrgb(vec3 c) {
    c = clamp(c, 0.0, 1.0);
    return mix(1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, c * 12.92, vec3(lessThanEqual(c, vec3(0.0031308))));
  }
`;

// FXAA, adapted from three.js's examples/jsm/shaders/FXAAShader.js (MIT; NVIDIA FXAA after Jasper Flick's version and
// Dave Hoskins' GLSL port), set light: FXAA 3.11's "high quality" edge thresholds instead of three's ultra ones, and
// subpixel blending at 0.25 instead of 1. It takes the stairs off geometry edges before EASU; stronger settings smeared
// texture detail enough that FSR 1 came out softer than a bilinear stretch on clean frames.
const fxaaFragment = `
  uniform sampler2D image;
  uniform vec2 texelSize;
  varying vec2 screenUv;

  #define EDGE_STEP_COUNT 6
  #define EDGE_GUESS 8.0
  const float edgeSteps[EDGE_STEP_COUNT] = float[EDGE_STEP_COUNT](1.0, 1.5, 2.0, 2.0, 2.0, 4.0);
  const float contrastThreshold = 0.0625;
  const float relativeThreshold = 0.125;
  const float subpixelBlending = 0.25;

  float lumaAt(vec2 uv) { return dot(texture2D(image, uv).rgb, vec3(0.3, 0.59, 0.11)); }

  void main() {
    vec2 uv = screenUv;
    float m = lumaAt(uv);
    float n = lumaAt(uv + vec2(0.0, texelSize.y));
    float e = lumaAt(uv + vec2(texelSize.x, 0.0));
    float s = lumaAt(uv - vec2(0.0, texelSize.y));
    float w = lumaAt(uv - vec2(texelSize.x, 0.0));
    float highest = max(max(max(max(n, e), s), w), m);
    float lowest = min(min(min(min(n, e), s), w), m);
    float contrast = highest - lowest;
    if (contrast < max(contrastThreshold, relativeThreshold * highest)) {
      gl_FragColor = vec4(texture2D(image, uv).rgb, 1.0);
      return;
    }
    float ne = lumaAt(uv + texelSize);
    float nw = lumaAt(uv + vec2(-texelSize.x, texelSize.y));
    float se = lumaAt(uv + vec2(texelSize.x, -texelSize.y));
    float sw = lumaAt(uv - texelSize);

    // How far the centre stands out from its 3x3 average: lone pixels blend toward their neighbours.
    float average = (2.0 * (n + e + s + w) + ne + nw + se + sw) / 12.0;
    float pixelBlend = smoothstep(0.0, 1.0, clamp(abs(average - m) / contrast, 0.0, 1.0));
    pixelBlend = pixelBlend * pixelBlend * subpixelBlending;

    float horizontal = abs(n + s - 2.0 * m) * 2.0 + abs(ne + se - 2.0 * e) + abs(nw + sw - 2.0 * w);
    float vertical = abs(e + w - 2.0 * m) * 2.0 + abs(ne + nw - 2.0 * n) + abs(se + sw - 2.0 * s);
    bool isHorizontal = horizontal >= vertical;
    float pLuma = isHorizontal ? n : e;
    float nLuma = isHorizontal ? s : w;
    float pGradient = abs(pLuma - m);
    float nGradient = abs(nLuma - m);
    float pixelStep = isHorizontal ? texelSize.y : texelSize.x;
    float oppositeLuma = pLuma;
    float gradient = pGradient;
    if (pGradient < nGradient) {
      pixelStep = -pixelStep;
      oppositeLuma = nLuma;
      gradient = nGradient;
    }

    // Walk along the edge both ways to its ends; the nearer end says how far across the edge this pixel samples.
    vec2 uvEdge = uv;
    vec2 edgeStep;
    if (isHorizontal) {
      uvEdge.y += pixelStep * 0.5;
      edgeStep = vec2(texelSize.x, 0.0);
    } else {
      uvEdge.x += pixelStep * 0.5;
      edgeStep = vec2(0.0, texelSize.y);
    }
    float edgeLuma = (m + oppositeLuma) * 0.5;
    float gradientThreshold = gradient * 0.25;

    vec2 puv = uvEdge + edgeStep * edgeSteps[0];
    float pDelta = lumaAt(puv) - edgeLuma;
    bool pAtEnd = abs(pDelta) >= gradientThreshold;
    for (int i = 1; i < EDGE_STEP_COUNT && !pAtEnd; i++) {
      puv += edgeStep * edgeSteps[i];
      pDelta = lumaAt(puv) - edgeLuma;
      pAtEnd = abs(pDelta) >= gradientThreshold;
    }
    if (!pAtEnd) puv += edgeStep * EDGE_GUESS;

    vec2 nuv = uvEdge - edgeStep * edgeSteps[0];
    float nDelta = lumaAt(nuv) - edgeLuma;
    bool nAtEnd = abs(nDelta) >= gradientThreshold;
    for (int i = 1; i < EDGE_STEP_COUNT && !nAtEnd; i++) {
      nuv -= edgeStep * edgeSteps[i];
      nDelta = lumaAt(nuv) - edgeLuma;
      nAtEnd = abs(nDelta) >= gradientThreshold;
    }
    if (!nAtEnd) nuv -= edgeStep * EDGE_GUESS;

    float pDistance = isHorizontal ? puv.x - uv.x : puv.y - uv.y;
    float nDistance = isHorizontal ? uv.x - nuv.x : uv.y - nuv.y;
    float shortest = pDistance <= nDistance ? pDistance : nDistance;
    bool deltaSign = pDistance <= nDistance ? pDelta >= 0.0 : nDelta >= 0.0;
    float edgeBlend = deltaSign == (m - edgeLuma >= 0.0) ? 0.0 : 0.5 - shortest / (pDistance + nDistance);

    float blend = max(pixelBlend, edgeBlend);
    if (isHorizontal) uv.y += pixelStep * blend;
    else uv.x += pixelStep * blend;
    gl_FragColor = vec4(texture2D(image, uv).rgb, 1.0);
  }
`;

/*
 * EASU and RCAS below are a GLSL port of AMD FidelityFX Super Resolution 1.0 (ffx_fsr1.h, FP32 path), from GPUOpen:
 *
 * Copyright (c) 2021 Advanced Micro Devices, Inc. All rights reserved.
 * Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated
 * documentation files (the "Software"), to deal in the Software without restriction, including without limitation the
 * rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit
 * persons to whom the Software is furnished to do so, subject to the following conditions:
 * The above copyright notice and this permission notice shall be included in all copies or substantial portions of the
 * Software.
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE
 * WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR
 * COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR
 * OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
 *
 * Differences from the HLSL: WebGL2 has no textureGather, so the 12 taps are texelFetch with edge clamping (the same values
 * the clamped gathers return). GL's texel rows run bottom-up; EASU's taps and its sub-texel position are both taken in
 * that grid, so the kernel is simply mirrored with the image. EASU keeps AMD's approximate reciprocals bit for bit: they
 * shape its analysis and keep 1/0 finite where it divides by a zero gradient. RCAS's final division is exact (see there).
 */
const fsrApproximationsGlsl = `
  float rcpLo(float a) { return uintBitsToFloat(0x7ef07ebbu - floatBitsToUint(a)); }
  float rsqLo(float a) { return uintBitsToFloat(0x5f347d74u - (floatBitsToUint(a) >> 1u)); }
  float rcpMed(float a) {
    float b = uintBitsToFloat(0x7ef19fffu - floatBitsToUint(a));
    return b * (-b * a + 2.0);
  }
`;

const easuFragment = `
  uniform sampler2D image;
  uniform vec2 inputSize, outputSize;
  varying vec2 screenUv;
  ${fsrApproximationsGlsl}

  vec3 load(ivec2 p) { return texelFetch(image, clamp(p, ivec2(0), ivec2(inputSize) - 1), 0).rgb; }
  // Luma times 2, in two multiply-adds.
  float luma2(vec3 c) { return c.b * 0.5 + (c.r * 0.5 + c.g); }

  // FsrEasuTapF: one tap of the rotated, stretched Lanczos-2 approximation.
  void easuTap(inout vec3 aC, inout float aW, vec2 off, vec2 dir, vec2 len, float lob, float clp, vec3 c) {
    vec2 v;
    v.x = off.x * dir.x + off.y * dir.y;
    v.y = off.x * -dir.y + off.y * dir.x;
    v *= len;
    float d2 = min(v.x * v.x + v.y * v.y, clp);
    // (25/16 * (2/5 * x^2 - 1)^2 - (25/16 - 1)) * (lob * x^2 - 1)^2: base times window, no sin, rcp or sqrt.
    float wB = 2.0 / 5.0 * d2 - 1.0;
    float wA = lob * d2 - 1.0;
    wB *= wB;
    wA *= wA;
    wB = 25.0 / 16.0 * wB - (25.0 / 16.0 - 1.0);
    float w = wB * wA;
    aC += c * w;
    aW += w;
  }

  // FsrEasuSetF: direction and edge length from the '+' around one of the four nearest texels, bilinearly weighted.
  void easuSet(inout vec2 dir, inout float len, float w, float lA, float lB, float lC, float lD, float lE) {
    float dc = lD - lC;
    float cb = lC - lB;
    float lenX = rcpLo(max(abs(dc), abs(cb)));
    float dirX = lD - lB;
    dir.x += dirX * w;
    lenX = clamp(abs(dirX) * lenX, 0.0, 1.0);
    lenX *= lenX;
    len += lenX * w;
    float ec = lE - lC;
    float ca = lC - lA;
    float lenY = rcpLo(max(abs(ec), abs(ca)));
    float dirY = lE - lA;
    dir.y += dirY * w;
    lenY = clamp(abs(dirY) * lenY, 0.0, 1.0);
    lenY *= lenY;
    len += lenY * w;
  }

  void main() {
    // The output pixel's centre in input texels, measured from texel 'f' (the bottom-left of the 2x2 it falls in).
    vec2 pp = (floor(screenUv * outputSize) + 0.5) * (inputSize / outputSize) - 0.5;
    vec2 fp = floor(pp);
    pp -= fp;
    ivec2 f0 = ivec2(fp);

    // 12-tap kernel.
    //    b c
    //  e f g h
    //  i j k l
    //    n o
    vec3 b = load(f0 + ivec2(0, -1));
    vec3 c = load(f0 + ivec2(1, -1));
    vec3 e = load(f0 + ivec2(-1, 0));
    vec3 f = load(f0);
    vec3 g = load(f0 + ivec2(1, 0));
    vec3 h = load(f0 + ivec2(2, 0));
    vec3 i = load(f0 + ivec2(-1, 1));
    vec3 j = load(f0 + ivec2(0, 1));
    vec3 k = load(f0 + ivec2(1, 1));
    vec3 l = load(f0 + ivec2(2, 1));
    vec3 n = load(f0 + ivec2(0, 2));
    vec3 o = load(f0 + ivec2(1, 2));
    float bL = luma2(b), cL = luma2(c), eL = luma2(e), fL = luma2(f), gL = luma2(g), hL = luma2(h);
    float iL = luma2(i), jL = luma2(j), kL = luma2(k), lL = luma2(l), nL = luma2(n), oL = luma2(o);

    vec2 dir = vec2(0.0);
    float len = 0.0;
    easuSet(dir, len, (1.0 - pp.x) * (1.0 - pp.y), bL, eL, fL, gL, jL);
    easuSet(dir, len, pp.x * (1.0 - pp.y), cL, fL, gL, hL, kL);
    easuSet(dir, len, (1.0 - pp.x) * pp.y, fL, iL, jL, kL, nL);
    easuSet(dir, len, pp.x * pp.y, gL, jL, kL, lL, oL);

    // Normalize the direction, with no edge falling back to the x axis.
    vec2 dir2 = dir * dir;
    float dirR = dir2.x + dir2.y;
    bool zro = dirR < 1.0 / 32768.0;
    dirR = rsqLo(dirR);
    dirR = zro ? 1.0 : dirR;
    dir.x = zro ? 1.0 : dir.x;
    dir *= vec2(dirR);
    // Edge strength from {0 to 2} to {0 to 1}, shaped by a square.
    len = len * 0.5;
    len *= len;
    // Stretch the kernel: 1 along the axes, sqrt(2) on diagonals; along an edge x stretches and y shrinks toward 1/2.
    float stretch = (dir.x * dir.x + dir.y * dir.y) * rcpLo(max(abs(dir.x), abs(dir.y)));
    vec2 len2 = vec2(1.0 + (stretch - 1.0) * len, 1.0 - 0.5 * len);
    // The negative lobe grows with the edge; the window ends where it does.
    float lob = 0.5 + ((1.0 / 4.0 - 0.04) - 0.5) * len;
    float clp = rcpLo(lob);

    // Deringing: the result stays within the 2x2 nearest texels.
    vec3 min4 = min(min(f, g), min(j, k));
    vec3 max4 = max(max(f, g), max(j, k));
    vec3 aC = vec3(0.0);
    float aW = 0.0;
    easuTap(aC, aW, vec2(0.0, -1.0) - pp, dir, len2, lob, clp, b);
    easuTap(aC, aW, vec2(1.0, -1.0) - pp, dir, len2, lob, clp, c);
    easuTap(aC, aW, vec2(-1.0, 1.0) - pp, dir, len2, lob, clp, i);
    easuTap(aC, aW, vec2(0.0, 1.0) - pp, dir, len2, lob, clp, j);
    easuTap(aC, aW, vec2(0.0, 0.0) - pp, dir, len2, lob, clp, f);
    easuTap(aC, aW, vec2(-1.0, 0.0) - pp, dir, len2, lob, clp, e);
    easuTap(aC, aW, vec2(1.0, 1.0) - pp, dir, len2, lob, clp, k);
    easuTap(aC, aW, vec2(2.0, 1.0) - pp, dir, len2, lob, clp, l);
    easuTap(aC, aW, vec2(2.0, 0.0) - pp, dir, len2, lob, clp, h);
    easuTap(aC, aW, vec2(1.0, 0.0) - pp, dir, len2, lob, clp, g);
    easuTap(aC, aW, vec2(1.0, 2.0) - pp, dir, len2, lob, clp, o);
    easuTap(aC, aW, vec2(0.0, 2.0) - pp, dir, len2, lob, clp, n);
    gl_FragColor = vec4(min(max4, max(min4, aC / aW)), 1.0);
  }
`;

// RCAS: the one sharpening pass every mode ends with. The temporal history holds linear light, so it is re-encoded on
// load (FSR's FsrRcasInputF hook) and RCAS sees the same sRGB values in every mode. Noise removal (FSR_RCAS_DENOISE) is off.
const rcasFragment = `
  #define FSR_RCAS_LIMIT (0.25 - (1.0 / 16.0))
  uniform sampler2D image;
  uniform vec2 imageSize;
  uniform float strength, inputLinear;
  varying vec2 screenUv;
  ${transferGlsl}
  ${fsrApproximationsGlsl}

  vec3 load(ivec2 p) {
    vec3 c = texelFetch(image, clamp(p, ivec2(0), ivec2(imageSize) - 1), 0).rgb;
    return inputLinear > 0.5 ? linearToSrgb(c) : c;
  }

  void main() {
    // Minimal 3x3 neighbourhood, a cross.
    //    b
    //  d e f
    //    h
    ivec2 sp = ivec2(screenUv * imageSize);
    vec3 b = load(sp + ivec2(0, -1));
    vec3 d = load(sp + ivec2(-1, 0));
    vec3 e = load(sp);
    vec3 f = load(sp + ivec2(1, 0));
    vec3 h = load(sp + ivec2(0, 1));
    vec3 mn4 = min(min(b, d), min(f, h));
    vec3 mx4 = max(max(b, d), max(f, h));
    // Limiters: the largest negative lobe that keeps every channel of the result inside 0-1 given the ring's range.
    // The guards keep 0/0 out where the ring is all black or all white; the lobe is 0 there either way.
    vec2 peakC = vec2(1.0, -4.0);
    vec3 hitMin = min(mn4, e) / max(4.0 * mx4, vec3(1e-6));
    vec3 hitMax = (peakC.x - max(mx4, e)) / min(4.0 * mn4 + peakC.y, vec3(-1e-6));
    vec3 lobeRGB = max(-hitMin, hitMax);
    float lobe = max(-FSR_RCAS_LIMIT, min(max(lobeRGB.r, max(lobeRGB.g, lobeRGB.b)), 0.0)) * strength;
    #ifdef FSR_RCAS_DENOISE
    float bL = b.b * 0.5 + (b.r * 0.5 + b.g), dL = d.b * 0.5 + (d.r * 0.5 + d.g), eL = e.b * 0.5 + (e.r * 0.5 + e.g);
    float fL = f.b * 0.5 + (f.r * 0.5 + f.g), hL = h.b * 0.5 + (h.r * 0.5 + h.g);
    float nz = 0.25 * bL + 0.25 * dL + 0.25 * fL + 0.25 * hL - eL;
    nz = clamp(abs(nz) * rcpMed(max(max(max(bL, dL), max(eL, fL)), hL) - min(min(min(bL, dL), min(eL, fL)), hL)), 0.0, 1.0);
    lobe *= -0.5 * nz + 1.0;
    #endif
    // Resolve with an exact division. AMD's medium-precision reciprocal (a GPU speed trick) is 0.3% short even where the
    // lobe is 0, which dimmed every flat area as soon as sharpening was on: white 255 came out 254.
    gl_FragColor = vec4(clamp((lobe * b + lobe * d + lobe * h + lobe * f + e) / (4.0 * lobe + 1.0), 0.0, 1.0), 1.0);
  }
`;

// Area filter for a frame at or above the output size: each output pixel averages, in linear light, every internal texel
// it covers, weighted by the overlap (ceil(ratio) or one more texels per axis).
const downsampleFragment = `
  #define TAPS ${DOWNSAMPLE_TAPS}
  uniform sampler2D image;
  uniform vec2 inputSize, outputSize;
  varying vec2 screenUv;
  ${transferGlsl}

  void main() {
    vec2 ratio = inputSize / outputSize;
    vec2 start = floor(screenUv * outputSize) * ratio;
    vec2 end = start + ratio;
    ivec2 first = ivec2(floor(start));
    ivec2 last = ivec2(inputSize) - 1;
    vec3 sum = vec3(0.0);
    float total = 0.0;
    for (int y = 0; y < TAPS; y++) {
      float top = float(first.y + y);
      if (top >= end.y) break;
      float wy = min(top + 1.0, end.y) - max(top, start.y);
      for (int x = 0; x < TAPS; x++) {
        float left = float(first.x + x);
        if (left >= end.x) break;
        float weight = (min(left + 1.0, end.x) - max(left, start.x)) * wy;
        vec3 c = texelFetch(image, clamp(ivec2(first.x + x, first.y + y), ivec2(0), last), 0).rgb;
        sum += srgbToLinear(c) * weight;
        total += weight;
      }
    }
    gl_FragColor = vec4(linearToSrgb(sum / max(total, 1e-6)), 1.0);
  }
`;

// A plain draw: an exact copy when the sizes match, otherwise the GPU's bilinear stretch (on the encoded values, as a
// stretched canvas looks). Encodes the linear temporal history on the way out.
const presentFragment = `
  uniform sampler2D image;
  uniform vec2 imageSize, outputSize;
  uniform float inputLinear;
  varying vec2 screenUv;
  ${transferGlsl}

  void main() {
    vec3 c = imageSize == outputSize
      ? texelFetch(image, min(ivec2(screenUv * outputSize), ivec2(outputSize) - 1), 0).rgb
      : texture2D(image, screenUv).rgb;
    gl_FragColor = vec4(inputLinear > 0.5 ? linearToSrgb(c) : c, 1.0);
  }
`;

// Temporal resolve, one output pixel at a time, into the next history target (linear light in rgb, the gathered sample
// weight in alpha):
// 1. Reproject: the closest depth of the 3x3 world texels around the pixel (so an edge moves with what is in front) is
//    unprojected with this frame's unjittered camera and projected with last frame's. Pixels near the first-person
//    viewmodel, which moves with the camera, keep their place. Sky (depth 1) is a direction, moved by the turn alone.
// 2. Gather this frame: the 3x3 internal texels nearest the pixel, each weighted by the distance from the pixel centre to
//    where that texel really sampled the scene (its centre minus the jitter). Two weightings: a sharp one in output pixels
//    (capped at 1.99, as FSR 2) for pixels with history, and a wide one in internal pixels for pixels without.
// 3. Clip the history (Catmull-Rom) to the neighbourhood's YCoCg variance box toward its mean; history that had to move
//    far is partly stale and loses weight.
// 4. Blend by weight: this frame's sharp weight against the history's, so low render scales lean on the history more,
//    and an off-screen or reset history is replaced outright. Karis weighting (1 / (1 + luma)) keeps lone bright samples
//    from flickering.
const temporalFragment = `
  uniform sampler2D currentColor, historyColor, sceneDepth, firstPersonDepth;
  uniform vec2 sourceSize, sourceJitter, depthSize, depthJitter, firstPersonSize, firstPersonJitter, outputSize, kernelScale;
  uniform mat4 inverseProjection, viewToPreviousClip;
  uniform float hasHistory, hasDepth, hasFirstPerson, maxHistoryWeight, clipGamma, motionPenalty;
  varying vec2 screenUv;
  ${transferGlsl}

  vec3 toYCoCg(vec3 c) { return vec3(0.25 * c.r + 0.5 * c.g + 0.25 * c.b, 0.5 * c.r - 0.5 * c.b, -0.25 * c.r + 0.5 * c.g - 0.25 * c.b); }
  vec3 fromYCoCg(vec3 c) { return vec3(c.x + c.y - c.z, c.x + c.z, c.x - c.y - c.z); }
  float lumaOf(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
  // A Blackman-Harris window approximated by a Gaussian: 1 at the centre, 0.1 one unit away.
  float reconstructionWeight(vec2 offset) { return exp(-2.29 * dot(offset, offset)); }

  // Bicubic Catmull-Rom from five bilinear taps: the nine-tap version without its corners, which weigh next to nothing.
  vec4 sampleHistory(vec2 uv) {
    vec2 position = uv * outputSize;
    vec2 centre = floor(position - 0.5) + 0.5;
    vec2 f = position - centre;
    vec2 w0 = f * (-0.5 + f * (1.0 - 0.5 * f));
    vec2 w1 = 1.0 + f * f * (-2.5 + 1.5 * f);
    vec2 w2 = f * (0.5 + f * (2.0 - 1.5 * f));
    vec2 w3 = f * f * (-0.5 + 0.5 * f);
    vec2 w12 = w1 + w2;
    vec2 uv0 = (centre - 1.0) / outputSize;
    vec2 uv3 = (centre + 2.0) / outputSize;
    vec2 uv12 = (centre + w2 / w12) / outputSize;
    vec4 sum = texture2D(historyColor, vec2(uv12.x, uv0.y)) * (w12.x * w0.y)
      + texture2D(historyColor, vec2(uv0.x, uv12.y)) * (w0.x * w12.y)
      + texture2D(historyColor, uv12) * (w12.x * w12.y)
      + texture2D(historyColor, vec2(uv3.x, uv12.y)) * (w3.x * w12.y)
      + texture2D(historyColor, vec2(uv12.x, uv3.y)) * (w12.x * w3.y);
    float total = w12.x * w0.y + w0.x * w12.y + w12.x * w12.y + w3.x * w12.y + w12.x * w3.y;
    return max(sum / total, vec4(0.0));
  }

  vec3 clipToBox(vec3 color, vec3 centre, vec3 extent) {
    vec3 offset = color - centre;
    vec3 units = abs(offset) / max(extent, vec3(1e-5));
    float largest = max(units.x, max(units.y, units.z));
    return largest > 1.0 ? centre + offset / largest : color;
  }

  void main() {
    vec2 uv = (floor(screenUv * outputSize) + 0.5) / outputSize;

    // 1. Reprojection.
    bool firstPerson = false;
    if (hasFirstPerson > 0.5) {
      ivec2 centre = ivec2(floor(uv * firstPersonSize + firstPersonJitter));
      ivec2 last = ivec2(firstPersonSize) - 1;
      for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
        if (texelFetch(firstPersonDepth, clamp(centre + ivec2(x, y), ivec2(0), last), 0).r < 1.0) firstPerson = true;
      }
    }
    vec2 historyUv = uv;
    if (hasDepth > 0.5 && !firstPerson) {
      ivec2 centre = ivec2(floor(uv * depthSize + depthJitter));
      ivec2 last = ivec2(depthSize) - 1;
      float closest = 2.0;
      ivec2 closestTexel = centre;
      for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
        ivec2 texel = clamp(centre + ivec2(x, y), ivec2(0), last);
        float depth = texelFetch(sceneDepth, texel, 0).r;
        if (depth < closest) {
          closest = depth;
          closestTexel = texel;
        }
      }
      closest = min(closest, 1.0);
      vec2 sampleUv = (vec2(closestTexel) + 0.5 - depthJitter) / depthSize;
      // Camera-relative: the point stays small in view space and viewToPreviousClip carries only the camera's motion
      // since last frame, so float precision does not depend on how far from the map origin the camera stands.
      vec4 point = inverseProjection * vec4(sampleUv * 2.0 - 1.0, closest * 2.0 - 1.0, 1.0);
      point.xyz /= point.w;
      // Sky (nothing drawn) is a direction: only the turn moves it.
      vec4 previousClip = viewToPreviousClip * vec4(point.xyz, closest < 1.0 ? 1.0 : 0.0);
      // Behind last frame's camera: no history.
      historyUv = previousClip.w > 1e-6 ? uv - sampleUv + (previousClip.xy / previousClip.w * 0.5 + 0.5) : vec2(-1.0);
    }
    bool onScreen = all(greaterThanEqual(historyUv, vec2(0.0))) && all(lessThanEqual(historyUv, vec2(1.0)));
    vec4 history = hasHistory > 0.5 && onScreen ? sampleHistory(historyUv) : vec4(0.0);
    // A moving view resamples the history every frame, which softens it: trust it for fewer frames while it moves.
    // motionPenalty is per output pixel, scaled with the frame height (historyWeightLimit in JavaScript).
    float motion = length((uv - historyUv) * outputSize);
    float historyWeight = min(history.a, maxHistoryWeight / (1.0 + motionPenalty * motion));

    // 2. This frame's samples.
    vec2 sourcePosition = uv * sourceSize;
    ivec2 sourceCentre = ivec2(floor(sourcePosition + sourceJitter));
    ivec2 sourceLast = ivec2(sourceSize) - 1;
    vec3 sharpSum = vec3(0.0), wideSum = vec3(0.0), moment1 = vec3(0.0), moment2 = vec3(0.0);
    float sharpWeight = 0.0, wideWeight = 0.0;
    for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
      ivec2 texel = sourceCentre + ivec2(x, y);
      vec3 color = srgbToLinear(texelFetch(currentColor, clamp(texel, ivec2(0), sourceLast), 0).rgb);
      vec2 offset = vec2(texel) + 0.5 - sourceJitter - sourcePosition;
      float sharp = reconstructionWeight(offset * kernelScale);
      float wide = reconstructionWeight(offset);
      sharpSum += color * sharp;
      sharpWeight += sharp;
      wideSum += color * wide;
      wideWeight += wide;
      vec3 ycocg = toYCoCg(color);
      moment1 += ycocg;
      moment2 += ycocg * ycocg;
    }
    vec3 mean = moment1 / 9.0;
    vec3 deviation = sqrt(max(moment2 / 9.0 - mean * mean, 0.0));

    // 3. Clip the history.
    vec3 historyLinear = history.rgb;
    if (historyWeight > 0.0) {
      vec3 historyYCoCg = toYCoCg(historyLinear);
      vec3 extent = clipGamma * deviation;
      vec3 clipped = clipToBox(historyYCoCg, mean, extent);
      float shift = length(clipped - historyYCoCg) / (length(extent) + 0.01);
      historyWeight /= 1.0 + shift * shift;
      // A box corner can lie outside RGB (negative channels, luma below -1 in a colourful neighbourhood), which would
      // turn the Karis weight negative and the pixel black for good: keep the history a real 0-1 colour.
      historyLinear = clamp(fromYCoCg(clipped), 0.0, 1.0);
    }

    // 4. Blend. Pixels with little history take the wide (smooth) gather while the sharp one has too few samples.
    vec3 current = mix(sharpSum / max(sharpWeight, 1e-6), wideSum / max(wideWeight, 1e-6), clamp(1.0 - historyWeight, 0.0, 1.0));
    float alpha = historyWeight > 0.0 ? sharpWeight / (sharpWeight + historyWeight) : 1.0;
    float currentKaris = alpha / (1.0 + lumaOf(current));
    float historyKaris = (1.0 - alpha) / (1.0 + lumaOf(historyLinear));
    vec3 result = (current * currentKaris + historyLinear * historyKaris) / max(currentKaris + historyKaris, 1e-6);
    gl_FragColor = vec4(clamp(result, 0.0, 1.0), min(historyWeight + sharpWeight, maxHistoryWeight));
  }
`;

const NO_JITTER = Object.freeze({ x: 0, y: 0 });

function passMaterial(name, uniforms, fragmentShader) {
  const material = new THREE.ShaderMaterial({ uniforms, vertexShader, fragmentShader, depthTest: false, depthWrite: false,
    toneMapped: false });
  // Named for GPU captures and the tests, which check which passes ran.
  material.name = name;
  return material;
}

/** A colour target sized to `width` x `height`, made or resized only when needed. */
function sizedTarget(target, width, height, type) {
  if (!target) {
    // No colour space: an RGBA8 target stores the values written verbatim (no sRGB8 decode on read).
    return new THREE.WebGLRenderTarget(width, height, { type, depthBuffer: false, stencilBuffer: false, generateMipmaps: false,
      minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
  }
  if (target.width !== width || target.height !== height) target.setSize(width, height);
  return target;
}

// A depth texture's own size: a pass that drew the world at the output size hands over a depth that is not the frame's size.
const depthTextureSize = (texture, fallbackWidth, fallbackHeight, out) =>
  out.set(texture?.image?.width || fallbackWidth, texture?.image?.height || fallbackHeight);

export function createUpscaler() {
  const scene = new THREE.Scene();
  scene.name = 'UpscalePost';
  const screenCamera = new THREE.Camera();

  const fxaa = passMaterial('UpscaleFxaa', { image: { value: null }, texelSize: { value: new THREE.Vector2() } }, fxaaFragment);
  const easu = passMaterial('UpscaleEasu', { image: { value: null }, inputSize: { value: new THREE.Vector2() },
    outputSize: { value: new THREE.Vector2() } }, easuFragment);
  const downsample = passMaterial('UpscaleDownsample', { image: { value: null }, inputSize: { value: new THREE.Vector2() },
    outputSize: { value: new THREE.Vector2() } }, downsampleFragment);
  const present = passMaterial('UpscalePresent', { image: { value: null }, imageSize: { value: new THREE.Vector2() },
    outputSize: { value: new THREE.Vector2() }, inputLinear: { value: 0 } }, presentFragment);
  const rcas = passMaterial('UpscaleRcas', { image: { value: null }, imageSize: { value: new THREE.Vector2() }, strength: { value: 1 },
    inputLinear: { value: 0 } }, rcasFragment);
  const temporal = passMaterial('UpscaleTemporal', {
    currentColor: { value: null }, historyColor: { value: null }, sceneDepth: { value: null }, firstPersonDepth: { value: null },
    sourceSize: { value: new THREE.Vector2() }, sourceJitter: { value: new THREE.Vector2() },
    depthSize: { value: new THREE.Vector2() }, depthJitter: { value: new THREE.Vector2() },
    firstPersonSize: { value: new THREE.Vector2() }, firstPersonJitter: { value: new THREE.Vector2() },
    outputSize: { value: new THREE.Vector2() }, kernelScale: { value: new THREE.Vector2() },
    inverseProjection: { value: new THREE.Matrix4() }, viewToPreviousClip: { value: new THREE.Matrix4() },
    hasHistory: { value: 0 }, hasDepth: { value: 0 }, hasFirstPerson: { value: 0 },
    maxHistoryWeight: { value: MAX_HISTORY_WEIGHT }, clipGamma: { value: CLIP_GAMMA }, motionPenalty: { value: MOTION_PENALTY },
  }, temporalFragment);
  const materials = [fxaa, easu, downsample, present, rcas, temporal];

  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), present);
  quad.frustumCulled = false;
  scene.add(quad);

  const plan = {};
  const viewMatrix = new THREE.Matrix4();
  const viewProjection = new THREE.Matrix4();
  // Last frame's unjittered view-projection (world to clip).
  const previousViewProjection = new THREE.Matrix4();
  let fxaaTarget = null;
  // Output-sized RGBA8: the image RCAS sharpens, or the downsampled frame the temporal resolve reads.
  let stage = null;
  const history = [null, null];
  let historyIndex = 0;
  let historyValid = false;
  // Whether previousViewProjection holds last frame's camera.
  let previousCamera = false;

  function draw(renderer, material, target, face = 0, level = 0) {
    quad.material = material;
    renderer.setRenderTarget(target, face, level);
    renderer.render(scene, screenCamera);
  }

  function releaseHistory() {
    history[0]?.dispose();
    history[1]?.dispose();
    history[0] = history[1] = null;
    historyValid = false;
    previousCamera = false;
    temporal.uniforms.historyColor.value = null;
  }

  /**
   * Draws `color` (width x height) at outputWidth x outputHeight into the target bound when called. `strength`, when given, is
   * RCAS's own strength instead of the one `sharpness` stands for.
   */
  function render(renderer, options) {
    const { mode, color, width, height, depth = null, viewmodelDepth = null, camera = null, outputWidth, outputHeight,
      sharpness = 0, strength = 2 ** -rcasStops(sharpness), reset = false } = options;
    const jitter = options.jitter ?? NO_JITTER;
    if (!color || !(width > 0) || !(height > 0) || !(outputWidth > 0) || !(outputHeight > 0)) return;
    upscalePasses(options, plan);
    const bound = renderer.getRenderTarget();
    const face = renderer.getActiveCubeFace();
    const level = renderer.getActiveMipmapLevel();
    const { autoClear } = renderer;
    renderer.autoClear = false;
    let usedStage = false;
    try {
      let source = color;
      let sourceWidth = width, sourceHeight = height;
      if (plan.fxaa) {
        fxaaTarget = sizedTarget(fxaaTarget, width, height, THREE.UnsignedByteType);
        fxaa.uniforms.image.value = source;
        fxaa.uniforms.texelSize.value.set(1 / width, 1 / height);
        draw(renderer, fxaa, fxaaTarget);
        source = fxaaTarget.texture;
      }

      let finalImage = null;
      let finalLinear = 0;
      if (plan.spatial === 'copy' && plan.rcas) {
        // RCAS reads texel for texel, so a frame already at the output size needs no copy first.
        finalImage = source;
      } else if (plan.spatial !== 'none') {
        // A resize that ends the frame draws straight into the bound target; one that RCAS or the temporal resolve
        // still reads goes to the stage.
        const toStage = plan.temporal || plan.rcas;
        if (toStage) {
          stage = sizedTarget(stage, outputWidth, outputHeight, THREE.UnsignedByteType);
          usedStage = true;
        }
        const target = toStage ? stage : bound;
        const material = plan.spatial === 'easu' ? easu : plan.spatial === 'downsample' ? downsample : present;
        material.uniforms.image.value = source;
        if (material === present) {
          present.uniforms.imageSize.value.set(sourceWidth, sourceHeight);
          present.uniforms.outputSize.value.set(outputWidth, outputHeight);
          present.uniforms.inputLinear.value = 0;
        } else {
          material.uniforms.inputSize.value.set(sourceWidth, sourceHeight);
          material.uniforms.outputSize.value.set(outputWidth, outputHeight);
        }
        draw(renderer, material, target, toStage ? 0 : face, toStage ? 0 : level);
        if (toStage) {
          source = finalImage = stage.texture;
          sourceWidth = outputWidth;
          sourceHeight = outputHeight;
        }
      }

      if (plan.temporal) {
        const resized = !history[0] || history[0].width !== outputWidth || history[0].height !== outputHeight;
        history[0] = sizedTarget(history[0], outputWidth, outputHeight, THREE.HalfFloatType);
        history[1] = sizedTarget(history[1], outputWidth, outputHeight, THREE.HalfFloatType);
        const read = history[historyIndex];
        const write = history[1 - historyIndex];
        const uniforms = temporal.uniforms;
        uniforms.currentColor.value = source;
        uniforms.historyColor.value = read.texture;
        uniforms.hasHistory.value = historyValid && !reset && !resized ? 1 : 0;
        uniforms.sourceSize.value.set(sourceWidth, sourceHeight);
        uniforms.sourceJitter.value.set(jitter.x * sourceWidth / width, jitter.y * sourceHeight / height);
        uniforms.outputSize.value.set(outputWidth, outputHeight);
        uniforms.motionPenalty.value = motionPenalty(outputHeight);
        uniforms.kernelScale.value.set(Math.min(1.99, outputWidth / sourceWidth), Math.min(1.99, outputHeight / sourceHeight));
        const reproject = Boolean(depth && camera);
        uniforms.hasDepth.value = reproject ? 1 : 0;
        uniforms.sceneDepth.value = reproject ? depth : null;
        if (camera) {
          viewMatrix.copy(camera.matrixWorld).invert();
          viewProjection.multiplyMatrices(camera.projectionMatrix, viewMatrix);
          // No camera last frame: reproject through this frame's own, so the history stays in place.
          if (!previousCamera) previousViewProjection.copy(viewProjection);
        }
        if (reproject) {
          const size = depthTextureSize(depth, width, height, uniforms.depthSize.value);
          uniforms.depthJitter.value.set(jitter.x * size.x / width, jitter.y * size.y / height);
          uniforms.inverseProjection.value.copy(camera.projectionMatrixInverse);
          // This frame's view space to last frame's clip space, multiplied here in double precision.
          uniforms.viewToPreviousClip.value.multiplyMatrices(previousViewProjection, camera.matrixWorld);
        }
        uniforms.hasFirstPerson.value = viewmodelDepth ? 1 : 0;
        uniforms.firstPersonDepth.value = viewmodelDepth;
        if (viewmodelDepth) {
          const size = depthTextureSize(viewmodelDepth, width, height, uniforms.firstPersonSize.value);
          uniforms.firstPersonJitter.value.set(jitter.x * size.x / width, jitter.y * size.y / height);
        }
        draw(renderer, temporal, write);
        historyIndex = 1 - historyIndex;
        historyValid = true;
        previousCamera = Boolean(camera);
        if (camera) previousViewProjection.copy(viewProjection);
        finalImage = write.texture;
        finalLinear = 1;
      }

      if (plan.rcas) {
        rcas.uniforms.image.value = finalImage;
        rcas.uniforms.imageSize.value.set(outputWidth, outputHeight);
        rcas.uniforms.strength.value = strength;
        rcas.uniforms.inputLinear.value = finalLinear;
        draw(renderer, rcas, bound, face, level);
      } else if (plan.temporal) {
        present.uniforms.image.value = finalImage;
        present.uniforms.imageSize.value.set(outputWidth, outputHeight);
        present.uniforms.outputSize.value.set(outputWidth, outputHeight);
        present.uniforms.inputLinear.value = 1;
        draw(renderer, present, bound, face, level);
      }
    } finally {
      renderer.setRenderTarget(bound, face, level);
      renderer.autoClear = autoClear;
    }
    // Free what this mode does not use: the history alone is two half-float output-sized targets.
    if (!plan.temporal) releaseHistory();
    if (!plan.fxaa && fxaaTarget) {
      fxaaTarget.dispose();
      fxaaTarget = null;
    }
    if (!usedStage && stage) {
      stage.dispose();
      stage = null;
    }
  }

  /** Frees the targets and keeps the passes; the next frame allocates what it needs. */
  function release() {
    releaseHistory();
    fxaaTarget?.dispose();
    stage?.dispose();
    fxaaTarget = stage = null;
  }

  // The dynamic resolution first uses these in the middle of play, at a moment the GPU is late already.
  const warm = renderer => warmPasses(renderer, [easu, rcas].map(material => ({ scene, camera: screenCamera, screen: true,
    use: () => { quad.material = material; } })));

  return { render, release, warm, dispose() {
    release();
    for (const material of materials) {
      for (const uniform of Object.values(material.uniforms)) if (uniform.value?.isTexture) uniform.value = null;
      material.dispose();
    }
    quad.geometry.dispose();
  } };
}
